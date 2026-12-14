#!/bin/bash
# Prépare la carte microSD du Pi 3B « pi-bourgogne » : écrit OpenWrt puis ajoute la config du 1er démarrage.
# Usage : sudo bash preparer-sd.sh <image openwrt-…-rpi-3-ext4-factory.img.gz> [/dev/sdX]
# Efface TOUTE la carte. Image : downloads.openwrt.org (bcm27xx/bcm2710), vérifier sa somme SHA-256.
set -euo pipefail

IMAGE=${1:?image OpenWrt manquante}
CARTE=${2:-/dev/sda}
CLE_PUB=${CLE_PUB:-/home/hugo/.ssh/id_ed25519.pub}   # clé SSH autorisée sur le Pi

# Garde-fous : carte amovible en USB, entre 4 et 64 Go
[[ $(lsblk -dno RM $CARTE | tr -d " ") == 1 ]] || { echo "$CARTE n'est pas amovible : arrêt"; exit 1; }
[[ $(lsblk -dno TRAN $CARTE | tr -d " ") == usb ]] || { echo "$CARTE n'est pas en USB : arrêt"; exit 1; }
taille=$(lsblk -dbno SIZE $CARTE | tr -d " ")
(( taille > 4000000000 && taille < 64000000000 )) || { echo "taille inattendue : arrêt"; exit 1; }

echo "== Démontage de la carte"
for p in $(lsblk -lno NAME $CARTE | tail -n +2); do umount /dev/$p 2>/dev/null || true; done

echo "== Écriture d'OpenWrt (quelques minutes)"
gunzip -c "$IMAGE" | dd of=$CARTE bs=4M conv=fsync status=progress || true   # gunzip signale des octets de fin : normal
sync; partprobe $CARTE 2>/dev/null || true; sleep 3

echo "== Configuration du premier démarrage"
M=$(mktemp -d)
mount ${CARTE}2 "$M"

# Clé SSH du laptop (seule façon d'entrer : pas de mot de passe)
install -d -m 700 "$M/etc/dropbear"
install -m 600 "$CLE_PUB" "$M/etc/dropbear/authorized_keys"

# Script exécuté une fois au premier démarrage, avant le lancement des services
cat > "$M/etc/uci-defaults/99-bourgogne" <<'EOF'
# Nom et heure
uci set system.@system[0].hostname='pi-bourgogne'
uci set system.@system[0].zonename='Europe/Paris'
uci set system.@system[0].timezone='CET-1CEST,M3.5.0,M10.5.0/3'

# Prise Ethernet : client DHCP de la Bbox (au lieu de 192.168.1.1 fixe, qui entrerait en conflit)
uci set network.lan.proto='dhcp'
uci set network.lan.hostname='pi-bourgogne'
uci -q delete network.lan.ipaddr
uci -q delete network.lan.netmask
uci -q delete network.lan.ip6assign

# SURTOUT pas de serveur DHCP / annonces IPv6 sur le réseau de la Bbox
uci set dhcp.lan.ignore='1'
uci set dhcp.lan.dhcpv6='disabled'
uci set dhcp.lan.ra='disabled'

# SSH par clé uniquement
uci set dropbear.@dropbear[0].PasswordAuth='off'
uci set dropbear.@dropbear[0].RootPasswordAuth='off'

# Wi-Fi : pays FR (reste coupé pour l'instant)
uci -q set wireless.radio0.country='FR'

uci commit

# Interface web coupée tant que le mot de passe root n'est pas défini
/etc/init.d/uhttpd disable
exit 0
EOF

sync; umount "$M"; rmdir "$M"
echo "== Terminé : tu peux retirer la carte et la mettre dans le Pi."
