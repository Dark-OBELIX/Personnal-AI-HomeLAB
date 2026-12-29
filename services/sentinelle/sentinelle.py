#!/usr/bin/env python3
"""Sentinelle 🛡️ : veille de sécurité du serveur, pour Home Assistant (onglet Bureau → Sécurité).

Lancé chaque minute par homelab-sentinelle.timer, sur l'hôte (comme services/etat). Lit ce qui s'est
passé depuis le passage précédent et écrit homeassistant/sentinelle.json, lu par HA
(packages/sentinelle.yaml, command_line). Lecture seule : ne bloque rien, ne modifie aucun réglage.

Ce qui est surveillé :
  - ports pièges (pare-feu, securite/pare-feu.nft, préfixe « sentinelle-piege: ») : rien n'écoute sur
    ces ports (Telnet, SMB, RDP, bases de données…). Un appareil qui les essaie balaie le réseau : soit un
    outil lancé exprès, soit un appareil piraté. → alerte
  - Internet vers le serveur (préfixe « sentinelle-internet: », déjà bloqué par le pare-feu) → info
  - SSH : connexions refusées (journal de sshd ; le serveur n'accepte que les clés) → attention, alerte
    si l'adresse n'est pas celle d'un PC connu ou s'il y en a beaucoup
  - Home Assistant : identifiants refusés (journal du conteneur) → attention, alerte à partir de 3
  - DNS (journal des requêtes d'AdGuard Home, lu dans son volume, sans mot de passe) :
      · domaine malveillant demandé (Navigation sécurisée d'AdGuard ou liste « menaces » comme HaGeZi
        Threat Intelligence) → alerte, même si la requête a été bloquée : on sait quel appareil l'a faite
      · beaucoup de noms inexistants (logiciel qui cherche son serveur, « DGA ») → attention
      · beaucoup de sous-domaines longs et différents sous un même domaine (données sorties par le DNS,
        « tunnel DNS ») → attention
    AdGuard écrit son journal par paquets : un événement DNS peut arriver avec du retard ; il porte
    l'heure de la requête. Les objets de La Bourgogne apparaissent tous sous l'adresse du Pi.

Chaque événement porte l'adresse MAC de la source (table des voisins du serveur) ou son nom Tailscale :
HA retrouve l'appareil dans son registre (par MAC, même si l'IP a changé) à l'affichage. Les nouveaux appareils sur
le Wi-Fi sont suivis directement par HA (packages/sentinelle.yaml), à partir du service Info Wi-Fi.

Données : /opt/stacks/homelab/data/sentinelle/etat.json (dernier passage, journal des 200 derniers
événements, numéro du dernier événement).
"""

import base64
import ipaddress
import json
import re
import subprocess
import time
from collections import defaultdict
from datetime import datetime, timedelta
from pathlib import Path

STACK = Path("/opt/stacks/homelab")
SORTIE = STACK / "homeassistant" / "sentinelle.json"
ETAT = STACK / "data" / "sentinelle" / "etat.json"
GARDES = 200             # événements gardés dans le journal
AFFICHES = 40            # événements envoyés à HA
# Vador-2 (MAC Wi-Fi, adresse Tailscale) : un SSH refusé, c'est en général sa clé SSH verrouillée
PC_CONNUS = {"44:a3:bb:54:14:6a", "100.101.248.15"}
BRUIT = {67, 68, 546, 547, 5353, 5355, 1900}   # DHCP, mDNS, LLMNR, SSDP : pas des attaques
# Bruit des appareils de la maison en IPv6 public (ignoré seulement s'il vient de la maison, pas d'Internet) :
# 3702 = WS-Discovery (Windows, imprimantes), 18555 = annonces d'un appareil de la maison (vu 21 fois en déc. 2026)
BRUIT_MAISON6 = {3702, 18555}
PORTS = {21: "FTP", 23: "Telnet", 25: "SMTP", 110: "POP3", 135: "RPC Windows", 139: "NetBIOS",
         445: "SMB (partage Windows)", 1433: "SQL Server", 3306: "MySQL", 3389: "Bureau à distance",
         5900: "VNC", 6379: "Redis", 8080: "HTTP alternatif", 8888: "HTTP alternatif",
         9200: "Elasticsearch", 27017: "MongoDB"}

# DNS : AdGuard Home (docker-compose.yml, service adguardhome)
ADGUARD_CONF = STACK / "adguardhome" / "conf" / "AdGuardHome.yaml"   # lu pour les noms des listes seulement
ADGUARD_VOLUME = "homelab_adguard_work"                               # journal : data/querylog.json
LECTURE_MAX = 20_000_000      # octets du journal lus au plus par passage (rattrapage après une coupure)
DEPART = 2_000_000            # premier passage : on part de la fin du journal
LISTES_MENACES = re.compile(r"(?i)/tif[.\-]|threat|malware|phishing|scam|menace")
PI_BOURGOGNE = {"192.168.1.10", "192.168.1.11"}
NXDOMAIN_MIN, NXDOMAIN_PART = 40, 0.25          # noms inexistants différents, part des requêtes du client
TUNNEL_MIN, TUNNEL_LABEL = 30, 30               # sous-domaines différents, longueur du 1er morceau
DNS_RAPPEL = 6 * 3600         # même alerte DNS (appareil + domaine, ou appareil + type) pas répétée avant 6 h
# noms qui ne sont pas des attaques : réseau local, recherches inverses, antivirus qui interrogent par le DNS
DNS_IGNORES = (".arpa", ".lan", ".local", ".home", ".internal", ".ts.net", ".bbox", "sophosxl.net",
               "avqs.mcafee.com", ".e5.sk", "spamhaus.org", "senderbase.org")


def run(*cmd: str) -> str:
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=60).stdout
    except Exception:
        return ""


def lire_etat() -> dict:
    try:
        return json.loads(ETAT.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}


def ecrire(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tmp.replace(path)


def heure(ts: float) -> str:
    return datetime.fromtimestamp(ts).astimezone().isoformat(timespec="seconds")


# ── Sources ────────────────────────────────────────────────────────────────

def pare_feu(depuis: float, jusqua: float) -> list[dict]:
    """Paquets notés par le pare-feu, regroupés par adresse source."""
    texte = run("journalctl", "-k", "-o", "short-unix", "--no-pager", "-g", "sentinelle-",
                "--since", f"@{depuis:.0f}", "--until", f"@{jusqua:.0f}")
    pieges, internet, maison6 = defaultdict(set), defaultdict(set), defaultdict(set)
    prefixes = prefixes_ipv6()
    for ligne in texte.splitlines():
        src = re.search(r"\bSRC=(\S+)", ligne)
        dst = re.search(r"\bDST=(\S+)", ligne)
        port = re.search(r"\bDPT=(\d+)", ligne)
        if not src:
            continue
        if dst and (dst.group(1).lower().startswith("ff") or dst.group(1) == "255.255.255.255"
                    or ipaddress.ip_address(dst.group(1)).is_multicast):
            continue   # envoyé à un groupe (multicast, broadcast) : annonce sur le réseau, pas vers le serveur
        if "sentinelle-internet" in ligne and (src.group(1) == "0.0.0.0" or (port and int(port.group(1)) in BRUIT)):
            continue   # bruit normal du réseau : demandes DHCP, annonces mDNS
        if "sentinelle-piege" in ligne:
            cible = pieges
        elif any(ipaddress.ip_address(src.group(1)) in p for p in prefixes if ":" in src.group(1)):
            if port and int(port.group(1)) in BRUIT_MAISON6:
                continue      # découverte d'appareils entre machines de la maison
            cible = maison6   # appareil de la maison qui parle au serveur par son adresse IPv6 publique
        else:
            cible = internet
        cible[src.group(1)].add(int(port.group(1)) if port else 0)
    ev = []
    for ip, ports in pieges.items():
        noms = ", ".join(f"{p} ({PORTS[p]})" if p in PORTS else str(p) for p in sorted(ports))
        ev.append({"type": "Balayage de ports", "gravite": "alerte", "source": ip,
                   "detail": f"a essayé {len(ports)} port(s) fermé(s) du serveur : {noms}"})
    for ip, ports in maison6.items():
        ev.append({"type": "IPv6 de la maison", "gravite": "info", "source": ip,
                   "detail": "appareil de la maison, bloqué par le pare-feu en IPv6 public "
                             f"(port(s) {', '.join(str(p) for p in sorted(ports))})"})
    for ip, ports in internet.items():
        ev.append({"type": "Internet → serveur", "gravite": "info", "source": ip,
                   "detail": f"bloqué par le pare-feu (port(s) {', '.join(str(p) for p in sorted(ports))})"})
    return ev


def ssh(depuis: float, jusqua: float) -> list[dict]:
    texte = run("journalctl", "-u", "ssh", "-o", "cat", "--no-pager",
                "--since", f"@{depuis:.0f}", "--until", f"@{jusqua:.0f}")
    essais, comptes = defaultdict(int), defaultdict(set)
    for ligne in texte.splitlines():
        m = (re.search(r"Invalid user (\S*) from (\S+)", ligne)
             or re.search(r"Failed \S+ for (?:invalid user )?(\S+) from (\S+)", ligne)
             or re.search(r"Connection closed by authenticating user (\S+) (\S+)", ligne)
             or re.search(r"maximum authentication attempts exceeded for (?:invalid user )?(\S+) from (\S+)", ligne))
        if m:
            essais[m.group(2)] += 1
            comptes[m.group(2)].add(m.group(1))
    ev = []
    for ip, n in essais.items():
        connu = ip in PC_CONNUS or macs_voisins().get(ip) in PC_CONNUS
        gravite = "info" if connu and n < 5 else ("attention" if n < 5 and ip.startswith(("192.168.", "100.")) else "alerte")
        detail = f"{n} connexion(s) refusée(s), compte(s) {', '.join(sorted(comptes[ip]))}"
        if connu:
            detail += " (ton PC : clé SSH verrouillée ?)"
        ev.append({"type": "SSH refusé", "gravite": gravite, "source": ip, "detail": detail})
    return ev


def home_assistant(depuis: float, jusqua: float) -> list[dict]:
    try:   # HA écrit son journal sur les deux sorties
        r = subprocess.run(["docker", "logs", "--since", f"{depuis:.0f}", "--until", f"{jusqua:.0f}",
                            "homeassistant"], capture_output=True, text=True, timeout=60)
        texte = r.stdout + r.stderr
    except Exception:
        texte = ""
    essais = defaultdict(int)
    for ligne in texte.splitlines():
        m = re.search(r"invalid authentication from (\S+)(?: \((\S+)\))?", ligne)
        if m:
            essais[m.group(2) or m.group(1)] += 1
    ev = []
    for ip, n in essais.items():
        note = " (par Tailscale : l'adresse d'origine n'est pas connue)" if ip.startswith("127.") or ip == "::1" else ""
        ev.append({"type": "Connexion HA refusée", "gravite": "alerte" if n >= 3 else "attention",
                   "source": ip, "detail": f"{n} identifiant(s) ou jeton(s) refusé(s){note}"})
    return ev


def listes_menaces() -> dict[int, str]:
    """Numéro → nom des listes de filtrage d'AdGuard consacrées aux menaces (d'après leur nom ou adresse)."""
    try:
        texte = ADGUARD_CONF.read_text(encoding="utf-8")
    except OSError:
        return {}
    m = re.search(r"^filters:\n((?:[ \-].*\n?)*)", texte, re.M)
    res = {}
    for item in re.split(r"^\s*- ", m.group(1), flags=re.M) if m else []:
        url = re.search(r"\burl:\s*(\S+)", item)
        nom = re.search(r"\bname:\s*(.+)", item)
        num = re.search(r"\bid:\s*(\d+)", item)
        nom = nom.group(1).strip().strip("'\"") if nom else ""
        if num and LISTES_MENACES.search(f"{url.group(1) if url else ''} {nom}"):
            res[int(num.group(1))] = nom or f"liste {num.group(1)}"
    return res


def lire_lignes(f: Path, pos: int) -> tuple[list[dict], int]:
    """Lignes complètes du journal (JSON, une requête par ligne) à partir de pos ; nouvelle position."""
    try:
        with f.open("rb") as h:
            h.seek(pos)
            data = h.read(LECTURE_MAX)
    except OSError:
        return [], pos
    coupe = data.rfind(b"\n")
    if coupe < 0:
        return [], pos
    res = []
    for ligne in data[:coupe].split(b"\n"):
        try:
            d = json.loads(ligne)
        except ValueError:
            continue          # ligne coupée (premier passage) ou abîmée
        if isinstance(d, dict):
            res.append(d)
    return res, pos + coupe + 1


def journal_dns(suivi: dict, depuis: float) -> tuple[list[dict], dict]:
    """Nouvelles requêtes du journal d'AdGuard depuis le passage précédent (suivi : inode et position)."""
    racine = run("docker", "volume", "inspect", ADGUARD_VOLUME, "--format", "{{ .Mountpoint }}").strip()
    f = Path(racine or "/nonexistent") / "data" / "querylog.json"
    try:
        st = f.stat()
    except OSError:   # on garde la position : rien n'est perdu si le journal revient
        return [], {**suivi, "etat": "journal d'AdGuard introuvable (journal des requêtes coupé ?)"}
    entrees = []
    if suivi.get("inode") is None:                   # premier passage : la fin seulement, la dernière heure
        pos = max(0, st.st_size - DEPART)
    elif suivi["inode"] != st.st_ino:                # AdGuard a tourné le journal (ancien → querylog.json.1)
        ancien = f.with_name("querylog.json.1")
        try:
            if ancien.stat().st_ino == suivi["inode"]:
                entrees, _ = lire_lignes(ancien, suivi.get("position", 0))
        except OSError:
            pass
        pos = 0
    else:
        pos = suivi.get("position", 0)
        if pos > st.st_size:                         # journal vidé (Effacer le journal) : on reprend au début
            pos = 0
    nouvelles, pos = lire_lignes(f, pos)
    entrees += nouvelles
    if suivi.get("inode") is None:
        entrees = [e for e in entrees if (date_dns(e) or 0) >= depuis]
    etat = {"etat": "ok", "inode": st.st_ino, "position": pos,
            "derniere_requete": suivi.get("derniere_requete")}
    dates = [d for d in map(date_dns, entrees) if d]
    if dates:
        etat["derniere_requete"] = heure(max(dates))
    return entrees, etat


def date_dns(e: dict) -> float | None:
    """Heure d'une requête (« T » : RFC 3339 à la nanoseconde, ramenée à la microseconde)."""
    t = re.sub(r"(\.\d{6})\d+", r"\1", str(e.get("T", ""))).replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(t).timestamp()
    except ValueError:
        return None


def rcode(e: dict) -> int | None:
    """Code de la réponse DNS (3 = NXDOMAIN, nom inexistant), lu dans l'en-tête de la réponse gardée."""
    try:
        r = base64.b64decode(e.get("Answer") or "")
    except (ValueError, TypeError):
        return None
    return r[3] & 0x0F if len(r) >= 4 else None


def domaine_parent(nom: str) -> str:
    morceaux = nom.split(".")
    n = 3 if len(morceaux) >= 3 and len(morceaux[-2]) <= 3 and len(morceaux[-1]) == 2 else 2   # co.uk, com.fr…
    return ".".join(morceaux[-n:])


def dns(entrees: list[dict], vus: dict[str, float]) -> list[dict]:
    """Requêtes DNS : domaines malveillants, noms inexistants en masse, tunnel DNS. Regroupées par appareil.
    vus : clé → heure de la dernière alerte (mis à jour ici), pour ne pas répéter la même toutes les minutes."""
    maintenant = time.time()
    for k in [k for k, t in vus.items() if maintenant - t > DNS_RAPPEL]:
        del vus[k]

    def nouveau(cle: str) -> bool:
        if cle in vus:
            return False
        vus[cle] = maintenant
        return True

    menaces = listes_menaces()
    malveillants, listes = defaultdict(set), defaultdict(set)
    total, nx = defaultdict(int), defaultdict(set)
    longs = defaultdict(lambda: defaultdict(set))
    premiere = {}
    for e in entrees:
        ip, nom = str(e.get("IP") or ""), str(e.get("QH") or "").rstrip(".").lower()
        if not ip or not nom:
            continue
        r = e.get("Result") or {}
        raison = r.get("Reason")
        regles = r.get("Rules") or []
        par_liste = [menaces[x.get("FilterListID")] for x in regles
                     if isinstance(x, dict) and x.get("FilterListID") in menaces]
        if raison in (4, "FilteredSafeBrowsing") or (raison in (3, "FilteredBlackList", "FilteredBlockList") and par_liste):
            malveillants[ip].add(nom)
            listes[ip].update(par_liste or ["Navigation sécurisée"])
            premiere.setdefault(ip, date_dns(e))
            continue
        if nom.endswith(DNS_IGNORES) or "." not in nom:
            continue          # réseau local, antivirus ; nom sans point : sondes aléatoires de Chrome
        total[ip] += 1
        if not r.get("IsFiltered") and rcode(e) == 3:
            nx[ip].add(nom)
        tete = nom.split(".")[0]
        if len(tete) >= TUNNEL_LABEL and re.search(r"\d", tete) and re.search(r"[a-z]", tete):
            longs[ip][domaine_parent(nom)].add(tete)

    ev = []
    for ip, noms in malveillants.items():
        liste = sorted(n for n in noms if nouveau(f"{ip} {n}"))
        if not liste:
            continue
        ev.append({"type": "Domaine malveillant", "gravite": "alerte", "source": ip, "date_requete": premiere.get(ip),
                   "detail": f"a demandé {len(liste)} domaine(s) dangereux, bloqué(s) par AdGuard "
                             f"({', '.join(sorted(listes[ip]))}) : {', '.join(liste[:5])}"
                             + (" …" if len(liste) > 5 else "")})
    for ip, noms in nx.items():
        if len(noms) >= NXDOMAIN_MIN and len(noms) >= NXDOMAIN_PART * total[ip] and nouveau(f"{ip} nxdomain"):
            exemples = ", ".join(sorted(noms)[:3])
            ev.append({"type": "DNS : noms inexistants", "gravite": "attention", "source": ip,
                       "detail": f"{len(noms)} noms inexistants sur {total[ip]} requêtes (logiciel qui "
                                 f"cherche son serveur ?) : {exemples} …"})
    for ip, parents in longs.items():
        for parent, tetes in parents.items():
            if len(tetes) >= TUNNEL_MIN and nouveau(f"{ip} tunnel {parent}"):
                ev.append({"type": "DNS : tunnel possible", "gravite": "attention", "source": ip,
                           "detail": f"{len(tetes)} sous-domaines longs et différents sous {parent} "
                                     "(données envoyées par le DNS ?)"})
    for e in ev:
        if e["source"] in PI_BOURGOGNE:
            e["detail"] += " — un objet de La Bourgogne (derrière le Pi)"
    return ev


def prefixes_ipv6() -> list:
    """Réseaux IPv6 publics (/64) du serveur : ceux de la maison, donnés par la Bbox."""
    res = []
    for ligne in run("ip", "-6", "-o", "addr", "show", "scope", "global").splitlines():
        m = re.search(r"inet6 ([0-9a-f:]+)/(\d+)", ligne)
        if m and not m.group(1).startswith(("fd", "fc")):
            res.append(ipaddress.ip_network(f"{m.group(1)}/64", strict=False))
    return res


def macs_voisins() -> dict[str, str]:
    """Adresse IP (v4 ou v6) → adresse MAC, d'après la table des voisins du serveur (ARP, NDP)."""
    res = {}
    for ligne in run("ip", "neigh", "show").splitlines():
        m = re.match(r"(\S+) dev \S+ lladdr ([0-9a-f:]{17})", ligne)
        if m:
            res[m.group(1)] = m.group(2)
    return res


def noms_tailscale() -> dict[str, str]:
    """Adresse Tailscale → nom de l'appareil (les appareils de la Bbox sont nommés par HA)."""
    try:
        d = json.loads(run("tailscale", "status", "--json") or "{}")
    except json.JSONDecodeError:
        return {}
    noms = {}
    for p in [d.get("Self", {})] + list((d.get("Peer") or {}).values()):
        nom = (p.get("DNSName") or "").split(".")[0] or p.get("HostName", "")
        for ip in p.get("TailscaleIPs") or []:
            noms[ip] = f"{nom} (Tailscale)" if nom else "appareil partagé (Tailscale)"
    return noms


# ── Passage ────────────────────────────────────────────────────────────────

def main() -> None:
    etat = lire_etat()
    maintenant = time.time()
    # premier passage : on ne remonte pas au-delà d'une heure ; après une coupure, au plus 24 h
    depuis = max(etat.get("dernier_passage", maintenant - 3600), maintenant - 86400)
    jusqua = maintenant - 2   # laisse aux journaux le temps d'écrire les dernières lignes

    requetes, suivi_dns = journal_dns(etat.get("dns", {}), depuis)
    suivi_dns["vus"] = etat.get("dns", {}).get("vus", {})
    nouveaux = (pare_feu(depuis, jusqua) + ssh(depuis, jusqua) + home_assistant(depuis, jusqua)
                + dns(requetes, suivi_dns["vus"]))
    # identité de la source : adresse MAC (réseau local, même si l'IP change) ou nom Tailscale
    ts = noms_tailscale() if any(e["source"].startswith(("100.", "fd7a:")) for e in nouveaux) else {}
    voisins = macs_voisins() if nouveaux else {}
    for e in nouveaux:
        if e["source"] in ts:
            e["nom"] = ts[e["source"]]
            e["hote"] = ts[e["source"]].split(" ")[0]
        elif e["source"] in voisins:
            e["mac"] = voisins[e["source"]]
    journal = etat.get("journal", [])
    dernier_id = etat.get("dernier_id", 0)
    for e in nouveaux:
        dernier_id += 1
        quand = e.pop("date_requete", None) or jusqua   # DNS : heure de la requête (journal écrit en retard)
        journal.insert(0, {"id": dernier_id, "date": heure(quand), **e})
    journal = journal[:GARDES]

    ecrire(ETAT, {"dernier_passage": jusqua, "dernier_id": dernier_id, "journal": journal, "dns": suivi_dns})

    limite = datetime.now().astimezone() - timedelta(hours=24)
    jour = [e for e in journal if datetime.fromisoformat(e["date"]) >= limite]
    ecrire(SORTIE, {
        "maj": heure(maintenant),
        "dernier_id": dernier_id,
        "evenements_24h": len(jour),
        "alertes_24h": sum(e["gravite"] == "alerte" for e in jour),
        "attention_24h": sum(e["gravite"] == "attention" for e in jour),
        "evenements": journal[:AFFICHES],
        "dns": {"etat": suivi_dns["etat"], "derniere_requete": suivi_dns.get("derniere_requete")},
    })


if __name__ == "__main__":
    main()
