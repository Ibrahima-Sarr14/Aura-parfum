# -*- coding: utf-8 -*-
"""
modules.py — Modules activables (boutique.json → "modules") et textes
éditoriaux (boutique/textes.json).

Dans les gabarits (modele/pages/*.html) :

  <!--si:journal-->        ... bloc gardé si le module « journal » est actif ...
  <!--/si:journal-->
  <!--si:journal-->texte<!--/si:journal-->      (même chose, sur une ligne)

  {{textes.accueil.heroLigne1}}   texte pris dans boutique/textes.json
                                  (il peut lui-même contenir {{brand}}, {{city}}…)

Un module désactivé :
  - ses blocs disparaissent des pages (liens, sections de l'accueil) ;
  - shell.js retire ses liens du menu et du pied de page (config.js → modules) ;
  - sa page, s'il en a une, est remplacée par une page « non disponible »
    qui renvoie vers l'accueil et n'est pas indexée.
"""
import io, json, os, re

# Module -> (description, page dédiée ou None). Tous actifs par défaut.
MODULES = {
    "huiles": ("rayon Huiles (menu, accueil)", None),
    "marques": ("page Maisons", "maisons.html"),
    "rituel": ("questionnaire Le Rituel", "rituel.html"),
    "journal": ("journal (articles)", "journal.html"),
    "compte": ("espace client : compte, commandes", "compte.html"),
    "favoris": ("liste de désirs (cœurs sur les produits)", None),
    "newsletter": ("inscription à la lettre (accueil)", None),
    "intro": ("animation d'entrée de l'accueil (flacon vaporisé)", None),
    "univers": ("section « Nos univers » de l'accueil (Pour Elle, Pour Lui…)", None),
    "decouverte": ("mises en avant des formats découverte (accueil, boutique)", None),
}
# Un module qui en exige un autre
DEPEND = {"favoris": "compte"}

BLOC_LIGNES = re.compile(r"^[ \t]*<!--si:([a-z]+)-->[ \t]*\n(.*?)^[ \t]*<!--/si:\1-->[ \t]*\n", re.M | re.S)
BLOC = re.compile(r"<!--si:([a-z]+)-->(.*?)<!--/si:\1-->", re.S)
TEXTE = re.compile(r"\{\{\s*textes\.([A-Za-z0-9_]+)\.([A-Za-z0-9_]+)\s*\}\}")


def actifs(c, r):
    """{module: bool}, après contrôle de boutique.json → modules."""
    m = c.get("modules", {})
    if not isinstance(m, dict):
        r.err("modules", "objet { \"journal\": true, … } attendu")
        m = {}
    res = {}
    for k in MODULES:
        v = m.get(k, True)
        if not isinstance(v, bool):
            r.err("modules.%s" % k, "true ou false attendu")
            v = True
        res[k] = v
    for k in m:
        if k not in MODULES and not k.startswith("_"):
            r.err("modules.%s" % k, "module inconnu ; modules possibles : %s" % ", ".join(MODULES))
    for k, besoin in DEPEND.items():
        if res[k] and not res[besoin]:
            r.err("modules.%s" % k, "nécessite le module « %s »" % besoin)
    return res


def lire_textes(root, r):
    ch = os.path.join(root, "boutique", "textes.json")
    try:
        with io.open(ch, encoding="utf-8") as f:
            t = json.load(f)
    except FileNotFoundError:
        r.err("textes.json", "fichier introuvable")
        return {}
    except json.JSONDecodeError as e:
        r.err("textes.json", "JSON invalide (ligne %d, colonne %d) : %s" % (e.lineno, e.colno, e.msg))
        return {}
    for page, d in t.items():
        if page.startswith("_"):
            continue
        if not isinstance(d, dict):
            r.err("textes.json %s" % page, "objet { \"clé\": \"texte\" } attendu")
            continue
        for k, v in d.items():
            if not k.startswith("_") and not (isinstance(v, str) and (v.strip() or page == "mots")):
                r.err("textes.json %s.%s" % (page, k), "texte non vide attendu")
    return t


def appliquer(nom, texte, mods, textes, echapper, r):
    """Blocs conditionnels puis textes ; les {{champ}} restent pour l'étape suivante."""
    def bloc(m):
        k = m.group(1)
        if k not in mods:
            r.err("%s : <!--si:%s-->" % (nom, k), "module inconnu")
            return m.group(0)
        return m.group(2) if mods[k] else ""
    texte = BLOC_LIGNES.sub(bloc, texte)
    texte = BLOC.sub(bloc, texte)
    if "<!--si:" in texte or "<!--/si:" in texte:
        r.err(nom, "bloc <!--si:…--> mal fermé")

    def txt(m):
        page, k = m.group(1), m.group(2)
        v = (textes.get(page) or {}).get(k)
        if not isinstance(v, str):
            r.err("%s : {{textes.%s.%s}}" % (nom, page, k), "absent de boutique/textes.json")
            return m.group(0)
        return echapper(v)
    return TEXTE.sub(txt, texte)


def page_indisponible(brand, v):
    """Remplace la page d'un module désactivé (anciens liens, favoris des visiteurs)."""
    return """<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="4; url=index.html">
<title>Page non disponible — %s</title>
<link rel="stylesheet" href="assets/css/app.css?v=%s">
<link rel="stylesheet" href="assets/css/theme.css?v=%s">
</head>
<body style="display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px">
<main>
<p>Cette page n'est pas disponible sur ce site.</p>
<p><a class="link-u" href="index.html">Retour à l'accueil</a></p>
</main>
</body>
</html>
""" % (brand, v, v)
