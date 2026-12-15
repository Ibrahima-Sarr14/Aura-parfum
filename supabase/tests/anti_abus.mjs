/* =========================================================================
   anti_abus.mjs — Protection anti-abus des demandes de disponibilité
   (migration 12), de bout en bout : requêtes HTTP → handler.ts (le code
   déployé) → passerelle locale → base de test (PGlite ou PostgreSQL).
     PGLITE_DIR=… node supabase/tests/anti_abus.mjs
     PG_DIR=… PG_URL=postgresql://… node supabase/tests/anti_abus.mjs
   Données fictives (numéros, IP de documentation 192.0.2.x / 198.51.100.x /
   203.0.113.x), aucune clé réelle, aucun service distant.
   Ce que ce fichier NE prouve PAS : quel en-tête IP la vraie plateforme
   Supabase pose et écrase (à vérifier sur un projet de test, phase 6 test 15).
   ========================================================================= */
import { randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, prepare } from './run_local.mjs';
import { startGateway } from './local/passerelle.mjs';

if (!process.env.PG_URL && !process.env.PGLITE_DIR) { console.error('PG_URL (serveur PostgreSQL local) ou PGLITE_DIR requis.'); process.exit(2); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = await openDb();
console.log('Moteur : ' + db.engine);
await prepare(db);
// gwT : IP de confiance = cf-connecting-ip (réglage serveur) ; gwU : aucun en-tête IP de confiance (défaut).
const gwT = await startGateway({ pool: db.pool, root, keys: 'new', trustedIpHeader: 'cf-connecting-ip' });
const gwU = await startGateway({ pool: db.pool, root, keys: 'new' });

const G = 'd0000000-0000-4000-8000-00000000000d';
await db.exec(`insert into public.admin_users (user_id, role) values ('${G}', 'gestion') on conflict do nothing;`);
const results = [];
const ok = (n, label, cond, detail) => results.push({ n, label, ok: !!cond, detail });
const q1 = async (sql, p) => (await db.query(sql, p)).rows[0];
const n1 = async (sql, p) => Number(Object.values(await q1(sql, p))[0]);

// Deux formats suivis, bien approvisionnés (une demande exige un stock physique suffisant).
const skus = (await db.query(`select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where v.is_active and not i.is_tracked order by v.sku limit 3`)).rows.map((r) => r.sku);
const [S1, S2, S3] = skus;
for (const s of skus) {
  await db.query(`select tests.login_admin('${G}'); set role authenticated;
    select public.admin_record_stock_movement((select id from public.product_variants where sku = '${s}'), 'reception', 400, 'Test anti-abus', null);
    reset role;`);
}
let telN = 0;
const tel = () => '77 5' + String(++telN).padStart(2, '0') + ' ' + String(10 + (telN % 89)).padStart(2, '0') + ' 00';
function body(o = {}) {
  return {
    idempotency_key: o.key || randomUUID(),
    items: o.items || [{ sku: S1, qty: 1 }],
    customer: { full_name: 'Client Fictif', phone: o.phone || tel(), email: '' },
    delivery: { city: 'Dakar', district: 'Quartier test', address: 'Adresse fictive 20' },
    payment_method: 'wave',
    remarks: 'TEST — anti-abus, fictif',
  };
}
const big = (sku = S1, qty = 7) => [{ sku, qty }];                 // 7 > 6 unités : devient une demande
async function post(gw, b, headers = {}) {
  try {
    const r = await fetch(gw.origin + '/functions/v1/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: gw.ANON, Origin: gw.origin, ...headers },
      body: JSON.stringify(b),
    });
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch { /* non JSON */ }
    return { status: r.status, json, text };
  } catch (e) { return { status: 0, err: e.message }; }
}
const kind = (r) => (r.json && r.json.ok ? r.json.order.kind + ':' + r.json.order.status : (r.json && r.json.error) || r.status);
const ref = (r) => r.json && r.json.ok && r.json.order.reference;
const orderOf = (reference) => q1(`select * from public.orders where order_number = $1`, [reference]);
const countOrders = () => n1(`select count(*) from public.orders`);
const pendingTotal = () => n1(`select count(*) from public.orders where status = 'a_verifier' and created_at > now() - interval '24 hours'`);
const noDigits = (m) => typeof m === 'string' && m.length > 20 && !/\d/.test(m);
const setProt = (sql) => db.exec(`update public.order_protection_settings set ${sql};`);

// ------------------------------------------------------------ 1. Client normal
let r = await post(gwU, body({ items: [{ sku: S1, qty: 2 }] }));
let o = r.json && r.json.ok ? await orderOf(ref(r)) : null;
ok(1, 'client normal (2 unités) : commande « en attente », stock réservé, aucune trace anti-abus dans la réponse',
  kind(r) === 'commande:en_attente' && o.stock_hold_skipped === null && r.json.order.reservation_expires_at
  && !/source|tel:|ip:|hits|limit|plafond|seuil/i.test(r.text), kind(r));

// ------------------------------------------------------------ 2. Plusieurs demandes rapprochées (clients différents)
const rapides = await Promise.all([1, 2, 3, 4].map(() => post(gwU, body({ items: big() }))));
ok(2, '4 demandes rapprochées de 4 clients différents : toutes enregistrées comme demandes',
  rapides.every((x) => kind(x) === 'demande_disponibilite:a_verifier'), rapides.map(kind).join(','));

// ------------------------------------------------------------ 3, 12, 13. Même numéro plusieurs fois, limite atteinte puis dépassée
const P = tel();
const d1 = await post(gwU, body({ phone: P, items: big(S1, 7) }));
const d2 = await post(gwU, body({ phone: P, items: big(S1, 8) }));
ok(3, 'même numéro : 2 demandes différentes acceptées (un client peut préciser sa demande)',
  kind(d1) === 'demande_disponibilite:a_verifier' && kind(d2) === 'demande_disponibilite:a_verifier', kind(d1) + ',' + kind(d2));
const d3 = await post(gwU, body({ phone: P, items: big(S2, 7) }));
ok(12, 'limite atteinte : la 3e demande du même numéro sur 24 h est encore acceptée', kind(d3) === 'demande_disponibilite:a_verifier', kind(d3));
let before = await countOrders();
const hitsBefore = await n1(`select coalesce(sum(hits), 0) from public.order_rate_limits`);
const d4 = await post(gwU, body({ phone: P, items: big(S2, 8) }));
ok(13, 'limite dépassée : 4e demande refusée (429 trop_de_demandes), rien créé, compteur horaire inchangé',
  d4.status === 429 && d4.json.error === 'trop_de_demandes' && (await countOrders()) === before
  && (await n1(`select coalesce(sum(hits), 0) from public.order_rate_limits`)) === hitsBefore, d4.text);
ok(13, '… message clair, renvoi vers WhatsApp, aucun seuil ni chiffre révélé',
  noDigits(d4.json.message) && /WhatsApp/.test(d4.json.message), d4.json && d4.json.message);
const n4 = await post(gwU, body({ phone: P, items: [{ sku: S3, qty: 1 }] }));
ok(13, '… le même numéro peut toujours passer une commande ordinaire (avec réservation)', kind(n4) === 'commande:en_attente', kind(n4));

// ------------------------------------------------------------ 4. Numéros différents
const autre = await post(gwU, body({ items: big(S2, 8) }));
ok(4, 'un autre numéro, même panier que le numéro bloqué : accepté (le blocage ne vise que ce numéro)',
  kind(autre) === 'demande_disponibilite:a_verifier', kind(autre));

// ------------------------------------------------------------ 9. Demandes identiques
const Q = tel();
const i1 = await post(gwU, body({ phone: Q, items: [{ sku: S1, qty: 4 }, { sku: S2, qty: 4 }] }));
before = await countOrders();
const i2 = await post(gwU, body({ phone: Q, items: [{ sku: S2, qty: 4 }, { sku: S1, qty: 4 }] }));   // même panier, ordre différent
ok(9, 'demande identique (même numéro, mêmes formats et quantités, nouvel envoi) : 409 demande_en_double, rien créé',
  kind(i1) === 'demande_disponibilite:a_verifier' && i2.status === 409 && i2.json.error === 'demande_en_double' && (await countOrders()) === before, i2.text);
ok(9, '… la référence existante n\'est pas révélée', !i2.text.includes(ref(i1)) && !/AUR-\d/.test(i2.text), i2.text);
const keyR = randomUUID(), PR = tel();
const rp1 = await post(gwU, body({ key: keyR, phone: PR, items: big(S3, 7) }));
const rp2 = await post(gwU, body({ key: keyR, phone: PR, items: big(S3, 7) }));
ok(9, '… nouvel essai réseau du même envoi (même clé d\'idempotence) : même demande renvoyée (replay), jamais refusée comme doublon',
  ref(rp1) && ref(rp2) === ref(rp1) && rp2.json.order.replay === true, kind(rp2));

// ------------------------------------------------------------ 10. Demandes similaires mais légitimes
const s1 = await post(gwU, body({ items: [{ sku: S1, qty: 4 }, { sku: S2, qty: 4 }] }));          // même panier que Q, autre client
const s2 = await post(gwU, body({ phone: Q, items: [{ sku: S1, qty: 4 }, { sku: S2, qty: 5 }] })); // Q, quantité différente
ok(10, 'même parfum et même panier depuis un autre numéro : accepté', kind(s1) === 'demande_disponibilite:a_verifier', kind(s1));
ok(10, 'même numéro, quantité différente : acceptée (ce n\'est pas un doublon)', kind(s2) === 'demande_disponibilite:a_verifier', kind(s2));
// demande précédente traitée (annulée) : la même demande peut être renvoyée
await db.query(`select tests.login_admin('${G}'); set role authenticated;
  select public.admin_set_order_status((select id from public.orders where order_number = '${ref(i1)}'), 'annulee', 'Test anti-abus');
  reset role;`);
const s3 = await post(gwU, body({ phone: Q, items: [{ sku: S1, qty: 4 }, { sku: S2, qty: 4 }] }));
ok(10, 'demande identique après traitement (annulée) de la première : de nouveau acceptée', kind(s3) === 'demande_disponibilite:a_verifier', kind(s3));

// ------------------------------------------------------------ 5. Plusieurs clients derrière une même IP vérifiée
const IP_PARTAGEE = '198.51.100.20';
const partage = [];
for (let k = 0; k < 4; k++) partage.push(await post(gwT, body({ items: k % 2 ? big(S1, 7) : [{ sku: S2, qty: 1 }] }), { 'cf-connecting-ip': IP_PARTAGEE }));
const srcIp = await q1(`select source_keys from public.orders where order_number = $1`, [ref(partage[0])]);
ok(5, '4 clients différents derrière la même IP vérifiée (2 commandes, 2 demandes) : tous acceptés',
  partage.every((x) => x.json && x.json.ok) && srcIp.source_keys.length === 2, partage.map(kind).join(','));

// ------------------------------------------------------------ 6. IP absente
const sansIp = await post(gwT, body({ items: big(S1, 7) }));
const k6 = await q1(`select source_keys from public.orders where order_number = $1`, [ref(sansIp)]);
ok(6, 'IP absente (en-tête de confiance manquant) : demande acceptée, comptée par téléphone seulement',
  kind(sansIp) === 'demande_disponibilite:a_verifier' && k6.source_keys.length === 1 && k6.source_keys[0].startsWith('tel:'), JSON.stringify(k6));

// ------------------------------------------------------------ 7. En-tête IP falsifié (le quota par IP vérifiée ne se contourne pas)
await setProt('requests_per_day_source = 3');
const IPB = '203.0.113.50';
const faux = [];
for (let k = 0; k < 4; k++) {
  faux.push(await post(gwT, body({ items: big(S2, 7) }), {
    'cf-connecting-ip': IPB, 'X-Forwarded-For': '192.0.2.' + (k + 1), 'X-Real-IP': '192.0.2.' + (k + 100), 'True-Client-IP': '192.0.2.' + (k + 200) }));
}
ok(7, 'robot changeant de numéro ET de X-Forwarded-For / X-Real-IP / True-Client-IP : bloqué à la 4e demande par l\'IP vérifiée',
  faux.slice(0, 3).every((x) => kind(x) === 'demande_disponibilite:a_verifier') && faux[3].status === 429 && faux[3].json.error === 'trop_de_demandes',
  faux.map(kind).join(','));
const fauxOrdinaire = await post(gwT, body({ items: [{ sku: S3, qty: 1 }] }), { 'cf-connecting-ip': IPB });
ok(7, '… les commandes ordinaires depuis cette IP restent acceptées', kind(fauxOrdinaire) === 'commande:en_attente', kind(fauxOrdinaire));

// ------------------------------------------------------------ 8. En-tête IP non fiable
const nf1 = await post(gwU, body({ items: big(S3, 7) }), { 'cf-connecting-ip': IPB });
const knf1 = await q1(`select source_keys from public.orders where order_number = $1`, [ref(nf1)]);
ok(8, 'sans réglage d\'IP de confiance, un cf-connecting-ip envoyé par le client est ignoré (aucune clé IP)',
  kind(nf1) === 'demande_disponibilite:a_verifier' && knf1.source_keys.every((k) => k.startsWith('tel:')), JSON.stringify(knf1));
const nf2 = await post(gwT, body({ items: big(S3, 7) }), { 'cf-connecting-ip': '203.0.113.50, 192.0.2.9' });
const knf2 = await q1(`select source_keys from public.orders where order_number = $1`, [ref(nf2)]);
ok(8, 'valeur d\'en-tête qui n\'est pas une seule IP (liste) : ignorée, la demande n\'hérite pas du blocage de l\'IP',
  kind(nf2) === 'demande_disponibilite:a_verifier' && knf2.source_keys.length === 1, JSON.stringify(knf2));
await setProt('requests_per_day_source = 15');

// ------------------------------------------------------------ 14. Expiration des fenêtres
await db.query(`update public.orders set created_at = now() - interval '25 hours'
  where source_keys @> array[(select source_keys[1] from public.orders where order_number = $1)]`, [ref(d1)]);
const apres = await post(gwU, body({ phone: P, items: big(S2, 8) }));
ok(14, 'fenêtre de 24 h écoulée pour le numéro bloqué : nouvelle demande acceptée', kind(apres) === 'demande_disponibilite:a_verifier', kind(apres));
// limite horaire glissante (6 par téléphone) : plus de doublement au changement d'heure
const H = tel();
const hk = (await q1(`select source_keys[1] k from public.orders where order_number = $1`, [ref(await post(gwU, body({ phone: H })))])).k;
await db.query(`delete from public.order_rate_limits where bucket = $1`, [hk]);
await db.query(`insert into public.order_rate_limits values ($1, date_trunc('minute', now()) - interval '50 minutes', 6)`, [hk]);
const h1 = await post(gwU, body({ phone: H }));
ok(14, 'fenêtre glissante : 6 commandes il y a 50 minutes (heure précédente) → la suivante est refusée (429)',
  h1.status === 429 && h1.json.error === 'trop_de_commandes', kind(h1));
await db.query(`update public.order_rate_limits set window_start = date_trunc('minute', now()) - interval '61 minutes' where bucket = $1`, [hk]);
const h2 = await post(gwU, body({ phone: H }));
ok(14, '… les mêmes 6 commandes il y a 61 minutes ne comptent plus : acceptée', kind(h2) === 'commande:en_attente', kind(h2));

// ------------------------------------------------------------ 15. Concurrence
const C = tel();
const conc = await Promise.all([7, 8, 9, 10, 7, 8].map((q, k) => post(gwU, body({ phone: C, items: big(k < 4 ? S1 : S3, q) }))));
const accC = conc.filter((x) => x.json && x.json.ok).length;
ok(15, '6 demandes simultanées du même numéro : 3 acceptées au plus, les autres refusées proprement',
  accC === 3 && conc.every((x) => (x.json && x.json.ok) || (x.status === 429 || x.status === 409)), conc.map(kind).join(','));
const D = tel();
const same = await Promise.all([1, 2, 3, 4, 5].map(() => post(gwU, body({ phone: D, items: big(S2, 9) }))));
ok(15, '5 demandes identiques simultanées (clés différentes) : une seule enregistrée',
  same.filter((x) => x.json && x.json.ok).length === 1 && same.filter((x) => x.json && x.json.error === 'demande_en_double').length === 4,
  same.map(kind).join(','));

// ------------------------------------------------------------ 11. Automatisation simulée (numéros tournants, sans IP de confiance)
const libre = (await pendingTotal());
const maxi = 50;
const bot = [];
for (let k = 0; k < maxi - libre + 5; k++) bot.push(await post(gwU, body({ items: big(k % 2 ? S1 : S2, 7 + (k % 3)) })));
const botOk = bot.filter((x) => x.json && x.json.ok).length;
const botSat = bot.filter((x) => x.json && x.json.error === 'demandes_saturees');
ok(11, `robot sans IP vérifiée, numéro différent à chaque envoi : liste bornée (${maxi} demandes sur 24 h), le surplus est refusé`,
  botOk === maxi - libre && botSat.length === 5 && (await pendingTotal()) === maxi, `${botOk} acceptées, ${botSat.length} refusées`);
ok(11, '… message de saturation : renvoi vers WhatsApp, aucun seuil révélé',
  botSat.length && noDigits(botSat[0].json.message) && /WhatsApp/.test(botSat[0].json.message), botSat[0] && botSat[0].json.message);
const pendantAttaque = await post(gwU, body({ items: [{ sku: S3, qty: 2 }] }));
ok(11, '… pendant ce temps, un client ordinaire commande normalement (réservation)', kind(pendantAttaque) === 'commande:en_attente', kind(pendantAttaque));
await db.query(`update public.orders set created_at = now() - interval '25 hours' where status = 'a_verifier'`);
const retour = await post(gwU, body({ items: big(S1, 7) }));
ok(11, '… 24 h plus tard, les demandes sont de nouveau acceptées sans intervention', kind(retour) === 'demande_disponibilite:a_verifier', kind(retour));

// ------------------------------------------------------------ 16, 17. Ni stock réservé ni paiement pour une demande
const inv = await q1(`select count(*)::int n from public.stock_reservations s join public.orders o on o.id = s.order_id where o.stock_hold_skipped is not null and o.status = 'a_verifier'`);
ok(16, 'aucune réservation de stock pour une demande à vérifier', inv.n === 0, JSON.stringify(inv));
const pay = await q1(`select count(*) filter (where payment_status <> 'non_payee')::int n, count(*)::int t from public.orders where status = 'a_verifier'`);
ok(17, 'aucun paiement : toutes les demandes sont « non payée » (contrainte orders_request_unpaid_ck active)',
  pay.n === 0 && pay.t > 50 && !!(await q1(`select 1 x from pg_constraint where conname = 'orders_request_unpaid_ck'`)), JSON.stringify(pay));
ok(17, '… la réponse au site présente une demande, pas une commande à payer',
  retour.json.order.kind === 'demande_disponibilite' && retour.json.order.stock_confirmation_pending === true
  && !/pay(er|ment)\s*(maintenant|now)|https?:\/\/(pay|checkout)/i.test(retour.text) && /Aucun paiement/.test(retour.json.order.status_message), retour.json.order.status_message);
const acc = await db.query(`select tests.login_admin('${G}'); set role authenticated;
  select (public.admin_accept_availability_request((select id from public.orders where order_number = '${ref(retour)}'), null)).status s;
  reset role;`).then(() => orderOf(ref(retour)));
ok(16, 'acceptation par un administrateur (aal2) : réservation atomique à ce moment seulement',
  acc.status === 'en_attente' && (await n1(`select count(*) from public.stock_reservations where order_id = $1 and status = 'active'`, [acc.id])) === 1, acc.status);

// ------------------------------------------------------------ 18. Non-régression des commandes ordinaires
const N = tel();
const norm = [];
for (let k = 0; k < 3; k++) norm.push(await post(gwT, body({ phone: N, items: [{ sku: S3, qty: 1 }] }), { 'cf-connecting-ip': '192.0.2.77' }));
ok(18, 'commandes ordinaires : acceptées et réservées, même pendant les blocages de demandes',
  norm.every((x) => kind(x) === 'commande:en_attente' && x.json.order.reservation_expires_at), norm.map(kind).join(','));
ok(18, 'plafond par commande inchangé : 6 unités = commande, 7 = demande',
  kind(await post(gwU, body({ items: [{ sku: S3, qty: 6 }] }))) === 'commande:en_attente'
  && kind(await post(gwU, body({ items: [{ sku: S3, qty: 7 }] }))) === 'demande_disponibilite:a_verifier');
const prot = await q1(`select hold_max_units_per_order, hold_max_units_per_phone, hold_max_units_per_source, hold_max_units_unconfirmed,
  orders_per_hour_phone, orders_per_hour_source, requests_per_day_phone, requests_per_day_source, requests_pending_max from public.order_protection_settings`);
ok(18, 'règles existantes conservées (6 / commande, 6 / téléphone, 12 / IP, 40 au total, 6 et 30 par heure) + nouveaux réglages (3, 15, 50)',
  JSON.stringify(Object.values(prot)) === JSON.stringify([6, 6, 12, 40, 6, 30, 3, 15, 50]), JSON.stringify(prot));

// ------------------------------------------------------------ Protection des données
const vieux = await post(gwU, body({ items: [{ sku: S1, qty: 1 }] }));
const vieuxR = await post(gwU, body({ items: [{ sku: S2, qty: 1 }] }));
await db.query(`update public.orders set created_at = now() - interval '8 days' where order_number = any($1)`, [[ref(vieux), ref(vieuxR)]]);
const vieuxEtat = async (x) => (await orderOf(ref(x))).source_keys;
await db.query(`select tests.login_admin('${G}'); set role authenticated;
  select public.admin_set_order_status((select id from public.orders where order_number = '${ref(vieux)}'), 'annulee', 'Test conservation');
  reset role;`);
await post(gwU, body({ items: [{ sku: S3, qty: 1 }] }));                     // tout appel déclenche la purge par lots
ok('D', 'empreintes de source effacées 7 jours après la commande (commande sans réservation en cours)', (await vieuxEtat(vieux)) === null);
ok('D', '… conservées tant qu\'une réservation non confirmée est active (stock tenu par source)', Array.isArray(await vieuxEtat(vieuxR)));
const cles = (await db.query(`select unnest(source_keys) k from public.orders where source_keys is not null`)).rows.map((x) => x.k);
const clairs = [P, Q, C, D, H, N].map((t) => t.replace(/\D/g, '')).concat([IP_PARTAGEE, IPB]);
ok('D', 'empreintes seulement (ip:/tel: + sha256 salé) : aucun numéro ni aucune IP en clair',
  cles.length > 50 && cles.every((k) => /^(ip|tel):[0-9a-f]{64}$/.test(k)) && !cles.some((k) => clairs.some((c) => k.includes(c))), cles.length + ' clés');
ok('D', 'réglages anti-abus invisibles pour le site (anon) et pour un client',
  !(await q1(`select has_table_privilege('anon', 'public.order_protection_settings', 'SELECT') a`)).a
  && !(await q1(`select has_function_privilege('anon', 'public._request_guard(text[])', 'EXECUTE') a`)).a
  && !(await q1(`select has_function_privilege('authenticated', 'public._request_guard(text[])', 'EXECUTE') a`)).a);

await gwT.close(); await gwU.close(); await db.close();
let fails = 0;
for (const x of results) {
  if (!x.ok) fails++;
  console.log(`${x.ok ? '  RÉUSSI' : '  ÉCHEC '}  [${x.n}] ${x.label}${x.ok ? '' : '  → ' + String(x.detail).slice(0, 300)}`);
}
console.log(`\n${results.length - fails} réussi(s), ${fails} échec(s) sur ${results.length} tests anti-abus (${db.engine}).`);
process.exit(fails ? 1 : 0);
