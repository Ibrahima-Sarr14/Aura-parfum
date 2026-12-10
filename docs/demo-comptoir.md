# Démo « Comptoir Démo » : une boutique fictive générale

Date : 10 décembre 2026. Branche : `ecommerce-template-evolution`.

Le modèle fonctionne aussi pour un commerce qui ne vend pas de parfums. La boutique **Comptoir Démo** le montre : elle vend de l'épicerie fine, des boissons, des soins, des objets pour la maison et des coffrets.

**Tout y est fictif** : la boutique, les produits, les prix, l'adresse et les horaires. Les images sont des illustrations dessinées, marquées « Visuel d'illustration ». Une bande en haut de chaque page l'annonce : « Boutique fictive de démonstration · produits et prix inventés ».

## Construire et voir la démo

```
python tools/construire.py --boutique demos/comptoir
```

Ensuite, servez le dossier du projet avec n'importe quel serveur local et ouvrez `demos/comptoir/index.html`. Par exemple :

```
python -m http.server 8765
```

puis allez sur http://localhost:8765/demos/comptoir/index.html.

Les pages et scripts générés ne sont pas enregistrés dans le dépôt (voir `demos/comptoir/.gitignore`). Il faut relancer la commande après chaque modification. Le dossier `demos/` n'est pas publié sur GitHub Pages (`_config.yml`).

## Ce qui est propre à la démo

| Fichier | Contenu |
|---|---|
| `boutique/boutique.json` | `id` `comptoir-demo`, `catalogue.profil` `general`, `HERO_MODE` `image`, `bandeau`, modules. |
| `boutique/catalogue.csv`, `variantes.csv`, `marques.csv` | 9 produits, 14 formats libres (« 250 g », « Lot de 3 », « Taille M »), une seule marque, la boutique elle-même. |
| `boutique/textes.json` | Titres, accroches et vocabulaire (`mots`) : « produit », « Format », « À propos », « Sélection »… |
| `boutique/theme.json` | Couleurs vert et crème, logo « CD », image d'accueil. |
| `modele/pages/maison.html` | Page « À propos » remplacée : elle explique que la boutique est fictive. |
| `img/produits/*.svg`, `assets/img/*` | Illustrations, logo et favicons générés. |

Les modules désactivés sont : huiles, marques, rituel, journal, intro, univers et découverte. Restent actifs : compte, favoris et newsletter.

## Ce que la démo prouve

- Même code que la boutique Aura. Seuls les fichiers de réglages et le catalogue changent.
- Les fiches produits n'affichent ni notes olfactives, ni genre, ni concentration. À la place, elles affichent la catégorie et des caractéristiques libres.
- Les filtres sont ceux du catalogue (Épicerie, Boissons, Soin, Maison, Coffrets).
- Les formats libres passent par le panier, la commande et le message WhatsApp, y compris un prix promotionnel (« Lot de 3 » à 3 600 FCFA au lieu de 4 000).
- Le panier, les favoris et les commandes sont stockés sous des clés `comptoir-demo-…`. Ils ne se mélangent pas avec ceux d'Aura dans le même navigateur.
- Les références de commande commencent par `COM-` au lieu de `AUR-`.

## Tests effectués

- 15 adresses, testées à 1280 px et à 360 px : 0 erreur JavaScript, 0 fichier manquant, aucun débordement horizontal.
- Recherche de vocabulaire parfum (« parfum », « flacon », « olfactif », « sillage », « Aura »…) dans le texte affiché. Il n'en reste qu'un : la page « À propos » parle volontairement de « la parfumerie », pour expliquer la démo.
- Parcours d'achat complet : ajout de deux produits, formulaire de commande, confirmation. Le message WhatsApp a été intercepté : rien n'a été envoyé.
- Boutique Aura : instantané avant et après les changements de scripts de cette phase. Le résultat est identique pour les 15 pages, les 44 cartes, les fiches produits, les lignes du panier et les titres. Les 11 pages générées sont identiques, au numéro de version près.

## Limites connues

- **Numéro WhatsApp.** Depuis la phase 7, la démo est en mode démonstration (`"modeDemo": true`) : aucun numéro réel, WhatsApp s'ouvre sans destinataire et le visiteur choisit lui-même à qui envoyer le message. Avant, elle reprenait le numéro d'Aura.
- **Pas de paiement réel.** Comme pour Aura, aucun paiement en ligne n'est actif. La commande est un message WhatsApp que la boutique confirme.
- **Textes longs.** Certains textes des pages Contact et Panier restent écrits pour une boutique en général. Ils ne parlent pas de parfum, mais ils ne sont pas tous réglables dans `textes.json`.
- **La démo n'est pas en ligne.** La publier demanderait de valider les fichiers générés ou d'ajouter une étape de construction. Rien n'est fait sans accord.
