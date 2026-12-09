/* =========================================================================
   bottle3d.js — Le flacon 3D de l'intro de l'accueil (Three.js).

   Modèle : flacon « Liquid Brun » (photo fournie le 2026-12-09) —
   corps octogonal effilé en laque brune brillante, plaque d'épaule et
   socle en or, col doré à deux bagues, bouchon octogonal en résine
   ambrée, pierre carrée sertie d'or et inscription dorée AURA PARFUM.
   Il occupe la même boîte que le SVG de l'intro (viewBox 200 × 360).

   - Chargé à la demande par home.js, seulement si l'intro joue et que
     l'appareil s'y prête (WebGL, pas d'économie de données, mémoire ≥ 4 Go).
   - Rendu à la demande : une image quand le défilement ou la souris change
     quelque chose, jamais de boucle continue.
   - Le SVG reste dans la page (invisible) : flacon de secours.
   - Couleurs lues dans les jetons CSS (--gold, --gold-hi, --gold-deep,
     --lacquer, --lacquer-cap) : aucune en dur.
   Dépend de assets/vendor/three-aura.min.js (window.AURA_THREE).
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA = window.AURA || {};
  var THREE = window.AURA_THREE;

  /* Marge autour du flacon dans le canvas (fraction de la boîte du SVG),
     pour que la rotation et l'inclinaison ne soient jamais rognées. */
  var M = 0.45;
  var FOV = 22;
  var LABEL = ['AURA', 'PARFUM'];     // inscription de la face avant (la marque de la boutique)
  var SZ = 0.62;                      // profondeur / largeur des pièces octogonales

  function py(sy) { return (180 - sy) / 100; }      // SVG → monde (1 unité = 100 px du SVG)

  function webglOK() {
    try {
      var c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch (e) { return false; }
  }

  /* Prisme octogonal, face plate vers l'avant, aplati en profondeur.
     rTop / rBot : demi-largeur en haut / en bas (le corps s'élargit vers le bas). */
  function octa(rTop, rBot, h) {
    var k = 1 / Math.cos(Math.PI / 8);               // demi-largeur → rayon du sommet
    var g = new THREE.CylinderGeometry(rTop * k, rBot * k, h, 8, 1, false, Math.PI / 8);
    g.scale(1, 1, SZ);
    g.computeVertexNormals();
    return g;
  }

  /* Inscription dorée dessinée sur un canvas (transparent autour des lettres) */
  function labelTexture(lines, color, small) {
    var W = small ? 384 : 512, H = Math.round(W * 0.5);
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d');
    g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    var fs = Math.round(H * 0.34);
    g.font = '600 ' + fs + 'px "Hanken Grotesk", Arial, sans-serif';
    if ('letterSpacing' in g) g.letterSpacing = Math.round(fs * 0.08) + 'px';
    g.fillText(lines[0], W / 2, H * 0.3);
    if (lines[1]) g.fillText(lines[1], W / 2, H * 0.7);
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Monte le flacon dans `host` (.intro__bottle). Renvoie une promesse du contrôleur :
   *   update({ turn, press })  — rotation (radians) et pression du bouchon (0 → 1)
   *   nozzle()                 — point de sortie de la brume, en coordonnées d'écran
   *   destroy()                — libère le contexte WebGL
   */
  function mount(host, opts) {
    opts = opts || {};
    if (!THREE || !webglOK()) return Promise.reject(new Error('WebGL indisponible'));
    var small = !!opts.small;
    var css = getComputedStyle(document.documentElement);
    function tok(n, f) { return css.getPropertyValue(n).trim() || f; }
    var GOLD = tok('--gold', 'goldenrod'), GOLD_HI = tok('--gold-hi', GOLD), GOLD_DEEP = tok('--gold-deep', GOLD);
    var LACQUER = tok('--lacquer', 'saddlebrown'), LACQUER_CAP = tok('--lacquer-cap', LACQUER);

    var canvas = document.createElement('canvas');
    canvas.className = 'intro__bottle3d';
    canvas.setAttribute('aria-hidden', 'true');

    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    } catch (e) { return Promise.reject(e); }
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;

    var scene = new THREE.Scene();
    var pmrem = new THREE.PMREMGenerator(renderer);
    var envRT = pmrem.fromScene(new THREE.RoomEnvironment(), 0.03);
    scene.environment = envRT.texture;
    pmrem.dispose();

    // Lumière chaude de côté (le modelé des facettes) + contre-jour doré sur les arêtes
    var key = new THREE.DirectionalLight(GOLD_HI, 1.6); key.position.set(4, 3, 4); scene.add(key);
    var rim = new THREE.DirectionalLight(GOLD, 2.6); rim.position.set(-5, 2, -3); scene.add(rim);
    scene.add(new THREE.AmbientLight(0xffffff, 0.06));

    /* --- Matériaux --- */
    var gold = new THREE.MeshStandardMaterial({ color: new THREE.Color(GOLD), metalness: 1, roughness: 0.14, envMapIntensity: 1.6 });
    var goldDark = new THREE.MeshStandardMaterial({ color: new THREE.Color(GOLD_DEEP), metalness: 1, roughness: 0.28, envMapIntensity: 1.3 });
    var gem = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(GOLD_HI), metalness: 0.6, roughness: 0.02,
      clearcoat: 1, clearcoatRoughness: 0, envMapIntensity: 2.4, flatShading: true });
    // Laque : brun profond, vernis épais (clearcoat) qui prend les reflets en longues bandes
    var lacquer = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(LACQUER), metalness: 0, roughness: 0.4,
      clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 0.45, flatShading: true });
    var resin = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(LACQUER_CAP), metalness: 0, roughness: 0.3,
      clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.7, flatShading: true });

    /* --- Géométrie (proportions de la photo, dans la boîte du SVG) --- */
    var bottle = new THREE.Group();

    // Corps : de y 105 à 339 (SVG), 1,12 de large en haut, 1,36 en bas
    var bTop = 105, bBot = 339, rT = 0.56, rB = 0.68, bodyH = (bBot - bTop) / 100;
    var body = new THREE.Mesh(octa(rT, rB, bodyH), lacquer);
    body.position.y = py((bTop + bBot) / 2);
    bottle.add(body);

    // Socle doré (légère surépaisseur) et plaque d'épaule en or sombre
    var base = new THREE.Mesh(octa(rB + 0.015, rB + 0.025, 0.19), gold);
    base.position.y = py(348.5);
    bottle.add(base);
    var plate = new THREE.Mesh(octa(rT + 0.01, rT + 0.02, 0.12), goldDark);
    plate.position.y = py(99);
    bottle.add(plate);

    // Col : deux bagues d'or poli
    var ring1 = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.35, 0.16, 40), gold);
    ring1.position.y = py(85);
    var ring2 = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.09, 40), gold);
    ring2.position.y = py(73);
    bottle.add(ring1, ring2);

    // Bouchon : octogone en résine, arêtes du haut chanfreinées ; il s'enfonce quand on vaporise
    var act = new THREE.Group();
    var capH = 0.56, capR = 0.5;
    var cap = new THREE.Mesh(octa(capR, capR - 0.02, capH), resin);
    cap.position.y = py(38);
    var chamfer = new THREE.Mesh(octa(capR - 0.1, capR, 0.1), resin);
    chamfer.position.y = py(38) + capH / 2 + 0.05;
    act.add(cap, chamfer);
    bottle.add(act);

    // Face avant : distance à l'axe et inclinaison (le corps s'effile vers le haut)
    function frontZ(sy) {
      var t = (sy - bTop) / (bBot - bTop);
      return (rT + (rB - rT) * t) * SZ;
    }
    var lean = Math.atan(((rB - rT) * SZ) / bodyH);

    // Pierre carrée sertie : cadre d'or + pierre taillée en pointe de diamant
    var jewel = new THREE.Group();
    var bezel = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.34, 0.05), gold);
    var stone = new THREE.Mesh(new THREE.CylinderGeometry(0, 0.19, 0.08, 4, 1, false, Math.PI / 4), gem);
    stone.rotation.x = Math.PI / 2; stone.position.z = 0.055;
    jewel.add(bezel, stone);
    jewel.position.set(0.3, py(160), frontZ(160) + 0.02);
    jewel.rotation.x = -lean;
    bottle.add(jewel);

    // Inscription dorée (métal)
    var label = new THREE.Mesh(
      new THREE.PlaneGeometry(0.74, 0.37),
      new THREE.MeshStandardMaterial({ map: null, transparent: true, metalness: 0.7, roughness: 0.25, color: 0xffffff,
        emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0.55, envMapIntensity: 1.6 })
    );
    label.position.set(0.27, py(312), frontZ(314) + 0.004);
    label.rotation.x = -lean;
    bottle.add(label);

    scene.add(bottle);

    /* --- Caméra : à z = 0, le cadre du canvas = la boîte du SVG + la marge M --- */
    var viewH = 3.6 * (1 + 2 * M);
    var camera = new THREE.PerspectiveCamera(FOV, 200 / 360, 0.1, 100);
    camera.position.set(0, 0, (viewH / 2) / Math.tan(THREE.MathUtils.degToRad(FOV / 2)));
    camera.lookAt(0, 0, 0);

    host.appendChild(canvas);

    var state = { turn: 0, press: 0 }, tilt = { x: 0, y: 0, tx: 0, ty: 0 }, dirty = true, raf = 0, dead = false;

    function size() {
      var r = canvas.getBoundingClientRect();
      var w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
      // Le flacon grandit (×1,3) au moment de vaporiser : un peu de netteté en réserve
      var dpr = Math.min((window.devicePixelRatio || 1) * (small ? 1 : 1.3), small ? 1.5 : 2.5);
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      dirty = true;
    }

    function pose() {
      bottle.rotation.y = state.turn + tilt.x;
      bottle.rotation.x = 0.1 + tilt.y;           // vu un peu d'en haut : le dessus du bouchon accroche la lumière
      act.position.y = -0.06 * state.press;
    }
    function render() {
      if (dead) return;
      pose();
      renderer.render(scene, camera);
      dirty = false;
    }

    function frame() {
      raf = 0;
      // La souris incline le flacon en douceur ; on ne redessine que pendant le mouvement
      tilt.x += (tilt.tx - tilt.x) * 0.12;
      tilt.y += (tilt.ty - tilt.y) * 0.12;
      var moving = Math.abs(tilt.tx - tilt.x) > 0.0005 || Math.abs(tilt.ty - tilt.y) > 0.0005;
      if (moving || dirty) render();
      if (moving) raf = requestAnimationFrame(frame);
    }
    function schedule() { if (!raf && !dead) raf = requestAnimationFrame(frame); }

    function onPointer(e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      tilt.tx = (e.clientX / innerWidth - 0.5) * 0.35;
      tilt.ty = (e.clientY / innerHeight - 0.5) * 0.16;
      schedule();
    }
    function onResize() { size(); schedule(); }

    // Sortie de la brume : bord gauche du col, sous le bouchon (coordonnées d'écran)
    var spout = new THREE.Vector3();
    function nozzle() {
      pose();
      bottle.updateMatrixWorld(true);
      spout.set(-0.36, py(80), 0.1);
      bottle.localToWorld(spout).project(camera);
      var r = canvas.getBoundingClientRect();
      return { x: r.left + (spout.x + 1) / 2 * r.width, y: r.top + (1 - spout.y) / 2 * r.height };
    }

    var ro = window.ResizeObserver ? new ResizeObserver(onResize) : null;

    function destroy() {
      if (dead) return; dead = true;
      if (raf) cancelAnimationFrame(raf);
      removeEventListener('pointermove', onPointer);
      removeEventListener('resize', onResize);
      if (ro) ro.disconnect();
      scene.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        if (o.material) { if (o.material.map) o.material.map.dispose(); o.material.dispose(); }
      });
      envRT.dispose();
      renderer.dispose();
      if (renderer.forceContextLoss) renderer.forceContextLoss();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }

    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); if (opts.onLost) opts.onLost(); destroy(); });

    // La police de l'inscription d'abord (sinon le canvas prend une police de secours)
    var fontsReady = document.fonts && document.fonts.load
      ? document.fonts.load('600 40px "Hanken Grotesk"').catch(function () {})
      : Promise.resolve();

    return fontsReady.then(function () {
      if (dead) throw new Error('détruit');
      label.material.map = label.material.emissiveMap = labelTexture(LABEL, GOLD, small);
      label.material.needsUpdate = true;
      size();
      if (ro) ro.observe(canvas); else addEventListener('resize', onResize, { passive: true });
      addEventListener('pointermove', onPointer, { passive: true });
      if (renderer.compile) renderer.compile(scene, camera);
      render();
      return {
        canvas: canvas,
        update: function (s) {
          if (s.turn !== state.turn || s.press !== state.press) {
            state.turn = s.turn; state.press = s.press; dirty = true; schedule();
          }
        },
        nozzle: nozzle,
        destroy: destroy
      };
    });
  }

  T.bottle3d = { mount: mount };
})();
