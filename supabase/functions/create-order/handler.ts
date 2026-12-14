/* =========================================================================
   create-order — logique de la fonction serveur (sans dépendance externe).

   Rôle : recevoir une commande du site, vérifier la forme de la requête,
   identifier le client connecté, puis appeler la fonction SQL
   public.create_order_checked (limite de commandes + place_order), qui fait
   tout le métier dans UNE transaction : formats actifs, prix et frais
   recalculés depuis la base, réservation atomique du stock, numéro de
   commande, idempotence, instantané des lignes.

   Le navigateur n'envoie AUCUN prix : un champ prix éventuel est ignoré
   (jamais transmis à la base). Rien ici ne recalcule les règles métier déjà
   protégées en SQL ; ce fichier filtre seulement ce qui est manifestement
   malformé, pour répondre vite et ne pas solliciter la base pour rien.

   Utilisé par index.ts (Deno, Supabase Edge Functions) et par les tests
   (Node). Aucun secret n'est écrit ici : tout vient de la configuration.
   ========================================================================= */

export type Config = {
  supabaseUrl: string;          // https://<ref>.supabase.co
  serviceKey: string;           // clé service_role (secret de la fonction, jamais dans le site)
  anonKey: string;              // clé publique, pour interroger l'API d'authentification
  allowedOrigins: string[];     // origines autorisées à appeler la fonction (CORS)
  hashSalt: string;             // sel des empreintes de limite (IP, téléphone)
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

  /* Client connecté : identifiant vérifié par le service d'authentification.
     Jeton invalide ou expiré → refus (le site se reconnecte), jamais « invité ». */
  async function userId(req: Request): Promise<string | null | 'invalid'> {
    const auth = req.headers.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token || jwtRole(token) !== 'authenticated') return null;
    const r = await doFetch(base + '/auth/v1/user', {
      headers: { apikey: cfg.anonKey, Authorization: 'Bearer ' + token },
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
      const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'inconnue';
      const tel = order.customer.phone.replace(/\D/g, '').replace(/^(00)?221(?=\d{9}$)/, '');
      const rateKeys = ['ip:' + await sha256hex(cfg.hashSalt + '|ip|' + ip)];
      if (tel) rateKeys.push('tel:' + await sha256hex(cfg.hashSalt + '|tel|' + tel));

      const r = await doFetch(base + '/rest/v1/rpc/create_order_checked', {
        method: 'POST',
        headers: {
          apikey: cfg.serviceKey,
          Authorization: 'Bearer ' + cfg.serviceKey,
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

/* Ce que le site reçoit : de quoi afficher et rédiger le message WhatsApp.
   Pas d'identifiant interne, pas de coordonnées client (il les a déjà). */
export function publicOrder(s: Record<string, any>) {
  return {
    reference: s.order_number,
    status: s.status,
    replay: !!s.replay,
    prices_were_demo: !!s.prices_were_demo,
    subtotal_xof: s.subtotal_xof,
    delivery_fee_xof: s.delivery_fee_xof,
    total_xof: s.total_xof,
    reservation_expires_at: s.reservation_expires_at || null,
    items: (s.items || []).map((i: Record<string, any>) => ({
      sku: i.sku, name: i.name, brand: i.brand, ml: i.ml,
      unit_price_xof: i.unit_price_xof, quantity: i.quantity, line_total_xof: i.line_total_xof,
    })),
  };
}
