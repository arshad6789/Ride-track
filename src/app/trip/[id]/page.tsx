"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ensureSession, errMsg, supabase } from "@/lib/supabase";
import { useTripData } from "@/hooks/useTripData";
import { useGeoTracker } from "@/hooks/useGeoTracker";
import { useFollowNav } from "@/hooks/useFollowNav";
import { computeStandings, groupSpeed } from "@/lib/race";
import { roadRoute } from "@/lib/routing";
import { bearing, haversine, pointAlong, prepareRoute, sliceRoute, type PreparedRoute } from "@/lib/geo";
import { fmtNavDist, instruction } from "@/lib/nav";
import { mpsToKmh } from "@/lib/speed";
import { fmtAgo, fmtDuration, fmtKm } from "@/lib/format";
import type { LocationRow } from "@/lib/types";
import type { MapRider } from "@/components/RaceMap";
import SpeedHUD from "@/components/SpeedHUD";
import Leaderboard from "@/components/Leaderboard";
import SpeedCompare from "@/components/SpeedCompare";
import SpeedChart from "@/components/SpeedChart";
import RiderSheet from "@/components/RiderSheet";
import SharePanel from "@/components/SharePanel";
import { NavBottom, NavTop } from "@/components/NavPanels";
import { Avatar, StatusPill } from "@/components/ui";

const RaceMap = dynamic(() => import("@/components/RaceMap"), { ssr: false });

type Tab = "board" | "speed" | "graph" | "trip";

function say(text: string) {
  try {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-IN";
    window.speechSynthesis.speak(u);
  } catch {}
}
const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function TripScreen() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<Tab>("board");
  const [panelOpen, setPanelOpen] = useState(true);
  const [hudCompact, setHudCompact] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);
  const [follow, setFollow] = useState<string | null>(null);
  const [fitNonce, setFitNonce] = useState(0);
  const [showShare, setShowShare] = useState(search.get("share") === "1");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [roadRemaining, setRoadRemaining] = useState<Record<string, number>>({});
  const [voice, setVoice] = useState(true);
  const hints = useRef<Record<string, number | undefined>>({});

  // The rider I'm following and the voice setting survive reloads.
  useEffect(() => {
    try {
      setFollow(localStorage.getItem(`ridetrack-follow-${id}`));
      setVoice(localStorage.getItem("ridetrack-voice") !== "off");
    } catch {}
  }, [id]);
  useEffect(() => {
    try {
      if (follow) localStorage.setItem(`ridetrack-follow-${id}`, follow);
      else localStorage.removeItem(`ridetrack-follow-${id}`);
    } catch {}
  }, [follow, id]);
  useEffect(() => {
    try {
      localStorage.setItem("ridetrack-voice", voice ? "on" : "off");
    } catch {}
  }, [voice]);

  useEffect(() => {
    ensureSession()
      .then((s) => setUserId(s.user.id))
      .catch((e) => setAuthError(errMsg(e)));
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const { trip, setTrip, members, route, routeMeta, tracks, loading, error, live } = useTripData(id, !!userId);
  const meMember = members.find((m) => m.user_id === userId) ?? null;
  const sharing = meMember?.sharing_status === "sharing";
  const isCreator = !!trip && trip.creator_id === userId;

  const geo = useGeoTracker({
    tripId: id,
    userId,
    watch: !!trip && trip.status !== "ended" && sharing,
    upload: trip?.status === "active" && sharing,
  });

  const latest = useMemo(() => {
    const out: Record<string, LocationRow | null> = {};
    for (const m of members) out[m.user_id] = tracks[m.user_id]?.latest ?? null;
    if (userId && geo.fix && trip?.status === "active") {
      const f = geo.fix;
      const mine = out[userId];
      if (!mine || f.timestamp >= Date.parse(mine.recorded_at)) {
        out[userId] = {
          trip_id: id,
          user_id: userId,
          lat: f.lat,
          lng: f.lng,
          accuracy_m: f.accuracy,
          speed_mps: f.speedMps,
          speed_source: f.speedSource,
          heading: f.heading,
          altitude: f.altitude,
          distance_m: f.distanceM,
          moving_s: f.movingS,
          max_speed_mps: f.maxSpeedMps,
          recorded_at: new Date(f.timestamp).toISOString(),
        };
      }
    }
    return out;
  }, [members, tracks, geo.fix, userId, id, trip?.status]);

  // Riders who start somewhere else get their own road to the destination.
  const routes = useMemo(() => {
    const out: Record<string, PreparedRoute> = {};
    for (const m of members) if (m.route_coords && m.route_coords.length > 1) out[m.user_id] = prepareRoute(m.route_coords);
    return out;
  }, [members]);

  const views = useMemo(() => {
    if (!trip) return [];
    const v = computeStandings({
      members,
      latest,
      route,
      dest: { lat: trip.dest_lat, lng: trip.dest_lng },
      meId: userId,
      now,
      roadRemaining,
      hints: hints.current,
      routes,
    });
    v.forEach((r) => (hints.current[r.userId] = r.segIndex));
    return v;
  }, [trip, members, latest, route, userId, now, roadRemaining, routes]);

  // First GPS fix away from the trip's start point: plan and save my own route to the destination.
  const planned = useRef(false);
  useEffect(() => {
    const f = geo.fix;
    if (!trip || !userId || !meMember || planned.current || trip.status === "ended" || !f || f.confidence === "none") return;
    if (meMember.route_coords) return;
    if (haversine(f, { lat: trip.start_lat, lng: trip.start_lng }) < 500) return;
    planned.current = true;
    roadRoute(f, { lat: trip.dest_lat, lng: trip.dest_lng }, true).then((r) => {
      if (!r?.coordinates?.length) return void (planned.current = false);
      supabase()
        .from("trip_members")
        .update({ start_lat: f.lat, start_lng: f.lng, route_coords: r.coordinates, route_distance_m: r.distanceM, route_duration_s: r.durationS })
        .eq("trip_id", id)
        .eq("user_id", userId)
        .then(({ error }) => {
          if (error) planned.current = false;
        });
    });
  }, [geo.fix, trip, userId, meMember, id]);

  const group = useMemo(() => groupSpeed(views), [views]);
  const meView = views.find((v) => v.isMe) ?? null;

  const offRouteKey = views
    .filter((v) => v.offRoute && v.loc)
    .map((v) => `${v.userId}:${v.loc!.lat.toFixed(3)},${v.loc!.lng.toFixed(3)}`)
    .join("|");
  useEffect(() => {
    if (!trip) return;
    views
      .filter((v) => v.offRoute && v.loc)
      .forEach((v) =>
        roadRoute(v.loc!, { lat: trip.dest_lat, lng: trip.dest_lng }).then(
          (r) => r && setRoadRemaining((s) => (s[v.userId] === r.distanceM ? s : { ...s, [v.userId]: r.distanceM })),
        ),
      );
  }, [offRouteKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where to draw each rider: locked onto their road when they're on it, and moved forward
  // between updates (speed × seconds since their last fix, max 6 s) so bubbles glide instead of jumping.
  const mapRiders: MapRider[] = useMemo(
    () =>
      views
        .filter((v) => v.loc)
        .map((v) => {
          const loc = v.loc!;
          const r = routes[v.userId] ?? route;
          const ageS = v.isMe ? 0 : Math.min(6, Math.max(0, (now - Date.parse(loc.recorded_at)) / 1000));
          const mps = v.status === "online" && loc.speed_mps !== null && loc.speed_mps * 3.6 >= 4 ? loc.speed_mps : 0;
          let pos = { lat: loc.lat, lng: loc.lng, heading: loc.heading };
          if (r && v.progressM !== null && v.offsetM !== null && v.offsetM <= 30) {
            const p = pointAlong(r, v.progressM + mps * ageS);
            pos = { lat: p.lat, lng: p.lng, heading: mps > 0 ? p.heading : loc.heading };
          } else if (mps > 0 && loc.heading !== null && ageS > 0) {
            const d = (mps * ageS) / 6371008.8, h = (loc.heading * Math.PI) / 180, la = (loc.lat * Math.PI) / 180;
            pos = { ...pos, lat: loc.lat + ((d * Math.cos(h)) * 180) / Math.PI, lng: loc.lng + ((d * Math.sin(h)) / Math.cos(la)) * (180 / Math.PI) };
          }
          return { v, pos };
        })
        .map(({ v, pos }) => ({
          id: v.userId,
          name: v.name,
          color: v.color,
          lng: pos.lng,
          lat: pos.lat,
          heading: pos.heading,
          speedKmh: v.speedKmh,
          status: v.status,
          isMe: v.isMe,
          offRoute: v.offRoute,
          avatar: v.avatar,
        })),
    [views, routes, route, now],
  );

  // Planned route: only the part still ahead of me.
  const myProgress = meView && !meView.offRoute ? meView.progressM : null;
  const myRoute = (userId && routes[userId]) || route;
  const routeAhead = useMemo(() => {
    if (!myRoute) return null;
    return myProgress ? sliceRoute(myRoute, myProgress) : myRoute.coords;
  }, [myRoute, myProgress === null ? null : Math.round(myProgress / 20)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Follow = live turn-by-turn navigation to a moving rider
  const target = follow && follow !== userId ? views.find((v) => v.userId === follow) ?? null : null;
  const navigating = !!target && trip?.status === "active";
  const meLoc = meView?.loc ?? null;
  const tLoc = target?.loc ?? null;
  const fnav = useFollowNav(meLoc, tLoc, navigating);

  // Direction I'm travelling (GPS course when moving, else from my last movement).
  const heading = useRef(0);
  const prevMe = useRef<{ lat: number; lng: number } | null>(null);
  const navCam = useMemo(() => {
    if (!navigating || !meLoc) return null;
    if (meLoc.heading !== null && (meLoc.speed_mps ?? 0) > 2) heading.current = meLoc.heading;
    else if (prevMe.current && haversine(prevMe.current, meLoc) > 8) heading.current = bearing(prevMe.current, meLoc);
    if (!prevMe.current || haversine(prevMe.current, meLoc) > 8) prevMe.current = { lat: meLoc.lat, lng: meLoc.lng };
    return { lng: meLoc.lng, lat: meLoc.lat, bearing: Math.round(heading.current) };
  }, [navigating, meLoc]);

  // Spoken turn instructions at ~500 m, ~150 m and at the turn.
  const spoken = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (navigating && voice && target) say(`Following ${target.name}`);
    spoken.current.clear();
  }, [navigating, target?.userId]); // eslint-disable-line react-hooks/exhaustive-deps
  const dNext = fnav.live?.distToNextM ?? null;
  useEffect(() => {
    const n = fnav.live?.next;
    if (!navigating || !voice || !n || dNext === null || !target) return;
    const ths = [30, 150, 500];
    const th = ths.find((t) => dNext <= t);
    if (th === undefined) return;
    const base = `${n.location[0].toFixed(4)},${n.location[1].toFixed(4)}`;
    if (spoken.current.has(`${base}:${th}`)) return;
    ths.filter((t) => t >= th).forEach((t) => spoken.current.add(`${base}:${t}`));
    const text = instruction(n, target.name);
    say(th === 30 ? text : `In ${fmtNavDist(dNext)}, ${lowerFirst(text)}`);
  }, [dNext, navigating, voice]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => PromiseLike<{ error: unknown }>) => {
    setActionError(null);
    const { error } = await fn();
    if (error) setActionError(errMsg(error));
  };
  const toggleGuide = (uid: string) =>
    trip &&
    act(async () => {
      const next = trip.guide_id === uid ? null : uid;
      const r = await supabase().from("trips").update({ guide_id: next }).eq("id", id);
      if (!r.error) setTrip({ ...trip, guide_id: next });
      return r;
    });
  const startTrip = () => act(() => supabase().rpc("start_trip", { p_trip: id }));
  const endTrip = async () => {
    setConfirmEnd(false);
    await geo.flush();
    await act(() => supabase().rpc("end_trip", { p_trip: id }));
    router.push(`/trip/${id}/summary`);
  };
  const toggleLock = () =>
    trip &&
    act(async () => {
      const r = await supabase().from("trips").update({ locked: !trip.locked }).eq("id", id);
      if (!r.error) setTrip({ ...trip, locked: !trip.locked });
      return r;
    });
  const setLimit = (kmh: number) =>
    trip &&
    act(async () => {
      const r = await supabase().from("trips").update({ speed_limit_kmh: kmh }).eq("id", id);
      if (!r.error) setTrip({ ...trip, speed_limit_kmh: kmh });
      return r;
    });
  const setSharing = (s: "sharing" | "paused") =>
    userId && act(() => supabase().from("trip_members").update({ sharing_status: s }).eq("trip_id", id).eq("user_id", userId));

  if (authError || error)
    return (
      <Centered>
        <p className="text-danger font-semibold">{authError ?? error}</p>
        <Link href="/" className="text-volt text-sm mt-3 block">← Home</Link>
      </Centered>
    );
  if (loading || !trip) return <Centered><p className="text-white/55 animate-pulse">Loading trip…</p></Centered>;
  if (!meMember)
    return (
      <Centered>
        <p>You&apos;re not part of this trip yet.</p>
        <Link href={`/join`} className="text-volt text-sm mt-3 block">Join with a code →</Link>
      </Centered>
    );

  const myFixFresh = geo.fix && now - geo.fix.timestamp <= 15000;
  const selectedView = views.find((v) => v.userId === selected) ?? null;
  const problems = (
    <>
      {geo.permission === "denied" && (
        <Banner tone="danger">Location is blocked. Turn on Location for this site in your browser settings, then reload.</Banner>
      )}
      {geo.permission === "unsupported" && <Banner tone="danger">This browser can&apos;t share GPS location.</Banner>}
      {sharing && trip.status !== "ended" && geo.gps === "lost" && (
        <Banner tone="warn">GPS signal lost. Your friends see your last known spot until it comes back.</Banner>
      )}
      {!geo.online && <Banner tone="warn">No internet. {geo.queued} location update{geo.queued === 1 ? "" : "s"} saved and will send when you&apos;re back online.</Banner>}
      {geo.backgroundGapS && (
        <Banner tone="warn">
          Tracking paused for {fmtDuration(geo.backgroundGapS)} while the app was in the background. Keep RideTrack open on screen while riding.{" "}
          <button className="underline" onClick={geo.dismissBackgroundGap}>OK</button>
        </Banner>
      )}
    </>
  );

  return (
    <main className="fixed inset-0 overflow-hidden bg-bg">
      <RaceMap
        route={navigating ? null : routeAhead}
        start={[trip.start_lng, trip.start_lat]}
        dest={[trip.dest_lng, trip.dest_lat]}
        riders={navigating ? mapRiders.filter((r) => r.isMe || r.id === target!.userId) : mapRiders}
        trails={{}}
        selectedId={navigating ? null : selected}
        followId={null}
        fitNonce={fitNonce}
        onSelect={(uid) => !navigating && setSelected(uid)}
        followLine={navigating ? fnav.live?.ahead ?? null : null}
        highlightId={null}
        focusIds={null}
        navCam={navCam}
        padding={{
          top: trip.status === "active" ? (hudCompact ? 130 : 360) : 140,
          bottom: panelOpen ? Math.round((typeof window !== "undefined" ? window.innerHeight : 800) * 0.32) + 60 : 90,
        }}
      />

      {navigating && target ? (
        <>
          <div className="absolute top-0 inset-x-0 z-20 p-3 pt-[max(12px,env(safe-area-inset-top))] space-y-2 max-w-lg mx-auto">
            <NavTop live={fnav.live} target={target} loading={!fnav.nav} />
            {fnav.rerouting && <div className="hud-panel px-3 py-2 text-[13px] text-white/80">Finding a new way to {target.name}…</div>}
            {problems}
          </div>
          <div className="absolute bottom-0 inset-x-0 z-20 max-w-lg mx-auto">
            <NavBottom
              live={fnav.live}
              target={target}
              now={now}
              voice={voice}
              onVoice={() => setVoice((v) => !v)}
              onRecenter={() => setFitNonce((n) => n + 1)}
              onStop={() => setFollow(null)}
              error={fnav.error}
            />
          </div>
        </>
      ) : (
        <>
          <div className="absolute top-0 inset-x-0 z-20 p-3 pt-[max(12px,env(safe-area-inset-top))] pointer-events-none">
            <div className="flex items-center gap-2 pointer-events-auto">
              <Link href="/" className="hud-panel w-10 h-10 grid place-items-center text-lg" aria-label="Home">‹</Link>
              <div className="hud-panel flex-1 min-w-0 px-3 py-1.5">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${trip.status === "active" ? "bg-neon animate-pulse" : trip.status === "planned" ? "bg-volt" : "bg-white/40"}`} />
                  <span className="font-semibold truncate">{trip.name}</span>
                </div>
                <div className="text-[12px] text-white/55">
                  {trip.status === "planned" ? "Not started yet" : trip.status === "active" ? "On the road" : "Finished"} · {members.length} {members.length === 1 ? "rider" : "riders"}
                  {live !== "live" && <span className="text-warn"> · {live === "connecting" ? "connecting…" : "reconnecting…"}</span>}
                </div>
              </div>
              <button onClick={() => setShowShare(true)} className="hud-panel h-10 px-3 font-bold text-[13px] text-neon" title="Invite riders">
                {trip.join_code}
              </button>
              <button onClick={() => setFitNonce((n) => n + 1)} className="hud-panel w-10 h-10 grid place-items-center" aria-label="Show all riders">⤢</button>
            </div>

            {trip.status === "active" && (
              <div className="mt-2 pointer-events-auto flex justify-center">
                <SpeedHUD
                  speedKmh={myFixFresh && geo.fix!.speedMps !== null ? mpsToKmh(geo.fix!.speedMps) : null}
                  confidence={geo.fix?.confidence ?? null}
                  source={geo.fix?.speedSource ?? null}
                  maxKmh={geo.fix && geo.fix.maxSpeedMps > 0 ? mpsToKmh(geo.fix.maxSpeedMps) : meView?.maxKmh ?? null}
                  avgKmh={geo.avgSpeedMps !== null ? mpsToKmh(geo.avgSpeedMps) : meView?.avgKmh ?? null}
                  group={group}
                  limitKmh={trip.speed_limit_kmh}
                  compact={hudCompact}
                  onToggle={() => setHudCompact((c) => !c)}
                />
              </div>
            )}

            <div className="mt-2 space-y-1.5 pointer-events-auto max-w-lg mx-auto">
              {trip.guide_id && trip.guide_id !== userId && trip.status === "active" && (
                <button
                  onClick={() => setFollow(trip.guide_id)}
                  className="w-full hud-panel px-3 py-3 text-[15px] font-bold text-[#1a73e8] border-[#1a73e8]/50"
                >
                  🧭 Follow {members.find((m) => m.user_id === trip.guide_id)?.rider_name ?? "the guide"} (guide)
                </button>
              )}
              {trip.status === "planned" && (
                <Banner tone="volt">
                  {isCreator ? "Waiting for everyone to join. Share the code, then start the trip." : "Waiting for the trip to start. Your location isn't shared yet."}
                </Banner>
              )}
              {trip.status === "ended" && (
                <Banner tone="volt">
                  Trip finished. <Link href={`/trip/${id}/summary`} className="underline font-semibold">See the summary →</Link>
                </Banner>
              )}
              {!sharing && trip.status !== "ended" && (
                <Banner tone="warn">
                  You&apos;re not sharing your location. <button className="underline font-semibold" onClick={() => setSharing("sharing")}>Share again</button>
                </Banner>
              )}
              {problems}
              {sharing && trip.status !== "ended" && geo.gps === "weak" && (
                <Banner tone="warn">Weak GPS (±{Math.round(geo.fix?.accuracy ?? 0)} m). Your position may be a little off for now.</Banner>
              )}
              {geo.online && geo.queued > 3 && <Banner tone="warn">Sending {geo.queued} saved location updates…</Banner>}
              {actionError && <Banner tone="danger">{actionError}</Banner>}
            </div>
          </div>

          {!selectedView && (
            <div className="absolute bottom-0 inset-x-0 z-20 p-2 pb-[max(8px,env(safe-area-inset-bottom))]">
              <div className="hud-panel max-w-lg mx-auto overflow-hidden">
                <div className="flex items-center border-b border-line">
                  {(["board", "speed", "graph", "trip"] as Tab[]).map((t) => (
                    <button
                      key={t}
                      onClick={() => {
                        setTab(t);
                        setPanelOpen(true);
                      }}
                      className={`flex-1 h-11 text-[14px] font-semibold ${tab === t && panelOpen ? "text-neon border-b-2 border-neon" : "text-white/50"}`}
                    >
                      {{ board: "Group", speed: "Speeds", graph: "Graph", trip: "Trip" }[t]}
                    </button>
                  ))}
                  <button onClick={() => setPanelOpen((o) => !o)} className="w-11 h-11 text-white/50" aria-label={panelOpen ? "Collapse panel" : "Expand panel"}>
                    {panelOpen ? "▾" : "▴"}
                  </button>
                </div>
                {panelOpen && (
                  <div className="max-h-[32dvh] overflow-y-auto">
                    {tab === "board" && (
                      <>
                        <Leaderboard riders={views} limitKmh={trip.speed_limit_kmh} selectedId={selected} onSelect={setSelected} now={now} guideId={trip.guide_id} followId={follow} />
                        <p className="text-[11px] text-white/40 px-3 pb-2">Tap a rider to see how far they are from you, or to follow them.</p>
                      </>
                    )}
                    {tab === "speed" && <SpeedCompare riders={views} limitKmh={trip.speed_limit_kmh} fastestId={group.fastest?.userId ?? null} />}
                    {tab === "graph" && (
                      <div className="p-3">
                        <SpeedChart
                          limitKmh={trip.speed_limit_kmh}
                          series={members.map((m) => ({
                            name: m.user_id === userId ? "You" : m.rider_name,
                            color: m.color,
                            points: (tracks[m.user_id]?.speeds ?? []).filter((p) => now - p.t < 45 * 60_000),
                          }))}
                        />
                        <p className="text-[11px] text-white/40 mt-1">Speed over the last 45 minutes. Gaps mean no reliable GPS speed.</p>
                      </div>
                    )}
                    {tab === "trip" && (
                      <div className="p-3 space-y-3 text-sm">
                        <div>
                          <div className="text-white/50 text-xs">Route</div>
                          <div>{trip.start_label.split(",")[0]} → {trip.dest_label.split(",")[0]}</div>
                          {meMember.route_distance_m ? (
                            <div className="text-xs text-white/50">
                              Your road from where you started: {fmtKm(meMember.route_distance_m)} · about {fmtDuration(meMember.route_duration_s ?? 0)}
                            </div>
                          ) : routeMeta ? (
                            <div className="text-xs text-white/50">
                              {fmtKm(routeMeta.distance_m)} by road · about {fmtDuration(routeMeta.duration_s)}
                            </div>
                          ) : null}
                          <div className="text-xs text-white/50">Everyone can start from a different place; each rider gets their own road to the destination.</div>
                          {trip.started_at && <div className="text-xs text-white/50">Started {fmtAgo(trip.started_at, now)}</div>}
                        </div>
                        <div>
                          <div className="text-white/50 text-xs mb-1">Riders</div>
                          {views.map((v) => (
                            <div key={v.userId} className="flex items-center gap-2 py-1">
                              <Avatar value={v.avatar} color={v.color} size={26} />
                              <span className="flex-1 truncate">{v.name}{v.isMe && " (you)"}{v.role === "creator" && " · organiser"}{trip.guide_id === v.userId && " · 🧭 guide"}</span>
                              <StatusPill status={v.status} />
                            </div>
                          ))}
                        </div>
                        {trip.status !== "ended" && (
                          <button
                            onClick={() => setSharing(sharing ? "paused" : "sharing")}
                            className="w-full h-11 rounded-2xl bg-white/5 border border-line font-semibold text-[14px]"
                          >
                            {sharing ? "Pause sharing my location" : "Share my location again"}
                          </button>
                        )}
                        {isCreator && trip.status !== "ended" && (
                          <div className="space-y-2 pt-2 border-t border-line">
                            <div className="text-white/50 text-xs">Organiser controls · tap a rider in Group to make them the guide</div>
                            <label className="block text-xs">
                              Speed reminder at <b>{trip.speed_limit_kmh} km/h</b>
                              <input
                                type="range"
                                min={30}
                                max={150}
                                step={5}
                                defaultValue={trip.speed_limit_kmh}
                                onPointerUp={(e) => setLimit(Number((e.target as HTMLInputElement).value))}
                                onKeyUp={(e) => setLimit(Number((e.target as HTMLInputElement).value))}
                                className="w-full accent-[#1a73e8]"
                              />
                            </label>
                            <div className="flex gap-2">
                              <button onClick={toggleLock} className="flex-1 h-11 rounded-2xl bg-white/5 border border-line font-semibold text-[14px]">
                                {trip.locked ? "🔒 Allow new riders" : "🔓 Stop new riders joining"}
                              </button>
                              {trip.status === "planned" ? (
                                <button onClick={startTrip} className="flex-1 h-11 rounded-2xl bg-neon text-bg font-bold text-[14px]">
                                  Start the trip
                                </button>
                              ) : confirmEnd ? (
                                <button onClick={endTrip} className="flex-1 h-11 rounded-2xl bg-danger text-[#fff] font-bold text-[14px]">
                                  Tap again to end
                                </button>
                              ) : (
                                <button onClick={() => setConfirmEnd(true)} className="flex-1 h-11 rounded-2xl bg-white/5 border border-danger/50 text-danger font-semibold text-[14px]">
                                  End trip
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {isCreator && trip.status === "planned" && !panelOpen && (
                <button onClick={startTrip} className="mt-2 w-full max-w-lg mx-auto block h-12 rounded-2xl bg-neon text-bg font-extrabold text-[16px] shadow-neon">
                  Start the trip
                </button>
              )}
            </div>
          )}

          {selectedView && (
            <RiderSheet
              rider={selectedView}
              me={meView}
              riders={views}
              now={now}
              following={follow === selectedView.userId}
              onFollow={() => {
                setFollow((f) => (f === selectedView.userId ? null : selectedView.userId));
                setSelected(null);
              }}
              isCreator={isCreator}
              isGuide={trip.guide_id === selectedView.userId}
              onToggleGuide={() => toggleGuide(selectedView.userId)}
              onClose={() => setSelected(null)}
            />
          )}
        </>
      )}

      {showShare && <SharePanel code={trip.join_code} tripName={trip.name} onClose={() => setShowShare(false)} />}
    </main>
  );
}

function Banner({ tone, children }: { tone: "warn" | "danger" | "volt"; children: React.ReactNode }) {
  const c = { warn: "border-warn/50 text-warn", danger: "border-danger/60 text-danger", volt: "border-volt/50 text-volt" }[tone];
  return <div className={`hud-panel px-3 py-2.5 text-[13px] ${c}`}>{children}</div>;
}

function Centered({ children }: { children: React.ReactNode }) {
  return <main className="min-h-[100dvh] grid place-items-center p-6 text-center"><div>{children}</div></main>;
}

export default function TripPage() {
  return (
    <Suspense>
      <TripScreen />
    </Suspense>
  );
}
