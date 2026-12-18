#!/bin/sh
# À lancer SUR le Pi (OpenWrt) : ssh root@192.168.1.10 sh -s < services/bourgogne/prise-lsc.sh
# Prises LSC (Tuya, La Bourgogne) pilotées en local par Home Assistant :
#   - « Lampe du salon » 192.168.20.50, joignable par HA (192.168.1.112) via 192.168.1.10:6668 ;
#   - « Lumière établi » 192.168.20.51, via 192.168.1.11:6668 (2e adresse du Pi côté maison, interface
#     lan_prises : Tuya Local ne parle que sur le port 6668, une adresse du Pi par prise) ;
#   - les prises n'ont plus Internet (ni cloud Tuya, ni mise à jour) ; elles ne voient toujours pas la maison.
set -e
for f in firewall dhcp; do cp /etc/config/$f /etc/config/$f.avant-prise-lsc; done
cp /etc/config/network /etc/config/network.avant-prise-lsc
ZONE_LAN=$(uci show firewall | sed -n "s/^firewall\.\([^.]*\)\.name='lan'$/\1/p")
uci batch <<'UCI'
set dhcp.prise_lsc=host
set dhcp.prise_lsc.name=prise-lsc
set dhcp.prise_lsc.mac=2c:b4:71:1b:bf:ef
set dhcp.prise_lsc.ip=192.168.20.50
set firewall.prise_lsc_ha=redirect
set firewall.prise_lsc_ha.name=HA-vers-prise-LSC
set firewall.prise_lsc_ha.src=lan
set firewall.prise_lsc_ha.src_ip=192.168.1.112
set firewall.prise_lsc_ha.src_dip=192.168.1.10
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
set network.lan_prises=interface
set network.lan_prises.device=br-lan
set network.lan_prises.proto=static
set network.lan_prises.ipaddr=192.168.1.11
set network.lan_prises.netmask=255.255.255.0
set dhcp.prise_etabli=host
set dhcp.prise_etabli.name=prise-etabli
set dhcp.prise_etabli.mac=2c:b4:71:1b:7b:a6
set dhcp.prise_etabli.ip=192.168.20.51
set firewall.prise_etabli_ha=redirect
set firewall.prise_etabli_ha.name=HA-vers-prise-etabli
set firewall.prise_etabli_ha.src=lan
set firewall.prise_etabli_ha.src_ip=192.168.1.112
set firewall.prise_etabli_ha.src_dip=192.168.1.11
set firewall.prise_etabli_ha.src_dport=6668
set firewall.prise_etabli_ha.proto=tcp
set firewall.prise_etabli_ha.dest=bourgogne
set firewall.prise_etabli_ha.dest_ip=192.168.20.51
set firewall.prise_etabli_ha.dest_port=6668
set firewall.prise_etabli_ha.target=DNAT
set firewall.prise_etabli_ha.reflection=0
set firewall.prise_etabli_sans_internet=rule
set firewall.prise_etabli_sans_internet.name=Prise-etabli-sans-Internet
set firewall.prise_etabli_sans_internet.src=bourgogne
set firewall.prise_etabli_sans_internet.src_ip=192.168.20.51
set firewall.prise_etabli_sans_internet.dest=lan
set firewall.prise_etabli_sans_internet.proto=all
set firewall.prise_etabli_sans_internet.target=REJECT
UCI
uci show firewall.$ZONE_LAN.network | grep -q lan_prises || uci add_list firewall.$ZONE_LAN.network=lan_prises
uci commit
/etc/init.d/network reload; sleep 4
/etc/init.d/firewall reload
/etc/init.d/dnsmasq reload
echo "Prises LSC : .20.50 / .20.51 réservées, HA → 6668 ouvert, Internet coupé (débrancher/rebrancher les prises)."
