/*
 * Carte « Agenda » du homelab (onglet Perso → Calendrier), pensée pour le téléphone.
 *
 *   - Mois compact : une pastille de couleur par agenda sous chaque jour ; appui sur un jour = ses événements.
 *   - Mode « Liste » : les 30 prochains jours à partir du jour choisi, groupés par jour.
 *   - Glisser à gauche / à droite sur la carte : mois suivant / précédent (flèches aussi).
 *   - « Agendas » : choix des agendas affichés, mémorisé pour l'utilisateur HA (frontend/set_user_data,
 *     clé homelab_agenda) : même choix sur le téléphone et le PC. Repli sur le stockage du navigateur.
 *   - Les événements viennent de l'API calendrier de HA (/api/calendars/<entité>), avec la session de
 *     l'utilisateur : aucun service supplémentaire.
 *
 * Carte : type: custom:agenda-card   (options : default: [liste d'entités affichées par défaut])
 */

const PREF_KEY = "homelab_agenda";
const COLORS = ["#4285f4", "#ef6c00", "#43a047", "#8e24aa", "#e53935", "#00897b", "#f9a825", "#6d4c41", "#3949ab", "#c2185b"];
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const DAYS = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
const DAYS_LONG = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sameDay = (a, b) => ymd(a) === ymd(b);
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }

class AgendaCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const today = startOfDay(new Date());
    this._month = new Date(today.getFullYear(), today.getMonth(), 1);
    this._selected = today;
    this._mode = "mois";
    this._showFilter = false;
    this._visible = null;        // null = préférences pas encore chargées
    this._events = [];
    this._cache = new Map();     // `${entité}|${début}|${fin}` → événements
    this._loading = false;
    this._msg = "";
  }

  setConfig(config) { this._config = { default: null, ...config }; }
  getCardSize() { return 12; }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    const cals = Object.keys(hass.states).filter((e) => e.startsWith("calendar.")).sort();
    const changed = !this._cals || cals.join() !== this._cals.join();
    this._cals = cals;
    if (first) this._loadPrefs();
    else if (changed) this._render();
  }

  // ── Préférences (agendas affichés, mode) : par utilisateur HA ──────────────
  async _loadPrefs() {
    let prefs = null;
    try {
      const r = await this._hass.callWS({ type: "frontend/get_user_data", key: PREF_KEY });
      prefs = r && r.value;
    } catch (e) {
      try { prefs = JSON.parse(localStorage.getItem(PREF_KEY) || "null"); } catch (_) { prefs = null; }
    }
    const def = this._config.default || this._cals.filter((c) => /perso|sport|pro\b/.test(c));
    this._visible = new Set((prefs && Array.isArray(prefs.visible) ? prefs.visible : def).filter((c) => this._cals.includes(c)));
    if (prefs && (prefs.mode === "mois" || prefs.mode === "liste")) this._mode = prefs.mode;
    this._render();
    this._load();
  }

  async _savePrefs() {
    const value = { visible: [...this._visible], mode: this._mode };
    try { await this._hass.callWS({ type: "frontend/set_user_data", key: PREF_KEY, value }); }
    catch (e) { try { localStorage.setItem(PREF_KEY, JSON.stringify(value)); } catch (_) { /* rien */ } }
  }

  color(cal) { return COLORS[Math.max(0, this._cals.indexOf(cal)) % COLORS.length]; }
  calName(cal) {
    const s = this._hass && this._hass.states[cal];
    return (s && s.attributes.friendly_name) || cal.replace("calendar.", "");
  }

  // ── Chargement des événements de la période affichée ──────────────────────
  _range() {
    if (this._mode === "liste") { const s = startOfDay(this._selected); return [s, addDays(s, 30)]; }
    const first = this._month;
    const lead = (first.getDay() + 6) % 7;            // lundi = 0
    const start = addDays(first, -lead);
    return [start, addDays(start, 42)];
  }

  async _load() {
    if (!this._visible) return;
    const [start, end] = this._range();
    const s = start.toISOString(), e = end.toISOString();
    const cals = [...this._visible];
    this._loading = true; this._msg = ""; this._render();
    try {
      const lists = await Promise.all(cals.map(async (cal) => {
        const k = `${cal}|${s}|${e}`;
        if (!this._cache.has(k)) {
          const evs = await this._hass.callApi("GET", `calendars/${cal}?start=${encodeURIComponent(s)}&end=${encodeURIComponent(e)}`);
          this._cache.set(k, (evs || []).map((ev) => this._norm(ev, cal)));
        }
        return this._cache.get(k);
      }));
      this._events = lists.flat().sort((a, b) => a.start - b.start || (b.allDay - a.allDay));
    } catch (err) {
      this._msg = "Impossible de charger les agendas pour l'instant.";
    }
    this._loading = false;
    this._render();
  }

  _norm(ev, cal) {
    const allDay = !!(ev.start && ev.start.date && !ev.start.dateTime);
    const parse = (x) => x.dateTime ? new Date(x.dateTime) : new Date(`${x.date}T00:00:00`);
    const start = parse(ev.start);
    let end = ev.end ? parse(ev.end) : start;
    if (allDay) end = addDays(end, -1);                 // fin exclusive des journées entières
    return { cal, summary: ev.summary || "(sans titre)", location: ev.location || "", start, end, allDay };
  }

  _eventsOn(day) {
    const d0 = startOfDay(day), d1 = addDays(d0, 1);
    return this._events.filter((ev) => ev.allDay
      ? startOfDay(ev.start) <= d0 && startOfDay(ev.end) >= d0
      : ev.start < d1 && ev.end > d0 || (ev.start >= d0 && ev.start < d1));
  }

  // ── Navigation ─────────────────────────────────────────────────────────────
  _shift(n) {
    if (this._mode === "liste") {
      this._selected = addDays(this._selected, n * 30);
      this._month = new Date(this._selected.getFullYear(), this._selected.getMonth(), 1);
    } else {
      this._month = new Date(this._month.getFullYear(), this._month.getMonth() + n, 1);
      const today = startOfDay(new Date());
      this._selected = (today.getMonth() === this._month.getMonth() && today.getFullYear() === this._month.getFullYear())
        ? today : this._month;
    }
    this._slide = n > 0 ? "left" : "right";
    this._load();
  }

  _today() {
    const t = startOfDay(new Date());
    this._selected = t;
    this._month = new Date(t.getFullYear(), t.getMonth(), 1);
    this._load();
  }

  // ── Rendu ──────────────────────────────────────────────────────────────────
  _eventRow(ev, day) {
    let when;
    if (ev.allDay) when = "Journée";
    else if (!sameDay(ev.start, ev.end) && !sameDay(ev.start, day)) when = sameDay(ev.end, day) ? `→ ${hm(ev.end)}` : "Journée";
    else when = hm(ev.start);
    const end = !ev.allDay && sameDay(ev.start, day) && sameDay(ev.end, day) ? `<small>${hm(ev.end)}</small>` : "";
    return `<div class="ev" style="--c:${this.color(ev.cal)}">
      <div class="when">${when}${end}</div>
      <div class="what"><b>${esc(ev.summary)}</b>${ev.location ? `<small>📍 ${esc(ev.location)}</small>` : ""}<small class="cal">${esc(this.calName(ev.cal))}</small></div>
    </div>`;
  }

  _dayTitle(d) {
    const t = startOfDay(new Date());
    const rel = sameDay(d, t) ? "Aujourd'hui · " : sameDay(d, addDays(t, 1)) ? "Demain · " : "";
    return `${rel}${DAYS_LONG[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  }

  _renderMonth() {
    const [start] = this._range();
    const today = startOfDay(new Date());
    let cells = "";
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i);
      const out = d.getMonth() !== this._month.getMonth();
      const evs = this._eventsOn(d);
      const cals = [...new Set(evs.map((e) => e.cal))].slice(0, 4);
      cells += `<button class="cell${out ? " out" : ""}${sameDay(d, today) ? " today" : ""}${sameDay(d, this._selected) ? " sel" : ""}" data-day="${ymd(d)}">
        <span class="n">${d.getDate()}</span>
        <span class="dots">${cals.map((c) => `<i style="background:${this.color(c)}"></i>`).join("")}</span>
      </button>`;
    }
    const evs = this._eventsOn(this._selected);
    return `<div class="grid">${DAYS.map((d) => `<div class="dow">${d}</div>`).join("")}${cells}</div>
      <div class="daylist">
        <h3>${this._dayTitle(this._selected)}</h3>
        ${evs.length ? evs.map((ev) => this._eventRow(ev, this._selected)).join("") : `<div class="empty">Rien de prévu.</div>`}
      </div>`;
  }

  _renderList() {
    let html = "", any = false;
    for (let i = 0; i < 30; i++) {
      const d = addDays(startOfDay(this._selected), i);
      const evs = this._eventsOn(d);
      if (!evs.length) continue;
      any = true;
      html += `<div class="daylist"><h3>${this._dayTitle(d)}</h3>${evs.map((ev) => this._eventRow(ev, d)).join("")}</div>`;
    }
    return html || (any ? "" : `<div class="empty">Rien de prévu sur les 30 prochains jours.</div>`);
  }

  _render() {
    if (!this._config) return;
    const title = this._mode === "liste"
      ? `À partir du ${this._selected.getDate()} ${MONTHS[this._selected.getMonth()]}`
      : `${MONTHS[this._month.getMonth()]} ${this._month.getFullYear()}`;
    const chips = (this._cals || []).map((c) => `<button class="chip${this._visible && this._visible.has(c) ? " on" : ""}" data-cal="${esc(c)}" style="--c:${this.color(c)}">
      <i></i>${esc(this.calName(c))}</button>`).join("");
    const body = !this._visible ? `<div class="empty">Chargement…</div>`
      : !this._visible.size ? `<div class="empty">Aucun agenda choisi : appuie sur « Agendas ».</div>`
      : this._mode === "liste" ? this._renderList() : this._renderMonth();
    const slide = this._slide ? ` slide-${this._slide}` : "";
    this._slide = null;
    this.shadowRoot.innerHTML = `
      <style>
        /* Typographie commune aux pages du homelab */
        :host { font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; display: block; -webkit-tap-highlight-color: transparent; }
        ha-card { display: block; padding: 14px; max-width: 760px; margin: 0 auto; overflow: hidden; }
        button { font: inherit; color: inherit; }
        .bar { display: flex; align-items: center; gap: 8px; }
        .bar h2 { flex: 1; margin: 0; font-size: 18px; font-weight: 600; color: var(--primary-text-color); }
        .bar h2::first-letter { text-transform: uppercase; }
        .nav { all: unset; cursor: pointer; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-size: 20px; color: var(--primary-text-color); }
        .nav:active { background: var(--secondary-background-color); }
        .tools { display: flex; gap: 8px; margin: 10px 0 8px; flex-wrap: wrap; }
        .pill { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 999px; font-size: 13px; background: var(--secondary-background-color, #eee); color: var(--primary-text-color); }
        .pill.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .seg { display: inline-flex; border-radius: 999px; padding: 2px; background: var(--secondary-background-color, #eee); }
        .seg .pill { background: transparent; padding: 5px 12px; }
        .seg .pill.on { background: var(--card-background-color, #fff); color: var(--primary-text-color); box-shadow: 0 1px 3px rgba(0,0,0,.25); }
        .filters { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px; margin-bottom: 8px; border-radius: 12px; background: var(--secondary-background-color, #f3f3f3); }
        .chip { all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 999px; font-size: 13px;
                border: 1px solid var(--divider-color, #ccc); color: var(--secondary-text-color); }
        .chip i { width: 10px; height: 10px; border-radius: 50%; border: 2px solid var(--c); box-sizing: border-box; }
        .chip.on { color: var(--primary-text-color); border-color: var(--c); }
        .chip.on i { background: var(--c); }
        .body { touch-action: pan-y; }
        .slide-left .body { animation: inL .22s ease-out; }
        .slide-right .body { animation: inR .22s ease-out; }
        @keyframes inL { from { transform: translateX(24px); opacity: .3; } to { transform: none; opacity: 1; } }
        @keyframes inR { from { transform: translateX(-24px); opacity: .3; } to { transform: none; opacity: 1; } }
        .grid { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 2px; }
        .dow { text-align: center; font-size: 11px; color: var(--secondary-text-color); padding: 4px 0; text-transform: uppercase; }
        .cell { all: unset; cursor: pointer; height: 46px; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; }
        .cell .n { font-size: 15px; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%; color: var(--primary-text-color); }
        .cell.out .n { color: var(--disabled-text-color, #999); }
        .cell.today .n { color: var(--primary-color); font-weight: 600; }
        .cell.sel .n { background: var(--primary-color); color: var(--text-primary-color, #fff); font-weight: 600; }
        .dots { display: flex; gap: 2px; height: 6px; }
        .dots i { width: 6px; height: 6px; border-radius: 50%; }
        .daylist { margin-top: 12px; }
        .daylist h3 { margin: 0 0 6px; font-size: 16px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--primary-text-color); }
        .daylist h3::first-letter { text-transform: uppercase; }
        .ev { display: flex; gap: 10px; padding: 8px 10px; margin-bottom: 6px; border-radius: 10px; background: var(--secondary-background-color, #f5f5f5); border-left: 4px solid var(--c); }
        .when { min-width: 58px; font-weight: 600; color: var(--primary-text-color); display: flex; flex-direction: column; }
        .when small, .what small { font-weight: 400; color: var(--secondary-text-color); font-size: 12px; }
        .what { display: flex; flex-direction: column; min-width: 0; }
        .what b { font-weight: 600; color: var(--primary-text-color); overflow-wrap: anywhere; }
        .cal { opacity: .85; }
        .empty { padding: 14px 4px; color: var(--secondary-text-color); }
        .msg { color: var(--error-color, #db4437); padding: 6px 2px; }
        .loading { height: 2px; background: linear-gradient(90deg, transparent, var(--primary-color), transparent); background-size: 200% 100%; animation: load 1s linear infinite; margin-bottom: 4px; }
        @keyframes load { from { background-position: 200% 0; } to { background-position: -200% 0; } }
      </style>
      <ha-card class="${slide}">
        <div class="bar">
          <button class="nav" data-act="prev" aria-label="Précédent">‹</button>
          <h2>${title}</h2>
          <button class="nav" data-act="next" aria-label="Suivant">›</button>
        </div>
        <div class="tools">
          <button class="pill" data-act="today">Aujourd'hui</button>
          <span class="seg"><button class="pill${this._mode === "mois" ? " on" : ""}" data-act="mode" data-v="mois">Mois</button><button class="pill${this._mode === "liste" ? " on" : ""}" data-act="mode" data-v="liste">Liste</button></span>
          <button class="pill${this._showFilter ? " on" : ""}" data-act="filter">Agendas${this._visible ? ` (${this._visible.size})` : ""}</button>
        </div>
        ${this._showFilter ? `<div class="filters">${chips}</div>` : ""}
        <div class="${this._loading ? "loading" : ""}"></div>
        ${this._msg ? `<div class="msg">${this._msg}</div>` : ""}
        <div class="body">${body}</div>
      </ha-card>`;
    this._bind();
  }

  _bind() {
    const root = this.shadowRoot;
    root.querySelectorAll("[data-act]").forEach((b) => b.addEventListener("click", () => {
      const a = b.dataset.act;
      if (a === "prev") this._shift(-1);
      else if (a === "next") this._shift(1);
      else if (a === "today") this._today();
      else if (a === "filter") { this._showFilter = !this._showFilter; this._render(); }
      else if (a === "mode") { this._mode = b.dataset.v; this._savePrefs(); this._load(); }
    }));
    root.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
      const c = b.dataset.cal;
      if (this._visible.has(c)) this._visible.delete(c); else this._visible.add(c);
      this._savePrefs(); this._load();
    }));
    root.querySelectorAll(".cell").forEach((b) => b.addEventListener("click", () => {
      const [y, m, d] = b.dataset.day.split("-").map(Number);
      this._selected = new Date(y, m - 1, d);
      if (m - 1 !== this._month.getMonth()) { this._month = new Date(y, m - 1, 1); this._load(); }
      else this._render();
    }));
    // Glisser horizontalement sur la carte : mois (ou 30 jours) suivant / précédent
    const body = root.querySelector(".body");
    let x0 = null, y0 = null;
    body.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; }, { passive: true });
    body.addEventListener("touchend", (e) => {
      if (x0 === null) return;
      const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0;
      x0 = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) this._shift(dx < 0 ? 1 : -1);
    }, { passive: true });
  }
}

customElements.define("agenda-card", AgendaCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "agenda-card", name: "Agenda (homelab)", description: "Mois et liste, agendas au choix mémorisés, glisser pour changer de mois." });
