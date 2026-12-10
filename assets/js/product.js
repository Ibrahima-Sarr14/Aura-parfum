/* =========================================================================
   product.js — Carte produit, fiche complète (page), liste de désirs.
   Une carte est un lien : elle mène à parfum.html?id=… Pas de modale.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;

  function alt(p, i) {
    if (p.provisoire) return 'Visuel provisoire de flacon d\'huile parfumée';
    return 'Flacon ' + p.name + ' de ' + p.maison + (i ? ', autre vue' : '') + (p.pack ? ', sur fond blanc' : '');
  }
  function priceLabel(p) {
    var v = T.priceFrom(p);
    if (v === null) return 'Prix bientôt';
    return (T.pricedSizes(p).length > 1 ? 'Dès ' : '') + T.fmt(v);
  }
  /* Prix affiché d'un format : promotion barrée si besoin, « Prix bientôt » si absent */
  function sizePriceHTML(p, s) {
    if (p.provisoire || T.priceOf(s) === null) return 'Prix bientôt';
    if (s.promo_xof != null && s.price_xof != null) return '<s class="muted">' + T.fmt(s.price_xof) + '</s> ' + T.fmt(s.promo_xof);
    return T.fmt(T.priceOf(s));
  }
  T.sizePriceHTML = sizePriceHTML;
  function badges(p) {
    var b = [];
    if (p.provisoire) b.push('<span class="badge badge--ex">Exemple</span>');
    if (p.promo) b.push('<span class="badge">Promotion</span>');
    if (p.nouveau) b.push('<span class="badge">Nouveau</span>');
    if (p.type === 'huile') b.push('<span class="badge badge--line">Huile</span>');
    return b.length ? '<span class="p-card__badges">' + b.join('') + '</span>' : '';
  }
  T.badges = badges;
  function wishIcon(on) { return '<i class="bi ' + (on ? 'bi-heart-fill' : 'bi-heart') + '" aria-hidden="true"></i>'; }

  var IMG_FALLBACK = "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 120 160%22%3E%3Crect width=%22120%22 height=%22160%22 fill=%22%23f0ebe3%22/%3E%3Cg fill=%22none%22 stroke=%22%23a89070%22 stroke-width=%222.5%22 stroke-linecap=%22round%22%3E%3Crect x=%2238%22 y=%2272%22 width=%2244%22 height=%2268%22 rx=%226%22/%3E%3Crect x=%2246%22 y=%2244%22 width=%2228%22 height=%2230%22 rx=%224%22/%3E%3Cline x1=%2260%22 y1=%2224%22 x2=%2260%22 y2=%2244%22/%3E%3Ccircle cx=%2260%22 cy=%2220%22 r=%225%22/%3E%3C/g%3E%3C/svg%3E";
  function imgAttr(src, a, w, h, loading) {
    return '<img src="' + T.esc(src) + '" alt="' + T.esc(a) + '" width="' + w + '" height="' + h + '" loading="' + loading + '" decoding="async" onerror="this.onerror=null;this.src=\'' + IMG_FALLBACK + '\'">';
  }

  /* ---------- Carte ----------
     opts.discovery : carte « Format découverte » (10, 20, 30 ml), mène à la
     fiche avec le 10 ml présélectionné. */
  T.card = function (p, opts) {
    opts = opts || {};
    var on = T.api.wishlist.has(p.id);
    var disc = opts.discovery ? p.sizes.filter(function (s) { return s.decouverte; }) : null;
    var href = 'parfum.html?id=' + encodeURIComponent(p.id) + (disc && disc.length ? '&ml=' + disc[0].ml : '');
    var price = priceLabel(p);
    if (disc) {
      var dp = disc.filter(function (s) { return T.buyable(p, s); }).map(T.priceOf);
      price = dp.length ? 'Dès ' + T.fmt(Math.min.apply(null, dp)) : 'Prix bientôt';
    }
    return '<article class="p-card' + (opts.row ? ' p-card--row' : '') + (p.provisoire ? ' is-example' : '') + '" data-conc="' + T.esc(p.concentration) + '" data-id="' + p.id + '" data-type="' + T.esc(p.type || 'parfum') + '">' +
      '<a class="p-card__link" href="' + href + '">' +
        '<figure class="p-card__media' + (p.pack ? ' is-pack' : '') + '">' +
          imgAttr(p.images[0], alt(p, 0), 600, 800, opts.eager ? 'eager' : 'lazy') +
          badges(p) +
          '<span class="p-card__cta" aria-hidden="true">' + (p.type === 'huile' ? 'Voir l\'huile' : 'Voir le parfum') + '</span>' +
        '</figure>' +
        '<div class="p-card__body">' +
          '<p class="p-card__maison">' + T.esc(p.maison) + '</p>' +
          '<h3 class="p-card__name">' + T.esc(p.name) + '</h3>' +
          (disc ? '<p class="p-card__notes">Format découverte · ' + disc.map(function (s) { return s.ml; }).join(', ') + ' ml</p>'
                : '<p class="p-card__notes">' + T.esc(p.family) + ' · ' + T.esc(p.notes.heart.slice(0, 2).join(', ')) + '</p>') +
          '<p class="p-card__price price">' + price + '</p>' +
        '</div>' +
      '</a>' +
      '<button class="p-card__wish" type="button" data-wish="' + p.id + '" aria-pressed="' + on + '" aria-label="' +
        (on ? 'Retirer ' : 'Ajouter ') + T.esc(p.name) + (on ? ' de' : ' à') + ' ma liste de désirs">' + wishIcon(on) + '</button>' +
    '</article>';
  };

  T.related = function (p, n) {
    var pool = T.products.filter(function (x) { return x.id !== p.id && (x.type === 'huile') === (p.type === 'huile'); });
    var same = pool.filter(function (x) { return x.maison === p.maison || x.famille === p.famille; });
    var rest = pool.filter(function (x) { return same.indexOf(x) === -1; });
    return same.concat(rest).slice(0, n || 4);
  };

  /* ---------- Livraison : lignes tirées de config.js (delivery), la même
     table que le checkout. Rien n'est écrit en dur : changer un tarif ou un
     délai dans config.js met à jour l'accueil et les fiches. */
  T.deliveryLines = function () {
    var NAMES = { 'Dakar': 'Dakar et banlieue', 'Sénégal': 'Partout au Sénégal' };
    return ((T.config && T.config.delivery) || []).map(function (z) {
      if (z.pickup) return z.fee === 0 ? 'Retrait gratuit en boutique, ' + T.esc(T.config.area || '') : '';
      if (!NAMES[z.group]) return '';
      var d = z.days && z.days.length === 2 ? z.days[0] + ' à ' + z.days[1] + ' jours ouvrés' : '';
      return NAMES[z.group] + ' : ' + d + (z.fee != null ? ' · ' + T.fmt(z.fee) : '');
    }).filter(Boolean);
  };

  /* ---------- Fiche complète ----------
     opts.ml : format présélectionné (lien depuis une carte découverte). */
  T.detail = function (p, ctx, opts) {
    opts = opts || {};
    var m = T.maison(p.maison) || {};
    var logo = m.logo2 || m.logo;
    var H = ctx === 'page' ? 'h1' : 'h2';
    var huile = p.type === 'huile';
    var multi = p.sizes.length > 1;
    var on = T.api.wishlist.has(p.id);
    var sel = T.defaultSize(p);
    if (opts.ml) p.sizes.forEach(function (s, i) { if (s.ml === Number(opts.ml)) sel = i; });
    var cur = p.sizes[sel];
    var canBuy = T.buyable(p, cur);
    var addLabel = p.provisoire ? 'Produit d\'exemple' : (canBuy ? 'Ajouter au panier' : 'Prix bientôt');
    var hasDisc = p.sizes.some(function (s) { return s.decouverte; });
    var trust = p.provisoire ? [] : T.deliveryLines();
    var thumbs = p.images.length > 1
      ? '<div class="pd__thumbs" role="group" aria-label="Photos du flacon">' + p.images.map(function (src, i) {
          return '<button class="pd__thumb" type="button" data-thumb="' + i + '" aria-pressed="' + (i === 0) + '" aria-label="Photo ' + (i + 1) + '">' +
            '<img src="' + T.esc(src) + '" alt="" width="72" height="88" loading="lazy"></button>';
        }).join('') + '</div>'
      : '';
    var sizes = multi
      ? (hasDisc ? '<p class="pd__disc"><span class="badge badge--line">Format découverte</span> 10, 20 et 30 ml : essayez avant de choisir un grand flacon.</p>' : '') +
        '<div class="pd__sizes" role="group" aria-label="Contenance">' + p.sizes.map(function (s, i) {
          return '<button class="pill' + (s.decouverte ? ' pill--disc' : '') + (T.buyable(p, s) ? '' : ' is-soon') + '" type="button" data-size="' + i + '" aria-pressed="' + (i === sel) + '">' +
            s.ml + ' ml' + (s.decouverte ? '<small>Découverte</small>' : '') + '</button>';
        }).join('') + '</div>'
      : '<p class="muted">' + p.sizes[0].ml + ' ml</p>';
    var featuredMeter = huile
      ? '<tr class="specs__hi"><th scope="row">Tenue sur la peau</th><td>' + (p.skin_hold ? T.meter(p.skin_hold) : '—') + '</td></tr>'
      : '<tr><th scope="row">Sillage</th><td>' + T.meter(p.sillage) + '</td></tr>' +
        '<tr><th scope="row">Tenue</th><td>' + T.meter(p.longevity) + '</td></tr>';

    return '<div class="pd" data-pd="' + p.id + '">' +
      '<div class="pd__gallery">' +
        '<figure class="pd__main' + (p.pack ? ' is-pack' : '') + '">' + imgAttr(p.images[0], alt(p, 0), 800, 1000, 'eager') + badges(p) + '</figure>' +
        thumbs +
      '</div>' +
      '<div class="pd__info">' +
        (huile
          ? '<a class="pd__maison" href="boutique.html?type=huile">' + T.esc(p.maison) + ' · Huiles parfumées</a>'
          : '<a class="pd__maison" href="boutique.html?maison=' + encodeURIComponent(p.maison) + '">' +
            (logo ? '<img src="' + T.esc(logo) + '" alt="" width="40" height="40" decoding="async" onerror="this.remove()">' : '') + T.esc(p.maison) + '</a>') +
        '<' + H + ' class="pd__name" id="pd-title-' + p.id + '">' + T.esc(p.name) + '</' + H + '>' +
        (p.provisoire ? '<p class="pd__example"><span class="badge badge--ex">Exemple</span> Fiche provisoire : cette huile sera remplacée par une référence réelle. Elle n\'est pas en vente.</p>' : '') +
        '<p class="pd__conc">' + T.esc(p.concentration) + ' · ' + T.genderLabel(p.gender) + ' · ' + T.esc(p.family) + '</p>' +
        '<p class="pd__desc">' + T.esc(p.description) + '</p>' +
        (huile ? '<p class="pd__hold">Tenue sur la peau : ' + (p.skin_hold ? T.meter(p.skin_hold) : '—') + '</p>' : '') +
        '<p class="pd__price" data-price>' + sizePriceHTML(p, cur) + '</p>' +
        sizes +
        '<div class="pd__buy">' +
          '<div class="qty" role="group" aria-label="Quantité">' +
            '<button type="button" data-qty="-1" aria-label="Diminuer la quantité" disabled><i class="bi bi-dash" aria-hidden="true"></i></button>' +
            '<output data-qty-val aria-live="polite">1</output>' +
            '<button type="button" data-qty="1" aria-label="Augmenter la quantité"><i class="bi bi-plus" aria-hidden="true"></i></button>' +
          '</div>' +
          '<button class="btn" type="button" data-add' + (canBuy ? '' : ' disabled') + '>' + addLabel + '</button>' +
        '</div>' +
        (p.provisoire ? '' : '<a class="btn btn--ghost btn--wa" data-wa-order href="#" rel="noopener"><i class="bi bi-whatsapp" aria-hidden="true"></i> Commander sur WhatsApp</a>') +
        (trust.length ? '<ul class="pd__trust" aria-label="Livraison et retrait">' + trust.map(function (l) {
          return '<li><i class="bi ' + (/^Retrait/.test(l) ? 'bi-bag' : 'bi-truck') + '" aria-hidden="true"></i>' + l + '</li>';
        }).join('') + '</ul>' : '') +
        '<button class="link-u" type="button" data-wish="' + p.id + '" aria-pressed="' + on + '">' + wishIcon(on) +
          '<span data-wish-label>' + (on ? 'Dans ma liste de désirs' : 'Ajouter à ma liste de désirs') + '</span></button>' +
        '<section class="pd__sec"><h3 class="pd__h">Pyramide olfactive</h3><dl class="pyr">' +
          '<div class="pyr__row"><dt>Tête</dt><dd>' + T.esc(p.notes.top.join(' · ')) + '</dd></div>' +
          '<div class="pyr__row"><dt>Cœur</dt><dd>' + T.esc(p.notes.heart.join(' · ')) + '</dd></div>' +
          '<div class="pyr__row"><dt>Fond</dt><dd>' + T.esc(p.notes.base.join(' · ')) + '</dd></div>' +
        '</dl></section>' +
        '<section class="pd__sec"><h3 class="pd__h">Caractéristiques</h3><table class="specs"><tbody>' +
          '<tr><th scope="row">Type</th><td>' + T.typeLabel(p) + '</td></tr>' +
          '<tr><th scope="row">Famille</th><td>' + T.esc(p.family) + '</td></tr>' +
          featuredMeter +
          '<tr><th scope="row">Genre</th><td>' + T.genderLabel(p.gender) + '</td></tr>' +
          (p.year ? '<tr><th scope="row">Année</th><td>' + p.year + '</td></tr>' : '') +
          (p.perfumer ? '<tr><th scope="row">Nez</th><td>' + T.esc(p.perfumer) + '</td></tr>' : '') +
        '</tbody></table></section>' +
      '</div>' +
      '<div class="pd__sticky"><span class="price" data-price>' + sizePriceHTML(p, cur) + '</span>' +
        '<button class="btn" type="button" data-add' + (canBuy ? '' : ' disabled') + '>' + addLabel + '</button></div>' +
    '</div>';
  };

  T.bindDetail = function (root, p) {
    var pre = root.querySelector('[data-size][aria-pressed="true"]');
    var size = pre ? +pre.dataset.size : T.defaultSize(p), qty = 1;
    var MAXQ = (T.cart && T.cart.MAX) || 10;
    function paintQty() {
      root.querySelectorAll('[data-qty-val]').forEach(function (o) { o.textContent = qty; });
      root.querySelectorAll('[data-qty="-1"]').forEach(function (b) { b.disabled = qty <= 1; });
      root.querySelectorAll('[data-qty="1"]').forEach(function (b) { b.disabled = qty >= MAXQ; });
    }
    root.querySelectorAll('[data-qty]').forEach(function (b) {
      b.addEventListener('click', function () { qty = Math.min(MAXQ, Math.max(1, qty + (+b.dataset.qty))); paintQty(); });
    });
    var mainImg = root.querySelector('.pd__main img');
    root.querySelectorAll('[data-size]').forEach(function (b) {
      b.addEventListener('click', function () {
        size = +b.dataset.size;
        root.querySelectorAll('[data-size]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        paintSize();
      });
    });
    /* Prix, boutons d'ajout et lien WhatsApp suivent le format choisi */
    function paintSize() {
      var s = p.sizes[size], ok = T.buyable(p, s);
      root.querySelectorAll('[data-price]').forEach(function (el) { el.innerHTML = T.sizePriceHTML(p, s); });
      root.querySelectorAll('[data-add]').forEach(function (b) {
        if (b.dataset.busy) return;
        b.disabled = !ok;
        b.textContent = p.provisoire ? 'Produit d\'exemple' : (ok ? 'Ajouter au panier' : 'Prix bientôt');
      });
      root.querySelectorAll('[data-wa-order]').forEach(function (a) {
        a.href = T.waLink('Bonjour Aura Parfum, je souhaite commander : ' + p.name + (p.type === 'huile' ? '' : ' (' + p.maison + ')') + ', ' + s.ml + ' ml.');
      });
    }
    paintSize();
    root.querySelectorAll('[data-thumb]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = +b.dataset.thumb;
        mainImg.src = p.images[i]; mainImg.alt = alt(p, i);
        root.querySelectorAll('[data-thumb]').forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      });
    });
    root.querySelectorAll('[data-add]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!T.buyable(p, p.sizes[size])) return;
        T.cart.add(p.id, p.sizes[size].ml, qty);
        qty = 1; paintQty();
        // Confirmation brève sur le bouton lui-même, puis retour au libellé
        if (b.dataset.busy) return;
        var label = b.textContent;
        b.dataset.busy = '1';
        b.textContent = '✓ Ajouté';
        setTimeout(function () { b.textContent = label; delete b.dataset.busy; }, 1400);
      });
    });

    /* Barre d'achat fixe (mobile) : seulement quand le bouton principal n'est
       plus à l'écran — sinon elle recouvrait le choix de la quantité. */
    var sticky = root.querySelector('.pd__sticky'), buy = root.querySelector('.pd__buy');
    if (sticky && buy && window.IntersectionObserver) {
      new IntersectionObserver(function (e) { sticky.classList.toggle('is-on', !e[0].isIntersecting); }).observe(buy);
    } else if (sticky) sticky.classList.add('is-on');

    /* Survol de la photo : loupe qui suit le curseur. Pointeur fin seulement —
       au doigt, le geste servirait à faire défiler la page. */
    var main = root.querySelector('.pd__main');
    if (main && mainImg && matchMedia('(pointer: fine)').matches && !T.reduced) {
      main.addEventListener('pointermove', function (e) {
        var r = main.getBoundingClientRect();
        mainImg.style.transformOrigin =
          ((e.clientX - r.left) / r.width * 100).toFixed(1) + '% ' +
          ((e.clientY - r.top) / r.height * 100).toFixed(1) + '%';
        mainImg.style.transform = 'scale(1.4)';
      });
      main.addEventListener('pointerleave', function () {
        mainImg.style.transform = '';
        mainImg.style.transformOrigin = '';
      });
    }
  };

  /* ---------- Liste de désirs (délégation) ---------- */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-wish]');
    if (!b) return;
    e.preventDefault();
    var p = T.byId(b.dataset.wish);
    T.api.wishlist.toggle(b.dataset.wish).then(function (on) {
      T.toast(on ? p.name + ' est dans votre liste de désirs.' : p.name + ' est retiré de votre liste de désirs.');
    });
  });
  document.addEventListener('wishlist:change', function (e) {
    var p = T.byId(e.detail.id), on = e.detail.on;
    document.querySelectorAll('[data-wish="' + e.detail.id + '"]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(on));
      var i = b.querySelector('.bi'); if (i) i.className = 'bi ' + (on ? 'bi-heart-fill' : 'bi-heart');
      var l = b.querySelector('[data-wish-label]');
      if (l) l.textContent = on ? 'Dans ma liste de désirs' : 'Ajouter à ma liste de désirs';
      else b.setAttribute('aria-label', (on ? 'Retirer ' : 'Ajouter ') + p.name + (on ? ' de' : ' à') + ' ma liste de désirs');
    });
  });

  /* ---------- Compatibilite des anciens liens ----------
     Les fiches s'ouvraient autrefois en modale via ?parfum=ID sur la boutique.
     Ces liens continuent de fonctionner : ils menent a la page dediee. */
  var legacy = new URLSearchParams(location.search).get('parfum');
  if (legacy && T.byId(legacy) && document.body.dataset.page !== 'parfum') {
    location.replace('parfum.html?id=' + encodeURIComponent(legacy));
  }
})();
