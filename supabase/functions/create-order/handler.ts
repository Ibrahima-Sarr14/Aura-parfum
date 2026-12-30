/* =========================================================================
   create-order — logique de la fonction serveur (sans dépendance externe).

   Rôle : recevoir une commande du site, vérifier la forme de la requête,
   identifier le client connecté, puis appeler la fonction SQL
   public.create_order_checked (limite de commandes + place_order), qui fait
   tout le métier dans UNE transaction : formats actifs, prix et frais
   recalculés depuis la base, réservation atomique du stock (plafonnée pour
   les commandes non confirmées, migration 11), numéro de commande,
   idempotence, instantané des lignes.

   Le navigateur n'envoie AUCUN prix : un champ prix éventuel est ignoré
   (jamais transmis à la base). Rien ici ne recalcule les règles métier déjà
   protégées en SQL ; ce fichier filtre seulement ce qui est manifestement
   malformé, pour répondre vite et ne pas solliciter la base pour rien.

   Utilisé par index.ts (Deno, Supabase Edge Functions) et par les tests
   (Node). Aucun secret n'est écrit ici : tout vient de la configuration.
   ========================================================================= */

export type Config = {
  supabaseUrl: string;          // https://<ref>.supabase.co
  serviceKey: string;           // clé serveur : sb_secret_… (ou ancienne service_role) — jamais dans le site
  publicKey: string;            // clé publique (sb_publishable_… ou ancienne anon), pour l'API d'authentification
  publicKeys?: string[];        // toutes les clés publiques du projet : envoyées en Bearer, elles valent « invité »
  allowedOrigins: string[];     // origines autorisées à appeler la fonction (CORS)
  hashSalt: string;             // sel des empreintes de limite (IP, téléphone)
  trustedIpHeader?: string;     // en-tête IP posé par la plateforme, vérifié (ex. cf-connecting-ip) ; vide = aucun
  fetch?: typeof fetch;         // injectable pour les tests
  log?: (msg: string) => void;  // journal technique, sans donnée personnelle
};

const MAX_BODY = 16 * 1024;     // une commande réelle pèse moins de 3 Ko
const MAX_LINES = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SKU = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;

/* Erreurs métier de la base (AURA:code) → statut HTTP et message pour le client.
   Seuls ces codes sortent ; toute autre erreur devient « erreur_interne ». */
const PUBLIC_ERRORS: Record<string, [number, string]> = {
  idempotence_absente: [400, 'Requête incomplète. Rechargez la page puis réessayez.'],
  idempotence_conflit: [409, 'Cette commande a changé depuis le premier essai. Vérifiez-la puis confirmez de nouveau.'],
  panier_vide: [400, 'Votre panier est vide.'],
  panier_trop_grand: [400, 'Votre panier contient trop d\'articles différents.'],
  quantite_invalide: [400, 'Une quantité du panier n\'est pas valable (1 à 10 par article).'],
  article_indisponible: [409, 'Un article du panier n\'est plus proposé. Retirez-le puis réessayez.'],
  stock_insuffisant: [409, 'Un article du panier n\'est plus disponible dans la quantité demandée.'],
  ville_inconnue: [400, 'La ville de livraison n\'est pas reconnue.'],
  paiement_inconnu: [400, 'Le moyen de paiement n\'est pas reconnu.'],
  paiement_indisponible_zone: [400, 'Ce moyen de paiement n\'est pas proposé pour cette destination.'],
  nom_invalide: [400, 'Le nom indiqué n\'est pas valable.'],
  telephone_invalide: [400, 'Le numéro de téléphone n\'est pas valable.'],
  email_invalide: [400, 'L\'adresse e-mail n\'est pas valable.'],
  adresse_invalide: [400, 'L\'adresse de livraison est incomplète.'],
  remarques_trop_longues: [400, 'Les remarques sont trop longues.'],
  trop_de_commandes: [429, 'Trop de commandes envoyées en peu de temps. Réessayez dans une heure ou contactez la boutique.'],
  // Demandes de disponibilité (migration 12) : aucun seuil n'est révélé ; WhatsApp reste ouvert.
  demande_en_double: [409, 'Une demande identique est déjà en cours de vérification pour ce numéro. Inutile de la renvoyer : la boutique vous contacte.'],
  trop_de_demandes: [429, 'Plusieurs demandes de disponibilité ont déjà été envoyées récemment. Pour une nouvelle demande, écrivez directement à la boutique sur WhatsApp.'],
  demandes_saturees: [429, 'Les demandes de disponibilité sont momentanément très nombreuses. Écrivez directement à la boutique sur WhatsApp : elle vous répondra.'],
  requete_invalide: [400, 'Requête non valable.'],
};

type Line = { sku: string; qty: number };

export class PublicError extends Error {
  code: string;
  status: number;
  constructor(code: string) {
    super(code);
    this.code = code;
    this.status = (PUBLIC_ERRORS[code] || [500])[0];
  }
}

function str(v: unknown, max: number): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.length > max) throw new PublicError('requete_invalide');
  return v.trim();
}

/* Forme de la requête uniquement ; le fond (formats actifs, zone, téléphone…)
   est vérifié par la base. Tout champ inconnu est ignoré, prix compris. */
export function parseOrder(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PublicError('requete_invalide');
  const b = body as Record<string, unknown>;
  const key = str(b.idempotency_key, 36).toLowerCase();
  if (!UUID.test(key)) throw new PublicError('idempotence_absente');

  if (!Array.isArray(b.items) || b.items.length === 0) throw new PublicError('panier_vide');
  if (b.items.length > MAX_LINES) throw new PublicError('panier_trop_grand');
  const items: Line[] = b.items.map((raw) => {
    if (!raw || typeof raw !== 'object') throw new PublicError('requete_invalide');
    const it = raw as Record<string, unknown>;
    const sku = str(it.sku, 80);
    if (!SKU.test(sku)) throw new PublicError('article_indisponible');
    if (typeof it.qty !== 'number' || !Number.isInteger(it.qty) || it.qty < 1 || it.qty > 10) {
      throw new PublicError('quantite_invalide');
    }
    return { sku, qty: it.qty };   // seuls l'article et la quantité sont transmis
  });

  const c = (b.customer && typeof b.customer === 'object' ? b.customer : {}) as Record<string, unknown>;
  const d = (b.delivery && typeof b.delivery === 'object' ? b.delivery : {}) as Record<string, unknown>;
  return {
    idempotency_key: key,
    items,
    customer: { full_name: str(c.full_name, 200), phone: str(c.phone, 60), email: str(c.email, 250) },
    delivery: { city: str(d.city, 120), district: str(d.district, 200), address: str(d.address, 400) },
    payment_method: str(b.payment_method, 40),
    remarks: str(b.remarks, 1200),
  };
}

/* ---------- Clés Supabase ----------------------------------------------------
   Nouvelles clés : sb_publishable_… / sb_secret_… (pas des JWT). Anciennes :
   anon / service_role (des JWT, abandonnées par Supabase début 2027).
   Une clé qui n'est pas un JWT ne passe JAMAIS en « Authorization: Bearer »
   (la plateforme la refuserait) : uniquement dans l'en-tête apikey. */
export function isJwt(k: string): boolean {
  return /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(k);
}
export function serverHeaders(key: string): Record<string, string> {
  return isJwt(key) ? { apikey: key, Authorization: 'Bearer ' + key } : { apikey: key };
}
const isSecretKey = (k: string) => k.startsWith('sb_secret_') || (isJwt(k) && jwtRole(k) === 'service_role');
const isPublicKey = (k: string) => k.startsWith('sb_publishable_') || (isJwt(k) && jwtRole(k) === 'anon');

function keyDict(raw: string, problems: string[], name: string): Record<string, string> {
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    if (o && typeof o === 'object' && !Array.isArray(o)) {
      return Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'string' && v)) as Record<string, string>;
    }
  } catch { /* signalé ci-dessous, sans reproduire la valeur */ }
  problems.push(name + ' illisible (objet JSON attendu)');
  return {};
}

/* Clés lues dans l'environnement de la fonction. Nouvelles variables d'abord
   (SUPABASE_SECRET_KEYS / SUPABASE_PUBLISHABLE_KEYS, clé « default »), anciennes
   en secours, sans être obligatoires. `problems` ne contient jamais de valeur. */
export function resolveKeys(env: (k: string) => string) {
  const problems: string[] = [];
  const secrets = keyDict(env('SUPABASE_SECRET_KEYS'), problems, 'SUPABASE_SECRET_KEYS');
  const publics = keyDict(env('SUPABASE_PUBLISHABLE_KEYS'), problems, 'SUPABASE_PUBLISHABLE_KEYS');
  const serviceKey = secrets['default'] || env('SUPABASE_SERVICE_ROLE_KEY');
  const legacyAnon = env('SUPABASE_ANON_KEY');
  const publicKey = publics['default'] || legacyAnon;
  if (!serviceKey) problems.push('clé serveur absente (SUPABASE_SECRET_KEYS ou SUPABASE_SERVICE_ROLE_KEY)');
  else if (!isSecretKey(serviceKey)) problems.push('clé serveur non reconnue (sb_secret_… ou service_role attendue)');
  if (!publicKey) problems.push('clé publique absente (SUPABASE_PUBLISHABLE_KEYS ou SUPABASE_ANON_KEY)');
  else if (!isPublicKey(publicKey)) problems.push('clé publique non reconnue (sb_publishable_… ou anon attendue)');
  const publicKeys = [...Object.values(publics), legacyAnon].filter((k) => k && isPublicKey(k));
  return { serviceKey, publicKey, publicKeys, problems };
}

/* Adresse IP fiable : SEULEMENT celle d'un en-tête posé par la plateforme et
   désigné par la configuration (ORDER_TRUSTED_IP_HEADER). x-forwarded-for n'est
   jamais lu : sa première valeur peut être fournie par le navigateur. */
const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

function isValidIPv6(value: string): boolean {
  if (!value || !value.includes(':') || value.includes('%')) return false;

  const compressionCount = value.split('::').length - 1;
  if (compressionCount > 1) return false;

  const compressed = compressionCount === 1;
  const parts = compressed ? value.split('::') : [value];
  const left = parts[0];
  const right = compressed ? parts[1] : '';

  const leftParts = left ? left.split(':') : [];
  const rightParts = right ? right.split(':') : [];
  const groups = [...leftParts, ...rightParts];

  if (groups.some((part) => !part)) return false;

  let ipv4Groups = 0;
  const last = groups[groups.length - 1];

  if (last && last.includes('.')) {
    if (!IPV4.test(last)) return false;
    ipv4Groups = 2;
    groups.pop();
  }

  if (!groups.every((part) => /^[0-9a-f]{1,4}$/i.test(part))) return false;

  const totalGroups = groups.length + ipv4Groups;

  if (compressed) return totalGroups < 8;
  return totalGroups === 8;
}

export function trustedIp(req: Request, header: string | undefined): string | null {
  if (!header) return null;

  const v = (req.headers.get(header) || '').trim();

  return IPV4.test(v) || isValidIPv6(v) ? v.toLowerCase() : null;
}

async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (x) => x.toString(16).padStart(2, '0')).join('');
}

/* Charge utile d'un jeton JWT, SANS vérification : sert seulement à savoir
   s'il faut demander au service d'authentification de le vérifier. */
function jwtRole(token: string): string {
  try {
    const part = token.split('.')[1] || '';
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4));
    const role = JSON.parse(json).role;
    return typeof role === 'string' ? role : '';
  } catch {
    return '';
  }
}

export function createHandler(cfg: Config) {
  const doFetch = cfg.fetch || fetch;
  const log = cfg.log || ((m: string) => console.error(m));
  const base = cfg.supabaseUrl.replace(/\/+$/, '');

  function cors(origin: string | null): Record<string, string> {
    if (!origin || !cfg.allowedOrigins.includes(origin)) return { Vary: 'Origin' };
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Max-Age': '600',
      Vary: 'Origin',
    };
  }
  function reply(status: number, body: unknown, origin: string | null): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        ...cors(origin),
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  function fail(code: string, origin: string | null): Response {
    const [status, message] = PUBLIC_ERRORS[code] || [500, 'Le service de commande est momentanément indisponible. Réessayez dans un instant.'];
    return reply(status, { ok: false, error: PUBLIC_ERRORS[code] ? code : 'erreur_interne', message }, origin);
  }

  const publicKeys = new Set([cfg.publicKey, ...(cfg.publicKeys || [])].filter(Boolean));

  /* Identité du client :
     · aucun en-tête Authorization, ou une clé PUBLIQUE du projet → invité
       (une clé publique n'est jamais une identité) ;
     · un jeton utilisateur (JWT de rôle « authenticated ») → vérifié par le
       service d'authentification de Supabase ; refusé s'il est invalide ou expiré ;
     · toute autre valeur → refus. Jamais « invité » par défaut. */
  async function userId(req: Request): Promise<string | null | 'invalid'> {
    const auth = req.headers.get('authorization');
    if (auth === null || auth.trim() === '') return null;
    if (!/^Bearer /.test(auth)) return 'invalid';
    const token = auth.slice(7).trim();
    if (publicKeys.has(token)) return null;
    if (!isJwt(token) || jwtRole(token) !== 'authenticated') return 'invalid';
    const r = await doFetch(base + '/auth/v1/user', {
      headers: { apikey: cfg.publicKey, Authorization: 'Bearer ' + token },
    });
    if (!r.ok) return 'invalid';
    const u = await r.json().catch(() => null);
    return u && typeof u.id === 'string' && UUID.test(u.id) ? u.id : 'invalid';
  }

  return async function handle(req: Request): Promise<Response> {
    const origin = req.headers.get('origin');
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: cfg.allowedOrigins.includes(origin || '') ? 204 : 403, headers: cors(origin) });
    }
    if (req.method !== 'POST') return reply(405, { ok: false, error: 'methode_interdite', message: 'Méthode non autorisée.' }, origin);
    // Un navigateur envoie toujours Origin sur un POST entre sites : une origine inconnue est refusée.
    if (origin && !cfg.allowedOrigins.includes(origin)) return reply(403, { ok: false, error: 'origine_refusee', message: 'Origine non autorisée.' }, origin);
    if (!(req.headers.get('content-type') || '').toLowerCase().startsWith('application/json')) return fail('requete_invalide', origin);
    const declared = Number(req.headers.get('content-length') || '0');
    if (declared > MAX_BODY) return reply(413, { ok: false, error: 'requete_trop_grande', message: 'Requête trop volumineuse.' }, origin);

    let order;
    try {
      const raw = await req.text();
      if (raw.length > MAX_BODY) return reply(413, { ok: false, error: 'requete_trop_grande', message: 'Requête trop volumineuse.' }, origin);
      let body: unknown;
      try { body = JSON.parse(raw); } catch { throw new PublicError('requete_invalide'); }
      order = parseOrder(body);
    } catch (e) {
      if (e instanceof PublicError) return fail(e.code, origin);
      return fail('requete_invalide', origin);
    }

    try {
      const uid = await userId(req);
      if (uid === 'invalid') {
        return reply(401, { ok: false, error: 'session_expiree', message: 'Votre session a expiré. Reconnectez-vous puis confirmez de nouveau.' }, origin);
      }

      // Empreintes salées (aucune IP ni aucun numéro en clair dans la base).
      // Limite par IP SEULEMENT avec une IP vérifiée (en-tête désigné par la
      // configuration) : sans elle, aucun compteur commun, qui bloquerait tous
      // les clients à cause d'un seul abus. Le stock reste protégé par les
      // plafonds de la base (stock tenu par les commandes non confirmées).
      const ip = trustedIp(req, cfg.trustedIpHeader);
      if (!ip && cfg.trustedIpHeader) log('create-order: en-tête IP de confiance absent ou invalide');
      const tel = order.customer.phone.replace(/\D/g, '').replace(/^(00)?221(?=\d{9}$)/, '');
      const rateKeys: string[] = [];
      if (ip) rateKeys.push('ip:' + await sha256hex(cfg.hashSalt + '|ip|' + ip));
      if (tel) rateKeys.push('tel:' + await sha256hex(cfg.hashSalt + '|tel|' + tel));

      const r = await doFetch(base + '/rest/v1/rpc/create_order_checked', {
        method: 'POST',
        headers: {
          ...serverHeaders(cfg.serviceKey),   // sb_secret_… : en-tête apikey seulement
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({
          p_idempotency_key: order.idempotency_key,
          p_items: order.items,
          p_customer: order.customer,
          p_delivery: order.delivery,
          p_payment_method: order.payment_method,
          p_remarks: order.remarks || null,
          p_auth_user_id: uid,
          p_rate_keys: rateKeys,
        }),
      });
      const data = await r.json().catch(() => null);
      if (!r.ok) {
        const m = /AURA:([a-z_]+)/.exec(String(data && data.message || ''));
        if (m && PUBLIC_ERRORS[m[1]]) return fail(m[1], origin);
        log('create-order: refus base ' + r.status + ' ' + String(data && data.code || ''));
        return fail('erreur_interne', origin);
      }
      return reply(200, { ok: true, order: publicOrder(data) }, origin);
    } catch (e) {
      log('create-order: erreur ' + (e instanceof Error ? e.name : 'inconnue'));
      return fail('erreur_interne', origin);
    }
  };
}

/* Message destiné au client, selon le statut renvoyé par la base. Une demande
   de disponibilité (a_verifier) n'est JAMAIS présentée comme une commande
   confirmée, et aucun paiement n'est demandé avant la confirmation. */
export function customerMessage(status: string, reserved: boolean): string {
  switch (status) {
    case 'a_verifier':
      return 'Demande de disponibilité enregistrée. Ce n\'est pas encore une commande confirmée : '
        + 'la boutique vérifie le stock et vous contacte avant toute confirmation. Aucun paiement ne vous sera demandé d\'ici là.';
    case 'a_chiffrer':
      return 'Commande enregistrée. Les frais de livraison vers votre destination sont à chiffrer : '
        + 'la boutique vous les communique et confirme votre commande avant tout paiement.';
    case 'en_attente':
      return reserved
        ? 'Commande enregistrée. Vos articles sont réservés jusqu\'à l\'échéance indiquée ; la boutique vous contacte pour confirmer la commande et le paiement.'
        : 'Commande enregistrée. La boutique vous contacte pour confirmer la disponibilité et le paiement.';
    default:
      return 'Commande enregistrée. La boutique vous contacte pour la suite.';
  }
}

/* Ce que le site reçoit : de quoi afficher et rédiger le message WhatsApp.
   Pas d'identifiant interne, pas de coordonnées client (il les a déjà). */
export function publicOrder(s: Record<string, any>) {
  const request = s.status === 'a_verifier';
  return {
    reference: s.order_number,
    status: s.status,
    // « demande_disponibilite » : pas une commande confirmée, rien de réservé, aucun paiement.
    kind: request ? 'demande_disponibilite' : 'commande',
    status_message: customerMessage(s.status, !!s.reservation_expires_at),
    replay: !!s.replay,
    prices_were_demo: !!s.prices_were_demo,
    subtotal_xof: s.subtotal_xof,
    delivery_fee_xof: s.delivery_fee_xof,
    total_xof: s.total_xof,
    reservation_expires_at: s.reservation_expires_at || null,
    // Vrai pour une demande de disponibilité : le stock sera vérifié et réservé par la boutique.
    stock_confirmation_pending: request,
    items: (s.items || []).map((i: Record<string, any>) => ({
      sku: i.sku, name: i.name, brand: i.brand, ml: i.ml,
      unit_price_xof: i.unit_price_xof, quantity: i.quantity, line_total_xof: i.line_total_xof,
    })),
  };
}
