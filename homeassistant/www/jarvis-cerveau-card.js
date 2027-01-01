/*
 * jarvis-cerveau-card — page Jarvis → Cerveau (administrateurs) : le « deuxième cerveau » de Jarvis.
 * Onglets :
 *   Liens           liens envoyés à Jarvis (posts X, articles…) ou idées seules : le serveur lit le lien (posts X par
 *                   l'oEmbed public de X), Haiku en tire un titre, l'idée, des mots-clés ; états nouveau / gardé / fait.
 *                   le bouton message ouvre une conversation Jarvis sur l'idée. Ajout aussi par le raccourci iPhone (Partager) ou
 *                   en disant à Jarvis « garde ce lien ».
 *   To-do Jarvis la liste HA todo.to_do_jarvis (carte listes-board-card, même tableau que la page Listes).
 *   IA              ce qui touche l'IA (liens marqués « ia »).
 *   Outils       outils de chaque agent (maison, Jarvis, Edith, Friday) et MCP branchés.
 *   Jetons       dépenses de l'API Claude (carte jarvis-ia-card, comme Jarvis → IA).
 * Service jarvis : GET /api/cerveau, POST /api/cerveau/liens, POST|DELETE /api/cerveau/liens/<id>, …/relire.
 *
 *   type: custom:jarvis-cerveau-card
 *   api: …/api     # par défaut : https://<hôte>:8451/api en HTTPS, http://<hôte>:8100/api en HTTP
 */

function escC(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const ONGLETS = [
  ["liens", "Liens", "mdi:link-variant"], ["todo", "To-do Jarvis", "mdi:checkbox-marked-outline"], ["ia", "IA", "mdi:creation-outline"],
  ["outils", "Outils", "mdi:toolbox-outline"], ["jetons", "Jetons", "mdi:chart-bar"],
];
const SOURCES = { x: "mdi:alpha-x", web: "mdi:web", note: "mdi:note-text-outline" };
const FILTRES = [["tous", "Tous"], ["nouveau", "Nouveaux"], ["garde", "Gardés"], ["fait", "Faits"]];
const AGENTS = [
  ["maison", "Maison", "local, gratuit"], ["jarvis", "Jarvis · Haiku", "chef d'orchestre"],
  ["edith", "Edith · Sonnet", "discussion, web, fichiers, code"], ["friday", "Friday · Opus", "code et serveur (admins)"],
];
const TODO_JARVIS = { entity: "todo.to_do_jarvis", nom: "To-do Jarvis", icone: "mdi:robot-outline", couleur: "ambre", etats: true, admin: true, jarvis: true };

class JarvisCerveauCard extends HTMLElement {
  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8451/api` : `http://${host}:8100/api`;
    this._config = { api: def, ...config };
    try { this._onglet = localStorage.getItem("cerveau-onglet") || "liens"; } catch (e) { this._onglet = "liens"; }
    this._filtre = "tous";
    this._recherche = "";
    this._d = null;
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (this._todo) this._todo.hass = hass;
    if (this._jetons) this._jetons.hass = hass;
    if (first) { this._construire(); this._charger(); }
  }

  getCardSize() { return 12; }
  connectedCallback() { if (this._hass && !this._attente) this._charger(); }
  disconnectedCallback() { clearTimeout(this._attente); this._attente = null; }

  async _api(methode, chemin, corps) {
    const a = this._hass.auth;
    if (a.expired) await a.refreshAccessToken();
    const r = await fetch(`${this._config.api}${chemin}`, {
      method: methode, cache: "no-store",
      headers: { Authorization: `Bearer ${a.data.access_token}`, ...(corps ? { "Content-Type": "application/json" } : {}) },
      body: corps ? JSON.stringify(corps) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erreur || `HTTP ${r.status}`);
    return d;
  }

  async _charger() {
    clearTimeout(this._attente);
    if (!this._hass?.user?.is_admin) { this._peindre(); return; }
    try { this._d = await this._api("GET", "/cerveau"); this._erreur = ""; }
    catch (e) { this._erreur = `Service Jarvis injoignable (${e.message}).`; }
    this._peindre();
    // un lien en cours de lecture : on revient vite ; sinon toutes les 2 minutes
    const enCours = (this._d?.liens || []).some((l) => l.etat === "en cours");
    if (this.isConnected) this._attente = setTimeout(() => this._charger(), enCours ? 3000 : 120000);
  }

  _construire() {
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; font-family: var(--hl-sans, inherit); }
        ha-card { padding: 0 0 12px; min-height: calc(100vh - 110px); }
        .onglets { display: flex; gap: 4px; padding: 10px 12px 0; flex-wrap: wrap; border-bottom: 1px solid var(--divider-color); }
        .onglets button { border: 0; background: none; color: var(--secondary-text-color); font: inherit; padding: 8px 12px;
                          cursor: pointer; border-bottom: 2px solid transparent; }
        .onglets button.actif { color: var(--primary-text-color); border-bottom-color: var(--primary-color); font-weight: 600; }
        .corps { padding: 12px; }
        .ajout { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
        .ajout input { flex: 1 1 220px; font: inherit; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--divider-color);
                       background: var(--secondary-background-color); color: var(--primary-text-color); min-width: 0; }
        button.bouton { border: 0; border-radius: 10px; padding: 8px 14px; font: inherit; cursor: pointer;
                        background: var(--primary-color); color: var(--text-primary-color, #fff); }
        button.bouton.gris { background: var(--secondary-background-color); color: var(--primary-text-color); border: 1px solid var(--divider-color); }
        .filtres { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; align-items: center; }
        .puce { border: 1px solid var(--divider-color); background: none; color: var(--secondary-text-color); border-radius: 14px;
                padding: 3px 10px; font: inherit; font-size: .85em; cursor: pointer; }
        .puce.actif { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: transparent; }
        .filtres input { margin-left: auto; font: inherit; font-size: .9em; padding: 4px 10px; border-radius: 14px; min-width: 0;
                         border: 1px solid var(--divider-color); background: var(--secondary-background-color); color: var(--primary-text-color); }
        .grille { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; }
        .lien { border: 1px solid var(--divider-color); border-radius: 12px; padding: 10px 12px; background: var(--card-background-color);
                display: flex; flex-direction: column; gap: 6px; }
        .lien.fait { opacity: .6; }
        .lien.garde { border-color: var(--warning-color, #ffa000); }
        .lien .tete { display: flex; gap: 8px; align-items: baseline; }
        .lien .src { flex: none; color: var(--secondary-text-color); --mdc-icon-size: 18px; }
        .onglets button { display: inline-flex; align-items: center; gap: 6px; --mdc-icon-size: 16px; }
        .tag { font: 500 9.5px var(--hl-mono, monospace); letter-spacing: .06em; text-transform: uppercase; padding: 1px 5px; border-radius: 4px;
               background: var(--hl-raised, var(--secondary-background-color)); color: var(--secondary-text-color); }
        .actions button ha-icon, button[data-a] ha-icon { --mdc-icon-size: 16px; }
        .lien a, .lien .titre { color: var(--primary-text-color); font-weight: 600; text-decoration: none; word-break: break-word; }
        .lien a:hover { text-decoration: underline; }
        .meta { font-size: .78em; color: var(--secondary-text-color); }
        .idee { font-size: .92em; white-space: pre-wrap; }
        .note { font-size: .85em; color: var(--secondary-text-color); font-style: italic; }
        .tags { display: flex; gap: 4px; flex-wrap: wrap; }
        .tag { font-size: .72em; padding: 1px 8px; border-radius: 10px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
        .tag.ia { background: #9c6ade33; color: #9c6ade; }
        .actions { display: flex; gap: 2px; justify-content: flex-end; margin-top: auto; }
        .actions button { border: 0; background: none; cursor: pointer; font-size: 1.05em; padding: 2px 6px; border-radius: 8px; opacity: .7; }
        .actions button:hover { opacity: 1; background: var(--secondary-background-color); }
        .erreur { color: var(--error-color); font-size: .9em; }
        .vide { color: var(--secondary-text-color); text-align: center; padding: 30px 10px; }
        .encours::after { content: " …"; animation: cl 1s steps(1) infinite; }
        @keyframes cl { 50% { opacity: 0; } }
        .agent { margin-bottom: 14px; }
        .agent h3 { margin: 0 0 6px; font-size: 1em; }
        .agent h3 span { font-weight: 400; color: var(--secondary-text-color); font-size: .85em; }
        .outil { display: flex; gap: 8px; font-size: .88em; padding: 3px 0; border-bottom: 1px dashed var(--divider-color); }
        .outil code { flex: none; min-width: 150px; color: var(--primary-text-color); }
        .outil span { color: var(--secondary-text-color); }
        .off { opacity: .5; }
        .aide { font-size: .82em; color: var(--secondary-text-color); margin-top: 14px; }
      </style>
      <ha-card>
        <div class="onglets" id="onglets"></div>
        <div class="corps" id="corps"></div>
      </ha-card>`;
    const $ = (id) => this.shadowRoot.getElementById(id);
    this._el = { onglets: $("onglets"), corps: $("corps") };
    this._el.onglets.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-o]");
      if (!b) return;
      this._onglet = b.dataset.o;
      try { localStorage.setItem("cerveau-onglet", this._onglet); } catch (err) { /* rien */ }
      this._peindre();
    });
    this._el.corps.addEventListener("click", (e) => this._clic(e));
    this._el.corps.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.matches("#url, #note")) { e.preventDefault(); this._ajouter(); }
    });
    this._el.corps.addEventListener("input", (e) => {
      if (e.target.id === "cherche") { this._recherche = e.target.value; this._peindreGrille(); }
    });
  }

  _peindre() {
    if (!this._el) return;
    const admin = this._hass?.user?.is_admin;
    this._el.onglets.innerHTML = admin ? ONGLETS.map(([k, n, ic]) =>
      `<button data-o="${k}" class="${k === this._onglet ? "actif" : ""}">${ic ? `<ha-icon icon="${ic}"></ha-icon>` : ""}${n}</button>`).join("") : "";
    if (!admin) { this._el.corps.innerHTML = `<div class="vide">Le cerveau de Jarvis est réservé aux administrateurs.</div>`; return; }
    const o = this._onglet;
    // les cartes intégrées (To-do, Jetons) gardent leur état : on ne les recrée pas à chaque rafraîchissement
    if (o === "todo" || o === "jetons") {
      if (this._monte === o) return;
      const balise = o === "todo" ? "listes-board-card" : "jarvis-ia-card";
      if (!customElements.get(balise)) {               // carte pas encore chargée par HA : on attend qu'elle le soit
        this._monte = null;
        this._el.corps.innerHTML = `<div class="vide">Chargement…</div>`;
        customElements.whenDefined(balise).then(() => { if (this._onglet === o) this._peindre(); });
        return;
      }
      this._monte = o;
      this._el.corps.innerHTML = "";
      if (o === "todo") {
        if (!this._todo) { this._todo = document.createElement("listes-board-card"); this._todo.setConfig({ listes: [TODO_JARVIS] }); }
        this._todo.hass = this._hass;
        this._el.corps.appendChild(this._todo);
      } else {
        if (!this._jetons) { this._jetons = document.createElement("jarvis-ia-card"); this._jetons.setConfig({ api: this._config.api }); }
        this._jetons.hass = this._hass;
        this._el.corps.appendChild(this._jetons);
      }
      return;
    }
    if (o === "liens" || o === "ia") {
      // ne pas effacer ce qui est en train d'être tapé : on ne repeint que la grille si la saisie existe déjà
      if (this._monte !== o) {
        this._monte = o;
        this._el.corps.innerHTML = `${o === "liens" ? `
          <div class="ajout">
            <input id="url" placeholder="Lien (post X, article, vidéo…) ou idée" autocomplete="off">
            <input id="note" placeholder="Pourquoi je le garde (optionnel)" autocomplete="off">
            <button class="bouton" data-a="ajouter">Ranger</button>
          </div>` : `
          <div class="ajout"><button class="bouton gris" data-a="synthese">Demander à Edith une synthèse de mes idées IA</button></div>`}
          <div class="filtres">${FILTRES.map(([k, n]) => `<button class="puce" data-f="${k}">${n}</button>`).join("")}
            <input id="cherche" placeholder="Chercher…" value="${escC(this._recherche)}"></div>
          <div id="msg"></div><div class="grille" id="grille"></div>
          ${o === "liens" ? `<div class="aide">Aussi : dis à Jarvis « garde ce lien : … », ou Partager → « Envoyer à Jarvis » sur l'iPhone
            (raccourci, voir README « Cerveau de Jarvis »). Les posts X sont lus sans compte (texte du post seul, pas le fil).</div>` : ""}`;
      }
      this._peindreGrille();
      return;
    }
    this._monte = o;
    this._el.corps.innerHTML = this._peindreOutils();
  }

  _peindreGrille() {
    const g = this.shadowRoot.getElementById("grille");
    if (!g) return;
    for (const b of this.shadowRoot.querySelectorAll(".puce[data-f]")) b.classList.toggle("actif", b.dataset.f === this._filtre);
    const msg = this.shadowRoot.getElementById("msg");
    msg.innerHTML = this._erreur || this._msg ? `<div class="erreur">${escC(this._erreur || this._msg)}</div>` : "";
    const mots = this._recherche.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/).filter(Boolean);
    const liens = (this._d?.liens || []).filter((l) => {
      if (this._onglet === "ia" && !l.ia) return false;
      if (this._filtre !== "tous" && l.etat !== this._filtre) return false;
      const t = [l.titre, l.idee, l.note, l.auteur, (l.tags || []).join(" ")].join(" ").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
      return mots.every((m) => t.includes(m));
    });
    g.innerHTML = liens.length ? liens.map((l) => this._carte(l)).join("") :
      `<div class="vide">${this._d ? (this._onglet === "ia" ? "Rien sur l'IA pour l'instant." : "Rien ici : colle un lien au-dessus.") : "Chargement…"}</div>`;
  }

  _carte(l) {
    const date = l.quand ? new Date(l.quand).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "";
    const titre = l.url ? `<a href="${escC(l.url)}" target="_blank" rel="noopener noreferrer">${escC(l.titre || l.url)}</a>`
      : `<span class="titre">${escC(l.titre || "Note")}</span>`;
    const enCours = l.etat === "en cours";
    return `<div class="lien ${escC(l.etat)}" data-id="${escC(l.id)}">
      <div class="tete"><span class="src"><ha-icon icon="${SOURCES[l.source] || "mdi:link-variant"}"></ha-icon></span><div>${titre}
        <div class="meta">${escC([l.auteur, date, l.par ? `par ${l.par}` : ""].filter(Boolean).join(" · "))}</div></div></div>
      ${enCours ? `<div class="idee encours">${l.url ? "Jarvis lit le lien" : "Jarvis range l'idée"}</div>` : ""}
      ${l.etat === "erreur" ? `<div class="erreur">⚠️ ${escC(l.erreur || "pas lu")}</div>` : ""}
      ${l.idee ? `<div class="idee">${escC(l.idee)}</div>` : ""}
      ${l.note ? `<div class="note">« ${escC(l.note)} »</div>` : ""}
      ${(l.tags || []).length || l.ia ? `<div class="tags">${l.ia ? `<span class="tag ia">ia</span>` : ""}${(l.tags || []).filter((t) => t !== "ia")
        .map((t) => `<span class="tag">${escC(t)}</span>`).join("")}</div>` : ""}
      <div class="actions">
        ${l.etat === "erreur" ? `<button data-a="relire" title="Relire le lien">↻</button>` : ""}
        ${!enCours ? `<button data-a="garde" title="${l.etat === "garde" ? "Ne plus garder" : "Garder"}">${l.etat === "garde" ? "★" : "☆"}</button>
        <button data-a="fait" title="${l.etat === "fait" ? "Pas fait" : "Fait / utilisé"}">${l.etat === "fait" ? "↺" : "✓"}</button>
        <button data-a="jarvis" title="En parler avec Jarvis"><ha-icon icon="mdi:message-outline"></ha-icon></button>` : ""}
        <button data-a="suppr" title="Supprimer"><ha-icon icon="mdi:trash-can-outline"></ha-icon></button>
      </div></div>`;
  }

  _peindreOutils() {
    const o = this._d?.outils;
    if (!o) return `<div class="vide">${escC(this._erreur || "Chargement…")}</div>`;
    return AGENTS.map(([k, nom, role]) => `<div class="agent"><h3>${nom} <span>— ${role}</span></h3>${(o[k] || []).map((t) =>
      `<div class="outil ${t.mcp && !t.actif ? "off" : ""}"><code>${escC(t.nom)}${t.serveur ? ' <span class="tag">cloud</span>' : t.mcp ? ' <span class="tag">mcp</span>' : ""}</code><span>${escC(t.quoi)}${
        t.mcp && !t.actif ? " (pas branché : jeton absent)" : ""}</span></div>`).join("")}</div>`).join("") +
      `<div class="aide">« cloud » : outil qui tourne chez Anthropic (web, bac à sable de code) ; « mcp » : serveur d'outils extérieur.
       Les autres tournent sur le serveur de la maison (service jarvis).</div>`;
  }

  async _clic(e) {
    const f = e.target.closest(".puce[data-f]");
    if (f) { this._filtre = f.dataset.f; this._peindreGrille(); return; }
    const b = e.target.closest("button[data-a]");
    if (!b) return;
    const a = b.dataset.a;
    if (a === "ajouter") return this._ajouter();
    if (a === "synthese") return this._versJarvis("Edith, fais-moi une synthèse de mes idées sur l'IA gardées dans mon cerveau (cerveau_lire, ia_seulement) : les grands thèmes, et ce que je pourrais en faire pour mon homelab.");
    const carte = b.closest(".lien");
    const l = (this._d?.liens || []).find((x) => x.id === carte?.dataset.id);
    if (!l) return;
    try {
      if (a === "garde" || a === "fait") {
        const etat = l.etat === a ? "nouveau" : a;
        Object.assign(l, await this._api("POST", `/cerveau/liens/${l.id}`, { etat }));
      } else if (a === "relire") {
        await this._api("POST", `/cerveau/liens/${l.id}/relire`, {});
        l.etat = "en cours";
        clearTimeout(this._attente);
        this._attente = setTimeout(() => this._charger(), 3000);
      } else if (a === "suppr") {
        if (!confirm(`Supprimer « ${l.titre || l.url} » du cerveau ?`)) return;
        await this._api("DELETE", `/cerveau/liens/${l.id}`);
        this._d.liens = this._d.liens.filter((x) => x.id !== l.id);
      } else if (a === "jarvis") {
        return this._versJarvis(`Edith, parlons de cette idée de mon cerveau : « ${l.titre} »${l.url ? ` (${l.url})` : ""}.${
          l.idee ? `\nRésumé : ${l.idee}` : ""}${l.note ? `\nMa note : ${l.note}` : ""}\nQu'est-ce que je pourrais en faire ?`);
      }
      this._msg = "";
    } catch (err) { this._msg = err.message; }
    this._peindreGrille();
  }

  async _ajouter() {
    const url = this.shadowRoot.getElementById("url"), note = this.shadowRoot.getElementById("note");
    const v = url.value.trim(), n = note.value.trim();
    if (!v && !n) return;
    const estLien = /^https?:\/\//i.test(v);
    try {
      const l = await this._api("POST", "/cerveau/liens", estLien ? { url: v, note: n } : { note: [v, n].filter(Boolean).join(" — ") });
      (this._d = this._d || { liens: [] }).liens.unshift(l);
      url.value = ""; note.value = ""; this._msg = "";
      clearTimeout(this._attente);
      this._attente = setTimeout(() => this._charger(), 3000);
    } catch (err) { this._msg = err.message; }
    this._peindreGrille();
  }

  // même passage que le bouton « Ouvrir avec Jarvis » des Listes : la carte Jarvis reprend la demande
  _versJarvis(texte) {
    try { sessionStorage.setItem("jarvis-demande", texte); } catch (err) { /* rien */ }
    history.pushState(null, "", "/jarvis/jarvis");
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  }
}

customElements.define("jarvis-cerveau-card", JarvisCerveauCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "jarvis-cerveau-card", name: "Cerveau de Jarvis", description: "Liens, idées, to-do, outils et jetons de Jarvis" });
