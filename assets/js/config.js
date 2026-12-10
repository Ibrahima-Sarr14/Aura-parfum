/* =========================================================================
   config.js — FICHIER GÉNÉRÉ, ne pas modifier à la main.
   Source : boutique/boutique.json (explications : boutique/LISEZMOI.md).
   Pour le régénérer : python tools/construire.py
   ========================================================================= */
window.AURA_CONFIG = {
  "id": "aura",
  "brand": "Aura Parfum",
  "brandCaps": "AURA PARFUM",
  "slogan": "Révélez votre identité à travers des parfums qui marquent les esprits.",
  "tagline": "L'élégance d'une signature olfactive",
  "siteUrl": "https://ibrahima-sarr14.github.io/Aura-parfum/",
  "HERO_MODE": "webgl",
  "supabaseUrl": "",
  "supabaseAnonKey": "",
  "phone": "788523526",
  "whatsapp": "221788523526",
  "phoneDisplay": "+221 78 852 35 26",
  "email": "khalilsarr1408@gmail.com",
  "address": "Parcelles Assainies, Dakar",
  "area": "Parcelles Assainies",
  "city": "Dakar",
  "hours": "Lundi – samedi · 10 h – 20 h",
  "coords": [
    14.76,
    -17.44
  ],
  "demoPrices": true,
  "claims": {
    "authenticite": false
  },
  "modules": {
    "huiles": true,
    "marques": true,
    "rituel": true,
    "journal": true,
    "compte": true,
    "favoris": true,
    "newsletter": true
  },
  "payments": [
    {
      "id": "wave",
      "label": "Wave",
      "hint": "Demande de paiement envoyée sur votre numéro",
      "gateway": null
    },
    {
      "id": "orange-money",
      "label": "Orange Money",
      "hint": "Demande de paiement envoyée sur votre numéro",
      "gateway": null
    },
    {
      "id": "livraison",
      "label": "Paiement à la livraison",
      "pickupLabel": "Paiement au retrait",
      "hint": "En espèces ou par Wave, à la réception",
      "senegalOnly": true,
      "gateway": null
    }
  ],
  "delivery": [
    {
      "group": "Dakar",
      "fee": 3000,
      "days": [
        1,
        2
      ],
      "cities": [
        "Dakar",
        "Pikine",
        "Guédiawaye",
        "Rufisque",
        "Keur Massar"
      ]
    },
    {
      "group": "Sénégal",
      "fee": 5000,
      "days": [
        2,
        4
      ],
      "cities": [
        "Thiès",
        "Mbour – Saly",
        "Saint-Louis",
        "Touba",
        "Kaolack",
        "Ziguinchor"
      ]
    },
    {
      "group": "CEDEAO",
      "fee": null,
      "days": [
        5,
        10
      ],
      "cities": [
        "Autre pays de la CEDEAO"
      ]
    },
    {
      "group": "Boutique",
      "fee": 0,
      "days": [
        0,
        1
      ],
      "cities": [
        "Retrait en boutique — Parcelles Assainies"
      ],
      "pickup": true
    }
  ],
  "logoMark": "assets/img/logo-aura-rond.webp",
  "logoFull": "assets/img/logo-aura.webp"
};
