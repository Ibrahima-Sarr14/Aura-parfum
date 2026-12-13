# -*- coding: utf-8 -*-
"""
catalogue.py — Lit le catalogue de boutique/ et produit les données du site.

Sources (dans boutique/) :
  catalogue.csv   un produit par ligne
  variantes.csv   un format (contenance, prix) par ligne
  marques.csv     une marque (maison) par ligne
  articles.json   articles du journal

Les CSV utilisent le séparateur « ; » et l'encodage UTF-8 : ils s'ouvrent
dans Excel. Listes dans une cellule (notes, images) : séparées par « | ».
Oui/non : « oui » ou « non ». Cellule vide : valeur absente.

Python 3 seul, aucune bibliothèque externe (Pillow facultatif, voir fond_clair).
"""
import csv, io, json, os, re, unicodedata

# Identifiant de produit : il sert dans l'adresse de la fiche (parfum.html?id=…),
# dans le panier et les favoris gardés par le navigateur.
ID_PRODUIT = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
ID_MAX = 60


def proposer_id(v):
    """Forme valide la plus proche d'un identifiant refusé (pour le message d'erreur)."""
    v = unicodedata.normalize("NFKD", v).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", v).strip("-")[:ID_MAX].strip("-")

# Profils : pour chaque type de produit, les champs produits et leur ordre
# dans data.js. Le moteur (fiche produit, boutique) n'affiche que les blocs
# dont les données existent.
PROFILS = {
    "parfum": ["id", "name", "maison", "year", "perfumer", "gender", "family", "famille",
               "concentration", "notes", "sizes", "sillage", "longevity", "images",
               "description", "featured", "nouveau", "promo", "type", "provisoire",
               "histoire", "caractere", "pack"],
    "huile": ["id", "name", "maison", "year", "perfumer", "gender", "family", "famille",
              "concentration", "notes", "sizes", "sillage", "longevity", "skin_hold", "images",
              "description", "featured", "type", "provisoire", "nouveau", "promo",
              "histoire", "caractere", "pack"],
    # Profil « général » (catalogue.profil = "general") : tout produit non parfum.
    "article": ["id", "name", "maison", "year", "gender", "family", "famille", "concentration",
                "notes", "sizes", "images", "description", "featured", "nouveau", "promo",
                "type", "provisoire", "pack", "details"],
}
GENRES = {"homme", "femme", "mixte"}
COLONNES = ["id", "type", "nom", "marque", "concentration", "genre", "annee", "parfumeur",
            "famille_detail", "famille", "notes_tete", "notes_coeur", "notes_fond",
            "sillage", "tenue", "tenue_peau", "images", "description", "mise_en_avant",
            "nouveau", "exemple", "fond_clair", "histoire", "caractere"]
COLONNES_VAR = ["id_produit", "ml", "prix", "prix_promo", "decouverte"]
COLONNES_MAR = ["nom", "pays", "annee", "phrase", "logo", "logo2", "sur_commande"]
# Profil « général »
COLONNES_GEN = ["id", "nom", "marque", "categorie", "description", "images", "mise_en_avant",
                "nouveau", "exemple", "fond_clair", "details"]
COLONNES_VAR_GEN = ["id_produit", "format", "prix", "prix_promo"]


def lire_csv(chemin, colonnes, r, nom):
    """Liste de (numéro de ligne, dict). Vérifie les en-têtes."""
    if not os.path.exists(chemin):
        r.err(nom, "fichier introuvable")
        return []
    with io.open(chemin, encoding="utf-8-sig", newline="") as f:
        lignes = list(csv.reader(f, delimiter=";"))
    if not lignes:
        r.err(nom, "fichier vide")
        return []
    entetes = [h.strip() for h in lignes[0]]
    manquantes = [c for c in colonnes if c not in entetes]
    if manquantes:
        r.err(nom, "colonnes manquantes : %s (séparateur attendu : « ; »)" % ", ".join(manquantes))
        return []
    sortie = []
    for i, l in enumerate(lignes[1:], 2):
        if not any(x.strip() for x in l):
            continue  # ligne vide ignorée
        sortie.append((i, {h: (l[j].strip() if j < len(l) else "") for j, h in enumerate(entetes)}))
    return sortie


class Lecteur:
    """Conversion des cellules avec message d'erreur localisé."""
    def __init__(self, r, nom, ligne):
        self.r, self.ou, self.ligne = r, "%s ligne %d" % (nom, ligne), ligne

    def err(self, col, msg):
        self.r.err("%s, %s" % (self.ou, col), msg)

    def texte(self, d, col, obligatoire=False):
        v = d.get(col, "")
        if obligatoire and not v:
            self.err(col, "obligatoire")
        return v or None

    def entier(self, d, col, mini=None, maxi=None, obligatoire=False):
        v = d.get(col, "").replace(" ", "").replace(" ", "").replace("\xa0", "")
        if not v:
            if obligatoire:
                self.err(col, "obligatoire")
            return None
        if not v.lstrip("-").isdigit():
            self.err(col, "nombre entier attendu, lu : « %s »" % d.get(col))
            return None
        n = int(v)
        if (mini is not None and n < mini) or (maxi is not None and n > maxi):
            self.err(col, "doit être entre %s et %s" % (mini, maxi if maxi is not None else "…"))
        return n

    def note(self, d, col):
        """Note de 1 à 5, par demi-points (« 4,5 » ou « 4.5 ») ; vide = absente."""
        v = d.get(col, "").replace(",", ".")
        if not v:
            return None
        try:
            n = float(v)
        except ValueError:
            self.err(col, "note de 1 à 5 attendue (demi-points permis), lu : « %s »" % d.get(col))
            return None
        if not (1 <= n <= 5) or (n * 2) != int(n * 2):
            self.err(col, "note de 1 à 5, par demi-points (ex. 4 ou 4,5)")
        return int(n) if n == int(n) else n

    def oui_non(self, d, col, defaut=None):
        v = d.get(col, "").lower()
        if v in ("oui", "o", "1", "vrai", "true"):
            return True
        if v in ("non", "n", "0", "faux", "false"):
            return False
        if v == "":
            return defaut
        self.err(col, "« oui » ou « non » attendu, lu : « %s »" % d.get(col))
        return defaut

    def identifiant(self, d, col, vus):
        """Identifiant de produit obligatoire, au bon format et unique (vus : {id: ligne})."""
        v = self.texte(d, col, True)
        if not v:
            return v
        if len(v) > ID_MAX or not ID_PRODUIT.match(v):
            p = proposer_id(v)
            self.err(col, "« %s » n'est pas un identifiant valide : lettres minuscules sans accent, chiffres"
                     " et tirets simples, sans espace ni tiret au début ou à la fin, %d caractères au plus%s"
                     % (v, ID_MAX, " (proposition : « %s »)" % p if p else ""))
        if v in vus:
            self.err(col, "« %s » est en double (déjà utilisé ligne %d)" % (v, vus[v]))
        else:
            vus[v] = self.ligne
        return v

    def liste(self, d, col):
        return [x.strip() for x in d.get(col, "").split("|") if x.strip()]


def fond_clair_auto(root, chemin):
    """Packshot sur fond clair (coins quasi blancs) ? Nécessite Pillow ; sinon non."""
    try:
        from PIL import Image
    except ImportError:
        return False
    with Image.open(os.path.join(root, chemin)) as im:
        im = im.convert("L"); w, h = im.size
        pts = [(2, 2), (w - 3, 2), (2, h - 3), (w - 3, h - 3), (w // 2, 2), (w // 2, h - 3)]
        return sum(im.getpixel(p) for p in pts) / len(pts) > 232


def construire(root, reglages, r):
    """Renvoie (catalogue, marques, articles) ou None si erreurs."""
    b = os.path.join(root, "boutique")
    opts = reglages.get("catalogue") or {}
    depuis = opts.get("nouveauDepuis")
    if depuis is not None and not (isinstance(depuis, int) and not isinstance(depuis, bool)):
        r.err("catalogue.nouveauDepuis", "année attendue, ex. 2023")
        depuis = None
    publier_exemples = opts.get("exemples", True)
    if not isinstance(publier_exemples, bool):
        r.err("catalogue.exemples", "true (fiches d'exemple publiées) ou false (gardées dans les sources, non publiées)")
        publier_exemples = True
    publier_decouverte = opts.get("decouverte", True)
    if not isinstance(publier_decouverte, bool):
        r.err("catalogue.decouverte", "true (formats découverte publiés) ou false (gardés dans variantes.csv, non publiés)")
        publier_decouverte = True
    decouverte_masques = 0

    # ---- Marques ----
    marques, noms_marques = [], set()
    for i, d in lire_csv(os.path.join(b, "marques.csv"), COLONNES_MAR, r, "marques.csv"):
        L = Lecteur(r, "marques.csv", i)
        nom = L.texte(d, "nom", True)
        if nom in noms_marques:
            L.err("nom", "« %s » est en double" % nom)
        noms_marques.add(nom)
        m = {"name": nom, "pays": L.texte(d, "pays"), "annee": L.entier(d, "annee"),
             "phrase": L.texte(d, "phrase"), "logo": L.texte(d, "logo"), "logo2": L.texte(d, "logo2"),
             "on_order": L.oui_non(d, "sur_commande", False)}
        for k in ("logo", "logo2"):
            if m[k] and not os.path.exists(os.path.join(root, m[k])):
                L.err(k, "image introuvable : %s" % m[k])
        marques.append(m)

    profil = opts.get("profil", "parfum")
    if profil not in ("parfum", "general"):
        r.err("catalogue.profil", "valeurs possibles : parfum, general")
        profil = "parfum"
    if profil == "general":
        produits = lire_general(root, b, r, noms_marques, depuis)
    else:
        # ---- Variantes ----
        variantes = {}
        for i, d in lire_csv(os.path.join(b, "variantes.csv"), COLONNES_VAR, r, "variantes.csv"):
            L = Lecteur(r, "variantes.csv", i)
            pid = L.texte(d, "id_produit", True)
            ml = L.entier(d, "ml", 1, obligatoire=True)
            prix = L.entier(d, "prix", 0)
            promo = L.entier(d, "prix_promo", 0)
            if promo is not None and (prix is None or promo >= prix):
                L.err("prix_promo", "doit être inférieur au prix (et le prix doit être renseigné)")
            s = {"ml": ml, "price_xof": prix, "decouverte": L.oui_non(d, "decouverte", False)}
            if promo is not None:
                s["promo_xof"] = promo
            liste = variantes.setdefault(pid, [])
            if any(x["ml"] == ml for x in liste):
                L.err("ml", "le format %s ml est en double pour « %s »" % (ml, pid))
            if s["decouverte"] and not publier_decouverte:
                decouverte_masques += 1   # gardé dans variantes.csv, non publié
                continue
            liste.append(s)

        # ---- Produits ----
        produits, ids = [], {}
        for i, d in lire_csv(os.path.join(b, "catalogue.csv"), COLONNES, r, "catalogue.csv"):
            L = Lecteur(r, "catalogue.csv", i)
            pid = L.identifiant(d, "id", ids)
            typ = d.get("type") or "parfum"
            if typ not in ("parfum", "huile"):
                L.err("type", "valeurs possibles : parfum, huile (autres produits : catalogue.profil = \"general\")")
                continue
            genre = d.get("genre", "")
            if genre not in GENRES:
                L.err("genre", "valeurs possibles : homme, femme, mixte")
            annee = L.entier(d, "annee", 1000, 2100)
            exemple = L.oui_non(d, "exemple", False)
            tailles = sorted(variantes.get(pid, []), key=lambda s: s["ml"] or 0)
            if not tailles:
                L.err("id", "aucun format dans variantes.csv pour « %s »" % pid)
            images = L.liste(d, "images")
            if not images:
                L.err("images", "au moins une image")
            for im in images:
                if not os.path.exists(os.path.join(root, im)):
                    L.err("images", "image introuvable : %s" % im)
            marque = L.texte(d, "marque", True)
            if marque and not exemple and marque not in noms_marques:
                L.err("marque", "« %s » absente de marques.csv" % marque)
            nouveau = L.oui_non(d, "nouveau", None)
            if nouveau is None:
                nouveau = annee is not None and depuis is not None and annee >= depuis
            pack = L.oui_non(d, "fond_clair", None)
            if pack is None:
                pack = bool(images) and os.path.exists(os.path.join(root, images[0])) \
                    and fond_clair_auto(root, images[0])
            v = {
                "id": pid, "name": L.texte(d, "nom", True), "maison": marque, "year": annee,
                "perfumer": L.texte(d, "parfumeur"), "gender": genre,
                "family": L.texte(d, "famille_detail"), "famille": L.texte(d, "famille"),
                "concentration": L.texte(d, "concentration"),
                "notes": {"top": L.liste(d, "notes_tete"), "heart": L.liste(d, "notes_coeur"),
                          "base": L.liste(d, "notes_fond")},
                "sizes": tailles,
                "sillage": L.note(d, "sillage"), "longevity": L.note(d, "tenue"),
                "skin_hold": L.note(d, "tenue_peau"),
                "images": images, "description": L.texte(d, "description", True),
                "featured": L.oui_non(d, "mise_en_avant", False),
                "nouveau": nouveau, "promo": any("promo_xof" in s for s in tailles),
                "type": typ, "provisoire": exemple,
                "histoire": L.texte(d, "histoire"), "caractere": L.texte(d, "caractere"),
                "pack": pack,
            }
            p = {}
            for k in PROFILS[typ]:
                if k in ("histoire", "caractere") and not v[k]:
                    continue  # textes facultatifs : absents s'ils sont vides
                p[k] = v[k]
            produits.append(p)
        for pid in variantes:
            if pid not in ids:
                r.err("variantes.csv", "formats pour un produit inconnu : « %s »" % pid)

    # ---- Articles ----
    articles = []
    ch = os.path.join(b, "articles.json")
    if os.path.exists(ch):
        try:
            with io.open(ch, encoding="utf-8") as f:
                articles = json.load(f)
        except json.JSONDecodeError as e:
            r.err("articles.json", "JSON invalide (ligne %d) : %s" % (e.lineno, e.msg))
        for a in articles:
            for im in [a.get("image")] + ([a["inline"].get("image")] if a.get("inline") else []):
                if im and not os.path.exists(os.path.join(root, im)):
                    r.err("articles.json, %s" % a.get("id"), "image introuvable : %s" % im)

    # ---- Formats découverte non publiés (catalogue.decouverte = false) ----
    if decouverte_masques:
        r.avert("catalogue.decouverte", "%d format(s) découverte gardé(s) dans variantes.csv mais non publié(s)"
                % decouverte_masques)

    # ---- Fiches d'exemple non publiées (catalogue.exemples = false) ----
    # Elles restent dans les CSV (d'autres boutiques de démonstration peuvent
    # s'en servir) mais n'entrent ni dans data.js ni dans data/*.json.
    masquees = [p["id"] for p in produits if p["provisoire"]] if not publier_exemples else []
    if masquees:
        produits = [p for p in produits if not p["provisoire"]]
        r.avert("catalogue.exemples", "%d fiche(s) d'exemple gardée(s) dans les sources mais non publiée(s) : %s"
                % (len(masquees), ", ".join(masquees)))

    # ---- Avertissements utiles au marchand ----
    sans_prix = sum(1 for p in produits for s in p["sizes"] if s["price_xof"] is None)
    if sans_prix:
        r.avert("variantes.csv", "%d format(s) sans prix : affichés « Prix bientôt », non achetables" % sans_prix)
    for p in produits:
        if not p["provisoire"] and all(s["price_xof"] is None for s in p["sizes"]):
            r.avert("catalogue.csv", "« %s » n'a aucun format avec prix : il ne peut pas être acheté" % p["id"])
    exemples = [p["id"] for p in produits if p["provisoire"]]
    if exemples:
        r.avert("catalogue.csv", "%d fiche(s) d'exemple, non vendues : %s" % (len(exemples), ", ".join(exemples)))
    return produits, marques, articles


def lire_general(root, b, r, noms_marques, depuis):
    """Profil « général » : un produit par ligne, des formats libres (« 250 g », « Lot de 3 »).
    Les champs propres au parfum restent vides : la fiche n'affiche que ce qui existe."""
    variantes = {}
    for i, d in lire_csv(os.path.join(b, "variantes.csv"), COLONNES_VAR_GEN, r, "variantes.csv"):
        L = Lecteur(r, "variantes.csv", i)
        pid = L.texte(d, "id_produit", True)
        fmt = L.texte(d, "format", True)
        prix = L.entier(d, "prix", 0)
        promo = L.entier(d, "prix_promo", 0)
        if promo is not None and (prix is None or promo >= prix):
            L.err("prix_promo", "doit être inférieur au prix (et le prix doit être renseigné)")
        liste = variantes.setdefault(pid, [])
        if any(x["label"] == fmt for x in liste):
            L.err("format", "le format « %s » est en double pour « %s »" % (fmt, pid))
        s = {"ml": len(liste) + 1, "label": fmt, "price_xof": prix, "decouverte": False}
        if promo is not None:
            s["promo_xof"] = promo
        liste.append(s)
    produits, ids = [], {}
    for i, d in lire_csv(os.path.join(b, "catalogue.csv"), COLONNES_GEN, r, "catalogue.csv"):
        L = Lecteur(r, "catalogue.csv", i)
        pid = L.identifiant(d, "id", ids)
        exemple = L.oui_non(d, "exemple", False)
        tailles = variantes.get(pid, [])
        if not tailles:
            L.err("id", "aucun format dans variantes.csv pour « %s »" % pid)
        images = L.liste(d, "images")
        if not images:
            L.err("images", "au moins une image")
        for im in images:
            if not os.path.exists(os.path.join(root, im)):
                L.err("images", "image introuvable : %s" % im)
        marque = L.texte(d, "marque", True)
        if marque and not exemple and marque not in noms_marques:
            L.err("marque", "« %s » absente de marques.csv" % marque)
        details = []
        for x in L.liste(d, "details"):
            if ":" not in x:
                L.err("details", "« Nom : valeur » attendu, lu : « %s »" % x)
                continue
            k, v = x.split(":", 1)
            details.append([k.strip(), v.strip()])
        pack = L.oui_non(d, "fond_clair", None)
        if pack is None:
            pack = bool(images) and os.path.exists(os.path.join(root, images[0]))                 and fond_clair_auto(root, images[0])
        cat = L.texte(d, "categorie", True)
        produits.append({
            "id": pid, "name": L.texte(d, "nom", True), "maison": marque, "year": None, "gender": "",
            "family": cat, "famille": cat, "concentration": "",
            "notes": {"top": [], "heart": [], "base": []}, "sizes": tailles, "images": images,
            "description": L.texte(d, "description", True),
            "featured": L.oui_non(d, "mise_en_avant", False), "nouveau": L.oui_non(d, "nouveau", False),
            "promo": any("promo_xof" in s for s in tailles), "type": "article", "provisoire": exemple,
            "pack": pack, "details": details,
        })
    for pid in variantes:
        if pid not in ids:
            r.err("variantes.csv", "formats pour un produit inconnu : « %s »" % pid)
    return produits


ENTETE_DATA = ("/* data.js — GÉNÉRÉ par tools/construire.py depuis boutique/ "
               "(catalogue.csv, variantes.csv, marques.csv, articles.json). Ne pas modifier à la main. */")


def data_js(produits, marques, articles, entete=ENTETE_DATA):
    js = [entete,
          "window.AURA_DATA = {",
          "  parfums: %s," % json.dumps(produits, ensure_ascii=False),
          "  maisons: %s," % json.dumps(marques, ensure_ascii=False),
          "  articles: %s" % json.dumps(articles, ensure_ascii=False),
          "};",
          "window.loadData = async function (name) { return (window.AURA_DATA || {})[name] || null; };"]
    return "\n".join(js) + "\n"


def json_texte(obj):
    return json.dumps(obj, ensure_ascii=False, indent=2) + "\n"
