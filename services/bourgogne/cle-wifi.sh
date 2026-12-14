#!/bin/sh
# Demande la clé du Wi-Fi « La Bourgogne » (non affichée), l'enregistre et allume le Wi-Fi.
printf "Clé du Wi-Fi « La Bourgogne » (8 à 63 caractères) : "
read -rs K; echo
printf "Retape-la : "
read -rs K2; echo
[ "$K" = "$K2" ] || { echo "Les deux saisies sont différentes : rien n'a été changé."; exit 1; }
n=${#K}
{ [ "$n" -ge 8 ] && [ "$n" -le 63 ]; } || { echo "Longueur invalide ($n) : rien n'a été changé."; exit 1; }
uci set wireless.bourgogne.key="$K"
uci set wireless.bourgogne.disabled=0
uci commit wireless
wifi reload
echo "Wi-Fi « La Bourgogne » activé."
