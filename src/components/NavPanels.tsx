"use client";
import { fmtAgo, fmtClock, fmtKmh } from "@/lib/format";
import { fmtNavDist, instruction, type NavLive, type NavStep } from "@/lib/nav";
import type { RiderView } from "@/lib/race";
import { Avatar } from "./ui";

/** Turn arrow drawn from the manoeuvre's angle (Google-Maps-like). */
export function TurnIcon({ step, size = 48 }: { step: NavStep | null; size?: number }) {
  const t = step?.type ?? "continue";
  const m = step?.modifier ?? "straight";
  const s = { width: size, height: size };
  if (t === "arrive")
    return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden="true">
        <path d="M24 44 C24 44 10 28 10 19 A14 14 0 0 1 38 19 C38 28 24 44 24 44 Z" fill="#fff" />
        <circle cx="24" cy="19" r="5" fill="#1e8e3e" />
      </svg>
    );
  if (t === "roundabout" || t === "rotary")
    return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden="true" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round">
        <circle cx="24" cy="22" r="8" />
        <path d="M24 44 V30" />
        <path d="M31 16 L40 8" />
        <path d="M33 8 H40 V15" />
      </svg>
    );
  if (m === "uturn")
    return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden="true" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M30 44 V18 A8 8 0 0 0 14 18 V30" />
        <path d="M8 24 L14 31 L20 24" />
      </svg>
    );
  const deg = { straight: 0, "slight right": 45, right: 90, "sharp right": 135, "slight left": -45, left: -90, "sharp left": -135 }[m] ?? 0;
  const a = (deg * Math.PI) / 180;
  const ex = 24 + 15 * Math.sin(a), ey = 22 - 15 * Math.cos(a);
  const head = (ang: number) => {
    const p = (r: number, d: number) => `${ex + r * Math.sin(ang + d)},${ey - r * Math.cos(ang + d)}`;
    return `M${p(-9, -0.6)} L${ex},${ey} L${p(-9, 0.6)}`;
  };
  return (
    <svg viewBox="0 0 48 48" style={s} aria-hidden="true" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={`M24 46 V22 L${ex} ${ey}`} />
      <path d={head(a)} />
    </svg>
  );
}

/** Green instruction card at the top. */
export function NavTop({ live, target, loading }: { live: NavLive | null; target: RiderView; loading: boolean }) {
  if (!live || !live.next) {
    return (
      <div className="rounded-2xl bg-[#1e8e3e] px-4 py-3 shadow-lg text-white">
        <div className="text-[17px] font-bold">{loading ? "Finding the way to " : "Heading to "}{target.name}…</div>
      </div>
    );
  }
  return (
    <div className="rounded-2xl overflow-hidden shadow-lg">
      <div className="bg-[#1e8e3e] px-4 py-3 flex items-center gap-3 text-white">
        <TurnIcon step={live.next} size={52} />
        <div className="min-w-0">
          <div className="text-[26px] leading-tight font-extrabold">{fmtNavDist(live.distToNextM ?? 0)}</div>
          <div className="text-[16px] font-semibold leading-snug">{instruction(live.next, target.name)}</div>
        </div>
      </div>
      {live.then && (
        <div className="bg-[#176f31] px-4 py-1.5 flex items-center gap-2 text-white text-[14px] font-semibold">
          Then <TurnIcon step={live.then} size={22} />
        </div>
      )}
    </div>
  );
}

/** Bottom sheet: time/distance to the friend, their status, controls. */
export function NavBottom({
  live,
  target,
  now,
  voice,
  onVoice,
  onRecenter,
  onStop,
  error,
}: {
  live: NavLive | null;
  target: RiderView;
  now: number;
  voice: boolean;
  onVoice: () => void;
  onRecenter: () => void;
  onStop: () => void;
  error: string | null;
}) {
  const caughtUp = live && live.remainingM < 60;
  const stale = target.status !== "online";
  const mins = live ? Math.max(1, Math.round(live.remainingS / 60)) : null;
  return (
    <div className="bg-[#111822] border-t border-line rounded-t-3xl px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(0,0,0,.45)]">
      <div className="mx-auto w-10 h-1 rounded-full bg-white/20 mb-3" />
      <div className="flex items-center gap-3">
        <button onClick={onStop} className="w-12 h-12 rounded-full bg-white/10 grid place-items-center text-xl" aria-label="Stop following">
          ✕
        </button>
        <div className="flex-1 min-w-0 text-center">
          {caughtUp ? (
            <div className="text-[20px] font-extrabold text-neon">You&apos;re with {target.name} 🎉</div>
          ) : (
            <>
              <div className="text-[22px] font-extrabold text-[#34c759] leading-tight">{mins !== null ? `${mins} min` : "—"}</div>
              <div className="text-[13px] text-white/60">
                {live ? fmtNavDist(live.remainingM) : "—"}
                {live && ` · ${fmtClock(now + live.remainingS * 1000)}`}
              </div>
            </>
          )}
        </div>
        <div className="flex gap-2">
          <button onClick={onVoice} className="w-12 h-12 rounded-full bg-white/10 grid place-items-center text-lg" aria-label={voice ? "Mute voice" : "Turn on voice"}>
            {voice ? "🔊" : "🔇"}
          </button>
          <button onClick={onRecenter} className="w-12 h-12 rounded-full bg-white/10 grid place-items-center text-lg" aria-label="Re-centre">
            ◎
          </button>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2.5 bg-white/5 rounded-2xl px-3 py-2">
        <Avatar value={target.avatar} color={target.color} size={32} />
        <div className="flex-1 min-w-0 text-[13px]">
          <div className="font-semibold truncate">Following {target.name}</div>
          <div className={stale ? "text-warn" : "text-white/55"}>
            {stale && target.loc
              ? `Last seen ${fmtAgo(target.loc.recorded_at, now)} — going to that spot`
              : target.speedKmh !== null
                ? `Moving at ${fmtKmh(target.speedKmh)} km/h`
                : "Stopped or no speed"}
          </div>
        </div>
      </div>
      {error && <div className="text-[12px] text-warn mt-2">Couldn&apos;t update the route ({error}). Retrying…</div>}
    </div>
  );
}
