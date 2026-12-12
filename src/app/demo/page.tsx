"use client";
/**
 * Portfolio demo: simulated riders moving along a real road route (Fort Kochi → Edappally),
 * no account, no GPS, nothing saved. Uses the same map, group list and follow navigation as the real app.
 */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { bearing, prepareRoute, sliceRoute, type PreparedRoute } from "@/lib/geo";
import { computeStandings } from "@/lib/race";
import { useFollowNav } from "@/hooks/useFollowNav";
import type { LocationRow, Member } from "@/lib/types";
import type { MapRider } from "@/components/RaceMap";
import Leaderboard from "@/components/Leaderboard";
import { NavBottom, NavTop } from "@/components/NavPanels";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

const FROM = { lat: 9.9658, lng: 76.2421, label: "Fort Kochi" };
const TO = { lat: 10.0275, lng: 76.3079, label: "Edappally" };
const ME = "demo-me";
const GUIDE = "demo-rahul";

// id, name, avatar, colour, start (m along route), speed (m/s)
const RIDERS: [string, string, string, string, number, number][] = [
  [GUIDE, "Rahul", "🧭", "#ff4dd2", 1400, 12.5],
  ["demo-anu", "Anu", "🔥", "#2ec5ff", 900, 12.0],
  [ME, "Arshad", "🏍️", "#1a73e8", 250, 14.0],
  ["demo-dev", "Dev", "⚡", "#ffb020", 60, 11.5],
];

function pointAt(r: PreparedRoute, along: number) {
  const a = Math.max(0, Math.min(r.total, along));
  let i = 0;
  while (i < r.cum.length - 2 && r.cum[i + 1] < a) i++;
  const seg = r.cum[i + 1] - r.cum[i] || 1;
  const t = (a - r.cum[i]) / seg;
  const [x1, y1] = r.coords[i], [x2, y2] = r.coords[i + 1];
  const p = { lng: x1 + (x2 - x1) * t, lat: y1 + (y2 - y1) * t };
  return { ...p, heading: bearing({ lng: x1, lat: y1 }, { lng: x2, lat: y2 }) };
}

export default function DemoPage() {
  const [route, setRoute] = useState<PreparedRoute | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<"follow" | "group">("follow");
  const [now, setNow] = useState(Date.now());
  const [voice, setVoice] = useState(false);
  const [fitNonce, setFitNonce] = useState(0);
  const pos = useRef<Record<string, number>>(Object.fromEntries(RIDERS.map((r) => [r[0], r[4]])));
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const qs = new URLSearchParams({ from: `${FROM.lng},${FROM.lat}`, to: `${TO.lng},${TO.lat}`, geometry: "1" });
    fetch(`/api/route?${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("routing unavailable"))))
      .then((j) => setRoute(prepareRoute(j.coordinates)))
      .catch((e) => setError(String(e.message ?? e)));
  }, []);

  // Move everyone forward once a second; restart the ride when the guide reaches the end.
  useEffect(() => {
    if (!route) return;
    const t = setInterval(() => {
      for (const [id, , , , , v] of RIDERS) pos.current[id] += v * (0.9 + Math.random() * 0.2);
      if (pos.current[GUIDE] >= route.total || pos.current[ME] >= pos.current[GUIDE] - 25)
        for (const r of RIDERS) pos.current[r[0]] = r[4];
      setNow(Date.now());
      setTick((x) => x + 1);
    }, 1000);
    return () => clearInterval(t);
  }, [route]);

  const members: Member[] = useMemo(
    () =>
      RIDERS.map(([id, name, avatar, color], i) => ({
        trip_id: "demo",
        user_id: id,
        rider_name: name,
        avatar,
        color,
        role: i === 0 ? "creator" : "rider",
        sharing_status: "sharing",
        joined_at: "",
        last_seen_at: null,
      })),
    [],
  );

  const latest = useMemo(() => {
    const out: Record<string, LocationRow> = {};
    if (!route) return out;
    for (const [id, , , , , v] of RIDERS) {
      const p = pointAt(route, pos.current[id]);
      out[id] = {
        trip_id: "demo",
        user_id: id,
        lat: p.lat,
        lng: p.lng,
        accuracy_m: 6,
        speed_mps: v * (0.92 + Math.random() * 0.16),
        speed_source: "gps",
        heading: p.heading,
        altitude: null,
        distance_m: pos.current[id],
        moving_s: Math.max(60, Math.round(pos.current[id] / v)),
        max_speed_mps: v * 1.25,
        recorded_at: new Date(now).toISOString(),
      };
    }
    return out;
  }, [route, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const views = useMemo(
    () => (route ? computeStandings({ members, latest, route, dest: TO, meId: ME, now }) : []),
    [members, latest, route, now],
  );
  const target = views.find((v) => v.userId === GUIDE) ?? null;
  const me = views.find((v) => v.userId === ME) ?? null;
  const following = mode === "follow";
  // Leaving follow mode: zoom out to show the whole group.
  useEffect(() => {
    if (!following) {
      const t = setTimeout(() => setFitNonce((n) => n + 1), 700);
      return () => clearTimeout(t);
    }
  }, [following]);
  const fnav = useFollowNav(me?.loc ?? null, target?.loc ?? null, following && !!route);

  const riders: MapRider[] = views
    .filter((v) => v.loc)
    .filter((v) => !following || v.userId === ME || v.userId === GUIDE)
    .map((v) => ({ id: v.userId, name: v.name, color: v.color, lng: v.loc!.lng, lat: v.loc!.lat, heading: v.loc!.heading, speedKmh: v.speedKmh, status: v.status, isMe: v.isMe, offRoute: false, avatar: v.avatar }));

  const routeAhead = useMemo(() => (route && me?.progressM ? sliceRoute(route, me.progressM) : route?.coords ?? null), [route, me?.progressM]);
  const navCam = following && me?.loc ? { lng: me.loc.lng, lat: me.loc.lat, bearing: Math.round(me.loc.heading ?? 0) } : null;

  const switcher = (
    <div className="hud-panel p-1 flex gap-1 text-[13px] font-semibold">
      <span className="px-2.5 py-1.5 rounded-xl bg-[#ffb020] text-bg">Demo</span>
      <button onClick={() => setMode("follow")} className={`px-3 py-1.5 rounded-xl ${following ? "bg-white/15" : "text-white/60"}`}>
        Follow the guide
      </button>
      <button onClick={() => setMode("group")} className={`px-3 py-1.5 rounded-xl ${!following ? "bg-white/15" : "text-white/60"}`}>
        Group view
      </button>
    </div>
  );

  if (error)
    return (
      <main className="min-h-[100dvh] grid place-items-center p-6 text-center">
        <div>
          <p>The demo couldn&apos;t load a road route right now ({error}).</p>
          <button onClick={() => location.reload()} className="text-volt mt-3">Try again</button>
        </div>
      </main>
    );

  return (
    <main className="fixed inset-0 overflow-hidden bg-bg">
      <RaceMap
        route={following ? null : routeAhead}
        start={[FROM.lng, FROM.lat]}
        dest={[TO.lng, TO.lat]}
        riders={riders}
        trails={{}}
        selectedId={null}
        followId={null}
        fitNonce={fitNonce}
        onSelect={() => setMode("follow")}
        followLine={following ? fnav.live?.ahead ?? null : null}
        navCam={navCam}
        padding={{ top: 160, bottom: 300 }}
      />

      {!route && (
        <div className="absolute inset-0 grid place-items-center text-white/60 animate-pulse">Loading the demo ride…</div>
      )}

      {route && following && target ? (
        <>
          <div className="absolute top-0 inset-x-0 z-20 p-3 pt-[max(12px,env(safe-area-inset-top))] space-y-2 max-w-lg mx-auto">
            <NavTop live={fnav.live} target={target} loading={!fnav.nav} />
            <div className="flex justify-center">{switcher}</div>
          </div>
          <div className="absolute bottom-0 inset-x-0 z-20 max-w-lg mx-auto">
            <NavBottom
              live={fnav.live}
              target={target}
              now={now}
              voice={voice}
              onVoice={() => setVoice((v) => !v)}
              onRecenter={() => setFitNonce((n) => n + 1)}
              onStop={() => setMode("group")}
              error={fnav.error}
            />
          </div>
        </>
      ) : route ? (
        <>
          <div className="absolute top-0 inset-x-0 z-20 p-3 pt-[max(12px,env(safe-area-inset-top))] space-y-2 max-w-lg mx-auto">
            <div className="hud-panel px-4 py-2.5">
              <div className="font-bold">Sunday ride · {FROM.label} → {TO.label}</div>
              <div className="text-[12px] text-white/55">4 riders on the road · simulated so you can try it without a group</div>
            </div>
            <div className="flex justify-center">{switcher}</div>
          </div>
          <div className="absolute bottom-0 inset-x-0 z-20 p-2 pb-[max(8px,env(safe-area-inset-bottom))]">
            <div className="hud-panel max-w-lg mx-auto overflow-hidden">
              <div className="px-3 pt-2.5 pb-1 text-[14px] font-semibold text-neon">Group</div>
              <div className="max-h-[34dvh] overflow-y-auto">
                <Leaderboard riders={views} limitKmh={80} selectedId={null} onSelect={() => setMode("follow")} now={now} guideId={GUIDE} followId={null} />
              </div>
              <div className="p-3 pt-1">
                <button onClick={() => setMode("follow")} className="w-full h-12 rounded-2xl bg-[#1a73e8] text-[#fff] font-bold">
                  🧭 Follow Rahul (guide)
                </button>
                <p className="text-[11px] text-white/40 mt-2 text-center">
                  Real trips use live GPS from each phone. <Link href="/" className="underline">Open the real app</Link>
                </p>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </main>
  );
}
