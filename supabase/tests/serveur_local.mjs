/* =========================================================================
   serveur_local.mjs — Le site en mode « Supabase configuré », servi en local
   avec la vraie fonction create-order et une base PostgreSQL de test, pour
   tester le parcours de commande dans un navigateur. Jamais en production.
     node supabase/tests/serveur_local.mjs --pg-dir C:/outils/pg \
       --pg-url postgresql://postgres@127.0.0.1:55432/postgres [--port 8790]
   Puis ouvrir http://127.0.0.1:8790/ . Données fictives ; base supprimée à l'arrêt (Ctrl+C).
   Contrôles de test (127.0.0.1 uniquement) :
     /__test/mode?m=ok|down|drop     service normal, injoignable, réponse perdue
     /__test/prix?sku=…&prix=…       change un prix DANS LA BASE DE TEST (prix affiché par le site inchangé)
     /__test/stock?sku=…&n=…         réception de n unités (stock suivi)
     /__test/expirer                 fait expirer toutes les réservations actives
     /__test/etat                    commandes, réservations et appels reçus
   ========================================================================= */
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
if (arg('pg-url')) process.env.PG_URL = arg('pg-url');
if (arg('pg-dir')) process.env.PG_DIR = arg('pg-dir');
if (!process.env.PG_URL) { console.error('--pg-url requis'); process.exit(2); }
const { openDb, prepare } = await import('./run_local.mjs');
const { startGateway } = await import('./local/passerelle.mjs');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const db = await openDb();
await prepare(db);
await db.exec(`insert into public.admin_users (user_id, role) values ('d0000000-0000-4000-8000-00000000000d', 'gestion');`);
const sku = (s) => (/^[A-Z0-9-]{1,80}$/.test(s || '') ? s : null);

const gw = await startGateway({
  pool: db.pool, root, port: Number(arg('port', '8790')), log: (m) => console.log(m),
  // Comptes FICTIFS de test (utilisateurs créés par 00_outils.sql, domaine réservé .test)
  accounts: {
    'cliente.a@exemple.test': { id: 'a0000000-0000-4000-8000-00000000000a', password: 'test-local-uniquement-a' },
    'client.b@exemple.test': { id: 'b0000000-0000-4000-8000-00000000000b', password: 'test-local-uniquement-b' },
  },
  async onTest(name, q) {
    if (name === 'prix' && sku(q.get('sku'))) {
      const r = await db.query(`update public.product_variants set price_xof = $2, promo_xof = null where sku = $1 returning sku, price_xof`, [q.get('sku'), Number(q.get('prix'))]);
      return r.rows;
    }
    if (name === 'stock' && sku(q.get('sku'))) {
      await db.query(`select tests.login('d0000000-0000-4000-8000-00000000000d'); set role authenticated;
        select public.admin_record_stock_movement((select id from public.product_variants where sku = '${q.get('sku')}'), 'reception', ${Math.max(1, Math.min(50, Number(q.get('n')) || 1))}, 'Test navigateur', null);
        reset role;`);
      return (await db.query(`select on_hand, reserved from public.inventory i join public.product_variants v on v.id = i.variant_id where sku = $1`, [q.get('sku')])).rows;
    }
    if (name === 'expirer') {
      await db.query(`update public.stock_reservations set expires_at = now() - interval '1 minute' where status = 'active' and expires_at is not null`);
      return (await db.query(`select public.release_expired_reservations() n`)).rows;
    }
    if (name === 'annuler' && q.get('ref')) {
      await db.query(`select tests.login('d0000000-0000-4000-8000-00000000000d'); set role authenticated;`);
      await db.query(`select public.admin_set_order_status((select id from public.orders where order_number = $1), 'annulee', 'Test navigateur')`, [q.get('ref')]);
      await db.query('reset role');
      return { ok: true };
    }
    if (name === 'etat') {
      return {
        appels: gw.state.calls,
        commandes: (await db.query(`select order_number, status, total_xof, stock_state, (select json_agg(json_build_object('sku', sku, 'q', quantity, 'p', unit_price_xof)) from public.order_items i where i.order_id = o.id) items from public.orders o order by created_at`)).rows,
        reservations: (await db.query(`select o.order_number, r.status from public.stock_reservations r join public.orders o on o.id = r.order_id order by r.id`)).rows,
      };
    }
    return { erreur: 'contrôle inconnu' };
  },
});
console.log('Site en mode serveur : ' + gw.origin + '/  (' + db.engine + ')');
const stop = async () => { await gw.close(); await db.close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
