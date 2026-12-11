"use client";
import { useEffect, useRef, useState } from "react";
import type { GeoResult } from "@/lib/routing";
import { inputCls } from "./ui";
import MapPicker from "./MapPicker";

type Suggestion = { id: string; label: string; sub: string; lat?: number; lng?: number; source: "google" | "osm" };

const newSession = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random()).slice(2);

export default function PlaceSearch({
  value,
  onChange,
  placeholder,
  allowCurrent,
}: {
  value: GeoResult | null;
  onChange: (v: GeoResult | null) => void;
  placeholder: string;
  allowCurrent?: boolean;
}) {
  const [q, setQ] = useState(value?.label ?? "");
  const [results, setResults] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);
  const session = useRef(newSession());
  const timer = useRef<ReturnType<typeof setTimeout>>();

  // Bias results to where the rider is, but only if location is already allowed (no surprise prompt).
  useEffect(() => {
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((s) => {
        if (s.state === "granted")
          navigator.geolocation.getCurrentPosition(
            (p) => setNear({ lat: p.coords.latitude, lng: p.coords.longitude }),
            () => {},
            { maximumAge: 600000, timeout: 8000 },
          );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (value && q === value.label) return;
    clearTimeout(timer.current);
    if (q.trim().length < 2) return setResults([]);
    timer.current = setTimeout(async () => {
      setBusy(true);
      try {
        const qs = new URLSearchParams({ q, session: session.current });
        if (near) {
          qs.set("lat", near.lat.toFixed(4));
          qs.set("lng", near.lng.toFixed(4));
        }
        const res = await fetch(`/api/places?${qs}`);
        if (!res.ok) throw new Error();
        setResults(await res.json());
        setErr(null);
      } catch {
        setErr("Place search is unavailable right now — use 📍 Map to drop a pin.");
      } finally {
        setBusy(false);
      }
    }, 350);
    return () => clearTimeout(timer.current);
  }, [q, value, near]);

  const choose = async (s: Suggestion) => {
    setResults([]);
    if (s.lat !== undefined && s.lng !== undefined) {
      const v = { label: s.sub ? `${s.label}, ${s.sub}` : s.label, lat: s.lat, lng: s.lng };
      onChange(v);
      setQ(v.label);
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`/api/places/details?id=${encodeURIComponent(s.id)}&session=${session.current}`);
      const j = await r.json();
      if (!r.ok || !Number.isFinite(j.lat)) throw new Error();
      const v = { label: s.sub ? `${s.label}, ${s.sub}` : j.label || s.label, lat: j.lat, lng: j.lng };
      onChange(v);
      setQ(v.label);
    } catch {
      setErr("Couldn't get that place's position — try 📍 Map.");
    } finally {
      setBusy(false);
      session.current = newSession(); // a Google session ends with a details call
    }
  };

  const useCurrent = () => {
    setErr(null);
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const v = { label: "My current location", lat: p.coords.latitude, lng: p.coords.longitude };
        onChange(v);
        setQ(v.label);
        setResults([]);
        setBusy(false);
      },
      (e) => {
        setErr(e.code === e.PERMISSION_DENIED ? "Location permission denied." : "Could not get a GPS fix.");
        setBusy(false);
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const btn = "h-12 px-3 rounded-xl bg-white/5 border border-line text-xs font-hud shrink-0";

  return (
    <div className="relative">
      <div className="flex gap-2">
        <input
          className={inputCls}
          value={q}
          placeholder={placeholder}
          onChange={(e) => {
            setQ(e.target.value);
            if (value) onChange(null);
          }}
        />
        {allowCurrent && (
          <button type="button" onClick={useCurrent} className={btn} aria-label="Use my current location">
            ◎ GPS
          </button>
        )}
        <button type="button" onClick={() => setPicking(true)} className={btn} aria-label="Pick on map">
          📍 Map
        </button>
      </div>
      {busy && <div className="text-[11px] text-white/40 mt-1">Searching…</div>}
      {err && <div className="text-[11px] text-danger mt-1">{err}</div>}
      {value && (
        <div className="text-[11px] text-neon mt-1">
          ✓ {value.lat.toFixed(5)}, {value.lng.toFixed(5)}{" "}
          <button type="button" className="underline text-white/60 ml-1" onClick={() => setPicking(true)}>
            adjust on map
          </button>
        </div>
      )}
      {results.length > 0 && !value && (
        <ul className="absolute z-20 left-0 right-0 mt-1 bg-panel border border-line rounded-xl overflow-hidden max-h-72 overflow-y-auto">
          {results.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                className="w-full text-left px-3 py-2.5 hover:bg-white/5 border-b border-line last:border-0"
                onClick={() => choose(r)}
              >
                <div className="text-sm">{r.label}</div>
                {r.sub && <div className="text-[11px] text-white/45 truncate">{r.sub}</div>}
              </button>
            </li>
          ))}
          <li>
            <button type="button" className="w-full text-left px-3 py-2.5 text-sm text-volt" onClick={() => setPicking(true)}>
              Not listed? 📍 Drop a pin on the map
            </button>
          </li>
        </ul>
      )}
      {picking && (
        <MapPicker
          initial={value ?? near}
          onClose={() => setPicking(false)}
          onPick={(v) => {
            onChange(v);
            setQ(v.label);
            setResults([]);
            setPicking(false);
          }}
        />
      )}
    </div>
  );
}
