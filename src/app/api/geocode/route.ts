import { NextRequest, NextResponse } from "next/server";

/** Place search proxy (Nominatim-compatible). GET /api/geocode?q=Munnar */
const BASE = process.env.GEOCODER_BASE_URL || "https://nominatim.openstreetmap.org";
const CONTACT = process.env.GEOCODER_CONTACT_EMAIL || "";

const cache = new Map<string, { at: number; body: unknown }>();
let lastCall = 0;

export async function GET(req: NextRequest) {
  const q = (req.nextUrl.searchParams.get("q") || "").trim().slice(0, 120);
  if (q.length < 3) return NextResponse.json([]);
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 24 * 3600_000) return NextResponse.json(hit.body);

  // Public Nominatim policy: max 1 request/second.
  const wait = lastCall + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();

  const url = `${BASE}/search?format=jsonv2&limit=6&addressdetails=0&q=${encodeURIComponent(q)}${
    CONTACT ? `&email=${encodeURIComponent(CONTACT)}` : ""
  }`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": `RideTrack/1.0 (${CONTACT || "no-contact"})`, "Accept-Language": "en" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return NextResponse.json({ error: "geocoder error" }, { status: 502 });
    const j = (await res.json()) as { display_name: string; lat: string; lon: string }[];
    const body = j.map((p) => ({ label: p.display_name, lat: Number(p.lat), lng: Number(p.lon) }));
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body);
  } catch {
    return NextResponse.json({ error: "geocoder unreachable" }, { status: 504 });
  }
}
