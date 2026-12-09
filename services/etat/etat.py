#!/usr/bin/env python3
"""État des services du homelab, pour Home Assistant (capteur « Services » de la Vue d'ensemble).

Lancé chaque minute par homelab-etat.timer, sur l'hôte (HA, dans son conteneur, ne voit pas Docker) :
écrit homeassistant/etat_services.json, lu par HA (packages/services.yaml, command_line).

Vérifie :
  - chaque conteneur du stack homelab (hors profils comme « a-venir ») et les autres conteneurs présents
    (Dockge, Yuca…) : en marche, et pas « unhealthy » ;
  - le pare-feu, Tailscale, le disque dur de sauvegarde, et la dernière sauvegarde de 2 h (réussie, < 36 h).
"""

import json
import os
import subprocess
import time
from datetime import datetime
from pathlib import Path

STACK = Path("/opt/stacks/homelab")
SORTIE = STACK / "homeassistant" / "etat_services.json"
NOMS = {   # conteneur → nom affiché
    "homeassistant": "Home Assistant", "mosquitto": "MQTT (Mosquitto)", "adguardhome": "AdGuard Home",
    "wifi-info": "Info Wi-Fi", "radar": "Radar", "webcam": "Webcam imprimante", "pepito": "Pépito",
    "meteo": "Météo", "routines": "Routines", "zwave-js-ui": "Z-Wave", "dockge": "Dockge",
    "yuca-api": "Yuca (API)",
}


def run(*cmd: str) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=30, cwd=STACK).stdout
    except Exception:
        return ""


def conteneurs() -> list[dict]:
    attendus = set()
    try:   # services du stack (ceux sous un profil, non déployés, sont exclus)
        cfg = json.loads(run("docker", "compose", "config", "--format", "json") or "{}")
        for nom, svc in cfg.get("services", {}).items():
            if not svc.get("profiles"):
                attendus.add(svc.get("container_name") or nom)
    except json.JSONDecodeError:
        pass
    presents = {}
    for ligne in run("docker", "ps", "-a", "--format", "{{json .}}").splitlines():
        c = json.loads(ligne)
        presents[c["Names"]] = c
    res = []
    for nom in sorted(attendus | set(presents), key=lambda n: NOMS.get(n, n).lower()):
        c = presents.get(nom)
        if c is None:
            ok, detail = False, "absent"
        elif c["State"] != "running":
            ok, detail = False, "arrêté"
        elif "unhealthy" in c["Status"]:
            ok, detail = False, "en marche, mais en mauvaise santé"
        else:
            ok, detail = True, "en marche"
        res.append({"nom": NOMS.get(nom, nom), "type": "conteneur", "ok": ok, "detail": detail})
    return res


def unite(nom: str, affiche: str) -> dict:
    actif = run("systemctl", "is-active", nom).strip()
    ok = actif == "active"
    return {"nom": affiche, "type": "système", "ok": ok, "detail": "actif" if ok else actif or "inconnu"}


def sauvegarde() -> dict:
    p = dict(l.split("=", 1) for l in run("systemctl", "show", "homelab-sauvegarde.service",
                                            "-p", "Result", "-p", "ExecMainExitTimestamp",
                                            "--timestamp=unix").splitlines() if "=" in l)
    fin = p.get("ExecMainExitTimestamp", "").lstrip("@")
    if not fin.isdigit():   # redémarrage juste après la sauvegarde : résultat lu dans le journal
        for ligne in reversed(run("journalctl", "-u", "homelab-sauvegarde.service", "--since", "-2d",
                                  "-o", "json", "--no-pager").splitlines()):
            e = json.loads(ligne)
            msg = e.get("MESSAGE", "")
            if isinstance(msg, str) and (msg.startswith("Finished ") or msg.startswith("Failed ")
                                         or "Failed with result" in msg):
                fin = str(int(e["__REALTIME_TIMESTAMP"]) // 1_000_000)
                p["Result"] = "success" if msg.startswith("Finished ") else "failed"
                break
    if not fin.isdigit():
        return {"nom": "Sauvegarde de 2 h", "type": "système", "ok": False, "detail": "jamais lancée depuis le démarrage"}
    age_h = (time.time() - int(fin)) / 3600
    quand = datetime.fromtimestamp(int(fin)).strftime("%d/%m à %H:%M")
    if p.get("Result") != "success":
        return {"nom": "Sauvegarde de 2 h", "type": "système", "ok": False, "detail": f"échec le {quand}"}
    if age_h > 36:
        return {"nom": "Sauvegarde de 2 h", "type": "système", "ok": False, "detail": f"en retard (dernière le {quand})"}
    return {"nom": "Sauvegarde de 2 h", "type": "système", "ok": True, "detail": f"réussie le {quand}"}


def main() -> None:
    hdd = os.path.ismount("/mnt/hdd")
    services = conteneurs() + [
        unite("homelab-pare-feu.service", "Pare-feu"),
        unite("tailscaled.service", "Tailscale"),
        {"nom": "Disque de sauvegarde", "type": "système", "ok": hdd, "detail": "monté" if hdd else "non monté"},
        sauvegarde(),
    ]
    etat = {"maj": datetime.now().astimezone().isoformat(timespec="seconds"),
            "services": services, "en_panne": [s["nom"] for s in services if not s["ok"]]}
    tmp = SORTIE.with_suffix(".tmp")
    tmp.write_text(json.dumps(etat, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(SORTIE)


if __name__ == "__main__":
    main()
