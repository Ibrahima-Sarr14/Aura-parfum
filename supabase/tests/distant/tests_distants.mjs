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

   Variables (jamais affichées ; voir cible.mjs) :
     AURA_PROJET_TEST, AURA_TEST_SUPABASE_URL, AURA_TEST_PUBLISHABLE_KEY
     AURA_TEST_CONFIRMER                    (étape ecriture)
     AURA_TEST_ORIGINE                      origine autorisée par ORDER_ALLOWED_ORIGINS
                                            (défaut http://127.0.0.1:8790)
     AURA_TEST_COMPTE_A_EMAIL / _MOT_DE_PASSE, AURA_TEST_COMPTE_B_EMAIL / _MOT_DE_PASSE
                                            comptes de test créés par le propriétaire
                                            (facultatifs : sinon tests « NON TESTÉ »)
     AURA_TEST_SECRET_KEY                   facultative : seulement pour vérifier que
                                            la plateforme REFUSE une clé secrète venant
                                            d'un navigateur ; jamais affichée
     AURA_PROJET_PRODUCTION                 facultative : ref de production, toujours refusée

   Aucune requête ne part ailleurs que vers https://<ref>.supabase.co.
   ========================================================================= */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireCible, confirmationEcriture, ErreurCible, masquer, estSecret } from './cible.mjs';

export const SKU_LIBRE = 'XERJOFF-NAXOS-100';                       // non suivi
export const SKU_EPUISE = 'MFK-GRAND-SOIR-70';                      // 0 unité
export const SKU_DERNIERE = 'MFK-BACCARAT-ROUGE-540-EXTRAIT-70';    // 1 unité
export const SKU_EXPIRATION = 'ALHARAMAIN-AMBER-OUD-DUBAI-NIGHT-75'; // 3 unités
export const ETAPES = ['lecture', 'ecriture', 'expiration'];
const REMARQUE = 'TEST I7 — commande fictive, ne pas traiter';
const TABLES_PRIVEES = ['orders', 'order_items', 'order_status_history', 'customers', 'inventory', 'stock_movements',
  'stock_reservations', 'stock_settings', 'admin_users', 'order_rate_limits', 'variant_price_history'];
const RPC_INTERDITES = ['place_order', 'create_order_checked', 'release_expired_reservations', '_apply_stock_movement',
  '_reserve_line', '_expire_reservations'];

const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
export const jwtFalsifie = (role, sub) => 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' +
  b64u({ role, sub, aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, iss: 'kit-i7' }) + '.' +
  Buffer.from('signature-fausse-' + randomUUID()).toString('base64url');
const telephone = () => '77' + String(Math.floor(Math.random() * 1e7)).padStart(7, '0');

export async function executer({ env = process.env, etape, fetch: fetchFn = globalThis.fetch, journal = console.log } = {}) {
  if (!ETAPES.includes(etape)) throw new ErreurCible('étape inconnue : --etape ' + ETAPES.join(' | '));
  const cible = lireCible(env);
  if (cible.mode !== 'test') throw new ErreurCible('aucune cible déclarée : AURA_PROJET_TEST, AURA_TEST_SUPABASE_URL et AURA_TEST_PUBLISHABLE_KEY sont obligatoires');
  if (etape === 'ecriture' && !confirmationEcriture(env, cible.ref)) {
    throw new ErreurCible('étape ecriture : confirmation absente ou incorrecte. Définir AURA_TEST_CONFIRMER=projet-de-test-<ref du projet de test>');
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

  const PUB = cible.cle;
  const sensibles = [PUB, secretBrut, ...Object.values(comptes).flatMap((c) => [c.mdp])];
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

  dire('Kit I7 — projet de test ' + cible.ref + ' — étape ' + etape + (etape === 'ecriture' ? ' (écritures confirmées)' : ' (aucune écriture)'));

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
    r = await creer(commande({ items: [{ sku: SKU_EXPIRATION, qty: 3 }] }));
    check('3 unités réservées (AMBER-OUD), échéance renvoyée', r.status === 200 && !!r.json.order.reservation_expires_at, 'statut ' + r.status);
    check('AMBER-OUD affiché épuisé après réservation', await disponibilite(SKU_EXPIRATION) === 'epuise');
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
