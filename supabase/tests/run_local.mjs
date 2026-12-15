/* =========================================================================
   run_local.mjs — Exécute migrations, import du catalogue et tests SQL dans
   une base PostgreSQL éphémère en mémoire (PGlite), sans Docker ni Supabase.

   Deux moteurs possibles (outils installés HORS du dépôt) :
   · PGlite, PostgreSQL en mémoire, une seule connexion :
       npm install @electric-sql/pglite            (dans C:/outils/pglite)
       PGLITE_DIR=C:/outils/pglite node supabase/tests/run_local.mjs
   · Un vrai serveur PostgreSQL (même version majeure que Supabase), qui
     permet aussi les tests de concurrence (tests/concurrence.mjs) :
       npm install pg                               (dans C:/outils/pg)
       PG_DIR=C:/outils/pg PG_URL=postgresql://postgres@127.0.0.1:55432/postgres \
         node supabase/tests/run_local.mjs
     Une base neuve « aura_test_… » est créée puis supprimée à chaque lancement.
     Ne jamais viser un serveur de production.
   Avant : python tools/sync_catalogue.py

   Ordre : imitation Supabase → migrations → outils de test → catalogue
   (seed.sql) → photo → catalogue une 2e fois (idempotence) → contrôle
   data.js ↔ base → fichiers de tests NN_*.sql. Rien n'est écrit sur disque.
   ========================================================================= */
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
export const read = (p) => readFileSync(p, 'utf8');
const migrations = readdirSync(join(root, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).sort();
const tests = readdirSync(here).filter((f) => /^\d\d_.*\.sql$/.test(f)).sort();

export async function openDb() {
  if (process.env.PG_URL) {
    const pgDir = process.env.PG_DIR;
    const pg = (await import(pgDir ? pathToFileURL(join(pgDir, 'node_modules', 'pg', 'lib', 'index.js')).href : 'pg')).default;
    const admin = new pg.Client({ connectionString: process.env.PG_URL });
    await admin.connect();
    const name = 'aura_test_' + Date.now();
    await admin.query(`create database ${name}`);
    const url = new URL(process.env.PG_URL); url.pathname = '/' + name;
    const pool = new pg.Pool({ connectionString: url.href, max: 25 });
    const c = await pool.connect();
    return {
      engine: 'PostgreSQL ' + (await c.query('show server_version')).rows[0].server_version,
      exec: (sql) => c.query(sql), query: (sql, p) => c.query(sql, p), pool, url: url.href,
      close: async () => { c.release(); await pool.end(); await admin.query(`drop database ${name} with (force)`); await admin.end(); }
    };
  }
  const dir = process.env.PGLITE_DIR;
  const { PGlite } = await import(dir
    ? pathToFileURL(join(dir, 'node_modules', '@electric-sql', 'pglite', 'dist', 'index.js')).href
    : '@electric-sql/pglite');
  const db = new PGlite();
  // Une seule connexion : un verrou sérialise tout (requêtes directes et
  // « connexions » du pool). Permet les tests HTTP, mais SANS concurrence réelle.
  let tail = Promise.resolve();
  const lock = () => { let free; const held = new Promise((r) => { free = r; }); const ready = tail; tail = tail.then(() => held); return ready.then(() => free); };
  const raw = (sql, p) => (p && p.length ? db.query(sql, p) : db.exec(sql).then((rs) => rs[rs.length - 1] || { rows: [] }));
  const locked = (fn) => async (...a) => { const free = await lock(); try { return await fn(...a); } finally { free(); } };
  const pool = { connect: async () => { const free = await lock(); return { query: raw, release: free }; }, end: async () => {} };
  return { engine: 'PGlite ' + (await db.query('show server_version')).rows[0].server_version + ' (une connexion, requêtes sérialisées)',
           serialized: true, pool,
           exec: locked((sql) => db.exec(sql)), query: locked(raw), close: async () => db.close() };
}

/* Base prête : imitation Supabase, migrations, outils de test, catalogue importé deux fois. */
export async function prepare(db) {
async function run(label, sql) {
  try { await db.exec(sql); }
  catch (e) { console.error(`ÉCHEC pendant ${label} : ${e.message}`); await db.close(); process.exit(2); }
}

await run('imitation Supabase', read(join(here, 'local', 'supabase_shim.sql')));
for (const m of migrations) await run(`migration ${m}`, read(join(root, 'supabase', 'migrations', m)));
console.log(`${migrations.length} migrations appliquées.`);
await run('00_outils.sql', read(join(here, '00_outils.sql')));
const seed = read(join(root, 'supabase', 'seed.sql'));
await run('import du catalogue (1re fois)', seed);
await run('photo du catalogue', 'select tests.snapshot_catalogue();');
await run('import du catalogue (2e fois)', seed);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
const db = await openDb();
console.log('Moteur : ' + db.engine);
await prepare(db);

// Contrôle : la base propose exactement les prix du site publié (data.js).
const line = read(join(root, 'assets', 'js', 'data.js')).split('\n').find((l) => l.trim().startsWith('parfums:'));
const site = JSON.parse(line.trim().slice('parfums:'.length).trim().replace(/,$/, ''))
  .filter((p) => !p.provisoire)
  .flatMap((p) => p.sizes.filter((s) => s.price_xof != null).map((s) => `${p.id}|${s.ml}|${s.price_xof}|${s.promo_xof ?? ''}`))
  .sort();
const base = (await db.query(`select product_id || '|' || ml || '|' || price_xof || '|' || coalesce(promo_xof::text, '') as k
  from public.product_variants where is_active order by 1`)).rows.map((r) => r.k).sort();
const same = JSON.stringify(site) === JSON.stringify(base);
await db.query(`select set_config('tests.file', '05_data_js', false)`);
await db.query('select tests.record($1, $2, $3)',
  [`base = data.js du site (${site.length} formats, prix identiques)`, same,
   same ? null : `site ${site.length} / base ${base.length}`]);

for (const t of tests.filter((f) => f !== '00_outils.sql')) {
  try { await db.exec(read(join(here, t))); }
  catch (e) {
    await db.exec('reset role;');
    await db.query('select tests.record($1, false, $2)', [`${t} interrompu`, e.message]);
  }
}

await db.exec('reset role;');
const res = (await db.query('select file, label, ok, detail from tests.results order by id')).rows;
let file = '';
for (const r of res) {
  if (r.file !== file) { file = r.file; console.log(`\n— ${file}`); }
  console.log(`  ${r.ok ? 'RÉUSSI' : 'ÉCHEC '}  ${r.label}${!r.ok && r.detail ? '  [' + r.detail + ']' : ''}`);
}
const ko = res.filter((r) => !r.ok).length;
console.log(`\n${res.length - ko} réussi(s), ${ko} échec(s) sur ${res.length} tests.`);
await db.close();
process.exit(ko ? 1 : 0);
}
