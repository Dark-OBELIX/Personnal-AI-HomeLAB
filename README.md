# Personnal-AI-HomeLAB

Serveur domotique auto-hébergé (PC i5 7e gén., 8 Go, sans GPU, Debian 13) : Home Assistant et des services
maison (météo, radar, routines, Yuca, Pépito, Sentinelle…), pour Hugo et Flo. Accès à distance par Tailscale
uniquement.

- [`CLAUDE.md`](CLAUDE.md) : contexte et règles pour reprendre le projet avec Claude.
- [`error.md`](error.md) : erreurs déjà rencontrées et leurs corrections.

## Services

| Service | Rôle | Exposé |
|---|---|---|
| `homeassistant` | Domotique (réseau de l'hôte : mDNS, HomeKit) | `:8123` local, `tailscale serve` (TCP 443) |
| `mosquitto` | Broker MQTT avec mot de passe (bandeau LED, wifi-info, radar) | `:1883` local |
| `adguardhome` | Blocage pubs et pisteurs par DNS (appareils Tailscale) | DNS `:53` (local + Tailscale), admin HTTPS `:8450` |
| `zwave-js-ui` | Clé Z-Wave Aeotec Z-Stick Gen5 → HA | interface HTTPS `:8449`, WebSocket `127.0.0.1:3000` |
| `webcam` | go2rtc : webcam USB → H.264 (GPU Intel) → caméra HA | `127.0.0.1:1984` / `:8554` |
| `wyoming-whisper`, `wyoming-piper`, `wyoming-openwakeword` | Assistant vocal « Jarvis » : voix → texte, texte → voix, mot d'activation | `127.0.0.1:10300` / `10200` / `10400` |
| `wifi-info` | Appareils connectés à la Bbox → MQTT | aucun port |
| `radar` | Avions autour de la maison (adsb.fi) → MQTT + API | HTTPS `:8444` |
| `meteo` | Météo très locale (Météo-France, Open-Meteo, RainViewer) | `:8097` local, HTTPS `:8446` |
| `routines` | Suivi mensuel des routines par utilisateur (SQLite) | `:8098` local, HTTPS `:8447` |
| `jarvis` | Page Jarvis : maison en local, « Jarvis » → Haiku, « Friday » → Opus ; apprenti des phrases d'Assist | `:8100` local, HTTPS `:8451` |
| `pepito` | Enregistreur audio → MP3 par utilisateur | HTTPS `:8445` |
| `yuca-api` | Score des produits (code-barres, OCR), stack `/opt/stacks/yuca`, repo [YUCA](https://github.com/Dark-OBELIX/YUCA) | `:8099` local, HTTPS `:8448` |
| `dockge` | Interface des stacks Docker (stack `dockge/`) | HTTPS `:5001` |
| Fluidd (imprimante) | Relais vers l'imprimante 3D | HTTPS `:8443` |
| Scripts de l'hôte | `etat`, `sentinelle` (chaque minute), `sauvegarde` (2 h), timers systemd | — |
| `postgres`, `assistant` | Profils `a-venir` et `bot` : pas déployés | — |

Les ports HTTPS sont servis par `tailscale serve` (tailnet seulement). Pare-feu (`securite/pare-feu.nft`) :
seuls le réseau local, Tailscale et les conteneurs joignent le serveur.

## Installation du serveur (Debian 13)

Debian 13.8 *netinst*, sans interface graphique, on travaille en **`root`** (pas de `sudo`).

**1. Wi-Fi** (outils installés depuis une clé USB : `wpasupplicant`, `iw`) :

```bash
wpa_passphrase "NomDuWifi"          # → psk=<64 caractères>
nano /etc/network/interfaces        # allow-hotplug wlx70f11c492a66 / iface … inet dhcp / wpa-ssid / wpa-psk
chmod 600 /etc/network/interfaces && ifup wlx70f11c492a66
printf 'deb http://deb.debian.org/debian trixie main contrib non-free-firmware\ndeb http://deb.debian.org/debian trixie-updates main contrib non-free-firmware\ndeb http://security.debian.org/debian-security trixie-security main contrib non-free-firmware\n' > /etc/apt/sources.list
apt update && apt upgrade -y
```

IP `192.168.1.112` réservée dans la Bbox (MAC `70:f1:1c:49:2a:66`), voir [Plan d'adressage](#plan-dadressage-du-réseau).

**2. SSH par clé** :

```bash
apt install -y openssh-server curl
mkdir -p /root/.ssh && chmod 700 /root/.ssh
curl -fsSL https://github.com/Dark-OBELIX.keys >> /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys
```

**3. Docker** (dépôt officiel) :

```bash
apt install -y ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc && chmod a+r /etc/apt/keyrings/docker.asc
printf 'Types: deb\nURIs: https://download.docker.com/linux/debian\nSuites: trixie\nComponents: stable\nSigned-By: /etc/apt/keyrings/docker.asc\n' > /etc/apt/sources.list.d/docker.sources
apt update && apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

**4. Tailscale** (dépôt officiel) :

```bash
curl -fsSL https://pkgs.tailscale.com/stable/debian/trixie.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL https://pkgs.tailscale.com/stable/debian/trixie.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list
apt update && apt install -y tailscale && tailscale up --hostname=serveurhome
tailscale set --accept-dns=false        # le serveur garde le DNS de la Bbox
```

Console Tailscale : *Disable key expiry* sur `serveurhome`, MagicDNS et HTTPS Certificates activés.

**5. Sécurité** : voir [Sécurité](#sécurité).

**6. Disque dur 1 To** (copie de redondance, ancien Ubuntu effacé par des zéros) :

```bash
D=/dev/disk/by-id/ata-ST1000VX000-1CU162_S1DJJTWJ
parted -s $D mklabel gpt mkpart hdd ext4 0% 100% && mkfs.ext4 -L hdd ${D}-part1
mkdir -p /mnt/hdd && echo "LABEL=hdd /mnt/hdd ext4 defaults,nofail,x-systemd.device-timeout=10s 0 2" >> /etc/fstab
systemctl daemon-reload && mount /mnt/hdd
```

## Démarrage

Les stacks sont dans `/opt/stacks` (lu par Dockge).

```bash
mkdir -p /opt/stacks && git clone https://github.com/Dark-OBELIX/Personnal-AI-HomeLAB.git /opt/stacks/homelab
ln -s /opt/stacks/homelab ~/homelab && cd ~/homelab
cp .env.example .env && chmod 600 .env
sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
sed -i "s|^MQTT_PASSWORD=.*|MQTT_PASSWORD=$(openssl rand -hex 16)|" .env
mkdir -p data/routines data/pepito && chown 1000:1000 data/routines data/pepito
docker compose up -d --build
cd dockge && docker compose up -d
```

Puis les relais HTTPS (liste aussi dans chaque sauvegarde, `infos/tailscale-serve.txt`) :

```bash
tailscale serve --bg --tls-terminated-tcp=443 tcp://localhost:8123   # Home Assistant
for p in "5001 5001" "8444 8095" "8445 8096" "8446 8097" "8447 8098" "8448 8099" "8449 8091" "8450 3003" "8451 8100"; do
  set -- $p; tailscale serve --bg --https=$1 http://127.0.0.1:$2; done
tailscale serve --bg --https=8443 http://192.168.1.23:80            # Fluidd
```

Les relais HTTP de HA donnent une erreur 400 (voir [error.md](error.md)) : on passe en TCP. Les connexions
distantes apparaissent donc comme `127.0.0.1` dans HA.

## Pages de Home Assistant

### Style de l'interface (refonte du 01/01/2027)

Sobre et technique : neutres légèrement bleutés, **une seule couleur d'accent, l'ambre**, réservée à ce qui est
allumé ou choisi ; police **Geist**, chiffres en **Geist Mono** ; **icônes au trait** (Material Design Icons
`mdi:*-outline`) avec une teinte discrète par pièce, **plus d'emojis** dans les cartes ; cartes seulement pour ce
qui se touche, les informations en lignes. Clair et sombre suivent l'appareil.

- **Thème `homelab`** ([`homeassistant/themes/homelab.yaml`](homeassistant/themes/homelab.yaml), modes clair et
  sombre) : couleurs de HA + variables `--hl-*` pour les cartes maison (`--hl-accent`, `--hl-surface`, `--hl-line`,
  teintes des pièces `--hl-r-salon`…). Chargé par `frontend: themes:` dans `configuration.yaml`. Thème par défaut
  pour tous : `frontend.set_theme` (`name: homelab`, une fois sans `mode` et une fois avec `mode: dark`) ; chaque
  compte peut choisir autre chose dans son profil.
- **Module [`www/homelab-ui.js`](homeassistant/www/homelab-ui.js)** (toutes les pages, `frontend: extra_module_url`) :
  charge la police et ajoute sur téléphone (≤ 768 px) une **barre du bas** : Maison (3D), Perso (Listes), **Jarvis en orbe au
  milieu** (sans texte), Outils, puis **Bureau** pour les admins ou **Plus** (ouvre le menu de HA) pour Flo ; sur téléphone, pour les
  admins, le menu de HA (☰ de l'en-tête) ne montre que **Activité et Paramètres** : le reste est dans la barre, le profil se règle depuis l'ordinateur ; `MENU_TELEPHONE`
  dans le module ; Flo garde son menu habituel). Elle se cache quand le clavier est ouvert ;
  les pages gardent la place (`--view-container-padding-bottom`, `--hl-barre-h` pour les cartes plein écran).
  Après une modification : augmenter `?v=` dans `configuration.yaml` et redémarrer HA.

### Barre latérale

| Entrée | Adresse | Visible par | Onglets |
|---|---|---|---|
| Vue d'ensemble | `/home` | tous | générée par HA : seulement des **favoris** (Aujourd'hui, À venir, Services, Bloqueur de pub, Tickets resto) |
| 🏠 Maison (**page par défaut**) | `/dashboard-maison` | tous | **3D** (onglet ouvert au lancement : maquette 3D de l'appart, voir « Vue 3D »), **Résumé** (chemin `/dashboard-maison/maison`, carte [`maison-card.js`](homeassistant/www/maison-card.js) : en lignes, dehors, lumières allumées avec « Tout éteindre », qui est là ; ambiances du salon ; une tuile par lumière, toucher = on/off, appui long = fiche ; pièces avec leur état réel : frigo, lave-linge et fin prévue, lumières ; une ligne « Intérieur » apparaîtra avec les capteurs de température, `interieur` dans `VUE_MAISON`), **Salon** (plafonnier, lampe du salon), **Chambre**, **Cuisine** (frigo LG), **Salle de bain** (lave-linge LG), **Bureau** (barre de l'écran et lumière de l'établi, ancien onglet Lumière de la page Bureau), **Énergie** |
| 🤖 Jarvis | `/jarvis` | tous | onglets **Cerveau**, **IA** (dépenses de l'API Claude) et **Prof** (rapports du prof de Jarvis), pour les admins (01/01/2027) ; onglet Jarvis (16/12, refait le 01/01/2027) : **orbe** en haut (sphère de points animée : au repos, à l'écoute, réfléchit, répond, erreur ; teinte de l'agent qui parle : Jarvis ambre, Edith vert d'eau, Friday bleu ; la toucher = dicter ; l'agent actif dessous), bouton **Schéma** pour l'ancien **schéma animé** (Jarvis au centre, Friday, nuages Opus et Haiku, maison, Prof ; les liens montrent la demande qui monte, la réflexion, les outils, la réponse) et **conversation** dessous (maison en local, « Jarvis » → Haiku, « Friday » → Opus pour les admins ; 🎤, 🔊, apprenti). Toucher Haiku / Friday préremplit le mot-clé, toucher Jarvis lance la dictée, toucher le Prof ouvre Jarvis → Prof ; coûts de la conversation (dollars, jetons) et du mois sur une ligne en haut à droite ; la bulle du Prof (`GET /api/prof`, lue toutes les 15 s) montre le cours en cours (lien vers Opus, puis « enseigne » vers Jarvis) ou le nombre de phrases en attente. Micro du navigateur en HTTPS seulement (appli HA ou adresse Tailscale) |
| 👤 Perso | `/perso` | tous | onglet **Listes** (tous, par défaut) : **tableau façon Notion** ([`listes-board-card.js`](homeassistant/www/listes-board-card.js)) : une colonne par liste, avec une icône au trait et sa teinte (courses, To-do Hugo, To-do Flo ; la To-do Jarvis n'est que dans Jarvis → Cerveau), tâches en cartes (case à cocher, titre, échéance colorée : en retard / aujourd'hui ; icône de texte = a un détail), « + Nouvelle tâche » (le texte = le titre), **toucher une carte l'ouvre** (titre, détail, état), ✕ pour supprimer ; **états TODO / BACKLOG** (Hugo et Flo, pas les courses) en pastille, la toucher bascule, TODO toujours au-dessus — rangé dans le détail de la tâche : 1re ligne `#backlog` (sans marqueur = TODO, comme une tâche ajoutée par Jarvis) ; terminées repliées (« Vider ») ; sur téléphone, colonnes en défilement horizontal ; éléments terminés supprimés le dimanche à 1 h 55, avant la sauvegarde ([`listes.yaml`](homeassistant/packages/listes.yaml)) ; **Routines, Tickets resto, Calendrier** (admins seulement) |
| 🧰 Outils | `/outils` | tous | Météo, Radar, Yuca, Pépito |
| 🖥️ Bureau | `/bureau` | admins | Imprimante 3D, Info Wi-Fi, Services, Sécurité (Lumière est passée dans Maison → Bureau, IA et Prof dans Jarvis, le 01/01/2027) |
| 📋 Activité | `/logbook` | tous | panneau natif |

**Tout est écrit par [`services/navigation/make_navigation.py`](services/navigation/make_navigation.py)** : pages,
onglets, ressources des cartes, favoris de la Vue d'ensemble (`FAVORIS_ACCUEIL`), ordre et panneaux masqués de
la barre (par utilisateur ; `MASQUES_PAR_UTILISATEUR` : pour Flo, Énergie, Activité, Historique, Médias). Une
modification faite dans l'interface est écrasée. Les vues des services viennent du `make_dashboard.py` de
chacun (`VIEW`, `CARD_URL`, `CARD_VERSION`). Un nouveau compte HA : relancer le script après sa première
connexion. Pour appliquer un changement (**HA arrêté**) :

```bash
cd /opt/stacks/homelab && docker compose stop homeassistant
python3 services/navigation/make_navigation.py homeassistant/.storage
docker compose start homeassistant
```

Cartes maison : `homeassistant/www/*-card.js` (servies sur `/local/`, à ajouter à la liste blanche du
`.gitignore`). Après une modification : relancer le script (la version `?v=` est l'empreinte du fichier, automatique). Typographie commune :
police du thème (Geist), texte 14 px, titres 16 px semi-gras, chiffres en `var(--hl-mono)` ; couleurs par les
variables `--hl-*` du thème, avec une valeur de secours (`var(--hl-accent, var(--primary-color))`).

### État des services

[`services/etat/etat.py`](services/etat/etat.py), lancé chaque minute sur l'hôte (`homelab-etat.timer`), écrit
`homeassistant/etat_services.json`, lu par [`packages/services.yaml`](homeassistant/packages/services.yaml) :
conteneurs, pare-feu, Tailscale, disque de sauvegarde, sauvegarde de moins de 36 h, plus la santé de
certaines intégrations (groupe `binary_sensor.sante_ha` : TomTom, IMAP…). Panne de plus de 3 min →
notification. Favori « Services » et onglet Bureau → Services.

```bash
cp services/etat/homelab-etat.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-etat.timer
```

### Widget iPhone « Maison Jarvis »

Widget de l'app Claude (iOS 26.4 ou plus), code dans [`widget-iphone/`](widget-iphone/) (`widget.js`, `widget.json` ;
le reste est produit par la vérification et n'est pas versionné). Publié comme artefact privé sur le compte Claude de Hugo.

- **Orbe ambre** : ouvre la page Jarvis (`/jarvis/jarvis`) dans Safari. Un lien de widget doit être en `https://` :
  l'app HA ne peut pas être ouverte directement.
- **Touches Salon et Bureau** : éteignent toutes les lumières de la pièce. Chaque touche appelle un webhook de HA
  ([`packages/widget.yaml`](homeassistant/packages/widget.yaml)) : `POST /api/webhook/homelab_widget_eteindre_salon`
  (ou `_bureau`). Après le toucher, la touche montre une coche et l'heure (« Éteint · 16:42 »). Le grand format
  liste les derniers « éteint » faits depuis le widget.
- **Sécurité** : les identifiants des webhooks ne sont pas secrets. La protection vient du réseau : HA n'est
  joignable que par Tailscale ou le Wi-Fi de la maison, et `local_only` refuse les appels venus d'Internet.
  Un webhook ne sait qu'éteindre. L'iPhone doit avoir Tailscale actif (VPN On Demand) hors de la maison.
- Tailles : petit, moyen, grand, très grand ; iPad : format large en 2 colonnes.

## Utilisateurs et accès à distance

| Compte HA | Rôle | Pages |
|---|---|---|
| `Home_hugo` | administrateur | toutes |
| `Flo` | non administrateur | Vue d'ensemble, Maison (tous les onglets), Perso (onglet Listes seulement), Outils, Jarvis (onglet Jarvis seulement, sans Friday) ; Énergie, Activité, Historique et Médias masqués du menu |

- Pages réservées : `require_admin` (gardé par les scripts). HA n'a **pas de droits par entité** : masquer une
  page ne protège pas des données sensibles.
- **À distance** : Tailscale seulement. URL locale `http://192.168.1.112:8123`, externe
  `https://serveurhome.tail935d3b.ts.net`. iPhone : app Tailscale avec **VPN On Demand** ; app HA : URL interne
  liée au Wi-Fi « Chez les medocains », URL externe `ts.net`.
- **Flo** : `serveurhome` partagé à son compte Tailscale, règle d'accès dans
  [`securite/tailscale-acl.hujson`](securite/tailscale-acl.hujson) (443 et 8444–8448 seulement). App HA :
  « iPhone 14 de Floriane » (`notify.mobile_app_iphone_14_de_floriane`).

## Lumières

### Bandeau LED de la chambre (MQTT)

Firmware [`firmware/led_web/`](firmware/led_web/README.md) (ESP32, ESP-IDF 5.2, `.env` propre : Wi-Fi, pixels,
`MQTT_URI=mqtt://192.168.1.112:1883`, OTA), découverte MQTT : `light.chambre_bandeau_chambre`,
`select.chambre_bandeau_chambre_preset`, bouton « Enregistrer comme preset ». IP `.20` réservée.

- Intégration **MQTT** de HA : broker `127.0.0.1:1883`, identifiants `MQTT_USER` / `MQTT_PASSWORD` du `.env`.
- Carte `custom:led-strip-card` (couleurs rapides, couleur personnalisée, luminosité, presets) : onglet
  **Chambre**.
- Bouton « Bandeau chambre » de l'onglet Maison : `script.chambre_bandeau_basculer`
  ([`packages/chambre.yaml`](homeassistant/packages/chambre.yaml)) éteint, ou rallume sur le **dernier preset
  lancé** (`input_text.chambre_dernier_preset` : le sélecteur repasse à « Aucun » dès qu'on change la couleur).
- Exposé à Siri par le pont HomeKit.

### Ampoules Wi-Fi Energizer du salon (Tuya Local)

Deux ampoules Tuya RGB + blanc (2 700–6 500 K), protocole **3.52** (3.5 avec détection « device22 », voir
error.md), pilotées **en local** par l'intégration
communautaire [Tuya Local](https://github.com/make-all/tuya-local) 2026.11.2 (non versionnée) :
`light.ampoule_energizer_1` (192.168.1.21) et `light.ampoule_energizer_2` (192.168.1.22).

```bash
cd /opt/stacks/homelab && T=$(mktemp -d)
curl -fsSL https://github.com/make-all/tuya-local/archive/refs/tags/2026.11.2.tar.gz | tar xz -C $T
cp -r $T/tuya-local-2026.11.2/custom_components/tuya_local homeassistant/custom_components/
rm -rf $T && docker compose restart homeassistant
```

- **Ajout** : Ajouter une intégration → Tuya Local → « cloud assisted » (QR code scanné dans Smart Life) ; le
  cloud ne sert qu'à récupérer la clé locale. Le compte Smart Life est gardé (l'app peut être supprimée) ;
  mise à jour automatique du logiciel des ampoules coupée.
- **Sans Internet** : IP fixes et pause permanente « Ampoules sans Internet » dans **Bbox → Contrôle
  d'accès** (seulement ces deux appareils ; option « nouveaux appareils » désactivée). Pour réappairer : les
  décocher le temps de l'opération.
- **Salon** ([`packages/salon.yaml`](homeassistant/packages/salon.yaml)) : groupe `light.plafonnier_salon`,
  scènes `scene.salon_lumiere_blanche` (5 200 K, 100 %) et `scene.salon_lumiere_chaude` (2 700 K, 40 %).
  Profil Tuya Local **`rgbcw_lightbulb`** (le profil détecté, `rgbwc_lightbulb`, inversait la température).
  Onglet **Salon** : 3 boutons, choix *Les deux / Ampoule 1 / Ampoule 2* (`input_select.salon_ampoule_couleur`)
  et carte couleur `led-strip-card` pour la ou les ampoules choisies.
- **Interrupteur mural** : il coupe le courant (ampoules « indisponibles ») ; le laisser allumé.
- Pas d'OpenBeken / ESPHome : firmware récent, probablement protégé contre tuya-cloudcutter.

### Vue 3D de l'appartement (onglet Maison → 3D, par défaut)

Maquette 3D de l'appart (three.js, chargé depuis jsDelivr) : pièces cliquables, **clic sur une lumière = on/off
direct**, portes, fenêtres, équipements,
murs coupés, jour / nuit (suit `sun.sun`). C'est le **1er onglet de la page Maison**, donc ce qui s'ouvre au
lancement de HA.

- **Maquette** `/local/appart-3d.html` : **hors Git** (plan de l'appartement, repo public). Source : dossier
  `plans/` du laptop (`appart-3d.html`, plan `appart.drawio`), à côté du repo. Après une modification :
  ```bash
  scp ../plans/appart-3d.html root@192.168.1.112:/opt/stacks/homelab/homeassistant/www/appart-3d.html
  ```
  puis incrémenter `?v=` de `MAQUETTE` dans la carte (cache des navigateurs). Copie d'avant la refonte :
  `plans/appart-3d.avant-refonte.html`.
- **Panneau « Mon intérieur »** (retouché le 01/01/2027) : accent ambre, 4 tuiles (dehors, lumières avec
  **« Tout éteindre »**, fenêtres, présence), une icône de couleur par pièce et son état réel en 2e ligne.
- **Carte** [`www/appart-3d-card.js`](homeassistant/www/appart-3d-card.js) : affiche la maquette dans une iframe
  (même origine) et fait le lien par `postMessage` (`appart:batch`, `appart:night`, `appart:infos` (météo, présence) → maquette ;
  `appart:ready`, `appart:action` (dont `kind: "tout_eteindre"`) → carte). Liens dans `LIENS` (et rappel des entités dans `ENTITIES` de la maquette) :

  | Maquette | Entité | |
  |---|---|---|
  | Plafonniers 1 / 2 (séjour) | `light.ampoule_energizer_1` / `_2` | pilotable |
  | Lampe (séjour) | `light.lampe_salon` | pilotable |
  | LED surf (chambre) | `light.chambre_bandeau_chambre` | pilotable |
  | Barre LED établi / barre de l'écran (bureau) | `light.lumiere_etabli` / `light.bureau_barre` | pilotable |
  | Lave-linge (tambour qui tourne) | `sensor.salle_de_bain_lave_linge_etat_actuel` | lecture seule |
  | Imprimante 3D du bas (statut, %) | `sensor.bureau_neptune_4pro_current_print_state` / `_progress` | lecture seule |

  Fenêtres, clim et imprimante du haut : pas de capteur, **simulés** dans la maquette (« non lié »). Portes : fonction
  désactivée pour l'instant (`PORTES = false` dans la maquette), dessinées dans leur position habituelle.

### Lampe du salon (prise LSC, Tuya Local à travers La Bourgogne)

Prise **LSC Smart Connect** d'Action (réf. 3202088, 16 A, mesure de puissance), puce Tuya BK7231N gardée
**d'origine** (pas de flash : tuya-cloudcutter n'a pas de profil 3202088 et prend toute la carte Wi-Fi du
laptop). Sur **La Bourgogne** en `192.168.20.50`, pilotée **en local** par Tuya Local, **sans Internet**.

```
HA 192.168.1.112 ──TCP 6668──► Pi 192.168.1.10 ──DNAT──► prise 192.168.20.50:6668
prise ──► maison : bloqué (règle de La Bourgogne) ; prise ──► Internet : bloqué (règle propre à la prise)
```

- **Pi** : [`services/bourgogne/prise-lsc.sh`](services/bourgogne/prise-lsc.sh) (réservation, redirection
  réservée à HA, Internet coupé).
- **Ajout dans HA** : Tuya Local → « cloud » (code utilisateur Smart Life + QR code) → appareil « LSC Power
  Plug FR incl. Power meter » → **hôte `192.168.1.10`** (le Pi, pas `.20.50`), protocole auto. La clé locale
  est pré-remplie par HA : la laisser telle quelle (Hugo valide lui-même). Réappairer : lever le temps de
  l'opération la règle `Prise-LSC-sans-Internet` du Pi (`uci set firewall.prise_lsc_sans_internet.enabled=0`).
- **Entités** : la prise est vue comme une **lumière** (aide « Changer le type d'un interrupteur ») :
  `light.lampe_salon` (« Lampe du salon », alias « lampe salon », « lampe » ; pièce Salon, Assist) ;
  `sensor.salon_prise_lampe_salon_puissance` / `_tension` / `_courant` ; compteur
  `sensor.lampe_salon_energie` (kWh, intégrale de la puissance, [`packages/salon.yaml`](homeassistant/packages/salon.yaml)),
  dans le tableau **Énergie**. Onglet **Salon** : section « Lampe du salon ».
- **Voix** : « (Jarvis,) allume le salon » / « allume la lumière du salon » allume le plafonnier **et** la lampe
  (`automation.salon_allumer_vocal`, packages/salon.yaml) ; « éteins le salon » éteint les deux (phrase apprise
  par le Prof, `appris_eteindre_lumiere_salon`, complétée avec la lampe).
- **2e prise, « Lumière établi »** (Bureau) : même montage en `192.168.20.51`, joignable par HA via
  **`192.168.1.11`** (2e adresse du Pi côté maison, interface `lan_prises` : Tuya Local ne parle que sur le
  port 6668, il faut donc une adresse du Pi par prise). `light.lumiere_etabli` (alias « établi », « lumière de
  l'établi »), puissance `sensor.bureau_lumiere_etabli_*`, compteur `sensor.lumiere_etabli_energie`
  ([`packages/bureau.yaml`](homeassistant/packages/bureau.yaml)), tableau Énergie ; bouton « Établi » de
  l'onglet Maison et section « Établi » de **Maison → Bureau**.

## Domotique et appareils

### Z-Wave (Aeotec Z-Stick Gen5)

Clé sur un port **USB 2** (`/dev/serial/by-id/usb-0658_0200-if00`) → `zwave-js-ui` → intégration Z-Wave de HA
(`ws://127.0.0.1:3000`). Appareil : **Fibaro Wall Plug** (nœud 3), qui alimente l'imprimante 3D.

- Interface (inclusion, paramètres) : `https://serveurhome.tail935d3b.ts.net:8449`, compte `admin`.
- Clés S0/S2 : `data/zwave-js-ui/settings.json` (hors Git, sauvegardé). Sauvegarde NVM de la clé dans
  `data/zwave-js-ui/sauvegarde-nvm/` : à refaire après chaque ajout d'appareil (*Controller → Backup NVM*).
- Micrologiciel de la clé (1.0) **volontairement non mis à jour** (outil Windows seulement, risque de brique).
- Ajouter un appareil : HA → Z-Wave → *Ajouter un appareil*, puis le geste d'inclusion (prise : 3 appuis).

### Imprimante 3D (Elegoo Neptune 4 Pro, Klipper)

Carte MKS Pi embarquée (Klipper, Moonraker `:7125`, Fluidd `:80`), Wi-Fi par antenne USB, IP `.23`.

- Wi-Fi confié à NetworkManager par [`services/imprimante/wifi-networkmanager.sh`](services/imprimante/wifi-networkmanager.sh),
  économie d'énergie Wi-Fi coupée (`802-11-wireless.powersave 2`).
- `ssh imprimante` depuis le serveur (clé `/root/.ssh/id_ed25519_imprimante`). Moonraker n'accepte que le
  serveur et le laptop Vador-2 (`192.168.1.40`, OrcaSlicer).
- Intégration communautaire [Moonraker](https://github.com/marcolivierarsenault/moonraker-home-assistant)
  1.14.0 (non versionnée) : hôte `192.168.1.23`, port `7125`, appareil `mkspi`.

```bash
cd /opt/stacks/homelab && T=$(mktemp -d)
curl -fsSL https://github.com/marcolivierarsenault/moonraker-home-assistant/archive/refs/tags/1.14.0.tar.gz | tar xz -C $T
cp -r $T/moonraker-home-assistant-1.14.0/custom_components/moonraker homeassistant/custom_components/
rm -rf $T && docker compose restart homeassistant
```

- **Page Bureau → Imprimante 3D** ([`packages/imprimante.yaml`](homeassistant/packages/imprimante.yaml),
  [`services/imprimante/make_dashboard.py`](services/imprimante/make_dashboard.py)) : prise (allumer /
  éteindre, consommation), caméra, état, températures, pause / reprise / annulation, **lancement d'un G-code**
  (`script.imprimante_lancer_impression`, refusé si l'imprimante est occupée).
- Notifications iPhone en fin, annulation, échec ou pause (avec image de la caméra). Secours si le Wi-Fi
  décroche : alerte « injoignable » et fin détectée par la prise (< 30 W pendant 3 min).
- Entités de la prise renommées par [`services/imprimante/prise_registre.py`](services/imprimante/prise_registre.py)
  (HA arrêté).

### Frigo LG (LG ThinQ)

Réfrigérateur-congélateur **LG GBBSJ10DEP**, en Wi-Fi sur **La Bourgogne** (`192.168.20.10`, voir Plan
d'adressage), relié au cloud LG. Intégration officielle **LG ThinQ** de HA (cloud) avec un **jeton d'accès
personnel** créé par Hugo sur `connect-pat.lgthinq.com` (toutes les autorisations ; jamais dans Git). Le même
compte LG remonte aussi le **lave-linge** (pièce Salle de bain, `*.salle_de_bain_lave_linge_*` : état, temps
restant, fin différée, cycles, erreurs), lui aussi sur La Bourgogne (`192.168.20.11`). Onglet **Salle de bain**
(état, fin prévue, démarrage / arrêt, fin différée ; le départ depuis HA n'est possible qu'après avoir activé
« Remote Start » sur la machine : porte fermée, programme choisi, appui long 3 s — sécurité LG) et notification iPhone en fin de lavage ou en erreur
([`packages/salle_de_bain.yaml`](homeassistant/packages/salle_de_bain.yaml)).

- Entités `*.cuisine_refrigerateur_*` (pièce Cuisine) : porte, **consignes** frigo / congélateur (`number`,
  réglables ; l'API ne donne pas la température mesurée), Super Cool (`refroidissement_express`), Super Freeze
  (`mode_express`), mode éco, énergie (jour, hier, mois), notifications (`event`).
- Pages : tuiles porte + consignes dans l'onglet Maison, détail dans l'onglet **Cuisine**.
- **Alerte porte** ([`packages/cuisine.yaml`](homeassistant/packages/cuisine.yaml)) : notification iPhone si la porte
  reste ouverte 2 min, rappel « urgent » à 12 min, notification retirée quand elle se ferme.
- Réappairer : appli LG ThinQ, iPhone **sur La Bourgogne**, QR code à côté de l'écran du frigo, bouton
  « Wi-Fi » 3 s sur le frigo.

### Barre lumineuse du bureau (Yeelight + Arduino)

Barre Yeelight pilotée par sa **télécommande** (Remote Ctrl V0.3, BLE), dont l'encodeur rotatif est simulé
par un **Arduino Uno** branché en USB sur le serveur ([`firmware/yeelight_remote`](firmware/yeelight_remote),
câblage et principe : README d'origine dans `~/Data_transfer/yeelight_remote` sur le laptop) :
commandes série `p` (clic on/off), `+N`/`-N` (luminosité), `t+N`/`t-N` (température, bouton enfoncé),
`w` (essai de réveil). Essais à la main : [`essai.py`](firmware/yeelight_remote/essai.py) (service arrêté ;
commande dans le fichier ; taper des nombres : `+5`, pas `+N`).

- **Firmware** (laptop ou serveur, Docker, rien à installer) : `firmware/yeelight_remote/arduino.sh compile |
  upload | monitor` (image `arduino-cli-avr:1.6.0-1.8.8` : arduino-cli 1.6.0 + cœur AVR 1.8.8).
- **Service** [`services/barre-bureau`](services/barre-bureau/barre_bureau.py) (conteneur `barre-bureau`, profil
  `bureau`) : MQTT avec découverte → `light.bureau_barre` (pièce Bureau) : **on/off** (fiable) et luminosité sur
  17 niveaux (sans garantie) ; **pas de température** (abandonnée le 15/12/2026, la barre reste en blanc froid).
  La barre ne renvoie rien : **état supposé** (`data/barre-bureau/etat.json`, propriétaire `1000:999`), recalé en
  butée quand on vise 0 ou 16 ou avec le bouton « Recaler ».
- **Veille de la télécommande** : elle s'endort et le premier appui ne fait que la réveiller. Après plus de
  « Mise en veille de la télécommande » secondes (10 par défaut) sans commande, le service clique **deux fois**
  (réveil, 1 s, vrai clic) ; sinon une seule fois. Ne plus se servir de la télécommande à la main (l'état
  supposé serait faux ; sinon « Corriger l'état on/off »).
- **Assist** : « allume / éteins la barre du bureau » (alias : barre, barre lumineuse, barrette) ; preset « ok au
  boulot » (section Jarvis).
- **Page Maison → Bureau** : barre (on/off, curseur de luminosité), « Corriger l'état », délai de veille.
- **Branchement** (15/12/2026) : Uno sur le serveur, `BARRE_PORT=/dev/serial/by-id/usb-Arduino_Srl_Arduino_Uno_…`
  dans `.env` (**pas `ttyACM0`** : c'est la clé Z-Wave ; sans `BARRE_PORT`, le conteneur refuse de démarrer), puis
  `docker compose --profile bureau up -d --build barre-bureau`. Bouton **« Barre bureau »** dans Maison → Résumé
  (appui = on/off, appui long = luminosité). Test sans toucher à la barre : « Commande brute » `h`
  → l'aide de l'Uno revient dans le champ.
- **Réglages** (entités « configuration » de l'appareil « Barre du bureau ») : mise en veille (s), crans par
  niveau, marge de recalage, durée de phase (ms), sens inversé, demi-séquence, « Corriger l'état on/off »,
  « Commande brute » (ex. `+1`, `p`, `h`).

### Webcam USB (go2rtc)

Sony CEVCECM (YUYV brut), encodée en H.264 par le GPU Intel (VAAPI), flux seulement quand on regarde
([`go2rtc/go2rtc.yaml`](go2rtc/go2rtc.yaml)). Dans HA : **Caméra générique**, image
`http://127.0.0.1:1984/api/frame.jpeg?src=webcam`, flux `rtsp://127.0.0.1:8554/webcam` (TCP) →
`camera.bureau_cam_imprimante`.
Exposition : **automatique** (`auto_exposure=3`, réglage d'origine) gardée après test le 14/12/2026 : en manuel
(`exposure_time_absolute` 100 / 50 / 25) l'image est bien plus sombre, et `backlight_compensation=0` ne change
presque rien ; la rampe LED sous l'étagère reste surexposée dans tous les cas. Une image noire = pièce éteinte.

### Assistant vocal « Jarvis » (Assist + Wyoming)

Assist de HA comprend déjà des **phrases françaises toutes faites**, sans IA et en local (« allume le plafonnier
du salon », « quelles lumières sont allumées ? », « ajoute du pain à la liste de courses ») : il les compare à des
modèles de phrases remplis avec les noms des entités **exposées à Assist** (lumières, capteurs de température,
listes… par défaut ; Paramètres → Assistants vocaux → Exposer). Les briques **Wyoming** (conteneurs du compose,
modèles téléchargés au premier démarrage dans `data/wyoming/`, hors sauvegarde) ajoutent la voix :

| Brique | Conteneur | Réglage | Dans HA |
|---|---|---|---|
| Voix → texte | `wyoming-whisper` (port 10300) | `--language fr` : la v3.12 choisit Fluid Speech Pro (Parakeet), ~780 Mo de RAM | `stt.faster_whisper` |
| Texte → voix | `wyoming-piper` (10200) | voix `fr_FR-siwis-medium` | `tts.piper` |
| Mot d'activation | `wyoming-openwakeword` (10400) | modèles fournis, dont **`hey_jarvis`** ; les siens dans `data/wyoming/openwakeword/` | `wake_word.openwakeword` |

Exposés en plus (15/12/2026), avec des noms pour la voix : `switch.imprimante_prise` (« prise de
l'imprimante », « imprimante » : **Jarvis peut couper une impression**) et `lock.bloqueur_de_pub` (« bloqueur de
pubs », « bloqueur » ; verrouillé = pubs bloquées). Toute personne près d'un micro de Jarvis peut les piloter.

**Phrases maison → Routines** ([`packages/assistant_vocal.yaml`](homeassistant/packages/assistant_vocal.yaml),
déclencheurs `conversation`) : eau (« je viens de boire 500 ml / 50 cl / 1 litre et demi / un verre d'eau / une
bouteille d'eau » → Hydratation, en litres), cases (« j'ai pris ma créatine », « j'ai fait mon renfo du cou »,
« pas d'alcool aujourd'hui »), séances (« je sors du crossfit », « RPM », « entraînement de rugby / Hyrox »,
« j'ai joué un match », « pas de sport » → Sport, noms = séances prédéfinies). **Qui** : le compte HA connecté
(`trigger.user_input.context.user_id`, appli ou page Jarvis) ; sans compte (micro du bureau) → Hugo. Jarvis
répond avec le total du jour ; un compte sans tableau du mois (Flo) reçoit l'erreur, rien n'est saisi.
Les nombres peuvent être en chiffres ou **en lettres** (« deux cent cinquante », macro `nombre_fr` de
[`custom_templates/nombres.jinja`](homeassistant/custom_templates/nombres.jinja)). Une saisie de trop se corrige dans la page Routines (le service refuse les quantités négatives).
**Blanc froid / neutre / chaud** (automatisation `jarvis_blanc`) : HA ne connaît pas la température de blanc en
français (« mets le salon en lumière froide » finissait en « pas compris »). Phrases : « mets les lumières du salon
en lumière froide », « lumière chaude dans la chambre », « passe la lumière en blanc neutre » → 6500 / 4000 / 2700 K ;
pièce dite = toutes ses lumières réglables en blanc, sinon les lumières allumées ; pièce inconnue → liste « pas compris ».
**Preset « au boulot »** (automatisation `jarvis_boulot`) : « ok au boulot », « on se met au travail », « mode
boulot » → allume la prise de l'imprimante si elle est coupée, la barre de l'écran, la barre LED de l'établi
(prise connectée, `light.lumiere_etabli`), et lance
`script.jarvis_boulot_leds_imprimante`, qui attend (5 min au plus) que Klipper réponde pour allumer les deux LED
(`caselight` buse, `caselight1` logo). Jarvis répond tout de suite, sans attendre l'imprimante.
Chaque phrase maison laisse une ligne **« 🤖 Jarvis »** dans **Activité** (qui, phrase dite, résultat ou erreur),
et les 20 dernières exécutions sont dans les traces des automatisations `jarvis_*`. Les commandes de base
(« allume le salon ») n'y laissent que le changement d'état de l'appareil.

**Phrases pas comprises** : l'intégration maison
[`custom_components/journal_jarvis`](homeassistant/custom_components/journal_jarvis/__init__.py) écoute les lignes
de débogage d'Assist (« No intent was matched », « … but had unmatched ») et émet l'événement `jarvis_incompris` ;
l'automatisation `jarvis_incompris` les ajoute (sans doublon, avec la date) à la liste **« 🤖 Jarvis : pas
compris »** (`todo.jarvis_pas_compris`, affichée sur la page Jarvis) et dans Activité. Une phrase complètement
inconnue est notée telle quelle ; une action comprise sur un appareil inconnu donne « Appareil ou pièce inconnu :
area=garage (HassTurnOn) ». Cocher une ligne une fois traitée : les cochées sont effacées le dimanche
([`listes.yaml`](homeassistant/packages/listes.yaml)). Si une mise à jour de HA change ces lignes de débogage,
la liste reste vide : relancer « fais-moi un café » dans Assist pour vérifier.

Mesuré le 15/12/2026 : Piper dit « Allume la lumière du salon » en 0,5 s, whisper le retranscrit en 0,3 s.

**Pipeline « Jarvis »** (pipeline **par défaut** ; celui d'origine, « Home Assistant », était en anglais) :
français, whisper → agent Home Assistant avec « traiter d'abord en local » → Piper, mot d'activation Hey Jarvis.
Stocké dans `.storage/assist_pipeline.pipelines` ; à refaire dans l'interface (Paramètres → Assistants vocaux)
après une réinstallation : ajouter 3 fois l'intégration **Wyoming Protocol** (`127.0.0.1`, ports 10300, 10200,
10400), puis créer le pipeline.

**Satellite du bureau `jarvis-bureau`** (micro + haut-parleur branchés sur le serveur) : conteneur
[Linux Voice Assistant](https://github.com/OHF-Voice/linux-voice-assistant) (successeur de wyoming-satellite,
archivé), profil `voix`, vu par HA comme un appareil **ESPHome** ; il détecte « Hey Jarvis » lui-même. Il passe
par **PipeWire** sur l'hôte (paquets `pipewire pipewire-pulse wireplumber pipewire-alsa alsa-utils
pulseaudio-utils`, sans recommandés), lancé par l'utilisateur système **`voix`** (uid 1000, groupe `audio`, session
permanente `loginctl enable-linger voix`). Mise en route :

```bash
R="runuser -u voix -- env XDG_RUNTIME_DIR=/run/user/1000"
$R pactl list short sources ; $R pactl list short sinks          # repérer le micro et le haut-parleur USB
$R pactl set-default-source <micro> ; $R pactl set-default-sink <haut-parleur>
cd /opt/stacks/homelab && docker compose --profile voix up -d jarvis-bureau
```

Puis HA → Ajouter une intégration → **ESPHome** → hôte `127.0.0.1`, port `6053` (API locale seulement, mDNS
coupé), et choisir le pipeline Jarvis sur l'appareil. Réglages (volume et gain du micro, sensibilité du mot
d'activation, sourdine) : page de l'appareil dans HA. **En service depuis le 16/12/2026** avec un **micro jack**
branché sur la prise casque-micro du PC (carte `HDA Intel PCH`, ALC3234 ; source PipeWire
`alsa_input.pci-0000_00_1f.3.analog-stereo`, port `analog-input-headphone-mic`, source par défaut de `voix`).
Gain : **`Headphone Mic Boost` à 1** (`amixer -c 1 sset "Headphone Mic Boost" 1`) et **volume de la source à 50 %**
(`$R pactl set-source-volume <micro> 50%`) ; d'origine (+30 dB de boost, capture à 100 %) le signal est saturé en
permanence (voir error.md). Appareil HA « jarvis-bureau » (ESPHome `127.0.0.1:6053`), assistant **Jarvis**, mot
d'activation « Hey Jarvis ». Le micro de la webcam Sony reste disponible comme autre source.

Essayer : page **🤖 Jarvis** de la barre latérale, ou icône **Assist** (bulle en haut à droite d'une page) → taper ou parler. Reste à faire : un
**micro dans le bureau** (boîtier HA Voice PE, ESP32-S3 + INMP441, ou `wyoming-satellite` sur le PC), des phrases
maison (« je suis bien rentré »…).

### Jarvis avec Claude (service `jarvis`, API Anthropic)

En service depuis le 16/12/2026 : Haiku, Opus (outils dépôt + maison) et apprenti testés ; l'apprenti a appris
4 phrases du salon dès sa première passe (~15 centimes). Voix Haiku : en attente de l'intégration Anthropic dans HA.

**Réponse à l'oral** : bouton 🔇/🔊 en haut de la conversation (retenu par appareil) ; une question dictée au 🎤
est toujours suivie d'une réponse lue. Voix Piper de HA (`tts_get_url`, la même que Jarvis), repli sur la voix du
navigateur ; Markdown et code retirés, réponse longue coupée vers 600 caractères. 🔊 sous chaque réponse pour la relire.

**Une seule conversation ; Jarvis chef d'orchestre** (16/12/2026, orchestration le 01/01/2027 ; compte rendu du
15/12 : pas de modèle local, le serveur n'a pas de GPU). Chaque réponse porte un badge 🏠 / ⚡ / 💬 / 🧠 :

| Agent | Quand | Quoi | Coût (essais du 01/01) |
|---|---|---|---|
| 🏠 Maison | phrase connue (essayée en premier, sauf avec « Edith » ou « Friday ») | Assist local : intentions de HA, phrases maison et apprises (`/api/conversation/process`) | gratuit |
| ⚡ Jarvis | **tout ce que la maison n'a pas compris** (ou mot « Jarvis ») | **Claude Haiku 5.5** (effort bas), **chef d'orchestre** : répond lui-même aux demandes simples (maison, question courte, routines), sinon passe la main avec `confier_a_edith` / `confier_a_friday` | ~0,1 centime |
| 💬 Edith | choisie par Jarvis, mot **« Edith »**, ou **pièce jointe 📎** | **Claude Sonnet 5.5** (effort bas) : discussion, rédaction, explication, recherche et **lecture de pages** (`web_fetch`), **images et PDF**, **exécution de code** (calculs, graphiques), maison en **lecture seule**, routines | ~2 centimes |
| 🧠 Friday | choisi par Jarvis, ou mot **« Friday »** (administrateurs) | **Claude Opus 5.5** (effort élevé) : code, atelier, diagnostics et actions sur le serveur, tâches longues | quelques centimes à quelques dizaines |

**Passation** : Jarvis appelle l'outil de passation sans écrire ; sa boucle s'arrête proprement (le code clôt son
tour) et l'agent choisi reçoit la même question, la conversation et la note de Jarvis (« explication », « état des
conteneurs… »). Jarvis n'obtient aucun outil des autres agents : il ne fait que choisir. Friday choisi pour un
non-admin → Edith. Dans la page : ligne « ⚡ Jarvis → 💬 Edith : raison » avec un bouton **« ↪ plutôt Friday »** (ou
« plutôt Edith ») qui repose la question à l'autre agent ; schéma à trois nuages (Opus, Haiku, Sonnet), Friday à
gauche, Edith à droite ; dépenses d'Edith à part dans Jarvis → IA (usage `edith`).
**Interlocuteur gardé** (réglage 🔗, activé par défaut, retenu par appareil) : après une réponse d'Edith ou de Friday,
la suite va au même agent sans repasser par Jarvis (la maison est toujours essayée d'abord) ; pastille « → 💬 Edith ✕ »
au-dessus de la saisie, ✕ la lâche ; « Jarvis » revient au chef d'orchestre, « Edith » / « Friday » changent d'agent.
Si l'agent qui répond ne touche pas à la maison, la phrase est cochée dans la liste « pas compris » (rien à apprendre
pour le prof) ; s'il agit sur la maison, elle y reste et le prof l'apprendra en local.
**📎 Pièces jointes** (01/01/2027) : bouton 📎 à gauche du 🎤 (ou coller une capture d'écran), **images et PDF**,
5 par message. Les photos sont réduites dans la page (JPEG, 1568 px de côté au plus ; HEIC de l'iPhone compris) ;
PDF 20 Mo au plus. Le service les envoie à Anthropic par la **Files API** (`client.files.upload`) et ne garde dans la
conversation que leur identifiant (`file_…`) et une vignette ; le message contient des blocs `image` / `document` qui
pointent vers ces fichiers. Un message avec pièce jointe va **directement à Edith** (ni la maison ni Jarvis), ou à
Friday s'il est appelé par son nom ou déjà l'interlocuteur ; les autres agents voient seulement « (📎 nom) ».
Les fichiers restent chez Anthropic jusqu'à la **suppression de la conversation** (🗑 : effacés au mieux, avec ceux
produits par le code). À savoir : ce qu'on joint part chez Anthropic, comme le texte des messages.
**Exécution de code d'Edith** : outil `code_execution_20260521` (bac à sable Anthropic sans Internet : Python, pandas,
matplotlib…) pour les calculs exacts, tableaux et graphiques ; le même bac à sable est repris d'un message à l'autre
(`conteneur` dans la conversation, 30 jours). Edith passe donc aux versions de base du web (`web_search_20250305`,
`web_fetch_20250910`) : les versions 20260209 ont leur propre bac à sable, qui ferait doublon. Les fichiers créés
(PNG, tableur…) sont téléchargés dans `data/jarvis/fichiers/<conversation>/` et affichés sous la réponse (images dans
la page, autres fichiers à télécharger ; `GET /api/conversations/<id>/fichiers/<file_id>`, session HA vérifiée).
Essai du 01/01 : « de quelle couleur est cette image ? » + graphique de y = x² → 0,7 à 2,5 centimes.
**🐙 GitHub (MCP, lecture seule)** (01/01/2027) : connecteur MCP de l'API Claude (`mcp_servers` + `mcp_toolset`,
bêta `mcp-client-2025-11-20`) vers le serveur MCP hébergé par GitHub, adresse **`https://api.githubcopilot.com/mcp/readonly`**
(outils de lecture seulement : dépôts, fichiers, commits, issues, pull requests, utilisateur). Pour **Edith et Friday,
compte admin seulement** (Hugo) ; Jarvis, Prof et Flo ne l'ont pas. Jeton d'accès *fine-grained* de Hugo, droits en
lecture (Contents, Issues, Pull requests, Metadata), dans `.env` : `JARVIS_GITHUB_TOKEN` (saisi masqué côté serveur,
jamais dans Git) ; sans jeton, rien n'est branché. Les outils GitHub pèsent lourd (essai « 3 derniers commits » :
5,8 centimes au lieu de ~2) : Edith ne les reçoit que si le message parle de GitHub (`MOT_GITHUB` : github, dépôt,
repo, commit, issue, PR, branche) ou si la conversation s'en est déjà servie (`github` dans la conversation : son
historique contient des appels MCP) ; Friday les a toujours. Dans la page : « 🐙 GitHub : list commits … ».
**🧠 Cerveau de Jarvis** (01/01/2027, onglet Jarvis → Cerveau, **admins** : `visible` = comptes admin de HA, écrit
par `make_navigation.py` ; carte [`jarvis-cerveau-card.js`](homeassistant/www/jarvis-cerveau-card.js)). Le « deuxième
cerveau » de Hugo, cinq onglets :
- **🔗 Liens** : liens envoyés à Jarvis (posts X, articles, vidéos) ou idées seules. Le **serveur lit lui-même** le
  lien : post X par l'**oEmbed public de X** (`publish.twitter.com/oembed`, sans compte ni clé : texte du post seul, pas
  le fil ni les images), autre page en HTML (2 Mo, 15 s ; **adresses publiques seulement** : réseau local, Tailscale,
  localhost et redirections vers eux refusés). Puis **Haiku** (outil forcé `ranger`) en tire un titre, l'idée et
  pourquoi elle peut servir, 1 à 4 mots-clés et « ia » oui/non (~0,1 centime, usage `cerveau` dans les dépenses).
  États nouveau / ⭐ gardé / ✓ fait, recherche, ↻ relire un lien en erreur, 🤖 = nouvelle conversation avec Edith sur
  l'idée (même passage que les Listes : `sessionStorage` « jarvis-demande »), 🗑. Doublons refusés.
- **🤖 To-do Jarvis** : la liste HA `todo.to_do_jarvis` (chantiers du homelab repris de TODO.md le 28/12), même tableau que Perso → Listes (`listes-board-card`), avec le bouton **« Ouvrir avec Jarvis »** dans la carte ouverte → nouvelle conversation sur la page Jarvis, tâche écrite dans la saisie, pas envoyée. Seul endroit où elle s'affiche.
- **🧠 IA** : ce qui touche l'IA, et « Demander à Edith une synthèse de mes idées IA ».
- **🧰 Outils** : outils de chaque agent (maison, Jarvis, Edith, Friday), ☁️ = chez Anthropic, 🐙 = MCP (GitHub).
- **📊 Jetons** : la carte des dépenses (`jarvis-ia-card`, comme Jarvis → IA).
Données : `data/jarvis/cerveau.json`. API (session HA, admins) : `GET /api/cerveau`, `POST /api/cerveau/liens`
(`{url, note}` ou `{note}`), `POST|DELETE /api/cerveau/liens/<id>` (état, note), `POST …/<id>/relire`. Les agents ont
`cerveau_ajouter` et `cerveau_lire` (compte admin) : « Jarvis, garde ce lien : https://x.com/… », « Edith, qu'est-ce
que j'avais gardé sur les agents ? ».
**Raccourci iPhone « Envoyer à Jarvis »** (menu Partager de X, Safari…) : app Raccourcis → nouveau raccourci, « Afficher
dans la feuille de partage » (types : URL, texte), action **Obtenir le contenu de l'URL** :
`https://serveurhome.tail935d3b.ts.net:8451/api/cerveau/liens`, méthode POST, en-tête `Authorization` =
`Bearer <jeton HA longue durée>` (profil HA → Sécurité → Jetons d'accès longue durée, créé et collé par Hugo, jamais
dans Git), corps JSON `url` = Entrée du raccourci ; puis « Afficher une notification » « 🧠 Rangé ». Tailscale doit
être actif sur l'iPhone.
**Conversation à la voix** : question dictée au 🎤 → réponse lue → le micro se rouvre tout seul ; rien dit = fin.
La conversation ouverte est retenue (par appareil) : en revenant sur la page Jarvis, on la retrouve.

**Routines par Jarvis** : outils `routines_lire` / `routines_noter` (Jarvis et Friday), appelés avec la **session HA
de la personne qui parle** sur l'API publique de Routines (`JARVIS_ROUTINES_URL`, `:8098`) : eau (ajout au total du
jour), créatine / alcool (fait, pas fait), séances (CrossFit, renfo…), **aujourd'hui ou jusqu'à 7 jours en arrière**
(« Jarvis, hier j'ai aussi pris ma créatine »). La date du jour est ajoutée à chaque message envoyé au modèle.
`routines_activite` ajoute ou retire une **activité** (séance possible) d'une routine de séances du mois en cours
(« Jarvis, crée une activité Muscu » → dans Sport) ; créer une nouvelle routine (colonne) se fait dans la page.

**Rapports du prof et travaux en cours** : chaque phrase traitée par le prof est un rapport (`data/jarvis/apprenti.json`,
`vu: false` tant qu'il n'est pas lu), listé dans **Jarvis → Prof** (carte `jarvis-prof-card` : état du prof, phrases en attente, rapports non lus
puis lus, phrases apprises dépliables, « Lancer le prof », « Tout marquer lu ») et compté dans la bulle du Prof.
Suivi **en direct** d'un passage : barre de progression, phrase en cours et son étape (lit → étudie avec Opus →
vérifie → enseigne à Jarvis → terminé, détail « Opus réfléchit (tour 2) »), liste du passage, journal horodaté,
passages précédents ; au repos, l'heure du prochain passage (`GET /api/prof` : `file`, `journal`, `passages`).
Une phrase en attente pas pertinente se **retire** avant le passage du prof (✕ à côté d'elle, `POST /api/prof/retirer`) :
elle est supprimée de la liste « pas compris » et ne sera pas apprise. Jarvis (Haiku) et Friday (Opus) ont l'outil `travaux` :
rapports non lus d'abord, phrases en attente, cours en cours, branches de l'atelier de Friday pas encore fusionnées.
« Jarvis, quoi de neuf ? » / « Jarvis, quels sont les travaux en cours ? » ; les rapports lus par Jarvis deviennent
lus (compte admin seulement).

**Jarvis → IA** (carte `jarvis-ia-card`, même fichier JS) : dépense du jour (appels, jetons), du mois (jauge du
plafond), projection de fin de mois, mois dernier, barres des 30 derniers jours par usage (Jarvis · Haiku, Friday ·
Opus, Prof · Opus), répartition du mois, détail du jour. Données : `GET /api/depenses` (`jours` : dépense, jetons et
appels par jour et par usage, comptés depuis le 16/12/2026).
Quand Haiku répond à une question qui n'agit pas sur la maison, il coche la phrase dans la liste (l'apprenti
n'a rien à faire) ; s'il a agi sur la maison, elle y reste pour devenir une phrase maison locale. Le mot-clé
peut être n'importe où (« Ok Jarvis, … », « …, Friday ») ; graphies dictées tolérées (Fraïday, Fraïdé…). Chaque
modèle relit ses propres tours en entier et ceux des autres en texte (`[Maison]`, `[Jarvis]`, `[Friday]`) :
Friday sait ce que Jarvis vient de répondre. Les anciennes conversations (un modèle par conversation) sont
converties à l'ouverture. Les micros (Assist, pipeline « Jarvis ») restent 100 % locaux.

**Service** [`services/jarvis`](services/jarvis/jarvis.py) (API HTTP + flux SSE, session HA vérifiée comme
Routines) et carte [`jarvis-chat-card.js`](homeassistant/www/jarvis-chat-card.js) : conversations gardées
(`data/jarvis/conversations/`), réponse au fil de l'eau, outils affichés en gris, réflexion résumée repliée,
🎤 dictée par la **chaîne vocale de HA** (micro → Whisper du serveur, pipeline « Jarvis », comme l'Assist de HA :
marche dans l'appli iPhone ; audio PCM 16 kHz envoyé sur le WebSocket de HA, `assist_pipeline/run` étape `stt` ; fin
au silence, 30 s au plus, 2e appui = stop), sinon dictée du navigateur ; dépense du mois.

**Outils de Friday (Opus)** : recherche web ; lecture des états de HA (modèle Jinja2) et actions sur la maison (domaines
`light`, `switch`, `scene`, `script`, `cover`, `climate`, `media_player`, `input_*`, `todo`… jamais HA lui-même) ;
le dépôt dans l'**atelier** : `/opt/stacks/jarvis-atelier`, un clone Git du dépôt du serveur, **une branche
`jarvis/<id>` par conversation**. Opus y lit, cherche, écrit et fait ses commits ; `.env`, `secrets.yaml`,
`data/`, `.git` lui sont refusés.

**Mise en service automatique** (outil `mettre_en_service`, sans validation de Hugo) : seulement si ses commits ne
touchent que `homeassistant/packages/<fichier>.yaml` (ajout ou modification), les **cartes existantes**
`homeassistant/www/<nom>-card.js` (modification seulement ; élargi le 28/12), `README.md` et `error.md`. Friday recale
sa branche sur le dépôt et dépose une demande (`data/jarvis/deploiement/demande.json`) ; sur l'**hôte**, l'unité
`homelab-friday.path` lance [`services/jarvis/mise_en_service.py`](services/jarvis/mise_en_service.py) (root), qui
ne fait pas confiance au conteneur et **revérifie** : dépôt propre et à jour (`git pull --ff-only`), périmètre,
aucun secret ni les coordonnées de la maison dans les lignes ajoutées ; puis applique (cherry-pick, auteur
« Jarvis »), valide la config (API `check_config`), recharge le YAML (`homeassistant.reload_all`) ; si une carte a
changé : syntaxe vérifiée (`node --check`, paquet Debian `nodejs`), `.storage` sauvegardé
(`/root/sauvegardes-ha/storage-friday-<date>`), pages régénérées HA arrêté, HA relancé et attendu, carte servie
vérifiée ; un échec à n'importe quelle étape → **retour à l'état d'avant** (dépôt, et pages restaurées) —, **pousse sur GitHub** (clé de déploiement du serveur `/root/.ssh/id_ed25519_github_homelab`,
écriture sur ce seul dépôt ; `git remote` : lecture en HTTPS, envoi en SSH), notifie l'iPhone (« 🧠 Friday a mis
en service un changement ») et laisse une ligne « 🧠 Friday » dans Activité. Résultat dans `resultat.json`.
Conséquence : **toujours `git pull` sur le laptop avant de travailler** (Friday peut avoir poussé).

Limite : aucun test ne vérifie qu'une carte *marche* (seulement sa syntaxe et qu'elle est servie).

**Hors de ce périmètre : validation par Hugo depuis l'iPhone** (30/12/2026). Code d'un service, générateur de pages,
nouvelle carte, unités systemd… : le serveur applique les commits sur une **copie à part** du dépôt (`git worktree`),
vérifie la syntaxe (Python `py_compile`, JavaScript `node --check`) et l'absence de secret, met la demande **en
attente** (`data/jarvis/deploiement/attente/<id>.json`, réf. `refs/friday/attente/<id>`, 7 jours) et envoie une
**notification à boutons** : « ✅ Mettre en service » (Face ID) / « Refuser ». Les mêmes boutons sont dans l'**onglet
Jarvis** (encadré « 🧠 Friday attend ta validation », admins ; `GET /api/friday/attente`, avec le dernier résultat de
`data/jarvis/deploiement/journal.json`) : la carte envoie l'événement HA `friday_reponse` (`fire_event`, réservé aux
administrateurs), qui suit le même chemin. Le bouton → automatisation
[`packages/friday.yaml`](homeassistant/packages/friday.yaml) → fichier vide `homeassistant/.friday/ok_<id>` (ou
`non_<id>`, hors Git) → `homelab-friday.path` (dossier non vide) → le script revérifie, applique, et selon les
fichiers : conteneur reconstruit (`docker compose up -d --build`), unités systemd installées, script de l'hôte
relancé une fois (`homelab-<nom>.service`), pages régénérées, HA redémarré ou YAML rechargé ; échec → retour à
l'état d'avant ; puis push et notification du résultat.
**Le serveur pour Friday : diagnostics et actions** (30/12/2026). Friday n'a ni SSH ni Docker : ses outils
`serveur_diagnostic` et `serveur_action` déposent une demande dans `data/jarvis/serveur/demandes/` ; l'unité
`homelab-friday-serveur.path` lance [`services/jarvis/serveur.py`](services/jarvis/serveur.py) (root), qui ne connaît
qu'un **catalogue fixe** et vérifie les paramètres (conteneur parmi ceux de `docker compose`, unités `homelab-…`) :
- **diagnostics, en lecture seule et tout de suite** : `conteneurs`, `journal_conteneur`, `journal_service`,
  `etat_service`, `timers`, `config_adguard`, `espace`, `memoire`, `reseau`, `pare_feu`, `depot`, `sauvegardes` ;
  sortie **nettoyée** (toute valeur du `.env`, jetons, clés, mots de passe → `***`), 15 000 caractères au plus ;
- **actions, après l'appui de Hugo** (même attente, mêmes boutons que les mises en service : notification et onglet
  Jarvis) : `redemarrer_conteneur`, `reconstruire_conteneur`, `redemarrer_unite`, `lancer_unite`, `redemarrer_ha`,
  `reglage_adguard` (`querylog.size_memory`, `querylog.interval`, `statistics.interval` : config sauvegardée,
  AdGuard relancé et testé avec `dig`, sinon retour à l'ancienne config). Résultat vérifié (conteneur qui tourne,
  unité pas en échec), notification et Activité.
`serveur.py` est en zone manuelle : Friday ne peut pas élargir son propre catalogue.

**Zones manuelles** (jamais par ce circuit) : `securite/`, `docker-compose.yml`, `.gitignore`, `services/jarvis/`
(le code de Friday et de ses garde-fous), `packages/friday.yaml`, et dans la config HA les lignes `shell_command`,
`command_line`, `python_script`, `FRIDAY_…` ou l'événement des notifications (sinon une automatisation pourrait
lancer des commandes ou valider à la place de Hugo). Pour celles-là, relire et récupérer son travail depuis le
laptop :

```bash
git fetch root@192.168.1.112:/opt/stacks/jarvis-atelier jarvis/<id> && git diff HEAD...FETCH_HEAD
git merge FETCH_HEAD     # si c'est bon, puis le circuit habituel (push, pull sur le serveur, déploiement)
```

**Prof** (« apprenti » dans le code ; toutes les 15 min, ou « Lancer maintenant » en bas de la page Jarvis) : prend les phrases de
la liste « 🤖 Jarvis : pas compris » (5 au plus par passage), demande à Opus une automatisation à déclencheur
`conversation` (entités vérifiées dans HA), la **contrôle** (déclencheur `conversation` seulement, actions de la
liste blanche, id `appris_…`), l'écrit dans `homeassistant/packages/appris/jarvis_appris.yaml` (**hors Git**),
valide la config de HA (sinon il annule), recharge les automatisations, coche la phrase dans la liste, écrit un rapport (Jarvis → Prof),
une ligne « 🎓 Prof de Jarvis » dans Activité et notifie l'iPhone de Hugo. Une phrase hors domotique (« quelle
heure à Tokyo ») est marquée « pas pour moi » et cochée dans la liste avec la raison ; une erreur technique ou
une phrase apprise qui revient dans la liste est réessayée (3 fois au plus). Oublier une phrase : supprimer son entrée dans le fichier, puis
Outils de développement → YAML → recharger les automatisations.

**Garde-fous** : plafond de dépense mensuel (`JARVIS_PLAFOND_USD`, 20 $ par défaut ; compté avec les prix de
l'API, cache et recherches web compris, `data/jarvis/depenses.json`), 30 appels d'outils au plus par message,
cache de prompt (consignes + CLAUDE.md), repli automatique de l'API si un filtre de sécurité refuse
(`fallbacks: "default"`). Mise en route (Hugo tape les secrets) :

```bash
cd /opt/stacks/homelab
read -rsp "Clé API Anthropic : " K && echo "ANTHROPIC_API_KEY=$K" >> .env && unset K; echo
read -rsp "Jeton HA longue durée (profil → Sécurité) : " T && echo "JARVIS_HA_TOKEN=$T" >> .env && unset T; echo
mkdir -p data/jarvis /opt/stacks/jarvis-atelier homeassistant/packages/appris
chown 1000:1000 data/jarvis /opt/stacks/jarvis-atelier homeassistant/packages/appris
docker compose up -d --build jarvis
tailscale serve --bg --https=8451 http://127.0.0.1:8100
```

Mise en service automatique de Friday (une fois) : clé de déploiement GitHub du serveur, puis l'unité systemd.

```bash
ssh-keygen -q -t ed25519 -N "" -f /root/.ssh/id_ed25519_github_homelab -C serveurhome-friday-homelab
printf "\nHost github.com\n  IdentityFile /root/.ssh/id_ed25519_github_homelab\n  IdentitiesOnly yes\n" >> /root/.ssh/config
git remote set-url --push origin git@github.com:Dark-OBELIX/Personnal-AI-HomeLAB.git
cat /root/.ssh/id_ed25519_github_homelab.pub   # → GitHub : dépôt → Settings → Deploy keys → Allow write access
install -d -o 1000 -g 1000 data/jarvis/deploiement
mkdir -p homeassistant/.friday            # réponses aux notifications (créées par HA)
install -d -o 1000 -g 1000 data/jarvis/serveur data/jarvis/serveur/demandes   # diagnostics et actions de Friday
cp services/jarvis/homelab-friday{,-serveur}.{path,service} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-friday.path homelab-friday-serveur.path
```

### Siri et HomeKit

Pont HomeKit ([`packages/routines_siri.yaml`](homeassistant/packages/routines_siri.yaml), port 21064,
`advertise_ip` 192.168.1.112), appairé dans l'app Maison ; seul le bandeau est exposé. Scripts mis de côté
(non exposés) : `script.eau_25cl`, `script.eau_50cl`, `script.creatine_prise` (saisie dans Routines via
`rest_command`, secret `ROUTINES_SECRET_INTERNE` dans `.env` et `routines_auth` dans `secrets.yaml`). Pour en
exposer un : `homekit → filter → include_entities`, puis redémarrer HA.

## Services maison

Tous suivent le même schéma : service Python dans `services/<nom>/`, carte `homeassistant/www/<nom>-card.js`,
API appelée en HTTP local ou en HTTPS Tailscale. Les API qui touchent à des données personnelles vérifient la
**session HA** de chaque requête (WebSocket `auth/current_user`) et limitent le CORS aux adresses de HA.

### Info Wi-Fi

Lit la Bbox toutes les 60 s (lecture seule) → MQTT : `sensor.wifi_appareils` (+ `_wifi`, `_filaires`),
`sensor.wifi_liste` (attribut `appareils`, exclu de l'historique), `binary_sensor.wifi_bbox`. Onglet Bureau →
Info Wi-Fi. Mot de passe de la Bbox dans `.env`, saisi sans l'afficher :

```bash
ssh -t root@192.168.1.112 'read -rsp "Mot de passe Bbox : " P; echo; sed -i "/^BBOX_PASSWORD=/d" /opt/stacks/homelab/.env; echo "BBOX_PASSWORD='"'"'$P'"'"'" >> /opt/stacks/homelab/.env; unset P; cd /opt/stacks/homelab && docker compose up -d wifi-info'
```

Après un mot de passe refusé, le service attend 15 min (la Bbox bloque après plusieurs échecs).

### Météo

Page centrée sur l'appareil (📍 Ici, HTTPS) ou la maison (🏠). Pluie dans l'heure par 5 min (Météo-France),
conditions et 12 h par 15 min (Open-Meteo AROME), heure par heure, 10 jours, vigilance, radar de pluie −2 h →
+2 h (passé : RainViewer ; avenir : **projection du radar** calculée par la page, RainViewer n'ayant plus de
prévision gratuite). API publique ouverte en local (`:8097`), positions non conservées. Piste : AROME-PI.

### Radar (avions)

Avions autour de l'appareil (📍 Ici) ou de la maison, toutes les 10 s, affichage radar ou carte (fond Esri),
rayon 5–100 km, trajectoires, route habituelle du vol (adsbdb), **modèle de l'avion** (champ `desc` d'adsb.fi
mis en forme : « Airbus A320neo » dans la fiche, « A320neo » sous l'indicatif sur la carte ; à défaut le code OACI).
Source **adsb.fi** (appels espacés de 1,5 s).
Entités : `sensor.radar_avions`, `sensor.radar_liste`, `binary_sensor.radar_api`. Position de la maison
copiée de HA dans `.env` (hors Git) :

```bash
python3 - <<'PY'
import json, re
c = json.load(open("homeassistant/.storage/core.config"))["data"]
t = re.sub(r"^RADAR_(LATITUDE|LONGITUDE)=.*\n?", "", open(".env").read(), flags=re.M)
open(".env", "w").write(t.rstrip("\n") + "\nRADAR_LATITUDE=%s\nRADAR_LONGITUDE=%s\n" % (c["latitude"], c["longitude"]))
PY
docker compose up -d --build radar
```

### Routines

Un tableau par mois et par utilisateur (une ligne par jour, une colonne par routine), types **case** (✓/✗),
**quantité** (unité, objectif) et **séances** (presets). Vue lecture, fenêtre de saisie du jour, mode
Modifier, reprise des routines du mois précédent. Base `data/routines/routines.db` (tables `mois`, `routine`,
`entree`), liée à l'identifiant HA de l'utilisateur.
Preset à réglages **Tapis** (dans Sport) : le toucher ouvre un petit formulaire durée (min), vitesse (km/h) et
inclinaison (%), et la séance est notée « Tapis · 30 min · 10 km/h · 2 % » ; **Marche** : distance (km, facultative)
et durée → « Marche · 3,5 km · 45 min » ou « Marche · 45 min » (liste `PARAMS` de
[`routines-card.js`](homeassistant/www/routines-card.js) ; Jarvis note le même format).

### Pépito 🍪

Enregistreur du micro (navigateur, `MediaRecorder`) → MP3 mono 128 kb/s nommé par l'heure de début
(`2026-12-05_17h45m12.mp3`), dans `data/pepito/<id utilisateur HA>/`. Chacun ne voit que ses fichiers.
**HTTPS obligatoire** (micro) : utiliser l'adresse Tailscale. Envoi en morceaux d'une seconde, écran gardé
allumé, « Réessayer » si l'envoi échoue.

### Yuca 🥕 (stack `/opt/stacks/yuca`)

Scanner (code-barres ou code tapé → score sur 100, Nutri-Score, additifs ; Open Food Facts en secours),
Ajouter (code-barres, tableau nutritionnel lu par OCR, vérification), Ma base. Base
`/opt/stacks/yuca/data/products.db`. Ancien bot Discord retiré le 7/12/2026.

```bash
git clone https://github.com/Dark-OBELIX/YUCA.git /opt/stacks/yuca && cd /opt/stacks/yuca
cp .env.example .env && chmod 600 .env   # YUCA_CORS_ORIGINS=https://serveurhome.tail935d3b.ts.net,http://192.168.1.112:8123
mkdir -p data && chown 1000:1000 data && docker compose up -d --build --remove-orphans
```

## Agenda et vie quotidienne

### Google Agenda

Intégration **Google Calendar** avec le client OAuth du projet Google Cloud `home-assistant-516907`
(application Externe **en production**, sinon l'accès expire tous les 7 jours ; règles :
[`CONFIDENTIALITE.md`](CONFIDENTIALITE.md)). [`packages/agenda.yaml`](homeassistant/packages/agenda.yaml) :
rappel 30 min avant (Perso, Sport, Pro), résumé à 7 h avec la météo, capteurs `sensor.aujourd_hui` et
`sensor.a_venir`. Carte Calendrier [`agenda-card.js`](homeassistant/www/agenda-card.js) (agendas affichés
mémorisés par utilisateur : `frontend/set_user_data`, clé `homelab_agenda`).
**Ajouter un événement** (Perso → Calendrier, bouton rond **« + »** au bout de la ligne Aujourd'hui / Mois / Liste / Agendas) : titre, agenda, début / fin ou journée
entière, lieu et note facultatifs → action `calendar.create_event`, directement dans Google Agenda. Seuls les
agendas qui acceptent l'ajout sont proposés (Perso, Sport, Pro, Anniversaires ; les agendas partagés de la famille
sont en lecture seule) ; le dernier agenda choisi est retenu. La fin suit le début (même durée, 1 h par défaut).

### Trajets (TomTom)

[`packages/trajets.yaml`](homeassistant/packages/trajets.yaml) : toutes les 5 min, prochain RDV des 6 h avec un
lieu → adresse (Search API) → trajet en voiture avec trafic (Routing API) depuis l'iPhone →
`sensor.prochain_depart` (départ = RDV − trajet − **10 min** de marge : se garer + avance) ; notification 10 min avant le départ (bouton Itinéraire). Santé :
`binary_sensor.trajets_tomtom`. Clé gratuite (2 500 requêtes/jour) dans `secrets.yaml` :

```bash
read -rsp "Clé TomTom : " K; echo; sed -i "s|key=A_REMPLIR|key=$K|" /opt/stacks/homelab/homeassistant/secrets.yaml; unset K; cd /opt/stacks/homelab && docker compose restart homeassistant
```

### Séances Onebreak (IMAP)

[`packages/onebreak.yaml`](homeassistant/packages/onebreak.yaml) : intégration IMAP (Gmail, mot de passe
d'application, recherche `UNSEEN FROM "no-reply@resamania.com" SUBJECT "RESERVATION"`) → séance ajoutée à
l'agenda Sport, notification, mail lu et supprimé. Santé : `binary_sensor.mails_onebreak_imap`.

### Tickets resto (Edenred)

[`packages/tickets_resto.yaml`](homeassistant/packages/tickets_resto.yaml) : solde **calculé par HA** (pas
d'API Edenred). Apple Pay → automatisation Raccourcis *Transaction* → `script.tickets_resto_depense`
(`montant`, `commercant`) ; carte physique : saisie sur la page ; recharge mensuelle réglable ; correction du
solde possible. Notification après chaque dépense (solde, reste du plafond de 25 €/jour).
Montant illisible envoyé par le raccourci → notification « Dépense non enregistrée » (valeur reçue). Dépense
oubliée : `script.tickets_resto_rattrapage` (montant, libellé, date) l'ajoute à l'historique, puis corriger le solde.

## Sécurité

| Mesure | Détail |
|---|---|
| Pare-feu nftables | [`securite/pare-feu.nft`](securite/pare-feu.nft) (`homelab-pare-feu.service`, table à part) : réseau local, Tailscale, conteneurs ; **bloque Internet**, IPv6 public compris, et les ports publiés par Docker |
| SSH | [`securite/sshd-homelab.conf`](securite/sshd-homelab.conf) : **clé uniquement**, 3 essais ; Tailscale SSH activé (`tailscale set --ssh`) |
| Mises à jour | `unattended-upgrades` (sécurité Debian), redémarrage après la sauvegarde |
| Accès distant | Tailscale uniquement, aucun port ouvert sur la Bbox, pas de Funnel |
| Conteneurs | utilisateur non root (UID 1000 : un futur compte de l'hôte prendra un UID ≥ 1001), mémoire limitée, journaux plafonnés et **DNS fixé** ([`securite/daemon.json`](securite/daemon.json)) |
| Secrets | `.env` et `homeassistant/secrets.yaml` en 600, hors Git |
| Disques | `smartmontools` |

```bash
cp securite/pare-feu.nft /etc/homelab/ && cp securite/homelab-pare-feu.service /etc/systemd/system/
cp securite/sshd-homelab.conf /etc/ssh/sshd_config.d/10-homelab.conf && sshd -t && systemctl reload ssh
cp securite/daemon.json /etc/docker/ && dockerd --validate --config-file=/etc/docker/daemon.json
systemctl daemon-reload && systemctl enable --now homelab-pare-feu
apt install -y unattended-upgrades smartmontools rsync sqlite3
nft list table inet homelab_pare_feu      # règles et compteurs
```

### Sentinelle 🛡️

[`services/sentinelle/sentinelle.py`](services/sentinelle/sentinelle.py) (hôte, chaque minute) écrit
`homeassistant/sentinelle.json`, lu par [`packages/sentinelle.yaml`](homeassistant/packages/sentinelle.yaml).
Onglet Bureau → Sécurité, carte [`sentinelle-card.js`](homeassistant/www/sentinelle-card.js).

- **Ports pièges** (21, 23, 445, 3389…) : rien n'écoute ; une tentative = **alerte** (balayage du réseau).
- **Internet → serveur** (bloqué, en info), **SSH refusé**, **connexion HA refusée** (alerte à partir de 3).
- **Bruit ignoré** : DHCP, mDNS, LLMNR, SSDP ; tout paquet vers une adresse de groupe (multicast, broadcast) ;
  depuis un appareil de la **maison** en IPv6 public : WS-Discovery (3702) et le port 18555 (annonces locales).
- **Registre des appareils par MAC** (d'après Info Wi-Fi) : IP, 🔒 IP fixe / 🔓 dynamique, statut ✅ connu /
  ❔ à confirmer / 🚫 suspect ; nouvel appareil → notification « C'est OK » / « Je ne connais pas ».
  `script.sentinelle_appareil` (mac, action : valider, suspect, oublier).
- **DNS** (journal des requêtes d'AdGuard, lu dans le volume `homelab_adguard_work`, sans mot de passe) :
  domaine **malveillant** demandé (Navigation sécurisée d'AdGuard, ou liste dont le nom ou l'adresse contient
  *threat*, *malware*, *phishing*, `/tif.` comme HaGeZi Threat Intelligence) → **alerte**, même bloqué ;
  **noms inexistants** en masse (≥ 40 et ≥ 25 % des requêtes de l'appareil) ou **tunnel DNS** (≥ 30
  sous-domaines longs sous un même domaine) → attention. Même alerte pas répétée avant 6 h. AdGuard écrit
  son journal par paquets (`querylog.size_memory`) : l'événement porte l'heure de la requête ; « journal lu
  jusqu'à … » dans la ligne Sentinelle de la carte Services. Ne voit que les appareils qui utilisent AdGuard
  (Tailscale, La Bourgogne sous l'adresse du Pi) tant qu'AdGuard n'est pas le DNS de toute la maison.
- Tester : `echo > /dev/tcp/192.168.1.112/23` depuis un PC → alerte dans la minute ; DNS :
  `dig @192.168.1.112 <domaine de test de la liste>` puis attendre l'écriture du journal.

```bash
cp services/sentinelle/homelab-sentinelle.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-sentinelle.timer
```

### Points de vigilance

1. Home Assistant : activer le TOTP pour le compte administrateur.
2. En HTTP local (`:8123`, `:8097`–`:8099`, MQTT), mots de passe et sessions passent en clair sur le Wi-Fi :
   préférer l'adresse Tailscale.
3. Bbox : changer le mot de passe d'administration, vérifier pare-feu IPv6 actif, UPnP coupé, ni DMZ ni
   redirection de port. Pas de Wi-Fi invité : les invités sont sur le même réseau.
4. Moonraker croit l'en-tête `X-Real-IP` : la restriction bloque l'accès ordinaire, pas une attaque ciblée.
5. Dockge monte le socket Docker : son mot de passe vaut l'accès root.
6. Clé SSH du PC protégée par phrase de passe, sans seconde clé : secours = clavier + écran.
7. Garder les deux clés de chiffrement de la sauvegarde hors du serveur ; tester une restauration de temps
   en temps.

## Plan d'adressage du réseau

Box : Bbox `192.168.1.254`. Plage **dynamique** (DHCP) réduite à **.100 – .200** ; les IP **fixes** sont des
réservations par adresse MAC dans la Bbox (Réseau → DHCP), rangées par usage :

| Plage | Usage | Réservations |
|---|---|---|
| .2 – .19 | Infrastructure | `.10` Pi 3B `pi-bourgogne` (routeur de La Bourgogne), `.11` 2e adresse du Pi (prise de l'établi) ; le serveur reste en `.112` pour ne pas reflasher le bandeau LED |
| .20 – .39 | Domotique | `.20` bandeau LED chambre, `.21` ampoule 1, `.22` ampoule 2, `.23` imprimante, `.24` Salon |
| .40 – .59 | Hugo | `.40` Vador-2 (laptop), `.41` Skywalker (iPhone) |
| .60 – .79 | Flo | `.60` PC pro, `.61` MacBook, `.62` iPad, `.63` téléphone A36, `.72` iPhone (`IPHONE-de-Floriane`) |
| .100 – .200 | Dynamique | invités, appareils inconnus |
| `.112` | Serveur | exception, dans la plage dynamique mais réservé |

- Une réservation suit l'adresse MAC : sur iPhone, iPad et Mac, régler « Adresse Wi-Fi privée » sur **Fixe**
  (ou désactivée) pour ce réseau, sinon l'appareil reprend une IP dynamique.
- Un appareil prend sa nouvelle IP au renouvellement du bail (24 h max) ou en se reconnectant.
- IP écrites en dur à changer si on déplace l'appareil : **serveur** (firmware du bandeau LED pour MQTT,
  `advertise_ip` dans `routines_siri.yaml`, SSH) ; **imprimante** (`imprimante.yaml`, `sauvegarde.sh`, relais
  Tailscale 8443, intégration Moonraker, `~/.ssh/config` du serveur) ; **ampoules** (hôte Tuya Local) ;
  **laptop** (`trusted_clients` de Moonraker sur l'imprimante).
- Réservations désactivées laissées dans la Bbox : anciennes adresses privées (« CHEPA-* », PRO_Floriane_1).
- **Wi-Fi de la Bbox** : 2,4 GHz en **Wi-Fi 4 (11bgn)** depuis le 14/12/2026 (était en « anciennes versions » 11bg,
  plafonné à 54 Mbit/s), canal 1, 20 MHz (ne pas passer en 40 MHz : chevaucherait le canal 11 de La Bourgogne) ;
  5 GHz en Wi-Fi 5. Par l'API : `PUT /api/v1/wireless/24` avec `radio=11bgn` (nom piégeux, repris de l'interface).
- **Serveur en Wi-Fi** : clé USB Realtek RTL8188EUS (pilote `rtl8xxxu`), 2,4 GHz seulement ; elle reste en débits
  « anciens » (54 Mbit/s annoncés, ~10 Mbit/s mesurés) même en 11bgn : c'est le maillon faible (câble ou clé
  5 GHz à pilote MediaTek pour mieux).

### Réseau Wi-Fi « La Bourgogne » (objets connectés, Raspberry Pi)

Réseau séparé pour l'électroménager et les objets connectés : un **Raspberry Pi 3B sous OpenWrt 25.12**
(`pi-bourgogne`), branché **en câble sur la Bbox** (`192.168.1.10`), diffuse son propre Wi-Fi.

```
Bbox 192.168.1.254 ──(câble)── Pi 192.168.1.10 ── Wi-Fi « La Bourgogne » 192.168.20.0/24 (Pi = .20.1)
```

| Quoi | Réglage |
|---|---|
| Wi-Fi | « La Bourgogne », WPA2 (`psk2+ccmp`), 2,4 GHz, canal 11 (la Bbox est sur le 1), 20 MHz |
| Adresses | DHCP `.100 – .200` (bail 12 h) ; réservations sous `.100` (OpenWrt → Réseau → DHCP) |
| DNS | le Pi relaie vers AdGuard `192.168.1.112`, Bbox en secours (blocage pubs et traqueurs) |
| Pare-feu | La Bourgogne → Internet **autorisé** (frigos et autres objets « cloud ») ; → `192.168.1.0/24` **bloqué** (règle placée avant l'autorisation) ; → Pi : DHCP et DNS seulement |
| Accès au Pi | `ssh root@192.168.1.10` **par clé** (mots de passe refusés) ; interface web `http://192.168.1.10` (mot de passe root), joignable seulement depuis la maison |

Côté Bbox, le Pi est un client normal (aucun serveur DHCP sur le réseau de la maison : `dhcp.lan.ignore=1`) ;
le trafic de La Bourgogne sort masqué derrière `192.168.1.10`. La Bbox (donc Info Wi-Fi et Sentinelle) ne voit
pas ces appareils : le serveur les relève lui-même toutes les 2 min
([`services/bourgogne/releve.py`](services/bourgogne/releve.py), `homelab-bourgogne.timer` →
`homeassistant/bourgogne.json` → [`packages/bourgogne.yaml`](homeassistant/packages/bourgogne.yaml) :
`sensor.la_bourgogne`, `binary_sensor.la_bourgogne_pi`), tableau dans **Bureau → Info Wi-Fi**.

**Accès du serveur au Pi** : clé `/root/.ssh/id_ed25519_pi_bourgogne` (hôte `pi-bourgogne` dans `~/.ssh/config`),
**commande forcée** sur le Pi ([`acces-serveur.sh`](services/bourgogne/acces-serveur.sh)) : seulement
`appareils` (baux + Wi-Fi) et `sauvegarde` (`sysupgrade -b`, copiée chaque nuit dans
`conf/pi-bourgogne/` de la sauvegarde du serveur ; contient la clé Wi-Fi).

**Remonter le Pi** (scripts dans [`services/bourgogne/`](services/bourgogne/)) :

1. Image `openwrt-25.12.x-bcm27xx-bcm2710-rpi-3-ext4-factory.img.gz` (downloads.openwrt.org), somme SHA-256
   vérifiée ; carte microSD dans le laptop.
2. `sudo bash services/bourgogne/preparer-sd.sh <image> /dev/sdX` : écrit OpenWrt et ajoute la config du
   1er démarrage (client DHCP de la Bbox, pas de serveur DHCP, SSH par clé, nom, fuseau, pays FR). Évite le
   piège de l'IP par défaut d'OpenWrt `192.168.1.1`, dans le même réseau que la Bbox.
3. Pi branché en câble sur la Bbox ; réservation `.10` dans la Bbox (MAC `b8:27:eb:07:34:90`).
4. `ssh root@192.168.1.10 passwd` (Hugo tape le mot de passe).
5. `scp -O services/bourgogne/{configurer-reseau.sh,cle-wifi.sh} root@192.168.1.10:/root/` puis
   `ssh root@192.168.1.10 sh /root/configurer-reseau.sh`.
6. `ssh -t root@192.168.1.10 /root/cle-wifi.sh` : clé Wi-Fi tapée par Hugo (jamais dans Git).
7. Agrandir la partition (carte entière) : `apk add parted losetup resize2fs`, `parted -s /dev/mmcblk0 resizepart 2 100%`,
   **puis corriger `root=PARTUUID=` dans `/boot/cmdline.txt`** (parted change l'identifiant du disque, voir
   error.md), redémarrer, `losetup /dev/loop1 /dev/mmcblk0p2 && resize2fs -f /dev/loop1`, redémarrer.
8. Accès du serveur : copier `acces-serveur.sh` dans `/root/`, ajouter la clé du serveur dans
   `/etc/dropbear/authorized_keys` précédée de `command="/root/acces-serveur.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty` ;
   sur le serveur : `cp services/bourgogne/homelab-bourgogne.{service,timer} /etc/systemd/system/ && systemctl enable --now homelab-bourgogne.timer`.
   Restaurer une config : `sysupgrade -r <archive>` sur le Pi.

Appareils connectés (réservations du Pi, `uci show dhcp | grep host`) :

| IP | Appareil | Notes |
|---|---|---|
| `192.168.20.10` | Frigo LG GBBSJ10DEP (`frigo-lg`, MAC `90:7a:be:8f:f2:d2`) | LG ThinQ, cloud (AWS Irlande) ; appairé avec l'appli ThinQ, iPhone sur La Bourgogne |
| `192.168.20.11` | Lave-linge LG (`lave-linge-lg`, MAC `0c:0f:d8:08:28:bc`) | LG ThinQ, cloud ; même procédure d'appairage |
| `192.168.20.50` | Prise LSC « Lampe du salon » (`prise-lsc`, MAC `2c:b4:71:1b:bf:ef`) | Tuya Local, HA la joint par `192.168.1.10:6668` (Pi) ; **sans Internet** |
| `192.168.20.51` | Prise LSC « Lumière établi » (`prise-etabli`, MAC `2c:b4:71:1b:7b:a6`) | Tuya Local, HA la joint par `192.168.1.11:6668` (2e adresse du Pi) ; **sans Internet** |

Rangement : `.10 – .49` électroménager, `.50 – .99` objets divers, `.100 – .200` dynamique.
 Les ampoules du salon restent sur le réseau principal (décision du 14/12/2026).

## Blocage des publicités (AdGuard Home)

DNS sur `192.168.1.112` et `100.115.184.5`, administration `127.0.0.1:3003` (HTTPS `:8450`, compte `Hugo`).
Amont en DNS chiffré : Quad9 et Cloudflare en parallèle, cache optimiste, DNSSEC ; listes AdGuard DNS filter
+ HaGeZi Multi PRO ; Navigation sécurisée (sites de malware et d'hameçonnage, depuis le 29/12/2026 : envoie
un début d'empreinte des noms aux serveurs d'AdGuard, pas les noms) ; `ratelimit: 0` ; `mabbox.bytel.fr` et `.lan` résolus par la Bbox. Configuration
`adguardhome/conf/AdGuardHome.yaml` (hors Git, sauvegardée).

- **Utilisé par les appareils Tailscale** (console Tailscale → DNS → *Global nameservers* `100.115.184.5`,
  *Override DNS servers*), à la maison comme en 4G. Pas encore par toute la maison (option DHCP 6 de la Bbox,
  à faire avec un second AdGuard de secours). Serveur arrêté = plus de DNS sur les appareils Tailscale :
  couper Tailscale le temps qu'il revienne.
- **Dans HA** : intégration AdGuard Home (`127.0.0.1:3003`), interrupteur « Serveur DHCP » désactivé.
  Favori `lock.bloqueur_de_pub` (intégration maison [`custom_components/bloqueur_pub`](homeassistant/custom_components/bloqueur_pub/lock.py),
  vert « Actif » / orange « Suspendu ») : pause de 5 min ([`script.adguard_pause_5_min`](homeassistant/packages/adguard.yaml)),
  rétablie toute seule avec notification.
- Tester : `dig @192.168.1.112 doubleclick.net +short` → `0.0.0.0`. Site cassé : Journal des requêtes →
  *Débloquer*.

## Sauvegardes et restauration

`homelab-sauvegarde.timer` lance [`services/sauvegarde/sauvegarde.sh`](services/sauvegarde/sauvegarde.sh)
chaque nuit à 2 h vers `/mnt/hdd/sauvegardes/quotidien/AAAA-MM-JJ/` (30 jours, liens durs) :
`conf/` (stacks, `.env`, `.storage` de HA, Wi-Fi, SSH, identité Tailscale, pare-feu, volumes), `bases/` (SQLite
copiées à chaud et vérifiées), `donnees/pepito/`, `infos/`. Résultat dans `/mnt/hdd/sauvegardes/ETAT.txt`.

- **Redémarrage** après la sauvegarde le dimanche ou si une mise à jour l'exige ; jamais pendant une
  impression ni si la sauvegarde a échoué (`/etc/homelab/sauvegarde.conf` : `REDEMARRAGE`, `GARDER_JOURS`).
- **Copie hors site** : archive chiffrée (`rclone crypt`) sur Google Drive, 30 jours, portée `drive.file`.
  Clés dans `/root/rclone-cles-de-chiffrement.txt`, **à garder aussi dans un gestionnaire de mots de passe**.

```bash
cp services/sauvegarde/homelab-sauvegarde.{service,timer} /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now homelab-sauvegarde.timer
SANS_REDEMARRAGE=1 services/sauvegarde/sauvegarde.sh       # sauvegarde immédiate
cat /mnt/hdd/sauvegardes/ETAT.txt
# Mise en place de Google Drive (autorisation dans le navigateur du PC, par tunnel SSH) :
ssh -t -L 53682:127.0.0.1:53682 root@192.168.1.112 rclone config create gdrive drive scope drive.file
rclone config create homelab-chiffre crypt remote gdrive:homelab-sauvegardes \
  filename_encryption standard directory_name_encryption true password <mdp> password2 <sel>
```

### Remonter le serveur

Debian neuf (étapes 1 à 4 de l'installation), disque dur monté. Depuis Drive :
`rclone copyto homelab-chiffre:archives/AAAA-MM-JJ.tar.gz /root/r.tar.gz`, l'extraire dans
`/mnt/hdd/sauvegardes/quotidien/restauree` et y faire pointer `dernier`.

```bash
S=/mnt/hdd/sauvegardes/dernier
cp $S/conf/etc/network/interfaces /etc/network/ && cp -a $S/conf/etc/ssh/ssh_host_* /etc/ssh/
mkdir -p /root/.ssh && cp $S/conf/root/.ssh/authorized_keys /root/.ssh/
systemctl stop tailscaled && rsync -a $S/conf/var/lib/tailscale/ /var/lib/tailscale/ && systemctl start tailscaled
rsync -a $S/conf/opt/stacks/ /opt/stacks/
cp $S/bases/homelab_homeassistant_home-assistant_v2.db /opt/stacks/homelab/homeassistant/home-assistant_v2.db
cp $S/bases/homelab_data_routines_routines.db           /opt/stacks/homelab/data/routines/routines.db
cp $S/bases/homelab_dockge_data_dockge.db               /opt/stacks/homelab/dockge/data/dockge.db
cp $S/bases/yuca_data_products.db                       /opt/stacks/yuca/data/products.db
rsync -a $S/donnees/pepito/ /opt/stacks/homelab/data/pepito/
rsync -a $S/conf/etc/homelab/ /etc/homelab/ && cp $S/conf/etc/systemd/system/homelab-* /etc/systemd/system/
# section Sécurité (sshd, daemon.json, paquets), puis :
systemctl daemon-reload && systemctl enable --now homelab-pare-feu homelab-sauvegarde.timer homelab-etat.timer homelab-sentinelle.timer
cd /opt/stacks/homelab && docker compose up -d --build && (cd dockge && docker compose up -d)
cd /opt/stacks/yuca && docker compose up -d --build
cat $S/infos/tailscale-serve.txt          # refaire les « tailscale serve »
```

Intégrations communautaires à réinstaller si absentes : Tuya Local, Moonraker (commandes ci-dessus).

## Versions des images Docker

Toutes les images sont **épinglées** ; les images `*:local` partent de `python:3.13-slim` (correctifs récupérés à
chaque reconstruction).

| Service | Image |
|---|---|
| Home Assistant | `ghcr.io/home-assistant/home-assistant:2026.12.2` |
| Mosquitto | `eclipse-mosquitto:2.1.4-alpine` |
| Z-Wave JS UI | `zwavejs/zwave-js-ui:11.27.1` |
| go2rtc (webcam) | `alexxit/go2rtc:1.10.0-hardware` |
| Wyoming (assistant vocal) | `rhasspy/wyoming-whisper:3.12.0`, `rhasspy/wyoming-piper:2.5.6`, `rhasspy/wyoming-openwakeword:2.1.0` |
| Satellite du bureau | `ghcr.io/ohf-voice/linux-voice-assistant:2.2.1` (profil `voix`) |
| Dockge | `louislam/dockge:1.5.0` |
| AdGuard Home | `adguard/adguardhome:v1.0.1` |
| PostgreSQL | `postgres:17.12-alpine` (profil `a-venir`, pas déployé) |

Mettre à jour (environ une fois par mois, notes de version lues) : changer le numéro dans
`docker-compose.yml` et le tableau ci-dessus, commit, puis sur le serveur :

```bash
cd /opt/stacks/homelab && git pull && docker compose pull homeassistant && docker compose up -d --no-deps homeassistant
docker exec homeassistant python -m homeassistant --script check_config -c /config
```

En cas de problème : remettre l'ancien numéro et refaire la même commande. Paquets de l'hôte (Docker,
Tailscale) : `apt update && apt upgrade` (Docker redémarre tous les conteneurs).

## Feuille de route

1. ✅ Socle : Home Assistant, Tailscale, sauvegardes, sécurité
2. ✅ Domotique : bandeau LED, ampoules du salon, Z-Wave, imprimante 3D, AdGuard
3. ✅ Réseau domotique séparé « La Bourgogne » (Raspberry Pi sous OpenWrt) : voir Plan d'adressage
4. Énergie / Linky ; AdGuard pour toute la maison (avec un secours sur le Pi)

Abandonnés : dongle Thread / OTBR, Coach (PostgreSQL : le service
`postgres` du compose, profil `a-venir`, n'est pas déployé).
