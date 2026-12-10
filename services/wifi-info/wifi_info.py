"""Info Wi-Fi : lit la liste des appareils connectés à la Bbox et la publie
dans Home Assistant par MQTT, avec la découverte automatique.

Entités créées (appareil « Info Wi-Fi ») :
  sensor.wifi_appareils            nombre d'appareils connectés
  sensor.wifi_appareils_wifi       nombre d'appareils en Wi-Fi
  sensor.wifi_appareils_filaires   nombre d'appareils en câble
  sensor.wifi_liste                même nombre, avec la liste détaillée en attribut « appareils »
  binary_sensor.wifi_bbox          la Bbox répond-elle ?

Chaque appareil indique aussi s'il a une IP fixe (réservation DHCP de la box, « ip_fixe »).
Lecture seule : le service ne modifie jamais un réglage de la box.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import threading
from dataclasses import asdict, dataclass
from datetime import datetime, timezone

import httpx
import paho.mqtt.client as mqtt

log = logging.getLogger("wifi-info")


# ── Configuration ──────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Settings:
    bbox_url: str
    bbox_password: str
    mqtt_host: str
    mqtt_port: int
    mqtt_user: str
    mqtt_password: str
    discovery_prefix: str
    base_topic: str
    interval_s: int
    login_backoff_s: int


def load_settings() -> Settings:
    return Settings(
        bbox_url=os.getenv("BBOX_URL", "https://mabbox.bytel.fr").rstrip("/"),
        bbox_password=os.getenv("BBOX_PASSWORD", ""),
        mqtt_host=os.getenv("MQTT_HOST", "host.docker.internal"),
        mqtt_port=int(os.getenv("MQTT_PORT", "1883")),
        mqtt_user=os.environ["MQTT_USER"],
        mqtt_password=os.environ["MQTT_PASSWORD"],
        discovery_prefix=os.getenv("HA_DISCOVERY_PREFIX", "homeassistant"),
        base_topic=os.getenv("MQTT_BASE_TOPIC", "wifi_info"),
        interval_s=int(os.getenv("POLL_INTERVAL", "60")),
        # Après un échec de connexion à la box, on attend avant de réessayer :
        # la Bbox bloque temporairement les connexions après plusieurs mots de passe refusés.
        login_backoff_s=int(os.getenv("LOGIN_BACKOFF", "900")),
    )


# ── Bbox ───────────────────────────────────────────────────────────────────

class BboxError(Exception):
    """La box est injoignable ou a renvoyé une réponse inattendue."""


class BboxAuthError(BboxError):
    """Mot de passe absent ou refusé."""


@dataclass
class Device:
    nom: str
    ip: str
    mac: str
    lien: str          # « Wi-Fi 2,4 GHz », « Wi-Fi 5 GHz », « Câble »…
    wifi: bool
    signal: int | None   # dBm, Wi-Fi seulement
    debit: int | None    # débit de la liaison Wi-Fi en Mb/s
    invite: bool         # connecté au réseau Wi-Fi invité
    depuis: str          # première connexion vue par la box (AAAA-MM-JJ)
    ip_fixe: bool = False   # adresse réservée dans la Bbox (bail DHCP statique activé)


class BboxClient:
    """Client minimal de l'API locale de la Bbox (lecture seule)."""

    def __init__(self, url: str, password: str) -> None:
        self._password = password
        self._http = httpx.Client(base_url=f"{url}/api/v1", timeout=10)

    def close(self) -> None:
        self._http.close()

    def login(self) -> None:
        if not self._password:
            raise BboxAuthError("BBOX_PASSWORD est vide")
        r = self._http.post("/login", data={"password": self._password, "remember": 1})
        if r.status_code in (401, 403):
            raise BboxAuthError(f"mot de passe refusé (HTTP {r.status_code})")
        if r.status_code >= 400:
            raise BboxError(f"connexion refusée (HTTP {r.status_code})")
        log.info("Connecté à la Bbox")

    def hosts(self) -> list[dict]:
        r = self._http.get("/hosts")
        if r.status_code == 401:
            self.login()
            r = self._http.get("/hosts")
        if r.status_code >= 400:
            raise BboxError(f"/hosts : HTTP {r.status_code}")
        try:
            return r.json()[0]["hosts"]["list"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise BboxError(f"réponse /hosts inattendue : {exc}") from exc


    def reservations(self) -> set[str]:
        """Adresses MAC (minuscules) qui ont une IP fixe : réservations DHCP activées de la box."""
        r = self._http.get("/dhcp/clients")
        if r.status_code >= 400:
            raise BboxError(f"/dhcp/clients : HTTP {r.status_code}")
        try:
            clients = r.json()[0]["dhcp"]["clients"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise BboxError(f"réponse /dhcp/clients inattendue : {exc}") from exc
        return {str(c.get("macaddress") or "").lower() for c in clients if str(c.get("enable")) == "1"}


def _to_int(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def parse_host(h: dict) -> Device:
    """Transforme une entrée brute de /hosts en Device (champs absents tolérés)."""
    wireless = h.get("wireless") or {}
    link = str(h.get("link") or "")
    is_wifi = "wifi" in link.lower().replace("-", "")
    band = str(wireless.get("band") or "")
    if is_wifi:
        if "5" in band or "5" in link:
            lien = "Wi-Fi 5 GHz"
        elif "2" in band or "2.4" in link:
            lien = "Wi-Fi 2,4 GHz"
        else:
            lien = "Wi-Fi"
    else:
        lien = "Câble" if "ethernet" in link.lower() else (link or "Inconnu")
    signal_dbm = _to_int(wireless.get("rssi0")) if is_wifi else None
    if signal_dbm is not None and signal_dbm >= 0:
        signal_dbm = None  # 0 ou valeur positive : pas de mesure
    mac = str(h.get("macaddress") or "")
    nom = str(h.get("userfriendlyname") or h.get("hostname") or mac or "Inconnu")
    rate = _to_int(wireless.get("rate")) if is_wifi else None
    return Device(
        nom=nom,
        ip=str(h.get("ipaddress") or ""),
        mac=mac,
        lien=lien,
        wifi=is_wifi,
        signal=signal_dbm,
        debit=rate if rate else None,
        invite=str(h.get("guest")) == "1",
        depuis=str(h.get("firstseen") or "")[:10],
    )


def is_connected(h: dict) -> bool:
    """Actif ET réellement relié : la box garde « active » pendant le bail DHCP
    d'un appareil parti, avec le lien « Offline »."""
    return str(h.get("active")) == "1" and str(h.get("link") or "").lower() != "offline"


def connected_devices(raw: list[dict]) -> list[Device]:
    devices = [parse_host(h) for h in raw if is_connected(h)]
    return sorted(devices, key=lambda d: d.nom.lower())


# ── MQTT / Home Assistant ──────────────────────────────────────────────────

class Publisher:
    def __init__(self, s: Settings) -> None:
        self._s = s
        self.status_topic = f"{s.base_topic}/status"
        self.state_topic = f"{s.base_topic}/state"
        self.attr_topic = f"{s.base_topic}/appareils"
        self.bbox_topic = f"{s.base_topic}/bbox"
        self._client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="wifi-info")
        self._client.username_pw_set(s.mqtt_user, s.mqtt_password)
        self._client.will_set(self.status_topic, "offline", retain=True)
        self._client.on_connect = self._on_connect

    def start(self) -> None:
        self._client.connect_async(self._s.mqtt_host, self._s.mqtt_port, keepalive=60)
        self._client.loop_start()

    def stop(self) -> None:
        self._client.publish(self.status_topic, "offline", retain=True).wait_for_publish(2)
        self._client.loop_stop()
        self._client.disconnect()

    def _on_connect(self, client, userdata, flags, reason_code, properties) -> None:
        if reason_code.is_failure:
            log.error("MQTT refusé : %s", reason_code)
            return
        log.info("Connecté à MQTT")
        self._publish_discovery()
        client.publish(self.status_topic, "online", retain=True)

    def _publish_discovery(self) -> None:
        p = self._s.discovery_prefix
        device = {
            "identifiers": ["wifi_info"],
            "name": "Info Wi-Fi",
            "manufacturer": "Homelab",
            "model": "Bbox → MQTT",
        }
        common = {"availability_topic": self.status_topic, "device": device}
        # Compteurs : historique conservé (graphiques).
        # Liste : la seule entité qui porte le détail en attributs ; elle change à chaque
        # relevé (signal), donc elle est exclue de l'historique (recorder, configuration.yaml).
        sensors = {
            "appareils": ("Appareils connectés", "{{ value_json.total }}", "mdi:devices", False),
            "appareils_wifi": ("Appareils en Wi-Fi", "{{ value_json.wifi }}", "mdi:wifi", False),
            "appareils_filaires": ("Appareils en câble", "{{ value_json.filaires }}", "mdi:ethernet", False),
            "liste": ("Liste des appareils", "{{ value_json.total }}", "mdi:format-list-bulleted", True),
        }
        for key, (name, template, icon, with_list) in sensors.items():
            config = {
                **common,
                "name": name,
                "unique_id": f"wifi_info_{key}",
                "default_entity_id": f"sensor.wifi_{key}",
                "state_topic": self.state_topic,
                "value_template": template,
                "icon": icon,
                "unit_of_measurement": "appareils",
            }
            if with_list:
                config["json_attributes_topic"] = self.attr_topic
            else:
                config["state_class"] = "measurement"
            self._client.publish(f"{p}/sensor/wifi_info/{key}/config", json.dumps(config), retain=True)

        bbox = {
            **common,
            "name": "Bbox",
            "unique_id": "wifi_info_bbox",
            "default_entity_id": "binary_sensor.wifi_bbox",
            "state_topic": self.bbox_topic,
            "value_template": "{{ value_json.etat }}",
            "json_attributes_topic": self.bbox_topic,
            "device_class": "connectivity",
            "payload_on": "ON",
            "payload_off": "OFF",
        }
        self._client.publish(f"{p}/binary_sensor/wifi_info/bbox/config", json.dumps(bbox), retain=True)

    def publish_devices(self, devices: list[Device]) -> None:
        wifi = sum(d.wifi for d in devices)
        state = {"total": len(devices), "wifi": wifi, "filaires": len(devices) - wifi}
        attrs = {
            "appareils": [asdict(d) for d in devices],
            "mise_a_jour": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        self._client.publish(self.state_topic, json.dumps(state), retain=True)
        self._client.publish(self.attr_topic, json.dumps(attrs, ensure_ascii=False), retain=True)

    def publish_bbox(self, ok: bool, message: str) -> None:
        payload = {"etat": "ON" if ok else "OFF", "message": message}
        self._client.publish(self.bbox_topic, json.dumps(payload, ensure_ascii=False), retain=True)


# ── Boucle principale ──────────────────────────────────────────────────────

def run() -> None:
    s = load_settings()
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())

    publisher = Publisher(s)
    publisher.start()
    bbox = BboxClient(s.bbox_url, s.bbox_password)
    logged_in = False

    try:
        while not stop.is_set():
            wait = s.interval_s
            try:
                if not logged_in:
                    bbox.login()
                    logged_in = True
                devices = connected_devices(bbox.hosts())
                try:   # IP fixe ou pas : une erreur ici ne bloque pas la liste
                    fixes = bbox.reservations()
                    for d in devices:
                        d.ip_fixe = d.mac.lower() in fixes
                except (BboxError, httpx.HTTPError) as exc:
                    log.warning("Réservations DHCP illisibles : %s", exc)
                publisher.publish_devices(devices)
                publisher.publish_bbox(True, f"{len(devices)} appareils")
                log.info("%d appareils connectés (%d en Wi-Fi)", len(devices), sum(d.wifi for d in devices))
            except BboxAuthError as exc:
                logged_in = False
                wait = s.login_backoff_s
                publisher.publish_bbox(False, f"Authentification : {exc}")
                log.error("Bbox : %s. Nouvel essai dans %d s.", exc, wait)
            except (BboxError, httpx.HTTPError) as exc:
                logged_in = False
                publisher.publish_bbox(False, f"Box injoignable : {exc}")
                log.warning("Bbox injoignable : %s", exc)
            stop.wait(wait)
    finally:
        bbox.close()
        publisher.stop()
        log.info("Arrêt")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # pas une ligne par requête
    run()
