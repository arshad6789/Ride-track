export type TripStatus = "planned" | "active" | "ended";

export interface Trip {
  id: string;
  name: string;
  join_code: string;
  creator_id: string;
  start_label: string;
  start_lat: number;
  start_lng: number;
  dest_label: string;
  dest_lat: number;
  dest_lng: number;
  status: TripStatus;
  speed_limit_kmh: number;
  locked: boolean;
  max_riders: number;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  guide_id: string | null;
}

export interface Member {
  trip_id: string;
  user_id: string;
  rider_name: string;
  avatar: string | null;
  color: string;
  role: "creator" | "rider";
  sharing_status: "sharing" | "paused" | "stopped";
  joined_at: string;
  last_seen_at: string | null;
  start_lat?: number | null;
  start_lng?: number | null;
  route_coords?: [number, number][] | null; // this rider's own road to the destination
  route_distance_m?: number | null;
  route_duration_s?: number | null;
}

export interface LocationRow {
  id?: number;
  trip_id: string;
  user_id: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  speed_mps: number | null;
  speed_source: "gps" | "derived" | null;
  heading: number | null;
  altitude: number | null;
  distance_m: number;
  moving_s: number;
  max_speed_mps: number;
  recorded_at: string;
}

export interface TripRoute {
  trip_id: string;
  provider: string;
  distance_m: number;
  duration_s: number;
  coordinates: [number, number][];
}

export interface TripHistoryRow {
  trip_id: string;
  user_id: string;
  rider_name: string;
  distance_m: number;
  moving_s: number;
  duration_s: number | null;
  avg_speed_kmh: number | null;
  max_speed_kmh: number | null;
  fix_count: number;
  arrived_at: string | null;
  arrival_rank: number | null;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export type RiderStatus = "online" | "stale" | "offline" | "paused" | "stopped" | "waiting";
