import { NextRequest, NextResponse } from "next/server";

/**
 * Road-routing proxy (OSRM-compatible).
 *   GET /api/route?from=lng,lat&to=lng,lat&geometry=0|1&steps=0|1
 * steps=1 also returns turn-by-turn manoeuvres (used for live follow navigation).
 */
const BASE = process.env.ROUTING_BASE_URL || "https://router.project-osrm.org";
const PROFILE = process.env.ROUTING_PROFILE || "driving";

type Entry = { at: number; body: unknown };
const cache = new Map<string, Entry>();

function parse(v: string | null): [number, number] | null {
  if (!v) return null;
  const [lng, lat] = v.split(",").map(Number);
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return [lng, lat];
}

type OsrmStep = { name?: string; ref?: string; maneuver: { type: string; modifier?: string; exit?: number; location: [number, number] } };

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const from = parse(sp.get("from"));
  const to = parse(sp.get("to"));
  const steps = sp.get("steps") === "1";
  const geometry = steps || sp.get("geometry") === "1";
  if (!from || !to) return NextResponse.json({ error: "from and to must be lng,lat" }, { status: 400 });

  // Navigation requests are fresher (~20 m grid, 15 s) than plain distance lookups (~100 m, 5 min).
  const d = steps ? 4 : 3;
  const ttl = steps ? 15_000 : 5 * 60_000;
  const r = (n: number) => n.toFixed(d);
  const key = `${r(from[0])},${r(from[1])};${r(to[0])},${r(to[1])};${geometry};${steps}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return NextResponse.json(hit.body, { headers: { "x-cache": "hit" } });

  const url =
    `${BASE}/route/v1/${PROFILE}/${from[0]},${from[1]};${to[0]},${to[1]}` +
    `?overview=${geometry ? "full" : "false"}&geometries=geojson&alternatives=false&steps=${steps}`;
  try {
    const res = await fetch(url, { headers: { "User-Agent": "RideTrack/1.0" }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return NextResponse.json({ error: `routing provider ${res.status}` }, { status: 502 });
    const j = await res.json();
    if (j.code !== "Ok" || !j.routes?.length) return NextResponse.json({ error: "No road route found" }, { status: 404 });
    const route = j.routes[0];
    const body = {
      provider: "osrm",
      distance_m: route.distance,
      duration_s: route.duration,
      coordinates: geometry ? route.geometry.coordinates : undefined,
      steps: steps
        ? (route.legs?.[0]?.steps ?? []).map((s: OsrmStep) => ({
            type: s.maneuver.type,
            modifier: s.maneuver.modifier,
            exit: s.maneuver.exit,
            name: s.name || s.ref || "",
            location: s.maneuver.location,
          }))
        : undefined,
    };
    cache.set(key, { at: Date.now(), body });
    if (cache.size > 2000) cache.delete(cache.keys().next().value as string);
    return NextResponse.json(body, { headers: { "Cache-Control": "private, max-age=10" } });
  } catch {
    return NextResponse.json({ error: "routing provider unreachable" }, { status: 504 });
  }
}
