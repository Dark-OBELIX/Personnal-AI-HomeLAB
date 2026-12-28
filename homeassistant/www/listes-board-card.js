/*
 * Carte « Listes » façon tableau Notion : une colonne par liste de tâches de HA, côte à côte.
 *
 *   type: custom:listes-board-card
 *   listes:
 *     - { entity: todo.liste_de_courses, nom: "Courses", icone: "🛒", couleur: vert }
 *     - { entity: todo.to_do_hugo, nom: "To-do Hugo", icone: "👨", couleur: bleu }
 *
 * - En-tête en pastille colorée + nombre de tâches à faire ; tâches en cartes (case à cocher, note, échéance).
 * - « + Nouvelle tâche » en bas de chaque colonne ; toucher le texte d'une tâche pour le modifier ; ✕ pour la
 *   supprimer ; terminées repliées sous la colonne (« Vider » retire les terminées de cette liste).
 * - Données en direct : WebSocket todo/item/subscribe ; actions todo.add_item / update_item / remove_item /
 *   remove_completed_items (droits de l'utilisateur connecté). Sur téléphone : colonnes en défilement horizontal.
 * Couleurs : vert, bleu, rose, orange, violet, gris (teintes claires, suivent le thème clair / sombre).
 */
const COULEURS = { vert: "#4f9d69", bleu: "#3f7fd0", rose: "#c8559a", orange: "#d9822b", violet: "#8a63c9", gris: "#8a8f98" };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const JOURS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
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
    this._edition = null;      // { entity, uid } : texte en cours de modification (pas de rendu pendant ce temps)
    try { this._ouvertes = new Set(JSON.parse(localStorage.getItem("listes-board-faits") || "[]")); } catch (e) { this._ouvertes = new Set(); }
  }

  getCardSize() { return 8; }

  set hass(hass) {
    const premier = !this._hass;
    this._hass = hass;
    if (premier) { this._construire(); this._abonner(); }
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
        :host { display: block; }
        .board { display: grid; grid-template-columns: repeat(${this._listes.length}, minmax(240px, 1fr)); gap: 14px;
                 padding: 16px; align-items: start; box-sizing: border-box; }
        @media (max-width: 760px) {
          .board { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; gap: 12px; padding: 12px 16px 20px;
                   -webkit-overflow-scrolling: touch; scrollbar-width: none; }
          .board::-webkit-scrollbar { display: none; }
          .col { flex: 0 0 min(84vw, 340px); scroll-snap-align: center; }
        }
        .col { --c: #8a8f98; border-radius: 12px; padding: 10px 10px 8px;
               background: color-mix(in srgb, var(--c) 7%, var(--card-background-color, #fff));
               border: 1px solid color-mix(in srgb, var(--c) 14%, transparent); min-width: 0; }
        header { display: flex; align-items: center; gap: 8px; padding: 2px 4px 10px; }
        .pill { display: inline-flex; align-items: center; gap: 7px; padding: 3px 10px 3px 8px; border-radius: 999px;
                font-size: 14px; font-weight: 500; color: var(--primary-text-color);
                background: color-mix(in srgb, var(--c) 20%, transparent); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .pill i { width: 8px; height: 8px; border-radius: 50%; background: var(--c); flex: none; }
        .n { font-size: 13px; color: var(--secondary-text-color); font-variant-numeric: tabular-nums; }
        .cartes { display: flex; flex-direction: column; gap: 8px; }
        .carte { display: flex; align-items: flex-start; gap: 10px; padding: 10px 10px 10px 11px; border-radius: 10px;
                 background: var(--card-background-color, #fff); border: 1px solid var(--divider-color, rgba(0,0,0,.08));
                 box-shadow: 0 1px 2px rgba(0,0,0,.05); }
        .carte:hover .suppr { opacity: 1; }
        .coche { flex: none; width: 18px; height: 18px; margin-top: 1px; border-radius: 5px; cursor: pointer; padding: 0;
                 border: 1.5px solid color-mix(in srgb, var(--c) 70%, var(--secondary-text-color)); background: none;
                 display: grid; place-items: center; color: #fff; font-size: 12px; line-height: 1; }
        .fait .coche { background: var(--c); border-color: var(--c); }
        .txt { flex: 1; min-width: 0; }
        .t { font-size: 15px; line-height: 1.35; color: var(--primary-text-color); word-wrap: break-word; cursor: text; }
        .fait .t { color: var(--secondary-text-color); text-decoration: line-through; }
        .d { font-size: 12.5px; color: var(--secondary-text-color); margin-top: 3px; white-space: pre-line; }
        .badge { display: inline-block; margin-top: 6px; padding: 1px 7px; border-radius: 6px; font-size: 12px;
                 background: color-mix(in srgb, var(--secondary-text-color) 12%, transparent); color: var(--secondary-text-color); }
        .badge.auj { background: rgba(217,130,43,.16); color: #b8651a; }
        .badge.retard { background: rgba(219,68,55,.14); color: #c0392b; }
        .suppr { flex: none; opacity: .35; border: 0; background: none; cursor: pointer; padding: 0 2px; font-size: 13px;
                 color: var(--secondary-text-color); transition: opacity .2s; }
        @media (hover: none) { .suppr { opacity: .55; } }
        .edit { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; padding: 2px 4px; border-radius: 6px;
                border: 1px solid var(--c); background: var(--card-background-color); color: var(--primary-text-color); }
        .vide { padding: 8px 6px 2px; font-size: 13px; color: var(--secondary-text-color); }
        form { margin-top: 8px; }
        .ajout { width: 100%; box-sizing: border-box; font: inherit; font-size: 16px; /* 16 px : pas de zoom sur iPhone */
                 padding: 9px 10px; border-radius: 10px; border: 1px dashed transparent; background: none;
                 color: var(--primary-text-color); }
        .ajout::placeholder { color: color-mix(in srgb, var(--c) 75%, var(--secondary-text-color)); }
        .ajout:hover { background: color-mix(in srgb, var(--c) 10%, transparent); }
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
          <header><span class="pill"><i></i><span class="nom"></span></span><span class="n"></span></header>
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
      this._titre(l);
      this._colonne(l);
    });
  }

  _titre(l) {
    if (!l._col) return;
    const s = this._hass.states[l.entity];
    const nom = l.nom || (s && s.attributes.friendly_name) || l.entity;
    l._col.querySelector(".nom").textContent = `${l.icone ? l.icone + " " : ""}${nom}`;
  }

  _carte(it, fait) {
    const e = echeance(it.due);
    return `<div class="carte${fait ? " fait" : ""}" data-uid="${esc(it.uid)}">
      <button class="coche" data-act="coche" aria-label="${fait ? "Remettre à faire" : "Terminer"}">${fait ? "✓" : ""}</button>
      <div class="txt"><div class="t" data-act="edit">${esc(it.summary)}</div>
        ${it.description ? `<div class="d">${esc(it.description)}</div>` : ""}
        ${e && !fait ? `<span class="badge ${e[1]}">📅 ${esc(e[0])}</span>` : ""}</div>
      <button class="suppr" data-act="suppr" aria-label="Supprimer">✕</button>
    </div>`;
  }

  _colonne(l) {
    if (!l._col || (this._edition && this._edition.entity === l.entity)) return;   // pas pendant une modification
    const items = this._items[l.entity];
    const afaire = (items || []).filter((x) => x.status !== "completed");
    const faits = (items || []).filter((x) => x.status === "completed");
    l._col.querySelector(".n").textContent = items ? afaire.length : "…";
    l._col.querySelector(".cartes").innerHTML = !items ? "" : afaire.length
      ? afaire.map((x) => this._carte(x, false)).join("") : `<div class="vide">Rien à faire 🎉</div>`;
    const ouvert = this._ouvertes.has(l.entity);
    l._col.querySelector(".faits").innerHTML = !faits.length ? "" : `
      <div class="faits-tete">
        <button class="lien" data-act="faits">${ouvert ? "▾" : "▸"} ${faits.length} terminée${faits.length > 1 ? "s" : ""}</button>
        ${ouvert ? `<button class="lien droite" data-act="vider">Vider</button>` : ""}
      </div>
      ${ouvert ? `<div class="cartes">${faits.map((x) => this._carte(x, true)).join("")}</div>` : ""}`;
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
    } else if (act === "edit" && it && !this._edition) {
      this._modifier(l, b, it);
    } else if (act === "faits") {
      if (this._ouvertes.has(l.entity)) this._ouvertes.delete(l.entity); else this._ouvertes.add(l.entity);
      try { localStorage.setItem("listes-board-faits", JSON.stringify([...this._ouvertes])); } catch (err) { /* rien */ }
      this._colonne(l);
    } else if (act === "vider") {
      if (confirm("Supprimer les tâches terminées de cette liste ?")) this._action("remove_completed_items", { entity: l.entity });
    }
  }

  // modification du texte sur place : Entrée ou sortie du champ = enregistrer, Échap = annuler
  _modifier(l, el, it) {
    this._edition = { entity: l.entity, uid: it.uid };
    const input = document.createElement("input");
    input.className = "edit"; input.value = it.summary;
    el.replaceWith(input); input.focus(); input.select();
    let fini = false;
    const fin = (garder) => {
      if (fini) return; fini = true;
      const texte = input.value.trim();
      this._edition = null;
      if (garder && texte && texte !== it.summary) this._action("update_item", { entity: l.entity, donnees: { item: it.uid, rename: texte } });
      this._colonne(l);
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); fin(true); } else if (e.key === "Escape") fin(false); });
    input.addEventListener("blur", () => fin(true));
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
