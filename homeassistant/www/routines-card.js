/*
 * routines-card — suivi mensuel des routines, propre à chaque utilisateur Home Assistant.
 * Vue portrait : une ligne par jour, une colonne par routine. Trois types de routines :
 *   case      ✓ oui / ✗ non / vide           (Lecture, Méditation…)
 *   quantite  nombre avec unité et objectif   (Hydratation : 1,5 L, objectif 2 L)
 *   seances   une ou plusieurs séances par jour, choisies dans des presets (Sport : CrossFit, Rugby…)
 *             Le preset « Tapis » demande durée (min), vitesse (km/h) et inclinaison (%) :
 *             la séance est notée « Tapis · 30 min · 10 km/h · 2 % ». « Marche » : distance (km, facultative)
 *             et durée (min) → « Marche · 3,5 km · 45 min » ou « Marche · 45 min ».
 *
 * Utilisation :
 *   - vue lecture par défaut (claire, sans champs) ;
 *   - un appui sur un jour ouvre la fenêtre de saisie de ce jour (◀ ▶ pour changer de jour) ;
 *   - « ✏️ Modifier » (en haut, à côté d'« Aujourd'hui ») : saisie directe dans le tableau, gestion des routines et du mois.
 *   Cases à cocher : 1er appui ✓, 2e appui ✗ (non), 3e appui : vide.
 * Données : service « routines » (SQLite sur le serveur), accès avec la session Home Assistant.
 *
 *   type: custom:routines-card
 *   api: …/api     # par défaut : https://<hôte>:8447/api en HTTPS, http://<hôte>:8098/api en HTTP
 */

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const MONTHS_SHORT = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const WD = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const WD_LONG = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const TYPE_LABEL = { case: "Case à cocher (✓ / ✗)", quantite: "Quantité", seances: "Séances (presets)" };
const NEXT_STATE = { undefined: "oui", oui: "non", non: null };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const plain = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
// Presets à réglages : le nom du preset → les champs demandés (libellé final « Tapis · 30 min · 10 km/h · 2 % »)
const PARAMS = {
  tapis: [{ k: "min", label: "Durée", unite: "min", step: "1", max: 600, def: 30 },
          { k: "kmh", label: "Vitesse", unite: "km/h", step: "0.1", max: 30, def: 10 },
          { k: "pct", label: "Inclinaison", unite: "%", step: "0.5", max: 40, def: 0 }],
  marche: [{ k: "km", label: "Distance", unite: "km", step: "0.1", max: 100, def: "", option: true },
           { k: "min", label: "Durée", unite: "min", step: "1", max: 900, def: 30 }],
};
const num = (v, n = 2) => (v == null ? "" : String(Math.round(v * 10 ** n) / 10 ** n).replace(".", ","));

class RoutinesCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    const now = new Date();
    this._y = now.getFullYear();
    this._m = now.getMonth() + 1;
    this._months = [];
    this._detail = null;
    this._msg = "";
    this._form = null;          // null, {mode: "add"} ou {mode: "edit", id}
    this._edit = false;         // mode « Modifier »
    this._day = null;           // jour ouvert dans la fenêtre de saisie
    this._scrolled = "";
  }

  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8447/api` : `http://${host}:8098/api`;
    this._config = { api: def, ...config };
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (this._el && hass.user?.name && hass.user.name !== this._shownName) this._paintName();
    if (first) this._refresh();
  }

  // Nom affiché : celui que Home Assistant connaît maintenant (suit un renommage tout de suite)
  _paintName() {
    const name = this._hass?.user?.name || this._user || "";
    this._shownName = name;
    this._el.who.textContent = name ? `Routines — ${name}` : "Routines";
  }

  getCardSize() { return 12; }

  // ── API ──────────────────────────────────────────────────────────────────

  async _token() {
    const a = this._hass.auth;
    if (a.expired) await a.refreshAccessToken();
    return a.data.access_token;
  }

  async _api(method, path, body) {
    const r = await fetch(`${this._config.api}${path}`, {
      method, cache: "no-store",
      headers: { Authorization: `Bearer ${await this._token()}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.erreur || `HTTP ${r.status}`);
    return data;
  }

  async _refresh() {
    try {
      const res = await this._api("GET", "/mois");
      this._months = res.mois;
      this._user = res.utilisateur;
      const cur = this._months.find((x) => x.annee === this._y && x.mois === this._m);
      this._detail = cur ? await this._api("GET", `/mois/${cur.id}`) : null;
      this._msg = "";
    } catch (e) {
      this._msg = `Service Routines injoignable (${e.message}).`;
    }
    this._paint();
  }

  _go(delta) {
    const t = this._y * 12 + (this._m - 1) + delta;
    this._y = Math.floor(t / 12);
    this._m = (t % 12) + 1;
    this._form = null;
    this._day = null;
    this._refresh();
  }

  async _do(fn) {
    try { await fn(); this._msg = ""; } catch (e) { this._msg = `Erreur : ${e.message}`; }
    this._paint();
  }

  _routine(id) { return this._detail?.routines.find((r) => String(r.id) === String(id)); }

  // Enregistre la valeur d'un jour (affichage immédiat, annulé si l'envoi échoue)
  async _save(r, day, body, local) {
    const before = r.jours[day];
    if (local === undefined || local === null || local === false || (Array.isArray(local) && !local.length)) delete r.jours[day];
    else r.jours[day] = local;
    this._paint();
    try {
      await this._api("PUT", `/routines/${r.id}/jours/${day}`, body);
    } catch (e) {
      if (before === undefined) delete r.jours[day]; else r.jours[day] = before;
      this._msg = `Erreur : ${e.message}`;
      this._paint();
    }
  }

  // ── Rendu ────────────────────────────────────────────────────────────────

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        /* Typographie commune aux pages du homelab */
        :host { font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
        :host { display: block; -webkit-tap-highlight-color: transparent; }
        button, input, select, tr { touch-action: manipulation; }   /* pas de délai ni de zoom au double appui */
        ha-card { display: block; padding: 14px; max-width: 1600px; margin: 0 auto; container-type: inline-size; }
        .head { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; margin-bottom: 12px; }
        .title { font-size: 21px; font-weight: 600; display: flex; gap: 8px; align-items: center; }
        .nav { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; max-width: 100%; }   /* ◀ Mois ▶ Aujourd'hui Modifier */
        .nav b { min-width: 130px; text-align: center; font-size: 16px; }
        .nav .grp { display: inline-flex; align-items: center; gap: 6px; }
        .nav button { white-space: nowrap; }
        .month .court { display: none; }
        /* écran étroit (iPhone) : mois abrégé et boutons serrés pour tout garder sur une ligne */
        @container (max-width: 400px) {
          .nav, .nav .grp { gap: 4px; }
          .nav button { padding: 7px 9px !important; }
          .month .long { display: none; }
          .month .court { display: inline; }
        }
        .tools { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 12px; }
        .tools:empty { display: none; }
        .tools .hint { margin-left: auto; }
        button { all: unset; cursor: pointer; padding: 7px 14px; border-radius: 8px; background: var(--secondary-background-color, #eee); font-size: 14px; }
        button.primary { background: var(--primary-color, #03a9f4); color: #fff; }
        button.editing { background: #fb8c00; color: #fff; }
        button.danger { color: var(--error-color, #db4437); }
        .msg { color: var(--error-color, #db4437); margin: 6px 0; }
        .hint { font-size: 12px; color: var(--secondary-text-color); }
        .empty { text-align: center; padding: 26px 10px; color: var(--secondary-text-color); }
        .empty p { margin: 0 0 14px; }
        .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; }
        .stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; }
        .stat { background: var(--secondary-background-color, #f3f3f3); border-radius: 12px; padding: 10px 12px; font-size: 12px; color: var(--secondary-text-color); }
        .stat b { display: block; font-size: 15px; color: var(--primary-text-color); margin-bottom: 4px; }
        .stat .big { font-size: 19px; font-weight: 600; color: var(--primary-text-color); }
        .wrap { max-height: 70vh; overflow: auto; border: 1px solid var(--divider-color, #e0e0e0); border-radius: 12px; }
        table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 14px; }
        th { position: sticky; top: 0; z-index: 2; background: var(--card-background-color, #fff); font-weight: 600;
             padding: 10px 8px; border-bottom: 2px solid var(--divider-color, #e0e0e0); text-align: center; }
        th small { display: block; font-weight: 400; font-size: 11px; color: var(--secondary-text-color); }
        th.editable { cursor: pointer; }
        th.editable:hover { color: var(--primary-color, #03a9f4); }
        th.day, td.day { position: sticky; left: 0; z-index: 1; background: var(--card-background-color, #fff); text-align: left;
                         white-space: nowrap; padding: 8px 10px; width: 1%; }
        th.day { z-index: 3; }
        td { border-bottom: 1px solid var(--divider-color, #e0e0e0); padding: 8px; text-align: center; vertical-align: middle; height: 30px; }
        /* Lecture : le tableau tient dans la largeur (défilement vertical seulement) ; les mots longs se coupent.
           En mode Modifier, les champs de saisie gardent le défilement horizontal. */
        .wrap.fit { overflow-x: hidden; }
        .wrap.fit th, .wrap.fit td:not(.day) { overflow-wrap: anywhere; hyphens: auto; }
        .wrap.fit .val { white-space: nowrap; }
        tbody tr.read { cursor: pointer; }
        tbody tr.read:hover td { background: rgba(3,169,244,.06); }
        tr.we td { background: rgba(127,127,127,.05); }
        tr.we td.day { background: color-mix(in srgb, var(--card-background-color, #fff) 94%, #808080); }
        tr.today td { background: rgba(3,169,244,.10); }
        tr.today td.day { font-weight: 600; color: var(--primary-color, #03a9f4); background: color-mix(in srgb, var(--card-background-color, #fff) 88%, #03a9f4); }
        tr.future td:not(.day) { opacity: .5; }
        /* Vue lecture */
        .mark { display: inline-grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; font-weight: 600; color: #fff; }
        .mark.oui { background: #43a047; }
        .mark.non { background: #e53935; }
        .val { font-variant-numeric: tabular-nums; }
        .val.ok { color: #2e7d32; font-weight: 600; }
        .dash { color: var(--secondary-text-color); opacity: .5; }
        .chips { display: inline-flex; flex-wrap: wrap; gap: 4px; justify-content: center; }
        .chip { padding: 3px 9px; border-radius: 999px; background: #5e35b1; color: #fff; font-size: 12px; }
        button.chip { cursor: pointer; }
        button.chip::after { content: " ✕"; opacity: .7; }
        /* Saisie (mode Modifier et fenêtre du jour) */
        .chk { width: 34px; height: 34px; padding: 0; display: inline-grid; place-items: center; border-radius: 8px;
               border: 1px solid var(--divider-color, #ccc); background: transparent; font-size: 17px; font-weight: 600; }
        .chk.oui { background: #43a047; border-color: #43a047; color: #fff; }
        .chk.non { background: #e53935; border-color: #e53935; color: #fff; }
        .qty { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
        .qty input { width: 70px; padding: 6px 8px; border-radius: 8px; border: 1px solid var(--divider-color, #ccc); text-align: right;
                     background: var(--card-background-color, #fff); color: var(--primary-text-color); font: inherit; }
        .qty input.ok { border-color: #43a047; background: rgba(67,160,71,.12); }
        .qty small { color: var(--secondary-text-color); }
        .qty button { padding: 5px 9px; font-size: 13px; }
        .sess { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; justify-content: center; }
        .sess select { padding: 4px 6px; border-radius: 8px; border: 1px dashed var(--divider-color, #bbb); background: transparent;
                       color: var(--primary-text-color); font: inherit; font-size: 13px; max-width: 130px; }
        .bottom { display: flex; justify-content: flex-end; margin-top: 12px; }
        /* Formulaire de routine */
        form { background: var(--secondary-background-color, #f3f3f3); border-radius: 12px; padding: 14px; margin-bottom: 12px; display: grid; gap: 10px; max-width: 720px; }
        form h3 { margin: 0; font-size: 16px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--primary-text-color); }
        form label { display: grid; gap: 4px; font-size: 13px; color: var(--secondary-text-color); }
        form input, form select { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color, #ccc);
                                  background: var(--card-background-color, #fff); color: var(--primary-text-color); font: inherit; }
        form .row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        form .btns { display: flex; gap: 8px; flex-wrap: wrap; }
        label.copy { display: inline-flex; gap: 6px; align-items: center; margin-bottom: 14px; }
        /* Fenêtre de saisie d'un jour */
        .overlay { position: fixed; inset: 0; z-index: 10; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; padding: 12px; }
        .sheet { background: var(--card-background-color, #fff); color: var(--primary-text-color); border-radius: 16px; width: min(520px, 100%);
                 max-height: 90vh; overflow: auto; box-shadow: 0 10px 40px rgba(0,0,0,.35); }
        .sheet header { display: flex; align-items: center; gap: 8px; padding: 14px 16px; border-bottom: 1px solid var(--divider-color, #e0e0e0);
                        position: sticky; top: 0; background: var(--card-background-color, #fff); z-index: 1; }
        .sheet header b { flex: 1; text-align: center; font-size: 17px; }
        .sheet .item { padding: 14px 16px; border-bottom: 1px solid var(--divider-color, #eee); display: grid; gap: 8px; }
        .sheet .item .name { font-weight: 600; }
        .sheet .item .name small { font-weight: 400; color: var(--secondary-text-color); margin-left: 6px; }
        .seg { display: flex; gap: 8px; flex-wrap: wrap; }
        .seg button { flex: 1; text-align: center; min-width: 70px; }
        .seg button.on-oui { background: #43a047; color: #fff; }
        .seg button.on-non { background: #e53935; color: #fff; }
        .presets { display: flex; gap: 6px; flex-wrap: wrap; }
        .presets button { border: 1px dashed #5e35b1; color: #5e35b1; background: transparent; }
        .params { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; padding: 10px; border: 1px dashed #5e35b1; border-radius: 10px; }
        .params label { display: grid; gap: 4px; font-size: 13px; color: var(--secondary-text-color); }
        .params label span { display: flex; align-items: center; gap: 4px; }
        .params input { width: 100%; min-width: 0; box-sizing: border-box; padding: 7px 8px; }
        .params .btns { grid-column: 1 / -1; display: flex; gap: 8px; }
        .sheet footer { padding: 12px 16px; display: flex; justify-content: flex-end; }
        .sheet .grip { display: none; }
        .sheet header .short { display: none; }

        /* Téléphone (iPhone 12 : 390 px) */
        @media (max-width: 600px) {
          /* iOS zoome sur un champ dont le texte fait moins de 16 px */
          input, select { font-size: 16px !important; }
          .title { font-size: 19px; }
          .nav b { min-width: 0; font-size: 15px; }
          .nav button { padding: 7px 11px; }
          /* statistiques : bandeau qu'on fait défiler de côté, pour garder le tableau visible */
          .stats { display: flex; overflow-x: auto; gap: 8px; scroll-snap-type: x mandatory; padding-bottom: 2px; scrollbar-width: none; }
          .stats::-webkit-scrollbar { display: none; }
          .stat { flex: 0 0 auto; min-width: 150px; max-width: 70vw; scroll-snap-align: start; padding: 8px 10px; }
          .stat .big { font-size: 16px; }
          /* tableau : colonnes serrées, sous-titres masqués */
          .wrap { max-height: calc(100vh - 290px); }
          table { font-size: 13px; }
          th { padding: 8px 4px; font-size: 13px; }
          th small { display: none; }
          th.day, td.day { padding: 6px 6px; font-size: 13px; }
          td { padding: 6px 4px; height: 34px; }
          .chip { font-size: 11px; padding: 2px 7px; }
          .wrap.fit th { font-size: 12px; padding: 8px 2px; }
          .wrap.fit td { padding: 6px 2px; }
          .mark { width: 26px; height: 26px; }
          /* fenêtre du jour : panneau qui monte du bas, pleine largeur, boutons de 44 px */
          .overlay { align-items: flex-end; padding: 0; }
          .sheet { width: 100%; border-radius: 18px 18px 0 0; max-height: 88vh;
                   padding-bottom: env(safe-area-inset-bottom); }
          .sheet.opening { animation: monte .18s ease-out; }
          .sheet header .long { display: none; }
          .sheet header .short { display: inline; }
          .sheet .grip { display: block; width: 40px; height: 5px; border-radius: 3px; background: var(--divider-color, #ccc); margin: 8px auto 0; }
          .sheet header { padding: 10px 12px; }
          .sheet header button { min-width: 44px; min-height: 30px; text-align: center; }
          .seg button, .presets button, .qty button, .sheet footer button { min-height: 30px; padding: 7px 12px; }
          .seg button { padding: 10px 8px; }
          .sheet .qty input { width: 90px; padding: 9px 10px; }
          .sheet footer button { flex: 1; text-align: center; }
        }
        @keyframes monte { from { transform: translateY(40px); opacity: .6; } to { transform: none; opacity: 1; } }

        @container (min-width: 720px) {
          .body, .head, .tools { padding: 0 8px; }
          .title { font-size: 24px; }
          .nav b { min-width: 170px; font-size: 18px; }
          table { font-size: 15px; }
          th { padding: 12px 10px; font-size: 15px; }
          th small { font-size: 12px; }
          td { padding: 9px 12px; height: 36px; }
          th.day, td.day { padding: 9px 14px; min-width: 90px; }
          .mark { width: 30px; height: 30px; }
          .chk { width: 38px; height: 38px; font-size: 18px; }
          .qty input { width: 84px; padding: 7px 8px; }
          .chip { font-size: 13px; padding: 4px 11px; }
          .stats { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
          .stat { padding: 12px 14px; font-size: 13px; }
          .stat .big { font-size: 21px; }
        }
        @container (min-width: 1050px) {
          .layout { grid-template-columns: 300px minmax(0, 1fr); align-items: start; }
          .stats { grid-template-columns: 1fr; position: sticky; top: 0; }
          .wrap { max-height: calc(100vh - 250px); min-height: 420px; }
        }
      </style>
      <ha-card>
        <div class="head">
          <div class="title"><ha-icon icon="mdi:calendar-check"></ha-icon><span class="who">Routines</span></div>
          <div class="nav"><span class="grp"><button class="prev" title="Mois précédent">◀</button><b class="month"></b><button class="next" title="Mois suivant">▶</button></span>
            <span class="grp"><button class="today-btn">Aujourd'hui</button><span class="edit-slot"></span></span></div>
        </div>
        <div class="tools"></div>
        <div class="msg"></div>
        <div class="body"></div>
        <div class="day-layer"></div>
      </ha-card>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    this._el = { who: $(".who"), month: $(".month"), msg: $(".msg"), body: $(".body"), tools: $(".tools"), layer: $(".day-layer"), edit: $(".edit-slot") };
    $(".prev").onclick = () => this._go(-1);
    $(".next").onclick = () => this._go(1);
    $(".today-btn").onclick = () => { const n = new Date(); this._y = n.getFullYear(); this._m = n.getMonth() + 1; this._scrolled = ""; this._form = null; this._day = null; this._refresh(); };
    for (const zone of [this._el.body, this._el.tools, this._el.layer, this._el.edit]) {
      zone.addEventListener("click", (e) => this._onClick(e));
      zone.addEventListener("change", (e) => this._onChange(e));
    }
    this._el.body.addEventListener("submit", (e) => { e.preventDefault(); this._submitForm(); });
    this._paint();
  }

  _stats(d, elapsed) {
    return d.routines.map((r) => {
      const entries = Object.entries(r.jours).filter(([j]) => Number(j) <= (elapsed || d.jours));
      let main = "", sub = "";
      if (r.type === "case") {
        const yes = entries.filter(([, v]) => v === "oui").length, no = entries.filter(([, v]) => v === "non").length;
        main = `${yes} / ${elapsed || d.jours} jours`;
        sub = (elapsed ? `${Math.round((yes / elapsed) * 100)} %` : "") + (no ? ` · ${no} ✗` : "");
      } else if (r.type === "quantite") {
        const total = entries.reduce((s, [, v]) => s + (v || 0), 0);
        const u = r.unite || "";
        main = `${num(total, 1)} ${u} au total`;
        const avg = elapsed ? total / elapsed : 0;
        const hit = r.objectif ? entries.filter(([, v]) => v >= r.objectif).length : null;
        sub = `moy. ${num(avg, 2)} ${u}/jour` + (hit != null ? ` · objectif atteint ${hit}/${elapsed || d.jours} j` : "");
      } else {
        const all = entries.flatMap(([, v]) => v);
        const by = {};
        all.forEach((s) => (by[s] = (by[s] || 0) + 1));
        main = `${all.length} séance${all.length > 1 ? "s" : ""} · ${entries.length} jour${entries.length > 1 ? "s" : ""}`;
        sub = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)} ${n}`).join(" · ");
      }
      return `<div class="stat"><b>${esc(r.nom)}</b><span class="big">${main}</span><br>${sub}</div>`;
    }).join("");
  }

  // Cellule en vue lecture : seulement le résultat
  _cellView(r, j) {
    const v = r.jours[j];
    if (r.type === "case") return v ? `<span class="mark ${v}">${v === "oui" ? "✓" : "✗"}</span>` : "";
    if (r.type === "quantite") {
      return v != null ? `<span class="val ${r.objectif && v >= r.objectif ? "ok" : ""}">${num(v)} ${esc(r.unite || "")}</span>` : `<span class="dash">—</span>`;
    }
    const list = Array.isArray(v) ? v : [];
    return list.length ? `<span class="chips">${list.map((s) => `<span class="chip">${esc(s)}</span>`).join("")}</span>` : "";
  }

  // Cellule en mode Modifier : saisie directe
  _cellEdit(r, j) {
    const v = r.jours[j];
    if (r.type === "case") {
      return `<button class="chk ${v || ""}" data-act="cycle" data-rid="${r.id}" data-day="${j}"
        aria-label="${esc(r.nom)} le ${j}">${v === "oui" ? "✓" : v === "non" ? "✗" : ""}</button>`;
    }
    if (r.type === "quantite") {
      const ok = r.objectif && v >= r.objectif;
      return `<span class="qty"><input type="text" inputmode="decimal" autocomplete="off" value="${v == null ? "" : num(v)}" placeholder="—"
        class="${ok ? "ok" : ""}" data-rid="${r.id}" data-day="${j}" aria-label="${esc(r.nom)} le ${j}">
        <small>${esc(r.unite || "")}</small></span>`;
    }
    const list = Array.isArray(v) ? v : [];
    return `<div class="sess">${list.map((s, i) => `<button class="chip" data-act="rmsess" data-rid="${r.id}" data-day="${j}" data-i="${i}">${esc(s)}</button>`).join("")}
      <select data-act="addsess" data-rid="${r.id}" data-day="${j}" aria-label="Ajouter une séance le ${j}">
        <option value="">＋</option>${r.presets.map((p) => `<option>${esc(p)}</option>`).join("")}</select></div>`;
  }

  _formHtml() {
    const f = this._form;
    const r = f.mode === "edit" ? this._routine(f.id) : null;
    const type = f.type || (r ? r.type : "case");
    return `<form>
      <h3>${r ? `Modifier « ${esc(r.nom)} »` : "Nouvelle routine"}</h3>
      <label>Nom<input name="nom" value="${esc(r ? r.nom : "")}" maxlength="80" required placeholder="ex. Sport, Hydratation, Lecture"></label>
      <label>Type<select name="type">
        ${Object.entries(TYPE_LABEL).map(([k, l]) => `<option value="${k}" ${k === type ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      ${r && type !== r.type ? `<div class="hint" style="color:var(--error-color,#db4437)">⚠️ Changer de type efface les saisies de cette routine pour ce mois.</div>` : ""}
      ${type === "quantite" ? `<div class="row"><label>Unité<input name="unite" value="${esc(r && r.type === "quantite" ? r.unite || "" : "L")}" maxlength="10"></label>
        <label>Objectif par jour<input name="objectif" type="number" step="0.25" min="0" value="${r?.objectif ?? ""}" placeholder="ex. 2"></label></div>` : ""}
      ${type === "seances" ? `<label>Presets (séparés par des virgules)<input name="presets" value="${esc(r && r.type === "seances" ? r.presets.join(", ") : "")}"
        placeholder="CrossFit, Rugby, RPM"></label>` : ""}
      <div class="btns"><button class="primary" data-act="save">${r ? "Enregistrer" : "Ajouter"}</button>
        <button data-act="cancel">Annuler</button>
        ${r ? `<button class="danger" data-act="delroutine">Supprimer la routine</button>` : ""}</div>
    </form>`;
  }

  // Petit formulaire d'un preset à réglages (Tapis : durée, vitesse, inclinaison)
  _paramsHtml(r, j) {
    const p = this._params, champs = PARAMS[plain(p.preset)];
    return `<div class="params" style="grid-template-columns: repeat(${champs.length}, minmax(0, 1fr))">${champs.map((c) => `<label>${c.label}<span><input type="number" inputmode="decimal" name="${c.k}"
        min="0" max="${c.max}" step="${c.step}" value="${c.def}" ${c.option ? 'placeholder="facultatif"' : ""}><small>${c.unite}</small></span></label>`).join("")}
      <div class="btns"><button class="primary" data-act="addparams" data-rid="${r.id}" data-day="${j}">Ajouter ${esc(p.preset)}</button>
        <button data-act="cancelparams">Annuler</button></div></div>`;
  }

  _dayTitle(j) {
    const d = this._detail;
    const wd = new Date(d.annee, d.mois - 1, j).getDay();
    return `${cap(WD_LONG[wd])} ${j} ${MONTHS[d.mois - 1]}`;
  }

  _sheetHtml() {
    const d = this._detail, j = this._day;
    const items = d.routines.map((r) => {
      const v = r.jours[j];
      let ctrl = "";
      if (r.type === "case") {
        ctrl = `<div class="seg"><button class="${v === "oui" ? "on-oui" : ""}" data-act="setcase" data-v="oui" data-rid="${r.id}" data-day="${j}">✓ Oui</button>
          <button class="${v === "non" ? "on-non" : ""}" data-act="setcase" data-v="non" data-rid="${r.id}" data-day="${j}">✗ Non</button>
          <button data-act="setcase" data-v="" data-rid="${r.id}" data-day="${j}">Effacer</button></div>`;
      } else if (r.type === "quantite") {
        const ok = r.objectif && v >= r.objectif;
        ctrl = `<div class="qty"><input type="text" inputmode="decimal" autocomplete="off" value="${v == null ? "" : num(v)}" placeholder="—" class="${ok ? "ok" : ""}"
            data-rid="${r.id}" data-day="${j}"><small>${esc(r.unite || "")}</small>
          <button data-act="inc" data-step="0.25" data-rid="${r.id}" data-day="${j}">+0,25</button>
          <button data-act="inc" data-step="0.5" data-rid="${r.id}" data-day="${j}">+0,5</button>
          <button data-act="clearqty" data-rid="${r.id}" data-day="${j}">Effacer</button></div>`;
      } else {
        const list = Array.isArray(v) ? v : [];
        ctrl = `<div class="chips" style="justify-content:flex-start">${list.length ? list.map((s, i) => `<button class="chip" data-act="rmsess" data-rid="${r.id}" data-day="${j}" data-i="${i}">${esc(s)}</button>`).join("")
            : `<span class="hint">Aucune séance</span>`}</div>
          <div class="presets">${r.presets.map((p) => `<button data-act="addpreset" data-p="${esc(p)}" data-rid="${r.id}" data-day="${j}">＋ ${esc(p)}</button>`).join("")}</div>
          ${this._params && this._params.rid === r.id ? this._paramsHtml(r, j) : ""}`;
      }
      const goal = r.type === "quantite" && r.objectif ? `objectif ${num(r.objectif)} ${esc(r.unite || "")}` : "";
      return `<div class="item"><div class="name">${esc(r.nom)}<small>${goal}</small></div>${ctrl}</div>`;
    }).join("");
    const opening = this._sheetDay !== j;      // animer seulement à l'ouverture ou au changement de jour
    this._sheetDay = j;
    const wdShort = WD[new Date(d.annee, d.mois - 1, j).getDay()];
    return `<div class="overlay" data-act="closeday"><div class="sheet ${opening ? "opening" : ""}" role="dialog" aria-label="${this._dayTitle(j)}">
      <div class="grip"></div><header><button data-act="dayprev" ${j <= 1 ? 'style="visibility:hidden"' : ""}>◀</button><b><span class="long">${this._dayTitle(j)}</span><span class="short">${cap(wdShort)} ${j} ${MONTHS_SHORT[d.mois - 1]}</span></b>
        <button data-act="daynext" ${j >= d.jours ? 'style="visibility:hidden"' : ""}>▶</button><button data-act="closeday">✕</button></header>
      ${items || `<div class="item hint">Aucune routine : passe en mode « ✏️ Modifier » pour en ajouter.</div>`}
      <footer><button class="primary" data-act="closeday">Terminé</button></footer></div></div>`;
  }

  _paint() {
    if (!this._el) return;
    this._paintName();
    const mois = cap(MONTHS[this._m - 1]);
    this._el.month.innerHTML = `<span class="long">${mois} ${this._y}</span><span class="court">${cap(MONTHS_SHORT[this._m - 1])} ${this._y}</span>`;
    this._el.msg.textContent = this._msg;
    const d = this._detail;
    this._el.edit.innerHTML = d ? `<button class="${this._edit ? "editing" : ""}" data-act="toggleedit">${this._edit ? "✓ Terminé" : "✏️ Modifier"}</button>` : "";
    this._el.tools.innerHTML = d && this._edit ? `
      ${this._edit ? `<button class="primary" data-act="add">＋ Nouvelle routine</button>` : ""}
      ${this._edit ? `<span class="hint">Saisie directe dans le tableau · appuie sur le nom d'une routine pour la modifier</span>` : ""}` : "";
    if (!d) {
      this._el.layer.innerHTML = "";
      const prev = this._months.find((x) => x.annee * 12 + x.mois < this._y * 12 + this._m);
      this._el.body.innerHTML = `<div class="empty"><p>Pas encore de tableau pour <b>${MONTHS[this._m - 1]} ${this._y}</b>.</p>
        ${prev && prev.routines ? `<label class="copy"><input type="checkbox" class="copyprev" checked>
          Reprendre les ${prev.routines} routine${prev.routines > 1 ? "s" : ""} de ${MONTHS[prev.mois - 1]} ${prev.annee}</label><br>` : ""}
        <button class="primary" data-act="create">Créer le mois</button></div>`;
      return;
    }
    const now = new Date();
    const isCurrent = now.getFullYear() === d.annee && now.getMonth() + 1 === d.mois;
    const isPast = d.annee * 12 + d.mois < now.getFullYear() * 12 + now.getMonth() + 1;
    const today = isCurrent ? now.getDate() : 0;
    const elapsed = isCurrent ? today : isPast ? d.jours : 0;
    const days = Array.from({ length: d.jours }, (_, i) => i + 1);
    const wd = (j) => new Date(d.annee, d.mois - 1, j).getDay();
    const head = `<tr><th class="day">Jour</th>${d.routines.map((r) => `<th class="${this._edit ? "editable" : ""}" ${this._edit ? `data-act="edit" data-rid="${r.id}" title="Modifier la routine"` : ""}>
      ${esc(r.nom)}${this._edit ? " ✏️" : ""}<small>${r.type === "quantite" && r.objectif ? `objectif ${num(r.objectif)} ${esc(r.unite || "")}` :
        r.type === "seances" ? r.presets.map(esc).join(" · ") : ""}</small></th>`).join("")}</tr>`;
    const rows = days.map((j) => {
      const cls = [wd(j) === 0 || wd(j) === 6 ? "we" : "", j === today ? "today" : "", isCurrent && j > today ? "future" : "", this._edit ? "" : "read"].join(" ");
      return `<tr class="${cls}" ${this._edit ? "" : `data-act="openday" data-day="${j}"`} ${j === today ? 'id="today"' : ""}><td class="day">${WD[wd(j)]} ${j}</td>
        ${d.routines.map((r) => `<td>${this._edit ? this._cellEdit(r, j) : this._cellView(r, j)}</td>`).join("")}</tr>`;
    }).join("");
    const wrap = this._el.body.querySelector(".wrap");
    const keepScroll = wrap ? [wrap.scrollTop, wrap.scrollLeft] : null;
    this._el.body.innerHTML = `
      ${this._form ? this._formHtml() : ""}
      ${d.routines.length ? `<div class="layout"><div class="stats">${this._stats(d, elapsed)}</div>
        <div class="wrap${this._edit ? "" : " fit"}"><table lang="fr"><thead>${head}</thead><tbody>${rows}</tbody></table></div></div>` :
        `<div class="empty"><p>Pas encore de routine. Passe en mode « ✏️ Modifier » puis « ＋ Nouvelle routine » :
          une case à cocher (Lecture), une quantité (Hydratation en L) ou des séances avec presets (Sport : CrossFit, Rugby, RPM).</p></div>`}
      ${this._edit ? `<div class="bottom"><button class="danger" data-act="delmonth">Supprimer ce mois</button></div>` : ""}`;
    const w = this._el.body.querySelector(".wrap");
    if (w && keepScroll) [w.scrollTop, w.scrollLeft] = keepScroll;       // garder la position après une saisie
    if (w && today && this._scrolled !== `${d.id}`) {                    // premier affichage : aller à aujourd'hui
      this._scrolled = `${d.id}`;
      const row = this._el.body.querySelector("#today");
      if (row) w.scrollTop = Math.max(0, row.offsetTop - w.clientHeight / 2);
    }
    if (!this._day) this._sheetDay = null;
    this._el.layer.innerHTML = this._day ? this._sheetHtml() : "";
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  async _submitForm() {
    const form = this._el.body.querySelector("form");
    const data = Object.fromEntries(new FormData(form).entries());
    const body = { nom: data.nom };
    if ("unite" in data) body.unite = data.unite;
    if ("objectif" in data) body.objectif = data.objectif === "" ? null : data.objectif;
    if ("presets" in data) body.presets = data.presets;
    if (this._form.mode === "add") {
      body.type = data.type || this._form.type || "case";
      await this._do(async () => { this._detail = await this._api("POST", `/mois/${this._detail.id}/routines`, body); this._form = null; });
    } else {
      const r = this._routine(this._form.id);
      if (data.type && data.type !== r.type) {
        if (!confirm(`Changer « ${r.nom} » en « ${TYPE_LABEL[data.type]} » ? Ses saisies de ce mois seront effacées.`)) return;
        body.type = data.type;
      }
      await this._do(async () => { this._detail = await this._api("PATCH", `/routines/${this._form.id}`, body); this._form = null; });
    }
  }

  async _onChange(e) {
    const t = e.target;
    if (t.matches("form select[name=type]")) {      // le formulaire s'adapte au type choisi
      const nom = this._el.body.querySelector("form input[name=nom]").value;
      this._form = { ...this._form, type: t.value };
      this._paint();
      this._el.body.querySelector("form input[name=nom]").value = nom;
      return;
    }
    const r = this._routine(t.dataset.rid);
    if (!r) return;
    const day = Number(t.dataset.day);
    if (t.matches(".qty input")) {
      const raw = t.value.trim().replace(",", ".");
      const v = raw === "" ? null : Number(raw);
      if (v != null && (Number.isNaN(v) || v < 0)) { this._msg = "Quantité invalide (ex. 1,5)"; this._paint(); return; }
      await this._save(r, day, { valeur: v }, v || null);
    } else if (t.matches("select[data-act=addsess]") && t.value && PARAMS[plain(t.value)]) {
      this._params = { rid: r.id, preset: t.value };      // preset à réglages : la fenêtre du jour demande les valeurs
      this._day = day; this._paint();
    } else if (t.matches("select[data-act=addsess]") && t.value) {
      const list = [...(r.jours[day] || []), t.value];
      await this._save(r, day, { seances: list }, list);
    }
  }

  async _onClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el || el.tagName === "SELECT") return;
    const act = el.dataset.act;
    if (act === "closeday" && el.classList.contains("overlay") && e.target !== el) return;   // clic dans la fenêtre
    const r = this._routine(el.dataset.rid);
    const day = Number(el.dataset.day);
    switch (act) {
      case "create": {
        const copier = this._el.body.querySelector(".copyprev")?.checked ?? false;
        await this._do(async () => {
          this._detail = await this._api("POST", "/mois", { annee: this._y, mois: this._m, copier });
          this._months = (await this._api("GET", "/mois")).mois;
        });
        break;
      }
      case "toggleedit": this._edit = !this._edit; this._form = null; this._paint(); break;
      case "add": this._form = { mode: "add", type: "case" }; this._paint(); this._el.body.querySelector("form input[name=nom]")?.focus(); break;
      case "edit": this._form = { mode: "edit", id: el.dataset.rid }; this._paint(); this._el.body.scrollIntoView?.({ block: "start", behavior: "smooth" }); break;
      case "cancel": e.preventDefault(); this._form = null; this._paint(); break;
      case "save": e.preventDefault(); await this._submitForm(); break;
      case "delroutine": {
        e.preventDefault();
        const rr = this._routine(this._form.id);
        if (confirm(`Supprimer la routine « ${rr.nom} » et toutes ses saisies de ce mois ?`)) {
          await this._do(async () => { this._detail = await this._api("DELETE", `/routines/${rr.id}`); this._form = null; });
        }
        break;
      }
      case "openday": this._day = day; this._paint(); break;
      case "closeday": this._day = null; this._params = null; this._paint(); break;
      case "dayprev": this._day = Math.max(1, this._day - 1); this._params = null; this._paint(); break;
      case "daynext": this._day = Math.min(this._detail.jours, this._day + 1); this._params = null; this._paint(); break;
      case "cycle": {                                  // ✓ → ✗ → vide
        const next = NEXT_STATE[r.jours[day]];
        await this._save(r, day, { etat: next }, next);
        break;
      }
      case "setcase": {
        const v = el.dataset.v || null;
        await this._save(r, day, { etat: v }, v);
        break;
      }
      case "inc": {
        const v = Math.round(((r.jours[day] || 0) + Number(el.dataset.step || 0.25)) * 100) / 100;
        await this._save(r, day, { valeur: v }, v);
        break;
      }
      case "clearqty": await this._save(r, day, { valeur: null }, null); break;
      case "addpreset": {
        if (PARAMS[plain(el.dataset.p)]) { this._params = { rid: r.id, preset: el.dataset.p }; this._paint(); break; }
        const list = [...(r.jours[day] || []), el.dataset.p];
        await this._save(r, day, { seances: list }, list);
        break;
      }
      case "cancelparams": this._params = null; this._paint(); break;
      case "addparams": {
        const box = el.closest(".params"), champs = PARAMS[plain(this._params.preset)];
        const v = {};
        for (const c of champs) {
          const raw = String(box.querySelector(`input[name=${c.k}]`).value).trim().replace(",", ".");
          if (c.option && (raw === "" || Number(raw) === 0)) continue;     // champ facultatif laissé vide
          const x = raw === "" ? NaN : Number(raw);
          if (!Number.isFinite(x) || x < 0 || x > c.max) { this._msg = `${c.label} invalide (0 à ${c.max} ${c.unite})`; this._paint(); return; }
          v[c.k] = x;
        }
        const label = [this._params.preset, ...champs.filter((c) => c.k in v).map((c) => `${num(v[c.k], 1)} ${c.unite}`)].join(" · ");
        this._params = null;
        const list = [...(r.jours[day] || []), label];
        await this._save(r, day, { seances: list }, list);
        break;
      }
      case "rmsess": {
        const list = [...(r.jours[day] || [])];
        list.splice(Number(el.dataset.i), 1);
        await this._save(r, day, { seances: list }, list);
        break;
      }
      case "delmonth":
        if (confirm(`Supprimer tout le tableau de ${MONTHS[this._m - 1]} ${this._y} ? Cette action est définitive.`)) {
          await this._do(async () => { await this._api("DELETE", `/mois/${this._detail.id}`); this._detail = null; this._edit = false; });
          this._refresh();
        }
        break;
      default:
    }
  }
}

customElements.define("routines-card", RoutinesCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "routines-card", name: "Routines", description: "Suivi mensuel des routines" });
