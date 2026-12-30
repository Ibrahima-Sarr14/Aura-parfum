/* =========================================================================
   product.js — Carte produit, fiche complète (page), liste de désirs.
   Une carte est un lien : elle mène à parfum.html?id=… Pas de modale.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;

  function alt(p, i) {
    if (p.provisoire) return 'Visuel provisoire de flacon d\'huile parfumée';
    return T.mot('alt') + ' ' + p.name + ' de ' + p.maison + (i ? ', autre vue' : '') + (p.pack ? ', sur fond blanc' : '');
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
          '<span class="p-card__cta" aria-hidden="true">' + (p.type === 'huile' ? 'Voir l\'huile' : T.mot('voir')) + '</span>' +
        '</figure>' +
        '<div class="p-card__body">' +
          '<p class="p-card__maison">' + T.esc(p.maison) + '</p>' +
          '<h3 class="p-card__name">' + T.esc(p.name) + '</h3>' +
          (disc ? '<p class="p-card__notes">Format découverte · ' + disc.map(function (s) { return s.ml; }).join(', ') + ' ml</p>'
                : '<p class="p-card__notes">' + (T.hasNotes(p) ? T.esc(p.family) + ' · ' + T.esc(p.notes.heart.slice(0, 2).join(', ')) : T.esc(p.family || '')) + '</p>') +
          '<p class="p-card__price price">' + price + '</p>' +
        '</div>' +
      '</a>' +
      '<button class="p-card__wish" type="button" data-wish="' + p.id + '" aria-pressed="' + on + '" aria-label="' +
        (on ? 'Retirer ' : 'Ajouter ') + T.esc(p.name) + (on ? ' de' : ' à') + ' ma liste de désirs">' + wishIcon(on) + '</button>' +
    (!opts.row && !disc && !p.provisoire && p.sizes.length === 1 && T.buyable(p, p.sizes[0])
        ? '<div class="p-card__quick"><button type="button" data-quick="' + p.id + '" data-ml="' + p.sizes[0].ml + '">Ajouter au panier</button></div>' : '') +
    '</article>';
  };

  /* Ajout rapide depuis une carte (produits à un seul format) */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-quick]');
    if (b && T.cart) T.cart.add(b.dataset.quick, Number(b.dataset.ml), 1);
  });

  /* Produits proches : uniquement le catalogue réel, classés par ce qu'ils
     partagent vraiment (famille, notes, genre, maison). À égalité, l'ordre
     du catalogue. */
  T.related = function (p, n) {
    var mine = {};
    ['top', 'heart', 'base'].forEach(function (k) { (p.notes[k] || []).forEach(function (x) { mine[x.toLowerCase()] = 1; }); });
    return T.products
      .filter(function (x) { return x.id !== p.id && (x.type === 'huile') === (p.type === 'huile'); })
      .map(function (x, i) {
        var sc = 0;
        if (x.famille === p.famille) sc += 3;
        if (x.family === p.family) sc += 3;
        ['top', 'heart', 'base'].forEach(function (k) { (x.notes[k] || []).forEach(function (y) { if (mine[y.toLowerCase()]) sc += 1; }); });
        if (x.gender === p.gender) sc += 1.5; else if (x.gender === 'mixte' || p.gender === 'mixte') sc += 0.5;
        if (x.maison === p.maison) sc += 1;
        return { x: x, sc: sc, i: i };
      })
      .sort(function (a, b) { return b.sc - a.sc || a.i - b.i; })
      .slice(0, n || 4)
      .map(function (o) { return o.x; });
  };

  /* Parfum précédent / suivant dans l'ordre du catalogue (même type) */
  T.siblings = function (p) {
    var list = T.products.filter(function (x) { return (x.type === 'huile') === (p.type === 'huile'); });
    var i = list.indexOf(p), n = list.length;
    return n < 2 ? null : { prev: list[(i - 1 + n) % n], next: list[(i + 1) % n] };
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
      ? '<div class="pd__thumbs" role="group" aria-label="' + T.esc(T.mot('photos')) + '">' + p.images.map(function (src, i) {
          return '<button class="pd__thumb" type="button" data-thumb="' + i + '" aria-pressed="' + (i === 0) + '" aria-label="Photo ' + (i + 1) + '">' +
            '<img src="' + T.esc(src) + '" alt="" width="72" height="88" loading="lazy"></button>';
        }).join('') + '</div>'
      : '';
    var sizes = multi
      ? (hasDisc ? '<p class="pd__disc"><span class="badge badge--line">Format découverte</span> 10, 20 et 30 ml : essayez avant de choisir un grand flacon.</p>' : '') +
        '<div class="pd__sizes" role="group" aria-label="' + T.esc(T.mot('contenance')) + '">' + p.sizes.map(function (s, i) {
          return '<button class="pill' + (s.decouverte ? ' pill--disc' : '') + (T.buyable(p, s) ? '' : ' is-soon') + '" type="button" data-size="' + i + '" aria-pressed="' + (i === sel) + '">' +
            T.esc(T.taille(s)) + (s.decouverte ? '<small>Découverte</small>' : '') + '</button>';
        }).join('') + '</div>'
      : '<p class="muted">' + T.esc(T.taille(p.sizes[0])) + '</p>';
    var row = function (k, v) { return v ? '<tr><th scope="row">' + k + '</th><td>' + v + '</td></tr>' : ''; };
    var famLine = p.famille && p.famille !== p.family ? T.esc(p.famille) + ' · ' + T.esc(p.family) : T.esc(p.family || p.famille || '');
    // Caractère : seulement les mesures enregistrées
    var meters = huile
      ? (p.skin_hold ? '<span class="pd-trait__m"><span>Tenue sur la peau</span>' + T.meter(p.skin_hold) + '</span>' : '')
      : (p.sillage ? '<span class="pd-trait__m"><span>Sillage</span>' + T.meter(p.sillage) + '</span>' : '') +
        (p.longevity ? '<span class="pd-trait__m"><span>Tenue</span>' + T.meter(p.longevity) + '</span>' : '');
    var style = [T.esc(p.concentration), T.genderLabel(p.gender)].filter(Boolean).join(' · ') +
      (p.perfumer || p.year ? '<small>' + [p.perfumer ? 'Signé ' + T.esc(p.perfumer) : '', p.year || ''].filter(Boolean).join(', ') + '</small>' : '');
    var trait = function (k, v) { return v ? '<div class="pd-trait"><dt>' + k + '</dt><dd>' + v + '</dd></div>' : ''; };
    var esprit = huile ? 'L\'esprit de l\'huile' : T.mot('esprit');

    return '<div class="pd" data-pd="' + p.id + '">' +
      '<div class="pd__gallery">' +
        '<figure class="pd__main' + (p.pack ? ' is-pack' : '') + '">' + imgAttr(p.images[0], alt(p, 0), 800, 1000, 'eager').replace('<img ', '<img fetchpriority="high" ') + badges(p) + '</figure>' +
        thumbs +
      '</div>' +
      '<div class="pd__info">' +
        (huile
          ? '<a class="pd__maison" href="boutique.html?type=huile">' + T.esc(p.maison) + ' · Huiles parfumées</a>'
          : '<a class="pd__maison" href="boutique.html?maison=' + encodeURIComponent(p.maison) + '">' +
            (logo ? '<img src="' + T.esc(logo) + '" alt="" width="40" height="40" decoding="async" onerror="this.remove()">' : '') + T.esc(p.maison) + '</a>') +
        '<' + H + ' class="pd__name" id="pd-title-' + p.id + '">' + T.esc(p.name) + '</' + H + '>' +
        ((p.concentration || p.gender) ? '<p class="pd__conc">' + T.esc(p.concentration) + ' · ' + T.genderLabel(p.gender) + '</p>' : (p.famille ? '<p class="pd__conc">' + T.esc(p.famille) + '</p>' : '')) +
        '<p class="pd__price" data-price>' + sizePriceHTML(p, cur) + '</p>' +
        (T.config.demoPrices && !p.provisoire ? '<p class="pd__demo">Prix de démonstration, à confirmer par la boutique.</p>' : '') +
        (p.provisoire ? '<p class="pd__example"><span class="badge badge--ex">Exemple</span> Fiche provisoire : cette huile sera remplacée par une référence réelle. Elle n\'est pas en vente.</p>' : '') +
        sizes +
        '<div class="pd__buy">' +
          '<div class="qty" role="group" aria-label="Quantité">' +
            '<button type="button" data-qty="-1" aria-label="Diminuer la quantité" disabled><i class="bi bi-dash" aria-hidden="true"></i></button>' +
            '<output data-qty-val aria-live="polite">1</output>' +
            '<button type="button" data-qty="1" aria-label="Augmenter la quantité"><i class="bi bi-plus" aria-hidden="true"></i></button>' +
          '</div>' +
          '<button class="btn" type="button" data-add' + (canBuy ? '' : ' disabled') + '>' + addLabel + '</button>' +
        '</div>' +
        '<div class="pd__actions">' +
          (p.provisoire ? '' : '<a class="btn btn--ghost btn--wa" data-wa-order href="#" rel="noopener"><i class="bi bi-whatsapp" aria-hidden="true"></i> Commander sur WhatsApp</a>') +
          '<button class="pd__wish" type="button" data-wish="' + p.id + '" aria-pressed="' + on + '">' + wishIcon(on) +
            '<span data-wish-label>' + (on ? 'Dans ma liste de désirs' : 'Ajouter à ma liste de désirs') + '</span></button>' +
        '</div>' +
        (trust.length ? '<ul class="pd__trust" aria-label="Livraison et retrait">' + trust.map(function (l) {
          return '<li><i class="bi ' + (/^Retrait/.test(l) ? 'bi-bag' : 'bi-truck') + '" aria-hidden="true"></i>' + l + '</li>';
        }).join('') + '</ul>' : '') +
      '</div>' +
      '<div class="pd__sticky"><span class="price" data-price>' + sizePriceHTML(p, cur) + '</span>' +
        '<button class="btn" type="button" data-add' + (canBuy ? '' : ' disabled') + '>' + addLabel + '</button></div>' +
    '</div>' +

    /* Lecture : l'esprit (texte de la fiche + repères tirés des données),
       la pyramide, puis les caractéristiques. Tout champ vide est omis. */
    '<div class="pd-more">' +
      '<section class="pd-esprit" aria-labelledby="t-esprit">' +
        '<div class="pd-esprit__head"><h2 class="pd-more__h" id="t-esprit">' + esprit + '</h2>' +
          '<blockquote class="pd-esprit__quote"><p>' + T.esc(p.description) + '</p></blockquote></div>' +
        '<div class="pd-esprit__body">' +
          (p.histoire ? '<p class="pd-esprit__text">' + T.esc(p.histoire) + '</p>' : '') +
          (p.caractere ? '<p class="pd-esprit__text">' + T.esc(p.caractere) + '</p>' : '') +
          '<dl class="pd-traits">' +
            trait(T.mot('univers'), famLine) +
            trait('Caractère', meters) +
            trait('Style', style) +
          '</dl>' +
        '</div>' +
      '</section>' +
      (T.hasNotes(p) ? '<section class="pd-pyr" aria-labelledby="t-pyr"><h2 class="pd-more__h" id="t-pyr">Pyramide olfactive</h2><dl class="pyr">' +
        (p.notes.top.length ? '<div class="pyr__row"><dt>Notes de tête</dt><dd>' + T.esc(p.notes.top.join(' · ')) + '</dd></div>' : '') +
        (p.notes.heart.length ? '<div class="pyr__row"><dt>Notes de cœur</dt><dd>' + T.esc(p.notes.heart.join(' · ')) + '</dd></div>' : '') +
        (p.notes.base.length ? '<div class="pyr__row"><dt>Notes de fond</dt><dd>' + T.esc(p.notes.base.join(' · ')) + '</dd></div>' : '') +
      '</dl></section>' : '') +
      '<section class="pd-specs" aria-labelledby="t-specs"><h2 class="pd-more__h" id="t-specs">Caractéristiques</h2><table class="specs"><tbody>' +
        row(T.mot('marque'), T.esc(p.maison)) +
        row('Type', T.typeLabel(p)) +
        row('Concentration', T.esc(p.concentration)) +
        row(T.mot('famille'), famLine) +
        row('Genre', T.genderLabel(p.gender)) +
        row('Formats', T.esc(p.sizes.map(T.taille).join(' · '))) +
        row('Année', p.year ? String(p.year) : '') +
        row('Nez', p.perfumer ? T.esc(p.perfumer) : '') +
        (p.details || []).map(function (d) { return row(T.esc(d[0]), T.esc(d[1])); }).join('') +
      '</tbody></table></section>' +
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
        a.href = T.waLink('Bonjour ' + T.config.brand + ', je souhaite commander : ' + p.name + (p.type === 'huile' ? '' : ' (' + p.maison + ')') + ', ' + T.taille(s) + '.');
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

  /* ---------- Ouverture et fermeture d'une fiche ----------
     Le site navigue déjà entre ses pages avec une transition native du
     navigateur (@view-transition dans app.css). On donne le même nom à la
     photo de la carte cliquée et à la grande photo de la fiche : le
     navigateur fait glisser l'une vers l'autre. Au retour, c'est l'inverse.
     Navigateurs sans cette fonction : fondu habituel. Mouvement réduit :
     aucun mouvement (voir app.css). */
  var VT = 'pd-photo';
  function pdId(url) {
    try { var u = new URL(url, location.href); return /\/parfum\.html$/.test(u.pathname) ? u.searchParams.get('id') : null; }
    catch (e) { return null; }
  }
  function cardMedia(id, url) {
    var cards = Array.prototype.slice.call(document.querySelectorAll('.p-card[data-id]')).filter(function (c) { return c.dataset.id === id; });
    if (!cards.length) return null;
    var exact = cards.filter(function (c) { var a = c.querySelector('.p-card__link'); return a && a.href === url; })[0];
    var vh = innerHeight;
    var seen = cards.filter(function (c) { var r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < vh; })[0];
    var c = exact || seen || cards[0];
    return c.querySelector('.p-card__media');
  }
  function name(el, vt) {
    if (!el || !vt) return;
    el.style.viewTransitionName = VT;
    el.classList.add('is-vt');
    vt.finished.finally(function () { el.style.viewTransitionName = ''; el.classList.remove('is-vt'); });
  }
  var isPd = function () { return document.body.dataset.page === 'parfum'; };
  window.addEventListener('pageswap', function (e) {
    if (!e.viewTransition || T.reduced) return;
    var to = e.activation && e.activation.entry && e.activation.entry.url;
    var id = to && pdId(to);
    // Vers une fiche : la carte cliquée. Depuis une fiche vers la liste : la grande photo.
    var el = id ? cardMedia(id, to) : (isPd() ? document.querySelector('.pd__main') : null);
    name(el, e.viewTransition);
  });
  window.addEventListener('pagereveal', function (e) {
    if (!e.viewTransition || T.reduced) return;
    var from = window.navigation && navigation.activation && navigation.activation.from;
    if (isPd()) { name(document.querySelector('.pd__main'), e.viewTransition); return; }
    var id = from && pdId(from.url);
    if (id) name(cardMedia(id, from.url), e.viewTransition);
  });

  /* ---------- Compatibilite des anciens liens ----------
     Les fiches s'ouvraient autrefois en modale via ?parfum=ID sur la boutique.
     Ces liens continuent de fonctionner : ils menent a la page dediee. */
  var legacy = new URLSearchParams(location.search).get('parfum');
  if (legacy && T.byId(legacy) && document.body.dataset.page !== 'parfum') {
    location.replace('parfum.html?id=' + encodeURIComponent(legacy));
  }
})();
