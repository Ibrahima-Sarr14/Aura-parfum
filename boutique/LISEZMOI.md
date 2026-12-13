# Réglages de la boutique : `boutique.json`

C'est le fichier à modifier pour adapter la boutique. Le fichier `assets/js/config.js` est **généré** à partir de lui : ne le modifiez plus à la main.

Après chaque modification, lancez :

```
python tools/construire.py
```

L'outil vérifie les réglages, signale les erreurs en français, puis régénère `assets/js/config.js`. Pour vérifier sans rien écrire :

```
python tools/construire.py --verifier
```

Les clés qui commencent par `_` sont des notes : elles ne sont jamais copiées dans le site.

## Les pages sont générées

Les 11 pages `.html` à la racine du site sont **générées** à partir des gabarits de `modele/pages/`. Pour changer une page, modifiez son gabarit puis relancez l'outil. Une modification faite directement dans une page de la racine serait écrasée.

Dans un gabarit, `{{brand}}`, `{{city}}`, `{{siteUrl}}`, etc. sont remplacés par la valeur du champ correspondant de `boutique.json`. Un repère qui ne correspond à aucun champ arrête la construction avec un message d'erreur.

Les titres, accroches et le vocabulaire des scripts se règlent dans `textes.json` (voir plus bas). Les textes longs (histoire de la maison) restent dans les gabarits.

## Construire une autre boutique dans son propre dossier

```
python tools/construire.py --boutique demos/comptoir
```

L'outil lit alors `demos/comptoir/boutique/` (réglages, catalogue, textes, thème) et écrit le site complet dans `demos/comptoir/` : les 11 pages, `config.js`, `data.js`, `theme.css`, plus une copie des scripts, styles et polices communs du modèle. Les images de la boutique (`img/`, `assets/img/`) sont propres à son dossier.

Pour créer une nouvelle boutique à partir du point de départ neutre `modele/boutique-vierge/` : `python tools/nouvelle_boutique.py --id ma-boutique --nom "Ma Boutique"` (mode d'emploi complet : `docs/creer-une-boutique.md`).

**Mode démonstration** (`"modeDemo": true`) : les liens WhatsApp n'ont pas de destinataire et le champ `whatsapp` doit rester vide ; un `bandeau` est obligatoire. Quand `modeDemo` vaut `false`, l'outil refuse les produits `exemple-produit-…`, les textes « à renseigner / à rédiger / à remplacer » et un bandeau « fictive / en préparation ».

Une page peut être remplacée pour cette boutique seulement : un fichier `demos/comptoir/modele/pages/maison.html` est utilisé à la place du gabarit commun. Exemple complet : `demos/comptoir/` (voir `docs/demo-comptoir.md`).

## Le catalogue (fichiers CSV, ouvrables dans Excel)

Séparateur « ; », encodage UTF-8. Dans une cellule, les listes (notes, images) sont séparées par « | ». Les cases oui/non s'écrivent `oui` ou `non`. Une cellule vide veut dire « absent ».

Deux profils de catalogue existent, choisis par `catalogue.profil` dans `boutique.json` : `"parfum"` (par défaut, colonnes ci-dessous) et `"general"` (tout autre commerce, voir « Profil général » plus bas).

**`catalogue.csv`** : un produit par ligne.

| Colonne | Rôle |
|---|---|
| `id` | Identifiant unique : lettres minuscules sans accent, chiffres et tirets simples, sans tiret au début ou à la fin, 60 caractères au plus (ex. `lattafa-asad`). Il sert dans l'adresse de la fiche (`parfum.html?id=…`), le panier et les favoris : ne plus le changer après la mise en ligne. Un identifiant invalide ou en double bloque la construction, avec une proposition de correction. |
| `type` | `parfum` ou `huile`. |
| `nom`, `marque` | Nom du produit et marque. La marque doit exister dans `marques.csv`, sauf pour une fiche d'exemple. |
| `concentration`, `genre` | Genre : `homme`, `femme` ou `mixte`. |
| `annee`, `parfumeur` | Facultatifs. |
| `famille_detail`, `famille` | Famille détaillée (« Ambré floral ») et grande famille (« Oriental »), qui sert aux filtres. |
| `notes_tete`, `notes_coeur`, `notes_fond` | Notes olfactives, séparées par « \| ». |
| `sillage`, `tenue`, `tenue_peau` | Notes de 1 à 5, par demi-points (« 4,5 » accepté). `tenue_peau` concerne les huiles. |
| `images` | Chemins des photos (ex. `img/produits/x.webp`), séparés par « \| ». La première est la photo principale. |
| `description` | Texte de la fiche. |
| `mise_en_avant` | `oui` : produit mis en avant sur l'accueil. |
| `nouveau` | `oui` ou `non` pour forcer. Vide : automatique, « nouveau » si `annee` ≥ `catalogue.nouveauDepuis` (dans `boutique.json`). |
| `exemple` | `oui` : fiche d'exemple, avec un badge « Exemple » ; elle ne peut pas être ajoutée au panier. Avec `catalogue.exemples` à `false`, elle reste dans le fichier mais n'est pas publiée. |
| `fond_clair` | `oui` si la photo est un packshot sur fond clair : elle est alors affichée en entier, sans recadrage. Vide : détection automatique si Pillow est installé, sinon `non`. |
| `histoire`, `caractere` | Textes facultatifs de la fiche. Ne les remplir qu'avec des informations sûres. |

**`variantes.csv`** : un format par ligne (contenance et prix).

| Colonne | Rôle |
|---|---|
| `id_produit` | L'`id` du produit dans `catalogue.csv`. |
| `ml` | Contenance, nombre entier. |
| `prix` | En FCFA, nombre entier (`259000`, ou `259 000`). **Vide : « Prix bientôt », et le format ne peut pas être acheté.** |
| `prix_promo` | Facultatif ; doit être inférieur au prix. Il allume le badge promotion. |
| `decouverte` | `oui` pour un format découverte (10, 20, 30 ml…). |

### Profil général (`"catalogue": {"profil": "general"}`)

Pour une boutique qui ne vend pas de parfums. Pas de notes olfactives, de genre ni de concentration : les blocs correspondants disparaissent des fiches.

`catalogue.csv` : `id`, `nom`, `marque`, `categorie` (sert de filtre « Catégorie »), `description`, `images`, `mise_en_avant`, `nouveau` (`oui`/`non`), `exemple`, `fond_clair`, `details` (lignes « Nom : valeur » séparées par « | », affichées dans « Caractéristiques »).

`variantes.csv` : `id_produit`, `format` (texte libre : « 250 g », « Lot de 3 », « Taille M »), `prix`, `prix_promo`. L'ordre des lignes donne l'ordre des formats.

**`marques.csv`** : `nom`, `pays`, `annee`, `phrase`, `logo`, `logo2` (chemins d'images) et `sur_commande` (`oui` : marque sans référence en rayon, commandée à la demande).

**`articles.json`** : les articles du journal. Chaque article contient `id`, `kicker`, `title`, `date` (AAAA-MM-JJ), `reading` (minutes), `image`, `alt`, `excerpt`, `body` (liste de paragraphes) et, si besoin, `inline` (image dans l'article).

L'outil vérifie chaque ligne : identifiants en double, prix non numériques, promotion supérieure au prix, format en double, image introuvable, marque absente, etc. Les messages donnent le fichier, la ligne et la colonne.

## Modules (`boutique.json` → `modules`)

Chaque module vaut `true` (actif) ou `false`. S'il est absent, il est actif.

| Module | Ce qu'il contrôle |
|---|---|
| `huiles` | Lien « Huiles » du menu et section Huiles de l'accueil. |
| `marques` | Page Maisons (`maisons.html`) et ses liens. |
| `rituel` | Questionnaire Le Rituel (`rituel.html`), son lien et sa section sur l'accueil. |
| `journal` | Journal (`journal.html`), son lien et sa section sur l'accueil. |
| `compte` | Espace client (`compte.html`) : icône de l'en-tête, liens « Mon compte » et « Mes commandes ». |
| `favoris` | Cœurs « liste de désirs » sur les produits et onglet du compte. Nécessite `compte`. |
| `newsletter` | Inscription à la lettre en bas de l'accueil. |
| `intro` | Introduction animée (flacon) à la première visite. |
| `univers` | Section « univers » (genres) de l'accueil. |
| `decouverte` | Section et filtre des formats découverte. |

Un module désactivé :
- ses liens disparaissent du menu, du pied de page et des pages ;
- sa page, s'il en a une, est remplacée par une courte page « non disponible » qui renvoie vers l'accueil et n'est pas indexée par les moteurs de recherche ;
- son code reste dans le modèle : on le réactive en remettant `true`.

Désactiver `huiles` ne retire pas les huiles du catalogue : pour cela, retirez leurs lignes de `catalogue.csv`, ou, pour des fiches d'exemple, passez `catalogue.exemples` à `false`. À l'inverse, si aucune huile n'est publiée, le rayon Huiles est masqué automatiquement à la construction (un avertissement le signale) ; il réapparaît dès qu'une huile est ajoutée.

## Textes (`textes.json`)

Les textes de présentation se règlent dans `boutique/textes.json`, rangés par page :
- titre et description de chaque page (onglet, résultats de recherche, partage sur WhatsApp ou Facebook) ;
- sous `accueil`, les titres et surtitres des sections, les boutons, le texte de la carte « La boutique » et les deux lignes du logo dessiné ;
- sous `commun`, le texte alternatif de l'image de partage.

Un texte peut contenir des champs de `boutique.json` : `{{brand}}`, `{{city}}`, `{{area}}`, `{{address}}`… Le surtitre et la phrase de l'accueil viennent de `tagline` et `slogan`.

Les textes longs des pages La Maison, Contact et Le Rituel restent dans les gabarits (`modele/pages/`).

La section `mots` règle le vocabulaire utilisé par les scripts : « produit », « Contenance » ou « Format », « La Maison » ou « À propos » dans le menu, « Sélection Aura », libellés de recherche, etc. Une clé absente garde la valeur d'Aura. `{n}` et `{m}` sont remplacés par des nombres.

Le champ facultatif `bandeau` de `boutique.json` remplace le texte de la barre du haut (par exemple pour signaler un site de démonstration).

## Thème (`theme.json`)

L'apparence (couleurs, polices, logos) se règle dans `boutique/theme.json`. L'outil en tire `assets/css/theme.css`, chargé après les autres feuilles de style.

**`couleurs`** : toutes au format `#RRGGBB`.

| Champ | Rôle |
|---|---|
| `fond`, `texte` | Fond des pages et couleur du texte. |
| `accent`, `accentClair`, `accentSombre` | Couleur de la marque (boutons, prix, filets), son reflet (survols) et sa version sombre. |
| `surface` | Fond des cartes. `fondPhoto` : fond derrière les photos produits. |
| `gris90` … `gris03` | Nuances du texte secondaire (90 = le plus clair) jusqu'aux surfaces (03 = le plus proche du fond). |
| `erreur` | Messages d'erreur des formulaires. |
| `bronze`, `ambre`, `rosePoudre` | Couleurs d'appoint de certains décors. |
| `flacon`, `flaconBouchon` | Teinte du flacon 3D de l'intro. |

L'outil prévient si le texte ou l'accent sont peu lisibles sur le fond (seuils d'accessibilité WCAG).

**`polices`** : `titres` et `texte`, parmi `bodoni-moda`, `hanken-grotesk` (fichiers inclus dans `assets/fonts/`), `serif-systeme`, `sans-systeme` (polices de l'appareil). Aucune police n'est chargée depuis un service externe.

**`images`** : chemins des fichiers, qui doivent exister.

| Champ | Rôle |
|---|---|
| `logoRond` | Médaillon de l'en-tête et de l'écran de chargement (carré, 512 × 512 conseillé). |
| `logoComplet` | Logo entier du pied de page. |
| `favicon32`, `favicon64`, `appleTouch` | Icônes d'onglet et d'écran d'accueil du téléphone. |
| `imagePartage` | Image affichée quand un lien du site est partagé (1200 × 630). |

## Identité

| Champ | Rôle |
|---|---|
| `id` | Identifiant court de la boutique (minuscules, chiffres, tirets ; ex. `aura`). Le navigateur range le panier, les favoris et les commandes sous ce nom (`aura-cart`, `aura-wishlist`…) : deux boutiques publiées à la même adresse ne mélangent pas leurs paniers. **Ne plus le changer après la mise en ligne** : les clients perdraient leur panier et leurs favoris. |
| `brand` | Nom de la boutique, tel qu'il apparaît dans les textes et les messages WhatsApp. |
| `brandCaps` | Le même nom en capitales. |
| `slogan` | Phrase d'accroche. |
| `tagline` | Phrase courte du pied de page. |
| `siteUrl` | Adresse publique du site, **avec le `/` final**. Elle sert aux liens canoniques des fiches. Les balises de partage des pages HTML la reprennent encore en dur : elles seront générées au lot 4. |

## Accueil

| Champ | Rôle |
|---|---|
| `HERO_MODE` | Fond du haut de l'accueil. Avec `"webgl"` (par défaut), c'est le flacon 3D en temps réel. Avec `"video"`, c'est la boucle `assets/video/hero-aura.webm` ou `.mp4` ; si les vidéos manquent, le site revient au flacon 3D. Avec `"image"`, c'est l'image fixe `imageAccueil` du thème (obligatoire dans ce cas). |
| `introBottle` | *Facultatif.* Chemin d'une photo détourée du flacon pour l'introduction. Si ce champ est présent, la photo remplace le flacon 3D de l'introduction. |

## Comptes clients (Supabase)

| Champ | Rôle |
|---|---|
| `supabaseUrl`, `supabaseAnonKey` | Laissez vides pour un fonctionnement 100 % local : panier et favoris sont alors gardés dans le navigateur du visiteur. Pour brancher les comptes clients, indiquez l'URL du projet Supabase et sa clé publique « anon ». La sécurité repose sur les règles RLS de `schema.sql`, pas sur le secret de cette clé. **Ne mettez jamais ici la clé `service_role`.** |

## Contact

Ces champs sont la seule source du numéro et de l'adresse : pied de page, page contact, WhatsApp, commande.

| Champ | Rôle |
|---|---|
| `phone` | Numéro national, 9 chiffres, sans espaces. |
| `whatsapp` | Numéro au format international, chiffres seulement, sans `+` ni espaces (exemple : `221770000000`). |
| `phoneDisplay` | Le numéro tel qu'on l'affiche (exemple : `+221 77 000 00 00`). |
| `email` | Adresse e-mail publique de la boutique. |
| `address` | Adresse affichée. |
| `area` | Quartier seul : retrait en boutique, carte, accueil. |
| `city` | Ville, reprise dans les titres et descriptions des pages (« parfumerie à … »). |
| `hours` | Horaires d'ouverture. |
| `coords` | Latitude et longitude du point affiché sur la carte, par exemple `[14.76, -17.44]`. |

`_a_confirmer` liste les champs encore à vérifier. L'outil les rappelle à chaque construction ; retirez-les de la liste une fois confirmés.

## Honnêteté de l'affichage

| Champ | Rôle |
|---|---|
| `demoPrices` | `true` tant que les prix du catalogue ne sont pas les vrais tarifs. La mention « Prix de démonstration » apparaît alors sur la fiche produit, à la commande, dans le message WhatsApp et dans le pied de page. |
| `claims.authenticite` | À passer à `true` **seulement** si la boutique peut justifier « flacons authentiques », « circuits officiels » et « qualité garantie ». Avec `false`, une formulation neutre s'affiche à la place. |

## Catalogue

| Champ | Rôle |
|---|---|
| `catalogue.nouveauDepuis` | Année à partir de laquelle un produit est marqué « nouveau » automatiquement. Ce réglage sert à la construction ; il n'est pas copié dans le site. |
| `catalogue.exemples` | `true` (par défaut) : les fiches marquées `exemple` = `oui` sont publiées. `false` : elles restent dans `catalogue.csv` et `variantes.csv` mais ne sont pas publiées (ni boutique, ni recherche, ni fiche). |
| `catalogue.decouverte` | `true` (par défaut) : les formats marqués `decouverte` = `oui` dans `variantes.csv` sont publiés. `false` : ils restent dans `variantes.csv` mais ne sont pas publiés (ni pastilles sur la fiche, ni filtre « Format »). Sans format découverte publié, le module `decouverte` est masqué automatiquement (sections de l'accueil, de la boutique et phrase de la page Maison) ; un avertissement le signale. |

## Paiement

`payments` est la liste des moyens proposés à la commande. **Aucun paiement n'est encaissé sur le site** : le client choisit un moyen, puis la boutique confirme et envoie la demande de paiement.

| Champ | Rôle |
|---|---|
| `id` | Identifiant unique, en minuscules. |
| `label` | Nom affiché. |
| `hint` | Explication courte. |
| `pickupLabel` | *Facultatif.* Nom affiché en cas de retrait en boutique. |
| `senegalOnly` | *Facultatif.* `true` si ce moyen n'est proposé qu'au Sénégal. |
| `gateway` | Prévu pour un vrai prestataire de paiement plus tard. `null` = aucun. |

## Livraison

`delivery` est la liste des zones de livraison.

| Champ | Rôle |
|---|---|
| `group` | Nom de la zone. |
| `fee` | Frais en FCFA. `0` = gratuit ; `null` = sur devis. |
| `days` | Délai en jours ouvrés, minimum et maximum, par exemple `[1, 2]`. |
| `cities` | Villes proposées dans cette zone. |
| `pickup` | *Facultatif.* `true` pour le retrait en boutique. |
