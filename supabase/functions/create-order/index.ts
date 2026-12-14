/* =========================================================================
   create-order — point d'entrée Supabase Edge Functions (Deno).
   Toute la logique est dans handler.ts (testée avec Node : supabase/tests/create_order.mjs).

   Secrets à définir dans le projet (jamais dans le dépôt ni le site) :
     supabase secrets set ORDER_ALLOWED_ORIGINS="https://ibrahima-sarr14.github.io"
     supabase secrets set ORDER_HASH_SALT="<chaîne aléatoire d'au moins 32 caractères>"
   SUPABASE_URL, SUPABASE_ANON_KEY et SUPABASE_SERVICE_ROLE_KEY sont fournis
   automatiquement par Supabase à la fonction.
   ========================================================================= */
import { createHandler } from './handler.ts';

const env = (k: string) => Deno.env.get(k) || '';
const salt = env('ORDER_HASH_SALT');
const origins = env('ORDER_ALLOWED_ORIGINS').split(',').map((s) => s.trim()).filter(Boolean);
const missing = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'].filter((k) => !env(k));
if (salt.length < 32) missing.push('ORDER_HASH_SALT (32 caractères minimum)');
if (!origins.length) missing.push('ORDER_ALLOWED_ORIGINS');

const handle = createHandler({
  supabaseUrl: env('SUPABASE_URL'),
  anonKey: env('SUPABASE_ANON_KEY'),
  serviceKey: env('SUPABASE_SERVICE_ROLE_KEY'),
  allowedOrigins: origins,
  hashSalt: salt,
});

Deno.serve((req) => {
  if (missing.length) {
    // Configuration incomplète : aucune commande n'est acceptée (le détail reste dans le journal).
    console.error('create-order: configuration manquante : ' + missing.join(', '));
    return new Response(JSON.stringify({ ok: false, error: 'erreur_interne', message: 'Le service de commande est momentanément indisponible.' }),
      { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
  }
  return handle(req);
});
