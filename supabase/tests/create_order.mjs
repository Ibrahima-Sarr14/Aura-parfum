/* =========================================================================
   create_order.mjs — Tests de bout en bout de la fonction serveur create-order :
   requêtes HTTP réelles → handler.ts (le code déployé) → passerelle locale
   (rôles PostgREST simulés) → vrai serveur PostgreSQL (plusieurs connexions).
     PG_DIR=C:/outils/pg PG_URL=postgresql://postgres@127.0.0.1:55432/postgres \
       node supabase/tests/create_order.mjs
   Nécessite Node 23.6 ou plus (lecture directe du TypeScript). Base neuve,
   données fictives, aucune clé réelle, aucun service distant.
   ========================================================================= */
import { randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, prepare } from './run_local.mjs';
import { startGateway } from './local/passerelle.mjs';
import { createHandler } from '../functions/create-order/handler.ts';

if (!process.env.PG_URL && !process.env.PGLITE_DIR) { console.error('PG_URL (serveur PostgreSQL local) ou PGLITE_DIR requis.'); process.exit(2); }
// Avec PGlite (PGLITE_DIR, sans PG_URL) : requêtes sérialisées, aucune concurrence réelle.
// Les essais simultanés y passent l'un après l'autre : seul PostgreSQL les vérifie vraiment.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = await openDb();
console.log('Moteur : ' + db.engine);
await prepare(db);
// Clés : CLES=new (sb_publishable_… / sb_secret_…, défaut) ou CLES=legacy (anon / service_role).
// L'IP de confiance est cf-connecting-ip (une par requête) ; x-forwarded-for est fourni mais jamais lu.
const gw = await startGateway({ pool: db.pool, root, keys: process.env.CLES || 'new', trustedIpHeader: 'cf-connecting-ip' });
console.log('Clés : ' + (gw.keys === 'new' ? 'nouvelles (sb_publishable_… / sb_secret_…)' : 'anciennes (anon / service_role)'));

const A = 'a0000000-0000-4000-8000-00000000000a', B = 'b0000000-0000-4000-8000-00000000000b', G = 'd0000000-0000-4000-8000-00000000000d';
await db.exec(`insert into public.admin_users (user_id, role) values ('${G}', 'gestion');`);
// Sections 1 à 14 : réservation atomique elle-même, sans le plafond par format
// (migration 11), qui est testé à part en section 15 et dans 80_protection.sql.
await db.exec('update public.order_protection_settings set hold_max_share_per_variant = 100;');
const results = [];
const ok = (n, label, cond, detail) => results.push({ n, label, ok: !!cond, detail });
const q1 = async (sql, p) => (await db.query(sql, p)).rows[0];
let ipN = 0;
const ip = () => '10.0.' + Math.floor(++ipN / 250) + '.' + (ipN % 250);           // une IP par requête
const phone = () => '77' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0');
const freeSkus = (await db.query(`select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where v.is_active and not i.is_tracked order by v.sku`)).rows.map((r) => r.sku);
const SKU = freeSkus[0];
const price = async (sku) => (await q1(`select public.variant_sale_price(v) p from public.product_variants v where sku = $1`, [sku])).p;
const receive = (sku, n) => db.query(`select tests.login_admin('${G}'); set role authenticated;
  select public.admin_record_stock_movement((select id from public.product_variants where sku = '${sku}'), 'reception', ${n}, 'Test create-order', null);
  reset role;`);

function body(o = {}) {
  return {
    idempotency_key: o.key || randomUUID(),
    items: o.items || [{ sku: SKU, qty: 1 }],
    customer: { full_name: 'Client Test', phone: o.phone || phone(), email: 'client@exemple.test' },
    delivery: { city: o.city || 'Dakar', district: 'Quartier test', address: o.address ?? 'Adresse de test 12' },
    payment_method: o.pay || 'wave',
    remarks: 'TEST — commande fictive',
    ...(o.extra || {}),
  };
}
// En-têtes du site : clé publique dans apikey ; Authorization seulement pour un
// jeton client (ou l'ancienne clé anon, qui est un JWT).
const pub = (token) => ({ apikey: gw.ANON,
  ...(token ? { Authorization: 'Bearer ' + token } : gw.keys === 'legacy' ? { Authorization: 'Bearer ' + gw.ANON } : {}) });
async function post(b, { token, origin = gw.origin, raw, headers = {} } = {}) {
  try {
    const r = await fetch(gw.origin + '/functions/v1/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...pub(token),
        Origin: origin, 'cf-connecting-ip': ip(), 'X-Forwarded-For': '203.0.113.7', ...headers },
      body: raw ?? JSON.stringify(b),
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* corps non JSON */ }
    return { status: r.status, json, text, headers: r.headers };
  } catch (e) { return { status: 0, network: true, err: e.message }; }
}
const orderOf = (ref) => q1(`select o.*, (select count(*)::int from public.order_items i where i.order_id = o.id) n_items
  from public.orders o where order_number = $1`, [ref]);

// ---------------------------------------------------------------- 1. Création normale
let r = await post(body({ items: [{ sku: SKU, qty: 2 }] }));
let o = r.json && r.json.order;
let p = await price(SKU);
ok(1, 'commande normale : 200, référence serveur, montants recalculés par la base',
  r.status === 200 && /^AUR-\d{4}-\d{6}$/.test(o.reference) && o.subtotal_xof === 2 * p && o.delivery_fee_xof === 3000
  && o.total_xof === 2 * p + 3000 && o.replay === false, r.text);
ok(1, 'réponse minimale : ni identifiant interne, ni coordonnées client',
  r.json && o && !('order_id' in o) && !/Client Test|exemple\.test|Adresse de test|customer/.test(r.text), r.text);
const db1 = o && await orderOf(o.reference);
ok(1, 'instantané en base : lignes, prix et statut « en_attente »', db1 && db1.n_items === 1 && db1.total_xof === o.total_xof && db1.status === 'en_attente');
r = await post(body({ city: 'Retrait en boutique — Parcelles Assainies', address: '' }));
ok(1, 'retrait en boutique : sans adresse, frais 0', r.status === 200 && r.json.order.delivery_fee_xof === 0, r.text);
r = await post(body({ city: 'Autre pays de la CEDEAO', extra: { customer: { full_name: 'Client Test', phone: '+225 07 07 07 07 07' } } }));
ok(1, 'CEDEAO : frais sur devis (null), statut « a_chiffrer »', r.status === 200 && r.json.order.delivery_fee_xof === null && r.json.order.status === 'a_chiffrer', r.text);

// ---------------------------------------------------------------- 2. Prix falsifié
r = await post(body({ items: [{ sku: SKU, qty: 1, price: 1, price_xof: 1, unit_price_xof: 1 }],
  extra: { subtotal: 1, total: 1, total_xof: 1, delivery_fee_xof: 0, prices: { [SKU]: 1 } } }));
ok(2, 'prix, sous-total, frais et total envoyés par le navigateur : ignorés',
  r.status === 200 && r.json.order.subtotal_xof === p && r.json.order.total_xof === p + 3000
  && (await orderOf(r.json.order.reference)).total_xof === p + 3000, r.text);

// ---------------------------------------------------------------- 3. Produit inexistant
r = await post(body({ items: [{ sku: 'PARFUM-INEXISTANT-100', qty: 1 }] }));
ok(3, 'SKU inexistant : 409 article_indisponible', r.status === 409 && r.json.error === 'article_indisponible', r.text);
r = await post(body({ items: [{ sku: "x'; drop table orders;--", qty: 1 }] }));
ok(3, 'SKU malformé (injection) : refusé avant la base', r.status === 409 && r.json.error === 'article_indisponible', r.text);
r = await post(body({ items: [{ variant_id: randomUUID(), qty: 1 }] }));
ok(3, 'article sans SKU : refusé', r.status === 409 && r.json.error === 'article_indisponible', r.text);

// ---------------------------------------------------------------- 4. Quantité invalide
for (const qty of [0, 11, 1.5, -1, '2', null]) {
  r = await post(body({ items: [{ sku: SKU, qty }] }));
  ok(4, `quantité ${JSON.stringify(qty)} : 400 quantite_invalide`, r.status === 400 && r.json.error === 'quantite_invalide', r.text);
}
r = await post(body({ items: [{ sku: SKU, qty: 6 }, { sku: SKU, qty: 6 }] }));
ok(4, 'doublons fusionnés au-delà de 10 : refusé', r.status === 400 && r.json.error === 'quantite_invalide', r.text);
r = await post(body({ items: Array.from({ length: 31 }, (_, i) => ({ sku: freeSkus[i % freeSkus.length], qty: 1 })) }));
ok(4, '31 lignes : 400 panier_trop_grand', r.status === 400 && r.json.error === 'panier_trop_grand', r.text);
r = await post(body({ items: [] }));
ok(4, 'panier vide : 400 panier_vide', r.status === 400 && r.json.error === 'panier_vide', r.text);

// ---------------------------------------------------------------- 5. Format indisponible
const OFF = freeSkus[1];
await db.query(`update public.product_variants set is_active = false where sku = $1`, [OFF]);
r = await post(body({ items: [{ sku: OFF, qty: 1 }] }));
ok(5, 'format désactivé : 409 article_indisponible', r.status === 409 && r.json.error === 'article_indisponible', r.text);
await db.query(`update public.product_variants set is_active = true where sku = $1`, [OFF]);
const EPUISE = freeSkus[2];
await receive(EPUISE, 1);
await post(body({ items: [{ sku: EPUISE, qty: 1 }] }));
r = await post(body({ items: [{ sku: EPUISE, qty: 1 }] }));
ok(5, 'format épuisé (stock suivi, tout réservé) : 409 stock_insuffisant', r.status === 409 && r.json.error === 'stock_insuffisant', r.text);

// ---------------------------------------------------------------- 6. Livraison invalide
r = await post(body({ city: 'Paris' }));
ok(6, 'ville hors zones : 400 ville_inconnue', r.status === 400 && r.json.error === 'ville_inconnue', r.text);
r = await post(body({ address: '' }));
ok(6, 'livraison sans adresse : 400 adresse_invalide', r.status === 400 && r.json.error === 'adresse_invalide', r.text);
r = await post(body({ pay: 'carte-bancaire' }));
ok(6, 'moyen de paiement inconnu : 400 paiement_inconnu', r.status === 400 && r.json.error === 'paiement_inconnu', r.text);
r = await post(body({ city: 'Autre pays de la CEDEAO', pay: 'livraison', extra: { customer: { full_name: 'Client Test', phone: '+225 07 07 07 07 07' } } }));
ok(6, 'paiement à la livraison hors Sénégal : 400 paiement_indisponible_zone', r.status === 400 && r.json.error === 'paiement_indisponible_zone', r.text);
r = await post(body({ phone: '12345' }));
ok(6, 'téléphone invalide : 400 telephone_invalide', r.status === 400 && r.json.error === 'telephone_invalide', r.text);

// ---------------------------------------------------------------- 7. Commandes en double
let key = randomUUID(), tel = phone();
let rs = await Promise.all(Array.from({ length: 5 }, () => post(body({ key, phone: tel }))));
let refs = new Set(rs.map((x) => x.json && x.json.order && x.json.order.reference));
let n = await q1(`select count(*)::int n from public.orders where idempotency_key = $1`, [key]);
ok(7, 'même clé envoyée 5 fois en même temps (double clic, plusieurs onglets) : 1 seule commande',
  rs.every((x) => x.status === 200) && refs.size === 1 && n.n === 1, JSON.stringify(rs.map((x) => x.status)));
r = await post(body({ key, phone: '78 999 99 99' }));
ok(7, 'même clé, contenu différent : 409 idempotence_conflit', r.status === 409 && r.json.error === 'idempotence_conflit', r.text);

// ---------------------------------------------------------------- 8. Référence conservée
const ref8 = [...refs][0];
r = await post(body({ key, phone: tel }));
ok(8, 'nouvel essai : même référence, replay', r.status === 200 && r.json.order.reference === ref8 && r.json.order.replay === true, r.text);
key = randomUUID(); tel = phone();
gw.state.mode = 'drop';                                        // commande traitée, réponse perdue
const lost = await post(body({ key, phone: tel }));
r = await post(body({ key, phone: tel }));
n = await q1(`select count(*)::int n from public.orders where idempotency_key = $1`, [key]);
ok(8, 'réponse perdue (coupure réseau) puis nouvel essai : même commande, aucun doublon',
  lost.network && r.status === 200 && r.json.order.replay === true && n.n === 1, JSON.stringify({ lost, r: r.status }));

// ---------------------------------------------------------------- 9. Réservation atomique (concurrence réelle)
const LAST = freeSkus[3];
await receive(LAST, 1);
rs = await Promise.all([post(body({ items: [{ sku: LAST, qty: 1 }] })), post(body({ items: [{ sku: LAST, qty: 1 }] }))]);
let inv = await q1(`select on_hand, reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [LAST]);
ok(9, 'dernière unité, 2 commandes HTTP simultanées : 1 acceptée, 1 refusée (stock_insuffisant)',
  rs.filter((x) => x.status === 200).length === 1 && rs.some((x) => x.status === 409 && x.json.error === 'stock_insuffisant')
  && inv.reserved === 1, JSON.stringify({ s: rs.map((x) => x.status), inv }));
const M1 = freeSkus[4], M2 = freeSkus[5];
await receive(M1, 1); await receive(M2, 1);
rs = await Promise.all([post(body({ items: [{ sku: M1, qty: 1 }, { sku: M2, qty: 1 }] })), post(body({ items: [{ sku: M2, qty: 1 }, { sku: M1, qty: 1 }] }))]);
const i1 = await q1(`select reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [M1]);
const i2 = await q1(`select reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [M2]);
ok(9, '2 commandes multi-formats simultanées (ordre inverse) : 1 acceptée, aucune réservation partielle',
  rs.filter((x) => x.status === 200).length === 1 && i1.reserved === 1 && i2.reserved === 1, JSON.stringify(rs.map((x) => x.status)));
const POOL = freeSkus[6];
await receive(POOL, 5);
rs = await Promise.all(Array.from({ length: 15 }, () => post(body({ items: [{ sku: POOL, qty: 1 }] }))));
inv = await q1(`select on_hand, reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [POOL]);
ok(9, '15 commandes HTTP simultanées pour 5 unités : exactement 5 acceptées',
  rs.filter((x) => x.status === 200).length === 5 && inv.reserved === 5, JSON.stringify({ n: rs.filter((x) => x.status === 200).length, inv }));

// ---------------------------------------------------------------- 10. Expiration et libération
const first = rs.find((x) => x.status === 200).json.order;
ok(10, 'réservation annoncée au client (expiration ≈ 48 h)',
  first.reservation_expires_at && Math.abs(new Date(first.reservation_expires_at) - Date.now() - 48 * 3600e3) < 120e3, first.reservation_expires_at);
await db.query(`update public.stock_reservations set expires_at = now() - interval '1 minute'
  where order_id = (select id from public.orders where order_number = $1)`, [first.reference]);
r = await post(body({ items: [{ sku: POOL, qty: 1 }] }));
const st = await q1(`select r.status from public.stock_reservations r join public.orders o on o.id = r.order_id where o.order_number = $1`, [first.reference]);
inv = await q1(`select reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [POOL]);
ok(10, 'réservation expirée : unité libérée et reprise par une nouvelle commande',
  r.status === 200 && st.status === 'expiree' && inv.reserved === 5, JSON.stringify({ r: r.status, st, inv }));
r = await post(body({ items: [{ sku: POOL, qty: 1 }] }));
ok(10, '… plus aucune unité ensuite', r.status === 409 && r.json.error === 'stock_insuffisant', r.text);

// ---------------------------------------------------------------- 11. Isolation entre clients
const tA = gw.issueToken(A), tB = gw.issueToken(B);
const rA = await post(body({ phone: '77 100 00 01' }), { token: tA });
const rB = await post(body({ phone: '77 100 00 02' }), { token: tB });
const get = async (path, token) => {
  const x = await fetch(gw.origin + path, { headers: pub(token) });
  return { status: x.status, json: await x.json().catch(() => null) };
};
// Colonnes nommées, comme le site (api.js) : depuis la migration 13, « select=* »
// sur orders est refusé aux clients (droits par colonne) — vérifié juste après.
const COLS = 'id,order_number,status,total_xof,created_at,delivery_snapshot';
const ordA = await get('/rest/v1/orders?select=' + COLS, tA), ordB = await get('/rest/v1/orders?select=' + COLS, tB);
const tout = await get('/rest/v1/orders', tA), interne = await get('/rest/v1/orders?select=order_number,source_keys', tA);
ok(11, 'client : « select=* » et colonne interne (source_keys) refusés (42501), aucune donnée renvoyée',
  [401, 403].includes(tout.status) && tout.json && tout.json.code === '42501' && [401, 403].includes(interne.status) && interne.json && interne.json.code === '42501',  // PostgREST : 401 (anon) ou 403 (authenticated)
  JSON.stringify([tout.status, interne.status]));
ok(11, 'commande d\'un client connecté rattachée à son compte',
  rA.status === 200 && (await q1(`select c.auth_user_id u from public.orders o join public.customers c on c.id = o.customer_id where order_number = $1`, [rA.json.order.reference])).u === A);
ok(11, 'chaque client ne lit que ses commandes',
  ordA.status === 200 && ordA.json.length === 1 && ordA.json[0].order_number === rA.json.order.reference
  && ordB.json.length === 1 && ordB.json[0].order_number === rB.json.order.reference, JSON.stringify({ a: ordA.json?.length, b: ordB.json?.length }));
const itemsB = await get('/rest/v1/order_items', tB);
ok(11, 'lignes de commande : celles du client seulement', itemsB.status === 200 && itemsB.json.every((i) => i.order_id === ordB.json[0].id));
r = await post(body(), { token: gw.forgeToken(A) });
ok(11, 'jeton falsifié (non émis par l\'authentification) : 401, aucune commande', r.status === 401 && r.json.error === 'session_expiree', r.text);
r = await post({ ...body(), auth_user_id: A, p_auth_user_id: A });
ok(11, 'identifiant de compte envoyé par le navigateur : ignoré (commande invitée)',
  r.status === 200 && (await q1(`select c.auth_user_id u from public.orders o join public.customers c on c.id = o.customer_id where order_number = $1`, [r.json.order.reference])).u === null);

// ---------------------------------------------------------------- 12. Erreurs réseau
gw.state.mode = 'down';
const before = await q1(`select count(*)::int n from public.orders`);
r = await post(body());
gw.state.mode = 'ok';
ok(12, 'service injoignable : erreur réseau côté site, aucune commande créée',
  r.network && (await q1(`select count(*)::int n from public.orders`)).n === before.n, JSON.stringify(r));
const broken = createHandler({ supabaseUrl: 'http://127.0.0.1:9', serviceKey: 'x', publicKey: 'y', allowedOrigins: ['https://site.test'],
  hashSalt: 's', fetch: async () => { throw new TypeError('fetch failed'); }, log: () => {} });
const br = await broken(new Request('https://f.test/', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site.test' }, body: JSON.stringify(body()) }));
const brJson = await br.json();
ok(12, 'base injoignable depuis la fonction : 500 erreur_interne, sans détail technique',
  br.status === 500 && brJson.error === 'erreur_interne' && !/fetch|127\.0\.0\.1|TypeError/.test(JSON.stringify(brJson)), JSON.stringify(brJson));

// ---------------------------------------------------------------- 13. Données sensibles et requêtes malformées
const rpcAnon = await fetch(gw.origin + '/rest/v1/rpc/place_order', { method: 'POST', headers: { ...pub(), 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_idempotency_key: randomUUID(), p_items: [{ sku: SKU, qty: 1 }], p_customer: {}, p_delivery: {}, p_payment_method: 'wave' }) });
const rpcAnon2 = await fetch(gw.origin + '/rest/v1/rpc/create_order_checked', { method: 'POST', headers: { ...pub(tA), 'Content-Type': 'application/json' },
  body: JSON.stringify({ p_idempotency_key: randomUUID(), p_items: [{ sku: SKU, qty: 1 }], p_customer: {}, p_delivery: {}, p_payment_method: 'wave',
    p_remarks: null, p_auth_user_id: A, p_rate_keys: null }) });
ok(13, 'appel direct des fonctions de commande avec la clé publique : refusé', rpcAnon.status === 401 && rpcAnon2.status === 401,
  JSON.stringify([rpcAnon.status, await rpcAnon.text(), rpcAnon2.status, await rpcAnon2.text()]));
const ins = await fetch(gw.origin + '/rest/v1/orders', { method: 'POST', headers: { ...pub(), 'Content-Type': 'application/json' },
  body: JSON.stringify({ order_number: 'AUR-2026-999999', total_xof: 1 }) });
const insA = await fetch(gw.origin + '/rest/v1/orders', { method: 'POST', headers: { ...pub(tA), 'Content-Type': 'application/json' },
  body: JSON.stringify({ order_number: 'AUR-2026-999998', total_xof: 1 }) });
ok(13, 'écriture directe dans « orders » (visiteur ou client) : refusée', ins.status === 401 && insA.status === 401);
const reads = await Promise.all(['customers', 'orders', 'inventory', 'stock_reservations', 'stock_movements', 'order_rate_limits'].map((t) => get('/rest/v1/' + t)));
ok(13, 'visiteur : aucune lecture des clients, commandes, stocks, réservations, compteurs', reads.every((x) => x.status === 401), JSON.stringify(reads.map((x) => x.status)));
const cust = await get('/rest/v1/customers', tA);
ok(13, 'client connecté : sa seule fiche client', cust.status === 200 && cust.json.length === 1 && cust.json[0].auth_user_id === A);
r = await post(null, { raw: '{"idempotency_key": ' });
ok(13, 'JSON malformé : 400 requete_invalide', r.status === 400 && r.json.error === 'requete_invalide', r.text);
r = await post(null, { raw: JSON.stringify(body({ extra: { remarks: 'x'.repeat(20000) } })) });
ok(13, 'requête de plus de 16 Ko : 413', r.status === 413, r.text);
r = await post(body(), { headers: { 'Content-Type': 'text/plain' } });
ok(13, 'type de contenu non JSON : 400', r.status === 400, r.text);
r = await post(body(), { origin: 'https://site-malveillant.test' });
ok(13, 'origine non autorisée : 403', r.status === 403 && !r.headers.get('access-control-allow-origin'), r.text);
const pre = await fetch(gw.origin + '/functions/v1/create-order', { method: 'OPTIONS', headers: { Origin: gw.origin } });
ok(13, 'pré-vérification CORS de l\'origine autorisée : 204 + en-tête', pre.status === 204 && pre.headers.get('access-control-allow-origin') === gw.origin);
const getM = await fetch(gw.origin + '/functions/v1/create-order', { headers: { Origin: gw.origin } });
ok(13, 'méthode GET : 405', getM.status === 405);
r = await post(body({ key: 'pas-un-uuid' }));
ok(13, 'clé d\'idempotence invalide : 400', r.status === 400 && r.json.error === 'idempotence_absente', r.text);
tel = phone();
for (let i = 0; i < 6; i++) await post(body({ phone: tel }));
r = await post(body({ phone: tel }));
ok(13, '7e commande du même téléphone dans l\'heure : 429 trop_de_commandes', r.status === 429 && r.json.error === 'trop_de_commandes', r.text);
const rateRows = (await db.query(`select bucket from public.order_rate_limits`)).rows;
ok(13, 'compteurs de limite : empreintes seulement, ni IP ni numéro en clair',
  rateRows.length > 0 && rateRows.every((x) => /^(ip|tel):[0-9a-f]{64}$/.test(x.bucket)) && !rateRows.some((x) => x.bucket.includes(tel)));

// ---------------------------------------------------------------- 14. Compatibilité WhatsApp p15
r = await post(body({ items: [{ sku: SKU, qty: 2 }, { sku: freeSkus[7], qty: 1 }] }));
o = r.json.order;
ok(14, 'réponse suffisante pour rédiger le message WhatsApp (référence, articles, prix, frais, total)',
  r.status === 200 && o.items.length === 2 && o.items.every((i) => i.name && i.brand && i.ml && i.unit_price_xof > 0 && i.quantity && i.line_total_xof === i.unit_price_xof * i.quantity)
  && o.subtotal_xof === o.items.reduce((s, i) => s + i.line_total_xof, 0) && typeof o.prices_were_demo === 'boolean', r.text);

// ---------------------------------------------------------------- 15. Protection du stock (migration 11)
const HOLD_SKU = freeSkus[8];
await db.exec('update public.order_protection_settings set hold_max_share_per_variant = 50;');   // réglage par défaut
await receive(HOLD_SKU, 30);
const heldUnconfirmed = async () => (await q1(`select coalesce(sum(quantity), 0)::int n from public.stock_reservations
  where status = 'active' and expires_at is not null`)).n;
r = await post(body({ items: [{ sku: HOLD_SKU, qty: 7 }] }));
inv = await q1(`select reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [HOLD_SKU]);
ok(15, '7 unités (plafond 6 par commande) : 200, DEMANDE de disponibilité (a_verifier), rien de réservé',
  r.status === 200 && r.json.order.status === 'a_verifier' && r.json.order.kind === 'demande_disponibilite'
  && r.json.order.stock_confirmation_pending === true && r.json.order.reservation_expires_at === null && inv.reserved === 0, r.text);
r = await post(body({ items: [{ sku: HOLD_SKU, qty: 2 }] }));
ok(15, 'commande ordinaire : réservée, stock_confirmation_pending = false',
  r.status === 200 && r.json.order.stock_confirmation_pending === false && !!r.json.order.reservation_expires_at, r.text);
const bot = [];
for (let i = 0; i < 12; i++) bot.push((await post(body({ items: [{ sku: HOLD_SKU, qty: 5 }] }))).status);
inv = await q1(`select on_hand, reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [HOLD_SKU]);
const held = await heldUnconfirmed();
const cap = (await q1('select hold_max_units_unconfirmed n from public.order_protection_settings')).n;
ok(15, 'robot, 12 numéros et 12 IP différents : aucune requête refusée (commandes ou demandes), au plus 50 % du format tenu, plafond global respecté',
  bot.every((x) => x === 200) && inv.reserved <= 15 && held <= cap, JSON.stringify({ bot, inv, held, cap }));
ok(15, '… il reste au moins la moitié du stock pour les vrais clients', inv.on_hand - inv.reserved >= 15, JSON.stringify(inv));

// Aucune survente : 1 commande réservée et 4 demandes pour 3 unités ; la
// boutique confirme la commande et accepte les demandes une à une.
const CONF_SKU = freeSkus[9];
await receive(CONF_SKU, 3);
const pend = [];
for (let i = 0; i < 5; i++) pend.push((await post(body({ items: [{ sku: CONF_SKU, qty: 1 }] }))).json.order);
const V = 'c0000000-0000-4000-8000-00000000000c';
await db.exec(`insert into public.admin_users (user_id, role) values ('${V}', 'vente') on conflict do nothing;`);
const conf = [];
for (const o of pend) {
  const id = (await q1('select id from public.orders where order_number = $1', [o.reference])).id;
  const call = o.status === 'a_verifier' ? `public.admin_accept_availability_request('${id}')` : `public.admin_set_order_status('${id}', 'confirmee')`;
  conf.push(await db.query(`select tests.login_admin('${V}'); set role authenticated; select ${call}; reset role;`)
    .then(() => 'ok', async (e) => { await db.exec('reset role;'); return /stock_insuffisant/.test(e.message) ? 'stock_insuffisant' : e.message; }));
}
inv = await q1(`select on_hand, reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [CONF_SKU]);
ok(15, '1 commande + 4 demandes pour 3 unités : 3 validations réussies, 2 refusées (stock_insuffisant), réservé = 3, jamais au-delà',
  pend.filter((o) => o.status === 'a_verifier').length === 4
  && conf.filter((x) => x === 'ok').length === 3 && conf.filter((x) => x === 'stock_insuffisant').length === 2 && inv.reserved === 3,
  JSON.stringify({ statuts: pend.map((o) => o.status), conf, inv }));

// ---------------------------------------------------------------- 16. Message au client selon le statut
const MSG_SKU = freeSkus[10];
await receive(MSG_SKU, 4);
const m1 = (await post(body({ items: [{ sku: MSG_SKU, qty: 1 }] }))).json.order;
ok(16, 'commande réservée : « commande », message de réservation', m1.kind === 'commande' && m1.status === 'en_attente'
  && /Commande enregistrée/.test(m1.status_message) && /réservés/.test(m1.status_message), JSON.stringify(m1));
const m2 = (await post(body({ items: [{ sku: SKU, qty: 1 }] }))).json.order;
ok(16, 'commande d\'un format non suivi : message « confirmer la disponibilité et le paiement »', m2.kind === 'commande'
  && /confirmer la disponibilité et le paiement/.test(m2.status_message), m2.status_message);
const m3 = (await post(body({ items: [{ sku: SKU, qty: 1 }], city: 'Autre pays de la CEDEAO', phone: '+22507' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') }))).json.order;
ok(16, 'livraison sur devis : « a_chiffrer », message sur les frais avant tout paiement', m3 && m3.status === 'a_chiffrer'
  && /frais de livraison/.test(m3.status_message) && /avant tout paiement/.test(m3.status_message), JSON.stringify(m3));
const demKey = randomUUID(), demBody = body({ key: demKey, items: [{ sku: MSG_SKU, qty: 3 }] });
const m4 = (await post(demBody)).json.order;
ok(16, 'demande : « demande_disponibilite », « pas encore une commande confirmée », aucun paiement', m4.kind === 'demande_disponibilite'
  && m4.status === 'a_verifier' && /pas encore une commande confirmée/.test(m4.status_message) && /Aucun paiement/.test(m4.status_message)
  && m4.reservation_expires_at === null, JSON.stringify(m4));
const m5 = (await post(demBody)).json.order;
ok(16, 'rejeu de la demande : même référence, même statut et même message', m5.replay === true && m5.reference === m4.reference
  && m5.kind === 'demande_disponibilite' && m5.status_message === m4.status_message, JSON.stringify(m5));
ok(16, 'aucun message ne présente une demande comme confirmée', !/commande enregistrée/i.test(m4.status_message));

// ---------------------------------------------------------------- Invariants
const bad = await q1(`select count(*)::int n from public.inventory i
  where i.reserved <> coalesce((select sum(quantity) from public.stock_reservations r where r.variant_id = i.variant_id and r.status = 'active'), 0)
     or i.on_hand < 0 or i.reserved > i.on_hand`);
ok(9, 'invariants du stock respectés après tous les essais', bad.n === 0);

for (const x of results) console.log(`  ${x.ok ? 'RÉUSSI' : 'ÉCHEC '}  [${String(x.n).padStart(2)}] ${x.label}${x.ok ? '' : '  [' + String(x.detail).slice(0, 300) + ']'}`);
const ko = results.filter((x) => !x.ok).length;
console.log(`\n${results.length - ko} réussi(s), ${ko} échec(s) sur ${results.length} tests create-order.`);
await gw.close();
await db.close();
process.exit(ko ? 1 : 0);
