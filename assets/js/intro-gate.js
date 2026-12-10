/* =========================================================================
   intro-gate.js — Décide, AVANT le premier affichage, si l'intro animée de
   l'accueil (flacon + vaporisation) doit jouer. Fichier minuscule, chargé
   sans « defer » dans le <head> de index.html pour éviter tout flash.

   L'intro joue seulement :
     - à la première visite de la session (sessionStorage),
     - si JavaScript tourne (sans JS, la classe n'est jamais posée : accueil direct),
     - si l'utilisateur n'a pas demandé à réduire les animations.
   Filet : si home.js ne prend pas le relais en 5 s (script bloqué, erreur),
   la classe est retirée et l'accueil s'affiche normalement.
   ========================================================================= */
(function () {
  var html = document.documentElement;
  try {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // Même clé que home.js : identifiant de la boutique (attribut posé par le gabarit)
    if (sessionStorage.getItem((html.getAttribute('data-boutique') || 'aura') + '-intro-seen')) return;
  } catch (e) { return; } // stockage indisponible : pas d'intro
  html.classList.add('intro-on');
  // L'intro part du haut : pas de position de défilement restaurée au rechargement
  try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) { /* ancien navigateur */ }
  setTimeout(function () {
    if (!window.AURA_INTRO_READY) html.classList.remove('intro-on');
  }, 5000);
})();
