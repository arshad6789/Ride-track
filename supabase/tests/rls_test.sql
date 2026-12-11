-- Integration test for the migration against plain Postgres with a minimal
-- Supabase auth stub. Run via scripts/test-db.sh (not needed on Supabase itself).
\set ON_ERROR_STOP on
set client_min_messages = warning;

\echo '--- scenario: creator A, rider B, outsider C'
insert into auth.users (id) values
  ('aaaaaaaa-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002'),
  ('cccccccc-0000-0000-0000-000000000003');

set role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
create temp table t_ids as
  select id, join_code from public.create_trip('Munnar run', 'Arun', '🏍️',
    'Kochi', 9.9312, 76.2673, 'Munnar', 10.0889, 77.0595, 80);
select count(*) = 1 as creator_is_member from public.trip_members;

-- B joins (twice — must not duplicate)
select set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-000000000002', false);
select public.join_trip((select join_code from t_ids), 'Bala', '🔥') is not null as joined;
select public.join_trip(lower((select join_code from t_ids)), 'Bala R', '🔥') is not null as rejoined;
select count(*) = 2 as two_members_no_dupes from public.trip_members;

-- B cannot insert before the trip starts
do $$ begin
  insert into public.rider_locations (trip_id, user_id, lat, lng, recorded_at)
  values ((select id from t_ids), auth.uid(), 9.93, 76.27, now());
  raise exception 'FAIL: insert before start was allowed';
exception when insufficient_privilege then raise notice 'ok: insert before start blocked';
end $$;

-- B cannot start the trip
do $$ begin
  perform public.start_trip((select id from t_ids));
  raise exception 'FAIL: rider started trip';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
end $$;

select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
select public.start_trip((select id from t_ids));
select status = 'active' as active from public.trips;

-- A tries to forge a fix for B
do $$ begin
  insert into public.rider_locations (trip_id, user_id, lat, lng, recorded_at)
  values ((select id from t_ids), 'bbbbbbbb-0000-0000-0000-000000000002', 9.93, 76.27, now());
  raise exception 'FAIL: forged fix allowed';
exception when insufficient_privilege then raise notice 'ok: forged fix blocked';
end $$;

insert into public.rider_locations (trip_id, user_id, lat, lng, accuracy_m, speed_mps, speed_source,
                                    distance_m, moving_s, max_speed_mps, recorded_at)
values ((select id from t_ids), auth.uid(), 10.0880, 77.0590, 8, 20, 'gps', 120000, 7200, 29, now()),
       ((select id from t_ids), auth.uid(), 10.0700, 77.0400, 8, 22, 'gps', 117000, 7000, 29, now() - interval '30 seconds');
-- idempotent retry of the same fix is rejected by the unique key (client uses upsert ignoreDuplicates)
do $$ begin
  insert into public.rider_locations (trip_id, user_id, lat, lng, recorded_at)
  select trip_id, user_id, lat, lng, recorded_at from public.rider_locations limit 1;
  raise exception 'FAIL: duplicate fix allowed';
exception when unique_violation then raise notice 'ok: duplicate fix rejected';
end $$;

select set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-000000000002', false);
insert into public.rider_locations (trip_id, user_id, lat, lng, accuracy_m, speed_mps, speed_source,
                                    distance_m, moving_s, max_speed_mps, recorded_at)
values ((select id from t_ids), auth.uid(), 10.0500, 77.0000, 12, 18, 'gps', 110000, 7300, 26, now());
-- rider cannot change trip status or speed limit directly
do $$ begin
  update public.trips set status = 'ended';
  raise exception 'FAIL: rider updated trip status';
exception when insufficient_privilege then raise notice 'ok: status update blocked';
end $$;
select count(*) = 3 as member_sees_all_fixes from public.rider_locations;

-- Outsider C sees nothing and cannot join a locked trip
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000003', false);
select count(*) = 0 as outsider_sees_no_trips from public.trips;
select count(*) = 0 as outsider_sees_no_fixes from public.rider_locations;
select count(*) = 0 as outsider_sees_no_members from public.trip_members;

select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
update public.trips set locked = true;
select set_config('request.jwt.claim.sub', 'cccccccc-0000-0000-0000-000000000003', false);
do $$ begin
  perform public.join_trip((select join_code from t_ids), 'Chris', null);
  raise exception 'FAIL: joined locked trip';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok: locked trip join blocked (%)', sqlerrm;
end $$;

-- End and summarise
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
select public.end_trip((select id from t_ids));
select rider_name, round(distance_m) dist, round(avg_speed_kmh::numeric,1) avg_kmh,
       round(max_speed_kmh::numeric,1) max_kmh, arrival_rank, fix_count
  from public.trip_history order by arrival_rank nulls last;
select (select arrival_rank from public.trip_history where rider_name = 'Arun') = 1 as arun_arrived_first,
       (select arrival_rank from public.trip_history where rider_name like 'Bala%') is null as bala_not_arrived;
reset role;
\echo 'ALL DB TESTS PASSED'
