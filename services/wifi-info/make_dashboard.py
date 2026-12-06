"""Génère le tableau de bord « Info Wi-Fi » de Home Assistant (stockage .storage).

À lancer sur le serveur, Home Assistant ARRÊTÉ (il réécrit ses fichiers en mémoire) :

    cd /opt/stacks/homelab
    docker compose stop homeassistant
    python3 services/wifi-info/make_dashboard.py homeassistant/.storage
    docker compose start homeassistant

Crée ou remplace le tableau de bord « info-wifi » et l'ajoute à la barre latérale.
Les autres tableaux de bord ne sont pas modifiés.
"""

import json
import sys
from pathlib import Path

DASHBOARD_ID = "info_wifi"

TABLE = """\
{% set l = state_attr('sensor.wifi_liste', 'appareils') or [] %}
{% if not l %}
Aucune donnée : le service `wifi-info` est-il démarré ? (Dockge → stack homelab)
{% else %}
| | Appareil | IP | Connexion | Signal | Débit | Vu depuis |
|:-:|---|---|---|---|---|---|
{%- for a in l %}
| {{ '📶' if a.wifi else '🔌' }}{{ ' 👤' if a.invite else '' }} | **{{ a.nom }}** | {{ a.ip }} | {{ a.lien }} | {% if a.signal is not none %}{{ '🟢' if a.signal > -60 else ('🟡' if a.signal > -70 else '🔴') }} {{ a.signal }} dBm{% else %}—{% endif %} | {{ (a.debit ~ ' Mb/s') if a.debit else '—' }} | {{ a.depuis or '—' }} |
{%- endfor %}

<sub>📶 Wi-Fi · 🔌 câble · 👤 réseau invité · signal 🟢 bon, 🟡 moyen, 🔴 faible · \
mis à jour à {{ as_timestamp(state_attr('sensor.wifi_liste', 'mise_a_jour')) | timestamp_custom('%H:%M:%S') }}</sub>
{% endif %}
"""

VIEW = {
    "title": "Info Wi-Fi",
    "path": "appareils",
    "type": "sections",
    "max_columns": 3,
    "sections": [
        {
            "type": "grid",
            "cards": [
                {"type": "heading", "heading": "Réseau", "icon": "mdi:router-wireless"},
                {"type": "tile", "entity": "sensor.wifi_appareils", "name": "Connectés"},
                {"type": "tile", "entity": "sensor.wifi_appareils_wifi", "name": "Wi-Fi"},
                {"type": "tile", "entity": "sensor.wifi_appareils_filaires", "name": "Câble"},
                {"type": "tile", "entity": "binary_sensor.wifi_bbox", "name": "Bbox"},
                {
                    "type": "history-graph",
                    "title": "Appareils connectés (24 h)",
                    "hours_to_show": 24,
                    "entities": ["sensor.wifi_appareils", "sensor.wifi_appareils_wifi"],
                    "grid_options": {"columns": "full"},
                },
            ],
        },
        {
            "type": "grid",
            "column_span": 2,
            "cards": [
                {"type": "heading", "heading": "Appareils connectés", "icon": "mdi:devices"},
                {"type": "markdown", "content": TABLE, "grid_options": {"columns": "full"}},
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
    items.append({
        "id": DASHBOARD_ID,
        "icon": "mdi:wifi",
        "title": "Info Wi-Fi",
        "url_path": "info-wifi",
        "mode": "storage",
        "require_admin": True,   # admins seulement (liste des appareils du réseau)
        "show_in_sidebar": True,
    })
    index["data"]["items"] = items
    write_json(index_path, index)

    write_json(storage / f"lovelace.{DASHBOARD_ID}", {
        "version": 1,
        "minor_version": 1,
        "key": f"lovelace.{DASHBOARD_ID}",
        "data": {"config": {"views": [VIEW]}},
    })
    print(f"Tableau de bord « Info Wi-Fi » écrit dans {storage}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
