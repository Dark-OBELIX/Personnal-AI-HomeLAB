#!/usr/bin/env python3
"""Appareils du réseau « La Bourgogne » (Pi OpenWrt), pour Home Assistant.

Lancé toutes les 2 min par homelab-bourgogne.timer, sur l'hôte : lit les baux DHCP et les appareils connectés
au Wi-Fi du Pi par l'accès SSH restreint du serveur (`ssh pi-bourgogne appareils`, commande forcée
services/bourgogne/acces-serveur.sh), puis écrit homeassistant/bourgogne.json, lu par HA
(packages/bourgogne.yaml, command_line). Info Wi-Fi (Bbox) ne voit pas ces appareils : ils sont derrière le Pi.
"""

import json
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path

SORTIE = Path("/opt/stacks/homelab/homeassistant/bourgogne.json")
NOMS = {   # MAC → nom affiché (réservations du Pi, voir README « La Bourgogne »)
    "90:7a:be:8f:f2:d2": "Frigo LG",
    "0c:0f:d8:08:28:bc": "Lave-linge LG",
}


def lire_pi() -> str | None:
    try:
        r = subprocess.run(["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "pi-bourgogne", "appareils"],
                           capture_output=True, text=True, timeout=30)
        return r.stdout if r.returncode == 0 and "## baux" in r.stdout else None
    except Exception:
        return None


def analyser(texte: str) -> list[dict]:
    baux, wifi, partie, mac = {}, {}, None, None
    for ligne in texte.splitlines():
        if ligne.startswith("## "):
            partie = ligne[3:].strip()
            continue
        if partie == "baux":
            champs = ligne.split()
            if len(champs) >= 4:   # expiration MAC IP nom
                baux[champs[1].lower()] = {"ip": champs[2], "nom_dhcp": "" if champs[3] == "*" else champs[3]}
        elif partie == "wifi":
            m = re.match(r"Station ([0-9a-f:]{17})", ligne)
            if m:
                mac = m.group(1).lower()
                wifi[mac] = {"signal": None, "depuis_s": None}
            elif mac and (s := re.search(r"signal:\s*(-?\d+)", ligne)):
                wifi[mac]["signal"] = int(s.group(1))
            elif mac and (c := re.search(r"connected time:\s*(\d+)", ligne)):
                wifi[mac]["depuis_s"] = int(c.group(1))
    appareils = []
    for mac in sorted(set(baux) | set(wifi)):
        b, w = baux.get(mac, {}), wifi.get(mac)
        appareils.append({
            "nom": NOMS.get(mac) or b.get("nom_dhcp") or mac,
            "ip": b.get("ip", ""),
            "mac": mac,
            "connecte": w is not None,
            "signal": w["signal"] if w else None,
            "depuis_min": (w["depuis_s"] // 60) if w and w["depuis_s"] is not None else None,
            "connu": mac in NOMS,
        })
    # connectés d'abord, puis par IP
    appareils.sort(key=lambda a: (not a["connecte"], [int(x) for x in a["ip"].split(".")] if a["ip"] else [999]))
    return appareils


def main() -> None:
    texte = lire_pi()
    etat = {"maj": datetime.now().astimezone().isoformat(timespec="seconds"), "pi_ok": texte is not None,
            "appareils": analyser(texte) if texte else []}
    tmp = SORTIE.with_suffix(".tmp")
    tmp.write_text(json.dumps(etat, ensure_ascii=False), encoding="utf-8")
    os.chmod(tmp, 0o644)
    tmp.replace(SORTIE)


if __name__ == "__main__":
    main()
