#!/usr/bin/env python3
"""La versione degli script della nuova app (musica/app/*.js) nei loro indirizzi in index.html: «app/x.js?v=V».

V = i primi 10 caratteri dello SHA-1 di nome e contenuto dei file app/*.js, in ordine di nome. Cambia a ogni modifica di
uno script: il telefono (e il service worker, che tiene gli script per l'uso senza rete, ognuno col suo indirizzo
completo) prende così gli script nuovi insieme alla pagina nuova, mai un misto di vecchi e nuovi.
La prova TestVersioneApp (test_extra.py) controlla che in index.html ci sia la V giusta per tutti gli script.

  python3 versione_app.py           stampa V
  python3 versione_app.py --scrivi  la scrive in index.html (al posto di ?v=… o di ?v=@V)
"""
import hashlib
import os
import re
import sys

QUI = os.path.dirname(os.path.abspath(__file__))
MUSICA = os.path.dirname(QUI)
APP = os.path.join(MUSICA, "app")
INDEX = os.path.join(MUSICA, "index.html")
NOME = re.compile(r"[a-z]+\.js")
SCRIPT = re.compile(r'(<script src="app/)([a-z]+\.js)\?v=([0-9a-f]{10}|@V)(")')


def script_app(app=APP):
    """I nomi degli script dell'app (solo lettere minuscole e .js: gli stessi che il Mac dà anche agli invitati)."""
    return sorted(n for n in os.listdir(app) if NOME.fullmatch(n))


def versione(app=APP):
    h = hashlib.sha1()
    for nome in script_app(app):
        with open(os.path.join(app, nome), "rb") as f:
            h.update(nome.encode("ascii") + b"\0" + f.read() + b"\0")
    return h.hexdigest()[:10]


def nella_pagina(index=INDEX):
    """[(nome, versione)] degli script dell'app in index.html, nell'ordine della pagina."""
    with open(index, encoding="utf-8") as f:
        return [(m.group(2), m.group(3)) for m in SCRIPT.finditer(f.read())]


def scrivi(index=INDEX, app=APP):
    v = versione(app)
    with open(index, encoding="utf-8") as f:
        s = f.read()
    n = SCRIPT.sub(lambda m: m.group(1) + m.group(2) + "?v=" + v + m.group(4), s)
    if n != s:
        with open(index, "w", encoding="utf-8") as f:
            f.write(n)
    return v


if __name__ == "__main__":
    print(scrivi() if "--scrivi" in sys.argv[1:] else versione())
