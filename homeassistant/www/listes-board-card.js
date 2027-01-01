/*
 * Carte « Listes » façon tableau Notion : une colonne par liste de tâches de HA, côte à côte.
 *
 *   type: custom:listes-board-card
 *   listes:
 *     - { entity: todo.liste_de_courses, nom: "Courses", icone: "mdi:cart-outline", couleur: vert }
 *     - { entity: todo.to_do_hugo, nom: "To-do Hugo", icone: "mdi:account-outline", couleur: bleu }
 *
 * - En-tête en pastille colorée + nombre de tâches à faire ; tâches en cartes (case à cocher, titre, échéance ;
 *   📝 = la tâche a un détail).
 * - « + Nouvelle tâche » en bas de chaque colonne (le texte devient le titre) ; toucher une carte l'ouvre : titre,
 *   détail, état ; ✕ pour la supprimer ; terminées repliées sous la colonne (« Vider » retire les terminées).
 * - États (option « etats: true » d'une liste) : TODO ou BACKLOG, en pastille sur la carte (la toucher bascule) ;
 *   les TODO sont toujours au-dessus des BACKLOG. HA n'a pas d'état personnalisé : BACKLOG = 1re ligne
 *   « #backlog » du détail (description de la tâche), masquée ici ; sans marqueur (tâche ajoutée par Jarvis,
 *   Assist ou l'appli) = TODO.
 * - « admin: true » : colonne montrée aux administrateurs seulement. « jarvis: true » : bouton « Ouvrir avec
 *   Jarvis » dans la carte ouverte → page Jarvis, nouvelle conversation, tâche écrite dans la saisie (pas envoyée ;
 *   passage par sessionStorage « jarvis-demande », lu par jarvis-chat-card).
 * - Données en direct : WebSocket todo/item/subscribe ; actions todo.add_item / update_item / remove_item /
 *   remove_completed_items (droits de l'utilisateur connecté). Sur téléphone : colonnes en défilement horizontal.
 * Couleurs : vert, bleu, rose, orange, violet, gris (teintes claires, suivent le thème clair / sombre).
 */
// teintes du thème « homelab » (mêmes que les pièces), valeurs de secours sans le thème
const COULEURS = { vert: "var(--hl-r-cuisine, #4f9d69)", bleu: "var(--hl-r-salon, #3f7fd0)", rose: "var(--hl-r-chambre, #c8559a)",
  violet: "var(--hl-r-chambre, #8a63c9)", orange: "var(--hl-r-bureau, #d9822b)", ambre: "var(--hl-accent, #d9822b)", gris: "var(--hl-r-autre, #8a8f98)" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const JOURS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const MARQUE_BACKLOG = /^#backlog[ \t]*(?:\r?\n|$)/i;
// description HA → { backlog, detail } ; et l'inverse
const lire = (it) => { const d = it.description || ""; const b = MARQUE_BACKLOG.test(d); return { backlog: b, detail: (b ? d.replace(MARQUE_BACKLOG, "") : d).trim() }; };
const ecrire = (backlog, detail) => { const t = (detail || "").trim(); return backlog ? "#backlog" + (t ? "\n" + t : "") : t; };
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

// échéance → [texte, classe] : en retard (rouge), aujourd'hui (orange), sinon neutre
function echeance(due) {
  if (!due) return null;
  const avecHeure = due.length > 10;
  const d = avecHeure ? new Date(due) : new Date(due + "T00:00:00");
  if (isNaN(d)) return null;
  const auj = new Date(); auj.setHours(0, 0, 0, 0);
  const jour = new Date(d); jour.setHours(0, 0, 0, 0);
  const ecart = Math.round((jour - auj) / 86400000);
  const heure = avecHeure ? ` ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
  const texte = ecart === 0 ? "Aujourd'hui" : ecart === 1 ? "Demain" : ecart === -1 ? "Hier"
    : `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}${d.getFullYear() !== auj.getFullYear() ? " " + d.getFullYear() : ""}`;
  const passe = avecHeure ? d < new Date() : ecart < 0;
  return [texte + heure, passe ? "retard" : ecart === 0 ? "auj" : ""];
}

class ListesBoardCard extends HTMLElement {
  setConfig(config) {
    if (!config || !Array.isArray(config.listes) || !config.listes.length) throw new Error("listes : au moins une liste");
    this._config = config;
    this._listes = config.listes.map((l) => ({ ...l }));   // copie : HA donne une config gelée (non modifiable)
    this._items = {};          // entité → éléments (todo/item/subscribe)
    this._unsubs = [];
    this._ouverte = null;      // { entity, uid, backlog } : carte ouverte (pas de nouveau rendu de sa colonne)
    try { this._ouvertes = new Set(JSON.parse(localStorage.getItem("listes-board-faits") || "[]")); } catch (e) { this._ouvertes = new Set(); }
  }

  getCardSize() { return 8; }

  set hass(hass) {
    const premier = !this._hass;
    this._hass = hass;
    if (premier) {
      if (!(hass.user && hass.user.is_admin)) this._listes = this._listes.filter((l) => !l.admin);
      this._construire(); this._abonner();
    }
    else for (const l of this._listes) this._titre(l);
  }

  connectedCallback() { if (this._hass && !this._unsubs.length) this._abonner(); }
  disconnectedCallback() { this._unsubs.forEach((u) => { try { u(); } catch (e) { /* rien */ } }); this._unsubs = []; }

  _abonner() {
    for (const l of this._listes) {
      this._hass.connection.subscribeMessage((msg) => { this._items[l.entity] = msg.items || []; this._colonne(l); },
        { type: "todo/item/subscribe", entity_id: l.entity })
        .then((u) => this._unsubs.push(u))
        .catch(() => this._hass.callWS({ type: "todo/item/list", entity_id: l.entity })
          .then((r) => { this._items[l.entity] = r.items || []; this._colonne(l); }).catch(() => {}));
    }
  }

  _action(service, data) {
    return this._hass.callService("todo", service, data.donnees || {}, { entity_id: data.entity }).catch((e) => {
      this._erreur = `Action refusée : ${(e && e.message) || e}`; this._peindreErreur();
    });
  }

  _construire() {
    const root = this.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        :host { display: block; font-family: var(--hl-sans, inherit); }
        .board { display: grid; grid-template-columns: repeat(${this._listes.length}, minmax(240px, 1fr)); gap: 14px;
                 padding: 16px; align-items: start; box-sizing: border-box; }
        @media (max-width: 760px) {
          .board { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: 12px; padding: 12px 16px 20px;
                   -webkit-overflow-scrolling: touch; scrollbar-width: none; }
          .board::-webkit-scrollbar { display: none; }
          .col { flex: 0 0 min(84vw, 340px); scroll-snap-align: center; }
        }
        .col { --c: #8a8f98; padding: 4px 0 8px; min-width: 0; }
        header { display: flex; align-items: center; gap: 8px; padding: 2px 2px 10px; }
        .pill { display: inline-flex; align-items: center; gap: 9px; font-size: 14px; font-weight: 600; color: var(--primary-text-color);
                white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
        .pill i { width: 24px; height: 24px; border-radius: 7px; flex: none; display: grid; place-items: center; color: var(--c);
                  background: color-mix(in srgb, var(--c) 15%, transparent); --mdc-icon-size: 15px; }
        .n { margin-left: auto; font: 400 11.5px var(--hl-mono, monospace); color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
        .cartes { display: flex; flex-direction: column; gap: 8px; }
        .carte { display: flex; align-items: flex-start; gap: 10px; padding: 10px 10px 10px 11px; border-radius: 10px;
                 background: var(--card-background-color, #fff); border: 1px solid var(--divider-color, rgba(0,0,0,.08)); }
        .carte:hover .suppr { opacity: 1; }
        .coche { flex: none; width: 18px; height: 18px; margin-top: 1px; border-radius: 5px; cursor: pointer; padding: 0;
                 border: 1.5px solid var(--hl-faint, var(--secondary-text-color)); background: none;
                 display: grid; place-items: center; color: #fff; font-size: 12px; line-height: 1; }
        .fait .coche { background: var(--c); border-color: var(--c); }
        .txt { flex: 1; min-width: 0; }
        .t { font-size: 14px; line-height: 1.35; color: var(--primary-text-color); word-wrap: break-word; cursor: text; }
        .fait .t { color: var(--secondary-text-color); text-decoration: line-through; }
        .d { font-size: 12.5px; color: var(--secondary-text-color); margin-top: 3px; white-space: pre-line; }
        .badge { display: inline-block; margin-top: 6px; padding: 1px 7px; border-radius: 6px; font-size: 12px;
                 background: color-mix(in srgb, var(--secondary-text-color) 12%, transparent); color: var(--secondary-text-color); }
        .badge { display: inline-flex; align-items: center; gap: 4px; --mdc-icon-size: 13px; }
        .badge.auj { background: var(--hl-accent-soft, rgba(217,130,43,.16)); color: var(--hl-accent-ink, #b8651a); }
        .badge.retard { background: color-mix(in srgb, var(--hl-err, #c0392b) 14%, transparent); color: var(--hl-err, #c0392b); }
        .suppr { flex: none; opacity: .35; border: 0; background: none; cursor: pointer; padding: 0 2px; font-size: 13px;
                 color: var(--secondary-text-color); transition: opacity .2s; }
        @media (hover: none) { .suppr { opacity: .55; } }
        .carte { cursor: pointer; }
        .carte.ouverte { cursor: default; flex-direction: column; gap: 8px; border-color: var(--c); }
        .tete { display: flex; align-items: flex-start; gap: 10px; width: 100%; }
        .bas { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
        .bas:empty { display: none; }
        .bas .badge { margin-top: 0; }
        .note { color: var(--secondary-text-color); --mdc-icon-size: 14px; display: inline-flex; }
        .etat { border: 0; cursor: pointer; font: 500 10px var(--hl-mono, monospace); letter-spacing: .06em; text-transform: uppercase;
                padding: 3px 7px; border-radius: 5px; }
        .etat.todo { background: var(--hl-accent-soft, rgba(217,130,43,.16)); color: var(--hl-accent-ink, #b8651a); }
        .etat.backlog { background: var(--hl-raised, var(--secondary-background-color)); color: var(--secondary-text-color); }
        .editeur { display: flex; flex-direction: column; gap: 8px; width: 100%; }
        .editeur input, .editeur textarea { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 7px 9px;
                border-radius: 8px; border: 1px solid var(--divider-color, #ccc); background: var(--card-background-color);
                color: var(--primary-text-color); }
        .editeur input:focus, .editeur textarea:focus { outline: none; border-color: var(--c); }
        .editeur textarea { resize: vertical; min-height: 70px; }
        .choix { display: flex; gap: 6px; }
        .choix .etat { padding: 5px 12px; font-size: 12px; opacity: .55; }
        .choix .etat.on { opacity: 1; outline: 1.5px solid currentColor; }
        .actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
        .bouton { border: 1px solid var(--divider-color, #ccc); background: none; color: var(--primary-text-color); cursor: pointer;
                  font: inherit; font-size: 14px; padding: 6px 12px; border-radius: 8px; }
        .bouton.on { background: var(--hl-ink, var(--primary-text-color)); border-color: transparent; color: var(--hl-bg, var(--card-background-color)); }
        .bouton.jarvis { flex: 1 0 100%; }
        .edit { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 2px 4px; border-radius: 6px;
                border: 1px solid var(--c); background: var(--card-background-color); color: var(--primary-text-color); }
        .vide { padding: 8px 6px 2px; font-size: 13px; color: var(--secondary-text-color); }
        form { margin-top: 8px; }
        .ajout { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; /* 16 px : pas de zoom sur iPhone */
                 padding: 9px 10px; border-radius: 10px; border: 1px dashed transparent; background: none;
                 color: var(--primary-text-color); }
        .ajout { border: 1px dashed var(--divider-color, #ccc); font-size: 16px; }
        .ajout::placeholder { color: var(--hl-faint, var(--secondary-text-color)); }
        .ajout:hover { background: var(--hl-raised, transparent); }
        .ajout:focus { outline: none; border-color: var(--c); background: var(--card-background-color); }
        .faits { margin-top: 10px; }
        .faits-tete { display: flex; align-items: center; gap: 8px; }
        .lien { border: 0; background: none; cursor: pointer; font: inherit; font-size: 13px; padding: 4px 4px;
                color: var(--secondary-text-color); }
        .lien.droite { margin-left: auto; }
        .faits .cartes { margin-top: 6px; opacity: .85; }
        .erreur { margin: 0 16px; color: var(--error-color, #db4437); font-size: 13px; }
      </style>
      <div class="erreur" id="erreur"></div>
      <div class="board">${this._listes.map((l, i) => `
        <section class="col" data-i="${i}" style="--c:${COULEURS[l.couleur] || l.couleur || COULEURS.gris}">
          <header><span class="pill"><i>${l.icone && l.icone.startsWith("mdi:") ? `<ha-icon icon="${esc(l.icone)}"></ha-icon>` : ""}</i><span class="nom"></span></span><span class="n"></span></header>
          <div class="cartes"></div>
          <form><input class="ajout" placeholder="+ Nouvelle tâche" enterkeyhint="done" autocomplete="off"></form>
          <div class="faits"></div>
        </section>`).join("")}
      </div>`;
    this._listes.forEach((l, i) => {
      const col = root.querySelector(`.col[data-i="${i}"]`);
      l._col = col;
      col.querySelector("form").addEventListener("submit", (e) => {
        e.preventDefault();
        const input = col.querySelector(".ajout"), texte = input.value.trim();
        if (!texte) return;
        input.value = "";
        this._action("add_item", { entity: l.entity, donnees: { item: texte } });
      });
      col.addEventListener("click", (e) => this._clic(l, e));
      col.addEventListener("keydown", (e) => {            // carte ouverte : Entrée dans le titre = enregistrer, Échap = fermer
        const carte = e.target.closest && e.target.closest(".carte.ouverte");
        if (!carte) return;
        const it = (this._items[l.entity] || []).find((x) => x.uid === carte.dataset.uid);
        if (e.key === "Enter" && e.target.classList.contains("ed-titre") && it) { e.preventDefault(); this._enregistrer(l, carte, it); }
        else if (e.key === "Escape") { this._ouverte = null; this._colonne(l, true); }
      });
      this._titre(l);
      this._colonne(l);
    });
  }

  _titre(l) {
    if (!l._col) return;
    const s = this._hass.states[l.entity];
    const nom = l.nom || (s && s.attributes.friendly_name) || l.entity;
    l._col.querySelector(".nom").textContent = nom.replace(/^\s*(\p{Extended_Pictographic}|[\u2600-\u27BF])\uFE0F?\s*/u, "");
  }

  _carte(l, it, fait) {
    const e = echeance(it.due), { backlog, detail } = lire(it);
    const ouverte = this._ouverte && this._ouverte.entity === l.entity && this._ouverte.uid === it.uid;
    const tete = `<div class="tete">
        <button class="coche" data-act="coche" aria-label="${fait ? "Remettre à faire" : "Terminer"}">${fait ? "✓" : ""}</button>
        <div class="txt"><div class="t">${esc(it.summary)}</div>
          ${ouverte ? "" : `<div class="bas">${l.etats && !fait ? `<button class="etat ${backlog ? "backlog" : "todo"}" data-act="etat" title="Changer d'état">${backlog ? "BACKLOG" : "TODO"}</button>` : ""}${e && !fait ? `<span class="badge ${e[1]}"><ha-icon icon="mdi:calendar-blank-outline"></ha-icon>${esc(e[0])}</span>` : ""}${detail ? `<span class="note" title="Détail"><ha-icon icon="mdi:text"></ha-icon></span>` : ""}</div>`}</div>
        <button class="suppr" data-act="suppr" aria-label="Supprimer">✕</button>
      </div>`;
    if (!ouverte) return `<div class="carte${fait ? " fait" : ""}" data-uid="${esc(it.uid)}" data-act="ouvrir">${tete}</div>`;
    const etat = this._ouverte.backlog;
    return `<div class="carte ouverte${fait ? " fait" : ""}" data-uid="${esc(it.uid)}">
      <div class="editeur">
        <input class="ed-titre" value="${esc(it.summary)}" placeholder="Titre" enterkeyhint="done">
        <textarea class="ed-detail" placeholder="Détail (facultatif)">${esc(detail)}</textarea>
        ${l.etats ? `<div class="choix"><button class="etat todo${etat ? "" : " on"}" data-act="choix" data-v="todo">TODO</button><button class="etat backlog${etat ? " on" : ""}" data-act="choix" data-v="backlog">BACKLOG</button></div>` : ""}
        ${e ? `<span class="badge ${e[1]}">📅 ${esc(e[0])}</span>` : ""}
        <div class="actions">${l.jarvis ? `<button class="bouton jarvis" data-act="jarvis" title="Nouvelle conversation avec Jarvis sur cette tâche">Ouvrir avec Jarvis</button>` : ""}<button class="bouton" data-act="fermer">Fermer</button><button class="bouton on" data-act="enregistrer">Enregistrer</button></div>
      </div>
    </div>`;
  }

  _colonne(l, force = false) {
    if (!l._col || (this._ouverte && this._ouverte.entity === l.entity && !force)) return;   // pas pendant une modification
    const items = this._items[l.entity];
    let afaire = (items || []).filter((x) => x.status !== "completed");
    if (l.etats) afaire = [...afaire.filter((x) => !lire(x).backlog), ...afaire.filter((x) => lire(x).backlog)];   // TODO avant BACKLOG
    const faits = (items || []).filter((x) => x.status === "completed");
    l._col.querySelector(".n").textContent = items ? afaire.length : "…";
    l._col.querySelector(".cartes").innerHTML = !items ? "" : afaire.length
      ? afaire.map((x) => this._carte(l, x, false)).join("") : `<div class="vide">Rien à faire 🎉</div>`;
    const ouvert = this._ouvertes.has(l.entity);
    l._col.querySelector(".faits").innerHTML = !faits.length ? "" : `
      <div class="faits-tete">
        <button class="lien" data-act="faits">${ouvert ? "▾" : "▸"} ${faits.length} terminée${faits.length > 1 ? "s" : ""}</button>
        ${ouvert ? `<button class="lien droite" data-act="vider">Vider</button>` : ""}
      </div>
      ${ouvert ? `<div class="cartes">${faits.map((x) => this._carte(l, x, true)).join("")}</div>` : ""}`;
  }

  _clic(l, e) {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act, carte = b.closest(".carte"), uid = carte && carte.dataset.uid;
    const it = uid && (this._items[l.entity] || []).find((x) => x.uid === uid);
    if (act === "coche" && it) {
      this._action("update_item", { entity: l.entity, donnees: { item: uid, status: it.status === "completed" ? "needs_action" : "completed" } });
    } else if (act === "suppr" && it) {
      this._action("remove_item", { entity: l.entity, donnees: { item: uid } });
    } else if (act === "etat" && it) {                // pastille : bascule TODO ↔ BACKLOG
      const { backlog, detail } = lire(it);
      this._action("update_item", { entity: l.entity, donnees: { item: uid, description: ecrire(!backlog, detail) } });
    } else if (act === "ouvrir" && it) {
      const avant = this._ouverte && this._listes.find((x) => x.entity === this._ouverte.entity);
      this._ouverte = { entity: l.entity, uid, backlog: lire(it).backlog };
      if (avant && avant !== l) this._colonne(avant, true);
      this._colonne(l, true);
      const t = l._col.querySelector(".carte.ouverte .ed-titre");
      if (t) t.focus();
    } else if (act === "choix") {
      this._ouverte.backlog = b.dataset.v === "backlog";
      carte.querySelectorAll(".choix .etat").forEach((x) => x.classList.toggle("on", x === b));
    } else if (act === "fermer") {
      this._ouverte = null; this._colonne(l, true);
    } else if (act === "enregistrer" && it) {
      this._enregistrer(l, carte, it);
    } else if (act === "jarvis" && it) {              // nouvelle conversation Jarvis, tâche écrite dans la saisie
      const titre = carte.querySelector(".ed-titre").value.trim() || it.summary;
      const detail = carte.querySelector(".ed-detail").value.trim();
      const texte = `Friday, on s'occupe de cette tâche de ma to-do : « ${titre} ».${detail ? `\nDétail : ${detail}` : ""}`;
      try { sessionStorage.setItem("jarvis-demande", texte); } catch (err) { /* rien */ }
      this._ouverte = null;
      history.pushState(null, "", "/jarvis/jarvis");
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    } else if (act === "faits") {
      if (this._ouvertes.has(l.entity)) this._ouvertes.delete(l.entity); else this._ouvertes.add(l.entity);
      try { localStorage.setItem("listes-board-faits", JSON.stringify([...this._ouvertes])); } catch (err) { /* rien */ }
      this._colonne(l);
    } else if (act === "vider") {
      if (confirm("Supprimer les tâches terminées de cette liste ?")) this._action("remove_completed_items", { entity: l.entity });
    }
  }

  // carte ouverte : titre, détail et état enregistrés ensemble (seulement ce qui a changé)
  _enregistrer(l, carte, it) {
    const titre = carte.querySelector(".ed-titre").value.trim();
    const desc = ecrire(l.etats && this._ouverte.backlog, carte.querySelector(".ed-detail").value);
    const donnees = { item: it.uid };
    if (titre && titre !== it.summary) donnees.rename = titre;
    if (desc !== (it.description || "")) donnees.description = desc;
    this._ouverte = null;
    this._colonne(l, true);
    if (Object.keys(donnees).length > 1) this._action("update_item", { entity: l.entity, donnees });
  }

  _peindreErreur() {
    const el = this.shadowRoot.getElementById("erreur");
    el.textContent = this._erreur || "";
    clearTimeout(this._minErr); this._minErr = setTimeout(() => { this._erreur = ""; el.textContent = ""; }, 6000);
  }
}

customElements.define("listes-board-card", ListesBoardCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "listes-board-card", name: "Listes (tableau)", description: "Listes de tâches en colonnes, façon tableau Notion." });
