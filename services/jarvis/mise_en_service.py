#!/usr/bin/env python3
"""Mise en service des changements de Friday (côté HÔTE, root), sous garde-fous.

Friday (Opus, conteneur « jarvis ») travaille dans l'atelier (/opt/stacks/jarvis-atelier, une branche par
conversation). Son outil « mettre_en_service » écrit une demande dans data/jarvis/deploiement/demande.json ;
l'unité systemd homelab-friday.path lance alors ce script, qui ne fait AUCUNE confiance au conteneur et revérifie
(dépôt propre et à jour, commits pas encore en service, aucun secret ni coordonnées de la maison). Trois cas :

  1. PÉRIMÈTRE AUTOMATIQUE — seulement homeassistant/packages/<fichier>.yaml (ajout, modification), cartes
     existantes homeassistant/www/<nom>-card.js (modification), README.md, error.md : mis en service tout de suite,
     sans Hugo.
  2. HORS PÉRIMÈTRE (code d'un service, générateur de pages, nouvelle carte, unité systemd…) : vérifié à l'avance
     sur une copie à part du dépôt (git worktree : application des commits, syntaxe Python et JavaScript), mis
     EN ATTENTE (deploiement/attente/<id>.json, réf. Git refs/friday/attente/<id>) et notification iPhone avec
     deux boutons : « ✅ Mettre en service » (Face ID) et « Refuser ». Expire au bout de 7 jours.
     Le bouton déclenche dans HA l'automatisation « Friday : réponse » (packages/friday.yaml), qui crée le fichier
     vide homeassistant/.friday/ok_<id> ou non_<id> ; l'unité homelab-friday.path (dossier non vide) relance ce
     script, qui traite puis efface ces fichiers.
  Les ACTIONS sur le serveur demandées par Friday (serveur.py : redémarrer un conteneur, régler AdGuard…) passent
     par la même attente et les mêmes boutons (type « action ») ; après l'appui, serveur.executer_action() les fait.
  3. ZONES MANUELLES — jamais par ce circuit, même validé : securite/, docker-compose.yml, .gitignore, le code de
     Friday lui-même (services/jarvis/) : Hugo relit et fusionne la branche à la main.

Mise en service (cas 1, ou cas 2 validé) : cherry-pick (auteur « Jarvis ») → config HA validée (check_config) →
selon les fichiers : YAML rechargé ; HA redémarré (configuration.yaml, custom_templates…) ; pages régénérées HA
arrêté (cartes, services/navigation, make_dashboard.py ; .storage sauvegardé) ; conteneur reconstruit
(docker compose up -d --build <service>) ; unités systemd copiées et rechargées ; script de l'hôte relancé une
fois (homelab-<nom>.service) pour vérifier qu'il tourne. Un échec à n'importe quelle étape → retour à l'état
d'avant (dépôt, pages, conteneurs reconstruits). Puis push sur GitHub (clé de déploiement), notification, Activité.

Résultat de la dernière demande : data/jarvis/deploiement/resultat.json (lu par l'outil de Friday).
Rien n'est affiché des secrets : le jeton HA est lu dans .env et seulement envoyé à HA (localhost).
"""

from __future__ import annotations

import fcntl
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

DEPOT = Path("/opt/stacks/homelab")
ATELIER = Path("/opt/stacks/jarvis-atelier")
DOSSIER = DEPOT / "data/jarvis/deploiement"
DEMANDE, RESULTAT = DOSSIER / "demande.json", DOSSIER / "resultat.json"
JOURNAL = DOSSIER / "journal.json"                             # 20 derniers résultats (affichés page Jarvis)
ATTENTE = DOSSIER / "attente"                                  # demandes qui attendent Hugo
REPONSES = DEPOT / "homeassistant/.friday"                   # fichiers ok_<id> / non_<id> créés par HA (boutons)
HA = "http://127.0.0.1:8123"
NOTIFIER = "notify/mobile_app_skywalker"
EXPIRATION = 7 * 86400
SAUVEGARDES = Path("/root/sauvegardes-ha")

PERIMETRE = [re.compile(r"^homeassistant/packages/[A-Za-z0-9_.-]+\.yaml$"), re.compile(r"^(README|error)\.md$")]
CARTE = re.compile(r"^homeassistant/www/[a-z0-9-]+-card\.js$")         # cartes existantes : modification seulement
MANUEL = re.compile(r"^(securite/|services/jarvis/|docker-compose\.yml$|\.gitignore$|\.env|.*secrets\.yaml$|data/|"
                    r"homeassistant/\.storage/|homeassistant/\.friday|homeassistant/packages/friday\.yaml$)")
# Dans la config de HA, lignes ajoutées refusées : commandes lancées par HA (shell_command, command_line…), et tout
# ce qui pourrait valider une demande à la place de Hugo (boutons FRIDAY_…, événement des notifications).
DANGEREUX = re.compile(r"(?i)shell_command|command_line|python_script|pyscript|FRIDAY_(OK|NON)|\.friday\b|"
                       r"friday_reponse|mobile_app_notification_action")
PAGES = re.compile(r"^(services/navigation/|services/[^/]+/make_dashboard\.py$|homeassistant/www/)")
HA_REDEMARRE = re.compile(r"^homeassistant/(configuration\.yaml|custom_templates/|custom_components/)")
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


def git(*args: str, ok=(0,), cwd: Path = DEPOT) -> str:
    r = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, timeout=180)
    if r.returncode not in ok:
        raise RuntimeError(f"git {' '.join(args[:3])} : {(r.stderr or r.stdout).strip()[:400]}")
    return r.stdout


def sh(*cmd: str, delai=600, cwd: Path = DEPOT) -> str:
    r = subprocess.run(list(cmd), cwd=cwd, capture_output=True, text=True, timeout=delai)
    if r.returncode:
        raise RuntimeError(f"{' '.join(cmd[:4])} : {(r.stderr or r.stdout).strip()[-400:]}")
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


def notifier(jeton: str, titre: str, message: str, **donnees) -> None:
    try:
        ha(jeton, "POST", f"/api/services/{NOTIFIER}", {"title": titre, "message": message[:900],
                                                         **({"data": donnees} if donnees else {})})
    except Exception:                                                 # noqa: BLE001
        pass


def activite(jeton: str, message: str) -> None:
    try:
        ha(jeton, "POST", "/api/services/logbook/log", {"name": "🧠 Friday", "message": "— " + message[:300]})
    except Exception:                                                 # noqa: BLE001
        pass


def fichiers_de(commits: list[str]) -> list[tuple[str, str]]:
    """(état A/M/D/R…, chemin) de tous les fichiers touchés par ces commits."""
    res = []
    for c in commits:
        for ligne in git("diff-tree", "--no-commit-id", "--name-status", "-r", c).splitlines():
            etat, _, chemin = ligne.partition("\t")
            res.append((etat, chemin.split("\t")[-1]))
    return res


def dans_perimetre(etat: str, chemin: str) -> bool:
    if CARTE.match(chemin):
        return etat.startswith("M")
    return any(m.match(chemin) for m in PERIMETRE) and not etat.startswith("D")


def bloquants(commits: list[str], coord: list[str]) -> list[str]:
    """Ce qui interdit ce circuit, même avec la validation de Hugo : zones manuelles, secrets, coordonnées."""
    pb = [f"{chemin} : zone en relecture manuelle (Hugo fusionne la branche lui-même)"
          for _, chemin in fichiers_de(commits) if MANUEL.match(chemin)]
    for c in commits:
        fichier, ajouts = "", []
        for l in git("show", "--format=", "--unified=0", c).splitlines():
            if l.startswith("+++ "):
                fichier = l[6:] if l.startswith("+++ b/") else ""
            elif l.startswith("+"):
                ajouts.append(l[1:])
                if fichier.startswith("homeassistant/") and DANGEREUX.search(l):
                    pb.append(f"{fichier} : ligne interdite hors relecture (« {l[1:].strip()[:50]} »)")
        for l in ajouts:
            if any(s.search(l) for s in SECRETS):
                pb.append(f"secret possible dans {c[:7]} : « {l.strip()[:40]}… »")
            if any(x and x in l for x in coord):
                pb.append(f"coordonnées de la maison dans {c[:7]}")
    return sorted(set(pb))


def syntaxe(racine: Path, chemins: list[str]) -> list[str]:
    """Python compilable, JavaScript valide (fichiers ajoutés ou modifiés, dans le dossier racine)."""
    pb = []
    for c in chemins:
        f = racine / c
        if not f.is_file():
            continue
        try:
            if c.endswith(".py"):
                sh("python3", "-m", "py_compile", str(f), delai=60)
            elif c.endswith(".js"):
                sh("node", "--check", str(f), delai=60)
        except RuntimeError as exc:
            pb.append(f"{c} : erreur de syntaxe ({str(exc)[-160:]})")
    return pb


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


def services_compose() -> dict[str, str]:
    """Dossier services/<nom> → nom du service Docker Compose qui le construit (build: ./services/<nom>)."""
    res, courant = {}, None
    for ligne in (DEPOT / "docker-compose.yml").read_text(encoding="utf-8").splitlines():
        m = re.match(r"^  ([a-z0-9_-]+):\s*$", ligne)
        if m:
            courant = m.group(1)
        b = re.match(r"^\s+build:\s*\.?/?services/([a-z0-9_-]+)", ligne)
        if b and courant:
            res[b.group(1)] = courant
    return res


# ── Mise en service (périmètre automatique, ou demande validée par Hugo) ───────────────────────────────────

def appliquer(commits: list[str], jeton: str, titre: str) -> dict:
    avant = git("rev-parse", "HEAD").strip()
    try:
        for c in commits:
            git("-c", "user.name=Jarvis", "-c", "user.email=jarvis@serveurhome", "cherry-pick", "--allow-empty", c)
    except RuntimeError as exc:
        git("cherry-pick", "--abort", ok=(0, 128))
        git("reset", "-q", "--hard", avant)
        return {"ok": False, "statut": "refusé", "detail": f"conflit avec le dépôt : {exc}"}
    changes = git("diff", "--name-only", avant, "HEAD").splitlines()
    presents = [c for c in changes if (DEPOT / c).is_file()]
    faits, reconstruits, sauvegarde = [], [], None

    def annuler(raison: str) -> dict:
        git("reset", "-q", "--hard", avant)
        try:
            if sauvegarde:                                            # pages d'avant
                sh("docker", "compose", "stop", "homeassistant")
                sh("rm", "-rf", "homeassistant/.storage")
                sh("cp", "-a", str(sauvegarde), "homeassistant/.storage")
                sh("docker", "compose", "start", "homeassistant")
            for s in reconstruits:                                    # conteneurs avec le code d'avant
                sh("docker", "compose", "up", "-d", "--build", s)
            if any(u.endswith((".service", ".timer", ".path")) for u in changes):
                installer_unites(changes)
            ha(jeton, "POST", "/api/services/homeassistant/reload_all", {})
        except Exception:                                             # noqa: BLE001
            pass
        notifier(jeton, "🧠 Friday : mise en service annulée", f"{titre}\n{raison}")
        return {"ok": False, "statut": "annulé", "detail": raison}

    pb = syntaxe(DEPOT, presents)
    if pb:
        return annuler(" ; ".join(pb))
    try:
        res = ha(jeton, "POST", "/api/config/core/check_config")
    except Exception as exc:                                          # noqa: BLE001
        return annuler(f"vérification de la config impossible : {exc}")
    if not isinstance(res, dict) or res.get("result") != "valid":
        return annuler(f"config HA invalide : {str((res or {}).get('errors') if isinstance(res, dict) else res)[:400]}")
    try:
        # conteneurs reconstruits (code d'un service Docker)
        compose = services_compose()
        for dossier in sorted({c.split("/")[1] for c in changes if c.startswith("services/") and c.count("/") >= 2}):
            if dossier in compose:
                reconstruits.append(compose[dossier])
                sh("docker", "compose", "up", "-d", "--build", compose[dossier], delai=900)
                time.sleep(5)
                etat = sh("docker", "inspect", "-f", "{{.State.Status}}", compose[dossier]).strip()
                if etat != "running":
                    raise RuntimeError(f"conteneur {compose[dossier]} : {etat} après reconstruction")
                faits.append(f"conteneur {compose[dossier]} reconstruit")
        # unités systemd (scripts de l'hôte)
        if any(c.endswith((".service", ".timer", ".path")) and c.startswith("services/") for c in changes):
            faits.append(installer_unites(changes))
        # scripts de l'hôte : relancés une fois pour vérifier qu'ils tournent
        for dossier in sorted({c.split("/")[1] for c in changes if c.startswith("services/") and c.endswith(".py")}):
            unite = Path(f"/etc/systemd/system/homelab-{dossier}.service")
            if dossier not in compose and unite.exists():
                sh("systemctl", "start", unite.name, delai=300)
                faits.append(f"{unite.name} relancé sans erreur")
        # pages, ou YAML de HA
        if any(PAGES.match(c) for c in changes):
            sauvegarde = SAUVEGARDES / f"storage-friday-{time.strftime('%Y%m%d-%H%M%S')}"
            sh("cp", "-a", "homeassistant/.storage", str(sauvegarde))
            regenerer_pages(jeton)
            for c in [c for c in presents if CARTE.match(c)]:
                nom = c.removeprefix("homeassistant/www/")
                with urllib.request.urlopen(f"{HA}/local/{nom}", timeout=20) as r:
                    if r.status != 200:
                        raise RuntimeError(f"{nom} non servie ({r.status})")
            faits.append("pages régénérées, HA relancé")
        elif any(HA_REDEMARRE.match(c) for c in changes):
            sh("docker", "compose", "restart", "homeassistant")
            if not attendre_ha(jeton):
                raise RuntimeError("HA n'a pas redémarré en 5 minutes")
            faits.append("HA redémarré")
        elif any(c.startswith("homeassistant/") for c in changes):
            ha(jeton, "POST", "/api/services/homeassistant/reload_all", {})
            faits.append("YAML rechargé")
    except Exception as exc:                                          # noqa: BLE001
        return annuler(f"mise en service en échec : {str(exc)[:400]}")

    resume = git("log", "--format=%h %s", f"{avant}..HEAD").splitlines()
    pousse = True
    try:
        git("push", "-q", "origin", "HEAD:main")
    except RuntimeError as exc:
        pousse = False
        resume.append(f"(pas poussé sur GitHub : {exc})")
    detail = (", ".join(faits) or "rien à relancer") + ("" if pousse else ", pas poussé sur GitHub")
    notifier(jeton, "🧠 Friday a mis en service un changement", "\n".join(resume[:4]) + f"\n{detail}")
    activite(jeton, "mise en service : " + " ; ".join(resume[:3]))
    return {"ok": True, "statut": "en service", "commits": resume, "pousse": pousse, "detail": detail}


def installer_unites(changes: list[str]) -> str:
    noms = []
    for c in changes:
        if c.startswith("services/") and c.endswith((".service", ".timer", ".path")) and (DEPOT / c).is_file():
            shutil.copy2(DEPOT / c, Path("/etc/systemd/system") / Path(c).name)
            noms.append(Path(c).name)
    sh("systemctl", "daemon-reload")
    for n in noms:
        if n.endswith((".timer", ".path")):
            sh("systemctl", "enable", "--now", n)
            sh("systemctl", "restart", n)
    return f"unités systemd installées : {', '.join(noms) or 'aucune'}"


# ── Demande de Friday ─────────────────────────────────────────────────────────────────────────────────────

def preparer(dem: dict) -> tuple[dict | None, list[str], dict]:
    """Contrôles communs. Renvoie (résultat d'arrêt ou None, commits de Friday, contexte)."""
    e = env()
    ctx = {"jeton": e.get("JARVIS_HA_TOKEN", ""),
           "coord": [v[: v.find(".") + 4] for v in (e.get("RADAR_LATITUDE", ""), e.get("RADAR_LONGITUDE", "")) if "." in v]}
    if git("status", "--porcelain", "--untracked-files=no").strip():
        return {"ok": False, "statut": "refusé", "detail": "le dépôt du serveur a des modifications locales"}, [], ctx
    try:
        git("pull", "-q", "--ff-only")
    except RuntimeError as exc:
        return {"ok": False, "statut": "refusé", "detail": f"dépôt pas à jour avec GitHub : {exc}"}, [], ctx
    ref = dem["ref"]
    commits = [l[2:] for l in git("cherry", "HEAD", ref).splitlines() if l.startswith("+ ")]
    if not commits:
        return {"ok": True, "statut": "rien à faire", "detail": "tout est déjà en service", "commits": []}, [], ctx
    pb = bloquants(commits, ctx["coord"])
    if pb:
        return {"ok": False, "statut": "refusé", "detail": " ; ".join(pb)}, [], ctx
    return None, commits, ctx


def demande_friday(dem: dict) -> dict:
    branche = str(dem.get("branche", ""))
    ident = str(dem.get("id", ""))
    if not re.fullmatch(r"jarvis/[0-9a-f]{6,40}", branche) or not re.fullmatch(r"[0-9a-f]{32}", ident):
        return {"ok": False, "statut": "refusé", "detail": "demande invalide"}
    git("fetch", "-q", f"--upload-pack={UPLOAD_PACK}", str(ATELIER), f"+{branche}:refs/friday/demande")
    stop, commits, ctx = preparer({"ref": "refs/friday/demande"})
    if stop:
        return stop
    hors = [f"{chemin}" for etat, chemin in fichiers_de(commits) if not dans_perimetre(etat, chemin)]
    if not hors:
        return appliquer(commits, ctx["jeton"], "changement de config HA")
    return mettre_en_attente(dem, commits, sorted(set(hors)), ctx["jeton"])


def mettre_en_attente(dem: dict, commits: list[str], hors: list[str], jeton: str) -> dict:
    """Hors périmètre : essai sur une copie à part du dépôt, puis attente de Hugo (notification à boutons)."""
    ident = dem["id"]
    essai = Path(f"/tmp/friday-essai-{ident}")
    shutil.rmtree(essai, ignore_errors=True)
    try:
        git("worktree", "add", "-q", "--detach", str(essai), "HEAD")
        try:
            for c in commits:
                git("-c", "user.name=Jarvis", "-c", "user.email=jarvis@serveurhome", "cherry-pick", "--allow-empty", c,
                    cwd=essai)
        except RuntimeError as exc:
            return {"ok": False, "statut": "refusé", "detail": f"conflit avec le dépôt : {exc}"}
        changes = git("diff", "--name-only", "HEAD~%d" % len(commits), "HEAD", cwd=essai).splitlines()
        pb = syntaxe(essai, changes)
        if pb:
            return {"ok": False, "statut": "refusé", "detail": " ; ".join(pb)}
    finally:
        git("worktree", "remove", "--force", str(essai), ok=(0, 128))
        shutil.rmtree(essai, ignore_errors=True)
    git("update-ref", f"refs/friday/attente/{ident}", "refs/friday/demande")
    sujets = [git("log", "-1", "--format=%s", c).strip() for c in commits]
    ATTENTE.mkdir(parents=True, exist_ok=True)
    (ATTENTE / f"{ident}.json").write_text(json.dumps({
        "id": ident, "branche": dem["branche"], "quand": time.time(), "commits": commits, "sujets": sujets,
        "fichiers": hors, "resume": str(dem.get("resume") or "")[:600]}, ensure_ascii=False, indent=1), encoding="utf-8")
    resume = str(dem.get("resume") or "").strip()
    message = (f"{resume}\n" if resume else "") + "\n".join(f"• {s}" for s in sujets[:3]) + \
        f"\nFichiers hors périmètre : {', '.join(h.split('/')[-1] for h in hors[:6])}{' …' if len(hors) > 6 else ''}" + \
        "\nVérifié : s'applique au dépôt, syntaxe, aucun secret. Pas relu par un humain."
    notifier(jeton, "🧠 Friday demande une mise en service", message,
             actions=[{"action": f"FRIDAY_OK_{ident}", "title": "✅ Mettre en service", "authenticationRequired": True},
                      {"action": f"FRIDAY_NON_{ident}", "title": "Refuser", "destructive": True}],
             tag=f"friday-{ident}")
    activite(jeton, f"demande de mise en service en attente de Hugo : {'; '.join(sujets[:2])}")
    return {"ok": True, "statut": "en attente de Hugo", "commits": sujets,
            "detail": "hors du périmètre automatique : vérifié sur une copie à part ; notification envoyée à Hugo "
                      "(« Mettre en service » ou « Refuser »), valable 7 jours"}


# ── Réponse de Hugo (bouton de la notification) ─────────────────────────────────────────────────────────────

def reponse_hugo(texte: str) -> dict | None:
    m = re.fullmatch(r"(ok|non)_([0-9a-f]{32})", texte.strip())
    if not m:
        return None
    choix, ident = m.groups()
    f = ATTENTE / f"{ident}.json"
    jeton = env().get("JARVIS_HA_TOKEN", "")
    if not f.exists():
        return {"ok": False, "statut": "inconnue", "detail": "demande déjà traitée ou inconnue", "id": ident}
    att = json.loads(f.read_text(encoding="utf-8"))
    titre = "; ".join(att.get("sujets", [])[:2])
    fin = lambda: (f.unlink(missing_ok=True), git("update-ref", "-d", f"refs/friday/attente/{ident}", ok=(0, 1)))
    if choix == "non":
        fin()
        notifier(jeton, "🧠 Friday : demande refusée", f"{titre}\nRien n'est mis en service ; la branche reste dans l'atelier.")
        activite(jeton, f"demande refusée par Hugo : {titre}")
        return {"ok": True, "statut": "refusé par Hugo", "detail": titre, "id": ident}
    if time.time() - att.get("quand", 0) > EXPIRATION:
        fin()
        notifier(jeton, "🧠 Friday : demande expirée", f"{titre}\nPlus de 7 jours : redemande à Friday.")
        return {"ok": False, "statut": "expirée", "detail": titre, "id": ident}
    if att.get("type") == "action":                                   # action sur le serveur (serveur.py), pas de code
        import serveur                                                # noqa: PLC0415  (même dossier)
        fin()
        return {**serveur.executer_action(att), "id": ident}
    stop, commits, ctx = preparer({"ref": f"refs/friday/attente/{ident}"})
    if stop:
        fin()
        if not stop.get("ok"):
            notifier(jeton, "🧠 Friday : mise en service impossible", f"{titre}\n{stop['detail']}")
        return {**stop, "id": ident}
    res = appliquer(commits, ctx["jeton"], titre)
    fin()
    return {**res, "id": ident, "commits": res.get("commits") or att.get("sujets", [])}


def noter(res: dict, sujets: list[str] | None = None) -> None:
    """Ajoute un résultat au journal lu par la page Jarvis (le plus récent d'abord)."""
    try:
        j = json.loads(JOURNAL.read_text(encoding="utf-8")) if JOURNAL.exists() else []
    except ValueError:
        j = []
    j.insert(0, {"quand": time.strftime("%Y-%m-%dT%H:%M:%S"), "statut": res.get("statut"), "ok": res.get("ok"),
                 "detail": str(res.get("detail") or "")[:300],
                 "sujets": (sujets or [c for c in (res.get("commits") or []) if isinstance(c, str)])[:3]})
    tmp = JOURNAL.with_suffix(".tmp")
    tmp.write_text(json.dumps(j[:20], ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.chmod(0o644)
    tmp.replace(JOURNAL)


def ecrire_resultat(res: dict) -> None:
    res["quand"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    tmp = RESULTAT.with_suffix(".tmp")
    tmp.write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.chmod(0o644)
    tmp.replace(RESULTAT)
    print(f"Friday : {res.get('statut')} — {res.get('detail', '')}")


def main() -> int:
    DOSSIER.mkdir(parents=True, exist_ok=True)
    with open(DOSSIER / ".verrou", "w") as v:
        fcntl.flock(v, fcntl.LOCK_EX)
        # 1. réponses de Hugo aux notifications (fichiers créés par HA), traitées puis effacées
        REPONSES.mkdir(exist_ok=True)
        for f in sorted(REPONSES.iterdir(), key=lambda x: x.stat().st_mtime):
            nom = f.name
            f.unlink(missing_ok=True)
            try:
                res = reponse_hugo(nom)
            except Exception as exc:                                  # noqa: BLE001
                res = {"ok": False, "statut": "erreur", "detail": str(exc)[:400]}
            if res:
                noter(res)
                print(f"Réponse de Hugo : {res.get('statut')} — {res.get('detail', '')}")
        # 2. nouvelle demande de Friday
        if DEMANDE.exists():
            try:
                dem = json.loads(DEMANDE.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return 0
            try:
                if RESULTAT.exists() and json.loads(RESULTAT.read_text(encoding="utf-8")).get("id") == dem.get("id"):
                    return 0                                          # déjà traitée
            except ValueError:
                pass
            try:
                res = demande_friday(dem)
            except Exception as exc:                                  # noqa: BLE001
                res = {"ok": False, "statut": "erreur", "detail": str(exc)[:400]}
            res["id"] = dem.get("id")
            ecrire_resultat(res)
            noter(res)
    return 0


if __name__ == "__main__":
    sys.exit(main())
