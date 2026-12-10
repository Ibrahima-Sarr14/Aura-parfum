# Créer et personnaliser une boutique

Ce guide s'adresse à la personne qui installe le modèle pour un commerçant. Il faut savoir lancer une commande et ouvrir un fichier texte ou un fichier CSV dans Excel. Aucune connaissance en programmation n'est nécessaire.

Prérequis : Python 3 (sans module supplémentaire ; Pillow, s'il est installé, dessine un logo provisoire).

## 1. Créer la boutique

À la racine du projet :

```
python tools/nouvelle_boutique.py --id tissus-ndeye --nom "Tissus de Ndeye"
```

- `--id` : identifiant court en minuscules, chiffres et tirets. Il préfixe les données gardées dans le navigateur du client (panier, favoris, commandes). **Ne plus le changer après la mise en ligne** : les paniers en cours seraient perdus.
- `--nom` : le nom affiché de la boutique.
- `--dossier` (facultatif) : par défaut `boutiques/<id>`.

La commande :
1. refuse un identifiant déjà pris par une autre boutique du projet (Aura, la démo, le point de départ) ;
2. refuse un dossier qui existe déjà, ou la racine du projet : **elle ne modifie jamais une autre boutique** ;
3. copie le point de départ neutre `modele/boutique-vierge/` : 3 produits d'exemple, textes à rédiger, logo provisoire aux initiales ;
4. construit le site dans le dossier de la boutique.

La boutique démarre en **mode démonstration**. Un bandeau « Boutique en préparation » s'affiche en haut de chaque page, et WhatsApp s'ouvre sans destinataire : aucune commande de test n'arrive chez quelqu'un.

Après **chaque** modification d'un fichier de la boutique :

```
python tools/construire.py --boutique boutiques/tissus-ndeye
```

L'outil vérifie tout avant d'écrire. S'il trouve une erreur, il n'écrit rien et indique le fichier, la ligne et la correction attendue. Pour vérifier sans rien écrire, ajoutez `--verifier`.

Pour voir le site sur l'ordinateur :

```
python -m http.server 8765
```

puis ouvrez http://localhost:8765/boutiques/tissus-ndeye/index.html.

## 2. Ce que le commerçant peut changer, et où

Tous les chemins sont relatifs au dossier de la boutique (par exemple `boutiques/tissus-ndeye/`).

| Élément | Fichier | Champ(s) |
|---|---|---|
| Nom de la boutique | `boutique/boutique.json` | `brand` (nom affiché), `brandCaps` (en capitales, pour le logo dessiné). |
| Accroche | `boutique/boutique.json` | `tagline` (surtitre de l'accueil), `slogan` (phrase de l'accueil). |
| Logo | `assets/img/` + `boutique/theme.json` | Remplacez `logo-rond.png` (médaillon carré, 512 × 512), `logo-complet.png` (pied de page), `favicon-32.png`, `favicon-64.png`, `apple-touch-icon.png`, `partage.jpg` (1200 × 630). Les chemins sont dans `theme.json` → `images`. |
| Couleurs | `boutique/theme.json` | `couleurs` : `fond`, `texte`, `accent` (boutons, prix), `accentClair`, `accentSombre`, `surface`, `fondPhoto`, les gris. Format `#RRGGBB`. L'outil prévient si un texte devient peu lisible. |
| Polices | `boutique/theme.json` | `polices.titres` et `polices.texte` : `bodoni-moda`, `hanken-grotesk`, `serif-systeme` ou `sans-systeme`. |
| Bannière d'accueil | `assets/img/accueil.jpg` + `boutique.json` | `HERO_MODE` : `"image"` (photo fixe `theme.json` → `images.imageAccueil`), `"webgl"` (flacon 3D) ou `"video"`. Textes : `textes.json` → `accueil.heroLigne1`, `heroLigne2`, `heroBouton`. |
| Bandeau du haut | `boutique/boutique.json` | `bandeau` (texte libre). Sans `bandeau`, la barre affiche la livraison et le lien WhatsApp. |
| Produits | `boutique/catalogue.csv` | Une ligne par produit : `id`, `nom`, `marque`, `categorie`, `description`, `images`, `mise_en_avant`, `nouveau`, `details`. |
| Prix et formats | `boutique/variantes.csv` | Une ligne par format : `id_produit`, `format` (« 250 g », « Taille M »), `prix` (FCFA), `prix_promo`. Prix vide : « Prix bientôt », le format ne peut pas être acheté. |
| Catégories | `boutique/catalogue.csv` | Colonne `categorie`. Le filtre « Catégorie » de la boutique se remplit tout seul. |
| Photos des produits | `img/produits/` | Chemins dans la colonne `images` (plusieurs séparées par « \| »). |
| Coordonnées | `boutique/boutique.json` | `whatsapp` (chiffres, indicatif sans « + » : `221770000000`), `phone`, `phoneDisplay` (affiché), `email`, `address`, `area`, `city`, `hours`, `coords` (latitude, longitude pour la carte). |
| Livraison | `boutique/boutique.json` | `delivery` : une zone par bloc, avec `group` (nom), `fee` (frais en FCFA, `null` = « sur devis », `0` = « offerte »), `days` (délai `[min, max]` en jours), `cities` (villes proposées), `pickup: true` pour le retrait en boutique. |
| Moyens de paiement | `boutique/boutique.json` | `payments` : `label` et `hint` affichés. **Aucun paiement en ligne** : la boutique encaisse elle-même (voir § 4). |
| Rubriques | `boutique/boutique.json` | `modules` : `true` ou `false` pour huiles, marques, rituel, journal, compte, favoris, newsletter, intro, univers, decouverte. |
| Titres et textes | `boutique/textes.json` | Titre et description de chaque page, textes de l'accueil, vocabulaire (`mots`). |
| Page « À propos » | `modele/pages/maison.html` | Le texte de la page, à rédiger. |

Le détail de chaque champ est dans `boutique/LISEZMOI.md` (à la racine du projet).

## 3. Mettre la boutique en service

Quand tout est rempli, dans `boutique/boutique.json` :
- `"modeDemo": false` ;
- supprimez la ligne `bandeau` (ou mettez un texte réel) ;
- remplacez `siteUrl` par l'adresse réelle du site ;
- `demoPrices` : laissez `true` tant que les prix ne sont pas confirmés par la boutique (mention « Prix de démonstration, à confirmer » sur les fiches et dans le message WhatsApp), puis `false`.

L'outil **refuse** alors de construire tant qu'il reste :
- un produit d'exemple (`exemple-produit-…`) ;
- un texte « à renseigner », « à rédiger » ou « à remplacer », dans les réglages, les textes ou les pages propres ;
- un bandeau qui annonce une boutique fictive ou en préparation ;
- un numéro WhatsApp vide.

Chaque message donne le champ à corriger.

## 4. Limites à expliquer au commerçant

- **Commandes** : la commande est un message WhatsApp préparé par le site. Le client l'envoie, et la boutique confirme le prix, la disponibilité, le paiement et la livraison. Le site ne garde les commandes que dans le navigateur du client : la boutique n'a ni tableau de bord ni historique.
- **Paiement** : aucun paiement en ligne. Wave, Orange Money et le paiement à la livraison sont gérés directement entre la boutique et le client.
- **Prix** : le site calcule le total, mais le message part du téléphone du client et peut être modifié. La boutique doit toujours vérifier le prix avant d'encaisser.
- **Stocks** : non gérés. Un produit épuisé se retire du catalogue, ou on vide son prix.
- **Comptes clients** : sans Supabase (voir `LISEZMOI.md`), le « compte » est local au navigateur.

## 5. Publier

Rien n'est publié automatiquement. Chaque boutique est un site statique complet dans son dossier. Il peut être mis en ligne sur son propre domaine : GitHub Pages, Netlify, ou n'importe quel hébergeur de fichiers.

Il est recommandé de donner **un domaine par boutique**. Deux boutiques servies depuis le même domaine ont des données séparées par leur identifiant, mais partagent le même stockage du navigateur.
