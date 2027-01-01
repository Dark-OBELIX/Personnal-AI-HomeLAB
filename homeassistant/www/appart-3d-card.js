/*
 * Carte « Appart 3D » : la maquette 3D de l'appartement (three.js) pilotée par Home Assistant.
 *
 *   type: custom:appart-3d-card
 *
 * La maquette elle-même (/local/appart-3d.html) est HORS GIT (plan de l'appartement, repo public) : elle vient
 * de plans/appart-3d.html sur le laptop et se copie sur le serveur (voir README « Vue 3D »).
 * Elle tourne dans une iframe de même origine et parle à la carte par postMessage :
 *   carte → maquette : { type: "appart:batch", states: { id: état } }, { type: "appart:night", on }
 *   maquette → carte : { type: "appart:ready" }, { type: "appart:action", id, kind, state } (clic dans le panneau)
 *   carte → maquette : { type: "appart:infos", meteo: { t, etat }, presence: [{ nom, la }] } (panneau de l'appartement)
 *   maquette → carte : { type: "appart:action", kind: "tout_eteindre" } (bouton « Tout éteindre » du panneau)
 * Les lumières se pilotent ; le lave-linge et l'imprimante sont en lecture seule ; portes, fenêtres et clim
 * (sans capteur pour l'instant) restent simulées dans la maquette.
 */
const MAQUETTE = "/local/appart-3d.html?v=9";

// id dans la maquette → entité HA et façon de lire son état
const LIENS = {
  plafo1: { entity: "light.ampoule_energizer_1", type: "light" },
  plafo2: { entity: "light.ampoule_energizer_2", type: "light" },
  lampe: { entity: "light.lampe_salon", type: "light" },
  ledsurf: { entity: "light.chambre_bandeau_chambre", type: "light" },
  led_etabli: { entity: "light.lumiere_etabli", type: "light" },
  barre_ecran: { entity: "light.bureau_barre", type: "light" },
  lavage: { entity: "sensor.salle_de_bain_lave_linge_etat_actuel", type: "lavage" },
  imprimante_1: { entity: "sensor.bureau_neptune_4pro_current_print_state", type: "imprimante",
                  progression: "sensor.bureau_neptune_4pro_progress" },
};
const METEO = "weather.maison";
const CIEL = { "clear-night": "dégagé", cloudy: "nuageux", fog: "brouillard", hail: "grêle", lightning: "orage",
  "lightning-rainy": "orage", partlycloudy: "éclaircies", pouring: "averses", rainy: "pluie", snowy: "neige",
  "snowy-rainy": "neige et pluie", sunny: "soleil", windy: "vent", "windy-variant": "vent", exceptional: "alerte" };
// états du lave-linge LG où le tambour ne tourne pas
const LAVAGE_ARRET = ["power_off", "initial", "end", "pause", "reserved", "detecting", "unknown", "unavailable"];

class Appart3dCard extends HTMLElement {
  setConfig(config) { this._config = config || {}; }

  getCardSize() { return 12; }

  set hass(hass) {
    this._hass = hass;
    if (!this._frame) this._construire();
    this._envoyer();
  }

  _construire() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display: block; height: calc(100dvh - var(--header-height, 56px) - env(safe-area-inset-top, 0px) - var(--hl-barre-h, 0px)); }
        iframe { display: block; width: 100%; height: 100%; border: 0; background: #04060a; }
      </style>
      <iframe src="${MAQUETTE}" title="Appartement en 3D" allow="fullscreen"></iframe>`;
    this._frame = root.querySelector("iframe");
    this._ecouter();
  }

  _ecouter() {
    if (this._onMessage) return;
    this._onMessage = (e) => {
      if (!this._frame || e.source !== this._frame.contentWindow) return;
      const m = e.data;
      if (!m || typeof m !== "object") return;
      if (m.type === "appart:ready") { this._dernier = null; this._nuit = null; this._envoyer(); }
      if (m.type === "appart:action") this._action(m);
      // erreur remontée par le mouchard de la maquette → journal de HA (Paramètres → Système → Journaux)
      if (m.type === "appart:erreur" && this._hass) {
        this._hass.callService("system_log", "write", { logger: "frontend.appart3d", level: "error",
          message: `Vue 3D : ${String(m.message).slice(0, 400)} | ${String(m.ua || "").slice(0, 160)}` }).catch(() => {});
      }
    };
    window.addEventListener("message", this._onMessage);
  }

  // carte retirée puis remise (changement d'onglet) : on se réabonne sans recharger la 3D
  connectedCallback() { if (this._frame) { this._ecouter(); this._dernier = null; this._envoyer(); } }

  disconnectedCallback() {
    if (this._onMessage) window.removeEventListener("message", this._onMessage);
    this._onMessage = null;
  }

  _etats() {
    const h = this._hass, etats = {};
    for (const [id, l] of Object.entries(LIENS)) {
      const s = h.states[l.entity];
      if (!s) continue;
      if (l.type === "light") etats[id] = { on: s.state === "on" };
      else if (l.type === "lavage") etats[id] = { on: !LAVAGE_ARRET.includes(s.state) };
      else if (l.type === "imprimante") {
        const p = parseFloat(h.states[l.progression]?.state);
        etats[id] = s.state === "printing"
          ? { status: "printing", progress: isNaN(p) ? 0 : (p <= 1 ? p * 100 : p) }
          : { status: "idle", progress: 0 };
      }
    }
    return etats;
  }

  _envoyer() {
    const w = this._frame?.contentWindow;
    if (!w || !this._hass) return;
    const etats = this._etats(), json = JSON.stringify(etats);
    if (json !== this._dernier) { this._dernier = json; w.postMessage({ type: "appart:batch", states: etats }, location.origin); }
    const infos = this._infos(), ji = JSON.stringify(infos);
    if (ji !== this._dernierInfos) { this._dernierInfos = ji; w.postMessage({ type: "appart:infos", ...infos }, location.origin); }
    const nuit = this._hass.states["sun.sun"]?.state === "below_horizon";
    if (nuit !== this._nuit) { this._nuit = nuit; w.postMessage({ type: "appart:night", on: nuit }, location.origin); }
  }

  // Panneau de l'appartement : météo dehors et présence (personnes de HA)
  _infos() {
    const h = this._hass, w = h.states[METEO];
    const t = parseFloat(w?.attributes?.temperature);
    return {
      meteo: w && !isNaN(t) ? { t: t.toFixed(1).replace(".", ","), etat: CIEL[w.state] || "" } : null,
      presence: Object.values(h.states).filter((s) => s.entity_id.startsWith("person."))
        .map((s) => ({ nom: s.attributes.friendly_name || s.entity_id.slice(7), la: s.state === "home" })),
    };
  }

  _action(m) {
    if (m.kind === "tout_eteindre") {
      const lum = Object.values(LIENS).filter((l) => l.type === "light").map((l) => l.entity);
      this._hass.callService("light", "turn_off", { entity_id: lum });
      return;
    }
    const l = LIENS[m.id];
    if (!l) return;                                   // non lié : la maquette simule
    if (l.type === "light") {
      this._hass.callService("light", m.state?.on ? "turn_on" : "turn_off", { entity_id: l.entity });
    } else {                                          // lecture seule : on remet l'état réel
      this._dernier = null; this._envoyer();
    }
  }
}

customElements.define("appart-3d-card", Appart3dCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "appart-3d-card", name: "Appart 3D", description: "Maquette 3D de l'appartement pilotée par HA" });
