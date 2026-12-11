"use client";
import { fmtKmh } from "@/lib/format";
import type { GroupSpeed } from "@/lib/race";

interface Props {
  speedKmh: number | null; // null → unavailable, never invented
  confidence: "good" | "low" | "none" | null;
  source: "gps" | "derived" | null;
  maxKmh: number | null;
  avgKmh: number | null;
  group: GroupSpeed;
  limitKmh: number;
  compact: boolean;
  onToggle: () => void;
}

/** Racing-style speedometer. Warnings are informational only (colour + text, no sound/flash). */
export default function SpeedHUD(p: Props) {
  const over = p.speedKmh !== null && p.speedKmh > p.limitKmh;
  const pct = p.speedKmh === null ? 0 : Math.min(1, p.speedKmh / Math.max(p.limitKmh * 1.5, 120));
  const arc = 251; // ≈ length of the semicircle path below
  const color = over ? "#ffb020" : "#39ff88";

  if (p.compact) {
    return (
      <button onClick={p.onToggle} className="hud-panel px-3 py-2 flex items-baseline gap-1.5" aria-label="Expand speedometer">
        <span className="font-hud text-3xl font-black tabular-nums" style={{ color }}>
          {fmtKmh(p.speedKmh)}
        </span>
        <span className="text-[11px] text-white/50">km/h</span>
        {over && <span className="ml-1 text-[10px] font-hud text-warn">above limit</span>}
      </button>
    );
  }

  return (
    <div className={`hud-panel p-3 w-[min(92vw,360px)] ${over ? "border-warn/60" : ""}`}>
      <button onClick={p.onToggle} className="w-full" aria-label="Collapse speedometer">
        <div className="relative mx-auto w-[200px] h-[112px]">
          <svg viewBox="0 0 200 110" className="absolute inset-0">
            <path d="M20 100 A80 80 0 0 1 180 100" stroke="#1c2533" strokeWidth="12" fill="none" strokeLinecap="round" />
            <path
              d="M20 100 A80 80 0 0 1 180 100"
              stroke={color}
              strokeWidth="12"
              fill="none"
              strokeLinecap="round"
              strokeDasharray={`${arc * pct} ${arc}`}
              style={{ filter: `drop-shadow(0 0 6px ${color})`, transition: "stroke-dasharray .6s ease" }}
            />
          </svg>
          <div className="absolute inset-x-0 bottom-0 text-center">
            <div className="font-hud text-[52px] leading-none font-black tabular-nums" style={{ color }}>
              {fmtKmh(p.speedKmh)}
            </div>
            <div className="text-[11px] text-white/55">Your speed · km/h</div>
          </div>
        </div>
      </button>

      <div className="flex justify-center gap-2 mt-1 min-h-[18px]">
        {p.speedKmh === null && (
          <span className="text-[10px] font-hud text-white/60 bg-white/10 rounded px-1.5">Speed unavailable (GPS)</span>
        )}
        {p.speedKmh !== null && p.confidence === "low" && (
          <span className="text-[10px] font-hud text-warn bg-warn/10 rounded px-1.5">Weak GPS</span>
        )}
        {p.speedKmh !== null && p.source === "derived" && (
          <span className="text-[10px] font-hud text-volt bg-volt/10 rounded px-1.5">Estimated from movement</span>
        )}
        {over && <span className="text-[10px] font-hud text-warn bg-warn/10 rounded px-1.5">Above group limit {p.limitKmh}</span>}
      </div>

      <div className="grid grid-cols-4 gap-1 mt-2 text-center">
        <Stat label="Max" value={fmtKmh(p.maxKmh)} />
        <Stat label="Average" value={fmtKmh(p.avgKmh)} />
        <Stat label="Group fastest" value={fmtKmh(p.group.maxNowKmh)} sub={p.group.fastest?.isMe ? "you" : p.group.fastest?.name} />
        <Stat label="Group average" value={fmtKmh(p.group.avgNowKmh)} sub={p.group.movingCount ? `${p.group.movingCount} moving` : undefined} />
      </div>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-bg/60 rounded-lg py-1.5">
      <div className="font-hud text-lg font-bold tabular-nums text-white">{value}</div>
      <div className="text-[10px] text-white/50">{label}</div>
      {sub && <div className="text-[9px] text-volt truncate px-1">{sub}</div>}
    </div>
  );
}
