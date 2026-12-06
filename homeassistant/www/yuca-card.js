/*
 * yuca-card — Yuca Maison dans Home Assistant : scanner un produit (photo du code-barres) pour voir
 * son score sur 100, ajouter un produit à la base (code-barres + tableau nutritionnel lu par OCR),
 * parcourir la base. Mêmes données et même calcul que le bot Discord YUCA (API « yuca-api »).
 *
 *   type: custom:yuca-card
 *   api: …/api     # par défaut : https://<hôte>:8448/api en HTTPS, http://<hôte>:8099/api en HTTP
 */

const FIELDS = [
  ["energy_kcal", "Énergie", "kcal"], ["sugars_g", "Sucres", "g"], ["saturated_fat_g", "Graisses saturées", "g"],
  ["salt_g", "Sel", "g"], ["fibers_g", "Fibres", "g"], ["proteins_g", "Protéines", "g"],
];
const NS_COLORS = { a: "#038141", b: "#85bb2f", c: "#fecb02", d: "#ee8100", e: "#e63e11" };

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const fmt = (v, k) => (v == null ? "—" : String(Math.round(v * (k === "salt_g" ? 1000 : 10)) / (k === "salt_g" ? 1000 : 10)).replace(".", ","));
const scoreColor = (s) => (s >= 75 ? "#2e7d32" : s >= 50 ? "#7cb342" : s >= 25 ? "#fb8c00" : "#e53935");

// Réduit une photo (les photos d'iPhone font 3 à 5 Mo) avant l'envoi
async function shrink(file, max = 2000) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), "image/jpeg", 0.9));
  } catch {
    return file;
  }
}

class YucaCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._tab = "scan";
    this._result = null;      // produit affiché
    this._msg = "";
    this._busy = "";
    this._add = { code: "", nutrition: {}, nom: "", nutriscore: "", bio: false, additifs: "" };
    this._list = [];
  }

  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8448/api` : `http://${host}:8099/api`;
    this._config = { api: def, ...config };
    this._render();
  }

  set hass(hass) { this._hass = hass; }
  getCardSize() { return 10; }

  async _token() {
    const a = this._hass.auth;
    if (a.expired) await a.refreshAccessToken();
    return a.data.access_token;
  }

  async _api(method, path, body, isJson = false) {
    const headers = { Authorization: `Bearer ${await this._token()}` };
    if (body) headers["Content-Type"] = isJson ? "application/json" : "image/jpeg";
    const r = await fetch(`${this._config.api}${path}`, { method, headers, body: isJson ? JSON.stringify(body) : body, cache: "no-store" });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(data.erreur || `HTTP ${r.status}`); e.data = data; e.status = r.status; throw e; }
    return data;
  }

  async _run(label, fn) {
    this._busy = label; this._msg = ""; this._paint();
    try { await fn(); } catch (e) { this._msg = e.message; }
    this._busy = ""; this._paint();
  }

  // ── Rendu ────────────────────────────────────────────────────────────────

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        /* Typographie commune aux pages du homelab */
        :host { font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
        :host { display: block; -webkit-tap-highlight-color: transparent; }
        button, input, select, label { touch-action: manipulation; }
        ha-card { display: block; padding: 16px; max-width: 760px; margin: 0 auto; }
        .head { display: flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 600; margin-bottom: 12px; }
        .head .logo { font-size: 28px; }
        .tabs { display: flex; gap: 6px; background: var(--secondary-background-color, #eee); border-radius: 12px; padding: 4px; margin-bottom: 14px; }
        .tabs button { flex: 1; text-align: center; padding: 10px 6px; border-radius: 9px; background: transparent; }
        .tabs button[aria-pressed="true"] { background: var(--card-background-color, #fff); box-shadow: 0 1px 3px rgba(0,0,0,.15); font-weight: 600; }
        button { all: unset; cursor: pointer; padding: 9px 14px; border-radius: 10px; background: var(--secondary-background-color, #eee); font-size: 15px; box-sizing: border-box; }
        button.primary { background: #2e7d32; color: #fff; font-weight: 600; }
        button.big { display: block; width: 100%; text-align: center; padding: 16px; font-size: 17px; }
        input, select { font: inherit; font-size: 16px; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--divider-color, #ccc);
                        background: var(--card-background-color, #fff); color: var(--primary-text-color); box-sizing: border-box; width: 100%; }
        .row { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
        .row input { flex: 1; }
        .msg { color: var(--error-color, #db4437); margin: 10px 0; }
        .busy { color: var(--secondary-text-color); margin: 10px 0; }
        .hint { color: var(--secondary-text-color); font-size: 13px; }
        .file { display: none; }
        /* Résultat */
        .res { margin-top: 16px; border-top: 1px solid var(--divider-color, #e0e0e0); padding-top: 16px; }
        .top { display: flex; gap: 16px; align-items: center; }
        .ring { --s: 0; --c: #888; width: 96px; height: 96px; border-radius: 50%; flex: none; display: grid; place-items: center;
                background: conic-gradient(var(--c) calc(var(--s) * 1%), var(--divider-color, #e0e0e0) 0); }
        .ring div { width: 78px; height: 78px; border-radius: 50%; background: var(--card-background-color, #fff); display: grid; place-items: center; text-align: center; }
        .ring b { font-size: 28px; line-height: 1; }
        .ring small { font-size: 11px; color: var(--secondary-text-color); }
        .name { font-size: 19px; font-weight: 600; }
        .label { font-weight: 600; font-size: 16px; }
        .meta { color: var(--secondary-text-color); font-size: 13px; margin-top: 4px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        .badge { padding: 2px 8px; border-radius: 999px; background: var(--secondary-background-color, #eee); font-size: 12px; }
        .ns { color: #fff; font-weight: 600; }
        .bars { display: grid; gap: 8px; margin-top: 14px; }
        .bar { display: grid; grid-template-columns: 132px 1fr 44px; gap: 8px; align-items: center; font-size: 14px; }
        .bar .t { height: 8px; border-radius: 4px; background: var(--divider-color, #e0e0e0); overflow: hidden; }
        .bar .t i { display: block; height: 100%; }
        .bar span:last-child { text-align: right; font-variant-numeric: tabular-nums; }
        .cap { margin-top: 10px; padding: 8px 12px; border-radius: 10px; background: rgba(229,57,53,.12); color: #c62828; font-size: 14px; }
        table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 14px; }
        td { padding: 7px 4px; border-bottom: 1px solid var(--divider-color, #eee); }
        td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
        .add { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
        .add span { padding: 3px 9px; border-radius: 999px; font-size: 12px; color: #fff; }
        .r-élevé { background: #e53935; } .r-modéré { background: #fb8c00; } .r-faible { background: #fdd835; color: #333 !important; } .r-sans { background: #43a047; }
        /* Ajout */
        .step { border: 1px solid var(--divider-color, #e0e0e0); border-radius: 12px; padding: 14px; margin-bottom: 12px; }
        .step h3 { margin: 0 0 10px; font-size: 16px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--primary-text-color); }
        .step.done h3::after { content: " ✓"; color: #2e7d32; }
        .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .grid label, .full label { display: grid; gap: 4px; font-size: 13px; color: var(--secondary-text-color); }
        .full { display: grid; gap: 10px; margin-top: 10px; }
        .chk { display: flex; gap: 8px; align-items: center; font-size: 15px; color: var(--primary-text-color); }
        .chk input { width: auto; }
        /* Base */
        .item { display: flex; align-items: center; gap: 10px; padding: 10px 4px; border-bottom: 1px solid var(--divider-color, #eee); cursor: pointer; }
        .item .sc { width: 40px; height: 40px; border-radius: 50%; color: #fff; font-weight: 600; display: grid; place-items: center; flex: none; }
        .item .n { flex: 1; } .item .n small { display: block; color: var(--secondary-text-color); }
        @media (max-width: 500px) { .grid { grid-template-columns: 1fr 1fr; } .bar { grid-template-columns: 128px 1fr 36px; font-size: 13px; } }
      </style>
      <ha-card>
        <div class="head"><span class="logo">🥕</span> Yuca</div>
        <div class="tabs">
          <button data-tab="scan">🔍 Scanner</button><button data-tab="add">➕ Ajouter</button><button data-tab="list">📋 Ma base</button>
        </div>
        <div class="body"></div>
        <input class="file" type="file" accept="image/*" capture="environment">
      </ha-card>`;
    this._el = { body: this.shadowRoot.querySelector(".body"), file: this.shadowRoot.querySelector(".file") };
    this.shadowRoot.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => {
      this._tab = b.dataset.tab; this._msg = ""; if (this._tab === "list") this._loadList(); this._paint();
    }));
    this._el.body.addEventListener("click", (e) => this._onClick(e));
    this._el.body.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input.code")) this._onClick({ target: this._el.body.querySelector("[data-act=lookup]") }); });
    this._el.body.addEventListener("input", (e) => this._onInput(e));
    this._el.file.addEventListener("change", () => this._onFile());
    this._paint();
  }

  _resultHtml(p) {
    const s = p.score;
    const col = scoreColor(s.total);
    const bars = [["Nutrition (60 %)", s.nutrition], ["Additifs (30 %)", s.additifs], ["Bio (10 %)", s.bio]].map(([l, v]) =>
      `<div class="bar"><span>${l}</span><div class="t"><i style="width:${v}%;background:${scoreColor(v)}"></i></div><span>${Math.round(v)}</span></div>`).join("");
    const rows = FIELDS.map(([k, l, u]) => `<tr><td>${l}</td><td>${fmt(p.nutrition[k], k)} ${p.nutrition[k] == null ? "" : u}</td></tr>`).join("");
    const adds = p.additifs.length ? `<div class="add">${p.additifs.map((a) => `<span class="${a.risque.includes("élevé") ? "r-élevé" : a.risque.includes("modéré") ? "r-modéré" : a.risque.includes("faible") ? "r-faible" : "r-sans"}">${esc(a.code)} · ${esc(a.risque)}</span>`).join("")}</div>`
      : `<div class="hint" style="margin-top:10px">Aucun additif connu</div>`;
    return `<div class="res">
      <div class="top"><div class="ring" style="--s:${s.total};--c:${col}"><div><span><b>${s.total}</b><br><small>/ 100</small></span></div></div>
        <div><div class="name">${esc(p.nom)}</div><div class="label" style="color:${col}">${s.label}</div>
          <div class="meta"><span class="badge">${esc(p.code)}</span><span class="badge">${p.origine === "base" ? "📦 Ma base" : "🌍 Open Food Facts"}</span>
            ${p.nutriscore ? `<span class="badge ns" style="background:${NS_COLORS[p.nutriscore] || "#888"}">Nutri-Score ${esc(p.nutriscore.toUpperCase())}</span>` : `<span class="badge">Nutri-Score inconnu</span>`}
            ${p.bio ? `<span class="badge">🌱 Bio</span>` : ""}</div></div></div>
      <div class="bars">${bars}</div>
      ${s.plafonne ? `<div class="cap">⚠️ Note plafonnée à 49 : additif à risque élevé.</div>` : ""}
      ${!p.nutriscore ? `<div class="hint" style="margin-top:8px">Sans Nutri-Score, la partie nutrition compte 0 : renseigne-le à l'ajout si tu le connais.</div>` : ""}
      <table><tr><td colspan="2" style="text-align:left"><b>Pour 100 g / 100 ml</b></td></tr>${rows}</table>
      ${adds}
      ${p.origine !== "base" ? `<div class="row"><button data-act="import">📦 Ajouter à ma base</button></div>` : ""}
    </div>`;
  }

  _paint() {
    if (!this._el) return;
    this.shadowRoot.querySelectorAll(".tabs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === this._tab)));
    const status = `${this._busy ? `<div class="busy">⏳ ${esc(this._busy)}…</div>` : ""}${this._msg ? `<div class="msg">${esc(this._msg)}</div>` : ""}`;
    if (this._tab === "scan") {
      this._el.body.innerHTML = `
        <button class="primary big" data-act="photo" data-for="scan">📷 Scanner un code-barres</button>
        <div class="row"><input class="code" inputmode="numeric" placeholder="ou tape le code-barres" value="${esc(this._typed || "")}">
          <button data-act="lookup">Chercher</button></div>
        <div class="hint" style="margin-top:6px">Photo nette, code-barres bien à plat et en entier.</div>
        ${status}${this._result ? this._resultHtml(this._result) : ""}`;
    } else if (this._tab === "add") {
      const a = this._add;
      const grid = FIELDS.map(([k, l, u]) => `<label>${l} (${u})<input data-f="${k}" inputmode="decimal" value="${a.nutrition[k] == null ? "" : String(a.nutrition[k]).replace(".", ",")}"></label>`).join("");
      this._el.body.innerHTML = `
        <div class="step ${a.code ? "done" : ""}"><h3>1. Code-barres</h3>
          <button data-act="photo" data-for="addcode">📷 Photo du code-barres</button>
          <div class="row"><input data-f="code" inputmode="numeric" placeholder="ou tape-le" value="${esc(a.code)}"><button data-act="checkcode">Vérifier</button></div>
          ${a.info ? `<div class="hint" style="margin-top:8px">${esc(a.info)}</div>` : ""}</div>
        <div class="step ${a.ocr ? "done" : ""}"><h3>2. Tableau nutritionnel</h3>
          <button data-act="photo" data-for="ocr">📷 Photo du tableau</button>
          <div class="hint" style="margin-top:6px">Les valeurs lues remplissent le formulaire : vérifie-les, l'OCR peut se tromper.</div></div>
        <div class="step"><h3>3. Vérifier et enregistrer</h3>
          <div class="full"><label>Nom du produit<input data-f="nom" value="${esc(a.nom)}" placeholder="ex. Yaourt nature"></label></div>
          <div class="grid" style="margin-top:10px">${grid}</div>
          <div class="full">
            <label>Nutri-Score (sur l'emballage, si présent)<select data-f="nutriscore">
              ${["", "a", "b", "c", "d", "e"].map((g) => `<option value="${g}" ${a.nutriscore === g ? "selected" : ""}>${g ? g.toUpperCase() : "Inconnu"}</option>`).join("")}</select></label>
            <label>Additifs (codes E, séparés par des virgules)<input data-f="additifs" value="${esc(a.additifs)}" placeholder="ex. E330, E415"></label>
            <label class="chk"><input type="checkbox" data-f="bio" ${a.bio ? "checked" : ""}> 🌱 Produit bio</label>
            <button class="primary big" data-act="save">Enregistrer le produit</button>
          </div></div>
        ${status}${this._result && this._result._saved ? this._resultHtml(this._result) : ""}`;
    } else {
      this._el.body.innerHTML = `
        <div class="row" style="margin-top:0"><input class="search" placeholder="Chercher un produit…" value="${esc(this._q || "")}"></div>
        ${status}
        <div style="margin-top:8px">${this._list.length ? this._list.map((p) => `<div class="item" data-act="open" data-code="${esc(p.code)}">
          <div class="sc" style="background:${scoreColor(p.score)}">${p.score}</div><div class="n">${esc(p.nom)}<small>${esc(p.code)}</small></div><span>›</span></div>`).join("")
          : `<div class="hint">Aucun produit${this._q ? " pour cette recherche" : " dans la base pour l'instant"}.</div>`}</div>
        ${this._result && this._tab === "list" && this._result._open ? this._resultHtml(this._result) : ""}`;
    }
  }

  // ── Actions ──────────────────────────────────────────────────────────────

  async _loadList() {
    await this._run("Chargement", async () => {
      this._list = (await this._api("GET", `/produits?q=${encodeURIComponent(this._q || "")}`)).produits;
    });
  }

  _onInput(e) {
    const t = e.target;
    if (t.matches("input.code")) this._typed = t.value;
    if (t.matches("input.search")) {
      this._q = t.value;
      clearTimeout(this._deb);
      this._deb = setTimeout(() => this._loadList(), 300);
    }
    const f = t.dataset.f;
    if (!f) return;
    if (f === "bio") this._add.bio = t.checked;
    else if (f === "code" || f === "nom" || f === "nutriscore" || f === "additifs") this._add[f] = t.value.trim ? t.value : t.value;
    else this._add.nutrition[f] = t.value === "" ? null : Number(t.value.replace(",", "."));
  }

  async _onFile() {
    const file = this._el.file.files[0];
    this._el.file.value = "";
    if (!file) return;
    const purpose = this._purpose;
    if (purpose === "scan") {
      await this._run("Lecture du code-barres", async () => {
        try { this._result = await this._api("POST", "/scan", await shrink(file)); }
        catch (e) { this._result = null; throw new Error(e.status === 404 ? `Produit ${e.data.code} inconnu : ajoute-le depuis l'onglet « Ajouter ».` : e.message); }
      });
    } else if (purpose === "addcode") {
      await this._run("Lecture du code-barres", async () => {
        this._add.code = (await this._api("POST", "/code-barres", await shrink(file))).code;
        await this._checkCode();
      });
    } else if (purpose === "ocr") {
      await this._run("Lecture du tableau (OCR)", async () => {
        const r = await this._api("POST", "/ocr", await shrink(file, 2600));
        let n = 0;
        for (const [k] of FIELDS) if (r.nutrition[k] != null) { this._add.nutrition[k] = r.nutrition[k]; n++; }
        this._add.ocr = true;
        this._msg = n ? "" : "Aucune valeur lue : reprends la photo de plus près, ou remplis à la main.";
        if (n) this._add.info = `${n} valeur${n > 1 ? "s" : ""} lue${n > 1 ? "s" : ""} sur 6 : vérifie-les.`;
      });
    }
  }

  async _checkCode() {
    const code = this._add.code.trim();
    if (!/^\d{6,14}$/.test(code)) throw new Error("Code-barres invalide (6 à 14 chiffres).");
    try {
      const p = await this._api("GET", `/produits/${code}`);
      if (p.origine === "base") { this._add.info = `Déjà dans ta base : « ${p.nom} ». Enregistrer le remplacera.`; this._add.remplacer = true; }
      else {   // connu d'Open Food Facts : on pré-remplit
        Object.assign(this._add, { nom: p.nom, nutriscore: p.nutriscore || "", bio: p.bio, nutrition: { ...p.nutrition },
          additifs: p.additifs.map((a) => a.code).join(", "), info: "Trouvé sur Open Food Facts : formulaire pré-rempli, vérifie et enregistre.", source: "off" });
      }
    } catch (e) {
      if (e.status !== 404) throw e;
      this._add.info = "Produit inconnu : prends en photo le tableau nutritionnel.";
    }
  }

  async _onClick(e) {
    const el = e.target.closest?.("[data-act]") || e.target;
    if (!el?.dataset) return;
    switch (el.dataset.act) {
      case "photo": this._purpose = el.dataset.for; this._el.file.click(); break;
      case "lookup": {
        const code = (this._typed || "").trim();
        await this._run("Recherche", async () => {
          try { this._result = await this._api("GET", `/produits/${encodeURIComponent(code)}`); }
          catch (err) { this._result = null; throw new Error(err.status === 404 ? `Produit ${code} inconnu : ajoute-le depuis l'onglet « Ajouter ».` : err.message); }
        });
        break;
      }
      case "checkcode": await this._run("Vérification", () => this._checkCode()); break;
      case "import": {
        const p = this._result;
        Object.assign(this._add, { code: p.code, nom: p.nom, nutriscore: p.nutriscore || "", bio: p.bio, nutrition: { ...p.nutrition },
          additifs: p.additifs.map((a) => a.code).join(", "), source: "off", info: "Repris d'Open Food Facts : vérifie et enregistre." });
        this._tab = "add"; this._paint(); break;
      }
      case "save": {
        const a = this._add;
        await this._run("Enregistrement", async () => {
          const p = await this._api("POST", "/produits", { code: a.code, nom: a.nom, nutrition: a.nutrition, nutriscore: a.nutriscore,
            bio: a.bio, additifs: a.additifs, source: a.ocr ? "ocr" : a.source || "manual", remplacer: a.remplacer }, true);
          this._result = { ...p, _saved: true };
          this._add = { code: "", nutrition: {}, nom: "", nutriscore: "", bio: false, additifs: "" };
          this._msg = "";
        });
        break;
      }
      case "open":
        await this._run("Chargement", async () => { this._result = { ...(await this._api("GET", `/produits/${el.dataset.code}`)), _open: true }; });
        break;
      default:
    }
  }
}

customElements.define("yuca-card", YucaCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "yuca-card", name: "Yuca", description: "Score des produits par code-barres" });
