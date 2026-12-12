"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type maplibregl from "maplibre-gl";
import type { GeoResult } from "@/lib/routing";

const STYLE = process.env.NEXT_PUBLIC_MAP_STYLE_URL || "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";

/**
 * Full-screen "drop a pin" picker: drag the map so the pin sits exactly on the
 * spot, then confirm. Works for any location, even ones search can't find.
 */
export default function MapPicker({
  initial,
  onPick,
  onClose,
}: {
  initial: { lat: number; lng: number } | null;
  onPick: (r: GeoResult) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const [center, setCenter] = useState(initial ?? { lat: 10.0, lng: 76.3 });
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    let gone = false;
    (async () => {
      const ml = (await import("maplibre-gl")).default;
      if (gone || !box.current) return;
      const m = new ml.Map({
        container: box.current,
        style: STYLE,
        center: [center.lng, center.lat],
        zoom: initial ? 16 : 11,
        dragRotate: false,
        pitchWithRotate: false,
        attributionControl: { compact: true },
      });
      m.addControl(new ml.NavigationControl({ showCompass: false }), "bottom-right");
      let loaded = false;
      m.once("load", () => (loaded = true));
      const fallback = () =>
        !loaded && !gone && m.setStyle({ version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#0b1018" } }] });
      m.once("error", fallback);
      setTimeout(fallback, 8000);
      m.on("moveend", () => {
        const c = m.getCenter();
        setCenter({ lat: c.lat, lng: c.lng });
      });
      map.current = m;
      // No starting point: jump to the device location if allowed.
      if (!initial && "geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition(
          (p) => m.jumpTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 16 }),
          () => {},
          { enableHighAccuracy: true, timeout: 10000 },
        );
      }
    })();
    return () => {
      gone = true;
      map.current?.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Name the spot under the pin (debounced).
  useEffect(() => {
    clearTimeout(timer.current);
    setBusy(true);
    timer.current = setTimeout(async () => {
      try {
        const r = await fetch(`/api/reverse?lat=${center.lat.toFixed(6)}&lng=${center.lng.toFixed(6)}`);
        const j = await r.json();
        setLabel(j.label || "");
      } catch {
        setLabel("");
      } finally {
        setBusy(false);
      }
    }, 500);
    return () => clearTimeout(timer.current);
  }, [center.lat, center.lng]);

  const confirm = () =>
    onPick({
      label: label || `Pinned location (${center.lat.toFixed(5)}, ${center.lng.toFixed(5)})`,
      lat: center.lat,
      lng: center.lng,
    });

  return createPortal(
    <div className="fixed inset-0 z-[60] bg-bg">
      <div ref={box} className="absolute inset-0" />
      {/* fixed centre pin */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full">
        <svg width="40" height="52" viewBox="0 0 40 52" aria-hidden="true">
          <path d="M20 51 C20 51 3 30 3 19 A17 17 0 0 1 37 19 C37 30 20 51 20 51 Z" fill="#1a73e8" stroke="#07090d" strokeWidth="2" />
          <circle cx="20" cy="19" r="6" fill="#07090d" />
        </svg>
      </div>
      <div className="absolute top-0 inset-x-0 p-3 pt-[max(12px,env(safe-area-inset-top))]">
        <div className="hud-panel px-3 py-2 text-sm text-center">Move the map so the pin sits exactly on the spot</div>
      </div>
      <div className="absolute bottom-0 inset-x-0 p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <div className="hud-panel p-3 max-w-lg mx-auto">
          <div className="text-sm font-semibold min-h-[20px]">{busy ? "Finding address…" : label || "Unnamed spot"}</div>
          <div className="text-[11px] text-white/50">
            {center.lat.toFixed(6)}, {center.lng.toFixed(6)}
          </div>
          <div className="flex gap-2 mt-3">
            <button onClick={onClose} className="flex-1 h-11 rounded-xl bg-white/5 border border-line font-semibold text-[14px]">
              Cancel
            </button>
            <button onClick={confirm} className="flex-1 h-11 rounded-xl bg-neon text-bg font-bold text-[14px]">
              Use this spot
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
