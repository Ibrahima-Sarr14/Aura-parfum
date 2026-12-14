# Kit I7 — tests sur le vrai projet Supabase de TEST

**Jamais sur la production.** Ce kit n'a encore jamais été exécuté sur un vrai projet. Ses protections et sa logique ont été vérifiées uniquement avec des valeurs fictives (`verif_kit.mjs` : faux Supabase en mémoire et base locale). Cela ne prouve rien sur le comportement réel de Supabase.

Chaque exécution réelle demande une **autorisation explicite** du propriétaire (phase 6 de `docs/supabase-mise-en-service.md`).

## Contenu

| Fichier | Rôle | Écrit dans le projet ? |
|---|---|---|
| `cible.mjs` | Contrôle la cible : projet de test déclaré, URL qui correspond, clé publishable, refus de toute clé secrète. Partagé avec `supabase/tests/serveur_test.mjs`. | — |
| `preparer.sql` | SQL Editor du projet de test : marqueur du projet, fonctions d'aide `aura_test.*`, stock fictif de 3 formats. | oui (stock de test seulement) |
| `tests_distants.mjs` | Tests HTTP, en trois étapes : `lecture`, `ecriture`, `expiration`. | seulement l'étape `ecriture` |
| `controles_apres_tests.sql` | SQL Editor, lecture seule : cohérence après les tests, pg_cron. | non |
| `verif_kit.mjs` | Banc d'essai local du kit (valeurs fictives, aucun réseau). | non |

Le kit réutilise sans le modifier `supabase/verifier_projet.sql` (18 contrôles de privilèges, RLS, fonctions et stock).

## Protections contre une mauvaise cible

1. **Trois variables obligatoires**, sinon refus :
   - `AURA_PROJET_TEST` : l'identifiant (ref) du projet de test ;
   - `AURA_TEST_SUPABASE_URL` : elle doit valoir **exactement** `https://<ref>.supabase.co` ;
   - `AURA_TEST_PUBLISHABLE_KEY` : une clé `sb_publishable_…`.
2. **Refus de toute valeur qui ressemble à une clé secrète** dans une variable `AURA_` : `sb_secret_…`, JWT `service_role`, jeton `sbp_…`. Le message ne cite jamais la valeur.
3. **`AURA_PROJET_PRODUCTION`** (conseillé) : la ref de la production. Le kit refuse toujours de la viser.
4. **Écritures : confirmation explicite.** L'étape `ecriture` exige `AURA_TEST_CONFIRMER=projet-de-test-<ref>`, sinon refus.
5. **Une seule adresse possible.** Chaque requête est vérifiée avant l'envoi : uniquement `https://<ref>.supabase.co/…`. Si une réponse annonce un autre projet (en-tête `sb-project-ref`), le kit s'arrête.
6. **Contrôles de `preparer.sql`** :
   - il refuse si ses deux valeurs ne sont pas remplacées et cohérentes ;
   - il refuse si le marqueur `aura_test` désigne un autre projet ;
   - il refuse si la base contient **une seule commande non marquée « TEST »** (base réelle, peut-être la production) ;
   - il refuse si les migrations manquent.

   Il ne contient ni suppression, ni réinitialisation, ni changement de prix ou de droits. Le banc d'essai le vérifie.
7. **Rien n'est affiché** : ni la clé publishable, ni la clé secrète facultative, ni les mots de passe, ni les jetons de session. Le journal les masque.

## Préalables (le propriétaire)

- Phases 1 à 5 faites sur le **projet de test** :
  - migrations, catalogue et `verifier_projet.sql` OK ;
  - `create-order` déployée avec `--no-verify-jwt` ;
  - `ORDER_ALLOWED_ORIGINS` contient `http://127.0.0.1:8790` ;
  - pg_cron planifié.
- Inscription anonyme **désactivée** : Authentication → Sign In / Providers → « Allow anonymous sign-ins » décoché.
- Deux comptes de test (A et B) créés et confirmés par le propriétaire, avec des adresses qu'il contrôle. Leurs mots de passe ne vont que dans les variables d'environnement de sa session de terminal, **jamais dans un fichier ni dans un message**.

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
   - AMBER-OUD à 3 ;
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

   L'étape crée environ 20 commandes : moins que la limite commune de 30 par heure (sans IP fiable). **Ne pas la relancer dans l'heure.**

4. **Expiration et pg_cron** : SQL Editor, `select aura_test.vieillir_reservations();`. Attendre le passage de pg_cron (15 minutes au plus), puis :

   ```powershell
   node supabase/tests/distant/tests_distants.mjs --etape expiration
   ```

5. **Contrôles finaux** dans le SQL Editor :
   - `controles_apres_tests.sql` : tout doit être OK ;
   - `supabase/verifier_projet.sql` : tout doit être OK, sauf le 15 (« base neuve »), en ÉCHEC normal après les tests, et le 18 tant que l'administrateur n'est pas déclaré.

6. Fermer le terminal, ou effacer les variables : `Remove-Item Env:AURA_*`.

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

Non automatisé (manuel, voir phase 6, test 15) : l'effet des en-têtes IP (`cf-connecting-ip`, `x-forwarded-for` falsifié) sur la limite par IP, à lire dans les journaux de la fonction.

## Banc d'essai local (valeurs fictives, aucun réseau)

```powershell
node supabase/tests/distant/verif_kit.mjs
```

Avec `PGLITE_DIR` (dossier contenant `node_modules/@electric-sql/pglite`) ou `PG_URL` (PostgreSQL local), il exécute aussi `preparer.sql` et `controles_apres_tests.sql` sur une base locale.
