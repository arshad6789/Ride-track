import { describe, expect, it } from "vitest";
import { haversine, prepareRoute, projectOnRoute } from "../src/lib/geo";
import { SpeedTracker, mpsToKmh, type RawFix } from "../src/lib/speed";
import { computeStandings, groupSpeed } from "../src/lib/race";
import type { LocationRow, Member } from "../src/lib/types";

const fix = (o: Partial<RawFix> & { timestamp: number }): RawFix => ({
  lat: 10,
  lng: 76,
  accuracy: 5,
  speed: null,
  heading: null,
  altitude: null,
  ...o,
});
// ~1 m of latitude in degrees
const M = 1 / 111_195;

describe("geo", () => {
  it("haversine matches a known distance (Kochi → Munnar ≈ 85 km straight line)", () => {
    const d = haversine({ lat: 9.9312, lng: 76.2673 }, { lat: 10.0889, lng: 77.0595 });
    expect(d / 1000).toBeGreaterThan(85);
    expect(d / 1000).toBeLessThan(89);
  });

  it("projects progress along a route and detects offset", () => {
    const r = prepareRoute([
      [76, 10],
      [76, 10.01],
      [76.01, 10.01],
    ]);
    const p = projectOnRoute(r, { lat: 10.005, lng: 76.0001 })!;
    expect(p.alongM).toBeGreaterThan(540);
    expect(p.alongM).toBeLessThan(575);
    expect(p.offsetM).toBeLessThan(15);
    const off = projectOnRoute(r, { lat: 10.005, lng: 76.005 })!;
    expect(off.offsetM).toBeGreaterThan(400);
  });
});

describe("speed", () => {
  it("converts m/s to km/h by ×3.6", () => {
    expect(mpsToKmh(25)).toBeCloseTo(90);
  });

  it("uses GPS speed, rejects a spike, never invents speed with poor accuracy", () => {
    const t = new SpeedTracker();
    t.process(fix({ timestamp: 0, speed: 20 }));
    const ok = t.process(fix({ timestamp: 1000, lat: 10 + 20 * M, speed: 21 }))!;
    expect(ok.speedSource).toBe("gps");
    expect(mpsToKmh(ok.speedMps!)).toBeGreaterThan(70);
    const spike = t.process(fix({ timestamp: 2000, lat: 10 + 41 * M, speed: 70 }))!; // +49 m/s in 1 s
    expect(spike.speedMps).toBeNull();
    const poor = t.process(fix({ timestamp: 3000, lat: 10 + 62 * M, speed: 21, accuracy: 120 }))!;
    expect(poor.confidence).toBe("none");
    expect(poor.speedMps).toBeNull();
    expect(t.maxSpeedMps).toBeLessThan(22);
  });

  it("does not accumulate distance from stationary jitter", () => {
    const t = new SpeedTracker();
    for (let i = 0; i < 60; i++) {
      t.process(fix({ timestamp: i * 1000, lat: 10 + ((i % 2) * 3) * M, accuracy: 10 }));
    }
    expect(t.distanceM).toBeLessThan(1);
  });

  it("accumulates real movement and moving time; derives speed when chip gives none", () => {
    const t = new SpeedTracker();
    let last;
    for (let i = 0; i <= 60; i++) last = t.process(fix({ timestamp: i * 1000, lat: 10 + i * 20 * M, accuracy: 6 }));
    expect(t.distanceM).toBeGreaterThan(1180);
    expect(t.distanceM).toBeLessThan(1220);
    expect(last!.speedSource).toBe("derived");
    expect(mpsToKmh(last!.speedMps!)).toBeCloseTo(72, 0);
    expect(t.movingS).toBeGreaterThan(55);
    expect(mpsToKmh(t.avgSpeedMps!)).toBeGreaterThan(65);
  });
});

describe("standings", () => {
  const route = prepareRoute([
    [76, 10],
    [76, 10.1],
  ]); // ~11.1 km north
  const member = (id: string): Member => ({
    trip_id: "t",
    user_id: id,
    rider_name: id,
    avatar: null,
    color: "#fff",
    role: "rider",
    sharing_status: "sharing",
    joined_at: "",
    last_seen_at: null,
  });
  const now = Date.parse("2026-12-11T10:00:00Z");
  const loc = (id: string, lat: number, lng: number, speed: number, ageS = 2): LocationRow => ({
    trip_id: "t",
    user_id: id,
    lat,
    lng,
    accuracy_m: 5,
    speed_mps: speed,
    speed_source: "gps",
    heading: 0,
    altitude: null,
    distance_m: 1000,
    moving_s: 100,
    max_speed_mps: speed,
    recorded_at: new Date(now - ageS * 1000).toISOString(),
  });

  it("ranks by route progress, not straight-line distance to destination", () => {
    const members = ["A", "B", "C"].map(member);
    const latest = {
      A: loc("A", 10.05, 76, 20),
      B: loc("B", 10.07, 76, 25),
      // C is far to the side, off-route
      C: loc("C", 10.08, 76.02, 15),
    };
    const v = computeStandings({ members, latest, route, dest: { lat: 10.1, lng: 76 }, meId: "A", now, roadRemaining: { C: 9000 } });
    expect(v.map((x) => x.userId)).toEqual(["B", "A", "C"]);
    expect(v[2].offRoute).toBe(true);
    expect(v[2].remainingSource).toBe("road");
    expect(v[1].gapToLeaderM!).toBeGreaterThan(2100);
    const g = groupSpeed(v);
    expect(g.fastest!.userId).toBe("B");
    expect(g.maxNowKmh).toBeCloseTo(90);
  });

  it("hides speed of stale riders and marks them offline", () => {
    const v = computeStandings({
      members: [member("A")],
      latest: { A: loc("A", 10.05, 76, 20, 300) },
      route,
      dest: { lat: 10.1, lng: 76 },
      meId: null,
      now,
    });
    expect(v[0].status).toBe("offline");
    expect(v[0].speedKmh).toBeNull();
  });
});

import { buildNav, navLive, instruction, fmtNavDist } from "../src/lib/nav";
describe("follow navigation", () => {
  // L-shaped road: north ~1.1 km then east ~1.1 km
  const raw = {
    coordinates: [[76, 10], [76, 10.01], [76.01, 10.01]] as [number, number][],
    steps: [
      { type: "depart", name: "MC Road", location: [76, 10] as [number, number] },
      { type: "turn", modifier: "right", name: "NH 66", location: [76, 10.01] as [number, number] },
      { type: "arrive", name: "", location: [76.01, 10.01] as [number, number] },
    ],
    duration_s: 180,
  };
  it("finds the next turn and the distance to it", () => {
    const nav = buildNav(raw, { lat: 10.01, lng: 76.01 });
    const l = navLive(nav, { lat: 10.007, lng: 76 });
    expect(l.next?.type).toBe("turn");
    expect(l.distToNextM!).toBeGreaterThan(300);
    expect(l.distToNextM!).toBeLessThan(370);
    expect(instruction(l.next!, "Rahul")).toBe("Turn right onto NH 66");
    expect(fmtNavDist(l.distToNextM!)).toBe("350 m");
    const after = navLive(nav, { lat: 10.01, lng: 76.005 });
    expect(after.next?.type).toBe("arrive");
    expect(instruction(after.next!, "Rahul")).toBe("Reach Rahul");
    expect(after.ahead.length).toBeGreaterThanOrEqual(2);
  });
});
