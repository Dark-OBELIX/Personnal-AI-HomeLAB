"""Regroupe les pages du homelab dans la barre latérale, avec des onglets :

    🏠 Maison  (/dashboard-maison, tous)         : 3D (par défaut), Maison (boutons simples), Salon, Chambre, Cuisine, Salle de bain, Énergie
    👤 Perso   (/perso, tous)                     : Listes (tous ; remplace le panneau natif),
                                                    Routines, Calendrier, Tickets resto (administrateurs)
    🧰 Outils  (/outils, tous les utilisateurs)  : Météo, Radar, Yuca, Pépito
    🖥️ Bureau  (/bureau, administrateurs)        : Imprimante 3D, Lumière, Info Wi-Fi, Services, Sécurité, IA, Prof
    🤖 Jarvis  (/jarvis, tous)                    : Jarvis (schéma animé + conversation), Cerveau (administrateurs)
    + Activité (journal, panneau natif) reste à part ; les panneaux natifs Calendrier, Énergie et Listes de
      tâches sont masqués de la barre latérale (ils sont dans Perso et Maison).
    + par utilisateur (MASQUES_PAR_UTILISATEUR) : autres panneaux masqués, ex. pour Flo Énergie, Activité,
      Historique et Médias (simple masquage : la page reste ouverte si on tape son adresse).

Chaque onglet reprend la vue définie dans le make_dashboard.py de son service (VIEW, et la ressource
de sa carte : CARD_URL / CARD_VERSION). Les anciennes pages séparées sont retirées de la barre latérale.
La page Maison (créée dans l'interface) reçoit ses onglets d'ici : VUE_MAISON, VUE_SALON, VUE_CHAMBRE, VUE_CUISINE, VUE_SDB, Énergie.

À lancer sur le serveur, Home Assistant ARRÊTÉ (il réécrit ses fichiers en mémoire) :

    cd /opt/stacks/homelab
    docker compose stop homeassistant
    python3 services/navigation/make_navigation.py homeassistant/.storage
    docker compose start homeassistant

Après une modification d'une carte : relancer CE script (les make_dashboard.py de ces pages ne s'utilisent plus
seuls). La version de chaque ressource (?v=…) est l'empreinte du fichier : plus de CARD_VERSION à incrémenter.
"""

import copy
import hashlib
import importlib.util
import json
import sys
import uuid
from pathlib import Path

SERVICES = Path(__file__).resolve().parent.parent

# (id, titre, icône, admins seulement, onglets : (dossier du service, chemin de l'onglet))
CALENDRIERS = [   # agendas Google (le calendrier « Numéros de semaine » est laissé de côté)
    "calendar.perso", "calendar.sport", "calendar.pro", "calendar.anniversaires",
    "calendar.jours_feries_et_autres_fetes_en_france", "calendar.maximelaplace75_gmail_com",
    "calendar.jeromelaplace33_gmail_com", "calendar.valerielaplace75_gmail_com",
]
# Carte maison (homeassistant/www/agenda-card.js) : mois / liste, agendas affichés au choix de chaque
# utilisateur (mémorisés dans HA), glisser pour changer de mois. Par défaut : Perso, Sport, Pro.
VUE_CALENDRIER = {"title": "Calendrier", "path": "calendrier", "type": "panel",
                  "cards": [{"type": "custom:agenda-card",
                             "default": ["calendar.perso", "calendar.sport", "calendar.pro"]}]}
VUE_ENERGIE = {"title": "Énergie", "path": "energie", "type": "masonry", "cards": [
    {"type": "energy-date-selection"},
    {"type": "energy-distribution", "link_dashboard": False},
    {"type": "energy-usage-graph"},
    {"type": "energy-sources-table"},
    {"type": "energy-devices-graph"},
]}
# Listes : tableau façon Notion, une colonne par liste (carte homeassistant/www/listes-board-card.js) ;
# etats : pastilles TODO / BACKLOG (TODO toujours au-dessus), pas pour les courses
VUE_LISTES = {"title": "Listes", "path": "listes", "type": "panel", "cards": [{"type": "custom:listes-board-card", "listes": [
    {"entity": "todo.liste_de_courses", "nom": "Courses", "icone": "mdi:cart-outline", "couleur": "vert"},
    {"entity": "todo.to_do_hugo", "nom": "To-do Hugo", "icone": "mdi:account-outline", "couleur": "bleu", "etats": True},
    {"entity": "todo.to_do_flo", "nom": "To-do Flo", "icone": "mdi:account-outline", "couleur": "rose", "etats": True},
    # chantiers du homelab (repris de TODO.md le 28/12) : admins seulement, bouton « Ouvrir avec Jarvis »
    {"entity": "todo.to_do_jarvis", "nom": "To-do Jarvis", "icone": "mdi:robot-outline", "couleur": "ambre", "etats": True,
     "admin": True, "jarvis": True},
]}]}
# Bureau → Services : détail du capteur « Services » (services/etat/etat.py, packages/services.yaml)
TABLE_SERVICES = """\
{% set l = state_attr('sensor.services', 'services') or [] %}
{% if not l %}
Aucune donnée : le minuteur `homelab-etat.timer` tourne-t-il sur le serveur ?
{% else %}
| | Service | État |
|:-:|---|---|
{%- for s in l %}
| {{ '<ha-icon icon="mdi:check-circle-outline"></ha-icon>' if s.ok else '<ha-icon icon="mdi:alert-circle"></ha-icon>' }} | **{{ s.nom }}** | {{ s.detail }} |
{%- endfor %}
{%- for e in expand('binary_sensor.sante_ha') %}
| {{ '<ha-icon icon="mdi:alert-circle"></ha-icon>' if e.state == 'on' else '<ha-icon icon="mdi:check-circle-outline"></ha-icon>' }} | **{{ e.name }}** | {{ e.attributes.detail or 'inconnu' }} |
{%- endfor %}

Relevé : {{ as_timestamp(state_attr('sensor.services', 'maj')) | timestamp_custom('%d/%m à %H:%M') }}
{% endif %}"""
VUE_SERVICES = {"title": "Services", "path": "services", "type": "sections", "max_columns": 2, "sections": [
    {"type": "grid", "cards": [
        {"type": "heading", "heading": "Services du serveur", "icon": "mdi:server"},
        {"type": "tile", "entity": "sensor.services", "name": "Résumé", "grid_options": {"columns": "full"}},
        {"type": "markdown", "content": TABLE_SERVICES, "grid_options": {"columns": "full"}},
    ]},
]}
# Bureau → Sécurité : Sentinelle (services/sentinelle, packages/sentinelle.yaml)
TABLE_SECURITE_EVENEMENTS = """\
{% from 'sentinelle.jinja' import nom_source %}
{% set l = state_attr('sensor.sentinelle', 'evenements') or [] %}
{% set reg = state_attr('sensor.sentinelle_appareils_inconnus', 'registre') or [] %}
{% if not l %}
Rien à signaler.
{% else %}
| | Quand | Quoi | Qui | Détail |
|:-:|---|---|---|---|
{% for e in l[:25] %}| <ha-icon icon="{{ {'alerte': 'mdi:alert-octagon', 'attention': 'mdi:alert-outline'}.get(e.gravite, 'mdi:information-outline') }}"></ha-icon> | {{ as_timestamp(e.date) | timestamp_custom('%d/%m %H:%M') }} | {{ e.type }} | {{ nom_source(e, reg) }} | {{ e.detail }} |
{% endfor %}
{% endif %}"""
VUE_SECURITE = {"title": "Sécurité", "path": "securite", "type": "sections", "max_columns": 2, "sections": [
    {"type": "grid", "cards": [
        {"type": "heading", "heading": "Sentinelle", "icon": "mdi:shield-search"},
        {"type": "tile", "entity": "sensor.sentinelle", "name": "Alertes (24 h)"},
        {"type": "tile", "entity": "sensor.sentinelle_appareils_inconnus", "name": "Appareils inconnus"},
        {"type": "custom:sentinelle-card", "grid_options": {"columns": "full"}},
        {"type": "button", "entity": "script.sentinelle_tout_valider", "name": "Tous les appareils à confirmer sont à nous",
         "icon": "mdi:check-all", "show_state": False,
         "tap_action": {"action": "perform-action", "perform_action": "script.sentinelle_tout_valider",
                        "confirmation": {"text": "Marquer comme connus tous les appareils « à confirmer » ?"}},
         "visibility": [{"condition": "numeric_state", "entity": "sensor.sentinelle_appareils_inconnus", "above": 0}],
         "grid_options": {"columns": "full"}},
    ]},
    {"type": "grid", "cards": [
        {"type": "heading", "heading": "Événements du serveur", "icon": "mdi:server-security"},
        {"type": "markdown", "content": TABLE_SECURITE_EVENEMENTS, "grid_options": {"columns": "full"}},
        {"type": "markdown", "content": "<ha-icon icon=\"mdi:alert-octagon\"></ha-icon> alerte · <ha-icon icon=\"mdi:alert-outline\"></ha-icon> à surveiller · "
                                        "<ha-icon icon=\"mdi:information-outline\"></ha-icon> information : ports pièges, Internet "
                                        "bloqué par le pare-feu, SSH et connexions HA refusés.",
         "grid_options": {"columns": "full"}},
    ]},
]}
# Perso → Tickets resto (packages/tickets_resto.yaml) : solde, dépense carte, historique, recharge
TABLE_TICKETS = """\
{% set h = state_attr('sensor.tickets_resto_operations', 'historique') or [] %}
{% if not h %}
Aucune opération pour l'instant.
{% else %}
| Date | Opération | Montant |
|---|---|--:|
{%- for o in h[:15] %}
| {{ as_timestamp(o.date) | timestamp_custom('%d/%m %H:%M') }} | {{ {'carte': '💳 ', 'recharge': '➕ ', 'correction': '✏️ '}.get(o.source, '') }}{{ o.libelle }} | {{ ('%+.2f' | format(o.montant)) | replace('.', ',') }} € |
{%- endfor %}
{% endif %}"""
VUE_TICKETS = {"title": "Tickets resto", "path": "tickets-resto", "type": "sections", "max_columns": 2, "sections": [
    {"type": "grid", "cards": [
        {"type": "heading", "heading": "Tickets resto", "icon": "mdi:food-fork-drink"},
        {"type": "tile", "entity": "sensor.tickets_resto", "name": "Solde"},
        {"type": "tile", "entity": "sensor.tickets_resto_depense_aujourd_hui", "name": "Aujourd'hui (max 25 €)"},
        {"type": "entities", "title": "💳 Dépense avec la carte", "grid_options": {"columns": "full"}, "entities": [
            {"entity": "input_number.tickets_resto_montant_carte", "name": "Montant"},
            {"entity": "input_text.tickets_resto_commercant_carte", "name": "Commerçant"},
            {"type": "button", "name": "Enregistrer la dépense", "icon": "mdi:check", "action_name": "Enregistrer",
             "tap_action": {"action": "perform-action", "perform_action": "script.tickets_resto_depense_carte"}},
        ]},
        {"type": "markdown", "title": "Dernières opérations", "content": TABLE_TICKETS, "grid_options": {"columns": "full"}},
    ]},
    {"type": "grid", "cards": [
        {"type": "heading", "heading": "Réglages", "icon": "mdi:cog"},
        {"type": "entities", "grid_options": {"columns": "full"}, "entities": [
            {"entity": "input_number.tickets_resto_solde", "name": "Corriger le solde (valeur de l'app Edenred)"},
            {"entity": "input_number.tickets_resto_recharge_montant", "name": "Recharge mensuelle"},
            {"entity": "input_number.tickets_resto_recharge_jour", "name": "Jour de la recharge"},
        ]},
    ]},
]}
# Jarvis : une seule page, la carte maison (homeassistant/www/jarvis-chat-card.js) branchée sur le service jarvis :
# schéma animé (Jarvis, Friday, nuages Opus et Haiku, maison) et conversation (maison en local, « Jarvis » → Haiku,
# « Friday » → Opus, apprenti des phrases). Panneau plein écran, pas d'onglets.
VUE_JARVIS = {"title": "Jarvis", "path": "jarvis", "icon": "mdi:robot", "type": "panel",
              "cards": [{"type": "custom:jarvis-chat-card"}]}
# Jarvis → Cerveau (administrateurs : « _admins » devient « visible » avec les comptes admin de HA) : liens et idées
# envoyés à Jarvis, To-do Jarvis, veille IA, outils des agents, jetons (carte jarvis-cerveau-card)
VUE_CERVEAU = {"title": "Cerveau", "path": "cerveau", "icon": "mdi:brain", "type": "panel", "_admins": True,
               "cards": [{"type": "custom:jarvis-cerveau-card"}]}

MAISON = "dashboard_maison"
# Page Maison : onglet Maison simple (boutons), puis un onglet détaillé par pièce, puis Énergie.
# Les vues sont entièrement définies ici : une modification faite dans l'interface est écrasée au prochain
# lancement du script (la page avait été créée dans l'interface).
def _bouton(nom, icone, action, entite, cible=None, **plus):
    return {"type": "button", "name": nom, "icon": icone, "entity": entite, "show_state": False,
            "tap_action": {"action": "perform-action", "perform_action": action,
                           "target": {"entity_id": cible or entite}},
            "hold_action": {"action": "more-info"}, "grid_options": {"columns": 3, "rows": 2}, **plus}
_CHAUDE = ("Lumière chaude", "mdi:candle", "scene.turn_on", "scene.salon_lumiere_chaude")
_BLANCHE = ("Lumière blanche", "mdi:white-balance-sunny", "scene.turn_on", "scene.salon_lumiere_blanche")
_ON_OFF_SALON = ("Allumer / éteindre", "mdi:ceiling-light", "light.toggle", "light.plafonnier_salon")
# Frigo LG (intégration LG ThinQ, réseau La Bourgogne) : températures = CONSIGNES réglées (l'API LG ne donne
# pas la température mesurée), porte, modes express, énergie.
_FRIGO = {"porte": "binary_sensor.cuisine_refrigerateur_porte",
          "frigo": "number.cuisine_refrigerateur_temperature_de_fridge",
          "congel": "number.cuisine_refrigerateur_temperature_de_freezer",
          "super_cool": "switch.cuisine_refrigerateur_refroidissement_express",
          "super_freeze": "switch.cuisine_refrigerateur_mode_express",
          "eco": "binary_sensor.cuisine_refrigerateur_ecologique",
          "energie_jour": "sensor.cuisine_refrigerateur_energie_aujourd_hui",
          "energie_mois": "sensor.cuisine_refrigerateur_energie_ce_mois_ci"}
# Lave-linge LG (LG ThinQ, La Bourgogne) : état, fin prévue (horodatage), commandes
_LINGE = {"etat": "sensor.salle_de_bain_lave_linge_etat_actuel",
          "fin": "sensor.salle_de_bain_lave_linge_temps_restant",
          "duree": "sensor.salle_de_bain_lave_linge_duree_totale",
          "differe": "number.salle_de_bain_lave_linge_fin_differee",
          "fonction": "select.salle_de_bain_lave_linge_fonctionnement",
          "alim": "switch.salle_de_bain_lave_linge_alimentation",
          "distance": "binary_sensor.salle_de_bain_lave_linge_demarrage_a_distance",
          "cycles": "sensor.salle_de_bain_lave_linge_cycles"}
# Maison → Résumé (carte homeassistant/www/maison-card.js) : l'essentiel (dehors, lumières allumées avec
# « Tout éteindre », présence), les ambiances du salon, une tuile par lumière, puis les pièces et leur état réel.
# Le chemin reste « maison » (liens déjà enregistrés) ; le titre de l'onglet devient « Résumé ».
VUE_MAISON = {"title": "Résumé", "path": "maison", "type": "panel", "cards": [{
    "type": "custom:maison-card",
    "meteo": "weather.maison",
    "interieur": [],   # capteurs de température des pièces (BME à venir) : [{"entity": ..., "nom": "Salon"}]
    "titre_scenes": "Salon · ambiance",
    "scenes": [
        {"entity": "scene.salon_lumiere_chaude", "nom": "Lumière chaude", "detail": "ambiance du soir",
         "icone": "mdi:candle", "lumieres": ["light.plafonnier_salon"]},
        {"entity": "scene.salon_lumiere_blanche", "nom": "Lumière blanche", "detail": "pleine lumière",
         "icone": "mdi:white-balance-sunny", "lumieres": ["light.plafonnier_salon"]},
    ],
    "lumieres": [
        {"entity": "light.plafonnier_salon", "nom": "Plafonnier", "icone": "mdi:ceiling-light-outline"},
        {"entity": "light.lampe_salon", "nom": "Lampe salon", "icone": "mdi:floor-lamp-outline"},
        # allume le bandeau sur son dernier preset (packages/chambre.yaml), ou l'éteint
        {"entity": "light.chambre_bandeau_chambre", "nom": "Bandeau chambre", "icone": "mdi:led-strip-variant",
         "action": {"service": "script.turn_on", "entity": "script.chambre_bandeau_basculer"}},
        # barre Yeelight du bureau (services/barre-bureau) : état supposé
        {"entity": "light.bureau_barre", "nom": "Barre bureau", "icone": "mdi:wall-sconce-flat-outline"},
        {"entity": "light.lumiere_etabli", "nom": "Établi", "icone": "mdi:desk-lamp"},
    ],
    "pieces": [
        {"nom": "Salon", "icone": "mdi:sofa-outline", "couleur": "salon", "chemin": "/dashboard-maison/salon",
         "lumieres": ["light.plafonnier_salon", "light.lampe_salon"]},
        {"nom": "Chambre", "icone": "mdi:bed-outline", "couleur": "chambre", "chemin": "/dashboard-maison/chambre",
         "lumieres": ["light.chambre_bandeau_chambre"]},
        {"nom": "Cuisine", "icone": "mdi:fridge-outline", "couleur": "cuisine", "chemin": "/dashboard-maison/cuisine",
         "frigo": {"porte": _FRIGO["porte"], "frigo": _FRIGO["frigo"], "congel": _FRIGO["congel"]}},
        {"nom": "Salle de bain", "icone": "mdi:washing-machine", "couleur": "sdb", "chemin": "/dashboard-maison/salle-de-bain",
         "linge": {"etat": _LINGE["etat"], "fin": _LINGE["fin"]}},
        {"nom": "Bureau", "icone": "mdi:monitor", "couleur": "bureau", "chemin": "/dashboard-maison/bureau",
         "lumieres": ["light.bureau_barre", "light.lumiere_etabli"]},
    ],
}]}
# Maison → 3D (1er onglet, donc ce qui s'ouvre au lancement de HA) : maquette 3D de l'appartement pilotée par HA
# (carte appart-3d-card ; la maquette /local/appart-3d.html est hors Git, voir README « Vue 3D »)
VUE_3D = {"title": "3D", "path": "3d", "icon": "mdi:home-floor-3", "type": "panel",
          "cards": [{"type": "custom:appart-3d-card"}]}

# Jarvis → IA (administrateurs) : dépenses de l'API Claude (carte jarvis-ia-card, dans jarvis-chat-card.js ; service jarvis)
VUE_IA_BUREAU = {"title": "IA", "path": "ia", "icon": "mdi:chart-bar", "type": "panel", "_admins": True,
                 "cards": [{"type": "custom:jarvis-ia-card"}]}

# Jarvis → Prof (administrateurs) : le prof de Jarvis (carte jarvis-prof-card) : phrases en attente, rapports nouveaux / lus
VUE_PROF_BUREAU = {"title": "Prof", "path": "prof", "icon": "mdi:school-outline", "type": "panel", "_admins": True,
                   "cards": [{"type": "custom:jarvis-prof-card"}]}

# Maison → Bureau (pièce) : barre Yeelight de l'écran (services/barre-bureau) ; état supposé, luminosité sans garantie ;
# lumière de l'établi (prise LSC, packages/bureau.yaml)
VUE_LUMIERE_BUREAU = {"title": "Bureau", "path": "bureau", "icon": "mdi:desk-lamp", "type": "sections",
                      "max_columns": 2, "sections": [{"type": "grid", "cards": [
    {"type": "heading", "heading": "Barre de l'écran", "icon": "mdi:wall-sconce-flat"},
    {"type": "tile", "entity": "light.bureau_barre", "name": "Barre de l'écran", "icon": "mdi:wall-sconce-flat",
     "features": [{"type": "light-brightness"}], "grid_options": {"columns": "full", "rows": 2}},
    {"type": "tile", "entity": "button.bureau_barre_du_bureau_corriger_l_etat_on_off_sans_cliquer",
     "name": "Corriger l'état (si la barre fait l'inverse)", "icon": "mdi:swap-horizontal",
     "grid_options": {"columns": "full"}},
    {"type": "tile", "entity": "number.bureau_barre_du_bureau_mise_en_veille_de_la_telecommande",
     "name": "Mise en veille de la télécommande", "grid_options": {"columns": "full"}},
]}, {"type": "grid", "cards": [
    # Prise LSC (Tuya Local, La Bourgogne, sans Internet) vue comme une lumière (packages/bureau.yaml)
    {"type": "heading", "heading": "Établi", "icon": "mdi:desk-lamp"},
    {"type": "tile", "entity": "light.lumiere_etabli", "name": "Lumière de l'établi",
     "grid_options": {"columns": "full"}},
    {"type": "tile", "entity": "sensor.bureau_lumiere_etabli_puissance", "name": "Puissance",
     "grid_options": {"columns": 6}},
    {"type": "tile", "entity": "sensor.lumiere_etabli_energie", "name": "Consommation", "icon": "mdi:lightning-bolt",
     "grid_options": {"columns": 6}},
]}]}
# Salon (packages/salon.yaml) : 3 boutons, choix de l'ampoule (les deux, 1 ou 2), carte couleur du bandeau
_CIBLES = {"Les deux": ("light.plafonnier_salon", "Plafonnier (2 ampoules)"),
           "Ampoule 1": ("light.ampoule_energizer_1", "Ampoule 1"),
           "Ampoule 2": ("light.ampoule_energizer_2", "Ampoule 2")}
VUE_SALON = {"title": "Salon", "path": "salon", "icon": "mdi:sofa", "type": "sections", "max_columns": 2,
             "sections": [{"type": "grid", "cards": [
    {"type": "heading", "heading": "Salon", "icon": "mdi:sofa"},
    _bouton(*_CHAUDE, grid_options={"columns": 4, "rows": 2}),
    _bouton(*_BLANCHE, grid_options={"columns": 4, "rows": 2}),
    _bouton(*_ON_OFF_SALON, show_state=True, state_color=True, grid_options={"columns": 4, "rows": 2}),
    {"type": "tile", "entity": "input_select.salon_ampoule_couleur", "name": "Couleur : régler",
     "icon": "mdi:palette", "hide_state": True, "features": [{"type": "select-options"}],
     "features_position": "inline", "grid_options": {"columns": "full"}},
] + [
    {"type": "conditional", "grid_options": {"columns": "full"},
     "conditions": [{"condition": "state", "entity": "input_select.salon_ampoule_couleur", "state": choix}],
     "card": {"type": "custom:led-strip-card", "entity": entite, "name": nom}}
    for choix, (entite, nom) in _CIBLES.items()
]}, {"type": "grid", "cards": [
    # Prise LSC (Tuya Local, La Bourgogne, sans Internet) vue comme une lumière : light.lampe_salon
    {"type": "heading", "heading": "Lampe du salon", "icon": "mdi:floor-lamp"},
    {"type": "tile", "entity": "light.lampe_salon", "name": "Lampe", "grid_options": {"columns": "full"}},
    {"type": "tile", "entity": "sensor.salon_prise_lampe_salon_puissance", "name": "Puissance",
     "grid_options": {"columns": 6}},
    {"type": "tile", "entity": "sensor.lampe_salon_energie", "name": "Consommation", "icon": "mdi:lightning-bolt",
     "grid_options": {"columns": 6}},
]}]}
# Chambre : réglage détaillé du bandeau LED (couleur, luminosité, presets)
VUE_CHAMBRE = {"title": "Chambre", "path": "chambre", "icon": "mdi:bed", "type": "sections", "max_columns": 2,
               "sections": [{"type": "grid", "cards": [
    {"type": "heading", "heading": "Chambre", "icon": "mdi:bed"},
    {"type": "custom:led-strip-card", "entity": "light.chambre_bandeau_chambre", "name": "Bandeau LED",
     "transition": 0.5, "grid_options": {"columns": "full"}},
]}]}
# Cuisine : frigo LG (consignes réglables, modes express, énergie)
VUE_CUISINE = {"title": "Cuisine", "path": "cuisine", "icon": "mdi:fridge", "type": "sections", "max_columns": 2,
               "sections": [{"type": "grid", "cards": [
    {"type": "heading", "heading": "Frigo LG", "icon": "mdi:fridge"},
    {"type": "tile", "entity": _FRIGO["porte"], "name": "Porte", "grid_options": {"columns": "full"}},
    {"type": "tile", "entity": _FRIGO["frigo"], "name": "Frigo (consigne)", "icon": "mdi:fridge-bottom",
     "features": [{"type": "numeric-input", "style": "buttons"}], "grid_options": {"columns": 6, "rows": 2}},
    {"type": "tile", "entity": _FRIGO["congel"], "name": "Congélateur (consigne)", "icon": "mdi:fridge-top",
     "features": [{"type": "numeric-input", "style": "buttons"}], "grid_options": {"columns": 6, "rows": 2}},
    {"type": "tile", "entity": _FRIGO["super_cool"], "name": "Super Cool", "icon": "mdi:snowflake",
     "grid_options": {"columns": 6}},
    {"type": "tile", "entity": _FRIGO["super_freeze"], "name": "Super Freeze", "icon": "mdi:snowflake-variant",
     "grid_options": {"columns": 6}},
    {"type": "heading", "heading": "Consommation", "icon": "mdi:lightning-bolt", "heading_style": "subtitle"},
    {"type": "tile", "entity": _FRIGO["energie_jour"], "name": "Aujourd'hui", "grid_options": {"columns": 6}},
    {"type": "tile", "entity": _FRIGO["energie_mois"], "name": "Ce mois-ci", "grid_options": {"columns": 6}},
]}]}
# Salle de bain : lave-linge LG (état, fin prévue, démarrage à distance, fin différée)
VUE_SDB = {"title": "Salle de bain", "path": "salle-de-bain", "icon": "mdi:washing-machine", "type": "sections",
           "max_columns": 2, "sections": [{"type": "grid", "cards": [
    {"type": "heading", "heading": "Lave-linge LG", "icon": "mdi:washing-machine"},
    {"type": "tile", "entity": _LINGE["etat"], "name": "État", "grid_options": {"columns": 6}},
    {"type": "tile", "entity": _LINGE["fin"], "name": "Fin prévue", "icon": "mdi:timer-sand",
     "grid_options": {"columns": 6}},
    {"type": "tile", "entity": _LINGE["duree"], "name": "Durée du programme", "grid_options": {"columns": 6}},
    {"type": "tile", "entity": _LINGE["cycles"], "name": "Lavages", "icon": "mdi:counter",
     "grid_options": {"columns": 6}},
    {"type": "heading", "heading": "Commandes", "icon": "mdi:gesture-tap", "heading_style": "subtitle"},
    {"type": "tile", "entity": _LINGE["alim"], "name": "Alimentation", "grid_options": {"columns": 6}},
    # voyant (lecture seule) : s'active sur la machine (porte fermée, programme choisi, appui long Remote Start)
    {"type": "tile", "entity": _LINGE["distance"], "name": "Voyant : départ à distance (activer sur la machine)",
     "icon": "mdi:cellphone-arrow-down", "tap_action": {"action": "none"}, "hold_action": {"action": "more-info"},
     "grid_options": {"columns": 6}},
    {"type": "tile", "entity": _LINGE["fonction"], "name": "Démarrer / arrêter",
     "features": [{"type": "select-options"}], "grid_options": {"columns": "full"}},
    {"type": "tile", "entity": _LINGE["differe"], "name": "Fin différée (h)",
     "features": [{"type": "numeric-input", "style": "buttons"}], "grid_options": {"columns": "full"}},
]}]}
# Favoris de la « Vue d'ensemble » (panneau « home », générée par HA) : frontend/system_data, clé « home »
PAGE_PAR_DEFAUT = "dashboard-maison"   # page Maison au lancement (frontend/system_data, clé « core »)
FAVORIS_ACCUEIL = ["sensor.aujourd_hui", "sensor.a_venir", "sensor.services", "lock.bloqueur_de_pub", "sensor.tickets_resto"]
ANCIENS_FAVORIS = ["switch.pause_des_pubs_5_min"]   # retirés s'ils y sont encore
AUTRES_CARTES = {"/local/led-strip-card.js": 2, "/local/agenda-card.js": 1, "/local/sentinelle-card.js": 1,
                 "/local/jarvis-chat-card.js": 11, "/local/appart-3d-card.js": 3, "/local/listes-board-card.js": 1,
                 "/local/jarvis-cerveau-card.js": 1, "/local/maison-card.js": 1}   # cartes hors onglets : URL → version (cache des navigateurs)
PANNEAUX_MASQUES = ["calendar", "energy", "todo"]   # déjà dans Perso et Maison
# « Vue d'ensemble » = panneau « home » depuis HA 2025.12 (l'ancien « lovelace » n'existe que s'il a été configuré)
# panneaux masqués en plus pour un utilisateur (nom affiché dans HA) ; dans Perso, Flo ne voit que Listes
MASQUES_PAR_UTILISATEUR = {"Flo": ["energy", "logbook", "history", "media-browser"]}
ORDRE_BARRE = ["home", "lovelace", "dashboard-maison", "jarvis", "perso", "outils", "bureau", "logbook"]

# Un onglet : (dossier du service, chemin) pour une vue définie par un make_dashboard.py, ou une vue toute faite.
GROUPES = [
    ("perso", "Perso", "mdi:account-heart", False,   # Listes pour tous ; routines, agenda, tickets resto : admins
     [VUE_LISTES, ("routines", "routines", True), {**VUE_CALENDRIER, "_admins": True}, {**VUE_TICKETS, "_admins": True}]),
    ("outils", "Outils", "mdi:toolbox", False,
     [("meteo", "meteo"), ("radar", "radar"), ("yuca", "yuca"), ("pepito", "pepito")]),
    ("bureau", "Bureau", "mdi:desk", True,
     [("imprimante", "imprimante"), ("wifi-info", "wifi"), VUE_SERVICES, VUE_SECURITE]),
    ("jarvis", "Jarvis", "mdi:robot", False, [VUE_JARVIS, VUE_CERVEAU, VUE_IA_BUREAU, VUE_PROF_BUREAU]),
]
ANCIENNES_PAGES = {"meteo", "radar", "pepito", "yuca", "imprimante_3d", "info_wifi", "routines", "listes"}   # listes : onglet de Perso depuis le 01/01/2027


def charger(service: str):
    path = SERVICES / service / "make_dashboard.py"
    spec = importlib.util.spec_from_file_location(f"page_{service.replace('-', '_')}", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def read_json(path: Path, default: dict) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def version_carte(storage: Path, card_url: str, defaut) -> str:
    """Version d'une carte pour l'URL de la ressource (vide le cache des navigateurs) : empreinte du fichier
    homeassistant/www/<carte>, donc changée automatiquement à chaque modification ; sinon le numéro donné."""
    f = storage.parent / "www" / card_url.removeprefix("/local/")
    return hashlib.sha1(f.read_bytes()).hexdigest()[:10] if f.is_file() else str(defaut)


def main(storage: Path) -> None:
    res_path = storage / "lovelace_resources"
    res = read_json(res_path, {"version": 1, "minor_version": 1, "key": "lovelace_resources",
                               "data": {"items": []}})
    index_path = storage / "lovelace_dashboards"
    index = read_json(index_path, {"version": 1, "minor_version": 1, "key": "lovelace_dashboards",
                                   "data": {"items": []}})
    dashboards = [d for d in index["data"]["items"]
                  if d["id"] not in ANCIENNES_PAGES and d["id"] not in {g[0] for g in GROUPES}]

    # comptes administrateurs de HA (onglets « _admins » : visibles d'eux seuls)
    admins = [u["id"] for u in read_json(storage / "auth", {"data": {"users": []}})["data"]["users"]
              if not u.get("system_generated") and "system-admin" in (u.get("group_ids") or [])]
    for gid, titre, icone, admin, onglets in GROUPES:
        vues = []
        for onglet in onglets:
            if isinstance(onglet, dict):
                vue = copy.deepcopy(onglet)
                if vue.pop("_admins", False):
                    vue["visible"] = [{"user": a} for a in admins]
                vues.append(vue)
                continue
            service, chemin, *reserve = onglet   # 3e valeur True : onglet des administrateurs seulement
            mod = charger(service)
            vue = copy.deepcopy(mod.VIEW)
            vue["path"] = chemin
            if reserve and reserve[0]:
                vue["visible"] = [{"user": a} for a in admins]
            vues.append(vue)
            card_url = getattr(mod, "CARD_URL", None)
            if card_url:   # ressource de la carte, avec son numéro de version (vide le cache des navigateurs)
                items = [i for i in res["data"]["items"] if not i["url"].startswith(card_url)]
                items.append({"id": uuid.uuid4().hex, "url": f"{card_url}?v={version_carte(storage, card_url, mod.CARD_VERSION)}", "type": "module"})
                res["data"]["items"] = items
        dashboards.append({"id": gid, "icon": icone, "title": titre, "url_path": gid, "mode": "storage",
                           "require_admin": admin, "show_in_sidebar": True})
        write_json(storage / f"lovelace.{gid}", {
            "version": 1, "minor_version": 1, "key": f"lovelace.{gid}",
            "data": {"config": {"views": vues}},
        })
        print(f"Page « {titre} » (/{gid}{', admins' if admin else ''}) : "
              + ", ".join(v.get("title", v["path"]) for v in vues))

    for card_url, version in AUTRES_CARTES.items():
        items = [i for i in res["data"]["items"] if not i["url"].startswith(card_url)]
        items.append({"id": uuid.uuid4().hex, "url": f"{card_url}?v={version_carte(storage, card_url, version)}", "type": "module"})
        res["data"]["items"] = items
    index["data"]["items"] = dashboards
    write_json(index_path, index)
    write_json(res_path, res)
    for ancienne in ANCIENNES_PAGES:
        f = storage / f"lovelace.{ancienne}"
        if f.exists():
            f.unlink()
    print("Anciennes pages retirées : " + ", ".join(sorted(ANCIENNES_PAGES)))

    # Maison : onglets Maison (boutons simples), Salon, Chambre, Cuisine, Salle de bain (réglages détaillés), Énergie
    maison_path = storage / f"lovelace.{MAISON}"
    if maison_path.exists():
        maison = read_json(maison_path, {})
        maison["data"]["config"]["views"] = [copy.deepcopy(v) for v in (VUE_3D, VUE_MAISON, VUE_SALON, VUE_CHAMBRE, VUE_CUISINE, VUE_SDB, VUE_LUMIERE_BUREAU, VUE_ENERGIE)]
        write_json(maison_path, maison)
        print("Maison : onglets " + ", ".join(v["title"] for v in maison["data"]["config"]["views"]))

    # Vue d'ensemble : favoris ajoutés (ceux choisis dans l'interface sont gardés)
    sys_path = storage / "frontend.system_data"
    sysd = read_json(sys_path, {"version": 1, "minor_version": 1, "key": "frontend.system_data", "data": {}})
    home = sysd.setdefault("data", {}).setdefault("home", {})
    # ordre de FAVORIS_ACCUEIL en tête, puis ceux ajoutés dans l'interface
    fav = [e for e in home.get("favorite_entities") or [] if e not in ANCIENS_FAVORIS and e not in FAVORIS_ACCUEIL]
    home["favorite_entities"] = FAVORIS_ACCUEIL + fav
    # page ouverte au lancement de HA, pour tous les utilisateurs (réglage « Définir par défaut » de l'interface ;
    # un utilisateur peut choisir autre chose dans son profil)
    sysd["data"].setdefault("core", {})["default_panel"] = PAGE_PAR_DEFAUT
    write_json(sys_path, sysd)
    print("Vue d'ensemble : favoris " + ", ".join(home["favorite_entities"]))
    print(f"Page par défaut (tous) : {PAGE_PAR_DEFAUT}")

    # Barre latérale de chaque utilisateur : panneaux natifs Calendrier et Énergie masqués, ordre
    # (fichier créé pour les utilisateurs de MASQUES_PAR_UTILISATEUR qui n'ont encore rien réglé)
    noms = {u["id"]: u["name"] for u in read_json(storage / "auth", {"data": {"users": []}})["data"]["users"]
            if not u.get("system_generated")}
    for uid, nom in noms.items():
        f = storage / f"frontend.user_data_{uid}"
        if nom in MASQUES_PAR_UTILISATEUR and not f.exists():
            write_json(f, {"version": 1, "minor_version": 1, "key": f"frontend.user_data_{uid}", "data": {}})
    for f in storage.glob("frontend.user_data_*"):
        u = read_json(f, {})
        side = u.setdefault("data", {}).setdefault("sidebar", {"panelOrder": [], "hiddenPanels": []})
        en_plus = MASQUES_PAR_UTILISATEUR.get(noms.get(f.name.removeprefix("frontend.user_data_")), [])
        side["hiddenPanels"] = sorted(set(side.get("hiddenPanels", [])) | set(PANNEAUX_MASQUES) | set(en_plus))
        side["panelOrder"] = ORDRE_BARRE
        write_json(f, u)
        print(f"Barre latérale ({f.name.split('_')[-1][:8]}…) : masqués {side['hiddenPanels']}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
