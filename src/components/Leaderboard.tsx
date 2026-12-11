"use client";
import { fmtAgo, fmtKm, fmtKmh } from "@/lib/format";
import type { RiderView } from "@/lib/race";
import { Avatar, StatusPill } from "./ui";

export default function Leaderboard({
  riders,
  limitKmh,
  selectedId,
  onSelect,
  now,
  guideId,
  followId,
}: {
  guideId?: string | null;
  followId?: string | null;
  riders: RiderView[];
  limitKmh: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  now: number;
}) {
  if (!riders.length) return <p className="text-white/50 text-sm p-4">No riders yet.</p>;
  return (
    <ol className="divide-y divide-line">
      {riders.map((r) => {
        const over = r.speedKmh !== null && r.speedKmh > limitKmh;
        return (
          <li key={r.userId}>
            <button
              onClick={() => onSelect(r.userId)}
              className={`w-full text-left px-3 py-2.5 flex items-center gap-3 ${selectedId === r.userId ? "bg-white/5" : ""}`}
            >
              <div className="w-8 text-center font-bold text-base text-white/50" style={{}}>
                {r.rank === null ? "–" : r.rank}
              </div>
              <Avatar value={r.avatar} color={r.color} size={34} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold truncate">{r.isMe ? `${r.name} (you)` : r.name}</span>
                  <StatusPill status={r.status} />
                  {r.userId === guideId && <span className="text-[11px] font-semibold px-2 rounded-full bg-[#f5ff3d]/15 text-[#f5ff3d]">🧭 Guide</span>}
                  {r.userId === followId && <span className="text-[11px] font-semibold px-2 rounded-full bg-[#f5ff3d]/15 text-[#f5ff3d]">Following</span>}
                  {r.offRoute && <span className="text-[11px] font-semibold px-2 rounded-full bg-volt/15 text-volt">Other road</span>}
                  {r.arrived && <span className="text-[11px] font-semibold px-2 rounded-full bg-neon/15 text-neon">Arrived</span>}
                </div>
                <div className="text-[11px] text-white/55 mt-0.5 flex flex-wrap gap-x-3">
                  <span>Done {fmtKm(r.travelledM)}</span>
                  <span>
                    Left {fmtKm(r.remainingM)}
                    {r.remainingSource === "approx" && "≈"}
                  </span>
                  <span>
                    {r.rank === 1 ? "In front" : r.gapToLeaderM !== null ? `${fmtKm(r.gapToLeaderM)} behind front` : ""}
                  </span>
                  <span>{r.loc ? fmtAgo(r.loc.recorded_at, now) : "no fix"}</span>
                </div>
              </div>
              <div className="text-right w-14">
                <div className={`font-hud text-xl font-bold tabular-nums ${over ? "text-warn" : "text-white"}`}>{fmtKmh(r.speedKmh)}</div>
                <div className="text-[10px] text-white/40">km/h</div>
              </div>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
