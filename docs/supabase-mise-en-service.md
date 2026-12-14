# Mise en service sur un vrai Supabase — procédure (étape 2 bis)

État : **procédure préparée, rien n'est exécuté.** Aucun projet Supabase n'existe, aucune migration distante, aucune fonction déployée, aucun secret configuré. Le site publié (p15) reste sans clé Supabase et fonctionne comme aujourd'hui.

Chaque phase ci-dessous demande **une autorisation explicite distincte**. Une autorisation pour une phase ne vaut pas pour la suivante.

| Phase | Action | Qui | Autorisation |
|---|---|---|---|
| 0 | Corrections préalables du code (voir § 1) | Claude, en local | **faite (I1 à I5, non commise)** |
| 1 | Créer le compte et le projet de **test** | **le propriétaire, lui-même** | — |
| 2 | Relier la CLI au projet de test | le propriétaire (connexion personnelle) | à donner |
| 3 | Appliquer les 9 migrations + catalogue sur le projet de test | Claude ou le propriétaire | à donner |
| 4 | Secrets + déploiement de `create-order` sur le projet de test | idem | à donner |
| 5 | Planifier la libération des réservations (pg_cron) sur le projet de test | idem | à donner |
| 6 | Tests sur le projet de test (comptes fictifs uniquement) | Claude | à donner |
| 7 | Brancher le site sur le projet de test, **en local uniquement** | Claude | à donner |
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
| I7 | Les tests locaux ne peuvent pas viser un vrai projet. | **Stratégie préparée** (voir § 8 bis). |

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
- Par défaut (aucun réglage), aucune IP n'est jugée fiable : **toutes les commandes partagent un même compteur « IP » de 30 commandes par heure**. C'est prudent (une IP inventée ne contourne rien) mais, en cas d'abus, des clients légitimes peuvent recevoir « trop de commandes » pendant au plus une heure (ils peuvent toujours écrire sur WhatsApp). La limite par téléphone (6 par heure) reste active.
- `ORDER_TRUSTED_IP_HEADER=cf-connecting-ip` active un compteur par IP, **seulement après vérification sur le projet de test** (phase 6, test 15) : l'en-tête doit être présent sur chaque requête et **écrasé** quand le navigateur en envoie un faux. La documentation Supabase ne le garantit pas ; des retours de la communauté indiquent qu'il est posé par Cloudflare devant les fonctions. Une valeur absente ou qui n'est pas une adresse IP retombe sur le compteur commun.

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

- `python tools/secrets_publics.py` : tout le dépôt (pages, `assets/`, `boutique/`, `vercel.json`, `aura-vercel/`, `demos/`, documentation, tests), hors `_archive/`.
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
| Double authentification (MFA) | activée et **obligatoire pour les administrateurs** |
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
npx supabase@latest db push --dry-run   # liste les 9 migrations, n'applique rien
npx supabase@latest db push             # applique, dans l'ordre des noms (130100 → 130900)
```

Puis le catalogue : contenu de `supabase/seed.sql` dans le SQL Editor (idempotent, une transaction).

**Interdit sur un projet qui contient des données :** `supabase db reset --linked` (efface la base).

**Après :** exécuter `supabase/verifier_projet.sql` (lecture seule, 18 contrôles) — tout doit être `OK`, sauf « administrateur propriétaire déclaré » tant que le compte n'existe pas. Puis :

```sql
select version, name from supabase_migrations.schema_migrations order by version;   -- 9 lignes
```

Premier administrateur : après l'inscription du propriétaire sur le site de test,
`insert into public.admin_users (user_id, role) values ('<uuid du compte>', 'proprietaire');`

## 6. Phase 4 — Fonction `create-order`

Pré-requis : corrections I1 à I5 faites et testées en local (fait, non commis).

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

`place_order` libère déjà, au passage, les réservations expirées des formats qu'il demande. Pour libérer aussi les autres :

1. Integrations → Cron : activer `pg_cron`.
2. SQL Editor :

```sql
select cron.schedule('aura-liberer-reservations', '*/15 * * * *',
                     $$select public.release_expired_reservations()$$);
```

La tâche s'exécute avec le rôle qui l'a créée (`postgres`, propriétaire des fonctions) ; aucun droit n'est ouvert au site. Contrôle :

```sql
select jobid, jobname, schedule, active from cron.job;
select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
```

Garanties déjà testées en local (PostgreSQL 17, plusieurs connexions) : une réservation n'est libérée qu'une fois, une réservation active non expirée n'est jamais libérée, réservé = somme des réservations actives, chaque libération est tracée dans `stock_movements`. Sur le projet, `verifier_projet.sql` (contrôles 16 et 17) recontrôle la cohérence.

## 8. Phase 6 — Tests sur le projet de test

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

### 8 bis. Stratégie des tests distants (I7)

Les suites locales créent leur propre base, leurs rôles et le schéma `auth` : elles ne visent jamais un vrai projet. Pour le projet de **test** (jamais la production), un script `supabase/tests/distant/` sera écrit, sur autorisation, selon ces règles :

1. **Cible explicite** : `SUPABASE_URL` et la clé publishable lues dans des variables d'environnement du poste ; le script refuse de tourner si l'adresse n'est pas celle du projet de test déclaré (`AURA_PROJET_TEST=<ref>`). Aucune clé secrète : tout passe par l'API publique, comme le site.
2. **Comptes fictifs** créés par le propriétaire (deux comptes, adresses de test qu'il contrôle) ; leurs mots de passe saisis par lui dans les variables d'environnement, jamais dans un fichier.
3. **Même contenu que `create_order.mjs` et `create_order_cles.mjs`**, réécrit en appels HTTP purs : commande invitée et connectée, prix falsifié, produit invalide, format épuisé, clé répétée en parallèle, réponse perdue, isolation A/B, écritures directes refusées, jetons falsifiés, CORS, 429, en-têtes IP. Remarque « TEST » dans chaque commande.
4. **Données de stock** (format épuisé, réservation, expiration) : préparées par le propriétaire avec `supabase/tests/distant/preparer.sql` (à écrire), exécuté dans l'éditeur SQL du projet de test ; contrôle final par `supabase/verifier_projet.sql`.
5. **Nettoyage** : le projet de test est jetable ; il est supprimé ou réinitialisé (`db reset --linked` permis **uniquement** sur ce projet) avant de créer la production. Aucune commande de test n'existe jamais en production.

## 9. Phase 7 — Site branché sur le projet de test (local uniquement)

Pré-requis : I6 traité (§ 1 ter). Renseigner `supabaseUrl` et `supabaseAnonKey` (clé **publishable**) dans une **copie locale** de la configuration, servir le site en `http://127.0.0.1:8790`, refaire le parcours : commande invitée, compte, « Mon compte », renvoi WhatsApp (ouverture simulée), erreurs. `boutique.json` du dépôt reste vide : le site publié reste en mode p15.

## 10. Plus tard — production

Projet `aura-parfum` séparé (même procédure), offre adaptée, SMTP de la boutique, `ORDER_ALLOWED_ORIGINS=https://ibrahima-sarr14.github.io`, clés publiques dans `boutique.json`, régénération du site, version `?v=` des pages, une commande réelle de contrôle, puis publication — chaque étape sur autorisation.
