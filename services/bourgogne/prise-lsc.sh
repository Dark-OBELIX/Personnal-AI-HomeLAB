#!/bin/sh
# À lancer SUR le Pi (OpenWrt) : ssh root@192.168.1.10 sh -s < services/bourgogne/prise-lsc.sh
# Prise LSC « Lampe du salon » (Tuya, La Bourgogne) pilotée en local par Home Assistant :
#   - adresse fixe 192.168.20.50 ;
#   - HA (192.168.1.112) la joint par le Pi : 192.168.1.10:6668 → 192.168.20.50:6668 (port Tuya) ;
#   - la prise n'a plus Internet (ni cloud Tuya, ni mise à jour) ; elle ne voit toujours pas la maison.
set -e
for f in firewall dhcp; do cp /etc/config/$f /etc/config/$f.avant-prise-lsc; done
uci batch <<'UCI'
set dhcp.prise_lsc=host
set dhcp.prise_lsc.name=prise-lsc
set dhcp.prise_lsc.mac=2c:b4:71:1b:bf:ef
set dhcp.prise_lsc.ip=192.168.20.50
set firewall.prise_lsc_ha=redirect
set firewall.prise_lsc_ha.name=HA-vers-prise-LSC
set firewall.prise_lsc_ha.src=lan
set firewall.prise_lsc_ha.src_ip=192.168.1.112
set firewall.prise_lsc_ha.src_dport=6668
set firewall.prise_lsc_ha.proto=tcp
set firewall.prise_lsc_ha.dest=bourgogne
set firewall.prise_lsc_ha.dest_ip=192.168.20.50
set firewall.prise_lsc_ha.dest_port=6668
set firewall.prise_lsc_ha.target=DNAT
set firewall.prise_lsc_ha.reflection=0
set firewall.prise_lsc_sans_internet=rule
set firewall.prise_lsc_sans_internet.name=Prise-LSC-sans-Internet
set firewall.prise_lsc_sans_internet.src=bourgogne
set firewall.prise_lsc_sans_internet.src_ip=192.168.20.50
set firewall.prise_lsc_sans_internet.dest=lan
set firewall.prise_lsc_sans_internet.proto=all
set firewall.prise_lsc_sans_internet.target=REJECT
UCI
uci commit
/etc/init.d/firewall reload
/etc/init.d/dnsmasq reload
echo "Prise LSC : .20.50 réservée, HA → 6668 ouvert, Internet coupé (débrancher/rebrancher la prise)."
