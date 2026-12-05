"""Pépito : enregistrements audio du micro (téléphone, PC) depuis Home Assistant.

La carte « pepito-card » enregistre le micro dans le navigateur (MediaRecorder), puis envoie
le fichier ici. Le service le convertit en MP3 et le range sous le nom de sa date et heure
de début : 2026-12-05_17h45m12.mp3.

API (port PEPITO_PORT, 8096 ; exposée en HTTPS par tailscale serve, port 8445) :
  POST   /api/enregistrements?debut=<ISO 8601>   corps = audio (webm, mp4/m4a, ogg…)
  GET    /api/enregistrements                     liste, plus récents d'abord
  GET    /api/enregistrements/<nom>.mp3           le fichier
  DELETE /api/enregistrements/<nom>.mp3           suppression
  GET    /api/sante

Accès : en-tête « Authorization: Bearer <jeton Home Assistant> », vérifié auprès de Home
Assistant (seuls les utilisateurs connectés à HA y ont accès). CORS limité à PEPITO_CORS_ORIGINS.
"""

from __future__ import annotations

import json
import logging
import os
import re
import subprocess
import tempfile
import threading
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

import httpx

log = logging.getLogger("pepito")

DATA = Path(os.getenv("PEPITO_DATA", "/data/enregistrements"))
PORT = int(os.getenv("PEPITO_PORT", "8096"))
HA_URL = os.getenv("HA_URL", "http://host.docker.internal:8123").rstrip("/")
ORIGINS = tuple(o.strip() for o in os.getenv("PEPITO_CORS_ORIGINS", "").split(",") if o.strip())
TZ = ZoneInfo(os.getenv("TZ", "Europe/Paris"))
MAX_BYTES = int(os.getenv("PEPITO_MAX_MO", "300")) * 1024 * 1024   # ~ plusieurs heures en Opus/AAC
MP3_BITRATE = os.getenv("PEPITO_MP3_BITRATE", "128k")
NAME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{2}h\d{2}m\d{2}(-\d+)?\.mp3$")


# ── Authentification : le jeton doit être accepté par Home Assistant ─────────

class TokenCheck:
    TTL_S = 300

    def __init__(self) -> None:
        self._ok: dict[str, float] = {}
        self._lock = threading.Lock()
        self._http = httpx.Client(timeout=5)

    def valid(self, header: str) -> bool:
        if not header.startswith("Bearer "):
            return False
        token = header[7:].strip()
        now = time.monotonic()
        with self._lock:
            if self._ok.get(token, 0) > now:
                return True
        try:
            r = self._http.get(f"{HA_URL}/api/", headers={"Authorization": f"Bearer {token}"})
        except httpx.HTTPError as exc:
            log.warning("Home Assistant injoignable pour vérifier le jeton : %s", exc)
            return False
        if r.status_code == 200:
            with self._lock:
                self._ok = {t: exp for t, exp in self._ok.items() if exp > now}
                self._ok[token] = now + self.TTL_S
            return True
        return False


# ── Fichiers ─────────────────────────────────────────────────────────────────

def file_name(start: datetime) -> str:
    base = start.astimezone(TZ).strftime("%Y-%m-%d_%Hh%Mm%S")
    name, n = f"{base}.mp3", 1
    while (DATA / name).exists():          # deux enregistrements dans la même seconde
        n += 1
        name = f"{base}-{n}.mp3"
    return name


def duration_s(path: Path) -> float | None:
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
            capture_output=True, text=True, timeout=30, check=True)
        return round(float(out.stdout.strip()), 1)
    except (subprocess.SubprocessError, ValueError):
        return None


def to_mp3(src: Path, dst: Path) -> None:
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-i", str(src), "-vn", "-ac", "1",
         "-codec:a", "libmp3lame", "-b:a", MP3_BITRATE, str(dst)],
        capture_output=True, timeout=1800, check=True)


def listing() -> list[dict]:
    items = []
    for f in sorted(DATA.glob("*.mp3"), key=lambda p: p.name, reverse=True):
        st = f.stat()
        items.append({"nom": f.name, "taille": st.st_size, "duree_s": _durations.get(f)})
    return items


class DurationCache:
    """Durée des fichiers (ffprobe), calculée une fois par fichier."""

    def __init__(self) -> None:
        self._d: dict[tuple[str, float], float | None] = {}

    def get(self, f: Path) -> float | None:
        key = (f.name, f.stat().st_mtime)
        if key not in self._d:
            self._d[key] = duration_s(f)
        return self._d[key]


_durations = DurationCache()


# ── HTTP ─────────────────────────────────────────────────────────────────────

def make_handler(auth: TokenCheck):
    class Handler(BaseHTTPRequestHandler):
        server_version = "pepito"

        def log_message(self, fmt, *args) -> None:
            log.info("%s %s", self.command, self.path.split("?")[0])

        # -- réponses
        def _cors(self) -> None:
            origin = self.headers.get("Origin", "")
            if origin and origin in ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")

        def _json(self, code: int, payload) -> None:
            body = json.dumps(payload, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def _authorized(self) -> bool:
            if auth.valid(self.headers.get("Authorization", "")):
                return True
            self._json(401, {"erreur": "connexion à Home Assistant requise"})
            return False

        def _file(self, url_path: str) -> Path | None:
            name = url_path.rsplit("/", 1)[-1]
            if not NAME_RE.match(name):
                return None
            f = DATA / name
            return f if f.is_file() else None

        # -- méthodes
        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Max-Age", "3600")
            self.end_headers()

        def do_GET(self) -> None:
            url = urlparse(self.path)
            if url.path == "/api/sante":
                return self._json(200, {"ok": True})
            if not self._authorized():
                return
            if url.path == "/api/enregistrements":
                return self._json(200, {"enregistrements": listing()})
            f = self._file(url.path)
            if not f:
                return self._json(404, {"erreur": "enregistrement introuvable"})
            data = f.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Disposition", f'attachment; filename="{f.name}"')
            self._cors()
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_DELETE(self) -> None:
            if not self._authorized():
                return
            f = self._file(urlparse(self.path).path)
            if not f:
                return self._json(404, {"erreur": "enregistrement introuvable"})
            f.unlink()
            log.info("Supprimé : %s", f.name)
            self._json(200, {"supprime": f.name})

        def do_POST(self) -> None:
            url = urlparse(self.path)
            if url.path != "/api/enregistrements":
                return self._json(404, {"erreur": "introuvable"})
            if not self._authorized():
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                return self._json(400, {"erreur": "enregistrement vide"})
            if length > MAX_BYTES:
                return self._json(413, {"erreur": "enregistrement trop volumineux"})
            q = parse_qs(url.query)
            try:
                start = datetime.fromisoformat(q["debut"][0].replace("Z", "+00:00"))
                if start.tzinfo is None:
                    start = start.replace(tzinfo=TZ)
            except (KeyError, IndexError, ValueError):
                start = datetime.now(TZ)
            with tempfile.TemporaryDirectory() as tmp:
                src = Path(tmp) / "source"
                with open(src, "wb") as out:
                    remaining = length
                    while remaining > 0:
                        chunk = self.rfile.read(min(1 << 20, remaining))
                        if not chunk:
                            break
                        out.write(chunk)
                        remaining -= len(chunk)
                if remaining:
                    return self._json(400, {"erreur": "envoi interrompu"})
                name = file_name(start)
                dst = DATA / name
                try:
                    to_mp3(src, dst)
                except subprocess.SubprocessError as exc:
                    dst.unlink(missing_ok=True)
                    log.error("Conversion MP3 impossible : %s", exc)
                    return self._json(422, {"erreur": "format audio non reconnu"})
            log.info("Enregistré : %s (%d o reçus)", name, length)
            self._json(201, {"nom": name, "taille": dst.stat().st_size, "duree_s": _durations.get(dst)})

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    DATA.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(TokenCheck()))
    server.daemon_threads = True
    log.info("Pépito sur le port %d, enregistrements dans %s, origines : %s",
             PORT, DATA, ", ".join(ORIGINS) or "aucune")
    server.serve_forever()


if __name__ == "__main__":
    main()
