#!/bin/sh
# À lancer SUR le Pi (OpenWrt), après preparer-sd.sh et le mot de passe root :
#   scp -O configurer-reseau.sh root@192.168.1.10:/root/ && ssh root@192.168.1.10 sh /root/configurer-reseau.sh
# Crée le réseau « La Bourgogne » (192.168.20.0/24, Wi-Fi 2,4 GHz) : Internet autorisé, réseau de la maison
# (192.168.1.0/24) bloqué. Le Wi-Fi reste coupé : la clé se saisit ensuite avec cle-wifi.sh (jamais dans Git).
set -e
for f in network firewall dhcp wireless; do cp /etc/config/$f /etc/config/$f.avant-bourgogne; done

uci batch <<'EOF'
set network.bourgogne=interface
set network.bourgogne.proto=static
set network.bourgogne.ipaddr=192.168.20.1
set network.bourgogne.netmask=255.255.255.0
set dhcp.bourgogne=dhcp
set dhcp.bourgogne.interface=bourgogne
set dhcp.bourgogne.start=100
set dhcp.bourgogne.limit=101
set dhcp.bourgogne.leasetime=12h
set dhcp.@dnsmasq[0].noresolv=1
add_list dhcp.@dnsmasq[0].server=192.168.1.112
add_list dhcp.@dnsmasq[0].server=192.168.1.254
set firewall.@zone[0].forward=REJECT
set firewall.@zone[0].masq=1
set firewall.bourgogne=zone
set firewall.bourgogne.name=bourgogne
set firewall.bourgogne.network=bourgogne
set firewall.bourgogne.input=REJECT
set firewall.bourgogne.output=ACCEPT
set firewall.bourgogne.forward=REJECT
set firewall.bourgogne_internet=forwarding
set firewall.bourgogne_internet.src=bourgogne
set firewall.bourgogne_internet.dest=lan
set firewall.bourgogne_dhcp=rule
set firewall.bourgogne_dhcp.name=Bourgogne-DHCP
set firewall.bourgogne_dhcp.src=bourgogne
set firewall.bourgogne_dhcp.proto=udp
set firewall.bourgogne_dhcp.dest_port=67-68
set firewall.bourgogne_dhcp.target=ACCEPT
set firewall.bourgogne_dns=rule
set firewall.bourgogne_dns.name=Bourgogne-DNS
set firewall.bourgogne_dns.src=bourgogne
set firewall.bourgogne_dns.proto="tcp udp"
set firewall.bourgogne_dns.dest_port=53
set firewall.bourgogne_dns.target=ACCEPT
set firewall.bourgogne_bloque_maison=rule
set firewall.bourgogne_bloque_maison.name=Bourgogne-bloque-maison
set firewall.bourgogne_bloque_maison.src=bourgogne
set firewall.bourgogne_bloque_maison.dest=lan
set firewall.bourgogne_bloque_maison.family=ipv4
set firewall.bourgogne_bloque_maison.proto=all
set firewall.bourgogne_bloque_maison.dest_ip=192.168.1.0/24
set firewall.bourgogne_bloque_maison.target=REJECT
del wireless.default_radio0
set wireless.radio0.channel=11
set wireless.bourgogne=wifi-iface
set wireless.bourgogne.device=radio0
set wireless.bourgogne.mode=ap
set wireless.bourgogne.network=bourgogne
set wireless.bourgogne.ssid="La Bourgogne"
set wireless.bourgogne.encryption=psk2+ccmp
set wireless.bourgogne.disabled=1
EOF
uci commit
/etc/init.d/network reload; sleep 3
/etc/init.d/firewall reload
/etc/init.d/dnsmasq restart
/etc/init.d/uhttpd enable; /etc/init.d/uhttpd start   # interface web, joignable seulement depuis la maison
echo "La Bourgogne configurée ; saisir la clé Wi-Fi : ssh -t root@192.168.1.10 /root/cle-wifi.sh"
