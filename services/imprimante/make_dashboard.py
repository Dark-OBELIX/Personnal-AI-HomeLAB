"""Ajoute la page « Imprimante 3D » à Home Assistant (stockage .storage).

À lancer sur le serveur, Home Assistant ARRÊTÉ (il réécrit ses fichiers en mémoire) :

    cd /opt/stacks/homelab
    docker compose stop homeassistant
    python3 services/imprimante/make_dashboard.py homeassistant/.storage
    docker compose start homeassistant
"""

import json
import sys
from pathlib import Path

DASHBOARD_ID = "imprimante_3d"
P = "bureau_neptune_4pro"   # préfixe des entités Moonraker (appareil « mkspi », pièce Bureau)
CAMERA = "camera.bureau_cam_imprimante"   # webcam USB du serveur (go2rtc), caméra générique HA
PRISE = "switch.imprimante_prise"         # prise Z-Wave Fibaro qui alimente l'imprimante
PUISSANCE = "sensor.imprimante_puissance"  # consommation instantanée de la prise (W)
ETEINTE = "binary_sensor.imprimante_eteinte"  # actif quand la prise est coupée (couleur verte du bouton)


def power_button() -> list[dict]:
    """Bouton d'alimentation, même taille que « Consommation » et sur la même ligne :
    vert « Allumer » quand l'imprimante est éteinte, rouge « Éteindre » quand elle est allumée
    (avec confirmation : coupe une impression en cours).
    Une tuile ne se colore que si son entité est active : le vert passe par binary_sensor.imprimante_eteinte
    (actif quand la prise est coupée, packages/imprimante.yaml)."""
    allumer = {"action": "perform-action", "perform_action": "switch.turn_on", "target": {"entity_id": PRISE}}
    eteindre = {"action": "perform-action", "perform_action": "switch.turn_off", "target": {"entity_id": PRISE},
                "confirmation": {"text": "Couper l'alimentation de l'imprimante ? Une impression en cours serait perdue."}}
    taille = {"columns": 6, "rows": 1}
    return [
        {"type": "conditional", "grid_options": taille,
         "conditions": [{"condition": "state", "entity": PRISE, "state_not": "on"}],
         "card": {"type": "tile", "entity": ETEINTE, "name": "Allumer", "icon": "mdi:power", "color": "green",
                  "hide_state": True, "vertical": False, "grid_options": taille,
                  "tap_action": allumer, "icon_tap_action": allumer}},
        {"type": "conditional", "grid_options": taille,
         "conditions": [{"condition": "state", "entity": PRISE, "state": "on"}],
         "card": {"type": "tile", "entity": PRISE, "name": "Éteindre", "icon": "mdi:power", "color": "red",
                  "hide_state": True, "vertical": False, "grid_options": taille,
                  "tap_action": eteindre, "icon_tap_action": eteindre}},
    ]


def press(entity: str, name: str, icon: str, confirm: str | None = None) -> dict:
    card = {
        "type": "button", "name": name, "icon": icon, "show_state": False,
        "tap_action": {"action": "perform-action", "perform_action": "button.press",
                       "target": {"entity_id": entity}},
        "grid_options": {"columns": 4, "rows": 2},
    }
    if confirm:
        card["tap_action"]["confirmation"] = {"text": confirm}
    return card


VIEW = {
    "title": "Imprimante 3D",
    "path": "imprimante",
    "type": "sections",
    "max_columns": 3,
    "sections": [
        {
            "type": "grid",
            "cards": [
                {"type": "heading", "heading": "Impression en cours", "icon": "mdi:printer-3d"},
                *power_button(),
                {"type": "tile", "entity": PUISSANCE, "name": "Consommation", "icon": "mdi:flash",
                 "vertical": False, "grid_options": {"columns": 6, "rows": 1}},
                {"type": "picture-entity", "entity": CAMERA, "name": "Caméra",
                 "show_state": False, "camera_view": "live",
                 "grid_options": {"columns": "full"}},
                {"type": "history-graph", "title": "Températures (3 h)", "hours_to_show": 3,
                 "entities": [{"entity": f"sensor.{P}_extruder_temperature", "name": "Buse"},
                              {"entity": f"sensor.{P}_bed_temperature", "name": "Plateau"}],
                 "grid_options": {"columns": "full"}},
                press(f"button.{P}_pause_print", "Pause", "mdi:pause"),
                press(f"button.{P}_resume_print", "Reprendre", "mdi:play"),
                press(f"button.{P}_cancel_print", "Annuler", "mdi:stop",
                      "Annuler l'impression en cours ? Elle ne pourra pas être reprise."),
                {"type": "tile", "entity": f"sensor.{P}_current_print_state", "name": "État"},
                {"type": "tile", "entity": f"sensor.{P}_progress", "name": "Progression"},
                {"type": "tile", "entity": f"sensor.{P}_print_time_left", "name": "Temps restant"},
                {"type": "tile", "entity": f"sensor.{P}_current_layer", "name": "Couche"},
                {"type": "tile", "entity": f"sensor.{P}_filename", "name": "Fichier",
                 "grid_options": {"columns": "full"}},
            ],
        },
        {
            "type": "grid",
            "cards": [
                {"type": "heading", "heading": "Lancer une impression", "icon": "mdi:play-circle"},
                {"type": "entities", "entities": [
                    {"entity": "input_select.imprimante_fichier", "name": "Fichier"},
                    {"entity": "sensor.imprimante_fichiers", "name": "Fichiers sur l'imprimante"},
                ]},
                {
                    "type": "button", "name": "Lancer l'impression", "icon": "mdi:printer-3d-nozzle",
                    "show_state": False,
                    "tap_action": {
                        "action": "perform-action",
                        "perform_action": "script.imprimante_lancer_impression",
                        "confirmation": {"text": "Lancer l'impression du fichier choisi ? "
                                                 "Vérifie que le plateau est vide et propre."},
                    },
                    "grid_options": {"columns": "full", "rows": 2},
                },
                {"type": "markdown", "content":
                    "Les fichiers sont ceux déjà présents sur l'imprimante : envoie-les depuis le "
                    "trancheur (OrcaSlicer, Elegoo Slicer) ou par **Fluidd** "
                    "(`https://serveurhome.<tailnet>.ts.net:8443`)."},
            ],
        },
        {
            "type": "grid",
            "cards": [
                {"type": "heading", "heading": "Températures et réglages", "icon": "mdi:thermometer"},
                {"type": "tile", "entity": f"sensor.{P}_extruder_temperature", "name": "Buse"},
                {"type": "tile", "entity": f"sensor.{P}_bed_temperature", "name": "Plateau"},
                {"type": "entities", "entities": [
                    {"entity": f"number.{P}_extruder_target", "name": "Consigne buse"},
                    {"entity": f"number.{P}_bed_target", "name": "Consigne plateau"},
                    {"entity": f"number.{P}_fan_speed", "name": "Ventilateur"},
                    {"entity": f"number.{P}_speed_factor", "name": "Vitesse"},
                    {"entity": f"switch.{P}_output_pin_caselight", "name": "Éclairage"},
                ]},
            ],
        },
    ],
}


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main(storage: Path) -> None:
    sys.exit("Cette page est un onglet d'Outils ou de Bureau : lancer services/navigation/make_navigation.py")
    index_path = storage / "lovelace_dashboards"
    index = json.loads(index_path.read_text(encoding="utf-8"))
    items = [i for i in index["data"]["items"] if i["id"] != DASHBOARD_ID]
    items.append({"id": DASHBOARD_ID, "icon": "mdi:printer-3d", "title": "Imprimante 3D",
                  "url_path": "imprimante-3d", "mode": "storage", "require_admin": True,   # admins seulement
                  "show_in_sidebar": True})
    index["data"]["items"] = items
    write_json(index_path, index)
    write_json(storage / f"lovelace.{DASHBOARD_ID}", {
        "version": 1, "minor_version": 1, "key": f"lovelace.{DASHBOARD_ID}",
        "data": {"config": {"views": [VIEW]}},
    })
    print(f"Page « Imprimante 3D » écrite dans {storage}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
