"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, errMsg } from "@/lib/supabase";
import { prepareRoute, type PreparedRoute } from "@/lib/geo";
import { mpsToKmh } from "@/lib/speed";
import type { LocationRow, Member, Trip, TripRoute } from "@/lib/types";

export interface RiderTrack {
  latest: LocationRow | null;
  trail: [number, number][]; // [lng,lat], oldest → newest
  speeds: { t: number; kmh: number | null }[];
}

const TRAIL_POINTS = 600;

/**
 * Loads a trip and keeps it live via Supabase Realtime (postgres_changes,
 * filtered by trip and enforced by RLS). Re-syncs after reconnects.
 */
export function useTripData(tripId: string, enabled: boolean) {
  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [route, setRoute] = useState<PreparedRoute | null>(null);
  const [routeMeta, setRouteMeta] = useState<Pick<TripRoute, "distance_m" | "duration_s"> | null>(null);
  const [tracks, setTracks] = useState<Record<string, RiderTrack>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<"connecting" | "live" | "reconnecting">("connecting");
  const wasLive = useRef(false);

  const addFix = useCallback((row: LocationRow) => {
    setTracks((prev) => {
      const cur = prev[row.user_id] ?? { latest: null, trail: [], speeds: [] };
      // Ignore late/out-of-order fixes for the "latest" pointer but still keep them in history.
      const newer = !cur.latest || Date.parse(row.recorded_at) >= Date.parse(cur.latest.recorded_at);
      const t = Date.parse(row.recorded_at);
      return {
        ...prev,
        [row.user_id]: {
          latest: newer ? row : cur.latest,
          trail: newer ? [...cur.trail.slice(-TRAIL_POINTS), [row.lng, row.lat]] : cur.trail,
          speeds: [...cur.speeds.slice(-2000), { t, kmh: row.speed_mps === null ? null : mpsToKmh(row.speed_mps) }].sort(
            (a, b) => a.t - b.t,
          ),
        },
      };
    });
  }, []);

  const load = useCallback(async () => {
    const sb = supabase();
    try {
      const [{ data: t, error: te }, { data: m, error: me }, { data: r }] = await Promise.all([
        sb.from("trips").select("*").eq("id", tripId).maybeSingle(),
        sb.from("trip_members").select("*").eq("trip_id", tripId).order("joined_at"),
        sb.from("trip_routes").select("*").eq("trip_id", tripId).maybeSingle(),
      ]);
      if (te) throw te;
      if (me) throw me;
      if (!t) throw new Error("Trip not found, or you are not a member of it.");
      setTrip(t as Trip);
      setMembers((m ?? []) as Member[]);
      if (r) {
        const rr = r as TripRoute;
        setRoute(prepareRoute(rr.coordinates));
        setRouteMeta({ distance_m: rr.distance_m, duration_s: rr.duration_s });
      }
      // Recent history per rider (newest first, then reversed).
      const entries = await Promise.all(
        ((m ?? []) as Member[]).map(async (mm) => {
          const { data } = await sb
            .from("rider_locations")
            .select("*")
            .eq("trip_id", tripId)
            .eq("user_id", mm.user_id)
            .order("recorded_at", { ascending: false })
            .limit(TRAIL_POINTS);
          const rows = ((data ?? []) as LocationRow[]).reverse();
          const track: RiderTrack = {
            latest: rows[rows.length - 1] ?? null,
            trail: rows.map((x) => [x.lng, x.lat] as [number, number]),
            speeds: rows.map((x) => ({ t: Date.parse(x.recorded_at), kmh: x.speed_mps === null ? null : mpsToKmh(x.speed_mps) })),
          };
          return [mm.user_id, track] as const;
        }),
      );
      setTracks(Object.fromEntries(entries));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [tripId]);

  useEffect(() => {
    if (!enabled) return;
    load();
    const sb = supabase();
    const ch = sb
      .channel(`trip-${tripId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "rider_locations", filter: `trip_id=eq.${tripId}` },
        (p) => addFix(p.new as LocationRow),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "trip_members", filter: `trip_id=eq.${tripId}` },
        (p) => {
          if (p.eventType === "DELETE") {
            const old = p.old as Partial<Member>;
            setMembers((ms) => ms.filter((x) => x.user_id !== old.user_id));
          } else {
            const row = p.new as Member;
            setMembers((ms) => {
              const i = ms.findIndex((x) => x.user_id === row.user_id);
              if (i === -1) return [...ms, row];
              const copy = ms.slice();
              copy[i] = row;
              return copy;
            });
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "trips", filter: `id=eq.${tripId}` },
        (p) => setTrip(p.new as Trip),
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setLive("live");
          // Catch up on anything missed while disconnected.
          if (wasLive.current) load();
          wasLive.current = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setLive("reconnecting");
        }
      });

    const onOnline = () => load();
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      sb.removeChannel(ch);
    };
  }, [tripId, enabled, load, addFix]);

  return { trip, setTrip, members, route, routeMeta, tracks, loading, error, live, reload: load };
}
