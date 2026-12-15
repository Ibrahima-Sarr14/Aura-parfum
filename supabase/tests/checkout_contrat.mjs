/* =========================================================================
   checkout_contrat.mjs — Contrat entre la réponse de create-order et la page
   de commande (assets/js/pages/checkout.js, CONTRAT.analyser).

   1. Réponses fabriquées : chaque cas valide est accepté pour ce qu'il est,
      chaque réponse inconnue, incomplète ou contradictoire est « invalide »
      (jamais une demande, jamais une commande, jamais « déjà traitée »).
   2. Réponses RÉELLES : commandes créées dans une base de test (PGlite ou
      PostgreSQL local) par create_order_checked, mises en forme par
      publicOrder() de handler.ts (le code déployé), pour TOUS les statuts que
      le serveur peut renvoyer, y compris au rejeu ; la page doit les classer
      correctement.
     PGLITE_DIR=C:/outils/pglite node supabase/tests/checkout_contrat.mjs
     PG_DIR=C:/outils/pg PG_URL=postgresql://postgres@127.0.0.1:55432/postgres node supabase/tests/checkout_contrat.mjs
   Node 23.6 ou plus. Données fictives, aucun réseau, aucun fichier écrit.
   ========================================================================= */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { publicOrder } from '../functions/create-order/handler.ts';

if (!process.env.PG_URL && !process.env.PGLITE_DIR) { console.error('PG_URL (serveur PostgreSQL local) ou PGLITE_DIR requis.'); process.exit(2); }
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---- La vraie page, sans navigateur : seul le contrat est exécuté (pas de page #checkout) ----
const AURA = { config: {}, cart: null };
vm.runInNewContext(readFileSync(resolve(root, 'assets/js/pages/checkout.js'), 'utf8'), {
  window: { AURA }, document: { getElementById: () => null }, console,
});
const analyser = AURA.contratCommande && AURA.contratCommande.analyser;
if (typeof analyser !== 'function') { console.error('CONTRAT.analyser introuvable dans checkout.js'); process.exit(2); }

let pass = 0, fail = 0;
function ok(label, cond, detail) {
  if (cond) pass++; else fail++;
  console.log(`  ${cond ? 'RÉUSSI' : 'ÉCHEC '}  ${label}${!cond && detail ? '  [' + detail + ']' : ''}`);
}
const type = (o) => analyser(o).type;
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------------------------------------------------------------- 1. Réponses fabriquées
console.log('— Réponses fabriquées (publicOrder de handler.ts)');
const items = [{ sku: 'MFK-GRAND-SOIR-70', name: 'Grand Soir', brand: 'Maison Francis Kurkdjian', ml: 70, unit_price_xof: 154000, quantity: 2, line_total_xof: 308000 }];
const resume = (status, fee, extra = {}) => ({
  order_number: 'AUR-2026-000123', status, subtotal_xof: 308000, delivery_fee_xof: fee,
  total_xof: 308000 + (fee || 0), prices_were_demo: true, items, replay: false, ...extra,
});
const demande = publicOrder(resume('a_verifier', 3000, { stock_hold_deferred: true }));
const enAttente = publicOrder(resume('en_attente', 3000, { reservation_expires_at: '2026-12-16T22:11:00.000Z' }));
const enAttenteSansStock = publicOrder(resume('en_attente', 3000));
const aChiffrer = publicOrder(resume('a_chiffrer', null, { reservation_expires_at: '2026-12-16T22:11:00.000Z' }));
const demandeDevis = publicOrder(resume('a_verifier', null));

ok('1. demande a_verifier valide → demande', type(demande) === 'demande', JSON.stringify(analyser(demande)));
ok('1b. demande sur devis (frais inconnus) → demande', type(demandeDevis) === 'demande');
ok('2. commande en_attente valide (avec échéance) → commande', type(enAttente) === 'commande');
ok('2b. commande en_attente sans échéance (formats non suivis) → commande', type(enAttenteSansStock) === 'commande');
ok('3. commande a_chiffrer valide → commande', type(aChiffrer) === 'commande');

const mut = (base, f) => { const o = clone(base); f(o); return o; };
ok('4. statut inconnu (statut_bidon) → invalide', type(mut(enAttente, (o) => { o.status = 'statut_bidon'; })) === 'invalide');
ok('4b. statut inconnu avec kind « demande_disponibilite » et attente vraie → invalide, jamais une demande',
  type(mut(demande, (o) => { o.status = 'statut_bidon'; })) === 'invalide');
ok('4c. statut en majuscules (« EN_ATTENTE ») → invalide (comparaison exacte)', type(mut(enAttente, (o) => { o.status = 'EN_ATTENTE'; })) === 'invalide');
ok('5. kind contradictoire : en_attente + « demande_disponibilite » → invalide', type(mut(enAttente, (o) => { o.kind = 'demande_disponibilite'; })) === 'invalide');
ok('5b. kind contradictoire : a_verifier + « commande » → invalide', type(mut(demande, (o) => { o.kind = 'commande'; })) === 'invalide');
ok('5c. kind inconnu → invalide', type(mut(enAttente, (o) => { o.kind = 'autre'; })) === 'invalide');
ok('5d. kind absent → invalide', type(mut(enAttente, (o) => { delete o.kind; })) === 'invalide');
ok('6. en_attente + stock_confirmation_pending vrai → invalide', type(mut(enAttente, (o) => { o.stock_confirmation_pending = true; })) === 'invalide');
ok('6b. a_verifier + stock_confirmation_pending faux → invalide', type(mut(demande, (o) => { o.stock_confirmation_pending = false; })) === 'invalide');
ok('6c. stock_confirmation_pending non booléen (« true ») → invalide', type(mut(demande, (o) => { o.stock_confirmation_pending = 'true'; })) === 'invalide');
ok('7. demande avec réservation annoncée → invalide', type(mut(demande, (o) => { o.reservation_expires_at = '2026-12-16T22:11:00.000Z'; })) === 'invalide');
ok('7b. échéance illisible → invalide', type(mut(enAttente, (o) => { o.reservation_expires_at = 'demain'; })) === 'invalide');
ok('8. référence absente → invalide', type(mut(enAttente, (o) => { delete o.reference; })) === 'invalide');
ok('8b. référence hors format → invalide', type(mut(enAttente, (o) => { o.reference = 'X-1'; })) === 'invalide');
ok('9. total incohérent → invalide', type(mut(enAttente, (o) => { o.total_xof += 1; })) === 'invalide');
ok('9b. sous-total ≠ somme des lignes → invalide', type(mut(enAttente, (o) => { o.subtotal_xof = 1; o.total_xof = 3001; })) === 'invalide');
ok('9c. ligne : total ≠ prix × quantité → invalide', type(mut(enAttente, (o) => { o.items[0].line_total_xof = 1; })) === 'invalide');
ok('9d. montant négatif ou texte → invalide', type(mut(enAttente, (o) => { o.subtotal_xof = '308000'; })) === 'invalide');
ok('9e. en_attente sans frais connus → invalide (contrainte de la base)', type(mut(enAttente, (o) => { o.delivery_fee_xof = null; o.total_xof = 308000; })) === 'invalide');
ok('9f. a_chiffrer avec frais connus → invalide (contrainte de la base)', type(mut(aChiffrer, (o) => { o.delivery_fee_xof = 3000; o.total_xof = 311000; })) === 'invalide');
ok('10. lignes manquantes → invalide', type(mut(enAttente, (o) => { delete o.items; })) === 'invalide');
ok('10b. lignes vides → invalide', type(mut(enAttente, (o) => { o.items = []; })) === 'invalide');
ok('10c. quantité hors limites → invalide', type(mut(enAttente, (o) => { o.items[0].quantity = 0; })) === 'invalide');
ok('10d. message de statut absent → invalide', type(mut(enAttente, (o) => { delete o.status_message; })) === 'invalide');
ok('10e. structure inattendue (tableau, null, texte) → invalide', ['[]', 'null', '"ok"'].every((j) => type(JSON.parse(j)) === 'invalide'));
const traitee = (status, fee = 3000) => publicOrder(resume(status, fee, { replay: true }));
for (const st of ['confirmee', 'en_preparation', 'expediee', 'prete_retrait', 'livree']) {
  ok(`11. rejeu d'une commande ${st} → déjà traitée`, type(traitee(st)) === 'traitee');
}
ok('11b. statut traité SANS rejeu (impossible à la création) → invalide', type(publicOrder(resume('confirmee', 3000))) === 'invalide');
ok('11c. statut traité avec échéance annoncée → invalide', type(mut(traitee('confirmee'), (o) => { o.reservation_expires_at = '2026-12-16T22:11:00.000Z'; })) === 'invalide');
ok('12. rejeu d\'une commande annulée → déjà traitée (annulée)', type(traitee('annulee')) === 'traitee' && type(traitee('annulee', null)) === 'traitee');
ok('12b. confirmee sans frais connus → invalide', type(traitee('confirmee', null)) === 'invalide');
ok('13. rejeu d\'une demande valide → demande', type(publicOrder(resume('a_verifier', 3000, { replay: true }))) === 'demande');
ok('14. rejeu d\'une réponse au statut inconnu → invalide', type(mut(traitee('confirmee'), (o) => { o.status = 'en_litige'; })) === 'invalide');

// ---------------------------------------------------------------- 2. Réponses réelles de la base
console.log('\n— Réponses réelles (base de test → create_order_checked → publicOrder)');
const { openDb, prepare } = await import('./run_local.mjs');
const db = await openDb();
console.log('  Moteur : ' + db.engine);
await prepare(db);
const ADMIN = 'd0000000-0000-4000-8000-00000000000d';
await db.exec(`insert into public.admin_users (user_id, role) values ('${ADMIN}', 'gestion') on conflict do nothing;`);
const asAdmin = async (sql, params) => {
  await db.query(`select tests.login_admin('${ADMIN}')`); await db.query('set role authenticated');
  try { return await db.query(sql, params); } finally { await db.query('reset role'); }
};
const freeSkus = (await db.query(`select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where v.is_active and not i.is_tracked order by v.sku`)).rows.map((r) => r.sku);
const TRACK = freeSkus[0], FREE = freeSkus[freeSkus.length - 1];
await asAdmin(`select public.admin_record_stock_movement((select id from public.product_variants where sku = $1), 'reception', 20, 'Test contrat', null)`, [TRACK]);
let n = 0;
async function commander(key, sku, qty, city = 'Dakar', phone = null) {
  const tel = phone || '77 930 00 ' + String(++n).padStart(2, '0');
  const r = await db.query(`select public.create_order_checked($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, 'wave', null, null,
      array['tel:' || encode(sha256(convert_to($5::text, 'UTF8')), 'hex')]) as r`,
    [key, JSON.stringify([{ sku, qty }]), JSON.stringify({ full_name: 'Client Contrat', phone: tel, email: '' }),
     JSON.stringify(city === 'Retrait en boutique — Parcelles Assainies' ? { city, district: '', address: '' } : { city, district: 'Quartier test', address: 'Adresse de test contrat' }), tel]);
  return { s: r.rows[0].r, tel };
}
const rejouer = async (key, sku, qty, city, tel) => (await commander(key, sku, qty, city, tel)).s;
const statut = (ref, to, note = 'Test contrat') => asAdmin(
  `select public.admin_set_order_status((select id from public.orders where order_number = $1), $2::public.order_status, $3)`, [ref, to, note]);

const reel = [];
const cas = async (label, s, attendu) => {
  const o = publicOrder(s); const v = analyser(o);
  ok(`${label} : ${o.status} → ${attendu}`, v.type === attendu, JSON.stringify({ v, o: { ...o, items: o.items.length } }));
  reel.push(o.status);
};
const k1 = randomUUID(); const c1 = await commander(k1, TRACK, 2);
await cas('commande réservée', c1.s, 'commande');
const k2 = randomUUID(); const c2 = await commander(k2, FREE, 1);
await cas('commande d\'un format non suivi', c2.s, 'commande');
const k3 = randomUUID(); const c3 = await commander(k3, FREE, 1, 'Autre pays de la CEDEAO', '+225 07 00 00 09 30');
await cas('livraison sur devis', c3.s, 'commande');
const k4 = randomUUID(); const c4 = await commander(k4, TRACK, 7);
await cas('7 unités (plafond 6)', c4.s, 'demande');
await cas('rejeu de la demande', await rejouer(k4, TRACK, 7, 'Dakar', c4.tel), 'demande');
await cas('rejeu de la commande réservée', await rejouer(k1, TRACK, 2, 'Dakar', c1.tel), 'commande');
await cas('rejeu de la livraison sur devis', await rejouer(k3, FREE, 1, 'Autre pays de la CEDEAO', c3.tel), 'commande');
// Commande traitée par la boutique puis rejouée par le client
await statut(c1.s.order_number, 'confirmee');
await cas('rejeu après confirmation', await rejouer(k1, TRACK, 2, 'Dakar', c1.tel), 'traitee');
await statut(c1.s.order_number, 'en_preparation');
await cas('rejeu en préparation', await rejouer(k1, TRACK, 2, 'Dakar', c1.tel), 'traitee');
await statut(c1.s.order_number, 'expediee');
await cas('rejeu après expédition', await rejouer(k1, TRACK, 2, 'Dakar', c1.tel), 'traitee');
await statut(c1.s.order_number, 'livree');
await cas('rejeu après livraison', await rejouer(k1, TRACK, 2, 'Dakar', c1.tel), 'traitee');
const k5 = randomUUID(); const c5 = await commander(k5, FREE, 1, 'Retrait en boutique — Parcelles Assainies');
await cas('retrait en boutique', c5.s, 'commande');
await statut(c5.s.order_number, 'confirmee'); await statut(c5.s.order_number, 'en_preparation'); await statut(c5.s.order_number, 'prete_retrait');
await cas('rejeu, prête au retrait', await rejouer(k5, FREE, 1, 'Retrait en boutique — Parcelles Assainies', c5.tel), 'traitee');
await statut(c2.s.order_number, 'annulee', 'Annulée pour le test');
await cas('rejeu après annulation', await rejouer(k2, FREE, 1, 'Dakar', c2.tel), 'traitee');
await statut(c4.s.order_number, 'annulee', 'Demande annulée pour le test');
await cas('rejeu d\'une demande annulée', await rejouer(k4, TRACK, 7, 'Dakar', c4.tel), 'traitee');
await statut(c3.s.order_number, 'annulee', 'Annulée pour le test');
await cas('rejeu d\'une commande sur devis annulée (frais inconnus)', await rejouer(k3, FREE, 1, 'Autre pays de la CEDEAO', c3.tel), 'traitee');
const k6 = randomUUID(); const c6 = await commander(k6, TRACK, 7);
await asAdmin(`select public.admin_accept_availability_request((select id from public.orders where order_number = $1))`, [c6.s.order_number]);
await cas('rejeu d\'une demande acceptée par la boutique', await rejouer(k6, TRACK, 7, 'Dakar', c6.tel), 'commande');

const enumere = (await db.query(`select enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'order_status' order by e.enumsortorder`)).rows.map((r) => r.enumlabel);
const couverts = new Set(reel);
ok('tous les statuts de la base sont couverts par des réponses réelles', enumere.every((s) => couverts.has(s)),
  'non couverts : ' + enumere.filter((s) => !couverts.has(s)).join(', '));
await db.close();

console.log(`\n${pass} réussi(s), ${fail} échec(s) sur ${pass + fail} tests du contrat create-order ↔ checkout.js.`);
process.exit(fail ? 1 : 0);
