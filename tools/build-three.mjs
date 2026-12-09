/* Construit assets/vendor/three-aura.min.js à partir du paquet npm « three ».
   Usage (une fois « three » et « esbuild » installés quelque part) :
     node tools/build-three.mjs <dossier contenant node_modules/three> [chemin vers le module esbuild]
   Le site lui-même reste sans étape de build : ce fichier n'est relancé que pour
   changer de version de Three.js ou ajouter une classe à tools/three-aura.entry.js. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const [, , threeRoot, esbuildPath = 'esbuild'] = process.argv;
if (!threeRoot) { console.error('Usage : node tools/build-three.mjs <dossier de node_modules/three> [esbuild]'); process.exit(1); }
const esbuild = createRequire(import.meta.url)(esbuildPath);

const out = path.join(here, '..', 'assets', 'vendor', 'three-aura.min.js');
await esbuild.build({
  entryPoints: [path.join(here, 'three-aura.entry.js')],
  bundle: true, minify: true, format: 'iife', globalName: 'AURA_THREE',
  target: ['es2019'], legalComments: 'inline',
  nodePaths: [path.join(threeRoot, 'node_modules')],
  outfile: out
});
console.log('Écrit :', out);
