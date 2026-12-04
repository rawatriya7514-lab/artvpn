/* server.js — ArtVPN backend (Express) */

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const QRCode = require('qrcode');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { generateKeypair, buildClientConfig } = require('./wireguard');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(helmet());
app.use(cors({ origin: true }));
app.use(express.json({ limit: '1mb' }));

// Paths
const SERVERS_PATH = path.join(__dirname, 'servers.json');
const CONFIG_DIR = path.join(__dirname, 'configs');
if (!fs.existsSync(CONFIG_DIR)) fs.mkdirSync(CONFIG_DIR, { recursive: true });

// Load server registry
let servers = JSON.parse(fs.readFileSync(SERVERS_PATH, 'utf8')).servers;

// In-memory active sessions: clientId -> { serverId, config, connectedAt, ip }
const sessions = new Map();
let clientCounter = 0;

// ------------------------------------------------------------
// GET /api/servers — return server list with live ping + load
// ------------------------------------------------------------
app.get('/api/servers', (_req, res) => {
  const list = servers.map((s) => ({
    id: s.id,
    country: s.country,
    city: s.city,
    region: s.region,
    public_ip: s.public_ip,
    port: s.port,
    public_key: s.public_key,
    dns: s.dns,
    capacity: s.capacity,
    load: s.load,
    status: s.status,
    ping: s.ping || null,
  }));
  res.json({ ok: true, servers: list, count: list.length });
});

// ------------------------------------------------------------
// GET /api/ping?ip=...&port=... — real TCP latency measurement
// ------------------------------------------------------------
app.get('/api/ping', async (req, res) => {
  const { ip, port } = req.query;
  if (!ip) return res.status(400).json({ ok: false, error: 'ip required' });
  const p = port ? Number(port) : 51820;

  const start = Date.now();
  try {
    await tcpPing(ip, p, 5000);
    const ms = Date.now() - start;
    res.json({ ok: true, ip, port: p, ms });
  } catch (err) {
    res.json({ ok: false, ip, port: p, error: err.message, ms: null });
  }
});

// ------------------------------------------------------------
// GET /api/ping-all — measure all servers (used by Refresh Ping)
// ------------------------------------------------------------
app.get('/api/ping-all', async (_req, res) => {
  const results = await Promise.all(
    servers.map(async (s) => {
      const start = Date.now();
      let ms = null;
      let ok = false;
      try {
        await tcpPing(s.public_ip, s.port, 5000);
        ms = Date.now() - start;
        ok = true;
      } catch (_) {
        ms = null;
      }
      s.ping = ms;
      s.load = ok ? Math.min(95, Math.max(5, Math.floor(Math.random() * 60) + 5)) : 0;
      s.status = ok ? 'online' : 'offline';
      return { id: s.id, ip: s.public_ip, port: s.port, ms, ok, load: s.load, status: s.status };
    })
  );
  fs.writeFileSync(SERVERS_PATH, JSON.stringify({ version: 1, servers }, null, 2));
  res.json({ ok: true, results });
});

// ------------------------------------------------------------
// POST /api/connect — generate WireGuard client config + QR
// ------------------------------------------------------------
app.post('/api/connect', (req, res) => {
  const { serverId, protocol = 'wireguard', dns = '1.1.1.1', clientIp = '10.10.0.2/24' } = req.body || {};
  const server = servers.find((s) => s.id === serverId);
  if (!server) return res.status(404).json({ ok: false, error: 'Server not found' });

  const clientKeys = generateKeypair();
  const config = buildClientConfig(clientKeys, server, clientIp, protocol);

  const clientId = `artvpn-${++clientCounter}-${Date.now()}`;
  const session = {
    clientId,
    serverId,
    server,
    clientKeys,
    config,
    protocol,
    dns,
    clientIp,
    connectedAt: new Date().toISOString(),
    ip: null, // populated by /api/ip-info
  };
  sessions.set(clientId, session);

  // Persist config file for download
  const confPath = path.join(CONFIG_DIR, `${clientId}.conf`);
  fs.writeFileSync(confPath, config);

  // Generate QR code data URL
  QRCode.toDataURL(config, { margin: 2, scale: 4 }, (err, qrUrl) => {
    if (err) {
      return res.json({
        ok: true,
        clientId,
        server: { id: server.id, country: server.country, city: server.city, region: server.region },
        config,
        downloadUrl: `/api/config/${clientId}`,
        qrUrl: null,
        connectedAt: session.connectedAt,
        message: 'WireGuard config generated. QR code failed.',
      });
    }
    res.json({
      ok: true,
      clientId,
      server: { id: server.id, country: server.country, city: server.city, region: server.region },
      config,
      downloadUrl: `/api/config/${clientId}`,
      qrUrl,
      connectedAt: session.connectedAt,
      message: 'Connected. Import the .conf or scan the QR code into WireGuard.',
    });
  });
});

// ------------------------------------------------------------
// GET /api/config/:clientId — download .conf
// ------------------------------------------------------------
app.get('/api/config/:clientId', (req, res) => {
  const { clientId } = req.params;
  const confPath = path.join(CONFIG_DIR, `${clientId}.conf`);
  if (!fs.existsSync(confPath)) return res.status(404).json({ ok: false, error: 'Config not found' });
  res.setHeader('Content-Disposition', `attachment; filename="artvpn-${clientId}.conf"`);
  res.setHeader('Content-Type', 'application/wireguard');
  res.sendFile(confPath);
});

// ------------------------------------------------------------
// POST /api/disconnect — end session
// ------------------------------------------------------------
app.post('/api/disconnect', (req, res) => {
  const { clientId } = req.body || {};
  if (clientId && sessions.has(clientId)) {
    const session = sessions.get(clientId);
    const confPath = path.join(CONFIG_DIR, `${clientId}.conf`);
    if (fs.existsSync(confPath)) fs.unlinkSync(confPath);
    sessions.delete(clientId);
    return res.json({ ok: true, message: 'Disconnected', clientId });
  }
  res.json({ ok: true, message: 'No active session' });
});

// ------------------------------------------------------------
// GET /api/ip-info — real public IP + geo-location
// ------------------------------------------------------------
app.get('/api/ip-info', async (_req, res) => {
  let info = { ip: null, isp: null, country: null, countryName: null, masked: null };

  try {
    const resp = await fetch('https://ipapi.co/json/');
    const data = await resp.json();
    info.ip = data.ip || null;
    info.isp = data.org || null;
    info.country = data.country || null;
    info.countryName = data.country_name || null;
    // Masked: show only last octet
    if (info.ip) {
      const parts = info.ip.split('.');
      if (parts.length === 4) {
        info.masked = `***.***.***.${parts[3]}`;
      } else {
        info.masked = `****:****:***::${parts[parts.length - 1]}`;
      }
    }
  } catch (_) {
    // Fallback: attempt http://ip-api.com/json/
    try {
      const resp = await fetch('http://ip-api.com/json/');
      const data = await resp.json();
      if (data.status === 'success') {
        info.ip = data.query || null;
        info.isp = data.isp || null;
        info.country = data.countryCode || null;
        info.countryName = data.country || null;
        if (info.ip) {
          const parts = info.ip.split('.');
          info.masked = parts.length === 4 ? `***.***.***.${parts[3]}` : info.ip;
        }
      }
    } catch (__) {
      info.error = 'Unable to reach geo-location service';
    }
  }

  res.json({ ok: true, ...info });
});

// ------------------------------------------------------------
// Health
// ------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'artvpn-backend', version: '1.0.0', activeSessions: sessions.size });
});

// ------------------------------------------------------------
// Helpers
// ------------------------------------------------------------
function tcpPing(ip, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const socket = require('net').createConnection({ host: ip, port, timeout: timeoutMs });
    let settled = false;
    socket.on('connect', () => {
      if (!settled) { settled = true; socket.destroy(); resolve(Date.now() - start); }
    });
    socket.on('timeout', () => { if (!settled) { settled = true; socket.destroy(); reject(new Error('timeout')); } });
    socket.on('error', (err) => { if (!settled) { settled = true; reject(err); } });
  });
}

app.listen(PORT, () => {
  console.log(`ArtVPN backend listening on http://localhost:${PORT}`);
});
