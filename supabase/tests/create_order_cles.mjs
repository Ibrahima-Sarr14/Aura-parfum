/* =========================================================================
   create_order_cles.mjs — Tests des corrections de compatibilité Supabase
   (clés sb_publishable_… / sb_secret_…, jetons, verify_jwt, adresse IP).
     PG_DIR=C:/outils/pg PG_URL=postgresql://postgres@127.0.0.1:55432/postgres \
       node supabase/tests/create_order_cles.mjs
   index.ts est exécuté avec Node et un objet Deno simulé (env + serve) : le
   code est le vrai, le moteur Deno ne l'est pas. Clés FICTIVES uniquement.
   ========================================================================= */
import { randomUUID } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb, prepare } from './run_local.mjs';
import { startGateway } from './local/passerelle.mjs';
import { createHandler, resolveKeys, serverHeaders } from '../functions/create-order/handler.ts';

if (!process.env.PG_URL && !process.env.PGLITE_DIR) { console.error('PG_URL (serveur PostgreSQL local) ou PGLITE_DIR requis.'); process.exit(2); }
// Avec PGlite (PGLITE_DIR, sans PG_URL) : requêtes sérialisées, aucune concurrence réelle.
// Les essais simultanés y passent l'un après l'autre : seul PostgreSQL les vérifie vraiment.
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const db = await openDb();
console.log('Moteur : ' + db.engine);
await prepare(db);

const results = [];
const ok = (g, label, cond, detail) => results.push({ g, label, ok: !!cond, detail });
const q1 = async (sql, p) => (await db.query(sql, p)).rows[0];
const count = async () => (await q1('select count(*)::int n from public.orders')).n;
const SKU = (await q1(`select v.sku from public.product_variants v join public.inventory i on i.variant_id = v.id
  where v.is_active and not i.is_tracked order by v.sku limit 1`)).sku;
const A = 'a0000000-0000-4000-8000-00000000000a';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (claims) => b64({ alg: 'none', typ: 'JWT' }) + '.' + b64(claims) + '.x' + randomUUID();
const fictive = (kind) => 'sb_' + kind + '_test' + randomUUID().replace(/-/g, '');
let n = 0;
const phone = () => '77' + String(3000000 + (++n)).padStart(7, '0');
const body = (o = {}) => ({
  idempotency_key: randomUUID(), items: [{ sku: SKU, qty: 1 }],
  customer: { full_name: 'Client Test', phone: o.phone || phone(), email: 'client@exemple.test' },
  delivery: { city: 'Dakar', district: 'Quartier test', address: 'Adresse de test 12' }, payment_method: 'wave',
});
async function post(gw, b, headers = {}) {
  const r = await fetch(gw.origin + '/functions/v1/create-order', {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: gw.ANON, Origin: gw.origin, ...headers },
    body: JSON.stringify(b) });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* non JSON */ }
  return { status: r.status, json, text };
}
const ownerOf = async (ref) => (await q1(`select c.auth_user_id u from public.orders o join public.customers c on c.id = o.customer_id
  where order_number = $1`, [ref])).u;

// =============================================================== I2 — Lecture des clés
{
  const S = fictive('secret'), P = fictive('publishable'), P2 = fictive('publishable');
  const LS = fakeJwt({ role: 'service_role' }), LA = fakeJwt({ role: 'anon' });
  const env = (o) => (k) => o[k] || '';
  let k = resolveKeys(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: S }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: P, web: P2 }) }));
  ok('I2', 'nouvelles variables seules : clé serveur et clé publique « default » retenues',
    k.problems.length === 0 && k.serviceKey === S && k.publicKey === P && k.publicKeys.includes(P2));
  k = resolveKeys(env({ SUPABASE_SERVICE_ROLE_KEY: LS, SUPABASE_ANON_KEY: LA }));
  ok('I2', 'anciennes variables seules : acceptées en secours', k.problems.length === 0 && k.serviceKey === LS && k.publicKey === LA);
  k = resolveKeys(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: S }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: P }),
    SUPABASE_SERVICE_ROLE_KEY: LS, SUPABASE_ANON_KEY: LA }));
  ok('I2', 'les deux présentes : nouvelles clés prioritaires, ancienne clé anon reconnue comme publique',
    k.serviceKey === S && k.publicKey === P && k.publicKeys.includes(LA));
  k = resolveKeys(env({ SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: P }) }));
  ok('I2', 'clé publique présente, clé serveur absente : configuration refusée', k.problems.some((x) => /clé serveur absente/.test(x)));
  k = resolveKeys(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: P }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: P }) }));
  ok('I2', 'clé publique placée comme clé serveur : refusée', k.problems.some((x) => /clé serveur non reconnue/.test(x)));
  k = resolveKeys(env({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: S }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: S }) }));
  ok('I2', 'clé secrète placée comme clé publique : refusée', k.problems.some((x) => /clé publique non reconnue/.test(x)));
  k = resolveKeys(env({ SUPABASE_SECRET_KEYS: '{' + S, SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: P }) }));
  ok('I2', 'variable illisible : refusée, et le message ne reproduit aucune clé',
    k.problems.length >= 2 && !k.problems.join(' ').includes(S) && !k.problems.join(' ').includes(P), k.problems.join(' | '));
}

// =============================================================== I1 — Transmission de la clé serveur
{
  const S = fictive('secret'), LS = fakeJwt({ role: 'service_role' });
  ok('I1', 'sb_secret_… : en-tête apikey seulement, jamais Bearer',
    JSON.stringify(serverHeaders(S)) === JSON.stringify({ apikey: S }));
  ok('I1', 'ancienne clé service_role (JWT) : apikey + Bearer, comme avant', serverHeaders(LS).Authorization === 'Bearer ' + LS);
  const seen = [];
  const h = createHandler({ supabaseUrl: 'https://exemple.test', serviceKey: S, publicKey: fictive('publishable'), allowedOrigins: ['https://site.test'],
    hashSalt: 'sel-de-test-0123456789-0123456789', log: () => {},
    fetch: async (url, init) => { seen.push({ url: String(url), h: init.headers }); return new Response('{"message":"x"}', { status: 400 }); } });
  await h(new Request('https://f.test/', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://site.test' }, body: JSON.stringify(body()) }));
  const rpc = seen.find((x) => /create_order_checked/.test(x.url));
  ok('I1', 'appel réel de la fonction vers la base : apikey = clé serveur, aucun Authorization',
    rpc && rpc.h.apikey === S && !('Authorization' in rpc.h) && !('authorization' in rpc.h));
  const gw = await startGateway({ pool: db.pool, root, keys: 'new' });
  const asBearer = await fetch(gw.origin + '/rest/v1/rpc/variant_availability', { method: 'POST',
    headers: { apikey: gw.SERVICE, Authorization: 'Bearer ' + gw.SERVICE, 'Content-Type': 'application/json' }, body: '{}' });
  const asKey = await fetch(gw.origin + '/rest/v1/rpc/variant_availability', { method: 'POST',
    headers: { apikey: gw.SERVICE, 'Content-Type': 'application/json' }, body: '{}' });
  ok('I1', 'passerelle (comme Supabase) : sb_secret_ en Bearer refusé, en apikey accepté', asBearer.status === 401 && asKey.status === 200,
    JSON.stringify([asBearer.status, asKey.status]));
  await gw.close();
}

// =============================================================== I2 — index.ts (vrai code, Deno simulé)
{
  const gw = await startGateway({ pool: db.pool, root, keys: 'new' });
  let v = 0;
  async function loadIndex(vars) {
    let served = null;
    const logs = [];
    const origErr = console.error;
    globalThis.Deno = { env: { get: (k) => vars[k] }, serve: (fn) => { served = fn; } };
    console.error = (m) => logs.push(String(m));
    try { await import(pathToFileURL(resolve(root, 'supabase/functions/create-order/index.ts')).href + '?v=' + (++v)); }
    finally { console.error = origErr; }
    return { call: async (req) => { console.error = (m) => logs.push(String(m)); try { return await served(req); } finally { console.error = origErr; } }, logs };
  }
  const base = { SUPABASE_URL: gw.origin, SUPABASE_SECRET_KEYS: JSON.stringify({ default: gw.SERVICE }),
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: gw.ANON }), ORDER_ALLOWED_ORIGINS: 'https://site.test',
    ORDER_HASH_SALT: 'sel-de-test-' + randomUUID() + randomUUID() };
  const req = () => new Request('https://f.test/', { method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://site.test', apikey: gw.ANON }, body: JSON.stringify(body()) });
  let before = await count();
  let f = await loadIndex(base);
  let r = await f.call(req()); let j = await r.json();
  ok('I2', 'index.ts, nouvelles clés seules : commande enregistrée', r.status === 200 && j.ok && (await count()) === before + 1, JSON.stringify(j));
  const scenarios = [
    ['clé serveur absente', { ...base, SUPABASE_SECRET_KEYS: '' }],
    ['clé publique présente mais clé serveur absente (anciennes variables vides aussi)', { ...base, SUPABASE_SECRET_KEYS: '', SUPABASE_SERVICE_ROLE_KEY: '' }],
    ['clé publique à la place de la clé serveur', { ...base, SUPABASE_SECRET_KEYS: JSON.stringify({ default: gw.ANON }) }],
    ['sel trop court', { ...base, ORDER_HASH_SALT: 'court' }],
    ['aucune origine autorisée', { ...base, ORDER_ALLOWED_ORIGINS: '' }],
    ['nom d\'en-tête IP invalide', { ...base, ORDER_TRUSTED_IP_HEADER: 'x forwarded' }],
  ];
  for (const [label, vars] of scenarios) {
    before = await count();
    f = await loadIndex(vars);
    r = await f.call(req()); j = await r.json();
    ok('I2', 'index.ts, ' + label + ' : 503, aucune commande, aucune clé dans la réponse ni le journal',
      r.status === 503 && j.error === 'erreur_interne' && (await count()) === before
      && !JSON.stringify(j).includes('sb_') && !f.logs.join(' ').includes(gw.SERVICE) && !f.logs.join(' ').includes(gw.ANON),
      r.status + ' ' + f.logs.join(' | '));
  }
  await gw.close();
}

// =============================================================== I3 — Jetons et identité
{
  const gw = await startGateway({ pool: db.pool, root, keys: 'new', trustedIpHeader: 'cf-connecting-ip' });
  const ipH = () => ({ 'cf-connecting-ip': '198.51.100.' + (1 + (n % 250)) });
  const tA = gw.issueToken(A);
  let r = await post(gw, body(), ipH());
  ok('I3', 'invité sans Authorization (clé publishable en apikey) : commande invitée', r.status === 200 && (await ownerOf(r.json.order.reference)) === null, r.text);
  r = await post(gw, body(), { ...ipH(), Authorization: 'Bearer ' + gw.ANON });
  ok('I3', 'clé publique envoyée en Bearer : traitée comme invité, jamais comme une identité',
    r.status === 200 && (await ownerOf(r.json.order.reference)) === null, r.text);
  r = await post(gw, body(), { ...ipH(), Authorization: 'Bearer ' + tA });
  ok('I3', 'jeton utilisateur valide : commande rattachée au compte', r.status === 200 && (await ownerOf(r.json.order.reference)) === A, r.text);
  const refus = [
    ['jeton utilisateur forgé (non émis)', 'Bearer ' + gw.forgeToken(A)],
    ['jeton expiré ou révoqué (refusé par l\'authentification)', 'Bearer ' + fakeJwt({ role: 'authenticated', sub: A, exp: 1 })],
    ['clé secrète envoyée par le navigateur', 'Bearer ' + gw.SERVICE],
    ['JWT de rôle service_role', 'Bearer ' + fakeJwt({ role: 'service_role' })],
    ['valeur quelconque', 'Bearer n-importe-quoi'],
    ['schéma autre que Bearer', 'Basic ' + Buffer.from('a:b').toString('base64')],
  ];
  for (const [label, auth] of refus) {
    const before = await count();
    r = await post(gw, body(), { ...ipH(), Authorization: auth });
    ok('I3', label + ' : 401, aucune commande', r.status === 401 && r.json.error === 'session_expiree' && (await count()) === before, r.text);
  }
  await gw.close();

  // Pourquoi --no-verify-jwt : la vérification de la plateforme refuse un invité qui n'envoie que la clé publishable.
  const strict = await startGateway({ pool: db.pool, root, keys: 'new', verifyJwt: true });
  r = await post(strict, body());
  ok('I3', 'déploiement AVEC verify_jwt (nouvelles clés) : l\'invité est refusé par la plateforme → --no-verify-jwt requis',
    r.status === 401 && /Invalid JWT/.test(r.text), r.text);
  await strict.close();
}

// =============================================================== I4 — Adresse IP
{
  // a) En-tête de confiance configuré : x-forwarded-for falsifié ne change rien.
  const gw = await startGateway({ pool: db.pool, root, keys: 'new', trustedIpHeader: 'cf-connecting-ip' });
  const statuses = [];
  for (let i = 0; i < 31; i++) {
    const r = await post(gw, body(), { 'cf-connecting-ip': '203.0.113.50', 'X-Forwarded-For': '10.9.' + i + '.1, 203.0.113.50' });
    statuses.push(r.status);
  }
  ok('I4', 'même IP de confiance, x-forwarded-for différent à chaque fois : 30 acceptées, la 31e refusée (429)',
    statuses.slice(0, 30).every((s) => s === 200) && statuses[30] === 429, statuses.join(','));
  const r2 = await post(gw, body(), { 'cf-connecting-ip': '203.0.113.51', 'X-Forwarded-For': '203.0.113.50' });
  ok('I4', 'autre IP de confiance, même x-forwarded-for : acceptée (x-forwarded-for jamais lu)', r2.status === 200, r2.text);
  const tel = phone(), tels = [];
  for (let i = 0; i < 7; i++) tels.push((await post(gw, body({ phone: tel }), { 'cf-connecting-ip': '203.0.113.' + (60 + i) })).status);
  ok('I4', 'limite par téléphone toujours active : 7e commande du même numéro refusée', tels.slice(0, 6).every((s) => s === 200) && tels[6] === 429, tels.join(','));
  const bad = [];
  for (const v of ['pas-une-ip', '1.2.3.4, 5.6.7.8', '999.1.1.1', '']) bad.push(v);
  await gw.close();

  // b) Aucun en-tête de confiance (réglage par défaut) : aucune limite par IP
  //    (migration 11 : plus de compteur commun qui bloquerait tous les clients),
  //    les IP fournies par le navigateur sont ignorées, la limite par téléphone reste.
  const ipBuckets = async () => (await q1(`select count(*)::int n from public.order_rate_limits where bucket like 'ip:%'`)).n;
  const before = await ipBuckets();
  const gw2 = await startGateway({ pool: db.pool, root, keys: 'new' });
  const st = [];
  for (let i = 0; i < 31; i++) {
    st.push((await post(gw2, body(), { 'cf-connecting-ip': '198.18.' + i + '.1', 'X-Forwarded-For': '198.19.' + i + '.1' })).status);
  }
  ok('I4', 'sans en-tête de confiance : 31 clients dans l\'heure acceptés (aucun compteur commun), IP falsifiées sans effet',
    st.every((s) => s === 200) && (await ipBuckets()) === before, st.join(','));
  const tel2 = phone(), st2 = [];
  for (let i = 0; i < 7; i++) st2.push((await post(gw2, body({ phone: tel2 }), { 'cf-connecting-ip': '198.20.' + i + '.1' })).status);
  ok('I4', 'sans en-tête de confiance : changer d\'IP falsifiée ne contourne pas la limite par téléphone (7e refusée)',
    st2.slice(0, 6).every((s) => s === 200) && st2[6] === 429, st2.join(','));
  await gw2.close();

  // c) En-tête de confiance configuré mais absent ou invalide : aucune IP retenue,
  //    aucun compteur IP créé, commandes acceptées (limite par téléphone seule).
  const gw3 = await startGateway({ pool: db.pool, root, keys: 'new', trustedIpHeader: 'cf-connecting-ip' });
  const st3 = [];
  for (let i = 0; i < 31; i++) {
    const v = bad[i % bad.length];
    st3.push((await post(gw3, body(), v ? { 'cf-connecting-ip': v } : {})).status);
  }
  ok('I4', 'en-tête de confiance absent ou invalide (« pas-une-ip », liste, 999.1.1.1) : valeur ignorée, aucun compteur IP, 31 acceptées',
    st3.every((s) => s === 200) && (await ipBuckets()) === before, st3.join(','));
  await gw3.close();

  const buckets = (await db.query('select bucket from public.order_rate_limits')).rows.map((x) => x.bucket);
  ok('I4', 'compteurs : empreintes uniquement, aucune IP ni numéro en clair',
    buckets.length > 0 && buckets.every((b) => /^(ip|tel):[0-9a-f]{64}$/.test(b)));
}

// =============================================================== Synthèse
const inv = await q1(`select count(*)::int n from public.inventory where reserved > on_hand or reserved < 0`);
ok('—', 'stock cohérent après tous les essais', inv.n === 0);
for (const t of results) console.log(`  ${t.ok ? 'RÉUSSI' : 'ÉCHEC '}  [${t.g}] ${t.label}${t.ok || !t.detail ? '' : '  [' + String(t.detail).slice(0, 300) + ']'}`);
const failed = results.filter((t) => !t.ok).length;
console.log(`\n${results.length - failed} réussi(s), ${failed} échec(s) sur ${results.length} tests de compatibilité des clés.`);
await db.close();
process.exit(failed ? 1 : 0);
