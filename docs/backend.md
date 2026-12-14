# Backend Supabase — fondations (étapes 1, 1 bis) et commande serveur (étape 2)

État : **préparé et testé en local uniquement.** Aucun projet Supabase n'existe. Le site publié (p15) n'utilise rien de ce qui suit : sans `supabaseUrl` ni `supabaseAnonKey` dans `boutique.json`, `api.js` et `checkout.js` fonctionnent exactement comme en p15 (tout reste sur l'appareil, WhatsApp s'ouvre au clic). Étapes 1 et 1 bis : commit `5817603` ; étape 2 : non commise.

## 1. Architecture retenue

```
Site statique (GitHub Pages, inchangé)
   │  lecture du catalogue public (clé anon)          ┌───────────────────────────┐
   ├────────────────────────────────────────────────► │ PostgreSQL (Supabase)     │
   │                                                  │  RLS sur toutes les tables│
   │  commande ──► Edge Function create-order ──────► │  create_order_checked()   │
   │               (service_role côté serveur,        │   limite les envois       │
   │                jamais dans le site)              │  place_order()            │
   │                                                  │   recalcule prix et frais │
   │                                                  │   réserve le stock        │
   │                                                  │   numérote la commande    │
   │  « Mon compte » (jeton du client, RLS) ────────► │  lecture de SES commandes │
Back-office (étape 4) ── compte admin ──────────────► │  admin_*()                │
                                                      └───────────────────────────┘
```

Principes :

- **Le navigateur n'écrit jamais une commande, un prix ou un stock.** Les tables `orders`, `order_items`, `inventory`, `stock_movements` n'ont aucun droit d'écriture pour `anon` et `authenticated`.
- **Le prix vient toujours de la base.** `place_order()` ignore tout prix envoyé et fige dans chaque ligne de commande le nom, la marque, le SKU, la contenance et le prix appliqués.
- **Les prix restent des prix de démonstration** (`price_is_demo = true`) tant que `boutique.json → demoPrices` vaut `true`. Chaque commande le mémorise (`prices_were_demo`).
- **Aucun stock inventé.** Chaque format démarre « non suivi » (quantités à 0, commande non bloquée, comme aujourd'hui). Le suivi commence au premier mouvement saisi par un administrateur.
- **Journaux en ajout seul** : historique des prix, mouvements de stock, historique des statuts, lignes de commande ne peuvent être ni modifiés ni supprimés.
- **Source du catalogue** : les CSV de `boutique/` restent la référence ; `tools/sync_catalogue.py` les recopie dans la base.

## 2. Migrations (`supabase/migrations/`)

| Fichier | Contenu |
|---|---|
| `20261214130100_catalogue.sql` | `brands`, `products` (identifiants du site), `product_variants` (SKU, prix, promotion, statut démonstration), `variant_price_history` (déclencheur) |
| `20261214130200_stock.sql` | `inventory` (suivi, disponible, réservé), `stock_movements` (journal), `_apply_stock_movement()` interne |
| `20261214130300_clients.sql` | `customers` (compte ou invité ; jamais fusionnés par téléphone) |
| `20261214130400_commandes.sql` | `delivery_zones`, `payment_methods`, statuts, `orders`, `order_items`, `order_status_history`, numéro `AUR-AAAA-NNNNNN`, transitions autorisées |
| `20261214130500_administration.sql` | `admin_users` (proprietaire > gestion > vente), `is_admin()` |
| `20261214130600_securite.sql` | retrait de tous les droits par défaut de Supabase, RLS partout, droits minimaux |
| `20261214130700_fonctions.sql` | `place_order`, `admin_set_order_status`, `admin_set_delivery_fee`, `admin_record_stock_movement`, `admin_set_variant_price`, `variant_availability` |
| `20261214130800_reservations.sql` | réservations de stock atomiques : `stock_reservations`, `stock_settings` (durée), nouvelles versions de `place_order` et `admin_set_order_status`, `release_expired_reservations` |
| `20261214130900_create_order.sql` | `create_order_checked` (seule fonction appelée par create-order : limite de commandes + `place_order`), `order_rate_limits` |

Qui peut quoi :

| | Visiteur (`anon`) | Client (`authenticated`) | Administrateur | Serveur (`service_role`) |
|---|---|---|---|---|
| Catalogue, zones, paiements | lecture des éléments actifs | idem | idem + inactifs | tout |
| Disponibilité | état seulement (`variant_availability()`) | idem | quantités (lecture) | tout |
| Fiche client | — | la sienne (colonnes limitées) | lecture | tout |
| Commandes | — (passe par create-order) | les siennes, lecture seule | lecture + `admin_*` | `create_order_checked`, `place_order` |
| Prix | — | — | `admin_set_variant_price` (gestion) | tout |
| Stock | — | — | `admin_record_stock_movement` (gestion) | tout |

Cycle d'une commande : `a_chiffrer` (CEDEAO) → `en_attente` (stock réservé 48 h) → `confirmee` (réservation sans limite) → `en_preparation` → `expediee` (livraison) ou `prete_retrait` (boutique) → `livree`. Annulation possible jusqu'à l'expédition (ou depuis « prête au retrait »), motif obligatoire, réservation libérée.

Fonctions `SECURITY DEFINER` : `search_path` vide, noms qualifiés, pas de SQL dynamique, droit d'exécution retiré à `PUBLIC` puis accordé au seul rôle prévu, contrôle `is_admin()` dans chaque `admin_*`. Les tests le vérifient dans le catalogue système.

Commandes répétées : `place_order` exige une `idempotency_key` (UUID créé par le site pour une tentative). Même clé + même contenu → la même commande est renvoyée (`replay: true`) ; même clé + autre contenu → refus `AURA:idempotence_conflit`.

Erreurs : `AURA:code` (ex. `AURA:stock_insuffisant`, `AURA:ville_inconnue`), sans donnée personnelle, pour un message clair côté site à l'étape 2.

### Réservations de stock (migration 8)

Concerne uniquement les formats dont le stock est suivi ; les autres restent commandables comme aujourd'hui.

| Moment | Effet sur le stock | Garde-fou |
|---|---|---|
| `place_order` | réserve chaque format dans la même transaction que la commande ; refus `AURA:stock_insuffisant` sinon, sans réservation partielle | mise à jour conditionnelle unique `reserved + q si on_hand − reserved ≥ q` : deux commandes simultanées sont sérialisées par PostgreSQL ; formats traités dans un ordre fixe (pas d'interblocage) ; verrou par clé d'idempotence (deux envois identiques simultanés = une commande) |
| Délai dépassé (48 h, `stock_settings.reservation_ttl`) | réservation `expiree`, unités rendues | expirée au passage par `place_order` pour les formats demandés, et par `release_expired_reservations()` (à planifier, ex. pg_cron toutes les 15 min) ; `SKIP LOCKED` : une commande en cours de traitement n'est pas touchée |
| `confirmee` | réservation rendue permanente ; si elle a expiré, nouvelle réservation ou refus `AURA:stock_insuffisant` | la commande est verrouillée ; une 2e confirmation est refusée (`transition_interdite`) |
| `expediee` (ou `livree` depuis « prête au retrait ») | réservation `consommee`, stock diminué | une réservation active est exigée pour chaque format suivi (`AURA:reservation_invalide`) ; index unique : un seul mouvement `vente` par commande et format |
| `annulee` | réservations actives `liberee` | une réservation close ne change plus (déclencheur) : ni double libération ni double sortie |

Invariant vérifié par les tests : `inventory.reserved` = somme des réservations actives = somme des mouvements.

## 2 bis. Fonction serveur `create-order` (étape 2)

Fichiers : `supabase/functions/create-order/index.ts` (entrée Deno, Supabase Edge Functions) et `handler.ts` (toute la logique, sans dépendance, testée avec Node).

```
navigateur ──POST /functions/v1/create-order──► handler.ts
  { idempotency_key, items:[{sku, qty}],          1. méthode POST, origine autorisée (CORS), JSON, ≤ 16 Ko
    customer, delivery, payment_method, remarks } 2. forme : clé UUID, 1 à 30 lignes, SKU, quantité entière 1–10
                                                  3. client connecté : jeton vérifié par /auth/v1/user
                                                     (jeton invalide → 401, jamais « invité » par défaut)
                                                  4. empreintes salées IP (en-tête de confiance seulement,
                                                     sinon compteur commun) et téléphone
                                                  5. rpc create_order_checked (clé service_role)
                                                       └ limite : 30/h par IP, 6/h par téléphone
                                                       └ place_order : formats actifs, prix et frais de la base,
                                                         zone, paiement, coordonnées, réservation atomique,
                                                         numéro AUR-AAAA-NNNNNN, instantané des lignes
◄── { ok, order: { reference, status, replay, prices_were_demo, subtotal_xof,
                   delivery_fee_xof, total_xof, reservation_expires_at, items[] } }
```

- Le navigateur n'envoie **aucun prix** ; un champ prix, total ou identifiant de compte ajouté à la main est ignoré (jamais transmis à la base).
- Erreurs : seuls les codes métier `AURA:*` sortent, avec un message en français ; toute autre erreur devient `erreur_interne` (aucun détail technique, journal sans donnée personnelle).
- Idempotence : la même clé renvoie la même commande (`replay: true`), sans la recompter ni réserver de nouveau ; même clé et contenu différent → `idempotence_conflit`.
- Clés : nouvelles (`sb_publishable_…` / `sb_secret_…`, variables `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS`) ou anciennes (`anon` / `service_role`), fournies par Supabase. Secrets à définir : `ORDER_HASH_SALT` (≥ 32 caractères), `ORDER_ALLOWED_ORIGINS`, et, après vérification seulement, `ORDER_TRUSTED_IP_HEADER`. Configuration incomplète → la fonction refuse toute commande (503).
- Déploiement **avec `--no-verify-jwt`** : la fonction vérifie elle-même les jetons des clients (détail : `docs/supabase-mise-en-service.md`).

### Le site avec le serveur (`api.js`, `checkout.js`, `compte.js`)

| | Sans clés Supabase (p15, aujourd'hui) | Avec clés Supabase |
|---|---|---|
| Référence | créée par le navigateur (`AUR-XXXXXXX`) | attribuée par le serveur (`AUR-AAAA-NNNNNN`) |
| Prix du message WhatsApp | ceux du site | ceux de la base ; s'ils diffèrent de l'affichage, WhatsApp ne s'ouvre pas seul et le client voit d'abord le montant retenu |
| Ouverture de WhatsApp | au clic | fenêtre ouverte au clic, dirigée vers le message une fois la commande enregistrée ; fermée en cas d'erreur |
| Double clic, plusieurs onglets, coupure réseau | une seule commande (verrou local) | une seule commande (clé d'idempotence conservée jusqu'à la fin de la commande ; un essai réseau automatique) |
| Panier | conservé jusqu'à la déclaration d'envoi | identique |
| « Mon compte » | historique de l'appareil | historique de l'appareil + commandes du compte connecté (statut de la boutique, « Annulée » sans renvoi) |
| Coordonnées du compte | appareil | appareil + fiche `customers` du compte |

### Fonctions historiques (ancien `schema.sql`)

| Fonction | Table de l'ancien schéma | Situation |
|---|---|---|
| Commandes | `orders` (insertion directe par le navigateur) | **remplacée** par create-order ; l'ancien envoi est supprimé de `api.js` |
| Profil | `profiles` | **remplacée** par `customers` (lecture et mise à jour de sa seule fiche, RLS) |
| Lettre d'information | `newsletter` | **locale uniquement** : la table n'existe pas dans le nouveau schéma ; `api.js` ne tente plus l'envoi (`REMOTE_TABLES`) |
| Consultations (contact) | `consultations` | **locale uniquement**, même raison ; la demande part toujours par un message WhatsApp pré-rempli (inchangé) |
| Liste de désirs | `wishlist` | **locale uniquement** (par appareil) |
| Panier synchronisé | `carts` | **locale uniquement** (par appareil) |

Pour réactiver l'une d'elles : migration avec table, RLS et droits minimaux (et, pour lettre et consultations, une fonction serveur avec limite d'envoi), puis ajouter son nom dans `REMOTE_TABLES` de `api.js`.

## 3. Catalogue : `tools/sync_catalogue.py`

```
python tools/sync_catalogue.py             # écrit supabase/seed.sql
python tools/sync_catalogue.py --verifier  # contrôle seulement (code 2 si seed.sql est à régénérer)
```

- Mêmes règles que le site (`tools/catalogue.py`) : 40 parfums, 51 formats, 22 marques. Huiles d'exemple, 120 formats découverte et formats sans prix ne sont pas importés.
- Vérifie que la base proposera exactement les prix de `assets/js/data.js` ; signale SKU en double, promotions incohérentes, marque absente.
- `seed.sql` est idempotent (`insert … on conflict … do update … where … is distinct from`) : une 2e exécution ne crée rien et n'écrit aucune ligne d'historique.
- Un produit ou format retiré des CSV est **désactivé**, jamais supprimé.
- Attention : relancer l'import remet les prix des CSV. Tant que les CSV sont la référence, changer un prix se fait dans `variantes.csv`, pas dans la base.

## 4. Tests locaux

Les tests (`supabase/tests/NN_*.sql`) utilisent des utilisateurs et commandes fictifs (domaine `exemple.test`).

**Sans Docker (PGlite, PostgreSQL en mémoire)** — c'est ainsi qu'ils ont été exécutés :

```
# une fois, hors du dépôt
mkdir C:\outils\pglite
cd C:\outils\pglite
npm install @electric-sql/pglite

# depuis la racine du dépôt (PowerShell)
python tools/sync_catalogue.py
$env:PGLITE_DIR = "C:/outils/pglite"; node supabase/tests/run_local.mjs
```

Le script applique `tests/local/supabase_shim.sql` (imitation des rôles, de `auth.uid()` et des droits par défaut de Supabase), les migrations, l'import deux fois, puis les tests. Code de sortie 0 si tout réussit.

**Avec le Supabase CLI (Docker), plus tard** :

```
supabase init            # crée supabase/config.toml, garde migrations et seed
supabase start
supabase db reset        # applique migrations + seed.sql
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/tests/00_outils.sql
psql … -c "select tests.snapshot_catalogue();" -f supabase/seed.sql
psql … -f supabase/tests/10_catalogue.sql -f … -f supabase/tests/60_securite.sql
psql … -c "select file, label, ok, detail from tests.results where not ok;"
```

Ne pas exécuter `tests/local/supabase_shim.sql` sur Supabase (les objets existent déjà), ni les tests sur une base de production.

**Avec un vrai serveur PostgreSQL local** (même script, et tests de concurrence à plusieurs connexions, impossibles avec PGlite) :

```
# une fois, hors du dépôt : un serveur PostgreSQL 17 local (installateur officiel,
# ou paquet npm embedded-postgres) écoutant sur 127.0.0.1, et le client pg
cd C:\outils\pg ; npm install pg

# depuis la racine du dépôt (PowerShell)
$env:PG_DIR = "C:/outils/pg"; $env:PG_URL = "postgresql://postgres@127.0.0.1:55432/postgres"
node supabase/tests/run_local.mjs       # tests SQL
node supabase/tests/concurrence.mjs     # concurrence réelle
node supabase/tests/create_order.mjs    # fonction create-order de bout en bout (Node ≥ 23.6)
$env:CLES = "legacy"; node supabase/tests/create_order.mjs; Remove-Item Env:CLES   # idem, anciennes clés
node supabase/tests/create_order_cles.mjs   # nouvelles clés, index.ts, jetons, verify_jwt, adresse IP
python -I tools/test_construire_secrets.py  # détection des secrets dans boutique.json
python -I tools/test_secrets_publics.py     # secrets dans les fichiers publics (construire.py les refuse)
python -I tools/secrets_publics.py          # analyse tout le dépôt : aucun secret serveur
node supabase/tests/supabase_js_entetes.mjs # en-têtes envoyés par supabase-js (fichier servi, SRI)
node supabase/tests/serveur_test_verif.mjs  # serveur local du site branché sur le projet de test (valeurs fictives)
node supabase/tests/distant/verif_kit.mjs   # kit de tests distants I7, sans réseau (PGLITE_DIR ou PG_URL : partie SQL)
```

Chaque lancement crée une base `aura_test_…` puis la supprime.

`create_order.mjs` envoie de vraies requêtes HTTP à `handler.ts`, via `tests/local/passerelle.mjs`, une imitation locale de la passerelle Supabase (rôles PostgREST selon la clé, authentification avec jetons de test, aucune vraie clé).

Parcours dans un navigateur, site en mode « Supabase configuré » avec la vraie fonction et une base de test :

```
node supabase/tests/serveur_local.mjs --pg-dir C:/outils/pg --pg-url postgresql://postgres@127.0.0.1:55432/postgres
# puis http://127.0.0.1:8790/ (et non localhost : l'origine autorisée est 127.0.0.1)
```

Ce qui est validé : PGlite (PostgreSQL 19 en mémoire) et PostgreSQL 17.12 réel, y compris avec des migrations appliquées par un propriétaire non superutilisateur. Dernière exécution complète sur PostgreSQL 17.12 (binaires EDB 17.12-4, 14/12/2026) : SQL 217/217, concurrence 9/9, create-order 57/57 (nouvelles clés) et 57/57 (anciennes), compatibilité des clés 35/35. **Ce qui ne l'est pas : un vrai projet Supabase** (rôles, extensions et réglages réels de la plateforme). Validation finale à faire avec `supabase db reset` (Docker) puis sur le projet.

## 5. Créer le projet Supabase (procédure future, sur décision)

Procédure détaillée, incompatibilités à corriger d'abord (nouvelles clés Supabase) et contrôles : **`docs/supabase-mise-en-service.md`**. Contrôle de la base après migration (lecture seule) : `supabase/verifier_projet.sql`.

1. Créer le projet sur supabase.com (région la plus proche, par ex. Europe de l'Ouest), mot de passe de base généré et rangé dans un gestionnaire de mots de passe.
2. `supabase login`, `supabase link --project-ref <ref>`.
3. `supabase db push` (applique les migrations), puis exécuter `supabase/seed.sql` (SQL Editor ou `psql`).
4. **Ne pas** exécuter `schema.sql` (ancien schéma, remplacé : il autorisait l'envoi de commandes avec des prix choisis par le navigateur).
5. Authentication → Providers : e-mail ; activer la double authentification pour les comptes administrateurs.
6. Inscrire le premier administrateur (SQL Editor) : `insert into public.admin_users (user_id, role) values ('<uuid du compte>', 'proprietaire');`
7. Sauvegardes : vérifier ce que l'offre choisie inclut.
8. Fonction serveur : `supabase functions deploy create-order` (vérification du jeton par la plateforme laissée active), puis `supabase secrets set ORDER_HASH_SALT=… ORDER_ALLOWED_ORIGINS=https://ibrahima-sarr14.github.io`.
9. Planifier `select public.release_expired_reservations();` (pg_cron, toutes les 15 minutes).
10. Seulement ensuite, renseigner `supabaseUrl` et `supabaseAnonKey` dans `boutique.json`, régénérer le site, monter la version `?v=` des pages, tester une commande réelle de bout en bout, puis publier.

## 6. Variables d'environnement (exemples, aucune vraie valeur)

| Variable | Où | Publique ? |
|---|---|---|
| `SUPABASE_URL` = `https://<ref>.supabase.co` | `boutique.json → supabaseUrl` (site) et Edge Functions | oui |
| `SUPABASE_ANON_KEY` = `<clé anon>` | `boutique.json → supabaseAnonKey` | oui (protégée par la RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` = `<secret>` | fourni automatiquement aux Edge Functions | **non — jamais dans le dépôt ni le site** |
| `ORDER_HASH_SALT` = `<chaîne aléatoire ≥ 32 caractères>` | secret de la fonction create-order | **non** |
| `ORDER_ALLOWED_ORIGINS` = `https://ibrahima-sarr14.github.io` | secret de la fonction create-order (liste séparée par des virgules) | oui |
| `SUPABASE_DB_PASSWORD` = `<secret>` | gestionnaire de mots de passe / CLI | **non** |
| `PGLITE_DIR`, `PG_DIR`, `PG_URL` | poste local, tests uniquement (serveur local en accès sans mot de passe) | — |

`construire.py` refuse déjà une clé `service_role` dans `supabaseAnonKey`. Le fichier `supabase/.env` éventuel est ignoré par Git.

## 7. Reste à faire (étapes suivantes)

- Planifier `release_expired_reservations()` (pg_cron) à la création du projet ; ajuster la durée de 48 h si besoin.
- Étape 2 (faite et commise en local) : valider sur un vrai projet Supabase (Deno, passerelle, authentification, CORS réels) avec le kit `supabase/tests/distant/` (prêt, jamais exécuté).
- Site branché sur le projet de test, en local : `supabase/tests/serveur_test.mjs` (prêt, voir `docs/supabase-mise-en-service.md` § 9).
- Suivi de commande pour les invités (aujourd'hui : historique de l'appareil seulement).
- Anciennes tables de `schema.sql` (`newsletter`, `consultations`, `wishlist`, `carts`) : voir « Fonctions historiques ».
- Paiements, documents commerciaux (numérotation sans trou), rapports : étapes ultérieures ; règles fiscales à confirmer avec un comptable.
