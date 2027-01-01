/*
 * jarvis-chat-card — dialogue avec Jarvis (service « jarvis », API Claude) dans Home Assistant.
 * Refonte de janvier 2027 : en haut, l'orbe de Jarvis (points lumineux animés) montre son état : au repos, à
 * l'écoute, réfléchit, répond, erreur ; sa teinte suit l'agent qui parle (Jarvis ambre, Edith vert d'eau, Friday
 * bleu). Toucher l'orbe = dicter. Sous l'orbe, l'agent actif (Maison, Jarvis, Edith, Friday). Le bouton « Schéma »
 * montre l'ancien schéma détaillé, toujours tenu à jour :
 * un schéma animé : Jarvis au centre, Friday, les nuages Opus et Haiku, la maison, le prof ; les liens
 * montrent ce qui se passe (demande qui monte, réflexion, outil, réponse qui descend). En dessous, la conversation.
 * 🔗 (réglage, retenu par appareil) : après « Jarvis » ou « Friday », la suite va au même modèle sans redire le
 * mot-clé ; la pastille « → Jarvis ✕ » au-dessus de la saisie montre à qui l'on parle, ✕ le lâche.
 * Une seule conversation ; le service choisit l'étage à chaque message :
 *   🏠 Maison   phrase comprise par Assist (local, gratuit) — essayé en premier ;
 *   ⚡ Jarvis   mot « Jarvis » dans la phrase : Claude Haiku 5.5, demande courte sur la maison ou recherche simple ;
 *   🧠 Friday   mot « Friday » dans la phrase : Claude Opus 5.5, tâches complexes (administrateurs).
 * La réponse s'affiche au fil de l'eau (flux SSE) ; les outils utilisés (fichiers lus, maison, web) s'affichent
 * en gris, la réflexion résumée est repliée. 🎤 : dictée par la chaîne vocale de HA (micro → Whisper du serveur,
 * pipeline « Jarvis », fin au silence ; marche dans l'appli iPhone), sinon dictée du navigateur ; 2e appui = stop.
 * 📎 : joindre des images (réduites ici à ~1600 px) ou des PDF ; ils partent à Edith (ou à Friday s'il est appelé).
 * Les fichiers que le code d'Edith produit (graphique, tableur) s'affichent sous sa réponse.
 * Coûts (conversation, jetons, mois) en haut à droite du schéma.
 * 🔊 : réponse lue à voix haute avec la voix Piper de HA (la même que Jarvis) ; toujours lue quand la question
 * a été dictée au 🎤, et le micro se rouvre après la réponse lue (conversation à la voix ; silence = fin).
 * Une réponse longue : on lit le début, la suite reste à l'écran.
 * 🎓 Prof (« apprenti » dans le service) : transforme les phrases « pas comprises » en phrases maison avec Opus ;
 * sa bulle dans le schéma montre s'il étudie (lien vers Opus) ou enseigne une phrase à Jarvis ; la toucher ouvre
 * Bureau → Prof (carte jarvis-prof-card, plus bas : rapports, phrases en attente).
 *
 *   type: custom:jarvis-chat-card
 *   api: …/api     # par défaut : https://<hôte>:8451/api en HTTPS, http://<hôte>:8100/api en HTTP
 */

// 📎 Fichier choisi → { nom, type, donnees (base64), apercu (petite image, seulement dans cette page) }
const MAX_COTE = 1568;                      // au-delà, Claude réduit l'image de toute façon : on envoie moins lourd
function lireEnDataURL(f) {
  return new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ko(r.error); r.readAsDataURL(f); });
}
async function preparerPiece(f) {
  const nom = f.name || "fichier";
  if (f.type === "application/pdf") {
    if (f.size > 20e6) throw new Error(`${nom} : PDF trop gros (20 Mo au plus)`);
    return { nom, type: f.type, donnees: (await lireEnDataURL(f)).split(",")[1], apercu: "" };
  }
  if (!f.type.startsWith("image/")) throw new Error(`${nom} : seulement des images ou des PDF`);
  if (f.type === "image/gif") {                       // animé : on le garde tel quel
    if (f.size > 5e6) throw new Error(`${nom} : GIF trop gros (5 Mo au plus)`);
    const url = await lireEnDataURL(f);
    return { nom, type: f.type, donnees: url.split(",")[1], apercu: url };
  }
  const img = await new Promise((ok, ko) => {         // photo (HEIC de l'iPhone compris) → JPEG réduit
    const i = new Image(), u = URL.createObjectURL(f);
    i.onload = () => { URL.revokeObjectURL(u); ok(i); };
    i.onerror = () => { URL.revokeObjectURL(u); ko(new Error(`${nom} : image illisible`)); };
    i.src = u;
  });
  const k = Math.min(1, MAX_COTE / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
  cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
  const url = cv.toDataURL("image/jpeg", 0.85);
  const pt = document.createElement("canvas"), kp = 96 / Math.max(cv.width, cv.height);
  pt.width = Math.round(cv.width * kp); pt.height = Math.round(cv.height * kp);
  pt.getContext("2d").drawImage(cv, 0, 0, pt.width, pt.height);
  return { nom: nom.replace(/\.[^.]*$/, "") + ".jpg", type: "image/jpeg", donnees: url.split(",")[1], apercu: pt.toDataURL("image/jpeg", 0.7) };
}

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
  local: { badge: "Maison · local", cls: "b-local" },
  haiku: { badge: "Jarvis · Haiku", cls: "b-haiku" },
  sonnet: { badge: "Edith · Sonnet", cls: "b-sonnet" },
  opus: { badge: "Friday · Opus", cls: "b-opus" },
};

// ── Schéma ───────────────────────────────────────────────────────────────────
// Liens tracés du nœud le plus proche de Jarvis vers l'autre : « aller » = vers le nuage / la maison.
const NUAGE = "M -62,26 A 22,22 0 0 1 -58,-12 A 30,30 0 0 1 -8,-34 A 28,28 0 0 1 44,-14 A 22,22 0 0 1 62,26 Z";
// Jarvis (Haiku) au centre, chef d'orchestre : Friday (Opus) à gauche, Edith (Sonnet) à droite, son nuage au-dessus.
const LIENS = {
  jm: { d: "M 350,251 L 479,255", t: [415, 243, "middle"] },          // Jarvis → Maison
  jh: { d: "M 300,200 L 300,90", t: [308, 150, "start"] },            // Jarvis → Haiku (son propre modèle)
  jf: { d: "M 257,224 L 198,187", t: [232, 194, "start"] },             // Jarvis → Friday
  je: { d: "M 343,224 L 402,187", t: [368, 194, "end"] },             // Jarvis → Edith
  es: { d: "M 442,142 L 465,90", t: [462, 122, "start"] },            // Edith → Sonnet
  fo: { d: "M 158,142 L 135,90", t: [138, 122, "end"] },              // Friday → Opus
  pj: { d: "M 251,252 L 127,262", t: [190, 249, "middle"] },          // Jarvis → Prof
  po: { d: "M 92,233 L 92,90", t: [100, 150, "start"] },              // Prof → Opus
};
const REPOS = { jarvis: "Prêt", friday: "développement", edith: "discussion", opus: "API Claude", haiku: "API Claude",
                sonnet: "API Claude", maison: "Assist local",
                prof: "phrases à apprendre" };

// Icônes au trait (boutons de la carte)
const ICO = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  poubelle: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  son: '<path d="M4 9v6h4l5 4V5L8 9Z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  muet: '<path d="M4 9v6h4l5 4V5L8 9Z"/><path d="m17 9 5 6M22 9l-5 6"/>',
  lien: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  trombone: '<path d="M20 11.5 12.3 19a5 5 0 0 1-7.1-7.1L13 4.2a3.3 3.3 0 0 1 4.7 4.7l-7.6 7.6a1.7 1.7 0 0 1-2.4-2.4l7-7"/>',
  micro: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  envoyer: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  schema: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.3 11 15.7 7M8.3 13l7.4 4"/>',
  fichier: '<path d="M6 3h8l4 4v14H6Z"/><path d="M14 3v4h4"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 8"/>',
  telecharger: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
};
const ic = (n, t = 18) => `<svg viewBox="0 0 24 24" width="${t}" height="${t}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[n]}</svg>`;
// sans l'emoji de tête (lignes d'outils envoyées par le service : « 🏠 … », « 🌐 … »)
const sansEmoji = (t) => String(t ?? "").replace(/^\s*(\p{Extended_Pictographic}|[\u2600-\u27BF])\uFE0F?\s*/u, "");

// ── Orbe : sphère de points (Fibonacci) dessinée sur un canvas, animée selon l'état de Jarvis ──────────────
const TEINTES = { jarvis: "--hl-accent", maison: "--hl-accent", edith: "#4fb8a8", friday: "#7c9cff", erreur: "--hl-err" };
class Orbe {
  constructor(canvas) {
    this.cv = canvas; this.ctx = canvas.getContext("2d"); this.etat = "repos"; this.agent = "jarvis";
    this.t = 0; this.amp = 0; this.vit = 0.15; this.lum = 0.35; this.pts = [];
    const n = 720;
    for (let i = 0; i < n; i++) {
      const y = 1 - (i / (n - 1)) * 2, r = Math.sqrt(1 - y * y), th = i * 2.399963;
      this.pts.push([Math.cos(th) * r, y, Math.sin(th) * r, th]);
    }
    this.calme = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  couleur(nom) {
    const v = TEINTES[nom] || TEINTES.jarvis;
    if (!v.startsWith("--")) return v;
    return getComputedStyle(this.cv).getPropertyValue(v).trim() || (nom === "erreur" ? "#e5675d" : "#f0a23b");
  }
  regler(etat, agent) {
    if (etat) this.etat = etat;
    if (agent) this.agent = agent;
    this.teinte = this.couleur(this.etat === "erreur" ? "erreur" : this.agent);
    this.gris = getComputedStyle(this.cv).getPropertyValue("--hl-faint").trim() || "#8e95a1";
    if (this.calme) this.dessiner();
  }
  demarrer() { if (this.calme) { this.dessiner(); return; } if (!this.raf) this.raf = requestAnimationFrame((t) => this.boucle(t)); }
  arreter() { cancelAnimationFrame(this.raf); this.raf = null; }
  boucle(t) {
    this.raf = null;
    if (!this.cv.isConnected) return;
    const dt = Math.min(0.05, (t - (this.avant || t)) / 1000); this.avant = t;
    // cibles par état : amplitude de la déformation, vitesse de rotation, part des points allumés
    const C = { repos: [0, 0.15, 0.3], ecoute: [0.12, 0.35, 0.7], reflechit: [0.07, 0.9, 0.55], repond: [0.1, 0.45, 0.85], erreur: [0.02, 0.1, 0.5] }[this.etat] || [0, 0.15, 0.3];
    const k = Math.min(1, dt * 3);
    this.amp += (C[0] - this.amp) * k; this.vit += (C[1] - this.vit) * k; this.lum += (C[2] - this.lum) * k;
    this.t += dt;
    this.rot = (this.rot || 0) + dt * this.vit;
    this.dessiner();
    if (!document.hidden) this.raf = requestAnimationFrame((x) => this.boucle(x));
    else document.addEventListener("visibilitychange", () => this.demarrer(), { once: true });
  }
  dessiner() {
    const cv = this.cv, dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth || 180;
    if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(W * dpr); }
    const c = this.ctx, R = W * 0.34, a = this.rot || 0.6, ca = Math.cos(a), sa = Math.sin(a), tl = 0.35, ct = Math.cos(tl), st = Math.sin(tl);
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, W, W);
    const teinte = this.teinte || "#f0a23b", gris = this.gris || "#8e95a1", proj = [];
    for (const [x0, y0, z0, th] of this.pts) {
      const onde = 1 + this.amp * Math.sin(th * 3 + y0 * 5 + this.t * (this.etat === "ecoute" ? 5 : 2.4));
      const x = x0 * onde, y = y0 * onde, z = z0 * onde;
      const xr = x * ca + z * sa, zr = -x * sa + z * ca;             // rotation autour de l'axe vertical
      const yr = y * ct - zr * st, zz = y * st + zr * ct;            // léger basculement vers nous
      proj.push([xr, yr, zz]);
    }
    proj.sort((p, q) => p[2] - q[2]);
    // la lumière balaie la sphère : les points proches du faisceau prennent la teinte
    const bx = Math.cos(this.t * 0.7) * 0.6, by = -0.35 + Math.sin(this.t * 0.5) * 0.25;
    for (const [x, y, z] of proj) {
      const prof = (z + 1) / 2, chaud = Math.hypot(x - bx, y - by) < this.lum * 1.6;
      c.globalAlpha = 0.12 + prof * 0.85;
      c.fillStyle = chaud ? teinte : gris;
      c.beginPath(); c.arc(W / 2 + x * R, W / 2 + y * R, 0.7 + prof * 1.5, 0, 6.2832); c.fill();
    }
    c.globalAlpha = 1;
  }
}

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
    ${nuage("opus", 120, "Opus 5.5")}${nuage("haiku", 300, "Haiku 5.5")}${nuage("sonnet", 480, "Sonnet 5.5")}
    ${rond("friday", 170, 170, 32, "Friday")}
    ${rond("edith", 430, 170, 32, "Edith")}
    ${rond("maison", 505, 255, 26, "Maison")}

    ${rond("prof", 95, 263, 30, "Prof")}
    ${rond("jarvis", 300, 250, 50, "Jarvis", "chef d'orchestre · maison · voix")}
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
    this._audio = new Audio();
    this._parle = false;
    this._route = "";
    this._audio.addEventListener("playing", () => {
      if (this._audio.src.startsWith("data:")) return;
      this._parle = true;
      if (!this._busy) this._noeud("jarvis", "actif pense", "parle");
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
    this._pieces = [];          // 📎 en attente d'envoi
    this._blobs = {};           // fichiers produits par Edith, déjà téléchargés (id → URL locale)
  }

  disconnectedCallback() { clearTimeout(this._minuteProf); this._minuteProf = null; this._orbe?.arreter(); }
  connectedCallback() {
    if (this._hass && !this._minuteProf) this._suivreProf();
    if (this._hass) this._prendreDemande();
    if (this._orbe) { this._orbe.regler(); this._orbe.demarrer(); }
  }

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
    if (id === "jarvis") this._peindreOrbe(etat, statut);
    const g = this.shadowRoot.getElementById(`n_${id}`);
    if (!g) return;
    g.classList.remove("actif", "pense", "erreur");
    if (etat) etat.split(" ").forEach((c) => g.classList.add(c));
    this.shadowRoot.getElementById(`s_${id}`).textContent = statut ?? REPOS[id];
  }

  // État de l'orbe et agent actif, d'après l'état du nœud Jarvis du schéma
  _peindreOrbe(etat = "", statut = null) {
    if (!this._el?.etatTxt) return;
    const txt = sansEmoji(statut ?? "");
    let e = "repos";
    if (/erreur/.test(etat)) e = "erreur";
    else if (/écoute/.test(txt)) e = "ecoute";
    else if (/parle|réponds|fait|terminé/.test(txt)) e = "repond";
    else if (/pense/.test(etat) || /analyse|trie|transcription|→/.test(txt)) e = "reflechit";
    else if (/actif/.test(etat)) e = "repond";
    const LIB = { repos: "Au repos", ecoute: "À l'écoute", reflechit: "Réfléchit", repond: "Répond", erreur: "Erreur" };
    const route = this._busy || e !== "repos" ? this._route : "";
    const agent = ({ local: "maison", haiku: "jarvis", sonnet: "edith", opus: "friday" })[route]
      || (e === "repos" ? this._interlocuteur() : null) || (e === "repos" ? "" : "jarvis");
    this._el.etatTxt.textContent = e === "repos" && txt && !/^Prêt$/.test(txt) ? txt : (e === "repos" ? LIB.repos : `${LIB[e]}${txt && e !== "erreur" ? " · " + txt : ""}`);
    this._el.etatj.dataset.etat = e;
    for (const s of this._el.agents.querySelectorAll("[data-a]")) s.classList.toggle("actif", s.dataset.a === agent);
    this._el.agents.querySelector('[data-a="friday"]').hidden = !this._hass?.user?.is_admin;
    this._orbe?.regler(e, agent || "jarvis");
  }

  _schemaRepos() {
    Object.keys(LIENS).forEach((k) => this._lien(k));
    Object.keys(REPOS).forEach((k) => this._noeud(k));
    const qui = this._interlocuteur();
    if (qui) this._noeud("jarvis", "", `suite : ${({ friday: "Friday", edith: "Edith" })[qui] || "Jarvis"}`);
    const admin = !!this._hass?.user?.is_admin;
    ["n_friday", "n_opus", "l_jf", "l_fo"].forEach((id) => this.shadowRoot.getElementById(id)?.classList.toggle("off", !admin));
    this._peindreProf();
  }

  // ── Prof : état lu toutes les 15 s (4 s pendant un cours), dessiné dans le schéma ──
  async _suivreProf() {
    clearTimeout(this._minuteProf);
    try { this._prof = await this._api("GET", "/prof"); } catch (e) { this._prof = null; }
    this._peindreProf();
    if (this._hass?.user?.is_admin) {
      try { this._validation = await this._api("GET", "/friday/attente"); } catch (e) { this._validation = null; }
      this._peindreValidation();
    }
    if (this.isConnected) this._minuteProf = setTimeout(() => this._suivreProf(), this._prof?.en_cours ? 4000 : 15000);
  }

  // ── Validation des mises en service de Friday (hors périmètre automatique) ──────────────────────────
  // Même chose que les boutons de la notification iPhone : la carte envoie l'événement HA « friday_reponse »
  // (fire_event, réservé aux administrateurs) → automatisation packages/friday.yaml → script de l'hôte.
  _peindreValidation() {
    const el = this._el && this._el.validation;
    if (!el) return;
    const v = this._validation || {}, att = v.attente || [];
    if (this._envoiValid && !att.some((a) => a.id === this._envoiValid)) this._envoiValid = null;   // traitée
    const recent = (v.journal || []).filter((j) => Date.now() - new Date(j.quand).getTime() < 30 * 60 * 1000
      && /en service|annulé|refusé|impossible|expirée|erreur/.test(j.statut || "")
      && !/rien à faire|en attente/.test(j.statut || ""))[0];
    const heure = (t) => new Date(typeof t === "number" ? t * 1000 : t).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    let h = att.map((a) => `
      <div class="valid" data-id="${esc(a.id)}">
        <div class="valid-t">Friday attend ta validation <small>· ${esc(heure(a.quand))}</small></div>
        ${a.resume ? `<div class="valid-r">${esc(a.resume)}</div>` : ""}
        <div class="valid-s">${(a.sujets || []).map((x) => `• ${esc(x)}`).join("<br>")}</div>
        <div class="valid-f">Hors périmètre : ${(a.fichiers || []).map((f) => esc(f)).join(", ")}</div>
        <div class="valid-n">Vérifié : s'applique au dépôt, syntaxe, aucun secret. Pas relu par un humain.</div>
        <div class="valid-b">${this._envoiValid === a.id ? `<span>envoyé au serveur…</span>`
          : `<button class="v-non" data-v="NON">Refuser</button><button class="v-ok" data-v="OK">Mettre en service</button>`}</div>
      </div>`).join("");
    if (recent && !att.length) {
      const ok = recent.ok && recent.statut === "en service";
      h += `<div class="valid ${ok ? "fait" : "echec"}"><div class="valid-t">${ok ? "Mis en service" : esc(recent.statut)}
        <small>· ${esc(heure(recent.quand))}</small></div>
        <div class="valid-s">${(recent.sujets || []).map((x) => `• ${esc(x)}`).join("<br>")}</div>
        <div class="valid-n">${esc(recent.detail || "")}</div></div>`;
    }
    el.innerHTML = h;
    el.style.display = h ? "" : "none";
  }

  async _repondreValidation(id, choix) {
    if (choix === "OK" && !confirm("Mettre ce changement de Friday en service ?")) return;
    if (choix === "NON" && !confirm("Refuser ce changement ? La branche reste dans l'atelier.")) return;
    this._envoiValid = id; this._peindreValidation();
    try {
      await this._hass.callWS({ type: "fire_event", event_type: "friday_reponse", event_data: { action: `FRIDAY_${choix}_${id}` } });
    } catch (e) {
      this._envoiValid = null; this._msg = `Validation impossible : ${e.message || e}`; this._paint(); return;
    }
    clearTimeout(this._minuteProf);
    this._minuteProf = setTimeout(() => this._suivreProf(), 3000);   // suivre le résultat de près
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
    const statut = recent ? (d.statut === "appris" ? "✓ phrase apprise" : d.statut === "impossible" ? "pas pour moi" : "erreur")
      : p.non_lus ? `${p.non_lus} rapport${p.non_lus > 1 ? "s" : ""} non lu${p.non_lus > 1 ? "s" : ""}`
      : p.en_attente ? `${p.en_attente} en attente` : "rien à apprendre";
    this._noeud("prof", (recent && d.statut === "appris") || p.non_lus ? "actif" : "", statut);
    if (!this._busy && this._route !== "opus") this._noeud("opus");
  }

  // Un événement du flux → schéma. outil_debut : nom de l'outil ; outil : ligne lisible.
  _schema(type, d) {
    if (type === "route") this._route = d.modele;
    const r = this._route;
    // chemin de chaque modèle : lien Jarvis → agent, lien agent → nuage, agent (Haiku = Jarvis lui-même)
    const CH = { opus: ["jf", "fo", "friday"], sonnet: ["je", "es", "edith"] };
    const ch = CH[r];
    const nuage = r === "opus" ? "opus" : r === "sonnet" ? "sonnet" : "haiku";
    const montee = (texte) => {                           // demande / résultat d'outil qui remonte au modèle
      if (ch) { this._lien(ch[0], "aller"); this._lien(ch[1], "aller", texte); this._noeud(ch[2], "actif", "transmet"); }
      else this._lien("jh", "aller", texte);
    };
    const descente = (texte) => {                         // ce qui redescend du modèle vers Jarvis
      if (ch) { this._lien(ch[1], "retour"); this._lien(ch[0], "retour", texte); }
      else this._lien("jh", "retour", texte);
    };
    if (type === "depart") {
      this._schemaRepos();
      this._route = "";
      this._noeud("jarvis", "actif pense", "j'analyse…");
      if (/\bfra[iï]?d(ay|é|e)\b/i.test(d)) { this._lien("jf", "aller", "tâche"); this._noeud("friday", "actif", "prépare"); }
      else if (/\b[eé]d+ith\b/i.test(d)) { this._lien("je", "aller", "demande"); this._noeud("edith", "actif", "prépare"); }
      else { this._lien("jm", "aller", "phrase connue ?"); this._noeud("maison", "actif", "cherche"); }
    } else if (type === "route") {
      this._lien("jm");
      this._noeud("maison");
      if (d.modele === "local") {
        this._lien("jm", "retour", "compris");
        this._noeud("maison", "actif", "fait");
        this._noeud("jarvis", "actif", "maison");
      } else {
        this._noeud("jarvis", "actif pense", d.modele === "opus" ? "→ Friday" : d.modele === "sonnet" ? "→ Edith" : "je trie…");
        montee(d.par ? "confié" : "demande");
        this._noeud(nuage, "actif", "attend…");
      }
    } else if (type === "confie") {                       // Jarvis passe la main : son nuage se calme, l'agent s'allume
      this._lien("jh");
      this._noeud("haiku");
      const ag = d.vers === "opus" ? "friday" : "edith";
      this._noeud("jarvis", "actif", `→ ${ag === "friday" ? "Friday" : "Edith"}`);
      this._lien(ag === "friday" ? "jf" : "je", "aller", String(d.raison || "").slice(0, 18));
      this._noeud(ag, "actif", "reçoit");
    } else if (type === "pensee" && r !== "local") {
      this._noeud(nuage, "actif pense", "réfléchit…");
      montee("");
    } else if (type === "outil_debut") {
      const nom = d.nom || "";
      if (nom === "web_search" || nom === "web_fetch") { this._noeud(nuage, "actif pense", nom === "web_fetch" ? "lit le web" : "cherche sur le web"); montee(""); }
      else if (nom.startsWith("ha_")) {
        descente("outil");
        this._lien("jm", "aller", "outil");
        this._noeud("maison", "actif", nom === "ha_action" ? "agit" : "lit");
        this._noeud(nuage, "actif", "attend l'outil");
      } else if (ch) {
        this._lien(ch[1], "retour", "outil");
        this._lien(ch[0]);
        this._noeud(ch[2], "actif pense", "outil…");
        this._noeud(nuage, "actif", "attend l'outil");
      }
    } else if (type === "outil") {
      const ligne = String(d).replace(/^\S+\s/, "").slice(0, 28);
      if (String(d).startsWith("🏠")) this._noeud("maison", "actif", "ok");
      else if (String(d).startsWith("🌐")) this._noeud(nuage, "actif pense", ligne.replace(/^cherche sur le web : /, "").slice(0, 16));
      else if (ch) this._noeud(ch[2], "actif pense", ligne.slice(0, 26));
      setTimeout(() => { if (this._busy && this._route === r) { this._lien("jm"); montee("résultat"); } }, 600);
    } else if (type === "texte" && r !== "local") {
      this._lien("jm");
      this._noeud("maison");
      if (ch) this._noeud(ch[2], "actif", "transmet");
      this._noeud(nuage, "actif", "écrit…");
      descente("réponse");
      this._noeud("jarvis", "actif", "je réponds");
    } else if (type === "fin") {
      setTimeout(() => {
        if (this._busy) return;
        this._schemaRepos();
        if (this._parle) this._noeud("jarvis", "actif pense", "parle");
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
    this._prendreDemande();
    if (first) { this._refresh(); this._schemaRepos(); this._suivreProf(); }
  }

  getCardSize() { return 14; }

  // Demande venue d'une autre page (bouton « Ouvrir avec Jarvis » des Listes : sessionStorage « jarvis-demande ») :
  // nouvelle conversation, texte écrit dans la saisie, PAS envoyé (Hugo relit, choisit Jarvis / Friday, envoie).
  _prendreDemande() {
    let t = null;
    try { t = sessionStorage.getItem("jarvis-demande"); if (t !== null) sessionStorage.removeItem("jarvis-demande"); } catch (e) { /* rien */ }
    if (t !== null) { this._demande = t; this._restaure = true; this._conv = null; }
    if (this._demande == null || !this._el || this._busy) return;
    const texte = this._demande;
    this._demande = null;
    this._conv = null;
    this._paint();
    const z = this._el.saisie;
    z.value = texte;
    this._ajusterSaisie();
    requestAnimationFrame(() => this._ajusterSaisie());   // une fois la page affichée (hauteur réelle du texte)
    z.focus();
    z.setSelectionRange(z.value.length, z.value.length);
  }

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
    // Première fois : on rouvre la conversation laissée ouverte (retenue par appareil)
    if (!this._restaure) {
      this._restaure = true;
      let id = "";
      try { id = localStorage.getItem("jarvis-conv") || ""; } catch (e) { /* rien */ }
      if (!this._conv && id && this._convs.some((c) => c.id === id)) return this._ouvrir(id);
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
    const pieces = this._pieces;
    if ((!texte && !pieces.length) || this._busy) return;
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
      this._ajusterSaisie();
      this._pieces = [];
      this._peindrePieces();
      this._schema("depart", texte);
      const rep = { role: "assistant", texte: "", pensee: "", outils: [], fichiers: [], enCours: true, modele: "" };
      this._conv.affichage.push({ role: "user", texte, pieces: pieces.map(({ nom, type, apercu }) => ({ nom, type, apercu })) }, rep);
      this._paint();
      this._basDePage();
      await this._flux(texte, rep, pieces);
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
  async _flux(texte, rep, pieces = []) {
    const r = await fetch(`${this._config.api}/conversations/${this._conv.id}/messages`, {
      method: "POST", cache: "no-store",
      headers: { Authorization: `Bearer ${await this._token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ texte, garder: this._garder, oublier: this._oublier,
                             ...(pieces.length ? { pieces: pieces.map(({ nom, type, donnees, apercu }) => ({ nom, type, donnees, apercu })) } : {}) }),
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
        if (type !== "fichier") this._schema(type, d);
        if (type === "fichier") (rep.fichiers = rep.fichiers || []).push(d);
        else if (type === "route") { rep.modele = d.modele; rep.suite = !!d.suite; }
        else if (type === "confie") { Object.assign(rep, { texte: "", pensee: "", outils: [], par: "haiku", raison: d.raison || "" }); }
        else if (type === "texte") rep.texte += d;
        else if (type === "pensee") rep.pensee += d;
        else if (type === "outil") rep.outils.push(d);
        else if (type === "fin") {
          Object.assign(this._conv, { cout: d.cout, jetons: d.jetons, interlocuteur: d.interlocuteur });
          if (this._depense) this._depense.usd = d.mois;
          this._oublier = false;
          this._peindreCouts();
        }
        else if (type === "erreur") this._conv.affichage.push({ role: "erreur", texte: d });
      }
      if (Date.now() - peint > 120) { peint = Date.now(); this._peindreMessages(); this._basDePage(true); }
    }
    this._peindreMessages();
    this._basDePage(true);
  }

  // Dictée : d'abord la chaîne vocale de HA (micro → Whisper du serveur, comme l'Assist de HA : marche dans l'appli
  // iPhone, où la reconnaissance du navigateur est absente ou refusée), sinon celle du navigateur.
  // auto : micro rouvert après une réponse lue. 2e appui sur 🎤 pendant l'écoute : on arrête et on transcrit.
  async _dicter(auto = false) {
    if (this._ecoute) { if (this._finMicro) this._finMicro(); return; }
    if (this._busy) return;
    try {
      if (await this._dicterHA(auto)) return;
    } catch (e) {
      console.warn("Jarvis : dictée par HA impossible", e);
      if (e && e.name === "NotAllowedError") {
        this._msg = auto ? "Le micro ne s'est pas rouvert : touche le micro." : "Micro refusé : autorise le micro pour l'appli Home Assistant (Réglages de l'iPhone).";
        this._paint(); return;
      }
    }
    this._dicterNavigateur(auto);
  }

  // Chaîne vocale de HA, étape « stt » seule : audio PCM 16 kHz 16 bits mono envoyé en binaire sur le WebSocket de HA
  // (assist_pipeline/run) ; HA détecte la fin de la phrase (silence) et renvoie le texte. false = pas disponible.
  async _dicterHA(auto) {
    const conn = this._hass && this._hass.connection;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !conn || !conn.socket) return false;
    if (this._pipeline === undefined) {
      const l = await this._hass.callWS({ type: "assist_pipeline/pipeline/list" });
      const avecStt = (l.pipelines || []).filter((p) => p.stt_engine);
      const p = avecStt.find((x) => /jarvis/i.test(x.name)) || avecStt.find((x) => x.id === l.preferred_pipeline) || avecStt[0];
      this._pipeline = p ? p.id : null;
    }
    if (!this._pipeline) return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    const base = !auto && this._el.saisie.value ? this._el.saisie.value + " " : "";
    if (auto) this._el.saisie.value = "";
    this._ecoute = true;
    this._el.micro.classList.add("actif");
    this._noeud("jarvis", "actif", "j'écoute");
    this._debloquerAudio();
    let stream, src, proc, unsub, handler = null, fini = false, envoyer = true, minuteur;
    const attente = [];                               // audio capté avant que HA donne le canal binaire
    const envoi = (pcm) => {
      const b = new Uint8Array(pcm.byteLength + 1); b[0] = handler; b.set(new Uint8Array(pcm.buffer), 1);
      conn.socket.send(b);
    };
    const finirAudio = () => {                        // plus de son : coupe le micro, prévient HA (octet seul)
      if (!envoyer) return;
      envoyer = false;
      try { proc && proc.disconnect(); src && src.disconnect(); } catch (e) { /* rien */ }
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (handler !== null) conn.socket.send(new Uint8Array([handler]));
      if (!fini) this._noeud("jarvis", "actif pense", "transcription");
    };
    const terminer = (texte, erreur) => {
      if (fini) return;
      fini = true;
      clearTimeout(minuteur);
      finirAudio();
      if (unsub) { try { unsub(); } catch (e) { /* rien */ } }
      this._finMicro = null;
      this._ecoute = false;
      this._el.micro.classList.remove("actif");
      if (erreur) { this._msg = `Dictée : ${erreur}`; this._paint(); }
      if (texte && texte.trim()) { this._el.saisie.value = base + texte.trim(); this._dicte = true; this._envoyer(); }
      else if (!this._busy) this._schemaRepos();      // silence : fin de la conversation à la voix
    };
    this._finMicro = finirAudio;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!this._ctx || this._ctx.state === "closed") this._ctx = new AC();
      await this._ctx.resume();
      const ratio = this._ctx.sampleRate / 16000;
      src = this._ctx.createMediaStreamSource(stream);
      proc = this._ctx.createScriptProcessor(4096, 1, 1);
      proc.onaudioprocess = (ev) => {
        if (!envoyer) return;
        const f = ev.inputBuffer.getChannelData(0), n = Math.floor(f.length / ratio), pcm = new Int16Array(n);
        for (let i = 0; i < n; i++) {                 // 48 / 44,1 kHz → 16 kHz : moyenne de chaque tranche
          const a = Math.floor(i * ratio), b = Math.min(f.length, Math.floor((i + 1) * ratio));
          let s = 0; for (let j = a; j < b; j++) s += f[j];
          const v = Math.max(-1, Math.min(1, s / Math.max(1, b - a)));
          pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
        }
        if (handler === null) attente.push(pcm); else envoi(pcm);
      };
      src.connect(proc); proc.connect(this._ctx.destination);
      unsub = await conn.subscribeMessage((ev) => {
        if (ev.type === "run-start") {
          handler = ev.data.runner_data.stt_binary_handler_id;
          if (envoyer) attente.splice(0).forEach(envoi); else conn.socket.send(new Uint8Array([handler]));
        } else if (ev.type === "stt-vad-end") finirAudio();
        else if (ev.type === "stt-end") terminer(((ev.data || {}).stt_output || {}).text || "");
        else if (ev.type === "error") terminer("", ev.data && ev.data.code === "stt-no-text-recognized" ? "" : ((ev.data || {}).message || "erreur"));
        else if (ev.type === "run-end") terminer("");
      }, { type: "assist_pipeline/run", start_stage: "stt", end_stage: "stt", pipeline: this._pipeline,
           input: { sample_rate: 16000 }, timeout: 60 });
      minuteur = setTimeout(finirAudio, 30000);       // 30 s au plus
    } catch (e) {
      fini = true; finirAudio(); this._finMicro = null;
      this._ecoute = false; this._el.micro.classList.remove("actif");
      if (!this._busy) this._schemaRepos();
      throw e;
    }
    return true;
  }

  // Reconnaissance vocale du navigateur (Chrome, Safari) : secours si la chaîne vocale de HA n'est pas utilisable
  _dicterNavigateur(auto = false) {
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
    this._noeud("jarvis", "actif", "j'écoute");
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
      if (auto && ev.error === "not-allowed") { this._msg = "Le navigateur n'a pas rouvert le micro : touche le micro."; this._paint(); }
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
        ha-card { display: flex; flex-direction: column; font-family: var(--hl-sans, inherit);
                  height: calc(100dvh - var(--header-height, 56px) - env(safe-area-inset-top, 0px) - var(--hl-barre-h, 0px));
                  min-height: 520px; overflow: hidden; border-radius: 0; border: none; background: var(--hl-bg, var(--card-background-color)); }
        svg { flex: none; }
        /* orbe et état */
        .tete { flex: none; position: relative; display: grid; justify-items: center; gap: 6px; padding: 10px 12px 8px; }
        .orbe { width: min(200px, 26dvh); aspect-ratio: 1; display: block; cursor: pointer; border-radius: 50%; }
        .orbe:focus-visible { outline: 2px solid var(--hl-accent, var(--primary-color)); outline-offset: 4px; }
        .etatj { display: flex; gap: 8px; align-items: center; font: 500 11.5px var(--hl-mono, monospace); letter-spacing: .08em;
                 text-transform: uppercase; color: var(--hl-mute, var(--secondary-text-color)); max-width: 92%; }
        .etatj span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .etatj i { width: 6px; height: 6px; border-radius: 50%; background: var(--hl-faint, var(--disabled-text-color)); flex: none; }
        .etatj:not([data-etat="repos"]) i { background: var(--hl-accent, var(--primary-color)); }
        .etatj[data-etat="erreur"] i { background: var(--hl-err, var(--error-color)); }
        .agents { display: flex; gap: 14px; font-size: 12px; color: var(--hl-faint, var(--secondary-text-color)); }
        .agents .actif { color: var(--hl-ink, var(--primary-text-color)); font-weight: 500; }
        .outils-tete { position: absolute; top: 8px; left: 12px; }
        .schema { flex: none; padding: 4px 8px 0; justify-content: center; display: flex; }
        .schema[hidden] { display: none; }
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
        .petit { border: 1px solid var(--divider-color); background: var(--hl-surface, none); color: var(--primary-text-color);
                 border-radius: 8px; padding: 6px 8px; font: inherit; font-size: 12.5px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
        .petit:disabled { opacity: .4; }
        .couts { position: absolute; top: 10px; right: 12px; text-align: right; font: 400 11px var(--hl-mono, monospace); white-space: nowrap;
                 color: var(--hl-mute, var(--secondary-text-color)); pointer-events: none; display: grid; gap: 2px; }
        .couts span:empty { display: none; }
        #k_mois { font-weight: 600; color: var(--primary-text-color); }
        .nouveau { font-size: .75em; padding: 0 6px; border-radius: 8px; background: var(--primary-color);
                   color: var(--text-primary-color, #fff); margin-left: 4px; }
        .messages { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
        .validation { padding: 10px 12px 0; display: flex; flex-direction: column; gap: 8px; max-height: 45%; overflow-y: auto; }
        .valid { border: 1px solid rgba(255, 181, 71, .55); background: rgba(255, 181, 71, .09); border-radius: 12px;
                 padding: 10px 12px; font-size: .92em; line-height: 1.4; }
        .valid.fait { border-color: rgba(74, 222, 128, .5); background: rgba(74, 222, 128, .08); }
        .valid.echec { border-color: rgba(219, 68, 55, .5); background: rgba(219, 68, 55, .08); }
        .valid-t { font-weight: 600; } .valid-t small { font-weight: 400; color: var(--secondary-text-color); }
        .valid-r { margin-top: 4px; }
        .valid-s, .valid-f, .valid-n { margin-top: 4px; color: var(--secondary-text-color); font-size: .92em; word-break: break-word; }
        .valid-b { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; color: var(--secondary-text-color); }
        .valid-b button { font: inherit; padding: 6px 12px; border-radius: 8px; cursor: pointer;
                          border: 1px solid var(--divider-color, #555); background: none; color: var(--primary-text-color); }
        .valid-b .v-ok { background: #2e9d5a; border-color: #2e9d5a; color: #fff; font-weight: 600; }
        .user { align-self: flex-end; max-width: 85%; background: var(--hl-raised, var(--secondary-background-color)); color: var(--primary-text-color);
                padding: 8px 12px; border-radius: 14px 14px 4px 14px; white-space: pre-wrap; word-break: break-word; }
        .assistant { align-self: flex-start; max-width: 95%; line-height: 1.45; word-break: break-word; }
        .assistant .h { font-weight: 600; margin-top: 6px; }
        .assistant .sp { height: 6px; }
        .assistant ul, .assistant ol { margin: 4px 0; padding-left: 22px; }
        .assistant code { background: var(--secondary-background-color); padding: 1px 4px; border-radius: 4px; font-size: .9em; }
        .assistant pre { background: var(--secondary-background-color); padding: 8px; border-radius: 8px; overflow-x: auto; }
        .assistant pre code { padding: 0; background: none; }
        .outil { font-size: .8em; color: var(--secondary-text-color); border-left: 2px solid var(--divider-color); padding-left: 8px; margin: 2px 0; }
        .badge { display: inline-flex; align-items: center; gap: 6px; font: 500 10.5px var(--hl-mono, monospace); letter-spacing: .07em;
                 text-transform: uppercase; margin-bottom: 4px; color: var(--hl-mute, var(--secondary-text-color)); }
        .badge::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
        .b-local::before, .b-haiku::before { background: var(--hl-accent, var(--primary-color)); }
        .b-sonnet::before { background: #4fb8a8; } .b-opus::before { background: #7c9cff; }
        .passe { font-size: .8em; color: var(--secondary-text-color); margin-bottom: 4px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
        .redir { border: 1px solid var(--divider-color, #555); background: none; color: var(--secondary-text-color); cursor: pointer;
                 font: inherit; font-size: .95em; padding: 1px 8px; border-radius: 10px; }
        .redir:hover { color: var(--primary-text-color); }
        .relire { border: 0; background: none; cursor: pointer; padding: 4px 0; opacity: .55; color: var(--secondary-text-color); }
        .relire:hover { opacity: 1; }
        details { font-size: .85em; color: var(--secondary-text-color); }
        details div { white-space: pre-wrap; margin-top: 4px; }
        .erreur { align-self: stretch; color: var(--error-color); font-size: .9em; }
        .attente::after { content: "▍"; animation: cl 1s steps(1) infinite; }
        @keyframes cl { 50% { opacity: 0; } }
        .vide { margin: auto; text-align: center; color: var(--secondary-text-color); max-width: 420px; }
        .pieces { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 12px 0; }
        .pieces:empty { display: none; }
        .piece { display: inline-flex; align-items: center; gap: 6px; max-width: 220px; padding: 3px 6px 3px 3px; border-radius: 10px;
                 background: var(--secondary-background-color); border: 1px solid var(--divider-color); font-size: .8em; }
        .piece img { width: 36px; height: 36px; object-fit: cover; border-radius: 7px; }
        .piece .pdf { width: 36px; height: 36px; display: grid; place-items: center; color: var(--secondary-text-color); }
        .piece span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .piece button { border: 0; background: none; cursor: pointer; color: var(--secondary-text-color); font-size: 1.1em; padding: 0 2px; }
        .user .piece { background: rgba(0,0,0,.15); border-color: transparent; color: inherit; margin: 0 4px 4px 0; }
        .produits { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px; }
        .produits img { max-width: 100%; max-height: 360px; border-radius: 8px; cursor: zoom-in; background: #fff; }
        .produits button { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color); cursor: pointer;
                           font: inherit; font-size: .85em; padding: 4px 10px; border-radius: 10px; }
        .bas { display: flex; gap: 8px; padding: 8px 12px 12px; border-top: 1px solid var(--divider-color); align-items: flex-end; }
        textarea { flex: 1; resize: none; font: inherit; padding: 8px 10px; border-radius: 12px; min-height: 22px; max-height: 40vh;
                   background: var(--secondary-background-color); color: var(--primary-text-color); border: 1px solid var(--divider-color); }
        .rond { width: 40px; height: 40px; border-radius: 12px; border: 0; cursor: pointer; display: grid; place-items: center;
                background: var(--hl-ink, var(--primary-text-color)); color: var(--hl-bg, var(--card-background-color)); flex: none; }
        .rond.gris { background: var(--secondary-background-color); color: var(--primary-text-color); }
        .rond.actif { background: var(--error-color); }
        .rond:disabled { opacity: .5; }
        .ligne { padding: 6px 0; border-bottom: 1px solid var(--divider-color); }
        .ligne b { color: var(--primary-text-color); }
        .ok { color: var(--success-color, #43a047); } .ko { color: var(--warning-color, #ffa000); } .err { color: var(--error-color); }
      </style>
      <ha-card>
        <div class="tete">
          <button class="petit outils-tete" id="vueSchema" title="Montrer le schéma détaillé (qui fait quoi)">${ic("schema", 15)}Schéma</button>
          <canvas class="orbe" id="orbe" tabindex="0" role="button" aria-label="Parler à Jarvis (dictée)"></canvas>
          <div class="etatj" id="etatj" data-etat="repos"><i></i><span id="etatTxt">Au repos</span></div>
          <div class="agents" id="agents"><span data-a="maison">Maison</span><span data-a="jarvis">Jarvis</span><span data-a="edith">Edith</span><span data-a="friday">Friday</span></div>
          <div class="couts"><span id="k_conv"></span><span id="k_jetons"></span><span id="k_mois"></span></div>
        </div>
        <div class="schema" id="schema" hidden>${schemaSVG()}</div>
        <div class="haut">
          <select id="convs"></select>
          <button class="petit" id="nouvelle" title="Nouvelle conversation">${ic("plus", 16)}</button>
          <button class="petit" id="suppr" title="Supprimer cette conversation">${ic("poubelle", 16)}</button>
          <button class="petit" id="voix" title="Lire les réponses à voix haute">${ic("muet", 16)}</button>
          <button class="petit" id="garder" title="Garder l'interlocuteur">${ic("lien", 16)}</button>
        </div>
        <div class="validation" id="validation" style="display:none"></div>
        <div class="messages" id="messages"></div>
        <div class="pastille" id="pastille"></div>
        <div class="pieces" id="pieces"></div>
        <div class="bas">
          <button class="rond gris" id="joindre" title="Joindre une image ou un PDF">${ic("trombone")}</button>
          <input type="file" id="fichier" accept="image/*,application/pdf" multiple hidden>
          <button class="rond gris" id="micro" title="Dicter">${ic("micro")}</button>
          <textarea id="saisie" rows="1" placeholder="Écris à Jarvis…"></textarea>
          <button class="rond" id="envoyer" title="Envoyer">${ic("envoyer")}</button>
        </div>
      </ha-card>`;
    const $ = (id) => this.shadowRoot.getElementById(id);
    this._el = { validation: $("validation"), convs: $("convs"), messages: $("messages"), saisie: $("saisie"), envoyer: $("envoyer"),
                 micro: $("micro"), suppr: $("suppr"), pieces: $("pieces"), fichier: $("fichier"),
                 voix: $("voix"), garder: $("garder"), pastille: $("pastille"),
                 etatj: $("etatj"), etatTxt: $("etatTxt"), agents: $("agents") };
    this._orbe = new Orbe($("orbe"));
    $("orbe").addEventListener("click", () => this._dicter());
    $("orbe").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); this._dicter(); } });
    $("vueSchema").addEventListener("click", () => { const sc = $("schema"); sc.hidden = !sc.hidden; $("vueSchema").classList.toggle("on", !sc.hidden); });
    requestAnimationFrame(() => { this._orbe.regler(); this._orbe.demarrer(); });
    this._el.voix.addEventListener("click", () => this._basculerVoix());
    this._peindreValidation();
    this._el.validation.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-v]"), carte = b && b.closest(".valid");
      if (carte) this._repondreValidation(carte.dataset.id, b.dataset.v);
    });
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
      if (!new RegExp(`^${mot}\\b`, "i").test(t.value)) t.value = `${mot}, ` + t.value.replace(/^(jarvis|edith|friday),?\s*/i, "");
      t.focus();
    };
    $("n_haiku").addEventListener("click", () => prefixe("Jarvis"));
    $("n_friday").addEventListener("click", () => prefixe("Friday"));
    $("n_opus").addEventListener("click", () => prefixe("Friday"));
    $("n_edith").addEventListener("click", () => prefixe("Edith"));
    $("n_sonnet").addEventListener("click", () => prefixe("Edith"));
    $("n_maison").addEventListener("click", () => this._el.saisie.focus());
    $("n_jarvis").addEventListener("click", () => this._dicter());
    // Prof : ouvre Bureau → Prof (administrateurs ; la page Bureau leur est réservée)
    $("n_prof").addEventListener("click", () => {
      if (!this._hass?.user?.is_admin) return;
      history.pushState(null, "", "/bureau/prof");
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    });
    this._schemaRepos();
    // 🔊 sous une réponse : la relire
    this._el.messages.addEventListener("click", (e) => {
      const r = e.target.closest("button.redir");            // « plutôt Edith / Friday » : même question, autre agent
      if (r && !this._busy) {
        const aff = this._conv?.affichage || [];
        const q = aff.slice(0, +r.dataset.i).reverse().find((m) => m.role === "user");
        if (q) { this._el.saisie.value = `${r.dataset.mot}, ${q.texte.replace(/^\s*(ok\s+)?(jarvis|edith|friday)\s*,?\s*/i, "")}`; this._envoyer(); }
        return;
      }
      const f = e.target.closest("[data-f]");
      if (f) { this._ouvrirFichier(f.dataset.f, f.dataset.nom); return; }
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
    $("joindre").addEventListener("click", () => this._el.fichier.click());
    this._el.fichier.addEventListener("change", () => this._joindre([...this._el.fichier.files]));
    this._el.pieces.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-i]");
      if (b) { this._pieces.splice(+b.dataset.i, 1); this._peindrePieces(); }
    });
    this._el.saisie.addEventListener("paste", (e) => {        // coller une capture d'écran
      const f = [...(e.clipboardData?.files || [])];
      if (f.length) { e.preventDefault(); this._joindre(f); }
    });
    this._el.saisie.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); this._envoyer(); }
    });
    this._el.saisie.addEventListener("input", () => this._ajusterSaisie());
  }

  // hauteur de la saisie selon le texte : une ligne au repos, jusqu'à 40 % de l'écran pour une longue demande
  _ajusterSaisie() {
    const t = this._el && this._el.saisie;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight + 2, Math.max(160, Math.round(window.innerHeight * 0.4))) + "px";
  }

  _paint() {
    if (!this._el) return;
    if (this._restaure) {
      try { localStorage.setItem("jarvis-conv", this._conv?.id || ""); } catch (e) { /* rien */ }
    }
    const admin = !!this._hass?.user?.is_admin;
    this._el.convs.innerHTML = `<option value="">— Nouvelle conversation —</option>` + this._convs.map((c) =>
      `<option value="${c.id}" ${this._conv?.id === c.id ? "selected" : ""}>${esc(c.titre)}</option>`).join("");
    this._el.suppr.disabled = !this._conv;
    this._el.voix.innerHTML = ic(this._voix ? "son" : "muet", 16);
    this._el.garder.classList.toggle("on", this._garder);
    this._el.garder.title = this._garder
      ? "Interlocuteur gardé : la suite va au même agent (Edith, Friday…) sans repasser par Jarvis (toucher pour désactiver)"
      : "Interlocuteur non gardé : chaque message repasse par Jarvis, qui choisit l'agent (toucher pour activer)";
    const qui = this._interlocuteur();
    this._el.pastille.innerHTML = qui
      ? `<span class="${({ friday: "b-opus", edith: "b-sonnet" })[qui] || "b-haiku"}">→ ${({ friday: "Friday", edith: "Edith" })[qui] || "Jarvis"}</span>
         <span class="aide-p">la suite lui est adressée</span><button class="lacher" title="Lâcher : la suite ira à la maison">✕</button>`
      : "";
    this._el.voix.title = this._voix ? "Réponses lues à voix haute (toucher pour couper)" : "Lire les réponses à voix haute";
    this._peindreCouts();
    this._el.convs.title = (this._conv?.affichage || []).some((m) => m.modele === "opus") ? `atelier : ${this._conv.branche}` : "";
    this._el.saisie.placeholder = "Écris à Jarvis…";
    this._el.envoyer.disabled = this._busy;
    this._peindreMessages();
    if (this._demande != null) setTimeout(() => this._prendreDemande(), 0);
  }

  _peindreMessages() {
    const aff = this._conv?.affichage || [];
    if (!aff.length) {
      this._el.messages.innerHTML = `<div class="vide">${this._msg ? esc(this._msg) :
        `Touche l'orbe et parle, ou écris en dessous. <b>Jarvis</b> (Haiku) choisit qui répond.<br><br>
         <b>Maison</b> : les phrases connues se font en local, sans Claude. Ex. « allume le plafonnier du salon »<br>
         <b>Jarvis</b> répond lui-même aux demandes courtes. Ex. « il fait un peu sombre ici »<br>
         <b>Edith</b> (Sonnet) : discussion, rédaction, explication, lien à lire. Ex. « explique-moi le DNS simplement »` +
        (this._hass?.user?.is_admin ? `<br><b>Friday</b> (Opus) : code du homelab, serveur, tâches longues ; rien n'est déployé sans toi.
         Ex. « développe-moi une carte pour suivre le frigo »` : "") +
        `<br><br>Le trombone joint une photo ou un PDF : Edith le lit (« qu'est-ce qui est écrit ? », « résume ce PDF »).` +
        `<br><br>Dire « Edith » ou « Friday » force l'agent ; « Jarvis » revient au chef d'orchestre.`}</div>`;
      return;
    }
    this._el.messages.innerHTML = aff.map((m, i) => {
      if (m.role === "user") return `<div class="user">${(m.pieces || []).map((p) => this._puce(p)).join("")}${
        m.pieces?.length && m.texte ? "<br>" : ""}${esc(m.texte)}</div>`;
      if (m.role === "erreur") return `<div class="erreur">${esc(m.texte)}</div>`;
      const e = ETAGES[m.modele];
      const autre = m.modele === "opus" ? "Edith" : "Friday";
      const redir = m.par && !m.enCours && (autre === "Edith" || this._hass?.user?.is_admin)
        ? `<button class="redir" data-i="${i}" data-mot="${autre}" title="Reposer la question à ${autre}">↪ plutôt ${autre}</button>` : "";
      return `<div class="assistant">
        ${m.par ? `<div class="passe">Jarvis → ${e ? e.badge.split(" · ")[0] : ""}${m.raison ? ` : ${esc(m.raison)}` : ""} ${redir}</div>` : ""}
        ${e ? `<span class="badge ${e.cls}">${e.badge}${m.suite ? " · suite" : ""}</span>` : ""}
        ${m.pensee ? `<details><summary>Réflexion</summary><div>${esc(m.pensee)}</div></details>` : ""}
        ${(m.outils || []).map((o) => `<div class="outil">${esc(sansEmoji(o))}</div>`).join("")}
        <div class="${m.enCours ? "attente" : ""}">${md(m.texte)}</div>
        ${m.fichiers?.length ? `<div class="produits">${m.fichiers.map((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type) || /\.(png|jpe?g|gif|webp)$/i.test(f.nom)
          ? `<img data-f="${esc(f.id)}" data-nom="${esc(f.nom)}" alt="${esc(f.nom)}" title="${esc(f.nom)}">`
          : `<button data-f="${esc(f.id)}" data-nom="${esc(f.nom)}">${ic("telecharger", 15)}${esc(f.nom)}</button>`).join("")}</div>` : ""}
        ${!m.enCours && m.texte ? `<button class="relire" data-i="${i}" title="Écouter">${ic("son", 16)}</button>` : ""}</div>`;
    }).join("") + (this._msg ? `<div class="erreur">${esc(this._msg)}</div>` : "");
    this._chargerImages();
  }

  // 📎 ─────────────────────────────────────────────────────────────────────────
  async _joindre(fichiers) {
    this._el.fichier.value = "";
    for (const f of fichiers) {
      if (this._pieces.length >= 5) { this._msg = "5 pièces jointes au plus par message."; break; }
      try { this._pieces.push(await preparerPiece(f)); } catch (e) { this._msg = e.message; }
    }
    this._peindrePieces();
    if (this._msg) this._peindreMessages();
    this._el.saisie.focus();
  }

  _puce(p, i) {
    const vignette = p.apercu ? `<img src="${esc(p.apercu)}" alt="">` : `<span class="pdf">${ic(p.type === "application/pdf" ? "fichier" : "image")}</span>`;
    return `<span class="piece">${vignette}<span>${esc(p.nom)}</span>${i === undefined ? "" : `<button data-i="${i}" title="Retirer">✕</button>`}</span>`;
  }

  _peindrePieces() { this._el.pieces.innerHTML = this._pieces.map((p, i) => this._puce(p, i)).join(""); }

  // Fichiers produits par Edith : téléchargés avec la session HA (pas de lien direct possible)
  async _blob(id) {
    if (!this._blobs[id]) {
      this._blobs[id] = (async () => {
        const r = await fetch(`${this._config.api}/conversations/${this._conv.id}/fichiers/${id}`,
          { cache: "no-store", headers: { Authorization: `Bearer ${await this._token()}` } });
        if (!r.ok) throw new Error(`fichier indisponible (HTTP ${r.status})`);
        return URL.createObjectURL(await r.blob());
      })();
      this._blobs[id].catch(() => delete this._blobs[id]);
    }
    return this._blobs[id];
  }

  _chargerImages() {
    for (const img of this._el.messages.querySelectorAll("img[data-f]")) {
      this._blob(img.dataset.f).then((u) => { img.src = u; }).catch(() => { img.alt = `${img.dataset.nom} indisponible`; });
    }
  }

  async _ouvrirFichier(id, nom) {
    try {
      const a = document.createElement("a");
      a.href = await this._blob(id); a.download = nom || "fichier"; a.target = "_blank";
      a.click();
    } catch (e) { this._msg = e.message; this._peindreMessages(); }
  }

  // Coûts sous la bulle maison : conversation (dollars, jetons) et mois
  _peindreCouts() {
    const $ = (id) => this.shadowRoot.getElementById(id);
    const d = this._depense;
    const c = this._conv;
    const j = c?.jetons || 0;
    $("k_conv").textContent = c ? `conv. ${(c.cout || 0).toFixed(3)} $` : "";
    $("k_jetons").textContent = c ? `${j >= 1000 ? (j / 1000).toFixed(1).replace(".", ",") + " k" : j} jetons` : "";
    $("k_mois").textContent = d ? `mois ${d.usd.toFixed(2)} / ${d.plafond.toFixed(0)} $` : "";
  }

}

customElements.define("jarvis-chat-card", JarvisChatCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "jarvis-chat-card", name: "Jarvis (dialogue)", description: "Maison en local, Jarvis (Haiku), Friday (Opus)" });

/*
 * jarvis-ia-card — Bureau → IA : dépenses de l'API Claude (service jarvis, GET /api/depenses).
 * Aujourd'hui, ce mois (plafond), projection de fin de mois, mois dernier ; barres des 30 derniers jours par usage ;
 * répartition du mois ; détail du jour (appels, jetons). Rafraîchi toutes les minutes.
 *   type: custom:jarvis-ia-card
 */
const USAGES = {
  rapide: { nom: "Jarvis · Haiku", couleur: "var(--hl-accent, #f0a23b)" },
  edith: { nom: "Edith · Sonnet", couleur: "#4fb8a8" },
  jarvis: { nom: "Friday · Opus", couleur: "#7c9cff" },
  apprenti: { nom: "Prof · Opus", couleur: "#b49ae0" },
  cerveau: { nom: "Cerveau · Haiku", couleur: "#d2a857" },
};
const dollars = (v, n = 2) => `${(v || 0).toFixed(n).replace(".", ",")} $`;
const milliers = (v) => (v >= 1e6 ? (v / 1e6).toFixed(1) + " M" : v >= 1000 ? (v / 1000).toFixed(1) + " k" : String(v || 0)).replace(".", ",");

class JarvisIaCard extends HTMLElement {
  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8451/api` : `http://${host}:8100/api`;
    this._config = { api: def, ...config };
    if (!this.shadowRoot) this.attachShadow({ mode: "open" });
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._charger();
  }

  getCardSize() { return 10; }
  connectedCallback() { if (this._hass && !this._minute) this._charger(); }
  disconnectedCallback() { clearTimeout(this._minute); this._minute = null; }

  async _charger() {
    clearTimeout(this._minute);
    try {
      const a = this._hass.auth;
      if (a.expired) await a.refreshAccessToken();
      const r = await fetch(`${this._config.api}/depenses`, { cache: "no-store", headers: { Authorization: `Bearer ${a.data.access_token}` } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this._d = await r.json();
      this._erreur = "";
    } catch (e) {
      this._erreur = `Service Jarvis injoignable (${e.message}).`;
    }
    this._peindre();
    if (this.isConnected) this._minute = setTimeout(() => this._charger(), 60000);
  }

  _peindre() {
    const d = this._d || { usd: 0, detail: {}, jours: {}, plafond: 20, mois_passes: {}, jour: "" };
    const auj = d.jours?.[d.jour] || { usd: 0, detail: {}, jetons: {}, appels: {} };
    const now = new Date();
    const jourMois = now.getDate();
    const nbJours = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const projection = jourMois ? (d.usd / jourMois) * nbJours : 0;
    const passes = Object.entries(d.mois_passes || {});
    const moisDernier = passes.length ? passes[passes.length - 1] : null;
    const pct = Math.min(100, (d.usd / (d.plafond || 1)) * 100);

    // 30 derniers jours, barres empilées par usage
    const jours = [];
    for (let i = 29; i >= 0; i--) {
      const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const cle = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
      jours.push({ cle, t, j: d.jours?.[cle] });         // jours d'un autre mois : pas de détail (absent)
    }
    const max = Math.max(0.01, ...jours.map((x) => x.j?.usd || 0));
    const L = 600, H = 150, pas = L / 30, larg = pas * 0.7;
    const barres = jours.map((x, i) => {
      let y = H;
      const segs = Object.keys(USAGES).map((u) => {
        const v = x.j?.detail?.[u] || 0;
        const h = (v / max) * (H - 10);
        y -= h;
        return h > 0 ? `<rect x="${i * pas + (pas - larg) / 2}" y="${y}" width="${larg}" height="${h}" rx="2" fill="${USAGES[u].couleur}"/>` : "";
      }).join("");
      const lib = x.t.getDate() === 1 || i % 5 === 4 || i === 29 ? `<text x="${i * pas + pas / 2}" y="${H + 14}">${x.t.getDate()}/${x.t.getMonth() + 1}</text>` : "";
      return `<g><title>${x.t.toLocaleDateString("fr-FR")} : ${dollars(x.j?.usd, 3)}</title>
        <rect x="${i * pas}" y="0" width="${pas}" height="${H}" fill="transparent"/>${segs}${lib}</g>`;
    }).join("");

    const repartition = Object.entries(USAGES).map(([u, info]) => {
      const v = d.detail?.[u] || 0;
      const p = d.usd ? (v / d.usd) * 100 : 0;
      return `<div class="rep"><span>${info.nom}</span><div class="piste"><div style="width:${p}%;background:${info.couleur}"></div></div>
        <span class="num">${dollars(v)} · ${p.toFixed(0)} %</span></div>`;
    }).join("");

    const lignes = Object.entries(USAGES).map(([u, info]) => `<tr><td>${info.nom}</td>
      <td class="num">${auj.appels?.[u] || 0}</td><td class="num">${milliers(auj.jetons?.[u] || 0)}</td>
      <td class="num">${dollars(auj.detail?.[u], 3)}</td></tr>`).join("");

    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 16px; }
        h2 { margin: 0 0 12px; font-size: 1.2em; font-weight: 500; display: flex; justify-content: space-between; align-items: baseline; }
        h2 small { font-size: .65em; color: var(--secondary-text-color); font-weight: 400; }
        .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-bottom: 16px; }
        .kpi { background: var(--secondary-background-color); border-radius: 12px; padding: 10px 12px; }
        .kpi .t { font-size: .8em; color: var(--secondary-text-color); }
        .kpi .v { font-size: 1.6em; font-weight: 600; margin: 2px 0; }
        .kpi .s { font-size: .78em; color: var(--secondary-text-color); }
        .jauge { height: 6px; border-radius: 3px; background: var(--divider-color); margin-top: 6px; overflow: hidden; }
        .jauge div { height: 100%; background: var(--primary-color); }
        .jauge.haut div { background: var(--error-color); }
        h3 { font-size: .95em; font-weight: 500; margin: 14px 0 6px; }
        svg { width: 100%; height: auto; }
        svg text { font-size: 10px; fill: var(--secondary-text-color); text-anchor: middle; }
        .legende { display: flex; gap: 14px; flex-wrap: wrap; font-size: .8em; color: var(--secondary-text-color); }
        .legende i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
        .rep { display: grid; grid-template-columns: 150px 1fr 110px; gap: 8px; align-items: center; font-size: .88em; margin: 4px 0; }
        .piste { height: 8px; border-radius: 4px; background: var(--divider-color); overflow: hidden; }
        .piste div { height: 100%; }
        table { width: 100%; border-collapse: collapse; font-size: .88em; }
        th { text-align: left; font-weight: 500; color: var(--secondary-text-color); border-bottom: 1px solid var(--divider-color); padding: 4px 0; }
        td { padding: 4px 0; border-bottom: 1px solid var(--divider-color); }
        .num { text-align: right; font-variant-numeric: tabular-nums; }
        th.num { text-align: right; }
        .note { font-size: .75em; color: var(--secondary-text-color); margin-top: 10px; }
        .err { color: var(--error-color); }
        @media (max-width: 500px) { .rep { grid-template-columns: 1fr 90px; } .rep .piste { grid-column: 1 / -1; grid-row: 2; } }
      </style>
      <ha-card>
        <h2>IA · API Claude <small>${now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</small></h2>
        ${this._erreur ? `<div class="err">${this._erreur}</div>` : ""}
        <div class="kpis">
          <div class="kpi"><div class="t">Aujourd'hui</div><div class="v">${dollars(auj.usd, 3)}</div>
            <div class="s">${Object.values(auj.appels || {}).reduce((a, b) => a + b, 0)} appels · ${milliers(Object.values(auj.jetons || {}).reduce((a, b) => a + b, 0))} jetons</div></div>
          <div class="kpi"><div class="t">Ce mois</div><div class="v">${dollars(d.usd)}</div>
            <div class="s">plafond ${dollars(d.plafond, 0)} · ${pct.toFixed(0)} %</div>
            <div class="jauge ${pct > 80 ? "haut" : ""}"><div style="width:${pct}%"></div></div></div>
          <div class="kpi"><div class="t">Projection fin de mois</div><div class="v">${dollars(projection)}</div>
            <div class="s">au rythme de ${dollars(jourMois ? d.usd / jourMois : 0, 3)} / jour</div></div>
          <div class="kpi"><div class="t">Mois dernier</div><div class="v">${moisDernier ? dollars(moisDernier[1]) : "—"}</div>
            <div class="s">${moisDernier ? moisDernier[0].split("-").reverse().join("/") : "pas encore d'historique"}</div></div>
        </div>
        <h3>30 derniers jours</h3>
        <svg viewBox="0 0 ${L} ${H + 18}" role="img" aria-label="Dépenses des 30 derniers jours">${barres}</svg>
        <div class="legende">${Object.values(USAGES).map((u) => `<span><i style="background:${u.couleur}"></i>${u.nom}</span>`).join("")}</div>
        <h3>Répartition du mois</h3>
        ${repartition}
        <h3>Aujourd'hui en détail</h3>
        <table><tr><th>Usage</th><th class="num">Appels</th><th class="num">Jetons</th><th class="num">Coût</th></tr>${lignes}</table>
        <div class="note">Prix de l'API par million de jetons : Opus 5.5 4 $ en entrée / 20 $ en sortie, Haiku 5.5 0,10 $ / 0,50 $
          (cache moins cher) ; recherche web 1 centime. Plafond mensuel : JARVIS_PLAFOND_USD dans .env.
          Les jetons et appels par jour sont comptés depuis le 16/12/2026.</div>
      </ha-card>`;
  }
}

customElements.define("jarvis-ia-card", JarvisIaCard);
window.customCards.push({ type: "jarvis-ia-card", name: "Jarvis (dépenses IA)", description: "Dépenses de l'API Claude par jour et par usage" });

/*
 * jarvis-prof-card — Bureau → Prof : le prof de Jarvis (« apprenti » dans le service jarvis).
 * État (au repos / cours en cours, prochain passage), phrases « pas comprises » en attente, rapports (nouveaux
 * d'abord, phrases apprises dépliables), boutons Lancer le prof, ↻, Tout marquer lu. Rafraîchi toutes les 20 s.
 *   type: custom:jarvis-prof-card
 */
class JarvisProfCard extends HTMLElement {
  setConfig(config) {
    const host = location.hostname;
    const def = location.protocol === "https:" ? `https://${host}:8451/api` : `http://${host}:8100/api`;
    this._config = { api: def, ...config };
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (b?.id === "lancer") this._action("POST", "/apprenti/lancer", "Prof lancé : les rapports arrivent d'ici une à deux minutes.");
        if (b?.id === "lus") this._action("POST", "/apprenti/vu", "");
        if (b?.id === "recharger") this._charger();
        if (b?.classList.contains("retirer")) this._retirer(b.dataset.uid, b.dataset.phrase);
      });
    }
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._charger();
  }

  getCardSize() { return 10; }
  connectedCallback() { if (this._hass && !this._minute) this._charger(); }
  disconnectedCallback() { clearTimeout(this._minute); this._minute = null; }

  async _api(methode, chemin) {
    const a = this._hass.auth;
    if (a.expired) await a.refreshAccessToken();
    const r = await fetch(`${this._config.api}${chemin}`, { method: methode, cache: "no-store",
      headers: { Authorization: `Bearer ${a.data.access_token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erreur || `HTTP ${r.status}`);
    return d;
  }

  async _retirer(uid, phrase) {
    if (!uid || !confirm(`Retirer ${phrase} ? Le prof ne l'apprendra pas.`)) return;
    try {
      const a = this._hass.auth;
      if (a.expired) await a.refreshAccessToken();
      const r = await fetch(`${this._config.api}/prof/retirer`, { method: "POST", cache: "no-store",
        headers: { Authorization: `Bearer ${a.data.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ uid }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erreur || `HTTP ${r.status}`);
      this._msg = `Retirée : ${phrase}`;
    } catch (e) { this._msg = e.message; }
    this._charger();
  }

  async _action(methode, chemin, msg) {
    try { await this._api(methode, chemin); this._msg = msg; } catch (e) { this._msg = e.message; }
    setTimeout(() => this._charger(), msg ? 1500 : 0);
  }

  async _charger() {
    clearTimeout(this._minute);
    try {
      [this._etat, this._rapports] = await Promise.all([this._api("GET", "/prof?detail=1"), this._api("GET", "/apprenti")]);
      this._erreur = "";
    } catch (e) {
      this._erreur = `Service Jarvis injoignable (${e.message}).`;
    }
    this._peindre();
    if (this.isConnected) this._minute = setTimeout(() => this._charger(), this._etat?.en_cours ? 4000 : 20000);
  }

  _peindre() {
    const p = this._etat || { attente: [], non_lus: 0 };
    const rapports = this._rapports || [];
    const nonLus = rapports.filter((j) => j.vu === false);
    const lus = rapports.filter((j) => j.vu !== false);
    const heure = (iso) => (iso || "").slice(11, 16);
    const date = (iso) => (iso || "").slice(5, 16).replace("T", " ").replace(/^(\d\d)-(\d\d)/, "$2/$1");
    const etat = { appris: ["ok", "appris"], impossible: ["ko", "pas pour moi"], erreur: ["err", "erreur"] };
    const phrasesApprises = (yaml) => (String(yaml || "").match(/^\s*-\s*"(.*)"\s*$/gm) || [])
      .map((l) => l.replace(/^\s*-\s*"/, "").replace(/"\s*$/, ""));
    const rapport = (j) => {
      const [cls, lib] = etat[j.statut] || ["", j.statut];
      const phrases = j.statut === "appris" ? phrasesApprises(j.yaml) : [];
      return `<div class="rapport ${j.vu === false ? "neuf" : ""}">
        <div class="tete"><b>${esc(j.phrase)}</b><span class="${cls}">${lib}</span>
          ${j.vu === false ? `<span class="nouveau">nouveau</span>` : ""}<span class="date">${esc(date(j.date))}</span></div>
        <div class="raison">${esc(j.raison || "")}</div>
        ${phrases.length ? `<details><summary>${phrases.length} phrase${phrases.length > 1 ? "s" : ""} comprise${phrases.length > 1 ? "s" : ""} désormais
          ${j.id ? `· <code>${esc(j.id)}</code>` : ""}</summary><ul>${phrases.map((x) => `<li><code>${esc(x)}</code></li>`).join("")}</ul></details>` : ""}
      </div>`;
    };
    // ── Suivi en direct ──
    const ETAPES = [["lit", "lit la phrase"], ["étudie", "étudie avec Opus"], ["vérifie", "vérifie"], ["enseigne", "enseigne à Jarvis"], ["fini", "terminé"]];
    const icone = { "à venir": "○", "en cours": "●", appris: "✓", impossible: "–", erreur: "!" };
    const file = p.file || [];
    const faits = file.filter((f) => !["à venir", "en cours"].includes(f.statut)).length;
    const minutes = (iso) => Math.round((new Date(iso).getTime() - Date.now()) / 60000);
    const depuis = p.debut ? Math.max(0, Math.round((Date.now() - new Date(p.debut).getTime()) / 1000)) : 0;
    const idx = ETAPES.findIndex(([e]) => e === p.etape);
    const direct = p.en_cours ? `
      <div class="direct">
        <div class="ligne-d"><span class="actif">● Cours en cours</span><span>${faits} / ${file.length} phrases · ${Math.floor(depuis / 60)} min ${depuis % 60} s</span></div>
        <div class="barre"><div style="width:${file.length ? ((faits + (idx >= 0 ? idx / ETAPES.length : 0)) / file.length) * 100 : 0}%"></div></div>
        <div class="phrase-d">${esc(p.phrase)}</div>
        <div class="etapes">${ETAPES.map(([e, lib], k) => `<span class="${k < idx ? "fait" : k === idx ? "ici" : ""}">${lib}</span>`).join("")}</div>
        <div class="detail-d">${esc(p.detail || "")}</div>
      </div>` : `
      <div class="repos">Au repos · prochain passage à <b>${heure(p.prochain) || "?"}</b>${p.prochain ? ` (dans ${Math.max(0, minutes(p.prochain))} min)` : ""}
        · toutes les ${p.intervalle_min || 15} min, 5 phrases au plus par passage</div>`;
    const fileHtml = file.length ? `<h3>${p.en_cours ? "Ce passage" : "Dernier passage"}</h3><ol class="file">${file.map((f) =>
      `<li class="${f.statut === "en cours" ? "ici" : ""}"><span>${icone[f.statut] || "•"}</span> ${esc(f.phrase)} <i>${esc(f.statut)}</i></li>`).join("")}</ol>` : "";
    const journal = (p.journal || []).slice().reverse().slice(0, 20);
    const journalHtml = journal.length ? `<details ${p.en_cours ? "open" : ""}><summary>Journal du passage (${journal.length})</summary>
      <div class="journal">${journal.map((j) => `<div><span>${esc(j.heure)}</span> <b>${esc(j.etape)}</b> ${esc(j.phrase)} — ${esc(j.detail || "")}</div>`).join("")}</div></details>` : "";
    const passages = (p.passages || []).slice().reverse();
    const passagesHtml = passages.length ? `<details><summary>Passages précédents (${passages.length})</summary><table>
      <tr><th>Début</th><th>Durée</th><th>Traitées</th><th>Apprises</th></tr>${passages.map((x) => {
        const d = Math.round((new Date(x.fin) - new Date(x.debut)) / 1000);
        return `<tr><td>${esc(date(x.debut))}</td><td>${Math.floor(d / 60)} min ${d % 60} s</td><td>${x.traites}</td><td>${x.appris}</td></tr>`;
      }).join("")}</table></details>` : "";
    const statut = "";

    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 16px; }
        h2 { margin: 0 0 4px; font-size: 1.2em; font-weight: 500; }
        .sous { color: var(--secondary-text-color); font-size: .88em; margin-bottom: 12px; }
        .actif { color: var(--primary-color); font-weight: 600; }
        .boutons { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
        button { border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color);
                 border-radius: 8px; padding: 6px 12px; font: inherit; cursor: pointer; }
        button.principal { background: var(--primary-color); color: var(--text-primary-color, #fff); border: 0; }
        .msg { font-size: .85em; color: var(--secondary-text-color); margin-bottom: 8px; }
        .err { color: var(--error-color); }
        h3 { font-size: .95em; font-weight: 500; margin: 16px 0 6px; }
        .attente { margin: 0; padding-left: 18px; font-size: .9em; }
        .attente li { margin: 2px 0; }
        button.retirer { border: 0; padding: 0 6px; margin-left: 4px; color: var(--secondary-text-color); font-size: 1em; }
        button.retirer:hover { color: var(--error-color); }
        .attente span { color: var(--secondary-text-color); font-size: .85em; }
        .rapport { border-bottom: 1px solid var(--divider-color); padding: 8px 0 8px 10px; font-size: .9em; }
        .rapport.neuf { border-left: 3px solid var(--primary-color); }
        .tete { display: flex; gap: 8px; flex-wrap: wrap; align-items: baseline; }
        .date { color: var(--secondary-text-color); font-size: .85em; margin-left: auto; }
        .raison { margin-top: 2px; color: var(--secondary-text-color); }
        details { margin-top: 4px; font-size: .9em; } summary { cursor: pointer; }
        ul { margin: 4px 0; padding-left: 18px; }
        code { background: var(--secondary-background-color); padding: 1px 4px; border-radius: 4px; font-size: .9em; }
        .nouveau { font-size: .75em; padding: 0 6px; border-radius: 8px; background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .ok { color: var(--success-color, #43a047); } .ko { color: var(--warning-color, #ffa000); } .err { color: var(--error-color); }
        .vide { color: var(--secondary-text-color); font-size: .9em; }
        .direct { border: 1px solid var(--primary-color); border-radius: 12px; padding: 10px 12px; margin-bottom: 12px;
                  background: rgba(var(--rgb-primary-color, 3,169,244), .07); }
        .ligne-d { display: flex; justify-content: space-between; font-size: .88em; }
        .barre { height: 6px; border-radius: 3px; background: var(--divider-color); margin: 8px 0; overflow: hidden; }
        .barre div { height: 100%; background: var(--primary-color); transition: width .6s; }
        .phrase-d { font-weight: 600; margin: 4px 0 8px; }
        .etapes { display: flex; gap: 4px; flex-wrap: wrap; font-size: .8em; }
        .etapes span { padding: 2px 8px; border-radius: 10px; background: var(--secondary-background-color); color: var(--secondary-text-color); }
        .etapes span.fait { color: var(--success-color, #43a047); }
        .etapes span.ici { background: var(--primary-color); color: var(--text-primary-color, #fff); animation: clig 1.2s ease-in-out infinite; }
        @keyframes clig { 50% { opacity: .6; } }
        .detail-d { font-size: .82em; color: var(--secondary-text-color); margin-top: 6px; }
        .repos { font-size: .88em; color: var(--secondary-text-color); margin-bottom: 12px; padding: 8px 12px;
                 border-radius: 12px; background: var(--secondary-background-color); }
        .file { margin: 0; padding-left: 22px; font-size: .9em; }
        .file li { margin: 3px 0; } .file li.ici { font-weight: 600; color: var(--primary-color); }
        .file i { color: var(--secondary-text-color); font-size: .85em; }
        .journal { font-size: .8em; max-height: 220px; overflow-y: auto; margin-top: 4px; }
        .journal span { color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
        table { border-collapse: collapse; font-size: .85em; margin-top: 4px; }
        th, td { text-align: left; padding: 2px 12px 2px 0; } th { color: var(--secondary-text-color); font-weight: 500; }
      </style>
      <ha-card>
        <h2>Prof de Jarvis</h2>
        <div class="sous">Il lit les phrases qu'Assist n'a pas comprises et, avec Claude Opus, en fait des phrases maison
          (vérifiées, puis installées sans Git).${statut}</div>
        ${direct}
        ${this._erreur ? `<div class="msg err">${esc(this._erreur)}</div>` : this._msg ? `<div class="msg">${esc(this._msg)}</div>` : ""}
        <div class="boutons">
          <button class="principal" id="lancer">Lancer le prof</button>
          <button id="recharger">↻</button>
          ${nonLus.length ? `<button id="lus">Tout marquer lu (${nonLus.length})</button>` : ""}
        </div>
        ${fileHtml}${journalHtml}${passagesHtml}
        <h3>📥 En attente (${(p.attente || []).length}) <small style="font-weight:400;color:var(--secondary-text-color)">✕ = pas à apprendre</small></h3>
        ${(p.attente || []).length ? `<ul class="attente">${p.attente.map((a) => `<li>${esc(a.phrase)} <span>${esc(a.date || "")}</span>
            <button class="retirer" data-uid="${esc(a.uid || "")}" data-phrase="${esc(a.phrase)}" title="Retirer : pas à apprendre">✕</button></li>`).join("")}</ul>`
          : `<div class="vide">Rien : Jarvis a tout compris.</div>`}
        <h3>Rapports non lus (${nonLus.length})</h3>
        ${nonLus.map(rapport).join("") || `<div class="vide">Aucun : tu es à jour. « Jarvis, quoi de neuf ? » les lit aussi.</div>`}
        <h3>Rapports déjà lus</h3>
        ${lus.slice(0, 40).map(rapport).join("") || `<div class="vide">Aucun.</div>`}
      </ha-card>`;
  }
}

customElements.define("jarvis-prof-card", JarvisProfCard);
window.customCards.push({ type: "jarvis-prof-card", name: "Jarvis (prof)", description: "Rapports du prof de Jarvis" });
