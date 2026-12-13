"use client";
/**
 * Bridge to the Android app (Capacitor shell that loads this site). In a normal browser
 * none of this is present and the web Geolocation API is used instead.
 */
type Loc = { latitude: number; longitude: number; accuracy: number; altitude: number | null; speed: number | null; bearing: number | null; time: number | null };
type Plugin = Record<string, (...a: unknown[]) => Promise<unknown>>;
type Cap = { isNativePlatform?: () => boolean; registerPlugin?: (name: string) => Plugin };

const cap = (): Cap | null => (typeof window !== "undefined" ? ((window as unknown as { Capacitor?: Cap }).Capacitor ?? null) : null);

export const isNativeApp = () => !!cap()?.isNativePlatform?.();

/** Background-capable location watcher (keeps running with the screen off; shows a notification). */
export async function watchNativeLocation(
  onFix: (pos: GeolocationPosition) => void,
  onError: (code: "denied" | "lost") => void,
): Promise<() => void> {
  const c = cap()!;
  const BG = c.registerPlugin!("BackgroundGeolocation");
  try {
    // Android 13+: the "sharing location" notification needs permission to show.
    await c.registerPlugin!("LocalNotifications").requestPermissions();
  } catch {}
  const id = (await BG.addWatcher(
    {
      backgroundTitle: "RideTrack is sharing your location",
      backgroundMessage: "Your group can see you on the map. Open RideTrack to stop.",
      requestPermissions: true,
      stale: false,
      distanceFilter: 5,
    },
    (loc: Loc | undefined, err: { code?: string } | undefined) => {
      if (err) return onError(err.code === "NOT_AUTHORIZED" ? "denied" : "lost");
      if (!loc) return;
      onFix({
        timestamp: loc.time ?? Date.now(),
        coords: {
          latitude: loc.latitude,
          longitude: loc.longitude,
          accuracy: loc.accuracy,
          altitude: loc.altitude,
          altitudeAccuracy: null,
          speed: loc.speed,
          heading: loc.bearing,
        },
      } as GeolocationPosition);
    },
  )) as string;
  return () => {
    BG.removeWatcher({ id }).catch(() => {});
  };
}

export const ANDROID_APK_URL = "https://github.com/arshad6789/ride-track/releases/latest/download/RideTrack.apk";
