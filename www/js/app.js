/* artvpn.js — Frontend logic backed by real Node.js/Express API */

const API_BASE = (() => {
  // If served on the same origin as the backend (port 3001), use relative path.
  // Otherwise default to the local backend. Override via localStorage 'artvpn_api_base'.
  const stored = localStorage.getItem('artvpn_api_base');
  if (stored) return stored;
  if (location.port === '3001') return '';
  return 'http://localhost:3001';
})();

class ArtVPN {
  constructor() {
    this.state = {
      connected: false,
      connecting: false,
      connectionTime: null,
      timerInterval: null,
      currentServer: null,
      servers: [],
      session: null, // { clientId, config, qrUrl, downloadUrl, server }
      filters: { search: '', type: 'all', region: 'all', country: 'all' },
      settings: { autoConnect: false, killSwitch: false, split: false, protocol: 'wireguard', dns: '1.1.1.1' },
      ipInfo: { ip: null, isp: null, country: null, countryName: null, masked: null, maskedShown: true },
    };
    this._favoriteIds = new Set();
    this.pingInterval = null;
    this.init();
  }

  /* ---------- Init ---------- */
  async init() {
    this.loadStoredState();
    this.bindEvents();
    this.renderSettings();
    this.updateStats();

    // Load real server list + IP info in parallel
    await Promise.all([this.fetchServers(), this.fetchIpInfo()]);
    this.renderServers();
    this.updateIpDisplay();

    this.handleAutoConnect();
    this.startPingHeartbeat();
  }

  loadStoredState() {
    try {
      const fav = JSON.parse(localStorage.getItem('artvpn_favorites') || '[]');
      this._favoriteIds = new Set(fav);
    } catch (e) { this._favoriteIds = new Set(); }

    try {
      const s = JSON.parse(localStorage.getItem('artvpn_settings') || '{}');
      this.state.settings = { ...this.state.settings, ...s };
    } catch (e) {}
  }

  saveFavorites() {
    try { localStorage.setItem('artvpn_favorites', JSON.stringify([...this._favoriteIds])); } catch (e) {}
  }

  saveSettings() {
    try { localStorage.setItem('artvpn_settings', JSON.stringify(this.state.settings)); } catch (e) {}
  }

  /* ---------- API: Servers ---------- */
  async fetchServers() {
    try {
      const res = await fetch(`${API_BASE}/api/servers`);
      const data = await res.json();
      if (data.ok && data.servers) {
        this.state.servers = data.servers.map(s => ({
          ...s,
          favorite: this._favoriteIds.has(s.id),
        }));
      }
    } catch (err) {
      console.warn('Failed to fetch servers from backend:', err);
      // Fallback to empty so UI doesn't break
      this.state.servers = [];
    }
  }

  async pingAllServers() {
    try {
      const res = await fetch(`${API_BASE}/api/ping-all`);
      const data = await res.json();
      if (data.ok && data.results) {
        const byId = new Map(data.results.map(r => [r.id, r]));
        this.state.servers = this.state.servers.map(s => {
          const r = byId.get(s.id);
          return { ...s, ping: r.ms, load: r.load, status: r.status };
        });
        if (this.state.currentServer) {
          const r = byId.get(this.state.currentServer.id);
          if (r) {
            this.state.currentServer.ping = r.ms;
            this.state.currentServer.load = r.load;
            document.getElementById('conn-ping').textContent = `${r.ms} ms`;
          }
        }
        this.renderServers();
        return data.results;
      }
    } catch (err) {
      console.warn('Ping-all failed:', err);
    }
    return [];
  }

  async measureSinglePing(ip, port) {
    try {
      const res = await fetch(`${API_BASE}/api/ping?ip=${encodeURIComponent(ip)}&port=${port}`);
      const data = await res.json();
      return data.ms;
    } catch (err) {
      return null;
    }
  }

  /* ---------- API: IP Info ---------- */
  async fetchIpInfo() {
    try {
      const res = await fetch(`${API_BASE}/api/ip-info`);
      const data = await res.json();
      if (data.ok) {
        this.state.ipInfo = {
          ip: data.ip || null,
          isp: data.isp || null,
          country: data.country || null,
          countryName: data.countryName || null,
          masked: data.masked || null,
          maskedShown: this.state.ipInfo.maskedShown !== false,
        };
      }
    } catch (err) {
      console.warn('IP info fetch failed:', err);
    }
    this.updateIpDisplay();
  }

  /* ---------- API: Connect / Disconnect ---------- */
  async connect(server) {
    if (!server) return;
    if (this.state.connecting) return;

    this.selectServer(server);
    this.state.connecting = true;
    this.state.connected = false;

    this.setConnectionUI('connecting', 'Connecting…', true);

    try {
      const res = await fetch(`${API_BASE}/api/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serverId: server.id,
          protocol: this.state.settings.protocol,
          dns: this.state.settings.dns,
          clientIp: '10.10.0.2/24',
        }),
      });
      const data = await res.json();

      if (data.ok) {
        this.state.session = {
          clientId: data.clientId,
          config: data.config,
          qrUrl: data.qrUrl,
          downloadUrl: data.downloadUrl,
          server: data.server,
        };
        this.state.connected = true;
        this.state.connectionTime = Date.now();

        this.setConnectionUI('connected', 'Connected', false);
        document.getElementById('conn-ip').textContent = this.getDisplayIp();
        document.getElementById('timer-display').style.display = 'block';
        document.getElementById('wg-actions').style.display = 'flex';
        this.startTimer();
        this.renderServers();
        this.updateStats();
      } else {
        this.setConnectionUI('disconnected', 'Disconnected', false);
        console.error('Connect failed:', data.error);
      }
    } catch (err) {
      console.error('Connect error:', err);
      this.setConnectionUI('disconnected', 'Disconnected', false);
    } finally {
      this.state.connecting = false;
    }
  }

  async disconnect() {
    if (this.state.session) {
      try {
        await fetch(`${API_BASE}/api/disconnect`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: this.state.session.clientId }),
        });
      } catch (err) {
        console.warn('Disconnect API call failed:', err);
      }
    }

    this.state.connected = false;
    this.state.connecting = false;
    this.state.connectionTime = null;
    this.state.session = null;
    if (this.state.timerInterval) clearInterval(this.state.timerInterval);

    this.setConnectionUI('disconnected', 'Disconnected', false);
    document.getElementById('conn-ip').textContent = this.getDisplayIp(true);
    document.getElementById('conn-ping').textContent = '— ms';
    document.getElementById('timer-display').style.display = 'none';
    document.getElementById('timer').textContent = '00:00:00';
    document.getElementById('wg-actions').style.display = 'none';
    this.hideQrModal();
    this.renderServers();
    this.updateStats();
  }

  /* ---------- UI helpers ---------- */
  setConnectionUI(mode, text, disabled) {
    const badge = document.getElementById('status-badge');
    const badgeText = document.getElementById('status-text');
    const toggle = document.getElementById('connect-toggle');
    const toggleLabel = toggle.querySelector('.toggle-label');

    badge.className = `status-badge ${mode}`;
    badgeText.textContent = text;
    toggle.className = `connect-toggle ${mode}`;
    toggle.disabled = disabled;
    toggleLabel.textContent = mode === 'connected' ? 'Disconnect' : mode === 'connecting' ? 'Connecting…' : 'Connect';
  }

  startTimer() {
    if (this.state.timerInterval) clearInterval(this.state.timerInterval);
    this.state.timerInterval = setInterval(() => {
      if (!this.state.connectionTime) return;
      const sec = Math.floor((Date.now() - this.state.connectionTime) / 1000);
      const h = Math.floor(sec / 3600).toString().padStart(2, '0');
      const m = Math.floor(sec % 3600 / 60).toString().padStart(2, '0');
      const s = (sec % 60).toString().padStart(2, '0');
      document.getElementById('timer').textContent = `${h}:${m}:${s}`;
    }, 1000);
  }

  selectServer(server) {
    this.state.currentServer = server;
    document.getElementById('conn-flag').textContent = server.flag;
    document.getElementById('conn-location').textContent = server.city;
    document.getElementById('conn-region').textContent = `${server.country} · ${server.region}`;
    document.getElementById('conn-ping').textContent = `${server.ping ?? '—'} ms`;
  }

  /* ---------- IP display ---------- */
  getDisplayIp(forceDisconnected = false) {
    if (forceDisconnected || !this.state.connected) return 'Unprotected / Exposed';
    const info = this.state.ipInfo;
    if (!info.ip) return '—';
    return info.maskedShown ? (info.masked || info.ip) : info.ip;
  }

  updateIpDisplay() {
    const ipEl = document.getElementById('conn-ip');
    const ispEl = document.getElementById('conn-isp');
    const statIp = document.getElementById('stat-ip');

    const info = this.state.ipInfo;
    if (this.state.connected && info.ip) {
      ipEl.textContent = this.getDisplayIp();
      ispEl.textContent = info.isp || '—';
      if (statIp) statIp.textContent = this.getDisplayIp();
    } else {
      ipEl.textContent = ipEl.textContent || 'Checking…';
      if (!info.ip) ipEl.textContent = 'Checking…';
      ispEl.textContent = info.isp || '—';
      if (statIp) statIp.textContent = info.ip ? this.getDisplayIp() : '—';
    }
  }

  /* ---------- Filtering ---------- */
  isFavorite(serverId) {
    return this._favoriteIds.has(serverId);
  }

  toggleFavorite(serverId) {
    if (this._favoriteIds.has(serverId)) this._favoriteIds.delete(serverId);
    else this._favoriteIds.add(serverId);
    this.saveFavorites();
    const s = this.state.servers.find(x => x.id === serverId);
    if (s) s.favorite = this._favoriteIds.has(serverId);
    this.renderServers();
    this.updateStats();
  }

  getFilteredServers() {
    let list = this.state.servers;
    const { search, type, region, country } = this.state.filters;
    if (search) {
      const q = search.toLowerCase();
      list = list.filter(s => s.country.toLowerCase().includes(q) || s.city.toLowerCase().includes(q));
    }
    if (region !== 'all') list = list.filter(s => s.region === region);
    if (country !== 'all') list = list.filter(s => s.country === country);
    if (type === 'fastest') list = [...list].sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999));
    if (type === 'favorites') list = list.filter(s => this._favoriteIds.has(s.id));
    return list.sort((a, b) => (Number(this.isFavorite(b.id)) - Number(this.isFavorite(a.id))) || ((a.ping ?? 9999) - (b.ping ?? 9999)));
  }

  pingClass(ms) {
    if (ms == null) return 'med';
    if (ms < 50) return 'low';
    if (ms <= 150) return 'med';
    return 'high';
  }

  loadClass(load) {
    if (load < 40) return 'low';
    if (load <= 75) return 'med';
    return 'high';
  }

  /* ---------- Render ---------- */
  renderServers() {
    const list = document.getElementById('server-list');
    const count = document.getElementById('server-count');
    const data = this.getFilteredServers();
    count.textContent = `${data.length} servers`;

    const isAll = this.state.filters.type === 'all';
    const top3 = isAll
      ? [...this.state.servers].sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999)).slice(0, 3).map(s => s.id)
      : [];

    list.innerHTML = data.map(s => {
      const favCls = this.isFavorite(s.id) ? 'active' : '';
      const pCls = this.pingClass(s.ping);
      const lCls = this.loadClass(s.load);
      const isSelected = this.state.currentServer && this.state.currentServer.id === s.id ? 'selected' : '';
      const fastestBadge = top3.includes(s.id) ? `<span class="server-fastest-badge">#${top3.indexOf(s.id) + 1} FASTEST</span>` : '';
      const loadPct = s.load == null ? 0 : s.load;
      return `
        <div class="server-item ${isSelected}" data-id="${s.id}">
          <div class="server-flag">${s.flag}</div>
          <div>
            <div class="server-location">${s.city}</div>
            <div class="server-country">${s.country} · ${s.region}</div>
          </div>
          <div class="server-load-wrap">
            <div class="server-load">${loadPct}%</div>
            <div class="load-bar"><div class="load-bar-fill ${lCls}" style="width:${loadPct}%"></div></div>
          </div>
          <div class="server-ping ${pCls}">${s.ping == null ? '—' : s.ping} ms</div>
          ${fastestBadge}
          <div class="server-fav ${favCls}" data-id="${s.id}">★</div>
        </div>`;
    }).join('');

    list.querySelectorAll('.server-item').forEach(item => {
      item.addEventListener('click', () => {
        const id = item.dataset.id;
        const server = this.state.servers.find(s => s.id === id);
        if (server) {
          this.selectServer(server);
          this.renderServers();
          this.connect(server);
        }
      });
      item.querySelector('.server-fav').addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleFavorite(item.dataset.id);
      });
    });
  }

  renderSettings() {
    document.getElementById('toggle-autoconnect').checked = this.state.settings.autoConnect;
    document.getElementById('toggle-killswitch').checked = this.state.settings.killSwitch;
    document.getElementById('toggle-split').checked = this.state.settings.split;
    document.querySelectorAll('.protocol-card input').forEach(radio => {
      radio.checked = radio.value === this.state.settings.protocol;
    });
    this.updateProtocolCardStyles();
  }

  updateProtocolCardStyles() {
    document.querySelectorAll('.protocol-card').forEach(card => {
      const input = card.querySelector('input');
      if (input.checked) {
        card.classList.add('active');
        card.style.borderColor = 'var(--accent)';
        card.style.background = 'rgba(99,102,241,0.10)';
        card.style.color = 'var(--accent)';
      } else {
        card.classList.remove('active');
        card.style.borderColor = '';
        card.style.background = '';
        card.style.color = '';
      }
    });
  }

  updateStats() {
    document.getElementById('stat-total').textContent = this.state.servers.length;
    document.getElementById('stat-fav').textContent = this._favoriteIds.size;
    document.getElementById('stat-proto').textContent = this.state.settings.protocol.charAt(0).toUpperCase() + this.state.settings.protocol.slice(1);
  }

  /* ---------- Events ---------- */
  bindEvents() {
    // Navigation
    document.querySelectorAll('.nav-link').forEach(link => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        document.querySelectorAll('.nav-link').forEach(l => l.classList.remove('active'));
        link.classList.add('active');
        document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
        document.getElementById(`view-${link.dataset.view}`).classList.add('active');
        if (link.dataset.view === 'servers') this.renderServers();
      });
    });

    // Mobile menu
    document.getElementById('mobile-menu-btn').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('open');
    });

    // Connect / disconnect
    document.getElementById('connect-toggle').addEventListener('click', () => {
      if (this.state.connected) this.disconnect();
      else {
        const server = this.state.currentServer || this.state.servers[0];
        if (server) this.connect(server);
      }
    });

    // Fastest server -> connect
    document.getElementById('fastest-btn').addEventListener('click', async () => {
      await this.pingAllServers();
      const fastest = [...this.state.servers].sort((a, b) => (a.ping ?? 9999) - (b.ping ?? 9999))[0];
      if (fastest) {
        this.selectServer(fastest);
        this.renderServers();
        this.connect(fastest);
      }
    });

    // Refresh ping (real backend measurement)
    document.getElementById('refresh-servers').addEventListener('click', () => this.pingAllServers());

    // Search
    document.getElementById('server-search').addEventListener('input', (e) => {
      this.state.filters.search = e.target.value;
      this.renderServers();
    });

    // Filter chips
    document.querySelectorAll('.filter-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        this.state.filters.type = chip.dataset.filter;
        this.renderServers();
      });
    });

    // Region pills
    document.querySelectorAll('.region-pill').forEach(pill => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('.region-pill').forEach(p => p.classList.remove('active'));
        pill.classList.add('active');
        this.state.filters.region = pill.dataset.region;
        this.renderServers();
      });
    });

    // Country dropdown
    const cbtn = document.getElementById('country-filter-btn');
    const cdd = document.getElementById('country-dropdown');
    cbtn.addEventListener('click', () => {
      this.renderCountryDropdown();
      cdd.classList.toggle('show');
    });
    document.addEventListener('click', (e) => {
      if (!cdd.contains(e.target) && !cbtn.contains(e.target)) cdd.classList.remove('show');
    });

    // Settings toggles
    const save = () => { this.saveSettings(); this.updateStats(); };
    document.getElementById('toggle-autoconnect').addEventListener('change', (e) => { this.state.settings.autoConnect = e.target.checked; save(); });
    document.getElementById('toggle-killswitch').addEventListener('change', (e) => { this.state.settings.killSwitch = e.target.checked; save(); });
    document.getElementById('toggle-split').addEventListener('change', (e) => { this.state.settings.split = e.target.checked; save(); });
    document.querySelectorAll('.protocol-card input').forEach(radio => {
      radio.addEventListener('change', (e) => {
        this.state.settings.protocol = e.target.value;
        this.saveSettings();
        this.updateProtocolCardStyles();
        save();
      });
    });

    // WireGuard actions
    document.getElementById('btn-download-conf').addEventListener('click', () => {
      if (this.state.session && this.state.session.downloadUrl) {
        window.location.href = `${API_BASE}${this.state.session.downloadUrl}`;
      }
    });
    document.getElementById('btn-show-qr').addEventListener('click', () => this.showQrModal());

    // IP toggle
    document.getElementById('ip-toggle-btn').addEventListener('click', () => {
      this.state.ipInfo.maskedShown = !this.state.ipInfo.maskedShown;
      this.updateIpDisplay();
    });

    // QR modal close
    document.getElementById('qr-modal-close').addEventListener('click', () => this.hideQrModal());
    document.getElementById('qr-modal').addEventListener('click', (e) => {
      if (e.target === document.getElementById('qr-modal')) this.hideQrModal();
    });
    document.getElementById('btn-copy-conf').addEventListener('click', () => {
      if (this.state.session && this.state.session.config) {
        navigator.clipboard.writeText(this.state.session.config).then(() => {
          const btn = document.getElementById('btn-copy-conf');
          const old = btn.textContent;
          btn.textContent = 'Copied!';
          setTimeout(() => btn.textContent = old, 1500);
        });
      }
    });
    document.getElementById('btn-download-qr').addEventListener('click', () => {
      if (this.state.session && this.state.session.downloadUrl) {
        window.location.href = `${API_BASE}${this.state.session.downloadUrl}`;
      }
    });
  }

  renderCountryDropdown() {
    const countries = [...new Map(this.state.servers.map(s => [s.country, { name: s.country, flag: s.flag }])).values()];
    const el = document.getElementById('country-dropdown');
    el.innerHTML = '<label style="padding-bottom:8px;border-bottom:1px solid var(--border);margin-bottom:8px;font-size:11px;text-transform:uppercase;letter-spacing:0.5px;color:var(--text-muted)">Filter by country</label>' +
      countries.map(c =>
        `<label><input type="checkbox" value="${c.name}" class="country-chk" ${this.state.filters.country === c.name ? 'checked' : ''} /> ${c.flag} ${c.name}</label>`
      ).join('');
    el.querySelectorAll('.country-chk').forEach(inp =>
      inp.addEventListener('change', (e) => {
        this.state.filters.country = e.target.checked ? e.target.value : 'all';
        this.renderServers();
      })
    );
  }

  /* ---------- QR modal ---------- */
  showQrModal() {
    if (!this.state.session || !this.state.session.qrUrl) return;
    const container = document.getElementById('qr-container');
    container.innerHTML = `<img src="${this.state.session.qrUrl}" alt="WireGuard QR Code" />`;
    document.getElementById('qr-modal').style.display = 'flex';
  }

  hideQrModal() {
    document.getElementById('qr-modal').style.display = 'none';
    document.getElementById('qr-container').innerHTML = '';
  }

  /* ---------- Auto-connect + heartbeat ---------- */
  handleAutoConnect() {
    if (this.state.settings.autoConnect && !this.state.connected && this.state.servers.length > 0) {
      const server = this.state.currentServer || this.state.servers[0];
      this.connect(server);
    }
  }

  startPingHeartbeat() {
    if (this.pingInterval) clearInterval(this.pingInterval);
    // Re-measure all pings every 30s so the list stays fresh
    this.pingInterval = setInterval(() => this.pingAllServers(), 30000);
  }
}

new ArtVPN();
