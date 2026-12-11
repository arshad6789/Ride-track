"use client";
import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (client) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("Supabase is not configured. Copy .env.example to .env.local and fill in your project URL and anon key.");
  }
  client = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: "ridetrack-auth" },
    realtime: { params: { eventsPerSecond: 20 } },
  });
  return client;
}

let sessionPromise: Promise<Session> | null = null;

/**
 * Every device gets a stable Supabase identity. We use anonymous sign-in so
 * riders can join with just a code; the session persists on the device, which
 * is what prevents duplicate rider entries on re-open.
 */
export function ensureSession(): Promise<Session> {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    const sb = supabase();
    const { data } = await sb.auth.getSession();
    if (data.session) return data.session;
    const { data: anon, error } = await sb.auth.signInAnonymously();
    if (error || !anon.session) {
      sessionPromise = null;
      throw new Error(
        error?.message?.includes("Anonymous")
          ? "Anonymous sign-ins are disabled. Enable them in Supabase → Authentication → Sign In / Providers."
          : error?.message ?? "Could not sign in",
      );
    }
    return anon.session;
  })();
  return sessionPromise;
}

export function errMsg(e: unknown): string {
  if (!e) return "Unknown error";
  if (typeof e === "string") return e;
  if (typeof e === "object" && e && "message" in e) return String((e as { message: unknown }).message);
  return String(e);
}
