// Runs after `npx cap add android`: location + notification permissions, app icon, notification text.
import { readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from "node:fs";

const manifest = "android/app/src/main/AndroidManifest.xml";
let m = readFileSync(manifest, "utf8");
const perms = [
  "android.permission.ACCESS_COARSE_LOCATION",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_LOCATION",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.WAKE_LOCK",
];
const add = perms.filter((p) => !m.includes(p)).map((p) => `    <uses-permission android:name="${p}" />`).join("\n");
m = m.replace("</manifest>", `${add}\n    <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n</manifest>`);
writeFileSync(manifest, m);

const strings = "android/app/src/main/res/values/strings.xml";
let s = readFileSync(strings, "utf8");
if (!s.includes("capacitor_background_geolocation_notification_channel_name"))
  s = s.replace("</resources>", '    <string name="capacitor_background_geolocation_notification_channel_name">Location sharing</string>\n</resources>');
writeFileSync(strings, s);

for (const d of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
  const dir = `android/app/src/main/res/mipmap-${d}`;
  copyFileSync(`icons/ic_launcher-${d}.png`, `${dir}/ic_launcher.png`);
  copyFileSync(`icons/ic_launcher-${d}.png`, `${dir}/ic_launcher_round.png`);
  copyFileSync(`icons/ic_launcher_foreground-${d}.png`, `${dir}/ic_launcher_foreground.png`);
}
const bg = "android/app/src/main/res/values/ic_launcher_background.xml";
if (existsSync(bg)) writeFileSync(bg, '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n');
console.log("Android project patched");
