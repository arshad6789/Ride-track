"use client";
import { useEffect, useState } from "react";
import { haversine } from "@/lib/geo";
import { roadRoute } from "@/lib/routing";
import { fmtAgo, fmtClock, fmtKm, fmtKmh } from "@/lib/format";
import type { RiderView } from "@/lib/race";
import { Avatar, StatusPill } from "./ui";

export default function RiderSheet({
  rider,
  me,
  riders,
  now,
  onClose,
  onFollow,
  following,
  isCreator,
  isGuide,
  onToggleGuide,
}: {
  rider: RiderView;
  me: RiderView | null;
  riders: RiderView[];
  now: number;
  onClose: () => void;
  onFollow: () => void;
  following: boolean;
  isCreator: boolean;
  isGuide: boolean;
  onToggleGuide: () => void;
}) {
  const [road, setRoad] = useState<{ m: number; s: number } | null | "loading" | "error">(null);
  const [aheadRoad, setAheadRoad] = useState<{ name: string; m: number } | null>(null);
  const meLoc = me?.loc;
  const loc = rider.loc;
  const direct = meLoc && loc && !rider.isMe ? haversine(meLoc, loc) : null;

  // Road distance me → rider (routing API, cached ~90 s / ~150 m grid in lib/routing).
  useEffect(() => {
    if (!meLoc || !loc || rider.isMe) return setRoad(null);
    let live = true;
    setRoad((r) => (r && r !== "error" ? r : "loading"));
    roadRoute(meLoc, loc).then((r) => live && setRoad(r ? { m: r.distanceM, s: r.durationS } : "error"));
    return () => {
      live = false;
    };
  }, [meLoc?.lat, meLoc?.lng, loc?.lat, loc?.lng, rider.isMe]); // eslint-disable-line react-hooks/exhaustive-deps

  // Road distance to the rider directly ahead in the standings.
  const ahead = rider.rank && rider.rank > 1 ? riders.find((r) => r.rank === rider.rank! - 1) : null;
  useEffect(() => {
    if (!ahead?.loc || !loc) return setAheadRoad(null);
    let live = true;
    roadRoute(loc, ahead.loc).then((r) => live && setAheadRoad(r ? { name: ahead.isMe ? "you" : ahead.name, m: r.distanceM } : null));
    return () => {
      live = false;
    };
  }, [ahead?.userId, ahead?.loc?.lat, ahead?.loc?.lng, loc?.lat, loc?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const gpsStatus = !loc
    ? "No fix received"
    : (loc.accuracy_m ?? 999) <= 20
      ? `Good (±${Math.round(loc.accuracy_m ?? 0)} m)`
      : (loc.accuracy_m ?? 999) <= 50
        ? `Low accuracy (±${Math.round(loc.accuracy_m ?? 0)} m)`
        : `Poor (±${Math.round(loc.accuracy_m ?? 0)} m)`;

  return (
    <div className="absolute inset-x-0 bottom-0 z-30 p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
      <div className="hud-panel p-4 max-w-lg mx-auto">
        <div className="flex items-center gap-3">
          <Avatar value={rider.avatar} color={rider.color} size={44} />
          <div className="flex-1 min-w-0">
            <div className="font-bold text-lg truncate">{rider.isMe ? `${rider.name} (you)` : rider.name}</div>
            <div className="flex gap-1.5 items-center">
              <StatusPill status={rider.status} />
              {rider.rank && <span className="text-[11px] text-white/60">#{rider.rank} in group</span>}
              {rider.offRoute && <span className="text-[11px] font-semibold text-volt">Other road</span>}
              {isGuide && <span className="text-[11px] font-semibold text-[#f5ff3d]">🧭 Guide</span>}
            </div>
          </div>
          <div className="text-right">
            <div className="font-hud text-3xl font-black tabular-nums">{fmtKmh(rider.speedKmh)}</div>
            <div className="text-[11px] text-white/50">km/h now</div>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 mt-4 text-sm">
          <Row k="Distance travelled" v={fmtKm(rider.travelledM)} />
          <Row k="Remaining" v={`${fmtKm(rider.remainingM)}${rider.remainingSource === "approx" ? " (approx.)" : rider.remainingSource === "road" ? " (by road)" : ""}`} />
          {!rider.isMe && <Row k="Direct distance from you" v={direct === null ? "—" : fmtKm(direct, 2)} />}
          {!rider.isMe && (
            <Row
              k="Road distance from you"
              v={road === "loading" ? "calculating…" : road === "error" ? "unavailable" : road ? fmtKm(road.m, 2) : "—"}
              accent
            />
          )}
          <Row k="Max / avg speed" v={`${fmtKmh(rider.maxKmh)} / ${fmtKmh(rider.avgKmh)} km/h`} />
          <Row
            k="Est. arrival"
            v={rider.arrived ? "Arrived" : rider.etaS !== null ? `~${fmtClock(now + rider.etaS * 1000)} (est.)` : "—"}
          />
          <Row k="Last update" v={loc ? fmtAgo(loc.recorded_at, now) : "—"} />
          <Row k="GPS" v={gpsStatus} />
        </dl>

        {aheadRoad && (
          <p className="mt-3 text-sm text-white/75">
            {rider.isMe ? "You are" : `${rider.name} is`} <b className="text-volt">{fmtKm(aheadRoad.m, 2)}</b> behind {aheadRoad.name} by road.
          </p>
        )}
        <p className="mt-2 text-[10px] text-white/40">
          Speed and position are live GPS. Road distance comes from the routing service; ETA is an estimate from average moving speed.
        </p>

        {isCreator && (
          <button onClick={onToggleGuide} className="w-full mt-3 h-10 rounded-2xl bg-white/5 border border-[#f5ff3d]/40 text-[#f5ff3d] font-semibold text-[14px]">
            {isGuide ? "Remove as guide" : "🧭 Make guide (knows the route)"}
          </button>
        )}
        <div className="flex gap-2 mt-2">
          {!rider.isMe && (
            <button onClick={onFollow} className={`flex-1 h-11 rounded-2xl text-[15px] font-semibold ${following ? "bg-white/5 border border-line" : "bg-[#f5ff3d] text-bg font-bold"}`}>
              {following ? "Stop following" : `Follow ${rider.name.slice(0, 14)}`}
            </button>
          )}
          <button onClick={onClose} className="flex-1 h-11 rounded-2xl bg-white/5 border border-line text-[15px] font-semibold">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] text-white/50">{k}</dt>
      <dd className={`font-semibold tabular-nums ${accent ? "text-volt" : ""}`}>{v}</dd>
    </div>
  );
}
