# TODO — AURA PARFUM : ce qu'il reste à fournir

Généré à la refonte du 2026-12-09. Après **toute** modification de `data/build_data.py`, relancez :

```powershell
python data/build_data.py
```

(cela régénère `data/parfums.json`, `data/maisons.json`, `data/articles.json` et `assets/js/data.js` — le site marche ensuite aussi en double-cliquant sur `index.html`).

---

## 1. Prix à renseigner

Aucun prix n'a été inventé : tant qu'un prix vaut `None`, le site affiche « Prix bientôt » et le bouton d'ajout au panier reste désactivé.

### 1.1 Formats découverte (10, 20 et 30 ml) — 40 parfums × 3 = 120 prix

Fichier : **`data/build_data.py`**, dictionnaire `DECOUVERTE_PRIX` (cherchez `TODO PRIX`). Format :

```python
DECOUVERTE_PRIX = {
    "lattafa-yara": {10: 5000, 20: 8000, 30: 11000},   # exemple de syntaxe, pas un vrai prix
    # ...
}
```

Vous pouvez ne renseigner que certains formats : les autres restent « Prix bientôt ».

| id (clé à utiliser) | Parfum | Maison | Formats sans prix |
|---|---|---|---|
| `mfk-baccarat-rouge-540-extrait` | Baccarat Rouge 540 Extrait | Maison Francis Kurkdjian | 10 · 20 · 30 ml |
| `mfk-grand-soir` | Grand Soir | Maison Francis Kurkdjian | 10 · 20 · 30 ml |
| `mfk-oud-satin-mood` | Oud Satin Mood | Maison Francis Kurkdjian | 10 · 20 · 30 ml |
| `amouage-reflection-man` | Reflection Man | Amouage | 10 · 20 · 30 ml |
| `xerjoff-naxos` | Naxos | Xerjoff | 10 · 20 · 30 ml |
| `xerjoff-erba-pura` | Erba Pura | Xerjoff | 10 · 20 · 30 ml |
| `pdm-layton` | Layton | Parfums de Marly | 10 · 20 · 30 ml |
| `pdm-delina-exclusif` | Delina Exclusif | Parfums de Marly | 10 · 20 · 30 ml |
| `pdm-herod` | Herod | Parfums de Marly | 10 · 20 · 30 ml |
| `nishane-hacivat` | Hacivat | Nishane | 10 · 20 · 30 ml |
| `initio-oud-for-greatness` | Oud for Greatness | Initio | 10 · 20 · 30 ml |
| `byredo-bal-dafrique` | Bal d'Afrique | Byredo | 10 · 20 · 30 ml |
| `byredo-gypsy-water` | Gypsy Water | Byredo | 10 · 20 · 30 ml |
| `diptyque-philosykos` | Philosykos | Diptyque | 10 · 20 · 30 ml |
| `dior-sauvage-edp` | Sauvage | Dior | 10 · 20 · 30 ml |
| `chanel-bleu-edp` | Bleu de Chanel | Chanel | 10 · 20 · 30 ml |
| `chanel-bleu-parfum` | Bleu de Chanel Parfum | Chanel | 10 · 20 · 30 ml |
| `guerlain-shalimar-lessence` | Shalimar L'Essence | Guerlain | 10 · 20 · 30 ml |
| `hermes-terre-dhermes` | Terre d'Hermès | Hermès | 10 · 20 · 30 ml |
| `tomford-oud-wood` | Oud Wood | Tom Ford | 10 · 20 · 30 ml |
| `tomford-tobacco-vanille` | Tobacco Vanille | Tom Ford | 10 · 20 · 30 ml |
| `creed-aventus` | Aventus | Creed | 10 · 20 · 30 ml |
| `roja-elysium` | Elysium Pour Homme | Roja Parfums | 10 · 20 · 30 ml |
| `versace-eros-flame` | Eros Flame | Versace | 10 · 20 · 30 ml |
| `ysl-libre-le-parfum` | Libre Le Parfum | Yves Saint Laurent | 10 · 20 · 30 ml |
| `armani-swy-powerfully` | Stronger With You Powerfully | Emporio Armani | 10 · 20 · 30 ml |
| `armani-swy-absolutely` | Stronger With You Absolutely | Emporio Armani | 10 · 20 · 30 ml |
| `rasasi-hawas-ice` | Hawas Ice | Rasasi | 10 · 20 · 30 ml |
| `alharamain-amber-oud-dubai-night` | Amber Oud Dubai Night | Al Haramain | 10 · 20 · 30 ml |
| `armaf-cdn-urban-man-elixir` | Club de Nuit Urban Man Elixir | Armaf | 10 · 20 · 30 ml |
| `lattafa-asad` | Asad | Lattafa | 10 · 20 · 30 ml |
| `lattafa-asad-bourbon` | Asad Bourbon | Lattafa | 10 · 20 · 30 ml |
| `lattafa-khamrah` | Khamrah | Lattafa | 10 · 20 · 30 ml |
| `lattafa-khamrah-waha` | Khamrah Waha | Lattafa | 10 · 20 · 30 ml |
| `lattafa-badee-oud-for-glory` | Bade'e Al Oud Oud for Glory | Lattafa | 10 · 20 · 30 ml |
| `lattafa-badee-amethyst` | Bade'e Al Oud Amethyst | Lattafa | 10 · 20 · 30 ml |
| `lattafa-badee-honor-glory` | Bade'e Al Oud Honor & Glory | Lattafa | 10 · 20 · 30 ml |
| `lattafa-fakhar` | Fakhar | Lattafa | 10 · 20 · 30 ml |
| `lattafa-eclaire` | Eclaire | Lattafa | 10 · 20 · 30 ml |
| `lattafa-yara` | Yara | Lattafa | 10 · 20 · 30 ml |

### 1.2 Huiles parfumées — formats 6 et 12 ml

Fichier : **`data/build_data.py`**, dictionnaire `HUILE_PRIX` (et `HUILE_ML` si vos formats diffèrent). À faire **après** avoir remplacé les huiles d'exemple (section 2) : une huile marquée `provisoire` reste non achetable, même avec un prix.

### 1.3 Promotions (facultatif)

Fichier : **`data/build_data.py`**, dictionnaire `PROMOS` : `{"id-du-parfum": {ml: prix_promo}}`. Vide = la rubrique « Promotions » de l'accueil reste masquée et le filtre boutique affiche « Aucune promotion en cours ». Le prix normal apparaît alors barré à côté du prix promotionnel.

### 1.4 Nouveautés (à vérifier)

Fichier : **`data/build_data.py`** : `NOUVEAUTE_DEPUIS = 2023` (année de sortie) et `NOUVEAUTES` (ids à forcer). Aujourd'hui 8 parfums sont marqués « Nouveau » par la règle d'année.

---

## 2. Huiles d'exemple à remplacer (4)

Fichier : **`data/build_data.py`**, liste `HUILES` (fonction `H(...)`). Pour chaque vraie huile : id, nom (sans « (exemple) »), genre, famille, notes, tenue sur la peau (1–5), description, puis passez `"provisoire": False` dans `H()` (ou créez une fonction dédiée) et indiquez sa photo.

| id actuel | Nom affiché | Formats | Visuel |
|---|---|---|---|
| `huile-ambre-exemple` | Huile ambre (exemple) | 6 · 12 ml | `assets/img/huile-exemple.svg` (provisoire) |
| `huile-oud-exemple` | Huile oud (exemple) | 6 · 12 ml | `assets/img/huile-exemple.svg` (provisoire) |
| `huile-musc-exemple` | Huile musc (exemple) | 6 · 12 ml | `assets/img/huile-exemple.svg` (provisoire) |
| `huile-rose-exemple` | Huile rose (exemple) | 6 · 12 ml | `assets/img/huile-exemple.svg` (provisoire) |

Tant qu'elles sont provisoires : nom suffixé « (exemple) », badge « Exemple » sur la carte et la fiche, prix « Prix bientôt », ajout au panier et commande WhatsApp désactivés.

---

## 3. Images à fournir

| Image | Où la mettre | Fichier à modifier |
|---|---|---|
| Photos des vraies huiles (ratio 3:4, ex. 600×800, WebP ou JPEG) | `img/huiles/<id>.webp` | `data/build_data.py` : `HUILE_IMG` ou le champ `images` de chaque huile |
| Flacon détouré pour l'intro (facultatif, PNG transparent, ≈ 600×1080) | `assets/img/aura-flacon.png` | `assets/js/config.js` : ajouter `introBottle: 'assets/img/aura-flacon.png'` (sinon le flacon SVG dessiné reste) |
| **Image de secours du hero 3D** (`hero-3d-poster.webp`, fond transparent) | `assets/img/hero-3d-poster.webp` | aucun : ouvrir l'accueil, attendre 4 s, taper `AURA.hero3d.ctl.poster()` dans la console, ranger le fichier téléchargé. Sans elle, le halo seul s'affiche sur les appareils sans 3D |
| Vidéo du hero (facultatif, boucle muette) | `assets/video/hero-aura.webm` et/ou `.mp4` | `assets/js/config.js` : `HERO_MODE: 'video'` (retour automatique à la 3D si les fichiers manquent) |
| Photo de la boutique des Parcelles Assainies (facultatif) | `img/HERO-SECTION/` | `index.html`, section « La boutique » (`.visit__bg`) — actuellement une photo de flacon |

Logo officiel : **fait** (2026-12-09) — `assets/img/logo-aura-original.webp` (fichier fourni), déclinaisons `logo-aura.webp`, `logo-aura-rond.webp`, `favicon-32/64.png`, `apple-touch-icon.png`. Une version vectorielle (SVG) ou PNG à fond transparent rendrait l'en-tête et l'icône d'onglet plus nets.

Aucune image existante n'a été supprimée.

---

## 4. Coordonnées à vérifier

| Élément | Valeur actuelle | Fichier |
|---|---|---|
| GPS de la boutique | `[14.76, -17.44]` — **approximatif** (Parcelles Assainies) | `assets/js/config.js` → `coords` (le lien « Ouvrir dans une carte » de `contact.html` le reprend) |
| Adresse précise (unité, rue, repère) | « Parcelles Assainies, Dakar » | `assets/js/config.js` → `address` |
| Horaires | « Lundi – samedi · 10 h – 20 h » (à confirmer) | `assets/js/config.js` → `hours` ; aussi en dur dans `index.html` (section « La boutique ») et `maison.html` (dernière section) |
| Courriel | khalilsarr1408@gmail.com | `assets/js/config.js` → `email` (+ valeur de secours dans `contact.html`) |

---

## 5. Divers

- Déploiement Vercel : l'ancien dossier `aura-vercel/` (copie périmée de `api.js` qui écrivait directement dans les tables, `vercel.json`, `.vercelignore`) a été retiré du dépôt et archivé localement dans `_archive/aura-vercel/`. Les fichiers `vercel.json` et `.vercelignore` de la racine ont aussi été archivés (`_archive/`) : aucun déploiement Vercel n'existe. Pour en refaire un, partir de ces copies en retirant jsDelivr de la CSP, en limitant `connect-src` au projet Supabase de production, en ajoutant HSTS et en alignant les exclusions sur `_config.yml`.
- Ancien schéma : `schema.sql` (insertion directe des commandes par le navigateur) a été retiré du dépôt et archivé dans `_archive/schema.sql`. Ne jamais l'exécuter : le backend utilise `supabase/migrations/` (voir `docs/supabase-mise-en-service.md`).
- Les anciens paniers / comptes de test enregistrés sous les clés de l'ancien nom ne sont pas repris (nouvelles clés `aura-*`).

---

## 6. À valider — identité « Encens & Or » (2026-12-09)

| Élément | Où | À faire |
|---|---|---|
| « **Dalal ak jàmm** » (bienvenue) | `index.html`, intro (`.intro__welcome`, commentaire `// À FAIRE VALIDER`) | faire relire l'orthographe et l'usage par un locuteur wolof |
| « **Jërëjëf** » (merci) | `assets/js/pages/checkout.js`, confirmation de commande (commentaire `// À FAIRE VALIDER`) | idem |
| Intensité de la fumée et de la poussière | `assets/js/fx.js`, objet `FX` | juger sur un vrai téléphone (le test a été fait en émulation) |
| Hero 3D sur un vrai téléphone | `assets/js/hero3d.js`, objet `CFG` | juger la lisibilité des ingrédients (la rose surtout) et la fluidité : les tests ont été faits en émulation, sans ralentissement processeur ×4 (outil indisponible dans le navigateur intégré) |
| Lighthouse mobile | — | lancer un audit sur l'URL de préproduction (non fait en local : outil non installé) |
| Dépôt Git | `git remote -v` | `origin` = `Ibrahima-Sarr14/Aura-parfum` (vérifier avant chaque push) |
