#!/usr/bin/env python3
"""Rifà oracle-stack.zip (lo stack di Oracle Resource Manager) dai file di oracle-stack/:

    python3 fai_stack.py

Date e ordine fissi, così lo stesso contenuto dà sempre lo stesso zip. Il tasto «Crea il server su Oracle» della
Gestione apre Oracle con questo zip (dal ramo main su GitHub): dopo ogni modifica in oracle-stack/ va rifatto
(TestCloudStack in test_extra.py controlla che sia uguale ai file)."""
import os
import zipfile

QUI = os.path.dirname(os.path.abspath(__file__))
FILE = ("main.tf", "variables.tf", "avvio.sh.tpl", "retries.json", "schema.yaml")


def contenuto():
    out = []
    for n in FILE:
        with open(os.path.join(QUI, "oracle-stack", n), "rb") as f:
            out.append((n, f.read()))
    return out


def scrivi(dest=None):
    dest = dest or os.path.join(QUI, "oracle-stack.zip")
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for n, dati in contenuto():
            info = zipfile.ZipInfo(n, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, dati)
    return dest


if __name__ == "__main__":
    print(scrivi())
