# To-do domotique

Liste des chantiers en attente, tenue par Claude à la demande de Hugo (« ressors-moi la to-do domotique »).
Retirer une ligne quand c'est fait ou abandonné ; ajouter ce qui est reporté. Dernière mise à jour : 14/12/2026.

## À vérifier
- [ ] **Tickets resto** : au prochain paiement Apple Pay, la dépense s'enregistre ; sinon la notification
      « Dépense non enregistrée » montre ce qu'envoie le raccourci → corriger le raccourci (variable Montant).
- [ ] **Lave-linge** : la notification « Lavage terminé » arrive à la fin d'un vrai lavage.

## Barre du bureau (demain, quand le boîtier est imprimé)
- [ ] Brancher l'Uno sur le serveur, relever `ls /dev/serial/by-id/` → `BARRE_PORT=` dans `.env`.
- [ ] Téléverser le firmware si besoin (`firmware/yeelight_remote/arduino.sh upload`, depuis le serveur ou le laptop).
- [ ] `docker compose --profile bureau up -d --build barre-bureau` ; vérifier l'appareil « Barre du bureau » dans HA.
- [ ] **Calibration** : avec « Commande brute », compter les crans entre deux niveaux (luminosité, température),
      le sens, la durée de phase ; régler les entités de calibration ; « Recaler » ; tester 0, 8, 16.
- [ ] Interrupteur (lumière) dans la page Maison, rubrique Bureau ; README.

## Home Assistant
- [ ] **Page d'accueil propre à Flo.**
- [ ] **Siri** : réexposer à HomeKit « Verre d'eau », « Bouteille d'eau », « Créatine ».
- [ ] **Énergie / Linky** ; intégration **HomePod**.

## Réseau et sécurité
- [ ] **AdGuard pour toute la maison** (DNS distribué par la Bbox : accord de Hugo), avec un second AdGuard
      de secours (sur le Pi La Bourgogne ?).
- [ ] **Sentinelle** : surveiller les requêtes DNS (après AdGuard partout) ; filtrer le bruit IPv6 5353/18555.

## Côté Hugo
- [ ] « Adresse Wi-Fi privée » sur **Fixe** pour le réseau de la maison : iPhone, iPad et MacBook de Flo.
- [ ] Activer le TOTP sur le compte HA ; ranger les clés de chiffrement de la sauvegarde dans le gestionnaire de
      mots de passe. (Jeton Discord Yuca révoqué et mot de passe admin de la Bbox changé : faits le 14/12.)

## Abandonné (14/12/2026)
Test de l'alerte porte du frigo, serveur en câble Ethernet, prise connectée pour le sèche-linge (Electrolux non
connectable), dongle Thread + OTBR, Google Drive avec son propre client OAuth, Coach
(eau, repas, poids, Garmin) avec PostgreSQL, ampoules sur La Bourgogne (elles restent sur le réseau principal).
