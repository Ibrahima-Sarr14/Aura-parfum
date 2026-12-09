/* =========================================================================
   hero3d.js — Scène 3D en temps réel du hero de l'accueil (« signature scent »).

   Flacon procédural (aucun fichier de modèle) :
     - corps en verre bronze foncé, profil tourné à épaules arrondies ;
     - liquide ambré à l'intérieur, légèrement lumineux ;
     - col doré ; bouchon en cristal taillé à facettes ;
     - aucun texte ni logo.
   Lumière : environnement peint sur un canvas (PMREMGenerator), contre-jour
   or, lumière froide douce de face, tone mapping ACES.

   Règles : un seul renderer, pixel ratio ≤ 1,5, boucle arrêtée quand le hero
   est hors écran ou l'onglet caché, ressources libérées par destroy().
   Mobile : matériaux simplifiés (MeshStandard), antialias coupé.
   Couleurs lues dans les jetons CSS (--gold, --gold-hi, --bronze, --amber).
   Dépend de assets/vendor/three-aura.min.js (window.AURA_THREE, r187).
   Chargé à la demande par home.js (HERO_MODE = 'webgl').
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA = window.AURA || {};
  var THREE = window.AURA_THREE;

  /* ======================= Réglages (ajustables) ======================= */
  var CFG = {
    dprMax: 1.5,
    fov: 28,
    fill: 0.6,            // part de la hauteur du cadre occupée par le flacon
    spin: 0.22,           // rotation propre (radians / seconde)
    floatAmp: 0.06,       // flottaison (unités de scène)
    floatSpeed: 0.8
  };

  function webglOK() {
    try {
      var c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch (e) { return false; }
  }

  /* Environnement peint : studio sombre, une grande boîte à lumière dorée
     derrière, une boîte froide en face, une ligne d'horizon chaude. Les
     reflets du verre, de l'or et du cristal viennent de là. */
  function paintEnv(gold, goldHi) {
    var W = 1024, H = 512;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1b1610'); sky.addColorStop(0.5, '#0c0a08'); sky.addColorStop(1, '#050403');
    g.fillStyle = sky; g.fillRect(0, 0, W, H);
    function box(x, y, w, h, color, blur) {
      g.save(); g.filter = 'blur(' + blur + 'px)'; g.fillStyle = color; g.fillRect(x, y, w, h); g.restore();
    }
    // horizon chaud
    var hz = g.createLinearGradient(0, H * 0.46, 0, H * 0.56);
    hz.addColorStop(0, 'rgba(0,0,0,0)'); hz.addColorStop(0.5, goldHi); hz.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = 0.35; g.fillStyle = hz; g.fillRect(0, H * 0.46, W, H * 0.1); g.globalAlpha = 1;
    box(W * 0.70, H * 0.18, W * 0.10, H * 0.46, goldHi, 18);     // contre-jour doré (derrière)
    box(W * 0.62, H * 0.30, W * 0.04, H * 0.30, gold, 10);
    box(W * 0.20, H * 0.24, W * 0.07, H * 0.34, '#dfe6f2', 16);   // lumière froide (face)
    box(W * 0.40, H * 0.06, W * 0.22, H * 0.06, '#f4efe6', 12);   // plafond
    // petites sources vives : chaque facette du cristal en attrape une (éclats)
    for (var k = 0; k < 18; k++) {
      var x = (k * 0.137 + 0.03) % 1, y = 0.12 + ((k * 0.311) % 0.5);
      box(W * x, H * y, 10 + (k % 3) * 6, 10 + (k % 2) * 8, k % 4 ? '#fff8ea' : goldHi, 3);
    }
    var t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* Environnement clair réservé au bouchon : un studio lumineux semé de
     petites sources. Chaque facette du cristal en renvoie une : il étincelle
     au lieu de refléter le noir de la scène. */
  function paintGemEnv(goldHi) {
    var W = 512, H = 256;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    var bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#d9d4cc'); bg.addColorStop(0.5, '#8e877c'); bg.addColorStop(1, '#2a2622');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    for (var k = 0; k < 40; k++) {
      var x = (k * 0.173 + 0.05) % 1, y = 0.05 + ((k * 0.389) % 0.6);
      g.fillStyle = k % 5 ? '#ffffff' : goldHi;
      g.fillRect(W * x, H * y, 4 + (k % 3) * 4, 3 + (k % 2) * 5);
    }
    g.fillStyle = '#202020'; for (var m = 0; m < 10; m++) g.fillRect(W * ((m * 0.29) % 1), H * (0.3 + (m % 3) * 0.12), 30, 8);
    var t = new THREE.CanvasTexture(c);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* Profil du flacon (rayon, hauteur) : base biseautée, flancs droits,
     épaules arrondies (courbe de Bézier), col court. */
  function bottleProfile() {
    var P = THREE.Vector2, pts = [];
    pts.push(new P(0, -1.2), new P(0.66, -1.2), new P(0.73, -1.17), new P(0.76, -1.1));
    pts.push(new P(0.76, 0.32));
    // épaule : Bézier quadratique de (0.76, 0.32) à (0.25, 0.9), contrôle (0.76, 0.86)
    for (var i = 1; i <= 14; i++) {
      var t = i / 14, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, c = t * t;
      pts.push(new P(a * 0.76 + b * 0.76 + c * 0.25, a * 0.32 + b * 0.86 + c * 0.9));
    }
    pts.push(new P(0.22, 0.95), new P(0.22, 1.12), new P(0, 1.12));
    return pts;
  }
  function liquidProfile(top) {
    var P = THREE.Vector2;
    return [new P(0, -1.07), new P(0.62, -1.07), new P(0.67, -1.02), new P(0.67, top), new P(0, top)];
  }

  function mount(slot, opts) {
    opts = opts || {};
    if (!THREE || !webglOK() || !slot) return null;
    if (T.hero3d.ctl) return T.hero3d.ctl;                   // un seul renderer
    var small = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
    var css = getComputedStyle(document.documentElement);
    function tok(n, f) { return css.getPropertyValue(n).trim() || f; }
    var GOLD = tok('--gold', '#c9a24b'), GOLD_HI = tok('--gold-hi', GOLD);
    var BRONZE = tok('--bronze', '#6e4a26'), AMBER = tok('--amber', '#c77a1e');

    var canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: !small, powerPreference: 'high-performance' });
    } catch (e) { return null; }
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    var scene = new THREE.Scene();
    var pmrem = new THREE.PMREMGenerator(renderer);
    var envSrc = paintEnv(GOLD, GOLD_HI);
    var envRT = pmrem.fromEquirectangular(envSrc);
    scene.environment = envRT.texture;
    var gemSrc = paintGemEnv(GOLD_HI);
    var gemRT = pmrem.fromEquirectangular(gemSrc);
    envSrc.dispose(); gemSrc.dispose(); pmrem.dispose();

    // Contre-jour chaud (or) + lumière froide douce de face
    var back = new THREE.DirectionalLight(GOLD_HI, 4.5); back.position.set(2.5, 2.5, -4); scene.add(back);
    var front = new THREE.DirectionalLight(0xdfe8ff, 1.1); front.position.set(-2.5, 1.5, 6); scene.add(front);
    var spark = new THREE.DirectionalLight(0xffffff, 1.4); spark.position.set(0.5, 6, 3); scene.add(spark);   // éclat sur la couronne
    scene.add(new THREE.AmbientLight(0xffffff, 0.05));

    /* --- Matériaux --- */
    /* Verre bronze foncé : transparent à fort vernis (les reflets dessinent le
       volume, le jus se voit au travers). La transmission physique a été
       écartée : sur le fond transparent de la page, elle blanchit le verre. */
    var glass = small
      ? new THREE.MeshStandardMaterial({ color: new THREE.Color(BRONZE), metalness: 0.2, roughness: 0.06,
          transparent: true, opacity: 0.42, envMapIntensity: 1.8, depthWrite: false })
      : new THREE.MeshPhysicalMaterial({ color: new THREE.Color(BRONZE), metalness: 0.1, roughness: 0.04,
          transparent: true, opacity: 0.38, depthWrite: false, ior: 1.5, specularIntensity: 1,
          clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 2.2, side: THREE.DoubleSide });
    var liquid = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(AMBER), roughness: 0.12, metalness: 0,
      clearcoat: 1, clearcoatRoughness: 0.05, emissive: new THREE.Color(AMBER), emissiveIntensity: 0.4, envMapIntensity: 0.8 });
    var gold = new THREE.MeshStandardMaterial({ color: new THREE.Color(GOLD), metalness: 1, roughness: 0.25, envMapIntensity: 1.5 });
    // Cristal : facettes nettes (flatShading) qui renvoient chacune un éclat de l'environnement
    var crystal = small
      ? new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.02, envMap: gemRT.texture,
          envMapIntensity: 1.3, flatShading: true })
      : new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.9, roughness: 0.02, envMap: gemRT.texture,
          clearcoat: 1, clearcoatRoughness: 0, iridescence: 0.7, iridescenceIOR: 1.9, iridescenceThicknessRange: [200, 700],
          envMapIntensity: 1.4, flatShading: true });

    /* --- Flacon --- */
    var bottle = new THREE.Group();
    var body = new THREE.Mesh(new THREE.LatheGeometry(bottleProfile(), small ? 48 : 96), glass);
    var juice = new THREE.Mesh(new THREE.LatheGeometry(liquidProfile(0.18), small ? 32 : 64), liquid);
    // ménisque : fine ligne lumineuse à la surface du jus
    var meniscus = new THREE.Mesh(new THREE.TorusGeometry(0.665, 0.007, 6, small ? 48 : 96),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(GOLD_HI) }));
    meniscus.rotation.x = Math.PI / 2; meniscus.position.y = 0.18;
    bottle.add(juice, meniscus, body);

    var collar = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.16, 48), gold);
    collar.position.y = 1.12 + 0.06;
    var lip = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.03, 48), gold);
    lip.position.y = 1.12 + 0.145;
    bottle.add(collar, lip);

    // Bouchon : cristal taillé (couronne + pavillon, 8 facettes), pointe vers le col
    var capY = 1.12 + 0.16 + 0.3;
    var cap = new THREE.Group();
    var crown = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.42, 0.2, 8, 1), crystal);
    crown.position.y = 0.1;
    var pavilion = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.03, 0.34, 8, 1), crystal);
    pavilion.position.y = -0.17;
    cap.add(crown, pavilion);
    cap.position.y = capY;
    cap.rotation.y = Math.PI / 8;
    bottle.add(cap);

    var BOT = -1.2, TOP = capY + 0.2, MID = (BOT + TOP) / 2, HGT = TOP - BOT;
    bottle.position.y = -MID;
    var rig = new THREE.Group();      // la flottaison et la parallaxe bougent le « rig », la rotation le flacon
    rig.add(bottle);
    scene.add(rig);

    var camera = new THREE.PerspectiveCamera(CFG.fov, 1, 0.1, 100);
    function frameCamera(aspect) {
      // la hauteur visible à z = 0 vaut HGT / fill ; en cadre étroit, c'est la largeur qui limite
      var vh = HGT / CFG.fill;
      var need = Math.max(vh, (1.9 / CFG.fill) / aspect);
      camera.position.set(0, 0.05, (need / 2) / Math.tan(THREE.MathUtils.degToRad(CFG.fov / 2)));
      camera.lookAt(0, 0, 0);
    }

    slot.appendChild(canvas);

    var running = false, visible = true, onScreen = true, dead = false, t0 = performance.now(), last = t0;
    function size() {
      var r = slot.getBoundingClientRect();
      var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, CFG.dprMax));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      frameCamera(camera.aspect);
    }

    function tick(now) {
      var dt = Math.min(0.05, (now - last) / 1000); last = now;
      var t = (now - t0) / 1000;
      bottle.rotation.y += CFG.spin * dt;
      rig.position.y = Math.sin(t * CFG.floatSpeed) * CFG.floatAmp;
      rig.rotation.z = Math.sin(t * 0.5) * 0.025;
      renderer.render(scene, camera);
    }
    function setRun() {
      var want = visible && onScreen && !dead;
      if (want === running) return;
      running = want;
      last = performance.now();
      renderer.setAnimationLoop(want ? tick : null);
    }

    var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (e) {
      onScreen = e[0].isIntersecting; setRun();
    }) : null;
    if (io) io.observe(slot);
    function onVis() { visible = document.visibilityState !== 'hidden'; setRun(); }
    document.addEventListener('visibilitychange', onVis);
    var ro = window.ResizeObserver ? new ResizeObserver(size) : null;
    if (ro) ro.observe(slot); else addEventListener('resize', size, { passive: true });

    function destroy() {
      if (dead) return; dead = true;
      renderer.setAnimationLoop(null);
      if (io) io.disconnect();
      if (ro) ro.disconnect(); else removeEventListener('resize', size);
      document.removeEventListener('visibilitychange', onVis);
      scene.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
      });
      envRT.dispose(); gemRT.dispose();
      renderer.dispose();
      if (renderer.forceContextLoss) renderer.forceContextLoss();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      slot.classList.remove('is-ready');
      T.hero3d.ctl = null;
    }
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); destroy(); });

    size();
    if (renderer.compile) renderer.compile(scene, camera);
    renderer.render(scene, camera);
    onVis();
    setRun();
    // Fondu d'apparition une fois la première image prête (le texte est déjà là)
    requestAnimationFrame(function () { slot.classList.add('is-ready'); });

    T.hero3d.ctl = {
      renderer: renderer, scene: scene, camera: camera, bottle: bottle, rig: rig, small: small,
      // coût moyen d'une image (ms), pour les réglages en console : AURA.hero3d.ctl.bench(60)
      bench: function (n) {
        n = n || 60; var a = performance.now();
        for (var i = 0; i < n; i++) tick(last + 16.7);
        renderer.getContext().finish();
        return +((performance.now() - a) / n).toFixed(2);
      },
      destroy: destroy
    };
    return T.hero3d.ctl;
  }

  T.hero3d = { mount: mount, ctl: null, cfg: CFG };
})();
