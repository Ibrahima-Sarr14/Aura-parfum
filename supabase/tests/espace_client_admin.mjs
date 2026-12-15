/* =========================================================================
   espace_client_admin.mjs — Phase 23 : preuves de bout en bout de D11 et D12.

   Le VRAI assets/js/api.js et la VRAIE bibliothèque supabase-js servie par le
   site (assets/vendor/…) parlent à la passerelle locale imitée
   (tests/local/passerelle.mjs) devant une base de test (PGlite ou PostgreSQL
   local) où les 15 migrations sont appliquées. Comptes, codes et commandes
   FICTIFS ; aucun réseau extérieur (127.0.0.1 seulement).

   D11 — « Mon compte » (T.api.remoteOrders) ne montre que les commandes du
         compte connecté, y compris pour un administrateur en session aal2,
         que la RLS autorise pourtant à lire toutes les commandes (pour la
         page d'administration, qui garde cet accès).
   D12 — les fonctions admin_* ne renvoient plus aucune colonne interne
         (réponse JSON telle que la reçoit administration.js).

     PGLITE_DIR=C:/outils/pglite node supabase/tests/espace_client_admin.mjs
   Ne prouve rien sur le vrai Supabase (passerelle imitée).
   ========================================================================= */
import fs from 'node:fs';
import vm from 'node:vm';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { openDb, prepare } from './run_local.mjs';
import { startGateway } from './local/passerelle.mjs';

if (!process.env.PG_URL && !process.env.PGLITE_DIR) { console.error('PG_URL (serveur PostgreSQL local) ou PGLITE_DIR requis.'); process.exit(2); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
let ok = 0, ko = 0;
const t = (nom, cond, detail) => { if (cond) { ok++; console.log('  RÉUSSI  ' + nom); } else { ko++; console.log('  ÉCHEC   ' + nom + (detail ? '  [' + detail + ']' : '')); } };

const ID = { a: 'a0000000-0000-4000-8000-00000000000a', b: 'b0000000-0000-4000-8000-00000000000b', c: 'c0000000-0000-4000-8000-00000000000c' };
const INTERNES = ['source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash'];

const db = await openDb();
const log = console.log; console.log = () => {}; await prepare(db); console.log = log;
await db.exec(`insert into public.admin_users (user_id, role) values ('${ID.c}', 'vente') on conflict do nothing;`);
// Format suivi (30 unités) pour les demandes de disponibilité (plus de 6 unités par commande).
const SKU_D = 'LATTAFA-ASAD-100', SKU_O = (await db.query(`select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where v.is_active and not i.is_tracked and v.sku <> $1 order by v.sku limit 1`, [SKU_D])).rows[0].sku;
await db.exec(`select public._apply_stock_movement((select id from public.product_variants where sku = '${SKU_D}'), 'reception', 30, 0, null, 'Test phase 23', null);`);
let tel = 0;
const commande = async (user, sku, qty) => {
  const p = '77 960 23 ' + String(++tel).padStart(2, '0');
  const r = await db.query(`select public.create_order_checked($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, 'wave', 'Test phase 23 (fictif)', $5::uuid,
      array['tel:' || encode(sha256(convert_to($6::text, 'UTF8')), 'hex')]) r`,
    [randomUUID(), JSON.stringify([{ sku, qty }]), JSON.stringify({ full_name: 'Client Fictif ' + tel, phone: p, email: '' }),
     JSON.stringify({ city: 'Dakar', district: 'Quartier test', address: 'Adresse fictive ' + tel }), user, p]);
  return r.rows[0].r;
};
const ref = {
  a: (await commande(ID.a, SKU_O, 1)).order_number,
  b: (await commande(ID.b, SKU_O, 1)).order_number,
  c: (await commande(ID.c, SKU_O, 1)).order_number,                    // l'administrateur est aussi client
  invite: (await commande(null, SKU_O, 1)).order_number,
};
const demandes = [await commande(null, SKU_D, 7), await commande(null, SKU_D, 7), await commande(ID.b, SKU_D, 8)];
const total = Number((await db.query('select count(*) n from public.orders')).rows[0].n);

const gw = await startGateway({ pool: db.pool, root, port: 0, accounts: {
  'cliente.a@exemple.test': { id: ID.a, password: 'mdp-fictif-a-2323' },
  'client.b@exemple.test': { id: ID.b, password: 'mdp-fictif-b-2323' },
  'vendeur@exemple.test': { id: ID.c, password: 'mdp-fictif-c-2323', totp: 'verified', totpCode: '235711' },
} });

// ---- Chargement du vrai api.js avec la vraie supabase-js (comme la page, sans navigateur) ----
const umd = fs.readFileSync(resolve(root, 'assets/vendor/supabase-js-2.120.0.umd.js'), 'utf8');
vm.runInThisContext(umd + '\n;globalThis.__supabase = supabase;', { filename: 'supabase-js.umd.js' });
const apiSrc = fs.readFileSync(resolve(root, 'assets/js/api.js'), 'utf8');
function memoire() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() };
}
// Une « page » neuve par profil : stockage vide, client supabase-js neuf (capturé pour les contrôles directs).
function page() {
  const ls = memoire(); let sb = null;
  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
  const store = {};
  globalThis.window = globalThis;
  globalThis.supabase = { createClient: (url, key) => (sb = globalThis.__supabase.createClient(url, key, { auth: { storage: ls, autoRefreshToken: false, detectSessionInUrl: false } })) };
  globalThis.AURA = { config: { supabaseUrl: gw.origin, supabaseAnonKey: gw.ANON }, cle: (k) => 'aura-' + k,
    ls: { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } } };
  vm.runInThisContext(apiSrc, { filename: 'api.js' });
  const T = globalThis.AURA;
  return { T, sb: async () => { await T.api.auth.user(); return sb; } };
}
const refs = (l) => l.map((o) => o.reference || o.order_number || o.id).sort();

console.log('— Visiteur (non connecté)');
{
  const { T, sb } = page();
  t('D11 visiteur : « Mon compte » n\'affiche aucune commande du serveur', (await T.api.remoteOrders()).length === 0);
  const r = await (await sb()).from('orders').select('order_number');
  t('visiteur : lecture directe des commandes refusée par la base', !!r.error && (r.data || []).length === 0, r.error && r.error.code);
}

console.log('— Client normal (compte A)');
{
  const { T, sb } = page();
  const s = await T.api.auth.signIn('cliente.a@exemple.test', 'mdp-fictif-a-2323');
  t('connexion de la cliente fictive', !s.error, s.error);
  const l = await T.api.remoteOrders();
  t('D11 client : « Mon compte » = ses seules commandes (1)', JSON.stringify(refs(l)) === JSON.stringify([ref.a]), JSON.stringify(refs(l)));
  const r = await (await sb()).from('orders').select('order_number');
  t('client : la RLS ne lui laisse lire que les siennes', !r.error && r.data.length === 1 && r.data[0].order_number === ref.a, r.error && r.error.message);
}

console.log('— Administrateur (vendeur, aal1 puis aal2)');
{
  const { T, sb } = page();
  const s = await T.api.auth.signIn('vendeur@exemple.test', 'mdp-fictif-c-2323');
  t('connexion de l\'administrateur fictif (aal1)', !s.error, s.error);
  let l = await T.api.remoteOrders();
  t('D11 administrateur aal1 : « Mon compte » = ses seules commandes', JSON.stringify(refs(l)) === JSON.stringify([ref.c]), JSON.stringify(refs(l)));
  const c = await sb();
  const f = await c.auth.mfa.listFactors();
  const totp = f.data && f.data.totp && f.data.totp[0];
  const v = totp ? await c.auth.mfa.challengeAndVerify({ factorId: totp.id, code: '235711' }) : { error: 'aucun facteur' };
  const aal = await c.auth.mfa.getAuthenticatorAssuranceLevel();
  t('second facteur validé : session aal2', !v.error && aal.data && aal.data.currentLevel === 'aal2', (v.error && (v.error.message || v.error)) || JSON.stringify(aal.data));

  const brut = await c.from('orders').select('order_number');
  t('cause de D11 (inchangée, voulue pour l\'administration) : en aal2 la RLS laisse lire TOUTES les commandes (' + total + ')',
    !brut.error && brut.data.length === total, brut.error ? brut.error.message : brut.data.length);
  l = await T.api.remoteOrders();
  t('D11 administrateur aal2 : « Mon compte » = ses seules commandes, aucune d\'un autre client',
    JSON.stringify(refs(l)) === JSON.stringify([ref.c]) && !refs(l).includes(ref.a) && !refs(l).includes(ref.b) && !refs(l).includes(ref.invite), JSON.stringify(refs(l)));

  // L'administration garde ses accès (requêtes d'administration.js).
  const liste = await c.from('orders').select('id, order_number, status, created_at', { count: 'exact' })
    .eq('is_availability_request', true).eq('status', 'a_verifier').order('created_at', { ascending: false }).order('id', { ascending: false }).limit(2);
  t('administration aal2 : liste paginée des demandes de tous les clients, total exact (3)', !liste.error && liste.data.length === 2 && liste.count === 3,
    liste.error ? liste.error.message : liste.data.length + ' / ' + liste.count);
  const detail = await c.from('orders').select('id, order_number, status, delivery_snapshot, remarks, order_items(sku, quantity)').eq('order_number', ref.b).maybeSingle();
  t('administration aal2 : détail d\'une commande d\'un autre client lisible', !detail.error && detail.data && detail.data.order_items.length === 1, detail.error && detail.error.message);

  console.log('— D12 : réponses des fonctions admin_* (JSON reçu par administration.js)');
  const sansInterne = (o) => !!o && typeof o === 'object' && INTERNES.every((k) => !(k in o)) && !('delivery_snapshot' in o) && !('remarks' in o) && !('customer_id' in o);
  const acc = await c.rpc('admin_accept_availability_request', { p_order: demandes[0].order_id });
  t('acceptation : statut en_attente, réponse sans colonne interne ni coordonnée', !acc.error && acc.data.status === 'en_attente'
    && acc.data.order_number === demandes[0].order_number && sansInterne(acc.data), acc.error ? acc.error.message : JSON.stringify(Object.keys(acc.data)));
  const res = (await db.query(`select count(*)::int n, sum(quantity)::int q from public.stock_reservations where order_id = $1 and status = 'active'`, [demandes[0].order_id])).rows[0];
  t('acceptation : réservation active de 7 unités (inchangé)', res.n === 1 && res.q === 7, JSON.stringify(res));
  const acc2 = await c.rpc('admin_accept_availability_request', { p_order: demandes[0].order_id });
  t('deuxième acceptation : refusée (transition_interdite)', !!acc2.error && /transition_interdite/.test(acc2.error.message), acc2.error && acc2.error.message);
  const ann = await c.rpc('admin_set_order_status', { p_order: demandes[1].order_id, p_to: 'annulee', p_note: 'Test phase 23 (fictif)' });
  t('annulation : statut annulee, motif renvoyé, réponse sans colonne interne', !ann.error && ann.data.status === 'annulee'
    && ann.data.cancel_reason === 'Test phase 23 (fictif)' && sansInterne(ann.data), ann.error ? ann.error.message : JSON.stringify(Object.keys(ann.data)));
  const lib = await c.rpc('admin_set_order_status', { p_order: demandes[0].order_id, p_to: 'annulee', p_note: 'Test phase 23 : libération' });
  const apres = (await db.query(`select count(*)::int n from public.stock_reservations where order_id = $1 and status = 'active'`, [demandes[0].order_id])).rows[0].n;
  t('annulation d\'une demande acceptée : réservation libérée', !lib.error && apres === 0, lib.error ? lib.error.message : apres);
  const cles = Object.keys(ann.data || {}).sort().join(',');
  t('réponse admin : exactement les 14 champs prévus', cles === ['cancel_reason', 'cancelled_at', 'confirmed_at', 'created_at', 'delivery_fee_xof', 'id',
    'is_availability_request', 'order_number', 'payment_status', 'status', 'stock_state', 'subtotal_xof', 'total_xof', 'updated_at'].join(','), cles);
  const internes = (await db.query(`select source_keys is not null s, idempotency_key is not null i, request_hash is not null h, stock_hold_skipped is not null k
    from public.orders where id = $1`, [demandes[1].order_id])).rows[0];
  t('données internes conservées en base (non supprimées)', internes.s && internes.i && internes.h && internes.k, JSON.stringify(internes));
  const interne = await c.rpc('_admin_set_order_status', { p_order: demandes[2].order_id, p_to: 'annulee', p_note: 'x' });
  t('fonction interne _admin_set_order_status : refusée au site', !!interne.error, interne.error ? interne.error.code : 'acceptée');
  await T.api.auth.signOut();
}

console.log('— Administrateur sans second facteur (aal1)');
{
  const { T, sb } = page();
  await T.api.auth.signIn('vendeur@exemple.test', 'mdp-fictif-c-2323');
  const c = await sb();
  const r = await c.rpc('admin_set_order_status', { p_order: demandes[2].order_id, p_to: 'annulee', p_note: 'Test aal1' });
  t('aal1 : admin_set_order_status refusée (acces_refuse)', !!r.error && /acces_refuse/.test(r.error.message), r.error && r.error.message);
  const etat = (await db.query('select status from public.orders where id = $1', [demandes[2].order_id])).rows[0].status;
  t('aal1 : la demande reste à vérifier', etat === 'a_verifier', etat);
}

await gw.close(); await db.close();
console.log(`\n${ok} réussi(s), ${ko} échec(s) sur ${ok + ko} tests espace client / administration (${db.engine || 'base locale'}, passerelle imitée).`);
process.exit(ko ? 1 : 0);
