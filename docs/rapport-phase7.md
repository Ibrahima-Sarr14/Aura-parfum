# Phase 7 : validation et préparation commerciale du modèle

Date : 10 décembre 2026. Branche : `ecommerce-template-evolution` (point de départ : `fb90992`). Rien n'est fusionné dans `main`, rien n'est déployé, aucun prix n'est modifié.

## 1. Résumé

Le modèle est **fiable et personnalisable pour un usage « vitrine + commande WhatsApp »**. Trois boutiques (Aura, Comptoir Démo, et une boutique d'essai créée puis supprimée) partagent le même code sans mélanger leurs données.

Créer une nouvelle boutique tient en une commande, sans risque pour les autres. Deux problèmes importants ont été trouvés et corrigés :
- la démo envoyait les commandes de test sur le numéro WhatsApp d'Aura ;
- une erreur de réglage noyait le message utile sous 33 messages secondaires.

Pour une **vente réelle à un commerçant**, il manque surtout des pages légales et une procédure de mise en ligne par boutique. Il faut aussi présenter honnêtement la limite principale : les commandes et paiements ne passent par aucun serveur.

## 2. Tests réalisés

Tous les tests ont été exécutés pendant cette phase, dans le navigateur intégré et en ligne de commande.

| Test | Résultat |
|---|---|
| Paniers, favoris et commandes d'Aura et de Comptoir dans le même navigateur | Séparés : clés `aura-…` et `comptoir-demo-…`. Chaque boutique ne voit que son panier, ses favoris et ses commandes. |
| Références de commande | `AUR-…` pour Aura, `COM-…` pour Comptoir. |
| Inventaire du stockage navigateur | Les 9 usages (panier, favoris, commandes, profil, lettre, demandes de conseil, brouillon, dernière commande, introduction vue) passent tous par le préfixe de la boutique. |
| Réglages, catalogue, thème | Chaque boutique a ses propres `config.js`, `data.js` et `theme.css`. Aucune page de la démo ne pointe hors de son dossier. |
| Modifier Comptoir (nom, couleur, bandeau, e-mail), puis reconstruire | Empreinte de tous les fichiers d'Aura identique avant et après. Retour à l'état initial vérifié. |
| Aura après les changements de scripts | Instantané des 11 pages, des cartes et des fiches identique avant et après. Les 11 pages générées sont identiques au commit précédent. |
| Parcours d'achat complet, Aura et Comptoir | Aura : lien vers son numéro, inchangé. Comptoir : lien sans destinataire et note « Démonstration… rien n'est envoyé ». Aucun message réellement envoyé (fenêtre WhatsApp interceptée). |
| `nouvelle_boutique.py` : 6 refus | Identifiant pris (Aura, démo, point de départ), identifiant invalide, dossier racine, nom manquant, dossier existant. Rien n'est écrit dans ces cas. |
| `nouvelle_boutique.py` : création | « Tissus de Ndeye » : 22 pages testées (11 × 2 largeurs). 0 erreur JS, 0 fichier manquant, 0 débordement. Logo « TD » généré, catégories propres, panier `essai-tissus-cart`. Aucun autre fichier du projet modifié (empreinte). Boutique d'essai supprimée ensuite. |
| Garde-fous de mise en service | Une boutique incomplète passée en service est refusée avec 13 messages précis : numéro vide, textes à rédiger, produits d'exemple, bandeau « en préparation », page À propos non rédigée. |
| Recherche de secrets dans les fichiers suivis par Git | Aucune clé, aucun jeton, aucun fichier `.env`, `._*` ou `.DS_Store`. `_archive/` n'est pas suivi. |
| Syntaxe des scripts modifiés | `node --check` : correcte. |

## 3. Problèmes trouvés

| # | Problème | Gravité | État |
|---|---|---|---|
| 1 | La démo Comptoir reprenait le **numéro WhatsApp réel d'Aura** : un commerçant qui testait la démo écrivait à Aura. | Haute | **Corrigé** : réglage `modeDemo`. Les liens n'ont plus de destinataire, et l'outil refuse un numéro en mode démonstration. |
| 2 | Une seule erreur de réglage provoquait 33 erreurs secondaires dans les gabarits, et la vraie cause était noyée. | Moyenne | **Corrigé** : une erreur, un message. |
| 3 | Rien n'empêchait de mettre en ligne une boutique avec des produits ou des textes d'exemple. | Moyenne | **Corrigé** : contrôle de mise en service (voir § 2). |
| 4 | Cinq liens WhatsApp étaient construits à la main dans trois scripts. Un changement de numéro ou de mode pouvait en oublier. | Faible | **Corrigé** : tous passent par `T.waLink`. |
| 5 | Pendant la correction n° 1, une apostrophe a cassé la page de commande. | — | Détecté par le test d'identité, **corrigé avant tout commit**. |
| 6 | Une adresse e-mail personnelle (Gmail) sert de contact public à Aura. Elle figure dans 7 fichiers suivis, dont le site lui-même et des notes de travail. Le dépôt GitHub est **public** (vérifié). L'adresse des commits est aussi visible. | Moyenne | **À décider** : adresse professionnelle pour la boutique ; dépôt privé ou non. |
| 7 | Aucune page Mentions légales, Conditions de vente ou Confidentialité. | Haute pour la vente | **À faire** (§ 5). |
| 8 | Le lien de carte de la page Contact contient, dans le HTML, les coordonnées d'Aura. Le script les remplace par celles de la boutique, sauf si JavaScript est désactivé. | Faible | À corriger lors d'un prochain lot. |
| 9 | Supabase, s'il était activé, serait chargé depuis un CDN externe (jsdelivr), contrairement à la règle « tout en local ». | Faible (inactif) | À traiter si les comptes en ligne sont activés. |

Rappel des questions déjà ouvertes pour Aura : 128 formats sans prix alors que les formats découverte sont mis en avant, mention « Prix de démonstration », affirmation d'authenticité, horaires à confirmer.

## 4. Sécurité et limites du système de commandes

**Ce qui est sûr aujourd'hui**
- Aucune donnée client n'est envoyée à un serveur : panier, favoris, commandes et profil restent dans le navigateur du client.
- Les formulaires ne transmettent rien en arrière-plan. La commande, la lettre d'information et la demande de conseil ouvrent WhatsApp ou la messagerie avec un message prêt, que le client envoie lui-même. Les textes affichés le disent.
- Aucun secret dans le dépôt. L'outil refuse une clé Supabase `service_role`.

**Limites, à présenter honnêtement au commerçant**
1. **Pas de base de commandes côté boutique.** Les commandes n'existent que dans le WhatsApp de la boutique et dans le navigateur du client. Il n'y a ni tableau de bord, ni historique, ni export.
2. **Prix non garantis.** Le total est calculé sur le téléphone du client et le message peut être modifié avant l'envoi. La boutique doit vérifier chaque prix.
3. **Pas de paiement en ligne.** Wave, Orange Money et le paiement à la livraison se règlent hors du site. Aucun paiement n'est vérifié par le site.
4. **Pas de stock.** Un produit épuisé reste commandable tant qu'il n'est pas retiré.
5. **Comptes clients locaux.** Sans Supabase, « Mon compte » ne suit pas le client d'un appareil à l'autre.
6. **Même domaine.** Deux boutiques sur le même domaine ont des données séparées par leur identifiant, mais partagent le stockage du navigateur. En production : **un domaine par boutique**.

**Ce qui nécessitera un serveur (backend) pour un usage commercial réel**

| Besoin | Pourquoi | Piste compatible avec le modèle |
|---|---|---|
| Enregistrer les commandes et les consulter | Tableau de bord, historique, suivi | Supabase (schéma `schema.sql` déjà prévu, à compléter par une colonne boutique, ou un projet par boutique) |
| Recalculer les prix côté serveur | Empêcher un total falsifié | Fonction serveur qui relit le catalogue |
| Paiement en ligne | Encaisser et confirmer automatiquement | Agrégateur de paiement local (Wave, Orange Money), avec un compte marchand par commerçant |
| Stock | Éviter de vendre un produit épuisé | Table de stock et décrément à la commande |
| Protection des formulaires | La table des commandes accepte aujourd'hui des insertions anonymes sans limite | Limite de débit, anti-robot |
| Notifications | Prévenir la boutique et le client | E-mail ou WhatsApp Business API |
| Données personnelles | Collecte de noms, téléphones et adresses dès qu'une base existe | Déclaration et politique de confidentialité, selon la loi sénégalaise sur les données personnelles |

## 5. Améliorations recommandées

**Avant de présenter le modèle à des commerçants**
1. Décider de l'adresse e-mail de contact d'Aura et de la visibilité du dépôt (problème n° 6).
2. Mettre la démo en ligne pour pouvoir la montrer : construire et publier `demos/comptoir` sur une adresse dédiée. **À votre accord.**
3. Préparer une fiche de présentation : ce que fait le modèle, ce qu'il ne fait pas (§ 4), et le contenu à fournir par le commerçant.

**Avant une première vente**
4. Ajouter les pages Mentions légales, Conditions de vente et Confidentialité au modèle, avec les champs à remplir dans `boutique.json`.
5. Écrire et tester la procédure de mise en ligne d'une boutique sur son propre domaine.
6. Corriger le lien de carte (n° 8) et revoir les derniers textes généraux des pages Contact et Panier.
7. Rédiger un contrat simple : périmètre, hébergement, maintenance, responsabilité des prix et des produits.

**Pour un usage commercial durable (backend)** : voir le tableau du § 4.

## 6. Procédure pour créer une nouvelle boutique

```
python tools/nouvelle_boutique.py --id ma-boutique --nom "Ma Boutique"
python tools/construire.py --boutique boutiques/ma-boutique
```

1. La première commande crée `boutiques/ma-boutique/` à partir de `modele/boutique-vierge/`, en mode démonstration.
2. Remplacer le logo, les couleurs, les produits, les prix, les coordonnées et la livraison. La liste des fichiers et des champs est dans `docs/creer-une-boutique.md`, § 2.
3. Relancer la construction après chaque modification. L'outil signale toute erreur sans rien écrire.
4. Pour la mise en service : `"modeDemo": false`. L'outil refuse tant qu'il reste un exemple ou un texte à rédiger.

Structure :

```
tools/nouvelle_boutique.py     commande de création
modele/boutique-vierge/        point de départ neutre (ne pas modifier pour un client)
boutiques/<id>/                une boutique par commerçant
  boutique/                    réglages, catalogue CSV, textes, thème
  assets/img/  img/produits/   logo, bannière, photos
  modele/pages/                pages propres (À propos)
  *.html, assets/js, assets/css  générés, non versionnés
demos/comptoir/                démonstration publique fictive
```

## 7. Estimation des travaux restants

Ce sont des ordres de grandeur, en jours de travail effectif. Ils dépendent des décisions ci-dessus.

| Étape | Travaux | Estimation |
|---|---|---|
| **Présentable en démonstration** | Décisions n° 6, mise en ligne de la démo, fiche de présentation | 1 à 2 jours |
| **Première vente « vitrine + WhatsApp »** | Pages légales dans le modèle, procédure de mise en ligne par domaine, corrections mineures, contrat type | 3 à 5 jours |
| Installation pour chaque commerçant | Saisie du catalogue, photos, textes, logo, mise en ligne (si le commerçant fournit son contenu) | 1 à 3 jours par boutique |
| **Version avec serveur** (optionnelle) | Commandes en base et tableau de bord, prix recalculés, stock | 8 à 15 jours |
| Paiement en ligne (optionnel) | Intégration d'un agrégateur et tests, hors délais d'ouverture des comptes marchands | 5 à 10 jours |

Le modèle actuel peut donc être **vendu comme site vitrine avec commande WhatsApp** après l'étape « Première vente ». Un site avec paiement et gestion des commandes en ligne demande la version avec serveur.

## 8. Fichiers de la phase

- `tools/nouvelle_boutique.py` (nouveau) ; `modele/boutique-vierge/` (nouveau) ;
- `tools/construire.py` : mode démonstration, contrôle de mise en service, fin de la cascade d'erreurs ;
- `assets/js/core.js`, `shell.js`, `pages/checkout.js`, `pages/contact.js` : liens WhatsApp centralisés et mode démonstration ;
- `demos/comptoir/boutique/boutique.json` : mode démonstration, numéro réel retiré ;
- `docs/creer-une-boutique.md` (nouveau), `docs/rapport-phase7.md` (ce rapport), `docs/demo-comptoir.md`, `boutique/LISEZMOI.md`, `_config.yml` (`boutiques/` non publié).
