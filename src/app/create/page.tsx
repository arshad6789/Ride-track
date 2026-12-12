"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ensureSession, errMsg, supabase } from "@/lib/supabase";
import { loadProfile, saveProfile, type Profile } from "@/lib/profile";
import { roadRoute, type GeoResult } from "@/lib/routing";
import { fmtDuration, fmtKm } from "@/lib/format";
import type { Trip } from "@/lib/types";
import { Button, Card, Field, inputCls } from "@/components/ui";
import PlaceSearch from "@/components/PlaceSearch";
import ProfileEditor from "@/components/ProfileEditor";

export default function CreateTrip() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [from, setFrom] = useState<GeoResult | null>(null);
  const [to, setTo] = useState<GeoResult | null>(null);
  const [limit, setLimit] = useState(80);
  const [profile, setProfile] = useState<Profile>({ name: "", avatar: "🏍️" });
  const [preview, setPreview] = useState<{ m: number; s: number } | null | "none">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setProfile(loadProfile()), []);

  // Preview the real road route as soon as both ends are chosen.
  useEffect(() => {
    if (!from || !to) return setPreview(null);
    roadRoute(from, to).then((r) => setPreview(r ? { m: r.distanceM, s: r.durationS } : "none"));
  }, [from, to]);

  const submit = async () => {
    setError(null);
    if (!name.trim()) return setError("Give the trip a name.");
    if (!profile.name.trim()) return setError("Enter your rider name.");
    if (!from || !to) return setError("Pick both a start and a destination from the search results.");
    setBusy(true);
    try {
      await ensureSession();
      await saveProfile(profile);
      const route = await roadRoute(from, to, true);
      if (!route?.coordinates?.length) throw new Error("Couldn't find a road route between those places.");
      const { data, error } = await supabase().rpc("create_trip", {
        p_name: name.trim(),
        p_rider_name: profile.name.trim(),
        p_avatar: profile.avatar,
        p_start_label: from.label,
        p_start_lat: from.lat,
        p_start_lng: from.lng,
        p_dest_label: to.label,
        p_dest_lat: to.lat,
        p_dest_lng: to.lng,
        p_speed_limit_kmh: limit,
      });
      if (error) throw error;
      const trip = data as Trip;
      const { error: re } = await supabase().from("trip_routes").insert({
        trip_id: trip.id,
        provider: "osrm",
        distance_m: route.distanceM,
        duration_s: route.durationS,
        coordinates: route.coordinates,
      });
      if (re) throw re;
      router.replace(`/trip/${trip.id}?share=1`);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <main className="min-h-[100dvh] max-w-lg mx-auto px-4 pt-[max(16px,env(safe-area-inset-top))] pb-10">
      <Link href="/" className="text-sm text-white/50">← Back</Link>
      <h1 className="text-2xl font-extrabold mt-3 mb-5">Start a trip</h1>
      <div className="space-y-5">
        <Field label="Trip name">
          <input className={inputCls} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Sunday Munnar run" />
        </Field>
        <Field label="Your starting point">
          <PlaceSearch value={from} onChange={setFrom} placeholder="Search start point" allowCurrent />
        </Field>
        <p className="text-[12px] text-white/50 -mt-3">Friends can start from anywhere. The app plans each rider&apos;s own road to the destination.</p>
        <Field label="Destination">
          <PlaceSearch value={to} onChange={setTo} placeholder="Search destination" />
        </Field>
        {preview && (
          <Card className="p-3 text-sm">
            {preview === "none" ? (
              <span className="text-danger">No drivable road route found between these points.</span>
            ) : (
              <span>
                Road route: <b className="text-volt">{fmtKm(preview.m)}</b> · approx. {fmtDuration(preview.s)} (routing estimate)
              </span>
            )}
          </Card>
        )}
        <Field label={`Group speed warning: ${limit} km/h`}>
          <input type="range" min={30} max={150} step={5} value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="w-full accent-[#1a73e8]" />
          <p className="text-[11px] text-white/40 mt-1">Riders get a quiet visual notice above this speed. Always follow posted legal limits.</p>
        </Field>
        <Card className="p-4">
          <ProfileEditor value={profile} onChange={setProfile} />
        </Card>
        {error && <p className="text-danger text-sm">{error}</p>}
        <Button className="w-full" onClick={submit} disabled={busy}>
          {busy ? "Creating…" : "Create trip & get code"}
        </Button>
      </div>
    </main>
  );
}
