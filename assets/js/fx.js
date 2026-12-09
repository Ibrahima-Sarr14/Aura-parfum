/* =========================================================================
   AURA PARFUM — fx.js : identité de mouvement « Encens & Or »
   Fumée d'encens dorée + poussière d'or, sur UN seul <canvas> 2D partagé,
   animé par gsap.ticker (une seule boucle pour toute la page).

   Règles :
   - décoratif : aria-hidden, pointer-events: none, toujours SOUS le texte ;
   - aucune couleur en dur : l'or vient des variables CSS (--gold-rgb…) ;
   - jamais sur le tunnel de commande ni derrière un formulaire ;
   - pause quand l'onglet est caché, qualité adaptative sous ~40 images/s ;
   - prefers-reduced-motion : rien ici, le CSS affiche un dégradé statique.

   API (window.AURA.fx) :
   - fromIntro({x, y, r})   relais de l'intro : le voile devient fumée ;
   - attract(el, opts)       la poussière se regroupe autour d'un élément ;
   - release(el)             fin du regroupement ;
   - stats                   coût moyen d'une image (ms), qualité, fps.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA;
  if (!T) return;
  var html = document.documentElement;
  var page = document.body.getAttribute('data-page') || '';

  /* ======================= Réglages (ajustables) ======================= */
  var FX = T.fxSettings = {
    smoke:  { full: 46, mobile: 18, light: 10 },  // volutes simultanées max (light = pages intérieures)
    dust:   { full: 110, mobile: 38, light: 45 }, // grains d'or max
    dprMax: { full: 2, mobile: 1.5 },             // densité de pixels plafonnée
    smokeLife: [8, 12],        // durée de vie d'une volute (s)
    smokeSize: [80, 230],      // rayon final d'une volute (px) — divisé par 1,6 sur mobile
    smokeAlpha: 0.26,          // opacité max d'une volute (le cumul fait le nuage)
    smokeRise: [26, 52],       // vitesse de montée (px/s)
    dustAlpha: 0.8,            // éclat max d'un grain
    scrollCoupling: 0.4,       // part du défilement suivie par la fumée (0 = fixe à l'écran, 1 = collée à la page)
    fpsLow: 40,                // sous ce seuil : moins de particules
    fpsCut: 26,                // sous ce seuil, déjà au minimum : effets coupés
    none: ['panier', 'checkout', 'contact', 'compte', 'rituel'] // formulaires et tunnel : aucun canvas
  };

  T.fx = { on: false, stats: { ms: 0, fps: 60, q: 1 }, fromIntro: noop, attract: noop, release: noop };
  function noop() {}

  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var mobile = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
  var home = page === 'home';
  if (!reduce && window.gsap && FX.none.indexOf(page) === -1) initCanvas();

  /* =================================================================
     1. Fumée + poussière : le canvas partagé
     ================================================================= */
  function initCanvas() {
  var tier = mobile ? 'mobile' : (home ? 'full' : 'light');
  var MAX_SMOKE = FX.smoke[tier], MAX_DUST = FX.dust[tier];
  var DPR = Math.min(window.devicePixelRatio || 1, mobile ? FX.dprMax.mobile : FX.dprMax.full);
  var SIZE_K = mobile ? 1 / 1.6 : 1;

  /* --------- Couleurs depuis le CSS --------- */
  var cs = getComputedStyle(html);
  function rgb(name, fallback) { return (cs.getPropertyValue(name) || '').trim() || fallback; }
  var GOLD = rgb('--gold-rgb', '201, 162, 75'), GOLD_HI = rgb('--gold-hi-rgb', '230, 201, 127');

  /* --------- Sprites pré-rendus (dessinés une fois) --------- */
  function sprite(size, stops) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    var g = c.getContext('2d'), h = size / 2, grd = g.createRadialGradient(h, h, 0, h, h, h);
    stops.forEach(function (s) { grd.addColorStop(s[0], s[1]); });
    g.fillStyle = grd; g.fillRect(0, 0, size, size);
    return c;
  }
  var SMOKE = sprite(128, [[0, 'rgba(' + GOLD_HI + ',0.85)'], [0.35, 'rgba(' + GOLD + ',0.45)'], [0.7, 'rgba(' + GOLD + ',0.12)'], [1, 'rgba(' + GOLD + ',0)']]);
  var DUST = sprite(24, [[0, 'rgba(' + GOLD_HI + ',1)'], [0.18, 'rgba(' + GOLD_HI + ',0.95)'], [0.5, 'rgba(' + GOLD + ',0.35)'], [1, 'rgba(' + GOLD + ',0)']]);

  /* --------- Le canvas unique --------- */
  var canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.setAttribute('role', 'presentation');
  var ctx = canvas.getContext('2d');
  document.body.insertBefore(canvas, document.body.firstChild);
  var W = 0, H = 0;
  function size() {
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
  }
  size();
  var rz;
  addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(size, 150); }, { passive: true });

  /* Le hero de l'accueil est épinglé (position fixe = contexte d'empilement) :
     tant qu'il est à l'écran, le canvas passe DANS le hero, entre la photo et
     la légende (z-index 1 < 2). Ailleurs, il est en fond de page (z-index -1),
     sous tout le contenu. Les particules vivent en coordonnées d'écran : le
     changement de parent ne provoque aucun saut. */
  var hero = home ? document.querySelector('[data-hero]') : null;
  var inHero = false;
  function mount(toHero) {
    if (toHero === inHero) return;
    inHero = toHero;
    if (toHero) { hero.appendChild(canvas); canvas.classList.add('in-hero'); }
    else { document.body.insertBefore(canvas, document.body.firstChild); canvas.classList.remove('in-hero'); }
  }
  var heroVisible = false;
  if (hero && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (e) { heroVisible = e[0].isIntersecting; mount(heroVisible); }, { threshold: 0 }).observe(hero);
  }

  /* --------- Zones interdites : formulaires et filtres --------- */
  var avoid = [], avoidT = 0;
  function refreshAvoid() {
    avoid = [];
    document.querySelectorAll('form, .filters, [data-fx-avoid]').forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.bottom > -40 && r.top < H + 40 && r.width) avoid.push([r.left - 32, r.top - 32, r.right + 32, r.bottom + 32]);
    });
  }
  function avoided(x, y) {
    for (var i = 0; i < avoid.length; i++) { var a = avoid[i]; if (x > a[0] && x < a[2] && y > a[1] && y < a[3]) return true; }
    return false;
  }

  /* --------- Émetteurs de fumée --------- */
  var emitters = [];
  // Accueil : la fumée monte derrière le flacon (centre-droit) et sous la légende
  // Lot 2 « luxe discret » : plus de fumée dans le hero (le flacon se suffit)
  if (hero && false) {
    emitters.push({ rate: mobile ? 1.6 : 3.2, acc: 0, live: function () { return heroVisible; },
      at: function () { return { x: W * (mobile ? 0.5 : 0.74) + (Math.random() - 0.5) * W * 0.18, y: H * 0.92 }; } });  // sous le flacon 3D
    emitters.push({ rate: mobile ? 0.5 : 1.1, acc: 0, live: function () { return heroVisible; },
      at: function () { return { x: W * (0.06 + Math.random() * 0.4), y: H * 1.02 }; } });
  }
  // Grands titres de section (accueil) et titre de page (pages intérieures)
  var titles = Array.prototype.slice.call(document.querySelectorAll(home ? '.sec-head .title, .ritual h2' : '.page-head h1, .pd__title, .sec-head .title'));
  var titleIO = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { e.target._fxIn = e.isIntersecting; });
  }, { rootMargin: '0px 0px -10% 0px' }) : null;
  titles.forEach(function (el) {
    if (el.closest('form')) return;
    if (titleIO) titleIO.observe(el); else el._fxIn = true;
    emitters.push({ rate: home ? 0.9 : 0.45, acc: 0, live: function () { return el._fxIn && !(heroVisible && inHero); },
      at: function () { var r = el.getBoundingClientRect(); return { x: r.left + Math.random() * Math.min(r.width, W * 0.6), y: r.bottom + 30 }; } });
  });

  /* --------- Particules --------- */
  var smoke = [], dust = [];
  function rand(a, b) { return a + Math.random() * (b - a); }
  function spawnSmoke(x, y, o) {
    if (smoke.length >= MAX_SMOKE * q) return;
    o = o || {};
    smoke.push({
      x: x, y: y, x0: x, age: 0,
      life: o.life || rand(FX.smokeLife[0], FX.smokeLife[1]),
      rise: o.rise || rand(FX.smokeRise[0], FX.smokeRise[1]),
      r0: (o.r0 || rand(14, 30)) * SIZE_K, r1: (o.r1 || rand(FX.smokeSize[0], FX.smokeSize[1])) * SIZE_K,
      amp: rand(18, 46) * SIZE_K, freq: rand(0.35, 0.7), ph: rand(0, 6.28),   // le « S » de la volute
      rot: rand(-0.4, 0.4), stretch: rand(1.25, 1.8),
      a: o.a || FX.smokeAlpha * rand(0.6, 1), fadeIn: o.fadeIn || 0.18
    });
  }
  function spawnDust(x, y) {
    dust.push({
      x: x == null ? Math.random() * W : x, y: y == null ? Math.random() * H : y,
      vx: rand(-6, 6), vy: rand(-10, -2), r: rand(0.6, 1.7), tw: rand(0.6, 2.2), ph: rand(0, 6.28), a: rand(0.35, 1), age: 0
    });
  }

  /* --------- Attracteurs (poussière) --------- */
  var attractors = [];
  T.fx.attract = function (el, o) {
    o = o || {};
    T.fx.release(el);
    var at = { el: el, ring: o.ring || 0.62, strength: o.strength || 1, until: o.duration ? performance.now() + o.duration * 1000 : Infinity, born: performance.now() };
    attractors.push(at);
    // un peu de poussière fraîche autour de l'élément, pour que le regroupement se voie
    var r = el.getBoundingClientRect(), n = Math.round((o.seed || 0) * q);
    for (var i = 0; i < n && dust.length < MAX_DUST * 1.25; i++) spawnDust(r.left + Math.random() * r.width, r.top + Math.random() * r.height);
  };
  T.fx.release = function (el) { attractors = attractors.filter(function (a) { return a.el !== el; }); };

  /* --------- Relais de l'intro : le voile doré devient fumée --------- */
  T.fx.fromIntro = function (o) {
    var n = Math.round(MAX_SMOKE * 0.8), R = o.r || Math.max(W, H) * 0.45;
    for (var i = 0; i < n; i++) {
      var ang = Math.random() * 6.28, d = Math.sqrt(Math.random()) * R;
      smoke.push({ x: o.x + Math.cos(ang) * d, y: o.y + Math.sin(ang) * d * 0.7, x0: 0, age: 0, life: rand(3.5, 6.5), rise: rand(20, 42),
        r0: rand(160, 260) * SIZE_K, r1: rand(300, 460) * SIZE_K, amp: rand(20, 50) * SIZE_K, freq: rand(0.3, 0.6), ph: rand(0, 6.28),
        rot: rand(-0.5, 0.5), stretch: rand(1.1, 1.5), a: FX.smokeAlpha * rand(0.35, 0.65), fadeIn: 0.02 });
      smoke[smoke.length - 1].x0 = smoke[smoke.length - 1].x;
    }
    for (var k = 0; k < MAX_DUST * 0.5; k++) spawnDust(o.x + (Math.random() - 0.5) * R * 1.6, o.y + (Math.random() - 0.5) * R);
  };

  /* --------- Boucle unique --------- */
  var q = 1;                      // qualité 0,25 → 1 (adaptative)
  var lastY = scrollY, running = false, fpsAcc = 0, fpsN = 0, lowFor = 0, highFor = 0, costAcc = 0;
  var started = !home || !html.classList.contains('intro-on');

  function frame(time, dtMs) {
    var t0 = performance.now();
    var dt = Math.min(dtMs, 66) / 1000;
    if (!(dt > 0)) return;

    // défilement : la fumée suit partiellement la page, le reste « traîne »
    var sy = scrollY, dy = sy - lastY; lastY = sy;
    var vel = T.lenis ? Math.abs(T.lenis.velocity || 0) : Math.abs(dy);
    var sway = 1 + Math.min(vel / 20, 1.5);

    if (time - avoidT > 0.3) { avoidT = time; refreshAvoid(); }

    // émission
    for (var e = 0; e < emitters.length; e++) {
      var em = emitters[e];
      if (!em.live()) continue;
      em.acc += em.rate * q * dt;
      while (em.acc >= 1) { em.acc -= 1; var p = em.at(); spawnSmoke(p.x, p.y); }
    }
    while (dust.length < MAX_DUST * q) spawnDust();

    var rect = inHero ? canvas.getBoundingClientRect() : null, ox = rect ? rect.left : 0, oy = rect ? rect.top : 0;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = 'lighter';

    // fumée
    for (var i = smoke.length - 1; i >= 0; i--) {
      var s = smoke[i];
      s.age += dt;
      var k = s.age / s.life;
      if (k >= 1) { smoke.splice(i, 1); continue; }
      s.y += -s.rise * dt - dy * FX.scrollCoupling;
      s.x0 += (dy * 0.02) * (s.ph > 3.14 ? 1 : -1);  // léger écart latéral au défilement
      s.x = s.x0 + Math.sin(s.age * s.freq * 2 + s.ph) * s.amp * Math.min(1, k * 3) * sway;
      var alpha = s.a * Math.min(1, k / s.fadeIn) * (1 - k) * (1 - k);
      if (avoided(s.x, s.y)) alpha *= 0.15;
      if (alpha < 0.004) continue;
      var r = s.r0 + (s.r1 - s.r0) * Math.sqrt(k);
      var ang = s.rot + Math.cos(s.age * s.freq * 2 + s.ph) * 0.35;
      var c = Math.cos(ang) * DPR, sn = Math.sin(ang) * DPR;
      ctx.setTransform(c, sn, -sn * s.stretch, c * s.stretch, (s.x - ox) * DPR, (s.y - oy) * DPR);
      ctx.globalAlpha = alpha;
      ctx.drawImage(SMOKE, -r, -r, r * 2, r * 2);
    }

    // poussière d'or
    var now = performance.now();
    for (var a = attractors.length - 1; a >= 0; a--) if (attractors[a].until < now || !attractors[a].el.isConnected) attractors.splice(a, 1);
    var at = [];
    for (var b = 0; b < attractors.length; b++) {
      var ar = attractors[b].el.getBoundingClientRect();
      if (ar.bottom < 0 || ar.top > H) continue;
      at.push({ x: ar.left + ar.width / 2, y: ar.top + ar.height / 2, R: Math.max(ar.width, ar.height) * attractors[b].ring, s: attractors[b].strength * Math.min(1, (now - attractors[b].born) / 600) });
    }
    ctx.globalCompositeOperation = 'lighter';
    for (var j = dust.length - 1; j >= 0; j--) {
      var d = dust[j];
      d.age += dt;
      var fx = 0, fy = 0;
      for (var m = 0; m < at.length; m++) {
        var A = at[m], ddx = A.x - d.x, ddy = A.y - d.y, dist = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
        if (dist > A.R * 3.2) continue;
        var pull = (dist - A.R) / dist * 2.2 * A.s;           // vers l'anneau, pas vers le centre
        fx += ddx * pull + (-ddy / dist) * 26 * A.s;          // + rotation : un halo qui tourne
        fy += ddy * pull + (ddx / dist) * 26 * A.s;
      }
      d.vx += (fx - d.vx * 0.9) * dt; d.vy += (fy - d.vy * 0.9 - 4) * dt;
      d.x += d.vx * dt; d.y += d.vy * dt - dy * 0.6;
      if (d.y < -20) { d.y = H + 10; d.x = Math.random() * W; }
      else if (d.y > H + 20) { d.y = -10; d.x = Math.random() * W; }
      if (d.x < -20) d.x = W + 10; else if (d.x > W + 20) d.x = -10;
      if (j >= MAX_DUST * q * 1.25) { dust.splice(j, 1); continue; }
      var tw = 0.45 + 0.55 * Math.sin(d.age * d.tw * 3 + d.ph);
      var al = FX.dustAlpha * d.a * tw * Math.min(1, d.age / 0.8);
      if (avoided(d.x, d.y)) al *= 0.1;
      if (al < 0.02) continue;
      var rr = d.r * 3.2;
      ctx.setTransform(DPR, 0, 0, DPR, (d.x - ox) * DPR, (d.y - oy) * DPR);
      ctx.globalAlpha = al;
      ctx.drawImage(DUST, -rr, -rr, rr * 2, rr * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // cadence adaptative
    var cost = performance.now() - t0;
    costAcc += cost; fpsAcc += 1 / dt; fpsN++;
    if (fpsN >= 45) {
      var fps = fpsAcc / fpsN, ms = costAcc / fpsN;
      T.fx.stats = { ms: +ms.toFixed(2), fps: Math.round(fps), q: +q.toFixed(2), smoke: smoke.length, dust: dust.length };
      fpsAcc = fpsN = costAcc = 0;
      if (fps < FX.fpsLow) { lowFor++; highFor = 0; } else if (fps > 55) { highFor++; lowFor = 0; } else { lowFor = highFor = 0; }
      if (lowFor >= 2) {
        lowFor = 0;
        if (q > 0.3) q = Math.max(0.25, q * 0.6);
        else if (fps < FX.fpsCut) { stop(); html.classList.add('fx-cut'); canvas.remove(); }
      }
      if (highFor >= 3 && q < 1) { highFor = 0; q = Math.min(1, q * 1.25); }
    }
  }

  function start() {
    if (running || document.hidden || !started) return;
    running = true; lastY = scrollY;
    gsap.ticker.add(frame);
  }
  function stop() { if (!running) return; running = false; gsap.ticker.remove(frame); }
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); else start(); });
  // Accueil : la fumée attend la fin de l'intro (elle en est la suite)
  if (!started) document.addEventListener('intro:done', function () { started = true; start(); }, { once: true });

  T.fx.on = true;
  T.fx.setQuality = function (v) { q = Math.max(0.25, Math.min(1, v)); };  // tests / réglage manuel
  /* Mesure : calcule n images d'affilée (60 i/s simulées) et renvoie le coût
     moyen d'une image en ms — indépendant de la cadence réelle de l'écran. */
  T.fx.bench = function (n) {
    n = n || 300;
    var saveQ = q, t0 = performance.now();
    for (var i = 0; i < n; i++) frame(i / 60, 1000 / 60);
    var ms = (performance.now() - t0) / n;
    q = saveQ;
    return { msPerFrame: +ms.toFixed(3), smoke: smoke.length, dust: dust.length, tier: tier, dpr: DPR };
  };
  start();
  }

  /* Un point de l'écran utilisable comme attracteur (même interface qu'un élément) */
  function point(fx, fy, w) {
    return { isConnected: true, getBoundingClientRect: function () {
      var x = innerWidth * fx, y = innerHeight * fy, s = Math.min(innerWidth, innerHeight) * w;
      return { left: x - s / 2, top: y - s / 2, width: s, height: s, right: x + s / 2, bottom: y + s / 2 };
    } };
  }

  /* =================================================================
     2. Halo « aura » des cartes produit + poussière qui s'y regroupe
     Le halo lui-même est en CSS (survol, focus clavier, .is-aura) : il
     fonctionne même sans canvas. La carte reste un simple lien.
     ================================================================= */
  function mediaOf(card) { return card.querySelector('.p-card__media'); }
  function auraOn(card) {
    if (card._fxAura) return; card._fxAura = true;
    // Lot 4 : plus de poussière qui se regroupe sur la carte survolée
    void mediaOf;
  }
  function auraOff(card) {
    if (!card._fxAura) return; card._fxAura = false;
    var m = mediaOf(card); if (m) T.fx.release(m);
  }
  function cardFrom(e) { return e.target && e.target.closest ? e.target.closest('.p-card') : null; }
  document.addEventListener('pointerover', function (e) { var c = cardFrom(e); if (c && e.pointerType !== 'touch') auraOn(c); });
  document.addEventListener('pointerout', function (e) {
    var c = cardFrom(e); if (!c || (e.relatedTarget && c.contains(e.relatedTarget))) return;
    if (!c.contains(document.activeElement)) auraOff(c);
  });
  document.addEventListener('focusin', function (e) { var c = cardFrom(e); if (c) auraOn(c); });
  document.addEventListener('focusout', function (e) { var c = cardFrom(e); if (c && !(e.relatedTarget && c.contains(e.relatedTarget))) auraOff(c); });

  // Écrans tactiles (pas de survol) : le halo s'allume sur la carte centrée
  // Lot 4 : halo de la carte centrée sur mobile désactivé (effet répétitif)
  var centerIO = false && !window.matchMedia('(hover: hover)').matches && 'IntersectionObserver' in window
    ? new IntersectionObserver(function (es) {
        es.forEach(function (e) {
          e.target.classList.toggle('is-aura', e.isIntersecting);
          if (e.isIntersecting) auraOn(e.target); else auraOff(e.target);
        });
      }, { rootMargin: '-44% 0px -44% 0px' })
    : null;

  /* =================================================================
     3. Fiche parfum : les notes se lèvent comme des couches de fumée
     ================================================================= */
  function pyramid(dl) {
    if (dl._fx) return; dl._fx = true;
    if (reduce || !window.gsap || !window.ScrollTrigger) return;
    var rows = dl.querySelectorAll('.pyr__row');
    gsap.set(rows, { autoAlpha: 0, y: 24, filter: 'blur(8px)' });
    window.ScrollTrigger.create({ trigger: dl, start: 'top 88%', once: true, onEnter: function () {
      dl.classList.add('is-risen');
      gsap.to(rows, { autoAlpha: 1, y: 0, filter: 'blur(0px)', duration: 1.2, ease: 'power2.out', stagger: 0.5, clearProps: 'filter' });
      if (T.fx.on) T.fx.attract(dl, { ring: 0.55, strength: 0.6, duration: 3, seed: 8 });
    } });
  }
  // Le flacon de la fiche : la poussière s'y regroupe une fois, à son arrivée
  function gatherOnce(el, o) {
    if (el._fxGather || !('IntersectionObserver' in window)) return; el._fxGather = true;
    var io = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return;
      io.disconnect();
      if (T.fx.on) T.fx.attract(el, o);
    }, { threshold: 0.35 });
    io.observe(el);
  }

  /* Le contenu des pages est rendu en JS : on décore ce qui apparaît */
  function scan() {
    if (centerIO) document.querySelectorAll('.p-card:not([data-fx])').forEach(function (c) { c.setAttribute('data-fx', ''); centerIO.observe(c); });
    document.querySelectorAll('.pyr').forEach(pyramid);
    var main = document.querySelector('.pd__main');
    if (main) gatherOnce(main, { ring: 0.48, strength: 1, duration: 3.5, seed: mobile ? 10 : 26 });
    var star = document.querySelector('#bento .p-card__media, .bento .p-card__media');
    if (star) gatherOnce(star, { ring: 0.5, strength: 0.9, duration: 3, seed: mobile ? 8 : 18 });
  }
  var mt;
  new MutationObserver(function () { clearTimeout(mt); mt = setTimeout(scan, 120); }).observe(document.getElementById('main') || document.body, { childList: true, subtree: true });
  scan();

  // Accueil : à l'arrivée sur le hero, la poussière se rassemble autour du flacon
  // Lot 2 : désactivé avec la poussière du hero
  if (home && false) {
    var heroGather = function () { if (T.fx.on) T.fx.attract(point(mobile ? 0.5 : 0.74, mobile ? 0.3 : 0.52, 0.22), { ring: 0.6, strength: 1, duration: 3.2, seed: mobile ? 10 : 30 }); };
    document.addEventListener('intro:done', heroGather, { once: true });
    if (!html.classList.contains('intro-on')) document.addEventListener('loader:done', heroGather, { once: true });
  }

  /* =================================================================
     4. Motifs tissés (originaux) : filets tracés, coutures de section
     Quatre motifs géométriques dessinés pour AURA — losanges, chevrons,
     zigzag, triangles emboîtés — inspirés de la géométrie générale des
     tissus d'Afrique de l'Ouest, sans reprendre aucun motif existant ni
     aucun symbole. Trait d'1 px à l'écran (vector-effect), or uniquement.
     ================================================================= */
  var MOTIFS = {
    // losanges enchaînés au centre d'un filet
    losanges: function (w) {
      var d = 'M0 8 H' + (w / 2 - 30), x = w / 2 - 30;
      for (var i = 0; i < 5; i++) { d += ' L' + (x + 6) + ' 2 L' + (x + 12) + ' 8 L' + (x + 6) + ' 14 L' + x + ' 8 M' + (x + 12) + ' 8'; x += 12; }
      return d + ' H' + w;
    },
    // chevrons pointés vers la droite, comme une trame
    chevrons: function (w) {
      var d = 'M0 8 H' + w;
      for (var x = 8; x < w - 8; x += 16) d += ' M' + x + ' 3 L' + (x + 5) + ' 8 L' + x + ' 13';
      return d;
    },
    // zigzag serré, double
    zigzag: function (w) {
      var d = 'M0 5', e = ' M0 11';
      for (var x = 0; x <= w; x += 8) { d += ' L' + x + ' ' + (x % 16 ? 1 : 5); e += ' L' + x + ' ' + (x % 16 ? 15 : 11); }
      return d + e;
    },
    // triangles emboîtés, un sur deux
    triangles: function (w) {
      var d = 'M0 14 H' + w;
      for (var x = 4; x < w - 16; x += 24) d += ' M' + x + ' 14 L' + (x + 8) + ' 2 L' + (x + 16) + ' 14 M' + (x + 4) + ' 14 L' + (x + 8) + ' 7 L' + (x + 12) + ' 14';
      return d;
    }
  };
  var MOTIF_NAMES = ['losanges', 'chevrons', 'zigzag', 'triangles'];
  T.fx.motifs = MOTIFS;
  function rule(name, w) {
    return '<svg class="fx-rule fx-rule--' + name + '" viewBox="0 0 ' + w + ' 16" width="' + w + '" height="16" aria-hidden="true" focusable="false">' +
      '<path d="' + MOTIFS[name](w) + '" pathLength="1" vector-effect="non-scaling-stroke"/></svg>';
  }
  var canDraw = !reduce && window.gsap && window.ScrollTrigger;

  // Filets autour des grands titres : ils se tracent au défilement
  function rules() {
    var heads = document.querySelectorAll('.sec-head .title, .page-head h1, .ritual h2, #t-visit');
    heads.forEach(function (h, i) {
      if (h._fxRule || h.closest('form')) return; h._fxRule = true; added++;
      var w = mobile ? 120 : 200, name = MOTIF_NAMES[i % 4];
      h.insertAdjacentHTML('afterend', rule(name, w));
      var svg = h.nextElementSibling, path = svg.querySelector('path');
      if (!canDraw) return;            // mouvement réduit : affiché tracé d'emblée (CSS)
      svg.classList.add('is-drawing');
      gsap.fromTo(path, { strokeDashoffset: 1 }, { strokeDashoffset: 0, ease: 'none',
        scrollTrigger: { trigger: h, start: 'top 92%', end: 'top 55%', scrub: 0.6 } });
    });
  }

  // Coutures de section : un voile à motif se déplie puis s'efface, une fois
  // par section (0,7 s). Il passe SOUS le contenu (z-index -1 dans la section).
  function seams() {
    if (!canDraw || mobile) return;
    document.querySelectorAll('main > .section:not(.letter), main > .ritual').forEach(function (sec, i) {
      if (sec._fxSeam || sec.querySelector('form')) return; sec._fxSeam = true; added++;
      var name = MOTIF_NAMES[(i + 1) % 4], id = 'fxp' + i;
      sec.classList.add('fx-sewn');
      sec.insertAdjacentHTML('afterbegin',
        '<div class="fx-veil" aria-hidden="true"><svg width="100%" height="100%" focusable="false"><defs><pattern id="' + id + '" width="48" height="16" patternUnits="userSpaceOnUse">' +
        '<path d="' + MOTIFS[name](48) + '" vector-effect="non-scaling-stroke"/></pattern></defs><rect width="100%" height="100%" fill="url(#' + id + ')"/></svg></div>' +
        '<div class="fx-seam" aria-hidden="true">' + rule(name, 480) + '</div>');
      var veil = sec.firstElementChild, seam = veil.nextElementSibling;
      gsap.set(veil, { clipPath: 'inset(0 0 100% 0)', opacity: 1 });
      gsap.set(seam, { clipPath: 'inset(0 50% 0 50%)' });
      window.ScrollTrigger.create({ trigger: sec, start: 'top 82%', once: true, onEnter: function () {
        gsap.timeline()
          .to(seam, { clipPath: 'inset(0 0% 0 0%)', duration: 0.45, ease: 'power2.out' }, 0)
          .to(veil, { clipPath: 'inset(0 0 0% 0)', duration: 0.4, ease: 'power2.out' }, 0)
          .to(veil, { opacity: 0, duration: 0.35, ease: 'power1.in', onComplete: function () { veil.remove(); } }, 0.4);
      } });
    });
  }

  var added = 0;
  function decorate() { added = 0; rules(); seams(); return added; }
  decorate();
  // les titres rendus plus tard (fiche, journal…) sont décorés à leur arrivée
  new MutationObserver(function () { clearTimeout(decorate._t); decorate._t = setTimeout(function () { if (decorate() && window.ScrollTrigger) window.ScrollTrigger.refresh(); }, 200); })
    .observe(document.getElementById('main') || document.body, { childList: true, subtree: true });
})();
