import { prepareRoute, projectOnRoute, sliceRoute, type PreparedRoute } from "./geo";
import type { LatLng } from "./types";

/** One manoeuvre from the routing service (OSRM). */
export interface RawStep {
  type: string; // turn, depart, arrive, roundabout, fork, merge, end of road, continue, new name, ...
  modifier?: string; // left, right, slight left, sharp right, straight, uturn
  exit?: number;
  name: string;
  location: [number, number]; // [lng, lat] where the manoeuvre happens
}

export interface NavStep extends RawStep {
  alongM: number; // distance along the route where this manoeuvre happens
}

export interface NavRoute {
  path: PreparedRoute;
  steps: NavStep[];
  durationS: number;
  fetchedAt: number;
  to: LatLng;
}

export function buildNav(raw: { coordinates: [number, number][]; steps: RawStep[]; duration_s: number }, to: LatLng): NavRoute {
  const path = prepareRoute(raw.coordinates);
  let hint: number | undefined = 0;
  const steps: NavStep[] = raw.steps.map((s) => {
    const pr = projectOnRoute(path, { lng: s.location[0], lat: s.location[1] }, hint);
    hint = pr?.segIndex;
    return { ...s, alongM: pr?.alongM ?? 0 };
  });
  for (let i = 1; i < steps.length; i++) if (steps[i].alongM < steps[i - 1].alongM) steps[i].alongM = steps[i - 1].alongM;
  if (steps.length) steps[steps.length - 1].alongM = path.total; // arrive = end of line
  return { path, steps, durationS: raw.duration_s, fetchedAt: Date.now(), to };
}

export interface NavLive {
  myAlongM: number;
  offRouteM: number; // how far I am from the blue line
  remainingM: number;
  remainingS: number;
  nextIdx: number;
  next: NavStep | null;
  distToNextM: number | null;
  then: NavStep | null; // shown when the following turn comes soon after
  ahead: [number, number][]; // the part of the line still in front of me
}

export function navLive(nav: NavRoute, me: LatLng): NavLive {
  const pr = projectOnRoute(nav.path, me);
  const myAlongM = pr?.alongM ?? 0;
  const remainingM = Math.max(0, nav.path.total - myAlongM);
  const remainingS = nav.path.total > 0 ? (nav.durationS * remainingM) / nav.path.total : 0;
  const nextIdx = nav.steps.findIndex((s, i) => i > 0 && s.alongM > myAlongM + 3);
  const next = nextIdx >= 0 ? nav.steps[nextIdx] : null;
  const after = nextIdx >= 0 ? nav.steps[nextIdx + 1] : undefined;
  return {
    myAlongM,
    offRouteM: pr?.offsetM ?? Infinity,
    remainingM,
    remainingS,
    nextIdx,
    next,
    distToNextM: next ? Math.max(0, next.alongM - myAlongM) : null,
    then: next && after && after.alongM - next.alongM < 400 ? after : null,
    ahead: sliceRoute(nav.path, myAlongM),
  };
}

const ORD = ["", "1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];
const dirWord = (mod?: string) =>
  ({ "slight right": "slightly right", "slight left": "slightly left", "sharp right": "sharp right", "sharp left": "sharp left" })[mod ?? ""] ?? mod ?? "";

/** Plain-English instruction, Google-Maps style. */
export function instruction(s: NavStep, targetName: string): string {
  const onto = s.name ? ` onto ${s.name}` : "";
  const mod = s.modifier ?? "";
  switch (s.type) {
    case "arrive":
      return `Reach ${targetName}`;
    case "depart":
      return `Head out${s.name ? ` on ${s.name}` : ""}`;
    case "roundabout":
    case "rotary":
      return s.exit ? `At the roundabout, take the ${ORD[s.exit] ?? `${s.exit}th`} exit${onto}` : `Go through the roundabout${onto}`;
    case "merge":
      return `Merge${mod.includes("left") ? " left" : mod.includes("right") ? " right" : ""}${onto}`;
    case "fork":
      return `Keep ${mod.includes("left") ? "left" : "right"} at the fork${onto}`;
    case "on ramp":
      return `Take the ramp${onto}`;
    case "off ramp":
      return `Take the exit${onto}`;
    case "end of road":
      return `At the end of the road, turn ${mod.includes("left") ? "left" : "right"}${onto}`;
    case "continue":
    case "new name":
      if (!mod || mod === "straight") return `Continue straight${onto}`;
    // falls through
    default:
      if (mod === "uturn") return `Make a U-turn${onto}`;
      if (mod === "straight" || !mod) return `Go straight${onto}`;
      if (mod.startsWith("slight")) return `Keep ${dirWord(mod)}${onto}`;
      return `Turn ${dirWord(mod)}${onto}`;
  }
}

/** Google-style distance: 30 m, 250 m, 1.2 km. */
export function fmtNavDist(m: number): string {
  if (m < 100) return `${Math.max(10, Math.round(m / 10) * 10)} m`;
  if (m < 1000) return `${Math.round(m / 50) * 50} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}
