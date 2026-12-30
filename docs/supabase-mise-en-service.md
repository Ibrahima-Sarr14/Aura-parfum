# Mise en service sur un vrai Supabase — procédure (étape 2 bis)

État : **préparation locale terminée, rien n'est exécuté à distance.** Aucun projet Supabase n'existe, aucune migration distante, aucune fonction déployée, aucun secret configuré, aucun test distant réalisé. Le site publié (p15, commit `d70bea9` sur `main`) reste sans clé Supabase et fonctionne comme avant.

Travail local, branche `ecommerce-template-evolution` (non publiée) :

| Commit | Contenu |
|---|---|
| `5817603` | Fondation Supabase : migrations 1 à 8, réservations de stock, tests SQL |
| `c916fcb` | Création des commandes côté serveur : migration 9, fonction `create-order`, site |
| `3445bc2` | Nouvelles clés Supabase et durcissement (I1 à I5) |
| `5ee04fc` | supabase-js 2.120.0 servi par le site, SRI, détection des secrets publics (I6) |
| `e98e685` | Phase 8 : serveur local de test (§ 9), kit de tests distants (I7, § 8 bis), résultats PostgreSQL 17 |
| `e1a752b`, `08dcdff` | Archivage hors du dépôt de `aura-vercel/`, `schema.sql`, `vercel.json`, `.vercelignore` |
| (non commis) | Phases 13 et 14 : migrations 10 et 11 (demandes de disponibilité, protection du stock, double authentification des administrateurs, conservation des données), tests et documentation |
| (non commis) | Phase 19 : page `administration.html` (demandes de disponibilité, second facteur TOTP, pagination par curseur) |
| (non commis) | Phase 20 : migration 12 (anti-abus des demandes, purge des empreintes après 7 jours) |
| (non commis) | Phase 22 : migrations 13 (colonnes internes des commandes illisibles par le site) et 14 (index de conservation), versions de cache, scénarios de concurrence, kit distant complété, documentation |
| (non commis) | Phase 23 : « Mon compte » limité aux commandes du compte connecté, même pour un administrateur (`api.js`) ; migration 15 (réponses des fonctions `admin_*` sans colonne interne) ; tests `97_reponses_admin.sql` et `espace_client_admin.mjs` |
| (non commis) | Phase 25 : kit distant complété pour D11 et D12 (`tests_distants.mjs`, `controle_protection.sql`, `verif_kit.mjs`) |

Ce qui est vérifié **localement seulement** (PostgreSQL local ou PGlite avec un schéma Auth imité, passerelle simulée, faux serveur pour supabase-js) ne prouve pas le comportement du vrai Supabase : voir § 1 ter (incertitudes) et § 8 bis (tests distants à faire).

Chaque phase ci-dessous demande **une autorisation explicite distincte**. Une autorisation pour une phase ne vaut pas pour la suivante.

| Phase | Action | Qui | État |
|---|---|---|---|
| 0 | Corrections préalables du code (I1 à I7, voir § 1) et des audits (migrations 10 à 15, page d'administration) | Claude, en local | I1 à I7 **commises**. Migrations 10 à 15 et page d'administration **en local, non commises**. Migrations 10 et 11 testées sur PGlite et sur PostgreSQL 17.12 local ; migrations 12 à 15 **sur PGlite seulement**. Rien sur Supabase |
| 1 | Créer le compte et le projet de **test** | **le propriétaire, lui-même** | à faire — besoin d'un vrai Supabase |
| 2 | Relier la CLI au projet de test | le propriétaire (connexion personnelle) | à faire, autorisation à donner |
| 3 | Appliquer les 15 migrations + catalogue sur le projet de test | Claude ou le propriétaire | à faire, autorisation à donner |
| 4 | Secrets + déploiement de `create-order` sur le projet de test | idem | à faire, autorisation à donner |
| 5 | Planifier la libération des réservations (pg_cron) sur le projet de test | idem | à faire, autorisation à donner |
| 6 | Tests sur le projet de test (comptes fictifs uniquement) — kit `supabase/tests/distant/` | Claude | kit **prêt, jamais exécuté** ; autorisation à donner |
| 7 | Brancher le site sur le projet de test, **en local uniquement** — `supabase/tests/serveur_test.mjs` | Claude | outil **prêt, jamais branché** ; autorisation à donner |
| 8 | Projet de production, publication | plus tard | à donner, séparément |

---

## 1. Incompatibilités trouvées et corrections

Sources : documentation Supabase consultée le 14/12/2026 — [Clés d'API](https://supabase.com/docs/guides/getting-started/api-keys), [Migration vers les nouvelles clés](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys), [Sécuriser les Edge Functions](https://supabase.com/docs/guides/functions/auth), [Secrets des fonctions](https://supabase.com/docs/guides/functions/secrets).

Contexte : Supabase remplace les clés `anon` / `service_role` (des JWT) par des clés `sb_publishable_…` / `sb_secret_…` (pas des JWT) et annonce l'abandon des anciennes « début 2027 ». Le code accepte désormais les deux jeux de clés ; les tests tournent avec les deux.

| # | Problème | Correction (faite en local) |
|---|---|---|
| I1 | La clé serveur partait en `Authorization: Bearer` : refusé pour une `sb_secret_…`. | `serverHeaders()` (`handler.ts`) : une clé qui n'est pas un JWT va **uniquement** dans `apikey` ; l'ancienne clé `service_role` garde `apikey` + `Bearer`. |
| I2 | `index.ts` ne lisait que les anciennes variables. | `resolveKeys()` : `SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS` (clé `"default"`) d'abord, anciennes variables en secours, non obligatoires. Clé absente, illisible ou du mauvais type (clé publique à la place de la clé serveur…) → **503 pour toute commande**. Aucune valeur de clé dans les messages ni le journal. |
| I3 | Clé publique traitée comme un jeton ; `verify_jwt` incompatible. | Voir « Identité et `verify_jwt` » ci-dessous. `api.js` : invité → `apikey` seul ; client connecté → `Bearer <jeton du client>` ; ancienne clé `anon` → `Bearer` comme avant. |
| I4 | La limite par IP lisait la 1re valeur de `x-forwarded-for` (falsifiable). | Voir « Adresse IP » ci-dessous. |
| I5 | `construire.py` ne détectait que `service_role`. | `secrets_dans()` parcourt **tout** `boutique.json` : `sb_secret_…`, JWT de rôle autre que `anon` (dont `service_role`), jeton personnel Supabase `sbp_…`, clés Stripe, GitHub, AWS, Slack, clés privées, adresses de base avec mot de passe. `supabaseAnonKey` doit être `sb_publishable_…` ou un JWT `anon`. Tests : `tools/test_construire_secrets.py`. |
| I6 | supabase-js chargé depuis jsDelivr sans empreinte d'intégrité ; compatibilité avec les nouvelles clés. | Version **2.120.0** servie par le site (`assets/vendor/`), empreinte SRI ; reste à vérifier sur le projet de test (voir § 1 ter). |
| I7 | Les tests locaux ne peuvent pas viser un vrai projet. | **Kit prêt, jamais exécuté** : `supabase/tests/distant/` (voir § 8 bis). |

### Identité et `verify_jwt` (I3)

**Déploiement obligatoire : `supabase functions deploy create-order --no-verify-jwt`** (ou, dans `supabase/config.toml` créé par `supabase init` : `[functions.create-order]` puis `verify_jwt = false`).

Pourquoi : la vérification de jeton de la plateforme ne comprend pas les clés `sb_publishable_…` ; un invité qui n'envoie que la clé publique serait refusé (« Invalid JWT ») — démontré par le test « déploiement AVEC verify_jwt » de `create_order_cles.mjs`. Désactiver cette vérification n'ouvre rien : la fonction n'accorde aucun droit à l'appelant, la base n'est jamais exposée, et `handler.ts` décide lui-même :

| En-tête `Authorization` reçu | Traitement |
|---|---|
| absent | invité |
| `Bearer <clé publique du projet>` (publishable ou ancienne anon) | invité — une clé publique n'est **jamais** une identité |
| `Bearer <JWT de rôle authenticated>` | vérifié par `GET /auth/v1/user` ; valide → commande rattachée au compte ; sinon **401** |
| toute autre valeur (clé secrète, JWT `service_role`, texte quelconque, schéma autre que Bearer) | **401**, aucune commande |

### Adresse IP (I4)

- `x-forwarded-for` n'est **plus jamais lu**.
- Par défaut (aucun réglage), aucune IP n'est jugée fiable et **aucune limite par IP n'est appliquée** (migration 11). L'ancien compteur commun de 30 commandes par heure pour tous les clients est supprimé : un seul abus pouvait bloquer toute la boutique. Restent : la limite par téléphone (6 par heure) et les plafonds de stock tenu par les commandes non confirmées (`docs/backend.md`, « Protection des commandes »).
- `ORDER_TRUSTED_IP_HEADER=cf-connecting-ip` active un compteur par IP (30 par heure), un plafond de stock tenu par IP (12 unités) et un quota de demandes de disponibilité par IP (15 sur 24 h, migration 12), **seulement après vérification sur le projet de test** (phase 6, test 15) : l'en-tête doit être présent sur chaque requête et **écrasé** quand le navigateur en envoie un faux. **La documentation Supabase ne documente aucun en-tête d'IP client pour les Edge Functions** (pages « Rate limiting » et « Limits » relues le 14/12/2026) ; des retours de la communauté indiquent que Cloudflare le pose. Une valeur absente ou qui n'est pas une adresse IP est ignorée : pas de compteur IP pour cette requête.

### 1 ter. supabase-js et nouvelles clés (I6)

Mesure locale (clé `sb_publishable_…` fictive, faux serveur 127.0.0.1, en-têtes capturés) :

| Appel | 2.49.9 (avant) | 2.120.0 (retenue) |
|---|---|---|
| Fonction, sans session | `Bearer <clé publishable>` | **pas d'`Authorization`**, `apikey` seul |
| REST (tables), sans session | `Bearer <clé publishable>` | `Bearer <clé publishable>` (inchangé) |
| Connexion, renouvellement (`/auth/v1/token`) | `Bearer <clé publishable>` | `Bearer <clé publishable>` (inchangé) |
| Compte, REST, fonction, déconnexion avec session | `Bearer <jeton du client>` | `Bearer <jeton du client>` |

Cause : la bibliothèque met la clé en `Bearer` quand il n'y a pas de session (`fetchWithAuth`), et toujours pour le client d'authentification (`_initSupabaseAuthClient`). Depuis 2.110.4, elle ne le fait plus pour les fonctions avec une clé `sb_publishable_`/`sb_secret_`. Aucune version publiée (dernière : 2.120.0) ne le supprime pour REST et Auth : c'est le comportement de la bibliothèque officielle, que la documentation montre avec une clé publishable. L'acceptation de cet envoi par la plateforme réelle est **non vérifiée** (phase 7).

Sans incidence sur la sécurité de la commande : `create-order` est appelée par `api.js` lui-même (pas par la bibliothèque) et une clé publique n'y est jamais une identité (I3).

Fait (local) :
1. `assets/vendor/supabase-js-2.120.0.umd.js` : copie exacte du fichier npm `dist/umd/supabase.js` ; licences dans `supabase-js-2.120.0.LICENSE.txt` ; `.gitattributes` empêche toute conversion de fin de ligne.
2. `api.js` le charge avec `integrity` (SHA-384) : un fichier modifié n'est pas exécuté (`Mon compte` passe alors en mode indisponible, la commande invitée reste possible). Plus aucun script tiers.
3. Toujours chargé seulement quand Supabase est configuré (jamais en mode p15).

Test automatique de ce tableau, sur le fichier servi : `node supabase/tests/supabase_js_entetes.mjs` (15 contrôles, dont l'empreinte SRI). Il fige ce que la bibliothèque **envoie** ; il ne dit rien de ce que la plateforme **accepte**.

**Incertain tant que le projet de test n'est pas branché (phase 7)** :

| Comportement | Ce qui est sûr | Ce qui reste à vérifier |
|---|---|---|
| Connexion, inscription, renouvellement (`/auth/v1/token`, `/signup`) avec `Bearer <clé publishable>` | c'est l'envoi de la bibliothèque officielle, dans toutes les versions | que la passerelle l'accepte (documentation muette) |
| Lecture de tables sans session avec `Bearer <clé publishable>` | le site ne lit aucune table sans session | idem ; sans incidence pour la boutique aujourd'hui |
| Appels avec session (`Bearer <jeton du client>`) | conforme à la documentation | durée du jeton, renouvellement automatique dans un vrai navigateur |
| Fonction `create-order` | appelée par `api.js` (invité : `apikey` seul ; connecté : jeton du client) | réponse réelle de la plateforme avec `--no-verify-jwt` |
| Clé `sb_secret_…` | la bibliothèque **l'accepterait sans erreur** : seule la vérification du dépôt l'empêche d'être publiée (ci-dessous) | refus par la plateforme d'une clé secrète venant d'un navigateur |

### 1 quater. Aucun secret dans les fichiers publics

Le dépôt est public et le site est servi tel quel. `tools/secrets_publics.py` repère, sans afficher leur valeur : `sb_secret_…`, JWT de rôle autre que `anon` (dont `service_role` et jetons d'utilisateur), valeur affectée à une variable `…SERVICE_ROLE…` / `…SECRET…`, jetons Supabase `sbp_…`, Stripe, GitHub, AWS, Slack, clés privées, adresses de base avec mot de passe. Permis : `sb_publishable_…`, ancienne clé `anon`, exemples de documentation (`sb_secret_…`), adresse locale par défaut de l'outil Supabase. Les fichiers `.env` locaux (exclus du dépôt) ne sont pas lus.

- `python tools/secrets_publics.py` : tout le dépôt (pages, `assets/`, `boutique/`, `demos/`, documentation, tests), hors `_archive/`.
- `python tools/construire.py` (et `--verifier`) : refuse de générer ou de valider si un secret est dans `boutique.json`, un fichier à générer, un fichier déjà présent (un `config.js` modifié à la main) ou un fichier commun (`assets/css`, `js`, `fonts`, `vendor`).
- Tests : `python -I tools/test_secrets_publics.py` (clés fictives créées à l'exécution, essais dans une copie temporaire de `demos/comptoir`).

Reste à faire sur le projet de test (phase 7) : connexion, inscription, renouvellement de session, déconnexion, lecture « Mon compte » avec la clé publishable.

## 2. Phase 1 — Projet de test (le propriétaire, lui-même)

> Claude ne crée aucun compte, ne demande aucun mot de passe et ne se connecte pas à votre place.

1. Créer un compte sur supabase.com avec **l'adresse de la boutique** (pas une adresse personnelle), double authentification activée.
2. Créer une organisation « Aura Parfum », puis un projet **`aura-parfum-test`** (projet jetable, réservé aux essais).
3. **Région : West EU (Paris) — `eu-west-3`.** Supabase n'a pas de région en Afrique ; les câbles sous-marins de Dakar atterrissent en Europe (Portugal, France), Paris est la plus proche disponible. Alternatives : Ireland, London. **La région ne peut plus être changée ensuite.** (Latence réelle depuis Dakar : non mesurée.)
4. Mot de passe de la base : généré par Supabase, rangé dans un gestionnaire de mots de passe. **Ne le transmettre à personne, ni à Claude.**
5. Options du projet :
   - Data API : laisser activée, schéma exposé : `public` uniquement.
   - Ne pas cocher d'option qui créerait des tables d'exemple.
6. Settings → API Keys : créer les nouvelles clés si le bouton « Create new API keys » apparaît. Noter uniquement l'**URL du projet** et la **clé publishable** (publiques). La clé secrète reste dans Supabase.

**À savoir avant la production (décision du propriétaire) :** l'offre gratuite met en pause les projets inactifs et n'inclut pas de sauvegardes quotidiennes ; pour la boutique réelle, une offre payante est à envisager (tarifs sur supabase.com).

## 3. Authentification (projet de test, puis production)

Authentication → Settings / URL Configuration :

| Réglage | Valeur |
|---|---|
| Site URL | `https://ibrahima-sarr14.github.io/Aura-parfum/` (test local : `http://127.0.0.1:8790/`) |
| Redirect URLs | les mêmes adresses, `…/compte.html` inclus |
| Fournisseur | E-mail uniquement |
| Confirmation de l'e-mail | **activée** (le site gère déjà le message « confirmez votre e-mail ») |
| Longueur minimale du mot de passe | 8 (comme le formulaire du site) |
| Inscriptions | ouvertes |
| Connexions anonymes (« Allow anonymous sign-ins ») | **désactivées** : sinon n'importe qui obtient un jeton `authenticated` sans compte (contrôlé par le kit I7, étape ecriture) |
| Double authentification (MFA) | activer le TOTP. **Imposée par la base pour les administrateurs** (migration 11) : `is_admin()` exige un jeton de niveau `aal2` (revendication `aal` du JWT Supabase Auth). Un administrateur connecté par mot de passe seul n'a aucun droit d'administration tant qu'il n'a pas validé son second facteur. L'inscription du facteur et la validation du code se font dans `administration.html` (phase 19). Prérequis du compte propriétaire : `docs/backend.md`, « Prérequis du compte propriétaire ». **Non vérifié sur la plateforme** : présence réelle de `aal: aal2` dans le jeton après validation (contrôle manuel, § 8) |
| Envoi des e-mails | le serveur d'envoi par défaut de Supabase est très limité : pour la production, configurer un SMTP de la boutique |

## 4. Phase 2 — Outils et liaison (le propriétaire)

Installés sur ce poste : Node 26, Git, Python. **Absents :** CLI Supabase, Deno, Docker, psql.

```powershell
npx supabase@latest --version          # CLI sans installation globale (téléchargement npm)
npx supabase@latest login              # ouvre le navigateur : connexion personnelle du propriétaire
npx supabase@latest link --project-ref <ref-du-projet-de-test>
```

`link` demande le mot de passe de la base : **le propriétaire le saisit lui-même** dans son terminal. Les fichiers locaux de la CLI (`supabase/.temp/`) sont déjà ignorés par Git.

Deno n'est pas nécessaire au déploiement (la plateforme compile la fonction) ; il permettrait seulement de vérifier `index.ts` localement (`deno check`).

## 5. Phase 3 — Migrations et catalogue

**Avant :** vérifier que la base est neuve (SQL Editor, lecture seule) :

```sql
select table_name from information_schema.tables where table_schema = 'public';           -- attendu : aucune ligne
select count(*) from auth.users;                                                         -- attendu : 0
select version, name from supabase_migrations.schema_migrations;                         -- attendu : aucune ligne ou table absente
```

Si une de ces requêtes renvoie quelque chose : **arrêt**, rien n'est écrasé ni supprimé.

**Appliquer :**

```powershell
npx supabase@latest db push --dry-run   # liste les 15 migrations, n'applique rien
npx supabase@latest db push             # applique, dans l'ordre des noms (130100 → 131500)
```

Puis le catalogue : contenu de `supabase/seed.sql` dans le SQL Editor (idempotent, une transaction).

**Interdit sur un projet qui contient des données :** `supabase db reset --linked` (efface la base).

**Après :** exécuter `supabase/verifier_projet.sql` (lecture seule, 23 contrôles, dont le n° 22 : colonnes internes des commandes illisibles par le site, et le n° 23 : aucune fonction `admin_*` ne renvoie de ligne complète de commande) — tout doit être `OK`, sauf « administrateur propriétaire déclaré » tant que le compte n'existe pas. Puis :

```sql
select version, name from supabase_migrations.schema_migrations order by version;   -- 15 lignes
```

Premier administrateur : après l'inscription du propriétaire sur le site de test,
`insert into public.admin_users (user_id, role) values ('<uuid du compte>', 'proprietaire');`

## 6. Phase 4 — Fonction `create-order`

**`supabase/config.toml` : non fourni, volontairement.**
- Le CLI le crée avec `supabase init`, et le champ `project_id` y est obligatoire.
- Les versions récentes du CLI créent `config.jsonc` par défaut (`supabase config convert --to toml` le convertit).
- La validité d'un fichier écrit à la main ne peut pas être vérifiée sans le CLI : rien n'est inventé ici.

Après `supabase init`, ajouter dans ce fichier la section documentée par Supabase :

```toml
[functions.create-order]
verify_jwt = false
```

Le drapeau `--no-verify-jwt` du déploiement a le même effet et prime sur le fichier. **Le garder dans la commande de déploiement**, même si le fichier existe : un fichier régénéré sans cette section rendrait la fonction inaccessible aux invités (« Invalid JWT »).

Pré-requis : corrections I1 à I6 faites, testées en local et commises (`3445bc2`, `5ee04fc`). Les migrations 12 à 15 n'ont été exécutées que sur PGlite : relancer d'abord toutes les suites sur PostgreSQL 17 réel, dont `concurrence.mjs` (scénarios 14 à 22). Dernière exécution des suites PostgreSQL 17.12 : 14/12/2026, toutes réussies, **avant la migration 11** ; la migration 11 n'a été exécutée que sur PGlite (une connexion) : relancer les suites PostgreSQL, dont la concurrence, avant la phase 3 (voir `docs/backend.md` § 4).

```powershell
npx supabase@latest secrets set ORDER_ALLOWED_ORIGINS="http://127.0.0.1:8790"     # test local ; production : https://ibrahima-sarr14.github.io
npx supabase@latest secrets set ORDER_HASH_SALT="<64 caractères aléatoires>"
npx supabase@latest functions deploy create-order --no-verify-jwt
```

`--no-verify-jwt` est **obligatoire** (§ 1, « Identité et `verify_jwt` »). `ORDER_TRUSTED_IP_HEADER` n'est défini qu'après le test 15 de la phase 6.

Générer le sel sur le poste sans l'afficher dans un fichier du dépôt, par exemple :
`node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` puis le coller directement dans la commande.

Clés serveur : fournies automatiquement à la fonction (`SUPABASE_SECRET_KEYS` / `SUPABASE_PUBLISHABLE_KEYS`, ou `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_ANON_KEY` pour les anciennes). **Jamais** dans `boutique.json`, un fichier JS, `.env` suivi par Git, ni un message.

Si un secret manque, `index.ts` répond **503 à toute commande** (aucun mode dégradé) — contrôle 1 de la phase 6.

## 7. Phase 5 — Libération automatique des réservations

**État : rien n'est planifié.** Ni la libération des réservations expirées ni la purge des empreintes (`_purge_source_keys`, au-delà de 7 jours) ne tournent seules. Aujourd'hui, elles ne s'exécutent qu'à chaque nouvelle commande.

`place_order` libère déjà, au passage, les réservations expirées des formats qu'il demande. Pour libérer aussi les autres :

1. Integrations → Cron : activer `pg_cron`.
2. SQL Editor :

```sql
select cron.schedule('aura-liberer-reservations', '*/15 * * * *',
                     $$select public.release_expired_reservations()$$);
```

Facultatif, sur décision : purge des empreintes indépendante des commandes.

```sql
select cron.schedule('aura-purger-empreintes', '17 3 * * *',
                     $$select public._purge_source_keys(1000)$$);
```

Les tâches s'exécutent avec le rôle qui les a créées (`postgres`, propriétaire des fonctions) ; aucun droit n'est ouvert au site. Contrôle :

```sql
select jobid, jobname, schedule, active from cron.job;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
```

Garanties déjà testées en local (PostgreSQL 17, plusieurs connexions) : une réservation n'est libérée qu'une fois, une réservation active non expirée n'est jamais libérée, réservé = somme des réservations actives, chaque libération est tracée dans `stock_movements`. Sur le projet, `verifier_projet.sql` (contrôles 16 et 17) recontrôle la cohérence.

## 8. Phase 6 — Tests sur le projet de test

**Contrôles manuels ajoutés par la migration 11.** Les points 1 et 2 sont désormais automatisés par l'étape `administration` du kit (compte administrateur de test). Les points 3 et 4 restent manuels :

1. Compte administrateur de test **sans** second facteur : un appel `admin_release_expired_reservations()` (SQL ou API, avec son jeton) doit répondre `AURA:acces_refuse`.
2. Même compte, TOTP inscrit et code validé : décoder le jeton d'accès (sans l'afficher en entier) et constater `aal: "aal2"` ; le même appel doit alors réussir.
3. Retrait du facteur : le jeton reste `aal2` jusqu'à son renouvellement (comportement documenté par Supabase) ; après renouvellement, l'appel doit de nouveau être refusé.
4. `select * from public.order_protection_settings;` : réglages attendus (ou ceux décidés par le propriétaire).

Comptes **fictifs** uniquement (`@exemple.test` ne reçoit pas d'e-mail : utiliser des adresses de test que le propriétaire contrôle, ou confirmer les comptes depuis le tableau de bord). Aucune vraie commande.

| # | Test | Attendu |
|---|---|---|
| 1 | Secret retiré puis remis | 503 sans détail, puis fonctionnement normal |
| 2 | Commande invitée | référence `AUR-AAAA-NNNNNN`, montants de la base |
| 3 | Commande avec compte | rattachée au compte, visible dans « Mon compte » |
| 4 | Prix falsifié dans la requête | ignoré |
| 5 | Produit inexistant / format épuisé | 409, aucune commande |
| 6 | Même clé envoyée plusieurs fois en parallèle | une seule commande |
| 7 | Réponse perdue puis nouvel essai | même référence |
| 8 | Réservation, expiration, libération par pg_cron | stock cohérent |
| 9 | Client B lit les commandes de A (API REST directe) | 0 ligne |
| 10 | Écriture directe dans `orders`, `inventory`, prix | refusée |
| 11 | Appel direct de `place_order` / `create_order_checked` avec la clé publique | refusé |
| 12 | Jeton modifié ou expiré | 401 |
| 13 | Origine non autorisée / OPTIONS | 403 / 204 |
| 14 | 7e commande du même téléphone dans l'heure | 429 |
| 15 | En-têtes IP reçus par la fonction (`cf-connecting-ip`, `x-forwarded-for` falsifié) | la limite par IP n'est pas contournable |
| 16 | `verifier_projet.sql` après les tests | cohérence du stock |

Concurrence : les tests en parallèle passent par l'API réelle (plusieurs requêtes HTTP simultanées), comme en local.

### 8 bis. Kit de tests distants (I7) — prêt, jamais exécuté

Les suites locales créent leur propre base, leurs rôles et le schéma `auth` : elles ne visent jamais un vrai projet. Pour le projet de **test** (jamais la production), le kit `supabase/tests/distant/` est prêt ; procédure complète dans `supabase/tests/distant/LISEZMOI.md`.

- **Cible explicite** : `AURA_PROJET_TEST`, `AURA_TEST_SUPABASE_URL` (exactement `https://<ref>.supabase.co`) et `AURA_TEST_PUBLISHABLE_KEY`, lues dans les variables de la session ; toute valeur en forme de clé secrète est refusée ; `AURA_PROJET_PRODUCTION` est toujours refusée ; chaque requête est contrôlée avant envoi (aucune autre adresse possible).
- **Écritures** : étapes `ecriture`, `protection` et `administration`, avec `AURA_TEST_CONFIRMER=projet-de-test-<ref>` ; commandes et demandes fictives marquées « TEST I7 ».
- **Étapes ajoutées en phase 22** :
  - `protection` : quotas et doublons des demandes (migration 12), colonnes internes illisibles (migration 13) ;
  - `administration` : compte administrateur de test, refus en aal1, TOTP réel calculé par le kit, aal2, pagination, filtres, acceptation, annulation, déconnexion, réponse perdue.
- **`preparer.sql`** (SQL Editor) : marqueur du projet de test (schéma `aura_test`, sans droit pour le site), stock fictif de quatre formats, fonctions d'aide ; refus si la base contient une commande non marquée TEST. Aucune suppression, aucun changement de prix ou de droits.
- **Ajouts de la phase 25** (D11 et D12) :
  - « Mon compte » isolé : client A, comptes A et B, administrateur aal2, compte sans fiche ;
  - réponses des fonctions `admin_*` limitées aux 14 champs ;
  - `_admin_*` refusées au visiteur, au client et à l'administrateur aal2 ;
  - frais de livraison sur une commande fictive « sur devis ».
- **`controle_protection.sql`** (SQL Editor), 12 contrôles : quota par IP, plafond global, purge des empreintes, droits par colonne ; migration 15 : type de réponse, droits EXECUTE, réponse réelle en administrateur aal2. Tout est annulé à la fin du script.
- **Après** : `controles_apres_tests.sql` (lecture seule, pg_cron compris) puis `supabase/verifier_projet.sql`.
- **Vérifié seulement en local, avec des valeurs fictives** : `node supabase/tests/distant/verif_kit.mjs`, 64 contrôles :
  - faux Supabase en mémoire, versions correcte et défectueuse ;
  - étapes `protection` et `administration` contre la passerelle locale imitée ;
  - scripts SQL sur PGlite.

  Aucun résultat sur le vrai Supabase n'existe encore.
- **Nettoyage** : le projet de test est jetable ; il est supprimé avant de créer la production. Aucune commande de test n'existe jamais en production.

## 9. Phase 7 — Site branché sur le projet de test (local uniquement)

Outil prêt, jamais branché sur un vrai projet : `supabase/tests/serveur_test.mjs`. Il sert le site sur `http://127.0.0.1:8790` et ajoute **en mémoire** l'adresse et la clé publishable du projet de test à `assets/js/config.js` au moment où le navigateur le demande. `boutique.json`, `config.js` et les pages ne sont jamais modifiés : le site publié reste en mode p15.

Démarrage (PowerShell, à la racine du dépôt) :

```powershell
$env:AURA_PROJET_TEST = "<ref du projet de test>"
$env:AURA_TEST_SUPABASE_URL = "https://<ref du projet de test>.supabase.co"
$env:AURA_TEST_PUBLISHABLE_KEY = "<clé sb_publishable_ du projet de test>"
node supabase/tests/serveur_test.mjs
```

Puis ouvrir `http://127.0.0.1:8790/` (et non `localhost` : l'origine autorisée par `ORDER_ALLOWED_ORIGINS` est `127.0.0.1`). Un bandeau rouge « ENVIRONNEMENT DE TEST » s'affiche sur chaque page. Autre port : `--port 8791` (l'ajouter alors à `ORDER_ALLOWED_ORIGINS`).

Arrêt : `Ctrl+C` dans le terminal, puis `Remove-Item Env:AURA_*` (ou fermer le terminal).

Sans aucune des trois variables, le serveur sert le site tel quel (mode p15). Une variable manquante, une URL qui ne correspond pas au projet déclaré ou une clé secrète : refus de démarrer (code 2), sans afficher la valeur. Écoute sur 127.0.0.1 uniquement ; en-tête `Host` étranger refusé ; seuls les fichiers que GitHub Pages publierait sont servis. Tests : `node supabase/tests/serveur_test_verif.mjs` (valeurs fictives).

Parcours à refaire : commande invitée, compte, « Mon compte », renvoi WhatsApp (ouverture simulée), erreurs.

## 10. Plus tard — production

Projet `aura-parfum` séparé (même procédure), offre adaptée, SMTP de la boutique, `ORDER_ALLOWED_ORIGINS=https://ibrahima-sarr14.github.io`, clés publiques dans `boutique.json`, régénération du site, version `?v=` des pages, une commande réelle de contrôle, puis publication — chaque étape sur autorisation.
