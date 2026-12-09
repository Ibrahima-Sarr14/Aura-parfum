/* =========================================================================
   hero3d.js — Scène 3D en temps réel du hero de l'accueil (« signature scent »).

   Flacon procédural (aucun fichier de modèle) :
     - corps en verre bronze foncé, profil tourné à épaules arrondies ;
     - liquide ambré à l'intérieur, légèrement lumineux ;
     - col doré ; bouchon en cristal taillé à facettes ;
     - aucun texte ni logo.
   Autour : six ingrédients flottants (trois sur mobile), un ruban d'or
   liquide qui s'enroule autour du flacon, un halo, un anneau d'or lent et
   une poussière d'or (300 grains, 80 sur mobile).
   Lumière : environnement peint sur un canvas (PMREMGenerator), contre-jour
   or, lumière froide douce de face, tone mapping ACES.

   Mouvement : ouverture en gros plan sur le bouchon puis recul (4 s) ;
   rotation lente, flottaison, parallaxe à la souris ; au défilement, le
   flacon tourne, la caméra s'approche et la scène s'efface. Clic : bruine.

   Règles : un seul renderer, pixel ratio ≤ 1,5, boucle arrêtée quand le hero
   est hors écran ou l'onglet caché, ressources libérées par destroy().
   Qualité adaptative : sous 40 images/s, définition puis poussière réduites.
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
    // Lot 2 « luxe discret » : halo et poussière d'or coupés, ruban ralenti (1 = vitesse d'origine)
    halo: false,
    dust: false,
    ribbon: 0.5,
    dprMax: 1.5,
    fov: 28,
    fill: 0.6,            // part de la hauteur du cadre occupée par le flacon
    spin: 0.22,           // rotation propre (radians / seconde)
    floatAmp: 0.06,       // flottaison (unités de scène)
    floatSpeed: 0.8,
    macro: 4              // ouverture : gros plan sur le bouchon puis recul (secondes)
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

  /* ===================== Ingrédients flottants (c) =====================
     Formes simples, sans image : rose, tranche d'oud, éclat d'ambre,
     gousse de vanille, demi-orange, pistils de safran. */
  function canvasTex(size, paint) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    paint(c.getContext('2d'), size);
    var t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function std(o) { return new THREE.MeshStandardMaterial(o); }

  function makeRose(ROSE) {
    var g = new THREE.Group();
    var mat = std({ color: new THREE.Color(ROSE), roughness: 0.55, side: THREE.DoubleSide,
      emissive: new THREE.Color(ROSE), emissiveIntensity: 0.18 });
    var deep = std({ color: new THREE.Color(ROSE).multiplyScalar(0.75), roughness: 0.6, side: THREE.DoubleSide });
    // pétales : bandes de sphère creusées (en coupe), dressées autour du cœur ;
    // les couronnes extérieures s'écartent davantage
    var petal = new THREE.SphereGeometry(0.15, 10, 8, -Math.PI / 3, Math.PI * 2 / 3, Math.PI * 0.3, Math.PI * 0.42);
    var rings = [[3, 0.0, 0.05, deep, 0.55], [5, 0.04, 0.28, mat, 0.8], [7, 0.08, 0.6, mat, 1]];
    rings.forEach(function (r, ri) {
      for (var i = 0; i < r[0]; i++) {
        var a = (i / r[0]) * Math.PI * 2 + ri * 0.7;
        var hold = new THREE.Group();
        hold.rotation.y = a;
        var p = new THREE.Mesh(petal, r[3]);
        p.scale.set(r[4], r[4] * 1.1, r[4] * 0.75);
        p.position.z = r[1];
        p.rotation.x = r[2];                    // ouverture vers l'extérieur
        hold.add(p); g.add(hold);
      }
    });
    g.rotation.x = 0.55;                        // le cœur se présente à la caméra
    var w = new THREE.Group(); w.add(g); return w;
  }

  function makeOud(BRONZE) {
    var rings = canvasTex(128, function (x, s) {
      x.fillStyle = '#3a2213'; x.fillRect(0, 0, s, s);
      for (var r = 4; r < s / 2; r += 4 + (r % 3)) {
        x.strokeStyle = r % 2 ? 'rgba(20,10,4,.75)' : 'rgba(120,78,40,.55)';
        x.lineWidth = 1.5; x.beginPath(); x.arc(s / 2 + 2, s / 2 - 1, r, 0, Math.PI * 2); x.stroke();
      }
      x.fillStyle = '#1a0d06'; x.beginPath(); x.arc(s / 2 + 2, s / 2 - 1, 5, 0, Math.PI * 2); x.fill();
    });
    var face = std({ map: rings, roughness: 0.8 });
    var bark = std({ color: new THREE.Color(BRONZE).multiplyScalar(0.45), roughness: 0.95 });
    var m = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.27, 0.07, 28), [bark, face, face]);
    m.rotation.x = Math.PI / 2.4;
    var g = new THREE.Group(); g.add(m); return g;
  }

  function makeAmber(AMBER) {
    var geo = new THREE.IcosahedronGeometry(0.17, 0);
    var m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: new THREE.Color(AMBER), roughness: 0.08,
      metalness: 0.1, clearcoat: 1, emissive: new THREE.Color(AMBER), emissiveIntensity: 0.35,
      transparent: true, opacity: 0.92, flatShading: true, envMapIntensity: 2 }));
    m.scale.set(0.8, 1.5, 0.65);
    var g = new THREE.Group(); g.add(m); return g;
  }

  function makeVanilla() {
    var V = THREE.Vector3;
    var curve = new THREE.CatmullRomCurve3([new V(-0.38, -0.02, 0), new V(-0.12, 0.04, 0.02), new V(0.14, 0.02, -0.01), new V(0.38, -0.06, 0)]);
    var geo = new THREE.TubeGeometry(curve, 40, 0.04, 8, false);
    // effilée aux deux bouts
    var pos = geo.attributes.position, c = new V(), p = new V();
    for (var i = 0; i < pos.count; i++) {
      var u = Math.floor(i / 9) / 40;
      curve.getPoint(u, c); p.fromBufferAttribute(pos, i).sub(c);
      p.multiplyScalar(0.35 + 0.65 * Math.sin(Math.PI * u)); p.add(c);
      pos.setXYZ(i, p.x, p.y, p.z);
    }
    geo.computeVertexNormals();
    var m = new THREE.Mesh(geo, std({ color: 0x3d2414, roughness: 0.4, metalness: 0.1, emissive: 0x1a0c04, emissiveIntensity: 0.5 }));
    var g = new THREE.Group(); g.add(m); return g;
  }

  function makeOrange() {
    var peel = std({ color: 0xd9711c, roughness: 0.5, emissive: 0x4a1d00, emissiveIntensity: 0.25 });
    var flesh = canvasTex(128, function (x, s) {
      var h = s / 2;
      x.fillStyle = '#f6e3c4'; x.fillRect(0, 0, s, s);
      x.fillStyle = '#f39a32'; x.beginPath(); x.arc(h, h, h - 6, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#fbe7c8'; x.lineWidth = 3;
      for (var k = 0; k < 10; k++) {
        var a = k / 10 * Math.PI * 2;
        x.beginPath(); x.moveTo(h, h); x.lineTo(h + Math.cos(a) * (h - 6), h + Math.sin(a) * (h - 6)); x.stroke();
      }
      x.fillStyle = '#fbe7c8'; x.beginPath(); x.arc(h, h, 6, 0, Math.PI * 2); x.fill();
    });
    var g = new THREE.Group();
    var dome = new THREE.Mesh(new THREE.SphereGeometry(0.22, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), peel);
    dome.rotation.x = Math.PI;                                       // coupe vers le haut
    var face = new THREE.Mesh(new THREE.CircleGeometry(0.22, 32),
      std({ map: flesh, roughness: 0.35, emissive: 0x6a2a00, emissiveIntensity: 0.2 }));
    face.rotation.x = -Math.PI / 2; face.position.y = 0.001;
    g.add(dome, face);
    g.rotation.x = 0.9;                                              // tranche tournée vers la caméra
    var w = new THREE.Group(); w.add(g); return w;
  }

  function makeSaffron() {
    var V = THREE.Vector3, g = new THREE.Group();
    var mat = std({ color: 0xa3220f, roughness: 0.5, emissive: 0x3a0500, emissiveIntensity: 0.4 });
    for (var i = 0; i < 5; i++) {
      var a = i * 1.3, l = 0.22 + (i % 3) * 0.05;
      var curve = new THREE.CatmullRomCurve3([new V(0, 0, 0),
        new V(Math.cos(a) * l * 0.4, l * 0.5, Math.sin(a) * l * 0.4),
        new V(Math.cos(a + 0.4) * l * 0.6, l, Math.sin(a + 0.4) * l * 0.6)]);
      var th = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.009, 4, false), mat);
      th.rotation.set(i * 0.5, i * 1.1, i * 0.3);
      g.add(th);
    }
    return g;
  }

  /* ===================== Ruban d'or liquide (c) =====================
     Une spirale qui entoure le flacon. Le tube est recalculé chaque image
     dans des tampons alloués une seule fois (aucune allocation par image) :
     section elliptique plate, effilée aux extrémités. */
  function makeRibbon(GOLD, small) {
    var SEG = small ? 90 : 160, RAD = small ? 6 : 8, NP = 9;
    var pts = [], i;
    for (i = 0; i < NP; i++) pts.push(new THREE.Vector3());
    var curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    var pos = new Float32Array((SEG + 1) * RAD * 3), idx = [];
    for (i = 0; i < SEG; i++) for (var j = 0; j < RAD; j++) {
      var a = i * RAD + j, b = i * RAD + (j + 1) % RAD, c = a + RAD, d = b + RAD;
      idx.push(a, c, b, b, c, d);
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    var mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(GOLD), metalness: 1, roughness: 0.16,
      emissive: new THREE.Color(GOLD), emissiveIntensity: 0.12, envMapIntensity: 1.8, side: THREE.DoubleSide });
    var mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    var P = new THREE.Vector3(), Tg = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(),
        UP = new THREE.Vector3(0, 1, 0), arr = geo.attributes.position.array;

    function update(t) {
      for (var k = 0; k < NP; k++) {              // spirale : 1,3 tour, du bas-arrière au haut-avant
        var u = k / (NP - 1), th = -1.2 + u * Math.PI * 2.6;
        var r = 1.08 + 0.1 * Math.sin(th * 1.7 + t * 0.9);
        pts[k].set(Math.cos(th) * r, -1.05 + u * 2.0 + 0.09 * Math.sin(th * 2 - t * 1.3), Math.sin(th) * r);
      }
      var o = 0;
      for (var s = 0; s <= SEG; s++) {
        var u2 = s / SEG;
        curve.getPoint(u2, P); curve.getTangent(u2, Tg);
        N.crossVectors(Tg, UP).normalize(); B.crossVectors(N, Tg).normalize();
        var taper = Math.pow(Math.sin(Math.PI * u2), 0.6), w = 0.075 * taper, h = 0.014 * taper + 0.002;
        for (var j2 = 0; j2 < RAD; j2++) {
          var q = j2 / RAD * Math.PI * 2, cw = Math.cos(q) * h, sw = Math.sin(q) * w;
          arr[o++] = P.x + N.x * cw + B.x * sw;
          arr[o++] = P.y + N.y * cw + B.y * sw;
          arr[o++] = P.z + N.z * cw + B.z * sw;
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.computeVertexNormals();
    }
    return { mesh: mesh, update: update };
  }

  /* ================ Halo, anneau, poussière d'or (d) ================ */
  // Point lumineux doux (dégradé radial), partagé par le halo et la poussière
  function glowTex(inner, outer) {
    return canvasTex(128, function (x, s) {
      var h = s / 2, g = x.createRadialGradient(h, h, 0, h, h, h);
      g.addColorStop(0, inner); g.addColorStop(0.35, outer); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, s, s);
    });
  }

  function makeDust(n, GOLD_HI) {
    var pos = new Float32Array(n * 3), seed = new Float32Array(n * 2);
    for (var i = 0; i < n; i++) {
      // volume en coquille autour du flacon (jamais collé au verre)
      var a = Math.random() * Math.PI * 2, r = 1.0 + Math.random() * 1.6;
      pos[i * 3] = Math.cos(a) * r; pos[i * 3 + 1] = (Math.random() - 0.5) * 4.4; pos[i * 3 + 2] = Math.sin(a) * r * 0.8;
      seed[i * 2] = 0.05 + Math.random() * 0.12;            // vitesse de montée
      seed[i * 2 + 1] = Math.random() * Math.PI * 2;        // phase de dérive
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    var mat = new THREE.PointsMaterial({ map: glowTex('rgba(255,248,225,1)', GOLD_HI), size: 0.07, sizeAttenuation: true,
      transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    var arr = geo.attributes.position.array;
    function update(dt, t) {
      for (var i = 0; i < n; i++) {
        var k = i * 3;
        arr[k + 1] += seed[i * 2] * dt;
        arr[k] += Math.sin(t * 0.3 + seed[i * 2 + 1]) * 0.02 * dt;
        if (arr[k + 1] > 2.2) arr[k + 1] = -2.2;            // retombe en bas, flux continu
      }
      geo.attributes.position.needsUpdate = true;
      mat.opacity = 0.7 + Math.sin(t * 1.3) * 0.15;         // scintillement d'ensemble
    }
    return { points: pts, update: update };
  }

  function mount(slot, opts) {
    opts = opts || {};
    if (!THREE || !webglOK() || !slot) return null;
    if (T.hero3d.ctl) return T.hero3d.ctl;                   // un seul renderer
    var small = matchMedia('(max-width: 767px), (pointer: coarse)').matches;
    var css = getComputedStyle(document.documentElement);
    function tok(n, f) { return css.getPropertyValue(n).trim() || f; }
    var GOLD = tok('--gold', '#c9a24b'), GOLD_HI = tok('--gold-hi', GOLD);
    var BRONZE = tok('--bronze', '#6e4a26'), AMBER = tok('--amber', '#c77a1e'), ROSE = tok('--rose-powder', '#d8a39c');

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
          clearcoat: 1, clearcoatRoughness: 0, iridescence: 0.7, iridescenceIOR: 1.9, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 700,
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

    // Halo : un disque de lumière additive derrière le flacon, qui respire
    var halo = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6),
      new THREE.MeshBasicMaterial({ map: glowTex('rgba(255,226,160,0.55)', 'rgba(201,162,75,0.18)'),
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.position.set(0, 0.15, -1.6);
    halo.visible = CFG.halo;
    rig.add(halo);

    // Anneau d'or : auréole fine, presque face à la caméra, derrière le flacon ; tourne très lentement
    var ring = new THREE.Mesh(new THREE.TorusGeometry(1.95, 0.008, 6, small ? 96 : 192),
      new THREE.MeshStandardMaterial({ color: new THREE.Color(GOLD), metalness: 1, roughness: 0.3,
        emissive: new THREE.Color(GOLD), emissiveIntensity: 0.35, envMapIntensity: 1.5, transparent: true, opacity: 0.75 }));
    var ringRig = new THREE.Group();
    ringRig.rotation.set(0.22, -0.35, 0);
    ringRig.position.set(0, 0.1, -1.4);
    ringRig.add(ring); scene.add(ringRig);

    // Poussière d'or : 300 grains (80 sur mobile) qui montent lentement
    var dust = CFG.dust ? makeDust(small ? 80 : 300, GOLD_HI) : null;
    if (dust) scene.add(dust.points);

    // Ruban d'or : il tourne autour du flacon (passe derrière, se voit au travers du verre)
    var ribbon = makeRibbon(GOLD, small);
    var ribbonRig = new THREE.Group(); ribbonRig.add(ribbon.mesh); rig.add(ribbonRig);
    ribbon.update(0);

    // Ingrédients : position de repos, phase de flottaison, vitesse de rotation propre
    var V3 = THREE.Vector3;
    var defs = [
      { make: function () { return makeRose(ROSE); },     at: new V3(-1.3, 0.95, 0.35),  s: 1.7,  keep: true, face: true },
      { make: function () { return makeAmber(AMBER); },   at: new V3(1.3, 1.05, -0.2),   s: 1.25, keep: true },
      { make: function () { return makeOrange(); },       at: new V3(-1.35, -0.85, 0.25), s: 1.1, keep: true, face: true },
      { make: function () { return makeOud(BRONZE); },    at: new V3(1.4, -0.7, 0.3),    s: 1 },
      { make: function () { return makeVanilla(); },      at: new V3(-1.2, 0.0, -0.5),   s: 1.15 },
      { make: function () { return makeSaffron(); },      at: new V3(1.2, 0.15, 0.7),    s: 1.6 }
    ];
    var items = [];
    defs.forEach(function (d, i) {
      if (small && !d.keep) return;                   // mobile : 3 ingrédients
      var o = d.make(); o.position.copy(d.at); o.scale.setScalar(d.s);
      o.rotation.set(0, i * 1.3, i * 0.4);
      scene.add(o);
      if (d.face) o.rotation.set(0, 0, 0);
      items.push({ o: o, at: d.at, ph: i * 1.7, sp: 0.18 + (i % 3) * 0.07, rz: d.face ? 0 : i * 0.4, face: d.face });
    });

    var camera = new THREE.PerspectiveCamera(CFG.fov, 1, 0.1, 100);
    var V = THREE.Vector3, ease = function (x) { return 1 - Math.pow(1 - x, 3); };
    var camHome = new V(), camLook = new V(0, 0, 0);
    var CAP = new V(0, capY - MID, 0);                       // haut du bouchon, repère de la scène
    var macroFrom = new V(0.32, CAP.y + 0.22, 1.9), macroLook = new V(0, CAP.y, 0);
    function frameCamera(aspect) {
      // la hauteur visible à z = 0 vaut HGT / fill ; en cadre étroit, c'est la largeur qui limite
      var vh = HGT / CFG.fill;
      var need = Math.max(vh, 3.7 / aspect);            // 3,7 unités de large : flacon + ingrédients
      camHome.set(0, 0.05, (need / 2) / Math.tan(THREE.MathUtils.degToRad(CFG.fov / 2)));
    }

    /* --- Bruine au clic : un nuage de fines gouttes dorées sort du col --- */
    var SPRAY = small ? 40 : 90, sprayPos = new Float32Array(SPRAY * 3), sprayVel = new Float32Array(SPRAY * 3), sprayAge = -1;
    var sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.Float32BufferAttribute(sprayPos, 3));
    var sprayMat = new THREE.PointsMaterial({ map: glowTex('rgba(255,250,235,1)', GOLD_HI), size: 0.09, transparent: true,
      opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    var spray = new THREE.Points(sprayGeo, sprayMat); spray.frustumCulled = false; spray.visible = false;
    bottle.add(spray);
    function puff() {
      var a = sprayGeo.attributes.position.array;
      for (var k = 0; k < SPRAY; k++) {
        a[k * 3] = (Math.random() - 0.5) * 0.1; a[k * 3 + 1] = CAP.y + MID + 0.15; a[k * 3 + 2] = (Math.random() - 0.5) * 0.1;
        var th = Math.random() * Math.PI * 2, sp = 0.3 + Math.random() * 1.1;   // gerbe en cône vers le haut
        sprayVel[k * 3] = Math.cos(th) * sp; sprayVel[k * 3 + 1] = 0.6 + Math.random() * 1.2; sprayVel[k * 3 + 2] = Math.sin(th) * sp * 0.6 + 0.3;
      }
      sprayAge = 0; spray.visible = true;
    }
    function sprayStep(dt) {
      if (sprayAge < 0) return;
      sprayAge += dt;
      var a = sprayGeo.attributes.position.array;
      for (var k = 0; k < SPRAY * 3; k += 3) {
        sprayVel[k] *= 0.97; sprayVel[k + 2] *= 0.97; sprayVel[k + 1] = sprayVel[k + 1] * 0.97 - 0.15 * dt;
        a[k] += sprayVel[k] * dt; a[k + 1] += sprayVel[k + 1] * dt; a[k + 2] += sprayVel[k + 2] * dt;
      }
      sprayGeo.attributes.position.needsUpdate = true;
      sprayMat.opacity = Math.max(0, 1 - sprayAge / 1.8);
      sprayMat.size = 0.08 + sprayAge * 0.08;                // la bruine s'étale en se dissipant
      if (sprayAge > 1.8) { sprayAge = -1; spray.visible = false; }
    }
    function onClick() { if (sprayAge < 0 || sprayAge > 0.6) puff(); }
    canvas.addEventListener('click', onClick);
    slot.classList.add('is-interactive');

    /* --- Parallaxe (souris uniquement) et défilement --- */
    var px = 0, py = 0, tx = 0, ty = 0, scrollP = 0;
    var finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
    function onMove(e) { tx = e.clientX / innerWidth * 2 - 1; ty = e.clientY / innerHeight * 2 - 1; }
    if (finePointer) addEventListener('pointermove', onMove, { passive: true });
    var hero = slot.closest('[data-hero]') || slot.parentNode;
    function onScroll() {
      var r = hero.getBoundingClientRect();
      scrollP = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height)));
    }
    addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    /* --- Qualité adaptative : sous 40 images/s, on baisse la définition,
       puis on allège la poussière. Jamais pendant l'ouverture macro. --- */
    var qFrames = 0, qStart = 0, qLevel = 0;
    function quality(now, t) {
      if (t < CFG.macro + 0.5) { qStart = now; qFrames = 0; return; }
      qFrames++;
      if (now - qStart < 2000) return;
      var fps = qFrames * 1000 / (now - qStart);
      qStart = now; qFrames = 0;
      if (fps >= 40 || qLevel >= 2) return;
      qLevel++;
      if (qLevel === 1) { CFG.dprMax = 1; size(); }
      else { CFG.dprMax = 0.75; size(); if (dust) dust.points.geometry.setDrawRange(0, Math.floor(dust.points.geometry.attributes.position.count / 2)); }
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

    var tmpPos = new V(), tmpLook = new V();
    function placeCamera(t) {
      // 1) ouverture : gros plan sur le bouchon, puis recul (CFG.macro secondes)
      var m = opts.macro === false ? 1 : ease(Math.min(1, t / CFG.macro));
      tmpPos.copy(macroFrom).lerp(camHome, m);
      tmpLook.copy(macroLook).lerp(camLook, m);
      // 2) défilement : la caméra s'approche du flacon
      tmpPos.z *= 1 - 0.32 * scrollP;
      tmpPos.y += 0.25 * scrollP;
      // 3) parallaxe douce (lissée)
      px += (tx - px) * 0.05; py += (ty - py) * 0.05;
      tmpPos.x += px * 0.35 * m; tmpPos.y -= py * 0.2 * m;
      camera.position.copy(tmpPos);
      camera.lookAt(tmpLook);
    }

    function tick(now) {
      var dt = Math.min(0.05, (now - last) / 1000); last = now;
      var t = (now - t0) / 1000;
      placeCamera(t);
      quality(now, t);
      slot.style.opacity = scrollP > 0 ? String(Math.max(0, 1 - scrollP * 1.6)) : '';   // la scène s'efface en défilant
      bottle.rotation.y += CFG.spin * dt;
      bottle.rotation.x = scrollP * 0.25;                 // le flacon bascule vers le lecteur en défilant
      rig.rotation.y = scrollP * Math.PI * 0.6;           // … et tourne
      rig.position.y = Math.sin(t * CFG.floatSpeed) * CFG.floatAmp;
      rig.rotation.z = Math.sin(t * 0.5) * 0.025;
      ribbonRig.rotation.y = -t * 0.12 * CFG.ribbon;
      ringRig.rotation.y = -0.35 + Math.sin(t * 0.15) * 0.25;   // bascule lente : l'ellipse respire
      ring.rotation.z = t * 0.06;
      if (CFG.halo) halo.material.opacity = 0.85 + Math.sin(t * 0.6) * 0.15;
      if (dust) dust.update(dt, t);
      ribbon.update(t * CFG.ribbon);
      sprayStep(dt);
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        it.o.position.y = it.at.y + Math.sin(t * 0.7 + it.ph) * 0.09 + scrollP * (i % 2 ? 0.8 : -0.6);  // s'écartent au défilement
        it.o.position.x = it.at.x * (1 + scrollP * 0.5) + Math.cos(t * 0.45 + it.ph) * 0.04;
        if (it.face) {                         // rose, orange : tournent sur leur axe, face à la caméra
          it.o.children[0].rotation.y += it.sp * dt;
          it.o.rotation.x = Math.sin(t * 0.5 + it.ph) * 0.15;
          it.o.rotation.z = Math.cos(t * 0.4 + it.ph) * 0.15;
          continue;
        }
        it.o.rotation.y += it.sp * dt;                                   // tourne sur lui-même
        it.o.rotation.x = Math.sin(t * 0.5 + it.ph) * 0.3;              // bascule douce, sans culbute
        it.o.rotation.z = it.rz + Math.cos(t * 0.4 + it.ph) * 0.2;
      }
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
      removeEventListener('scroll', onScroll);
      if (finePointer) removeEventListener('pointermove', onMove);
      canvas.removeEventListener('click', onClick);
      slot.classList.remove('is-interactive');
      slot.style.opacity = '';
      scene.traverse(function (o) {
        if (o.geometry) o.geometry.dispose();
        [].concat(o.material || []).forEach(function (m) { if (m.map) m.map.dispose(); m.dispose(); });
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
    placeCamera(0);
    if (renderer.compile) renderer.compile(scene, camera);
    renderer.render(scene, camera);
    t0 = last = performance.now();                      // l'ouverture macro démarre à la première image
    onVis();
    setRun();
    // Fondu d'apparition une fois la première image prête (le texte est déjà là)
    requestAnimationFrame(function () { slot.classList.add('is-ready'); });

    T.hero3d.ctl = {
      renderer: renderer, scene: scene, camera: camera, bottle: bottle, rig: rig, items: items, small: small,
      // coût moyen d'une image (ms), pour les réglages en console : AURA.hero3d.ctl.bench(60)
      puff: puff,
      /* Image de secours (assets/img/hero-3d-poster.webp) : dans la console,
         AURA.hero3d.ctl.poster() télécharge une image fixe de la scène, fond
         transparent, à ranger dans assets/img/. */
      poster: function (w, h) {
        w = w || 800; h = h || 950;
        var dpr = renderer.getPixelRatio();
        renderer.setPixelRatio(1); renderer.setSize(w, h, false);
        camera.aspect = w / h; camera.updateProjectionMatrix(); frameCamera(camera.aspect);
        // Scène remise au repos, quelle que soit la position de la page : pas de
        // défilement, pas de parallaxe, ouverture terminée. Le halo 3D est masqué
        // (le halo CSS .hs__halo le remplace derrière l'image).
        var keep = [scrollP, tx, ty, px, py, t0]; scrollP = tx = ty = px = py = 0;
        t0 = last - (CFG.macro + 2) * 1000;
        halo.visible = false;
        tick(last);
        renderer.render(scene, camera);
        canvas.toBlob(function (b) {
          var a = document.createElement('a');
          a.href = URL.createObjectURL(b); a.download = 'hero-3d-poster.webp';
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
        }, 'image/webp', 0.78);
        scrollP = keep[0]; tx = keep[1]; ty = keep[2]; px = keep[3]; py = keep[4]; t0 = keep[5];
        halo.visible = CFG.halo;
        renderer.setPixelRatio(dpr); size();
      },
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
