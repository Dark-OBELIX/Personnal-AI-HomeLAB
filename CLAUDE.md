# CLAUDE.md — reprendre le homelab

Homelab domotique de Hugo (GitHub `Dark-OBELIX`), repo **public** `Personnal-AI-HomeLAB`. Tout est en
**français** : code commenté, README, messages de commit, réponses à Hugo (tutoiement, phrases simples).
Documentation : [`README.md`](README.md) (comment ça marche, comment le remonter) ; erreurs déjà rencontrées
et leurs corrections : [`error.md`](error.md) — **à lire avant de diagnostiquer une panne**, et à compléter
après chaque nouvelle erreur résolue.

## Machines et accès

| Quoi | Valeur |
|---|---|
| Serveur | `serveurhome`, PC i5 7e gén., 8 Go, Debian 13, **root** (pas de sudo), Wi-Fi `wlx70f11c492a66` |
| IP locale / Tailscale | `192.168.1.112` / `100.115.184.5`, tailnet `tail935d3b.ts.net` |
| SSH | `ssh root@192.168.1.112` ; hors maison (partage de connexion) : `ssh -o HostKeyAlias=192.168.1.112 root@100.115.184.5` |
| Repo sur le serveur | `/opt/stacks/homelab` (autres stacks : `/opt/stacks/yuca`, Dockge dans `dockge/`) |
| Clone local (laptop Vador-2) | `/home/hugo/Documents/0_Perso/0_2_Projets_perso/4-HomeLab-Appart/homelab` |
| Home Assistant | `http://192.168.1.112:8123`, `https://serveurhome.tail935d3b.ts.net` ; version épinglée dans `docker-compose.yml` |
| Box | Bbox (Bouygues), `192.168.1.254` / `mabbox.bytel.fr` ; pas de Wi-Fi invité ; DHCP dynamique .100–.200, IP fixes rangées (README « Plan d'adressage ») |
| La Bourgogne | Wi-Fi objets connectés : Pi 3B OpenWrt `pi-bourgogne` `192.168.1.10` (`ssh root@192.168.1.10`, clé), réseau `192.168.20.0/24`, Internet oui, maison bloquée (README) |
| IP fixes | Pi `.10`, bandeau `.20`, ampoules `.21` `.22`, imprimante `.23`, Salon `.24`, Vador-2 `.40`, Skywalker `.41`, Flo `.60–.63` |
| Comptes HA | `Home_hugo` (admin), `Flo` (non admin) ; notifications iPhone : `notify.mobile_app_skywalker` |

Un connecteur MCP Home Assistant (`mcp__home-assistant__*`) est souvent disponible : l'utiliser pour lire des
états (`render_template`), appeler des actions, gérer les intégrations (config flows), pièces et entités.

## Façon de travailler

1. Modifier **dans le clone local**, puis commit + push, puis `git pull` sur le serveur, puis déployer.
   ```bash
   git -c user.name=Hugo -c user.email=hugolaplace33@gmail.com commit -m "Sujet : ce qui change

   Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
   ```
   Style des messages : `Zone : changement` en français (voir `git log`). README dans un commit à part ou le même.
2. **Mettre le README à jour** à chaque changement visible (section du service, tableau barre latérale, versions).
3. **Erreur résolue → une entrée dans `error.md`** (symptôme, cause, correction, comment l'éviter).
4. Vérifier avant d'annoncer : config HA, logs, état des entités. Dire clairement ce qui n'a pas été vérifié
   (ex. rendu visuel : le navigateur intégré n'est pas connecté à HA, Hugo regarde sur son iPhone).

### Commandes courantes (serveur)

```bash
cd /opt/stacks/homelab && git pull
docker exec homeassistant python -m homeassistant --script check_config -c /config   # valider la config HA
docker compose restart homeassistant                                                 # YAML (packages) modifié
docker compose up -d --build <service>                                               # service Python modifié
# Pages (tableaux de bord) : HA ARRÊTÉ pendant l'écriture de .storage
docker compose stop homeassistant && python3 services/navigation/make_navigation.py homeassistant/.storage && docker compose start homeassistant
```

Sauvegarder avant une modification risquée de `.storage` ou de `custom_components` : `/root/sauvegardes-ha/`.

## Architecture

- **Docker Compose** (`docker-compose.yml`) : `homeassistant` (réseau de l'hôte), `mosquitto`, `adguardhome`,
  `wifi-info`, `radar`, `webcam` (go2rtc), `pepito`, `meteo`, `routines`, `zwave-js-ui` ; `postgres` (profil
  `a-venir`) et `assistant` (profil `bot`) pas déployés. **Images épinglées** ; images maison `*:local`
  (`python:3.13-slim`).
- **Services Python** dans `services/<nom>/` : code + `Dockerfile` + `make_dashboard.py` (définit `VIEW`,
  `CARD_URL`, `CARD_VERSION`). Ils parlent à HA par **MQTT avec découverte** (wifi-info, radar), par une
  **API HTTP** appelée par la carte (meteo, routines, pepito, yuca), ou par un **fichier JSON** lu par un
  capteur `command_line` (scripts de l'hôte lancés par timer systemd : `etat`, `sentinelle`, `sauvegarde`).
- Les API maison vérifient la **session HA** de chaque requête (WebSocket `auth/current_user`) ; CORS limité
  aux adresses de HA ; HTTPS via `tailscale serve --bg --https=<port>` (ports 8443–8450 utilisés).
- **Config HA** : `homeassistant/configuration.yaml` + **un package par sujet** dans `homeassistant/packages/`
  (YAML + Jinja2) ; macros partagées dans `homeassistant/custom_templates/` ; cartes maison en JavaScript
  (Web Components) dans `homeassistant/www/*-card.js` ; intégration maison `custom_components/bloqueur_pub`.
- **Pages** : toutes écrites par `services/navigation/make_navigation.py` dans `.storage` : Maison (Maison,
  Salon, Chambre, Cuisine, Salle de bain, Énergie), Perso, Outils, Bureau, Listes, ordre et masquage de la barre latérale, favoris de
  la Vue d'ensemble. **Une modification faite dans l'interface de HA est écrasée** au prochain lancement.
- La **Vue d'ensemble** (panneau `home`, HA ≥ 2026.2) et ses pages de pièces sont générées par HA : on ne
  peut y mettre que des **favoris** (`FAVORIS_ACCUEIL`), pas de cartes.

## Pièges connus (détail dans error.md)

- Nouvelle carte `homeassistant/www/x-card.js` : l'ajouter à la liste blanche de `.gitignore`, et
  **incrémenter `CARD_VERSION`** à chaque modification (sinon le navigateur garde l'ancienne).
- Nouvelle intégration communautaire : `custom_components/<nom>` n'est **pas versionné** (sauf `bloqueur_pub`) ;
  documenter la commande d'installation (tar.gz, `unzip` n'est pas installé). Pas de HACS : intégré à HA
  2026.12 sous le nom Marketplace.
- Le DNS des conteneurs est fixé dans `securite/daemon.json` (Tailscale réécrit celui de l'hôte).
- Une scène HA : `brightness` (0–255) et `color_temp_kelvin`, pas `brightness_pct`.
- Appareil Wi-Fi qui « disparaît » : souvent l'interrupteur mural (ampoules) ou l'imprimante éteinte (7125).
- Clics dans l'interface de la Bbox : cibler par `ref`, jamais par coordonnées après un défilement, et
  relire l'état après rechargement.

## Règles de sécurité (non négociables)

- **Jamais de secret dans Git** (repo public) ni de coordonnées de la maison : `.env` (600) et
  `homeassistant/secrets.yaml` sont hors Git. Hugo tape lui-même mots de passe et jetons (`read -rsp` côté
  serveur) ; ne jamais les saisir ni les afficher.
- **Demander l'accord** avant : réglage de la Bbox, suppression, action destructive, changement au-delà de la
  demande (ex. option « nouveaux appareils » de la Bbox). Tailscale (ACL, compte) : Hugo le fait lui-même.
- Quand Hugo demande une **explication**, expliquer sans coder ni committer.
- Ne pas ouvrir le navigateur pour des mesures sans qu'on le demande.
- Le serveur est un client du Wi-Fi : pare-feu nftables (`securite/pare-feu.nft`) qui bloque tout Internet
  entrant ; rien n'est exposé hors Tailscale.

## En cours / idées en attente (à proposer, pas à faire d'office)

- Révoquer l'ancien jeton du bot Discord Yuca (portail développeur Discord, côté Hugo).
- Imprimante (à son prochain allumage) : remplacer `192.168.1.36` par `192.168.1.40` dans `trusted_clients` de
  `moonraker.conf`, vérifier Moonraker dans HA et le relais 8443 ; puis vérifier les ampoules en `.21`/`.22`.
- Serveur en câble Ethernet sur la Bbox (clé Wi-Fi RTL8188EUS ~10 Mbit/s) : nouvelle MAC → déplacer la réservation
  `.112`, `/etc/network/interfaces`, vérifier HA, Tailscale, bandeau LED (MQTT). Reporté par Hugo le 14/12/2026.
- Maison comme tableau de bord par défaut (réglage par utilisateur ou global : accord de Hugo).
- Test d'exposition de la webcam (v4l2) ; page d'accueil propre à Flo ; AdGuard pour toute la maison
  (réglage Bbox) ; Google Drive pour la sauvegarde avec son propre client OAuth ; Énergie / Linky ; HomePod ;
  dongle Thread (SONOFF ZBDongle-E) + OTBR quand il sera acheté ; bruit IPv6 sur 5353/18555 dans Sentinelle.
