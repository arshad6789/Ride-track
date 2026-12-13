# RideTrack for Android

A small Android app that opens the live RideTrack site (https://ridetrack-ebon.vercel.app) and adds
**background location**: riders keep sharing their position with the screen off or while using other apps.
A "RideTrack is sharing your location" notification stays visible while tracking.

It's built automatically by GitHub Actions (`.github/workflows/android.yml`) whenever this folder changes, and
published to the repo's Releases as `RideTrack.apk`:

https://github.com/arshad6789/ride-track/releases/latest/download/RideTrack.apk

### Install on a phone
1. Open the link above on the Android phone and download `RideTrack.apk`.
2. Open it. Android asks to allow installs from your browser: allow it once.
3. Open RideTrack, join or start a trip, and allow **location** and **notifications**.
4. For best results: Settings → Apps → RideTrack → Battery → **Unrestricted** (stops the phone from pausing it).

### Build locally
Node 24+, JDK 21 and the Android SDK:
```sh
npm install && npx cap add android && node patch-android.mjs && npx cap sync android
cd android && ./gradlew assembleDebug
```
The app loads the website, so web changes go live in the app without reinstalling.
