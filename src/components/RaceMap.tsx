"use client";
import { useEffect, useRef } from "react";
import type maplibregl from "maplibre-gl";
import { bearing, haversine } from "@/lib/geo";
import { isImageAvatar } from "@/lib/profile";
import type { RiderStatus } from "@/lib/types";

export interface MapRider {
  id: string;
  name: string;
  color: string;
  lng: number;
  lat: number;
  heading: number | null;
  speedKmh: number | null;
  status: RiderStatus;
  isMe: boolean;
  offRoute: boolean;
  avatar: string | null;
}

interface Props {
  route: [number, number][] | null;
  start: [number, number];
  dest: [number, number];
  riders: MapRider[];
  trails: Record<string, { color: string; coords: [number, number][] }>;
  selectedId: string | null;
  followId: string | null;
  fitNonce: number; // bump to force "fit all riders"
  onSelect: (id: string) => void;
  onUserMove?: () => void;
  interactive?: boolean;
  /** Screen space covered by overlays, so auto-fit keeps riders visible. */
  padding?: { top: number; bottom: number };
  /** Road route from me to the rider I'm following (dashed). */
  followLine?: [number, number][] | null;
  /** Rider whose trail is emphasised (the path to follow). */
  highlightId?: string | null;
  /** Keep these riders in view (me + the rider I'm following). */
  focusIds?: string[] | null;
  /** Navigation camera: follow me, rotated to my direction of travel, tilted. */
  navCam?: { lng: number; lat: number; bearing: number } | null;
}

const STYLE = process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const ANIM_MS = 1000;

type MarkerState = {
  marker: maplibregl.Marker;
  el: HTMLDivElement;
  cur: [number, number];
  from: [number, number];
  to: [number, number];
  t0: number;
  heading: number;
  r?: MapRider;
};

const BIKE_SVG = (color: string) => `
<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
  <circle cx="20" cy="20" r="15" fill="${color}" fill-opacity="0.18" stroke="${color}" stroke-width="2"/>
  <path d="M20 4 L28 26 L20 21 L12 26 Z" fill="${color}" stroke="#07090d" stroke-width="1.2" stroke-linejoin="round"/>
</svg>`;

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export default function RaceMap(p: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const lib = useRef<typeof maplibregl | null>(null);
  const ready = useRef(false);
  const markers = useRef<Map<string, MarkerState>>(new Map());
  const lastUserMove = useRef(0);
  const lastAutoFit = useRef(0);
  const raf = useRef<number>(0);
  const props = useRef(p);
  props.current = p;

  // ---- init once
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const ml = (await import("maplibre-gl")).default;
      if (cancelled || !box.current) return;
      lib.current = ml;
      const m = new ml.Map({
        container: box.current,
        style: STYLE,
        center: p.start,
        zoom: 9,
        attributionControl: { compact: true },
        pitchWithRotate: false,
        dragRotate: false,
        interactive: p.interactive !== false,
      });
      m.addControl(new ml.NavigationControl({ showCompass: false }), "bottom-right");
      const markUser = (e: { originalEvent?: unknown }) => {
        if (e.originalEvent) {
          lastUserMove.current = Date.now();
          props.current.onUserMove?.();
        }
      };
      m.on("dragstart", markUser);
      m.on("rotate", () => {
        for (const s of markers.current.values()) if (s.r) renderMarker(s, s.r, s.r.id === props.current.selectedId);
      });
      m.on("zoomstart", markUser);
      // If the tile style can't load (bad key, provider down, weak network), fall back to a
      // plain dark canvas so the route, trails and riders still render.
      let loaded = false;
      const fallback = () => {
        if (loaded || cancelled) return;
        m.setStyle({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#0b1018" } }] });
      };
      const styleTimer = setTimeout(fallback, 8000);
      m.once("error", () => !loaded && fallback());
      m.on("load", () => {
        loaded = true;
        clearTimeout(styleTimer);
        m.addSource("route", { type: "geojson", data: emptyFC() });
        m.addLayer({ id: "route-glow", type: "line", source: "route", paint: { "line-color": "#2ec5ff", "line-width": 10, "line-opacity": 0.18, "line-blur": 4 }, layout: { "line-cap": "round", "line-join": "round" } });
        m.addLayer({ id: "route-line", type: "line", source: "route", paint: { "line-color": "#2ec5ff", "line-width": 3, "line-opacity": 0.85 }, layout: { "line-cap": "round", "line-join": "round" } });
        m.addSource("trails", { type: "geojson", data: emptyFC() });
        m.addLayer({ id: "trails", type: "line", source: "trails", paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-opacity": 0.75 }, layout: { "line-cap": "round", "line-join": "round" } });
        m.addSource("follow", { type: "geojson", data: emptyFC() });
        m.addLayer({ id: "follow-casing", type: "line", source: "follow", paint: { "line-color": "#1a4fb5", "line-width": 12 }, layout: { "line-cap": "round", "line-join": "round" } });
        m.addLayer({ id: "follow-line", type: "line", source: "follow", paint: { "line-color": "#4f8ff7", "line-width": 8 }, layout: { "line-cap": "round", "line-join": "round" } });
        new ml.Marker({ element: flagEl("Start", "#39ff88") }).setLngLat(p.start).addTo(m);
        new ml.Marker({ element: flagEl("Destination", "#ff4dd2") }).setLngLat(p.dest).addTo(m);
        ready.current = true;
        syncLayers();
        syncMarkers();
        fitAll(true);
      });
      map.current = m;
    })();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf.current);
      markers.current.clear();
      map.current?.remove();
      map.current = null;
      ready.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function emptyFC(): GeoJSON.FeatureCollection {
    return { type: "FeatureCollection", features: [] };
  }

  function flagEl(text: string, color: string) {
    const el = document.createElement("div");
    el.className = "flag-marker";
    el.style.setProperty("--c", color);
    el.textContent = text;
    return el;
  }

  function syncLayers() {
    const m = map.current;
    if (!m || !ready.current) return;
    const { route, trails, followLine, highlightId } = props.current;
    (m.getSource("follow") as maplibregl.GeoJSONSource | undefined)?.setData(
      followLine && followLine.length > 1
        ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: followLine } }
        : emptyFC(),
    );
    if (m.getLayer("trails")) {
      m.setPaintProperty("trails", "line-width", highlightId ? ["case", ["==", ["get", "id"], highlightId], 6, 2] : 2.5);
      m.setPaintProperty("trails", "line-opacity", highlightId ? ["case", ["==", ["get", "id"], highlightId], 0.95, 0.4] : 0.75);
    }
    (m.getSource("route") as maplibregl.GeoJSONSource | undefined)?.setData(
      route && route.length > 1
        ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route } }
        : emptyFC(),
    );
    (m.getSource("trails") as maplibregl.GeoJSONSource | undefined)?.setData({
      type: "FeatureCollection",
      features: Object.entries(trails)
        .filter(([, t]) => t.coords.length > 1)
        .map(([id, t]) => ({ type: "Feature", properties: { id, color: t.color }, geometry: { type: "LineString", coordinates: t.coords } })),
    });
  }

  function renderMarker(s: MarkerState, r: MapRider, selected: boolean) {
    const speed = r.speedKmh === null ? "—" : Math.round(r.speedKmh);
    const avatar = isImageAvatar(r.avatar)
      ? `<img src="${escapeHtml(r.avatar!)}" alt="" class="mk-av"/>`
      : `<span class="mk-av">${escapeHtml(r.avatar || "🏍️")}</span>`;
    s.r = r;
    const rot = s.heading - (map.current?.getBearing() ?? 0);
    s.el.className = `rider-marker st-${r.status}${r.isMe ? " me" : ""}${selected ? " sel" : ""}${r.offRoute ? " off" : ""}`;
    s.el.style.setProperty("--c", r.color);
    s.el.innerHTML = `
      <div class="mk-arrow" style="transform:rotate(${rot}deg)">${BIKE_SVG(r.color)}</div>
      <div class="mk-label">${avatar}<b>${escapeHtml(r.isMe ? "You" : r.name)}</b><i>${speed}</i></div>`;
  }

  function syncMarkers() {
    const m = map.current, ml = lib.current;
    if (!m || !ml || !ready.current) return;
    const { riders, selectedId } = props.current;
    const seen = new Set<string>();
    for (const r of riders) {
      seen.add(r.id);
      let s = markers.current.get(r.id);
      const target: [number, number] = [r.lng, r.lat];
      if (!s) {
        const el = document.createElement("div");
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          props.current.onSelect(r.id);
        });
        const marker = new ml.Marker({ element: el, anchor: "center" }).setLngLat(target).addTo(m);
        s = { marker, el, cur: target, from: target, to: target, t0: 0, heading: r.heading ?? 0 };
        markers.current.set(r.id, s);
      } else if (s.to[0] !== target[0] || s.to[1] !== target[1]) {
        // Heading: GPS course if given, otherwise derived from movement.
        const moved = haversine({ lng: s.to[0], lat: s.to[1] }, { lng: target[0], lat: target[1] });
        if (r.heading !== null) s.heading = r.heading;
        else if (moved > 8) s.heading = bearing({ lng: s.to[0], lat: s.to[1] }, { lng: target[0], lat: target[1] });
        s.from = s.cur;
        s.to = target;
        s.t0 = performance.now();
      }
      renderMarker(s, r, r.id === selectedId);
    }
    for (const [id, s] of markers.current) {
      if (!seen.has(id)) {
        s.marker.remove();
        markers.current.delete(id);
      }
    }
    animate();
  }

  function animate() {
    cancelAnimationFrame(raf.current);
    const step = () => {
      let busy = false;
      const now = performance.now();
      for (const s of markers.current.values()) {
        const k = Math.min(1, (now - s.t0) / ANIM_MS);
        const e = 1 - Math.pow(1 - k, 3);
        s.cur = [s.from[0] + (s.to[0] - s.from[0]) * e, s.from[1] + (s.to[1] - s.from[1]) * e];
        s.marker.setLngLat(s.cur);
        if (k < 1) busy = true;
      }
      if (busy) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
  }

  function fitAll(force = false) {
    const m = map.current, ml = lib.current;
    if (!m || !ml) return;
    const { riders, start, dest, route, focusIds, followLine } = props.current;
    const pts: [number, number][] = focusIds?.length
      ? [...riders.filter((r) => focusIds.includes(r.id)).map((r) => [r.lng, r.lat] as [number, number]), ...(followLine ?? [])]
      : riders.filter((r) => r.status !== "offline" && r.status !== "stopped").map((r) => [r.lng, r.lat]);
    if (pts.length === 0) {
      if (!force) return;
      (route && route.length ? route : [start, dest]).forEach((c) => pts.push(c));
    }
    if (pts.length === 1) {
      m.easeTo({ center: pts[0], zoom: Math.max(m.getZoom(), 14), duration: 800 });
      return;
    }
    const b = new ml.LngLatBounds(pts[0], pts[0]);
    pts.forEach((c) => b.extend(c));
    m.fitBounds(b, { padding: { top: props.current.padding?.top ?? 60, bottom: props.current.padding?.bottom ?? 60, left: 50, right: 50 }, maxZoom: 16, duration: 800 });
    lastAutoFit.current = Date.now();
  }

  // ---- react to data changes
  useEffect(() => {
    syncLayers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.route, p.trails, p.followLine, p.highlightId]);

  useEffect(() => {
    syncMarkers();
    const m = map.current;
    if (!m || !ready.current) return;
    if (p.followId) {
      const r = p.riders.find((x) => x.id === p.followId);
      if (r && Date.now() - lastUserMove.current > 8000) m.easeTo({ center: [r.lng, r.lat], duration: 900 });
    } else if (!props.current.navCam && !p.selectedId && Date.now() - lastUserMove.current > 20000 && Date.now() - lastAutoFit.current > 5000) {
      fitAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.riders, p.selectedId, p.followId]);

  // Navigation camera (Google-Maps style): me near the bottom, map turned to my heading, tilted.
  const navOn = !!p.navCam;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready.current) return;
    if (p.navCam) {
      if (Date.now() - lastUserMove.current > 10000)
        m.easeTo({
          center: [p.navCam.lng, p.navCam.lat],
          bearing: p.navCam.bearing,
          pitch: 50,
          zoom: 17,
          duration: 900,
          padding: { top: Math.round(m.getContainer().clientHeight * 0.35), bottom: 60, left: 0, right: 0 },
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.navCam?.lng, p.navCam?.lat, p.navCam?.bearing]);
  useEffect(() => {
    const m = map.current;
    if (m && ready.current && !navOn) m.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 600 });
  }, [navOn]);

  useEffect(() => {
    if (p.fitNonce > 0) {
      lastUserMove.current = 0;
      const nc = props.current.navCam;
      if (nc && map.current) {
        map.current.easeTo({ center: [nc.lng, nc.lat], bearing: nc.bearing, pitch: 50, zoom: 17, duration: 600 });
        return;
      }
      fitAll(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.fitNonce]);

  useEffect(() => {
    const m = map.current;
    if (!m || !p.selectedId) return;
    const r = p.riders.find((x) => x.id === p.selectedId);
    if (r) m.easeTo({ center: [r.lng, r.lat], zoom: Math.max(m.getZoom(), 14), duration: 700 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.selectedId]);

  return <div ref={box} className="absolute inset-0" />;
}
