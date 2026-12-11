"use client";
import type { LatLng } from "./types";

export interface RoadRoute {
  distanceM: number;
  durationS: number;
  coordinates?: [number, number][];
  fetchedAt: number;
}

/**
 * Client-side cache for road-distance lookups. Points are snapped to a ~150 m
 * grid for the cache key and entries live 90 s, so a moving group triggers at
 * most one routing call per pair per ~1.5 min instead of one per GPS fix.
 */
const cache = new Map<string, RoadRoute>();
const inflight = new Map<string, Promise<RoadRoute | null>>();
const TTL_MS = 90_000;
const snap = (v: number) => Math.round(v / 0.0015) * 0.0015;
const keyOf = (a: LatLng, b: LatLng, geom: boolean) =>
  `${snap(a.lat)},${snap(a.lng)}|${snap(b.lat)},${snap(b.lng)}|${geom ? 1 : 0}`;

export async function roadRoute(a: LatLng, b: LatLng, withGeometry = false): Promise<RoadRoute | null> {
  const key = keyOf(a, b, withGeometry);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < TTL_MS) return hit;
  const pending = inflight.get(key);
  if (pending) return pending;

  const p = (async () => {
    try {
      const qs = new URLSearchParams({
        from: `${a.lng.toFixed(6)},${a.lat.toFixed(6)}`,
        to: `${b.lng.toFixed(6)},${b.lat.toFixed(6)}`,
        geometry: withGeometry ? "1" : "0",
      });
      const res = await fetch(`/api/route?${qs}`);
      if (!res.ok) return hit ?? null; // keep serving a stale value rather than nothing
      const j = await res.json();
      const r: RoadRoute = {
        distanceM: j.distance_m,
        durationS: j.duration_s,
        coordinates: j.coordinates,
        fetchedAt: Date.now(),
      };
      cache.set(key, r);
      if (cache.size > 500) cache.delete(cache.keys().next().value as string);
      return r;
    } catch {
      return hit ?? null;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, p);
  return p;
}

export interface GeoResult {
  label: string;
  lat: number;
  lng: number;
}

export async function geocode(q: string): Promise<GeoResult[]> {
  const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error("Search failed");
  return res.json();
}
