"""Regroupe les pages du homelab en deux entrées de la barre latérale, avec des onglets :

    🧰 Outils  (/outils, tous les utilisateurs)  : Météo, Radar, Pépito, Yuca
    🖥️ Bureau  (/bureau, administrateurs)        : Imprimante 3D, Info Wi-Fi

Chaque onglet reprend la vue définie dans le make_dashboard.py de son service (VIEW, et la ressource
de sa carte : CARD_URL / CARD_VERSION). Les anciennes pages séparées sont retirées de la barre latérale.
Routines et Maison restent des pages à part.

À lancer sur le serveur, Home Assistant ARRÊTÉ (il réécrit ses fichiers en mémoire) :

    cd /opt/stacks/homelab
    docker compose stop homeassistant
    python3 services/navigation/make_navigation.py homeassistant/.storage
    docker compose start homeassistant

Après une modification d'une carte : incrémenter CARD_VERSION dans le make_dashboard.py du service,
puis relancer CE script (les make_dashboard.py de ces pages ne s'utilisent plus seuls).
"""

import copy
import importlib.util
import json
import sys
import uuid
from pathlib import Path

SERVICES = Path(__file__).resolve().parent.parent

# (id, titre, icône, admins seulement, onglets : (dossier du service, chemin de l'onglet))
GROUPES = [
    ("outils", "Outils", "mdi:toolbox", False,
     [("meteo", "meteo"), ("radar", "radar"), ("pepito", "pepito"), ("yuca", "yuca")]),
    ("bureau", "Bureau", "mdi:desk", True,
     [("imprimante", "imprimante"), ("wifi-info", "wifi")]),
]
ANCIENNES_PAGES = {"meteo", "radar", "pepito", "yuca", "imprimante_3d", "info_wifi"}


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


def main(storage: Path) -> None:
    res_path = storage / "lovelace_resources"
    res = read_json(res_path, {"version": 1, "minor_version": 1, "key": "lovelace_resources",
                               "data": {"items": []}})
    index_path = storage / "lovelace_dashboards"
    index = read_json(index_path, {"version": 1, "minor_version": 1, "key": "lovelace_dashboards",
                                   "data": {"items": []}})
    dashboards = [d for d in index["data"]["items"]
                  if d["id"] not in ANCIENNES_PAGES and d["id"] not in {g[0] for g in GROUPES}]

    for gid, titre, icone, admin, onglets in GROUPES:
        vues = []
        for service, chemin in onglets:
            mod = charger(service)
            vue = copy.deepcopy(mod.VIEW)
            vue["path"] = chemin
            vues.append(vue)
            card_url = getattr(mod, "CARD_URL", None)
            if card_url:   # ressource de la carte, avec son numéro de version (vide le cache des navigateurs)
                items = [i for i in res["data"]["items"] if not i["url"].startswith(card_url)]
                items.append({"id": uuid.uuid4().hex, "url": f"{card_url}?v={mod.CARD_VERSION}", "type": "module"})
                res["data"]["items"] = items
        dashboards.append({"id": gid, "icon": icone, "title": titre, "url_path": gid, "mode": "storage",
                           "require_admin": admin, "show_in_sidebar": True})
        write_json(storage / f"lovelace.{gid}", {
            "version": 1, "minor_version": 1, "key": f"lovelace.{gid}",
            "data": {"config": {"views": vues}},
        })
        print(f"Page « {titre} » (/{gid}{', admins' if admin else ''}) : "
              + ", ".join(v.get("title", v["path"]) for v in vues))

    index["data"]["items"] = dashboards
    write_json(index_path, index)
    write_json(res_path, res)
    for ancienne in ANCIENNES_PAGES:
        f = storage / f"lovelace.{ancienne}"
        if f.exists():
            f.unlink()
    print("Anciennes pages retirées : " + ", ".join(sorted(ANCIENNES_PAGES)))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
