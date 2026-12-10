/* =========================================================================
   config.js — Réglages de la boutique AURA PARFUM. Le SEUL fichier à éditer pour la mise
   en ligne (clés Supabase, WhatsApp, livraison).
   ========================================================================= */
window.AURA_CONFIG = {
  /* Identité */
  brand: 'Aura Parfum',
  brandCaps: 'AURA PARFUM',
  slogan: 'Révélez votre identité à travers des parfums qui marquent les esprits.',
  tagline: "L'élégance d'une signature olfactive",
  /* Adresse publique du site (avec / final) : liens canoniques des fiches.
     Les balises de partage (og:url, og:image) des pages HTML la reprennent en dur :
     en cas de nouveau domaine, remplacer cette adresse dans les 11 pages aussi. */
  siteUrl: 'https://ibrahima-sarr14.github.io/Aura-parfum/',

  /* Fond du hero de l'accueil :
     'webgl' (défaut) — flacon 3D en temps réel (assets/js/hero3d.js, three.js local) ;
     'video' — boucle vidéo assets/video/hero-aura.webm / .mp4 (affiche :
     assets/img/hero-3d-poster.webp). Si les vidéos manquent, retour à 'webgl'. */
  HERO_MODE: 'webgl',

  /* Supabase — laissez vide pour un fonctionnement 100 % local (localStorage).
     Renseignez l'URL du projet et la clé publique « anon » : la sécurité repose
     sur les règles RLS de supabase/schema.sql, pas sur le secret de cette clé. */
  supabaseUrl: '',
  supabaseAnonKey: '',

  /* Contact — numéro officiel de la boutique, utilisé PARTOUT (pied de page,
     contact, WhatsApp, commande). Ne le recopiez nulle part ailleurs. */
  phone: '788523526',                   // numéro national, 9 chiffres
  whatsapp: '221788523526',             // format international, sans « + » ni espaces
  phoneDisplay: '+221 78 852 35 26',
  email: 'khalilsarr1408@gmail.com',
  address: 'Parcelles Assainies, Dakar',
  area: 'Parcelles Assainies',          // quartier seul (retrait, carte, accueil)
  hours: 'Lundi – samedi · 10 h – 20 h', // TODO : à confirmer
  coords: [14.76, -17.44],              // TODO : approximatif, à affiner avec l'adresse exacte

  /* Prix de démonstration : true tant que les prix du catalogue ne sont pas
     les vrais tarifs de la boutique. Affiche « Prix de démonstration » sur la
     fiche produit, à la commande, dans le message WhatsApp et le pied de page. */
  demoPrices: true,

  /* Mentions de confiance : à n'activer (true) que si la boutique peut les
     justifier. authenticite : « flacons authentiques », « circuits officiels »,
     « qualité garantie ». Désactivée : formulation neutre à la place. */
  claims: { authenticite: false },

  /* Moyens de paiement proposés à la commande. Aucun paiement n'est encaissé
     sur le site : le client choisit, la boutique confirme et envoie la
     demande de paiement. `gateway` est prévu pour brancher plus tard un
     vrai prestataire (null = aucun). */
  payments: [
    { id: 'wave', label: 'Wave', hint: 'Demande de paiement envoyée sur votre numéro', gateway: null },
    { id: 'orange-money', label: 'Orange Money', hint: 'Demande de paiement envoyée sur votre numéro', gateway: null },
    { id: 'livraison', label: 'Paiement à la livraison', pickupLabel: 'Paiement au retrait', hint: 'En espèces ou par Wave, à la réception', senegalOnly: true, gateway: null }
  ],

  /* Livraison : frais en FCFA (null = sur devis) et délai en jours ouvrés */
  delivery: [
    { group: 'Dakar', fee: 3000, days: [1, 2], cities: ['Dakar', 'Pikine', 'Guédiawaye', 'Rufisque', 'Keur Massar'] },
    { group: 'Sénégal', fee: 5000, days: [2, 4], cities: ['Thiès', 'Mbour – Saly', 'Saint-Louis', 'Touba', 'Kaolack', 'Ziguinchor'] },
    { group: 'CEDEAO', fee: null, days: [5, 10], cities: ['Autre pays de la CEDEAO'] },
    { group: 'Boutique', fee: 0, days: [0, 1], cities: ['Retrait en boutique — Parcelles Assainies'], pickup: true }
  ]
};
