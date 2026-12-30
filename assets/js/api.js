/* =========================================================================
   api.js — Persistance. Toujours en localStorage ; en plus côté serveur si
   config.js contient supabaseUrl + supabaseAnonKey.

   Sans ces clés (cas du site publié aujourd'hui), tout reste local, comme
   avant : rien ne part vers un serveur.

   Avec ces clés (schéma supabase/migrations, voir docs/backend.md) :
   · une commande est créée UNIQUEMENT par la fonction serveur create-order
     (createOrder) : le site n'envoie ni prix ni total, la base les recalcule,
     réserve le stock et attribue la référence. Le site ne peut écrire
     directement dans aucune table de commande, de stock ou de prix ;
   · « Mon compte » lit les commandes du client connecté (RLS) et sa fiche
     client (table customers) ;
   · lettre d'information, consultations, liste de désirs et panier restent
     locaux : leurs tables de l'ancien schema.sql n'existent pas dans le
     nouveau schéma (voir docs/backend.md, « Fonctions historiques »).
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  var cfg = T.config;
  var configured = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  var base = configured ? String(cfg.supabaseUrl).replace(/\/+$/, '') : '';
  var sbPromise = null;

  /* Tables de l'ancien schema.sql encore servies par le serveur : aucune pour
     l'instant. Une table ajoutée ici (après sa migration) reprend l'envoi. */
  var REMOTE_TABLES = {};

  function client() {
    if (!configured) return Promise.resolve(null);
    if (sbPromise) return sbPromise;
    sbPromise = new Promise(function (resolve) {
      if (window.supabase && window.supabase.createClient) {
        return resolve(window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey));
      }
      /* Version figée, servie par le site lui-même (copie exacte du fichier npm
         dist/umd/supabase.js, licences à côté). L'empreinte SRI bloque toute copie
         modifiée. Pour changer de version : la tester d'abord (connexion, commande,
         compte), remplacer le fichier, puis le nom et l'empreinte ci-dessous. */
      var s = document.createElement('script');
      s.src = 'assets/vendor/supabase-js-2.120.0.umd.js';
      s.integrity = 'sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV';
      s.onload = function () { resolve(window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey)); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return sbPromise;
  }

  async function currentUser() {
    var sb = await client();
    if (!sb) return null;
    try { var r = await sb.auth.getUser(); return r.data.user || null; } catch (e) { return null; }
  }

  /* Une session Supabase est-elle enregistrée sur cet appareil ? (sans charger
     la bibliothèque : un invité qui commande ne télécharge rien de plus) */
  function hasStoredSession() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i) || '';
        if (/^sb-.+-auth-token$/.test(k)) return true;
      }
    } catch (e) { /* stockage indisponible */ }
    return false;
  }
  async function accessToken() {
    if (!hasStoredSession()) return null;
    var sb = await client();
    if (!sb) return null;
    try { var r = await sb.auth.getSession(); return (r.data.session && r.data.session.access_token) || null; } catch (e) { return null; }
  }

  /* En-têtes d'appel de create-order. La clé publique va dans « apikey ».
     « Authorization » ne porte que le jeton d'un client connecté ; pour un
     invité, seulement l'ancienne clé anon (un JWT), jamais une clé
     sb_publishable_… (pas un JWT : la plateforme la refuserait). */
  function authHeaders(token) {
    var h = { 'Content-Type': 'application/json', apikey: cfg.supabaseAnonKey };
    var key = cfg.supabaseAnonKey || '';
    if (token) h.Authorization = 'Bearer ' + token;
    else if (/^eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(key)) h.Authorization = 'Bearer ' + key;
    return h;
  }

  /* Insère dans une table de l'ancien schéma si elle est servie ; ne lève jamais (le local fait foi). */
  async function remoteInsert(table, row) {
    if (!REMOTE_TABLES[table]) return false;
    var sb = await client();
    if (!sb) return false;
    try { var r = await sb.from(table).insert(row); return !r.error; } catch (e) { return false; }
  }

  function pushLocal(key, item) {
    var list = T.ls.get(key, []);
    if (!Array.isArray(list)) list = [];
    list.unshift(item);
    T.ls.set(key, list);
  }

  /* Identifiant d'essai de commande (UUID v4) : le même tant que la commande ne change pas. */
  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  /* Produit du catalogue correspondant à un SKU (même règle que tools/sync_catalogue.py). */
  function bySku(sku) {
    var hit = null;
    (T.products || []).some(function (p) {
      return (p.sizes || []).some(function (s) {
        if ((p.id + '-' + Math.round(Number(s.ml))).toUpperCase() === sku) { hit = { p: p, s: s }; return true; }
        return false;
      });
    });
    return hit;
  }

  /* Commande du serveur → format des commandes locales (« Mon compte »). */
  function fromServer(r) {
    var d = r.delivery_snapshot || {};
    return {
      id: r.order_number, at: r.created_at, server: true, serverStatus: r.status,
      items: (r.order_items || []).map(function (i) {
        var m = bySku(i.sku);
        return { id: m ? m.p.id : '', name: i.product_name, maison: i.brand_name, ml: i.ml, qty: i.quantity,
          price: i.unit_price_xof, image: m ? m.p.images[0] : '' };
      }),
      subtotal: r.subtotal_xof, deliveryFee: r.delivery_fee_xof, total: r.total_xof,
      delivery: { nom: d.full_name || '', telephone: d.phone || '', ville: d.city || '', quartier: d.district || '', adresse: d.address || '' }
    };
  }

  T.api = {
    configured: configured,
    /* Client Supabase (clé publique seulement), pour l'espace d'administration.
       Il n'ajoute aucun droit : la RLS et is_admin() (aal2) décident de tout. */
    client: client,
    newKey: uuid,
    bySku: bySku,

    /* Historique local de l'appareil (les deux modes). La commande serveur,
       elle, est créée par createOrder. */
    saveOrder: async function (order) {
      var list = T.ls.get(T.cle('orders'), []);
      if (!(Array.isArray(list) && list.some(function (o) { return o && o.id === order.id; }))) pushLocal(T.cle('orders'), order);
      return { ok: true, remote: !!order.server };
    },

    /* Création de commande par la fonction serveur create-order.
       payload : { idempotency_key, items: [{ sku, qty }], customer, delivery, payment_method, remarks }
       Réponse : { ok: true, order } | { ok: false, error, message, network? }
       Une erreur réseau est retentée une fois automatiquement : la même clé
       d'idempotence garantit qu'aucun doublon n'est créé. */
    createOrder: async function (payload) {
      if (!configured) return { ok: false, error: 'indisponible', message: 'Commande en ligne indisponible.' };
      var token = await accessToken();
      var body = JSON.stringify(payload);
      for (var attempt = 0; attempt < 2; attempt++) {
        var ctrl = window.AbortController ? new AbortController() : null;
        var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 20000) : null;
        try {
          var res = await fetch(base + '/functions/v1/create-order', {
            method: 'POST',
            headers: authHeaders(token),
            body: body, signal: ctrl ? ctrl.signal : undefined, credentials: 'omit', cache: 'no-store'
          });
          clearTimeout(timer);
          var data = null;
          try { data = await res.json(); } catch (e) { data = null; }
          if (data && data.ok === true && data.order && data.order.reference) return data;
          if (data && data.ok === false && data.error) return { ok: false, error: data.error, message: data.message || '' };
          if (res.status >= 500 && attempt === 0) { await new Promise(function (r) { setTimeout(r, 1200); }); continue; }
          return { ok: false, error: 'erreur_interne', message: '' };
        } catch (e) {
          clearTimeout(timer);
          if (attempt === 0) { await new Promise(function (r) { setTimeout(r, 1200); }); continue; }
          return { ok: false, error: 'reseau', network: true, message: '' };
        }
      }
      return { ok: false, error: 'reseau', network: true, message: '' };
    },

    saveNewsletter: async function (email) {
      pushLocal(T.cle('newsletter'), { email: email, at: Date.now() });
      return { ok: true, remote: await remoteInsert('newsletter', { email: email }) };
    },

    saveConsultation: async function (c) {
      pushLocal(T.cle('consultations'), Object.assign({ at: Date.now() }, c));
      return {
        ok: true,
        remote: await remoteInsert('consultations', {
          full_name: c.name, phone: c.phone || null, email: c.email || null,
          preferred_date: c.date || null, notes: c.message || null
        })
      };
    },

    localOrders: function () { var l = T.ls.get(T.cle('orders'), []); return Array.isArray(l) ? l : []; },

    /* Commandes du client connecté, et de lui seul. La RLS laisse aussi un
       administrateur (session aal2) lire TOUTES les commandes, pour la page
       d'administration : l'espace client filtre donc explicitement sur la
       fiche client du compte (customers.auth_user_id = compte connecté).
       Sans fiche, aucune commande. Aucune écriture n'est possible depuis le site. */
    remoteOrders: async function () {
      var sb = await client(); var user = await currentUser();
      if (!sb || !user || !user.id) return [];
      try {
        var c = await sb.from('customers').select('id').eq('auth_user_id', user.id).maybeSingle();
        if (c.error || !c.data || !c.data.id) return [];
        var r = await sb.from('orders')
          .select('order_number, status, subtotal_xof, delivery_fee_xof, total_xof, created_at, delivery_snapshot, order_items(sku, product_name, brand_name, ml, quantity, unit_price_xof)')
          .eq('customer_id', c.data.id)
          .order('created_at', { ascending: false }).limit(100);
        return r.error ? [] : (r.data || []).map(fromServer);
      } catch (e) { return []; }
    },

    /* ---------- Authentification (Supabase uniquement) ---------- */
    auth: {
      user: currentUser,
      signUp: async function (email, password, fullName) {
        var sb = await client(); if (!sb) return { error: 'indisponible' };
        var r = await sb.auth.signUp({ email: email, password: password, options: { data: { full_name: fullName } } });
        return { error: r.error ? r.error.message : null, needsConfirm: !r.data.session };
      },
      signIn: async function (email, password) {
        var sb = await client(); if (!sb) return { error: 'indisponible' };
        var r = await sb.auth.signInWithPassword({ email: email, password: password });
        return { error: r.error ? r.error.message : null };
      },
      signOut: async function () { var sb = await client(); if (sb) await sb.auth.signOut(); }
    },

    /* ---------- Profil : fiche client du compte (table customers, RLS) ---------- */
    getProfile: async function () {
      var local = T.ls.get(T.cle('profile'), { full_name: '', phone: '', address: '' });
      var sb = await client(); var user = await currentUser();
      if (!sb || !user) return local;
      try {
        var r = await sb.from('customers').select('full_name, phone, address').eq('auth_user_id', user.id).maybeSingle();
        return r.data ? { full_name: r.data.full_name || '', phone: r.data.phone || '', address: r.data.address || '' } : local;
      } catch (e) { return local; }
    },
    saveProfile: async function (profile) {
      T.ls.set(T.cle('profile'), profile);
      var sb = await client(); var user = await currentUser();
      if (!sb || !user) return { remote: false };
      /* La fiche exige un nom (2 caractères) et un téléphone (6 chiffres) : une
         fiche incomplète reste locale, la première commande la créera. */
      if ((profile.full_name || '').length < 2 || (profile.phone || '').replace(/\D/g, '').length < 6) return { remote: false };
      var row = { full_name: profile.full_name, phone: profile.phone, address: profile.address || null };
      try {
        var cur = await sb.from('customers').select('id').eq('auth_user_id', user.id).maybeSingle();
        var r = cur.data
          ? await sb.from('customers').update(row).eq('id', cur.data.id)
          : await sb.from('customers').insert(Object.assign({ auth_user_id: user.id }, row));
        return { remote: !r.error };
      } catch (e) { return { remote: false }; }
    },

    /* ---------- Liste de désirs (locale) ---------- */
    wishlist: {
      all: function () { return T.ls.get(T.cle('wishlist'), []); },
      has: function (id) { return T.ls.get(T.cle('wishlist'), []).indexOf(id) !== -1; },
      toggle: async function (id) {
        var list = T.ls.get(T.cle('wishlist'), []);
        var on = list.indexOf(id) === -1;
        list = on ? [id].concat(list) : list.filter(function (x) { return x !== id; });
        T.ls.set(T.cle('wishlist'), list);
        document.dispatchEvent(new CustomEvent('wishlist:change', { detail: { id: id, on: on } }));
        if (REMOTE_TABLES.wishlist) {
          var sb = await client(); var user = await currentUser();
          if (sb && user) {
            try {
              if (on) await sb.from('wishlist').upsert({ user_id: user.id, parfum_id: id });
              else await sb.from('wishlist').delete().eq('user_id', user.id).eq('parfum_id', id);
            } catch (e) { /* le local fait foi */ }
          }
        }
        return on;
      }
    },

    /* ---------- Panier : local (synchronisation en ligne à reprendre, voir docs/backend.md) ---------- */
    syncCart: async function (items) {
      if (!REMOTE_TABLES.carts) return;
      var sb = await client(); var user = await currentUser();
      if (!sb || !user) return;
      try { await sb.from('carts').upsert({ user_id: user.id, items: items, updated_at: new Date().toISOString() }); }
      catch (e) { /* le local fait foi */ }
    }
  };
})();
