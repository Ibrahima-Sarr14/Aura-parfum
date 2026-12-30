/* =========================================================================
   serveur_test_verif.mjs — Vérifie serveur_test.mjs avec des valeurs
   FICTIVES, sans réseau extérieur (127.0.0.1 uniquement).
     node supabase/tests/serveur_test_verif.mjs
   Aucune clé réelle : les valeurs « secrètes » sont assemblées à
   l'exécution pour que le détecteur de secrets du dépôt reste muet.
   ========================================================================= */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { request } from 'node:http';
import { demarrer, RACINE, chemin, exclusions } from './serveur_test.mjs';
import { ErreurCible } from './distant/cible.mjs';

const REF = 'abcdefghijklmnopqrst';
const URL_OK = 'https://' + REF + '.supabase.co';
const PUB = 'sb_publishable_FICTIF0000test0000cle';
const SECRET = 'sb_' + 'secret_' + 'FICTIF0000test0000cle';
const jwt = (role) => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify({ role, iss: 'supabase' })).toString('base64url') + '.c2lnbmF0dXJlLWZpY3RpdmU';
const SERVICE_ROLE = jwt('service' + '_role');
const COMPLET = { AURA_PROJET_TEST: REF, AURA_TEST_SUPABASE_URL: URL_OK, AURA_TEST_PUBLISHABLE_KEY: PUB };

let ok = 0, ko = 0;
const check = (label, cond, detail = '') => {
  if (cond) { ok++; console.log('  RÉUSSI  ' + label); } else { ko++; console.log('  ÉCHEC   ' + label + (detail ? '  [' + detail + ']' : '')); }
};
const empreinte = (f) => createHash('sha256').update(readFileSync(join(RACINE, f))).digest('hex');
const suivis = ['assets/js/config.js', 'boutique/boutique.json', ...readdirSync(RACINE).filter((f) => f.endsWith('.html'))];
const avant = Object.fromEntries(suivis.map((f) => [f, empreinte(f)]));

function get(origine, path, host) {
  return new Promise((ok, ko) => {
    const u = new URL(path, origine);
    const r = request({ host: '127.0.0.1', port: u.port, path: u.pathname + u.search, headers: host ? { Host: host } : {} }, (res) => {
      const b = []; res.on('data', (c) => b.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(b).toString('utf8') }));
    });
    r.on('error', ko); r.end();
  });
}
function refus(env) {
  try { /* lireCible est appelé avant toute écoute */ return demarrer({ env, port: 0, journal: () => {} }).then(async (s) => { await s.arreter(); return null; }, (e) => e); }
  catch (e) { return Promise.resolve(e); }
}
function cli(env, attendreSortie = true) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [join(RACINE, 'supabase', 'tests', 'serveur_test.mjs'), '--port', String(18000 + Math.floor(Math.random() * 2000))],
      { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (c) => { out += c; if (!attendreSortie && out.includes('Site : ')) p.kill(); });
    p.stderr.on('data', (c) => { out += c; });
    p.on('exit', (code) => ok({ code, out }));
    setTimeout(() => p.kill(), 8000);
  });
}

console.log('— 1. Aucune variable : mode p15');
{
  const s = await demarrer({ env: {}, port: 0, journal: () => {} });
  check('démarre en mode p15', s.cible.mode === 'p15');
  check('écoute sur 127.0.0.1 uniquement', s.server.address().address === '127.0.0.1');
  const c = await get(s.origine, '/assets/js/config.js?v=20261214p15');
  check('config.js servi octet pour octet comme sur le disque', c.status === 200 && c.body === readFileSync(join(RACINE, 'assets/js/config.js'), 'utf8'));
  check('aucune adresse Supabase ni bandeau', !c.body.includes('supabase.co') && !c.body.includes('ENVIRONNEMENT DE TEST') && c.headers['x-aura-environnement'] === 'p15');
  const i = await get(s.origine, '/');
  check('page d\'accueil servie', i.status === 200 && i.body.includes('<html'));
  await s.arreter();
  const r = await cli({}, false);
  check('commande : démarre en mode p15 et l\'annonce', r.out.includes('Mode p15'), r.out.slice(0, 200));
}

console.log('— 2. URL absente');
{
  const e = await refus({ AURA_PROJET_TEST: REF, AURA_TEST_PUBLISHABLE_KEY: PUB });
  check('refus (ErreurCible) avant toute écoute', e instanceof ErreurCible && e.message.includes('AURA_TEST_SUPABASE_URL'));
  const r = await cli({ AURA_PROJET_TEST: REF, AURA_TEST_PUBLISHABLE_KEY: PUB });
  check('commande : code 2, clé non affichée', r.code === 2 && r.out.includes('REFUS') && !r.out.includes(PUB), 'code ' + r.code);
  const e2 = await refus({ ...COMPLET, AURA_TEST_SUPABASE_URL: 'https://autreprojet0000000000.supabase.co' });
  check('URL d\'un autre projet que celui déclaré : refus', e2 instanceof ErreurCible);
  const e3 = await refus({ ...COMPLET, AURA_TEST_SUPABASE_URL: 'http://' + REF + '.supabase.co' });
  check('URL non https : refus', e3 instanceof ErreurCible);
  const e4 = await refus({ ...COMPLET, AURA_TEST_SUPABASE_URL: URL_OK + '.evil.example' });
  check('URL piégée (suffixe) : refus', e4 instanceof ErreurCible);
}

console.log('— 3. Clé publishable absente');
{
  const e = await refus({ AURA_PROJET_TEST: REF, AURA_TEST_SUPABASE_URL: URL_OK });
  check('refus (ErreurCible)', e instanceof ErreurCible && e.message.includes('AURA_TEST_PUBLISHABLE_KEY'));
  const r = await cli({ AURA_PROJET_TEST: REF, AURA_TEST_SUPABASE_URL: URL_OK });
  check('commande : code 2', r.code === 2 && r.out.includes('REFUS'), 'code ' + r.code);
  const e2 = await refus({ AURA_TEST_SUPABASE_URL: URL_OK, AURA_TEST_PUBLISHABLE_KEY: PUB });
  check('projet de test non déclaré : refus', e2 instanceof ErreurCible && e2.message.includes('AURA_PROJET_TEST'));
  const e3 = await refus({ ...COMPLET, AURA_TEST_PUBLISHABLE_KEY: 'n-importe-quoi' });
  check('clé au mauvais format : refus, valeur non citée', e3 instanceof ErreurCible && !e3.message.includes('n-importe-quoi'));
  const e4 = await refus({ ...COMPLET, AURA_PROJET_PRODUCTION: REF });
  check('projet déclaré = projet de production : refus', e4 instanceof ErreurCible && e4.message.includes('PRODUCTION'));
}

console.log('— 4. Configuration complète');
{
  const lignes = [];
  const s = await demarrer({ env: COMPLET, port: 0, journal: (m) => lignes.push(m) });
  check('démarre en mode test pour le projet déclaré', s.cible.mode === 'test' && s.cible.ref === REF);
  check('l\'objet renvoyé ne contient pas la clé', !JSON.stringify(s.cible).includes(PUB));
  const c = await get(s.origine, '/assets/js/config.js?v=20261214p15');
  const disque = readFileSync(join(RACINE, 'assets/js/config.js'), 'utf8');
  check('config.js = fichier du disque + ajout en mémoire', c.body.startsWith(disque) && c.body.length > disque.length);
  check('ajout : URL et clé publishable du projet de test', c.body.includes(JSON.stringify(URL_OK)) && c.body.includes(JSON.stringify(PUB)));
  check('ajout : bandeau « ENVIRONNEMENT DE TEST »', c.body.includes('ENVIRONNEMENT DE TEST') && c.headers['x-aura-environnement'] === 'test');
  check('fichier du disque toujours sans clé', disque.includes('"supabaseUrl": ""') && disque.includes('"supabaseAnonKey": ""'));
  const h = await get(s.origine, '/checkout.html');
  check('pages HTML servies sans modification', h.status === 200 && h.body === readFileSync(join(RACINE, 'checkout.html'), 'utf8'));
  const hote = await get(s.origine, '/', 'attaquant.example');
  check('autre en-tête Host refusé (403)', hote.status === 403);
  for (const p of ['/supabase/tests/distant/cible.mjs', '/docs/backend.md', '/tools/construire.py', '/.git/config', '/_archive/', '/boutique/boutique.json', '/aura-vercel/vercel.json', '/img/HERO-IMG/x.webp', '/%2e%2e/%2e%2e/Windows/win.ini', '/assets/..%2f..%2f.git/config']) {
    const r = await get(s.origine, p);
    check('non publié, non servi : ' + p, r.status === 404, 'statut ' + r.status);
  }
  await get(s.origine, '/inexistant.html');
  check('journal sans clé', !lignes.join('\n').includes(PUB));
  await s.arreter();
  const r = await cli(COMPLET, false);
  check('commande : bandeau de test affiché, projet nommé', r.out.includes('ENVIRONNEMENT DE TEST') && r.out.includes(REF));
  check('commande : clé jamais affichée', !r.out.includes(PUB) && !r.out.includes('sb_publishable_'));
}

console.log('— 5. Clé secrète côté navigateur');
for (const [nom, env] of [
  ['sb_secret_ comme clé publishable', { ...COMPLET, AURA_TEST_PUBLISHABLE_KEY: SECRET }],
  ['JWT service_role comme clé publishable', { ...COMPLET, AURA_TEST_PUBLISHABLE_KEY: SERVICE_ROLE }],
  ['sb_secret_ dans la variable d\'URL', { ...COMPLET, AURA_TEST_SUPABASE_URL: SECRET }],
  ['sb_secret_ comme identifiant de projet', { ...COMPLET, AURA_PROJET_TEST: SECRET }],
]) {
  const e = await refus(env);
  check(nom + ' : refus, message sans la valeur', e instanceof ErreurCible && /SECRÈTE/.test(e.message) && !e.message.includes(SECRET) && !e.message.includes(SERVICE_ROLE));
}
{
  const r = await cli({ ...COMPLET, AURA_TEST_PUBLISHABLE_KEY: SECRET });
  check('commande : code 2, valeur secrète jamais affichée', r.code === 2 && !r.out.includes(SECRET) && !r.out.includes('FICTIF0000'), 'code ' + r.code);
  const e = await refus({ ...COMPLET, AURA_TEST_PUBLISHABLE_KEY: jwt('anon') });
  check('ancien JWT anon refusé aussi (projet de test : clé sb_publishable_ attendue)', e instanceof ErreurCible);
}

console.log('— Fichiers du dépôt');
check('chemin() rejette les remontées', chemin(RACINE, exclusions(RACINE), '/../x') === null && chemin(RACINE, [], '/a/%2e%2e/b') === null);
const changes = suivis.filter((f) => empreinte(f) !== avant[f]);
check('config.js, boutique.json et pages HTML inchangés (' + suivis.length + ' fichiers)', changes.length === 0, changes.join(', '));

console.log(`\n${ok} réussi(s), ${ko} échec(s) sur ${ok + ko} tests du serveur de test.`);
process.exit(ko ? 1 : 0);
