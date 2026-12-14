"""Barre lumineuse du bureau : télécommande Yeelight pilotée par un Arduino Uno (USB) ↔ MQTT ↔ Home Assistant.

L'Uno (firmware/yeelight_remote) simule l'encodeur rotatif de la télécommande : il ne connaît que des
mouvements RELATIFS (« +3 » = 3 crans de luminosité, « t-2 » = 2 crans de température, « p » = clic on/off)
et la barre ne renvoie aucun état. Ce service garde donc un état SUPPOSÉ (allumée, luminosité 0–16,
chaleur 0–16) dans /data/etat.json, et le recale en butée quand on vise 0 ou 16 (ou avec le bouton « Recaler »).

Entités créées (appareil « Barre du bureau », pièce Bureau) :
  light.bureau_barre                 allumer / éteindre, luminosité (17 niveaux), température (17 niveaux)
  réglages de calibration (catégorie « configuration ») : crans par niveau (luminosité, température), marge
  de recalage, durée de phase, sens inversé (luminosité, température), demi-séquence, bouton « Recaler »,
  bouton « Corriger l'état on/off », texte « Commande brute » (envoyée telle quelle à l'Uno, pour les essais).
"""

from __future__ import annotations

import json
import logging
import os
import queue
import signal
import threading
import time
from pathlib import Path

import paho.mqtt.client as mqtt
import serial

log = logging.getLogger("barre-bureau")

NIVEAUX = 16                     # niveaux 0..16 pour la luminosité et la chaleur
K_MIN, K_MAX = 2700, 6500        # plage de température annoncée à HA (barre Yeelight : 2700–6500 K)
ETAT_FICHIER = Path(os.getenv("ETAT", "/data/etat.json"))
BASE = os.getenv("MQTT_BASE_TOPIC", "barre_bureau")
DISC = os.getenv("HA_DISCOVERY_PREFIX", "homeassistant")

# Réglages de calibration : valeur par défaut, min, max, pas, nom affiché, unité
CALIB = {
    "crans_lum":  (1, 1, 10, 1, "Crans par niveau de luminosité", None),
    "crans_temp": (1, 1, 10, 1, "Crans par niveau de température", None),
    "marge":      (4, 0, 32, 1, "Marge de recalage (crans)", None),
    "phase_ms":   (5, 1, 100, 1, "Durée d'une phase", "ms"),
}
OPTIONS = {   # interrupteurs de calibration
    "inverse_lum":  (False, "Luminosité : sens inversé"),
    "inverse_temp": (False, "Température : sens inversé"),
    "demi_seq":     (True, "Demi-séquence par cran"),
}


# ── État supposé ─────────────────────────────────────────────────────────────

def etat_defaut() -> dict:
    # recale_* : la position est connue (après un passage en butée) ; sinon le prochain réglage balaie tout
    e = {"allumee": False, "lum": 8, "temp": 8, "recale_lum": False, "recale_temp": False}
    e.update({k: v[0] for k, v in CALIB.items()})
    e.update({k: v[0] for k, v in OPTIONS.items()})
    return e


def charger() -> dict:
    e = etat_defaut()
    try:
        e.update(json.loads(ETAT_FICHIER.read_text(encoding="utf-8")))
    except (FileNotFoundError, ValueError):
        pass
    return e


def sauver(e: dict) -> None:
    ETAT_FICHIER.parent.mkdir(parents=True, exist_ok=True)
    tmp = ETAT_FICHIER.with_suffix(".tmp")
    tmp.write_text(json.dumps(e, indent=2), encoding="utf-8")
    tmp.replace(ETAT_FICHIER)


# ── Arduino (port série) ─────────────────────────────────────────────────────

class Arduino:
    """Envoie une commande à l'Uno et attend sa réponse (« OK … »). L'Uno redémarre à l'ouverture du port."""

    def __init__(self, port: str) -> None:
        self.port = port
        self.ser: serial.Serial | None = None

    def ouvrir(self) -> None:
        self.fermer()
        self.ser = serial.Serial(self.port, 115200, timeout=0.5)
        time.sleep(2.5)                      # redémarrage de l'Uno
        self.ser.reset_input_buffer()
        log.info("Arduino ouvert sur %s", self.port)

    def fermer(self) -> None:
        if self.ser:
            try:
                self.ser.close()
            except Exception:
                pass
        self.ser = None

    def commande(self, cmd: str, delai: float = 3.0, brute: bool = False) -> str:
        """brute=True (essais) : renvoie tout ce que l'Uno affiche pendant le délai, sans exiger « OK »."""
        if not self.ser:
            self.ouvrir()
        assert self.ser
        self.ser.reset_input_buffer()
        self.ser.write((cmd + "\n").encode())
        fin = time.monotonic() + delai
        lignes = []
        while time.monotonic() < fin:
            ligne = self.ser.readline().decode(errors="replace").strip()
            if not ligne:
                if brute and lignes:
                    break                    # plus rien à lire : réponse complète
                continue
            log.debug("<< %s", ligne)
            lignes.append(ligne)
            if ligne.startswith(("OK", "Phase", "Sens", "Mode", "Commande inconnue")):
                return " | ".join(lignes) if brute else ligne
        if brute and lignes:
            return " | ".join(lignes)
        raise TimeoutError(f"pas de réponse de l'Arduino à « {cmd} »")


# ── Pilotage ─────────────────────────────────────────────────────────────────

class Barre:
    def __init__(self, arduino: Arduino) -> None:
        self.a = arduino
        self.e = charger()

    def _delai(self, crans: int) -> float:
        # un cran ≈ 2 phases + pause de 2 phases (demi-séquence) ; large marge
        return 3.0 + abs(crans) * self.e["phase_ms"] * 8 / 1000

    def _tourner(self, crans: int, temperature: bool) -> None:
        if crans == 0:
            return
        if self.e["inverse_temp" if temperature else "inverse_lum"]:
            crans = -crans
        reste = crans
        while reste:                         # par paquets (commande courte, réponse rapide)
            n = max(-40, min(40, reste))
            self.a.commande(("t" if temperature else "") + f"{n:+d}", self._delai(n))
            reste -= n

    def appliquer_firmware(self) -> None:
        """L'Uno repart avec ses valeurs par défaut (phase 5 ms, sens normal, demi-séquence) à chaque ouverture."""
        self.a.commande(f"d {self.e['phase_ms']}")
        if not self.e["demi_seq"]:
            self.a.commande("m")

    def _aller(self, cle: str, cible: int, temperature: bool) -> None:
        cible = max(0, min(NIVEAUX, cible))
        pas = self.e["crans_temp" if temperature else "crans_lum"]
        marge = self.e["marge"] * pas
        connu = self.e[f"recale_{cle}"]
        actuel = self.e[cle]
        if cible == NIVEAUX:                 # butée haute : on dépasse de la marge
            self._tourner(((NIVEAUX - actuel) if connu else NIVEAUX) * pas + marge, temperature)
        elif cible == 0 or not connu:        # butée basse (ou position inconnue), puis remontée
            self._tourner(-((actuel if connu else NIVEAUX) * pas + marge), temperature)
            self._tourner(cible * pas, temperature)
        else:
            self._tourner((cible - actuel) * pas, temperature)
        self.e[cle] = cible
        self.e[f"recale_{cle}"] = True

    def recaler(self) -> None:
        """Ramène luminosité et température en butée basse puis aux niveaux supposés : l'état redevient sûr."""
        self.e["recale_lum"] = self.e["recale_temp"] = False
        self._aller("lum", self.e["lum"], False)
        self._aller("temp", self.e["temp"], True)
        sauver(self.e)

    def commande_lumiere(self, msg: dict) -> None:
        etat = msg.get("state")
        if etat == "OFF":
            if self.e["allumee"]:
                self.a.commande("p")
                self.e["allumee"] = False
            sauver(self.e)
            return
        if not self.e["allumee"]:
            self.a.commande("p")
            self.e["allumee"] = True
            time.sleep(0.4)                  # laisse la barre s'allumer avant de tourner
        if "brightness" in msg:              # 1–255 → niveau 0–16
            self._aller("lum", round(int(msg["brightness"]) * NIVEAUX / 255), False)
        if "color_temp" in msg and "color_temp_kelvin" not in msg:   # ancien format (mireds)
            msg["color_temp_kelvin"] = round(1_000_000 / int(msg["color_temp"]))
        if "color_temp_kelvin" in msg:       # kelvin → niveau 0 (chaud) .. 16 (froid)
            k = max(K_MIN, min(K_MAX, int(msg["color_temp_kelvin"])))
            self._aller("temp", round((k - K_MIN) * NIVEAUX / (K_MAX - K_MIN)), True)
        sauver(self.e)

    def etat_ha(self) -> dict:
        return {
            "state": "ON" if self.e["allumee"] else "OFF",
            "brightness": max(1, round(self.e["lum"] * 255 / NIVEAUX)),
            "color_mode": "color_temp",
            "color_temp": round(1_000_000 / (K_MIN + self.e["temp"] * (K_MAX - K_MIN) / NIVEAUX)),
            "color_temp_kelvin": round(K_MIN + self.e["temp"] * (K_MAX - K_MIN) / NIVEAUX),
            "niveau_luminosite": self.e["lum"],
            "niveau_chaleur": self.e["temp"],
        }


# ── MQTT ─────────────────────────────────────────────────────────────────────

class Pont:
    def __init__(self, barre: Barre) -> None:
        self.b = barre
        self.travail: queue.Queue = queue.Queue()
        self.c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="barre-bureau")
        self.c.username_pw_set(os.environ["MQTT_USER"], os.environ["MQTT_PASSWORD"])
        self.c.will_set(f"{BASE}/status", "offline", retain=True)
        self.c.on_connect = self._connecte
        self.c.on_message = lambda c, u, m: self.travail.put((m.topic, m.payload.decode(errors="replace")))

    def demarrer(self) -> None:
        self.c.connect_async(os.getenv("MQTT_HOST", "host.docker.internal"), int(os.getenv("MQTT_PORT", "1883")), 60)
        self.c.loop_start()

    def arreter(self) -> None:
        self.c.publish(f"{BASE}/status", "offline", retain=True).wait_for_publish(2)
        self.c.loop_stop()
        self.c.disconnect()

    def _connecte(self, client, userdata, flags, rc, props) -> None:
        if rc.is_failure:
            log.error("MQTT refusé : %s", rc)
            return
        log.info("Connecté à MQTT")
        self._decouverte()
        client.subscribe(f"{BASE}/#")
        self.publier()

    def _decouverte(self) -> None:
        dev = {"identifiers": ["barre_bureau"], "name": "Barre du bureau", "manufacturer": "Yeelight + Arduino",
               "model": "Télécommande Yeelight pilotée en USB", "suggested_area": "Bureau"}
        commun = {"availability_topic": f"{BASE}/status", "device": dev}
        pub = lambda dom, cle, cfg: self.c.publish(f"{DISC}/{dom}/barre_bureau/{cle}/config", json.dumps(cfg), retain=True)
        pub("light", "lumiere", {
            **commun, "name": None, "unique_id": "barre_bureau_lumiere", "default_entity_id": "light.bureau_barre",
            "schema": "json", "command_topic": f"{BASE}/lumiere/set", "state_topic": f"{BASE}/lumiere/state",
            "brightness": True, "supported_color_modes": ["color_temp"], "color_temp_kelvin": True,
            "min_kelvin": K_MIN, "max_kelvin": K_MAX, "icon": "mdi:led-strip-variant",
            "json_attributes_topic": f"{BASE}/lumiere/state",
        })
        for cle, (_, mn, mx, pas, nom, unite) in CALIB.items():
            pub("number", cle, {**commun, "name": nom, "unique_id": f"barre_bureau_{cle}",
                                "command_topic": f"{BASE}/reglage/{cle}/set", "state_topic": f"{BASE}/reglage/{cle}",
                                "min": mn, "max": mx, "step": pas, "mode": "box", "entity_category": "config",
                                **({"unit_of_measurement": unite} if unite else {})})
        for cle, (_, nom) in OPTIONS.items():
            pub("switch", cle, {**commun, "name": nom, "unique_id": f"barre_bureau_{cle}",
                                "command_topic": f"{BASE}/reglage/{cle}/set", "state_topic": f"{BASE}/reglage/{cle}",
                                "payload_on": "ON", "payload_off": "OFF", "entity_category": "config"})
        for cle, nom, icone in (("recaler", "Recaler (butée puis niveaux)", "mdi:target"),
                                ("corriger", "Corriger l'état on/off (sans cliquer)", "mdi:swap-horizontal")):
            pub("button", cle, {**commun, "name": nom, "unique_id": f"barre_bureau_{cle}", "icon": icone,
                                "command_topic": f"{BASE}/{cle}", "entity_category": "config"})
        pub("text", "brute", {**commun, "name": "Commande brute (essais)", "unique_id": "barre_bureau_brute",
                              "command_topic": f"{BASE}/brute/set", "state_topic": f"{BASE}/brute/reponse",
                              "entity_category": "config", "icon": "mdi:console"})

    def publier(self) -> None:
        e = self.b.e
        self.c.publish(f"{BASE}/lumiere/state", json.dumps(self.b.etat_ha()), retain=True)
        for cle in CALIB:
            self.c.publish(f"{BASE}/reglage/{cle}", str(e[cle]), retain=True)
        for cle in OPTIONS:
            self.c.publish(f"{BASE}/reglage/{cle}", "ON" if e[cle] else "OFF", retain=True)

    def traiter(self, sujet: str, texte: str) -> None:
        b, e = self.b, self.b.e
        if sujet == f"{BASE}/lumiere/set":
            b.commande_lumiere(json.loads(texte))
        elif sujet.startswith(f"{BASE}/reglage/") and sujet.endswith("/set"):
            cle = sujet.split("/")[-2]
            if cle in CALIB:
                _, mn, mx, _, _, _ = CALIB[cle]
                e[cle] = max(mn, min(mx, int(float(texte))))
                if cle == "phase_ms":
                    b.a.commande(f"d {e[cle]}")
            elif cle in OPTIONS:
                avant, e[cle] = e[cle], texte == "ON"
                if cle == "demi_seq" and avant != e[cle]:
                    b.a.commande("m")
            sauver(e)
        elif sujet == f"{BASE}/recaler":
            b.recaler()
        elif sujet == f"{BASE}/corriger":
            e["allumee"] = not e["allumee"]
            sauver(e)
        elif sujet == f"{BASE}/brute/set":
            rep = b.a.commande(texte.strip()[:20], b._delai(60), brute=True)
            self.c.publish(f"{BASE}/brute/reponse", rep[:255], retain=False)
        else:
            return                           # nos propres publications d'état
        self.publier()

    def boucle(self, stop: threading.Event) -> None:
        en_ligne = False
        while not stop.is_set():
            try:
                if not en_ligne:
                    self.b.a.ouvrir()
                    self.b.appliquer_firmware()
                    self.c.publish(f"{BASE}/status", "online", retain=True)
                    en_ligne = True
                try:
                    sujet, texte = self.travail.get(timeout=1)
                except queue.Empty:
                    continue
                self.traiter(sujet, texte)
            except (serial.SerialException, TimeoutError, OSError) as exc:
                log.warning("Arduino indisponible : %s (nouvel essai dans 10 s)", exc)
                self.c.publish(f"{BASE}/status", "offline", retain=True)
                self.b.a.fermer()
                en_ligne = False
                stop.wait(10)
            except Exception:
                log.exception("Commande ignorée")


def main() -> None:
    logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    pont = Pont(Barre(Arduino(os.getenv("SERIAL_PORT", "/dev/ttyACM0"))))
    pont.demarrer()
    try:
        pont.boucle(stop)
    finally:
        pont.arreter()
        pont.b.a.fermer()


if __name__ == "__main__":
    main()
