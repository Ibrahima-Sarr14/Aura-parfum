# -*- coding: utf-8 -*-
"""
construire.py — Construit le site à partir du dossier boutique/.

    python tools/construire.py             vérifie puis génère
    python tools/construire.py --verifier  vérifie seulement, n'écrit rien
    python tools/construire.py --boutique demos/comptoir
                                           construit la boutique d'un autre dossier
                                           (ses sources dans demos/comptoir/boutique/,
                                           ses pages personnalisées dans demos/comptoir/modele/pages/)

Étapes :
  boutique/boutique.json               ->  assets/js/config.js
  modele/pages/*.html + boutique.json  ->  les pages *.html à la racine
  boutique/catalogue.csv, variantes.csv,
  marques.csv, articles.json           ->  assets/js/data.js (+ data/*.json)
  boutique/theme.json                  ->  assets/css/theme.css (+ logos, favicons)
  boutique/textes.json, "modules"      ->  textes et modules activables des pages
Détails : tools/catalogue.py, tools/theme.py.

Les pages de la racine sont GÉNÉRÉES : modifiez les gabarits de
modele/pages/, jamais les pages de la racine (elles seraient écrasées).
Dans un gabarit, {{champ}} est remplacé par la valeur du champ de
boutique.json (texte ou nombre), échappée pour le HTML.

Python 3 seul, aucune bibliothèque externe.
"""
import io, json, os, re, shutil, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import catalogue  # noqa: E402  (tools/catalogue.py)
import theme  # noqa: E402  (tools/theme.py)
import modules  # noqa: E402  (tools/modules.py)
import secrets_publics  # noqa: E402  (tools/secrets_publics.py)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "boutique", "boutique.json")
OUT_CONFIG = os.path.join(ROOT, "assets", "js", "config.js")
OUT_DATA = os.path.join(ROOT, "assets", "js", "data.js")
OUT_THEME = os.path.join(ROOT, "assets", "css", "theme.css")
OUT_JSON = os.path.join(ROOT, "data")
GABARITS = os.path.join(ROOT, "modele", "pages")
BASE = ROOT  # dossier de la boutique construite (--boutique DOSSIER pour une autre)

# Fichiers communs du modèle, copiés dans le dossier d'une autre boutique
COMMUNS = [os.path.join("assets", d) for d in ("css", "js", "fonts", "vendor")]
GENERES = {os.path.join("assets", "css", "theme.css"), os.path.join("assets", "js", "config.js"),
           os.path.join("assets", "js", "data.js")}


def regler_base(dossier):
    """Construire la boutique du dossier donné (sources dans DOSSIER/boutique/)."""
    global BASE, SRC, OUT_CONFIG, OUT_DATA, OUT_THEME
    BASE = os.path.abspath(dossier)
    SRC = os.path.join(BASE, "boutique", "boutique.json")
    OUT_CONFIG = os.path.join(BASE, "assets", "js", "config.js")
    OUT_DATA = os.path.join(BASE, "assets", "js", "data.js")
    OUT_THEME = os.path.join(BASE, "assets", "css", "theme.css")


def fichiers_communs():
    """{destination: source} des fichiers du modèle à copier (autre boutique seulement)."""
    res = {}
    if BASE == ROOT:
        return res
    for d in COMMUNS:
        for dp, _, fs in os.walk(os.path.join(ROOT, d)):
            for f in fs:
                if f.startswith("."):
                    continue
                rel = os.path.relpath(os.path.join(dp, f), ROOT)
                if rel not in GENERES:
                    res[os.path.join(BASE, rel)] = os.path.join(ROOT, rel)
    return res
REPERE = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}")

# Champs connus du moteur (les autres déclenchent un avertissement, pas une erreur)
CONNUS = {
    "id", "brand", "brandCaps", "slogan", "tagline", "siteUrl", "HERO_MODE", "introBottle",
    "supabaseUrl", "supabaseAnonKey", "phone", "whatsapp", "phoneDisplay", "email",
    "address", "area", "city", "hours", "coords", "demoPrices", "claims", "payments", "delivery",
    "catalogue", "modules", "bandeau", "modeDemo",
}
# Réglages qui servent seulement à la construction : jamais copiés dans config.js
CONSTRUCTION = {"catalogue"}
CLAIMS_CONNUES = {"authenticite"}
HERO_MODES = {"webgl", "video", "image"}

ENTETE = """/* =========================================================================
   config.js — FICHIER GÉNÉRÉ, ne pas modifier à la main.
   Source : boutique/boutique.json (explications : boutique/LISEZMOI.md).
   Pour le régénérer : python tools/construire.py
   ========================================================================= */
"""


class Rapport:
    def __init__(self):
        self.erreurs, self.avertissements = [], []

    def err(self, champ, msg):
        self.erreurs.append("%s : %s" % (champ, msg))

    def avert(self, champ, msg):
        self.avertissements.append("%s : %s" % (champ, msg))


def est_texte(v):
    return isinstance(v, str) and v.strip() != ""


def est_entier(v):
    return isinstance(v, int) and not isinstance(v, bool)


def est_nombre(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool)


# Secrets serveur connus : ne doivent JAMAIS figurer dans boutique.json (le
# fichier est dans le dépôt public et une partie est recopiée dans config.js),
# ni dans un fichier publié. Liste commune : tools/secrets_publics.py.
role_jwt = secrets_publics.role_jwt
SECRETS_CONNUS = secrets_publics.MOTIFS
JWT = secrets_publics.JWT


def secrets_dans(v, chemin, r):
    """Signale tout secret serveur connu dans une valeur de boutique.json (récursif)."""
    if isinstance(v, dict):
        for k, x in v.items():
            secrets_dans(x, (chemin + "." if chemin else "") + str(k), r)
    elif isinstance(v, list):
        for i, x in enumerate(v, 1):
            secrets_dans(x, "%s[%d]" % (chemin, i), r)
    elif isinstance(v, str):
        for motif, nom in SECRETS_CONNUS:
            if motif.search(v):
                r.err(chemin, "%s : secret serveur, ne jamais l'écrire ici (il serait publié). "
                              "Le retirer, puis le révoquer dans le service concerné." % nom)
        for jeton in JWT.findall(v):
            role = role_jwt(jeton)
            if role and role != "anon":
                r.err(chemin, "jeton de rôle « %s » : secret serveur, ne jamais l'écrire ici. "
                              "Le retirer, puis le révoquer." % role)


def verifier(c, r):
    secrets_dans(c, "", r)
    if not (isinstance(c.get("id"), str) and re.match(r"^[a-z0-9][a-z0-9-]{1,30}$", c["id"])):
        r.err("id", "obligatoire : identifiant court en minuscules, chiffres et tirets (ex. « aura »)."
              " Il préfixe le panier et les favoris gardés dans le navigateur : ne plus le changer après la mise en ligne")
    demo = c.get("modeDemo", False)
    if not isinstance(demo, bool):
        r.err("modeDemo", "true ou false")
    for k in ("brand", "brandCaps", "siteUrl", "whatsapp", "phoneDisplay", "address"):
        if k == "whatsapp" and demo is True:
            continue
        if not est_texte(c.get(k)):
            r.err(k, "obligatoire, texte non vide")
    if demo is True and est_texte(c.get("whatsapp")):
        r.err("whatsapp", "en mode démonstration, laissez ce champ vide : les commandes de test"
              " ne doivent pas arriver sur le numéro d'une vraie boutique")
    if demo is True and not est_texte(c.get("bandeau")):
        r.err("bandeau", "obligatoire en mode démonstration : il annonce aux visiteurs que la boutique est fictive")

    for k in sorted(c):
        if not k.startswith("_") and k not in CONNUS:
            r.avert(k, "champ inconnu du moteur, il sera copié tel quel")

    url = c.get("siteUrl")
    if est_texte(url) and not re.match(r"^https?://\S+/$", url):
        r.err("siteUrl", "doit commencer par http:// ou https:// et finir par « / »")

    wa = c.get("whatsapp")
    if est_texte(wa) and not re.match(r"^\d{8,15}$", wa):
        r.err("whatsapp", "chiffres seulement, format international sans « + » ni espaces (ex. 221770000000)")
    tel = c.get("phone")
    if tel not in (None, "") and not (isinstance(tel, str) and re.match(r"^\d{6,15}$", tel)):
        r.err("phone", "chiffres seulement, sans espaces")
    mail = c.get("email")
    if mail not in (None, "") and not (isinstance(mail, str) and re.match(r"^[^\s@\"'<>]+@[^\s@\"'<>]+\.[^\s@\"'<>]+$", mail)):
        r.err("email", "adresse e-mail invalide (ni espace, ni guillemet, ni < >)")

    if c.get("HERO_MODE", "webgl") not in HERO_MODES:
        r.err("HERO_MODE", "valeurs possibles : %s" % ", ".join(sorted(HERO_MODES)))
    elif c.get("HERO_MODE") == "video" and not any(
            os.path.exists(os.path.join(BASE, "assets", "video", "hero-aura." + x)) for x in ("webm", "mp4")):
        r.avert("HERO_MODE", "« video » choisi mais assets/video/hero-aura.webm et .mp4 sont absents :"
                " l'accueil affichera l'animation 3D à la place")

    co = c.get("coords")
    if co is not None:
        if not (isinstance(co, list) and len(co) == 2 and all(est_nombre(x) for x in co)):
            r.err("coords", "deux nombres attendus : [latitude, longitude]")
        elif not (-90 <= co[0] <= 90 and -180 <= co[1] <= 180):
            r.err("coords", "latitude entre -90 et 90, longitude entre -180 et 180")

    if "demoPrices" in c and not isinstance(c["demoPrices"], bool):
        r.err("demoPrices", "true ou false")
    cl = c.get("claims", {})
    if not isinstance(cl, dict):
        r.err("claims", "objet attendu, ex. { \"authenticite\": false }")
    else:
        for k, v in cl.items():
            if k not in CLAIMS_CONNUES:
                r.avert("claims." + k, "mention inconnue du moteur, sans effet")
            if not isinstance(v, bool):
                r.err("claims." + k, "true ou false")

    su, sk = c.get("supabaseUrl", ""), c.get("supabaseAnonKey", "")
    if bool(su) != bool(sk):
        r.err("supabaseUrl / supabaseAnonKey", "remplir les deux, ou laisser les deux vides")
    if su and not re.match(r"^https://\S+$", su):
        r.err("supabaseUrl", "adresse https:// attendue")
    # Seule une clé PUBLIQUE est admise : publishable (sb_publishable_…) ou
    # ancienne clé « anon » (JWT de rôle anon). Les clés secrètes sont déjà
    # signalées par secrets_dans().
    if sk and not sk.startswith("sb_secret_") and role_jwt(sk) in (None, "anon") \
            and not (sk.startswith("sb_publishable_") or role_jwt(sk) == "anon"):
        r.err("supabaseAnonKey", "clé publique attendue : « sb_publishable_… » (ou l'ancienne clé « anon »)")

    pay = c.get("payments")
    if not (isinstance(pay, list) and pay):
        r.err("payments", "liste d'au moins un moyen de paiement")
    else:
        vus = set()
        for i, p in enumerate(pay, 1):
            ch = "payments[%d]" % i
            if not isinstance(p, dict):
                r.err(ch, "objet attendu"); continue
            if not est_texte(p.get("id")):
                r.err(ch + ".id", "obligatoire")
            elif p["id"] in vus:
                r.err(ch + ".id", "« %s » est en double" % p["id"])
            vus.add(p.get("id"))
            if not est_texte(p.get("label")):
                r.err(ch + ".label", "obligatoire")
            if p.get("gateway") is not None:
                r.avert(ch + ".gateway", "aucun prestataire de paiement n'est branché dans le moteur : sans effet")

    liv = c.get("delivery")
    if not (isinstance(liv, list) and liv):
        r.err("delivery", "liste d'au moins une zone de livraison")
    else:
        for i, z in enumerate(liv, 1):
            ch = "delivery[%d]" % i
            if not isinstance(z, dict):
                r.err(ch, "objet attendu"); continue
            if not est_texte(z.get("group")):
                r.err(ch + ".group", "obligatoire")
            fee = z.get("fee", "absent")
            if not (fee is None or (est_entier(fee) and fee >= 0)):
                r.err(ch + ".fee", "nombre entier de FCFA, 0 (gratuit) ou null (sur devis)")
            d = z.get("days")
            if not (isinstance(d, list) and len(d) == 2 and all(est_entier(x) and x >= 0 for x in d) and d[0] <= d[1]):
                r.err(ch + ".days", "[minimum, maximum] en jours ouvrés, ex. [1, 2]")
            v = z.get("cities")
            if not (isinstance(v, list) and v and all(est_texte(x) for x in v)):
                r.err(ch + ".cities", "liste de villes non vide")

    for k in c.get("_a_confirmer", []) or []:
        r.avert(k, "à confirmer (listé dans _a_confirmer)")


def generer_config(c, t=None, textes=None):
    publics = {k: v for k, v in c.items() if not k.startswith("_") and k not in CONSTRUCTION}
    if t:  # logos du thème, utilisés par l'en-tête et le pied de page (shell.js)
        publics["logoMark"] = t["images"]["logoRond"]
        publics["logoFull"] = t["images"]["logoComplet"]
        if t["images"].get("imageAccueil"):  # HERO_MODE « image »
            publics["imageAccueil"] = t["images"]["imageAccueil"]
        if t["images"].get("logoHorizontal"):  # en-tête : logo horizontal (emblème + nom)
            publics["logoHorizontal"] = t["images"]["logoHorizontal"]
    mots = (textes or {}).get("mots")
    if isinstance(mots, dict):  # vocabulaire des scripts (core.js : T.mot)
        publics["mots"] = {k: v for k, v in mots.items() if not k.startswith("_")}
    return ENTETE + "window.AURA_CONFIG = " + json.dumps(publics, ensure_ascii=False, indent=2) + ";\n"


def echapper(v):
    return (str(v).replace("&", "&amp;").replace("<", "&lt;")
            .replace(">", "&gt;").replace('"', "&quot;"))


def generer_pages(c, r, mods=None, textes=None):
    """{nom: contenu} pour chaque gabarit ; les erreurs vont dans le rapport."""
    pages = {}
    mods = mods if mods is not None else {k: True for k in modules.MODULES}
    eteintes = {p for k, (_, p) in modules.MODULES.items() if p and not mods[k]}
    if not os.path.isdir(GABARITS):
        r.err("modele/pages", "dossier des gabarits introuvable")
        return pages
    for nom in sorted(os.listdir(GABARITS)):
        if not nom.endswith(".html") or nom.startswith("."):
            continue
        propre = os.path.join(BASE, "modele", "pages", nom)  # page personnalisée de la boutique
        texte = lire(propre if BASE != ROOT and os.path.exists(propre) else os.path.join(GABARITS, nom))
        if nom in eteintes:
            v = re.search(r"\?v=([A-Za-z0-9]+)", texte)
            pages[nom] = modules.page_indisponible(echapper(c.get("brand", "")), v.group(1) if v else "")
            continue
        texte = modules.appliquer(nom, texte, mods, textes or {}, echapper, r)

        def remplacer(m, nom=nom):
            k = m.group(1)
            v = c.get(k)
            if k.startswith("_") or isinstance(v, bool) or not isinstance(v, (str, int, float)):
                r.err("%s : {{%s}}" % (nom, k),
                      "champ absent de boutique.json, ou qui n'est ni un texte ni un nombre")
                return m.group(0)
            return echapper(v)

        pages[nom] = REPERE.sub(remplacer, texte)
    if not pages:
        r.err("modele/pages", "aucun gabarit .html trouvé")
    return pages


def lire_octets(chemin):
    with open(chemin, "rb") as f:
        return f.read()


def lire(chemin):
    with io.open(chemin, encoding="utf-8") as f:
        return f.read()


def ecrire(chemin, texte):
    with io.open(chemin, "w", encoding="utf-8", newline="\n") as f:
        f.write(texte)


A_REMPLIR = re.compile(r"à renseigner|à rédiger|à remplacer", re.I)


def textes_a_remplir(obj, chemin=""):
    """Chemins des textes encore marqués « à renseigner / à rédiger »."""
    if isinstance(obj, dict):
        return [x for k, v in obj.items() if not str(k).startswith("_")
                for x in textes_a_remplir(v, (chemin + "." if chemin else "") + str(k))]
    if isinstance(obj, list):
        return [x for i, v in enumerate(obj) for x in textes_a_remplir(v, "%s[%d]" % (chemin, i))]
    return [chemin] if isinstance(obj, str) and A_REMPLIR.search(obj) else []


def controler_mise_en_service(c, textes, produits, r):
    """Une boutique créée par tools/nouvelle_boutique.py part avec des exemples.
    En mode démonstration : simple rappel. En service : bloquant."""
    restes = textes_a_remplir(c, "boutique.json") + textes_a_remplir(textes or {}, "textes.json")
    propres = os.path.join(BASE, "modele", "pages")  # pages propres à la boutique
    if BASE != ROOT and os.path.isdir(propres):
        for n in sorted(os.listdir(propres)):
            if n.endswith(".html") and A_REMPLIR.search(lire(os.path.join(propres, n))):
                restes.append("modele/pages/" + n)
    exemples = [p["id"] for p in produits if str(p.get("id", "")).startswith("exemple-produit-")]
    if c.get("modeDemo") is True:
        if restes or exemples:
            r.avert("mise en service", "encore %d texte(s) à remplir et %d produit(s) d'exemple"
                    " (autorisé en mode démonstration)" % (len(restes), len(exemples)))
        return
    if re.search(r"fictiv|démonstration|préparation|d.exemple", c.get("bandeau") or "", re.I):
        r.err("bandeau", "annonce une boutique fictive ou en préparation : retirez-le pour la mise en service")
    for ch in restes:
        r.err(ch, "texte encore à remplir (« à renseigner », « à rédiger » ou « à remplacer »)")
    if exemples:
        r.err("catalogue.csv", "produits d'exemple du modèle encore présents : " + ", ".join(exemples))


def secrets_publies(sorties, copies):
    """Secrets serveur dans les fichiers publics de la boutique : fichiers à
    générer, fichiers déjà présents (un config.js modifié à la main, par
    exemple) et fichiers communs du modèle (assets/css, js, fonts, vendor)."""
    res = []
    rel = lambda ch: os.path.relpath(ch, BASE).replace(os.sep, "/")
    for ch, texte in sorties.items():
        for nom, ext in secrets_publics.analyser(texte):
            res.append("%s (à générer) : %s (%s)" % (rel(ch), nom, ext))
    deja = list(sorties) + list(copies)
    for d in COMMUNS:
        for dp, _, fs in os.walk(os.path.join(ROOT, d)):
            deja += [os.path.join(dp, f) for f in fs if not f.startswith(".")]
    if BASE != ROOT:
        for d in COMMUNS:
            for dp, _, fs in os.walk(os.path.join(BASE, d)):
                deja += [os.path.join(dp, f) for f in fs if not f.startswith(".")]
    for ch in sorted(set(deja)):
        if os.path.isfile(ch) and os.path.splitext(ch)[1].lower() in secrets_publics.EXTENSIONS:
            for no, nom, ext in secrets_publics.analyser_fichier(ch):
                res.append("%s:%d : %s (%s)" % (os.path.relpath(ch, ROOT).replace(os.sep, "/"), no, nom, ext))
    return res


def main(argv):
    seulement_verifier = "--verifier" in argv
    if "--boutique" in argv:
        i = argv.index("--boutique")
        if i + 1 >= len(argv) or not os.path.isdir(argv[i + 1]):
            print("ERREUR : --boutique attend un dossier existant (ex. demos/comptoir)"); return 1
        regler_base(argv[i + 1])
    try:
        c = json.loads(lire(SRC))
    except FileNotFoundError:
        print("ERREUR : fichier introuvable : boutique/boutique.json"); return 1
    except json.JSONDecodeError as e:
        print("ERREUR : boutique/boutique.json n'est pas un JSON valide (ligne %d, colonne %d) : %s"
              % (e.lineno, e.colno, e.msg)); return 1
    if not isinstance(c, dict):
        print("ERREUR : boutique/boutique.json doit contenir un objet { … }"); return 1

    r = Rapport()
    verifier(c, r)
    t = theme.lire(BASE, r)
    if t and c.get("HERO_MODE") == "image" and not t.get("images", {}).get("imageAccueil"):
        r.err("HERO_MODE", "« image » demande une image d'accueil : theme.json → images.imageAccueil")
    contexte = dict(c)
    if t:
        for k, v in theme.champs_gabarits(t).items():
            if k in contexte:
                r.err("boutique.json " + k, "nom réservé aux images du thème (theme.json)")
            contexte[k] = v
    mods = modules.actifs(c, r)
    textes = modules.lire_textes(BASE, r)
    produits, marques, articles = catalogue.construire(BASE, c, r)
    # Rayon Huiles actif mais aucune huile publiée (par exemple fiches d'exemple
    # non publiées) : le rayon est masqué, sinon le menu et l'accueil mèneraient
    # à une liste vide. Il réapparaît dès qu'une huile est ajoutée au catalogue.
    if mods.get("huiles") and not any(p.get("type") == "huile" for p in produits):
        mods["huiles"] = False
        c = dict(c, modules=dict(c.get("modules") or {}, huiles=False))
        r.avert("modules.huiles", "aucune huile publiée dans le catalogue : rayon Huiles masqué (menu, accueil)")
    # Même logique pour les formats découverte (catalogue.decouverte = false) :
    # sans format découverte publié, leurs mises en avant mèneraient à des
    # cartes « Prix bientôt » ou à une liste vide.
    if mods.get("decouverte") and not any(s.get("decouverte") for p in produits for s in p.get("sizes", [])):
        mods["decouverte"] = False
        c = dict(c, modules=dict(c.get("modules") or {}, decouverte=False))
        r.avert("modules.decouverte", "aucun format découverte publié : sections Découverte masquées (accueil, boutique, page Maison)")
    # Sans thème lisible, les gabarits signaleraient en cascade les images
    # manquantes : l'erreur du thème suffit.
    pages = generer_pages(contexte, r, mods, textes) if t else {}
    controler_mise_en_service(c, textes, produits, r)
    for a in r.avertissements:
        print("  avertissement  " + a)
    for e in r.erreurs:
        print("  ERREUR         " + e)
    if r.erreurs:
        print("\n%d erreur(s) : rien n'a été généré." % len(r.erreurs)); return 1

    sorties = {OUT_CONFIG: generer_config(c, t, textes), OUT_THEME: theme.css(t)}
    for nom, texte in pages.items():
        sorties[os.path.join(BASE, nom)] = texte
    sorties[OUT_DATA] = catalogue.data_js(produits, marques, articles)
    if BASE == ROOT:  # copies JSON historiques, pour la boutique principale seulement
        sorties[os.path.join(OUT_JSON, "parfums.json")] = catalogue.json_texte(produits)
        sorties[os.path.join(OUT_JSON, "maisons.json")] = catalogue.json_texte(marques)
        sorties[os.path.join(OUT_JSON, "articles.json")] = catalogue.json_texte(articles)
    copies = fichiers_communs()
    copies_a_faire = [d for d, src in copies.items() if not os.path.exists(d) or lire_octets(d) != lire_octets(src)]
    a_changer = [ch for ch, t in sorties.items() if not os.path.exists(ch) or lire(ch) != t]
    noms = ", ".join(os.path.relpath(ch, BASE).replace(os.sep, "/") for ch in a_changer)
    if copies_a_faire:
        noms = (noms + ", " if noms else "") + "%d fichier(s) commun(s) du modèle" % len(copies_a_faire)
        a_changer = a_changer + copies_a_faire
    fuites = secrets_publies(sorties, copies)
    if fuites:
        for f in fuites:
            print("  ERREUR         " + f)
        print("\n%d secret(s) serveur dans des fichiers publics : rien n'a été généré. Le retirer, "
              "puis le révoquer dans le service concerné (il a pu être publié)." % len(fuites))
        return 1
    if seulement_verifier:
        print("\nRéglages valides. %d fichiers générés : %s."
              % (len(sorties) + len(copies), "tous à jour" if not a_changer
                 else "À RÉGÉNÉRER (lancez sans --verifier) : " + noms))
        return 0
    for ch in a_changer:
        os.makedirs(os.path.dirname(ch), exist_ok=True)
        if ch in sorties:
            ecrire(ch, sorties[ch])
        else:
            shutil.copyfile(copies[ch], ch)
    print("\nRéglages valides. %d fichiers générés : %s."
          % (len(sorties) + len(copies), "tous inchangés" if not a_changer else "régénérés : " + noms))
    print("Paiements : %d · zones de livraison : %d · prix de démonstration : %s"
          % (len(c["payments"]), len(c["delivery"]), "oui" if c.get("demoPrices") else "non"))
    print("Modules : %s" % ", ".join(k + ("" if v else " (désactivé)") for k, v in mods.items()))
    print("Catalogue : %d produits · %d formats · %d marques · %d articles"
          % (len(produits), sum(len(p["sizes"]) for p in produits), len(marques), len(articles)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
