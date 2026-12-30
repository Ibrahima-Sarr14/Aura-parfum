/* =========================================================================
   verif_kit.mjs — Vérifie le kit I7 SANS AUCUN RÉSEAU, avec des valeurs
   FICTIVES : protections de cible, faux Supabase en mémoire (correct puis
   défectueux : le kit doit signaler chaque défaut), scripts SQL sur une
   base locale (PGlite ou PostgreSQL, comme run_local.mjs).
     node supabase/tests/distant/verif_kit.mjs
     PGLITE_DIR=<dossier contenant node_modules/@electric-sql/pglite> node …   (partie SQL)
   Ce banc NE PROUVE RIEN sur le vrai Supabase : il prouve que le kit refuse
   les mauvaises cibles et sait reconnaître une réponse correcte ou fautive.
   ========================================================================= */
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executer, SKU_LIBRE, SKU_EPUISE, SKU_DERNIERE, SKU_EXPIRATION } from './tests_distants.mjs';
import { ErreurCible } from './cible.mjs';

const ICI = dirname(fileURLToPath(import.meta.url));
const RACINE = resolve(ICI, '..', '..', '..');
const REF = 'abcdefghijklmnopqrst';
const PUB = 'sb_publishable_FICTIF0000kit0000cle';
const SECRET = 'sb_' + 'secret_' + 'FICTIF0000kit0000cle';
const MDP = { A: 'mdp-fictif-compte-A-123', B: 'mdp-fictif-compte-B-456' };
const BASE = { AURA_PROJET_TEST: REF, AURA_TEST_SUPABASE_URL: 'https://' + REF + '.supabase.co', AURA_TEST_PUBLISHABLE_KEY: PUB };
const COMPLET = { ...BASE, AURA_TEST_CONFIRMER: 'projet-de-test-' + REF, AURA_TEST_SECRET_KEY: SECRET,
  AURA_TEST_COMPTE_A_EMAIL: 'a@exemple.test', AURA_TEST_COMPTE_A_MOT_DE_PASSE: MDP.A,
  AURA_TEST_COMPTE_B_EMAIL: 'b@exemple.test', AURA_TEST_COMPTE_B_MOT_DE_PASSE: MDP.B };

let ok = 0, ko = 0;
const check = (label, cond, detail = '') => {
  if (cond) { ok++; console.log('  RÉUSSI  ' + label); } else { ko++; console.log('  ÉCHEC   ' + label + (detail ? '  [' + detail + ']' : '')); }
};
const refus = async (env, etape = 'lecture') => {
  try { await executer({ env, etape, fetch: () => { throw new Error('réseau interdit'); }, journal: () => {} }); return null; } catch (e) { return e; }
};

/* ---------- Faux Supabase en mémoire (aucun socket) ----------------------- */
function fauxSupabase(defauts = {}) {
  const prix = { [SKU_LIBRE]: 157500, [SKU_EPUISE]: 154000, [SKU_DERNIERE]: 259000, [SKU_EXPIRATION]: 46000 };
  const stock = { [SKU_EPUISE]: 0, [SKU_DERNIERE]: 1, [SKU_EXPIRATION]: 4 };      // suivis (preparer.sql)
  const reserve = { [SKU_EPUISE]: 0, [SKU_DERNIERE]: 0, [SKU_EXPIRATION]: 0 };
  const cles = new Map(), commandes = [], parTel = {}, sessions = new Map(), urls = [];
  let n = 0;
  const comptes = { 'a@exemple.test': { id: 'uA', mdp: MDP.A }, 'b@exemple.test': { id: 'uB', mdp: MDP.B } };
  const rep = (status, corps, h = {}) => new Response(status === 204 ? null : JSON.stringify(corps ?? {}),
    { status, headers: { 'content-type': 'application/json', 'sb-project-ref': defauts.autreProjet ? 'zzzzzzzzzzzzzzzzzzzz' : REF, ...h } });
  const dispo = (sku) => !(sku in stock) ? 'non_suivi' : stock[sku] - reserve[sku] <= 0 ? 'epuise' : stock[sku] - reserve[sku] <= 2 ? 'stock_limite' : 'disponible';
  const fetch = async (url, init = {}) => {
    urls.push(url);
    const u = new URL(url); const m = init.method || 'GET'; const h = init.headers || {};
    const corps = init.body ? JSON.parse(init.body) : null;
    const bearer = (h.Authorization || '').replace(/^Bearer /, '');
    const user = sessions.get(bearer) || null;
    const invite = !bearer || bearer === PUB;
    const p = u.pathname;
    if (p === '/functions/v1/create-order') {
      const o = h.Origin;
      if (m === 'OPTIONS') return rep(o === 'http://127.0.0.1:8790' ? 204 : 403);
      if (m !== 'POST') return rep(405, { ok: false, error: 'methode_interdite' });
      if (o && o !== 'http://127.0.0.1:8790') return rep(403, { ok: false, error: 'origine_refusee' });
      if (h.apikey !== PUB) return rep(401, {});
      if (!invite && !user && !defauts.jwtFalsifieAccepte) return rep(401, { ok: false, error: 'session_expiree' });
      const it = corps.items || [];
      if (it.some((x) => x.qty < 1 || x.qty > 10)) return rep(400, { ok: false, error: 'quantite_invalide' });
      const empreinte = JSON.stringify(it.map((x) => [x.sku, x.qty]));
      const deja = cles.get(corps.idempotency_key);
      if (deja && !defauts.doublons) return deja.h === empreinte ? rep(200, { ok: true, order: { ...deja.o, replay: true } }) : rep(409, { ok: false, error: 'idempotence_conflit' });
      if (it.some((x) => !(x.sku in prix))) return rep(409, { ok: false, error: 'article_indisponible' });
      if (it.some((x) => x.sku in stock && stock[x.sku] - reserve[x.sku] < x.qty)) return rep(409, { ok: false, error: 'stock_insuffisant' });
      const tel = corps.customer.phone; parTel[tel] = (parTel[tel] || 0) + 1;
      if (parTel[tel] > 6) return rep(429, { ok: false, error: 'trop_de_commandes' });
      // Plafond par format (migration 11) : les commandes non confirmées tiennent au plus 50 % (au moins 1).
      const reporte = it.some((x) => x.sku in stock && reserve[x.sku] + x.qty > Math.max(1, Math.floor(stock[x.sku] / 2)));
      if (!reporte) for (const x of it) if (x.sku in stock) reserve[x.sku] += x.qty;
      const items = it.map((x) => ({ sku: x.sku, quantity: x.qty, unit_price_xof: defauts.prixClient && x.unit_price_xof ? x.unit_price_xof : prix[x.sku] }));
      const sub = items.reduce((s, x) => s + x.unit_price_xof * x.quantity, 0);
      const order = { reference: 'AUR-2026-' + String(++n).padStart(6, '0'), status: reporte ? 'a_verifier' : 'en_attente', replay: false,
        kind: reporte ? 'demande_disponibilite' : 'commande',
        status_message: reporte ? 'Demande de disponibilité enregistrée. Ce n\'est pas encore une commande confirmée.' : 'Commande enregistrée.', subtotal_xof: sub, delivery_fee_xof: 3000,
        total_xof: defauts.prixClient && corps.total_xof ? corps.total_xof : sub + 3000, items,
        stock_confirmation_pending: reporte,
        reservation_expires_at: !reporte && it.some((x) => x.sku in stock) ? new Date(Date.now() + 48 * 3600e3).toISOString() : null };
      cles.set(corps.idempotency_key, { h: empreinte, o: order }); commandes.push({ ...order, owner: user && user.id, res: reporte ? [] : it.filter((x) => x.sku in stock) });
      return rep(200, { ok: true, order });
    }
    if (p.startsWith('/auth/v1/')) {
      if (h.apikey !== PUB) return rep(401, { message: 'Invalid API key' });
      if (p === '/auth/v1/settings') return rep(200, { external: { email: true }, disable_signup: false });
      if (p === '/auth/v1/signup') return defauts.anonyme ? (() => { const t = 'jeton-anon'; sessions.set(t, { id: 'anon' }); return rep(200, { access_token: t }); })() : rep(422, { msg: 'Anonymous sign-ins are disabled' });
      if (p === '/auth/v1/token') {
        const g = u.searchParams.get('grant_type');
        let id = null;
        if (g === 'password') { const c = comptes[corps.email]; if (c && c.mdp === corps.password) id = c.id; }
        if (g === 'refresh_token') { const s = sessions.get('r:' + corps.refresh_token); if (s) id = s.id; }
        if (!id) return rep(400, { error: 'invalid_grant' });
        const at = 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role: 'authenticated', sub: id, n: ++n })).toString('base64url') + '.sig';
        const rt = 'rt' + n; sessions.set(at, { id }); sessions.set('r:' + rt, { id });
        return rep(200, { access_token: at, refresh_token: rt });
      }
      if (p === '/auth/v1/logout') { sessions.delete(bearer); return rep(204); }
      return rep(404, {});
    }
    if (p.startsWith('/rest/v1/')) {
      const ua = h['User-Agent'] || '';
      if (h.apikey === SECRET) return /Mozilla/.test(ua) && !defauts.secretNavigateur ? rep(401, { message: 'Forbidden use of secret API key in browser' }) : rep(200, []);
      if (h.apikey !== PUB) return rep(401, { message: 'No API key found in request' });
      if (bearer && bearer !== PUB && !user) return rep(401, { code: 'PGRST301' });
      const t = p.slice('/rest/v1/'.length);
      if (t.startsWith('rpc/')) {
        if (t === 'rpc/variant_availability') return rep(200, Object.keys(prix).map((s) => ({ variant_id: 'v-' + s, availability: dispo(s) })));
        return defauts.rpcOuverte && t === 'rpc/place_order' ? rep(200, {}) : rep(user ? 403 : 401, { code: '42501' });
      }
      if (m !== 'GET') return defauts.prixModifiable && t.startsWith('product_variants') ? rep(200, [{ price_xof: 1 }]) : rep(user ? 403 : 401, { code: '42501' });
      if (t === 'products') return rep(200, [{ id: 'p1' }]);
      if (t === 'product_variants') {
        const sku = (u.searchParams.get('sku') || '').replace(/^eq\./, '');
        return rep(200, sku in prix ? [u.searchParams.get('select') === 'id' ? { id: 'v-' + sku } : { price_xof: prix[sku], promo_xof: null }] : []);
      }
      if (t === 'orders') {
        if (!user) return defauts.fuiteRls ? rep(200, commandes.map((c) => ({ order_number: c.reference }))) : rep(401, { code: '42501' });
        const num = (u.searchParams.get('order_number') || '').replace(/^eq\./, '');
        return rep(200, commandes.filter((c) => (defauts.fuiteRls || c.owner === user.id) && (!num || c.reference === num)).map((c) => ({ order_number: c.reference })));
      }
      return rep(user ? 200 : 401, user ? [] : { code: '42501' });
    }
    return rep(404, {});
  };
  return { fetch, urls, expirer: () => { for (const k of Object.keys(reserve)) reserve[k] = 0; } };
}

async function lancer(defauts, etapes = ['lecture', 'ecriture', 'expiration']) {
  const f = fauxSupabase(defauts); const sortie = []; const res = {};
  for (const e of etapes) {
    if (e === 'expiration') f.expirer();                     // pg_cron simulé
    res[e] = await executer({ env: COMPLET, etape: e, fetch: f.fetch, journal: (m) => sortie.push(m) });
  }
  const echecs = Object.values(res).flatMap((r) => r.lignes.filter((l) => l.etat === 'ÉCHEC').map((l) => l.label));
  return { f, sortie: sortie.join('\n'), res, echecs };
}

console.log('— Protections de cible (aucune requête)');
check('aucune variable : refus', (await refus({})) instanceof ErreurCible);
check('étape inconnue : refus', (await refus(BASE, 'tout')) instanceof ErreurCible);
check('URL d\'un autre projet : refus', (await refus({ ...BASE, AURA_TEST_SUPABASE_URL: 'https://autreprojet00000000000.supabase.co' })) instanceof ErreurCible);
check('projet déclaré = production : refus', (await refus({ ...BASE, AURA_PROJET_PRODUCTION: REF })) instanceof ErreurCible);
check('clé secrète à la place de la publishable : refus', (await refus({ ...BASE, AURA_TEST_PUBLISHABLE_KEY: SECRET })) instanceof ErreurCible);
check('étape ecriture sans confirmation : refus', (await refus(BASE, 'ecriture')) instanceof ErreurCible);
check('confirmation d\'un autre projet : refus', (await refus({ ...BASE, AURA_TEST_CONFIRMER: 'projet-de-test-autreprojet00000000000' }, 'ecriture')) instanceof ErreurCible);
check('confirmation approximative : refus', (await refus({ ...BASE, AURA_TEST_CONFIRMER: 'oui' }, 'ecriture')) instanceof ErreurCible);
check('AURA_TEST_SECRET_KEY au mauvais format : refus', (await refus({ ...BASE, AURA_TEST_SECRET_KEY: 'abc' })) instanceof ErreurCible);
check('origine de test étrangère : refus', (await refus({ ...BASE, AURA_TEST_ORIGINE: 'https://attaquant.example' })) instanceof ErreurCible);
const e1 = await refus({ ...BASE, AURA_TEST_PUBLISHABLE_KEY: SECRET });
check('message de refus sans la valeur secrète', e1 && !e1.message.includes(SECRET));

console.log('— Commande en ligne (refus avant tout réseau)');
const cli = (env, etape) => new Promise((ok) => {
  const p = spawn(process.execPath, [join(ICI, 'tests_distants.mjs'), '--etape', etape], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { out += c; });
  p.on('exit', (code) => ok({ code, out })); setTimeout(() => p.kill(), 8000);
});
let r = await cli({}, 'lecture');
check('sans variable : code 2, « REFUS »', r.code === 2 && r.out.includes('REFUS'), 'code ' + r.code);
r = await cli(BASE, 'ecriture');
check('ecriture sans confirmation : code 2', r.code === 2 && r.out.includes('confirmation'), 'code ' + r.code);
r = await cli({ ...BASE, AURA_TEST_COMPTE_A_MOT_DE_PASSE: SECRET }, 'lecture');
check('clé secrète glissée dans une autre variable AURA_ : code 2, valeur non affichée', r.code === 2 && !r.out.includes(SECRET), 'code ' + r.code);

console.log('— Faux Supabase correct : le kit conclut sans échec');
const bon = await lancer({});
check('0 échec sur les trois étapes', bon.echecs.length === 0, bon.echecs.join(' | '));
check('tests réussis : lecture ' + bon.res.lecture.reussis + ', écriture ' + bon.res.ecriture.reussis + ', expiration ' + bon.res.expiration.reussis,
  bon.res.lecture.reussis >= 30 && bon.res.ecriture.reussis >= 30 && bon.res.expiration.reussis === 1);
check('chaque requête vise uniquement https://<ref>.supabase.co/', bon.f.urls.length > 50 && bon.f.urls.every((u) => u.startsWith('https://' + REF + '.supabase.co/')), bon.f.urls.length + ' requêtes');
check('journal sans clé publishable, clé secrète, mot de passe ni jeton',
  ![PUB, SECRET, MDP.A, MDP.B, 'eyJhbGciOiJIUzI1NiJ9.'].some((v) => bon.sortie.includes(v)));
check('comportements de passerelle relevés (OBSERVÉ)', bon.res.lecture.observes === 3);

console.log('— Faux Supabase défectueux : chaque défaut est signalé');
for (const [defaut, attendu] of [
  ['jwtFalsifieAccepte', 'JWT falsifié : 401'], ['prixClient', 'prix falsifié ignoré'], ['fuiteRls', 'compte B ne voit pas la commande de A'],
  ['doublons', 'même clé ×5 en parallèle : une seule commande'], ['anonyme', 'inscription anonyme désactivée'],
  ['secretNavigateur', 'clé secrète envoyée comme par un navigateur'], ['rpcOuverte', 'place_order inaccessible'],
  ['prixModifiable', 'modification d\'un prix refusée'],
]) {
  const x = await lancer({ [defaut]: true });
  check('défaut « ' + defaut + ' » détecté', x.echecs.some((l) => l.includes(attendu)), x.echecs.join(' | ') || 'aucun échec signalé');
}
{
  const f = fauxSupabase({ autreProjet: true });
  let e = null; try { await executer({ env: COMPLET, etape: 'lecture', fetch: f.fetch, journal: () => {} }); } catch (x) { e = x; }
  check('réponse d\'un autre projet (en-tête sb-project-ref) : arrêt immédiat', e instanceof ErreurCible && f.urls.length === 1);
}
{
  const f = fauxSupabase({}); const sortie = [];
  await executer({ env: COMPLET, etape: 'ecriture', fetch: f.fetch, journal: (m) => sortie.push(m) });
  const x = await executer({ env: COMPLET, etape: 'expiration', fetch: f.fetch, journal: () => {} });
  check('expiration non passée (pg_cron absent) : signalée', x.echecs === 1);
}

console.log('— Contenu du kit');
const fichiers = readdirSync(ICI).filter((f) => /\.(sql|mjs|md)$/.test(f) && f !== 'verif_kit.mjs');
const interdit = /\b(drop\s+(table|schema|database)|truncate\b|delete\s+from|db\s+reset|disable\s+row\s+level|alter\s+table\s+\S+\s+(disable|no\s+force)|grant\s+.*\bto\s+(anon|authenticated))/i;
for (const f of fichiers.filter((f) => f.endsWith('.sql') || f.endsWith('.mjs'))) {
  const t = readFileSync(join(ICI, f), 'utf8').split('\n').filter((l) => !/^\s*(--|\/\/|\*)/.test(l)).join('\n');
  check(f + ' : aucune suppression, réinitialisation ni ouverture de droits', !interdit.test(t), (t.match(interdit) || [''])[0]);
}
const py = spawn('python', ['-I', join(RACINE, 'tools', 'secrets_publics.py')], { cwd: RACINE });
let pyOut = ''; py.stdout.on('data', (c) => { pyOut += c; }); py.stderr.on('data', (c) => { pyOut += c; });
const pyCode = await new Promise((ok) => py.on('exit', ok));
check('détecteur de secrets du dépôt : aucun secret (kit et serveur inclus)', pyCode === 0, pyOut.trim().split('\n').slice(-2).join(' '));
{
  // D11 : le kit reproduit la requête de « Mon compte » ; si api.js change, ce contrôle le signale.
  const api = readFileSync(join(RACINE, 'assets', 'js', 'api.js'), 'utf8');
  const fn = (api.match(/remoteOrders:\s*async function[\s\S]*?\n    \},/) || [''])[0];
  const kit = readFileSync(join(ICI, 'tests_distants.mjs'), 'utf8');
  check('D11 : « Mon compte » de api.js = fiche du compte connecté puis ses commandes (requête reproduite par le kit)',
    /from\('customers'\)\.select\('id'\)\.eq\('auth_user_id', user\.id\)/.test(fn) && /\.eq\('customer_id', c\.data\.id\)/.test(fn) && /!c\.data/.test(fn)
    && kit.includes("'customers?select=id&auth_user_id=eq.'") && kit.includes("'orders?select=order_number&customer_id=eq.'"), fn ? '' : 'remoteOrders introuvable');
}

console.log('— Scripts SQL sur une base locale (PGlite / PostgreSQL local, schéma Auth imité)');
if (!process.env.PGLITE_DIR && !process.env.PG_URL) {
  console.log('  NON TESTÉ  PGLITE_DIR ou PG_URL non fourni');
} else {
  const { openDb, prepare } = await import('../run_local.mjs');
  const db = await openDb();
  const log = console.log; console.log = () => {}; await prepare(db); console.log = log;
  const prep = readFileSync(join(ICI, 'preparer.sql'), 'utf8');
  const avec = (ref, conf) => prep.replace('REMPLACER_PAR_LA_REF_DU_PROJET_DE_TEST', ref).replace('REMPLACER_PAR_projet-de-test-<ref>', conf);
  const essai = async (sql) => { try { await db.exec(sql); return null; } catch (e) { try { await db.exec('rollback'); } catch { /* */ } return e.message; } };
  const etat = async () => Object.fromEntries((await db.query(`select v.sku, i.is_tracked, i.on_hand, i.reserved from public.product_variants v join public.inventory i on i.variant_id = v.id
    where v.sku in ($1, $2, $3, $4)`, [SKU_LIBRE, SKU_EPUISE, SKU_DERNIERE, SKU_EXPIRATION])).rows.map((x) => [x.sku, x]));
  const avant = await etat();
  let m = await essai(prep);
  check('preparer.sql non adapté : refus, rien de modifié', /REFUS/.test(m || '') && JSON.stringify(await etat()) === JSON.stringify(avant), m);
  m = await essai(avec(REF, 'projet-de-test-autreprojet00000000000'));
  check('confirmation qui ne correspond pas : refus', /REFUS/.test(m || ''), m);
  m = await essai(avec(REF, 'projet-de-test-' + REF));
  const e = await etat();
  check('preparer.sql adapté : exécuté', m === null, m);
  check('stocks fictifs : 0 / 1 / 4, NAXOS non suivi', e[SKU_EPUISE].on_hand === 0 && e[SKU_EPUISE].is_tracked && e[SKU_DERNIERE].on_hand === 1
    && e[SKU_EXPIRATION].on_hand === 4 && !e[SKU_LIBRE].is_tracked, JSON.stringify(e));
  const prixAvant = (await db.query('select sku, price_xof, promo_xof from public.product_variants order by sku')).rows;
  m = await essai(avec(REF, 'projet-de-test-' + REF));
  check('ré-exécution : même résultat (idempotent)', m === null && JSON.stringify(await etat()) === JSON.stringify(e), m);
  check('aucun prix modifié', JSON.stringify((await db.query('select sku, price_xof, promo_xof from public.product_variants order by sku')).rows) === JSON.stringify(prixAvant));
  m = await essai(avec('autreprojet00000000000'.slice(0, 20), 'projet-de-test-' + 'autreprojet00000000000'.slice(0, 20)));
  check('marqueur d\'un autre projet : refus', /REFUS.*marqueur/.test(m || ''), m);
  const grants = (await db.query(`select has_schema_privilege('anon', 'aura_test', 'USAGE') a, has_schema_privilege('authenticated', 'aura_test', 'USAGE') b,
    has_function_privilege('anon', 'aura_test.etat()', 'EXECUTE') c`)).rows[0];
  check('schéma aura_test inaccessible au site', !grants.a && !grants.b && !grants.c, JSON.stringify(grants));

  // Commandes de test passées comme le ferait create-order (service_role), puis vieillissement et libération.
  const passer = (cle, sku, q, remarque) => db.query(`select public.create_order_checked($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, 'wave', $5, null, array[]::text[]) r`,
    [cle, JSON.stringify([{ sku, qty: q }]), JSON.stringify({ full_name: 'Client Test', phone: '770000001', email: 'c@exemple.test' }),
     JSON.stringify({ city: 'Dakar', district: 'Q', address: 'Adresse 1' }), remarque]);
  await passer('11111111-1111-4111-8111-111111111111', SKU_EXPIRATION, 2, 'TEST I7 — commande fictive');   // 2 sur 4 : réservées (plafond 50 %)
  await passer('22222222-2222-4222-8222-222222222222', SKU_LIBRE, 1, 'TEST I7 — commande fictive');
  const v = (await db.query('select aura_test.vieillir_reservations() n')).rows[0].n;
  const l = (await db.query('select public.release_expired_reservations() n')).rows[0].n;
  check('vieillir_reservations + libération : réservation de test expirée et libérée', v === 1 && l === 1, `vieillies ${v}, libérées ${l}`);
  const c = (await db.query(readFileSync(join(ICI, 'controles_apres_tests.sql'), 'utf8'))).rows;
  const parEtat = (s) => c.filter((x) => x.resultat === s).map((x) => x.ordre);
  check('controles_apres_tests.sql : 1 à 15 OK', c.length === 18 && c.slice(0, 15).every((x) => x.resultat === 'OK'), c.filter((x) => x.resultat !== 'OK').map((x) => x.ordre + ' ' + x.resultat + ' ' + x.detail).join(' | '));
  check('controles_apres_tests.sql : pg_cron (16 à 18) NON TESTÉ sans l\'extension', JSON.stringify(parEtat('NON TESTÉ')) === '[16,17,18]', JSON.stringify(parEtat('NON TESTÉ')));
  await passer('33333333-3333-4333-8333-333333333333', SKU_LIBRE, 1, 'Vraie commande');
  const c2 = (await db.query(readFileSync(join(ICI, 'controles_apres_tests.sql'), 'utf8'))).rows;
  check('commande non marquée TEST : contrôle 2 en ÉCHEC', c2[1].resultat === 'ÉCHEC');
  m = await essai(avec(REF, 'projet-de-test-' + REF));
  check('preparer.sql sur une base avec une vraie commande : refus', /REFUS.*non marquée/.test(m || ''), m);
  await db.close();
}

console.log('— Étapes protection et administration contre la passerelle LOCALE (PGlite + vraie fonction create-order)');
if (!process.env.PGLITE_DIR && !process.env.PG_URL) {
  console.log('  NON TESTÉ  PGLITE_DIR ou PG_URL non fourni');
} else {
  const { openDb, prepare } = await import('../run_local.mjs');
  const { startGateway } = await import('../local/passerelle.mjs');
  // Une base neuve par passage ; « defaut » affaiblit volontairement la base pour vérifier que le kit le signale.
  async function passage(defaut) {
    const db = await openDb();
    const log = console.log; console.log = () => {}; await prepare(db); console.log = log;
    await db.exec(readFileSync(join(ICI, 'preparer.sql'), 'utf8')
      .replace('REMPLACER_PAR_LA_REF_DU_PROJET_DE_TEST', REF).replace('REMPLACER_PAR_projet-de-test-<ref>', 'projet-de-test-' + REF));
    const ADM = 'c0000000-0000-4000-8000-00000000000c';
    await db.exec(`insert into public.admin_users (user_id, role) values ('${ADM}', 'vente') on conflict do nothing;`);
    if (defaut) await db.exec(defaut);
    const TOTP = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';                       // secret base32 FICTIF
    const gw = await startGateway({ pool: db.pool, root: RACINE, port: 0, accounts: {
      'a@exemple.test': { id: 'a0000000-0000-4000-8000-00000000000a', password: MDP.A },
      'b@exemple.test': { id: 'b0000000-0000-4000-8000-00000000000b', password: MDP.B },
      'admin@exemple.test': { id: ADM, password: 'mdp-fictif-admin-789', totp: 'verified', totpSecret: TOTP } } });
    const urls = [];
    // Seule traduction : https://<ref>.supabase.co → 127.0.0.1 (passerelle), et l'en-tête sb-project-ref de la plateforme.
    const versLocal = async (url, init) => {
      urls.push(url);
      if (!url.startsWith('https://' + REF + '.supabase.co/')) throw new Error('hors cible');
      const r = await globalThis.fetch(gw.origin + url.slice(('https://' + REF + '.supabase.co').length), init);
      const h = new Headers(r.headers); h.set('sb-project-ref', REF);
      return new Response(r.status === 204 ? null : await r.arrayBuffer(), { status: r.status, headers: h });
    };
    const env = { ...COMPLET, AURA_TEST_PUBLISHABLE_KEY: gw.ANON, AURA_TEST_ORIGINE: gw.origin, AURA_TEST_SECRET_KEY: '',
      AURA_TEST_ADMIN_EMAIL: 'admin@exemple.test', AURA_TEST_ADMIN_MOT_DE_PASSE: 'mdp-fictif-admin-789', AURA_TEST_ADMIN_TOTP_SECRET: TOTP };
    const sortie = [], res = {};
    for (const etape of ['protection', 'administration']) {
      res[etape] = await executer({ env, etape, fetch: versLocal, journal: (m) => sortie.push(m) });
    }
    await db.query(readFileSync(join(ICI, 'controle_protection.sql'), 'utf8'));
    const sql = (await db.query('select * from pg_temp.aura_controle_protection()')).rows;
    const restes = (await db.query(`select count(*)::int n from public.orders where remarks like 'TEST I7 — contrôle%'`)).rows[0].n;
    const regl = (await db.query('select requests_per_day_phone a, requests_per_day_source b, requests_pending_max c, hold_max_units_unconfirmed d from public.order_protection_settings')).rows[0];
    await gw.close(); await db.close();
    return { res, sql, restes, regl, urls, sortie, echecs: sortie.filter((l) => /^\s*ÉCHEC/.test(l)) };
  }
  const bon = await passage(null);
  const lignesD = (r, d) => r.lignes.filter((l) => l.label.startsWith(d + ' ') && l.etat === 'RÉUSSI').length;
  check('protection : 0 échec', bon.res.protection.echecs === 0 && bon.res.protection.reussis >= 15, bon.echecs.join(' | '));
  check('administration (aal1 refusé, TOTP réel, aal2, liste, acceptation, annulation, réponse perdue, déconnexion) : 0 échec, rien de NON TESTÉ',
    bon.res.administration.echecs === 0 && bon.res.administration.nonTestes === 0 && bon.res.administration.reussis >= 20, bon.echecs.join(' | '));
  check('chaque requête vise uniquement https://<ref>.supabase.co/', bon.urls.length > 30 && bon.urls.every((u) => u.startsWith('https://' + REF + '.supabase.co/')));
  check('journal sans mot de passe ni secret TOTP', !bon.sortie.join('\n').includes('mdp-fictif') && !bon.sortie.join('\n').includes('JBSWY3DPEHPK3PXP'));
  check('D11 vérifié (client A, compte B, administrateur aal2, compte sans fiche) : ' + (lignesD(bon.res.protection, 'D11') + lignesD(bon.res.administration, 'D11')) + ' contrôles RÉUSSI',
    lignesD(bon.res.protection, 'D11') === 7 && lignesD(bon.res.administration, 'D11') === 3);
  check('D12 vérifié (client, aal1, fonctions internes, 14 champs, frais de livraison) : ' + (lignesD(bon.res.protection, 'D12') + lignesD(bon.res.administration, 'D12')) + ' contrôles RÉUSSI',
    lignesD(bon.res.protection, 'D12') === 6 && lignesD(bon.res.administration, 'D12') === 13);
  check('controle_protection.sql : 12 contrôles OK (dont migration 15 : 10, 11, 12)', bon.sql.length === 12 && bon.sql.every((x) => x.resultat === 'OK'),
    bon.sql.filter((x) => x.resultat !== 'OK').map((x) => x.ordre + ' ' + x.detail).join(' | '));
  check('controle_protection.sql : rien de conservé (aucune commande de contrôle, réglages 3 / 15 / 50 / 40)',
    bon.restes === 0 && JSON.stringify(bon.regl) === JSON.stringify({ a: 3, b: 15, c: 50, d: 40 }), bon.restes + ' ' + JSON.stringify(bon.regl));
  const ko1 = await passage('grant select on public.orders to authenticated; update public.order_protection_settings set requests_per_day_phone = 4;');
  check('défauts « colonnes internes lisibles » et « seuil téléphone à 4 » : signalés par le kit',
    ko1.echecs.some((l) => l.includes('source_keys')) && ko1.echecs.some((l) => l.includes('select=*')) && ko1.echecs.some((l) => l.includes('trop_de_demandes')),
    ko1.echecs.join(' | '));
  check('… et par controle_protection.sql (contrôles 2, 3 et 8 en ÉCHEC)',
    JSON.stringify(ko1.sql.filter((x) => x.resultat !== 'OK').map((x) => x.ordre)) === '[2,3,8]', JSON.stringify(ko1.sql.map((x) => x.ordre + x.resultat)));

  // Base sans la migration 15 (fonctions d'origine, réponse = ligne complète) et RLS trop ouverte : D12 et isolation doivent tomber.
  const ko2 = await passage(`
    drop function public.admin_set_order_status(uuid, public.order_status, text);
    drop function public.admin_set_delivery_fee(uuid, integer);
    drop function public.admin_accept_availability_request(uuid, text);
    alter function public._admin_set_order_status(uuid, public.order_status, text) rename to admin_set_order_status;
    alter function public._admin_set_delivery_fee(uuid, integer) rename to admin_set_delivery_fee;
    alter function public._admin_accept_availability_request(uuid, text) rename to admin_accept_availability_request;
    grant execute on function public.admin_set_order_status(uuid, public.order_status, text) to authenticated;
    grant execute on function public.admin_set_delivery_fee(uuid, integer) to authenticated;
    grant execute on function public.admin_accept_availability_request(uuid, text) to authenticated;
    create policy orders_fuite_verif on public.orders for select to authenticated using (true);`);
  const a2 = (t) => ko2.echecs.some((l) => l.includes(t));
  check('défaut « migration 15 absente » : réponses complètes signalées (acceptation, annulation, frais de livraison)',
    a2('D12 acceptation : réponse limitée') && a2('D12 acceptation : aucune colonne interne') && a2('D12 annulation') && a2('D12 frais de livraison : réponse'), ko2.echecs.join(' | '));
  check('défaut « RLS ouverte à tous les comptes » : isolation signalée (RLS ≠ « Mon compte », B lit la commande de A)',
    a2('D11 compte A : « Mon compte » = exactement') && a2('D11 RLS : le compte B ne lit pas'), ko2.echecs.join(' | '));
  check('… et par controle_protection.sql (contrôles 10, 11 et 12 en ÉCHEC)',
    JSON.stringify(ko2.sql.filter((x) => x.resultat !== 'OK').map((x) => x.ordre)) === '[10,11,12]', JSON.stringify(ko2.sql.map((x) => x.ordre + x.resultat)));

  // Fonction interne rendue exécutable par le site : refus signalé (HTTP et SQL).
  const ko3 = await passage('grant execute on function public._admin_set_order_status(uuid, public.order_status, text) to authenticated;');
  check('défaut « fonction interne _admin_set_order_status exécutable » : signalé par le kit',
    ko3.echecs.some((l) => l.includes('fonction interne _admin_set_order_status refusée')) && ko3.echecs.some((l) => l.includes('restée « à vérifier »')), ko3.echecs.join(' | '));
  check('… et par controle_protection.sql (contrôles 11 et 12 en ÉCHEC)',
    JSON.stringify(ko3.sql.filter((x) => x.resultat !== 'OK').map((x) => x.ordre)) === '[11,12]', JSON.stringify(ko3.sql.map((x) => x.ordre + x.resultat)));
}

console.log(`\n${ok} réussi(s), ${ko} échec(s) sur ${ok + ko} contrôles du kit I7 (valeurs fictives, aucun réseau extérieur).`);
process.exit(ko ? 1 : 0);
