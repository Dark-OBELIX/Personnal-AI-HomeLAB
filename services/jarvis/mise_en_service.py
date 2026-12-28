#!/usr/bin/env python3
"""Mise en service des changements de Friday (côté HÔTE, root) : sans validation de Hugo, mais sous garde-fous.

Friday (Opus, conteneur « jarvis ») travaille dans l'atelier (/opt/stacks/jarvis-atelier, une branche par
conversation). Son outil « mettre_en_service » écrit une demande dans data/jarvis/deploiement/demande.json ;
l'unité systemd homelab-friday.path lance alors ce script, qui ne fait AUCUNE confiance au conteneur et revérifie :

  1. demande bien formée (branche jarvis/<id>) ; dépôt du serveur propre et à jour (git pull --ff-only) ;
  2. commits de Friday pas encore dans le dépôt (git cherry) ; fichiers touchés dans le PÉRIMÈTRE seulement :
     homeassistant/packages/<fichier>.yaml (ajout ou modification, pas de suppression), README.md, error.md,
     et les cartes existantes homeassistant/www/<nom>-card.js (modification seulement) ;
  3. aucun secret dans les lignes ajoutées (clés, jetons, mots de passe, clé privée) ni les coordonnées de la maison
     (RADAR_LATITUDE / RADAR_LONGITUDE du .env) : le dépôt est public ;
  4. applique (cherry-pick, auteur « Jarvis ») → config HA validée (API check_config) → rechargement du YAML
     (homeassistant.reload_all) ; si une carte a changé : syntaxe vérifiée (node --check), .storage sauvegardé,
     pages régénérées HA arrêté (make_navigation.py : la version de la carte = empreinte du fichier), HA relancé,
     carte servie vérifiée ; un échec à n'importe quelle étape → retour à l'état d'avant (dépôt et pages) ;
  5. pousse sur GitHub (clé de déploiement du serveur) ; notification iPhone + ligne dans Activité.

Le résultat est écrit dans data/jarvis/deploiement/resultat.json (lu par l'outil de Friday).
Rien n'est affiché des secrets : le jeton HA est lu dans .env et seulement envoyé à HA (localhost).
"""

from __future__ import annotations

import fcntl
import json
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

DEPOT = Path("/opt/stacks/homelab")
ATELIER = Path("/opt/stacks/jarvis-atelier")
DOSSIER = DEPOT / "data/jarvis/deploiement"
DEMANDE, RESULTAT = DOSSIER / "demande.json", DOSSIER / "resultat.json"
HA = "http://127.0.0.1:8123"
NOTIFIER = "notify/mobile_app_skywalker"

PERIMETRE = [re.compile(r"^homeassistant/packages/[A-Za-z0-9_.-]+\.yaml$"), re.compile(r"^(README|error)\.md$")]
CARTE = re.compile(r"^homeassistant/www/[a-z0-9-]+-card\.js$")         # cartes existantes : modification seulement
SAUVEGARDES = Path("/root/sauvegardes-ha")
SECRETS = [
    re.compile(r"sk-ant-[A-Za-z0-9_-]{10,}"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}"),            # jeton JWT (jeton HA longue durée)
    re.compile(r"(?i)\b(password|passwd|mot_de_passe|token|api_key|apikey|secret)\b\s*[:=]\s*[\"']?(?!!secret)[^\s\"'{]{8,}"),
]


# L'atelier appartient à l'utilisateur du conteneur (1000) : git (root) le juge « douteux ». L'exception est passée
# au sous-processus qui lit l'atelier (--upload-pack), sans toucher à la config globale de root.
UPLOAD_PACK = f"git -c safe.directory={ATELIER} -c safe.directory={ATELIER}/.git upload-pack"


def git(*args: str, ok=(0,)) -> str:
    r = subprocess.run(["git", "-C", str(DEPOT), *args], capture_output=True, text=True, timeout=120)
    if r.returncode not in ok:
        raise RuntimeError(f"git {' '.join(args[:3])} : {(r.stderr or r.stdout).strip()[:400]}")
    return r.stdout


def env() -> dict[str, str]:
    d = {}
    for ligne in (DEPOT / ".env").read_text(encoding="utf-8").splitlines():
        if "=" in ligne and not ligne.lstrip().startswith("#"):
            k, v = ligne.split("=", 1)
            d[k.strip()] = v.strip().strip("\"'")
    return d


def ha(jeton: str, methode: str, chemin: str, donnees=None, delai=120):
    req = urllib.request.Request(HA + chemin, method=methode,
                                 data=json.dumps(donnees).encode() if donnees is not None else None,
                                 headers={"Authorization": f"Bearer {jeton}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=delai) as r:
        corps = r.read()
    return json.loads(corps) if corps else None


def verifier(commits: list[str], coord: list[str]) -> list[str]:
    """Problèmes de périmètre ou de secrets (liste vide = OK)."""
    pb = []
    for c in commits:
        for ligne in git("diff-tree", "--no-commit-id", "--name-status", "-r", c).splitlines():
            etat, _, chemin = ligne.partition("\t")
            chemin = chemin.split("\t")[-1]
            if CARTE.match(chemin):
                if not etat.startswith("M"):
                    pb.append(f"{chemin} : seules les cartes existantes peuvent être modifiées")
            elif not any(m.match(chemin) for m in PERIMETRE):
                pb.append(f"{chemin} : hors du périmètre (config HA, cartes existantes et docs seulement)")
            elif etat.startswith("D"):
                pb.append(f"{chemin} : suppression refusée")
        ajouts = [l[1:] for l in git("show", "--format=", "--unified=0", c).splitlines()
                  if l.startswith("+") and not l.startswith("+++")]
        for l in ajouts:
            if any(s.search(l) for s in SECRETS):
                pb.append(f"secret possible dans {c[:7]} : « {l.strip()[:40]}… »")
            if any(x and x in l for x in coord):
                pb.append(f"coordonnées de la maison dans {c[:7]}")
    return sorted(set(pb))


def sh(*cmd: str, delai=300) -> str:
    r = subprocess.run(list(cmd), cwd=DEPOT, capture_output=True, text=True, timeout=delai)
    if r.returncode:
        raise RuntimeError(f"{' '.join(cmd[:3])} : {(r.stderr or r.stdout).strip()[-400:]}")
    return r.stdout


def attendre_ha(jeton: str, delai=300) -> bool:
    """HA redémarré et prêt (état RUNNING) ?"""
    fin = time.time() + delai
    while time.time() < fin:
        try:
            if (ha(jeton, "GET", "/api/config", delai=10) or {}).get("state") == "RUNNING":
                return True
        except Exception:                                             # noqa: BLE001
            pass
        time.sleep(5)
    return False


def regenerer_pages(jeton: str) -> None:
    """HA arrêté pendant l'écriture de .storage (il réécrit ses fichiers en mémoire), puis relancé."""
    sh("docker", "compose", "stop", "homeassistant")
    try:
        sh("python3", "services/navigation/make_navigation.py", "homeassistant/.storage")
    finally:
        sh("docker", "compose", "start", "homeassistant")
    if not attendre_ha(jeton):
        raise RuntimeError("HA n'a pas redémarré en 5 minutes")


def mettre_en_service(dem: dict) -> dict:
    branche = str(dem.get("branche", ""))
    if not re.fullmatch(r"jarvis/[0-9a-f]{6,40}", branche):
        return {"ok": False, "statut": "refusé", "detail": "branche invalide"}
    e = env()
    jeton = e.get("JARVIS_HA_TOKEN", "")
    coord = [v[: v.find(".") + 4] for v in (e.get("RADAR_LATITUDE", ""), e.get("RADAR_LONGITUDE", "")) if "." in v]
    if git("status", "--porcelain", "--untracked-files=no").strip():
        return {"ok": False, "statut": "refusé", "detail": "le dépôt du serveur a des modifications locales"}
    try:
        git("pull", "-q", "--ff-only")
    except RuntimeError as exc:
        return {"ok": False, "statut": "refusé", "detail": f"dépôt pas à jour avec GitHub : {exc}"}
    avant = git("rev-parse", "HEAD").strip()
    git("fetch", "-q", f"--upload-pack={UPLOAD_PACK}", str(ATELIER), f"+{branche}:refs/friday/demande")
    commits = [l[2:] for l in git("cherry", "HEAD", "refs/friday/demande").splitlines() if l.startswith("+ ")]
    if not commits:
        return {"ok": True, "statut": "rien à faire", "detail": "tout est déjà en service", "commits": []}
    pb = verifier(commits, coord)
    if pb:
        return {"ok": False, "statut": "refusé", "detail": " ; ".join(pb)}
    try:
        for c in commits:
            git("-c", "user.name=Jarvis", "-c", "user.email=jarvis@serveurhome", "cherry-pick", "--allow-empty", c)
    except RuntimeError as exc:
        git("cherry-pick", "--abort", ok=(0, 128))
        git("reset", "-q", "--hard", avant)
        return {"ok": False, "statut": "refusé", "detail": f"conflit avec le dépôt : {exc}"}

    def annuler(raison: str) -> dict:
        git("reset", "-q", "--hard", avant)
        try:
            ha(jeton, "POST", "/api/services/homeassistant/reload_all", {})
        except Exception:                                             # noqa: BLE001
            pass
        return {"ok": False, "statut": "annulé", "detail": raison}

    try:
        res = ha(jeton, "POST", "/api/config/core/check_config")
    except Exception as exc:                                          # noqa: BLE001
        return annuler(f"vérification de la config impossible : {exc}")
    if not isinstance(res, dict) or res.get("result") != "valid":
        return annuler(f"config HA invalide : {str((res or {}).get('errors') if isinstance(res, dict) else res)[:400]}")
    cartes = [l for l in git("diff", "--name-only", avant, "HEAD").splitlines() if CARTE.match(l)]
    if not cartes:
        try:
            ha(jeton, "POST", "/api/services/homeassistant/reload_all", {})
        except Exception as exc:                                      # noqa: BLE001
            return annuler(f"rechargement de HA en échec : {exc}")
    else:
        for c in cartes:                                              # JavaScript valide ?
            try:
                sh("node", "--check", c, delai=60)
            except RuntimeError as exc:
                return annuler(f"{c} : erreur de syntaxe JavaScript ({exc})")
        sauvegarde = SAUVEGARDES / f"storage-friday-{time.strftime('%Y%m%d-%H%M%S')}"
        sh("cp", "-a", "homeassistant/.storage", str(sauvegarde))
        try:
            regenerer_pages(jeton)
            for c in cartes:                                          # carte servie par HA, nouvelle version déclarée
                nom = c.removeprefix("homeassistant/www/")
                with urllib.request.urlopen(f"{HA}/local/{nom}", timeout=20) as r:
                    if r.status != 200:
                        raise RuntimeError(f"{nom} non servie ({r.status})")
                if f"/local/{nom}?v=" not in (DEPOT / "homeassistant/.storage/lovelace_resources").read_text(encoding="utf-8"):
                    raise RuntimeError(f"{nom} absente des ressources de HA")
        except Exception as exc:                                      # noqa: BLE001
            git("reset", "-q", "--hard", avant)                       # retour : dépôt, puis pages d'avant
            try:
                sh("docker", "compose", "stop", "homeassistant")
                sh("rm", "-rf", "homeassistant/.storage")
                sh("cp", "-a", str(sauvegarde), "homeassistant/.storage")
            finally:
                sh("docker", "compose", "start", "homeassistant")
            return {"ok": False, "statut": "annulé", "detail": f"mise en service des pages en échec : {exc} "
                                                              f"(pages restaurées depuis {sauvegarde.name})"}

    resume = [l for l in git("log", "--format=%h %s", f"{avant}..HEAD").splitlines()]
    fichiers = git("diff", "--stat", avant, "HEAD").strip().splitlines()[-1:] or [""]
    pousse = True
    try:
        git("push", "-q", "origin", "HEAD:main")
    except RuntimeError as exc:
        pousse = False
        resume.append(f"(pas poussé sur GitHub : {exc})")
    try:
        ha(jeton, "POST", f"/api/services/{NOTIFIER}", {
            "title": "🧠 Friday a mis en service un changement",
            "message": "\n".join(resume[:4]) + f"\n{fichiers[0].strip()}" + ("" if pousse else "\n⚠️ pas poussé sur GitHub")})
        ha(jeton, "POST", "/api/services/logbook/log",
           {"name": "🧠 Friday", "message": "— mise en service : " + " ; ".join(r for r in resume[:3])})
    except Exception:                                                 # noqa: BLE001
        pass
    return {"ok": True, "statut": "en service", "commits": resume, "pousse": pousse,
            "detail": f"config valide, {'pages régénérées (' + ', '.join(c.split('/')[-1] for c in cartes) + '), HA relancé' if cartes else 'YAML rechargé'}"
                      f"{'' if pousse else ', pas poussé sur GitHub'}"}


def main() -> int:
    if not DEMANDE.exists():
        return 0
    with open(DOSSIER / ".verrou", "w") as v:
        fcntl.flock(v, fcntl.LOCK_EX)
        try:
            dem = json.loads(DEMANDE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return 0
        if RESULTAT.exists():
            try:
                if json.loads(RESULTAT.read_text(encoding="utf-8")).get("id") == dem.get("id"):
                    return 0                                          # déjà traitée
            except ValueError:
                pass
        try:
            res = mettre_en_service(dem)
        except Exception as exc:                                      # noqa: BLE001
            res = {"ok": False, "statut": "erreur", "detail": str(exc)[:400]}
        res.update(id=dem.get("id"), quand=time.strftime("%Y-%m-%dT%H:%M:%S"))
        tmp = RESULTAT.with_suffix(".tmp")
        tmp.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.chmod(0o644)
        tmp.replace(RESULTAT)
        print(f"Friday : {res['statut']} — {res.get('detail', '')}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
