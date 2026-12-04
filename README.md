# ArtVPN — Production-Ready WireGuard VPN Client + Backend

ArtVPN is a dark-mode, glassmorphism VPN web application with a real Node.js/Express backend. The frontend generates genuine WireGuard client configurations (`.conf`) + QR codes, performs real TCP latency measurements against live server endpoints, fetches the user's real public IP/geo-location, and exposes Kill Switch / Auto-Connect / Protocol settings.

## Project Structure

```
artvpn/
├── index.html                # Frontend app shell (Home / Servers / Settings)
├── css/style.css             # Dark-mode glassmorphism UI
├── js/app.js                 # Frontend logic (API integration, WireGuard modal, QR)
├── manifest.json             # PWA manifest (installable on Android/iOS)
├── sw.js                     # Service Worker (offline cache + install prompt)
├── icon-192.png              # PWA icon (192x192) — replace with your own brand icon
├── icon-512.png              # PWA icon (512x512) — replace with your own brand icon
├── backend/
│   ├── package.json          # Node.js dependencies
│   ├── server.js             # Express API server
│   ├── wireguard.js          # WireGuard keypair + .conf generator
│   └── servers.json          # VPN server node registry
└── README.md
```

## Prerequisites

- Node.js >= 18 (for built-in `fetch` and modern crypto)
- `npm`
- One or more Ubuntu VPS instances (AWS EC2, DigitalOcean Droplet, Linode, Vultr) to act as WireGuard server nodes
- The official WireGuard client app on your devices (Windows, macOS, Linux, iOS, Android)

## 1. Deploy WireGuard on each VPS (server node)

SSH into each Ubuntu VPS and run the setup script below. This installs WireGuard, generates a server keypair, configures NAT forwarding, and opens UDP 51820.

```bash
# Run as root on each VPS
sudo -i

apt update && apt install -y wireguard iptables

# Generate server keys
umask 077
wg genkey | tee /etc/wireguard/server_private.key | wg pubkey > /etc/wireguard/server_public.key
SERVER_PUBKEY=$(cat /etc/wireguard/server_public.key)

# Get the VPS public IP
PUBLIC_IP=$(curl -s https://ipapi.co/ip/)

# Create WireGuard interface config
cat > /etc/wireguard/wg0.conf <<EOF
[Interface]
Address = 10.10.0.1/24
SaveConfig = true
PrivateKey = $(cat /etc/wireguard/server_private.key)
ListenPort = 51820
PostUp = iptables -A FORWARD -i %i -j ACCEPT; iptables -t nat -A POSTROUTING -o eth0 -j MASQUERADE
PostDown = iptables -D FORWARD -i %i -j ACCEPT; iptables -t nat -D POSTROUTING -o eth0 -j MASQUERADE
EOF

# Enable IP forwarding
echo "net.ipv4.ip_forward=1" >> /etc/sysctl.conf
sysctl -p

# Start WireGuard
systemctl enable wg-quick@wg0
systemctl start wg-quick@wg0

# Open UDP 51820 (adjust for your cloud firewall / ufw)
ufw allow 51820/udp   # if using ufw
# Or add an inbound security rule for UDP 51820 in AWS/DigitalOcean/Linode/Vultr console

echo "Server public IP: $PUBLIC_IP"
echo "Server public key: $SERVER_PUBKEY"
```

**Important:** Copy the `public_ip` and `public_key` output for each VPS into `artvpn/backend/servers.json`, replacing the `PLACEHOLDER_*` values. Without real IPs/keys, the `.conf` files will not tunnel traffic.

## 2. Run the ArtVPN backend

```bash
cd artvpn/backend
npm install
npm start
```

The API will be available at `http://localhost:3001`.

Key endpoints:
- `GET /api/servers` — server node list
- `GET /api/ping?ip=...&port=...` — real TCP latency to a node
- `GET /api/ping-all` — measure all nodes
- `POST /api/connect` — generate WireGuard `.conf` + QR code
- `GET /api/config/:clientId` — download `.conf`
- `POST /api/disconnect` — end session
- `GET /api/ip-info` — real public IP + ISP + country

## 3. Serve the frontend

The frontend is static HTML/CSS/JS. Serve it with any static server:

```bash
cd artvpn
python3 -m http.server 8080
# or
npx serve .
# or any nginx/Apache static host
```

Open `http://localhost:8080` in your browser. The frontend will call the backend API at `http://localhost:3001`.

If frontend and backend are on different origins, CORS is already enabled on the backend (`cors({ origin: true })`).

## 4. Using ArtVPN

1. **Home screen** — click **Connect** to connect to your currently selected server, or click a server in the Server list to auto-select and connect.
2. Once connected, a **"Download WireGuard Config (.conf)"** button and a **"Show QR Code"** modal appear. Import the `.conf` into the official WireGuard client, or scan the QR code with the WireGuard mobile app to establish the real tunnel.
3. **Servers** — search, filter by region/country, mark favorites (saved to `localStorage`), and press **🔄 Refresh Ping** to measure real TCP latency to every node.
4. **⚡ Fastest Server** — sorts strictly by measured `ms` and highlights the top 3.
5. **Settings** — Auto-Connect, Kill Switch, Split Tunneling, and Protocol (WireGuard / OpenVPN / IKEv2) are persisted and passed into the generated config.
6. The **IP info** panel shows your real public IP, ISP, and country (masked by default, toggleable).

## 5. Security Notes

- The IPs in `servers.json` are documentation/example ranges (`203.0.113.0/24`, `198.51.100.0/24` — RFC 5737). **You must replace them with your real VPS public IPs and WireGuard public keys.**
- WireGuard private keys are generated per-session in memory and written to temporary `.conf` files under `backend/configs/`. Delete these files after use in production.
- Kill Switch and Split Tunneling are enforced by the WireGuard client / OS firewall, not by this web prototype. The backend stores the preference; the actual firewall rules must be applied on the client machine.

## 6. Install as a PWA (Android / iOS — no APK build needed)

ArtVPN is a **Progressive Web App**. You can "install" it on Android/iOS straight from the browser — it gets a home-screen icon, runs full-screen, and works offline for static assets.

**On Android (Chrome):**
1. Open `https://your-domain.com` (or `http://localhost:8080` locally).
2. Chrome will show an "Install artvpn" prompt / "Add to Home screen".
3. Tap it — the app icon appears on your home screen and opens in standalone mode.

**On iOS (Safari):**
1. Open the site in Safari.
2. Tap the Share button → "Add to Home Screen".
3. Tap Add — the icon appears on your home screen.

> Because ArtVPN is a web app, you do **not** need to build a native `.apk`. The PWA behaves like a real app and auto-updates when you redeploy.

## 7. Build a real native APK (optional)

If you need a true native `.apk` (e.g. for Google Play Store), wrap the PWA with **Capacitor** or **Cordova**:

```bash
# Capacitor example
npm init @capacitor/app
npx cap add android
npx cap open android   # build APK in Android Studio
```

Since this environment has no Android SDK / Java / Gradle, native APK compilation must be done on a machine with Android Studio installed.

## 8. GitHub release

```bash
cd /data/data/com.termux/files/home/artvpn
git init
git add .
git commit -m "ArtVPN initial release"
git remote add origin https://github.com/YOUR_USERNAME/artvpn.git
git branch -M main
git push -u origin main

# Create a GitHub Release via the GitHub web UI (Releases → Draft a new release)
# Tag it v1.0.0 and attach the built APK if you have one.
```

## License

MIT — for educational and self-hosted VPN use. Deploy responsibly and comply with your VPS provider's terms of service.

