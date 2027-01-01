# Erreurs rencontrées et corrections

Journal des pannes et pièges déjà résolus. **À lire avant de diagnostiquer** ; **à compléter** après chaque
nouvelle erreur (plus récente en haut de sa rubrique). Format : symptôme → cause → correction → prévention.

## Réseau, DNS, Bbox

### Le serveur change d'IP après un redémarrage (5/12/2026)
- **Symptôme** : HA injoignable en local, le bandeau LED ne trouve plus MQTT.
- **Cause** : pas de réservation DHCP, le serveur est revenu en `.111` après le redémarrage du dimanche.
- **Correction** : baux réservés dans la Bbox : serveur `.112` (`70:f1:1c:49:2a:66`), bandeau `.9`,
  imprimante `.197`, ampoules `.15` et `.85` (déplacés le 14/12/2026 : voir « Plan d'adressage » du README).
- **Prévention** : tout appareil appelé par son IP → réservation dans la Bbox.

### Les conteneurs ne résolvent plus aucun nom (5/12/2026)
- **Symptôme** : météo, radar, Yuca en erreur (DNS).
- **Cause** : au démarrage, Docker reprend le DNS de l'hôte, que Tailscale réécrit en `100.100.100.100`,
  injoignable depuis les conteneurs.
- **Correction** : DNS des conteneurs fixé dans `securite/daemon.json` (Bbox puis `1.1.1.1`) ; sur le serveur,
  `tailscale set --accept-dns=false`.

### Quad9 en DNS classique ne répond pas (6/12/2026)
- **Symptôme** : résolutions qui ratent par intermittence.
- **Cause** : `9.9.9.9` / `149.112.112.112` en port 53 bloqués sur la ligne Bouygues.
- **Correction** : Quad9 seulement en DNS chiffré (DoH) dans AdGuard ; retiré de `daemon.json`.

### Sites et apps qui ne chargent pas avec AdGuard (6/12/2026)
- **Symptôme** : X ne charge pas, `github.com` introuvable.
- **Cause** : limite de débit par défaut d'AdGuard (20 requêtes/s par sous-réseau), rafales ignorées en silence.
- **Correction** : `ratelimit: 0` (DNS joignable seulement du réseau local et de Tailscale) ; cache optimiste.

### `mabbox.bytel.fr` introuvable depuis un conteneur
- **Cause** : le nom ne se résout qu'en IPv6 à la maison, le réseau Docker est en IPv4 seul.
- **Correction** : `extra_hosts: mabbox.bytel.fr:192.168.1.254` dans le compose (certificat toujours vérifié) ;
  réécriture du même nom dans AdGuard.

### Échec DNS sur `github.com` au `git push` depuis le laptop (11/12/2026)
- Passager : relancer. Si ça persiste, vérifier AdGuard (Tailscale → DNS global `100.115.184.5`).

### Option Bbox « Appliquer les pauses à tous vos nouveaux appareils » (11/12/2026)
- **Piège** : activée par défaut ; avec la pause 24 h des ampoules, **tout nouvel appareil** aurait été privé
  d'Internet.
- **Correction** : option désactivée (Hugo veut qu'un nouvel appareil ait Internet).

### Clics au mauvais endroit dans l'interface de la Bbox (11/12/2026)
- **Symptôme** : des interrupteurs Salon et Serveurhome basculés par erreur dans le contrôle d'accès ; un
  changement d'ampoule 2 non enregistré (clics trop rapides).
- **Correction** : remis en état ; cliquer par `ref` (après `scroll_to`), jamais par coordonnées après un
  défilement, un changement à la fois, puis **recharger la page et relire** (`[role=switch]` `aria-checked`).

### Pi La Bourgogne ne démarre plus après l'agrandissement de la partition (14/12/2026)
- **Symptôme** : LED verte qui clignote, mais pas de réseau ni de Wi-Fi « La Bourgogne ».
- **Cause** : `parted resizepart` a réécrit la table MBR avec un **nouvel identifiant de disque** ; `cmdline.txt`
  cherchait encore `root=PARTUUID=fc439108-02` (nouveau : `f4894e3c-02`).
- **Correction** : carte dans le laptop, `root=PARTUUID=` corrigé dans `boot/cmdline.txt` (copie
  `cmdline.txt.avant-partuuid`), puis `resize2fs` par `losetup` ; carte entière (14 Go) utilisable.
- **Prévention** : après tout changement de partition, comparer `blkid` (PARTUUID) et `/boot/cmdline.txt` avant
  de redémarrer. `resize2fs` à chaud échoue sur ce noyau (« on-line resizing support ») : passer par `losetup`.

### OpenWrt : la saisie « masquée » affiche la clé Wi-Fi (14/12/2026)
- **Cause** : `stty` n'existe pas sur OpenWrt (BusyBox) ; `stty -echo` échoue et la clé s'affiche en clair.
- **Correction** : `read -rs` (géré par le shell de BusyBox) dans `services/bourgogne/cle-wifi.sh`.
- **Prévention** : tester un script de saisie de secret avec une valeur bidon avant de le donner à Hugo.

### Commande SSH coupée par une apostrophe (14/12/2026)
- **Symptôme** : la fin d'un script destiné au Pi s'est exécutée sur le laptop.
- **Cause** : `ssh hôte '…l'enregistre…'` : l'apostrophe du texte ferme la chaîne.
- **Prévention** : écrire le script dans un fichier puis `scp -O` (le Pi n'a pas de serveur SFTP), jamais de
  heredoc avec du texte français dans `ssh '…'`.

### Garde-fou de `preparer-sd.sh` déclenché à tort (14/12/2026)
- **Cause** : `lsblk -dno RM` renvoie `  1` (espaces) ; la comparaison avec `1` échoue.
- **Correction** : `| tr -d " "` ; rien n'avait été écrit sur la carte.

## Home Assistant

### Phrases de Jarvis non comprises à la voix (15/12/2026)
- **Symptôme** : « je viens de boire vingt-cinq centilitres » → « quantité incomprise » ; « j'ai bien pris ma
  créatine aujourd'hui » → « Désolé, je n'ai pas compris ».
- **Cause** : whisper écrit les nombres **en lettres** et transcrit « renfo cou » de travers (« rof au cou »,
  « renfaucou ») ; les phrases maison n'acceptaient que des chiffres et pas les mots en plus (« bien »,
  « aujourd'hui »).
- **Correction** : macro `nombre_fr` (`custom_templates/nombres.jinja`) ; `[bien]`, `[aujourd'hui]` et variantes
  de transcription dans `packages/assistant_vocal.yaml`.
- **Prévention** : écrire une phrase maison en pensant à la transcription réelle ; la ligne « 🤖 Jarvis »
  d'Activité montre ce que whisper a écrit.

### Exposer une entité à Assist : le fichier `exposed_entities` ne suffit pas (15/12/2026)
- **Symptôme** : après `should_expose: true` dans `.storage/homeassistant.exposed_entities`, Assist répond
  encore « Désolé, cet appareil n'est pas exposé » (`lock.bloqueur_de_pub`).
- **Cause** : pour une entité du registre, HA lit l'exposition dans `core.entity_registry`
  (`options.conversation.should_expose`), qui valait `false` ; le fichier `exposed_entities` ne sert qu'aux
  entités sans identifiant unique.
- **Correction** : `should_expose: true` dans `core.entity_registry`, HA arrêté (ou Paramètres → Assistants
  vocaux → Exposer, dans l'interface).
- **Prévention** : vérifier avec une question sans effet (« est-ce que le bloqueur de pub est verrouillé ? »).

### Assist ne comprend pas le français (15/12/2026)
- **Symptôme** : des phrases françaises tapées dans Assist ne sont pas reconnues.
- **Cause** : le pipeline créé à l'installation (« Home Assistant ») était en **anglais**, alors que HA est en français.
- **Correction** : pipeline « Jarvis » en français, mis par défaut (README « Assistant vocal »).
- **Prévention** : après une réinstallation, vérifier la langue du pipeline (Paramètres → Assistants vocaux).

### `wyoming-whisper` « unhealthy » au premier démarrage (15/12/2026)
- **Symptôme** : le conteneur reste `unhealthy` une dizaine de minutes, HA ne peut pas l'ajouter.
- **Cause** : il télécharge d'abord son modèle (~750 Mo, lent en Wi-Fi) et n'écoute qu'après.
- **Correction** : attendre `INFO:__main__:Ready` dans `docker logs wyoming-whisper`, puis ajouter l'intégration.
- **Prévention** : `du -sh data/wyoming/whisper` montre l'avancement ; ne pas effacer `data/wyoming/`.

### Relais HTTP Tailscale → erreur 400 (24/11/2026)
- **Cause** : les versions récentes ignorent le bloc `http:` de `configuration.yaml`, donc le proxy n'est pas
  « de confiance ».
- **Correction** : relais TCP : `tailscale serve --bg --tls-terminated-tcp=443 tcp://localhost:8123`.
  Conséquence : les connexions distantes apparaissent comme `127.0.0.1` / `::1` (Sentinelle le précise).

### Automatisations faites dans l'interface impossibles à enregistrer (5/12/2026)
- **Cause** : `automations.yaml`, `scripts.yaml`, `scenes.yaml` absents.
- **Correction** : créés vides et inclus par `configuration.yaml`.

### HACS supprimé au démarrage (HA 2026.12)
- **Cause** : HA 2026.12 intègre HACS (Marketplace) et bloque l'ancien (`BLOCKED_CUSTOM_INTEGRATIONS`).
- **Correction** : intégrations communautaires installées à la main (Moonraker, Tuya Local) ou par le
  Marketplace.

### Modifications de pages perdues
- **Cause** : les pages sont réécrites par `make_navigation.py` ; HA réécrit aussi `.storage` depuis sa
  mémoire s'il tourne pendant l'écriture.
- **Prévention** : modifier le script, pas l'interface ; toujours **HA arrêté** pendant `make_*.py`.

### Carte modifiée mais ancienne version affichée
- **Cause** : cache du navigateur et de l'app.
- **Correction** : incrémenter `CARD_VERSION` (ou `AUTRES_CARTES` pour `led-strip-card`) et relancer
  `make_navigation.py`.

### La Vue d'ensemble ne prend pas de cartes (11/12/2026)
- **Constat** : depuis HA 2026.2, la Vue d'ensemble et ses pages de pièces sont générées : seulement des
  favoris. Hugo voulait la carte couleur dans Vue d'ensemble → Salon.
- **Contournement** : onglets Salon et Chambre dans le tableau de bord Maison (et éventuellement Maison par
  défaut).

### Capteurs d'agenda en erreur avant le premier relevé (7/12/2026)
- **Correction** : modèles protégés (`default`, `is defined`), événements calculés après la lecture des
  agendas.

### Scène avec `brightness_pct` (11/12/2026)
- **Piège** : non accepté de façon fiable dans une scène ; utiliser `brightness: 0–255` (40 % = 102) et
  `color_temp_kelvin`.

### Tickets resto : paiement Apple Pay non soustrait (14/12/2026)
- **Symptôme** : le raccourci iPhone appelle bien `script.tickets_resto_depense` (vu dans `last_triggered`),
  mais le solde ne bouge pas et rien n'apparaît dans l'historique.
- **Cause** : le montant reçu n'était pas lisible (0 après nettoyage) ; la condition `m > 0` arrêtait le script
  **sans rien dire** et sans trace gardée. Valeur exacte envoyée par le raccourci : inconnue (pas de trace).
- **Correction** : lecture du **premier nombre** du texte reçu (espaces insécables, « EUR », parenthèses
  tolérés) ; si illisible : notification « Dépense non enregistrée » avec la valeur reçue + entrée
  `tickets_resto` dans le journal ; 20 traces gardées.
- **Si ça recommence** : la notification montre ce que le raccourci envoie → corriger la variable dans
  Raccourcis → Automatisation « Transaction » (champ `montant` = variable « Montant » de la transaction).

### Tickets resto : dépense Apple Pay comptée deux fois (8/12/2026)
- **Cause** : la dépense était aussi enregistrée comme correction du solde.
- **Correction** : corrections et dépenses séparées dans `packages/tickets_resto.yaml`.

### Trajets : heure de départ perdue entre deux étapes (7/12/2026)
- **Correction** : l'heure passe en texte entre les étapes de l'automatisation ; lieu nettoyé
  (« Code Postal : / Ville : ») avant la recherche TomTom.

### Notification Sentinelle de tout le journal après un redémarrage (9/12/2026)
- **Correction** : condition sur l'ancien état (`dernier_id` défini) ; registre protégé par
  `input_boolean.sentinelle_registre_initialise` (sinon un registre perdu accepterait tout).

## Appareils

### Ampoules : température de couleur inversée (14/12/2026)
- **Symptôme** : la scène « blanche » (6 500 K) donnait une lumière chaude et inversement ; Hugo avait fait
  inverser les deux scènes en attendant.
- **Cause** : Tuya Local avait choisi le profil `rgbwc_lightbulb`, dont la température est inversée
  (`invert: true` sur le DP 23) ; ces ampoules Energizer suivent l'échelle Tuya standard (0 = chaud).
- **Correction** : `type: rgbcw_lightbulb` (mêmes DP, sans inversion) dans les deux entrées Tuya Local
  (`core.config_entries`, HA arrêté) ; scènes remises aux vraies valeurs (chaude 2 700 K 40 %, blanche
  5 200 K 100 %, le rendu validé par Hugo).
- **À savoir** : en cas de réajout de l'ampoule, Tuya Local reproposera `rgbwc_lightbulb` : choisir
  `rgbcw_lightbulb`.

### Ampoules « hors ligne » dans HA alors qu'elles répondent au ping (14/12/2026)
- **Symptôme** : plus de contrôle depuis HA ; Tuya Local en « device offline », journal `901 Unable to Connect`
  puis `receive loop has terminated`. Les ampoules répondent au ping et le port 6668 est ouvert.
- **Cause** : après un redémarrage (interrupteur, changement d'IP), les ampoules refusent la demande d'état
  classique (`Err 900 : json obj data unvalid`) ; la clé est bonne (les commandes passent). Elles demandent la
  variante « device22 » (identifiant de 22 caractères), que Tuya Local n'active qu'en version **3.52**.
- **Correction** : `protocol_version: 3.52` pour les deux ampoules (modifié dans `core.config_entries`, HA
  arrêté, car le formulaire d'options redemande la clé locale) ; vérifié par une commande sans erreur.
- **Diagnostic rapide** : dans le conteneur HA, `tinytuya.Device(id, ip, clé, version=3.5)` : `status()` en
  erreur 900 mais `updatedps([20])` qui répond = clé bonne, problème de variante.

### Ampoules Energizer « Indisponible » (11/12/2026)
- **Cause** : l'interrupteur mural coupe le courant ; erreur Tuya Local `901: Network Error: Unable to Connect`.
- **Correction** : aucune ; laisser l'interrupteur allumé et éteindre depuis HA.
- **À savoir** : une ampoule réinitialisée change de clé locale → réappairer dans Smart Life (décocher la pause
  Internet de la Bbox le temps de l'opération) et refaire l'ajout Tuya Local.

### Installation d'une intégration par zip impossible (11/12/2026)
- **Cause** : `unzip` absent du serveur ; dans une chaîne `&&`, `set -e` n'a pas arrêté le script.
- **Correction** : `curl -fsSL …tar.gz | tar xz`.

### Imprimante : fin d'impression non vue par HA (6/12/2026)
- **Cause** : le Wi-Fi de l'imprimante décroche (économie d'énergie Wi-Fi).
- **Correction** : `802-11-wireless.powersave 2` sur l'imprimante ; secours : fin détectée par la prise
  (< 30 W pendant 3 min) et alerte « injoignable ».
- Erreurs `Cannot connect to host 192.168.1.23:7125` dans le journal HA = imprimante éteinte : normal.

### Wi-Fi de l'imprimante caché (« wpa_supplicant couldn't grab this interface »)
- **Cause** : l'image MKS lance son propre `wpa_supplicant` (service `makerbase-wlan0`).
- **Correction** : `services/imprimante/wifi-networkmanager.sh` confie le Wi-Fi à NetworkManager.

### Radar bloqué (erreurs 429) (5/12/2026)
- **Cause** : adsb.lol plafonne à 500 requêtes/jour.
- **Correction** : source adsb.fi, appels espacés d'au moins 1,5 s.

### Fond de carte OpenStreetMap refusé (403)
- **Cause** : HA n'envoie pas d'en-tête Referer.
- **Correction** : fond Esri « gris foncé ».

### Flash du bandeau LED : « Input/output error » sur `/dev/ttyUSB0`
- **Correction** : débrancher / rebrancher l'ESP32 (CH340), autre port ou autre câble.

### Aeon Z-Stick S2 inutilisable
- **Cause** : Z-Wave JS ne gère que les séries 500+. Z-Stick Gen5 : port **USB 2** obligatoire.

### Barre du bureau : les clics de l'Uno ne font rien (15/12/2026)
- **Cause** : la télécommande Yeelight s'endort ; le premier appui ne fait que la réveiller.
- **Correction** : le service clique deux fois (réveil, 1 s, clic) après « Mise en veille » secondes sans commande.
- **Éviter** : `BARRE_PORT` = chemin `/dev/serial/by-id/…` de l'Uno, **pas `ttyACM0`** (clé Z-Wave), et le numéro
  ttyACM change à chaque rebranchement. Fichier `data/barre-bureau/` créé en root → « Permission denied » sur
  `etat.tmp` : `chown -R 1000:999 data/barre-bureau`. Conteneur d'essai resté lancé → il garde le port :
  `docker ps | grep barre-bureau:local`. Dans `essai.py`, `+N` tel quel vaut 0 cran.

## Accès

### Compte Tailscale partagé (Flo) qui ne joint rien
- **Cause** : pas de règle pour `autogroup:shared` dans la politique d'accès.
- **Correction** : `{"src": ["autogroup:shared"], "dst": ["serveurhome"], "ip": ["tcp:443", "tcp:8123"]}`.

### Navigateur intégré de Claude bloqué sur la page de connexion HA
- Pas de vérification visuelle possible : Hugo vérifie sur son iPhone (ne jamais saisir son mot de passe).

## Micro jack du serveur : signal saturé en permanence (16/12/2026)

- **Symptôme** : micro jack branché sur la prise casque du PC (ALC3234) ; un enregistrement de 3 s donne un niveau
  quasi constant à 0 dBFS (pic 32767, rms ≈ 30 000), avec ou sans parole.
- **Cause** : gain d'origine de la carte : `Headphone Mic Boost` / `Headset Mic Boost` à +30 dB **et** capture à 100 %
  (+30 dB), soit +60 dB : le moindre bruit sature.
- **Correction** : `amixer -c 1 sset "Headphone Mic Boost" 1` et volume de la source PipeWire à 50 %
  (`runuser -u voix -- env XDG_RUNTIME_DIR=/run/user/1000 pactl set-source-volume alsa_input.pci-0000_00_1f.3.analog-stereo 50%`) :
  bruit de fond vers -50 dBFS. Port `analog-input-headphone-mic` (le jack est détecté : « Headphone Mic Jack » on).
- **Éviter** : mesurer le niveau (parecord 3 s + rms) avant de brancher un micro sur jarvis-bureau ; régler ensuite
  finement le gain depuis la page de l'appareil dans HA.

## Prof : des phrases restent « en attente » pour toujours (17/12/2026)

- **Symptôme** : Bureau → Prof, liste « En attente » : « Jarvis au boulot » et deux « Appareil ou pièce inconnu » ne
  disparaissent jamais ; aucun passage du prof ne les traite.
- **Cause** : le prof ne cochait la phrase que si elle était **apprise** ; une phrase jugée « pas pour moi » restait
  dans la liste, et les passages suivants sautaient toute phrase déjà présente dans son journal (`apprenti.json`).
- **Correction** : verdict « impossible » → phrase cochée avec la raison ; au passage suivant, les phrases déjà jugées
  impossibles sont cochées ; une erreur technique ou une phrase apprise qui revient est réessayée (3 fois au plus).
- **Éviter** : tout état final d'un traitement doit sortir la phrase de la file d'attente.

## Mise en service de Friday : « propriétaire douteux » sur l'atelier (23/12/2026)

- **Symptôme** : l'outil `mettre_en_service` renvoie « erreur » ; journal de `homelab-friday.service` :
  `git fetch /opt/stacks/jarvis-atelier : fatal : propriétaire douteux détecté dans le dépôt`.
- **Cause** : le script de l'hôte tourne en root, l'atelier appartient à l'utilisateur du conteneur (1000). Ni
  `git -c safe.directory=…` ni les variables `GIT_CONFIG_*` n'atteignent le sous-processus `upload-pack` qui lit
  l'atelier pendant le `fetch`.
- **Correction** : `git fetch --upload-pack="git -c safe.directory=<atelier> -c safe.directory=<atelier>/.git upload-pack"`
  (sans toucher à la config globale de root).
- **Éviter** : pour lire depuis root un dépôt appartenant à un autre utilisateur, passer l'exception au processus qui
  lit vraiment ce dépôt (`--upload-pack`), pas seulement au git appelant.

## Carte maison vide dans HA alors qu'elle marche en test (28/12/2026)

- **Symptôme** : page Listes, le tableau s'affiche (couleurs des colonnes, « + Nouvelle tâche ») mais sans nom de
  liste, sans compteur ni tâche ; en local avec un faux HA, tout marchait.
- **Cause** : HA passe à `setConfig` une configuration **gelée** (`Object.freeze`). La carte rangeait une
  référence dans la config (`l._col = colonne`) : en module JavaScript (mode strict), l'affectation lève une
  erreur, la construction s'arrête après le HTML (ni titres, ni abonnement aux tâches).
- **Correction** : travailler sur une copie (`this._listes = config.listes.map((l) => ({ ...l }))`).
- **Éviter** : ne jamais écrire dans l'objet reçu par `setConfig` ; dans un banc de test, geler la config comme HA.

## MCP GitHub : « Error while communicating with MCP server » (01/01/2027)

- **Symptôme** : Edith (compte admin) → API Claude 400 `mcp_servers[0] 'github': Error while communicating with MCP
  server.` ; en direct, `curl` vers `https://api.githubcopilot.com/mcp/readonly` répond 400 « Authorization header is
  badly formatted » et `api.github.com/user` 401.
- **Cause** : ce qui avait été collé dans `JARVIS_GITHUB_TOKEN` n'était pas le jeton (le presse-papier contenait une
  commande `ssh`).
- **Correction** : ressaisir le jeton (saisie masquée qui refuse ce qui ne commence pas par `github_pat_` / `ghp_`),
  puis `docker compose up -d --force-recreate jarvis` pour recharger le `.env`.
- **Éviter** : vérifier la forme du jeton sans l'afficher (préfixe et longueur) ; l'erreur de l'API Claude ne dit pas
  pourquoi le serveur MCP refuse : tester l'adresse MCP avec `curl` (requête `initialize`) pour voir sa vraie réponse.

## Vue 3D vide sur l'iPhone : « Error creating WebGL context » (01/01/2027)

- **Symptôme** : dans l'appli HA de l'iPhone, Maison → 3D montre le titre et les boutons, mais ni la 3D ni le panneau
  « Mon intérieur ». Sur l'ordinateur, tout marche. Aucune erreur dans les journaux de HA. Un redémarrage de
  l'iPhone ne change rien.
- **Cause** : le **mode Isolement** d'iOS (activé par Hugo le même jour) coupe WebGL dans toutes les applis, l'appli
  HA comprise : three.js ne peut pas créer son contexte et le script s'arrête avant de dessiner le panneau.
  (Autre cause possible, même message : mémoire graphique pleine après beaucoup de rechargements ; là, fermer
  complètement l'appli suffit.)
- **Correction** : exclure l'appli du mode Isolement, sur l'iPhone : Réglages → Confidentialité et sécurité → Mode
  Isolement → Configurer la navigation web → Home Assistant. Dans la maquette (`plans/appart-3d.html`, hors Git) :
  mouchard qui affiche l'erreur en bas de l'écran et l'écrit dans le journal de HA (logger `frontend.appart3d`,
  action `system_log.write` appelée par la carte), avec un diagnostic (webgl2 / webgl acceptés ou non) ; contexte
  WebGL rendu à la fermeture de la vue (`pagehide` → `renderer.forceContextLoss()`) ; 2e essai en `low-power` ;
  (un rendu allégé sur téléphone, essayé un moment, rendait la 3D très pixelisée : retiré, la cause était ailleurs) ;
  sinon un message qui explique quoi faire, avec « Réessayer ».
- **Pour l'éviter** : après avoir activé le mode Isolement, exclure tout de suite l'appli HA.
