/*
 * Carte « Sentinelle » 🛡️ du homelab (onglet Bureau → Sécurité) : appareils du réseau, par adresse MAC.
 *
 *   - Une ligne par appareil du registre (attribut « registre » de sensor.sentinelle_appareils_inconnus,
 *     packages/sentinelle.yaml) : nom, IP du moment, 🔒 IP fixe (réservée dans la Bbox) ou 🔓 dynamique,
 *     MAC, liaison, en ligne ou vu pour la dernière fois.
 *   - Statut : ✅ connu, ❔ inconnu (à confirmer), 🚫 suspect (« je ne connais pas »).
 *   - Boutons par appareil : « Connu » / « Suspect », et « Oublier » (retiré du registre ; il reviendra
 *     comme inconnu s'il se reconnecte). Ils appellent script.sentinelle_appareil (mac, action).
 *   - Ordre : à confirmer et suspects d'abord, puis en ligne, puis le reste ; filtre « Tous / À confirmer ».
 *
 * Carte : type: custom:sentinelle-card   (option : entity, par défaut sensor.sentinelle_appareils_inconnus)
 */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
const STATUTS = {
  connu: { emoji: "✅", texte: "connu", ordre: 2 },
  inconnu: { emoji: "❔", texte: "à confirmer", ordre: 0 },
  suspect: { emoji: "🚫", texte: "suspect", ordre: 1 },
};

function quand(iso) {
  if (!iso) return "jamais vu";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const min = Math.round((Date.now() - d) / 60000);
  if (min < 60) return `vu il y a ${Math.max(min, 1)} min`;
  if (min < 1440) return `vu il y a ${Math.round(min / 60)} h`;
  return `vu le ${d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" })}`;
}

class SentinelleCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._filtre = "tous";
    this._occupe = new Set();   // MAC dont l'action est en cours
    this._cle = "";
  }

  setConfig(config) { this._config = { entity: "sensor.sentinelle_appareils_inconnus", ...config }; }
  getCardSize() { return 8; }

  set hass(hass) {
    this._hass = hass;
    const st = hass.states[this._config.entity];
    const cle = st ? JSON.stringify(st.attributes.registre || []) : "";
    if (cle !== this._cle) {   // ne redessine que si le registre a changé (pas à chaque état de HA)
      this._cle = cle;
      this._occupe.clear();
      this._render();
    }
  }

  async _action(mac, action) {
    if (action === "oublier" && !confirm("Retirer cet appareil du registre ? S'il se reconnecte, il reviendra comme inconnu.")) return;
    this._occupe.add(mac);
    this._render();
    try {
      await this._hass.callService("script", "sentinelle_appareil", { mac, action });
    } catch (e) {
      this._occupe.delete(mac);
      this._render();
      alert(`Impossible : ${e.message || e}`);
    }
  }

  _render() {
    if (!this._hass) return;
    const st = this._hass.states[this._config.entity];
    const reg = (st && st.attributes.registre) || [];
    const aVoir = reg.filter((a) => a.statut !== "connu").length;
    const liste = reg
      .filter((a) => this._filtre === "tous" || a.statut !== "connu")
      .sort((a, b) => (STATUTS[a.statut]?.ordre ?? 3) - (STATUTS[b.statut]?.ordre ?? 3)
        || (b.en_ligne === true) - (a.en_ligne === true)
        || String(a.nom).localeCompare(String(b.nom), "fr"));

    const lignes = liste.map((a) => {
      const s = STATUTS[a.statut] || { emoji: "❔", texte: a.statut };
      const occupe = this._occupe.has(a.mac);
      const boutons = occupe ? `<span class="attente">…</span>` : [
        a.statut !== "connu" ? `<button data-mac="${esc(a.mac)}" data-a="valider" class="ok">✅ Connu</button>` : "",
        a.statut !== "suspect" ? `<button data-mac="${esc(a.mac)}" data-a="suspect" class="ko">🚫 Suspect</button>` : "",
        `<button data-mac="${esc(a.mac)}" data-a="oublier" class="oubli" title="Retirer du registre">🗑️</button>`,
      ].join("");
      const ip = a.ip
        ? `<span title="${a.ip_fixe ? "IP fixe : réservée dans la Bbox" : "IP dynamique : peut changer"}">${a.ip_fixe ? "🔒" : "🔓"} ${esc(a.ip)}</span>`
        : `<span class="gris">IP inconnue</span>`;
      return `
        <div class="app ${esc(a.statut)} ${a.en_ligne ? "" : "hors"}">
          <div class="haut">
            <span class="statut" title="${esc(s.texte)}">${s.emoji}</span>
            <span class="nom">${esc(a.nom || a.mac)}</span>
            <span class="pastille ${a.en_ligne ? "on" : ""}">${a.en_ligne ? "en ligne" : esc(quand(a.vu))}</span>
          </div>
          <div class="info">${ip} · <span class="mac">${esc(a.mac)}</span>${a.lien ? ` · ${esc(a.lien)}` : ""}</div>
          <div class="boutons">${boutons}</div>
        </div>`;
    }).join("");

    this.shadowRoot.innerHTML = `
      <style>
        ha-card { padding: 12px 14px; }
        .tete { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; flex-wrap: wrap; }
        .titre { font-weight: 600; font-size: 1.05em; flex: 1; }
        .filtre button { border: 1px solid var(--divider-color); background: none; color: var(--primary-text-color);
                         border-radius: 14px; padding: 3px 10px; cursor: pointer; font: inherit; font-size: .85em; }
        .filtre button.actif { background: var(--primary-color); color: var(--text-primary-color, #fff); border-color: transparent; }
        .app { border-top: 1px solid var(--divider-color); padding: 8px 0; }
        .app.hors { opacity: .6; }
        .haut { display: flex; align-items: center; gap: 8px; }
        .nom { font-weight: 500; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pastille { font-size: .75em; color: var(--secondary-text-color); white-space: nowrap; }
        .pastille.on { color: var(--success-color, #43a047); }
        .info { font-size: .82em; color: var(--secondary-text-color); margin: 2px 0 4px 26px; }
        .mac { font-family: monospace; }
        .gris { color: var(--disabled-text-color); }
        .boutons { display: flex; gap: 6px; margin-left: 26px; flex-wrap: wrap; }
        .boutons button { border: 1px solid var(--divider-color); background: var(--card-background-color);
                          color: var(--primary-text-color); border-radius: 8px; padding: 4px 10px;
                          cursor: pointer; font: inherit; font-size: .82em; }
        .boutons button.ok { border-color: var(--success-color, #43a047); }
        .boutons button.ko { border-color: var(--error-color, #db4437); }
        .attente { color: var(--secondary-text-color); }
        .inconnu .nom { color: var(--warning-color, #ffa600); }
        .suspect .nom { color: var(--error-color, #db4437); }
        .vide { color: var(--secondary-text-color); padding: 8px 0; }
        .legende { font-size: .75em; color: var(--secondary-text-color); margin-top: 8px; }
      </style>
      <ha-card>
        <div class="tete">
          <span class="titre">Appareils du réseau (${reg.length})</span>
          <span class="filtre">
            <button data-f="tous" class="${this._filtre === "tous" ? "actif" : ""}">Tous</button>
            <button data-f="avoir" class="${this._filtre === "avoir" ? "actif" : ""}">À confirmer (${aVoir})</button>
          </span>
        </div>
        ${lignes || `<div class="vide">${reg.length ? "✅ Rien à confirmer." : "Registre vide : en attente de la liste de la Bbox."}</div>`}
        <div class="legende">✅ connu · ❔ à confirmer · 🚫 suspect · 🔒 IP fixe (réservée dans la Bbox) · 🔓 IP dynamique.
          Un appareil est reconnu par son adresse MAC, même si son IP change.</div>
      </ha-card>`;

    this.shadowRoot.querySelectorAll("button[data-a]").forEach((b) =>
      b.addEventListener("click", () => this._action(b.dataset.mac, b.dataset.a)));
    this.shadowRoot.querySelectorAll("button[data-f]").forEach((b) =>
      b.addEventListener("click", () => { this._filtre = b.dataset.f; this._render(); }));
  }
}

customElements.define("sentinelle-card", SentinelleCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "sentinelle-card", name: "Sentinelle (homelab)", description: "Appareils du réseau par adresse MAC, IP fixe ou non, boutons connu / suspect." });
