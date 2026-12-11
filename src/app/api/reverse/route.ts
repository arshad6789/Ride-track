import { NextRequest, NextResponse } from "next/server";

/** Name for a dropped pin. GET /api/reverse?lat=..&lng=.. */
const GKEY = process.env.GOOGLE_MAPS_API_KEY || "";

export async function GET(req: NextRequest) {
  const lat = Number(req.nextUrl.searchParams.get("lat"));
  const lng = Number(req.nextUrl.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    return NextResponse.json({ error: "bad coords" }, { status: 400 });
  try {
    if (GKEY) {
      const r = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${GKEY}`, {
        signal: AbortSignal.timeout(8000),
      });
      const j = await r.json();
      if (j.status === "OK" && j.results?.[0]) return NextResponse.json({ label: j.results[0].formatted_address });
    }
    const r = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=en`, {
      headers: { "User-Agent": "RideTrack/1.0" },
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json();
    const p = j.features?.[0]?.properties;
    const label = p ? [p.name, p.street, p.locality || p.district, p.city, p.state].filter((x: string, i: number, a: string[]) => x && a.indexOf(x) === i).join(", ") : "";
    return NextResponse.json({ label });
  } catch {
    return NextResponse.json({ label: "" });
  }
}
