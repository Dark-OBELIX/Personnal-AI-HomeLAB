/*
 * homelab-ui.js — module chargé sur toutes les pages de HA (configuration.yaml → frontend.extra_module_url).
 *
 * 1. Police : Geist et Geist Mono (Google Fonts), utilisées par le thème « homelab » (homeassistant/themes/).
 * 2. Barre du bas sur téléphone (écran de 768 px de large au plus) : Maison, Listes, Jarvis (orbe au milieu),
 *    Outils, Plus (ouvre le menu de HA). Elle se cache quand le clavier est ouvert.
 *    Sur téléphone, ce menu ne montre que Perso, Bureau et Activité aux administrateurs (le reste est déjà dans la
 *    barre du bas) ; les autres comptes gardent leur menu habituel. Sur ordinateur, rien ne change.
 *    Les pages gardent la place : --view-container-padding-bottom (pages normales de HA) et --hl-barre-h
 *    (cartes plein écran : 3D, Jarvis, Cerveau) valent la hauteur de la barre tant qu'elle est affichée.
 */
(() => {
  if (window.__homelabUi) return;
  window.__homelabUi = true;

  // ── 1. Police ─────────────────────────────────────────────────────────────
  if (!document.querySelector("link[data-homelab-police]")) {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.dataset.homelabPolice = "";
    l.href = "https://fonts.googleapis.com/css2?family=Geist:wght@300;400;500;600&family=Geist+Mono:wght@400;500&display=swap";
    document.head.appendChild(l);
  }

  // ── 2. Barre du bas ───────────────────────────────────────────────────────
  const HAUTEUR = 58;              // px, sans la zone de la barre d'accueil de l'iPhone
  const ETROIT = window.matchMedia("(max-width: 768px)");
  const ic = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6"
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ONGLETS = [
    { id: "maison", nom: "Maison", url: "/dashboard-maison/3d", actif: /^\/dashboard-maison/,
      icone: ic('<path d="M4 10.5 12 4l8 6.5V20H4Z"/><path d="M10 20v-5h4v5"/>') },
    { id: "listes", nom: "Listes", url: "/listes/listes", actif: /^\/listes/,
      icone: ic('<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="2.6"/>') },
    { id: "jarvis", nom: "Jarvis", url: "/jarvis/jarvis", actif: /^\/jarvis/, orbe: true },
    { id: "outils", nom: "Outils", url: "/outils/meteo", actif: /^\/outils/,
      icone: ic('<path d="M14.5 6.5a4 4 0 0 0 5 5L12 19a2.1 2.1 0 0 1-3-3Z"/><path d="M14.5 6.5 17 4"/>') },
    { id: "plus", nom: "Plus", menu: true, actif: /^\/(perso|bureau|config|profile|history|logbook|developer-tools)/,
      icone: ic('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>') },
  ];

  class HomelabBarre extends HTMLElement {
    connectedCallback() {
      if (this.shadowRoot) return;
      const r = this.attachShadow({ mode: "open" });
      r.innerHTML = `
        <style>
          :host { position: fixed; left: 0; right: 0; bottom: 0; z-index: 7; display: none;
                  font-family: var(--hl-sans, -apple-system, system-ui, sans-serif); }
          :host([visible]) { display: block; }
          nav { display: grid; grid-template-columns: repeat(5, 1fr); align-items: end;
                height: ${HAUTEUR}px; padding: 0 max(6px, env(safe-area-inset-right, 0px)) env(safe-area-inset-bottom, 0px) max(6px, env(safe-area-inset-left, 0px));
                background: color-mix(in srgb, var(--hl-surface, var(--card-background-color, #fff)) 86%, transparent);
                -webkit-backdrop-filter: blur(18px) saturate(1.4); backdrop-filter: blur(18px) saturate(1.4);
                border-top: 1px solid var(--hl-line, var(--divider-color, #ddd)); }
          a { display: grid; justify-items: center; gap: 3px; padding: 7px 0 7px; text-decoration: none; cursor: pointer;
              color: var(--hl-faint, var(--secondary-text-color, #888)); font-size: 10.5px; letter-spacing: .01em;
              -webkit-tap-highlight-color: transparent; user-select: none; }
          a.actif { color: var(--hl-ink, var(--primary-text-color, #111)); }
          a:focus-visible { outline: 2px solid var(--hl-accent, #c7781a); outline-offset: -4px; border-radius: 10px; }
          .orbe { width: 40px; height: 40px; margin-top: -14px; border-radius: 50%; position: relative;
                  background: radial-gradient(circle at 34% 30%, color-mix(in srgb, var(--hl-accent, #f0a23b) 35%, white) 0%,
                    var(--hl-accent, #f0a23b) 38%, color-mix(in srgb, var(--hl-accent, #f0a23b) 40%, #000) 100%);
                  box-shadow: 0 0 0 4px var(--hl-bg, var(--primary-background-color, #fff)),
                    0 6px 18px -4px color-mix(in srgb, var(--hl-accent, #f0a23b) 70%, transparent); }
          .orbe::after { content: ""; position: absolute; inset: -5px; border-radius: 50%;
                         border: 1px solid color-mix(in srgb, var(--hl-accent, #f0a23b) 45%, transparent);
                         animation: respire 3.6s ease-in-out infinite; }
          a.actif .orbe::after { border-color: var(--hl-accent, #f0a23b); }
          @keyframes respire { 50% { transform: scale(1.08); opacity: .35; } }
          @media (prefers-reduced-motion: reduce) { .orbe::after { animation: none; } }
        </style>
        <nav aria-label="Navigation">${ONGLETS.map((o) => `
          <a data-id="${o.id}" ${o.url ? `href="${o.url}"` : 'role="button" tabindex="0"'}>
            ${o.orbe ? '<span class="orbe"></span>' : o.icone}<span>${o.nom}</span></a>`).join("")}
        </nav>`;
      r.querySelector("nav").addEventListener("click", (e) => {
        const a = e.target.closest("a");
        if (!a) return;
        e.preventDefault();
        const o = ONGLETS.find((x) => x.id === a.dataset.id);
        if (o.menu) return ouvrirMenu();
        if (location.pathname !== o.url) {
          history.pushState(null, "", o.url);
          window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
        }
        peindre();
      });
    }
  }
  customElements.define("homelab-barre", HomelabBarre);

  // Menu de HA sur téléphone, pour les administrateurs : seulement Perso, Bureau et Activité.
  // Les entrées du menu portent l'identifiant « sidebar-panel-<adresse> » ; Paramètres, notifications et profil
  // (en bas du menu) sont cachés aussi. Feuille de style ajoutée dans le menu lui-même (shadow DOM de ha-sidebar).
  const MENU_TELEPHONE = ["perso", "bureau", "logbook"];
  const STYLE_MENU = `@media (max-width: 768px) {
    ha-list-item-button[id^="sidebar-panel-"]${MENU_TELEPHONE.map((p) => `:not(#sidebar-panel-${p})`).join("")},
    .configuration, #sidebar-notifications, #sidebar-profile, .spacer { display: none !important; }
  }`;
  function filtrerMenu() {
    const ha = document.querySelector("home-assistant");
    const sb = ha?.shadowRoot?.querySelector("home-assistant-main")?.shadowRoot?.querySelector("ha-sidebar");
    if (!sb?.shadowRoot || !ha.hass?.user) return false;
    const deja = sb.shadowRoot.querySelector("style[data-homelab-menu]");
    if (!ha.hass.user.is_admin) { deja?.remove(); return true; }
    if (!deja) {
      const st = document.createElement("style");
      st.dataset.homelabMenu = "";
      st.textContent = STYLE_MENU;
      sb.shadowRoot.appendChild(st);
    }
    return true;
  }
  // le menu est créé par HA après le chargement (et recréé à la reconnexion) : on vérifie de temps en temps
  let essais = 0;
  const guetter = setInterval(() => { if (filtrerMenu() && ++essais > 30) clearInterval(guetter); }, 2000);

  // Menu de HA (tiroir de gauche) : même événement que le bouton ☰ de l'en-tête
  function ouvrirMenu() {
    filtrerMenu();
    const main = document.querySelector("home-assistant")?.shadowRoot?.querySelector("home-assistant-main");
    if (main) main.dispatchEvent(new CustomEvent("hass-toggle-menu", { bubbles: true, composed: true, detail: { open: true } }));
  }

  let barre = null, clavier = false;
  function peindre() {
    if (!barre) {
      barre = document.createElement("homelab-barre");
      document.body.appendChild(barre);
    }
    const voir = ETROIT.matches && !clavier;
    barre.toggleAttribute("visible", voir);
    const h = voir ? `calc(${HAUTEUR}px + env(safe-area-inset-bottom, 0px))` : "0px";
    document.documentElement.style.setProperty("--hl-barre-h", h);
    document.documentElement.style.setProperty("--view-container-padding-bottom", h);
    if (!barre.shadowRoot) return;
    for (const a of barre.shadowRoot.querySelectorAll("a")) {
      const o = ONGLETS.find((x) => x.id === a.dataset.id);
      a.classList.toggle("actif", o.actif.test(location.pathname));
    }
  }

  // Clavier ouvert (saisie en cours) : la barre se cache pour ne pas monter au-dessus du clavier
  const saisie = (e) => {
    const el = e.composedPath ? e.composedPath()[0] : e.target;
    return el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|range|button|file)$/i.test(el.type))
      || el.isContentEditable);
  };
  document.addEventListener("focusin", (e) => { if (saisie(e)) { clavier = true; peindre(); } });
  document.addEventListener("focusout", (e) => { if (saisie(e)) { clavier = false; setTimeout(peindre, 60); } });

  window.addEventListener("location-changed", () => setTimeout(() => { peindre(); filtrerMenu(); }, 0));
  window.addEventListener("popstate", () => setTimeout(peindre, 0));
  ETROIT.addEventListener?.("change", peindre);
  if (document.body) peindre(); else document.addEventListener("DOMContentLoaded", peindre);
})();
