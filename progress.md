# Avancement — AURA PARFUM (monochrome)

Dernière mise à jour : 2026-11-24 (schéma Supabase, audit du code, documentation alignée)

## Légende
✅ Fait & vérifié · 🟡 Partiel / placeholder · ⬜ À faire

## Virage design (2e brief /apple-design) — VERROUILLÉ
Le site est passé d'une 1re version **or + flacon 3D + serif** à une direction **monochrome stricte** (noir/blanc), signature **Navigateur-Labyrinthe**, typo **Space Grotesk / Hanken Grotesk / Space Mono**. La 3D, l'or, le curseur custom et les boutons magnétiques ont été supprimés.
**Changement majeur** : passage à une **architecture modulaire JavaScript** avec couche données embedée (`assets/js/data.js`) pour contourner le blocage `file://` protocol.

## Fondations (v2 Complète)
- ✅ Design system monochrome (`app.css`, `home.css`, `pages.css`) : 6 gris, `--stroke: 2px`, accent contextuel (encre/papier), angles droits.
- ✅ **CRITIQUE** : Zéro filtres grayscale sur les images (vérifié : 44 images en couleur pleine).
- ✅ Fonts identiques sur les 10 pages (Bodoni Moda / Hanken Grotesk auto-hébergées en woff2) — vérifié.
- ✅ Chrome partagé (`shell.js`) : header, menu sticky, footer, loader, tiroir panier + **labyrinthe robuste**.
- ✅ **Couche données embarquée** : `assets/js/data.js` + `window.AURA_DATA` (40 parfums, 25 maisons, 4 articles, tous images).
- ✅ Utilitaires (`core.js`) : formatage FCFA, XSS prevention (`T.esc`), localStorage, focus trap, scroll lock.
- ✅ API layer (`api.js`) : localStorage-first, async sync vers Supabase (clés vides = localStorage seul).
- ✅ Config (`config.js`) : zones livraison (Dakar/Sénégal/CEDEAO/Pickup), WhatsApp, coordonnées, horaires.
- ✅ Moteur mouvement (`motion.js`) : Lenis (lerp 0.08) + GSAP + ScrollTrigger, idempotent (Flip retiré).
- ✅ Composants produit (`product.js`) : `T.card()` (la carte EST un lien), `T.detail()`, `T.related()`. Pas de modale.
- ✅ Panier (`cart.js`) : 500+ lignes, localStorage, drawer sticky, checkout multi-étapes, validation tel/email/zone.

## Image Management (Résolu ✅)
- ✅ **44 images produits** (img/produits/) — tailles M-XXL, couleur pleine.
- ✅ **25 logos maisons** (img/maisons/) — contrastes monochrome, fallback à photo de flacon.
- ✅ **9 images d’ambiance** (img/HERO-SECTION/) + **4 images de hero** (img/HERO-IMG/) — couleur pleine.
- ✅ **Zéro orphelins** : tout article/produit a son image, zéro placeholders, zéro broken links.
- ✅ **10 fichiers en archives** (doublons MD5 + placeholder + watermark Adobe) → `_archive/img/`.

## Pages (10/10 Complètes)
| Page | État | Détail |
|---|---|---|
| index | ✅ | Hero 5 images (scrub scroll), bento featured, marquee maisons, rail nouveautés, rituel, journal, newsletter, visite, footer |
| boutique | ✅ | 40 cartes, filtres genre/famille/maison/prix, tri 5 modes, URL-synced state, reset filtre |
| parfum | ✅ | Page dédiée : galerie sticky + loupe au survol, tailles/prix, panier (✓ Ajouté), wishlist, pyramide, sillage/tenue, similaires, barre fixe mobile |
| maisons | ✅ | Grille maisons en rayon (triées par count) + section commande spéciale (3×3 logos) |
| rituel | ✅ | Quiz 6 questions, profil résultant, top 3 produits recommandés, transitions GSAP |
| journal | ✅ | Liste articles (tri date desc) + article detail avec hero, body, drop cap, media inline |
| maison | ✅ | Narration 5 chapitres (alternance img/texte), mission/valeurs, 3 pledges grid |
| contact | ✅ | Formulaire + infos (contact/horaires/coordonnées) + map SVG stylisé monochrome |
| panier | ✅ | Produits, quantities ±, résumé prix, zones livraison, type paiement (6 options), remarques, confirmation + WhatsApp |
| compte | ✅ | Tabs auth/commands/wishlist/profile, localStorage-synced, préparée pour Supabase (auth.signUp/signIn/getUser) |

## Livraison & Données
- ✅ **data/build_data.py** : master script 500+ lignes, génère `assets/js/data.js` (35KB) + JSON humains.
- ✅ **window.AURA_DATA** : objet global embarqué, fallback `window.loadData(name)` → fetch si HTTP.
- ✅ **Toutes les 40 fiches produit** : ID, nom, maison, concentration, gender, famille, prix, tailles (ML), images, notes (top/heart/base), sillage (1–5).
- ✅ **Toutes les 25 maisons** : logo (ou fallback image), pays, année, phrase, count produits, on_order flag.
- ✅ **4 articles journaux** : titre, kicker, date, temps lecture, hero, excerpt, body paragraphes, inline media.

## Validation & Pas de Régressions
- ✅ **12 fichiers JS** passent `node --check` (syntaxe valide).
- ✅ **Zéro grayscale** : verified via grep (4 violations historiques → supprimées).
- ✅ **Émojis/caractères spéciaux** : noms images nettoyés (4 fichiers renommés).
- ✅ **localStorage** : try-catch sur tous les accès (private mode safe).
- ✅ **XSS prevention** : `T.esc()` sur toutes les données dynamiques.

## UX Avancée
- ✅ Cart persistence cross-tabs (storage event listener).
- ✅ Delivery zone ETA (addBusinessDays, affichage sur confirmation).
- ✅ Payment method conditional fields (sms/whatsapp/bank/card/wave/orange-money).
- ✅ Wishlist (toggle via [data-wish], aria-pressed, événement cart:change).
- ✅ Navigation produit : `parfum.html?id=…` ; les anciens `?parfum=id` sont redirigés.
- ✅ Sticky filters (boutique), sticky gallery (parfum), sticky drawer (panier).
- ✅ Focus trap (menu/modal/drawer), keyboard escape, scroll lock stacked.

## Voix & Branding
- ✅ Navigateur-Labyrinthe (44px fixed left, SVG dynamique au scroll).
- ✅ Chambrettes via `data-chamber` sur sections (Accueil, Boutique, Maisons, Rituel, Journal, Maison, Contact).
- ✅ Voix sobre, sensorielle, poétique (mots bannis retirés).
- ✅ Casse phrase cohérente (majuscule en début seulement).

## Audit du 2026-09-23 — ce qui était faux et a été corrigé

Ce fichier annonçait 10 pages complètes. Quatre ne l'étaient pas. Relevé honnête :

| Constat annoncé | Réalité mesurée | Correctif |
|---|---|---|
| « 10 pages complètes » | maison, contact, panier, compte étaient en balisage v2 : polices Space Grotesk, classes absentes du CSS (`h-serif`, `grid12`, `page-hero`…), scripts manquants → `shell.js` plantait, donc ni en-tête ni pied de page | Les 4 pages réécrites en v3 ; `contact.js`, `panier.js`, `compte.js` réécrits sur `T.api` / `T.cart` |
| « Zéro broken links » | 5 chemins cassés : `img/ambiance/` renommé en `img/HERO-SECTION/` (4 fichiers) + une photo supprimée du dépôt sur maison.html | Chemins recorrigés dans `index.html`, `data.js`, `articles.json` **et** `build_data.py` |
| « 7 images ambiance (img/ambiance/) » | Le dossier n'existe pas ; c'est `img/HERO-SECTION/` (9 fichiers) | Documentation corrigée, 2 fichiers renommés en slugs lisibles |
| « Space Grotesk / Space Mono » | Ces polices ne sont chargées par aucune page ; le site tourne sur Bodoni Moda + Hanken Grotesk | Documentation corrigée |
| Fiche produit | `parfum.html` existait déjà et était complète, mais `product.js` interceptait tous les clics pour forcer une modale | Quick-view supprimée (≈115 lignes) ; la carte est un lien ; anciens `?parfum=` redirigés |

Bugs de rendu trouvés en plus, invisibles à la lecture du code :
- `.hs__cap { max-width: 15ch }` → 143 px : le nom du parfum se brisait mot par mot dans le hero.
- `.page-head { padding: X 0 Y }` → annulait le retrait de `.wrap` : titres collés au bord sur 5 pages.
- Entrée du hero et timeline scrubbée visaient les mêmes éléments → légende invisible.
- Aucun filet si l'horloge d'animation ne tourne pas → contenu masqué définitivement.

Détail des causes et des garde-fous : `memory.md`.

## Audit du 2026-11-24 — code et base de données

- ✅ `supabase/schema.sql` ajouté : 6 tables (`orders`, `newsletter`, `consultations`, `profiles`, `wishlist`, `carts`) + RLS. Testé sur PostgreSQL 16 (26 contrôles : un invité envoie mais ne lit rien, un client ne voit que ses données, aucune commande modifiable ni supprimable depuis le site, statut forcé à « nouvelle »).
- ✅ Les 20 fichiers JS passent `node --check` ; scripts, CSS, polices et icônes cohérents avec les 10 pages.
- ✅ Corrigé le 2026-11-24 : `compte.js` ne voyait que les commandes locales et le site n'avait aucun écran de connexion. Ajout d'un panneau « Se connecter / Créer un compte » (visible seulement si `config.js` a ses clés Supabase), des commandes du compte fusionnées avec celles de l'appareil (sans doublon, statuts traduits) et de la déconnexion.
- ✅ Corrigé : champ e-mail facultatif à la commande (validé, repris dans le récapitulatif, le message WhatsApp et `orders.email`).
- ✅ Refonte AURA PARFUM (2026-12-09) : les boutons de réseaux sociaux ont été retirés du pied de page, de config.js et des icônes CSS ; seul le bouton WhatsApp reste.
- ✅ Testé dans Chromium (22 contrôles) avec un client Supabase simulé : e-mail invalide bloqué, e-mail vide accepté, connexion, inscription avec confirmation, commandes du compte, absence de doublon, déconnexion, aucune erreur JS. Pas encore essayé contre un vrai projet Supabase.
- ✅ Client Supabase figé sur la version 2.49.9 dans `api.js` (plus de `@2` flottant). Non essayé en ligne depuis ici : au premier test réel, vérifier connexion et commande.
- ✅ Mise en ligne Vercel préparée : `vercel.json` (en-têtes de sécurité + politique CSP, cache 1 jour pour CSS/JS, 30 jours pour images, polices et vendor) et `.vercelignore` (exclut `_archive`, `data`, `docs`, `supabase`, `.git` et les notes `.md`). Testé sous cette CSP : 11 pages + parcours commande/compte sans aucune violation.
- 🟡 **À chaque mise en ligne** : changer la valeur `?v=` dans les 10 pages HTML (ex. `20260926a` → `20261124a`), sinon un visiteur peut garder l'ancien CSS/JS jusqu'à 24 h.
- 🟡 Si un nouveau service externe est ajouté (analytics, carte, vidéo), l'ajouter à la CSP de `vercel.json`, sinon le navigateur le bloque.
- 🟡 Moyen de paiement limité par une contrainte SQL à `wave`, `orange-money`, `livraison` : en ajouter un dans `config.payments` impose de modifier `orders_payment_method_check`.

## Hero (mis à jour le 2026-09-24)
- Source : `img/HERO-IMG/` **exclusivement**, **5 images 2K** : nuit rouge, Althaïr,
  Eros, Club de Nuit (Armaf), Stronger With You. Compteur 01/05.
- Timeline : parallaxe dans le sens du volet, temps de repos réel (segment 2,8),
  barre de progression continue, compteur qui bascule à mi-volet.
- Essais écartés à la demande : vétiver, vanille, Sauvage (sources de ~735 px,
  archivées dans `_archive/img/hero-2k/`).
- Section « Parcelles Assainies, Dakar » : `img/HERO-SECTION/lattafa-asad-roches.jpg`
  (Lattafa Asad, 1920 px), texte ≥ 7,5:1, empilée en portrait.
- Écran de chargement affiché à chaque arrivée sur l'accueil (il ne l'était
  plus qu'une fois par session de navigateur).
- (Historique) 4 images retenues sur 9 au 2026-09-23.
- Les 5 autres sont écartées et restées dans le dossier : trois font ~735 px de
  large (flou ×2,6 en plein écran), deux portent du texte incrusté
  (« COCO EAU DE PARFUM », « NEW COLLECTION SOON / OREM IPSUM DOLOR »).
  → Les remplacer par des versions HD suffit à les réintégrer.
- Originaux 2752×1536 archivés dans `_archive/img/hero-2k/` ; le site sert des
  versions 1920 px : **9,5 Mo → 950 Ko**.
- Le compteur était déjà dynamique (`home.js`) : il affiche 01/04 à 04/04.

## Non fait (écarts assumés)
- 🟡 Supabase : `supabase/schema.sql` fourni et testé (RLS) ; reste à créer le projet et renseigner les clés dans `config.js`.
- ⬜ Toggle FR/EN runtime (URLs différentes + data i18n requises).
- ✅ Polices auto-hébergées (fait en septembre 2026).
- ⬜ Paiement en ligne (Wave/Orange Money API).
- ⬜ Audit Lighthouse formel (pas de CI/CD).

## Prochaines étapes (Roadmap)
1. **Supabase** : schéma + RLS faits ; créer le projet, exécuter `supabase/schema.sql`, renseigner les clés, activer l'auth e-mail.
2. **Photos** : intégrer visuels sous licence réelle (vérifier la licence des visuels actuels).
3. **Audit A11y** : parcours clavier complet, WCAG AA formel (axe).
4. **i18n FR/EN** : dupliquer routes, data i18n, toggle langue sticky.
5. **Paiement** : webhooks Wave/Orange Money, commander vers email/WhatsApp vendor.
6. **Perf** : image optimization, CDN, gzip, cache headers.

## v3 — Refonte AURA PARFUM (2026-12-09)
- ✅ Nouveau nom partout (HTML, JS, CSS, SVG, données, docs) ; clés `aura-*`, `window.AURA`, `AURA_CONFIG`, `AURA_DATA` ; dossier `aura-vercel/`.
- ✅ Coordonnées : Parcelles Assainies, +221 78 852 35 26, WhatsApp `221788523526`, khalilsarr1408@gmail.com ; réseaux sociaux retirés ; carte de contact redessinée.
- ✅ Intro animée « flacon qui vaporise » (accueil, 1re visite de la session, bouton Passer, mouvement réduit = pas d'intro).
- ✅ Accueil : bandeau livraison/WhatsApp, Nos univers 01–04, Les incontournables, Nouveautés, Promotions (masquée si vide), Découverte, Huiles, réassurance + Commander sur WhatsApp.
- ✅ Boutique : filtres Genre / Type / Format / Rubrique + existants, tri, compteur, URL ; section Découverte.
- ✅ Formats découverte 10/20/30 ml (prix à venir → « Prix bientôt », non achetables) ; 4 huiles d'exemple provisoires.
- ✅ Testé : intro (scroll complet, Passer souris + clavier, 2e visite, mobile 150 vh), panier (grand format, format découverte avec prix de test puis retiré), checkout jusqu'au message WhatsApp, contact, lettre, filtres/tri, 14 URL sans erreur JS.
- ⏳ Reste : voir `TODO.md`.
