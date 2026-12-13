"use client";
import { useEffect, useState } from "react";
import { ANDROID_APK_URL, isNativeApp } from "@/lib/native";

/** On Android browsers, offer the app (it keeps tracking with the screen off). */
export default function AndroidAppBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => setShow(/Android/i.test(navigator.userAgent) && !isNativeApp()), []);
  if (!show) return null;
  return (
    <a href={ANDROID_APK_URL} className="hud-panel mt-4 px-4 py-3 flex items-center gap-3">
      <span className="text-2xl">📲</span>
      <span className="flex-1 text-[14px]">
        <b>Get the Android app</b>
        <span className="block text-white/60 text-[12px]">Keeps sharing your location with the screen off or while you use other apps.</span>
      </span>
      <span className="text-neon font-bold text-[14px]">Download</span>
    </a>
  );
}
