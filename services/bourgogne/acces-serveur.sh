#!/bin/sh
# Sur le Pi : seule commande permise à la clé SSH du serveur (forcée dans /etc/dropbear/authorized_keys par
# command="/root/acces-serveur.sh"). Le serveur ne peut rien faire d'autre que ces deux lectures.
#   appareils   baux DHCP de La Bourgogne + appareils connectés au Wi-Fi (pour HA)
#   sauvegarde  archive de la configuration d'OpenWrt (sysupgrade -b), envoyée sur la sortie standard
case "$SSH_ORIGINAL_COMMAND" in
  appareils)
    echo "## baux"; cat /tmp/dhcp.leases
    echo "## wifi"; iw dev phy0-ap0 station dump 2>/dev/null | grep -E "^Station|signal:|connected time:"
    ;;
  sauvegarde)
    sysupgrade -b - 2>/dev/null
    ;;
  *)
    echo "commande refusée" >&2; exit 1
    ;;
esac
