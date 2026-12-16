/*
 * jarvis-chat-card — dialogue avec Jarvis (service « jarvis », API Claude) dans Home Assistant.
 *   🤖 Jarvis  Claude Opus 5.5 : tâches complexes (code, plugins, diagnostic) ; administrateurs seulement.
 *   ⚡ Rapide   Claude Haiku 5.5 : questions courtes, peu cher (tous les comptes).
 * La réponse s'affiche au fil de l'eau (flux SSE) ; les outils utilisés (fichiers lus, maison, web) s'affichent
 * en gris, la réflexion résumée est repliée. 🎤 : dictée du navigateur quand elle existe (sinon le clavier
 * de l'iPhone a sa propre dictée). En bas (administrateurs) : l'apprenti, qui transforme les phrases « pas
 * comprises » d'Assist en phrases maison.
 * 🔊 : réponse lue à voix haute avec la voix Piper de HA (la même que Jarvis) ; toujours lue quand la question
 * a été dictée au 🎤. Une réponse longue : on lit le début, la suite reste à l'écran.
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

const MODES = {
  jarvis: { nom: "🤖 Jarvis", aide: "Opus 5.5 — tâches complexes : code, plugins, diagnostic du homelab" },
  rapide: { nom: "⚡ Rapide", aide: "Haiku 5.5 — questions courtes, réponse en quelques phrases" },
};

class JarvisChatCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._mode = "jarvis";
    this._convs = [];
    this._conv = null;          // conversation affichée {id, titre, mode, affichage, cout, branche}
    this._busy = false;
    this._msg = "";
    this._depense = null;
    this._apprenti = null;
    this._ouvertApprenti = false;
    this._audio = new Audio();
    this._dicte = false;        // la question en cours a été dictée au 🎤
    try { this._voix = localStorage.getItem("jarvis-voix") === "1"; } catch (e) { this._voix = false; }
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
      synth.speak(u);
    }
  }

  _basculerVoix() {
    this._voix = !this._voix;
    try { localStorage.setItem("jarvis-voix", this._voix ? "1" : "0"); } catch (e) { /* rien */ }
    if (this._voix) this._debloquerAudio(); else this._taire();
    this._paint();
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
    if (first) {
      if (!hass.user?.is_admin) this._mode = "rapide";
      this._refresh();
    }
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
    if (!id) { this._conv = null; this._paint(); return; }
    try {
      this._conv = await this._api("GET", `/conversations/${id}`);
      this._mode = this._conv.mode;
      this._msg = "";
    } catch (e) {
      this._msg = e.message;
    }
    this._paint();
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
    this._dicte = false;
    if (lire) this._debloquerAudio();
    try {
      if (!this._conv || this._conv.mode !== this._mode) {
        const c = await this._api("POST", "/conversations", { mode: this._mode });
        this._conv = { ...c, affichage: [] };
      }
      this._el.saisie.value = "";
      const rep = { role: "assistant", texte: "", pensee: "", outils: [], enCours: true };
      this._conv.affichage.push({ role: "user", texte }, rep);
      this._paint();
      this._basDePage();
      await this._flux(texte, rep);
      rep.enCours = false;
      if (lire && rep.texte) this._parler(rep.texte);
    } catch (e) {
      this._conv?.affichage.push({ role: "erreur", texte: e.message });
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
      body: JSON.stringify({ texte }),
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
        if (type === "texte") rep.texte += d;
        else if (type === "pensee") rep.pensee += d;
        else if (type === "outil") rep.outils.push(d);
        else if (type === "fin") this._conv.cout = d.cout;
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
      this._msg = "Apprenti lancé : les résultats arrivent d'ici une à deux minutes (bouton ↻).";
    } catch (e) { this._msg = e.message; }
    this._paint();
  }

  // Dictée : API de reconnaissance vocale du navigateur (Chrome, Safari) ; absente dans certaines applis
  _dicter() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { this._msg = "Dictée non disponible ici : utilise le micro du clavier."; this._paint(); return; }
    const rec = new SR();
    rec.lang = "fr-FR";
    rec.interimResults = true;
    const base = this._el.saisie.value ? this._el.saisie.value + " " : "";
    this._el.micro.classList.add("actif");
    rec.onresult = (ev) => {
      this._el.saisie.value = base + Array.from(ev.results).map((r) => r[0].transcript).join("");
    };
    this._debloquerAudio();
    rec.onend = () => {
      this._el.micro.classList.remove("actif");
      if (this._el.saisie.value.trim()) { this._dicte = true; this._envoyer(); }
    };
    rec.onerror = () => this._el.micro.classList.remove("actif");
    rec.start();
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
        ha-card { display: flex; flex-direction: column; height: calc(100vh - 120px); min-height: 480px; overflow: hidden; }
        .haut { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 12px 12px 8px;
                border-bottom: 1px solid var(--divider-color); }
        .modes { display: flex; border-radius: 18px; overflow: hidden; border: 1px solid var(--divider-color); }
        .modes button { border: 0; background: none; color: var(--primary-text-color); padding: 6px 12px; font: inherit; cursor: pointer; }
        .modes button.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
        .modes button:disabled { opacity: .4; cursor: default; }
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
        <div class="haut">
          <div class="modes">${Object.entries(MODES).map(([k, v]) => `<button data-mode="${k}">${v.nom}</button>`).join("")}</div>
          <select id="convs"></select>
          <button class="petit" id="nouvelle" title="Nouvelle conversation">＋</button>
          <button class="petit" id="suppr" title="Supprimer cette conversation">🗑</button>
          <button class="petit" id="voix" title="Lire les réponses à voix haute">🔇</button>
          <div class="info"><span id="aide"></span><span id="cout"></span></div>
        </div>
        <div class="messages" id="messages"></div>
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
                 voix: $("voix") };
    this._el.voix.addEventListener("click", () => this._basculerVoix());
    // 🔊 sous une réponse : la relire
    this._el.messages.addEventListener("click", (e) => {
      const b = e.target.closest("button.relire");
      if (!b) return;
      this._debloquerAudio();
      const m = (this._conv?.affichage || [])[+b.dataset.i];
      if (m?.texte) this._parler(m.texte);
    });
    this.shadowRoot.querySelectorAll(".modes button").forEach((b) => b.addEventListener("click", () => {
      this._mode = b.dataset.mode;
      if (this._conv && this._conv.mode !== this._mode) this._conv = null;
      this._paint();
    }));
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
    this.shadowRoot.querySelectorAll(".modes button").forEach((b) => {
      b.classList.toggle("on", b.dataset.mode === this._mode);
      b.disabled = b.dataset.mode === "jarvis" && !admin;
    });
    const convs = this._convs.filter((c) => c.mode === this._mode);
    this._el.convs.innerHTML = `<option value="">— Nouvelle conversation —</option>` + convs.map((c) =>
      `<option value="${c.id}" ${this._conv?.id === c.id ? "selected" : ""}>${esc(c.titre)}</option>`).join("");
    this._el.suppr.disabled = !this._conv;
    this._el.voix.textContent = this._voix ? "🔊" : "🔇";
    this._el.voix.title = this._voix ? "Réponses lues à voix haute (toucher pour couper)" : "Lire les réponses à voix haute";
    this._el.aide.textContent = MODES[this._mode].aide;
    const d = this._depense;
    this._el.cout.textContent = [
      this._conv ? `conversation : ${(this._conv.cout || 0).toFixed(3)} $` : "",
      d ? `mois : ${d.usd.toFixed(2)} / ${d.plafond.toFixed(0)} $` : "",
      this._conv?.mode === "jarvis" && this._conv.branche ? `atelier : ${this._conv.branche}` : "",
    ].filter(Boolean).join(" · ");
    this._el.saisie.placeholder = this._mode === "jarvis" ? "Demande une tâche à Jarvis (Opus)…" : "Pose une question rapide (Haiku)…";
    this._el.envoyer.disabled = this._busy;
    this._peindreMessages();
    this._peindreApprenti(admin);
  }

  _peindreMessages() {
    const aff = this._conv?.affichage || [];
    if (!aff.length) {
      this._el.messages.innerHTML = `<div class="vide">${this._msg ? esc(this._msg) :
        this._mode === "jarvis"
          ? "Jarvis (Opus) lit le dépôt du homelab, l'état de la maison et le web. Il écrit son code dans l'<b>atelier</b> (une branche Git à part) : rien n'est déployé sans toi.<br><br>Ex. « Développe-moi une carte pour suivre la consommation du frigo »"
          : "Questions courtes, réponses rapides. Ex. « Quelle est la hauteur de la tour Eiffel ? »<br><br>Pour allumer une lumière, la voix de Jarvis (bouton « Parler à Jarvis ») reste plus rapide."}</div>`;
      return;
    }
    this._el.messages.innerHTML = aff.map((m, i) => {
      if (m.role === "user") return `<div class="user">${esc(m.texte)}</div>`;
      if (m.role === "erreur") return `<div class="erreur">⚠️ ${esc(m.texte)}</div>`;
      return `<div class="assistant">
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
      <summary>🎓 Apprenti : phrases « pas comprises » → phrases maison</summary>
      <div style="margin:6px 0">
        <button class="petit" id="lancer">Lancer maintenant</button>
        <button class="petit" id="recharger">↻</button>
      </div>
      ${this._apprenti === null ? "Chargement…" : liste.length ? liste.slice(0, 30).map((j) => {
        const [cls, lib] = etat[j.statut] || ["", j.statut];
        return `<div class="ligne"><b>${esc(j.phrase)}</b> — <span class="${cls}">${lib}</span>
          <div>${esc(j.raison || "")}</div></div>`;
      }).join("") : "Rien pour l'instant : l'apprenti passe toutes les 15 minutes sur la liste « pas compris »."}
    </details>`;
  }
}

customElements.define("jarvis-chat-card", JarvisChatCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "jarvis-chat-card", name: "Jarvis (dialogue)", description: "Dialogue avec Claude Opus / Haiku" });
