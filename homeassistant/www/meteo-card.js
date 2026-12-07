/*
 * meteo-card — météo très locale : pluie dans l'heure (5 min), AROME par 15 min, heures, 10 jours,
 * vigilance et radar de pluie animé. Données : service « meteo » du homelab.
 *
 *   type: custom:meteo-card
 *   center: zone.home      # position « Maison »
 *   api: …/api/meteo       # par défaut : https://<hôte>:8446/api/meteo en HTTPS, http://<hôte>:8097/api/meteo en HTTP
 *
 * 📍 Ici : position de l'appareil (navigateur, HTTPS seulement) ; 🏠 Maison sinon ou au choix.
 *
 * Radar : 2 heures observées (RainViewer, toutes les 10 min) puis 2 heures projetées. La projection
 * prolonge le déplacement de la pluie mesuré entre les images radar d'il y a 30 min et la dernière
 * (recherche du décalage qui fait le mieux coïncider les deux images), comme le font les applis
 * de « nowcasting ». Plus on s'éloigne dans le temps, plus l'image s'estompe (incertitude).
 */

const WHERE_KEY = "meteo-card-where";
const REFRESH_MS = 5 * 60 * 1000;
const TILE = 256;
const FUTURE_STEPS = 12;          // 12 × 10 min = 2 h de projection
const MOTION_FRAMES_BACK = 3;     // vitesse mesurée sur 3 images (30 min)

const WMO = {
  0: ["☀️", "Ciel dégagé"], 1: ["🌤️", "Peu nuageux"], 2: ["⛅", "Partiellement nuageux"], 3: ["☁️", "Couvert"],
  45: ["🌫️", "Brouillard"], 48: ["🌫️", "Brouillard givrant"],
  51: ["🌦️", "Bruine faible"], 53: ["🌦️", "Bruine"], 55: ["🌧️", "Bruine forte"],
  56: ["🌧️", "Bruine verglaçante"], 57: ["🌧️", "Bruine verglaçante"],
  61: ["🌦️", "Pluie faible"], 63: ["🌧️", "Pluie"], 65: ["🌧️", "Forte pluie"],
  66: ["🌧️", "Pluie verglaçante"], 67: ["🌧️", "Pluie verglaçante"],
  71: ["🌨️", "Neige faible"], 73: ["🌨️", "Neige"], 75: ["❄️", "Forte neige"], 77: ["🌨️", "Grains de neige"],
  80: ["🌦️", "Averses faibles"], 81: ["🌧️", "Averses"], 82: ["⛈️", "Fortes averses"],
  85: ["🌨️", "Averses de neige"], 86: ["🌨️", "Fortes averses de neige"],
  95: ["⛈️", "Orage"], 96: ["⛈️", "Orage avec grêle"], 99: ["⛈️", "Orage avec forte grêle"],
};
function wmo(code, day = 1) {
  const [icon, label] = WMO[code] || ["❔", "—"];
  if (!day && (code === 0 || code === 1)) return [code === 0 ? "🌙" : "☁️", code === 0 ? "Nuit claire" : label];
  return [icon, label];
}
const RAIN_COLORS = { 1: "rgba(150,150,150,.25)", 2: "#90caf9", 3: "#1e88e5", 4: "#0d47a1" };
const VIGI_COLORS = { jaune: "#fdd835", orange: "#fb8c00", rouge: "#e53935" };

function readWhere() { try { return localStorage.getItem(WHERE_KEY) === "maison" ? "maison" : "ici"; } catch { return "ici"; } }
function saveWhere(w) { try { localStorage.setItem(WHERE_KEY, w); } catch { /* stockage indisponible */ } }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const hhmm = (d) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const local = (s) => new Date(s);   // heures « locales » d'Open-Meteo (fuseau Europe/Paris)
function round(v, n = 0) {
  if (v == null) return "—";
  const s = Number(v).toFixed(n);
  return (Number(s) === 0 ? (0).toFixed(n) : s).replace(".", ",");   // jamais « -0 »
}
function windDir(deg) {
  if (deg == null) return "";
  return ["N", "NE", "E", "SE", "S", "SO", "O", "NO"][Math.round(deg / 45) % 8];
}
function mercator(lat, lon, z) {
  const s = Math.sin((lat * Math.PI) / 180), scale = TILE * 2 ** z;
  return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
}

class MeteoCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._where = readWhere();
    this._geo = null;
    this._geoMsg = "";
    this._data = null;
    this._tiles = new Map();
    this._frame = 0;
    this._playing = false;       // radar figé sur « maintenant » ; ▶ pour l'animer
    this._touched = 0;           // dernier déplacement manuel du curseur (ms)
    this._motion = null;          // {vx, vy} en pixels zoom 7 par minute, ou null
    this._motionInfo = "";
  }

  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8446/api/meteo` : `http://${host}:8097/api/meteo`;
    this._config = { center: "zone.home", api: def, ...config };
    this._render();
    if (this.isConnected) this._startGeo();
  }

  set hass(hass) {
    const z = hass.states[this._config.center];
    const home = z ? { lat: Number(z.attributes.latitude), lon: Number(z.attributes.longitude) } : null;
    const first = !this._home && home;
    this._home = home;
    if (first) this._load();
  }

  getCardSize() { return 20; }

  connectedCallback() {
    this._startGeo();
    this._timer = setInterval(() => this._load(), REFRESH_MS);
    this._vis = () => { if (document.visibilityState === "visible") this._load(); };
    document.addEventListener("visibilitychange", this._vis);
    this._anim = setInterval(() => this._step(), 700);
  }

  disconnectedCallback() {
    if (this._watch != null) navigator.geolocation?.clearWatch(this._watch);
    this._watch = null;
    clearInterval(this._timer);
    clearInterval(this._anim);
    document.removeEventListener("visibilitychange", this._vis);
  }

  // ── Position ─────────────────────────────────────────────────────────────

  _startGeo() {
    if (this._watch != null) navigator.geolocation?.clearWatch(this._watch);
    this._watch = null;
    if (!this._config) return;
    if (this._where !== "ici") { this._geoMsg = ""; return; }
    if (!window.isSecureContext) { this._geoMsg = "position disponible seulement en HTTPS"; return; }
    if (!navigator.geolocation) { this._geoMsg = "géolocalisation non disponible"; return; }
    this._geoMsg = "recherche de la position…";
    this._watch = navigator.geolocation.watchPosition(
      (p) => {
        const prev = this._geo;
        this._geo = { lat: p.coords.latitude, lon: p.coords.longitude };
        // recharger si première position ou déplacement de plus de ~2 km
        if (!prev || Math.abs(prev.lat - this._geo.lat) + Math.abs(prev.lon - this._geo.lon) > 0.02) this._load();
      },
      (e) => { this._geo = null; this._geoMsg = e.code === 1 ? "position refusée" : "position introuvable"; this._load(); },
      { enableHighAccuracy: false, maximumAge: 120000, timeout: 20000 },
    );
  }

  _setWhere(w) {
    this._where = w;
    saveWhere(w);
    this._geo = null;
    this._startGeo();
    this._load();
  }

  _position() {
    if (this._where === "ici" && this._geo) return { ...this._geo, source: "ici" };
    return this._home ? { ...this._home, source: "maison" } : null;
  }

  async _load() {
    const pos = this._position();
    if (!pos || !this._config.api) return;
    try {
      const r = await fetch(`${this._config.api}?lat=${pos.lat.toFixed(3)}&lon=${pos.lon.toFixed(3)}`, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this._data = await r.json();
      this._data._source = pos.source;
      this._data._pos = pos;
      this._error = "";
    } catch (e) {
      this._error = `Service météo injoignable (${e.message})`;
    }
    this._update();
  }

  // ── Rendu ────────────────────────────────────────────────────────────────

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        /* Typographie commune aux pages du homelab */
        :host { font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
        :host { display: block; }
        .page { max-width: 920px; margin: 0 auto; padding: 8px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
        .page > * { min-width: 0; }
        ha-card { padding: 16px; }
        h2 { margin: 0 0 10px; font-size: 16px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--primary-text-color); }
        .now { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
        .now .icon { font-size: 64px; line-height: 1; }
        .now .temp { font-size: 56px; font-weight: 300; line-height: 1; }
        .now .desc { font-size: 18px; }
        .now .meta { color: var(--secondary-text-color); font-size: 14px; line-height: 1.6; }
        .top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
        .place { font-size: 20px; font-weight: 600; }
        .sub { color: var(--secondary-text-color); font-size: 12px; }
        .toggle { display: flex; border-radius: 999px; padding: 3px; background: var(--secondary-background-color, #eee); }
        .toggle button { all: unset; cursor: pointer; padding: 5px 12px; border-radius: 999px; font-size: 13px; }
        .toggle button[aria-pressed="true"] { background: var(--primary-color, #03a9f4); color: #fff; }
        .vigi { border-radius: 12px; padding: 10px 14px; font-weight: 600; color: #222; }
        .rainsum { font-size: 18px; font-weight: 600; margin-bottom: 10px; }
        .rainbar { display: flex; gap: 3px; height: 34px; }
        .rainbar div { flex: 1; border-radius: 4px; }
        .rainbar div.wide { flex: 2; }
        .rainlab { display: flex; justify-content: space-between; color: var(--secondary-text-color); font-size: 12px; margin-top: 4px; }
        canvas.chart { width: 100%; height: 170px; display: block; }
        .hours { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 6px; scrollbar-width: thin; }
        .hour { min-width: 58px; text-align: center; padding: 8px 4px; border-radius: 10px; background: var(--secondary-background-color, #f3f3f3); font-size: 13px; }
        .hour .e { font-size: 24px; margin: 4px 0; }
        .hour .p { color: #1e88e5; font-size: 11px; min-height: 14px; }
        .day { display: grid; grid-template-columns: 74px 34px 40px 1fr 40px 92px; align-items: center; gap: 8px; padding: 7px 0; border-top: 1px solid var(--divider-color, #e0e0e0); font-size: 14px; }
        .day:first-of-type { border-top: 0; }
        .day .e { font-size: 22px; }
        .day .min { text-align: right; color: var(--secondary-text-color); }
        .range { position: relative; height: 6px; border-radius: 3px; background: var(--divider-color, #e0e0e0); }
        .range i { position: absolute; top: 0; bottom: 0; border-radius: 3px; background: linear-gradient(90deg, #4fc3f7, #ffb74d); }
        .day .r { color: #1e88e5; font-size: 12px; text-align: right; }
        .radarbox { position: relative; }
        canvas.radar { width: 100%; height: 360px; display: block; border-radius: 10px; background: #111; }
        .rctrl { display: flex; align-items: center; gap: 10px; margin-top: 8px; font-size: 13px; }
        .rctrl button { all: unset; cursor: pointer; padding: 4px 12px; border-radius: 8px; background: var(--secondary-background-color, #eee); }
        .rctrl input { flex: 1; }
        .rtime { min-width: 150px; text-align: right; font-variant-numeric: tabular-nums; }
        .rtime.fut { color: #ffb300; font-weight: 600; }
        .motion { margin-top: 4px; }
        .legend { display: flex; gap: 6px; align-items: center; font-size: 11px; color: var(--secondary-text-color); margin-top: 6px; flex-wrap: wrap; }
        .legend b { display: inline-block; width: 16px; height: 8px; border-radius: 2px; }
        .attrib { font-size: 10px; color: var(--secondary-text-color); margin-top: 4px; }
        .err { color: var(--error-color, #db4437); }
        @media (max-width: 560px) {
          .day { grid-template-columns: 58px 28px 34px 1fr 34px 64px; font-size: 13px; }
          .now .temp { font-size: 46px; } .now .icon { font-size: 52px; }
          canvas.radar { height: 300px; }
        }
      </style>
      <div class="page">
        <ha-card class="c-now"></ha-card>
        <div class="vigi" hidden></div>
        <ha-card><h2>Pluie dans l'heure</h2><div class="c-rain">Chargement…</div></ha-card>
        <ha-card><h2>Précipitations · 12 h par quart d'heure</h2><canvas class="chart"></canvas>
          <div class="legend"><b style="background:#1e88e5"></b> pluie (mm / 15 min) <b style="background:#ff7043;height:2px"></b> température</div></ha-card>
        <ha-card><h2>Heure par heure</h2><div class="hours"></div></ha-card>
        <ha-card><h2>10 jours</h2><div class="days"></div></ha-card>
        <ha-card><h2>Radar de pluie · −2 h → +2 h</h2>
          <div class="radarbox"><canvas class="radar"></canvas></div>
          <div class="rctrl"><button class="play" title="Animer">▶</button><input type="range" min="0" max="24" value="12"><span class="rtime">—</span><button class="nowbtn" title="Revenir à maintenant">Maintenant</button></div>
          <div class="motion sub"></div>
          <div class="legend">faible <b style="background:#a8d8ff"></b><b style="background:#5aa9f5"></b><b style="background:#2f6bdc"></b><b style="background:#f2c43a"></b><b style="background:#e0533a"></b> forte</div>
          <div class="attrib">Radar © RainViewer (projection calculée par cette page) · fond © Esri · prévisions Météo-France (AROME, pluie dans l'heure, vigilance) via Open-Meteo et meteofrance-api</div>
        </ha-card>
      </div>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    this._el = { now: $(".c-now"), vigi: $(".vigi"), rain: $(".c-rain"), chart: $("canvas.chart"),
      hours: $(".hours"), days: $(".days"), radar: $("canvas.radar"), play: $(".play"),
      slider: $(".rctrl input"), rtime: $(".rtime"), motion: $(".motion") };
    this._el.play.onclick = () => { this._playing = !this._playing; this._touched = Date.now();
      this._el.play.textContent = this._playing ? "⏸" : "▶"; };
    this._el.slider.oninput = () => { this._playing = false; this._touched = Date.now(); this._el.play.textContent = "▶";
      this._frame = Number(this._el.slider.value); this._drawRadar(); };
    this.shadowRoot.querySelector(".nowbtn").onclick = () => { this._playing = false; this._touched = 0;
      this._el.play.textContent = "▶"; this._frame = this._nowIndex(); this._el.slider.value = String(this._frame); this._drawRadar(); };
    this._ro = new ResizeObserver(() => { this._drawChart(); this._drawRadar(); });
    this._ro.observe(this._el.chart);
    this._ro.observe(this._el.radar);
    this._update();
  }

  _update() {
    if (!this._el) return;
    const d = this._data;
    const whereBtns = `<div class="toggle"><button data-w="ici" aria-pressed="${this._where === "ici"}">📍 Ici</button>
      <button data-w="maison" aria-pressed="${this._where === "maison"}">🏠 Maison</button></div>`;
    if (!d) {
      this._el.now.innerHTML = `<div class="top"><div class="place">Météo</div>${whereBtns}</div>
        <div class="${this._error ? "err" : "sub"}">${esc(this._error || "Chargement…")}</div>`;
      this._bindWhere();
      return;
    }
    const a = d.actuel || {};
    const [icon, label] = wmo(a.code, a.jour);
    // la position est déjà indiquée par les boutons Ici / Maison : ligne seulement si « Ici » n'a pas abouti
    const src = this._where === "ici" && d._source !== "ici" && this._geoMsg
      ? `<div class="sub">🏠 Maison · ${esc(this._geoMsg)}</div>` : "";
    this._el.now.innerHTML = `
      <div class="top"><div><div class="place">${esc(d.lieu || "Ma position")}</div>${src}</div>${whereBtns}</div>
      <div class="now"><div class="icon">${icon}</div><div class="temp">${round(a.temperature)}°</div>
        <div><div class="desc">${esc(label)}</div>
        <div class="meta">Ressenti ${round(a.ressenti)}° · Humidité ${round(a.humidite)} %<br>
        Vent ${round(a.vent)} km/h ${windDir(a.direction)} · rafales ${round(a.rafales)} km/h · nuages ${round(a.nuages)} %</div></div></div>
      ${this._error ? `<div class="err">${esc(this._error)} — dernières données affichées</div>` : ""}
      <div class="sub">Mis à jour à ${hhmm(new Date(d.genere))}</div>`;
    this._bindWhere();

    const v = d.vigilance;
    if (v && VIGI_COLORS[v.couleur]) {
      this._el.vigi.hidden = false;
      this._el.vigi.style.background = VIGI_COLORS[v.couleur];
      this._el.vigi.textContent = `⚠️ Vigilance ${v.couleur} (dép. ${v.departement}) : ` +
        (v.phenomenes.map((p) => `${p.phenomene} (${p.couleur})`).join(", ") || "voir Météo-France");
    } else this._el.vigi.hidden = true;

    const r = d.pluie_heure;
    if (r && r.pas && r.pas.length) {
      const bars = r.pas.map((s, i) => `<div class="${i >= 6 ? "wide" : ""}" title="${hhmm(new Date(s.t))} : ${esc(s.desc)}"
        style="background:${RAIN_COLORS[s.niveau] || RAIN_COLORS[1]}"></div>`).join("");
      const t0 = new Date(r.pas[0].t);
      const lab = [0, 15, 30, 45, 60].map((m) => (m ? `+${m} min` : hhmm(t0)));
      this._el.rain.innerHTML = `<div class="rainsum">${esc(r.resume)}</div><div class="rainbar">${bars}</div>
        <div class="rainlab">${lab.map((x) => `<span>${x}</span>`).join("")}</div>
        <div class="legend"><b style="background:${RAIN_COLORS[2]}"></b> faible <b style="background:${RAIN_COLORS[3]}"></b> modérée
        <b style="background:${RAIN_COLORS[4]}"></b> forte · Météo-France, mise à jour ${hhmm(new Date(r.mise_a_jour))}</div>`;
    } else {
      this._el.rain.innerHTML = `<div class="sub">${esc((r && r.resume) || "Pluie dans l'heure indisponible pour cette position.")}</div>`;
    }

    this._el.hours.innerHTML = (d.horaire || []).filter((h) => local(h.t) >= new Date(Date.now() - 3600e3)).slice(0, 36).map((h) => {
      const [e] = wmo(h.code, h.jour);
      return `<div class="hour"><div>${local(h.t).getHours()} h</div><div class="e">${e}</div><div><b>${round(h.temp)}°</b></div>
        <div class="p">${h.pluie_mm > 0 ? `${round(h.pluie_mm, 1)} mm` : ""}</div></div>`;
    }).join("");

    const days = d.jours || [];
    const lo = Math.min(...days.map((x) => x.min ?? 99)), hi = Math.max(...days.map((x) => x.max ?? -99));
    this._el.days.innerHTML = days.map((x, i) => {
      const [e, lbl] = wmo(x.code, 1);
      const name = i === 0 ? "Auj." : local(x.t).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });
      const left = ((x.min - lo) / (hi - lo || 1)) * 100, width = ((x.max - x.min) / (hi - lo || 1)) * 100;
      const rain = x.pluie_mm > 0.1 ? `${round(x.pluie_mm, 1)} mm` : "";
      const proba = x.proba != null && x.proba >= 20 ? ` · ${x.proba} %` : "";
      return `<div class="day" title="${esc(lbl)}"><span>${name}</span><span class="e">${e}</span><span class="min">${round(x.min)}°</span>
        <div class="range"><i style="left:${left}%;width:${Math.max(width, 3)}%"></i></div><span><b>${round(x.max)}°</b></span>
        <span class="r">${rain}${proba}</span></div>`;
    }).join("");

    const past = (d.radar && d.radar.images) || [];
    const key = (past[past.length - 1]?.chemin || "") + d._pos.lat.toFixed(2) + d._pos.lon.toFixed(2);
    if (key !== this._radarKey) {         // nouvelles images radar ou nouvelle position
      this._radarKey = key;
      // retour sur « maintenant », sauf si le curseur a été déplacé à la main il y a moins de 3 min
      if (!this._playing && Date.now() - this._touched > 180000) this._frame = Math.max(0, past.length - 1);
      this._estimateMotion(past, d._pos);
    }
    this._syncSlider();
    this._drawChart();
    this._drawRadar();
  }

  _bindWhere() {
    this._el.now.querySelectorAll(".toggle button").forEach((b) => (b.onclick = () => this._setWhere(b.dataset.w)));
  }

  // Barres de pluie par 15 min + courbe de température
  _drawChart() {
    const c = this._el?.chart, d = this._data;
    if (!c || !d || !d.quart_heure) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
    if (!w) return;
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const q = d.quart_heure, n = q.length, padL = 28, padB = 18, padT = 8, cw = w - padL - 8, ch = h - padB - padT;
    const maxR = Math.max(1, ...q.map((x) => x.pluie_mm || 0));
    const temps = q.map((x) => x.temp).filter((x) => x != null);
    const tMin = Math.min(...temps) - 1, tMax = Math.max(...temps) + 1;
    const css = getComputedStyle(this);
    const txt = css.getPropertyValue("--secondary-text-color").trim() || "#888";
    ctx.font = '11px Roboto, "Noto Sans", sans-serif';
    ctx.fillStyle = txt;
    ctx.strokeStyle = "rgba(128,128,128,.2)";
    [0, 0.5, 1].forEach((f) => {
      const y = padT + ch - f * ch;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + cw, y); ctx.stroke();
      ctx.fillText(`${round(maxR * f, 1)}`, 0, y + 4);
    });
    const bw = cw / n;
    q.forEach((x, i) => {
      const v = x.pluie_mm || 0;
      if (v > 0) {
        const bh = (v / maxR) * ch;
        ctx.fillStyle = v >= 2 ? "#0d47a1" : v >= 0.5 ? "#1e88e5" : "#90caf9";
        ctx.fillRect(padL + i * bw + 1, padT + ch - bh, Math.max(1, bw - 2), bh);
      }
      const t = local(x.t);
      if (t.getMinutes() === 0 && t.getHours() % 2 === 0) {
        ctx.fillStyle = txt;
        ctx.fillText(`${t.getHours()}h`, padL + i * bw, h - 4);
      }
    });
    ctx.strokeStyle = "#ff7043";
    ctx.lineWidth = 2;
    ctx.beginPath();
    q.forEach((x, i) => {
      if (x.temp == null) return;
      const y = padT + ch - ((x.temp - tMin) / (tMax - tMin)) * ch;
      const px = padL + i * bw + bw / 2;
      i ? ctx.lineTo(px, y) : ctx.moveTo(px, y);
    });
    ctx.stroke();
    ctx.fillStyle = "#ff7043";
    ctx.fillText(`${round(temps[0])}° → ${round(temps[temps.length - 1])}°`, w - 80, padT + 10);
    if (maxR <= 1 && !q.some((x) => x.pluie_mm > 0)) {
      ctx.fillStyle = txt;
      ctx.fillText("Pas de pluie prévue sur 12 h", padL + 8, padT + ch / 2);
    }
  }

  // Frise complète : images observées puis images projetées (si le déplacement est connu)
  _timeline() {
    const past = this._data?.radar?.images || [];
    if (!past.length) return [];
    const last = past[past.length - 1];
    const t0 = new Date(last.t).getTime();
    const future = this._motion
      ? Array.from({ length: FUTURE_STEPS }, (_, i) => ({ t: new Date(t0 + (i + 1) * 600e3).toISOString(),
          chemin: last.chemin, futur: true, min: (i + 1) * 10 }))
      : [];
    return past.map((p, i) => ({ ...p, maintenant: i === past.length - 1 })).concat(future);
  }

  _nowIndex() {
    const i = this._timeline().findIndex((f) => f.maintenant);
    return i < 0 ? 0 : i;
  }

  _syncSlider() {
    const n = this._timeline().length;
    this._el.slider.max = String(Math.max(0, n - 1));
    if (this._frame > n - 1) this._frame = Math.max(0, n - 1);
    this._el.slider.value = String(this._frame);
  }

  _step() {
    const n = this._timeline().length;
    if (!this._playing || n < 2) return;
    this._frame = (this._frame + 1) % n;
    this._el.slider.value = String(this._frame);
    this._drawRadar();
  }

  // ── Mesure du déplacement de la pluie (2 images radar à 30 min d'écart) ──

  _loadImg(url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";     // RainViewer autorise la lecture des pixels (CORS)
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }

  // Présence de pluie (opacité) sur 3 × 3 tuiles au zoom 7 autour de la position, réduite d'un facteur f
  async _rainMask(frame, pos, f) {
    const d = this._data, z = 7, c = mercator(pos.lat, pos.lon, z);
    const tx0 = Math.floor(c.x / TILE) - 1, ty0 = Math.floor(c.y / TILE) - 1, N = 3 * TILE;
    const cv = document.createElement("canvas");
    cv.width = cv.height = N;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    const imgs = await Promise.all([0, 1, 2].flatMap((i) => [0, 1, 2].map((j) =>
      this._loadImg(`${d.radar.hote}${frame.chemin}/256/${z}/${tx0 + i}/${ty0 + j}/2/1_1.png`)
        .then((img) => ({ img, i, j })))));
    for (const { img, i, j } of imgs) if (img) ctx.drawImage(img, i * TILE, j * TILE);
    let px;
    try { px = ctx.getImageData(0, 0, N, N).data; } catch { return null; }
    const W = N / f, out = new Float32Array(W * W);
    let sum = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const a = px[(y * N + x) * 4 + 3] / 255;
      if (a) { out[Math.floor(y / f) * W + Math.floor(x / f)] += a / (f * f); }
    }
    for (const v of out) sum += v;
    return { W, data: out, sum };
  }

  // Décalage (dx, dy) qui fait le mieux coïncider A décalée avec B, cherché dans ±R autour de (cx, cy)
  static _bestShift(A, B, R, cx = 0, cy = 0) {
    const W = A.W, a = A.data, b = B.data;
    let best = { score: -1, dx: 0, dy: 0 };
    for (let dy = cy - R; dy <= cy + R; dy++) for (let dx = cx - R; dx <= cx + R; dx++) {
      let s = 0;
      const y0 = Math.max(0, -dy), y1 = Math.min(W, W - dy), x0 = Math.max(0, -dx), x1 = Math.min(W, W - dx);
      for (let y = y0; y < y1; y++) {
        const ra = y * W, rb = (y + dy) * W + dx;
        for (let x = x0; x < x1; x++) { const v = a[ra + x]; if (v) s += v * b[rb + x]; }
      }
      if (s > best.score) best = { score: s, dx, dy };
    }
    best.score /= Math.sqrt(A.sum * B.sum) || 1;
    return best;
  }

  async _estimateMotion(past, pos) {
    this._motion = null;
    this._motionInfo = "";
    const key = this._radarKey;
    if (past.length <= MOTION_FRAMES_BACK) return;
    const a = past[past.length - 1 - MOTION_FRAMES_BACK], b = past[past.length - 1];
    const minutes = (new Date(b.t) - new Date(a.t)) / 60000;
    const [A4, B4] = await Promise.all([this._rainMask(a, pos, 4), this._rainMask(b, pos, 4)]);
    if (key !== this._radarKey) return;                       // données changées entre-temps
    if (!A4 || !B4) { this._motionInfo = "Projection indisponible (images radar illisibles)."; return this._update(); }
    if (A4.sum < 4 || B4.sum < 4) {                           // presque pas de pluie sur ~900 km
      this._motion = { vx: 0, vy: 0 };
      this._motionInfo = "☀️ Pas de pluie sur la région : rien à projeter.";
      return this._update();
    }
    const coarse = MeteoCard._bestShift(A4, B4, 12);          // ±12 px au 1/4 → jusqu'à ~110 km/h
    const [A2, B2] = await Promise.all([this._rainMask(a, pos, 2), this._rainMask(b, pos, 2)]);
    if (key !== this._radarKey) return;
    const fine = A2 && B2 ? MeteoCard._bestShift(A2, B2, 2, coarse.dx * 2, coarse.dy * 2) : { dx: coarse.dx * 2, dy: coarse.dy * 2, score: coarse.score };
    const vx = (fine.dx * 2) / minutes, vy = (fine.dy * 2) / minutes;   // pixels zoom 7 / minute
    const kmPerPx = (40075 * Math.cos((pos.lat * Math.PI) / 180)) / (TILE * 2 ** 7);
    const kmh = Math.hypot(vx, vy) * kmPerPx * 60;
    this._motion = { vx, vy };
    if (fine.score < 0.25) {
      this._motion = { vx: 0, vy: 0 };
      this._motionInfo = "🌧️ Déplacement de la pluie difficile à mesurer : projection sans déplacement, à prendre avec prudence.";
    } else if (kmh < 5) {
      this._motionInfo = "🌧️ La pluie se déplace très peu.";
    } else {
      const toward = ["le nord", "le nord-est", "l'est", "le sud-est", "le sud", "le sud-ouest", "l'ouest", "le nord-ouest"][
        Math.round(((Math.atan2(vx, -vy) * 180) / Math.PI + 360) % 360 / 45) % 8];
      this._motionInfo = `🌧️ La pluie se déplace vers ${toward} à environ ${Math.round(kmh)} km/h.`;
    }
    this._update();
  }

  _img(url) {
    let img = this._tiles.get(url);
    if (!img) {
      img = new Image();
      if (url.includes("rainviewer")) img.crossOrigin = "anonymous";
      img.onload = () => this._drawRadar();
      img.src = url;
      this._tiles.set(url, img);
      if (this._tiles.size > 600) this._tiles.delete(this._tiles.keys().next().value);
    }
    return img.complete && img.naturalWidth ? img : null;
  }

  // Fond Esri + image radar RainViewer (zoom 7 max, agrandie) centrés sur la position
  _drawRadar() {
    const c = this._el?.radar, d = this._data;
    if (!c || !d || !d._pos) return;
    const w = c.clientWidth, h = c.clientHeight, dpr = devicePixelRatio || 1;
    if (!w) return;
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#111"; ctx.fillRect(0, 0, w, h);
    const Z = 8, center = mercator(d._pos.lat, d._pos.lon, Z);
    const layer = (z, urlFn, alpha = 1, ox = 0, oy = 0) => {
      const f = 2 ** (Z - z), size = TILE * f;
      const cx = center.x / f, cy = center.y / f;
      // tuiles nécessaires, en tenant compte du décalage de la projection
      const x0 = Math.floor((cx - (w / 2 + ox) / f) / TILE), x1 = Math.floor((cx + (w / 2 - ox) / f) / TILE);
      const y0 = Math.floor((cy - (h / 2 + oy) / f) / TILE), y1 = Math.floor((cy + (h / 2 - oy) / f) / TILE);
      ctx.globalAlpha = alpha;
      for (let tx = x0; tx <= x1; tx++) for (let ty = y0; ty <= y1; ty++) {
        const img = this._img(urlFn(z, tx, ty));
        if (img) ctx.drawImage(img, w / 2 + (tx * TILE - cx) * f + ox, h / 2 + (ty * TILE - cy) * f + oy, size + 0.5, size + 0.5);
      }
      ctx.globalAlpha = 1;
    };
    const esri = (name) => (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${name}/MapServer/tile/${z}/${y}/${x}`;
    layer(Z, esri("World_Dark_Gray_Base"));
    const frames = this._timeline();
    const fr = frames[this._frame];
    if (fr) {
      const rz = Math.min(7, d.radar.zoom_max || 7);
      let ox = 0, oy = 0, alpha = 0.85;
      if (fr.futur && this._motion) {       // projection : dernière image décalée du déplacement mesuré
        const k = 2 ** (Z - 7);
        ox = this._motion.vx * fr.min * k;
        oy = this._motion.vy * fr.min * k;
        alpha = 0.8 - 0.35 * (fr.min / (FUTURE_STEPS * 10));
      }
      layer(rz, (z, x, y) => `${d.radar.hote}${fr.chemin}/256/${z}/${x}/${y}/2/1_1.png`, alpha, ox, oy);
      this._el.rtime.textContent = fr.futur ? `+${fr.min} min (${hhmm(new Date(fr.t))}) · projection`
        : `${hhmm(new Date(fr.t))} · ${fr.maintenant ? "maintenant" : "observé"}`;
      this._el.rtime.classList.toggle("fut", Boolean(fr.futur));
    }
    if (this._el.motion) this._el.motion.textContent = this._motionInfo || (this._motion ? "" : "Mesure du déplacement de la pluie…");
    layer(Z, esri("World_Dark_Gray_Reference"));
    ctx.fillStyle = "#fff"; ctx.strokeStyle = "#e53935"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(w / 2, h / 2, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}

customElements.define("meteo-card", MeteoCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "meteo-card", name: "Météo", description: "Pluie dans l'heure, AROME, radar" });
