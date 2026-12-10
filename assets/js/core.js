/* =========================================================================
   core.js — Espace de noms AURA PARFUM : données, formatage, stockage, toast.
   Chargé avant tous les autres scripts du site.
   ========================================================================= */
(function () {
  'use strict';
  var T = window.AURA = window.AURA || {};
  var D = window.AURA_DATA || { parfums: [], maisons: [], articles: [] };

  T.config = window.AURA_CONFIG || {};
  T.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Lien WhatsApp vers le numéro de config.js, message prérempli.
     En mode démonstration (config.js → modeDemo), le lien n'a pas de
     destinataire : WhatsApp demande au visiteur de choisir un contact,
     et rien n'est envoyé à une vraie boutique. */
  T.waLink = function (text) {
    var num = T.config.modeDemo ? '' : (T.config.whatsapp || '');
    return 'https://wa.me/' + num + (text ? '?text=' + encodeURIComponent(text) : '');
  };

  /* Mention de confiance activée par le marchand (config.js → claims) */
  T.claim = function (k) { return !!(T.config.claims && T.config.claims[k] === true); };
  /* Modules activables (boutique.json → modules) : absent = actif. */
  T.module = function (k) { return !(T.config.modules && T.config.modules[k] === false); };

  /* ---------- Formatage ---------- */
  /* Prix absent (null, format pas encore tarifé) : jamais « NaN FCFA ».
     Usage français : espace fine insécable entre les milliers
     (« 259 000 FCFA »), espace insécable avant la devise. */
  T.fmt = function (n) {
    if (typeof n !== 'number' || !isFinite(n)) return 'Prix bientôt';
    return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' FCFA';
  };
  T.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  /* ---------- Vocabulaire ----------
     Mots et phrases des scripts qui dépendent du métier de la boutique.
     Valeurs par défaut : celles d'Aura (parfumerie). Une autre boutique les
     remplace dans boutique/textes.json → « mots » (copiés dans config.js).
     {n} et {m} sont remplacés par des nombres. */
  T.MOTS = {
    produit: 'parfum', produits: 'parfums', typeProduit: 'Parfum', activite: 'Parfumerie',
    alt: 'Flacon', photos: 'Photos du flacon', contenance: 'Contenance', voir: 'Voir le parfum',
    indisponible: 'Ce parfum n\'est plus disponible.', maxParProduit: 'exemplaires par parfum',
    panierVide: '{n} parfums vous attendent, choisis un par un.', decouvrir: 'Découvrir les parfums',
    ajoutezUn: 'Ajoutez un parfum pour passer commande.',
    recherche: 'Parfum, maison, note…', rechercheLabel: 'Rechercher un parfum, une maison ou une note',
    rechercheIcone: 'Rechercher un parfum',
    catalogueIntro: 'Tous nos parfums et huiles. Touchez un flacon pour lire sa pyramide, ses notes et son sillage.',
    promoIntro: 'Les flacons proposés à prix doux, pour un temps.',
    genreIntro: 'Révélez votre identité à travers des parfums qui marquent les esprits.',
    esprit: 'L\'esprit du parfum', univers: 'Univers', famille: 'Famille olfactive', filtreFamille: 'Famille',
    marque: 'Maison', maisonsIntro: '{m} maisons, {n} parfums en rayon. Touchez une maison pour voir ses flacons.',
    consultation: 'je souhaite une consultation privée', navMaison: 'La Maison', selection: 'Sélection Aura'
  };
  T.mot = function (k, vars) {
    var m = (T.config.mots && T.config.mots[k] != null) ? T.config.mots[k] : T.MOTS[k];
    if (vars) Object.keys(vars).forEach(function (v) { m = m.split('{' + v + '}').join(vars[v]); });
    return m;
  };
  /* Libellé d'un format : « 100 ml » (parfum) ou son libellé libre (« 250 g », « Lot de 3 ») */
  T.taille = function (s) { return s.label || (s.ml + ' ml'); };
  T.hasNotes = function (p) { return !!(p.notes && (p.notes.top.length || p.notes.heart.length || p.notes.base.length)); };

  T.genderLabel = function (g) { return { homme: 'Pour Lui', femme: 'Pour Elle', mixte: 'Unisexe' }[g] || g; };
  T.typeLabel = function (p) { return p && p.type === 'huile' ? 'Huile parfumée' : T.mot('typeProduit'); };

  /* ---------- Données ---------- */
  T.products = D.parfums || [];
  T.maisons = D.maisons || [];
  T.articles = D.articles || [];
  T.byId = function (id) { return T.products.find(function (p) { return p.id === id; }) || null; };
  T.maison = function (name) { return T.maisons.find(function (m) { return m.name === name; }) || null; };
  /* Prix d'un format : promotion éventuelle, sinon prix normal ; null si non tarifé. */
  T.priceOf = function (s) {
    if (!s) return null;
    var v = s.promo_xof != null ? s.promo_xof : s.price_xof;
    return typeof v === 'number' && isFinite(v) ? v : null;
  };
  /* Achetable : produit définitif (pas un exemple) ET format tarifé. */
  T.buyable = function (p, s) { return !!p && !p.provisoire && T.priceOf(s) !== null; };
  T.pricedSizes = function (p) { return p.sizes.filter(function (s) { return T.buyable(p, s); }); };
  /* Prix « dès » : le plus petit prix tarifé ; null si aucun. */
  T.priceFrom = function (p) {
    var v = T.pricedSizes(p).map(T.priceOf);
    return v.length ? Math.min.apply(null, v) : null;
  };
  /* Format proposé par défaut : le premier format tarifé, sinon le premier. */
  T.defaultSize = function (p) {
    for (var i = 0; i < p.sizes.length; i++) if (T.buyable(p, p.sizes[i])) return i;
    return 0;
  };
  T.isHuile = function (p) { return p.type === 'huile'; };
  T.parfums = function () { return T.products.filter(function (p) { return p.type !== 'huile'; }); };
  T.huiles = function () { return T.products.filter(T.isHuile); };
  T.productsOf = function (maison) { return T.products.filter(function (p) { return p.maison === maison; }); };

  /* ---------- Stockage local (tolérant : navigation privée, quota…) ---------- */
  /* Clés préfixées par l'identifiant de la boutique (boutique.json → id) :
     deux boutiques servies à la même adresse ne mélangent pas leurs paniers.
     Pour Aura, id = « aura » : les clés « aura-cart »… ne changent pas. */
  T.cle = function (nom) { return (T.config.id || 'aura') + '-' + nom; };
  T.ls = {
    get: function (k, fallback) {
      try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch (e) { return fallback; }
    },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } }
  };

  /* ---------- Toast (retour d'action, annoncé aux lecteurs d'écran) ---------- */
  T.toast = function (msg) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast'; el.className = 'toast';
      el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(el._t);
    el._t = setTimeout(function () { el.classList.remove('is-on'); }, 2600);
  };

  /* ---------- Piège de focus pour les dialogues ---------- */
  T.trapFocus = function (root, e) {
    if (e.key !== 'Tab') return;
    var f = root.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])');
    f = Array.prototype.filter.call(f, function (x) { return x.offsetParent !== null; });
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  /* Verrou de défilement à compteur : modale + tiroir peuvent s'empiler */
  var locks = 0;
  T.lockScroll = function (on) {
    locks = Math.max(0, locks + (on ? 1 : -1));
    var locked = locks > 0;
    document.documentElement.classList.toggle('is-locked', locked);
    if (T.lenis) { if (locked) T.lenis.stop(); else T.lenis.start(); }
  };

  T.meter = function (v) {
    var s = '';
    for (var i = 1; i <= 5; i++) s += '<i class="' + (v >= i ? 'on' : (v >= i - 0.5 ? 'half' : '')) + '"></i>';
    return '<span class="meter" aria-hidden="true">' + s + '</span>' + String(v).replace('.', ',') + '/5';
  };
})();
