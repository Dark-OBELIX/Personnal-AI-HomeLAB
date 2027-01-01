/*
 * maison-card — Maison → Résumé (refonte de janvier 2027, style sobre et technique).
 *
 * En haut, l'essentiel en lignes : dehors, intérieur (si des capteurs sont donnés), lumières allumées avec
 * « Tout éteindre », qui est à la maison. Puis les actions : ambiances (scènes), une tuile par lumière
 * (toucher = allumer / éteindre, appui long = fiche de HA). En bas, les pièces avec leur état réel.
 * Couleurs et polices : variables --hl-* du thème « homelab » (valeurs de secours si le thème n'est pas actif).
 *
 *   type: custom:maison-card
 *   meteo: weather.maison
 *   interieur: [{ entity: sensor.salon_temperature, nom: Salon }]      # facultatif
 *   scenes: [{ entity: scene.x, nom: Lumière chaude, detail: 2 700 K, icone: mdi:candle }]
 *   lumieres: [{ entity: light.x, nom: Plafonnier, icone: mdi:ceiling-light-outline,
 *                action: { service: script.turn_on, entity: script.y } }]      # action facultative
 *   pieces: [{ nom: Salon, icone: mdi:sofa-outline, couleur: salon, chemin: /dashboard-maison/salon,
 *              lumieres: [light.x], temp: sensor.x, frigo: {...}, linge: {...} }]
 */
const LAVAGE_ARRET = ["power_off", "initial", "end", "pause", "reserved", "detecting", "unknown", "unavailable"];
const CIEL = { "clear-night": "Dégagé", cloudy: "Nuageux", fog: "Brouillard", hail: "Grêle", lightning: "Orage",
  "lightning-rainy": "Orage", partlycloudy: "Éclaircies", pouring: "Averses", rainy: "Pluie", snowy: "Neige",
  "snowy-rainy": "Neige et pluie", sunny: "Soleil", windy: "Vent", "windy-variant": "Vent", exceptional: "Alerte météo" };
const ICONE_CIEL = { "clear-night": "mdi:weather-night", cloudy: "mdi:weather-cloudy", fog: "mdi:weather-fog",
  hail: "mdi:weather-hail", lightning: "mdi:weather-lightning", "lightning-rainy": "mdi:weather-lightning-rainy",
  partlycloudy: "mdi:weather-partly-cloudy", pouring: "mdi:weather-pouring", rainy: "mdi:weather-rainy",
  snowy: "mdi:weather-snowy", "snowy-rainy": "mdi:weather-snowy-rainy", sunny: "mdi:weather-sunny",
  windy: "mdi:weather-windy", "windy-variant": "mdi:weather-windy-variant", exceptional: "mdi:alert-outline" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const virgule = (v, n = 1) => Number(v).toFixed(n).replace(".", ",");
const heure = (d) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const feminin = (n) => /lampe|barre|ampoule|lumière/i.test(n);

class MaisonCard extends HTMLElement {
  setConfig(config) {
    this._config = { scenes: [], lumieres: [], pieces: [], interieur: [], ...config };
    if (!this.shadowRoot) this._construire();
  }

  getCardSize() { return 10; }

  set hass(hass) {
    this._hass = hass;
    const cle = this._cle();
    if (cle === this._derniere) return;      // rien n'a changé dans ce que la carte affiche
    this._derniere = cle;
    this._peindre();
  }

  // empreinte des états lus : évite de tout repeindre à chaque changement dans HA
  _cle() {
    const c = this._config, h = this._hass, ids = [c.meteo, ...c.interieur.map((i) => i.entity),
      ...c.scenes.map((s) => s.entity), ...c.lumieres.map((l) => l.entity)];
    for (const p of c.pieces) ids.push(p.temp, ...(p.lumieres || []), ...Object.values(p.frigo || {}), ...Object.values(p.linge || {}));
    const pers = Object.keys(h.states).filter((e) => e.startsWith("person."));
    return [...ids, ...pers].filter(Boolean).map((e) => {
      const s = h.states[e];
      return s ? `${s.state}|${s.attributes.brightness ?? ""}|${s.attributes.temperature ?? ""}` : "-";
    }).join(";");
  }

  _construire() {
    const r = this.attachShadow({ mode: "open" });
    r.innerHTML = `
      <style>
        :host { display: block;
          --bg: var(--hl-bg, var(--primary-background-color)); --surface: var(--hl-surface, var(--card-background-color));
          --raised: var(--hl-raised, var(--secondary-background-color)); --ink: var(--hl-ink, var(--primary-text-color));
          --mute: var(--hl-mute, var(--secondary-text-color)); --faint: var(--hl-faint, var(--disabled-text-color));
          --line: var(--hl-line, var(--divider-color)); --accent: var(--hl-accent, var(--primary-color));
          --accent-soft: var(--hl-accent-soft, rgba(var(--rgb-primary-color), .14)); --accent-ink: var(--hl-accent-ink, var(--primary-color));
          --ok: var(--hl-ok, var(--success-color)); --warn: var(--hl-warn, var(--warning-color));
          --sans: var(--hl-sans, inherit); --mono: var(--hl-mono, ui-monospace, monospace);
          font-family: var(--sans); color: var(--ink); }
        .page { max-width: 980px; margin: 0 auto; padding: 18px 16px 28px; display: grid; gap: 24px; }
        .titre { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
        h1 { margin: 0; font-size: 26px; font-weight: 600; letter-spacing: -0.025em; }
        .titre small { font-family: var(--mono); font-size: 12px; color: var(--mute); }
        /* l'essentiel : des lignes d'instrument */
        .essentiel { display: grid; border-top: 1px solid var(--line); }
        .ligne { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 13px 0; border-bottom: 1px solid var(--line); }
        .ligne > ha-icon { --mdc-icon-size: 20px; color: var(--mute); }
        .ligne.chaud > ha-icon { color: var(--accent); }
        .lib { display: grid; gap: 2px; min-width: 0; }
        .lib b { font-weight: 500; font-size: 14px; }
        .lib span { color: var(--mute); font-size: 12.5px; }
        .val { font-family: var(--mono); font-size: 22px; font-weight: 500; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
        .val small { font-size: 13px; color: var(--mute); margin-left: 2px; }
        button { font: inherit; color: inherit; cursor: pointer; -webkit-tap-highlight-color: transparent; }
        button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
        .btn { font-size: 12.5px; font-weight: 500; border: 1px solid var(--line); background: var(--surface); border-radius: 8px;
               padding: 7px 10px; display: inline-flex; gap: 6px; align-items: center; white-space: nowrap; }
        .btn ha-icon { --mdc-icon-size: 15px; }
        .btn:active { background: var(--raised); }
        .presence { display: flex; gap: 12px; flex-wrap: wrap; }
        .pers { display: inline-flex; gap: 6px; align-items: center; color: var(--mute); font-size: 12.5px; }
        .pers i { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
        .pers.la { color: var(--ink); } .pers.la i { background: var(--ok); }
        /* actions */
        .sous { font-family: var(--mono); font-size: 10.5px; text-transform: uppercase; letter-spacing: .09em; color: var(--mute);
                display: flex; justify-content: space-between; margin-bottom: 10px; }
        .colonnes { display: grid; gap: 24px; }
        @media (min-width: 820px) { .colonnes { grid-template-columns: 1.35fr 1fr; align-items: start; } }
        .scenes { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; margin-bottom: 20px; }
        .scene { text-align: left; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 12px; display: grid; gap: 14px; }
        .scene ha-icon { --mdc-icon-size: 20px; color: var(--mute); }
        .scene b { font-weight: 500; font-size: 13.5px; display: block; } .scene span { color: var(--mute); font-size: 12px; }
        .scene.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); } .scene.on ha-icon { color: var(--accent); }
        .lumieres { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
        @media (min-width: 560px) { .lumieres { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
        .lum { text-align: left; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 11px 10px;
               display: grid; gap: 12px; min-width: 0; touch-action: manipulation; user-select: none; -webkit-user-select: none; }
        .lum ha-icon { --mdc-icon-size: 20px; color: var(--faint); }
        .lum b { font-weight: 500; font-size: 12.5px; line-height: 1.25; display: block; overflow-wrap: anywhere; }
        .lum span { font-family: var(--mono); font-size: 11px; color: var(--faint); }
        .lum.on { background: var(--accent-soft); border-color: transparent; }
        .lum.on ha-icon { color: var(--accent); } .lum.on span { color: var(--accent-ink); }
        .lum.ko { opacity: .5; }
        /* pièces */
        .pieces { display: grid; background: var(--surface); border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
        .piece { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto 14px; gap: 12px; align-items: center; padding: 11px 12px;
                 border: 0; border-top: 1px solid var(--line); background: none; text-align: left; }
        .piece:first-child { border-top: 0; }
        .piece:active { background: var(--raised); }
        .pastille { width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; color: var(--c);
                    background: color-mix(in srgb, var(--c) 14%, transparent); }
        .pastille ha-icon { --mdc-icon-size: 17px; }
        .piece b { font-weight: 500; font-size: 14px; display: block; }
        .piece .etat { color: var(--mute); font-size: 12.5px; }
        .piece .etat.chaud { color: var(--accent-ink); }
        .chiffre { font-family: var(--mono); font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .chiffre.alerte { color: var(--warn); }
        .piece > ha-icon { --mdc-icon-size: 16px; color: var(--faint); }
      </style>
      <div class="page"></div>`;
    this._page = r.querySelector(".page");
    // toucher / appui long (fiche de HA) sur les tuiles de lumière
    this._page.addEventListener("pointerdown", (e) => {
      const t = e.target.closest("[data-lum]");
      if (!t) return;
      this._long = false;
      clearTimeout(this._minuteur);
      this._minuteur = setTimeout(() => { this._long = true; this._fiche(t.dataset.lum); }, 500);
    });
    const annuler = () => clearTimeout(this._minuteur);
    this._page.addEventListener("pointerup", annuler);
    this._page.addEventListener("pointercancel", annuler);
    this._page.addEventListener("pointerleave", annuler, true);
    this._page.addEventListener("contextmenu", (e) => { if (e.target.closest("[data-lum]")) e.preventDefault(); });
    this._page.addEventListener("click", (e) => this._clic(e));
  }

  _fiche(entityId) {
    this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } }));
  }

  _clic(e) {
    const h = this._hass, c = this._config;
    const lum = e.target.closest("[data-lum]");
    if (lum) {
      if (this._long) { this._long = false; return; }
      const l = c.lumieres.find((x) => x.entity === lum.dataset.lum);
      if (l?.action) { const [dom, svc] = l.action.service.split("."); h.callService(dom, svc, { entity_id: l.action.entity }); }
      else h.callService("light", "toggle", { entity_id: lum.dataset.lum });
      return;
    }
    const sc = e.target.closest("[data-scene]");
    if (sc) { h.callService("scene", "turn_on", { entity_id: sc.dataset.scene }); return; }
    if (e.target.closest("[data-eteindre]")) {
      const allumees = this._allumees().map((l) => l.entity);
      if (allumees.length) h.callService("light", "turn_off", { entity_id: allumees });
      return;
    }
    const p = e.target.closest("[data-chemin]");
    if (p) {
      history.pushState(null, "", p.dataset.chemin);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }
  }

  _allumees() { return this._config.lumieres.filter((l) => this._hass.states[l.entity]?.state === "on"); }

  _etatPiece(p) {
    const h = this._hass, bits = [];
    let chaud = false, chiffre = "", alerte = false;
    const lum = (p.lumieres || []).filter((e) => h.states[e]?.state === "on");
    const nomLum = (e) => this._config.lumieres.find((l) => l.entity === e)?.nom || h.states[e]?.attributes.friendly_name || e;
    if (lum.length === 1) { bits.push(`${nomLum(lum[0])} allumé${feminin(nomLum(lum[0])) ? "e" : ""}`); chaud = true; }
    else if (lum.length > 1) { bits.push(`${lum.length} lumières allumées`); chaud = true; }
    if (p.frigo) {
      const porte = h.states[p.frigo.porte]?.state;
      bits.push(porte === "on" ? "Porte du frigo ouverte" : "Frigo fermé");
      alerte = porte === "on";
      const f = h.states[p.frigo.frigo]?.state, g = h.states[p.frigo.congel]?.state;
      if (!isNaN(parseFloat(f)) && !isNaN(parseFloat(g))) chiffre = `${Math.round(f)}° / ${Math.round(g)}°`;
    }
    if (p.linge) {
      const etat = h.states[p.linge.etat];
      if (etat && !LAVAGE_ARRET.includes(etat.state)) {
        const fin = new Date(h.states[p.linge.fin]?.state);
        bits.push(`Lave-linge : ${String(h.formatEntityState ? h.formatEntityState(etat) : etat.state).toLowerCase()}`);
        if (!isNaN(fin)) { chiffre = `fin ${heure(fin)}`; alerte = true; }
      }
    }
    const t = parseFloat(h.states[p.temp]?.state);
    if (!chiffre && !isNaN(t)) chiffre = `${virgule(t)}°`;
    return { texte: bits.join(" · ") || "Tout est éteint", chaud, chiffre, alerte };
  }

  _peindre() {
    if (!this._hass || !this._page) return;
    const h = this._hass, c = this._config;
    const date = new Date().toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
    // dehors
    const w = h.states[c.meteo], tw = parseFloat(w?.attributes?.temperature);
    const dehors = w ? `<div class="ligne"><ha-icon icon="${ICONE_CIEL[w.state] || "mdi:weather-cloudy"}"></ha-icon>
      <div class="lib"><b>Dehors</b><span>${esc(CIEL[w.state] || w.state)}${w.attributes.humidity != null ? ` · ${Math.round(w.attributes.humidity)} % d'humidité` : ""}</span></div>
      <div class="val">${isNaN(tw) ? "—" : virgule(tw)}<small>°</small></div></div>` : "";
    // intérieur (seulement si des capteurs existent)
    const temps = c.interieur.map((i) => ({ ...i, t: parseFloat(h.states[i.entity]?.state) })).filter((i) => !isNaN(i.t));
    const dedans = temps.length ? `<div class="ligne"><ha-icon icon="mdi:thermometer"></ha-icon>
      <div class="lib"><b>Intérieur</b><span>${temps.map((i) => `${esc(i.nom)} ${virgule(i.t)}°`).join(" · ")}</span></div>
      <div class="val">${virgule(temps.reduce((s, i) => s + i.t, 0) / temps.length)}<small>°</small></div></div>` : "";
    // lumières
    const allumees = this._allumees();
    const lignes = allumees.length
      ? `<div class="ligne chaud"><ha-icon icon="mdi:lightbulb-on-outline"></ha-icon>
          <div class="lib"><b>${allumees.length} lumière${allumees.length > 1 ? "s" : ""} allumée${allumees.length > 1 ? "s" : ""}</b>
          <span>${allumees.map((l) => esc(l.nom)).join(", ")}</span></div>
          <button class="btn" data-eteindre><ha-icon icon="mdi:power"></ha-icon>Tout éteindre</button></div>`
      : `<div class="ligne"><ha-icon icon="mdi:lightbulb-outline"></ha-icon><div class="lib"><b>Tout est éteint</b>
          <span>${c.lumieres.length} lumières</span></div><span></span></div>`;
    // présence
    const pers = Object.values(h.states).filter((s) => s.entity_id.startsWith("person."));
    const presence = pers.length ? `<div class="ligne"><ha-icon icon="mdi:account-multiple-outline"></ha-icon>
      <div class="lib"><b>${pers.some((p) => p.state === "home") ? "À la maison" : "Personne à la maison"}</b>
      <span class="presence">${pers.map((p) => `<span class="pers ${p.state === "home" ? "la" : ""}"><i></i>${esc(p.attributes.friendly_name || p.entity_id)}${
        p.state !== "home" && p.state !== "not_home" ? ` · ${esc(p.state)}` : ""}</span>`).join("")}</span></div><span></span></div>` : "";
    // ambiances : la dernière lancée est marquée si ses lumières sont encore allumées
    const derniere = c.scenes.map((s) => ({ s, t: Date.parse(h.states[s.entity]?.state) })).filter((x) => !isNaN(x.t))
      .sort((a, b) => b.t - a.t)[0];
    const sceneActive = derniere && (derniere.s.lumieres || []).some((e) => h.states[e]?.state === "on") ? derniere.s.entity : null;
    const scenes = c.scenes.length ? `<div class="sous"><span>${esc(c.titre_scenes || "Ambiances")}</span><span></span></div><div class="scenes">${
      c.scenes.map((s) => `<button class="scene ${s.entity === sceneActive ? "on" : ""}" data-scene="${esc(s.entity)}">
        <ha-icon icon="${esc(s.icone || "mdi:palette-outline")}"></ha-icon><div><b>${esc(s.nom)}</b>${s.detail ? `<span>${esc(s.detail)}</span>` : ""}</div></button>`).join("")}</div>` : "";
    const tuiles = c.lumieres.map((l) => {
      const s = h.states[l.entity], on = s?.state === "on", ko = !s || s.state === "unavailable";
      const b = s?.attributes?.brightness;
      const etat = ko ? "indisponible" : on ? (b ? `${Math.round(b / 2.55)} %` : feminin(l.nom) ? "allumée" : "allumé") : feminin(l.nom) ? "éteinte" : "éteint";
      return `<button class="lum ${on ? "on" : ""} ${ko ? "ko" : ""}" data-lum="${esc(l.entity)}" aria-pressed="${on}" title="Appui long : réglages">
        <ha-icon icon="${esc(l.icone || "mdi:lightbulb-outline")}"></ha-icon><div><b>${esc(l.nom)}</b><span>${etat}</span></div></button>`;
    }).join("");
    const pieces = c.pieces.map((p) => {
      const e = this._etatPiece(p);
      return `<button class="piece" data-chemin="${esc(p.chemin || "")}" style="--c: var(--hl-r-${esc(p.couleur || "autre")}, var(--mute))">
        <span class="pastille"><ha-icon icon="${esc(p.icone || "mdi:door")}"></ha-icon></span>
        <div><b>${esc(p.nom)}</b><div class="etat ${e.chaud ? "chaud" : ""}">${esc(e.texte)}</div></div>
        <span class="chiffre ${e.alerte ? "alerte" : ""}">${esc(e.chiffre)}</span><ha-icon icon="mdi:chevron-right"></ha-icon></button>`;
    }).join("");
    this._page.innerHTML = `
      <div class="titre"><h1>${esc(c.titre || "Maison")}</h1><small>${esc(date)}</small></div>
      <div class="essentiel">${dehors}${dedans}${lignes}${presence}</div>
      <div class="colonnes">
        <div>${scenes}<div class="sous"><span>Lumières</span><span>${allumees.length} / ${c.lumieres.length}</span></div>
          <div class="lumieres">${tuiles}</div></div>
        <div><div class="sous"><span>Pièces</span><span></span></div><div class="pieces">${pieces}</div></div>
      </div>`;
  }
}

customElements.define("maison-card", MaisonCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "maison-card", name: "Maison (résumé)", description: "L'essentiel, les lumières et les pièces" });
