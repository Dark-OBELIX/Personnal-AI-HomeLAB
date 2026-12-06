"""Ajoute la page « Radar » à Home Assistant (stockage .storage) :
ressource /local/radar-card.js et tableau de bord plein écran dans la barre latérale.

À lancer sur le serveur, Home Assistant ARRÊTÉ (il réécrit ses fichiers en mémoire) :

    cd /opt/stacks/homelab
    docker compose stop homeassistant
    python3 services/radar/make_dashboard.py homeassistant/.storage
    docker compose start homeassistant

Après une modification de radar-card.js, incrémenter CARD_VERSION et relancer le script :
le navigateur recharge alors la carte au lieu de garder l'ancienne en cache.
"""

import json
import sys
import uuid
from pathlib import Path

CARD_URL = "/local/radar-card.js"
CARD_VERSION = 5
DASHBOARD_ID = "radar"

VIEW = {
    "title": "Radar",
    "path": "radar",
    "type": "panel",
    "cards": [{"type": "custom:radar-card", "entity": "sensor.radar_liste", "center": "zone.home"}],
}


def read_json(path: Path, default: dict) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else default


def write_json(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main(storage: Path) -> None:
    sys.exit("Cette page est un onglet d'Outils ou de Bureau : lancer services/navigation/make_navigation.py")
    # 1. Ressource JavaScript (remplace une éventuelle version précédente)
    res_path = storage / "lovelace_resources"
    res = read_json(res_path, {"version": 1, "minor_version": 1, "key": "lovelace_resources",
                               "data": {"items": []}})
    items = [i for i in res["data"]["items"] if not i["url"].startswith(CARD_URL)]
    items.append({"id": uuid.uuid4().hex, "url": f"{CARD_URL}?v={CARD_VERSION}", "type": "module"})
    res["data"]["items"] = items
    write_json(res_path, res)

    # 2. Tableau de bord dans la barre latérale
    index_path = storage / "lovelace_dashboards"
    index = read_json(index_path, {"version": 1, "minor_version": 1, "key": "lovelace_dashboards",
                                   "data": {"items": []}})
    dashboards = [i for i in index["data"]["items"] if i["id"] != DASHBOARD_ID]
    dashboards.append({"id": DASHBOARD_ID, "icon": "mdi:radar", "title": "Radar", "url_path": "radar",
                       "mode": "storage", "require_admin": False, "show_in_sidebar": True})
    index["data"]["items"] = dashboards
    write_json(index_path, index)

    # 3. Contenu : une vue « panneau » (une seule carte, plein écran)
    write_json(storage / f"lovelace.{DASHBOARD_ID}", {
        "version": 1, "minor_version": 1, "key": f"lovelace.{DASHBOARD_ID}",
        "data": {"config": {"views": [VIEW]}},
    })
    print(f"Page « Radar » et ressource {CARD_URL}?v={CARD_VERSION} écrites dans {storage}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
