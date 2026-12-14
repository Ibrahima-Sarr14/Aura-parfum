# -*- coding: utf-8 -*-
"""
Tests de la détection des secrets dans boutique.json (tools/construire.py).

    python -I tools/test_construire_secrets.py

Toutes les clés sont FICTIVES et fabriquées à l'exécution (aucune n'est écrite
telle quelle dans ce fichier, pour ne pas ressembler à une fuite).
"""
import base64, copy, json, os, random, string, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import construire  # noqa: E402

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ALEA = random.Random(1408)


def alea(n, alphabet=string.ascii_letters + string.digits):
    return "".join(ALEA.choice(alphabet) for _ in range(n))


def b64(o):
    return base64.urlsafe_b64encode(json.dumps(o).encode()).decode().rstrip("=")


def jwt(role):
    return b64({"alg": "HS256", "typ": "JWT"}) + "." + b64({"iss": "supabase", "role": role, "ref": "exempletest"}) + "." + alea(43)


def config(**champs):
    with open(os.path.join(RACINE, "boutique", "boutique.json"), encoding="utf-8") as f:
        c = json.load(f)
    c = copy.deepcopy(c)
    c.update(champs)
    return c


def erreurs(c):
    r = construire.Rapport()
    construire.verifier(c, r)
    return r.erreurs


URL = "https://exempletest.supabase.co"


class Secrets(unittest.TestCase):
    def test_configuration_actuelle_sans_erreur(self):
        self.assertEqual(erreurs(config()), [])

    def test_cle_publishable_acceptee(self):
        self.assertEqual(erreurs(config(supabaseUrl=URL, supabaseAnonKey="sb_publish" + "able_" + alea(30))), [])

    def test_ancienne_cle_anon_acceptee(self):
        self.assertEqual(erreurs(config(supabaseUrl=URL, supabaseAnonKey=jwt("anon"))), [])

    def test_sb_secret_refusee(self):
        e = erreurs(config(supabaseUrl=URL, supabaseAnonKey="sb_sec" + "ret_" + alea(30)))
        self.assertTrue(any("supabaseAnonKey" in x and "sb_secret" in x for x in e), e)

    def test_service_role_refusee(self):
        e = erreurs(config(supabaseUrl=URL, supabaseAnonKey=jwt("service_role")))
        self.assertTrue(any("supabaseAnonKey" in x and "service_role" in x for x in e), e)

    def test_autre_texte_refuse_comme_cle(self):
        e = erreurs(config(supabaseUrl=URL, supabaseAnonKey="n-importe-quoi"))
        self.assertTrue(any("clé publique attendue" in x for x in e), e)

    def test_secret_dans_un_autre_champ(self):
        c = config()
        c["bandeau"] = "contact " + "sb_sec" + "ret_" + alea(30)
        e = erreurs(c)
        self.assertTrue(any(x.startswith("bandeau") and "sb_secret" in x for x in e), e)

    def test_secret_dans_une_liste_imbriquee(self):
        c = config()
        c["payments"] = copy.deepcopy(c["payments"])
        c["payments"][0]["note"] = jwt("service_role")
        e = erreurs(c)
        self.assertTrue(any(x.startswith("payments[1].note") for x in e), e)

    def test_autres_secrets_connus(self):
        fictifs = {
            "jeton Supabase personnel": "sb" + "p_" + alea(40, string.ascii_lowercase + string.digits),
            "Stripe": "sk" + "_live_" + alea(24),
            "GitHub": "gh" + "p_" + alea(36),
            "AWS": "AK" + "IA" + alea(16, string.ascii_uppercase + string.digits),
            "clé privée": "-----BEGIN " + "PRIVATE KEY-----",
            "base de données": "postgresql://postgres:" + alea(12) + "@db.exempletest.supabase.co:5432/postgres",
        }
        for nom, v in fictifs.items():
            c = config()
            c["bandeau"] = v
            self.assertTrue(any(x.startswith("bandeau") for x in erreurs(c)), nom)

    def test_le_message_ne_reproduit_pas_la_cle(self):
        cle = "sb_sec" + "ret_" + alea(30)
        e = erreurs(config(supabaseUrl=URL, supabaseAnonKey=cle))
        self.assertFalse(any(cle in x for x in e))


if __name__ == "__main__":
    unittest.main(verbosity=2)
