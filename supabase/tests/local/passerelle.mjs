/* =========================================================================
   passerelle.mjs — Imitation LOCALE de la passerelle Supabase, pour les tests.
   Ne sert jamais en production. Écoute uniquement sur 127.0.0.1.

   · /functions/v1/create-order  → la vraie fonction (functions/create-order/handler.ts)
   · /rest/v1/rpc/<fonction>      → appel SQL, avec le rôle déduit de la clé
                                    (comme PostgREST : clé anon → anon, jeton
                                    client → authenticated, clé service → service_role)
   · /rest/v1/<table>             → lecture « select * » soumise à la RLS
   · /auth/v1/user                → vérifie un jeton de test émis par issueToken()
   · /auth/v1/token, /factors…    → connexion de test et double authentification
                                    IMITÉE (TOTP : code fixe du compte, aucun
                                    vrai calcul) ; le jeton porte « aal » (aal1,
                                    puis aal2 après validation), comme Supabase Auth
   · le reste                     → fichiers du site ; config.js reçoit l'adresse
                                    de cette passerelle et une clé anon de test.
   Clés et jetons : chaînes fictives générées au démarrage, jamais de vraies clés.

   Deux jeux de clés, comme Supabase :
   · keys: 'new' (défaut) — sb_publishable_… / sb_secret_… (pas des JWT) :
     comme la vraie plateforme, une telle clé envoyée en « Authorization:
     Bearer » est refusée (« Invalid JWT ») ; elle n'est admise que dans apikey ;
   · keys: 'legacy' — anciennes clés anon / service_role (des JWT).
   verifyJwt: true imite la vérification de jeton de la plateforme devant la
   fonction (déploiement SANS --no-verify-jwt) ; par défaut : désactivée.
   trustedIpHeader : transmis à la fonction (ORDER_TRUSTED_IP_HEADER).
   ========================================================================= */
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';
import { randomUUID, createHmac } from 'node:crypto';
import { createHandler } from '../../functions/create-order/handler.ts';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
/* TOTP (RFC 6238, SHA-1, 6 chiffres, pas de 30 s) depuis un secret base32 : secrets FICTIFS des tests. */
function totpCode(secret, t) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '';
  for (const c of String(secret).toUpperCase().replace(/[\s=]/g, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((x) => parseInt(x, 2)));
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', key).update(ctr).digest(); const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
// Signature fictive, en base64url valide (comme un vrai jeton) : jamais vérifiable.
const fakeJwt = (claims) => b64({ alg: 'none', typ: 'JWT' }) + '.' + b64(claims) + '.' + Buffer.from('test-' + randomUUID()).toString('base64url');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary' };

export async function startGateway({ pool, root, port = 0, log = () => {}, onTest = null, accounts = {},
  keys = 'new', verifyJwt = false, trustedIpHeader } = {}) {
  const fictive = (kind) => 'sb_' + kind + '_test' + randomUUID().replace(/-/g, '');   // clé fictive, jamais réelle
  const ANON = keys === 'new' ? fictive('publishable') : fakeJwt({ role: 'anon', ref: 'test' });
  const SERVICE = keys === 'new' ? fictive('secret') : fakeJwt({ role: 'service_role', ref: 'test' });
  const isJwt = (k) => /^eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(k);
  const tokens = new Map();               // jeton client → identifiant utilisateur
  const meta = new Map();                 // jeton client → { aal, sid, amr } (connexion de test)
  const refreshes = new Map();            // jeton de renouvellement → { sub, aal, sid, amr }
  const factors = new Map();              // utilisateur → [{ id, factor_type, status, friendly_name }]
  for (const acc of Object.values(accounts)) {
    if (acc.totp === 'verified') factors.set(acc.id, [{ id: randomUUID(), factor_type: 'totp', status: 'verified', friendly_name: 'Test' }]);
  }
  const state = { mode: 'ok', calls: 0 };  // mode : ok | down | drop (réponse perdue après traitement)
  let origin = '';
  let handler;

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const readBody = (req) => new Promise((ok, ko) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => ok(Buffer.concat(chunks))); req.on('error', ko);
  });
  function roleOf(req) {
    const key = req.headers.apikey || '';
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    if (auth && !isJwt(auth)) return null;             // plateforme : « Invalid JWT »
    if (key === SERVICE && (auth === SERVICE || (keys === 'new' && !auth))) return { role: 'service_role', sub: null };
    if (key !== ANON && key !== SERVICE) return null;
    if (tokens.has(auth)) return { role: 'authenticated', sub: tokens.get(auth), ...(meta.get(auth) || {}) };
    if (auth === ANON || !auth) return { role: 'anon', sub: null };
    return null;
  }
  /* Refus PostgREST : jeton inconnu ou expiré → « JWT expired » (PGRST301). */
  const refuse = (req, res) => {
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    return auth && isJwt(auth) && auth !== ANON && auth !== SERVICE
      ? send(res, 401, { code: 'PGRST301', message: 'JWT expired' })
      : send(res, 401, { message: 'Invalid API key' });
  };
  /* Une requête SQL dans sa propre transaction, avec rôle et identité simulés. */
  async function asRole(who, sql, params) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local role ${who.role}`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify(who.sub ? { sub: who.sub, role: who.role, ...(who.aal ? { aal: who.aal, session_id: who.sid } : {}) } : { role: who.role })]);
      const r = await c.query(sql, params);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally { c.release(); }
  }
  const now = () => Math.floor(Date.now() / 1000);
  const userObj = (id) => ({ id, aud: 'authenticated', role: 'authenticated',
    email: Object.keys(accounts).find((k) => accounts[k].id === id) || '', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString(),
    factors: (factors.get(id) || []).map((f) => ({ ...f, created_at: new Date(0).toISOString(), updated_at: new Date(0).toISOString() })) });
  /* Session de test : jeton d'accès (JWT fictif) portant aal, comme Supabase Auth. */
  function session(sub, aal, sid, amr) {
    const exp = now() + 3600;
    const access = fakeJwt({ role: 'authenticated', sub, aal, session_id: sid, amr, exp });
    tokens.set(access, sub); meta.set(access, { aal, sid, amr });
    const refresh = 'test-' + randomUUID();
    refreshes.set(refresh, { sub, aal, sid, amr });
    return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refresh, user: userObj(sub) };
  }
  const authOf = (req) => { const t = (req.headers.authorization || '').replace(/^Bearer /, ''); return tokens.has(t) ? { t, sub: tokens.get(t), ...(meta.get(t) || {}) } : null; };
  /* Fin de session (expiration simulée) : jetons d'accès et de renouvellement refusés. */
  function endSessions(sub) {
    for (const [t, id] of [...tokens]) if (id === sub && meta.has(t)) { tokens.delete(t); meta.delete(t); }
    for (const [r, v] of [...refreshes]) if (v.sub === sub) refreshes.delete(r);
  }
  /* Sous-ensemble de PostgREST utilisé par le site et l'administration :
     select=col,col,order_items(col,…)
     filtres col=[not.]eq|neq|lt|gt|lte|gte|in|is|like|ilike.valeur, arbres or=(…)/and=(…)
     avec and(…)/or(…) imbriqués et valeurs entre guillemets
     order=col.asc|desc[,col…] · limit · offset
     Prefer: count=exact → Content-Range « début-fin/total » (total indépendant de limit/offset).
     Les comparaisons sont typées par PostgreSQL (comme PostgREST) ; tout passe
     par la RLS du rôle appelant. Syntaxe non imitée → 400, jamais un faux résultat. */
  function selectCols(sel) {
    const parts = []; let depth = 0, cur = '';
    for (const ch of sel || '*') { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && !depth) { parts.push(cur.trim()); cur = ''; } else cur += ch; }
    if (cur.trim()) parts.push(cur.trim());
    const cols = [], embeds = {};
    for (const p of parts) {
      const m = /^([a-z_]+)\(([a-z_, *]*)\)$/.exec(p);
      if (m) embeds[m[1]] = m[2].split(',').map((x) => x.trim()).filter(Boolean);
      else if (p === '*' || /^[a-z_]+$/.test(p)) cols.push(p);
      else return null;
    }
    return { cols: cols.length ? cols : (Object.keys(embeds).length ? [] : ['*']), embeds };
  }
  const pick = (row, cols) => (cols.includes('*') ? row : Object.fromEntries(cols.filter((c) => c in row).map((c) => [c, row[c]])));
  // Découpe « a,b(c,d),"e,f" » au premier niveau (parenthèses et guillemets respectés).
  function splitTop(str) {
    const out = []; let depth = 0, q = false, cur = '';
    for (const ch of str) {
      if (ch === '"') q = !q;
      if (!q && ch === '(') depth++;
      if (!q && ch === ')') depth--;
      if (!q && !depth && ch === ',') { out.push(cur); cur = ''; } else cur += ch;
    }
    if (depth || q) throw new Error('syntaxe');
    out.push(cur);
    return out;
  }
  const unq = (v) => (/^".*"$/.test(v) ? v.slice(1, -1) : v);
  const CMP = { eq: '=', neq: '<>', lt: '<', gt: '>', lte: '<=', gte: '>=' };
  // « col », « [not.]op.valeur » → fragment SQL paramétré
  function cond(col, expr, params) {
    if (!/^[a-z_]+$/.test(col)) throw new Error('colonne');
    let neg = false;
    if (expr.startsWith('not.')) { neg = true; expr = expr.slice(4); }
    const m = /^([a-z]+)\.([\s\S]*)$/.exec(expr);
    if (!m) throw new Error('filtre');
    const [, op, raw] = m;
    let sql;
    if (CMP[op]) { params.push(unq(raw)); sql = `${col} ${CMP[op]} $${params.length}`; }
    else if (op === 'in') {
      if (!/^\(.*\)$/.test(raw)) throw new Error('in');
      params.push(splitTop(raw.slice(1, -1)).filter((x) => x !== '').map(unq));
      sql = `${col}::text = any($${params.length}::text[])`;
    } else if (op === 'is') {
      if (!/^(null|true|false|unknown)$/.test(raw)) throw new Error('is');
      sql = `${col} is ${raw}`;
    } else if (op === 'like' || op === 'ilike') {
      params.push(unq(raw).replace(/\*/g, '%')); sql = `${col}::text ${op} $${params.length}`;
    } else throw new Error('opérateur ' + op);
    return neg ? `not (${sql})` : sql;
  }
  // Arbre logique « or=(…) » : éléments « col.op.v », « and(…) », « or(…) », « not.and(…) ».
  function tree(kind, inner, params) {
    const parts = splitTop(inner).map((it) => {
      const g = /^(not\.)?(and|or)\(([\s\S]*)\)$/.exec(it);
      if (g) { const t = tree(g[2], g[3], params); return g[1] ? `not ${t}` : t; }
      const d = it.indexOf('.');
      if (d < 1) throw new Error('filtre');
      return cond(it.slice(0, d), it.slice(d + 1), params);
    });
    return '(' + parts.join(kind === 'or' ? ' or ' : ' and ') + ')';
  }
  async function readTable(who, table, u, req) {
    const where = [], params = [];
    try {
      for (const [k, v] of u.searchParams) {
        if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
        if (k === 'or' || k === 'and' || k === 'not.or' || k === 'not.and') {
          if (!/^\(.*\)$/.test(v)) throw new Error('arbre');
          const t = tree(k.replace('not.', ''), v.slice(1, -1), params);
          where.push(k.startsWith('not.') ? `not ${t}` : t);
        } else if (/^[a-z_]+$/.test(k)) where.push(cond(k, v, params));
        else throw new Error('filtre de ressource imbriquée non imité');
      }
    } catch (e) { return { __err: e.message }; }
    const sel = selectCols(u.searchParams.get('select'));
    if (!sel) return { __err: 'select' };
    const ord = [];
    for (const o of (u.searchParams.get('order') || '').split(',').filter(Boolean)) {
      const m = /^([a-z_]+)(?:\.(asc|desc))?(?:\.(nullsfirst|nullslast))?$/.exec(o);
      if (!m) return { __err: 'order' };
      ord.push(`${m[1]} ${m[2] || 'asc'}${m[3] ? (m[3] === 'nullsfirst' ? ' nulls first' : ' nulls last') : ''}`);
    }
    const limit = u.searchParams.has('limit') ? Number(u.searchParams.get('limit')) : null;
    const offset = Number(u.searchParams.get('offset')) || 0;
    if ((limit !== null && !(limit >= 0)) || offset < 0) return { __err: 'limit' };
    const w = where.length ? ' where ' + where.join(' and ') : '';
    const counted = /count=exact/.test(req.headers.prefer || '');
    const total = counted ? Number((await asRole(who, `select count(*)::int n from public.${table}${w}`, params)).rows[0].n) : null;
    // to_json : mêmes valeurs que PostgREST (horodatages en microsecondes, nombres en JSON)
    // Colonnes demandées seulement, comme PostgREST : les droits par colonne
    // s'appliquent (« select=* » sur une table à droits partiels → 42501).
    const want = sel.cols.length && !sel.cols.includes('*')
      ? [...new Set([...sel.cols, ...(table === 'orders' && sel.embeds.order_items ? ['id'] : [])])].join(', ') : '*';
    let rows = (await asRole(who, `select to_json(t) r from (select ${want} from public.${table}${w}` +
      (ord.length ? ' order by ' + ord.join(', ') : '') + (limit !== null ? ` limit ${Math.min(limit, 1000)}` : '') +
      (offset ? ` offset ${offset}` : '') + ') t', params)).rows.map((x) => x.r);
    if (table === 'orders' && sel.embeds.order_items) {
      const ids = rows.map((r) => r.id);
      const items = ids.length ? (await asRole(who, 'select to_json(i) r from public.order_items i where order_id = any($1::uuid[])', [ids])).rows.map((x) => x.r) : [];
      rows = rows.map((r) => ({ ...pick(r, sel.cols), order_items: items.filter((i) => i.order_id === r.id).map((i) => pick(i, sel.embeds.order_items.length ? sel.embeds.order_items : ['*'])) }));
    } else rows = rows.map((r) => pick(r, sel.cols));
    if (/vnd\.pgrst\.object/.test(req.headers.accept || '')) return rows.length === 1 ? rows[0] : rows.length ? { __trop: true } : null;
    return Object.defineProperties(rows, { __total: { value: total }, __offset: { value: offset } });
  }
  const pgError = (res, e) => send(res, e.code === '42501' ? 401 : e.code === 'P0001' ? 400 : 500,
    { code: e.code, message: e.message });

  /* fetch de la fonction serveur vers « Supabase » : appels directs, sans réseau. */
  async function internalFetch(url, init = {}) {
    const u = new URL(url);
    const headers = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const fakeReq = { headers };
    if (u.pathname === '/auth/v1/user') {
      const t = (headers.authorization || '').replace(/^Bearer /, '');
      if (headers.apikey !== ANON) return new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 });
      return tokens.has(t) ? new Response(JSON.stringify({ id: tokens.get(t) }), { status: 200 })
        : new Response(JSON.stringify({ msg: 'invalid JWT' }), { status: 401 });
    }
    if (u.pathname === '/rest/v1/rpc/create_order_checked') {
      const who = roleOf(fakeReq);
      if (!who) return new Response(JSON.stringify({ message: 'Invalid API key' }), { status: 401 });
      const a = JSON.parse(init.body);
      try {
        const r = await asRole(who, `select public.create_order_checked($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6, $7::uuid, $8::text[]) as r`,
          [a.p_idempotency_key, JSON.stringify(a.p_items), JSON.stringify(a.p_customer), JSON.stringify(a.p_delivery),
           a.p_payment_method, a.p_remarks, a.p_auth_user_id, a.p_rate_keys]);
        return new Response(JSON.stringify(r.rows[0].r), { status: 200 });
      } catch (e) {
        return new Response(JSON.stringify({ code: e.code, message: e.message }), { status: e.code === '42501' ? 401 : e.code === 'P0001' ? 400 : 500 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    try {
      if (u.pathname === '/__test/mode') { state.mode = u.searchParams.get('m') || 'ok'; return send(res, 200, { mode: state.mode }); }
      if (u.pathname.startsWith('/__test/') && onTest) return send(res, 200, await onTest(u.pathname.slice(8), u.searchParams));

      if (u.pathname === '/functions/v1/create-order') {
        if (req.method === 'POST') state.calls++;
        if (verifyJwt && req.method !== 'OPTIONS') {
          // Vérification de jeton de la plateforme : seul un JWT connu passe.
          const a = (req.headers.authorization || '').replace(/^Bearer /, '');
          if (!a || !isJwt(a) || !(a === ANON || a === SERVICE || tokens.has(a))) return send(res, 401, { msg: 'Invalid JWT' });
        }
        if (state.mode === 'down' && req.method === 'POST') { req.socket.destroy(); return; }
        const body = req.method === 'POST' ? await readBody(req) : undefined;
        const r = await handler(new Request(origin + u.pathname, { method: req.method, headers: req.headers, body }));
        if (state.mode === 'drop' && req.method === 'POST') { state.mode = 'ok'; req.socket.destroy(); return; }   // traité, réponse perdue
        res.writeHead(r.status, Object.fromEntries(r.headers));
        return res.end(await r.text());
      }
      if (u.pathname === '/auth/v1/user') {
        const t = (req.headers.authorization || '').replace(/^Bearer /, '');
        return tokens.has(t) ? send(res, 200, userObj(tokens.get(t))) : send(res, 403, { code: 'bad_jwt', msg: 'invalid JWT: token is expired' });
      }
      /* Connexion de test : comptes fictifs passés à startGateway (accounts). */
      if (u.pathname === '/auth/v1/token' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        if (u.searchParams.get('grant_type') === 'refresh_token') {
          const r = refreshes.get(b.refresh_token);
          if (!r) return send(res, 400, { code: 'refresh_token_not_found', error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' });
          refreshes.delete(b.refresh_token);
          return send(res, 200, session(r.sub, r.aal, r.sid, r.amr));
        }
        const acc = accounts[b.email];
        if (!acc || acc.password !== b.password) return send(res, 400, { code: 'invalid_credentials', error: 'invalid_grant', error_description: 'Invalid login credentials' });
        return send(res, 200, session(acc.id, 'aal1', randomUUID(), [{ method: 'password', timestamp: now() }]));
      }
      if (u.pathname === '/auth/v1/logout') {
        const a = authOf(req);
        if (a) { tokens.delete(a.t); meta.delete(a.t); for (const [r, v] of [...refreshes]) if (v.sid === a.sid) refreshes.delete(r); }
        res.writeHead(204); return res.end();
      }
      /* Double authentification IMITÉE (TOTP) : code accepté = accounts[…].totpCode (fixe), ou un vrai
         code RFC 6238 calculé depuis accounts[…].totpSecret (base32 fictif ; fenêtre ±30 s). */
      const fm = /^\/auth\/v1\/factors(?:\/([0-9a-f-]{36}))?(?:\/(challenge|verify))?$/.exec(u.pathname);
      if (fm) {
        const a = authOf(req);
        if (!a) return send(res, 401, { code: 'bad_jwt', msg: 'invalid JWT' });
        const list = factors.get(a.sub) || [];
        const b = req.method === 'POST' ? JSON.parse((await readBody(req)).toString() || '{}') : {};
        if (!fm[1] && req.method === 'POST') {
          if (b.factor_type !== 'totp') return send(res, 422, { code: 'validation_failed', msg: 'factor_type' });
          const f = { id: randomUUID(), factor_type: 'totp', status: 'unverified', friendly_name: b.friendly_name || '' };
          factors.set(a.sub, [...list, f]);
          return send(res, 200, { id: f.id, type: 'totp', friendly_name: f.friendly_name,
            totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/><path d="M1 1h3v3H1zM6 1h3v3H6zM1 6h3v3H1z"/></svg>',
              secret: 'TESTSECRETFICTIF', uri: 'otpauth://totp/Test:fictif?secret=TESTSECRETFICTIF' } });
        }
        const f = list.find((x) => x.id === fm[1]);
        if (!f) return send(res, 404, { code: 'mfa_factor_not_found', msg: 'Factor not found' });
        if (req.method === 'DELETE' && !fm[2]) { factors.set(a.sub, list.filter((x) => x !== f)); return send(res, 200, { id: f.id }); }
        if (fm[2] === 'challenge') return send(res, 200, { id: randomUUID(), type: 'totp', expires_at: now() + 300 });
        if (fm[2] === 'verify') {
          const acc = Object.values(accounts).find((x) => x.id === a.sub);
          const bon = acc && ((acc.totpCode && String(b.code) === acc.totpCode)
            || (acc.totpSecret && [-1, 0, 1].some((d) => totpCode(acc.totpSecret, Date.now() + d * 30000) === String(b.code))));
          if (!bon) return send(res, 422, { code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' });
          f.status = 'verified';
          for (const [r, v] of [...refreshes]) if (v.sid === a.sid) refreshes.delete(r);
          tokens.delete(a.t); meta.delete(a.t);
          return send(res, 200, session(a.sub, 'aal2', a.sid, [{ method: 'totp', timestamp: now() }, ...(a.amr || [])]));
        }
        return send(res, 405, {});
      }
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const who = roleOf(req);
        if (!who) return refuse(req, res);
        const fn = u.pathname.slice('/rest/v1/rpc/'.length);
        if (!/^[a-z_]+$/.test(fn)) return send(res, 404, {});
        if (fn === 'create_order_checked') {   // tableau text[] : même traitement que l'appel interne de la fonction
          const r = await internalFetch(origin + u.pathname, { headers: req.headers, body: (await readBody(req)).toString() });
          res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8' });
          return res.end(await r.text());
        }
        const args = JSON.parse((await readBody(req)).toString() || '{}');
        const names = Object.keys(args).filter((k) => /^p_[a-z_]+$/.test(k));
        try {
          // to_json : comme PostgREST, une fonction qui renvoie une ligne (ex. public.orders) donne un objet JSON ;
          // une fonction « returns table / setof » donne un tableau JSON de toutes ses lignes.
          const appelSql = `public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')})`;
          const vals = names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n]));
          const ens = (await asRole(who, `select coalesce(bool_or(proretset), false) as s from pg_catalog.pg_proc
                                           where proname = $1 and pronamespace = 'public'::regnamespace`, [fn])).rows[0].s;
          const r = await asRole(who, ens ? `select coalesce(json_agg(x), '[]'::json) as r from ${appelSql} x`
                                          : `select to_json(${appelSql}) as r`, vals);
          return send(res, 200, r.rows[0].r);
        } catch (e) { return pgError(res, e); }
      }
      if (u.pathname.startsWith('/rest/v1/')) {
        const who = roleOf(req);
        if (!who) return refuse(req, res);
        const table = u.pathname.slice('/rest/v1/'.length);
        if (!/^[a-z_]+$/.test(table)) return send(res, 404, {});
        try {
          if (req.method === 'GET' || req.method === 'HEAD') {
            const out = await readTable(who, table, u, req);
            if (out && out.__err) return send(res, 400, { code: 'PGRST100', message: 'requête non imitée par la passerelle de test : ' + out.__err });
            if (out === null) return send(res, 406, { code: 'PGRST116', message: 'no rows' });
            const counted = Array.isArray(out) && out.__total !== null && out.__total !== undefined;
            const head = counted ? { 'Content-Range': (out.length ? out.__offset + '-' + (out.__offset + out.length - 1) : '*') + '/' + out.__total } : {};
            if (req.method === 'HEAD') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', ...head }); return res.end(); }
            return send(res, 200, out, head);
          }
          if (req.method === 'PATCH') {
            const row = JSON.parse((await readBody(req)).toString() || '{}');
            const cols = Object.keys(row).filter((k) => /^[a-z_]+$/.test(k));
            const [fk, fv] = [...u.searchParams].find(([k, v]) => /^[a-z_]+$/.test(k) && v.startsWith('eq.')) || [];
            if (!fk) return send(res, 400, {});
            await asRole(who, `update public.${table} set ${cols.map((c, i) => `${c} = $${i + 1}`).join(', ')} where ${fk}::text = $${cols.length + 1}`,
              [...cols.map((k) => row[k]), fv.slice(3)]);
            res.writeHead(204); return res.end();
          }
          if (req.method === 'POST') {
            const row = JSON.parse((await readBody(req)).toString() || '{}');
            const cols = Object.keys(row).filter((k) => /^[a-z_]+$/.test(k));
            await asRole(who, `insert into public.${table} (${cols.join(', ')}) values (${cols.map((_, i) => '$' + (i + 1)).join(', ')})`,
              cols.map((k) => (row[k] !== null && typeof row[k] === 'object' ? JSON.stringify(row[k]) : row[k])));
            return send(res, 201, '');
          }
          return send(res, 405, {});
        } catch (e) { return pgError(res, e); }
      }

      // Fichiers du site
      let path = decodeURIComponent(u.pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = resolve(join(root, path));
      if (!file.startsWith(resolve(root) + sep)) return send(res, 403, {});
      let data = await readFile(file);
      if (path === '/assets/js/config.js') {
        data = Buffer.from(data.toString()
          .replace('"supabaseUrl": ""', `"supabaseUrl": "${origin}"`)
          .replace('"supabaseAnonKey": ""', `"supabaseAnonKey": "${ANON}"`));
      }
      res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
    } catch (e) {
      if (e.code === 'ENOENT') return send(res, 404, {});
      log('passerelle : ' + e.message);
      if (!res.headersSent) send(res, 500, {});
    }
  });

  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  origin = 'http://127.0.0.1:' + server.address().port;
  handler = createHandler({
    supabaseUrl: origin, serviceKey: SERVICE, publicKey: ANON, publicKeys: [ANON],
    allowedOrigins: [origin], hashSalt: 'sel-de-test-' + randomUUID(), fetch: internalFetch, log, trustedIpHeader,
  });
  return {
    origin, ANON, SERVICE, keys, state, server,
    issueToken(userId) { const t = fakeJwt({ role: 'authenticated', sub: userId }); tokens.set(t, userId); return t; },
    forgeToken(userId) { return fakeJwt({ role: 'authenticated', sub: userId }); },   // jamais émis : doit être refusé
    endSessions,                                                                     // expiration simulée des sessions d'un utilisateur
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }),
  };
}
