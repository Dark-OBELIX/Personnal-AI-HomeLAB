#!/bin/bash
# Neptune 4 Pro (carte MKS Pi, Debian 10) : confie le Wi-Fi à NetworkManager seul.
#
# Problème corrigé : l'image d'origine lance son propre wpa_supplicant sur wlan0
# (ifupdown, /etc/network/interfaces, et le service makerbase-wlan0 au démarrage),
# ce qui empêche NetworkManager d'utiliser l'antenne
# (« wpa_supplicant couldn't grab this interface »).
#
# À lancer sur l'imprimante :  sudo bash wifi-networkmanager.sh
# Demande le mot de passe Wi-Fi sans l'afficher. Sauvegarde les fichiers modifiés (*.avant-nm).
set -euo pipefail

SSID="${1:-Chez les medocains}"
NOM_CONNEXION="Wi-Fi maison"

[ "$(id -u)" -eq 0 ] || { echo "À lancer avec sudo"; exit 1; }

echo "1/5 Sauvegarde de l'ancienne configuration"
cp -a /etc/network/interfaces /etc/network/interfaces.avant-nm
cp -a /etc/wpa_supplicant/wpa_supplicant-wlan0.conf /etc/wpa_supplicant/wpa_supplicant-wlan0.conf.avant-nm

echo "2/5 Arrêt de l'ancienne gestion du Wi-Fi (ifupdown + service makerbase-wlan0)"
ifdown wlan0 >/dev/null 2>&1 || true
# Service MKS qui relance son propre wpa_supplicant sur wlan0 à chaque démarrage
systemctl disable --now makerbase-wlan0.service >/dev/null 2>&1 || true
systemctl mask makerbase-wlan0.service >/dev/null 2>&1 || true
pkill -f "wpa_supplicant .*-i ?wlan0" || true
cat > /etc/network/interfaces <<'EOF'
# wlan0 et eth0 sont gérés par NetworkManager (voir *.avant-nm pour l'ancienne config)
source /etc/network/interfaces.d/*
auto lo
iface lo inet loopback
EOF

echo "3/5 Redémarrage de wpa_supplicant et NetworkManager"
rm -f /run/wpa_supplicant/wlan0
systemctl restart wpa_supplicant
systemctl restart NetworkManager
for i in $(seq 1 20); do
  state=$(nmcli -t -f DEVICE,STATE dev | awk -F: '$1=="wlan0"{print $2}')
  [ "$state" = "disconnected" ] && break
  sleep 1
done
echo "   wlan0 : ${state:-inconnu}"

echo "4/5 Ménage des anciennes connexions Wi-Fi"
nmcli -t -f NAME,TYPE con show | awk -F: '$2=="802-11-wireless"{print $1}' | while read -r c; do
  nmcli con delete "$c" >/dev/null && echo "   supprimée : $c"
done

echo "5/5 Connexion à « $SSID »"
nmcli dev wifi rescan ifname wlan0 >/dev/null 2>&1 || true
sleep 4
read -rsp "Mot de passe du Wi-Fi « $SSID » : " P; echo
nmcli dev wifi connect "$SSID" password "$P" ifname wlan0 name "$NOM_CONNEXION"
unset P
nmcli con modify "$NOM_CONNEXION" connection.autoconnect yes

echo
ip -br addr show wlan0
echo "WIFI_OK"
