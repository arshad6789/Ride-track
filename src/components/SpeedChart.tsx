"use client";

export interface Series {
  name: string;
  color: string;
  points: { t: number; kmh: number | null }[];
}

/** Lightweight SVG speed-vs-time chart. Gaps (null speed) break the line rather than being invented. */
export default function SpeedChart({ series, height = 180, limitKmh }: { series: Series[]; height?: number; limitKmh?: number }) {
  const all = series.flatMap((s) => s.points);
  const valid = all.filter((p) => p.kmh !== null) as { t: number; kmh: number }[];
  if (valid.length < 2) return <p className="text-white/45 text-sm p-4">Not enough speed data yet.</p>;
  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const vmax = Math.max(limitKmh ?? 0, ...valid.map((p) => p.kmh)) * 1.1 || 1;
  const W = 600, H = height, L = 34, B = 20, T = 8, R = 8;
  const x = (t: number) => L + ((t - t0) / Math.max(1, t1 - t0)) * (W - L - R);
  const y = (v: number) => T + (1 - v / vmax) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => Math.round(vmax * k));
  const mins = Math.round((t1 - t0) / 60000);

  const paths = series.map((s) => {
    let d = "";
    let pen = false;
    for (const p of [...s.points].sort((a, b) => a.t - b.t)) {
      if (p.kmh === null) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.kmh).toFixed(1)}`;
      pen = true;
    }
    return { ...s, d };
  });

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Speed versus time">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#1c2533" />
            <text x={L - 6} y={y(v) + 3} fontSize="10" textAnchor="end" fill="#ffffff70">
              {v}
            </text>
          </g>
        ))}
        {limitKmh && <line x1={L} x2={W - R} y1={y(limitKmh)} y2={y(limitKmh)} stroke="#ffb020" strokeDasharray="4 4" opacity=".7" />}
        {paths.map((p) => (
          <path key={p.name} d={p.d} fill="none" stroke={p.color} strokeWidth="2" strokeLinejoin="round" />
        ))}
        <text x={L} y={H - 4} fontSize="10" fill="#ffffff70">
          0
        </text>
        <text x={W - R} y={H - 4} fontSize="10" textAnchor="end" fill="#ffffff70">
          {mins} min
        </text>
      </svg>
      {series.length > 1 && (
        <div className="flex flex-wrap gap-3 px-1 text-xs">
          {series.map((s) => (
            <span key={s.name} className="flex items-center gap-1.5">
              <i className="w-3 h-1 rounded" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
