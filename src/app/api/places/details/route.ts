import { NextRequest, NextResponse } from "next/server";

/** Coordinates for a Google place id. GET /api/places/details?id=...&session=... */
const GKEY = process.env.GOOGLE_MAPS_API_KEY || "";

export async function GET(req: NextRequest) {
  const id = (req.nextUrl.searchParams.get("id") || "").trim();
  const session = (req.nextUrl.searchParams.get("session") || "").slice(0, 64);
  if (!GKEY || !/^[\w-]{10,300}$/.test(id)) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(id)}${session ? `?sessionToken=${encodeURIComponent(session)}` : ""}`;
  try {
    const res = await fetch(url, {
      headers: { "X-Goog-Api-Key": GKEY, "X-Goog-FieldMask": "location,formattedAddress,displayName" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return NextResponse.json({ error: "details error" }, { status: 502 });
    const j = await res.json();
    return NextResponse.json({
      label: [j.displayName?.text, j.formattedAddress].filter(Boolean).join(", "),
      lat: j.location?.latitude,
      lng: j.location?.longitude,
    });
  } catch {
    return NextResponse.json({ error: "details unreachable" }, { status: 504 });
  }
}
