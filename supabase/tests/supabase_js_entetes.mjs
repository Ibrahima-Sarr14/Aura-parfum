/* =========================================================================
   supabase_js_entetes.mjs — En-têtes envoyés par la bibliothèque supabase-js
   servie par le site (assets/vendor/supabase-js-*.umd.js), avec une clé
   publishable FICTIVE, vers un FAUX serveur local (127.0.0.1).

     node supabase/tests/supabase_js_entetes.mjs

   Ce test ne contacte aucun Supabase réel : il fige le comportement de la
   bibliothèque (ce qu'elle ENVOIE), pas la réponse de la vraie plateforme.
   Il vérifie aussi que l'empreinte SRI d'api.js correspond au fichier.
   Si une mise à jour de la bibliothèque change un en-tête, ce test échoue :
   relire alors docs/supabase-mise-en-service.md (§ 1 ter) avant de l'adapter.
   ========================================================================= */
import http from 'node:http';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const api = fs.readFileSync(resolve(root, 'assets/js/api.js'), 'utf8');
const src = (api.match(/s\.src = '(assets\/vendor\/supabase-js-[^']+)'/) || [])[1];
const sri = (api.match(/s\.integrity = '(sha384-[^']+)'/) || [])[1];
let ok = 0, ko = 0;
const t = (nom, cond, detail) => { if (cond) { ok++; console.log('  ok   ' + nom); } else { ko++; console.log('  ÉCHEC ' + nom + (detail ? '  → ' + detail : '')); } };

console.log('Bibliothèque : ' + src);
const octets = fs.readFileSync(resolve(root, src));
t('empreinte SRI d\'api.js = fichier servi', 'sha384-' + crypto.createHash('sha384').update(octets).digest('base64') === sri);
t('fichier sans fin de ligne CRLF (empreinte stable)', !octets.includes(Buffer.from('\r\n')));
vm.runInThisContext(octets.toString('utf8') + '\n;globalThis.__sb = supabase;', { filename: src });
const { createClient } = globalThis.__sb;

const KEY = 'sb_publish' + 'able_' + crypto.randomBytes(16).toString('hex');
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const tokens = new Map(); let n = 0;
const user = { id: 'a0000000-0000-0000-0000-00000000000a', aud: 'authenticated', role: 'authenticated', email: 'cliente.a@exemple.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
const session = () => { const j = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: user.id, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600, n: ++n }) + '.signature-fictive'; tokens.set(j, n); return { access_token: j, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'rt-fictif-' + n, user }; };
const nature = (v) => { if (v === undefined) return 'absent'; const x = v.replace(/^Bearer /, ''); return x === KEY ? 'clé' : tokens.has(x) ? 'jeton#' + tokens.get(x) : 'autre'; };
let log = [];
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  log.push({ route: req.method + ' ' + u.pathname, auth: nature(req.headers.authorization), apikey: nature(req.headers.apikey) });
  req.resume(); req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (u.pathname === '/auth/v1/token') return res.end(JSON.stringify(session()));
    if (u.pathname === '/auth/v1/signup') return res.end(JSON.stringify(user));   // e-mail à confirmer : pas de session
    if (u.pathname === '/auth/v1/user') return res.end(JSON.stringify(user));
    if (u.pathname === '/auth/v1/logout') { res.statusCode = 204; return res.end(); }
    if (u.pathname.startsWith('/rest/v1/')) return res.end('[]');
    if (u.pathname.startsWith('/functions/v1/')) return res.end('{"ok":true}');
    res.statusCode = 404; res.end('{}');
  });
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const mem = {};
const sb = createClient('http://127.0.0.1:' + srv.address().port, KEY, {
  auth: { storage: { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; }, removeItem: (k) => { delete mem[k]; } }, autoRefreshToken: false, detectSessionInUrl: false }
});
// Une étape : l'appel, puis les en-têtes attendus pour chaque requête reçue.
const etape = async (nom, f, attendu) => {
  log = []; await f();
  const recu = log.map((l) => l.route + ' | Authorization=' + l.auth + ' | apikey=' + l.apikey);
  t(nom, JSON.stringify(recu) === JSON.stringify(attendu), JSON.stringify(recu));
};

console.log('\nSans session');
await etape('REST sans session : Bearer <clé publishable> (fixé par la bibliothèque)', () => sb.from('orders').select('id'),
  ['GET /rest/v1/orders | Authorization=clé | apikey=clé']);
await etape('fonction sans session : pas d\'Authorization, apikey seul', () => sb.functions.invoke('create-order', { body: {} }),
  ['POST /functions/v1/create-order | Authorization=absent | apikey=clé']);
await etape('Auth sans session (getUser) : aucune requête', () => sb.auth.getUser(), []);
await etape('Auth sans session (inscription) : Bearer <clé publishable>', () => sb.auth.signUp({ email: 'client.b@exemple.test', password: 'test-local-uniquement-b' }),
  ['POST /auth/v1/signup | Authorization=clé | apikey=clé']);
await etape('Auth sans session (connexion) : Bearer <clé publishable>', () => sb.auth.signInWithPassword({ email: user.email, password: 'test-local-uniquement-a' }),
  ['POST /auth/v1/token | Authorization=clé | apikey=clé']);

console.log('\nAvec session');
await etape('Auth avec session (getUser) : jeton du client', () => sb.auth.getUser(),
  ['GET /auth/v1/user | Authorization=jeton#1 | apikey=clé']);
await etape('Auth avec session (updateUser) : jeton du client', () => sb.auth.updateUser({ data: { essai: 1 } }),
  ['PUT /auth/v1/user | Authorization=jeton#1 | apikey=clé']);
await etape('REST avec session : jeton du client', () => sb.from('orders').select('id'),
  ['GET /rest/v1/orders | Authorization=jeton#1 | apikey=clé']);
await etape('fonction avec session : jeton du client', () => sb.functions.invoke('create-order', { body: {} }),
  ['POST /functions/v1/create-order | Authorization=jeton#1 | apikey=clé']);
await etape('renouvellement de session : Bearer <clé publishable>', () => sb.auth.refreshSession(),
  ['POST /auth/v1/token | Authorization=clé | apikey=clé']);
await etape('après renouvellement : nouveau jeton', () => sb.from('orders').select('id'),
  ['GET /rest/v1/orders | Authorization=jeton#2 | apikey=clé']);
await etape('déconnexion : jeton du client', () => sb.auth.signOut(),
  ['POST /auth/v1/logout | Authorization=jeton#2 | apikey=clé']);
await etape('après déconnexion : retour à Bearer <clé publishable> (REST)', () => sb.from('orders').select('id'),
  ['GET /rest/v1/orders | Authorization=clé | apikey=clé']);

srv.close();
console.log('\n' + ok + ' réussi(s), ' + ko + ' échec(s). Faux serveur local : la vraie plateforme n\'est PAS testée.');
process.exit(ko ? 1 : 0);
