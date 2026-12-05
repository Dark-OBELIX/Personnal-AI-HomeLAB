"""Pépito : enregistrements audio du micro (téléphone, PC) depuis Home Assistant.

La carte « pepito-card » enregistre le micro dans le navigateur (MediaRecorder), puis envoie
le fichier ici. Le service le convertit en MP3 et le range sous le nom de sa date et heure
de début : 2026-12-05_17h45m12.mp3.

Chaque utilisateur Home Assistant (administrateur ou non) ne voit QUE ses enregistrements :
le service identifie l'utilisateur de la session (jeton HA → WebSocket « auth/current_user »)
et range ses fichiers dans data/pepito/<identifiant HA de l'utilisateur>/.

API (port PEPITO_PORT, 8096 ; exposée en HTTPS par tailscale serve, port 8445) :
  POST   /api/enregistrements?debut=<ISO 8601>   corps = audio (webm, mp4/m4a, ogg…)
  GET    /api/enregistrements                     liste de l'utilisateur, plus récents d'abord
  GET    /api/enregistrements/<nom>.mp3           le fichier
  DELETE /api/enregistrements/<nom>.mp3           suppression
  GET    /api/moi                                 utilisateur reconnu
  GET    /api/sante

Accès : en-tête « Authorization: Bearer <jeton Home Assistant> ». CORS limité à PEPITO_CORS_ORIGINS.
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
from dataclasses import dataclass
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from websockets.exceptions import WebSocketException
from websockets.sync.client import connect

log = logging.getLogger("pepito")

DATA = Path(os.getenv("PEPITO_DATA", "/data/enregistrements"))
PORT = int(os.getenv("PEPITO_PORT", "8096"))
HA_URL = os.getenv("HA_URL", "http://host.docker.internal:8123").rstrip("/")
HA_WS = HA_URL.replace("http://", "ws://", 1).replace("https://", "wss://", 1) + "/api/websocket"
ORIGINS = tuple(o.strip() for o in os.getenv("PEPITO_CORS_ORIGINS", "").split(",") if o.strip())
TZ = ZoneInfo(os.getenv("TZ", "Europe/Paris"))
MAX_BYTES = int(os.getenv("PEPITO_MAX_MO", "300")) * 1024 * 1024   # ~ plusieurs heures en Opus/AAC
MP3_BITRATE = os.getenv("PEPITO_MP3_BITRATE", "128k")
NAME_RE = re.compile(r"^\d{4}-\d{2}-\d{2}_\d{2}h\d{2}m\d{2}(-\d+)?\.mp3$")
USER_ID_RE = re.compile(r"^[0-9a-f]{16,64}$")


# ── Authentification : qui est l'utilisateur Home Assistant de ce jeton ? ────

@dataclass(frozen=True)
class User:
    id: str
    name: str
    admin: bool

    @property
    def folder(self) -> Path:
        return DATA / self.id


class Users:
    """Jeton HA → utilisateur, demandé à Home Assistant (WebSocket) et gardé 5 minutes."""

    TTL_S = 60          # un changement de nom dans HA est repris en moins d'une minute

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, User]] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _ask_ha(token: str) -> User | None:
        try:
            with connect(HA_WS, open_timeout=5, close_timeout=2) as ws:
                json.loads(ws.recv(timeout=5))                         # auth_required
                ws.send(json.dumps({"type": "auth", "access_token": token}))
                if json.loads(ws.recv(timeout=5)).get("type") != "auth_ok":
                    return None
                ws.send(json.dumps({"id": 1, "type": "auth/current_user"}))
                res = json.loads(ws.recv(timeout=5)).get("result") or {}
        except (OSError, TimeoutError, WebSocketException, ValueError) as exc:
            log.warning("Home Assistant injoignable pour vérifier la session : %s", exc)
            return None
        uid = str(res.get("id") or "")
        if not USER_ID_RE.match(uid):
            return None
        return User(id=uid, name=str(res.get("name") or ""), admin=bool(res.get("is_admin")))

    def from_header(self, header: str) -> User | None:
        if not header.startswith("Bearer "):
            return None
        token = header[7:].strip()
        now = time.monotonic()
        with self._lock:
            hit = self._cache.get(token)
            if hit and hit[0] > now:
                return hit[1]
        user = self._ask_ha(token)
        if user:
            with self._lock:
                self._cache = {t: v for t, v in self._cache.items() if v[0] > now}
                self._cache[token] = (now + self.TTL_S, user)
        return user


# ── Fichiers ─────────────────────────────────────────────────────────────────

def user_folder(user: User) -> Path:
    folder = user.folder
    folder.mkdir(parents=True, exist_ok=True)
    info = folder / "utilisateur.json"       # pour s'y retrouver sur le disque
    info.write_text(json.dumps({"id": user.id, "nom": user.name}, ensure_ascii=False))
    return folder


def file_name(folder: Path, start: datetime) -> str:
    base = start.astimezone(TZ).strftime("%Y-%m-%d_%Hh%Mm%S")
    name, n = f"{base}.mp3", 1
    while (folder / name).exists():          # deux enregistrements dans la même seconde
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


class DurationCache:
    """Durée des fichiers (ffprobe), calculée une fois par fichier."""

    def __init__(self) -> None:
        self._d: dict[tuple[str, float], float | None] = {}

    def get(self, f: Path) -> float | None:
        key = (str(f), f.stat().st_mtime)
        if key not in self._d:
            self._d[key] = duration_s(f)
        return self._d[key]


_durations = DurationCache()


def listing(folder: Path) -> list[dict]:
    if not folder.is_dir():
        return []
    return [{"nom": f.name, "taille": f.stat().st_size, "duree_s": _durations.get(f)}
            for f in sorted(folder.glob("*.mp3"), key=lambda p: p.name, reverse=True)]


# ── HTTP ─────────────────────────────────────────────────────────────────────

def make_handler(users: Users):
    class Handler(BaseHTTPRequestHandler):
        server_version = "pepito"

        def log_message(self, fmt, *args) -> None:
            pass   # journal fait par les méthodes, avec l'utilisateur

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

        def _user(self) -> User | None:
            user = users.from_header(self.headers.get("Authorization", ""))
            if not user:
                self._json(401, {"erreur": "connexion à Home Assistant requise"})
            return user

        @staticmethod
        def _file(user: User, url_path: str) -> Path | None:
            name = url_path.rsplit("/", 1)[-1]
            if not NAME_RE.match(name):
                return None
            f = user.folder / name     # uniquement dans le dossier de cet utilisateur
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
            user = self._user()
            if not user:
                return
            if url.path == "/api/moi":
                return self._json(200, {"nom": user.name, "admin": user.admin})
            if url.path == "/api/enregistrements":
                return self._json(200, {"utilisateur": user.name,
                                        "enregistrements": listing(user.folder)})
            f = self._file(user, url.path)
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
            user = self._user()
            if not user:
                return
            f = self._file(user, urlparse(self.path).path)
            if not f:
                return self._json(404, {"erreur": "enregistrement introuvable"})
            f.unlink()
            log.info("%s : supprimé %s", user.name, f.name)
            self._json(200, {"supprime": f.name})

        def do_POST(self) -> None:
            url = urlparse(self.path)
            if url.path != "/api/enregistrements":
                return self._json(404, {"erreur": "introuvable"})
            user = self._user()
            if not user:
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
            folder = user_folder(user)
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
                name = file_name(folder, start)
                dst = folder / name
                try:
                    to_mp3(src, dst)
                except subprocess.SubprocessError as exc:
                    dst.unlink(missing_ok=True)
                    log.error("%s : conversion MP3 impossible : %s", user.name, exc)
                    return self._json(422, {"erreur": "format audio non reconnu"})
            log.info("%s : enregistré %s (%d o reçus)", user.name, name, length)
            self._json(201, {"nom": name, "taille": dst.stat().st_size, "duree_s": _durations.get(dst)})

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    DATA.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(Users()))
    server.daemon_threads = True
    log.info("Pépito sur le port %d, enregistrements dans %s/<utilisateur>, origines : %s",
             PORT, DATA, ", ".join(ORIGINS) or "aucune")
    server.serve_forever()


if __name__ == "__main__":
    main()
