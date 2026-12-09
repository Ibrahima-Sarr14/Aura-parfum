# Design Plan — Maison monochrome, Dakar

> ## Mise à jour du 2026-12-09 (bis) — identité de mouvement « Encens & Or »
>
> **Palette validée : noir profond + or** (remplace la palette monochrome ci-dessous, qui est conservée pour l'historique).
>
> | Jeton | Valeur | Rôle |
> |---|---|---|
> | `--black` | `#0B0A08` | fond (= `--paper`, rôle « papier ») |
> | `--ivory` | `#F4EFE6` | texte (= `--ink`, rôle « encre ») — 17,3:1 |
> | `--gold` | `#C9A24B` | or du logo : boutons, filets, motifs — 8,3:1 sur noir |
> | `--gold-hi` | `#E6C97F` | reflets, surtitres, survols — 12,3:1 |
> | `--gold-rgb` / `--gold-hi-rgb` | `201,162,75` / `230,201,127` | dégradés et canvas |
> | `--gray-70 / 50 / 30` | `#D3CBBD / #A59D8E / #8A8376` | texte secondaire / atténué / indications (≥ 4,85:1) |
> | `--gray-08 / 03` | `#2B2721 / #171511` | filets / surfaces |
>
> Les jetons `--ink`, `--paper`, `--gray-*` gardent leur **rôle** (encre = texte, papier = fond) ; seules leurs valeurs ont été inversées. Les zones qui doivent rester noires ou claires quoi qu'il arrive (photos, pied de page, chargement, menu) utilisent `--black` / `--ivory`. Aucune couleur en dur dans fx.js, fx.css ni dans l'intro : tout vient des jetons.
>
> **Principe** : le mouvement révèle, guide ou fait désirer un produit — jamais gratuit. Luxe sobre, pas folklorique.
>
> 1. **Fumée d'encens dorée** (`assets/js/fx.js`, canvas 2D unique, `gsap.ticker`) — sprites en dégradé radial or pré-rendus, volutes en S, fondu d'entrée et de sortie, mélange additif. Accueil : la fumée monte derrière le flacon du hero et sous la légende ; elle suit le défilement (couplage 0,4) et ondule plus quand on défile vite (vitesse Lenis). Le canvas passe *dans* le hero épinglé (entre photo et légende) puis en fond de page (z-index −1, sous tout le contenu). Pages intérieures : version légère sous les titres. **Aucun canvas** sur panier, commande, contact, compte, rituel ; la fumée s'efface au-dessus des formulaires et des filtres.
> 2. **Relais de l'intro** : gouttelettes et voile de l'intro sont désormais or sur noir ; à la fin, le voile devient la fumée de fx.js (même centre, même échelle), qui révèle l'accueil.
> 3. **Poussière d'or** : grains scintillants qui flottent ; ils se regroupent en anneau tournant autour du flacon du hero (une fois), du flacon de la fiche (une fois, à son arrivée), de la carte survolée ou focalisée.
> 4. **Halo « aura »** des cartes : dégradé radial or + zoom 1,03 + filet d'or, au survol, au focus clavier, et sur écran tactile quand la carte est centrée. La carte reste un lien.
> 5. **Pyramide olfactive** : tête, cœur, fond se lèvent l'une après l'autre (flou → net, 0,5 s d'écart), filet d'or par note.
> 6. **Motifs tissés originaux** (losanges enchaînés, chevrons, zigzag double, triangles emboîtés), inspirés de la géométrie générale des tissus d'Afrique de l'Ouest, sans motif existant ni symbole. Filets sous les grands titres tracés au défilement (`pathLength=1`, dashoffset, ScrollTrigger scrub) ; coutures de section : voile à motif sous le contenu qui se déplie puis s'efface (≤ 0,75 s, une fois par section, pas sur mobile) ; boutons : couture pointillée d'or qui se trace depuis les coins au survol et au focus. 1 px à l'écran.
> 7. **Détails de marque** : « Dalal ak jàmm » dans l'intro, « Jërëjëf » sur la confirmation de commande (**à faire valider par un locuteur**) ; le marqueur du navigateur-labyrinthe devient un losange d'or qui luit.
>
> **Budget** : 60 i/s visées. Ordinateur (accueil) 46 volutes / 110 grains, pages intérieures 10 / 45, mobile 18 / 38, DPR plafonné à 2 (1,5 sur mobile). Coût mesuré d'une image : 0,16–0,43 ms. Qualité adaptative : sous 40 i/s les effets diminuent ; sous 26 i/s au minimum, ils s'arrêtent (dégradé statique). Pause quand l'onglet est caché. `prefers-reduced-motion` : aucun canvas, dégradé or statique, filets affichés tracés.
>
> **Hero 3D de l'accueil (2026-12-09)** : la séquence de 5 photos est remplacée par une scène Three.js en temps réel, sans vidéo ni abonnement. Mise en page : texte à gauche (≤ 48 %), scène à droite, jamais sous le texte ; en portrait, scène au-dessus de la légende. Flacon sans texte ni logo (verre bronze, jus ambré, col or, cristal taillé), ingrédients de la pyramide olfactive (rose, oud, ambre, vanille, orange, safran), ruban d'or, halo, auréole, poussière d'or, ombres de feuillage. Le mouvement sert à révéler le produit : gros plan sur le bouchon puis recul, rotation lente, défilement qui rapproche le flacon avant de l'effacer. Coût mesuré d'une image (émulation, GPU intégré) : 1920 px 8,4 ms · 1440 px 5,3 ms · 1024 px 5,2 ms · 768 px 9,4 ms · 390 px 3,4 ms. Poids : +11 Ko compressés (`hero3d.js`) + 1 Ko (feuillage) ; three.js +6 Ko compressés pour les nouvelles formes. `HERO_MODE` (`config.js`) permet de passer à une vidéo locale. Secours : poster + halo (sans WebGL, mouvement réduit, économie de données, sans JS).
>
> **Flacon 3D (intro, Three.js, modèle « Liquid Brun »)** : +138 Ko compressés, téléchargés seulement pendant l'intro de la 1re visite, jamais sur les autres pages. Rendu à la demande (≤ 1 image par image d'écran, dans le budget de 16 ms mesuré), laque et or opaques (pas de passe de transmission), DPR ≤ 2,5 (1,5 sur mobile). Secours : flacon SVG.

> **Mise à jour du 2026-12-09 — AURA PARFUM.** La marque devient **AURA PARFUM** (Parcelles Assainies, Dakar). La palette monochrome, le trait de 2 px, Bodoni Moda + Hanken Grotesk et le navigateur-labyrinthe sont **conservés tels quels**. Ce qui change :
>
> - **Logo** : même géométrie à angles droits ; le flacon devient vaporisateur (embout à gauche de la tête) et enferme un « A » tracé au trait de 7.
> - **Mouvement — un second « moment » dépensé une fois** : l'intro de l'accueil. Un flacon SVG (même vocabulaire que le logo) glisse depuis la droite en se redressant, s'incline vers l'écran, son bouton s'enfonce, et un nuage de gouttelettes (canvas 2D, sprite flou unique, 220 gouttes / 90 sur mobile) grossit vers le spectateur jusqu'à devenir un voile blanc ; le voile se dissipe sur l'accueil. Piloté au défilement (ScrollTrigger `scrub` sur ≈ 250 vh, 150 vh sur mobile), joué une seule fois par session, bouton « Passer », coupé en `prefers-reduced-motion`. Pendant l'intro le labyrinthe reste visible, atténué (sur grands écrans).
> - **Présentation des parfums** : univers numérotés 01–04 (filet noir de 2 px en tête, inversion noir/blanc au survol), grilles de cartes pour Découverte / Huiles / Promotions, badges rectangulaires (plein, filet, filet pointillé pour « Exemple »), réassurance en 4 colonnes avec pictogrammes à angles droits, bandeau fin noir en tête de page.
> - **Voix** : slogan « Révélez votre identité à travers des parfums qui marquent les esprits. » ; sous-titre « L'élégance d'une signature olfactive ».

> **Note du 2026-09-23.** Ce document date d’avant la mise en œuvre. La décision typographique a ensuite été revue : le site tourne sur **Bodoni Moda** (display) + **Hanken Grotesk** (corps) — l’« alternative si serif souhaité » envisagée plus bas a été retenue. Space Grotesk et Space Mono ne sont chargés par aucune page. Le reste du plan (monochrome, trait de 2 px, labyrinthe) est appliqué tel quel.

> Plan avant code (brief §5). Direction : monochrome strict, discipline, une seule signature structurelle tirée du logo-labyrinthe.

## Palette (verrouillée — 6 valeurs, zéro couleur)

| Token | Valeur | Usage |
|---|---|---|
| `--ink` | `#0A0A0A` | Texte principal ; fond des sections inversées |
| `--paper` | `#FAFAF7` | Fond principal |
| `--gray-90` | `#1A1A1A` | Aplats sombres secondaires, survols sur ink |
| `--gray-60` | `#6B6B6B` | Texte discret, méta, légendes |
| `--gray-30` | `#C4C4C4` | Désactivé, bordures sur ink |
| `--gray-10` | `#EDEDED` | Séparateurs sur paper, surfaces de repos |
| `--stroke` | `2px` | **Unité de trait** du logo — toute règle/bordure/diviseur du site |

Hiérarchie, chaleur et emphase viennent uniquement du **contraste, de l'échelle, de l'espace, du poids, de la texture et du mouvement**.

## Typographie (pairing non-défaut, auto-hébergeable)

Le logo n'a **aucune courbe** : traits uniformes, angles droits. La typo doit dialoguer avec cette géométrie plutôt que la contredire → on écarte le serif haute-couture attendu.

- **Display — `Space Grotesk`** (grotesque légèrement équarri, forte personnalité aux grandes tailles ; libre, self-host woff2). Aux dimensions hero, tracking serré → lecture *architecturale*, proche du monogramme.
- **Corps — `Hanken Grotesk`** (grotesque neutre et chaleureux ; libre). Donne de l'air au display sans lui voler la vedette.
- **Méta / prix — `Space Mono`** (chiffres tabulaires, esprit plan/plan technique ; libre). Renforce le registre « relevé d'architecte ».

Aucune de ces familles n'est dans la liste bannie (Cormorant, Playfair, EB Garamond, Libre Baskerville, Inter). Toutes libres → self-host + subset Latin, `font-display: swap`.

**Alternative si serif souhaité** : `Bodoni Moda` (Didone haute-contraste, registre musée) en display, contre `Space Grotesk` en corps — tension serif/grotesque, plus dramatique.

### Échelle
- Hero : `clamp(4rem, 11vw, 12rem)`, `line-height 0.9`, tracking `-0.03em`
- Titre section : `clamp(2.5rem, 5vw, 5rem)`, `-0.02em`
- Sous-titre : `1.5rem`
- Corps : `17px / 1.6`
- Méta : `12px / 1.4`, tracking `+0.16em`, capitales (Space Mono)

## Layout

Grille éditoriale asymétrique 12 col (6 tablette, 4 mobile), le trait `--stroke` du logo servant d'unité pour toutes les règles et cadres.

### Hero — option 1 (RETENUE) : le plan comme page
```
┌───────────────────────────────────────────────┐
│ ▓ navigateur-labyrinthe (bord gauche, vertical) │
│ ▓                                               │
│ ▓        AURA PARFUM                     [FR/EN][≡] │  ← wordmark discret
│ ▓                                               │
│ ▓   LA MÉMOIRE                                   │  ← display géant, aligné à gauche
│ ▓   D'UN DÉSIR.                                  │     (asymétrie : pas centré)
│ ▓                                               │
│ ▓                         Parfumerie — Dakar    │  ← méta mono, bas-droite
│ ▓   ────────────────────────────  (trait 2px)   │
└───────────────────────────────────────────────┘
```

### Hero — option 2 (écartée) : pyramide typographique
```
┌───────────────────────────────────────────────┐
│            T Ê T E                              │  ← display, très espacé
│          C  Œ  U  R                             │  ← plus resserré
│         F O N D.                                │  ← resserré, dense
└───────────────────────────────────────────────┘
```
Écartée comme hero (elle deviendra un motif sur la fiche produit), car elle n'ouvre pas sur le labyrinthe — la signature retenue.

### Section éditoriale (mur des maisons)
```
┌───────────────────────────────────────────────┐
│ ▓  Les maisons                                  │
│ ▓                                               │
│ ▓  Amouage  Byredo  Creed  Diptyque  Le Labo    │  ← paragraphe sans virgules,
│ ▓  Kurkdjian  Nishane  Roja  Tom Ford  Xerjoff  │     display, effet letterpress
│ ▓                          ┌──────────────────┐ │
│ ▓                          │ panneau au survol│ │  ← liste des parfums de la maison
│ ▓                          └──────────────────┘ │
└───────────────────────────────────────────────┘
```

## Signature (une seule) — **A. Le Navigateur-Labyrinthe** *(recommandée)*

Une ligne noire continue (trait `--stroke`, angles droits, comme le monogramme) court le long du bord gauche sur toute la hauteur du site. Au scroll, un **petit carré plein** avance le long du chemin et marque la « chambre » (section) où l'on se trouve ; chaque coude du tracé = une section. Ce n'est pas une scrollbar, c'est un **plan de sol**.

**Pourquoi cette Maison précisément** : le logo *est* un labyrinthe, et un parfum *est* un chemin (tête → cœur → fond) ; faire de la navigation un tracé à parcourir transforme le principe de la marque en geste d'interface. Aucune autre Maison de luxe n'a ce logo — la signature ne serait donc transposable à aucune autre.

Détail secondaire discret (facultatif, ne remplace pas la signature) : **densité = concentration** — le tracking des cartes se resserre de EDT → EDP → Extrait, encodant la métadonnée dans la forme.

## Mouvement (dépensé une fois)
- Lenis `lerp 0.08` (feutré ambiant).
- **Un** moment au chargement : le tracé du labyrinthe se dessine (stroke-dashoffset) une fois, puis le marqueur prend le relais au scroll. Jamais répété comme gadget.
- Reveals : `SplitText` mot-à-mot sur les **titres de section uniquement**, `0.9s expo.out`. Le corps *apparaît*, ne s'anime pas.
- Survols : soulignement filaire tiré depuis la gauche, 250ms. Rien d'autre (aucune couleur à transitionner).
- **Pas de curseur custom.** Pas de transition 3D. `prefers-reduced-motion` : tout coupé, y compris le tracé au chargement.

## Voix (extrait)
Casse phrase partout sauf wordmark et mur des maisons. Verbes exacts. Mots bannis proscrits (« découvrir », « expérience », « voyage », « curated », « élégant »…). Descriptions parfum : 2–3 phrases, présent, noms concrets avant adjectifs.
Hero FR : *« La mémoire d'un désir. »* — Thèse FR : *« Un parfum n'est pas un produit. C'est une décision que l'on porte sur la peau. »*
