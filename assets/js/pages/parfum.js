/* parfum.js — Fiche produit dédiée : parfum.html?id=… */
(function () {
  'use strict';
  var T = window.AURA;
  var qs = new URLSearchParams(location.search);
  var id = qs.get('id');
  var p = T.byId(id);
  var box = document.getElementById('pd');

  if (!p) {
    box.innerHTML = '<div class="catalog-empty"><p>Ce parfum n\'est plus en rayon ou le lien est incomplet. Retrouvez-le dans la boutique.</p>' +
      '<a class="btn mt-4" href="boutique.html">Voir la boutique</a></div>';
    document.getElementById('related').closest('section').hidden = true;
    return;
  }

  document.title = p.name + (p.type === 'huile' || p.maison === T.config.brand ? '' : ' — ' + p.maison) + ' · ' + T.config.brand;
  var meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', p.name + ' de ' + p.maison + ', ' + p.concentration.toLowerCase() + '. ' + p.description);
  // Lien canonique propre à chaque parfum (sans ?ml= ni autre paramètre)
  if (T.config.siteUrl) {
    var can = document.querySelector('link[rel="canonical"]') || document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'canonical' }));
    can.href = T.config.siteUrl + 'parfum.html?id=' + encodeURIComponent(p.id);
  }
  document.getElementById('crumb').textContent = p.name;

  box.innerHTML = T.detail(p, 'page', { ml: qs.get('ml') });
  T.bindDetail(box, p);
  document.getElementById('related').innerHTML = T.related(p, 4).map(function (x) { return T.card(x); }).join('');

  /* Parfum précédent / suivant (ordre du catalogue) */
  var sib = T.siblings(p), nav = document.getElementById('pdNav');
  if (sib) {
    var lnk = function (x, dir) {
      return '<a class="pd-nav__a pd-nav__a--' + dir + '" href="parfum.html?id=' + encodeURIComponent(x.id) + '">' +
        '<span class="pd-nav__k">' + (dir === 'prev' ? '<span aria-hidden="true">←</span> Précédent' : 'Suivant <span aria-hidden="true">→</span>') + '</span>' +
        '<span class="pd-nav__n">' + T.esc(x.name) + '</span><span class="pd-nav__m">' + T.esc(x.maison) + '</span></a>';
    };
    nav.innerHTML = lnk(sib.prev, 'prev') + lnk(sib.next, 'next');
  } else nav.hidden = true;

  /* Retour : revient à la page précédente du site (liste, recherche, autre
     fiche) à la même position ; sinon, à la boutique. */
  var back = document.querySelector('[data-pd-back]');
  var fromSite = false;
  try { fromSite = !!document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1; } catch (e) {}
  if (back && fromSite) back.addEventListener('click', function (e) { e.preventDefault(); history.back(); });

  /* Entrée. Si le navigateur fait glisser la photo depuis la carte
     (transition native), on ne l'anime pas une seconde fois : seuls les
     textes se posent, nom, maison et prix d'abord, le reste juste après.
     Sinon : la photo s'ouvre avec un très léger zoom. */
  var nav0 = window.navigation && navigation.activation;
  var glide = 'onpagereveal' in window && nav0 && nav0.from && nav0.navigationType !== 'reload' &&
    (function () { try { return new URL(nav0.from.url).origin === location.origin; } catch (e) { return false; } })();
  if (T.motion.on && window.gsap) {
    var tl = gsap.timeline();
    var main = box.querySelector('.pd__main');
    if (!glide) {
      tl.fromTo(main, { clipPath: 'inset(6% 0% 6% 0%)', autoAlpha: 0 },
        { clipPath: 'inset(0% 0% 0% 0%)', autoAlpha: 1, duration: 0.7, ease: 'power3.out' }, 0);
      tl.fromTo(main.querySelector('img'), { scale: 1.04 }, { scale: 1, duration: 1.1, ease: 'power2.out', clearProps: 'transform' }, 0);
    }
    var info = Array.prototype.slice.call(box.querySelectorAll('.pd__info > *'));
    var t0 = glide ? 0.12 : 0.15;
    tl.fromTo(info.slice(0, 4), { y: 16, autoAlpha: 0 },
      { y: 0, autoAlpha: 1, duration: 0.6, stagger: 0.06, ease: 'expo.out' }, t0);
    tl.fromTo(info.slice(4), { y: 12, autoAlpha: 0 },
      { y: 0, autoAlpha: 1, duration: 0.6, stagger: 0.05, ease: 'expo.out' }, t0 + 0.22);
    var th = box.querySelector('.pd__thumbs');
    if (th) tl.fromTo(th, { y: 12, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.5, ease: 'power3.out' }, t0 + 0.3);
    // Filet : onglet en arrière-plan, l'horloge d'animation ne tourne pas —
    // la fiche doit être lisible même si l'entrée n'a jamais joué.
    setTimeout(function () { if (tl.progress() < 1) tl.progress(1).pause(); }, 3000);
  }

  T.motion.refresh();
})();
