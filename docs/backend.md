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
| `20261214131000_statut_demande.sql` | statut `a_verifier` (demande de disponibilité), seul dans son fichier : PostgreSQL n'autorise pas l'emploi d'une valeur d'énumération dans la transaction qui l'ajoute |
| `20261214131100_protection.sql` | demandes de disponibilité (`admin_accept_availability_request`, contraintes « non payée »),  plafonds du stock tenu par les commandes non confirmées (`order_protection_settings`), suppression du compteur IP commun, double authentification (`aal2`) dans `is_admin()`, anonymisation manuelle (`admin_anonymize_customer`, `admin_anonymize_inactive_customers`, `data_retention_log`), index manquants |
| `20261214131200_anti_abus.sql` | demandes de disponibilité : refus des doublons, quota sur 24 h par téléphone et par IP vérifiée, soupape globale (`_request_guard`) ; limites horaires en fenêtre glissante de 60 minutes ; effacement des empreintes de source après 7 jours |
| `20261214131300_colonnes_commandes.sql` | colonnes internes de `orders` (`source_keys`, `stock_hold_skipped`, `idempotency_key`, `request_hash`) illisibles par le site : droit de lecture **par colonne** pour `authenticated` (23 colonnes), aucun pour `anon` ; colonne générée `is_availability_request` (filtre de l'administration) et son index partiel. RLS inchangée |
| `20261214131400_index_conservation.sql` | index de la clé étrangère `data_retention_log.customer_id` (conseiller Supabase « clé étrangère sans index » ; gain modeste, coût négligeable) |
| `20261214131500_reponses_admin.sql` | `admin_set_order_status`, `admin_set_delivery_fee` et `admin_accept_availability_request` renvoient `admin_order_result` (14 champs : référence, statuts, montants, dates, motif) au lieu de la ligne complète de `orders`. Les anciennes fonctions deviennent internes (`_admin_*`, fermées au site), avec un corps inchangé. Les colonnes internes restent en base |

Qui peut quoi :

| | Visiteur (`anon`) | Client (`authenticated`) | Administrateur | Serveur (`service_role`) |
|---|---|---|---|---|
| Catalogue, zones, paiements | lecture des éléments actifs | idem | idem + inactifs | tout |
| Disponibilité | état seulement (`variant_availability()`) | idem | quantités (lecture) | tout |
| Fiche client | — | la sienne (colonnes limitées) | lecture | tout |
| Commandes | — (passe par create-order) | les siennes, lecture seule, colonnes du site seulement (migration 13) | lecture des mêmes colonnes + `admin_*` (réponses sans colonne interne, migration 15) | `create_order_checked`, `place_order`, toutes les colonnes |
| Anonymisation | — | — | propriétaire seulement | tout |
| Prix | — | — | `admin_set_variant_price` (gestion) | tout |
| Stock | — | — | `admin_record_stock_movement` (gestion) | tout |

Cycle d'une commande : `a_chiffrer` (CEDEAO) → `en_attente` (stock réservé 48 h) → `confirmee` (réservation sans limite) → `en_preparation` → `expediee` (livraison) ou `prete_retrait` (boutique) → `livree`. Annulation possible jusqu'à l'expédition (ou depuis « prête au retrait »), motif obligatoire, réservation libérée.

**Tous les droits de la colonne « Administrateur » exigent un jeton `aal2`** (double authentification validée, migration 11). Avec un jeton `aal1`, un administrateur n'a que les droits d'un client.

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

### Protection des commandes et du stock (migration 11)

Problème relevé par l'audit : sans identité fiable, un robot pouvait réserver tout le stock suivi pendant 48 h (30 formats × 10 unités par commande) ; et, sans IP vérifiée, un compteur commun de 30 commandes par heure bloquait **tous** les clients dès qu'un seul abusait.

Principe retenu (option C, phase 14) : **limiter le stock que des commandes non confirmées peuvent tenir, sans refuser les clients, et sans présenter comme une commande ce qui n'est pas réservé.** Au-delà d'un plafond, la requête est enregistrée comme **demande de disponibilité** (statut `a_verifier`), si le stock disponible suffit au moment de la demande :

- **aucune réservation** de stock, aucune échéance (`orders.stock_hold_skipped` indique le plafond atteint) ;
- **aucun paiement** : contrainte `orders_request_unpaid_ck` (`payment_status = 'non_payee'` tant que le statut est `a_verifier`) ;
- réponse au site : `status: 'a_verifier'`, `kind: 'demande_disponibilite'`, `stock_confirmation_pending: true` et un `status_message` explicite (« Ce n'est pas encore une commande confirmée : la boutique vérifie le stock et vous contacte avant toute confirmation. Aucun paiement ne vous sera demandé d'ici là. ») ;
- la boutique vérifie le stock puis **accepte** la demande avec `admin_accept_availability_request(commande, note)` (rôle « vente » au moins, jeton `aal2`) : verrou de la commande, statut exigé `a_verifier` (une deuxième acceptation, même simultanée, est refusée : `AURA:transition_interdite`), réservation atomique de chaque format (mise à jour conditionnelle : **jamais de stock négatif**, tout ou rien, `AURA:stock_insuffisant` s'il manque une unité). La demande devient une commande `en_attente` (ou `a_chiffrer` pour une livraison sur devis), avec réservation et échéance ordinaires, puis suit le circuit habituel ;
- ou l'**annule** avec motif (`admin_set_order_status → annulee`). Aucune autre transition n'est permise depuis `a_verifier` ; la libération planifiée des réservations ne la touche pas.

| Réglage (`order_protection_settings`) | Défaut proposé | Au-delà |
|---|---|---|
| `hold_max_units_per_order` | 6 unités suivies par commande | demande de disponibilité |
| `hold_max_share_per_variant` | 50 % du stock physique d'un format (au moins 1 unité) | demande de disponibilité |
| `hold_max_units_per_phone` | 6 unités tenues par téléphone | demande de disponibilité |
| `hold_max_units_per_source` | 12 unités tenues par IP **vérifiée** | demande de disponibilité |
| `hold_max_units_unconfirmed` | 40 unités tenues par toutes les commandes non confirmées | demande de disponibilité |
| `orders_per_hour_phone` | 6 commandes par heure et par téléphone | refus 429, ce téléphone seulement |
| `orders_per_hour_source` | 30 commandes par heure et par IP **vérifiée** | refus 429, cette IP seulement |
| `requests_per_day_phone` | 3 demandes de disponibilité sur 24 h par téléphone (migration 12) | refus 429 `trop_de_demandes`, ce téléphone seulement |
| `requests_per_day_source` | 15 demandes sur 24 h par IP **vérifiée** (adresses partagées : réseau mobile, bureau) | refus 429 `trop_de_demandes`, cette IP seulement |
| `requests_pending_max` | 50 demandes « à vérifier » créées sur 24 h, tous clients réunis | refus 429 `demandes_saturees` (nouvelles demandes seulement) |

Une commande confirmée ne compte plus dans ces plafonds (sa réservation n'expire plus). Les calculs se font sous un verrou de transaction : deux commandes simultanées ne dépassent pas ensemble un plafond. Modifier un réglage (SQL Editor, propriétaire) : `update public.order_protection_settings set hold_max_share_per_variant = 100;` (100 = plafond par format désactivé).

**Conséquence à accepter ou refuser :** il n'existe pas de réglage qui supprime les deux risques à la fois. Sans identité fiable, soit un robot peut bloquer le stock, soit des commandes peuvent être acceptées au-delà du stock restant. Avec ces défauts, au-delà d'un plafond, plusieurs **demandes** peuvent viser les mêmes unités encore libres ; ce ne sont pas des commandes et le client en est informé. Aucune survente n'est possible à l'acceptation : la première acceptée l'emporte, les suivantes sont refusées (`stock_insuffisant`) et la boutique prévient le client ou annule la demande. Sans les plafonds (`hold_max_share_per_variant = 100`, `hold_max_units_unconfirmed` très grand), c'est l'inverse : aucune survente, mais un robot peut à nouveau tenir tout le stock d'un format jusqu'à expiration de ses réservations. Réduire la durée de réservation (`stock_settings.reservation_ttl`, 48 h) limite les deux effets.

Nouvel essai et idempotence : le verrou d'idempotence est désormais pris **avant** le comptage, deux envois simultanés de la même nouvelle commande ne comptent qu'une fois ; une commande déjà créée n'est jamais comptée. L'empreinte d'idempotence ne dépend pas de l'IP : un nouvel essai depuis un autre réseau renvoie la même commande.

### Anti-abus des demandes de disponibilité (migration 12)

Une demande ne réserve rien : les plafonds de stock tenu ne la limitent donc pas. Sans IP vérifiée, un robot qui change de numéro pouvait remplir sans fin la liste « à vérifier ». Contrôles ajoutés côté serveur (`_request_guard`, appelé par `_place_order` sous le verrou `aura:stock_hold`, donc en série même pour des envois simultanés), seulement quand la commande devient une demande :

1. **Doublon** : même téléphone, mêmes formats et mêmes quantités qu'une demande encore « à vérifier » de moins de 24 h → 409 `demande_en_double` (la référence existante n'est pas révélée). Même panier depuis un autre numéro, quantité différente, ou demande précédente déjà traitée : accepté. Un nouvel essai réseau (même clé d'idempotence) renvoie toujours la même demande.
2. **Quota sur 24 h glissantes** par téléphone et par IP vérifiée, compté sur les demandes créées quel que soit leur sort → 429 `trop_de_demandes`. Le même client peut toujours passer une commande ordinaire.
3. **Soupape globale** → 429 `demandes_saturees`. Les commandes ordinaires (avec réservation) ne sont jamais touchées ; retour à la normale sans intervention dès que les demandes ont plus de 24 h.

Les messages renvoient vers WhatsApp et ne révèlent aucun seuil. **Effet sur les clients à accepter** : pendant une attaque qui atteint la soupape, un vrai client dont la commande devient une demande (plus de 6 unités, stock tendu) est refusé et invité à écrire sur WhatsApp. Le seuil est réglable (`update public.order_protection_settings set requests_pending_max = 100;`).

Limites horaires (`orders_per_hour_*`) : fenêtre **glissante** de 60 minutes (compteurs par minute dans `order_rate_limits`, purgés après 2 jours) ; il n'est plus possible d'envoyer le double de la limite autour d'un changement d'heure. Seuils inchangés.

Non retenu sans accord : CAPTCHA (Cloudflare Turnstile, gratuit mais compte externe, script tiers, clé secrète à poser dans Supabase, effets sur la vie privée et la CSP). La limite par IP n'agit que si `ORDER_TRUSTED_IP_HEADER` est réglé **et vérifié** sur la plateforme (`docs/supabase-mise-en-service.md`) ; sinon seuls le téléphone et la soupape globale protègent.

### Double authentification des administrateurs (migration 11)

`is_admin()` vérifie, en plus du rôle et de `is_active`, que le jeton porte `aal = 'aal2'` (revendication documentée par Supabase Auth : sans revendication, le niveau est `aal1`). Toutes les fonctions `admin_*` et toutes les politiques RLS réservées aux administrateurs passent par `is_admin()` : un administrateur connecté par mot de passe seul n'a **aucun** droit d'administration (il garde la lecture de sa propre ligne `admin_users`, pour que l'écran d'administration puisse lui demander son second facteur). Une valeur différente (`AAL2`, `aal3`) est refusée.

Limites : le jeton reste valable jusqu'à son expiration, donc un facteur retiré ne fait redescendre le niveau qu'au renouvellement du jeton (comportement documenté par Supabase). Les tests simulent la revendication `aal` (PGlite) : **son émission réelle par Supabase Auth n'est pas vérifiée** (contrôle manuel, `docs/supabase-mise-en-service.md` § 8). La page `administration.html` demande le second facteur. Elle propose l'inscription TOTP si aucun facteur n'existe, sinon le code. Elle n'affiche rien tant que la session n'est pas `aal2`.

### Page d'administration (`administration.html`, phase 19)

Hors menu, `noindex`, chargée seulement par un administrateur. Elle utilise uniquement les droits `aal2` décrits plus haut, sans aucune clé serveur.

Ce qu'elle fait aujourd'hui :
- **demandes de disponibilité** : liste paginée par curseur (`created_at`, `id`), compteurs exacts, filtres par statut, recherche par référence côté serveur ;
- détail d'une demande ;
- **acceptation** (`admin_accept_availability_request`) et **annulation avec motif** (`admin_set_order_status`).

Ce qu'elle ne fait pas encore :
- gérer les **commandes ordinaires** (confirmation, préparation, expédition, paiement, frais de livraison) : ces actions se font par les fonctions SQL `admin_*` depuis le SQL Editor ;
- **prévenir** l'équipe d'une nouvelle commande ou demande : aucune notification n'existe (ni e-mail, ni SMS, ni WhatsApp automatique) ; il faut ouvrir la page.

Depuis la migration 13, elle filtre les demandes par `is_availability_request` : la colonne interne `stock_hold_skipped` lui est illisible, comme au site.

### Prérequis du compte propriétaire (avant d'utiliser l'administration)

1. Créer le compte dans Supabase Auth (e-mail confirmé), avec un mot de passe rangé dans un gestionnaire.
2. Activer le TOTP dans Authentication (MFA).
3. Déclarer le compte : `insert into public.admin_users (user_id, role) values ('<uuid du compte>', 'proprietaire');` (SQL Editor).
4. Ouvrir `administration.html`, se connecter, inscrire le second facteur (QR code), valider un code : la session passe en `aal2`.
5. Contrôler avec `supabase/verifier_projet.sql` : le contrôle 18 (« un propriétaire actif ») doit être OK.

Rien de cela n'a été fait : aucun projet Supabase n'existe.

### Conservation des données clients (migration 11)

Données concernées : `customers` (nom, téléphone, e-mail, adresse), `orders.delivery_snapshot` (mêmes coordonnées, quartier, adresse), `orders.remarks`, `orders.source_keys` (empreintes salées : effacées automatiquement 7 jours après la commande, par lots de 200 à chaque nouvelle commande (`_purge_source_keys`, les plus anciennes d'abord, sans attente entre commandes simultanées, relançable sans effet), sauf réservation non confirmée encore active ; sans nouvelle commande, l'effacement attend la suivante ; une demande encore « à vérifier » de plus de 7 jours perd ses empreintes, sans effet sur les règles sur 24 h ni sur son acceptation, migration 12). Les lignes de commande (`order_items`) ne contiennent aucune coordonnée.

**Purge des empreintes : non planifiée.** `_purge_source_keys` ne tourne qu'à chaque nouvelle commande (`pg_cron` n'est pas configuré). Sans commande, les empreintes de plus de 7 jours restent jusqu'à la suivante. Pour un effacement indépendant des commandes, planifier `select public._purge_source_keys(1000);` avec pg_cron, sur décision.

Outils (propriétaire, jeton `aal2`, **jamais planifiés**) :

- `admin_anonymize_customer(client, motif)` : demande d'effacement d'une personne. Refusé si une commande est en cours (`AURA:commande_en_cours`) ou si le client a un compte actif (`AURA:compte_actif` : le compte se supprime d'abord ; `auth_user_id` passe alors à vide).
- `admin_anonymize_inactive_customers(durée, confirmer)` : clients sans compte dont toutes les commandes sont terminées (livrée ou annulée) et dont la dernière commande date de plus de `durée` (30 jours au minimum). Sans `confirmer = true`, il **compte seulement**. 500 clients au plus par appel.
- Effet : nom → « Client anonymisé », téléphone → `000000`, e-mail et adresse vidés ; dans les commandes, coordonnées de livraison, remarques et empreintes effacées. **Conservés** : commandes, numéros, montants, lignes, statuts et historique, ville et zone de livraison. Chaque opération est inscrite dans `data_retention_log` (sans donnée personnelle, non modifiable).
- Non traité : les notes libres saisies par l'équipe (`order_status_history.note`, `cancel_reason`), à rédiger sans donnée personnelle.

**Décisions à prendre par le propriétaire avant toute politique définitive** (aucune n'est appliquée) :

1. Durée de conservation des coordonnées des invités après la dernière commande terminée (proposition : 24 mois).
2. Fréquence de l'anonymisation par lot (proposition : manuelle, une fois par trimestre, après un décompte sans confirmation).
3. Comptes clients : conserver tant que le compte existe ; à la suppression du compte, anonymiser la fiche restante.
4. Durée de conservation des pièces commerciales (commandes, montants) selon les obligations comptables et la loi sénégalaise sur les données personnelles (loi 2008-12, CDP) : **à confirmer avec un comptable ou un juriste**.
5. Mention de la durée de conservation dans les conditions et la politique de confidentialité du site.

## 2 bis. Fonction serveur `create-order` (étape 2)

Fichiers : `supabase/functions/create-order/index.ts` (entrée Deno, Supabase Edge Functions) et `handler.ts` (toute la logique, sans dépendance, testée avec Node).

```
navigateur ──POST /functions/v1/create-order──► handler.ts
  { idempotency_key, items:[{sku, qty}],          1. méthode POST, origine autorisée (CORS), JSON, ≤ 16 Ko
    customer, delivery, payment_method, remarks } 2. forme : clé UUID, 1 à 30 lignes, SKU, quantité entière 1–10
                                                  3. client connecté : jeton vérifié par /auth/v1/user
                                                     (jeton invalide → 401, jamais « invité » par défaut)
                                                  4. empreintes salées : téléphone, et IP seulement si
                                                     l'en-tête de confiance est configuré (sinon aucune)
                                                  5. rpc create_order_checked (clé service_role)
                                                       └ limite : 6/h par téléphone, 30/h par IP vérifiée
                                                       └ plafonds du stock tenu (migration 11)
                                                       └ place_order : formats actifs, prix et frais de la base,
                                                         zone, paiement, coordonnées, réservation atomique,
                                                         numéro AUR-AAAA-NNNNNN, instantané des lignes
◄── { ok, order: { reference, status, replay, prices_were_demo, subtotal_xof,
                   delivery_fee_xof, total_xof, reservation_expires_at,
                   kind, status_message, stock_confirmation_pending, items[] } }
```

- Le navigateur n'envoie **aucun prix** ; un champ prix, total ou identifiant de compte ajouté à la main est ignoré (jamais transmis à la base).
- Erreurs : seuls les codes métier `AURA:*` sortent, avec un message en français ; toute autre erreur devient `erreur_interne` (aucun détail technique, journal sans donnée personnelle).
- Idempotence : la même clé renvoie la même commande (`replay: true`), sans la recompter ni réserver de nouveau ; même clé et contenu différent → `idempotence_conflit`.
- Clés : nouvelles (`sb_publishable_…` / `sb_secret_…`, variables `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS`) ou anciennes (`anon` / `service_role`), fournies par Supabase. Secrets à définir : `ORDER_HASH_SALT` (≥ 32 caractères), `ORDER_ALLOWED_ORIGINS`, et, après vérification seulement, `ORDER_TRUSTED_IP_HEADER`. Configuration incomplète → la fonction refuse toute commande (503).
- Déploiement **avec `--no-verify-jwt`** : la vérification de jeton de la plateforme ne comprend pas les clés `sb_publishable_…` et refuserait les invités ; la fonction vérifie elle-même les jetons des clients auprès de `/auth/v1/user` (détail : `docs/supabase-mise-en-service.md`). Sans cette option, les invités sont refusés : panne, sans faille.

### Le site avec le serveur (`api.js`, `checkout.js`, `compte.js`)

| | Sans clés Supabase (p15, aujourd'hui) | Avec clés Supabase |
|---|---|---|
| Référence | créée par le navigateur (`AUR-XXXXXXX`) | attribuée par le serveur (`AUR-AAAA-NNNNNN`) |
| Prix du message WhatsApp | ceux du site | ceux de la base ; s'ils diffèrent de l'affichage, WhatsApp ne s'ouvre pas seul et le client voit d'abord le montant retenu |
| Ouverture de WhatsApp | au clic | fenêtre ouverte au clic, dirigée vers le message une fois la commande enregistrée ; fermée en cas d'erreur |
| Double clic, plusieurs onglets, coupure réseau | une seule commande (verrou local) | une seule commande (clé d'idempotence conservée jusqu'à la fin de la commande ; un essai réseau automatique) |
| Panier | conservé jusqu'à la déclaration d'envoi | identique |
| « Mon compte » | historique de l'appareil | historique de l'appareil + commandes du compte connecté, filtrées sur sa fiche client (`customers.auth_user_id`) : un administrateur en aal2, que la RLS autorise à tout lire, n'y voit aussi que les siennes (phase 23) ; statut de la boutique, « Annulée » sans renvoi |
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

Le script applique `tests/local/supabase_shim.sql` (imitation des rôles, de `auth.uid()`, de `auth.jwt()` et des droits par défaut de Supabase), les migrations, l'import deux fois, puis les tests. Code de sortie 0 si tout réussit.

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
node supabase/tests/espace_client_admin.mjs # « Mon compte » isolé et réponses admin_* réduites (vrai api.js, passerelle imitée)
```

Chaque lancement crée une base `aura_test_…` puis la supprime.

`create_order.mjs` envoie de vraies requêtes HTTP à `handler.ts`, via `tests/local/passerelle.mjs`, une imitation locale de la passerelle Supabase (rôles PostgREST selon la clé, authentification avec jetons de test, aucune vraie clé).

Parcours dans un navigateur, site en mode « Supabase configuré » avec la vraie fonction et une base de test :

```
node supabase/tests/serveur_local.mjs --pg-dir C:/outils/pg --pg-url postgresql://postgres@127.0.0.1:55432/postgres
# puis http://127.0.0.1:8790/ (et non localhost : l'origine autorisée est 127.0.0.1)
```

Les suites HTTP (`create_order.mjs`, `create_order_cles.mjs`) acceptent aussi PGlite (`PGLITE_DIR` sans `PG_URL`) : une seule connexion, requêtes **sérialisées**. Elles y vérifient la logique, pas la concurrence ; `concurrence.mjs` exige un vrai serveur.

**Phase 25 (15/12/2026), kit distant complété pour D11 et D12, sur PGlite et la passerelle imitée seulement** :
- `verif_kit.mjs` : 64/64. Il compte 10 contrôles D11 et 19 contrôles D12 réussis, et `controle_protection.sql` passe 12/12. Trois bases volontairement défectueuses sont toutes signalées, par le kit et par le script SQL :
  - migration 15 retirée ;
  - RLS ouverte à tous les comptes ;
  - fonction interne exécutable par le site ;
- le kit n'a toujours pas été lancé sur un vrai projet Supabase.

**Phase 23 (15/12/2026, migrations 1 à 15), sur PGlite seulement** :
- SQL : 428/428 ;
- `espace_client_admin.mjs` : 22/22. Il fait tourner le vrai `api.js` et la vraie supabase-js contre la passerelle imitée, avec une cliente, un administrateur (aal1 puis aal2) et un visiteur fictifs ;
- `verifier_projet.sql` : 22 OK sur 23 (le n° 18 est attendu en local : aucun propriétaire).

**Phase 22 (15/12/2026, migrations 1 à 14), sur PGlite seulement** :

| Suite | Résultat |
|---|---|
| SQL (`run_local.mjs`) | 407/407 |
| create-order, nouvelles clés | 69/69 |
| create-order, anciennes clés | 69/69 |
| compatibilité des clés | 36/36 |
| `anti_abus.mjs` | 40/40 |
| contrat checkout | 59/59 |
| kit I7 (`verif_kit.mjs`) | 56/56 |
| serveur de test | 45/45 |

Ce qui n'a **pas** été exécuté :
- les migrations 12 à 15 sur PostgreSQL réel : aucun serveur PostgreSQL n'est installé, et son téléchargement n'a pas été autorisé ;
- `concurrence.mjs` (scénarios 14 à 22 de la migration 12 : demandes simultanées, plafond global, doublons, acceptations, annulation pendant une acceptation, purges simultanées, `SKIP LOCKED`), qui exige `PG_URL`. Leur code a seulement été relu sur une copie à une connexion, sans valeur de concurrence ;
- tout le kit distant, sur un vrai projet Supabase.

Migrations 10 et 11 (phases 13 et 14, non commises) : exécutées sur PGlite **et** sur PostgreSQL 17.12 réel (binaires EDB 17.12-4, SHA256 et signature Authenticode vérifiés, serveur local sur 127.0.0.1, 14/12/2026). PostgreSQL 17.12 : SQL 320/320 (dont `82_demandes.sql`), create-order 68/68 (nouvelles clés) et 68/68 (anciennes), compatibilité des clés 36/36, concurrence 14/14 sur trois passages (dont deux demandes simultanées, acceptation simultanée de deux demandes pour une unité, double acceptation simultanée de la même demande), kit I7 47/47, `verifier_projet.sql` 20 OK sur 21 (n° 18 attendu : aucun compte propriétaire en local). Mêmes résultats sur PGlite, hors concurrence (impossible avec une connexion).

Avant la migration 11 : PGlite (PostgreSQL 19 en mémoire) et PostgreSQL 17.12 réel, y compris avec des migrations appliquées par un propriétaire non superutilisateur. Dernière exécution complète sur PostgreSQL 17.12 (binaires EDB 17.12-4, 14/12/2026) : SQL 217/217, concurrence 9/9, create-order 57/57 (nouvelles clés) et 57/57 (anciennes), compatibilité des clés 35/35. **Ce qui ne l'est pas : un vrai projet Supabase** (rôles, extensions et réglages réels de la plateforme). Validation finale à faire avec `supabase db reset` (Docker) puis sur le projet.

## 5. Créer le projet Supabase (procédure future, sur décision)

Procédure détaillée, incompatibilités à corriger d'abord (nouvelles clés Supabase) et contrôles : **`docs/supabase-mise-en-service.md`**. Contrôle de la base après migration (lecture seule) : `supabase/verifier_projet.sql`.

1. Créer le projet sur supabase.com (région la plus proche, par ex. Europe de l'Ouest), mot de passe de base généré et rangé dans un gestionnaire de mots de passe.
2. `supabase login`, `supabase link --project-ref <ref>`.
3. `supabase db push` (applique les migrations), puis exécuter `supabase/seed.sql` (SQL Editor ou `psql`).
4. **Ne pas** exécuter `schema.sql` (ancien schéma, remplacé : il autorisait l'envoi de commandes avec des prix choisis par le navigateur).
5. Authentication → Providers : e-mail ; activer le TOTP. La double authentification est **imposée par la base** aux administrateurs (`is_admin()` exige `aal2`, migration 11).
6. Inscrire le premier administrateur (SQL Editor) : `insert into public.admin_users (user_id, role) values ('<uuid du compte>', 'proprietaire');`
7. Sauvegardes : vérifier ce que l'offre choisie inclut.
8. Fonction serveur : `supabase secrets set ORDER_HASH_SALT=… ORDER_ALLOWED_ORIGINS=https://ibrahima-sarr14.github.io`, puis `supabase functions deploy create-order --no-verify-jwt` (**obligatoire**, voir § 2 bis).
9. Planifier `select public.release_expired_reservations();` (pg_cron, toutes les 15 minutes).
10. Seulement ensuite, renseigner `supabaseUrl` et `supabaseAnonKey` dans `boutique.json`, régénérer le site, monter la version `?v=` des pages, tester une commande réelle de bout en bout, puis publier.

## 6. Variables d'environnement (exemples, aucune vraie valeur)

| Variable | Où | Publique ? |
|---|---|---|
| `SUPABASE_URL` = `https://<ref>.supabase.co` | `boutique.json → supabaseUrl` (site) et Edge Functions | oui |
| `sb_publishable_…` (clé publique, nouvelle) | `boutique.json → supabaseAnonKey` (site) ; fournie aux Edge Functions dans `SUPABASE_PUBLISHABLE_KEYS` (objet JSON, clé `default`) | oui (protégée par la RLS) |
| `sb_secret_…` (clé serveur, nouvelle) | fournie aux Edge Functions dans `SUPABASE_SECRET_KEYS` (objet JSON, clé `default`) ; envoyée **uniquement** dans l'en-tête `apikey` | **non — jamais dans le dépôt ni le site** |
| `SUPABASE_ANON_KEY` = `<ancienne clé anon, un JWT>` | secours seulement (abandon annoncé par Supabase début 2027) | oui |
| `SUPABASE_SERVICE_ROLE_KEY` = `<ancienne clé service_role, un JWT>` | secours seulement, fourni aux Edge Functions | **non — jamais dans le dépôt ni le site** |
| `ORDER_TRUSTED_IP_HEADER` = `cf-connecting-ip` | secret facultatif de create-order, **seulement après vérification sur le projet de test** (aucun en-tête d'IP client n'est documenté par Supabase) | oui |
| `ORDER_HASH_SALT` = `<chaîne aléatoire ≥ 32 caractères>` | secret de la fonction create-order | **non** |
| `ORDER_ALLOWED_ORIGINS` = `https://ibrahima-sarr14.github.io` | secret de la fonction create-order (liste séparée par des virgules) | oui |
| `SUPABASE_DB_PASSWORD` = `<secret>` | gestionnaire de mots de passe / CLI | **non** |
| `PGLITE_DIR`, `PG_DIR`, `PG_URL` | poste local, tests uniquement (serveur local en accès sans mot de passe) | — |

`construire.py` refuse déjà une clé `service_role` dans `supabaseAnonKey`. Le fichier `supabase/.env` éventuel est ignoré par Git.

## 7. Reste à faire (étapes suivantes)

- Planifier `release_expired_reservations()` (pg_cron) à la création du projet ; ajuster la durée de 48 h si besoin. Décider aussi de planifier `_purge_source_keys(1000)`.
- Relancer toutes les suites sur PostgreSQL 17 réel, dont `concurrence.mjs` (migrations 12 à 15 jamais exécutées hors PGlite) ; vérifier `aal2` sur la plateforme.
- Décisions du propriétaire sur la conservation des données (voir ci-dessus).
- **Écran de gestion des commandes ordinaires** dans `administration.html` (non commencé).
- **Notifications** d'une nouvelle commande ou demande (non commencées ; canal à choisir : e-mail, SMS, WhatsApp Business, chacun avec un service externe et un secret).
- Protection plus forte contre les robots (CAPTCHA, par exemple Cloudflare Turnstile ou hCaptcha) : service tiers et secret à créer, sur décision.
- Étape 2 (faite et commise en local) : valider sur un vrai projet Supabase (Deno, passerelle, authentification, CORS réels) avec le kit `supabase/tests/distant/` (prêt, jamais exécuté).
- Site branché sur le projet de test, en local : `supabase/tests/serveur_test.mjs` (prêt, voir `docs/supabase-mise-en-service.md` § 9).
- Suivi de commande pour les invités (aujourd'hui : historique de l'appareil seulement).
- Anciennes tables de `schema.sql` (`newsletter`, `consultations`, `wishlist`, `carts`) : voir « Fonctions historiques ».
- Paiements, documents commerciaux (numérotation sans trou), rapports : étapes ultérieures ; règles fiscales à confirmer avec un comptable.
