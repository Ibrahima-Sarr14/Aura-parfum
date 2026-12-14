# -*- coding: utf-8 -*-
"""
Tests de la détection des secrets dans les fichiers publics
(tools/secrets_publics.py et son contrôle dans tools/construire.py).

    python -I tools/test_secrets_publics.py

Toutes les clés sont FICTIVES et fabriquées à l'exécution (aucune n'est écrite
telle quelle dans ce fichier, pour ne pas ressembler à une fuite). Les essais de
construction se font dans une copie temporaire de la boutique de démonstration
(demos/comptoir) : le dépôt n'est jamais modifié.
"""
import base64, contextlib, io, json, os, random, shutil, string, sys, tempfile, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import construire  # noqa: E402
import secrets_publics as sp  # noqa: E402

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO = os.path.join(RACINE, "demos", "comptoir")
ALEA = random.Random(2026)


def alea(n, alphabet=string.ascii_letters + string.digits):
    return "".join(ALEA.choice(alphabet) for _ in range(n))


def b64(o):
    return base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")


def jwt(role):
    return b64({"alg": "HS256", "typ": "JWT"}) + "." + b64({"iss": "supabase", "role": role, "ref": "exempletest"}) + "." + alea(43)


SECRETE = lambda: "sb_sec" + "ret_" + alea(32)          # noqa: E731
PUBLISHABLE = lambda: "sb_publish" + "able_" + alea(32)  # noqa: E731
URL = "https://exempletest.supabase.co"


def lire(ch):
    with io.open(ch, encoding="utf-8") as f:
        return f.read()


def ecrire(ch, texte):
    os.makedirs(os.path.dirname(ch), exist_ok=True)
    with io.open(ch, "w", encoding="utf-8", newline="\n") as f:
        f.write(texte)


class Motifs(unittest.TestCase):
    """Ce qui est refusé, ce qui est permis."""

    def noms(self, texte):
        return [n for n, _ in sp.analyser(texte)]

    def test_sb_secret_refusee(self):
        self.assertTrue(self.noms('var k = "%s";' % SECRETE()))

    def test_jwt_service_role_refuse(self):
        self.assertIn("jeton JWT de rôle « service_role »", self.noms("key: '%s'" % jwt("service_role")))

    def test_jwt_authenticated_refuse(self):
        # jeton d'un utilisateur copié dans un fichier : il donnerait accès à son compte
        self.assertTrue(self.noms(jwt("authenticated")))

    def test_variable_service_role_refusee(self):
        self.assertTrue(self.noms("SUPABASE_SERVICE_ROLE_KEY=" + alea(40)))
        self.assertTrue(self.noms('"SUPABASE_SECRET_KEYS": "' + alea(40) + '"'))

    def test_autres_secrets_refuses(self):
        for v in ("sb" + "p_" + alea(40), "sk_" + "live_" + alea(24), "gh" + "p_" + alea(36),
                  "postgresql://admin:" + alea(12) + "@db.exemple.test:5432/postgres"):
            self.assertTrue(self.noms(v), v)

    def test_cle_publishable_permise(self):
        self.assertEqual(self.noms('"supabaseAnonKey": "%s"' % PUBLISHABLE()), [])

    def test_ancienne_cle_anon_permise(self):
        self.assertEqual(self.noms('"supabaseAnonKey": "%s"' % jwt("anon")), [])
        self.assertEqual(self.noms("SUPABASE_ANON_KEY=" + jwt("anon")), [])

    def test_exemples_de_documentation_permis(self):
        # « sb_secret_… », noms de variables sans valeur, adresse locale par défaut de l'outil Supabase
        self.assertEqual(self.noms("Clé `sb_secret_…` ; variable SUPABASE_SERVICE_ROLE_KEY ; "
                                   "postgresql://postgres:postgres@127.0.0.1:54322/postgres"), [])

    def test_valeur_jamais_affichee(self):
        cle = SECRETE()
        trouves = sp.analyser(cle)
        self.assertTrue(trouves)
        for _, extrait in trouves:
            self.assertNotIn(cle, extrait)
            self.assertLess(len(extrait), 15)

    def test_bibliotheque_supabase_js_permise(self):
        # elle contient le préfixe « sb_secret_ » (reconnaissance des clés), sans clé
        lib = os.path.join(RACINE, "assets", "vendor", "supabase-js-2.120.0.umd.js")
        self.assertIn("sb_secret_", lire(lib))
        self.assertEqual(sp.analyser_fichier(lib), [])


class Depot(unittest.TestCase):
    """Le dépôt tel qu'il est."""

    def test_depot_sans_secret(self):
        self.assertEqual(sp.analyser_dossier(RACINE), {})

    def test_copies_et_configurations_analysees(self):
        vus = {os.path.relpath(f, RACINE).replace(os.sep, "/") for f in sp.fichiers(RACINE)}
        for f in ("assets/js/config.js", "assets/js/api.js", "boutique/boutique.json", "index.html",
                  "demos/comptoir/boutique/boutique.json"):
            self.assertIn(f, vus)
        # _archive/ (ancien aura-vercel/, vercel.json, schema.sql) reste local et n'est jamais analysé.
        self.assertFalse(any(v.startswith("_archive/") for v in vus))

    def test_fichiers_env_locaux_ignores(self):
        with tempfile.TemporaryDirectory() as d:
            ecrire(os.path.join(d, ".env"), "SUPABASE_SECRET_KEYS=" + SECRETE())
            ecrire(os.path.join(d, "supabase", ".env.local"), "X=" + SECRETE())
            self.assertEqual(sp.analyser_dossier(d), {})

    def test_outil_en_ligne_de_commande(self):
        with tempfile.TemporaryDirectory() as d:
            ecrire(os.path.join(d, "a.js"), "var ok = '%s';" % PUBLISHABLE())
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(sp.main(["x", d]), 0)
            cle = SECRETE()
            ecrire(os.path.join(d, "b.js"), "var k = '%s';" % cle)
            sortie = io.StringIO()
            with contextlib.redirect_stdout(sortie):
                self.assertEqual(sp.main(["x", d]), 1)
            self.assertIn("b.js:1", sortie.getvalue())
            self.assertNotIn(cle, sortie.getvalue())


class Construction(unittest.TestCase):
    """construire.py refuse de générer ou de valider des fichiers publics avec un secret."""

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="aura-test-secrets-")
        self.base = os.path.join(self.tmp, "boutique-test")
        for d in ("boutique", "modele", "img", os.path.join("assets", "img")):
            if os.path.isdir(os.path.join(DEMO, d)):
                shutil.copytree(os.path.join(DEMO, d), os.path.join(self.base, d))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def construire(self, *opts):
        sortie = io.StringIO()
        with contextlib.redirect_stdout(sortie):
            code = construire.main(["construire.py", "--boutique", self.base] + list(opts))
        return code, sortie.getvalue()

    def regler(self, **champs):
        ch = os.path.join(self.base, "boutique", "boutique.json")
        c = json.loads(lire(ch))
        c.update(champs)
        ecrire(ch, json.dumps(c, ensure_ascii=False, indent=2))

    def test_construction_propre(self):
        code, out = self.construire()
        self.assertEqual(code, 0, out)
        self.assertEqual(sp.analyser_dossier(self.base), {})

    def test_cle_publishable_generee_et_permise(self):
        cle = PUBLISHABLE()
        self.regler(supabaseUrl=URL, supabaseAnonKey=cle)
        code, out = self.construire()
        self.assertEqual(code, 0, out)
        self.assertIn(cle, lire(os.path.join(self.base, "assets", "js", "config.js")))
        self.assertEqual(sp.analyser_dossier(self.base), {})   # aucun fichier public généré n'a de secret

    def test_ancienne_cle_anon_generee_et_permise(self):
        self.regler(supabaseUrl=URL, supabaseAnonKey=jwt("anon"))
        code, out = self.construire()
        self.assertEqual(code, 0, out)
        self.assertEqual(sp.analyser_dossier(self.base), {})

    def test_secret_dans_boutique_json(self):
        cle = SECRETE()
        self.regler(supabaseUrl=URL, supabaseAnonKey=cle)
        code, out = self.construire()
        self.assertEqual(code, 1, out)
        self.assertIn("rien n'a été généré", out)
        self.assertNotIn(cle, out)
        self.assertFalse(os.path.exists(os.path.join(self.base, "assets", "js", "config.js")))

    def test_secret_ailleurs_dans_boutique_json(self):
        self.regler(note=jwt("service_role"))
        code, out = self.construire("--verifier")
        self.assertEqual(code, 1, out)

    def test_secret_dans_config_js_modifie_a_la_main(self):
        self.assertEqual(self.construire()[0], 0)
        ch = os.path.join(self.base, "assets", "js", "config.js")
        ecrire(ch, lire(ch) + "\nwindow.AURA_CONFIG.supabaseAnonKey = '%s';\n" % SECRETE())
        code, out = self.construire("--verifier")
        self.assertEqual(code, 1, out)
        self.assertIn("assets/js/config.js", out)

    def test_secret_dans_un_fichier_js(self):
        self.assertEqual(self.construire()[0], 0)
        ecrire(os.path.join(self.base, "assets", "js", "outil.js"), "var k = '%s';\n" % jwt("service_role"))
        code, out = self.construire("--verifier")
        self.assertEqual(code, 1, out)
        self.assertIn("outil.js", out)

    def test_secret_dans_un_fichier_html(self):
        self.assertEqual(self.construire()[0], 0)
        ch = os.path.join(self.base, "contact.html")
        ecrire(ch, lire(ch).replace("</body>", "<script>var k='%s'</script></body>" % SECRETE()))
        code, out = self.construire("--verifier")
        self.assertEqual(code, 1, out)
        self.assertIn("contact.html", out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
