"""Essai à la main de l'Uno (télécommande Yeelight) : tape une commande (p, +3, -3, t+3, h…), Entrée.

Le service barre-bureau doit être arrêté (il occupe le port). Sur le serveur, avec l'image du service :
  docker stop barre-bureau
  docker run --rm -it --device /dev/serial/by-id/usb-Arduino…:/dev/arduino \
    -v /opt/stacks/homelab/firmware/yeelight_remote:/essai:ro barre-bureau:local python /essai/essai.py
  docker start barre-bureau
"""

import sys
import time

import serial

port = sys.argv[1] if len(sys.argv) > 1 else "/dev/arduino"
s = serial.Serial(port, 115200, timeout=0.3)
time.sleep(2.5)                                  # l'Uno redémarre à l'ouverture du port
print(s.read(2000).decode(errors="replace"))
print("Exemples : p (clic)   +5 / -5 (luminosité, 5 crans)   t+3 / t-3 (température)   w (réveil)")
print("           d 20 (phase 20 ms)   m (mode)   inv (sens)   h (aide)   Ctrl+C pour quitter")
print("Remplacer N par un nombre : « +N » seul vaut 0 cran.")
try:
    while True:
        cmd = input("> ").strip()
        if not cmd:
            continue
        if not cmd.isascii():
            print("   caractère non reconnu (accent, °…) : retape la commande")
            continue
        if "N" in cmd.upper().replace("INV", ""):
            print("   remplace N par un nombre, ex. +5 ou t-3")
            continue
        s.write((cmd + "\n").encode())
        fin = time.monotonic() + 5
        while time.monotonic() < fin:
            ligne = s.readline().decode(errors="replace").strip()
            if ligne:
                print("  ", ligne)
                if ligne.startswith(("OK", "Phase", "Sens", "Mode", "Commande inconnue")):
                    break
except (KeyboardInterrupt, EOFError):
    print()
