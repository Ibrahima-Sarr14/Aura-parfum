# Kit I7 — tests sur le vrai projet Supabase de TEST

**Jamais sur la production.** Ce kit n'a encore jamais été exécuté sur un vrai projet. Ses protections et sa logique ont été vérifiées uniquement avec des valeurs fictives (`verif_kit.mjs` : faux Supabase en mémoire, passerelle locale imitée et base locale PGlite). Cela ne prouve rien sur le comportement réel de Supabase.

Chaque exécution réelle demande une **autorisation explicite** du propriétaire (phase 6 de `docs/supabase-mise-en-service.md`).

## Contenu

| Fichier | Rôle | Écrit dans le projet ? |
|---|---|---|
| `cible.mjs` | Contrôle la cible : projet de test déclaré, URL qui correspond, clé publishable, refus de toute clé secrète. Partagé avec `supabase/tests/serveur_test.mjs`. | — |
| `preparer.sql` | SQL Editor du projet de test : marqueur du projet, fonctions d'aide `aura_test.*`, stock fictif de 4 formats. | oui (stock de test seulement) |
| `tests_distants.mjs` | Tests HTTP, en cinq étapes : `lecture`, `ecriture`, `expiration`, `protection`, `administration`. | étapes `ecriture`, `protection`, `administration` (données fictives « TEST I7 ») |
| `controle_protection.sql` | SQL Editor : migrations 12 à 15 (seuils, quotas par téléphone et par IP, doublon, plafond global, purge des empreintes, droits par colonne ; réponses des fonctions `admin_*` et droits EXECUTE). | **non** : tout est annulé à la fin du script |
| `controles_apres_tests.sql` | SQL Editor, lecture seule : cohérence après les tests, pg_cron. | non |
| `verif_kit.mjs` | Banc d'essai local du kit (valeurs fictives, aucun réseau extérieur). | non |

Le kit réutilise sans le modifier `supabase/verifier_projet.sql` (23 contrôles de privilèges, RLS, fonctions et stock).

## Protections contre une mauvaise cible

1. **Trois variables obligatoires**, sinon refus :
   - `AURA_PROJET_TEST` : l'identifiant (ref) du projet de test ;
   - `AURA_TEST_SUPABASE_URL` : elle doit valoir **exactement** `https://<ref>.supabase.co` ;
   - `AURA_TEST_PUBLISHABLE_KEY` : une clé `sb_publishable_…`.
2. **Refus de toute valeur qui ressemble à une clé secrète** dans une variable `AURA_` : `sb_secret_…`, JWT `service_role`, jeton `sbp_…`. Le message ne cite jamais la valeur.
3. **`AURA_PROJET_PRODUCTION`** (conseillé) : la ref de la production. Le kit refuse toujours de la viser.
4. **Écritures : confirmation explicite.** Les étapes `ecriture`, `protection` et `administration` exigent `AURA_TEST_CONFIRMER=projet-de-test-<ref>`, sinon refus. `controle_protection.sql` refuse de s'exécuter sans le marqueur posé par `preparer.sql`.
5. **Une seule adresse possible.** Chaque requête est vérifiée avant l'envoi : uniquement `https://<ref>.supabase.co/…`. Si une réponse annonce un autre projet (en-tête `sb-project-ref`), le kit s'arrête.
6. **Contrôles de `preparer.sql`** :
   - il refuse si ses deux valeurs ne sont pas remplacées et cohérentes ;
   - il refuse si le marqueur `aura_test` désigne un autre projet ;
   - il refuse si la base contient **une seule commande non marquée « TEST »** (base réelle, peut-être la production) ;
   - il refuse si les migrations manquent.

   Il ne contient ni suppression, ni réinitialisation, ni changement de prix ou de droits. Le banc d'essai le vérifie.
7. **Rien n'est affiché** : ni la clé publishable, ni la clé secrète facultative, ni les mots de passe, ni le secret TOTP du compte administrateur de test, ni les jetons de session. Le journal les masque.
8. **Seules les données du kit sont touchées.** L'étape `administration` accepte et annule uniquement des demandes qu'elle a créées, puis annule les demandes « TEST I7 » encore à vérifier. Elle n'agit sur aucune autre commande.

## Préalables (le propriétaire)

- Phases 1 à 5 faites sur le **projet de test** :
  - migrations, catalogue et `verifier_projet.sql` OK ;
  - `create-order` déployée avec `--no-verify-jwt` ;
  - `ORDER_ALLOWED_ORIGINS` contient `http://127.0.0.1:8790` ;
  - pg_cron planifié.
- Inscription anonyme **désactivée** : Authentication → Sign In / Providers → « Allow anonymous sign-ins » décoché.
- Deux comptes de test (A et B) créés et confirmés par le propriétaire, avec des adresses qu'il contrôle. Leurs mots de passe ne vont que dans les variables d'environnement de sa session de terminal, **jamais dans un fichier ni dans un message**.
- Pour l'étape `administration` : un **compte administrateur de test** distinct du compte propriétaire réel.
  - Le créer et le confirmer, puis le déclarer dans le projet de test : `insert into public.admin_users (user_id, role) values ('<id>', 'vente');`.
  - Inscrire son second facteur TOTP une fois, depuis `administration.html` servie localement.
  - Le secret base32 affiché à l'inscription sert à `AURA_TEST_ADMIN_TOTP_SECRET`. C'est le secret d'un compte **de test** : ne jamais utiliser celui du propriétaire réel.

## Procédure (PowerShell, dans le dossier du dépôt)

Variables de la session (rien n'est écrit sur le disque ; elles disparaissent à la fermeture du terminal) :

```powershell
$env:AURA_PROJET_TEST = "<ref du projet de test>"
$env:AURA_TEST_SUPABASE_URL = "https://<ref du projet de test>.supabase.co"
$env:AURA_TEST_PUBLISHABLE_KEY = "<clé sb_publishable_ du projet de test>"
$env:AURA_PROJET_PRODUCTION = "<ref de la production, si elle existe>"
```

1. **Lecture seule** (n'écrit rien) :

   ```powershell
   node supabase/tests/distant/tests_distants.mjs --etape lecture
   ```

   Elle vérifie :
   - la clé ;
   - les en-têtes `apikey` / `Authorization` sur la vraie passerelle ;
   - la RLS et les privilèges vus du visiteur ;
   - les fonctions sensibles ;
   - le CORS.

   Les lignes `OBSERVÉ` relèvent ce que la passerelle accepte de supabase-js (`Bearer <clé publishable>`) : à reporter dans `docs/supabase-mise-en-service.md` § 1 ter.

2. **SQL Editor du projet de test** : coller `preparer.sql`, remplacer ses deux valeurs, exécuter. Le résultat attendu est :
   - GRAND-SOIR à 0 ;
   - BACCARAT à 1 ;
   - AMBER-OUD à 4 (les commandes non confirmées en tiennent au plus 2, migration 11) ;
   - LATTAFA-ASAD à 30 (demandes de disponibilité des étapes `protection` et `administration`) ;
   - NAXOS non suivi.

3. **Écritures** (commandes fictives « TEST I7 », connexions des comptes de test) :

   ```powershell
   $env:AURA_TEST_CONFIRMER = "projet-de-test-<ref du projet de test>"
   $env:AURA_TEST_COMPTE_A_EMAIL = "<compte de test A>"
   $env:AURA_TEST_COMPTE_A_MOT_DE_PASSE = "<saisi par le propriétaire>"
   $env:AURA_TEST_COMPTE_B_EMAIL = "<compte de test B>"
   $env:AURA_TEST_COMPTE_B_MOT_DE_PASSE = "<saisi par le propriétaire>"
   node supabase/tests/distant/tests_distants.mjs --etape ecriture
   ```

   Facultatif, pour vérifier que la plateforme **refuse** une clé secrète venant d'un navigateur : `$env:AURA_TEST_SECRET_KEY` (jamais affichée, utilisée pour cette seule requête). À omettre en cas de doute : le test est alors « NON TESTÉ ».

   L'étape crée environ 20 commandes. Sans IP vérifiée, il n'y a plus de limite commune (migration 11) : seule la limite par téléphone s'applique. **Ne pas la relancer dans l'heure ni avant l'étape 4** : les réservations encore actives d'AMBER-OUD feraient reporter les suivantes et fausseraient les résultats.

4. **Expiration et pg_cron** : SQL Editor, `select aura_test.vieillir_reservations();`. Attendre le passage de pg_cron (15 minutes au plus), puis :

   ```powershell
   node supabase/tests/distant/tests_distants.mjs --etape expiration
   ```

5. **Protections des migrations 12, 13 et 15, et « Mon compte »** (demandes de disponibilité, colonnes internes, D11, D12) :

   ```powershell
   node supabase/tests/distant/tests_distants.mjs --etape protection
   ```

   L'étape vérifie :
   - 3 demandes par téléphone, puis 429 ; le message ne contient aucun seuil ;
   - le doublon (409) ;
   - qu'un numéro bloqué pour les demandes passe toujours une commande ordinaire ;
   - qu'aucun stock n'est réservé par une demande ;
   - que les commandes sont illisibles au visiteur ;
   - que le compte A lit ses commandes, mais pas `source_keys`, `stock_hold_skipped`, `idempotency_key`, `request_hash`, ni `select=*` ;
   - D11 : la requête de « Mon compte » (celle d'`assets/js/api.js` : fiche client du compte connecté, puis ses commandes) renvoie exactement les commandes que la RLS laisse lire au compte A ; avec le compte B (facultatif) : chacun ne voit que les siennes, fiches distinctes, B ne lit rien de A, même en filtrant sur la fiche de A ;
   - D12 : les trois fonctions `admin_*` et les trois fonctions internes `_admin_*` sont refusées au compte A.

   Elle laisse 4 demandes « TEST I7 » à vérifier : l'étape `administration` les annule.

   Puis, dans le SQL Editor, `controle_protection.sql` (12 contrôles). Ce script vérifie le quota par IP, le plafond global et la purge des empreintes : ces contrôles ne sont pas faisables en HTTP sans forger d'IP ni attendre 7 jours. Contrôles 10 à 12 (migration 15) : type de réponse des fonctions `admin_*` (14 champs) ; droits EXECUTE (fonctions publiques : `authenticated` seulement ; `_admin_*` : aucun rôle du site) ; réponse réelle d'`admin_set_delivery_fee` sur une commande fictive « sur devis » et refus de `_admin_set_order_status`, sous l'identité du premier administrateur actif en aal2. Sans administrateur actif, le contrôle 12 est « NON TESTÉ » : le relancer après l'étape 6. Il annule tout à la fin et ne laisse aucune commande ; seules les lignes de résultat restent. Il suppose que l'utilisateur du SQL Editor peut prendre les rôles `authenticated` et `anon` (à confirmer lors de la première exécution).

6. **Administration** (compte administrateur de test, double authentification réelle) :

   ```powershell
   $env:AURA_TEST_ADMIN_EMAIL = "<compte administrateur de test>"
   $env:AURA_TEST_ADMIN_MOT_DE_PASSE = "<saisi par le propriétaire>"
   $env:AURA_TEST_ADMIN_TOTP_SECRET = "<secret base32 du facteur de TEST>"
   node supabase/tests/distant/tests_distants.mjs --etape administration
   ```

   L'étape vérifie :
   - aal1 : `is_admin` faux, aucune commande visible ;
   - code TOTP faux refusé ; code calculé par le kit (RFC 6238) accepté, jeton aal2 ;
   - liste paginée par curseur, total exact, recherche par référence, filtre `is_availability_request` ;
   - colonnes internes refusées même en aal2 ; aucun PATCH direct ;
   - acceptation, double acceptation refusée, annulation avec motif, acceptation d'une demande annulée refusée ;
   - D11 : « Mon compte » de l'administrateur (même session aal2) ne contient aucune des demandes que l'administration lit, et strictement moins de commandes que la RLS ne lui en ouvre ; vide s'il n'a pas de fiche client (sinon « NON TESTÉ » pour ce cas) ;
   - D12 : réponses d'acceptation, d'annulation et de frais de livraison limitées aux 14 champs, sans colonne interne ni donnée client ; frais fixés sur une commande fictive « sur devis » (zone CEDEAO), total recalculé, frais négatifs refusés, puis annulation ; `admin_*` refusées en aal1 ; `_admin_*` refusées même en aal2, `_admin_order_result` inutilisable comme champ calculé, et la demande visée reste « à vérifier » ;
   - réponse perdue puis nouvel essai : une seule commande ;
   - déconnexion, puis renouvellement refusé.

   Sans les trois variables, l'étape est « NON TESTÉ ».

7. **Contrôles finaux** dans le SQL Editor :
   - `controles_apres_tests.sql` : tout doit être OK ;
   - `supabase/verifier_projet.sql` : tout doit être OK, sauf le 15 (« base neuve »), en ÉCHEC normal après les tests, et le 18 tant que l'administrateur n'est pas déclaré.

8. Fermer le terminal, ou effacer les variables : `Remove-Item Env:AURA_*`.

Codes de sortie : 0 = aucun échec, 1 = au moins un ÉCHEC, 2 = refus (cible ou confirmation).

## Couverture

| Thème | Étape | Contrôles |
|---|---|---|
| Clé publishable, passerelle | lecture | clé reconnue, clé inventée refusée, REST sans `apikey` refusé, `Bearer <clé publishable>` observé sur Auth et REST |
| Clé secrète | lecture | refus depuis un navigateur (facultatif) ; aucune clé secrète dans le kit |
| JWT falsifiés | lecture, ecriture | REST et `create-order` refusent un faux jeton `authenticated` / `service_role` |
| Privilèges, RLS | lecture, ecriture | 11 tables privées illisibles au visiteur ; écritures directes et changement de prix refusés ; isolation A/B |
| Fonctions sensibles | lecture, ecriture | `place_order`, `create_order_checked`, `release_expired_reservations`, `_*`, administration : refusées au visiteur et à un client |
| Auth | ecriture | inscription anonyme refusée, connexion, renouvellement, déconnexion avec les en-têtes de supabase-js |
| Commandes | ecriture | invitée, authentifiée, prix falsifié, produit inexistant, format épuisé, quantité, origine |
| Idempotence | ecriture | même clé ×5 en parallèle, réponse perdue, contenu changé |
| Réservations, concurrence | ecriture | réservation et échéance, dernière unité disputée, commandes simultanées |
| Limites | ecriture | 7e commande du même téléphone : 429 |
| Expiration, pg_cron | expiration + SQL | disponibilité rétablie ; tâche active, exécutions réussies, mouvements de libération |
| Demandes de disponibilité (migration 12) | protection + `controle_protection.sql` | seuils 3 / 15 / 50, quota téléphone, quota IP vérifiée, doublon, plafond global avec commande ordinaire acceptée, message sans seuil |
| Purge des empreintes | `controle_protection.sql` | plus de 7 jours effacées, réservation non confirmée active conservée, relance sans effet |
| Colonnes internes (migration 13) | protection, administration + SQL | client, visiteur et administrateur : `source_keys`, `stock_hold_skipped`, `idempotency_key`, `request_hash`, `select=*`, filtre interne refusés |
| Administration, MFA réelle | administration | aal1 refusé, TOTP faux refusé, aal2, pagination par curseur, filtres, recherche, acceptation, annulation, transitions interdites |
| « Mon compte » isolé (D11) | protection, administration | client A = ses commandes RLS ; A et B isolés ; administrateur aal2 sans les commandes des autres ; compte sans fiche : vide |
| Réponses `admin_*` (D12, migration 15) | lecture, protection, administration + `controle_protection.sql` | 14 champs exactement ; `_admin_*` refusées au visiteur, au client et à l'administrateur aal2 ; droits EXECUTE ; frais de livraison |
| Session, réseau | administration | déconnexion puis renouvellement refusé ; réponse perdue puis nouvel essai : une seule commande |

Non automatisé :
- l'effet des en-têtes IP (`cf-connecting-ip`, `x-forwarded-for` falsifié) sur la limite par IP, à lire dans les journaux de la fonction (manuel, voir phase 6, test 15) ;
- l'expiration naturelle d'un jeton d'accès (1 heure par défaut) ;
- la concurrence réelle des demandes, des acceptations et de la purge : `supabase/tests/concurrence.mjs` sur un PostgreSQL réel (`PG_URL`).

## Banc d'essai local (valeurs fictives, aucun réseau extérieur)

```powershell
node supabase/tests/distant/verif_kit.mjs
```

Avec `PGLITE_DIR` (dossier contenant `node_modules/@electric-sql/pglite`) ou `PG_URL` (PostgreSQL local), il exécute aussi sur une base locale :
- `preparer.sql`, `controles_apres_tests.sql` et `controle_protection.sql` ;
- les étapes `protection` et `administration`, contre la passerelle imitée (127.0.0.1) et la vraie fonction `create-order`, avec des comptes et un secret TOTP fictifs ;
- les mêmes étapes sur des bases volontairement affaiblies : colonnes internes rouvertes et seuil téléphone à 4 ; migration 15 retirée (réponses complètes) et RLS des commandes ouverte à tous les comptes ; fonction interne `_admin_set_order_status` exécutable par le site. Le kit et le script SQL doivent chaque fois le signaler ;
- un contrôle que la requête de « Mon compte » reproduite par le kit est bien celle d'`assets/js/api.js`.

La passerelle imite PostgREST et Supabase Auth, sans les remplacer : cela ne prouve rien sur la plateforme réelle.
