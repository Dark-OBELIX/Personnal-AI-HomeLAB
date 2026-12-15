#!/usr/bin/env bash
# Sauvegarde quotidienne du serveur sur le disque dur (/mnt/hdd), lancée à 2 h par
# homelab-sauvegarde.timer, puis redémarrage du serveur selon REDEMARRAGE.
#
#   /mnt/hdd/sauvegardes/
#     quotidien/AAAA-MM-JJ/        une copie complète par nuit (fichiers inchangés : liens durs, ~0 octet)
#       conf/                      tout ce qu'il faut pour remonter le serveur (stacks, .env, HA, /etc, Tailscale…)
#         pi-bourgogne/            configuration OpenWrt du Pi « La Bourgogne » (sysupgrade -b)
#       bases/                     bases SQLite copiées à chaud et vérifiées (HA, routines, Yuca, Dockge)
#       donnees/                   enregistrements Pépito
#       infos/                     paquets installés, images Docker, ports Tailscale, état des disques
#     dernier -> quotidien/…       la plus récente
#     ETAT.txt                     résultat de la dernière sauvegarde (et de la copie hors site)
#   + archive chiffrée sur Google Drive (rclone, homelab-chiffre:archives/AAAA-MM-JJ.tar.gz) si configurée
#
# Réglages (facultatifs) dans /etc/homelab/sauvegarde.conf :
#   GARDER_JOURS=30                nombre de sauvegardes quotidiennes conservées
#   REDEMARRAGE=dimanche           dimanche | chaque-nuit | jamais (toujours si une mise à jour l'exige)
#
# Lancer à la main : systemctl start homelab-sauvegarde   (ou SANS_REDEMARRAGE=1 sauvegarde.sh)
# Journal :          journalctl -u homelab-sauvegarde

set -Eeuo pipefail
umask 077

DISQUE=/mnt/hdd
DEST=$DISQUE/sauvegardes
GARDER_JOURS=30
REDEMARRAGE=dimanche
IMPRIMANTE=http://192.168.1.23
[[ -r /etc/homelab/sauvegarde.conf ]] && source /etc/homelab/sauvegarde.conf

JOUR=$(date +%F)
CIBLE=$DEST/quotidien/$JOUR
TMP=$CIBLE.en-cours
DEBUT=$(date +%s)

log() { echo "$(date +%T) $*"; }
echec() {
  log "ÉCHEC : $*"
  [[ -d $DEST ]] && printf 'ÉCHEC le %s : %s\n' "$(date '+%F %T')" "$*" > "$DEST/ETAT.txt"
  exit 1
}
trap 'echec "erreur ligne $LINENO"' ERR

mountpoint -q "$DISQUE" || echec "disque dur non monté sur $DISQUE"
mkdir -p "$DEST/quotidien"
chmod 700 "$DEST"
rm -rf "$TMP"
mkdir -p "$TMP"/{conf,bases,donnees,infos}
PREC=$(readlink -f "$DEST/dernier" 2>/dev/null || true)
[[ -d $PREC && $PREC != "$CIBLE" ]] || PREC=""
lien() { [[ -n $PREC ]] && echo "--link-dest=$PREC/$1"; true; }

# ── 1. Bases SQLite : copie cohérente à chaud, puis vérification ──────────────
log "Bases de données"
while IFS= read -r db; do
  nom=$(echo "${db#/opt/stacks/}" | tr '/' '_')
  sqlite3 "$db" ".timeout 20000" ".backup '$TMP/bases/$nom'"
  verif=$(sqlite3 "$TMP/bases/$nom" "PRAGMA integrity_check;")
  [[ $verif == ok ]] || echec "base $db corrompue dans la copie : $verif"
  log "  $db → bases/$nom ($(du -h "$TMP/bases/$nom" | cut -f1))"
done < <(find /opt/stacks -name '*.db' -type f -not -path '*/.git/*')

# ── 2. Configuration : tout ce qu'il faut pour remonter le serveur ────────────
log "Configuration"
CONF=(
  /opt/stacks                                   # stacks Docker, .env, Home Assistant, Dockge, repos
  /etc/network /etc/wpa_supplicant              # Wi-Fi (contient la clé du réseau)
  /etc/fstab /etc/hostname /etc/hosts
  /etc/ssh                                      # clés du serveur (évite l'alerte « host key changed »)
  /etc/docker /etc/homelab
  /root/.config/rclone /root/rclone-cles-de-chiffrement.txt   # accès Google Drive et clés de la copie hors site
  /etc/apt/sources.list /etc/apt/sources.list.d /etc/apt/apt.conf.d/20auto-upgrades
  /root/.ssh                                    # clés autorisées
  /var/lib/tailscale                            # identité Tailscale du serveur (même nom, même IP)
  /var/lib/docker/volumes                       # mots de passe MQTT, config de la webcam
)
for f in /etc/systemd/system/homelab-*; do CONF+=("$f"); done
existants=(); for p in "${CONF[@]}"; do [[ -e $p ]] && existants+=("$p"); done
rsync -aR --numeric-ids $(lien conf) \
  --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' --exclude='*.db-journal' \
  --exclude='home-assistant.log*' --exclude='__pycache__/' \
  --exclude='/opt/stacks/homelab/data/pepito/' --exclude='/opt/stacks/homelab/data/wyoming/' \
  --exclude='/var/lib/docker/volumes/backingFsBlockDev' \
  "${existants[@]}" "$TMP/conf/" || [[ $? == 24 ]]   # 24 : fichier disparu pendant la copie (normal)

# Pi « La Bourgogne » (OpenWrt) : archive de sa configuration par l'accès SSH restreint du serveur
# (clé /root/.ssh/id_ed25519_pi_bourgogne, commande forcée services/bourgogne/acces-serveur.sh). Contient la
# clé Wi-Fi de La Bourgogne : reste sur le disque dur et dans la copie chiffrée, jamais dans Git.
mkdir -p "$TMP/conf/pi-bourgogne"
if ! timeout 90 ssh -o BatchMode=yes -o ConnectTimeout=10 pi-bourgogne sauvegarde > "$TMP/conf/pi-bourgogne/config-openwrt.tar.gz" 2>/dev/null \
   || ! tar -tzf "$TMP/conf/pi-bourgogne/config-openwrt.tar.gz" >/dev/null 2>&1; then
  log "Pi La Bourgogne injoignable : sa configuration n'est pas dans cette sauvegarde"
  rm -f "$TMP/conf/pi-bourgogne/config-openwrt.tar.gz"
fi

# ── 3. Données : enregistrements Pépito ───────────────────────────────────────
log "Données"
rsync -a --numeric-ids $(lien donnees/pepito) /opt/stacks/homelab/data/pepito/ "$TMP/donnees/pepito/" || [[ $? == 24 ]]

# ── 4. Infos utiles pour reconstruire ─────────────────────────────────────────
dpkg --get-selections > "$TMP/infos/paquets.txt"
docker ps -a --format '{{.Names}}\t{{.Image}}\t{{.Status}}' > "$TMP/infos/conteneurs.txt"
docker images --format '{{.Repository}}:{{.Tag}}\t{{.ID}}' > "$TMP/infos/images.txt"
tailscale serve status > "$TMP/infos/tailscale-serve.txt" 2>&1 || true
lsblk -f > "$TMP/infos/disques.txt"; df -h >> "$TMP/infos/disques.txt"
smartctl -H /dev/sda >> "$TMP/infos/disques.txt" 2>&1 || true
smartctl -H /dev/sdb >> "$TMP/infos/disques.txt" 2>&1 || true

# ── 5. Publication et rotation ────────────────────────────────────────────────
rm -rf "$CIBLE"
mv "$TMP" "$CIBLE"
ln -sfn "quotidien/$JOUR" "$DEST/dernier"
find "$DEST/quotidien" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' -mtime +"$GARDER_JOURS" -exec rm -rf {} +
find "$DEST/quotidien" -mindepth 1 -maxdepth 1 -type d -name '*.en-cours' -mtime +1 -exec rm -rf {} +

TAILLE=$(du -sh "$CIBLE" | cut -f1)
LIBRE=$(df -h --output=avail "$DISQUE" | tail -1 | tr -d ' ')
N=$(find "$DEST/quotidien" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' | wc -l)
printf 'OK le %s : %s (%s, %s s), %s sauvegardes gardées, %s libres sur le disque dur\n' \
  "$(date '+%F %T')" "$CIBLE" "$TAILLE" "$(( $(date +%s) - DEBUT ))" "$N" "$LIBRE" | tee "$DEST/ETAT.txt"
trap - ERR

# ── 6. Copie hors site chiffrée (Google Drive, rclone crypt) ──────────────────
# Une archive par nuit : homelab-chiffre:archives/AAAA-MM-JJ.tar.gz (homelab-chiffre: =
# gdrive:homelab-sauvegardes, contenus et noms chiffrés ; clés : voir README). Une archive plutôt
# qu'un miroir : Google Drive est très lent pour des centaines de petits fichiers.
if [[ ${SANS_HORS_SITE:-0} != 1 ]] && rclone listremotes 2>/dev/null | grep -qx 'homelab-chiffre:'; then
  log "Copie hors site (Google Drive, chiffrée)"
  ARCHIVE=$DEST/.archive-hors-site.tar.gz
  if tar -C "$CIBLE" -czf "$ARCHIVE" . \
     && timeout 30m rclone copyto "$ARCHIVE" "homelab-chiffre:archives/$JOUR.tar.gz" -q \
     && timeout 10m rclone delete homelab-chiffre:archives --min-age "${HORS_SITE_JOURS:-30}d" -q; then
    echo "Copie hors site OK le $(date '+%F %T') : archives/$JOUR.tar.gz ($(du -h "$ARCHIVE" | cut -f1), Google Drive, chiffrée)" | tee -a "$DEST/ETAT.txt"
  else
    echo "Copie hors site ÉCHEC le $(date '+%F %T') : voir journalctl -u homelab-sauvegarde" | tee -a "$DEST/ETAT.txt"
  fi
  rm -f "$ARCHIVE"
fi

# ── 7. Redémarrage ────────────────────────────────────────────────────────────
[[ ${SANS_REDEMARRAGE:-0} == 1 ]] && { log "Redémarrage : désactivé pour ce lancement"; exit 0; }
raison=""
[[ -f /run/reboot-required ]] && raison="mise à jour du système à appliquer"
case $REDEMARRAGE in
  chaque-nuit) raison=${raison:-"redémarrage de chaque nuit"} ;;
  dimanche)    [[ $(date +%u) == 7 ]] && raison=${raison:-"redémarrage du dimanche"} ;;
esac
[[ -z $raison ]] && { log "Pas de redémarrage cette nuit"; exit 0; }
if [[ $(cut -d. -f1 /proc/uptime) -lt 3600 ]]; then
  log "Pas de redémarrage : le serveur vient de démarrer"; exit 0
fi
if curl -s -m 5 "$IMPRIMANTE/printer/objects/query?print_stats=state" | grep -qE '"state": *"(printing|paused)"'; then
  log "Pas de redémarrage : impression 3D en cours"; exit 0
fi
log "Redémarrage du serveur ($raison) dans 1 minute"
shutdown -r +1 "Redémarrage après la sauvegarde ($raison)"
