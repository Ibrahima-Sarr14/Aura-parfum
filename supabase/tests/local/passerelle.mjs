/* =========================================================================
   passerelle.mjs — Imitation LOCALE de la passerelle Supabase, pour les tests.
   Ne sert jamais en production. Écoute uniquement sur 127.0.0.1.

   · /functions/v1/create-order  → la vraie fonction (functions/create-order/handler.ts)
   · /rest/v1/rpc/<fonction>      → appel SQL, avec le rôle déduit de la clé
                                    (comme PostgREST : clé anon → anon, jeton
                                    client → authenticated, clé service → service_role)
   · /rest/v1/<table>             → lecture « select * » soumise à la RLS
   · /auth/v1/user                → vérifie un jeton de test émis par issueToken()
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
import { randomUUID } from 'node:crypto';
import { createHandler } from '../../functions/create-order/handler.ts';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (claims) => b64({ alg: 'none', typ: 'JWT' }) + '.' + b64(claims) + '.test-' + randomUUID();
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
    if (tokens.has(auth)) return { role: 'authenticated', sub: tokens.get(auth) };
    if (auth === ANON || !auth) return { role: 'anon', sub: null };
    return null;
  }
  /* Une requête SQL dans sa propre transaction, avec rôle et identité simulés. */
  async function asRole(who, sql, params) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`set local role ${who.role}`);
      await c.query(`select set_config('request.jwt.claims', $1, true)`,
        [JSON.stringify(who.sub ? { sub: who.sub, role: who.role } : { role: who.role })]);
      const r = await c.query(sql, params);
      await c.query('commit');
      return r;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally { c.release(); }
  }
  const userObj = (id) => ({ id, aud: 'authenticated', role: 'authenticated',
    email: Object.keys(accounts).find((k) => accounts[k].id === id) || '', app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() });
  /* Filtres PostgREST utilisés par le site : col=eq.valeur, select avec order_items(...) imbriqué. */
  async function readTable(who, table, u, req) {
    const where = [], params = [];
    for (const [k, v] of u.searchParams) {
      if (/^[a-z_]+$/.test(k) && v.startsWith('eq.')) { params.push(v.slice(3)); where.push(`${k}::text = $${params.length}`); }
    }
    let rows = (await asRole(who, `select * from public.${table}${where.length ? ' where ' + where.join(' and ') : ''}`, params)).rows;
    if (table === 'orders' && /order_items\(/.test(u.searchParams.get('select') || '')) {
      const items = (await asRole(who, 'select * from public.order_items')).rows;
      rows = rows.map((r) => ({ ...r, order_items: items.filter((i) => i.order_id === r.id) }));
    }
    if (/vnd\.pgrst\.object/.test(req.headers.accept || '')) return rows.length === 1 ? rows[0] : rows.length ? { __trop: true } : null;
    return rows;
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
        return tokens.has(t) ? send(res, 200, userObj(tokens.get(t))) : send(res, 401, { msg: 'invalid JWT' });
      }
      /* Connexion de test : comptes fictifs passés à startGateway (accounts). */
      if (u.pathname === '/auth/v1/token' && req.method === 'POST') {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        const acc = accounts[b.email];
        if (!acc || acc.password !== b.password) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        const access = fakeJwt({ role: 'authenticated', sub: acc.id, exp: Math.floor(Date.now() / 1000) + 3600 });
        tokens.set(access, acc.id);
        return send(res, 200, { access_token: access, token_type: 'bearer', expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'test-' + randomUUID(), user: userObj(acc.id) });
      }
      if (u.pathname === '/auth/v1/logout') { res.writeHead(204); return res.end(); }
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const who = roleOf(req);
        if (!who) return send(res, 401, { message: 'Invalid API key' });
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
          const r = await asRole(who, `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
            names.map((n) => (args[n] !== null && typeof args[n] === 'object' ? JSON.stringify(args[n]) : args[n])));
          return send(res, 200, r.rows[0].r);
        } catch (e) { return pgError(res, e); }
      }
      if (u.pathname.startsWith('/rest/v1/')) {
        const who = roleOf(req);
        if (!who) return send(res, 401, { message: 'Invalid API key' });
        const table = u.pathname.slice('/rest/v1/'.length);
        if (!/^[a-z_]+$/.test(table)) return send(res, 404, {});
        try {
          if (req.method === 'GET') {
            const out = await readTable(who, table, u, req);
            if (out === null) return send(res, 406, { code: 'PGRST116', message: 'no rows' });
            return send(res, 200, out);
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
    close: () => new Promise((ok) => { server.closeAllConnections?.(); server.close(ok); }),
  };
}
