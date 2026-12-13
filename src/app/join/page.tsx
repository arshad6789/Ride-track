"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { ensureSession, errMsg, supabase } from "@/lib/supabase";
import { loadProfile, saveProfile, type Profile } from "@/lib/profile";
import { Button, Card, Field, inputCls } from "@/components/ui";
import ProfileEditor from "@/components/ProfileEditor";
import AndroidAppBanner from "@/components/AndroidAppBanner";

function JoinForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [code, setCode] = useState("");
  const [profile, setProfile] = useState<Profile>({ name: "", avatar: "🏍️" });
  const [perm, setPerm] = useState<"unknown" | "granted" | "denied" | "asking">("unknown");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setProfile(loadProfile());
    const c = params.get("code");
    if (c) setCode(c.toUpperCase());
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((s) => s.state !== "prompt" && setPerm(s.state as "granted" | "denied"))
      .catch(() => {});
  }, [params]);

  const askLocation = () => {
    setPerm("asking");
    navigator.geolocation.getCurrentPosition(
      () => setPerm("granted"),
      (e) => setPerm(e.code === e.PERMISSION_DENIED ? "denied" : "granted"),
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const join = async () => {
    setError(null);
    const c = code.replace(/\s/g, "").toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(c)) return setError("Trip codes are 6 letters/numbers.");
    if (!profile.name.trim()) return setError("Enter your rider name.");
    setBusy(true);
    try {
      await ensureSession();
      await saveProfile(profile);
      const { data, error } = await supabase().rpc("join_trip", { p_code: c, p_rider_name: profile.name.trim(), p_avatar: profile.avatar });
      if (error) throw error;
      router.replace(`/trip/${data}`);
    } catch (e) {
      setError(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <Field label="Trip code">
        <input
          className={`${inputCls} font-hud text-2xl font-bold tracking-[.3em] text-center uppercase`}
          maxLength={6}
          value={code}
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABC123"
        />
      </Field>
      <Card className="p-4">
        <ProfileEditor value={profile} onChange={setProfile} />
      </Card>
      <Card className="p-4">
        <div className="text-sm font-semibold">Live location sharing</div>
        <p className="text-xs text-white/50 mt-1">
          Your GPS position and speed are shared only with riders in this trip, only while the trip is live and you are sharing. Keep the app open on screen while riding.
        </p>
        {perm === "granted" ? (
          <p className="text-neon text-sm mt-2">✓ Location permission granted</p>
        ) : perm === "denied" ? (
          <p className="text-danger text-sm mt-2">
            Location is blocked. Enable it for this site in your browser settings (Site settings → Location), then reload.
          </p>
        ) : (
          <Button variant="ghost" className="mt-3 w-full" onClick={askLocation} disabled={perm === "asking"}>
            {perm === "asking" ? "Waiting for permission…" : "Allow location"}
          </Button>
        )}
      </Card>
      {error && <p className="text-danger text-sm">{error}</p>}
      <Button variant="volt" className="w-full" onClick={join} disabled={busy}>
        {busy ? "Joining…" : "Join trip"}
      </Button>
    </div>
  );
}

export default function JoinPage() {
  return (
    <main className="min-h-[100dvh] max-w-lg mx-auto px-4 pt-[max(16px,env(safe-area-inset-top))] pb-10">
      <Link href="/" className="text-sm text-white/50">← Back</Link>
      <h1 className="text-2xl font-extrabold mt-3 mb-5">Join a trip</h1>
      <AndroidAppBanner />
      <div className="h-4" />
      <Suspense>
        <JoinForm />
      </Suspense>
    </main>
  );
}
