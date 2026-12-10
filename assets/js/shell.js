/* =========================================================================
   shell.js — Chrome commun : en-tête, menu, pied de page, chargement,
   navigateur-labyrinthe. Injecté sur les 10 pages.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  var cfg = T.config;

  /* Logos de la boutique (boutique/theme.json → config.js : logoMark, logoFull).
     T.mark() : médaillon rond (en-tête, chargement) ; T.logoFull() : logo entier. */
  T.mark = function (cls) {
    return '<img class="logo-mark' + (cls ? ' ' + cls : '') + '" src="' + T.esc(cfg.logoMark || 'assets/img/logo-aura-rond.webp') + '" alt="" width="512" height="512" decoding="async">';
  };
  /* Logo horizontal de l'en-tête (theme.json → logoHorizontal, facultatif).
     Sans lui : médaillon + nom en texte, comme avant. Le médaillon reste dans
     l'en-tête pour les très petits écrans (CSS : .brand--logo). */
  T.logoHorizontal = function () {
    return '<img class="logo-horiz" src="' + T.esc(cfg.logoHorizontal) + '" alt="" width="414" height="100" decoding="async" fetchpriority="high">';
  };
  T.logoFull = function () {
    return '<img class="logo-full" src="' + T.esc(cfg.logoFull || 'assets/img/logo-aura.webp') + '" alt="" width="700" height="560" loading="lazy" decoding="async">';
  };

  var NAV = [
    ['index.html', 'Accueil'], ['boutique.html', 'Boutique'], ['boutique.html?type=huile', 'Huiles', 'huiles'], ['maisons.html', 'Maisons', 'marques'],
    ['rituel.html', 'Le Rituel', 'rituel'], ['journal.html', 'Journal', 'journal'], ['maison.html', T.mot('navMaison')], ['contact.html', 'Contact']
  ].filter(function (n) { return !n[2] || T.module(n[2]); });
  var COMPTE = T.module('compte');
  /* Lien affiché seulement si son module est actif */
  function siMod(k, html) { return T.module(k) ? html : ''; }
  if (!T.module('favoris')) document.documentElement.classList.add('sans-favoris');
  var page = location.pathname.split('/').pop() || 'index.html';
  if (page.indexOf('.html') === -1) page = 'index.html';
  if (page === 'parfum.html') page = 'boutique.html';
  var huilesView = page === 'boutique.html' && /(^|[?&])type=huile(&|$)/.test(location.search);
  function cur(href) {
    var here = href === 'boutique.html?type=huile' ? huilesView : (href === page && !(href === 'boutique.html' && huilesView));
    return here ? ' aria-current="page"' : '';
  }

  /* ---------- En-tête ---------- */
  var header = document.createElement('header');
  header.className = 'site-header';
  header.innerHTML =
    '<p class="topbar">' + (cfg.bandeau ? '<strong class="tb-demo">' + T.esc(cfg.bandeau) + '</strong>' : '<span class="tb-long">Livraison partout au Sénégal</span><span class="tb-short">Livraison au Sénégal</span>') + '<span class="sep" aria-hidden="true">·</span><a href="' + T.waLink('Bonjour ' + cfg.brand + ', je souhaite passer commande.') + '" rel="noopener"><span class="tb-long">Commandez directement sur WhatsApp</span><span class="tb-short">Commander sur WhatsApp</span></a></p>' +
    '<div class="wrap">' +
      '<a class="brand' + (cfg.logoHorizontal ? ' brand--logo' : '') + '" href="index.html" aria-label="' + T.esc(cfg.brand) + ', retour à l\'accueil">' + T.mark() +
        (cfg.logoHorizontal ? T.logoHorizontal() : '<span class="brand__name">' + T.esc(cfg.brand) + '</span>') + '</a>' +
      '<nav class="nav" aria-label="Navigation principale">' +
        NAV.map(function (n) { return '<a href="' + n[0] + '"' + cur(n[0]) + '>' + n[1] + '</a>'; }).join('') +
      '</nav>' +
      '<div class="header-actions">' +
        '<a class="icon-btn icon-btn--search" href="boutique.html#recherche" aria-label="' + T.esc(T.mot('rechercheIcone')) + '"><i class="bi bi-search" aria-hidden="true"></i></a>' +
        (COMPTE ? '<a class="icon-btn" href="compte.html" aria-label="Mon compte"' + cur('compte.html') + '><i class="bi bi-person" aria-hidden="true"></i></a>' : '') +
        '<button class="icon-btn" type="button" id="cartBtn" aria-label="Ouvrir le panier, vide" aria-haspopup="dialog">' +
          '<i class="bi bi-bag" aria-hidden="true"></i><span class="cart-count" id="cartCount" hidden><span>0</span></span></button>' +
        '<button class="icon-btn burger" type="button" id="menuBtn" aria-label="Ouvrir le menu" aria-expanded="false" aria-controls="menu"><i class="bi bi-list" aria-hidden="true"></i></button>' +
      '</div>' +
    '</div>';
  document.body.prepend(header);

  /* ---------- Menu plein écran (mobile / tablette) ---------- */
  var menu = document.createElement('div');
  menu.className = 'menu'; menu.id = 'menu';
  menu.setAttribute('role', 'dialog'); menu.setAttribute('aria-modal', 'true'); menu.setAttribute('aria-label', 'Menu');
  menu.innerHTML =
    '<button class="icon-btn menu__close" type="button" aria-label="Fermer le menu"><i class="bi bi-x-lg" aria-hidden="true"></i></button>' +
    '<form class="search menu__search" role="search" action="boutique.html" method="get">' +
      '<label class="visually-hidden" for="menuSearch">' + T.esc(T.mot('rechercheLabel')) + '</label>' +
      '<i class="bi bi-search" aria-hidden="true"></i>' +
      '<input type="search" id="menuSearch" name="q" placeholder="' + T.esc(T.mot('recherche')) + '" autocomplete="off" enterkeyhint="search" maxlength="60">' +
    '</form>' +
    '<ul class="menu__links">' + NAV.map(function (n) {
      return '<li><a href="' + n[0] + '"' + cur(n[0]) + '><span>' + n[1] + '</span></a></li>';
    }).join('') + '</ul>' +
    '<div class="menu__meta"><span>' + T.esc(cfg.address) + '</span><span>' + T.esc(cfg.hours) + '</span>' +
    (COMPTE ? '<a href="compte.html">Mon compte</a>' : '') + '</div>';
  document.body.appendChild(menu);

  var menuBtn = header.querySelector('#menuBtn');
  function setMenu(open) {
    menu.classList.toggle('is-open', open);
    menuBtn.setAttribute('aria-expanded', String(open));
    T.lockScroll(open);
    if (open) setTimeout(function () { menu.querySelector('.menu__close').focus(); }, 60);
    else menuBtn.focus();
  }
  menuBtn.addEventListener('click', function () { setMenu(true); });
  menu.querySelector('.menu__close').addEventListener('click', function () { setMenu(false); });
  menu.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); T.trapFocus(menu, e); });

  /* ---------- État de l'en-tête (au-dessus du hero photo / défilé) ---------- */
  /* Une seule passe par image : toutes les lectures de mise en page d'abord,
     puis les écritures, et seulement si l'état change. Auparavant chaque
     événement de défilement alternait lecture/écriture (en-tête, labyrinthe),
     forçant des recalculs de mise en page en série — à-coups sur PC. */
  var hero = document.querySelector('[data-hero]');
  var state = { over: null, scrolled: null };
  var ticking = false;
  function update() {
    ticking = false;
    var y = scrollY, overHero = false;
    if (hero) {
      var box = (hero.parentElement && hero.parentElement.classList.contains('pin-spacer')) ? hero.parentElement : hero;
      overHero = box.getBoundingClientRect().bottom > 64;
    }
    var scrolled = !overHero && y > 8;
    if (overHero !== state.over) { header.classList.toggle('is-over-hero', overHero); if (lab) lab.classList.toggle('is-on', !overHero); state.over = overHero; }
    if (scrolled !== state.scrolled) { header.classList.toggle('is-scrolled', scrolled); state.scrolled = scrolled; }
    if (labMove) labMove(y);
  }
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(update); } }
  var labMove = null;
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll, { passive: true });

  /* ---------- Pied de page ---------- */
  var footer = document.createElement('footer');
  footer.className = 'site-footer';
  footer.innerHTML =
    '<div class="wrap">' +
      '<div class="foot-grid">' +
        '<div class="foot-lede">' +
          '<a class="foot-logo" href="index.html" aria-label="' + T.esc(cfg.brand) + ', retour à l\'accueil">' + T.logoFull() + '</a>' +
          '<p>' + T.esc(cfg.tagline) + '. ' + T.esc(T.mot('activite')) + ' à ' + T.esc(cfg.address) + '.</p>' +
          '<div class="foot-social">' +
            '<a class="icon-btn" href="' + T.waLink() + '" rel="noopener" aria-label="WhatsApp"><i class="bi bi-whatsapp" aria-hidden="true"></i></a>' +
          '</div></div>' +
        '<div class="foot-col"><h2>Naviguer</h2><a href="index.html">Accueil</a><a href="boutique.html">Boutique</a>' + siMod('marques', '<a href="maisons.html">Maisons</a>') + siMod('rituel', '<a href="rituel.html">Le Rituel</a>') + siMod('journal', '<a href="journal.html">Journal</a>') + '</div>' +
        '<div class="foot-col"><h2>' + (COMPTE ? 'Compte' : 'Commande') + '</h2>' + siMod('compte', '<a href="compte.html">Mon compte</a><a href="compte.html#commandes">Mes commandes</a>') + siMod('favoris', '<a href="compte.html#envies">Liste de désirs</a>') + '<a href="panier.html">Panier</a></div>' +
        '<div class="foot-col"><h2>Aide</h2><a href="contact.html">Rendez-vous privé</a><a href="maison.html#engagements">Livraison CEDEAO</a><a href="maison.html#engagements">' + (T.claim('authenticite') ? 'Authenticité' : 'Nos engagements') + '</a><a href="contact.html">Nous écrire</a></div>' +
        '<div class="foot-col"><h2>Contact</h2><a href="' + T.waLink() + '" rel="noopener">' + T.esc(cfg.phoneDisplay) + '</a><a href="mailto:' + T.esc(cfg.email) + '">' + T.esc(cfg.email) + '</a><a href="contact.html">' + T.esc(cfg.address) + '</a></div>' +
      '</div>' +
      '<div class="foot-bottom"><span>© ' + new Date().getFullYear() + ' ' + T.esc(cfg.brandCaps) + ' — ' + T.esc(cfg.city) + ', ' + T.esc(cfg.area) + '</span><span>' + (cfg.demoPrices ? 'Prix de démonstration, en FCFA (XOF)' : 'Prix en FCFA (XOF)') + ' · Français</span></div>' +
    '</div>' + T.mark('foot-mark');
  document.body.appendChild(footer);

  /* ---------- Mentions de confiance (config.js → claims) ----------
     Les pages portent deux versions : [data-claim] (affirmation, masquée
     par défaut) et [data-claim-sans] (formulation neutre). On n'affiche
     l'affirmation que si le marchand l'a activée. */
  document.querySelectorAll('[data-claim]').forEach(function (el) {
    el.hidden = !T.claim(el.getAttribute('data-claim'));
  });
  document.querySelectorAll('[data-claim-sans]').forEach(function (el) {
    el.hidden = T.claim(el.getAttribute('data-claim-sans'));
  });

  /* ---------- Écran de chargement (accueil) ---------- */
  /* Affiché à chaque arrivée sur l'accueil (le tracé du monogramme dure
     1,6 s). Mouvement réduit : logo fixe, même durée. */
  var loader = document.getElementById('loader');
  /* Intro animée en cours (accueil, 1re visite) : elle tient lieu d'écran
     d'ouverture ; le chargement classique est retiré tout de suite. */
  if (loader && document.documentElement.classList.contains('intro-on')) {
    loader.remove(); loader = null; T.loaderDone = true;
  }
  if (loader) {
    if (!loader.querySelector('svg, img')) loader.innerHTML = T.mark();
    /* Écran de chargement à chaque visite de l'accueil. Le logo est dans le
       HTML : il se dessine dès le premier affichage. Les durées se comptent
       depuis l'arrivée sur la page (performance.now()) : au moins 1,6 s (le
       logo a fini de se dessiner), on attend la 1re photo et les polices, et
       jamais plus de 3 s. Mouvement réduit : logo fixe, même durée mini. */
    var finished = false;
    var done = function () {
      if (finished) return; finished = true;
      loader.classList.add('is-done'); setTimeout(function () { loader.remove(); }, 600);
      T.loaderDone = true;
      // le rideau commence à se lever : l'entrée du hero part avec lui
      setTimeout(function () { document.dispatchEvent(new CustomEvent('loader:done')); }, 150);
    };
    var img = document.querySelector('.hs__slide img');
    Promise.all([
      document.fonts && document.fonts.ready ? document.fonts.ready : null,
      img && img.decode ? img.decode().catch(function () {}) : null
    ]).then(function () { setTimeout(done, Math.max(0, 1600 - performance.now())); });
    setTimeout(done, Math.max(0, 3000 - performance.now()));
  }

  /* ---------- Navigateur-labyrinthe : plan de sol, un carré par chambre ---------- */
  var lab = null;
  var chambers = Array.prototype.slice.call(document.querySelectorAll('[data-chamber]'));
  if (chambers.length > 2 && !T.reduced) {
    var NS = 'http://www.w3.org/2000/svg';
    lab = document.createElement('div');
    lab.className = 'labyrinth'; lab.setAttribute('aria-hidden', 'true');
    var svg = document.createElementNS(NS, 'svg');
    var path = document.createElementNS(NS, 'path');
    var mark = document.createElementNS(NS, 'rect');
    mark.setAttribute('width', '7'); mark.setAttribute('height', '7');
    svg.appendChild(path); svg.appendChild(mark); lab.appendChild(svg);
    document.body.appendChild(lab);
    var total = 0;
    var build = function () {
      var H = innerHeight, n = chambers.length, seg = (H * 0.84) / n, y = H * 0.08;
      svg.setAttribute('viewBox', '0 0 44 ' + H);
      var d = 'M22 0 V' + Math.round(y);
      for (var i = 0; i < n; i++) { d += ' H' + (i % 2 ? 12 : 32) + ' V' + Math.round(y + seg); y += seg; }
      d += ' H22 V' + H;
      path.setAttribute('d', d);
      total = path.getTotalLength();
    };
    // Hauteur de page mise en cache : relire scrollHeight à chaque image forçait un recalcul
    var max = 0;
    var measure = function () { max = document.documentElement.scrollHeight - innerHeight; };
    labMove = function (y) {
      var p = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
      var pt = path.getPointAtLength(p * total);
      mark.setAttribute('x', (pt.x - 3.5).toFixed(1)); mark.setAttribute('y', (pt.y - 3.5).toFixed(1));
    };
    build(); measure(); labMove(scrollY);
    addEventListener('resize', function () { build(); measure(); onScroll(); }, { passive: true });
    addEventListener('load', measure);
    if (window.ResizeObserver) new ResizeObserver(function () { measure(); }).observe(document.body);
  }

  update();
})();
