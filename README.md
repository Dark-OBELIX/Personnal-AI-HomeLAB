# Personnal-AI-HomeLAB

Serveur personnel auto-hébergé sur un PC i5 (7e gén., 8 Go, sans GPU), sous Debian 13 :
Home Assistant, des services maison (météo, routines, Yuca…), une base nutrition et hydratation,
et un bot Discord comme interface pour Hugo et Flo. Accès à distance via Tailscale.

## Services

| Service | Rôle | Exposé |
|---|---|---|
| `homeassistant` | Domotique, réseau de l'hôte (mDNS, ESPHome, Matter) | réseau local :8123 et `tailscale serve` (TCP) |
| `mosquitto` | Broker MQTT (bandeau LED, objets ESP32), avec mot de passe | réseau local :1883 |
| `adguardhome` | Blocage des publicités et pisteurs par DNS, pour les appareils Tailscale | DNS :53 (192.168.1.112 et IP Tailscale), administration `127.0.0.1:3003` via `tailscale serve` (HTTPS :8450) |
| `postgres` | Repas, eau, poids, données Garmin | non exposé |
| `assistant` | Bot Discord (profil `bot`, code à venir) | aucun port, connexion sortante vers Discord |
| `dockge` | Interface web des stacks Docker Compose (stack à part, `dockge/compose.yaml`) | `127.0.0.1:5001`, via `tailscale serve` (HTTPS :5001) |
| `routines` | Suivi mensuel des routines, un tableau par mois et par utilisateur (SQLite) | `:8098` (réseau local) et `tailscale serve` (HTTPS :8447), sessions HA seulement |
| `meteo` | Météo très locale : pluie dans l'heure (5 min), AROME 15 min, 10 jours, vigilance, radar | `:8097` (réseau local, prévisions publiques) et `tailscale serve` (HTTPS :8446) |
| `zwave-js-ui` | Z-Wave : clé Aeotec Z-Stick Gen5 (USB 2) → Z-Wave JS UI → intégration Z-Wave de HA | interface `127.0.0.1:8091` via `tailscale serve` (HTTPS :8449), serveur HA `127.0.0.1:3000` |
| `pepito` | Pépito 🍪 : enregistreur audio du micro (téléphone, PC) → MP3 nommé par date et heure de début | `127.0.0.1:8096`, via `tailscale serve` (HTTPS :8445), sessions HA seulement |
| `webcam` | go2rtc : webcam USB (Sony CEVCECM) → H.264 encodé par le GPU Intel → caméra Home Assistant | `127.0.0.1:1984` (API, image fixe) et `127.0.0.1:8554` (RTSP), local seulement |
| `radar` | Service Python : avions à moins de 20 km de la maison (API publique adsb.lol) → MQTT → page « Radar » de HA | aucun port, connexion sortante vers api.adsb.lol |
| `wifi-info` | Service Python : appareils connectés à la Bbox → MQTT → Home Assistant (page « Info Wi-Fi ») | aucun port, lecture de l'API locale de la Bbox |
| `yuca-api` | Yuca Maison : API de la page « Yuca » de HA, score des produits par code-barres et OCR (repo [YUCA](https://github.com/Dark-OBELIX/YUCA), stack `/opt/stacks/yuca` ; bot Discord retiré le 7/12/2026) | 8099 (réseau local), 8448 en HTTPS via Tailscale |
| `yuca-api` | API de la page « Yuca » 🥕 (même image et même base que le bot, stack `/opt/stacks/yuca`) | `:8099` (réseau local) et `tailscale serve` (HTTPS :8448), sessions HA seulement |
| Sentinelle 🛡️ | Veille de sécurité : ports pièges, Internet bloqué, SSH et connexions HA refusés, nouveaux appareils Wi-Fi → onglet Bureau → Sécurité (script de l'hôte, `homelab-sentinelle.timer`) | aucun port |

> Pare-feu (`securite/pare-feu.nft`) : seuls le réseau local, Tailscale et les conteneurs joignent le serveur ;
> tout ce qui vient d'Internet (IPv6 public compris) est bloqué, y compris vers les ports publiés par Docker.

## État actuel (5 décembre 2026)

| Élément | État |
|---|---|
| Debian 13.8, session `root`, accès SSH par clé | ✅ |
| Wi-Fi (clé USB), IP `192.168.1.112` | ✅ (réservée dans la Bbox le 6/12/2026) |
| Docker et Docker Compose (dépôt officiel) | ✅ |
| Tailscale (dépôt officiel), machine `serveurhome` | ✅ (expiration de clé désactivée, règle d'accès Tailscale appliquée le 6/12/2026) |
| Home Assistant 2026.12 (conteneur) + accès `tailscale serve` | ✅ (compte et configuration à refaire) |
| Dockge (interface Docker), accès Tailscale uniquement | ✅ |
| Yuca Maison (stack `yuca`) : page HA + API, bot Discord retiré | ✅ |
| Yuca 🥕 : page « Yuca » dans HA (scan, ajout de produits, base partagée avec le bot) | ✅ |
| Info Wi-Fi : service `wifi-info` + page dans la barre latérale de HA | ✅ |
| Radar : service `radar` + page « Radar » (affichage radar ou carte) | ✅ |
| Pépito 🍪 : enregistreur audio (service `pepito` + page « Pépito »), un dossier par utilisateur | ✅ |
| Météo : service `meteo` + page « Météo » (📍 Ici / 🏠 Maison) | ✅ |
| Routines : service `routines` + page « Routines » (SQLite, par utilisateur) | ✅ |
| Google Agenda : calendrier, rappels 30 min avant, résumé du matin | ✅ |
| Trajets : alerte 10 min avant de partir (TomTom, trafic en direct) | ✅ |
| Onebreak : mails de réservation → agenda Sport (IMAP Gmail), mail lu et supprimé | ✅ |
| Tickets resto : solde calculé par HA (Apple Pay via Raccourcis, dépense carte, recharge) | ✅ |
| Z-Wave : clé Z-Stick Gen5 + prise Fibaro Wall Plug (nœud 3, mesure et commande) | ✅ |
| Siri / HomeKit : pont HomeKit appairé (bandeau ; commandes Routines mises de côté) | ✅ |
| Imprimante 3D Neptune 4 Pro : Wi-Fi (antenne USB), Fluidd via Tailscale, intégration Moonraker dans HA | ✅ (IP `.197` réservée dans la Bbox) |
| Disque dur 1 To : ancien Ubuntu effacé (remplissage par des zéros) | ✅ (formaté en ext4, monté sur `/mnt/hdd`) |
| Sauvegardes : chaque nuit à 2 h sur le disque dur + Google Drive chiffré (30 jours), redémarrage le dimanche | ✅ |
| Mosquitto (broker MQTT, mot de passe) | ✅ |
| Bandeau LED : firmware v2 flashé en USB (`led-chambre.local`, 192.168.1.9), connecté à MQTT | ✅ (presets à recréer) |
| Home Assistant : intégration MQTT et carte `led-strip-card` | à faire dans l'interface |
| Pare-feu nftables, SSH par clé uniquement, mises à jour de sécurité automatiques | ✅ |
| AdGuard Home (blocage des pubs pour les appareils Tailscale) | ✅ |
| PostgreSQL | à redéployer (Ollama retiré le 6/12/2026) |

## Installation du serveur (Debian 13)

Le serveur a été réinstallé sous **Debian 13.8** (image *netinst* officielle), sans interface graphique.
On travaille directement en **`root`** : `sudo` n'est pas installé, les commandes de ce README
s'écrivent donc sans `sudo`.

### 1. Wi-Fi (clé USB)

L'installation s'est faite sans réseau : les outils Wi-Fi ont été installés depuis une clé USB
(`wpasupplicant`, `iw` et leurs dépendances, téléchargés sur un autre PC).

```bash
ip -br link                                   # l'interface Wi-Fi : wlx70f11c492a66
wpa_passphrase "NomDuWifi"                    # tape le mot de passe → ligne psk=<64 caractères>
nano /etc/network/interfaces
```

```
allow-hotplug wlx70f11c492a66
iface wlx70f11c492a66 inet dhcp
    wpa-ssid "NomDuWifi"
    wpa-psk <la clé psk de 64 caractères>
```

```bash
chmod 600 /etc/network/interfaces             # le fichier contient la clé Wi-Fi
ifup wlx70f11c492a66
```

Sources de paquets officielles (l'installation hors ligne n'avait gardé que la clé USB) :

```bash
printf 'deb http://deb.debian.org/debian trixie main contrib non-free-firmware\ndeb http://deb.debian.org/debian trixie-updates main contrib non-free-firmware\ndeb http://security.debian.org/debian-security trixie-security main contrib non-free-firmware\n' > /etc/apt/sources.list
apt update && apt upgrade -y
```

> **IP fixe** : le serveur est en `192.168.1.112`. Réserver ce bail dans la Bbox pour l'adresse MAC
> de la clé Wi-Fi (`ip link show wlx70f11c492a66`). Le Wi-Fi suffit, mais un câble Ethernet (`enp1s0`)
> serait plus fiable, surtout si le serveur devient le DNS de la maison (AdGuard Home).

### 2. Accès SSH par clé

Debian refuse la connexion `root` par mot de passe en SSH : on autorise la clé publiée sur GitHub.

```bash
apt install -y openssh-server curl
mkdir -p /root/.ssh && chmod 700 /root/.ssh
curl -fsSL https://github.com/Dark-OBELIX.keys >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

Ensuite, depuis le PC : `ssh root@192.168.1.112`. L'écran et le clavier ne sont plus nécessaires
(redémarrage testé : Wi-Fi et SSH reviennent seuls en moins d'une minute).

### 3. Docker (dépôt officiel)

```bash
apt install -y ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
printf 'Types: deb\nURIs: https://download.docker.com/linux/debian\nSuites: trixie\nComponents: stable\nSigned-By: /etc/apt/keyrings/docker.asc\n' > /etc/apt/sources.list.d/docker.sources
apt update && apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker run --rm hello-world
```

### 4. Tailscale (dépôt officiel)

```bash
curl -fsSL https://pkgs.tailscale.com/stable/debian/trixie.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL https://pkgs.tailscale.com/stable/debian/trixie.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list
apt update && apt install -y tailscale
tailscale up --hostname=serveurhome          # ouvrir le lien affiché et se connecter
```

Dans la console Tailscale :
- **Machines** : supprimer l'ancienne machine `serveurhome` (installation Ubuntu) si elle existe encore,
  sinon la nouvelle s'appelle `serveurhome-1` ; puis **Disable key expiry** sur la nouvelle ;
- **DNS** : **MagicDNS** et **HTTPS Certificates** activés.

### 5. Pare-feu et durcissement

Voir la section [Sécurité](#sécurité) : pare-feu nftables (`securite/pare-feu.nft`), SSH par clé
uniquement, mises à jour de sécurité automatiques.

### 6. Disque dur 1 To (données de l'ancien serveur effacées)

Le serveur a deux disques : le **SSD Samsung 128 Go** (`sda`, système et Docker) et un
**disque dur Seagate 1 To** (`sdb`), qui contenait l'ancien Ubuntu. Il a été effacé entièrement
(remplissage par des zéros, environ 2 h : les anciennes données ne sont plus récupérables),
puis formaté en ext4 et monté sur `/mnt/hdd`. Il servira de copie de redondance du SSD.

```bash
D=/dev/disk/by-id/ata-ST1000VX000-1CU162_S1DJJTWJ    # chemin stable : sda/sdb peuvent s'inverser
wipefs -a $D
systemd-run --unit=effacement-hdd dd if=/dev/zero of=$D bs=16M oflag=direct status=progress
journalctl -fu effacement-hdd                         # suivre ; « No space left on device » = terminé
parted -s $D mklabel gpt mkpart hdd ext4 0% 100%
mkfs.ext4 -L hdd ${D}-part1
mkdir -p /mnt/hdd
echo "LABEL=hdd /mnt/hdd ext4 defaults,nofail,x-systemd.device-timeout=10s 0 2" >> /etc/fstab
systemctl daemon-reload && mount /mnt/hdd
```

`nofail` : si le disque dur tombe en panne, le serveur démarre quand même.

## Démarrage

Les stacks Docker sont rangées dans `/opt/stacks` (dossier lu par Dockge). Le lien `~/homelab`
pointe vers la stack principale, pour que les commandes de ce README restent valables.

```bash
mkdir -p /opt/stacks
git clone https://github.com/Dark-OBELIX/Personnal-AI-HomeLAB.git /opt/stacks/homelab
ln -s /opt/stacks/homelab ~/homelab && cd ~/homelab
cp .env.example .env && chmod 600 .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
sed -i "s|^MQTT_PASSWORD=.*|MQTT_PASSWORD=$(openssl rand -hex 16)|" .env
docker compose up -d homeassistant   # pour l'instant : Home Assistant seul
docker compose ps
```

Home Assistant : `http://192.168.1.112:8123` (premier démarrage : création du compte, 1 à 2 minutes).
Plus tard, toute la pile : `docker compose up -d` (5 services : running / healthy).

## Interface Docker (Dockge)

[Dockge](https://github.com/louislam/dockge) affiche et pilote les stacks Docker Compose : démarrer,
arrêter, mettre à jour les images, lire les logs, ouvrir un terminal dans un conteneur, modifier le
fichier compose. Il travaille **directement sur les fichiers de `/opt/stacks`** : une modification
faite dans l'interface apparaît dans `git status` et se versionne comme le reste.

Il tourne dans sa propre stack (`dockge/compose.yaml`), pour ne pas se couper lui-même quand on
redémarre la stack `homelab`.

```bash
cd ~/homelab/dockge && docker compose up -d
tailscale serve --bg --https=5001 http://127.0.0.1:5001
```

- Adresse : `https://serveurhome.<tailnet>.ts.net:5001`, **uniquement depuis un appareil Tailscale**.
  Dockge accède au socket Docker, ce qui revient aux droits root sur le serveur : il n'est jamais
  publié sur le réseau local.
- Premier accès : créer le compte administrateur (mot de passe solide, dans ton gestionnaire).
- La stack `homelab` apparaît dans la liste. Les conteneurs lancés hors de `/opt/stacks` s'affichent
  aussi, mais ne sont pas modifiables.
- Après une modification dans Dockge : `cd ~/homelab && git diff` puis commit, ou `git checkout`
  pour annuler.

## Info Wi-Fi (service Python maison)

Une page **« Info Wi-Fi »** dans la barre latérale de Home Assistant liste les appareils connectés
au réseau : nom, IP, Wi-Fi 2,4/5 GHz ou câble, signal, débit, date de première connexion.
Compteurs et graphique sur 24 h en tête de page.

```
services/wifi-info (conteneur Python)  →  MQTT  →  Home Assistant  →  tableau de bord « Info Wi-Fi »
   lit l'API locale de la Bbox, toutes les 60 s     entités créées par découverte automatique
```

| Entité | Contenu |
|---|---|
| `sensor.wifi_appareils` | nombre d'appareils connectés (historique conservé) |
| `sensor.wifi_appareils_wifi`, `sensor.wifi_appareils_filaires` | répartition Wi-Fi / câble |
| `sensor.wifi_liste` | même nombre, avec la liste détaillée en attribut `appareils` (**exclue de l'historique** dans `configuration.yaml` : elle change à chaque relevé) |
| `binary_sensor.wifi_bbox` | la Bbox répond-elle ? attribut `message` en cas d'erreur |

Le service est en **lecture seule** : il ne modifie aucun réglage de la box. Les appareils que la box
garde « actifs » avec le lien `Offline` (bail DHCP encore valide, appareil parti) sont ignorés.

### Mise en place

1. **Mot de passe administrateur de la Bbox** dans `.env`, saisi sans l'afficher (depuis le PC) :
   ```bash
   ssh -t root@192.168.1.112 'read -rsp "Mot de passe Bbox : " P; echo; sed -i "/^BBOX_PASSWORD=/d" /opt/stacks/homelab/.env; echo "BBOX_PASSWORD='"'"'$P'"'"'" >> /opt/stacks/homelab/.env; unset P; cd /opt/stacks/homelab && docker compose up -d wifi-info'
   ```
   Le mot de passe ne doit pas contenir d'apostrophe. Après un mot de passe refusé, le service attend
   15 minutes avant de réessayer (la Bbox bloque après plusieurs échecs).
2. **Service** : `docker compose up -d --build wifi-info`, puis `docker logs wifi-info`
   (« 13 appareils connectés (13 en Wi-Fi) »).
3. **Page Home Assistant** (Home Assistant arrêté pendant l'écriture) :
   ```bash
   cd /opt/stacks/homelab
   docker compose stop homeassistant
   python3 services/navigation/make_navigation.py homeassistant/.storage   # pages « Outils » et « Bureau »
   docker compose start homeassistant
   ```
4. **Ordre de la barre latérale** : appui long sur « Home Assistant » en haut de la barre latérale
   (ou profil → *Modifier la barre latérale*), puis glisser « Info Wi-Fi » sous « Listes de tâches ».
   Ce réglage est propre à chaque navigateur ou appareil.

> Réseau : le réseau Docker est en IPv4 seul et `mabbox.bytel.fr` ne se résout qu'en IPv6 depuis la
> maison ; le compose force `mabbox.bytel.fr:192.168.1.254` (le certificat HTTPS reste vérifié).

## Barre latérale (pages regroupées)

Depuis le 6/12/2026, les pages sont regroupées en **onglets** (HA n'a pas de sous-menus dans la barre latérale) :

| Entrée | Adresse | Visible par | Onglets |
|---|---|---|---|
| 🏠 Maison | `/dashboard-maison` | tous | **Maison** (4 boutons : salon chaude, salon blanche, salon allumé/éteint, bandeau chambre), **Salon** et **Chambre** (réglages détaillés), **Énergie** (`/dashboard-maison/energie`, cartes du tableau Énergie de HA) ; onglets écrits par `make_navigation.py` (une modification faite dans l'interface est écrasée) |
| 👤 **Perso** | `/perso` | administrateurs | Routines (`/perso/routines`), **Tickets resto** (`/perso/tickets-resto`), **Calendrier** (`/perso/calendrier`, carte maison [`agenda-card.js`](homeassistant/www/agenda-card.js) : mois ou liste, agendas affichés au choix de chaque utilisateur et mémorisés dans HA — `frontend/set_user_data`, clé `homelab_agenda` —, glisser pour changer de mois ; par défaut Perso, Sport, Pro) |
| 🧰 **Outils** | `/outils` | tous | Météo (`/outils/meteo`), Radar (`/outils/radar`), Yuca (`/outils/yuca`), Pépito (`/outils/pepito`) |
| 🖥️ **Bureau** | `/bureau` | administrateurs | Imprimante 3D (`/bureau/imprimante`), Info Wi-Fi (`/bureau/wifi`), **Services** (`/bureau/services`, état de chaque service), **Sécurité** (`/bureau/securite`, Sentinelle) |
| 📋 Activité | `/logbook` | tous | panneau natif, laissé à part |
| 📋 **Listes** | `/listes` | tous | listes de tâches (Liste de courses, To-do ; « Shopping list » supprimée le 6/12/2026), à la place du panneau natif « Listes de tâches » |

Les panneaux natifs **Calendrier**, **Énergie** et **Listes de tâches** sont masqués de la barre latérale (réglage par utilisateur,
`frontend.user_data_*`, appliqué par le script) puisqu'ils sont dans Perso et Maison ; l'ordre de la barre est
fixé : Vue d'ensemble, Maison, Perso, Outils, Bureau, Activité, Listes. Panneaux masqués en plus pour
certains comptes (`MASQUES_PAR_UTILISATEUR`) : pour **Flo**, Énergie, Activité, Historique et Médias (simple
masquage, la page reste joignable par son adresse). Un nouveau compte a la barre par défaut : relancer le
script après sa première connexion.

[`services/navigation/make_navigation.py`](services/navigation/make_navigation.py) compose ces deux pages à partir
de la vue (`VIEW`) et de la carte (`CARD_URL`, `CARD_VERSION`) définies dans le `make_dashboard.py` de chaque
service ; ces scripts-là ne créent plus de page séparée. Après une modification d'une carte ou d'une vue :

```bash
cd /opt/stacks/homelab && docker compose stop homeassistant
python3 services/navigation/make_navigation.py homeassistant/.storage
docker compose start homeassistant
```

### Vue d'ensemble (Favoris)

La Vue d'ensemble (panneau `home`) est générée par HA : elle n'accepte pas de cartes, seulement des **entités en
favoris** (`FAVORIS_ACCUEIL` dans `make_navigation.py`, dans cet ordre, avant ceux ajoutés dans l'interface) :

| Favori | Entité | Contenu |
|---|---|---|
| **Aujourd'hui** | `sensor.aujourd_hui` | événements du jour pas encore terminés (« 11:00 Réunion · 18:30 Sport »), agendas Perso, Sport, Pro, Anniversaires, Jours fériés ; toutes les 5 min ([`packages/agenda.yaml`](homeassistant/packages/agenda.yaml)) |
| **À venir** | `sensor.a_venir` | 4 prochains événements à partir de demain (« Mar. 8 09:45 … »), liste des 15 prochains jours dans l'attribut `evenements` |
| **Services** | `sensor.services` | « ✅ Tout fonctionne (18) » ou « ⚠️ » + les services en panne ; détail dans Bureau → Services |
| **Bloqueur de pub** | `lock.bloqueur_de_pub` | voir [AdGuard Home](#blocage-des-publicités-adguard-home) |
| **Tickets resto** | `sensor.tickets_resto` | solde calculé par HA, voir [Tickets resto](#tickets-resto-carte-edenred) |

**État des services** : [`services/etat/etat.py`](services/etat/etat.py), lancé **chaque minute sur l'hôte** par
`homelab-etat.timer` (HA, dans son conteneur, ne voit pas Docker), écrit `homeassistant/etat_services.json`, lu par
le capteur `command_line` de [`packages/services.yaml`](homeassistant/packages/services.yaml). Vérifie chaque
conteneur (en marche, pas « unhealthy » ; ceux sous un profil comme `a-venir` sont ignorés), le pare-feu,
Tailscale, le disque de sauvegarde monté et la **sauvegarde de 2 h** (réussie, il y a moins de 36 h). Si un service
reste en panne **3 minutes**, notification sur l'iPhone. Si le fichier a plus de 5 min, le capteur affiche
« État inconnu ». Installation :

```bash
cp services/etat/homelab-etat.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-etat.timer
```

### Apparence commune des pages

Toutes les cartes maison (`homeassistant/www/*-card.js`) partagent la même typographie (6/12/2026) : police de
Home Assistant (`--ha-font-family-body`), texte 14 px, titres de section 16 px semi-gras, chiffres à chasse fixe,
pas de gras au-delà de 600. Les dessins sur canevas (graphique météo, radar) utilisent Roboto. Après une
modification d'une carte, incrémenter son `CARD_VERSION` (ou `AUTRES_CARTES` dans `make_navigation.py` pour le
bandeau) et relancer `make_navigation.py`.

## Utilisateurs et accès à distance

### Comptes Home Assistant

| Compte | Rôle | Pages visibles |
|---|---|---|
| `Home_hugo` | administrateur (propriétaire) | toutes |
| `Flo` | utilisateur, **non administrateur** | Vue d'ensemble, Maison, Outils (Météo, Radar, Yuca, Pépito) et Listes ; pas Perso ni Bureau |

- **Créer un compte** : *Paramètres → Personnes → Ajouter une personne*, activer « Autoriser la connexion »,
  laisser **« Administrateur » décoché**. Le mot de passe est choisi par la personne.
- **Pages réservées aux administrateurs** (`require_admin` dans `.storage/lovelace_dashboards`, ou
  *Paramètres → Tableaux de bord → page → « Administrateur seulement »*) : **Perso** (agenda, tickets resto de
  Hugo) et **Bureau** (Imprimante 3D, Info Wi-Fi, Services).
  Les scripts `make_dashboard.py` de ces pages gardent ce réglage.
- **iPhone de Flo** (8/12/2026) : app Home Assistant, appareil « iPhone 14 de Floriane »
  (`device_tracker.iphone_14_de_floriane`, rattaché à la personne Flo ; notifications
  `notify.mobile_app_iphone_14_de_floriane`). Accès hors maison par Tailscale : serveurhome **partagé** à son
  compte Tailscale (*Machines → serveurhome → Share*), et dans la politique d'accès du tailnet une règle
  `{"src": ["autogroup:shared"], "dst": ["serveurhome"], "ip": ["tcp:443", "tcp:8123"]}` (sans elle, un
  compte invité ne joint rien, même si `tailscale ping` répond).
- Un compte non administrateur n'a pas accès aux Paramètres (intégrations, utilisateurs, configuration).
- **Barre latérale** : réglage propre à chaque utilisateur, enregistré côté serveur
  (`.storage/frontend.user_data_<id>`, clé `sidebar` : `hiddenPanels`, `panelOrder`), modifiable par appui
  long sur le titre de la barre. Pour `Home_hugo` : **Médias** et **Historique** masqués (on ne peut pas les
  retirer : les graphiques des pages utilisent l'historique). Le tableau de bord **Carte** a été supprimé.
- Limite : Home Assistant n'a **pas de droits par entité**. Un compte non administrateur peut en théorie
  lire n'importe quelle entité (par l'API ou une carte qu'il créerait sur une page à lui) ; masquer une page
  ne suffit pas pour des données vraiment sensibles.

### Accès hors de la maison (téléphones)

Home Assistant n'est **pas exposé sur Internet** : à l'extérieur, on passe par **Tailscale**.

- Home Assistant connaît ses deux adresses (*Paramètres → Système → Réseau*, ou `.storage/core.config`) :
  URL locale `http://192.168.1.112:8123`, URL Internet `https://serveurhome.tail935d3b.ts.net`.
- **iPhone** : installer l'app **Tailscale**, se connecter avec le même compte, activer **VPN On Demand**
  (Tailscale reste actif hors Wi-Fi). Dans l'app **Home Assistant** : *Réglages → Application compagnon →
  serveur* : URL interne `http://192.168.1.112:8123` associée au Wi-Fi « Chez les medocains », URL externe
  `https://serveurhome.tail935d3b.ts.net`.
- **Pour un autre utilisateur** (Flo) : partager seulement la machine `serveurhome` depuis la console
  Tailscale (*Machines → serveurhome → Share*), puis **limiter ses accès au port 443** (Home Assistant) dans
  la politique d'accès Tailscale : sinon elle atteindrait aussi Dockge (:5001, équivalent root) et Fluidd (:8443).

## Routines (suivi mensuel, par utilisateur)

Page **« Routines »** (tous les utilisateurs, chacun ne voit que ses tableaux) : un **tableau par mois**,
en **vue portrait** : **une ligne par jour**, **une colonne par routine**. Mise en page adaptée à la largeur
de la carte (container queries) : téléphone compact ; à partir de 720 px, plus d'espace et de plus grandes
cases ; à partir de 1 050 px (PC), statistiques dans une colonne à gauche et tableau sur toute la hauteur.

| Type de routine | Exemple | Saisie du jour | Statistiques du mois |
|---|---|---|---|
| **Case à cocher** | Lecture, Méditation | ✓ oui (vert) / ✗ non (rouge) / vide | jours faits, %, nombre de ✗ |
| **Quantité** (unité, objectif) | Hydratation en L, objectif 2 L | nombre, bouton « + » (+0,25), vert si l'objectif est atteint | total, moyenne par jour, jours à l'objectif |
| **Séances** (presets) | Sport : CrossFit, Rugby, RPM | une ou plusieurs séances par jour, choisies dans les presets (✕ pour retirer) | nombre de séances, jours, détail par preset |

- **Vue lecture** (par défaut) : le tableau n'affiche que les résultats (✓ ✗, quantités, séances), sans champs.
- **Saisir un jour** : un appui sur la ligne du jour ouvre une fenêtre avec toutes les routines du jour en grand
  (✓ Oui / ✗ Non / Effacer, quantité avec +0,25 et +0,5, un bouton par preset de séance) ; ◀ ▶ pour passer
  au jour voisin.
- **✏️ Modifier** (en haut) : saisie directe dans le tableau (cases : 1er appui ✓, 2e ✗, 3e vide), ＋ Nouvelle
  routine, appui sur le nom d'une routine pour la modifier (nom, type, unité et objectif, presets, suppression),
  suppression du mois. **Changer de type** efface les saisies de cette routine pour le mois (confirmation).
- **Téléphone** (testé au format iPhone 12) : statistiques en bandeau qu'on fait défiler, tableau sans
  défilement de côté jusqu'à 4 routines, fenêtre du jour qui monte du bas de l'écran (boutons larges),
  quantités saisies avec une virgule (« 1,75 »), champs en 16 px pour éviter le zoom automatique d'iOS.
- **Nom affiché** : celui de l'utilisateur dans Home Assistant au moment de l'affichage. Les données sont liées
  à l'**identifiant** HA de l'utilisateur, pas à son nom : un renommage ne change rien aux tableaux.
- **Créer le mois** (bouton), en reprenant au choix les routines du mois précédent (avec leurs réglages :
  type, unité, objectif, presets ; sans les saisies) ; naviguer de mois en mois.
- Chaque saisie est enregistrée tout de suite sur le serveur ; jour courant mis en évidence, week-ends grisés,
  défilement jusqu'à aujourd'hui.

```
routines-card.js  →  http://192.168.1.112:8098/api/…  (page en HTTP)  ou  https://…ts.net:8447/api/… (HTTPS)
                         └ services/routines (Python) → data/routines/routines.db (SQLite)
```

- **Base SQLite** `data/routines/routines.db` (hors Git, sauvegardé chaque nuit) : tables `mois`
  (utilisateur, année, mois), `routine` (nom, ordre, type, unité, objectif, presets en JSON) et `entree`
  (routine, jour, valeur ou libellé de séance ; pour une case : 1 = ✓ oui, 0 = ✗ non). Consultable avec `sqlite3 data/routines/routines.db`.
- **Migration automatique** au démarrage du service : une base de la première version (cases seulement)
  est mise à jour sans perte (sauvegarde faite avant : `/root/sauvegardes-routines/routines-avant-types.db`).
- **Accès** : chaque requête porte la session Home Assistant ; l'utilisateur est identifié par HA
  (WebSocket `auth/current_user`) et toutes les requêtes SQL sont filtrées sur lui. Testé avec deux
  comptes : l'un ne peut ni lire, ni saisir, ni modifier les routines de l'autre.

```bash
mkdir -p data/routines && chown 1000:1000 data/routines
docker compose up -d --build routines
tailscale serve --bg --https=8447 http://127.0.0.1:8098
docker compose stop homeassistant
python3 services/routines/make_dashboard.py homeassistant/.storage   # ressource + page « Routines »
docker compose start homeassistant
```

## Siri et HomeKit (HomePod mini, iPhone)

Le **pont HomeKit** de Home Assistant (`homekit:` dans
[`packages/routines_siri.yaml`](homeassistant/packages/routines_siri.yaml)) fait apparaître des entités HA
dans l'app **Maison** d'Apple ; Siri (HomePod mini « Salon », iPhone, Apple Watch) les pilote nativement,
le HomePod servant de concentrateur.

| Dans Maison | Entité HA | Effet |
|---|---|---|
| Bandeau | `light.chambre_bandeau_chambre` | allumer, éteindre, luminosité, couleur |

Pont **appairé** le 6/12/2026 (app Maison de Hugo). Les commandes Routines ci-dessous ont été **mises de côté**
le même jour : les scripts existent toujours dans HA mais ne sont plus exposés à Maison. Pour les remettre,
les ajouter à `homekit → filter → include_entities` et redémarrer HA (pas de nouvel appairage) :

| Script HA (non exposé) | Effet |
|---|---|
| `script.eau_25cl` « Verre d'eau » | +0,25 L dans **Hydratation** (tableau Routines de Hugo, aujourd'hui) |
| `script.eau_50cl` « Bouteille d'eau » | +0,5 L dans Hydratation |
| `script.creatine_prise` « Créatine » | coche **Creatine** pour aujourd'hui |

Chaque saisie envoie une notification de confirmation sur l'iPhone (« ✅ Hydratation : 1,5 L aujourd'hui »).

- **Phrases** : « Dis Siri, active Verre d'eau ». Plus naturel : créer dans l'app Maison une **scène**
  (« J'ai bu un verre », « J'ai bu une bouteille », « J'ai pris ma créatine ») qui allume l'interrupteur
  correspondant ; Siri lance une scène quand on prononce son nom.
- **Chemin** : Siri → HomeKit → script HA → `rest_command.routines_aujourdhui` → service routines
  (`POST /api/interne/aujourdhui`, réservé à HA par un secret : `ROUTINES_SECRET_INTERNE` dans `.env`,
  le même dans `homeassistant/secrets.yaml` sous `routines_auth: "Interne <secret>"`, hors Git).
- **Ajouter une commande** : un script de plus dans le package (routine, `ajouter` / `etat` / `seance`)
  et son entité dans `homekit: filter`, puis redémarrer HA. Pour Flo : mêmes scripts avec son identifiant
  HA (`utilisateur`).
- **Appairage** (une fois) : notification « HomeKit Bridge » dans HA (QR code) → app Maison → *Ajouter un
  accessoire* → scanner. Le pont écoute sur le port 21064 (réseau local, autorisé par le pare-feu) et
  n'annonce que `192.168.1.112` (`advertise_ip`).

```bash
# Secret (une fois) : même valeur dans .env et secrets.yaml
S=$(openssl rand -hex 32)
echo "ROUTINES_SECRET_INTERNE=$S" >> .env
echo "routines_auth: \"Interne $S\"" >> homeassistant/secrets.yaml && chmod 600 .env homeassistant/secrets.yaml
docker compose up -d --build routines && docker compose restart homeassistant
```

## Google Agenda

Intégration officielle **Google Calendar** (compte de Hugo, lecture et écriture), ajoutée dans l'interface de
HA avec un identifiant OAuth de **son propre projet Google Cloud** (`home-assistant-516907`).

- **Projet Google Cloud** : API Google Calendar activée ; Google Auth Platform : application **Externe**,
  **en production** (sinon l'accès est coupé tous les 7 jours) ; client OAuth « Téléviseurs et appareils à
  entrée limitée ». Pour publier, Google exige une page d'accueil et des règles de confidentialité :
  le dépôt GitHub et [`CONFIDENTIALITE.md`](CONFIDENTIALITE.md). L'écran « application non validée » est
  normal (usage personnel) : *Paramètres avancés → Accéder à Home Assistant*.
- **Agendas** : Perso, Sport 🏅, Pro (à Hugo) ; agendas partagés de la famille ; Anniversaires, Jours
  fériés, Numéros de semaine. Tous visibles dans la page **Calendrier** de HA (par tous les comptes HA :
  pas de droits par utilisateur dans HA).
- **Automatisations** ([`packages/agenda.yaml`](homeassistant/packages/agenda.yaml)), notifications sur l'iPhone :
  - **rappel 30 min avant** chaque événement de Perso, Sport et Pro (pas les « toute la journée ») ;
  - **résumé à 7 h** : événements du jour (Perso, Sport, Pro, anniversaires, jours fériés) et météo de la
    maison (min/max, pluie, pluie dans l'heure, vigilance) via le service `meteo`.
- **Modifier** : délai (`offset`), heure (`at`) ou agendas (`entity_id`) dans le package, puis redémarrer HA.
- **Si l'accès expire** (mot de passe Google changé, accès révoqué) : HA affiche une réparation
  « Réauthentifier » dans Paramètres.

### Trajets : prévenir 10 min avant de partir (TomTom)

[`packages/trajets.yaml`](homeassistant/packages/trajets.yaml). Toutes les 5 min, HA prend le prochain
rendez-vous des 6 h à venir (Perso, Sport, Pro) qui a un **Lieu** (adresse ou nom de lieu ; Teams, Zoom,
liens ignorés), trouve l'adresse avec la **Search API** de TomTom, puis calcule le trajet **en voiture avec le
trafic en direct** (**Routing API**) depuis la position de l'iPhone (sinon la maison).

- **Départ conseillé** = début du RDV − trajet − 5 min de marge (`marge_min`, `mode_trajet` dans le script).
- **Capteur** `sensor.prochain_depart` (horodatage) : attributs titre, lieu, adresse trouvée, trajet,
  bouchons, distance, erreur (« Lieu introuvable »…). L'adresse est gardée tant que le lieu ne change pas.
- **Notification** 10 min avant le départ (« 🚗 Départ dans 10 min : … », ou « Pars maintenant » si c'est
  déjà l'heure), urgente (passe les modes Concentration), bouton **🗺️ Itinéraire** qui ouvre Plans.
  Une seule notification par RDV (`input_text.prochain_depart_notifie`).
- **Santé** : `binary_sensor.trajets_tomtom` (« Trajets (TomTom) »), compté dans le capteur **Services**
  (Favoris, onglet Bureau → Services, groupe `binary_sensor.sante_ha`) : ❌ si un RDV avec un lieu n'a pas pu être calculé (clé refusée,
  quota, adresse introuvable), avec la notification « Service en panne » après 3 min.
- **Clé TomTom** : compte gratuit sur developer.tomtom.com (2 500 requêtes/jour, ~2 par 5 min quand un RDV
  approche). Elle reste dans `secrets.yaml`, hors Git, dans une adresse modèle :
  `tomtom_url: "https://api.tomtom.com/{{ chemin }}?key=LA_CLE&{{ params }}"`. Pour la mettre (sur le
  serveur, la clé n'est pas affichée) :

```bash
read -rsp "Clé TomTom : " K; echo; sed -i "s|key=A_REMPLIR|key=$K|" /opt/stacks/homelab/homeassistant/secrets.yaml; unset K; cd /opt/stacks/homelab && docker compose restart homeassistant
```

### Séances Onebreak → agenda Sport (IMAP)

[`packages/onebreak.yaml`](homeassistant/packages/onebreak.yaml), remplace la partie Onebreak de l'ancienne
routine Claude. L'intégration **IMAP** (ajoutée dans l'interface : `hugolaplace33@gmail.com`,
`imap.gmail.com:993`, **mot de passe d'application** Google, dossier `INBOX`, recherche
`UNSEEN FROM "no-reply@resamania.com" SUBJECT "RESERVATION"`) émet un événement `imap_content` par mail.

- **Automatisation** : lit l'objet (« TA RESERVATION DE ATHLETIC TRAININGDU08/12/2026À12:30 EST CONFIRMÉE »),
  crée « Athletic Training - Onebreak » dans l'agenda Sport (1 h, RPM 45 min, lieu Onebreak Mérignac) si
  aucune séance Onebreak n'y est déjà à cette heure, notifie « 🏅 Séance ajoutée », puis marque le mail lu
  et le supprime (`imap.seen`, `imap.delete` : Gmail l'archive, selon son réglage IMAP).
- **Santé** : `binary_sensor.mails_onebreak_imap` dans la carte Services (connexion Gmail perdue = ❌).
- **Couper l'accès** : supprimer le mot de passe d'application dans le compte Google.

## Tickets resto (carte Edenred)

[`packages/tickets_resto.yaml`](homeassistant/packages/tickets_resto.yaml), page **Perso → Tickets resto**,
favori « Tickets resto » (solde). Edenred n'a pas d'API : le solde est **calculé par HA**.

- **Paiement Apple Pay** : automatisation **Raccourcis** de l'iPhone *Transaction* (carte Ticket Restaurant,
  exécution immédiate) → action de l'app Home Assistant *Perform action* `script.tickets_resto_depense`
  avec `{"montant": <Montant>, "commercant": <Commerçant>}` (« 12,50 € » accepté).
- **Paiement avec la carte physique** : page Tickets resto → Montant, Commerçant → *Enregistrer la dépense*.
- **Notification** après chaque dépense : montant, commerçant, solde, reste du plafond de 25 €/jour.
- **Recharge mensuelle** : montant et jour réglables (0 = pas d'ajout automatique), ajoutée à 8 h.
- **Corriger le solde** : saisir la valeur de l'app Edenred dans les réglages ; la correction apparaît dans
  l'historique (15 dernières opérations affichées, 30 gardées).
- Visible par tous les comptes HA (pas de droits par utilisateur).

## Z-Wave (clé Aeotec Z-Stick Gen5)

| Matériel | État |
|---|---|
| **Aeotec Z-Stick Gen5** (ZW090, série 500, micrologiciel 1.0) | contrôleur, sur un port **USB 2** (la Gen5 non « + » est connue pour mal fonctionner en USB 3), `/dev/serial/by-id/usb-0658_0200-if00` |
| **Fibaro Wall Plug** FGWPE/F-101 (micrologiciel 22.22) | nœud 3 « Prise Fibaro », sans sécurité (modèle ancien) : relais commandable (`'Always On' Mode` désactivé), puissance (W), énergie (kWh) |
| Aeon Z-Stick S2 (série 300) | **inutilisable** : Z-Wave JS ne gère que les séries 500 et plus |

- **Chaîne** : clé → conteneur `zwave-js-ui` (Z-Wave JS UI 11) → serveur WebSocket `ws://127.0.0.1:3000` →
  intégration **Z-Wave** de Home Assistant (ajoutée dans l'interface avec cette URL).
- **Interface Z-Wave** (inclusion, exclusion, paramètres des appareils) :
  `https://serveurhome.tail935d3b.ts.net:8449`, Tailscale uniquement, **identification activée** le 6/12/2026
  (compte `admin` ; mot de passe par défaut `zwave` à changer à la première connexion). Le serveur
  WebSocket utilisé par HA (`127.0.0.1:3000`) n'est pas concerné.
- **Réglages et clés de sécurité Z-Wave** (S0, S2) : `data/zwave-js-ui/settings.json`, générés au hasard,
  hors Git, sauvegardés chaque nuit. Sans eux, les appareils inclus en mode sécurisé seraient à réinclure.
- **Ajouter un appareil** : HA → Z-Wave → *Ajouter un appareil* (ou l'interface Z-Wave), puis le geste
  d'inclusion de l'appareil (prise Fibaro : 3 appuis rapides). Un appareil venant d'un autre réseau
  doit d'abord être **exclu** (même geste, en mode exclusion).
- **Mémoire de la clé (réseau Z-Wave)** sauvegardée le 6/12/2026 : `data/zwave-js-ui/sauvegarde-nvm/zstick-gen5-nvm-20261206.bin`
  (aussi dans la sauvegarde de 2 h). À refaire après chaque ajout d'appareil, depuis l'interface Z-Wave
  (*Controller → Backup NVM*).
- **Micrologiciel de la clé (1.0)** : **non mis à jour, volontairement.** Aeotec propose une version 1.02
  (celle de la Gen5+, SDK 6.81) mais seulement via un outil Windows, avec un risque de rendre la clé
  inutilisable reconnu par Aeotec et sans correctif de sécurité annoncé ; Z-Wave JS ne propose aucune mise
  à jour. À reconsidérer seulement si la clé pose des problèmes de stabilité (avec un PC Windows, après une
  sauvegarde NVM).
- Paramètres utiles de la prise : 40 (rapport immédiat si la puissance varie de 80 %), 42 (15 %), 43
  (intervalle 30 s), 61/62 (couleur de l'anneau), 16 (état après coupure : état précédent).

```bash
docker compose up -d zwave-js-ui
tailscale serve --bg --https=8449 http://127.0.0.1:8091
# Premier démarrage : data/zwave-js-ui/settings.json (port /dev/zwave, clés S0/S2 aléatoires,
# serveur WebSocket 3000 activé, MQTT désactivé), voir l'historique Git du 6/12/2026.
```

## Ampoules Wi-Fi Energizer (Tuya Local)

Deux ampoules **Energizer Smart** (couleur + blanc variable, culot E27). Ce sont des appareils **Tuya**
(MAC `d0:82:eb:…`, Tuya Smart Inc.), sur le Wi-Fi 2,4 GHz : `lwip0` (192.168.1.15) et `lwip0-001`
(192.168.1.85), port local Tuya 6668.

- **Pilotage local** : intégration communautaire [Tuya Local](https://github.com/make-all/tuya-local)
  (2026.11.2), dans `homeassistant/custom_components/tuya_local` (non versionné ; sauvegarde de la
  configuration avant installation dans `/root/sauvegardes-ha/`). HA parle directement aux ampoules sur
  le réseau de la maison, sans passer par le cloud Tuya.
- **Ajout d'une ampoule** : **Paramètres → Appareils et services → Ajouter une intégration → Tuya Local**,
  choix « cloud assisted » : scanner le QR code avec l'appli **Smart Life** ; l'identifiant et la clé locale
  sont remplis depuis le compte. Le cloud ne sert qu'à cette étape.
- **Entités** (protocole Tuya 3.5, type « RGBCW lightbulb ») : `light.ampoule_energizer_1` (192.168.1.15),
  `light.ampoule_energizer_2` (192.168.1.85) ; 2 700–6 500 K + couleur, effets, plus `select.…_scene`,
  `switch.…_ne_pas_deranger`, `time.…_minuteur`.
- **Salon** (`homeassistant/packages/salon.yaml`) : les deux ampoules sont dans la pièce Salon (plafonnier).
  `light.plafonnier_salon` (groupe des deux), préréglages `scene.salon_lumiere_blanche` (6 500 K, 100 %) et
  `scene.salon_lumiere_chaude` (4 000 K, 40 %). Page **Maison** : l'onglet *Maison* a 3 boutons pour le
  salon (chaude, blanche, allumer/éteindre) ; l'onglet **Salon** (`/dashboard-maison/salon`, `VUE_SALON` dans
  `make_navigation.py`) reprend ces 3 boutons, puis le choix **Les deux / Ampoule 1 / Ampoule 2**
  (`input_select.salon_ampoule_couleur`) et la carte couleur du bandeau LED (`led-strip-card`) pour l'ampoule
  choisie : couleurs rapides, couleur personnalisée, luminosité. La Vue d'ensemble (générée par HA depuis la
  2026.2) ne se modifie pas : la pièce Salon y montre seulement les entités et les scènes.
- **Le compte Smart Life est gardé** (l'appli peut être supprimée de l'iPhone) : une ampoule réinitialisée
  (éteint-allumé 3 fois de suite) change de clé locale ; il faut alors la réappairer dans Smart Life et
  refaire l'ajout. **Mise à jour automatique du logiciel des ampoules coupée** dans Smart Life.
- **Sans Internet** (11/12/2026) : IP fixe pour les deux ampoules dans la Bbox (🔒), et pause Internet
  permanente dans **Bbox → Contrôle d'accès** : pause « Ampoules sans Internet », tous les jours 00 h–24 h,
  appliquée seulement à `ampoule_energizer_1` et `ampoule_energizer_2`. L'option « Appliquer les pauses à tous
  vos nouveaux appareils » est **désactivée** (sinon tout nouvel appareil serait privé d'Internet). Les ampoules
  restent pilotées par HA sur le réseau local ; Smart Life les voit hors ligne. Pour réappairer une ampoule :
  la décocher dans le contrôle d'accès le temps de l'opération.
- **Pas de logiciel libre (OpenBeken / ESPHome)** pour l'instant : préfixe MAC enregistré en 2026 et
  protocole Tuya récent (3.5), donc logiciel probablement protégé contre tuya-cloudcutter. À vérifier avec la
  version affichée dans Smart Life (ampoule → ⋯ → Mise à jour de l'appareil).
- **Interrupteur mural** : il coupe le courant ; ampoule éteinte au mur = « indisponible » dans HA.
  Laisser l'interrupteur allumé et éteindre depuis HA (ou un bouton sans fil).

```bash
cd /opt/stacks/homelab && T=$(mktemp -d)
curl -fsSL https://github.com/make-all/tuya-local/archive/refs/tags/2026.11.2.tar.gz | tar xz -C $T
cp -r $T/tuya-local-2026.11.2/custom_components/tuya_local homeassistant/custom_components/
rm -rf $T && docker compose restart homeassistant
```

## Météo (précision « à 5 minutes près »)

Page **« Météo »** (tous les utilisateurs), centrée sur **l'appareil qui l'affiche** (📍 Ici, HTTPS) ou sur
la **maison** (🏠, aussi depuis l'adresse locale en HTTP). Rafraîchie toutes les 5 minutes et au retour sur
la page.

| Bloc | Précision | Source |
|---|---|---|
| Conditions actuelles (température, ressenti, vent, rafales, humidité, nuages) | 15 min | Open-Meteo, modèles Météo-France AROME 1,3 km / ARPEGE |
| **Pluie dans l'heure** (frise + phrase : « Pluie faible dans 15 min… ») | **5 min** puis 10 min | Météo-France (`meteofrance-api`, comme l'intégration officielle) |
| Précipitations et température sur 12 h | **15 min** | Open-Meteo AROME |
| Heure par heure | 1 h, 36 h | Open-Meteo AROME/ARPEGE |
| 10 jours (min/max, pluie, probabilité) | 1 jour | Open-Meteo (meilleur modèle) |
| Vigilance du département (si jaune, orange ou rouge) | — | Météo-France |
| **Radar de pluie, −2 h → +2 h** (figé sur « maintenant », curseur à déplacer à la main, ▶ pour animer, bouton « Maintenant ») | 10 min, ~1 km | passé : RainViewer (zoom 7 maximum en gratuit) ; avenir : **projection du radar** calculée par la page |

```
meteo-card.js  →  https://serveurhome.<tailnet>.ts.net:8446/api/meteo?lat=…&lon=…   (page en HTTPS)
               →  http://192.168.1.112:8097/api/meteo?lat=…&lon=…                   (page en HTTP local)
                      └ services/meteo (Python) : Météo-France + Open-Meteo + RainViewer, cache 2 à 10 min
```

- La pluie dans l'heure ne couvre que la France métropolitaine (ailleurs, le bloc l'indique).
- **Projection du radar (+10 min → +2 h)** : RainViewer ne fournit plus de prévision radar gratuite
  depuis le 1er janvier 2026. La page mesure donc le déplacement de la pluie entre l'image radar d'il y a
  30 min et la dernière (recherche du décalage qui fait le mieux coïncider les deux images, sur ~900 km
  autour de la position, à deux résolutions), puis décale la dernière image d'autant, toutes les 10 min,
  en l'estompant avec l'échéance. Elle affiche le résultat (« la pluie se déplace vers le sud-est à
  environ 10 km/h »). C'est le principe des applis de « nowcasting », en plus simple : la pluie ne se
  forme ni ne se dissipe dans la projection. Testé à Toulouse : déplacement stable sur 3 demi-heures
  successives (10 à 14 km/h). Si la mesure est peu fiable, la projection reste immobile et le dit.
- Une grille de prévision AROME (Open-Meteo, 275 points) a été essayée pour les 2 prochaines heures :
  elle ne voyait pas une bande de pluie bien présente au radar, d'où le choix de la projection du radar.
  Piste plus précise pour plus tard : **AROME-PI** de Météo-France (prévision immédiate 1,3 km par 15 min,
  portail API gratuit avec compte et clé).
- L'API ne donne que des prévisions publiques : elle est ouverte sur le réseau local (port 8097) pour que la
  page marche à la maison sans Tailscale. Les positions reçues ne sont ni journalisées ni conservées.

```bash
docker compose up -d --build meteo
tailscale serve --bg --https=8446 http://127.0.0.1:8097
docker compose stop homeassistant
python3 services/navigation/make_navigation.py homeassistant/.storage   # pages « Outils » et « Bureau »
docker compose start homeassistant
```

## Pépito 🍪 (enregistreur audio)

Page **« Pépito »** (icône cookie, **tous les utilisateurs**) : depuis le téléphone ou le PC,
**● Enregistrer**, **⏸ Pause / ▶ Reprendre**, **■ Arrêter**. L'enregistrement (pauses comprises) forme
**un seul fichier**, converti en **MP3** (mono, 128 kb/s) et nommé d'après sa **date et heure de début** :
`2026-12-05_17h45m12.mp3`. La page affiche un chronomètre, le niveau du micro et la liste des
enregistrements (écouter, télécharger, supprimer).

```
pepito-card.js (micro du navigateur, MediaRecorder : webm/opus ou m4a sur iPhone)
   → POST https://serveurhome.<tailnet>.ts.net:8445/api/enregistrements?debut=…   (jeton HA)
      → services/pepito (Python + ffmpeg) → data/pepito/<id utilisateur HA>/AAAA-MM-JJ_HHhMMmSS.mp3
```

- **Chacun ses enregistrements** : le service identifie l'utilisateur de la session (jeton HA → WebSocket
  `auth/current_user`) et range ses fichiers dans `data/pepito/<identifiant HA>/` (avec `utilisateur.json`
  pour retrouver le nom). Chaque utilisateur, **administrateur compris**, ne liste, n'écoute et ne supprime
  que les siens (testé : les fichiers d'un autre compte répondent « introuvable »).

- **HTTPS obligatoire** : les navigateurs n'ouvrent le micro qu'en HTTPS, donc par l'adresse Tailscale de
  Home Assistant. Sur l'adresse locale `http://192.168.1.112:8123`, la carte l'indique. Sur l'iPhone, le plus
  simple est d'utiliser l'adresse Tailscale aussi à la maison (Tailscale actif en permanence).
- **Accès** : chaque requête porte le jeton de la session Home Assistant, vérifié auprès de HA (WebSocket) ;
  sans session valide, refus (401). CORS limité à la page HA servie par Tailscale. Pour un autre utilisateur
  à distance, la règle d'accès Tailscale doit autoriser les ports 443 (HA) et 8445 (Pépito).
- **Fiabilité** : l'enregistrement est découpé en morceaux d'une seconde dans le navigateur ; l'écran est
  gardé allumé pendant l'enregistrement (Wake Lock) ; si l'envoi échoue, l'enregistrement reste sur
  l'appareil avec « Réessayer » et « Garder le fichier sur cet appareil ». Sur téléphone, garder la page
  au premier plan : un écran verrouillé ou une autre app peuvent couper le micro.
- **Fichiers** : `/opt/stacks/homelab/data/pepito/` (hors Git, sauvegardé chaque nuit), environ
  1 Mo par minute.

```bash
mkdir -p data/pepito && chown 1000:1000 data/pepito
docker compose up -d --build pepito
tailscale serve --bg --https=8445 http://127.0.0.1:8096
docker compose stop homeassistant
python3 services/navigation/make_navigation.py homeassistant/.storage   # pages « Outils » et « Bureau »
docker compose start homeassistant
```

## Webcam USB (go2rtc)

Webcam **Sony CEVCECM** (UVC, `/dev/v4l/by-id/usb-Sony_CEVCECM-video-index0`), branchée sur le serveur.
Elle ne fournit que de la vidéo brute (YUYV) : 1280×720 à 11 i/s, 768×480 à 20 i/s ou 640×480 à 30 i/s.
Le service `webcam` ([go2rtc](https://github.com/AlexxIT/go2rtc), configuration
[`go2rtc/go2rtc.yaml`](go2rtc/go2rtc.yaml)) l'encode en **H.264 avec le processeur graphique Intel**
(VAAPI, `h264_vaapi`, environ un quart de cœur pendant qu'on regarde) et la diffuse **sur 127.0.0.1 seulement**.
Le flux ne démarre que si quelqu'un regarde : la webcam reste éteinte le reste du temps.

```bash
docker compose up -d webcam
curl -s -o /tmp/frame.jpg "http://127.0.0.1:1984/api/frame.jpeg?src=webcam"   # image 1280x720
```

**Dans Home Assistant** : *Paramètres → Appareils et services → Ajouter une intégration →* **Caméra générique**
- URL de l'image fixe : `http://127.0.0.1:1984/api/frame.jpeg?src=webcam`
- Source du flux : `rtsp://127.0.0.1:8554/webcam`, protocole RTSP **TCP**, sans identifiants.

Caméra créée : `camera.bureau_cam_imprimante` (nommée « cam_imprimante », pièce Bureau), elle filme l'imprimante 3D.
Home Assistant relaie ensuite le flux en WebRTC (son go2rtc intégré, ports 18554/18555), y compris à
distance par Tailscale. Changer de résolution : modifier `video_size` et `framerate` dans
`go2rtc/go2rtc.yaml`, puis `docker compose restart webcam`.

## Radar (avions autour de la maison)

Page **« Radar »** dans la barre latérale : les avions autour de **l'appareil qui affiche la page**
(📍 Ici) ou de la **maison** (🏠 Maison), rafraîchis toutes les 10 s. Réglages, mémorisés par navigateur :
**Radar ⇄ Carte**, **📍 Ici ⇄ 🏠 Maison** (en haut à droite) et le **rayon**, de 5 à 100 km (curseur en bas
à droite, 20 km par défaut).

- **📍 Ici** : la carte demande la position au navigateur (autorisation de localisation) et interroge
  l'API du service radar (`https://serveurhome.<tailnet>.ts.net:8444/api/avions?lat=…&lon=…`).
  Les navigateurs n'autorisent la géolocalisation qu'en **HTTPS** : depuis l'adresse locale
  `http://192.168.1.112:8123`, la carte se rabat sur la maison (ce qui revient au même à la maison) ;
  hors de chez soi, l'app passe par l'adresse Tailscale en HTTPS et la position fonctionne. Sans position
  (refus, erreur, API injoignable), retour sur la maison avec la raison affichée sous le compteur.
Nord en haut dans les deux modes.

- **Radar** : écran vert, cercles tous les 5 km, balayage animé, échos qui pâlissent après son passage.
- **Carte** : même affichage sur le fond Esri « gris foncé » (OpenStreetMap refuse les tuiles demandées
  depuis Home Assistant, qui n'envoie pas d'en-tête Referer : erreur 403).
- Avions orientés selon leur route, avec indicatif, altitude (niveau de vol au-dessus de 6000 ft) et
  vitesse ; **jaune/rouge sous 3000 m**.
- **Trajectoire** : trajet parcouru sur les 4 dernières minutes (ligne qui s'estompe, gardée par le
  service, donc visible dès l'ouverture de la page ; `TRACE_SECONDS`) et trajet prévu dans 2 minutes
  (pointillés, d'après la vitesse et le cap). Plus épaisse pour l'avion sélectionné.
- **Clic sur un avion** : **départ → arrivée**, type, immatriculation, altitude, montée/descente,
  vitesse, distance, lien « Suivre ce vol » (globe.adsb.lol). La route vient de
  [adsbdb](https://www.adsbdb.com) d'après l'indicatif : c'est la route *habituelle* de ce numéro de vol,
  parfois inexacte, et absente pour les vols privés. Mise en cache 6 h, 8 recherches au plus par cycle.

```
services/radar (Python)  →  MQTT  →  sensor.radar_liste  →  homeassistant/www/radar-card.js
  adsb.fi, 10 s, maison               (attribut « avions »)     page « Radar » (🏠 Maison)
          └── API HTTP 127.0.0.1:8095  ←  tailscale serve :8444  ←  carte en 📍 Ici (position de l'appareil)
```

L'API n'accepte que la page Home Assistant servie par Tailscale (`RADAR_CORS_ORIGINS`) ; les positions
reçues ne sont ni journalisées ni conservées, mais elles sont transmises à adsb.fi pour la recherche.

| Entité | Contenu |
|---|---|
| `sensor.radar_avions` | nombre d'avions à moins de 20 km (`RADAR_RADIUS_KM`, historique conservé) |
| `sensor.radar_liste` | même nombre + liste détaillée jusqu'à 100 km (`RADAR_MAX_KM`, **exclue de l'historique**) |
| `binary_sensor.radar_api` | l'API adsb.lol répond-elle ? |

**Données** : [adsb.fi](https://adsb.fi) (API opendata), réseau communautaire de récepteurs ADS-B,
gratuit et sans compte, usage non commercial, environ 1 requête/s ; le service espace ses appels d'au
moins 1,5 s, tous écrans confondus. adsb.lol, utilisé au début, plafonne à **500 requêtes par jour** :
interrogé toutes les 10 s, il bloquait le service (erreurs 429). Les avions sans transpondeur ADS-B (certains ULM, hélicoptères militaires)
n'apparaissent pas. Fond de carte © contributeurs OpenStreetMap.

### Mise en place

```bash
cd /opt/stacks/homelab
# 1. Centre du cercle : copie de la position « Maison » de Home Assistant dans .env (hors Git)
python3 - <<'PY'
import json, re
c = json.load(open("homeassistant/.storage/core.config"))["data"]
t = re.sub(r"^RADAR_(LATITUDE|LONGITUDE)=.*\n?", "", open(".env").read(), flags=re.M)
open(".env", "w").write(t.rstrip("\n") + "\nRADAR_LATITUDE=%s\nRADAR_LONGITUDE=%s\n" % (c["latitude"], c["longitude"]))
PY
# 2. Service, et son API pour le mode 📍 Ici (HTTPS via Tailscale)
docker compose up -d --build radar
tailscale serve --bg --https=8444 http://127.0.0.1:8095
# 3. Ressource et page (Home Assistant arrêté pendant l'écriture)
docker compose stop homeassistant
python3 services/navigation/make_navigation.py homeassistant/.storage   # pages « Outils » et « Bureau »
docker compose start homeassistant
```

- Rayon par défaut (compteur) et rayon maximal (limite du curseur) : `RADAR_RADIUS_KM` et
  `RADAR_MAX_KM` dans `docker-compose.yml`, puis `docker compose up -d radar`.
- Après une modification de `radar-card.js` : incrémenter `CARD_VERSION` dans
  `services/radar/make_dashboard.py` et relancer `services/navigation/make_navigation.py` (sinon le navigateur garde l'ancienne carte).
- Si la position « Maison » change dans Home Assistant : relancer l'étape 1, puis `docker compose up -d radar`.

## Imprimante 3D (Elegoo Neptune 4 Pro, Klipper)

La Neptune 4 Pro embarque son propre ordinateur (carte **MKS Pi**, Debian 10, nom réseau `mkspi`)
avec **Klipper, Moonraker et Fluidd** : le serveur n'a rien à faire tourner pour elle.

```
Box ⇄ Wi-Fi ⇄ imprimante 192.168.1.197 (Moonraker :7125, Fluidd :80)   ← antenne USB Realtek RTL8188GU
       ⇄ Wi-Fi ⇄ serveur 192.168.1.112 (Home Assistant, tailscale serve :8443 → Fluidd)
```

> Le port USB de l'imprimante (puce CH340) ne donne accès qu'à sa carte électronique : il ne sert pas
> ici (un second Klipper sur le serveur entrerait en conflit avec celui de l'imprimante).
> **IP à réserver dans la Bbox** pour l'antenne Wi-Fi de l'imprimante (MAC `50:2b:73:e4:75:1c`).

### Wi-Fi de l'imprimante (antenne USB)

L'image MKS lance son propre `wpa_supplicant` sur `wlan0` (ifupdown et service `makerbase-wlan0`),
ce qui empêche NetworkManager d'utiliser l'antenne et cache le Wi-Fi à l'écran
(« wpa_supplicant couldn't grab this interface »). Le script
[`services/imprimante/wifi-networkmanager.sh`](services/imprimante/wifi-networkmanager.sh) confie le Wi-Fi
à NetworkManager seul : sauvegarde (`*.avant-nm`), arrêt et masquage de `makerbase-wlan0`,
suppression des anciennes connexions, connexion au réseau (mot de passe demandé sans l'afficher).

```bash
# sur l'imprimante (compte mks), depuis le serveur :
scp services/imprimante/wifi-networkmanager.sh imprimante:
ssh -t imprimante sudo bash wifi-networkmanager.sh "Chez les medocains"
```

Testé : après un redémarrage, l'imprimante revient seule sur le Wi-Fi en une quarantaine de secondes.

### Accès

- **SSH depuis le serveur** : `ssh imprimante` (clé `/root/.ssh/id_ed25519_imprimante`, alias dans
  `/root/.ssh/config`). Les commandes `sudo` demandent le mot de passe du compte `mks`.
- **Fluidd à distance** : `tailscale serve --bg --https=8443 http://192.168.1.197:80`, puis
  `https://serveurhome.<tailnet>.ts.net:8443` depuis un appareil Tailscale.
- Moonraker accepte sans clé les clients des réseaux privés (`trusted_clients` d'origine, dont
  `192.168.0.0/16`), donc le serveur et Home Assistant.

### Dans Home Assistant (intégration Moonraker)

Pas d'intégration Klipper officielle : on utilise l'intégration communautaire
[Moonraker](https://github.com/marcolivierarsenault/moonraker-home-assistant), installée dans
`homeassistant/custom_components/moonraker` (non versionné, à réinstaller après une reconstruction ;
sauvegarde de la configuration avant installation dans `/root/sauvegardes-ha/`).

> **Pas de HACS** : depuis la version 2026.12, Home Assistant intègre HACS sous le nom **Marketplace**
> et bloque l'ancien HACS (`BLOCKED_CUSTOM_INTEGRATIONS` : « is now built into Home Assistant as the
> Marketplace ») ; un dossier `custom_components/hacs` est supprimé au démarrage. Les intégrations
> communautaires s'installent et se mettent à jour par le Marketplace.

```bash
cd /opt/stacks/homelab && T=$(mktemp -d)
curl -fsSL -o $T/moonraker.zip https://github.com/marcolivierarsenault/moonraker-home-assistant/archive/refs/tags/1.14.0.zip
unzip -q $T/moonraker.zip -d $T && cp -r $T/moonraker-home-assistant-1.14.0/custom_components/moonraker homeassistant/custom_components/
rm -rf $T && docker compose restart homeassistant
```

Puis **Paramètres → Appareils et services → Ajouter une intégration → Moonraker** : hôte
`192.168.1.197`, port `7125`, sans clé d'API. Entités : températures buse et plateau, progression,
temps restant, fichier en cours, état, boutons pause / reprise / annulation, consignes de température.
Appareil créé : `mkspi` (pièce « Bureau »), 183 entités, dont 129 boutons de macros Klipper ; principales :
`sensor.bureau_neptune_4pro_extruder_temperature`, `…_bed_temperature`, `…_progress`, `…_print_time_left`,
`…_current_print_state`, `…_filename`, `button.bureau_neptune_4pro_pause_print` / `resume_print` /
`cancel_print`, `number.bureau_neptune_4pro_extruder_target` / `bed_target`. `camera.bureau_neptune_4pro_webcam`
(webcam déclarée par la configuration d'origine de l'imprimante, qui n'en a pas) est **désactivée** ;
`camera.bureau_neptune_4pro_thumbnail` (miniature du fichier, vide si le trancheur n'en intègre pas) n'est pas affichée.

### Page « Imprimante 3D », lancement d'impression et notifications

**Si le Wi-Fi de l'imprimante décroche** (arrivé le 6/12/2026 en pleine impression : HA n'a pas vu la fin) :
l'impression continue (elle lit le fichier en local). Deux automatisations de secours dans
[`packages/imprimante.yaml`](homeassistant/packages/imprimante.yaml) : alerte « 📡 Imprimante injoignable »
après 2 min sans réponse pendant une impression, et **fin détectée par la prise** (moins de 30 W pendant
3 min après une impression ; `input_boolean.imprimante_impression_en_cours` mémorise qu'une impression
tourne, état « printing » ou plus de 80 W pendant 5 min). Pour la remettre en ligne : Éteindre / Allumer
sur la page Imprimante 3D.
Cause probable corrigée le 6/12/2026 : **économie d'énergie Wi-Fi désactivée** sur l'imprimante
(connexion NetworkManager « Wi-Fi maison », `802-11-wireless.powersave 2`, réglage permanent) :

```bash
ssh mks@192.168.1.197
C=$(nmcli -t -f NAME,TYPE connection show --active | grep wireless | cut -d: -f1)
sudo nmcli connection modify "$C" 802-11-wireless.powersave 2 && sudo nmcli connection up "$C"
```

**Alimentation** : l'imprimante est branchée sur la **prise Z-Wave Fibaro** (voir [Z-Wave](#z-wave-clé-aeotec-z-stick-gen5)).
En haut de la page, au-dessus de la caméra : bouton **Allumer l'imprimante** / **Éteindre l'imprimante**
(l'extinction demande confirmation) et la **consommation** en watts. Entités : `switch.imprimante_prise`,
`sensor.imprimante_puissance` (W), `sensor.imprimante_energie` (kWh), renommées par
[`services/imprimante/prise_registre.py`](services/imprimante/prise_registre.py) (HA arrêté, avant
`make_dashboard.py`). Imprimante éteinte : Moonraker est injoignable, ses entités passent « indisponible ».

Tout est dans [`homeassistant/packages/imprimante.yaml`](homeassistant/packages/imprimante.yaml)
(packages chargés par `configuration.yaml`) et la page est définie dans
[`services/imprimante/make_dashboard.py`](services/imprimante/make_dashboard.py) et installée comme onglet de
« Bureau » par [`services/navigation/make_navigation.py`](services/navigation/make_navigation.py) (Home Assistant arrêté) :

- **Page « Imprimante 3D »** (barre latérale) : **caméra en direct** (`camera.bureau_cam_imprimante`, webcam USB du
  serveur, voir « Webcam USB »), état, progression, temps restant, couche, aperçu de la
  pièce, boutons Pause / Reprendre / Annuler (confirmation), températures et consignes, ventilateur,
  vitesse, éclairage, graphique des températures.
- **Lancer une impression** : choisir le fichier dans « Fichier à imprimer » (liste des G-code présents
  sur l'imprimante, rafraîchie chaque minute, les plus récents d'abord), puis **Lancer l'impression**
  (confirmation « plateau vide »). Le script `script.imprimante_lancer_impression` refuse si l'imprimante
  imprime déjà ou est en pause, et envoie `SDCARD_PRINT_FILE` par l'action `moonraker.send_gcode`.
  Les fichiers arrivent sur l'imprimante depuis le trancheur ou par Fluidd.
- **Notifications iPhone** (`notify.mobile_app_skywalker`) quand une impression se termine, est
  annulée, échoue ou se met en pause (fin de filament), avec l'image de la caméra (appui long : vidéo en
  direct) ; un appui ouvre la page.

> `configuration.yaml` inclut aussi `automations.yaml`, `scripts.yaml` et `scenes.yaml` (créés vides) :
> sans eux, les automatisations faites dans l'interface ne pouvaient pas être enregistrées.

> Historique : avant l'antenne, l'imprimante était reliée en Ethernet direct au serveur
> (`enp1s0` en 10.42.0.1/24 + `dnsmasq` en DHCP seul). Cette configuration a été retirée du serveur.

## Sécurité

Audit du 5 décembre 2026 (tout ce qui a été mis en place depuis l'installation).

### Mesures en place

- **Tailscale SSH** (activé le 7/12/2026, `tailscale set --ssh`) : terminal root depuis l'iPhone sans clé,
  via la console Tailscale (*Machines → serveurhome → ⋯ → SSH*) ou une app SSH sur `100.115.184.5` ;
  revalidation du compte Tailscale demandée régulièrement. Le SSH par clé reste en place.
  Désactiver : `tailscale set --ssh=false`.

| Mesure | Détail |
|---|---|
| **Pare-feu** nftables | `securite/pare-feu.nft`, chargé au démarrage par `homelab-pare-feu.service` (table à part : ne touche pas aux règles de Docker ni de Tailscale). Accepte le réseau local, Tailscale, les conteneurs ; **bloque Internet**, en particulier l'**IPv6 public** du serveur (la Bbox donne une adresse IPv6 joignable de l'extérieur si son pare-feu IPv6 est coupé) et les ports publiés par Docker. |
| **SSH** | `securite/sshd-homelab.conf` → `/etc/ssh/sshd_config.d/10-homelab.conf` : **clé uniquement** (mots de passe refusés, y compris pour `superuser`), `root` par clé, 3 essais, pas de X11. Secours : clavier + écran sur le serveur. |
| **Mises à jour** | `unattended-upgrades` : correctifs de sécurité Debian installés chaque jour ; le redémarrage éventuel est fait après la sauvegarde de 2 h. |
| **Accès distant** | Tailscale uniquement (`tailscale serve`, « tailnet only ») : aucun port ouvert sur la Bbox, pas de Funnel. |
| **Services maison** (radar, Pépito, routines, Yuca…) | chaque requête porte la session HA, vérifiée auprès de HA (WebSocket) ; CORS limité aux adresses de HA ; noms de fichiers et identifiants validés par expressions régulières ; données externes échappées dans les pages (pas d'injection de HTML). |
| **Conteneurs** | services maison sans privilèges, avec un utilisateur non `root` ; mémoire limitée ; journaux Docker plafonnés (`securite/daemon.json` : 3 × 10 Mo). **DNS des conteneurs fixé** (Bbox, puis Cloudflare `1.1.1.1` ; Quad9 en DNS classique est bloqué sur cette ligne) : sinon Docker reprend au démarrage le DNS de l'hôte, que Tailscale réécrit (`100.100.100.100`), et les conteneurs ne résolvent plus rien (panne du 5/12/2026 : météo, radar, Yuca). À changer pour l'IP d'AdGuard Home quand il sera en service. |
| **Secrets** | `.env` en `600`, jamais dans Git (historique vérifié : aucun jeton ni mot de passe) ; mot de passe MQTT obligatoire. |
| **Comptes** | `root` seul (SSH par clé, console en secours). Le compte `superuser` (inutile, mot de passe de 2021) a été supprimé le 5/12/2026. Les dossiers de données des conteneurs (`data/routines`, `data/pepito`, `yuca/data`) appartiennent à l'UID **1000** (utilisateur interne des conteneurs) : un futur compte créé sur l'hôte prendrait cet UID, d'où un choix d'UID ≥ 1001 (`useradd -u 1001 …`). |
| **Disques** | `smartmontools` (surveillance SMART). Disque dur sain au 5/12/2026 (31 000 h, 0 secteur réalloué). |

```bash
nft list table inet homelab_pare_feu          # règles et compteurs de paquets bloqués
cp securite/pare-feu.nft /etc/homelab/ && cp securite/homelab-pare-feu.service /etc/systemd/system/
cp securite/sshd-homelab.conf /etc/ssh/sshd_config.d/10-homelab.conf && sshd -t && systemctl reload ssh
cp securite/daemon.json /etc/docker/ && dockerd --validate --config-file=/etc/docker/daemon.json
systemctl daemon-reload && systemctl enable --now homelab-pare-feu
apt install -y unattended-upgrades smartmontools rsync sqlite3
```

### Sentinelle 🛡️ (veille de sécurité)

Le serveur est un simple client du Wi-Fi : il ne voit pas le trafic des autres appareils (pas de sonde
type Suricata possible sans un routeur qui recopie le trafic). Sentinelle surveille ce qu'il voit, et
prévient sur l'iPhone. Ajoutée le 9/12/2026.

- **Ports pièges** ([`securite/pare-feu.nft`](securite/pare-feu.nft)) : 21, 23, 25, 110, 135, 139, 445, 1433,
  3306, 3389, 5900, 6379, 8080, 8888, 9200, 27017. Rien n'écoute dessus ; une tentative (réseau local ou
  Tailscale) est notée par le pare-feu (`sentinelle-piege:` dans le journal du noyau) et vaut une **alerte** :
  un appareil qui balaie le réseau est soit un outil lancé exprès, soit un appareil piraté.
- **Internet → serveur** : paquets déjà bloqués, notés (6 par minute au plus, `sentinelle-internet:`), en info.
- **SSH refusé** (journal de sshd) : à surveiller, alerte si l'adresse est inconnue ou à partir de 5 essais.
  Vador-2 (MAC 44:a3:bb:54:14:6a, 100.101.248.15) reste en info : c'est en général la clé SSH verrouillée.
- **Connexion HA refusée** (journal de HA) : à surveiller, alerte à partir de 3. Par Tailscale, l'adresse
  d'origine apparaît comme 127.0.0.1 ou ::1.
- **Registre des appareils, par adresse MAC** (HA, d'après Info Wi-Fi) : un appareil est reconnu par sa MAC,
  même si son IP change. Pour chacun : nom (Bbox), IP du moment, **🔒 IP fixe** (réservation DHCP activée
  dans la Bbox, lue par `wifi-info` : `ip_fixe`) ou **🔓 IP dynamique**, en ligne ou vu pour la dernière fois,
  statut **✅ connu / ❔ à confirmer / 🚫 suspect**. Carte [`sentinelle-card.js`](homeassistant/www/sentinelle-card.js)
  avec des boutons par appareil (Connu, Suspect, 🗑️ oublier), filtre « À confirmer ».
- **Nouvel appareil sur le Wi-Fi** : notification avec **« C'est OK »** ou **« Je ne connais pas »**. Au tout
  premier lancement, les appareils présents sont acceptés (`input_boolean.sentinelle_registre_initialise`
  l'empêche ensuite : si le registre se perdait, tout reviendrait « à confirmer », sans rien accepter).
- Les événements du serveur portent la **MAC** de la source (table des voisins du serveur, `ip neigh`) ou son
  nom Tailscale : la page affiche le nom de l'appareil d'après le registre, avec son statut. Le bruit normal
  (DHCP, mDNS, SSDP) est ignoré ; les appareils de la maison qui joignent le serveur par l'IPv6 publique
  (même /64) apparaissent en « IPv6 de la maison », pas comme Internet.
- Macros Jinja partagées : [`custom_templates/sentinelle.jinja`](homeassistant/custom_templates/sentinelle.jinja)
  (`registre`, `nom_source`).

Fichiers : [`services/sentinelle/sentinelle.py`](services/sentinelle/sentinelle.py) (hôte, chaque minute,
écrit `homeassistant/sentinelle.json` ; journal des 200 derniers événements dans `data/sentinelle/etat.json`),
[`packages/sentinelle.yaml`](homeassistant/packages/sentinelle.yaml) (`sensor.sentinelle` = alertes des
dernières 24 h, `sensor.sentinelle_appareils_inconnus` = appareils pas encore « connu », attribut `registre` ;
`script.sentinelle_appareil` (mac, action : valider, suspect, oublier), notifications), onglet **Bureau → Sécurité**, ligne
« Sentinelle (veille) » de la carte Services.

```bash
cp services/sentinelle/homelab-sentinelle.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-sentinelle.timer
cp securite/pare-feu.nft /etc/homelab/pare-feu.nft && systemctl restart homelab-pare-feu
```

Tester : `echo > /dev/tcp/<IP du serveur>/23` depuis un PC → alerte « Balayage de ports » dans la minute.
Étape suivante prévue : surveiller les **requêtes DNS** (AdGuard : sites malveillants, noms aléatoires,
appareils trop bavards), une fois la Bbox réglée pour donner AdGuard comme DNS à toute la maison.

### Points de vigilance (à faire de ton côté)

1. **Tailscale, ACL** : règle prête dans [`securite/tailscale-acl.hujson`](securite/tailscale-acl.hujson)
   (Hugo : tout ; autres membres : `:443` et `:8444-8448` seulement, ni Dockge, ni Fluidd, ni Z-Wave, ni SSH).
   À coller dans la console Tailscale → *Access controls* **avant** d'inviter Flo. Dans la console Tailscale : *Disable key expiry* sur `serveurhome`
   (sinon il sort du tailnet le 3 juin 2027).
2. **Home Assistant** : activer l'**authentification à deux facteurs** (Profil → Sécurité → TOTP) pour le
   compte administrateur. Ne pas créer de jeton longue durée inutile.
3. **Réseau local en HTTP** : `http://192.168.1.112:8123` (et les ports 8097-8099) transmettent mot de passe
   et session **en clair** sur le Wi-Fi. Depuis l'extérieur et de préférence aussi à la maison, utiliser
   `https://serveurhome.tail935d3b.ts.net`. MQTT (1883) est aussi en clair, sur le réseau local seulement.
4. **Imprimante 3D** : depuis le 6/12/2026, Moonraker n'accepte plus que le serveur (`192.168.1.112` : HA,
   Fluidd via Tailscale) et le laptop **Vador-2** (`192.168.1.36`, réservé dans la Bbox : envoi depuis
   OrcaSlicer), réglage `trusted_clients` de `moonraker.conf` (copie d'origine sur l'imprimante :
   `moonraker.conf.avant-restriction`). Limite : Moonraker croit l'en-tête `X-Real-IP`, donc un appareil du
   réseau local qui le falsifie passe encore ; ça bloque l'accès ordinaire, pas une attaque ciblée (la Bbox
   n'a pas de Wi-Fi invité : les appareils des invités sont sur le même réseau).
5. **Bbox** : changer son mot de passe d'administration (il a circulé dans une conversation) ; vérifier que
   le **pare-feu IPv6** est actif, que l'**UPnP** est désactivé et qu'aucune redirection de port / DMZ
   n'existe. Réservations DHCP faites le 6/12/2026 : serveur `.112` (`70:f1:1c:49:2a:66`), bandeau `.9`
   (`c8:f0:9e:9c:2a:80`), imprimante `.197` (`50:2b:73:e4:75:1c`). Sans elles, le serveur est revenu en `.111`
   après le redémarrage du dimanche : HA en local et le bandeau (MQTT sur `.112`) ne le trouvaient plus.
6. **Sauvegardes** : le disque dur est **dans le même PC** ; la copie chiffrée sur Google Drive couvre
   vol, incendie ou rançongiciel **à condition de garder ses deux clés hors du serveur** (gestionnaire de
   mots de passe). Tester une restauration de temps en temps. Les sauvegardes contiennent tous les secrets (`.env`, identité Tailscale, clés SSH,
   clé Wi-Fi) : ne jamais les copier en clair ailleurs.
7. **Dockge** monte `/var/run/docker.sock` : qui a son mot de passe a le contrôle total du serveur
   (mot de passe long et unique).
8. **Clé SSH du PC** : seul accès à distance, protégée par une phrase de passe (5/12/2026). Pas de seconde
   clé (choix assumé) : si le PC est perdu, secours = clavier + écran sur le serveur, puis ajouter la
   nouvelle clé dans `/root/.ssh/authorized_keys`.
9. **Images non épinglées** (`:latest`, `:stable`) : une mise à jour peut casser un service ; mettre à jour
   à la main (`docker compose pull && docker compose up -d`) plutôt qu'automatiquement.

## Sauvegardes et restauration

`homelab-sauvegarde.timer` lance [`services/sauvegarde/sauvegarde.sh`](services/sauvegarde/sauvegarde.sh)
**chaque nuit à 2 h** (ou au démarrage suivant si le serveur était éteint) :

| Dossier sur le disque dur | Contenu |
|---|---|
| `/mnt/hdd/sauvegardes/quotidien/AAAA-MM-JJ/conf/` | **tout ce qu'il faut pour remonter le serveur** : `/opt/stacks` (stacks, `.env`, configuration et `.storage` de Home Assistant, Dockge, Yuca), Wi-Fi (`/etc/network`), clés SSH du serveur et autorisées, identité Tailscale, pare-feu, réglages Docker et APT, volumes Docker (MQTT, webcam) |
| `…/bases/` | bases SQLite copiées **à chaud** de façon cohérente (`sqlite3 .backup`) puis **vérifiées** (`integrity_check`) : historique HA, routines, Yuca, Dockge |
| `…/donnees/pepito/` | enregistrements Pépito |
| `…/infos/` | paquets installés, conteneurs et images, ports `tailscale serve`, état des disques |
| `/mnt/hdd/sauvegardes/dernier` | lien vers la plus récente ; `ETAT.txt` : résultat de la dernière |

- **30 sauvegardes quotidiennes** gardées. Un fichier inchangé d'un jour à l'autre n'est pas recopié
  (lien dur) : une nuit coûte ~6 Mo. Dossier `700`, lisible par `root` seulement.
- **Redémarrage** après la sauvegarde : le **dimanche** et chaque fois qu'une mise à jour l'exige
  (`/run/reboot-required`). Jamais si l'imprimante imprime, ni si le serveur vient de démarrer, ni si la
  sauvegarde a échoué. Réglage dans `/etc/homelab/sauvegarde.conf` :
  `REDEMARRAGE=dimanche | chaque-nuit | jamais`, `GARDER_JOURS=30`.
- Redémarrage testé le 5/12/2026 : tout revient seul en ~1 min (pare-feu, Tailscale, conteneurs, HA).

```bash
cp services/sauvegarde/homelab-sauvegarde.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-sauvegarde.timer
systemctl start homelab-sauvegarde              # sauvegarde immédiate (+ redémarrage si c'est le jour)
SANS_REDEMARRAGE=1 services/sauvegarde/sauvegarde.sh   # sauvegarde immédiate, sans redémarrage
cat /mnt/hdd/sauvegardes/ETAT.txt ; journalctl -u homelab-sauvegarde -n 30
systemctl list-timers homelab-sauvegarde.timer  # prochaine exécution
```

### Remonter le serveur à partir du disque dur

Sur un Debian 13 neuf (Wi-Fi : étape 1 de l'installation), disque dur monté sur `/mnt/hdd` :

```bash
S=/mnt/hdd/sauvegardes/dernier
cp $S/conf/etc/network/interfaces /etc/network/ && cp -a $S/conf/etc/ssh/ssh_host_* /etc/ssh/
mkdir -p /root/.ssh && cp $S/conf/root/.ssh/authorized_keys /root/.ssh/
# Docker et Tailscale : étapes 3 et 4, puis reprendre l'identité Tailscale (même nom, même IP)
systemctl stop tailscaled && rsync -a $S/conf/var/lib/tailscale/ /var/lib/tailscale/ && systemctl start tailscaled
rsync -a $S/conf/opt/stacks/ /opt/stacks/
cp $S/bases/homelab_homeassistant_home-assistant_v2.db /opt/stacks/homelab/homeassistant/home-assistant_v2.db
cp $S/bases/homelab_data_routines_routines.db           /opt/stacks/homelab/data/routines/routines.db
cp $S/bases/homelab_dockge_data_dockge.db               /opt/stacks/homelab/dockge/data/dockge.db
cp $S/bases/yuca_data_products.db                       /opt/stacks/yuca/data/products.db
rsync -a $S/donnees/pepito/ /opt/stacks/homelab/data/pepito/
rsync -a $S/conf/etc/homelab/ /etc/homelab/ && cp $S/conf/etc/systemd/system/homelab-* /etc/systemd/system/
# puis la section Sécurité (sshd, daemon.json, paquets), et :
systemctl daemon-reload && systemctl enable --now homelab-pare-feu homelab-sauvegarde.timer
cd /opt/stacks/homelab && docker compose up -d --build
cd /opt/stacks/homelab/dockge && docker compose up -d
cd /opt/stacks/yuca && docker compose up -d --build
cat $S/infos/tailscale-serve.txt                 # refaire les « tailscale serve --bg --https=… » listés
```

### Copie hors site chiffrée (Google Drive)

À la fin de chaque sauvegarde, la copie du jour part sur **Google Drive** en **une archive chiffrée**
(`rclone crypt` : contenu et noms illisibles pour Google) : `archives/AAAA-MM-JJ.tar.gz`, environ 6 Mo,
**30 jours** gardés (`HORS_SITE_JOURS` dans `/etc/homelab/sauvegarde.conf`). Une archive plutôt qu'un
miroir : Drive met plus de 10 minutes pour quelques centaines de petits fichiers, contre environ 2 minutes
pour une archive. Le résultat est ajouté à `ETAT.txt` ; un échec de l'envoi n'empêche ni la sauvegarde
locale ni le redémarrage.

- **Accès Google** : `rclone` avec la portée `drive.file` (il ne voit **que** les fichiers qu'il a créés,
  dossier `homelab-sauvegardes`), distant `gdrive:` ; le distant chiffré est `homelab-chiffre:`.
- **Clés de chiffrement** : `/root/rclone-cles-de-chiffrement.txt` (mot de passe + sel, générés au
  hasard). **À recopier dans un gestionnaire de mots de passe** : si le serveur et son disque dur
  disparaissent, la copie sur Drive est illisible sans elles.
- Restauration testée le 5/12/2026 depuis Drive avec ces deux seules clés : archive identique au fichier près.

Mise en place (autorisation Google faite dans le navigateur du PC, par un tunnel SSH) :

```bash
apt install -y rclone
ssh -t -L 53682:127.0.0.1:53682 root@192.168.1.112 rclone config create gdrive drive scope drive.file
rclone config create homelab-chiffre crypt remote gdrive:homelab-sauvegardes \
  filename_encryption standard directory_name_encryption true password <mdp> password2 <sel>
```

Récupérer une archive sur une machine neuve (rclone installé, `gdrive` reconfiguré comme ci-dessus) :

```bash
rclone config create homelab-chiffre crypt remote gdrive:homelab-sauvegardes \
  filename_encryption standard directory_name_encryption true password <mdp> password2 <sel>
rclone ls homelab-chiffre:archives                       # archives disponibles
rclone copyto homelab-chiffre:archives/AAAA-MM-JJ.tar.gz /root/restauration.tar.gz
mkdir -p /mnt/hdd/sauvegardes/quotidien/restauree && tar -C $_ -xzf /root/restauration.tar.gz
ln -sfn quotidien/restauree /mnt/hdd/sauvegardes/dernier    # puis « Remonter le serveur » ci-dessus
```

Les droits des fichiers sont conservés dans l'archive (`.env` et clés en `600`).

## Versions des images Docker

Toutes les images sont **épinglées** sur une version précise (6/12/2026) : rien ne change tant qu'on ne
modifie pas le numéro dans le compose. Les images construites ici (`*:local`) partent de `python:3.13-slim`,
volontairement non figée au correctif près : chaque reconstruction récupère les correctifs de sécurité Python/Debian.

| Service | Image |
|---|---|
| Home Assistant | `ghcr.io/home-assistant/home-assistant:2026.12.0` |
| Mosquitto | `eclipse-mosquitto:2.1.4-alpine` |
| Z-Wave JS UI | `zwavejs/zwave-js-ui:11.27.1` |
| go2rtc (webcam) | `alexxit/go2rtc:1.10.0-hardware` |
| Dockge | `louislam/dockge:1.5.0` |
| AdGuard Home | `adguard/adguardhome:v1.0.1` |
| PostgreSQL | `postgres:17.12-alpine` : **profil `a-venir`**, pas encore déployé (un simple `docker compose up -d` ne le lance pas) |

**Mettre à jour un service** (une fois par mois environ, en lisant les notes de version, surtout pour HA) :

```bash
cd /opt/stacks/homelab
# 1. changer le numéro de version dans docker-compose.yml (dans Git), puis sur le serveur :
git pull && docker compose pull homeassistant && docker compose up -d --no-deps homeassistant
# en cas de problème : remettre l'ancien numéro, git pull, même commande (la sauvegarde de 2 h précède)
```

## Autres stacks

Chaque projet garde son propre repo, cloné dans `/opt/stacks/<nom>` pour apparaître dans Dockge.

### Yuca Maison (`/opt/stacks/yuca`)

API de la page « Yuca » 🥕 de Home Assistant : lecture des codes-barres et des tableaux nutritionnels
(ZBar, Tesseract), score des produits, base SQLite. Le Dockerfile et le `compose.yaml` sont dans le repo
[YUCA](https://github.com/Dark-OBELIX/YUCA), avec la procédure complète. L'ancien **bot Discord a été
retiré le 7/12/2026** (conteneur `yuca` supprimé ; la page HA fait la même chose sur la même base).

```bash
git clone https://github.com/Dark-OBELIX/YUCA.git /opt/stacks/yuca && cd /opt/stacks/yuca
# .env : cp .env.example .env && chmod 600 .env (YUCA_CORS_ORIGINS), plus de jeton Discord
mkdir -p data && chown 1000:1000 data
docker compose up -d --build --remove-orphans
```

- Données : `/opt/stacks/yuca/data/products.db` (sauvegardé chaque nuit).
- Mise à jour du code : `cd /opt/stacks/yuca && git pull && docker compose up -d --build --remove-orphans`
  (ou bouton *Update* dans Dockge après le `git pull`).

#### Page « Yuca » 🥕 dans Home Assistant

Page **« Yuca »** (icône carotte, **tous les utilisateurs**), qui remplace l'ancien bot Discord ; base
`data/products.db`.

- **🔍 Scanner** : photo du code-barres (appareil photo du téléphone) ou code tapé → score sur 100 avec
  son détail (nutrition 60 %, additifs 30 %, bio 10 %, plafond à 49 si additif à risque élevé), Nutri-Score,
  valeurs pour 100 g, additifs colorés par risque. Produit cherché dans la base, sinon sur Open Food Facts
  (bouton « Ajouter à ma base »).
- **➕ Ajouter** : ① photo du code-barres (ou code tapé ; pré-rempli depuis Open Food Facts s'il y est,
  avertissement s'il est déjà dans la base) → ② photo du tableau nutritionnel, lu par OCR →
  ③ vérification et correction des valeurs, nom, Nutri-Score, additifs (`E330, E415`), bio → enregistrer.
- **📋 Ma base** : liste et recherche par nom, avec le score de chaque produit.
- Limite : un produit ajouté sans Nutri-Score a 0 pour la partie nutrition du score (le calcul
  ne se base que sur la lettre du Nutri-Score) ; la choisir dans le formulaire si elle est sur l'emballage.

```
yuca-card.js  →  http://192.168.1.112:8099/api/…  (page en HTTP)  ou  https://…ts.net:8448/api/… (HTTPS)
                     └ yuca-api (repo YUCA, api.py) → /opt/stacks/yuca/data/products.db
```

- **Accès** : chaque requête porte la session Home Assistant, vérifiée auprès de HA (WebSocket) ;
  CORS limité aux adresses de HA (`YUCA_CORS_ORIGINS` dans `/opt/stacks/yuca/.env`).
- L'appareil photo s'ouvre directement sur téléphone ; sur PC, on choisit une image.

```bash
cd /opt/stacks/yuca && git pull
echo "YUCA_CORS_ORIGINS=https://serveurhome.tail935d3b.ts.net,http://192.168.1.112:8123" >> .env
docker compose up -d --build --remove-orphans         # yuca-api
tailscale serve --bg --https=8448 http://127.0.0.1:8099
cd /opt/stacks/homelab && docker compose stop homeassistant
python3 services/navigation/make_navigation.py homeassistant/.storage   # pages « Outils » et « Bureau »
docker compose start homeassistant
```

## Home Assistant à distance (Tailscale)

```bash
tailscale serve --bg --tls-terminated-tcp=443 tcp://localhost:8123
```

Home Assistant est alors joignable sur `https://serveurhome.<tailnet>.ts.net`, uniquement
depuis tes appareils Tailscale. Sur le réseau local : `http://192.168.1.112:8123`.

Tailscale gère le certificat HTTPS et transmet la connexion telle quelle, sans en-têtes de proxy :
aucun réglage de « proxy de confiance » n'est nécessaire dans Home Assistant. Contrepartie :
Home Assistant voit les connexions distantes comme venant de `127.0.0.1`.

> Les versions récentes de Home Assistant ignorent le bloc `http:` de `configuration.yaml`
> (réglages dans Paramètres → Système → Réseau, avec confirmation sous 5 minutes).
> Le relais HTTP classique (`tailscale serve --bg http://localhost:8123`) renvoie donc une erreur 400
> tant que le proxy n'y est pas déclaré.

Dans l'app Home Assistant (iPhone) : URL interne = adresse locale associée au Wi-Fi de la maison,
URL externe = adresse `ts.net`. Dans l'app Tailscale : activer **VPN On Demand**.

## Bandeau LED de la chambre (MQTT)

Le firmware est dans [`firmware/led_web/`](firmware/led_web/README.md) : configuration dans son propre `.env`
(Wi-Fi, nombre de pixels, broker MQTT…), MQTT avec découverte automatique Home Assistant, OTA.

1. **Brancher Home Assistant sur Mosquitto** : Paramètres → Appareils et services → Ajouter une intégration
   → **MQTT** → broker `127.0.0.1`, port `1883`, utilisateur et mot de passe = `MQTT_USER` / `MQTT_PASSWORD` du `.env`.
2. **Flasher le bandeau** (voir son README) avec `MQTT_URI=mqtt://192.168.1.112:1883` et les mêmes identifiants.
   L'appareil apparaît tout seul dans l'intégration MQTT : lumière, preset, bouton « Enregistrer comme preset »,
   signal Wi-Fi, adresse IP.
   Fait le 5 décembre 2026 depuis le laptop (`~/esp/homelab/firmware/led_web`, ESP-IDF 5.2) : le `.env` du
   firmware y reprend le Wi-Fi de l'ancien `main.c`, le `MQTT_PASSWORD` du serveur et un `OTA_PASSWORD` généré.
   Si le flash échoue avec « Input/output error » sur `/dev/ttyUSB0` (adaptateur CH340) : débrancher et
   rebrancher l'ESP32, si possible sur un autre port ou avec un autre câble.
   Les presets de l'ancienne version ne sont pas repris (à recréer).
3. **Carte de tableau de bord** `led-strip-card` (couleur, luminosité, presets) :
   - le fichier est déjà dans `homeassistant/www/` (servi sur `/local/`) ; après un `git pull`, redémarrer HA
     si le dossier `www` vient d'être créé ;
   - Paramètres → Tableaux de bord → ⋮ → **Ressources** → Ajouter : `/local/led-strip-card.js`, type
     « Module JavaScript » (menu visible avec le *mode avancé* activé dans ton profil) ;
     si le menu est introuvable, l'ajouter côté serveur, Home Assistant arrêté : fichier
     `homeassistant/.storage/lovelace_resources` avec l'élément
     `{"id": "<hex aléatoire>", "url": "/local/led-strip-card.js?v=1", "type": "module"}`
     (fait ainsi le 5 décembre 2026) ;
   - dans un tableau de bord, ajouter une carte « Manuel » :
     ```yaml
     type: custom:led-strip-card
     entity: light.chambre_bandeau_chambre   # nom réel : l'appareil est dans la pièce « Chambre »
     transition: 0.5
     ```
   Sans carte personnalisée, la carte native *Tuile* avec la fonction « Luminosité » et la fenêtre de
   l'entité (roue chromatique) suffisent aussi.
4. **Pages** : réglage détaillé dans l'onglet **Chambre** de la page Maison (`/dashboard-maison/chambre`,
   `VUE_CHAMBRE`) ; bouton simple « Bandeau chambre » dans l'onglet *Maison* : `script.chambre_bandeau_basculer`
   (`homeassistant/packages/chambre.yaml`) éteint le bandeau, ou le rallume sur le **dernier preset lancé**
   (gardé dans `input_text.chambre_dernier_preset`, car le sélecteur du firmware repasse à « Aucun » dès qu'on
   change la couleur à la main) ; sans preset mémorisé, simple allumage sur le dernier réglage.

## Blocage des publicités (AdGuard Home)

AdGuard Home (`adguard/adguardhome:v1.0.1`, déployé le 6/12/2026) répond aux requêtes DNS et renvoie une
adresse vide (`0.0.0.0` / `::`) pour les domaines de publicité et de pistage. Les requêtes autorisées partent
vers Internet **chiffrées** (DNS over HTTPS).

| Élément | Réglage |
|---|---|
| DNS (port 53) | écoute sur `192.168.1.112` (réseau local) et `100.115.184.5` (Tailscale) seulement ; pare-feu : réseau local et Tailscale |
| Interface d'administration | `127.0.0.1:3003` (le 3000 est pris par Z-Wave JS), via `tailscale serve` : `https://serveurhome.tail935d3b.ts.net:8450` ; compte `Hugo` |
| DNS en amont | `https://dns.quad9.net/dns-query` et `https://cloudflare-dns.com/dns-query`, en **parallèle** ; amorçage `1.1.1.1`, `1.0.0.1`, `192.168.1.254` ; **secours** : Bbox puis `1.1.1.1` ; **cache optimiste** (réponse immédiate depuis le cache si l'amont hésite) ; **DNSSEC**. ⚠️ Quad9 en DNS classique (port 53 : `9.9.9.9`, `149.112.112.112`) est **bloqué** sur cette ligne Bouygues (constaté le 6/12/2026, cause des ratés) ; Quad9 en DNS chiffré fonctionne |
| Listes de blocage | AdGuard DNS filter + **HaGeZi Multi PRO** (≈ 234 000 domaines) |
| Limite de débit | **désactivée** (`ratelimit: 0`) : la limite par défaut (20 requêtes/s par sous-réseau) ignorait en silence les rafales d'un navigateur ou d'une appli (X qui ne charge pas, `github.com` introuvable, 6/12/2026) ; le DNS n'est joignable que du réseau local et de Tailscale |
| Noms des appareils | résolution inverse par la Bbox (`192.168.1.254`) dans le journal des requêtes |
| Noms locaux | réécriture `mabbox.bytel.fr` → `192.168.1.254` (interface de la Bbox, introuvable sur Internet) ; domaine `.lan` envoyé à la Bbox (`[/lan/]192.168.1.254`) |
| Configuration | `adguardhome/conf/AdGuardHome.yaml` (hors Git : compte admin), sauvegardé chaque nuit |

### Qui l'utilise : les appareils Tailscale

Console Tailscale → **DNS** → *Global nameservers* : `100.115.184.5`, **Override DNS servers** activé.
Tous les appareils connectés à Tailscale (PC, iPhone, plus tard Flo) passent par AdGuard, **à la maison comme
en 4G**. La TV, les invités et les appareils sans Tailscale ne sont pas filtrés (choix du 6/12/2026 : pas de
DNS distribué par la Bbox, pour ne pas couper Internet à toute la maison si le serveur s'arrête).

- **Le serveur lui-même n'en dépend pas** : `tailscale set --accept-dns=false` sur le serveur (il garde le DNS
  de la Bbox) et DNS des conteneurs fixé dans `securite/daemon.json`. AdGuard arrêté = HA et les services
  fonctionnent toujours.
- **Si AdGuard (ou le serveur) est arrêté**, les appareils Tailscale ne résolvent plus les noms : couper
  Tailscale sur l'appareil, le temps que le serveur revienne.
- **Toute la maison plus tard** : la Bbox permet de distribuer un DNS (option DHCP 6, `dhcp/options` de son API)
  pour l'IPv4 seulement ; à envisager avec un second AdGuard de secours (Raspberry Pi).

```bash
docker compose up -d adguardhome
tailscale serve --bg --https=8450 http://127.0.0.1:3003
# Premier lancement : assistant sur https://serveurhome.<tailnet>.ts.net:8450
#   interface web : lo / 127.0.0.1, port 3003 ; DNS : wlx70f11c492a66 / 192.168.1.112, port 53
# Puis, AdGuard arrêté, dans adguardhome/conf/AdGuardHome.yaml : ajouter 100.115.184.5 à dns.bind_hosts,
# upstream_dns, upstream_mode: parallel, bootstrap_dns, local_ptr_upstreams, liste HaGeZi (voir tableau).
tailscale set --accept-dns=false
```

### Dans Home Assistant

Intégration **AdGuard Home** (ajoutée dans l'interface le 6/12/2026) : hôte `127.0.0.1`, port `3003`, sans SSL,
compte `Hugo`. Interrupteur `switch.bureau_adguard_home_protection` (couper le filtrage quelques minutes si
un site casse), statistiques (`sensor.bureau_adguard_home_requetes_dns`, `…_requetes_dns_bloquees`,
`…_taux_de_requetes_dns_bloquees`). L'interrupteur **« Serveur DHCP »** est **désactivé dans HA** : l'activer
lancerait un DHCP concurrent de celui de la Bbox.

**Bloqueur de pub** : `lock.bloqueur_de_pub` dans les **Favoris de la Vue d'ensemble**. C'est une entité
« verrou » parce que les tuiles de la Vue d'ensemble ont des couleurs fixées par HA, et que seul ce type passe du
**vert** (blocage **Actif**) à l'**orange** (blocage **Suspendu**). Elle vient d'une petite intégration maison,
[`custom_components/bloqueur_pub`](homeassistant/custom_components/bloqueur_pub/lock.py), dont les traductions
affichent « Actif » / « Suspendu » au lieu de « Verrouillé » / « Déverrouillage » (impossible avec une entité
template). Bouton 🔓 : blocage suspendu 5 min ([`script.adguard_pause_5_min`](homeassistant/packages/adguard.yaml)),
puis rétabli tout seul avec une **notification** sur l'iPhone ; 🔒 pendant la pause : blocage rétabli tout de
suite. Si HA redémarre pendant une pause, la protection est rétablie au démarrage. Les favoris de la Vue
d'ensemble (panneau `home`, générée par HA) sont dans `frontend.system_data` → `home.favorite_entities`, écrits
par `make_navigation.py` (`FAVORIS_ACCUEIL`, `ANCIENS_FAVORIS` retirés).

### Tester

```bash
dig @192.168.1.112 doubleclick.net +short      # 0.0.0.0 : bloqué
dig @100.115.184.5 wikipedia.org +short        # une vraie adresse : autorisé
```

Si un site ou une app casse : interface AdGuard → **Journal des requêtes** → trouver le domaine bloqué →
*Débloquer*.

### Limites

- Les publicités servies depuis le même domaine que le contenu (YouTube, Twitch, certaines apps) ne sont
  pas bloquables par DNS.
- Une app qui utilise son propre DNS chiffré contourne le filtre.
- **Point de défaillance unique** : serveur arrêté = plus de résolution DNS à la maison. Un deuxième
  AdGuard Home (par exemple sur le futur Raspberry Pi) réglé en DNS secondaire réglerait ce point.

## Bot Discord (étape 2)

Quand le dossier `assistant/` existe :

```bash
docker compose --profile bot --profile a-venir up -d --build   # le bot dépend de PostgreSQL
```

## Feuille de route

1. ✅ Socle : Home Assistant, accès Tailscale (Ollama retiré le 6/12/2026)
2. Coach : bot Discord, `/eau`, `/repas` (table CIQUAL), `/poids`, `/bilan`
3. Agenda : Google Agenda (`/agenda`, `/ajout`, `/creneau`)
4. Garmin et automatisations (briefing 07:30, rappels d'eau, bilans)
5. Mails en lecture seule, messages libres avec l'agent
6. Domotique : ✅ bandeau LED en MQTT, ✅ blocage des publicités (AdGuard Home) ; clé Zigbee, commandes `/maison`, micros ESP32
7. Plus tard : réseau domotique séparé (Raspberry Pi sous OpenWrt)

## Points d'attention

- Images Docker épinglées : voir « Versions des images Docker ».
- Mails : lecture seule ; toute écriture dans l'agenda demande une confirmation dans Discord.
