"""Routines : suivi mensuel des routines, propre à chaque utilisateur Home Assistant.

Chaque utilisateur crée un « mois » (du 1er au dernier jour) : un tableau avec une ligne par routine
et une case par jour. Les données sont dans une base SQLite (data/routines/routines.db).

Le service identifie l'utilisateur par sa session Home Assistant (jeton → WebSocket
« auth/current_user ») : chacun ne voit et ne modifie que ses propres mois.

API (port ROUTINES_PORT, 8098 ; réseau local et HTTPS via tailscale serve, port 8447) :
  GET    /api/mois                              mes mois (plus récents d'abord)
  POST   /api/mois                {annee, mois, copier: true}   crée le mois (reprend les routines du
                                                                 mois précédent si copier)
  GET    /api/mois/<id>                         le tableau : routines et cases cochées
  DELETE /api/mois/<id>
  POST   /api/mois/<id>/routines  {nom}         ajoute une routine
  PATCH  /api/routines/<id>       {nom?, ordre?}
  DELETE /api/routines/<id>
  PUT    /api/routines/<id>/jours/<jour>  {fait: true|false}
  GET    /api/sante
"""

from __future__ import annotations

import calendar
import json
import logging
import os
import re
import sqlite3
import threading
import time
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from websockets.exceptions import WebSocketException
from websockets.sync.client import connect

log = logging.getLogger("routines")

DB_PATH = Path(os.getenv("ROUTINES_DB", "/data/routines.db"))
PORT = int(os.getenv("ROUTINES_PORT", "8098"))
HA_URL = os.getenv("HA_URL", "http://host.docker.internal:8123").rstrip("/")
HA_WS = HA_URL.replace("http://", "ws://", 1).replace("https://", "wss://", 1) + "/api/websocket"
ORIGINS = tuple(o.strip() for o in os.getenv("ROUTINES_CORS_ORIGINS", "").split(",") if o.strip())
USER_ID_RE = re.compile(r"^[0-9a-f]{16,64}$")
MAX_NAME = 80

SCHEMA = """
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS mois (
    id          INTEGER PRIMARY KEY,
    utilisateur TEXT    NOT NULL,          -- identifiant de l'utilisateur Home Assistant
    annee       INTEGER NOT NULL,
    mois        INTEGER NOT NULL CHECK (mois BETWEEN 1 AND 12),
    cree_le     TEXT    NOT NULL,
    UNIQUE (utilisateur, annee, mois)
);
CREATE TABLE IF NOT EXISTS routine (
    id      INTEGER PRIMARY KEY,
    mois_id INTEGER NOT NULL REFERENCES mois(id) ON DELETE CASCADE,
    nom     TEXT    NOT NULL,
    ordre   INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS coche (
    routine_id INTEGER NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
    jour       INTEGER NOT NULL CHECK (jour BETWEEN 1 AND 31),
    PRIMARY KEY (routine_id, jour)
);
CREATE TABLE IF NOT EXISTS utilisateur (
    id  TEXT PRIMARY KEY,
    nom TEXT
);
"""


def db() -> sqlite3.Connection:
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    return con


# ── Utilisateur Home Assistant de la session ─────────────────────────────────

@dataclass(frozen=True)
class User:
    id: str
    name: str


class Users:
    TTL_S = 300

    def __init__(self) -> None:
        self._cache: dict[str, tuple[float, User]] = {}
        self._lock = threading.Lock()

    @staticmethod
    def _ask_ha(token: str) -> User | None:
        try:
            with connect(HA_WS, open_timeout=5, close_timeout=2) as ws:
                json.loads(ws.recv(timeout=5))
                ws.send(json.dumps({"type": "auth", "access_token": token}))
                if json.loads(ws.recv(timeout=5)).get("type") != "auth_ok":
                    return None
                ws.send(json.dumps({"id": 1, "type": "auth/current_user"}))
                res = json.loads(ws.recv(timeout=5)).get("result") or {}
        except (OSError, TimeoutError, WebSocketException, ValueError) as exc:
            log.warning("Home Assistant injoignable pour vérifier la session : %s", exc)
            return None
        uid = str(res.get("id") or "")
        return User(uid, str(res.get("name") or "")) if USER_ID_RE.match(uid) else None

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
            with closing(db()) as con, con:
                con.execute("INSERT INTO utilisateur(id, nom) VALUES (?, ?) "
                            "ON CONFLICT(id) DO UPDATE SET nom = excluded.nom", (user.id, user.name))
        return user


# ── Accès aux données (toujours filtré par utilisateur) ──────────────────────

class NotFound(Exception):
    pass


class BadRequest(Exception):
    pass


def clean_name(value) -> str:
    name = str(value or "").strip()
    if not name:
        raise BadRequest("nom vide")
    return name[:MAX_NAME]


def my_month(con, user: User, mois_id: int) -> sqlite3.Row:
    row = con.execute("SELECT * FROM mois WHERE id = ? AND utilisateur = ?", (mois_id, user.id)).fetchone()
    if not row:
        raise NotFound("mois introuvable")
    return row


def my_routine(con, user: User, routine_id: int) -> sqlite3.Row:
    row = con.execute("SELECT r.*, m.annee, m.mois FROM routine r JOIN mois m ON m.id = r.mois_id "
                      "WHERE r.id = ? AND m.utilisateur = ?", (routine_id, user.id)).fetchone()
    if not row:
        raise NotFound("routine introuvable")
    return row


def list_months(con, user: User) -> list[dict]:
    rows = con.execute("""
        SELECT m.id, m.annee, m.mois,
               (SELECT COUNT(*) FROM routine r WHERE r.mois_id = m.id) AS routines,
               (SELECT COUNT(*) FROM coche c JOIN routine r ON r.id = c.routine_id WHERE r.mois_id = m.id) AS coches
        FROM mois m WHERE m.utilisateur = ? ORDER BY m.annee DESC, m.mois DESC""", (user.id,)).fetchall()
    return [{**dict(r), "jours": calendar.monthrange(r["annee"], r["mois"])[1]} for r in rows]


def month_detail(con, user: User, mois_id: int) -> dict:
    m = my_month(con, user, mois_id)
    routines = con.execute("SELECT id, nom, ordre FROM routine WHERE mois_id = ? ORDER BY ordre, id",
                           (mois_id,)).fetchall()
    done: dict[int, list[int]] = {}
    for c in con.execute("SELECT c.routine_id, c.jour FROM coche c JOIN routine r ON r.id = c.routine_id "
                         "WHERE r.mois_id = ? ORDER BY c.jour", (mois_id,)):
        done.setdefault(c["routine_id"], []).append(c["jour"])
    return {"id": m["id"], "annee": m["annee"], "mois": m["mois"],
            "jours": calendar.monthrange(m["annee"], m["mois"])[1],
            "routines": [{"id": r["id"], "nom": r["nom"], "ordre": r["ordre"], "faits": done.get(r["id"], [])}
                         for r in routines]}


def create_month(con, user: User, body: dict) -> dict:
    try:
        annee, mois = int(body["annee"]), int(body["mois"])
        if not (2000 <= annee <= 2100 and 1 <= mois <= 12):
            raise ValueError
    except (KeyError, TypeError, ValueError):
        raise BadRequest("annee et mois attendus")
    if con.execute("SELECT 1 FROM mois WHERE utilisateur = ? AND annee = ? AND mois = ?",
                   (user.id, annee, mois)).fetchone():
        raise BadRequest("ce mois existe déjà")
    cur = con.execute("INSERT INTO mois(utilisateur, annee, mois, cree_le) VALUES (?, ?, ?, ?)",
                      (user.id, annee, mois, datetime.now(timezone.utc).isoformat(timespec="seconds")))
    new_id = cur.lastrowid
    if body.get("copier", True):
        prev = con.execute("SELECT id FROM mois WHERE utilisateur = ? AND (annee * 12 + mois) < ? "
                           "ORDER BY annee DESC, mois DESC LIMIT 1", (user.id, annee * 12 + mois)).fetchone()
        if prev:
            con.execute("INSERT INTO routine(mois_id, nom, ordre) SELECT ?, nom, ordre FROM routine "
                        "WHERE mois_id = ? ORDER BY ordre, id", (new_id, prev["id"]))
    return month_detail(con, user, new_id)


def add_routine(con, user: User, mois_id: int, body: dict) -> dict:
    my_month(con, user, mois_id)
    nom = clean_name(body.get("nom"))
    nxt = con.execute("SELECT COALESCE(MAX(ordre), 0) + 1 FROM routine WHERE mois_id = ?", (mois_id,)).fetchone()[0]
    con.execute("INSERT INTO routine(mois_id, nom, ordre) VALUES (?, ?, ?)", (mois_id, nom, nxt))
    return month_detail(con, user, mois_id)


def edit_routine(con, user: User, routine_id: int, body: dict) -> dict:
    r = my_routine(con, user, routine_id)
    if "nom" in body:
        con.execute("UPDATE routine SET nom = ? WHERE id = ?", (clean_name(body["nom"]), routine_id))
    if "ordre" in body:
        con.execute("UPDATE routine SET ordre = ? WHERE id = ?", (int(body["ordre"]), routine_id))
    return month_detail(con, user, r["mois_id"])


def delete_routine(con, user: User, routine_id: int) -> dict:
    r = my_routine(con, user, routine_id)
    con.execute("DELETE FROM routine WHERE id = ?", (routine_id,))
    return month_detail(con, user, r["mois_id"])


def set_day(con, user: User, routine_id: int, jour: int, body: dict) -> dict:
    r = my_routine(con, user, routine_id)
    if not 1 <= jour <= calendar.monthrange(r["annee"], r["mois"])[1]:
        raise BadRequest("jour hors du mois")
    if body.get("fait"):
        con.execute("INSERT OR IGNORE INTO coche(routine_id, jour) VALUES (?, ?)", (routine_id, jour))
    else:
        con.execute("DELETE FROM coche WHERE routine_id = ? AND jour = ?", (routine_id, jour))
    return {"routine": routine_id, "jour": jour, "fait": bool(body.get("fait"))}


# ── HTTP ─────────────────────────────────────────────────────────────────────

ROUTES = [
    ("GET", re.compile(r"^/api/mois$"), lambda con, u, m, b: {"mois": list_months(con, u), "utilisateur": u.name}),
    ("POST", re.compile(r"^/api/mois$"), lambda con, u, m, b: create_month(con, u, b)),
    ("GET", re.compile(r"^/api/mois/(\d+)$"), lambda con, u, m, b: month_detail(con, u, int(m[1]))),
    ("DELETE", re.compile(r"^/api/mois/(\d+)$"),
     lambda con, u, m, b: (my_month(con, u, int(m[1])),
                           con.execute("DELETE FROM mois WHERE id = ?", (int(m[1]),)), {"supprime": int(m[1])})[-1]),
    ("POST", re.compile(r"^/api/mois/(\d+)/routines$"), lambda con, u, m, b: add_routine(con, u, int(m[1]), b)),
    ("PATCH", re.compile(r"^/api/routines/(\d+)$"), lambda con, u, m, b: edit_routine(con, u, int(m[1]), b)),
    ("DELETE", re.compile(r"^/api/routines/(\d+)$"), lambda con, u, m, b: delete_routine(con, u, int(m[1]))),
    ("PUT", re.compile(r"^/api/routines/(\d+)/jours/(\d+)$"),
     lambda con, u, m, b: set_day(con, u, int(m[1]), int(m[2]), b)),
]


def make_handler(users: Users):
    class Handler(BaseHTTPRequestHandler):
        server_version = "routines"

        def log_message(self, *args) -> None:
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

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            origin = self.headers.get("Origin", "")
            if origin and origin in ORIGINS:
                self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Max-Age", "3600")
            self.end_headers()

        def _handle(self) -> None:
            path = urlparse(self.path).path
            if path == "/api/sante":
                return self._json(200, {"ok": True})
            for method, pattern, fn in ROUTES:
                m = pattern.match(path)
                if m and method == self.command:
                    break
            else:
                return self._json(404, {"erreur": "introuvable"})
            user = users.from_header(self.headers.get("Authorization", ""))
            if not user:
                return self._json(401, {"erreur": "connexion à Home Assistant requise"})
            body = {}
            length = int(self.headers.get("Content-Length") or 0)
            if length:
                if length > 10_000:
                    return self._json(413, {"erreur": "requête trop grande"})
                try:
                    body = json.loads(self.rfile.read(length) or b"{}")
                except ValueError:
                    return self._json(400, {"erreur": "JSON invalide"})
            try:
                with closing(db()) as con, con:
                    result = fn(con, user, m, body)
                self._json(201 if self.command == "POST" else 200, result)
            except NotFound as exc:
                self._json(404, {"erreur": str(exc)})
            except BadRequest as exc:
                self._json(400, {"erreur": str(exc)})

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _handle

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with closing(db()) as con:
        con.executescript(SCHEMA)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(Users()))
    server.daemon_threads = True
    log.info("Routines sur le port %d, base %s, origines : %s", PORT, DB_PATH, ", ".join(ORIGINS) or "aucune")
    server.serve_forever()


if __name__ == "__main__":
    main()
