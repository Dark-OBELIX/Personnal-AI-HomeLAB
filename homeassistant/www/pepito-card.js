/*
 * pepito-card — enregistre le micro de l'appareil (téléphone, PC) et l'envoie au service Pépito,
 * qui le range en MP3 sous le nom de sa date et heure de début.
 *
 *   type: custom:pepito-card
 *   api: https://serveurhome.<tailnet>.ts.net:8445/api   # par défaut en HTTPS : même hôte, port 8445
 *
 * ● Enregistrer · ⏸ Pause / ▶ Reprendre · ■ Arrêter (un seul fichier, pauses comprises).
 * Chaque utilisateur Home Assistant ne voit que ses propres enregistrements (session HA).
 * Le micro n'est accessible qu'en HTTPS (adresse Tailscale de Home Assistant).
 */

const MIME_CANDIDATES = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtClock(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return (h ? `${h}:${String(m).padStart(2, "0")}` : `${m}`) + `:${String(sec).padStart(2, "0")}`;
}
function fmtName(nom) {
  const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})h(\d{2})m(\d{2})/.exec(nom);
  if (!m) return nom;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return d.toLocaleString("fr-FR", { dateStyle: "medium", timeStyle: "medium" });
}
function fmtSize(o) {
  return o > 1e6 ? `${(o / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(o / 1e3))} Ko`;
}

class PepitoCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._state = "idle";        // idle | recording | paused | sending | failed
    this._chunks = [];
    this._elapsed = 0;           // ms enregistrées avant la dernière reprise
    this._resumedAt = 0;
    this._list = [];
    this._players = new Map();   // nom → URL locale du fichier téléchargé
  }

  setConfig(config) {
    const def = location.protocol === "https:" ? `https://${location.hostname}:8445/api` : null;
    this._config = { api: def, ...config };
    this._render();
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    if (first) this._loadList();
  }

  getCardSize() { return 8; }
  getGridOptions() { return { columns: "full", rows: 8, min_rows: 6 }; }

  connectedCallback() {
    this._beforeUnload = (e) => {
      if (this._state === "recording" || this._state === "paused" || this._state === "sending") {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", this._beforeUnload);
  }

  disconnectedCallback() {
    window.removeEventListener("beforeunload", this._beforeUnload);
    if (this._state === "recording" || this._state === "paused") this._stop();
  }

  // ── Interface ────────────────────────────────────────────────────────────

  _render() {
    this.shadowRoot.innerHTML = `
      <style>
        /* Typographie commune aux pages du homelab */
        :host { font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); font-size: 14px; line-height: 1.45; font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased; }
        :host { display: block; }
        ha-card { padding: 20px; }
        .head { display: flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 600; }
        .rec { display: flex; flex-direction: column; align-items: center; gap: 14px; margin: 18px 0 10px; }
        .clock { font: 600 46px/1 var(--ha-font-family-body, var(--paper-font-body1_-_font-family, Roboto, "Noto Sans", sans-serif)); letter-spacing: 1px; }
        .state { color: var(--secondary-text-color); min-height: 1.4em; text-align: center; }
        .state.err { color: var(--error-color, #db4437); }
        .meter { width: min(320px, 80%); height: 8px; border-radius: 4px; background: var(--divider-color, #ddd); overflow: hidden; }
        .meter i { display: block; height: 100%; width: 0; background: #4caf50; transition: width .08s; }
        .buttons { display: flex; gap: 18px; }
        .buttons button { all: unset; cursor: pointer; width: 72px; height: 72px; border-radius: 50%;
          display: grid; place-items: center; font-size: 30px; color: #fff; box-shadow: 0 2px 6px rgba(0,0,0,.25); }
        .buttons button[disabled] { opacity: .3; cursor: default; box-shadow: none; }
        .buttons .b-rec { background: #e53935; }
        .buttons .b-pause { background: #fb8c00; }
        .buttons .b-stop { background: #546e7a; }
        .recording .b-rec { animation: pulse 1.2s infinite; }
        @keyframes pulse { 50% { box-shadow: 0 0 0 10px rgba(229,57,53,.25); } }
        .actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
        .actions button, .item button { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 8px;
          background: var(--secondary-background-color, #eee); font-size: 14px; }
        h3 { margin: 22px 0 8px; font-size: 16px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--primary-text-color); }
        .item { display: flex; align-items: center; gap: 8px; padding: 8px 0; border-top: 1px solid var(--divider-color, #ddd); flex-wrap: wrap; }
        .item .name { flex: 1 1 200px; }
        .item .meta { color: var(--secondary-text-color); font-size: 12px; }
        .item audio { width: 100%; margin-top: 4px; }
        .empty, .warn { color: var(--secondary-text-color); }
        .warn { background: rgba(255,152,0,.12); border-radius: 8px; padding: 10px 12px; }
      </style>
      <ha-card>
        <div class="head"><ha-icon icon="mdi:cookie"></ha-icon> Pépito</div>
        <div class="rec">
          <div class="clock">0:00</div>
          <div class="meter"><i></i></div>
          <div class="buttons">
            <button class="b-rec" title="Enregistrer" aria-label="Enregistrer">●</button>
            <button class="b-pause" title="Pause" aria-label="Pause" disabled>⏸</button>
            <button class="b-stop" title="Arrêter et enregistrer" aria-label="Arrêter" disabled>■</button>
          </div>
          <div class="state"></div>
          <div class="actions"></div>
        </div>
        <h3 class="title">Mes enregistrements</h3>
        <div class="list"><div class="empty">Chargement…</div></div>
      </ha-card>`;
    const $ = (s) => this.shadowRoot.querySelector(s);
    this._el = { clock: $(".clock"), meter: $(".meter i"), state: $(".state"), actions: $(".actions"),
      list: $(".list"), title: $(".title"), rec: $(".b-rec"), pause: $(".b-pause"), stop: $(".b-stop"), box: $(".rec") };
    this._el.rec.addEventListener("click", () => this._start());
    this._el.pause.addEventListener("click", () => (this._state === "paused" ? this._resume() : this._pause()));
    this._el.stop.addEventListener("click", () => this._stop());
    this._el.list.addEventListener("click", (e) => this._onListClick(e));
    if (!window.isSecureContext || !navigator.mediaDevices || !window.MediaRecorder) {
      this._el.rec.disabled = true;
      this._setState("idle", "");
      this._el.actions.innerHTML = `<div class="warn">Le micro n'est accessible qu'en HTTPS : ouvre Home Assistant
        par l'adresse Tailscale (<b>https://serveurhome.…ts.net</b>), pas par l'adresse locale en http.</div>`;
    }
    this._paint();
  }

  _setState(state, msg, isErr = false) {
    this._state = state;
    this._el.state.textContent = msg;
    this._el.state.classList.toggle("err", isErr);
    this._paint();
  }

  _paint() {
    if (!this._el) return;
    const s = this._state;
    const secure = window.isSecureContext && navigator.mediaDevices && window.MediaRecorder;
    this._el.rec.disabled = !secure || !(s === "idle" || s === "failed");
    this._el.pause.disabled = !(s === "recording" || s === "paused");
    this._el.stop.disabled = !(s === "recording" || s === "paused");
    this._el.pause.textContent = s === "paused" ? "▶" : "⏸";
    this._el.pause.title = s === "paused" ? "Reprendre" : "Pause";
    this._el.box.classList.toggle("recording", s === "recording");
  }

  _tick() {
    const ms = this._elapsed + (this._state === "recording" ? Date.now() - this._resumedAt : 0);
    this._el.clock.textContent = fmtClock(ms);
    if (this._analyser && this._state === "recording") {
      const buf = new Uint8Array(this._analyser.fftSize);
      this._analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
      this._el.meter.style.width = `${Math.min(100, (peak / 128) * 140)}%`;
    } else {
      this._el.meter.style.width = "0";
    }
    if (this._state === "recording" || this._state === "paused") this._raf = requestAnimationFrame(() => this._tick());
  }

  // ── Enregistrement ───────────────────────────────────────────────────────

  async _start() {
    try {
      this._stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return this._setState("idle", "Micro refusé ou indisponible sur cet appareil.", true);
    }
    const mime = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported(m)) || "";
    this._mime = mime;
    this._rec = new MediaRecorder(this._stream, mime ? { mimeType: mime } : undefined);
    this._chunks = [];
    this._rec.ondataavailable = (e) => { if (e.data && e.data.size) this._chunks.push(e.data); };
    this._rec.onstop = () => this._finish();
    this._startedAt = new Date();
    this._elapsed = 0;
    this._resumedAt = Date.now();
    this._rec.start(1000);   // morceaux d'1 s : rien n'est perdu si l'onglet se ferme mal
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      this._analyser = ctx.createAnalyser();
      this._analyser.fftSize = 512;
      ctx.createMediaStreamSource(this._stream).connect(this._analyser);
      this._audioCtx = ctx;
    } catch { this._analyser = null; }
    try { this._wake = await navigator.wakeLock?.request("screen"); } catch { this._wake = null; }
    this._el.actions.innerHTML = "";
    this._setState("recording", `Enregistrement démarré à ${this._startedAt.toLocaleTimeString("fr-FR")}`);
    this._tick();
  }

  _pause() {
    if (this._state !== "recording") return;
    this._rec.pause();
    this._elapsed += Date.now() - this._resumedAt;
    this._setState("paused", "En pause — ▶ pour reprendre dans le même fichier");
  }

  _resume() {
    if (this._state !== "paused") return;
    this._rec.resume();
    this._resumedAt = Date.now();
    this._setState("recording", `Enregistrement démarré à ${this._startedAt.toLocaleTimeString("fr-FR")}`);
    this._tick();
  }

  _stop() {
    if (!this._rec || (this._state !== "recording" && this._state !== "paused")) return;
    if (this._state === "recording") this._elapsed += Date.now() - this._resumedAt;
    this._setState("sending", "Envoi au serveur…");
    this._rec.stop();
  }

  _release() {
    this._stream?.getTracks().forEach((t) => t.stop());
    this._audioCtx?.close().catch(() => {});
    this._wake?.release?.().catch(() => {});
    this._stream = this._audioCtx = this._analyser = this._wake = null;
  }

  async _finish() {
    this._release();
    this._blob = new Blob(this._chunks, { type: this._mime || "audio/webm" });
    this._chunks = [];
    await this._upload();
  }

  async _token() {
    const auth = this._hass.auth;
    if (auth.expired) await auth.refreshAccessToken();
    return auth.data.access_token;
  }

  async _api(path, opts = {}) {
    const headers = { Authorization: `Bearer ${await this._token()}`, ...(opts.headers || {}) };
    const r = await fetch(`${this._config.api}${path}`, { ...opts, headers, cache: "no-store" });
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { msg = (await r.json()).erreur || msg; } catch { /* réponse non JSON */ }
      throw new Error(msg);
    }
    return r;
  }

  async _upload() {
    this._setState("sending", `Envoi au serveur… (${fmtSize(this._blob.size)})`);
    try {
      const r = await this._api(`/enregistrements?debut=${encodeURIComponent(this._startedAt.toISOString())}`, {
        method: "POST", body: this._blob, headers: { "Content-Type": this._blob.type || "application/octet-stream" },
      });
      const res = await r.json();
      this._blob = null;
      this._el.clock.textContent = "0:00";
      this._setState("idle", `✅ Enregistré : ${res.nom}`);
      this._loadList();
    } catch (e) {
      this._setState("failed", `Envoi impossible (${e.message}). L'enregistrement est gardé sur cet appareil.`, true);
      this._el.actions.innerHTML = `<button data-act="retry">↻ Réessayer l'envoi</button>
        <button data-act="save">⬇ Garder le fichier sur cet appareil</button>`;
      this._el.actions.querySelector('[data-act="retry"]').onclick = () => this._upload();
      this._el.actions.querySelector('[data-act="save"]').onclick = () => {
        const a = document.createElement("a");
        const ext = (this._blob.type.includes("mp4") ? "m4a" : this._blob.type.includes("ogg") ? "ogg" : "webm");
        a.href = URL.createObjectURL(this._blob);
        a.download = `pepito-${this._startedAt.toISOString().replace(/[:.]/g, "-")}.${ext}`;
        a.click();
      };
    }
  }

  // ── Liste ────────────────────────────────────────────────────────────────

  async _loadList() {
    if (!this._config.api || !this._hass) {
      this._el.list.innerHTML = `<div class="empty">Liste disponible par l'adresse HTTPS de Home Assistant.</div>`;
      return;
    }
    try {
      const r = await this._api("/enregistrements");
      const data = await r.json();
      this._list = data.enregistrements;
      const name = this._hass?.user?.name || data.utilisateur;    // nom actuel dans Home Assistant
      if (name) this._el.title.textContent = `Mes enregistrements — ${name}`;
    } catch (e) {
      this._el.list.innerHTML = `<div class="empty">Service Pépito injoignable (${esc(e.message)}).</div>`;
      return;
    }
    if (!this._list.length) {
      this._el.list.innerHTML = `<div class="empty">Aucun enregistrement pour l'instant.</div>`;
      return;
    }
    this._el.list.innerHTML = this._list.slice(0, 50).map((x) => `
      <div class="item" data-nom="${esc(x.nom)}">
        <div class="name">${esc(fmtName(x.nom))}<div class="meta">${esc(x.nom)} ·
          ${x.duree_s != null ? fmtClock(x.duree_s * 1000) + " · " : ""}${fmtSize(x.taille)}</div></div>
        <button data-act="play" title="Écouter">▶</button>
        <button data-act="dl" title="Télécharger">⬇</button>
        <button data-act="del" title="Supprimer">🗑</button>
      </div>`).join("");
  }

  async _fileUrl(nom) {
    if (!this._players.has(nom)) {
      const r = await this._api(`/enregistrements/${encodeURIComponent(nom)}`);
      this._players.set(nom, URL.createObjectURL(await r.blob()));
    }
    return this._players.get(nom);
  }

  async _onListClick(e) {
    const btn = e.target.closest("button[data-act]");
    const item = e.target.closest(".item");
    if (!btn || !item) return;
    const nom = item.dataset.nom;
    try {
      if (btn.dataset.act === "play") {
        let audio = item.querySelector("audio");
        if (!audio) {
          audio = document.createElement("audio");
          audio.controls = true;
          audio.src = await this._fileUrl(nom);
          item.appendChild(audio);
        }
        audio.play();
      } else if (btn.dataset.act === "dl") {
        const a = document.createElement("a");
        a.href = await this._fileUrl(nom);
        a.download = nom;
        a.click();
      } else if (btn.dataset.act === "del") {
        if (!confirm(`Supprimer définitivement l'enregistrement du ${fmtName(nom)} ?`)) return;
        await this._api(`/enregistrements/${encodeURIComponent(nom)}`, { method: "DELETE" });
        const url = this._players.get(nom);
        if (url) URL.revokeObjectURL(url);
        this._players.delete(nom);
        this._loadList();
      }
    } catch (err) {
      this._setState(this._state, `Erreur : ${err.message}`, true);
    }
  }
}

customElements.define("pepito-card", PepitoCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "pepito-card", name: "Pépito", description: "Enregistreur audio du micro" });
