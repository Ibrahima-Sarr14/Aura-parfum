/* =========================================================================
   tests_distants.mjs — Kit I7 : tests sur le VRAI projet Supabase de TEST.
   JAMAIS sur la production. Procédure complète : supabase/tests/distant/LISEZMOI.md

   Étapes (une par appel) :
     --etape lecture     lectures seules : clé, passerelle (Authorization /
                         apikey), RLS vue du visiteur, fonctions sensibles,
                         CORS. N'écrit rien.
     --etape ecriture    crée des commandes FICTIVES (remarque « TEST I7 »),
                         se connecte avec les comptes de test : exige
                         AURA_TEST_CONFIRMER=projet-de-test-<ref>.
     --etape expiration  après `select aura_test.vieillir_reservations();`
                         et le passage de pg_cron : vérifie la libération.
     --etape protection  migrations 12 et 13 vues de l'extérieur : quotas et
                         doublons des demandes de disponibilité, commandes
                         ordinaires non bloquées, colonnes internes de orders
                         illisibles (client, visiteur). D11 côté client :
                         « Mon compte » (requête de api.js) = ses seules
                         commandes, comptes A et B isolés ; D12 : fonctions
                         admin_* et _admin_* refusées à un client. Crée des
                         commandes FICTIVES : exige AURA_TEST_CONFIRMER.
     --etape administration  compte administrateur de TEST : refus en aal1,
                         double authentification RÉELLE (code TOTP calculé ici),
                         aal2, liste paginée et filtrée, recherche, acceptation
                         et annulation de demandes FICTIVES créées par l'étape
                         elle-même, déconnexion, nouvel essai après réponse
                         perdue. D11 : « Mon compte » de l'administrateur aal2
                         sans les commandes des autres clients (vide s'il n'a
                         pas de fiche client). D12 : réponses des trois
                         fonctions admin_* limitées aux 14 champs, frais de
                         livraison d'une commande FICTIVE sur devis, fonctions
                         internes _admin_* refusées même en aal2.
                         Exige AURA_TEST_CONFIRMER.
     Purge des empreintes, quotas par IP et plafond global : script SQL
     controle_protection.sql (SQL Editor, tout est annulé à la fin).

   Variables (jamais affichées ; voir cible.mjs) :
     AURA_PROJET_TEST, AURA_TEST_SUPABASE_URL, AURA_TEST_PUBLISHABLE_KEY
     AURA_TEST_CONFIRMER                    (étape ecriture)
     AURA_TEST_ORIGINE                      origine autorisée par ORDER_ALLOWED_ORIGINS
                                            (défaut http://127.0.0.1:8790)
     AURA_TEST_COMPTE_A_EMAIL / _MOT_DE_PASSE, AURA_TEST_COMPTE_B_EMAIL / _MOT_DE_PASSE
                                            comptes de test créés par le propriétaire
                                            (facultatifs : sinon tests « NON TESTÉ »)
     AURA_TEST_ADMIN_EMAIL / _MOT_DE_PASSE / _TOTP_SECRET
                                            compte administrateur de TEST (rôle « vente »),
                                            second facteur TOTP déjà inscrit ; secret base32
                                            de ce facteur de test (facultatifs : sinon
                                            étape administration « NON TESTÉ »)
     AURA_TEST_SECRET_KEY                   facultative : seulement pour vérifier que
                                            la plateforme REFUSE une clé secrète venant
                                            d'un navigateur ; jamais affichée
     AURA_PROJET_PRODUCTION                 facultative : ref de production, toujours refusée

   Aucune requête ne part ailleurs que vers https://<ref>.supabase.co.
   ========================================================================= */
import { randomUUID, createHmac } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireCible, confirmationEcriture, ErreurCible, masquer, estSecret } from './cible.mjs';

export const SKU_LIBRE = 'XERJOFF-NAXOS-100';                       // non suivi
export const SKU_EPUISE = 'MFK-GRAND-SOIR-70';                      // 0 unité
export const SKU_DERNIERE = 'MFK-BACCARAT-ROUGE-540-EXTRAIT-70';    // 1 unité
export const SKU_EXPIRATION = 'ALHARAMAIN-AMBER-OUD-DUBAI-NIGHT-75'; // 4 unités
export const SKU_DEMANDE = 'LATTAFA-ASAD-100';                      // 30 unités (demandes de 7 à 10 unités)
export const ETAPES = ['lecture', 'ecriture', 'expiration', 'protection', 'administration'];
const ECRIVENT = ['ecriture', 'protection', 'administration'];

/* Code TOTP (RFC 6238 : SHA-1, 6 chiffres, pas de 30 s) depuis un secret base32. */
export function totp(secret, t = Date.now()) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of String(secret).toUpperCase().replace(/[\s=]/g, '')) {
    const v = A.indexOf(c);
    if (v < 0) throw new ErreurCible('AURA_TEST_ADMIN_TOTP_SECRET : secret base32 attendu');
    bits += v.toString(2).padStart(5, '0');
  }
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((x) => parseInt(x, 2)));
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', key).update(ctr).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
const charge = (jwt) => { try { return JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString()); } catch { return {}; } };
const REMARQUE = 'TEST I7 — commande fictive, ne pas traiter';
const TABLES_PRIVEES = ['orders', 'order_items', 'order_status_history', 'customers', 'inventory', 'stock_movements',
  'stock_reservations', 'stock_settings', 'admin_users', 'order_rate_limits', 'variant_price_history',
  'order_protection_settings', 'data_retention_log'];
/* Migration 15 : fonctions internes derrière les trois fonctions admin_* publiques. */
const RPC_INTERNES_ADMIN = ['_admin_set_order_status', '_admin_set_delivery_fee', '_admin_accept_availability_request', '_admin_order_result'];
const RPC_INTERDITES = ['place_order', 'create_order_checked', 'release_expired_reservations', '_apply_stock_movement',
  '_reserve_line', '_expire_reservations', '_place_order', '_anonymize_customer', '_check_line', '_request_guard', '_purge_source_keys',
  ...RPC_INTERNES_ADMIN];
/* Réponse des fonctions admin_* (type admin_order_result, migration 15) : ces 14 champs, aucun autre. */
export const CHAMPS_ADMIN = ['cancel_reason', 'cancelled_at', 'confirmed_at', 'created_at', 'delivery_fee_xof', 'id', 'is_availability_request',
  'order_number', 'payment_status', 'status', 'stock_state', 'subtotal_xof', 'total_xof', 'updated_at'];
const COLONNES_INTERNES = ['source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash'];
const DONNEES_CLIENT = ['customer_id', 'delivery_snapshot', 'remarks', 'idempotency_key'];
const cles = (j) => (j && typeof j === 'object' && !Array.isArray(j) ? Object.keys(j).sort() : []);
const reponseReduite = (j) => JSON.stringify(cles(j)) === JSON.stringify(CHAMPS_ADMIN);
const sansInterne = (j) => cles(j).length > 0 && !cles(j).some((k) => COLONNES_INTERNES.includes(k) || DONNEES_CLIENT.includes(k));
const detailCles = (r) => 'statut ' + r.status + ', ' + cles(r.json).length + ' champ(s)' +
  (cles(r.json).some((k) => !CHAMPS_ADMIN.includes(k)) ? ' dont en trop : ' + cles(r.json).filter((k) => !CHAMPS_ADMIN.includes(k)).join(',') : '');
const memes = (a, b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwtFalsifie = (role, sub) => 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
  b64u({ role, sub, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, iss: 'kit-i7' }) + '.' +
  Buffer.from('signature-fausse-' + randomUUID()).toString('base64url');
const telephone = () => '77' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0');

export async function executer({ env = process.env, etape, fetch: fetchFn = globalThis.fetch, journal = console.log } = {}) {
  if (!ETAPES.includes(etape)) throw new ErreurCible('étape inconnue : --etape ' + ETAPES.join(' | '));
  const cible = lireCible(env);
  if (cible.mode !== 'test') throw new ErreurCible('aucune cible déclarée : AURA_PROJET_TEST, AURA_TEST_SUPABASE_URL et AURA_TEST_PUBLISHABLE_KEY sont obligatoires');
  if (ECRIVENT.includes(etape) && !confirmationEcriture(env, cible.ref)) {
    throw new ErreurCible('étape ' + etape + ' : confirmation absente ou incorrecte. Définir AURA_TEST_CONFIRMER=projet-de-test-<ref du projet de test>');
  }
  const secretBrut = String(env.AURA_TEST_SECRET_KEY || '').trim();
  if (secretBrut && !/^sb_secret_[A-Za-z0-9_-]{10,200}$/.test(secretBrut)) throw new ErreurCible('AURA_TEST_SECRET_KEY : format sb_secret_… attendu');
  const origine = String(env.AURA_TEST_ORIGINE || 'http://127.0.0.1:8790').trim();
  if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$|^https:\/\/[a-z0-9-]+\.github\.io$/.test(origine)) {
    throw new ErreurCible('AURA_TEST_ORIGINE : origine locale ou GitHub Pages attendue');
  }
  const comptes = {};
  for (const c of ['A', 'B']) {
    const e = String(env['AURA_TEST_COMPTE_' + c + '_EMAIL'] || '').trim();
    const m = String(env['AURA_TEST_COMPTE_' + c + '_MOT_DE_PASSE'] || '');
    if (e && m) comptes[c] = { email: e, mdp: m };
  }

  const admin = { email: String(env.AURA_TEST_ADMIN_EMAIL || '').trim(), mdp: String(env.AURA_TEST_ADMIN_MOT_DE_PASSE || ''),
    totp: String(env.AURA_TEST_ADMIN_TOTP_SECRET || '').trim() };
  if (admin.totp) totp(admin.totp);                              // format vérifié avant tout appel

  const PUB = cible.cle;
  const sensibles = [PUB, secretBrut, admin.mdp, admin.totp, ...Object.values(comptes).flatMap((c) => [c.mdp])].filter(Boolean);
  const jetons = [];                                           // jetons de session : masqués aussi
  const dire = (m) => journal(masquer(m, [...sensibles, ...jetons]));
  const res = { reussis: 0, echecs: 0, nonTestes: 0, observes: 0, lignes: [] };
  const noter = (etat, label, detail = '') => {
    const l = { RÉUSSI: 'reussis', ÉCHEC: 'echecs', 'NON TESTÉ': 'nonTestes', OBSERVÉ: 'observes' }[etat];
    res[l]++; res.lignes.push({ etat, label, detail });
    dire('  ' + etat.padEnd(9) + ' ' + label + (detail ? '  [' + detail + ']' : ''));
  };
  const check = (label, cond, detail = '') => noter(cond ? 'RÉUSSI' : 'ÉCHEC', label, detail);

  /* Seule sortie réseau du kit : la cible déclarée, rien d'autre. */
  async function appel(chemin, { method = 'GET', headers = {}, body, timeout = 20000 } = {}) {
    const url = cible.url + chemin;
    if (!chemin.startsWith('/') || !url.startsWith(cible.url + '/')) throw new ErreurCible('adresse hors cible refusée');
    try {
      const r = await fetchFn(url, { method, headers, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
        signal: AbortSignal.timeout(timeout), redirect: 'manual' });
      const texte = await r.text();
      let json = null; try { json = JSON.parse(texte); } catch { /* texte brut */ }
      const projet = r.headers.get('sb-project-ref');
      if (projet && projet !== cible.ref) throw new ErreurCible('la réponse vient d\'un autre projet que le projet de test déclaré : arrêt');
      return { status: r.status, json, headers: r.headers };
    } catch (e) {
      if (e instanceof ErreurCible) throw e;
      return { status: 0, json: null, erreur: e && e.name ? e.name : 'erreur' };
    }
  }
  const apikey = { apikey: PUB };
  const rest = (chemin, o = {}) => appel('/rest/v1/' + chemin, { ...o, headers: { ...apikey, ...(o.headers || {}) } });
  const refuse = (r) => r.status >= 400 || (r.status === 200 && Array.isArray(r.json) && r.json.length === 0);
  const commande = (o = {}) => ({
    idempotency_key: o.cle || randomUUID(),
    items: o.items || [{ sku: SKU_LIBRE, qty: 1 }],
    customer: { full_name: 'Client Test Kit', phone: o.tel || telephone(), email: 'client@exemple.test' },
    delivery: { city: 'Dakar', district: 'Quartier test', address: 'Adresse de test 12' },
    payment_method: 'wave', remarks: REMARQUE, ...(o.extra || {}),
  });
  const creer = (corps, { jeton, origin = origine, headers = {} } = {}) => appel('/functions/v1/create-order', {
    method: 'POST', body: corps,
    headers: { 'Content-Type': 'application/json', Origin: origin, ...apikey, ...(jeton ? { Authorization: 'Bearer ' + jeton } : {}), ...headers },
  });
  async function disponibilite(sku) {
    const v = await rest('product_variants?select=id&sku=eq.' + encodeURIComponent(sku));
    const id = Array.isArray(v.json) && v.json[0] ? v.json[0].id : null;
    const a = await rest('rpc/variant_availability', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: {} });
    const l = Array.isArray(a.json) ? a.json.find((x) => x.variant_id === id) : null;
    return l ? l.availability : null;
  }
  async function prixCatalogue(sku) {
    const r = await rest('product_variants?select=price_xof,promo_xof&sku=eq.' + encodeURIComponent(sku));
    const v = Array.isArray(r.json) && r.json[0];
    return v ? (v.promo_xof ?? v.price_xof) : null;
  }

  dire('Kit I7 — projet de test ' + cible.ref + ' — étape ' + etape + (ECRIVENT.includes(etape) ? ' (écritures confirmées)' : ' (aucune écriture)'));
  const json = { 'Content-Type': 'application/json' };
  const connexion = async (email, mdp) => {
    const r = await appel('/auth/v1/token?grant_type=password', { method: 'POST', headers: { ...json, ...apikey, Authorization: 'Bearer ' + PUB }, body: { email, password: mdp } });
    if (r.json && r.json.access_token) jetons.push(r.json.access_token, r.json.refresh_token || '');
    return r.status === 200 && r.json && r.json.access_token ? r.json : null;
  };
  const avec = (jeton, extra = {}) => ({ headers: { Authorization: 'Bearer ' + jeton, ...extra } });
  const refusColonne = (r) => (r.status === 401 || r.status === 403) && r.json && r.json.code === '42501';
  const sansChiffre = (m) => typeof m === 'string' && m.length > 20 && !/\d/.test(m);
  /* D11 : requête de « Mon compte » telle que la fait assets/js/api.js (remoteOrders) :
     fiche client du compte connecté (auth_user_id = identifiant du jeton), puis
     les commandes de cette fiche seulement. Sans fiche : aucune commande. */
  const monCompte = async (jeton) => {
    const uid = charge(jeton).sub;
    const c = await rest('customers?select=id&auth_user_id=eq.' + encodeURIComponent(uid || 'aucun'), avec(jeton));
    if (c.status !== 200 || !Array.isArray(c.json)) return { status: c.status, fiche: null, refs: null };
    if (!c.json.length) return { status: 200, fiche: null, refs: [] };
    const o = await rest('orders?select=order_number&customer_id=eq.' + encodeURIComponent(c.json[0].id) + '&order=created_at.desc&limit=100', avec(jeton));
    return { status: o.status, fiche: c.json[0].id, refs: o.status === 200 && Array.isArray(o.json) ? o.json.map((x) => x.order_number) : null };
  };
  const lisibles = async (jeton) => {
    const r = await rest('orders?select=order_number&order=created_at.desc&limit=100', avec(jeton));
    return r.status === 200 && Array.isArray(r.json) ? r.json.map((x) => x.order_number) : null;
  };

  if (etape === 'lecture') {
    dire('— Clé publishable et passerelle (en-têtes Authorization / apikey)');
    let r = await appel('/auth/v1/settings', { headers: apikey });
    check('clé publishable reconnue par le projet déclaré (/auth/v1/settings, apikey seul)', r.status === 200, 'statut ' + r.status);
    if (r.status !== 200) { dire('Arrêt : la clé ou l\'adresse ne correspond pas au projet.'); return res; }
    r = await appel('/auth/v1/settings', { headers: { apikey: 'sb_publishable_' + 'cle-inventee-kit-i7' } });
    check('clé publishable inventée refusée', r.status === 401 || r.status === 403, 'statut ' + r.status);
    r = await appel('/auth/v1/settings', { headers: { ...apikey, Authorization: 'Bearer ' + PUB } });
    noter('OBSERVÉ', 'Auth avec Authorization: Bearer <clé publishable> (envoi de supabase-js)', 'statut ' + r.status + (r.status === 200 ? ' : accepté' : ' : REFUSÉ — voir LISEZMOI'));
    r = await rest('products?select=id&limit=1');
    check('REST avec apikey seul : catalogue lisible', r.status === 200 && Array.isArray(r.json) && r.json.length === 1, 'statut ' + r.status);
    r = await rest('products?select=id&limit=1', { headers: { Authorization: 'Bearer ' + PUB } });
    noter('OBSERVÉ', 'REST avec Authorization: Bearer <clé publishable> (supabase-js sans session)', 'statut ' + r.status + (r.status === 200 ? ' : accepté' : ' : REFUSÉ'));
    r = await appel('/rest/v1/products?select=id&limit=1');
    check('REST sans apikey : refusé', r.status === 401 || r.status === 403, 'statut ' + r.status);
    r = await appel('/rest/v1/products?select=id&limit=1', { headers: { Authorization: 'Bearer ' + PUB } });
    noter('OBSERVÉ', 'REST avec Bearer <clé publishable> SANS apikey', 'statut ' + r.status);
    r = await rest('products?select=id&limit=1', { headers: { Authorization: 'Bearer ' + jwtFalsifie('authenticated', randomUUID()) } });
    check('REST avec JWT falsifié : refusé', r.status === 401 || r.status === 403, 'statut ' + r.status);
    r = await rest('products?select=id&limit=1', { headers: { Authorization: 'Bearer ' + jwtFalsifie('service_role') } });
    check('REST avec faux JWT service_role : refusé', r.status === 401 || r.status === 403, 'statut ' + r.status);

    if (secretBrut) {
      r = await appel('/rest/v1/products?select=id&limit=1', { headers: { apikey: secretBrut, Origin: origine,
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' } });
      check('clé secrète envoyée comme par un navigateur : refusée par la plateforme', r.status === 401, 'statut ' + r.status);
    } else noter('NON TESTÉ', 'refus d\'une clé secrète venant d\'un navigateur', 'AURA_TEST_SECRET_KEY non fournie (facultative)');

    dire('— RLS et privilèges vus du visiteur (clé publishable)');
    for (const t of TABLES_PRIVEES) {
      r = await rest(t + '?select=*&limit=1');
      check('visiteur : ' + t + ' illisible', refuse(r), 'statut ' + r.status);
    }
    r = await rest('rpc/variant_availability', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: {} });
    check('visiteur : disponibilités lisibles (fonction publique)', r.status === 200 && Array.isArray(r.json) && r.json.length > 0, 'statut ' + r.status);
    for (const [t, corps] of [['orders', { status: 'nouvelle' }], ['inventory', { on_hand: 99 }], ['stock_movements', { reason: 'reception', delta_on_hand: 5 }]]) {
      r = await rest(t, { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: corps });
      check('visiteur : écriture directe dans ' + t + ' refusée', r.status >= 400, 'statut ' + r.status);
    }
    r = await rest('product_variants?sku=eq.' + SKU_LIBRE, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: { price_xof: 1 } });
    check('visiteur : modification d\'un prix refusée', r.status >= 400 || (Array.isArray(r.json) && r.json.length === 0), 'statut ' + r.status);
    for (const f of RPC_INTERDITES) {
      r = await rest('rpc/' + f, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: {} });
      check('visiteur : fonction sensible ' + f + ' inaccessible', r.status >= 400, 'statut ' + r.status);
    }
    r = await rest('rpc/admin_set_variant_price', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: {} });
    check('visiteur : fonction d\'administration refusée', r.status >= 400, 'statut ' + r.status);

    dire('— Fonction create-order : CORS (aucune commande créée)');
    r = await appel('/functions/v1/create-order', { method: 'OPTIONS', headers: { Origin: origine, 'Access-Control-Request-Method': 'POST' } });
    check('OPTIONS depuis l\'origine autorisée : 204', r.status === 204 || r.status === 200, 'statut ' + r.status);
    r = await appel('/functions/v1/create-order', { method: 'OPTIONS', headers: { Origin: 'https://attaquant.example', 'Access-Control-Request-Method': 'POST' } });
    check('OPTIONS depuis une origine inconnue : 403', r.status === 403, 'statut ' + r.status);
    r = await appel('/functions/v1/create-order', { method: 'GET', headers: { ...apikey, Origin: origine } });
    check('GET refusé (405)', r.status === 405, 'statut ' + r.status);
  }

  if (etape === 'ecriture') {
    dire('— Commandes invitées (remarque « TEST I7 »)');
    const prix = await prixCatalogue(SKU_LIBRE);
    let r = await creer(commande());
    const ref1 = r.json && r.json.order && r.json.order.reference;
    check('commande invitée acceptée, référence AUR-AAAA-NNNNNN', r.status === 200 && /^AUR-\d{4}-\d{6,}$/.test(ref1 || ''), 'statut ' + r.status);
    const o = r.json && r.json.order;
    check('montants calculés par la base (prix catalogue, total cohérent)', !!o && o.items[0].unit_price_xof === prix
      && o.total_xof === o.subtotal_xof + (o.delivery_fee_xof || 0), o ? o.items[0].unit_price_xof + ' / ' + prix : '');

    r = await creer(commande({ items: [{ sku: SKU_LIBRE, qty: 1, price: 1, unit_price_xof: 1, price_xof: 1 }], extra: { total_xof: 1, subtotal_xof: 1, delivery_fee_xof: 0 } }));
    check('prix falsifié ignoré', r.status === 200 && r.json.order.items[0].unit_price_xof === prix && r.json.order.total_xof > 1, 'statut ' + r.status);
    r = await creer(commande({ items: [{ sku: 'SKU-INEXISTANT-KIT-I7', qty: 1 }] }));
    check('produit inexistant : 409 article_indisponible', r.status === 409 && r.json && r.json.error === 'article_indisponible', 'statut ' + r.status);
    r = await creer(commande({ items: [{ sku: SKU_EPUISE, qty: 1 }] }));
    check('format épuisé : 409 stock_insuffisant', r.status === 409 && r.json && r.json.error === 'stock_insuffisant', 'statut ' + r.status);
    r = await creer(commande({ items: [{ sku: SKU_LIBRE, qty: 11 }] }));
    check('quantité hors limites : 400', r.status === 400, 'statut ' + r.status);
    r = await creer(commande(), { origin: 'https://attaquant.example' });
    check('origine non autorisée : 403, aucune commande', r.status === 403, 'statut ' + r.status);

    dire('— Jetons');
    r = await creer(commande(), { jeton: jwtFalsifie('authenticated', randomUUID()) });
    check('JWT falsifié : 401, aucune commande', r.status === 401, 'statut ' + r.status);
    r = await creer(commande(), { jeton: 'sb_' + 'secret_' + 'valeur-inventee-kit-i7' });
    check('valeur de clé secrète en Bearer : 401', r.status === 401, 'statut ' + r.status);
    r = await creer(commande(), { jeton: PUB });
    check('clé publishable en Bearer : traitée comme invité', r.status === 200 && !!r.json.order, 'statut ' + r.status);

    dire('— Idempotence et réponse perdue');
    const cle = randomUUID(); const corps = commande({ cle });
    const rr = await Promise.all(Array.from({ length: 5 }, () => creer(corps)));
    const refs = new Set(rr.filter((x) => x.status === 200).map((x) => x.json.order.reference));
    check('même clé ×5 en parallèle : une seule commande', rr.every((x) => x.status === 200) && refs.size === 1, rr.map((x) => x.status).join(','));
    r = await creer(corps);
    check('nouvel essai après réponse perdue : même référence, « replay »', r.status === 200 && refs.has(r.json.order.reference) && r.json.order.replay === true, 'statut ' + r.status);
    r = await creer({ ...corps, items: [{ sku: SKU_LIBRE, qty: 2 }] });
    check('même clé, contenu différent : 409 idempotence_conflit', r.status === 409 && r.json.error === 'idempotence_conflit', 'statut ' + r.status);

    dire('— Réservations de stock et concurrence');
    r = await creer(commande({ items: [{ sku: SKU_EXPIRATION, qty: 2 }] }));
    check('2 unités sur 4 réservées (AMBER-OUD), échéance renvoyée',
      r.status === 200 && !!r.json.order.reservation_expires_at && r.json.order.stock_confirmation_pending === false, 'statut ' + r.status);
    r = await creer(commande({ items: [{ sku: SKU_EXPIRATION, qty: 2 }] }));
    check('2 de plus (au-delà de 50 % du format) : DEMANDE de disponibilité (a_verifier), rien de réservé, message explicite (migrations 10-11)',
      r.status === 200 && r.json.order.status === 'a_verifier' && r.json.order.kind === 'demande_disponibilite'
      && /pas encore une commande confirmée/.test(r.json.order.status_message || '') && r.json.order.stock_confirmation_pending === true && r.json.order.reservation_expires_at === null, 'statut ' + r.status);
    check('AMBER-OUD encore proposé (stock limité) : la moitié du stock reste aux autres clients', await disponibilite(SKU_EXPIRATION) === 'stock_limite');
    const deux = await Promise.all([creer(commande({ items: [{ sku: SKU_DERNIERE, qty: 1 }] })), creer(commande({ items: [{ sku: SKU_DERNIERE, qty: 1 }] }))]);
    const ok = deux.filter((x) => x.status === 200).length, ko = deux.filter((x) => x.status === 409).length;
    check('dernière unité, 2 commandes simultanées : 1 acceptée, 1 refusée', ok === 1 && ko === 1, deux.map((x) => x.status).join(','));
    const par = await Promise.all(Array.from({ length: 4 }, () => creer(commande())));
    check('4 commandes simultanées (format non suivi) : 4 références distinctes',
      par.every((x) => x.status === 200) && new Set(par.map((x) => x.json.order.reference)).size === 4, par.map((x) => x.status).join(','));

    dire('— Limite par téléphone (6 par heure)');
    const tel = telephone(); const suite = [];
    for (let i = 0; i < 7; i++) suite.push((await creer(commande({ tel }))).status);
    check('7e commande du même téléphone : 429', suite.slice(0, 6).every((s) => s === 200) && suite[6] === 429, suite.join(','));

    dire('— Comptes de test (Auth)');
    r = await appel('/auth/v1/signup', { method: 'POST', headers: { 'Content-Type': 'application/json', ...apikey, Authorization: 'Bearer ' + PUB }, body: {} });
    if (r.json && r.json.access_token) jetons.push(r.json.access_token, r.json.refresh_token || '');
    check('inscription anonyme désactivée (aucun jeton « authenticated » sans compte)', r.status >= 400 && !(r.json && r.json.access_token), 'statut ' + r.status);
    const session = {};
    for (const c of ['A', 'B']) {
      if (!comptes[c]) { noter('NON TESTÉ', 'connexion du compte ' + c, 'AURA_TEST_COMPTE_' + c + '_EMAIL / _MOT_DE_PASSE non fournis'); continue; }
      r = await appel('/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json', ...apikey, Authorization: 'Bearer ' + PUB },
        body: { email: comptes[c].email, password: comptes[c].mdp } });
      if (r.json && r.json.access_token) { jetons.push(r.json.access_token, r.json.refresh_token || ''); session[c] = r.json; }
      check('connexion du compte ' + c + ' (en-têtes de supabase-js : apikey + Bearer clé publishable)', r.status === 200 && !!session[c], 'statut ' + r.status);
    }
    if (session.A) {
      r = await appel('/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { 'Content-Type': 'application/json', ...apikey, Authorization: 'Bearer ' + PUB },
        body: { refresh_token: session.A.refresh_token } });
      if (r.json && r.json.access_token) { jetons.push(r.json.access_token, r.json.refresh_token || ''); session.A = r.json; }
      check('renouvellement de session (refresh_token)', r.status === 200 && !!(r.json && r.json.access_token), 'statut ' + r.status);
      const ja = session.A.access_token;
      r = await creer(commande(), { jeton: ja });
      const refA = r.json && r.json.order && r.json.order.reference;
      check('commande authentifiée (compte A) acceptée', r.status === 200 && !!refA, 'statut ' + r.status);
      r = await rest('orders?select=order_number', { headers: { Authorization: 'Bearer ' + ja } });
      check('compte A voit sa commande (RLS)', r.status === 200 && Array.isArray(r.json) && r.json.some((x) => x.order_number === refA), 'statut ' + r.status);
      if (session.B) {
        r = await rest('orders?select=order_number&order_number=eq.' + encodeURIComponent(refA || 'x'), { headers: { Authorization: 'Bearer ' + session.B.access_token } });
        check('compte B ne voit pas la commande de A', r.status === 200 && Array.isArray(r.json) && r.json.length === 0, 'statut ' + r.status);
      } else noter('NON TESTÉ', 'isolation A/B', 'compte B non fourni');
      for (const [t, m, corps] of [['orders', 'POST', { status: 'nouvelle' }], ['inventory', 'POST', { on_hand: 99 }],
        ['product_variants?sku=eq.' + SKU_LIBRE, 'PATCH', { price_xof: 1 }], ['order_items', 'POST', { quantity: 1 }]]) {
        r = await rest(t, { method: m, headers: { Authorization: 'Bearer ' + ja, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: corps });
        check('compte A : ' + m + ' ' + t.split('?')[0] + ' refusé', r.status >= 400 || (Array.isArray(r.json) && r.json.length === 0), 'statut ' + r.status);
      }
      for (const f of ['place_order', 'create_order_checked', 'admin_set_variant_price', 'admin_record_stock_movement']) {
        r = await rest('rpc/' + f, { method: 'POST', headers: { Authorization: 'Bearer ' + ja, 'Content-Type': 'application/json' }, body: {} });
        check('compte A (non administrateur) : ' + f + ' refusée', r.status >= 400, 'statut ' + r.status);
      }
      r = await appel('/auth/v1/logout', { method: 'POST', headers: { ...apikey, Authorization: 'Bearer ' + ja } });
      check('déconnexion', r.status === 204 || r.status === 200, 'statut ' + r.status);
    } else noter('NON TESTÉ', 'commande authentifiée, RLS, renouvellement, déconnexion', 'compte A non fourni');
    if (session.B) await appel('/auth/v1/logout', { method: 'POST', headers: { ...apikey, Authorization: 'Bearer ' + session.B.access_token } });

    dire('Suite : dans le SQL Editor, `select aura_test.vieillir_reservations();`, attendre le passage de pg_cron (≤ 15 min), puis --etape expiration.');
  }

  if (etape === 'protection') {
    dire('— Demandes de disponibilité : quotas et doublons (migration 12)');
    const tel = telephone();
    const dem = (qty, o = {}) => creer(commande({ tel, items: [{ sku: SKU_DEMANDE, qty }], ...o }));
    const d1 = await dem(7);
    check('demande (7 unités > 6 par commande) : a_verifier, rien de réservé, aucun paiement demandé',
      d1.status === 200 && d1.json.order.kind === 'demande_disponibilite' && d1.json.order.reservation_expires_at === null
      && d1.json.order.stock_confirmation_pending === true, 'statut ' + d1.status);
    const dup = await dem(7);
    check('même numéro, même panier (nouvel envoi) : 409 demande_en_double, référence non révélée',
      dup.status === 409 && dup.json && dup.json.error === 'demande_en_double' && !JSON.stringify(dup.json).includes(d1.json && d1.json.order ? d1.json.order.reference : '#'),
      'statut ' + dup.status);
    const d2 = await dem(8), d3 = await dem(9);
    check('même numéro, autres quantités : 2e et 3e demandes acceptées', d2.status === 200 && d3.status === 200, d2.status + ',' + d3.status);
    const d4 = await dem(10);
    check('4e demande du même numéro sur 24 h : 429 trop_de_demandes', d4.status === 429 && d4.json && d4.json.error === 'trop_de_demandes', 'statut ' + d4.status);
    check('… message sans aucun seuil ni chiffre, renvoi vers WhatsApp', !!d4.json && sansChiffre(d4.json.message) && /WhatsApp/.test(d4.json.message));
    const autre = await creer(commande({ items: [{ sku: SKU_DEMANDE, qty: 10 }] }));
    check('même panier depuis un autre numéro : accepté', autre.status === 200 && autre.json.order.status === 'a_verifier', 'statut ' + autre.status);
    const ord = await creer(commande({ tel, items: [{ sku: SKU_LIBRE, qty: 1 }] }));
    check('le numéro bloqué pour les demandes passe toujours une commande ordinaire', ord.status === 200 && ord.json.order.kind === 'commande', 'statut ' + ord.status);
    check('aucun stock réservé par les demandes (format toujours « disponible »)', await disponibilite(SKU_DEMANDE) === 'disponible');

    dire('— Colonnes internes de orders (migration 13)');
    let r = await rest('orders?select=order_number&limit=1');
    check('visiteur : commandes illisibles', refuse(r), 'statut ' + r.status);
    const sA = comptes.A ? await connexion(comptes.A.email, comptes.A.mdp) : null;
    if (comptes.A && !sA) check('connexion du compte A', false);
    if (sA) {
      r = await creer(commande(), { jeton: sA.access_token });
      const refA = r.json && r.json.order && r.json.order.reference;
      r = await rest('orders?select=order_number,status,total_xof,created_at,delivery_snapshot,order_items(sku,quantity,unit_price_xof)', avec(sA.access_token));
      check('compte A : lit ses commandes avec les colonnes du site', r.status === 200 && Array.isArray(r.json) && r.json.some((x) => x.order_number === refA), 'statut ' + r.status);
      for (const c of ['source_keys', 'stock_hold_skipped', 'idempotency_key', 'request_hash']) {
        r = await rest('orders?select=order_number,' + c + '&limit=1', avec(sA.access_token));
        check('compte A : colonne interne ' + c + ' refusée (42501)', refusColonne(r), 'statut ' + r.status);
      }
      r = await rest('orders?select=*&limit=1', avec(sA.access_token));
      check('compte A : select=* refusé (42501)', refusColonne(r), 'statut ' + r.status);
      r = await rest('orders?select=order_number&stock_hold_skipped=not.is.null', avec(sA.access_token));
      check('compte A : filtre sur une colonne interne refusé', refusColonne(r), 'statut ' + r.status);

      dire('— D11 : « Mon compte » d\'un client ordinaire (requête de api.js)');
      const mcA = await monCompte(sA.access_token);
      check('D11 compte A : fiche client trouvée, « Mon compte » contient sa commande', mcA.status === 200 && !!mcA.fiche && Array.isArray(mcA.refs) && mcA.refs.includes(refA),
        'statut ' + mcA.status + ', ' + (mcA.refs ? mcA.refs.length : '?') + ' commande(s)');
      const rlsA = await lisibles(sA.access_token);
      check('D11 compte A : « Mon compte » = exactement les commandes que la RLS lui laisse lire', memes(mcA.refs, rlsA),
        (mcA.refs ? mcA.refs.length : '?') + ' / ' + (rlsA ? rlsA.length : '?'));
      const sB = comptes.B ? await connexion(comptes.B.email, comptes.B.mdp) : null;
      if (comptes.B && !sB) check('connexion du compte B', false);
      if (sB) {
        r = await creer(commande(), { jeton: sB.access_token });
        const refB = r.json && r.json.order && r.json.order.reference;
        check('commande fictive du compte B acceptée', r.status === 200 && !!refB, 'statut ' + r.status);
        const mcB = await monCompte(sB.access_token);
        const mcA2 = await monCompte(sA.access_token);
        check('D11 compte B : « Mon compte » contient sa commande et pas celle de A', Array.isArray(mcB.refs) && mcB.refs.includes(refB) && !mcB.refs.includes(refA),
          'statut ' + mcB.status);
        check('D11 compte A : « Mon compte » ne contient pas la commande de B', Array.isArray(mcA2.refs) && !mcA2.refs.includes(refB) && mcA2.refs.includes(refA),
          'statut ' + mcA2.status);
        check('D11 fiches distinctes pour A et B', !!mcA.fiche && !!mcB.fiche && mcA.fiche !== mcB.fiche);
        r = await rest('orders?select=order_number&order_number=eq.' + encodeURIComponent(refA || 'x'), avec(sB.access_token));
        check('D11 RLS : le compte B ne lit pas la commande de A', r.status === 200 && Array.isArray(r.json) && r.json.length === 0, 'statut ' + r.status);
        r = await rest('orders?select=order_number&customer_id=eq.' + encodeURIComponent(mcA.fiche || 'x'), avec(sB.access_token));
        check('D11 RLS : le compte B ne lit rien en filtrant sur la fiche de A', r.status === 200 && Array.isArray(r.json) && r.json.length === 0, 'statut ' + r.status);
        await appel('/auth/v1/logout', { method: 'POST', headers: { ...apikey, Authorization: 'Bearer ' + sB.access_token } });
      } else noter('NON TESTÉ', 'D11 : isolation des comptes A et B dans « Mon compte »', 'compte B non fourni');

      dire('— D12 : fonctions d\'administration refusées à un client');
      const inconnue = randomUUID();
      for (const [f, corps] of [['admin_set_order_status', { p_order: inconnue, p_to: 'annulee', p_note: 'TEST I7' }],
        ['admin_set_delivery_fee', { p_order: inconnue, p_fee: 1000 }], ['admin_accept_availability_request', { p_order: inconnue }],
        ['_admin_set_order_status', { p_order: inconnue, p_to: 'annulee', p_note: 'TEST I7' }],
        ['_admin_set_delivery_fee', { p_order: inconnue, p_fee: 1000 }], ['_admin_accept_availability_request', { p_order: inconnue }]]) {
        r = await rest('rpc/' + f, { method: 'POST', headers: { ...json, Authorization: 'Bearer ' + sA.access_token }, body: corps });
        check('D12 compte A (client) : ' + f + ' refusée', r.status >= 400, 'statut ' + r.status + (r.json && r.json.code ? ' ' + r.json.code : ''));
      }
      await appel('/auth/v1/logout', { method: 'POST', headers: { ...apikey, Authorization: 'Bearer ' + sA.access_token } });
    } else noter('NON TESTÉ', 'colonnes vues d\'un client connecté, D11 côté client, D12 refusé à un client', 'compte A non fourni');
    noter('NON TESTÉ', 'quota par IP, plafond global, purge des empreintes', 'contrôlés par controle_protection.sql (SQL Editor, tout annulé)');
  }

  if (etape === 'administration') {
    if (!admin.email || !admin.mdp || !admin.totp) {
      noter('NON TESTÉ', 'administration (aal1, double authentification, liste, acceptation, annulation)',
        'AURA_TEST_ADMIN_EMAIL / _MOT_DE_PASSE / _TOTP_SECRET non fournis');
    } else {
      dire('— Demandes fictives créées pour cette étape');
      const marque = 'TEST I7 admin ' + randomUUID().slice(0, 8);
      const demandes = [];
      for (let i = 0; i < 3; i++) {
        const r = await creer(commande({ items: [{ sku: SKU_DEMANDE, qty: 7 }], extra: { remarks: marque } }));
        if (r.status === 200) demandes.push(r.json.order.reference);
      }
      check('3 demandes fictives créées', demandes.length === 3);

      dire('— Connexion par mot de passe seul (aal1)');
      const s1 = await connexion(admin.email, admin.mdp);
      check('connexion de l\'administrateur de test', !!s1);
      if (s1) {
        check('jeton aal1 après le mot de passe', charge(s1.access_token).aal === 'aal1', 'aal ' + charge(s1.access_token).aal);
        let r = await rest('rpc/is_admin', { method: 'POST', headers: { ...json, Authorization: 'Bearer ' + s1.access_token }, body: { p_min_role: 'vente' } });
        check('aal1 : is_admin = false', r.status === 200 && r.json === false, 'statut ' + r.status + ' ' + JSON.stringify(r.json));
        r = await rest('orders?select=order_number&order_number=eq.' + encodeURIComponent(demandes[0] || 'x'), avec(s1.access_token));
        check('aal1 : aucune commande visible', r.status === 200 && Array.isArray(r.json) && r.json.length === 0, 'statut ' + r.status);

        dire('— Double authentification réelle (TOTP)');
        r = await appel('/auth/v1/user', { headers: { ...apikey, Authorization: 'Bearer ' + s1.access_token } });
        const f = r.json && Array.isArray(r.json.factors) ? r.json.factors.find((x) => x.factor_type === 'totp' && x.status === 'verified') : null;
        check('facteur TOTP vérifié inscrit sur le compte', !!f, 'à inscrire une fois depuis administration.html');
        let s2 = null;
        if (f) {
          r = await appel('/auth/v1/factors/' + f.id + '/challenge', { method: 'POST', headers: { ...json, ...apikey, Authorization: 'Bearer ' + s1.access_token }, body: {} });
          const ch = r.json && r.json.id;
          r = await appel('/auth/v1/factors/' + f.id + '/verify', { method: 'POST', headers: { ...json, ...apikey, Authorization: 'Bearer ' + s1.access_token },
            body: { challenge_id: ch, code: String((Number(totp(admin.totp)) + 500000) % 1000000).padStart(6, '0') } });   // code faux certain
          check('code TOTP faux : refusé', r.status >= 400 && !(r.json && r.json.access_token), 'statut ' + r.status);
          r = await appel('/auth/v1/factors/' + f.id + '/challenge', { method: 'POST', headers: { ...json, ...apikey, Authorization: 'Bearer ' + s1.access_token }, body: {} });
          r = await appel('/auth/v1/factors/' + f.id + '/verify', { method: 'POST', headers: { ...json, ...apikey, Authorization: 'Bearer ' + s1.access_token },
            body: { challenge_id: r.json && r.json.id, code: totp(admin.totp) } });
          if (r.json && r.json.access_token) { jetons.push(r.json.access_token, r.json.refresh_token || ''); s2 = r.json; }
          check('code TOTP valide : session aal2', !!s2 && charge(s2.access_token).aal === 'aal2', 'statut ' + r.status);
        }
        if (s2) {
          const J = s2.access_token;
          r = await rest('rpc/is_admin', { method: 'POST', headers: { ...json, Authorization: 'Bearer ' + J }, body: { p_min_role: 'vente' } });
          check('aal2 : is_admin = true', r.status === 200 && r.json === true, 'statut ' + r.status);

          dire('— Liste paginée, filtres, recherche, compteurs (comme administration.html)');
          const COLS = 'id,order_number,status,created_at';
          const p1 = await rest('orders?select=' + COLS + '&is_availability_request=eq.true&order=created_at.desc,id.desc&limit=2', avec(J, { Prefer: 'count=exact' }));
          const total = Number(((p1.headers && p1.headers.get('content-range')) || '').split('/')[1]);
          check('page 1 (2 demandes) et total exact (Content-Range)', p1.status === 200 && p1.json.length === 2 && total >= 3, 'statut ' + p1.status + ', total ' + total);
          const der = p1.json && p1.json[1];
          const p2 = der ? await rest('orders?select=' + COLS + '&is_availability_request=eq.true&order=created_at.desc,id.desc&limit=2&or=' +
            encodeURIComponent('(created_at.lt."' + der.created_at + '",and(created_at.eq."' + der.created_at + '",id.lt.' + der.id + '))'), avec(J)) : { status: 0 };
          check('page 2 par curseur : aucune ligne de la page 1, ordre décroissant respecté',
            p2.status === 200 && p2.json.length >= 1 && !p2.json.some((x) => p1.json.some((y) => y.id === x.id))
            && p2.json.every((x) => x.created_at <= der.created_at), 'statut ' + p2.status);
          r = await rest('orders?select=' + COLS + '&order_number=ilike.' + encodeURIComponent('*' + demandes[0].slice(-6) + '*') + '&is_availability_request=eq.true', avec(J));
          check('recherche par référence côté serveur', r.status === 200 && r.json.some((x) => x.order_number === demandes[0]), 'statut ' + r.status);
          r = await rest('orders?select=id,order_number,status,remarks&remarks=eq.' + encodeURIComponent(marque), avec(J));
          const mine = Array.isArray(r.json) ? r.json : [];
          check('filtre « à vérifier » : les 3 demandes fictives', mine.length === 3 && mine.every((x) => x.status === 'a_verifier'), 'statut ' + r.status + ', ' + mine.length);
          r = await rest('orders?select=order_number,source_keys&limit=1', avec(J));
          check('aal2 : colonnes internes refusées aussi à l\'administration (42501)', refusColonne(r), 'statut ' + r.status);
          r = await rest('orders', { method: 'PATCH', headers: { ...json, Authorization: 'Bearer ' + J, Prefer: 'return=representation' }, body: { status: 'annulee' } });
          check('aal2 : aucune écriture directe du statut (PATCH orders refusé)', r.status >= 400 || (Array.isArray(r.json) && r.json.length === 0), 'statut ' + r.status);

          dire('— D11 : « Mon compte » de l\'administrateur (même session aal2)');
          const mcAdm = await monCompte(J);
          check('D11 administrateur aal2 : l\'administration lit les demandes des clients, « Mon compte » n\'en contient aucune',
            mine.length === 3 && mcAdm.status === 200 && Array.isArray(mcAdm.refs) && !demandes.some((d) => mcAdm.refs.includes(d)),
            'statut ' + mcAdm.status + ', ' + (mcAdm.refs ? mcAdm.refs.length : '?') + ' commande(s) dans « Mon compte »');
          const rlsAdm = await lisibles(J);
          check('D11 administrateur aal2 : « Mon compte » ⊂ commandes lisibles, et strictement moins (la RLS lui ouvre toute la boutique)',
            Array.isArray(rlsAdm) && Array.isArray(mcAdm.refs) && mcAdm.refs.every((x) => rlsAdm.includes(x)) && rlsAdm.length > mcAdm.refs.length,
            (mcAdm.refs ? mcAdm.refs.length : '?') + ' / ' + (rlsAdm ? rlsAdm.length : '?'));
          if (!mcAdm.fiche) check('D11 compte sans fiche client : « Mon compte » vide', Array.isArray(mcAdm.refs) && mcAdm.refs.length === 0);
          else noter('NON TESTÉ', 'D11 compte sans fiche client', 'le compte administrateur de test a déjà une fiche client (il a commandé)');

          const id = (ref) => (mine.find((x) => x.order_number === ref) || {}).id;
          const rpc = (f, body, jeton = J) => rest('rpc/' + f, { method: 'POST', headers: { ...json, Authorization: 'Bearer ' + jeton }, body });
          const statutDe = async (oid) => { const x = await rest('orders?select=status&id=eq.' + encodeURIComponent(oid || 'x'), avec(J)); return Array.isArray(x.json) && x.json[0] ? x.json[0].status : null; };

          dire('— D12 : accès refusés (aal1, fonctions internes)');
          r = await rpc('admin_set_order_status', { p_order: id(demandes[2]), p_to: 'annulee', p_note: 'TEST I7 — aal1' }, s1.access_token);
          check('D12 aal1 : admin_set_order_status refusée', r.status >= 400, 'statut ' + r.status);
          r = await rpc('admin_accept_availability_request', { p_order: id(demandes[2]) }, s1.access_token);
          check('D12 aal1 : admin_accept_availability_request refusée', r.status >= 400, 'statut ' + r.status);
          for (const [f, corps] of [['_admin_set_order_status', { p_order: id(demandes[2]), p_to: 'annulee', p_note: 'TEST I7 — interne' }],
            ['_admin_accept_availability_request', { p_order: id(demandes[2]) }], ['_admin_set_delivery_fee', { p_order: id(demandes[2]), p_fee: 1 }]]) {
            r = await rpc(f, corps);
            check('D12 administrateur aal2 : fonction interne ' + f + ' refusée', r.status >= 400, 'statut ' + r.status + (r.json && r.json.code ? ' ' + r.json.code : ''));
          }
          r = await rest('orders?select=order_number,_admin_order_result&limit=1', avec(J));
          check('D12 administrateur aal2 : _admin_order_result inutilisable (ni fonction ni champ calculé)', r.status >= 400, 'statut ' + r.status);
          check('D12 : la demande visée est restée « à vérifier »', await statutDe(id(demandes[2])) === 'a_verifier');

          dire('— Acceptation et annulation (demandes fictives de cette étape seulement)');
          r = await rpc('admin_accept_availability_request', { p_order: id(demandes[0]) });
          check('acceptation : commande en attente, réservation atomique', r.status === 200 && r.json && r.json.status === 'en_attente', 'statut ' + r.status);
          check('D12 acceptation : réponse limitée aux 14 champs prévus', reponseReduite(r.json), detailCles(r));
          check('D12 acceptation : aucune colonne interne ni donnée client dans la réponse', sansInterne(r.json), detailCles(r));
          r = await rpc('admin_accept_availability_request', { p_order: id(demandes[0]) });
          check('deuxième acceptation : refusée (transition interdite)', r.status >= 400, 'statut ' + r.status);
          r = await rpc('admin_set_order_status', { p_order: id(demandes[1]), p_to: 'annulee', p_note: 'TEST I7 — annulation de test' });
          check('annulation avec motif', r.status === 200 && r.json && r.json.status === 'annulee' && r.json.cancel_reason === 'TEST I7 — annulation de test', 'statut ' + r.status);
          check('D12 annulation : réponse limitée aux 14 champs prévus, sans colonne interne', reponseReduite(r.json) && sansInterne(r.json), detailCles(r));
          r = await rpc('admin_accept_availability_request', { p_order: id(demandes[1]) });
          check('acceptation d\'une demande annulée : refusée', r.status >= 400, 'statut ' + r.status);
          for (const ref of [demandes[0], demandes[2]]) await rpc('admin_set_order_status', { p_order: id(ref), p_to: 'annulee', p_note: 'TEST I7 — nettoyage' });

          dire('— D12 : frais de livraison d\'une commande FICTIVE « sur devis » (zone CEDEAO)');
          r = await creer(commande({ extra: { remarks: marque + ' devis',
            delivery: { city: 'Autre pays de la CEDEAO', district: 'Quartier test', address: 'Adresse de test 12' } } }));
          const refDevis = r.json && r.json.order && r.json.order.reference;
          check('commande fictive sur devis : « à chiffrer »', r.status === 200 && r.json.order.status === 'a_chiffrer', 'statut ' + r.status);
          const dv = await rest('orders?select=id,subtotal_xof&order_number=eq.' + encodeURIComponent(refDevis || 'x'), avec(J));
          const devis = Array.isArray(dv.json) && dv.json[0] ? dv.json[0] : {};
          r = await rpc('admin_set_delivery_fee', { p_order: devis.id, p_fee: 15000 });
          check('D12 frais de livraison : en attente, total recalculé', r.status === 200 && r.json && r.json.status === 'en_attente'
            && r.json.delivery_fee_xof === 15000 && r.json.total_xof === devis.subtotal_xof + 15000, 'statut ' + r.status);
          check('D12 frais de livraison : réponse limitée aux 14 champs prévus, sans colonne interne', reponseReduite(r.json) && sansInterne(r.json), detailCles(r));
          r = await rpc('admin_set_delivery_fee', { p_order: devis.id, p_fee: -1 });
          check('D12 frais négatifs : refusés', r.status >= 400, 'statut ' + r.status);
          r = await rpc('admin_set_order_status', { p_order: devis.id, p_to: 'annulee', p_note: 'TEST I7 — nettoyage' });
          check('commande fictive sur devis annulée (nettoyage)', r.status === 200 && r.json && r.json.status === 'annulee' && reponseReduite(r.json), detailCles(r));

          r = await rest('orders?select=status&remarks=eq.' + encodeURIComponent(marque), avec(J));
          check('nettoyage : les 3 demandes fictives annulées (stock libéré)', Array.isArray(r.json) && r.json.length === 3 && r.json.every((x) => x.status === 'annulee'), 'statut ' + r.status);
          check('stock du format de test de nouveau « disponible »', await disponibilite(SKU_DEMANDE) === 'disponible');

          dire('— Réponse perdue (erreur réseau) puis nouvel essai');
          const m2 = 'TEST I7 reseau ' + randomUUID().slice(0, 8);
          const corps = commande({ extra: { remarks: m2 } });
          const perdu = await appel('/functions/v1/create-order', { method: 'POST', timeout: 1, body: corps,
            headers: { ...json, Origin: origine, ...apikey } });
          r = await creer(corps);
          const nb = await rest('orders?select=order_number&remarks=eq.' + encodeURIComponent(m2), avec(J));
          check('envoi interrompu (statut ' + perdu.status + ') puis nouvel essai avec la même clé : une seule commande',
            r.status === 200 && Array.isArray(nb.json) && nb.json.length === 1 && nb.json[0].order_number === r.json.order.reference, 'commandes ' + (nb.json || []).length);

          dire('— Nettoyage : demandes fictives « TEST I7 » encore à vérifier (étape protection, essais précédents)');
          r = await rest('orders?select=id&status=eq.a_verifier&remarks=like.' + encodeURIComponent('TEST I7*'), avec(J));
          let annulees = 0;
          for (const x of Array.isArray(r.json) ? r.json : []) {
            const a = await rpc('admin_set_order_status', { p_order: x.id, p_to: 'annulee', p_note: 'TEST I7 — nettoyage' });
            if (a.status === 200) annulees++;
          }
          check('demandes fictives restantes annulées (' + annulees + ')', Array.isArray(r.json) && annulees === r.json.length, 'statut ' + r.status);

          dire('— Fin de session');
          r = await appel('/auth/v1/logout', { method: 'POST', headers: { ...apikey, Authorization: 'Bearer ' + J } });
          check('déconnexion', r.status === 204 || r.status === 200, 'statut ' + r.status);
          r = await appel('/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { ...json, ...apikey, Authorization: 'Bearer ' + PUB }, body: { refresh_token: s2.refresh_token } });
          check('session terminée : renouvellement refusé', r.status >= 400 && !(r.json && r.json.access_token), 'statut ' + r.status);
        }
      }
    }
  }

  if (etape === 'expiration') {
    dire('— Expiration des réservations (pg_cron)');
    const d = await disponibilite(SKU_EXPIRATION);
    check('AMBER-OUD de nouveau disponible : réservations expirées libérées', d === 'disponible', 'disponibilité : ' + d);
    noter('NON TESTÉ', 'exécutions pg_cron et mouvements de libération', 'à lire avec controles_apres_tests.sql (SQL Editor)');
  }

  dire(`\n${res.reussis} réussi(s), ${res.echecs} échec(s), ${res.nonTestes} non testé(s), ${res.observes} observé(s).`);
  return res;
}

const principal = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (principal) {
  const i = process.argv.indexOf('--etape');
  const etape = i > 0 ? process.argv[i + 1] : '';
  try {
    for (const k of Object.keys(process.env)) {
      if (/^AURA_/.test(k) && k !== 'AURA_TEST_SECRET_KEY' && estSecret(process.env[k])) throw new ErreurCible(k + ' contient une clé SECRÈTE : refusé');
    }
    const r = await executer({ etape });
    process.exit(r.echecs ? 1 : 0);
  } catch (e) {
    if (e instanceof ErreurCible) { console.error('REFUS : ' + e.message); process.exit(2); }
    console.error('Arrêt : ' + (e && e.name ? e.name : 'erreur'));
    process.exit(1);
  }
}
