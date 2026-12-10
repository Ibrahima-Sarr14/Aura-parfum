# -*- coding: utf-8 -*-
"""
theme.py — Lit boutique/theme.json et produit assets/css/theme.css.

theme.css est chargé APRÈS les autres feuilles de style : il remplace les
variables de couleur et de police définies dans app.css (couche « tokens »).
Les valeurs « rgb » utilisées par les animations (canvas) sont calculées
automatiquement à partir des couleurs.

Polices : uniquement des polices déjà présentes dans assets/fonts/ ou des
polices système. Aucune police n'est chargée depuis un service externe.
"""
import io, json, os, re

# Couleur du thème -> variable CSS d'app.css
COULEURS = [
    ("fond", "--black"), ("texte", "--ivory"), ("accent", "--gold"),
    ("accentClair", "--gold-hi"), ("accentSombre", "--gold-deep"),
    ("surface", "--white"), ("fondPhoto", "--photo-bg"), ("erreur", "--error"),
    ("gris90", "--gray-90"), ("gris70", "--gray-70"), ("gris50", "--gray-50"),
    ("gris30", "--gray-30"), ("gris15", "--gray-15"), ("gris08", "--gray-08"),
    ("gris05", "--gray-05"), ("gris03", "--gray-03"),
    ("bronze", "--bronze"), ("ambre", "--amber"), ("rosePoudre", "--rose-powder"),
    ("flacon", "--lacquer"), ("flaconBouchon", "--lacquer-cap"),
]
# Variables « r, g, b » dérivées (pour rgba() et le canvas des animations)
RGB = [("accent", "--gold-rgb"), ("accentClair", "--gold-hi-rgb"),
       ("fond", "--black-rgb"), ("bronze", "--bronze-rgb")]

# Polices disponibles : identifiant -> pile CSS (fichier local éventuel)
POLICES = {
    "bodoni-moda": ("'Bodoni Moda', 'Didot', 'Bodoni 72', Georgia, serif",
                    "assets/fonts/bodoni-moda-latin-opsz-normal.woff2"),
    "hanken-grotesk": ("'Hanken Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif",
                       "assets/fonts/hanken-grotesk-latin-wght-normal.woff2"),
    "serif-systeme": ("Georgia, 'Times New Roman', serif", None),
    "sans-systeme": ("system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif", None),
}
# Image du thème -> champ disponible dans les gabarits ({{favicon32}}…) et config.js
IMAGES = ["logoRond", "logoComplet", "favicon32", "favicon64", "appleTouch", "imagePartage"]
IMAGES_FACULTATIVES = ["imageAccueil",    # image fixe de l'accueil (HERO_MODE « image »)
                       "logoHorizontal"]  # logo horizontal de l'en-tête (sinon médaillon + nom)

HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
# Dossier du modèle : les polices y sont, et sont copiées dans une autre boutique
MODELE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def luminance(h):
    def canal(c):
        c /= 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (canal(x) for x in rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contraste(a, b):
    la, lb = sorted((luminance(a), luminance(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def lire(root, r):
    ch = os.path.join(root, "boutique", "theme.json")
    if not os.path.exists(ch):
        r.err("theme.json", "fichier introuvable")
        return None
    try:
        with io.open(ch, encoding="utf-8") as f:
            t = json.load(f)
    except json.JSONDecodeError as e:
        r.err("theme.json", "JSON invalide (ligne %d, colonne %d) : %s" % (e.lineno, e.colno, e.msg))
        return None
    coul = t.get("couleurs") or {}
    for nom, _ in COULEURS:
        v = coul.get(nom)
        if not (isinstance(v, str) and HEX.match(v)):
            r.err("theme.json couleurs.%s" % nom, "couleur « #RRGGBB » attendue, lu : %r" % (v,))
    for nom in coul:
        if nom not in dict(COULEURS) and not nom.startswith("_"):
            r.avert("theme.json couleurs.%s" % nom, "couleur inconnue du moteur, sans effet")
    pol = t.get("polices") or {}
    for k in ("titres", "texte"):
        if pol.get(k) not in POLICES:
            r.err("theme.json polices.%s" % k, "valeurs possibles : %s" % ", ".join(sorted(POLICES)))
        elif POLICES[pol[k]][1] and not os.path.exists(os.path.join(MODELE, POLICES[pol[k]][1])):
            r.err("theme.json polices.%s" % k, "fichier de police absent : %s" % POLICES[pol[k]][1])
    im = t.get("images") or {}
    for k in IMAGES:
        v = im.get(k)
        if not (isinstance(v, str) and v):
            r.err("theme.json images.%s" % k, "chemin d'image obligatoire")
        elif not os.path.exists(os.path.join(root, v)):
            r.err("theme.json images.%s" % k, "image introuvable : %s" % v)
    for k in IMAGES_FACULTATIVES:
        v = im.get(k)
        if v and not os.path.exists(os.path.join(root, v)):
            r.err("theme.json images.%s" % k, "image introuvable : %s" % v)
    # Lisibilité (avertissements, seuils WCAG)
    if all(isinstance(coul.get(k), str) and HEX.match(coul[k]) for k in ("fond", "texte", "accent", "gris50")):
        for a, b, mini, quoi in (("texte", "fond", 4.5, "texte sur le fond"),
                                 ("gris50", "fond", 4.5, "texte atténué (gris50) sur le fond"),
                                 ("accent", "fond", 3.0, "accent sur le fond")):
            c = contraste(coul[a], coul[b])
            if c < mini:
                r.avert("theme.json", "%s peu lisible : contraste %.1f:1 (minimum conseillé %.1f:1)" % (quoi, c, mini))
    return t


def css(t):
    coul, pol = t["couleurs"], t["polices"]
    L = ["/* theme.css — GÉNÉRÉ par tools/construire.py depuis boutique/theme.json.",
         "   Ne pas modifier à la main. Remplace les variables de app.css. */",
         ":root {"]
    for nom, var in COULEURS:
        L.append("  %s: %s;" % (var, coul[nom]))
    for nom, var in RGB:
        L.append("  %s: %s;" % (var, ", ".join(str(x) for x in rgb(coul[nom]))))
    L.append("  --font-display: %s;" % POLICES[pol["titres"]][0])
    L.append("  --font-sans: %s;" % POLICES[pol["texte"]][0])
    L.append("}")
    return "\n".join(L) + "\n"


def champs_gabarits(t):
    """Images du thème, utilisables dans les gabarits : {{favicon32}}, etc."""
    return {k: t["images"][k] for k in IMAGES}
