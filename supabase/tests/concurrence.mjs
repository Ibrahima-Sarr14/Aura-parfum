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
      [user ? JSON.stringify({ sub: user, role: 'authenticated' }) : '{"role":"anon"}']);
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
const receive = (sku, n) => db.query(`select tests.login('${ADMIN_G}'); set role authenticated;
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
