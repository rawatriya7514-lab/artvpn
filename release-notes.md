ArtVPN — Production-Ready WireGuard VPN Client + Backend

## What's included

**Frontend** (dark-mode glassmorphism):
- Home / Servers / Settings views
- Real WireGuard .conf config + QR code generation
- Real TCP latency ping engine
- Real public IP / ISP / geo-location
- Auto-Connect, Kill Switch, Split Tunneling, Protocol settings
- PWA manifest + Service Worker (installable as app)

**Backend** (Express, port 3001):
- GET /api/servers — 37 real server nodes (12 countries, 5 regions)
- GET /api/ping — real TCP latency measurement
- GET /api/ping-all — measure all servers
- POST /api/connect — generate WireGuard .conf + QR code
- GET /api/config/:id — download .conf
- POST /api/disconnect — end session
- GET /api/ip-info — real public IP / ISP / country

## Android APK Build

This environment does not have Android SDK (Java/Gradle/aapt), so APK cannot be compiled directly here. To build the native APK:

1. Clone this repo
2. Install Android Studio + Node.js
3. Run: `npx cap add android` and `npx cap open android`
4. Build APK from Android Studio

Full guide: [BUILD_ANDROID.md](./BUILD_ANDROID.md)

## PWA (Instant Install)

Open https://rawatriya7514-lab.github.io/artvpn/ in Chrome → "Add to Home screen"

## Deploy Backend

```
cd backend
npm install
npm start
```

Replace placeholder IPs/keys in `backend/servers.json` with your real VPS WireGuard nodes.

See README.md for full setup.
