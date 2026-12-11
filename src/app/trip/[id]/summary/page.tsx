"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ensureSession, errMsg, supabase } from "@/lib/supabase";
import { downsample } from "@/lib/geo";
import { mpsToKmh } from "@/lib/speed";
import { fmtDuration, fmtKm, fmtKmh } from "@/lib/format";
import type { Member, Trip, TripHistoryRow, TripRoute } from "@/lib/types";
import SpeedChart from "@/components/SpeedChart";
import { Avatar, Card } from "@/components/ui";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

type Pt = { user_id: string; lat: number; lng: number; speed_mps: number | null; recorded_at: string };

export default function Summary() {
  const { id } = useParams<{ id: string }>();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [hist, setHist] = useState<TripHistoryRow[]>([]);
  const [route, setRoute] = useState<TripRoute | null>(null);
  const [pts, setPts] = useState<Pt[]>([]);
  const [focus, setFocus] = useState<string | "all">("all");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        await ensureSession();
        const sb = supabase();
        const { data: t, error: te } = await sb.from("trips").select("*").eq("id", id).maybeSingle();
        if (te) throw te;
        if (!t) throw new Error("Trip not found, or you are not a member.");
        setTrip(t as Trip);
        // Refresh results so late offline uploads are included.
        if ((t as Trip).status === "ended") await sb.rpc("compute_trip_history", { p_trip: id });
        const [{ data: m }, { data: h }, { data: r }] = await Promise.all([
          sb.from("trip_members").select("*").eq("trip_id", id).order("joined_at"),
          sb.from("trip_history").select("*").eq("trip_id", id),
          sb.from("trip_routes").select("*").eq("trip_id", id).maybeSingle(),
        ]);
        setMembers((m ?? []) as Member[]);
        setHist((h ?? []) as TripHistoryRow[]);
        setRoute((r as TripRoute) ?? null);
        // Full route history, paged (PostgREST caps responses at 1000 rows by default).
        const all: Pt[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb
            .from("rider_locations")
            .select("user_id, lat, lng, speed_mps, recorded_at")
            .eq("trip_id", id)
            .order("recorded_at")
            .range(from, from + 999);
          if (error) throw error;
          all.push(...((data ?? []) as Pt[]));
          if (!data || data.length < 1000 || all.length > 100_000) break;
        }
        setPts(all);
      } catch (e) {
        setError(errMsg(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  const byUser = useMemo(() => {
    const g: Record<string, Pt[]> = {};
    for (const p of pts) (g[p.user_id] ??= []).push(p);
    return g;
  }, [pts]);

  const color = (uid: string) => members.find((m) => m.user_id === uid)?.color ?? "#fff";
  const name = (uid: string) => members.find((m) => m.user_id === uid)?.rider_name ?? "Rider";

  const trails = useMemo(() => {
    const out: Record<string, { color: string; coords: [number, number][] }> = {};
    for (const [uid, list] of Object.entries(byUser)) {
      if (focus !== "all" && focus !== uid) continue;
      out[uid] = { color: color(uid), coords: downsample(list.map((p) => [p.lng, p.lat] as [number, number]), 3000) };
    }
    return out;
  }, [byUser, focus, members]); // eslint-disable-line react-hooks/exhaustive-deps

  const series = useMemo(
    () =>
      Object.entries(byUser)
        .filter(([uid]) => focus === "all" || focus === uid)
        .map(([uid, list]) => ({
          name: name(uid),
          color: color(uid),
          points: downsample(list, 600).map((p) => ({ t: Date.parse(p.recorded_at), kmh: p.speed_mps === null ? null : mpsToKmh(p.speed_mps) })),
        })),
    [byUser, focus, members], // eslint-disable-line react-hooks/exhaustive-deps
  );

  if (error) return <main className="p-6 text-center text-danger">{error}</main>;
  if (loading || !trip) return <main className="p-6 text-center font-hud text-white/50 animate-pulse">LOADING SUMMARY…</main>;

  const duration = trip.started_at && trip.ended_at ? (Date.parse(trip.ended_at) - Date.parse(trip.started_at)) / 1000 : null;
  const sorted = [...hist].sort((a, b) => (a.arrival_rank ?? 99) - (b.arrival_rank ?? 99) || b.distance_m - a.distance_m);
  const longest = Math.max(0, ...hist.map((h) => h.distance_m));
  const topSpeed = hist.reduce<TripHistoryRow | null>((a, b) => ((b.max_speed_kmh ?? 0) > (a?.max_speed_kmh ?? 0) ? b : a), null);

  return (
    <main className="max-w-2xl mx-auto px-4 pt-[max(16px,env(safe-area-inset-top))] pb-12">
      <Link href="/" className="text-sm text-white/50">← Home</Link>
      <h1 className="font-hud text-xl font-black tracking-wider mt-3">{trip.name}</h1>
      <p className="text-xs text-white/50">
        {trip.start_label.split(",")[0]} → {trip.dest_label.split(",")[0]} · {trip.status === "ended" ? "Finished" : "In progress"}
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-4">
        <Tile label="Planned route" value={fmtKm(route?.distance_m)} />
        <Tile label="Longest ridden" value={fmtKm(longest)} />
        <Tile label="Duration" value={fmtDuration(duration)} />
        <Tile label="Top speed" value={`${fmtKmh(topSpeed?.max_speed_kmh)} km/h`} sub={topSpeed?.rider_name} />
      </div>

      <Card className="mt-4 h-72 relative overflow-hidden">
        <RaceMap
          route={route?.coordinates ?? null}
          start={[trip.start_lng, trip.start_lat]}
          dest={[trip.dest_lng, trip.dest_lat]}
          riders={[]}
          trails={trails}
          selectedId={null}
          followId={null}
          fitNonce={1}
          onSelect={() => {}}
        />
      </Card>

      <div className="flex gap-2 overflow-x-auto mt-3 pb-1">
        <Chip on={focus === "all"} onClick={() => setFocus("all")}>All riders</Chip>
        {members.map((m) => (
          <Chip key={m.user_id} on={focus === m.user_id} onClick={() => setFocus(m.user_id)} color={m.color}>
            {m.rider_name}
          </Chip>
        ))}
      </div>

      <h2 className="font-hud text-xs tracking-[.25em] text-white/50 mt-6 mb-2">ARRIVAL ORDER & RIDER STATS</h2>
      <Card className="divide-y divide-line">
        {sorted.length === 0 && <p className="p-4 text-sm text-white/50">Results appear when the trip ends.</p>}
        {sorted.map((h) => {
          const m = members.find((x) => x.user_id === h.user_id);
          return (
            <div key={h.user_id} className="p-3 flex items-center gap-3">
              <div className="w-7 font-hud font-black text-center">{h.arrival_rank ?? "–"}</div>
              <Avatar value={m?.avatar ?? null} color={m?.color} size={34} />
              <div className="flex-1 min-w-0">
                <div className="font-semibold truncate">{h.rider_name}</div>
                <div className="text-[11px] text-white/55 flex flex-wrap gap-x-3">
                  <span>{fmtKm(h.distance_m)}</span>
                  <span>avg {fmtKmh(h.avg_speed_kmh)} km/h</span>
                  <span>max {fmtKmh(h.max_speed_kmh)} km/h</span>
                  <span>moving {fmtDuration(h.moving_s)}</span>
                  <span>{h.arrived_at ? `arrived ${new Date(h.arrived_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "did not reach destination"}</span>
                </div>
              </div>
            </div>
          );
        })}
      </Card>

      <h2 className="font-hud text-xs tracking-[.25em] text-white/50 mt-6 mb-2">SPEED HISTORY</h2>
      <Card className="p-3">
        <SpeedChart series={series} limitKmh={trip.speed_limit_kmh} height={220} />
      </Card>
      <p className="text-[11px] text-white/40 mt-3">
        Distances and speeds come from each rider&apos;s filtered GPS fixes. Average speed = distance ÷ time spent moving (above 5 km/h). Arrival = first accurate fix within 250 m of the destination.
      </p>
    </main>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-3">
      <div className="font-hud text-lg font-bold">{value}</div>
      <div className="text-[10px] font-hud tracking-wider text-white/45 uppercase">{label}</div>
      {sub && <div className="text-[11px] text-volt truncate">{sub}</div>}
    </Card>
  );
}

function Chip({ on, onClick, children, color }: { on: boolean; onClick: () => void; children: React.ReactNode; color?: string }) {
  return (
    <button
      onClick={onClick}
      className={`shrink-0 h-8 px-3 rounded-full text-xs border ${on ? "bg-white/10 border-white/40" : "border-line text-white/60"}`}
      style={color && on ? { borderColor: color, color } : undefined}
    >
      {children}
    </button>
  );
}
