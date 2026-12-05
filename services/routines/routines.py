"""Routines : suivi mensuel des routines, propre à chaque utilisateur Home Assistant.

Chaque utilisateur crée un « mois » (du 1er au dernier jour). Chaque routine a un type :
  case      oui ✓ / non ✗ / non renseigné par jour      (Lecture, Méditation…)
  quantite  un nombre par jour, avec unité et objectif  (Hydratation : 1,5 L, objectif 2 L)
  seances   une ou plusieurs séances par jour, choisies dans des presets
            (Sport : CrossFit, Rugby, RPM…)
Les données sont dans une base SQLite (data/routines/routines.db).

Le service identifie l'utilisateur par sa session Home Assistant (jeton → WebSocket
« auth/current_user ») : chacun ne voit et ne modifie que ses propres mois.

API (port ROUTINES_PORT, 8098 ; réseau local et HTTPS via tailscale serve, port 8447) :
  GET    /api/mois                                   mes mois (plus récents d'abord)
  POST   /api/mois                 {annee, mois, copier}
  GET    /api/mois/<id>                              le tableau
  DELETE /api/mois/<id>
  POST   /api/mois/<id>/routines   {nom, type, unite?, objectif?, presets?}
  PATCH  /api/routines/<id>        {nom?, ordre?, type?, unite?, objectif?, presets?}
                                   (changer de type efface les saisies de la routine pour ce mois)
  DELETE /api/routines/<id>
  PUT    /api/routines/<id>/jours/<jour>
           case     {etat: "oui" | "non" | null}    (ancien format accepté : {fait: true|false})
           quantite {valeur: 1.5 | null}
           seances  {seances: ["CrossFit", "RPM"]}      (liste complète du jour)
  GET    /api/sante

Commande interne, pour Home Assistant (Siri, HomeKit, automatisations) — en-tête
« Authorization: Interne <ROUTINES_SECRET_INTERNE> », jamais depuis une page :
  POST   /api/interne/aujourdhui   {utilisateur: <id HA>, routine: "Hydratation",
                                    ajouter: 0.5 | etat: "oui"|"non" | seance: "CrossFit"}
         → saisie du jour dans le mois en cours (quantité ajoutée au total du jour)
"""

from __future__ import annotations

import calendar
import hmac
import json
import logging
import os
import re
import sqlite3
import threading
import time
import unicodedata
from contextlib import closing
from dataclasses import dataclass
from datetime import date, datetime, timezone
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
TYPES = ("case", "quantite", "seances")
MAX_SESSIONS_PER_DAY = 10
SECRET_INTERNE = os.getenv("ROUTINES_SECRET_INTERNE", "").strip()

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
-- Une ligne par saisie : case cochée (valeur 1), quantité du jour (valeur), ou séance (libelle)
CREATE TABLE IF NOT EXISTS entree (
    id         INTEGER PRIMARY KEY,
    routine_id INTEGER NOT NULL REFERENCES routine(id) ON DELETE CASCADE,
    jour       INTEGER NOT NULL CHECK (jour BETWEEN 1 AND 31),
    valeur     REAL,
    libelle    TEXT
);
CREATE INDEX IF NOT EXISTS entree_routine_jour ON entree(routine_id, jour);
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


def migrate(con: sqlite3.Connection) -> None:
    """Met à jour une base créée par la première version (routines oui/non seulement)."""
    cols = {r["name"] for r in con.execute("PRAGMA table_info(routine)")}
    for col, ddl in (("type", "TEXT NOT NULL DEFAULT 'case'"), ("unite", "TEXT"),
                     ("objectif", "REAL"), ("presets", "TEXT NOT NULL DEFAULT '[]'")):
        if col not in cols:
            con.execute(f"ALTER TABLE routine ADD COLUMN {col} {ddl}")
            log.info("Migration : colonne routine.%s ajoutée", col)
    if con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='coche'").fetchone():
        n = con.execute("INSERT INTO entree(routine_id, jour, valeur) SELECT routine_id, jour, 1 FROM coche").rowcount
        con.execute("DROP TABLE coche")
        log.info("Migration : %d case(s) cochée(s) reprise(s), ancienne table « coche » supprimée", n)


# ── Utilisateur Home Assistant de la session ─────────────────────────────────

@dataclass(frozen=True)
class User:
    id: str
    name: str


class Users:
    TTL_S = 60          # un changement de nom dans HA est repris en moins d'une minute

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


# ── Validation ───────────────────────────────────────────────────────────────

class NotFound(Exception):
    pass


class BadRequest(Exception):
    pass


def clean_name(value, what: str = "nom") -> str:
    name = str(value or "").strip()
    if not name:
        raise BadRequest(f"{what} vide")
    return name[:MAX_NAME]


def clean_presets(value) -> list[str]:
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, list):
        raise BadRequest("presets : liste attendue")
    out = []
    for v in value:
        v = str(v or "").strip()[:40]
        if v and v not in out:
            out.append(v)
    return out[:20]


def clean_number(value, what: str) -> float | None:
    if value in (None, ""):
        return None
    try:
        n = float(str(value).replace(",", "."))
    except ValueError:
        raise BadRequest(f"{what} : nombre attendu")
    if not (0 <= n <= 100000):
        raise BadRequest(f"{what} hors limites")
    return round(n, 3)


# ── Accès aux données (toujours filtré par utilisateur) ──────────────────────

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
               (SELECT COUNT(*) FROM routine r WHERE r.mois_id = m.id) AS routines
        FROM mois m WHERE m.utilisateur = ? ORDER BY m.annee DESC, m.mois DESC""", (user.id,)).fetchall()
    return [{**dict(r), "jours": calendar.monthrange(r["annee"], r["mois"])[1]} for r in rows]


def routine_dict(r: sqlite3.Row, entries: list[sqlite3.Row]) -> dict:
    days: dict[str, object] = {}
    for e in entries:
        key = str(e["jour"])
        if r["type"] == "case":
            days[key] = "oui" if (e["valeur"] or 0) >= 1 else "non"
        elif r["type"] == "quantite":
            days[key] = e["valeur"]
        else:
            days.setdefault(key, []).append(e["libelle"])
    return {"id": r["id"], "nom": r["nom"], "ordre": r["ordre"], "type": r["type"], "unite": r["unite"],
            "objectif": r["objectif"], "presets": json.loads(r["presets"] or "[]"), "jours": days}


def month_detail(con, user: User, mois_id: int) -> dict:
    m = my_month(con, user, mois_id)
    routines = con.execute("SELECT * FROM routine WHERE mois_id = ? ORDER BY ordre, id", (mois_id,)).fetchall()
    entries: dict[int, list] = {}
    for e in con.execute("SELECT e.* FROM entree e JOIN routine r ON r.id = e.routine_id "
                         "WHERE r.mois_id = ? ORDER BY e.jour, e.id", (mois_id,)):
        entries.setdefault(e["routine_id"], []).append(e)
    return {"id": m["id"], "annee": m["annee"], "mois": m["mois"],
            "jours": calendar.monthrange(m["annee"], m["mois"])[1],
            "routines": [routine_dict(r, entries.get(r["id"], [])) for r in routines]}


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
        if prev:   # reprend les routines et leurs réglages (type, unité, objectif, presets), sans les saisies
            con.execute("INSERT INTO routine(mois_id, nom, ordre, type, unite, objectif, presets) "
                        "SELECT ?, nom, ordre, type, unite, objectif, presets FROM routine "
                        "WHERE mois_id = ? ORDER BY ordre, id", (new_id, prev["id"]))
    return month_detail(con, user, new_id)


def add_routine(con, user: User, mois_id: int, body: dict) -> dict:
    my_month(con, user, mois_id)
    nom = clean_name(body.get("nom"))
    typ = body.get("type") or "case"
    if typ not in TYPES:
        raise BadRequest("type inconnu (case, quantite, seances)")
    unite = (str(body.get("unite") or "").strip()[:10] or ("L" if typ == "quantite" else None)) if typ == "quantite" else None
    objectif = clean_number(body.get("objectif"), "objectif") if typ != "case" else None
    presets = clean_presets(body.get("presets") or []) if typ == "seances" else []
    if typ == "seances" and not presets:
        raise BadRequest("ajoute au moins un preset (ex. CrossFit, Rugby, RPM)")
    nxt = con.execute("SELECT COALESCE(MAX(ordre), 0) + 1 FROM routine WHERE mois_id = ?", (mois_id,)).fetchone()[0]
    con.execute("INSERT INTO routine(mois_id, nom, ordre, type, unite, objectif, presets) VALUES (?, ?, ?, ?, ?, ?, ?)",
                (mois_id, nom, nxt, typ, unite, objectif, json.dumps(presets, ensure_ascii=False)))
    return month_detail(con, user, mois_id)


def edit_routine(con, user: User, routine_id: int, body: dict) -> dict:
    r = my_routine(con, user, routine_id)
    new_type = body.get("type")
    if new_type and new_type != r["type"]:
        if new_type not in TYPES:
            raise BadRequest("type inconnu (case, quantite, seances)")
        presets = clean_presets(body.get("presets") or []) if new_type == "seances" else []
        if new_type == "seances" and not presets:
            raise BadRequest("ajoute au moins un preset (ex. CrossFit, Rugby, RPM)")
        con.execute("DELETE FROM entree WHERE routine_id = ?", (routine_id,))   # saisies incompatibles
        con.execute("UPDATE routine SET type = ?, unite = ?, objectif = NULL, presets = ? WHERE id = ?",
                    (new_type, "L" if new_type == "quantite" else None,
                     json.dumps(presets, ensure_ascii=False), routine_id))
        r = my_routine(con, user, routine_id)
    if "nom" in body:
        con.execute("UPDATE routine SET nom = ? WHERE id = ?", (clean_name(body["nom"]), routine_id))
    if "ordre" in body:
        con.execute("UPDATE routine SET ordre = ? WHERE id = ?", (int(body["ordre"]), routine_id))
    if "unite" in body and r["type"] == "quantite":
        con.execute("UPDATE routine SET unite = ? WHERE id = ?", (str(body["unite"] or "").strip()[:10], routine_id))
    if "objectif" in body and r["type"] != "case":
        con.execute("UPDATE routine SET objectif = ? WHERE id = ?", (clean_number(body["objectif"], "objectif"), routine_id))
    if "presets" in body and r["type"] == "seances":
        presets = clean_presets(body["presets"])
        if not presets:
            raise BadRequest("au moins un preset")
        con.execute("UPDATE routine SET presets = ? WHERE id = ?", (json.dumps(presets, ensure_ascii=False), routine_id))
    return month_detail(con, user, r["mois_id"])


def delete_routine(con, user: User, routine_id: int) -> dict:
    r = my_routine(con, user, routine_id)
    con.execute("DELETE FROM routine WHERE id = ?", (routine_id,))
    return month_detail(con, user, r["mois_id"])


def set_day(con, user: User, routine_id: int, jour: int, body: dict) -> dict:
    r = my_routine(con, user, routine_id)
    if not 1 <= jour <= calendar.monthrange(r["annee"], r["mois"])[1]:
        raise BadRequest("jour hors du mois")
    con.execute("DELETE FROM entree WHERE routine_id = ? AND jour = ?", (routine_id, jour))
    if r["type"] == "case":
        etat = body.get("etat", "oui" if body.get("fait") else None)
        if etat not in ("oui", "non", None):
            raise BadRequest("etat : oui, non ou null")
        if etat:
            con.execute("INSERT INTO entree(routine_id, jour, valeur) VALUES (?, ?, ?)",
                        (routine_id, jour, 1 if etat == "oui" else 0))
        value = etat
    elif r["type"] == "quantite":
        value = clean_number(body.get("valeur"), "valeur")
        if value:
            con.execute("INSERT INTO entree(routine_id, jour, valeur) VALUES (?, ?, ?)", (routine_id, jour, value))
    else:
        sessions = body.get("seances") or []
        if not isinstance(sessions, list) or len(sessions) > MAX_SESSIONS_PER_DAY:
            raise BadRequest(f"seances : liste de {MAX_SESSIONS_PER_DAY} séances au plus")
        value = [clean_name(s, "séance")[:40] for s in sessions]
        con.executemany("INSERT INTO entree(routine_id, jour, libelle) VALUES (?, ?, ?)",
                        [(routine_id, jour, s) for s in value])
    return {"routine": routine_id, "jour": jour, "valeur": value}


# ── Commande interne (Home Assistant) ────────────────────────────────────────

def _plain(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s.casefold()) if unicodedata.category(c) != "Mn").strip()


def fmt_num(v: float) -> str:
    return f"{v:g}".replace(".", ",")


def today_entry(con, body: dict) -> dict:
    uid = str(body.get("utilisateur") or "")
    if not USER_ID_RE.match(uid):
        raise BadRequest("utilisateur : identifiant Home Assistant attendu")
    user = User(uid, "")
    today = date.today()
    month = con.execute("SELECT id FROM mois WHERE utilisateur = ? AND annee = ? AND mois = ?",
                        (uid, today.year, today.month)).fetchone()
    if not month:
        raise NotFound(f"pas de tableau pour {today.month:02d}/{today.year} : crée le mois dans la page Routines")
    wanted = _plain(str(body.get("routine") or ""))
    rows = con.execute("SELECT id, nom FROM routine WHERE mois_id = ?", (month["id"],)).fetchall()
    match = next((r for r in rows if _plain(r["nom"]) == wanted), None) \
        or next((r for r in rows if wanted and wanted in _plain(r["nom"])), None)
    if not match:
        raise NotFound(f"routine « {body.get('routine')} » absente de ce mois")
    r = my_routine(con, user, match["id"])
    jour = today.day
    if r["type"] == "quantite":
        add = clean_number(body.get("ajouter"), "ajouter")
        if add is None:
            raise BadRequest("ajouter : quantité attendue")
        cur = con.execute("SELECT COALESCE(SUM(valeur), 0) v FROM entree WHERE routine_id = ? AND jour = ?",
                          (r["id"], jour)).fetchone()["v"]
        total = max(0.0, round(cur + add, 3))
        set_day(con, user, r["id"], jour, {"valeur": total or None})
        unit = f" {r['unite']}" if r["unite"] else ""
        goal = f" sur {fmt_num(r['objectif'])}{unit}" if r["objectif"] else ""
        message = f"{r['nom']} : {fmt_num(total)}{unit}{goal} aujourd'hui"
        value = total
    elif r["type"] == "case":
        etat = body.get("etat", "oui")
        set_day(con, user, r["id"], jour, {"etat": etat})
        message = f"{r['nom']} : {'✓ fait' if etat == 'oui' else '✗ pas fait' if etat == 'non' else 'effacé'} aujourd'hui"
        value = etat
    else:
        seance = clean_name(body.get("seance"), "séance")[:40]
        presets = json.loads(r["presets"] or "[]")
        seance = next((p for p in presets if _plain(p) == _plain(seance)), seance)
        done = [e["libelle"] for e in con.execute(
            "SELECT libelle FROM entree WHERE routine_id = ? AND jour = ? ORDER BY id", (r["id"], jour))]
        set_day(con, user, r["id"], jour, {"seances": done + [seance]})
        message = f"{r['nom']} : {', '.join(done + [seance])} aujourd'hui"
        value = done + [seance]
    log.info("Commande interne : %s", message)
    return {"routine": r["nom"], "jour": jour, "valeur": value, "message": message}


# ── HTTP ─────────────────────────────────────────────────────────────────────

def delete_month(con, user: User, mois_id: int) -> dict:
    my_month(con, user, mois_id)
    con.execute("DELETE FROM mois WHERE id = ?", (mois_id,))
    return {"supprime": mois_id}


ROUTES = [
    ("GET", re.compile(r"^/api/mois$"), lambda con, u, m, b: {"mois": list_months(con, u), "utilisateur": u.name}),
    ("POST", re.compile(r"^/api/mois$"), lambda con, u, m, b: create_month(con, u, b)),
    ("GET", re.compile(r"^/api/mois/(\d+)$"), lambda con, u, m, b: month_detail(con, u, int(m[1]))),
    ("DELETE", re.compile(r"^/api/mois/(\d+)$"), lambda con, u, m, b: delete_month(con, u, int(m[1]))),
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

        def do_OPTIONS(self) -> None:
            self.send_response(204)
            self._cors()
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Max-Age", "3600")
            self.end_headers()

        def _handle(self) -> None:
            path = urlparse(self.path).path
            if path == "/api/sante":
                return self._json(200, {"ok": True})
            if path == "/api/interne/aujourdhui" and self.command == "POST":
                return self._internal()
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

        def _internal(self) -> None:
            given = self.headers.get("Authorization", "")
            if not SECRET_INTERNE or not hmac.compare_digest(given.encode(), f"Interne {SECRET_INTERNE}".encode()):
                return self._json(401, {"erreur": "réservé à Home Assistant"})
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= 10_000:
                return self._json(400, {"erreur": "requête invalide"})
            try:
                body = json.loads(self.rfile.read(length))
                with closing(db()) as con, con:
                    self._json(200, today_entry(con, body))
            except ValueError:
                self._json(400, {"erreur": "JSON invalide"})
            except NotFound as exc:
                self._json(404, {"erreur": str(exc)})
            except BadRequest as exc:
                self._json(400, {"erreur": str(exc)})

        do_GET = do_POST = do_PUT = do_PATCH = do_DELETE = _handle

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with closing(db()) as con, con:
        con.executescript(SCHEMA)
        migrate(con)
    server = ThreadingHTTPServer(("0.0.0.0", PORT), make_handler(Users()))
    server.daemon_threads = True
    log.info("Routines sur le port %d, base %s, origines : %s", PORT, DB_PATH, ", ".join(ORIGINS) or "aucune")
    server.serve_forever()


if __name__ == "__main__":
    main()
