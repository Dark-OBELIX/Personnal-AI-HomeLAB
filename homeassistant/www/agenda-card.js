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
 *   - bouton « + » (nouvel événement) : formulaire (titre, agenda, début / fin ou journée entière, lieu, note) qui appelle
 *     l'action calendar.create_event. Seuls les agendas qui acceptent l'ajout sont proposés (attribut
 *     supported_features, bit 1 = CREATE_EVENT) ; le dernier agenda choisi est mémorisé avec les préférences.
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
function parseYmd(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
// « 2026-12-24 » + « 18:30 » + n minutes → [date, heure] (pour proposer une fin une heure après le début)
function plusMinutes(day, time, n) {
  const [h, mi] = time.split(":").map(Number);
  const x = parseYmd(day); x.setHours(h, mi + n, 0, 0);
  return [ymd(x), hm(x)];
}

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
    this._ok = "";               // confirmation après un ajout
    this._form = null;           // formulaire « + Événement » ouvert : valeurs saisies
    this._lastCal = null;        // dernier agenda choisi pour un ajout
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
    if (prefs && typeof prefs.cal === "string") this._lastCal = prefs.cal;
    this._render();
    this._load();
  }

  async _savePrefs() {
    const value = { visible: [...this._visible], mode: this._mode, cal: this._lastCal };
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
    this._ok = "";
    this._load();
  }

  _today() {
    const t = startOfDay(new Date());
    this._selected = t;
    this._month = new Date(t.getFullYear(), t.getMonth(), 1);
    this._load();
  }

  // ── Ajout d'un événement ───────────────────────────────────────────────────
  // Agendas qui acceptent l'ajout (Google : ceux de Hugo ; les agendas partagés en lecture seule sont exclus)
  _writable() {
    return (this._cals || []).filter((c) => {
      const s = this._hass && this._hass.states[c];
      return s && ((Number(s.attributes.supported_features) || 0) & 1);
    });
  }

  _openForm() {
    const w = this._writable();
    const cal = w.includes(this._lastCal) ? this._lastCal : w.includes("calendar.perso") ? "calendar.perso" : w[0];
    // Début proposé : l'heure pleine suivante si le jour choisi est aujourd'hui, sinon 9 h ; durée 1 h
    const day = ymd(this._selected);
    let t1 = "09:00";
    if (sameDay(this._selected, new Date())) {
      const n = new Date();
      t1 = n.getHours() >= 23 ? "23:00" : `${pad(n.getHours() + 1)}:00`;
    }
    const [d2, t2] = plusMinutes(day, t1, 60);
    this._form = { summary: "", cal, allDay: false, d1: day, t1, d2, t2, location: "", description: "", busy: false, err: "" };
    this._ok = "";
    this._render();
    const first = this.shadowRoot.querySelector('[data-f="summary"]');
    if (first) first.focus();
  }

  // Garde une fin cohérente quand le début change (même durée qu'avant, 1 h par défaut)
  _onFormInput(field, value) {
    const f = this._form;
    const old = { d1: f.d1, t1: f.t1 };
    f[field] = value;
    if (field === "allDay" || field === "cal") { this._render(); return; }   // heures masquées / couleur
    if ((field !== "d1" && field !== "t1") || !f.d1 || (!f.allDay && !f.t1)) return;
    if (f.allDay) {
      if (!f.d2 || f.d2 < f.d1) f.d2 = f.d1;
    } else if (old.d1 && old.t1 && f.d2 && f.t2) {
      // Durée d'avant (début → fin), 1 h si elle n'avait pas de sens
      const [h0, m0] = old.t1.split(":").map(Number), [h2, m2] = f.t2.split(":").map(Number);
      const a = parseYmd(old.d1), b = parseYmd(f.d2);
      a.setHours(h0, m0); b.setHours(h2, m2);
      const dur = Math.round((b - a) / 60000);
      [f.d2, f.t2] = plusMinutes(f.d1, f.t1, dur > 0 ? dur : 60);
    } else {
      [f.d2, f.t2] = plusMinutes(f.d1, f.t1, 60);
    }
    // Met à jour les champs de fin sans redessiner la carte (la saisie en cours reste intacte)
    const set = (k) => { const el = this.shadowRoot.querySelector(`[data-f="${k}"]`); if (el) el.value = f[k]; };
    set("d2"); set("t2");
  }

  async _saveEvent() {
    const f = this._form;
    if (!f || f.busy) return;
    const summary = f.summary.trim();
    f.err = "";
    if (!summary) f.err = "Donne un titre à l'événement.";
    else if (!f.cal) f.err = "Aucun agenda ne permet l'ajout.";
    else if (!f.d1 || !f.d2 || (!f.allDay && (!f.t1 || !f.t2))) f.err = "Indique la date (et l'heure) de début et de fin.";
    const data = { summary };
    if (!f.err) {
      if (f.allDay) {
        if (f.d2 < f.d1) f.err = "Le dernier jour doit être après le premier.";
        data.start_date = f.d1;
        data.end_date = ymd(addDays(parseYmd(f.d2), 1));   // fin exclusive pour une journée entière
      } else {
        data.start_date_time = `${f.d1} ${f.t1}:00`;
        data.end_date_time = `${f.d2} ${f.t2}:00`;
        if (data.end_date_time <= data.start_date_time) f.err = "La fin doit être après le début.";
      }
    }
    if (f.err) { this._render(); return; }
    if (f.location.trim()) data.location = f.location.trim();
    if (f.description.trim()) data.description = f.description.trim();
    f.busy = true; this._render();
    try {
      await this._hass.callService("calendar", "create_event", data, { entity_id: f.cal });
    } catch (e) {
      f.busy = false;
      f.err = `L'agenda a refusé l'ajout : ${(e && e.message) || e}`;
      this._render();
      return;
    }
    this._lastCal = f.cal;
    this._savePrefs();
    for (const k of [...this._cache.keys()]) if (k.startsWith(`${f.cal}|`)) this._cache.delete(k);
    const hidden = !this._visible.has(f.cal);
    this._ok = `« ${summary} » ajouté à ${this.calName(f.cal)}${hidden ? " (agenda masqué : coche-le dans « Agendas » pour le voir)" : ""}.`;
    this._selected = parseYmd(f.d1);
    this._month = new Date(this._selected.getFullYear(), this._selected.getMonth(), 1);
    this._form = null;
    this._load();
  }

  _renderForm() {
    const f = this._form;
    const opts = this._writable().map((c) => `<option value="${esc(c)}"${c === f.cal ? " selected" : ""}>${esc(this.calName(c))}</option>`).join("");
    const time = (k) => f.allDay ? "" : `<input type="time" data-f="${k}" value="${esc(f[k])}" step="300">`;
    return `<div class="form" style="--c:${this.color(f.cal)}">
      <input class="in" data-f="summary" value="${esc(f.summary)}" placeholder="Titre" maxlength="200" autocomplete="off">
      <label class="row"><span>Agenda</span><select data-f="cal">${opts}</select></label>
      <label class="row chk"><input type="checkbox" data-f="allDay"${f.allDay ? " checked" : ""}><span>Journée entière</span></label>
      <div class="row"><span>${f.allDay ? "Du" : "Début"}</span><input type="date" data-f="d1" value="${esc(f.d1)}">${time("t1")}</div>
      <div class="row"><span>${f.allDay ? "Au" : "Fin"}</span><input type="date" data-f="d2" value="${esc(f.d2)}">${time("t2")}</div>
      <input class="in" data-f="location" value="${esc(f.location)}" placeholder="Lieu (facultatif)" autocomplete="off">
      <textarea class="in" data-f="description" rows="2" placeholder="Note (facultatif)">${esc(f.description)}</textarea>
      ${f.err ? `<div class="msg">${esc(f.err)}</div>` : ""}
      <div class="actions">
        <button class="pill" data-act="form-cancel">Annuler</button>
        <button class="pill on" data-act="form-save"${f.busy ? " disabled" : ""}>${f.busy ? "Ajout…" : "Ajouter"}</button>
      </div>
    </div>`;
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
        .ok { color: var(--success-color, #43a047); padding: 6px 2px; }
        .pill.add { margin-left: auto; width: 30px; padding: 6px 0; text-align: center; font-size: 18px; line-height: 16px; }   /* « + » rond, sur la ligne des boutons */
        .pill[disabled] { opacity: .6; cursor: default; }
        .form { display: flex; flex-direction: column; gap: 8px; padding: 12px; margin-bottom: 8px; border-radius: 12px;
                background: var(--secondary-background-color, #f3f3f3); border-left: 4px solid var(--c); }
        .form .in, .form select, .form input[type=date], .form input[type=time] {
          font: inherit; font-size: 16px; /* 16 px : Safari (iPhone) ne zoome pas sur le champ */
          color: var(--primary-text-color); background: var(--card-background-color, #fff);
          border: 1px solid var(--divider-color, #ccc); border-radius: 8px; padding: 7px 9px; box-sizing: border-box; min-width: 0; }
        .form .in { width: 100%; }
        .form textarea.in { resize: vertical; }
        .form .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .form .row > span { min-width: 58px; color: var(--secondary-text-color); }
        .form .row select { flex: 1; }
        .form .chk { cursor: pointer; }
        .form .chk input { width: 18px; height: 18px; margin: 0; accent-color: var(--primary-color); }
        .form .actions { display: flex; justify-content: flex-end; gap: 8px; }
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
          ${this._writable().length ? `<button class="pill add${this._form ? " on" : ""}" data-act="form-open" aria-label="Nouvel événement" title="Nouvel événement">+</button>` : ""}
        </div>
        ${this._form ? this._renderForm() : ""}
        ${this._showFilter ? `<div class="filters">${chips}</div>` : ""}
        <div class="${this._loading ? "loading" : ""}"></div>
        ${this._msg ? `<div class="msg">${this._msg}</div>` : ""}
        ${this._ok ? `<div class="ok">✓ ${esc(this._ok)}</div>` : ""}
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
      else if (a === "form-open") { if (this._form) { this._form = null; this._render(); } else this._openForm(); }
      else if (a === "form-cancel") { this._form = null; this._render(); }
      else if (a === "form-save") this._saveEvent();
    }));
    // Champs du formulaire « + Événement » : valeurs gardées à chaque frappe (un nouveau rendu ne les perd pas)
    root.querySelectorAll("[data-f]").forEach((el) => {
      const ev = el.type === "checkbox" || el.tagName === "SELECT" || el.type === "date" || el.type === "time" ? "change" : "input";
      el.addEventListener(ev, () => this._onFormInput(el.dataset.f, el.type === "checkbox" ? el.checked : el.value));
    });
    const titre = root.querySelector('[data-f="summary"]');
    if (titre) titre.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); this._saveEvent(); } });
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
window.customCards.push({ type: "agenda-card", name: "Agenda (homelab)", description: "Mois et liste, agendas au choix mémorisés, glisser pour changer de mois, ajout d'événements." });
