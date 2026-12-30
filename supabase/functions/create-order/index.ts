/* =========================================================================
   create-order — point d'entrée Supabase Edge Functions (Deno).
   Toute la logique est dans handler.ts (testée avec Node : supabase/tests/create_order.mjs).

   Déploiement : SANS la vérification de jeton de la plateforme, car elle ne
   comprend pas les nouvelles clés (sb_publishable_…) et la fonction accepte
   les invités ; handler.ts vérifie lui-même les jetons des clients connectés.
     supabase functions deploy create-order --no-verify-jwt

   Fournis automatiquement par Supabase (rien à faire) :
     SUPABASE_URL
     SUPABASE_SECRET_KEYS, SUPABASE_PUBLISHABLE_KEYS   (nouvelles clés, objets JSON, clé « default »)
     SUPABASE_SERVICE_ROLE_KEY, SUPABASE_ANON_KEY      (anciennes clés, en secours seulement)

   Secrets à définir (jamais dans le dépôt ni le site) :
     supabase secrets set ORDER_ALLOWED_ORIGINS="https://ibrahima-sarr14.github.io"
     supabase secrets set ORDER_HASH_SALT="<chaîne aléatoire d'au moins 32 caractères>"
   Facultatif, seulement après vérification sur le projet (docs/supabase-mise-en-service.md) :
     supabase secrets set ORDER_TRUSTED_IP_HEADER="cf-connecting-ip"

   Configuration incomplète ou clé non reconnue : la fonction refuse TOUTE
   commande (503), sans mode dégradé.
   ========================================================================= */
import { createHandler, resolveKeys } from './handler.ts';

const env = (k: string) => Deno.env.get(k) || '';
const keys = resolveKeys(env);
const salt = env('ORDER_HASH_SALT');
const origins = env('ORDER_ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
const ipHeader = env('ORDER_TRUSTED_IP_HEADER').trim().toLowerCase();
const missing = [...keys.problems];
if (!env('SUPABASE_URL')) missing.push('SUPABASE_URL');
if (salt.length < 32) missing.push('ORDER_HASH_SALT (32 caractères minimum)');
if (!origins.length) missing.push('ORDER_ALLOWED_ORIGINS');
if (ipHeader && !/^[a-z0-9-]{1,40}$/.test(ipHeader)) missing.push('ORDER_TRUSTED_IP_HEADER (nom d\'en-tête invalide)');

const handle = createHandler({
  supabaseUrl: env('SUPABASE_URL'),
  serviceKey: keys.serviceKey,
  publicKey: keys.publicKey,
  publicKeys: keys.publicKeys,
  allowedOrigins: origins,
  hashSalt: salt,
  trustedIpHeader: ipHeader || undefined,
});

Deno.serve((req) => {
  if (missing.length) {
    // Configuration incomplète : aucune commande n'est acceptée (le détail, sans valeur, reste dans le journal).
    console.error('create-order: configuration incomplète : ' + missing.join(', '));
    return new Response(JSON.stringify({ ok: false, error: 'erreur_interne', message: 'Le service de commande est momentanément indisponible.' }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  return handle(req);
});
