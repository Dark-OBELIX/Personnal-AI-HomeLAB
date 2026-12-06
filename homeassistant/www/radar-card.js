/*
 * radar-card — avions autour de la maison, en affichage radar ou sur une carte.
 *
 *   type: custom:radar-card
 *   entity: sensor.radar_liste      # par défaut
 *   center: zone.home               # par défaut : position « Maison » de Home Assistant
 *   api: https://serveurhome.<tailnet>.ts.net:8444/api/avions   # par défaut en HTTPS : même hôte, port 8444
 *
 * Réglages dans la carte (mémorisés par navigateur) : Radar ⇄ Carte, 📍 Ici ⇄ 🏠 Maison,
 * et rayon de 5 à 100 km.
 * « Ici » centre le radar sur la position de l'appareil qui affiche la page (géolocalisation du
 * navigateur, HTTPS obligatoire) et demande les avions au service radar (API HTTP). Sans position
 * (page en HTTP local, refus, erreur), retour automatique sur la maison (sensor.radar_liste).
 * Nord en haut dans les deux modes. Un clic sur un avion affiche sa fiche (avec départ → arrivée).
 * Trajectoire : trajet parcouru (4 dernières minutes, ligne qui s'estompe) et trajet prévu
 * dans 2 minutes (pointillés, d'après la vitesse et le cap).
 */

const KM_PER_DEG_LAT = 110.574;
const TILE = 256;
const EARTH_CIRC_KM = 40075.017;
const SWEEP_PERIOD_MS = 4000;
const TRAIL_MAX = 30;            // positions gardées par avion côté navigateur (~5 min à 10 s)
const PREDICT_S = 120;           // trajet prévu : position estimée dans 2 minutes
const MODE_KEY = "radar-card-mode";
const RADIUS_KEY = "radar-card-radius";
const RADIUS_MIN = 5;
const RADIUS_STEP = 5;
const WHERE_KEY = "radar-card-where";
const REMOTE_POLL_MS = 10000;

const THEMES = {
  radar: {
    bg: "#020b05", ring: "rgba(60, 255, 120, 0.28)", ringLabel: "rgba(90, 255, 140, 0.65)",
    cross: "rgba(60, 255, 120, 0.12)", plane: "#5cff8a", planeLow: "#ffd95c",
    label: "#b8ffcc", trail: "92, 255, 138", home: "#5cff8a", sweep: "60, 255, 120",
  },
  map: {
    bg: "#0b0f14", ring: "rgba(255, 190, 70, 0.55)", ringLabel: "rgba(255, 210, 120, 0.9)",
    cross: "rgba(255, 190, 70, 0.0)", plane: "#ffb43c", planeLow: "#ff6b5c",
    label: "#ffffff", trail: "255, 180, 60", home: "#4fc3f7", sweep: null,
  },
};

// Silhouette d'avion, nez vers le haut, dans un carré de 2 × 2 centré sur l'origine
const PLANE_PATH = new Path2D(
  "M0,-1 L0.12,-0.75 L0.12,-0.3 L0.9,0.15 L0.9,0.3 L0.12,0.08 L0.1,0.65 L0.35,0.85 L0.35,0.97 " +
  "L0,0.88 L-0.35,0.97 L-0.35,0.85 L-0.1,0.65 L-0.12,0.08 L-0.9,0.3 L-0.9,0.15 L-0.12,-0.3 L-0.12,-0.75 Z"
);

function readMode() {
  try { return localStorage.getItem(MODE_KEY) === "map" ? "map" : "radar"; } catch { return "radar"; }
}
function saveMode(mode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* stockage indisponible */ }
}
function readRadius() {
  try { return Number(localStorage.getItem(RADIUS_KEY)) || null; } catch { return null; }
}
function saveRadius(km) {
  try { localStorage.setItem(RADIUS_KEY, String(km)); } catch { /* stockage indisponible */ }
}
function readWhere() {
  try { return localStorage.getItem(WHERE_KEY) === "maison" ? "maison" : "ici"; } catch { return "ici"; }
}
function saveWhere(w) {
  try { localStorage.setItem(WHERE_KEY, w); } catch { /* stockage indisponible */ }
}
// Pas des cercles selon le rayon affiché
function ringStep(radius) {
  return radius <= 10 ? 2 : radius <= 30 ? 5 : radius <= 60 ? 10 : 20;
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Projection Web Mercator en « pixels monde » au niveau de zoom z
function mercator(lat, lon, z) {
  const scale = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale,
  };
}

function fmtAlt(p) {
  if (p.au_sol) return "au sol";
  if (p.altitude_m == null) return "?";
  const ft = p.altitude_m / 0.3048;
  return ft >= 6000 ? `FL${String(Math.round(ft / 100)).padStart(3, "0")}` : `${p.altitude_m} m`;
}

class RadarCard extends HTMLElement {
  constructor() {
    super();
    this._mode = readMode();
    this._userRadius = readRadius();
    this._planes = [];      // avions dans le rayon affiché
    this._allPlanes = [];   // tous les avions publiés (jusqu'au rayon maximal)
    this._trails = new Map();     // id → [{lat, lon}]
    this._tiles = new Map();      // url → Image
    this._selected = null;
    this._hit = [];               // zones cliquables : {id, x, y}
    this._raf = null;
    this._where = readWhere();    // « ici » (position de l'appareil) ou « maison »
    this._geo = null;             // dernière position de l'appareil {lat, lon, acc}
    this._geoMsg = "";            // pourquoi on n'utilise pas la position (affiché)
    this._remote = null;          // dernière réponse de l'API pour la position de l'appareil
    this._source = null;          // source affichée : « ici » ou « maison »
    this.attachShadow({ mode: "open" });
  }

  setConfig(config) {
    const defaultApi = location.protocol === "https:" ? `https://${location.hostname}:8444/api/avions` : null;
    this._config = { entity: "sensor.radar_liste", center: "zone.home", api: defaultApi, ...config };
    this._render();
    if (this.isConnected) this._startGeo();   // configuration reçue après l'ajout à la page
  }

  set hass(hass) {
    const st = hass.states[this._config.entity];
    const center = hass.states[this._config.center];
    if (center) {
      this._home = { lat: Number(center.attributes.latitude), lon: Number(center.attributes.longitude) };
    }
    if (st !== this._lastState) {
      this._lastState = st;
      this._homeOk = Boolean(st) && st.state !== "unavailable" && st.state !== "unknown";
      this._homeData = st ? st.attributes : null;
      this._refresh();
    }
  }

  // Choisit la source (position de l'appareil ou maison) et recharge la liste d'avions
  _refresh() {
    const ici = this._where === "ici" && this._geo && this._remote;
    const source = ici ? "ici" : "maison";
    if (source !== this._source) { this._trails.clear(); this._selected = null; this._source = source; }
    const data = ici ? this._remote : this._homeData;
    this._center = ici ? { lat: this._geo.lat, lon: this._geo.lon } : this._home;
    this._available = ici ? true : this._homeOk;
    this._allPlanes = data && Array.isArray(data.avions) ? data.avions : [];
    this._defaultRadius = Number(data && data.rayon_km) || 20;
    this._maxRadius = Number(data && data.rayon_max_km) || this._defaultRadius;
    this._updated = data && data.mise_a_jour ? new Date(data.mise_a_jour) : null;
    this._applyRadius();
  }

  // ── Position de l'appareil ──────────────────────────────────────────────

  _startGeo() {
    this._stopGeo();
    if (!this._config) return;                 // pas encore configurée : setConfig relancera
    if (this._where !== "ici") { this._geoMsg = ""; return; }
    if (!window.isSecureContext) { this._geoMsg = "page en HTTP local : position indisponible"; return; }
    if (!navigator.geolocation) { this._geoMsg = "géolocalisation non disponible"; return; }
    if (!this._config.api) { this._geoMsg = "API radar non configurée"; return; }
    this._geoMsg = "recherche de la position…";
    this._watch = navigator.geolocation.watchPosition(
      (pos) => {
        const first = !this._geo;
        this._geo = { lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy };
        if (first) this._fetchRemote();
      },
      (err) => {
        this._geo = null;
        this._geoMsg = err.code === 1 ? "position refusée par l'appareil" : "position introuvable";
        this._refresh();
      },
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 },
    );
    this._poll = setInterval(() => this._fetchRemote(), REMOTE_POLL_MS);
  }

  _stopGeo() {
    if (this._watch != null && navigator.geolocation) navigator.geolocation.clearWatch(this._watch);
    this._watch = null;
    if (this._poll) clearInterval(this._poll);
    this._poll = null;
  }

  async _fetchRemote() {
    if (this._where !== "ici" || !this._geo || !this._config.api) return;
    const url = `${this._config.api}?lat=${this._geo.lat.toFixed(4)}&lon=${this._geo.lon.toFixed(4)}`;
    try {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this._remote = await r.json();
      this._geoMsg = "";
    } catch (e) {
      this._remote = null;
      this._geoMsg = "service radar injoignable depuis cet appareil";
    }
    this._refresh();
  }

  _setWhere(w) {
    this._where = w;
    saveWhere(w);
    this.shadowRoot.querySelectorAll(".where button").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.where === w)));
    this._remote = null;
    this._geo = null;
    if (this.isConnected) this._startGeo();
    this._refresh();
  }

  getCardSize() { return 10; }
  getGridOptions() { return { columns: "full", rows: 8, min_rows: 6 }; }

  connectedCallback() {
    this._resize = new ResizeObserver(() => this._fitCanvas());
    if (this._wrap) this._resize.observe(this._wrap);
    const loop = () => { this._draw(); this._raf = requestAnimationFrame(loop); };
    this._raf = requestAnimationFrame(loop);
    this._startGeo();
  }

  disconnectedCallback() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
    if (this._resize) this._resize.disconnect();
    this._stopGeo();
  }

  // ── Structure ────────────────────────────────────────────────────────────

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        /* Typographie commune aux pages du homelab */
        :host { font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
        :host { display: block; }
        ha-card { overflow: hidden; height: 100%; background: #000; }
        .wrap { position: relative; width: 100%; height: var(--radar-height, calc(100vh - 140px));
                min-height: 360px; }
        canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; }
        .top { position: absolute; top: 12px; left: 12px; right: 12px; display: flex;
               justify-content: space-between; align-items: flex-start; pointer-events: none;
               font: 500 13px/1.4 var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); }
        .status { color: #cfe; background: rgba(0,0,0,.55); padding: 6px 10px; border-radius: 8px; }
        .status b { font-size: 16px; }
        .ctrls { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
        .status small.where { color: #9fd; }
        .toggle { pointer-events: auto; display: flex; background: rgba(0,0,0,.6); border-radius: 999px;
                  padding: 3px; border: 1px solid rgba(255,255,255,.18); }
        .toggle button { all: unset; cursor: pointer; padding: 6px 14px; border-radius: 999px;
                         color: #ddd; font-size: 13px; }
        .toggle button[aria-pressed="true"] { background: #2e7d32; color: #fff; }
        :host([data-mode="map"]) .toggle button[aria-pressed="true"] { background: #e08a00; }
        .info { position: absolute; left: 12px; bottom: 12px; max-width: min(320px, 70%);
                color: #fff; background: rgba(0,0,0,.72); border-radius: 10px; padding: 10px 12px;
                font: 13px/1.5 var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); display: none; }
        .info.show { display: block; }
        .info h3 { margin: 0 0 4px; font-size: 16px; font-weight: 600; letter-spacing: 0; text-transform: none; }
        .info a { color: #8cf; }
        .info .close { float: right; cursor: pointer; opacity: .7; }
        .range { position: absolute; right: 12px; bottom: 22px; display: flex; flex-direction: column;
                 gap: 2px; color: #ddd; background: rgba(0,0,0,.6); border-radius: 10px; padding: 8px 12px;
                 font: 12px var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); border: 1px solid rgba(255,255,255,.15); }
        .range input { width: min(220px, 40vw); accent-color: #2e7d32; cursor: pointer; }
        :host([data-mode="map"]) .range input { accent-color: #e08a00; }
        .range b { color: #fff; }
        .info .route { font-size: 14px; margin: 2px 0 6px; }
        .info .route small { display: block; opacity: .75; font-size: 11px; }
        .attrib { position: absolute; right: 6px; bottom: 4px; font: 10px var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif));
                  color: rgba(255,255,255,.6); display: none; }
        :host([data-mode="map"]) .attrib { display: block; }
        .attrib a { color: inherit; }
      </style>
      <ha-card>
        <div class="wrap">
          <canvas></canvas>
          <div class="top">
            <div class="status"></div>
            <div class="ctrls">
              <div class="toggle" role="group" aria-label="Affichage">
                <button data-mode="radar">Radar</button>
                <button data-mode="map">Carte</button>
              </div>
              <div class="toggle where" role="group" aria-label="Centre">
                <button data-where="ici" title="Position de cet appareil">📍 Ici</button>
                <button data-where="maison" title="Position de la maison">🏠 Maison</button>
              </div>
            </div>
          </div>
          <div class="info"></div>
          <label class="range">
            <span>Rayon <b class="km">20 km</b></span>
            <input type="range" min="5" max="100" step="5" value="20" aria-label="Rayon en kilomètres">
          </label>
          <div class="attrib">Fond © Esri, HERE, Garmin, © contributeurs OpenStreetMap
            · avions <a href="https://adsb.fi" target="_blank" rel="noopener">adsb.fi</a>
            · routes <a href="https://www.adsbdb.com" target="_blank" rel="noopener">adsbdb</a></div>
        </div>
      </ha-card>`;
    this._wrap = this.shadowRoot.querySelector(".wrap");
    this._canvas = this.shadowRoot.querySelector("canvas");
    this._status = this.shadowRoot.querySelector(".status");
    this._info = this.shadowRoot.querySelector(".info");
    this.shadowRoot.querySelectorAll(".toggle button[data-mode]").forEach((b) =>
      b.addEventListener("click", () => this._setMode(b.dataset.mode)));
    this.shadowRoot.querySelectorAll(".where button").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.where === this._where));
      b.addEventListener("click", () => this._setWhere(b.dataset.where));
    });
    this._canvas.addEventListener("click", (e) => this._onClick(e));
    this._range = this.shadowRoot.querySelector(".range input");
    this._rangeLabel = this.shadowRoot.querySelector(".range .km");
    this._range.addEventListener("input", () => {
      this._userRadius = Number(this._range.value);
      saveRadius(this._userRadius);
      this._applyRadius();
    });
    this._info.addEventListener("click", (e) => {
      if (e.target.classList.contains("close")) { this._selected = null; this._updateInfo(); }
    });
    if (this._resize) this._resize.observe(this._wrap);
    this._setMode(this._mode);
    this._fitCanvas();
  }

  _setMode(mode) {
    this._mode = mode;
    saveMode(mode);
    this.setAttribute("data-mode", mode);
    this.shadowRoot.querySelectorAll(".toggle button[data-mode]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  }

  _fitCanvas() {
    if (!this._canvas) return;
    const r = this._wrap.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this._w = r.width; this._h = r.height; this._dpr = dpr;
    this._canvas.width = Math.max(1, Math.round(r.width * dpr));
    this._canvas.height = Math.max(1, Math.round(r.height * dpr));
  }

  // ── Données ──────────────────────────────────────────────────────────────

  _applyRadius() {
    const max = this._maxRadius || 20;
    const wanted = this._userRadius || this._defaultRadius || 20;
    this._radius = Math.min(max, Math.max(RADIUS_MIN, wanted));
    this._planes = this._allPlanes.filter((p) => p.distance_km <= this._radius);
    if (this._range) {
      this._range.max = String(max);
      this._range.step = String(RADIUS_STEP);
      this._range.value = String(this._radius);
      this._rangeLabel.textContent = `${this._radius} km`;
    }
    this._updateTrails();
    this._updateInfo();
  }

  _updateTrails() {
    const seen = new Set();
    for (const p of this._planes) {
      seen.add(p.id);
      const t = this._trails.get(p.id) || [];
      const last = t[t.length - 1];
      if (!last || last.lat !== p.lat || last.lon !== p.lon) t.push({ lat: p.lat, lon: p.lon });
      if (t.length > TRAIL_MAX) t.shift();
      this._trails.set(p.id, t);
    }
    for (const id of this._trails.keys()) if (!seen.has(id)) this._trails.delete(id);
    if (this._selected && !seen.has(this._selected)) this._selected = null;
  }

  _updateInfo() {
    if (!this._status) return;
    const n = this._planes.length;
    const time = this._updated ? this._updated.toLocaleTimeString("fr-FR") : "—";
    const where = this._source === "ici"
      ? `📍 autour de cet appareil${this._geo && this._geo.acc ? ` (± ${Math.round(this._geo.acc)} m)` : ""}`
      : `🏠 autour de la maison${this._where === "ici" && this._geoMsg ? ` · ${esc(this._geoMsg)}` : ""}`;
    this._status.innerHTML = this._available
      ? `<b>${n}</b> avion${n > 1 ? "s" : ""} · rayon ${this._radius || 20} km<br><small>mis à jour à ${time}</small><br><small class="where">${where}</small>`
      : `Données indisponibles<br><small>service « radar » arrêté ?</small><br><small class="where">${where}</small>`;

    const p = this._planes.find((x) => x.id === this._selected);
    this._info.classList.toggle("show", Boolean(p));
    if (!p) return;
    const vario = p.vario_m_min == null ? "" :
      p.vario_m_min > 150 ? ` · ↗ ${p.vario_m_min} m/min` : p.vario_m_min < -150 ? ` · ↘ ${-p.vario_m_min} m/min` : " · en palier";
    const route = p.depart || p.arrivee
      ? `<div class="route">🛫 ${esc(p.depart || "?")} → 🛬 ${esc(p.arrivee || "?")}
           <small>${esc([p.depart_aeroport, p.arrivee_aeroport].filter(Boolean).join(" → "))}
           · route habituelle de ce numéro de vol, parfois inexacte</small></div>`
      : `<div class="route"><small>Départ et arrivée inconnus (vol privé ou indicatif absent de la base)</small></div>`;
    this._info.innerHTML = `
      <span class="close" title="Fermer">✕</span>
      <h3>${esc(p.indicatif)}</h3>
      ${route}
      ${esc([p.type, p.immat].filter(Boolean).join(" · ")) || "Type inconnu"}<br>
      Altitude : ${fmtAlt(p)}${p.altitude_m != null && !p.au_sol ? ` (${p.altitude_m.toLocaleString("fr-FR")} m)` : ""}${vario}<br>
      Vitesse : ${p.vitesse_kmh != null ? `${p.vitesse_kmh} km/h` : "?"} · cap ${p.cap != null ? `${Math.round(p.cap)}°` : "?"}<br>
      À ${p.distance_km.toLocaleString("fr-FR")} km, direction ${Math.round(p.relevement)}°${p.squawk ? ` · squawk ${esc(p.squawk)}` : ""}<br>
      <a href="https://globe.adsb.fi/?icao=${encodeURIComponent(p.id)}" target="_blank" rel="noopener">Suivre ce vol ↗</a>`;
  }

  _onClick(e) {
    const r = this._canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bestD = 22;
    for (const h of this._hit) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < bestD) { best = h.id; bestD = d; }
    }
    this._selected = best;
    this._updateInfo();
  }

  // ── Dessin ───────────────────────────────────────────────────────────────

  _view() {
    const radius = this._radius || 20;
    const size = Math.min(this._w, this._h);
    const pxPerKm = (size / 2 - 28) / radius;
    const lat0 = this._center.lat;
    // zoom fractionnaire tel que 1 km = pxPerKm pixels à la latitude de la maison
    const z = Math.log2((pxPerKm * EARTH_CIRC_KM * Math.cos((lat0 * Math.PI) / 180)) / TILE);
    const c = mercator(lat0, this._center.lon, z);
    return { radius, pxPerKm, z, cx: this._w / 2, cy: this._h / 2, origin: c };
  }

  _toScreen(v, lat, lon) {
    const p = mercator(lat, lon, v.z);
    return { x: v.cx + (p.x - v.origin.x), y: v.cy + (p.y - v.origin.y) };
  }

  _draw() {
    const ctx = this._canvas && this._canvas.getContext("2d");
    if (!ctx || !this._w || !this._center || Number.isNaN(this._center.lat)) return;
    const th = THEMES[this._mode];
    ctx.setTransform(this._dpr, 0, 0, this._dpr, 0, 0);
    ctx.fillStyle = th.bg;
    ctx.fillRect(0, 0, this._w, this._h);
    const v = this._view();

    if (this._mode === "map") this._drawTiles(ctx, v);
    this._drawRings(ctx, v, th);
    const sweep = this._mode === "radar" ? this._drawSweep(ctx, v, th) : null;
    this._drawPlanes(ctx, v, th, sweep);
    this._drawHome(ctx, v, th);
  }

  _drawTiles(ctx, v) {
    const tz = Math.max(0, Math.min(18, Math.ceil(v.z)));
    const f = 2 ** (v.z - tz);                     // échelle d'une tuile du niveau tz
    const size = TILE * f;
    const o = { x: v.origin.x / f, y: v.origin.y / f }; // centre en pixels du niveau tz
    const x0 = Math.floor((o.x - v.cx / f) / TILE), x1 = Math.floor((o.x + (this._w - v.cx) / f) / TILE);
    const y0 = Math.floor((o.y - v.cy / f) / TILE), y1 = Math.floor((o.y + (this._h - v.cy) / f) / TILE);
    const n = 2 ** tz;
    // Fond Esri « gris foncé » (sans clé) + couche des noms de lieux.
    // OpenStreetMap refuse les tuiles demandées depuis Home Assistant (pas d'en-tête Referer : 403).
    for (const layer of ["World_Dark_Gray_Base", "World_Dark_Gray_Reference"]) {
      for (let tx = x0; tx <= x1; tx++) {
        for (let ty = y0; ty <= y1; ty++) {
          if (ty < 0 || ty >= n) continue;
          const wx = ((tx % n) + n) % n;
          const url = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${layer}/MapServer/tile/${tz}/${ty}/${wx}`;
          let img = this._tiles.get(url);
          if (!img) {
            img = new Image();
            img.src = url;
            this._tiles.set(url, img);
            if (this._tiles.size > 400) this._tiles.delete(this._tiles.keys().next().value);
          }
          if (img.complete && img.naturalWidth) {
            ctx.drawImage(img, v.cx + (tx * TILE - o.x) * f, v.cy + (ty * TILE - o.y) * f, size + 0.5, size + 0.5);
          }
        }
      }
    }
  }

  _drawRings(ctx, v, th) {
    const step = ringStep(v.radius);
    ctx.lineWidth = 1;
    ctx.font = '11px Roboto, "Noto Sans", sans-serif';
    const rings = [];
    for (let km = step; km < v.radius - 1e-6; km += step) rings.push(km);
    rings.push(v.radius);   // le cercle du rayon choisi est toujours tracé (trait plein)
    for (const km of rings) {
      ctx.strokeStyle = th.ring;
      ctx.setLineDash(km === v.radius ? [] : [4, 4]);
      ctx.beginPath();
      ctx.arc(v.cx, v.cy, km * v.pxPerKm, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = th.ringLabel;
      ctx.fillText(`${km} km`, v.cx + 4, v.cy - km * v.pxPerKm - 4);
    }
    ctx.setLineDash([]);
    const R = v.radius * v.pxPerKm;
    if (this._mode === "radar") {
      ctx.strokeStyle = th.cross;
      ctx.beginPath();
      for (let a = 0; a < 360; a += 30) {
        const r = (a * Math.PI) / 180;
        ctx.moveTo(v.cx, v.cy);
        ctx.lineTo(v.cx + Math.sin(r) * R, v.cy - Math.cos(r) * R);
      }
      ctx.stroke();
      // graduations tous les 10°
      ctx.strokeStyle = th.ring;
      ctx.beginPath();
      for (let a = 0; a < 360; a += 10) {
        const r = (a * Math.PI) / 180, l = a % 30 === 0 ? 10 : 5;
        ctx.moveTo(v.cx + Math.sin(r) * R, v.cy - Math.cos(r) * R);
        ctx.lineTo(v.cx + Math.sin(r) * (R + l), v.cy - Math.cos(r) * (R + l));
      }
      ctx.stroke();
    }
    ctx.fillStyle = th.ringLabel;
    ctx.font = 'bold 14px Roboto, "Noto Sans", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const lab = R + 18;
    [["N", 0], ["E", 90], ["S", 180], ["O", 270]].forEach(([t, a]) => {
      const r = (a * Math.PI) / 180;
      ctx.fillText(t, v.cx + Math.sin(r) * lab, v.cy - Math.cos(r) * lab);
    });
    ctx.textAlign = "start";
    ctx.textBaseline = "alphabetic";
  }

  _drawSweep(ctx, v, th) {
    const angle = ((performance.now() % SWEEP_PERIOD_MS) / SWEEP_PERIOD_MS) * Math.PI * 2; // 0 = nord
    const R = v.radius * v.pxPerKm;
    const canvasAngle = angle - Math.PI / 2;
    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(canvasAngle, v.cx, v.cy);
      g.addColorStop(0, `rgba(${th.sweep}, 0.35)`);
      g.addColorStop(0.0001, `rgba(${th.sweep}, 0)`);
      g.addColorStop(0.88, `rgba(${th.sweep}, 0)`);
      g.addColorStop(1, `rgba(${th.sweep}, 0.32)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(v.cx, v.cy, R, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = `rgba(${th.sweep}, 0.9)`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(v.cx, v.cy);
    ctx.lineTo(v.cx + Math.sin(angle) * R, v.cy - Math.cos(angle) * R);
    ctx.stroke();
    ctx.lineWidth = 1;
    return angle;
  }

  _drawPlanes(ctx, v, th, sweep) {
    this._hit = [];
    const compact = this._planes.length > 25;   // beaucoup d'avions : indicatif seul
    for (const p of this._planes) {
      const pos = this._toScreen(v, p.lat, p.lon);
      // rémanence radar : l'écho est vif juste après le passage du balayage
      let alpha = 1;
      if (sweep != null) {
        const b = ((p.relevement || 0) * Math.PI) / 180;
        const since = (sweep - b + Math.PI * 2) % (Math.PI * 2);
        alpha = 0.45 + 0.55 * (1 - since / (Math.PI * 2));
      }
      const low = !p.au_sol && p.altitude_m != null && p.altitude_m < 3000;
      const color = low ? th.planeLow : th.plane;
      const selected = p.id === this._selected;

      this._drawTrajectory(ctx, v, th, p, pos, alpha, selected);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pos.x, pos.y);
      if (selected) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 16, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.rotate(((p.cap || 0) * Math.PI) / 180);
      ctx.scale(10, 10);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = this._mode === "radar" ? 1.2 : 0.4;
      ctx.fill(PLANE_PATH);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.shadowColor = "rgba(0, 0, 0, 0.95)";   // contour sombre : lisible sur la carte
      ctx.shadowBlur = 3;
      ctx.fillStyle = th.label;
      ctx.font = 'bold 12px Roboto, "Noto Sans", sans-serif';
      ctx.fillText(p.indicatif, pos.x + 14, pos.y - 3);
      if (!compact || selected) {
        ctx.font = '11px Roboto, "Noto Sans", sans-serif';
        ctx.fillStyle = color;
        ctx.fillText(`${fmtAlt(p)}${p.vitesse_kmh != null ? ` · ${p.vitesse_kmh} km/h` : ""}`, pos.x + 14, pos.y + 11);
      }
      ctx.restore();
      this._hit.push({ id: p.id, x: pos.x, y: pos.y });
    }
  }

  // Trajet parcouru (ligne qui s'estompe) et trajet prévu (pointillés, d'après vitesse et cap)
  _drawTrajectory(ctx, v, th, p, pos, alpha, selected) {
    // Historique du serveur (dispo dès l'ouverture), sinon celui vu par ce navigateur
    const server = Array.isArray(p.trace) ? p.trace.map(([lat, lon]) => ({ lat, lon })) : [];
    const local = (this._trails.get(p.id) || []).slice(0, -1);
    const past = server.length >= local.length ? server : local;
    const pts = past.map((q) => this._toScreen(v, q.lat, q.lon)).concat([pos]);
    const width = selected ? 3 : 1.6;
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 1; i < pts.length; i++) {
      const a = (0.1 + 0.6 * (i / (pts.length - 1))) * alpha;
      ctx.strokeStyle = `rgba(${th.trail}, ${selected ? Math.min(1, a + 0.3) : a})`;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
      ctx.lineTo(pts[i].x, pts[i].y);
      ctx.stroke();
    }
    if (p.cap != null && p.vitesse_kmh && !p.au_sol) {
      const km = (p.vitesse_kmh / 3600) * PREDICT_S;
      const r = (p.cap * Math.PI) / 180;
      const lat = p.lat + (km * Math.cos(r)) / KM_PER_DEG_LAT;
      const lon = p.lon + (km * Math.sin(r)) / (111.32 * Math.cos((p.lat * Math.PI) / 180));
      const end = this._toScreen(v, lat, lon);
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = `rgba(${th.trail}, ${(selected ? 0.85 : 0.45) * alpha})`;
      ctx.lineWidth = selected ? 2 : 1.2;
      ctx.beginPath();
      ctx.moveTo(pos.x, pos.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.setLineDash([]);
      // petite pointe au bout de la projection
      const ang = Math.atan2(end.y - pos.y, end.x - pos.x);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(end.x - 7 * Math.cos(ang - 0.4), end.y - 7 * Math.sin(ang - 0.4));
      ctx.lineTo(end.x - 7 * Math.cos(ang + 0.4), end.y - 7 * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  _drawHome(ctx, v, th) {
    ctx.fillStyle = th.home;
    ctx.strokeStyle = "rgba(0,0,0,.6)";
    ctx.beginPath();
    ctx.arc(v.cx, v.cy, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.font = '11px Roboto, "Noto Sans", sans-serif';
    ctx.fillText(this._source === "ici" ? "Vous" : "Maison", v.cx + 7, v.cy + 14);
  }
}

customElements.define("radar-card", RadarCard);
window.customCards = window.customCards || [];
window.customCards.push({
  type: "radar-card",
  name: "Radar",
  description: "Avions autour de la maison, affichage radar ou carte",
});
