/* =========================================================================
   administration.js — Espace d'administration : demandes de disponibilité.

   Cette page ne décide d'AUCUN droit. Tout passe par Supabase avec la clé
   publique et le jeton de l'administrateur :
   · lecture : RLS des tables orders, order_items, order_status_history,
     stock_reservations, inventory — ouvertes aux seuls administrateurs
     actifs en double authentification (is_admin() exige aal2) ;
   · accepter : admin_accept_availability_request (réservation atomique du
     stock, tout ou rien, statut vérifié par la base) ;
   · annuler : admin_set_order_status(…, 'annulee', motif) (motif obligatoire,
     transition vérifiée par la base).
   Aucune écriture directe dans une table, aucun montant recalculé ici.

   Accès : session Supabase → fiche admin_users active (lisible par
   l'utilisateur lui-même, sans aal2) → second facteur TOTP (aal2) →
   confirmation par la base (rpc is_admin). Tant que la base ne répond pas
   « administrateur aal2 », aucune donnée de commande n'est demandée.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  var root = document.getElementById('adm');
  if (!T || !root) return;
  var esc = T.esc;
  var sb = null;
  var user = null;

  /* ---------- Vocabulaire ---------- */
  var STATUS = {
    a_verifier: 'À vérifier', a_chiffrer: 'Acceptée — frais à chiffrer', en_attente: 'Acceptée — en attente',
    confirmee: 'Confirmée', en_preparation: 'En préparation', expediee: 'Expédiée',
    prete_retrait: 'Prête au retrait', livree: 'Livrée', annulee: 'Annulée'
  };
  var STOCK = { aucun: 'aucune réservation', reserve: 'articles réservés', sorti: 'sorti du stock', partiel: 'réservation partielle' };
  var ERR = {
    stock_insuffisant: 'Stock insuffisant pour au moins un article : rien n\'a été réservé et la demande reste à vérifier.',
    transition_interdite: 'Cette demande n\'est plus à vérifier : elle a déjà été traitée (peut-être par un autre administrateur). La liste a été actualisée.',
    motif_obligatoire: 'Le motif d\'annulation est obligatoire.',
    commande_inconnue: 'Cette demande est introuvable.',
    remarques_trop_longues: 'La note est trop longue (500 caractères au plus).',
    acces_refuse: 'Accès refusé par la base : votre session n\'a plus les droits d\'administration (double authentification ou compte désactivé).'
  };
  var REQ_COLS = 'id, order_number, status, created_at, subtotal_xof, delivery_fee_xof, total_xof, prices_were_demo, ' +
    'payment_method, delivery_zone_id, stock_state, is_availability_request, order_items(sku, product_name, brand_name, ml, quantity, unit_price_xof, line_total_xof, variant_id)';
  var DETAIL_COLS = REQ_COLS + ', delivery_snapshot, remarks, cancel_reason';

  /* Pagination côté serveur, par curseur (created_at, id) : aucune liste
     d'identifiants dans l'adresse, ni doublon ni omission quand des demandes
     changent de statut entre deux pages. cursors[i] = début de la page i. */
  var PAGE = 25;
  var view = { filter: 'a_verifier', q: '', asc: false, rows: [], zones: {}, pays: {}, loadedAt: null,
    cursors: [null], page: 0, more: false, total: null, listing: false };
  function firstPage() { view.cursors = [null]; view.page = 0; }
  var busy = {};            // actions en cours, par commande (double clic, double tap)

  /* ---------- Outils ---------- */
  function date(iso) {
    try { return new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return String(iso || ''); }
  }
  function code(err) {
    var m = /AURA:([a-z_]+)/.exec((err && (err.message || err.details || err.hint)) || '');
    return m ? m[1] : '';
  }
  function isNetwork(err) {
    var m = String((err && err.message) || err || '');
    return /Failed to fetch|NetworkError|Load failed|fetch failed|network/i.test(m) || (err && err.status === 0);
  }
  function isExpired(err, status) {
    var m = String((err && (err.message || err.code)) || '');
    return status === 401 && !code(err) || /JWT expired|PGRST30[0-3]|invalid JWT|jwt/i.test(m) && !code(err);
  }
  /* Erreur d'un appel de données → { kind, text } ; la session expirée et la
     perte de droits renvoient à l'écran d'accès. */
  function explain(err, status) {
    if (!err) return null;
    if (!(err instanceof Object)) err = { message: String(err) };
    if (isNetwork(err)) return { kind: 'reseau', text: 'Connexion impossible au service. Vérifiez votre connexion puis actualisez : aucune action n\'a été confirmée.' };
    if (isExpired(err, status)) return { kind: 'expiree', text: 'Votre session a expiré. Reconnectez-vous pour continuer.' };
    var c = code(err);
    if (c === 'acces_refuse') return { kind: 'droits', text: ERR.acces_refuse };
    if (c && ERR[c]) return { kind: c, text: ERR[c] };
    if (status === 409) return { kind: 'conflit', text: 'Conflit : la demande a été modifiée entre-temps. La liste a été actualisée.' };
    return { kind: 'inconnue', text: 'Le service a renvoyé une erreur inattendue. Rien n\'a été confirmé ; actualisez avant de recommencer.' };
  }
  function handleFatal(e) {
    if (!e) return false;
    if (e.kind === 'expiree') { expire(e.text); return true; }
    if (e.kind === 'droits') { gate(e.text); return true; }
    return false;
  }
  function note(text, kind) {
    return '<p class="adm-msg' + (kind ? ' adm-msg--' + kind : '') + '" role="' + (kind === 'err' ? 'alert' : 'status') + '">' + esc(text) + '</p>';
  }
  function setUser(u) {
    var box = document.querySelector('[data-user]');
    if (!box) return;
    box.hidden = !u;
    document.querySelector('[data-user-mail]').textContent = u ? (u.email || '') : '';
  }
  function focusFirst(sel) { var el = root.querySelector(sel); if (el) el.focus(); }

  /* ======================= ACCÈS ======================= */
  function renderUnavailable(text) {
    setUser(null);
    document.documentElement.classList.remove('adm-lock');   // panneau de détail éventuellement ouvert
    root.innerHTML = '<section class="adm-card adm-card--narrow">' +
      '<p class="eyebrow">Espace d\'administration</p><h1 class="adm-h1">Indisponible</h1>' + note(text, 'err') + '</section>';
  }

  function renderLogin(msg) {
    setUser(null);
    document.documentElement.classList.remove('adm-lock');   // panneau de détail éventuellement ouvert
    root.innerHTML = '<section class="adm-card adm-card--narrow" aria-labelledby="admLoginT">' +
      '<p class="eyebrow">Espace réservé à la boutique</p>' +
      '<h1 class="adm-h1" id="admLoginT">Connexion</h1>' +
      (msg ? note(msg, 'err') : '') +
      '<form class="adm-form" data-login novalidate>' +
        '<label class="adm-label" for="admMail">Adresse e-mail</label>' +
        '<input class="adm-input" id="admMail" type="email" autocomplete="username" required>' +
        '<label class="adm-label" for="admPass">Mot de passe</label>' +
        '<input class="adm-input" id="admPass" type="password" autocomplete="current-password" required>' +
        '<p class="adm-msg" role="status" data-out></p>' +
        '<button class="btn btn--block" type="submit">Se connecter</button>' +
      '</form>' +
      '<p class="adm-fine">L\'accès aux demandes exige un compte administrateur et la double authentification.</p>' +
    '</section>';
    var f = root.querySelector('[data-login]');
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var out = f.querySelector('[data-out]'), btn = f.querySelector('button');
      var mail = f.admMail.value.trim(), pass = f.admPass.value;
      if (!mail || !pass) { out.textContent = 'Saisissez votre e-mail et votre mot de passe.'; out.className = 'adm-msg adm-msg--err'; return; }
      btn.disabled = true; out.className = 'adm-msg'; out.textContent = 'Connexion…';
      sb.auth.signInWithPassword({ email: mail, password: pass }).then(function (r) {
        btn.disabled = false;
        if (r.error) {
          out.className = 'adm-msg adm-msg--err';
          out.textContent = isNetwork(r.error) ? 'Connexion impossible au service. Réessayez.'
            : /invalid login|invalid_grant|credentials/i.test(r.error.message || '') ? 'E-mail ou mot de passe incorrect.'
            : 'Connexion refusée. Réessayez dans un instant.';
          return;
        }
        gate();
      }, function () { btn.disabled = false; out.className = 'adm-msg adm-msg--err'; out.textContent = 'Connexion impossible au service. Réessayez.'; });
    });
    focusFirst('#admMail');
  }

  function renderDenied(text) {
    root.innerHTML = '<section class="adm-card adm-card--narrow">' +
      '<p class="eyebrow">Accès refusé</p><h1 class="adm-h1">Espace non autorisé</h1>' +
      note(text || 'Ce compte n\'a pas accès à l\'administration de la boutique.', 'err') +
      '<button class="btn btn--ghost btn--block" type="button" data-logout2>Se déconnecter</button></section>';
    root.querySelector('[data-logout2]').addEventListener('click', logout);
  }

  /* Second facteur déjà inscrit : saisie du code (aal1 → aal2). */
  function renderMfaCode(factor, msg) {
    root.innerHTML = '<section class="adm-card adm-card--narrow" aria-labelledby="admMfaT">' +
      '<p class="eyebrow">Double authentification</p><h1 class="adm-h1" id="admMfaT">Code de vérification</h1>' +
      '<p class="adm-text">Saisissez le code à 6 chiffres affiché par votre application d\'authentification.</p>' +
      (msg ? note(msg, 'err') : '') +
      '<form class="adm-form" data-mfa novalidate>' +
        '<label class="adm-label" for="admCode">Code</label>' +
        '<input class="adm-input adm-input--code" id="admCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required>' +
        '<p class="adm-msg" role="status" data-out></p>' +
        '<button class="btn btn--block" type="submit">Valider</button>' +
      '</form>' +
      '<button class="adm-link" type="button" data-logout2>Se déconnecter</button></section>';
    root.querySelector('[data-logout2]').addEventListener('click', logout);
    bindCode(factor.id);
    focusFirst('#admCode');
  }

  /* Aucun facteur vérifié : inscription TOTP (QR code fourni par Supabase Auth). */
  function renderMfaEnroll(msg) {
    root.innerHTML = '<section class="adm-card adm-card--narrow" aria-labelledby="admEnrT">' +
      '<p class="eyebrow">Double authentification obligatoire</p><h1 class="adm-h1" id="admEnrT">Activer le second facteur</h1>' +
      '<p class="adm-text">L\'administration exige une application d\'authentification (code à 6 chiffres renouvelé toutes les 30 secondes).</p>' +
      (msg ? note(msg, 'err') : '') +
      '<div data-enroll><p class="adm-msg" role="status">Préparation…</p></div>' +
      '<button class="adm-link" type="button" data-logout2>Se déconnecter</button></section>';
    root.querySelector('[data-logout2]').addEventListener('click', logout);
    var box = root.querySelector('[data-enroll]');
    sb.auth.mfa.listFactors().then(function (r) {
      var stale = ((r.data && r.data.all) || []).filter(function (f) { return f.factor_type === 'totp' && f.status !== 'verified'; });
      return Promise.all(stale.map(function (f) { return sb.auth.mfa.unenroll({ factorId: f.id }); }));
    }).then(function () {
      return sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Aura administration' });
    }).then(function (r) {
      if (r.error || !r.data || !r.data.id || !r.data.totp) {
        box.innerHTML = note(r.error && isNetwork(r.error) ? 'Connexion impossible au service. Actualisez la page.' : 'L\'inscription du second facteur a échoué. Actualisez la page.', 'err');
        return;
      }
      var qr = String(r.data.totp.qr_code || '');
      box.innerHTML =
        (/^data:image\/svg\+xml/.test(qr) ? '<img class="adm-qr" src="' + esc(qr) + '" alt="QR code à scanner avec votre application d\'authentification" width="180" height="180">' : '') +
        '<p class="adm-fine">Clé à saisir si le scan est impossible : <code class="adm-code">' + esc(r.data.totp.secret || '') + '</code></p>' +
        '<form class="adm-form" data-mfa novalidate>' +
          '<label class="adm-label" for="admCode">Code affiché par l\'application</label>' +
          '<input class="adm-input adm-input--code" id="admCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required>' +
          '<p class="adm-msg" role="status" data-out></p>' +
          '<button class="btn btn--block" type="submit">Activer et continuer</button>' +
        '</form>';
      bindCode(r.data.id);
      focusFirst('#admCode');
    }, function () { box.innerHTML = note('Connexion impossible au service. Actualisez la page.', 'err'); });
  }

  function bindCode(factorId) {
    var f = root.querySelector('[data-mfa]');
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var out = f.querySelector('[data-out]'), btn = f.querySelector('button');
      var c = f.admCode.value.replace(/\s/g, '');
      if (!/^\d{6}$/.test(c)) { out.className = 'adm-msg adm-msg--err'; out.textContent = 'Le code comporte 6 chiffres.'; return; }
      if (btn.disabled) return;
      btn.disabled = true; out.className = 'adm-msg'; out.textContent = 'Vérification…';
      sb.auth.mfa.challengeAndVerify({ factorId: factorId, code: c }).then(function (r) {
        btn.disabled = false;
        if (r.error) {
          out.className = 'adm-msg adm-msg--err';
          out.textContent = isNetwork(r.error) ? 'Connexion impossible au service. Réessayez.' : 'Code refusé. Vérifiez l\'heure de votre téléphone et saisissez le code actuel.';
          return;
        }
        gate();
      }, function () { btn.disabled = false; out.className = 'adm-msg adm-msg--err'; out.textContent = 'Connexion impossible au service. Réessayez.'; });
    });
  }

  function logout() {
    view.rows = []; firstPage();
    Promise.resolve(sb && sb.auth.signOut()).catch(function () {}).then(function () { renderLogin(); });
  }
  function expire(text) {
    view.rows = []; firstPage();
    Promise.resolve(sb && sb.auth.signOut({ scope: 'local' })).catch(function () {}).then(function () { renderLogin(text); });
  }

  /* Contrôle d'accès complet, à chaque chargement et après chaque étape. */
  async function gate(msg) {
    view.rows = []; firstPage();
    document.documentElement.classList.remove('adm-lock');
    root.innerHTML = '<p class="adm-note">Vérification de l\'accès…</p>';
    try {
      var s = await sb.auth.getSession();
      if (!s.data || !s.data.session) { renderLogin(msg); return; }
      var u = await sb.auth.getUser();                   // jeton vérifié par Supabase Auth
      if (u.error || !u.data || !u.data.user) {
        if (u.error && isNetwork(u.error)) { renderUnavailable('Connexion impossible au service. Vérifiez votre connexion puis actualisez la page.'); return; }
        expire('Votre session a expiré. Reconnectez-vous pour continuer.');
        return;
      }
      user = u.data.user; setUser(user);
      // Fiche administrateur : lisible par l'utilisateur lui-même, même en aal1.
      var a = await sb.from('admin_users').select('role, is_active').eq('user_id', user.id).maybeSingle();
      if (a.error) { var e = explain(a.error, a.status); if (handleFatal(e)) return; renderUnavailable(e.text); return; }
      if (!a.data || !a.data.is_active) { renderDenied(); return; }
      var lvl = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
      if (lvl.error) { renderUnavailable('Vérification de la double authentification impossible. Actualisez la page.'); return; }
      if (lvl.data.currentLevel !== 'aal2') {
        var fl = await sb.auth.mfa.listFactors();
        if (fl.error) { renderUnavailable(isNetwork(fl.error) ? 'Connexion impossible au service. Actualisez la page.' : 'Lecture des facteurs impossible. Actualisez la page.'); return; }
        var ok = ((fl.data && fl.data.totp) || []).filter(function (f) { return f.status === 'verified'; });
        if (ok.length) renderMfaCode(ok[0], msg); else renderMfaEnroll(msg);
        return;
      }
      // Dernier mot à la base : is_admin() relit la fiche et la revendication aal2 du jeton.
      var ia = await sb.rpc('is_admin', { p_min_role: 'vente' });
      if (ia.error) { var e2 = explain(ia.error, ia.status); if (handleFatal(e2)) return; renderUnavailable(e2.text); return; }
      if (ia.data !== true) { renderDenied('La base refuse l\'accès administrateur à cette session.'); return; }
      renderShell(msg);
    } catch (err) {
      renderUnavailable(isNetwork(err) ? 'Connexion impossible au service. Vérifiez votre connexion puis actualisez la page.' : 'Erreur inattendue. Actualisez la page.');
    }
  }

  /* ======================= TABLEAU DE BORD ======================= */
  function renderShell(msg) {
    root.innerHTML =
      '<section class="adm-head">' +
        '<div><p class="eyebrow">Tableau de bord</p><h1 class="adm-h1">Demandes de disponibilité</h1></div>' +
        '<div class="adm-head__act"><span class="adm-fine" data-loaded></span>' +
        '<button class="btn btn--ghost" type="button" data-refresh>Actualiser</button></div>' +
      '</section>' +
      (msg ? note(msg) : '') +
      '<div data-flash></div>' +
      '<section class="adm-kpis" aria-label="Indicateurs" data-kpis></section>' +
      '<section class="adm-list" aria-labelledby="admListT">' +
        '<div class="adm-tools">' +
          '<h2 class="adm-h2" id="admListT">Demandes</h2>' +
          '<label class="adm-label adm-label--inline" for="admQ">Référence</label>' +
          '<input class="adm-input adm-input--small" id="admQ" type="search" placeholder="AUR-2026-…" autocomplete="off" value="' + esc(view.q) + '">' +
          '<label class="adm-label adm-label--inline" for="admF">Statut</label>' +
          '<select class="adm-input adm-input--small" id="admF">' +
            [['a_verifier', 'À vérifier'], ['acceptees', 'Acceptées'], ['annulees', 'Annulées'], ['toutes', 'Toutes les demandes'], ['commandes', 'Commandes']].map(function (o) {
              return '<option value="' + o[0] + '"' + (view.filter === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
            }).join('') +
          '</select>' +
          '<button class="adm-link" type="button" data-sort aria-label="Trier par date">' + (view.asc ? 'Plus anciennes d\'abord' : 'Plus récentes d\'abord') + '</button>' +
        '</div>' +
        '<div data-rows><p class="adm-note">Chargement…</p></div>' +
        '<nav class="adm-pager" aria-label="Pages de la liste" data-pager hidden>' +
          '<button class="btn btn--ghost" type="button" data-prev>Page précédente</button>' +
          '<p class="adm-pager__n" aria-live="polite" data-pageinfo></p>' +
          '<button class="btn btn--ghost" type="button" data-next>Page suivante</button>' +
        '</nav>' +
      '</section>' +
      '<div class="adm-drawer" data-drawer hidden></div>';
    root.querySelector('[data-refresh]').addEventListener('click', function () { flash(''); load(); });
    var typing = null;    // recherche côté serveur, après une courte pause de frappe
    root.querySelector('#admQ').addEventListener('input', function (e) {
      clearTimeout(typing);
      typing = setTimeout(function () { if (ref(e.target.value) === ref(view.q)) return; view.q = e.target.value; firstPage(); load(); }, 350);
    });
    root.querySelector('#admF').addEventListener('change', function (e) { view.filter = e.target.value; firstPage(); load(); });
    root.querySelector('[data-sort]').addEventListener('click', function (e) {
      view.asc = !view.asc; e.target.textContent = view.asc ? 'Plus anciennes d\'abord' : 'Plus récentes d\'abord'; firstPage(); load();
    });
    root.querySelector('[data-prev]').addEventListener('click', function () {
      if (view.listing || view.page === 0) return;
      view.cursors.length = view.page; view.page--; view.jump = true; load();
    });
    root.querySelector('[data-next]').addEventListener('click', function () {
      if (view.listing || !view.more || !view.rows.length) return;
      var last = view.rows[view.rows.length - 1];
      view.cursors[view.page + 1] = { t: last.created_at, id: last.id }; view.page++; view.jump = true; load();
    });
    load();
  }
  function flash(html) { var f = root.querySelector('[data-flash]'); if (f) f.innerHTML = html; }

  /* Référentiels publics (libellés) : zones et moyens de paiement. */
  async function referentials() {
    if (Object.keys(view.zones).length && Object.keys(view.pays).length) return;
    var both = await Promise.all([sb.from('delivery_zones').select('id, label, is_pickup'), sb.from('payment_methods').select('id, label')]);
    var z = both[0], p = both[1];
    (z.data || []).forEach(function (r) { view.zones[r.id] = r; });
    (p.data || []).forEach(function (r) { view.pays[r.id] = r.label; });
  }

  var loading = 0;
  async function load() {
    var mine = ++loading;
    var rowsBox = root.querySelector('[data-rows]'), kp = root.querySelector('[data-kpis]');
    if (!rowsBox) return;
    rowsBox.innerHTML = '<p class="adm-note">Chargement…</p>';
    kp.innerHTML = '<p class="adm-note">Chargement des indicateurs…</p>';
    /* supabase-js retente seul une lecture échouée (jusqu'à 3 fois, ~7 s) : on le dit. */
    var slow = setTimeout(function () {
      if (mine === loading && /Chargement/.test(rowsBox.textContent)) rowsBox.innerHTML = note('Le service tarde à répondre : nouvelles tentatives en cours…');
    }, 2500);
    view.listing = true; pager();
    try {
      // lectures indépendantes en parallèle : une panne réseau se signale en ~7 s, pas en 30
      var head = function () { return sb.from('orders').select('id', { count: 'exact', head: true }); };
      var page = after(search(scoped(sb.from('orders').select(REQ_COLS))), view.cursors[view.page])
        .order('created_at', { ascending: view.asc }).order('id', { ascending: view.asc })
        .limit(PAGE + 1);                                  // une ligne de plus : y a-t-il une page suivante ?
      var all = await Promise.all([
        referentials(),
        head().eq('status', 'a_verifier'),
        demandes(head()).neq('status', 'a_verifier'),
        head().in('status', ['en_attente', 'a_chiffrer']),
        demandes(head()).eq('status', 'annulee'),
        search(scoped(head())),                            // nombre de résultats du filtre et de la recherche
        page,
        // Droits relus à chaque chargement : sans eux la RLS renverrait des listes
        // vides (compte désactivé entre-temps), qu'il ne faut pas prendre pour « aucune demande ».
        sb.rpc('is_admin', { p_min_role: 'vente' })]);
      var pend = all[1], treated = all[2], norm = all[3], cancelled = all[4], total = all[5], r = all[6], adm = all[7];
      var bad = all.slice(1).filter(function (x) { return x.error; })[0];
      if (bad) throw { e: bad.error, s: bad.status };
      if (adm.data !== true) throw { e: { message: 'AURA:acces_refuse' } };
      if ([pend, treated, norm, cancelled].some(function (x) { return typeof x.count !== 'number'; }) || !Array.isArray(r.data)) throw { unexpected: true };
      if (mine !== loading) return;
      kp.innerHTML = kpi(pend.count, 'Demandes à vérifier', true) +
        kpi(treated.count, 'Demandes traitées') +
        kpi(norm.count, 'Commandes en attente', false, 'statuts « en attente » et « frais à chiffrer »') +
        kpi(cancelled.count, 'Demandes annulées');
      // Page devenue vide (demandes traitées entre-temps) : on revient à la précédente.
      if (!r.data.length && view.page > 0) { view.cursors.length = view.page; view.page--; view.listing = false; load(); return; }
      view.more = r.data.length > PAGE;
      view.rows = r.data.slice(0, PAGE);
      view.total = typeof total.count === 'number' ? total.count : null;
      done();
    } catch (x) {
      if (mine !== loading) return;
      var e = x && x.unexpected ? { kind: 'inconnue', text: 'Réponse inattendue du service : rien n\'est affiché. Actualisez dans un instant.' }
        : explain((x && x.e) || x, x && x.s) || { kind: 'inconnue', text: 'Erreur inattendue. Actualisez dans un instant.' };
      if (handleFatal(e)) return;
      kp.innerHTML = '';
      rowsBox.innerHTML = note(e.text, 'err');
      view.rows = []; view.more = false; view.total = null;
    } finally {
      clearTimeout(slow);
      if (mine === loading) { view.listing = false; pager(); }
    }
    function done() {
      if (mine !== loading) return;
      view.loadedAt = new Date();
      var l = root.querySelector('[data-loaded]');
      if (l) l.textContent = 'Actualisé à ' + view.loadedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      renderRows();
      if (view.jump) {                                     // changement de page : retour en haut de la liste
        view.jump = false;
        var list = root.querySelector('.adm-list');
        if (list && list.getBoundingClientRect().top < 0) list.scrollIntoView({ block: 'start' });
      }
    }
  }
  function kpi(n, label, strong, fine) {
    return '<div class="adm-kpi' + (strong && n ? ' adm-kpi--hot' : '') + '"><p class="adm-kpi__n">' + esc(n) + '</p>' +
      '<p class="adm-kpi__l">' + esc(label) + '</p>' + (fine ? '<p class="adm-kpi__f">' + esc(fine) + '</p>' : '') + '</div>';
  }
  /* Filtres, tous évalués par la base (RLS) sur public.orders :
     une demande de disponibilité est une commande née d'une demande :
     is_availability_request, colonne générée à partir de stock_hold_skipped
     (écrit à la création seulement, jamais modifié). Le motif lui-même
     (stock_hold_skipped) n'est pas lisible par le site (migration 13). */
  function demandes(q) { return q.eq('is_availability_request', true); }
  function scoped(q) {
    if (view.filter === 'a_verifier') return q.eq('status', 'a_verifier');
    if (view.filter === 'commandes') return q.eq('is_availability_request', false);   // commandes directes, lecture seule
    q = demandes(q);
    if (view.filter === 'acceptees') return q.not('status', 'in', '(a_verifier,annulee)');
    if (view.filter === 'annulees') return q.eq('status', 'annulee');
    return q;                                              // toutes les demandes
  }
  function ref(v) { return String(v || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 20); }
  function search(q) { var x = ref(view.q); return x ? q.ilike('order_number', '%' + x + '%') : q; }
  var TS = /^\d{4}-\d{2}-\d{2}[T ][\d:.]+(Z|[+-]\d{2}(:?\d{2})?)?$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  /* Curseur : lignes strictement après (created_at, id) dans l'ordre choisi. */
  function after(q, c) {
    if (!c) return q;
    if (!TS.test(c.t) || !UUID.test(c.id)) throw { unexpected: true };
    var op = view.asc ? 'gt' : 'lt';
    return q.or('created_at.' + op + '."' + c.t + '",and(created_at.eq."' + c.t + '",id.' + op + '.' + c.id + ')');
  }
  function pager() {
    var nav = root.querySelector('[data-pager]');
    if (!nav) return;
    var pages = view.total !== null ? Math.max(1, Math.ceil(view.total / PAGE)) : null;
    nav.hidden = !view.rows.length && view.page === 0;
    nav.querySelector('[data-prev]').disabled = view.listing || view.page === 0;
    nav.querySelector('[data-next]').disabled = view.listing || !view.more;
    nav.querySelector('[data-pageinfo]').textContent = 'Page ' + (view.page + 1) +
      (pages !== null ? ' sur ' + Math.max(pages, view.page + 1) : '') +
      (view.total !== null ? ' · ' + view.total + ' résultat' + (view.total > 1 ? 's' : '') : '');
  }
  /* Une commande directe n'a pas été « acceptée » : libellé sans ce mot. */
  function label(o, st) {
    if (o.is_availability_request === false && st === 'en_attente') return 'En attente';
    if (o.is_availability_request === false && st === 'a_chiffrer') return 'Frais à chiffrer';
    return STATUS[st] || st;
  }
  function zoneOf(r) { var z = view.zones[r.delivery_zone_id]; return z ? (z.is_pickup ? 'Retrait — ' : 'Livraison — ') + z.label : r.delivery_zone_id; }
  function amount(r) {
    return T.fmt(r.total_xof) + (r.delivery_fee_xof === null ? ' hors livraison' : '');
  }

  function renderRows() {
    var box = root.querySelector('[data-rows]');
    if (!box) return;
    var list = view.rows;                                 // filtrée, cherchée et triée par la base
    if (!list.length && ref(view.q)) { box.innerHTML = '<div class="adm-empty"><p class="adm-empty__t">Aucune référence ne correspond à « ' + esc(ref(view.q)) + ' ».</p></div>'; return; }
    if (!list.length) {
      box.innerHTML = '<div class="adm-empty"><p class="adm-empty__t">' +
        (view.filter === 'a_verifier' ? 'Aucune demande à vérifier.' : view.filter === 'commandes' ? 'Aucune commande.' : 'Aucune demande dans cette catégorie.') + '</p>' +
        '<p class="adm-fine">Les nouvelles demandes apparaissent après une actualisation.</p></div>';
      return;
    }
    box.innerHTML = '<ul class="adm-rows">' + list.map(function (r) {
      var items = (r.order_items || []);
      return '<li class="adm-row">' +
        '<div class="adm-row__main">' +
          '<p class="adm-row__ref">' + esc(r.order_number) + ' <span class="adm-badge adm-badge--' + esc(r.status) + '">' + esc(label(r, r.status)) + '</span></p>' +
          '<p class="adm-row__meta">' + esc(date(r.created_at)) + ' · ' + esc(zoneOf(r)) + '</p>' +
          '<ul class="adm-row__items">' + items.map(function (i) {
            return '<li>' + esc(i.product_name) + ' <span class="adm-dim">' + esc(i.brand_name) + ' · ' + esc(i.ml) + ' ml</span> × ' + esc(i.quantity) + '</li>';
          }).join('') + '</ul>' +
        '</div>' +
        '<div class="adm-row__side">' +
          '<p class="adm-row__amt">' + esc(amount(r)) + '</p>' +
          '<p class="adm-fine">' + (r.status === 'a_verifier' ? 'Montant estimé, non confirmé' : 'Montant enregistré') + '</p>' +
          '<button class="btn btn--ghost adm-row__btn" type="button" data-open="' + esc(r.id) + '">Ouvrir</button>' +
        '</div></li>';
    }).join('') + '</ul>';
    box.querySelectorAll('[data-open]').forEach(function (b) {
      b.addEventListener('click', function () { openDetail(b.getAttribute('data-open'), b); });
    });
  }

  /* ======================= DÉTAIL ======================= */
  var opener = null;
  function drawer() { return root.querySelector('[data-drawer]'); }
  function closeDetail() {
    var d = drawer(); if (!d) return;
    d.hidden = true; d.innerHTML = ''; document.documentElement.classList.remove('adm-lock');
    if (opener && document.contains(opener)) opener.focus();
  }
  async function fetchOrder(id) {
    var o = await sb.from('orders').select(DETAIL_COLS).eq('id', id).maybeSingle();
    if (o.error) return { error: o.error, status: o.status };
    if (!o.data) return { missing: true };
    var h = await sb.from('order_status_history').select('from_status, to_status, note, changed_at').eq('order_id', id).order('changed_at', { ascending: true });
    var s = await sb.from('stock_reservations').select('variant_id, quantity, status, expires_at').eq('order_id', id).eq('status', 'active');
    var bad = [h, s].filter(function (r) { return r.error; })[0];
    if (bad) return { error: bad.error, status: bad.status };
    return { order: o.data, history: h.data || [], reservations: s.data || [] };
  }
  async function openDetail(id, from) {
    opener = from || null;
    var d = drawer(); if (!d) return;
    d.hidden = false; document.documentElement.classList.add('adm-lock');
    d.innerHTML = '<div class="adm-panel" role="dialog" aria-modal="true" aria-label="Détail de la demande"><p class="adm-note">Chargement…</p></div>';
    var r = await fetchOrder(id);
    if (r.error) { var e = explain(r.error, r.status); closeDetail(); if (handleFatal(e)) return; flash(note(e.text, 'err')); return; }
    if (r.missing) { closeDetail(); flash(note(ERR.commande_inconnue, 'err')); load(); return; }
    renderDetail(r);
  }
  function renderDetail(r, result) {
    var o = r.order, s = o.delivery_snapshot || {}, d = drawer();
    var pending = o.status === 'a_verifier';
    var resBy = {}; r.reservations.forEach(function (x) { resBy[x.variant_id] = x; });
    d.innerHTML = '<div class="adm-panel" role="dialog" aria-modal="true" aria-labelledby="admDT" tabindex="-1">' +
      '<div class="adm-panel__head"><div><p class="eyebrow">' + (o.is_availability_request ? 'Demande de disponibilité' : 'Commande') + '</p>' +
        '<h2 class="adm-h1 adm-h1--panel" id="admDT">' + esc(o.order_number) + '</h2>' +
        '<p><span class="adm-badge adm-badge--' + esc(o.status) + '" data-status>' + esc(label(o, o.status)) + '</span></p></div>' +
        '<button class="adm-close" type="button" data-close aria-label="Fermer le détail">×</button></div>' +
      (result || '') +
      (pending ? '<p class="adm-warn">Cette demande n\'est pas encore une commande confirmée. Aucun paiement n\'a été demandé et aucun stock n\'a été réservé.</p>' : '') +
      '<h3 class="adm-h3">Articles</h3><table class="adm-table"><thead><tr><th scope="col">Produit</th><th scope="col">Format</th><th scope="col">Qté</th><th scope="col">Prix</th>' +
        (r.reservations.length ? '<th scope="col">Réservé</th>' : '') + '</tr></thead><tbody>' +
        (o.order_items || []).map(function (i) {
          var rv = resBy[i.variant_id];
          return '<tr><td>' + esc(i.product_name) + '<br><span class="adm-dim">' + esc(i.brand_name) + '</span></td><td>' + esc(i.ml) + ' ml</td><td>' + esc(i.quantity) + '</td><td>' + esc(T.fmt(i.line_total_xof)) + '</td>' +
            (r.reservations.length ? '<td>' + (rv ? esc(rv.quantity) + (rv.expires_at ? ' jusqu\'au ' + esc(date(rv.expires_at)) : '') : '—') + '</td>' : '') + '</tr>';
        }).join('') + '</tbody></table>' +
      '<dl class="adm-dl">' +
        '<div><dt>' + (pending ? 'Montant estimé (non confirmé)' : 'Montant') + '</dt><dd>' + esc(T.fmt(o.subtotal_xof)) + ' + ' +
          (o.delivery_fee_xof === null ? 'livraison à chiffrer' : esc(T.fmt(o.delivery_fee_xof)) + ' de livraison') + ' = <strong>' + esc(amount(o)) + '</strong>' +
          (o.prices_were_demo ? '<br><span class="adm-dim">Contient des prix de démonstration.</span>' : '') + '</dd></div>' +
        '<div><dt>Créée le</dt><dd>' + esc(date(o.created_at)) + '</dd></div>' +
        '<div><dt>Mode</dt><dd>' + esc(zoneOf(o)) + '</dd></div>' +
        '<div><dt>Adresse</dt><dd>' + esc([s.address, s.district, s.city].filter(Boolean).join(', ') || '—') + '</dd></div>' +
        '<div><dt>Paiement prévu</dt><dd>' + esc(view.pays[o.payment_method] || o.payment_method) + (pending ? ' <span class="adm-dim">(rien n\'est demandé avant confirmation)</span>' : '') + '</dd></div>' +
        '<div><dt>Client</dt><dd>' + esc(s.full_name || '—') + '<br>' + esc(s.phone || '') + (s.email ? '<br>' + esc(s.email) : '') + '</dd></div>' +
        (o.remarks ? '<div><dt>Remarque du client</dt><dd>' + esc(o.remarks) + '</dd></div>' : '') +
        (o.cancel_reason ? '<div><dt>Motif d\'annulation</dt><dd>' + esc(o.cancel_reason) + '</dd></div>' : '') +
        '<div><dt>Stock</dt><dd>' + esc(STOCK[o.stock_state] || o.stock_state) + '</dd></div>' +
      '</dl>' +
      '<h3 class="adm-h3">Historique</h3><ol class="adm-hist">' + r.history.map(function (h) {
        return '<li><span class="adm-dim">' + esc(date(h.changed_at)) + '</span> ' + esc(label(o, h.to_status)) + (h.note ? ' — ' + esc(h.note) : '') + '</li>';
      }).join('') + '</ol>' +
      (pending ? actions(o) : '<p class="adm-fine">' + (o.is_availability_request ? 'Cette demande n\'est plus à vérifier : aucune action possible ici.' : 'Commande en lecture seule : aucune action possible ici.') + '</p>') +
    '</div>';
    var panel = d.querySelector('.adm-panel');
    d.querySelector('[data-close]').addEventListener('click', closeDetail);
    d.onclick = function (ev) { if (ev.target === d) closeDetail(); };
    d.onkeydown = function (ev) { if (ev.key === 'Escape') closeDetail(); };
    if (pending) bindActions(o, r);
    panel.focus({ preventScroll: true });
  }
  function actions(o) {
    return '<section class="adm-actions" aria-label="Actions">' +
      '<div class="adm-actions__row">' +
        '<button class="btn" type="button" data-accept>Accepter et réserver le stock</button>' +
        '<button class="btn btn--ghost" type="button" data-cancel-open>Annuler la demande</button>' +
      '</div>' +
      '<p class="adm-msg" role="status" data-act-out></p>' +
      '<form class="adm-form adm-cancel" data-cancel hidden novalidate>' +
        '<label class="adm-label" for="admMotif">Motif de l\'annulation (obligatoire)</label>' +
        '<textarea class="adm-input" id="admMotif" rows="3" maxlength="500" required></textarea>' +
        '<label class="adm-check"><input type="checkbox" id="admSure"> Je confirme l\'annulation définitive de la demande ' + esc(o.order_number) + '.</label>' +
        '<div class="adm-actions__row"><button class="btn btn--danger" type="submit">Confirmer l\'annulation</button>' +
        '<button class="adm-link" type="button" data-cancel-close>Ne pas annuler</button></div>' +
      '</form></section>';
  }
  function bindActions(o, r) {
    var d = drawer(), out = d.querySelector('[data-act-out]');
    var acc = d.querySelector('[data-accept]'), co = d.querySelector('[data-cancel-open]'), form = d.querySelector('[data-cancel]');
    var lock = function (on) { [acc, co].concat([].slice.call(form.querySelectorAll('button,textarea,input'))).forEach(function (b) { b.disabled = on; }); };
    acc.addEventListener('click', function () { act('accept', o, r, null, out, lock); });
    co.addEventListener('click', function () { form.hidden = false; form.querySelector('textarea').focus(); });
    d.querySelector('[data-cancel-close]').addEventListener('click', function () { form.hidden = true; out.textContent = ''; });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var motif = form.admMotif.value.trim();
      if (!motif) { out.className = 'adm-msg adm-msg--err'; out.textContent = 'Indiquez le motif de l\'annulation.'; form.admMotif.focus(); return; }
      if (!form.admSure.checked) { out.className = 'adm-msg adm-msg--err'; out.textContent = 'Cochez la case de confirmation pour annuler la demande.'; return; }
      act('cancel', o, r, motif, out, lock);
    });
  }

  /* Action sur une demande : statut relu juste avant, fonction SQL seule,
     résultat du serveur vérifié avant tout affichage de succès. */
  async function act(kind, o, r, motif, out, lock) {
    if (busy[o.id]) return;                       // double clic, double tap
    busy[o.id] = true; lock(true);
    var sent = false;                             // l'ordre est-il parti vers la base ?
    out.className = 'adm-msg'; out.textContent = kind === 'accept' ? 'Acceptation en cours…' : 'Annulation en cours…';
    try {
      var cur = await sb.from('orders').select('status').eq('id', o.id).maybeSingle();
      if (cur.error) throw { e: cur.error, s: cur.status };
      if (!cur.data) throw { e: { message: 'AURA:commande_inconnue' } };
      if (cur.data.status !== 'a_verifier') throw { e: { message: 'AURA:transition_interdite' } };
      sent = true;
      var res = kind === 'accept'
        ? await sb.rpc('admin_accept_availability_request', { p_order: o.id })
        : await sb.rpc('admin_set_order_status', { p_order: o.id, p_to: 'annulee', p_note: motif });
      if (res.error) throw { e: res.error, s: res.status, kind: kind };
      var row = res.data;
      var expected = kind === 'accept' ? ['en_attente', 'a_chiffrer'] : ['annulee'];
      var fresh = await fetchOrder(o.id);
      if (!row || typeof row !== 'object' || row.order_number !== o.order_number || expected.indexOf(row.status) === -1 || fresh.error || fresh.missing) {
        busy[o.id] = false;
        if (!fresh.error && !fresh.missing) renderDetail(fresh, note('Réponse inattendue du serveur : rien n\'est affiché comme accepté ou annulé. Voici l\'état actuel lu dans la base.', 'err'));
        else { closeDetail(); flash(note('Réponse inattendue du serveur : actualisez avant de recommencer.', 'err')); }
        load(); return;
      }
      var msg;
      if (kind === 'accept') {
        var n = fresh.reservations.reduce(function (k, x) { return k + x.quantity; }, 0);
        var until = fresh.reservations.map(function (x) { return x.expires_at; }).filter(Boolean).sort()[0];
        msg = 'Demande ' + row.order_number + ' acceptée par la base : statut « ' + (STATUS[row.status] || row.status) + ' ». ' +
          (n ? n + ' article(s) réservé(s)' + (until ? ' jusqu\'au ' + date(until) : '') + '.' : 'Aucun format suivi en stock : rien à réserver.') +
          ' Contactez le client pour confirmer la commande et le paiement.';
      } else {
        msg = 'Demande ' + row.order_number + ' annulée par la base. Motif enregistré : « ' + row.cancel_reason + ' ».';
      }
      busy[o.id] = false;
      renderDetail(fresh, note(msg, 'ok'));
      flash(note(msg, 'ok'));
      load();
    } catch (x) {
      busy[o.id] = false;
      var e = explain((x && x.e) || x, x && x.s) ||
        { kind: 'inconnue', text: 'Le service a renvoyé une erreur inattendue. Rien n\'a été confirmé ; actualisez avant de recommencer.' };
      if (handleFatal(e)) return;
      /* Ordre envoyé mais réponse illisible ou perdue : la base a peut-être agi.
         On n'affirme ni succès ni échec : on relit l'état réel. */
      if (sent && (e.kind === 'inconnue' || e.kind === 'reseau')) {
        var f3 = await fetchOrder(o.id).catch(function () { return { error: true }; });
        load();
        if (!f3.error && !f3.missing) {
          renderDetail(f3, note('Réponse du serveur illisible ou perdue : impossible de confirmer le résultat de l\'action. Voici l\'état actuel lu dans la base' +
            (f3.order.status !== 'a_verifier' ? ' : la demande n\'est plus « À vérifier ».' : ' : la demande est toujours « À vérifier ».'), 'err'));
          return;
        }
        lock(false);
        out.className = 'adm-msg adm-msg--err';
        out.textContent = 'Réponse du serveur perdue : le résultat de l\'action est inconnu. Actualisez la page avant toute nouvelle action.';
        return;
      }
      if (e.kind === 'transition_interdite' || e.kind === 'conflit' || e.kind === 'commande_inconnue') {
        var f2 = await fetchOrder(o.id);
        load();
        if (!f2.error && !f2.missing) { renderDetail(f2, note(e.text, 'err')); return; }
        closeDetail(); flash(note(e.text, 'err')); return;
      }
      if (e.kind === 'stock_insuffisant') {
        lock(false);
        out.className = 'adm-msg adm-msg--err';
        out.textContent = e.text + await shortage(o);
        return;
      }
      lock(false);
      out.className = 'adm-msg adm-msg--err'; out.textContent = e.text;
    }
  }
  /* Détail du manque, lu dans la base (inventory, lecture réservée aux administrateurs). */
  async function shortage(o) {
    try {
      var ids = (o.order_items || []).map(function (i) { return i.variant_id; });
      var inv = await sb.from('inventory').select('variant_id, is_tracked, on_hand, reserved').in('variant_id', ids);
      if (inv.error || !Array.isArray(inv.data)) return '';
      var by = {}; inv.data.forEach(function (x) { by[x.variant_id] = x; });
      var lines = (o.order_items || []).filter(function (i) { var x = by[i.variant_id]; return x && x.is_tracked && x.on_hand - x.reserved < i.quantity; })
        .map(function (i) { var x = by[i.variant_id]; return i.product_name + ' ' + i.ml + ' ml : ' + Math.max(0, x.on_hand - x.reserved) + ' disponible(s) pour ' + i.quantity + ' demandé(s)'; });
      return lines.length ? ' En cause : ' + lines.join(' ; ') + '.' : '';
    } catch (e) { return ''; }
  }

  /* ======================= DÉMARRAGE ======================= */
  document.addEventListener('click', function (ev) { if (ev.target.closest && ev.target.closest('[data-logout]')) logout(); });
  if (!T.api || !T.api.configured || !T.api.client) {
    renderUnavailable('Le service Supabase n\'est pas configuré sur ce site : l\'administration en ligne n\'est pas disponible.');
    return;
  }
  T.api.client().then(function (c) {
    sb = c;
    if (!sb) { renderUnavailable('Le module de connexion n\'a pas pu être chargé. Actualisez la page.'); return; }
    sb.auth.onAuthStateChange(function (ev) {
      if (ev === 'SIGNED_OUT' && root.querySelector('[data-kpis], [data-mfa], [data-enroll]')) renderLogin('Vous avez été déconnecté.');
    });
    gate();
  });
})();
