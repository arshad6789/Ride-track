-- =====================================================================
-- RideTrack — live group motorcycle tracking
-- Schema, Row Level Security, RPCs and Realtime publication.
-- Run with: supabase db push   (or paste into the SQL editor)
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

-- Public profile for each auth user (anonymous or e-mail).
create table if not exists public.users (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null default 'Rider' check (char_length(display_name) between 1 and 40),
  avatar        text check (avatar is null or char_length(avatar) <= 40000), -- emoji or small data URL
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists public.trips (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(name) between 1 and 80),
  join_code        text not null unique check (join_code ~ '^[A-Z2-9]{6}$'),
  creator_id       uuid not null references auth.users(id) on delete cascade,
  start_label      text not null,
  start_lat        double precision not null check (start_lat between -90 and 90),
  start_lng        double precision not null check (start_lng between -180 and 180),
  dest_label       text not null,
  dest_lat         double precision not null check (dest_lat between -90 and 90),
  dest_lng         double precision not null check (dest_lng between -180 and 180),
  status           text not null default 'planned' check (status in ('planned','active','ended')),
  speed_limit_kmh  integer not null default 80 check (speed_limit_kmh between 20 and 200),
  locked           boolean not null default false,   -- creator can stop new joins
  max_riders       integer not null default 25 check (max_riders between 2 and 100),
  started_at       timestamptz,
  ended_at         timestamptz,
  created_at       timestamptz not null default now()
);

create table if not exists public.trip_members (
  trip_id         uuid not null references public.trips(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  rider_name      text not null check (char_length(rider_name) between 1 and 40),
  avatar          text check (avatar is null or char_length(avatar) <= 40000),
  color           text not null default '#39ff88',
  role            text not null default 'rider' check (role in ('creator','rider')),
  sharing_status  text not null default 'sharing' check (sharing_status in ('sharing','paused','stopped')),
  joined_at       timestamptz not null default now(),
  last_seen_at    timestamptz,
  primary key (trip_id, user_id)          -- one entry per rider per trip: no duplicates
);

-- Every accepted GPS fix. distance_m / moving_s / max_speed_mps are the rider's
-- running totals at that fix (computed on the device from filtered fixes),
-- so other riders and the summary only need the latest row.
create table if not exists public.rider_locations (
  id             bigint generated always as identity primary key,
  trip_id        uuid not null references public.trips(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  lat            double precision not null check (lat between -90 and 90),
  lng            double precision not null check (lng between -180 and 180),
  accuracy_m     real check (accuracy_m >= 0),
  speed_mps      real check (speed_mps is null or speed_mps between 0 and 120), -- null = unavailable
  speed_source   text check (speed_source in ('gps','derived')),
  heading        real check (heading is null or (heading >= 0 and heading < 360)),
  altitude       real,
  distance_m     double precision not null default 0 check (distance_m >= 0),
  moving_s       integer not null default 0 check (moving_s >= 0),
  max_speed_mps  real not null default 0 check (max_speed_mps between 0 and 120),
  recorded_at    timestamptz not null,           -- device GPS timestamp
  received_at    timestamptz not null default now(),
  unique (trip_id, user_id, recorded_at)         -- idempotent offline-queue retries
);
create index if not exists rider_locations_trip_user_time
  on public.rider_locations (trip_id, user_id, recorded_at desc);

-- Planned route geometry (from the routing provider), one per trip.
create table if not exists public.trip_routes (
  trip_id      uuid primary key references public.trips(id) on delete cascade,
  provider     text not null default 'osrm',
  distance_m   double precision not null check (distance_m >= 0),
  duration_s   double precision not null check (duration_s >= 0),
  coordinates  jsonb not null,                   -- [[lng,lat], ...]
  created_at   timestamptz not null default now()
);

-- Per-rider results, computed when the trip ends.
create table if not exists public.trip_history (
  trip_id        uuid not null references public.trips(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  rider_name     text not null,
  distance_m     double precision not null default 0,
  moving_s       integer not null default 0,
  duration_s     integer,
  avg_speed_kmh  real,
  max_speed_kmh  real,
  fix_count      integer not null default 0,
  arrived_at     timestamptz,
  arrival_rank   integer,
  computed_at    timestamptz not null default now(),
  primary key (trip_id, user_id)
);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

create or replace function public.haversine_m(lat1 double precision, lng1 double precision,
                                              lat2 double precision, lng2 double precision)
returns double precision language sql immutable parallel safe set search_path = '' as $$
  select 2 * 6371008.8 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ));
$$;

-- SECURITY DEFINER so policies can call it without recursive RLS on trip_members.
create or replace function public.is_trip_member(p_trip uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trip_members m
                 where m.trip_id = p_trip and m.user_id = auth.uid());
$$;

create or replace function public.is_trip_creator(p_trip uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trips t
                 where t.id = p_trip and t.creator_id = auth.uid());
$$;

create or replace function public.shares_trip_with(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trip_members a
                 join public.trip_members b on a.trip_id = b.trip_id
                 where a.user_id = auth.uid() and b.user_id = p_user);
$$;

create or replace function public.gen_join_code()
returns text language plpgsql volatile set search_path = public, extensions as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  code text := '';
  b bytea := gen_random_bytes(6);
begin
  for i in 0..5 loop
    code := code || substr(alphabet, (get_byte(b, i) % 32) + 1, 1);
  end loop;
  return code;
end $$;

-- ---------------------------------------------------------------------
-- RPCs (all trip state transitions go through these)
-- ---------------------------------------------------------------------

create or replace function public.create_trip(
  p_name text, p_rider_name text, p_avatar text,
  p_start_label text, p_start_lat double precision, p_start_lng double precision,
  p_dest_label text, p_dest_lat double precision, p_dest_lng double precision,
  p_speed_limit_kmh integer default 80)
returns public.trips language plpgsql security definer set search_path = public as $$
declare
  t public.trips;
  attempt int := 0;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  loop
    begin
      insert into public.trips (name, join_code, creator_id, start_label, start_lat, start_lng,
                                dest_label, dest_lat, dest_lng, speed_limit_kmh)
      values (trim(p_name), public.gen_join_code(), auth.uid(), p_start_label, p_start_lat, p_start_lng,
              p_dest_label, p_dest_lat, p_dest_lng, coalesce(p_speed_limit_kmh, 80))
      returning * into t;
      exit;
    exception when unique_violation then
      attempt := attempt + 1;
      if attempt > 8 then raise; end if;
    end;
  end loop;

  insert into public.trip_members (trip_id, user_id, rider_name, avatar, color, role)
  values (t.id, auth.uid(), trim(p_rider_name), p_avatar, '#39ff88', 'creator');
  return t;
end $$;

create or replace function public.join_trip(p_code text, p_rider_name text, p_avatar text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  t public.trips;
  n int;
  palette constant text[] := array['#39ff88','#2ec5ff','#ff4dd2','#ffb020','#a970ff',
                                   '#ff6b3d','#00e5c7','#f5ff3d','#ff4d5e','#7cff3d'];
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select * into t from public.trips where join_code = upper(trim(p_code));
  if not found then raise exception 'Trip code not found' using errcode = 'P0002'; end if;

  -- Re-joining is idempotent: update name/avatar, never duplicate.
  if exists (select 1 from public.trip_members where trip_id = t.id and user_id = auth.uid()) then
    update public.trip_members set rider_name = trim(p_rider_name), avatar = p_avatar,
           sharing_status = 'sharing'
     where trip_id = t.id and user_id = auth.uid();
    return t.id;
  end if;

  if t.status = 'ended' then raise exception 'This trip has already ended' using errcode = 'P0001'; end if;
  if t.locked then raise exception 'This trip is locked by its creator' using errcode = 'P0001'; end if;
  select count(*) into n from public.trip_members where trip_id = t.id;
  if n >= t.max_riders then raise exception 'This trip is full' using errcode = 'P0001'; end if;

  insert into public.trip_members (trip_id, user_id, rider_name, avatar, color, role)
  values (t.id, auth.uid(), trim(p_rider_name), p_avatar, palette[(n % 10) + 1], 'rider');
  return t.id;
end $$;

create or replace function public.start_trip(p_trip uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trip_creator(p_trip) then raise exception 'Only the trip creator can start the trip'; end if;
  update public.trips set status = 'active', started_at = coalesce(started_at, now())
   where id = p_trip and status = 'planned';
end $$;

-- (Re)compute per-rider results. Idempotent: safe to call again when late
-- offline-queued fixes arrive after the trip ended.
create or replace function public.compute_trip_history(p_trip uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  t public.trips;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not a member of this trip'; end if;
  select * into t from public.trips where id = p_trip;
  if t.status <> 'ended' then raise exception 'Trip has not ended'; end if;

  insert into public.trip_history as h (trip_id, user_id, rider_name, distance_m, moving_s, duration_s,
                                        avg_speed_kmh, max_speed_kmh, fix_count, arrived_at, arrival_rank, computed_at)
  select m.trip_id, m.user_id, m.rider_name,
         coalesce(last.distance_m, 0),
         coalesce(last.moving_s, 0),
         case when stats.first_at is not null
              then extract(epoch from (coalesce(arr.arrived_at, stats.last_at) - stats.first_at))::int end,
         case when coalesce(last.moving_s, 0) > 0
              then (last.distance_m / last.moving_s * 3.6)::real end,
         case when last.max_speed_mps is not null then (last.max_speed_mps * 3.6)::real end,
         coalesce(stats.n, 0),
         arr.arrived_at,
         null,
         now()
    from public.trip_members m
    left join lateral (
      select l.distance_m, l.moving_s, l.max_speed_mps
        from public.rider_locations l
       where l.trip_id = m.trip_id and l.user_id = m.user_id
       order by l.recorded_at desc limit 1) last on true
    left join lateral (
      select count(*)::int n, min(recorded_at) first_at, max(recorded_at) last_at
        from public.rider_locations l
       where l.trip_id = m.trip_id and l.user_id = m.user_id) stats on true
    left join lateral (
      select min(l.recorded_at) arrived_at
        from public.rider_locations l
       where l.trip_id = m.trip_id and l.user_id = m.user_id
         and coalesce(l.accuracy_m, 0) <= 100
         and public.haversine_m(l.lat, l.lng, t.dest_lat, t.dest_lng) <= 250) arr on true
   where m.trip_id = p_trip
  on conflict (trip_id, user_id) do update set
         rider_name = excluded.rider_name, distance_m = excluded.distance_m, moving_s = excluded.moving_s,
         duration_s = excluded.duration_s, avg_speed_kmh = excluded.avg_speed_kmh,
         max_speed_kmh = excluded.max_speed_kmh, fix_count = excluded.fix_count,
         arrived_at = excluded.arrived_at, computed_at = now();

  update public.trip_history h set arrival_rank = r.rk
    from (select user_id, rank() over (order by arrived_at) rk
            from public.trip_history where trip_id = p_trip and arrived_at is not null) r
   where h.trip_id = p_trip and h.user_id = r.user_id;
end $$;

create or replace function public.end_trip(p_trip uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trip_creator(p_trip) then raise exception 'Only the trip creator can end the trip'; end if;
  update public.trips set status = 'ended', ended_at = now(),
         started_at = coalesce(started_at, now())
   where id = p_trip and status <> 'ended';
  perform public.compute_trip_history(p_trip);
end $$;

create or replace function public.leave_trip(p_trip uuid)
returns void language sql security definer set search_path = public as $$
  update public.trip_members set sharing_status = 'stopped'
   where trip_id = p_trip and user_id = auth.uid();
$$;

-- ---------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------
alter table public.users            enable row level security;
alter table public.trips            enable row level security;
alter table public.trip_members     enable row level security;
alter table public.rider_locations  enable row level security;
alter table public.trip_routes      enable row level security;
alter table public.trip_history     enable row level security;

-- users
drop policy if exists users_select on public.users;
create policy users_select on public.users for select to authenticated
  using (id = auth.uid() or public.shares_trip_with(id));
drop policy if exists users_insert on public.users;
create policy users_insert on public.users for insert to authenticated
  with check (id = auth.uid());
drop policy if exists users_update on public.users;
create policy users_update on public.users for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- trips: visible only to members; created/joined only via RPCs.
drop policy if exists trips_select on public.trips;
create policy trips_select on public.trips for select to authenticated
  using (public.is_trip_member(id));
drop policy if exists trips_update on public.trips;
create policy trips_update on public.trips for update to authenticated
  using (creator_id = auth.uid()) with check (creator_id = auth.uid());
revoke insert, update, delete on public.trips from anon, authenticated;
grant select on public.trips to authenticated;
grant update (name, speed_limit_kmh, locked) on public.trips to authenticated;

-- trip_members
drop policy if exists members_select on public.trip_members;
create policy members_select on public.trip_members for select to authenticated
  using (public.is_trip_member(trip_id));
drop policy if exists members_update_self on public.trip_members;
create policy members_update_self on public.trip_members for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists members_delete on public.trip_members;
create policy members_delete on public.trip_members for delete to authenticated
  using (public.is_trip_creator(trip_id) and user_id <> auth.uid());
revoke insert, update on public.trip_members from anon, authenticated;
grant select, delete on public.trip_members to authenticated;
grant update (rider_name, avatar, sharing_status, last_seen_at) on public.trip_members to authenticated;

-- rider_locations: insert only your own fixes, only while the trip is active
-- (or late offline-queued fixes recorded before it ended), only if sharing.
drop policy if exists loc_select on public.rider_locations;
create policy loc_select on public.rider_locations for select to authenticated
  using (public.is_trip_member(trip_id));
drop policy if exists loc_insert on public.rider_locations;
create policy loc_insert on public.rider_locations for insert to authenticated
  with check (
    user_id = auth.uid()
    and recorded_at <= now() + interval '2 minutes'
    and exists (select 1 from public.trip_members m
                 where m.trip_id = rider_locations.trip_id and m.user_id = auth.uid()
                   and m.sharing_status <> 'stopped')
    and exists (select 1 from public.trips t
                 where t.id = rider_locations.trip_id
                   and (t.status = 'active'
                        or (t.status = 'ended' and rider_locations.recorded_at <= t.ended_at))
                   and rider_locations.recorded_at >= t.started_at - interval '1 minute'));
revoke update, delete on public.rider_locations from anon, authenticated;
grant select, insert on public.rider_locations to authenticated;

-- trip_routes
drop policy if exists routes_select on public.trip_routes;
create policy routes_select on public.trip_routes for select to authenticated
  using (public.is_trip_member(trip_id));
drop policy if exists routes_write on public.trip_routes;
create policy routes_write on public.trip_routes for insert to authenticated
  with check (public.is_trip_creator(trip_id));
drop policy if exists routes_update on public.trip_routes;
create policy routes_update on public.trip_routes for update to authenticated
  using (public.is_trip_creator(trip_id)) with check (public.is_trip_creator(trip_id));
grant select, insert, update on public.trip_routes to authenticated;

-- trip_history: read-only to members (written by compute_trip_history).
drop policy if exists history_select on public.trip_history;
create policy history_select on public.trip_history for select to authenticated
  using (public.is_trip_member(trip_id));
revoke insert, update, delete on public.trip_history from anon, authenticated;
grant select on public.trip_history to authenticated;

grant select, insert, update on public.users to authenticated;

-- RPC access
revoke execute on function public.create_trip, public.join_trip, public.start_trip,
  public.end_trip, public.leave_trip, public.compute_trip_history from public, anon;
grant execute on function public.create_trip, public.join_trip, public.start_trip,
  public.end_trip, public.leave_trip, public.compute_trip_history to authenticated;

revoke execute on function public.is_trip_member(uuid), public.is_trip_creator(uuid),
  public.shares_trip_with(uuid), public.gen_join_code() from public, anon;
grant execute on function public.is_trip_member(uuid), public.is_trip_creator(uuid),
  public.shares_trip_with(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: stream new fixes, membership and trip status changes.
-- Realtime respects RLS, so riders only receive their own trips.
-- ---------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.rider_locations; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.trip_members;    exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.trips;           exception when duplicate_object then null; end;
  end if;
end $$;

-- Trip guide: the rider who knows the route; others can follow them.
alter table public.trips add column if not exists guide_id uuid references auth.users(id) on delete set null;
grant update (guide_id) on public.trips to authenticated;

-- Each rider can start somewhere different: their own road route to the destination.
alter table public.trip_members
  add column if not exists start_lat double precision check (start_lat between -90 and 90),
  add column if not exists start_lng double precision check (start_lng between -180 and 180),
  add column if not exists route_coords jsonb,
  add column if not exists route_distance_m double precision,
  add column if not exists route_duration_s double precision;
grant update (start_lat, start_lng, route_coords, route_distance_m, route_duration_s) on public.trip_members to authenticated;
