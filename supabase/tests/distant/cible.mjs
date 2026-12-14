/* =========================================================================
   cible.mjs — Contrôle de la cible d'un test : projet Supabase de TEST
   explicitement déclaré, clé PUBLIQUE uniquement. Partagé par le serveur
   local de test (supabase/tests/serveur_test.mjs) et le kit de tests
   distants (supabase/tests/distant/tests_distants.mjs).

   Variables lues (jamais affichées) :
     AURA_PROJET_TEST           identifiant (ref) du projet de test : 20 caractères a-z0-9
     AURA_TEST_SUPABASE_URL     doit valoir exactement https://<ref>.supabase.co
     AURA_TEST_PUBLISHABLE_KEY  clé sb_publishable_… du projet de test
     AURA_PROJET_PRODUCTION     (facultatif) ref de la production : toujours refusée
     AURA_TEST_CONFIRMER        projet-de-test-<ref> : exigé avant toute écriture

   Aucune clé secrète n'est jamais lue : une valeur qui en a la forme est
   refusée, et aucun message ne reproduit une valeur reçue.
   ========================================================================= */

export const VARIABLES = ['AURA_PROJET_TEST', 'AURA_TEST_SUPABASE_URL', 'AURA_TEST_PUBLISHABLE_KEY'];
const REF = /^[a-z0-9]{20}$/;
const PUBLISHABLE = /^sb_publishable_[A-Za-z0-9_-]{10,200}$/;

export class ErreurCible extends Error {
  constructor(message) { super(message); this.name = 'ErreurCible'; }
}

/* Rôle d'un jeton JWT (sans vérification de signature), ou ''. */
export function roleJwt(v) {
  const p = String(v || '').split('.');
  if (p.length !== 3 || !p[0].startsWith('eyJ')) return '';
  try { return String(JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8')).role || ''); } catch { return ''; }
}

/* Une valeur qui ressemble à un secret serveur (jamais acceptée ici). */
export function estSecret(v) {
  const s = String(v || '');
  if (/sb_secret_/i.test(s) || /\bsbp_[A-Za-z0-9]{20,}/.test(s)) return true;
  const role = roleJwt(s.trim());
  return role !== '' && role !== 'anon';
}

const val = (env, k) => String(env[k] ?? '').trim();

/* Configuration du serveur local de test.
   · aucune des trois variables → { mode: 'p15' } : site servi tel quel ;
   · sinon les trois doivent être présentes et valides, ou ErreurCible. */
export function lireCible(env) {
  const presentes = VARIABLES.filter((k) => val(env, k) !== '');
  if (presentes.length === 0) return { mode: 'p15' };
  const manquantes = VARIABLES.filter((k) => val(env, k) === '');
  if (manquantes.length) throw new ErreurCible('variable(s) manquante(s) : ' + manquantes.join(', ') + ' (les trois sont obligatoires, ou aucune pour le mode p15)');

  const ref = val(env, 'AURA_PROJET_TEST');
  const url = val(env, 'AURA_TEST_SUPABASE_URL').replace(/\/+$/, '');
  const cle = val(env, 'AURA_TEST_PUBLISHABLE_KEY');

  for (const k of VARIABLES) {
    if (estSecret(val(env, k))) {
      throw new ErreurCible(k + ' contient une clé SECRÈTE : refusée (seule la clé publishable du projet de test est permise, jamais côté navigateur une clé secrète). Révoquez-la si elle a été exposée.');
    }
  }
  if (!REF.test(ref)) throw new ErreurCible('AURA_PROJET_TEST invalide : identifiant de projet attendu (20 caractères a-z0-9)');
  const prod = val(env, 'AURA_PROJET_PRODUCTION');
  if (prod && prod === ref) throw new ErreurCible('AURA_PROJET_TEST est le projet de PRODUCTION (AURA_PROJET_PRODUCTION) : refusé');
  if (url !== 'https://' + ref + '.supabase.co') {
    throw new ErreurCible('AURA_TEST_SUPABASE_URL ne correspond pas au projet de test déclaré (attendu : https://<AURA_PROJET_TEST>.supabase.co)');
  }
  if (!PUBLISHABLE.test(cle)) {
    throw new ErreurCible('AURA_TEST_PUBLISHABLE_KEY invalide : clé sb_publishable_… attendue');
  }
  return { mode: 'test', ref, url, cle };
}

/* Confirmation explicite avant toute opération qui peut écrire. */
export function confirmationEcriture(env, ref) {
  return val(env, 'AURA_TEST_CONFIRMER') === 'projet-de-test-' + ref;
}

/* Remplace toute valeur sensible connue dans un texte de journal. */
export function masquer(texte, valeurs) {
  let t = String(texte);
  for (const v of valeurs) if (v && v.length >= 6) t = t.split(v).join('«masqué»');
  return t;
}
