"use client";
import { fmtKmh } from "@/lib/format";
import type { RiderView } from "@/lib/race";

/** Current-speed comparison: bar per rider, difference vs you, fastest moving rider highlighted. */
export default function SpeedCompare({ riders, limitKmh, fastestId }: { riders: RiderView[]; limitKmh: number; fastestId: string | null }) {
  const me = riders.find((r) => r.isMe);
  const list = [...riders].sort((a, b) => (b.speedKmh ?? -1) - (a.speedKmh ?? -1));
  const top = Math.max(limitKmh, ...list.map((r) => r.speedKmh ?? 0));
  return (
    <div className="p-3 space-y-2">
      {list.map((r) => {
        const diff = me && me.speedKmh !== null && r.speedKmh !== null && !r.isMe ? r.speedKmh - me.speedKmh : null;
        const fastest = r.userId === fastestId;
        return (
          <div key={r.userId} className={`rounded-xl px-3 py-2 ${fastest ? "bg-neon/10 border border-neon/40" : "bg-white/[.03]"}`}>
            <div className="flex items-center justify-between text-sm">
              <span className="font-semibold truncate">
                {fastest && <span className="text-neon text-[11px] font-semibold mr-1.5">Fastest now</span>}
                {r.isMe ? "You" : r.name}
              </span>
              <span className="font-hud tabular-nums">
                <b className={r.speedKmh !== null && r.speedKmh > limitKmh ? "text-warn" : ""}>{fmtKmh(r.speedKmh)}</b>
                <span className="text-white/40 text-[10px]"> km/h</span>
                {diff !== null && (
                  <span className={`ml-2 text-xs ${diff >= 0 ? "text-volt" : "text-white/50"}`}>
                    {diff >= 0 ? "+" : "−"}
                    {Math.abs(Math.round(diff))}
                  </span>
                )}
              </span>
            </div>
            <div className="h-1.5 mt-1.5 bg-bg rounded-full overflow-hidden relative">
              <div className="h-full rounded-full transition-all duration-700" style={{ width: `${((r.speedKmh ?? 0) / top) * 100}%`, background: r.color }} />
              <div className="absolute top-0 bottom-0 w-px bg-warn/70" style={{ left: `${(limitKmh / top) * 100}%` }} title="Group speed limit" />
            </div>
            {r.speedKmh === null && <div className="text-[10px] text-white/40 mt-1">Speed unavailable (no fresh GPS speed)</div>}
          </div>
        );
      })}
      <p className="text-[11px] text-white/40 pt-1">
        Differences are relative to your current speed. The amber line is the group limit ({limitKmh} km/h) — ride to the road&apos;s legal limit and conditions; this is not a race.
      </p>
    </div>
  );
}
