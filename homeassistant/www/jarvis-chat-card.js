/*
 * jarvis-chat-card — dialogue avec Jarvis (service « jarvis », API Claude) dans Home Assistant.
 * En haut, un schéma animé : Jarvis au centre, Friday, les nuages Opus et Haiku, la maison, le prof ; les liens
 * montrent ce qui se passe (demande qui monte, réflexion, outil, réponse qui descend). En dessous, la conversation.
 * 🔗 (réglage, retenu par appareil) : après « Jarvis » ou « Friday », la suite va au même modèle sans redire le
 * mot-clé ; la pastille « → Jarvis ✕ » au-dessus de la saisie montre à qui l'on parle, ✕ le lâche.
 * Une seule conversation ; le service choisit l'étage à chaque message :
 *   🏠 Maison   phrase comprise par Assist (local, gratuit) — essayé en premier ;
 *   ⚡ Jarvis   mot « Jarvis » dans la phrase : Claude Haiku 5.5, demande courte sur la maison ou recherche simple ;
 *   🧠 Friday   mot « Friday » dans la phrase : Claude Opus 5.5, tâches complexes (administrateurs).
 * La réponse s'affiche au fil de l'eau (flux SSE) ; les outils utilisés (fichiers lus, maison, web) s'affichent
 * en gris, la réflexion résumée est repliée. 🎤 : dictée du navigateur quand elle existe (sinon le clavier
 * de l'iPhone a sa propre dictée). En bas (administrateurs) : l'apprenti, qui transforme les phrases « pas
 * comprises » d'Assist en phrases maison.
 * 🔊 : réponse lue à voix haute avec la voix Piper de HA (la même que Jarvis) ; toujours lue quand la question
 * a été dictée au 🎤, et le micro se rouvre après la réponse lue (conversation à la voix ; silence = fin).
 * Une réponse longue : on lit le début, la suite reste à l'écran.
 * 🎓 Prof (« apprenti » dans le service) : transforme les phrases « pas comprises » en phrases maison avec Opus ;
 * sa bulle dans le schéma montre s'il étudie (lien vers Opus) ou enseigne une phrase à Jarvis.
 *
 *   type: custom:jarvis-chat-card
 *   api: …/api     # par défaut : https://<hôte>:8451/api en HTTPS, http://<hôte>:8100/api en HTTP
 */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Markdown simple : blocs de code, titres, listes, gras, italique, code en ligne, liens
function md(src) {
  const blocs = [];
  let s = String(src ?? "").replace(/```(\w*)\n?([\s\S]*?)(```|$)/g, (_, lang, code) => {
    blocs.push(`<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre>`);
    return `\u0000${blocs.length - 1}\u0000`;
  });
  s = esc(s);
  const inline = (t) => t
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
    .replace(/(^|\W)_([^_\n]+)_(?=\W|$)/g, "$1<i>$2</i>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = [];
  let liste = null;
  for (const ligne of s.split("\n")) {
    const m = ligne.match(/^\s*([-*]|\d+\.)\s+(.*)$/);
    if (m) {
      const type = /\d/.test(m[1]) ? "ol" : "ul";
      if (liste !== type) { if (liste) out.push(`</${liste}>`); out.push(`<${type}>`); liste = type; }
      out.push(`<li>${inline(m[2])}</li>`);
      continue;
    }
    if (liste) { out.push(`</${liste}>`); liste = null; }
    const h = ligne.match(/^(#{1,4})\s+(.*)$/);
    if (h) out.push(`<div class="h">${inline(h[2])}</div>`);
    else if (/^\u0000\d+\u0000$/.test(ligne.trim())) out.push(ligne.trim());
    else if (ligne.trim() === "") out.push('<div class="sp"></div>');
    else out.push(`<div>${inline(ligne)}</div>`);
  }
  if (liste) out.push(`</${liste}>`);
  return out.join("").replace(/\u0000(\d+)\u0000/g, (_, i) => blocs[+i]);
}

// Texte à lire : sans Markdown ni code, coupé vers 600 caractères (fin de phrase)
function aLire(src) {
  let s = String(src ?? "")
    .replace(/```[\s\S]*?(```|$)/g, " (le code est à l'écran) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s*#{1,4}\s+/gm, "")
    .replace(/^\s*([-*]|\d+\.)\s+/gm, "")
    .replace(/[*_]{1,2}([^*_\n]+)[*_]{1,2}/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s*\n+\s*/g, ". ").replace(/([:;,!?])\./g, "$1").replace(/\.(\s*\.)+/g, ".").replace(/\s{2,}/g, " ").trim();
  if (s.length > 600) {
    const coupe = s.slice(0, 600).search(/[.!?…][^.!?…]*$/);
    s = s.slice(0, coupe > 200 ? coupe + 1 : 600) + " La suite est à l'écran.";
  }
  return s;
}

// Petit son vide : « débloque » le lecteur audio pendant le clic (Safari refuse sinon une lecture
// lancée plus tard, quand la réponse arrive)
const SILENCE = "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const ETAGES = {
  local: { badge: "🏠 Maison", cls: "b-local" },
  haiku: { badge: "⚡ Jarvis · Haiku", cls: "b-haiku" },
  opus: { badge: "🧠 Friday · Opus", cls: "b-opus" },
};

// ── Schéma ───────────────────────────────────────────────────────────────────
// Liens tracés du nœud le plus proche de Jarvis vers l'autre : « aller » = vers le nuage / la maison.
const NUAGE = "M -62,26 A 22,22 0 0 1 -58,-12 A 30,30 0 0 1 -8,-34 A 28,28 0 0 1 44,-14 A 22,22 0 0 1 62,26 Z";
const LIENS = {
  jm: { d: "M 350,251 L 479,255", t: [415, 243, "middle"] },          // Jarvis → Maison
  jh: { d: "M 334,213 L 450,90", t: [404, 160, "start"] },            // Jarvis → Haiku
  jf: { d: "M 257,224 L 198,187", t: [232, 194, "start"] },             // Jarvis → Friday
  fo: { d: "M 158,142 L 135,90", t: [138, 122, "end"] },              // Friday → Opus
  pj: { d: "M 251,252 L 127,262", t: [190, 249, "middle"] },          // Jarvis → Prof
  po: { d: "M 92,233 L 92,90", t: [100, 150, "start"] },              // Prof → Opus
};
const REPOS = { jarvis: "Prêt", friday: "développement", opus: "API Claude", haiku: "API Claude", maison: "Assist local",
                prof: "phrases à apprendre" };

function schemaSVG() {
  const lien = (id, l) => `<g class="lien" id="l_${id}"><path class="base" d="${l.d}"/><path class="flux" d="${l.d}"/>
    <text class="etiq" id="e_${id}" x="${l.t[0]}" y="${l.t[1]}" text-anchor="${l.t[2]}"></text></g>`;
  const nuage = (id, x, nom) => `<g class="noeud nuage" id="n_${id}" transform="translate(${x},62)">
    <path class="forme" d="${NUAGE}"/><text class="nom" y="0">${nom}</text><text class="statut" id="s_${id}" y="16"></text></g>`;
  // Petit rond : nom dedans, statut dessous ; Jarvis : nom et statut dedans, description dessous
  const rond = (id, x, y, r, nom, desc) => `<g class="noeud" id="n_${id}">
    <circle class="forme" cx="${x}" cy="${y}" r="${r}"/><text class="nom" x="${x}" y="${y + (desc ? -6 : 6)}">${nom}</text>
    <text class="statut" id="s_${id}" x="${x}" y="${desc ? y + 16 : y + r + 17}"></text>
    ${desc ? `<text class="desc" x="${x}" y="${y + r + 18}">${desc}</text>` : ""}</g>`;
  return `<svg viewBox="40 2 540 330" role="img" aria-label="Schéma de Jarvis">
    ${Object.entries(LIENS).map(([k, l]) => lien(k, l)).join("")}
    ${nuage("opus", 120, "Opus 5.5")}${nuage("haiku", 480, "Haiku 5.5")}
    ${rond("friday", 170, 170, 32, "Friday")}
    ${rond("maison", 505, 255, 26, "🏠")}
    ${rond("prof", 95, 263, 30, "Prof")}
    ${rond("jarvis", 300, 250, 50, "Jarvis", "tri des demandes · maison · voix")}
  </svg>`;
}

class JarvisChatCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._convs = [];
    this._conv = null;          // conversation affichée {id, titre, mode, affichage, cout, branche}
    this._busy = false;
    this._msg = "";
    this._depense = null;
    this._apprenti = null;
    this._ouvertApprenti = false;
    this._audio = new Audio();
    this._parle = false;
    this._route = "";
    this._audio.addEventListener("playing", () => {
      if (this._audio.src.startsWith("data:")) return;
      this._parle = true;
      if (!this._busy) this._noeud("jarvis", "actif pense", "🔊 parle");
    });
    const finParole = () => { this._parle = false; if (!this._busy) this._noeud("jarvis"); };
    this._audio.addEventListener("ended", () => { finParole(); this._apresParole(); });
    this._audio.addEventListener("pause", finParole);
    this._dicte = false;        // la question en cours a été dictée au 🎤
    try { this._voix = localStorage.getItem("jarvis-voix") === "1"; } catch (e) { this._voix = false; }
    try { this._garder = localStorage.getItem("jarvis-garder") !== "0"; } catch (e) { this._garder = true; }
    this._oublier = false;      // ✕ sur la pastille : le prochain message lâche l'interlocuteur
    this._relancer = false;     // rouvrir le micro après la réponse lue (la question avait été dictée)
    this._prof = null;          // état du prof (GET /prof)
  }

  disconnectedCallback() { clearTimeout(this._minuteProf); this._minuteProf = null; }
  connectedCallback() { if (this._hass && !this._minuteProf) this._suivreProf(); }

  // Conversation à la voix : après la réponse lue, le micro se rouvre (rien de dit → la boucle s'arrête)
  _apresParole() {
    if (!this._relancer || this._busy) return;
    this._relancer = false;
    setTimeout(() => this._dicter(true), 350);
  }

  // ── Voix ─────────────────────────────────────────────────────────────────

  _debloquerAudio() {
    try { this._audio.src = SILENCE; this._audio.play().catch(() => {}); } catch (e) { /* rien */ }
  }

  _taire() {
    try { this._audio.pause(); } catch (e) { /* rien */ }
    try { window.speechSynthesis?.cancel(); } catch (e) { /* rien */ }
  }

  async _parler(texte) {
    const message = aLire(texte);
    if (!message) return;
    this._taire();
    try {
      // Piper de HA : renvoie une adresse /api/tts_proxy/….mp3 sur le même serveur
      const r = await this._hass.callApi("POST", "tts_get_url", { engine_id: "tts.piper", message });
      this._audio.src = r.path || r.url;
      await this._audio.play();
    } catch (e) {
      // Repli : voix du navigateur
      const synth = window.speechSynthesis;
      if (!synth) { this._msg = `Lecture impossible (${e.message || e}).`; this._paint(); return; }
      const u = new SpeechSynthesisUtterance(message);
      u.lang = "fr-FR";
      u.onend = () => this._apresParole();
      synth.speak(u);
    }
  }

  _basculerVoix() {
    this._voix = !this._voix;
    try { localStorage.setItem("jarvis-voix", this._voix ? "1" : "0"); } catch (e) { /* rien */ }
    if (this._voix) this._debloquerAudio(); else this._taire();
    this._paint();
  }

  // ── Schéma : état des liens et des nœuds ─────────────────────────────────

  _lien(id, etat = "", texte = "") {
    const g = this.shadowRoot.getElementById(`l_${id}`);
    if (!g) return;
    g.classList.remove("aller", "retour", "attente");
    if (etat) g.classList.add(etat);
    this.shadowRoot.getElementById(`e_${id}`).textContent = texte;
  }

  _noeud(id, etat = "", statut = null) {
    const g = this.shadowRoot.getElementById(`n_${id}`);
    if (!g) return;
    g.classList.remove("actif", "pense", "erreur");
    if (etat) etat.split(" ").forEach((c) => g.classList.add(c));
    this.shadowRoot.getElementById(`s_${id}`).textContent = statut ?? REPOS[id];
  }

  _schemaRepos() {
    Object.keys(LIENS).forEach((k) => this._lien(k));
    Object.keys(REPOS).forEach((k) => this._noeud(k));
    const qui = this._interlocuteur();
    if (qui) this._noeud("jarvis", "", qui === "friday" ? "suite : Friday" : "suite : Haiku");
    const admin = !!this._hass?.user?.is_admin;
    ["n_friday", "n_opus", "l_jf", "l_fo"].forEach((id) => this.shadowRoot.getElementById(id)?.classList.toggle("off", !admin));
    this._peindreProf();
  }

  // ── Prof : état lu toutes les 15 s (4 s pendant un cours), dessiné dans le schéma ──
  async _suivreProf() {
    clearTimeout(this._minuteProf);
    try { this._prof = await this._api("GET", "/prof"); } catch (e) { this._prof = null; }
    this._peindreProf();
    if (this.isConnected) this._minuteProf = setTimeout(() => this._suivreProf(), this._prof?.en_cours ? 4000 : 15000);
  }

  _peindreProf() {
    const p = this._prof;
    if (!p) { this._lien("pj"); this._lien("po"); this._noeud("prof"); return; }
    const court = (t) => String(t || "").replace(/[«»]/g, "").trim().slice(0, 20);
    if (p.en_cours) {
      const enseigne = p.etape === "enseigne";
      this._lien("po", enseigne ? "retour" : "aller", enseigne ? "" : "étudie");
      this._lien("pj", enseigne ? "retour" : "attente", enseigne ? "enseigne" : "");
      this._noeud("prof", "actif pense", `« ${court(p.phrase)} »`);
      if (!this._busy || this._route !== "opus") this._noeud("opus", "actif pense", "cours du prof");
      return;
    }
    this._lien("po");
    this._lien("pj");
    const d = p.dernier;
    const recent = d && Date.now() - new Date(d.date).getTime() < 3 * 60 * 1000;
    const statut = recent ? (d.statut === "appris" ? "✓ phrase apprise" : d.statut === "impossible" ? "pas pour moi" : "⚠ erreur")
      : p.en_attente ? `${p.en_attente} en attente` : "rien à apprendre";
    this._noeud("prof", recent && d.statut === "appris" ? "actif" : "", statut);
    if (!this._busy && this._route !== "opus") this._noeud("opus");
  }

  // Un événement du flux → schéma. outil_debut : nom de l'outil ; outil : ligne lisible.
  _schema(type, d) {
    if (type === "route") this._route = d.modele;
    const r = this._route;
    const nuage = r === "opus" ? "opus" : "haiku";
    const montee = (texte) => {                           // demande / résultat d'outil qui remonte au modèle
      if (r === "opus") { this._lien("jf", "aller"); this._lien("fo", "aller", texte); this._noeud("friday", "actif", "transmet"); }
      else this._lien("jh", "aller", texte);
    };
    const descente = (texte) => {                         // ce qui redescend du modèle vers Jarvis
      if (r === "opus") { this._lien("fo", "retour"); this._lien("jf", "retour", texte); }
      else this._lien("jh", "retour", texte);
    };
    if (type === "depart") {
      this._schemaRepos();
      this._route = "";
      this._noeud("jarvis", "actif pense", "j'analyse…");
      if (/\bfra[iï]?d(ay|é|e)\b/i.test(d)) { this._lien("jf", "aller", "tâche"); this._noeud("friday", "actif", "prépare"); }
      else { this._lien("jm", "aller", "phrase connue ?"); this._noeud("maison", "actif", "cherche"); }
    } else if (type === "route") {
      this._lien("jm");
      this._noeud("maison");
      if (d.modele === "local") {
        this._lien("jm", "retour", "compris");
        this._noeud("maison", "actif", "fait");
        this._noeud("jarvis", "actif", "maison");
      } else {
        this._noeud("jarvis", "actif", d.modele === "opus" ? "→ Friday" : "→ Haiku");
        montee("demande");
        this._noeud(nuage, "actif", "attend…");
      }
    } else if (type === "pensee" && r !== "local") {
      this._noeud(nuage, "actif pense", "réfléchit…");
      montee("");
    } else if (type === "outil_debut") {
      const nom = d.nom || "";
      if (nom === "web_search") { this._noeud(nuage, "actif pense", "🌐 cherche"); montee(""); }
      else if (nom.startsWith("ha_")) {
        descente("outil");
        this._lien("jm", "aller", "outil");
        this._noeud("maison", "actif", nom === "ha_action" ? "agit" : "lit");
        this._noeud(nuage, "actif", "attend l'outil");
      } else if (r === "opus") {
        this._lien("fo", "retour", "outil");
        this._lien("jf");
        this._noeud("friday", "actif pense", "outil…");
        this._noeud("opus", "actif", "attend l'outil");
      }
    } else if (type === "outil") {
      const ligne = String(d).replace(/^\S+\s/, "").slice(0, 28);
      if (String(d).startsWith("🏠")) this._noeud("maison", "actif", "ok");
      else if (String(d).startsWith("🌐")) this._noeud(nuage, "actif pense", "🌐 " + ligne.replace(/^cherche sur le web : /, "").slice(0, 16));
      else if (r === "opus") this._noeud("friday", "actif pense", ligne.slice(0, 26));
      setTimeout(() => { if (this._busy && this._route === r) { this._lien("jm"); montee("résultat"); } }, 600);
    } else if (type === "texte" && r !== "local") {
      this._lien("jm");
      this._noeud("maison");
      if (r === "opus") this._noeud("friday", "actif", "transmet");
      this._noeud(nuage, "actif", "écrit…");
      descente("réponse");
      this._noeud("jarvis", "actif", "je réponds");
    } else if (type === "fin") {
      setTimeout(() => {
        if (this._busy) return;
        this._schemaRepos();
        if (this._parle) this._noeud("jarvis", "actif pense", "🔊 parle");
      }, 900);
      this._noeud("jarvis", "actif", r === "local" ? "fait" : "terminé");
    } else if (type === "erreur") {
      this._schemaRepos();
      this._noeud("jarvis", "erreur", "erreur");
    }
  }

  // Interlocuteur gardé : celui de la conversation, si le réglage 🔗 est actif et qu'on ne l'a pas lâché
  _interlocuteur() {
    return this._garder && !this._oublier ? (this._conv?.interlocuteur || null) : null;
  }

  _basculerGarder() {
    this._garder = !this._garder;
    try { localStorage.setItem("jarvis-garder", this._garder ? "1" : "0"); } catch (e) { /* rien */ }
    this._paint();
    if (!this._busy) this._schemaRepos();
  }

  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8451/api` : `http://${host}:8100/api`;
    this._config = { api: def, ...config };
    this._build();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) { this._refresh(); this._schemaRepos(); this._suivreProf(); }
  }

  getCardSize() { return 14; }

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
      this._convs = await this._api("GET", "/conversations");
      this._depense = await this._api("GET", "/depenses");
      this._msg = "";
    } catch (e) {
      this._msg = `Service Jarvis injoignable (${e.message}).`;
    }
    this._paint();
  }

  async _ouvrir(id) {
    if (!id) { this._conv = null; this._paint(); this._schemaRepos(); return; }
    try {
      this._conv = await this._api("GET", `/conversations/${id}`);
      this._msg = "";
    } catch (e) {
      this._msg = e.message;
    }
    this._paint();
    if (!this._busy) this._schemaRepos();
    this._basDePage();
  }

  async _supprimer() {
    if (!this._conv || !confirm(`Supprimer « ${this._conv.titre} » ?`)) return;
    try {
      await this._api("DELETE", `/conversations/${this._conv.id}`);
      this._conv = null;
      await this._refresh();
    } catch (e) {
      this._msg = e.message;
      this._paint();
    }
  }

  async _envoyer() {
    const texte = this._el.saisie.value.trim();
    if (!texte || this._busy) return;
    this._busy = true;
    this._msg = "";
    const lire = this._voix || this._dicte;
    const relancer = this._dicte;
    this._dicte = false;
    if (lire) this._debloquerAudio();
    try {
      if (!this._conv) {
        const c = await this._api("POST", "/conversations", {});
        this._conv = { ...c, affichage: [] };
      }
      this._el.saisie.value = "";
      this._schema("depart", texte);
      const rep = { role: "assistant", texte: "", pensee: "", outils: [], enCours: true, modele: "" };
      this._conv.affichage.push({ role: "user", texte }, rep);
      this._paint();
      this._basDePage();
      await this._flux(texte, rep);
      rep.enCours = false;
      if (lire && rep.texte) { this._relancer = relancer; this._parler(rep.texte); }
    } catch (e) {
      this._conv?.affichage.push({ role: "erreur", texte: e.message });
      this._schema("erreur");
    }
    this._busy = false;
    const id = this._conv?.id;
    await this._refresh();
    if (id) await this._ouvrir(id);
  }

  // Réponse en flux (SSE sur POST) : texte, pensee, outil, fin, erreur
  async _flux(texte, rep) {
    const r = await fetch(`${this._config.api}/conversations/${this._conv.id}/messages`, {
      method: "POST", cache: "no-store",
      headers: { Authorization: `Bearer ${await this._token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ texte, garder: this._garder, oublier: this._oublier }),
    });
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(d.erreur || `HTTP ${r.status}`);
    }
    const lecteur = r.body.getReader();
    const dec = new TextDecoder();
    let tampon = "";
    let peint = 0;
    for (;;) {
      const { value, done } = await lecteur.read();
      if (done) break;
      tampon += dec.decode(value, { stream: true });
      let i;
      while ((i = tampon.indexOf("\n\n")) >= 0) {
        const bloc = tampon.slice(0, i);
        tampon = tampon.slice(i + 2);
        const type = (bloc.match(/^event: (.*)$/m) || [])[1];
        const brut = (bloc.match(/^data: (.*)$/m) || [])[1];
        if (!type || brut === undefined) continue;
        const d = JSON.parse(brut);
        this._schema(type, d);
        if (type === "route") { rep.modele = d.modele; rep.suite = !!d.suite; }
        else if (type === "texte") rep.texte += d;
        else if (type === "pensee") rep.pensee += d;
        else if (type === "outil") rep.outils.push(d);
        else if (type === "fin") { this._conv.cout = d.cout; this._conv.interlocuteur = d.interlocuteur; this._oublier = false; }
        else if (type === "erreur") this._conv.affichage.push({ role: "erreur", texte: d });
      }
      if (Date.now() - peint > 120) { peint = Date.now(); this._peindreMessages(); this._basDePage(true); }
    }
    this._peindreMessages();
    this._basDePage(true);
  }

  async _chargerApprenti() {
    try { this._apprenti = await this._api("GET", "/apprenti"); } catch (e) { this._apprenti = []; this._msg = e.message; }
    this._paint();
  }

  async _lancerApprenti() {
    try {
      await this._api("POST", "/apprenti/lancer");
      this._msg = "Prof lancé : les résultats arrivent d'ici une à deux minutes (bouton ↻).";
      setTimeout(() => this._suivreProf(), 1500);
    } catch (e) { this._msg = e.message; }
    this._paint();
  }

  // Dictée : API de reconnaissance vocale du navigateur (Chrome, Safari) ; absente dans certaines applis
  // auto : micro rouvert après une réponse lue (si le navigateur le refuse sans geste, on le dit)
  _dicter(auto = false) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { if (!auto) { this._msg = "Dictée non disponible ici : utilise le micro du clavier."; this._paint(); } return; }
    if (this._busy || this._ecoute) return;
    const rec = new SR();
    rec.lang = "fr-FR";
    rec.interimResults = true;
    const base = !auto && this._el.saisie.value ? this._el.saisie.value + " " : "";
    if (auto) this._el.saisie.value = "";
    this._el.micro.classList.add("actif");
    this._ecoute = true;
    this._noeud("jarvis", "actif", "🎤 j'écoute");
    rec.onresult = (ev) => {
      this._el.saisie.value = base + Array.from(ev.results).map((r) => r[0].transcript).join("");
    };
    this._debloquerAudio();
    rec.onend = () => {
      this._ecoute = false;
      this._el.micro.classList.remove("actif");
      if (this._el.saisie.value.trim()) { this._dicte = true; this._envoyer(); }
      else if (!this._busy) this._schemaRepos();          // silence : fin de la conversation à la voix
    };
    rec.onerror = (ev) => {
      this._ecoute = false;
      this._el.micro.classList.remove("actif");
      if (auto && ev.error === "not-allowed") { this._msg = "Le navigateur n'a pas rouvert le micro : touche 🎤."; this._paint(); }
    };
    try { rec.start(); } catch (e) { this._ecoute = false; this._el.micro.classList.remove("actif"); }
  }

  _basDePage(siDejaEnBas = false) {
    const m = this._el.messages;
    if (!siDejaEnBas || m.scrollHeight - m.scrollTop - m.clientHeight < 160) m.scrollTop = m.scrollHeight;
  }

  // ── Rendu ────────────────────────────────────────────────────────────────

  _build() {
    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card { display: flex; flex-direction: column; height: calc(100dvh - var(--header-height, 56px) - 16px);
                  min-height: 560px; overflow: hidden; }
        .schema { flex: none; padding: 4px 8px 0; display: flex; justify-content: center;
                  background: radial-gradient(ellipse at 50% 75%, rgba(var(--rgb-primary-color, 3,169,244), .10), transparent 65%); }
        .schema svg { width: 100%; max-width: 640px; max-height: 40dvh; }
        .lien .base { stroke: var(--divider-color); stroke-width: 2; fill: none; }
        .lien .flux { stroke: var(--primary-color); stroke-width: 3; fill: none; stroke-linecap: round;
                      stroke-dasharray: 4 12; opacity: 0; transition: opacity .3s; }
        .lien.aller .flux { opacity: 1; animation: aller .7s linear infinite; }
        .lien.retour .flux { opacity: 1; stroke: var(--success-color, #43a047); animation: retour .7s linear infinite; }
        .lien.attente .flux { opacity: .5; animation: aller 2s linear infinite; }
        @keyframes aller { to { stroke-dashoffset: -32; } }
        @keyframes retour { to { stroke-dashoffset: 32; } }
        .etiq { font-size: 13px; fill: var(--secondary-text-color); }
        .noeud { cursor: pointer; }
        .noeud .forme { fill: var(--card-background-color); stroke: var(--divider-color); stroke-width: 2;
                        transition: stroke .3s, fill .3s; }
        .noeud text { text-anchor: middle; pointer-events: none; }
        .noeud .nom { font-size: 17px; font-weight: 600; fill: var(--primary-text-color); }
        #n_jarvis .nom { font-size: 24px; }
        #n_maison .nom { font-size: 18px; }
        .noeud .statut { font-size: 12.5px; fill: var(--secondary-text-color); }
        .noeud .desc { font-size: 12.5px; fill: var(--secondary-text-color); font-style: italic; }
        .noeud.actif .forme { stroke: var(--primary-color); stroke-width: 3;
                              fill: rgba(var(--rgb-primary-color, 3,169,244), .12); }
        .noeud.actif .statut { fill: var(--primary-color); }
        .noeud.pense .forme { animation: pense 1.2s ease-in-out infinite; }
        @keyframes pense { 50% { stroke-opacity: .35; } }
        .noeud.erreur .forme { stroke: var(--error-color); }
        .noeud.erreur .statut { fill: var(--error-color); }
        #n_jarvis .forme { stroke-width: 3; }
        .off { opacity: .3; pointer-events: none; }
        #garder:not(.on) { opacity: .45; }
        #garder.on { border-color: var(--primary-color); }
        .pastille { display: flex; align-items: center; gap: 8px; padding: 0 14px; font-size: .82em; }
        .pastille:empty { display: none; }
        .pastille > span:first-child { padding: 2px 10px; border-radius: 10px; background: var(--secondary-background-color); font-weight: 600; }
        .pastille .aide-p { color: var(--secondary-text-color); flex: 1; }
        .lacher { border: 0; background: none; color: var(--secondary-text-color); cursor: pointer; font-size: 1.1em; padding: 4px 8px; }
        .haut { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 12px 8px;
                border-bottom: 1px solid var(--divider-color); }
        select { flex: 1; min-width: 140px; font: inherit; padding: 6px; border-radius: 8px;
                 background: var(--card-background-color); color: var(--primary-text-color); border: 1px solid var(--divider-color); }
        .petit { border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color);
                 border-radius: 8px; padding: 6px 10px; font: inherit; cursor: pointer; }
        .info { width: 100%; font-size: .8em; color: var(--secondary-text-color); display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
        .messages { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
        .user { align-self: flex-end; max-width: 85%; background: var(--primary-color); color: var(--text-primary-color, #fff);
                padding: 8px 12px; border-radius: 14px 14px 4px 14px; white-space: pre-wrap; word-break: break-word; }
        .assistant { align-self: flex-start; max-width: 95%; line-height: 1.45; word-break: break-word; }
        .assistant .h { font-weight: 600; margin-top: 6px; }
        .assistant .sp { height: 6px; }
        .assistant ul, .assistant ol { margin: 4px 0; padding-left: 22px; }
        .assistant code { background: var(--secondary-background-color); padding: 1px 4px; border-radius: 4px; font-size: .9em; }
        .assistant pre { background: var(--secondary-background-color); padding: 8px; border-radius: 8px; overflow-x: auto; }
        .assistant pre code { padding: 0; background: none; }
        .outil { font-size: .8em; color: var(--secondary-text-color); }
        .badge { display: inline-block; font-size: .72em; padding: 1px 8px; border-radius: 10px; margin-bottom: 3px;
                 background: var(--secondary-background-color); color: var(--secondary-text-color); }
        .b-haiku { color: var(--warning-color, #ffa000); } .b-opus { color: var(--primary-color); }
        .relire { border: 0; background: none; cursor: pointer; padding: 2px 0; font-size: .9em; opacity: .55; }
        .relire:hover { opacity: 1; }
        details { font-size: .85em; color: var(--secondary-text-color); }
        details div { white-space: pre-wrap; margin-top: 4px; }
        .erreur { align-self: stretch; color: var(--error-color); font-size: .9em; }
        .attente::after { content: "▍"; animation: cl 1s steps(1) infinite; }
        @keyframes cl { 50% { opacity: 0; } }
        .vide { margin: auto; text-align: center; color: var(--secondary-text-color); max-width: 420px; }
        .bas { display: flex; gap: 8px; padding: 8px 12px 12px; border-top: 1px solid var(--divider-color); align-items: flex-end; }
        textarea { flex: 1; resize: none; font: inherit; padding: 8px 10px; border-radius: 12px; min-height: 22px; max-height: 160px;
                   background: var(--secondary-background-color); color: var(--primary-text-color); border: 1px solid var(--divider-color); }
        .rond { width: 40px; height: 40px; border-radius: 50%; border: 0; cursor: pointer; font-size: 18px;
                background: var(--primary-color); color: var(--text-primary-color, #fff); flex: none; }
        .rond.gris { background: var(--secondary-background-color); color: var(--primary-text-color); }
        .rond.actif { background: var(--error-color); }
        .rond:disabled { opacity: .5; }
        .apprenti { border-top: 1px solid var(--divider-color); padding: 6px 12px; font-size: .85em; max-height: 40%; overflow-y: auto; }
        .apprenti summary { cursor: pointer; color: var(--primary-text-color); }
        .ligne { padding: 6px 0; border-bottom: 1px solid var(--divider-color); }
        .ligne b { color: var(--primary-text-color); }
        .ok { color: var(--success-color, #43a047); } .ko { color: var(--warning-color, #ffa000); } .err { color: var(--error-color); }
      </style>
      <ha-card>
        <div class="schema" id="schema">${schemaSVG()}</div>
        <div class="haut">
          <select id="convs"></select>
          <button class="petit" id="nouvelle" title="Nouvelle conversation">＋</button>
          <button class="petit" id="suppr" title="Supprimer cette conversation">🗑</button>
          <button class="petit" id="voix" title="Lire les réponses à voix haute">🔇</button>
          <button class="petit" id="garder" title="Garder l'interlocuteur">🔗</button>
          <div class="info"><span id="aide"></span><span id="cout"></span></div>
        </div>
        <div class="messages" id="messages"></div>
        <div class="pastille" id="pastille"></div>
        <div class="bas">
          <button class="rond gris" id="micro" title="Dicter">🎤</button>
          <textarea id="saisie" rows="1" placeholder="Écris à Jarvis…"></textarea>
          <button class="rond" id="envoyer" title="Envoyer">➤</button>
        </div>
        <div class="apprenti" id="apprenti"></div>
      </ha-card>`;
    const $ = (id) => this.shadowRoot.getElementById(id);
    this._el = { convs: $("convs"), messages: $("messages"), saisie: $("saisie"), envoyer: $("envoyer"),
                 micro: $("micro"), aide: $("aide"), cout: $("cout"), apprenti: $("apprenti"), suppr: $("suppr"),
                 voix: $("voix"), garder: $("garder"), pastille: $("pastille") };
    this._el.voix.addEventListener("click", () => this._basculerVoix());
    this._el.garder.addEventListener("click", () => this._basculerGarder());
    this._el.pastille.addEventListener("click", (e) => {
      if (!e.target.closest(".lacher")) return;
      this._oublier = true;
      this._paint();
      if (!this._busy) this._schemaRepos();
    });
    // Toucher un nœud : préremplit le mot-clé (Haiku → « Jarvis, », Friday / Opus → « Friday, »), Jarvis → dictée
    const prefixe = (mot) => {
      const t = this._el.saisie;
      if (!new RegExp(`^${mot}\\b`, "i").test(t.value)) t.value = `${mot}, ` + t.value.replace(/^(jarvis|friday),?\s*/i, "");
      t.focus();
    };
    $("n_haiku").addEventListener("click", () => prefixe("Jarvis"));
    $("n_friday").addEventListener("click", () => prefixe("Friday"));
    $("n_opus").addEventListener("click", () => prefixe("Friday"));
    $("n_maison").addEventListener("click", () => this._el.saisie.focus());
    $("n_jarvis").addEventListener("click", () => this._dicter());
    $("n_prof").addEventListener("click", () => {
      this._ouvertApprenti = true;
      if (this._apprenti === null) this._chargerApprenti(); else this._paint();
      this._el.apprenti.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    this._schemaRepos();
    // 🔊 sous une réponse : la relire
    this._el.messages.addEventListener("click", (e) => {
      const b = e.target.closest("button.relire");
      if (!b) return;
      this._debloquerAudio();
      const m = (this._conv?.affichage || [])[+b.dataset.i];
      if (m?.texte) this._parler(m.texte);
    });
    this._el.convs.addEventListener("change", (e) => this._ouvrir(e.target.value));
    $("nouvelle").addEventListener("click", () => { this._conv = null; this._paint(); this._el.saisie.focus(); });
    this._el.suppr.addEventListener("click", () => this._supprimer());
    this._el.envoyer.addEventListener("click", () => this._envoyer());
    this._el.micro.addEventListener("click", () => this._dicter());
    this._el.saisie.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this._envoyer(); }
    });
    this._el.saisie.addEventListener("input", () => {
      const t = this._el.saisie;
      t.style.height = "auto";
      t.style.height = Math.min(t.scrollHeight, 160) + "px";
    });
    this._el.apprenti.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b?.id === "lancer") this._lancerApprenti();
      if (b?.id === "recharger") this._chargerApprenti();
    });
    this._el.apprenti.addEventListener("toggle", (e) => {
      this._ouvertApprenti = e.target.open;
      if (e.target.open && this._apprenti === null) this._chargerApprenti();
    }, true);
  }

  _paint() {
    if (!this._el) return;
    const admin = !!this._hass?.user?.is_admin;
    this._el.convs.innerHTML = `<option value="">— Nouvelle conversation —</option>` + this._convs.map((c) =>
      `<option value="${c.id}" ${this._conv?.id === c.id ? "selected" : ""}>${esc(c.titre)}</option>`).join("");
    this._el.suppr.disabled = !this._conv;
    this._el.voix.textContent = this._voix ? "🔊" : "🔇";
    this._el.garder.classList.toggle("on", this._garder);
    this._el.garder.title = this._garder
      ? "Interlocuteur gardé : la suite va à Jarvis ou Friday sans redire le mot (toucher pour désactiver)"
      : "Interlocuteur non gardé : redire « Jarvis » ou « Friday » à chaque message (toucher pour activer)";
    const qui = this._interlocuteur();
    this._el.pastille.innerHTML = qui
      ? `<span class="${qui === "friday" ? "b-opus" : "b-haiku"}">→ ${qui === "friday" ? "🧠 Friday" : "⚡ Jarvis"}</span>
         <span class="aide-p">la suite lui est adressée</span><button class="lacher" title="Lâcher : la suite ira à la maison">✕</button>`
      : "";
    this._el.voix.title = this._voix ? "Réponses lues à voix haute (toucher pour couper)" : "Lire les réponses à voix haute";
    this._el.aide.textContent = admin ? "🏠 maison en local · « Jarvis… » ⚡ Haiku · « Friday… » 🧠 Opus"
                                      : "🏠 maison en local · « Jarvis… » ⚡ Haiku";
    const d = this._depense;
    this._el.cout.textContent = [
      this._conv ? `conversation : ${(this._conv.cout || 0).toFixed(3)} $` : "",
      d ? `mois : ${d.usd.toFixed(2)} / ${d.plafond.toFixed(0)} $` : "",
      (this._conv?.affichage || []).some((m) => m.modele === "opus") ? `atelier : ${this._conv.branche}` : "",
    ].filter(Boolean).join(" · ");
    this._el.saisie.placeholder = "Allume le salon · Jarvis, … · Friday, …";
    this._el.envoyer.disabled = this._busy;
    this._peindreMessages();
    this._peindreApprenti(admin);
  }

  _peindreMessages() {
    const aff = this._conv?.affichage || [];
    if (!aff.length) {
      this._el.messages.innerHTML = `<div class="vide">${this._msg ? esc(this._msg) :
        `<b>🏠 Maison</b> : les phrases connues se font en local, sans Claude. Ex. « allume le plafonnier du salon »<br><br>
         <b>⚡ Jarvis</b> (Haiku) : dis « Jarvis » pour une demande courte ou une recherche.
         Ex. « Jarvis, il fait un peu sombre ici » · « Jarvis, quelle est la hauteur de l'Everest ? »` +
        (this._hass?.user?.is_admin ? `<br><br><b>🧠 Friday</b> (Opus) : dis « Friday » pour une tâche complexe. Il lit le dépôt,
         la maison et le web, et écrit son code dans l'<b>atelier</b> (une branche Git à part) : rien n'est déployé sans toi.
         Ex. « Friday, développe-moi une carte pour suivre le frigo »` : "")}</div>`;
      return;
    }
    this._el.messages.innerHTML = aff.map((m, i) => {
      if (m.role === "user") return `<div class="user">${esc(m.texte)}</div>`;
      if (m.role === "erreur") return `<div class="erreur">⚠️ ${esc(m.texte)}</div>`;
      const e = ETAGES[m.modele];
      return `<div class="assistant">
        ${e ? `<span class="badge ${e.cls}">${e.badge}${m.suite ? " · suite" : ""}</span>` : ""}
        ${m.pensee ? `<details><summary>Réflexion</summary><div>${esc(m.pensee)}</div></details>` : ""}
        ${(m.outils || []).map((o) => `<div class="outil">${esc(o)}</div>`).join("")}
        <div class="${m.enCours ? "attente" : ""}">${md(m.texte)}</div>
        ${!m.enCours && m.texte ? `<button class="relire" data-i="${i}" title="Écouter">🔊</button>` : ""}</div>`;
    }).join("") + (this._msg ? `<div class="erreur">${esc(this._msg)}</div>` : "");
  }

  _peindreApprenti(admin) {
    if (!admin) { this._el.apprenti.innerHTML = ""; return; }
    const liste = this._apprenti || [];
    const etat = { appris: ["ok", "✅ appris"], impossible: ["ko", "➖ pas pour moi"], erreur: ["err", "⚠️ erreur"] };
    this._el.apprenti.innerHTML = `<details ${this._ouvertApprenti ? "open" : ""}>
      <summary>🎓 Prof : phrases « pas comprises » → phrases maison</summary>
      <div style="margin:6px 0">
        <button class="petit" id="lancer">Lancer maintenant</button>
        <button class="petit" id="recharger">↻</button>
      </div>
      ${this._apprenti === null ? "Chargement…" : liste.length ? liste.slice(0, 30).map((j) => {
        const [cls, lib] = etat[j.statut] || ["", j.statut];
        return `<div class="ligne"><b>${esc(j.phrase)}</b> — <span class="${cls}">${lib}</span>
          <div>${esc(j.raison || "")}</div></div>`;
      }).join("") : "Rien pour l'instant : le prof passe toutes les 15 minutes sur la liste « pas compris »."}
    </details>`;
  }
}

customElements.define("jarvis-chat-card", JarvisChatCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "jarvis-chat-card", name: "Jarvis (dialogue)", description: "Maison en local, Jarvis (Haiku), Friday (Opus)" });
