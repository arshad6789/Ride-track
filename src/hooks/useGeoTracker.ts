"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, errMsg } from "@/lib/supabase";
import { SpeedTracker, mpsToKmh, type ProcessedFix } from "@/lib/speed";
import { haversine } from "@/lib/geo";
import type { LocationRow } from "@/lib/types";
import { isNativeApp, watchNativeLocation } from "@/lib/native";

export type PermissionState = "unknown" | "prompt" | "granted" | "denied" | "unsupported";
export type GpsState = "idle" | "searching" | "ok" | "weak" | "lost";

export interface SpeedSample {
  t: number;
  kmh: number | null;
}

interface Options {
  tripId: string;
  userId: string | null;
  /** Watch GPS (e.g. in the lobby to show "GPS ready"). */
  watch: boolean;
  /** Upload fixes to the backend (trip active and rider sharing). */
  upload: boolean;
}

const SEND_MIN_INTERVAL_MS = 2000; // while moving
const SEND_MIN_MOVE_M = 15; // or after this much movement
const HEARTBEAT_MS = 10000; // while stationary
const GPS_LOST_MS = 20000;
const BATCH = 200;

/**
 * Owns this device's GPS: watchPosition → SpeedTracker filter → throttled,
 * offline-tolerant upload queue (persisted in localStorage, idempotent upserts).
 */
export function useGeoTracker({ tripId, userId, watch, upload }: Options) {
  const [permission, setPermission] = useState<PermissionState>("unknown");
  const [gps, setGps] = useState<GpsState>("idle");
  const [fix, setFix] = useState<ProcessedFix | null>(null);
  const [queued, setQueued] = useState(0);
  const [online, setOnline] = useState(true);
  const [lastSentAt, setLastSentAt] = useState<number | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [samples, setSamples] = useState<SpeedSample[]>([]);
  const [backgroundGapS, setBackgroundGapS] = useState<number | null>(null);

  const tracker = useRef<SpeedTracker | null>(null);
  const seeded = useRef(false);
  const lastFixAt = useRef(0);
  const lastSent = useRef<{ at: number; lat: number; lng: number } | null>(null);
  const queue = useRef<LocationRow[]>([]);
  const flushing = useRef(false);
  const lastSampleAt = useRef(0);
  const hiddenAt = useRef<number | null>(null);
  const qKey = `ridetrack-queue-${tripId}`;

  // ---- restore queue + seed odometer from our last stored fix (survives reloads)
  useEffect(() => {
    try {
      queue.current = JSON.parse(localStorage.getItem(qKey) || "[]");
      setQueued(queue.current.length);
    } catch {
      queue.current = [];
    }
    setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
  }, [qKey]);

  useEffect(() => {
    if (!userId || seeded.current) return;
    seeded.current = true;
    (async () => {
      const { data } = await supabase()
        .from("rider_locations")
        .select("distance_m, moving_s, max_speed_mps, recorded_at")
        .eq("trip_id", tripId)
        .eq("user_id", userId)
        .order("recorded_at", { ascending: false })
        .limit(1);
      const last = data?.[0];
      const pendingLast = queue.current[queue.current.length - 1];
      const seed = pendingLast ?? last;
      tracker.current = new SpeedTracker(
        seed ? { distanceM: seed.distance_m, movingS: seed.moving_s, maxSpeedMps: seed.max_speed_mps } : undefined,
      );
    })();
  }, [tripId, userId]);

  const persist = useCallback(() => {
    try {
      localStorage.setItem(qKey, JSON.stringify(queue.current.slice(-5000)));
    } catch {}
    setQueued(queue.current.length);
  }, [qKey]);

  const flush = useCallback(async () => {
    if (flushing.current || !queue.current.length) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    flushing.current = true;
    try {
      while (queue.current.length) {
        const batch = queue.current.slice(0, BATCH);
        const { error } = await supabase()
          .from("rider_locations")
          .upsert(batch, { onConflict: "trip_id,user_id,recorded_at", ignoreDuplicates: true });
        if (error) {
          // RLS rejection (trip ended / sharing stopped) is permanent: drop instead of retrying forever.
          if (error.code === "42501") queue.current.splice(0, batch.length);
          setSendError(error.message);
          break;
        }
        queue.current.splice(0, batch.length);
        setSendError(null);
        setLastSentAt(Date.now());
      }
    } catch (e) {
      setSendError(errMsg(e));
    } finally {
      persist();
      flushing.current = false;
    }
  }, [persist]);

  // ---- network status
  useEffect(() => {
    const on = () => {
      setOnline(true);
      flush();
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const t = setInterval(flush, 10000);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      clearInterval(t);
    };
  }, [flush]);

  // ---- process one fix
  const onPosition = useCallback(
    (pos: GeolocationPosition) => {
      setPermission("granted");
      if (!tracker.current) tracker.current = new SpeedTracker();
      const c = pos.coords;
      const p = tracker.current.process({
        lat: c.latitude,
        lng: c.longitude,
        accuracy: c.accuracy,
        speed: c.speed,
        heading: c.heading !== null && Number.isFinite(c.heading) ? c.heading : null,
        altitude: c.altitude,
        timestamp: pos.timestamp,
      });
      if (!p) return;
      lastFixAt.current = Date.now();
      setGps(p.accuracy > 50 ? "weak" : "ok"); // only warn when it is genuinely poor
      setFix(p);

      if (pos.timestamp - lastSampleAt.current >= 5000) {
        lastSampleAt.current = pos.timestamp;
        setSamples((s) => [...s.slice(-2000), { t: pos.timestamp, kmh: p.speedMps === null ? null : mpsToKmh(p.speedMps) }]);
      }

      if (!upload || !userId) return;
      if (p.confidence === "none" && lastSent.current && Date.now() - lastSent.current.at < HEARTBEAT_MS) return;

      const now = Date.now();
      const moved = lastSent.current ? haversine(lastSent.current, p) : Infinity;
      const since = lastSent.current ? now - lastSent.current.at : Infinity;
      const moving = (p.speedMps ?? 0) >= 1.4;
      const due = since >= HEARTBEAT_MS || (moving && since >= SEND_MIN_INTERVAL_MS) || moved >= SEND_MIN_MOVE_M;
      if (!due) return;

      lastSent.current = { at: now, lat: p.lat, lng: p.lng };
      const heading = p.heading !== null && moving ? ((p.heading % 360) + 360) % 360 : null;
      queue.current.push({
        trip_id: tripId,
        user_id: userId,
        lat: p.lat,
        lng: p.lng,
        accuracy_m: Math.round(p.accuracy * 10) / 10,
        speed_mps: p.speedMps === null ? null : Math.min(120, Math.round(p.speedMps * 100) / 100),
        speed_source: p.speedSource,
        heading: heading === null ? null : Math.round(heading * 10) / 10 % 360,
        altitude: p.altitude,
        distance_m: Math.round(p.distanceM * 10) / 10,
        moving_s: Math.round(p.movingS),
        max_speed_mps: Math.min(120, Math.round(p.maxSpeedMps * 100) / 100),
        recorded_at: new Date(p.timestamp).toISOString(),
      });
      persist();
      flush();
    },
    [upload, userId, tripId, persist, flush],
  );

  // ---- watchPosition lifecycle
  useEffect(() => {
    if (!watch) {
      setGps("idle");
      return;
    }
    // Android app: native watcher that keeps going in the background / with the screen off.
    if (isNativeApp()) {
      setGps("searching");
      let stop: (() => void) | null = null;
      let cancelled = false;
      watchNativeLocation(onPosition, (code) => {
        if (code === "denied") setPermission("denied");
        setGps(code === "denied" ? "idle" : "lost");
      })
        .then((s) => (cancelled ? s() : (stop = s)))
        .catch(() => setGps("lost"));
      const lostTimer = setInterval(() => {
        if (lastFixAt.current && Date.now() - lastFixAt.current > GPS_LOST_MS) setGps("lost");
      }, 5000);
      return () => {
        cancelled = true;
        stop?.();
        clearInterval(lostTimer);
      };
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setPermission("unsupported");
      return;
    }
    setGps("searching");
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((s) => {
        setPermission(s.state as PermissionState);
        s.onchange = () => setPermission(s.state as PermissionState);
      })
      .catch(() => {});

    const id = navigator.geolocation.watchPosition(
      onPosition,
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setPermission("denied");
          setGps("idle");
        } else {
          setGps("lost");
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    );
    const lostTimer = setInterval(() => {
      if (lastFixAt.current && Date.now() - lastFixAt.current > GPS_LOST_MS) setGps("lost");
    }, 5000);
    return () => {
      navigator.geolocation.clearWatch(id);
      clearInterval(lostTimer);
    };
  }, [watch, onPosition]);

  // ---- keep the screen on while tracking + detect background gaps
  useEffect(() => {
    if (!watch) return;
    let lock: WakeLockSentinel | null = null;
    const acquire = async () => {
      try {
        if ("wakeLock" in navigator && document.visibilityState === "visible") {
          lock = await navigator.wakeLock.request("screen");
        }
      } catch {}
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
      } else {
        if (hiddenAt.current) {
          const gap = (Date.now() - hiddenAt.current) / 1000;
          if (gap > 30 && !isNativeApp()) setBackgroundGapS(Math.round(gap)); // the Android app keeps tracking
        }
        hiddenAt.current = null;
        acquire();
        flush();
      }
    };
    acquire();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      lock?.release().catch(() => {});
    };
  }, [watch, flush]);

  const requestPermission = useCallback(() => {
    if (!("geolocation" in navigator)) return setPermission("unsupported");
    navigator.geolocation.getCurrentPosition(
      () => setPermission("granted"),
      (e) => e.code === e.PERMISSION_DENIED && setPermission("denied"),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }, []);

  return {
    permission,
    gps,
    fix,
    queued,
    online,
    lastSentAt,
    sendError,
    samples,
    backgroundGapS,
    dismissBackgroundGap: () => setBackgroundGapS(null),
    avgSpeedMps: tracker.current?.avgSpeedMps ?? null,
    requestPermission,
    flush,
  };
}
