# Politique de confidentialité — Bino (paiements et services de maintenance)

> **Note :** un document juridique nécessite l’approbation d’un avocat. Adaptez-le au nom de la société, aux coordonnées et à la juridiction. Les coordonnées figurent également sur `/contact`.

Mis à jour : 2026-12-28

## Quelles données sont collectées

- **Numéro de téléphone** — des déclarants de tickets (résidents), des techniciens et des gestionnaires, ainsi qu’un téléphone facultatif sur la page de paiement — aux fins de communication, de vérification et de confirmations de paiement.
- **Adresse e-mail** — sur la page de paiement (si elle a été saisie) afin d’envoyer une confirmation de paiement ; ainsi que les e-mails opérationnels des gestionnaires pour la connexion au compte.
- **Nom** — noms d’affichage des résidents, des techniciens et des gestionnaires aux fins d’exploitation.
- **Identifiant utilisateur (User ID)** — identifiant de compte interne pour l’authentification, le rattachement au résident/à l’organisation et l’exploitation du système.
- **Description du ticket / contenu utilisateur** — texte libre, notes, métadonnées des messages WhatsApp nécessaires à l’exploitation, et pièces jointes (**images / vidéo**) aux fins de documentation et de traitement de la maintenance.
- **Lieu / immeuble** — rattachement à un projet ou à une adresse professionnelle tels que saisis dans le système ou dans les formulaires (pas de suivi GPS continu dans l’application).
- **Données de facturation et de paiement** — montant, intitulé de la charge, statut du paiement et identifiants techniques du prestataire de paiement (sans conservation chez nous d’un numéro de carte de crédit complet).
- **Identifiants techniques** — journaux opérationnels, identifiants de messages WhatsApp afin de prévenir les doublons et pour la sécurité, et identifiant d’appareil pour les notifications push dans l’application iOS (pas à des fins de suivi publicitaire).
- **Interaction avec le produit (Product Interaction)** — indicateurs internes de navigation opérationnelle (par exemple les consultations des écrans gestionnaire) aux fins d’amélioration du produit et de sécurité — **pas** à des fins de publicité tierce.
- **Données de navigation sur le site public (navigateur / PWA uniquement)** — Google Analytics 4 sert uniquement à mesurer les consultations des pages marketing publiques. **Dans l’application iOS de l’App Store (enveloppe WKWebView), GA4 n’est pas chargé et aucun suivi publicitaire (tracking) n’est effectué** ; il n’y a pas de SDK publicitaire ni d’invite App Tracking Transparency, car il n’y a pas de suivi.
- **Boîte mail connectée (facultatif)** — lorsqu’un gestionnaire connecte une boîte Gmail ou Outlook pour collecter des factures, l’accès est en lecture seule. Les messages comportant des pièces jointes ou dont l’objet est une facture ou un reçu sont analysés, et seuls les documents de dépense identifiés sont conservés, avec l’expéditeur, l’objet et l’identifiant du message. Bino n’envoie, ne supprime ni ne modifie les messages de la boîte.
- **Données bancaires (facultatif)** — les coordonnées du compte bancaire de l’immeuble et les mouvements du compte (date, montant, description et nom du payeur), reçus d’une connexion de banque ouverte ou d’un fichier de mouvements téléversé par le gestionnaire, aux fins de rapprochement des paiements et des dépenses.
- **Factures et documents comptables** — fichiers de factures et de reçus, nom du fournisseur, montant et date, et reçus émis aux résidents.
- **Ordre permanent (facultatif)** — lorsqu’un résident consent à l’enregistrement d’une carte, nous conservons l’identifiant client chez le prestataire de paiement, les quatre derniers chiffres, le montant maximal et la date du consentement. Les données de la carte elles-mêmes sont conservées uniquement chez le prestataire de paiement.
- **Messages automatisés** — contenu des messages envoyés au nom de la société de gestion, état de livraison et réponses des destinataires, ainsi que les demandes de désinscription des messages.
- **Profil du technicien** — spécialités, horaires de travail et immeubles assignés, tels que définis par le gestionnaire aux fins d’affectation des tickets.

## Usage des données

Les données servent uniquement à l’exploitation du site, de l’application et du système : traitement des tickets, envoi de liens de paiement et de confirmations de paiement, assistance opérationnelle, analytique opérationnelle interne et sécurité. Nous ne vendrons pas les données des utilisateurs à des tiers à des fins de marketing ou de suivi publicitaire entre applications, à l’exception des prestataires d’infrastructure et de paiement nécessaires à l’exploitation du service (par exemple prestataire SMS, prestataire e-mail, prestataire de paiement, hébergement cloud).

## Automatisation, intelligence artificielle et prestataires de services

Les actions automatisées sont désactivées par défaut, et chaque société de gestion choisit lesquelles activer. Lorsqu’elles sont actives, les informations servent à l’affectation des tickets, à la coordination des visites, à la vérification des réparations, à l’envoi de charges et de rappels, au rapprochement des paiements et à l’enregistrement des dépenses. Un résident peut demander à être retiré des messages automatisés et annuler un ordre permanent sur la page de paiement.

Prestataires de services susceptibles de traiter des informations aux fins d’exploitation du service :

- **Composio** — connexion sécurisée à la boîte mail de la société de gestion, en lecture seule.
- **Financy** — réception des mouvements bancaires au moyen de la banque ouverte.
- **SUMIT** — émission de reçus, enregistrement des dépenses et traitement des paiements par carte.
- **Prestataires d’intelligence artificielle** — via Vercel AI Gateway, pour rédiger des messages, recevoir des demandes WhatsApp et lire des factures numérisées. Seul le contenu requis pour l’action est envoyé, et le gestionnaire peut désactiver la lecture des factures.
- **Meta (WhatsApp) et prestataire SMS** — envoi de messages opérationnels.

L’usage des informations reçues des interfaces Google est conforme à la Google API Services User Data Policy, y compris aux exigences d’usage limité (Limited Use). Ces informations ne sont pas utilisées à des fins publicitaires et ne sont pas utilisées pour entraîner des modèles généraux d’intelligence artificielle.

## Stockage et sécurité

Nous prenons les précautions d’usage pour préserver la confidentialité des informations, dans la mesure du possible. Les données sont stockées chez des prestataires d’infrastructure (par exemple Supabase / Vercel) selon le choix de l’opérateur. Les données de carte de crédit sont traitées chez le prestataire de paiement et ne sont pas conservées dans leur intégralité dans les systèmes Bino.

## Durée de conservation des données

- Tickets **ouverts** — aussi longtemps qu’ils sont nécessaires au traitement.
- Tickets **clos** — recommandation opérationnelle : jusqu’à **24 mois**, sauf si la loi en dispose autrement.
- Enregistrements de paiement / charges — selon les besoins opérationnels et comptables de la société de gestion et selon le droit applicable.
- Journaux opérationnels — une période plus courte selon les besoins (par exemple 90 jours).
- Connexion de la boîte mail — jusqu’à la déconnexion par le gestionnaire ou jusqu’à la suppression du compte qui l’a connectée.
- Ordre permanent — jusqu’à son annulation par le résident ou le gestionnaire, ou jusqu’à la suppression du compte de la société.

## Droits de l’utilisateur

Vous pouvez adresser une demande de suppression, d’accès ou de mise à jour des données selon le droit applicable, par la page de contact (`/contact`) ou par l’e-mail qui y figure, en indiquant le numéro de téléphone / l’e-mail utilisé dans le service. Nous répondrons dans un délai raisonnable et procéderons à la suppression/séparation conformément aux dispositions de la loi.

## Contact

Pour toute question relative à la confidentialité : voir `/contact` et les coordonnées de l’entreprise qui y figurent ainsi qu’en pied des pages de service.
