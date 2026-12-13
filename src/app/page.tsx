"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ensureSession, errMsg, supabase } from "@/lib/supabase";
import { loadProfile, saveProfile, type Profile } from "@/lib/profile";
import { fmtAgo } from "@/lib/format";
import type { Trip } from "@/lib/types";
import { Avatar, Button, Card } from "@/components/ui";
import ProfileEditor from "@/components/ProfileEditor";
import AndroidAppBanner from "@/components/AndroidAppBanner";

type MyTrip = Trip & { riders: number; role: string };

export default function Home() {
  const [profile, setProfile] = useState<Profile>({ name: "", avatar: "🏍️" });
  const [trips, setTrips] = useState<MyTrip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    setProfile(loadProfile());
    (async () => {
      try {
        const s = await ensureSession();
        const { data, error } = await supabase()
          .from("trip_members")
          .select("role, trips(*, trip_members(count))")
          .eq("user_id", s.user.id)
          .order("joined_at", { ascending: false })
          .limit(30);
        if (error) throw error;
        type Row = { role: string; trips: (Trip & { trip_members: { count: number }[] }) | null };
        setTrips(
          ((data ?? []) as unknown as Row[])
            .filter((r) => r.trips)
            .map((r) => ({ ...r.trips!, riders: r.trips!.trip_members?.[0]?.count ?? 0, role: r.role })),
        );
      } catch (e) {
        setError(errMsg(e));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const active = trips.filter((t) => t.status !== "ended");
  const recent = trips.filter((t) => t.status === "ended");

  return (
    <main className="min-h-[100dvh] max-w-lg mx-auto px-4 pt-[max(20px,env(safe-area-inset-top))] pb-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="font-hud text-2xl font-black tracking-wider">
            Ride<span className="text-neon">Track</span>
          </h1>
          <p className="text-sm text-white/55">Ride together, never lose each other</p>
        </div>
        <button onClick={() => setEditing(true)} className="flex items-center gap-2" aria-label="Profile and settings">
          <span className="text-sm text-white/70">{profile.name || "Set profile"}</span>
          <Avatar value={profile.avatar} color="#1a73e8" />
        </button>
      </header>

      <div className="grid grid-cols-2 gap-3 mt-6">
        <Link href="/create" className="h-28 rounded-3xl bg-neon text-bg shadow-neon p-4 flex flex-col justify-between">
          <span className="text-2xl">🏁</span>
          <span className="font-extrabold text-lg">Start a trip</span>
        </Link>
        <Link href="/join" className="h-28 rounded-3xl bg-volt text-bg shadow-volt p-4 flex flex-col justify-between">
          <span className="text-2xl">🔗</span>
          <span className="font-extrabold text-lg">Join a trip</span>
        </Link>
      </div>

      <AndroidAppBanner />

      {error && (
        <Card className="p-4 mt-6 border-danger/50">
          <p className="text-danger text-sm font-semibold">Can&apos;t reach the backend</p>
          <p className="text-xs text-white/60 mt-1">{error}</p>
        </Card>
      )}

      <Section title="Active trips" loading={loading} empty="No active trips. Create one or join with a code.">
        {active.map((t) => (
          <TripRow key={t.id} t={t} />
        ))}
      </Section>
      <Section title="Recent trips" loading={loading} empty="Finished trips will show up here.">
        {recent.map((t) => (
          <TripRow key={t.id} t={t} />
        ))}
      </Section>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-3" onClick={() => setEditing(false)}>
          <Card className="w-full max-w-md p-5" >
            <div onClick={(e) => e.stopPropagation()}>
              <h2 className="font-bold text-lg mb-4">Your profile</h2>
              <ProfileEditor value={profile} onChange={setProfile} />
              <p className="text-[11px] text-white/40 mt-4">
                Your identity is tied to this device&apos;s browser. Speeds are shown in km/h. Location is only shared while a trip is active and you are sharing.
              </p>
              <Button
                className="w-full mt-4"
                onClick={async () => {
                  await saveProfile(profile).catch(() => {});
                  setEditing(false);
                }}
              >
                Save
              </Button>
            </div>
          </Card>
        </div>
      )}
    </main>
  );
}

function Section({ title, loading, empty, children }: { title: string; loading: boolean; empty: string; children: React.ReactNode[] }) {
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold text-white/60 mb-2">{title}</h2>
      {loading ? (
        <div className="h-16 rounded-2xl bg-panel animate-pulse" />
      ) : children.length ? (
        <div className="space-y-2">{children}</div>
      ) : (
        <p className="text-sm text-white/40">{empty}</p>
      )}
    </section>
  );
}

function TripRow({ t }: { t: MyTrip }) {
  const href = t.status === "ended" ? `/trip/${t.id}/summary` : `/trip/${t.id}`;
  const badge = { planned: "Not started", active: "Live", ended: "Finished" }[t.status];
  return (
    <Link href={href}>
      <Card className="p-4 flex items-center gap-3 active:bg-white/5">
        <div className="flex-1 min-w-0">
          <div className="font-semibold truncate">{t.name}</div>
          <div className="text-xs text-white/50 truncate">
            {t.start_label.split(",")[0]} → {t.dest_label.split(",")[0]}
          </div>
          <div className="text-[11px] text-white/40 mt-0.5">
            {t.riders} rider{t.riders === 1 ? "" : "s"} · {t.role === "creator" ? "you created" : "joined"} · {fmtAgo(t.created_at)}
          </div>
        </div>
        <span
          className={`text-[11px] font-semibold px-2.5 py-1 rounded-full ${
            t.status === "active" ? "bg-neon/15 text-neon" : t.status === "planned" ? "bg-volt/15 text-volt" : "bg-white/10 text-white/50"
          }`}
        >
          {badge}
        </span>
      </Card>
    </Link>
  );
}
