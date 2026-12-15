/* =========================================================================
   concurrence.mjs — Tests de concurrence RÉELLE (plusieurs connexions
   simultanées). Nécessite un vrai serveur PostgreSQL (PGlite n'a qu'une
   connexion) :
     PG_DIR=C:/outils/pg PG_URL=postgresql://postgres@127.0.0.1:55432/postgres \
       node supabase/tests/concurrence.mjs
   Base neuve créée puis supprimée. Données fictives. Ne jamais viser un
   serveur de production.

   Chaque opération tourne dans sa propre transaction et garde ses verrous
   ~400 ms avant de valider : les opérations lancées « en même temps » se
   chevauchent donc vraiment.
   ========================================================================= */
import { openDb, prepare } from './run_local.mjs';

if (!process.env.PG_URL) { console.error('PG_URL requis (serveur PostgreSQL local).'); process.exit(2); }
const db = await openDb();
console.log('Moteur : ' + db.engine);
await prepare(db);

const ADMIN_V = 'c0000000-0000-4000-8000-00000000000c', ADMIN_G = 'd0000000-0000-4000-8000-00000000000d';
await db.exec(`insert into public.admin_users (user_id, role) values ('${ADMIN_V}', 'vente'), ('${ADMIN_G}', 'gestion');`);
// Scénarios 1 à 8 : la réservation atomique elle-même, sans le plafond par
// format de la migration 11 (testé dans 80_protection.sql et le scénario 10).
await db.exec('update public.order_protection_settings set hold_max_share_per_variant = 100;');
const HOLD = 400;
const results = [];
const ok = (label, cond, detail) => { results.push({ label, ok: !!cond, detail }); };

/* Une transaction isolée : rôle, jeton simulé, requête, attente, validation. */
async function tx(role, user, sql, params = []) {
  const c = await db.pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`,
      // Les utilisateurs de ce fichier sont des administrateurs : double authentification validée (aal2, migration 11).
      [user ? JSON.stringify({ sub: user, role: 'authenticated', aal: 'aal2' }) : '{"role":"anon"}']);
    const r = await c.query(sql, params);
    await c.query(`select pg_sleep(${HOLD / 1000})`);
    await c.query('commit');
    return { ok: true, row: r.rows[0] };
  } catch (e) {
    await c.query('rollback').catch(() => {});
    return { ok: false, err: e.message, code: e.code };
  } finally { c.release(); }
}
const order = (key, items) => tx('service_role', null,
  `select tests.commande($1, $2::jsonb) as r`, [key, JSON.stringify(items)]);
const setStatus = (id, to, note) => tx('authenticated', ADMIN_V,
  `select (public.admin_set_order_status($1::uuid, $2::public.order_status, $3)).status as s`, [id, to, note || null]);
const q1 = async (sql, p) => (await db.query(sql, p)).rows[0];
const inv = (sku) => q1(`select on_hand, reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where v.sku = $1`, [sku]);
const receive = (sku, n) => db.query(`select tests.login_admin('${ADMIN_G}'); set role authenticated;
  select public.admin_record_stock_movement((select id from public.product_variants where sku = '${sku}'), 'reception', ${n}, 'Test concurrence', null);
  reset role;`);

// 1. Deux clients, la dernière unité
await receive('LATTAFA-ASAD-100', 1);
let r = await Promise.all([order('c1-a', [{ sku: 'LATTAFA-ASAD-100', qty: 1 }]), order('c1-b', [{ sku: 'LATTAFA-ASAD-100', qty: 1 }])]);
let s = await inv('LATTAFA-ASAD-100');
ok('dernière unité, 2 commandes simultanées : 1 acceptée, 1 refusée (stock_insuffisant)',
  r.filter((x) => x.ok).length === 1 && r.some((x) => !x.ok && /AURA:stock_insuffisant/.test(x.err)) && s.on_hand === 1 && s.reserved === 1,
  JSON.stringify({ r: r.map((x) => x.ok || x.err), s }));

// 2. Vingt commandes simultanées pour 5 unités
const sku2 = (await q1(`select sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where not i.is_tracked and v.is_active order by sku limit 1`)).sku;
await receive(sku2, 5);
r = await Promise.all(Array.from({ length: 20 }, (_, i) => order('c2-' + i, [{ sku: sku2, qty: 1 }])));
s = await inv(sku2);
ok(`20 commandes simultanées pour 5 unités (${sku2}) : exactement 5 acceptées`,
  r.filter((x) => x.ok).length === 5 && r.filter((x) => !x.ok).every((x) => /stock_insuffisant/.test(x.err))
  && s.on_hand === 5 && s.reserved === 5, JSON.stringify({ acceptees: r.filter((x) => x.ok).length, s }));

// 3. Deux commandes multi-formats en ordre inverse (risque d'interblocage)
await receive('PDM-LAYTON-75', 1); await receive('PDM-LAYTON-125', 1);
r = await Promise.all([
  order('c3-a', [{ sku: 'PDM-LAYTON-75', qty: 1 }, { sku: 'PDM-LAYTON-125', qty: 1 }]),
  order('c3-b', [{ sku: 'PDM-LAYTON-125', qty: 1 }, { sku: 'PDM-LAYTON-75', qty: 1 }])]);
const a75 = await inv('PDM-LAYTON-75'), a125 = await inv('PDM-LAYTON-125');
ok('2 commandes multi-formats simultanées (ordre inverse) : 1 acceptée, aucun interblocage, aucune réservation partielle',
  r.filter((x) => x.ok).length === 1 && !r.some((x) => x.code === '40P01') && a75.reserved === 1 && a125.reserved === 1,
  JSON.stringify({ r: r.map((x) => x.ok || x.code + ' ' + x.err), a75, a125 }));

// 4. Même clé d'idempotence envoyée 5 fois en même temps
await receive('LATTAFA-KHAMRAH-100', 3);
r = await Promise.all(Array.from({ length: 5 }, () => order('c4-meme-cle', [{ sku: 'LATTAFA-KHAMRAH-100', qty: 2 }])));
const ids = new Set(r.filter((x) => x.ok).map((x) => x.row.r.order_id));
s = await inv('LATTAFA-KHAMRAH-100');
const nres = await q1(`select count(*)::int n from public.stock_reservations r join public.orders o on o.id = r.order_id
  where o.idempotency_key = tests.cle('c4-meme-cle')`);
ok('même clé ×5 simultanément : 5 réponses, 1 seule commande, 1 seule réservation',
  r.every((x) => x.ok) && ids.size === 1 && nres.n === 1 && s.reserved === 2,
  JSON.stringify({ r: r.map((x) => x.ok || x.err), ids: ids.size, nres, s }));
const orderC4 = [...ids][0];

// 5. Double confirmation simultanée
r = await Promise.all([setStatus(orderC4, 'confirmee'), setStatus(orderC4, 'confirmee')]);
s = await inv('LATTAFA-KHAMRAH-100');
const hist = await q1(`select count(*)::int n from public.order_status_history where order_id = $1 and to_status = 'confirmee'`, [orderC4]);
ok('double confirmation simultanée : 1 réussie, 1 refusée, réservé inchangé',
  r.filter((x) => x.ok).length === 1 && r.some((x) => /transition_interdite/.test(x.err)) && s.reserved === 2 && hist.n === 1,
  JSON.stringify({ r: r.map((x) => x.ok || x.err), s, hist }));

// 6. Double expédition simultanée
await setStatus(orderC4, 'en_preparation');
r = await Promise.all([setStatus(orderC4, 'expediee'), setStatus(orderC4, 'expediee')]);
s = await inv('LATTAFA-KHAMRAH-100');
ok('double expédition simultanée : 1 réussie, stock sorti une seule fois (3 → 1)',
  r.filter((x) => x.ok).length === 1 && s.on_hand === 1 && s.reserved === 0, JSON.stringify({ r: r.map((x) => x.ok || x.err), s }));

// 7. Annulation et expiration simultanées d'une réservation dépassée
r = await order('c7', [{ sku: 'LATTAFA-KHAMRAH-100', qty: 1 }]);
const o7 = r.row.r.order_id;
await db.query(`update public.stock_reservations set expires_at = now() - interval '1 minute' where order_id = $1`, [o7]);
r = await Promise.all([
  setStatus(o7, 'annulee', 'Test concurrence'),
  tx('service_role', null, 'select public.release_expired_reservations() as n')]);
s = await inv('LATTAFA-KHAMRAH-100');
const lib = await q1(`select count(*)::int n from public.stock_movements where order_id = $1 and reason = 'liberation'`, [o7]);
ok('annulation + expiration simultanées : une seule libération',
  r.every((x) => x.ok) && lib.n === 1 && s.reserved === 0 && s.on_hand === 1, JSON.stringify({ r: r.map((x) => x.ok ? x.row : x.err), lib, s }));

// 8. Commande et confirmation d'une autre commande sur la dernière unité
r = await order('c8-a', [{ sku: 'LATTAFA-KHAMRAH-100', qty: 1 }]);
const o8 = r.row.r.order_id;
await db.query(`update public.stock_reservations set expires_at = now() - interval '1 minute' where order_id = $1`, [o8]);
r = await Promise.all([setStatus(o8, 'confirmee'), order('c8-b', [{ sku: 'LATTAFA-KHAMRAH-100', qty: 1 }])]);
s = await inv('LATTAFA-KHAMRAH-100');
ok('réservation dépassée : confirmation et nouvelle commande simultanées, la dernière unité n\'est attribuée qu\'une fois',
  r.filter((x) => x.ok).length === 1 && s.reserved === 1 && s.on_hand === 1 && !r.some((x) => x.code === '40P01'),
  JSON.stringify({ r: r.map((x) => x.ok || x.err), s }));

// 9. Même NOUVELLE commande envoyée 5 fois en même temps au point d'entrée serveur :
//    une commande, et le compteur du téléphone ne compte qu'un envoi (migration 11).
const TEL9 = 'tel:' + 'a'.repeat(64);
const checked = (key, tel, items) => tx('service_role', null,
  `select public.create_order_checked(tests.cle($1), $2::jsonb,
     '{"full_name":"Client Test","phone":"77 000 00 09","email":"client@exemple.test"}'::jsonb,
     '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 9"}'::jsonb,
     'wave', 'TEST — commande fictive', null, array[$3]) as r`, [key, JSON.stringify(items), tel]);
const sku9 = (await q1(`select sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where not i.is_tracked and v.is_active order by sku limit 1`)).sku;
r = await Promise.all(Array.from({ length: 5 }, () => checked('c9-meme-cle', TEL9, [{ sku: sku9, qty: 1 }])));
const hits = await q1(`select coalesce(sum(hits), 0)::int n from public.order_rate_limits where bucket = $1`, [TEL9]);
const n9 = await q1(`select count(*)::int n from public.orders where idempotency_key = tests.cle('c9-meme-cle')`);
ok('même nouvelle commande ×5 simultanément (create_order_checked) : 1 commande, compteur du téléphone = 1',
  r.every((x) => x.ok) && n9.n === 1 && hits.n === 1, JSON.stringify({ r: r.map((x) => x.ok || x.err), n9, hits }));

// 10. Plafond global du stock tenu par les commandes non confirmées, sous concurrence
await receive(sku9, 40);
const base10 = (await q1(`select coalesce(sum(quantity), 0)::int n from public.stock_reservations where status = 'active' and expires_at is not null`)).n;
await db.query(`update public.order_protection_settings set hold_max_units_unconfirmed = $1`, [base10 + 9]);
r = await Promise.all(Array.from({ length: 10 }, (_, i) =>
  checked('c10-' + i, 'tel:' + String(i).repeat(64).slice(0, 64), [{ sku: sku9, qty: 3 }])));
const held10 = (await q1(`select coalesce(sum(quantity), 0)::int n from public.stock_reservations where status = 'active' and expires_at is not null`)).n;
ok('10 commandes simultanées de 10 téléphones (3 unités, plafond global +9) : toutes acceptées, au plus 9 unités tenues en plus',
  r.every((x) => x.ok) && held10 - base10 <= 9 && held10 - base10 === 9, JSON.stringify({ r: r.map((x) => x.ok || x.err), base10, held10 }));
await db.query('update public.order_protection_settings set hold_max_units_unconfirmed = 40');

// 11. Deux demandes de disponibilité simultanées pour un stock limité (option C)
await db.exec('update public.order_protection_settings set hold_max_share_per_variant = 50;');   // réglage proposé
const sku11 = (await q1(`select sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where not i.is_tracked and v.is_active order by sku limit 1`)).sku;
await receive(sku11, 2);                                            // plafond par format : 1 unité tenue
let r11 = await checked('c11-normale', 'tel:' + 'b'.repeat(64), [{ sku: sku11, qty: 1 }]);
r = await Promise.all([checked('c11-a', 'tel:' + 'c'.repeat(64), [{ sku: sku11, qty: 1 }]),
                       checked('c11-b', 'tel:' + 'd'.repeat(64), [{ sku: sku11, qty: 1 }])]);
s = await inv(sku11);
ok('1 commande réservée, puis 2 demandes simultanées (1 unité libre) : 2 demandes a_verifier, aucune réservation de plus',
  r11.ok && r11.row.r.status === 'en_attente' && r.every((x) => x.ok && x.row.r.status === 'a_verifier') && s.reserved === 1,
  JSON.stringify({ r11: r11.ok || r11.err, r: r.map((x) => x.ok ? x.row.r.status : x.err), s }));

// 12. Acceptation simultanée des deux demandes : une seule passe, aucune survente
const accept = (id) => tx('authenticated', ADMIN_V,
  `select (public.admin_accept_availability_request($1::uuid)).status as s`, [id]);
const ids11 = r.map((x) => x.row.r.order_id);
r = await Promise.all(ids11.map(accept));
s = await inv(sku11);
ok('acceptation simultanée de 2 demandes pour 1 unité libre : 1 acceptée, 1 refusée (stock_insuffisant), réservé = physique',
  r.filter((x) => x.ok).length === 1 && r.some((x) => !x.ok && /stock_insuffisant/.test(x.err)) && s.reserved === 2 && s.on_hand === 2
  && !r.some((x) => x.code === '40P01'), JSON.stringify({ r: r.map((x) => x.ok ? x.row.s : x.err), s }));

// 13. Double acceptation simultanée de la même demande
await receive(sku11, 20);
const r13 = await checked('c13', 'tel:' + 'e'.repeat(64), [{ sku: sku11, qty: 7 }]);      // 7 > 6 par commande : demande
r = await Promise.all([accept(r13.row.r.order_id), accept(r13.row.r.order_id)]);
const n13 = await q1(`select count(*)::int n from public.stock_reservations where order_id = $1`, [r13.row.r.order_id]);
s = await inv(sku11);
ok('double acceptation simultanée de la même demande : 1 réussie, 1 refusée (transition_interdite), une seule réservation',
  r13.row.r.status === 'a_verifier' && r.filter((x) => x.ok).length === 1 && r.some((x) => /transition_interdite/.test(x.err))
  && n13.n === 1 && s.reserved === 9, JSON.stringify({ r: r.map((x) => x.ok ? x.row.s : x.err), n13, s }));

// ======================= Migration 12 : demandes de disponibilité =======================
// Toutes les vérifications portent sur l'état réel de la base (lignes de orders,
// réservations, stock), pas seulement sur les réponses.
const { createHash } = await import('node:crypto');
const cle = (type, label) => type + ':' + createHash('sha256').update('conc|' + label).digest('hex');
const checkedK = (key, keys, items) => tx('service_role', null,
  `select public.create_order_checked(tests.cle($1), $2::jsonb,
     '{"full_name":"Client Test","phone":"77 000 00 09","email":"client@exemple.test"}'::jsonb,
     '{"city":"Dakar","district":"Quartier test","address":"Adresse de test 9"}'::jsonb,
     'wave', 'TEST — concurrence m12', null, $3::text[]) as r`, [key, JSON.stringify(items), keys]);
const demandesDe = async (k) => (await q1(`select count(*)::int n from public.orders
  where stock_hold_skipped is not null and created_at > now() - interval '24 hours' and source_keys @> array[$1]`, [k])).n;
const enAttente = async () => (await q1(`select count(*)::int n from public.orders where status = 'a_verifier' and created_at > now() - interval '24 hours'`)).n;
const motif = (x) => (x.ok ? x.row.r.status : (/AURA:[a-z_]+/.exec(x.err) || [x.err])[0]);
const sku14 = (await q1(`select sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where not i.is_tracked and v.is_active order by sku desc limit 1`)).sku;
await receive(sku14, 300);
await db.query('update public.order_protection_settings set requests_pending_max = 100000');   // isolé ci-dessous (scénario 16)

// 14. Même téléphone : 5 demandes simultanées différentes (quota 3 sur 24 h)
const tel14 = cle('tel', '14');
const paniers14 = [[{ sku: sku14, qty: 7 }], [{ sku: sku14, qty: 8 }], [{ sku: sku14, qty: 9 }], [{ sku: sku14, qty: 10 }],
  [{ sku: sku14, qty: 3 }, { sku: sku9, qty: 4 }]];                 // 5 paniers différents (10 unités au plus par ligne)
r = await Promise.all(paniers14.map((items, i) => checkedK('c14-' + i, [tel14], items)));
ok('5 demandes simultanées du même téléphone : exactement 3 enregistrées en base, 2 refusées (trop_de_demandes)',
  (await demandesDe(tel14)) === 3 && r.filter((x) => x.ok).length === 3 && r.filter((x) => /trop_de_demandes/.test(x.err)).length === 2,
  JSON.stringify(r.map(motif)));

// 15. Même IP vérifiée, téléphones différents : quota par source (réglé à 5 pour ce test, puis rétabli à 15)
await db.query('update public.order_protection_settings set requests_per_day_source = 5');
const ip15 = cle('ip', '15');
r = await Promise.all(Array.from({ length: 12 }, (_, i) => checkedK('c15-' + i, [cle('tel', '15-' + i), ip15], [{ sku: sku14, qty: 7 }])));
ok('12 demandes simultanées depuis la même IP vérifiée (12 téléphones, quota 5) : exactement 5 en base, 7 refusées',
  (await demandesDe(ip15)) === 5 && r.filter((x) => x.ok).length === 5 && r.filter((x) => /trop_de_demandes/.test(x.err)).length === 7,
  JSON.stringify(r.map(motif)));
await db.query('update public.order_protection_settings set requests_per_day_source = 15');

// 16. Plafond global : 12 demandes simultanées (12 téléphones) pour 4 places restantes
const base16 = await enAttente();
await db.query('update public.order_protection_settings set requests_pending_max = $1', [base16 + 4]);
r = await Promise.all(Array.from({ length: 12 }, (_, i) => checkedK('c16-' + i, [cle('tel', '16-' + i)], [{ sku: sku14, qty: 7 }])));
const n16 = await enAttente();
const ord16 = await checkedK('c16-ordinaire', [cle('tel', '16-ord')], [{ sku: sku14, qty: 1 }]);
ok('plafond global sous concurrence : exactement 4 demandes de plus en base (jamais au-delà), 8 refusées (demandes_saturees)',
  n16 === base16 + 4 && r.filter((x) => x.ok).length === 4 && r.filter((x) => /demandes_saturees/.test(x.err)).length === 8,
  JSON.stringify({ base16, n16, r: r.map(motif) }));
ok('… pendant la saturation, une commande ordinaire est acceptée et réservée',
  ord16.ok && ord16.row.r.status === 'en_attente' && ord16.row.r.reservation_expires_at, motif(ord16));
await db.query('update public.order_protection_settings set requests_pending_max = 100000');

// 17. Doublons en concurrence : 6 envois identiques (même téléphone, même panier, clés différentes)
const tel17 = cle('tel', '17');
r = await Promise.all(Array.from({ length: 6 }, (_, i) => checkedK('c17-' + i, [tel17], [{ sku: sku14, qty: 9 }])));
ok('6 demandes identiques simultanées : 1 seule en base, 5 refusées (demande_en_double)',
  (await demandesDe(tel17)) === 1 && r.filter((x) => x.ok).length === 1 && r.filter((x) => /demande_en_double/.test(x.err)).length === 5,
  JSON.stringify(r.map(motif)));

// 18. Acceptation simultanée de demandes distinctes : 5 demandes de 7 unités, 20 unités libres
const sku18 = (await q1(`select sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where not i.is_tracked and v.is_active order by sku desc limit 1`)).sku;
await receive(sku18, 20);
const dem18 = [];
for (let i = 0; i < 5; i++) dem18.push(await checkedK('c18-' + i, [cle('tel', '18-' + i)], [{ sku: sku18, qty: 7 }]));
r = await Promise.all(dem18.map((x) => accept(x.row.r.order_id)));
s = await inv(sku18);
const res18 = (await q1(`select count(*)::int n from public.stock_reservations where order_id = any($1::uuid[]) and status = 'active'`,
  [dem18.map((x) => x.row.r.order_id)])).n;
ok('5 acceptations simultanées (7 unités chacune, 20 libres) : exactement 2 acceptées, 3 refusées, réservé 14 ≤ 20, aucun interblocage',
  dem18.every((x) => x.ok && x.row.r.status === 'a_verifier') && r.filter((x) => x.ok).length === 2 && res18 === 2
  && s.reserved === 14 && s.on_hand === 20 && r.filter((x) => !x.ok).every((x) => /stock_insuffisant/.test(x.err)) && !r.some((x) => x.code === '40P01'),
  JSON.stringify({ r: r.map((x) => x.ok ? x.row.s : x.err), s }));

// 19. Annulation pendant une tentative d'acceptation (même demande)
await receive(sku18, 10);
const d19 = await checkedK('c19', [cle('tel', '19')], [{ sku: sku18, qty: 7 }]);
r = await Promise.all([accept(d19.row.r.order_id), setStatus(d19.row.r.order_id, 'annulee', 'Test concurrence')]);
const e19 = await q1(`select o.status, (select count(*)::int from public.stock_reservations s where s.order_id = o.id and s.status = 'active') actives
  from public.orders o where o.id = $1`, [d19.row.r.order_id]);
// Deux ordres possibles, tous deux légitimes : annulation d'abord (l'acceptation est alors refusée,
// transition_interdite), ou acceptation d'abord puis annulation de la commande acceptée (permise,
// la réservation est libérée). Interdit : un état incohérent ou un interblocage.
ok('acceptation et annulation simultanées : état final cohérent (annulée sans réservation, ou acceptée avec 1 réservation), aucun interblocage',
  r[1].ok && !r.some((x) => x.code === '40P01')
  && (r[0].ok ? (e19.status === 'annulee' && e19.actives === 0) : (/transition_interdite/.test(r[0].err) && e19.status === 'annulee' && e19.actives === 0))
  && (await q1(`select count(*)::int n from public.stock_reservations where order_id = $1 and status = 'active'`, [d19.row.r.order_id])).n === 0,
  JSON.stringify({ r: r.map((x) => x.ok ? 'ok' : x.err), e19 }));

// 20. Purge simultanée : 3 transactions, 30 commandes anciennes, lots de 10
// Format non suivi : aucune réservation, seule l'ancienneté décide de la purge.
const skuLibre = (await q1(`select sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where not i.is_tracked and v.is_active order by sku limit 1 offset 3`)).sku;
const ids20 = [];
for (let i = 0; i < 30; i++) ids20.push((await checkedK('c20-' + i, [cle('tel', '20-' + i)], [{ sku: skuLibre, qty: 1 }])).row.r.order_id);
await db.query(`update public.orders set created_at = now() - interval '8 days' where id = any($1::uuid[])`, [ids20]);
await db.query(`select public._purge_source_keys(1000) where exists (select 1 from public.orders where id <> all($1::uuid[])
  and source_keys is not null and created_at < now() - interval '7 days')`, [ids20]);   // anciennes lignes d'autres scénarios
const photo = async () => (await q1(`select md5(string_agg(concat_ws('|', id, status, payment_status, customer_id, created_at, total_xof,
  delivery_snapshot, stock_hold_skipped), ',' order by id)) h from public.orders`)).h;
const avant20 = await photo();
const t20 = Date.now();
r = await Promise.all([1, 2, 3].map(() => tx('service_role', null, 'select public._purge_source_keys(10) as n')));
const dt20 = Date.now() - t20;
const reste20 = (await q1(`select count(*)::int n from public.orders where id = any($1::uuid[]) and source_keys is not null`, [ids20])).n;
ok('purge par 3 transactions simultanées (lots de 10) : 10 + 10 + 10 lignes distinctes, 30 empreintes effacées, rien d\'autre modifié',
  r.every((x) => x.ok && x.row.n === 10) && reste20 === 0 && (await photo()) === avant20,
  JSON.stringify({ n: r.map((x) => x.ok ? x.row.n : x.err), reste20 }));
ok('… sans attente entre transactions (durée < 2 × la tenue des verrous)', dt20 < 2 * HOLD + 300, dt20 + ' ms');

// 21. FOR UPDATE SKIP LOCKED : une ligne verrouillée par une autre transaction est sautée, sans attente
const ids21 = [];
for (let i = 0; i < 3; i++) ids21.push((await checkedK('c21-' + i, [cle('tel', '21-' + i)], [{ sku: skuLibre, qty: 1 }])).row.r.order_id);
await db.query(`update public.orders set created_at = now() - interval '8 days' where id = any($1::uuid[])`, [ids21]);
const verrou = await db.pool.connect();
await verrou.query('begin');
await verrou.query('select id from public.orders where id = $1 for update', [ids21[0]]);
const t21 = Date.now();
const p21 = await tx('service_role', null, 'select public._purge_source_keys(1000) as n');
const dt21 = Date.now() - t21;
const gardee = (await q1(`select source_keys is not null k from public.orders where id = $1`, [ids21[0]])).k;
await verrou.query('commit'); verrou.release();
const reprise = await tx('service_role', null, 'select public._purge_source_keys(1000) as n');
ok('SKIP LOCKED : la ligne verrouillée ailleurs est sautée (2 effacées, 1 gardée), sans attendre le verrou',
  p21.ok && p21.row.n === 2 && gardee === true && dt21 < HOLD + 600, JSON.stringify({ n: p21.ok ? p21.row.n : p21.err, gardee, dt21 }));
ok('… reprise à l\'appel suivant une fois le verrou libéré (1 effacée)', reprise.ok && reprise.row.n === 1,
  JSON.stringify(reprise.ok ? reprise.row : reprise.err));

// 22. Aucun seuil dépassé, réglages rétablis
await db.query('update public.order_protection_settings set requests_pending_max = 50');
const dep = await q1(`with k as (select unnest(source_keys) k from public.orders
                                  where stock_hold_skipped is not null and created_at > now() - interval '24 hours')
  select count(*) filter (where n > 3 and k like 'tel:%')::int tel, count(*) filter (where n > 15 and k like 'ip:%')::int ip
    from (select k, count(*) n from k group by k) x`);
ok('aucun téléphone au-delà de 3 demandes, aucune IP au-delà de 15 sur 24 h ; réglages rétablis (3, 15, 50)',
  dep.tel === 0 && dep.ip === 0 && JSON.stringify(Object.values(await q1(`select requests_per_day_phone, requests_per_day_source, requests_pending_max
    from public.order_protection_settings`))) === '[3,15,50]', JSON.stringify(dep));

// Invariants finaux
const bad = await q1(`select count(*)::int n from public.inventory i
  where i.reserved <> coalesce((select sum(quantity) from public.stock_reservations r where r.variant_id = i.variant_id and r.status = 'active'), 0)
     or i.on_hand <> coalesce((select sum(delta_on_hand) from public.stock_movements m where m.variant_id = i.variant_id), 0)
     or i.reserved <> coalesce((select sum(delta_reserved) from public.stock_movements m where m.variant_id = i.variant_id), 0)
     or i.on_hand < 0 or i.reserved > i.on_hand`);
ok('invariants : réservé = réservations actives = mouvements, jamais négatif', bad.n === 0, JSON.stringify(bad));

for (const x of results) console.log(`  ${x.ok ? 'RÉUSSI' : 'ÉCHEC '}  ${x.label}${x.ok ? '' : '  [' + x.detail + ']'}`);
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussi(s), ${ko} échec(s) sur ${results.length} tests de concurrence.`);
await db.close();
process.exit(ko ? 1 : 0);
