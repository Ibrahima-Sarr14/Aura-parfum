/* =========================================================================
   bottle3d.js — Le flacon AURA en 3D pour l'intro de l'accueil (Three.js).

   Flacon original, même géométrie à angles droits que le logo et que le SVG
   de l'intro (viewBox 200 × 360) : bloc de verre épais, jus ambré doré,
   bande, col et vaporisateur en or poli, étiquette AURA PARFUM.

   - Chargé à la demande par home.js, seulement si l'intro joue et que
     l'appareil s'y prête (WebGL, pas d'économie de données, mémoire ≥ 4 Go).
   - Rendu à la demande : une image quand le défilement ou la souris change
     quelque chose, jamais de boucle continue.
   - Le SVG reste dans la page (invisible) : il sert de secours et de repère
     pour le point de départ de la brume (embout du vaporisateur).
   - Couleurs lues dans les jetons CSS (--gold, --gold-hi) : aucune en dur.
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

  function px(sx) { return (sx - 100) / 100; }      // SVG → monde (1 unité = 100 px du SVG)
  function py(sy) { return (180 - sy) / 100; }

  function webglOK() {
    try {
      var c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch (e) { return false; }
  }

  /* Boîte aux arêtes légèrement adoucies : les reflets accrochent les angles */
  function slab(w, h, d, bevel) {
    var s = new THREE.Shape(), x = w / 2 - bevel, y = h / 2 - bevel;
    s.moveTo(-x, -y); s.lineTo(x, -y); s.lineTo(x, y); s.lineTo(-x, y); s.lineTo(-x, -y);
    var g = new THREE.ExtrudeGeometry(s, {
      depth: Math.max(0.001, d - bevel * 2), bevelEnabled: true,
      bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 1
    });
    g.center();
    return g;
  }

  /* Dégradé vertical du jus (v = 0 en bas, 1 en haut) */
  function juiceTexture(deep, gold, hi) {
    var c = document.createElement('canvas'); c.width = 4; c.height = 256;
    var g = c.getContext('2d'), grd = g.createLinearGradient(0, 0, 0, 256);
    grd.addColorStop(0, hi);          // surface : ligne claire (ménisque)
    grd.addColorStop(0.025, gold);
    grd.addColorStop(0.12, deep);
    grd.addColorStop(0.6, deep);
    grd.addColorStop(0.95, gold);     // fond : la lumière traverse et s'y concentre
    grd.addColorStop(1, gold);
    g.fillStyle = grd; g.fillRect(0, 0, 4, 256);
    // l'ambre reste sombre : on assombrit tout sauf les deux bords
    g.globalCompositeOperation = 'multiply'; g.fillStyle = 'rgba(70,40,4,0.72)'; g.fillRect(0, 8, 4, 236);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* Étiquette dessinée sur un canvas : cadre et lettres à l'or */
  function labelTexture(gold, small) {
    var W = small ? 384 : 512, H = Math.round(W * 92 / 88);
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var g = c.getContext('2d'), k = W / 88;
    g.strokeStyle = gold; g.fillStyle = gold;
    g.lineWidth = 2.2 * k; g.strokeRect(1.5 * k, 1.5 * k, W - 3 * k, H - 3 * k);
    g.lineWidth = 0.8 * k; g.strokeRect(5 * k, 5 * k, W - 10 * k, H - 10 * k);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.font = '500 ' + Math.round(20 * k) + 'px "Bodoni Moda", Didot, Georgia, serif';
    if ('letterSpacing' in g) g.letterSpacing = Math.round(3 * k) + 'px';
    g.fillText('AURA', W / 2, 52 * k);
    g.font = '500 ' + Math.round(7.4 * k) + 'px "Hanken Grotesk", Arial, sans-serif';
    if ('letterSpacing' in g) g.letterSpacing = Math.round(3.6 * k) + 'px';
    g.fillText('PARFUM', W / 2, 70 * k);
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  /**
   * Monte le flacon dans `host` (.intro__bottle). Renvoie une promesse du contrôleur :
   *   update({ turn, press })  — rotation (radians) et pression du vaporisateur (0 → 1)
   *   destroy()                 — libère le contexte WebGL
   */
  function mount(host, opts) {
    opts = opts || {};
    if (!THREE || !webglOK()) return Promise.reject(new Error('WebGL indisponible'));
    var small = !!opts.small;
    var css = getComputedStyle(document.documentElement);
    var GOLD = css.getPropertyValue('--gold').trim() || 'goldenrod';
    var GOLD_HI = css.getPropertyValue('--gold-hi').trim() || GOLD;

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
    renderer.toneMappingExposure = 1.2;

    var scene = new THREE.Scene();
    var pmrem = new THREE.PMREMGenerator(renderer);
    var envRT = pmrem.fromScene(new THREE.RoomEnvironment(), 0.035);
    scene.environment = envRT.texture;
    pmrem.dispose();

    // Lumière de côté (modelé des volumes) + contre-jour doré qui détache les arêtes du noir
    var key = new THREE.DirectionalLight(0xffffff, 1.1); key.position.set(-5, 3, 2.5); scene.add(key);
    var rim = new THREE.DirectionalLight(GOLD_HI, 3.2); rim.position.set(5, 2, -4); scene.add(rim);
    scene.add(new THREE.AmbientLight(0xffffff, 0.05));

    /* --- Matériaux --- */
    var gold = new THREE.MeshStandardMaterial({ color: new THREE.Color(GOLD), metalness: 1, roughness: 0.12, envMapIntensity: 1.6 });
    var GOLD_DEEP = css.getPropertyValue('--gold-deep').trim() || GOLD;
    // Verre : presque incolore, très lisse ; sur fond noir, seuls les reflets le dessinent
    var glass = small
      ? new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.12,
          clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.2, depthWrite: false })
      : new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0, roughness: 0.0, transmission: 1, thickness: 0.35, ior: 1.52,
          clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 0.7, envMapIntensity: 0.75,
          transparent: true, depthWrite: false });
    // Jus : ambre profond en haut, lueur dorée au fond, ligne de surface claire
    // (dégradé peint sur un petit canvas, utilisé en couleur et en lumière propre)
    var jt = juiceTexture(GOLD_DEEP, GOLD, GOLD_HI);
    var juice = new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: jt, emissive: 0xffffff, emissiveMap: jt, emissiveIntensity: 0.3,
      metalness: 0, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 0.35 });

    /* --- Géométrie (cotes du SVG de l'intro) --- */
    var D = 0.9;                                   // profondeur du flacon
    var bottle = new THREE.Group();
    var BW = (178.5 - 21.5) / 100, BH = (340.5 - 94.5) / 100;
    var body = new THREE.Mesh(slab(BW, BH, D, 0.06), glass);
    body.position.set(0, py((94.5 + 340.5) / 2), 0);
    body.renderOrder = 2;
    bottle.add(body);

    var jw = (175 - 25) / 100 - 0.05, jh = (337 - 150) / 100 - 0.03;
    var liquid = new THREE.Mesh(new THREE.BoxGeometry(jw, jh, D - 0.14), juice);
    liquid.position.set(0, py((150 + 337) / 2) - 0.01, 0);
    bottle.add(liquid);

    var band = new THREE.Mesh(slab(BW + 0.03, (136 - 118) / 100, D + 0.03, 0.008), gold);
    band.position.set(0, py(127), 0);
    bottle.add(band);

    var neck = new THREE.Mesh(slab((116 - 84) / 100, (94 - 76) / 100, 0.32, 0.01), glass);
    neck.position.set(0, py(85.5), 0);
    bottle.add(neck);

    var collar = new THREE.Mesh(slab((131.5 - 68.5) / 100, (77.5 - 51.5) / 100, 0.5, 0.02), gold);
    collar.position.set(0, py(64.5), 0);
    bottle.add(collar);

    // Vaporisateur : tête + embout, qui s'enfoncent ensemble quand on presse
    var act = new THREE.Group();
    var head = new THREE.Mesh(slab((122 - 78) / 100, (44 - 14) / 100, 0.42, 0.018), gold);
    head.position.set(0, py(29), 0);
    var nozzle = new THREE.Mesh(slab((78 - 54) / 100, (31 - 22) / 100, 0.09, 0.008), gold);
    nozzle.position.set(px(66), py(26.5), 0);
    act.add(head, nozzle);
    bottle.add(act);

    var label = new THREE.Mesh(
      new THREE.PlaneGeometry((144 - 56) / 100, (282 - 190) / 100),
      new THREE.MeshStandardMaterial({ map: null, transparent: true, metalness: 1, roughness: 0.2, color: 0xffffff, envMapIntensity: 1.8 })
    );
    label.position.set(0, py(236), D / 2 + 0.004);
    label.renderOrder = 3;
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

    function render() {
      if (dead) return;
      bottle.rotation.y = state.turn + tilt.x;
      bottle.rotation.x = 0.1 + tilt.y;           // vu un peu d'en haut : le dessus du col accroche la lumière
      act.position.y = -0.07 * state.press;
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

    // Les polices de l'étiquette d'abord (sinon le canvas prend une police de secours)
    var fontsReady = document.fonts && document.fonts.load
      ? Promise.all([
          document.fonts.load('500 40px "Bodoni Moda"'),
          document.fonts.load('500 20px "Hanken Grotesk"')
        ]).catch(function () {})
      : Promise.resolve();

    return fontsReady.then(function () {
      if (dead) throw new Error('détruit');
      label.material.map = labelTexture(GOLD_HI, small);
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
        destroy: destroy
      };
    });
  }

  T.bottle3d = { mount: mount };
})();
