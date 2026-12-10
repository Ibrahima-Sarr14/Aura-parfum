# -*- coding: utf-8 -*-
"""
build_data.py — REMPLACÉ par tools/construire.py (lot 5).

Le catalogue n'est plus écrit dans ce fichier : il vit dans boutique/
(catalogue.csv, variantes.csv, marques.csv, articles.json), modifiable
dans Excel. L'ancienne version de ce script (données en listes Python)
reste consultable dans l'historique Git.

Ce fichier lance simplement le nouvel outil, pour ne pas casser
l'habitude « python data/build_data.py ».
"""
import os, runpy, sys

outil = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools", "construire.py")
print("build_data.py est remplacé par tools/construire.py : lancement de ce dernier.\n")
sys.argv = [outil] + sys.argv[1:]
runpy.run_path(outil, run_name="__main__")
