# Architecture personnalisable (phase 3)

**Statut : proposition, rien n'est appliqué.** Le site Aura Parfum fonctionne exactement comme avant.

## 1. Objectif

Livrer à un nouveau marchand une boutique complète en ne modifiant que **ses propres informations** : identité, contact, couleurs, catalogue, photos, textes, livraison et paiement. Il ne doit pas avoir à toucher au code.

Aura Parfum reste la première démonstration et doit continuer de fonctionner à l'identique.

## 2. Principes retenus

1. **Rester un site statique.**
   - Le site reste en HTML, CSS et JavaScript, sans framework.
   - Toutes les bibliothèques restent locales.
   - Il s'héberge partout : GitHub Pages, un hébergement mutualisé ou une clé USB.
   - Aucun nouveau service ni nouvelle dépendance.
2. **Un seul outil de construction, en Python sans bibliothèque externe.**
   - Il remplace et étend l'actuel `data/build_data.py`, qui demande déjà Python.
   - Seule exception : Pillow, déjà utilisé de façon facultative pour les tailles d'image, qui reste facultatif.
3. **Les informations du marchand sont dans un seul dossier, séparé du moteur.**
   - On sait toujours ce qui appartient au client et ce qui appartient au modèle.
   - Une mise à jour du modèle n'écrase jamais les données du client.
4. **La première étape de migration ne change rien au site.**
   - Reconstruire Aura Parfum avec le nouvel outil doit redonner des fichiers identiques octet pour octet aux fichiers actuels.
   - C'est le test de non-régression principal : s'il échoue, on s'arrête.
   - Les corrections volontaires (lot 1 et lot 9) changent le rendu de façon délibérée : leur résultat devient la nouvelle référence pour les lots suivants.
5. **Honnêteté par défaut.**
   - Une fonction qui n'est pas réellement branchée n'apparaît pas, ou dit clairement ce qu'elle fait. Par exemple, un formulaire « envoyé » qui ne part nulle part est interdit.

## 3. Organisation des fichiers

```
boutique/                    ← LE SEUL DOSSIER QUE LE MARCHAND MODIFIE
  boutique.json              identité, contact, adresse, horaires, réseaux sociaux,
                             livraison, paiements, modules activés, SEO, devise
  theme.json                 couleurs, choix de police, logo, favicon, image de partage
  textes.json                textes des pages : accueil, à propos, FAQ, mentions
                             légales, CGV, confidentialité (vides tant qu'ils ne sont pas fournis)
  catalogue.csv              produits : une ligne par produit, ouvrable dans Excel
  variantes.csv              formats ou tailles et prix : une ligne par variante
  marques.csv                (facultatif) marques ou maisons
  journal/                   (facultatif) articles en Markdown
  images/                    photos produits, logo, visuels

modele/                      ← LE MOTEUR, identique pour tous les clients
  pages/*.html               gabarits des pages avec des repères {{boutique.nom}}, etc.
  profils/parfum.json        champs propres au parfum (notes, concentration, sillage…)
  profils/general.json       profil neutre (cosmétique, mode, épicerie fine…)

assets/                      CSS, JS et bibliothèques locales (inchangés pour l'essentiel)
tools/construire.py          valide boutique/ puis génère le site
```

**Fichiers générés** par `construire.py`, qu'on ne modifie jamais à la main :

- les 11 pages HTML à la racine ;
- `assets/js/config.js` ;
- `assets/js/data.js` ;
- `assets/css/theme.css` ;
- `sitemap.xml` et `robots.txt`.

Les pages générées restent à la racine : la publication sur GitHub Pages ne change pas.

## 4. Les briques

### 4.1 `boutique.json`, l'identité

Ce fichier reprend tout ce qui est aujourd'hui dans `config.js`, plus ce qui est écrit en dur dans les pages :

- nom, nom en capitales, slogan ;
- adresse du site, téléphone, WhatsApp, e-mail ;
- adresse, quartier, horaires, coordonnées GPS ;
- livraison, paiements, devise (`XOF`, affichage « 259 000 FCFA ») ;
- titre et description pour le référencement ;
- réseaux sociaux.

C'est aussi là que se trouve l'**identifiant de boutique** (`id: "aura"`). Il sert à préfixer les données gardées dans le navigateur (voir 4.6).

### 4.2 `theme.json`, l'apparence

- Les couleurs sont déjà centralisées dans `:root`, dans `app.css` : `--black`, `--gold`, `--gold-rgb`, etc. Le thème génère un `theme.css`, chargé après, qui ne remplace que ces variables. Les valeurs « rgb » utilisées par le canvas sont calculées automatiquement.
- Les polices se choisissent parmi 3 ou 4 paires livrées en local, sous licence libre (OFL). L'actuelle Bodoni Moda + Hanken Grotesk est l'une d'elles. Il n'y a jamais de police chargée depuis un service externe.
- Le logo, le favicon et l'image de partage sont des fichiers de `boutique/images/`.
- La couleur du flacon 3D (`--lacquer`) devient un réglage du thème. Le flacon reste sans texte ni logo.

### 4.3 Le catalogue en CSV

Le marchand remplit un tableur, ce qui est plus simple qu'un fichier Python.

- **`catalogue.csv`** : `id, nom, marque, categorie, genre, description, images, mise_en_avant, nouveau, statut`, plus les colonnes du profil métier.
- **`variantes.csv`** : `id_produit, libelle, prix, prix_promo, disponible`.
  - Un prix vide affiche « Prix bientôt » et la variante ne peut pas être achetée, comme aujourd'hui.
- **Le profil métier** dit quelles colonnes supplémentaires existent et comment les afficher.
  - **Parfum** : notes de tête, de cœur et de fond, concentration, famille, sillage, tenue, parfumeur, année.
  - **Général** : matière, contenance, conseils d'utilisation, composition.
  - La fiche produit n'affiche que les blocs dont les données existent. C'est déjà le cas des caractéristiques sans ligne vide.

Pour Aura, la migration consiste à exporter les données actuelles de `build_data.py` vers ces CSV. Le contenu reste le même et les prix aussi.

### 4.4 Les gabarits de pages

Aujourd'hui, environ 120 mentions « Aura », 56 « Dakar/Parcelles » et 32 adresses de site sont écrites en dur dans les 11 pages.

- Elles deviennent des repères, comme `{{boutique.nom}}` ou `{{boutique.url}}`, que l'outil remplace au moment de la construction.
- Le titre, les balises de partage (`og:`) et les données structurées sont donc justes dès le chargement, ce qui compte pour le référencement.
- Écarté : un remplacement par JavaScript au chargement. Le texte d'origine apparaîtrait un instant et les moteurs de recherche verraient le mauvais nom.
- Le vocabulaire « parfum » des textes généraux (« Trouvez votre parfum ») vient de `textes.json` ou du profil métier.

### 4.5 Les modules activables

Dans `boutique.json` :

```json
"modules": {
  "hero": "3d",            // "3d" | "video" | "image"
  "quiz": true,            // Rituel : profil parfum uniquement
  "journal": true,
  "marques": true,         // page Maisons
  "decouverte": true,      // formats 10/20/30 ml
  "compte": false,         // nécessite Supabase configuré
  "favoris": true,
  "newsletter": false
}
```

Un module désactivé fait disparaître son lien du menu et du pied de page, et sa page n'est pas générée. Aucun code n'est supprimé : le module reste dans le modèle.

### 4.6 Les données gardées dans le navigateur

Les clés actuelles sont `aura-cart`, `aura-wishlist`, `aura-orders`, etc. Deux démonstrations hébergées à la même adresse `github.io` mélangeraient donc leurs paniers.

- Les clés deviennent `{id}-cart`, `{id}-wishlist`, etc.
- Pour Aura, l'identifiant reste `aura` : les clés ne changent pas et les paniers existants sont conservés.

### 4.7 Commandes, formulaires et paiements : ce qui marche vraiment

| Niveau | Ce que le client obtient | Ce qu'il faut | État |
|---|---|---|---|
| 1 | La commande part sur WhatsApp, préremplie avec un numéro `AUR-…`. La boutique confirme et envoie la demande de paiement (Wave, Orange Money ou à la livraison). | Un numéro WhatsApp | **Fonctionne aujourd'hui** |
| 2 | Contact et newsletter reçus par le marchand | WhatsApp ou e-mail, ou un service de formulaires choisi par le marchand | Proposé. Aucun compte ne sera créé sans votre accord. |
| 3 | Comptes clients, historique des commandes, favoris synchronisés | Un projet Supabase du marchand (le schéma existe déjà) | Prévu, non branché |
| 4 | Paiement en ligne encaissé (Wave Business, PayDunya, CinetPay…) | Un compte marchand chez le prestataire, plus une petite fonction serveur pour vérifier le paiement | Hors du site statique ; à chiffrer à part |

**À corriger, priorité haute.** Les formulaires contact et newsletter affichent « Votre demande est enregistrée » alors que rien n'arrive au marchand. Au niveau 1, ils doivent ouvrir WhatsApp ou l'e-mail avec le message prérempli, ou être masqués.

**Les mentions de confiance passent en réglages désactivés par défaut** : « authentiques », « garantie », « circuits officiels ». Le marchand ne les active que s'il peut les justifier.

### 4.8 Ce qui est publié

GitHub Pages traite aujourd'hui le dépôt avec Jekyll, si bien que `memory.md`, `TODO.md`, `docs/` et `schema.sql` sont lisibles en ligne.

- Un fichier `_config.yml` avec une liste `exclude` suffit à ne plus les publier.
- Aucun réglage GitHub n'est à changer, et aucun fichier n'est supprimé.
- Les images de banque d'images de `img/HERO-IMG/`, dont les droits sont incertains, sont exclues de la même façon.

### 4.9 L'outil `construire.py`

1. **Valider** les données :
   - champs obligatoires et identifiants uniques ;
   - images présentes, prix numériques ou vides ;
   - numéro WhatsApp au bon format ;
   - TODO restants signalés.
   - Les erreurs sont écrites en français, avec la ligne du CSV en cause.
2. **Générer** les fichiers listés en section 3.
3. **Résumer** : nombre de produits, de variantes sans prix et de modules actifs, avec les avertissements.

Le mode `--verifier` valide sans rien écrire.

## 5. Livrer à un nouveau client

- Un dépôt « modèle » contient `modele/`, `assets/`, `tools/` et un dossier `boutique/` d'exemple.
- Chaque client reçoit une copie, avec un dossier `boutique/` à lui. Les améliorations du moteur se récupèrent par une simple fusion, car le client ne modifie jamais `modele/` ni `assets/`.
- **Contenu à fournir par le marchand** (jamais inventé) :
  - catalogue et prix ;
  - photos dont il détient les droits ;
  - mentions légales et CGV ;
  - politique de confidentialité (au Sénégal, loi 2008-12 sur les données personnelles et déclaration à la CDP si nécessaire).

## 6. Découpage proposé pour la phase 4

Chaque lot fait l'objet d'un commit séparé sur `ecommerce-template-evolution` et est testé avant de passer au suivant.

| Lot | Contenu | Test de sortie |
|---|---|---|
| 1 | Honnêteté : formulaires contact et newsletter (WhatsApp ou e-mail), mentions de confiance en option, format « 259 000 FCFA », option « Prix de démonstration » | Parcours contact, newsletter et commande à 360 px et sur ordinateur |
| 2 | `_config.yml` : ne plus publier les notes internes ni les images douteuses | Les fichiers listés ne sont plus servis en local avec Jekyll, ou après votre accord de mise en ligne |
| 3 | `boutique.json` et génération de `config.js` | `config.js` généré identique à l'actuel |
| 4 | Gabarits HTML et repères | Les 11 pages générées identiques aux actuelles |
| 5 | Catalogue CSV et profils | `data.js` généré identique à l'actuel |
| 6 | `theme.json` et `theme.css` | Rendu Aura inchangé, puis essai d'un second thème |
| 7 | Modules activables | Chaque module désactivé : aucun lien mort |
| 8 | Préfixe des clés de stockage | Panier existant conservé |
| 9 | Corrections de données validées en phase 2 (années, si vous les confirmez) | Fiches concernées |

En phase 6 : une seconde boutique fictive en profil « général », clairement marquée comme démonstration, pour prouver que le modèle n'est pas lié au parfum.

## 7. Ce qui ne change pas

- Le panier, le compte, la commande WhatsApp, la fiche produit, les animations et les transitions entre pages.
- Les bibliothèques locales (GSAP, Lenis, three.js).
- Les prix et le catalogue d'Aura, tant que vous ne validez pas de changement.
- L'hébergement GitHub Pages et l'adresse du site.

## 8. Décisions à prendre

1. Le catalogue en **CSV** (recommandé, s'ouvre dans Excel) ou en JSON.
2. **Une copie du dépôt par client** (recommandé) ou un seul dépôt contenant plusieurs boutiques.
3. Pour les formulaires au niveau 1 : **WhatsApp** (recommandé, cohérent avec la commande) ou e-mail.
