# AURA PARFUM — Parfumerie · Dakar, Parcelles Assainies

> **Révélez votre identité à travers des parfums qui marquent les esprits.**
> *L'élégance d'une signature olfactive.*

Parfumerie **multi-marques** basée aux Parcelles Assainies, à Dakar (Sénégal). Site **vanilla, no-build** (HTML/CSS/JS), **noir profond + or** (« Encens & Or », couleur des images intacte), animé au GSAP + Lenis. Français principal, prix en **FCFA**. 

**v2 Complète** (2026-09-23) : 10 pages achevées, 44 images couleur, panier/checkout persistant, architecture modulaire JavaScript avec données embedées.

**v3 AURA PARFUM** (2026-12-09) : refonte de l'identité (l'ancien nom est remplacé partout), nouvelles coordonnées, intro animée « flacon qui vaporise », présentation des parfums par univers, formats découverte 10/20/30 ml, huiles parfumées (exemples provisoires). Ce qu'il reste à fournir (prix, huiles réelles, images) : **`TODO.md`**.

Direction design : `docs/design-plan.md` et `docs/critique.md`.

## Identité de mouvement « Encens & Or » (v3.1, 2026-12-09)

- **Palette noir + or** (validée) : fond `--black #0B0A08`, texte `--ivory`, or `--gold #C9A24B` (échantillonné sur le logo). Tous les textes ≥ 4,85:1 (WCAG AA). Détail : `docs/design-plan.md`.
- **`assets/js/fx.js`** (chargé en `defer` après `motion.js`, ~26 Ko) + **`assets/css/fx.css`** (~5 Ko) : fumée d'encens dorée et poussière d'or sur un canvas unique (`gsap.ticker`), relais avec l'intro, halo « aura » des cartes, pyramide olfactive qui se lève, motifs tissés originaux (filets tracés, coutures de section, cadres de boutons), marqueur doré du labyrinthe.
- **Réglages** : objet `FX` en tête de `fx.js` (nombre de particules par niveau, tailles, opacité, vitesse, couplage au défilement, seuils d'images/s, pages sans effet). En console : `AURA.fx.stats` (cadence, qualité), `AURA.fx.bench(300)` (coût d'une image en ms), `AURA.fx.setQuality(0.5)`.
- **Flacon 3D de l'intro (Three.js r187)** : `assets/js/bottle3d.js` (modèle du flacon « Liquid Brun » d'après la photo fournie : corps octogonal effilé en laque brune, socle, plaque et col en or, bouchon octogonal en résine, pierre carrée sertie, inscription dorée « AURA PARFUM » ; couleurs dans les jetons `--lacquer`, `--lacquer-cap`, `--gold*`) + `assets/vendor/three-aura.min.js` (Three.js réduit aux classes utiles : 553 Ko, 138 Ko compressés). Chargés **à la demande** par `home.js`, seulement quand l'intro joue (1re visite de la session) et que l'appareil s'y prête (WebGL, pas d'économie de données, mémoire ≥ 4 Go). Rendu à la demande (une image par changement de défilement ou de souris), contexte WebGL libéré à la fin de l'intro. Le flacon SVG reste en secours (pas de WebGL, perte du contexte, script bloqué, photo `introBottle` choisie dans `config.js`). Reconstruire le paquet : `tools/build-three.mjs` (voir l'en-tête du fichier).
- **Hero 3D de l'accueil (« signature scent »)** : `assets/js/hero3d.js` (≈ 36 Ko, 11 Ko compressés) + le même `three-aura.min.js` (576 Ko, 144 Ko compressés). Le hero n'a plus de diaporama : une seule scène, texte à gauche (≤ 48 % de la largeur, voile sombre pour le contraste), scène à droite (au-dessus du texte en portrait). Flacon procédural **sans texte ni logo** (verre bronze, jus ambré, col doré, bouchon en cristal taillé), six ingrédients flottants (rose, oud, ambre, vanille, orange, safran ; trois sur mobile), ruban d'or liquide, halo, auréole d'or, poussière d'or (300 / 80 grains), ombres de feuillage (`assets/img/hero-foliage.svg`, CSS soft-light). Mouvement : ouverture en gros plan sur le bouchon puis recul (4 s), rotation lente, parallaxe à la souris ; au défilement le flacon tourne, la caméra s'approche et la scène s'efface ; clic sur la scène : bruine dorée. Chargée après l'écran de chargement / l'intro, pause hors écran et onglet caché, DPR ≤ 1,5, qualité adaptative sous 40 i/s, `destroy()` libère tout. Réglages : objet `CFG` en tête de `hero3d.js` ; en console `AURA.hero3d.ctl.bench(60)` (ms par image).
- **`HERO_MODE`** (`assets/js/config.js`) : `'webgl'` (défaut, la scène 3D) ou `'video'`. **Passer à une vidéo plus tard** : déposer `assets/video/hero-aura.webm` et/ou `assets/video/hero-aura.mp4` (boucle muette, sans son) et mettre `HERO_MODE: 'video'`. Si aucun des deux fichiers n'est lisible, le site revient seul à la 3D.
- **Image de secours du hero** (`assets/img/hero-3d-poster.webp`, à générer) : affichée sans WebGL, en mouvement réduit, en économie de données et sans JavaScript ; jamais téléchargée quand la 3D tourne. Pour la créer : ouvrir l'accueil sur un ordinateur, attendre la fin de l'ouverture, taper `AURA.hero3d.ctl.poster()` dans la console, puis ranger le fichier téléchargé dans `assets/img/`. Tant qu'il manque, le halo et le fond bronze restent seuls.
- **Sécurité / accessibilité** : décoratif (`aria-hidden`, `pointer-events: none`, sous le texte), aucune ressource externe (CSP inchangée), aucun effet sur panier / commande / contact / compte / rituel, `prefers-reduced-motion` = dégradé statique, site complet sans JavaScript.

## Identité AURA PARFUM (v3)

| | |
|---|---|
| Nom | **Aura Parfum** (casse normale) · **AURA PARFUM** (logo, pied de page) |
| Slogan | Révélez votre identité à travers des parfums qui marquent les esprits. |
| Sous-titre | L'élégance d'une signature olfactive |
| Adresse | Parcelles Assainies, Dakar (GPS approximatif `14.76, -17.44`, à affiner) |
| Téléphone / WhatsApp | +221 78 852 35 26 · `221788523526` |
| Courriel | khalilsarr1408@gmail.com |
| Réseaux sociaux | aucun (retirés) ; commande par WhatsApp |

Toutes ces valeurs vivent dans **`assets/js/config.js`** (`window.AURA_CONFIG`) : nom, slogan, coordonnées, livraison, paiement. Espace de noms JS : `window.AURA` ; données : `window.AURA_DATA` ; stockage local : clés `aura-*` (`aura-cart`, `aura-wishlist`, `aura-orders`, `aura-profile`, `aura-newsletter`, `aura-consultations`, `aura-checkout-draft`, `aura-last-order`) ; session : `aura-intro-seen`.

Logo (`assets/logo.svg`, `assets/favicon.svg`, monogramme de `shell.js`) : même géométrie à angles droits que l'ancien monogramme — un flacon-vaporisateur (tête, embout, épaules) qui enferme un « A ».

### Intro animée (accueil)
- `assets/js/intro-gate.js` (chargé sans `defer` dans `<head>` d'index.html) pose `html.intro-on` **avant le premier affichage**, seulement : 1re visite de la session (`sessionStorage`), JavaScript actif, pas de `prefers-reduced-motion`. Sinon : accueil direct.
- `index.html` : `.intro-spacer` (≈ 250 vh, 150 vh sur mobile) + couche fixe `.intro` (flacon SVG, canvas de gouttelettes, voile). Sans la classe, les deux sont `display: none` (fallback sans JS).
- `assets/js/home.js` § 4.0 : timeline GSAP ScrollTrigger en `scrub` sur l'espaceur — le flacon entre par la droite et se redresse, s'incline, le bouton s'enfonce, le nuage jaillit (220 gouttes, 90 sur mobile, sprite flou unique), devient un voile blanc ; en bout de course l'espaceur est retiré, le défilement corrigé, puis le voile se dissipe sur l'accueil réel. Bouton « Passer » (et Échap) au clavier. Lenis conservé.
- Photo détourée possible : renseigner `introBottle: 'assets/img/aura-flacon.png'` dans `config.js`.

### Présentation des parfums
- Bandeau fin en haut de toutes les pages (livraison + lien WhatsApp), menu avec entrée **Huiles**.
- Accueil : hero (slogan) → **Nos univers** 01–04 (Pour Elle, Pour Lui, Unisexe, Sélection Aura) → **Les incontournables** → maisons → **Nouveautés** → **Promotions** (masquée tant qu'aucun prix promo) → **Découverte** → **Huiles parfumées** → réassurance 4 points + **Commander sur WhatsApp** → rituel, journal, boutique, lettre.
- Boutique : filtres Genre (Tous / Pour Elle / Pour Lui / Unisexe), **Type** (Parfums / Huiles), **Format** (10, 20, 30 ml, 50 ml et plus), **Rubrique** (Sélection Aura / Nouveautés / Promotions), Famille, Maison, prix max ; tri (sélection, nouveautés, prix croissant/décroissant, nom) ; compteur ; tout est synchronisé avec l'URL (`?genre=&type=&format=&vue=&famille=&maison=&prix=&tri=`).

### Formats découverte et huiles
- Chaque parfum a en plus **10, 20 et 30 ml** (`decouverte: true`), triés du plus petit au plus grand. Prix **non renseignés** (`price_xof: null`) → « Prix bientôt », ajout au panier désactivé, refusé aussi par `cart.js`. À remplir dans `DECOUVERTE_PRIX` de `data/build_data.py`.
- **Huiles** (`type: "huile"`) : 4 fiches **d'exemple** (`provisoire: true`, nom suffixé « (exemple) », badge « Exemple », formats 6 et 12 ml sans prix, non achetables), champ `skin_hold` (« tenue sur la peau ») mis en avant à la place du sillage. Visuel provisoire : `assets/img/huile-exemple.svg`.

## Lancer le site

### Mode HTTP (développement + file:// support)
Le site fonctionne **par double-clic** (`file://`) car les données sont embedées dans `assets/js/data.js`. Pour le développement avec hot-reload, un serveur reste recommandé :

```bash
cd projet-site-parfum
python -m http.server 8000
```

Puis <http://localhost:8000>.

### Mode file:// (double-clic direct)
Ouvrez simplement `index.html` en double-clic. Aucune dépendance HTTP, aucun CORS, aucun build requis.

## Parti pris

- **Monochrome** : 6 gris uniquement (`--ink #0A0A0A`, `--paper #FAFAF7`, `--gray-90/60/30/15/08/03`). Hiérarchie par contraste, échelle, espace, poids — **jamais par couleur**.
- **Couleur = images uniquement** : 44 photos produits + 25 logos + 7 ambianceshots en couleur pleine. Zéro filtre grayscale, zéro desaturation, zéro B&W — toutes les images existent, zéro placeholder.
- **Trait du logo** : `--stroke: 2px` unité de base pour toutes les règles, bordures, cadres (angles droits, zéro rayon).
- **Typographie** : Bodoni Moda (display, serif haute parfumerie) + Hanken Grotesk (corps, 300–600). Auto-hébergées en woff2 (`assets/fonts/`), zéro CDN.
- **Signature unique — Navigateur-Labyrinthe** : plan de sol 44×44px fixed left (angles droits); marqueur carré avance au scroll et mark section courante. Le logo est un labyrinthe, un parfum est un chemin.
- **Voix** : casse phrase, verbes exacts, aucun mot « marketing » usé (découvrir, expérience, élégant…).

## Les 10 pages

| Page | Route | Rôle |
|---|---|---|
| **Accueil** | `/index.html` | Intro flacon (1re visite), hero 3D (flacon, ingrédients, ruban d'or), univers, incontournables, maisons, nouveautés, promotions, découverte, huiles, réassurance, rituel, journal, visite, lettre |
| **Boutique** | `/boutique.html` | 40 parfums + 4 huiles d'exemple, filtres genre/type/format/rubrique/famille/maison/prix, tri 5 modes, compteur, URL-synced, section Découverte |
| **Parfum** | `/parfum.html?id=` | Page dédiée (jamais une modale) : galerie sticky, pyramide, sillage/tenue, tailles, panier, wishlist, similaires |
| **Maisons** | `/maisons.html` | Annuaire 25 maisons, en-rayon + commande-spéciale |
| **Rituel** | `/rituel.html` | Quiz 6 questions → profil + 3 produits recommandés |
| **Journal** | `/journal.html?a=` | Articles (liste ou détail), héros, corps, drop-cap, média inline |
| **La Maison** | `/maison.html` | Narration 5 chapitres (alternance img/texte), mission, valeurs |
| **Contact** | `/contact.html` | Formulaire RDV, infos (tel/horaires/coordonnées), carte SVG monochrome |
| **Panier** | `/panier.html` | Produits, quantités, checkout (livraison + paiement), commande → WhatsApp |
| **Compte** | `/compte.html` | Authentification, commandes, wishlist, profil (localStorage-synced) |

Page interne, hors menu et non indexée : **`/administration.html`**. Elle est réservée aux administrateurs déclarés dans `admin_users`, avec double authentification obligatoire (TOTP, session `aal2`). Aujourd'hui, elle ne traite que les **demandes de disponibilité** : liste paginée, filtres, recherche, acceptation et annulation. La gestion des commandes ordinaires n'y est pas encore (voir « État du backend »).

## Stack & Architecture

```
assets/
  css/
    app.css         (1200+ lignes) — design system : tokens, base, layout, components, utilities
                    @layer reset, tokens, base, layout, components, utilities
                    6 gris + spacing scale + ombres + transitions standard
    home.css        (400 lignes) — hero scrub, bento, marquee, rail, ritual, journal, footer
    pages.css       (500 lignes) — internal pages (filters, catalog, quiz, articles, contact, account, checkout)
    admin.css       — page d'administration (administration.html)
  
  js/
    config.js       (60 lignes) — Supabase keys (empty = localStorage only), WhatsApp, coords, delivery zones
    data.js         (35KB, généré) — window.AURA_DATA (parfums, maisons, articles), fallback fetch
    core.js         (100 lignes) — T.fmt (FCFA), T.esc (XSS), T.ls (localStorage safe), T.toast, T.trapFocus
    api.js          (200 lignes) — T.api.saveOrder, .saveNewsletter, .auth.*, .wishlist.*, localStorage-first
    product.js      (150 lignes) — T.card (la carte EST un lien), T.detail, T.related, liste de désirs
    cart.js         (500+ lignes) — panier (add/remove/qty), drawer, checkout form, validation, confirmation
    motion.js       (200 lignes) — Lenis init, GSAP plugins, splitTitles, batchCards, clips, marquees
    shell.js        (300 lignes) — header/menu/footer/loader/labyrinthe injectés sur 10 pages
    home.js         (300 lignes) — hero timeline, featured bento, marquee, rail momentum, newsletter
    
    pages/
      boutique.js   (100 lignes) — filtres, tri, URL-sync state
      parfum.js     (30 lignes) — charge ?id, rend detail + related
      maisons.js    (40 lignes) — en-rayon (triées par count) + commande-spéciale
      rituel.js     (350 lignes) — 6 questions, scoring, lexicon matching, recommandations
      journal.js    (50 lignes) — liste articles ou article detail (?a=id)
      contact.js    (150 lignes) — formulaire, validation, liens WhatsApp, carte SVG statique
      panier.js     (10 lignes) — T.cart.mountPage()
      checkout.js   (400 lignes) — commande : coordonnées, livraison, paiement, confirmation, message WhatsApp
      compte.js     (150 lignes) — tabs auth/commandes/souhaits/profil, localStorage sync
      administration.js — connexion, second facteur TOTP, demandes de disponibilité (liste, acceptation, annulation)

supabase/
  migrations/       — 15 migrations : catalogue, stock, clients, commandes, sécurité (RLS, droits minimaux), réservations, create_order, protection (plafonds de stock, double authentification des administrateurs, anonymisation), anti-abus des demandes de disponibilité, colonnes internes des commandes illisibles par le site, index de conservation, réponses limitées des fonctions d'administration
  functions/create-order/ — fonction serveur : seule voie de création des commandes (prix et totaux recalculés en base)
  seed.sql          — import du catalogue
  verifier_projet.sql — contrôle en lecture seule d'un projet après migration
  tests/            — tests locaux, serveur de test, kit de tests distants

data/
  build_data.py     (500+ lignes) — master script, génère data.js + JSON humains
  parfums.json      (généré) — 40 parfums avec images, notes, prix
  maisons.json      (généré) — 25 maisons avec logos, pays, années, phrases
  articles.json     (généré) — 4 articles avec héros, contenu, médias inline

img/
  produits/         (44 images) — flacons couleur, 3:4 ratio
  maisons/          (25 images) — logos (ou fallback photo de flacon)
  HERO-IMG/         (5 images 1920px + variantes 800/1280) — ancienne séquence du hero, plus affichée depuis le hero 3D (conservée), originaux 2K dans _archive/img/hero-2k/
  HERO-SECTION/     (9 images) — ambiance, chapitres de La Maison, médias du journal
  _archive/         (10 fichiers) — doublons, placeholder, maquettes (conservés)

*.html (10 pages)
  <script defer src="assets/js/config.js"></script>  <!-- charge avant data.js -->
  <script defer src="assets/js/data.js"></script>    <!-- loads window.AURA_DATA -->
  <script defer src="assets/js/core.js"></script>    <!-- T.fmt, T.esc, T.ls -->
  <script defer src="assets/js/api.js"></script>     <!-- T.api.* -->
  <script defer src="assets/js/shell.js"></script>   <!-- chrome injection -->
  <script defer src="assets/js/product.js"></script> <!-- T.card, T.detail -->
  <script defer src="assets/js/cart.js"></script>    <!-- T.cart.* -->
  <script defer src="assets/js/motion.js"></script>  <!-- Lenis, GSAP setup -->
  <script defer src="assets/js/home.js"></script>    <!-- ou pages/*.js pour autres pages -->

docs/
  design-plan.md    — direction artistique & décisions
  critique.md       — rétrospective du virage design
```

### État du backend (2026-12-15)

Le backend Supabase est **écrit et testé localement, mais jamais mis en service** : aucun projet Supabase n'existe, aucune migration n'a été appliquée à distance. Tant que les clés de `config.js` sont vides, le site fonctionne en localStorage et par WhatsApp.

Les tests ont trois niveaux, qui ne prouvent pas la même chose :

| Niveau | Ce qui est testé | État |
|---|---|---|
| PGlite (PostgreSQL 19 en WebAssembly, une seule connexion) | les 15 migrations, 428 tests SQL, la vraie fonction `create-order` derrière une passerelle qui imite PostgREST et Supabase Auth | exécuté, réussi |
| PostgreSQL réel | migrations 1 à 11 sur PostgreSQL 17.12 (phase antérieure) ; scénarios de concurrence `concurrence.mjs` | migrations 12 à 15 et concurrence de la migration 12 : **non exécutés** (aucun PostgreSQL installé) |
| Supabase réel | kit `supabase/tests/distant/` | **jamais exécuté** |

Ce qui existe :
- création des commandes par la seule fonction serveur `create-order` ;
- RLS et droits minimaux ; colonnes internes des commandes illisibles par le site ;
- réservations de stock ; demandes de disponibilité au-delà des plafonds ;
- page d'administration des demandes avec double authentification.

Ce qui **n'existe pas encore** :
- **aucune notification** (ni e-mail, ni SMS, ni WhatsApp automatique) : une nouvelle commande ou demande n'est vue qu'en ouvrant l'administration ;
- **aucun écran pour les commandes ordinaires** : confirmation, livraison, paiement et frais de livraison se gèrent par les fonctions SQL `admin_*`, pas par la page ;
- **aucune planification** : `pg_cron` n'est pas configuré. La libération des réservations expirées et la purge des empreintes (au-delà de 7 jours) ne s'exécutent qu'à chaque nouvelle commande ou à la main ;
- `supabase/config.toml` n'est pas fourni (voir `docs/supabase-mise-en-service.md`) : la fonction doit être déployée avec `--no-verify-jwt`.

### Flux de données

1. **Page charge** → `config.js` → `data.js` (ou fetch si HTTP) → `window.AURA_DATA` global.
2. **Script module** (boutique.js, rituel.js, etc.) récupère `T` et accède aux parfums/maisons/articles.
3. **Panier** : `T.cart.add(id, ml, qty)` → `localStorage('aura-cart')` → persiste cross-tab (storage event).
4. **Formulaires** : localStorage-first (`T.api.saveOrder`), async vers Supabase si clés présentes.
5. **Chrome** : `shell.js` injecte header/menu/footer/loader/labyrinthe sur toutes les pages.

## UX Avancée

- ✅ **Panier persistant** : localStorage cross-tab (storage event listener).
- ✅ **Page produit dédiée** : `parfum.html?id=…` ; les anciens liens `?parfum=id` y sont redirigés.
- ✅ **Wishlist** : toggle [data-wish], aria-pressed, événement cart:change.
- ✅ **Sticky filters** (boutique), **sticky gallery** (parfum), **sticky drawer** (panier).
- ✅ **Focus trap** (menu/modal/drawer), **keyboard escape**, **scroll lock stacked**.
- ✅ **Delivery ETA** : calcul jours ouvrés, affichage sur confirmation.
- ✅ **Payment conditional UX** : champs différents par méthode (SMS, virement, carte, etc.).
- ✅ **Newsletter** : validation email, save `localStorage`, async Supabase.

## Images & Contenu

- ✅ **44 images produits** : couleur pleine, ratio 3:4, lazy-loading + dimensions déclarées.
- ✅ **25 logos maisons** : contraste monochrome, ou fallback à photo de flacon si manquant.
- ✅ **9 images d’ambiance** (`img/HERO-SECTION/`) + **5 images de hero** (`img/HERO-IMG/`), toutes en couleur.
- ✅ **Zéro orphelins** : chaque produit/article a son image, zéro placeholder, zéro broken links.
- ✅ **Zéro grayscale** : vérifié via grep, toutes les images en couleur native.

## Accessibilité & Performance

- **WCAG AA** : contraste ≥ 15:1 par construction monochrome (noir/blanc).
- **Focus visibles** : `2px` inversé selon fond (noir → white outline, blanc → black outline).
- **Navigation clavier** : tous les boutons, inputs, liens tabulables; menu/modal trap focus.
- **Labyrinthe** : `aria-hidden` (aide visuelle, pas unique moyen — menu accessible au clavier).
- **Images** : lazy-loading, dimensions déclarées, `decoding="async"`.
- **Réduction mouvement** : `prefers-reduced-motion:reduce` → tous anims 0.01ms ou cachées.
- **Motion** : dépensé une fois (philosophie Apple) — Lenis smooth scroll, pas de parallaxe gratuit.

## Données & Modèles

### Produit (40 parfums + 4 huiles d'exemple, dans `parfums`)
```javascript
{
  id, name, maison, gender (homme/femme/mixte), famille, family, concentration,
  type: "parfum" | "huile",
  provisoire (bool — fiche d'exemple, jamais achetable),
  sizes: [{ ml, price_xof (number | null), decouverte (bool), promo_xof? }],   // triées par ml
  images: ["img/produits/..."],
  notes: { top, heart, base },
  sillage, longevity (1–5, parfums) · skin_hold (1–5, huiles),
  featured (bool = « Sélection Aura »), nouveau (bool), promo (bool), year, perfumer
}
```
Helpers (`core.js`) : `T.priceOf(size)`, `T.buyable(p, size)`, `T.priceFrom(p)` (null si aucun prix), `T.defaultSize(p)`, `T.parfums()`, `T.huiles()`, `T.waLink(texte)`. `T.fmt(null)` affiche « Prix bientôt », jamais « NaN ».

### Maison (25 totaux)
```javascript
{
  name, logo ("img/maisons/..."), pays, annee, phrase,
  on_order (bool)
}
```

### Article (4 totaux)
```javascript
{
  id, title, kicker, date, reading (min), excerpt,
  image ("img/produits/..." ou "img/HERO-SECTION/..."), alt,
  body: ["paragraphe 1", ...],
  inline: { image, alt, caption }
}
```

## À remplacer pour la prod

- **Voir `TODO.md`** : prix des formats découverte et des huiles, huiles réelles à la place des exemples, images à fournir, GPS exact, horaires à confirmer.
- **Numéro de la boutique** : `788523526` (WhatsApp `221788523526`), défini uniquement dans `assets/js/config.js`.
- **Prix FCFA** : indicatifs (EUR × 656 arrondi) → tarifs réels via `build_data.py`.
- **Images produit** : actuellement couleur, de qualité. Remplacer par visuels sous licence réelle si besoin.
- **Supabase** : le backend utilise les **migrations** de `supabase/migrations/` (appliquées avec `supabase db push`), le catalogue `supabase/seed.sql` et la fonction serveur `create-order`. Procédure complète, phase par phase et sur autorisation : **`docs/supabase-mise-en-service.md`** (architecture : `docs/backend.md`). L'ancien `schema.sql` (insertion directe des commandes par le navigateur) est retiré du dépôt et ne doit jamais être exécuté.
- **Fonts** : déjà auto-hébergées (woff2 latin dans `assets/fonts/`).
- **Paiement** : Wave / Orange Money API à câbler, webhooks vers email/SMS vendor.
- **Bilingue FR/EN** : routes dupliquées (`/en/index.html`) + data i18n + toggle lang.

## Écarts assumés vs brief initial

- ✅ Pas de Vite/bundler : vanilla, code prêt à brancher un back sans refactor.
- ✅ Supabase optionnel : migrations fournies (`supabase/migrations/`), clés vides = localStorage seul.
- ✅ Pas de vrai paiement : parcours de commande conçu, paiement réglé hors ligne (Wave / Orange Money). Le backend Supabase est écrit mais pas en service : sans clés, les formulaires restent en localStorage.
- ✅ Carte contact en SVG stylisé monochrome (pas de Mapbox/Google Maps).

## Ouverture & Pérennité

Le site est **autonome** : données embarquées, zéro dépendance réseau au chargement (GSAP, Lenis et polices en local) ; seul le client Supabase est chargé à la demande si les clés sont renseignées. Tous les scripts passent `node --check` (syntaxe valide). Prêt pour :
- ✅ Supabase (auth + RLS) : code et tests locaux prêts, mise en service à faire (`docs/supabase-mise-en-service.md`).
- ✅ Paiement (Wave / Orange Money).
- ✅ i18n FR/EN.
- ✅ Self-host (fonts woff2, asset CDN).
- ✅ Analytics (Plausible / Fathom).

**Prochains pas** (roadmap) : mise en route Supabase, photos sous licence, audit A11y formel, CI/CD, analytics.
