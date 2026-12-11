import { NextRequest, NextResponse } from "next/server";

/**
 * Place search used by From/To.
 *  - With GOOGLE_MAPS_API_KEY: Google Places API (New) Autocomplete (shops, streets, landmarks, villages).
 *  - Without it: Photon (OpenStreetMap, free), biased to the user's location.
 * GET /api/places?q=...&lat=..&lng=..&session=<uuid>
 * Returns [{ id, label, sub, lat?, lng? }] — Google results have no coords until /api/places/details.
 */
const GKEY = process.env.GOOGLE_MAPS_API_KEY || "";

export type PlaceSuggestion = { id: string; label: string; sub: string; lat?: number; lng?: number; source: "google" | "osm" };

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") || "").trim().slice(0, 120);
  if (q.length < 2) return NextResponse.json([]);
  const lat = Number(sp.get("lat"));
  const lng = Number(sp.get("lng"));
  const hasBias = Number.isFinite(lat) && Number.isFinite(lng) && sp.get("lat") !== null;
  const session = (sp.get("session") || "").slice(0, 64);

  try {
    if (GKEY) {
      const body: Record<string, unknown> = { input: q, languageCode: "en", sessionToken: session || undefined };
      if (hasBias) body.locationBias = { circle: { center: { latitude: lat, longitude: lng }, radius: 50000 } };
      else body.includedRegionCodes = ["in"];
      const res = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": GKEY },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) {
        const j = await res.json();
        const out: PlaceSuggestion[] = (j.suggestions ?? [])
          .filter((s: { placePrediction?: unknown }) => s.placePrediction)
          .map((s: { placePrediction: { placeId: string; structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } }; text?: { text: string } } }) => ({
            id: s.placePrediction.placeId,
            label: s.placePrediction.structuredFormat?.mainText?.text ?? s.placePrediction.text?.text ?? "",
            sub: s.placePrediction.structuredFormat?.secondaryText?.text ?? "",
            source: "google",
          }));
        return NextResponse.json(out);
      }
      // fall through to OSM if Google errors (bad key, quota)
    }

    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", q);
    url.searchParams.set("limit", "8");
    url.searchParams.set("lang", "en");
    if (hasBias) {
      url.searchParams.set("lat", String(lat));
      url.searchParams.set("lon", String(lng));
    } else {
      url.searchParams.set("lat", "10.5"); // Kerala-ish default bias
      url.searchParams.set("lon", "76.5");
    }
    const res = await fetch(url, { headers: { "User-Agent": "RideTrack/1.0" }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return NextResponse.json({ error: "search provider error" }, { status: 502 });
    const j = await res.json();
    type F = { geometry: { coordinates: [number, number] }; properties: Record<string, string> };
    const out: PlaceSuggestion[] = (j.features ?? []).map((f: F, i: number) => {
      const p = f.properties;
      const label = p.name || [p.housenumber, p.street].filter(Boolean).join(" ") || p.city || "Place";
      const sub = [p.street && p.name ? p.street : "", p.locality || p.district, p.city, p.county, p.state, p.country]
        .filter((x, k, a) => x && a.indexOf(x) === k && x !== label)
        .join(", ");
      return { id: `osm-${i}-${p.osm_id}`, label, sub, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], source: "osm" };
    });
    return NextResponse.json(out);
  } catch {
    return NextResponse.json({ error: "search unreachable" }, { status: 504 });
  }
}
