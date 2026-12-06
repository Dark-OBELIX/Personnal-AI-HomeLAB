"""Range la prise Z-Wave Fibaro (qui alimente l'imprimante 3D) dans Home Assistant :
identifiants d'entités lisibles, noms en français, appareil « Prise imprimante 3D » dans la pièce Bureau.

À lancer sur le serveur, Home Assistant ARRÊTÉ (il réécrit ses fichiers en mémoire), avant
make_dashboard.py qui utilise ces identifiants :

    cd /opt/stacks/homelab
    docker compose stop homeassistant
    python3 services/imprimante/prise_registre.py homeassistant/.storage
    python3 services/imprimante/make_dashboard.py homeassistant/.storage
    docker compose start homeassistant

Sans effet si c'est déjà fait.
"""

import json
import sys
from pathlib import Path

ANCIEN = "metered_wall_plug_switch"          # nom donné par Z-Wave JS au modèle FGWPE/F-101
RENOMMAGES = {                                # ancien identifiant → (nouvel identifiant, nom, masqué)
    f"switch.{ANCIEN}": ("switch.imprimante_prise", "Imprimante 3D (prise)", False),
    # « Power » (capteur) est envoyé dès que la puissance varie ; « Electric Consumption [W] » (compteur)
    # seulement toutes les heures (paramètre 47) : c'est le capteur qu'on affiche.
    f"sensor.{ANCIEN}_power": ("sensor.imprimante_puissance", "Imprimante 3D : consommation", False),
    f"sensor.{ANCIEN}_electric_consumption_w": ("sensor.imprimante_puissance_compteur", "Imprimante 3D : puissance (compteur horaire)", True),
    f"sensor.{ANCIEN}_electric_consumption_kwh": ("sensor.imprimante_energie", "Imprimante 3D : énergie", False),
}
NOM_APPAREIL = "Prise imprimante 3D"
PIECE = "Bureau"


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def save(path: Path, data: dict) -> None:
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def main(storage: Path) -> None:
    ent_path, dev_path, area_path = (storage / "core.entity_registry", storage / "core.device_registry",
                                     storage / "core.area_registry")
    ents, devs, areas = load(ent_path), load(dev_path), load(area_path)
    existing = {e["entity_id"] for e in ents["data"]["entities"]}
    device_id = None
    for e in ents["data"]["entities"]:
        new = RENOMMAGES.get(e["entity_id"])
        if not new:
            if e["entity_id"] in {n for n, _, _ in RENOMMAGES.values()}:
                device_id = device_id or e.get("device_id")
            continue
        new_id, name, hidden = new
        if new_id in existing:
            sys.exit(f"{new_id} existe déjà : rien modifié")
        print(f"{e['entity_id']} → {new_id}")
        e["entity_id"], e["name"] = new_id, name
        e["hidden_by"] = "user" if hidden else None
        device_id = device_id or e.get("device_id")
    if not device_id:
        sys.exit("prise Fibaro introuvable dans le registre (déjà renommée ? incluse ?)")
    area = next((a for a in areas["data"]["areas"] if a["name"] == PIECE), None)
    for d in devs["data"]["devices"]:
        if d["id"] == device_id:
            d["name_by_user"] = NOM_APPAREIL
            if area:
                d["area_id"] = area["id"]
            print(f"appareil → « {NOM_APPAREIL} »" + (f", pièce {PIECE}" if area else ""))
    save(ent_path, ents)
    save(dev_path, devs)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
