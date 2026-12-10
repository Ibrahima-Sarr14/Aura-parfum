# Phase 5 — Tests complets du modèle (Aura Parfum)

Date : 10 décembre 2026. Branche : `ecommerce-template-evolution`, après les lots 1 à 9.
Tests faits en local (serveur `localhost:8765`), dans le navigateur intégré (moteur Chromium).

## Résumé

| Domaine | Résultat |
|---|---|
| Outil de construction et fichiers | Réussi (1 avertissement ajouté, voir « Correction ») |
| Chargement : 59 adresses (11 pages, variantes, 44 fiches) | 0 erreur JavaScript, 0 fichier manquant |
| Liens internes, produits et articles cités, ancres | 0 lien mort |
| Affichage à 360, 768 et 1280 px (13 pages) | Aucun débordement horizontal |
| Parcours d'achat complet | Réussi |
| Compte client (local) | Réussi |
| Contact, lettre, Rituel, filtres, recherche, journal | Réussi |
| Accessibilité de base (11 pages) | Réussi |

## 1. Contrôles des fichiers

- `construire.py --verifier` : réglages valides, 17 fichiers générés à jour.
- Les 5 scripts Python se compilent. Les 4 fichiers JSON de `boutique/` sont valides.
- Toutes les images, polices et feuilles de style citées par les pages, le CSS et le JavaScript existent, ainsi que les 71 images du catalogue.
- Aucune ressource n'est chargée depuis un service externe. Les seuls liens externes sont WhatsApp (`wa.me`), l'adresse du site et un lien vers la carte OpenStreetMap (simple lien, rien n'est chargé).
- `_config.yml` exclut bien `boutique/`, `modele/`, `tools/`, `docs/` et `data/`.
- Aucun fichier parasite (`._*`, `.DS_Store`, `_archive/`) ni clé secrète n'est suivi par Git. Le mot `service_role` n'apparaît que dans le contrôle qui refuse ce type de clé.

**Correction** : le réglage `HERO_MODE: "video"` renvoie vers `assets/video/hero-aura.webm` et `.mp4`, qui n'existent pas. Aura utilise `webgl`, donc rien n'est visible, et le code se replie déjà sur l'animation 3D. L'outil affiche désormais un avertissement si `video` est choisi sans les fichiers.

## 2. Chargement des pages

59 adresses chargées : les 11 pages, 4 vues de la boutique (huiles, promotions, format 10 ml), un article du journal, une fiche inconnue et les 44 fiches produits.

- 0 erreur JavaScript, 0 fichier en erreur 404, aucune page vide.
- Fiche inconnue (`parfum.html?id=inexistant`) : message « Ce parfum n'est plus en rayon ou le lien est incomplet », avec un lien vers la boutique.
- Article inconnu : retour à la liste des articles.
- Seule erreur de console observée : « Transition was aborted… Page already revealed », propre au navigateur intégré et sans effet.

## 3. Affichage

- Sur 13 pages (dont une fiche parfum, une fiche d'huile d'exemple, un article, et le panier rempli) : aucun élément ne sort de l'écran à 360, 768 et 1280 px.
- Vérification à l'œil à 360 px : boutique, fiche Yara, commande. Le titre de la boutique apparaît après une courte animation d'entrée (environ 1 s).

## 4. Parcours d'achat (à 360 px)

| Étape | Résultat |
|---|---|
| Format 10 ml d'Aventus (sans prix) | « Prix bientôt », bouton désactivé |
| Yara 100 ml, quantité 2, ajout au panier | Panier : 2 × Yara, tiroir ouvert, compteur « 2 articles » |
| Page panier : − puis + | Quantité 1 puis 2, sous-total recalculé (16 500 puis 33 000 FCFA) |
| Commande, formulaire vide | 6 messages d'erreur (nom, téléphone, ville, quartier, adresse, paiement) ; curseur placé sur « Nom » |
| E-mail mal écrit | « Adresse e-mail incomplète… » |
| Formulaire rempli (données fictives), Dakar, Wave | Écran de vérification : 33 000 + 3 000 de livraison = 36 000 FCFA ; mention « Prix de démonstration… » |
| Confirmation | Message WhatsApp complet (articles, prix, livraison, total, mention de démonstration, coordonnées) vers le numéro de la boutique. L'ouverture de WhatsApp a été interceptée : **rien n'a été envoyé**. |
| Après confirmation | Panier vidé, commande enregistrée sur l'appareil, écran de remerciement avec « Rouvrir WhatsApp » |

Rappel honnête : la commande n'est pas payée en ligne. Elle part sous forme de message WhatsApp que le client doit envoyer ; la boutique confirme ensuite le prix et le paiement.

## 5. Compte client

- Onglet Commandes : la commande de test apparaît avec sa référence, sa date, son total et son statut « Envoyée sur WhatsApp — en attente de confirmation ».
- Onglet Coordonnées : enregistrement réussi (« Coordonnées enregistrées. »).
- La page indique « Tout reste sur cet appareil tant qu'aucun compte en ligne n'est ouvert » : c'est exact, Supabase n'est pas configuré.

## 6. Autres parcours

- **Boutique** : les filtres donnent les nombres attendus d'après le catalogue (huiles 4, femme 6, nouveautés 8, Creed 1, promotions 0, format 10 ml 40, tout 44). Le tri par prix croissant commence à 16 500 FCFA. Une recherche sans résultat affiche un message avec un lien WhatsApp.
- **Contact** : nom obligatoire, e-mail faux refusé (WhatsApp ne s'ouvre pas). Formulaire valide : message WhatsApp prérempli ; demande gardée sur l'appareil ; bouton e-mail prérempli.
- **Lettre** (accueil) : adresse vide refusée ; adresse valide : message WhatsApp d'inscription.
- **Rituel** : 3 parcours complets de 6 questions, 2 profils différents ; les 3 parfums proposés ont tous un prix et peuvent être ajoutés au panier.
- **Journal** : 4 articles listés, article ouvert avec son titre dans l'onglet.

## 7. Accessibilité de base

Sur les 11 pages : un seul titre principal (`h1`), toutes les images ont un texte alternatif, tous les boutons et liens visibles ont un nom, tous les champs ont une étiquette, aucun identifiant en double, langue déclarée, zone principale et lien d'évitement présents. Contraste sur le fond, calculé : texte 17,3:1, texte atténué 7,4:1, accent 8,2:1 (minimum WCAG 4,5:1 pour le texte).

## 8. Ce qui n'a pas été testé

- L'envoi réel d'un message WhatsApp, et donc la réception par la boutique.
- Les comptes en ligne (Supabase) : non configurés.
- De vrais téléphones, Safari (iPhone) et Firefox. Seul le moteur Chromium a été utilisé, avec des largeurs simulées.
- Un vrai lecteur d'écran, et la navigation complète au clavier.
- La fluidité de l'animation 3D de l'accueil sur un téléphone d'entrée de gamme.
- La construction du site par Jekyll et la version publiée sur GitHub Pages : rien n'a été déployé.

## 9. Points à décider avant une vente

1. **Formats découverte sans prix** : aucun des 40 formats de 10 ml (et 128 formats au total) n'a de prix. Ils s'affichent « Prix bientôt » et ne peuvent pas être achetés. Pourtant l'accueil, la boutique et le résultat du Rituel les mettent en avant. Il faut soit renseigner les prix (`variantes.csv`), soit désactiver ces mises en avant.
2. **Prix de démonstration** : la mention reste affichée tant que la boutique n'a pas confirmé ses prix.
3. **Authenticité** : la mention « Qualité garantie » reste masquée tant que la boutique ne peut pas la prouver.
4. **Horaires** : marqués « à confirmer » dans `boutique.json`. La carte « La boutique » de l'accueil a son propre texte d'horaires dans `textes.json` : il faut mettre les deux à jour ensemble.
5. **Mode vidéo de l'accueil** : il n'est disponible que si une boutique fournit ses vidéos.
