import type { LatLng } from "./types";

export const EARTH_R = 6371008.8; // mean Earth radius, metres
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

/** Great-circle ("as the crow flies") distance in metres — Haversine formula. */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing a→b in degrees [0,360). */
export function bearing(a: LatLng, b: LatLng): number {
  const φ1 = toRad(a.lat), φ2 = toRad(b.lat), Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export interface PreparedRoute {
  coords: [number, number][]; // [lng, lat]
  cum: number[]; // cumulative metres at each vertex
  total: number;
}

export function prepareRoute(coords: [number, number][]): PreparedRoute {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) {
    cum.push(
      cum[i - 1] +
        haversine({ lng: coords[i - 1][0], lat: coords[i - 1][1] }, { lng: coords[i][0], lat: coords[i][1] }),
    );
  }
  return { coords, cum, total: cum[cum.length - 1] ?? 0 };
}

export interface RouteProjection {
  alongM: number; // progress along the planned route
  offsetM: number; // perpendicular distance from the route
  segIndex: number;
}

function projectSegment(route: PreparedRoute, i: number, p: LatLng) {
  const [aLng, aLat] = route.coords[i];
  const [bLng, bLat] = route.coords[i + 1];
  // Local equirectangular plane centred on p — accurate to <0.1% at segment scale.
  const k = (Math.PI / 180) * EARTH_R;
  const c = Math.cos(toRad(p.lat));
  const ax = (aLng - p.lng) * c * k, ay = (aLat - p.lat) * k;
  const bx = (bLng - p.lng) * c * k, by = (bLat - p.lat) * k;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = ax + t * dx, py = ay + t * dy;
  const offset = Math.hypot(px, py);
  const along = route.cum[i] + t * (route.cum[i + 1] - route.cum[i]);
  return { offset, along };
}

/**
 * Project a GPS point onto the planned route. A hint (previous segment index)
 * keeps progress stable on routes that loop back near themselves.
 */
export function projectOnRoute(route: PreparedRoute, p: LatLng, hintIdx?: number): RouteProjection | null {
  const n = route.coords.length;
  if (n < 2) return null;
  const scan = (from: number, to: number) => {
    let best: RouteProjection | null = null;
    for (let i = Math.max(0, from); i < Math.min(n - 1, to); i++) {
      const { offset, along } = projectSegment(route, i, p);
      if (!best || offset < best.offsetM) best = { alongM: along, offsetM: offset, segIndex: i };
    }
    return best;
  };
  if (hintIdx !== undefined) {
    const local = scan(hintIdx - 40, hintIdx + 400);
    if (local && local.offsetM <= 60) return local;
  }
  return scan(0, n - 1);
}

/** The part of a route from `fromM` metres onwards (used to hide what's already been ridden). */
export function sliceRoute(route: PreparedRoute, fromM: number): [number, number][] {
  const { coords, cum } = route;
  if (coords.length < 2 || fromM <= 0) return coords;
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < fromM) i++;
  const seg = cum[i + 1] - cum[i];
  const t = seg > 0 ? Math.min(1, Math.max(0, (fromM - cum[i]) / seg)) : 0;
  const a = coords[i], b = coords[i + 1];
  const start: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  return [start, ...coords.slice(i + 1)];
}

/** Point (and road direction) at `alongM` metres along a route. */
export function pointAlong(route: PreparedRoute, alongM: number): { lat: number; lng: number; heading: number } {
  const { coords, cum, total } = route;
  const a = Math.max(0, Math.min(total, alongM));
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < a) i++;
  const seg = cum[i + 1] - cum[i] || 1;
  const t = (a - cum[i]) / seg;
  const [x1, y1] = coords[i], [x2, y2] = coords[i + 1];
  return { lng: x1 + (x2 - x1) * t, lat: y1 + (y2 - y1) * t, heading: bearing({ lng: x1, lat: y1 }, { lng: x2, lat: y2 }) };
}

/** Reduce a polyline to at most `max` points (uniform stride, endpoints kept). */
export function downsample<T>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr;
  const out: T[] = [];
  const step = (arr.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(arr[Math.round(i * step)]);
  return out;
}
