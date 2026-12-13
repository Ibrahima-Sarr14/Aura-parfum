/* boutique.js — Catalogue AURA PARFUM : pastilles Genre / Type / Format /
   Rubrique / Famille / Maison, prix max, tri, compteur.
   L'état des filtres est reflété dans l'URL (lien partageable) :
   ?genre=femme&type=huile&format=10&vue=nouveautes&famille=Boisé&maison=…&prix=…&tri=…&q=…
   q : recherche texte (nom, maison, famille, notes, concentration), sans accents. */
(function () {
  'use strict';
  var T = window.AURA;
  var GENRES = [['femme', 'Pour Elle'], ['homme', 'Pour Lui'], ['mixte', 'Unisexe']];
  var TYPES = [['parfum', 'Parfums'], ['huile', 'Huiles']];
  var FORMATS = [['10', '10 ml'], ['20', '20 ml'], ['30', '30 ml'], ['50', '50 ml et plus']];
  /* Rubrique Promotions : proposée seulement quand au moins un produit publié
     a un prix promotionnel ; elle réapparaît d'elle-même dès qu'une promotion
     est renseignée (variantes.csv → prix_promo). Un ancien lien ?vue=promotions
     ouvre alors le catalogue complet au lieu d'une liste vide. */
  var AVEC_PROMOS = T.products.some(function (p) { return p.promo && !p.provisoire; });
  var VUES = [['selection', T.mot('selection')], ['nouveautes', 'Nouveautés'], ['promotions', 'Promotions']]
    .filter(function (v) { return v[0] !== 'promotions' || AVEC_PROMOS; });
  /* Familles (ou catégories) du catalogue, dans l'ordre habituel des familles
     olfactives quand elles en sont, sinon dans l'ordre du catalogue */
  var ORDRE_FAMILLES = ['Boisé', 'Oriental', 'Floral', 'Frais', 'Gourmand', 'Chypré'];
  var FAM_DATA = T.products.map(function (p) { return p.famille; })
    .filter(function (f, i, a) { return f && a.indexOf(f) === i; });
  var FAMILLES = FAM_DATA.every(function (f) { return ORDRE_FAMILLES.indexOf(f) !== -1; })
    ? ORDRE_FAMILLES.filter(function (f) { return FAM_DATA.indexOf(f) !== -1; }) : FAM_DATA;
  function keys(list) { return list.map(function (x) { return x[0]; }); }

  // Bornes du curseur : seulement les prix connus (les formats « Prix bientôt » n'y entrent pas)
  var prices = T.products.map(T.priceFrom).filter(function (v) { return v !== null; });
  var PMIN = Math.floor(Math.min.apply(null, prices) / 500) * 500;
  var PMAX = Math.ceil(Math.max.apply(null, prices) / 500) * 500;

  var q = new URLSearchParams(location.search);
  /* Prix max. lu dans un lien : borné au plus bas et au plus haut prix connus,
     arrondi au pas du curseur (500), pour que le curseur, le libellé et le
     filtre disent la même chose. Valeur illisible = tous les prix. */
  function prixUrl(v) {
    var n = +v;
    if (!v || !isFinite(n) || n <= 0) return PMAX;
    return Math.max(PMIN, Math.min(PMAX, Math.round(n / 500) * 500));
  }
  function pick(name, allowed) { var v = q.get(name) || ''; return allowed.indexOf(v) !== -1 ? v : ''; }
  var state = {
    genre: pick('genre', keys(GENRES)),
    // Un ancien lien ?type=huile ne doit pas ouvrir un rayon vide quand aucune huile n'est publiée
    type: pick('type', keys(TYPES).filter(function (k) { return k !== 'huile' || T.products.some(T.isHuile); })),
    // Idem pour un ancien lien ?format=10 (20, 30) quand aucun format découverte n'est publié
    format: pick('format', keys(FORMATS).filter(function (k) {
      return ['10', '20', '30'].indexOf(k) === -1 || T.products.some(function (p) { return p.sizes.some(function (s) { return s.decouverte; }); });
    })),
    vue: pick('vue', keys(VUES)),
    famille: pick('famille', FAMILLES),
    maison: q.get('maison') && T.maison(q.get('maison')) ? q.get('maison') : '',
    prix: prixUrl(q.get('prix')),
    tri: q.get('tri') || 'selection',
    q: (q.get('q') || '').slice(0, 60)
  };
  var FILTERS = ['genre', 'type', 'format', 'vue', 'famille', 'maison', 'q'];

  /* Recherche : chaque mot doit apparaître dans la fiche (accents et casse ignorés) */
  function norm(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  var HAY = {};
  T.products.forEach(function (p) {
    HAY[p.id] = norm([p.name, p.maison, p.family, p.famille, p.concentration, p.type === 'huile' ? 'huile' : 'parfum']
      .concat(p.notes.top, p.notes.heart, p.notes.base).join(' '));
  });
  function matches(p, text) {
    var words = norm(text).split(/[^a-z0-9]+/).filter(Boolean);
    return words.every(function (w) { return HAY[p.id].indexOf(w) !== -1; });
  }

  var row = document.getElementById('pillRow');
  var grid = document.getElementById('catalog');
  var range = document.getElementById('price');
  var out = document.getElementById('priceOut');
  var sort = document.getElementById('sort');
  var search = document.getElementById('recherche');
  search.value = state.q;
  range.min = PMIN; range.max = PMAX; range.value = state.prix;
  if (!sort.querySelector('option[value="' + state.tri + '"]')) state.tri = 'selection';
  sort.value = state.tri;

  function isClear() {
    return FILTERS.every(function (k) { return !state[k]; }) && state.prix >= PMAX;
  }
  /* Groupes de filtres affichés seulement si le catalogue les utilise */
  var AVEC_GENRE = T.products.some(function (p) { return p.gender; });
  var AVEC_HUILES = T.products.some(function (p) { return p.type === 'huile'; });
  var AVEC_DECOUVERTE = T.products.some(function (p) { return p.sizes.some(function (s) { return s.decouverte; }); });
  function pill(group, val, label) {
    var on = group === 'all' ? isClear() : (group === 'genre' && !val ? !state.genre : state[group] === val);
    return '<button class="pill" type="button" data-g="' + group + '" data-v="' + T.esc(val) + '" aria-pressed="' + on + '">' + label + '</button>';
  }
  function groupHTML(label, group, list) {
    return '<span class="filters__sep" aria-hidden="true"></span><span class="filters__label">' + label + '</span>' +
      list.map(function (x) { return pill(group, x[0], x[1]); }).join('');
  }
  function paintPills() {
    row.innerHTML = pill('all', '', 'Tout') +
      (AVEC_GENRE ? '<span class="filters__sep" aria-hidden="true"></span><span class="filters__label">Genre</span>' +
      pill('genre', '', 'Tous') + GENRES.map(function (g) { return pill('genre', g[0], g[1]); }).join('') : '') +
      (AVEC_HUILES ? groupHTML('Type', 'type', TYPES) : '') +
      (AVEC_DECOUVERTE ? groupHTML('Format', 'format', FORMATS) : '') +
      groupHTML('Rubrique', 'vue', VUES) +
      groupHTML(T.esc(T.mot('filtreFamille')), 'famille', FAMILLES.map(function (f) { return [f, f]; })) +
      (state.maison ? '<span class="filters__sep" aria-hidden="true"></span><button class="pill is-on" type="button" data-g="maison" data-v="" aria-label="Retirer le filtre ' + T.esc(state.maison) + '">' + T.esc(state.maison) + ' <i class="bi bi-x" aria-hidden="true"></i></button>' : '');
  }

  function hasFormat(p, f) {
    if (!f) return true;
    if (f === '50') return p.sizes.some(function (s) { return s.ml >= 50; });
    return p.sizes.some(function (s) { return s.ml === Number(f); });
  }
  function inVue(p, v) {
    if (!v) return true;
    if (v === 'selection') return !!p.featured;
    if (v === 'nouveautes') return !!p.nouveau;
    if (v === 'promotions') return !!p.promo;
    return true;
  }
  // Prix pour le tri : les « Prix bientôt » passent toujours en fin de liste
  function sortPrice(p, dir) { var v = T.priceFrom(p); return v === null ? (dir > 0 ? Infinity : -Infinity) : v; }

  function list() {
    var l = T.products.filter(function (p) {
      var pf = T.priceFrom(p);
      return (!state.genre || p.gender === state.genre) &&
        (!state.type || (p.type || 'parfum') === state.type) &&
        hasFormat(p, state.format) &&
        inVue(p, state.vue) &&
        (!state.famille || p.famille === state.famille) &&
        (!state.maison || p.maison === state.maison) &&
        (!state.q || matches(p, state.q)) &&
        (state.prix >= PMAX || (pf !== null && pf <= state.prix));
    });
    var by = {
      'selection': function (a, b) { return (!!a.provisoire - !!b.provisoire) || (b.featured - a.featured) || a.maison.localeCompare(b.maison); },
      'nouveautes': function (a, b) { return (b.nouveau - a.nouveau) || ((b.year || 0) - (a.year || 0)); },
      'prix-asc': function (a, b) { return sortPrice(a, 1) - sortPrice(b, 1); },
      'prix-desc': function (a, b) { return sortPrice(b, -1) - sortPrice(a, -1); },
      'nom': function (a, b) { return a.name.localeCompare(b.name, 'fr'); }
    }[state.tri] || function () { return 0; };
    return l.sort(by);
  }

  function syncUrl() {
    var u = new URLSearchParams();
    FILTERS.forEach(function (k) { if (state[k]) u.set(k, state[k]); });
    if (state.prix < PMAX) u.set('prix', state.prix);
    if (state.tri !== 'selection') u.set('tri', state.tri);
    var p = new URLSearchParams(location.search).get('parfum');
    if (p) u.set('parfum', p);
    history.replaceState(history.state, '', 'boutique.html' + (u.toString() ? '?' + u : ''));
  }

  function heading() {
    if (state.q.trim()) return ['Recherche', 'Résultats pour « ' + state.q.trim() + ' ». Effacez le champ pour revoir tout le catalogue.'];
    var m = state.maison && T.maison(state.maison);
    if (m) return [m.name, m.phrase + ' ' + T.productsOf(m.name).length + ' ' + (T.productsOf(m.name).length > 1 ? T.mot('produits') : T.mot('produit')) + ' en rayon.'];
    if (state.type === 'huile') return ['Huiles parfumées', 'Posées à même la peau, elles restent au plus près de vous. Les fiches marquées « Exemple » sont provisoires.'];
    if (state.vue === 'selection') return [T.mot('selection'), 'Nos coups de cœur, ceux qu\'on nous redemande.'];
    if (state.vue === 'nouveautes') return ['Nouveautés', 'Les dernières arrivées en boutique.'];
    if (state.vue === 'promotions') return ['Promotions', T.mot('promoIntro')];
    if (['10', '20', '30'].indexOf(state.format) !== -1) return ['Formats découverte', 'Essayez avant de choisir un grand flacon : 10, 20 et 30 ml.'];
    var g = GENRES.filter(function (x) { return x[0] === state.genre; })[0];
    if (g) return [g[1], T.mot('genreIntro')];
    return ['Le catalogue', T.mot('catalogueIntro')];
  }

  function render() {
    var l = list();
    out.textContent = state.prix >= PMAX ? 'Tous les prix' : 'Jusqu\'à ' + T.fmt(state.prix);
    document.getElementById('count').textContent = l.length;
    document.getElementById('countLabel').textContent = l.length > 1 ? 'produits' : 'produit';
    var h = heading();
    document.getElementById('shopTitle').textContent = h[0];
    document.getElementById('shopIntro').textContent = h[1];
    var disc = ['10', '20', '30'].indexOf(state.format) !== -1;
    grid.innerHTML = l.length ? l.map(function (p) { return T.card(p, { discovery: disc }); }).join('')
      : '<div class="catalog-empty"><p>' + (state.vue === 'promotions' ? 'Aucune promotion en cours pour le moment.' : (state.q ? 'Aucun produit ne correspond à « ' + T.esc(state.q) + ' ». Essayez un autre mot, ou demandez-nous conseil sur WhatsApp.' : 'Aucun produit ne correspond à ces critères. Essayez d\'élargir votre recherche.')) + '</p>' +
        '<button class="btn btn--ghost" type="button" data-reset>Retirer tous les filtres</button></div>';
    var discSec = document.getElementById('shopDisc');
    if (discSec) discSec.hidden = state.type === 'huile' || disc;
    paintPills();
    syncUrl();
    T.motion.refresh();
  }

  function reset() {
    FILTERS.forEach(function (k) { state[k] = ''; });
    state.prix = PMAX; range.value = PMAX; search.value = '';
  }
  row.addEventListener('click', function (e) {
    var b = e.target.closest('.pill'); if (!b) return;
    var g = b.dataset.g, v = b.dataset.v;
    if (g === 'all') reset();
    else if (g === 'genre' && !v) state.genre = '';
    else state[g] = state[g] === v ? '' : v;
    render();
    var again = row.querySelector('[data-g="' + g + '"][data-v="' + v + '"]') || row.querySelector('[data-g="all"]');
    if (again) again.focus({ preventScroll: true });
  });
  grid.addEventListener('click', function (e) {
    if (!e.target.closest('[data-reset]')) return;
    reset(); render();
  });
  range.addEventListener('input', function () { state.prix = +range.value; render(); });
  sort.addEventListener('change', function () { state.tri = sort.value; render(); });
  var st;
  search.addEventListener('input', function () {
    clearTimeout(st);
    st = setTimeout(function () { state.q = search.value.slice(0, 60); render(); }, 160);
  });
  // Arrivée depuis la loupe de l'en-tête (boutique.html#recherche) : le champ prend le focus
  if (location.hash === '#recherche') setTimeout(function () { search.focus(); }, 300);

  /* Section « Découverte » sous le catalogue */
  var discGrid = document.getElementById('shopDiscGrid');
  if (discGrid) {
    discGrid.innerHTML = T.parfums().filter(function (p) { return p.featured; }).slice(0, 8)
      .map(function (p) { return T.card(p, { discovery: true }); }).join('');
  }

  render();
})();
