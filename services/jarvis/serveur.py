#!/usr/bin/env python3
"""Diagnostics et actions sur le serveur pour Friday (côté HÔTE, root), par un CATALOGUE fixe.

Friday (conteneur « jarvis ») n'a ni SSH ni Docker. Ses outils « serveur_diagnostic » et « serveur_action » déposent
une demande dans data/jarvis/serveur/demandes/<id>.json ; l'unité homelab-friday-serveur.path (dossier non vide)
lance ce script, qui ne fait AUCUNE confiance au conteneur :

  - DIAGNOSTIC (lecture seule, tout de suite) : seulement les commandes de DIAGNOSTICS ci-dessous, paramètres
    vérifiés (nom de conteneur parmi ceux de docker compose, unité systemd « homelab-… »…). La sortie est nettoyée
    (valeurs du .env, jetons, clés, mots de passe → « *** ») et tronquée, puis écrite dans serveur/resultats/<id>.json.
  - ACTION (modifie le serveur) : seulement celles d'ACTIONS ci-dessous, paramètres vérifiés ; jamais exécutée tout
    de suite : mise EN ATTENTE de Hugo comme une mise en service (deploiement/attente/<id>.json, type « action »),
    notification à boutons + encadré de l'onglet Jarvis. Après « Mettre en service », mise_en_service.py appelle
    executer_action() : sauvegarde si besoin, exécution, vérification (conteneur « running », unité pas en échec,
    AdGuard qui répond) et retour arrière quand c'est possible.

Ce fichier est en zone manuelle (services/jarvis/) : Friday ne peut pas élargir son propre catalogue.
"""

from __future__ import annotations

import fcntl
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mise_en_service as mes                                          # noqa: E402  (env, ha, notifier, attente…)

DEPOT = mes.DEPOT
DOSSIER = DEPOT / "data/jarvis/serveur"
DEMANDES, RESULTATS = DOSSIER / "demandes", DOSSIER / "resultats"
ADGUARD_CONF = DEPOT / "adguardhome/conf/AdGuardHome.yaml"
SORTIE_MAX = 15_000
UNITE = re.compile(r"^homelab-[a-z0-9-]+\.(service|timer|path)$")
UNITES_SYSTEME = {"docker.service", "ssh.service", "tailscaled.service", "nftables.service", "systemd-networkd.service",
                  "NetworkManager.service", "wpa_supplicant.service"}           # diagnostics seulement
CLES_MASQUEES = re.compile(r"(?i)^(\s*-?\s*(?:password|passwd|private_key|certificate_chain|token|secret|api_key|"
                           r"[a-z_]*key|psk)\s*:\s*)(\S.*)$")


# ── Outils ─────────────────────────────────────────────────────────────────────────────────────────────────

def lancer(*cmd: str, delai=60, ok=(0,)) -> str:
    r = subprocess.run(list(cmd), cwd=DEPOT, capture_output=True, text=True, timeout=delai)
    if r.returncode not in ok:
        raise RuntimeError(f"{' '.join(cmd[:4])} : {(r.stderr or r.stdout).strip()[-500:]}")
    return (r.stdout + (("\n" + r.stderr) if r.stderr.strip() else "")).strip()


def services_compose() -> list[str]:
    return lancer("docker", "compose", "config", "--services").split()


def nettoyer(texte: str) -> str:
    """Retire de la sortie tout ce qui ressemble à un secret : valeurs du .env, jetons, clés, mots de passe."""
    for v in sorted({v for v in mes.env().values() if len(v) >= 6}, key=len, reverse=True):
        texte = texte.replace(v, "***")
    for motif in mes.SECRETS:
        texte = motif.sub("***", texte)
    texte = "\n".join(CLES_MASQUEES.sub(r"\1***", l) for l in texte.splitlines())
    return texte if len(texte) <= SORTIE_MAX else texte[:SORTIE_MAX] + f"\n[… tronqué : {len(texte)} caractères]"


def conteneur(cible: str) -> str:
    if cible not in services_compose():
        raise ValueError(f"conteneur inconnu : « {cible} » (connus : {', '.join(services_compose())})")
    return cible


def unite(cible: str, systeme_permis: bool = True) -> str:
    if UNITE.fullmatch(cible) or (systeme_permis and cible in UNITES_SYSTEME):
        return cible
    raise ValueError(f"unité refusée : « {cible} » (homelab-….service / .timer / .path"
                     f"{' ou ' + ', '.join(sorted(UNITES_SYSTEME)) if systeme_permis else ''})")


def lignes(n, defaut=100) -> str:
    try:
        return str(max(10, min(int(n or defaut), 500)))
    except (TypeError, ValueError):
        return str(defaut)


# ── Catalogue des diagnostics (lecture seule) ─────────────────────────────────────────────────────────────

def d_conteneurs(cible, n):
    return lancer("docker", "ps", "-a", "--format", "table {{.Names}}\t{{.Status}}\t{{.Image}}")


def d_journal_conteneur(cible, n):
    return lancer("docker", "logs", "--tail", lignes(n), conteneur(cible), delai=30)


def d_journal_service(cible, n):
    return lancer("journalctl", "-u", unite(cible), "-n", lignes(n), "--no-pager", "-o", "short-iso", delai=30)


def d_etat_service(cible, n):
    return lancer("systemctl", "status", unite(cible), "--no-pager", "-n", "20", ok=(0, 1, 3, 4))


def d_timers(cible, n):
    return lancer("systemctl", "list-timers", "homelab-*", "--all", "--no-pager")


def d_config_adguard(cible, n):
    return ADGUARD_CONF.read_text(encoding="utf-8")                   # nettoyée ensuite (mots de passe, clés)


def d_espace(cible, n):
    return lancer("df", "-h", "-x", "tmpfs", "-x", "devtmpfs") + "\n\n" + lancer("docker", "system", "df", delai=60)


def d_memoire(cible, n):
    return lancer("free", "-h") + "\n\n" + lancer("docker", "stats", "--no-stream", "--format",
                                                  "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}", delai=60)


def d_reseau(cible, n):
    return lancer("ip", "-br", "addr") + "\n\n" + lancer("ip", "route") + "\n\n" + lancer("ip", "-6", "route")


def d_pare_feu(cible, n):
    return lancer("nft", "list", "ruleset")


def d_depot(cible, n):
    return lancer("git", "status", "-sb") + "\n\n" + lancer("git", "log", "--oneline", "-10")


def d_sauvegardes(cible, n):
    return lancer("ls", "-la", "/mnt/hdd/sauvegardes", "/mnt/hdd/sauvegardes/dernier", ok=(0, 2)) + "\n\n" + \
        lancer("cat", "/mnt/hdd/sauvegardes/ETAT.txt", ok=(0, 1))


DIAGNOSTICS = {
    "conteneurs":        (d_conteneurs, "état de tous les conteneurs Docker"),
    "journal_conteneur": (d_journal_conteneur, "dernières lignes du journal d'un conteneur (cible = nom du service compose)"),
    "journal_service":   (d_journal_service, "journal d'une unité systemd (cible = homelab-….service/.timer, docker.service…)"),
    "etat_service":      (d_etat_service, "état d'une unité systemd (cible comme ci-dessus)"),
    "timers":            (d_timers, "minuteurs homelab-* : dernier et prochain passage"),
    "config_adguard":    (d_config_adguard, "configuration d'AdGuard Home (mots de passe et clés masqués)"),
    "espace":            (d_espace, "espace disque et place prise par Docker"),
    "memoire":           (d_memoire, "mémoire et charge de chaque conteneur"),
    "reseau":            (d_reseau, "adresses et routes IPv4 / IPv6 du serveur"),
    "pare_feu":          (d_pare_feu, "règles nftables en place"),
    "depot":             (d_depot, "état Git du dépôt du serveur et 10 derniers commits"),
    "sauvegardes":       (d_sauvegardes, "sauvegardes du disque dur (dernière, état)"),
}


# ── Catalogue des actions (après validation de Hugo) ──────────────────────────────────────────────────────

def attendre_conteneur(nom: str, delai=90) -> None:
    fin = time.time() + delai
    while time.time() < fin:
        etat = lancer("docker", "inspect", "-f", "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}",
                      nom, ok=(0, 1))
        if etat.startswith("running") and "starting" not in etat and "unhealthy" not in etat:
            return
        time.sleep(3)
    raise RuntimeError(f"{nom} ne tourne pas correctement après {delai} s ({etat})")


def a_redemarrer_conteneur(p):
    nom = conteneur(p["cible"])
    lancer("docker", "compose", "restart", nom, delai=300)
    attendre_conteneur(nom)
    return f"conteneur {nom} redémarré, il tourne"


def a_reconstruire_conteneur(p):
    nom = conteneur(p["cible"])
    lancer("docker", "compose", "up", "-d", "--build", nom, delai=900)
    attendre_conteneur(nom)
    return f"conteneur {nom} reconstruit, il tourne"


def a_redemarrer_unite(p):
    u = unite(p["cible"], systeme_permis=False)
    lancer("systemctl", "restart", u, delai=300)
    if lancer("systemctl", "is-failed", u, ok=(0, 1)).strip() == "failed":
        raise RuntimeError(f"{u} en échec après le redémarrage")
    return f"{u} redémarré"


def a_lancer_unite(p):
    u = unite(p["cible"], systeme_permis=False)
    if not u.endswith(".service"):
        raise ValueError("lancer : une unité .service")
    lancer("systemctl", "start", u, delai=600)
    return f"{u} lancé, terminé sans erreur"


def a_redemarrer_ha(p):
    lancer("docker", "compose", "restart", "homeassistant", delai=300)
    jeton = mes.env().get("JARVIS_HA_TOKEN", "")
    if not mes.attendre_ha(jeton):
        raise RuntimeError("HA n'a pas redémarré en 5 minutes")
    return "Home Assistant redémarré"


# réglages d'AdGuard modifiables : section, clé, contrôle de la valeur
REGLAGES_ADGUARD = {
    "querylog.size_memory": ("querylog", "size_memory", lambda v: str(int(v)) if 1 <= int(v) <= 10000 else None),
    "querylog.interval":    ("querylog", "interval", lambda v: v if re.fullmatch(r"\d{1,4}h", v) else None),
    "statistics.interval":  ("statistics", "interval", lambda v: v if re.fullmatch(r"\d{1,4}h", v) else None),
}


def repondre_dns() -> None:
    """AdGuard répond-il ? Il écoute sur l'adresse du serveur (pas sur 127.0.0.1) : 10 essais sur 30 s."""
    for _ in range(10):
        r = subprocess.run(["dig", "+short", "+time=2", "+tries=1", "@192.168.1.112", "example.com"],
                           capture_output=True, text=True, timeout=10)
        if r.returncode == 0 and r.stdout.strip():
            return
        time.sleep(3)
    raise RuntimeError("AdGuard ne répond pas aux requêtes DNS après le redémarrage")


def a_reglage_adguard(p):
    cle, valeur = p.get("cible", ""), str(p.get("valeur", "")).strip()
    if cle not in REGLAGES_ADGUARD:
        raise ValueError(f"réglage non permis : {cle} (permis : {', '.join(REGLAGES_ADGUARD)})")
    section, nom, controle = REGLAGES_ADGUARD[cle]
    try:
        v = controle(valeur)
    except ValueError:
        v = None
    if v is None:
        raise ValueError(f"valeur refusée pour {cle} : « {valeur} »")
    texte = ADGUARD_CONF.read_text(encoding="utf-8")
    m = re.search(rf"(?ms)^{section}:\n(.*?)(?=^\S)", texte)
    if not m or not re.search(rf"(?m)^  {nom}:", m.group(1)):
        raise RuntimeError(f"{section}.{nom} introuvable dans AdGuardHome.yaml")
    bloc = re.sub(rf"(?m)^(  {nom}:)\s*.*$", rf"\g<1> {v}", m.group(1), count=1)
    sauvegarde = ADGUARD_CONF.with_name(f"AdGuardHome.yaml.avant-friday-{time.strftime('%Y%m%d-%H%M%S')}")
    shutil.copy2(ADGUARD_CONF, sauvegarde)
    ADGUARD_CONF.write_text(texte[:m.start(1)] + bloc + texte[m.end(1):], encoding="utf-8")
    try:
        lancer("docker", "compose", "restart", "adguardhome", delai=180)
        attendre_conteneur("adguardhome")
        repondre_dns()
    except Exception:
        shutil.copy2(sauvegarde, ADGUARD_CONF)                         # retour arrière
        lancer("docker", "compose", "restart", "adguardhome", delai=180, ok=(0, 1))
        raise
    return f"AdGuard : {cle} = {v}, redémarré et répond (ancienne config : {sauvegarde.name})"


ACTIONS = {
    "redemarrer_conteneur":  (a_redemarrer_conteneur, "redémarrer un conteneur (cible = service compose)"),
    "reconstruire_conteneur": (a_reconstruire_conteneur, "reconstruire et relancer un conteneur (cible = service compose)"),
    "redemarrer_unite":      (a_redemarrer_unite, "redémarrer une unité systemd homelab-…"),
    "lancer_unite":          (a_lancer_unite, "lancer une fois un service homelab-….service (script de l'hôte)"),
    "redemarrer_ha":         (a_redemarrer_ha, "redémarrer Home Assistant"),
    "reglage_adguard":       (a_reglage_adguard, "changer un réglage d'AdGuard (cible = " + ", ".join(REGLAGES_ADGUARD)
                              + " ; valeur), puis le redémarrer"),
}


def decrire(p: dict) -> str:
    morceaux = [p["action"]] + [f"{k} = {p[k]}" for k in ("cible", "valeur") if p.get(k)]
    return " · ".join(morceaux)


def controler_action(p: dict) -> None:
    """Paramètres valides (sans rien exécuter) : erreur claire tout de suite plutôt qu'après l'appui de Hugo."""
    nom = p.get("action")
    if nom not in ACTIONS:
        raise ValueError(f"action inconnue : {nom}")
    if nom in ("redemarrer_conteneur", "reconstruire_conteneur"):
        conteneur(p.get("cible", ""))
    elif nom in ("redemarrer_unite", "lancer_unite"):
        unite(p.get("cible", ""), systeme_permis=False)
    elif nom == "reglage_adguard":
        if p.get("cible") not in REGLAGES_ADGUARD:
            raise ValueError(f"réglage non permis : {p.get('cible')}")
        if REGLAGES_ADGUARD[p["cible"]][2](str(p.get("valeur", "")).strip()) is None:
            raise ValueError(f"valeur refusée : {p.get('valeur')}")


def executer_action(att: dict) -> dict:
    """Appelée par mise_en_service.py après « Mettre en service » (type « action »)."""
    p = att.get("action") or {}
    jeton = mes.env().get("JARVIS_HA_TOKEN", "")
    try:
        controler_action(p)
        detail = ACTIONS[p["action"]][0](p)
    except Exception as exc:                                          # noqa: BLE001
        mes.notifier(jeton, "🧠 Friday : action échouée", f"{decrire(p)}\n{str(exc)[:300]}")
        mes.activite(jeton, f"action échouée : {decrire(p)} — {str(exc)[:150]}")
        return {"ok": False, "statut": "action échouée", "detail": str(exc)[:400], "commits": [decrire(p)]}
    mes.notifier(jeton, "🧠 Friday : action faite", f"{decrire(p)}\n{detail}")
    mes.activite(jeton, f"action faite : {decrire(p)} — {detail}")
    return {"ok": True, "statut": "en service", "detail": detail, "commits": [decrire(p)]}


# ── Demandes du conteneur ─────────────────────────────────────────────────────────────────────────────────

def traiter(dem: dict) -> dict:
    ident = str(dem.get("id", ""))
    if not re.fullmatch(r"[0-9a-f]{32}", ident):
        return {"ok": False, "erreur": "demande invalide"}
    if dem.get("type") == "diagnostic":
        nom = dem.get("commande")
        if nom not in DIAGNOSTICS:
            return {"ok": False, "erreur": f"diagnostic inconnu : {nom} (connus : {', '.join(DIAGNOSTICS)})"}
        try:
            sortie = DIAGNOSTICS[nom][0](str(dem.get("cible") or ""), dem.get("lignes"))
        except Exception as exc:                                      # noqa: BLE001
            return {"ok": False, "erreur": nettoyer(str(exc))}
        return {"ok": True, "sortie": nettoyer(sortie) or "(aucune sortie)"}
    if dem.get("type") == "action":
        p = {k: str(dem.get(k) or "")[:200] for k in ("action", "cible", "valeur")}
        try:
            controler_action(p)
        except ValueError as exc:
            return {"ok": False, "erreur": str(exc)}
        raison = str(dem.get("raison") or "").strip()[:400]
        jeton = mes.env().get("JARVIS_HA_TOKEN", "")
        mes.ATTENTE.mkdir(parents=True, exist_ok=True)
        (mes.ATTENTE / f"{ident}.json").write_text(json.dumps({
            "id": ident, "type": "action", "quand": time.time(), "action": p, "branche": "",
            "sujets": [f"Action sur le serveur : {decrire(p)}"], "fichiers": ["(action sur le serveur, pas de code)"],
            "resume": raison}, ensure_ascii=False, indent=1), encoding="utf-8")
        mes.notifier(jeton, "🧠 Friday demande une action sur le serveur",
                     (f"{raison}\n" if raison else "") + f"• {decrire(p)}\n{ACTIONS[p['action']][1]}",
                     actions=[{"action": f"FRIDAY_OK_{ident}", "title": "✅ Faire l'action", "authenticationRequired": True},
                              {"action": f"FRIDAY_NON_{ident}", "title": "Refuser", "destructive": True}],
                     tag=f"friday-{ident}")
        mes.activite(jeton, f"action en attente de Hugo : {decrire(p)}")
        return {"ok": True, "statut": "en attente de Hugo",
                "detail": "notification envoyée à Hugo (et encadré de l'onglet Jarvis) : rien n'est fait avant son appui"}
    return {"ok": False, "erreur": "type de demande inconnu"}


def main() -> int:
    DEMANDES.mkdir(parents=True, exist_ok=True)
    RESULTATS.mkdir(parents=True, exist_ok=True)
    with open(DOSSIER / ".verrou", "w") as v:
        fcntl.flock(v, fcntl.LOCK_EX)
        for f in sorted(DEMANDES.glob("*.json"), key=lambda x: x.stat().st_mtime):
            try:
                dem = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                dem = {}
            f.unlink(missing_ok=True)
            try:
                res = traiter(dem)
            except Exception as exc:                                  # noqa: BLE001
                res = {"ok": False, "erreur": str(exc)[:400]}
            ident = str(dem.get("id", ""))
            if re.fullmatch(r"[0-9a-f]{32}", ident):
                tmp = RESULTATS / f"{ident}.tmp"
                tmp.write_text(json.dumps(res, ensure_ascii=False), encoding="utf-8")
                tmp.chmod(0o644)
                tmp.replace(RESULTATS / f"{ident}.json")
            print(f"{dem.get('type')} {dem.get('commande') or dem.get('action')} {dem.get('cible') or ''} → "
                  f"{'ok' if res.get('ok') else res.get('erreur')}")
        for f in RESULTATS.glob("*.json"):                            # ménage : résultats de plus d'un jour
            if time.time() - f.stat().st_mtime > 86400:
                f.unlink(missing_ok=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
