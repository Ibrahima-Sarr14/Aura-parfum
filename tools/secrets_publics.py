# -*- coding: utf-8 -*-
"""
secrets_publics.py — Détection des secrets serveur dans les fichiers du dépôt.

Le dépôt est PUBLIC et le site est servi tel quel : un secret écrit dans un
fichier y est publié. Ce module repère les secrets serveur connus, sans jamais
afficher leur valeur. Les clés PUBLIQUES restent permises :
  · clé publishable Supabase (sb_publishable_…) ;
  · ancienne clé « anon » (JWT de rôle anon).

    python tools/secrets_publics.py            analyse tout le dépôt
    python tools/secrets_publics.py DOSSIER    analyse un autre dossier

Code de sortie 1 si un secret est trouvé. Utilisé aussi par construire.py.
Python 3 seul, aucune bibliothèque externe.
"""
import base64, json, os, re, sys

# Secrets serveur connus (motif, description). Une valeur trop courte (exemple
# de documentation « sb_secret_… ») n'est pas signalée.
MOTIFS = [
    (re.compile(r"sb_secret_[A-Za-z0-9_\-]{8,}"), "clé secrète Supabase (sb_secret_…)"),
    (re.compile(r"sbp_[A-Za-z0-9]{20,}"), "jeton d'accès personnel Supabase (sbp_…)"),
    (re.compile(r"(sk|rk)_(live|test)_[A-Za-z0-9]{10,}"), "clé secrète de paiement (Stripe)"),
    (re.compile(r"(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"), "jeton GitHub"),
    (re.compile(r"AKIA[0-9A-Z]{16}"), "clé d'accès AWS"),
    (re.compile(r"xox[abprs]-[A-Za-z0-9-]{10,}"), "jeton Slack"),
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"), "clé privée"),
    (re.compile(r"postgres(ql)?://[^\s:/@]+:[^\s@/]+@", re.I), "adresse de base de données avec mot de passe"),
]
JWT = re.compile(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
# Valeur affectée à une variable de secret serveur (SUPABASE_SERVICE_ROLE_KEY=…,
# SUPABASE_SECRET_KEYS: …) : signalée si elle ressemble à une vraie valeur.
AFFECTATION = re.compile(
    r"\b[A-Z0-9_]*(SERVICE_ROLE|SECRET)[A-Z0-9_]*\b[\"']?\s*[:=]\s*[\"']?([A-Za-z0-9_\-.+/]{24,})")

# Adresses locales publiques par défaut de l'outil Supabase (aucun secret).
PERMIS = [re.compile(r"postgres(ql)?://postgres:postgres@(127\.0\.0\.1|localhost)[:/]", re.I)]

# Fichiers lus comme du texte (les images, polices, classeurs ne sont pas lus).
EXTENSIONS = {".html", ".htm", ".js", ".mjs", ".cjs", ".ts", ".json", ".css", ".txt", ".md",
              ".yml", ".yaml", ".toml", ".xml", ".svg", ".webmanifest", ".map", ".csv",
              ".sql", ".py", ".sh", ".ps1", ".env", ".ini", ".cfg", ".conf"}
# Dossiers jamais publiés ni enregistrés (voir .gitignore) ou propres à la machine.
DOSSIERS_IGNORES = {".git", "_archive", "node_modules", "__pycache__", ".claude", ".vscode",
                    ".temp", ".branches"}
# Fichiers de secrets LOCAUX, exclus du dépôt par .gitignore : c'est leur place.
FICHIER_LOCAL = re.compile(r"^\.env(\..*)?$")


def role_jwt(cle):
    """Rôle inscrit dans un jeton JWT, ou None."""
    parts = cle.split(".")
    if len(parts) != 3:
        return None
    try:
        charge = parts[1] + "=" * (-len(parts[1]) % 4)
        return json.loads(base64.urlsafe_b64decode(charge).decode("utf-8")).get("role")
    except Exception:
        return None


def masquer(v):
    """Début reconnaissable d'une valeur, jamais la valeur entière."""
    return v[:10] + "…"


def analyser(texte):
    """[(description, extrait masqué)] des secrets serveur présents dans un texte."""
    trouves = []
    for motif, nom in MOTIFS:
        for m in motif.finditer(texte):
            if not any(p.match(texte, m.start()) for p in PERMIS):
                trouves.append((nom, masquer(m.group(0))))
    for jeton in JWT.findall(texte):
        role = role_jwt(jeton)
        if role and role != "anon":
            trouves.append(("jeton JWT de rôle « %s »" % role, masquer(jeton)))
    for m in AFFECTATION.finditer(texte):
        val = m.group(2)
        if val.startswith("sb_publishable_") or role_jwt(val) == "anon" \
                or any(n for n, _ in analyser_valeur(val)):
            continue  # clé publique, ou déjà signalée par un autre motif
        trouves.append(("valeur affectée à une variable de secret serveur", masquer(m.group(0))))
    return trouves


def analyser_valeur(val):
    """Secrets reconnus dans une valeur seule (motifs et JWT), sans le contrôle d'affectation."""
    r = [(nom, val) for motif, nom in MOTIFS if motif.search(val)]
    if JWT.fullmatch(val) and role_jwt(val) not in (None, "anon"):
        r.append(("jwt", val))
    return r


def fichiers(racine):
    """Fichiers texte du dossier, hors dossiers ignorés et fichiers .env locaux."""
    for dp, ds, fs in os.walk(racine):
        ds[:] = sorted(d for d in ds if d not in DOSSIERS_IGNORES)
        for f in sorted(fs):
            if f.startswith("._") or FICHIER_LOCAL.match(f):
                continue
            if os.path.splitext(f)[1].lower() in EXTENSIONS:
                yield os.path.join(dp, f)


def analyser_fichier(chemin):
    """[(ligne, description, extrait masqué)] pour un fichier."""
    try:
        with open(chemin, "rb") as f:
            texte = f.read().decode("utf-8", errors="replace")
    except OSError:
        return []
    res = []
    for no, ligne in enumerate(texte.splitlines(), 1):
        for nom, ext in analyser(ligne):
            res.append((no, nom, ext))
    return res


def analyser_dossier(racine):
    """{chemin relatif: [(ligne, description, extrait)]} des fichiers qui contiennent un secret."""
    res = {}
    for ch in fichiers(racine):
        t = analyser_fichier(ch)
        if t:
            res[os.path.relpath(ch, racine).replace(os.sep, "/")] = t
    return res


def main(argv):
    racine = argv[1] if len(argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if not os.path.isdir(racine):
        print("ERREUR : dossier introuvable : %s" % racine)
        return 2
    res = analyser_dossier(racine)
    if not res:
        print("Aucun secret serveur trouvé (clés publishable et anon permises).")
        return 0
    for ch, lignes in sorted(res.items()):
        for no, nom, ext in lignes:
            print("  SECRET  %s:%d  %s  (%s)" % (ch, no, nom, ext))
    print("\n%d fichier(s) contiennent un secret serveur. Le retirer, puis le révoquer "
          "dans le service concerné (il a pu être publié)." % len(res))
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
