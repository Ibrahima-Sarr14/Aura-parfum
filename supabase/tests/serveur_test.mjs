/* =========================================================================
   serveur_test.mjs — Sert le site AURA PARFUM en local, branché (ou non) sur
   un projet Supabase de TEST, SANS modifier aucun fichier du dépôt.

   La configuration est injectée en mémoire, au moment où le navigateur
   demande assets/js/config.js : le fichier sur le disque (et donc le site
   publié) reste celui de p15, sans clé. Rien n'est écrit.

   Mode p15 (aucune variable) :
     node supabase/tests/serveur_test.mjs [--port 8790]
   Mode test (les trois variables, voir supabase/tests/distant/cible.mjs) :
     AURA_PROJET_TEST=<ref du projet de test>
     AURA_TEST_SUPABASE_URL=https://<ref>.supabase.co
     AURA_TEST_PUBLISHABLE_KEY=sb_publishable_…
     node supabase/tests/serveur_test.mjs [--port 8790]
   Puis ouvrir http://127.0.0.1:8790/ . Arrêt : Ctrl+C.

   Garanties :
   · écoute sur 127.0.0.1 uniquement (aucune option pour changer d'adresse) ;
     requêtes refusées si l'en-tête Host n'est pas 127.0.0.1 ou localhost ;
   · refus de démarrer si une variable manque ou est invalide, si l'URL ne
     correspond pas au projet déclaré, ou si une clé SECRÈTE est fournie ;
   · aucune clé dans le journal ; bandeau « ENVIRONNEMENT DE TEST » sur
     chaque page ;
   · seuls les fichiers que GitHub Pages publierait sont servis (exclusions
     de _config.yml, fichiers commençant par « . » ou « _ »).
   ========================================================================= */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, join, sep, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lireCible, ErreurCible, masquer } from './distant/cible.mjs';

export const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOTE = '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary',
  '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json',
};

/* Exclusions de publication de GitHub Pages (_config.yml). */
export function exclusions(racine) {
  const txt = readFileSync(join(racine, '_config.yml'), 'utf8');
  const bloc = txt.split(/^exclude:\s*$/m)[1] || '';
  return bloc.split('\n').map((l) => l.match(/^\s*-\s*(\S+)\s*$/)).filter(Boolean).map((m) => m[1]);
}

export function chemin(racine, exclus, pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  if (p.includes('\0') || p.includes('\\')) return null;
  if (p.endsWith('/')) p += 'index.html';
  const rel = p.replace(/^\/+/, '');
  const parts = rel.split('/');
  if (parts.some((s) => s === '' || s === '..' || s.startsWith('.') || s.startsWith('_'))) return null;
  for (const e of exclus) {
    if (e.endsWith('/') ? rel.startsWith(e) : rel === e) return null;
  }
  const f = resolve(join(racine, rel));
  return f.startsWith(resolve(racine) + sep) ? f : null;
}

/* Ajout en fin de config.js (mode test uniquement). JSON.stringify : aucune
   injection de code possible par les valeurs (déjà validées par lireCible). */
export function surcharge(cible) {
  return '\n/* --- serveur_test.mjs : ENVIRONNEMENT DE TEST (ajout en mémoire, absent du fichier) --- */\n' +
    'window.AURA_CONFIG.supabaseUrl = ' + JSON.stringify(cible.url) + ';\n' +
    'window.AURA_CONFIG.supabaseAnonKey = ' + JSON.stringify(cible.cle) + ';\n' +
    'window.AURA_CONFIG.environnementTest = ' + JSON.stringify(cible.ref) + ';\n' +
    '(function () {\n' +
    '  function bandeau() {\n' +
    '    var b = document.createElement("div");\n' +
    '    b.setAttribute("role", "status"); b.id = "aura-environnement-test";\n' +
    '    b.textContent = "ENVIRONNEMENT DE TEST — projet Supabase " + window.AURA_CONFIG.environnementTest + " — données fictives uniquement";\n' +
    '    b.style.cssText = "position:fixed;left:0;right:0;bottom:0;z-index:2147483647;background:#b00020;color:#fff;font:600 13px/1.4 system-ui,sans-serif;padding:6px 10px;text-align:center;pointer-events:none";\n' +
    '    document.body.appendChild(b);\n' +
    '  }\n' +
    '  if (document.body) bandeau(); else document.addEventListener("DOMContentLoaded", bandeau);\n' +
    '})();\n';
}

/* Démarre le serveur. Lève ErreurCible si la configuration est refusée. */
export async function demarrer({ env = process.env, port = 8790, racine = RACINE, journal = console.log } = {}) {
  const cible = lireCible(env);                     // refus AVANT d'écouter
  const exclus = exclusions(racine);
  const sensibles = cible.mode === 'test' ? [cible.cle] : [];
  const log = (m) => journal(masquer(m, sensibles));
  let origine = '';

  const server = createServer(async (req, res) => {
    const fin = (code, texte) => { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(texte); };
    try {
      const hote = String(req.headers.host || '').replace(/:\d+$/, '');
      if (hote !== '127.0.0.1' && hote !== 'localhost') return fin(403, 'Hôte refusé');
      if (req.method !== 'GET' && req.method !== 'HEAD') return fin(405, 'Méthode refusée');
      const u = new URL(req.url, origine);
      const f = chemin(racine, exclus, u.pathname);
      if (!f) return fin(404, 'Introuvable');
      const s = await stat(f).catch(() => null);
      if (!s || !s.isFile()) return fin(404, 'Introuvable');
      let data = await readFile(f);
      if (cible.mode === 'test' && u.pathname === '/assets/js/config.js') {
        data = Buffer.concat([data, Buffer.from(surcharge(cible), 'utf8')]);
      }
      res.writeHead(200, {
        'Content-Type': TYPES[extname(f).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
        'X-Aura-Environnement': cible.mode === 'test' ? 'test' : 'p15',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      log('serveur_test : erreur ' + (e && e.code ? e.code : 'interne'));
      if (!res.headersSent) fin(500, 'Erreur');
    }
  });

  await new Promise((ok, ko) => { server.once('error', ko); server.listen(port, HOTE, ok); });
  origine = 'http://' + HOTE + ':' + server.address().port;
  return {
    cible: cible.mode === 'test' ? { mode: 'test', ref: cible.ref } : { mode: 'p15' },   // jamais la clé
    origine, server,
    arreter: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }),
  };
}

const principal = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (principal) {
  const i = process.argv.indexOf('--port');
  const port = i > 0 ? Number(process.argv[i + 1]) : 8790;
  if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.error('--port invalide (1024 à 65535)'); process.exit(2); }
  try {
    const s = await demarrer({ port });
    if (s.cible.mode === 'test') {
      console.log('==============================================================');
      console.log(' ENVIRONNEMENT DE TEST — projet Supabase ' + s.cible.ref);
      console.log(' Clé publishable chargée (non affichée). Données fictives uniquement.');
      console.log(' Rien n\'est écrit dans le dépôt ; le site publié reste en mode p15.');
      console.log('==============================================================');
    } else {
      console.log('Mode p15 : aucune configuration Supabase, site servi tel quel.');
    }
    console.log('Site : ' + s.origine + '/   (Ctrl+C pour arrêter)');
    const stop = async () => { await s.arreter(); console.log('Serveur arrêté.'); process.exit(0); };
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
  } catch (e) {
    if (e instanceof ErreurCible) { console.error('REFUS : ' + e.message); process.exit(2); }
    console.error('Échec du démarrage : ' + (e && e.code ? e.code : 'erreur'));
    process.exit(1);
  }
}
