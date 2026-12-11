# RideTrack — ride together, never lose each other

A live companion app for group motorcycle trips. Everyone joins a trip with a 6-character code and sees the whole group moving on one map. Tap the friend who knows the way and the app gives you **Google-Maps-style turn-by-turn navigation to them while they move**.

**Live app:** https://ridetrack-ebon.vercel.app · **Try the demo (no sign-up, simulated riders):** https://ridetrack-ebon.vercel.app/demo

| Follow a friend (live turn-by-turn) | Group view |
|---|---|
| ![Follow mode](docs/follow-mode.png) | ![Group view](docs/group-view.png) |

## Features

- **Trips:** create a trip with a start and destination (place search or drop a pin on the map), share a code or QR, and riders join in seconds without signing up.
- **Live map:** every rider's position, direction and speed in real time (Supabase Realtime). The planned route shows only the part still ahead of you.
- **Follow mode:** pick any rider, or the trip's 🧭 guide, and get live turn-by-turn directions to their *moving* position. This includes a next-turn card ("350 m · Turn right onto MC Road"), a blue route line that shrinks as you ride, a camera that turns with your heading, automatic re-routing, and voice prompts.
- **Real distances:** straight-line (Haversine) and actual road distance (OSRM) between riders.
- **Group view:** who's in front and how far behind each rider is along the route, with live / weak signal / offline status.
- **Speedometer:** GPS speed with noise and spike filtering. It shows "unavailable" rather than a made-up number. Also average and max speed, a speed graph and a gentle speed reminder.
- **Built for real roads:** an offline queue for patchy mobile data, last-seen positions when GPS drops, and the screen kept awake while riding.
- **Trip summary:** distance, duration, average and max speed, arrival order and each rider's route.

**Tech:** Next.js 14 · TypeScript · Tailwind CSS · Supabase (Postgres, Auth, Realtime, Row Level Security) · MapLibre GL · OSRM · Photon / Google Places · Vercel · PWA

---

## 1. Architecture

```
 Phone browser (PWA, Next.js client)                     Supabase
 ┌────────────────────────────────────┐   upsert fixes   ┌─────────────────────────────┐
 │ useGeoTracker                      │ ───────────────▶ │ Postgres + RLS              │
 │  watchPosition → SpeedTracker      │                  │  users, trips, trip_members │
 │  (filter, odometer, max/avg)       │                  │  rider_locations            │
 │  → offline queue (localStorage)    │                  │  trip_routes, trip_history  │
 │                                    │ ◀─────────────── │ Realtime (postgres_changes) │
 │ useTripData (live subscription)    │  INSERT events   │ RPCs: create/join/start/end │
 │ computeStandings (route progress)  │                  └─────────────────────────────┘
 │ RaceMap (MapLibre GL)              │
 └───────────────┬────────────────────┘
                 │ /api/route, /api/geocode (Next.js route handlers, server-side cache)
                 ▼
        OSRM (road routing)   ·   Nominatim (place search)   ·   map tiles (CARTO / MapTiler)
```

| Concern | Choice | Why |
|---|---|---|
| Frontend | Next.js 14 (App Router), TypeScript, Tailwind | Mobile-first, deploys to Vercel in one step, ships as an installable PWA |
| Backend | Supabase (Postgres, Auth, Realtime, RLS) | Realtime row streaming with row-level security built in |
| Auth | Supabase **anonymous sign-in** | Riders join with only a code. The session lives on the device, so reopening the app never creates a duplicate rider |
| Map | MapLibre GL + CARTO Dark Matter tiles | Open source with no per-load fees. Swap in MapTiler or Mapbox by changing one env var. If the tiles fail to load, the map falls back to a plain dark canvas and keeps showing the route and riders |
| Road distance | OSRM, through a server proxy with caching | Free and OpenStreetMap-based. GraphHopper or a self-hosted OSRM work the same way |
| Geocoding | Nominatim, through a server proxy that enforces 1 request/second | Free, and follows OpenStreetMap's usage policy |

### How the key calculations work

- **Speed** (`src/lib/speed.ts`): the app uses the GPS chip's own speed (`coords.speed`, in m/s, ×3.6 for km/h). When the chip doesn't report speed, it calculates it from two accurate fixes and labels it "from position change". It rejects readings above 300 km/h or with acceleration above about 1.2 g, then lightly smooths the result. If accuracy is worse than ±50 m, speed shows as **unavailable** and no number is displayed. Above ±20 m it shows a "low accuracy" chip. Max speed only counts readings with ±20 m accuracy or better.
- **Odometer**: only fixes with ±30 m accuracy or better count. Movements smaller than the error radius (GPS jitter while parked) are ignored, and so are impossible jumps. Average speed = distance ÷ time spent moving above 5 km/h.
- **Direct distance**: the Haversine formula (`src/lib/geo.ts`).
- **Road distance**: OSRM driving route between the two riders. Results are cached for 90 s on a ~150 m grid in the browser and for 5 min on the server, so the routing API is called about once per rider pair every 1–2 minutes, not once per GPS fix.
- **Ranking** (`src/lib/race.ts`): each rider is projected onto the planned route polyline, and riders are ranked by distance left *along the route*, not straight-line distance. A rider more than 150 m from the route (and more than 2× their GPS error) gets an **OTHER ROUTE** badge. Their distance left comes from a real OSRM route to the destination, marked "≈" until that result arrives. The gap between consecutive riders comes from their route progress, which is road distance along the planned route.
- **Online status**: LIVE if the last fix is ≤ 30 s old, STALE if ≤ 2 min, OFFLINE after that. PAUSED and NOT SHARING come from the rider's own toggle. A rider's speed is hidden once their fix is older than 15 s.

### Battery and network

- `watchPosition` uses `enableHighAccuracy`. Fixes are uploaded at most every 4 s while moving, or after 25 m of movement, and every 20 s while stopped.
- Uploads are batched, idempotent upserts (unique on `trip_id, user_id, recorded_at`). When offline, fixes are queued in localStorage (up to 5,000) and flushed when the connection returns. Late fixes still count in the summary, because results are recalculated when the summary opens.
- The Screen Wake Lock keeps the display on while tracking.

## 2. Background tracking: what browsers can and can't do

**A web app can't track reliably with the screen off.** iOS Safari stops `watchPosition` as soon as the page is in the background or the phone is locked. Android Chrome throttles it and then stops it after a short time. Installing the PWA doesn't change this, and no web API provides background location.

What this app does about it:
1. It keeps the screen awake (Wake Lock) while a trip is live. Riders should mount the phone with the app open, as with any navigation app.
2. When the app returns to the foreground, it detects the gap and shows how long tracking was paused. The rider's marker on everyone else's map turns STALE or OFFLINE during the gap, so no false position is shown.
3. Queued fixes upload as soon as the app is back.

**For true background tracking, wrap the app with Capacitor** (recommended next step):
- Add `@capacitor/core` and `@capacitor-community/background-geolocation` (or Transistorsoft `capacitor-background-geolocation` for production-grade battery handling).
- iOS: add `NSLocationAlwaysAndWhenInUseUsageDescription` and `NSLocationWhenInUseUsageDescription`, enable *Background Modes → Location updates*. Apple reviews apps that request "Always" location.
- Android: `ACCESS_FINE_LOCATION`, `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE_LOCATION`, plus a persistent foreground-service notification. Google Play requires a background-location declaration.
- Feed the native plugin's location callback into the same `SpeedTracker.process()` and upload queue used in `useGeoTracker`. The backend, RLS, map and leaderboard need no changes.

## 3. Setup

### Prerequisites
Node 20+, a free Supabase project, and optionally a Vercel account.

### Steps
1. **Install**
   ```bash
   npm install
   cp .env.example .env.local
   ```
2. **Create the database.** In Supabase → SQL Editor, paste and run `supabase/migrations/20261211000000_init.sql`. Or, with the Supabase CLI: `supabase link --project-ref <ref> && supabase db push`.
3. **Enable anonymous sign-ins.** Supabase → Authentication → Sign In / Providers → *Allow anonymous sign-ins* → on. Leave CAPTCHA on for production if you like.
4. **Check Realtime.** The migration adds `rider_locations`, `trip_members` and `trips` to the `supabase_realtime` publication. You can confirm this in Database → Publications.
5. **Fill in `.env.local`**
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`: from Project Settings → API. The anon key is safe in the browser because every table has RLS. **Never** put the `service_role` key in this app.
   - `NEXT_PUBLIC_MAP_STYLE_URL`: the CARTO default works for testing. For production, use MapTiler (`https://api.maptiler.com/maps/streets-v2-dark/style.json?key=…`) and restrict the key to your domain in the MapTiler dashboard.
   - `ROUTING_BASE_URL`: the public OSRM demo server is fine for testing but has no SLA. For production, self-host it: `docker run -p 5000:5000 osrm/osrm-backend` with an India extract, or use a hosted GraphHopper/OSRM.
   - `GEOCODER_CONTACT_EMAIL`: your email address, which Nominatim's usage policy requires.
6. **Run it**
   ```bash
   npm run dev        # http://localhost:3000
   ```
   Phones only allow GPS over **HTTPS**. To test on phones, deploy (below) or tunnel: `npx localtunnel --port 3000` or `cloudflared tunnel --url http://localhost:3000`.
7. **Deploy to Vercel**: import the repo, add the same env vars, deploy. Then share the HTTPS URL with your riders.

### Tests
```bash
npm test               # unit tests: Haversine, route projection, speed filter, odometer, standings
npm run typecheck
./scripts/test-db.sh   # applies the migration to a throwaway local Postgres and checks RLS/RPC rules
```
`test-db.sh` checks the following: no duplicate members on re-join, no fixes before the trip starts, no forging another rider's fix, riders can't change trip status, outsiders see nothing, locked trips refuse joins, and end-of-trip results and arrival order are correct.

## 4. Security model (RLS)

- `trips`, `trip_members`, `rider_locations`, `trip_routes` and `trip_history` are readable **only by members of that trip**. Realtime enforces the same rules.
- Trips are created and joined **only** through `create_trip` / `join_trip` (SECURITY DEFINER). These generate an unguessable code (32⁶ ≈ 1 billion combinations), refuse ended, locked or full trips, and make re-joining idempotent.
- A rider can insert fixes only for their own `user_id`, only while the trip is active (or for fixes recorded before it ended), and only while sharing. Fixes can't be updated or deleted.
- Only the creator can start or end the trip, lock joining, change the speed limit, or remove a rider. Column-level grants stop riders changing protected fields such as `status`.
- The routing and geocoding providers sit behind server routes, so their URLs and keys never reach the browser.

## 5. Multi-rider test checklist

Use real phones on mobile data, on an actual ride, with the HTTPS deployment.

**Setup**
- [ ] Rider 1 creates a trip (From: GPS button, To: search) and sees the road distance preview.
- [ ] Riders 2–5 join by scanning the QR code, by link, and by typing the code. Each picks a name and avatar.
- [ ] Re-opening the join link on the same phone does **not** create a second entry.
- [ ] A phone that denies location gets the "Location is blocked" banner with instructions.
- [ ] The creator locks joining, and a 6th phone gets "trip is locked".

**Live**
- [ ] The creator taps START. Within about 5 s every phone sees every rider's marker without refreshing.
- [ ] Markers glide smoothly, arrows point in the direction of travel, and names and speeds sit next to the bikes.
- [ ] The speedometer matches a bike's speedometer or a GPS app within a few km/h above 20 km/h. (Bike speedometers usually read 5–10% high.)
- [ ] Stopped at a signal, speed drops to 0 and distance stops increasing.
- [ ] In a tunnel or under heavy tree cover, you see "GPS signal lost" or "unavailable", **never a made-up number**.
- [ ] Tapping a rider shows direct distance, road distance, ETA (marked "est."), last update and GPS quality.
- [ ] The standings order matches who is actually ahead on the road.
- [ ] One rider takes a different road. They get the OTHER ROUTE badge and a sensible distance left.
- [ ] Above the group limit, the speed turns amber with a quiet text notice (no sound or flashing).
- [ ] Airplane mode on one phone for 2 minutes: others see that rider go STALE, then OFFLINE. With airplane mode off, the queued positions upload and the trail fills in.
- [ ] Locking one phone's screen for 1 minute: on unlock it shows "Tracking paused for 1m…".
- [ ] "Pause sharing": that rider shows PAUSED everywhere, and their uploads stop.
- [ ] Fit-all (⤢) frames everyone. Pinching or zooming stops auto-fit for 20 s. "Follow on map" tracks one rider.

**Finish**
- [ ] Each rider's arrival near the destination (within 250 m) is recorded.
- [ ] The creator taps END TRIP twice. Everyone sees FINISHED with a link to the summary.
- [ ] The summary shows total and per-rider distance, duration, average and max speed, arrival order, each rider's route on the map, and speed-vs-time graphs.
- [ ] Battery use over 1 hour with the screen on is acceptable. Note the % per phone.

## 6. Project layout

```
supabase/migrations/…_init.sql   schema, RLS, RPCs, realtime
supabase/tests/                  local Postgres RLS test (auth stub + scenario)
src/lib/geo.ts                   haversine, bearing, route projection
src/lib/speed.ts                 GPS speed/odometer filter (pure, unit-tested)
src/lib/race.ts                  standings, status, group speed (pure, unit-tested)
src/lib/routing.ts               cached road-distance + geocode client
src/hooks/useGeoTracker.ts       device GPS → filter → offline-safe upload queue
src/hooks/useTripData.ts         trip load + Supabase Realtime subscription
src/components/RaceMap.tsx       MapLibre map, animated rider markers, trails
src/components/SpeedHUD.tsx      racing speedometer
src/app/…                        home, create, join, live trip, summary, API proxies
```

## 7. Known limits and next steps
- Background tracking needs the Capacitor wrapper (section 2).
- The public OSRM and Nominatim servers are for testing only. Use your own or paid endpoints for real use.
- Riders' totals are calculated on their own phones. That's fine among friends, but a competitive event would need server-side calculation.
- Optional extras: Supabase Presence for instant online/offline status, voice alerts, and a "regroup at" point.
