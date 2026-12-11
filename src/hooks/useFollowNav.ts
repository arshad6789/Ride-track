"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { haversine } from "@/lib/geo";
import { buildNav, navLive, type NavLive, type NavRoute, type RawStep } from "@/lib/nav";
import type { LatLng } from "@/lib/types";

/**
 * Live turn-by-turn route from me to a moving rider.
 * Re-routes when they move > 80 m, when I leave the line by > 40 m, or every 30 s.
 */
export function useFollowNav(me: LatLng | null, target: LatLng | null, active: boolean) {
  const [nav, setNav] = useState<NavRoute | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inflight = useRef(false);
  const lastAt = useRef(0);
  const [tick, setTick] = useState(0);

  const live: NavLive | null = useMemo(() => (nav && me ? navLive(nav, me) : null), [nav, me]);

  useEffect(() => {
    if (!active) {
      setNav(null);
      return;
    }
    const t = setInterval(() => setTick((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, [active]);

  const targetMoved = nav && target ? haversine(nav.to, target) : Infinity;
  const offRoute = live ? live.offRouteM > 40 : false;

  useEffect(() => {
    if (!active || !me || !target || inflight.current) return;
    const age = Date.now() - lastAt.current;
    const need = !nav || targetMoved > 80 || (offRoute && age > 6000) || age > 30000;
    if (!need || age < 4000) return;
    inflight.current = true;
    lastAt.current = Date.now();
    const qs = new URLSearchParams({
      from: `${me.lng.toFixed(6)},${me.lat.toFixed(6)}`,
      to: `${target.lng.toFixed(6)},${target.lat.toFixed(6)}`,
      steps: "1",
    });
    fetch(`/api/route?${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "route error");
        return r.json();
      })
      .then((j: { coordinates: [number, number][]; steps: RawStep[]; duration_s: number }) => {
        setNav(buildNav(j, { lat: target.lat, lng: target.lng }));
        setError(null);
      })
      .catch((e) => setError(String(e.message ?? e)))
      .finally(() => (inflight.current = false));
  }, [active, me, target, nav, targetMoved, offRoute, tick]);

  return { nav, live, error, rerouting: offRoute };
}
