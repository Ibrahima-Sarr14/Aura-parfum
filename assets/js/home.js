/* =========================================================================
   home.js — Accueil : séquence d'images du hero, sélection, maisons,
   nouveautés (rail glissable), journal, lettre.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  var gsap = window.gsap;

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
    try { sessionStorage.setItem('aura-intro-seen', '1'); } catch (e) { /* navigation privée */ }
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
      var self = document.querySelector('script[src*="assets/js/home.js"]');
      var v = self && self.src.indexOf('?') > -1 ? self.src.slice(self.src.indexOf('?')) : '';
      function add(src) {
        return new Promise(function (ok, ko) {
          var s = document.createElement('script');
          s.src = src + v; s.async = false; s.onload = ok; s.onerror = ko;
          document.head.appendChild(s);
        });
      }
      Promise.all([add('assets/vendor/three-aura.min.js'), add('assets/js/bottle3d.js')])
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

  /* ---------- 4.1 Hero : séquence pilotée au scroll ----------
     Chorégraphie par temps : sortie du texte -> volet de la nouvelle image
     -> surtitre -> nom lettre à lettre -> ligne mot à mot. La sortie est
     terminée avant que le volet ne commence (jamais deux textes à l'écran). */
  var hs = document.querySelector('.hs');
  var slides = hs ? Array.prototype.slice.call(hs.querySelectorAll('.hs__slide')) : [];
  var counter = hs && hs.querySelector('[data-count]');
  var bar = hs && hs.querySelector('.hs__bar i');
  var cue = hs && hs.querySelector('.hs__cue');
  var n = slides.length;
  function pad(k) { return (k < 10 ? '0' : '') + k; }

  /* Photos 2 à 5 : chargées après l'affichage de la page (ou au premier
     défilement), pour que la première photo ait toute la bande passante. */
  var hydrated = false;
  function hydrateSlides() {
    if (hydrated || !hs) return; hydrated = true;
    hs.querySelectorAll('img[data-src]').forEach(function (img) {
      if (img.dataset.srcset) img.srcset = img.dataset.srcset;
      img.src = img.dataset.src;
      img.removeAttribute('data-src'); img.removeAttribute('data-srcset');
      // décodage anticipé : aucune photo ne se décode en plein défilement
      if (img.decode) img.decode().catch(function () {});
    });
  }
  if (hs) {
    var later = function () { (window.requestIdleCallback || setTimeout)(hydrateSlides, { timeout: 1200 }); };
    if (document.readyState === 'complete') later(); else addEventListener('load', later, { once: true });
    addEventListener('scroll', hydrateSlides, { once: true, passive: true });
    addEventListener('touchstart', hydrateSlides, { once: true, passive: true });
  }

  var shown = -1;
  function paintCount(i) {
    if (i === shown) return;
    shown = i;
    if (!counter) return;
    var txt = pad(i + 1) + ' / ' + pad(n);
    if (!T.motion.on) { counter.textContent = txt; return; }
    // l'ancien chiffre monte et s'efface, le nouveau monte depuis le bas
    gsap.to(counter, {
      y: -14, autoAlpha: 0, duration: 0.18, ease: 'power2.in',
      onComplete: function () {
        counter.textContent = txt;
        gsap.fromTo(counter, { y: 20, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.3, ease: 'power2.out' });
      }
    });
  }
  if (counter) counter.textContent = pad(1) + ' / ' + pad(n);
  if (bar) bar.style.transform = 'scaleX(' + (1 / n) + ')';
  shown = 0;

  /* Découpe des légendes : le nom en lettres (dans des mots insécables pour
     que la césure reste propre), la ligne en mots. Le libellé accessible est
     conservé pour que les lecteurs d'écran lisent le texte, pas les lettres. */
  slides.forEach(function (s) {
    s.querySelectorAll('[data-words]').forEach(function (el) {
      var target = el.querySelector('a') || el;
      var txt = target.textContent.trim();
      var byChar = el.classList.contains('hs__name');
      target.setAttribute('aria-label', txt);
      target.innerHTML = txt.split(/\s+/).map(function (w) {
        if (!byChar) return '<span class="w" aria-hidden="true">' + T.esc(w) + '</span>';
        return '<span class="wd" aria-hidden="true">' + w.split('').map(function (c) {
          return '<span class="w">' + T.esc(c) + '</span>';
        }).join('') + '</span>';
      }).join(' ');
    });
    /* Le surtitre reçoit lui aussi une enveloppe interne : l'entrée anime les
       enveloppes, la sortie anime les lignes qui les portent. Une propriété,
       un seul propriétaire — sinon les deux animations se réécrivent l'une
       l'autre et la légende finit par rester invisible. */
    var eb = s.querySelector('.hs__cap .eyebrow');
    if (eb && !eb.querySelector('.w')) {
      eb.innerHTML = '<span class="w">' + T.esc(eb.textContent.trim()) + '</span>';
    }
  });

  function partsOf(s) {
    return {
      lines: s.querySelectorAll('.hs__cap > *'),          // sortie
      eyebrow: s.querySelectorAll('.hs__cap .eyebrow .w'), // entrée
      chars: s.querySelectorAll('.hs__name .w'),           // entrée
      words: s.querySelectorAll('.hs__line .w'),           // entrée
      inner: s.querySelectorAll('.hs__cap .w')
    };
  }

  if (T.motion.on && n > 1) {
    slides.slice(1).forEach(function (s, k) {
      // le volet arrive alternativement de la droite puis de la gauche
      gsap.set(s, { clipPath: k % 2 ? 'inset(0% 100% 0% 0%)' : 'inset(0% 0% 0% 100%)' });
      gsap.set(partsOf(s).inner, { autoAlpha: 0 });
    });

    // entrée du premier temps, une fois l'écran de chargement parti
    var first = partsOf(slides[0]);
    // L'entrée démarre quand l'écran de chargement se lève (événement de shell.js)
    var hasLoader = !!document.getElementById('loader') && !T.loaderDone;
    // Intro du flacon en cours : la légende du hero n'entre qu'au moment où le voile se lève
    var waitIntro = introOn && !introDone;
    var intro = gsap.timeline({ paused: hasLoader || waitIntro, delay: hasLoader || waitIntro ? 0 : 0.15 });
    var t0 = hasLoader ? 2.5 : 0.15;
    if (hasLoader) document.addEventListener('loader:done', function () { intro.play(0); }, { once: true });
    if (waitIntro) document.addEventListener('intro:done', function () {
      intro.play(0);
      setTimeout(function () { if (intro.progress() < 1) intro.progress(1).pause(); }, 3500);
    }, { once: true });
    var cta = hs.querySelector('.hs__cta');
    intro.from(slides[0].querySelector('img'), { scale: 1.06, duration: 2.2, ease: 'expo.out' }, 0)
      .from(first.eyebrow, { y: 20, autoAlpha: 0, duration: 0.5, ease: 'power3.out' }, 0)
      .from(first.chars, { y: 60, autoAlpha: 0, duration: 1, stagger: 0.02, ease: 'expo.out' }, 0.15)
      .from(first.words, { y: 25, autoAlpha: 0, duration: 0.7, stagger: 0.03, ease: 'power3.out' }, 0.45);
    if (cta) intro.from(cta, { y: 16, autoAlpha: 0, duration: 0.9, ease: 'power3.out', clearProps: 'transform' }, 0.75);
    // Filet : onglet ouvert en arrière-plan, l'horloge d'animation ne tourne
    // pas — on force alors l'état final plutôt que de laisser la légende vide.
    if (!waitIntro) setTimeout(function () { if (intro.progress() < 1) intro.progress(1).pause(); }, (t0 + 3.5) * 1000);

    /* Rythme d'un temps (unités de scrub) :
         0    → 0,5  sortie du texte
         0,5  → 1,5  volet de la nouvelle image
         1,15 → 2,5  entrée du texte (« Club de Nuit », le plus long, finit à 2,48)
         2,5  → 2,8  repos : le temps est lu en entier avant de repartir.        */
    var SEG = 2.8;
    var LEAD = 0.4;   // amorce : aucune animation ne commence à l'instant zéro.
    var SWITCH = 1.0; // le compteur bascule à mi-volet, quand la nouvelle image domine.
    /* Sans l'amorce, la première animation de sortie serait posée à t = 0 :
       elle relèverait l'état de départ dès la création (le texte est alors
       encore caché par l'entrée) et le re-poserait à chaque rendu, ce qui
       effacerait définitivement la légende du premier temps. */

    var tl = gsap.timeline({
      defaults: { ease: 'none' },
      scrollTrigger: {
        // Un écran de défilement par transition.
        trigger: hs, start: 'top top', end: '+=' + (n - 1) * 100 + '%',
        pin: true, scrub: 0.8, anticipatePin: 1,
        onUpdate: function (st) {
          // Retour continu : la barre suit le doigt, elle ne saute pas.
          if (bar) bar.style.transform = 'scaleX(' + ((1 + st.progress * (n - 1)) / n).toFixed(4) + ')';
          var t = st.progress * (tl.duration() || 1);
          paintCount(Math.min(n - 1, Math.max(0, Math.floor((t - LEAD - SWITCH) / SEG) + 1)));
        }
      }
    });
    tl.to({}, { duration: LEAD });

    slides.forEach(function (s, i) {
      if (!i) return;
      var at = LEAD + (i - 1) * SEG;
      var prev = partsOf(slides[i - 1]);
      var cur = partsOf(s);
      /* Sens du volet : les temps pairs arrivent par la droite, les impairs
         par la gauche (cf. le clip-path posé plus haut). La nouvelle image
         glisse avec le volet et l'ancienne est poussée du même côté : le
         mouvement annonce d'où vient la suite. Amplitudes choisies pour ne
         jamais découvrir un bord — l'image est toujours plus agrandie que
         décalée (1,14 → 7 % de marge pour 5 % de course ; 1,05 → 2,5 % pour 2 %). */
      var dir = (i - 1) % 2 ? -1 : 1;

      /* 1. sortie : tout le texte monte et s'efface (terminée à at + 0.5).
         États de départ écrits noir sur blanc, et `immediateRender: false` :
         sinon la timeline relève l'état courant à sa création — le texte du
         premier temps est alors encore masqué par l'animation d'entrée, et
         il resterait invisible à chaque retour en haut de page. */
      tl.fromTo(prev.lines,
        { y: 0, autoAlpha: 1 },
        { y: -30, autoAlpha: 0, duration: 0.4, stagger: 0.02, ease: 'power2.in', immediateRender: false }, at)
        .fromTo(slides[i - 1].querySelector('img'),
          { scale: 1, xPercent: 0 },
          { scale: 1.05, xPercent: -2 * dir, duration: 1.5, ease: 'power1.in', immediateRender: false }, at)
        // 2. volet : la nouvelle image se découvre et se pose en suivant le volet
        .to(s, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1, ease: 'power3.inOut' }, at + 0.5)
        .fromTo(s.querySelector('img'),
          { scale: 1.14, xPercent: 5 * dir },
          { scale: 1, xPercent: 0, duration: 1.3, ease: 'power3.out' }, at + 0.5)
        // 3. texte : surtitre, puis nom lettre à lettre, puis ligne mot à mot
        .fromTo(cur.eyebrow, { y: 20, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.5, ease: 'power3.out' }, at + 1.15)
        .fromTo(cur.chars, { y: 60, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 1, stagger: 0.02, ease: 'expo.out' }, at + 1.3)
        .fromTo(cur.words, { y: 25, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.7, stagger: 0.03, ease: 'power3.out' }, at + 1.45);
    });
    tl.to({}, { duration: 0.35 });

    /* « Défiler » : pulsation lente, puis disparition définitive au 1er scroll */
    if (cue) {
      var pulse = gsap.to(cue, { opacity: 0.3, duration: 2, ease: 'sine.inOut', repeat: -1, yoyo: true });
      var hideCue = function () {
        removeEventListener('scroll', hideCue);
        removeEventListener('wheel', hideCue);
        removeEventListener('touchmove', hideCue);
        pulse.kill();
        gsap.to(cue, { autoAlpha: 0, duration: 0.4, ease: 'power2.out' });
      };
      addEventListener('scroll', hideCue, { passive: true, once: true });
      addEventListener('wheel', hideCue, { passive: true, once: true });
      addEventListener('touchmove', hideCue, { passive: true, once: true });
    }
  }

  /* ---------- 4.4 Les incontournables (Sélection Aura = parfums « featured ») ---------- */
  var bento = document.getElementById('featured');
  if (bento) {
    // La première tuile occupe quatre cases : c'est la plus grande image de la
    // page après le hero. On la charge sans attendre le défilement.
    bento.innerHTML = T.parfums().filter(function (p) { return p.featured; }).slice(0, 8)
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
  if (waHome) waHome.href = T.waLink('Bonjour Aura Parfum, je souhaite passer commande.');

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
      T.api.saveNewsletter(v).then(function () {
        nl.outerHTML = '<p class="letter__done" role="status">C\'est noté. La prochaine édition arrive à ' + T.esc(v) + '.</p>';
      });
    });
  }

  T.motion.refresh();
})();
