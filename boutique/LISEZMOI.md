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

Les textes éditoriaux (histoire de la maison, accroches, « Sélection Aura ») sont encore écrits dans les gabarits. Ils seront déplacés dans un fichier de textes lors d'un prochain lot.

## Identité

| Champ | Rôle |
|---|---|
| `brand` | Nom de la boutique, tel qu'il apparaît dans les textes et les messages WhatsApp. |
| `brandCaps` | Le même nom en capitales. |
| `slogan` | Phrase d'accroche. |
| `tagline` | Phrase courte du pied de page. |
| `siteUrl` | Adresse publique du site, **avec le `/` final**. Elle sert aux liens canoniques des fiches. Les balises de partage des pages HTML la reprennent encore en dur : elles seront générées au lot 4. |

## Accueil

| Champ | Rôle |
|---|---|
| `HERO_MODE` | Fond du haut de l'accueil. Avec `"webgl"` (par défaut), c'est le flacon 3D en temps réel. Avec `"video"`, c'est la boucle `assets/video/hero-aura.webm` ou `.mp4` ; si les vidéos manquent, le site revient au flacon 3D. |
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
