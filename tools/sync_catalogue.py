# -*- coding: utf-8 -*-
"""
sync_catalogue.py — Prépare l'import du catalogue de la boutique dans la base
Supabase (PostgreSQL).

Lit les mêmes sources que le site (boutique/catalogue.csv, variantes.csv,
marques.csv, boutique.json) avec les mêmes règles (tools/catalogue.py) :
seuls les produits et formats PUBLIÉS sur le site sont importés. Les fiches
d'exemple et les formats masqués (découverte, sans prix) restent dans les CSV.

Produit supabase/seed.sql : des « upsert » idempotents. L'exécuter deux fois
ne crée aucun doublon et ne réécrit pas l'historique des prix si rien n'a
changé. Un produit ou un format retiré du site est désactivé (is_active =
false), jamais supprimé : d'anciennes commandes peuvent y faire référence.

Les prix gardent le statut « démonstration » tant que boutique.json →
demoPrices vaut true.

Utilisation :
    python tools/sync_catalogue.py             écrit supabase/seed.sql
    python tools/sync_catalogue.py --verifier  contrôle seulement (n'écrit rien)

Contrôles : erreurs du catalogue (comme construire.py), identifiants, SKU en
double, promotions, cohérence exacte avec assets/js/data.js (le site publié).
Python 3 seul, aucune bibliothèque externe.
"""
import io, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import catalogue  # noqa: E402  (tools/catalogue.py)

SORTIE = os.path.join(ROOT, "supabase", "seed.sql")
DATA_JS = os.path.join(ROOT, "assets", "js", "data.js")
SKU = re.compile(r"^[A-Z0-9]+(?:-[A-Z0-9]+)*$")


class Rapport:
    def __init__(self):
        self.erreurs, self.avertissements = [], []

    def err(self, champ, msg):
        self.erreurs.append("%s : %s" % (champ, msg))

    def avert(self, champ, msg):
        self.avertissements.append("%s : %s" % (champ, msg))


# ---------- SQL ----------------------------------------------------------
def q(v):
    """Littéral SQL sûr (chaînes doublées, NULL, booléens, entiers)."""
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    s = str(v)
    if "\x00" in s:
        raise ValueError("caractère nul interdit")
    return "'" + s.replace("'", "''") + "'"


def tableau(valeurs):
    return "array[" + ", ".join(q(v) for v in valeurs) + "]::text[]" if valeurs else "'{}'::text[]"


def sku_de(pid, ml):
    return ("%s-%d" % (pid, ml)).upper()


# ---------- Lecture --------------------------------------------------------
def charger(r):
    try:
        with io.open(os.path.join(ROOT, "boutique", "boutique.json"), encoding="utf-8") as f:
            reglages = json.load(f)
    except (OSError, json.JSONDecodeError) as e:
        r.err("boutique.json", "illisible : %s" % e)
        return None
    produits, marques, _ = catalogue.construire(ROOT, reglages, r)
    return reglages, produits, marques


def publies(produits):
    """Produits et formats tels que le site les vend (mêmes règles que core.js)."""
    out = []
    for p in produits:
        if p.get("provisoire"):
            continue
        tailles = [s for s in p["sizes"] if s.get("price_xof") is not None]
        if tailles:
            out.append((p, tailles))
    return out


def lire_data_js():
    """Parfums publiés par le site (assets/js/data.js) : {(id, ml): (prix, promo)}."""
    with io.open(DATA_JS, encoding="utf-8") as f:
        for ligne in f:
            ligne = ligne.strip()
            if ligne.startswith("parfums:"):
                liste = json.loads(ligne[len("parfums:"):].strip().rstrip(","))
                return {(p["id"], s["ml"]): (s.get("price_xof"), s.get("promo_xof"))
                        for p in liste if not p.get("provisoire")
                        for s in p["sizes"] if s.get("price_xof") is not None}
    raise ValueError("ligne « parfums: » introuvable dans data.js")


# ---------- Contrôles --------------------------------------------------------
def controler(reglages, items, marques, r):
    noms_marques = {m["name"] for m in marques}
    ids_marques = {}
    for m in marques:
        mid = catalogue.proposer_id(m["name"])
        if not mid:
            r.err("marques.csv", "« %s » : identifiant de marque impossible à former" % m["name"])
        elif mid in ids_marques:
            r.err("marques.csv", "« %s » et « %s » donnent le même identifiant « %s »"
                  % (m["name"], ids_marques[mid], mid))
        ids_marques[mid] = m["name"]
    skus = {}
    for p, tailles in items:
        if p["maison"] not in noms_marques:
            r.err("catalogue.csv, %s" % p["id"], "marque « %s » absente de marques.csv" % p["maison"])
        for s in tailles:
            sku = sku_de(p["id"], s["ml"])
            if not SKU.match(sku) or len(sku) > 80:
                r.err("variantes.csv, %s" % p["id"], "SKU invalide : %s" % sku)
            if sku in skus:
                r.err("variantes.csv, %s" % p["id"], "SKU en double : %s" % sku)
            skus[sku] = p["id"]
            if not isinstance(s["price_xof"], int) or s["price_xof"] < 1:
                r.err("variantes.csv, %s %s ml" % (p["id"], s["ml"]), "prix invalide")
            promo = s.get("promo_xof")
            if promo is not None and not (0 < promo < s["price_xof"]):
                r.err("variantes.csv, %s %s ml" % (p["id"], s["ml"]), "promotion incohérente")
    # Le site publié et la base doivent proposer exactement les mêmes prix.
    try:
        site = lire_data_js()
    except (OSError, ValueError) as e:
        r.err("assets/js/data.js", "illisible : %s" % e)
        return
    base = {(p["id"], s["ml"]): (s["price_xof"], s.get("promo_xof")) for p, t in items for s in t}
    for k in sorted(set(site) - set(base)):
        r.err("data.js", "format publié sur le site mais absent de l'import : %s %s ml" % k)
    for k in sorted(set(base) - set(site)):
        r.err("data.js", "format importé mais absent du site : %s %s ml (relancer construire.py ?)" % k)
    for k in sorted(set(site) & set(base)):
        if site[k] != base[k]:
            r.err("data.js", "prix différent pour %s %s ml : site %s, import %s" % (k[0], k[1], site[k], base[k]))
    for i, z in enumerate(reglages.get("delivery") or []):
        if not z.get("group") or not z.get("cities"):
            r.err("boutique.json delivery[%d]" % i, "groupe et villes obligatoires")
    if not reglages.get("payments"):
        r.err("boutique.json payments", "aucun moyen de paiement")


# ---------- Génération -------------------------------------------------------
def generer(reglages, items, marques):
    demo = reglages.get("demoPrices", True) is not False
    L = []
    a = L.append
    a("-- =========================================================================")
    a("-- supabase/seed.sql — GÉNÉRÉ par tools/sync_catalogue.py. Ne pas modifier à la main.")
    a("-- Source : boutique/ (catalogue.csv, variantes.csv, marques.csv, boutique.json).")
    a("-- Idempotent : peut être exécuté plusieurs fois sans créer de doublon.")
    a("-- %d produits · %d formats · prix de démonstration : %s"
      % (len(items), sum(len(t) for _, t in items), "oui" if demo else "non"))
    a("-- =========================================================================")
    a("begin;")
    a("")
    a("-- ---------- Marques ----------")
    utiles = sorted({p["maison"] for p, _ in items})
    pays = {m["name"]: m for m in marques}
    for nom in utiles:
        m = pays[nom]
        a("insert into public.brands as t (id, name, country, founded_year, is_active) values (%s, %s, %s, %s, true)"
          % (q(catalogue.proposer_id(nom)), q(nom), q(m.get("pays") or None), q(m.get("annee"))))
        a("  on conflict (id) do update set name = excluded.name, country = excluded.country,"
          " founded_year = excluded.founded_year, is_active = true")
        a("  where (t.name, t.country, t.founded_year, t.is_active)"
          " is distinct from (excluded.name, excluded.country, excluded.founded_year, true);")
    a("update public.brands set is_active = false where is_active and id <> all (%s);"
      % tableau([catalogue.proposer_id(n) for n in utiles]))
    a("")
    a("-- ---------- Produits ----------")
    for p, _ in items:
        cols = (q(p["id"]), q(catalogue.proposer_id(p["maison"])), q(p.get("type") or "parfum"), q(p["name"]),
                q(p.get("concentration") or None), q(p.get("gender") or None), q(p.get("family") or None),
                q(p.get("famille") or None), q(p.get("description") or None))
        a("insert into public.products as t (id, brand_id, type, name, concentration, gender, family, family_group,"
          " description, is_active) values (%s, true)" % ", ".join(cols))
        a("  on conflict (id) do update set brand_id = excluded.brand_id, type = excluded.type, name = excluded.name,"
          " concentration = excluded.concentration, gender = excluded.gender, family = excluded.family,"
          " family_group = excluded.family_group, description = excluded.description, is_active = true")
        a("  where (t.brand_id, t.type, t.name, t.concentration, t.gender, t.family, t.family_group, t.description,"
          " t.is_active) is distinct from (excluded.brand_id, excluded.type, excluded.name, excluded.concentration,"
          " excluded.gender, excluded.family, excluded.family_group, excluded.description, true);")
    a("update public.products set is_active = false where is_active and id <> all (%s);"
      % tableau([p["id"] for p, _ in items]))
    a("")
    a("-- ---------- Formats et prix (historique écrit par déclencheur si un prix change) ----------")
    for p, tailles in items:
        for s in tailles:
            a("insert into public.product_variants as t (product_id, sku, ml, price_xof, promo_xof, price_is_demo,"
              " is_discovery, is_active) values (%s, %s, %d, %d, %s, %s, %s, true)"
              % (q(p["id"]), q(sku_de(p["id"], s["ml"])), s["ml"], s["price_xof"], q(s.get("promo_xof")),
                 q(demo), q(bool(s.get("decouverte")))))
            a("  on conflict (product_id, ml) do update set price_xof = excluded.price_xof,"
              " promo_xof = excluded.promo_xof, price_is_demo = excluded.price_is_demo,"
              " is_discovery = excluded.is_discovery, is_active = true")
            a("  where (t.price_xof, t.promo_xof, t.price_is_demo, t.is_discovery, t.is_active)"
              " is distinct from (excluded.price_xof, excluded.promo_xof, excluded.price_is_demo,"
              " excluded.is_discovery, true);")
    a("update public.product_variants set is_active = false where is_active and sku <> all (%s);"
      % tableau([sku_de(p["id"], s["ml"]) for p, t in items for s in t]))
    a("")
    a("-- ---------- Zones de livraison (boutique.json → delivery) ----------")
    zones = []
    for i, z in enumerate(reglages.get("delivery") or []):
        zid = catalogue.proposer_id(z["group"])
        zones.append(zid)
        days = z.get("days") or [None, None]
        a("insert into public.delivery_zones as t (id, label, fee_xof, is_pickup, is_international, cities,"
          " min_days, max_days, sort_order, is_active) values (%s, %s, %s, %s, %s, %s, %s, %s, %d, true)"
          % (q(zid), q(z["group"]), q(z.get("fee")), q(bool(z.get("pickup"))),
             q(z["group"] == "CEDEAO"),   # même règle que checkout.js (zone hors Sénégal)
             tableau(z.get("cities") or []), q(days[0]), q(days[1] if len(days) > 1 else None), i))
        a("  on conflict (id) do update set label = excluded.label, fee_xof = excluded.fee_xof,"
          " is_pickup = excluded.is_pickup, is_international = excluded.is_international, cities = excluded.cities,"
          " min_days = excluded.min_days, max_days = excluded.max_days, sort_order = excluded.sort_order,"
          " is_active = true")
        a("  where (t.label, t.fee_xof, t.is_pickup, t.is_international, t.cities, t.min_days, t.max_days,"
          " t.sort_order, t.is_active) is distinct from (excluded.label, excluded.fee_xof, excluded.is_pickup,"
          " excluded.is_international, excluded.cities, excluded.min_days, excluded.max_days, excluded.sort_order, true);")
    a("update public.delivery_zones set is_active = false where is_active and id <> all (%s);" % tableau(zones))
    a("")
    a("-- ---------- Moyens de paiement (boutique.json → payments, sans paiement en ligne) ----------")
    ids = []
    for i, m in enumerate(reglages.get("payments") or []):
        ids.append(m["id"])
        a("insert into public.payment_methods as t (id, label, senegal_only, sort_order, is_active)"
          " values (%s, %s, %s, %d, true)" % (q(m["id"]), q(m["label"]), q(bool(m.get("senegalOnly"))), i))
        a("  on conflict (id) do update set label = excluded.label, senegal_only = excluded.senegal_only,"
          " sort_order = excluded.sort_order, is_active = true")
        a("  where (t.label, t.senegal_only, t.sort_order, t.is_active)"
          " is distinct from (excluded.label, excluded.senegal_only, excluded.sort_order, true);")
    a("update public.payment_methods set is_active = false where is_active and id <> all (%s);" % tableau(ids))
    a("")
    a("commit;")
    return "\n".join(L) + "\n"


def main(argv):
    verifier = "--verifier" in argv
    r = Rapport()
    lu = charger(r)
    items = []
    if lu:
        reglages, produits, marques = lu
        items = publies(produits)
        controler(reglages, items, marques, r)
    for m in r.avertissements:
        print("  avertissement  " + m)
    for m in r.erreurs:
        print("  ERREUR         " + m)
    if r.erreurs:
        print("\n%d erreur(s) : rien n'a été écrit." % len(r.erreurs))
        return 1
    n_formats = sum(len(t) for _, t in items)
    texte = generer(reglages, items, marques)
    if verifier:
        actuel = io.open(SORTIE, encoding="utf-8").read() if os.path.exists(SORTIE) else None
        etat = "à jour" if actuel == texte else "À RÉGÉNÉRER"
        print("Catalogue importable : %d produits · %d formats · %d marques. supabase/seed.sql : %s."
              % (len(items), n_formats, len({p["maison"] for p, _ in items}), etat))
        return 0 if actuel == texte else 2
    os.makedirs(os.path.dirname(SORTIE), exist_ok=True)
    with io.open(SORTIE, "w", encoding="utf-8", newline="\n") as f:
        f.write(texte)
    print("supabase/seed.sql écrit : %d produits · %d formats · %d marques · prix de démonstration : %s."
          % (len(items), n_formats, len({p["maison"] for p, _ in items}),
             "oui" if reglages.get("demoPrices", True) is not False else "non"))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
