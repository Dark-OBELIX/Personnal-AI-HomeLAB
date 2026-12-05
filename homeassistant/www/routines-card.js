/*
 * routines-card — suivi mensuel des routines, propre à chaque utilisateur Home Assistant.
 * Vue portrait : une ligne par jour, une colonne par routine. Trois types de routines :
 *   case      ✓ oui / non                      (Lecture, Méditation…)
 *   quantite  nombre avec unité et objectif     (Hydratation : 1,5 L, objectif 2 L)
 *   seances   une ou plusieurs séances par jour, choisies dans des presets (Sport : CrossFit, Rugby…)
 * Données : service « routines » (SQLite sur le serveur), accès avec la session Home Assistant.
 *
 *   type: custom:routines-card
 *   api: …/api     # par défaut : https://<hôte>:8447/api en HTTPS, http://<hôte>:8098/api en HTTP
 */

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const WD = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const TYPE_LABEL = { case: "Case à cocher", quantite: "Quantité", seances: "Séances (presets)" };
const TYPE_ICON = { case: "✓", quantite: "💧", seances: "🏋️" };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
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
    if (first) this._refresh();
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
        :host { display: block; }
        ha-card { display: block; padding: 14px; max-width: 1600px; margin: 0 auto; container-type: inline-size; }
        .head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: space-between; margin-bottom: 10px; }
        .title { font-size: 21px; font-weight: 600; display: flex; gap: 8px; align-items: center; }
        .nav { display: flex; align-items: center; gap: 6px; }
        .nav b { min-width: 130px; text-align: center; font-size: 16px; }
        button { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 8px; background: var(--secondary-background-color, #eee); font-size: 14px; }
        button.primary { background: var(--primary-color, #03a9f4); color: #fff; }
        button.danger { color: var(--error-color, #db4437); }
        .msg { color: var(--error-color, #db4437); margin: 6px 0; }
        .empty { text-align: center; padding: 26px 10px; color: var(--secondary-text-color); }
        .empty p { margin: 0 0 14px; }
        .stats { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 8px; margin-bottom: 12px; }
        .stat { background: var(--secondary-background-color, #f3f3f3); border-radius: 10px; padding: 8px 10px; font-size: 12px; color: var(--secondary-text-color); }
        .stat b { display: block; font-size: 15px; color: var(--primary-text-color); margin-bottom: 2px; }
        .stat .big { font-size: 18px; font-weight: 600; color: var(--primary-text-color); }
        .wrap { max-height: 70vh; overflow: auto; border: 1px solid var(--divider-color, #e0e0e0); border-radius: 10px; }
        table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 14px; }
        .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
        th { position: sticky; top: 0; z-index: 2; background: var(--card-background-color, #fff); font-weight: 600;
             padding: 8px 6px; border-bottom: 2px solid var(--divider-color, #e0e0e0); text-align: center; cursor: pointer; }
        th small { display: block; font-weight: 400; font-size: 11px; color: var(--secondary-text-color); }
        th.day, td.day { position: sticky; left: 0; z-index: 1; background: var(--card-background-color, #fff); text-align: left;
                         white-space: nowrap; padding: 6px 8px; width: 1%; cursor: default; }
        th.day { z-index: 3; }
        td { border-bottom: 1px solid var(--divider-color, #e0e0e0); padding: 4px 6px; text-align: center; vertical-align: middle; }
        tr.we td { background: rgba(127,127,127,.05); }
        tr.we td.day { background: color-mix(in srgb, var(--card-background-color, #fff) 94%, #808080); }
        tr.today td { background: rgba(3,169,244,.10); }
        tr.today td.day { font-weight: 700; color: var(--primary-color, #03a9f4); background: color-mix(in srgb, var(--card-background-color, #fff) 88%, #03a9f4); }
        tr.future td:not(.day) { opacity: .55; }
        .chk { width: 30px; height: 30px; padding: 0; display: inline-grid; place-items: center; border-radius: 8px;
               border: 1px solid var(--divider-color, #ccc); background: transparent; font-size: 16px; }
        .chk.on { background: #43a047; border-color: #43a047; color: #fff; }
        .qty { display: inline-flex; align-items: center; gap: 4px; }
        .qty input { width: 58px; padding: 5px 6px; border-radius: 8px; border: 1px solid var(--divider-color, #ccc); text-align: right;
                     background: var(--card-background-color, #fff); color: var(--primary-text-color); font: inherit; }
        .qty input.ok { border-color: #43a047; background: rgba(67,160,71,.12); }
        .qty small { color: var(--secondary-text-color); }
        .qty button { padding: 4px 8px; font-size: 13px; }
        .sess { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; justify-content: center; }
        .chip { padding: 3px 8px; border-radius: 999px; background: #5e35b1; color: #fff; font-size: 12px; }
        .chip::after { content: " ✕"; opacity: .7; }
        .sess select { padding: 3px 4px; border-radius: 8px; border: 1px dashed var(--divider-color, #bbb); background: transparent;
                       color: var(--primary-text-color); font: inherit; font-size: 13px; max-width: 110px; }
        .bar { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; justify-content: space-between; }
        form { background: var(--secondary-background-color, #f3f3f3); border-radius: 12px; padding: 12px; margin-bottom: 12px; display: grid; gap: 8px; }
        form h3 { margin: 0; font-size: 16px; }
        form label { display: grid; gap: 4px; font-size: 13px; color: var(--secondary-text-color); }
        form input, form select { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color, #ccc);
                                  background: var(--card-background-color, #fff); color: var(--primary-text-color); font: inherit; }
        form .row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        form .btns { display: flex; gap: 8px; flex-wrap: wrap; }
        label.copy { display: inline-flex; gap: 6px; align-items: center; margin-bottom: 14px; }
        .hint { font-size: 12px; color: var(--secondary-text-color); }

        /* Tablette et PC : plus d'air, colonnes qui se partagent la largeur */
        @container (min-width: 720px) {
          .body, .head { padding: 0 8px; }
          .title { font-size: 24px; }
          .nav b { min-width: 170px; font-size: 18px; }
          table { font-size: 15px; }
          th { padding: 12px 10px; font-size: 15px; }
          th small { font-size: 12px; }
          td { padding: 7px 10px; }
          th.day, td.day { padding: 8px 14px; min-width: 90px; }
          .chk { width: 36px; height: 36px; font-size: 18px; }
          .qty input { width: 80px; padding: 7px 8px; }
          .chip { font-size: 13px; padding: 4px 10px; }
          .sess select { max-width: 140px; padding: 4px 6px; }
          .stats { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
          .stat { padding: 10px 14px; font-size: 13px; }
          .stat .big { font-size: 20px; }
          form { padding: 16px; }
          form .row { grid-template-columns: 1fr 1fr; }
        }
        /* Grand écran : statistiques à gauche, tableau à droite sur toute la hauteur */
        @container (min-width: 1050px) {
          .layout { grid-template-columns: 300px minmax(0, 1fr); align-items: start; }
          .stats { grid-template-columns: 1fr; margin-bottom: 0; position: sticky; top: 0; }
          .wrap { max-height: calc(100vh - 230px); min-height: 420px; }
          form { max-width: 720px; }
        }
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
    $(".today-btn").onclick = () => { const n = new Date(); this._y = n.getFullYear(); this._m = n.getMonth() + 1; this._scrolled = ""; this._form = null; this._refresh(); };
    this._el.body.addEventListener("click", (e) => this._onClick(e));
    this._el.body.addEventListener("change", (e) => this._onChange(e));
    this._el.body.addEventListener("submit", (e) => { e.preventDefault(); this._submitForm(); });
    this._paint();
  }

  _stats(d, elapsed) {
    return d.routines.map((r) => {
      const entries = Object.entries(r.jours).filter(([j]) => Number(j) <= (elapsed || d.jours));
      let main = "", sub = "";
      if (r.type === "case") {
        main = `${entries.length} / ${elapsed || d.jours} jours`;
        sub = elapsed ? `${Math.round((entries.length / elapsed) * 100)} %` : "";
      } else if (r.type === "quantite") {
        const total = entries.reduce((s, [, v]) => s + (v || 0), 0);
        const u = r.unite || "";
        main = `${num(total, 1)} ${u} au total`;
        const avg = elapsed ? total / elapsed : 0;
        const hit = r.objectif ? entries.filter(([, v]) => v >= r.objectif).length : null;
        sub = `moy. ${num(avg, 2)} ${u}/jour` + (hit != null ? ` · objectif ${num(r.objectif)} ${u} : ${hit}/${elapsed || d.jours} j` : "");
      } else {
        const all = entries.flatMap(([, v]) => v);
        const by = {};
        all.forEach((s) => (by[s] = (by[s] || 0) + 1));
        main = `${all.length} séance${all.length > 1 ? "s" : ""} · ${entries.length} jour${entries.length > 1 ? "s" : ""}`;
        sub = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${esc(k)} ${n}`).join(" · ");
      }
      return `<div class="stat"><b>${TYPE_ICON[r.type]} ${esc(r.nom)}</b><span class="big">${main}</span><br>${sub}</div>`;
    }).join("");
  }

  _cell(r, j) {
    const v = r.jours[j];
    if (r.type === "case") {
      return `<button class="chk ${v ? "on" : ""}" data-act="tick" data-rid="${r.id}" data-day="${j}" aria-pressed="${Boolean(v)}"
        aria-label="${esc(r.nom)} le ${j}">${v ? "✓" : ""}</button>`;
    }
    if (r.type === "quantite") {
      const ok = r.objectif && v >= r.objectif;
      return `<span class="qty"><input type="number" inputmode="decimal" min="0" step="0.25" value="${v ?? ""}" placeholder="—"
        class="${ok ? "ok" : ""}" data-rid="${r.id}" data-day="${j}" aria-label="${esc(r.nom)} le ${j}">
        <small>${esc(r.unite || "")}</small><button data-act="inc" data-rid="${r.id}" data-day="${j}" title="Ajouter 0,25">+</button></span>`;
    }
    const list = Array.isArray(v) ? v : [];
    return `<div class="sess">${list.map((s, i) => `<button class="chip" data-act="rmsess" data-rid="${r.id}" data-day="${j}" data-i="${i}"
        title="Retirer ${esc(s)}">${esc(s)}</button>`).join("")}
      <select data-act="addsess" data-rid="${r.id}" data-day="${j}" aria-label="Ajouter une séance le ${j}">
        <option value="">＋ séance</option>${r.presets.map((p) => `<option>${esc(p)}</option>`).join("")}</select></div>`;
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
    const head = `<tr><th class="day">Jour</th>${d.routines.map((r) => `<th data-act="edit" data-rid="${r.id}" title="Modifier">
      ${TYPE_ICON[r.type]} ${esc(r.nom)}<small>${r.type === "quantite" && r.objectif ? `objectif ${num(r.objectif)} ${esc(r.unite || "")}` :
        r.type === "seances" ? `${r.presets.length} presets` : "oui / non"} ✏️</small></th>`).join("")}</tr>`;
    const rows = days.map((j) => {
      const cls = [wd(j) === 0 || wd(j) === 6 ? "we" : "", j === today ? "today" : "", isCurrent && j > today ? "future" : ""].join(" ");
      return `<tr class="${cls}" ${j === today ? 'id="today"' : ""}><td class="day">${WD[wd(j)]} ${j}</td>
        ${d.routines.map((r) => `<td>${this._cell(r, j)}</td>`).join("")}</tr>`;
    }).join("");
    this._el.body.innerHTML = `
      ${this._form ? this._formHtml() : ""}
      ${d.routines.length ? `<div class="layout"><div class="stats">${this._stats(d, elapsed)}</div>
        <div class="wrap"><table>${head}${rows}</table></div></div>` :
        `<div class="empty"><p>Ajoute ta première routine : une case à cocher (Lecture), une quantité (Hydratation en L)
          ou des séances avec presets (Sport : CrossFit, Rugby, RPM).</p></div>`}
      <div class="bar"><button class="primary" data-act="add">＋ Nouvelle routine</button>
        <button class="danger" data-act="delmonth">Supprimer ce mois</button></div>`;
    const key = `${d.id}`;
    if (today && this._scrolled !== key) {      // au premier affichage : faire défiler jusqu'à aujourd'hui
      this._scrolled = key;
      const wrap = this._el.body.querySelector(".wrap"), row = this._el.body.querySelector("#today");
      if (wrap && row) wrap.scrollTop = Math.max(0, row.offsetTop - wrap.clientHeight / 2);
    }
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
      const v = t.value === "" ? null : Number(t.value);
      await this._save(r, day, { valeur: v }, v || null);
    } else if (t.matches("select[data-act=addsess]") && t.value) {
      const list = [...(r.jours[day] || []), t.value];
      await this._save(r, day, { seances: list }, list);
    }
  }

  async _onClick(e) {
    const el = e.target.closest("[data-act]");
    if (!el || el.tagName === "SELECT") return;
    const act = el.dataset.act;
    const r = this._routine(el.dataset.rid);
    const day = Number(el.dataset.day);
    if (act === "create") {
      const copier = this._el.body.querySelector(".copyprev")?.checked ?? false;
      await this._do(async () => {
        this._detail = await this._api("POST", "/mois", { annee: this._y, mois: this._m, copier });
        this._months = (await this._api("GET", "/mois")).mois;
      });
    } else if (act === "add") {
      this._form = { mode: "add", type: "case" }; this._paint();
      this._el.body.querySelector("form input[name=nom]")?.focus();
    } else if (act === "edit") {
      this._form = { mode: "edit", id: el.dataset.rid }; this._paint();
      this._el.body.scrollIntoView?.({ block: "start", behavior: "smooth" });
    } else if (act === "cancel") {
      e.preventDefault(); this._form = null; this._paint();
    } else if (act === "save") {
      e.preventDefault(); await this._submitForm();
    } else if (act === "delroutine") {
      e.preventDefault();
      const rr = this._routine(this._form.id);
      if (confirm(`Supprimer la routine « ${rr.nom} » et toutes ses saisies de ce mois ?`)) {
        await this._do(async () => { this._detail = await this._api("DELETE", `/routines/${rr.id}`); this._form = null; });
      }
    } else if (act === "tick") {
      const on = !r.jours[day];
      await this._save(r, day, { fait: on }, on);
    } else if (act === "inc") {
      const v = Math.round(((r.jours[day] || 0) + 0.25) * 100) / 100;
      await this._save(r, day, { valeur: v }, v);
    } else if (act === "rmsess") {
      const list = [...(r.jours[day] || [])];
      list.splice(Number(el.dataset.i), 1);
      await this._save(r, day, { seances: list }, list);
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
