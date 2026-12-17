# AM Client

Arabic RTL web client packaged for Android with Capacitor.

## Local development
Run from the repository root:

- npm install
- npm --workspace @am/client run dev
- npm --workspace @am/client run build

## Android wrapper
After installing the Android platform prerequisites:

- npm --workspace @am/client run cap:add:android
- npm --workspace @am/client run cap:sync

The Android project is generated from the Vite dist output. A signed APK is intentionally not produced by this scaffold.

## Current implementation boundary
The client currently opens an encrypted local vault, initializes the local operation journal, supports inventory movement and a balanced sample ledger posting, and imports/exports encrypted operation backups. Device QR creation is available, but camera scanning, WebRTC signaling, and peer connection are not wired into the UI yet. Sales, purchases, payroll, and full accounting workflows remain in development.
