/* =========================================================================
   checkout.js — Page de commande : coordonnées → livraison → paiement →
   remarques → vérification → confirmation.
   Aucun paiement n'est encaissé sur le site. La commande est enregistrée
   (localement, et dans Supabase si configuré) puis transmise à la boutique
   par un message WhatsApp pré-rempli : c'est ce message qui la fait partir.

   Le site ne peut pas savoir si le message a été envoyé. Après l'ouverture
   de WhatsApp, la commande reste « en attente d'envoi » (panier, saisie et
   référence conservés, même après un rechargement) jusqu'à ce que le client
   déclare lui-même l'avoir envoyée. Une même commande garde sa référence
   tant que son contenu ne change pas.

   Deux modes, choisis par config.js :
   · sans Supabase (site actuel) : référence créée par le navigateur, commande
     gardée sur l'appareil ; WhatsApp s'ouvre dès le clic ;
   · avec Supabase : la commande est d'abord créée par la fonction serveur
     create-order (T.api.createOrder), qui recalcule prix et frais, réserve le
     stock et attribue la référence. Le message WhatsApp reprend les montants
     du serveur. Un nouvel essai de la même commande réutilise la même clé
     d'idempotence : jamais de doublon, même après une coupure réseau.
     Si le serveur répond par une DEMANDE DE DISPONIBILITÉ (statut a_verifier :
     plafond de réservation dépassé, rien n'est réservé), ce n'est pas une
     commande : pas de message WhatsApp de commande, aucun paiement annoncé ;
     le client voit la référence et le message du serveur, et la boutique
     vérifie le stock avant de le recontacter.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  var cfg = T.config;

  /* ================= CONTRAT DE LA RÉPONSE create-order =================
     Réponse « ok » de la fonction serveur (handler.ts → publicOrder, montants
     de public.order_summary). Une réponse n'est utilisée que si elle est
     ENTIÈREMENT cohérente avec l'un des cas ci-dessous ; sinon elle est
     « invalide » : erreur affichée, rien d'enregistré, rien d'ouvert.
     Statuts comparés exactement. Un statut ajouté côté serveur doit être
     ajouté ici explicitement, après vérification du contrat.
       · demande  : a_verifier, kind « demande_disponibilite »,
                    stock_confirmation_pending vrai, aucune échéance ;
       · commande : en_attente ou a_chiffrer, kind « commande »,
                    stock_confirmation_pending faux, échéance absente ou datée ;
       · traitee  : statut atteint après traitement par la boutique, renvoyé
                    seulement au rejeu (replay vrai), kind « commande »,
                    stock_confirmation_pending faux, aucune échéance.
     Frais de livraison : inconnus (null) pour a_chiffrer, a_verifier ou
     annulee seulement, et toujours inconnus pour a_chiffrer (contrainte
     orders_fee_status_ck de la base). */
  var CONTRAT = (function () {
    var DEMANDE = 'a_verifier';
    var INITIAUX = ['en_attente', 'a_chiffrer'];
    var TRAITES = ['confirmee', 'en_preparation', 'expediee', 'prete_retrait', 'livree', 'annulee'];
    var SANS_FRAIS = ['a_chiffrer', 'a_verifier', 'annulee'];
    var REF = /^AUR-\d{4}-\d{6}$/;
    function has(list, v) { return list.indexOf(v) !== -1; }
    function entier(v) { return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= 0; }
    function date(v) { return typeof v === 'string' && v.length <= 40 && !isNaN(Date.parse(v)); }
    function ligne(i) {
      return !!i && typeof i === 'object' && typeof i.sku === 'string' && /^[A-Z0-9-]{1,80}$/.test(i.sku) &&
        typeof i.name === 'string' && i.name.length > 0 && i.name.length <= 200 &&
        entier(i.quantity) && i.quantity >= 1 && i.quantity <= 10 &&
        entier(i.unit_price_xof) && entier(i.line_total_xof) && i.line_total_xof === i.unit_price_xof * i.quantity;
    }
    /* Forme et montants communs à tous les cas ; renvoie le motif du refus, ou ''. */
    function forme(o) {
      if (!o || typeof o !== 'object' || Array.isArray(o)) return 'structure';
      if (typeof o.reference !== 'string' || !REF.test(o.reference)) return 'reference';
      if (typeof o.status !== 'string') return 'statut';
      if (o.kind !== 'commande' && o.kind !== 'demande_disponibilite') return 'kind';
      if (typeof o.stock_confirmation_pending !== 'boolean' || typeof o.replay !== 'boolean') return 'indicateurs';
      if (typeof o.status_message !== 'string' || !o.status_message.trim() || o.status_message.length > 600) return 'message';
      if (o.reservation_expires_at !== null && o.reservation_expires_at !== undefined && !date(o.reservation_expires_at)) return 'echeance';
      if (!Array.isArray(o.items) || !o.items.length || o.items.length > 30 || !o.items.every(ligne)) return 'lignes';
      var sum = o.items.reduce(function (k, i) { return k + i.line_total_xof; }, 0);
      var fee = o.delivery_fee_xof;
      if (!entier(o.subtotal_xof) || o.subtotal_xof !== sum) return 'montants';
      if (fee !== null && !entier(fee)) return 'montants';
      if (!entier(o.total_xof) || o.total_xof !== o.subtotal_xof + (fee || 0)) return 'montants';
      if (fee === null ? !has(SANS_FRAIS, o.status) : o.status === 'a_chiffrer') return 'frais';
      return '';
    }
    /* { type: 'demande' | 'commande' | 'traitee' | 'invalide', motif } */
    function analyser(o) {
      var bad = forme(o);
      if (bad) return { type: 'invalide', motif: bad };
      var echeance = o.reservation_expires_at != null;
      if (o.status === DEMANDE) {
        return o.kind === 'demande_disponibilite' && o.stock_confirmation_pending === true && !echeance
          ? { type: 'demande', motif: '' } : { type: 'invalide', motif: 'demande incoherente' };
      }
      if (has(INITIAUX, o.status)) {
        return o.kind === 'commande' && o.stock_confirmation_pending === false
          ? { type: 'commande', motif: '' } : { type: 'invalide', motif: 'commande incoherente' };
      }
      if (has(TRAITES, o.status)) {
        return o.kind === 'commande' && o.stock_confirmation_pending === false && o.replay === true && !echeance
          ? { type: 'traitee', motif: '' } : { type: 'invalide', motif: 'commande traitee incoherente' };
      }
      return { type: 'invalide', motif: 'statut inconnu' };
    }
    return { analyser: analyser, DEMANDE: DEMANDE, INITIAUX: INITIAUX.slice(), TRAITES: TRAITES.slice() };
  })();
  /* Exposé en lecture seule pour le test automatisé (supabase/tests/checkout_contrat.mjs). */
  T.contratCommande = { analyser: CONTRAT.analyser };

  var root = document.getElementById('checkout');
  if (!root || !T.cart) return;

  var DRAFT = T.cle('checkout-draft');   // saisie conservée si l'on revient au panier
  var LAST = T.cle('last-order');        // dernière commande, pour survivre à un rechargement
  var PENDING = T.cle('checkout-pending'); // commande ouverte dans WhatsApp, envoi pas encore déclaré
  var ORDERS = T.cle('orders');          // historique local (même clé que api.js)
  var ATTEMPT = T.cle('checkout-attempt'); // { sig, key } : clé d'idempotence de la commande en cours (mode serveur)
  var SERVER = !!(T.api && T.api.configured && T.api.createOrder);
  var PAY = cfg.payments || [];
  var steps = document.querySelectorAll('.flow-steps li');

  /* ============================ OUTILS ============================ */
  function zoneOf(city) {
    return (cfg.delivery || []).find(function (z) { return z.cities.indexOf(city) !== -1; }) || null;
  }
  function payOf(id) { return PAY.find(function (m) { return m.id === id; }) || null; }
  function payLabel(m, zone) { return m ? (zone && zone.pickup && m.pickupLabel ? m.pickupLabel : m.label) : ''; }
  function totals(city) {
    var sub = T.cart.calculateSubtotal();
    var z = zoneOf(city);
    var fee = z ? z.fee : undefined;              // undefined = ville pas encore choisie, null = sur devis
    var feeText = !z ? 'Selon la ville' : (fee === null ? 'Sur devis' : (fee === 0 ? 'Offerte' : T.fmt(fee)));
    return { sub: sub, zone: z, fee: fee, feeText: feeText, total: sub + (typeof fee === 'number' ? fee : 0) };
  }
  /* Numéro sénégalais : 70, 75, 76, 77, 78 (mobiles) ou 33 (fixe), avec ou sans 221 */
  function phoneOk(v, abroad) {
    var d = String(v).replace(/\D/g, '');
    if (abroad) return d.length >= 8 && d.length <= 15;
    if (d.indexOf('00221') === 0) d = d.slice(5);
    else if (d.indexOf('221') === 0 && d.length === 12) d = d.slice(3);
    return /^(7[05-8]\d{7}|33\d{7})$/.test(d);
  }
  var h1 = document.querySelector('main h1');
  var H1 = ['Votre panier', 'Finaliser la commande', 'Confirmation'];
  function setStep(k, title) {
    if (h1) h1.textContent = title || H1[k];
    steps.forEach(function (li, i) {
      li.classList.toggle('is-done', i < k);
      if (i === k) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
  }
  function scrollTop() { window.scrollTo({ top: 0, behavior: T.reduced ? 'auto' : 'smooth' }); }
  /* Historique : chaque étape a son entrée, pour que « Précédent / Suivant »
     du navigateur passe d'une étape à l'autre au lieu de quitter la page. */
  function mark(step, push) {
    try {
      if (push && !(history.state && history.state.co === step)) history.pushState({ co: step }, '');
      else history.replaceState({ co: step }, '');
    } catch (e) { /* historique indisponible : la page marche quand même */ }
  }

  /* ============================ GABARITS ============================ */
  function cityOptions(sel) {
    return '<option value="">Choisir une ville…</option>' + (cfg.delivery || []).map(function (z) {
      return '<optgroup label="' + T.esc(z.group) + '">' + z.cities.map(function (c) {
        return '<option' + (c === sel ? ' selected' : '') + '>' + T.esc(c) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  function field(name, label, attrs, hint) {
    return '<div class="co-field" data-f="' + name + '">' +
      '<label for="co-' + name + '">' + label + '</label>' +
      '<input id="co-' + name + '" name="' + name + '" aria-describedby="co-' + name + '-err' + (hint ? ' co-' + name + '-hint' : '') + '" ' + attrs + '>' +
      (hint ? '<p class="co-hint" id="co-' + name + '-hint">' + hint + '</p>' : '') +
      '<p class="co-err" id="co-' + name + '-err" aria-live="polite"></p></div>';
  }

  function formHTML(d) {
    return '<form class="co-form" id="coForm" novalidate>' +
      '<fieldset class="co-sec"><legend><span class="co-sec__n">1</span>Vos coordonnées</legend>' +
        '<div class="co-grid">' +
          field('nom', 'Nom complet', 'autocomplete="name" placeholder="Votre nom complet" required') +
          field('telephone', 'Téléphone', 'type="tel" inputmode="tel" autocomplete="tel" placeholder="Ex. 77 123 45 67" required', 'Le livreur et la boutique vous joignent sur ce numéro.') +
          field('email', 'E-mail (facultatif)', 'type="email" inputmode="email" autocomplete="email" maxlength="200" placeholder="nom@domaine.sn"', 'Pour que la boutique puisse aussi vous écrire.') +
        '</div></fieldset>' +

      '<fieldset class="co-sec"><legend><span class="co-sec__n">2</span>Livraison</legend>' +
        '<div class="co-grid">' +
          '<div class="co-field" data-f="ville"><label for="co-ville">Ville</label>' +
            '<select id="co-ville" name="ville" required aria-describedby="co-ville-err co-ville-hint">' + cityOptions(d.ville) + '</select>' +
            '<p class="co-hint" id="co-ville-hint" data-eta></p>' +
            '<p class="co-err" id="co-ville-err" aria-live="polite"></p></div>' +
          '<div data-address class="co-grid co-grid--full">' +
            field('quartier', 'Quartier', 'autocomplete="address-level3" placeholder="Parcelles Assainies, Plateau, Point E…" required') +
            field('adresse', 'Adresse de livraison', 'autocomplete="street-address" placeholder="Quartier, rue, numéro ou repère" required') +
          '</div>' +
        '</div></fieldset>' +

      '<fieldset class="co-sec" aria-describedby="co-paiement-err"><legend><span class="co-sec__n">3</span>Paiement</legend>' +
        '<div class="co-pay" role="radiogroup" aria-label="Moyen de paiement">' +
          PAY.map(function (m) {
            return '<label class="co-choice" data-pay="' + m.id + '"><input type="radio" name="paiement" value="' + m.id + '"' + (d.paiement === m.id ? ' checked' : '') + '>' +
              '<span class="co-choice__dot" aria-hidden="true"></span>' +
              '<span class="co-choice__txt"><span class="co-choice__label">' + T.esc(m.label) + '</span><span class="co-choice__hint">' + T.esc(m.hint || '') + '</span></span></label>';
          }).join('') +
        '</div>' +
        '<p class="co-err" id="co-paiement-err" aria-live="polite"></p>' +
        '<p class="co-note">Aucun paiement n\'est prélevé sur ce site. Après votre commande, la boutique vous confirme la disponibilité et vous indique comment régler.</p>' +
      '</fieldset>' +

      '<fieldset class="co-sec"><legend><span class="co-sec__n">4</span>Remarques <span class="co-opt">Facultatif</span></legend>' +
        '<div class="co-field" data-f="remarques"><label for="co-remarques" class="visually-hidden">Remarques</label>' +
          '<textarea id="co-remarques" name="remarques" rows="3" maxlength="500" placeholder="Instructions particulières pour la livraison, emballage cadeau…"></textarea></div>' +
      '</fieldset>' +

      '<div class="co-actions"><button class="btn btn--block" type="submit">Vérifier ma commande</button>' +
        '<a class="link-u" href="panier.html">Modifier le panier</a></div>' +
    '</form>';
  }

  function linesHTML(compact) {
    return '<ul class="co-lines">' + T.cart.lines().map(function (l) {
      return '<li class="co-line">' +
        '<img src="' + T.esc(l.image) + '" alt="" width="56" height="70" loading="lazy" decoding="async" class="' + (l.pack ? 'is-pack' : '') + '" onerror="this.onerror=null;this.removeAttribute(\'src\')">' +
        '<div class="co-line__info"><p class="co-line__name">' + T.esc(l.name) + '</p>' +
          '<p class="co-line__meta">' + T.esc(T.taille(l)) + (l.decouverte ? ' (découverte)' : '') + ' · ' + l.qty + ' × ' + T.fmt(l.price) + '</p></div>' +
        '<p class="price">' + T.fmt(l.total) + '</p></li>';
    }).join('') + '</ul>';
  }
  function totalsHTML(t) {
    return '<dl class="co-totals">' +
      '<div><dt>Sous-total</dt><dd class="price">' + T.fmt(t.sub) + '</dd></div>' +
      '<div><dt>Livraison</dt><dd>' + t.feeText + '</dd></div>' +
      '<div class="co-totals__total"><dt>Total' + (t.fee === null ? ' <span class="muted">hors livraison</span>' : '') + '</dt><dd class="price">' + T.fmt(t.total) + '</dd></div>' +
    '</dl>' +
    (cfg.demoPrices ? '<p class="co-demo">Prix de démonstration : la boutique vous confirme le prix sur WhatsApp avant tout paiement.</p>' : '');
  }

  /* ============================ ÉTAT ============================ */
  var draft = T.ls.get(DRAFT, {}) || {};
  /* Coordonnées enregistrées dans « Mon compte » : elles complètent les champs
     que le brouillon laisse vides (la saisie en cours reste prioritaire). */
  (function () {
    var p = T.ls.get(T.cle('profile'), null);
    if (!p || typeof p !== 'object') return;
    [['nom', 'full_name'], ['telephone', 'phone'], ['adresse', 'address']].forEach(function (c) {
      if (!draft[c[0]] && typeof p[c[1]] === 'string' && p[c[1]].trim()) draft[c[0]] = p[c[1]].trim();
    });
  })();
  var form = null, sumEl = null, submitting = false;
  var shown = '';                       // écran affiché : form, review, pending, done, empty
  var pushedFromForm = false;           // l'entrée d'historique « review » suit celle du formulaire

  function saveDraft() {
    if (!form) return;
    var f = form.elements;
    draft = {
      nom: f.nom.value, telephone: f.telephone.value, email: f.email.value, ville: f.ville.value,
      quartier: f.quartier.value, adresse: f.adresse.value,
      paiement: (form.querySelector('input[name="paiement"]:checked') || {}).value || '',
      remarques: f.remarques.value
    };
    T.ls.set(DRAFT, draft);
  }

  /* ============================ ÉCRANS ============================ */
  function renderEmpty() {
    setStep(0);
    shown = 'empty';
    root.innerHTML = '<div class="cart-empty">' +
      '<p class="eyebrow">Commande</p><p class="cart-empty__title">Votre panier est vide.</p>' +
      '<p class="cart-empty__text">' + T.esc(T.mot('ajoutezUn')) + '</p>' +
      '<a class="btn" href="boutique.html">' + T.esc(T.mot('decouvrir')) + '</a></div>';
  }

  function paintSummary() {
    if (!sumEl) return;
    var t = totals(form ? form.elements.ville.value : draft.ville);
    var n = T.cart.count();
    sumEl.innerHTML = '<details class="co-sum" ' + (matchMedia('(min-width: 960px)').matches ? 'open' : '') + '>' +
      '<summary><span>Récapitulatif <span class="muted">· ' + n + ' article' + (n > 1 ? 's' : '') + '</span></span><span class="price">' + T.fmt(t.total) + '</span></summary>' +
      '<div class="co-sum__body">' + linesHTML() + totalsHTML(t) +
        '<a class="link-u co-sum__edit" href="panier.html">Modifier le panier</a></div></details>';
  }

  function renderForm(note) {
    setStep(1);
    mark('form');
    shown = 'form';
    // Nouvelle commande en cours : l'écran de fin de la précédente ne doit plus revenir
    try { sessionStorage.removeItem(LAST); } catch (e) { /* navigation privée */ }
    root.innerHTML = '<div class="co">' + '<div class="co__main">' + formHTML(draft) + '</div>' + '<aside class="co__side" aria-label="Récapitulatif de commande"></aside></div>';
    form = root.querySelector('#coForm');
    sumEl = root.querySelector('.co__side');
    if (note) form.insertAdjacentHTML('afterbegin', '<p class="co-note" role="status" style="margin-bottom:24px;color:var(--gold-hi)">' + T.esc(note) + '</p>');
    var f = form.elements;
    ['nom', 'telephone', 'email', 'quartier', 'adresse', 'remarques'].forEach(function (k) { if (draft[k]) f[k].value = draft[k]; });
    onCity(false);
    paintSummary();

    form.addEventListener('input', function (e) {
      if (e.target.getAttribute('aria-invalid') === 'true') setErr(e.target.name, '');
      saveDraft();
    });
    form.addEventListener('change', function (e) {
      if (e.target.name === 'ville') { onCity(true); paintSummary(); }
      if (e.target.name === 'paiement') setErr('paiement', '');
      saveDraft();
    });
    // Validation douce : à la sortie d'un champ déjà rempli, pas pendant la frappe
    form.addEventListener('focusout', function (e) {
      var n = e.target.name;
      if (n === 'telephone' && e.target.value.trim()) checkPhone();
      if (n === 'email') checkEmail();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (validateCheckout()) renderReview();
    });
  }

  function onCity(fromUser) {
    var z = zoneOf(form.elements.ville.value);
    var pickup = !!(z && z.pickup), abroad = !!(z && z.group === 'CEDEAO');
    form.querySelector('[data-address]').hidden = pickup;
    var eta = form.querySelector('[data-eta]');
    eta.textContent = !z ? (cfg.delivery || []).map(function (g) {
        return g.pickup ? 'retrait en boutique offert' : g.group + ' ' + (g.fee === null ? 'sur devis' : T.fmt(g.fee));
      }).join(' · ') + '.'
      : z.pickup ? 'Retrait offert, ' + cfg.address + '.'
      : (z.fee === null ? 'Frais de livraison sur devis' : 'Livraison ' + T.fmt(z.fee)) + ' · ' + z.days[0] + ' à ' + z.days[1] + ' jours ouvrés.';
    // Libellés et disponibilité des moyens de paiement selon la zone
    PAY.forEach(function (m) {
      var lab = form.querySelector('[data-pay="' + m.id + '"]');
      lab.querySelector('.co-choice__label').textContent = payLabel(m, z);
      var off = !!(m.senegalOnly && abroad);
      lab.classList.toggle('is-off', off);
      var input = lab.querySelector('input');
      input.disabled = off;
      if (off && input.checked) input.checked = false;
    });
    if (fromUser) setErr('ville', '');
  }

  /* ============================ VALIDATION ============================ */
  function setErr(name, msg) {
    var err = root.querySelector('#co-' + name + '-err');
    var input = form && form.elements[name];
    if (input && input.setAttribute && !(input instanceof RadioNodeList)) {
      if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    }
    var wrap = root.querySelector('[data-f="' + name + '"]');
    if (wrap) wrap.classList.toggle('has-error', !!msg);
    if (err) err.textContent = msg || '';
    return !msg;
  }
  function checkPhone() {
    var f = form.elements, z = zoneOf(f.ville.value);
    var v = f.telephone.value.trim();
    if (!v) return setErr('telephone', 'Veuillez renseigner votre numéro de téléphone.');
    if (!phoneOk(v, z && z.group === 'CEDEAO')) {
      return setErr('telephone', z && z.group === 'CEDEAO' ? 'Numéro incomplet : ajoutez l\'indicatif du pays.' : 'Numéro sénégalais attendu, par exemple 77 123 45 67.');
    }
    return setErr('telephone', '');
  }
  function checkEmail() {
    var v = form.elements.email.value.trim();
    if (!v) return setErr('email', '');
    return setErr('email', /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v) ? '' : 'Adresse e-mail incomplète, par exemple nom@domaine.sn.');
  }
  function validateCheckout() {
    var f = form.elements, first = null;
    var z = zoneOf(f.ville.value);
    var mark = function (ok, el) { if (!ok && !first) first = el; };
    mark(setErr('nom', f.nom.value.trim().length >= 2 ? '' : 'Veuillez renseigner votre nom complet.'), f.nom);
    mark(checkPhone(), f.telephone);
    mark(checkEmail(), f.email);
    mark(setErr('ville', z ? '' : 'Veuillez choisir une ville ou le retrait en boutique.'), f.ville);
    if (!(z && z.pickup)) {
      mark(setErr('quartier', f.quartier.value.trim() ? '' : 'Veuillez indiquer votre quartier.'), f.quartier);
      mark(setErr('adresse', f.adresse.value.trim().length >= 4 ? '' : 'Veuillez indiquer l\'adresse de livraison.'), f.adresse);
    } else { setErr('quartier', ''); setErr('adresse', ''); }
    var pay = form.querySelector('input[name="paiement"]:checked');
    mark(setErr('paiement', pay ? '' : 'Veuillez choisir un moyen de paiement.'), form.querySelector('input[name="paiement"]:not([disabled])'));
    if (first) { first.focus(); first.scrollIntoView({ block: 'center', behavior: T.reduced ? 'auto' : 'smooth' }); return false; }
    return true;
  }
  /* Mêmes règles, appliquées au brouillon enregistré (écran de vérification,
     confirmation, retour par l'historique) : rien ne part sans être valide. */
  function draftOk(d) {
    d = d || {};
    var s = function (k) { return typeof d[k] === 'string' ? d[k].trim() : ''; };
    var z = zoneOf(d.ville), m = payOf(d.paiement);
    if (s('nom').length < 2 || !z || !m) return false;
    if (!phoneOk(s('telephone'), z.group === 'CEDEAO')) return false;
    if (s('email') && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s('email'))) return false;
    if (m.senegalOnly && z.group === 'CEDEAO') return false;
    if (!z.pickup && (!s('quartier') || s('adresse').length < 4)) return false;
    return true;
  }

  /* ============================ VÉRIFICATION ============================ */
  function snapshot() {
    saveDraft();
    ['nom', 'telephone', 'email', 'ville', 'quartier', 'adresse', 'paiement', 'remarques'].forEach(function (k) {
      if (typeof draft[k] !== 'string') draft[k] = '';
    });
    var t = totals(draft.ville), z = t.zone, m = payOf(draft.paiement);
    return {
      t: t, zone: z, pay: m,
      address: z && z.pickup ? 'Retrait en boutique — ' + cfg.address : draft.adresse.trim(),
      ville: z && z.pickup ? (T.config.address || 'Dakar') : draft.ville
    };
  }

  function renderReview(fromHistory, note) {
    var s = snapshot();
    setStep(1);
    if (!fromHistory) { pushedFromForm = shown === 'form'; mark('review', shown === 'form'); }
    shown = 'review';
    var row = function (label, value, target) {
      return '<div><dt>' + label + '</dt><dd>' + T.esc(value) + '</dd>' +
        (target ? '<dd class="co-review__edit"><button class="link-u" type="button" data-edit="' + target + '">Modifier<span class="visually-hidden"> ' + label + '</span></button></dd>' : '') + '</div>';
    };
    root.innerHTML = '<div class="co co--review">' +
      '<div class="co__main"><section class="co-review" aria-labelledby="coReviewTitle" tabindex="-1">' +
        '<p class="eyebrow">Dernière étape</p><h2 class="co-review__title" id="coReviewTitle">Vérifiez votre commande</h2>' +
        '<h3 class="co-review__h">Articles <a class="link-u" href="panier.html">Modifier</a></h3>' + linesHTML() + totalsHTML(s.t) +
        '<h3 class="co-review__h">Livraison et paiement</h3><dl class="co-review__dl">' +
          row('Nom', draft.nom.trim(), 'nom') +
          row('Téléphone', draft.telephone.trim(), 'telephone') +
          ((draft.email || '').trim() ? row('E-mail', draft.email.trim(), 'email') : '') +
          row('Adresse', s.address, s.zone && s.zone.pickup ? 'ville' : 'adresse') +
          row('Ville / quartier', s.ville + (s.zone && !s.zone.pickup && draft.quartier ? ' — ' + draft.quartier.trim() : ''), 'ville') +
          row('Paiement', payLabel(s.pay, s.zone), 'paiement') +
          row('Remarque', draft.remarques.trim() || 'Aucune', 'remarques') +
        '</dl>' +
        '<div class="co-confirm">' +
          (note ? '<p class="co-note" role="status" style="color:var(--gold-hi)">' + T.esc(note) + '</p>' : '') +
          (cfg.modeDemo
            ? '<p class="co-note">Démonstration : WhatsApp s’ouvrira avec le message prêt, sans destinataire. Rien n’est envoyé à une boutique ; aucune commande ni aucun paiement réels.</p>'
            : SERVER
            ? '<p class="co-note">En confirmant, votre commande est d\'abord enregistrée ; un bouton vous permet ensuite d\'ouvrir WhatsApp avec le message déjà rédigé pour la boutique (' + T.esc(cfg.phoneDisplay) + '). Elle ne part qu\'une fois le message envoyé ; votre panier reste conservé jusque-là.</p>'
            : '<p class="co-note">En confirmant, WhatsApp s\'ouvre avec votre commande déjà rédigée pour la boutique (' + T.esc(cfg.phoneDisplay) + '). Elle ne part qu\'une fois le message envoyé ; votre panier reste conservé jusque-là.</p>') +
          '<button class="btn btn--block" type="button" data-confirm>Confirmer la commande</button>' +
          '<button class="link-u" type="button" data-back>Revenir aux informations</button>' +
        '</div>' +
      '</section></div></div>';
    var sec = root.querySelector('.co-review');
    sec.focus({ preventScroll: true }); scrollTop();

    root.querySelector('[data-back]').addEventListener('click', function () {
      // Revenir par l'historique seulement si l'entrée précédente est bien le formulaire de cette page
      if (pushedFromForm && history.state && history.state.co === 'review') history.back(); else renderForm();
      scrollTop();
    });
    root.querySelectorAll('[data-edit]').forEach(function (b) {
      b.addEventListener('click', function () {
        renderForm();
        var el = b.dataset.edit === 'paiement' ? form.querySelector('input[name="paiement"]:checked') : form.elements[b.dataset.edit];
        if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); }
      });
    });
    root.querySelector('[data-confirm]').addEventListener('click', function (e) { submitOrder(e.currentTarget); });
  }

  /* ============================ ENVOI ============================ */
  function whatsappText(o) {
    var L = ['Bonjour ' + cfg.brand + ',', '', 'Je souhaite passer la commande suivante (réf. ' + o.id + ') :', ''];
    o.items.forEach(function (i) {
      L.push('- ' + i.name + ' (' + i.maison + ', ' + T.taille(i) + (i.decouverte ? ', format découverte' : '') + ') x ' + i.qty);
      L.push('  Prix : ' + T.fmt(i.price) + (i.qty > 1 ? ' l\'unité, ' + T.fmt(i.price * i.qty) + ' au total' : ''));
    });
    L.push('', 'Sous-total : ' + T.fmt(o.subtotal));
    L.push('Livraison : ' + (o.deliveryFee === null ? 'sur devis' : o.deliveryFee === 0 ? 'offerte' : T.fmt(o.deliveryFee)));
    L.push('Total : ' + T.fmt(o.total) + (o.deliveryFee === null ? ' (hors livraison)' : ''));
    if (cfg.demoPrices || o.pricesDemo) L.push('(Prix indiqués par le site à titre de démonstration : merci de me confirmer le prix.)');
    L.push('', 'Informations client :', '');
    L.push('Nom : ' + o.delivery.nom);
    L.push('Téléphone : ' + o.delivery.telephone);
    if (o.delivery.email) L.push('E-mail : ' + o.delivery.email);
    L.push('Adresse : ' + o.delivery.adresse);
    L.push('Ville / Quartier : ' + o.delivery.ville + (o.delivery.quartier ? ' — ' + o.delivery.quartier : ''));
    L.push('Moyen de paiement : ' + o.payment.label);
    L.push('', 'Remarque :', o.remarks || 'Aucune', '', 'Merci.');
    return L.join('\n');
  }
  function waLink(o) { return T.waLink(whatsappText(o)); }

  /* ======================= COMMANDE EN ATTENTE D'ENVOI =======================
     { order, sig, cartSig, opened, at } dans localStorage : survit au passage
     par WhatsApp, à un rechargement, à la fermeture de l'onglet. Le panier et
     la saisie ne sont vidés que lorsque le client déclare avoir envoyé. */
  function cartSig() {
    return JSON.stringify(T.cart.lines().map(function (l) { return [l.id, l.ml, l.qty, l.price]; }));
  }
  /* Même signature, lue directement dans le stockage : l'onglet a pu ne pas
     encore recevoir un changement fait à l'instant dans un autre onglet. */
  function storedCartSig() {
    var raw = T.ls.get(T.cle('cart'), []);
    return JSON.stringify((Array.isArray(raw) ? raw : []).map(function (i) {
      var p = i && T.byId(i.id), s = p && p.sizes.find(function (z) { return z.ml === Number(i.ml); });
      return p && s ? [p.id, s.ml, i.qty, T.priceOf(s)] : null;
    }).filter(Boolean));
  }
  /* Signature de la commande : même panier + mêmes informations = même commande, même référence. */
  function orderSig(s) {
    return JSON.stringify([cartSig(), s.t.fee === undefined ? null : s.t.fee, s.t.total,
      draft.nom.trim(), draft.telephone.trim(), (draft.email || '').trim(), s.address, s.ville,
      s.zone && s.zone.pickup ? '' : draft.quartier.trim(), s.pay ? s.pay.id : '', draft.remarques.trim()]);
  }
  var knownPendingId = '';              // dernière commande en attente vue par cet onglet
  function getPending() {
    var p = T.ls.get(PENDING, null);
    p = p && typeof p === 'object' && p.order && typeof p.order.id === 'string' && Array.isArray(p.order.items) && p.order.items.length ? p : null;
    if (p) knownPendingId = p.order.id;
    return p;
  }
  /* Commande de l'historique local dont l'envoi a été déclaré (dans cet onglet ou un autre) */
  function declaredOrder(id) {
    if (!id) return null;
    var o = localOrders().find(function (x) { return x && x.id === id; });
    return o && o.sentAt && Array.isArray(o.items) && o.delivery ? o : null;
  }
  function setPending(p) { T.ls.set(PENDING, p); }
  /* La clé d'idempotence suit la commande en attente : une fois celle-ci
     terminée ou abandonnée, une commande identique passée plus tard est une
     nouvelle commande (nouvelle référence). */
  function dropPending() {
    try { localStorage.removeItem(PENDING); localStorage.removeItem(ATTEMPT); } catch (e) { /* stockage indisponible */ }
  }

  /* Historique local des commandes (clé partagée avec api.js et « Mon compte ») */
  function localOrders() { var l = T.ls.get(ORDERS, []); return Array.isArray(l) ? l : []; }
  function updateLocalOrder(id, patch) {
    var list = localOrders(), hit = false;
    list = list.map(function (o) { if (o && o.id === id) { hit = true; return Object.assign({}, o, patch); } return o; });
    if (hit) T.ls.set(ORDERS, list);
    return hit;
  }
  /* Abandon d'une commande en attente devenue obsolète (panier ou informations
     modifiés). Elle reste dans l'historique (le client a pu l'envoyer sans le
     déclarer), mais avec un statut qui la distingue de la nouvelle. */
  function retirePending(p) {
    if (!p) return;
    // Une demande de disponibilité reste enregistrée telle quelle chez la boutique.
    if (!isRequest(p)) updateLocalOrder(p.order.id, { status: 'Envoi non déclaré — remplacée par une commande plus récente' });
    dropPending();
  }
  function isRequest(p) { return !!(p && p.order && p.order.kind === 'demande'); }

  function newRef() {
    var used = {};
    localOrders().forEach(function (o) { if (o && o.id) used[o.id] = true; });
    var prefix = (cfg.id || 'aura').replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase();
    var id;
    do {
      id = prefix + '-' + Date.now().toString(36).slice(-5).toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
    } while (used[id]);
    return id;
  }

  /* Secours pour un appareil sans application WhatsApp : même destinataire
     (celui du lien wa.me, donc de la configuration) et même message, sur
     WhatsApp Web. Chaîne vide si le lien n'a pas la forme attendue. */
  function webLink(wa) {
    var m = /^https:\/\/wa\.me\/(\d*)(?:\?text=([^#\s]*))?$/.exec(String(wa || ''));
    return m ? 'https://web.whatsapp.com/send?' + (m[1] ? 'phone=' + m[1] + '&' : '') + 'text=' + (m[2] || '') : '';
  }

  /* Ouvre WhatsApp dans le geste de l'utilisateur ; renvoie false si c'est bloqué. */
  function openWhatsApp(link) {
    var win = null;
    try { win = window.open(link, '_blank'); if (win) win.opener = null; } catch (err) { win = null; }
    return !!win;
  }

  /* ============================ ENVOI ============================ */
  function submitOrder(btn) {
    if (submitting) return;                 // double clic, double tap
    if (!T.cart.count()) { renderEmpty(); return; }
    var s = snapshot();                     // panier et frais relus au moment du clic
    if (!draftOk(draft) || !s.pay || !s.zone) {
      renderForm('Certaines informations sont à compléter avant de confirmer.');
      validateCheckout();
      return;
    }
    submitting = true;
    btn.disabled = true; btn.classList.add('is-busy');
    btn.innerHTML = '<span class="spin" aria-hidden="true"></span>Ouverture de WhatsApp…';

    var sig = orderSig(s);
    var p = getPending();
    var order, isNew = false;
    if (p && p.sig === sig && isRequest(p)) {
      submitting = false;                   // demande déjà enregistrée : on la remontre, sans WhatsApp
      renderRequest(p.order, true);
      return;
    }
    if (p && p.sig === sig) {
      order = p.order;                      // même commande : même référence, rien de nouveau dans l'historique
    } else if (SERVER) {
      if (p) retirePending(p);              // l'ancienne tentative n'a jamais été déclarée envoyée
      submitToServer(btn, s, sig);          // référence et montants attribués par le serveur
      return;
    } else {
      if (p) retirePending(p);              // l'ancienne tentative n'a jamais été déclarée envoyée
      isNew = true;
      var lines = T.cart.lines();
      order = {
        id: newRef(),
        at: new Date().toISOString(),
        items: lines.map(function (l) { return { id: l.id, name: l.name, maison: l.maison, ml: l.ml, label: l.label, decouverte: l.decouverte, qty: l.qty, price: l.price, image: l.image }; }),
        subtotal: s.t.sub, deliveryFee: s.t.fee === undefined ? null : s.t.fee, total: s.t.total,
        delivery: { nom: draft.nom.trim(), telephone: draft.telephone.trim(), email: (draft.email || '').trim(),
          adresse: s.address, quartier: s.zone && s.zone.pickup ? '' : draft.quartier.trim(), ville: s.ville },
        payment: { method: s.pay.id, label: payLabel(s.pay, s.zone), phone: draft.telephone.trim() },
        remarks: draft.remarques.trim(),
        /* Le site ne sait pas si le message a été envoyé : statut neutre. */
        status: 'Prête — à envoyer sur WhatsApp'
      };
      order.whatsapp = waLink(order);       // conservé avec la commande, pour la renvoyer depuis « Mon compte »
    }

    /* WhatsApp s'ouvre dans le geste de l'utilisateur (sinon le navigateur
       bloque la fenêtre). Si c'est bloqué, l'écran suivant propose le lien. */
    var opened = openWhatsApp(order.whatsapp);
    p = { order: order, sig: sig, cartSig: cartSig(), opened: opened || !!(p && p.opened && !isNew), at: Date.now() };
    setPending(p);

    Promise.resolve(isNew && T.api && T.api.saveOrder ? T.api.saveOrder(order) : null)
      .catch(function () { /* l'envoi WhatsApp reste la voie principale */ })
      .then(function () {
        submitting = false;
        renderPending(p, opened, true);
      });
  }

  /* ======================= MODE SERVEUR (create-order) ======================= */
  function skuOf(l) { return (l.id + '-' + Math.round(Number(l.ml))).toUpperCase(); }
  /* Clé d'idempotence : la même pour la même commande (même signature), y
     compris après une erreur réseau ou un rechargement. */
  function attemptKey(sig) {
    var a = T.ls.get(ATTEMPT, null);
    if (a && a.sig === sig && typeof a.key === 'string') return a.key;
    a = { sig: sig, key: T.api.newKey() };
    T.ls.set(ATTEMPT, a);
    return a.key;
  }
  function serverPayload(s, key) {
    var pickup = !!(s.zone && s.zone.pickup);
    return {
      idempotency_key: key,
      items: T.cart.lines().map(function (l) { return { sku: skuOf(l), qty: l.qty }; }),   // ni prix ni total
      customer: { full_name: draft.nom.trim(), phone: draft.telephone.trim(), email: (draft.email || '').trim() },
      delivery: { city: draft.ville, district: pickup ? '' : draft.quartier.trim(), address: pickup ? '' : draft.adresse.trim() },
      payment_method: s.pay.id,
      remarks: draft.remarques.trim()
    };
  }
  /* Commande renvoyée par le serveur → commande locale (affichage, WhatsApp, « Mon compte »). */
  function orderFromServer(o, s, lines, key) {
    var bySku = {};
    lines.forEach(function (l) { bySku[skuOf(l)] = l; });
    var order = {
      id: o.reference,
      at: new Date().toISOString(),
      server: true, key: key, pricesDemo: !!o.prices_were_demo,
      items: o.items.map(function (i) {
        var l = bySku[i.sku] || {};
        return { id: l.id || '', name: i.name, maison: i.brand, ml: i.ml, label: l.label, decouverte: false,
          qty: i.quantity, price: i.unit_price_xof, image: l.image || '' };
      }),
      subtotal: o.subtotal_xof, deliveryFee: o.delivery_fee_xof === undefined ? null : o.delivery_fee_xof, total: o.total_xof,
      delivery: { nom: draft.nom.trim(), telephone: draft.telephone.trim(), email: (draft.email || '').trim(),
        adresse: s.address, quartier: s.zone && s.zone.pickup ? '' : draft.quartier.trim(), ville: s.ville },
      payment: { method: s.pay.id, label: payLabel(s.pay, s.zone), phone: draft.telephone.trim() },
      remarks: draft.remarques.trim(),
      status: 'Prête — à envoyer sur WhatsApp',
      statusMessage: serverText(o, ''),
      reservedUntil: typeof o.reservation_expires_at === 'string' && !isNaN(Date.parse(o.reservation_expires_at)) ? o.reservation_expires_at : null
    };
    order.whatsapp = waLink(order);
    return order;
  }
  /* Demande de disponibilité renvoyée par le serveur : mêmes informations,
     mais ni lien WhatsApp de commande ni statut de commande. */
  function requestFromServer(o, s, lines, key) {
    var req = orderFromServer(o, s, lines, key);
    delete req.whatsapp;
    req.reservedUntil = null;               // rien n'est réservé pour une demande
    req.kind = 'demande';
    req.status = 'Demande de disponibilité — en attente de vérification par la boutique';
    req.statusMessage = serverText(o, 'Demande de disponibilité enregistrée. Ce n\'est pas encore une commande confirmée : la boutique vérifie le stock et vous contacte avant toute confirmation. Aucun paiement ne vous sera demandé d\'ici là.');
    return req;
  }
  /* Commande déjà traitée (rejeu tardif) : message exact pour chaque statut
     connu (CONTRAT.TRAITES). */
  var TRAITEE = {
    confirmee: 'est déjà confirmée par la boutique',
    en_preparation: 'est déjà en préparation',
    expediee: 'a déjà été expédiée',
    prete_retrait: 'est déjà prête au retrait en boutique',
    livree: 'a déjà été livrée',
    annulee: 'a été annulée'
  };
  function serverText(o, fallback) {
    return typeof o.status_message === 'string' && o.status_message.trim() && o.status_message.length <= 600
      ? o.status_message.trim() : fallback;
  }
  function serverErrorText(r) {
    if (r.network) return 'Connexion au service de commande impossible. Vérifiez votre connexion puis confirmez de nouveau : votre panier et vos informations sont conservés, et la commande ne sera pas enregistrée deux fois.';
    if (r.error === 'stock_insuffisant' || r.error === 'article_indisponible') return (r.message || 'Un article n\'est plus disponible.') + ' Modifiez votre panier puis confirmez de nouveau.';
    if (r.message) return r.message;
    return 'Le service de commande est momentanément indisponible. Réessayez dans un instant' + (cfg.phoneDisplay ? ', ou contactez la boutique au ' + cfg.phoneDisplay : '') + '.';
  }
  function submitToServer(btn, s, sig) {
    var lines = T.cart.lines(), cs = cartSig();   // panier tel qu'au moment du clic
    var key = attemptKey(sig);
    /* Aucune fenêtre n'est ouverte avant la réponse : WhatsApp ne s'ouvre que
       lorsque le client appuie sur « Ouvrir WhatsApp », une fois la commande
       enregistrée et la réponse entièrement validée. */
    btn.innerHTML = '<span class="spin" aria-hidden="true"></span>Enregistrement de votre commande…';
    T.api.createOrder(serverPayload(s, key)).then(function (r) {
      submitting = false;
      if (!r || !r.ok) {
        if (r && r.error === 'idempotence_conflit') { try { localStorage.removeItem(ATTEMPT); } catch (err) { /* idem */ } }
        renderReview(false, serverErrorText(r || {}));
        return;
      }
      var verdict = CONTRAT.analyser(r.order);
      if (verdict.type === 'invalide' || (verdict.type === 'traitee' && !TRAITEE[r.order.status])) {
        /* Rien n'est enregistré ni ouvert ; la clé d'idempotence est gardée :
           le prochain essai interroge de nouveau le serveur pour la même commande. */
        renderReview(false, 'Le service de commande a renvoyé une réponse inattendue : rien n\'est confirmé. Votre panier et vos informations sont conservés ; réessayez dans un instant, la commande ne sera pas enregistrée deux fois' + (cfg.phoneDisplay ? ', ou contactez la boutique au ' + cfg.phoneDisplay : '') + '.');
        return;
      }
      if (verdict.type === 'demande') {
        var req = requestFromServer(r.order, s, lines, key);
        T.api.saveOrder(req);
        setPending({ order: req, sig: sig, cartSig: cs, opened: false, at: Date.now() });
        renderRequest(req, true);
        return;
      }
      if (verdict.type === 'traitee') {
        /* Nouvel essai d'une commande déjà traitée par la boutique : ni WhatsApp,
           ni nouvelle commande, rien dans l'historique. Annulée : la clé est
           abandonnée, le prochain essai crée une nouvelle commande. */
        if (r.order.status === 'annulee') { try { localStorage.removeItem(ATTEMPT); } catch (err) { /* idem */ } }
        renderReview(false, 'Cette commande (réf. ' + r.order.reference + ') ' + TRAITEE[r.order.status] + '. Rien de nouveau n\'a été enregistré.' +
          (r.order.status === 'annulee' ? ' Vous pouvez confirmer de nouveau pour passer une nouvelle commande.' : (cfg.phoneDisplay ? ' Pour toute question, contactez la boutique au ' + cfg.phoneDisplay + '.' : '')));
        return;
      }
      /* verdict.type === 'commande' : en_attente ou a_chiffrer, contrat vérifié. */
      var order = orderFromServer(r.order, s, lines, key);
      /* Prix ou frais différents de ceux affichés : le client en est averti
         avant d'ouvrir WhatsApp. */
      var shownPrices = {};
      lines.forEach(function (l) { shownPrices[skuOf(l)] = l.price; });
      var changed = order.total !== s.t.total || r.order.items.some(function (i) { return shownPrices[i.sku] !== i.unit_price_xof; });
      T.api.saveOrder(order);
      var np = { order: order, sig: sig, cartSig: cs, opened: false, at: Date.now() };
      setPending(np);
      renderPending(np, null, true, changed
        ? 'Les prix ou les frais ont été mis à jour par la boutique depuis l\'affichage de votre panier. Le total retenu pour votre commande est ' + T.fmt(order.total) + (order.deliveryFee === null ? ' hors livraison' : '') + ' : vérifiez-le avant d\'envoyer votre message.'
        : '');
    }, function () {
      submitting = false;
      renderReview(false, serverErrorText({ network: true }));
    }).catch(function () {
      /* Filet de sécurité : une erreur imprévue pendant l'affichage ne laisse
         jamais le bouton bloqué ni une fausse confirmation à l'écran. */
      submitting = false;
      if (getPending() && getPending().sig === sig) { boot(); return; }   // commande ou demande déjà enregistrée ici
      renderReview(false, 'Une erreur inattendue s\'est produite : rien n\'est confirmé. Votre panier et vos informations sont conservés ; réessayez dans un instant, la commande ne sera pas enregistrée deux fois.');
    });
  }

  function untilText(iso) {
    try {
      return new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
    } catch (e) { return new Date(iso).toLocaleString(); }
  }
  function renderPending(p, justOpened, push, note) {
    var o = p.order;
    setStep(2, 'Envoi de la commande');
    mark('pending', push);
    shown = 'pending';
    var n = o.items.reduce(function (k, i) { return k + i.qty; }, 0);
    var intro = note
      ? 'Vérifiez le montant ci-dessous, puis ouvrez le message déjà rédigé avec le bouton, envoyez-le et revenez ici pour terminer.'
      : justOpened
      ? 'Votre application WhatsApp a été ouverte. Après avoir envoyé votre message, revenez ici pour terminer.'
      : (justOpened === null && !p.opened)
      ? 'Votre message de commande est prêt. Appuyez sur « Ouvrir WhatsApp » ci-dessous, envoyez le message déjà rédigé, puis revenez ici pour terminer.'
      : (justOpened === false
        ? 'WhatsApp ne s\'est pas ouvert automatiquement. Utilisez le bouton ci-dessous pour ouvrir le message déjà rédigé, envoyez-le, puis revenez ici pour terminer.'
        : 'Votre commande est prête dans WhatsApp mais son envoi n\'a pas encore été confirmé. Après avoir envoyé votre message, revenez ici pour terminer.');
    root.innerHTML = '<section class="co-done" tabindex="-1" aria-labelledby="coPendTitle" data-pending>' +
      '<p class="eyebrow">Commande ' + T.esc(o.id) + ' · en attente d\'envoi</p>' +
      '<h2 class="co-done__title" id="coPendTitle">Envoyez votre message WhatsApp</h2>' +
      '<p class="co-done__text" role="status">' + intro + '</p>' +
      (note ? '<p class="co-note" role="alert" style="text-align:center;color:var(--gold-hi)">' + T.esc(note) + '</p>' : '') +
      (o.statusMessage ? '<p class="co-note" style="text-align:center" data-server-msg>' + T.esc(o.statusMessage) + '</p>' : '') +
      '<p class="co-note" style="text-align:center">Ouvrir WhatsApp ne suffit pas : la boutique ne reçoit votre commande qu\'une fois le message envoyé. Votre panier reste conservé d\'ici là.</p>' +
      '<a class="btn" href="' + T.esc(o.whatsapp) + '" target="_blank" rel="noopener" data-wa><i class="bi bi-whatsapp" aria-hidden="true"></i>' + (p.opened ? 'Rouvrir WhatsApp' : 'Ouvrir WhatsApp') + '</a>' +
      (webLink(o.whatsapp) ? '<p class="co-note" style="text-align:center;margin-top:10px">WhatsApp ne s\'ouvre pas ? <a class="link-u" href="' + T.esc(webLink(o.whatsapp)) + '" target="_blank" rel="noopener" data-wa-web>Utiliser WhatsApp Web</a></p>' : '') +
      '<div class="co-confirm" data-choices style="margin-top:20px">' +
        '<button class="btn btn--ghost btn--block" type="button" data-sent>J\'ai envoyé ma commande</button>' +
        '<button class="link-u" type="button" data-notsent>Je n\'ai pas envoyé ma commande</button>' +
      '</div>' +
      '<div class="co-confirm" data-ask hidden style="margin-top:20px;display:none">' +
        '<p class="co-done__text" id="coAsk">Confirmez-vous avoir appuyé sur « Envoyer » dans WhatsApp ? Votre panier sera alors vidé.</p>' +
        '<button class="btn btn--block" type="button" data-sent-yes aria-describedby="coAsk">Oui, mon message est envoyé</button>' +
        '<button class="link-u" type="button" data-sent-no>Non, revenir</button>' +
      '</div>' +
      '<dl class="co-done__dl">' +
        '<div><dt>Articles</dt><dd>' + n + '</dd></div>' +
        '<div><dt>' + (o.delivery.quartier ? 'Livraison' : 'Retrait') + '</dt><dd>' + T.esc(o.delivery.adresse) + '</dd></div>' +
        '<div><dt>Paiement</dt><dd>' + T.esc(o.payment.label) + '</dd></div>' +
        '<div><dt>Total</dt><dd class="price">' + T.fmt(o.total) + (o.deliveryFee === null ? ' + livraison' : '') + '</dd></div>' +
        (o.reservedUntil ? '<div><dt>Articles réservés jusqu\'au</dt><dd data-reserved>' + T.esc(untilText(o.reservedUntil)) + '</dd></div>' : '') +
      '</dl>' +
    '</section>';
    var sec = root.querySelector('[data-pending]');
    sec.focus({ preventScroll: true }); scrollTop();

    var choices = sec.querySelector('[data-choices]'), ask = sec.querySelector('[data-ask]');
    // .co-confirm impose display:grid : l'attribut hidden seul ne suffit pas
    var show = function (el, on) { el.hidden = !on; el.style.display = on ? '' : 'none'; };
    /* Ouvrir n'est pas envoyer : on retient seulement que le lien a servi
       (libellé « Rouvrir »). L'envoi reste déclaré par le client. */
    var markOpened = function () {
      var cur = getPending();
      if (cur && cur.order.id === o.id && !cur.opened) { cur.opened = true; setPending(cur); }
    };
    sec.querySelector('[data-wa]').addEventListener('click', markOpened);
    if (sec.querySelector('[data-wa-web]')) sec.querySelector('[data-wa-web]').addEventListener('click', markOpened);
    sec.querySelector('[data-sent]').addEventListener('click', function () {
      show(choices, false); show(ask, true);
      ask.querySelector('[data-sent-yes]').focus();
    });
    sec.querySelector('[data-sent-no]').addEventListener('click', function () {
      show(ask, false); show(choices, true);
      choices.querySelector('[data-sent]').focus();
    });
    sec.querySelector('[data-sent-yes]').addEventListener('click', function () { declareSent(o.id); });
    sec.querySelector('[data-notsent]').addEventListener('click', function () {
      if (!T.cart.count()) {               // panier vidé entre-temps : plus rien à réessayer ici
        updateLocalOrder(o.id, { status: 'Non envoyée — abandonnée' });
        dropPending(); renderEmpty(); mark('empty'); return;
      }
      renderReview(false, 'Votre panier et vos informations sont conservés. Vous pouvez réessayer quand vous voulez : la référence ' + o.id + ' reste la même tant que la commande ne change pas.');
    });
  }

  /* ===================== DEMANDE DE DISPONIBILITÉ (a_verifier) =====================
     Enregistrée par le serveur sans réservation : ce n'est pas une commande.
     Pas de WhatsApp de commande, aucun paiement annoncé. Le panier reste
     intact jusqu'à ce que le client choisisse « Terminer ». */
  function renderRequest(o, push, finished) {
    setStep(1, finished ? 'Demande enregistrée' : 'Demande de disponibilité');   // étape « Confirmation » non atteinte
    mark('request', push);
    shown = 'request';
    var n = o.items.reduce(function (k, i) { return k + i.qty; }, 0);
    root.innerHTML = '<section class="co-done" tabindex="-1" aria-labelledby="coReqTitle" data-request>' +
      '<p class="eyebrow">Demande ' + T.esc(o.id) + ' · non confirmée</p>' +
      '<h2 class="co-done__title" id="coReqTitle">Demande de disponibilité enregistrée</h2>' +
      '<p class="co-done__text" role="status" data-server-msg>' + T.esc(o.statusMessage || '') + '</p>' +
      '<p class="co-note" style="text-align:center;color:var(--gold-hi)">Votre commande n\'est pas encore confirmée et aucun paiement n\'est demandé à ce stade : ne réglez rien avant la confirmation de la boutique' +
        (o.delivery && o.delivery.telephone ? ', qui vous contactera au <span style="white-space:nowrap">' + T.esc(o.delivery.telephone) + '</span>' : '') + '.</p>' +
      '<dl class="co-done__dl">' +
        '<div><dt>Articles</dt><dd>' + n + '</dd></div>' +
        '<div><dt>' + (o.delivery.quartier ? 'Livraison' : 'Retrait') + '</dt><dd>' + T.esc(o.delivery.adresse) + '</dd></div>' +
        '<div><dt>Paiement prévu</dt><dd>' + T.esc(o.payment.label) + ' · après confirmation</dd></div>' +
        '<div><dt>Montant estimé</dt><dd class="price">' + T.fmt(o.total) + (o.deliveryFee === null ? ' + livraison' : '') + '</dd></div>' +
      '</dl>' +
      (finished
        ? '<p class="co-done__more"><a class="link-u" href="boutique.html">Continuer mes achats</a>' + (T.module('compte') ? ' <span aria-hidden="true">·</span> <a class="link-u" href="compte.html#commandes">Mes commandes</a>' : '') + '</p>'
        : '<div class="co-confirm" style="margin-top:8px">' +
            '<button class="btn btn--block" type="button" data-req-done>Terminer</button>' +
            '<p class="co-note">« Terminer » vide votre panier ; votre demande reste enregistrée sous la référence ' + T.esc(o.id) + '. Pour commander une quantité plus petite à la place, modifiez plutôt votre panier.</p>' +
            '<a class="link-u" href="panier.html">Modifier le panier</a>' +
          '</div>') +
    '</section>';
    var sec = root.querySelector('[data-request]');
    sec.focus({ preventScroll: true }); scrollTop();
    var done = sec.querySelector('[data-req-done]');
    if (done) done.addEventListener('click', function () { finishRequest(o.id); });
  }
  function finishRequest(id) {
    var p = getPending();
    if (!p || !isRequest(p) || p.order.id !== id) { boot(); return; }   // déjà traitée ailleurs
    var o = Object.assign({}, p.order, { finishedAt: new Date().toISOString() });
    try { sessionStorage.setItem(LAST, JSON.stringify(o)); } catch (err) { /* navigation privée */ }
    dropPending();
    var stored = storedCartSig();
    if (stored === '[]' || stored === p.cartSig) {   // articles ajoutés depuis : panier conservé
      submitting = true;
      T.cart.clear();
      submitting = false;
      try { localStorage.removeItem(DRAFT); } catch (err) { /* idem */ }
      draft = {};
    }
    knownPendingId = '';
    renderRequest(o, true, true);
  }

  /* Le client déclare avoir envoyé : seulement maintenant, panier et saisie sont vidés. */
  function declareSent(id) {
    var p = getPending();
    if (!p || p.order.id !== id) { boot(); return; }   // déjà traité ailleurs (autre onglet)
    var o = Object.assign({}, p.order, { status: 'Envoi déclaré sur WhatsApp — en attente de la boutique', sentAt: new Date().toISOString() });
    updateLocalOrder(o.id, { status: o.status, sentAt: o.sentAt });
    try { sessionStorage.setItem(LAST, JSON.stringify(o)); } catch (err) { /* navigation privée */ }
    dropPending();
    /* Le panier n'est vidé que s'il contient encore exactement cette commande :
       des articles ajoutés depuis (ici ou dans un autre onglet) sont conservés. */
    var stored = storedCartSig();
    var kept = stored !== '[]' && stored !== p.cartSig;
    if (!kept) {
      submitting = true;                    // l'écran ne suit pas le « cart:change » qui va partir
      T.cart.clear();
      submitting = false;
      try { localStorage.removeItem(DRAFT); } catch (err) { /* idem */ }
      draft = {};
    }
    knownPendingId = '';
    renderDone(o, true, kept);
  }

  function renderDone(o, push, kept) {
    setStep(2);
    mark('done', push);
    shown = 'done';
    var n = o.items.reduce(function (k, i) { return k + i.qty; }, 0);
    root.innerHTML = '<section class="co-done" tabindex="-1" aria-labelledby="coDoneTitle">' +
      '<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="30"/><path class="check" d="M20 33 l8 8 l16 -18"/></svg>' +
      '<p class="eyebrow">Commande ' + T.esc(o.id) + '</p>' +
      // À FAIRE VALIDER par un locuteur wolof avant publication : « Jërëjëf » (merci)
      '<p class="co-done__wolof" lang="wo">Jërëjëf</p>' +
      '<h2 class="co-done__title" id="coDoneTitle">Merci ' + T.esc(o.delivery.nom.split(' ')[0]) + ', votre commande est transmise.</h2>' +
      '<p class="co-done__text">Vous avez indiqué avoir envoyé votre message WhatsApp. La boutique vous rappelle au ' + T.esc(o.delivery.telephone) + ' pour confirmer la disponibilité et le paiement. Sans nouvelles de sa part, renvoyez le message depuis « Mes commandes ».</p>' +
      (kept ? '<p class="co-note" role="status" style="text-align:center">Votre panier contient des articles ajoutés depuis cette commande : il a été conservé pour une prochaine commande.</p>' : '') +
      '<dl class="co-done__dl">' +
        '<div><dt>Articles</dt><dd>' + n + '</dd></div>' +
        '<div><dt>' + (o.delivery.quartier ? 'Livraison' : 'Retrait') + '</dt><dd>' + T.esc(o.delivery.adresse) + '</dd></div>' +
        '<div><dt>Paiement</dt><dd>' + T.esc(o.payment.label) + '</dd></div>' +
        '<div><dt>Total</dt><dd class="price">' + T.fmt(o.total) + (o.deliveryFee === null ? ' + livraison' : '') + '</dd></div>' +
      '</dl>' +
      '<p class="co-done__more"><a class="link-u" href="boutique.html">Continuer mes achats</a>' + (T.module('compte') ? ' <span aria-hidden="true">·</span> <a class="link-u" href="compte.html#commandes">Mes commandes</a>' : '') + '</p>' +
    '</section>';
    var d = root.querySelector('.co-done'); d.focus({ preventScroll: true }); scrollTop();
  }

  /* ============================ DÉMARRAGE ============================ */
  /* Commande en attente encore valable ? Elle l'est tant que le panier n'a pas changé. */
  function livePending() {
    var p = getPending();
    if (!p) return null;
    if (T.cart.count() && p.cartSig !== cartSig()) { retirePending(p); return 'changed'; }
    return p;                               // panier vide (vidé ailleurs) : la commande reste à déclarer
  }
  function boot(state) {
    var p = livePending();
    if (p && p !== 'changed') { if (isRequest(p)) renderRequest(p.order, false); else renderPending(p, null, false); return; }
    var last = null;
    try { last = JSON.parse(sessionStorage.getItem(LAST) || 'null'); } catch (e) { last = null; }
    if (!T.cart.count()) {
      if (last && last.kind === 'demande' && last.id && Array.isArray(last.items) && last.items.length && last.delivery) {
        renderRequest(last, false, true); return;
      }
      /* Envoi déclaré dans un autre onglet pour la commande que celui-ci affichait :
         même référence, même récapitulatif, simplement l'écran de fin. */
      var other = !p && declaredOrder(knownPendingId);
      if (other) {
        knownPendingId = '';
        try { sessionStorage.setItem(LAST, JSON.stringify(other)); } catch (e) { /* navigation privée */ }
        renderDone(other, false);
        return;
      }
      if (last && last.sentAt) { renderDone(last, false); return; }
      /* Commande laissée par l'ancienne version (panier déjà vidé, envoi jamais
         déclaré) : on la repropose à l'envoi plutôt que de la dire transmise. */
      if (last && last.id && Array.isArray(last.items) && last.items.length && last.whatsapp) {
        var legacy = { order: last, sig: 'ancienne', cartSig: '[]', opened: true, at: Date.now() };
        setPending(legacy);
        try { sessionStorage.removeItem(LAST); } catch (e) { /* navigation privée */ }
        renderPending(legacy, null, false);
        return;
      }
      renderEmpty(); mark('empty'); return;
    }
    if (p === 'changed') { renderForm('Votre panier a changé depuis la préparation de votre commande : vérifiez-la de nouveau avant de la confirmer.'); return; }
    if (state === 'review' && draftOk(draft)) { renderReview(true); return; }
    renderForm();
  }

  /* Précédent / Suivant du navigateur entre les étapes de la page */
  addEventListener('popstate', function (e) {
    if (submitting) return;
    var st = e.state && e.state.co;
    if (st === 'form' && T.cart.count()) { renderForm(); return; }
    if (st === 'review' && T.cart.count() && draftOk(draft)) { renderReview(true); return; }
    boot(st);
  });
  /* Retour sur la page depuis le cache du navigateur (après WhatsApp, par exemple) */
  addEventListener('pageshow', function (e) { if (e.persisted && !submitting) boot(history.state && history.state.co); });
  /* Autre onglet : commande déclarée envoyée ou remplacée */
  addEventListener('storage', function (e) {
    if (submitting) return;
    var mine = shown === 'pending' || shown === 'review' || shown === 'request';
    if (e.key === PENDING && (mine || (shown !== 'form' && getPending()))) boot(history.state && history.state.co);
    else if (e.key === ORDERS && (shown === 'pending' || shown === 'request')) boot(history.state && history.state.co);
  });
  // Si le panier change ailleurs (autre onglet), l'écran suit
  document.addEventListener('cart:change', function () {
    if (submitting) return;
    if (shown === 'pending' || shown === 'request') { boot(); return; }
    if (!T.cart.count()) { if (shown !== 'done') boot(); return; }
    if (form && root.contains(form)) paintSummary();
  });
  boot(history.state && history.state.co);
})();
