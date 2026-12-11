import { haversine } from "./geo";

/** m/s → km/h */
export const mpsToKmh = (mps: number) => mps * 3.6;

export interface RawFix {
  lat: number;
  lng: number;
  accuracy: number; // metres (68% radius)
  speed: number | null; // m/s from the GPS chip, null if not provided
  heading: number | null;
  altitude: number | null;
  timestamp: number; // ms epoch from the device
}

export type Confidence = "good" | "low" | "none";

export interface ProcessedFix extends RawFix {
  speedMps: number | null; // filtered; null = unavailable (never invented)
  speedSource: "gps" | "derived" | null;
  confidence: Confidence;
  countedForDistance: boolean;
  distanceM: number; // running odometer
  movingS: number; // running moving time
  maxSpeedMps: number; // running max (only from good-accuracy fixes)
}

export const SPEED_CFG = {
  GOOD_ACCURACY_M: 20,
  LOW_ACCURACY_M: 50, // worse than this: position shown, speed unavailable
  DISTANCE_ACCURACY_M: 30, // only fixes this good count toward the odometer
  MAX_SPEED_MPS: 83, // 300 km/h — anything above is a GPS glitch
  MAX_ACCEL_MPS2: 12, // ~1.2 g; larger jumps between fixes are spikes
  MOVING_MPS: 1.4, // 5 km/h — below this the rider counts as stopped
  STATIONARY_MPS: 0.3, // jitter floor
  SMOOTHING: 0.6, // EMA weight of the newest sample
};

/**
 * Turns raw Geolocation fixes into trustworthy speed + odometer values.
 * Pure and deterministic, so it is unit-tested in tests/speed.test.ts.
 */
export class SpeedTracker {
  distanceM: number;
  movingS: number;
  maxSpeedMps: number;
  private last: RawFix | null = null;
  private anchor: RawFix | null = null; // last fix that advanced the odometer
  private smoothed: number | null = null;
  private smoothedAt = 0;
  private rejects = 0;

  constructor(seed?: { distanceM?: number; movingS?: number; maxSpeedMps?: number }) {
    this.distanceM = seed?.distanceM ?? 0;
    this.movingS = seed?.movingS ?? 0;
    this.maxSpeedMps = seed?.maxSpeedMps ?? 0;
  }

  process(f: RawFix): ProcessedFix | null {
    const C = SPEED_CFG;
    if (!Number.isFinite(f.lat) || !Number.isFinite(f.lng)) return null;
    if (this.last && f.timestamp <= this.last.timestamp) return null; // duplicate / out of order

    const confidence: Confidence =
      f.accuracy <= C.GOOD_ACCURACY_M ? "good" : f.accuracy <= C.LOW_ACCURACY_M ? "low" : "none";
    const dt = this.last ? (f.timestamp - this.last.timestamp) / 1000 : 0;

    // 1. Candidate speed: prefer the chip's Doppler speed; otherwise derive from two good fixes.
    let raw: number | null = null;
    let source: ProcessedFix["speedSource"] = null;
    if (confidence !== "none") {
      if (f.speed !== null && Number.isFinite(f.speed) && f.speed >= 0) {
        raw = f.speed;
        source = "gps";
      } else if (
        this.last &&
        this.last.accuracy <= C.DISTANCE_ACCURACY_M &&
        f.accuracy <= C.DISTANCE_ACCURACY_M &&
        dt >= 1 &&
        dt <= 30
      ) {
        const d = haversine(this.last, f);
        const noise = (f.accuracy + this.last.accuracy) / 2;
        raw = d < noise ? 0 : d / dt;
        source = "derived";
      }
    }

    // 2. Spike filter + smoothing.
    let speed: number | null = null;
    if (raw !== null) {
      const prev = this.smoothed;
      const dts = prev !== null ? (f.timestamp - this.smoothedAt) / 1000 : 0;
      const spike =
        raw > C.MAX_SPEED_MPS ||
        (prev !== null && dts > 0 && dts < 10 && Math.abs(raw - prev) / dts > C.MAX_ACCEL_MPS2);
      // Three consecutive "spikes" that are physically possible mean the change is real.
      const accept = !spike || (raw <= C.MAX_SPEED_MPS && this.rejects >= 2);
      if (accept) {
        this.rejects = 0;
        let s = prev === null || dts > 10 || spike ? raw : prev + C.SMOOTHING * (raw - prev);
        if (s < C.STATIONARY_MPS) s = 0;
        this.smoothed = s;
        this.smoothedAt = f.timestamp;
        speed = s;
      } else {
        this.rejects++;
        source = null;
      }
    } else {
      source = null;
    }

    // 3. Odometer: only accurate fixes, ignore jitter smaller than the error radius, ignore teleports.
    let counted = false;
    if (f.accuracy <= C.DISTANCE_ACCURACY_M) {
      if (!this.anchor) {
        this.anchor = f;
      } else {
        const d = haversine(this.anchor, f);
        const dtA = (f.timestamp - this.anchor.timestamp) / 1000;
        const threshold = Math.max(5, Math.max(f.accuracy, this.anchor.accuracy) * 0.5);
        if (dtA > 0 && d >= threshold) {
          if (d / dtA <= C.MAX_SPEED_MPS) {
            this.distanceM += d;
            counted = true;
          }
          // A teleport resets the anchor after a long gap so we don't get stuck.
          if (counted || dtA > 60) this.anchor = f;
        }
      }
    }

    // 4. Moving time and max speed.
    if (speed !== null && speed >= C.MOVING_MPS && dt > 0) this.movingS += Math.min(dt, 30);
    if (speed !== null && confidence === "good" && speed > this.maxSpeedMps) this.maxSpeedMps = speed;

    this.last = f;
    return {
      ...f,
      speedMps: speed,
      speedSource: speed === null ? null : source,
      confidence,
      countedForDistance: counted,
      distanceM: this.distanceM,
      movingS: this.movingS,
      maxSpeedMps: this.maxSpeedMps,
    };
  }

  /** Average moving speed in m/s (distance ÷ time spent moving). */
  get avgSpeedMps(): number | null {
    return this.movingS >= 10 ? this.distanceM / this.movingS : null;
  }
}
