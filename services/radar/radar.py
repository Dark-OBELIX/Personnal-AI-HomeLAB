"""Radar : avions dans un rayon autour de la maison, publiés dans Home Assistant par MQTT.

Source : API publique et gratuite adsb.fi (opendata, réseau communautaire ADS-B, usage non commercial,
environ 1 requête/s ; adsb.lol, utilisé avant, plafonne à 500 requêtes par jour), interrogée toutes les 10 s, jusqu'à RADAR_MAX_KM (100 km) : la carte choisit ensuite le rayon affiché.
Routes (départ → arrivée) : base publique adsbdb.com, par indicatif de vol, mises en cache.

API HTTP (port RADAR_HTTP_PORT, 8095) pour la carte « Radar » centrée sur l'appareil qui l'affiche :
  GET /api/avions?lat=48.85&lon=2.35   → même format que l'attribut de sensor.radar_liste,
                                           autour de cette position (jusqu'à RADAR_MAX_KM).
Le navigateur ne peut pas appeler l'API ADS-B lui-même (pas d'en-tête CORS) : le service fait le relais.
Les positions reçues ne sont ni journalisées ni conservées. Position du centre : RADAR_LATITUDE / RADAR_LONGITUDE (.env du
serveur, copiées de la position « Maison » de Home Assistant ; jamais dans Git).

Entités (appareil « Radar ») :
  sensor.radar_avions     nombre d'avions dans le rayon par défaut, 20 km (historique conservé)
  sensor.radar_liste      même nombre, avec le détail jusqu'à 100 km en attribut « avions » (hors historique)
  binary_sensor.radar_api l'API répond-elle ?
"""

from __future__ import annotations

import json
import logging
import math
import re
import os
import signal
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from collections import deque
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone

import httpx
import paho.mqtt.client as mqtt

log = logging.getLogger("radar")

FT_TO_M = 0.3048
KT_TO_KMH = 1.852
NM_TO_KM = 1.852
EARTH_RADIUS_KM = 6371.0


@dataclass(frozen=True)
class Settings:
    latitude: float
    longitude: float
    radius_km: float      # rayon par défaut (compteur, carte)
    max_km: float         # rayon maximal publié (curseur de la carte)
    route_api_url: str
    interval_s: int
    api_url: str
    mqtt_host: str
    mqtt_port: int
    mqtt_user: str
    mqtt_password: str
    discovery_prefix: str
    base_topic: str
    http_port: int
    cors_origins: tuple[str, ...]


def load_settings() -> Settings:
    return Settings(
        latitude=float(os.environ["RADAR_LATITUDE"]),
        longitude=float(os.environ["RADAR_LONGITUDE"]),
        radius_km=float(os.getenv("RADAR_RADIUS_KM", "20")),
        max_km=float(os.getenv("RADAR_MAX_KM", "100")),
        route_api_url=os.getenv("ROUTE_API_URL", "https://api.adsbdb.com/v0/callsign").rstrip("/"),
        interval_s=int(os.getenv("POLL_INTERVAL", "10")),
        # Modèle d'URL : {lat}, {lon} et {nm} (rayon en milles nautiques) sont remplacés
        api_url=os.getenv("ADSB_API_URL", "https://opendata.adsb.fi/api/v2/lat/{lat}/lon/{lon}/dist/{nm}"),
        mqtt_host=os.getenv("MQTT_HOST", "host.docker.internal"),
        mqtt_port=int(os.getenv("MQTT_PORT", "1883")),
        mqtt_user=os.environ["MQTT_USER"],
        mqtt_password=os.environ["MQTT_PASSWORD"],
        discovery_prefix=os.getenv("HA_DISCOVERY_PREFIX", "homeassistant"),
        base_topic=os.getenv("MQTT_BASE_TOPIC", "radar"),
        http_port=int(os.getenv("RADAR_HTTP_PORT", "8095")),
        cors_origins=tuple(o.strip() for o in os.getenv("RADAR_CORS_ORIGINS", "").split(",") if o.strip()),
    )


# ── Géométrie ──────────────────────────────────────────────────────────────

def distance_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Relèvement depuis le point 1 vers le point 2, en degrés depuis le nord."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    x = math.sin(dl) * math.cos(p2)
    y = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(x, y)) + 360) % 360


# ── Données ADS-B ──────────────────────────────────────────────────────────

@dataclass
class Aircraft:
    id: str               # adresse OACI (hex)
    indicatif: str        # indicatif de vol, sinon immatriculation, sinon hex
    immat: str
    type: str             # code OACI du modèle (A20N, B738…)
    modele: str           # modèle lisible (« Airbus A320neo »), sinon le code OACI
    modele_court: str     # sans le constructeur (« A320neo »), pour l'étiquette de la carte
    lat: float
    lon: float
    altitude_m: int | None
    au_sol: bool
    vitesse_kmh: int | None
    cap: float | None     # route suivie, degrés depuis le nord
    vario_m_min: int | None
    distance_km: float
    relevement: float     # direction de l'avion vue depuis la maison
    squawk: str
    vu_il_y_a_s: float
    depart: str = ""          # « Paris (CDG) », vide si inconnu
    depart_aeroport: str = ""
    arrivee: str = ""
    arrivee_aeroport: str = ""
    trace: list[list[float]] = field(default_factory=list)  # positions récentes [lat, lon], la plus ancienne d'abord


def _num(value) -> float | None:
    return float(value) if isinstance(value, (int, float)) else None


def modele_lisible(desc: str, code: str) -> tuple[str, str]:
    """« AIRBUS A-320neo » → (« Airbus A320neo », « A320neo ») ; sans description : le code OACI."""
    mots = []
    for m in desc.split():
        if m.isalpha() and m.isupper() and len(m) > 3:
            m = m.capitalize()                        # AIRBUS → Airbus, BOEING → Boeing
        mots.append(re.sub(r"^([A-Z])-(\d)", r"\1\2", m))   # A-320neo → A320neo
    if not mots:
        return code, code
    complet = " ".join(mots)
    # nom court : le 1er mot avec un chiffre après le constructeur (Regional Jet CRJ-1000 → CRJ-1000)
    num = next((m for m in mots[1:] if any(c.isdigit() for c in m)), "")
    if not num:
        court = " ".join(mots[1:]) or complet
    elif num[:1].isdigit():
        court = f"{mots[0]} {num}"                    # Boeing 787-8, Cessna 172
    else:
        court = num                                   # A320neo, ATR-72-600
    return complet, court


def parse_aircraft(a: dict, lat0: float, lon0: float, max_km: float) -> Aircraft | None:
    lat, lon = _num(a.get("lat")), _num(a.get("lon"))
    if lat is None or lon is None:
        return None
    dist = distance_km(lat0, lon0, lat, lon)
    if dist > max_km:
        return None
    alt = a.get("alt_baro")
    on_ground = alt == "ground"
    alt_ft = _num(alt) if not on_ground else 0.0
    gs, rate = _num(a.get("gs")), _num(a.get("baro_rate"))
    track = _num(a.get("track"))
    if track is None:
        track = _num(a.get("true_heading"))
    hex_id = str(a.get("hex") or "").lower()
    flight = str(a.get("flight") or "").strip()
    reg = str(a.get("r") or "").strip()
    modele = modele_lisible(str(a.get("desc") or "").strip(), str(a.get("t") or ""))
    return Aircraft(
        id=hex_id,
        indicatif=flight or reg or hex_id.upper(),
        immat=reg,
        type=str(a.get("t") or ""),
        modele=modele[0],
        modele_court=modele[1],
        lat=round(lat, 5),
        lon=round(lon, 5),
        altitude_m=round(alt_ft * FT_TO_M) if alt_ft is not None else None,
        au_sol=on_ground,
        vitesse_kmh=round(gs * KT_TO_KMH) if gs is not None else None,
        cap=round(track, 1) if track is not None else None,
        vario_m_min=round(rate * FT_TO_M) if rate is not None else None,
        distance_km=round(dist, 2),
        relevement=round(bearing_deg(lat0, lon0, lat, lon), 1),
        squawk=str(a.get("squawk") or ""),
        vu_il_y_a_s=round(_num(a.get("seen_pos")) or _num(a.get("seen")) or 0.0, 1),
    )


_throttle_lock = threading.Lock()
_last_call = 0.0
MIN_INTERVAL_S = float(os.getenv("ADSB_MIN_INTERVAL", "1.5"))


def _throttle() -> None:
    """Espace les appels à l'API ADS-B (limite publique d'environ 1 requête/s), tous écrans confondus."""
    global _last_call
    with _throttle_lock:
        wait = _last_call + MIN_INTERVAL_S - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _last_call = time.monotonic()


def fetch_aircraft(http: httpx.Client, s: Settings, lat0: float | None = None,
                   lon0: float | None = None) -> tuple[list[Aircraft], dict[str, str]]:
    """Avions à moins de s.max_km du point (lat0, lon0), la maison par défaut."""
    lat0 = s.latitude if lat0 is None else lat0
    lon0 = s.longitude if lon0 is None else lon0
    radius_nm = math.ceil(s.max_km / NM_TO_KM) + 1  # marge, filtrage exact ensuite
    _throttle()
    r = http.get(s.api_url.format(lat=f"{lat0:.4f}", lon=f"{lon0:.4f}", nm=radius_nm))
    r.raise_for_status()
    data = r.json()
    planes: list[Aircraft] = []
    callsigns: dict[str, str] = {}
    for a in data.get("ac") or data.get("aircraft") or []:
        p = parse_aircraft(a, lat0, lon0, s.max_km)
        if p:
            planes.append(p)
            flight = str(a.get("flight") or "").strip()
            if flight:
                callsigns[p.id] = flight
    return sorted(planes, key=lambda p: p.distance_km), callsigns


# ── Trajectoires ───────────────────────────────────────────────────────────

class TraceStore:
    """Garde les dernières positions de chaque avion, pour afficher le trajet parcouru
    dès l'ouverture de la page (la carte n'a sinon que ce qu'elle a vu elle-même)."""

    def __init__(self, keep_s: int, interval_s: int) -> None:
        self._max = max(2, keep_s // max(1, interval_s))
        self._traces: dict[str, deque] = {}
        self._last_seen: dict[str, float] = {}

    def apply(self, planes: list[Aircraft]) -> None:
        now = time.monotonic()
        for p in planes:
            t = self._traces.setdefault(p.id, deque(maxlen=self._max))
            point = [round(p.lat, 4), round(p.lon, 4)]
            if not t or t[-1] != point:
                t.append(point)
            self._last_seen[p.id] = now
            p.trace = list(t)[:-1]  # sans la position actuelle, déjà dans lat/lon
        for hex_id in [h for h, seen in self._last_seen.items() if now - seen > 120]:
            self._traces.pop(hex_id, None)
            self._last_seen.pop(hex_id, None)


# ── Routes (départ → arrivée) ───────────────────────────────────────────────

class RouteCache:
    """Route théorique d'un vol d'après son indicatif (base adsbdb.com).

    Une route ne change pas d'un balayage à l'autre : on la garde 6 h (1 h si inconnue)
    et on limite les nouvelles recherches par cycle pour ménager l'API.
    """

    FOUND_TTL_S = 6 * 3600
    UNKNOWN_TTL_S = 3600
    ERROR_TTL_S = 600
    MAX_LOOKUPS_PER_CYCLE = 8

    def __init__(self, http: httpx.Client, api_url: str) -> None:
        self._http = http
        self._url = api_url
        self._cache: dict[str, tuple[float, dict | None]] = {}

    @staticmethod
    def _airport(a: dict) -> tuple[str, str]:
        code = a.get("iata_code") or a.get("icao_code") or ""
        town = a.get("municipality") or a.get("name") or code
        return (f"{town} ({code})" if code and town != code else town), str(a.get("name") or "")

    def _lookup(self, callsign: str) -> tuple[float, dict | None]:
        try:
            r = self._http.get(f"{self._url}/{callsign}")
            if r.status_code == 404:
                return self.UNKNOWN_TTL_S, None
            r.raise_for_status()
            resp = r.json().get("response")
            route = resp.get("flightroute") if isinstance(resp, dict) else None
            if not route:
                return self.UNKNOWN_TTL_S, None
            dep, dep_name = self._airport(route.get("origin") or {})
            arr, arr_name = self._airport(route.get("destination") or {})
            return self.FOUND_TTL_S, {"depart": dep, "depart_aeroport": dep_name,
                                      "arrivee": arr, "arrivee_aeroport": arr_name}
        except (httpx.HTTPError, ValueError, AttributeError) as exc:
            log.debug("Route %s : %s", callsign, exc)
            return self.ERROR_TTL_S, None

    def apply(self, planes: list[Aircraft], callsigns: dict[str, str]) -> None:
        now = time.monotonic()
        lookups = 0
        for p in planes:  # triés par distance : les plus proches d'abord
            cs = callsigns.get(p.id)
            if not cs:
                continue
            hit = self._cache.get(cs)
            if (hit is None or hit[0] < now) and lookups < self.MAX_LOOKUPS_PER_CYCLE:
                ttl, route = self._lookup(cs)
                self._cache[cs] = (now + ttl, route)
                hit = self._cache[cs]
                lookups += 1
            if hit and hit[1]:
                for k, v in hit[1].items():
                    setattr(p, k, v)
        if len(self._cache) > 2000:  # ménage des entrées expirées
            self._cache = {k: v for k, v in self._cache.items() if v[0] >= now}


# ── MQTT / Home Assistant ──────────────────────────────────────────────────

class Publisher:
    def __init__(self, s: Settings) -> None:
        self._s = s
        self.status_topic = f"{s.base_topic}/status"
        self.state_topic = f"{s.base_topic}/state"
        self.list_topic = f"{s.base_topic}/avions"
        self.api_topic = f"{s.base_topic}/api"
        self._client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="radar")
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
        device = {"identifiers": ["radar"], "name": "Radar", "manufacturer": "Homelab",
                  "model": "adsb.fi → MQTT"}
        common = {"availability_topic": self.status_topic, "device": device,
                  "state_topic": self.state_topic, "value_template": "{{ value_json.avions }}",
                  "unit_of_measurement": "avions"}
        self._client.publish(f"{p}/sensor/radar/avions/config", json.dumps({
            **common, "name": "Avions à proximité", "unique_id": "radar_avions",
            "default_entity_id": "sensor.radar_avions", "icon": "mdi:airplane",
            "state_class": "measurement",
        }), retain=True)
        self._client.publish(f"{p}/sensor/radar/liste/config", json.dumps({
            **common, "name": "Liste des avions", "unique_id": "radar_liste",
            "default_entity_id": "sensor.radar_liste", "icon": "mdi:radar",
            "json_attributes_topic": self.list_topic,
        }), retain=True)
        self._client.publish(f"{p}/binary_sensor/radar/api/config", json.dumps({
            "availability_topic": self.status_topic, "device": device,
            "name": "API ADS-B", "unique_id": "radar_api", "default_entity_id": "binary_sensor.radar_api",
            "state_topic": self.api_topic, "value_template": "{{ value_json.etat }}",
            "json_attributes_topic": self.api_topic, "device_class": "connectivity",
            "payload_on": "ON", "payload_off": "OFF",
        }), retain=True)

    def publish_aircraft(self, planes: list[Aircraft]) -> int:
        nearby = sum(1 for p in planes if p.distance_km <= self._s.radius_km)
        self._client.publish(self.state_topic, json.dumps({"avions": nearby}), retain=True)
        self._client.publish(self.list_topic, json.dumps({
            "avions": [asdict(p) for p in planes],
            "rayon_km": self._s.radius_km,
            "rayon_max_km": self._s.max_km,
            "mise_a_jour": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }, ensure_ascii=False), retain=True)
        return nearby

    def publish_api(self, ok: bool, message: str) -> None:
        self._client.publish(self.api_topic, json.dumps(
            {"etat": "ON" if ok else "OFF", "message": message}, ensure_ascii=False), retain=True)


# ── API HTTP : avions autour d'une position quelconque ─────────────────────

class AreaService:
    """Calcule la liste d'avions autour d'un point, avec un petit cache par zone (~1 km, 8 s)."""

    CACHE_S = 8

    def __init__(self, s: Settings, http: httpx.Client, routes: "RouteCache",
                 traces: "TraceStore", lock: threading.Lock) -> None:
        self._s, self._http, self._routes, self._traces, self._lock = s, http, routes, traces, lock
        self._cache: dict[tuple[float, float], tuple[float, dict]] = {}

    def around(self, lat: float, lon: float) -> dict:
        key = (round(lat, 2), round(lon, 2))
        now = time.monotonic()
        hit = self._cache.get(key)
        if hit and now - hit[0] < self.CACHE_S:
            return hit[1]
        with self._lock:
            planes, callsigns = fetch_aircraft(self._http, self._s, lat, lon)
            self._routes.apply(planes, callsigns)
            self._traces.apply(planes)
        data = {
            "avions": [asdict(p) for p in planes],
            "rayon_km": self._s.radius_km,
            "rayon_max_km": self._s.max_km,
            "mise_a_jour": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }
        self._cache = {k: v for k, v in self._cache.items() if now - v[0] < 60}
        self._cache[key] = (now, data)
        return data


def make_handler(area: AreaService, origins: tuple[str, ...]):
    class Handler(BaseHTTPRequestHandler):
        server_version = "radar"

        def log_message(self, *args) -> None:   # pas de journal : les URL contiennent des positions
            pass

        def _cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin and origin in origins:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")

        def _json(self, code: int, payload: dict) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET")
            self.send_header("Access-Control-Max-Age", "3600")
            self.end_headers()

        def do_GET(self) -> None:
            url = urlparse(self.path)
            if url.path == "/api/sante":
                return self._json(200, {"ok": True})
            if url.path != "/api/avions":
                return self._json(404, {"erreur": "introuvable"})
            q = parse_qs(url.query)
            try:
                lat, lon = float(q["lat"][0]), float(q["lon"][0])
                if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                    raise ValueError
            except (KeyError, ValueError, IndexError):
                return self._json(400, {"erreur": "paramètres lat et lon attendus"})
            try:
                self._json(200, area.around(lat, lon))
            except (httpx.HTTPError, ValueError) as exc:
                self._json(502, {"erreur": f"API ADS-B injoignable : {exc}"})

    return Handler


# ── Boucle principale ──────────────────────────────────────────────────────

def run() -> None:
    s = load_settings()
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())

    publisher = Publisher(s)
    publisher.start()
    http = httpx.Client(timeout=8, headers={"User-Agent": "homelab-radar/1.0 (Home Assistant)"})
    routes = RouteCache(http, s.route_api_url)
    traces = TraceStore(keep_s=int(os.getenv("TRACE_SECONDS", "240")), interval_s=s.interval_s)
    lock = threading.Lock()   # routes et traces partagées entre la boucle et l'API HTTP
    area = AreaService(s, http, routes, traces, lock)
    server = ThreadingHTTPServer(("0.0.0.0", s.http_port), make_handler(area, s.cors_origins))
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True, name="api").start()
    log.info("API HTTP sur le port %d (origines autorisées : %s)", s.http_port,
             ", ".join(s.cors_origins) or "aucune")
    last_count = -1
    failures = 0
    try:
        while not stop.is_set():
            wait = s.interval_s
            try:
                with lock:
                    planes, callsigns = fetch_aircraft(http, s)
                    routes.apply(planes, callsigns)
                    traces.apply(planes)
                nearby = publisher.publish_aircraft(planes)
                publisher.publish_api(True, f"{nearby} avions dans {s.radius_km:g} km, "
                                            f"{len(planes)} dans {s.max_km:g} km")
                failures = 0
                if nearby != last_count:
                    log.info("%d avion(s) dans %g km (%d dans %g km)", nearby, s.radius_km,
                             len(planes), s.max_km)
                    last_count = nearby
            except (httpx.HTTPError, ValueError) as exc:
                failures += 1
                wait = min(s.interval_s * 2 ** min(failures, 4), 300)  # recul progressif
                publisher.publish_api(False, f"API injoignable : {exc}")
                log.warning("API ADS-B : %s (nouvel essai dans %d s)", exc, wait)
            stop.wait(wait)
    finally:
        server.shutdown()
        http.close()
        publisher.stop()
        log.info("Arrêt")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    run()
