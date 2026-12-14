# To-do domotique

Liste des chantiers en attente, tenue par Claude à la demande de Hugo (« ressors-moi la to-do domotique »).
Retirer une ligne quand c'est fait ou abandonné ; ajouter ce qui est reporté. Dernière mise à jour : 14/12/2026.

## À vérifier
- [ ] **Tickets resto** : au prochain paiement Apple Pay, la dépense s'enregistre ; sinon la notification
      « Dépense non enregistrée » montre ce qu'envoie le raccourci → corriger le raccourci (variable Montant).
- [ ] **Lave-linge** : la notification « Lavage terminé » arrive à la fin d'un vrai lavage.

## Home Assistant
- [ ] **Page d'accueil propre à Flo.**
- [ ] **Siri** : réexposer à HomeKit « Verre d'eau », « Bouteille d'eau », « Créatine ».
- [ ] **Énergie / Linky** ; intégration **HomePod**.
- [ ] **Webcam** de l'imprimante : test d'exposition (v4l2).

## Réseau et sécurité
- [ ] **AdGuard pour toute la maison** (DNS distribué par la Bbox : accord de Hugo), avec un second AdGuard
      de secours (sur le Pi La Bourgogne ?).
- [ ] **Sentinelle** : surveiller les requêtes DNS (après AdGuard partout) ; filtrer le bruit IPv6 5353/18555.
- [ ] **Ampoules sur La Bourgogne** (plus tard) : sans Internet ; route `192.168.20.0/24 via 192.168.1.10` sur le
      serveur + règle du Pi autorisant le serveur seul (port 6668) ; réappairage Smart Life + Tuya Local.

## Côté Hugo
- [ ] « Adresse Wi-Fi privée » sur **Fixe** pour le réseau de la maison : iPhone, iPad et MacBook de Flo.
- [ ] Activer le TOTP sur le compte HA ; ranger les clés de chiffrement de la sauvegarde dans le gestionnaire de
      mots de passe. (Jeton Discord Yuca révoqué et mot de passe admin de la Bbox changé : faits le 14/12.)

## Plus tard
- [ ] **Coach** (eau, repas, poids, Garmin) avec PostgreSQL.

## Abandonné (14/12/2026)
Test de l'alerte porte du frigo, serveur en câble Ethernet, prise connectée pour le sèche-linge (Electrolux non
connectable), dongle Thread + OTBR, Google Drive avec son propre client OAuth.
