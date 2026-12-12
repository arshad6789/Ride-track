import { haversine, projectOnRoute, type PreparedRoute } from "./geo";
import { mpsToKmh } from "./speed";
import type { LatLng, LocationRow, Member, RiderStatus } from "./types";

export const ONLINE_S = 30;
export const STALE_S = 120;
export const SPEED_FRESH_S = 15;
export const OFF_ROUTE_M = 150;
export const ARRIVED_M = 250;

export interface RiderView {
  userId: string;
  name: string;
  avatar: string | null;
  color: string;
  role: Member["role"];
  isMe: boolean;
  loc: LocationRow | null;
  status: RiderStatus;
  ageS: number | null;
  speedKmh: number | null; // live GPS speed, null if unavailable or stale
  speedSource: LocationRow["speed_source"];
  lowConfidence: boolean;
  maxKmh: number | null;
  avgKmh: number | null;
  travelledM: number;
  progressM: number | null;
  remainingM: number | null;
  remainingSource: "route" | "road" | "approx" | null;
  offRoute: boolean;
  offsetM: number | null;
  arrived: boolean;
  rank: number | null;
  gapToLeaderM: number | null;
  gapToAheadM: number | null;
  etaS: number | null; // estimate
  segIndex: number | undefined;
}

export interface StandingsInput {
  members: Member[];
  latest: Record<string, LocationRow | null | undefined>;
  route: PreparedRoute | null;
  dest: LatLng;
  meId: string | null;
  now: number;
  roadRemaining?: Record<string, number | undefined>; // routing-API distance to destination for off-route riders
  hints?: Record<string, number | undefined>;
  /** Per-rider routes (riders who started somewhere else); falls back to `route`. */
  routes?: Record<string, PreparedRoute | undefined>;
}

export function riderStatus(m: Member, loc: LocationRow | null | undefined, now: number): { status: RiderStatus; ageS: number | null } {
  const ageS = loc ? Math.max(0, (now - Date.parse(loc.recorded_at)) / 1000) : null;
  if (m.sharing_status === "stopped") return { status: "stopped", ageS };
  if (m.sharing_status === "paused") return { status: "paused", ageS };
  if (ageS === null) return { status: "waiting", ageS };
  if (ageS <= ONLINE_S) return { status: "online", ageS };
  if (ageS <= STALE_S) return { status: "stale", ageS };
  return { status: "offline", ageS };
}

/**
 * Race standings by progress along the planned route (not straight-line
 * distance to the destination). Riders who leave the route are ranked by their
 * real road distance to the destination from the routing API when available.
 */
export function computeStandings(inp: StandingsInput): RiderView[] {
  const { members, latest, route: tripRoute, dest, meId, now, roadRemaining = {}, hints = {}, routes = {} } = inp;
  const views: RiderView[] = members.map((m) => {
    const loc = latest[m.user_id] ?? null;
    const route = routes[m.user_id] ?? tripRoute;
    const { status, ageS } = riderStatus(m, loc, now);
    const fresh = ageS !== null && ageS <= SPEED_FRESH_S;
    const lowConfidence = !!loc && (loc.accuracy_m ?? 999) > 20;
    const speedKmh = loc && fresh && loc.speed_mps !== null ? mpsToKmh(loc.speed_mps) : null;
    const v: RiderView = {
      userId: m.user_id,
      name: m.rider_name,
      avatar: m.avatar,
      color: m.color,
      role: m.role,
      isMe: m.user_id === meId,
      loc,
      status,
      ageS,
      speedKmh,
      speedSource: loc?.speed_source ?? null,
      lowConfidence,
      maxKmh: loc && loc.max_speed_mps > 0 ? mpsToKmh(loc.max_speed_mps) : null,
      avgKmh: loc && loc.moving_s >= 10 ? mpsToKmh(loc.distance_m / loc.moving_s) : null,
      travelledM: loc?.distance_m ?? 0,
      progressM: null,
      remainingM: null,
      remainingSource: null,
      offRoute: false,
      offsetM: null,
      arrived: false,
      rank: null,
      gapToLeaderM: null,
      gapToAheadM: null,
      etaS: null,
      segIndex: undefined,
    };
    if (!loc) return v;

    v.arrived = haversine(loc, dest) <= ARRIVED_M;
    if (route) {
      const proj = projectOnRoute(route, loc, hints[m.user_id]);
      if (proj) {
        v.progressM = proj.alongM;
        v.offsetM = proj.offsetM;
        v.segIndex = proj.segIndex;
        // Only call it off-route when the fix is accurate enough to be sure.
        v.offRoute = !v.arrived && proj.offsetM > Math.max(OFF_ROUTE_M, (loc.accuracy_m ?? 0) * 2);
        const road = roadRemaining[m.user_id];
        if (v.arrived) {
          v.remainingM = 0;
          v.remainingSource = "route";
        } else if (v.offRoute && road !== undefined) {
          v.remainingM = road;
          v.remainingSource = "road";
        } else {
          v.remainingM = Math.max(0, route.total - proj.alongM);
          v.remainingSource = v.offRoute ? "approx" : "route";
        }
      }
    } else {
      // No planned route stored yet — fall back to a clearly-labelled straight-line estimate.
      v.remainingM = v.arrived ? 0 : haversine(loc, dest);
      v.remainingSource = "approx";
    }
    const avgMps = loc.moving_s >= 60 ? loc.distance_m / loc.moving_s : null;
    if (v.remainingM !== null && avgMps && avgMps >= 3) v.etaS = v.remainingM / avgMps;
    if (v.arrived) v.etaS = 0;
    return v;
  });

  const ranked = views
    .filter((v) => v.remainingM !== null && v.status !== "stopped")
    .sort((a, b) => a.remainingM! - b.remainingM! || b.travelledM - a.travelledM);
  ranked.forEach((v, i) => {
    v.rank = i + 1;
    v.gapToLeaderM = v.remainingM! - ranked[0].remainingM!;
    v.gapToAheadM = i === 0 ? null : v.remainingM! - ranked[i - 1].remainingM!;
  });
  const unranked = views.filter((v) => v.rank === null);
  return [...ranked, ...unranked];
}

export interface GroupSpeed {
  fastest: RiderView | null; // fastest rider currently moving
  maxNowKmh: number | null;
  avgNowKmh: number | null; // mean of moving riders' current speeds
  movingCount: number;
}

export function groupSpeed(views: RiderView[]): GroupSpeed {
  const moving = views.filter((v) => v.status === "online" && v.speedKmh !== null && v.speedKmh >= 5);
  if (!moving.length) return { fastest: null, maxNowKmh: null, avgNowKmh: null, movingCount: 0 };
  const fastest = moving.reduce((a, b) => (b.speedKmh! > a.speedKmh! ? b : a));
  const avg = moving.reduce((s, v) => s + v.speedKmh!, 0) / moving.length;
  return { fastest, maxNowKmh: fastest.speedKmh, avgNowKmh: avg, movingCount: moving.length };
}
