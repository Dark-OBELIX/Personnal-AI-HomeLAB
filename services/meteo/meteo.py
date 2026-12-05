"""Météo : prévisions très locales pour la page « Météo » de Home Assistant.

Assemble, pour une position (celle de l'appareil qui affiche la page, ou la maison) :
  - pluie dans l'heure, pas de 5 puis 10 min      Météo-France (bibliothèque meteofrance-api,
                                                   la même que l'intégration officielle de HA)
  - vigilance du département                       Météo-France
  - conditions actuelles, pas de 15 min (12 h),    Open-Meteo, modèles Météo-France AROME 1,3 km /
    heure par heure (48 h)                          ARPEGE (« meteofrance_seamless »)
  - tendance 10 jours                              Open-Meteo (meilleur modèle disponible)
  - images radar des 2 dernières heures            RainViewer (tuiles jusqu'au zoom 7)

API (port METEO_PORT, 8097 ; exposée en HTTPS par tailscale serve, port 8446) :
  GET /api/meteo?lat=45.76&lon=4.84
  GET /api/sante
Les positions reçues ne sont ni journalisées ni conservées (seulement en cache mémoire quelques minutes).
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import httpx
from meteofrance_api import MeteoFranceClient

log = logging.getLogger("meteo")

PORT = int(os.getenv("METEO_PORT", "8097"))
ORIGINS = tuple(o.strip() for o in os.getenv("METEO_CORS_ORIGINS", "").split(",") if o.strip())
TZ_NAME = os.getenv("TZ", "Europe/Paris")
OPEN_METEO = "https://api.open-meteo.com/v1/forecast"
RAINVIEWER = "https://api.rainviewer.com/public/weather-maps.json"

RAIN_LEVELS = {1: "Temps sec", 2: "Pluie faible", 3: "Pluie modérée", 4: "Pluie forte"}
PHENOMENA = {"1": "Vent", "2": "Pluie-inondation", "3": "Orages", "4": "Crues", "5": "Neige-verglas",
             "6": "Canicule", "7": "Grand froid", "8": "Avalanches", "9": "Vagues-submersion"}
COLORS = {1: "vert", 2: "jaune", 3: "orange", 4: "rouge"}


# ── Cache mémoire simple ─────────────────────────────────────────────────────

class TTLCache:
    def __init__(self) -> None:
        self._d: dict[tuple, tuple[float, object]] = {}
        self._lock = threading.Lock()

    def get(self, key: tuple, ttl: float, compute):
        now = time.monotonic()
        with self._lock:
            hit = self._d.get(key)
            if hit and now - hit[0] < ttl:
                return hit[1]
        value = compute()
        with self._lock:
            if len(self._d) > 500:
                self._d = {k: v for k, v in self._d.items() if now - v[0] < 3600}
            self._d[key] = (now, value)
        return value


cache = TTLCache()
http = httpx.Client(timeout=10, headers={"User-Agent": "homelab-meteo/1.0 (Home Assistant)"})
mf = MeteoFranceClient()
mf_lock = threading.Lock()


def iso(ts: int | float) -> str:
    return datetime.fromtimestamp(ts, timezone.utc).isoformat()


# ── Météo-France : pluie dans l'heure et vigilance ───────────────────────────

def rain_hour(lat: float, lon: float) -> dict:
    with mf_lock:
        r = mf.get_rain(lat, lon)
    steps = [{"t": iso(f["dt"]), "niveau": int(f["rain"]), "desc": f.get("desc") or RAIN_LEVELS.get(int(f["rain"]), "")}
             for f in r.forecast]
    pos = r.position or {}
    return {"pas": steps, "resume": rain_summary(steps), "disponible": bool(steps) and r.quality == 0,
            "lieu": pos.get("name"), "dept": pos.get("dept"), "mise_a_jour": iso(r.updated_on)}


def rain_summary(steps: list[dict]) -> str:
    if not steps:
        return "Prévision de pluie dans l'heure indisponible ici (hors France métropolitaine ?)"
    now = datetime.now(timezone.utc)

    def minutes(s: dict) -> int:
        return max(0, round((datetime.fromisoformat(s["t"]) - now).total_seconds() / 60))

    wet = [s for s in steps if s["niveau"] > 1]
    if not wet:
        return "Pas de pluie prévue dans l'heure"
    strongest = max(wet, key=lambda s: s["niveau"])["desc"].lower()
    if steps[0]["niveau"] > 1:
        dry = next((s for s in steps if s["niveau"] <= 1), None)
        if dry:
            return f"{steps[0]['desc']} en ce moment, fin dans {minutes(dry)} min"
        now_desc = steps[0]["desc"]
        return f"{now_desc} pendant toute l'heure" + (f", jusqu'à {strongest}" if strongest != now_desc.lower() else "")
    return f"{wet[0]['desc']} dans {minutes(wet[0])} min" + (f", jusqu'à {strongest}" if strongest != wet[0]["desc"].lower() else "")


def warnings(dept: str | None) -> dict | None:
    if not dept:
        return None

    def compute():
        with mf_lock:
            w = mf.get_warning_current_phenomenons(dept)
        active = [{"phenomene": PHENOMENA.get(str(p["phenomenon_id"]), str(p["phenomenon_id"])),
                   "couleur": COLORS.get(int(p["phenomenon_max_color_id"]), "?")}
                  for p in w.phenomenons_max_colors if int(p["phenomenon_max_color_id"]) > 1]
        return {"departement": dept, "couleur": COLORS.get(int(w.get_domain_max_color()), "?"),
                "phenomenes": active}
    try:
        return cache.get(("vigilance", dept), 600, compute)
    except Exception as exc:   # la vigilance est un bonus : jamais bloquante
        log.warning("Vigilance %s indisponible : %s", dept, exc)
        return None


# ── Open-Meteo : actuel, 15 min, heures, jours ───────────────────────────────

def open_meteo(lat: float, lon: float) -> dict:
    common = {"latitude": f"{lat:.3f}", "longitude": f"{lon:.3f}", "timezone": TZ_NAME}
    fine = http.get(OPEN_METEO, params={
        **common, "models": "meteofrance_seamless",
        "current": "temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,"
                   "wind_gusts_10m,wind_direction_10m,relative_humidity_2m,cloud_cover,is_day",
        "minutely_15": "precipitation,temperature_2m,weather_code",
        "forecast_minutely_15": 48,
        "hourly": "temperature_2m,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,is_day",
        "forecast_hours": 48,
    })
    fine.raise_for_status()
    days = http.get(OPEN_METEO, params={
        **common, "forecast_days": 10,
        "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,"
                 "precipitation_probability_max,wind_gusts_10m_max,uv_index_max,sunrise,sunset",
    })
    days.raise_for_status()
    f, d = fine.json(), days.json()

    def rows(block: dict, keys: dict[str, str]) -> list[dict]:
        out = []
        for i, t in enumerate(block.get("time", [])):
            row = {"t": t}
            for src, dst in keys.items():
                vals = block.get(src) or []
                row[dst] = vals[i] if i < len(vals) else None
            out.append(row)
        return out

    cur = f.get("current") or {}
    return {
        "actuel": {"temperature": cur.get("temperature_2m"), "ressenti": cur.get("apparent_temperature"),
                   "code": cur.get("weather_code"), "jour": cur.get("is_day"),
                   "precipitation": cur.get("precipitation"), "vent": cur.get("wind_speed_10m"),
                   "rafales": cur.get("wind_gusts_10m"), "direction": cur.get("wind_direction_10m"),
                   "humidite": cur.get("relative_humidity_2m"), "nuages": cur.get("cloud_cover"),
                   "t": cur.get("time")},
        "quart_heure": rows(f.get("minutely_15") or {}, {"precipitation": "pluie_mm", "temperature_2m": "temp",
                                                         "weather_code": "code"}),
        "horaire": rows(f.get("hourly") or {}, {"temperature_2m": "temp", "precipitation": "pluie_mm",
                                                "weather_code": "code", "wind_speed_10m": "vent",
                                                "wind_gusts_10m": "rafales", "is_day": "jour"}),
        "jours": rows(d.get("daily") or {}, {"weather_code": "code", "temperature_2m_max": "max",
                                             "temperature_2m_min": "min", "precipitation_sum": "pluie_mm",
                                             "precipitation_probability_max": "proba",
                                             "wind_gusts_10m_max": "rafales", "uv_index_max": "uv",
                                             "sunrise": "lever", "sunset": "coucher"}),
    }


# ── RainViewer : images radar ────────────────────────────────────────────────

def radar_frames() -> dict | None:
    def compute():
        r = http.get(RAINVIEWER)
        r.raise_for_status()
        d = r.json()
        frames = [{"t": iso(f["time"]), "chemin": f["path"]} for f in (d.get("radar") or {}).get("past", [])]
        return {"hote": d.get("host"), "images": frames, "zoom_max": 7}
    try:
        return cache.get(("radar",), 120, compute)
    except (httpx.HTTPError, ValueError) as exc:
        log.warning("Radar indisponible : %s", exc)
        return None


# ── Assemblage ───────────────────────────────────────────────────────────────

def weather(lat: float, lon: float) -> dict:
    key = (round(lat, 2), round(lon, 2))        # ~1 km : même réponse pour les positions voisines
    errors = []
    try:
        rain = cache.get(("pluie",) + key, 120, lambda: rain_hour(lat, lon))
    except Exception as exc:
        log.warning("Pluie dans l'heure indisponible : %s", exc)
        rain, _ = None, errors.append("pluie dans l'heure")
    try:
        om = cache.get(("om",) + key, 600, lambda: open_meteo(lat, lon))
    except (httpx.HTTPError, ValueError) as exc:
        log.warning("Open-Meteo indisponible : %s", exc)
        om, _ = {}, errors.append("prévisions")
    return {
        "lieu": (rain or {}).get("lieu"),
        "position": {"lat": round(lat, 3), "lon": round(lon, 3)},
        "pluie_heure": rain,
        "vigilance": warnings((rain or {}).get("dept")),
        **om,
        "radar": radar_frames(),
        "indisponible": errors,
        "genere": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "meteo"

    def log_message(self, *args) -> None:   # pas de journal : les URL contiennent des positions
        pass

    def _json(self, code: int, payload) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        origin = self.headers.get("Origin", "")
        if origin and origin in ORIGINS:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        url = urlparse(self.path)
        if url.path == "/api/sante":
            return self._json(200, {"ok": True})
        if url.path != "/api/meteo":
            return self._json(404, {"erreur": "introuvable"})
        q = parse_qs(url.query)
        try:
            lat, lon = float(q["lat"][0]), float(q["lon"][0])
            if not (-90 <= lat <= 90 and -180 <= lon <= 180):
                raise ValueError
        except (KeyError, ValueError, IndexError):
            return self._json(400, {"erreur": "paramètres lat et lon attendus"})
        self._json(200, weather(lat, lon))


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    log.info("Météo sur le port %d, origines autorisées : %s", PORT, ", ".join(ORIGINS) or "aucune")
    server.serve_forever()


if __name__ == "__main__":
    main()
