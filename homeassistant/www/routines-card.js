/*
 * routines-card — suivi mensuel des routines, propre à chaque utilisateur Home Assistant.
 * Un tableau par mois : une ligne par routine, une case par jour. Données : service « routines »
 * (SQLite sur le serveur), accès avec la session Home Assistant.
 *
 *   type: custom:routines-card
 *   api: …/api     # par défaut : https://<hôte>:8447/api en HTTPS, http://<hôte>:8098/api en HTTP
 */

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const DAYS = ["D", "L", "M", "M", "J", "V", "S"];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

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
    if (first) this._refresh();
  }

  getCardSize() { return 10; }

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
    this._refresh();
  }

  async _do(fn) {
    try { await fn(); this._msg = ""; } catch (e) { this._msg = `Erreur : ${e.message}`; }
    this._paint();
  }

  // ── Rendu ────────────────────────────────────────────────────────────────

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { padding: 16px; max-width: 1400px; margin: 0 auto; }
        .head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: space-between; margin-bottom: 12px; }
        .title { font-size: 22px; font-weight: 600; display: flex; gap: 8px; align-items: center; }
        .nav { display: flex; align-items: center; gap: 6px; }
        .nav b { min-width: 150px; text-align: center; font-size: 17px; }
        button { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 8px; background: var(--secondary-background-color, #eee); font-size: 14px; }
        button.primary { background: var(--primary-color, #03a9f4); color: #fff; }
        button.icon { padding: 2px 6px; background: none; opacity: .55; }
        button.icon:hover { opacity: 1; }
        .msg { color: var(--error-color, #db4437); margin: 6px 0; }
        .empty { text-align: center; padding: 30px 10px; color: var(--secondary-text-color); }
        .empty p { margin: 0 0 14px; }
        .wrap { overflow-x: auto; border: 1px solid var(--divider-color, #e0e0e0); border-radius: 10px; }
        table { border-collapse: separate; border-spacing: 0; font-size: 13px; }
        th, td { border-bottom: 1px solid var(--divider-color, #e0e0e0); padding: 0; text-align: center; }
        th { font-weight: 500; color: var(--secondary-text-color); padding: 4px 0; background: var(--card-background-color, #fff); }
        th.d, td.c { min-width: 30px; width: 30px; }
        th.d small { display: block; font-size: 10px; }
        th.we, td.we { background: rgba(127,127,127,.06); }
        th.today { color: var(--primary-color, #03a9f4); font-weight: 700; }
        td.today { background: rgba(3,169,244,.10); }
        .name { position: sticky; left: 0; z-index: 1; background: var(--card-background-color, #fff); text-align: left;
                min-width: 170px; max-width: 240px; padding: 6px 8px; border-right: 1px solid var(--divider-color, #e0e0e0); }
        .name .row { display: flex; align-items: center; gap: 2px; }
        .name span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        td.c button { width: 26px; height: 26px; padding: 0; margin: 2px; display: grid; place-items: center; border-radius: 6px;
                      background: transparent; border: 1px solid var(--divider-color, #ccc); font-size: 15px; }
        td.c button.on { background: #43a047; border-color: #43a047; color: #fff; }
        td.c.future button { opacity: .35; }
        td.pct, th.pct { min-width: 54px; padding: 0 8px; font-weight: 600; position: sticky; right: 0; background: var(--card-background-color, #fff);
                         border-left: 1px solid var(--divider-color, #e0e0e0); }
        tr.total td { color: var(--secondary-text-color); font-size: 12px; padding: 4px 0; border-bottom: 0; }
        .add { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
        .add input { flex: 1; min-width: 180px; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color, #ccc);
                     background: var(--card-background-color, #fff); color: var(--primary-text-color); font: inherit; }
        .foot { display: flex; justify-content: space-between; margin-top: 12px; color: var(--secondary-text-color); font-size: 12px; flex-wrap: wrap; gap: 8px; }
        label.copy { display: inline-flex; gap: 6px; align-items: center; margin-bottom: 14px; }
      </style>
      <ha-card>
        <div class="head">
          <div class="title"><ha-icon icon="mdi:calendar-check"></ha-icon><span class="who">Routines</span></div>
          <div class="nav"><button class="prev" title="Mois précédent">◀</button><b class="month"></b><button class="next" title="Mois suivant">▶</button>
            <button class="today-btn">Aujourd'hui</button></div>
        </div>
        <div class="msg"></div>
        <div class="body"></div>
      </ha-card>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    this._el = { who: $(".who"), month: $(".month"), msg: $(".msg"), body: $(".body") };
    $(".prev").onclick = () => this._go(-1);
    $(".next").onclick = () => this._go(1);
    $(".today-btn").onclick = () => { const n = new Date(); this._y = n.getFullYear(); this._m = n.getMonth() + 1; this._refresh(); };
    this._el.body.addEventListener("click", (e) => this._onClick(e));
    this._el.body.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches(".add input")) this._addRoutine(); });
    this._paint();
  }

  _paint() {
    if (!this._el) return;
    this._el.who.textContent = this._user ? `Routines — ${this._user}` : "Routines";
    this._el.month.textContent = `${cap(MONTHS[this._m - 1])} ${this._y}`;
    this._el.msg.textContent = this._msg;
    const d = this._detail;
    if (!d) {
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
    const cls = (j) => [wd(j) === 0 || wd(j) === 6 ? "we" : "", j === today ? "today" : "", isCurrent && j > today ? "future" : ""].join(" ");
    const head = `<tr><th class="name">Routine</th>${days.map((j) => `<th class="d ${cls(j)}">${j}<small>${DAYS[wd(j)]}</small></th>`).join("")}<th class="pct">%</th></tr>`;
    const rows = d.routines.map((r) => {
      const set = new Set(r.faits);
      const doneElapsed = r.faits.filter((j) => j <= (elapsed || d.jours)).length;
      const pct = elapsed ? Math.round((doneElapsed / elapsed) * 100) : null;
      return `<tr data-rid="${r.id}"><td class="name"><div class="row"><span title="${esc(r.nom)}">${esc(r.nom)}</span>
          <button class="icon" data-act="rename" title="Renommer">✏️</button><button class="icon" data-act="del" title="Supprimer">🗑</button></div></td>
        ${days.map((j) => `<td class="c ${cls(j)}"><button class="${set.has(j) ? "on" : ""}" data-act="tick" data-day="${j}"
          aria-label="${esc(r.nom)}, ${j} ${MONTHS[d.mois - 1]}" aria-pressed="${set.has(j)}">${set.has(j) ? "✓" : ""}</button></td>`).join("")}
        <td class="pct">${pct == null ? "—" : `${pct} %`}</td></tr>`;
    }).join("");
    const totals = d.routines.length ? `<tr class="total"><td class="name">Faites ce jour</td>${days.map((j) => {
      const n = d.routines.filter((r) => r.faits.includes(j)).length;
      return `<td class="${cls(j)}">${n ? `${n}/${d.routines.length}` : ""}</td>`;
    }).join("")}<td class="pct"></td></tr>` : "";
    const all = d.routines.reduce((s, r) => s + r.faits.filter((j) => j <= (elapsed || d.jours)).length, 0);
    const global = elapsed && d.routines.length ? Math.round((all / (elapsed * d.routines.length)) * 100) : null;
    this._el.body.innerHTML = `
      ${d.routines.length ? `<div class="wrap"><table>${head}${rows}${totals}</table></div>` :
        `<div class="empty"><p>Ajoute ta première routine ci-dessous (ex. « Sport », « Lire 20 min », « Méditation »).</p></div>`}
      <div class="add"><input placeholder="Nouvelle routine…" maxlength="80"><button class="primary" data-act="add">Ajouter</button></div>
      <div class="foot"><span>${global == null ? "" : `Réussite du mois${isCurrent ? " jusqu'à aujourd'hui" : ""} : <b>${global} %</b>`}</span>
        <button data-act="delmonth">Supprimer ce mois</button></div>`;
    // faire défiler jusqu'au jour courant
    const t = this._el.body.querySelector("th.today");
    if (t) { const w = this._el.body.querySelector(".wrap"); w.scrollLeft = Math.max(0, t.offsetLeft - w.clientWidth / 2); }
  }

  async _addRoutine() {
    const input = this._el.body.querySelector(".add input");
    const nom = input.value.trim();
    if (!nom) return;
    await this._do(async () => { this._detail = await this._api("POST", `/mois/${this._detail.id}/routines`, { nom }); });
    this._el.body.querySelector(".add input")?.focus();
  }

  async _onClick(e) {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const rid = btn.closest("tr")?.dataset.rid;
    if (act === "create") {
      const copier = this._el.body.querySelector(".copyprev")?.checked ?? false;
      await this._do(async () => {
        this._detail = await this._api("POST", "/mois", { annee: this._y, mois: this._m, copier });
        this._months = (await this._api("GET", "/mois")).mois;
      });
    } else if (act === "add") {
      await this._addRoutine();
    } else if (act === "tick") {
      const day = Number(btn.dataset.day);
      const r = this._detail.routines.find((x) => String(x.id) === rid);
      const on = !r.faits.includes(day);
      r.faits = on ? [...r.faits, day].sort((a, b) => a - b) : r.faits.filter((j) => j !== day);   // affichage immédiat
      this._paint();
      try {
        await this._api("PUT", `/routines/${rid}/jours/${day}`, { fait: on });
      } catch (err) {
        r.faits = on ? r.faits.filter((j) => j !== day) : [...r.faits, day];   // annulation si échec
        this._msg = `Erreur : ${err.message}`;
        this._paint();
      }
    } else if (act === "rename") {
      const r = this._detail.routines.find((x) => String(x.id) === rid);
      const nom = prompt("Nouveau nom de la routine :", r.nom);
      if (nom && nom.trim() && nom.trim() !== r.nom) {
        await this._do(async () => { this._detail = await this._api("PATCH", `/routines/${rid}`, { nom: nom.trim() }); });
      }
    } else if (act === "del") {
      const r = this._detail.routines.find((x) => String(x.id) === rid);
      if (confirm(`Supprimer la routine « ${r.nom} » et ses cases cochées de ce mois ?`)) {
        await this._do(async () => { this._detail = await this._api("DELETE", `/routines/${rid}`); });
      }
    } else if (act === "delmonth") {
      if (confirm(`Supprimer tout le tableau de ${MONTHS[this._m - 1]} ${this._y} ? Cette action est définitive.`)) {
        await this._do(async () => { await this._api("DELETE", `/mois/${this._detail.id}`); this._detail = null; });
        this._refresh();
      }
    }
  }
}

customElements.define("routines-card", RoutinesCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "routines-card", name: "Routines", description: "Suivi mensuel des routines" });
