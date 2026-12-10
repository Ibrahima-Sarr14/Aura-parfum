"""Crée une nouvelle boutique à partir du modèle, sans toucher aux autres.

    python tools/nouvelle_boutique.py --id ma-boutique --nom "Ma Boutique"

Options :
    --dossier DOSSIER   où créer la boutique (par défaut : boutiques/ID)
    --depuis DOSSIER    boutique de départ (par défaut : modele/boutique-vierge)
    --sans-construire   ne pas lancer la construction à la fin

Ce que fait la commande :
  1. vérifie que l'identifiant est libre (aucune autre boutique du dépôt ne
     l'utilise : il préfixe le panier et les favoris dans le navigateur) ;
  2. copie les sources de la boutique de départ (réglages, catalogue, textes,
     thème, images, pages propres), jamais les fichiers générés ;
  3. y écrit l'identifiant et le nom, remplace le nom de la boutique de départ
     dans le catalogue, et dessine un logo provisoire aux initiales (si Pillow
     est installé) ;
  4. construit la boutique dans son dossier.

La nouvelle boutique démarre en mode démonstration (« modeDemo ») : bandeau
visible, aucune commande envoyée à un vrai numéro. Elle passe en service quand
le commerçant a remplacé les exemples et rempli ses coordonnées (voir
docs/creer-une-boutique.md). Aucune autre boutique n'est modifiée.
"""
import io, json, os, re, shutil, subprocess, sys
from collections import OrderedDict

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ID_OK = re.compile(r"^[a-z0-9][a-z0-9-]{1,30}$")
# Fichiers produits par tools/construire.py : jamais copiés d'une boutique à l'autre
GENERES_DOSSIERS = ("assets/css", "assets/js", "assets/fonts", "assets/vendor")


def erreur(msg):
    print("ERREUR : " + msg)
    sys.exit(1)


def lire_json(chemin):
    with io.open(chemin, encoding="utf-8") as f:
        return json.load(f, object_pairs_hook=OrderedDict)


def ecrire_json(chemin, obj):
    with io.open(chemin, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(obj, ensure_ascii=False, indent=2) + "\n")


def ids_existants():
    """Identifiants déjà pris : la boutique racine, demos/*, boutiques/*."""
    pris = {}
    candidats = [os.path.join(RACINE, "boutique", "boutique.json"),
                 os.path.join(RACINE, "modele", "boutique-vierge", "boutique", "boutique.json")]
    for parent in ("demos", "boutiques"):
        d = os.path.join(RACINE, parent)
        if os.path.isdir(d):
            for n in sorted(os.listdir(d)):
                candidats.append(os.path.join(d, n, "boutique", "boutique.json"))
    for c in candidats:
        if os.path.isfile(c):
            try:
                rel = os.path.relpath(os.path.dirname(os.path.dirname(c)), RACINE).replace(os.sep, "/")
                pris[lire_json(c).get("id")] = "la boutique principale (racine du projet)" if rel == "." else rel
            except ValueError:
                pass
    return pris


def copier_sources(src, dst):
    for base, dossiers, fichiers in os.walk(src):
        rel = os.path.relpath(base, src).replace("\\", "/")
        rel = "" if rel == "." else rel
        dossiers[:] = [d for d in dossiers if (rel + "/" + d).lstrip("/") not in GENERES_DOSSIERS]
        for f in fichiers:
            if rel == "" and f.endswith(".html"):
                continue  # pages générées
            if f.startswith("._") or f in (".DS_Store", "Thumbs.db"):
                continue
            os.makedirs(os.path.join(dst, rel), exist_ok=True)
            shutil.copy2(os.path.join(base, f), os.path.join(dst, rel, f))


def remplacer_marque_csv(chemin, ancien, nouveau):
    if not os.path.isfile(chemin):
        return
    with io.open(chemin, encoding="utf-8-sig", newline="") as f:
        texte = f.read()
    # Uniquement les cellules entières égales à l'ancien nom (colonnes marque / nom)
    texte = re.sub(r"(?m)(^|;)" + re.escape(ancien) + r"(?=;|\r?$)", lambda m: m.group(1) + nouveau, texte)
    with io.open(chemin, "w", encoding="utf-8-sig", newline="") as f:
        f.write(texte)


def initiales(nom):
    mots = [m for m in re.split(r"[\s\-’']+", nom) if m and m[0].isalnum()]
    return ("".join(m[0] for m in mots[:2]) or nom[:2]).upper()


def dessiner_logos(dossier_img, nom, fond=(47, 93, 98), texte=(243, 236, 224)):
    """Logo provisoire aux initiales. Renvoie False si Pillow manque."""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        return False

    def police(t):
        for f in ("georgiab.ttf", "georgia.ttf", "DejaVuSerif-Bold.ttf", "arialbd.ttf", "arial.ttf", "DejaVuSans-Bold.ttf"):
            try:
                return ImageFont.truetype(f, t)
            except OSError:
                pass
        return ImageFont.load_default()

    ini = initiales(nom)

    def medaillon(taille):
        im = Image.new("RGBA", (taille, taille), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        d.ellipse((0, 0, taille - 1, taille - 1), fill=fond)
        f = police(int(taille * .42))
        b = d.textbbox((0, 0), ini, font=f)
        d.text(((taille - b[2] - b[0]) / 2, (taille - b[3] - b[1]) / 2), ini, font=f, fill=texte)
        return im

    os.makedirs(dossier_img, exist_ok=True)
    medaillon(512).save(os.path.join(dossier_img, "logo-rond.png"))
    medaillon(32).save(os.path.join(dossier_img, "favicon-32.png"))
    medaillon(64).save(os.path.join(dossier_img, "favicon-64.png"))
    medaillon(180).convert("RGB").save(os.path.join(dossier_img, "apple-touch-icon.png"))
    im = Image.new("RGBA", (700, 560), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    m = medaillon(300)
    im.paste(m, (200, 40), m)
    f = police(58 if len(nom) <= 16 else 40)
    b = d.textbbox((0, 0), nom.upper(), font=f)
    d.text(((700 - b[2]) / 2, 400), nom.upper(), font=f, fill=texte)
    im.save(os.path.join(dossier_img, "logo-complet.png"))
    im = Image.new("RGB", (1200, 630), fond)
    d = ImageDraw.Draw(im)
    d.text((70, 260), nom, font=police(64), fill=texte)
    im.save(os.path.join(dossier_img, "partage.jpg"), quality=86)
    return True


def main(argv):
    args = {"--dossier": None, "--depuis": "modele/boutique-vierge"}
    construire = True
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--sans-construire":
            construire = False
            i += 1
        elif a in ("--id", "--nom", "--dossier", "--depuis") and i + 1 < len(argv):
            args[a] = argv[i + 1]
            i += 2
        else:
            erreur("option inconnue : %s\n%s" % (a, __doc__.split("Ce que fait")[0]))
    ident, nom = args.get("--id"), (args.get("--nom") or "").strip()
    if not ident or not nom:
        erreur("--id et --nom sont obligatoires. Exemple :\n"
               "  python tools/nouvelle_boutique.py --id ma-boutique --nom \"Ma Boutique\"")
    if not ID_OK.match(ident):
        erreur("identifiant « %s » invalide : minuscules, chiffres et tirets, 2 à 31 caractères" % ident)
    pris = ids_existants()
    if ident in pris:
        erreur("l'identifiant « %s » est déjà utilisé par %s. Deux boutiques servies depuis le même site"
               " mélangeraient leurs paniers : choisissez-en un autre." % (ident, pris[ident]))

    src = os.path.join(RACINE, args["--depuis"])
    if not os.path.isfile(os.path.join(src, "boutique", "boutique.json")):
        erreur("boutique de départ introuvable : %s/boutique/boutique.json" % args["--depuis"])
    rel_dst = args["--dossier"] or "boutiques/" + ident
    dst = os.path.join(RACINE, rel_dst)
    if os.path.abspath(dst) == os.path.abspath(RACINE) or not os.path.abspath(dst).startswith(RACINE + os.sep):
        erreur("le dossier doit être un sous-dossier du projet, autre que la racine (boutique Aura)")
    if os.path.exists(dst):
        erreur("le dossier %s existe déjà : rien n'a été modifié." % rel_dst)

    copier_sources(src, dst)

    # Réglages : identité de la nouvelle boutique
    p = os.path.join(dst, "boutique", "boutique.json")
    c = lire_json(p)
    ancien = c.get("brand", "")
    c["id"] = ident
    c["brand"] = nom
    c["brandCaps"] = nom.upper()
    c["siteUrl"] = "https://exemple.invalid/%s/" % ident
    ecrire_json(p, c)
    for csv in ("catalogue.csv", "marques.csv"):
        remplacer_marque_csv(os.path.join(dst, "boutique", csv), ancien, nom)

    logos = dessiner_logos(os.path.join(dst, "assets", "img"), nom)

    print("Boutique « %s » créée dans %s (identifiant : %s)." % (nom, rel_dst, ident))
    if not logos:
        print("  Pillow absent : le logo provisoire de la boutique de départ a été gardé.")
    print()
    if construire:
        r = subprocess.call([sys.executable, "-I", os.path.join(RACINE, "tools", "construire.py"), "--boutique", rel_dst])
        if r != 0:
            print("La construction a signalé des erreurs : corrigez-les puis relancez\n"
                  "  python tools/construire.py --boutique " + rel_dst)
            return r
    print("\nÉtapes suivantes : docs/creer-une-boutique.md\n"
          "Après chaque modification : python tools/construire.py --boutique " + rel_dst)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
