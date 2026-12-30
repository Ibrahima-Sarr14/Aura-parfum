/* compte.js — Espace client : commandes, liste de désirs, coordonnées.
   Tout passe par T.api : localStorage aujourd'hui ; avec les clés Supabase,
   en plus les commandes du compte connecté (lecture seule) et sa fiche client. */
(function () {
  'use strict';
  var T = window.AURA;
  var view = document.getElementById('accountView');
  if (!view) return;

  var TABS = [
    ['commandes', 'Commandes'],
    ['envies', 'Liste de désirs'],
    ['profil', 'Coordonnées']
  ].filter(function (t) { return t[0] !== 'envies' || T.module('favoris'); });
  function fromHash() {
    var h = (location.hash || '').replace('#', '');
    return TABS.some(function (t) { return t[0] === h; }) ? h : 'commandes';
  }
  var tab = fromHash();
  var user = null;          // compte en ligne (Supabase), sinon null
  var remoteList = [];      // commandes du compte, au format local
  var current = { full_name: '', phone: '', address: '' };

  function date(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /* ---------- Commandes ---------- */
  /* Statuts des commandes du serveur (supabase/migrations, type order_status) */
  var STATUS = {
    a_verifier: 'Demande de disponibilité — non confirmée, en attente de vérification par la boutique',
    a_chiffrer: 'Reçue — frais de livraison en cours de chiffrage', en_attente: 'Reçue — en attente de confirmation',
    confirmee: 'Confirmée', en_preparation: 'En préparation', expediee: 'Expédiée',
    prete_retrait: 'Prête au retrait en boutique', livree: 'Livrée', annulee: 'Annulée'
  };
  /* Ancien libellé local, trop affirmatif : le site ne sait pas si le message est parti. */
  var OLD_STATUS = 'Envoyée sur WhatsApp — en attente de confirmation';
  /* Statut connu du serveur (compte connecté) en priorité ; sinon statut local. */
  function statusOf(o) {
    if (o.serverStatus && STATUS[o.serverStatus]) return STATUS[o.serverStatus];
    return o.status === OLD_STATUS ? 'À envoyer sur WhatsApp' : (o.status || 'En attente');
  }
  /* Pas de renvoi pour une commande annulée ou terminée côté boutique. */
  function waOf(o) {
    if (o.serverStatus === 'annulee' || o.serverStatus === 'livree') return '';
    return typeof o.whatsapp === 'string' && /^https:\/\/wa\.me\//.test(o.whatsapp) ? o.whatsapp : '';
  }
  /* Envoi déclaré par le client sur la page de commande (checkout.js) : le lien
     rouvre le même message, même référence, sans créer de nouvelle commande. */
  function declared(o) { return !!o.sentAt || /^Envoi déclaré/.test(o.status || ''); }
  /* Commandes du compte (statut à jour, déjà au format local : api.js) +
     commandes de cet appareil, sans doublon, la plus récente d'abord. Une
     commande présente des deux côtés garde son message WhatsApp et ses images
     locales, avec le statut et les montants du serveur. */
  function allOrders() {
    var byId = {}, out = [];
    T.api.localOrders().forEach(function (o) {
      if (!o || !o.id || byId[o.id]) return;
      byId[o.id] = o; out.push(o);
    });
    remoteList.forEach(function (r) {
      if (!r || !r.id) return;
      var l = byId[r.id];
      if (!l) { byId[r.id] = r; out.push(r); return; }
      var merged = Object.assign({}, l, { serverStatus: r.serverStatus, total: r.total, at: l.at || r.at });
      out[out.indexOf(l)] = merged; byId[r.id] = merged;
    });
    return out.sort(function (a, b) { return new Date(b.at) - new Date(a.at); });
  }

  function ordersHTML() {
    var list = allOrders();
    if (!list.length) {
      return '<div class="empty"><p>Aucune commande pour le moment.</p>' +
        '<a class="btn" href="boutique.html">Voir la boutique</a></div>';
    }
    return list.map(function (o) {
      var n = (o.items || []).reduce(function (s, i) { return s + i.qty; }, 0);
      var thumbs = (o.items || []).slice(0, 5).map(function (i) {
        return i.image ? '<img src="' + T.esc(i.image) + '" alt="" width="44" height="44" loading="lazy">' : '';
      }).join('');
      var ville = o.delivery && o.delivery.ville ? ' · ' + T.esc(o.delivery.ville) : '';
      return '<article class="order">' +
        '<div><p class="order__ref">' + T.esc(o.id) + '</p>' +
          '<p class="order__meta">' + date(o.at) + ' · ' + n + ' article' + (n > 1 ? 's' : '') + ville + '</p>' +
          '<div class="order__thumbs">' + thumbs + '</div></div>' +
        '<div style="text-align:right">' +
          '<p class="price">' + T.fmt(o.total) + '</p>' +
          '<p class="order__meta">' + T.esc(statusOf(o)) + '</p>' +
          (waOf(o) ? '<p class="order__meta"><a class="link-u" href="' + T.esc(waOf(o)) + '" target="_blank" rel="noopener">' + (declared(o) ? 'Renvoyer sur WhatsApp' : 'Envoyer sur WhatsApp') + '<span class="visually-hidden"> la commande ' + T.esc(o.id) + '</span></a></p>' : '') +
        '</div>' +
      '</article>';
    }).join('');
  }

  /* ---------- Liste de désirs ---------- */
  function wishHTML() {
    var items = T.api.wishlist.all().map(T.byId).filter(Boolean);
    if (!items.length) {
      return '<div class="empty"><p>Votre liste de désirs est vide. Le cœur, sur une carte, la remplit.</p>' +
        '<a class="btn" href="boutique.html">Voir la boutique</a></div>';
    }
    return '<div class="catalog" style="padding-top:0">' + items.map(function (p) { return T.card(p); }).join('') + '</div>';
  }

  /* ---------- Coordonnées ---------- */
  function profileHTML(profile) {
    return '<form class="form-grid" id="profileForm" novalidate style="max-width:560px">' +
      '<div class="form-row">' +
        '<div class="field"><label for="pName">Nom complet</label>' +
          '<input id="pName" name="full_name" autocomplete="name" value="' + T.esc(profile.full_name || '') + '"></div>' +
        '<div class="field"><label for="pPhone">Téléphone</label>' +
          '<input id="pPhone" name="phone" type="tel" autocomplete="tel" value="' + T.esc(profile.phone || '') + '"></div>' +
      '</div>' +
      '<div class="field"><label for="pAddr">Adresse de livraison</label>' +
        '<input id="pAddr" name="address" autocomplete="street-address" placeholder="Quartier, rue, repère" value="' + T.esc(profile.address || '') + '"></div>' +
      '<div style="display:flex;gap:12px;flex-wrap:wrap">' +
        '<button class="btn" type="submit">Enregistrer</button>' +
        '<button class="btn btn--ghost" type="button" id="wipe">Effacer mes données</button>' +
      '</div>' +
      '<p class="form-msg" id="profileMsg" role="status" aria-live="polite"></p>' +
      '<p class="muted" style="font-size:13px">Ces coordonnées pré-remplissent le formulaire de commande. ' + (user ? 'Elles sont aussi enregistrées sur votre compte.' : 'Elles ne quittent pas cet appareil.') + '</p>' +
    '</form>';
  }

  /* ---------- Compte en ligne (affiché seulement si config.js a ses clés Supabase) ---------- */
  function authHTML() {
    if (!T.api.configured) return '';
    if (user) {
      return '<div class="acct-auth" style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin-bottom:var(--space-4)">' +
        '<p class="muted">Connecté : ' + T.esc(user.email || '') + '</p>' +
        '<button class="btn btn--ghost" type="button" id="signOut">Se déconnecter</button></div>';
    }
    return '<details class="acct-auth" style="margin-bottom:var(--space-4)"><summary class="link-u">Se connecter ou créer un compte</summary>' +
      '<form class="form-grid" id="authForm" novalidate style="max-width:420px;margin-top:var(--space-3)">' +
        '<div class="field"><label for="aEmail">Adresse e-mail</label>' +
          '<input id="aEmail" name="email" type="email" autocomplete="email" required></div>' +
        '<div class="field"><label for="aPass">Mot de passe (8 caractères minimum)</label>' +
          '<input id="aPass" name="password" type="password" autocomplete="current-password" minlength="8" required></div>' +
        '<div style="display:flex;gap:12px;flex-wrap:wrap">' +
          '<button class="btn" type="submit">Se connecter</button>' +
          '<button class="btn btn--ghost" type="button" id="signUp">Créer un compte</button></div>' +
        '<p class="form-msg" id="authMsg" role="status" aria-live="polite"></p>' +
      '</form></details>';
  }
  function authMsg(text, ok) {
    var m = document.getElementById('authMsg');
    if (!m) return;
    m.className = 'form-msg' + (ok ? ' is-ok' : '');
    m.textContent = text;
  }
  function bindAuth() {
    var af = document.getElementById('authForm');
    if (af) {
      var creds = function () {
        var e = af.elements.email.value.trim(), p = af.elements.password.value;
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { authMsg('Adresse e-mail incomplète.'); return null; }
        if (p.length < 8) { authMsg('Le mot de passe doit contenir au moins 8 caractères.'); return null; }
        return { e: e, p: p };
      };
      af.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var c = creds(); if (!c) return;
        authMsg('Connexion…', true);
        T.api.auth.signIn(c.e, c.p).then(function (r) {
          if (r.error) return authMsg('Connexion impossible : vérifiez vos identifiants, et confirmez votre e-mail si vous venez de créer le compte.');
          refresh(); T.toast('Vous êtes connecté.');
        });
      });
      document.getElementById('signUp').addEventListener('click', function () {
        var c = creds(); if (!c) return;
        authMsg('Création du compte…', true);
        T.api.auth.signUp(c.e, c.p, current.full_name || '').then(function (r) {
          if (r.error) return authMsg('Création impossible : ' + r.error);
          if (r.needsConfirm) return authMsg('Compte créé. Un e-mail de confirmation vient de vous être envoyé : cliquez sur le lien, puis connectez-vous.', true);
          refresh(); T.toast('Compte créé, vous êtes connecté.');
        });
      });
    }
    var so = document.getElementById('signOut');
    if (so) so.addEventListener('click', function () {
      T.api.auth.signOut().then(function () { user = null; remoteList = []; render(current); T.toast('Vous êtes déconnecté.'); });
    });
  }

  /* Recharge profil, compte et commandes en ligne, puis redessine. */
  function refresh() {
    return Promise.all([
      T.api.getProfile(),
      T.api.configured ? T.api.auth.user() : null,
      T.api.configured ? T.api.remoteOrders() : []
    ]).then(function (r) {
      user = r[1] || null;
      remoteList = r[2] || [];
      render(r[0]);
    });
  }

  /* ---------- Rendu ---------- */
  function render(profile) {
    current = profile;
    var body = tab === 'commandes' ? ordersHTML()
      : tab === 'envies' ? wishHTML()
      : profileHTML(profile);

    view.innerHTML = authHTML() +
      '<div class="tabs" role="tablist" aria-label="Sections du compte">' +
        TABS.map(function (t) {
          return '<button class="tab" type="button" role="tab" id="tab-' + t[0] + '" data-tab="' + t[0] + '" ' +
            'aria-selected="' + (t[0] === tab) + '" aria-controls="panel-compte" ' +
            'tabindex="' + (t[0] === tab ? '0' : '-1') + '">' + t[1] + '</button>';
        }).join('') +
      '</div>' +
      '<div id="panel-compte" role="tabpanel" aria-labelledby="tab-' + tab + '">' + body + '</div>';

    view.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () {
        tab = b.dataset.tab;
        history.replaceState(null, '', '#' + tab);
        render(profile);
        view.querySelector('[data-tab="' + tab + '"]').focus();
      });
    });

    bindAuth();
    var pf = document.getElementById('profileForm');
    if (pf) {
      pf.addEventListener('submit', function (e) {
        e.preventDefault();
        var next = {
          full_name: pf.elements.full_name.value.trim(),
          phone: pf.elements.phone.value.trim(),
          address: pf.elements.address.value.trim()
        };
        T.api.saveProfile(next).then(function () {
          profile = next;
          var m = document.getElementById('profileMsg');
          m.className = 'form-msg is-ok';
          m.textContent = 'Coordonnées enregistrées.';
        });
      });
      document.getElementById('wipe').addEventListener('click', function () {
        T.api.saveProfile({ full_name: '', phone: '', address: '' }).then(function () {
          profile = { full_name: '', phone: '', address: '' };
          render(profile);
          T.toast('Vos coordonnées sont effacées.');
        });
      });
    }

    T.motion.refresh();
  }

  addEventListener('hashchange', function () {
    var next = fromHash();
    if (next !== tab) { tab = next; render(current); }
  });
  document.addEventListener('wishlist:change', function () { if (tab === 'envies') render(current); });
  /* Autre onglet : commande déclarée envoyée, nouvelle commande, liste de désirs.
     L'onglet Coordonnées n'est pas redessiné, pour ne pas effacer une saisie en cours. */
  addEventListener('storage', function (e) {
    if (e.key === T.cle('orders') && tab === 'commandes') render(current);
    if (e.key === T.cle('wishlist') && tab === 'envies') render(current);
  });

  refresh();
})();
