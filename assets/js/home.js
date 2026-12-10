/* =========================================================================
   home.js — Accueil : intro du flacon, hero 3D, sélection, maisons,
   nouveautés (rail glissable), journal, lettre.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  var gsap = window.gsap;

  /* Charge des scripts une seule fois chacun, dans l'ordre (même version ?v=
     que home.js). Partagé par l'intro du flacon et par le hero 3D. */
  var loaded = {};
  T.loadScripts = function (list) {
    var self = document.querySelector('script[src*="assets/js/home.js"]');
    var v = self && self.src.indexOf('?') > -1 ? self.src.slice(self.src.indexOf('?')) : '';
    return Promise.all(list.map(function (src) {
      if (!loaded[src]) loaded[src] = new Promise(function (ok, ko) {
        var s = document.createElement('script');
        s.src = src + v; s.async = false; s.onload = ok; s.onerror = function (e) { delete loaded[src]; ko(e); };
        document.head.appendChild(s);
      });
      return loaded[src];
    }));
  };

  /* ---------- 4.0 Intro : le flacon entre, se presse et vaporise ----------
     Couche fixe (.intro) au-dessus de l'accueil, pilotée par le défilement de
     .intro-spacer (scrub). Chorégraphie, en unités de la timeline (0 → 10) :
       0   → 1,5  écran d'accueil : AURA PARFUM discret, « Faites défiler »
       1   → 4    le flacon glisse depuis la droite et se redresse
       4   → 5,6  il s'incline vers l'écran, le bouton du vaporisateur s'enfonce
       5,4 → 8,4  nuage de gouttelettes (canvas) qui grossit vers l'écran,
                  puis devient un voile blanc flou
       8,2 → 10   voile blanc plein
     En bout de course (ou sur « Passer »), l'espaceur est retiré, la position
     de défilement corrigée d'autant (l'accueil est alors exactement en haut),
     puis le voile se dissipe et révèle l'accueil réel. Aucun saut visible. */
  var html = document.documentElement;
  var introEl = document.querySelector('[data-intro]');
  var introSpacer = document.querySelector('[data-intro-spacer]');
  var introOn = html.classList.contains('intro-on') && introEl && introSpacer;
  var introDone = false;
  function fireIntroDone() {
    if (introDone) return; introDone = true;
    document.dispatchEvent(new CustomEvent('intro:done'));
  }
  if (introOn && !(T.motion.on && gsap && window.ScrollTrigger)) {
    html.classList.remove('intro-on'); introOn = false;    // GSAP absent : accueil direct
  }
  if (introOn) {
    window.AURA_INTRO_READY = true;
    try { sessionStorage.setItem(T.cle('intro-seen'), '1'); } catch (e) { /* navigation privée */ }
    html.classList.add('intro-playing');
    // L'intro part toujours du haut (pas de position restaurée par le navigateur)
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    window.scrollTo(0, 0);
    if (T.lenis) T.lenis.scrollTo(0, { immediate: true, force: true });
    // En-tête masqué par la couche : retiré du parcours clavier pendant l'intro
    var siteHeader = document.querySelector('.site-header');
    if (siteHeader) siteHeader.inert = true;

    var small = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
    var bottle = introEl.querySelector('[data-intro-bottle]');
    var act = introEl.querySelector('[data-intro-act]');
    var nozzle = introEl.querySelector('[data-intro-nozzle]');
    var canvas = introEl.querySelector('[data-intro-mist]');
    var veil = introEl.querySelector('[data-intro-veil]');
    var brand = introEl.querySelector('.intro__brand');
    var hint = introEl.querySelector('.intro__hint');
    var skipBtn = introEl.querySelector('[data-intro-skip]');

    /* Photo détourée facultative (config.js → introBottle) à la place du SVG */
    if (T.config.introBottle) {
      var im = new Image();
      im.onload = function () { bottle.innerHTML = ''; im.alt = ''; bottle.appendChild(im); nozzle = null; };
      im.src = T.config.introBottle;
    }

    /* --- Gouttelettes : un seul sprite flou, redessiné à l'échelle --- */
    var ctx = canvas.getContext('2d');
    var DPR = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
    var W = 0, H = 0;
    function sizeCanvas() {
      W = innerWidth; H = innerHeight;
      canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    }
    var sprite = document.createElement('canvas');
    sprite.width = sprite.height = 64;
    (function () {
      // Gouttelettes d'or : couleurs lues dans les jetons CSS (--gold-rgb, --gold-hi-rgb)
      var css = getComputedStyle(html), gold = css.getPropertyValue('--gold-rgb').trim(), hi = css.getPropertyValue('--gold-hi-rgb').trim();
      var g = sprite.getContext('2d'), grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(' + hi + ',0.95)'); grd.addColorStop(0.45, 'rgba(' + gold + ',0.5)'); grd.addColorStop(1, 'rgba(' + gold + ',0)');
      g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    })();
    // Graine fixe : le nuage est identique à chaque passage (le scrub peut revenir en arrière)
    var seed = 7;
    function rnd() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
    var N = small ? 90 : 220, drops = [];
    for (var k = 0; k < N; k++) {
      drops.push({ a: (rnd() - 0.5) * 1.5, sp: 0.35 + rnd() * 0.9, d: rnd() * 0.4, r: 0.6 + rnd() * 1.8, wob: (rnd() - 0.5) * 0.25 });
    }
    var mist = { p: 0 }, drawn = -1;
    function nozzlePoint() {
      if (b3ctl && b3ctl.nozzle) return b3ctl.nozzle();         // flacon 3D : sortie sous le bouchon
      var r = (nozzle || bottle).getBoundingClientRect();
      return nozzle ? { x: r.left, y: r.top + r.height / 2 } : { x: r.left + r.width * 0.3, y: r.top + r.height * 0.08 };
    }
    function drawMist() {
      if (mist.p === drawn) return;
      drawn = mist.p;
      ctx.clearRect(0, 0, W, H);
      if (mist.p <= 0) return;
      var o = nozzlePoint();
      // direction : celle de l'embout (vers la gauche, inclinée avec le flacon) ;
      // le nuage s'ouvre ensuite en éventail et grossit vers l'écran (le visage)
      var base = Math.PI + (gsap.getProperty(bottle, 'rotation') || 0) * Math.PI / 180 - 0.12;
      var reach = Math.max(W, H) * (small ? 0.55 : 0.75), pull = small ? 0.6 : 0.35;
      for (var i = 0; i < N; i++) {
        var q = drops[i], t = (mist.p - q.d) / 0.6;
        if (t <= 0) continue;
        if (t > 1) t = 1;
        var e = 1 - Math.pow(1 - t, 3);
        var ang = base + q.a * (0.25 + 0.9 * e);
        var dist = e * reach * q.sp;
        // en avançant, la goutte dérive vers le centre de l'écran : elle vient vers vous
        var x = o.x + Math.cos(ang) * dist, y = o.y + Math.sin(ang) * dist + q.wob * dist;
        x += (W * 0.5 - x) * e * pull; y += (H * 0.45 - y) * e * pull;
        var rad = q.r * (1 + 34 * t * t);               // la goutte grossit : elle vient vers vous
        ctx.globalAlpha = Math.max(0, (1 - t) * 0.85);
        ctx.drawImage(sprite, x - rad, y - rad, rad * 2, rad * 2);
      }
      ctx.globalAlpha = 1;
    }
    sizeCanvas();
    addEventListener('resize', function () { sizeCanvas(); drawn = -1; drawMist(); }, { passive: true });

    /* --- Timeline au défilement --- */
    gsap.set(bottle, { x: '62vw', rotation: 24, scale: 0.92, transformOrigin: '50% 60%' });
    var itl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        trigger: introSpacer, start: 'top top', end: 'bottom top', scrub: small ? 0.4 : 0.7,
        refreshPriority: 1,
        onLeave: function () { finishIntro(false); }
      }
    });
    itl.to(hint, { autoAlpha: 0, y: 12, duration: 0.8 }, 0.6)
      .to(brand, { autoAlpha: 0.45, duration: 1 }, 1.2)
      .to(bottle, { x: 0, rotation: 0, scale: 1, duration: 3, ease: 'power2.out' }, 1)
      .to(bottle, { rotation: -12, scale: 1.3, y: '-4vh', duration: 1.4, ease: 'power1.inOut' }, 4)
      .to(act, { y: 7, duration: 0.35, ease: 'power2.in' }, 5.1)
      .to(act, { y: 0, duration: 0.5, ease: 'power2.out' }, 7)
      .to(mist, { p: 1, duration: 3, ease: 'none', onUpdate: drawMist }, 5.4)
      .to(veil, { opacity: 1, scale: 1.3, duration: 1.8, ease: 'power1.out' }, 6.2)
      .to([bottle, brand, canvas], { autoAlpha: 0, duration: 0.9 }, 7.3)
      .to({}, { duration: 0.01 }, 9.99);

    /* --- Flacon 3D (bottle3d.js + Three.js), chargé à la demande ----------
       Le flacon tourne sur lui-même en entrant (trois-quarts face atteint à 4,
       embout vers la gauche comme le SVG), puis le vaporisateur s'enfonce.
       Tout échec (pas de WebGL, script bloqué, file://…) laisse le SVG. */
    var b3 = { turn: -2.2, press: 0 }, b3ctl = null;
    itl.to(b3, { turn: 0.42, duration: 3, ease: 'power2.out' }, 1)
      .to(b3, { turn: 0.52, duration: 3.3, ease: 'sine.inOut' }, 4)
      .to(b3, { press: 1, duration: 0.35, ease: 'power2.in' }, 5.1)
      .to(b3, { press: 0, duration: 0.5, ease: 'power2.out' }, 7);
    itl.eventCallback('onUpdate', function () { if (b3ctl) b3ctl.update(b3); });
    (function load3D() {
      if (T.config.introBottle) return;                          // photo détourée choisie : pas de 3D
      var nav = navigator, conn = nav.connection;
      if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ''))) return;
      if (nav.deviceMemory && nav.deviceMemory < 4) return;
      T.loadScripts(['assets/vendor/three-aura.min.js', 'assets/js/bottle3d.js'])
        .then(function () {
          if (finished || !T.bottle3d) throw new Error('trop tard');
          return T.bottle3d.mount(bottle, { small: small, onLost: function () { b3ctl = null; bottle.classList.remove('is-3d'); } });
        })
        .then(function (ctl) {
          if (finished) { ctl.destroy(); return; }
          b3ctl = ctl; ctl.update(b3);
          bottle.classList.add('is-3d');                         // fondu SVG → 3D (CSS)
        })
        .catch(function () { /* le flacon SVG reste : rien à faire */ });
    })();

    /* --- Fin : retirer la couche et l'espaceur, sans saut --- */
    var finished = false;
    function finishIntro(skip) {
      if (finished) return; finished = true;
      if (!skip) {
        // Le scrub a un temps de retard : on achève la timeline avant de retirer l'espaceur
        if (itl.scrollTrigger) itl.scrollTrigger.kill();
        gsap.to(itl, { progress: 1, duration: 0.25, ease: 'power1.out', onComplete: function () { cleanup(false); } });
        return;
      }
      cleanup(true);
    }
    function cleanup(skip) {
      var h = introSpacer.offsetHeight;
      var y = skip ? 0 : Math.max(0, scrollY - h);
      if (itl.scrollTrigger) itl.scrollTrigger.kill();
      itl.kill();
      introSpacer.remove();
      if (T.lenis) T.lenis.scrollTo(y, { immediate: true, force: true }); else window.scrollTo(0, y);
      window.ScrollTrigger.refresh();
      html.classList.remove('intro-playing');
      if (siteHeader) siteHeader.inert = false;
      if ('scrollRestoration' in history) history.scrollRestoration = 'auto';
      fireIntroDone();
      // Relais : le voile doré devient la fumée d'encens de fx.js, qui révèle
      // l'accueil pendant que la couche s'efface (même centre, même échelle).
      if (T.fx && T.fx.on) T.fx.fromIntro({ x: innerWidth * 0.5, y: innerHeight * 0.45, r: Math.max(innerWidth, innerHeight) * 0.42 });
      // Le voile se dissipe sur l'accueil, puis la couche disparaît du DOM
      introEl.style.pointerEvents = 'none';
      gsap.to(introEl, { autoAlpha: 0, duration: skip ? 0.5 : 0.9, ease: 'power1.inOut', onComplete: function () {
        if (b3ctl) { b3ctl.destroy(); b3ctl = null; }           // libère le contexte WebGL
        introEl.remove(); html.classList.remove('intro-on');
      } });
      if (skip) {
        // Le focus rejoint le contenu principal (le hero entre encore en animation)
        var target = document.getElementById('main');
        if (target) { target.setAttribute('tabindex', '-1'); target.focus({ preventScroll: true }); }
      }
    }
    skipBtn.addEventListener('click', function () { finishIntro(true); });
    document.addEventListener('keydown', function onKey(e) {
      if (finished) { document.removeEventListener('keydown', onKey); return; }
      if (e.key === 'Escape') finishIntro(true);
    });
  } else if (introEl) {
    if (introEl.parentNode) introEl.remove();
    if (introSpacer && introSpacer.parentNode) introSpacer.remove();
  }

  /* ---------- 4.1 Hero : une scène unique ----------
     Le texte s'affiche d'abord (entrée animée quand l'écran de chargement ou
     l'intro du flacon se lève) ; la scène 3D (ou la vidéo) apparaît ensuite
     en fondu, quand elle est prête. Rien ici ne bloque la lecture du texte. */
  var hs = document.querySelector('.hs');
  var cue = hs && hs.querySelector('.hs__cue');
  // Hauteur réelle de la légende : en portrait, le cadre du flacon s'arrête juste au-dessus
  if (hs) {
    var capEl = hs.querySelector('.hs__cap');
    var measureCap = function () { hs.style.setProperty('--cap-h', Math.ceil(capEl.offsetHeight + 48) + 'px'); };
    measureCap();
    if (window.ResizeObserver) new ResizeObserver(measureCap).observe(capEl); else addEventListener('resize', measureCap);
  }
  if (hs && T.motion.on) {
    var cap = hs.querySelector('.hs__cap');
    var cta = hs.querySelector('.hs__cta');
    var hasLoader = !!document.getElementById('loader') && !T.loaderDone;
    var waitIntro = introOn && !introDone;
    var enter = gsap.timeline({ paused: hasLoader || waitIntro, delay: hasLoader || waitIntro ? 0 : 0.15 });
    enter.from(cap.querySelector('.eyebrow'), { y: 20, autoAlpha: 0, duration: 0.5, ease: 'power3.out' }, 0)
      .from(cap.querySelectorAll('.hs__l'), { yPercent: 40, autoAlpha: 0, duration: 1, stagger: 0.12, ease: 'expo.out' }, 0.12)
      .from(cap.querySelector('.hs__line'), { y: 22, autoAlpha: 0, duration: 0.7, ease: 'power3.out' }, 0.45);
    if (cta) enter.from(cta, { y: 16, autoAlpha: 0, duration: 0.9, ease: 'power3.out', clearProps: 'transform' }, 0.7);
    var settle = function (ms) { setTimeout(function () { if (enter.progress() < 1) enter.progress(1).pause(); }, ms); };
    if (hasLoader) document.addEventListener('loader:done', function () { enter.play(0); }, { once: true });
    if (waitIntro) document.addEventListener('intro:done', function () { enter.play(0); settle(3500); }, { once: true });
    // Filet : onglet ouvert en arrière-plan (horloge d'animation arrêtée) → état final
    if (!waitIntro) settle((hasLoader ? 2.5 : 0.15) * 1000 + 3500);

    /* « Défiler » : pulsation lente, puis disparition définitive au 1er scroll */
    if (cue) {
      var pulse = gsap.to(cue, { opacity: 0.3, duration: 2, ease: 'sine.inOut', repeat: -1, yoyo: true });
      var hideCue = function () {
        removeEventListener('scroll', hideCue); removeEventListener('wheel', hideCue); removeEventListener('touchmove', hideCue);
        pulse.kill();
        gsap.to(cue, { autoAlpha: 0, duration: 0.4, ease: 'power2.out' });
      };
      addEventListener('scroll', hideCue, { passive: true, once: true });
      addEventListener('wheel', hideCue, { passive: true, once: true });
      addEventListener('touchmove', hideCue, { passive: true, once: true });
    }
  }

  /* --- Fond du hero : 3D (défaut) ou vidéo (config.js → HERO_MODE) --- */
  var slot = hs && hs.querySelector('[data-hero-slot]');
  // .hs--static : pas de scène animée (sans WebGL, mouvement réduit, économie de
  // données, échec de chargement) → le CSS affiche l'image fixe (poster) et le halo.
  function staticHero() { if (hs) hs.classList.add('hs--static'); }
  function webglOK() {
    try { var c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); }
    catch (e) { return false; }
  }
  function heroWebGL() {
    if (!slot || T.reduced) return staticHero();                 // mouvement réduit : image fixe
    var nav = navigator, conn = nav.connection;
    if (conn && (conn.saveData || /2g/.test(conn.effectiveType || ''))) return staticHero();
    if (!webglOK()) return staticHero();
    // Les scripts se chargent tout de suite, mais la scène (et son ouverture en
    // gros plan) n'apparaît qu'une fois l'écran de chargement / l'intro terminés.
    var gate = new Promise(function (res) {
      var waitI = introOn && !introDone, waitL = !!document.getElementById('loader') && !T.loaderDone;
      if (!waitI && !waitL) return res();
      document.addEventListener(waitI ? 'intro:done' : 'loader:done', function () { res(); }, { once: true });
      setTimeout(res, 15000);                                      // filet de sécurité
    });
    Promise.all([gate, T.loadScripts(['assets/vendor/three-aura.min.js', 'assets/js/hero3d.js'])])
      .then(function () { if (!T.hero3d || !T.hero3d.mount(slot)) staticHero(); })
      .catch(staticHero);
  }
  function heroVideo() {
    // Vidéo en boucle, muette ; si aucune source n'est lisible (fichiers absents), retour à la 3D
    var v = document.createElement('video');
    v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.preload = 'metadata';
    v.poster = 'assets/img/hero-3d-poster.webp';
    v.setAttribute('aria-hidden', 'true');
    var failed = 0, srcs = [['assets/video/hero-aura.webm', 'video/webm'], ['assets/video/hero-aura.mp4', 'video/mp4']];
    srcs.forEach(function (x) {
      var so = document.createElement('source'); so.src = x[0]; so.type = x[1];
      so.addEventListener('error', function () { if (++failed === srcs.length) { v.remove(); heroWebGL(); } });
      v.appendChild(so);
    });
    v.addEventListener('loadeddata', function () { slot.classList.add('is-ready'); }, { once: true });
    slot.appendChild(v);
  }
  /* Image fixe (HERO_MODE « image » : theme.json → images.imageAccueil) */
  function heroImage() {
    var im = document.createElement('img');
    im.className = 'hs__img'; im.alt = ''; im.decoding = 'async'; im.src = T.config.imageAccueil;
    im.addEventListener('load', function () { slot.classList.add('is-ready'); }, { once: true });
    slot.appendChild(im);
  }
  if (slot) {
    var mode = T.config.HERO_MODE || 'webgl';
    if (mode === 'image' && T.config.imageAccueil) heroImage();
    else if (mode === 'video' && !T.reduced) heroVideo(); else heroWebGL();
  }

  /* ---------- 4.4 Les incontournables (Sélection Aura = parfums « featured ») ---------- */
  var bento = document.getElementById('featured');
  if (bento) {
    // La première tuile occupe quatre cases : c'est la plus grande image de la
    // page après le hero. On la charge sans attendre le défilement.
    bento.innerHTML = T.parfums().filter(function (p) { return p.featured; }).slice(0, 11)
      .map(function (p, i) { return T.card(p, { eager: i === 0 }); }).join('');
  }

  /* ---------- 4.4 Maisons (uniquement celles qui ont des parfums en rayon) ---------- */
  var track = document.getElementById('maisonsTrack');
  if (track) {
    track.innerHTML = T.maisons.filter(function (m) { return !m.on_order && T.productsOf(m.name).length; })
      .map(function (m) {
        return '<a href="boutique.html?maison=' + encodeURIComponent(m.name) + '">' + T.esc(m.name) + '</a>';
      }).join('');
  }

  /* ---------- 4.5 Nouveautés : rail horizontal ---------- */
  var rail = document.getElementById('rail');
  if (rail) {
    // Les nouveautés d'abord (champ « nouveau » de build_data.py), complétées par les plus récents
    var news = T.parfums().slice().sort(function (a, b) { return (b.nouveau - a.nouveau) || (b.year - a.year); }).slice(0, 10);
    rail.innerHTML = news.map(function (p) { return T.card(p, { row: true }); }).join('');
    railControls(rail);
  }

  /* ---------- 4.6 Promotions : masquée tant qu'aucun prix promo n'existe ---------- */
  var promoGrid = document.getElementById('promoGrid');
  if (promoGrid) {
    var promos = T.parfums().filter(function (p) { return p.promo; }).slice(0, 8);
    if (promos.length) {
      promoGrid.innerHTML = promos.map(function (p) { return T.card(p); }).join('');
      document.getElementById('promotions').hidden = false;
    }
  }

  /* ---------- 4.7 Découverte : les incontournables en 10, 20 et 30 ml ---------- */
  var discGrid = document.getElementById('discGrid');
  if (discGrid) {
    discGrid.innerHTML = T.parfums().filter(function (p) { return p.featured && p.sizes.some(function (s) { return s.decouverte; }); })
      .slice(0, 8).map(function (p) { return T.card(p, { discovery: true }); }).join('');
  }

  /* ---------- 4.8 Huiles parfumées ---------- */
  var oilGrid = document.getElementById('oilGrid');
  if (oilGrid) oilGrid.innerHTML = T.huiles().slice(0, 4).map(function (p) { return T.card(p); }).join('');

  /* ---------- 4.9 Bouton WhatsApp (numéro de config.js) ---------- */
  var waHome = document.getElementById('waHome');
  if (waHome) waHome.href = T.waLink('Bonjour ' + T.config.brand + ', je souhaite passer commande.');
  // Bandeau de confiance : délais et frais réels, tirés de config.js (comme le checkout)
  var ds = document.getElementById('deliverySummary');
  if (ds && T.deliveryLines) { var dl = T.deliveryLines(); if (dl.length) ds.innerHTML = dl.join('.<br>') + '.'; }

  function railControls(rail) {
    var prev = document.querySelector('[data-rail-prev]');
    var next = document.querySelector('[data-rail-next]');
    var step = function () { var c = rail.firstElementChild; return c ? c.getBoundingClientRect().width + 20 : 400; };
    var paintNav = function () {
      if (prev) prev.disabled = rail.scrollLeft < 8;
      if (next) next.disabled = rail.scrollLeft + rail.clientWidth > rail.scrollWidth - 8;
    };
    if (prev) prev.addEventListener('click', function () { rail.scrollBy({ left: -step(), behavior: T.reduced ? 'auto' : 'smooth' }); });
    if (next) next.addEventListener('click', function () { rail.scrollBy({ left: step(), behavior: T.reduced ? 'auto' : 'smooth' }); });
    rail.addEventListener('scroll', paintNav, { passive: true });
    paintNav();

    // Glisser à la souris : suivi 1:1, puis élan projeté (fonction d'Apple) et aimantation
    if (!matchMedia('(pointer: fine)').matches) return;
    var down = false, moved = false, x0 = 0, s0 = 0, samples = [], tween = null;
    var project = function (v, d) { d = d || 0.998; return (v / 1000) * d / (1 - d); };
    rail.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.target.closest('button')) return;
      down = true; moved = false; x0 = e.clientX; s0 = rail.scrollLeft;
      samples = [{ x: e.clientX, t: performance.now() }];
      if (tween) tween.kill();
    });
    rail.addEventListener('pointermove', function (e) {
      if (!down) return;
      var dx = e.clientX - x0;
      if (!moved && Math.abs(dx) > 8) { moved = true; rail.setPointerCapture(e.pointerId); rail.classList.add('is-dragging'); }
      if (!moved) return;
      rail.scrollLeft = s0 - dx;
      samples.push({ x: e.clientX, t: performance.now() });
      if (samples.length > 5) samples.shift();
    });
    var up = function () {
      if (!down) return;
      down = false;
      if (!moved) return;
      var a = samples[0], b = samples[samples.length - 1];
      var v = b.t > a.t ? (b.x - a.x) / (b.t - a.t) * 1000 : 0;
      var goal = rail.scrollLeft - project(v, 0.994);
      var pl = parseFloat(getComputedStyle(rail).paddingLeft) || 0;
      var rl = rail.getBoundingClientRect().left;
      var best = 0, bd = Infinity;
      Array.prototype.forEach.call(rail.children, function (c) {
        var pos = rail.scrollLeft + c.getBoundingClientRect().left - rl - pl;
        var d = Math.abs(pos - goal);
        if (d < bd) { bd = d; best = pos; }
      });
      best = Math.max(0, Math.min(best, rail.scrollWidth - rail.clientWidth));
      var done = function () { rail.classList.remove('is-dragging'); paintNav(); };
      if (gsap && !T.reduced) tween = gsap.to(rail, { scrollLeft: best, duration: 0.7, ease: 'expo.out', onComplete: done });
      else { rail.scrollLeft = best; done(); }
    };
    rail.addEventListener('pointerup', up);
    rail.addEventListener('pointercancel', up);
  }

  /* ---------- 4.7 Journal : 3 derniers articles ---------- */
  var jg = document.getElementById('journal');
  if (jg) {
    jg.innerHTML = T.articles.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).slice(0, 3).map(function (a) {
      var d = new Date(a.date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
      return '<article class="j-card"><a href="journal.html?a=' + a.id + '">' +
        '<figure class="j-card__media"><img src="' + T.esc(a.image) + '" alt="' + T.esc(a.alt) + '" width="800" height="1000" loading="lazy" decoding="async"></figure>' +
        '<p class="eyebrow j-card__kicker">' + T.esc(a.kicker) + '</p>' +
        '<h3>' + T.esc(a.title) + '</h3>' +
        '<p class="j-card__meta">' + d + ' · ' + a.reading + ' min de lecture</p></a></article>';
    }).join('');
  }

  /* ---------- 4.9 Lettre ---------- */
  var nl = document.getElementById('letterForm');
  if (nl) {
    nl.addEventListener('submit', function (e) {
      e.preventDefault();
      var input = nl.querySelector('input'), err = nl.querySelector('.err');
      var v = input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
        input.setAttribute('aria-invalid', 'true');
        err.textContent = 'Adresse incomplète : vérifiez le « @ » et le domaine, par exemple nom@domaine.sn.';
        input.focus();
        return;
      }
      input.removeAttribute('aria-invalid'); err.textContent = '';
      /* Pas de serveur : l'inscription part par WhatsApp, rédigée d'avance.
         Elle n'est reçue que si le visiteur envoie le message. */
      var link = T.waLink('Bonjour ' + (T.config.brand || '') + ', je souhaite recevoir votre lettre (nouveautés et arrivages) à cette adresse : ' + v);
      var win = null;
      try { win = window.open(link, '_blank'); if (win) win.opener = null; } catch (err2) { win = null; }
      T.api.saveNewsletter(v);   /* copie locale, comme avant (Supabase si configuré) */
      nl.outerHTML = '<p class="letter__done" role="status">' + (win
        ? 'Votre inscription est prête dans WhatsApp. Envoyez le message pour la confirmer.'
        : 'Votre inscription est prête. <a class="link-u" href="' + T.esc(link) + '" rel="noopener" target="_blank">Ouvrez WhatsApp</a> et envoyez le message pour la confirmer.') + '</p>';
    });
  }

  T.motion.refresh();
})();
