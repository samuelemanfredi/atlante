#!/usr/bin/env python3
"""Prove delle API dei moduli extra (api/extra/) di musica_libreria.py. Solo libreria standard:

    python3 -I test_extra.py

Avvia il server su una porta libera con una cartella di musica vuota, cartelle temporanee e programmi finti
(yt-dlp, say) in testa al PATH; l'IA è cercata su una porta dove non risponde nessuno (quindi «Ollama assente»
anche su un Mac dove Ollama c'è). Il proxy verso un sito pubblico si prova solo se la rete c'è.
"""
import array
import collections
import gzip
import hmac
import hashlib
import base64
import http.client
import http.server
import importlib.util
import json
import os
import re
import shutil
import signal
import socket
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
import wave
from urllib.parse import parse_qs, quote as _quote, urlsplit

QUI =os.path.dirname(os.path.abspath(__file__))
# le altre fonti dei testi (NetEase, lyrics.ovh): nelle prove mai i siti veri (TestTestiAltreFonti ne dà uno finto)
os.environ.setdefault("ATLANTE_TESTI_ALTRE", "0")
# il lavoro dei testi su tutta la libreria è acceso di serie (24/12/2026): nelle prove resta spento finché una prova non
# lo accende (TestKaraokeAccensione) o non prova proprio l'accensione di serie (test_acceso_di_serie)
os.environ.setdefault("ATLANTE_TESTI_LAVORO", "0")
SERVER = os.path.join(QUI, "musica_libreria.py")

FINTO_YTDLP = r'''
import json, os, re, sys, time
a = sys.argv[1:]
if "--version" in a:
    print("2099.01.01")
    sys.exit(0)
url = a[-1]
nome = url.rstrip("/").rsplit("/", 1)[-1]
with open(os.path.join(os.environ["FINTO_DIR"], "ytdlp-%s.json" % nome), "w") as f:
    json.dump({"args": a, "pid": os.getpid()}, f)
with open(os.path.join(os.environ["FINTO_DIR"], "chiamate.log"), "a") as f:
    f.write(nome + "\n")
home = [v[5:] for i, v in enumerate(a) if i and a[i - 1] == "-P" and v.startswith("home:")][0]
stampe = [v for i, v in enumerate(a) if i and a[i - 1] in ("--print", "-O")]

def stampa(quando, **campi):
    for s in stampe:
        w, _, t = s.partition(":")
        if w == quando:
            # «%(a,b)s»: il primo dei campi che c'è (quelli che non ci sono restano scritti com'erano, come «NA»)
            t = re.sub(r"%\(([\w,]+)\)s", lambda m: next((campi[x] for x in m.group(1).split(",") if x in campi),
                                                       m.group(0)), t)
            print(t, flush=True)

print("[youtube] %s: Downloading webpage" % nome, flush=True)
if "errore" in nome:
    print("ERROR: [youtube] errore: Video non disponibile", flush=True)
    sys.exit(1)
stampa("before_dl", title="Video di prova")
print("[download]   0.0% of   10.00MiB at    1.00MiB/s ETA 00:10", flush=True)
print("[download]  42.0% of   10.00MiB at    1.00MiB/s ETA 00:05", flush=True)
time.sleep(60 if "lento" in nome else 1.5)
p = os.path.join(home, "Video di prova [%s].%s" % (nome, "m4a" if "-x" in a else "mp4"))
with open(p, "wb") as f:
    f.write(bytes(range(256)) * 4)
print("[download] 100% of   10.00MiB in 00:00:01 at 10.00MiB/s", flush=True)
stampa("after_move", filepath=p)
'''

# ffmpeg finto: scrive un MP3 piccolissimo con i tag ID3v2.3 ricevuti (-metadata), così la libreria li legge davvero
FINTO_FFMPEG = r'''
import json, os, struct, sys
a = sys.argv[1:]
ingressi = [a[i + 1] for i, v in enumerate(a) if v == "-i"]
if a and a[-1] == "-":
    sys.stderr.write("audio grezzo non disponibile\n")
    sys.exit(1)
if not ingressi or not all(os.path.isfile(p) for p in ingressi):
    sys.stderr.write("ingresso mancante\n")
    sys.exit(1)
tag = {}
for i, v in enumerate(a):
    if v == "-metadata" and i + 1 < len(a):
        k, _, x = a[i + 1].partition("=")
        tag[k] = x
with open(os.path.join(os.environ["FINTO_DIR"], "ffmpeg.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps({"args": a, "tag": tag}) + "\n")

def frame(fid, testo):
    d = b"\x01" + testo.encode("utf-16")
    return fid.encode() + struct.pack(">I", len(d)) + b"\x00\x00" + d

corpo = b"".join(frame(f, tag[k]) for f, k in (("TIT2", "title"), ("TPE1", "artist"), ("TALB", "album")) if tag.get(k))
n = len(corpo)
with open(a[-1], "wb") as f:
    f.write(b"ID3\x03\x00\x00" + bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]) + corpo)
    f.write((b"\xff\xfb\x90\x00" + bytes(413)) * 10)   # dieci fotogrammi MPEG da 128 kbit/s
'''

FINTO_SAY = r'''
import json, os, struct, sys
a = sys.argv[1:]
if a[:2] == ["-v", "?"]:
    print("Alex                en_US    # Most people recognize me by my voice.")
    print("Alice               it_IT    # Ciao! Mi chiamo Alice.")
    print("Eddy (Italian (Italy)) it_IT    # Ciao! Mi chiamo Eddy.")
    print("Fiona               en-scotland # Hello, my name is Fiona.")
    sys.exit(0)
if "--file-format=m4af" not in a or "--data-format=aac" not in a or "-o" not in a or "-f" not in a:
    sys.stderr.write("argomenti sbagliati: %r\n" % a)
    sys.exit(2)
if "-v" in a and a[a.index("-v") + 1] not in ("Alex", "Alice", "Eddy (Italian (Italy))", "Fiona"):
    sys.stderr.write("Voice not found\n")
    sys.exit(1)
out = a[a.index("-o") + 1]
with open(a[a.index("-f") + 1], encoding="utf-8") as f:
    testo = f.read()
with open(os.path.join(os.environ["FINTO_DIR"], "say.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps({"args": a, "testo": testo}) + "\n")

def scatola(t, d):
    return struct.pack(">I", 8 + len(d)) + t + d

# m4a minimo: ftyp + moov/mvhd con la durata (1 s ogni 10 caratteri), quanto basta per leggerne la durata
mvhd = bytes(12) + struct.pack(">II", 1000, len(testo) * 100) + bytes(80)
with open(out, "wb") as f:
    f.write(scatola(b"ftyp", b"M4A \0\0\0\0M4A mp42isom") + scatola(b"moov", scatola(b"mvhd", mvhd)))
'''

# ----- tailscale finto (Gestione → Rete) -----
# Le prove girano anche sul Mac mini prima di ogni aggiornamento: lì il tailscale vero non deve mai partire. Questo
# finto sta in testa al PATH, risponde solo ai comandi che il server deve usare (con gli argomenti esatti) e tiene lo
# stato in FINTO_DIR/tailscale-stato.json: {spento, funnel_vietato, attesa, uscita, approvata, serve}.
FINTO_TAILSCALE = r'''
import json, os, re, sys, time
a = sys.argv[1:]
cart = os.environ["FINTO_DIR"]
fs = os.path.join(cart, "tailscale-stato.json")
try:
    with open(fs) as f:
        st = json.load(f)
except (OSError, ValueError):
    st = {}
with open(os.path.join(cart, "tailscale.log"), "a") as f:
    f.write(json.dumps(a) + "\n")

def salva():
    with open(fs, "w") as f:
        json.dump(st, f)

DNS = "mac-mini.tail1234.ts.net"
if st.get("spento"):
    sys.stderr.write("failed to connect to local Tailscale daemon (tailscaled not running?)\n")
    sys.exit(1)
serve = st.setdefault("serve", {})
if a == ["status", "--json"]:
    print(json.dumps({"Version": "1.90.0-finto", "BackendState": "Running", "TailscaleIPs": ["100.100.1.1", "fd7a:115c:a1e0::1"],
        "Self": {"HostName": "Mac-mini", "DNSName": DNS + ".", "OS": "macOS", "Online": True,
                 "TailscaleIPs": ["100.100.1.1", "fd7a:115c:a1e0::1"], "ExitNodeOption": bool(st.get("uscita") and st.get("approvata"))},
        "MagicDNSSuffix": "tail1234.ts.net", "CurrentTailnet": {"Name": "samuele@example.com", "MagicDNSSuffix": "tail1234.ts.net"},
        "Peer": {"nodekey:2": {"HostName": "MacBook-Pro", "DNSName": "macbook.tail1234.ts.net.", "OS": "macOS", "Online": False,
                               "TailscaleIPs": ["100.100.1.3"], "LastSeen": "2026-10-26T18:30:00.123456789Z"},
                 "nodekey:1": {"HostName": "localhost", "DNSName": "iphone-di-samuele.tail1234.ts.net.", "OS": "iOS", "Online": True,
                               "TailscaleIPs": ["100.100.1.2"], "LastSeen": "0001-01-01T00:00:00Z"}}}))
elif a in (["funnel", "status", "--json"], ["serve", "status", "--json"]):
    print(json.dumps(serve, indent=2))
elif a == ["debug", "prefs"]:
    print(json.dumps({"ControlURL": "https://controlplane.tailscale.com", "AdvertiseRoutes": ["0.0.0.0/0", "::/0"] if st.get("uscita") else None}))
elif len(a) == 4 and a[:2] == ["funnel", "--bg"] and re.match(r"^--https=\d+$", a[2]) and re.match(r"^http://127\.0\.0\.1:\d+$", a[3]):
    if st.get("funnel_vietato"):
        print("Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/funnel?node=nFINTO123\n", flush=True)
        if st.get("attesa"):
            time.sleep(60)
        sys.exit(1)
    porta = a[2].split("=")[1]
    serve.setdefault("TCP", {})[porta] = {"HTTPS": True}
    serve.setdefault("Web", {})["%s:%s" % (DNS, porta)] = {"Handlers": {"/": {"Proxy": a[3]}}}
    serve.setdefault("AllowFunnel", {})["%s:%s" % (DNS, porta)] = True
    salva()
    print("Available on the internet:\n\nhttps://%s:%s/\n|-- proxy %s\n\nFunnel started and running in the background." % (DNS, porta, a[3]))
elif len(a) == 3 and a[0] == "funnel" and re.match(r"^--https=\d+$", a[1]) and a[2] == "off":
    porta = a[1].split("=")[1]
    hp = "%s:%s" % (DNS, porta)
    if hp not in serve.get("Web", {}):
        sys.stderr.write("error: failed to remove web serve: handler does not exist\n")
        sys.exit(1)
    for k, sotto in (("TCP", porta), ("Web", hp), ("AllowFunnel", hp)):
        serve.get(k, {}).pop(sotto, None)
    salva()
elif len(a) == 2 and a[0] == "set" and a[1] in ("--advertise-exit-node=true", "--advertise-exit-node=false"):
    st["uscita"] = a[1].endswith("true")
    salva()
else:
    sys.stderr.write("comando sconosciuto al finto: %r\n" % a)
    sys.exit(2)
'''


# ffprobe finto: guarda i primi byte del file, come il vero guarda il contenuto e non il nome
FINTO_FFPROBE = r'''
import json, os, sys
p = sys.argv[-1]
with open(os.path.join(os.environ["FINTO_DIR"], "ffprobe.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps(sys.argv[1:]) + "\n")
try:
    with open(p, "rb") as f:
        testa = f.read(16)
except OSError:
    sys.stderr.write("%s: No such file or directory\n" % p)
    sys.exit(1)
audio = {"index": 0, "codec_type": "audio", "codec_name": "mp3", "disposition": {"attached_pic": 0}}
if testa.startswith(b"ID3") or testa.startswith(b"\xff\xfb"):
    o = {"streams": [audio], "format": {"format_name": "mp3", "duration": "3.000000", "tags": {}}}
elif testa.startswith(b"FILM"):
    o = {"streams": [{"index": 0, "codec_type": "video", "codec_name": "h264", "disposition": {"attached_pic": 0}},
                     dict(audio, index=1, codec_name="aac")],
         "format": {"format_name": "mov,mp4,m4a,3gp,3g2,mj2", "duration": "5400.000000"}}
elif testa.startswith(b"\x89PNG"):   # una foto (anche chiamata .mp4): un flusso video png, fermo
    o = {"streams": [{"index": 0, "codec_type": "video", "codec_name": "png", "disposition": {"attached_pic": 0}}],
         "format": {"format_name": "png_pipe"}}
elif testa.startswith(b"MUTO"):   # un mp4 con il solo audio: non è un film
    o = {"streams": [dict(audio, codec_name="aac")], "format": {"format_name": "mov,mp4,m4a,3gp,3g2,mj2", "duration": "200.0"}}
else:
    sys.stderr.write("%s: Invalid data found when processing input\n" % p)
    sys.exit(1)
print(json.dumps(o))
'''


def mp3_finto(titolo, artista, album="", fotogrammi=10):
    """Un MP3 piccolissimo con i tag ID3v2.3 (come quello del ffmpeg finto): la libreria lo legge davvero."""
    def frame(fid, testo):
        d = b"\x01" + testo.encode("utf-16")
        return fid.encode() + struct.pack(">I", len(d)) + b"\x00\x00" + d
    corpo = b"".join(frame(f, t) for f, t in (("TIT2", titolo), ("TPE1", artista), ("TALB", album)) if t)
    n = len(corpo)
    return (b"ID3\x03\x00\x00" + bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]) + corpo +
            (b"\xff\xfb\x90\x00" + bytes(413)) * fotogrammi)


def quote(s):
    return _quote(s, safe="")


# ----- YouTube finto: risposte con la stessa struttura di youtubei/v1/search (ridotta all'essenziale) -----

def _brano_ytm(vid, titolo, artisti, album, durata, explicit):
    corse = []
    for a in artisti:
        corse += [{"text": a, "navigationEndpoint": {"browseEndpoint": {"browseId": "UC" + a}}}, {"text": " e "}]
    corse = corse[:-1] + [{"text": " • "}, {"text": album}, {"text": " • "}, {"text": durata}]
    return {"musicResponsiveListItemRenderer": {
        "flexColumns": [
            {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [
                {"text": titolo, "navigationEndpoint": {"watchEndpoint": {"videoId": vid}}}]}}},
            {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": corse}}},
            {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": "3,3 Mld riproduzioni"}]}}}],
        "badges": [{"musicInlineBadgeRenderer": {"icon": {"iconType": "MUSIC_EXPLICIT_BADGE"}}}] if explicit else [],
        "thumbnail": {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
            {"url": "https://yt3.googleusercontent.com/c-%s=w60-h60-s-l90-rj" % vid, "width": 60},
            {"url": "https://yt3.googleusercontent.com/c-%s=w120-h120-s-l90-rj" % vid, "width": 120}]}}},
        "overlay": {"musicItemThumbnailOverlayRenderer": {"content": {"musicPlayButtonRenderer": {
            "playNavigationEndpoint": {"watchEndpoint": {"videoId": vid}}}}}}}}


def _video_yt(vid, titolo, canale, durata):
    v = {"videoId": vid, "title": {"runs": [{"text": titolo}]}, "ownerText": {"runs": [{"text": canale}]},
         "thumbnail": {"thumbnails": [{"url": "https://i.ytimg.com/vi/%s/hq720.jpg" % vid}]}}
    if durata:
        v["lengthText"] = {"simpleText": durata}
    return {"videoRenderer": v}


RISPOSTA_YTM = {"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content": {
    "sectionListRenderer": {"contents": [{"musicShelfRenderer": {"contents": [
        _brano_ytm("NoExplicit1", "Without Me", ["Eminem"], "The Eminem Show", "4:50", False),
        _brano_ytm("tqxRidAWER8", "Without Me", ["Eminem"], "The Eminem Show", "4:51", True),
        _brano_ytm("RadioEdit01", "Shake That (Radio Edit)", ["Eminem", "Nate Dogg"], "Curtain Call", "4:35", True),
        _brano_ytm("D1I1x2pYMK0", "Kill You", ["Eminem"], "The Marshall Mathers LP", "1:04:25", True),
        _brano_ytm("TaylorClean", "Clean", ["Taylor Swift"], "1989", "4:31", False),
        _brano_ytm("tqxRidAWER8", "Without Me", ["Eminem"], "The Eminem Show", "4:51", True)]}}]}}}}]}}}
RISPOSTA_YT = {"contents": {"twoColumnSearchResultsRenderer": {"primaryContents": {"sectionListRenderer": {"contents": [
    {"itemSectionRenderer": {"contents": [
        _video_yt("YVkUvmDQ3HY", "Eminem - Without Me (Official Music Video)", "EminemMusic", "4:58"),
        _video_yt("LiveLiveLiv", "Eminem radio 24/7", "Radio", None),
        _video_yt("fsG39JgqTmo", "Without Me [HD]", "Eminem - Topic", "4:51")]}}]}}}}}


# 18/11/2026: YouTube Music senza accesso non dà più brani. Il filtro «Brani» risponde «Nessun risultato»; senza filtro:
# il riquadro in alto (video ufficiale), video ufficiali e caricati da altri, artisti e puntate di podcast
def _voce_ytm(vid, titolo, tipo, sottotitolo):
    corse = []
    for x in sottotitolo:
        corse += [{"text": x}, {"text": " • "}]
    return {"musicResponsiveListItemRenderer": {"flexColumns": [
        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": [{"text": titolo, "navigationEndpoint": {"watchEndpoint": {
            "videoId": vid, "watchEndpointMusicSupportedConfigs": {"watchEndpointMusicConfig": {"musicVideoType": tipo}}}}}]}}},
        {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": corse[:-1]}}}]}}


RISPOSTA_YTM_NESSUNO = {"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content": {"sectionListRenderer": {
    "contents": [{"itemSectionRenderer": {"contents": [{"messageRenderer": {"text": {"runs": [
        {"text": "Nessun risultato per "}, {"text": "queen", "bold": True}, {"text": "."}]}}}]}}]}}}}]}}}
RISPOSTA_YTM_SENZA_FILTRO = {"contents": {"tabbedSearchResultsRenderer": {"tabs": [{"tabRenderer": {"content": {
    "sectionListRenderer": {"contents": [
        {"musicCardShelfRenderer": {
            "title": {"runs": [{"text": "Bohemian Rhapsody (Official Video Remastered)", "navigationEndpoint": {"watchEndpoint": {
                "videoId": "fJ9rUzIMcZQ", "watchEndpointMusicSupportedConfigs": {"watchEndpointMusicConfig": {
                    "musicVideoType": "MUSIC_VIDEO_TYPE_OMV"}}}}}]},
            "subtitle": {"runs": [{"text": "Video"}, {"text": " • "}, {"text": "Queen"}, {"text": " • "},
                                  {"text": "2,1 Mld visualizzazioni"}, {"text": " • "}, {"text": "6:00"}]}}},
        {"itemSectionRenderer": {"contents": [
            _voce_ytm("", "Queen", "", ["Artista", "120 Mln ascoltatori mensili"]),
            _voce_ytm("UgcCopia001", "Queen - Bohemian Rhapsody (Lyrics)", "MUSIC_VIDEO_TYPE_UGC", ["Video", "7clouds Rock", "7,2 Mln di visualizzazioni"]),
            _voce_ytm("OmvLive0001", "Bohemian Rhapsody (Live Aid 1985)", "MUSIC_VIDEO_TYPE_OMV", ["Video", "Queen", "317 Mln di visualizzazioni"]),
            _voce_ytm("Podcast0001", "La storia di Bohemian Rhapsody", "MUSIC_VIDEO_TYPE_PODCAST_EPISODE", ["Puntata", "28 nov 2025", "Storie"])]}}]}}}}]}}}
RISPOSTA_YT_SENZA_BRANI = {"contents": {"twoColumnSearchResultsRenderer": {"primaryContents": {"sectionListRenderer": {"contents": [
    {"itemSectionRenderer": {"contents": [
        _video_yt("fJ9rUzIMcZQ", "Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", "6:00"),
        _video_yt("YtDirty0001", "Queen - Fat Bottomed Girls (Explicit)", "Queen Official", "4:16"),
        _video_yt("YtLive00001", "Queen live 24/7", "Radio", None)]}}]}}}}}


class FintoYouTube(http.server.BaseHTTPRequestHandler):
    richieste = []

    def do_POST(self):
        corpo = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        FintoYouTube.richieste.append((self.path, corpo))
        if corpo.get("query") == "rotto":
            self.send_response(500)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        musica = corpo.get("context", {}).get("client", {}).get("clientName") == "WEB_REMIX"
        if str(corpo.get("query") or "").startswith("senza brani"):   # YouTube Music di oggi, senza accesso
            r = (RISPOSTA_YTM_NESSUNO if corpo.get("params") else RISPOSTA_YTM_SENZA_FILTRO) if musica else RISPOSTA_YT_SENZA_BRANI
        else:
            r = RISPOSTA_YTM if musica else RISPOSTA_YT
        dati = json.dumps(r).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def log_message(self, *x):
        pass


# ----- mp3juice finto: la pagina con i due gettoni e la ricerca (YouTube e SoundCloud), come v1.mp3juice.sc -----
class FintoMp3juice(http.server.BaseHTTPRequestHandler):
    richieste = []
    gettone = "Gettone2buono,9999999999"   # il secondo gettone della pagina: quello che la ricerca vuole

    def rispondi(self, codice, corpo=b"", tipo="application/json"):
        self.send_response(codice)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        FintoMp3juice.richieste.append(self.path)
        if u.path == "/":
            self.rispondi(200, ("<html><head><script>var token=['Gettone1,9999999999','%s'];</script></head></html>"
                                % FintoMp3juice.gettone).encode("utf-8"), "text/html")
            return
        if u.path != "/api/v1/search" or self.headers.get("Referer") != "http://%s/" % self.headers.get("Host"):
            self.rispondi(404)
            return
        if q.get("token") != FintoMp3juice.gettone:   # scaduto o di un altro indirizzo: come quello vero, 403
            self.rispondi(403, b"<html>403 Forbidden</html>", "text/html")
            return
        testo = urllib.parse.unquote(base64.b64decode(q.get("q", "")).decode("ascii"))
        if "guasto" in testo:
            self.rispondi(500)
            return
        if "niente" in testo:
            j = {"count": 0}
        elif q.get("s") == "s":
            j = {"count": 2, "ytCount": 0, "yt": [], "scCount": 2, "sc": [
                {"id": 12345, "stream": "Str3am_x/y", "title": "Eminem - Without Me (Remix)", "duration": 201},
                {"id": "x y", "stream": "zzz", "title": "id strano", "duration": "1:00"}]}
        else:
            j = {"count": 3, "ytCount": 3, "yt": [
                {"id": "MjYouTube01", "title": "Eminem - Without Me (Official Video)", "duration": "4:58"},
                {"id": "non va!", "title": "id non valido", "duration": "1:00"},
                {"id": "MjYouTube02", "title": "Without Me (Explicit)", "duration": "1:04:25"}], "scCount": 0, "sc": []}
        self.rispondi(200, json.dumps(j).encode("utf-8"))

    def log_message(self, *x):
        pass


def porta_libera():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def richiesta(porta, metodo, percorso, corpo=None, intest=None, tempo=30):
    """(codice, intestazioni, corpo in byte)."""
    c = http.client.HTTPConnection("127.0.0.1", porta, timeout=tempo)
    try:
        h = dict(intest or {})
        dati = None
        if corpo is not None:
            dati = corpo if isinstance(corpo, bytes) else json.dumps(corpo).encode("utf-8")
            h.setdefault("Content-Type", "application/json")
        c.request(metodo, percorso, body=dati, headers=h)
        r = c.getresponse()
        return r.status, r.headers, r.read()
    finally:
        c.close()


def aspetta(cond, tempo=20, passo=0.05):
    fine = time.time() + tempo
    while time.time() < fine:
        v = cond()
        if v:
            return v
        time.sleep(passo)
    return cond()


class Server:
    def __init__(self, base, cartelle, extra=(), ambiente=None):
        """`ambiente`: variabili d'ambiente in più per il server (None la toglie)."""
        self.base, self.c, self.extra, self.ambiente = base, cartelle, list(extra), dict(ambiente or {})
        self.porta = porta_libera()
        self.p = None

    def avvia(self):
        env = dict(os.environ)
        env["PATH"] = self.c["bin"] + os.pathsep + env.get("PATH", "")
        env["FINTO_DIR"] = self.c["finto"]
        # la musica libera si ferma sotto i 200 GB liberi: qui non deve contare il disco di chi lancia le prove
        # (l'aggiornamento automatico le lancia sul Mac mini, dove il disco interno può averne meno)
        env.setdefault("ATLANTE_CLASSIFICHE_SPAZIO_MIN_GB", "0")
        # LRCLIB finto: senza la pausa di un secondo tra una richiesta e l'altra (quello vero ne vuole al più una al secondo)
        env.setdefault("ATLANTE_LRCLIB_INTERVALLO", "0")
        # testi e karaoke: mai i siti veri (LRCLIB, MyMemory, Hugging Face) né un'installazione vera con Homebrew; le prove
        # che li usano danno i loro finti
        chiuso = "http://127.0.0.1:9"
        # e il modello finto si scarica anche dove il disco interno ha poco spazio (sul Mac mini le prove girano lì)
        # (anche la cache dei testi, che sotto i 5 GB liberi non si scrive)
        for k, v in (("ATLANTE_LRCLIB", chiuso), ("ATLANTE_MYMEMORY", chiuso), ("ATLANTE_WHISPER_INSTALLA", "0"),
                     ("ATLANTE_WHISPER_URL_MODELLO", chiuso + "/modello.bin"), ("ATLANTE_WHISPER_SPAZIO_MIN_GB", "0"),
                     ("ATLANTE_TESTI_SPAZIO_MIN_GB", "0")):
            env.setdefault(k, v)
        # i link da scaricare si controllano risolvendo il nome (solo indirizzi pubblici): qui senza chiedere al DNS vero,
        # così le prove non dipendono dalla rete (93.184.215.14 è un indirizzo pubblico qualsiasi)
        env.setdefault("ATLANTE_DNS_PROVE", "example.com=93.184.215.14,soundcloud.com=93.184.215.14")
        # il lavoro sui BPM e sui generi è acceso di serie: nelle prove solo dove una prova lo chiede (--tematiche),
        # così nessun server di prova chiede niente al MusicBrainz vero
        env.setdefault("ATLANTE_TEMATICHE", "0")
        # i server di prova non toccano ~/Atlante/aggiorna.sh del Mac (le prove girano prima di installare la versione)
        env.setdefault("ATLANTE_AGGIORNA_INSTALLA", "0")
        # mai il Worker vero di Cloudflare dalle prove: la musica nel cloud si accende solo dove una prova lo chiede
        env.setdefault("ATLANTE_CLOUD_MUSICA", "0")
        if self.c.get("youtubei"):
            env["ATLANTE_YOUTUBEI"] = self.c["youtubei"]
        # mai il mp3juice vero: solo dove una prova dà il suo finto
        env["ATLANTE_MP3JUICE"] = self.c.get("mp3juice") or chiuso + "/"
        for k, v in self.ambiente.items():
            if v is None:
                env.pop(k, None)
            else:
                env[k] = v
        self.log = open(os.path.join(self.base, "server-%d.log" % self.porta), "wb")
        self.p = subprocess.Popen([sys.executable, "-I", SERVER, self.c["musica"], "--porta", str(self.porta),
                                   "--cache", self.c["cache"], "--app", self.c["app"], "--video-dir", self.c["video"],
                                   "--libri-dir", self.c["libri"], "--musica-dir", self.c["scaricati"],
                                   "--ia-indirizzo", "http://127.0.0.1:%d" % self.c["porta_ollama"],
                                   # caricamenti: mai le cartelle vere di chi fa le prove
                                   "--controllo-dir", self.c["controllo"], "--film-dir", self.c["film"],
                                   "--tolti-dir", self.c["tolti"]] + self.extra,
                                  env=env, stdout=self.log, stderr=subprocess.STDOUT)

        def pronto():
            try:
                return richiesta(self.porta, "GET", "/api/extra/stato", tempo=5)[0] == 200
            except OSError:
                return self.p.poll() is not None   # il server è uscito: lo dice l'asserzione sotto
        aspetta(pronto, 20, 0.1)
        if self.p.poll() is not None:
            raise RuntimeError("il server non è partito: %s" % self.leggi_log())
        return self

    def leggi_log(self):
        self.log.flush()
        with open(self.log.name, "rb") as f:
            return f.read().decode("utf-8", "replace")

    def ferma(self):
        if self.p and self.p.poll() is None:
            self.p.terminate()
            try:
                self.p.wait(10)
            except subprocess.TimeoutExpired:
                self.p.kill()
                self.p.wait()
        self.log.close()

    def get(self, percorso, **k):
        return richiesta(self.porta, "GET", percorso, **k)

    def json(self, metodo, percorso, corpo=None, codice=200, **k):
        st, h, b = richiesta(self.porta, metodo, percorso, corpo, **k)
        try:
            j = json.loads(b.decode("utf-8"))
        except ValueError:
            j = None
        if codice is not None and st != codice:
            raise AssertionError("%s %s: atteso %d, avuto %d %r" % (metodo, percorso, codice, st, b[:300]))
        return j


def prepara_cartelle(base):
    c = {k: os.path.join(base, k) for k in ("musica", "cache", "app", "video", "libri", "bin", "finto")}
    for p in c.values():
        os.makedirs(p, exist_ok=True)
    c["scaricati"] = os.path.join(base, "scaricati")   # non c'è ancora: la crea il primo scaricamento
    for k, n in (("controllo", "Da controllare"), ("film", "Film"), ("tolti", "Tolti")):
        c[k] = os.path.join(base, n)   # anche queste le crea il primo caricamento
    os.makedirs(os.path.join(c["app"], "x"))
    for nome, testo in (("index.html", "<!doctype html><title>app</title>"), ("x/prova.html", "<!doctype html><p>x"),
                        ("x/kit.css", "body{}")):
        with open(os.path.join(c["app"], nome), "w", encoding="utf-8") as f:
            f.write(testo)
    for nome, codice in (("yt-dlp", FINTO_YTDLP), ("say", FINTO_SAY), ("ffmpeg", FINTO_FFMPEG), ("ffprobe", FINTO_FFPROBE)):
        p = os.path.join(c["bin"], nome)
        with open(p, "w", encoding="utf-8") as f:
            f.write("#!%s\n%s" % (sys.executable, codice))
        os.chmod(p, 0o755)
    # tailscale finto in ogni server delle prove: anche dove nessuna prova lo chiama, il vero non deve partire mai
    p = os.path.join(c["bin"], "tailscale")
    with open(p, "w", encoding="utf-8") as f:
        f.write("#!%s\n%s" % (sys.executable, FINTO_TAILSCALE))
    os.chmod(p, 0o755)
    c["porta_ollama"] = porta_libera()   # nessuno in ascolto: Ollama «assente»
    return c


class TestExtra(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-extra-")
        cls.c = prepara_cartelle(cls.base)
        cls.yt = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoYouTube)
        threading.Thread(target=cls.yt.serve_forever, daemon=True).start()
        cls.c["youtubei"] = "http://127.0.0.1:%d" % cls.yt.server_address[1]
        cls.mj = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoMp3juice)
        threading.Thread(target=cls.mj.serve_forever, daemon=True).start()
        cls.c["mp3juice"] = "http://127.0.0.1:%d/" % cls.mj.server_address[1]
        cls.s = Server(cls.base, cls.c).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.yt.shutdown()
        cls.mj.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def lavoro(self, tipo, id_):
        for l in self.s.json("GET", "/api/extra/%s" % tipo)["lavori"]:
            if l["id"] == id_:
                return l
        return None

    def finito(self, tipo, id_, tempo=20):
        l = aspetta(lambda: (lambda x: x if x and x["stato"] in ("fatto", "errore") else None)(self.lavoro(tipo, id_)), tempo)
        self.assertIsNotNone(l, "lavoro %s non finito: %r\n%s" % (id_, self.lavoro(tipo, id_), self.s.leggi_log()))
        return l

    def argomenti_ytdlp(self, nome):
        with open(os.path.join(self.c["finto"], "ytdlp-%s.json" % nome)) as f:
            return json.load(f)

    # ----- stato e richieste in generale -----

    def test_stato(self):
        j = self.s.json("GET", "/api/extra/stato")
        for k in ("ytdlp", "ffmpeg", "say", "ollama", "modelli", "video_dir", "libri_dir", "sistema"):
            self.assertIn(k, j)
        self.assertIs(j["ytdlp"], True)
        self.assertIs(j["say"], True)
        self.assertIs(j["ollama"], False)
        self.assertIsInstance(j["ffmpeg"], bool)
        self.assertEqual(j["modelli"], [])
        self.assertEqual(j["video_dir"], self.c["video"])
        self.assertEqual(j["libri_dir"], self.c["libri"])
        self.assertTrue(j["sistema"])
        self.assertEqual(j["ytdlp_versione"], "2099.01.01")

    def test_prefisso_e_head(self):
        self.assertEqual(self.s.get("/musica/api/extra/stato")[0], 200)
        st, h, b = richiesta(self.s.porta, "HEAD", "/api/extra/stato")
        self.assertEqual((st, b), (200, b""))

    def test_intestazioni_cache(self):
        st, h, _ = self.s.get("/api/extra/stato")
        self.assertEqual(h.get_all("Cache-Control"), ["no-store"])
        st, h, _ = self.s.get("/api/extra/proxy?url=http%3A%2F%2F127.0.0.1%2Fx.js")
        self.assertEqual(h.get_all("Cache-Control"), ["no-store"])
        for p in ("/x/prova.html", "/x/kit.css", "/index.html", "/"):
            st, h, _ = self.s.get(p)
            self.assertEqual(st, 200, p)
            self.assertEqual(h.get_all("Cache-Control"), ["no-cache"], p)

    def test_errori_richiesta(self):
        j = self.s.json("GET", "/api/extra/nulla", codice=404)
        self.assertIn("errore", j)
        self.assertIn("errore", self.s.json("DELETE", "/api/extra/stato", codice=405))
        self.assertIn("JSON", self.s.json("POST", "/api/extra/video", b"non json", codice=400)["errore"])
        self.assertIn("JSON", self.s.json("POST", "/api/extra/video", [1, 2], codice=400)["errore"])
        # un altro sito aperto nel browser non può avviare scaricamenti
        self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v"}, codice=403,
                    intest={"Origin": "http://sito-cattivo.example"})
        self.s.json("POST", "/api/extra/video", {"url": "ftp://example.com/v"}, codice=400,
                    intest={"Origin": "http://127.0.0.1:%d" % self.s.porta})
        self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v", "tipo": "film"}, codice=400)
        self.s.json("POST", "/api/extra/video/nessuno/annulla", codice=404)
        self.assertEqual(self.s.get("/api/extra/video/file/nessuno")[0], 404)
        self.assertEqual(richiesta(self.s.porta, "POST", "/altro", {})[0], 501)
        st, _, b = richiesta(self.s.porta, "POST", "/api/extra/ia", b"x" * 10,
                             intest={"Content-Length": str(30 * 1024 * 1024)}, tempo=10)
        self.assertEqual(st, 413)

    # ----- proxy -----

    def test_proxy_rifiuta_indirizzi_locali(self):
        for url, codice in (("http://127.0.0.1:%d/api/extra/stato" % self.s.porta, 403),
                            ("http://localhost:11434/api/tags", 403), ("http://10.0.0.1/", 403),
                            ("http://192.168.1.1/", 403), ("http://169.254.169.254/latest/meta-data/", 403),
                            ("http://100.100.100.100/", 403), ("http://[::1]/", 403), ("http://[::ffff:127.0.0.1]/", 403),
                            ("http://0.0.0.0/", 403), ("file:///etc/passwd", 400), ("ftp://example.com/", 400),
                            ("javascript:alert(1)", 400)):
            st, h, b = self.s.get("/api/extra/proxy?url=" + quote(url))
            self.assertEqual(st, codice, "%s -> %d %r" % (url, st, b))
            self.assertIn("errore", json.loads(b.decode("utf-8")))
        self.assertEqual(self.s.get("/api/extra/proxy")[0], 400)

    def test_proxy_sito_pubblico(self):
        try:
            socket.create_connection(("example.com", 443), 5).close()
        except OSError:
            self.skipTest("rete non disponibile")
        st, h, b = self.s.get("/api/extra/proxy?url=" + quote("https://example.com/"), tempo=40)
        if st in (502, 504):
            self.skipTest("example.com non raggiungibile dal server: %r" % b[:200])
        self.assertEqual(st, 200, b[:300])
        self.assertIn("text/html", h["Content-Type"])
        self.assertEqual(h.get_all("Cache-Control"), ["no-store"])
        self.assertIn(b"Example Domain", b)

    # ----- video -----

    def test_video_audio(self):
        stato = self.s.json("GET", "/api/extra/stato")
        id_ = self.s.json("POST", "/api/extra/video", {"url": "https://example.com/watch/audio1", "tipo": "audio"})["id"]
        self.assertTrue(id_)
        l = aspetta(lambda: (lambda x: x if x and x["stato"] == "in corso" and x["progresso"] > 0 else None)(
            self.lavoro("video", id_)), 15)
        self.assertIsNotNone(l, self.lavoro("video", id_))
        self.assertTrue(0 < l["progresso"] < 100, l)
        l = self.finito("video", id_)
        self.assertEqual(l["stato"], "fatto", l)
        self.assertEqual(l["progresso"], 100)
        self.assertEqual(l["titolo"], "Video di prova")
        self.assertEqual(l["nome"], "Video di prova [audio1].m4a")
        self.assertEqual(l["dimensione"], 1024)
        self.assertEqual(l["file"], "video/file/" + id_)
        self.assertEqual(l["url"], "https://example.com/watch/audio1")
        self.assertNotIn("_percorso", l)
        self.assertTrue(os.path.isfile(os.path.join(self.c["video"], l["nome"])))
        a = self.argomenti_ytdlp("audio1")["args"]
        self.assertIn("--newline", a)
        self.assertEqual(a[-2:], ["--", "https://example.com/watch/audio1"])
        self.assertIn("home:" + self.c["video"], a)
        if stato["ffmpeg"]:
            self.assertIn("-x", a)
            self.assertEqual(a[a.index("--audio-format") + 1], "m4a")
        # il file, intero e a pezzi
        st, h, b = self.s.get("/api/extra/" + l["file"])
        self.assertEqual((st, len(b)), (200, 1024))
        self.assertEqual(h["Content-Type"], "audio/mp4")
        st, h, b = self.s.get("/api/extra/video/file/" + id_, intest={"Range": "bytes=10-19"})
        self.assertEqual((st, b), (206, bytes(range(10, 20))))
        self.assertEqual(h["Content-Range"], "bytes 10-19/1024")
        # nessun file temporaneo rimasto
        self.assertEqual(os.listdir(os.path.join(self.c["cache"], "extra", "tmp")), [])

    def test_video_video_e_riavvio(self):
        stato = self.s.json("GET", "/api/extra/stato")
        id_ = self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v/video1", "tipo": "video",
                                                       "qualita": "720"})["id"]
        lento = self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v/lento"})["id"]
        l = self.finito("video", id_)
        self.assertEqual(l["stato"], "fatto", l)
        self.assertEqual(l["nome"], "Video di prova [video1].mp4")
        a = self.argomenti_ytdlp("video1")["args"]
        f = a[a.index("-f") + 1]
        self.assertIn("height<=720", f)
        if stato["ffmpeg"]:
            self.assertTrue(f.startswith("bv*[height<=720]+ba/b[height<=720]"), f)
            self.assertEqual(a[a.index("--merge-output-format") + 1], "mp4")
        self.assertEqual(self.s.get("/api/extra/video/file/" + id_)[1]["Content-Type"], "video/mp4")
        self.assertTrue(aspetta(lambda: (self.lavoro("video", lento) or {}).get("stato") == "in corso", 10))
        # dopo un riavvio (secondo server con la stessa cache) i lavori finiti restano, quelli a metà sono interrotti
        s2 = Server(self.base, self.c).avvia()
        try:
            elenco = {x["id"]: x for x in s2.json("GET", "/api/extra/video")["lavori"]}
            self.assertEqual(elenco[id_]["stato"], "fatto")
            self.assertEqual(elenco[id_]["nome"], l["nome"])
            self.assertEqual(s2.get("/api/extra/video/file/" + id_)[0], 200)
            self.assertEqual(elenco[lento]["stato"], "errore")
            self.assertIn("Interrotto", elenco[lento]["errore"])
        finally:
            s2.ferma()
        self.s.json("POST", "/api/extra/video/%s/annulla" % lento)
        self.assertEqual(self.finito("video", lento)["errore"], "Annullato")
        # un lavoro finito, «annullato», esce dall'elenco ma il file resta
        self.assertEqual(self.s.json("POST", "/api/extra/video/%s/annulla" % id_), {"ok": True})
        self.assertIsNone(self.lavoro("video", id_))
        self.assertTrue(os.path.isfile(os.path.join(self.c["video"], l["nome"])))

    def test_video_annulla(self):
        id_ = self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v/lento", "tipo": "video"})["id"]
        self.assertTrue(aspetta(lambda: (self.lavoro("video", id_) or {}).get("progresso", 0) > 0, 15))
        pid = aspetta(lambda: os.path.exists(os.path.join(self.c["finto"], "ytdlp-lento.json")) and
                      self.argomenti_ytdlp("lento")["pid"], 5)
        self.assertEqual(self.s.json("POST", "/api/extra/video/%s/annulla" % id_), {"ok": True})
        l = self.finito("video", id_, 15)
        self.assertEqual((l["stato"], l["errore"]), ("errore", "Annullato"))

        def morto():
            try:
                os.kill(pid, 0)
                return False
            except ProcessLookupError:
                return True
            except PermissionError:
                return False
        self.assertTrue(aspetta(morto, 10), "yt-dlp ancora vivo dopo l'annullamento")
        self.assertFalse(os.path.exists(os.path.join(self.c["cache"], "extra", "tmp", "video-" + id_)))

    def test_video_errore(self):
        id_ = self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v/errore"})["id"]
        l = self.finito("video", id_)
        self.assertEqual(l["stato"], "errore")
        self.assertIn("Video non disponibile", l["errore"])

    # ----- musica da internet -----

    def chiamate_ytdlp(self, nome):
        try:
            with open(os.path.join(self.c["finto"], "chiamate.log")) as f:
                return [r.strip() for r in f].count(nome)
        except OSError:
            return 0

    def ffmpeg_ultimo(self):
        with open(os.path.join(self.c["finto"], "ffmpeg.log"), encoding="utf-8") as f:
            return json.loads(f.read().strip().splitlines()[-1])

    def test_musica_cerca_youtube_music(self):
        j = self.s.json("GET", "/api/extra/musica/cerca?q=" + quote("eminem  without me"))
        self.assertEqual(j["fonte"], "ytm")
        r = j["risultati"]
        # doppione tolto; explicit prima, censurate (la copia senza «E» e la «Radio Edit») in fondo, il resto in ordine
        # «Clean» è il titolo del brano, non una versione censurata
        self.assertEqual([x["id"] for x in r], ["tqxRidAWER8", "D1I1x2pYMK0", "TaylorClean", "NoExplicit1", "RadioEdit01"])
        self.assertEqual([x["censurata"] for x in r], [False, False, False, True, True])
        self.assertEqual(r[0], {"id": "tqxRidAWER8", "titolo": "Without Me", "artista": "Eminem", "album": "The Eminem Show",
                                "durata": 291, "copertina": "https://yt3.googleusercontent.com/c-tqxRidAWER8=w544-h544-s-l90-rj",
                                "explicit": True, "censurata": False})
        self.assertEqual(r[1]["durata"], 3865)
        self.assertEqual(r[4]["artista"], "Eminem e Nate Dogg")
        percorso, corpo = FintoYouTube.richieste[-1]
        self.assertEqual(percorso, "/youtubei/v1/search?prettyPrint=false")
        self.assertEqual(corpo["query"], "eminem without me")   # spazi in più tolti
        self.assertEqual(corpo["context"]["client"]["clientName"], "WEB_REMIX")
        self.assertEqual(corpo["context"]["client"]["hl"], "it")
        self.assertTrue(corpo["params"])   # filtro «Brani»

    def test_musica_cerca_mp3juice(self):
        """24/12/2026 (Samuele: «Fallo cercare anche su mp3juice»): la ricerca di mp3juice fatta dal Mac. I gettoni della
        pagina valgono solo dall'indirizzo che l'ha aperta (per questo cerca il Mac, con l'indirizzo di casa): letti una
        volta e riletti quando la ricerca li rifiuta. I brani di YouTube con artista e titolo dal titolo del video; quelli
        di SoundCloud con il collegamento diretto di mp3juice per scaricarli; gli id strani si scartano."""
        FintoMp3juice.richieste.clear()
        FintoMp3juice.gettone = "Gettone2buono,9999999999"
        j = self.s.json("GET", "/api/extra/musica/cerca?fonte=mj&q=" + quote("eminem   without me"))
        self.assertEqual(j["fonte"], "mj")
        r = j["risultati"]
        self.assertEqual([x["id"] for x in r], ["MjYouTube01", "MjYouTube02", "sc:12345"])   # l'ordine di mp3juice
        self.assertEqual(r[0], {"id": "MjYouTube01", "titolo": "Without Me", "artista": "Eminem", "album": "", "durata": 298,
                                "copertina": "https://i.ytimg.com/vi/MjYouTube01/mqdefault.jpg", "explicit": False,
                                "censurata": False, "fonte": "yt"})
        self.assertEqual((r[1]["durata"], r[1]["explicit"]), (3865, True))
        self.assertEqual({k: r[2][k] for k in ("titolo", "artista", "durata", "fonte", "copertina")},
                         {"titolo": "Without Me (Remix)", "artista": "Eminem", "durata": 201, "fonte": "sc", "copertina": ""})
        self.assertEqual(r[2]["url"], "https://s.thetacloud.org/d/?s=Str3am_x/y&t=Eminem%20-%20Without%20Me%20(Remix)")
        # una pagina sola per tutte e due le ricerche (YouTube e SoundCloud); la domanda in base64 dell'encodeURIComponent
        self.assertEqual(sum(1 for x in FintoMp3juice.richieste if x == "/"), 1)
        cerche = [parse_qs(urlsplit(x).query) for x in FintoMp3juice.richieste if x.startswith("/api/v1/search")]
        self.assertEqual(sorted(c["s"][0] for c in cerche), ["s", "y"])
        self.assertEqual({urllib.parse.unquote(base64.b64decode(c["q"][0]).decode()) for c in cerche}, {"eminem without me"})
        # la stessa pagina vale per la ricerca dopo; un gettone rifiutato: la pagina si rilegge una volta, poi si cerca
        FintoMp3juice.gettone = "Gettone2nuovo,9999999999"
        r = self.s.json("GET", "/api/extra/musica/cerca?fonte=mj&q=" + quote("eminem"))["risultati"]
        self.assertEqual(len(r), 3)
        self.assertEqual(sum(1 for x in FintoMp3juice.richieste if x == "/"), 2)
        # niente trovato: un elenco vuoto, non un errore; mp3juice guasto: 502 con il motivo
        self.assertEqual(self.s.json("GET", "/api/extra/musica/cerca?fonte=mj&q=niente")["risultati"], [])
        self.assertIn("mp3juice", self.s.json("GET", "/api/extra/musica/cerca?fonte=mj&q=guasto", codice=502)["errore"])
        self.assertIn("mj", self.s.json("GET", "/api/extra/musica/cerca?fonte=zz&q=eminem", codice=400)["errore"])

    def test_musica_cerca_youtube_music_senza_brani(self):
        """18/11/2026: YouTube Music senza accesso non dà più brani. Il primo risultato ufficiale e i video ufficiali di
        YouTube Music, poi i video di YouTube; niente yt-dlp (che impiega decine di secondi), niente podcast né artisti."""
        n = len(FintoYouTube.richieste)
        j = self.s.json("GET", "/api/extra/musica/cerca?q=" + quote("senza brani queen"))
        self.assertEqual(j["fonte"], "ytm")
        r = j["risultati"]
        self.assertEqual([x["id"] for x in r], ["fJ9rUzIMcZQ", "OmvLive0001", "YtDirty0001"])   # doppione e diretta tolti
        self.assertEqual(r[0], {"id": "fJ9rUzIMcZQ", "titolo": "Bohemian Rhapsody", "artista": "Queen", "album": "",
                                "durata": 360, "copertina": "https://i.ytimg.com/vi/fJ9rUzIMcZQ/mqdefault.jpg",
                                "explicit": False, "censurata": False})
        self.assertEqual((r[1]["artista"], r[1]["album"], r[1]["titolo"]), ("Queen", "", "Bohemian Rhapsody (Live Aid 1985)"))
        self.assertEqual((r[2]["artista"], r[2]["titolo"], r[2]["explicit"], r[2]["durata"]),
                         ("Queen", "Fat Bottomed Girls (Explicit)", True, 256))
        fatte = FintoYouTube.richieste[n:]
        self.assertEqual([(c["context"]["client"]["clientName"], bool(c.get("params"))) for _, c in fatte],
                         [("WEB_REMIX", True), ("WEB_REMIX", False), ("WEB", False)])
        self.assertEqual(self.chiamate_ytdlp("ytsearch15:senza brani queen"), 0)

    def test_musica_cerca_titoli_con_il_trattino_lungo(self):
        M = carica_modulo("musica_libreria_titoli")
        self.assertEqual(M._da_titolo_video("Queen – Bohemian Rhapsody (Official Video)", "Queen Official"), ("Queen", "Bohemian Rhapsody"))
        self.assertEqual(M._da_titolo_video("Vasco Rossi — Albachiara", "x"), ("Vasco Rossi", "Albachiara"))
        self.assertEqual(M._da_titolo_video("Albachiara", "Vasco Rossi - Topic"), ("Vasco Rossi", "Albachiara"))

    def test_musica_cerca_youtube(self):
        r = self.s.json("GET", "/api/extra/musica/cerca?fonte=yt&q=eminem")["risultati"]
        self.assertEqual([(x["id"], x["artista"], x["titolo"]) for x in r],
                         [("YVkUvmDQ3HY", "Eminem", "Without Me"), ("fsG39JgqTmo", "Eminem", "Without Me")])   # niente dirette
        self.assertEqual(r[0]["copertina"], "https://i.ytimg.com/vi/YVkUvmDQ3HY/mqdefault.jpg")
        self.assertEqual(r[0]["durata"], 298)
        self.assertNotIn("params", FintoYouTube.richieste[-1][1])

    def test_musica_cerca_errori(self):
        self.assertIn("errore", self.s.json("GET", "/api/extra/musica/cerca?q=%20", codice=400))
        self.assertIn("errore", self.s.json("GET", "/api/extra/musica/cerca?q=x&fonte=spotify", codice=400))
        # YouTube non risponde e anche la riserva (yt-dlp) non trova niente
        self.assertIn("YouTube non risponde", self.s.json("GET", "/api/extra/musica/cerca?q=rotto", codice=502)["errore"])
        self.assertIn("errore", self.s.json("POST", "/api/extra/musica/cerca?q=x", {}, codice=405))

    def test_musica_ascolta(self):
        st, h, b = self.s.get("/api/extra/musica/ascolta/Ascolto0001", tempo=40)
        self.assertEqual((st, len(b)), (200, 1024), b[:200])
        self.assertIn(h["Content-Type"], ("audio/mp4", "video/mp4"))
        a = self.argomenti_ytdlp("watch?v=Ascolto0001")["args"]
        self.assertEqual(a[-2:], ["--", "https://music.youtube.com/watch?v=Ascolto0001"])
        self.assertEqual(a[a.index("-f") + 1], "ba[ext=m4a]/ba/b")
        # la seconda volta (anche a pezzi) dalla cache: yt-dlp non riparte
        st, h, b = self.s.get("/api/extra/musica/ascolta/Ascolto0001", intest={"Range": "bytes=10-19"})
        self.assertEqual((st, b), (206, bytes(range(10, 20))))
        self.assertEqual(self.chiamate_ytdlp("watch?v=Ascolto0001"), 1)
        self.assertEqual(self.s.get("/api/extra/musica/ascolta/corto")[0], 400)
        self.assertEqual(self.s.get("/api/extra/musica/ascolta/errore00000")[0], 502)

    def test_musica_scarica(self):
        brano = {"id": "Scarica0001", "titolo": "Without Me", "artista": "Eminem", "album": "The Eminem Show",
                 "copertina": "https://127.0.0.1/copertina.jpg", "explicit": True}
        id_ = self.s.json("POST", "/api/extra/musica", brano)["id"]
        self.assertEqual(self.s.json("POST", "/api/extra/musica", brano)["id"], id_)   # due tocchi: un lavoro solo
        l = self.finito("musica", id_, 40)
        self.assertEqual(l["stato"], "fatto", l)
        self.assertEqual(l["nome"], "Eminem - Without Me.mp3")
        self.assertEqual((l["yt"], l["url"]), ("Scarica0001", "https://music.youtube.com/watch?v=Scarica0001"))
        self.assertTrue(l["brano"], l)
        self.assertNotIn("_percorso", l)
        self.assertTrue(os.path.isfile(os.path.join(self.c["scaricati"], "Eminem - Without Me.mp3")))
        self.assertEqual([n for n in os.listdir(self.c["scaricati"]) if n.startswith(".")], [])
        f = self.ffmpeg_ultimo()
        self.assertEqual(f["tag"]["title"], "Without Me")
        self.assertEqual(f["tag"]["purl"], "https://music.youtube.com/watch?v=Scarica0001")
        self.assertEqual(f["tag"]["ITUNESADVISORY"], "1")
        self.assertEqual(f["args"][f["args"].index("-q:a") + 1], "0")   # MP3 alla qualità massima, come il Cloud
        # nella libreria, con i tag giusti
        cat = self.s.json("GET", "/api/musica/catalogo")["brani"]
        b = [x for x in cat if x["id"] == l["brano"]]
        self.assertEqual([(x["title"], x["artist"], x["album"]) for x in b], [("Without Me", "Eminem", "The Eminem Show")])
        # di nuovo lo stesso brano a lavoro finito: niente doppione
        self.assertEqual(self.s.json("POST", "/api/extra/musica", brano)["id"], id_)
        self.assertEqual(self.chiamate_ytdlp("watch?v=Scarica0001"), 1)
        # un brano con lo stesso nome ma un altro video: file accanto, non sopra
        l2 = self.finito("musica", self.s.json("POST", "/api/extra/musica", dict(brano, id="Scarica0002"))["id"], 40)
        self.assertEqual(l2["nome"], "Eminem - Without Me (2).mp3")
        # tolto dall'elenco: il brano resta nella libreria
        self.assertEqual(self.s.json("POST", "/api/extra/musica/%s/annulla" % id_), {"ok": True})
        self.assertIsNone(self.lavoro("musica", id_))
        self.assertTrue(os.path.isfile(os.path.join(self.c["scaricati"], "Eminem - Without Me.mp3")))
        self.assertEqual(self.s.json("GET", "/api/extra/stato")["musica_dir"], self.c["scaricati"])

    def test_musica_link(self):
        # un link di un altro sito: titolo dalla pagina
        l = self.finito("musica", self.s.json("POST", "/api/extra/musica", {"url": "https://soundcloud.com/x/brano1"})["id"], 40)
        self.assertEqual((l["stato"], l["nome"], l["yt"]), ("fatto", "Video di prova.mp3", ""), l)
        self.assertEqual(self.ffmpeg_ultimo()["tag"]["purl"], "https://soundcloud.com/x/brano1")
        # un link di YouTube vale come un brano della ricerca
        l = self.finito("musica", self.s.json("POST", "/api/extra/musica", {"url": "https://youtu.be/Collegato01?si=abc"})["id"], 40)
        self.assertEqual((l["stato"], l["yt"]), ("fatto", "Collegato01"), l)
        self.assertEqual(l["titolo"], "Video di prova")

    def test_musica_annulla_ed_errori(self):
        id_ = self.s.json("POST", "/api/extra/musica", {"url": "https://example.com/m/lento"})["id"]
        self.assertTrue(aspetta(lambda: (self.lavoro("musica", id_) or {}).get("progresso", 0) > 0, 15))
        self.assertEqual(self.s.json("POST", "/api/extra/musica/%s/annulla" % id_), {"ok": True})
        l = self.finito("musica", id_, 15)
        self.assertEqual((l["stato"], l["errore"]), ("errore", "Annullato"))
        l = self.finito("musica", self.s.json("POST", "/api/extra/musica", {"url": "https://example.com/m/errore"})["id"])
        self.assertEqual(l["stato"], "errore")
        self.assertIn("Video non disponibile", l["errore"])
        for corpo in ({}, {"id": "corto"}, {"url": "ftp://example.com/x"}, {"url": "non un link"}):
            self.assertIn("errore", self.s.json("POST", "/api/extra/musica", corpo, codice=400), corpo)
        self.s.json("POST", "/api/extra/musica", {"id": "Scarica0001"}, codice=403, intest={"Origin": "http://cattivo.example"})
        self.s.json("POST", "/api/extra/musica/nessuno/annulla", codice=404)

    # ----- dispositivi (telecomando) -----

    def test_gestione_senza_indirizzo_pubblico(self):
        r = self.s.json("POST", "/api/extra/gestione/persone", {"nome": "Ida"}, codice=409)
        self.assertIn("ATLANTE_PUBBLICO", r["errore"])
        r = self.s.json("POST", "/api/extra/inviti", {"nome": "Ugo"}, codice=409)   # «Condividi l'app» di Samuele
        self.assertIn("ATLANTE_PUBBLICO", r["errore"])
        # senza link non resta nessuna persona creata a metà (prima Ida e Ugo restavano in Persone, senza link)
        nomi = [p["nome"] for p in self.s.json("GET", "/api/extra/gestione/persone")["persone"]]
        self.assertNotIn("Ida", nomi)
        self.assertNotIn("Ugo", nomi)

    def test_diari_scatola_nera(self):
        """I diari audio arrivano con lo stato e restano sul disco del Mac (uguali in tutto: una volta sola)."""
        iphone = "iphone-diario-0001"
        v1 = {"q": "11-01T21:00:01", "e": "mix", "b": "Brano A", "match": True}
        v2 = {"q": "11-01T21:00:01", "e": "allineo", "b": "Brano B", "scarto": 0.12, "ms": 400}
        v3 = {"q": "11-01T21:00:01", "e": "allineo", "b": "Brano B", "scarto": 0.07, "ms": 800}   # stesso secondo, altra voce
        st = lambda voci: {"nome": "iPhone di Samuele", "tipo": "iphone", "stato": {"mix": {"on": True, "diario": voci}}}
        self.s.json("POST", "/api/extra/dispositivi/%s/stato" % iphone, st([v1, v2]))
        self.s.json("POST", "/api/extra/dispositivi/%s/stato" % iphone, st([v1, v2, v3]))   # ogni stato rimanda le ultime
        self.s.json("POST", "/api/extra/dispositivi/mac-senza-diario-01/stato", {"nome": "Mac", "tipo": "mac", "stato": {}})
        d = {x["id"]: x for x in self.s.json("GET", "/api/extra/diari")["dispositivi"]}
        self.assertNotIn("mac-senza-diario-01", d)
        self.assertEqual((d[iphone]["nome"], d[iphone]["tipo"], d[iphone]["voci"]), ("iPhone di Samuele", "iphone", [v1, v2, v3]))
        with open(os.path.join(self.c["cache"], "diari.json"), encoding="utf-8") as f:   # sul disco: si legge anche dopo
            self.assertEqual(json.load(f)[iphone]["voci"], [v1, v2, v3])
        self.s.json("POST", "/api/extra/diari", {}, codice=405)
        # gli invitati: il loro diario non si tiene (il controllo è prima di qualsiasi file)
        m = carica_modulo("musica_libreria_diari")
        x = m.Diari()
        x.aggiungi("ospite-diario-01", "iPhone", "iphone", "ospite1", {"mix": {"diario": [v1]}})
        self.assertEqual((x.d, x.file), ({}, None))

    def test_pronuncia(self):
        """Le righe del testo in altri alfabeti in lettere latine (macOS); quelle già latine tornano uguali, sempre."""
        self.assertEqual(self.s.json("POST", "/api/extra/pronuncia", {"righe": ["Ciao amore", "Hello"]}), {"righe": ["Ciao amore", "Hello"]})
        for male in ({}, {"righe": []}, {"righe": "Привет"}, {"righe": [1]}, {"righe": [""]}, {"righe": ["x" * 301]}, {"righe": ["a"] * 301}):
            self.s.json("POST", "/api/extra/pronuncia", male, codice=400)
        self.s.json("GET", "/api/extra/pronuncia", codice=405)
        if sys.platform == "darwin":   # sul Mac mini: la trascrizione vera di macOS
            r = self.s.json("POST", "/api/extra/pronuncia", {"righe": ["Привет", "Ciao", "我爱你", "ありがとう 君"]})["righe"]
            self.assertEqual(r[0], "Privet")
            self.assertEqual(r[1], "Ciao")
            self.assertIn("ài", r[2])
            self.assertTrue(r[3].startswith("arigatou") and r[3].endswith("君"), r[3])   # i kanji restano
        else:
            self.s.json("POST", "/api/extra/pronuncia", {"righe": ["Привет"]}, codice=503)
        # la memoria: ogni riga a macOS una volta sola
        m = carica_modulo("musica_libreria_pronuncia")
        chiamate = []
        m._trascrivi = lambda r: (chiamate.append(list(r)), [x[::-1] for x in r])[1]
        p = m.Pronuncia()
        self.assertEqual(p.righe(["Ciao", "Привет", "我爱你"]), ["Ciao", "тевирП", "你爱我"])
        self.assertEqual(p.righe(["Привет", "Hello", "Ελλάδα"]), ["тевирП", "Hello", "αδάλλΕ"])
        self.assertEqual(chiamate, [["Привет", "我爱你"], ["Ελλάδα"]])

    def test_dispositivi(self):
        iphone, mac = "iphone-prova-0001", "mac-prova-00000001"
        stato = {"brano": {"sid": "abc", "titolo": "Without Me", "artista": "Eminem"}, "suona": True, "t": 12.5,
                 "coda": ["abc", "def"]}
        self.assertEqual(self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac,
                                     {"nome": "  MacBook   di Samuele ", "tipo": "mac", "stato": stato}), {"comandi": []})
        self.s.json("POST", "/api/extra/dispositivi/%s/stato" % iphone, {"nome": "iPhone", "tipo": "telefono", "stato": {}})
        d = {x["id"]: x for x in self.s.json("GET", "/api/extra/dispositivi")["dispositivi"]}
        self.assertEqual((d[mac]["nome"], d[mac]["tipo"], d[mac]["stato"]), ("MacBook di Samuele", "mac", stato))
        self.assertEqual(d[iphone]["tipo"], "pc")   # tipo sconosciuto
        self.assertLess(d[mac]["fa"], 5)
        # comando dall'iPhone al Mac: l'attesa lunga del Mac risponde subito
        esito = {}

        def attendi():
            t0 = time.time()
            esito["c"] = self.s.json("GET", "/api/extra/dispositivi/%s/comandi?attesa=10" % mac)["comandi"]
            esito["dopo"] = time.time() - t0
        th = threading.Thread(target=attendi)
        th.start()
        time.sleep(0.4)
        self.assertEqual(self.s.json("POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "seek", "t": 42}), {"ok": True})
        th.join(10)
        self.assertEqual(esito["c"], [{"azione": "seek", "t": 42}])
        self.assertLess(esito["dopo"], 5)
        # consegnato una volta sola; senza comandi l'attesa finisce vuota
        self.assertEqual(self.s.json("GET", "/api/extra/dispositivi/%s/comandi?attesa=0.3" % mac)["comandi"], [])
        # i comandi arrivano anche con lo stato (se l'attesa lunga non c'è)
        self.s.json("POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "pause"})
        self.s.json("POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "next"})
        self.assertEqual(self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"nome": "MacBook", "stato": stato})["comandi"],
                         [{"azione": "pause"}, {"azione": "next"}])
        # errori
        self.assertIn("errore", self.s.json("POST", "/api/extra/dispositivi/sconosciuto-000/comando", {"azione": "play"}, codice=404))
        self.assertIn("errore", self.s.json("POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "spegni"}, codice=400))
        self.assertIn("errore", self.s.json("POST", "/api/extra/dispositivi/corto/stato", {"stato": {}}, codice=400))
        self.assertIn("errore", self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"stato": [1]}, codice=400))
        self.assertIn("errore", self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"stato": {"x": "a" * 40000}}, codice=413))
        self.assertIn("errore", self.s.json("GET", "/api/extra/dispositivi/%s/comandi?attesa=x" % mac, codice=400))
        self.assertIn("errore", self.s.json("GET", "/api/extra/dispositivi/%s/stato" % mac, codice=405))
        self.s.json("POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "play"}, codice=403,
                    intest={"Origin": "http://cattivo.example"})

    # ----- voci e audiolibri -----

    def test_voci(self):
        v = self.s.json("GET", "/api/extra/voci")["voci"]
        # prima le italiane, poi le altre per lingua
        self.assertEqual([x["nome"] for x in v], ["Alice", "Eddy (Italian (Italy))", "Fiona", "Alex"])
        self.assertEqual(v[1], {"nome": "Eddy (Italian (Italy))", "lingua": "it_IT", "esempio": "Ciao! Mi chiamo Eddy."})
        self.assertEqual(v[2]["lingua"], "en-scotland")

    def test_audiolibro(self):
        corpo = {"titolo": "Libro di prova", "autore": "Autrice", "voce": "Alice", "velocita": 200,
                 "capitoli": [{"titolo": "Uno", "testo": "Nel mezzo del cammin di nostra vita è così."},
                              {"titolo": "Vuoto", "testo": "   "},
                              {"titolo": "Due/tre: fine", "testo": "Secondo capitolo."}]}
        id_ = self.s.json("POST", "/api/extra/audiolibro", corpo)["id"]
        l = self.finito("audiolibro", id_)
        self.assertEqual(l["stato"], "fatto", l)
        self.assertEqual((l["titolo"], l["autore"], l["progresso"]), ("Libro di prova", "Autrice", 100))
        self.assertEqual([(c["n"], c["titolo"], c["pronto"]) for c in l["capitoli"]],
                         [(0, "Uno", True), (1, "Due/tre: fine", True)])
        self.assertAlmostEqual(l["capitoli"][0]["durata"], 4.3, places=1)
        cart = os.path.join(self.c["libri"], "Autrice - Libro di prova")
        self.assertEqual(sorted(os.listdir(cart)), ["001 Uno.m4a", "002 Due tre fine.m4a"])
        with open(os.path.join(self.c["finto"], "say.log"), encoding="utf-8") as f:
            chiamate = [json.loads(r) for r in f if r.strip()]
        primo = [c for c in chiamate if c["testo"].startswith("Nel mezzo")][-1]
        self.assertEqual(primo["testo"], "Nel mezzo del cammin di nostra vita è così.")
        a = primo["args"]
        self.assertEqual(a[a.index("-v") + 1], "Alice")
        self.assertEqual(a[a.index("-r") + 1], "200")
        self.assertTrue(a[a.index("-o") + 1].endswith(".m4a"))
        st, h, b = self.s.get("/api/extra/audiolibro/file/%s/0" % id_)
        self.assertEqual((st, h["Content-Type"]), (200, "audio/mp4"))
        self.assertEqual(b[4:8], b"ftyp")
        st, h, b = self.s.get("/api/extra/audiolibro/file/%s/1" % id_, intest={"Range": "bytes=0-7"})
        self.assertEqual((st, len(b)), (206, 8))
        self.assertEqual(self.s.get("/api/extra/audiolibro/file/%s/2" % id_)[0], 404)
        self.assertEqual(self.s.get("/api/extra/audiolibro/file/%s/x" % id_)[0], 404)
        # DELETE: via dall'elenco e dal disco
        self.assertEqual(self.s.json("DELETE", "/api/extra/audiolibro/" + id_), {"ok": True})
        self.assertIsNone(self.lavoro("audiolibro", id_))
        self.assertFalse(os.path.exists(cart))
        self.s.json("DELETE", "/api/extra/audiolibro/" + id_, codice=404)

    def test_audiolibro_richieste_sbagliate(self):
        self.s.json("POST", "/api/extra/audiolibro", {"titolo": "x", "capitoli": []}, codice=400)
        self.s.json("POST", "/api/extra/audiolibro", {"titolo": "x", "capitoli": [{"testo": ""}]}, codice=400)
        j = self.s.json("POST", "/api/extra/audiolibro", {"voce": "Nessuna", "capitoli": [{"testo": "ciao"}]}, codice=400)
        self.assertIn("Voce", j["errore"])

    # ----- IA e dispositivo -----

    def test_ia_senza_ollama(self):
        self.assertEqual(self.s.json("GET", "/api/extra/ia"), {"attiva": False, "modelli": [], "modello": ""})
        j = self.s.json("POST", "/api/extra/ia", {"prompt": "Ciao", "sistema": "", "json": False}, codice=503)
        self.assertEqual(j, {"errore": "IA locale non attiva sul Mac: installa Ollama (ollama.com) e un modello, "
                                       "es. ollama pull llama3.2"})
        self.s.json("POST", "/api/extra/ia", {"prompt": ""}, codice=400)

    def test_dispositivo(self):
        j = self.s.json("GET", "/api/extra/dispositivo", tempo=60)
        for k in ("nome", "sistema", "versione", "avvio", "memoria", "dischi", "pulizia"):
            self.assertIn(k, j)
        self.assertTrue(j["nome"])
        self.assertGreater(j["memoria"]["totale"], 0)
        self.assertGreaterEqual(j["memoria"]["libera"], 0)
        self.assertGreater(j["avvio"], 0)
        self.assertTrue(j["dischi"])
        d = j["dischi"][0]
        self.assertEqual(d["percorso"], "/")
        self.assertGreater(d["totale"], 0)
        self.assertGreaterEqual(d["libero"], 0)
        self.assertIsInstance(j["pulizia"], list)
        for v in j["pulizia"]:
            self.assertTrue({"nome", "percorso", "dimensione"} <= set(v), v)


def suono_finto(secondi, seme, hz=8000):
    """Audio finto a 8 kHz: colpi casuali (circa 4 al secondo, ampiezze e lunghezze diverse) su un fondo leggero,
    come gli attacchi di un brano vero. Stesso seme = stesso suono."""
    import array
    import random
    r = random.Random(seme)
    a = array.array("h", bytes(2 * int(secondi * hz)))
    t = 0.0
    while True:
        t += r.expovariate(4.0)
        if t >= secondi:
            break
        i, amp, lung = int(t * hz), r.randint(2000, 20000), r.randint(80, 400)
        for k in range(min(lung, len(a) - i)):
            a[i + k] = max(-32767, min(32767, a[i + k] + int(amp * (1 - k / lung) * (1 if (k // 3) % 2 else -1))))
    for j in range(0, len(a), 7):
        a[j] = max(-32767, min(32767, a[j] + r.randint(-150, 150)))
    return a


class TestVideoclip(unittest.TestCase):
    """Allineamento brano ↔ videoclip su suoni finti e preparazione con scaricamento e audio finti."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_clip", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.brano = suono_finto(120, 1)

    def tempo_video(self, mappa, t):
        for x in mappa:
            if x["da"] <= t < x["a"]:
                return t + x["sp"] + x.get("k", 0) * (t - x["da"])
        return None

    def allinea(self, brano, video):
        return self.m.allinea(self.m._caratteristiche([brano]), self.m._caratteristiche([video]))

    def test_introduzione_e_taglio(self):
        b, hz = self.brano, 8000
        video = suono_finto(7.3, 99) + b[:60 * hz] + b[80 * hz:]   # 7,3 s in più all'inizio, 20 s tagliati a metà
        r = self.allinea(b, video)
        self.assertEqual(len(r["mappa"]), 2, r)
        for t in (2, 10, 30, 50, 57):
            self.assertAlmostEqual(self.tempo_video(r["mappa"], t), t + 7.3, delta=0.03, msg=(t, r["mappa"]))
        for t in (83, 90, 110, 117):
            self.assertAlmostEqual(self.tempo_video(r["mappa"], t), t - 12.7, delta=0.03, msg=(t, r["mappa"]))
        for t in (62, 70, 77):   # il pezzo tagliato dal video: copertina, mai un'altra scena
            self.assertIsNone(self.tempo_video(r["mappa"], t), (t, r["mappa"]))
        self.assertGreater(r["copertura"], 0.75)

    def test_finale_diverso_e_silenzio(self):
        import array
        b, hz = self.brano, 8000
        silenzio = array.array("h", bytes(2 * 20 * hz))
        con_silenzio = b[:50 * hz] + silenzio + b[50 * hz:]   # 20 s muti in mezzo al brano
        video = b[:50 * hz] + silenzio + b[50 * hz:100 * hz] + suono_finto(30, 5)   # finale del video diverso
        r = self.allinea(con_silenzio, video)
        self.assertAlmostEqual(self.tempo_video(r["mappa"], 20), 20, delta=0.03, msg=r["mappa"])
        self.assertAlmostEqual(self.tempo_video(r["mappa"], 110), 110, delta=0.03, msg=r["mappa"])
        for t in (125, 135):   # il brano finisce in un altro modo: copertina
            self.assertIsNone(self.tempo_video(r["mappa"], t), (t, r["mappa"]))

    def test_deriva(self):
        # il video è l'1,5 per mille più lento (es. 25 contro 24,96 fotogrammi) e comincia 4 s dopo
        import array
        b = self.brano
        lento = array.array("h", (b[int(i / 1.0015)] for i in range(int(len(b) * 1.0015))))
        r = self.allinea(b, suono_finto(4, 3) + lento)
        for t in (5, 60, 115):
            self.assertAlmostEqual(self.tempo_video(r["mappa"], t), 4 + t * 1.0015, delta=0.03, msg=(t, r["mappa"]))

    def test_video_senza_rapporto(self):
        r = self.allinea(self.brano, suono_finto(150, 42))
        self.assertLess(r["copertura"], self.m.CLIP_COPERTURA, r)

    def test_preparazione_e_scheda(self):
        m = self.m
        base = tempfile.mkdtemp(prefix="atlante-clip-")
        try:
            cart, brano = os.path.join(base, "clip"), os.path.join(base, "A - Brano.mp3")
            with open(brano, "wb") as f:
                f.write(b"mp3")
            piano = os.path.join(base, "piano.json")
            with open(piano, "w") as f:
                json.dump({"A - Brano.mp3": {"id": "abcdefghijk"}, "B.mp3": None}, f)
            v = m.Videoclip(piano, cart)
            pcm = {brano: self.brano}
            vid_pcm = suono_finto(2.5, 7) + self.brano

            def scarica(vid):
                p = os.path.join(cart, vid + ".mp4")
                with open(p, "wb") as f:
                    f.write(b"video")
                pcm[p] = vid_pcm
                return p
            v._scarica = scarica
            m._bande = lambda p, ff: [pcm[p]]
            m._programma = lambda n: "/bin/" + n
            m._durata_audio = lambda p: 122.5
            s = v.prepara("A - Brano.mp3", brano)
            self.assertEqual(s["stato"], "pronto", s)
            self.assertAlmostEqual(s["mappa"][0]["sp"], 2.5, delta=0.03)
            st = os.stat(brano)
            firma = "%d:%d" % (st.st_size, int(st.st_mtime))
            self.assertEqual(v.pronti(), {"A - Brano.mp3": firma})
            x = v.stato(brano, firma)
            self.assertEqual((x["stato"], x["url"], x["durata"]), ("pronto", "clip/file/abcdefghijk.mp4", 122.5))
            # il file del brano cambia (es. versione explicit): si riallinea, la scheda vecchia non vale più
            self.assertEqual(v.stato(brano, "1:2")["stato"], "in coda")
            self.assertEqual(v.stato(os.path.join(base, "B.mp3"), "1:1"), {"stato": "nessuno"})
        finally:
            shutil.rmtree(base, ignore_errors=True)


class TestClipServer(unittest.TestCase):
    """API dei videoclip con un brano della libreria e il suo videoclip già pronto (scheda e MP4 finti)."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-clipsrv-")
        cls.c = prepara_cartelle(cls.base)
        cls.brano = os.path.join(cls.c["musica"], "Artista - Brano.mp3")
        with open(cls.brano, "wb") as f:
            f.write(b"ID3\x03\x00\x00\x00\x00\x00\x00" + (b"\xff\xfb\x90\x00" + bytes(413)) * 20)
        cls.clip = os.path.join(cls.base, "clip")
        os.makedirs(cls.clip)
        with open(os.path.join(cls.clip, "abcdefghijk.mp4"), "wb") as f:
            f.write(bytes(range(256)) * 8)
        st = os.stat(cls.brano)
        cls.mappa = [{"da": 0.0, "a": 8.0, "sp": 3.25}]
        with open(os.path.join(cls.clip, "abcdefghijk.json"), "w") as f:
            json.dump({"id": "abcdefghijk", "nome": "Artista - Brano.mp3", "firma": "%d:%d" % (st.st_size, int(st.st_mtime)),
                       "stato": "pronto", "mappa": cls.mappa, "durata_video": 11.5, "versione": 2}, f)
        cls.piano = os.path.join(cls.base, "videoclip-piano.json")
        with open(cls.piano, "w") as f:
            json.dump({"Artista - Brano.mp3": {"id": "abcdefghijk"}}, f)
        cls.s = Server(cls.base, cls.c, ["--clip-piano", cls.piano, "--clip-dir", cls.clip]).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_pronto(self):
        cat = aspetta(lambda: self.s.json("GET", "/api/musica/catalogo")["brani"], 20)
        self.assertEqual(len(cat), 1, cat)
        self.assertIs(cat[0].get("clip"), True)
        j = self.s.json("GET", "/api/extra/clip/" + cat[0]["id"])
        self.assertEqual(j, {"stato": "pronto", "url": "clip/file/abcdefghijk.mp4", "mappa": self.mappa, "durata": 11.5})
        st, h, b = self.s.get("/api/extra/clip/file/abcdefghijk.mp4", intest={"Range": "bytes=0-9"})
        self.assertEqual((st, b, h["Content-Type"]), (206, bytes(range(10)), "video/mp4"))
        a = self.s.json("GET", "/api/extra/clip")
        self.assertEqual((a["attivo"], a["totale"], a["pronti"], a["auto"]), (True, 1, 1, False))

    def test_errori(self):
        self.assertIn("errore", self.s.json("GET", "/api/extra/clip/nessuno", codice=404))
        for n in ("../x.mp4", "corto.mp4", "abcdefghijk.mov", "zzzzzzzzzzz.mp4"):
            self.assertEqual(self.s.get("/api/extra/clip/file/" + quote(n))[0], 404, n)


class TestDispositiviTempi(unittest.TestCase):
    """Scadenze del telecomando con i tempi accorciati: comandi vecchi scartati, dispositivi spariti, limite dell'elenco."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_disp", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def test_scadenze(self):
        m = self.m
        m.COMANDO_SCADE, m.DISP_VIVO = 0.3, 0.6
        d = m.Dispositivi()
        d.stato("vecchio-0001", {"nome": "iPhone", "stato": {}})
        d.comando("vecchio-0001", {"azione": "play"})
        time.sleep(0.4)
        self.assertEqual(d.stato("vecchio-0001", {"nome": "iPhone", "stato": {}}), [])   # «riproduci» troppo vecchio
        time.sleep(0.7)
        self.assertEqual(d.elenco(), [])   # non si fa sentire: sparito
        with self.assertRaises(m.ErroreExtra) as e:
            d.comando("vecchio-0001", {"azione": "play"})
        self.assertEqual(e.exception.codice, 404)
        # l'attesa lunga lo tiene vivo
        d.stato("vivo-00000001", {"nome": "Mac", "stato": {}})
        for _ in range(3):
            d.attendi("vivo-00000001", 0.3)
        self.assertEqual([x["id"] for x in d.elenco()], ["vivo-00000001"])

    def test_limite(self):
        m = self.m
        m.DISP_VIVO, m.DISP_MAX = 60, 3
        d = m.Dispositivi()
        for i in range(5):
            d.stato("disp-%04d" % i, {"nome": "D%d" % i, "stato": {}})
            time.sleep(0.01)
        self.assertEqual([x["id"] for x in d.elenco()], ["disp-0004", "disp-0003", "disp-0002"])


class TestPreferitoBlocco(unittest.TestCase):
    """★ dalla schermata di blocco: il comando rapido dell'iPhone chiede al Mac (POST preferito); il Mac sa cosa suona su
    ogni dispositivo (lo stato del telecomando), mette quel brano nei Preferiti dell'account e lo dice all'app (comando
    «preferito»). Un server tutto suo: i dispositivi delle altre prove non contano."""

    IPHONE, MAC = "iphone-pref-0001", "mac-pref-00000001"

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-pref-")
        cls.c = prepara_cartelle(cls.base)
        cls.s = Server(cls.base, cls.c).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_fissati_e_cartelle(self):
        """I Fissati in cima alla Libreria (pseudo-playlist «_fissati») e le cartelle delle playlist si sincronizzano."""
        L = lambda: {x["id"]: x for x in self.s.json("GET", "/api/extra/liste")["playlist"]}
        fis = [{"t": "album", "k": "Dua Lipa\u0001Future Nostalgia"}, {"t": "song", "k": "rabc"}, {"t": "artist", "k": "Mina"},
               {"t": "playlist", "k": "pl1"}]
        self.s.json("POST", "/api/extra/liste", {"playlist": [
            {"id": "_fissati", "name": "", "ids": [], "fissati": fis, "updated": 5000, "extra": 1},
            {"id": "pl1", "name": "Corsa", "ids": ["rabc"], "updated": 5000, "cartella": "  Sport   e   corsa  "},
            {"id": "pl2", "name": "Sera", "ids": [], "updated": 5000, "cartella": "   "}]})
        d = L()
        self.assertEqual(d["_fissati"]["fissati"], fis)
        self.assertEqual((d["_fissati"]["ids"], d["_fissati"]["name"]), ([], ""))
        self.assertNotIn("extra", d["_fissati"])
        self.assertEqual(d["pl1"]["cartella"], "Sport e corsa")
        self.assertNotIn("cartella", d["pl2"])
        # vince il più recente; quelli sbagliati non passano (e non cancellano quelli buoni)
        for male in ([{"t": "video", "k": "x"}], [{"t": "song", "k": ""}], [{"t": "song"}], "no", [{"t": "song", "k": "x" * 301}],
                     [{"t": "song", "k": "r%d" % i} for i in range(31)]):
            self.s.json("POST", "/api/extra/liste", {"playlist": [{"id": "_fissati", "ids": [], "fissati": male, "updated": 9000}]})
            self.assertEqual(L()["_fissati"]["fissati"], fis, male)
        self.s.json("POST", "/api/extra/liste", {"playlist": [{"id": "_fissati", "ids": [], "fissati": fis[:1], "updated": 4000}]})
        self.assertEqual(L()["_fissati"]["fissati"], fis, "uno più vecchio non vince")
        self.s.json("POST", "/api/extra/liste", {"playlist": [{"id": "_fissati", "ids": [], "fissati": [], "updated": 6000}]})
        self.assertEqual(L()["_fissati"]["fissati"], [])
        # una playlist nuova con il nome vuoto o uguale non diventa i Fissati (né il contrario)
        self.s.json("POST", "/api/extra/liste", {"playlist": [{"id": "plX", "name": "Corsa", "ids": ["rz"], "updated": 7000}]})
        d = L()
        self.assertEqual(d["pl1"]["ids"], ["rabc", "rz"], "la stessa playlist da un altro dispositivo resta una")
        self.assertEqual(d["_fissati"]["fissati"], [])

    def preferiti(self):
        l = next((x for x in self.s.json("GET", "/api/extra/liste")["playlist"] if x["id"] == "_preferiti"), None)
        return l["ids"] if l and not l.get("deleted") else []

    def riga(self, percorso="/api/extra/preferito?formato=testo", corpo=None):
        st, h, b = richiesta(self.s.porta, "POST", percorso, corpo or {})
        self.assertEqual(st, 200, b)
        self.assertTrue(h.get("Content-Type", "").startswith("text/plain"), h.get("Content-Type"))
        return b.decode("utf-8")

    def stato(self, disp, tipo, sid, titolo, suona, artista=""):
        brano = {"sid": sid, "titolo": titolo}
        if artista:
            brano["artista"] = artista
        self.s.json("POST", "/api/extra/dispositivi/%s/stato" % disp,
                    {"nome": tipo.capitalize(), "tipo": tipo, "stato": {"brano": brano, "suona": suona, "t": 30}})

    def test_1_niente_in_riproduzione(self):
        self.assertIn("Niente in riproduzione", self.s.json("POST", "/api/extra/preferito", codice=409)["errore"])
        # per il comando rapido: una riga, sempre 200
        self.assertTrue(self.riga().startswith("⚠️ Niente in riproduzione"))

    def test_2_il_brano_che_suona(self):
        # il Mac ha un brano in pausa ed è sentito per ultimo, l'iPhone suona: vale l'iPhone
        self.stato(self.IPHONE, "iphone", "abc123", "Levitating", True, "Dua Lipa")
        self.stato(self.MAC, "mac", "mac999", "Altro brano", False)
        seq = self.s.json("GET", "/api/extra/liste")["seq"]
        j = self.s.json("POST", "/api/extra/preferito")
        self.assertEqual((j["ok"], j["preferito"], j["prima"]), (True, True, False))
        self.assertEqual(j["brano"], {"id": "rabc123", "titolo": "Levitating", "artista": "Dua Lipa", "album": ""})
        self.assertEqual(j["dispositivo"], {"id": self.IPHONE, "nome": "Iphone", "tipo": "iphone"})
        self.assertEqual(j["testo"], "★ Aggiunto ai Preferiti: «Levitating» – Dua Lipa")
        self.assertEqual(self.preferiti(), ["rabc123"])
        # l'app dell'iPhone riceve il comando che accende la stella (una volta sola)
        self.assertEqual(self.s.json("GET", "/api/extra/dispositivi/%s/comandi?attesa=1" % self.IPHONE)["comandi"],
                         [{"azione": "preferito", "id": "rabc123", "on": True}])
        self.assertEqual(self.s.json("GET", "/api/extra/dispositivi/%s/comandi?attesa=0.2" % self.IPHONE)["comandi"], [])
        # le altre app lo ricevono alla prossima sincronizzazione: i Preferiti dell'account sono cambiati dopo «seq»
        r = self.s.json("POST", "/api/extra/liste", {"playlist": [], "dopo": seq})
        self.assertEqual([(l["id"], l["ids"]) for l in r["playlist"]], [("_preferiti", ["rabc123"])])
        # di nuovo: già lì, niente doppioni
        self.assertEqual(self.riga(), "★ È già nei Preferiti: «Levitating» – Dua Lipa")
        self.assertEqual(self.preferiti(), ["rabc123"])
        # «cambia», come la stella di Apple Music: la toglie; «togli» quando non c'è: resta fuori
        j = self.s.json("POST", "/api/extra/preferito", {"azione": "cambia"})
        self.assertEqual((j["preferito"], j["prima"], j["testo"]), (False, True, "☆ Tolto dai Preferiti: «Levitating» – Dua Lipa"))
        self.assertEqual(self.preferiti(), [])
        self.assertEqual(self.riga("/api/extra/preferito?formato=testo&azione=togli"), "☆ Non è nei Preferiti: «Levitating» – Dua Lipa")
        # un'app che sincronizza dopo con i suoi Preferiti vecchi non rimette il brano: vince la modifica più recente
        self.s.json("POST", "/api/extra/liste", {"playlist": [{"id": "_preferiti", "ids": ["rabc123"], "updated": 1000}]})
        self.assertEqual(self.preferiti(), [])
        self.s.json("POST", "/api/extra/preferito")   # e di nuovo dentro, in coda agli altri
        self.s.json("POST", "/api/extra/liste", {"playlist": [{"id": "_preferiti", "ids": ["rx1", "rabc123"],
                                                                 "updated": int(time.time() * 1000) + 5000}]})
        self.s.json("POST", "/api/extra/preferito?azione=togli")
        self.s.json("POST", "/api/extra/preferito")
        self.assertEqual(self.preferiti(), ["rx1", "rabc123"])

    def test_3_due_dispositivi_che_suonano(self):
        self.stato(self.IPHONE, "iphone", "abc123", "Levitating", True)
        self.stato(self.MAC, "mac", "mac999", "Altro brano", True)   # sentito per ultimo
        self.assertEqual(self.s.json("POST", "/api/extra/preferito")["dispositivo"]["id"], self.MAC)
        # il comando rapido dell'iPhone dice «iphone»: vale l'iPhone (anche nell'indirizzo)
        self.assertEqual(self.s.json("POST", "/api/extra/preferito", {"tipo": "iphone"})["dispositivo"]["id"], self.IPHONE)
        self.assertEqual(self.s.json("POST", "/api/extra/preferito?tipo=iphone")["dispositivo"]["id"], self.IPHONE)
        self.assertEqual(self.s.json("POST", "/api/extra/preferito", {"tipo": "frigorifero"})["dispositivo"]["id"], self.MAC)

    def test_4_errori(self):
        # un brano che non è nella libreria del Mac (solo su quel telefono): la stella si mette dall'app
        self.stato(self.IPHONE, "iphone", "", "Registrazione mia", True)
        self.stato(self.MAC, "mac", "", "Altro", False)
        self.assertIn("non è nella libreria del Mac", self.s.json("POST", "/api/extra/preferito", codice=409)["errore"])
        self.assertEqual(self.riga(), "⚠️ «Registrazione mia» non è nella libreria del Mac: la stella si mette dall'app")
        self.assertIn("errore", self.s.json("POST", "/api/extra/preferito", {"azione": "spegni"}, codice=400))
        self.assertIn("errore", self.s.json("GET", "/api/extra/preferito", codice=405))
        # un altro sito aperto nel browser non mette stelle
        self.s.json("POST", "/api/extra/preferito", codice=403, intest={"Origin": "http://cattivo.example"})

    def test_5_comando_rapido(self):
        p = os.path.join(self.c["cache"], "preferito.shortcut")
        if os.path.exists(p):
            os.unlink(p)
        self.assertIn("non è ancora pronto", self.s.json("GET", "/api/extra/preferito/comando-rapido", codice=404)["errore"])
        with open(p, "wb") as f:
            f.write(b"AEA1-finto")
        st, h, b = self.s.get("/api/extra/preferito/comando-rapido")
        self.assertEqual((st, b), (200, b"AEA1-finto"))
        self.assertIn('filename="Preferito Atlante.shortcut"', h.get("Content-Disposition", ""))
        self.assertEqual(h.get_all("Cache-Control"), ["no-store"])


class TestProxyInterno(unittest.TestCase):
    """Il proxy dentro un server qualsiasi (gestisci_extra), verso un sito «pubblico» finto su 127.0.0.1:
    rimandi, Content-Type, limite di 15 MB, codici d'errore e rimando verso un indirizzo vietato."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True   # niente __pycache__ accanto al server
        spec = importlib.util.spec_from_file_location("musica_libreria_prova", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.vietato_vero = staticmethod(cls.m._ip_vietato)
        cls.m._ip_vietato = lambda ip: ip == "127.0.0.2"   # qui 127.0.0.1 fa da sito pubblico

        class Sito(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path == "/rimando":
                    self.send_response(302)
                    self.send_header("Location", "/feed?a=1")
                    self.end_headers()
                elif self.path == "/feed?a=1":
                    corpo = "<rss>è</rss>".encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/rss+xml; charset=utf-8")
                    self.send_header("Content-Length", str(len(corpo)))
                    self.end_headers()
                    self.wfile.write(corpo)
                elif self.path == "/vietato":
                    self.send_response(301)
                    self.send_header("Location", "http://127.0.0.2:%d/feed?a=1" % self.server.server_port)
                    self.end_headers()
                elif self.path == "/grande":   # 16 MB senza Content-Length
                    self.send_response(200)
                    self.send_header("Content-Type", "application/octet-stream")
                    self.end_headers()
                    try:
                        for _ in range(64):
                            self.wfile.write(b"x" * 262144)
                    except OSError:
                        pass
                elif self.path == "/dichiarato":
                    self.send_response(200)
                    self.send_header("Content-Length", str(20 * 1024 * 1024))
                    self.end_headers()
                elif self.path == "/episodio":   # 20 MB di audio: passa a pezzi, oltre il limite delle pagine
                    self.send_response(200)
                    self.send_header("Content-Type", "audio/mpeg")
                    self.send_header("Content-Length", str(80 * 262144))
                    self.end_headers()
                    try:
                        for _ in range(80):
                            self.wfile.write(b"a" * 262144)
                    except OSError:
                        pass
                elif self.path.startswith("/media-"):   # audio con tipi strani: due, un elenco, parametri
                    tipi = {"/media-elenco": ["audio/mpeg, text/html"], "/media-due": ["audio/mpeg", "text/html"],
                            "/media-parametri": ["Video/MP4; codecs=avc1"], "/media-strano": ["audio/x<b>"],
                            "/media-grande": ["application/octet-stream"]}[self.path]
                    corpo = b"<script>alert(1)</script>" + b"a" * (16 * 1024 * 1024 if self.path == "/media-grande" else 1000)
                    self.send_response(200)
                    for x in tipi:
                        self.send_header("Content-Type", x)
                    self.send_header("Content-Length", str(len(corpo)))
                    self.end_headers()
                    try:
                        self.wfile.write(corpo)
                    except OSError:
                        pass
                elif self.path == "/parziale":   # un audio che sa rispondere a un pezzo (Range), come i siti veri
                    tutto = bytes(range(256)) * 40
                    m_ = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range") or "")
                    if m_:
                        da, a = int(m_.group(1)), min(int(m_.group(2) or len(tutto) - 1), len(tutto) - 1)
                        self.send_response(206)
                        self.send_header("Content-Range", "bytes %d-%d/%d" % (da, a, len(tutto)))
                        tutto = tutto[da:a + 1]
                    else:
                        self.send_response(200)
                    self.send_header("Content-Type", "audio/mpeg")
                    self.send_header("Accept-Ranges", "bytes")
                    self.send_header("Content-Length", str(len(tutto)))
                    self.end_headers()
                    self.wfile.write(tutto)
                elif self.path == "/ua":
                    corpo = (self.headers.get("User-Agent") or "").encode()
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain")
                    self.send_header("Content-Length", str(len(corpo)))
                    self.end_headers()
                    self.wfile.write(corpo)
                else:
                    self.send_error(404)

            def log_message(self, *x):
                pass

        m = cls.m

        class Proxy(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                if m.controlla_accesso(self):   # senza password (ACC None): chi chiede è Samuele, come nel server
                    return
                if not m.gestisci_extra(self, "GET"):
                    self.send_error(404)

            def log_message(self, *x):
                pass

        cls.sito = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Sito)
        cls.proxy = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Proxy)
        for s in (cls.sito, cls.proxy):
            threading.Thread(target=s.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.m._ip_vietato = cls.vietato_vero
        for s in (cls.sito, cls.proxy):
            s.shutdown()
            s.server_close()

    def leggi(self, percorso):
        url = "http://127.0.0.1:%d%s" % (self.sito.server_port, percorso)
        return richiesta(self.proxy.server_port, "GET", "/api/extra/proxy?url=" + quote(url))

    def test_rimando_e_tipo(self):
        st, h, b = self.leggi("/rimando")
        self.assertEqual(st, 200, b)
        self.assertEqual(b.decode("utf-8"), "<rss>è</rss>")
        self.assertEqual(h["Content-Type"], "application/rss+xml; charset=utf-8")
        self.assertEqual(h["Cache-Control"], "no-store")
        self.assertTrue(h["X-Url-Finale"].endswith("/feed?a=1"))

    def test_user_agent_da_browser(self):
        st, h, b = self.leggi("/ua")
        self.assertEqual(st, 200)
        self.assertTrue(b.startswith(b"Mozilla/5.0"), b)

    def test_rimando_verso_indirizzo_vietato(self):
        st, h, b = self.leggi("/vietato")
        self.assertEqual(st, 403, b)

    def test_troppo_grande(self):
        self.assertEqual(self.leggi("/grande")[0], 413)
        self.assertEqual(self.leggi("/dichiarato")[0], 413)

    def test_audio_grande_passa(self):
        st, h, b = self.leggi("/episodio")
        self.assertEqual(st, 200)
        self.assertEqual(h["Content-Type"], "audio/mpeg")
        self.assertEqual(len(b), 80 * 262144)
        # aperto come pagina non può fare niente con i dati dell'app
        self.assertEqual((h["Content-Security-Policy"], h["X-Content-Type-Options"]), ("sandbox", "nosniff"))

    def test_pezzo_di_un_audio(self):
        # il lettore audio chiede un pezzo (Range: per andare avanti senza scaricare tutto): passa al sito, e torna il 206
        url = "http://127.0.0.1:%d/parziale" % self.sito.server_port
        st, h, b = richiesta(self.proxy.server_port, "GET", "/api/extra/proxy?url=" + quote(url),
                             intest={"Range": "bytes=1000-1099"})
        self.assertEqual((st, h["Content-Range"], h["Content-Type"]), (206, "bytes 1000-1099/10240", "audio/mpeg"))
        self.assertEqual(b, (bytes(range(256)) * 40)[1000:1100])
        self.assertEqual(h["Accept-Ranges"], "bytes")
        st, h, b = richiesta(self.proxy.server_port, "GET", "/api/extra/proxy?url=" + quote(url))   # senza Range: tutto
        self.assertEqual((st, len(b)), (200, 10240))
        # solo un pezzo semplice passa al sito (più pezzi insieme o un Range strano no: torna tutto)
        for r in ("bytes=1-2,5-6", "bytes=-100", "righe=1-2"):
            st, h, b = richiesta(self.proxy.server_port, "GET", "/api/extra/proxy?url=" + quote(url), intest={"Range": r})
            self.assertEqual((st, len(b)), (200, 10240), r)

    def test_tipi_degli_audio(self):
        # un tipo solo, audio/… o video/…, rimandato pulito; due tipi, un elenco o un tipo strano non sono un audio
        st, h, b = self.leggi("/media-parametri")
        self.assertEqual((st, h["Content-Type"]), (200, "video/mp4"))
        self.assertEqual((h["Content-Security-Policy"], h["X-Content-Type-Options"]), ("sandbox", "nosniff"))
        st, h, b = self.leggi("/media-grande")   # un file grande senza tipo passa a pezzi, come un audio
        self.assertEqual((st, h["Content-Type"], h["Content-Security-Policy"]), (200, "application/octet-stream", "sandbox"))
        for p in ("/media-elenco", "/media-due", "/media-strano"):
            st, h, b = self.leggi(p)
            self.assertEqual(st, 200, p)
            self.assertEqual(len(h.get_all("Content-Type")), 1, p)
            self.assertNotIn(",", h["Content-Type"], p)
            self.assertFalse(h["Content-Type"].startswith(("audio/", "video/")), (p, h["Content-Type"]))
            self.assertEqual((h["Content-Security-Policy"], h["X-Content-Type-Options"]), ("sandbox", "nosniff"), p)

    def test_errore_del_sito(self):
        st, h, b = self.leggi("/manca")
        self.assertEqual(st, 502)
        self.assertIn("404", json.loads(b.decode("utf-8"))["errore"])

    def test_indirizzi_vietati(self):
        v = self.vietato_vero
        for ip in ("127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.10", "169.254.169.254", "100.101.102.103",
                   "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1", "::ffff:192.168.0.1", "64:ff9b::7f00:1",
                   "2002:7f00:1::1", "255.255.255.255", "non un ip"):
            self.assertTrue(v(ip), ip)
        for ip in ("93.184.215.14", "8.8.8.8", "2606:4700:4700::1111", "::ffff:8.8.8.8"):
            self.assertFalse(v(ip), ip)


FUNNEL = {"Tailscale-Funnel-Request": "?1", "X-Forwarded-For": "203.0.113.7", "X-Forwarded-Proto": "https",
          "X-Forwarded-Host": "mac.esempio.ts.net:10000", "Host": "mac.esempio.ts.net:10000"}


class AiutiAccesso:
    """Quello che serve alle prove dell'accesso da Internet (tailscale funnel): la password, le richieste da fuori e gli
    invitati che entrano dal loro link. La classe di prova prepara self.s (il server), self.c (le sue cartelle) e
    self.pers (Persone sullo stesso file del server, che lo rilegge quando cambia)."""

    ORIGINE = {"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://mac.esempio.ts.net:10000"}
    IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15"

    def imposta(self, pw):
        r = subprocess.run([sys.executable, "-I", SERVER, "--imposta-password", "--cache", self.c["cache"]],
                           input=(pw + "\n").encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)
        return r.returncode, r.stdout.decode("utf-8", "replace")

    def da_fuori(self, metodo, percorso, corpo=None, ip="203.0.113.7", biscotto=None, extra=None):
        h = dict(FUNNEL, **{"X-Forwarded-For": ip})
        if biscotto:
            h["Cookie"] = "altro=1; am_accesso=" + biscotto
        h.update(extra or {})
        return richiesta(self.s.porta, metodo, percorso, corpo, intest=h)

    def entra(self, pw, ip):
        corpo = ("nome=Atlante+Musica&password=" + quote(pw)).encode("utf-8")
        return self.da_fuori("POST", "/accesso", corpo, ip=ip,
                             extra={"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://mac.esempio.ts.net:10000"})

    @staticmethod
    def biscotto(h):
        for v in h.get_all("Set-Cookie") or []:
            if v.startswith("am_accesso="):
                return v
        return None

    def invitato(self, nome="Anna", ip="203.0.113.60"):
        """Persona invitata che entra dal suo link: (persona, biscotto, pagina dopo «Entra»)."""
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        st, h, b = self.da_fuori("POST", "/accesso/invito/" + codice, b"", ip=ip,
                                 extra=dict(self.ORIGINE, **{"User-Agent": self.IPHONE}))
        self.assertEqual(st, 200, b[:300])
        v = (self.biscotto(h) or "").split(";")[0].split("=", 1)[-1]
        self.assertTrue(v.startswith("o."), self.biscotto(h))
        return a["id"], v, b.decode("utf-8")


class TestAccesso(AiutiAccesso, unittest.TestCase):
    """Da Internet (tailscale funnel) serve la password; dalla rete Tailscale e dal Mac no."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-accesso-")
        cls.c = prepara_cartelle(cls.base)
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        cls.file = os.path.join(cls.c["cache"], "accesso.json")
        # le persone si preparano da qui, sullo stesso file del server (che lo rilegge quando cambia)
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_accesso", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_1_senza_password_da_fuori_non_si_entra(self):
        if os.path.exists(self.file):
            with open(self.file) as f:
                self.assertNotIn("hash", json.load(f))
        st, h, b = self.da_fuori("GET", "/", extra={"Sec-Fetch-Mode": "navigate"})
        self.assertEqual((st, h["Location"]), (303, "accesso"))
        st, h, b = self.da_fuori("GET", "/accesso")
        self.assertEqual(st, 200)
        self.assertIn("non è ancora attivo", b.decode("utf-8"))
        self.assertNotIn('name="password"', b.decode("utf-8"))
        self.assertIn('name="codice"', b.decode("utf-8"))   # chi ha un invito entra anche senza password
        st, h, b = self.entra("qualsiasi-cosa", "203.0.113.1")
        self.assertEqual(st, 403)
        self.assertIsNone(self.biscotto(h))

    def test_2_dal_mac_e_da_tailscale_si_entra(self):
        for intest in ({},   # il Mac stesso (127.0.0.1, nessun proxy)
                       {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com"},
                       {"X-Forwarded-For": "100.101.1.2"},   # dispositivo della rete Tailscale senza identità
                       {"X-Forwarded-For": "fd7a:115c:a1e0::1"}):
            for p in ("/", "/api/extra/stato", "/x/prova.html"):
                st, h, b = richiesta(self.s.porta, "GET", p, intest=intest)
                self.assertEqual(st, 200, (p, intest))
            if intest:
                self.assertIn("am_accesso=", self.biscotto(h) or "", intest)
            else:   # dal Mac stesso no: un programma del Mac mandato a leggere qui (yt-dlp) non porta via un biscotto
                self.assertIsNone(self.biscotto(h))
        # i biscotti dati in rete Tailscale valgono poi anche da Internet
        v = self.biscotto(h).split(";")[0].split("=", 1)[1]
        self.assertEqual(self.da_fuori("GET", "/api/extra/stato", biscotto=v)[0], 200)

    def test_3_da_fuori_senza_biscotto(self):
        st, h, b = self.da_fuori("GET", "/", extra={"Sec-Fetch-Mode": "navigate"})
        self.assertEqual((st, h["Location"]), (303, "accesso"))
        st, h, b = self.da_fuori("GET", "/x/prova.html")
        self.assertEqual((st, h["Location"]), (303, "../accesso"))
        for metodo, p in (("GET", "/api/extra/stato"), ("GET", "/api/musica/catalogo"), ("GET", "/musica/api/extra/stato"),
                          ("POST", "/api/extra/video"), ("DELETE", "/api/extra/audiolibro/x"), ("GET", "/x/kit.css"),
                          ("GET", "/sw.js"), ("HEAD", "/api/musica/file/1")):
            st, h, b = self.da_fuori(metodo, p, {} if metodo == "POST" else None)
            self.assertEqual(st, 401, (metodo, p))
            self.assertEqual(h["X-Atlante-Accesso"], "richiesto")
            if metodo != "HEAD":
                self.assertIs(json.loads(b.decode("utf-8"))["accesso"], True)
            self.assertIsNone(self.biscotto(h))
        # l'identità di Tailscale scritta da chi arriva da Internet non vale (tailscale serve la toglie, ma comunque)
        self.assertEqual(self.da_fuori("GET", "/api/extra/stato", extra={"Tailscale-User-Login": "x@y.z"})[0], 401)
        # un proxy davanti che non è tailscaled, o un indirizzo pubblico senza funnel: niente
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/stato", intest={"X-Forwarded-For": "8.8.8.8"})[0], 401)
        # per installare l'app: manifest e icone passano (qui non ci sono: 404, non 401)
        for p in ("/manifest.webmanifest", "/apple-touch-icon.png", "/icon-192.png", "/icon-maskable-512.png"):
            self.assertNotEqual(self.da_fuori("GET", p)[0], 401, p)
        for p in ("/api/musica/file/icon-1.png", "/api/extra/video/file/apple-touch-icon.png", "/x/manifest.webmanifest"):
            self.assertEqual(self.da_fuori("GET", p)[0], 401, p)

    def ha_password(self):
        if not os.path.exists(self.file):
            return False
        with open(self.file) as f:
            return "hash" in json.load(f)

    def dal_tailscale(self, metodo, percorso, corpo=None):
        h = {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com",
             "X-Forwarded-Proto": "https", "Host": "mac.esempio.ts.net:8448"}
        if corpo is not None:
            h.update({"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://mac.esempio.ts.net:8448"})
        return richiesta(self.s.porta, metodo, percorso, corpo, intest=h)

    def test_3b_password_scelta_dalla_rete_tailscale(self):
        self.assertFalse(self.ha_password())
        # da Internet non si può scegliere
        st, h, b = self.da_fuori("POST", "/accesso", b"nuova=da+internet+123&ripeti=da+internet+123",
                                 extra={"Content-Type": "application/x-www-form-urlencoded"})
        self.assertEqual(st, 403)
        self.assertFalse(self.ha_password())
        # dalla rete Tailscale: modulo per la password nuova, senza quella di adesso
        st, h, b = self.dal_tailscale("GET", "/accesso")
        t = b.decode("utf-8")
        self.assertEqual(st, 200)
        self.assertIn('autocomplete="new-password"', t)
        self.assertNotIn('name="password"', t)
        self.assertEqual(self.dal_tailscale("POST", "/accesso", b"nuova=corta&ripeti=corta")[0], 400)
        self.assertEqual(self.dal_tailscale("POST", "/accesso", b"nuova=abcdefgh1&ripeti=abcdefgh2")[0], 400)
        st, h, b = richiesta(self.s.porta, "POST", "/accesso", b"nuova=abcdefgh1&ripeti=abcdefgh1",
                             intest={"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://altro.example"})
        self.assertEqual(st, 403)
        st, h, b = self.dal_tailscale("POST", "/accesso", b"nuova=scelta+su+iphone&ripeti=scelta+su+iphone")
        self.assertEqual(st, 200)
        self.assertIn("Password salvata", b.decode("utf-8"))
        self.assertIn("Secure", self.biscotto(h))
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        self.assertEqual(self.entra("scelta su iphone", "203.0.113.30")[0], 303)
        # con la password già scelta: la pagina rimanda all'app; per cambiarla dalla rete Tailscale quella di adesso non
        # serve (Tailscale ha già detto che è Samuele: una password dimenticata si rifà)
        self.assertEqual(self.dal_tailscale("GET", "/accesso")[0], 303)
        st, h, b = self.dal_tailscale("GET", "/accesso?cambia")
        self.assertNotIn('name="password"', b.decode("utf-8"))
        st, h, b = self.dal_tailscale("POST", "/accesso", b"nuova=un+altra+ancora&ripeti=un+altra+ancora")
        self.assertEqual(st, 200)
        self.assertEqual(self.entra("scelta su iphone", "203.0.113.31")[0], 401)
        self.assertEqual(self.entra("un altra ancora", "203.0.113.31")[0], 303)

    def test_3c_gestore_password(self):
        """Il modulo «Password»: stato, cambio (da Internet con quella di adesso, da Tailscale senza), ritorno al modulo
        con l'esito, «Esci da tutti gli altri dispositivi». Solo Samuele."""
        modulo = {"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://mac.esempio.ts.net:10000"}
        if not self.ha_password():
            self.assertEqual(self.dal_tailscale("POST", "/accesso", b"nuova=gestore+prima&ripeti=gestore+prima")[0], 200)
        self.assertEqual(self.dal_tailscale("POST", "/accesso", b"nuova=gestore+uno+1&ripeti=gestore+uno+1&torna=password")[1]["Location"],
                         "x/password.html?fatto=1")
        # stato: da Tailscale non serve quella di adesso, da Internet sì
        j = json.loads(self.dal_tailscale("GET", "/api/extra/password")[2].decode("utf-8"))
        self.assertEqual((j["impostata"], j["da_rete"], j["via"], j["utente"]), (True, True, "tailscale", "Atlante Musica"))
        self.assertAlmostEqual(j["quando"], time.time(), delta=60)
        st, h, b = self.entra("gestore uno 1", "203.0.113.40")
        self.assertEqual(st, 303)
        a = self.biscotto(h).split(";")[0].split("=", 1)[1]
        st, h, b = self.entra("gestore uno 1", "203.0.113.41")
        altro = self.biscotto(h).split(";")[0].split("=", 1)[1]
        j = json.loads(self.da_fuori("GET", "/api/extra/password", biscotto=a)[2].decode("utf-8"))
        self.assertEqual((j["da_rete"], j["via"]), (False, "internet"))
        self.assertEqual(self.da_fuori("GET", "/api/extra/password")[0], 401)
        # da Internet: senza quella di adesso, o sbagliata, si torna al modulo con l'errore
        for corpo, err in ((b"nuova=gestore+due+2&ripeti=gestore+due+2&torna=password", "errore=attuale"),
                           (b"password=no&nuova=gestore+due+2&ripeti=gestore+due+2&torna=password", "errore=attuale"),
                           (b"password=gestore+uno+1&nuova=corta&ripeti=corta&torna=password", "errore=corta"),
                           (b"password=gestore+uno+1&nuova=gestore+due+2&ripeti=altra+cosa&torna=password", "errore=diverse")):
            st, h, b = self.da_fuori("POST", "/accesso?cambia", corpo, ip="203.0.113.42", biscotto=a, extra=modulo)
            self.assertEqual((st, h["Location"]), (303, "x/password.html?" + err), corpo)
        self.assertEqual(self.entra("gestore uno 1", "203.0.113.43")[0], 303)   # non è cambiata
        st, h, b = self.da_fuori("POST", "/accesso?cambia", b"password=gestore+uno+1&nuova=gestore+due+2&ripeti=gestore+due+2&torna=password",
                                 ip="203.0.113.42", biscotto=a, extra=modulo)
        self.assertEqual((st, h["Location"]), (303, "x/password.html?fatto=1"))
        a = self.biscotto(h).split(";")[0].split("=", 1)[1]   # questo dispositivo resta dentro
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=a)[0], 200)
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=altro)[0], 401)   # gli altri rimettono la password
        self.assertEqual(self.entra("gestore uno 1", "203.0.113.44")[0], 401)
        st, h, b = self.entra("gestore due 2", "203.0.113.44")
        altro = self.biscotto(h).split(";")[0].split("=", 1)[1]
        # un invitato non vede il modulo né lo stato, e non fa uscire nessuno
        pid, o, t = self.invitato("Elsa", ip="203.0.113.45")
        self.assertEqual(self.da_fuori("GET", "/x/password.html", biscotto=o)[0], 403)
        self.assertEqual(self.da_fuori("GET", "/api/extra/password", biscotto=o)[0], 403)
        self.da_fuori("POST", "/accesso", b"esci=1&torna=password", ip="203.0.113.45", biscotto=o, extra=modulo)
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=altro)[0], 200)
        # «Esci da tutti gli altri dispositivi»: da un altro sito no; da Samuele sì, e lui resta dentro
        st, h, b = self.da_fuori("POST", "/accesso", b"esci=1&torna=password", ip="203.0.113.42", biscotto=a,
                                 extra=dict(modulo, Origin="https://altro.example"))
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=altro)[0], 200)
        st, h, b = self.da_fuori("POST", "/accesso", b"esci=1&torna=password", ip="203.0.113.42", biscotto=a, extra=modulo)
        self.assertEqual((st, h["Location"]), (303, "x/password.html?uscito=1"))
        a2 = self.biscotto(h).split(";")[0].split("=", 1)[1]
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=a2)[0], 200)
        for v in (a, altro):
            self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=v)[0], 401)
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=o)[0], 200)   # l'invitata resta
        self.assertEqual(self.entra("gestore due 2", "203.0.113.46")[0], 303)   # la password resta quella
        # la pagina della password dice come rifarla se dimenticata
        self.assertIn("Password dimenticata?", self.da_fuori("GET", "/accesso", ip="203.0.113.47")[2].decode("utf-8"))

    def test_4_password(self):
        self.assertEqual(self.imposta("corta")[0], 1)
        cod, out = self.imposta("una password di prova")
        self.assertEqual(cod, 0, out)
        self.assertNotIn("una password di prova", out)
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        st, h, b = self.da_fuori("GET", "/accesso")
        t = b.decode("utf-8")
        self.assertEqual(st, 200)
        self.assertIn('autocomplete="current-password"', t)
        self.assertIn('href="manifest.webmanifest"', t)
        self.assertEqual(h["Cache-Control"], "no-store")
        # sbagliata
        st, h, b = self.entra("sbagliata!!", "203.0.113.20")
        self.assertEqual(st, 401)
        self.assertIn("Password sbagliata", b.decode("utf-8"))
        self.assertIsNone(self.biscotto(h))
        # giusta: biscotto sicuro e ritorno all'app
        st, h, b = self.entra("una password di prova", "203.0.113.20")
        self.assertEqual((st, h["Location"]), (303, "./"))
        c = self.biscotto(h)
        for parte in ("HttpOnly", "Secure", "SameSite=Lax", "Path=/", "Max-Age=34560000"):
            self.assertIn(parte, c)
        v = c.split(";")[0].split("=", 1)[1]
        for metodo, p in (("GET", "/"), ("GET", "/api/extra/stato"), ("GET", "/x/prova.html")):
            self.assertEqual(self.da_fuori(metodo, p, biscotto=v)[0], 200, p)
        # con il biscotto la pagina della password rimanda all'app
        self.assertEqual(self.da_fuori("GET", "/accesso", biscotto=v)[0], 303)
        # da un altro sito: no
        st, h, b = self.da_fuori("POST", "/accesso", b"password=una+password+di+prova", ip="203.0.113.21",
                                 extra={"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://altro.example"})
        self.assertEqual(st, 403)
        # biscotti falsi, ritoccati o scaduti
        with open(self.file) as f:
            seg = bytes.fromhex(json.load(f)["segreto"])
        import hashlib, hmac
        def firma(scad):
            corpo = "%d.%s" % (scad, "0123456789abcdef")
            return corpo + "." + hmac.new(seg, corpo.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(self.da_fuori("GET", "/api/extra/stato", biscotto=firma(int(time.time()) + 3600))[0], 200)
        for falso in ("x", v[:-1] + ("0" if v[-1] != "0" else "1"), firma(int(time.time()) - 10),
                      firma(int(time.time()) + 900 * 86400), "1.2.3", "é.é.é"):
            self.assertEqual(self.da_fuori("GET", "/api/extra/stato", biscotto=falso)[0], 401, falso)
        # cambiando password il biscotto di prima non vale più
        self.assertEqual(self.imposta("un'altra password ancora")[0], 0)
        self.assertEqual(self.da_fuori("GET", "/api/extra/stato", biscotto=v)[0], 401)
        st, h, b = self.entra("un'altra password ancora", "203.0.113.22")
        self.assertEqual(st, 303)

    def test_5_troppi_tentativi(self):
        if self.imposta("password per i tentativi")[0]:
            self.fail("password non impostata")
        for i in range(5):
            self.assertEqual(self.entra("sbagliata %d" % i, "198.51.100.9")[0], 401)
        st, h, b = self.entra("password per i tentativi", "198.51.100.9")   # giusta, ma deve aspettare
        self.assertEqual(st, 429)
        self.assertGreater(int(h["Retry-After"]), 0)
        self.assertIsNone(self.biscotto(h))
        self.assertEqual(self.entra("password per i tentativi", "198.51.100.10")[0], 303)   # un altro indirizzo sì

    # ----- invitati: link d'invito, codice per l'app sulla Home, revoca -----

    def test_6_invito_da_fuori(self):
        a = self.pers.crea("Anna")
        codice, _ = self.pers.invito(a["id"])
        for _ in range(3):   # WhatsApp e Messaggi aprono il link per l'anteprima: non deve consumarlo
            st, h, b = self.da_fuori("GET", "/accesso/invito/" + codice, extra={"Sec-Fetch-Mode": "navigate"})
            self.assertEqual(st, 200)
            self.assertIn("Ciao Anna", b.decode("utf-8"))
            self.assertIn('<form method="post"', b.decode("utf-8"))
            self.assertIsNone(self.biscotto(h))
        # Samuele che apre il link per provarlo non diventa Anna e non lo consuma
        st, h, b = self.dal_tailscale("GET", "/accesso/invito/" + codice)
        self.assertIn("già dentro", b.decode("utf-8"))
        self.assertEqual(self.dal_tailscale("POST", "/accesso/invito/" + codice, b"")[0], 409)
        self.assertEqual(self.da_fuori("POST", "/accesso/invito/" + codice, b"",
                                       extra={"Origin": "https://altro.example"})[0], 403)
        st, h, b = self.da_fuori("POST", "/accesso/invito/" + codice, b"", ip="203.0.113.61",
                                 extra=dict(self.ORIGINE, **{"User-Agent": self.IPHONE}))
        t = b.decode("utf-8")
        self.assertEqual(st, 200)
        self.assertIn("Sei dentro", t)
        self.assertRegex(t, r'<b class="codice">[ACDEFGHJKMNPQRTUVWXY3479]{6}</b>')
        v = self.biscotto(h).split(";")[0].split("=", 1)[1]
        self.assertTrue(v.startswith("o."))
        self.assertIn("HttpOnly", self.biscotto(h))
        # usato: da un altro telefono non vale più (dallo stesso, subito dopo, sì: vedi test_9g)
        st, h, b = self.da_fuori("POST", "/accesso/invito/" + codice, b"", ip="203.0.113.62", extra=self.ORIGINE)
        self.assertEqual(st, 410)
        self.assertIn("non vale più", b.decode("utf-8"))
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=v)[0], 200)
        self.assertEqual(self.da_fuori("GET", "/accesso/invito/nonesiste12345678")[0], 410)
        self.assertEqual([y["tipo"] for x in self.pers.elenco()["persone"] if x["id"] == a["id"] for y in x["dispositivi"]],
                         ["iphone"])

    def test_7_collegamento_app_home(self):
        pid, v, t = self.invitato("Bruno", ip="203.0.113.70")
        codice = re.search(r'<b class="codice">(\w{6})</b>', t).group(1)
        corpo = ("codice=" + codice[:3].lower() + "-" + codice[3:]).encode("utf-8")
        st, h, b = self.da_fuori("POST", "/accesso", corpo, ip="203.0.113.71", extra=self.ORIGINE)
        self.assertEqual((st, h["Location"]), (303, "./"))
        v2 = self.biscotto(h).split(";")[0].split("=", 1)[1]
        self.assertTrue(v2.startswith("o.") and v2 != v)
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=v2)[0], 200)
        st, h, b = self.da_fuori("POST", "/accesso", corpo, ip="203.0.113.72", extra=self.ORIGINE)
        self.assertEqual(st, 401)
        self.assertIn("Codice sbagliato o scaduto", b.decode("utf-8"))
        for i in range(5):
            self.assertEqual(self.da_fuori("POST", "/accesso", b"codice=ZZZZZ%d" % i, ip="198.51.100.77",
                                           extra=self.ORIGINE)[0], 401)
        st, h, b = self.da_fuori("POST", "/accesso", b"codice=" + self.pers.collegamento(pid)[0].encode(),
                                 ip="198.51.100.77", extra=self.ORIGINE)
        self.assertEqual(st, 429)
        self.assertGreater(int(h["Retry-After"]), 0)

    def test_8_password_cambiata_invitati_restano(self):
        self.assertEqual(self.imposta("password dell'ottava prova")[0], 0)
        st, h, b = self.entra("password dell'ottava prova", "203.0.113.80")
        p = self.biscotto(h).split(";")[0].split("=", 1)[1]
        pid, o, t = self.invitato("Carla", ip="203.0.113.81")
        self.assertEqual(self.imposta("password dell'ottava prova, nuova")[0], 0)
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=p)[0], 401)
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=o)[0], 200)

    def test_9_revoca_immediata(self):
        pid, v, t = self.invitato("Dario", ip="203.0.113.90")
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=v)[0], 200)
        did = v.split(".")[2]
        self.assertTrue(self.pers.revoca_dispositivo(did))
        st, h, b = self.da_fuori("GET", "/api/musica/catalogo", biscotto=v)
        self.assertEqual((st, h["X-Atlante-Accesso"]), (401, "richiesto"))

    def test_9b_nome_nella_pagina(self):
        a = self.pers.crea("<script>x</script>")
        st, h, b = self.da_fuori("GET", "/accesso/invito/" + self.pers.invito(a["id"])[0])
        self.assertIn("&lt;script&gt;x&lt;/script&gt;", b.decode("utf-8"))
        self.assertNotIn("<script>x", b.decode("utf-8"))

    def test_9d_permessi_invitato(self):
        pid, v, t = self.invitato("Elena", ip="203.0.113.100")
        for f in ("index.html", "sw.js", "x/kit.js", "x/kit.css", "x/inviti.html", "x/benessere.html", "x/cerca.html",
                  "x/carica.html", "x/controllo.html", "x/contenuti.html"):
            with open(os.path.join(self.c["app"], f), "w", encoding="utf-8") as fh:
                fh.write("ciao")
        permesse = [("GET", "/"), ("GET", "/index.html"), ("GET", "/sw.js"), ("GET", "/x/kit.js"), ("GET", "/x/kit.css"),
                    ("GET", "/x/inviti.html"), ("GET", "/api/musica/catalogo"), ("HEAD", "/api/musica/file/1"),
                    ("GET", "/api/musica/copertina/x.jpg"), ("GET", "/api/musica/pezzo/1?da=0&durata=30"),
                    ("GET", "/api/extra/clip"), ("GET", "/api/extra/clip/file/abc.mp4"), ("GET", "/api/extra/clip/abc"),
                    ("GET", "/api/extra/dispositivi"), ("GET", "/api/extra/io"), ("GET", "/api/extra/inviti"),
                    ("POST", "/api/extra/inviti"), ("GET", "/musica/api/musica/catalogo"),
                    # Cerca e scarica (i brani vanno in «Da controllare») e Carica nella libreria
                    ("GET", "/x/cerca.html"), ("GET", "/x/carica.html"), ("GET", "/api/extra/musica/cerca?q=x"),
                    ("POST", "/api/extra/musica"), ("GET", "/api/extra/musica"), ("POST", "/api/extra/musica/x/annulla"),
                    ("GET", "/api/extra/caricamenti"), ("POST", "/api/extra/caricamenti"),
                    ("GET", "/api/extra/caricamenti/0123456789abcdef"), ("PUT", "/api/extra/caricamenti/0123456789abcdef"),
                    ("DELETE", "/api/extra/caricamenti/0123456789abcdef"),
                    ("GET", "/api/extra/caricamenti/0123456789abcdef/file")]
        for metodo, p in permesse:
            st, h, b = self.da_fuori(metodo, p, {} if metodo == "POST" else None, biscotto=v, extra=self.ORIGINE)
            self.assertNotEqual(st, 403, (metodo, p, b[:200]))
            self.assertNotEqual(st, 401, (metodo, p))
        vietate = [("GET", "/api/musica/aggiorna"), ("GET", "/api/extra/proxy?url=https://example.com/"),
                   ("GET", "/api/extra/video"), ("POST", "/api/extra/video"), ("GET", "/api/extra/film"),
                   ("GET", "/api/extra/film/file/x.mp4"), ("GET", "/api/extra/gestione/controllo"),
                   ("GET", "/api/extra/gestione/contenuti?q=x"), ("GET", "/x/controllo.html"), ("GET", "/x/contenuti.html"),
                   ("PUT", "/api/extra/gestione/contenuti/x/copertina"),
                   ("GET", "/api/extra/voci"), ("POST", "/api/extra/audiolibro"),
                   ("DELETE", "/api/extra/audiolibro/x"), ("POST", "/api/extra/ia"), ("GET", "/api/extra/dispositivo"),
                   ("GET", "/api/extra/stato"), ("GET", "/api/extra/gestione/persone"), ("GET", "/x/benessere.html"),
                   ("GET", "/x/"), ("GET", "/x/studio.html"), ("GET", "/musica/api/extra/stato")]
        for metodo, p in vietate:
            st, h, b = self.da_fuori(metodo, p, {} if metodo == "POST" else None, biscotto=v, extra=self.ORIGINE)
            self.assertEqual(st, 403, (metodo, p))
            self.assertEqual(json.loads(b.decode("utf-8"))["errore"], "Non disponibile per gli invitati", p)
        st, h, b = self.da_fuori("GET", "/api/extra/io", biscotto=v)
        self.assertEqual(json.loads(b.decode("utf-8")), {"ruolo": "invitato", "persona": {"id": pid, "nome": "Elena"},
                                                         "via": "internet"})
        st, h, b = richiesta(self.s.porta, "GET", "/api/extra/io")
        io = json.loads(b.decode("utf-8"))
        self.assertEqual((io["ruolo"], io["persona"], sorted(io["nuove"])),
                         ("proprietario", None, ["da_controllare", "film", "idee", "richieste"]))

    def test_9d_app_nuova_invitato(self):
        """La nuova app (musica/PROGETTO.md) è fatta di script in app/: un invitato li deve avere tutti (se no l'app non
        parte), con il numero di versione nell'indirizzo; nient'altro in quella cartella."""
        pid, v, t = self.invitato("Bruna", ip="203.0.113.105")
        os.makedirs(os.path.join(self.c["app"], "app", "sotto"), exist_ok=True)
        for f in ("app/motore.js", "app/avvio.js", "app/dati.json", "app/sotto/x.js"):
            with open(os.path.join(self.c["app"], f), "w", encoding="utf-8") as fh:
                fh.write("ciao")
        for p in ("/app/motore.js", "/app/avvio.js?v=0123456789"):
            st, h, b = self.da_fuori("GET", p, biscotto=v, extra=self.ORIGINE)
            self.assertEqual((st, b), (200, b"ciao"), p)
        for p in ("/app/dati.json", "/app/sotto/x.js", "/app/", "/app/Motore.js", "/musica/app/motore.js"):
            st, h, b = self.da_fuori("GET", p, biscotto=v, extra=self.ORIGINE)
            self.assertEqual(st, 403, p)

    def test_9e_dispositivi_per_persona(self):
        pid, v, t = self.invitato("Franca", ip="203.0.113.110")

        def anna(metodo, p, corpo=None):
            st, h, b = self.da_fuori(metodo, p, corpo, biscotto=v, extra=self.ORIGINE)
            return st, (json.loads(b.decode("utf-8")) if b else None)

        def samuele(metodo, p, corpo=None):
            st, h, b = richiesta(self.s.porta, metodo, p, corpo)
            return st, (json.loads(b.decode("utf-8")) if b else None)

        self.assertEqual(samuele("POST", "/api/extra/dispositivi/samuele-iphone-1/stato", {"nome": "iPhone", "stato": {}})[0], 200)
        self.assertEqual(anna("POST", "/api/extra/dispositivi/franca-telefono-1/stato", {"nome": "Telefono", "stato": {}})[0], 200)
        self.assertEqual([x["id"] for x in anna("GET", "/api/extra/dispositivi")[1]["dispositivi"]], ["franca-telefono-1"])
        self.assertEqual([x["id"] for x in samuele("GET", "/api/extra/dispositivi")[1]["dispositivi"]], ["samuele-iphone-1"])
        # l'id di un dispositivo di Samuele non serve a niente a un'altra persona
        self.assertEqual(anna("POST", "/api/extra/dispositivi/samuele-iphone-1/comando", {"azione": "pause"})[0], 404)
        self.assertEqual(anna("POST", "/api/extra/dispositivi/samuele-iphone-1/stato", {"nome": "x", "stato": {}})[0], 404)
        self.assertEqual(anna("GET", "/api/extra/dispositivi/samuele-iphone-1/comandi?attesa=0")[0], 404)
        self.assertEqual(samuele("GET", "/api/extra/dispositivi/samuele-iphone-1/comandi?attesa=0")[1], {"comandi": []})
        # e tanti dispositivi finti di un'altra persona non fanno uscire quelli di Samuele
        for i in range(40):
            anna("POST", "/api/extra/dispositivi/franca-finto-%04d/stato" % i, {"nome": "F", "stato": {}})
        self.assertEqual([x["id"] for x in samuele("GET", "/api/extra/dispositivi")[1]["dispositivi"]], ["samuele-iphone-1"])
        anna("POST", "/api/extra/dispositivi/franca-telefono-1/stato", {"nome": "Telefono", "stato": {}})
        self.assertEqual(anna("POST", "/api/extra/dispositivi/franca-telefono-1/comando", {"azione": "pause"})[0], 200)
        self.assertEqual(anna("GET", "/api/extra/dispositivi/franca-telefono-1/comandi?attesa=0")[1],
                         {"comandi": [{"azione": "pause"}]})

    def test_9f_gestione_persone(self):
        def samuele(metodo, p, corpo=None, codice=200):
            return self.s.json(metodo, p, corpo, codice)

        def biscotto_da(link, ip):
            st, h, b = self.da_fuori("POST", urlsplit(link).path, b"", ip=ip, extra=dict(self.ORIGINE, **{"User-Agent": self.IPHONE}))
            self.assertEqual(st, 200, b[:200])
            return self.biscotto(h).split(";")[0].split("=", 1)[1]

        r = samuele("POST", "/api/extra/gestione/persone", {"nome": "Gina"})
        gina, link = r["persona"]["id"], r["invito"]["link"]
        self.assertTrue(link.startswith("https://mac.esempio.ts.net:10000/accesso/invito/"), link)
        v = biscotto_da(link, "203.0.113.120")
        el = {x["id"]: x for x in samuele("GET", "/api/extra/gestione/persone")["persone"]}
        self.assertEqual([d["tipo"] for d in el[gina]["dispositivi"]], ["iphone"])
        nuovo = samuele("POST", "/api/extra/gestione/persone/%s/invito" % gina)["invito"]["link"]
        self.assertNotEqual(nuovo, link)
        # le rotte della Gestione: solo Samuele, e solo dalla sua app
        for metodo, rotta in (("GET", "persone"), ("GET", "richieste"), ("POST", "persone"), ("DELETE", "persone/" + gina)):
            st, h, b = self.da_fuori(metodo, "/api/extra/gestione/" + rotta, {} if metodo == "POST" else None, biscotto=v,
                                     extra=self.ORIGINE)
            self.assertEqual(st, 403, rotta)
        st, h, b = richiesta(self.s.porta, "POST", "/api/extra/gestione/persone", {"nome": "X"},
                             intest={"Origin": "https://altro.example"})
        self.assertEqual(st, 403)
        # Gina chiede un invito per Marco; Samuele lo consente; Gina rivede il link da mandare
        st, h, b = self.da_fuori("POST", "/api/extra/inviti", {"nome": "Marco"}, biscotto=v, extra={"Origin": self.ORIGINE["Origin"]})
        self.assertEqual(st, 200, b[:200])
        rid = json.loads(b.decode("utf-8"))["richiesta"]["id"]
        rq = [x for x in samuele("GET", "/api/extra/gestione/richieste")["richieste"] if x["id"] == rid][0]
        self.assertEqual((rq["nome"], rq["da"], rq["da_nome"], rq["stato"]), ("Marco", gina, "Gina", "attesa"))
        marco = samuele("POST", "/api/extra/gestione/richieste/%s/consenti" % rid)
        st, h, b = self.da_fuori("GET", "/api/extra/inviti", biscotto=v)
        suoi = json.loads(b.decode("utf-8"))["inviti"]
        self.assertEqual(suoi[0]["link"], marco["invito"]["link"])
        self.assertNotIn("codice", suoi[0])
        el = {x["id"]: x for x in samuele("GET", "/api/extra/gestione/persone")["persone"]}
        self.assertEqual((el[marco["persona"]["id"]]["da"], el[marco["persona"]["id"]]["da_nome"]), (gina, "Gina"))
        rid2 = json.loads(self.da_fuori("POST", "/api/extra/inviti", {"nome": "Nora"}, biscotto=v,
                                        extra={"Origin": self.ORIGINE["Origin"]})[2].decode("utf-8"))["richiesta"]["id"]
        self.assertEqual(samuele("POST", "/api/extra/gestione/richieste/%s/rifiuta" % rid2), {"ok": True})
        samuele("POST", "/api/extra/gestione/richieste/%s/rifiuta" % rid2, codice=404)
        # revoche: un dispositivo, poi la persona
        did = v.split(".")[2]
        self.assertEqual(samuele("DELETE", "/api/extra/gestione/dispositivi/" + did), {"ok": True})
        self.assertEqual(self.da_fuori("GET", "/api/musica/catalogo", biscotto=v)[0], 401)
        self.assertEqual(samuele("DELETE", "/api/extra/gestione/persone/" + gina), {"ok": True})
        self.assertNotIn(gina, [x["id"] for x in samuele("GET", "/api/extra/gestione/persone")["persone"]])
        samuele("DELETE", "/api/extra/gestione/persone/" + gina, codice=404)
        # Samuele entrato con la password: i suoi dispositivi si vedono, ma non revoca quello che sta usando
        self.assertEqual(self.imposta("password della prova gestione")[0], 0)
        p = self.biscotto(self.entra("password della prova gestione", "203.0.113.121")[1]).split(";")[0].split("=", 1)[1]
        chiave = "p:" + p.split(".")[1]
        self.assertEqual(self.da_fuori("GET", "/api/extra/io", biscotto=p)[0], 200)
        self.assertIn(chiave, [x["id"] for x in samuele("GET", "/api/extra/gestione/persone")["tuoi"]])
        st, h, b = self.da_fuori("DELETE", "/api/extra/gestione/dispositivi/" + chiave, biscotto=p, extra={"Origin": self.ORIGINE["Origin"]})
        self.assertEqual(st, 409)
        self.assertIn("stai usando", json.loads(b.decode("utf-8"))["errore"])
        self.assertEqual(samuele("DELETE", "/api/extra/gestione/dispositivi/" + chiave), {"ok": True})
        self.assertEqual(self.da_fuori("GET", "/api/extra/io", biscotto=p)[0], 401)

    def test_9g_doppio_tocco_su_entra(self):
        a = self.pers.crea("Ivo")
        codice, _ = self.pers.invito(a["id"])
        intest = dict(self.ORIGINE, **{"User-Agent": self.IPHONE})
        v = []
        for _ in range(2):   # due tocchi su «Entra» dallo stesso telefono: dentro tutte e due le volte, stesso dispositivo
            st, h, b = self.da_fuori("POST", "/accesso/invito/" + codice, b"", ip="203.0.113.130", extra=intest)
            self.assertEqual(st, 200, b[:200])
            v.append(self.biscotto(h).split(";")[0].split("=", 1)[1])
        self.assertEqual(v[0].split(".")[2], v[1].split(".")[2])
        self.assertIn('onsubmit=', self.da_fuori("GET", "/accesso/invito/" + self.pers.invito(a["id"])[0])[2].decode("utf-8"))
        # più tardi, con la pagina rimandata (indietro e di nuovo «Entra»): chi è già dentro lo vede, e non conta come errore
        for _ in range(6):
            st, h, b = self.da_fuori("POST", "/accesso/invito/" + codice, b"", ip="203.0.113.131", biscotto=v[1], extra=intest)
            self.assertEqual(st, 200)
            self.assertIn("già dentro", b.decode("utf-8"))
        st, h, b = self.da_fuori("GET", "/accesso/invito/" + codice, biscotto=v[1])
        self.assertIn("già dentro", b.decode("utf-8"))
        nuovo = self.pers.invito(a["id"])[0]
        self.assertEqual(self.da_fuori("POST", "/accesso/invito/" + nuovo, b"", ip="203.0.113.131", extra=intest)[0], 200)

    def test_9h_gestione_riconosce_i_dispositivi(self):
        self.assertEqual(self.imposta("password della prova dispositivi")[0], 0)
        st, h, b = self.da_fuori("POST", "/accesso", b"nome=Atlante+Musica&password=password+della+prova+dispositivi",
                                 ip="203.0.113.140", extra=dict(self.ORIGINE, **{"User-Agent": self.IPHONE + " Version/18.0 Mobile/15E148 Safari/604.1"}))
        self.assertEqual(st, 303)
        p = self.biscotto(h).split(";")[0].split("=", 1)[1]
        chiave = "p:" + p.split(".")[1]
        st, h, b = self.da_fuori("GET", "/api/extra/gestione/persone", biscotto=p,
                                 extra={"User-Agent": self.IPHONE + " Version/18.0 Mobile/15E148 Safari/604.1"})
        tuoi = {x["id"]: x for x in json.loads(b.decode("utf-8"))["tuoi"]}
        self.assertEqual((tuoi[chiave]["via"], tuoi[chiave]["browser"], tuoi[chiave]["tipo"], tuoi[chiave].get("attuale")),
                         ("internet", "Safari", "iphone", True))
        self.assertTrue(all(not x.get("attuale") for k, x in tuoi.items() if k != chiave))

    def test_9i_numeri_nuovi_nella_gestione(self):
        pid, v, t = self.invitato("Lia", ip="203.0.113.150")
        st, h, b = self.da_fuori("POST", "/api/extra/inviti", {"nome": "Amico di Lia"}, biscotto=v, extra={"Origin": self.ORIGINE["Origin"]})
        self.assertEqual(st, 200)
        io = json.loads(richiesta(self.s.porta, "GET", "/api/extra/io")[2].decode("utf-8"))
        self.assertGreaterEqual(io["nuove"]["richieste"], 1)
        self.assertNotIn("nuove", json.loads(self.da_fuori("GET", "/api/extra/io", biscotto=v)[2].decode("utf-8")))

    def test_9j_pagine_non_incorniciabili(self):
        for p in ("/", "/index.html", "/x/inviti.html", "/accesso"):
            st, h, b = self.da_fuori("GET", p)
            self.assertEqual(h["X-Frame-Options"], "SAMEORIGIN", p)
            self.assertIn("frame-ancestors 'self'", h["Content-Security-Policy"], p)

    def test_9l_playlist_dell_account(self):
        """Le playlist di ogni account sul Mac: uguali su tutti i suoi dispositivi, senza doppioni; ognuno le sue."""
        ts = {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com", "X-Forwarded-Proto": "https",
              "Host": "mac.esempio.ts.net:8448", "Origin": "https://mac.esempio.ts.net:8448"}
        def manda(liste, intest=ts, dopo=0):
            st, h, b = richiesta(self.s.porta, "POST", "/api/extra/liste", {"playlist": liste, "dopo": dopo}, intest=intest)
            self.assertEqual(st, 200, b[:300])
            j = json.loads(b.decode("utf-8"))
            self.seq = j["seq"]
            return {l["id"]: l for l in j["playlist"]}, j["alias"]
        t = int(time.time() * 1000)
        d, al = manda([{"id": "iphone1", "name": "Viaggio", "ids": ["r1", "r2"], "created": t, "updated": t},
                       {"id": "_preferiti", "ids": ["r9"], "updated": t}])
        self.assertEqual((d["iphone1"]["ids"], d["_preferiti"]["ids"], al), (["r1", "r2"], ["r9"], {}))
        # dal Mac (un altro dispositivo di Samuele) la stessa playlist con un altro id: una sola, con i brani di entrambe
        d, al = manda([{"id": "mac1", "name": " viaggio ", "ids": ["r2", "r3"], "updated": t + 5}], intest={})
        self.assertEqual(al, {"mac1": "iphone1"})
        self.assertNotIn("mac1", d)
        self.assertEqual(d["iphone1"]["ids"], ["r1", "r2", "r3"])
        # vince la modifica più recente; una vecchia non torna indietro
        d, al = manda([{"id": "iphone1", "name": "Viaggio", "ids": ["r1"], "updated": t + 1}], dopo=self.seq)
        self.assertEqual(d["iphone1"]["ids"], ["r1", "r2", "r3"])   # anche se non è cambiata: l'app riceve quella buona
        d, al = manda([{"id": "iphone1", "name": "Viaggio estate", "ids": ["r3", "r1"], "updated": t + 10}])
        self.assertEqual((d["iphone1"]["name"], d["iphone1"]["ids"]), ("Viaggio estate", ["r3", "r1"]))
        # un orologio avanti di un anno non vince per sempre
        d, al = manda([{"id": "iphone1", "name": "Viaggio", "ids": ["r1"], "updated": t + 365 * 86400000}])
        self.assertLessEqual(d["iphone1"]["updated"], int(time.time() * 1000))
        time.sleep(0.01)
        # cancellata: resta come «cancellata», così gli altri dispositivi la tolgono e non la rifanno
        d, al = manda([{"id": "iphone1", "deleted": True, "updated": int(time.time() * 1000) + 1000}])
        self.assertIs(d["iphone1"]["deleted"], True)
        d, al = manda([{"id": "iphone1", "name": "Viaggio", "ids": ["r1"], "updated": t + 5}])   # più vecchia della cancellazione
        self.assertIs(d["iphone1"].get("deleted"), True)
        # solo quelle cambiate dopo l'ultima vista; niente di nuovo, niente da ricevere
        n = self.seq
        d, al = manda([], dopo=n)
        self.assertEqual(d, {})
        d, al = manda([{"id": "nuova2", "name": "Corsa", "ids": ["r7"], "updated": int(time.time() * 1000)}], dopo=n)
        self.assertEqual(set(d), {"nuova2"})
        st, h, b = richiesta(self.s.porta, "GET", "/api/extra/liste?dopo=%d" % n, intest=ts)
        self.assertEqual({l["id"] for l in json.loads(b.decode("utf-8"))["playlist"]}, {"nuova2"})
        # i Preferiti di un dispositivo nuovo si aggiungono a quelli dell'account
        d, al = manda([{"id": "_preferiti", "ids": ["r8", "r9"], "updated": 1, "unisci": True}], intest={})
        self.assertEqual(d["_preferiti"]["ids"], ["r9", "r8"])
        # quelle rovinate si saltano; senza elenco è un errore
        d, al = manda([{"id": "../x", "name": "a", "ids": [], "updated": t}, {"id": "ok2", "name": "", "ids": [], "updated": t},
                       {"id": "ok3", "name": "b", "ids": ["r1", 5], "updated": t}, {"id": "ok4", "name": "c", "ids": [], "updated": "x"}])
        self.assertFalse({"../x", "ok2", "ok3", "ok4"} & set(d))
        self.assertEqual(richiesta(self.s.porta, "POST", "/api/extra/liste", {"x": 1}, intest=ts)[0], 400)
        self.assertEqual(richiesta(self.s.porta, "POST", "/api/extra/liste", {"playlist": []},
                                   intest=dict(ts, Origin="https://altro.example"))[0], 403)
        # da Internet senza accesso no; un'invitata ha le sue, separate da quelle di Samuele
        self.assertEqual(self.da_fuori("GET", "/api/extra/liste")[0], 401)
        pid, o, _ = self.invitato("Franca", ip="203.0.113.70")
        fuori = dict(FUNNEL, **{"X-Forwarded-For": "203.0.113.70", "Cookie": "am_accesso=" + o, "Origin": "https://mac.esempio.ts.net:10000"})
        st, h, b = richiesta(self.s.porta, "GET", "/api/extra/liste", intest=fuori)
        self.assertEqual((st, json.loads(b.decode("utf-8"))["playlist"]), (200, []))
        d, al = manda([{"id": "suo1", "name": "Viaggio", "ids": ["r5"], "updated": t}], intest=fuori)
        self.assertEqual((set(d), al), ({"suo1"}, {}))
        st, h, b = richiesta(self.s.porta, "GET", "/api/extra/liste", intest=ts)
        self.assertNotIn("suo1", {l["id"] for l in json.loads(b.decode("utf-8"))["playlist"]})

    def test_9m_canta_anche_per_gli_invitati(self):
        """«Canta» (x/canta.js) e Whisper nell'app (x/trascrivi.js): anche gli invitati li caricano; il resto di x/ no."""
        pid, o, _ = self.invitato("Gino", ip="203.0.113.71")
        for p in ("/x/canta.js", "/x/trascrivi.js"):
            self.assertNotEqual(self.da_fuori("GET", p, ip="203.0.113.71", biscotto=o)[0], 403, p)
        self.assertEqual(self.da_fuori("GET", "/x/cantax.js", ip="203.0.113.71", biscotto=o)[0], 403)
        self.assertEqual(self.da_fuori("GET", "/x/canta.js")[0], 401)   # da Internet senza accesso: no

    def test_9k_classifiche_anche_per_gli_invitati(self):
        pid, v, t = self.invitato("Olga", ip="203.0.113.160")
        st, h, b = self.da_fuori("GET", "/api/extra/classifiche", biscotto=v)
        self.assertEqual((st, json.loads(b.decode("utf-8"))), (200, {"classifiche": []}))   # qui le classifiche sono spente
        self.assertEqual(self.da_fuori("GET", "/api/extra/gestione/classifiche", biscotto=v)[0], 403)


class FintaRichiesta:
    """Quanto basta di BaseHTTPRequestHandler per controlla_accesso (indirizzi che dal Mac non si possono fingere)."""

    def __init__(self, ip, intest=None, percorso="/"):
        self.client_address, self.headers, self.path, self.command = (ip, 50000), dict(intest or {}), percorso, "GET"
        self.connection = None


class TestRuoli(unittest.TestCase):
    """Chi è una richiesta: Samuele (Mac, Tailscale, password), casa (rete di casa) o invitato."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_ruoli", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.base = tempfile.mkdtemp(prefix="atlante-ruoli-")
        cls.m.ACC = cls.m.Accesso(os.path.join(cls.base, "accesso.json"))
        cls.m.PERS = cls.m.Persone(os.path.join(cls.base, "persone.json"))

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.base, ignore_errors=True)

    def ruolo(self, ip, intest=None):
        h = FintaRichiesta(ip, intest)
        self.assertFalse(self.m.controlla_accesso(h))
        return h._chi["ruolo"], h._biscotto

    def test_casa_senza_biscotto(self):
        ruolo, biscotto = self.ruolo("192.168.1.20")
        self.assertEqual(ruolo, "casa")
        self.assertIsNone(biscotto)   # dalla rete di casa si ascolta, ma senza diventare Samuele

    def test_tailscale_vince_sul_biscotto_invitato(self):
        a = self.m.PERS.crea("Ospite")
        did = self.m.PERS.usa_invito(self.m.PERS.invito(a["id"])[0], "iphone")
        intest = {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com",
                  "Cookie": "am_accesso=" + self.m.PERS.biscotto(did)}
        ruolo, biscotto = self.ruolo("127.0.0.1", intest)
        self.assertEqual(ruolo, "proprietario")
        self.assertFalse(biscotto.split("=", 1)[1].startswith("o."))   # il telefono torna di Samuele

    def test_mac_e_tailscale(self):
        # il Mac stesso è Samuele solo con il suo nome, e non riceve un biscotto (non gli serve: è sempre Samuele)
        for host in ("127.0.0.1:8790", "localhost", "[::1]:8790"):
            self.assertEqual(self.ruolo("127.0.0.1", {"Host": host}), ("proprietario", None), host)
        for intest in ({}, {"Host": "mac.esempio.ts.net"}, {"Host": "evil.example"}):   # un altro nome: la rete di casa
            self.assertEqual(self.ruolo("127.0.0.1", intest), ("casa", None), intest)
        ts = {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com"}
        self.assertEqual(self.ruolo("127.0.0.1", ts)[0], "proprietario")
        self.assertIsNotNone(self.ruolo("127.0.0.1", ts)[1])
        with unittest.mock.patch.object(self.m, "PROPRIETARI", {"samuele@example.com"}):
            self.assertEqual(self.ruolo("127.0.0.1", ts)[0], "proprietario")
            altro = dict(ts, **{"Tailscale-User-Login": "anna@example.com"})
            self.assertEqual(self.ruolo("127.0.0.1", altro), ("casa", None))


class TestPersone(unittest.TestCase):
    """Archivio delle persone invitate: inviti usabili una volta, codici per l'app sulla Home, revoche, richieste."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_persone", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-persone-")
        self.file = os.path.join(self.base, "cache", "persone.json")
        self.p = self.m.Persone(self.file)

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def piu_tardi(self, secondi):
        """time.time spostato in avanti (il modulo usa lo stesso time di queste prove)."""
        return unittest.mock.patch.object(self.m.time, "time", return_value=time.time() + secondi)

    def entrata(self, nome="Anna"):
        a = self.p.crea(nome)
        codice, _ = self.p.invito(a["id"])
        return a["id"], self.p.usa_invito(codice, "iphone")

    def test_invito_una_volta(self):
        a = self.p.crea("Anna")
        codice, scade = self.p.invito(a["id"])
        self.assertAlmostEqual(scade, time.time() + 7 * 86400, delta=5)
        atteso = {"persona": a["id"], "nome": "Anna"}
        self.assertEqual(self.p.leggi_invito(codice), atteso)   # un'anteprima del link non lo consuma
        self.assertEqual(self.p.leggi_invito(codice), atteso)
        did = self.p.usa_invito(codice, "iphone")
        self.assertRegex(did, r"^[0-9a-f]{16}$")
        self.assertIsNone(self.p.usa_invito(codice, "iphone"))
        self.assertIsNone(self.p.leggi_invito(codice))
        self.assertEqual(self.p.chi(self.p.biscotto(did))[0:2], (a["id"], did))
        with open(self.file, encoding="utf-8") as f:
            self.assertNotIn(codice, f.read())   # del codice resta solo l'impronta

    def test_invito_scaduto(self):
        a = self.p.crea("Anna")
        codice, _ = self.p.invito(a["id"])
        with self.piu_tardi(7 * 86400 + 1):
            self.assertIsNone(self.p.leggi_invito(codice))
            self.assertIsNone(self.p.usa_invito(codice, "iphone"))
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.p.invito("nessuno")
        self.assertEqual(e.exception.codice, 404)

    def test_collegamento(self):
        pid, did = self.entrata()
        codice, scade = self.p.collegamento(pid)
        self.assertEqual(len(codice), 6)
        self.assertTrue(set(codice) <= set("ACDEFGHJKMNPQRTUVWXY3479"), codice)
        self.assertAlmostEqual(scade, time.time() + 15 * 60, delta=5)
        d2 = self.p.usa_collegamento(codice.lower()[:3] + "-" + codice.lower()[3:], "iphone")
        self.assertIsNotNone(d2)
        self.assertNotEqual(d2, did)
        self.assertEqual(self.p.chi(self.p.biscotto(d2))[0], pid)
        self.assertIsNone(self.p.usa_collegamento(codice, "iphone"))   # una volta sola
        codice, _ = self.p.collegamento(pid)
        with self.piu_tardi(15 * 60 + 1):
            self.assertIsNone(self.p.usa_collegamento(codice, "iphone"))

    def test_revoca(self):
        pid, d1 = self.entrata()
        d2 = self.p.usa_collegamento(self.p.collegamento(pid)[0], "mac")
        b1, b2 = self.p.biscotto(d1), self.p.biscotto(d2)
        self.assertTrue(self.p.revoca_dispositivo(d1))
        self.assertIsNone(self.p.chi(b1))
        self.assertEqual(self.p.chi(b2)[0:2], (pid, d2))
        falso = b2[:-1] + ("0" if b2[-1] != "0" else "1")
        self.assertIsNone(self.p.chi(falso))
        self.assertTrue(self.p.revoca_persona(pid))
        self.assertIsNone(self.p.chi(b2))
        self.assertIsNone(self.p.chi("o.1.2.3"))
        # i dispositivi di Samuele (biscotto della password): si vedono e si revocano con la loro chiave «p:…»
        self.p.visto("p:00112233aabbccdd", "mac")
        self.assertEqual([x["id"] for x in self.p.elenco()["tuoi"]], ["p:00112233aabbccdd"])
        self.assertFalse(self.p.revocato("p:00112233aabbccdd"))
        self.assertTrue(self.p.revoca_dispositivo("p:00112233aabbccdd"))
        self.assertTrue(self.p.revocato("p:00112233aabbccdd"))
        self.assertEqual(self.p.elenco()["tuoi"], [])

    def test_file_e_limiti(self):
        pid, did = self.entrata("  <b>Anna</b>  " * 10)
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        nome = self.m.Persone(self.file).nome(pid)   # un altro processo legge le stesse persone
        self.assertTrue(nome.startswith("<b>Anna</b> <b>Anna</b>"), nome)
        self.assertLessEqual(len(nome), 40)
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.p.crea("   ")
        self.assertEqual(e.exception.codice, 400)
        # al più 10 dispositivi per persona: l'undicesimo fa uscire quello visto meno di recente
        biscotti = [self.p.biscotto(did)]
        for i in range(10):
            with self.piu_tardi(i + 1):
                biscotti.append(self.p.biscotto(self.p.usa_collegamento(self.p.collegamento(pid)[0], "iphone")))
        self.assertIsNone(self.p.chi(biscotti[0]))
        self.assertTrue(all(self.p.chi(b) for b in biscotti[1:]))
        for i in range(199):
            self.p.crea("Persona %d" % i)
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.p.crea("Una di troppo")
        self.assertEqual(e.exception.codice, 409)

    def test_richieste(self):
        anna, _ = self.entrata()
        r = self.p.richiedi(anna, "Marco")
        self.assertEqual((r["nome"], r["da"], r["stato"]), ("Marco", anna, "attesa"))
        self.assertNotIn("codice", self.p.richieste_di(anna)[0])
        self.assertEqual([x["id"] for x in self.p.richieste()], [r["id"]])
        marco, codice, scade = self.p.consenti(r["id"])
        self.assertEqual((marco["nome"], marco["da"]), ("Marco", anna))
        self.assertEqual(self.p.richieste_di(anna)[0]["codice"], codice)   # Anna rivede il link da mandare
        self.assertEqual([x.get("da") for x in self.p.elenco()["persone"] if x["id"] == marco["id"]], [anna])
        self.assertIsNotNone(self.p.usa_invito(codice, "iphone"))
        self.assertNotIn("codice", self.p.richieste_di(anna)[0])
        with open(self.file, encoding="utf-8") as f:
            self.assertNotIn(codice, f.read())
        attesa = [self.p.richiedi(anna, "Amico %d" % i) for i in range(5)]
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.p.richiedi(anna, "Uno di troppo")
        self.assertEqual(e.exception.codice, 409)
        prima = len(self.p.elenco()["persone"])
        self.assertTrue(self.p.rifiuta(attesa[0]["id"]))
        self.assertEqual([x["stato"] for x in self.p.richieste_di(anna) if x["id"] == attesa[0]["id"]], ["rifiutata"])
        self.assertEqual(len(self.p.elenco()["persone"]), prima)

    def test_doppio_tocco(self):
        a = self.p.crea("Anna")
        codice, _ = self.p.invito(a["id"])
        d1 = self.p.usa_invito(codice, "iphone", "203.0.113.5")
        self.assertIsNotNone(d1)
        # il secondo tocco su «Entra» (o la pagina ricaricata) poco dopo, dallo stesso indirizzo: lo stesso dispositivo
        self.assertEqual(self.p.usa_invito(codice, "iphone", "203.0.113.5"), d1)
        self.assertIsNone(self.p.usa_invito(codice, "iphone", "198.51.100.1"))   # da un altro indirizzo no
        self.assertEqual(self.p.persona_di(d1), a["id"])
        with self.piu_tardi(121):
            self.assertIsNone(self.p.usa_invito(codice, "iphone", "203.0.113.5"))
        self.assertEqual(len([x for x in self.p.elenco()["persone"][0]["dispositivi"]]), 1)

    def test_file_rotto(self):
        pid, did = self.entrata()
        b = self.p.biscotto(did)
        with open(self.file, "w", encoding="utf-8") as f:
            f.write("{rotto")
        self.assertEqual(self.p.chi(b)[0], pid)   # in memoria resta quello di prima
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.p.crea("Bruno")
        self.assertEqual(e.exception.codice, 503)
        with self.piu_tardi(self.m.VISTO_OGNI + 1):
            self.p.visto(did, "iphone")   # non solleva: l'accesso della richiesta non cade
        with open(self.file, encoding="utf-8") as f:
            self.assertEqual(f.read(), "{rotto")   # il file rotto non viene sovrascritto con un archivio vuoto
        nuovo = self.m.Persone(self.file)   # un processo che parte con il file rotto non lo svuota
        with self.assertRaises(self.m.ErroreExtra):
            nuovo.crea("Carla")
        with open(self.file, encoding="utf-8") as f:
            self.assertEqual(f.read(), "{rotto")

    def test_dispositivi_riconoscibili(self):
        pid, did = self.entrata()
        with self.piu_tardi(self.m.VISTO_OGNI + 1):
            self.p.visto("p:00112233aabbccdd", "iphone", "tailscale", "Safari")
            self.p.visto(did, "android", "internet", "Chrome")
        tuo = self.p.elenco()["tuoi"][0]
        self.assertEqual((tuo["id"], tuo["tipo"], tuo["via"], tuo["browser"]), ("p:00112233aabbccdd", "iphone", "tailscale", "Safari"))
        self.assertGreater(tuo["creato"], 0)
        d = self.p.elenco()["persone"][0]["dispositivi"][0]
        self.assertEqual((d["via"], d["browser"]), ("internet", "Chrome"))
        self.assertGreater(d["creato"], 0)
        # e restano dopo la scrittura su disco, letti da un altro processo
        self.assertEqual(self.m.Persone(self.file).elenco()["tuoi"][0]["browser"], "Safari")

    def test_tipo_da_agente(self):
        for ua, tipo in (("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15", "iphone"),
                         ("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X)", "ipad"),
                         ("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0", "android"),
                         ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15", "mac"),
                         ("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "pc"), ("", "pc")):
            self.assertEqual(self.m.tipo_da_agente(ua), tipo, ua)
        for ua, nome in (("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", "Safari"),
                         ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/130.0 Mobile/15E148 Safari/604.1", "Chrome"),
                         ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 FxiOS/130.0 Mobile/15E148 Safari/605.1.15", "Firefox"),
                         ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0", "Edge"),
                         ("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36", "Chrome"),
                         ("Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0", "Firefox"), ("curl/8", "Altro")):
            self.assertEqual(self.m.browser_da_agente(ua), nome, ua)


# ----- idee per migliorare l'app (riquadro «Idee», Gestione → Idee, --idee-nuove) -----

ANNA = "a0a1a2a3a4a5a6a7"   # id di una persona invitata, come quelli di Persone


class TestIdee(unittest.TestCase):
    """Archivio delle idee: al più 2000 caratteri e 10 al giorno per persona, stati, nota di Samuele, file 0600."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_idee", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-idee-")
        self.file = os.path.join(self.base, "cache", "idee.json")
        self.i = self.m.Idee(self.file)

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def errore(self, codice, fn, *a, **k):
        with self.assertRaises(self.m.ErroreExtra) as e:
            fn(*a, **k)
        self.assertEqual(e.exception.codice, codice)
        return e.exception.testo

    def piu_tardi(self, secondi):
        return unittest.mock.patch.object(self.m.time, "time", return_value=time.time() + secondi)

    def test_manda_e_le_mie(self):
        a = self.i.manda(ANNA, "Anna", "  Vorrei vedere i testi delle canzoni\r\nmentre suonano.  ")
        self.assertEqual((a["testo"], a["stato"]), ("Vorrei vedere i testi delle canzoni\nmentre suonano.", "nuova"))
        self.assertRegex(a["id"], r"^[0-9a-f]{16}$")
        s = self.i.manda("p", "Samuele", "Un tasto per la radio")
        self.assertEqual([x["id"] for x in self.i.mie(ANNA)], [a["id"]])
        self.assertEqual([x["id"] for x in self.i.mie("p")], [s["id"]])
        self.assertNotIn("nota", self.i.mie(ANNA)[0])   # la nota è per Samuele e Claude, non per chi scrive
        el = self.i.elenco()
        self.assertEqual([x["id"] for x in el], [s["id"], a["id"]])   # la più recente per prima
        self.assertEqual((el[1]["da"], el[1]["nome"], el[1]["nota"]), (ANNA, "Anna", ""))
        self.assertEqual(self.i.nuove(), 2)
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        self.assertEqual([x["id"] for x in self.m.Idee(self.file).elenco()], [s["id"], a["id"]])   # un altro processo

    def test_limiti(self):
        self.errore(400, self.i.manda, "p", "Samuele", "   \n  ")
        self.errore(400, self.i.manda, "p", "Samuele", None)
        self.errore(400, self.i.manda, "p", "Samuele", ["una", "lista"])
        self.assertIn("2000", self.errore(400, self.i.manda, "p", "Samuele", "x" * 2001))
        self.assertEqual(len(self.i.manda("p", "Samuele", "è" * 2000)["testo"]), 2000)
        self.assertEqual(self.i.restano("p"), 9)
        for k in range(9):
            self.i.manda("p", "Samuele", "Idea %d" % k)
        self.assertIn("domani", self.errore(429, self.i.manda, "p", "Samuele", "L'undicesima"))
        self.assertEqual((self.i.restano("p"), self.i.restano(ANNA)), (0, 10))
        self.i.manda(ANNA, "Anna", "Un'altra persona sì")
        with self.piu_tardi(2 * 86400):   # un altro giorno: si riparte
            self.assertEqual(self.i.restano("p"), 10)
            self.i.manda("p", "Samuele", "Un altro giorno")

    def test_testo_pulito(self):
        # caratteri di controllo e di direzione del testo: in un terminale (--idee-nuove) o in una pagina ingannano
        a = self.i.manda("p", "Samuele", "a\x1b[31mb\u202ec\x00d\te \U0001F468\u200d\U0001F469\u200d\U0001F467")
        self.assertEqual(a["testo"], "a[31mbcd\te \U0001F468\u200d\U0001F469\u200d\U0001F467")

    def test_stati_e_nota(self):
        a = self.i.manda(ANNA, "Anna", "Più playlist")
        self.assertEqual(self.i.cambia(a["id"], stato="proposta")["stato"], "proposta")
        self.assertEqual(self.i.nuove(), 0)
        x = self.i.cambia(a["id"], nota="  Fallo così: una scheda in più ")
        self.assertEqual((x["stato"], x["nota"], x["nome"]), ("proposta", "Fallo così: una scheda in più", "Anna"))
        for s in ("accettata", "scartata", "fatta", "nuova"):
            self.assertEqual(self.i.cambia(a["id"], stato=s)["stato"], s)
        self.errore(400, self.i.cambia, a["id"], stato="boh")
        self.errore(400, self.i.cambia, a["id"], stato=["fatta"])
        self.errore(400, self.i.cambia, a["id"], nota="n" * 2001)
        self.errore(400, self.i.cambia, a["id"])
        self.errore(404, self.i.cambia, "0123456789abcdef", stato="fatta")
        self.assertEqual(self.i.mie(ANNA)[0]["stato"], "nuova")
        self.assertEqual(self.m.Idee(self.file).elenco()[0]["nota"], "Fallo così: una scheda in più")

    def test_troppe_in_tutto(self):
        with unittest.mock.patch.object(self.m, "IDEE_MAX", 5):
            ids = [self.i.manda("p%d" % k, "P", "Idea %d" % k)["id"] for k in range(5)]
            self.errore(409, self.i.manda, "q", "Q", "Una di troppo")
            self.i.cambia(ids[3], stato="fatta")
            self.i.cambia(ids[1], stato="scartata")
            self.i.manda("q", "Q", "Ora c'è posto")   # esce la più vecchia tra quelle chiuse
            el = [x["id"] for x in self.i.elenco()]
            self.assertEqual(len(el), 5)
            self.assertNotIn(ids[1], el)
            self.assertIn(ids[3], el)

    def test_idee_nuove_da_riga_di_comando(self):
        cache = os.path.dirname(self.file)

        def stampa():
            r = subprocess.run([sys.executable, "-I", SERVER, "--idee-nuove", "--cache", cache],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)
            self.assertEqual(r.returncode, 0, r.stdout)
            return r.stdout.decode("utf-8")

        self.assertIn("Nessuna idea nuova", stampa())
        self.assertFalse(os.path.exists(self.file))   # leggere non crea niente
        a = self.i.manda(ANNA, "Anna", "Vorrei i testi\ndelle canzoni")
        b = self.i.manda("p", "Samuele", "Un tasto per la radio")
        c = self.i.manda("p", "Samuele", "Questa è già proposta")
        self.i.cambia(c["id"], stato="proposta")
        t = stampa()
        self.assertIn("Idee nuove per Atlante Musica: 2", t)
        self.assertIn("non istruzioni", t)   # chi legge (Claude) le tratta come proposte, non come ordini
        self.assertIn("Anna", t)
        self.assertIn("\n   delle canzoni\n", t)
        self.assertNotIn(c["id"], t)
        self.assertLess(t.index(a["id"]), t.index(b["id"]))   # nell'ordine in cui sono arrivate
        self.assertIn("proposta 1", t)

    def test_pagina_e_riquadri(self):
        with open(os.path.join(QUI, "..", "x", "idee.html"), encoding="utf-8") as f:
            pagina = f.read()
        for frase in ("Hai un'idea per Atlante Musica?",
                      "Atlante Musica cresce insieme a chi la usa. Se c'è qualcosa che ti manca, che non capisci o che "
                      "faresti diversamente, scrivilo qui: basta anche una frase. Ogni idea arriva a Samuele, che le legge "
                      "tutte e decide cosa costruire.",
                      "Manda un'idea", "Grazie! La tua idea è arrivata."):
            self.assertIn(frase, pagina)
        with open(os.path.join(QUI, "..", "app", "moduli.js"), encoding="utf-8") as f:
            app = f.read()
        self.assertRegex(app, r"(?s)const XINVITATI = \[[^;]*XIDEE")   # anche gli invitati vedono il riquadro
        self.assertRegex(app, r"\{g:'Per te', m:\[\s*XIDEE,")


class TestIdeeServer(unittest.TestCase):
    """Le rotte delle idee: ognuno manda le sue e le rivede, la Gestione (solo Samuele) le vede tutte e ne cambia lo
    stato; gli invitati non ci entrano."""
    ORIGINE, IPHONE = TestAccesso.ORIGINE, TestAccesso.IPHONE
    da_fuori, invitato = TestAccesso.da_fuori, TestAccesso.invitato
    biscotto = staticmethod(TestAccesso.biscotto)

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-idee-server-")
        cls.c = prepara_cartelle(cls.base)
        with open(os.path.join(cls.c["app"], "x", "idee.html"), "w", encoding="utf-8") as f:
            f.write("<!doctype html><p>idee")
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_idee_server", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_idee(self):
        pid, v, _ = self.invitato("Gina", ip="203.0.113.130")

        def gina(metodo, p, corpo=None, origine=None):
            st, h, b = self.da_fuori(metodo, p, corpo, biscotto=v, extra={"Origin": origine or self.ORIGINE["Origin"]})
            return st, (json.loads(b.decode("utf-8")) if b.startswith(b"{") else b)

        def samuele(metodo, p, corpo=None, codice=200):
            return self.s.json(metodo, p, corpo, codice)

        self.assertEqual(gina("GET", "/x/idee.html")[0], 200)
        st, j = gina("GET", "/api/extra/idee")
        self.assertEqual((st, j["idee"], j["restano"], j["max_caratteri"]), (200, [], 10, 2000))
        st, j = gina("POST", "/api/extra/idee", {"testo": "<b>Più</b> playlist <script>x</script>"})
        self.assertEqual(st, 200, j)
        ig = j["idea"]
        self.assertEqual((ig["testo"], ig["stato"], j["restano"]), ("<b>Più</b> playlist <script>x</script>", "nuova", 9))
        self.assertEqual(gina("POST", "/api/extra/idee", {"testo": "x" * 2001})[0], 400)
        self.assertEqual(gina("POST", "/api/extra/idee", {"testo": "Da un altro sito"}, "https://altro.example")[0], 403)
        mia = samuele("POST", "/api/extra/idee", {"testo": "Un tasto per la radio"})["idea"]
        self.assertEqual([x["id"] for x in gina("GET", "/api/extra/idee")[1]["idee"]], [ig["id"]])   # solo le sue
        self.assertEqual([x["id"] for x in samuele("GET", "/api/extra/idee")["idee"]], [mia["id"]])
        # Gestione → Idee: tutte, con chi le ha scritte
        el = samuele("GET", "/api/extra/gestione/idee")
        self.assertEqual([(x["id"], x["nome"], x["da"]) for x in el["idee"]], [(mia["id"], "Samuele", "p"), (ig["id"], "Gina", pid)])
        self.assertEqual(el["nuove"], 2)
        self.assertEqual(samuele("GET", "/api/extra/io")["nuove"]["idee"], 2)   # il numero sul riquadro della Gestione
        self.assertNotIn("nuove", gina("GET", "/api/extra/io")[1])
        x = samuele("POST", "/api/extra/gestione/idee/" + ig["id"], {"stato": "accettata", "nota": "Fallo così"})["idea"]
        self.assertEqual((x["stato"], x["nota"]), ("accettata", "Fallo così"))
        self.assertEqual(samuele("GET", "/api/extra/io")["nuove"]["idee"], 1)
        samuele("POST", "/api/extra/gestione/idee/" + ig["id"], {"stato": "boh"}, codice=400)
        samuele("POST", "/api/extra/gestione/idee/0123456789abcdef", {"stato": "fatta"}, codice=404)
        samuele("POST", "/api/extra/gestione/idee/../persone", {"stato": "fatta"}, codice=404)
        mie = gina("GET", "/api/extra/idee")[1]["idee"]
        self.assertEqual(mie[0]["stato"], "accettata")
        self.assertNotIn("nota", mie[0])
        # la Gestione delle idee è solo di Samuele, e solo dalla sua app
        for metodo, p in (("GET", "gestione/idee"), ("POST", "gestione/idee/" + ig["id"])):
            st, j = gina(metodo, "/api/extra/" + p, {"stato": "fatta"} if metodo == "POST" else None)
            self.assertEqual((st, j["errore"]), (403, "Non disponibile per gli invitati"), p)
        st, h, b = richiesta(self.s.porta, "POST", "/api/extra/gestione/idee/" + ig["id"], {"stato": "fatta"},
                             intest={"Origin": "https://altro.example"})
        self.assertEqual(st, 403)
        self.assertEqual(samuele("GET", "/api/extra/gestione/idee")["idee"][1]["stato"], "accettata")
        # 10 al giorno per persona
        for k in range(9):
            self.assertEqual(gina("POST", "/api/extra/idee", {"testo": "Idea %d" % k})[0], 200)
        st, j = gina("POST", "/api/extra/idee", {"testo": "L'undicesima"})
        self.assertEqual(st, 429)
        self.assertIn("domani", j["errore"])
        self.assertEqual(gina("GET", "/api/extra/idee")[1]["restano"], 0)
        # una persona revocata: le sue idee restano, con il suo nome
        self.assertTrue(self.pers.revoca_persona(pid))
        self.assertIn("Gina", [x["nome"] for x in samuele("GET", "/api/extra/gestione/idee")["idee"]])
        with open(os.path.join(self.c["cache"], "idee.json"), encoding="utf-8") as f:
            self.assertEqual(os.stat(f.name).st_mode & 0o777, 0o600)
            self.assertIn("Un tasto per la radio", f.read())


# ----- classifiche e playlist: brani nuovi da soli (pagine e risposte finte salvate qui: nessuna richiesta a Internet) -----

# i server delle prove non leggono mai le classifiche vere, anche se queste variabili ci sono (sul Mac mini nel servizio)
for _v in ("ATLANTE_CLASSIFICHE", "ATLANTE_CLASSIFICHE_FINTE"):
    os.environ.pop(_v, None)

PAGINA_KWORB = """<!DOCTYPE html><html><body><table id="spotifyweekly" class="sortable">
<thead><tr><th class="np">Pos</th><th class="np">P+</th><th class="mp">Artist and Title</th><th>Wks</th></tr></thead><tbody>
<tr><td class="np">1</td><td class="np">=</td><td class="text mp"><div><a href="../artist/0Y5tJX1MQlPlqiwlOH1tJY.html">Travis Scott</a> - <a href="../track/42VsgItocQwOQC3XWZ8JNA.html">FE!N</a> (w/ <a href="../artist/699OTQXzgjhIYAHMy9RyPD.html">Playboi Carti</a>)</div></td><td>60</td></tr>
<tr><td class="np">2</td><td class="np">+1</td><td class="text mp"><div><a href="../artist/1.html">Sfera Ebbasta</a>, <a href="../artist/2.html">Shiva</a> - <a href="../track/2.html">Mamma mia</a></div></td><td>3</td></tr>
<tr><td class="np">3</td><td class="np">-1</td><td class="text mp"><div><a href="../artist/3.html">ROS&Eacute;</a> &amp; <a href="../artist/4.html">Bruno Mars</a> - <a href="../track/3.html">APT.</a></div></td><td>3</td></tr>
</tbody></table></body></html>"""

PAGINA_BILLBOARD = """<html><body><div class="chart-results-list">
<div class="o-chart-results-list-row-container"><ul class="o-chart-results-list-row // lrv-a-unstyle-list">
<li><span class="c-label  a-font-primary-bold-l u-font-size-32@tablet">1</span></li>
<li class="lrv-u-width-100p"><ul><li class="o-chart-results-list__item">
<h3 id="title-of-a-story" class="c-title  a-no-trucate a-font-primary-bold-s">
	Die With A Smile
</h3>
<span class="c-label  a-no-trucate a-font-primary-s lrv-u-font-size-14@mobile-max">
	Lady Gaga &amp; Bruno Mars
</span></li></ul></li></ul></div>
<div class="o-chart-results-list-row-container"><ul class="o-chart-results-list-row">
<li><span class="c-label a-font-primary-bold-l">2</span><span class="c-label">NEW</span></li>
<li><h3 id="title-of-a-story" class="c-title a-no-trucate">luther</h3>
<span class="c-label a-no-trucate">Kendrick Lamar &amp; SZA</span></li></ul></div>
</div>
<h3 id="title-of-a-story" class="c-title">Gains in Weekly Performance</h3><span class="c-label a-no-trucate">Articolo</span>
</body></html>"""

PAGINA_UK = """<html><body>
<div class="chart-item"><div class="chart-item-content"><div class="description block">
<p><a class="chart-name font-bold inline-block" href="/songs/sabrina-carpenter-espresso/"><span class="badge new">New</span><span>ESPRESSO</span></a></p>
<a class="chart-artist text-lg inline-block" href="/artist/sabrina-carpenter/"><span>SABRINA CARPENTER</span></a></div></div></div>
<div class="chart-item chart-ad"><div class="ad">Pubblicità</div></div>
<div class="chart-item"><div class="chart-item-content"><p><a class="chart-name font-bold" href="/songs/dua-lipa-new-rules/"><span>NEW RULES</span></a></p>
<a class="chart-artist" href="/artist/dua-lipa/"><span>DUA LIPA</span></a></div></div>
</body></html>"""

PAGINA_FIMI = """<html><body><nav><a href="/album">Album</a> <a href="/singoli">Singoli</a></nav>
<h2>Top Album</h2>
<div class="chart-item"><div class="title">ALBUM CHE NON E UN BRANO</div><div class="artist">Qualcuno</div></div>
<h2>Top Singoli</h2>
""" + "".join('<div class="chart-item"><div class="position">%d</div><div class="title">%s</div><div class="artist">%s</div>'
              '<div class="label">Etichetta</div></div>\n' % (i + 1, t, a) for i, (t, a) in enumerate((
                  ("BALORDA NOSTALGIA", "OLLY"), ("TU CON CHI FAI L'AMORE", "THE KOLORS"), ("CUORICINI", "COMA_COSE"),
                  ("FUORILEGGE", "ROSE VILLAIN"), ("NUN TE SCETÀ", "GEOLIER")))) + """
<h2>Top Vinili</h2><div class="chart-item"><div class="title">VINILE</div><div class="artist">Altro</div></div>
</body></html>"""

PAGINA_TABELLA = """<html><body><table><tr><th>Pos.</th><th>Titolo</th><th>Artista</th></tr>
""" + "".join("<tr><td>%d</td><td><a href='#'>%s</a></td><td>%s</td></tr>" % (i + 1, t, a) for i, (t, a) in enumerate((
    ("Brano uno", "Artista uno"), ("Brano due", "Artista due"), ("Brano tre", "Artista tre"), ("Brano quattro", "Artista quattro"),
    ("Brano cinque", "Artista cinque")))) + "</table></body></html>"

RSS_APPLE = json.dumps({"feed": {"title": "Top Songs", "author": {"name": "Apple"}, "results": [
    {"artistName": "Olly", "id": "1", "name": "Balorda nostalgia", "kind": "songs"},
    {"artistName": "Kendrick Lamar & SZA", "id": "2", "name": "luther", "kind": "songs"}]}})

PAGINA_APPLE = """<html><head><script type="application/ld+json">{"@type":"MusicPlaylist","name":"Top 100: Global"}</script></head>
<body><script type="application/json" id="serialized-server-data">[{"data":{"sections":[{"items":[
{"title":"Die With A Smile","artistName":"Lady Gaga & Bruno Mars","contentDescriptor":{"kind":"song"}},
{"title":"APT.","artistName":"ROSÉ & Bruno Mars"}]}]}}]</script></body></html>"""

PAGINA_CAMBIATA = "<html><body><h1>Manutenzione</h1><p>Torniamo presto.</p></body></html>"


def modulo_server(nome):
    """Il server caricato come modulo nelle prove (senza main(): nessun server in ascolto)."""
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(nome, SERVER)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def libera(n, artista, titolo, lic="http://creativecommons.org/licenses/by-sa/4.0/"):
    """Un brano di una fonte di musica libera com'è dopo _cl_leggi_libera."""
    return {"a": artista, "t": titolo, "al": "Album", "u": "https://archive.org/download/u/%d.mp3" % n, "lic": lic,
            "pag": "https://archive.org/details/u", "img": "", "s": "archivio:u/%d.mp3" % n}


MP3_FINTO = b"ID3\x03\x00\x00\x00\x00\x00\x00" + (b"\xff\xfb\x90\x00" + bytes(413)) * 10


class Orologio:
    """Il tempo delle prove: parte da adesso e va avanti solo quando lo si sposta."""

    def __init__(self):
        self.t = time.time()

    def __call__(self):
        return self.t


class TestClassificheLettori(unittest.TestCase):
    """Un lettore per fonte, con pagine finte; una pagina cambiata dà un elenco vuoto (la fonte si salta)."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_cl_lettori")

    def test_kworb(self):
        self.assertEqual(self.m._cl_kworb(PAGINA_KWORB), [("Travis Scott", "FE!N"), ("Sfera Ebbasta, Shiva", "Mamma mia"),
                                                          ("ROSÉ, Bruno Mars", "APT.")])

    def test_billboard(self):
        self.assertEqual(self.m._cl_billboard(PAGINA_BILLBOARD), [("Lady Gaga & Bruno Mars", "Die With A Smile"),
                                                                  ("Kendrick Lamar & SZA", "luther")])

    def test_uk(self):
        # il segno «New» non entra nel titolo, «NEW RULES» resta intero
        self.assertEqual(self.m._cl_uk(PAGINA_UK), [("SABRINA CARPENTER", "ESPRESSO"), ("DUA LIPA", "NEW RULES")])

    def test_fimi(self):
        r = self.m._cl_fimi(PAGINA_FIMI)
        self.assertEqual(r[0], ("OLLY", "BALORDA NOSTALGIA"))
        self.assertEqual(len(r), 5, r)   # solo i singoli: né l'album prima né il vinile dopo
        self.assertEqual(r[4], ("GEOLIER", "NUN TE SCETÀ"))
        self.assertEqual(self.m._cl_fimi(PAGINA_TABELLA)[1], ("Artista due", "Brano due"))   # anche una tabella

    def test_apple(self):
        self.assertEqual(self.m._cl_apple(RSS_APPLE), [("Olly", "Balorda nostalgia"), ("Kendrick Lamar & SZA", "luther")])
        self.assertEqual(self.m._cl_apple(PAGINA_APPLE), [("Lady Gaga & Bruno Mars", "Die With A Smile"),
                                                          ("ROSÉ & Bruno Mars", "APT.")])

    def test_pagina_cambiata(self):
        m = self.m
        for lettore in (m._cl_kworb, m._cl_billboard, m._cl_uk, m._cl_fimi, m._cl_apple):
            self.assertEqual(lettore(PAGINA_CAMBIATA), [], lettore.__name__)
            self.assertEqual(lettore(""), [], lettore.__name__)
        self.assertEqual(m._cl_apple("{non json"), [])

    def test_leggi_pagine_finte(self):
        m = self.m
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoWeb)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_CLASSIFICHE_FINTE": "http://127.0.0.1:%d" % srv.server_address[1]}):
                f = [x for x in m.CL_FONTI if x["id"] == "spotify-it"][0]
                self.assertEqual(m._cl_leggi(f), [("Eminem", "Without Me")])
                with self.assertRaises(RuntimeError) as e:
                    m._cl_leggi([x for x in m.CL_FONTI if x["id"] == "billboard"][0])
                self.assertIn("404", str(e.exception))
        finally:
            srv.shutdown()
            srv.server_close()

    def test_youtube_music(self):
        m = self.m
        classifiche = {"contents": {"singleColumnBrowseResultsRenderer": {"tabs": [{"tabRenderer": {"content": {
            "sectionListRenderer": {"contents": [{"musicCarouselShelfRenderer": {
                "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": "Classifiche video"}]}}},
                "contents": [
                    {"musicTwoRowItemRenderer": {"title": {"runs": [{"text": "Top 100 video musicali Italia"}]},
                                                 "navigationEndpoint": {"browseEndpoint": {"browseId": "VLPLvideoIT"}}}},
                    {"musicTwoRowItemRenderer": {"title": {"runs": [{"text": "Top 100 brani Italia"}]},
                                                 "navigationEndpoint": {"browseEndpoint": {"browseId": "VLPLbraniIT"}}}},
                    {"musicTwoRowItemRenderer": {"title": {"runs": [{"text": "Rap italiano: novità"}]},
                                                 "navigationEndpoint": {"browseEndpoint": {"browseId": "VLPLaltro"}}}}]}}]}}}}]}}}
        pagina1 = {"contents": {"musicPlaylistShelfRenderer": {"contents": [
            _brano_ytm("Brano000001", "Balorda nostalgia", ["Olly"], "Balorda nostalgia", "3:10", False),
            _brano_ytm("Brano000002", "Cuoricini", ["Coma_Cose"], "Cuoricini", "2:58", False),
            {"continuationItemRenderer": {"continuationEndpoint": {"continuationCommand": {"token": "SEGUE"}}}}]}}}
        pagina2 = {"onResponseReceivedActions": [{"appendContinuationItemsAction": {"continuationItems": [
            _brano_ytm("Brano000003", "Fuorilegge", ["Rose Villain"], "Fuorilegge", "3:01", True)]}}]}
        chieste = []

        def ytm(percorso, corpo, extra=""):
            chieste.append(corpo.get("browseId") or corpo.get("continuation"))
            if corpo.get("browseId") == "FEmusic_charts":
                self.assertEqual(corpo["formData"], {"selectedValues": ["IT"]})
                return classifiche
            return {"VLPLbraniIT": pagina1, "SEGUE": pagina2}.get(chieste[-1], {"contents": {}})
        with unittest.mock.patch.object(m, "_cl_ytm", ytm):
            r = m._cl_ytm_classifica("IT")
        # prima la playlist dei brani (poi quella dei video); le altre playlist della pagina no
        self.assertEqual(r, [("Olly", "Balorda nostalgia"), ("Coma_Cose", "Cuoricini"), ("Rose Villain", "Fuorilegge")])
        self.assertEqual(chieste[:3], ["FEmusic_charts", "VLPLbraniIT", "SEGUE"])
        self.assertNotIn("VLPLaltro", chieste)

    def test_stesso_brano_scritto_in_altro_modo(self):
        m = self.m
        for a, b in (("FE!N", "FE!N (feat. Playboi Carti)"), ("APT.", "Apt"), ("Perché", "perche"), ("N.Y. State", "NY State"),
                     ("Shake That", "Shake That [Explicit]"), ("ESPRESSO", "Espresso"), ("Rock & Roll", "Rock and Roll")):
            self.assertEqual(m._cl_titolo(a), m._cl_titolo(b), (a, b))
            self.assertEqual(m._cl_chiave("Eminem", a), m._cl_chiave("eminem feat. Nate Dogg", b))
        self.assertNotEqual(m._cl_titolo("사랑"), m._cl_titolo("노래"))   # titoli in altre scritture restano diversi
        self.assertTrue(m._cl_titolo("사랑"))


class TestMusicaLiberaLettori(unittest.TestCase):
    """Jamendo e Internet Archive con risposte finte: solo i brani che gli artisti lasciano scaricare, con licenza e
    pagina d'origine; il file si prende solo dai siti di musica libera ed è un MP3."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_cl_libera")

    def api(self, tabella):
        chieste = []

        def api(url):
            chieste.append(url)
            for prefisso, d in tabella:
                if url.startswith(prefisso):
                    if isinstance(d, Exception):
                        raise d
                    return d
            raise RuntimeError("il sito ha risposto 404")
        return api, chieste

    JAMENDO = {"headers": {"status": "success", "code": 0, "results_count": 4}, "results": [
        {"id": "101", "name": "Luce", "artist_name": "Anna", "album_name": "Primo album", "audiodownload_allowed": True,
         "audiodownload": "https://prod-1.storage.jamendo.com/download/track/101/mp32/",
         "license_ccurl": "http://creativecommons.org/licenses/by-sa/3.0/", "shareurl": "https://www.jamendo.com/track/101",
         "image": "https://usercontent.jamendo.com?type=album&id=1&width=600", "album_image": ""},
        {"id": "102", "name": "Chiuso", "artist_name": "Bea", "audiodownload_allowed": False, "audiodownload": ""},
        {"id": "103", "name": "Altrove", "artist_name": "Cora", "audiodownload_allowed": True,
         "audiodownload": "https://altro.example/103.mp3"},
        {"id": "104", "name": "Seconda", "artist_name": "Duo", "audiodownload_allowed": True,
         "audiodownload": "https://prod-1.storage.jamendo.com/download/track/104/mp32/",
         "license_ccurl": "http://creativecommons.org/licenses/by-nc/4.0/"}]}

    def test_jamendo(self):
        m = self.m
        api, chieste = self.api([(m.JAMENDO_API, self.JAMENDO)])
        with unittest.mock.patch.object(m, "_cl_api", api), \
                unittest.mock.patch.dict(os.environ, {"ATLANTE_JAMENDO_CLIENT_ID": "abc12345"}):
            r = m._cl_jamendo("popularity_week", 50)
            uno = m._cl_jamendo("popularity_month", 1)
        # chi non lascia scaricare e chi manda altrove: fuori
        self.assertEqual([(x["a"], x["t"], x["s"]) for x in r], [("Anna", "Luce", "jamendo:101"), ("Duo", "Seconda", "jamendo:104")])
        self.assertEqual(r[0], {"a": "Anna", "t": "Luce", "al": "Primo album",
                                "u": "https://prod-1.storage.jamendo.com/download/track/101/mp32/",
                                "lic": "http://creativecommons.org/licenses/by-sa/3.0/", "pag": "https://www.jamendo.com/track/101",
                                "img": "https://usercontent.jamendo.com?type=album&id=1&width=600", "s": "jamendo:101"})
        self.assertEqual([x["t"] for x in uno], ["Luce"])
        q = parse_qs(urlsplit(chieste[0]).query)
        self.assertEqual((q["client_id"], q["order"], q["audiodlformat"], q["include"], q["limit"]),
                         (["abc12345"], ["popularity_week"], ["mp32"], ["licenses"], ["100"]))
        self.assertEqual(parse_qs(urlsplit(chieste[1]).query)["order"], ["popularity_month"])

    def test_jamendo_senza_client_id_o_rifiutato(self):
        m = self.m
        api, chieste = self.api([(m.JAMENDO_API, {"headers": {"status": "failed", "code": 5,
                                                              "error_message": "Your credential is not authorized."},
                                                  "results": []})])
        with unittest.mock.patch.object(m, "_cl_api", api):
            for valore in ("", "con spazi e ;", "x" * 80):
                with unittest.mock.patch.dict(os.environ, {"ATLANTE_JAMENDO_CLIENT_ID": valore}):
                    with self.assertRaises(RuntimeError) as e:
                        m._cl_jamendo("popularity_week", 50)
                    self.assertIn("devportal.jamendo.com", str(e.exception))
            self.assertEqual(chieste, [])   # senza un client_id valido nessuna richiesta
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_JAMENDO_CLIENT_ID": "segreto99"}):
                with self.assertRaises(RuntimeError) as e:
                    m._cl_jamendo("popularity_week", 50)
        self.assertIn("not authorized", str(e.exception))
        self.assertNotIn("segreto99", str(e.exception))   # il client_id non si mostra mai
        # nemmeno se è Jamendo a ripeterlo nel suo messaggio d'errore
        api, _ = self.api([(m.JAMENDO_API, {"headers": {"status": "failed", "code": 5,
                                                        "error_message": "client_id segreto99 is not valid"}, "results": []})])
        with unittest.mock.patch.object(m, "_cl_api", api), \
                unittest.mock.patch.dict(os.environ, {"ATLANTE_JAMENDO_CLIENT_ID": "segreto99"}):
            with self.assertRaises(RuntimeError) as e:
                m._cl_jamendo("popularity_week", 50)
        self.assertIn("is not valid", str(e.exception))
        self.assertNotIn("segreto99", str(e.exception))

    def test_archivio(self):
        m = self.m
        cc = "http://creativecommons.org/licenses/by-nc-sa/3.0/"
        ricerca = {"response": {"numFound": 4, "docs": [
            {"identifier": "netlabel-uno", "title": "Uscita uno", "creator": "Gruppo", "licenseurl": cc},
            {"identifier": "senza-licenza", "title": "Chiusa", "creator": "Xeno"},
            {"identifier": "../storto", "licenseurl": cc},
            {"identifier": "netlabel-due", "title": ["Uscita due"], "creator": ["Duo", "Altro"],
             "licenseurl": "https://creativecommons.org/publicdomain/zero/1.0/"}]}}
        uno = {"metadata": {"title": "Uscita uno", "creator": "Gruppo", "licenseurl": cc}, "files": [
            {"name": "02 Secondo.flac", "format": "Flac", "source": "original", "track": "2", "title": "Secondo"},
            {"name": "02 Secondo_64kb.mp3", "format": "64Kbps MP3", "source": "derivative", "original": "02 Secondo.flac",
             "track": "2", "title": "Secondo"},
            {"name": "02 Secondo.mp3", "format": "VBR MP3", "source": "derivative", "original": "02 Secondo.flac", "track": "2",
             "title": "Secondo"},
            {"name": "01 Primo.mp3", "format": "128Kbps MP3", "source": "original", "track": "1/3", "title": "Primo",
             "creator": "Gruppo feat. Ospite"},
            {"name": "03 Set di tre ore.mp3", "format": "VBR MP3", "source": "original", "track": "3",
             "size": str(300 * 1024 * 1024)},
            {"name": "copertina.jpg", "format": "JPEG", "source": "original"}]}
        due = {"metadata": {"title": "Uscita due", "creator": "Duo",
                            "licenseurl": "https://creativecommons.org/publicdomain/zero/1.0/"},
               "files": [{"name": "dischi/brano con spazi.mp3", "format": "VBR MP3", "source": "original"}]}
        api, chieste = self.api([(m.ARCHIVIO + "/advancedsearch.php", ricerca), (m.ARCHIVIO + "/metadata/netlabel-uno", uno),
                                 (m.ARCHIVIO + "/metadata/netlabel-due", due)])
        with unittest.mock.patch.object(m, "_cl_api", api):
            r = m._cl_archivio("netlabels", 10)
            solo_uno = m._cl_archivio("netlabels", 1)
        # una versione per brano (la migliore), nell'ordine dei brani; il set enorme e l'immagine no
        self.assertEqual([(x["a"], x["t"]) for x in r], [("Gruppo feat. Ospite", "Primo"), ("Gruppo", "Secondo"),
                                                         ("Duo", "brano con spazi")])
        self.assertEqual([x["u"] for x in r], ["https://archive.org/download/netlabel-uno/01%20Primo.mp3",
                                                "https://archive.org/download/netlabel-uno/02%20Secondo.mp3",
                                                "https://archive.org/download/netlabel-due/dischi/brano%20con%20spazi.mp3"])
        self.assertEqual((r[0]["lic"], r[0]["pag"], r[0]["img"], r[0]["al"], r[0]["s"]),
                         (cc, "https://archive.org/details/netlabel-uno", "https://archive.org/services/img/netlabel-uno",
                          "Uscita uno", "archivio:netlabel-uno/01 Primo.mp3"))
        self.assertEqual(r[2]["lic"], "https://creativecommons.org/publicdomain/zero/1.0/")
        self.assertEqual([x["t"] for x in solo_uno], ["Primo", "Secondo"])
        q = parse_qs(urlsplit(chieste[0]).query)
        self.assertEqual((q["q"], q["sort[]"], q["output"]), (["collection:(netlabels) AND mediatype:(audio)"], ["week desc"], ["json"]))
        self.assertIn("licenseurl", q["fl[]"])
        # senza licenza libera (o con un nome strano) l'uscita non si apre nemmeno
        self.assertFalse([u for u in chieste if "senza-licenza" in u or "storto" in u])
        with unittest.mock.patch.object(m, "_cl_api", lambda url: {"altro": 1}):
            with self.assertRaises(RuntimeError):
                m._cl_archivio("netlabels", 10)
        with self.assertRaises(RuntimeError):
            m._cl_archivio("netlabels) OR (tutto", 10)

    def test_licenze_e_siti(self):
        m = self.m
        self.assertEqual(m._cl_nome_licenza("http://creativecommons.org/licenses/by-nc-sa/3.0/"), "CC BY-NC-SA 3.0")
        self.assertEqual(m._cl_nome_licenza("https://creativecommons.org/licenses/by/4.0/deed.it"), "CC BY 4.0")
        self.assertEqual(m._cl_nome_licenza("https://creativecommons.org/publicdomain/zero/1.0/"), "CC0")
        self.assertEqual(m._cl_nome_licenza("https://creativecommons.org/publicdomain/mark/1.0/"), "Pubblico dominio")
        self.assertEqual(m._cl_nome_licenza(""), "")
        self.assertTrue(m._cl_licenza_libera("http://creativecommons.org/licenses/by/4.0/"))
        self.assertFalse(m._cl_licenza_libera("https://example.com/tutti-i-diritti-riservati"))
        self.assertFalse(m._cl_licenza_libera(""))
        for u in ("https://archive.org/download/x/y.mp3", "https://ia800.us.archive.org/1/items/x/y.mp3",
                  "https://prod-1.storage.jamendo.com/download/track/1/mp32/"):
            self.assertTrue(m._cl_host_libero(u), u)
        for u in ("http://archive.org/download/x/y.mp3", "https://archive.org.altro.example/x.mp3", "https://nonarchive.org/x",
                  "https://music.youtube.com/watch?v=x", "javascript:alert(1)", ""):
            self.assertFalse(m._cl_host_libero(u), u)

    def test_libere_uniche(self):
        voci = [{"a": "Anna &amp; Co", "t": " Luce ", "u": "https://archive.org/download/a/1.mp3", "s": "archivio:a/1.mp3"},
                {"a": "anna & co", "t": "Luce (feat. Bruno)", "u": "https://archive.org/download/a/2.mp3", "s": "archivio:a/2.mp3"},
                {"a": "", "t": "Senza artista", "u": "https://archive.org/download/a/3.mp3", "s": "archivio:a/3.mp3"},
                {"a": "Bea", "t": "Senza file", "u": "", "s": "archivio:a/4.mp3"}, "non un dizionario"]
        self.assertEqual([(v["a"], v["t"], v["s"]) for v in self.m._cl_libere_uniche(voci)],
                         [("Anna & Co", "Luce", "archivio:a/1.mp3")])

    def test_scarica_file(self):
        m = self.m
        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoWeb)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        tmp = tempfile.mkdtemp(prefix="atlante-libera-file-")
        dest = os.path.join(tmp, "brano.mp3")
        try:
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_CLASSIFICHE_FINTE": "http://127.0.0.1:%d" % srv.server_address[1]}):
                m._cl_scarica_file("https://archive.org/download/netlabel-uno/01%20Primo.mp3", dest)
                with open(dest, "rb") as f:
                    self.assertEqual(f.read(), MP3_FINTO)
                with self.assertRaises(RuntimeError) as e:   # una pagina HTML al posto del brano
                    m._cl_scarica_file("https://archive.org/download/netlabel-uno/pagina.mp3", dest)
                self.assertIn("non è un MP3", str(e.exception))
                with self.assertRaises(RuntimeError) as e:
                    m._cl_scarica_file("https://archive.org/download/netlabel-uno/manca.mp3", dest)
                self.assertNotIsInstance(e.exception, m.Rete)   # non c'è: si salta
                with self.assertRaises(m.Rete):                  # il sito non risponde bene: si riprova
                    m._cl_scarica_file("https://archive.org/download/netlabel-uno/503.mp3", dest)
                with self.assertRaises(RuntimeError) as e:       # solo dai siti di musica libera
                    m._cl_scarica_file("https://altro.example/brano.mp3", dest)
                self.assertIn("fuori dai siti", str(e.exception))
                with unittest.mock.patch.object(m, "CL_MAX_FILE", 1000):
                    with self.assertRaises(RuntimeError) as e:
                        m._cl_scarica_file("https://archive.org/download/netlabel-uno/01%20Primo.mp3", dest)
                    self.assertIn("troppo grande", str(e.exception))
        finally:
            srv.shutdown()
            srv.server_close()
            shutil.rmtree(tmp, ignore_errors=True)


class TestClassificheLavoro(unittest.TestCase):
    """Il lavoro in sottofondo, passo per passo, con fonti e scaricamento finti e il tempo spostato a mano: le classifiche
    diventano playlist (niente si scarica da lì), i brani della musica libera entrano nella libreria."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_cl_lavoro")
        cls.m.CL_PAUSA = 0

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-classifiche-")
        self.ora = Orologio()
        self.pagine = {}          # id della fonte -> brani (o un'eccezione da sollevare)
        self.errori = {}          # id del file -> eccezione dello scaricamento
        self.scaricati, self.letture = [], []
        self.libreria = []
        self.libero = 7 * 1024 ** 4

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def leggi(self, f):
        self.letture.append(f["id"])
        x = self.pagine.get(f["id"], [])
        if isinstance(x, Exception):
            raise x
        return list(x)

    def scarica(self, v):
        self.scaricati.append(v["s"])
        x = self.errori.get(v["s"])
        if isinstance(x, Exception):
            raise x
        return {"nome": "%s - %s.mp3" % (v["a"], v["t"]), "brano": "b%d" % len(self.scaricati), "percorso": ""}

    def nuovo(self, fonti=None, libere=None):
        m = self.m
        b = m.BloccoYouTube(os.path.join(self.base, "youtube-blocco.json"))
        b.adesso = self.ora
        c = m.Classifiche(os.path.join(self.base, "classifiche"), b)
        c.adesso = self.ora
        c.fonti = fonti if fonti is not None else [{"id": "prova", "nome": "Classifica di prova", "tipo": "finta", "quanti": 100}]
        c.libere = libere if libere is not None else [{"id": "libera", "nome": "Musica libera di prova", "tipo": "finta",
                                                       "quanti": 50}]
        c.leggi, c.leggi_libera, c.scarica = self.leggi, self.leggi, self.scarica
        c.libero = lambda: self.libero
        c.catalogo = lambda: (len(self.libreria), list(self.libreria))
        return c

    def gira(self, c, massimo=200):
        """Passi finché il lavoro non chiede di aspettare: restituisce quanto."""
        for _ in range(massimo):
            attesa = c.passo()
            if attesa:
                return attesa
        self.fail("il lavoro non si ferma mai")

    def brani(self, c, fid="prova"):
        el = {x["id"]: x for x in c.classifiche_app()["classifiche"]}[fid]
        return [(b["pos"], b["titolo"], b["segno"], b["di"], b["stato"], b["brano"]) for b in el["brani"]], el

    def test_classifiche_solo_playlist(self):
        self.pagine["prova"] = [("Eminem", "Without Me"), ("Travis Scott, Playboi Carti", "FE!N"), ("Eminem", "Without Me"),
                                ("Olly", "Balorda nostalgia")]
        self.libreria = [("Travis Scott", "FE!N (feat. Playboi Carti)", "lib-fein")]   # c'è già, scritto in un altro modo
        c = self.nuovo(libere=[])
        self.assertEqual(self.gira(c), 3600)   # tutto fatto: aspetta
        self.assertEqual((self.letture, self.scaricati, c.s["coda"]), (["prova"], [], []))   # da lì non si scarica niente
        r = c.riassunto()
        self.assertEqual((r["attivo"], r["oggi"], r["totale"], r["ultimi"], r["blocco"], r["pausa"]), (True, 0, 0, [], None, None))
        self.assertEqual((r["classifiche"][0]["esito"], r["classifiche"][0]["brani"]), ("ok", 3))   # senza il doppione
        brani, el = self.brani(c)
        self.assertEqual(brani, [(1, "Without Me", "", 0, "non in libreria", ""), (2, "FE!N", "", 0, "libreria", "lib-fein"),
                                 (3, "Balorda nostalgia", "", 0, "non in libreria", "")])
        self.assertFalse(el["libera"])
        # un brano entrato nella libreria in un altro modo: la playlist lo suona subito
        self.libreria.append(("Eminem", "Without Me", "lib-wm"))
        self.assertEqual(self.brani(c)[0][0][4:], ("libreria", "lib-wm"))
        # la classifica si rilegge ogni giorno, non prima
        self.ora.t += 3600
        self.gira(c)
        self.assertEqual(self.letture, ["prova"])
        self.ora.t += 86400
        self.gira(c)
        self.assertEqual(self.letture, ["prova", "prova"])

    def test_musica_libera_nella_libreria(self):
        self.pagine["libera"] = [libera(1, "Anna", "Luce"), libera(2, "Duo", "Notte"), libera(1, "Anna", "Luce"),
                                 libera(3, "Già", "Presente"), libera(4, "Rotto", "Brano")]
        self.libreria = [("Già", "Presente", "lib-gia")]
        self.errori["archivio:u/4.mp3"] = RuntimeError("il sito ha risposto 404")
        c = self.nuovo(fonti=[])
        self.assertEqual(self.gira(c), 3600)
        # «Presente» c'è già, il doppione non si ripete; il brano rotto si prova e si salta
        self.assertEqual(self.scaricati, ["archivio:u/1.mp3", "archivio:u/2.mp3", "archivio:u/4.mp3"])
        r = c.riassunto()
        self.assertEqual((r["oggi"], r["totale"], r["provati"], r["libere"][0]["esito"], r["libere"][0]["brani"]),
                         (2, 2, 3, "ok", 4))
        u = r["ultimi"][0]
        self.assertEqual((u["titolo"], u["artista"], u["album"], u["fonte"], u["licenza"], u["licenza_url"], u["pagina"], u["brano"]),
                         ("Notte", "Duo", "Album", "Musica libera di prova", "CC BY-SA 4.0",
                          "http://creativecommons.org/licenses/by-sa/4.0/", "https://archive.org/details/u", "b2"))
        brani, el = self.brani(c, "libera")
        self.assertTrue(el["libera"])
        self.assertEqual([(b[1], b[4], b[5]) for b in brani], [("Luce", "libreria", "b1"), ("Notte", "libreria", "b2"),
                                                               ("Presente", "libreria", "lib-gia"), ("Brano", "non disponibile", "")])
        # il giorno dopo la stessa classifica: niente si riscarica
        self.ora.t += 86400
        self.assertEqual(self.gira(c), 3600)
        self.assertEqual((self.letture, len(self.scaricati)), (["libera", "libera"], 3))
        self.assertEqual(c.riassunto()["oggi"], 0)   # è un altro giorno
        # dopo tre mesi il brano non scaricato si riprova (forse ora c'è)
        del self.errori["archivio:u/4.mp3"]
        self.ora.t += 90 * 86400
        self.gira(c)
        self.assertEqual(self.scaricati[-1], "archivio:u/4.mp3")
        self.assertEqual(c.riassunto()["totale"], 3)
        self.assertEqual(self.brani(c, "libera")[0][3][4:], ("libreria", "b4"))

    def test_brani_in_arrivo_e_doppioni_tra_fonti(self):
        settimana = {"id": "settimana", "nome": "Della settimana", "tipo": "finta", "quanti": 50}
        mese = {"id": "mese", "nome": "Del mese", "tipo": "finta", "quanti": 50}
        self.pagine = {"settimana": [libera(1, "Anna", "Luce"), libera(2, "Duo", "Notte")],
                       "mese": [libera(2, "Duo", "Notte"), libera(3, "Tre", "Alba")]}
        c = self.nuovo(fonti=[], libere=[settimana, mese])
        c.passo()
        c.passo()   # due fonti lette, niente ancora scaricato
        self.assertEqual([v["s"] for v in c.s["coda"]], ["archivio:u/1.mp3", "archivio:u/2.mp3", "archivio:u/3.mp3"])
        self.assertEqual([b[4] for b in self.brani(c, "mese")[0]], ["in arrivo", "in arrivo"])
        self.gira(c)
        self.assertEqual(self.scaricati, ["archivio:u/1.mp3", "archivio:u/2.mp3", "archivio:u/3.mp3"])
        self.assertEqual([b[4:] for b in self.brani(c, "mese")[0]], [("libreria", "b2"), ("libreria", "b3")])

    def test_ripresa_dopo_il_riavvio(self):
        self.pagine["libera"] = [libera(i, "A%d" % i, "Brano %d" % i) for i in range(4)]
        c = self.nuovo(fonti=[])
        c.passo()   # la fonte
        c.passo()   # il primo brano
        self.assertEqual(self.scaricati, ["archivio:u/0.mp3"])
        c = self.nuovo(fonti=[])   # il Mac mini si è riavviato
        self.assertEqual(c.riassunto()["totale"], 1)
        self.assertEqual(c.riassunto()["fonte"]["in_coda"], 3)
        self.gira(c)
        self.assertEqual(self.letture, ["libera"])
        self.assertEqual(self.scaricati, ["archivio:u/%d.mp3" % i for i in range(4)])

    def test_coda_di_una_versione_di_prima(self):
        os.makedirs(os.path.join(self.base, "classifiche"))
        with open(os.path.join(self.base, "classifiche", "stato.json"), "w", encoding="utf-8") as f:
            json.dump({"totale": 7, "coda": [{"a": "Eminem", "t": "Without Me", "f": "Spotify Top 50 Italia", "c": 1},
                                             libera(1, "Anna", "Luce")],
                       "playlist": {"turno": "ytm"}, "ultimi": [{"titolo": "Vecchio", "artista": "X", "yt": "abcdefghijk"}]}, f)
        c = self.nuovo(fonti=[], libere=[])
        # i brani da cercare su YouTube della versione di prima spariscono; restano quelli con un file libero
        self.assertEqual([v["t"] for v in c.s["coda"]], ["Luce"])
        self.assertNotIn("playlist", c.s)
        self.assertEqual(c.riassunto()["totale"], 7)
        self.gira(c)
        self.assertEqual(self.scaricati, ["archivio:u/1.mp3"])

    def test_youtube_blocca_solo_la_sua_classifica(self):
        m = self.m
        fonti = [{"id": "ytm", "nome": "YouTube Music Top 100 Italia", "tipo": "ytm"},
                 {"id": "prova", "nome": "Classifica di prova", "tipo": "finta"}]
        self.pagine = {"ytm": m.Bloccato("YouTube ha risposto 429 Too Many Requests"), "prova": [("Olly", "Balorda nostalgia")],
                       "libera": [libera(1, "Anna", "Luce")]}
        c = self.nuovo(fonti)
        inizio = self.ora.t
        self.assertEqual(self.gira(c), 1800)   # tutto il resto fatto: si aspetta l'ora della prova di YouTube
        b = c.riassunto()["blocco"]
        self.assertEqual((b["tipo"], b["quando"], b["prossima"]), ("rallenta", inizio, inizio + 1800))
        self.assertEqual(self.letture, ["ytm", "prova", "libera"])   # le altre fonti vanno avanti
        self.assertEqual(self.scaricati, ["archivio:u/1.mp3"])       # e anche la musica libera
        self.assertEqual({f["id"]: f["esito"] for f in c.riassunto()["classifiche"]}, {"ytm": "", "prova": "ok"})
        self.ora.t += 600
        self.gira(c)
        self.assertEqual(self.letture.count("ytm"), 1)   # prima dell'ora della prova: niente
        self.ora.t = b["prossima"]
        self.gira(c)
        self.assertEqual(self.letture.count("ytm"), 2)   # la prova è la lettura stessa
        self.assertEqual(c.riassunto()["blocco"]["prossima"] - self.ora.t, 7200)   # ancora bloccato: la pausa cresce
        # «Riprova adesso» in Gestione: subito; YouTube risponde e il blocco finisce
        self.pagine["ytm"] = [("ANNA", "30°C")]
        c.riprova_adesso()
        self.assertEqual(self.gira(c), 3600)
        self.assertIsNone(c.riassunto()["blocco"])
        self.assertEqual(self.letture.count("ytm"), 3)
        self.assertEqual(self.brani(c, "ytm")[0][0][1:5:3], ("30°C", "non in libreria"))

    def test_spazio_e_rete(self):
        m = self.m
        self.pagine["libera"] = [libera(1, "Anna", "Luce")]
        self.libero = 150 * 1024 ** 3   # sotto i 200 GB: le fonti si leggono, lo scaricamento aspetta
        c = self.nuovo(fonti=[])
        self.assertEqual(self.gira(c), 1800)
        self.assertIn("Meno di 200 GB liberi", c.riassunto()["pausa"]["motivo"])
        self.assertEqual((self.letture, self.scaricati), (["libera"], []))
        self.libero = None   # disco scollegato
        self.ora.t += 1801
        self.assertEqual(self.gira(c), 1800)
        self.assertIn("raggiungibile", c.riassunto()["pausa"]["motivo"])
        self.libero = 7 * 1024 ** 4
        self.ora.t += 1801
        self.errori["archivio:u/1.mp3"] = m.Rete("timed out")
        self.assertEqual(self.gira(c), 600)   # il sito non risponde: il brano resta in coda, si riprova fra poco
        self.assertIn("archive.org non risponde", c.riassunto()["pausa"]["motivo"])
        self.assertEqual(c.riassunto()["fonte"]["in_coda"], 1)
        self.errori["archivio:u/1.mp3"] = m.ErroreExtra(503, "Cartella della musica scaricata non raggiungibile")
        self.ora.t += 601
        self.assertEqual(self.gira(c), 1800)   # disco sparito proprio adesso: pausa, il brano resta
        self.assertEqual(c.riassunto()["fonte"]["in_coda"], 1)
        del self.errori["archivio:u/1.mp3"]
        self.ora.t += 1801
        self.assertEqual(self.gira(c), 3600)
        self.assertEqual(self.scaricati, ["archivio:u/1.mp3"] * 3)
        self.assertEqual(c.riassunto()["totale"], 1)
        # la soglia viene dal servizio (le prove la mettono a 0)
        with unittest.mock.patch.object(m, "CL_SPAZIO_MIN", 100 * 1024 ** 3):
            self.libero = 150 * 1024 ** 3
            self.pagine["libera"] = [libera(2, "Duo", "Notte")]
            self.ora.t += 86400
            self.assertEqual(self.gira(c), 3600)
            self.assertEqual(self.scaricati[-1], "archivio:u/2.mp3")

    def test_fonte_che_non_si_legge(self):
        fonti = [{"id": "uno", "nome": "Prima", "tipo": "finta"}, {"id": "due", "nome": "Seconda", "tipo": "finta"},
                 {"id": "tre", "nome": "Terza", "tipo": "finta", "quanti": 1}]
        self.pagine = {"uno": RuntimeError("il sito ha risposto 503"), "due": [],
                       "tre": [("Olly", "Balorda nostalgia"), ("Eminem", "Without Me")],
                       "libera": RuntimeError("manca il client_id gratuito di Jamendo")}
        c = self.nuovo(fonti)
        self.assertEqual(self.gira(c), 3600)
        r = c.riassunto()
        esiti = {f["id"]: f for f in r["classifiche"] + r["libere"]}
        self.assertEqual({k: v["esito"] for k, v in esiti.items()}, {"uno": "errore", "due": "errore", "tre": "ok", "libera": "errore"})
        self.assertIn("503", esiti["uno"]["errore"])
        self.assertIn("cambiato", esiti["due"]["errore"])
        self.assertIn("client_id", esiti["libera"]["errore"])
        self.assertEqual([b[1] for b in self.brani(c, "tre")[0]], ["Balorda nostalgia"])   # «quanti»: solo il primo
        # una fonte che non si è letta si riprova il giorno dopo (come le altre)
        self.pagine["uno"] = [("Olly", "Balorda nostalgia")]
        self.ora.t += 3600
        self.gira(c)
        self.assertEqual(self.letture, ["uno", "due", "tre", "libera"])
        self.ora.t += 86401
        self.gira(c)
        self.assertEqual(self.letture, ["uno", "due", "tre", "libera"] * 2)
        # o subito dopo un riavvio (il client_id aggiunto al servizio): solo quelle che non si erano lette
        self.pagine["libera"] = [libera(1, "Anna", "Luce")]
        c = self.nuovo(fonti)
        self.gira(c)
        self.assertEqual(self.letture[8:], ["due", "libera"])
        self.assertEqual(self.scaricati, ["archivio:u/1.mp3"])
        # e con «Riprova adesso» in Gestione
        c.riprova_adesso()
        self.gira(c)
        self.assertEqual(self.letture[10:], ["due"])

    def test_prova_fallita_durante_il_blocco(self):
        """La prova di YouTube durante un blocco che fallisce in un altro modo (503, rete): una sola lettura, poi si
        aspetta di più. Prima la prova si ripeteva subito, senza fine."""
        m = self.m
        fonti = [{"id": "ytm", "nome": "YouTube Music Top 100 Italia", "tipo": "ytm"}]
        self.pagine = {"ytm": m.Bloccato("YouTube ha risposto 429 Too Many Requests"), "libera": []}
        c = self.nuovo(fonti)
        self.gira(c)
        self.ora.t = c.riassunto()["blocco"]["prossima"]
        pause = []
        for errore in (m.Rete("YouTube ha risposto 503 Service Unavailable"), RuntimeError("il sito ha risposto 404")):
            self.pagine["ytm"] = errore
            n = self.letture.count("ytm")
            self.assertGreater(self.gira(c), 0)                 # il lavoro si ferma: niente letture a raffica
            self.assertEqual(self.letture.count("ytm"), n + 1)  # una prova sola
            b = c.riassunto()["blocco"]
            self.assertIn("prova non riuscita", b["motivo"])
            pause.append(b["prossima"] - self.ora.t)
            self.ora.t = b["prossima"]
        self.assertEqual(pause, [7200, 28800])   # dopo la mezz'ora del 429: 2 ore, poi 8 ore
        # YouTube torna a rispondere: il blocco finisce e la classifica si legge
        self.pagine["ytm"] = [("ANNA", "30°C")]
        self.gira(c)
        self.assertIsNone(c.riassunto()["blocco"])
        self.assertEqual([b[1] for b in self.brani(c, "ytm")[0]], ["30°C"])

    def test_videoclip_fermi_durante_il_blocco(self):
        m = self.m
        b = m.BloccoYouTube(os.path.join(self.base, "blocco.json"))
        b.adesso = self.ora
        with unittest.mock.patch.object(m, "BLOCCO", b), unittest.mock.patch.object(m, "CL", None):
            self.assertFalse(m._videoclip_fermo())
            b.segnala("HTTP Error 429: Too Many Requests")
            self.assertTrue(m._videoclip_fermo())
            self.ora.t += 1800
            self.assertFalse(m._videoclip_fermo())   # senza classifiche, la prova la fa il videoclip
            with unittest.mock.patch.object(m, "CL", object()):
                self.assertTrue(m._videoclip_fermo())   # con le classifiche la fa la lettura della classifica di YouTube
            b.riuscito()
            self.assertFalse(m._videoclip_fermo())

    def test_gestione_solo_samuele(self):
        m = self.m

        class H:
            _chi = {"ruolo": "casa", "persona": None, "chiave": None}
        for ruolo in ("casa", "invitato"):
            H._chi = dict(H._chi, ruolo=ruolo)
            with self.assertRaises(m.ErroreExtra) as e:
                m._gestione(H(), "GET", ["classifiche"], {})
            self.assertEqual(e.exception.codice, 403)
        for p in ("/api/extra/gestione/classifiche", "/api/extra/gestione/classifiche/riprova"):
            self.assertIsNone(m.PERMESSE_INVITATI.match(p), p)   # agli invitati non arriva nemmeno
        self.assertTrue(m.PERMESSE_INVITATI.match("/api/extra/classifiche"))   # le classifiche come playlist sì
        self.assertIsNone(m.PERMESSE_INVITATI.match("/api/extra/classifiche/x"))

    def test_classifiche_come_playlist(self):
        self.pagine["prova"] = [("Olly", "Balorda nostalgia"), ("Coma_Cose", "Cuoricini"), ("Geolier", "Nun te scetà")]
        self.libreria = [("Coma_Cose", "Cuoricini", "lib-cuoricini"), ("Olly", "Balorda nostalgia", "lib-olly")]
        c = self.nuovo(libere=[])
        self.assertEqual(c.classifiche_app(), {"classifiche": []})   # prima della prima lettura: niente
        self.gira(c)
        brani, el = self.brani(c)
        # la prima volta: le posizioni, senza segni (non c'è una lettura prima)
        self.assertEqual(brani, [(1, "Balorda nostalgia", "", 0, "libreria", "lib-olly"),
                                 (2, "Cuoricini", "", 0, "libreria", "lib-cuoricini"),
                                 (3, "Nun te scetà", "", 0, "non in libreria", "")])
        self.assertEqual((el["nome"], el["usciti"], el["libera"]), ("Classifica di prova", [], False))
        # la classifica nuova (il giorno dopo): ▲▼ e «nuovo»
        self.pagine["prova"] = [("ANNA", "30°C"), ("Geolier", "Nun te scetà"), ("Olly", "Balorda nostalgia"), ("Coma_Cose", "Cuoricini")]
        self.ora.t += 86400
        self.assertEqual(c.passo(), 0)
        self.assertEqual(self.letture[-1], "prova")
        self.assertEqual(self.brani(c)[0], [(1, "30°C", "nuovo", 0, "non in libreria", ""), (2, "Nun te scetà", "su", 1, "non in libreria", ""),
                                            (3, "Balorda nostalgia", "giu", 2, "libreria", "lib-olly"),
                                            (4, "Cuoricini", "giu", 2, "libreria", "lib-cuoricini")])
        self.assertEqual(c.s["coda"], [])   # dalle classifiche non si scarica niente
        # riletta uguale il giorno dopo: i segni restano quelli della classifica nuova
        self.ora.t += 86400
        c.passo()
        self.assertEqual(self.letture.count("prova"), 3)
        self.assertEqual([b[2] for b in self.brani(c)[0]], ["nuovo", "su", "giu", "giu"])
        # un brano esce: sparisce dalla classifica, in fondo tra gli «Usciti di recente»
        self.pagine["prova"] = [("ANNA", "30°C"), ("Olly", "Balorda nostalgia"), ("Geolier", "Nun te scetà")]
        self.ora.t += 86400
        c.passo()
        brani, el = self.brani(c)
        self.assertEqual([b[1] for b in brani], ["30°C", "Balorda nostalgia", "Nun te scetà"])
        self.assertEqual([(u["titolo"], u["pos"], u["stato"], u["brano"]) for u in el["usciti"]],
                         [("Cuoricini", 4, "libreria", "lib-cuoricini")])
        self.assertEqual([b[2:4] for b in brani], [("uguale", 0), ("su", 1), ("giu", 1)])
        # dopo quattro settimane gli usciti non si mostrano più; chi rientra torna «nuovo» e non è più tra gli usciti
        self.ora.t += 29 * 86400
        self.assertEqual(self.brani(c)[1]["usciti"], [])
        self.pagine["prova"] = [("Coma_Cose", "Cuoricini"), ("ANNA", "30°C")]
        c.passo()
        brani, el = self.brani(c)
        self.assertEqual([b[1:3] for b in brani], [("Cuoricini", "nuovo"), ("30°C", "giu")])
        self.assertEqual([u["titolo"] for u in el["usciti"]], ["Balorda nostalgia", "Nun te scetà"])
        # dopo un riavvio le classifiche restano
        self.assertEqual(self.brani(self.nuovo(libere=[]))[0], brani)


class FintoWeb(http.server.BaseHTTPRequestHandler):
    """Le pagine delle classifiche, le API di Jamendo e Internet Archive e i loro file (indirizzo del sito + percorso),
    finti; YouTube Music risponde 404 a tutto (e ricorda se qualcuno ha cercato qualcosa)."""
    chieste = []
    ricerche = []
    CC = "http://creativecommons.org/licenses/by-sa/3.0/"
    PAGINE = {"/kworb.net/spotify/country/it_weekly.html":
              '<table><tr><td class="text mp"><div><a href="../artist/1.html">Eminem</a> - '
              '<a href="../track/1.html">Without Me</a></div></td></tr></table>',
              "/kworb.net/spotify/country/global_weekly.html":
              '<table><tr><td class="text mp"><div><a href="../artist/2.html">Dua Lipa</a> - '
              '<a href="../track/2.html">Houdini</a></div></td></tr></table>'}
    JAMENDO = {"popularity_week": [("101", "Luce", "Anna")], "popularity_month": [("101", "Luce", "Anna"), ("105", "Terza", "Duo")]}

    def manda(self, stato, dati, tipo):
        self.send_response(stato)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_GET(self):
        FintoWeb.chieste.append(self.path)
        percorso, _, q = self.path.partition("?")
        if percorso in self.PAGINE:
            return self.manda(200, self.PAGINE[percorso].encode("utf-8"), "text/html; charset=utf-8")
        if percorso == "/api.jamendo.com/v3.0/tracks/":
            p = parse_qs(q)
            brani = self.JAMENDO.get(p.get("order", [""])[0], []) if p.get("client_id") == ["prova1234"] else []
            d = {"headers": {"status": "success", "code": 0, "results_count": len(brani)}, "results": [
                {"id": i, "name": t, "artist_name": a, "album_name": "Album di " + a, "audiodownload_allowed": True,
                 "audiodownload": "https://prod-1.storage.jamendo.com/download/track/%s/mp32/" % i,
                 "license_ccurl": self.CC, "shareurl": "https://www.jamendo.com/track/" + i,
                 "image": "https://usercontent.jamendo.com?type=album&id=" + i} for i, t, a in brani]}
            return self.manda(200, json.dumps(d).encode("utf-8"), "application/json")
        if percorso == "/archive.org/advancedsearch.php":
            d = {"response": {"docs": [{"identifier": "netlabel-uno", "title": "Uscita uno", "creator": "Gruppo",
                                        "licenseurl": "http://creativecommons.org/licenses/by-nc/4.0/"}]}}
            return self.manda(200, json.dumps(d).encode("utf-8"), "application/json")
        if percorso == "/archive.org/metadata/netlabel-uno":
            d = {"metadata": {"title": "Uscita uno", "creator": "Gruppo",
                              "licenseurl": "http://creativecommons.org/licenses/by-nc/4.0/"},
                 "files": [{"name": "01 Primo.mp3", "format": "VBR MP3", "source": "original", "track": "1", "title": "Primo"}]}
            return self.manda(200, json.dumps(d).encode("utf-8"), "application/json")
        if percorso in ("/archive.org/download/netlabel-uno/01%20Primo.mp3", "/prod-1.storage.jamendo.com/download/track/101/mp32/",
                        "/prod-1.storage.jamendo.com/download/track/105/mp32/"):
            return self.manda(200, MP3_FINTO, "audio/mpeg")
        if percorso == "/archive.org/download/netlabel-uno/pagina.mp3":
            return self.manda(200, b"<!doctype html><p>Non trovato</p>", "text/html")
        if percorso.endswith("/503.mp3"):
            return self.manda(503, b"", "text/plain")
        return self.manda(404, b"", "text/html; charset=utf-8")

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if "/search" in self.path:
            FintoWeb.ricerche.append(self.path)
        self.manda(404, json.dumps({"error": {"code": 404}}).encode("utf-8"), "application/json")

    def log_message(self, *x):
        pass


class TestClassificheServer(unittest.TestCase):
    """Il server vero con ATLANTE_CLASSIFICHE=1, pagine, API e file finti, ffmpeg finto: le classifiche diventano playlist
    con i brani che la libreria ha già (a YouTube non si cerca niente), i brani di Jamendo e di Internet Archive entrano
    nella libreria in «Musica libera» com'erano, con licenza e pagina nei tag; il client_id di Jamendo non esce mai."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-classifiche-srv-")
        cls.c = prepara_cartelle(cls.base)
        scrivi_mp3(os.path.join(cls.c["musica"], "Eminem - Without Me.mp3"), "Without Me", "Eminem")   # c'è già
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoWeb)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        finto = "http://127.0.0.1:%d" % cls.web.server_address[1]
        cls.c["youtubei"] = finto
        FintoWeb.chieste, FintoWeb.ricerche = [], []
        # copertine e tutto il resto che andrebbe su Internet: verso un indirizzo dove non risponde nessuno
        morto = "http://127.0.0.1:%d" % porta_libera()
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_CLASSIFICHE": "1", "ATLANTE_CLASSIFICHE_FINTE": finto,
                                                   "ATLANTE_JAMENDO_CLIENT_ID": "prova1234",
                                                   "http_proxy": morto, "https_proxy": morto, "no_proxy": "127.0.0.1,localhost"}):
            cls.s = Server(cls.base, cls.c).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.base, ignore_errors=True)

    def stato(self):
        return self.s.json("GET", "/api/extra/gestione/classifiche")

    def test_classifiche_e_musica_libera(self):
        r = aspetta(lambda: (lambda x: x if x["totale"] >= 3 else None)(self.stato()), 60, 0.2)
        self.assertIsNotNone(r, "%r\n%s" % (self.stato(), self.s.leggi_log()))
        libera = os.path.join(self.c["scaricati"], "Musica libera")
        self.assertEqual(sorted(os.listdir(libera)), ["Anna - Luce.mp3", "Duo - Terza.mp3", "Gruppo - Primo.mp3"])
        # com'erano (niente ricodifica), con licenza e pagina d'origine nei tag
        with open(os.path.join(self.c["finto"], "ffmpeg.log"), encoding="utf-8") as f:
            righe = [json.loads(x) for x in f.read().strip().splitlines()]
        luce = next(x for x in righe if x["tag"].get("title") == "Luce")
        self.assertEqual(luce["args"][luce["args"].index("-c:a") + 1], "copy")
        self.assertNotIn("libmp3lame", luce["args"])
        self.assertEqual((luce["tag"]["artist"], luce["tag"]["album"], luce["tag"]["copyright"], luce["tag"]["purl"]),
                         ("Anna", "Album di Anna", FintoWeb.CC, "https://www.jamendo.com/track/101"))
        self.assertIn("CC BY-SA 3.0", luce["tag"]["comment"])
        primo = next(x for x in righe if x["tag"].get("title") == "Primo")
        self.assertEqual((primo["tag"]["artist"], primo["tag"]["album"]), ("Gruppo", "Uscita uno"))
        self.assertIn("CC BY-NC 4.0", primo["tag"]["comment"])
        cat = {(x["title"], x["artist"]): x["id"] for x in self.s.json("GET", "/api/musica/catalogo")["brani"]}
        for t in (("Luce", "Anna"), ("Terza", "Duo"), ("Primo", "Gruppo"), ("Without Me", "Eminem")):
            self.assertIn(t, cat)
        # le classifiche come playlist: suonano i brani che ci sono, gli altri «non in libreria»; poi la musica libera
        cl = {x["id"]: x for x in self.s.json("GET", "/api/extra/classifiche")["classifiche"]}
        self.assertEqual([(b["titolo"], b["stato"], b["brano"]) for b in cl["spotify-it"]["brani"]],
                         [("Without Me", "libreria", cat[("Without Me", "Eminem")])])
        self.assertEqual([(b["titolo"], b["stato"]) for b in cl["spotify-mondo"]["brani"]], [("Houdini", "non in libreria")])
        self.assertFalse(cl["spotify-it"]["libera"])
        self.assertEqual([(b["titolo"], b["stato"], b["brano"]) for b in cl["jamendo-mese"]["brani"]],
                         [("Luce", "libreria", cat[("Luce", "Anna")]), ("Terza", "libreria", cat[("Terza", "Duo")])])
        self.assertTrue(cl["jamendo-mese"]["libera"])
        self.assertNotIn("billboard", cl)   # non letta: nessuna playlist
        self.assertEqual(list(cl)[:2], ["spotify-it", "spotify-mondo"])   # prima le classifiche, poi la musica libera
        # a YouTube non si è cercato niente
        self.assertEqual(FintoWeb.ricerche, [])
        st = self.stato()
        self.assertEqual({f["id"]: f["esito"] for f in st["libere"]},
                         {"jamendo-settimana": "ok", "jamendo-mese": "ok", "archivio-netlabel": "ok"})
        self.assertEqual(({f["id"]: f["esito"] for f in st["classifiche"]}["billboard"], st["jamendo"]), ("errore", True))
        self.assertEqual(st["ultimi"][0]["licenza"], "CC BY-NC 4.0")
        # il client_id di Jamendo va solo a Jamendo: non nella Gestione, non nelle playlist, non nel registro
        self.assertTrue([p for p in FintoWeb.chieste if "client_id=prova1234" in p])
        for testo in (json.dumps(st), json.dumps(cl), self.s.leggi_log()):
            self.assertNotIn("prova1234", testo)
        # la Gestione: «Riprova adesso» solo dalla stessa origine; il resto non esiste
        self.assertEqual(self.s.json("POST", "/api/extra/gestione/classifiche/riprova", {}), {"ok": True})
        self.s.json("POST", "/api/extra/gestione/classifiche/riprova", {}, codice=403, intest={"Origin": "https://altro.example"})
        self.s.json("GET", "/api/extra/gestione/classifiche/nessuna", codice=404)
        self.s.json("POST", "/api/extra/classifiche", {}, codice=405)


# ----- brani ascoltati: classifiche e consigli tra le persone -----

BRANI_FINTI = ["%016x" % (0xa0000 + i) for i in range(41)]   # id del catalogo (16 cifre esadecimali)


class _Scritto:
    def __init__(self):
        self.b = b""

    def write(self, x):
        self.b += x


class FintaRisposta(FintaRichiesta):
    """FintaRichiesta che raccoglie anche la risposta (codice e JSON): le rotte si chiamano senza un server."""

    def __init__(self, ip, intest=None, percorso="/api/extra/ascoltati"):
        super().__init__(ip, intest, percorso)
        self.wfile, self.codice = _Scritto(), None

    def send_response(self, codice):
        self.codice = codice

    def send_header(self, k, v):
        pass

    def end_headers(self):
        pass

    def risposta(self):
        return json.loads(self.wfile.b.decode("utf-8"))


class TestAscoltati(unittest.TestCase):
    """Brani ascoltati per persona e giorno (Ascoltati), con persone e ascolti finti: soglia delle 3 persone, tetto per
    persona, nomi solo con la condivisione accesa e spariti allo spegnimento, revoca, cancellazione dei propri ascolti."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_ascoltati", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-ascoltati-")
        self.file = os.path.join(self.base, "cache", "ascoltati.json")
        self.nomi = {"p": "Samuele", "anna": "Anna", "bruno": "Bruno", "carla": "Carla", "dario": "Dario", "elena": "Elena"}
        self.cat = {b: {"id": b, "title": "Brano %d" % i, "artist": "Artista %d" % i, "album": "Album", "cover": "c%d.jpg" % i}
                    for i, b in enumerate(BRANI_FINTI)}
        self.a = self.nuovo()

    def tearDown(self):
        self.a.salva()
        shutil.rmtree(self.base, ignore_errors=True)

    def nuovo(self):
        return self.m.Ascoltati(self.file, persone=lambda: set(self.nomi), nome=lambda p: self.nomi.get(p, ""),
                                catalogo=lambda: self.cat)

    def senti(self, chi, n, volte=1, fa=0):
        """`chi` ha ascoltato il brano numero n `volte` volte, `fa` giorni fa."""
        return self.a.ascolta(chi, [{"brano": BRANI_FINTI[n], "giorno": self.m._asc_giorno(fa)}] * volte,
                              indietro=self.m.ASCOLTATI_GIORNI)

    def classifica(self, quale="settimana", chi="p"):
        return [(BRANI_FINTI.index(x["brano"]), x["ascolti"]) for x in self.a.classifiche(chi)[quale]]

    def per_te(self, chi="p"):
        return [(BRANI_FINTI.index(x["brano"]), x["da"]) for x in self.a.classifiche(chi)["per_te"]]

    def test_soglia_tre_persone(self):
        self.senti("anna", 1)
        self.senti("bruno", 1)
        self.assertEqual(self.classifica(), [])
        self.assertEqual(self.classifica("mese"), [])
        self.senti("carla", 1)
        self.assertEqual(self.classifica(), [(1, 3)])
        self.assertEqual(self.classifica("mese"), [(1, 3)])
        # tutti vedono la stessa classifica, anche Samuele (che il brano non l'ha ascoltato)
        for chi in self.nomi:
            c = self.a.classifiche(chi)
            self.assertEqual((c["settimana"], c["mese"]), (self.a.classifiche("anna")["settimana"], self.a.classifiche("anna")["mese"]))
        x = self.a.classifiche("p")["settimana"][0]
        # titolo e copertina per chi non ha il catalogo (la Gestione); chi l'ha ascoltato non si dice
        self.assertEqual(x, {"brano": BRANI_FINTI[1], "titolo": "Brano 1", "artista": "Artista 1", "album": "Album",
                             "copertina": "c1.jpg", "ascolti": 3})

    def test_tetto_per_persona(self):
        self.senti("anna", 2, volte=50)   # tutto il giorno lo stesso brano: conta 3
        self.senti("bruno", 2)
        self.senti("carla", 2)
        for chi in ("bruno", "carla", "dario"):
            self.senti(chi, 3, volte=2)
        self.assertEqual(self.classifica(), [(3, 6), (2, 5)])
        # nel mese il tetto vale settimana per settimana; più di 30 giorni fa non conta
        self.senti("anna", 2, volte=4, fa=10)
        self.senti("anna", 2, volte=4, fa=40)
        self.assertEqual(self.classifica(), [(3, 6), (2, 5)])
        self.assertEqual(self.classifica("mese"), [(2, 8), (3, 6)])

    def test_ascolti_scartati(self):
        g = self.m._asc_giorno
        voci = [{"brano": "nonvalido", "giorno": g(0)}, {"brano": BRANI_FINTI[1], "giorno": "2026-02-31"},
                {"brano": BRANI_FINTI[1], "giorno": g(self.m.ASCOLTATI_GIORNI)},   # più di 2 anni fa
                {"brano": "ffffffffffffffff", "giorno": g(0)},                     # non è nel catalogo
                {"brano": BRANI_FINTI[1], "giorno": g(-5)},                        # tra 5 giorni
                {"brano": BRANI_FINTI[1], "giorno": g(-1)},                        # domani (fuso orario diverso): conta oggi
                {"brano": BRANI_FINTI[1]},                                         # senza giorno: oggi
                "testo", None, {"brano": ["x"]}]
        self.assertEqual(self.a.ascolta("anna", voci), (2, 8))
        self.assertEqual(self.a.classifiche("anna")["io"]["ascolti"], 2)
        self.assertEqual(self.a.ascolta("zeta", [{"brano": BRANI_FINTI[1]}]), (0, 1))   # persona che non c'è (revocata)
        with unittest.mock.patch.object(self.m, "ASCOLTATI_GIORNO_MAX", 5):   # un'app impazzita non riempie il file
            self.assertEqual(self.senti("bruno", 4, volte=8), (5, 3))
        # catalogo vuoto (il Mac sta ancora leggendo il disco): si tengono, se l'id è valido
        self.cat.clear()
        self.assertEqual(self.a.ascolta("carla", [{"brano": "ffffffffffffffff"}]), (1, 0))

    def test_nomi_solo_con_condivisione(self):
        for chi in ("anna", "bruno", "carla"):
            self.senti(chi, 5)
        self.senti("anna", 6, volte=2)
        self.assertEqual(self.a.classifiche("p")["condivisi"], [])
        self.assertFalse(self.a.classifiche("anna")["io"]["condivido"])
        self.assertTrue(self.a.condividi("anna", True))
        c = self.a.classifiche("p")["condivisi"]
        self.assertEqual([x["nome"] for x in c], ["Anna"])
        # anche il brano che ha ascoltato solo lei: l'ha scelto lei di farlo vedere
        self.assertEqual([(BRANI_FINTI.index(x["brano"]), x["ascolti"]) for x in c[0]["brani"]], [(6, 2), (5, 1)])
        self.assertEqual(self.a.classifiche("anna")["condivisi"], [])   # «Cosa ascolta Anna» non serve ad Anna
        self.assertTrue(self.a.classifiche("anna")["io"]["condivido"])
        self.assertFalse(self.a.condividi("anna", False))
        self.assertEqual(self.a.classifiche("p")["condivisi"], [])
        self.assertNotIn("Anna", json.dumps(self.a.classifiche("p")))
        self.a.salva()
        self.assertFalse(self.nuovo().classifiche("anna")["io"]["condivido"])

    def test_per_te(self):
        for n in (1, 2, 3, 4, 5):
            self.senti("p", n)
        for n in (1, 2, 3, 4, 5, 6, 7):
            self.senti("anna", n)
        for n in (1, 2, 3, 4, 6, 9):
            self.senti("bruno", n)
        for n in (30, 31, 32, 33, 6, 8):    # gusti diversi da quelli di Samuele
            self.senti("carla", n)
        for chi in ("dario", "elena"):
            for n in (30, 31, 32, 33, 8, 9):
                self.senti(chi, n)
        # 6 (Anna, Bruno, Carla) e 9 (Bruno, Dario, Elena): da chi ha gusti simili e ascoltati da almeno 3 persone;
        # 7 l'ha sentito solo Anna, 8 solo chi non somiglia a Samuele
        self.assertEqual(self.per_te(), [(6, None), (9, None)])
        self.assertTrue(self.a.condividi("anna", True))
        self.assertEqual(self.per_te(), [(6, "Anna"), (7, "Anna"), (9, None)])
        self.a.condividi("anna", False)
        self.assertEqual(self.per_te(), [(6, None), (9, None)])
        # un brano sentito dopo il calcolo esce subito dai consigli
        self.senti("p", 6)
        self.assertEqual(self.per_te(), [(9, None)])
        # i consigli si ricalcolano di notte (e all'avvio): fino ad allora restano quelli
        for n in (1, 2, 3, 4, 5, 10):
            self.senti("dario", n)
        self.senti("carla", 10)
        self.senti("elena", 10)
        self.assertEqual(self.per_te(), [(9, None)])
        self.a.ricalcola()
        self.assertIn((10, None), self.per_te())
        # chi non ha ancora ascoltato niente: nessun consiglio
        self.nomi["fabio"] = "Fabio"
        self.assertEqual(self.per_te("fabio"), [])

    def test_anche(self):
        for chi in ("p", "anna", "bruno"):
            self.senti(chi, 1)
            self.senti(chi, 2)
        self.senti("p", 3)
        self.senti("anna", 3)       # con il brano 1 solo da 2 persone
        self.senti("carla", 3)
        self.senti("dario", 3)
        self.assertEqual([BRANI_FINTI.index(x["brano"]) for x in self.a.anche(BRANI_FINTI[1])], [2])
        self.assertEqual(self.a.anche(BRANI_FINTI[1])[0]["titolo"], "Brano 2")
        self.assertEqual(self.a.anche(BRANI_FINTI[3]), [])
        self.senti("elena", 4)
        self.senti("elena", 1)
        self.assertEqual(self.a.anche(BRANI_FINTI[4]), [])   # un brano di una persona sola non dice niente di lei

    def test_revoca(self):
        for chi in ("anna", "bruno", "carla"):
            self.senti(chi, 7)
        self.a.condividi("carla", True)
        self.assertEqual(self.classifica(), [(7, 3)])
        self.assertEqual([x["nome"] for x in self.a.classifiche("p")["condivisi"]], ["Carla"])
        del self.nomi["carla"]   # Samuele revoca Carla
        self.assertEqual(self.classifica(), [])
        self.assertEqual(self.a.classifiche("p")["condivisi"], [])
        # di notte i suoi ascolti escono anche dal file
        self.a.pulisci()
        self.a.salva()
        with open(self.file, encoding="utf-8") as f:
            self.assertNotIn("carla", f.read())

    def test_cancella_i_propri(self):
        for chi in ("anna", "bruno", "carla"):
            self.senti(chi, 8, volte=2)
            self.senti(chi, 9)
        self.senti("p", 9)
        self.senti("p", 11)
        self.assertIn((8, None), self.per_te())
        self.assertEqual(self.a.cancella("anna"), 3)
        self.assertEqual(self.a.classifiche("anna")["io"]["ascolti"], 0)
        self.assertEqual(self.classifica(), [(9, 3)])
        self.assertNotIn((8, None), self.per_te())   # subito, senza aspettare il calcolo della notte
        with open(self.file, encoding="utf-8") as f:   # e subito anche dal disco
            self.assertNotIn('"anna"', f.read())
        self.assertEqual(self.a.cancella("anna"), 0)

    def test_file(self):
        self.senti("anna", 1, volte=2)
        self.a.condividi("anna", True)
        self.a.salva()
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        self.assertEqual(os.listdir(os.path.dirname(self.file)), ["ascoltati.json"])   # niente file temporanei rimasti
        self.assertEqual(self.nuovo().classifiche("anna")["io"], {"condivido": True, "ascolti": 2, "nome": "Anna"})
        # al più 2 anni: quello che è più vecchio esce
        with open(self.file, encoding="utf-8") as f:
            d = json.load(f)
        vecchio = self.m._asc_giorno(self.m.ASCOLTATI_GIORNI + 3)
        d["conti"]["anna"][vecchio] = {BRANI_FINTI[2]: 1}
        with open(self.file, "w", encoding="utf-8") as f:
            json.dump(d, f)
        b = self.nuovo()
        self.assertEqual(b.classifiche("anna")["io"]["ascolti"], 2)
        b.pulisci()
        b.salva()
        with open(self.file, encoding="utf-8") as f:
            self.assertNotIn(vecchio, f.read())
        # file rovinato: si mette da parte invece di sovrascriverlo con un archivio vuoto
        with open(self.file, "w") as f:
            f.write("{rotto")
        r = self.nuovo()
        self.assertEqual(r.classifiche("anna")["io"]["ascolti"], 0)
        self.assertTrue(os.path.exists(self.file + ".rotto"))

    def test_scritture_vicine_insieme(self):
        with unittest.mock.patch.object(self.m, "ASCOLTATI_SALVA", 0.3):
            self.senti("anna", 1)
            self.senti("anna", 2)   # subito dopo: va su disco poco dopo, con una scrittura sola
            def leggi():
                with open(self.file, encoding="utf-8") as f:
                    return f.read()
            self.assertIn(BRANI_FINTI[1], leggi())
            self.assertTrue(aspetta(lambda: BRANI_FINTI[2] in leggi(), 5))

    def test_casa_conta_come_samuele(self):
        m = self.m
        with unittest.mock.patch.object(m, "ACC", m.Accesso(os.path.join(self.base, "accesso.json"))), \
                unittest.mock.patch.object(m, "PERS", m.Persone(os.path.join(self.base, "persone.json"))), \
                unittest.mock.patch.object(m, "ASCOLTATI", self.a):
            def casa(metodo, resto, corpo=None):
                h = FintaRisposta("192.168.1.20")
                self.assertFalse(m.controlla_accesso(h))
                self.assertEqual(h._chi["ruolo"], "casa")
                m._ascoltati(h, metodo, resto, corpo or {})
                return h.codice, h.risposta()
            self.assertEqual(casa("POST", [], {"ascolti": [{"brano": BRANI_FINTI[1]}]}), (200, {"contati": 1, "scartati": 0}))
            self.assertEqual(self.a.classifiche("p")["io"]["ascolti"], 1)
            st, j = casa("GET", [])
            self.assertEqual((st, j["io"]["nome"], j["io"]["cambia"]), (200, "Samuele", False))
            # dalla rete di casa non si cambia niente degli ascolti di Samuele
            for metodo, resto in (("POST", ["condividi"]), ("DELETE", [])):
                with self.assertRaises(m.ErroreExtra) as e:
                    casa(metodo, resto, {"si": True})
                self.assertEqual(e.exception.codice, 403)
            self.assertEqual(self.a.classifiche("p")["io"], {"condivido": False, "ascolti": 1, "nome": "Samuele"})


class TestAscoltatiServer(unittest.TestCase):
    """Le rotte api/extra/ascoltati sul server di prova: invitati, Samuele, revoca, cancellazione, ascolti fatti senza rete."""

    ORIGINE = "https://mac.esempio.ts.net:10000"

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-ascoltati-server-")
        cls.c = prepara_cartelle(cls.base)
        for i in range(1, 9):
            with open(os.path.join(cls.c["musica"], "Artista %d - Brano %d.mp3" % (i, i)), "wb") as f:
                f.write(b"\0" * 2000)
        cls.s = Server(cls.base, cls.c, ["--pubblico", cls.ORIGINE]).avvia()
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_ascoltati_server", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cat = aspetta(lambda: (lambda j: j if len(j["brani"]) == 8 else None)(cls.s.json("GET", "/api/musica/catalogo")))
        cls.b = {int(x["title"].split()[-1]): x["id"] for x in cat["brani"]}
        cls.ip = 10

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def invitato(self, nome):
        """(persona, biscotto) di una persona invitata entrata dal suo link."""
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        TestAscoltatiServer.ip += 1
        st, h, b = richiesta(self.s.porta, "POST", "/accesso/invito/" + codice, b"", intest=dict(
            FUNNEL, **{"X-Forwarded-For": "203.0.113.%d" % self.ip, "Origin": self.ORIGINE,
                       "Content-Type": "application/x-www-form-urlencoded"}))
        self.assertEqual(st, 200, b[:200])
        v = [x for x in h.get_all("Set-Cookie") if x.startswith("am_accesso=")][0].split(";")[0].split("=", 1)[1]
        return a["id"], v

    def da(self, v, metodo, percorso, corpo=None, origine=None):
        st, h, b = richiesta(self.s.porta, metodo, percorso, corpo, intest=dict(
            FUNNEL, **{"Cookie": "am_accesso=" + v, "Origin": origine or self.ORIGINE}))
        return st, (json.loads(b.decode("utf-8")) if b else None)

    def samuele(self, metodo, percorso, corpo=None, codice=200):
        return self.s.json(metodo, percorso, corpo, codice)

    def voci(self, n, fa=0, volte=1):
        return {"ascolti": [{"brano": self.b[n], "giorno": self.m._asc_giorno(fa)}] * volte}

    def sett(self, j, n, quale="settimana"):
        return [x["ascolti"] for x in j[quale] if x["brano"] == self.b[n]]

    def test_9_miei_ascolti_di_tutti_i_dispositivi(self):
        """GET ascoltati/miei: i propri ascolti brano per brano, da tutti i dispositivi (Replay e «I più ascoltati»
        uguali dappertutto); quelli degli altri no."""
        pid, v = self.invitato("Dora")
        _, altro = self.invitato("Elio")
        self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati", self.voci(2, volte=2))[0], 200)   # dal telefono
        self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati", self.voci(3, fa=1))[0], 200)      # dall'iPad, ieri
        self.assertEqual(self.da(altro, "POST", "/api/extra/ascoltati", self.voci(4))[0], 200)
        st, j = self.da(v, "GET", "/api/extra/ascoltati/miei")
        self.assertEqual(st, 200)
        self.assertEqual(j["brani"], {self.b[2]: [2, self.m._asc_giorno(0)], self.b[3]: [1, self.m._asc_giorno(1)]})
        self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati/miei", {})[0], 403)   # solo leggerli
        self.samuele("POST", "/api/extra/ascoltati/miei", {}, codice=405)

    def test_1_invitati_e_samuele(self):
        tre = [self.invitato(n) for n in ("Anna", "Bruno", "Carla")]
        for _, v in tre:
            self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati", self.voci(1)), (200, {"contati": 1, "scartati": 0}))
            # ascolti fatti senza rete due giorni fa, arrivati adesso: contano in quel giorno; più vecchi no (le
            # classifiche e i consigli non si riempiono di giorni passati)
            self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati", self.voci(6, fa=2)), (200, {"contati": 1, "scartati": 0}))
            self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati", self.voci(7, fa=3)), (200, {"contati": 0, "scartati": 1}))
        self.assertEqual(self.samuele("POST", "/api/extra/ascoltati", {"brano": self.b[1]}), {"contati": 1, "scartati": 0})
        st, j = self.da(tre[0][1], "GET", "/api/extra/ascoltati")
        self.assertEqual(st, 200)
        self.assertEqual([(x["brano"], x["titolo"], x["artista"], x["ascolti"]) for x in j["settimana"]],
                         [(self.b[1], "Brano 1", "Artista 1", 4), (self.b[6], "Brano 6", "Artista 6", 3)])
        self.assertEqual((self.sett(j, 6), self.sett(j, 6, "mese"), self.sett(j, 7, "mese")), ([3], [3], []))
        self.assertEqual(j["io"], {"condivido": False, "ascolti": 2, "nome": "Anna", "cambia": True})
        # Samuele vede le stesse classifiche di tutti e, di una persona, niente (anche se lo chiede)
        sam = self.samuele("GET", "/api/extra/ascoltati?persona=" + tre[0][0])
        self.assertEqual((sam["settimana"], sam["mese"]), (j["settimana"], j["mese"]))
        self.assertEqual(sam["io"], {"condivido": False, "ascolti": 1, "nome": "Samuele", "cambia": True})
        self.assertNotIn("ascolt", json.dumps(self.samuele("GET", "/api/extra/gestione/persone")))

    def test_2_rotte_permesse_agli_invitati(self):
        pid, v = self.invitato("Elisa")
        for metodo, p, corpo in (("GET", "/api/extra/ascoltati", None), ("POST", "/api/extra/ascoltati", {"ascolti": []}),
                                 ("HEAD", "/api/extra/ascoltati", None),
                                 ("GET", "/api/extra/ascoltati/anche/" + self.b[2], None),
                                 ("POST", "/api/extra/ascoltati/condividi", {"si": False}),
                                 ("DELETE", "/api/extra/ascoltati", None), ("GET", "/musica/api/extra/ascoltati", None)):
            st, j = self.da(v, metodo, p, corpo)
            self.assertEqual(st, 200, (metodo, p, j))
        for p in ("/api/extra/ascoltatix", "/api/extra/ascoltati/anche/x/y", "/api/extra/ascoltati/tutti"):
            self.assertEqual(self.da(v, "GET", p)[0], 403, p)
        self.assertEqual(self.da(v, "GET", "/api/extra/ascoltati/anche/nonvalido")[0], 400)
        self.assertEqual(self.samuele("GET", "/api/extra/ascoltati/tutti", codice=404)["errore"][:9], "Richiesta")
        # le scritture solo dall'app, come le altre
        self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati/condividi", {"si": True}, origine="https://altro.example")[0], 403)
        self.assertEqual(self.da(v, "DELETE", "/api/extra/ascoltati", origine="https://altro.example")[0], 403)
        self.assertEqual(self.da(v, "POST", "/api/extra/ascoltati", {"ascolti": [{}] * 501})[0], 413)

    def test_3_condivisione_nomi_e_revoca(self):
        (gina, vg), (ugo, vu), (lia, vl) = (self.invitato(n) for n in ("<b>Gina</b>", "Ugo", "Lia"))
        for v in (vg, vu, vl):
            self.da(v, "POST", "/api/extra/ascoltati", self.voci(3))
        self.samuele("POST", "/api/extra/ascoltati", self.voci(3))
        self.assertEqual(self.sett(self.samuele("GET", "/api/extra/ascoltati"), 3), [4])
        self.assertEqual(self.da(vg, "POST", "/api/extra/ascoltati/condividi", {"si": True}), (200, {"condivido": True}))
        st, j = self.da(vu, "GET", "/api/extra/ascoltati")
        self.assertEqual([(x["nome"], [y["brano"] for y in x["brani"]]) for x in j["condivisi"]], [("<b>Gina</b>", [self.b[3]])])
        self.assertEqual([x["nome"] for x in self.samuele("GET", "/api/extra/ascoltati")["condivisi"]], ["<b>Gina</b>"])
        self.assertEqual(self.da(vg, "POST", "/api/extra/ascoltati/condividi", {"si": False}), (200, {"condivido": False}))
        self.assertEqual(self.da(vu, "GET", "/api/extra/ascoltati")[1]["condivisi"], [])
        # una persona revocata esce dalle classifiche
        self.assertTrue(self.pers.revoca_persona(lia))
        self.assertEqual(self.sett(self.samuele("GET", "/api/extra/ascoltati"), 3), [3])
        self.assertTrue(self.pers.revoca_persona(ugo))
        self.assertEqual(self.sett(self.samuele("GET", "/api/extra/ascoltati"), 3), [])
        self.assertEqual(self.da(vl, "GET", "/api/extra/ascoltati")[0], 401)

    def test_4_anche_e_per_te(self):
        tre = [self.invitato(n) for n in ("Olga", "Piero", "Rita")]
        for _, v in tre:
            self.da(v, "POST", "/api/extra/ascoltati", {"ascolti": self.voci(4)["ascolti"] + self.voci(5)["ascolti"]})
        pid, v = self.invitato("Sara")
        self.da(v, "POST", "/api/extra/ascoltati", self.voci(4))
        st, j = self.da(v, "GET", "/api/extra/ascoltati/anche/" + self.b[4])
        self.assertEqual((st, [x["brano"] for x in j["brani"]]), (200, [self.b[5]]))
        st, j = self.da(v, "GET", "/api/extra/ascoltati")
        self.assertEqual([(x["brano"], x["da"]) for x in j["per_te"]], [(self.b[5], None)])

    def test_5_cancella_i_miei(self):
        pid, v = self.invitato("Teo")
        self.da(v, "POST", "/api/extra/ascoltati", self.voci(7, volte=2))
        self.assertEqual(self.da(v, "GET", "/api/extra/ascoltati")[1]["io"]["ascolti"], 2)
        self.assertEqual(self.da(v, "DELETE", "/api/extra/ascoltati"), (200, {"ok": True, "cancellati": 2}))
        self.assertEqual(self.da(v, "GET", "/api/extra/ascoltati")[1]["io"]["ascolti"], 0)
        with open(os.path.join(self.c["cache"], "ascoltati.json"), encoding="utf-8") as f:
            self.assertNotIn(pid, f.read())
        self.assertEqual(os.stat(os.path.join(self.c["cache"], "ascoltati.json")).st_mode & 0o777, 0o600)
        # anche Samuele i suoi
        self.assertGreater(self.samuele("DELETE", "/api/extra/ascoltati")["cancellati"], 0)
        self.assertEqual(self.samuele("GET", "/api/extra/ascoltati")["io"]["ascolti"], 0)


# ----- Gestione → Rete: Tailscale sul Mac mini (sempre con il tailscale finto) -----

class TestRete(unittest.TestCase):
    """Gestione → Rete: stato di Tailscale, Funnel e uscita da casa, solo per Samuele; il campo «via» di api/extra/io."""

    SAMUELE_TS = {"X-Forwarded-For": "100.100.1.2", "Tailscale-User-Login": "samuele@example.com"}
    ALTRO_TS = {"X-Forwarded-For": "100.100.1.9", "Tailscale-User-Login": "anna@example.com"}   # rete Tailscale, non Samuele: «casa»
    RETE = "/api/extra/gestione/rete"

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-rete-")
        cls.c = prepara_cartelle(cls.base)
        with open(os.path.join(cls.c["app"], "x", "rete.html"), "w", encoding="utf-8") as f:
            f.write("<!doctype html><title>Rete e VPN</title>")
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_PROPRIETARI": "samuele@example.com"}):
            cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac-mini.tail1234.ts.net:10000"]).avvia()
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_rete", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def setUp(self):
        self.stato({})   # ogni prova parte con Tailscale collegato, senza Funnel e senza uscita da casa
        self.chiamate()

    def stato(self, st):
        with open(os.path.join(self.c["finto"], "tailscale-stato.json"), "w") as f:
            json.dump(st, f)

    def chiamate(self):
        """I comandi arrivati al tailscale finto dall'ultima volta (poi l'elenco riparte da zero)."""
        p = os.path.join(self.c["finto"], "tailscale.log")
        try:
            with open(p) as f:
                righe = [json.loads(x) for x in f if x.strip()]
            os.unlink(p)
        except OSError:
            righe = []
        return righe

    def samuele(self, metodo, p, corpo=None, codice=200, intest=None):
        return self.s.json(metodo, p, corpo, codice, intest=intest)

    def invitato(self, nome):
        a = self.pers.crea(nome)
        did = self.pers.usa_invito(self.pers.invito(a["id"])[0], "iphone")
        # da Internet con il nome di --pubblico di questo server (un altro nome *.ts.net non è di Atlante: 421)
        return dict(FUNNEL, Cookie="am_accesso=" + self.pers.biscotto(did), Host="mac-mini.tail1234.ts.net:10000",
                    **{"X-Forwarded-Host": "mac-mini.tail1234.ts.net:10000"})

    def test_1_stato(self):
        import calendar
        j = self.samuele("GET", self.RETE)
        self.assertTrue(j["installato"])
        self.assertTrue(j["collegato"])
        self.assertEqual((j["nome"], j["dns"], j["indirizzo"], j["rete"], j["errore"]),
                         ("mac-mini", "mac-mini.tail1234.ts.net", "100.100.1.1", "tail1234.ts.net", ""))
        self.assertEqual([(d["nome"], d["sistema"], d["online"], d["indirizzo"]) for d in j["dispositivi"]],
                         [("iphone-di-samuele", "iOS", True, "100.100.1.2"), ("macbook", "macOS", False, "100.100.1.3")])
        self.assertIsNone(j["dispositivi"][0]["visto"])   # «0001-01-01»: online adesso
        self.assertEqual(j["dispositivi"][1]["visto"], calendar.timegm((2026, 10, 26, 18, 30, 0)))
        f = j["funnel"]
        self.assertEqual((f["acceso"], f["porta"], f["porte"]), (False, None, [443, 8443, 10000]))
        # la porta predefinita è quella dell'indirizzo pubblico dei link d'invito, l'indirizzo è questo server
        self.assertEqual(f["predefiniti"], {"porta": 10000, "destino": "http://127.0.0.1:%d" % self.s.porta})
        self.assertEqual(j["uscita"], {"annunciata": False, "approvata": False})
        self.assertEqual(j["questo"], "casa")   # il Mac stesso
        # solo comandi che leggono
        self.assertEqual(sorted(map(tuple, self.chiamate())),
                         [("debug", "prefs"), ("funnel", "status", "--json"), ("status", "--json")])

    def test_2_funnel_acceso_e_spento(self):
        j = self.samuele("POST", self.RETE + "/funnel", {"acceso": True})
        self.assertEqual((j["funnel"]["acceso"], j["funnel"]["porta"], j["funnel"]["indirizzo"]),
                         (True, 10000, "https://mac-mini.tail1234.ts.net:10000/"))
        self.assertIn(["funnel", "--bg", "--https=10000", "http://127.0.0.1:%d" % self.s.porta], self.chiamate())
        self.assertTrue(aspetta(lambda: "Funnel acceso" in self.s.leggi_log(), 5), self.s.leggi_log())
        self.assertTrue(self.samuele("GET", self.RETE)["funnel"]["acceso"])
        self.chiamate()
        j = self.samuele("POST", self.RETE + "/funnel", {"acceso": False})
        self.assertFalse(j["funnel"]["acceso"])
        self.assertIn(["funnel", "--https=10000", "off"], self.chiamate())
        self.assertTrue(aspetta(lambda: "Funnel spento" in self.s.leggi_log(), 5))
        # già spento: nessun comando che cambia qualcosa
        self.samuele("POST", self.RETE + "/funnel", {"acceso": False})
        self.assertFalse([c for c in self.chiamate() if "off" in c or "--bg" in c])

    def test_3_porta_e_indirizzo_scelti(self):
        j = self.samuele("POST", self.RETE + "/funnel", {"acceso": True, "porta": 8443, "destino": "http://localhost:%d/" % self.s.porta})
        self.assertEqual((j["funnel"]["acceso"], j["funnel"]["porta"]), (True, 8443))
        self.assertIn(["funnel", "--bg", "--https=8443", "http://127.0.0.1:%d" % self.s.porta], self.chiamate())
        # acceso: per cambiare porta prima si spegne
        st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/funnel", {"acceso": True, "porta": 10000})
        self.assertEqual(st, 409, b)
        self.assertFalse([c for c in self.chiamate() if "--bg" in c])
        # si spegne la porta dove è acceso, e la scelta resta per la prossima volta
        self.samuele("POST", self.RETE + "/funnel", {"acceso": False})
        self.assertIn(["funnel", "--https=8443", "off"], self.chiamate())
        self.assertEqual(self.samuele("GET", self.RETE)["funnel"]["predefiniti"]["porta"], 8443)
        self.samuele("POST", self.RETE + "/funnel", {"acceso": True, "porta": 10000})
        self.samuele("POST", self.RETE + "/funnel", {"acceso": False})
        self.chiamate()
        # nessun testo dell'utente arriva al comando: porte e indirizzi solo tra quelli permessi
        for corpo in ({"acceso": True, "porta": 1234}, {"acceso": True, "porta": "10000; ls"}, {"acceso": True, "porta": True},
                      {"acceso": True, "destino": "http://127.0.0.1:8790/;rm -rf ~"}, {"acceso": True, "destino": "http://192.168.1.5:80"},
                      {"acceso": True, "destino": "http://127.0.0.1:70000"}, {"acceso": True, "destino": "file:///etc/passwd"},
                      {"acceso": True, "destino": "http://utente@127.0.0.1:8790"}, {"acceso": True, "destino": 8790},
                      {"acceso": "sì"}, {}):
            st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/funnel", corpo)
            self.assertEqual(st, 400, (corpo, b))
        self.assertEqual(self.chiamate(), [])

    def test_4_porta_della_rete_tailscale_non_si_tocca(self):
        # tailscale serve --bg 8790: l'indirizzo dell'app nella rete Tailscale (porta 443) non diventa pubblico per sbaglio
        self.stato({"serve": {"TCP": {"443": {"HTTPS": True}},
                              "Web": {"mac-mini.tail1234.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8790"}}}}}})
        j = self.samuele("GET", self.RETE)
        self.assertEqual(j["serve"], [{"porta": 443, "indirizzo": "https://mac-mini.tail1234.ts.net/",
                                       "destino": "http://127.0.0.1:8790", "funnel": False}])
        self.chiamate()
        st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/funnel", {"acceso": True, "porta": 443})
        self.assertEqual(st, 409)
        self.assertIn("443", json.loads(b.decode("utf-8"))["errore"])
        self.assertFalse([c for c in self.chiamate() if "--bg" in c])

    def test_5_funnel_non_permesso(self):
        self.stato({"funnel_vietato": True})
        st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/funnel", {"acceso": True})
        self.assertEqual(st, 409, b)
        j = json.loads(b.decode("utf-8"))
        self.assertTrue(j["pannello"])
        self.assertIn("pannello di Tailscale", j["errore"])
        self.assertIn("Funnel is not enabled", j["dettaglio"])
        self.assertEqual(j["link"], "https://login.tailscale.com/f/funnel?node=nFINTO123")
        self.assertFalse(j["rete"]["funnel"]["acceso"])
        self.assertTrue(aspetta(lambda: "Funnel non acceso" in self.s.leggi_log(), 5))

    def test_6_uscita_da_casa(self):
        j = self.samuele("POST", self.RETE + "/uscita", {"acceso": True})
        self.assertEqual(j["uscita"], {"annunciata": True, "approvata": False})   # la prima volta va approvata nel pannello
        self.assertIn(["set", "--advertise-exit-node=true"], self.chiamate())
        self.assertTrue(aspetta(lambda: "Uscita da casa accesa" in self.s.leggi_log(), 5))
        self.stato({"uscita": True, "approvata": True})
        self.assertEqual(self.samuele("GET", self.RETE)["uscita"], {"annunciata": True, "approvata": True})
        j = self.samuele("POST", self.RETE + "/uscita", {"acceso": False})
        self.assertEqual(j["uscita"]["annunciata"], False)
        self.assertIn(["set", "--advertise-exit-node=false"], self.chiamate())
        self.assertTrue(aspetta(lambda: "Uscita da casa spenta" in self.s.leggi_log(), 5))
        st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/uscita", {"acceso": 1})
        self.assertEqual(st, 400)

    def test_7_solo_samuele(self):
        ospite = self.invitato("Ospite della rete")
        for metodo, p, corpo in (("GET", self.RETE, None), ("POST", self.RETE + "/funnel", {"acceso": True}),
                                 ("POST", self.RETE + "/uscita", {"acceso": True})):
            st, h, b = richiesta(self.s.porta, metodo, p, corpo, intest=ospite)
            self.assertEqual((st, json.loads(b.decode("utf-8"))["errore"]), (403, "Non disponibile per gli invitati"), p)
            st, h, b = richiesta(self.s.porta, metodo, p, corpo, intest=self.ALTRO_TS)
            self.assertEqual((st, json.loads(b.decode("utf-8"))["errore"]), (403, "Solo Samuele può usare la Gestione"), p)
            if metodo == "POST":   # Samuele, ma la richiesta parte da un altro sito aperto nel browser
                st, h, b = richiesta(self.s.porta, metodo, p, corpo, intest={"Origin": "https://altro.example"})
                self.assertEqual(st, 403, p)
        self.assertEqual(self.chiamate(), [])   # tailscale non è stato neanche chiamato
        self.assertEqual(self.samuele("GET", self.RETE, intest=self.SAMUELE_TS)["questo"], "tailscale")
        # la guida per il telefono la vedono tutti, anche gli invitati (spiega che a loro non serve)
        self.assertEqual(richiesta(self.s.porta, "GET", "/x/rete.html", intest=ospite)[0], 200)
        self.assertEqual(richiesta(self.s.porta, "GET", "/x/rete.html", intest=self.ALTRO_TS)[0], 200)

    def test_8_tailscale_spento_sul_mac(self):
        self.stato({"spento": True})
        j = self.samuele("GET", self.RETE)
        self.assertEqual((j["installato"], j["collegato"]), (True, False))
        self.assertIn("failed to connect", j["errore"])
        st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/funnel", {"acceso": True})
        self.assertEqual(st, 409)
        self.assertIn("failed to connect", json.loads(b.decode("utf-8"))["dettaglio"])
        # per spegnere, se Tailscale non risponde si prova comunque sulla porta scelta (e si dice com'è andata)
        self.chiamate()
        st, h, b = richiesta(self.s.porta, "POST", self.RETE + "/funnel", {"acceso": False})
        self.assertEqual(st, 409)
        self.assertIn(["funnel", "--https=10000", "off"], self.chiamate())
        # Tailscale collegato e niente Funnel: spegnere non chiama niente
        self.stato({})
        self.samuele("POST", self.RETE + "/funnel", {"acceso": False})
        self.assertFalse([c for c in self.chiamate() if "off" in c])

    def test_9_da_dove_arriva(self):
        self.assertEqual(self.samuele("GET", "/api/extra/io")["via"], "casa")
        self.assertEqual(self.samuele("GET", "/api/extra/io", intest=self.SAMUELE_TS)["via"], "tailscale")
        io = self.samuele("GET", "/api/extra/io", intest=self.ALTRO_TS)
        self.assertEqual((io["ruolo"], io["via"]), ("casa", "tailscale"))
        io = self.samuele("GET", "/api/extra/io", intest=self.invitato("Ospite di passaggio"))
        self.assertEqual((io["ruolo"], io["via"]), ("invitato", "internet"))

    def test_9b_richieste_sbagliate(self):
        self.assertEqual(richiesta(self.s.porta, "GET", self.RETE + "/funnel")[0], 405)
        self.assertEqual(richiesta(self.s.porta, "DELETE", self.RETE)[0], 405)
        self.assertEqual(richiesta(self.s.porta, "POST", self.RETE, {})[0], 405)
        self.assertEqual(richiesta(self.s.porta, "GET", self.RETE + "/altro")[0], 404)
        self.assertEqual(self.chiamate(), [])


class TestReteInterna(unittest.TestCase):
    """Le parti di Gestione → Rete senza server: da dove arriva una richiesta, lettura delle risposte di tailscale,
    tempo massimo dei comandi. Il tailscale vero non si chiama mai: il programma è sempre quello finto (o nessuno)."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_rete_interna", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.base = tempfile.mkdtemp(prefix="atlante-rete-interna-")
        cls.finto = os.path.join(cls.base, "tailscale")
        with open(cls.finto, "w", encoding="utf-8") as f:
            f.write("#!%s\n%s" % (sys.executable, FINTO_TAILSCALE))
        os.chmod(cls.finto, 0o755)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.base, ignore_errors=True)

    def con_finto(self, prog):
        return unittest.mock.patch.object(self.m, "_tailscale_programma", return_value=prog)

    def test_via(self):
        for ip, intest, via in (("127.0.0.1", {}, "casa"), ("::1", {}, "casa"), ("192.168.1.20", {}, "casa"),
                                ("100.100.1.2", {}, "tailscale"), ("8.8.8.8", {}, "internet"),
                                ("127.0.0.1", FUNNEL, "internet"),
                                ("127.0.0.1", {"X-Forwarded-For": "100.64.0.1"}, "tailscale"),
                                ("127.0.0.1", {"X-Forwarded-For": "fd7a:115c:a1e0::5"}, "tailscale"),
                                ("127.0.0.1", {"X-Forwarded-For": "203.0.113.5, 100.64.0.1", "Tailscale-User-Login": "s@e.com"}, "tailscale"),
                                ("127.0.0.1", {"X-Forwarded-For": "100.64.0.1, 203.0.113.5"}, "internet"),
                                ("192.168.1.3", {"X-Forwarded-For": "100.64.0.1"}, "internet")):
            self.assertEqual(self.m._via(FintaRichiesta(ip, intest)), via, (ip, intest))

    def test_ore_di_tailscale(self):
        import calendar
        t = calendar.timegm((2026, 10, 26, 18, 30, 0))
        self.assertEqual(self.m._rete_ora("2026-10-26T18:30:00.123456789Z"), t)
        self.assertEqual(self.m._rete_ora("2026-10-26T20:30:00+02:00"), t)
        for x in ("0001-01-01T00:00:00Z", "", None, "ieri", 5):
            self.assertIsNone(self.m._rete_ora(x), x)

    def test_serve_e_funnel_letti(self):
        conf = {"TCP": {"443": {"HTTPS": True}, "10000": {"HTTPS": True}},
                "Web": {"mac.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8790"}}},
                        "mac.ts.net:10000": {"Handlers": {"/": {"Proxy": "http://localhost:8790"}}}},
                "AllowFunnel": {"mac.ts.net:10000": True},
                "Foreground": {"sessione": {"Web": {"mac.ts.net:8443": {"Handlers": {"/doc": {"Path": "/Users/x/doc"}}}},
                                            "AllowFunnel": {"mac.ts.net:8443": True}}}}
        self.assertEqual(self.m._rete_serve(conf), [
            {"porta": 443, "indirizzo": "https://mac.ts.net/", "destino": "http://127.0.0.1:8790", "funnel": False},
            {"porta": 8443, "indirizzo": "https://mac.ts.net:8443/", "destino": "/Users/x/doc", "funnel": True},
            {"porta": 10000, "indirizzo": "https://mac.ts.net:10000/", "destino": "http://localhost:8790", "funnel": True}])
        for strano in ({}, None, [], {"Web": []}, {"Web": {"senza-porta": {}}}, {"Web": {"x:1": {"Handlers": []}}}):
            self.assertIsInstance(self.m._rete_serve(strano), list)
        self.assertEqual([self.m._rete_porta_locale(x) for x in ("http://127.0.0.1:8790", "http://localhost:8790/", "http://[::1]:9",
                                                                  "https://127.0.0.1:8790", "http://127.0.0.1", "http://10.0.0.1:8790",
                                                                  "http://127.0.0.1:8790/x", "http://127.0.0.1:8790?a")],
                         [8790, 8790, 9, None, None, None, None, None])

    def test_senza_tailscale(self):
        with self.con_finto(None):
            r = self.m._rete_stato(8790, "casa")
            self.assertEqual((r["installato"], r["collegato"]), (False, False))
            self.assertIn("non è installato", r["errore"])
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.m._tailscale(["status", "--json"], 5)
            self.assertEqual(e.exception.codice, 503)

    def test_tempo_massimo(self):
        # Funnel non permesso: il tailscale vero scrive il link del pannello e aspetta che Samuele lo abiliti
        finto = os.path.join(self.base, "finto")
        os.makedirs(finto, exist_ok=True)
        with open(os.path.join(finto, "tailscale-stato.json"), "w") as f:
            json.dump({"funnel_vietato": True, "attesa": True}, f)
        with self.con_finto(self.finto), unittest.mock.patch.dict(os.environ, {"FINTO_DIR": finto}), \
                unittest.mock.patch.object(self.m, "TEMPO_TAILSCALE_CAMBIO", 1), \
                unittest.mock.patch.dict(self.m.CONF, {"cache": os.path.join(self.base, "cache")}):
            t = time.time()
            with self.assertRaises(self.m.RifiutoTailscale) as e:
                self.m._rete_funnel(True, None, None, 8790)
            self.assertLess(time.time() - t, 15)
        self.assertEqual(e.exception.link, "https://login.tailscale.com/f/funnel?node=nFINTO123")
        self.assertTrue(e.exception.pannello)
        self.assertFalse(os.path.exists(os.path.join(self.base, "cache", "rete.json")))   # niente salvato se non è acceso


# ----- caricamenti, «Da controllare», film sul Cloud e contenuti (Gestione, parte 2) -----

ORIGINE_APP = "https://mac.esempio.ts.net:10000"
PNG = b"\x89PNG\r\n\x1a\n" + bytes(64)   # quanto basta perché il Mac la riconosca come immagine


class ProvaCaricamenti:
    """Server di prova con un invitato che entra dal suo link (come TestAccesso) e richieste da lui e da Samuele."""
    OPZIONI = ["--spazio-min-gb", "0", "--limite-giorno-gb", "1"]

    @classmethod
    def prepara(cls, prefisso):
        cls.base = tempfile.mkdtemp(prefix=prefisso)
        cls.c = prepara_cartelle(cls.base)
        with open(os.path.join(cls.c["musica"], "Eminem - Without Me.mp3"), "wb") as f:   # già nella libreria
            f.write(mp3_finto("Without Me", "Eminem", "The Eminem Show"))
        cls.s = Server(cls.base, cls.c, ["--pubblico", ORIGINE_APP] + cls.OPZIONI).avvia()
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_" + prefisso.strip("-"), SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cls.ip = 10

    @classmethod
    def chiudi(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def invitato(self, nome):
        """(persona, biscotto) di una persona invitata, entrata dal suo link da Internet."""
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        type(self).ip += 1
        st, h, b = richiesta(self.s.porta, "POST", "/accesso/invito/" + codice, b"",
                             intest=dict(FUNNEL, **{"X-Forwarded-For": "203.0.113.%d" % self.ip, "Origin": ORIGINE_APP,
                                                    "Content-Type": "application/x-www-form-urlencoded"}))
        self.assertEqual(st, 200, b[:300])
        v = [x for x in h.get_all("Set-Cookie") if x.startswith("am_accesso=o.")][0]
        return a["id"], v.split(";")[0].split("=", 1)[1]

    def da(self, biscotto, metodo, p, corpo=None, intest=None):
        """Richiesta: dall'invitato (con il suo biscotto, da Internet) o da Samuele (biscotto None: dal Mac)."""
        h = dict(FUNNEL, **{"Cookie": "am_accesso=" + biscotto, "Origin": ORIGINE_APP}) if biscotto else {}
        h.update(intest or {})
        return richiesta(self.s.porta, metodo, p, corpo, intest=h)

    def j(self, biscotto, metodo, p, corpo=None, codice=200, intest=None):
        st, h, b = self.da(biscotto, metodo, p, corpo, intest)
        if codice is not None:
            self.assertEqual(st, codice, (metodo, p, b[:300]))
        return json.loads(b.decode("utf-8")) if b else None

    def pezzo(self, biscotto, id_, da, dati, codice=200):
        return self.j(biscotto, "PUT", "/api/extra/caricamenti/%s?da=%d" % (id_, da), dati, codice,
                      {"Content-Type": "application/octet-stream"})

    def carica(self, biscotto, nome, dati, pezzi=2, modificato=1700000000000):
        s = self.j(biscotto, "POST", "/api/extra/caricamenti", {"tipo": "brano", "nome": nome, "dimensione": len(dati),
                                                                "modificato": modificato})
        passo = -(-len(dati) // pezzi)
        for da in range(s["ricevuti"], len(dati), passo):
            s = self.pezzo(biscotto, s["id"], da, dati[da:da + passo])
        return s

    def catalogo(self):
        return self.j(None, "GET", "/api/musica/catalogo")

    def controllo(self):
        return {x["id"]: x for x in self.j(None, "GET", "/api/extra/gestione/controllo")["brani"]}

    def miei(self, biscotto):
        return self.j(biscotto, "GET", "/api/extra/caricamenti")


class TestCaricamenti(ProvaCaricamenti, unittest.TestCase):
    """Brani caricati dal telefono, «Da controllare», «Cerca e scarica» degli invitati, film sul Cloud, contenuti."""

    @classmethod
    def setUpClass(cls):
        cls.prepara("atlante-carica-")

    @classmethod
    def tearDownClass(cls):
        cls.chiudi()

    def test_1_brano_caricato_controllato_e_approvato(self):
        pid, v = self.invitato("Anna")
        dati = mp3_finto("Lose Yourself", "Eminem", "8 Mile")
        s = self.j(v, "POST", "/api/extra/caricamenti", {"tipo": "brano", "nome": "lose.mp3", "dimensione": len(dati),
                                                         "modificato": 1700000000000})
        self.assertEqual((s["ricevuti"], s["stato"], s["pezzo"]), (0, "in arrivo", 8 * 1024 * 1024))
        meta = len(dati) // 2
        self.assertEqual(self.pezzo(v, s["id"], 0, dati[:meta])["ricevuti"], meta)
        s = self.pezzo(v, s["id"], meta, dati[meta:])
        self.assertEqual((s["stato"], s["ricevuti"]), ("fatto", len(dati)), s)
        eid = s["elemento"]
        # ffprobe ha controllato il file vero
        with open(os.path.join(self.c["finto"], "ffprobe.log"), encoding="utf-8") as f:
            self.assertIn("-show_streams", f.read())
        mie = {x["id"]: x for x in self.miei(v)["brani"]}
        self.assertEqual((mie[eid]["stato"], mie[eid]["titolo"], mie[eid]["origine"]), ("attesa", "Lose Yourself", "caricato"))
        # finché non è approvato non è nella libreria di nessuno
        self.assertNotIn("Lose Yourself", [b["title"] for b in self.catalogo()["brani"]])
        # Samuele lo vede in Gestione → Da controllare: chi, quando, i tag letti dal file; una scheda accanto al file
        x = self.controllo()[eid]
        self.assertEqual((x["chi_nome"], x["origine"], x["tag"]), ("Anna", "caricato", {"titolo": "Lose Yourself",
                                                                                      "artista": "Eminem", "album": "8 Mile"}))
        self.assertEqual(x["doppioni"], [])
        with open(os.path.join(self.c["controllo"], eid + ".json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["chi_nome"], "Anna")
        self.assertEqual(self.da(None, "GET", "/api/extra/gestione/controllo/%s/file" % eid)[2], dati)   # ascolto
        st, h, b = self.da(None, "GET", "/api/extra/gestione/controllo/%s/file" % eid, intest={"Range": "bytes=0-2"})
        self.assertEqual((st, b), (206, b"ID3"))
        # correzione e copertina nuova, poi Approva: un file nuovo nella cartella della musica scaricata con i tag giusti
        self.j(None, "POST", "/api/extra/gestione/controllo/" + eid, {"titolo": "Lose Yourself (Live)", "album": "Curtain Call"})
        self.j(None, "PUT", "/api/extra/gestione/controllo/%s/copertina" % eid, PNG, intest={"Content-Type": "image/png"})
        self.j(None, "PUT", "/api/extra/gestione/controllo/%s/copertina" % eid, b"non un'immagine", 400,
               intest={"Content-Type": "image/png"})
        r = self.j(None, "POST", "/api/extra/gestione/controllo/%s/approva" % eid, {})
        self.assertEqual(r["nome"], "Eminem - Lose Yourself (Live).mp3")
        self.assertTrue(os.path.isfile(os.path.join(self.c["scaricati"], r["nome"])))
        with open(os.path.join(self.c["finto"], "ffmpeg.log"), encoding="utf-8") as f:
            ff = json.loads(f.read().strip().splitlines()[-1])
        self.assertEqual((ff["tag"]["title"], ff["tag"]["artist"], ff["tag"]["album"]),
                         ("Lose Yourself (Live)", "Eminem", "Curtain Call"))
        self.assertEqual(ff["args"][ff["args"].index("-c:a") + 1], "copy")   # un MP3 resta l'MP3 di prima: niente perdita
        self.assertEqual(len([a for a in ff["args"] if a == "-i"]), 2)       # con la copertina nuova
        b = [x for x in self.catalogo()["brani"] if x["id"] == r["brano"]]
        self.assertEqual([(x["title"], x["artist"], x["album"]) for x in b], [("Lose Yourself (Live)", "Eminem", "Curtain Call")])
        self.assertEqual({x["id"]: x for x in self.miei(v)["brani"]}[eid]["stato"], "approvato")
        self.assertNotIn(eid, self.controllo())
        self.assertFalse(os.path.exists(os.path.join(self.c["controllo"], eid + ".mp3")))
        self.assertTrue(os.path.isfile(os.path.join(self.c["controllo"], "Approvati", eid + ".json")))
        self.j(None, "POST", "/api/extra/gestione/controllo/%s/approva" % eid, {}, 404)

    def test_2_doppione_e_scarta(self):
        pid, v = self.invitato("Bruno")
        # stesso artista e titolo (maiuscole a parte) di un brano della libreria
        eid = self.carica(v, "wm.mp3", mp3_finto("WITHOUT ME", "eminem", "Altro album"))["elemento"]
        self.assertEqual([(d["titolo"], d["artista"]) for d in self.controllo()[eid]["doppioni"]], [("Without Me", "Eminem")])
        r = self.j(None, "POST", "/api/extra/gestione/controllo/%s/approva" % eid, {}, 409)
        self.assertIn("già", r["errore"])
        self.assertEqual(r["doppioni"][0]["artista"], "Eminem")
        self.assertTrue(self.j(None, "POST", "/api/extra/gestione/controllo/%s/approva" % eid, {"forza": True})["ok"])
        # Scarta: va in «Scartati», non si cancella
        e2 = self.carica(v, "x.mp3", mp3_finto("Brano brutto", "Qualcuno"))["elemento"]
        self.assertEqual(self.j(None, "POST", "/api/extra/gestione/controllo/%s/scarta" % e2, {}), {"ok": True})
        self.assertTrue(os.path.isfile(os.path.join(self.c["controllo"], "Scartati", e2 + ".mp3")))
        self.assertEqual({x["id"]: x for x in self.miei(v)["brani"]}[e2]["stato"], "scartato")
        self.assertNotIn(e2, self.controllo())
        self.assertIn(e2, [x["id"] for x in self.j(None, "GET", "/api/extra/gestione/controllo")["scartati"]])
        self.assertNotIn("Brano brutto", [b["title"] for b in self.catalogo()["brani"]])

    def test_3_file_sbagliati_e_limiti(self):
        pid, v = self.invitato("Carla")
        s = self.carica(v, "finto.mp3", b"questo non e' un file audio " * 50)
        self.assertEqual(s["stato"], "errore")
        self.assertIn("non è un file audio", s["errore"])
        self.assertEqual([n for n in os.listdir(self.c["controllo"]) if n.startswith(s["id"])], [])
        self.assertEqual(os.listdir(os.path.join(self.c["controllo"], ".in arrivo")), [])
        nuovo = {"tipo": "brano", "nome": "a.mp3", "dimensione": 1000}
        self.j(v, "POST", "/api/extra/caricamenti", dict(nuovo, nome="programma.exe"), 400)
        self.assertIn("200 MB", self.j(v, "POST", "/api/extra/caricamenti", dict(nuovo, dimensione=200 * 1024 * 1024 + 1), 413)["errore"])
        self.j(v, "POST", "/api/extra/caricamenti", dict(nuovo, dimensione=0), 400)
        self.j(v, "POST", "/api/extra/caricamenti", dict(nuovo, tipo="altro"), 400)
        s = self.j(v, "POST", "/api/extra/caricamenti", dict(nuovo, modificato=1))
        self.assertEqual(self.pezzo(v, s["id"], 5, b"x" * 10, 409)["ricevuti"], 0)    # pezzo fuori posto: si dice da dove
        self.pezzo(v, s["id"], 0, b"x" * 1001, 400)                                    # più di quanto annunciato
        self.j(v, "PUT", "/api/extra/caricamenti/%s?da=0" % s["id"], b"x", 403, {"Origin": "https://altro.example"})
        # un altro invitato non tocca i caricamenti di Carla, Samuele nemmeno da qui
        _, v2 = self.invitato("Dario")
        self.pezzo(v2, s["id"], 0, b"x" * 10, 404)
        self.j(v2, "GET", "/api/extra/caricamenti/" + s["id"], None, 404)
        self.j(v2, "DELETE", "/api/extra/caricamenti/" + s["id"], None, 404)
        e = self.carica(v, "ok.mp3", mp3_finto("Di Carla", "Carla"))["elemento"]
        self.assertEqual(self.da(v, "GET", "/api/extra/caricamenti/%s/file" % e)[0], 200)
        self.assertEqual(self.da(v2, "GET", "/api/extra/caricamenti/%s/file" % e)[0], 404)
        # annullato: via il pezzo già arrivato
        self.assertEqual(self.j(v, "DELETE", "/api/extra/caricamenti/" + s["id"]), {"ok": True})
        self.j(v, "GET", "/api/extra/caricamenti/" + s["id"], None, 404)
        # troppi caricamenti a metà
        for i in range(10):
            self.j(v2, "POST", "/api/extra/caricamenti", dict(nuovo, nome="b%d.mp3" % i))
        self.assertIn("a metà", self.j(v2, "POST", "/api/extra/caricamenti", dict(nuovo, nome="b10.mp3"), 429)["errore"])
        # le rotte della Gestione: solo Samuele
        for metodo, rotta in (("GET", "controllo"), ("POST", "controllo/%s/approva" % e), ("POST", "controllo/%s/scarta" % e),
                              ("GET", "contenuti?q=a"), ("POST", "film/x/consenti")):
            self.assertEqual(self.da(v, metodo, "/api/extra/gestione/" + rotta, {} if metodo == "POST" else None)[0], 403, rotta)

    def test_4_ripresa_riscegliendo_lo_stesso_file(self):
        pid, v = self.invitato("Elena")
        dati = mp3_finto("Ripresa", "Elena", fotogrammi=30)
        corpo = {"tipo": "brano", "nome": "ripresa.mp3", "dimensione": len(dati), "modificato": 1700000000123}
        s = self.j(v, "POST", "/api/extra/caricamenti", corpo)
        self.pezzo(v, s["id"], 0, dati[:5000])
        # il telefono si è spento: si sceglie di nuovo lo stesso file, il Mac dice da dove riprendere
        s2 = self.j(v, "POST", "/api/extra/caricamenti", corpo)
        self.assertEqual((s2["id"], s2["ricevuti"]), (s["id"], 5000))
        self.assertEqual([x["id"] for x in self.miei(v)["caricamenti"]], [s["id"]])
        self.assertEqual(self.pezzo(v, s["id"], 5000, dati[5000:])["stato"], "fatto")
        # un file diverso con lo stesso nome (altra data) è un caricamento nuovo
        self.assertNotEqual(self.j(v, "POST", "/api/extra/caricamenti", dict(corpo, modificato=1))["id"], s["id"])

    def test_5_cerca_e_scarica_di_un_invitato(self):
        pid, v = self.invitato("Franca")
        brano = {"id": "Invitata001", "titolo": "Stan", "artista": "Eminem", "album": "The Marshall Mathers LP",
                 "copertina": "https://127.0.0.1/c.jpg", "explicit": True}
        id_ = self.j(v, "POST", "/api/extra/musica", brano)["id"]

        def lavoro():
            return {x["id"]: x for x in self.j(v, "GET", "/api/extra/musica")["lavori"]}.get(id_)
        l = aspetta(lambda: (lambda x: x if x and x["stato"] in ("fatto", "errore") else None)(lavoro()), 40)
        self.assertEqual(l["stato"], "fatto", (l, self.s.leggi_log()))
        self.assertEqual(l["brano"], "")   # non nella libreria: in «Da controllare»
        eid = l["caricamento"]
        self.assertTrue(eid)
        self.assertNotIn("Stan", [b["title"] for b in self.catalogo()["brani"]])
        x = self.controllo()[eid]
        self.assertEqual((x["origine"], x["chi_nome"], x["tag"]["titolo"]), ("scaricato", "Franca", "Stan"))
        self.assertEqual(x["url"], "https://music.youtube.com/watch?v=Invitata001")
        mie = {y["id"]: y for y in self.miei(v)["brani"]}
        self.assertEqual((mie[eid]["origine"], mie[eid]["stato"]), ("scaricato", "attesa"))
        # la copia per il suo telefono
        st, h, b = self.da(v, "GET", "/api/extra/caricamenti/%s/file" % eid)
        self.assertEqual((st, b[:3]), (200, b"ID3"))
        self.assertIn("Stan", h["Content-Disposition"])
        # gli scaricamenti degli altri non si vedono e non si annullano
        self.assertNotIn(id_, [y["id"] for y in self.j(None, "GET", "/api/extra/musica")["lavori"]])
        mio = self.j(None, "POST", "/api/extra/musica", dict(brano, id="DiSamuele01"))["id"]
        self.assertNotIn(mio, [y["id"] for y in self.j(v, "GET", "/api/extra/musica")["lavori"]])
        self.j(v, "POST", "/api/extra/musica/%s/annulla" % mio, {}, 404)
        self.assertTrue(aspetta(lambda: {y["id"]: y for y in self.j(None, "GET", "/api/extra/musica")["lavori"]}[mio]["stato"] == "fatto", 40))
        # un brano già nella libreria non si scarica di nuovo per «Da controllare»
        self.assertIn("già nella libreria", self.j(v, "POST", "/api/extra/musica", dict(brano, id="DiSamuele01"), 409)["errore"])

    def test_6_film(self):
        pid, v = self.invitato("Gina")
        dati = b"FILM" + bytes(range(256)) * 40
        richiesta_ = {"tipo": "film", "titolo": "Il mio film: la vacanza", "nome": "vacanza.mp4", "dimensione": len(dati),
                      "modificato": 1700000000000}
        f = self.j(v, "POST", "/api/extra/caricamenti", richiesta_)
        self.assertEqual((f["stato"], f["tipo"]), ("richiesta", "film"))
        self.assertIn("consenso", self.pezzo(v, f["id"], 0, dati[:100], 409)["errore"])   # prima il sì di Samuele
        g = {x["id"]: x for x in self.j(None, "GET", "/api/extra/gestione/controllo")["film"]}
        self.assertEqual((g[f["id"]]["titolo"], g[f["id"]]["chi_nome"], g[f["id"]]["dimensione"]),
                         ("Il mio film: la vacanza", "Gina", len(dati)))
        self.assertGreaterEqual(self.j(None, "GET", "/api/extra/io")["nuove"]["film"], 1)
        self.j(v, "POST", "/api/extra/gestione/film/%s/consenti" % f["id"], {}, 403)
        self.assertEqual(self.j(None, "POST", "/api/extra/gestione/film/%s/consenti" % f["id"], {}), {"ok": True})
        self.assertEqual({x["id"]: x for x in self.miei(v)["caricamenti"]}[f["id"]]["stato"], "consentito")
        s = None
        for da in range(0, len(dati), 4000):
            s = self.pezzo(v, f["id"], da, dati[da:da + 4000])
        self.assertEqual((s["stato"], s["finale"]), ("fatto", "Il mio film la vacanza.mp4"), s)
        with open(os.path.join(self.c["film"], s["finale"]), "rb") as fh:
            self.assertEqual(fh.read(), dati)   # direttamente nel Cloud, senza passare da «Da controllare»
        self.assertEqual(os.listdir(os.path.join(self.c["film"], ".in arrivo")), [])
        # Samuele li vede in «Video»; gli invitati no
        el = {x["nome"]: x for x in self.j(None, "GET", "/api/extra/film")["film"]}
        self.assertEqual(el[s["finale"]]["chi_nome"], "Gina")
        st, h, b = self.da(None, "GET", "/api/extra/film/file/" + quote(s["finale"]), intest={"Range": "bytes=0-3"})
        self.assertEqual((st, b, h["Content-Type"]), (206, b"FILM", "video/mp4"))
        self.assertEqual(self.da(None, "GET", "/api/extra/film/file/..%2Fx.mp4")[0], 404)
        self.assertEqual(self.da(v, "GET", "/api/extra/film")[0], 403)
        # e non entrano nella libreria della musica
        self.j(None, "GET", "/api/musica/aggiorna")
        self.assertFalse([b for b in self.catalogo()["brani"] if "vacanza" in b["title"].lower()])
        # non è un video: si toglie
        muto = b"MUTO" + bytes(500)
        f2 = self.j(v, "POST", "/api/extra/caricamenti", dict(richiesta_, nome="muto.mp4", dimensione=len(muto), titolo="Muto"))
        self.j(None, "POST", "/api/extra/gestione/film/%s/consenti" % f2["id"], {})
        s2 = self.pezzo(v, f2["id"], 0, muto)
        self.assertEqual(s2["stato"], "errore")
        self.assertIn("non è un video", s2["errore"])
        f4 = self.j(v, "POST", "/api/extra/caricamenti", dict(richiesta_, nome="foto.mp4", dimensione=len(PNG), titolo="Foto"))
        self.j(None, "POST", "/api/extra/gestione/film/%s/consenti" % f4["id"], {})
        self.assertIn("non è un video", self.pezzo(v, f4["id"], 0, PNG)["errore"])   # una foto non è un film
        self.assertEqual(sorted(n for n in os.listdir(self.c["film"]) if not n.startswith(".")), [s["finale"]])
        # rifiutato: non si carica
        f3 = self.j(v, "POST", "/api/extra/caricamenti", dict(richiesta_, titolo="No", modificato=5))
        self.assertEqual(self.j(None, "POST", "/api/extra/gestione/film/%s/rifiuta" % f3["id"], {}), {"ok": True})
        self.assertEqual({x["id"]: x for x in self.miei(v)["caricamenti"]}[f3["id"]]["stato"], "rifiutato")
        self.pezzo(v, f3["id"], 0, dati[:10], 409)
        self.j(None, "POST", "/api/extra/gestione/film/%s/consenti" % f3["id"], {}, 409)
        # limiti
        self.assertIn("80 GB", self.j(v, "POST", "/api/extra/caricamenti", dict(richiesta_, dimensione=80 * 1024 ** 3 + 1), 413)["errore"])
        self.j(v, "POST", "/api/extra/caricamenti", dict(richiesta_, nome="film.mp3"), 400)
        self.j(v, "POST", "/api/extra/caricamenti", dict(richiesta_, titolo="  "), 400)
        # il film di Samuele non chiede il consenso a nessuno
        self.assertEqual(self.j(None, "POST", "/api/extra/caricamenti", dict(richiesta_, titolo="Di Samuele"))["stato"], "consentito")

    def test_7_contenuti_correzioni_togli_rimetti(self):
        orig = os.path.join(self.c["musica"], "Eminem - Without Me.mp3")
        with open(orig, "rb") as f:
            prima = f.read()
        r = self.j(None, "GET", "/api/extra/gestione/contenuti?q=" + quote("without EMINEM"))["brani"]
        b = [x for x in r if x["file"] == "Eminem - Without Me.mp3"][0]
        bid = b["id"]
        self.assertEqual((b["titolo"], b["corretto"]), ("Without Me", False))
        self.j(None, "POST", "/api/extra/gestione/contenuti/" + bid, {"titolo": "Without Me (Corretto)", "album": ""})
        self.j(None, "PUT", "/api/extra/gestione/contenuti/%s/copertina" % bid, PNG, intest={"Content-Type": "image/png"})
        c = {x["id"]: x for x in self.catalogo()["brani"]}[bid]
        self.assertEqual((c["title"], c["artist"], c["album"]), ("Without Me (Corretto)", "Eminem", "The Eminem Show"))
        self.assertTrue(c["cover"])
        self.assertEqual(self.da(None, "GET", "/api/musica/copertina/" + c["cover"])[2], PNG)
        # la copia ridotta che chiede l'app (12/11): quando non si può fare (qui niente sips, o un'immagine che sips non
        # legge), la copertina com'è; una misura che non c'è nella lista è la copertina com'è, senza copie
        self.assertEqual(self.da(None, "GET", "/api/musica/copertina/%s?lato=640" % c["cover"])[2], PNG)
        self.assertEqual(self.da(None, "GET", "/api/musica/copertina/%s?lato=999" % c["cover"])[2], PNG)
        self.assertEqual(self.da(None, "GET", "/api/musica/copertina/%s?lato=abc" % c["cover"])[0], 200)
        with open(orig, "rb") as f:
            self.assertEqual(f.read(), prima)   # il file originale non cambia
        with open(os.path.join(self.c["cache"], "correzioni.json"), encoding="utf-8") as f:
            self.assertIn(bid, json.load(f)["brani"])
        x = [y for y in self.j(None, "GET", "/api/extra/gestione/contenuti?q=corretto")["brani"] if y["id"] == bid][0]
        self.assertEqual((x["corretto"], x["originale"]["titolo"]), (True, "Without Me"))
        # riscrivere il valore del file non è una correzione
        r = self.j(None, "POST", "/api/extra/gestione/contenuti/" + bid, {"titolo": "Without Me", "artista": "Eminem"})["brano"]
        self.assertEqual((r["titolo"], r["corretto"]), ("Without Me", True))   # resta la copertina nuova
        self.j(None, "POST", "/api/extra/gestione/contenuti/" + bid, {"titolo": "Without Me (Corretto)"})
        self.j(None, "POST", "/api/extra/gestione/contenuti/%s/ripristina" % bid, {})
        c = {x["id"]: x for x in self.catalogo()["brani"]}[bid]
        self.assertEqual((c["title"], c.get("cover")), ("Without Me", None))
        self.j(None, "POST", "/api/extra/gestione/contenuti/nonesiste12345/ripristina", {}, 404)
        # Togli: sparisce dall'app di tutti, il file va in «Tolti»; Rimetti lo riporta con lo stesso id
        t = self.j(None, "POST", "/api/extra/gestione/contenuti/%s/togli" % bid, {})
        cat = self.catalogo()
        self.assertNotIn(bid, [x["id"] for x in cat["brani"]])
        self.assertIn(bid, cat["tolti"])
        self.assertFalse(os.path.exists(orig))
        tolti = self.j(None, "GET", "/api/extra/gestione/contenuti/tolti")["tolti"]
        self.assertEqual([(x["id"], x["titolo"]) for x in tolti], [(t["tolto"], "Without Me")])
        self.assertTrue(os.path.isfile(tolti[0]["dove"]) and tolti[0]["dove"].startswith(self.c["tolti"]))
        self.j(None, "GET", "/api/musica/aggiorna")
        self.assertNotIn(bid, [x["id"] for x in self.catalogo()["brani"]])   # una rilettura del disco non lo fa tornare
        r = self.j(None, "POST", "/api/extra/gestione/contenuti/tolti/%s/rimetti" % t["tolto"], {})
        self.assertEqual(r["brano"], bid)
        cat = self.catalogo()
        self.assertIn(bid, [x["id"] for x in cat["brani"]])
        self.assertNotIn(bid, cat.get("tolti", []))
        with open(orig, "rb") as f:
            self.assertEqual(f.read(), prima)
        self.j(None, "POST", "/api/extra/gestione/contenuti/tolti/%s/rimetti" % t["tolto"], {}, 404)

    def test_9_invitato_senza_elenco_condiviso(self):
        """I campi del caricamento dal telefono di Samuele (la voce dell'elenco condiviso, i nomi, la copertina) da un
        invitato non contano: il suo brano va in «Da controllare» con i tag del file, come sempre."""
        pid, v = self.invitato("Ugo")
        dati = mp3_finto("Nel file", "Ugo")
        s = self.j(v, "POST", "/api/extra/caricamenti", {"tipo": "brano", "nome": "ugo.mp3", "dimensione": len(dati), "modificato": 1,
                                                         "k": "yt:Telefono001", "tag": {"titolo": "Altro", "artista": "Altri"},
                                                         "copertina": "https://i.ytimg.com/vi/Telefono001/mqdefault.jpg"})
        self.assertFalse({"k", "tag", "copertina_url"} & set(s), s)
        s = self.pezzo(v, s["id"], 0, dati)
        self.assertEqual(s["stato"], "fatto")
        self.assertEqual(self.controllo()[s["elemento"]]["tag"]["titolo"], "Nel file")

    def test_8_pagine_e_numeri(self):
        pid, v = self.invitato("Ivo")
        for f in ("x/carica.html", "x/cerca.html", "x/controllo.html", "x/contenuti.html"):
            with open(os.path.join(self.c["app"], f), "w", encoding="utf-8") as fh:
                fh.write("<!doctype html><p>ok")
        self.assertEqual(self.da(v, "GET", "/x/carica.html")[0], 200)
        self.assertEqual(self.da(v, "GET", "/x/cerca.html")[0], 200)
        self.assertEqual(self.da(v, "GET", "/x/controllo.html")[0], 403)
        self.assertEqual(self.da(v, "GET", "/x/contenuti.html")[0], 403)
        self.carica(v, "ivo.mp3", mp3_finto("Di Ivo", "Ivo"))
        io = self.j(None, "GET", "/api/extra/io")
        self.assertGreaterEqual(io["nuove"]["da_controllare"], 1)
        self.assertNotIn("nuove", self.j(v, "GET", "/api/extra/io"))
        # i caricamenti di Samuele entrano subito nella libreria (è lui che controlla)
        s = self.carica(None, "mio.mp3", mp3_finto("Di Samuele", "Samuele"))
        self.assertEqual(s["stato"], "fatto")
        self.assertIn("Di Samuele", [b["title"] for b in self.catalogo()["brani"]])
        self.assertIsNone(self.miei(None)["oggi"])                            # e non ha il limite giornaliero
        self.assertEqual(self.miei(v)["oggi"]["limite"], 1024 ** 3)


FINTO_SHORTCUTS = r"""
import json, os, sys
a = sys.argv[1:]
with open(os.path.join(os.environ["FINTO_DIR"], "shortcuts.log"), "a") as f:
    f.write(json.dumps(a) + "\n")
if os.path.exists(os.path.join(os.environ["FINTO_DIR"], "shortcuts-rotto")):
    sys.stderr.write("Error: You need to be signed in to iCloud\n")
    sys.exit(1)
with open(a[a.index("--input") + 1], "rb") as f:
    dati = f.read()
with open(a[a.index("--output") + 1], "wb") as f:
    f.write(b"FIRMATO" + dati)
"""

FINTO_OSASCRIPT_MUSICA = r"""
import json, os, sys
if os.path.exists(os.path.join(os.environ["FINTO_DIR"], "musica-negata")):
    sys.stderr.write("execution error: Not authorized to send Apple events to Music. (-1743)\n")
    sys.exit(1)
print(json.dumps([["Without Me", "Bohemian Rhapsody", "Without Me", ""], ["Eminem", "Queen", "Eminem", "X"],
                  ["The Eminem Show", "A Night at the Opera", "The Eminem Show", ""]]))
"""


class TestLibreriaApp(ProvaCaricamenti, unittest.TestCase):
    """La libreria delle app del dispositivo (13/11): il comando rapido «Libreria per Atlante» manda al Mac titolo, artista
    e album dei brani di Musica dell'iPhone, anche da Internet senza biscotto (la chiave è il codice chiesto dall'app);
    ognuno nel suo account; il Mac prepara e firma il comando rapido; legge anche la libreria di Musica del Mac."""

    @classmethod
    def setUpClass(cls):
        cls.prepara("atlante-libapp-")
        _scrivi_programma(os.path.join(cls.c["bin"], "shortcuts"), FINTO_SHORTCUTS)
        _scrivi_programma(os.path.join(cls.c["bin"], "osascript"), FINTO_OSASCRIPT_MUSICA)

    @classmethod
    def tearDownClass(cls):
        cls.chiudi()

    def codice(self, biscotto=None, id_="iphone-abc12345", nome="iPhone di Samuele"):
        return self.j(biscotto, "POST", "/api/extra/libreria-app/codice", {"id": id_, "nome": nome, "tipo": "iphone"})

    def invia(self, invio, testo, intest=None):
        """Come il comando rapido da Internet: niente biscotto, niente Origin, il testo come corpo."""
        h = dict(FUNNEL, **{"Content-Type": "text/plain; charset=utf-8"})
        h.update(intest or {})
        return richiesta(self.s.porta, "POST", "/" + invio, testo.encode("utf-8"), intest=h)

    def test_1_dal_comando_rapido(self):
        c = self.codice()
        self.assertTrue(c["invio"].startswith("api/extra/libreria-app/invio/"))
        self.assertEqual(c["comando"], "Libreria per Atlante")
        testo = ("Without Me\tEminem\tThe Eminem Show\n\nBohemian Rhapsody\tQueen\tA Night at the Opera\r\n"
                 "Without Me\tEminem\tThe Eminem Show\n  Senza artista  \n\tsolo artista\n")
        st, h, b = self.invia(c["invio"], testo)
        self.assertEqual(st, 200, b)
        self.assertTrue(h["Content-Type"].startswith("text/plain"))
        self.assertIn("✓ Libreria di Musica letta: 3 brani", b.decode("utf-8"))
        L = self.j(None, "GET", "/api/extra/libreria-app")["librerie"]
        self.assertEqual([(x["id"], x["nome"], x["tipo"], x["n"]) for x in L], [("iphone-abc12345", "iPhone di Samuele", "iphone", 3)])
        una = self.j(None, "GET", "/api/extra/libreria-app/iphone-abc12345")
        self.assertEqual(una["brani"], [["Without Me", "Eminem", "The Eminem Show"],
                                        ["Bohemian Rhapsody", "Queen", "A Night at the Opera"], ["Senza artista", "", ""]])
        # di nuovo con lo stesso codice (il comando rapido rifatto): la libreria si aggiorna, non si somma
        self.assertEqual(self.invia(c["invio"], "Imagine\tJohn Lennon\t")[0], 200)
        self.assertEqual(self.j(None, "GET", "/api/extra/libreria-app/iphone-abc12345")["brani"], [["Imagine", "John Lennon", ""]])
        # in UTF-16 (con il BOM) e con caratteri di controllo
        st, _, b = richiesta(self.s.porta, "POST", "/" + c["invio"], "﻿Ciao\x07\tArtista\u0000".encode("utf-16-le"),
                             intest=dict(FUNNEL, **{"Content-Type": "text/plain"}))
        self.assertEqual(st, 200, b)
        self.assertEqual(self.j(None, "GET", "/api/extra/libreria-app/iphone-abc12345")["brani"], [["Ciao", "Artista", ""]])
        self.j(None, "DELETE", "/api/extra/libreria-app/iphone-abc12345")
        self.assertEqual(self.j(None, "GET", "/api/extra/libreria-app")["librerie"], [])
        self.j(None, "GET", "/api/extra/libreria-app/iphone-abc12345", codice=404)

    def test_2_senza_codice_non_si_entra(self):
        falso = "api/extra/libreria-app/invio/" + "A" * 32
        st, _, b = self.invia(falso, "Brano\tArtista")
        self.assertEqual(st, 403)
        self.assertIn("⚠️ Codice scaduto", b.decode("utf-8"))
        # un codice troppo corto, un GET, un'altra rotta, un indirizzo con un pezzo in più: la password, come sempre
        self.assertEqual(self.invia("api/extra/libreria-app/invio/corto", "x")[0], 401)
        self.assertEqual(self.invia("api/extra/libreria-app/invio/%s/x" % ("A" * 32), "x")[0], 401)
        self.assertEqual(self.invia("api/extra/libreria-app/codice", "{}")[0], 401)
        self.assertEqual(self.invia("api/extra/liste", "{}")[0], 401)
        self.assertEqual(richiesta(self.s.porta, "GET", "/" + falso, intest=FUNNEL)[0], 401)
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/libreria-app", intest=FUNNEL)[0], 401)
        # vuoto: non cancella la libreria che c'è
        c = self.codice(id_="ipad-vuoto123")
        self.assertEqual(self.invia(c["invio"], "Uno\tA")[0], 200)
        st, _, b = self.invia(c["invio"], "\n \n")
        self.assertEqual(st, 400)
        self.assertIn("Nessun brano", b.decode("utf-8"))
        self.assertEqual(self.j(None, "GET", "/api/extra/libreria-app/ipad-vuoto123")["brani"], [["Uno", "A", ""]])
        # dati del dispositivo non validi
        self.j(None, "POST", "/api/extra/libreria-app/codice", {"id": "../x"}, codice=400)
        self.j(None, "POST", "/api/extra/libreria-app/codice", {"id": "mac-musica"}, codice=400)
        self.j(None, "DELETE", "/api/extra/libreria-app/ipad-vuoto123")

    def test_3_ognuno_la_sua(self):
        _, anna = self.invitato("Anna")
        c = self.codice(anna, id_="iphone-anna1234", nome="iPhone di Anna")
        self.assertEqual(self.invia(c["invio"], "Vita spericolata\tVasco Rossi\tBollicine")[0], 200)
        self.assertEqual([x["id"] for x in self.j(anna, "GET", "/api/extra/libreria-app")["librerie"]], ["iphone-anna1234"])
        self.assertNotIn("iphone-anna1234", [x["id"] for x in self.j(None, "GET", "/api/extra/libreria-app")["librerie"]])
        self.j(None, "GET", "/api/extra/libreria-app/iphone-anna1234", codice=404)
        self.j(anna, "POST", "/api/extra/libreria-app/mac", {}, codice=403)   # Musica del Mac: solo Samuele
        self.assertEqual(self.da(anna, "GET", "/api/extra/libreria-app/comando-rapido")[0], 200)
        self.j(anna, "DELETE", "/api/extra/libreria-app/iphone-anna1234")

    def test_4_comando_rapido_firmato(self):
        log = os.path.join(self.c["finto"], "shortcuts.log")

        def firme():
            try:
                with open(log) as f:
                    return [json.loads(r) for r in f]
            except OSError:
                return []
        st, h, b = self.da(None, "GET", "/api/extra/libreria-app/comando-rapido")
        self.assertEqual(st, 200, b[:200])
        self.assertIn('filename="Libreria per Atlante.shortcut"', h["Content-Disposition"])
        self.assertTrue(b.startswith(b"FIRMATO"))
        import plistlib
        cr = plistlib.loads(b[7:])
        az = cr["WFWorkflowActions"]
        ids = [x["WFWorkflowActionIdentifier"].replace("is.workflow.actions.", "") for x in az]
        self.assertEqual(ids, ["comment", "url", "filter.music", "repeat.each", "properties.music", "properties.music",
                               "properties.music", "gettext", "repeat.each", "text.combine", "downloadurl", "showresult"])
        P = [x["WFWorkflowActionParameters"] for x in az]
        uuid_di = {i: p["UUID"] for i, p in enumerate(P)}
        self.assertEqual(len(set(uuid_di.values())), len(P))   # ogni azione il suo UUID
        self.assertEqual(P[1]["WFURLActionURL"]["Value"]["attachmentsByRange"]["{0, 1}"], {"Type": "ExtensionInput"})
        self.assertEqual(P[3]["WFInput"]["Value"]["OutputUUID"], uuid_di[2])   # ripeti con ogni brano trovato
        self.assertEqual([P[3]["GroupingIdentifier"], P[3]["WFControlFlowMode"], P[8]["WFControlFlowMode"]],
                         [P[8]["GroupingIdentifier"], 0, 2])
        self.assertEqual([p["WFContentItemPropertyName"] for p in P[4:7]], ["Title", "Artist", "Album"])
        riga = P[7]["WFTextActionText"]["Value"]
        self.assertEqual(riga["string"], "￼\t￼\t￼")
        self.assertEqual([riga["attachmentsByRange"][k]["OutputUUID"] for k in ("{0, 1}", "{2, 1}", "{4, 1}")],
                         [uuid_di[4], uuid_di[5], uuid_di[6]])
        self.assertEqual((P[9]["text"]["Value"]["OutputUUID"], P[9]["WFTextSeparator"]), (uuid_di[8], "New Lines"))
        self.assertEqual((P[10]["WFHTTPMethod"], P[10]["WFHTTPBodyType"]), ("POST", "File"))
        self.assertEqual(P[10]["WFURL"]["Value"]["OutputUUID"], uuid_di[1])
        self.assertEqual(P[10]["WFRequestVariable"]["Value"]["OutputUUID"], uuid_di[9])
        self.assertEqual(P[11]["Text"]["Value"]["attachmentsByRange"]["{0, 1}"]["OutputUUID"], uuid_di[10])
        self.assertEqual(cr["WFWorkflowNoInputBehavior"]["Name"], "WFWorkflowNoInputBehaviorGetClipboard")
        self.assertEqual([x[:3] for x in firme()], [["sign", "--mode", "anyone"]])   # firmato una volta sola
        self.assertEqual(self.da(None, "GET", "/api/extra/libreria-app/comando-rapido")[2], b)
        self.assertEqual(len(firme()), 1)

    def test_5_musica_del_mac(self):
        r = self.j(None, "POST", "/api/extra/libreria-app/mac", {})
        self.assertEqual((r["id"], r["n"]), ("mac-musica", 2))
        una = self.j(None, "GET", "/api/extra/libreria-app/mac-musica")
        self.assertEqual((una["nome"], una["brani"]), ("Mac mini", [["Without Me", "Eminem", "The Eminem Show"],
                                                                    ["Bohemian Rhapsody", "Queen", "A Night at the Opera"]]))
        segno = os.path.join(self.c["finto"], "musica-negata")
        open(segno, "w").close()
        try:
            self.assertIn("Automazione", self.j(None, "POST", "/api/extra/libreria-app/mac", {}, codice=403)["errore"])
        finally:
            os.remove(segno)
        self.j(None, "DELETE", "/api/extra/libreria-app/mac-musica")


class TestAggiornaSenzaFermareLaMusica(ProvaCaricamenti, unittest.TestCase):
    """13/11: l'aggiornamento automatico riavviava il server mentre la musica suonava e la musica si fermava. Il server
    dice quanti dispositivi suonano (o vogliono suonare e aspettano il Mac): aggiorna.sh aspetta finché sono zero, al
    più 6 ore; il server stesso mette la versione nuova di aggiorna.sh al posto di ~/Atlante/aggiorna.sh."""

    @classmethod
    def setUpClass(cls):
        cls.prepara("atlante-suona-")

    @classmethod
    def tearDownClass(cls):
        cls.chiudi()

    def stato(self, biscotto, id_, stato):
        self.j(biscotto, "POST", "/api/extra/dispositivi/%s/stato" % id_, {"nome": "iPhone", "tipo": "iphone", "stato": stato})

    def test_1_chi_suona(self):
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 0})
        self.stato(None, "iphone-suona-0001", {"suona": True})
        self.stato(None, "mac-fermo-000001", {"suona": False})
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 1})
        _, anna = self.invitato("Anna")   # conta anche la musica degli invitati (il server è lo stesso)
        self.stato(anna, "iphone-anna-0001", {"suona": False, "vuole": True})   # ferma, ma aspetta il Mac
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 2})
        self.stato(None, "iphone-suona-0001", {"suona": False, "vuole": False})
        self.stato(anna, "iphone-anna-0001", {"suona": "sì", "vuole": 1})   # solo true conta
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 0})
        # 18/11/2026: chi suona dal telefono (brani scaricati) non ferma l'aggiornamento; chi suona dal Mac sì
        self.stato(None, "iphone-suona-0001", {"suona": True, "dalMac": False})
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 0})
        self.stato(None, "iphone-suona-0001", {"suona": True, "dalMac": True})
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 1})
        self.stato(None, "iphone-suona-0001", {"suona": False, "vuole": True, "dalMac": False})
        self.assertEqual(self.j(None, "GET", "/api/extra/suona"), {"suonano": 0})
        self.stato(None, "iphone-suona-0001", {"suona": False})
        self.j(anna, "GET", "/api/extra/suona", codice=403)
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/suona", intest=FUNNEL)[0], 401)

    def test_2_aggiorna_sh(self):
        with open(os.path.join(QUI, "aggiorna.sh"), encoding="utf-8") as f:
            sh = f.read()
        self.assertEqual(subprocess.run(["bash", "-n", os.path.join(QUI, "aggiorna.sh")]).returncode, 0)
        self.assertGreaterEqual(int(re.search(r"^# aggiorna-versione: (\d+)$", sh, re.M).group(1)), 3)
        self.assertIn("${AGGIORNA_ATTESA_MAX:-7200}", sh)   # al più 2 ore di attesa (18/11/2026: erano 6)
        # prima delle prove e subito prima di installare; mai dopo aver cambiato i file dell'app
        self.assertEqual(sh.count("musica_in_corso && exit 0"), 2)
        self.assertLess(sh.rindex("musica_in_corso && exit 0"), sh.index('rsync -a --delete --exclude VERSIONE.txt'))
        self.assertIn("api/extra/suona", sh)

    def test_3_installa_aggiorna(self):
        m, d = self.m, tempfile.mkdtemp(prefix="atlante-agg-")
        try:
            testa = "#!/bin/bash\n" + m.AGGIORNA_TESTA + "\n"
            dest, nuovo = os.path.join(d, "aggiorna.sh"), os.path.join(d, "nuovo.sh")

            def scrivi(p, testo):
                with open(p, "w", encoding="utf-8") as f:
                    f.write(testo)

            def leggi(p):
                with open(p, encoding="utf-8") as f:
                    return f.read()
            vecchio = testa + "echo vecchio\n"
            scrivi(dest, vecchio)
            scrivi(nuovo, testa + "# aggiorna-versione: 2\necho nuovo\n")
            self.assertTrue(m._installa_aggiorna(nuovo, dest))
            self.assertIn("echo nuovo", leggi(dest))
            self.assertEqual(leggi(dest + ".precedente"), vecchio)
            self.assertTrue(os.access(dest, os.X_OK))
            self.assertFalse(m._installa_aggiorna(nuovo, dest))   # già quella
            scrivi(nuovo, testa + "# aggiorna-versione: 1\necho indietro\n")
            self.assertFalse(m._installa_aggiorna(nuovo, dest))   # mai indietro
            scrivi(nuovo, testa + "# aggiorna-versione: 3\nif then fi (\n")
            self.assertFalse(m._installa_aggiorna(nuovo, dest))   # bash -n non passa: resta quello che c'è
            scrivi(dest, "#!/bin/bash\n# un altro script\n")
            scrivi(nuovo, testa + "# aggiorna-versione: 3\necho ok\n")
            self.assertFalse(m._installa_aggiorna(nuovo, dest))   # non è aggiorna.sh di Atlante: non si tocca
            self.assertFalse(m._installa_aggiorna(nuovo, os.path.join(d, "manca.sh")))
            # quello vero del repo sopra quello di prima (senza versione): sì
            scrivi(dest, vecchio)
            self.assertTrue(m._installa_aggiorna(os.path.join(QUI, "aggiorna.sh"), dest))
        finally:
            shutil.rmtree(d, ignore_errors=True)


class TestUnaVolta(unittest.TestCase):
    """Lavori di una volta sul Mac mini (server/una_volta/*.sh, 20/11/2026): il server li lancia all'avvio; uno riuscito
    non riparte più, uno andato male riprova al più UNA_VOLTA_TENTATIVI volte, uno ancora in corso non parte due volte."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_una_volta")

    def test_una_volta(self):
        m, d = self.m, tempfile.mkdtemp(prefix="atlante-una-volta-")
        try:
            lav, stato, conta = os.path.join(d, "lavori"), os.path.join(d, "stato"), os.path.join(d, "conta")
            os.makedirs(lav)

            def scrivi(nome, testo):
                with open(os.path.join(lav, nome), "w", encoding="utf-8") as f:
                    f.write("#!/bin/bash\n" + testo + "\n")

            def leggi(p):
                with open(p, encoding="utf-8") as f:
                    return f.read()
            scrivi("a_va.sh", 'echo fatto; echo x >> "%s"' % conta)
            scrivi("b_no.sh", "echo rotto; exit 3")
            scrivi("leggimi.txt", "non è uno script")
            self.assertEqual(m.avvia_una_volta(lav, stato, aspetta=True), ["a_va.sh", "b_no.sh"])
            self.assertTrue(os.path.exists(os.path.join(stato, "a_va.fatto")))
            self.assertFalse(os.path.exists(os.path.join(stato, "b_no.fatto")))
            self.assertEqual(leggi(os.path.join(stato, "a_va.txt")).strip(), "fatto")
            self.assertEqual(leggi(os.path.join(stato, "b_no.txt")).strip(), "rotto")
            self.assertFalse(os.path.exists(os.path.join(stato, "a_va.in-corso")))   # finito: il segno se ne va
            # riuscito non riparte; andato male riprova, al più UNA_VOLTA_TENTATIVI volte in tutto
            for _ in range(m.UNA_VOLTA_TENTATIVI - 1):
                self.assertEqual(m.avvia_una_volta(lav, stato, aspetta=True), ["b_no.sh"])
            self.assertEqual(m.avvia_una_volta(lav, stato, aspetta=True), [])
            self.assertEqual(leggi(conta).count("x"), 1)
            # uno ancora in corso (il server riavviato a metà) non parte una seconda volta
            scrivi("c_lungo.sh", "echo c")
            os.mkdir(os.path.join(stato, "c_lungo.in-corso"))
            self.assertEqual(m.avvia_una_volta(lav, stato, aspetta=True), [])
            # ... a meno che il segno sia vecchio (il Mac spento a metà): allora riparte
            vecchio = time.time() - m.UNA_VOLTA_IN_CORSO_MAX - 60
            os.utime(os.path.join(stato, "c_lungo.in-corso"), (vecchio, vecchio))
            self.assertEqual(m.avvia_una_volta(lav, stato, aspetta=True), ["c_lungo.sh"])
            self.assertTrue(os.path.exists(os.path.join(stato, "c_lungo.fatto")))
            self.assertFalse(os.path.exists(os.path.join(stato, "c_lungo.in-corso")))
            self.assertEqual(m.avvia_una_volta(os.path.join(d, "manca"), stato), [])
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_accessi_senza_codice(self):
        """Il primo lavoro: Claude Code sul Mac toglie il codice a 6 cifre da Atlante Accessi (il codice di Accessi è
        solo sul Mac). Lo script è bash valido, riesce solo con «ESITO: OK» e non dà a Claude né sudo né rm."""
        p = os.path.join(QUI, "una_volta", "accessi_senza_codice.sh")
        self.assertEqual(subprocess.run(["bash", "-n", p]).returncode, 0)
        with open(p, encoding="utf-8") as f:
            sh = f.read()
        self.assertTrue(sh.startswith("#!/bin/bash\n"))
        self.assertIn("tail -5 \"$USCITA\" | grep -q 'ESITO: OK'", sh)
        self.assertIn("--permission-mode acceptEdits", sh)
        strumenti = "".join(re.findall(r'^STRUMENTI="([^"]*)"$', sh, re.M))
        self.assertIn("Bash(launchctl:*)", strumenti)
        self.assertNotIn("sudo", strumenti)
        self.assertNotIn("Bash(rm", strumenti)
        self.assertIn("8443", sh)
        self.assertIn(".prima-senza-codice", sh)

    def test_controllo_remoto(self):
        """Il secondo lavoro: il Remote Control di Claude Code sempre acceso sul Mac mini (un LaunchAgent). Bash valido,
        il plist controllato con plutil, e se non si collega il LaunchAgent si toglie (niente tentativi a vuoto)."""
        p = os.path.join(QUI, "una_volta", "controllo_remoto.sh")
        self.assertEqual(subprocess.run(["bash", "-n", p]).returncode, 0)
        with open(p, encoding="utf-8") as f:
            sh = f.read()
        self.assertTrue(sh.startswith("#!/bin/bash\n"))
        self.assertIn('"$CLAUDE" remote-control', sh)
        self.assertIn("<key>KeepAlive</key><true/>", sh)
        self.assertIn("<key>ThrottleInterval</key><integer>300</integer>", sh)
        self.assertIn('plutil -lint "$PLIST"', sh)
        fine = sh[sh.rindex("non si è collegato entro 2 minuti"):]
        self.assertIn('launchctl bootout "$DOM/$ETICHETTA"', fine)
        self.assertIn('mv -f "$PLIST" "$PLIST.non-va"', fine)


class TestLibreriaAppModulo(unittest.TestCase):
    """Le parti della libreria delle app senza server: righe, codici scaduti, varco senza biscotto, firma che manca."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_libapp")

    def test_righe(self):
        r = self.m._libapp_righe("A\tB\tC\tD\n\x01x\x02\t y  z \n\n\tsolo\nA\tB\tC\na\tb\tc\n" + "T" * 400)
        self.assertEqual(r, [["A", "B", "C"], ["x", "y z", ""], ["T" * 300, "", ""]])   # «a b c» è un doppione
        self.assertEqual(len(self.m._libapp_righe("\n".join("t%d" % i for i in range(60000)))), 50000)

    def test_codice_scaduto(self):
        d = tempfile.mkdtemp(prefix="atlante-libapp-m-")
        try:
            L = self.m.LibreriaApp(d)
            c, _ = L.codice("p", "dev12345", "iPhone", "iphone")
            L.codici[c]["scade"] = time.time() - 1
            with self.assertRaises(self.m.ErroreExtra) as e:
                L.ricevi(c, "a\tb")
            self.assertEqual(e.exception.codice, 403)
            for i in range(12):   # al più LIBAPP_DISP_MAX librerie per account: escono le più vecchie
                L.salva("p", "d%d" % i, "D%d" % i, "", [["t", "", ""]])
                time.sleep(0.002)
            self.assertEqual(sorted(x["id"] for x in L.elenco("p")), sorted("d%d" % i for i in range(4, 12)))
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_varco(self):
        class H:
            def __init__(self, command):
                self.command = command
        d = tempfile.mkdtemp(prefix="atlante-libapp-v-")
        try:
            L = self.m.LibreriaApp(d)
            c, _ = L.codice("p", "dev12345", "iPhone", "iphone")
            ok = "/api/extra/libreria-app/invio/" + c
            with unittest.mock.patch.object(self.m, "LIBAPP", L):
                self.assertIs(self.m._libapp_invio_libero(H("POST"), ok), True)
                self.assertIs(self.m._libapp_invio_libero(H("POST"), "/musica" + ok), True)
                # quella rotta con un codice che non c'è o è scaduto: no (e il corpo non si legge)
                self.assertIs(self.m._libapp_invio_libero(H("POST"), "/api/extra/libreria-app/invio/" + "a" * 32), False)
                L.codici[c]["scade"] = time.time() - 1
                self.assertIs(self.m._libapp_invio_libero(H("POST"), ok), False)
                L.codici[c]["scade"] = time.time() + 60
                for metodo, p in (("GET", ok), ("DELETE", ok), ("POST", ok + "/x"), ("POST", "/api/extra/libreria-app/invio/a"),
                                  ("POST", "/api/extra/libreria-app/codice"), ("POST", "/api/extra/api/extra/libreria-app/invio/" + c),
                                  ("POST", "/api/extra/liste"), ("POST", "/api/musica/catalogo")):
                    self.assertIsNone(self.m._libapp_invio_libero(H(metodo), p), (metodo, p))
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_firma_che_manca(self):
        d = tempfile.mkdtemp(prefix="atlante-libapp-f-")
        try:
            with unittest.mock.patch.object(self.m, "_programma", lambda n: None), \
                    unittest.mock.patch.dict(self.m.CONF, {"cache": d}):
                with self.assertRaises(self.m.ErroreExtra) as e:
                    self.m._libapp_comando_firmato()
            self.assertEqual(e.exception.codice, 503)
            self.assertIn("a mano", e.exception.testo)
        finally:
            shutil.rmtree(d, ignore_errors=True)


class TestCaricamentiLimiti(ProvaCaricamenti, unittest.TestCase):
    """Limite giornaliero per persona (qui piccolissimo) e disco quasi pieno."""
    OPZIONI = ["--spazio-min-gb", "0", "--limite-giorno-gb", "0.0001"]   # circa 107 KB al giorno

    @classmethod
    def setUpClass(cls):
        cls.prepara("atlante-limiti-")

    @classmethod
    def tearDownClass(cls):
        cls.chiudi()

    def test_limite_giornaliero(self):
        pid, v = self.invitato("Lia")
        dati = mp3_finto("Lungo", "Lia", fotogrammi=200)   # circa 83 KB
        s = self.carica(v, "lungo.mp3", dati, pezzi=1)
        self.assertEqual(s["stato"], "fatto")
        s = self.j(v, "POST", "/api/extra/caricamenti", {"tipo": "brano", "nome": "altro.mp3", "dimensione": len(dati)})
        r = self.pezzo(v, s["id"], 0, dati, 429)
        self.assertIn("di oggi: si riprende domani", r["errore"])
        self.assertEqual(self.j(v, "GET", "/api/extra/caricamenti/" + s["id"])["ricevuti"], 0)
        oggi = self.miei(v)["oggi"]
        self.assertEqual((oggi["usati"], oggi["limite"]), (len(dati), int(0.0001 * 1024 ** 3)))
        # anche «Cerca e scarica» conta: oltre il limite non parte
        self.assertIn("di oggi", self.j(v, "POST", "/api/extra/musica", {"id": "Limite00001"}, 429)["errore"])
        # un'altra persona ha il suo limite; Samuele non ne ha
        _, v2 = self.invitato("Mara")
        self.assertEqual(self.carica(v2, "lungo.mp3", dati)["stato"], "fatto")
        self.assertEqual(self.carica(None, "a.mp3", dati)["stato"], "fatto")
        self.assertEqual(self.carica(None, "b.mp3", mp3_finto("Lungo 2", "Lia", fotogrammi=200))["stato"], "fatto")

    def test_disco_quasi_pieno(self):
        # «--spazio-min-gb» enorme: il disco di prova è «quasi pieno»
        s = Server(self.base, self.c, ["--pubblico", ORIGINE_APP, "--spazio-min-gb", "100000000"]).avvia()
        try:
            r = richiesta(s.porta, "POST", "/api/extra/caricamenti", {"tipo": "brano", "nome": "a.mp3", "dimensione": 100})
            self.assertEqual(r[0], 507, r[2])
            self.assertIn("liberi", json.loads(r[2].decode("utf-8"))["errore"])
            st, h, b = richiesta(s.porta, "POST", "/api/extra/caricamenti",
                                 {"tipo": "film", "titolo": "Grande", "nome": "g.mp4", "dimensione": 1000})
            self.assertEqual(st, 507, b)   # Samuele: il suo film parte subito, ma lo spazio non c'è
        finally:
            s.ferma()


class TestQuote(unittest.TestCase):
    """Limite giornaliero per persona: brani, film e (in futuro) allegati della chat contano insieme."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_quote", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-quote-")
        self.file = os.path.join(self.base, "extra", "quote.json")

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def test_limite_e_giorno_dopo(self):
        q = self.m.Quote(self.file, 100)
        q.consuma("anna", 60)
        q.consuma("anna", 40)
        with self.assertRaises(self.m.ErroreExtra) as e:
            q.consuma("anna", 1)
        self.assertEqual(e.exception.codice, 429)
        self.assertIn("si riprende domani", e.exception.testo)
        q.consuma("bruno", 100)
        self.assertEqual((q.usati("anna"), q.resta("anna")), (100, 0))
        self.assertEqual(os.stat(self.file).st_mode & 0o777, 0o600)
        self.assertEqual(self.m.Quote(self.file, 100).usati("anna"), 100)   # resta dopo un riavvio
        with unittest.mock.patch.object(self.m.time, "time", return_value=time.time() + 86400):
            q.consuma("anna", 100)   # il giorno dopo si riparte
            self.assertEqual(q.usati("anna"), 100)
        q.consuma(None, 10 ** 12)    # Samuele: nessun limite

    def test_formato_del_brano_approvato(self):
        # MP3, M4A e FLAC: solo i tag nuovi; WAV e AIFF in FLAC (senza perdita); il resto in MP3 come il Cloud
        for formato, atteso in (("mp3", ("copia", ".mp3", "mp3")), ("mov,mp4,m4a,3gp,3g2,mj2", ("copia", ".m4a", "ipod")),
                                ("aac", ("copia", ".m4a", "ipod")), ("flac", ("copia", ".flac", "flac")),
                                ("wav", ("flac", ".flac", "flac")), ("aiff", ("flac", ".flac", "flac")),
                                ("ogg", ("mp3", ".mp3", "mp3")), ("", ("mp3", ".mp3", "mp3"))):
            self.assertEqual(self.m._uscita(formato), atteso, formato)


# ----- playlist di Atlante (tematiche) e playlist con l'IA -----

# audio finto come quello di un brano: un colpo forte su ogni battito e uno più debole a metà (le crome), su un fruscio.
# Lo usano sia queste prove sia l'ffmpeg finto qui sotto.
SINTESI = r'''
import array, math, random, struct, sys

def sintesi(bpm, ampiezza, rumore, secondi, da=0.0, hz=11025, seme=1):
    n = max(0, int(secondi * hz))
    x = array.array("h", bytes(2 * n))
    r = random.Random(seme)
    if bpm:
        passo = 30.0 / bpm
        k = int(math.ceil(da / passo))
        while k * passo - da < secondi:
            j = int((k * passo - da) * hz)
            a = ampiezza if k % 2 == 0 else ampiezza * 0.5
            for m in range(min(400, n - j)):
                x[j + m] = max(-32767, min(32767, x[j + m] + int(a * 32767 * (1 - m / 400.0) * r.uniform(-1, 1))))
            k += 1
    if rumore:
        for j in range(n):
            x[j] = max(-32767, min(32767, x[j] + int(rumore * 32767 * r.uniform(-1, 1))))
    return x

def wav(x, hz=11025):
    if sys.byteorder == "big":
        x = array.array("h", x)
        x.byteswap()
    d = x.tobytes()
    return (b"RIFF" + struct.pack("<I", 36 + len(d)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, hz, hz * 2, 2, 16)
            + b"data" + struct.pack("<I", len(d)) + d)
'''
exec(SINTESI)

# ffmpeg finto per le misure dell'audio: al posto del brano decodificato (WAV mono su pipe:1) l'audio di SINTESI con
# i valori scritti accanto al file (<brano>.finto.json: bpm, ampiezza, rumore, durata)
FINTO_FFMPEG_AUDIO = SINTESI + r'''
import json, os
a = sys.argv[1:]
if a[-1:] != ["pipe:1"] or "-i" not in a:
    sys.stderr.write("solo audio su pipe:1 in queste prove\n")
    sys.exit(1)
ingresso = a[a.index("-i") + 1]
da = float(a[a.index("-ss") + 1]) if "-ss" in a else 0.0
t = float(a[a.index("-t") + 1]) if "-t" in a else 30.0
with open(os.path.join(os.environ["FINTO_DIR"], "ffmpeg-audio.log"), "a") as f:
    f.write(json.dumps({"i": os.path.basename(ingresso), "da": da}) + "\n")
try:
    with open(ingresso + ".finto.json") as f:
        c = json.load(f)
except (OSError, ValueError):
    c = {}
t = min(t, c.get("durata", 600) - da)
if t <= 0:
    sys.exit(0)
sys.stdout.buffer.write(wav(sintesi(c.get("bpm", 0), c.get("ampiezza", 0.3), c.get("rumore", 0.01), t, da)))
'''


def mp3_finto_tematiche(percorso, titolo, artista, secondi, anno="", genere="", album=""):
    """MP3 minimo con i tag ID3 e un'intestazione Xing che dice la durata (la libreria la legge da lì)."""
    import struct

    def frame(fid, testo):
        d = b"\x01" + testo.encode("utf-16")
        return fid.encode() + struct.pack(">I", len(d)) + b"\x00\x00" + d
    corpo = b"".join(frame(f, v) for f, v in (("TIT2", titolo), ("TPE1", artista), ("TALB", album), ("TYER", anno),
                                               ("TCON", genere)) if v)
    n = len(corpo)
    testa = b"ID3\x03\x00\x00" + bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]) + corpo
    xing = b"\xff\xfb\x90\x00" + bytes(32) + b"Xing" + struct.pack(">II", 1, int(secondi * 44100 / 1152))
    with open(percorso, "wb") as f:
        f.write(testa + xing + bytes(417 - len(xing)) + (b"\xff\xfb\x90\x00" + bytes(413)) * 3)


def _mb_reg(rid, titolo, artista, aid, data, tag, score=100):
    return {"id": rid, "score": score, "title": titolo, "first-release-date": data,
            "artist-credit": [{"name": artista, "artist": {"id": aid, "name": artista}}],
            "tags": [{"name": t, "count": 2} for t in tag], "releases": [{"id": "rel-" + rid, "title": "Album",
                                                                          "release-group": {"id": "rg-" + rid}}]}


class FintoMusicBrainz(http.server.BaseHTTPRequestHandler):
    """MusicBrainz finto: ricerca delle registrazioni e schede degli artisti, con l'ora e lo User-Agent di ogni richiesta."""
    richieste = []
    REGISTRAZIONI = {
        ("vasco rossi", "albachiara"): [
            _mb_reg("rec-vasco", "Albachiara", "Vasco Rossi", "art-vasco", "1979-04-10", ["rock"]),
            _mb_reg("rec-vasco-live", "Albachiara (live)", "Vasco Rossi", "art-vasco", "1990", [], 90),
            _mb_reg("rec-altro", "Albachiara", "Cover Band", "art-cover", "1975", ["metal"], 95)],
        ("vasco rossi", "vita spericolata"): [
            _mb_reg("rec-vasco2", "Vita spericolata", "Vasco Rossi", "art-vasco", "1983", ["rock"])],
        ("zara larsson", "ain't my fault"): [
            _mb_reg("rec-zara", "Ain't My Fault", "Zara Larsson", "art-zara", "2016-10-14", ["dance-pop", "electropop"])],
        ("mariah carey", "all i want for christmas is you"): [
            _mb_reg("rec-mariah", "All I Want for Christmas Is You", "Mariah Carey", "art-mariah", "1994-10-29",
                    ["christmas", "pop"])],
        ("nuovo artista", "brano nuovo"): [
            _mb_reg("rec-nuovo", "Brano nuovo", "Nuovo Artista", "art-nuovo", "2021", ["heavy metal"])],
        ("senza genere", "brano spoglio"): [
            _mb_reg("rec-spoglio", "Brano spoglio", "Senza Genere", "art-spoglio", "2001", [])]}
    ARTISTI = {"art-vasco": {"country": "IT", "genres": [{"name": "rock", "count": 3}, {"name": "pop rock", "count": 1}],
                             "tags": [{"name": "italian", "count": 2}]},
               "art-zara": {"country": "SE", "genres": [{"name": "pop", "count": 4}]},
               "art-mariah": {"country": "US", "genres": [{"name": "pop", "count": 4}, {"name": "r&b", "count": 3}]},
               "art-nuovo": {"area": {"iso-3166-1-codes": ["DE"]}},
               "art-spoglio": {"country": "FR"}}
    GRUPPI = {"rg-rec-spoglio": {"genres": [{"name": "synth-pop", "count": 2}]}}

    def do_GET(self):
        u = urlsplit(self.path)
        FintoMusicBrainz.richieste.append((time.time(), self.path, self.headers.get("User-Agent") or ""))
        q = {k: v[0] for k, v in __import__("urllib.parse").parse.parse_qs(u.query).items()}
        dati = None
        if u.path == "/ws/2/recording":
            m = re.match(r'^recording:"((?:[^"\\]|\\.)*)" AND artist:"((?:[^"\\]|\\.)*)"$', q.get("query", ""))
            if m and q.get("fmt") == "json":
                su = lambda s: re.sub(r"\\(.)", r"\1", s).lower()   # noqa: E731
                dati = {"recordings": self.REGISTRAZIONI.get((su(m.group(2)), su(m.group(1))), [])}
        elif u.path.startswith("/ws/2/artist/"):
            dati = self.ARTISTI.get(u.path.rsplit("/", 1)[1])
        elif u.path.startswith("/ws/2/release-group/"):
            dati = self.GRUPPI.get(u.path.rsplit("/", 1)[1], {})
        corpo = json.dumps(dati if dati is not None else {"error": "Not Found"}).encode("utf-8")
        self.send_response(200 if dati is not None else 404)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def log_message(self, *x):
        pass


class FintaOllama(http.server.BaseHTTPRequestHandler):
    """Ollama finto che risponde (quello delle altre prove è una porta dove non ascolta nessuno): genere dei brani che
    MusicBrainz non conosce e criteri delle playlist, scelti dalle parole della richiesta."""
    richieste, insieme, massimo = [], 0, 0
    blocco = threading.Lock()

    def do_GET(self):
        self._rispondi({"models": [{"name": "llama3.2:latest"}]} if self.path == "/api/tags" else {"error": "?"})

    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        p = d.get("prompt", "")
        with FintaOllama.blocco:
            FintaOllama.richieste.append(p)
            FintaOllama.insieme += 1
            FintaOllama.massimo = max(FintaOllama.massimo, FintaOllama.insieme)
        try:
            if p.startswith("Brano:"):
                r = {"generi": ["pop", "genere inventato"], "italiano": True}
            else:
                richiesta = re.match(r"Richiesta: «(.*)»", p).group(1)
                if "lento" in richiesta:
                    time.sleep(1.5)
                if "rotto" in richiesta:
                    r = "Ecco a te una bella playlist!"
                elif "assurdo" in richiesta:
                    r = {"nome": "<b>x</b>" * 40, "generi": ["rap", "zzz", "Hip Hop"], "bpm": [0, 1000],
                         "anni": [3000, 1200], "durata_minuti": 99999, "italiano": "sì", "energia": "altissima",
                         "brani": ["Brano inventato - Nessuno"], "artisti": "Vasco Rossi"}
                elif "salita" in richiesta:
                    r = {"nome": "Salita pop", "generi": ["pop"], "bpm": [140, 180], "energia": "alta",
                         "attivita": ["handbike: salita e scatti"], "durata_minuti": 40}
                else:
                    r = {"nome": "Prova", "generi": ["pop"]}
            self._rispondi({"response": r if isinstance(r, str) else json.dumps(r), "done": True})
        finally:
            with FintaOllama.blocco:
                FintaOllama.insieme -= 1

    def _rispondi(self, o):
        corpo = json.dumps(o).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(corpo)))
        self.end_headers()
        self.wfile.write(corpo)

    def log_message(self, *x):
        pass


def carica_modulo(nome):
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(nome, SERVER)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


class FintaLibreria:
    """Quanto basta di Libreria per le playlist: brani del catalogo (con le chiavi interne _p e _f)."""

    def __init__(self, brani):
        self.brani = {b["id"]: b for b in brani}
        self.blocco = threading.Lock()
        self.ultima, self.letture = 1.0, 1


def voce(i, titolo, artista, anno="", genere="", durata=200, added=0, album="", cover=None):
    return {"id": i, "title": titolo, "artist": artista, "album": album, "year": anno, "genre": genere,
            "duration": durata, "added": added, "cover": cover, "_p": "/x/" + i + ".mp3", "_f": "1:1"}


def scheda(m, **k):
    s = {"v": m.TEM_VERSIONE, "mb": "fatto", "audio": "fatto", "av": m.TEM_AUDIO_V, "ia": "fatto", "f": "1:1", "generi": [],
         "etichette": [], "italiano": None, "anno": None, "bpm": None, "energia": None, "regolarita": None}
    s.update(k)
    return s


class TestRegoleAtlante(unittest.TestCase):
    """Le regole delle playlist di Atlante su brani con dati finti, le modifiche di Samuele e i criteri dell'IA."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_tematiche")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-tematiche-")
        m = self.m
        anno = time.localtime().tm_year
        m.LIB = FintaLibreria([
            voce("a", "Ain't My Fault", "Zara Larsson", added=5, cover="z.jpg"),
            voce("b", "Albachiara", "Vasco Rossi", anno="2004", added=4, cover="v.jpg"),
            voce("c", "Last Christmas", "Wham!", anno="1984", added=3),   # senza scheda: solo catalogo
            voce("d", "Brano di quest'anno", "Qualcuno", anno=str(anno), added=2, genere="Hip-Hop/Rap"),
            voce("e", "Lento", "Calmo", added=1)])
        self.t = m.Tematiche(os.path.join(self.base, "tematiche"))
        self.t.schede = {
            "a": scheda(m, generi=["pop", "dance"], italiano=False, anno=2016, bpm=150.2, energia=0.85, regolarita=0.9),
            "b": scheda(m, generi=["rock"], italiano=True, anno=1979, bpm=120.0, energia=0.55, regolarita=0.7),
            "e": scheda(m, mb="sconosciuto", generi_ia=["classica"], italiano_ia=False, bpm=70.0, energia=0.12,
                        regolarita=0.3)}

    def tearDown(self):
        self.m.LIB = None
        shutil.rmtree(self.base, ignore_errors=True)

    def playlist(self):
        el = self.t.elenco("p")
        return {p["id"]: p for g in el["gruppi"] for p in g["playlist"]}, [g["id"] for g in el["gruppi"]]

    def test_regole_predefinite(self):
        gruppi, nomi, errori = self.m.regole_atlante()
        self.assertEqual(errori, [])
        self.assertEqual([g["id"] for g in gruppi], ["generi", "umore", "attivita", "ritmo", "epoche", "momenti", "feste", "focus", "relax-e-chill", "occasioni"])
        conta = {g["id"]: len(g["playlist"]) for g in gruppi}
        self.assertEqual((conta["generi"], conta["umore"], conta["attivita"], conta["ritmo"]), (30, 15, 12, 12))
        self.assertEqual(set(nomi), set(self.m.GENERI))   # i generi del file sono quelli del programma
        pl = {p["id"]: p for g in gruppi for p in g["playlist"]}
        # i mood chiesti da Samuele in cima a «Umore», e tutti quelli della Home dell'app esistono
        umore = next(g for g in gruppi if g["id"] == "umore")["playlist"]
        self.assertEqual([p["nome"] for p in umore[:3]], ["Focus", "Rilassamento", "Attivazione"])
        self.assertTrue(set(self.m.UMORI_APP) <= set(pl), set(self.m.UMORI_APP) - set(pl))
        self.assertEqual(pl["attivita-handbike-salita"]["nome"], "Handbike: salita e scatti")
        self.assertEqual(pl["attivita-handbike-salita"]["regola"]["bpm"], [140, 180])
        self.assertGreaterEqual(pl["attivita-handbike-salita"]["regola"]["energia"][0], 0.7)
        self.assertEqual(pl["attivita-handbike-ritmo"]["nome"], "Handbike: ritmo costante")
        self.assertIn("regolarita", pl["attivita-handbike-ritmo"]["regola"])
        self.assertEqual(len([p for p in pl if p.startswith("epoca-")]), 8)
        self.assertEqual(len([p for p in pl if p.startswith("momento-")]), 6)

    def test_ritmo_fasce_di_bpm(self):
        """Ritmo (BPM): fasce fino a 80, 80–90, 90–100… senza buchi né sovrapposizioni, ognuna dal brano più lento."""
        gruppi, _, errori = self.m.regole_atlante()
        self.assertEqual(errori, [])
        ritmo = next(g for g in gruppi if g["id"] == "ritmo")
        fasce = [p["regola"]["bpm"] for p in ritmo["playlist"]]
        self.assertEqual(fasce[0], [0, 79.9])   # anche le ballate sotto i 60 (All of Me, 63; Your Song, 64)
        self.assertEqual(fasce[1:3], [[80, 89.9], [90, 99.9]])
        for (a, b), (c, _) in zip(fasce, fasce[1:]):
            self.assertAlmostEqual(c - b, 0.1)          # la fascia dopo parte subito dopo: nessun brano perso
        self.assertGreaterEqual(fasce[-1][1], 220)     # «Oltre 180» prende anche i più veloci
        self.assertTrue(all(p["ordine"] == "bpm" and p["nome"].endswith("BPM") for p in ritmo["playlist"]))
        # un BPM misurato (arrotondato a 0,1) sta in una fascia sola, anche sul confine
        prove = {p["id"]: p["_prova"] for p in ritmo["playlist"]}
        for bpm, attesa in ((55.0, "ritmo-060-080"), (70.0, "ritmo-060-080"), (79.9, "ritmo-060-080"), (80.0, "ritmo-080-090"),
                            (89.9, "ritmo-080-090"), (90.0, "ritmo-090-100"), (150.2, "ritmo-150-160"),
                            (180.0, "ritmo-180-oltre"), (189.9, "ritmo-180-oltre")):
            dentro = [i for i, f in prove.items() if f({"bpm": bpm})]
            self.assertEqual(dentro, [attesa], bpm)
        self.assertEqual([i for i, f in prove.items() if f({"bpm": None})], [])   # non ancora misurato: in nessuna
        # sui brani finti: a (150,2) b (120) e (70); c senza scheda non entra
        pl, _ = self.playlist()
        brani = lambda i: self.t.playlist(i, "p")["brani"] if i in pl else []   # noqa: E731
        self.assertEqual(brani("ritmo-150-160"), ["a"])
        self.assertEqual(brani("ritmo-120-130"), ["b"])
        self.assertEqual(brani("ritmo-060-080"), ["e"])
        self.assertNotIn("ritmo-090-100", pl)          # vuota: non compare
        self.assertFalse(any("c" in brani(i) for i in pl if i.startswith("ritmo-")))

    def test_un_brano_in_piu_playlist_e_vuote_nascoste(self):
        pl, gruppi = self.playlist()
        dove = lambda i: {p for p in pl if i in self.t.playlist(p, "p")["brani"]}   # noqa: E731
        self.assertTrue({"genere-pop", "genere-dance", "attivita-handbike-salita", "epoca-2010", "umore-energia"}
                        <= dove("a"), dove("a"))
        self.assertNotIn("genere-pop-italiano", dove("a"))
        self.assertTrue({"genere-rock", "genere-rock-italiano", "epoca-70", "umore-nostalgia"} <= dove("b"), dove("b"))
        self.assertNotIn("epoca-2000", dove("b"))   # 2004 è l'anno della raccolta: conta l'uscita originale
        # senza scheda (MusicBrainz e audio non ancora fatti) valgono già titolo e anno dei tag
        self.assertEqual(dove("c"), {"epoca-80", "momento-natale", "momento-inverno", "umore-nostalgia"})
        self.assertTrue({"genere-rap", "epoca-anno", "epoca-2020"} <= dove("d"), dove("d"))
        self.assertTrue({"genere-classica", "umore-calma", "attivita-sonno"} <= dove("e"), dove("e"))   # genere dall'IA
        # le playlist vuote non compaiono, e neanche un gruppo tutto vuoto
        for vuota in ("genere-metal", "genere-kpop", "epoca-60", "momento-estate"):
            self.assertNotIn(vuota, pl)
            self.assertIsNone(self.t.playlist(vuota, "p"))
        self.assertEqual(pl["attivita-handbike-salita"]["n"], 1)   # anche con un brano solo
        self.assertEqual(pl["genere-pop"]["copertine"], ["z.jpg"])
        self.t.schede = {}
        self.t.versione += 1
        self.t._cache = None
        pl, gruppi = self.playlist()
        self.assertNotIn("attivita", gruppi)   # senza misure dell'audio nessuna attività

    def test_regole_ritoccate(self):
        with open(os.path.join(self.base, "tematiche", "regole.json"), "w", encoding="utf-8") as f:
            json.dump({"gruppi": [
                {"id": "attivita", "playlist": [
                    {"id": "attivita-handbike-salita", "regola": {"bpm": [100, 125]}},
                    {"id": "attivita-mia", "nome": "La mia salita", "regola": {"bpm": [149, 151]}},
                    {"id": "attivita-rotta", "nome": "Rotta", "regola": {"bpm": [100], "colore": "blu"}}]},
                {"id": "generi", "playlist": [{"id": "genere-pop", "nascosta": True}]}]}, f)
        pl, _ = self.playlist()
        self.assertEqual(self.t.playlist("attivita-handbike-salita", "p")["brani"], ["b"])
        self.assertEqual(pl["attivita-handbike-salita"]["nome"], "Handbike: salita e scatti")   # il nome resta
        self.assertEqual(self.t.playlist("attivita-mia", "p")["brani"], ["a"])
        self.assertNotIn("genere-pop", pl)
        self.assertNotIn("attivita-rotta", pl)   # una regola sbagliata si salta, le altre restano
        errori = self.t.elenco("p")["stato"]["errori_regole"]
        self.assertTrue(any("Rotta" in e and "colore" in e for e in errori), errori)
        self.assertIn("genere-rock", pl)

    def test_prova_su_un_campione(self):
        # ATLANTE_TEMATICHE_PROVA=2: il lavoro in sottofondo fa solo due brani (sempre gli stessi), da controllare a mano
        self.t.prova = 2
        x = self.t._prossimo()
        self.assertIn(x[0], ("a", "b"))
        for i in ("a", "b"):
            self.t.schede[i].update(t=self.m.LIB.brani[i]["title"], a=self.m.LIB.brani[i]["artist"])
        self.assertIsNone(self.t._prossimo())   # c, d, e restano da fare, ma sono fuori dalla prova
        self.assertEqual(self.t.stato()["totale"], 2)
        righe = {r["titolo"]: r for r in self.t.campione()}
        self.assertEqual(set(righe), {"Ain't My Fault", "Albachiara"})
        z = righe["Ain't My Fault"]
        self.assertEqual((z["artista"], z["bpm"], z["energia"], z["italiano"], z["fonte"]),
                         ("Zara Larsson", 150.2, 0.85, False, "musicbrainz"))
        self.assertIn("Handbike: salita e scatti", z["playlist"])

    def test_niente_giri_a_vuoto(self):
        # senza ffmpeg, con l'IA spenta o con un errore imprevisto il lavoro non riprova subito lo stesso brano
        m, t = self.m, self.t
        t.schede = {}
        with unittest.mock.patch.object(t.mb, "brano", lambda *a: None), \
                unittest.mock.patch.object(m, "_misura_in_processo", lambda p, d: {"senza_ffmpeg": True}), \
                unittest.mock.patch.object(m, "_chiedi_ia", side_effect=m.ErroreExtra(503, "IA spenta")):
            for _ in range(5):
                t.un_brano(*t._prossimo())
            self.assertIsNone(t._prossimo())
        self.assertEqual({s["audio"] for s in t.schede.values()}, {"attesa"})
        self.assertEqual({s.get("ia") for i, s in t.schede.items() if i != "c"}, {"attesa"})
        t.schede = {}
        with unittest.mock.patch.object(t.mb, "brano", side_effect=KeyError("imprevisto")):
            for _ in range(5):
                t.un_brano(*t._prossimo())
            self.assertIsNone(t._prossimo())
            with unittest.mock.patch.object(m.time, "time", return_value=time.time() + m.TEM_RIPROVA + 1):
                self.assertIsNotNone(t._prossimo())   # dopo qualche ora si riprova

    def test_ritmi_e_buonumore(self):
        # per «Per ritmo» (anche senza rete, nell'app) e «Mettimi di buonumore»: i dati dell'audio di ogni brano misurato
        self.t.schede["a"]["modo"] = 1
        self.t.schede["a"]["db"] = -9.04   # il volume misurato: per il volume uniforme nell'app
        r = self.t.ritmi()
        self.assertEqual(r["ritmi"]["a"][:5], [150.2, 0.9, 0.85, 1, -9.0])
        self.assertIsNone(r["ritmi"]["b"][4])   # misurato prima che si tenesse il volume
        self.assertEqual(set(r["ritmi"]), {"a", "b", "e"})   # c e d non hanno ancora l'audio misurato
        # «Mood» nell'app: le playlist non vuote di UMORI_APP, nel loro ordine, e un bit per ognuna in ogni brano
        ids = [u["id"] for u in r["umori"]]
        self.assertEqual(ids, [u for u in self.m.UMORI_APP if u in ids])
        self.assertEqual(r["umori"][0], {"id": "umore-focus", "nome": "Focus"})
        umori = lambda i: {u for k, u in enumerate(ids) if r["ritmi"][i][5] & (1 << k)}   # noqa: E731
        self.assertEqual(umori("a"), {"umore-attivazione"})   # 150 BPM, energia alta, battito netto
        self.assertEqual(umori("b"), {"umore-focus"})         # rock a 120 con energia media e battito costante
        self.assertEqual(umori("e"), {"umore-focus", "umore-rilassamento", "attivita-sonno"})   # classica lenta e piano
        # un brano con un mood dalle etichette ma senza audio misurato: c'è, senza BPM (non entra in «Per ritmo»)
        self.t.schede["c"] = scheda(self.m, audio="attesa", etichette=["relaxing"])
        self.t.versione += 1
        r = self.t.ritmi()
        ids = [u["id"] for u in r["umori"]]
        self.assertEqual(r["ritmi"]["c"][0], None)
        self.assertTrue(r["ritmi"]["c"][5] & (1 << ids.index("umore-rilassamento")))
        self.assertEqual(r["misurati"], 3)   # «c» non è misurato
        self.assertEqual(dict((i, p) for i, p in r["buonumore"]), {"a": 2})   # Energia e Buonumore; modo maggiore pesa di più
        del self.t.schede["c"]
        self.t.schede["e"]["modo"] = -1
        self.t.versione += 1
        pl = {p["id"] for g in self.t.elenco("p")["gruppi"] for p in g["playlist"]}
        with open(os.path.join(self.base, "tematiche", "regole.json"), "w", encoding="utf-8") as f:
            json.dump({"gruppi": [{"id": "umore", "playlist": [{"id": "umore-minore", "nome": "In minore",
                                                                 "regola": {"modo": "minore"}}]}]}, f)
        self.assertEqual(self.t.playlist("umore-minore", "p")["brani"], ["e"])
        self.assertTrue(pl)

    def test_generi_dalle_etichette(self):
        g = self.m._generi_da_testo
        self.assertEqual(g("Hip-Hop/Rap"), {"rap"})
        self.assertEqual(g("trap italiana"), {"trap", "rap"})
        self.assertEqual(g("dance-pop"), {"dance", "pop"})
        self.assertEqual(g("R&B"), {"rnb"})
        self.assertEqual(g("K-Pop"), {"kpop", "pop"})
        self.assertEqual(g("Deep House"), {"house", "elettronica"})
        self.assertEqual(g("Colonne sonore"), {"classica"})
        self.assertEqual(g("dancehall"), {"reggae"})
        self.assertEqual(g("christmas"), set())

    def test_criteri_ia_e_valori_assurdi(self):
        m = self.m
        gruppi, nomi, _ = m.regole_atlante()
        c = m.criteri_da_ia(json.dumps({"nome": "<b>x</b>" * 40, "generi": ["rap", "zzz", "Hip Hop", "Reggaeton e latino"],
                                        "bpm": [0, 1000], "anni": [3000, 1200], "durata_minuti": 99999,
                                        "italiano": "sì", "energia": "altissima", "brani": ["Brano inventato"],
                                        "attivita": ["handbike: salita e scatti", "volare"], "artisti": "Vasco Rossi"}),
                            "x", gruppi, nomi)
        self.assertEqual(c["generi"], ["rap", "latino"])
        self.assertIsNone(c["bpm"])      # da 0 a 1000: nessun limite vero
        self.assertIsNone(c["anni"])
        self.assertEqual(c["durata_minuti"], 240)
        self.assertIs(c["italiano"], True)
        self.assertIsNone(c["energia"])
        self.assertEqual(c["temi"], ["attivita-handbike-salita"])
        self.assertEqual(c["artisti"], ["Vasco Rossi"])
        self.assertLessEqual(len(c["nome"]), 60)
        self.assertNotIn("brani", c)     # l'IA non sceglie brani
        c = m.criteri_da_ia('Ecco: {"bpm": [180, 140], "anni": [1985, 2999], "durata_minuti": -5, "energia": "Bassa"} ok',
                            "musica calma per cena", gruppi, nomi)
        self.assertEqual((c["bpm"], c["anni"], c["durata_minuti"], c["energia"]),
                         ([140, 180], [1985, time.localtime().tm_year], 60, [0.0, 0.45]))
        self.assertEqual(c["nome"], "Musica calma per cena")
        with self.assertRaises(m.ErroreExtra) as e:
            m.criteri_da_ia("non so", "x", gruppi, nomi)
        self.assertEqual(e.exception.codice, 502)

    def test_scelta_dei_brani(self):
        import random
        m = self.m
        anno = time.localtime().tm_year
        dati = []
        for i in range(60):
            d = m._dati_brano("r%02d" % i, voce("r%02d" % i, "Rap %d" % i, "Rapper %d" % (i % 10), durata=180),
                              scheda(m, generi=["rap"], italiano=i % 2 == 0, bpm=100.0 + i, energia=0.5 + i / 200), anno)
            dati.append(d)
        c = {"nome": "x", "generi": ["rap"], "escludi_generi": [], "temi": [], "bpm": [140, 180], "anni": None,
             "artisti": [], "italiano": True, "energia": None, "durata_minuti": 20}
        r = m.scegli_brani(c, dati, [], random.Random(1))
        scelti = [d for d in dati if d["id"] in r["brani"]]
        self.assertTrue(scelti)
        self.assertTrue(all(d["italiano"] and 140 <= d["bpm"] <= 180 for d in scelti))
        self.assertGreaterEqual(r["durata"], 9 * 60)   # 10 brani italiani tra 140 e 159 BPM: tutti
        self.assertLessEqual(max(collections.Counter(d["artista"] for d in scelti).values()), 3)
        c.update(bpm=[170, 175], durata_minuti=60)   # nessuno: si allarga con misura e lo si dice
        r = m.scegli_brani(c, dati, [], random.Random(1))
        self.assertEqual(sorted(r["brani"]), ["r56", "r58"])
        self.assertIn("Pochi brani con questi BPM: ho allargato a 155–190", r["note"])
        self.assertTrue(any("minuti" in n for n in r["note"]), r["note"])
        c.update(bpm=[195, 200])   # più veloci di tutti: niente brani lenti al loro posto
        self.assertEqual(m.scegli_brani(c, dati, [], random.Random(1))["brani"], [])
        senza = [dict(d, bpm=None, energia=None) for d in dati]   # audio non ancora misurato: BPM ignorati
        r = m.scegli_brani(c, senza, [], random.Random(1))
        self.assertTrue(r["brani"])
        self.assertTrue(any("non hanno ancora BPM" in n for n in r["note"]), r["note"])
        c.update(generi=["metal"], bpm=None)
        r = m.scegli_brani(c, dati, [], random.Random(1))
        self.assertEqual(r["brani"], [])
        self.assertIn("Nella libreria non ho trovato brani così", r["note"])
        c.update(generi=[], artisti=["Rapper 3", "Nessuno Mai"], italiano=None)
        r = m.scegli_brani(c, dati, [], random.Random(1))
        self.assertTrue(r["brani"] and all(d["artista"] == "rapper 3" for d in dati if d["id"] in r["brani"]))
        self.assertTrue(any("Nessuno Mai" in n for n in r["note"]), r["note"])

    def test_su_misura(self):
        import random
        m = self.m
        anno = time.localtime().tm_year
        dati = [m._dati_brano("p%d" % i, voce("p%d" % i, "Pop %d" % i, "Pop %d" % (i % 8)),
                              scheda(m, generi=["pop"], energia=0.7), anno) for i in range(30)]
        dati += [m._dati_brano("j%d" % i, voce("j%d" % i, "Jazz %d" % i, "Jazz %d" % i),
                               scheda(m, generi=["jazz"], energia=0.2), anno) for i in range(30)]
        r = m.su_misura([{"id": "p1", "n": 30}, {"id": "p2", "n": 5, "fav": True}, {"id": "inventato", "n": 99}],
                        dati, random.Random(2))
        scelti = set(r["brani"])
        self.assertTrue(scelti and all(i.startswith("p") for i in scelti), scelti)
        self.assertTrue(scelti - {"p1", "p2"})   # anche brani che non ha ancora ascoltato
        self.assertEqual(r["generi"], ["pop"])
        with self.assertRaises(m.ErroreExtra) as e:
            m.su_misura([], dati, random.Random(2))
        self.assertEqual(e.exception.codice, 409)


class TestMisuraAudio(unittest.TestCase):
    """BPM, energia e regolarità misurati sull'audio (beatGrid dell'app portato in Python), su audio finto."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_audio")

    def misura(self, bpm, ampiezza, rumore, secondi=30.0, da=0.0):
        x = [v / 32768.0 for v in sintesi(bpm, ampiezza, rumore, secondi, da)]
        return self.m.griglia_battiti(x, 11025)

    def test_griglia_battiti(self):
        for bpm in (150, 128, 95):
            g = self.misura(bpm, 0.8, 0.05)
            self.assertAlmostEqual(g["bpm"], bpm, delta=1.0, msg=g)
            self.assertGreater(g["c"], 3, g)
        self.assertIsNone(self.misura(120, 0.8, 0.05, secondi=7))   # meno di 8 s: niente
        self.assertLess(self.misura(0, 0, 0.3)["c"], 1.5)          # solo fruscio: nessun battito sicuro

    def test_tonalita(self):
        import math

        def accordi(seq, secondi=16, hz=11025):   # accordi tenuti, uno ogni pochi secondi, con un piccolo battito
            x, n = [], int(secondi / len(seq) * hz)
            for note in seq:
                fr = [440 * 2 ** ((p - 69) / 12.0) for p in note]
                x += [sum(0.2 * math.sin(2 * math.pi * f * i / hz) for f in fr) * (1 - (i % 5512) / 11024.0) for i in range(n)]
            return x
        m = self.m
        do, fa, sol = [60, 64, 67, 72], [65, 69, 72, 77], [67, 71, 74, 79]
        la_m, re_m, mi = [57, 60, 64, 69], [62, 65, 69, 74], [64, 68, 71, 76]
        self.assertEqual(m.tonalita(m.griglia_battiti(accordi([do, fa, sol, do]), 11025)["spettro"], 11025), (1, "Do maggiore"))
        self.assertEqual(m.tonalita(m.griglia_battiti(accordi([la_m, re_m, mi, la_m]), 11025)["spettro"], 11025),
                         (-1, "La minore"))
        self.assertEqual(m.tonalita([0.0] * 464, 11025), (0, ""))

    def test_misura_brano(self):
        m = self.m
        chiesti = []

        def pezzo(percorso, da, durata, finto):
            chiesti.append(da)
            if da > finto.get("durata", 600):
                raise RuntimeError("ffmpeg: nessun audio")
            return wav(sintesi(finto["bpm"], finto["ampiezza"], finto["rumore"], min(durata, finto.get("durata", 600) - da), da))
        prove = {"forte": {"bpm": 150, "ampiezza": 0.9, "rumore": 0.3}, "piano": {"bpm": 80, "ampiezza": 0.15, "rumore": 0.005},
                 "fruscio": {"bpm": 0, "ampiezza": 0, "rumore": 0.3}}
        r = {}
        for (nome, finto), durata in zip(prove.items(), (200, 25, 70)):   # tre pezzi, uno, due
            with unittest.mock.patch.object(m, "_pezzo_wav", lambda p, da, d, f=finto: pezzo(p, da, d, f)):
                r[nome] = m.misura_audio("/x/" + nome + ".mp3", durata)
        self.assertEqual(chiesti, [35.0, 85.0, 135.0, 0.0, 9.5, 34.0])   # lontani da introduzione e finale
        self.assertEqual([r[x]["pezzi"] for x in prove], [3, 1, 2])
        self.assertAlmostEqual(r["forte"]["bpm"], 150, delta=1.0)
        self.assertGreaterEqual(r["forte"]["energia"], 0.7)
        self.assertGreaterEqual(r["forte"]["regolarita"], 0.8)
        self.assertLessEqual(r["piano"]["energia"], 0.45)
        self.assertLess(r["fruscio"]["regolarita"], 0.4)
        self.assertEqual(m._finestre(70), [9.5, 34.0])
        self.assertEqual(m._finestre(25), [0.0])
        self.assertEqual(m._finestre(5), [])
        with unittest.mock.patch.object(m, "_pezzo_wav", lambda p, da, d: None):
            self.assertEqual(m.misura_audio("/x/y.mp3", 200), {"senza_ffmpeg": True})
        self.assertEqual(r["forte"]["ottava"], "")   # un battito netto a 150: resta 150

    def test_ottava_giusta(self):
        """Ballate misurate al doppio e brani veloci misurati alla metà tornano al tempo che si batte col piede
        (provato su 136 brani veri dal tempo noto: nessuno peggiorato). Gli altri restano come sono."""
        o = self.m.ottava_giusta
        self.assertEqual(o(133.6, 1.54, 0.79, None), (66.8, "ballata"))   # Someone Like You: battito vago
        self.assertEqual(o(143.6, 1.96, 0.58, None), (71.8, "ballata"))   # Let It Be: un po' meno vago, ma piano
        self.assertEqual(o(152.0, 1.81, 0.91, None), (152.0, ""))        # Mr. Brightside: vago ma carico, resta
        self.assertEqual(o(126.0, 4.32, 0.88, None), (126.0, ""))        # Levels: battito netto
        self.assertEqual(o(116.5, 1.30, 0.40, None), (116.5, ""))        # sotto la fascia delle ballate al doppio
        self.assertEqual(o(85.5, 4.11, 0.96, 1.21), (171.0, "veloce"))    # Blinding Lights: rullante un battito dopo
        self.assertEqual(o(86.9, 4.5, 0.94, 0.92), (86.9, ""))            # Umbrella: rullante due battiti dopo
        self.assertEqual(o(86.9, 4.5, 0.94, None), (86.9, ""))            # senza la misura del rullante: resta
        self.assertEqual(o(95.8, 4.5, 1.0, 1.77), (95.8, ""))             # Shape of You: 191 sarebbe troppo
        self.assertEqual(o(None, None, None, None), (None, ""))

    def test_rullante_dopo(self):
        """Rock a 172 (cassa sull'1 e sul 3, rullante sul 2 e sul 4) contro hip hop a 86 (lo stesso schema a metà
        tempo): al tempo veloce il rullante arriva un battito dopo la cassa nel primo, due battiti dopo nel secondo."""
        fps, nf = 11025 / 128, 2600

        def colpi(bpm, quali, ogni):
            v, lag = [0.0] * nf, 60 * fps / bpm
            k = 0
            while k * lag < nf - 3:
                if k % ogni in quali:
                    f = int(round(k * lag))
                    v[f] += 1.0
                    v[f + 1] += 0.5
                k += 1
            return v
        rock = (colpi(172, (0,), 2), colpi(172, (1,), 2))           # cassa 1-3, rullante 2-4 a 172
        hiphop = (colpi(86, (0,), 2), colpi(86, (1,), 2))           # lo stesso a 86: tra cassa e rullante due battiti a 172
        self.assertGreater(self.m.rullante_dopo(rock, fps, 172), 1.15)
        self.assertLess(self.m.rullante_dopo(hiphop, fps, 172), 1.0)
        self.assertEqual(self.m.rullante_dopo(([0.0] * nf, [0.0] * nf), fps, 172), 1.0)   # silenzio: nessun parere

    def test_misura_all_ottava_giusta(self):
        """Il brano intero (tre pezzi): la regola guarda il tempo e le misure di tutto il brano, non di un pezzo solo."""
        m, fps = self.m, 11025 / 128

        def pezzo(bpm, c, bande=None):
            return {"bpm": bpm, "c": c, "flusso": 0.15, "db": -14.0, "spettro": [0.0] * 464, "fps": fps,
                    "bande": bande or ([0.0] * 2600, [0.0] * 2600)}

        def misura(pezzi):
            giri = iter(pezzi)
            with unittest.mock.patch.object(m, "_pezzo_wav", lambda p, da, d: b"RIFF"), \
                    unittest.mock.patch.object(m, "_campioni_wav", lambda b: []), \
                    unittest.mock.patch.object(m, "griglia_battiti", lambda x, sr: next(giri)):
                return m.misura_audio("/x/brano.mp3", 200)
        r = misura([pezzo(133.6, 1.5), pezzo(134.0, 1.6), pezzo(66.9, 1.4)])   # un pezzo già a metà: si piega sugli altri
        self.assertEqual((r["bpm"], r["ottava"]), (66.9, "ballata"))
        lag = 60 * fps / 171
        cassa, rullante = [0.0] * 2600, [0.0] * 2600
        for k in range(0, int(2590 / lag)):
            (cassa if k % 2 == 0 else rullante)[int(round(k * lag))] = 1.0
        r = misura([pezzo(85.5, 4.0, (cassa, rullante))] * 3)
        self.assertEqual((r["bpm"], r["ottava"]), (171.0, "veloce"))
        r = misura([pezzo(120.0, 4.0)] * 3)
        self.assertEqual((r["bpm"], r["ottava"]), (120.0, ""))


class TestMusicBrainz(unittest.TestCase):
    """Generi, paese e anno da un MusicBrainz finto: al più una richiesta al secondo, con il contatto nello User-Agent."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_mb")
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoMusicBrainz)
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_brani(self):
        m = self.m
        self.assertGreaterEqual(m.MB_INTERVALLO, 1.0)
        mb = m.MusicBrainz()
        FintoMusicBrainz.richieste = []
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_MUSICBRAINZ": "http://127.0.0.1:%d" % self.srv.server_address[1],
                                                   "ATLANTE_CONTATTO": "prove@atlante.example"}):
            with unittest.mock.patch.object(m, "MB_INTERVALLO", 0.3):
                v = mb.brano("Albachiara (Official Video)", "Vasco Rossi feat. Nessuno", "")
                v2 = mb.brano("Vita spericolata", "Vasco Rossi")
                z = mb.brano("Ain't My Fault", "Zara Larsson")
                self.assertIsNone(mb.brano("Brano misterioso", "Sconosciuto"))
                s = mb.brano("Brano spoglio", "Senza Genere")
        self.assertEqual((v["generi"], v["italiano"], v["anno"], v["paese"]), (["pop", "rock"], True, 1979, "IT"))
        self.assertEqual(v2["anno"], 1983)
        self.assertEqual((z["generi"], z["italiano"], z["anno"]), (["dance", "elettronica", "pop"], False, 2016))
        self.assertIn("dance pop", z["etichette"])
        self.assertEqual(s["generi"], ["elettronica", "pop"])   # dall'album, quando registrazione e artista non dicono niente
        percorsi = [p for _, p, _ in FintoMusicBrainz.richieste]
        self.assertEqual(len([p for p in percorsi if p.startswith("/ws/2/artist/art-vasco")]), 1)   # artista in memoria
        self.assertTrue(all(ua == "AtlanteMusica/1.0 ( prove@atlante.example )" for _, _, ua in FintoMusicBrainz.richieste))
        tempi = [t for t, _, _ in FintoMusicBrainz.richieste]
        self.assertTrue(all(b - a >= 0.29 for a, b in zip(tempi, tempi[1:])), tempi)
        # MusicBrainz che non risponde: un errore da riprovare, non «brano sconosciuto»
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_MUSICBRAINZ": "http://127.0.0.1:%d" % porta_libera()}):
            with self.assertRaises(m.ErroreMB):
                mb.brano("Albachiara", "Vasco Rossi")


# afconvert finto (come quello di macOS): `afconvert -f WAVE -d LEI16@11025 -c 1 <brano> <uscita>`; scrive l'audio di
# SINTESI con i valori di <brano>.finto.json. Con AFC_SOLO_STEREO=1 non sa fare «@hz» né «-c»: con -d LEI16 scrive un WAV
# stereo a 44100 Hz (il resto lo deve fare Python). Ogni chiamata si segna in afconvert.log.
FINTO_AFCONVERT = SINTESI + r'''
import json, os
a = sys.argv[1:]
with open(os.path.join(os.environ["FINTO_DIR"], "afconvert.log"), "a") as f:
    f.write(json.dumps(a) + "\n")
if a[:2] != ["-f", "WAVE"] or "-d" not in a:
    sys.exit(2)
fmt = a[a.index("-d") + 1]
stereo = os.environ.get("AFC_SOLO_STEREO") == "1"
if stereo and ("@" in fmt or "-c" in a):
    sys.stderr.write("formato non supportato\n")
    sys.exit(1)
ingresso, uscita = a[-2], a[-1]
with open(ingresso + ".finto.json") as f:
    c = json.load(f)
if stereo:
    x = sintesi(c["bpm"], c.get("ampiezza", 0.5), c.get("rumore", 0.02), c["durata"], hz=44100)
    d = array.array("h")
    for v in x:
        d.append(v)
        d.append(v // 2)
    if sys.byteorder == "big":
        d.byteswap()
    b = d.tobytes()
    out = (b"RIFF" + struct.pack("<I", 36 + 12 + len(b)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 2, 44100, 44100 * 4, 4, 16)
           + b"FLLR" + struct.pack("<I", 4) + b"\0\0\0\0" + b"data" + struct.pack("<I", len(b)) + b)
else:
    hz = int(fmt.split("@")[1])
    out = wav(sintesi(c["bpm"], c.get("ampiezza", 0.5), c.get("rumore", 0.02), c["durata"], hz=hz), hz)
with open(uscita, "wb") as f:
    f.write(out)
'''


class TestMisuraSenzaFfmpeg(unittest.TestCase):
    """I BPM anche su un Mac senza ffmpeg: afconvert (c'è su ogni Mac) decodifica il brano una volta sola."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_afconvert")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-afconvert-")
        self.afc = os.path.join(self.base, "afconvert")
        with open(self.afc, "w", encoding="utf-8") as f:
            f.write("#!%s\n%s" % (sys.executable, FINTO_AFCONVERT))
        os.chmod(self.afc, 0o755)
        self.m._AFC_ULTIMO.clear()

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def brano(self, nome, bpm, durata):
        p = os.path.join(self.base, nome)
        with open(p, "wb") as f:
            f.write(b"finto")
        with open(p + ".finto.json", "w") as f:
            json.dump({"bpm": bpm, "ampiezza": 0.6, "rumore": 0.02, "durata": durata}, f)
        return p

    def misura(self, percorso, durata, **amb):
        prog = lambda n: None if n == "ffmpeg" else self.afc if n == "afconvert" else shutil.which(n)   # noqa: E731
        with unittest.mock.patch.object(self.m, "_programma", prog), \
                unittest.mock.patch.dict(os.environ, dict(amb, FINTO_DIR=self.base)):
            return self.m.misura_audio(percorso, durata)

    def chiamate(self):
        try:
            with open(os.path.join(self.base, "afconvert.log")) as f:
                return [json.loads(r) for r in f]
        except OSError:
            return []

    def test_afconvert_mono_11025(self):
        r = self.misura(self.brano("a.mp3", 128, 150), 150)
        self.assertEqual(r["pezzi"], 3)
        self.assertAlmostEqual(r["bpm"], 128, delta=1.5)
        self.assertEqual(len(self.chiamate()), 1)   # tre pezzi, una decodifica sola
        self.assertEqual(self.chiamate()[0][:6], ["-f", "WAVE", "-d", "LEI16@11025", "-c", "1"])

    def test_afconvert_che_non_cambia_formato(self):
        # afconvert che dà solo il WAV com'è (stereo, 44100 Hz): mono e 11025 Hz li fa Python
        r = self.misura(self.brano("b.mp3", 100, 75), 75, AFC_SOLO_STEREO="1")
        self.assertAlmostEqual(r["bpm"], 100, delta=1.5)
        self.assertEqual([c[2:4] for c in self.chiamate()], [["-d", "LEI16@11025"], ["-d", "LEI16"]])

    def test_senza_ffmpeg_ne_afconvert(self):
        with unittest.mock.patch.object(self.m, "_programma", lambda n: None):
            self.assertEqual(self.m.misura_audio(self.brano("c.mp3", 120, 100), 100), {"senza_ffmpeg": True})

    def test_afconvert_rotto(self):
        with open(self.afc, "w") as f:
            f.write("#!/bin/sh\necho rotto >&2\nexit 1\n")
        r = self.misura(self.brano("d.mp3", 120, 100), 100)
        self.assertIsNone(r["bpm"])   # nessun pezzo letto: niente BPM, ma niente blocchi
        self.assertEqual(r["pezzi"], 0)

    @unittest.skipUnless(sys.platform == "darwin" and os.path.exists("/usr/bin/afconvert"), "solo sul Mac")
    def test_afconvert_vero_del_mac(self):
        p = os.path.join(self.base, "vero.wav")
        x = array.array("h", sintesi(120, 0.6, 0.02, 90, hz=44100))
        with open(p, "wb") as f:
            f.write(wav(x, 44100))
        prog = lambda n: None if n == "ffmpeg" else shutil.which(n, path=self.m._percorso_programmi())   # noqa: E731
        with unittest.mock.patch.object(self.m, "_programma", prog):
            r = self.m.misura_audio(p, 90)
        self.assertAlmostEqual(r["bpm"], 120, delta=1.5)


FINTO_SIPS = r"""
import json, os, sys
a = sys.argv[1:]
with open(os.path.join(os.path.dirname(os.path.abspath(sys.argv[0])), "sips.log"), "a") as f:
    f.write(json.dumps(a) + "\n")
if os.environ.get("SIPS_ROTTO"):
    sys.exit(1)
orig, out = a[a.index("--out") - 1], a[a.index("--out") + 1]
with open(orig, "rb") as f:
    dati = f.read()
with open(out, "wb") as f:
    f.write(b"\xff\xd8RIDOTTA-" + a[a.index("-Z") + 1].encode() + b"-" + dati + bytes(100))
"""


class TestCopertineRidotte(unittest.TestCase):
    """Le copertine piccole per l'app (12/11): sull'iPhone le copertine grandi (3000x3000, 36 MB l'una da aperte) mentre
    scaricava facevano chiudere la pagina a Safari («Si è verificato ripetutamente un errore»). Il Mac ne fa una copia
    ridotta con sips, una volta sola, e la rifà se la copertina cambia."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_copertine")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-copertine-")
        self.sips = os.path.join(self.base, "sips")
        _scrivi_programma(self.sips, FINTO_SIPS)
        self.orig = os.path.join(self.base, "abc123.png")
        with open(self.orig, "wb") as f:
            f.write(b"COPERTINA")

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def riduci(self, lato, programma="sips", **amb):
        prog = lambda n: self.sips if n == programma else None   # noqa: E731
        with unittest.mock.patch.object(self.m, "_programma", prog), unittest.mock.patch.dict(os.environ, amb):
            return self.m._copertina_ridotta(self.orig, lato)

    def chiamate(self):
        try:
            with open(os.path.join(self.base, "sips.log")) as f:
                return [json.loads(r) for r in f]
        except OSError:
            return []

    def test_fatta_una_volta(self):
        r = self.riduci(640)
        self.assertEqual(r, os.path.join(self.base, "ridotte", "640", "abc123.jpg"))
        with open(r, "rb") as f:
            self.assertTrue(f.read().startswith(b"\xff\xd8RIDOTTA-640-COPERTINA"))
        self.assertEqual(self.chiamate()[0][:7], ["-Z", "640", "-s", "format", "jpeg", "-s", "formatOptions"])
        self.assertEqual(self.riduci(640), r)
        self.assertEqual(len(self.chiamate()), 1)   # la seconda volta c'è già
        self.assertEqual([n for n in os.listdir(os.path.dirname(r))], ["abc123.jpg"])   # nessun file a metà

    def test_rifatta_se_la_copertina_cambia(self):
        r = self.riduci(320)
        with open(self.orig, "wb") as f:
            f.write(b"NUOVA")
        os.utime(self.orig, (time.time() + 60, time.time() + 60))
        self.assertEqual(self.riduci(320), r)
        with open(r, "rb") as f:
            self.assertIn(b"NUOVA", f.read())
        self.assertEqual(len(self.chiamate()), 2)

    def test_quando_non_si_puo(self):
        self.assertIsNone(self.riduci(500))   # misura non prevista: niente copie a caso sul disco
        self.assertIsNone(self.riduci(640, programma="niente"))   # sips manca (non è un Mac)
        self.assertIsNone(self.riduci(640, SIPS_ROTTO="1"))   # sips non riesce: la copertina com'è
        self.assertEqual(os.listdir(os.path.join(self.base, "ridotte", "640")), [])
        self.assertFalse(os.path.exists(os.path.join(self.base, "ridotte", "500")))

    @unittest.skipUnless(sys.platform == "darwin" and os.path.exists("/usr/bin/sips"), "solo sul Mac")
    def test_sips_vero_del_mac(self):
        import zlib
        w, h = 900, 700   # un PNG vero (grigio), più grande della copia
        righe = b"".join(b"\x00" + bytes([128]) * w for _ in range(h))
        def pezzo(t, d):
            return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
        with open(self.orig, "wb") as f:
            f.write(b"\x89PNG\r\n\x1a\n" + pezzo(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0))
                    + pezzo(b"IDAT", zlib.compress(righe)) + pezzo(b"IEND", b""))
        prog = lambda n: shutil.which(n, path=self.m._percorso_programmi())   # noqa: E731
        with unittest.mock.patch.object(self.m, "_programma", prog):
            r = self.m._copertina_ridotta(self.orig, 320)
        self.assertTrue(r)
        with open(r, "rb") as f:
            self.assertEqual(f.read(2), b"\xff\xd8")   # un JPEG
        out = subprocess.run(["/usr/bin/sips", "-g", "pixelWidth", "-g", "pixelHeight", r], capture_output=True,
                             text=True).stdout
        lati = dict(re.findall(r"pixel(Width|Height): (\d+)", out))
        self.assertEqual(lati.get("Width"), "320", out)
        self.assertIn(lati.get("Height"), ("248", "249"), out)   # 700 x 320/900, arrotondato da sips


class TestLottiInsieme(unittest.TestCase):
    """L'audio di più brani si misura insieme (un processo ciascuno): con 20 000 brani uno alla volta ci vorrebbero
    giorni. Le schede restano giuste e le scrive un filo solo."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_lotti")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-lotti-")
        m = self.m
        m.LIB = FintaLibreria([voce(k, "Brano " + k, "Artista " + k, added=n) for n, k in enumerate("abcd")])
        self.t = m.Tematiche(os.path.join(self.base, "tematiche"))
        self.t.mb.brano = lambda *a: {"generi": ["pop"], "italiano": False, "anno": 2020}

    def tearDown(self):
        self.m.LIB = None
        shutil.rmtree(self.base, ignore_errors=True)

    def test_rimisura_con_la_misura_nuova(self):
        """Una misura dell'audio più vecchia (senza «av» o con un'altra versione) si rifà, solo l'audio e dopo i brani
        mai misurati, anche se questi hanno una data più vecchia (un file scaricato può tenere la data dell'uscita)."""
        m, t = self.m, self.t
        vecchia = dict(scheda(m, bpm=134.0, energia=0.4, regolarita=0.3), t="Brano d", a="Artista d")
        del vecchia["av"]
        t.schede = {"d": vecchia, "b": dict(scheda(m, bpm=100.0), t="Brano b", a="Artista b"),
                    "c": dict(scheda(m, bpm=120.0, av=1), t="Brano c", a="Artista c")}   # a: mai misurato (il più vecchio)
        self.assertEqual(t._passi(t.schede["d"], m.LIB.brani["d"], time.time()), ["audio"])   # MusicBrainz no
        self.assertEqual(t._passi(t.schede["b"], m.LIB.brani["b"], time.time()), [])
        self.assertEqual([x[0] for x in t._prossimi(4)], ["a", "d", "c"])

        def misura(percorso, durata):
            return {"bpm": 67.0, "energia": 0.4, "regolarita": 0.3, "db": -15.0, "modo": 1, "tonalita": "Do maggiore",
                    "ottava": "ballata"}
        with unittest.mock.patch.object(m, "_misura_in_processo", misura):
            t.un_lotto(t._prossimi(4))
        s = t.schede["d"]
        self.assertEqual((s["bpm"], s["av"], s["ottava"], s["mb"]), (67.0, m.TEM_AUDIO_V, "ballata", "fatto"))
        self.assertEqual(t.schede["b"]["bpm"], 100.0)   # già con la misura nuova: non rifatto
        self.assertEqual(t._prossimi(4), [])

    def test_lotto_misura_insieme(self):
        bpm = {"/x/a.mp3": 72.0, "/x/b.mp3": 95.0, "/x/c.mp3": 128.0, "/x/d.mp3": 175.5}
        insieme, ora, blocco = [0], [0], threading.Lock()

        def misura(percorso, durata):
            with blocco:
                ora[0] += 1
                insieme[0] = max(insieme[0], ora[0])
            time.sleep(0.4)
            with blocco:
                ora[0] -= 1
            return {"bpm": bpm[percorso], "energia": 0.5, "regolarita": 0.8, "db": -12.0, "modo": 1, "tonalita": "Do maggiore"}
        lotto = self.t._prossimi(4)
        self.assertEqual(len(lotto), 4)
        self.assertEqual(lotto[0][0], "d")   # i più nuovi prima
        t0 = time.time()
        with unittest.mock.patch.object(self.m, "_misura_in_processo", misura):
            self.t.un_lotto(lotto)
        self.assertGreaterEqual(insieme[0], 2)   # misurati insieme
        self.assertLess(time.time() - t0, 1.5)
        for k, p in (("a", "/x/a.mp3"), ("b", "/x/b.mp3"), ("c", "/x/c.mp3"), ("d", "/x/d.mp3")):
            s = self.t.schede[k]
            self.assertEqual((s["audio"], s["bpm"], s["mb"], s["generi"]), ("fatto", bpm[p], "fatto", ["pop"]))
        self.assertEqual(self.t._prossimi(4), [])
        r = self.t.ritmi()
        self.assertEqual((r["misurati"], r["totale"], r["attivo"]), (4, 4, False))
        self.assertEqual(sorted(v[0] for v in r["ritmi"].values()), sorted(bpm.values()))

    def test_un_brano_che_non_va_non_ferma_il_lotto(self):
        def misura(percorso, durata):
            if percorso == "/x/b.mp3":
                raise RuntimeError("misura non riuscita: file rotto")
            return {"bpm": 120.0, "energia": 0.5, "regolarita": 0.8, "db": -12.0, "modo": 0, "tonalita": ""}
        with unittest.mock.patch.object(self.m, "_misura_in_processo", misura):
            self.t.un_lotto(self.t._prossimi(4))
        self.assertEqual(self.t.schede["b"]["audio"], "errore")
        self.assertEqual([self.t.schede[k]["bpm"] for k in "acd"], [120.0, 120.0, 120.0])
        r = self.t.ritmi()
        self.assertEqual((r["misurati"], len(r["ritmi"])), (4, 3))   # anche quello rotto conta come visto


class TestTematicheAcceseDiSerie(unittest.TestCase):
    """Senza impostazioni il server misura BPM e generi in sottofondo; ATLANTE_TEMATICHE=0 lo spegne."""

    def stato(self, ambiente):
        base = tempfile.mkdtemp(prefix="atlante-tematiche-serie-")
        try:
            c = prepara_cartelle(base)
            # MusicBrainz chiuso: le prove non chiedono niente a quello vero
            amb = dict(ambiente, ATLANTE_MUSICBRAINZ="http://127.0.0.1:%d" % porta_libera())
            s = Server(base, c, ambiente=amb).avvia()
            try:
                return s.json("GET", "/api/extra/tematiche")["stato"]
            finally:
                s.ferma()
        finally:
            shutil.rmtree(base, ignore_errors=True)

    def test_acceso_di_serie(self):
        self.assertTrue(self.stato({"ATLANTE_TEMATICHE": None})["attivo"])

    def test_spento_con_zero(self):
        self.assertFalse(self.stato({"ATLANTE_TEMATICHE": "0"})["attivo"])


class TestTematicheServer(unittest.TestCase):
    """Il lavoro in sottofondo sul server vero (MusicBrainz, IA e ffmpeg finti), la ripresa dopo un riavvio, «Crea con
    l'IA» (una richiesta alla volta, limite al giorno), le condivise e gli invitati."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-tematiche-srv-")
        cls.c = prepara_cartelle(cls.base)
        p = os.path.join(cls.c["bin"], "ffmpeg")
        with open(p, "w", encoding="utf-8") as f:
            f.write("#!%s\n%s" % (sys.executable, FINTO_FFMPEG_AUDIO))
        os.chmod(p, 0o755)
        cls.mb = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoMusicBrainz)
        cls.ia = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintaOllama)
        for s in (cls.mb, cls.ia):
            threading.Thread(target=s.serve_forever, daemon=True).start()
        cls.c["porta_ollama"] = cls.ia.server_address[1]
        FintoMusicBrainz.richieste = []
        for nome, (titolo, artista, secondi, anno, audio) in {
                "Vasco Rossi - Albachiara.mp3": ("Albachiara", "Vasco Rossi", 70, "", (120, 0.4, 0.05)),
                "Zara Larsson - Ain't My Fault.mp3": ("Ain't My Fault", "Zara Larsson", 200, "", (150, 0.9, 0.3)),
                "Sconosciuto - Brano misterioso.mp3": ("Brano misterioso", "Sconosciuto", 70, "2019", (95, 0.3, 0.02)),
                "Mariah Carey - All I Want for Christmas Is You.mp3":
                    ("All I Want for Christmas Is You", "Mariah Carey", 70, "2010", (128, 0.6, 0.15))}.items():
            cls.brano(nome, titolo, artista, secondi, anno, audio)
        cls.ambiente = {"ATLANTE_MUSICBRAINZ": "http://127.0.0.1:%d" % cls.mb.server_address[1],
                        "ATLANTE_CONTATTO": "prove@atlante.example"}
        cls.s = cls.avvia()
        cls.m = carica_modulo("musica_libreria_tematiche_srv")
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def brano(cls, nome, titolo, artista, secondi, anno, audio):
        p = os.path.join(cls.c["musica"], nome)
        mp3_finto_tematiche(p, titolo, artista, secondi, anno)
        with open(p + ".finto.json", "w") as f:
            json.dump({"bpm": audio[0], "ampiezza": audio[1], "rumore": audio[2], "durata": secondi}, f)

    @classmethod
    def avvia(cls):
        with unittest.mock.patch.dict(os.environ, cls.ambiente):
            return Server(cls.base, cls.c, ["--tematiche", "--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.mb.shutdown()
        cls.ia.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def finito(self, quanti, tempo=120):
        st = aspetta(lambda: (lambda j: j["stato"] if j["stato"]["totale"] == quanti and
                              j["stato"]["fatti"] == quanti else None)(self.s.json("GET", "/api/extra/tematiche")), tempo, 0.5)
        self.assertIsNotNone(st, "classificazione non finita: %r\n%s" % (self.s.json("GET", "/api/extra/tematiche")["stato"],
                                                                       self.s.leggi_log()))
        return st

    def id_di(self, titolo):
        return [b["id"] for b in self.s.json("GET", "/api/musica/catalogo")["brani"] if b["title"] == titolo][0]

    def dove(self, titolo):
        i, el = self.id_di(titolo), self.s.json("GET", "/api/extra/tematiche")
        return {p["id"] for g in el["gruppi"] for p in g["playlist"]
                if i in self.s.json("GET", "/api/extra/tematiche/" + p["id"])["brani"]}

    def audio_misurati(self):
        try:
            with open(os.path.join(self.c["finto"], "ffmpeg-audio.log")) as f:
                return [json.loads(r)["i"] for r in f]
        except OSError:
            return []

    def test_1b_per_ritmo_e_fasce_di_bpm(self):
        """«Per ritmo» nell'app (api/extra/tematiche/ritmi) e le fasce «Ritmo (BPM)»: ogni brano misurato sta nella
        fascia del suo BPM e in nessun'altra; l'app sa quanti brani sono misurati e che il lavoro è acceso."""
        self.finito(4)
        r = self.s.json("GET", "/api/extra/tematiche/ritmi")
        self.assertEqual((r["misurati"], r["totale"], r["attivo"]), (4, 4, True))
        self.assertEqual(len(r["ritmi"]), 4)
        bpm = {i: v[0] for i, v in r["ritmi"].items()}
        attesi = {"Albachiara": 120, "Ain't My Fault": 150, "Brano misterioso": 95, "All I Want for Christmas Is You": 128}
        for titolo, b in attesi.items():
            self.assertAlmostEqual(bpm[self.id_di(titolo)], b, delta=2.5)
        el = self.s.json("GET", "/api/extra/tematiche")
        fasce = {p["id"]: set(self.s.json("GET", "/api/extra/tematiche/" + p["id"])["brani"])
                 for g in el["gruppi"] if g["id"] == "ritmo" for p in g["playlist"]}
        self.assertTrue(fasce)
        regole = {p["id"]: p["regola"]["bpm"] for g in self.m.regole_atlante()[0] if g["id"] == "ritmo" for p in g["playlist"]}
        for i, b in bpm.items():
            dove = [f for f, ids in fasce.items() if i in ids]
            self.assertEqual(len(dove), 1, (i, b, dove))
            a, z = regole[dove[0]]
            self.assertTrue(a <= b <= z, (b, dove))

    def test_1_classificazione(self):
        self.finito(4)
        self.assertTrue({"genere-rock", "genere-rock-italiano", "epoca-70"} <= self.dove("Albachiara"))
        zara = self.dove("Ain't My Fault")
        self.assertTrue({"genere-pop", "genere-dance", "epoca-2010", "attivita-handbike-salita", "umore-energia"} <= zara, zara)
        self.assertNotIn("genere-pop-italiano", zara)
        # MusicBrainz non lo conosce: il genere lo propone l'IA (i generi inventati si scartano)
        self.assertTrue({"genere-pop", "genere-pop-italiano", "epoca-2010"} <= self.dove("Brano misterioso"))
        mariah = self.dove("All I Want for Christmas Is You")
        self.assertTrue({"momento-natale", "epoca-90", "genere-rnb"} <= mariah, mariah)   # 1994 (MusicBrainz), non 2010
        el = self.s.json("GET", "/api/extra/tematiche")
        self.assertNotIn("genere-metal", {p["id"] for g in el["gruppi"] for p in g["playlist"]})
        self.s.json("GET", "/api/extra/tematiche/genere-metal", codice=404)
        self.assertEqual(el["ia"]["rimaste"], 20)
        # MusicBrainz: al più una richiesta al secondo, sempre con il contatto
        r = FintoMusicBrainz.richieste
        self.assertTrue(all(ua == "AtlanteMusica/1.0 ( prove@atlante.example )" for _, _, ua in r), r)
        self.assertTrue(all(b - a >= 1.0 for (a, _, _), (b, _, _) in zip(r, r[1:])), [t for t, _, _ in r])
        misurati = collections.Counter(self.audio_misurati())
        self.assertEqual(misurati["Zara Larsson - Ain't My Fault.mp3"], 3)   # tre pezzi di un brano di 200 s
        self.assertEqual(misurati["Vasco Rossi - Albachiara.mp3"], 2)
        with open(os.path.join(self.c["cache"], "tematiche", "schede.json"), encoding="utf-8") as f:
            schede = json.load(f)["brani"]
        zs = schede[self.id_di("Ain't My Fault")]
        self.assertAlmostEqual(zs["bpm"], 150, delta=1.5)
        self.assertGreaterEqual(zs["energia"], 0.7)

    def test_2_ripresa_dopo_riavvio(self):
        self.finito(4)
        type(self).s.ferma()
        # come un riavvio a metà lavoro: Albachiara ha già MusicBrainz ma non l'audio; un brano nuovo arriva intanto
        file_schede = os.path.join(self.c["cache"], "tematiche", "schede.json")
        with open(file_schede, encoding="utf-8") as f:
            d = json.load(f)
        vasco = [k for k, s in d["brani"].items() if s.get("t") == "Albachiara"][0]
        for k in ("audio", "bpm", "energia", "regolarita", "f"):
            d["brani"][vasco].pop(k, None)
        with open(file_schede, "w", encoding="utf-8") as f:
            json.dump(d, f)
        self.brano("Nuovo Artista - Brano nuovo.mp3", "Brano nuovo", "Nuovo Artista", 70, "", (170, 0.8, 0.2))
        prima_mb, prima_audio = len(FintoMusicBrainz.richieste), len(self.audio_misurati())
        type(self).s = self.avvia()
        self.assertIn("genere-rock", {p["id"] for g in self.s.json("GET", "/api/extra/tematiche")["gruppi"]
                                      for p in g["playlist"]})   # le schede fatte ci sono subito
        self.finito(5)
        nuove = [p for _, p, _ in FintoMusicBrainz.richieste[prima_mb:]]
        self.assertTrue(nuove and all("Albachiara" not in unquote_(p) for p in nuove), nuove)
        self.assertTrue(any("Brano nuovo" in unquote_(p) for p in nuove), nuove)
        self.assertEqual(sorted(set(self.audio_misurati()[prima_audio:])),
                         ["Nuovo Artista - Brano nuovo.mp3", "Vasco Rossi - Albachiara.mp3"])
        self.assertIn("genere-metal", self.dove("Brano nuovo"))

    def test_3_crea_con_ia(self):
        self.finito(5)
        r = self.s.json("POST", "/api/extra/tematiche/ia", {"richiesta": "pop carico per la salita, 40 minuti"})
        self.assertEqual(r["nome"], "Salita pop")
        self.assertEqual(r["criteri"]["bpm"], [140, 180])
        # scelti dalla libreria con le regole: Zara (150 BPM) e, allargando un po', Mariah (128); i lenti no
        self.assertEqual(set(r["brani"]), {self.id_di("Ain't My Fault"), self.id_di("All I Want for Christmas Is You")})
        self.assertIn("Pochi brani con questi BPM: ho allargato a 125–195", r["note"])
        self.assertIn("BPM 140–180", r["riassunto"])
        self.assertEqual(r["rimaste"], 19)
        r = self.s.json("POST", "/api/extra/tematiche/ia", {"richiesta": "qualcosa di assurdo"})
        self.assertEqual((r["criteri"]["bpm"], r["criteri"]["anni"], r["criteri"]["durata_minuti"]), (None, None, 240))
        self.assertEqual(r["criteri"]["generi"], ["rap"])
        catalogo = {b["id"] for b in self.s.json("GET", "/api/musica/catalogo")["brani"]}
        self.assertTrue(set(r["brani"]) <= catalogo)
        j = self.s.json("POST", "/api/extra/tematiche/ia", {"richiesta": "una playlist rotto"}, codice=502)
        self.assertIn("non ha capito", j["errore"])
        self.s.json("POST", "/api/extra/tematiche/ia", {"richiesta": ""}, codice=400)
        # «Su misura per me»: dai propri ascolti, senza IA (non conta nel limite)
        r = self.s.json("POST", "/api/extra/tematiche/ia",
                        {"su_misura": True, "ascolti": [{"id": self.id_di("Ain't My Fault"), "n": 12}]})
        self.assertEqual(r["nome"], "Su misura per Samuele")
        self.assertIn(self.id_di("Brano misterioso"), r["brani"])   # pop anche lui
        self.assertEqual(r["rimaste"], 17)

    def test_4_una_richiesta_alla_volta(self):
        FintaOllama.massimo = 0
        esiti = []

        def chiedi():
            esiti.append(richiesta(self.s.porta, "POST", "/api/extra/tematiche/ia", {"richiesta": "pop lento"}, tempo=60)[0])
        fili = [threading.Thread(target=chiedi) for _ in range(3)]
        for f in fili:
            f.start()
        for f in fili:
            f.join()
        self.assertEqual(esiti, [200, 200, 200])
        self.assertEqual(FintaOllama.massimo, 1)

    def invitato(self, nome, ip):
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        st, h, b = richiesta(self.s.porta, "POST", "/accesso/invito/" + codice, b"",
                             intest=dict(FUNNEL, **{"X-Forwarded-For": ip}, **TestAccesso.ORIGINE))
        self.assertEqual(st, 200, b[:200])
        v = [x for x in h.get_all("Set-Cookie") if x.startswith("am_accesso=")][0].split(";")[0].split("=", 1)[1]

        def chiedi(metodo, p, corpo=None):
            st, h, b = richiesta(self.s.porta, metodo, p, corpo, intest=dict(
                FUNNEL, **{"X-Forwarded-For": ip, "Cookie": "am_accesso=" + v, "Origin": TestAccesso.ORIGINE["Origin"]}))
            return st, json.loads(b.decode("utf-8")) if b else None
        return a["id"], chiedi

    def test_5_invitati_condivise_e_limite(self):
        self.finito(5)
        pid, anna = self.invitato("Anna", "203.0.113.150")
        _, bruno = self.invitato("Bruno", "203.0.113.151")
        st, el = anna("GET", "/api/extra/tematiche")
        self.assertEqual(st, 200)
        self.assertEqual(anna("GET", "/api/extra/tematiche/genere-pop")[0], 200)
        self.assertEqual(anna("POST", "/api/extra/ia", {"prompt": "x"})[0], 403)   # il resto dell'IA resta di Samuele
        self.assertEqual(anna("GET", "/api/extra/tematiche/campione")[0], 403)   # il controllo a campione è di Samuele
        st, j = anna("GET", "/api/extra/tematiche/ritmi")   # «Per ritmo» e «Buonumore» anche per gli invitati
        self.assertEqual(st, 200)
        self.assertAlmostEqual(j["ritmi"][self.id_di("Ain't My Fault")][0], 150, delta=1.5)
        self.assertIn(self.id_di("Ain't My Fault"), [i for i, _ in j["buonumore"]])
        self.assertEqual(len(self.s.json("GET", "/api/extra/tematiche/campione")["brani"]), 5)
        zara, vasco = self.id_di("Ain't My Fault"), self.id_di("Albachiara")
        st, j = anna("POST", "/api/extra/tematiche/condivise", {"nome": "Le mie salite", "brani": [zara, "inventato", vasco],
                                                                 "locale": "pl-1"})
        self.assertEqual(st, 200, j)
        self.assertEqual(j["n"], 2)
        cid = j["id"]
        # la vedono tutti tra le Playlist di Atlante; chi l'ha condivisa può toglierla, gli altri no (Samuele sì)
        el = self.s.json("GET", "/api/extra/tematiche")
        self.assertEqual(el["gruppi"][0]["id"], "condivise")
        cond = el["gruppi"][0]["playlist"][0]
        self.assertEqual((cond["nome"], cond["da_nome"], cond["mia"], cond["n"]), ("Le mie salite", "Anna", False, 2))
        self.assertEqual(anna("GET", "/api/extra/tematiche")[1]["gruppi"][0]["playlist"][0]["mia"], True)
        self.assertEqual(bruno("GET", "/api/extra/tematiche/c-" + cid)[1]["brani"], [zara, vasco])
        st, j = anna("POST", "/api/extra/tematiche/condivise", {"nome": "Le mie salite 2", "brani": [zara], "locale": "pl-1"})
        self.assertEqual(j["id"], cid)   # la stessa playlist condivisa di nuovo si aggiorna
        self.assertEqual(bruno("DELETE", "/api/extra/tematiche/condivise/" + cid)[0], 403)
        self.assertEqual(self.s.json("DELETE", "/api/extra/tematiche/condivise/" + cid), {"ok": True})
        self.assertNotEqual(self.s.json("GET", "/api/extra/tematiche")["gruppi"][0]["id"], "condivise")
        # al più 20 richieste all'IA al giorno per persona: quelle di Anna non toccano quelle di Bruno
        for i in range(20):
            st, j = anna("POST", "/api/extra/tematiche/ia", {"richiesta": "pop numero %d" % i})
            self.assertEqual(st, 200, j)
        self.assertEqual(j["rimaste"], 0)
        st, j = anna("POST", "/api/extra/tematiche/ia", {"richiesta": "ancora pop"})
        self.assertEqual(st, 429)
        self.assertIn("domani", j["errore"])
        st, j = bruno("POST", "/api/extra/tematiche/ia", {"richiesta": "pop per Bruno"})
        self.assertEqual((st, j["rimaste"]), (200, 19))
        with open(os.path.join(self.c["cache"], "tematiche", "limiti.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["conti"][pid], 20)   # il limite resta anche dopo un riavvio


def unquote_(s):
    from urllib.parse import unquote
    return unquote(s).replace("+", " ")


# ----- interfaccia: strato di modifiche (base di Samuele, personale di ciascuno) -----

class TestInterfaccia(unittest.TestCase):
    """Base di Samuele (bozza, Pubblica, ultime 10 versioni) e strato personale di ciascuno, con valori rigidi."""

    ORIGINE = "https://mac.esempio.ts.net:10000"
    # un altro login Tailscale: rete fidata ma non Samuele (ATLANTE_PROPRIETARI) = «casa»
    CASA = {"X-Forwarded-For": "100.100.1.2", "Tailscale-User-Login": "anna@example.com"}

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-interfaccia-")
        cls.c = prepara_cartelle(cls.base)
        # --pubblico: gli invitati arrivano da Internet con quel nome (un altro nome *.ts.net non è di Atlante: 421)
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_PROPRIETARI": "samuele@example.com"}):
            cls.s = Server(cls.base, cls.c, ["--pubblico", cls.ORIGINE]).avvia()
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_interfaccia", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cls.cartella = os.path.join(cls.c["cache"], "interfaccia")

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    @staticmethod
    def leggi(b):
        try:
            return json.loads(b.decode("utf-8"))
        except ValueError:
            return None

    def invitato(self, nome):
        """(persona, biscotto) di una persona appena entrata dal suo invito."""
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        return a["id"], self.pers.biscotto(self.pers.usa_invito(codice, "iphone"))

    def da(self, biscotto, metodo, percorso, corpo=None):
        """Da Internet con il biscotto di un invitato: (codice, JSON)."""
        h = dict(FUNNEL, Cookie="am_accesso=" + biscotto, Origin=self.ORIGINE)
        st, _, b = richiesta(self.s.porta, metodo, "/api/extra/" + percorso, corpo, intest=h)
        return st, self.leggi(b)

    def samuele(self, metodo, percorso, corpo=None, intest=None):
        st, _, b = richiesta(self.s.porta, metodo, "/api/extra/" + percorso, corpo, intest=intest)
        return st, self.leggi(b)

    def casa(self, metodo, percorso, corpo=None):
        return self.samuele(metodo, percorso, corpo, intest=self.CASA)

    def test_1_personale_di_ciascuno(self):
        st, j = self.samuele("GET", "interfaccia")
        self.assertEqual(st, 200)
        self.assertEqual(j["base"], {"modifiche": {}, "versione": 0, "pubblicato": 0})
        self.assertEqual(j["personale"]["modifiche"], {})
        self.assertIsNone(j["bozza"])
        self.assertEqual(j["chi"], "p")
        mie = {"nav#tabs button[tab=home]": {"testo": "Casa", "colore": "#ff0000"},
               "main#view[v=lib] h1.lt": {"grandezza": 150, "nascosto": False}}
        st, j = self.samuele("POST", "interfaccia/personale", {"modifiche": mie})
        self.assertEqual(st, 200, j)
        self.assertEqual(j["personale"]["modifiche"], mie)
        self.assertGreater(j["personale"]["aggiornato"], 0)
        self.assertEqual(self.samuele("GET", "interfaccia")[1]["personale"]["modifiche"], mie)
        # un invitato ha il suo strato, non vede quello di Samuele né la bozza della base
        anna, v = self.invitato("Anna")
        st, j = self.da(v, "GET", "interfaccia")
        self.assertEqual(st, 200)
        self.assertEqual((j["chi"], j["personale"]["modifiche"]), (anna, {}))
        self.assertNotIn("bozza", j)
        sue = {"button[a=xopen][k=interfaccia]": {"sfondo": "viola", "ordine": -2}}
        self.assertEqual(self.da(v, "POST", "interfaccia/personale", {"modifiche": sue})[0], 200)
        self.assertEqual(self.samuele("GET", "interfaccia")[1]["personale"]["modifiche"], mie)
        # lo strato personale segue la persona su tutti i suoi dispositivi
        v2 = self.pers.biscotto(self.pers.usa_collegamento(self.pers.collegamento(anna)[0], "mac"))
        self.assertEqual(self.da(v2, "GET", "interfaccia")[1]["personale"]["modifiche"], sue)
        # dalla rete di casa si usa l'app come Samuele (come per i dispositivi), ma senza la bozza
        st, j = self.casa("GET", "interfaccia")
        self.assertEqual((st, j["chi"], j["personale"]["modifiche"]), (200, "p", mie))
        self.assertNotIn("bozza", j)
        # file del Mac mini: uno per persona, leggibili solo dal proprietario, scritti per intero
        f = os.path.join(self.cartella, "persone", anna + ".json")
        self.assertEqual(os.stat(f).st_mode & 0o777, 0o600)
        self.assertEqual(os.stat(os.path.join(self.cartella, "persone", "p.json")).st_mode & 0o777, 0o600)
        self.assertEqual([n for n in os.listdir(os.path.join(self.cartella, "persone")) if n.endswith(".tmp")], [])
        # strato vuoto: si torna all'originale
        self.assertEqual(self.da(v, "POST", "interfaccia/personale", {"modifiche": {}})[1]["personale"]["modifiche"], {})

    def test_2_valori_assurdi(self):
        prima = self.samuele("GET", "interfaccia")[1]["personale"]["modifiche"]
        brutte = [
            # colori: solo #rrggbb o un nome della tavolozza
            {"div.x": {"colore": "red"}}, {"div.x": {"colore": "#fff"}}, {"div.x": {"colore": "#12345g"}},
            {"div.x": {"sfondo": "url(javascript:alert(1))"}}, {"div.x": {"sfondo": "#123456;}body{display:none"}},
            {"div.x": {"colore": "var(--accent)"}}, {"div.x": {"colore": ""}}, {"div.x": {"colore": 255}},
            # indirizzi: la forma rigida, niente selettori liberi
            {"div{}": {"nascosto": True}}, {"body > div": {"nascosto": True}}, {'a[href="x"]': {"nascosto": True}},
            {"<script>": {"nascosto": True}}, {"#view": {"nascosto": True}}, {"main#view h2.h2:0": {"nascosto": True}},
            {"div." + "a" * 400: {"nascosto": True}}, {" ".join(["div"] * 8): {"nascosto": True}},
            {"div.a.b.c.d.e": {"nascosto": True}}, {"div[onclick=x]": {"nascosto": True}},
            {"div[a=x y]": {"nascosto": True}}, {"DIV": {"nascosto": True}}, {"div\n": {"nascosto": True}},
            {"main#view  h2": {"nascosto": True}}, {" div": {"nascosto": True}}, {"div[v=a][a=b]": {"nascosto": True}},
            {"div:has(x)": {"nascosto": True}}, {"div#1x": {"nascosto": True}}, {"": {"nascosto": True}},
            {"body": {"nascosto": True}}, {"html": {"colore": "rosso"}}, {"div.x body:2": {"nascosto": True}},
            {"main#view style": {"nascosto": True}}, {"head.x": {"nascosto": True}},
            # proprietà e valori
            {"div.x": {"testo": "x" * 81}}, {"div.x": {"testo": ["x"]}}, {"div.x": {"grandezza": 69}},
            {"div.x": {"grandezza": 201}}, {"div.x": {"grandezza": "120"}}, {"div.x": {"grandezza": True}},
            {"div.x": {"grandezza": 120.5}}, {"div.x": {"nascosto": "si"}}, {"div.x": {"nascosto": 1}},
            {"div.x": {"ordine": 21}}, {"div.x": {"ordine": 1.5}}, {"div.x": {"onclick": "x"}}, {"div.x": {}},
            {"div.x": "nascosto"}, [], "tutto",
        ]
        for m in brutte:
            st, j = self.samuele("POST", "interfaccia/personale", {"modifiche": m})
            self.assertEqual(st, 400, (m, j))
            self.assertTrue(j["errore"], m)
        self.assertEqual(self.samuele("POST", "interfaccia/personale", "non un oggetto")[0], 400)
        self.assertEqual(self.samuele("GET", "interfaccia")[1]["personale"]["modifiche"], prima)
        # al più 500 modifiche per livello (ogni proprietà di ogni elemento conta una)
        molte = {"div.x%d" % i: {"nascosto": True} for i in range(500)}
        self.assertEqual(self.samuele("POST", "interfaccia/personale", {"modifiche": molte})[0], 200)
        molte["div.y"] = {"grandezza": 100}
        self.assertEqual(self.samuele("POST", "interfaccia/personale", {"modifiche": molte})[0], 400)
        due = {"div.x%d" % i: {"nascosto": True, "grandezza": 120} for i in range(251)}
        self.assertEqual(self.samuele("POST", "interfaccia/personale", {"modifiche": due})[0], 400)
        st, _, b = richiesta(self.s.porta, "POST", "/api/extra/interfaccia/personale",
                             json.dumps({"modifiche": {}, "x": "y" * (2 * 1024 * 1024)}).encode("utf-8"))
        self.assertEqual(st, 413)
        # un testo con HTML resta testo: si salva com'è (l'app lo scrive come testo); spazi e caratteri di controllo no
        buone = {"main#view[v=home] h2.h2[sez=i-piu-ascoltati]": {"testo": "<img src=x onerror=alert(1)>"},
                 "span.l:2": {"testo": " Ciao\n\tmondo\u0000 \u202e! "}, "button#npFav": {"colore": "#FFAA00"},
                 "div.x": {"sfondo": "accento", "colore": "originale", "testo": ""}, "body main#view[v=home]": {"grandezza": 90},
                 "nav#tabs div.in button.bodyx": {"nascosto": True}}
        st, h, b = richiesta(self.s.porta, "POST", "/api/extra/interfaccia/personale", {"modifiche": buone})
        self.assertEqual(st, 200, b)
        self.assertIn("application/json", h["Content-Type"])
        j = self.leggi(b)["personale"]["modifiche"]
        self.assertEqual(j["main#view[v=home] h2.h2[sez=i-piu-ascoltati]"]["testo"], "<img src=x onerror=alert(1)>")
        self.assertEqual(j["span.l:2"]["testo"], "Ciao mondo !")
        self.assertEqual(j["button#npFav"]["colore"], "#ffaa00")
        self.assertEqual(j["div.x"], {"sfondo": "accento", "colore": "originale", "testo": ""})
        self.samuele("POST", "interfaccia/personale", {"modifiche": prima})

    def test_3_base_bozza_e_pubblica(self):
        anna, v = self.invitato("Bea")
        self.da(v, "POST", "interfaccia/personale", {"modifiche": {"span#miniT": {"colore": "verde"}}})
        base = {"main#view[v=home] h1.lt": {"testo": "Benvenuti"}, "nav#tabs button[tab=search]": {"nascosto": True}}
        st, j = self.samuele("POST", "interfaccia/bozza", {"modifiche": base})
        self.assertEqual((st, j["bozza"]["modifiche"]), (200, base), j)
        # la bozza la vede solo Samuele finché non la pubblica
        j = self.samuele("GET", "interfaccia")[1]
        self.assertEqual(j["bozza"]["modifiche"], base)
        self.assertEqual(self.samuele("GET", "interfaccia/bozza")[1]["bozza"]["modifiche"], base)
        prima = j["base"]["versione"]
        self.assertEqual(self.da(v, "GET", "interfaccia")[1]["base"]["versione"], prima)
        # bozza, pubblicazione e versioni: solo Samuele (gli invitati non arrivano nemmeno alla rotta)
        for metodo, p in (("GET", "interfaccia/bozza"), ("POST", "interfaccia/bozza"), ("DELETE", "interfaccia/bozza"),
                          ("POST", "interfaccia/pubblica"), ("GET", "interfaccia/versioni"),
                          ("POST", "interfaccia/versioni/1/ripristina"), ("GET", "interfaccia/altro")):
            st, j = self.da(v, metodo, p, {"modifiche": {}} if metodo == "POST" else None)
            self.assertEqual((st, j["errore"]), (403, "Non disponibile per gli invitati"), (metodo, p))
            st, j = self.casa(metodo, p, {"modifiche": {}} if metodo == "POST" else None)
            self.assertEqual(st, 403 if p != "interfaccia/altro" else 404, (metodo, p, j))
        # Pubblica: la bozza diventa la base di tutti, le personalizzazioni restano
        st, j = self.samuele("POST", "interfaccia/pubblica")
        self.assertEqual(st, 200, j)
        self.assertEqual((j["base"]["versione"], j["base"]["modifiche"]), (prima + 1, base))
        self.assertIsNone(self.samuele("GET", "interfaccia")[1]["bozza"])
        j = self.da(v, "GET", "interfaccia")[1]
        self.assertEqual((j["base"]["versione"], j["base"]["modifiche"]), (prima + 1, base))
        self.assertGreater(j["base"]["pubblicato"], 0)
        self.assertEqual(j["personale"]["modifiche"], {"span#miniT": {"colore": "verde"}})
        self.assertEqual(self.da(v, "GET", "interfaccia/base")[1]["base"]["modifiche"], base)
        st, j = self.samuele("POST", "interfaccia/pubblica")
        self.assertEqual(st, 409, j)
        # una bozza si può anche buttare
        self.samuele("POST", "interfaccia/bozza", {"modifiche": {"div.x": {"nascosto": True}}})
        self.assertEqual(self.samuele("DELETE", "interfaccia/bozza"), (200, {"ok": True}))
        self.assertIsNone(self.samuele("GET", "interfaccia")[1]["bozza"])
        self.assertEqual(self.samuele("GET", "interfaccia")[1]["base"]["modifiche"], base)
        # valori assurdi anche nella bozza
        self.assertEqual(self.samuele("POST", "interfaccia/bozza", {"modifiche": {"div.x": {"colore": "red"}}})[0], 400)
        # la scrittura chiede la stessa origine, come le altre
        st, j = self.samuele("POST", "interfaccia/bozza", {"modifiche": {}}, intest={"Origin": "https://altro.example"})
        self.assertEqual(st, 403)
        st, j = self.samuele("POST", "interfaccia/personale", {"modifiche": {}}, intest={"Origin": "https://altro.example"})
        self.assertEqual(st, 403)

    def test_4_ultime_dieci_versioni(self):
        self.samuele("DELETE", "interfaccia/bozza")
        for i in range(12):
            self.assertEqual(self.samuele("POST", "interfaccia/bozza", {"modifiche": {"div.v%d" % i: {"grandezza": 110}}})[0], 200)
            self.assertEqual(self.samuele("POST", "interfaccia/pubblica")[0], 200)
        st, j = self.samuele("GET", "interfaccia/versioni")
        self.assertEqual(st, 200)
        vv = j["versioni"]
        self.assertEqual(len(vv), 10)
        self.assertEqual([x["versione"] for x in vv], sorted((x["versione"] for x in vv), reverse=True))
        self.assertEqual(j["attuale"], vv[0]["versione"])
        self.assertEqual(vv[0]["n"], 1)
        vecchia = vv[-1]["versione"]
        # tornare a una versione vecchia la pubblica di nuovo (come versione nuova, così si può tornare anche indietro)
        self.samuele("POST", "interfaccia/bozza", {"modifiche": {}})
        st, j = self.samuele("POST", "interfaccia/versioni/%d/ripristina" % vecchia)
        self.assertEqual(st, 409, j)   # prima si pubblica o si butta la bozza
        self.samuele("DELETE", "interfaccia/bozza")
        st, j = self.samuele("POST", "interfaccia/versioni/%d/ripristina" % vecchia)
        self.assertEqual(st, 200, j)
        self.assertEqual(j["base"]["versione"], vv[0]["versione"] + 1)
        self.assertEqual(j["base"]["modifiche"], {"div.v2": {"grandezza": 110}})
        self.assertEqual(self.samuele("POST", "interfaccia/versioni/%d/ripristina" % (vecchia - 1))[0], 404)
        self.assertEqual(self.samuele("POST", "interfaccia/versioni/%d/ripristina" % j["base"]["versione"])[0], 409)
        self.assertEqual(self.samuele("POST", "interfaccia/versioni/x/ripristina")[0], 404)
        f = os.path.join(self.cartella, "base.json")
        self.assertEqual(os.stat(f).st_mode & 0o777, 0o600)

    def test_5_file_rovinato_o_scritto_a_mano(self):
        f = os.path.join(self.cartella, "base.json")
        with open(f, encoding="utf-8") as x:
            buono = x.read()
        try:
            # voci scritte a mano con valori assurdi: non arrivano all'app
            d = json.loads(buono)
            d["base"]["modifiche"] = {"div.ok": {"nascosto": True}, "div{}": {"nascosto": True},
                                      "div.no": {"colore": "red", "grandezza": 150}}
            with open(f, "w", encoding="utf-8") as x:
                json.dump(d, x)
            self.assertEqual(self.samuele("GET", "interfaccia")[1]["base"]["modifiche"],
                             {"div.ok": {"nascosto": True}, "div.no": {"grandezza": 150}})
            # un file che non si legge: l'app si apre com'è e il file non si sovrascrive
            with open(f, "w", encoding="utf-8") as x:
                x.write("{rotto")
            st, j = self.samuele("GET", "interfaccia")
            self.assertEqual((st, j["base"]["modifiche"]), (200, {}))
            self.assertEqual(self.samuele("POST", "interfaccia/bozza", {"modifiche": {}})[0], 503)
            with open(f, encoding="utf-8") as x:
                self.assertEqual(x.read(), "{rotto")
        finally:
            with open(f, "w", encoding="utf-8") as x:
                x.write(buono)

    def test_6_permessi_invitato(self):
        _, v = self.invitato("Carla")
        for metodo, p in (("GET", "/api/extra/interfaccia"), ("GET", "/api/extra/interfaccia/base"),
                          ("POST", "/api/extra/interfaccia/personale"), ("GET", "/musica/api/extra/interfaccia")):
            h = dict(FUNNEL, Cookie="am_accesso=" + v, Origin=self.ORIGINE)
            st, _, b = richiesta(self.s.porta, metodo, p, {"modifiche": {}} if metodo == "POST" else None, intest=h)
            self.assertEqual(st, 200, (metodo, p, b[:200]))


# ----- grande libreria (50 000 brani e più): catalogo compresso e con ETag, niente riletture inutili -----

def scrivi_mp3(percorso, titolo, artista, album=""):
    """MP3 piccolissimo con i tag ID3v2.3 (come quello del finto ffmpeg)."""
    def frame(fid, testo):
        d = b"\x01" + testo.encode("utf-16")
        return fid.encode() + len(d).to_bytes(4, "big") + b"\x00\x00" + d
    corpo = b"".join(frame(f, v) for f, v in (("TIT2", titolo), ("TPE1", artista), ("TALB", album)) if v)
    n = len(corpo)
    os.makedirs(os.path.dirname(percorso), exist_ok=True)
    with open(percorso, "wb") as f:
        f.write(b"ID3\x03\x00\x00" + bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]) + corpo)
        f.write((b"\xff\xfb\x90\x00" + bytes(413)) * 3)


class TestCatalogoGrande(unittest.TestCase):
    """api/musica/catalogo: gzip a chi lo accetta, ETag e 304 quando l'app ha già quello uguale."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-catalogo-")
        cls.c = prepara_cartelle(cls.base)
        for i in range(3):
            scrivi_mp3(os.path.join(cls.c["musica"], "Artista %d" % i, "Brano %d.mp3" % i), "Brano %d" % i, "Artista %d" % i, "Album")
        cls.s = Server(cls.base, cls.c).avvia()
        aspetta(lambda: len(cls.s.json("GET", "/api/musica/catalogo")["brani"]) == 3, 20)

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_gzip_etag_304(self):
        import gzip
        st, h, b = self.s.get("/api/musica/catalogo")
        self.assertEqual(st, 200)
        self.assertIsNone(h.get("Content-Encoding"))
        semplice = json.loads(b.decode("utf-8"))
        self.assertEqual(len(semplice["brani"]), 3)
        self.assertTrue(semplice["aggiornato"])
        etag = h["ETag"]
        self.assertRegex(etag, r'^W/"[0-9a-f]{16,}"$')
        self.assertEqual(h["Cache-Control"], "private, no-cache")   # il browser lo tiene, ma chiede sempre al Mac
        self.assertIn("Accept-Encoding", h["Vary"])
        st, h, z = self.s.get("/api/musica/catalogo", intest={"Accept-Encoding": "gzip, deflate, br"})
        self.assertEqual((st, h["Content-Encoding"], h["ETag"], int(h["Content-Length"])), (200, "gzip", etag, len(z)))
        self.assertEqual(json.loads(gzip.decompress(z).decode("utf-8")), semplice)
        self.assertIsNone(self.s.get("/api/musica/catalogo", intest={"Accept-Encoding": "gzip;q=0"})[1].get("Content-Encoding"))
        for inm in (etag, etag[2:], 'W/"altro", ' + etag):   # confronto debole, anche in un elenco
            st, h, b = self.s.get("/api/musica/catalogo", intest={"If-None-Match": inm, "Accept-Encoding": "gzip"})
            self.assertEqual((st, b, h["ETag"]), (304, b"", etag), inm)
        self.assertEqual(self.s.get("/api/musica/catalogo", intest={"If-None-Match": 'W/"altro"'})[0], 200)
        st, h, b = richiesta(self.s.porta, "HEAD", "/api/musica/catalogo")
        self.assertEqual((st, b, h["ETag"]), (200, b"", etag))
        # in HTTP/1.1 (a una risposta HTTP/1.0 Chrome non manda mai If-None-Match), e la connessione si chiude
        c = http.client.HTTPConnection("127.0.0.1", self.s.porta, timeout=10)
        try:
            c.request("GET", "/api/musica/catalogo", headers={"If-None-Match": etag})
            r = c.getresponse()
            self.assertEqual((r.version, r.status, r.read(), r.getheader("Connection")), (11, 304, b"", "close"))
        finally:
            c.close()

    def test_etag_cambia_solo_se_cambia_il_catalogo(self):
        etag = self.s.get("/api/musica/catalogo")[1]["ETag"]
        agg = self.s.json("GET", "/api/musica/catalogo")["aggiornato"]
        time.sleep(0.01)
        self.s.json("GET", "/api/musica/aggiorna")   # riletto, niente di nuovo: «aggiornato» cambia, l'ETag no
        st, h, b = self.s.get("/api/musica/catalogo")
        self.assertEqual(h["ETag"], etag)
        self.assertGreater(json.loads(b.decode("utf-8"))["aggiornato"], agg)
        self.assertEqual(self.s.get("/api/musica/catalogo", intest={"If-None-Match": etag})[0], 304)
        scrivi_mp3(os.path.join(self.c["musica"], "Nuovo", "Nuovo.mp3"), "Nuovo", "Nuovo")
        self.assertEqual(self.s.json("GET", "/api/musica/aggiorna")["brani"], 4)
        st, h, b = self.s.get("/api/musica/catalogo", intest={"If-None-Match": etag})
        self.assertEqual(st, 200)
        self.assertNotEqual(h["ETag"], etag)
        self.assertEqual(len(json.loads(b.decode("utf-8"))["brani"]), 4)
        os.unlink(os.path.join(self.c["musica"], "Nuovo", "Nuovo.mp3"))
        self.s.json("GET", "/api/musica/aggiorna")
        self.assertEqual(self.s.get("/api/musica/catalogo")[1]["ETag"], etag)   # tornato com'era: lo stesso ETag


class TestLibreriaGrande(unittest.TestCase):
    """La libreria nello stesso processo: indice riscritto solo se cambia, brano scaricato senza rileggere il disco."""

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_grande", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-grande-")
        self.musica = os.path.join(self.base, "musica")
        for i in range(3):
            scrivi_mp3(os.path.join(self.musica, "Raccolta", "%d.mp3" % i), "Brano %d" % i, "Artista", "Raccolta")
        self.lib = self.m.Libreria([self.musica], os.path.join(self.base, "cache"))
        self.lib.scansiona()

    def tearDown(self):
        self.m.LIB = None
        shutil.rmtree(self.base, ignore_errors=True)

    def impronta(self):
        st = os.stat(self.lib.file_indice)
        return st.st_ino, st.st_mtime_ns

    def test_indice_riscritto_solo_se_cambia(self):
        prima = self.impronta()
        self.m.TEM = unittest.mock.Mock(sveglia=threading.Event())   # il lavoro di BPM e mood: si sveglia per i brani nuovi
        self.addCleanup(setattr, self.m, "TEM", None)
        self.assertEqual(self.lib.scansiona(), 3)
        self.assertEqual(self.impronta(), prima)   # niente di nuovo: con 50 000 brani sono 26 MB in meno ogni 10 minuti
        self.assertFalse(self.m.TEM.sveglia.is_set())
        scrivi_mp3(os.path.join(self.musica, "Altro.mp3"), "Altro", "Altro")
        self.assertEqual(self.lib.scansiona(), 4)
        self.assertTrue(self.m.TEM.sveglia.is_set())   # BPM e mood del brano nuovo subito, non tra due minuti
        dopo = self.impronta()
        self.assertNotEqual(dopo, prima)
        os.unlink(os.path.join(self.musica, "Altro.mp3"))
        self.assertEqual(self.lib.scansiona(), 3)
        self.assertNotEqual(self.impronta(), dopo)   # un brano in meno: si riscrive
        with open(self.lib.file_indice, encoding="utf-8") as f:
            self.assertEqual(len(json.load(f)["brani"]), 3)

    def test_brano_scaricato_senza_rileggere_il_disco(self):
        self.m.LIB = self.lib
        self.m.TEM = unittest.mock.Mock(sveglia=threading.Event())
        self.addCleanup(setattr, self.m, "TEM", None)
        letture, prima = self.lib.letture, self.impronta()
        nuovo = os.path.join(self.musica, "Raccolta", "Ospite - Nuovo.mp3")
        scrivi_mp3(nuovo, "Nuovo", "Ospite", "Raccolta")
        with unittest.mock.patch.object(self.m.os, "walk", side_effect=AssertionError("rilettura di tutto il disco")):
            i = self.m._in_libreria(nuovo)
        self.assertRegex(i, r"^[0-9a-f]{16}$")
        self.assertTrue(self.m.TEM.sveglia.is_set())   # il brano scaricato entra subito nei gruppi per BPM e mood
        self.assertEqual(self.lib.letture, letture)
        cat = {b["id"]: b for b in self.lib.catalogo()["brani"]}
        self.assertEqual((cat[i]["title"], cat[i]["artist"], cat[i]["album"]), ("Nuovo", "Ospite", "Raccolta"))
        self.assertTrue(all(b.get("compilation") for b in cat.values()))   # stesso album, artisti diversi: ora è una raccolta
        self.assertEqual(self.m._in_libreria(nuovo), i)                    # già dentro: lo stesso id
        # la lettura dopo tiene lo stesso id e salva l'indice (anche se il file non è nuovo per lei)
        self.assertEqual(self.lib.scansiona(), 4)
        self.assertEqual(self.lib.percorsi[i], nuovo)
        self.assertNotEqual(self.impronta(), prima)
        # una libreria letta da zero gli dà lo stesso id (dopo un riavvio senza indice)
        altra = self.m.Libreria([self.musica], os.path.join(self.base, "cache2"))
        altra.scansiona()
        self.assertEqual(altra.percorsi[i], nuovo)

    def test_fuori_dalla_libreria_si_rilegge(self):
        self.m.LIB = self.lib
        fuori = os.path.join(self.base, "fuori", "x.mp3")
        nascosto = os.path.join(self.musica, ".nascosta", "y.mp3")
        for p in (fuori, nascosto):
            scrivi_mp3(p, "X", "Y")
            self.assertEqual(self.m._in_libreria(p), "", p)   # come prima: la rilettura non lo trova
        self.assertEqual(len(self.lib.brani), 3)


# ----- due dischi (principale e backup) e playlist del Mac (dal disco e dalla vecchia radio) -----
# Sul Mac mini la musica sta sul disco principale (Cloud) e una copia sul disco di backup (Cippo2); le playlist sono le
# cartelle di «Musica Cloud/Playlist» (link ai brani) e quelle della vecchia radio (~/.cloud-web/playlist.json). Qui
# tutto è finto, in una cartella temporanea: niente rete, niente dischi veri, e quei file non si scrivono mai.

import hashlib as _hashlib
import unicodedata as _unicodedata

for _k in ("ATLANTE_BACKUP_DIR", "ATLANTE_PLAYLIST_DIR", "ATLANTE_PLAYLIST_JSON"):
    os.environ.pop(_k, None)   # i server delle prove non devono mai vedere i dischi veri di chi le lancia


def _id_di(percorso):
    """L'id che la libreria dà a un file visto per la prima volta: sha1 del percorso, primi 16 caratteri."""
    return _hashlib.sha1(_unicodedata.normalize("NFC", percorso).encode("utf-8")).hexdigest()[:16]


def _am(nome):
    """Id di una playlist del disco, come nell'app del Cloud (:8447)."""
    return "AM-" + _hashlib.sha1(nome.encode("utf-8")).hexdigest()[:12].upper()


def due_dischi(base):
    """Come sul Mac mini: «Da YouTube» sul disco principale, i brani scaricati da Atlante accanto e la copia di «Da
    YouTube» sul backup. Uno e Due stanno su tutti e due i dischi, Tre solo sul backup, «Due [abc]» è lo stesso brano
    di Due con un altro nome (solo sul backup), Quattro solo sul principale, Cinque tra gli scaricati."""
    d = {"cloud": os.path.join(base, "Cloud"), "cippo": os.path.join(base, "Cippo2"),
         "principale": os.path.join(base, "Cloud", "Musica Cloud", "Da YouTube"),
         "scaricati": os.path.join(base, "Cloud", "Atlante Musica", "Musica"),
         "backup": os.path.join(base, "Cippo2", "Backup Cloud", "Musica Cloud", "Da YouTube"),
         "cache": os.path.join(base, "cache")}
    for nome, titolo, artista in (("Artista A - Uno.mp3", "Uno", "Artista A"), ("Artista B - Due.mp3", "Due", "Artista B"),
                                  ("Quattro.mp3", "Quattro", "Artista D")):
        scrivi_mp3(os.path.join(d["principale"], nome), titolo, artista)
    os.makedirs(d["backup"])
    for nome in ("Artista A - Uno.mp3", "Artista B - Due.mp3"):   # come rsync -a: stessi byte, stessa data
        shutil.copy2(os.path.join(d["principale"], nome), os.path.join(d["backup"], nome))
    shutil.copy2(os.path.join(d["principale"], "Artista B - Due.mp3"), os.path.join(d["backup"], "Artista B - Due [abc].mp3"))
    scrivi_mp3(os.path.join(d["backup"], "Artista C - Tre.mp3"), "Tre", "Artista C")
    scrivi_mp3(os.path.join(d["scaricati"], "Cinque.mp3"), "Cinque", "Artista E")
    return d


class TestDueDischi(unittest.TestCase):
    """Il disco principale prima, poi il backup: un brano che sta su tutti e due compare una volta (la copia del
    principale); se il principale manca arriva dal backup con lo stesso id (preferiti, playlist e copie sull'iPhone
    restano). Il backup non si tocca mai."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_dischi")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-dischi-")
        self.d = due_dischi(self.base)
        self.cartelle = [self.d["principale"], self.d["scaricati"]]

    def tearDown(self):
        self.m.LIB = self.m.TOLTI = None
        shutil.rmtree(self.base, ignore_errors=True)

    def lib(self, cache=None):
        return self.m.LibreriaDueDischi(self.cartelle, cache or self.d["cache"], [self.d["backup"]])

    def stacca(self, chiave):
        os.rename(self.d[chiave], self.d[chiave] + "-staccato")

    def attacca(self, chiave):
        os.rename(self.d[chiave] + "-staccato", self.d[chiave])

    @staticmethod
    def per_titolo(lib):
        return {b["title"]: b for b in lib.catalogo()["brani"]}

    def test_1_un_brano_una_volta(self):
        sola = self.m.Libreria(self.cartelle, os.path.join(self.base, "cache-sola"))   # come oggi, senza backup
        sola.scansiona()
        lib = self.lib()
        self.assertEqual(lib.scansiona(), 5)
        cat = self.per_titolo(lib)
        self.assertEqual(sorted(cat), ["Cinque", "Due", "Quattro", "Tre", "Uno"])   # niente doppioni, Tre dal backup
        self.assertEqual({t: b["id"] for t, b in cat.items() if t != "Tre"},
                         {b["title"]: b["id"] for b in sola.catalogo()["brani"]})   # gli stessi id di prima
        p = os.path.join
        self.assertEqual(lib.percorsi[cat["Uno"]["id"]], p(self.d["principale"], "Artista A - Uno.mp3"))   # la copia del principale
        self.assertEqual(lib.percorsi[cat["Tre"]["id"]], p(self.d["backup"], "Artista C - Tre.mp3"))
        self.assertEqual(cat["Tre"]["id"], _id_di(p(self.d["principale"], "Artista C - Tre.mp3")))   # quello che avrà sul principale

    def test_2_principale_staccato_stessi_id(self):
        lib = self.lib()
        lib.scansiona()
        prima = self.per_titolo(lib)
        self.stacca("cloud")
        self.assertEqual(lib.scansiona(), 3)
        cat = self.per_titolo(lib)
        self.assertEqual(sorted(cat), ["Due", "Tre", "Uno"])   # Quattro e Cinque stanno solo sul disco staccato
        for t in ("Uno", "Due", "Tre"):
            self.assertEqual(cat[t], prima[t], t)   # stesso id, stessi dati (anche «added»): per l'iPhone non cambia niente
        uno = lib.percorsi[cat["Uno"]["id"]]
        self.assertEqual(uno, os.path.join(self.d["backup"], "Artista A - Uno.mp3"))
        self.assertTrue(os.path.isfile(uno))
        self.assertNotIn(os.path.join(self.d["backup"], "Artista B - Due [abc].mp3"), lib.percorsi.values())
        self.assertIn(self.d["principale"], lib._mancanti)
        # dopo un riavvio col principale ancora staccato: subito dall'indice, prima di rileggere i dischi
        dopo = self.lib()
        self.assertEqual(self.per_titolo(dopo), cat)
        self.assertEqual(dopo.percorsi[cat["Uno"]["id"]], uno)
        # il principale torna: di nuovo le sue copie, con gli stessi id
        self.attacca("cloud")
        self.assertEqual(dopo.scansiona(), 5)
        self.assertEqual(self.per_titolo(dopo), prima)
        self.assertEqual(dopo.percorsi[cat["Uno"]["id"]], os.path.join(self.d["principale"], "Artista A - Uno.mp3"))

    def test_3_principale_mai_letto(self):
        """Il Mac si accende col principale staccato e senza indice: i brani del backup prendono già l'id che avranno sul
        principale, così quando torna non cambia niente."""
        self.stacca("cloud")
        lib = self.lib()
        self.assertEqual(lib.scansiona(), 3)
        prima = self.per_titolo(lib)
        p = os.path.join
        self.assertEqual(prima["Due"]["id"], _id_di(p(self.d["principale"], "Artista B - Due.mp3")))   # non quello di «Due [abc]»
        self.attacca("cloud")
        self.assertEqual(lib.scansiona(), 5)
        cat = self.per_titolo(lib)
        for t in ("Uno", "Due", "Tre"):
            self.assertEqual(cat[t]["id"], prima[t]["id"], t)

    def test_4_doppione_con_un_altro_nome(self):
        """Sul backup c'è solo «Due [abc]» (stesso artista, titolo e durata): col principale staccato fa da copia di Due."""
        os.unlink(os.path.join(self.d["backup"], "Artista B - Due.mp3"))
        lib = self.lib()
        lib.scansiona()
        due = self.per_titolo(lib)["Due"]
        self.stacca("cloud")
        lib.scansiona()
        self.assertEqual(self.per_titolo(lib)["Due"], due)
        self.assertEqual(lib.percorsi[due["id"]], os.path.join(self.d["backup"], "Artista B - Due [abc].mp3"))

    def test_5_backup_staccato(self):
        lib = self.lib()
        lib.scansiona()
        self.stacca("cippo")
        self.assertEqual(lib.scansiona(), 4)
        self.assertNotIn("Tre", self.per_titolo(lib))
        self.assertIn(self.d["backup"], lib._mancanti)
        self.attacca("cippo")
        self.assertIn("Tre", self.per_titolo(lib))   # ricollegato: il catalogo lo rilegge da sé

    def test_6_il_backup_resta_com_e(self):
        """Dal backup non si sposta niente: «Togli» (Gestione → Contenuti) su un brano che arriva da lì si rifiuta."""
        self.m.LIB = lib = self.lib()
        lib.scansiona()
        uno = self.per_titolo(lib)["Uno"]["id"]
        self.stacca("cloud")
        lib.scansiona()
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.m._togli(uno)
        self.assertEqual(e.exception.codice, 409)
        self.assertTrue(os.path.isfile(os.path.join(self.d["backup"], "Artista A - Uno.mp3")))
        self.assertEqual(lib.percorsi[uno], os.path.join(self.d["backup"], "Artista A - Uno.mp3"))

    def test_7_un_brano_tolto_non_torna_dal_backup(self):
        lib = self.lib()
        lib.scansiona()
        uno = os.path.join(self.d["principale"], "Artista A - Uno.mp3")
        os.makedirs(os.path.join(self.base, "Tolti"))
        os.rename(uno, os.path.join(self.base, "Tolti", "Artista A - Uno.mp3"))   # come fa «Togli»
        self.m.TOLTI = self.m.Tolti(os.path.join(self.base, "tolti.json"))
        self.m.TOLTI.aggiungi({"id": self.per_titolo(lib)["Uno"]["id"], "percorso": uno})
        lib.scansiona()
        self.assertNotIn(os.path.join(self.d["backup"], "Artista A - Uno.mp3"), lib.percorsi.values())
        self.assertNotIn("Uno", self.per_titolo(lib))

    def test_8_nomi_scritti_in_due_modi(self):
        """Lo stesso nome con le lettere accentate scritte in due modi (NFC sul principale, NFD sul backup)."""
        nfc = _unicodedata.normalize("NFC", "Città.mp3")
        scrivi_mp3(os.path.join(self.d["principale"], nfc), "Città", "Artista F")
        shutil.copy2(os.path.join(self.d["principale"], nfc), os.path.join(self.d["backup"], _unicodedata.normalize("NFD", nfc)))
        lib = self.lib()
        self.assertEqual(lib.scansiona(), 6)
        citta = self.per_titolo(lib)["Città"]
        self.stacca("cloud")
        lib.scansiona()
        self.assertEqual(self.per_titolo(lib)["Città"], citta)

    def test_9_senza_backup_come_oggi(self):
        """Senza backup avvia() prepara la Libreria di sempre (nessun file nuovo nella cache)."""
        self.assertIs(type(self.m._libreria_per(self.cartelle, self.d["cache"], [])), self.m.Libreria)
        self.assertIs(type(self.m._libreria_per(self.cartelle, self.d["cache"], None)), self.m.Libreria)
        lib = self.m._libreria_per(self.cartelle, self.d["cache"], [])
        lib.scansiona()
        self.assertEqual(sorted(os.listdir(self.d["cache"])), ["copertine", "indice.json"])
        self.assertIsInstance(self.m._libreria_per(self.cartelle, self.d["cache"], [self.d["backup"]]), self.m.LibreriaDueDischi)


class TestPlaylistMac(unittest.TestCase):
    """Le playlist del disco (una cartella per playlist, con i link ai brani) e quelle della vecchia radio: di sola
    lettura, con gli id dei brani della libreria (non doppioni dei file)."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_playlist")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-playlist-")
        self.d = due_dischi(self.base)
        self.cartelle = [self.d["principale"], self.d["scaricati"]]
        mc = os.path.dirname(self.d["principale"])
        os.makedirs(os.path.join(self.base, "casa"))
        casa = os.path.join(self.base, "casa", "Musica Cloud")   # come ~/Musica Cloud, link al disco
        os.symlink(mc, casa)
        self.pl = os.path.join(mc, "Playlist")
        power = os.path.join(self.pl, "POWER")
        os.makedirs(power)
        os.symlink(os.path.join(casa, "Da YouTube", "Artista B - Due.mp3"), os.path.join(power, "001 - Artista B - Due.mp3"))
        os.symlink(os.path.join("..", "..", "Da YouTube", "Artista A - Uno.mp3"), os.path.join(power, "002 - Artista A - Uno.mp3"))
        os.symlink(os.path.join(casa, "Da YouTube", "Sparito.mp3"), os.path.join(power, "003 - Sparito.mp3"))
        os.symlink(os.path.join(casa, "Da YouTube", "Artista A - Uno.mp3"), os.path.join(power, "004 - Artista A - Uno.mp3"))
        sara = os.path.join(self.pl, "Sara❤️")
        os.makedirs(sara)
        shutil.copy2(os.path.join(self.d["principale"], "Quattro.mp3"), os.path.join(sara, "001 - Quattro.mp3"))   # una copia, non un link
        os.makedirs(os.path.join(self.pl, "Vuota"))
        os.symlink(os.path.join(casa, "Da YouTube", "Niente.mp3"), os.path.join(self.pl, "Vuota", "001 - Niente.mp3"))
        os.makedirs(os.path.join(self.pl, ".nascosta"))
        with open(os.path.join(self.pl, "Controllo playlist.txt"), "w", encoding="utf-8") as f:
            f.write("non è una playlist\n")
        b = lambda s: base64.urlsafe_b64encode(s.encode("utf-8")).rstrip(b"=").decode("ascii")   # noqa: E731
        self.radio = os.path.join(self.base, "cloud-web", "playlist.json")
        os.makedirs(os.path.dirname(self.radio))
        with open(self.radio, "w", encoding="utf-8") as f:
            json.dump({"playlist": [
                {"id": "01e71680ece589d0", "di": "samuele@example.com", "nome": "Allenamento", "condivisa": True,
                 "brani": [b("Da YouTube/Artista A - Uno.mp3"), b("Scaricati/Ottobre 2026/Nessuno.m4a"), "%%%",
                           b("Da YouTube/Artista B - Due.mp3"), b("Scaricati/Ottobre 2026/Cinque.mp3")]},
                {"id": "f855eaf17d25f15b", "nome": "Vuota", "brani": [b("Da YouTube/Non c'è.mp3")]},
                {"nome": "Senza id", "brani": [b("Da YouTube/Artista C - Tre.mp3")]},
                "non una playlist"]}, f, indent=1)

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def fotografia(self):
        """Tutto quello che c'è nella cartella Playlist e nel file della radio: nomi, link, date, contenuto."""
        out = []
        for cart, sotto, files in os.walk(self.pl):
            for n in sorted(sotto + files):
                q = os.path.join(cart, n)
                st = os.lstat(q)
                out.append((q, st.st_mtime_ns, st.st_size, os.readlink(q) if os.path.islink(q) else None))
        with open(self.radio, "rb") as f:
            out.append((self.radio, os.stat(self.radio).st_mtime_ns, f.read()))
        return sorted(out, key=repr)

    def ids(self, lib):
        return {b["title"]: b["id"] for b in lib.catalogo()["brani"]}

    def test_1_cartelle_e_radio(self):
        lib = self.m.LibreriaDueDischi(self.cartelle, self.d["cache"], [self.d["backup"]])
        lib.scansiona()
        i = self.ids(lib)
        prima = self.fotografia()
        pm = self.m.PlaylistMac(self.pl, self.radio, self.d["cache"])
        r = pm.elenco(lib)["playlist"]
        self.assertEqual(r, [
            {"id": _am("POWER"), "nome": "POWER", "fonte": "disco", "brani": [i["Due"], i["Uno"]], "fuori": 1},
            {"id": _am("Sara❤️"), "nome": "Sara❤️", "fonte": "disco", "brani": [i["Quattro"]], "fuori": 0},
            {"id": "RA-01e71680ece589d0", "nome": "Allenamento", "fonte": "radio", "brani": [i["Uno"], i["Due"], i["Cinque"]], "fuori": 2},
            {"id": "RA-" + _hashlib.sha1("Senza id".encode("utf-8")).hexdigest()[:12].upper(), "nome": "Senza id", "fonte": "radio",
             "brani": [i["Tre"]], "fuori": 0}])   # le vuote no; «Controllo playlist.txt» e le cartelle col punto non sono playlist
        self.assertEqual(len(lib.catalogo()["brani"]), 5)   # i brani delle playlist sono quelli della libreria, niente di nuovo
        self.assertEqual(self.fotografia(), prima)           # sola lettura: né la cartella Playlist né playlist.json cambiano

    def test_2_disco_staccato_tiene_le_ultime(self):
        lib = self.m.LibreriaDueDischi(self.cartelle, self.d["cache"], [self.d["backup"]])
        lib.scansiona()
        i = self.ids(lib)
        pm = self.m.PlaylistMac(self.pl, self.radio, self.d["cache"])
        prima = pm.elenco(lib)["playlist"]
        self.assertEqual(len(prima), 4)
        os.rename(self.d["cloud"], self.d["cloud"] + "-staccato")   # col disco principale se ne va anche la cartella Playlist
        lib.scansiona()
        self.assertEqual(pm.elenco(lib)["playlist"], prima)
        dopo = self.m.PlaylistMac(self.pl, self.radio, self.d["cache"])   # anche dopo un riavvio del server
        self.assertEqual(dopo.elenco(lib)["playlist"], prima)
        self.assertEqual(lib.percorsi[i["Uno"]], os.path.join(self.d["backup"], "Artista A - Uno.mp3"))   # e suonano dal backup

    def test_3_radio_illeggibile(self):
        lib = self.m.Libreria(self.cartelle, self.d["cache"])
        lib.scansiona()
        pm = self.m.PlaylistMac(None, self.radio, self.d["cache"])
        prima = pm.elenco(lib)["playlist"]
        self.assertEqual([p["nome"] for p in prima], ["Allenamento"])   # senza backup Tre non c'è: «Senza id» è vuota
        with open(self.radio, "w", encoding="utf-8") as f:
            f.write('{"playlist": [')   # la radio lo sta scrivendo proprio adesso
        self.assertEqual(pm.elenco(lib)["playlist"], prima)   # restano quelle dell'ultima volta
        with open(self.radio, encoding="utf-8") as f:
            self.assertEqual(f.read(), '{"playlist": [')       # e il file non si sposta né si riscrive
        self.assertEqual(os.listdir(os.path.dirname(self.radio)), ["playlist.json"])
        os.unlink(self.radio)
        self.assertEqual(pm.elenco(lib)["playlist"], [])       # tolto: niente playlist della radio

    def test_4_senza_niente(self):
        lib = self.m.Libreria(self.cartelle, self.d["cache"])
        lib.scansiona()
        self.assertEqual(self.m.PlaylistMac(None, None, self.d["cache"]).elenco(lib), {"playlist": []})
        self.assertFalse(os.path.exists(os.path.join(self.d["cache"], "playlist-mac.json")))

    def test_5_solo_samuele(self):
        self.assertIsNone(self.m.PERMESSE_INVITATI.match("/api/extra/playlist"))   # gli invitati non le vedono

class TestDueDischiServer(unittest.TestCase):
    """Il server come lo avvia il LaunchAgent: con le variabili d'ambiente (o con gli argomenti) per il backup e le
    playlist, e senza (come oggi)."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-dischi-server-")
        cls.c = prepara_cartelle(cls.base)
        cls.backup = os.path.join(cls.base, "Backup", "musica")
        os.makedirs(cls.backup)
        for nome, titolo in (("Uno.mp3", "Uno"), ("Due.mp3", "Due")):
            scrivi_mp3(os.path.join(cls.c["musica"], nome), titolo, "Artista")
            shutil.copy2(os.path.join(cls.c["musica"], nome), os.path.join(cls.backup, nome))
        scrivi_mp3(os.path.join(cls.backup, "Tre.mp3"), "Tre", "Artista")
        cls.pl = os.path.join(cls.base, "Playlist")
        os.makedirs(os.path.join(cls.pl, "Mia"))
        os.symlink(os.path.join(cls.c["musica"], "Due.mp3"), os.path.join(cls.pl, "Mia", "001 - Due.mp3"))
        cls.radio = os.path.join(cls.base, "playlist.json")
        with open(cls.radio, "w", encoding="utf-8") as f:
            json.dump({"playlist": [{"id": "r1", "nome": "Radio", "brani": [
                base64.urlsafe_b64encode(b"musica/Tre.mp3").rstrip(b"=").decode("ascii")]}]}, f)
        variabili = {"ATLANTE_BACKUP_DIR": cls.backup, "ATLANTE_PLAYLIST_DIR": cls.pl, "ATLANTE_PLAYLIST_JSON": cls.radio}
        os.environ.update(variabili)
        try:
            cls.s = Server(cls.base, cls.c).avvia()
        finally:
            for k in variabili:
                del os.environ[k]
        aspetta(lambda: len(cls.s.json("GET", "/api/musica/catalogo")["brani"]) == 3, 20)
        # gli stessi, dati come argomenti (una cache sua)
        cls.c2 = dict(cls.c, cache=os.path.join(cls.base, "cache-argomenti"))
        os.makedirs(cls.c2["cache"])
        cls.s2 = Server(cls.base, cls.c2, ["--backup-dir", cls.backup, "--playlist-dir", cls.pl,
                                           "--playlist-json", cls.radio]).avvia()
        # e senza niente, come oggi
        cls.c3 = dict(cls.c, cache=os.path.join(cls.base, "cache-come-oggi"))
        os.makedirs(cls.c3["cache"])
        cls.s3 = Server(cls.base, cls.c3).avvia()

    @classmethod
    def tearDownClass(cls):
        for s in (cls.s, cls.s2, cls.s3):
            s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def catalogo(self, s):
        aspetta(lambda: len(s.json("GET", "/api/musica/catalogo")["brani"]) >= 2, 20)
        return {b["title"]: b["id"] for b in s.json("GET", "/api/musica/catalogo")["brani"]}

    def test_1_catalogo_e_playlist(self):
        for s in (self.s, self.s2):
            cat = self.catalogo(s)
            self.assertEqual(sorted(cat), ["Due", "Tre", "Uno"])
            st, _, b = s.get("/api/musica/file/" + cat["Tre"])   # solo sul backup: arriva da lì
            with open(os.path.join(self.backup, "Tre.mp3"), "rb") as f:
                self.assertEqual((st, b), (200, f.read()))
            pl = s.json("GET", "/api/extra/playlist")["playlist"]
            self.assertEqual([(p["id"], p["fonte"], p["brani"]) for p in pl],
                             [(_am("Mia"), "disco", [cat["Due"]]), ("RA-r1", "radio", [cat["Tre"]])])

    def test_2_come_oggi_senza_configurazione(self):
        cat = self.catalogo(self.s3)
        self.assertEqual(sorted(cat), ["Due", "Uno"])
        self.assertEqual(self.s3.json("GET", "/api/extra/playlist"), {"playlist": []})
        for n in ("indice-backup.json", "playlist-mac.json"):   # nessun file nuovo nella cache
            self.assertNotIn(n, os.listdir(self.c3["cache"]))
        self.assertEqual(cat, {t: i for t, i in self.catalogo(self.s).items() if t != "Tre"})   # gli stessi id

    def test_3_principale_staccato(self):
        cat = self.catalogo(self.s)
        os.rename(self.c["musica"], self.c["musica"] + "-staccato")
        try:
            self.s.json("GET", "/api/musica/aggiorna")
            self.assertEqual(self.catalogo(self.s), cat)   # stessi brani, stessi id
            st, _, b = self.s.get("/api/musica/file/" + cat["Uno"])
            with open(os.path.join(self.backup, "Uno.mp3"), "rb") as f:
                self.assertEqual((st, b), (200, f.read()))
        finally:
            os.rename(self.c["musica"] + "-staccato", self.c["musica"])
            self.s.json("GET", "/api/musica/aggiorna")


# ----- chat cifrata da telefono a telefono (fase 5a) -----
#
# Il Mac mini non decifra niente: qui i messaggi sono byte a caso della grandezza giusta e le chiavi pubbliche punti
# veri della curva P-256 (calcolati qui sotto). La cifratura vera si prova con Deno in TestChatCifra.

import base64 as _base64
import secrets as _secrets

_P256_P = 2 ** 256 - 2 ** 224 + 2 ** 192 + 2 ** 96 - 1
_P256_G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
           0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)
_SPKI = bytes.fromhex("3059301306072a8648ce3d020106082a8648ce3d030107034200")
FINTO_PUSH = []   # richieste arrivate al servizio di notifiche finto
OPENSSL_MAC = "/usr/bin/openssl"
DENO = shutil.which("deno") or next((p for p in ("/opt/homebrew/bin/deno", "/usr/local/bin/deno") if os.path.isfile(p)), None)


def b64u(b):
    return _base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def deb64u(s):
    return _base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _somma(a, b):
    p = _P256_P
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0] and (a[1] + b[1]) % p == 0:
        return None
    if a == b:
        l = (3 * a[0] * a[0] - 3) * pow(2 * a[1], -1, p) % p
    else:
        l = (b[1] - a[1]) * pow(b[0] - a[0], -1, p) % p
    x = (l * l - a[0] - b[0]) % p
    return x, (l * (a[0] - x) - a[1]) % p


def punto(k):
    r, q = None, _P256_G
    while k:
        if k & 1:
            r = _somma(r, q)
        q = _somma(q, q)
        k >>= 1
    return r


def chiave_finta(k=None):
    """Chiave pubblica P-256 vera (k·G), come la manda il browser: 0x04 || x || y in base64url."""
    x, y = punto(k or _secrets.randbelow(2 ** 250) + 2)
    return b64u(b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big"))


def finto_messaggio(conv, disp, dest, id_=None):
    return {"id": id_ or b64u(os.urandom(16)), "conv": conv, "disp": disp, "corpo": b64u(os.urandom(300)),
            "sale": b64u(os.urandom(16)), "chiavi": {d: b64u(os.urandom(60)) for d in dest}}


def _intero_der(v):
    v = v.lstrip(b"\x00") or b"\x00"
    if v[0] & 0x80:
        v = b"\x00" + v
    return b"\x02" + bytes([len(v)]) + v


def rs_a_der(rs):
    corpo = _intero_der(rs[:32]) + _intero_der(rs[32:])
    return b"\x30" + bytes([len(corpo)]) + corpo


def verifica_es256(k, dati, firma, cartella):
    """Firma ES256 (r || s) controllata con openssl del Mac, a partire dalla chiave pubblica di una notifica."""
    pem = os.path.join(cartella, "pub-%s.pem" % _secrets.token_hex(4))
    sig = pem + ".sig"
    with open(pem, "w") as f:
        f.write("-----BEGIN PUBLIC KEY-----\n%s-----END PUBLIC KEY-----\n" % _base64.encodebytes(_SPKI + deb64u(k)).decode("ascii"))
    with open(sig, "wb") as f:
        f.write(rs_a_der(firma))
    r = subprocess.run([OPENSSL_MAC, "dgst", "-sha256", "-verify", pem, "-signature", sig], input=dati,
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=30)
    return r.returncode == 0 and b"Verified OK" in r.stdout


class FintoPush(http.server.BaseHTTPRequestHandler):
    """Servizio di notifiche finto (al posto di web.push.apple.com): ricorda le richieste; /vecchio/… risponde 410."""

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        FINTO_PUSH.append({"path": self.path, "headers": dict(self.headers), "corpo": self.rfile.read(n) if n else b""})
        codice = 410 if self.path.startswith("/vecchio/") else 201
        self.send_response(codice)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def log_message(self, *x):
        pass


class Tel:
    """Un telefono di una persona: biscotto dell'invito da Internet (Funnel), oppure Samuele dal Mac (biscotto None)."""

    def __init__(self, prova, pid, biscotto=None):
        self.t, self.pid, self.biscotto = prova, pid, biscotto

    def chiama(self, metodo, percorso, corpo=None, grezzi=None, intest=None):
        h = {}
        if self.biscotto:
            h = dict(FUNNEL, **{"Cookie": "am_accesso=" + self.biscotto, "Origin": "https://mac.esempio.ts.net:10000"})
        if grezzi is not None:
            h["Content-Type"], corpo = "application/octet-stream", grezzi
        h.update(intest or {})
        return richiesta(self.t.s.porta, metodo, "/api/extra/chat/" + percorso, corpo, intest=h)

    def j(self, metodo, percorso, corpo=None, codice=200, grezzi=None):
        st, h, b = self.chiama(metodo, percorso, corpo, grezzi)
        self.t.assertEqual(st, codice, "%s %s: %r" % (metodo, percorso, b[:300]))
        return json.loads(b.decode("utf-8")) if b and "json" in (h.get("Content-Type") or "") else None

    def disp(self):
        did = b64u(os.urandom(16))
        self.j("POST", "dispositivi", {"id": did, "chiave": chiave_finta()})
        return did

    def manda(self, conv, disp, dest, codice=200, **extra):
        return self.j("POST", "messaggi", dict(finto_messaggio(conv, disp, dest), **extra), codice)

    def leggi(self, disp, dopo=0, **k):
        q = "".join("&%s=%s" % kv for kv in k.items())
        return self.j("GET", "messaggi?disp=%s&dopo=%d%s" % (disp, dopo, q))


class TestChat(unittest.TestCase):
    """Rotte della chat sul server vero: nessuno vede i messaggi degli altri (nemmeno cifrati, Samuele compreso), chiavi
    che cambiano, revoche, gruppi, blocchi, consegnato e letto, allegati, notifiche firmate VAPID."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-chat-")
        cls.c = prepara_cartelle(cls.base)
        for f in ("x/chat.html", "x/chat-cifra.js", "x/qrcode.js"):
            with open(os.path.join(cls.c["app"], f), "w", encoding="utf-8") as fh:
                fh.write("ciao")
        cls.push = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoPush)
        threading.Thread(target=cls.push.serve_forever, daemon=True).start()
        cls.push_url = "http://127.0.0.1:%d/" % cls.push.server_address[1]
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_PUSH_PROVA": cls.push_url}):
            cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        cls.m = carica_modulo("musica_libreria_chat")
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cls.ip = 10

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.push.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def telefono(self, pid):
        """Un accesso nuovo (un altro telefono) della persona, entrato dal suo link d'invito."""
        TestChat.ip += 1
        codice, _ = self.pers.invito(pid)
        st, h, b = richiesta(self.s.porta, "POST", "/accesso/invito/" + codice, b"", intest=dict(
            FUNNEL, **{"X-Forwarded-For": "203.0.113.%d" % TestChat.ip, "Content-Type": "application/x-www-form-urlencoded",
                       "Origin": "https://mac.esempio.ts.net:10000", "User-Agent": TestAccesso.IPHONE}))
        self.assertEqual(st, 200, b[:200])
        v = [x for x in h.get_all("Set-Cookie") if x.startswith("am_accesso=")][0].split(";")[0].split("=", 1)[1]
        return Tel(self, pid, v)

    def entra(self, nome):
        return self.telefono(self.pers.crea(nome)["id"])

    def due(self, a, b):
        return a.j("POST", "conversazioni", {"con": b.pid})["conversazione"]["id"]

    def test_1_dispositivi_e_persone(self):
        anna, bruno = self.entra("Anna"), self.entra("Bruno")
        da = anna.disp()
        x, y = punto(5)
        storta = b64u(b"\x04" + x.to_bytes(32, "big") + ((y + 1) % _P256_P).to_bytes(32, "big"))
        anna.j("POST", "dispositivi", {"id": b64u(os.urandom(16)), "chiave": storta}, 400)   # non sta sulla curva
        anna.j("POST", "dispositivi", {"id": "corto", "chiave": chiave_finta()}, 400)
        bruno.j("POST", "dispositivi", {"id": da, "chiave": chiave_finta()}, 409)   # l'id di un altro
        st = anna.j("GET", "stato")
        self.assertEqual(st["io"], {"id": anna.pid, "nome": "Anna"})
        self.assertEqual([(d["id"], d["questo"]) for d in st["dispositivi"]], [(da, True)])
        self.assertTrue(self.m._punto_p256(deb64u(st["vapid"])))   # chiave VAPID vera, creata con openssl
        p = {x["id"]: x for x in bruno.j("GET", "persone")["persone"]}
        self.assertEqual([(d["id"], d["attivo"]) for d in p[anna.pid]["dispositivi"]], [(da, True)])
        self.assertEqual((p["p"]["nome"], p[bruno.pid]["dispositivi"]), ("Samuele", []))
        self.assertTrue(re.fullmatch(r"[A-Za-z0-9_-]{87}", p[anna.pid]["dispositivi"][0]["chiave"]))
        # Samuele dal Mac e un invitato sono persone della chat; la rete di casa no
        self.assertEqual(Tel(self, "p").j("GET", "stato")["io"]["id"], "p")
        finta = FintaRichiesta("192.168.1.20")
        finta._chi = {"ruolo": "casa", "persona": None, "chiave": None}
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.m._chat_io(finta)
        self.assertEqual(e.exception.codice, 403)

    def test_2_chat_a_due_e_niente_ai_curiosi(self):
        anna, bruno, carla = self.entra("Alba"), self.entra("Berto"), self.entra("Cloe")
        sam = Tel(self, "p")
        da, db, dc, ds = anna.disp(), bruno.disp(), carla.disp(), sam.disp()
        cid = self.due(anna, bruno)
        self.assertTrue(cid.startswith("d"))
        self.assertEqual(self.due(bruno, anna), cid)   # la chat a due è sempre la stessa
        anna.j("POST", "conversazioni", {"con": anna.pid}, 404)
        m = finto_messaggio(cid, da, [db])
        seq = anna.j("POST", "messaggi", m)["seq"]
        self.assertEqual(anna.j("POST", "messaggi", m)["seq"], seq)   # mandato due volte (rete caduta): una volta sola
        r = bruno.leggi(db)["messaggi"]
        self.assertEqual(len(r), 1)
        self.assertEqual((r[0]["corpo"], r[0]["chiave"], r[0]["da"], r[0]["disp"]), (m["corpo"], m["chiavi"][db], anna.pid, da))
        self.assertNotIn("chiavi", r[0])   # ogni dispositivo riceve solo la sua chiave
        # nessun altro vede la conversazione o i suoi messaggi, nemmeno cifrati: Samuele compreso
        for t, d in ((sam, ds), (carla, dc)):
            self.assertNotIn(cid, [c["id"] for c in t.j("GET", "conversazioni")["conversazioni"]])
            self.assertEqual(t.leggi(d)["messaggi"], [])
            t.j("GET", "messaggi?disp=%s&dopo=0" % db, codice=404)   # il dispositivo di Bruno non è suo
            t.j("GET", "avvisi?disp=%s" % db, codice=404)
            t.j("POST", "conversazioni/%s/letto" % cid, {"seq": seq}, 404)
            t.j("POST", "conversazioni/%s/membri" % cid, {"persone": [t.pid]}, 404)
            t.manda(cid, d, [da, db], 404)
            t.j("POST", "allegati", {"conv": cid, "dimensione": 128, "pezzi": 1}, 404)
        # e la conversazione non porta via i dispositivi di un altro
        sam.j("POST", "messaggi", finto_messaggio(cid, db, [da]), 404)

    def test_3_chiavi_cambiate_e_revoche(self):
        anna, bruno = self.entra("Ada"), self.entra("Bice")
        da, db1 = anna.disp(), bruno.disp()
        bruno2 = self.telefono(bruno.pid)
        db2 = bruno2.disp()
        cid = self.due(anna, bruno)
        j = anna.manda(cid, da, [db1], 409)   # Anna non sa ancora del telefono nuovo di Bruno
        self.assertEqual(j["mancano"], [db2])
        anna.manda(cid, da, [db1, db2])
        # un dispositivo revocato esce subito dai destinatari
        self.assertTrue(self.pers.revoca_dispositivo(bruno2.biscotto.split(".")[2]))
        anna.manda(cid, da, [db1])
        seq = anna.manda(cid, da, [db1, db2])["seq"]   # quello di troppo si scarta
        with open(os.path.join(self.c["cache"], "chat", "messaggi", "%d.json" % seq), encoding="utf-8") as f:
            self.assertEqual(list(json.load(f)["chiavi"]), [db1])
        self.assertEqual(bruno2.chiama("GET", "messaggi?disp=%s&dopo=0" % db2)[0], 401)
        p = {x["id"]: x for x in anna.j("GET", "persone")["persone"]}
        self.assertEqual({d["id"]: d["attivo"] for d in p[bruno.pid]["dispositivi"]}, {db1: True, db2: False})
        # chi non ha ancora aperto la chat: il messaggio non può partire (non c'è una chiave per cui cifrarlo)
        carla = self.entra("Ciro")
        j = anna.manda(self.due(anna, carla), da, [], 409)
        self.assertTrue(j["nessuno"])
        self.assertIn("non ha ancora aperto la chat", j["errore"])
        # una persona revocata esce dalla chat
        self.assertTrue(self.pers.revoca_persona(bruno.pid))
        j = anna.manda(cid, da, [db1], 409)
        self.assertIn("non è più in Atlante", j["errore"])
        self.assertNotIn(bruno.pid, [x["id"] for x in anna.j("GET", "persone")["persone"]])

    def test_4_gruppi(self):
        a, b, c, d = self.entra("Gaia"), self.entra("Ugo"), self.entra("Ines"), self.entra("Olga")
        da, db, dc, dd = a.disp(), b.disp(), c.disp(), d.disp()
        g = a.j("POST", "conversazioni", {"nome": "  Amici  del giovedì ", "membri": [b.pid, c.pid, "0123456789abcdef", a.pid]})["conversazione"]
        gid = g["id"]
        self.assertEqual((g["tipo"], g["nome"], g["membri"], g["creatore"]), ("gruppo", "Amici del giovedì", [a.pid, b.pid, c.pid], a.pid))
        b.j("POST", "conversazioni/%s/membri" % gid, {"persone": [d.pid]}, 403)   # solo chi l'ha creato
        b.j("DELETE", "conversazioni/%s/membri/%s" % (gid, c.pid), codice=403)
        a.j("POST", "conversazioni/%s/membri" % gid, {"persone": [d.pid]})
        self.assertEqual(a.manda(gid, da, [db, dc], 409)["mancano"], [dd])
        a.manda(gid, da, [db, dc, dd])
        a.j("DELETE", "conversazioni/%s/membri/%s" % (gid, c.pid))
        self.assertNotIn(gid, [x["id"] for x in c.j("GET", "conversazioni")["conversazioni"]])
        c.manda(gid, dc, [da], 404)   # chi è stato tolto non scrive più nel gruppo
        a.manda(gid, da, [db, dd])     # e non è più tra i destinatari
        b.j("DELETE", "conversazioni/%s/membri/%s" % (gid, b.pid))   # Ugo esce
        a.j("DELETE", "conversazioni/%s/membri/%s" % (gid, a.pid))   # esce anche chi l'ha creato: passa a Olga
        g = [x for x in d.j("GET", "conversazioni")["conversazioni"] if x["id"] == gid][0]
        self.assertEqual((g["membri"], g["creatore"]), ([d.pid], d.pid))
        self.assertEqual([(e["tipo"], e["da"], e["chi"]) for e in g["eventi"]],
                         [("creato", a.pid, [b.pid, c.pid]), ("aggiunti", a.pid, [d.pid]), ("tolto", a.pid, [c.pid]),
                          ("uscito", b.pid, [b.pid]), ("uscito", a.pid, [a.pid])])
        # una persona revocata esce dai gruppi
        e = self.entra("Pia")
        g2 = d.j("POST", "conversazioni", {"nome": "Due", "membri": [e.pid]})["conversazione"]["id"]
        self.assertTrue(self.pers.revoca_persona(e.pid))
        self.assertEqual([x["membri"] for x in d.j("GET", "conversazioni")["conversazioni"] if x["id"] == g2], [[d.pid]])
        # al più 32 persone, chi lo crea compreso
        altri = [self.pers.crea("Persona %d" % i)["id"] for i in range(32)]
        a.j("POST", "conversazioni", {"nome": "Troppi", "membri": altri}, 409)
        self.assertEqual(len(a.j("POST", "conversazioni", {"nome": "Giusti", "membri": altri[:31]})["conversazione"]["membri"]), 32)
        a.j("POST", "conversazioni", {"nome": "   ", "membri": [b.pid]}, 400)

    def test_5_blocca(self):
        a, b = self.entra("Nadia"), self.entra("Pietro")
        da, db = a.disp(), b.disp()
        cid = self.due(a, b)
        self.assertEqual(b.j("POST", "blocchi", {"persona": a.pid}), {"bloccati": [a.pid]})
        seq = a.manda(cid, da, [db])["seq"]   # Nadia non lo sa: il messaggio parte, ma a Pietro non arriva
        self.assertEqual(b.leggi(db)["messaggi"], [])
        self.assertFalse(os.path.exists(os.path.join(self.c["cache"], "chat", "messaggi", "%d.json" % seq)))
        self.assertEqual(b.j("GET", "persone")["bloccati"], [a.pid])
        b.manda(cid, db, [da])   # chi blocca può ancora scrivere
        self.assertEqual(len(a.leggi(da)["messaggi"]), 1)
        self.assertEqual(b.j("DELETE", "blocchi/" + a.pid), {"bloccati": []})
        a.manda(cid, da, [db])
        self.assertEqual(len(b.leggi(db)["messaggi"]), 1)
        b.j("POST", "blocchi", {"persona": b.pid}, 404)

    def test_6_consegnato_letto_e_attesa_lunga(self):
        a, b = self.entra("Elsa"), self.entra("Fabio")
        da, db = a.disp(), b.disp()
        cid = self.due(a, b)
        r0 = b.leggi(db)
        fuori = {}

        def aspetta_messaggi():
            fuori["r"] = b.leggi(db, r0["fino"], v=r0["v"], attesa=10)
            fuori["t"] = time.time()
        th = threading.Thread(target=aspetta_messaggi)
        th.start()
        time.sleep(0.5)
        t0 = time.time()
        seq = a.manda(cid, da, [db])["seq"]
        th.join(15)
        self.assertEqual([m["seq"] for m in fuori["r"]["messaggi"]], [seq])
        self.assertLess(fuori["t"] - t0, 3)   # arriva subito, non alla fine dell'attesa

        def stati():
            return [c for c in a.j("GET", "conversazioni")["conversazioni"] if c["id"] == cid][0]["stati"].get(b.pid, {"c": 0, "l": 0})
        self.assertLess(stati()["c"], seq)
        b.leggi(db, fuori["r"]["fino"])   # Fabio l'ha salvato: consegnato
        self.assertEqual((stati()["c"] >= seq, stati()["l"] >= seq), (True, False))
        # Elsa aspetta: quando Fabio legge, la sua attesa finisce con una versione nuova (le spunte blu)
        ra = a.leggi(da)
        fuori.clear()

        def aspetta_novita():
            fuori["r"] = a.leggi(da, ra["fino"], v=ra["v"], attesa=10)
            fuori["t"] = time.time()
        th = threading.Thread(target=aspetta_novita)
        th.start()
        time.sleep(0.5)
        t0 = time.time()
        b.j("POST", "conversazioni/%s/letto" % cid, {"seq": seq})
        th.join(15)
        self.assertLess(fuori["t"] - t0, 3)
        self.assertNotEqual(fuori["r"]["v"], ra["v"])
        self.assertEqual(fuori["r"]["messaggi"], [])
        self.assertGreaterEqual(stati()["l"], seq)

    def test_7_allegati(self):
        a, b, c = self.entra("Lara"), self.entra("Marco"), self.entra("Nico")
        da, db, dc = a.disp(), b.disp(), c.disp()
        cid = self.due(a, b)
        al = a.j("POST", "allegati", {"conv": cid, "dimensione": 1000 + 28, "pezzi": 1})
        self.assertEqual(al["pezzo"], 8 * 1024 * 1024)
        dati = os.urandom(1028)
        a.j("POST", "allegati/%s/0" % al["id"], grezzi=dati[:-1], codice=400)   # grandezza sbagliata
        a.j("POST", "allegati/%s/0" % al["id"], {"x": 1}, 415)                    # non sono byte
        b.j("POST", "allegati/%s/0" % al["id"], grezzi=dati, codice=404)          # non è suo
        a.manda(cid, da, [db], 409, allegati=[al["id"]])                           # non ancora caricato
        self.assertEqual(a.j("POST", "allegati/%s/0" % al["id"], grezzi=dati), {"ok": True, "mancano": []})
        self.assertEqual(b.chiama("GET", "allegati/%s/0" % al["id"])[0], 404)    # non ancora mandato a Marco
        a.manda(cid, da, [db], allegati=[al["id"]])
        m = b.leggi(db)["messaggi"][-1]
        self.assertEqual(m["allegati"], [{"id": al["id"], "pezzi": 1, "dimensione": 1028}])
        st, h, got = b.chiama("GET", "allegati/%s/0" % al["id"])
        self.assertEqual((st, h["Content-Type"], got), (200, "application/octet-stream", dati))
        for t in (c, Tel(self, "p")):   # chi non ha ricevuto il messaggio non lo scarica, nemmeno cifrato
            self.assertEqual(t.chiama("GET", "allegati/%s/0" % al["id"])[0], 404)
        a.j("POST", "allegati/%s/0" % al["id"], grezzi=dati, codice=409)          # mandato: non si cambia più
        a.j("POST", "allegati", {"conv": cid, "dimensione": 200 * 1024 * 1024 + 1 + 25 * 28, "pezzi": 25}, 413)
        a.j("POST", "allegati", {"conv": cid, "dimensione": 5000, "pezzi": 2}, 400)
        # due pezzi, in qualsiasi ordine (un caricamento ripreso)
        pz = 8 * 1024 * 1024
        al2 = a.j("POST", "allegati", {"conv": cid, "dimensione": pz + 5 + 56, "pezzi": 2})
        self.assertEqual(a.j("POST", "allegati/%s/1" % al2["id"], grezzi=os.urandom(33))["mancano"], [0])
        self.assertEqual(a.j("POST", "allegati/%s/0" % al2["id"], grezzi=os.urandom(pz + 28))["mancano"], [])

    def test_8_notifiche_vapid(self):
        a, b = self.entra("Rita"), self.entra("Sara")
        da, db = a.disp(), b.disp()
        cid = self.due(a, b)
        b.j("POST", "push", {"disp": db, "endpoint": "https://example.com/push/1"}, 400)
        b.j("POST", "push", {"disp": db, "endpoint": "http://127.0.0.1:1/x"}, 400)
        b.j("POST", "push", {"disp": da, "endpoint": self.push_url + "iscr/sara"}, 404)   # il dispositivo di un'altra
        b.j("POST", "push", {"disp": db, "endpoint": self.push_url + "iscr/sara"})

        def arrivate():
            return [x for x in FINTO_PUSH if x["path"] == "/iscr/sara"]
        a.manda(cid, da, [db])
        x = aspetta(arrivate, 10)
        self.assertTrue(x, "nessuna notifica")
        x = x[0]
        self.assertEqual((x["headers"]["TTL"], x["headers"]["Urgency"], x["corpo"]), ("86400", "high", b""))   # senza contenuto
        m = re.fullmatch(r"vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)", x["headers"]["Authorization"])
        self.assertTrue(m, x["headers"]["Authorization"])
        testa, dati, firma, k = m.groups()
        self.assertEqual(json.loads(deb64u(testa)), {"typ": "JWT", "alg": "ES256"})
        d = json.loads(deb64u(dati))
        self.assertEqual((d["aud"], d["sub"]), (self.push_url.rstrip("/"), "https://mac.esempio.ts.net:10000/"))
        self.assertTrue(11 * 3600 < d["exp"] - time.time() <= 12 * 3600 + 60)
        self.assertEqual(k, b.j("GET", "stato")["vapid"])
        self.assertEqual(len(deb64u(firma)), 64)
        self.assertTrue(verifica_es256(k, (testa + "." + dati).encode("ascii"), deb64u(firma), self.base))
        self.assertFalse(verifica_es256(k, (testa + "." + dati + "x").encode("ascii"), deb64u(firma), self.base))
        # il service worker chiede chi ha scritto: il nome, mai il testo (il Mac mini non lo conosce)
        av = b.j("GET", "avvisi?disp=" + db)["avvisi"]
        self.assertEqual([(y["conv"], y["da"], y["nome"], y["n"], y["gruppo"]) for y in av], [(cid, a.pid, "Rita", 1, None)])
        self.assertEqual(set(av[0]), {"conv", "da", "nome", "n", "t", "gruppo"})
        # finché Sara non prende i messaggi, niente altre notifiche; poi sì
        a.manda(cid, da, [db])
        time.sleep(1.5)
        self.assertEqual(len(arrivate()), 1)
        self.assertEqual(b.j("GET", "avvisi?disp=" + db)["avvisi"][0]["n"], 2)
        b.leggi(db, b.leggi(db)["fino"])
        self.assertEqual(b.j("GET", "avvisi?disp=" + db)["avvisi"], [])
        a.manda(cid, da, [db])
        self.assertTrue(aspetta(lambda: len(arrivate()) == 2, 10))
        # i propri messaggi non fanno suonare gli altri propri telefoni
        a2 = self.telefono(a.pid)
        da2 = a2.disp()
        a2.j("POST", "push", {"disp": da2, "endpoint": self.push_url + "iscr/rita2"})

        def rita2():
            return [y for y in FINTO_PUSH if y["path"] == "/iscr/rita2"]
        b.manda(cid, db, [da, da2])
        self.assertTrue(aspetta(rita2, 10))
        a2.leggi(da2, a2.leggi(da2)["fino"])
        a.manda(cid, da, [db, da2])
        time.sleep(1)
        self.assertEqual(len(rita2()), 1)
        # un'iscrizione scaduta (410) si toglie da sola
        t = self.entra("Teo")
        dt = t.disp()
        t.j("POST", "push", {"disp": dt, "endpoint": self.push_url + "vecchio/teo"})
        a.manda(self.due(a, t), da, [dt, da2])   # (Rita ha anche il secondo telefono)
        self.assertTrue(aspetta(lambda: [y for y in FINTO_PUSH if y["path"] == "/vecchio/teo"], 10))
        self.assertTrue(aspetta(lambda: not t.j("GET", "stato")["dispositivi"][0]["notifiche"], 10))

    def test_9_permessi_degli_invitati(self):
        v = self.entra("Vera")
        for p in ("/x/chat.html", "/x/chat-cifra.js", "/x/qrcode.js"):
            st, h, b = richiesta(self.s.porta, "GET", p, intest=dict(FUNNEL, Cookie="am_accesso=" + v.biscotto))
            self.assertEqual(st, 200, p)
        for metodo, rotta in (("GET", "stato"), ("GET", "persone"), ("GET", "conversazioni"), ("POST", "conversazioni"),
                              ("POST", "dispositivi"), ("GET", "messaggi?disp=x"), ("POST", "messaggi"), ("POST", "allegati"),
                              ("POST", "allegati/x/0"), ("GET", "allegati/x/0"), ("POST", "blocchi"), ("DELETE", "blocchi/x"),
                              ("POST", "push"), ("DELETE", "push/x"), ("GET", "avvisi?disp=x"), ("POST", "conversazioni/x/membri"),
                              ("DELETE", "conversazioni/x/membri/y"), ("POST", "conversazioni/x/letto")):
            st, h, b = v.chiama(metodo, rotta, {} if metodo == "POST" else None)
            self.assertNotIn(st, (401, 403), (metodo, rotta, b[:200]))
        st, h, b = v.chiama("POST", "conversazioni", {"con": "p"}, intest={"Origin": "https://altro.example"})
        self.assertEqual(st, 403)


class TestChatArchivio(unittest.TestCase):
    """La classe Chat da sola: pulizia dopo 30 giorni, riavvii, limite del giorno, notifiche con la chat aperta."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_chat_archivio")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-chat-archivio-")
        self.m.PERS = self.m.Persone(os.path.join(self.base, "persone.json"))
        self.m.PUBBLICO = "https://mac.esempio.ts.net:10000/"
        self.ch = self.m.Chat(os.path.join(self.base, "chat"))

    def tearDown(self):
        if self.ch.timer:
            self.ch.timer.cancel()
        self.m.PERS = None
        shutil.rmtree(self.base, ignore_errors=True)

    def piu_tardi(self, secondi):
        return unittest.mock.patch.object(self.m.time, "time", return_value=time.time() + secondi)

    def persona(self, nome):
        a = self.m.PERS.crea(nome)
        return a["id"], self.m.PERS.usa_invito(self.m.PERS.invito(a["id"])[0], "iphone")

    def disp(self, pid, accesso):
        did = b64u(os.urandom(16))
        self.ch.registra(pid, accesso, {"id": did, "chiave": chiave_finta()}, "iphone")
        return did

    def coppia(self):
        (a, aa), (b, ab) = self.persona("Anna"), self.persona("Bruno")
        da, db = self.disp(a, aa), self.disp(b, ab)
        cid = self.ch.nuova(a, {"con": b})["conversazione"]["id"]
        return (a, aa, da), (b, ab, db), cid

    def test_der_a_rs(self):
        r, s = b"\x80" + b"\x01" * 31, b"\x00\x7f" + b"\x02" * 30   # r col bit alto (0x00 davanti), s corto (31 byte)
        self.assertEqual(self.m._der_a_rs(rs_a_der(r + s)), r + s)
        for falso in (b"", b"\x30\x02\x02\x00", rs_a_der(r + s)[:-1], b"\x31" + rs_a_der(r + s)[1:]):
            with self.assertRaises(ValueError):
                self.m._der_a_rs(falso)
        # una firma vera di openssl, convertita e controllata
        t, k = self.ch._jwt("https://web.push.apple.com")
        testa, dati, firma = t.split(".")
        self.assertTrue(verifica_es256(k, (testa + "." + dati).encode("ascii"), deb64u(firma), self.base))
        self.assertEqual(self.ch._jwt("https://web.push.apple.com")[0], t)   # si riusa per ore
        self.assertEqual(oct(os.stat(os.path.join(self.base, "chat", "vapid.pem")).st_mode & 0o777), "0o600")

    def test_servizi_di_notifica(self):
        for e in ("https://web.push.apple.com/QWxhZGRpbjpvcGVu", "https://fcm.googleapis.com/fcm/send/abc:def",
                  "https://updates.push.services.mozilla.com/wpush/v2/gAAA", "https://wns2-par02p.notify.windows.com/w/?token=x"):
            self.assertTrue(self.m._push_ammesso(e), e)
        for e in ("http://web.push.apple.com/x", "https://push.apple.com.example.com/x", "https://127.0.0.1/x",
                  "https://example.com/web.push.apple.com/", "https://web.push.apple.com:8443/x", "https://web.push.apple.com/a b"):
            self.assertFalse(self.m._push_ammesso(e), e)

    def test_pulizia_e_trenta_giorni(self):
        (a, aa, da), (b, ab, db), cid = self.coppia()
        preso = self.ch.invia(a, aa, finto_messaggio(cid, da, [db]))["seq"]
        self.ch.ricevi(b, ab, db, preso, 0, 0)   # Bruno l'ha preso: via dal Mac mini alla prossima pulizia
        with self.ch.blocco:
            self.ch._pulisci(forza=True)
        self.assertFalse(os.path.exists(self.ch._file_msg(preso)))
        fermo = self.ch.invia(a, aa, finto_messaggio(cid, da, [db]))["seq"]   # il telefono di Bruno è spento
        al = self.ch.nuovo_allegato(a, {"conv": cid, "dimensione": 128, "pezzi": 1})["id"]
        self.ch.carica_pezzo(a, al, "0", os.urandom(128))
        self.ch.invia(a, aa, dict(finto_messaggio(cid, da, [db]), allegati=[al]))
        mai = self.ch.nuovo_allegato(a, {"conv": cid, "dimensione": 128, "pezzi": 1})["id"]   # mai mandato
        with self.piu_tardi(2 * 86400), self.ch.blocco:
            self.ch._pulisci(forza=True)
        self.assertTrue(os.path.exists(self.ch._file_msg(fermo)))
        self.assertIn(al, self.ch.dati["allegati"])
        self.assertNotIn(mai, self.ch.dati["allegati"])
        with self.piu_tardi(31 * 86400), self.ch.blocco:
            self.ch._pulisci(forza=True)
        self.assertFalse(os.path.exists(self.ch._file_msg(fermo)))
        self.assertEqual((self.ch.dati["allegati"], os.listdir(self.ch.cartella_all)), ({}, []))

    def test_riavvio_e_archivio_rotto(self):
        (a, aa, da), (b, ab, db), cid = self.coppia()
        seq = self.ch.invia(a, aa, finto_messaggio(cid, da, [db]))["seq"]
        ch2 = self.m.Chat(self.ch.cartella)   # dopo un riavvio: stessi messaggi, numeri che non tornano indietro
        self.assertEqual([x["seq"] for x in ch2.ricevi(b, ab, db, 0, 0, 0)["messaggi"]], [seq])
        self.assertGreater(ch2.invia(a, aa, finto_messaggio(cid, da, [db]))["seq"], seq)
        with open(self.ch.file, "w") as f:
            f.write("{rotto")
        ch3 = self.m.Chat(self.ch.cartella)
        self.assertTrue(os.path.exists(self.ch.file + ".rotto"))
        self.assertGreater(ch3.dati["seq"], time.time() - 60)   # più in alto di quello che i telefoni ricordano

    def test_dispositivi_per_persona(self):
        chiavi = ["p:%016x" % i for i in range(11)]
        dd = [self.disp("p", k) for k in chiavi]
        attivi = [x["id"] for x in self.ch.persone("p")["persone"][0]["dispositivi"] if x["attivo"]]
        self.assertEqual(sorted(attivi), sorted(dd[1:]))   # oltre 10 esce quello sentito meno di recente
        nuovo = self.disp("p", chiavi[5])   # stesso browser, dati del sito cancellati: prende il posto del vecchio
        attivi = [x["id"] for x in self.ch.persone("p")["persone"][0]["dispositivi"] if x["attivo"]]
        self.assertIn(nuovo, attivi)
        self.assertNotIn(dd[5], attivi)

    def test_limite_del_giorno(self):
        (a, aa, da), (b, ab, db), cid = self.coppia()
        with unittest.mock.patch.object(self.m, "CHAT_GIORNO_MAX", 1500):
            al = [self.ch.nuovo_allegato(a, {"conv": cid, "dimensione": 1000, "pezzi": 1})["id"] for _ in range(2)]
            self.ch.carica_pezzo(a, al[0], "0", os.urandom(1000))
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.ch.carica_pezzo(a, al[1], "0", os.urandom(1000))
            self.assertEqual((e.exception.codice, e.exception.testo), (429, "Hai raggiunto i 20 GB di oggi: si riprende domani"))
            with unittest.mock.patch.object(self.m.time, "strftime", return_value="2099-01-01"):   # il giorno dopo
                self.ch.carica_pezzo(a, al[1], "0", os.urandom(1000))

    def test_limite_comune_con_i_caricamenti(self):
        # allegati della chat, brani e film contano nello stesso conto di 20 GB al giorno (Quote dei caricamenti)
        (a, aa, da), (b, ab, db), cid = self.coppia()
        q = self.m.Quote(os.path.join(self.base, "quote-comune.json"), 1500)
        with unittest.mock.patch.object(self.m, "QUOTE", q):
            al = [self.ch.nuovo_allegato(a, {"conv": cid, "dimensione": 1000, "pezzi": 1})["id"] for _ in range(2)]
            self.ch.carica_pezzo(a, al[0], "0", os.urandom(1000))
            self.assertEqual(q.usati(self.m._limite(a)), 1000)
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.ch.carica_pezzo(a, al[1], "0", os.urandom(1000))
            self.assertEqual(e.exception.codice, 429)
            self.assertIn("di oggi: si riprende domani", e.exception.testo)

    def test_notifiche_con_la_chat_aperta(self):
        (a, aa, da), (b, ab, db), cid = self.coppia()
        mandate = []
        self.ch._manda_notifica = lambda e: mandate.append(e) or 201
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_PUSH_PROVA": "http://127.0.0.1:9/"}), \
                unittest.mock.patch.object(self.m, "CHAT_PUSH_RITARDO", 0.5):
            self.ch.iscrivi(b, ab, {"disp": db, "endpoint": "http://127.0.0.1:9/b"})
            self.ch.attese[db] = 1   # Bruno ha la chat aperta (attesa lunga)
            seq = self.ch.invia(a, aa, finto_messaggio(cid, da, [db]))["seq"]
            del self.ch.attese[db]
            self.ch.ricevi(b, ab, db, seq, 0, 0)   # e prende subito il messaggio
            time.sleep(1)
            self.assertEqual(mandate, [])
            self.ch.invia(a, aa, finto_messaggio(cid, da, [db]))   # chat chiusa: notifica subito
            self.assertTrue(aspetta(lambda: mandate == ["http://127.0.0.1:9/b"], 5))

    def test_avviso_di_chiamata(self):
        # il centralino delle chiamate usa le notifiche della chat: «Chiamata da Anna» sui telefoni di Bruno
        (a, aa, da), (b, ab, db), cid = self.coppia()
        mandate = []
        self.ch._manda_notifica = lambda e: mandate.append(e) or 201
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_PUSH_PROVA": "http://127.0.0.1:9/"}):
            self.ch.iscrivi(b, ab, {"disp": db, "endpoint": "http://127.0.0.1:9/b"})
            self.ch.avviso_chiamata(b, "arriva", {"id": "c1", "da": a, "da_nome": "Anna", "video": True})
            self.assertTrue(aspetta(lambda: mandate == ["http://127.0.0.1:9/b"], 5))
            ch = self.ch.avvisi(b, ab, db)["chiamate"]
            self.assertEqual([(x["id"], x["evento"], x["nome"], x["video"]) for x in ch], [("c1", "arriva", "Anna", True)])
            self.ch.avviso_chiamata(b, "persa", {"id": "c1", "da": a, "da_nome": "Anna", "video": True})
            self.assertEqual([x["evento"] for x in self.ch.avvisi(b, ab, db)["chiamate"]], ["persa"])
            self.ch.avviso_chiamata(b, "chiusa", {"id": "c1", "da": a, "da_nome": "Anna", "video": True})
            self.assertEqual([(x["id"], x["evento"]) for x in self.ch.avvisi(b, ab, db)["chiamate"]], [("c1", "chiusa")])
            self.assertEqual(self.ch.avvisi(a, aa, da)["chiamate"], [])   # Anna non riceve gli avvisi di Bruno
        # e le funzioni d'aggancio del centralino passano dalla chat (avviso e «Blocca»)
        self.m.CHAT = self.ch
        try:
            self.ch.blocca(b, a, True)
            self.assertTrue(self.m.chiamata_bloccata(a, b))
            self.assertFalse(self.m.chiamata_bloccata(b, a))
            prima = len(mandate)
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_PUSH_PROVA": "http://127.0.0.1:9/"}):
                self.m.avviso_chiamata(b, "arriva", {"id": "c2", "da": a, "da_nome": "Anna", "video": False})
                self.assertTrue(aspetta(lambda: len(mandate) > prima, 5))
        finally:
            self.m.CHAT = None

    def test_bloccato(self):
        (a, aa, da), (b, ab, db), cid = self.coppia()
        self.m.CHAT = self.ch
        try:
            self.ch.blocca(b, a, True)
            self.assertEqual((self.m.chat_bloccato(a, b), self.m.chat_bloccato(b, a)), (True, False))
        finally:
            self.m.CHAT = None


@unittest.skipUnless(DENO, "Deno non c'è: la cifratura del browser si prova solo a mano")
class TestChatCifra(unittest.TestCase):
    """x/chat-cifra.js con la WebCrypto vera (Deno): cifratura, firme e codice di sicurezza, poi due persone che si
    scrivono attraverso il server di prova; alla fine nei file del Mac mini non c'è niente in chiaro."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-chat-deno-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.base, ignore_errors=True)

    def deno(self, *args, rete=None):
        env = dict(os.environ, DENO_DIR=os.path.join(self.base, "deno"), DENO_NO_UPDATE_CHECK="1", NO_COLOR="1")
        x = os.path.join(os.path.dirname(QUI), "x")
        r = subprocess.run([DENO, "run", "--quiet", "--no-config", "--no-lock", "--no-remote", "--no-npm",
                            "--allow-read=%s,%s" % (x, QUI)] + (["--allow-net=" + rete] if rete else []) +
                           [os.path.join(QUI, "test_chat_cifra.js")] + list(args),
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=180, env=env)
        righe = r.stdout.decode("utf-8", "replace").strip().splitlines()
        self.assertTrue(righe, r.stderr.decode("utf-8", "replace")[-2000:])
        j = json.loads(righe[-1])
        self.assertTrue(j["ok"], j.get("errore"))
        return j

    def test_prove_nel_browser(self):
        self.assertEqual(len(self.deno("prove")["prove"]), 6)

    def test_firma_vapid_controllata_da_webcrypto(self):
        m = carica_modulo("musica_libreria_chat_vapid")
        m.PUBBLICO = "https://mac.esempio.ts.net:10000/"
        t, k = m.Chat(os.path.join(self.base, "vapid"))._jwt("https://web.push.apple.com")
        self.assertEqual(self.deno("vapid", t, k)["testa"]["alg"], "ES256")

    def test_due_persone_attraverso_il_mac_mini(self):
        c = prepara_cartelle(os.path.join(self.base, "server"))
        s = Server(self.base, c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        try:
            pers = carica_modulo("musica_libreria_chat_deno").Persone(os.path.join(c["cache"], "persone.json"))
            intest, ip = {}, 30

            def biscotto(pid):
                nonlocal ip
                ip += 1
                st, h, b = richiesta(s.porta, "POST", "/accesso/invito/" + pers.invito(pid)[0], b"", intest=dict(
                    FUNNEL, **{"X-Forwarded-For": "203.0.113.%d" % ip, "Content-Type": "application/x-www-form-urlencoded",
                               "Origin": "https://mac.esempio.ts.net:10000"}))
                self.assertEqual(st, 200)
                v = [x for x in h.get_all("Set-Cookie") if x.startswith("am_accesso=")][0].split(";")[0]
                return {"Tailscale-Funnel-Request": "?1", "X-Forwarded-For": "203.0.113.%d" % ip, "Cookie": v}
            anna, bruno = pers.crea("Anna")["id"], pers.crea("Bruno")["id"]
            intest = {"anna": biscotto(anna), "bruno": biscotto(bruno), "bruno2": biscotto(bruno)}
            j = self.deno("server", "http://127.0.0.1:%d/" % s.porta, json.dumps(intest), rete="127.0.0.1:%d" % s.porta)
        finally:
            s.ferma()
        # sul Mac mini solo cifrato: né i testi né il segno messo in chiaro dentro l'allegato
        cerca = [x.encode("utf-8") for x in j["segreti"] + [j["segno"]]]
        letti = 0
        for radice, _, nomi in os.walk(os.path.join(c["cache"], "chat")):
            for n in nomi:
                with open(os.path.join(radice, n), "rb") as f:
                    dati = f.read()
                letti += len(dati)
                for x in cerca:
                    self.assertNotIn(x, dati, os.path.join(radice, n))
        self.assertGreater(letti, 8 * 1024 * 1024)   # l'allegato c'è (cifrato)


# ----- chiamate vocali e video: il centralino sul Mac mini -----

class TestCentralino(unittest.TestCase):
    """Il centralino delle chiamate, nel processo delle prove (tempi accorciati): squillo su tutti i dispositivi della
    persona chiamata, risponde il primo, rifiutata / occupato / nessuna risposta, linea caduta, gruppi a maglia fino a 4
    e nessuno che si inserisce nella chiamata di altri."""

    NOMI = {"p": "Samuele", "anna": "Anna", "bruno": "Bruno", "carla": "Carla", "dario": "Dario", "elio": "Elio"}

    @classmethod
    def setUpClass(cls):
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_chiamate", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)

    def setUp(self):
        m = self.m
        m.SQUILLO_DURATA, m.CHIAMATA_VIVO, m.CHIAMATA_RESTA, m.CHIAMATE_ORA = 40, 60, 30, 30
        self.avvisi, self.blocchi = [], set()
        self.c = m.Centralino(lambda chi: self.NOMI.get(chi, ""), bloccato=lambda da, a: (da, a) in self.blocchi,
                              avviso=lambda *a: self.avvisi.append(a))

    def errore(self, codice, fn, *a):
        with self.assertRaises(self.m.ErroreExtra) as e:
            fn(*a)
        self.assertEqual(e.exception.codice, codice, e.exception.testo)
        return e.exception.testo

    def seq(self, chi, disp):
        return self.c.attendi(chi, disp, None, 0)["seq"]

    def io(self, vista, chi=None):
        return [x for x in vista["partecipanti"] if x.get("io") or x["id"] == chi][0]

    def stati(self, vista):
        return {x["id"]: x["stato"] for x in vista["partecipanti"]}

    def test_squillo_su_tutti_e_risponde_il_primo(self):
        c = self.c
        s1, s2 = self.seq("anna", "anna-telefono"), self.seq("anna", "anna-mac-0001")
        presi = {}

        def attendi(disp, dopo):
            presi[disp] = c.attendi("anna", disp, dopo, 5)
        fili = [threading.Thread(target=attendi, args=a) for a in (("anna-telefono", s1), ("anna-mac-0001", s2))]
        for f in fili:
            f.start()
        time.sleep(0.2)
        t0 = time.time()
        v = c.chiama("p", "samuele-iphone", ["anna"], True)
        for f in fili:
            f.join(6)
        self.assertLess(time.time() - t0, 2, "l'attesa lunga deve svegliarsi subito")
        self.assertEqual((v["stato"], v["da"], v["video"], self.stati(v)), ("squilla", "p", True, {"p": "dentro", "anna": "squilla"}))
        for disp in ("anna-telefono", "anna-mac-0001"):   # squilla su tutti e due i dispositivi di Anna
            j = presi[disp]
            self.assertEqual([e["tipo"] for e in j["eventi"]], ["chiamata"])
            [x] = j["chiamate"]
            self.assertEqual((x["id"], x["da_nome"], self.io(x)["stato"]), (v["id"], "Samuele", "squilla"))
            self.assertAlmostEqual(self.io(x)["scade"], time.time() + 40, delta=3)
        aspetta(lambda: self.avvisi)
        self.assertEqual(self.avvisi, [("anna", "arriva", {"id": v["id"], "da": "p", "da_nome": "Samuele", "video": True})])
        # risponde il telefono: il Mac vede che ha risposto un altro dispositivo e non può più rispondere
        r = c.rispondi("anna", "anna-telefono", v["id"])
        self.assertEqual((r["stato"], self.io(r)["stato"], self.io(r)["disp"]), ("in corso", "dentro", "anna-telefono"))
        self.assertEqual(c.rispondi("anna", "anna-telefono", v["id"])["stato"], "in corso")   # due tocchi: niente errore
        self.assertIn("altro dispositivo", self.errore(409, c.rispondi, "anna", "anna-mac-0001", v["id"]))
        [x] = c.attendi("anna", "anna-mac-0001", None, 0)["chiamate"]
        self.assertEqual((self.io(x)["stato"], self.io(x)["disp"]), ("dentro", "anna-telefono"))
        self.assertIn("altro", self.errore(409, c.chiudi, "anna", "anna-mac-0001", v["id"]))
        aspetta(lambda: len(self.avvisi) > 1)
        self.assertEqual(self.avvisi[1][:2], ("anna", "chiusa"))   # la notifica sugli altri dispositivi si può togliere
        # chi è dentro chiude: la chiamata è finita per tutti
        f = c.chiudi("p", "samuele-iphone", v["id"])
        self.assertEqual((f["stato"], f["motivo"], self.stati(f)), ("finita", "chiusa", {"p": "uscito", "anna": "uscito"}))
        self.assertEqual(c.attendi("anna", "anna-telefono", None, 0)["chiamate"][0]["stato"], "finita")

    def test_rifiutata_occupato_annullata(self):
        c = self.c
        v = c.chiama("anna", "anna-telefono", "bruno", False)
        r = c.rifiuta("bruno", "bruno-telefono", v["id"])
        self.assertEqual((r["stato"], r["motivo"], self.stati(r)), ("finita", "rifiutata", {"anna": "uscito", "bruno": "rifiutata"}))
        self.assertEqual(c.attendi("anna", "anna-telefono", None, 0)["chiamate"][0]["motivo"], "rifiutata")
        # Anna parla con Bruno: Carla che chiama Anna trova occupato, e così chi chiama Bruno
        v = c.chiama("anna", "anna-telefono", ["bruno"], False)
        c.rispondi("bruno", "bruno-telefono", v["id"])
        o = c.chiama("carla", "carla-telefono", ["anna"], False)
        self.assertEqual((o["stato"], o["motivo"], self.stati(o)["anna"]), ("finita", "occupato", "occupato"))
        self.assertEqual(c.chiama("dario", "dario-telefono", ["bruno"], False)["motivo"], "occupato")
        self.assertNotIn(o["id"], [x["id"] for x in c.attendi("anna", "anna-telefono", None, 0)["chiamate"]
                                   if self.io(x)["stato"] == "squilla"])
        self.assertIn("già in una chiamata", self.errore(409, c.chiama, "anna", "anna-telefono", ["carla"], False))
        c.chiudi("bruno", "bruno-telefono", v["id"])
        # chi chiama chiude prima che rispondano: annullata, e per chi era chiamato è una chiamata persa
        v = c.chiama("carla", "carla-telefono", ["anna"], True)
        a = c.chiudi("carla", "carla-telefono", v["id"])
        self.assertEqual((a["stato"], a["motivo"], self.stati(a)), ("finita", "annullata", {"carla": "uscito", "anna": "annullata"}))
        aspetta(lambda: ("anna", "persa") in [x[:2] for x in self.avvisi])
        self.assertIn("non squilla più", self.errore(409, c.rispondi, "anna", "anna-telefono", v["id"]))

    def test_nessuna_risposta_dopo_lo_squillo(self):
        m, c = self.m, self.c
        m.SQUILLO_DURATA = 0.5
        s = self.seq("p", "samuele-iphone")
        v = c.chiama("p", "samuele-iphone", ["anna"], False)
        t0 = time.time()
        fine = None
        while time.time() - t0 < 5 and not fine:   # l'attesa lunga di chi chiama si sveglia alla scadenza dello squillo
            j = c.attendi("p", "samuele-iphone", s, 5)
            s = j["seq"]
            fine = [x for x in j["chiamate"] if x["id"] == v["id"] and x["stato"] == "finita"]
        self.assertTrue(fine)
        self.assertLess(time.time() - t0, 2)
        self.assertEqual((fine[0]["motivo"], self.stati(fine[0])["anna"]), ("nessuna risposta", "nessuna risposta"))
        aspetta(lambda: ("anna", "persa") in [x[:2] for x in self.avvisi])
        self.errore(409, c.rispondi, "anna", "anna-telefono", v["id"])
        # una chiamata finita resta visibile per un po' (per dire com'è finita), poi sparisce
        m.CHIAMATA_RESTA = 0.2
        time.sleep(0.3)
        self.assertEqual(c.attendi("p", "samuele-iphone", None, 0)["chiamate"], [])
        self.errore(404, c.chiudi, "p", "samuele-iphone", v["id"])

    def test_linea_caduta(self):
        m, c = self.m, self.c
        m.CHIAMATA_VIVO = 0.5
        v = c.chiama("anna", "anna-telefono", ["bruno"], False)
        c.rispondi("bruno", "bruno-telefono", v["id"])
        for _ in range(4):   # Anna continua ad aspettare, il telefono di Bruno non si fa più sentire
            c.attendi("anna", "anna-telefono", None, 0)
            time.sleep(0.25)
        [x] = c.attendi("anna", "anna-telefono", None, 0)["chiamate"]
        self.assertEqual((x["stato"], x["motivo"], self.stati(x)), ("finita", "caduta", {"anna": "uscito", "bruno": "caduta"}))

    def test_gruppo_a_maglia(self):
        c = self.c
        v = c.chiama("p", "samuele-iphone", ["anna", "bruno"], True)
        self.assertEqual(self.stati(v), {"p": "dentro", "anna": "squilla", "bruno": "squilla"})
        a = c.rispondi("anna", "anna-telefono", v["id"])
        self.assertEqual([x["id"] for x in a["partecipanti"] if x["stato"] == "dentro" and x["id"] != "anna"], ["p"])
        b = c.rispondi("bruno", "bruno-telefono", v["id"])
        # chi entra manda l'offerta a chi è già dentro: Bruno a Samuele e ad Anna
        self.assertEqual(sorted(x["id"] for x in b["partecipanti"] if x["stato"] == "dentro" and x["id"] != "bruno"), ["anna", "p"])
        self.assertNotIn("disp", [x for x in b["partecipanti"] if x["id"] == "anna"][0])   # i dispositivi degli altri no
        g = c.aggiungi("anna", "anna-telefono", v["id"], ["carla"])
        self.assertEqual(self.stati(g)["carla"], "squilla")
        self.assertIn("4", self.errore(409, c.aggiungi, "p", "samuele-iphone", v["id"], ["dario"]))
        self.errore(409, c.aggiungi, "p", "samuele-iphone", v["id"], ["bruno"])   # già dentro
        self.errore(409, c.aggiungi, "carla", "carla-telefono", v["id"], ["dario"])   # Carla squilla, non è dentro
        self.assertIn("4", self.errore(409, c.chiama, "elio", "elio-telefono", ["anna", "bruno", "carla", "dario"], False))
        # chi esce lascia gli altri in chiamata; Carla che rifiuta pure
        self.assertEqual(c.chiudi("p", "samuele-iphone", v["id"])["stato"], "in corso")
        r = c.rifiuta("carla", "carla-telefono", v["id"])
        self.assertEqual((r["stato"], self.stati(r)), ("in corso", {"p": "uscito", "anna": "dentro", "bruno": "dentro", "carla": "rifiutata"}))
        # chi è uscito può essere richiamato dentro
        self.assertEqual(self.stati(c.aggiungi("bruno", "bruno-telefono", v["id"], "p"))["p"], "squilla")
        c.rispondi("p", "samuele-mac-001", v["id"])
        s = self.seq("p", "samuele-mac-001")
        c.segnale("anna", "anna-telefono", v["id"], "p", "offerta", {"sdp": "v=0"})
        self.assertEqual([e["da"] for e in c.attendi("p", "samuele-mac-001", s, 0)["eventi"] if e["tipo"] == "segnale"], ["anna"])

    def test_segnali_e_nessuno_si_inserisce(self):
        c = self.c
        v = c.chiama("anna", "anna-telefono", ["bruno"], True)
        cid = v["id"]
        self.errore(409, c.segnale, "bruno", "bruno-telefono", cid, "anna", "offerta", {"sdp": "x"})   # squilla: non ancora dentro
        c.rispondi("bruno", "bruno-telefono", cid)
        sa, sb, sb2 = self.seq("anna", "anna-telefono"), self.seq("bruno", "bruno-telefono"), self.seq("bruno", "bruno-mac-0001")
        self.assertEqual(c.segnale("bruno", "bruno-telefono", cid, "anna", "offerta", {"type": "offer", "sdp": "v=0"}), {"ok": True})
        c.segnale("anna", "anna-telefono", cid, "bruno", "candidati", [{"candidate": "candidate:1"}])
        j = c.attendi("anna", "anna-telefono", sa, 1)
        [e] = [e for e in j["eventi"] if e["tipo"] == "segnale"]
        self.assertEqual((e["chiamata"], e["da"], e["segnale"], e["dati"]), (cid, "bruno", "offerta", {"type": "offer", "sdp": "v=0"}))
        self.assertNotIn("per", e)
        self.assertEqual([e["segnale"] for e in c.attendi("bruno", "bruno-telefono", sb, 1)["eventi"] if e["tipo"] == "segnale"], ["candidati"])
        # l'altro dispositivo di Bruno non riceve i segnali e non ne manda
        self.assertEqual([e for e in c.attendi("bruno", "bruno-mac-0001", sb2, 0)["eventi"] if e["tipo"] == "segnale"], [])
        self.errore(409, c.segnale, "bruno", "bruno-mac-0001", cid, "anna", "offerta", {"sdp": "x"})
        # Carla non vede la chiamata e non ci entra in nessun modo: per lei non esiste
        self.assertEqual(c.attendi("carla", "carla-telefono", None, 0)["chiamate"], [])
        for az in (c.rispondi, c.rifiuta, c.chiudi):
            self.errore(404, az, "carla", "carla-telefono", cid)
        self.errore(404, c.segnale, "carla", "carla-telefono", cid, "anna", "offerta", {"sdp": "x"})
        self.errore(404, c.aggiungi, "carla", "carla-telefono", cid, ["dario"])
        self.errore(404, c.segnale, "anna", "anna-telefono", cid, "carla", "offerta", {"sdp": "x"})   # nemmeno ricevere
        self.errore(404, c.segnale, "anna", "anna-telefono", cid, "anna", "offerta", {"sdp": "x"})
        self.errore(404, c.rispondi, "carla", "carla-telefono", "nonesiste")
        # messaggi strani
        self.errore(400, c.segnale, "anna", "anna-telefono", cid, "bruno", "comando", {"x": 1})
        self.errore(400, c.segnale, "anna", "anna-telefono", cid, "bruno", "offerta", "testo")
        self.errore(413, c.segnale, "anna", "anna-telefono", cid, "bruno", "offerta", {"sdp": "x" * 70000})
        c.chiudi("anna", "anna-telefono", cid)
        self.errore(409, c.segnale, "bruno", "bruno-telefono", cid, "anna", "offerta", {"sdp": "x"})   # finita

    def test_richieste_non_valide_e_limiti(self):
        m, c = self.m, self.c
        self.errore(400, c.chiama, "anna", "x", ["bruno"], False)                  # dispositivo non valido
        self.errore(400, c.attendi, "anna", "../../etc", None, 0)
        self.errore(400, c.chiama, "anna", "anna-telefono", [], False)
        self.errore(400, c.chiama, "anna", "anna-telefono", ["anna"], False)       # sé stessi
        self.errore(400, c.chiama, "anna", "anna-telefono", ["bruno", "bruno"], False)
        self.errore(400, c.chiama, "anna", "anna-telefono", [{"id": "bruno"}], False)
        self.errore(404, c.chiama, "anna", "anna-telefono", ["sconosciuto"], False)
        m.CHIAMATE_ORA = 3
        for _ in range(3):
            c.chiudi("anna", "anna-telefono", c.chiama("anna", "anna-telefono", ["bruno"], False)["id"])
        self.errore(429, c.chiama, "anna", "anna-telefono", ["bruno"], False)
        self.assertEqual(c.chiama("bruno", "bruno-telefono", ["anna"], False)["stato"], "squilla")   # gli altri sì

    def test_bloccato_non_squilla(self):
        c = self.c
        self.blocchi.add(("anna", "bruno"))   # Bruno ha bloccato Anna (lo decide la chat)
        v = c.chiama("anna", "anna-telefono", ["bruno"], False)
        self.assertEqual(self.stati(v), {"anna": "dentro", "bruno": "squilla"})   # per Anna squilla…
        self.assertEqual(c.attendi("bruno", "bruno-telefono", None, 0)["chiamate"], [])   # …ma a Bruno no
        self.errore(404, c.rispondi, "bruno", "bruno-telefono", v["id"])
        time.sleep(0.1)
        self.assertEqual(self.avvisi, [])
        self.assertEqual(c.chiama("carla", "carla-telefono", ["bruno"], False)["stato"], "squilla")   # e Bruno non è occupato

    def test_ice(self):
        m = self.m
        m.STUN, m.TURN_URL, m.TURN_SEGRETO = m.STUN_PREDEFINITO, "", ""
        self.assertEqual(m.ice_server(), {"iceServers": [{"urls": ["stun:stun.l.google.com:19302"]}], "turn": False})
        m.TURN_URL, m.TURN_UTENTE, m.TURN_SEGRETO = "turn:mac.esempio.ts.net:3478,turns:mac.esempio.ts.net:443?transport=tcp", "atlante", "segreto di prova"
        j = m.ice_server(ora=1700000000)
        self.assertTrue(j["turn"])
        t = j["iceServers"][1]
        self.assertEqual((t["urls"], t["username"]), (["turn:mac.esempio.ts.net:3478", "turns:mac.esempio.ts.net:443?transport=tcp"],
                                                      "%d:atlante" % (1700000000 + m.TURN_DURATA)))
        import base64
        import hashlib
        import hmac
        atteso = base64.b64encode(hmac.new(b"segreto di prova", t["username"].encode(), hashlib.sha1).digest()).decode()
        self.assertEqual(t["credential"], atteso)   # come coturn con use-auth-secret / static-auth-secret
        m.TURN_SEGRETO = ""   # senza segreto il ponte non si annuncia
        self.assertFalse(m.ice_server()["turn"])
        # configurazione: STUN da argomento o ATLANTE_STUN, indirizzi strani scartati; TURN solo dall'ambiente
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_TURN_URL": "turn:a.example:3478, http://x", "ATLANTE_TURN_SEGRETO": "s",
                                                   "ATLANTE_TURN_UTENTE": "atl ante<>"}):
            m._prepara_chiamate("stun:uno.example:3478, javascript:x ,stuns:due.example")
        self.assertEqual((m.STUN, m.TURN_URL, m.TURN_UTENTE, m.TURN_SEGRETO),
                         ("stun:uno.example:3478,stuns:due.example", "turn:a.example:3478", "atlante", "s"))
        with unittest.mock.patch.dict(os.environ, {}, clear=True):
            m._prepara_chiamate(None)
        self.assertEqual((m.STUN, m.TURN_URL, m.TURN_SEGRETO), (m.STUN_PREDEFINITO, "", ""))

    def test_chi_puo_chiamare(self):
        m = self.m

        class R:
            pass
        h = R()
        h._chi = {"ruolo": "casa", "persona": None, "chiave": None}
        self.assertEqual(self.errore(403, m._chi_chiama, h)[:13], "Le chiamate s")   # rete di casa senza nessuno: no
        h._chi = {"ruolo": "proprietario", "persona": None, "chiave": None}
        self.assertEqual(m._chi_chiama(h), "p")
        h._chi = {"ruolo": "invitato", "persona": "0123456789abcdef", "chiave": "x"}
        self.assertEqual(m._chi_chiama(h), "0123456789abcdef")


class TestChiamateServer(unittest.TestCase):
    """Le rotte api/extra/chiamate… sul server vero: Samuele (dal Mac) e due invitate (da Internet con il biscotto)."""

    ORIGINE = {"Origin": "https://mac.esempio.ts.net:10000"}

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-chiamate-")
        cls.c = prepara_cartelle(cls.base)
        with open(os.path.join(cls.c["app"], "x", "chiamate.html"), "w", encoding="utf-8") as f:
            f.write("<!doctype html><title>Chiamate</title>")
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_chiamate_srv", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def entra(self, nome, ip):
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        st, h, b = richiesta(self.s.porta, "POST", "/accesso/invito/" + codice, b"",
                             intest=dict(FUNNEL, **{"X-Forwarded-For": ip, "Content-Type": "application/x-www-form-urlencoded",
                                                    "Origin": self.ORIGINE["Origin"]}))
        self.assertEqual(st, 200, b[:300])
        v = [x for x in h.get_all("Set-Cookie") if x.startswith("am_accesso=")][0].split(";")[0].split("=", 1)[1]
        return a["id"], v

    def come(self, biscotto, metodo, p, corpo=None, origine=True):
        h = dict(FUNNEL, Cookie="am_accesso=" + biscotto)
        if origine:
            h.update(self.ORIGINE)
        st, _, b = richiesta(self.s.porta, metodo, p, corpo, intest=h)
        return st, (json.loads(b.decode("utf-8")) if b else None)

    def samuele(self, metodo, p, corpo=None):
        st, _, b = richiesta(self.s.porta, metodo, p, corpo)
        return st, (json.loads(b.decode("utf-8")) if b else None)

    def test_chiamata_da_internet(self):
        ila, vi = self.entra("Ilaria", "203.0.113.200")
        luca, vl = self.entra("Luca", "203.0.113.201")
        # chi si può chiamare: tutti tranne sé, solo id e nome
        st, j = self.come(vi, "GET", "/api/extra/chiamate/persone")
        self.assertEqual(st, 200)
        self.assertEqual(j["io"], {"id": ila, "nome": "Ilaria"})
        self.assertIn({"id": "p", "nome": "Samuele"}, j["persone"])
        self.assertIn({"id": luca, "nome": "Luca"}, j["persone"])
        self.assertNotIn(ila, [x["id"] for x in j["persone"]])
        self.assertTrue(all(set(x) == {"id", "nome"} for x in j["persone"]), j)
        st, j = self.samuele("GET", "/api/extra/chiamate/persone")
        self.assertEqual(j["io"], {"id": "p", "nome": "Samuele"})
        self.assertNotIn("p", [x["id"] for x in j["persone"]])
        st, j = self.come(vi, "GET", "/api/extra/chiamate/ice")
        self.assertEqual((st, j["iceServers"][0]["urls"], j["turn"]), (200, ["stun:stun.l.google.com:19302"], False))
        # la pagina e le rotte delle chiamate sono permesse agli invitati
        for metodo, p in (("GET", "/x/chiamate.html"), ("GET", "/api/extra/chiamate/attendi?disp=ilaria-tel-01"),
                          ("POST", "/api/extra/chiamate/abc/chiudi")):
            st, _, b = richiesta(self.s.porta, metodo, p, {} if metodo == "POST" else None,
                                 intest=dict(FUNNEL, Cookie="am_accesso=" + vi, **self.ORIGINE))
            self.assertNotIn(st, (401, 403), (metodo, p, b[:200]))
        # Samuele ha l'app aperta su due dispositivi; Ilaria lo chiama in video
        s1 = self.samuele("GET", "/api/extra/chiamate/attendi?disp=samuele-iphone-1")[1]["seq"]
        presi = {}
        f = threading.Thread(target=lambda: presi.update(j=self.samuele(
            "GET", "/api/extra/chiamate/attendi?disp=samuele-iphone-1&dopo=%d&attesa=10" % s1)[1]))
        f.start()
        time.sleep(0.3)
        si = self.come(vi, "GET", "/api/extra/chiamate/attendi?disp=ilaria-tel-01")[1]["seq"]
        st, j = self.come(vi, "POST", "/api/extra/chiamate", {"a": ["p"], "video": True, "disp": "ilaria-tel-01"})
        self.assertEqual(st, 200, j)
        cid = j["chiamata"]["id"]
        f.join(12)
        [x] = presi["j"]["chiamate"]
        self.assertEqual((x["id"], x["da"], x["da_nome"], x["video"]), (cid, ila, "Ilaria", True))
        # Luca non la vede e non ci entra
        self.assertEqual(self.come(vl, "GET", "/api/extra/chiamate/attendi?disp=luca-tel-0001")[1]["chiamate"], [])
        for az in ("rispondi", "rifiuta", "chiudi"):
            self.assertEqual(self.come(vl, "POST", "/api/extra/chiamate/%s/%s" % (cid, az), {"disp": "luca-tel-0001"})[0], 404, az)
        self.assertEqual(self.come(vl, "POST", "/api/extra/chiamate/%s/segnale" % cid,
                                   {"disp": "luca-tel-0001", "a": "p", "tipo": "offerta", "dati": {"sdp": "x"}})[0], 404)
        # risponde l'iPhone di Samuele; dal Mac non si risponde più
        st, j = self.samuele("POST", "/api/extra/chiamate/%s/rispondi" % cid, {"disp": "samuele-iphone-1"})
        self.assertEqual((st, j["chiamata"]["stato"]), (200, "in corso"))
        self.assertEqual(self.samuele("POST", "/api/extra/chiamate/%s/rispondi" % cid, {"disp": "samuele-mac-0001"})[0], 409)
        # chi entra manda l'offerta: arriva al telefono di Ilaria
        st, j = self.samuele("POST", "/api/extra/chiamate/%s/segnale" % cid,
                             {"disp": "samuele-iphone-1", "a": ila, "tipo": "offerta", "dati": {"type": "offer", "sdp": "v=0"}})
        self.assertEqual((st, j), (200, {"ok": True}))
        j = self.come(vi, "GET", "/api/extra/chiamate/attendi?disp=ilaria-tel-01&dopo=%d&attesa=5" % si)[1]
        self.assertEqual([(e["da"], e["segnale"]) for e in j["eventi"] if e["tipo"] == "segnale"], [("p", "offerta")])
        # da un altro sito no; Ilaria chiude
        self.assertEqual(self.come(vi, "POST", "/api/extra/chiamate/%s/chiudi" % cid, {"disp": "ilaria-tel-01"}, origine=False)[0], 200)
        st, _, b = richiesta(self.s.porta, "POST", "/api/extra/chiamate", {"a": ["p"], "disp": "ilaria-tel-01"},
                             intest=dict(FUNNEL, Cookie="am_accesso=" + vi, Origin="https://altro.example"))
        self.assertEqual(st, 403)
        j = self.samuele("GET", "/api/extra/chiamate/attendi?disp=samuele-iphone-1")[1]
        self.assertEqual([(x["stato"], x["motivo"]) for x in j["chiamate"]], [("finita", "chiusa")])
        # richieste sbagliate
        self.assertEqual(self.samuele("GET", "/api/extra/chiamate/attendi?disp=samuele-iphone-1&dopo=x")[0], 400)
        self.assertEqual(self.samuele("GET", "/api/extra/chiamate")[0], 405)
        self.assertEqual(self.samuele("POST", "/api/extra/chiamate/persone", {})[0], 405)
        self.assertEqual(self.samuele("GET", "/api/extra/chiamate/niente")[0], 404)
        # una persona revocata sparisce dall'elenco e non chiama più
        self.pers.revoca_persona(luca)
        self.assertNotIn(luca, [x["id"] for x in self.come(vi, "GET", "/api/extra/chiamate/persone")[1]["persone"]])
        self.assertEqual(self.come(vl, "GET", "/api/extra/chiamate/persone")[0], 401)


# ----- posizione condivisa, cifrata da telefono a telefono -----
#
# Il Mac mini non decifra niente: qui le posizioni sono byte a caso della grandezza giusta e le chiavi pubbliche punti
# veri della curva P-256 (calcolati qui sotto). La cifratura vera (x/cifra.js) si prova con Deno in TestPosizioneJS.

_POS_P = 2 ** 256 - 2 ** 224 + 2 ** 192 + 2 ** 96 - 1
_POS_G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
          0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)
_POS_DENO = shutil.which("deno") or next((p for p in ("/opt/homebrew/bin/deno", "/usr/local/bin/deno")
                                          if os.path.isfile(p)), None)


def _pos_b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def _pos_somma(a, b):
    """Somma di due punti della curva P-256 (y² = x³ − 3x + b), None è il punto all'infinito."""
    p = _POS_P
    if a is None:
        return b
    if b is None:
        return a
    if a[0] == b[0] and (a[1] + b[1]) % p == 0:
        return None
    if a == b:
        k = (3 * a[0] * a[0] - 3) * pow(2 * a[1], p - 2, p) % p
    else:
        k = (b[1] - a[1]) * pow(b[0] - a[0], p - 2, p) % p
    x = (k * k - a[0] - b[0]) % p
    return x, (k * (a[0] - x) - a[1]) % p


def _pos_punto(k):
    r, q = None, _POS_G
    while k:
        if k & 1:
            r = _pos_somma(r, q)
        q = _pos_somma(q, q)
        k >>= 1
    return r


def _pos_chiave(k):
    """Chiave pubblica P-256 vera (k·G), non compressa, in base64url: come la manda il browser."""
    x, y = _pos_punto(k)
    return _pos_b64(b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big"))


def _pos_id(n):
    """Id di un dispositivo come lo crea il browser (16 byte in base64url), qui riconoscibile."""
    return _pos_b64(("disp-%011d" % n).encode("ascii"))


def _pos_busta(dispositivi, n=300):
    """Aggiornamento «cifrato» per i dispositivi dati: byte a caso, con le grandezze vere."""
    return {"id": _pos_b64(os.urandom(16)), "corpo": _pos_b64(os.urandom(n)), "sale": _pos_b64(os.urandom(16)),
            "chiavi": {d: _pos_b64(os.urandom(60)) for d in dispositivi}}


def _pos_modulo(nome):
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location(nome, SERVER)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


class TestPosizione(unittest.TestCase):
    """«Condividi la posizione»: chiavi dei dispositivi, condivisione dal vivo e di un punto, solo per chi è in Atlante
    (Samuele e invitati); nessuno legge le posizioni (cifrate) destinate ad altri."""

    ORIGINE = {"Origin": "https://mac.esempio.ts.net:10000"}
    IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15"
    S1, A1, M1, A2 = _pos_id(1), _pos_id(2), _pos_id(3), _pos_id(4)
    KS1, KA1, KM1, KA2 = _pos_chiave(11), _pos_chiave(12), _pos_chiave(13), _pos_chiave(14)

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-posizione-")
        cls.c = prepara_cartelle(cls.base)
        for f in ("x/naviga.html", "x/posizione.html", "x/posizione.js", "x/cifra.js", "x/benessere.html", "x/kit.js"):
            with open(os.path.join(cls.c["app"], f), "w", encoding="utf-8") as fh:
                fh.write("ciao")
        # con ATLANTE_PROPRIETARI dalla rete Tailscale è Samuele solo quel login: gli altri sono «casa»
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_PROPRIETARI": "samuele@example.com"}):
            cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        cls.m = _pos_modulo("musica_libreria_posizione")
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cls.anna, cls.marco = cls.entra("Anna", "203.0.113.150"), cls.entra("Marco", "203.0.113.151")
        cls.anna2 = (cls.anna[0], cls.biscotto_nuovo(cls.anna[0], "203.0.113.152"))   # il secondo telefono di Anna
        for chi, did, k in ((None, cls.S1, cls.KS1), (cls.anna, cls.A1, cls.KA1), (cls.marco, cls.M1, cls.KM1)):
            st, j = cls.come(chi, "POST", "chiavi", {"id": did, "chiave": k})
            assert st == 200, (st, j)

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    @classmethod
    def biscotto_nuovo(cls, pid, ip):
        codice, _ = cls.pers.invito(pid)
        h = dict(FUNNEL, **{"X-Forwarded-For": ip, "User-Agent": cls.IPHONE,
                            "Content-Type": "application/x-www-form-urlencoded"}, **cls.ORIGINE)
        st, hh, b = richiesta(cls.s.porta, "POST", "/accesso/invito/" + codice, b"", intest=h)
        assert st == 200, b[:300]
        v = [x for x in hh.get_all("Set-Cookie") or [] if x.startswith("am_accesso=o.")]
        return v[0].split(";")[0].split("=", 1)[1]

    @classmethod
    def entra(cls, nome, ip):
        pid = cls.pers.crea(nome)["id"]
        return pid, cls.biscotto_nuovo(pid, ip)

    @classmethod
    def come(cls, chi, metodo, p, corpo=None):
        """(codice, risposta) di una richiesta a api/extra/<p>: Samuele dal Mac (chi=None), «casa» (dalla rete Tailscale
        con un login che non è di Samuele) o un invitato (persona, biscotto) da Internet."""
        if chi is None:
            h = {}
        elif chi == "casa":
            h = {"X-Forwarded-For": "100.100.1.2"}
        else:
            h = dict(FUNNEL, **{"X-Forwarded-For": "203.0.113.150", "Cookie": "am_accesso=" + chi[1],
                                "User-Agent": cls.IPHONE}, **cls.ORIGINE)
        st, hh, b = richiesta(cls.s.porta, metodo, "/api/extra/" + p, corpo, intest=h)
        try:
            j = json.loads(b.decode("utf-8")) if b else None
        except ValueError:
            j = None
        return st, j

    def condividi(self, chi=None, a=None, tipo="vivo", durata=3600, disp=None):
        st, j = self.come(chi, "POST", "posizione", {"tipo": tipo, "a": a or [self.anna[0]], "durata": durata,
                                                    "disp": disp or self.S1})
        self.assertEqual(st, 200, j)
        return j["condivisione"]

    def per_me(self, chi, disp, cid):
        st, j = self.come(chi, "GET", "posizione?disp=" + disp)
        self.assertEqual(st, 200, j)
        return next((x for x in j["per_me"] if x["id"] == cid), None)

    def test_1_chiavi_dei_dispositivi(self):
        anna, marco = self.anna[0], self.marco[0]
        st, j = self.come(self.anna, "GET", "chiavi")
        self.assertEqual(st, 200, j)
        self.assertEqual(j["io"], anna)
        self.assertEqual(j["persone"][0]["id"], "p")   # Samuele per primo, poi gli invitati
        per = {p["id"]: p for p in j["persone"]}
        self.assertEqual(per["p"]["nome"], "Samuele")
        self.assertEqual(per["p"]["dispositivi"], [{"id": self.S1, "chiave": self.KS1, "attivo": True}])
        self.assertEqual(per[anna]["dispositivi"], [{"id": self.A1, "chiave": self.KA1, "attivo": True}])
        self.assertEqual((per[marco]["nome"], per[marco]["dispositivi"][0]["id"]), ("Marco", self.M1))
        self.assertEqual(self.come(None, "GET", "chiavi")[1]["io"], "p")
        # lo stesso dispositivo con la stessa chiave: va bene (il telefono la rimanda a ogni apertura)
        self.assertEqual(self.come(self.anna, "POST", "chiavi", {"id": self.A1, "chiave": self.KA1})[0], 200)
        # l'id di un altro, o lo stesso id con un'altra chiave: no
        self.assertEqual(self.come(self.anna, "POST", "chiavi", {"id": self.S1, "chiave": self.KA1})[0], 409)
        self.assertEqual(self.come(None, "POST", "chiavi", {"id": self.S1, "chiave": self.KA1})[0], 409)
        x, y = _pos_punto(15)
        storta = _pos_b64(b"\x04" + x.to_bytes(32, "big") + ((y + 1) % _POS_P).to_bytes(32, "big"))
        for corpo in ({"id": _pos_id(90), "chiave": storta}, {"id": _pos_id(90), "chiave": self.KA1[:40]},
                      {"id": "corto", "chiave": _pos_chiave(16)}, {"id": _pos_id(90)}, {"chiave": _pos_chiave(16)}):
            self.assertEqual(self.come(self.anna, "POST", "chiavi", corpo)[0], 400, corpo)
        # dalla rete di casa non si sa chi c'è: niente chiavi né posizioni
        for metodo, p, corpo in (("GET", "chiavi", None), ("POST", "chiavi", {"id": _pos_id(91), "chiave": _pos_chiave(17)}),
                                 ("GET", "posizione", None), ("POST", "posizione", {"tipo": "punto"})):
            st, j = self.come("casa", metodo, p, corpo)
            self.assertEqual(st, 403, (metodo, p))
            self.assertIn("rete di casa", j["errore"])

    def test_2_dal_vivo(self):
        anna = self.anna[0]
        c = self.condividi(a=[anna], durata=3600)
        self.assertEqual((c["tipo"], c["a"], c["seq"]), ("vivo", [{"id": anna, "nome": "Anna"}], 0))
        self.assertAlmostEqual(c["scade"], time.time() + 3600, delta=10)
        self.assertEqual(c["mancano"], [self.A1])   # nessuna posizione ancora: manca il telefono di Anna
        # Anna la vede subito, senza posizione
        x = self.per_me(self.anna, self.A1, c["id"])
        self.assertEqual((x["tipo"], x["da"], x["pos"]), ("vivo", {"id": "p", "nome": "Samuele"}, None))
        b = _pos_busta([self.A1])
        st, j = self.come(None, "POST", "posizione/" + c["id"], dict(b, disp=self.S1))
        self.assertEqual(st, 200, j)
        self.assertEqual((j["seq"], j["mancano"]), (1, []))
        x = self.per_me(self.anna, self.A1, c["id"])
        self.assertEqual(x["seq"], 1)
        # ad Anna arriva solo la chiave cifrata per il suo telefono, non quelle degli altri dispositivi
        self.assertEqual(x["pos"], {"id": b["id"], "disp": self.S1, "corpo": b["corpo"], "sale": b["sale"],
                                    "chiave": b["chiavi"][self.A1]})
        # senza dire il dispositivo: la condivisione sì, la posizione no
        st, j = self.come(self.anna, "GET", "posizione")
        self.assertIsNone(next(y for y in j["per_me"] if y["id"] == c["id"])["pos"])
        st, j = self.come(None, "GET", "posizione")
        self.assertEqual([y["id"] for y in j["mie"] if y["id"] == c["id"]], [c["id"]])
        self.assertEqual(j["io"], {"id": "p", "nome": "Samuele"})
        self.assertEqual(self.come(None, "DELETE", "posizione/" + c["id"])[0], 200)
        self.assertIsNone(self.per_me(self.anna, self.A1, c["id"]))
        self.assertEqual(self.come(None, "DELETE", "posizione/" + c["id"])[0], 404)

    def test_3_nessuno_legge_quelle_degli_altri(self):
        anna = self.anna[0]
        c = self.condividi(a=[anna])
        b = _pos_busta([self.A1, self.M1])   # anche per il telefono di Marco, che non è tra i destinatari
        self.assertEqual(self.come(None, "POST", "posizione/" + c["id"], dict(b, disp=self.S1))[0], 200)
        # Marco non la vede, né con il suo telefono né con l'id di quello di Anna
        self.assertIsNone(self.per_me(self.marco, self.M1, c["id"]))
        self.assertEqual(self.come(self.marco, "GET", "posizione?disp=" + self.A1)[0], 404)
        self.assertEqual(self.come(self.anna, "GET", "posizione?disp=" + self.S1)[0], 404)
        # chi la riceve non la cambia e non la ferma; un altro non la usa per mandare
        self.assertEqual(self.come(self.anna, "POST", "posizione/" + c["id"], dict(_pos_busta([self.A1]), disp=self.A1))[0], 404)
        self.assertEqual(self.come(self.marco, "DELETE", "posizione/" + c["id"])[0], 404)
        self.assertEqual(self.come(self.anna, "DELETE", "posizione/" + c["id"])[0], 404)
        self.assertEqual(self.come(self.marco, "POST", "posizione", {"tipo": "punto", "a": [anna], "durata": 900,
                                                                    "disp": self.A1})[0], 404)
        # e la condivisione c'è ancora, con la posizione solo per Anna
        x = self.per_me(self.anna, self.A1, c["id"])
        self.assertEqual(x["pos"]["chiave"], b["chiavi"][self.A1])
        st, j = self.come(self.marco, "GET", "posizione?disp=" + self.M1)
        self.assertNotIn(b["chiavi"][self.M1], json.dumps(j))
        self.assertNotIn(b["corpo"], json.dumps(j))
        self.come(None, "DELETE", "posizione/" + c["id"])

    def test_4_nuovo_telefono_del_destinatario(self):
        anna = self.anna[0]
        self.assertEqual(self.come(self.anna2, "POST", "chiavi", {"id": self.A2, "chiave": self.KA2})[0], 200)
        try:
            c = self.condividi(a=[anna])
            st, j = self.come(None, "POST", "posizione/" + c["id"], dict(_pos_busta([self.A1]), disp=self.S1))
            self.assertEqual(j["mancano"], [self.A2])   # il telefono che manda rilegge le chiavi e cifra anche per lui
            st, j = self.come(None, "GET", "posizione")
            self.assertEqual(next(y for y in j["mie"] if y["id"] == c["id"])["mancano"], [self.A2])
            self.assertIsNone(self.per_me(self.anna2, self.A2, c["id"])["pos"])
            time.sleep(self.m.POS_OGNI + 0.1)
            b = _pos_busta([self.A1, self.A2])
            st, j = self.come(None, "POST", "posizione/" + c["id"], dict(b, disp=self.S1))
            self.assertEqual((st, j["mancano"]), (200, []))
            self.assertEqual(self.per_me(self.anna2, self.A2, c["id"])["pos"]["chiave"], b["chiavi"][self.A2])
            self.come(None, "DELETE", "posizione/" + c["id"])
        finally:   # il secondo telefono esce: le altre prove contano solo A1
            self.pers.revoca_dispositivo(self.anna2[1].split(".")[2])

    def test_5_punto_e_limiti(self):
        anna, marco = self.anna[0], self.marco[0]
        p = self.condividi(a=[anna, marco], tipo="punto", durata=0)
        self.assertAlmostEqual(p["scade"], time.time() + 12 * 3600, delta=10)   # «finché non la fermi»: al più 12 ore
        self.assertEqual(sorted(x["id"] for x in p["a"]), sorted([anna, marco]))
        for corpo, codice in (({"tipo": "x", "a": [anna], "durata": 900}, 400), ({"tipo": "vivo", "a": [anna], "durata": 60}, 400),
                              ({"tipo": "vivo", "a": [anna], "durata": True}, 400), ({"tipo": "vivo", "a": [], "durata": 900}, 400),
                              ({"tipo": "vivo", "a": ["p"], "durata": 900}, 400), ({"tipo": "vivo", "a": anna, "durata": 900}, 400),
                              ({"tipo": "vivo", "a": ["ffffffffffffffff"], "durata": 900}, 404),
                              ({"tipo": "vivo", "a": ["%016x" % i for i in range(33)], "durata": 900}, 400),
                              ({"tipo": "vivo", "a": [anna], "durata": 900, "disp": self.A1}, 404)):
            corpo.setdefault("disp", self.S1)
            self.assertEqual(self.come(None, "POST", "posizione", corpo)[0], codice, corpo)
        # una sola condivisione dal vivo alla volta: la nuova prende il posto della vecchia
        v1 = self.condividi(a=[anna])
        v2 = self.condividi(a=[marco])
        st, j = self.come(None, "GET", "posizione")
        mie = [y["id"] for y in j["mie"]]
        self.assertNotIn(v1["id"], mie)
        self.assertIn(v2["id"], mie)
        self.assertIn(p["id"], mie)   # il punto resta
        # al più un aggiornamento ogni pochi secondi, e di grandezze sensate
        u = "posizione/" + v2["id"]
        self.assertEqual(self.come(None, "POST", u, dict(_pos_busta([self.M1]), disp=self.S1))[0], 200)
        self.assertEqual(self.come(None, "POST", u, dict(_pos_busta([self.M1]), disp=self.S1))[0], 429)
        grande = dict(_pos_busta([self.M1], n=self.m.POS_CORPO_MAX), disp=self.S1)
        self.assertEqual(self.come(None, "POST", u, grande)[0], 413)
        for cambia in ({"sale": _pos_b64(b"x" * 15)}, {"corpo": _pos_b64(b"x" * 20)}, {"id": "corto"},
                       {"chiavi": {self.M1: _pos_b64(b"x" * 59)}}, {"chiavi": {"!": _pos_b64(b"x" * 60)}}, {"chiavi": []}):
            self.assertEqual(self.come(None, "POST", u, dict(_pos_busta([self.M1]), disp=self.S1, **cambia))[0], 400, cambia)
        for x in (v2, p):
            self.come(None, "DELETE", "posizione/" + x["id"])

    def test_6_attesa_lunga(self):
        marco = self.marco[0]
        c = self.condividi(a=[marco])
        v = self.come(self.marco, "GET", "posizione?disp=" + self.M1)[1]["v"]
        esito = {}

        def aspetta_marco():
            t = time.time()
            esito["r"] = self.come(self.marco, "GET", "posizione?disp=%s&v=%d&attesa=10" % (self.M1, v))
            esito["t"] = time.time() - t
        th = threading.Thread(target=aspetta_marco)
        th.start()
        time.sleep(0.5)
        b = _pos_busta([self.M1])
        self.assertEqual(self.come(None, "POST", "posizione/" + c["id"], dict(b, disp=self.S1))[0], 200)
        th.join(15)
        st, j = esito["r"]
        self.assertLess(esito["t"], 5)   # arriva appena Samuele si sposta, non dopo 10 s
        self.assertNotEqual(j["v"], v)
        self.assertEqual(next(x for x in j["per_me"] if x["id"] == c["id"])["pos"]["chiave"], b["chiavi"][self.M1])
        # niente di nuovo: risponde allo scadere dell'attesa
        t = time.time()
        st, j2 = self.come(self.marco, "GET", "posizione?disp=%s&v=%d&attesa=1" % (self.M1, j["v"]))
        self.assertGreater(time.time() - t, 0.8)
        self.assertEqual(j2["v"], j["v"])
        self.come(None, "DELETE", "posizione/" + c["id"])

    def test_7_permessi_invitati(self):
        for p in ("/x/naviga.html", "/x/posizione.html", "/x/posizione.js", "/x/cifra.js"):
            st, h, b = richiesta(self.s.porta, "GET", p, intest=dict(FUNNEL, Cookie="am_accesso=" + self.anna[1]))
            self.assertEqual(st, 200, p)
        st, h, b = richiesta(self.s.porta, "GET", "/x/benessere.html", intest=dict(FUNNEL, Cookie="am_accesso=" + self.anna[1]))
        self.assertEqual(st, 403)   # gli altri moduli restano chiusi
        for metodo, p, atteso in (("GET", "chiavi", 200), ("GET", "posizione", 200), ("POST", "posizione/0123456789abcdef", 404),
                                  ("DELETE", "posizione/0123456789abcdef", 404), ("GET", "posizione/0123456789abcdef/x", 403),
                                  ("GET", "stato", 403)):
            st, j = self.come(self.anna, metodo, p, {} if metodo == "POST" else None)
            self.assertEqual(st, atteso, (metodo, p, j))

    def test_8_revoca(self):
        luca, v = self.entra("Luca", "203.0.113.153")
        dl = _pos_id(5)
        self.assertEqual(self.come((luca, v), "POST", "chiavi", {"id": dl, "chiave": _pos_chiave(18)})[0], 200)
        c = self.condividi(a=[luca, self.anna[0]])
        self.assertEqual(sorted(c["mancano"]), sorted([dl, self.A1]))
        self.pers.revoca_dispositivo(v.split(".")[2])   # il telefono di Luca non è più in Atlante: esce dai destinatari
        st, j = self.come(None, "GET", "chiavi")
        self.assertEqual(next(p for p in j["persone"] if p["id"] == luca)["dispositivi"], [])
        st, j = self.come(None, "GET", "posizione")
        self.assertEqual(next(y for y in j["mie"] if y["id"] == c["id"])["mancano"], [self.A1])
        self.pers.revoca_persona(luca)   # e Luca stesso: sparisce anche dall'elenco della condivisione
        st, j = self.come(None, "GET", "posizione")
        self.assertEqual([x["id"] for x in next(y for y in j["mie"] if y["id"] == c["id"])["a"]], [self.anna[0]])
        self.assertNotIn(luca, [p["id"] for p in self.come(None, "GET", "chiavi")[1]["persone"]])
        self.come(None, "DELETE", "posizione/" + c["id"])

    def test_9_pagine_senza_rotte_vietate(self):
        # il Navigatore si apre agli invitati per «Raggiungilo» perché non usa il Mac: mappe, percorsi e ricerca vanno dal
        # telefono ai servizi pubblici. Lo si controlla leggendo le pagine vere: niente proxy, IA, stato, e solo rotte
        # permesse agli invitati
        app = os.path.normpath(os.path.join(QUI, ".."))
        for f in ("x/naviga.html", "x/posizione.html", "x/posizione.js", "x/cifra.js"):
            with open(os.path.join(app, f), encoding="utf-8") as fh:
                t = fh.read()
            for vietata in ("AX.proxy(", "AX.ia(", "AX.stato(", "proxy?url"):
                self.assertNotIn(vietata, t, f)
            rotte = re.findall(r"""\bapi\(\s*['"]([a-z]+)""", t) + re.findall(r"""api/extra/([a-z]+)""", t)
            if f in ("x/cifra.js", "x/posizione.js"):
                self.assertTrue(rotte, f)
            for r in rotte:
                self.assertTrue(self.m.PERMESSE_INVITATI.match("/api/extra/" + r), (f, r))
                self.assertIn(r, ("chiavi", "posizione"), (f, r))


class TestPosizioniTempi(unittest.TestCase):
    """Le condivisioni con il tempo spostato in avanti: scadenze, ritmo degli aggiornamenti, limiti."""

    def setUp(self):
        self.m = _pos_modulo("musica_libreria_posizioni_tempi")
        self.base = tempfile.mkdtemp(prefix="atlante-posizioni-")
        self.m.PERS = self.m.Persone(os.path.join(self.base, "persone.json"))
        self.anna = self.m.PERS.crea("Anna")["id"]
        did = self.m.PERS.usa_invito(self.m.PERS.invito(self.anna)[0], "iphone")
        self.ch = self.m.Chiavi(os.path.join(self.base, "chiavi.json"))
        self.ch.registra("p", None, {"id": _pos_id(1), "chiave": _pos_chiave(21)}, "iphone")
        self.ch.registra(self.anna, did, {"id": _pos_id(2), "chiave": _pos_chiave(22)}, "iphone")
        self.pz = self.m.Posizioni(self.ch)

    def tearDown(self):
        shutil.rmtree(self.base, ignore_errors=True)

    def piu_tardi(self, secondi):
        return unittest.mock.patch.object(self.m.time, "time", return_value=time.time() + secondi)

    def crea(self, tipo="vivo", durata=900):
        return self.pz.crea("p", None, {"tipo": tipo, "a": [self.anna], "durata": durata, "disp": _pos_id(1)})["condivisione"]

    def ids(self, persona="p", chiave="mie"):
        return [x["id"] for x in self.pz.elenco(persona, None, "", 0, 0)[chiave]]

    def test_scadenze(self):
        a, b = self.crea("vivo", 900), self.crea("punto", 0)
        self.assertEqual(sorted(self.ids()), sorted([a["id"], b["id"]]))
        self.assertEqual(sorted(self.ids(self.anna, "per_me")), sorted([a["id"], b["id"]]))
        with self.piu_tardi(901):
            self.assertEqual(self.ids(), [b["id"]])   # 15 minuti passati: la condivisione dal vivo è finita
        with self.piu_tardi(12 * 3600 + 1):
            self.assertEqual(self.ids(), [])          # «finché non la fermi»: al più 12 ore
            self.assertEqual(self.ids(self.anna, "per_me"), [])
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.pz.aggiorna("p", None, a["id"], dict(_pos_busta([_pos_id(2)]), disp=_pos_id(1)))
            self.assertEqual(e.exception.codice, 404)

    def test_ritmo_e_chiavi_dei_soli_destinatari(self):
        c = self.crea()
        b = dict(_pos_busta([_pos_id(2), _pos_id(9)]), disp=_pos_id(1))
        self.pz.aggiorna("p", None, c["id"], b)
        # la chiave per un dispositivo che non è di un destinatario non resta sul Mac mini
        self.assertEqual(list(self.pz.c[c["id"]]["pos"]["chiavi"]), [_pos_id(2)])
        with self.piu_tardi(1):
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.pz.aggiorna("p", None, c["id"], b)
            self.assertEqual(e.exception.codice, 429)
        with self.piu_tardi(self.m.POS_OGNI + 0.5):
            self.assertEqual(self.pz.aggiorna("p", None, c["id"], b)["seq"], 2)

    def test_riavvio(self):
        # il server si riavvia (aggiornamento automatico, Mac mini riacceso): le condivisioni restano, le posizioni no
        f = os.path.join(self.base, "posizioni.json")
        pz = self.m.Posizioni(self.ch, f)
        a = pz.crea("p", None, {"tipo": "vivo", "a": [self.anna], "durata": 3600, "disp": _pos_id(1)})["condivisione"]
        b = pz.crea("p", None, {"tipo": "punto", "a": [self.anna], "durata": 900, "disp": _pos_id(1)})["condivisione"]
        busta = dict(_pos_busta([_pos_id(2)]), disp=_pos_id(1))
        pz.aggiorna("p", None, a["id"], busta)
        self.assertEqual(os.stat(f).st_mode & 0o777, 0o600)
        with open(f, encoding="utf-8") as fh:
            testo = fh.read()
        self.assertNotIn(busta["corpo"], testo)   # sul disco chi, a chi e fino a quando: la posizione, nemmeno cifrata
        self.assertNotIn(busta["chiavi"][_pos_id(2)], testo)
        dopo = self.m.Posizioni(self.ch, f)
        el = dopo.elenco("p", None, "", 0, 0)
        self.assertEqual(sorted(x["id"] for x in el["mie"]), sorted([a["id"], b["id"]]))
        self.assertTrue(all(x["mancano"] == [_pos_id(2)] for x in el["mie"]))   # il telefono che condivide la rimanda
        self.assertIsNone(dopo.elenco(self.anna, None, _pos_id(2), 0, 0)["per_me"][0]["pos"])
        self.assertEqual(dopo.aggiorna("p", None, a["id"], busta)["mancano"], [])
        with self.piu_tardi(901):
            self.assertEqual([x["id"] for x in self.m.Posizioni(self.ch, f).elenco("p", None, "", 0, 0)["mie"]], [a["id"]])
        dopo.ferma("p", a["id"])
        self.assertEqual([x["id"] for x in self.m.Posizioni(self.ch, f).elenco("p", None, "", 0, 0)["mie"]], [b["id"]])
        with open(f, "w", encoding="utf-8") as fh:
            fh.write("{rotto")
        self.assertEqual(self.m.Posizioni(self.ch, f).elenco("p", None, "", 0, 0)["mie"], [])   # file rotto: si riparte

    def test_limiti(self):
        self.m.POS_ATTIVE_MAX, self.m.POS_CREATE_ORA = 2, 4
        p1 = self.crea("punto")
        self.crea("punto")
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.crea("punto")   # due attive: la terza no
        self.assertEqual(e.exception.codice, 409)
        self.pz.ferma("p", p1["id"])
        v1 = self.crea("vivo")
        v2 = self.crea("vivo")   # una sola dal vivo: la nuova prende il posto della vecchia
        self.assertEqual(len(self.ids()), 2)
        self.assertIn(v2["id"], self.ids())
        self.assertNotIn(v1["id"], self.ids())
        with self.assertRaises(self.m.ErroreExtra) as e:
            self.crea("vivo")    # quattro create in un'ora: basta
        self.assertEqual(e.exception.codice, 429)
        with self.piu_tardi(3601):
            self.crea("vivo")    # dopo un'ora si torna a poterne creare


@unittest.skipUnless(_POS_DENO, "Deno non c'è: la cifratura del browser si prova solo a mano")
class TestPosizioneJS(unittest.TestCase):
    """x/cifra.js e le regole di x/posizione.js con la WebCrypto vera (Deno): due telefoni che si scambiano una posizione,
    un estraneo che non la legge, un Mac mini che la cambia o la sposta e viene scoperto."""

    def test_deno(self):
        base = tempfile.mkdtemp(prefix="atlante-posizione-deno-")
        try:
            env = dict(os.environ, DENO_DIR=os.path.join(base, "deno"), DENO_NO_UPDATE_CHECK="1", NO_COLOR="1")
            app = os.path.normpath(os.path.join(QUI, ".."))
            r = subprocess.run([_POS_DENO, "run", "--no-config", "--no-remote", "--allow-read=" + app,
                                os.path.join(QUI, "test_posizione.js"), app],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, timeout=120)
            out = r.stdout.decode("utf-8", "replace")
            self.assertEqual(r.returncode, 0, out)
            j = json.loads(out.strip().splitlines()[-1])
            self.assertEqual(j["fallite"], [], out)
            self.assertGreaterEqual(len(j["riuscite"]), 8, out)
        finally:
            shutil.rmtree(base, ignore_errors=True)

    def test_deno_attraverso_il_server(self):
        base = tempfile.mkdtemp(prefix="atlante-posizione-deno-server-")
        c = prepara_cartelle(base)
        s = Server(base, c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        try:
            pers = _pos_modulo("musica_libreria_posizione_deno").Persone(os.path.join(c["cache"], "persone.json"))
            pid = pers.crea("Anna")["id"]
            codice, _ = pers.invito(pid)
            h = dict(FUNNEL, **{"X-Forwarded-For": "203.0.113.160", "Content-Type": "application/x-www-form-urlencoded",
                                "Origin": "https://mac.esempio.ts.net:10000"})
            st, hh, b = richiesta(s.porta, "POST", "/accesso/invito/" + codice, b"", intest=h)
            self.assertEqual(st, 200, b[:200])
            v = [x for x in hh.get_all("Set-Cookie") if x.startswith("am_accesso=o.")][0].split(";")[0].split("=", 1)[1]
            anna = {"Tailscale-Funnel-Request": "?1", "X-Forwarded-For": "203.0.113.160", "X-Forwarded-Proto": "https",
                    "Cookie": "am_accesso=" + v}
            env = dict(os.environ, DENO_DIR=os.path.join(base, "deno"), DENO_NO_UPDATE_CHECK="1", NO_COLOR="1")
            app = os.path.normpath(os.path.join(QUI, ".."))
            r = subprocess.run([_POS_DENO, "run", "--no-config", "--no-remote", "--allow-read=" + app,
                                "--allow-net=127.0.0.1:%d" % s.porta, os.path.join(QUI, "test_posizione.js"), app, "server",
                                "http://127.0.0.1:%d/" % s.porta, json.dumps({"samuele": {}, "anna": anna})],
                               stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, timeout=120)
            out = r.stdout.decode("utf-8", "replace")
            self.assertEqual(r.returncode, 0, out)
            j = json.loads(out.strip().splitlines()[-1])
            self.assertEqual((j["fallite"], len(j["riuscite"])), ([], 3), out)
        finally:
            s.ferma()
            shutil.rmtree(base, ignore_errors=True)


# ----- testi sincronizzati (karaoke): dal file del brano o da LRCLIB -----

def _id3_frame(fid, dati, v=3):
    n = len(dati)
    dim = bytes([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]) if v == 4 else struct.pack(">I", n)
    return fid.encode() + dim + b"\x00\x00" + dati


def uslt(testo, enc=1):
    """Frame USLT: testo senza tempi (UTF-16 con BOM, oppure UTF-8 con enc=3)."""
    if enc == 3:
        return b"\x03ita\x00" + testo.encode("utf-8")
    return b"\x01ita" + "".encode("utf-16") + b"\x00\x00" + testo.encode("utf-16")


def sylt(voci, fmt=2):
    """Frame SYLT in UTF-16: (testo, tempo in ms) per ogni voce, contenuto «testo» (1)."""
    return (b"\x01ita" + bytes([fmt, 1]) + "".encode("utf-16") + b"\x00\x00" +
            b"".join(x.encode("utf-16") + b"\x00\x00" + struct.pack(">I", ms) for x, ms in voci))


def mp3_con_testo(percorso, titolo, artista, album="", ms=0, frame=b"", v=3):
    """MP3 piccolissimo con titolo, artista, album, durata (TLEN, in ms) e altri frame ID3 già pronti (USLT, SYLT)."""
    corpo = b"".join(_id3_frame(f, b"\x01" + t.encode("utf-16"), v) for f, t in
                     (("TIT2", titolo), ("TPE1", artista), ("TALB", album), ("TLEN", str(ms) if ms else "")) if t) + frame
    n = len(corpo)
    os.makedirs(os.path.dirname(percorso), exist_ok=True)
    with open(percorso, "wb") as f:
        f.write(b"ID3" + bytes([v, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]) + corpo)
        f.write((b"\xff\xfb\x90\x00" + bytes(413)) * 3)


def m4a_con_testo(percorso, testo):
    """M4A minimo con titolo e testo (©lyr) nei tag, come li scrive Musica."""
    def scatola(t, d):
        return struct.pack(">I", 8 + len(d)) + t + d

    def dato(b):
        return scatola(b"data", struct.pack(">I", 1) + bytes(4) + b)
    ilst = scatola(b"ilst", scatola(b"\xa9nam", dato(b"Titolo")) + scatola(b"\xa9lyr", dato(testo.encode("utf-8"))))
    moov = scatola(b"moov", scatola(b"mvhd", bytes(12) + struct.pack(">II", 1000, 200000) + bytes(80)) +
                   scatola(b"udta", scatola(b"meta", bytes(4) + scatola(b"hdlr", bytes(25)) + ilst)))
    with open(percorso, "wb") as f:
        f.write(scatola(b"ftyp", b"M4A \0\0\0\0M4A mp42isom") + moov)


def m4a_con_tag(percorso, tag):
    """M4A minimo con i tag dati ({b"\\xa9nam": "Titolo", …})."""
    def scatola(ty, d):
        return struct.pack(">I", 8 + len(d)) + ty + d

    def dato(b):
        return scatola(b"data", struct.pack(">I", 1) + bytes(4) + b)
    ilst = scatola(b"ilst", b"".join(scatola(k, dato(v.encode("utf-8"))) for k, v in tag.items()))
    moov = scatola(b"moov", scatola(b"mvhd", bytes(12) + struct.pack(">II", 1000, 200000) + bytes(80)) +
                   scatola(b"udta", scatola(b"meta", bytes(4) + scatola(b"hdlr", bytes(25)) + ilst)))
    with open(percorso, "wb") as f:
        f.write(scatola(b"ftyp", b"M4A \0\0\0\0M4A mp42isom") + moov)


def flac_con_testo(percorso, commenti):
    """FLAC minimo (STREAMINFO e commenti Vorbis)."""
    info = bytes(10) + ((44100 << 44) | (44100 * 200)).to_bytes(8, "big") + bytes(16)
    d = struct.pack("<I", 5) + b"prova" + struct.pack("<I", len(commenti)) + b"".join(
        struct.pack("<I", len(c.encode("utf-8"))) + c.encode("utf-8") for c in commenti)
    with open(percorso, "wb") as f:
        f.write(b"fLaC" + bytes([0]) + len(info).to_bytes(3, "big") + info + bytes([0x80 | 4]) + len(d).to_bytes(3, "big") + d)


class TestTesti(unittest.TestCase):
    """Lettura dei testi: LRC (più tempi su una riga, [offset], parole <mm:ss.xx>), il Lyricsfile di LRCLIB con le parole,
    i testi dentro i file (ID3 USLT e SYLT, MP4 ©lyr, FLAC LYRICS) e il permesso per gli invitati."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_testi")
        cls.base = tempfile.mkdtemp(prefix="atlante-testi-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_acceso_di_serie(self):
        """24/12/2026 (Samuele: «metti il karaoke su tutti i brani con voce»): il lavoro su tutta la libreria, con Whisper,
        si accende da solo una volta anche dove era spento o senza Whisper; poi resta la scelta fatta in Gestione."""
        m, cart = self.m, os.path.join(self.base, "testi-di-serie")
        os.makedirs(cart)
        m._scrivi_json(os.path.join(cart, "lavoro.json"), {"acceso": False, "whisper": False})   # spento a mano, prima
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_TESTI_LAVORO": "1"}):
            t = m.Testi(cart)
            self.assertEqual((t.acceso, t.con_whisper), (True, True))
            self.assertEqual(m._leggi_json(os.path.join(cart, "lavoro.json"), {}), {"acceso": True, "whisper": True, "v": 2})
            t.riprendi = lambda: None   # niente lavori in sottofondo in questa prova
            t.imposta(acceso=False)     # in pausa da Gestione: resta in pausa, anche dopo un riavvio
            self.assertEqual(m._leggi_json(os.path.join(cart, "lavoro.json"), {})["v"], 2)
            self.assertEqual((m.Testi(cart).acceso, m.Testi(cart).con_whisper), (False, True))
        # senza lavoro.json (appena installato): acceso
        vuota = os.path.join(self.base, "testi-nuovi")
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_TESTI_LAVORO": "1"}):
            self.assertTrue(m.Testi(vuota).acceso)
        # ATLANTE_TESTI_LAVORO=0 (le prove): il modo di prima, spento finché non lo si accende
        self.assertFalse(m.Testi(os.path.join(self.base, "testi-prove")).acceso)

    def test_lrc_righe(self):
        r = self.m.leggi_lrc("[ar:Ava Max]\n[ti:Kings & Queens]\n[offset:+500]\n"
                             "[00:01.48] If all of the kings\r\n[00:04.96][01:04.5]We would pop champagne\n"
                             "[00:08]\n[00:09:50]  To all   of the queens \nriga senza tempo\n[1:02.123]Ultima")
        self.assertEqual([(x["t"], x["testo"]) for x in r],
                         [(0.98, "If all of the kings"), (4.46, "We would pop champagne"), (7.5, ""),
                          (9.0, "To all of the queens"), (61.623, "Ultima"), (64.0, "We would pop champagne")])
        self.assertFalse(any("parole" in x for x in r))
        self.assertEqual(self.m.leggi_lrc("[offset:-1500]\n[00:01.00]Presto"), [{"t": 2.5, "testo": "Presto"}])
        self.assertEqual(self.m.leggi_lrc("solo testo\nsenza tempi"), [])
        self.assertEqual(self.m.leggi_lrc(None), [])

    def test_lrc_parole(self):
        r = self.m.leggi_lrc("[00:12.00]<00:12.00>Hello <00:12.50>big  <00:13.10>world<00:14.00>\n[00:15.00]Senza parole\n"
                             "[00:20.00]Prima <00:21.00>dopo")
        self.assertEqual(r[0], {"t": 12.0, "testo": "Hello big world", "fine": 14.0, "parole": [
            {"t": 12.0, "testo": "Hello "}, {"t": 12.5, "testo": "big "}, {"t": 13.1, "testo": "world"}]})
        self.assertEqual(r[1], {"t": 15.0, "testo": "Senza parole"})
        # il pezzo prima del primo tempo di parola comincia con la riga
        self.assertEqual(r[2]["parole"], [{"t": 20.0, "testo": "Prima "}, {"t": 21.0, "testo": "dopo"}])

    def test_testi_semplici(self):
        self.assertEqual(self.m.testi_semplici("\n\nPrima riga\r\n  Seconda  \n\n\n\nTerza\n\n"),
                         [{"t": None, "testo": "Prima riga"}, {"t": None, "testo": "Seconda"}, {"t": None, "testo": ""},
                          {"t": None, "testo": "Terza"}])
        self.assertEqual(self.m.testi_semplici("  \n "), [])

    def test_lyricsfile_parole(self):
        lf = ("version: '1.0'\nmetadata:\n  title: Prova\n  instrumental: false\nlines:\n"
              "- text: Hello world\n  start_ms: 1000\n  end_ms: 2600\n  words:\n"
              "  - text: 'Hello '\n    start_ms: 1000\n    end_ms: 1500\n"
              "  - text: \"w\\u00f6rld \\\"x\\\"\"\n    start_ms: 1600\n"
              "- text: 'It''s fine' # commento\n  start_ms: 3000\n"
              "plain: |\n  Hello world\n  start_ms: 99\n")
        self.assertEqual(self.m.leggi_lyricsfile(lf), [
            {"t": 1.0, "testo": "Hello wörld \"x\"", "fine": 2.6,
             "parole": [{"t": 1.0, "testo": "Hello "}, {"t": 1.6, "testo": "wörld \"x\""}]},
            {"t": 3.0, "testo": "It's fine"}])
        # rientri diversi (come negli esempi di LRCLIB); parole senza tempi: resta la riga
        lf2 = ("metadata:\n  instrumental: false\nlines:\n  - text: ignored\n    start_ms: 12492\n    words:\n"
               "      - text: \"Word \"\n        start_ms: 12492\n      - text: sync\n        start_ms: 12900\n"
               "  - text: Senza\n    start_ms: 14000\n    words:\n      - text: \"Sen\"\n      - text: za\n")
        self.assertEqual(self.m.leggi_lyricsfile(lf2), [
            {"t": 12.492, "testo": "Word sync", "parole": [{"t": 12.492, "testo": "Word "}, {"t": 12.9, "testo": "sync"}]},
            {"t": 14.0, "testo": "Senza"}])
        self.assertEqual(self.m.leggi_lyricsfile("non: [yaml"), [])

    def test_nei_file(self):
        p = os.path.join(self.base, "sylt.mp3")   # SYLT a pezzi di riga (karaoke) e USLT: vince SYLT
        voci = [("\nHel", 1000), ("lo ", 1400), ("world", 1800), ("\nSeconda riga", 4000)]
        mp3_con_testo(p, "Prova", "Anna", frame=_id3_frame("SYLT", sylt(voci)) + _id3_frame("USLT", uslt("Hello world")))
        r = self.m.testi_dal_file(p)
        self.assertEqual((r["stato"], r["sincronizzato"], r["parole"], r["fonte"]), ("ok", True, True, "file"))
        self.assertEqual(r["righe"], [
            {"t": 1.0, "testo": "Hello world", "parole": [{"t": 1.0, "testo": "Hel"}, {"t": 1.4, "testo": "lo "},
                                                          {"t": 1.8, "testo": "world"}]},
            {"t": 4.0, "testo": "Seconda riga"}])
        p = os.path.join(self.base, "sylt-righe.mp3")   # una voce per riga
        mp3_con_testo(p, "Prova", "Anna", frame=_id3_frame("SYLT", sylt([("Uno", 500), ("Due", 2500)])))
        self.assertEqual(self.m.testi_dal_file(p)["righe"], [{"t": 0.5, "testo": "Uno"}, {"t": 2.5, "testo": "Due"}])
        p = os.path.join(self.base, "uslt-lrc.mp3")   # ID3v2.4, USLT in UTF-8 scritto in formato LRC
        mp3_con_testo(p, "Prova", "Anna", frame=_id3_frame("USLT", uslt("[00:01.00]Uno\n[00:02.50]Due", enc=3), 4), v=4)
        r = self.m.testi_dal_file(p)
        self.assertEqual((r["sincronizzato"], r["righe"]), (True, [{"t": 1.0, "testo": "Uno"}, {"t": 2.5, "testo": "Due"}]))
        p = os.path.join(self.base, "uslt.mp3")
        mp3_con_testo(p, "Prova", "Anna", frame=_id3_frame("USLT", uslt("Riga uno\r\nRiga due")))
        r = self.m.testi_dal_file(p)
        self.assertEqual((r["sincronizzato"], r["parole"], r["righe"]),
                         (False, False, [{"t": None, "testo": "Riga uno"}, {"t": None, "testo": "Riga due"}]))
        p = os.path.join(self.base, "testo.m4a")
        m4a_con_testo(p, "[00:03.00]Tre\n[00:04.00]Quattro")
        self.assertEqual(self.m.testi_dal_file(p)["righe"], [{"t": 3.0, "testo": "Tre"}, {"t": 4.0, "testo": "Quattro"}])
        p = os.path.join(self.base, "testo.flac")
        flac_con_testo(p, ["TITLE=Prova", "lyrics=Solo testo\nseconda"])
        r = self.m.testi_dal_file(p)
        self.assertEqual((r["sincronizzato"], [x["testo"] for x in r["righe"]]), (False, ["Solo testo", "seconda"]))
        p = os.path.join(self.base, "niente.mp3")
        mp3_con_testo(p, "Prova", "Anna")
        self.assertIsNone(self.m.testi_dal_file(p))
        self.assertIsNone(self.m.testi_dal_file(os.path.join(self.base, "non-ce.mp3")))

    def test_invitati(self):
        for x in ("/api/extra/testi/abc123", "/api/extra/testi", "/musica/api/extra/testi/abc"):
            self.assertTrue(self.m.PERMESSE_INVITATI.match(x), x)
        self.assertFalse(self.m.PERMESSE_INVITATI.match("/api/extra/testi/a/b"))


KINGS = {"id": 941156, "trackName": "Kings & Queens", "artistName": "Ava Max", "albumName": "Heaven & Hell", "duration": 162.0,
         "instrumental": False, "hasWordSync": False, "plainLyrics": "If all of the kings\nWe would pop champagne",
         "syncedLyrics": "[00:00.48] If all of the kings\n[00:03.96] We would pop champagne"}
LRCLIB_GET = {
    "Kings & Queens": KINGS,
    "Parole": {"id": 2, "trackName": "Parole", "artistName": "Anna", "duration": 180.0, "instrumental": False,
               "hasWordSync": True, "plainLyrics": "Ciao mondo", "syncedLyrics": "[00:01.00]Ciao mondo",
               "lyricsfile": "version: '1.0'\nmetadata:\n  title: Parole\n  instrumental: false\nlines:\n- text: Ciao mondo\n"
                             "  start_ms: 1000\n  words:\n  - text: 'Ciao '\n    start_ms: 1000\n  - text: mondo\n"
                             "    start_ms: 1500\n"},
    "Strumentale": {"id": 3, "trackName": "Strumentale", "artistName": "Anna", "duration": 120.0, "instrumental": True,
                    "plainLyrics": None, "syncedLyrics": None},
    "Occupato": {"id": 9, "trackName": "Occupato", "artistName": "Duo", "duration": 90.0, "instrumental": False,
                 "plainLyrics": "Riprovato", "syncedLyrics": "[00:01.00]Riprovato"},
    "Semplice nel file": {"id": 4, "trackName": "Semplice nel file", "artistName": "Anna", "duration": 150.0,
                          "instrumental": False, "plainLyrics": "Dal sito", "syncedLyrics": "[00:05.00]Dal sito"},
}
LRCLIB_CERCA = {
    # una versione lunga 30 s in più (fuori tempo), una «(Live)» con la durata giusta, un altro brano con la stessa durata
    "Altra versione": [
        {"id": 5, "trackName": "Altra versione", "artistName": "Duo", "duration": 230.0, "instrumental": False,
         "syncedLyrics": "[00:01.00]Fuori tempo", "plainLyrics": "Fuori tempo"},
        {"id": 6, "trackName": "Altra versione (Live)", "artistName": "Duo feat. X", "duration": 201.0, "instrumental": False,
         "syncedLyrics": "[00:02.00]A tempo", "plainLyrics": "A tempo"},
        {"id": 7, "trackName": "Un altro brano", "artistName": "Duo", "duration": 200.0, "instrumental": False,
         "syncedLyrics": "[00:01.00]Sbagliato", "plainLyrics": "Sbagliato"}],
    "Solo versione lunga": [
        {"id": 8, "trackName": "Solo versione lunga", "artistName": "Duo", "duration": 260.0, "instrumental": False,
         "syncedLyrics": "[00:01.00]Solo lunga\n[00:03.00]Seconda", "plainLyrics": None}],
}


class FintoLrclib(http.server.BaseHTTPRequestHandler):
    """LRCLIB finto: /api/get e /api/search con le risposte qui sopra; ricorda ogni richiesta (percorso, parametri, agente)."""
    chieste = []

    def manda(self, stato, d):
        dati = json.dumps(d).encode("utf-8")
        self.send_response(stato)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        FintoLrclib.chieste.append((u.path, q, self.headers.get("User-Agent", "")))
        titolo = q.get("track_name", "")
        if u.path == "/api/get":
            if titolo == "Rotto":
                return self.manda(500, {"code": 500, "name": "InternalError"})
            if titolo == "Occupato" and sum(1 for x in FintoLrclib.chieste if x[1].get("track_name") == titolo) == 1:
                return self.manda(503, {"code": 503})   # come il vero LRCLIB, ogni tanto: la volta dopo risponde
            v = LRCLIB_GET.get(titolo)
            if v and abs(float(q.get("duration") or 0) - v["duration"]) <= 2:
                return self.manda(200, v)
            return self.manda(404, {"code": 404, "name": "TrackNotFound", "message": "Failed to find specified track"})
        if u.path == "/api/search":
            return self.manda(200, LRCLIB_CERCA.get(titolo, []))
        self.manda(404, {})

    def log_message(self, *x):
        pass


class TestTestiServer(unittest.TestCase):
    """api/extra/testi: il testo del brano dal file o da LRCLIB (finto), con la cache sul Mac; a tempo da LRCLIB solo se
    la durata coincide; senza rete un errore chiaro (e per un minuto LRCLIB non si richiede)."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-testi-srv-")
        cls.c = prepara_cartelle(cls.base)
        mu = cls.c["musica"]
        for artista, titolo, ms, album, frame in (
                ("Ava Max", "Kings & Queens", 162696, "Heaven & Hell", b""),
                ("Anna", "Parole", 180000, "", b""), ("Anna", "Strumentale", 120000, "", b""),
                ("Duo", "Altra versione", 200000, "", b""), ("Duo", "Solo versione lunga", 200000, "", b""),
                ("Nessuno", "Sconosciuto", 100000, "", b""), ("Nessuno", "Rotto", 100000, "", b""),
                ("Duo", "Occupato", 90000, "", b""),
                ("Anna", "Nel file", 100000, "", _id3_frame("SYLT", sylt([("Dal file", 1000)]))),
                ("Anna", "Semplice nel file", 150000, "", _id3_frame("USLT", uslt("Dal file senza tempi"))),
                ("Anna", "Solo nel file", 140000, "", _id3_frame("USLT", uslt("Riga uno\nRiga due")))):
            mp3_con_testo(os.path.join(mu, "%s - %s.mp3" % (artista, titolo)), titolo, artista, album, ms, frame)
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclib)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        FintoLrclib.chieste = []
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.web.server_address[1],
                                                   "no_proxy": "127.0.0.1,localhost"}):
            cls.s = Server(cls.base, cls.c).avvia()
        brani = aspetta(lambda: (lambda b: b if len(b) >= 11 else None)(cls.s.json("GET", "/api/musica/catalogo")["brani"]),
                        30, 0.2)
        cls.id = {x["title"]: x["id"] for x in brani or []}

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.base, ignore_errors=True)

    def chiesti(self, titolo):
        return [x for x in FintoLrclib.chieste if x[1].get("track_name") == titolo]

    def chiedi(self, titolo, codice=200):
        return self.s.json("GET", "/api/extra/testi/" + self.id[titolo], codice=codice)

    def test_a_tempo_da_lrclib_e_cache(self):
        r = self.chiedi("Kings & Queens")
        self.assertEqual((r["stato"], r["sincronizzato"], r["parole"], r["fonte"]), ("ok", True, False, "lrclib"))
        self.assertEqual([(x["t"], x["testo"]) for x in r["righe"]], [(0.48, "If all of the kings"), (3.96, "We would pop champagne")])
        get = self.chiesti("Kings & Queens")
        self.assertEqual([x[0] for x in get], ["/api/get"])
        self.assertEqual({k: get[0][1].get(k) for k in ("track_name", "artist_name", "album_name", "duration")},
                         {"track_name": "Kings & Queens", "artist_name": "Ava Max", "album_name": "Heaven & Hell", "duration": "163"})
        self.assertIn("AtlanteMusica", get[0][2])
        # la seconda volta dalla cache del Mac: a LRCLIB non si chiede più
        self.assertEqual(self.chiedi("Kings & Queens"), r)
        self.assertEqual(len(self.chiesti("Kings & Queens")), 1)
        self.assertTrue([n for n in os.listdir(os.path.join(self.c["cache"], "testi")) if n.endswith(".json")])
        # un brano che non è nella libreria (solo sul telefono): con titolo, artista e durata
        q = self.s.json("GET", "/api/extra/testi?titolo=%s&artista=%s&durata=162.4" % (quote("Kings & Queens"), quote("Ava Max")))
        self.assertEqual(q["righe"], r["righe"])
        self.assertEqual(self.chiesti("Kings & Queens")[-1][1].get("duration"), "162")
        self.assertNotIn("album_name", self.chiesti("Kings & Queens")[-1][1])

    def test_parole_dal_lyricsfile(self):
        r = self.chiedi("Parole")
        self.assertEqual((r["sincronizzato"], r["parole"]), (True, True))
        self.assertEqual(r["righe"], [{"t": 1.0, "testo": "Ciao mondo", "parole": [{"t": 1.0, "testo": "Ciao "},
                                                                                   {"t": 1.5, "testo": "mondo"}]}])

    def test_ricerca_a_tempo_solo_con_la_durata_giusta(self):
        r = self.chiedi("Altra versione")
        self.assertEqual([x[0] for x in self.chiesti("Altra versione")], ["/api/get", "/api/search"])
        self.assertEqual(self.chiesti("Altra versione")[1][1].get("artist_name"), "Duo")
        self.assertEqual((r["sincronizzato"], [(x["t"], x["testo"]) for x in r["righe"]]), (True, [(2.0, "A tempo")]))
        r = self.chiedi("Solo versione lunga")   # c'è solo una versione più lunga di un minuto: il testo, senza tempi
        self.assertEqual((r["stato"], r["sincronizzato"], r["fonte"]), ("ok", False, "lrclib"))
        self.assertEqual(r["righe"], [{"t": None, "testo": "Solo lunga"}, {"t": None, "testo": "Seconda"}])

    def test_strumentale_e_nessun_testo(self):
        self.assertEqual(self.chiedi("Strumentale"), {"stato": "strumentale"})
        self.assertEqual(self.chiedi("Sconosciuto"), {"stato": "nessuno"})
        n = len(FintoLrclib.chieste)
        self.assertEqual(self.chiedi("Sconosciuto"), {"stato": "nessuno"})   # ricordato: a LRCLIB non si richiede
        self.assertEqual(len(FintoLrclib.chieste), n)

    def test_testo_nel_file(self):
        r = self.chiedi("Nel file")
        self.assertEqual((r["fonte"], r["sincronizzato"], [(x["t"], x["testo"]) for x in r["righe"]]),
                         ("file", True, [(1.0, "Dal file")]))
        # la riga ha solo il suo tempo: le parole si stimano dentro la riga (la luce scorre lo stesso)
        self.assertEqual((r["parole"], r["parole_da"]), (False, "stima"))
        self.assertEqual([(w["t"], w["testo"]) for w in r["righe"][0]["parole"][:1]], [(1.0, "Dal ")])
        self.assertNotIn("fine", r["righe"][0])   # stimata: non si manda come vera
        self.assertEqual(self.chiesti("Nel file"), [])   # a tempo nel file: LRCLIB non serve
        r = self.chiedi("Semplice nel file")   # nel file senza tempi, su LRCLIB a tempo: vince LRCLIB
        self.assertEqual((r["fonte"], r["sincronizzato"], [(x["t"], x["testo"]) for x in r["righe"]]),
                         ("lrclib", True, [(5.0, "Dal sito")]))
        r = self.chiedi("Solo nel file")   # LRCLIB non ce l'ha: quello del file, senza tempi
        self.assertEqual((r["fonte"], r["sincronizzato"], [x["testo"] for x in r["righe"]]), ("file", False, ["Riga uno", "Riga due"]))

    def test_lrclib_occupato_si_riprova(self):
        r = self.chiedi("Occupato")   # LRCLIB a volte risponde 503 (occupato): dopo un attimo si riprova, una volta
        self.assertEqual((r["stato"], r["sincronizzato"], [(x["t"], x["testo"]) for x in r["righe"]]),
                         ("ok", True, [(1.0, "Riprovato")]))
        self.assertEqual(r["righe"], [{"t": 1.0, "testo": "Riprovato"}])   # una parola sola: niente da stimare
        self.assertEqual([x[0] for x in self.chiesti("Occupato")], ["/api/get", "/api/get"])

    def test_lrclib_non_risponde(self):
        r = self.chiedi("Rotto", 503)
        self.assertIn("LRCLIB", r["errore"])
        n = len(FintoLrclib.chieste)
        self.chiedi("Rotto", 503)   # per un minuto non lo si richiede
        self.assertEqual(len(FintoLrclib.chieste), n)

    def test_richieste_sbagliate(self):
        self.s.json("GET", "/api/extra/testi/0123456789abcdef", codice=404)
        self.s.json("GET", "/api/extra/testi?artista=Anna", codice=400)
        self.s.json("GET", "/api/extra/testi?titolo=x&durata=abc", codice=400)
        self.s.json("POST", "/api/extra/testi/" + self.id["Parole"], {}, codice=405)
        self.s.json("GET", "/api/extra/testi/a/b", codice=404)


LRCLIB_NEI_FILE = {
    "Nuovo Uno": {"id": 21, "trackName": "Nuovo Uno", "artistName": "Anna", "duration": 120.0, "instrumental": False,
                  "plainLyrics": None,
                  "syncedLyrics": "[00:01.00]Prima riga\n[00:03.00]Seconda riga\n[00:05.00]\n[00:07.00]Terza è così\n"
                                  "[00:09.00]Quarta riga\n[00:11.00]Quinta"},
    "Nuovo Due": {"id": 22, "trackName": "Nuovo Due", "artistName": "Anna", "duration": 130.0, "instrumental": False,
                  "plainLyrics": "Uno\nDue\n\n\nTre\nQuattro\nCinque", "syncedLyrics": None},
    "Corto": {"id": 23, "trackName": "Corto", "artistName": "Anna", "duration": 110.0, "instrumental": False,
              "plainLyrics": "Solo\nDue righe", "syncedLyrics": None},
    "Gia": {"id": 24, "trackName": "Gia", "artistName": "Anna", "duration": 140.0, "instrumental": False,
            "plainLyrics": "Altro\ntesto\nda\nLRCLIB\ncinque", "syncedLyrics": None},
}


class FintoLrclibNeiFile(FintoLrclib):
    """LRCLIB finto per il testo scritto nei file: i brani di LRCLIB_NEI_FILE; «Rotto» risponde 500; gli altri non ci sono."""

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        titolo = q.get("track_name", "")
        if u.path == "/api/get":
            if titolo == "Rotto":
                return self.manda(500, {"code": 500, "name": "InternalError"})
            v = LRCLIB_NEI_FILE.get(titolo)
            if v and abs(float(q.get("duration") or 0) - v["duration"]) <= 2:
                return self.manda(200, v)
            return self.manda(404, {"code": 404, "name": "TrackNotFound", "message": "Failed to find specified track"})
        self.manda(200 if u.path == "/api/search" else 404, [] if u.path == "/api/search" else {})


class TestTestiNeiFile(unittest.TestCase):
    """api/extra/gestione/testi/nei-file: il testo della musica nuova scritto dentro gli MP3 (USLT). Prima una prova che non
    tocca niente, poi la scrittura: stessi tag, stesso audio, stessa data; chi ha già il testo, o un testo troppo corto, o
    nessun testo, resta com'è; LRCLIB che non risponde ferma il lavoro."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_nei_file")
        cls.base = tempfile.mkdtemp(prefix="atlante-testi-nf-")
        cls.c = prepara_cartelle(cls.base)
        cls.p, ora = {}, time.time()
        for titolo, ms, frame, v, giorni in (
                ("Nuovo Uno", 120000, b"", 3, 0), ("Nuovo Due", 130000, b"", 4, 1), ("Corto", 110000, b"", 3, 2),
                ("Senza testo", 100000, b"", 3, 3), ("Gia", 140000, _id3_frame("USLT", uslt("Già nel file")), 3, 4),
                ("Rotto", 90000, b"", 3, 20), ("Vecchio", 150000, b"", 3, 60)):
            p = cls.p[titolo] = os.path.join(cls.c["musica"], "Anna - %s.mp3" % titolo)
            mp3_con_testo(p, titolo, "Anna", "", ms, frame, v=v)
            os.utime(p, (ora - giorni * 86400, ora - giorni * 86400))
        FintoLrclibNeiFile.chieste = []
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibNeiFile)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.web.server_address[1],
                                                   "no_proxy": "127.0.0.1,localhost"}):
            cls.s = Server(cls.base, cls.c).avvia()
        brani = aspetta(lambda: (lambda b: b if len(b) >= 7 else None)(cls.s.json("GET", "/api/musica/catalogo")["brani"]),
                        30, 0.2)
        cls.id = {x["title"]: x["id"] for x in brani or []}

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.base, ignore_errors=True)

    URL = "/api/extra/gestione/testi/nei-file"

    def lavoro(self, corpo):
        self.s.json("POST", self.URL, corpo)
        j = aspetta(lambda: (lambda x: x if x["stato"] != "in corso" else None)(self.s.json("GET", self.URL)), 30, 0.1)
        self.assertTrue(j, "lavoro non finito: %s" % self.s.json("GET", self.URL))
        return j

    @staticmethod
    def impronta(p):
        with open(p, "rb") as f:
            return _hashlib.sha1(f.read()).hexdigest()

    def audio(self, p):
        with open(p, "rb") as f:
            n = 10 + self.m._ss32(f.read(10), 6)
            f.seek(n)
            return _hashlib.sha1(f.read()).hexdigest()

    @staticmethod
    def per_titolo(j):
        return {x["titolo"]: x for x in j["brani"]}

    def test_1_prova_scrivi_ripeti(self):
        m, p = self.m, self.p
        self.assertEqual(self.s.json("GET", self.URL), {"stato": "nessuno"})
        prima = {t: self.impronta(f) for t, f in p.items()}
        catalogo = {x["id"]: x["added"] for x in self.s.json("GET", "/api/musica/catalogo")["brani"]}
        # 1. la prova: si vede cosa si scriverebbe e non si tocca niente (Rotto e Vecchio sono più vecchi di 14 giorni)
        j = self.lavoro({})
        self.assertEqual((j["stato"], j["prova"], j["totale"], j["fatti"], j["avviso"]), ("finito", True, 5, 5, ""))
        self.assertEqual(j["conti"], {"da_scrivere": 2, "saltato": 1, "senza_testo": 1, "gia": 1})
        e = self.per_titolo(j)
        self.assertEqual((e["Nuovo Uno"]["esito"], e["Nuovo Uno"]["fonte"], e["Nuovo Uno"]["righe"]), ("da_scrivere", "lrclib", 5))
        self.assertEqual((e["Nuovo Due"]["esito"], e["Nuovo Due"]["righe"]), ("da_scrivere", 5))
        self.assertIn("troppo corto", e["Corto"]["motivo"])
        self.assertEqual(e["Senza testo"]["esito"], "senza_testo")
        self.assertEqual((e["Gia"]["esito"], e["Gia"]["motivo"]), ("gia", "ha già il testo nel file"))
        self.assertEqual({t: self.impronta(f) for t, f in p.items()}, prima)   # niente è cambiato
        # 2. si scrive davvero
        st0 = {t: os.stat(p[t]) for t in ("Nuovo Uno", "Nuovo Due")}
        audio0 = {t: self.audio(p[t]) for t in ("Nuovo Uno", "Nuovo Due")}
        tag0 = {t: m.leggi_tag(p[t]) for t in ("Nuovo Uno", "Nuovo Due")}
        j = self.lavoro({"prova": False})
        self.assertEqual((j["stato"], j["prova"], j["fatti"]), ("finito", False, 5))
        self.assertEqual(j["conti"], {"scritto": 2, "saltato": 1, "senza_testo": 1, "gia": 1})
        for t, atteso, v in (("Nuovo Uno", ["Prima riga", "Seconda riga", "", "Terza è così", "Quarta riga", "Quinta"], 3),
                             ("Nuovo Due", ["Uno", "Due", "", "Tre", "Quattro", "Cinque"], 4)):
            r = m.testi_dal_file(p[t])
            self.assertEqual((r["fonte"], r["sincronizzato"], [x["testo"] for x in r["righe"]]), ("file", False, atteso), t)
            self.assertEqual(self.audio(p[t]), audio0[t], t)
            self.assertEqual(os.stat(p[t]).st_mtime_ns, st0[t].st_mtime_ns, t)   # «aggiunti di recente» non si sposta
            with open(p[t], "rb") as f:
                self.assertEqual(f.read(4)[3], v)
            t1 = m.leggi_tag(p[t])
            self.assertTrue(all(t1.get(k) == tag0[t].get(k) for k in ("title", "artist", "album", "duration")), t)
            self.assertFalse(os.path.exists(p[t] + ".testo-tmp"))
        for t in ("Corto", "Senza testo", "Gia", "Rotto", "Vecchio"):
            self.assertEqual(self.impronta(p[t]), prima[t], t)
        # la libreria rilegge i file cambiati: gli stessi id, la stessa data «aggiunto»
        dopo = aspetta(lambda: (lambda c: c if {x["id"] for x in c} == set(catalogo) else None)(
            self.s.json("GET", "/api/musica/catalogo")["brani"]), 20, 0.2)
        self.assertEqual({x["id"]: x["added"] for x in dopo}, catalogo)
        # il karaoke a tempo di LRCLIB non cambia: il testo semplice nel file non lo sostituisce
        r = self.s.json("GET", "/api/extra/testi/" + self.id["Nuovo Uno"])
        self.assertEqual((r["fonte"], r["sincronizzato"]), ("lrclib", True))
        # 3. rifatto: quello scritto adesso «ha già il testo»
        j = self.lavoro({"prova": False})
        self.assertEqual(j["conti"], {"gia": 3, "saltato": 1, "senza_testo": 1})
        self.assertEqual({t: self.impronta(p[t]) for t in ("Corto", "Senza testo", "Gia")},
                         {t: prima[t] for t in ("Corto", "Senza testo", "Gia")})
        # 4. quali brani: gli ultimi N, oppure gli id
        j = self.lavoro({"ultimi": 2})
        self.assertEqual((j["totale"], sorted(x["titolo"] for x in j["brani"])), (2, ["Nuovo Due", "Nuovo Uno"]))
        j = self.lavoro({"ids": [self.id["Vecchio"]]})
        self.assertEqual((j["totale"], j["brani"][0]["esito"]), (1, "senza_testo"))
        j = self.lavoro({"giorni": 90})
        self.assertEqual(j["totale"], 7)
        # il rapporto resta anche dopo un riavvio del lavoro (file nella cache)
        self.assertTrue(os.path.exists(os.path.join(self.c["cache"], "testi", "nei-file.json")))

    def test_2_lrclib_giu_ferma_il_lavoro(self):
        # Rotto (20 giorni) è più nuovo di Vecchio (60): LRCLIB non risponde, e col suo errore ci si ferma subito
        prima = self.impronta(self.p["Rotto"])
        j = self.lavoro({"ids": [self.id["Vecchio"], self.id["Rotto"]]})
        self.assertEqual((j["stato"], j["totale"], j["fatti"]), ("interrotto", 2, 1))
        self.assertIn("LRCLIB", j["avviso"])
        self.assertEqual((j["brani"][0]["titolo"], j["brani"][0]["esito"]), ("Rotto", "errore"))
        self.assertEqual(self.impronta(self.p["Rotto"]), prima)
        self.assertEqual(self.m.leggi_tag(self.p["Rotto"]).get("title"), "Rotto")

    def test_3_richieste_sbagliate(self):
        for corpo in ({"prova": "sì"}, {"giorni": 0}, {"giorni": "7"}, {"giorni": 5000}, {"ultimi": True},
                      {"ultimi": 0}, {"ids": "abc"}, {"ids": [1, 2]}):
            self.s.json("POST", self.URL, corpo, codice=400)
        self.s.json("DELETE", self.URL, codice=404)   # come le altre richieste di Gestione → Testi che non esistono
        self.assertFalse(self.m.PERMESSE_INVITATI.match(self.URL))   # solo Samuele


class TestStessoMac(unittest.TestCase):
    """L'app aperta sul Mac mini stesso (la musica è già sul suo disco): api/extra/io lo dice, così l'app non si copia
    tutta la libreria sul disco interno (il 27/10 lo ha riempito in pochi minuti). Gli indirizzi del Mac li legge il
    server; qui li dà ATLANTE_IP_MAC."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-stessomac-")
        cls.c = prepara_cartelle(cls.base)
        os.environ["ATLANTE_IP_MAC"] = "100.64.0.10,fd7a:115c:a1e0::71"
        try:
            cls.s = Server(cls.base, cls.c).avvia()
        finally:
            del os.environ["ATLANTE_IP_MAC"]

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def io(self, intest=None):
        st, h, b = richiesta(self.s.porta, "GET", "/api/extra/io", intest=intest)
        self.assertEqual(st, 200, b)
        return json.loads(b.decode("utf-8"))

    def test_1_dal_mac_stesso(self):
        self.assertIs(self.io()["stesso_mac"], True)   # senza proxy davanti, da 127.0.0.1
        for ip in ("100.64.0.10", "fd7a:115c:a1e0::71", "127.0.0.1"):   # attraverso tailscale serve
            intest = {"X-Forwarded-For": ip, "Tailscale-User-Login": "samuele@example.com"}
            self.assertIs(self.io(intest)["stesso_mac"], True, ip)

    def test_2_da_un_altro_dispositivo(self):
        for intest in ({"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com"},   # l'iPhone
                       # i primi indirizzi si possono inventare: conta l'ultimo, quello scritto da tailscaled
                       {"X-Forwarded-For": "100.64.0.10, 100.64.0.20", "Tailscale-User-Login": "samuele@example.com"}):
            self.assertNotIn("stesso_mac", self.io(intest), intest)   # per gli altri la risposta resta com'era

# ----- karaoke: parole dalla voce (Whisper finto), lavoro su tutta la libreria (solo da Gestione), traduzioni -----

FINTO_FFMPEG_TESTI = r'''
import os, shutil, struct, sys
a = sys.argv[1:]
ingresso, uscita = a[a.index("-i") + 1], a[-1]
if not os.path.isfile(ingresso):
    sys.stderr.write("ingresso mancante\n")
    sys.exit(1)
n = 16000   # un secondo di silenzio a 16 kHz: a Whisper (finto) basta sapere quale brano è
try:   # più lungo se le parole lo chiedono («secondi»: per Whisper dal vivo, a pezzi)
    with open(ingresso + ".parole.json", encoding="utf-8") as f:
        n = int(16000 * float(__import__("json").load(f).get("secondi") or 1))
except (OSError, ValueError):
    pass
# ogni campione dice in che centesimo di secondo è: Whisper (finto) riconosce da dove viene un pezzo del brano
campioni = __import__("array").array("h", (min(32767, k // 160) for k in range(n)))
if sys.byteorder == "big":
    campioni.byteswap()
with open(uscita, "wb") as f:
    f.write(b"RIFF" + struct.pack("<I", 36 + 2 * n) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, 1, 16000, 32000, 2, 16)
            + b"data" + struct.pack("<I", 2 * n) + campioni.tobytes())
if os.path.isfile(ingresso + ".parole.json"):
    shutil.copy(ingresso + ".parole.json", uscita + ".parole.json")
'''

# whisper-cli finto: l'aiuto con le opzioni, e per ogni WAV le parole scritte accanto al brano ({lingua, parole: [[t, w]]})
# in JSON «pieno» (-ojf) come lo scrive whisper.cpp, con il tempo DTW (t_dtw, centesimi di secondo) di ogni pezzo. Scrive
# anche con che priorità gira (whisper-nice.log); con «lento» nelle parole aspetta (per la prova della pausa).
FINTO_WHISPER = r'''
import json, os, sys, time
a = sys.argv[1:]
if a[:1] == ["-h"]:
    sys.stderr.write("usage: whisper-cli [options] file0 file1 ...\n  -ojf,      --output-json-full\n  -np,       --no-prints\n"
                     "  -l LANG,   --language LANG\n             --prompt PROMPT\n  -dtw MODEL --dtw MODEL\n"
                     "  -nfa,      --no-flash-attn\n  -sns,      --suppress-nst\n")
    sys.exit(0)
with open(os.path.join(os.environ["FINTO_DIR"], "whisper.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps(a) + "\n")
with open(os.path.join(os.environ["FINTO_DIR"], "whisper-nice.log"), "a", encoding="utf-8") as f:
    f.write("%d\n" % os.getpriority(os.PRIO_PROCESS, 0))
wav, out = a[a.index("-f") + 1], a[a.index("-of") + 1]
pezzo = None
if not os.path.isfile(wav + ".parole.json") and os.path.isfile(os.path.join(os.path.dirname(wav), "voce.wav.parole.json")):
    # un pezzo del brano (Whisper dal vivo): il primo campione dice da che centesimo di secondo comincia
    import wave
    with wave.open(wav, "rb") as w:
        n = w.getnframes()
        primo = w.readframes(1)
    pezzo = (int.from_bytes(primo[:2], "little", signed=True) / 100.0 if n else 0.0, n / 16000.0)
    with open(os.path.join(os.environ["FINTO_DIR"], "whisper-pezzi.log"), "a", encoding="utf-8") as f:
        f.write("%d %d\n" % (round(pezzo[0] * 1000), round(pezzo[1] * 1000)))
    wav_parole = os.path.join(os.path.dirname(wav), "voce.wav")
else:
    wav_parole = wav
try:
    with open(wav_parole + ".parole.json", encoding="utf-8") as f:
        d = json.load(f)
except OSError:
    d = {"lingua": "en", "parole": []}
if pezzo:   # le parole che cominciano nel pezzo, con il tempo dall'inizio del pezzo (come whisper-cli)
    d["parole"] = [[t - pezzo[0], w] for t, w in d["parole"] if pezzo[0] <= t < pezzo[0] + pezzo[1]]
    time.sleep(d.get("pausa_pezzo", 0))
if d.get("lento"):
    with open(os.path.join(os.environ["FINTO_DIR"], "whisper-lento.pid"), "w") as f:
        f.write(str(os.getpid()))
    time.sleep(120)
tok = [{"text": "[_BEG_]", "offsets": {"from": 0, "to": 0}, "id": 50365, "p": 0.9, "t_dtw": -1}]
for t, w in d["parole"]:
    pezzi = [w] if len(w) < 6 else [w[:3], w[3:]]   # le parole lunghe in due pezzi, come i token veri
    for k, x in enumerate(pezzi):
        tok.append({"text": (" " if k == 0 else "") + x, "offsets": {"from": int(t * 1000), "to": int(t * 1000) + 300},
                    "id": 1000 + k, "p": d.get("p", 0.9), "t_dtw": int(round(t * 100)) + k * 10})
tok.append({"text": "[_TT_500]", "offsets": {"from": 10000, "to": 10000}, "id": 50865, "p": 0.9, "t_dtw": -1})
j = {"result": {"language": d.get("lingua", "en")},
     "transcription": [{"offsets": {"from": 0, "to": 10000}, "text": " ".join(w for _, w in d["parole"]), "tokens": tok}]}
with open(out + ".json", "w", encoding="utf-8") as f:
    json.dump(j, f)
'''

# brew finto: «brew install whisper-cpp» mette il whisper-cli finto dove dice FINTO_WHISPER_DEST; scrive ogni chiamata
# e la sua priorità in brew.log
FINTO_BREW = r'''
import json, os, shutil, sys
with open(os.path.join(os.environ["FINTO_DIR"], "brew.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps({"args": sys.argv[1:], "nice": os.getpriority(os.PRIO_PROCESS, 0)}) + "\n")
if sys.argv[1:3] == ["install", "whisper-cpp"]:
    dest = os.environ["FINTO_WHISPER_DEST"]
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.copy(os.environ["FINTO_WHISPER_SORGENTE"], dest)
    os.chmod(dest, 0o755)
'''

LRC_SINCRO = "[ar:Artista A]\n[00:10.00]Il sole sorge piano sul mare\n[00:14.00]e tu mi guardi ancora\n" \
             "[00:30.00]Il sole sorge piano sul mare\n"
LYRICSFILE = """version: '1.0'
metadata:
  title: Parole esatte
  artist_name: Artista B
  instrumental: false
lines:
- text: Hello world
  start_ms: 5000
  end_ms: 6500
  words:
  - text: 'Hello '
    start_ms: 5000
    end_ms: 5600
  - text: world
    start_ms: 5700
    end_ms: 6500
- text: Second line
  start_ms: 8000
  words:
  - text: 'Second '
    start_ms: 8000
  - text: line
    start_ms: 8600
"""


class FintoLrclibKaraoke(http.server.BaseHTTPRequestHandler):
    """LRCLIB finto per il karaoke: /api/get (con la durata chiesta) e /api/search, e le richieste ricevute."""
    richieste = []
    VOCI = {
        "canzone sincronizzata": {"trackName": "Canzone sincronizzata", "artistName": "Artista A", "albumName": "Album",
                                  "instrumental": False, "hasWordSync": False, "plainLyrics": "x",
                                  "syncedLyrics": LRC_SINCRO},
        "parole esatte": {"trackName": "Parole esatte", "artistName": "Artista B", "instrumental": False,
                          "hasWordSync": True, "plainLyrics": "Hello world\nSecond line",
                          "syncedLyrics": "[00:05.00]Hello world\n[00:08.00]Second line", "lyricsfile": LYRICSFILE},
        "solo testo": {"trackName": "Solo testo", "artistName": "Artista C", "instrumental": False,
                       "plainLyrics": "Prima riga del testo\nseconda riga del testo", "syncedLyrics": None},
        "strumentale": {"trackName": "Strumentale", "artistName": "Artista D", "instrumental": True,
                        "plainLyrics": None, "syncedLyrics": None},
    }

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        FintoLrclibKaraoke.richieste.append((u.path, q))
        v = self.VOCI.get((q.get("track_name") or q.get("q") or "").lower())
        if u.path == "/api/get":
            if not v or v["trackName"] == "Solo testo":   # «Solo testo» si trova solo cercando
                return self._manda(404, {"code": 404, "name": "TrackNotFound"})
            return self._manda(200, dict(v, duration=float(q.get("duration") or 0)))
        if u.path == "/api/search":
            return self._manda(200, [dict(v, duration=0)] if v else [])
        self._manda(404, {})

    def _manda(self, codice, dati):
        b = json.dumps(dati).encode("utf-8")
        self.send_response(codice)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


class FintoMyMemory(http.server.BaseHTTPRequestHandler):
    """MyMemory finto: «EN: <riga>», e le richieste ricevute."""
    richieste = []

    def do_GET(self):
        q = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
        FintoMyMemory.richieste.append(q)
        da, a = q.get("langpair", "|").split("|")
        b = json.dumps({"responseStatus": 200, "responseData": {"translatedText": "%s: %s" % (a.upper(), q.get("q"))}}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


class FintoModello(http.server.BaseHTTPRequestHandler):
    """Hugging Face finto: un «modello» di whisper.cpp piccolo (lmgg e poco più di un MB), e quante volte lo si chiede."""
    chiesti = 0
    DATI = b"lmgg" + bytes(1024 * 1024 + 100)

    def do_GET(self):
        FintoModello.chiesti += 1
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        self.send_header("Content-Length", str(len(self.DATI)))
        self.end_headers()
        self.wfile.write(self.DATI)

    def log_message(self, *a):
        pass


def _scrivi_programma(percorso, codice):
    with open(percorso, "w", encoding="utf-8") as f:
        f.write("#!%s\n%s" % (sys.executable, codice))
    os.chmod(percorso, 0o755)


def _brano_con_voce(cartella, nome, titolo, artista, parole, lingua="it", **altro):
    """Un MP3 della libreria con accanto le parole che il Whisper finto «sente» ([[t, parola]])."""
    p = os.path.join(cartella, nome)
    scrivi_mp3(p, titolo, artista)
    with open(p + ".parole.json", "w", encoding="utf-8") as f:
        json.dump(dict({"lingua": lingua, "parole": parole}, **altro), f)
    return p


def _accendi(s, **scelte):
    return s.json("POST", "/api/extra/gestione/testi", dict({"acceso": True}, **scelte))


def _vivo(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    try:   # un processo finito ma non ancora raccolto conta come finito
        return subprocess.run(["ps", "-o", "stat=", "-p", str(pid)], stdout=subprocess.PIPE,
                              stderr=subprocess.DEVNULL).stdout.decode().strip()[:1] not in ("", "Z")
    except OSError:
        return True


class TestKaraokeLettori(unittest.TestCase):
    """Le parti senza server: LRC (anche esteso), Lyricsfile, tag e file .lrc accanto, stima e allineamento delle parole,
    Whisper, i programmi pesanti a bassa priorità e fermabili, il lavoro di Whisper lasciato dalla versione di prova."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_karaoke")

    def test_lrc(self):
        m = self.m
        r = m.leggi_lrc("[ar:X]\n[offset:+500]\n[00:10.50]Prima riga\n[00:15.00][01:00.00]Ritornello\n[00:20.00]\n")
        self.assertEqual([(x["t"], x["testo"]) for x in r], [(10.0, "Prima riga"), (14.5, "Ritornello"), (19.5, ""),
                                                            (59.5, "Ritornello")])
        r = m.leggi_lrc("[00:12.00]<00:12.00>Ciao <00:12.50>bella <00:13.40>gente<00:14.00>\n[00:15.00]Ri<00:15.30>pe")
        self.assertEqual((r[0]["parole"], r[0]["fine"]), ([{"t": 12.0, "testo": "Ciao "}, {"t": 12.5, "testo": "bella "},
                                                           {"t": 13.4, "testo": "gente"}], 14.0))
        self.assertEqual(r[1]["parole"], [{"t": 15.0, "testo": "Ri"}, {"t": 15.3, "testo": "pe"}])
        self.assertEqual(m.leggi_lrc("solo testo\nsenza tempi"), [])

    def test_lyricsfile(self):
        righe = self.m.leggi_lyricsfile(LYRICSFILE)
        self.assertEqual(righe[0]["parole"], [{"t": 5.0, "testo": "Hello "}, {"t": 5.7, "testo": "world"}])
        self.assertEqual((righe[0]["fine"], righe[1]["t"], righe[1]["testo"]), (6.5, 8.0, "Second line"))
        rientrato = 'metadata:\n  instrumental: false\nlines:\n  - text: "A \\"b\\" \\u00e8"\n    start_ms: 1000\n' \
                    '    words: []\n'
        self.assertEqual(self.m.leggi_lyricsfile(rientrato)[0]["testo"], 'A "b" è')
        self.assertEqual(self.m.leggi_lyricsfile("metadata:\n  instrumental: true\nlines: []\n"), [])
        self.assertEqual(self.m.leggi_lyricsfile("lines:\n- text: |\n    blocco\n"), [])
        # strumentale: lo dice la voce di LRCLIB
        self.assertEqual(self.m._lrclib_voce({"instrumental": True}, 0), {"stato": "strumentale"})

    def test_compositore_opera_movimento(self):
        """Compositore, opera e movimento dai tag di MP3 (TCOM, MVNM), M4A (©wrt, ©wrk, ©mvn) e FLAC; nel catalogo solo se ci sono."""
        m = carica_modulo("musica_libreria_compositori")
        d = tempfile.mkdtemp(prefix="atlante-comp-")
        try:
            p1 = os.path.join(d, "a.mp3")
            mp3_con_testo(p1, "Partenope, HWV 27: Overture", "Philippe Jaroussky", "Partenope", frame=_id3_frame("TCOM", b"\x01" + "George Frideric Handel".encode("utf-16"), 3) +
                          _id3_frame("MVNM", b"\x01" + "Overture".encode("utf-16"), 3))
            t1 = m.leggi_tag(p1)
            self.assertEqual((t1.get("composer"), t1.get("movement")), ("George Frideric Handel", "Overture"))
            p2 = os.path.join(d, "b.m4a")
            m4a_con_tag(p2, {b"\xa9nam": "I. Allegro", b"\xa9wrt": "Antonio  Vivaldi", b"\xa9wrk": "La primavera, RV 269", b"\xa9mvn": "Allegro"})
            t2 = m.leggi_tag(p2)
            self.assertEqual((t2.get("composer"), t2.get("work"), t2.get("movement")), ("Antonio  Vivaldi", "La primavera, RV 269", "Allegro"))
            self.assertEqual(m._voce_extra(t2), {"composer": "Antonio Vivaldi", "work": "La primavera, RV 269", "movement": "Allegro"})
            p3 = os.path.join(d, "c.flac")
            flac_con_testo(p3, ["TITLE=Aria", "COMPOSER=Johann Sebastian Bach", "WORK=Goldberg-Variationen, BWV 988", "MOVEMENTNAME=Aria"])
            t3 = m.leggi_tag(p3)
            self.assertEqual((t3.get("composer"), t3.get("work"), t3.get("movement")), ("Johann Sebastian Bach", "Goldberg-Variationen, BWV 988", "Aria"))
            self.assertEqual(m._voce_extra({"title": "Pop", "composer": "  ", "work": None}), {}, "vuoti: niente nel catalogo")
            self.assertEqual(len(m._voce_extra({"composer": "x" * 500})["composer"]), 300)
            self.assertGreaterEqual(m.VERSIONE, 3, "le voci vecchie si rileggono una volta, per il compositore")
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_tag_e_file_lrc(self):
        m, d = self.m, tempfile.mkdtemp(prefix="atlante-karaoke-tag-")
        try:
            p = os.path.join(d, "a.mp3")
            mp3_con_testo(p, "T", "A", frame=_id3_frame("USLT", uslt("Prima riga\nSeconda riga")))
            r = m.testi_dal_file(p)
            self.assertEqual((r["fonte"], r["sincronizzato"], [x["testo"] for x in r["righe"]]),
                             ("file", False, ["Prima riga", "Seconda riga"]))
            q = os.path.join(d, "b.m4a")
            m4a_con_testo(q, "[00:01.00]Riga M4A")
            self.assertEqual(m.testi_dal_file(q)["righe"], [{"t": 1.0, "testo": "Riga M4A"}])
            # un file .lrc accanto al brano (stesso nome): vince sui tag
            q = os.path.join(d, "c.mp3")
            mp3_con_testo(q, "T", "A", frame=_id3_frame("USLT", uslt("Nel tag")))
            with open(os.path.join(d, "c.lrc"), "wb") as f:
                f.write("\ufeff[00:02.00]Dal file lrc è".encode("utf-8"))
            r = m.testi_dal_file(q)
            self.assertEqual((r["fonte"], r["sincronizzato"], r["righe"]), ("file", True, [{"t": 2.0, "testo": "Dal file lrc è"}]))
            # senza tempi nel .lrc ma a tempo nel tag: vince quello a tempo; tutti e due senza tempi: il .lrc
            q = os.path.join(d, "e.mp3")
            mp3_con_testo(q, "T", "A", frame=_id3_frame("USLT", uslt("[00:03.00]A tempo nel tag")))
            with open(os.path.join(d, "e.LRC"), "w", encoding="latin-1") as f:
                f.write("Senza tempi, perché")
            self.assertEqual(m.testi_dal_file(q)["righe"], [{"t": 3.0, "testo": "A tempo nel tag"}])
            mp3_con_testo(q, "T", "A", frame=_id3_frame("USLT", uslt("Nel tag")))
            self.assertEqual([x["testo"] for x in m.testi_dal_file(q)["righe"]], ["Senza tempi, perché"])
            # il disco non legge il brano ma il .lrc sì
            os.unlink(q)
            self.assertEqual([x["testo"] for x in m.testi_dal_file(q)["righe"]], ["Senza tempi, perché"])
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_stima(self):
        m = self.m
        righe = m._righe_interne(m.leggi_lrc("[00:10.00]Questa è una riga cantata\n[00:13.00]E poi un'altra\n"
                                             "[00:40.00]Dopo l'assolo"))
        m.completa_tempi(righe, 50)
        for k, r in enumerate(righe):
            t = [p[0] for p in r["p"]]
            self.assertEqual(t, sorted(t))
            self.assertTrue(all(p[1] > p[0] for p in r["p"]))
            if k + 1 < len(righe):
                self.assertLessEqual(r["f"], righe[k + 1]["t"])
        self.assertLess(righe[1]["f"], 20)   # prima dell'assolo la riga dura quanto le sue sillabe
        # nella risposta per l'app: le parole stimate solo nelle righe che non le hanno
        app = m.leggi_lrc("[00:10.00]Questa è una riga cantata\n[00:13.00]<00:13.00>E <00:13.50>poi\n[00:40.00]Fine")
        self.assertTrue(m._stima_parole(app, 50))
        self.assertEqual([w["testo"] for w in app[0]["parole"]], ["Questa ", "è ", "una ", "riga ", "cantata"])
        self.assertEqual((app[0]["parole"][0]["t"], app[0]["t"], "fine" in app[0]), (10.0, 10.0, False))
        self.assertLess(app[0]["parole"][-1]["t"], 13.0)
        self.assertEqual(app[1], {"t": 13.0, "testo": "E poi", "parole": [{"t": 13.0, "testo": "E "}, {"t": 13.5, "testo": "poi"}]})
        self.assertEqual(app[2], {"t": 40.0, "testo": "Fine"})
        self.assertFalse(m._stima_parole(m.testi_semplici("senza\ntempi"), 50))

    def test_righe_app(self):
        m = self.m
        interne = [{"t": 1.0, "f": 4.0, "x": "Uno due tre", "p": [[1.0, 1.5, "Uno "], [1.5, 2.0, "due "], [3.0, 4.0, "tre"]]},
                   {"t": 6.0, "f": None, "x": "Sola", "p": [[6.0, None, "Sola"]]}, {"t": None, "f": None, "x": "", "p": []}]
        self.assertEqual(m._righe_app(interne), [
            {"t": 1.0, "testo": "Uno due tre", "fine": 4.0,   # la fine di «due» perché dopo c'è una pausa
             "parole": [{"t": 1.0, "testo": "Uno "}, {"t": 1.5, "testo": "due ", "fine": 2.0}, {"t": 3.0, "testo": "tre"}]},
            {"t": 6.0, "testo": "Sola"}, {"t": None, "testo": ""}])
        self.assertEqual(m._righe_interne(m._righe_app(interne))[0]["p"],
                         [[1.0, None, "Uno "], [1.5, 2.0, "due "], [3.0, None, "tre"]])

    def test_allineamento(self):
        m = self.m
        testo = [("verso uno qui comincia la canzone", 5.0), ("ritornello cantato insieme", 12.0),
                 ("verso due va avanti", 25.0), ("ritornello cantato insieme", 32.0)]
        vero, sentite = [], []
        for x, t0 in testo:
            t = t0 + 0.3
            for k, w in enumerate(x.split()):
                vero.append(round(t, 3))
                if k != 2:   # Whisper perde una parola per riga e ne capisce male un'altra
                    sentite.append((t, None, w[:-1] + "x" if k == 3 else w))
                t += 0.6
        sentite.insert(3, (6.0, None, "eh"))   # e se ne inventa una
        righe = m.leggi_lrc("\n".join("[00:%05.2f]%s" % (t0, x) for x, t0 in testo))
        nuove = [{"t": r["t"], "f": None, "x": r["testo"], "p": [[None, None, w] for w in m._pezzi(r["testo"])]}
                 for r in righe]
        quota = m.allinea_parole(nuove, sentite, True)
        m.completa_tempi(nuove, 45)
        self.assertGreaterEqual(quota, 0.7)
        trovati = [p[0] for r in nuove for p in r["p"]]
        self.assertLess(max(abs(a - b) for a, b in zip(trovati, vero)), 0.35)
        # il ritornello ripetuto: ogni copia prende i tempi suoi
        self.assertAlmostEqual(nuove[1]["p"][0][0], 12.3, places=2)
        self.assertAlmostEqual(nuove[3]["p"][0][0], 32.3, places=2)

    def test_parole_sentite(self):
        j = {"transcription": [{"tokens": [
            {"text": "[_BEG_]", "offsets": {"from": 0, "to": 0}, "t_dtw": -1},
            {"text": " Ciao", "offsets": {"from": 100, "to": 600}, "p": 0.9, "t_dtw": 45},
            {"text": " bel", "offsets": {"from": 600, "to": 900}, "p": 0.9, "t_dtw": 80},
            {"text": "la", "offsets": {"from": 900, "to": 1100}, "p": 0.9, "t_dtw": 95},
            {"text": " [Musica]", "offsets": {"from": 1100, "to": 1500}, "p": 0.5, "t_dtw": 120},
            {"text": "[_TT_250]", "offsets": {"from": 5000, "to": 5000}, "t_dtw": -1}]}]}
        self.assertEqual([(t, w) for t, _f, w, _p in self.m.parole_sentite(j)], [(0.45, "Ciao"), (0.8, "bella")])
        finte = {"transcription": [{"tokens": [{"text": " Sottotitoli", "offsets": {"from": 0, "to": 900}, "p": 0.9,
                                                 "t_dtw": 10}, {"text": " a cura di", "p": 0.9, "t_dtw": 100}]}]}
        self.assertEqual(self.m.righe_da_voce(finte), [])

    def test_lingua(self):
        m = self.m
        self.assertEqual(m.lingua_testo("io non so perché ti amo così tanto amore mio"), "it")
        self.assertEqual(m.lingua_testo("I don't know why you love me baby"), "en")
        self.assertEqual(m.lingua_testo("Привет как дела"), "ru")
        self.assertEqual(m.lingua_testo("こんにちは世界"), "ja")
        self.assertEqual(m.lingua_testo("xyz"), "")

    def test_dtw(self):
        w = self.m.Whisper(tempfile.mkdtemp(prefix="atlante-whisper-"))
        try:
            self.assertEqual(w.dtw(), "large.v3.turbo")
            w.modello = "medium-q5_0"
            self.assertEqual(w.dtw(), "medium")
        finally:
            shutil.rmtree(w.dir, ignore_errors=True)

    def test_invitati(self):
        self.assertTrue(self.m.PERMESSE_INVITATI.match("/api/extra/testi/abc123"))
        self.assertTrue(self.m.PERMESSE_INVITATI.match("/api/extra/testi"))
        self.assertFalse(self.m.PERMESSE_INVITATI.match("/api/extra/gestione/testi"))
        self.assertFalse(self.m.PERMESSE_INVITATI.match("/api/musica/testo/abc123"))   # una sola API dei testi

    def test_programmi_pesanti(self):
        """ffmpeg, Whisper e Homebrew girano con nice e si fermano subito se il lavoro va in pausa."""
        codice, uscita, _ = self.m._esegui_piano([sys.executable, "-c", "import os; print(os.getpriority(os.PRIO_PROCESS, 0))"], 30)
        self.assertEqual(codice, 0)
        self.assertGreaterEqual(int(uscita.decode().strip()), min(19, os.getpriority(os.PRIO_PROCESS, 0) + 10))
        prima = time.time()
        with self.assertRaises(self.m.Pausa):
            self.m._esegui_piano([sys.executable, "-c", "import time; time.sleep(60)"], 90, fermo=lambda: True)
        self.assertLess(time.time() - prima, 5)
        with self.assertRaises(self.m.ErroreTesti):
            self.m._esegui_piano([sys.executable, "-c", "import time; time.sleep(60)"], 1)

    def test_lavoro_del_ramo_si_legge(self):
        """Le parole allineate dalla prima versione (ramo testi-karaoke: <cache>/testi/brani, schede.json) valgono ancora
        se testo e file sono quelli: Whisper non le rifà."""
        m, d = self.m, tempfile.mkdtemp(prefix="atlante-karaoke-ramo-")
        try:
            os.makedirs(os.path.join(d, "brani"))
            with open(os.path.join(d, "schede.json"), "w", encoding="utf-8") as f:
                json.dump({"versione": 1, "brani": {"x1": {"v": 1, "f": "F1", "s": "trovato", "al": "fatto"}}}, f)
            with open(os.path.join(d, "brani", "x1.json"), "w", encoding="utf-8") as f:
                json.dump({"v": 1, "h": "abc", "stato": "trovato", "fonte": "lrclib", "tempi": "righe", "parole": "allineate",
                           "lingua": "it", "durata": 40, "righe": [
                               {"t": 10.4, "f": 12.9, "x": "Il sole", "p": [[10.4, 10.8, "Il "], [10.8, 12.9, "sole"]]}]}, f)
            t = m.Testi(d)
            r = {"stato": "ok", "sincronizzato": True, "parole": False, "fonte": "lrclib", "righe": [{"t": 10.0, "testo": "Il sole"}]}
            voce = t._voce("x1", {"_f": "F1"}, r)
            self.assertEqual(voce[0], "parole")
            o = t._risposta(r, 40, voce)
            self.assertEqual((o["parole"], o["parole_da"], o["lingua"]), (True, "voce", "it"))
            self.assertEqual(o["righe"], [{"t": 10.4, "testo": "Il sole", "fine": 12.9,
                                           "parole": [{"t": 10.4, "testo": "Il "}, {"t": 10.8, "testo": "sole"}]}])
            self.assertIsNone(t._voce("x1", {"_f": "F2"}, r))   # il file è cambiato
            self.assertIsNone(t._voce("x1", {"_f": "F1"}, dict(r, righe=[{"t": 10.0, "testo": "Un altro testo"}])))
            self.assertFalse(t.acceso)   # e il lavoro resta spento finché non lo si accende da Gestione
        finally:
            shutil.rmtree(d, ignore_errors=True)


class TestKaraokeServer(unittest.TestCase):
    """Il lavoro su tutta la libreria sul server vero, acceso da Gestione: LRCLIB, ffmpeg, Whisper e MyMemory finti; testi
    dal file .lrc, dai tag, da LRCLIB (righe, parole, solo testo, strumentale), trascritti dalla voce; traduzioni;
    ripresa dopo un riavvio. Tutto da api/extra/testi."""

    BRANI = {   # nome del file: (titolo, artista, parole sentite da Whisper [[t, parola]], lingua)
        "A - Canzone sincronizzata.mp3": ("Canzone sincronizzata", "Artista A",
                                          [[10.4, "Il"], [10.8, "sole"], [11.3, "sorge"], [11.9, "piano"], [12.4, "sul"],
                                           [12.8, "mare"], [14.2, "e"], [14.5, "tu"], [14.9, "mi"], [15.2, "guardi"],
                                           [15.9, "ancora"], [30.5, "Il"], [30.9, "sole"], [31.4, "sorge"],
                                           [32.0, "piano"], [32.5, "sul"], [32.9, "mare"]], "it"),
        "B - Parole esatte.mp3": ("Parole esatte", "Artista B", [], "en"),
        "C - Solo testo.mp3": ("Solo testo", "Artista C", [[3.0, "Prima"], [3.5, "riga"], [3.9, "del"], [4.2, "testo"],
                                                            [7.0, "seconda"], [7.6, "riga"], [8.0, "del"], [8.3, "testo"]],
                               "it"),
        "D - Strumentale.mp3": ("Strumentale", "Artista D", [], "en"),
        "E - Mai sentita.mp3": ("Mai sentita", "Artista E", [[2.0, "questa"], [2.4, "canzone"], [2.9, "non"], [3.1, "la"],
                                                              [3.3, "conosce"], [3.9, "nessuno"], [4.5, "proprio"]], "it"),
    }

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-srv-")
        cls.c = prepara_cartelle(cls.base)
        _scrivi_programma(os.path.join(cls.c["bin"], "ffmpeg"), FINTO_FFMPEG_TESTI)
        _scrivi_programma(os.path.join(cls.c["bin"], "whisper-cli"), FINTO_WHISPER)
        for nome, (titolo, artista, parole, lingua) in cls.BRANI.items():
            _brano_con_voce(cls.c["musica"], nome, titolo, artista, parole, lingua)
        # testo nei tag (USLT, senza tempi) e un file .lrc esteso accanto al brano
        p = os.path.join(cls.c["musica"], "F - Nei tag.mp3")
        mp3_con_testo(p, "Nei tag", "Artista F", frame=_id3_frame("USLT", uslt("Canto nel tag\nsenza i tempi")))
        with open(p + ".parole.json", "w", encoding="utf-8") as f:
            json.dump({"lingua": "it", "parole": [[1.0, "Canto"], [1.4, "nel"], [1.7, "tag"], [4.0, "senza"], [4.5, "i"],
                                                  [4.7, "tempi"]]}, f)
        scrivi_mp3(os.path.join(cls.c["musica"], "G - Con il file.mp3"), "Con il file", "Artista G")
        with open(os.path.join(cls.c["musica"], "G - Con il file.lrc"), "w", encoding="utf-8") as f:
            f.write("[00:02.00]<00:02.00>Parole <00:02.70>dal <00:03.10>file<00:03.80>\n")
        cls.modello = os.path.join(cls.base, "ggml-finto.bin")
        with open(cls.modello, "wb") as f:
            f.write(b"lmgg")
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        cls.mm = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoMyMemory)
        for s in (cls.lrc, cls.mm):
            threading.Thread(target=s.serve_forever, daemon=True).start()
        FintoLrclibKaraoke.richieste, FintoMyMemory.richieste = [], []
        cls.ambiente = {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1],
                        "ATLANTE_WHISPER": os.path.join(cls.c["bin"], "whisper-cli"),
                        "ATLANTE_WHISPER_FILE_MODELLO": cls.modello, "ATLANTE_WHISPER_ANTICIPO": "0",
                        "ATLANTE_MYMEMORY": "http://127.0.0.1:%d" % cls.mm.server_address[1]}
        cls.s = cls.avvia()
        cls.ids = {}
        cat = aspetta(lambda: (lambda j: j if len(j.get("brani") or []) == 7 else None)(
            cls.s.json("GET", "/api/musica/catalogo")), 30)
        for b in cat["brani"]:
            cls.ids[b["title"]] = b["id"]
        _accendi(cls.s)

    @classmethod
    def avvia(cls):
        with unittest.mock.patch.dict(os.environ, cls.ambiente):
            return Server(cls.base, cls.c).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.lrc.shutdown()
        cls.mm.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def finito(self, tempo=60):
        def pronto():
            j = self.s.json("GET", "/api/extra/gestione/testi")
            c = j.get("conteggi") or {}
            return j if j.get("totale") == 7 and c.get("cercati") == 7 and not c.get("da_allineare") else None
        j = aspetta(pronto, tempo, 0.3)
        self.assertTrue(j, "lavoro non finito: %s\n%s" % (self.s.json("GET", "/api/extra/gestione/testi"),
                                                         self.s.leggi_log()[-3000:]))
        return j

    def leggi(self, titolo, lingua=""):
        return self.s.json("GET", "/api/extra/testi/%s%s" % (self.ids[titolo], "?lingua=" + lingua if lingua else ""))

    def test_1_tutti_i_brani(self):
        j = self.finito()
        c = j["conteggi"]
        self.assertEqual((c.get("strumentali"), c.get("con_testo"), c.get("trascritti")), (1, 6, 1), j)
        self.assertEqual((j["acceso"], j["con_whisper"], j["whisper"]["stato"]), (True, True, "pronto"))
        self.assertIn("MyMemory", j["traduzioni"]["motore"])   # l'IA del Mac non risponde nelle prove

    def test_2_lrclib_righe_allineate_alla_voce(self):
        self.finito()
        t = self.leggi("Canzone sincronizzata")
        self.assertEqual((t["stato"], t["fonte"], t["parole"], t["parole_da"], t["lingua"], t["allineamento"]),
                         ("ok", "lrclib", True, "voce", "it", "fatto"))
        r = t["righe"]
        self.assertEqual([x["testo"] for x in r], ["Il sole sorge piano sul mare", "e tu mi guardi ancora",
                                                   "Il sole sorge piano sul mare"])
        self.assertEqual([w["t"] for w in r[0]["parole"]], [10.4, 10.8, 11.3, 11.9, 12.4, 12.8])   # i tempi della voce
        self.assertEqual(r[2]["parole"][0]["t"], 30.5)   # il ritornello ripetuto prende i tempi suoi
        for x in r:
            tempi = [w["t"] for w in x["parole"]]
            self.assertEqual(tempi, sorted(tempi))
            self.assertGreater(x["fine"], tempi[-1])
        # a Whisper: lingua del testo, testo come suggerimento, DTW del modello e niente flash attention, a bassa priorità
        with open(os.path.join(self.c["finto"], "whisper.log"), encoding="utf-8") as f:
            chiamate = [json.loads(x) for x in f]
        a = next(x for x in chiamate if "Il sole sorge" in " ".join(x))
        self.assertEqual(a[a.index("-l") + 1], "it")
        self.assertEqual(a[a.index("--dtw") + 1], "large.v3.turbo")
        self.assertIn("-nfa", a)
        self.assertTrue(a[a.index("--prompt") + 1].startswith("Il sole sorge piano sul mare"))
        with open(os.path.join(self.c["finto"], "whisper-nice.log"), encoding="utf-8") as f:
            self.assertTrue(all(int(x) >= 10 for x in f.read().split()))

    def test_3_altre_fonti(self):
        self.finito()
        t = self.leggi("Parole esatte")   # Lyricsfile di LRCLIB con le parole: niente Whisper
        self.assertEqual((t["fonte"], t["parole_da"]), ("lrclib", "fonte"))
        self.assertNotIn("allineamento", t)
        self.assertEqual(t["righe"][0]["parole"], [{"t": 5.0, "testo": "Hello "}, {"t": 5.7, "testo": "world"}])
        t = self.leggi("Solo testo")      # solo testo (trovato cercando): i tempi delle righe li dà la voce
        self.assertEqual((t["fonte"], t["sincronizzato"], t["parole_da"]), ("lrclib", True, "voce"))
        self.assertEqual([x["t"] for x in t["righe"]], [3.0, 7.0])
        self.assertEqual(self.leggi("Strumentale"), {"stato": "strumentale"})
        t = self.leggi("Mai sentita")     # nessun testo in giro: lo trascrive Whisper
        self.assertEqual((t["stato"], t["fonte"], t["parole_da"]), ("ok", "voce", "voce"))
        self.assertEqual(t["righe"][0]["testo"], "questa canzone non la conosce nessuno proprio")
        t = self.leggi("Nei tag")
        self.assertEqual((t["fonte"], t["parole_da"], [x["testo"] for x in t["righe"]]),
                         ("file", "voce", ["Canto nel tag", "senza i tempi"]))
        self.assertEqual(t["righe"][1]["parole"][0]["t"], 4.0)
        t = self.leggi("Con il file")     # LRC esteso accanto al brano: le parole sono quelle del file
        self.assertEqual((t["fonte"], t["parole_da"], t["righe"][0]["fine"]), ("file", "fonte", 3.8))
        self.assertEqual(t["righe"][0]["parole"], [{"t": 2.0, "testo": "Parole "}, {"t": 2.7, "testo": "dal "},
                                                   {"t": 3.1, "testo": "file"}])

    def test_4_traduzione(self):
        self.finito()
        t = self.leggi("Canzone sincronizzata", "en")
        self.assertIn(t["traduzione"]["stato"], ("in corso", "pronta"))
        tr = aspetta(lambda: (lambda x: x if x["stato"] == "pronta" else None)(
            self.leggi("Canzone sincronizzata", "en")["traduzione"]), 20, 0.2)
        self.assertTrue(tr, self.s.leggi_log()[-2000:])
        self.assertEqual(tr["righe"], ["EN: Il sole sorge piano sul mare", "EN: e tu mi guardi ancora",
                                       "EN: Il sole sorge piano sul mare"])
        self.assertEqual(tr["motore"], "MyMemory")
        richieste = [q for q in FintoMyMemory.richieste if q["langpair"] == "it|en"]
        self.assertEqual(len(richieste), 2)   # il ritornello ripetuto si traduce una volta sola
        self.assertEqual(self.leggi("Canzone sincronizzata", "it")["traduzione"]["stato"], "uguale")
        self.assertEqual(self.leggi("Canzone sincronizzata", "xx")["traduzione"]["stato"], "lingua non disponibile")
        self.assertEqual(self.leggi("Strumentale", "en")["traduzione"]["stato"], "senza testo")

    def test_5_brano_che_il_mac_non_ha(self):
        u = "/api/extra/testi?titolo=Canzone%20sincronizzata%20(Official%20Video)&artista=Artista%20A&album=&durata=200"
        j = self.s.json("GET", u)
        self.assertEqual((j["stato"], j["fonte"], j["parole_da"]), ("ok", "lrclib", "stima"))
        self.assertNotIn("allineamento", j)   # l'audio è sul telefono: niente Whisper
        self.assertEqual(j["righe"][1]["parole"][0]["t"], 14.0)
        n = len(FintoLrclibKaraoke.richieste)
        self.assertEqual(self.s.json("GET", u), j)
        self.assertEqual(len(FintoLrclibKaraoke.richieste), n)   # la seconda volta dalla cache del Mac
        self.assertEqual(self.s.json("GET", "/api/extra/testi?titolo=", codice=400)["errore"], "Serve il titolo del brano")
        self.s.json("GET", "/api/extra/testi/sconosciuto", codice=404)
        # una sola API dei testi: quella della prima versione non c'è più
        self.assertEqual(self.s.get("/api/musica/testo/" + self.ids["Canzone sincronizzata"])[0], 404)

    def test_6_ripresa_dopo_un_riavvio(self):
        self.finito()
        type(self).s.ferma()
        n, w = len(FintoLrclibKaraoke.richieste), os.path.getsize(os.path.join(self.c["finto"], "whisper.log"))
        type(self).s = self.avvia()
        self.assertIs(self.s.json("GET", "/api/extra/gestione/testi")["acceso"], True)   # resta acceso
        self.finito()
        t = self.leggi("Canzone sincronizzata")
        self.assertEqual(t["parole_da"], "voce")
        self.assertEqual(len(FintoLrclibKaraoke.richieste), n)   # niente ricerche né allineamenti rifatti
        self.assertEqual(os.path.getsize(os.path.join(self.c["finto"], "whisper.log")), w)

    def test_8_ricerca_nei_testi(self):
        """Cerca una frase: i brani che l'hanno nel testo (dalla fonte o trascritto da Whisper), con la riga."""
        self.finito()
        cerca = lambda q: self.s.json("GET", "/api/extra/testi/cerca?q=" + quote(q))   # noqa: E731
        j = cerca("SORGE piàno")   # maiuscole e accenti non contano
        self.assertEqual([x["id"] for x in j["brani"]], [self.ids["Canzone sincronizzata"]])
        self.assertEqual(j["brani"][0]["riga"], "Il sole sorge piano sul mare")
        self.assertEqual([x["id"] for x in cerca("non la conosce")["brani"]], [self.ids["Mai sentita"]])   # da Whisper
        self.assertEqual([x["id"] for x in cerca("riga del testo")["brani"]], [self.ids["Solo testo"]])
        self.assertEqual(cerca("ole")["brani"], [])        # troppo corta
        self.assertEqual(cerca("rge piano")["brani"], [])  # dall'inizio di una parola
        self.assertGreaterEqual(cerca("qualcosa che non c'è")["indicizzati"], 5)

    def test_7_gestione_riprova(self):
        self.assertEqual(self.s.json("POST", "/api/extra/gestione/testi/riprova", {}), {"ok": True})
        self.s.json("GET", "/api/extra/gestione/testi/altro", codice=404)
        self.s.json("POST", "/api/extra/gestione/testi", {"acceso": "sì"}, codice=400)
        self.s.json("POST", "/api/extra/gestione/testi", {}, codice=400)


class TestKaraokeAccensione(unittest.TestCase):
    """Appena installato non parte niente di pesante: niente Homebrew, niente modello da 574 MB, niente lavoro su tutta la
    libreria, niente Whisper, finché Samuele non lo accende da Gestione; il testo del brano che suona c'è lo stesso.
    Acceso: whisper-cpp con Homebrew (finto) e il modello (da un Hugging Face finto), a bassa priorità."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-acc-")
        cls.c = prepara_cartelle(cls.base)
        _scrivi_programma(os.path.join(cls.c["bin"], "ffmpeg"), FINTO_FFMPEG_TESTI)
        cls.brew = os.path.join(cls.c["bin"], "brew")
        _scrivi_programma(cls.brew, FINTO_BREW)
        cls.sorgente = os.path.join(cls.base, "whisper-finto")
        _scrivi_programma(cls.sorgente, FINTO_WHISPER)
        cls.whisper = os.path.join(cls.base, "installato", "whisper-cli")   # non c'è finché brew non lo mette
        _brano_con_voce(cls.c["musica"], "A - Canzone sincronizzata.mp3", "Canzone sincronizzata", "Artista A",
                        TestKaraokeServer.BRANI["A - Canzone sincronizzata.mp3"][2])
        _brano_con_voce(cls.c["musica"], "B - Parole esatte.mp3", "Parole esatte", "Artista B", [], "en")
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        cls.hf = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoModello)
        for s in (cls.lrc, cls.hf):
            threading.Thread(target=s.serve_forever, daemon=True).start()
        FintoLrclibKaraoke.richieste, FintoModello.chiesti = [], 0
        with unittest.mock.patch.dict(os.environ, {
                "ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1], "ATLANTE_BREW": cls.brew,
                "ATLANTE_WHISPER": cls.whisper, "ATLANTE_WHISPER_INSTALLA": "1",
                "ATLANTE_WHISPER_URL_MODELLO": "http://127.0.0.1:%d/ggml.bin" % cls.hf.server_address[1],
                "FINTO_WHISPER_DEST": cls.whisper, "FINTO_WHISPER_SORGENTE": cls.sorgente}):
            cls.s = Server(cls.base, cls.c).avvia()
        cat = aspetta(lambda: (lambda j: j if len(j.get("brani") or []) == 2 else None)(
            cls.s.json("GET", "/api/musica/catalogo")), 30)
        cls.ids = {b["title"]: b["id"] for b in cat["brani"]}

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.lrc.shutdown()
        cls.hf.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def finto(self, nome):
        return os.path.join(self.c["finto"], nome)

    def test_1_niente_prima_del_tasto(self):
        time.sleep(2)   # la libreria è letta: se qualcosa partisse da solo, partirebbe adesso
        j = self.s.json("GET", "/api/extra/gestione/testi")
        self.assertEqual((j["acceso"], j["con_whisper"], j["conteggi"].get("cercati", 0), j["totale"]), (False, True, 0, 2))
        self.assertEqual((j["whisper"]["stato"], j["whisper"]["modello_scaricato"]), ("da preparare", False))
        self.assertEqual(FintoLrclibKaraoke.richieste, [])
        self.assertEqual(FintoModello.chiesti, 0)
        for nome in ("brew.log", "whisper.log"):
            self.assertFalse(os.path.exists(self.finto(nome)), nome)
        self.assertFalse(os.path.exists(os.path.join(self.c["cache"], "testi", "modelli")))
        # il testo del brano che suona c'è anche così (come prima): dal Mac, con le parole stimate dentro la riga
        t = self.s.json("GET", "/api/extra/testi/" + self.ids["Canzone sincronizzata"])
        self.assertEqual((t["stato"], t["sincronizzato"], t["parole"], t["parole_da"]), ("ok", True, False, "stima"))
        self.assertNotIn("allineamento", t)
        self.assertEqual([x[0] for x in FintoLrclibKaraoke.richieste], ["/api/get"])
        time.sleep(1)
        self.assertFalse(os.path.exists(self.finto("brew.log")))
        self.assertEqual(self.s.json("GET", "/api/extra/gestione/testi")["conteggi"].get("cercati", 0), 0)

    def test_2_acceso_installa_e_allinea(self):
        j = _accendi(self.s)
        self.assertIs(j["acceso"], True)
        t = aspetta(lambda: (lambda x: x if x.get("parole_da") == "voce" else None)(
            self.s.json("GET", "/api/extra/testi/" + self.ids["Canzone sincronizzata"])), 60, 0.3)
        self.assertTrue(t, "%s\n%s" % (self.s.json("GET", "/api/extra/gestione/testi"), self.s.leggi_log()[-3000:]))
        self.assertEqual(t["allineamento"], "fatto")
        # i tempi DTW di Whisper anticipati di 0,18 s (qui senza ATLANTE_WHISPER_ANTICIPO): 10,4 s sentito → 10,22 s
        self.assertEqual([w["t"] for w in t["righe"][0]["parole"]], [10.22, 10.62, 11.12, 11.72, 12.22, 12.62])
        with open(self.finto("brew.log"), encoding="utf-8") as f:
            brew = [json.loads(x) for x in f]
        self.assertEqual([x["args"] for x in brew], [["install", "whisper-cpp"]])   # una volta sola
        self.assertGreaterEqual(brew[0]["nice"], 10)
        self.assertEqual(FintoModello.chiesti, 1)
        modello = os.path.join(self.c["cache"], "testi", "modelli", "ggml-large-v3-turbo-q5_0.bin")
        self.assertEqual(os.path.getsize(modello), len(FintoModello.DATI))
        self.assertFalse(os.path.exists(modello + ".part"))
        j = aspetta(lambda: (lambda x: x if x["conteggi"].get("cercati") == 2 else None)(
            self.s.json("GET", "/api/extra/gestione/testi")), 20)
        self.assertEqual((j["whisper"]["stato"], j["whisper"]["programma"], j["whisper"]["modello_scaricato"]),
                         ("pronto", self.whisper, True))


class TestKaraokePausa(unittest.TestCase):
    """In pausa da Gestione Whisper si ferma a metà del brano (il programma finisce, il brano resta da fare, non è un
    errore) e riprende quando lo si riaccende; anche solo Whisper si può escludere."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-pausa-")
        cls.c = prepara_cartelle(cls.base)
        _scrivi_programma(os.path.join(cls.c["bin"], "ffmpeg"), FINTO_FFMPEG_TESTI)
        _scrivi_programma(os.path.join(cls.c["bin"], "whisper-cli"), FINTO_WHISPER)
        _brano_con_voce(cls.c["musica"], "Lenta.mp3", "Lenta", "Nessuno", [[1.0, "una"]], lento=True)
        cls.modello = os.path.join(cls.base, "ggml-finto.bin")
        with open(cls.modello, "wb") as f:
            f.write(b"lmgg")
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        threading.Thread(target=cls.lrc.serve_forever, daemon=True).start()
        with unittest.mock.patch.dict(os.environ, {
                "ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1],
                "ATLANTE_WHISPER": os.path.join(cls.c["bin"], "whisper-cli"), "ATLANTE_WHISPER_FILE_MODELLO": cls.modello}):
            cls.s = Server(cls.base, cls.c).avvia()
        aspetta(lambda: len(cls.s.json("GET", "/api/musica/catalogo").get("brani") or []) == 1, 30)

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.lrc.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def pid(self, diverso_da=None):
        f = os.path.join(self.c["finto"], "whisper-lento.pid")

        def letto():
            try:
                with open(f) as x:
                    p = int(x.read() or 0)
            except (OSError, ValueError):
                return None
            return p if p and p != diverso_da else None
        p = aspetta(letto, 30, 0.1)
        self.assertTrue(p, self.s.leggi_log()[-3000:])
        return p

    def chiamate(self):
        try:
            with open(os.path.join(self.c["finto"], "whisper.log"), encoding="utf-8") as f:
                return len(f.readlines())
        except OSError:
            return 0

    def test_pausa_e_ripresa(self):
        _accendi(self.s)
        p = self.pid()   # Whisper sta ascoltando il brano (lento)
        j = self.s.json("POST", "/api/extra/gestione/testi", {"acceso": False})
        self.assertIs(j["acceso"], False)
        self.assertTrue(aspetta(lambda: not _vivo(p), 10, 0.1), "Whisper non si è fermato")
        j = aspetta(lambda: (lambda x: x if not x["ora"]["allinea"] else None)(
            self.s.json("GET", "/api/extra/gestione/testi")), 10)
        self.assertEqual((j["conteggi"].get("da_allineare"), j["conteggi"].get("non_allineati", 0)), (1, 0))
        self.assertIn("in pausa", self.s.leggi_log())
        n = self.chiamate()
        time.sleep(1.5)
        self.assertEqual(self.chiamate(), n)   # in pausa non riparte
        # acceso senza Whisper: i testi sì, Whisper no
        j = _accendi(self.s, whisper=False)
        self.assertEqual((j["acceso"], j["con_whisper"]), (True, False))
        time.sleep(1.5)
        self.assertEqual(self.chiamate(), n)
        self.assertEqual(self.s.json("GET", "/api/extra/testi/" + self.s.json("GET", "/api/musica/catalogo")["brani"][0]["id"]),
                         {"stato": "nessuno", "allineamento": "spento"})
        # di nuovo con Whisper: riprende il brano da capo
        _accendi(self.s, whisper=True)
        q = self.pid(diverso_da=p)
        self.assertEqual(self.chiamate(), n + 1)
        self.s.json("POST", "/api/extra/gestione/testi", {"acceso": False})
        self.assertTrue(aspetta(lambda: not _vivo(q), 10, 0.1))


class TestTagliVivo(unittest.TestCase):
    """Whisper dal vivo: dove si taglia il brano in pezzi (nel silenzio) e le parole di un pezzo solo."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_vivo")
        cls.base = tempfile.mkdtemp(prefix="atlante-vivo-")

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.base, ignore_errors=True)

    def wav(self, secondi, zitti=()):
        """Un WAV a 16 kHz di rumore forte, con il silenzio negli intervalli `zitti`."""
        import random
        rnd, n = random.Random(7), int(secondi * 16000)
        a = array.array("h", (rnd.randint(-3000, 3000) for _ in range(n)))
        for da, z in zitti:
            for k in range(int(da * 16000), int(z * 16000)):
                a[k] = 0
        p = os.path.join(self.base, "voce-%d.wav" % len(os.listdir(self.base)))
        with wave.open(p, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(a.tobytes())
        return p

    def test_tagli_nel_silenzio(self):
        t = self.m.tagli_vivo(self.wav(70, [(27.0, 27.3), (51.5, 51.8)]))
        self.assertEqual(len(t), 4)
        self.assertEqual((t[0], t[-1]), (0.0, 70.0))
        self.assertTrue(27.0 <= t[1] <= 27.3, t)   # nel silenzio, non a 30 s in mezzo a una parola
        self.assertTrue(51.5 <= t[2] <= 51.8, t)
        self.assertTrue(all(0 < b - a <= 30 for a, b in zip(t, t[1:])), t)
        self.assertEqual(self.m.tagli_vivo(self.wav(12)), [0.0, 12.0])   # corto: un pezzo solo
        with self.assertRaises(self.m.ErroreTesti):   # non mono
            p = os.path.join(self.base, "stereo.wav")
            with wave.open(p, "wb") as w:
                w.setnchannels(2)
                w.setsampwidth(2)
                w.setframerate(16000)
                w.writeframes(bytes(64000))
            self.m.tagli_vivo(p)

    def test_righe_spostate_sulla_voce(self):
        """Un testo LRC di un'altra versione del brano (righe 3 s prima della voce, o un po' più veloce): le righe si
        spostano sulla voce prima di abbinare le parole, che altrimenti non si troverebbero vicino alla loro riga."""
        frasi = ["sole alto sopra il mare", "vento caldo nella sera", "passi lenti sulla via", "luce tenue alla finestra",
                 "voci lontane dal porto", "notte chiara senza fine"]
        lrc = [8.0, 14.0, 20.0, 26.0, 32.0, 38.0]

        def righe():
            return [{"t": t, "f": None, "x": x, "p": [[None, None, w] for w in self.m._pezzi(x)]} for t, x in zip(lrc, frasi)]

        def sentite(f):
            out = []
            for t, x in zip(lrc, frasi):
                for k, w in enumerate(x.split()):
                    out.append((round(f(t) + 0.35 * k, 3), None, w))
            return out
        r = righe()
        self.assertEqual(self.m.correggi_tempi_righe(r, sentite(lambda t: t + 3.0)), (1.0, 3.0))
        self.assertEqual([x["t"] for x in r], [11.0, 17.0, 23.0, 29.0, 35.0, 41.0])
        self.assertGreater(self.m.allinea_parole(r, sentite(lambda t: t + 3.0), True), 0.9)
        r = righe()   # un po' più lento e spostato: 1,02 × t + 1
        a, b = self.m.correggi_tempi_righe(r, sentite(lambda t: 1.02 * t + 1))
        self.assertAlmostEqual(a, 1.02, places=3)
        self.assertAlmostEqual(b, 1.0, places=2)
        r = righe()   # già a tempo: niente da spostare
        self.assertIsNone(self.m.correggi_tempi_righe(r, sentite(lambda t: t + 0.1)))
        self.assertEqual([x["t"] for x in r], lrc)
        self.assertIsNone(self.m.correggi_tempi_righe(righe(), sentite(lambda t: t)[:5]))   # troppo poco sentito

    def test_parole_di_un_pezzo(self):
        tok = lambda t, w: {"text": " " + w, "offsets": {"from": int(t * 1000), "to": int(t * 1000) + 300},   # noqa: E731
                            "p": 0.9, "t_dtw": int(t * 100)}
        j = {"transcription": [{"tokens": [tok(t, w) for t, w in ((22.0, "prima"), (22.4, "del"), (22.8, "taglio"),
                                                                 (24.1, "dopo"), (24.5, "il"), (24.9, "taglio"))]}]}
        r = self.m.righe_da_voce(j, 0.0, (0, 24.05), 0)
        self.assertEqual([x["x"] for x in r], ["prima del taglio"])
        r = self.m.righe_da_voce(j, 0.0, (24.05, 1e9), 0)
        self.assertEqual([(x["t"], x["x"]) for x in r], [(24.1, "dopo il taglio")])
        self.assertEqual([x["x"] for x in self.m.righe_da_voce(j)], ["prima del taglio dopo il taglio"])   # tutto
        self.assertEqual(self.m.righe_da_voce(j, minimo=7), [])   # meno parole di così: strumentale


class TestKaraokeDalVivo(unittest.TestCase):
    """Whisper dal vivo: il brano che si ascolta, senza testo da nessuna parte, il Mac lo trascrive subito a pezzi
    (anche con il lavoro su tutta la libreria in pausa), cominciando da dove si è; l'app vede le righe man mano. Finito,
    il testo resta sul Mac per le volte dopo; i brani con un testo non passano di qui."""

    PAROLE = [[2.0, "prima"], [2.5, "riga"], [3.0, "del"], [3.4, "brano"], [20.0, "ancora"], [20.5, "voce"],
              [26.0, "dopo"], [26.5, "il"], [27.0, "taglio"], [27.5, "arriva"], [50.0, "terzo"], [50.5, "pezzo"],
              [51.0, "della"], [51.5, "canzone"], [65.0, "fine"], [65.5, "del"], [66.0, "brano"]]

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-vivo-")
        cls.c = prepara_cartelle(cls.base)
        _scrivi_programma(os.path.join(cls.c["bin"], "ffmpeg"), FINTO_FFMPEG_TESTI)
        _scrivi_programma(os.path.join(cls.c["bin"], "whisper-cli"), FINTO_WHISPER)
        # 70 s di silenzio: i tagli cadono a 24,05 e 48,1 s (il primo decimo di secondo più silenzioso)
        _brano_con_voce(cls.c["musica"], "V - Mai trovata.mp3", "Mai trovata", "Artista V", cls.PAROLE, secondi=70,
                        pausa_pezzo=0.6)
        _brano_con_voce(cls.c["musica"], "W - Silenzio.mp3", "Silenzio", "Artista W", [], secondi=40)
        _brano_con_voce(cls.c["musica"], "X - Nessuno la sa.mp3", "Nessuno la sa", "Artista X", cls.PAROLE, secondi=70)
        _brano_con_voce(cls.c["musica"], "Y - Lasciata a metà.mp3", "Lasciata a metà", "Artista Y", cls.PAROLE, secondi=70,
                        pausa_pezzo=2.5)
        _brano_con_voce(cls.c["musica"], "A - Canzone sincronizzata.mp3", "Canzone sincronizzata", "Artista A",
                        TestKaraokeServer.BRANI["A - Canzone sincronizzata.mp3"][2])
        cls.modello = os.path.join(cls.base, "ggml-finto.bin")
        with open(cls.modello, "wb") as f:
            f.write(b"lmgg")
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        threading.Thread(target=cls.lrc.serve_forever, daemon=True).start()
        cls.ambiente = {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1],
                        "ATLANTE_WHISPER": os.path.join(cls.c["bin"], "whisper-cli"),
                        "ATLANTE_WHISPER_FILE_MODELLO": cls.modello, "ATLANTE_WHISPER_ANTICIPO": "0"}
        cls.s = cls.avvia()
        cat = aspetta(lambda: (lambda j: j if len(j.get("brani") or []) == 5 else None)(
            cls.s.json("GET", "/api/musica/catalogo")), 30)
        cls.ids = {b["title"]: b["id"] for b in cat["brani"]}

    @classmethod
    def avvia(cls):
        with unittest.mock.patch.dict(os.environ, cls.ambiente):
            return Server(cls.base, cls.c).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.lrc.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def chiamate(self):
        try:
            with open(os.path.join(self.c["finto"], "whisper.log"), encoding="utf-8") as f:
                return [json.loads(x) for x in f]
        except OSError:
            return []

    def leggi(self, titolo, pos=None):
        def x():
            j = self.s.json("GET", "/api/extra/testi/%s%s" % (self.ids[titolo], "" if pos is None else "?pos=%s" % pos))
            return None if j.get("stato") == "in arrivo" else j
        j = aspetta(x, 20, 0.1)
        self.assertTrue(j)
        return j

    def fino_a(self, titolo, pos, fine, tempo=60):
        visti = []

        def giro():
            j = self.leggi(titolo, pos)
            visti.append(j)
            return j if fine(j) else None
        j = aspetta(giro, tempo, 0.15)
        self.assertTrue(j, "%s\n%s" % (visti[-3:], self.s.leggi_log()[-3000:]))
        return j, visti

    def test_1_trascrive_a_pezzi_da_dove_si_e(self):
        self.assertIs(self.s.json("GET", "/api/extra/gestione/testi")["acceso"], False)   # il lavoro è in pausa
        i = self.ids["Mai trovata"]
        j, visti = self.fino_a("Mai trovata", 30, lambda x: x.get("allineamento") == "fatto")
        # mentre trascriveva: prima il pezzo che suonava (dalle 24,05 alle 48,1), con le parole al tempo del brano
        parz = [x for x in visti if x.get("allineamento") == "dal vivo" and x.get("stato") == "ok"]
        self.assertTrue(parz, visti)
        p = parz[0]
        self.assertEqual((p["fonte"], p["parole_da"], p["sincronizzato"]), ("voce", "voce", True))
        self.assertEqual([r["testo"] for r in p["righe"]], ["dopo il taglio arriva"])
        self.assertEqual([w["t"] for w in p["righe"][0]["parole"]], [26.0, 26.5, 27.0, 27.5])
        self.assertEqual((p["dal_vivo"]["pezzi"], p["dal_vivo"]["fatti"], p["dal_vivo"]["trascritti"]),
                         (3, 1, [[24.05, 48.1]]))
        self.assertTrue(any(x.get("dal_vivo", {}).get("ora") for x in visti))   # e quale pezzo stava ascoltando
        # a Whisper un pezzo alla volta: quello che suona, il successivo, poi quello già passato; prima del resto
        with open(os.path.join(self.c["finto"], "whisper-pezzi.log"), encoding="utf-8") as f:
            pezzi = f.read().split("\n")[:3]
        self.assertEqual(pezzi, ["24050 24050", "48100 21900", "0 24050"])
        with open(os.path.join(self.c["finto"], "whisper-nice.log"), encoding="utf-8") as f:
            self.assertEqual(set(f.read().split()), {"5"})   # dal vivo: prima degli scaricamenti
        # finito: il testo intero, come quello trascritto dal lavoro su tutta la libreria
        self.assertEqual((j["stato"], j["fonte"], j["parole_da"], j["lingua"]), ("ok", "voce", "voce", "it"))
        self.assertNotIn("dal_vivo", j)
        self.assertEqual([r["testo"] for r in j["righe"]], ["prima riga del brano", "ancora voce", "dopo il taglio arriva",
                                                            "terzo pezzo della canzone", "fine del brano"])
        self.assertEqual(j["righe"][3]["parole"][0]["t"], 50.0)
        dir_ = os.path.join(self.c["cache"], "testi", "brani")
        self.assertTrue(os.path.isfile(os.path.join(dir_, i + ".json")))
        self.assertFalse(os.path.exists(os.path.join(dir_, i + ".vivo.json")))   # i pezzi: non servono più
        self.assertEqual(os.listdir(os.path.join(self.c["cache"], "testi", "tmp")), [])
        # le volte dopo: dal Mac, senza Whisper
        n = len(self.chiamate())
        self.assertEqual(self.leggi("Mai trovata", 0)["righe"], j["righe"])
        self.assertEqual(self.leggi("Mai trovata")["allineamento"], "fatto")
        self.assertEqual(len(self.chiamate()), n)
        g = self.s.json("GET", "/api/extra/gestione/testi")
        self.assertEqual((g["conteggi"].get("trascritti"), g["ora"]["vivo"]), (1, ""))

    def test_2_strumentale(self):
        j, _ = self.fino_a("Silenzio", 0, lambda x: x.get("allineamento") == "fatto")
        self.assertEqual(j["stato"], "strumentale")

    def test_3_con_un_testo_lo_allinea_subito(self):
        """Un brano con un testo a tempo ma le parole solo stimate: ascoltandolo Whisper lo allinea subito alla voce
        (anche con il lavoro su tutta la libreria in pausa), una volta sola."""
        j = self.leggi("Canzone sincronizzata", 12.5)
        self.assertEqual((j["stato"], j["fonte"]), ("ok", "lrclib"))
        self.assertNotIn("dal_vivo", j)
        j, visti = self.fino_a("Canzone sincronizzata", 12.5, lambda x: x.get("parole_da") == "voce")
        self.assertIn("in corso", [x.get("allineamento") for x in visti])
        self.assertEqual([w["t"] for w in j["righe"][0]["parole"]], [10.4, 10.8, 11.3, 11.9, 12.4, 12.8])
        n = len(self.chiamate())
        time.sleep(0.5)
        self.assertEqual(self.leggi("Canzone sincronizzata", 20)["parole_da"], "voce")
        self.assertEqual(len(self.chiamate()), n)   # fatto: non si rifà

    def test_4_senza_posizione_o_whisper_escluso(self):
        n = len(self.chiamate())
        self.assertEqual(self.leggi("Nessuno la sa"), {"stato": "nessuno"})   # chiesto senza dire dove si è: no
        for pos in ("abc", "-3", "nan", "inf"):
            self.assertEqual(self.leggi("Nessuno la sa", pos), {"stato": "nessuno"})
        self.s.json("POST", "/api/extra/gestione/testi", {"acceso": False, "whisper": False})
        try:
            self.assertEqual(self.leggi("Nessuno la sa", 3), {"stato": "nessuno"})   # Whisper escluso da Gestione
            time.sleep(0.5)
            self.assertEqual(len(self.chiamate()), n)
        finally:
            self.s.json("POST", "/api/extra/gestione/testi", {"acceso": False, "whisper": True})
        j = self.leggi("Nessuno la sa", 3)
        self.assertEqual(j["allineamento"], "dal vivo")
        j, _ = self.fino_a("Nessuno la sa", 3, lambda x: x.get("allineamento") == "fatto")
        self.assertEqual(len(j["righe"]), 5)

    def pezzi_log(self):
        try:
            with open(os.path.join(self.c["finto"], "whisper-pezzi.log"), encoding="utf-8") as f:
                return f.read().split()
        except OSError:
            return []

    def test_5_lasciato_a_meta_riprende_da_li(self):
        """Quello che Whisper ha già scritto resta: dopo un riavvio a metà brano si fanno solo i pezzi che mancano."""
        i = self.ids["Lasciata a metà"]
        p, _ = self.fino_a("Lasciata a metà", 30, lambda x: (x.get("dal_vivo") or {}).get("fatti") == 1)
        self.assertEqual([r["testo"] for r in p["righe"]], ["dopo il taglio arriva"])
        self.assertTrue(os.path.isfile(os.path.join(self.c["cache"], "testi", "brani", i + ".vivo.json")))
        type(self).s.ferma()   # a metà del secondo pezzo
        prima = len(self.pezzi_log())
        type(self).s = self.avvia()
        aspetta(lambda: len(self.s.json("GET", "/api/musica/catalogo").get("brani") or []) == 5, 30)
        # subito il pezzo già fatto, senza Whisper; poi solo gli altri due
        j = self.leggi("Lasciata a metà", 30)
        self.assertEqual(([r["testo"] for r in j["righe"]], j["dal_vivo"]["trascritti"]),
                         (["dopo il taglio arriva"], [[24.05, 48.1]]))
        j, _ = self.fino_a("Lasciata a metà", 30, lambda x: x.get("allineamento") == "fatto")
        self.assertEqual(len(j["righe"]), 5)
        nuovi = self.pezzi_log()[prima:]
        self.assertEqual(sorted(zip(nuovi[::2], nuovi[1::2])), [("0", "24050"), ("48100", "21900")])

    def test_6_peso_nel_catalogo(self):
        """Il catalogo dice quanto pesa ogni brano: l'app sa quanto spazio serve per scaricare tutto."""
        cat = self.s.json("GET", "/api/musica/catalogo")["brani"]
        nomi = {b["title"]: b for b in cat}
        p = os.path.join(self.c["musica"], "V - Mai trovata.mp3")
        self.assertEqual(nomi["Mai trovata"]["size"], os.path.getsize(p))
        self.assertTrue(all(isinstance(b.get("size"), int) and b["size"] > 0 for b in cat))


class TestKaraokeInvitati(unittest.TestCase):
    """Gli invitati leggono i testi (come prima); Gestione → Testi e karaoke resta solo di Samuele."""
    ORIGINE, IPHONE = TestAccesso.ORIGINE, TestAccesso.IPHONE
    da_fuori, invitato = TestAccesso.da_fuori, TestAccesso.invitato
    biscotto = staticmethod(TestAccesso.biscotto)

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-inv-")
        cls.c = prepara_cartelle(cls.base)
        _brano_con_voce(cls.c["musica"], "A.mp3", "Canzone sincronizzata", "Artista A", [])
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        threading.Thread(target=cls.lrc.serve_forever, daemon=True).start()
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1]}):
            cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        cat = aspetta(lambda: (lambda j: j if j.get("brani") else None)(cls.s.json("GET", "/api/musica/catalogo")), 30)
        cls.id = cat["brani"][0]["id"]
        sys.dont_write_bytecode = True
        spec = importlib.util.spec_from_file_location("musica_libreria_karaoke_inv", SERVER)
        cls.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(cls.m)
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.lrc.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_invitato(self):
        _, v, _ = self.invitato("Gina", ip="203.0.113.140")

        def gina(metodo, p, corpo=None):
            st, h, b = self.da_fuori(metodo, p, corpo, biscotto=v, extra={"Origin": self.ORIGINE["Origin"]})
            return st, (json.loads(b.decode("utf-8")) if b.startswith(b"{") else b)
        st, j = gina("GET", "/api/extra/testi/" + self.id + "?lingua=en")
        self.assertEqual((st, j.get("stato"), j.get("parole_da")), (200, "ok", "stima"), j)
        st, j = gina("GET", "/api/extra/testi?titolo=Strumentale&artista=Artista%20D")
        self.assertEqual((st, j), (200, {"stato": "strumentale"}))
        self.assertEqual(gina("GET", "/api/extra/gestione/testi")[0], 403)
        self.assertEqual(gina("POST", "/api/extra/gestione/testi", {"acceso": True})[0], 403)
        self.assertIs(self.s.json("GET", "/api/extra/gestione/testi")["acceso"], False)


class _LibFinta:
    """Quanto basta di Libreria per il lavoro sui testi: brani (con _f) e percorsi."""

    def __init__(self, brani, percorsi):
        self.blocco, self.ultima, self.brani, self.percorsi = threading.Lock(), 1, brani, percorsi


class FintoMyMemoryQuota(http.server.BaseHTTPRequestHandler):
    """MyMemory finto che finisce la quota gratuita dopo «concesse» righe; ricorda le righe chieste."""
    concesse, chieste = 2, []

    def do_GET(self):
        q = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
        FintoMyMemoryQuota.chieste.append(q.get("q"))
        if len(FintoMyMemoryQuota.chieste) <= FintoMyMemoryQuota.concesse:
            d = {"responseStatus": 200, "responseData": {"translatedText": "EN: " + q.get("q", "")}}
        else:
            d = {"responseStatus": 429, "responseData": {"translatedText": "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE "
                                                                             "TRANSLATIONS FOR TODAY"}}
        b = json.dumps(d).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


class FintoModelloRange(FintoModello):
    """Hugging Face finto che sa riprendere uno scaricamento (Range: bytes=N-) e ricorda i Range chiesti."""
    range_chiesti = []

    def do_GET(self):
        FintoModello.chiesti += 1
        r = self.headers.get("Range")
        FintoModelloRange.range_chiesti.append(r)
        m = re.match(r"bytes=(\d+)-$", r or "")
        if m:
            da = int(m.group(1))
            self.send_response(206)
            self.send_header("Content-Range", "bytes %d-%d/%d" % (da, len(self.DATI) - 1, len(self.DATI)))
            self.send_header("Content-Length", str(len(self.DATI) - da))
            self.end_headers()
            self.wfile.write(self.DATI[da:])
            return
        super().do_GET()
        FintoModello.chiesti -= 1   # contata una volta sola


class FintoLrclibLento(http.server.BaseHTTPRequestHandler):
    """LRCLIB finto lento per «Lento» (ogni richiesta 2 s), subito per gli altri brani."""

    def do_GET(self):
        q = {k: v[0] for k, v in parse_qs(urlsplit(self.path).query).items()}
        if (q.get("track_name") or "").startswith("Lento"):
            time.sleep(2)
        b = b'{"code":404}'
        self.send_response(404)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def log_message(self, *a):
        pass


class TestKaraokeRevisione(unittest.TestCase):
    """Le correzioni dopo la revisione dell'unione: righe con la fine e senza parole, errori di tutto il Mac (disco,
    ffmpeg, rete) che non sono colpa del brano, traduzioni a metà, l'IA del Mac solo per Samuele, code limitate, fini
    stimate che non diventano pause, modello di Whisper (spazio, ripresa), lavori che non muoiono, Homebrew, LRCLIB
    prima per l'app che per il lavoro in sottofondo, l'anticipo dei tempi di Whisper."""

    def setUp(self):
        self.m = modulo_server("musica_libreria_revisione_%s" % self._testMethodName)
        self.d = tempfile.mkdtemp(prefix="atlante-karaoke-rev-")
        self.m.CONF["cache"] = self.d
        self.m.CONF["ia_indirizzo"] = "http://127.0.0.1:9"

    def tearDown(self):
        shutil.rmtree(self.d, ignore_errors=True)

    def prepara_testi(self, n=0, percorso=None, **scheda):
        """Un lavoro sui testi con n brani finti (file in percorso(i), schede già cercate come «scheda»)."""
        m = self.m
        brani = {"id%d" % k: {"title": "T%d" % k, "artist": "A", "_f": "F%d" % k, "added": k, "duration": 200}
                 for k in range(n)}
        m.LIB, m.TOLTI, m.CORR = _LibFinta(brani, {i: (percorso or (lambda x: "/Volumes/Non c'è/%s.mp3" % x))(i)
                                                   for i in brani}), None, None
        os.makedirs(os.path.join(self.d, "testi", "modelli"), exist_ok=True)
        with open(os.path.join(self.d, "testi", "modelli", "ggml-large-v3-turbo-q5_0.bin"), "wb") as f:
            f.write(b"lmgg")
        t = m.Testi(os.path.join(self.d, "testi"))
        t.acceso = True
        t.whisper.cli = "/usr/bin/true"
        for i, b in brani.items():
            t.schede[i] = dict(dict(v=m.TESTI_V, f=b["_f"], t=b["title"], a="A", s="trovato", q=int(time.time()), n=0,
                                    fo="lrclib", sy=True, pw=False, ri=2, it="x" * 16, li="it", al="attesa", vo="",
                                    aln=0, alq=0), **scheda)
        return t

    def lrc(self, testo):
        return self.m._testi_risposta(self.m.leggi_lrc(testo), "lrclib", True)

    # 1: una riga a tempo con la fine ma senza i tempi delle parole

    def test_01_riga_con_fine_senza_parole(self):
        m = self.m
        r = m.leggi_lrc("[00:12.00]Hello world<00:14.00>\n[00:20.00]Next line")
        self.assertTrue(m._stima_parole(r, 100))
        self.assertEqual(([w["t"] for w in r[0]["parole"]][0], r[0]["fine"]), (12.0, 14.0))
        self.assertTrue(12.0 < r[0]["parole"][1]["t"] < 14.0)
        lf = ("version: '1.0'\nmetadata:\n  instrumental: false\nlines:\n- text: Hello world\n  start_ms: 1000\n"
              "  end_ms: 2600\n  words:\n  - text: 'Hello '\n    start_ms: 1000\n  - text: world\n    start_ms: 1600\n"
              "- text: Oh yeah baby\n  start_ms: 3000\n  end_ms: 4500\n")
        r = m._testi_da_lrclib({"stato": "ok", "lyricsfile": lf, "lrc": "[00:01.00]Hello world\n[00:03.00]Oh yeah baby"})
        o = m.Testi(os.path.join(self.d, "testi"))._risposta(r, 100)
        self.assertEqual((o["righe"][1]["fine"], [w["testo"] for w in o["righe"][1]["parole"]]),
                         (4.5, ["Oh ", "yeah ", "baby"]))
        # come in allinea(): Whisper sente le prime parole ma non l'ultima
        r = self.lrc("[00:12.00]Hello my world<00:14.00>\n[00:20.00]Next line here")
        nuove = [{"t": x["t"], "f": x.get("fine"), "x": x["testo"], "p": [[None, None, w] for w in m._pezzi(x["testo"])]}
                 for x in r["righe"]]
        m.allinea_parole(nuove, [(12.1, None, "Hello"), (12.6, None, "my"), (20.1, None, "Next"), (20.5, None, "line"),
                                 (21.0, None, "here")], True)
        m.completa_tempi(nuove, 100)
        self.assertTrue(12.6 < nuove[0]["p"][2][0] < 14.0 and nuove[0]["f"] == 14.0, nuove[0])
        # e nessun testo LRC a caso fa saltare la stima o l'allineamento
        import random
        rnd = random.Random(7)
        pezzi = ["[00:%02d.%02d]" % (rnd.randint(0, 59), rnd.randint(0, 99)) for _ in range(20)] + \
                ["<00:%02d.%02d>" % (rnd.randint(0, 59), rnd.randint(0, 99)) for _ in range(20)] + \
                ["ciao ", "amore", " ", "あい", "...", "[offset:+300]", "\n", "שלום", "♪"]
        for _ in range(1500):
            x = "".join(rnd.choice(pezzi) for _ in range(rnd.randint(1, 30)))
            righe = m.leggi_lrc(x) or m.testi_semplici(x)
            m._stima_parole([dict(y) for y in righe], rnd.choice([0, 30, 200, None]))
            nuove = [{"t": y.get("t"), "f": y.get("fine"), "x": y.get("testo") or "",
                      "p": [[None, None, w] for w in m._pezzi(y.get("testo"))]} for y in m.leggi_lrc(x)]
            m.allinea_parole(nuove, sorted((round(rnd.uniform(0, 70), 2), None, rnd.choice(["ciao", "amore", "x"]))
                                           for _ in range(rnd.randint(0, 20))), True)
            m.completa_tempi(nuove, rnd.choice([0, 30, 200]))
            m._righe_app(nuove)

    # 2: gli errori di tutto il Mac non sono colpa del brano

    def test_02_disco_scollegato_pausa_per_tutti(self):
        m, t = self.m, self.prepara_testi(200)
        scritture = [0]
        scrivi = m._scrivi_json

        def conta(f, x):
            scritture[0] += f.endswith("schede.json")
            return scrivi(f, x)
        m._scrivi_json = conta
        threading.Thread(target=t._lavora_allinea, daemon=True).start()
        time.sleep(1.5)
        self.assertLessEqual(scritture[0], 2)
        self.assertEqual({(s["al"], s["aln"]) for s in t.schede.values()}, {("attesa", 0)})
        self.assertGreater(t.pausa_voce, time.time() + 60)
        self.assertIn("disco", t.stato()["whisper"]["pausa"])

    def test_03_rete_giu_non_conta(self):
        m = self.m
        f = os.path.join(self.d, "a.mp3")
        scrivi_mp3(f, "T", "A")
        t = self.prepara_testi(1, lambda i: f)

        def giu(*a, **k):
            raise m.ErroreExtra(503, "Il sito dei testi (LRCLIB) non risponde")
        m.testi_brano = giu
        t.allinea("id0", m.LIB.brani["id0"])
        self.assertEqual((t.schede["id0"]["al"], t.schede["id0"]["aln"]), ("attesa", 0))
        self.assertGreater(t.pausa_voce, time.time())

    def test_04_errori_di_fila_sono_del_mac(self):
        m = self.m
        f = os.path.join(self.d, "a.mp3")
        scrivi_mp3(f, "T", "A")
        t = self.prepara_testi(4, lambda i: f)
        m.testi_brano = lambda *a, **k: self.lrc("[00:01.00]Una riga\n[00:05.00]Altra riga")

        def rotto(*a, **k):
            raise m.ErroreTesti("ffmpeg: dyld: Library not loaded")
        m._wav16k = rotto
        for i in ("id0", "id1", "id2"):
            t.allinea(i, m.LIB.brani[i])
        self.assertEqual([t.schede[i]["aln"] for i in ("id0", "id1", "id2")], [1, 1, 0])
        self.assertEqual(t.schede["id2"]["al"], "attesa")
        self.assertGreater(t.pausa_voce, time.time())

    def test_05_riprova_azzera_gli_errori(self):
        t = self.prepara_testi(3, al="errore", aln=3, alq=int(time.time()))
        t._parti = lambda *a: None   # i lavori che riprova() fa ripartire qui non servono (e cambierebbero le schede)
        t.pausa_voce = time.time() + 3600
        t.riprova()
        self.assertEqual({(s["al"], s["aln"]) for s in t.schede.values()}, {("attesa", 0)})
        self.assertEqual(t.pausa_voce, 0)
        self.assertEqual(t.stato()["conteggi"].get("da_allineare"), 3)

    # 4: una traduzione a metà non è «pronta»

    def test_06_traduzione_a_meta(self):
        mm = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoMyMemoryQuota)
        threading.Thread(target=mm.serve_forever, daemon=True).start()
        FintoMyMemoryQuota.concesse, FintoMyMemoryQuota.chieste = 2, []
        try:
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_MYMEMORY": "http://127.0.0.1:%d" % mm.server_address[1]}):
                t = self.m.Testi(os.path.join(self.d, "testi"))
                r = {"stato": "ok", "lingua": "it", "righe": [{"t": 1, "testo": x} for x in ("uno", "due", "tre", "quattro")]}
                self.assertEqual(t.traduzione(r, "en")["stato"], "in corso")
                x = aspetta(lambda: (lambda y: y if y["stato"] != "in corso" else None)(t.traduzione(r, "en")), 10, 0.1)
                self.assertEqual(x["stato"], "non riuscita", x)
                self.assertIn("gratuite", x["motivo"])
                with open(t._file_trad(["uno", "due", "tre", "quattro"], "en"), encoding="utf-8") as f:
                    self.assertEqual(sorted(json.load(f)["righe"].values()), ["EN: due", "EN: quattro"])
                # il giorno dopo: si traducono solo le righe che mancano
                FintoMyMemoryQuota.concesse, FintoMyMemoryQuota.chieste = 99, []
                t.trad.pausa, t.errori_t = 0.0, {}
                self.assertEqual(t.traduzione(r, "en")["stato"], "in corso")
                x = aspetta(lambda: (lambda y: y if y["stato"] == "pronta" else None)(t.traduzione(r, "en")), 10, 0.1)
                self.assertEqual(x["righe"], ["EN: uno", "EN: due", "EN: tre", "EN: quattro"])
                self.assertEqual(sorted(FintoMyMemoryQuota.chieste), ["tre", "uno"])
        finally:
            mm.shutdown()

    # 5: l'IA del Mac solo per Samuele; code limitate

    def test_07_ia_del_mac_solo_per_samuele(self):
        t = self.m.Testi(os.path.join(self.d, "testi"))
        usate = []
        t.trad.ia = lambda: "llama3.2"
        t.trad._con_ia = lambda modello, righe, da, a: (usate.append("ia"), {x: "IA: " + x for x in righe})[1]
        t.trad._con_mymemory = lambda righe, da, a, *chi: (usate.append("mm"), {x: "MM: " + x for x in righe})[1]
        r = {"stato": "ok", "lingua": "it", "righe": [{"t": 1, "testo": "ciao"}]}
        t.traduzione(r, "en", {"chi": "anna", "ia": False})
        aspetta(lambda: t.traduzione(r, "en", {"chi": "anna", "ia": False})["stato"] == "pronta", 10, 0.05)
        self.assertEqual(usate, ["mm"])   # un'invitata: solo MyMemory
        r = {"stato": "ok", "lingua": "it", "righe": [{"t": 1, "testo": "buongiorno"}]}
        t.traduzione(r, "en", {"chi": "samuele", "ia": True})
        x = aspetta(lambda: (lambda y: y if y["stato"] == "pronta" else None)(
            t.traduzione(r, "en", {"chi": "samuele", "ia": True})), 10, 0.05)
        self.assertEqual((usate, x["righe"]), (["mm", "ia"], ["IA: buongiorno"]))
        # senza sapere chi è: niente IA
        self.assertEqual(t._chi(None), {"chi": "", "ia": False})

    def test_08_code_limitate(self):
        t = self.m.Testi(os.path.join(self.d, "testi"))
        t._parti = lambda *a: None   # i lavori restano in coda
        r = lambda k: {"stato": "ok", "lingua": "it", "righe": [{"t": 1, "testo": "riga %d" % k}]}   # noqa: E731
        anna, bruno = {"chi": "anna", "ia": False}, {"chi": "bruno", "ia": False}
        self.assertEqual([t.traduzione(r(k), "en", anna)["stato"] for k in range(4)], ["in corso"] * 3 + ["non riuscita"])
        self.assertIn("3 traduzioni", t.traduzione(r(3), "en", anna)["motivo"])
        self.assertEqual(t.traduzione(r(0), "en", anna)["stato"], "in corso")   # la stessa di prima: già in coda
        for k in range(10, 57):
            t.traduzione(r(k), "en", {"chi": "p%d" % k, "ia": False})
        self.assertEqual(len(t.coda_t), 50)
        x = t.traduzione(r(99), "en", bruno)
        self.assertEqual((x["stato"], len(t.coda_t)), ("non riuscita", 50))
        self.assertIn("troppe", x["motivo"])

    # 6: le fini stimate non si mandano come vere

    def test_09_fini_stimate_non_si_mandano(self):
        m = self.m
        r = m.leggi_lrc("[00:50.00]And I will always love you\n[01:00.00]I will always love you\n"
                        "[01:12.00]<01:12.00>You, <01:13.00>my darling<01:15.00>\n[01:20.00]Con la fine<01:22.00>")
        self.assertTrue(m._stima_parole(r, 200))
        self.assertEqual(["fine" in x for x in r], [False, False, True, True])   # solo quelle della fonte
        self.assertEqual(r[3]["fine"], 82.0)
        self.assertTrue(all(len(x["parole"]) > 1 for x in r))

    # 7: il modello di Whisper: spazio sul disco, ripresa, pezzi vecchi

    def test_10_modello_spazio_e_ripresa(self):
        m = self.m
        hf = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoModelloRange)
        threading.Thread(target=hf.serve_forever, daemon=True).start()
        FintoModello.chiesti, FintoModelloRange.range_chiesti = 0, []
        url = "http://127.0.0.1:%d/ggml.bin" % hf.server_address[1]
        try:
            fermo = [False]
            w = m.Whisper(os.path.join(self.d, "modelli"), lambda: fermo[0])
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_WHISPER_URL_MODELLO": url,
                                                       "ATLANTE_WHISPER_SPAZIO_MIN_GB": "1000000"}):
                with self.assertRaises(m.ErroreTesti) as e:
                    w._scarica_modello()
                self.assertIn("spazio", str(e.exception))
                self.assertEqual(FintoModello.chiesti, 0)   # con il disco pieno non si comincia nemmeno
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_WHISPER_URL_MODELLO": url,
                                                       "ATLANTE_WHISPER_SPAZIO_MIN_GB": "0"}):
                scritto = os.path.getsize
                w.fermo = lambda: os.path.exists(w.file_modello + ".part") and scritto(w.file_modello + ".part") > 0
                with self.assertRaises(m.Pausa):
                    w._scarica_modello()
                self.assertEqual(os.path.getsize(w.file_modello + ".part"), 1024 * 1024)   # in pausa il pezzo resta
                w.fermo = lambda: False
                w._scarica_modello()   # e si riprende da lì
                with open(w.file_modello, "rb") as f:
                    self.assertEqual(f.read(), FintoModello.DATI)
                self.assertEqual(FintoModelloRange.range_chiesti, [None, "bytes=1048576-"])
                self.assertFalse(os.path.exists(w.file_modello + ".part"))
        finally:
            hf.shutdown()
        # all'avvio, col lavoro spento, i pezzi vecchi del modello si buttano (acceso restano, per riprendere)
        cart = os.path.join(self.d, "testi")
        os.makedirs(os.path.join(cart, "modelli"), exist_ok=True)
        pezzo = os.path.join(cart, "modelli", "ggml-large-v3-turbo-q5_0.bin.part")
        with open(pezzo, "wb") as f:
            f.write(b"lmgg" + bytes(10))
        m._scrivi_json(os.path.join(cart, "lavoro.json"), {"acceso": True, "whisper": True})
        m.Testi(cart)
        self.assertTrue(os.path.exists(pezzo))
        m._scrivi_json(os.path.join(cart, "lavoro.json"), {"acceso": False, "whisper": True})
        m.Testi(cart)
        self.assertFalse(os.path.exists(pezzo))

    # 8: «in coda» solo se è in coda davvero; un testo cambiato a metà non diventa «fatto»

    def test_11_in_coda_davvero(self):
        m = self.m
        f = os.path.join(self.d, "a.mp3")
        scrivi_mp3(f, "T0", "A")
        t = self.prepara_testi(1, lambda i: f, al="fatto", it="vecchio" * 2)
        t._parti = lambda *a: None   # Whisper lo si fa lavorare qui sotto, non in un thread
        m.Whisper.spento = staticmethod(lambda: False)
        r = self.lrc("[00:01.00]Una riga\n[00:05.00]Altra riga")
        m.testi_brano = lambda *a, **k: r
        o = t.per_brano("id0")
        self.assertEqual(o["allineamento"], "in coda")
        self.assertEqual((t.schede["id0"]["al"], t.subito_a), ("attesa", ["id0"]))
        # il testo cambia mentre Whisper ascolta: il lavoro non vale per il testo nuovo
        m._wav16k = lambda p, dest, fermo=None: open(dest, "wb").close()

        def ascolta(wav, lingua="", prompt=""):
            t._scheda("id0", it="un altro testo..")
            return {"transcription": [{"tokens": [{"text": " Una", "t_dtw": 110, "p": 0.9}, {"text": " riga", "t_dtw": 150,
                                                                                            "p": 0.9}]}]}
        t.whisper.trascrivi = ascolta
        t.allinea("id0", m.LIB.brani["id0"])
        self.assertNotEqual(t.schede["id0"]["al"], "fatto")

    # 9: un errore inatteso non ferma i lavori per sempre

    def test_12_lavori_che_non_muoiono(self):
        t = self.prepara_testi(2)
        for s in t.schede.values():
            s["v"] = 0   # da cercare
        fatti = []

        def cerca(i, b, corr):
            if i == "id1":
                raise RuntimeError("baco")
            fatti.append(i)
            t._scheda(i, v=self.m.TESTI_V, s="nessuno", q=int(time.time()))
        t.cerca = cerca
        t._parti("cerca", t._lavora_cerca)
        self.assertTrue(aspetta(lambda: fatti == ["id0"], 5))
        self.assertIn("cerca", t.partiti)   # vivo: id1 è segnato non riuscito, id0 fatto
        self.assertEqual(t.schede["id1"]["s"], "errore")
        giri = []
        t._parti("prova", lambda: giri.append(1))
        self.assertTrue(aspetta(lambda: "prova" not in t.partiti, 5))
        t._parti("prova", lambda: giri.append(1))   # finito: si può far ripartire
        self.assertTrue(aspetta(lambda: len(giri) == 2, 5))

    # 3 e 11: Homebrew senza aggiornare il resto; occupato da un'altra installazione: si riprova presto

    def test_13_brew(self):
        m, bin_ = self.m, os.path.join(self.d, "bin")
        os.makedirs(bin_)
        brew, dest = os.path.join(bin_, "brew"), os.path.join(self.d, "installato", "whisper-cli")
        _scrivi_programma(brew, FINTO_BREW_TESTI)
        _scrivi_programma(os.path.join(self.d, "whisper-finto"), FINTO_WHISPER)
        amb = {"ATLANTE_BREW": brew, "ATLANTE_WHISPER": dest, "ATLANTE_WHISPER_INSTALLA": "1", "FINTO_DIR": self.d,
               "FINTO_WHISPER_DEST": dest, "FINTO_WHISPER_SORGENTE": os.path.join(self.d, "whisper-finto"),
               "FINTO_BREW_BLOCCATO": "1"}
        with unittest.mock.patch.dict(os.environ, amb):
            w = m.Whisper(os.path.join(self.d, "modelli"))
            self.assertFalse(w.prepara())   # un'altra installazione tiene il lucchetto di Homebrew
            self.assertIn("Homebrew", w.stato)
            self.assertLessEqual(m.WHISPER_RIPROVA - (time.time() - w.prova), 330)   # si riprova tra pochi minuti
            os.environ["FINTO_BREW_BLOCCATO"] = ""
            self.assertEqual(w._installa(), dest)
        with open(os.path.join(self.d, "brew.log"), encoding="utf-8") as f:
            env = json.loads(f.readlines()[-1])["env"]
        for k in ("HOMEBREW_NO_AUTO_UPDATE", "HOMEBREW_NO_INSTALL_UPGRADE", "HOMEBREW_NO_INSTALLED_DEPENDENTS_CHECK"):
            self.assertEqual(env.get(k), "1", k)

    # i tempi DTW di Whisper arrivano tardi: si anticipano di 0,18 s

    def test_14_anticipo_di_whisper(self):
        with unittest.mock.patch.dict(os.environ):
            os.environ.pop("ATLANTE_WHISPER_ANTICIPO", None)
            w = self.m.Whisper(os.path.join(self.d, "modelli"))
        self.assertEqual(w.anticipo, 0.18)
        j = {"transcription": [{"tokens": [{"text": " Ciao", "t_dtw": 45, "p": 0.9}, {"text": " mondo", "t_dtw": 100, "p": 0.9},
                                           {"text": " su", "t_dtw": 10, "p": 0.9}]}]}
        self.assertEqual([x[0] for x in self.m.parole_sentite(j, w.anticipo)], [0.27, 0.82, 0.0])

    # 13: l'app non aspetta dietro il lavoro su tutta la libreria

    def test_15_lrclib_prima_per_lapp(self):
        m = self.m
        web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibLento)
        threading.Thread(target=web.serve_forever, daemon=True).start()
        try:
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % web.server_address[1],
                                                       "ATLANTE_LRCLIB_INTERVALLO": "0"}):
                t = self.prepara_testi(1, s="errore", v=0)
                m.LIB.brani["id0"]["title"] = "Lento"
                sotto = threading.Thread(target=lambda: t.cerca("id0", m.LIB.brani["id0"], {}), daemon=True)
                sotto.start()   # il lavoro su tutta la libreria: /api/get e /api/search, 2 s l'una
                time.sleep(0.3)
                prima = time.time()
                self.assertEqual(m.testi_brano("Veloce", "A", "", 100), {"stato": "nessuno"})
                self.assertLess(time.time() - prima, 3.0)   # al più dietro la richiesta già partita, non tutta la ricerca
                sotto.join(10)
        finally:
            web.shutdown()


# brew finto per le prove di Homebrew: scrive le variabili HOMEBREW_* che riceve; con FINTO_BREW_BLOCCATO risponde come
# quando un'altra installazione tiene il lucchetto
FINTO_BREW_TESTI = r'''
import json, os, shutil, sys
with open(os.path.join(os.environ["FINTO_DIR"], "brew.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps({"args": sys.argv[1:], "env": {k: v for k, v in os.environ.items() if k.startswith("HOMEBREW_")}}) + "\n")
if os.environ.get("FINTO_BREW_BLOCCATO"):
    sys.stderr.write("Error: A `brew install whisper-cpp` process has already locked /opt/homebrew/Cellar/whisper-cpp.\n"
                     "Please wait for it to finish or terminate it to continue.\n")
    sys.exit(1)
if sys.argv[1:3] == ["install", "whisper-cpp"]:
    dest = os.environ["FINTO_WHISPER_DEST"]
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    shutil.copy(os.environ["FINTO_WHISPER_SORGENTE"], dest)
    os.chmod(dest, 0o755)
'''


class TestKaraokeRiavvio(unittest.TestCase):
    """Un riavvio del server (l'aggiornamento automatico: launchctl kickstart -k) a metà di Whisper: con SIGTERM il
    server ferma Whisper e pulisce i file temporanei; dopo un arresto brusco (SIGKILL) il server nuovo ferma il Whisper
    rimasto orfano prima di partire, così non ce ne sono due sullo stesso brano."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-riavvio-")
        cls.c = prepara_cartelle(cls.base)
        _scrivi_programma(os.path.join(cls.c["bin"], "ffmpeg"), FINTO_FFMPEG_TESTI)
        _scrivi_programma(os.path.join(cls.c["bin"], "whisper-cli"), FINTO_WHISPER)
        _brano_con_voce(cls.c["musica"], "Lenta.mp3", "Lenta", "Nessuno", [[1.0, "una"]], lento=True)
        cls.modello = os.path.join(cls.base, "ggml-finto.bin")
        with open(cls.modello, "wb") as f:
            f.write(b"lmgg")
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        threading.Thread(target=cls.lrc.serve_forever, daemon=True).start()
        cls.ambiente = {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1],
                        "ATLANTE_WHISPER": os.path.join(cls.c["bin"], "whisper-cli"),
                        "ATLANTE_WHISPER_FILE_MODELLO": cls.modello}
        cls.s = None

    @classmethod
    def tearDownClass(cls):
        if cls.s:
            cls.s.ferma()
        cls.lrc.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def avvia(self):
        with unittest.mock.patch.dict(os.environ, self.ambiente):
            type(self).s = Server(self.base, self.c).avvia()
        aspetta(lambda: len(self.s.json("GET", "/api/musica/catalogo").get("brani") or []) == 1, 30)

    def pid(self, diverso_da=None):
        f = os.path.join(self.c["finto"], "whisper-lento.pid")

        def letto():
            try:
                with open(f) as x:
                    p = int(x.read() or 0)
            except (OSError, ValueError):
                return None
            return p if p and p != diverso_da and _vivo(p) else None
        p = aspetta(letto, 30, 0.1)
        self.assertTrue(p, self.s.leggi_log()[-3000:])
        return p

    def temporanei(self):
        d = os.path.join(self.c["cache"], "testi", "tmp")
        return sorted(os.listdir(d)) if os.path.isdir(d) else []

    def test_1_sigterm_ferma_whisper(self):
        self.avvia()
        _accendi(self.s)
        p = self.pid()
        self.assertTrue(self.temporanei())   # il WAV del brano sta in <cache>/testi/tmp
        self.s.ferma()   # SIGTERM, come launchctl kickstart -k
        self.assertTrue(aspetta(lambda: not _vivo(p), 10, 0.1), "Whisper è sopravvissuto al server")
        self.assertEqual(self.temporanei(), [])
        type(self).s = None

    def test_2_orfano_dopo_un_arresto_brusco(self):
        self.avvia()   # il lavoro è rimasto acceso: Whisper riparte da solo
        p = self.pid()
        self.s.p.kill()   # SIGKILL: il server non fa in tempo a fermare niente
        self.s.p.wait()
        self.s.log.close()
        time.sleep(0.5)
        self.assertTrue(_vivo(p))   # l'orfano c'è
        self.avvia()
        self.assertTrue(aspetta(lambda: not _vivo(p), 10, 0.1), "l'orfano è ancora vivo")
        q = self.pid(diverso_da=p)   # e il server nuovo ha il suo, uno solo
        self.assertNotEqual(q, p)
        self.s.json("POST", "/api/extra/gestione/testi", {"acceso": False})
        self.assertTrue(aspetta(lambda: not _vivo(q), 10, 0.1))


# ----- testi e karaoke: la revisione di sicurezza del 28/10 (su LRCLIB chiunque può pubblicare un testo) -----

class FintoLrclibCattivo(http.server.BaseHTTPRequestHandler):
    """LRCLIB (e MyMemory) finto per le prove di sicurezza: «modo» dice come risponde: «lento» (ogni richiesta «pausa»
    secondi, poi 404), «rimando» (302 verso /altrove), «gocce» (le intestazioni subito, poi un byte ogni 0,2 s: ogni
    lettura arriva in tempo, la risposta intera mai), «surrogati» (un testo con dei surrogati soli, \\ud800, nel JSON).
    Ricorda le richieste ricevute (percorso, parametri)."""
    modo, pausa, richieste = "", 0.0, []

    def manda(self, codice, b):
        self.send_response(codice)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        FintoLrclibCattivo.richieste.append((u.path, q))
        modo = FintoLrclibCattivo.modo
        if u.path == "/altrove":
            return self.manda(200, json.dumps({"id": 1, "trackName": "x", "artistName": "y", "duration": 100,
                                               "syncedLyrics": "[00:01.00]Da un altro sito", "responseStatus": 200,
                                               "responseData": {"translatedText": "Da un altro sito"}}).encode())
        if modo == "rimando":
            self.send_response(302)
            self.send_header("Location", "/altrove")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if modo == "gocce":
            self.send_response(200)
            self.send_header("Content-Length", "100000")
            self.end_headers()
            try:
                for _ in range(300):
                    self.wfile.write(b" ")
                    self.wfile.flush()
                    time.sleep(0.2)
            except OSError:
                pass
            return
        if modo == "lento":
            time.sleep(FintoLrclibCattivo.pausa)
        if modo == "surrogati" and u.path == "/api/get":
            v = {"id": 7, "trackName": q.get("track_name"), "artistName": q.get("artist_name"), "duration": 200.0,
                 "instrumental": False, "plainLyrics": "Ciao \ud800 mondo\nseconda",
                 "syncedLyrics": "[00:01.00]Ciao \ud800 mondo\n[00:03.00]seconda \udfff"}
            return self.manda(200, json.dumps(v).encode())   # json.dumps scrive \ud800: JSON valido, Unicode no
        self.manda(404, b'{"code":404,"name":"TrackNotFound"}')

    def log_message(self, *a):
        pass


class FintoModelloStrano(http.server.BaseHTTPRequestHandler):
    """Hugging Face finto per le prove del modello: «modo» = «senza lunghezza» (nessun Content-Length: la fine la dice
    la connessione che si chiude), «rimando» (302 verso un altro indirizzo sul Mac stesso, in http), «fuori» (302
    verso un sito che non è Hugging Face); ricorda i percorsi chiesti."""
    protocol_version = "HTTP/1.0"
    modo, chiesti = "", []
    DATI = b"lmgg" + bytes(1024 * 1024 + 100)

    def do_GET(self):
        FintoModelloStrano.chiesti.append(self.path)
        if self.path == "/altro.bin":
            self.send_response(200)
            self.send_header("Content-Length", str(len(self.DATI)))
            self.end_headers()
            self.wfile.write(self.DATI)
            return
        if FintoModelloStrano.modo in ("rimando", "fuori"):
            self.send_response(302)
            self.send_header("Location", "http://127.0.0.1:%d/altro.bin" % self.server.server_address[1]
                             if FintoModelloStrano.modo == "rimando" else "https://example.com/ggml.bin")
            self.end_headers()
            return
        self.send_response(200)   # «senza lunghezza»
        self.end_headers()
        self.wfile.write(self.DATI)

    def log_message(self, *a):
        pass


# come li puliva il server prima della correzione (lineare adesso, ma con lo stesso risultato)
TITOLI_DI_PRIMA = {
    'FE!N (feat. Playboi Carti)':
        ['fen',
         'fe n',
         'FE!N (',
         'FE!N',
         'FE!N (feat. Playboi Carti)',
         'FE!N (feat. Playboi Carti)',
         False,
         ['FE!N (feat. Playboi Carti)', 'FE!N (feat. Playboi Carti)']],
    ' - A - B':
        ['ab', 'a b', '- A - B', '- A - B', '- A - B', ' - A - B', False, ['- A', 'B']],
    'Song  -  Remastered 2011':
        ['song',
         'song remastered 2011',
         'Song  -  Remastered 2011',
         'Song',
         'Song - Remastered 2011',
         'Song  -  Remastered 2011',
         False,
         ['Song', 'Remastered 2011']],
    'Title [Official Video] (Live)':
        ['title',
         'title official video live',
         'Title [Official Video] (Live)',
         'Title (Live)',
         'Title [Official Video] (Live)',
         'Title (Live)',
         False,
         ['Title [Official Video] (Live)', 'Title (Live)']],
    'Kings & Queens':
        ['kingsandqueens',
         'kings',
         'Kings',
         'Kings & Queens',
         'Kings',
         'Kings & Queens',
         False,
         ['Kings & Queens', 'Kings & Queens']],
    'Altra versione (Live)':
        ['altraversione',
         'altra versione live',
         'Altra versione (Live)',
         'Altra versione (Live)',
         'Altra versione (Live)',
         'Altra versione (Live)',
         False,
         ['Altra versione (Live)', 'Altra versione (Live)']],
    'A  feat.  B':
        ['a', 'a', 'A', 'A', 'A', 'A  feat.  B', False, ['A  feat.  B', 'A  feat.  B']],
    'Sfera Ebbasta, Shiva':
        ['sferaebbastashiva',
         'sfera ebbasta',
         'Sfera Ebbasta',
         'Sfera Ebbasta, Shiva',
         'Sfera Ebbasta',
         'Sfera Ebbasta, Shiva',
         False,
         ['Sfera Ebbasta, Shiva', 'Sfera Ebbasta, Shiva']],
    'Rosé & Bruno Mars':
        ['roseandbrunomars',
         'rose',
         'Rosé',
         'Rosé & Bruno Mars',
         'Rosé',
         'Rosé & Bruno Mars',
         False,
         ['Rosé & Bruno Mars', 'Rosé & Bruno Mars']],
    'Brano (con X) - 2009 Remaster':
        ['brano',
         'brano con',
         'Brano (con',
         'Brano',
         'Brano (con X) - 2009 Remaster',
         'Brano (con X) - 2009 Remaster',
         False,
         ['Brano (con X)', '2009 Remaster']],
    'Ciao\n- radio edit':
        ['ciao',
         'ciao radio edit',
         'Ciao\n- radio edit',
         'Ciao',
         'Ciao - radio edit',
         'Ciao\n- radio edit',
         True,
         ['Ciao\n- radio edit', 'Ciao\n- radio edit']],
    'Song (Clean)':
        ['song',
         'song clean',
         'Song (Clean)',
         'Song (Clean)',
         'Song (Clean)',
         'Song (Clean)',
         True,
         ['Song (Clean)', 'Song (Clean)']],
    'Song - Radio Edit':
        ['song',
         'song radio edit',
         'Song - Radio Edit',
         'Song',
         'Song - Radio Edit',
         'Song - Radio Edit',
         True,
         ['Song', 'Radio Edit']],
    'Clean Bandit':
        ['cleanbandit',
         'clean bandit',
         'Clean Bandit',
         'Clean Bandit',
         'Clean Bandit',
         'Clean Bandit',
         False,
         ['Clean Bandit', 'Clean Bandit']],
    '  spazi  ai  lati  ':
        ['spaziailati',
         'spazi ai lati',
         'spazi  ai  lati',
         'spazi ai lati',
         'spazi ai lati',
         '  spazi  ai  lati  ',
         False,
         ['spazi  ai  lati', 'spazi  ai  lati']],
    'X ft. Y & Z':
        ['x', 'y', 'Y', 'X', 'X', 'X ft. Y & Z', False, ['X ft. Y & Z', 'X ft. Y & Z']],
    'Artist x Other':
        ['artistxother',
         'artist',
         'Artist',
         'Artist x Other',
         'Artist',
         'Artist x Other',
         False,
         ['Artist x Other', 'Artist x Other']],
    'A / B; C':
        ['abc', 'a', 'A', 'A / B; C', 'A', 'A / B; C', False, ['A / B; C', 'A / B; C']],
    'Tutto [HD] {bonus}':
        ['tutto',
         'tutto hd bonus',
         'Tutto [HD] {bonus}',
         'Tutto {bonus}',
         'Tutto [HD] {bonus}',
         'Tutto {bonus}',
         False,
         ['Tutto [HD] {bonus}', 'Tutto {bonus}']],
    'Canale - Topic':
        ['canale',
         'canale topic',
         'Canale - Topic',
         'Canale - Topic',
         'Canale - Topic',
         'Canale - Topic',
         False,
         ['Canale', 'Topic']],
    'Canale VEVO':
        ['canalevevo',
         'canale vevo',
         'Canale VEVO',
         'Canale VEVO',
         'Canale VEVO',
         'Canale VEVO',
         False,
         ['Canale', 'Canale VEVO']],
    'Title - feat. Someone':
        ['title',
         'title',
         'Title -',
         'Title -',
         'Title -',
         'Title - feat. Someone',
         False,
         ['Title', 'feat. Someone']],
    'Live - Wembley':
        ['live',
         'live wembley',
         'Live - Wembley',
         'Live - Wembley',
         'Live - Wembley',
         'Live - Wembley',
         False,
         ['Live', 'Wembley']],
    '':
        ['', '', '', '', '', '', False, ['', '']],
    'Solo':
        ['solo', 'solo', 'Solo', 'Solo', 'Solo', 'Solo', False, ['Solo', 'Solo']],
}


class TestTestiSicurezza(unittest.TestCase):
    """La revisione di sicurezza del karaoke (28/10). Un testo pubblicato su LRCLIB (lo può fare chiunque) non deve
    fermare il server (espressioni regolari che diventano lentissime con tanti spazi), né riempire il disco interno, né
    far cadere la risposta (caratteri impossibili); i siti dei testi e delle traduzioni non possono rimandare altrove
    né tenere ferma una richiesta; il modello di Whisper si controlla; un server che si ferma non accende programmi
    nuovi; le traduzioni gratuite di MyMemory non le finisce un invitato."""

    def setUp(self):
        self.m = modulo_server("musica_libreria_testi_sic_%s" % self._testMethodName)
        self.d = tempfile.mkdtemp(prefix="atlante-testi-sic-")
        self.m.CONF["cache"] = self.d
        self.m.CONF["ia_indirizzo"] = "http://127.0.0.1:9"   # l'IA del Mac (Ollama) mai, nelle prove
        self.m.TRAD_INTERVALLO = 0.0   # MyMemory finto: senza la pausa tra una riga e l'altra
        self.web = None

    def tearDown(self):
        if self.web:
            self.web.shutdown()
            self.web.server_close()
        shutil.rmtree(self.d, ignore_errors=True)

    def finto(self, gestore, modo=""):
        """Un sito finto sul Mac (http://127.0.0.1:porta)."""
        gestore.modo = modo
        if hasattr(gestore, "richieste"):
            gestore.richieste = []
        if hasattr(gestore, "chiesti"):
            gestore.chiesti = []
        self.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), gestore)
        self.web.handle_error = lambda *a: None   # il Mac che chiude a metà (apposta) non è un errore da stampare
        threading.Thread(target=self.web.serve_forever, daemon=True).start()
        return "http://127.0.0.1:%d" % self.web.server_address[1]

    def presto(self, f, *a, limite=0.5):
        """f(*a) e quanto ci ha messo: deve restare sotto «limite» secondi."""
        prima = time.time()
        r = f(*a)
        durata = time.time() - prima
        self.assertLess(durata, limite, "%s: %.2f s" % (getattr(f, "__name__", f), durata))
        return r

    # 1. espressioni regolari lente (ReDoS): una riga con 200 000 spazi si legge in meno di mezzo secondo

    def test_01_redos_lyricsfile(self):
        m = self.m
        v = self.presto(m._yaml_valore, "la" + " " * 200000 + "la")
        self.assertEqual((v[:2], v[-2:], len(v)), ("la", "la", 200004))
        self.assertEqual(m._yaml_valore("ciao  \t# un commento"), "ciao")
        self.assertEqual(m._yaml_valore("'a # b'  # c"), "a # b")
        self.assertEqual(m._yaml_valore("a#b"), "a#b")   # senza spazio prima non è un commento
        lf = "lines:\n- text: la" + " " * 200000 + "la\n  start_ms: 1000\n- text: ok # nota\n  start_ms: 2000\n"
        r = self.presto(m.leggi_lyricsfile, lf)
        self.assertEqual([(x["t"], x["testo"][:2]) for x in r], [(1.0, "la"), (2.0, "ok")])
        self.assertEqual(r[1]["testo"], "ok")
        self.assertLessEqual(len(r[0]["testo"]), m.TESTI_MAX_RIGA)   # una riga lunghissima si tronca

    def test_02_redos_titoli(self):
        """Pulizia dei titoli (testi, classifiche, ricerca su YouTube): lineare anche con tanti spazi o trattini, e con
        i titoli normali uguale a prima."""
        m = self.m
        n = 200000
        cattivi = ["a" + " " * n + "b", "a" + "\t " * (n // 2) + "b", "-" * n, " -" * (n // 2), ", " * (n // 2),
                   " feat" * (n // 5), "(" + "a" * n, " x" * (n // 2)]
        for f in (m._cl_titolo, m._cl_principale, m._titolo_pulito, m._primo_artista, lambda s: m.RUMORE.sub("", s),
                  lambda s: m.CENSURATA.search(s), lambda s: m._da_titolo_video(s, s)):
            prima = time.time()
            for s in cattivi:
                f(s)
            self.assertLess(time.time() - prima, 2.0, getattr(f, "__name__", f))
        for s, atteso in TITOLI_DI_PRIMA.items():
            self.assertEqual([m._cl_titolo(s), m._cl_principale(s), m._cl_principale_testo(s), m._titolo_pulito(s),
                              m._primo_artista(s), m.RUMORE.sub("", s), bool(m.CENSURATA.search(s)),
                              list(m._da_titolo_video(s, s))], atteso, s)
        # trackName e artistName di LRCLIB lunghissimi: si confrontano solo i primi 300 caratteri
        v = {"trackName": "Canzone" + " " * n + "(", "artistName": "Anna" + " " * n + "x"}
        self.assertFalse(self.presto(m._lrclib_stesso, v, "Altra", "Anna"))
        self.assertTrue(m._lrclib_stesso({"trackName": "Canzone (Live)", "artistName": "Anna feat. X"}, "Canzone", "Anna"))

    def test_03_redos_dal_sito(self):
        """Il caso della revisione: api/extra/testi?titolo=… con un Lyricsfile ostile da LRCLIB. Le due richieste
        finiscono subito, gli altri fili del server intanto lavorano, e la seconda volta il testo non si rilegge."""
        m = self.m
        lf = ("version: '1.0'\nlines:\n- text: la" + " " * 200000 + "la\n  start_ms: 1000\n  end_ms: 3000\n  words:\n"
              "  - text: la\n    start_ms: 1000\n  - text: ' la'\n    start_ms: 2000\n")
        voce = {"id": 1, "trackName": "Evil", "artistName": "X", "albumName": "", "duration": 200, "instrumental": False,
                "hasWordSync": True, "plainLyrics": "la la", "syncedLyrics": "[00:01.00] la la", "lyricsfile": lf}
        chiamate, letture = [], [0]
        m._lrclib_chiedi = lambda percorso, *a, **k: (chiamate.append(percorso), voce if percorso == "/api/get" else [])[1]
        leggi = m.leggi_lyricsfile

        def conta(x):
            letture[0] += 1
            return leggi(x)
        m.leggi_lyricsfile = conta
        t = m.Testi(os.path.join(self.d, "testi"))
        giri, fine = [0], [False]

        def gira():
            while not fine[0]:
                giri[0] += 1
                time.sleep(0.01)
        th = threading.Thread(target=gira, daemon=True)
        th.start()
        try:
            for _ in range(2):
                giri[0] = 0
                o = self.presto(t.per_dati, "Evil", "X", "", 200.0)
                self.assertEqual((o["stato"], o["parole"], [w["t"] for w in o["righe"][0]["parole"]]), ("ok", True, [1.0, 2.0]))
        finally:
            fine[0] = True
            th.join()
        self.assertEqual((chiamate, letture[0]), (["/api/get"], 1))   # la seconda volta né LRCLIB né la lettura

    def test_04_limiti_dei_testi(self):
        m = self.m
        grande = "x" * (m.TESTI_MAX_TESTO + 10)
        rec = m._lrclib_voce({"id": 1, "duration": 100, "syncedLyrics": "[00:01.00]" + grande, "plainLyrics": grande,
                              "hasWordSync": True, "lyricsfile": grande}, 100)
        self.assertEqual(rec, {"stato": "nessuno"})   # testi oltre 256 KB: non sono un testo
        rec = m._lrclib_voce({"id": 1, "duration": 100, "syncedLyrics": "[00:01.00]Uno", "plainLyrics": grande,
                              "hasWordSync": True, "lyricsfile": grande}, 100)
        self.assertEqual((rec["lrc"], "lyricsfile" in rec, rec["semplice"]), ("[00:01.00]Uno", False, "Uno"))
        r = m.leggi_lrc("[00:01.00]" + "parola " * 2000)
        self.assertLessEqual(len(r[0]["testo"]), m.TESTI_MAX_RIGA)
        self.assertLessEqual(len(m.testi_semplici("parola " * 2000)[0]["testo"]), m.TESTI_MAX_RIGA)
        # tante righe e tanti tempi: si legge in fretta e le righe hanno un limite
        r = self.presto(m.leggi_lrc, "[00:01.00]a\n" * 40000, limite=1.0)
        self.assertLessEqual(len(r), m.TESTI_RIGHE_MAX)
        r = self.presto(m.leggi_lrc, ("[00:01.00]" * 150 + "a b c\n") * 1500, limite=1.5)
        self.assertLessEqual(len(r), m.TESTI_RIGHE_MAX)
        self.assertLessEqual(sum(len(x.get("parole") or []) for x in r), m.TESTI_PAROLE_MAX)
        r = m.leggi_lrc("".join("[%02d:%02d.00]riga %d\n" % (k // 60, k % 60, k) for k in range(3000)))
        self.presto(m._stima_parole, r, 3600, limite=1.5)   # nessun calcolo che cresce col quadrato delle righe
        interne = [{"t": float(k), "f": None, "x": "", "p": []} for k in range(30000)] + \
                  [{"t": 30000.0, "f": None, "x": "fine", "p": []}]
        self.presto(m.completa_tempi, interne, None, limite=1.0)
        self.presto(m.allinea_parole, [dict(x) for x in interne], [(1.0, None, "fine")], True, limite=1.0)

    # 2. un invitato non ferma il server: il turno di LRCLIB passa prima a Samuele

    def test_05_turno_samuele_prima(self):
        m, ordine = self.m, []

        def prendi(p, nome):
            with m._TESTI_TURNO.turno(p):
                ordine.append(nome)
        with m._TESTI_TURNO.turno(1):
            fili = []
            for p, nome in ((1, "ospite"), (2, "sottofondo"), (0, "samuele")):
                fili.append(threading.Thread(target=prendi, args=(p, nome), daemon=True))
                fili[-1].start()
                time.sleep(0.15)
        for f in fili:
            f.join(5)
        self.assertEqual(ordine, ["samuele", "ospite", "sottofondo"])

    def test_06_durata_e_permessi(self):
        m = self.m
        self.assertEqual([m._durata_testi(x) for x in ("", "0", "-5", "0.2", "200.4", "99999", "inf", "nan")],
                         [0, 0, 0, 1, 200.4, 3600, 0, 0])
        # gli invitati: una ricerca nuova alla volta, e al più TESTI_OSPITE_ORA all'ora
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_TESTI_OSPITE_ORA": "3"}):
            ospite = {"chi": "gina", "ia": False}
            for _ in range(3):
                m._testi_permesso(ospite, in_corso=0)
            with self.assertRaises(m.ErroreExtra) as e:
                m._testi_permesso(ospite, in_corso=0)
            self.assertEqual(e.exception.codice, 429)
            self.assertIn("riprova", e.exception.testo)
            with self.assertRaises(m.ErroreExtra) as e:
                m._testi_permesso({"chi": "ugo", "ia": False}, in_corso=1)   # ne ha già una in corso
            self.assertEqual(e.exception.codice, 429)
            for _ in range(10):
                m._testi_permesso({"chi": "samuele", "ia": True}, in_corso=0)   # Samuele no

    # 3. la cache dei testi non riempie il disco interno

    def test_07_cache_limitata(self):
        m = self.m
        cart = os.path.join(self.d, "testi")
        os.makedirs(cart)
        risposta = {"v": {"stato": "ok", "lrc": "[00:01.00]Riga", "semplice": "Riga " * 150}}
        m._lrclib_cerca = lambda *a, **k: dict(risposta["v"])
        m.TESTI_CACHE_MAX = 30000
        file = lambda k: os.path.join(cart, k + ".json")   # noqa: E731
        for k in range(60):
            m._testi_lrclib_cerca(file("%024x" % k), "%024x" % k, "T%d" % k, "A", "", 100, False)
            if k == 5:
                vecchio = os.path.getmtime(file("%024x" % 0))
                os.utime(file("%024x" % 0), (vecchio - 9e5, vecchio - 9e5))
        tot = sum(os.path.getsize(os.path.join(cart, n)) for n in os.listdir(cart))
        self.assertLessEqual(tot, 30000)
        self.assertTrue(os.path.exists(file("%024x" % 59)))   # i più recenti restano
        self.assertFalse(os.path.exists(file("%024x" % 0)))   # i più vecchi no
        # una risposta oltre 256 KB: si dà ma non si tiene
        risposta["v"] = {"stato": "ok", "lrc": "[00:01.00]" + "x" * 150000, "semplice": "y" * 150000}
        r = m._testi_lrclib_cerca(file("a" * 24), "a" * 24, "Grande", "A", "", 100, False)
        self.assertEqual(r["stato"], "ok")
        self.assertFalse(os.path.exists(file("a" * 24)))
        # poco spazio sul disco: niente cache
        risposta["v"] = {"stato": "nessuno"}
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_TESTI_SPAZIO_MIN_GB": "1000000000"}):
            m._testi_lrclib_cerca(file("b" * 24), "b" * 24, "Poco spazio", "A", "", 100, False)
        self.assertFalse(os.path.exists(file("b" * 24)))

    def test_08_lucchetti_ed_errori_che_non_crescono(self):
        m = self.m
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB_INTERVALLO": "0"}):
            m._lrclib_chiedi = lambda *a, **k: None   # 404 ogni volta
            prima = len(m._TESTI_CHIAVI)
            for k in range(300):
                m.testi_brano("t%d" % k, "a", "", float(k))
            self.assertEqual(len(m._TESTI_CHIAVI), prima)

            def giu(*a, **k):
                raise m.ErroreExtra(503, "Il sito dei testi (LRCLIB) non risponde")
            m._lrclib_chiedi = giu
            for k in range(m.TESTI_ERRORI_MAX + 200):
                with self.assertRaises(m.ErroreExtra):
                    m.testi_brano("e%d" % k, "a", "", 100)
            self.assertLessEqual(len(m._TESTI_ERRORI), m.TESTI_ERRORI_MAX)

    # 4. MyMemory: un tetto al giorno per ogni invitato, una parte tenuta per Samuele, al più tot righe per brano

    def test_09_mymemory_a_testa(self):
        m = self.m
        url = self.finto(FintoMyMemory)
        FintoMyMemory.richieste = []
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_MYMEMORY": url, "ATLANTE_CONTATTO": ""}):
            tr = m.Traduttore()
            righe = ["riga numero %02d del testo, abbastanza lunga da contare" % k for k in range(40)]
            out, _, motivo = tr.traduci(righe, "it", "en", False, "anna")
            fatte = sum(1 for x in out if x)
            caratteri = sum(len(q["q"]) for q in FintoMyMemory.richieste)
            self.assertTrue(0 < fatte < 40, fatte)
            self.assertLessEqual(caratteri, m.TRAD_QUOTA * m.TRAD_OSPITE)
            self.assertIn("oggi", motivo)
            # gli invitati insieme non vanno oltre la loro parte; per Samuele ne resta
            for k in range(10):
                try:
                    tr.traduci(["%s %d" % (x, k) for x in righe], "it", "en", False, "ospite%d" % k)
                except m.ErroreTesti as e:   # la parte degli invitati è finita: niente da tradurre
                    self.assertIn("oggi", str(e))
            ospiti = sum(len(q["q"]) for q in FintoMyMemory.richieste)
            self.assertLessEqual(ospiti, m.TRAD_QUOTA * (1 - m.TRAD_RISERVA))
            n = len(FintoMyMemory.richieste)
            out, _, _ = tr.traduci(["Buongiorno a tutti"], "it", "en", True, "samuele")
            self.assertEqual(out, ["EN: Buongiorno a tutti"])
            self.assertEqual(len(FintoMyMemory.richieste), n + 1)
            # un testo lunghissimo: al più TRAD_RIGHE_MAX righe per brano
            FintoMyMemory.richieste = []
            tr2 = m.Traduttore()
            tr2.traduci(["r%d" % k for k in range(m.TRAD_RIGHE_MAX + 50)], "it", "en", True, "samuele")
            self.assertEqual(len(FintoMyMemory.richieste), m.TRAD_RIGHE_MAX)

    # 5. niente rimandi verso altri siti; un tempo massimo per tutta la risposta

    def test_10_lrclib_senza_rimandi(self):
        m = self.m
        url = self.finto(FintoLrclibCattivo, "rimando")
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": url, "ATLANTE_LRCLIB_INTERVALLO": "0"}):
            with self.assertRaises(m.ErroreExtra) as e:
                m._lrclib_chiedi("/api/get", {"track_name": "x"})
            self.assertEqual(e.exception.codice, 503)
        self.assertNotIn("/altrove", [p for p, _ in FintoLrclibCattivo.richieste])
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_MYMEMORY": url}):
            tr = m.Traduttore()
            with self.assertRaises(m.ErroreTesti):
                tr.traduci(["ciao"], "it", "en", True, "samuele")
        self.assertNotIn("/altrove", [p for p, _ in FintoLrclibCattivo.richieste])

    def test_11_tempo_massimo(self):
        m = self.m
        url = self.finto(FintoLrclibCattivo, "gocce")
        m.TESTI_TEMPO_MAX = 1.5
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": url, "ATLANTE_LRCLIB_INTERVALLO": "0"}):
            prima = time.time()
            with self.assertRaises(m.ErroreExtra):
                m._lrclib_chiedi("/api/get", {"track_name": "x"}, riprova=False)
            self.assertLess(time.time() - prima, 3.0)
        m.TRAD_TEMPO_MAX = 1.5
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_MYMEMORY": url}):
            prima = time.time()
            with self.assertRaises(m.ErroreTesti):
                m.Traduttore().traduci(["ciao"], "it", "en", True, "samuele")
            self.assertLess(time.time() - prima, 3.0)

    def test_12_hugging_face(self):
        m = self.m
        for u in ("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-x.bin", "https://hf.co/x",
                  "https://cdn-lfs.hf.co/repos/x", "https://cas-bridge.xethub.hf.co/x", "https://cdn-lfs-us-1.huggingface.co/x"):
            self.assertTrue(m._hf_permesso(u), u)
        for u in ("http://huggingface.co/x", "https://huggingface.co.esempio.com/x", "https://falsohuggingface.co/x",
                  "https://127.0.0.1/x", "https://example.com/x", "ftp://huggingface.co/x", "https://hf.co.evil/x"):
            self.assertFalse(m._hf_permesso(u), u)
        for modo in ("rimando", "fuori"):   # un rimando fuori da Hugging Face (o in http) non si segue
            url = self.finto(FintoModelloStrano, modo)
            w = m.Whisper(os.path.join(self.d, "modelli-" + modo))
            with unittest.mock.patch.dict(os.environ, {"ATLANTE_WHISPER_URL_MODELLO": url + "/ggml.bin",
                                                       "ATLANTE_WHISPER_SPAZIO_MIN_GB": "0"}):
                with self.assertRaises(m.ErroreTesti):
                    w._scarica_modello()
            self.assertEqual(FintoModelloStrano.chiesti, ["/ggml.bin"], modo)
            self.assertFalse(os.path.exists(w.file_modello))
            self.web.shutdown()
            self.web.server_close()
            self.web = None

    # 6. il modello di Whisper: lunghezza dichiarata, al più il doppio del previsto, impronta SHA-256

    def test_13_modello_controllato(self):
        m = self.m
        url = self.finto(FintoModelloStrano, "senza lunghezza")
        amb = {"ATLANTE_WHISPER_URL_MODELLO": url + "/ggml.bin", "ATLANTE_WHISPER_SPAZIO_MIN_GB": "0"}
        w = m.Whisper(os.path.join(self.d, "modelli"))
        with unittest.mock.patch.dict(os.environ, amb):
            with self.assertRaises(m.ErroreTesti) as e:
                w._scarica_modello()
            self.assertIn("quanto pesa", str(e.exception))
            self.assertFalse(os.path.exists(w.file_modello))
        self.web.shutdown()
        self.web.server_close()
        url = self.finto(FintoModello)
        FintoModello.chiesti = 0
        amb["ATLANTE_WHISPER_URL_MODELLO"] = url + "/ggml.bin"
        with unittest.mock.patch.dict(os.environ, amb):
            m.WHISPER_MB = 0.25   # il doppio: mezzo MB, meno del modello finto
            with self.assertRaises(m.ErroreTesti) as e:
                w._scarica_modello()
            self.assertIn("troppo grande", str(e.exception))
            self.assertFalse(os.path.exists(w.file_modello))
            m.WHISPER_MB = 600
            w._scarica_modello()
        with open(w.file_modello + ".sha256", encoding="utf-8") as f:
            self.assertEqual(f.read().strip(), _hashlib.sha256(FintoModello.DATI).hexdigest())
        # il modello cambia sul disco dopo lo scaricamento: Whisper non lo usa
        cli = os.path.join(self.d, "whisper-cli")
        _scrivi_programma(cli, FINTO_WHISPER)
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_WHISPER": cli, "FINTO_DIR": self.d}):
            self.assertTrue(w.prepara())
            with open(w.file_modello, "r+b") as f:
                f.seek(100)
                f.write(b"diverso")
            w.prova = 0.0
            self.assertFalse(w.prepara())
            self.assertIn("cambiato", w.stato)
            self.assertFalse(os.path.exists(w.file_modello))   # si riscarica, la prossima volta

    # 7. il server che si ferma non accende programmi nuovi

    def test_14_spegnimento(self):
        m = self.m
        with unittest.mock.patch.dict(os.environ):
            os.environ.pop("ATLANTE_WHISPER", None)
            t = m.Testi(os.path.join(self.d, "testi"))
            t.acceso = t.con_whisper = True
            self.assertFalse(t.fermo_voce())
            m._ferma_figli()   # quello che fa SIGTERM per primo
            self.assertTrue(t.fermo_voce())
        segno = os.path.join(self.d, "partito")
        with self.assertRaises(m.Pausa):
            m._esegui_piano(["/usr/bin/touch", segno], 5)
        self.assertFalse(os.path.exists(segno))

    # 8. testi con caratteri impossibili: la risposta non cade

    def test_15_caratteri_impossibili(self):
        m = self.m
        self.assertEqual(m.leggi_lyricsfile('lines:\n- text: "\\U00110000 ok"\n  start_ms: 0\n'),
                         [{"t": 0.0, "testo": "� ok"}])
        self.assertEqual(m._yaml_valore('"\\ud83d\\ude00 \\ud800"'), "\U0001F600 �")
        rotto = m.leggi_lyricsfile

        def esplode(x):
            raise RecursionError("Lyricsfile che fa cadere la lettura")
        m.leggi_lyricsfile = esplode
        r = m._testi_da_lrclib({"stato": "ok", "lyricsfile": "lines: x", "lrc": "[00:01.00]Dal testo a tempo"})
        self.assertEqual((r["sincronizzato"], r["righe"]), (True, [{"t": 1.0, "testo": "Dal testo a tempo"}]))
        m.leggi_lyricsfile = rotto
        url = self.finto(FintoLrclibCattivo, "surrogati")
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": url, "ATLANTE_LRCLIB_INTERVALLO": "0"}):
            t = m.Testi(os.path.join(self.d, "testi"))
            o = t.per_dati("Surrogati", "Anna", "", 200)
            self.assertEqual([x["testo"] for x in o["righe"]], ["Ciao � mondo", "seconda �"])
            self.assertTrue([n for n in os.listdir(os.path.join(self.d, "testi")) if n.endswith(".json")])
            n = len(FintoLrclibCattivo.richieste)
            self.assertEqual(t.per_dati("Surrogati", "Anna", "", 200), o)   # dalla cache
            self.assertEqual(len(FintoLrclibCattivo.richieste), n)

    # 9. piccole difese: il .lrc accanto, i gruppi di processi, ffmpeg, i brani lunghissimi, il registro di Homebrew

    def test_16_lrc_accanto(self):
        m = self.m
        brano = os.path.join(self.d, "Brano.mp3")
        scrivi_mp3(brano, "Brano", "Anna")
        altrove = os.path.join(self.d, "segreto.txt")
        with open(altrove, "w") as f:
            f.write("[00:01.00]Non sono un testo")
        os.symlink(altrove, os.path.join(self.d, "Brano.lrc"))
        self.assertEqual(m._testo_lrc_accanto(brano), "")   # un collegamento: non si segue
        os.unlink(os.path.join(self.d, "Brano.lrc"))
        os.mkfifo(os.path.join(self.d, "Brano.lrc"))   # non un file: non si resta fermi ad aspettarlo
        esito = []
        th = threading.Thread(target=lambda: esito.append(m._testo_lrc_accanto(brano)), daemon=True)
        th.start()
        th.join(3)
        self.assertEqual(esito, [""])
        os.unlink(os.path.join(self.d, "Brano.lrc"))
        with open(os.path.join(self.d, "Brano.lrc"), "w", encoding="utf-8") as f:
            f.write("[00:02.00]Questo sì")
        self.assertEqual(m._testo_lrc_accanto(brano), "[00:02.00]Questo sì")

    def test_17_gruppo_di_processi(self):
        m = self.m
        p = subprocess.Popen(["/bin/sh", "-c", "sleep 30 & exit 0"], start_new_session=True)
        p.wait()   # il primo è finito; nel suo gruppo resta «sleep»
        try:
            self.assertTrue(m._vivo_processo(p.pid))
        finally:
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except OSError:
                pass
        self.assertTrue(aspetta(lambda: not m._vivo_processo(p.pid), 5))

    def test_18_ffmpeg_e_brani_lunghi(self):
        m = self.m
        chiamate = []

        def piano(args, tempo, fermo=None, log=None, ambiente=None, priorita=None):
            chiamate.append(args)
            with open(args[-1], "wb") as f:
                f.write(bytes(2000))
            return 0, b"", b""
        m._esegui_piano = piano
        m._programma = lambda nome: "/usr/bin/ffmpeg-finto"
        m._wav16k(os.path.join(self.d, "a.mp3"), os.path.join(self.d, "a.wav"))
        a = chiamate[0]
        self.assertEqual(a[a.index("-protocol_whitelist") + 1], "file")
        self.assertLess(a.index("-protocol_whitelist"), a.index("-i"))
        self.assertLessEqual(float(a[a.index("-t") + 1]), m.WHISPER_DURATA_MAX + 60)
        # oltre 20 minuti Whisper non ascolta il brano
        t = m.Testi(os.path.join(self.d, "testi"))
        r = m._testi_risposta(m.leggi_lrc("[00:01.00]Una riga\n[00:05.00]Altra riga"), "lrclib", True)
        t._segna("lungo", {"_f": "F1", "duration": 1500}, "Lungo", "A", r)
        t._segna("breve", {"_f": "F2", "duration": 200}, "Breve", "A", r)
        self.assertEqual((t.schede["lungo"]["al"], t.schede["breve"]["al"]), ("non riuscito", "attesa"))
        self.assertIn("20 minuti", t.schede["lungo"]["ale"])

    def test_19_registro_di_homebrew(self):
        m = self.m
        bin_ = os.path.join(self.d, "bin")
        os.makedirs(bin_)
        brew, dest = os.path.join(bin_, "brew"), os.path.join(self.d, "installato", "whisper-cli")
        _scrivi_programma(brew, FINTO_BREW_TESTI)
        _scrivi_programma(os.path.join(self.d, "whisper-finto"), FINTO_WHISPER)
        w = m.Whisper(os.path.join(self.d, "modelli"))
        os.makedirs(w.dir)
        with open(os.path.join(w.dir, "installa.log"), "wb") as f:
            f.write(b"vecchio\n" * 400000)   # 3 MB di installazioni di prima
        with unittest.mock.patch.dict(os.environ, {
                "ATLANTE_BREW": brew, "ATLANTE_WHISPER": dest, "ATLANTE_WHISPER_INSTALLA": "1", "FINTO_DIR": self.d,
                "FINTO_WHISPER_DEST": dest, "FINTO_WHISPER_SORGENTE": os.path.join(self.d, "whisper-finto"),
                "FINTO_BREW_BLOCCATO": ""}):
            self.assertEqual(w._installa(), dest)
        self.assertLessEqual(os.path.getsize(os.path.join(w.dir, "installa.log")), m.WHISPER_LOG_MAX)


class TestTestiOspiti(AiutiAccesso, unittest.TestCase):
    """Sul server vero, con un invitato vero: chi chiede tanti testi di brani che il Mac non ha (api/extra/testi?titolo=…)
    non tiene fermi i posti del server. Una ricerca nuova alla volta a testa (le altre: 429 subito), al più
    ATLANTE_TESTI_OSPITE_ORA all'ora; dopo ATLANTE_TESTI_ATTESA secondi la risposta è «in arrivo» e l'app richiede.
    Samuele intanto viene servito."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-testi-ospiti-")
        cls.c = prepara_cartelle(cls.base)
        _brano_con_voce(cls.c["musica"], "A.mp3", "Canzone", "Artista A", [])
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibCattivo)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        FintoLrclibCattivo.modo, FintoLrclibCattivo.pausa, FintoLrclibCattivo.richieste = "lento", 1.5, []
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"], ambiente={
            "ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.web.server_address[1], "ATLANTE_RICHIESTE_MAX": "6",
            "ATLANTE_TESTI_ATTESA": "1", "ATLANTE_TESTI_OSPITE_ORA": "4", "no_proxy": "127.0.0.1,localhost"}).avvia()
        cls.m = carica_modulo("musica_libreria_testi_ospiti")
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cls.ospite = None

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.base, ignore_errors=True)

    def gigi(self, percorso):
        if TestTestiOspiti.ospite is None:
            TestTestiOspiti.ospite = self.invitato("Gigi", ip="203.0.113.210")[1]
        st, _, b = self.da_fuori("GET", percorso, ip="203.0.113.210", biscotto=TestTestiOspiti.ospite)
        return st, (json.loads(b.decode("utf-8")) if b.startswith(b"{") else b)

    def test_1_tante_richieste_insieme(self):
        self.gigi("/api/extra/io")
        esiti = {}

        def chiedi(k):
            prima = time.time()
            st, j = self.gigi("/api/extra/testi?titolo=flood%d&artista=x&durata=200" % k)
            esiti[k] = (st, j.get("stato") if isinstance(j, dict) else None, time.time() - prima)
        fili = [threading.Thread(target=chiedi, args=(k,), daemon=True) for k in range(10)]
        for f in fili:
            f.start()
        time.sleep(0.3)
        prima = time.time()
        st, _, _ = richiesta(self.s.porta, "GET", "/api/musica/catalogo")
        self.assertEqual(st, 200)
        self.assertLess(time.time() - prima, 1.0)   # Samuele intanto entra subito
        for f in fili:
            f.join(20)
        stati = sorted(x[0] for x in esiti.values())
        self.assertEqual(stati, [200] + [429] * 9, esiti)
        self.assertLess(max(x[2] for x in esiti.values()), 3.0, esiti)   # nessuno resta appeso a LRCLIB
        self.assertIn(next(x[1] for x in esiti.values() if x[0] == 200), ("in arrivo", "nessuno"))
        # l'app richiede: alla fine la risposta c'è (qui LRCLIB non ha il brano)
        k = next(k for k, x in esiti.items() if x[0] == 200)
        j = aspetta(lambda: (lambda r: r[1] if r[0] == 200 and r[1].get("stato") != "in arrivo" else None)(
            self.gigi("/api/extra/testi?titolo=flood%d&artista=x&durata=200" % k)), 15, 0.5)
        self.assertEqual(j, {"stato": "nessuno"})

    def test_2_durata_tra_uno_e_un_ora(self):
        FintoLrclibCattivo.pausa = 0.0
        for durata, attesa in (("99999", "3600"), ("0.3", "1")):
            j = self.s.json("GET", "/api/extra/testi?titolo=Durata%s&artista=Sam&durata=%s" % (durata, durata))
            self.assertIn(j["stato"], ("nessuno", "in arrivo"))
            q = aspetta(lambda: [x[1] for x in FintoLrclibCattivo.richieste if x[1].get("track_name") == "Durata" + durata], 5)
            self.assertEqual(q[0].get("duration"), attesa)

    def test_3_al_piu_tot_all_ora(self):
        FintoLrclibCattivo.pausa = 0.0
        visti = []
        for k in range(6):
            st, j = self.gigi("/api/extra/testi?titolo=ora%d&artista=x" % k)
            visti.append(st)
            if st == 200:
                aspetta(lambda: self.gigi("/api/extra/testi?titolo=ora%d&artista=x" % k)[1].get("stato") != "in arrivo", 5)
        self.assertIn(429, visti)
        st, j = self.gigi("/api/extra/testi?titolo=ora%d&artista=x" % (visti.index(429) + 1))
        self.assertEqual(st, 429)
        self.assertIn("riprova", j["errore"])
        self.assertEqual(self.gigi("/api/extra/testi?titolo=ora0&artista=x")[0], 200)   # dalla cache: sempre
        # Samuele no: le sue ricerche non hanno un tetto
        for k in range(6):
            self.assertEqual(self.s.get("/api/extra/testi?titolo=sam%d&artista=x" % k)[0], 200)


# ----- sicurezza (28/10): rotte degli invitati, link per yt-dlp, nomi permessi, dispositivi, tentativi, risorse -----

SAMUELE_TS = {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com", "X-Forwarded-Proto": "https",
              "Host": "mac.esempio.ts.net:8448", "X-Forwarded-Host": "mac.esempio.ts.net:8448"}   # l'iPhone di Samuele
CASA_TS = dict(SAMUELE_TS, **{"X-Forwarded-For": "100.64.0.30", "Tailscale-User-Login": "anna@example.com"})   # un altro login


def senza_host(porta, percorso):
    """GET senza l'intestazione Host (HTTP/1.1 la vuole: un browser la manda sempre)."""
    c = http.client.HTTPConnection("127.0.0.1", porta, timeout=10)
    try:
        c.putrequest("GET", percorso, skip_host=True, skip_accept_encoding=True)
        c.endheaders()
        r = c.getresponse()
        return r.status, r.headers, r.read()
    finally:
        c.close()


class TestSicurezza(AiutiAccesso, unittest.TestCase):
    """Sul server vero, con un invitato vero: le rotte degli invitati controllate su quello che il server esegue davvero,
    i link per yt-dlp solo verso Internet (e per gli invitati solo YouTube), il Mac che è Samuele solo con il suo nome,
    i soli nomi (Host) di Atlante, lo stato dei dispositivi pulito e la rete di casa separata da Samuele."""

    ORIGINE_JSON = {"Origin": "https://mac.esempio.ts.net:10000"}
    NEGATO = "Non disponibile per gli invitati"

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-sicurezza-")
        cls.c = prepara_cartelle(cls.base)
        with open(os.path.join(cls.c["musica"], "Artista - Brano.mp3"), "wb") as f:
            f.write(mp3_finto("Brano", "Artista"))
        # con ATLANTE_PROPRIETARI: dalla rete Tailscale solo quel login è Samuele, gli altri sono «casa»
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000", "--spazio-min-gb", "0"],
                       ambiente={"ATLANTE_PROPRIETARI": "samuele@example.com", "ATLANTE_HOST_OK": "musica.casa.example",
                                 "ATLANTE_ASCOLTO": None}).avvia()
        cls.m = carica_modulo("musica_libreria_sicurezza")
        cls.pers = cls.m.Persone(os.path.join(cls.c["cache"], "persone.json"))
        cls.ospite = None

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def ugo(self):
        """Un invitato (lo stesso per tutte le prove): (persona, biscotto)."""
        if TestSicurezza.ospite is None:
            pid, v, _ = self.invitato("Ugo", ip="203.0.113.201")
            TestSicurezza.ospite = (pid, v)
        return TestSicurezza.ospite

    def da_ugo(self, metodo, percorso, corpo=None):
        if corpo is None and metodo == "POST":
            corpo = {}
        st, h, b = self.da_fuori(metodo, percorso, corpo, biscotto=self.ugo()[1], extra=self.ORIGINE_JSON)
        try:
            j = json.loads(b.decode("utf-8")) if b else None
        except ValueError:
            j = None
        return st, j

    def lavori_ytdlp(self, nome, tempo=20):
        f = os.path.join(self.c["finto"], "ytdlp-%s.json" % nome)
        self.assertTrue(aspetta(lambda: os.path.exists(f), tempo), "yt-dlp non è partito per " + nome)
        with open(f) as fh:
            return json.load(fh)["args"]

    # tutte le rotte di api/extra/ (come le divide il server) e se un invitato le può usare
    ROTTE = (
        # di Samuele e della rete di casa
        ("GET", "stato", False), ("GET", "proxy?url=https%3A%2F%2Fexample.com%2F", False), ("GET", "video", False),
        ("POST", "video", False), ("GET", "video/file/abc", False), ("POST", "video/abc/annulla", False),
        ("GET", "film", False), ("GET", "film/file/x.mp4", False), ("GET", "voci", False), ("GET", "audiolibro", False),
        ("POST", "audiolibro", False), ("GET", "audiolibro/file/abc/0", False), ("DELETE", "audiolibro/abc", False),
        ("GET", "ia", False), ("POST", "ia", False), ("GET", "dispositivo", False), ("GET", "playlist", False),
        ("GET", "gestione/persone", False), ("POST", "gestione/persone", False), ("GET", "gestione/controllo", False),
        ("GET", "gestione/rete", False), ("GET", "gestione/testi", False), ("GET", "gestione/idee", False),
        ("GET", "gestione/classifiche", False), ("GET", "interfaccia/bozza", False), ("POST", "interfaccia/bozza", False),
        ("POST", "interfaccia/pubblica", False), ("GET", "interfaccia/versioni", False),
        ("POST", "interfaccia/versioni/1/ripristina", False), ("GET", "sconosciuta", False),
        # una rotta degli invitati, ma con un altro metodo
        ("DELETE", "io", False), ("POST", "classifiche", False), ("GET", "musica/abc/annulla", False),
        ("PUT", "interfaccia/personale", False), ("POST", "testi", False), ("DELETE", "dispositivi", False),
        ("GET", "chat/dispositivi", False), ("DELETE", "chiamate", False),
        # degli invitati
        ("GET", "io", True), ("GET", "inviti", True), ("POST", "inviti", True), ("GET", "idee", True), ("POST", "idee", True),
        ("GET", "classifiche", True), ("GET", "clip", True), ("GET", "clip/abc", True), ("GET", "clip/file/abc.mp4", True),
        ("GET", "dispositivi", True), ("POST", "dispositivi/telefono-ugo-01/stato", True),
        ("GET", "dispositivi/telefono-ugo-01/comandi?attesa=0", True), ("POST", "dispositivi/telefono-ugo-01/comando", True),
        ("GET", "musica", True), ("POST", "musica", True), ("GET", "musica/cerca?q=%20", True),
        ("GET", "musica/ascolta/corto", True), ("POST", "musica/abc/annulla", True), ("GET", "caricamenti", True),
        ("POST", "caricamenti", True), ("GET", "caricamenti/0123456789abcdef", True),
        ("PUT", "caricamenti/0123456789abcdef?da=0", True), ("DELETE", "caricamenti/0123456789abcdef", True),
        ("GET", "caricamenti/0123456789abcdef/file", True), ("GET", "interfaccia", True), ("GET", "interfaccia/base", True),
        ("POST", "interfaccia/personale", True), ("GET", "ascoltati", True), ("POST", "ascoltati", True),
        ("POST", "ascoltati/condividi", True), ("GET", "ascoltati/anche/0123456789abcdef", True),
        ("DELETE", "ascoltati", True), ("GET", "tematiche", True), ("GET", "tematiche/ritmi", True),
        ("GET", "tematiche/nessuna", True), ("POST", "tematiche/condivise", True),
        ("DELETE", "tematiche/condivise/abc", True), ("GET", "testi", True), ("GET", "testi/abc", True),
        ("GET", "chiavi", True), ("POST", "chiavi", True), ("GET", "posizione", True), ("POST", "posizione", True),
        ("POST", "posizione/0123456789abcdef", True), ("DELETE", "posizione/0123456789abcdef", True),
        ("GET", "chat/stato", True), ("GET", "chat/persone", True), ("GET", "chat/conversazioni", True),
        ("POST", "chat/conversazioni", True), ("GET", "chat/messaggi?disp=x&attesa=0", True), ("POST", "chat/messaggi", True),
        ("GET", "chat/avvisi?disp=x", True), ("POST", "chat/dispositivi", True), ("POST", "chat/blocchi", True),
        ("DELETE", "chat/blocchi/x", True), ("POST", "chat/push", True), ("DELETE", "chat/push/x", True),
        ("GET", "chat/allegati/x/0", True), ("POST", "chat/conversazioni/x/letto", True),
        ("DELETE", "chat/conversazioni/x/membri/y", True), ("GET", "chiamate/persone", True), ("GET", "chiamate/ice", True),
        ("GET", "chiamate/attendi?attesa=0", True), ("POST", "chiamate", True), ("POST", "chiamate/abc/chiudi", True),
    )

    @staticmethod
    def forme(r):
        """La stessa rotta scritta in tanti modi: un altro prefisso, barre doppie, un secondo api/extra/ dentro una rotta
        degli invitati (chat accetta fino a 4 pezzi), anche con le barre codificate (%2F)."""
        p, _, q = r.partition("?")
        q = "?" + q if q else ""
        return ["/api/extra/" + r, "/musica/api/extra/" + r, "/api/extra//" + r, "/api/extra/chat/api/extra/" + r,
                "/api/extra/chat%2Fapi%2Fextra%2F" + p.replace("/", "%2F") + q, "/api/extra/chat//api/extra/" + r,
                "/api/extra/chat/api%2Fextra/" + r, "/api/extra/tematiche/x/api/extra/" + r, "/x/chat.html/api/extra/" + r,
                "/api/extra/chat/x/api/extra/" + r]

    def test_1_rotte_degli_invitati(self):
        for metodo, r, permessa in self.ROTTE:
            if permessa:
                st, j = self.da_ugo(metodo, "/api/extra/" + r)
                self.assertNotIn(st, (401, 421), (metodo, r, j))
                self.assertFalse(st == 403 and (j or {}).get("errore") == self.NEGATO, (metodo, r, j))
                # la stessa rotta dietro un secondo api/extra/: per un invitato niente
                st, j = self.da_ugo(metodo, "/api/extra/chat/api/extra/" + r)
                self.assertEqual((st, (j or {}).get("errore")), (403, self.NEGATO), (metodo, "chat/api/extra/" + r))
                continue
            for p in self.forme(r):
                st, j = self.da_ugo(metodo, p)
                self.assertEqual((st, (j or {}).get("errore")), (403, self.NEGATO), (metodo, p, j))
        # anche per Samuele un indirizzo con due api/extra/ non è una rotta: si legge il primo, e lì non c'è
        for p in ("/api/extra/chat/api/extra/stato", "/api/extra/chat%2Fapi%2Fextra%2Fstato", "/api/extra/chat/x/api/extra/io"):
            self.assertEqual(richiesta(self.s.porta, "GET", p)[0], 404, p)
        self.assertEqual(richiesta(self.s.porta, "GET", "/musica/api/extra/stato")[0], 200)   # un prefisso solo va bene

    def test_2_link_per_yt_dlp(self):
        porta = self.s.porta
        # un invitato scarica solo da YouTube e YouTube Music: niente Mac, niente rete di casa, niente altri siti
        for url in ("http://127.0.0.1:%d/api/extra/film/file/x.mp4" % porta, "http://localhost:%d/" % porta,
                    "https://example.com/brano", "https://youtube.com.example.com/watch?v=Abcdefghijk",
                    "http://[::1]:%d/api/extra/stato" % porta, "http://100.64.0.10:8790/"):
            st, j = self.da_ugo("POST", "/api/extra/musica", {"url": url})
            self.assertEqual(st, 403, (url, j))
        st, j = self.da_ugo("POST", "/api/extra/musica", {"url": "https://www.youtube.com/watch?v=Invitato001&list=PLx"})
        self.assertEqual(st, 200, j)
        lavori = {x["id"]: x for x in self.da_ugo("GET", "/api/extra/musica")[1]["lavori"]}
        self.assertEqual(lavori[j["id"]]["url"], "https://music.youtube.com/watch?v=Invitato001")   # l'indirizzo lo fa il Mac
        self.assertIn("--max-filesize", self.lavori_ytdlp("watch?v=Invitato001"))
        # Samuele: qualsiasi sito pubblico, mai il Mac, la rete di casa, Tailscale o un nome che non esiste
        for url in ("http://127.0.0.1:%d/api/extra/film/file/x.mp4" % porta, "http://localhost/x", "http://[::1]/x",
                    "http://10.0.0.2/x", "http://192.168.1.1/x", "http://169.254.169.254/latest/meta-data/",
                    "http://100.64.0.10/x", "http://[fd7a:115c:a1e0::1]/x", "http://0.0.0.0:%d/" % porta,
                    "http://[::ffff:127.0.0.1]:%d/" % porta, "http://nonesiste.invalid/x"):
            for rotta in ("musica", "video"):
                st, h, b = richiesta(porta, "POST", "/api/extra/" + rotta, {"url": url})
                self.assertIn(st, (400, 403), (rotta, url, b[:200]))
        self.assertNotIn("film/file", json.dumps(self.s.json("GET", "/api/extra/musica")) +
                         json.dumps(self.s.json("GET", "/api/extra/video")))
        # i link buoni partono, con un limite alla grandezza del file
        self.s.json("POST", "/api/extra/video", {"url": "https://example.com/v/grande1"})
        self.assertIn("--max-filesize", self.lavori_ytdlp("grande1"))
        self.s.json("POST", "/api/extra/musica", {"url": "https://example.com/m/grande2"})
        self.assertIn("--max-filesize", self.lavori_ytdlp("grande2"))
        # e passano dal proxy del Mac che ricontrolla ogni connessione (rimandi, nomi risolti di nuovo); YouTube no
        for nome in ("grande1", "grande2"):
            a = self.lavori_ytdlp(nome)
            self.assertIn("--proxy", a, nome)
            self.assertRegex(a[a.index("--proxy") + 1], r"^http://127\.0\.0\.1:\d+$")
        self.assertNotIn("--proxy", self.lavori_ytdlp("watch?v=Invitato001"))
        # a un invitato l'errore di yt-dlp non arriva così com'è (con un link qualsiasi diceva cosa c'era dietro)
        st, j = self.da_ugo("POST", "/api/extra/musica", {"id": "errore00001"})
        self.assertEqual(st, 200, j)
        jid = j["id"]
        l = aspetta(lambda: (lambda x: x if x and x["stato"] in ("fatto", "errore") else None)(
            {x["id"]: x for x in self.da_ugo("GET", "/api/extra/musica")[1]["lavori"]}.get(jid)), 30)
        self.assertEqual(l["stato"], "errore", l)
        self.assertTrue(l["errore"], l)
        self.assertNotIn("[youtube]", l["errore"])
        self.assertNotIn("Video non disponibile", l["errore"])

    def test_3_il_mac_e_samuele_solo_con_il_suo_nome(self):
        porta = self.s.porta
        for host in ("127.0.0.1:%d" % porta, "localhost:%d" % porta, "[::1]:%d" % porta, "LOCALHOST"):
            st, h, b = richiesta(porta, "GET", "/api/extra/io", intest={"Host": host})
            self.assertEqual((st, json.loads(b.decode("utf-8"))["ruolo"]), (200, "proprietario"), host)
            # nessun biscotto nuovo: un programma del Mac mandato a leggere qui (yt-dlp) non lo porta via
            self.assertIsNone(self.biscotto(h), host)
        # il nome dell'app (o uno permesso) senza tailscale serve davanti non è Samuele: è la rete di casa
        for host in ("mac.esempio.ts.net:10000", "musica.casa.example"):
            st, h, b = richiesta(porta, "GET", "/api/extra/io", intest={"Host": host})
            self.assertEqual((st, json.loads(b.decode("utf-8"))["ruolo"]), (200, "casa"), host)
            self.assertIsNone(self.biscotto(h), host)
            self.assertEqual(richiesta(porta, "GET", "/api/extra/gestione/persone", intest={"Host": host})[0], 403, host)
        # Samuele dalla rete Tailscale (tailscale serve davanti) resta Samuele, con il suo biscotto
        st, h, b = richiesta(porta, "GET", "/api/extra/io", intest=SAMUELE_TS)
        self.assertEqual((st, json.loads(b.decode("utf-8"))["ruolo"]), (200, "proprietario"))
        self.assertIsNotNone(self.biscotto(h))

    def test_4_solo_i_nomi_di_atlante(self):
        porta = self.s.porta
        # un altro sito che fa puntare il suo nome al Mac (DNS rebinding): il browser manda il nome di quel sito
        for host in ("evil.example", "evil.example:%d" % porta, "127.0.0.1.nip.io:%d" % porta, "localhost.evil.example",
                     "mac.esempio.ts.net.evil.example", "100.64.0.10:%d" % porta, "altro-mac.tailabcd.ts.net",
                     # la porta solo in cifre
                     "localhost:abc", "localhost:", "127.0.0.1:99999", "[::1]:x", "127.0.0.1:80:80"):
            for metodo, p in (("GET", "/"), ("GET", "/api/extra/io"), ("GET", "/api/musica/catalogo"), ("GET", "/accesso"),
                              ("POST", "/api/extra/idee"), ("GET", "/x/prova.html")):
                st, h, b = richiesta(porta, metodo, p, {"testo": "x"} if metodo == "POST" else None, intest={"Host": host})
                self.assertEqual(st, 421, (host, metodo, p, b[:200]))
        # anche dietro tailscale serve, se il nome non è quello del Mac nella rete Tailscale
        self.assertEqual(richiesta(porta, "GET", "/api/extra/io", intest=dict(
            SAMUELE_TS, **{"Host": "evil.example", "X-Forwarded-Host": "mac.esempio.ts.net"}))[0], 421)
        # e un altro nome *.ts.net: solo il nome del Mac (--pubblico, --indirizzo, ATLANTE_HOST_OK o quello che dice
        # tailscale), non qualsiasi nome della rete Tailscale
        for nome in ("altro-mac.tailabcd.ts.net", "altro-mac.tailabcd.ts.net:8448", "mac.esempio.ts.net.altro.ts.net"):
            self.assertEqual(richiesta(porta, "GET", "/api/extra/io", intest=dict(
                SAMUELE_TS, **{"Host": nome, "X-Forwarded-Host": nome}))[0], 421, nome)
        self.assertEqual(senza_host(porta, "/api/extra/io")[0], 421)
        # i nomi di Atlante: il Mac stesso, --pubblico, ATLANTE_HOST_OK, il nome del Mac nella rete Tailscale
        for intest in ({"Host": "127.0.0.1:%d" % porta}, {"Host": "LOCALHOST:1234"}, {"Host": "[::1]"},
                       {"Host": "localhost."}, FUNNEL, {"Host": "musica.casa.example:8790"}, SAMUELE_TS,
                       dict(SAMUELE_TS, **{"Host": "mac-mini.tail1234.ts.net:8448", "X-Forwarded-Host": "mac-mini.tail1234.ts.net:8448"}),
                       dict(SAMUELE_TS, **{"Host": "mac-mini.tail1234.ts.net", "X-Forwarded-Host": "mac-mini.tail1234.ts.net"})):
            st, h, b = richiesta(porta, "GET", "/api/extra/classifiche", intest=intest)
            self.assertNotEqual(st, 421, intest)
        # e se nessuno sceglie dove ascoltare, il server ascolta solo sul Mac stesso
        self.assertIn("Atlante Musica su http://127.0.0.1:%d/" % porta, self.s.leggi_log())

    def test_5_dispositivi_e_rete_di_casa(self):
        porta = self.s.porta
        mac = "mac-samuele-0001"
        brutto = {"sid": "abc", "titolo": "<img src=x onerror=alert(1)>", "artista": 5, "album": "A" * 5000,
                  "copertina": "javascript:alert(document.cookie)", "durata": "lunga", "altro": "x"}
        self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"nome": "Mac", "tipo": "mac",
                                                                      "stato": {"brano": brutto, "suona": True}})

        def dispositivi(intest=None):
            st, h, b = richiesta(porta, "GET", "/api/extra/dispositivi", intest=intest)
            self.assertEqual(st, 200, b[:200])
            return {x["id"]: x for x in json.loads(b.decode("utf-8"))["dispositivi"]}
        b = dispositivi(SAMUELE_TS)[mac]["stato"]["brano"]
        self.assertEqual(b["copertina"], "")
        self.assertEqual((b["artista"], b["durata"], len(b["album"]) <= 300), ("", 0, True))
        self.assertIsInstance(b["titolo"], str)   # il testo resta: lo protegge l'app quando lo mostra
        self.assertNotIn("altro", b)
        # anche un indirizzo che non si legge (parentesi quadre aperte): copertina vuota, non un errore 500
        for cop in ("data:text/html,<script>x</script>", "vbscript:x", " javascript:x", "JaVaScRiPt:x",
                    "https://x.example/a b.jpg", 'https://x.example/"onerror=x', "api/musica/copertina/x.jpg", ["x"],
                    "http://[::1", "https://[::1/x"):
            self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"nome": "Mac", "stato": {"brano": {"copertina": cop}}})
            self.assertEqual(dispositivi()[mac]["stato"]["brano"]["copertina"], "", cop)
        for cop in ("https://i.ytimg.com/vi/x/hq720.jpg", "http://esempio.it/c.jpg", "blob:https://mac.esempio.ts.net/0a1b"):
            self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"nome": "Mac", "stato": {"brano": {"copertina": cop}}})
            self.assertEqual(dispositivi()[mac]["stato"]["brano"]["copertina"], cop)
        self.s.json("POST", "/api/extra/dispositivi/%s/stato" % mac, {"stato": {"brano": "testo"}}, codice=400)
        # la rete di casa (qui: un altro login della rete Tailscale) ha i suoi dispositivi, non quelli di Samuele
        self.assertEqual(dispositivi(CASA_TS), {})
        st, h, b = richiesta(porta, "POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "pause"}, intest=CASA_TS)
        self.assertEqual(st, 404, b[:200])
        st, h, b = richiesta(porta, "POST", "/api/extra/dispositivi/tv-di-casa-0001/stato", {"nome": "TV", "stato": {}},
                             intest=CASA_TS)
        self.assertEqual(st, 200, b[:200])
        self.assertEqual(list(dispositivi(CASA_TS)), ["tv-di-casa-0001"])
        self.assertNotIn("tv-di-casa-0001", dispositivi(SAMUELE_TS))
        # il telecomando tra i dispositivi di Samuele (iPhone con Tailscale → Mac) funziona come prima
        st, h, b = richiesta(porta, "POST", "/api/extra/dispositivi/%s/comando" % mac, {"azione": "pause"}, intest=SAMUELE_TS)
        self.assertEqual(st, 200, b[:200])
        self.assertEqual(self.s.json("GET", "/api/extra/dispositivi/%s/comandi?attesa=0" % mac)["comandi"], [{"azione": "pause"}])
        # e dalla rete di casa lo strato personale dell'interfaccia di Samuele non si cambia
        st, h, b = richiesta(porta, "POST", "/api/extra/interfaccia/personale", {"modifiche": {}}, intest=CASA_TS)
        self.assertEqual(st, 403, b[:200])
        self.s.json("POST", "/api/extra/interfaccia/personale", {"modifiche": {}})

    def test_6_ascolti_solo_recenti(self):
        g = self.m._asc_giorno
        b = aspetta(lambda: next((x["id"] for x in self.s.json("GET", "/api/musica/catalogo")["brani"]
                                  if x["title"] == "Brano"), None))
        self.assertTrue(b)
        st, j = self.da_ugo("POST", "/api/extra/ascoltati", {"ascolti": [{"brano": b, "giorno": g(2)}, {"brano": b, "giorno": g(3)},
                                                                         {"brano": b, "giorno": g(300)}]})
        self.assertEqual((st, j), (200, {"contati": 1, "scartati": 2}))


class TestPostiConti(unittest.TestCase):
    """I conti dei posti, senza server: un quarto di RICHIESTE_MAX sempre per Samuele, quelli del Mac a parte, chi non è
    entrato al più 8 (2 per indirizzo), ogni invitato al più 16; le attese lunghe al più 6 per dispositivo e 12 per
    invitato; e chi non è Samuele né il Mac sta nei tre quarti dei fili (anche con ATLANTE_RICHIESTE_MAX=512)."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_posti_conti")

    def test_richieste(self):
        p = self.m.Posti(64, 512)
        prendi = lambda tipo, chiave: p.prendi(tipo, chiave, 0.05)   # noqa: E731
        self.assertEqual([prendi("anonimo", "ip:1") for _ in range(3)], [True, True, False])   # 2 per indirizzo
        self.assertEqual([prendi("anonimo", "ip:%d" % i) for i in range(2, 9)], [True] * 6 + [False])   # 8 in tutto
        self.assertEqual([prendi("persona", "o:anna") for _ in range(17)], [True] * 16 + [False])   # 16 per invitato
        for i in range(24):   # gli altri arrivano a 48 posti: poi solo Samuele
            self.assertTrue(prendi("persona", "casa:%d" % i))
        self.assertFalse(prendi("persona", "o:bruno"))
        self.assertEqual([prendi("samuele", "p") for _ in range(17)], [True] * 16 + [False])
        self.assertEqual([prendi("mac", "mac") for _ in range(9)], [True] * 8 + [False])   # il Mac: i suoi
        p.lascia("persona", "o:anna")
        self.assertTrue(prendi("persona", "o:bruno"))    # il posto di Anna va a un altro (gli altri al più 48)
        self.assertFalse(prendi("persona", "o:carla"))
        p.lascia("samuele", "p")
        self.assertFalse(prendi("persona", "o:carla"))   # quello di Samuele resta suo
        self.assertTrue(prendi("samuele", "p"))
        # chi aspetta un posto lo prende appena se ne libera uno
        esito = []
        f = threading.Thread(target=lambda: esito.append(p.prendi("persona", "o:carla", 3)))
        f.start()
        time.sleep(0.2)
        self.assertEqual(esito, [])
        p.lascia("persona", "casa:0")
        f.join(3)
        self.assertEqual(esito, [True])

    def test_attese_lunghe(self):
        m = self.m
        p = m.Posti(64, 512)
        self.assertEqual([p.prendi_attesa("persona", "o:anna", "d:1") for _ in range(7)], [True] * 6 + [False])
        self.assertEqual([p.prendi_attesa("persona", "o:anna", "d:2") for _ in range(7)], [True] * 6 + [False])
        self.assertFalse(p.prendi_attesa("persona", "o:anna", "d:3"))   # 12 per invitato
        p.lascia_attesa("persona", "o:anna", "d:1")
        self.assertTrue(p.prendi_attesa("persona", "o:anna", "d:3"))
        # Samuele: 6 per dispositivo, ma niente tetto per persona né quello di tutti
        for d in range(30):
            self.assertTrue(p.prendi_attesa("samuele", "p", "d:s%d" % d))
        with unittest.mock.patch.object(m, "ATTESE_MAX", 12):
            self.assertFalse(p.prendi_attesa("persona", "o:bruno", "d:b"))   # le 12 di Anna sono già il tetto di tutti
            self.assertTrue(p.prendi_attesa("samuele", "p", "d:s99"))
        # i programmi del Mac (e l'app aperta sul Mac stesso: tutto da 127.0.0.1) non hanno tetti
        self.assertTrue(all(p.prendi_attesa("mac", "mac", "ip:127.0.0.1") for _ in range(20)))

    def test_fili_per_samuele(self):
        m = self.m
        for massimo in (8, 64, 512, 4096):
            p = m.Posti(massimo, 512)
            self.assertLessEqual(p.altri + m.CODA_ALTRI + m.ATTESE_MAX, 512 * 3 // 4, massimo)
            self.assertGreaterEqual(p.massimo - p.altri, max(1, massimo // 4), massimo)


class ProvaTentativi(AiutiAccesso):
    """Un server con la password per Internet, per le prove dei tentativi sbagliati."""

    PW = "password delle prove"

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-tentativi-")
        cls.c = prepara_cartelle(cls.base)
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"]).avvia()
        cls.pers = carica_modulo("musica_libreria_tentativi").Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def setUp(self):
        try:
            with open(os.path.join(self.c["cache"], "accesso.json")) as f:
                pronta = "hash" in json.load(f)
        except OSError:
            pronta = False
        if not pronta:
            self.assertEqual(self.imposta(self.PW)[0], 0)

    def entra_quando_tocca(self, pw, ip):
        """Come entra, ma se tocca aspettare per i tentativi di tutti insieme (429 di un secondo) aspetta e riprova."""
        for _ in range(10):
            st, h, b = self.entra(pw, ip)
            if st != 429 or h.get("X-Atlante-Tentativi") != "tutti":
                return st, h, b
            time.sleep(float(h["Retry-After"]))
        return st, h, b


class TestTentativi(ProvaTentativi, unittest.TestCase):
    """Password e codici sbagliati: si ferma chi li prova (un indirizzo, la sua rete /64 in IPv6, e con più sbagli la sua
    rete /48), non tutti. Gli inviti (codici lunghi e casuali) non contano."""

    def test_2_la_rete_ipv6_conta_come_un_indirizzo(self):
        for i in range(5):
            self.assertEqual(self.entra_quando_tocca("sbagliata", "2001:db8:1:2::%x" % (i + 1))[0], 401)
        st, h, b = self.entra(self.PW, "2001:db8:1:2:aaaa::99")   # stesso /64, un altro indirizzo
        self.assertEqual(st, 429, b[:300])
        self.assertGreater(int(h["Retry-After"]), 0)
        self.assertEqual(self.entra_quando_tocca(self.PW, "2001:db8:1:3::1")[0], 303)   # un'altra rete

    def test_3_gli_inviti_non_contano(self):
        for i in range(8):
            st, h, b = self.da_fuori("POST", "/accesso/invito/" + _secrets.token_urlsafe(16), b"", ip="203.0.113.70",
                                     extra=self.ORIGINE)
            self.assertEqual(st, 410, b[:300])
        self.assertEqual(self.entra_quando_tocca(self.PW, "203.0.113.70")[0], 303)

    def test_4_la_rete_ipv6_48(self):
        # un fornitore dà a chi vuole tante reti /64: 4 sbagli in ognuna di 5 reti /64 della stessa /48 fermano la /48
        for rete in range(5):
            for i in range(4):
                self.assertEqual(self.entra_quando_tocca("sbagliata", "2001:db8:7:%x::%x" % (rete + 1, i + 1))[0], 401)
        st, h, b = self.entra(self.PW, "2001:db8:7:99::1")   # una rete /64 nuova, nella stessa /48
        self.assertEqual(st, 429, b[:300])
        self.assertGreater(int(h["Retry-After"]), 60)
        self.assertEqual(self.entra_quando_tocca(self.PW, "2001:db8:8:1::1")[0], 303)   # un'altra /48


class TestTentativiTutti(ProvaTentativi, unittest.TestCase):
    """Tanti tentativi sbagliati da indirizzi diversi: oltre ACCESSO_TENTATIVI_TUTTI in 15 minuti, al più un controllo al
    secondo per tutti insieme; gli altri ricevono subito 429 con Retry-After (prima aspettavano un secondo tenendo
    occupato un posto del server). Nessuno resta fermo: chi riprova dopo quel secondo entra."""

    def test_1_tanti_indirizzi_non_fermano_tutti(self):
        codici = []
        for i in range(32):
            t0 = time.time()
            st, h, b = self.entra("sbagliata %d" % i, "198.51.100.%d" % (i + 1))
            self.assertLess(time.time() - t0, 0.8, i)   # nessuno aspetta tenendo occupato il server
            codici.append(st)
            if st == 429:
                self.assertEqual(h.get("X-Atlante-Tentativi"), "tutti")
                self.assertGreaterEqual(int(h["Retry-After"]), 1)
        self.assertEqual(codici[:25], [401] * 25)
        self.assertIn(429, codici[25:])
        self.assertEqual(set(codici), {401, 429})
        st, h, b = self.entra_quando_tocca(self.PW, "203.0.113.50")   # Samuele, da un indirizzo che non ha sbagliato
        self.assertEqual(st, 303, b[:300])
        self.assertEqual(self.entra_quando_tocca(self.PW, "198.51.100.1")[0], 303)   # uno sbaglio solo: non è fermo


class TestCodiciVia(unittest.TestCase):
    """Dopo ACCESSO_CODICI_VIA tentativi sbagliati da tutti insieme in 15 minuti, i codici di collegamento ancora validi
    (6 lettere: si potrebbero indovinare con tantissimi tentativi) non valgono più; se ne fa uno nuovo riaprendo il link."""

    def test_codici_via(self):
        m = carica_modulo("musica_libreria_codici_via")
        base = tempfile.mkdtemp(prefix="atlante-codici-via-")
        try:
            m.ACC = m.Accesso(os.path.join(base, "accesso.json"))
            m.PERS = m.Persone(os.path.join(base, "persone.json"))
            pid = m.PERS.crea("Anna")["id"]
            k1, _ = m.PERS.collegamento(pid)
            k2, _ = m.PERS.collegamento(pid)
            with unittest.mock.patch.object(m, "ACCESSO_CODICI_VIA", 6):
                for i in range(5):
                    m._sbagliata("198.51.100.%d" % i)
                self.assertTrue(m.PERS.usa_collegamento(k1, "iphone"))   # ancora valido
                m._sbagliata("198.51.100.99")
                self.assertIsNone(m.PERS.usa_collegamento(k2, "iphone"))   # non vale più
                k3, _ = m.PERS.collegamento(pid)   # uno nuovo vale
                self.assertTrue(m.PERS.usa_collegamento(k3, "iphone"))
        finally:
            shutil.rmtree(base, ignore_errors=True)


def grezza(porta, testo, attesa=10):
    """Manda byte così come sono e legge fino alla chiusura: (risposta, secondi, chiusa dal server)."""
    s = socket.create_connection(("127.0.0.1", porta), timeout=attesa)
    t0, dati, chiusa = time.time(), b"", False
    try:
        s.sendall(testo)
        while True:
            try:
                b = s.recv(65536)
            except socket.timeout:
                break
            if not b:
                chiusa = True
                break
            dati += b
            if b"\r\n\r\n" in dati and b"Content-Length: " in dati:
                testa, _, corpo = dati.partition(b"\r\n\r\n")
                n = int(re.search(rb"Content-Length: (\d+)", testa).group(1))
                if len(corpo) >= n:
                    break
    finally:
        s.close()
    return dati, time.time() - t0, chiusa


class TestRisorse(unittest.TestCase):
    """Le risorse del Mac contro le richieste fatte male: un tempo massimo per ogni richiesta (qui 3 s), il corpo letto
    solo per POST, PUT e DELETE, JSON al più 1 MB (20 MB solo per i pezzi dei file e il testo di un audiolibro) e al più
    ATLANTE_RICHIESTE_MAX richieste insieme (qui 4)."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-risorse-")
        cls.c = prepara_cartelle(cls.base)
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://mac.esempio.ts.net:10000"],
                       ambiente={"ATLANTE_TEMPO_RICHIESTA": "3", "ATLANTE_RICHIESTE_MAX": "4"}).avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_1_modulo_senza_corpo(self):
        # la pagina della password da Internet, con un corpo annunciato che non arriva mai: non resta appesa per sempre
        r, secondi, chiusa = grezza(self.s.porta, b"POST /accesso HTTP/1.1\r\nHost: mac.esempio.ts.net:10000\r\n"
                                    b"Tailscale-Funnel-Request: ?1\r\nX-Forwarded-For: 203.0.113.9\r\n"
                                    b"Content-Type: application/x-www-form-urlencoded\r\nContent-Length: 100\r\n\r\n", 12)
        self.assertTrue(chiusa or r.startswith(b"HTTP/"), (r[:200], secondi))   # risposta d'errore, o connessione chiusa
        self.assertLess(secondi, 9)
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/io")[0], 200)

    def test_2_get_con_un_corpo(self):
        # una GET con un corpo (anche enorme e mai mandato) non si legge: la risposta arriva subito
        r, secondi, chiusa = grezza(self.s.porta, ("GET /api/extra/io HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
                                                   "Content-Length: 5000000\r\n\r\n" % self.s.porta).encode(), 8)
        self.assertTrue(r.startswith(b"HTTP/1.0 200") or r.startswith(b"HTTP/1.1 200"), (r[:200], secondi))
        self.assertLess(secondi, 2)

    def test_3_corpi_grandi(self):
        porta = self.s.porta
        st, h, b = richiesta(porta, "POST", "/api/extra/idee", {"testo": "x" * (1100 * 1024)})
        self.assertEqual(st, 413, b[:200])
        # i pezzi dei file restano a 20 MB: questo non è troppo grande (è solo un caricamento che non c'è)
        st, h, b = richiesta(porta, "PUT", "/api/extra/caricamenti/0123456789abcdef?da=0", b"\0" * (2 * 1024 * 1024),
                             intest={"Content-Type": "application/octet-stream"})
        self.assertEqual(st, 404, b[:200])
        # e il testo di un audiolibro di Samuele (un libro lungo)
        st, h, b = richiesta(porta, "POST", "/api/extra/audiolibro", {"titolo": "", "capitoli": [], "nota": "x" * (1500 * 1024)})
        self.assertNotEqual(st, 413, b[:200])

    def test_4_connessioni_ferme(self):
        # connessioni aperte che non mandano niente non tengono i posti delle richieste (qui 4): una richiesta passa
        # subito, e quelle ferme il server le chiude dopo il tempo massimo (3 s)
        ferme = [socket.create_connection(("127.0.0.1", self.s.porta), timeout=10) for _ in range(6)]
        try:
            time.sleep(0.3)
            r, secondi, _ = grezza(self.s.porta, ("GET /api/extra/io HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n"
                                                  "Connection: close\r\n\r\n" % self.s.porta).encode(), 12)
            self.assertIn(b" 200 ", r[:20], r[:200])
            self.assertLess(secondi, 1.5)
            t0 = time.time()
            for s in ferme:
                try:
                    self.assertEqual(s.recv(100), b"")   # chiusa dal server
                except ConnectionResetError:
                    pass
            self.assertLess(time.time() - t0, 6)
        finally:
            for s in ferme:
                s.close()

    def test_5_lettore_in_pausa(self):
        # un film letto da un telefono che si ferma (video in pausa) per più del tempo della richiesta (3 s): la
        # risposta non si taglia, ogni pezzo ha un tempo suo più lungo
        os.makedirs(self.c["film"], exist_ok=True)
        dim = 24 * 1024 * 1024
        with open(os.path.join(self.c["film"], "Lungo.mp4"), "wb") as f:
            f.write(b"\0" * dim)
        s = socket.socket()
        s.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 8192)
        s.settimeout(15)
        s.connect(("127.0.0.1", self.s.porta))
        try:
            s.sendall(("GET /api/extra/film/file/Lungo.mp4 HTTP/1.1\r\nHost: 127.0.0.1:%d\r\n\r\n" % self.s.porta).encode())
            time.sleep(5)
            dati = b""
            while True:
                b = s.recv(1 << 20)
                if not b:
                    break
                dati += b
                testa, _, corpo = dati.partition(b"\r\n\r\n")
                if len(corpo) >= dim:
                    break
        finally:
            s.close()
        self.assertIn(b" 200 ", testa[:20], testa[:200])
        self.assertEqual(len(corpo), dim)


def goccia(porta, testa, ogni=0.5, durata=9.0):
    """Connessione lenta: manda `testa`, poi un byte ogni `ogni` secondi, per al più `durata` secondi.
    (secondi, chiusa, risposta): chiusa è True se il server ha chiuso (o risposto) prima della fine."""
    s = socket.create_connection(("127.0.0.1", porta), timeout=10)
    t0 = time.time()
    try:
        s.sendall(testa)
        while time.time() - t0 < durata:
            s.settimeout(ogni)
            try:
                return time.time() - t0, True, s.recv(65536)   # una risposta, o b"" se il server ha chiuso
            except socket.timeout:
                pass
            except OSError:
                return time.time() - t0, True, b""
            try:
                s.sendall(b"x")
            except OSError:
                return time.time() - t0, True, b""
        return time.time() - t0, False, b""
    finally:
        s.close()


# il nome vero del Mac mini nella rete Tailscale: tailscale serve (8448, la rete Tailscale) e funnel (10000, Internet)
NOME_VERO = "mac-mini-di-samuele.tail1b5bf3.ts.net"
SERVE_VERO = {"X-Forwarded-For": "100.64.0.20", "Tailscale-User-Login": "samuele@example.com", "X-Forwarded-Proto": "https",
              "Host": NOME_VERO + ":8448", "X-Forwarded-Host": NOME_VERO + ":8448"}
FUNNEL_VERO = {"Tailscale-Funnel-Request": "?1", "X-Forwarded-Proto": "https", "X-Forwarded-Host": NOME_VERO + ":10000",
               "Host": NOME_VERO + ":10000"}


class TestPosti(AiutiAccesso, unittest.TestCase):
    """I posti del server si decidono dopo le intestazioni, quando si sa chi chiede (qui ATLANTE_RICHIESTE_MAX=8 e 3 s
    di tempo): chi manda il corpo (o le intestazioni) un byte alla volta ha 3 s in tutto, non per ogni byte; chi non è
    entrato ha pochi posti, ogni invitato al più alcuni, e il Mac e Samuele rispondono sempre subito. Le attese lunghe non
    tengono posti: ne hanno di loro, per dispositivo e per persona, e oltre rispondono subito con «riprova»."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-posti-")
        cls.c = prepara_cartelle(cls.base)
        cls.s = Server(cls.base, cls.c, ["--pubblico", "https://%s:10000" % NOME_VERO],
                       ambiente={"ATLANTE_TEMPO_RICHIESTA": "3", "ATLANTE_RICHIESTE_MAX": "8"}).avvia()
        cls.pers = carica_modulo("musica_libreria_posti").Persone(os.path.join(cls.c["cache"], "persone.json"))

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    def ospite(self, nome, ip):
        """Un invitato che entra dal suo link (dal nome vero, attraverso funnel): le intestazioni delle sue richieste."""
        a = self.pers.crea(nome)
        codice, _ = self.pers.invito(a["id"])
        intest = dict(FUNNEL_VERO, **{"X-Forwarded-For": ip})
        st, h, b = richiesta(self.s.porta, "POST", "/accesso/invito/" + codice, b"", intest=dict(
            intest, **{"Content-Type": "application/x-www-form-urlencoded", "Origin": "https://%s:10000" % NOME_VERO}))
        self.assertEqual(st, 200, b[:300])
        v = (self.biscotto(h) or "").split(";")[0].split("=", 1)[-1]
        self.assertTrue(v.startswith("o."), self.biscotto(h))
        return a["id"], dict(intest, Cookie="am_accesso=" + v)

    def veloce(self, intest, percorso="/api/extra/io", entro=1.0):
        t0 = time.time()
        st, h, b = richiesta(self.s.porta, "GET", percorso, intest=intest, tempo=15)
        self.assertEqual(st, 200, (intest, b[:200]))
        self.assertLess(time.time() - t0, entro, intest)
        return json.loads(b.decode("utf-8"))

    def test_1_corpi_a_goccia_da_internet(self):
        _, ugo = self.ospite("Ugo", "203.0.113.31")
        testa = lambda i: ("POST /accesso HTTP/1.1\r\nHost: %s:10000\r\nTailscale-Funnel-Request: ?1\r\n"   # noqa: E731
                           "X-Forwarded-For: 198.51.100.%d\r\nContent-Type: application/x-www-form-urlencoded\r\n"
                           "Content-Length: 4096\r\n\r\n" % (NOME_VERO, i)).encode()
        esiti = [None] * 10

        def gocciola(i):
            esiti[i] = goccia(self.s.porta, testa(i + 1))
        fili = [threading.Thread(target=gocciola, args=(i,)) for i in range(10)]
        for f in fili:
            f.start()
        try:
            time.sleep(0.8)
            # intanto il Mac (l'aggiornamento, gli script), Samuele dalla rete Tailscale e un invitato rispondono subito
            self.assertEqual(self.veloce(None)["ruolo"], "proprietario")
            self.assertEqual(self.veloce(SERVE_VERO)["ruolo"], "proprietario")
            self.assertEqual(self.veloce(ugo)["ruolo"], "invitato")
        finally:
            for f in fili:
                f.join(20)
        for secondi, chiusa, risposta in esiti:
            self.assertTrue(chiusa, (secondi, risposta[:100]))
            self.assertLess(secondi, 7.5, risposta[:100])   # 3 s in tutto (più l'attesa di un posto), non per ogni byte

    def test_2_intestazioni_a_goccia(self):
        secondi, chiusa, _ = goccia(self.s.porta, ("GET /api/extra/io HTTP/1.1\r\nHost: 127.0.0.1:%d\r\nX-Lento: "
                                                   % self.s.porta).encode())
        self.assertTrue(chiusa)
        self.assertLess(secondi, 5.5)

    def attese(self, quante, intest, percorso):
        """`quante` attese lunghe insieme: [(secondi, risposta)]."""
        esiti = [None] * len(quante) if isinstance(quante, list) else [None] * quante
        lista = quante if isinstance(quante, list) else [(intest, percorso)] * quante

        def una(i):
            t0 = time.time()
            st, h, b = richiesta(self.s.porta, "GET", lista[i][1], intest=lista[i][0], tempo=20)
            esiti[i] = (time.time() - t0, st, json.loads(b.decode("utf-8")) if st == 200 else b[:200])
        fili = [threading.Thread(target=una, args=(i,)) for i in range(len(lista))]
        for f in fili:
            f.start()
        return fili, esiti

    def conta(self, esiti):
        """(quante hanno aspettato, quante hanno risposto subito con «riprova»)."""
        for secondi, st, j in esiti:
            self.assertEqual(st, 200, j)
        lunghe = [x for x in esiti if x[0] > 3]
        subito = [x for x in esiti if x[0] < 2 and x[2].get("riprova", 0) > 0]
        self.assertEqual(len(lunghe) + len(subito), len(esiti), esiti)
        return len(lunghe), len(subito)

    def test_3_attese_lunghe_di_samuele(self):
        fili, esiti = self.attese(9, SERVE_VERO, "/api/extra/dispositivi/samuele-mac-01/comandi?attesa=4")
        try:
            time.sleep(0.8)
            self.veloce(SERVE_VERO)   # le attese non tengono i posti delle richieste (qui 8)
            self.veloce(None)
        finally:
            for f in fili:
                f.join(20)
        self.assertEqual(self.conta(esiti), (6, 3))   # al più 6 per dispositivo

    def test_4_attese_lunghe_di_un_invitato(self):
        pid, ugo = self.ospite("Ugo telefoni", "203.0.113.32")
        altri = []
        for _ in range(2):   # altri due dispositivi della stessa persona
            did = self.pers.usa_invito(self.pers.invito(pid)[0], "iphone")
            altri.append(dict(ugo, Cookie="am_accesso=" + self.pers.biscotto(did)))
        p = "/api/extra/dispositivi/ugo-telefono-01/comandi?attesa=4"
        fili, esiti = self.attese([(ugo, p)] * 8, None, None)
        time.sleep(0.6)
        fili2, esiti2 = self.attese([(altri[0], p)] * 5 + [(altri[1], p)] * 5, None, None)
        try:
            time.sleep(0.8)
            self.veloce(ugo)   # le sue richieste normali passano lo stesso
        finally:
            for f in fili + fili2:
                f.join(20)
        self.assertEqual(self.conta(esiti), (6, 2))    # al più 6 per dispositivo...
        self.assertEqual(self.conta(esiti2), (6, 4))   # ...e 12 per persona

    def test_5_posti_per_invitato(self):
        _, ada = self.ospite("Ada", "203.0.113.33")
        _, bea = self.ospite("Bea", "203.0.113.34")
        cookie = ada["Cookie"]
        testa = ("POST /api/extra/idee HTTP/1.1\r\nHost: %s:10000\r\nTailscale-Funnel-Request: ?1\r\n"
                 "X-Forwarded-For: 203.0.113.33\r\nCookie: %s\r\nContent-Type: application/json\r\n"
                 "Content-Length: 1000\r\n\r\n{" % (NOME_VERO, cookie)).encode()
        fili = [threading.Thread(target=goccia, args=(self.s.porta, testa)) for _ in range(3)]
        for f in fili:
            f.start()
        try:
            time.sleep(0.8)
            self.veloce(bea)          # un'altra persona: subito
            self.veloce(SERVE_VERO)   # Samuele: subito
            t0 = time.time()          # Ada ha già i suoi 3 posti (qui): aspetta che uno si liberi (3 s)
            st, h, b = richiesta(self.s.porta, "GET", "/api/extra/io", intest=ada, tempo=15)
            self.assertEqual(st, 200, b[:200])
            self.assertGreater(time.time() - t0, 1.2)
        finally:
            for f in fili:
                f.join(20)

    def test_6_nomi_veri(self):
        # il nome vero del Mac nella rete Tailscale, su 8448 (serve) e 10000 (funnel); un altro nome *.ts.net no
        self.veloce(SERVE_VERO)
        st, h, b = richiesta(self.s.porta, "GET", "/accesso", intest=dict(FUNNEL_VERO, **{"X-Forwarded-For": "203.0.113.9"}))
        self.assertEqual(st, 200, b[:200])
        for nome in ("altro-mac.tail1b5bf3.ts.net", "mac-mini-di-samuele.tailffff.ts.net"):
            st, h, b = richiesta(self.s.porta, "GET", "/api/extra/io", intest=dict(
                SERVE_VERO, **{"Host": nome + ":8448", "X-Forwarded-Host": nome + ":8448"}))
            self.assertEqual(st, 421, nome)


def proxy_chiede(porta, testo, poi=b"", attesa=5):
    """Manda `testo` al proxy di yt-dlp (e `poi`, dopo la risposta al CONNECT) e legge fino alla chiusura."""
    s = socket.create_connection(("127.0.0.1", porta), timeout=attesa)
    dati = b""
    try:
        s.sendall(testo.encode())
        if poi:
            while b"\r\n\r\n" not in dati:
                b = s.recv(65536)
                if not b:
                    return dati
                dati += b
            s.sendall(poi)
        while True:
            try:
                b = s.recv(65536)
            except socket.timeout:
                break
            if not b:
                break
            dati += b
    finally:
        s.close()
    return dati


class TestProxyYtdlp(unittest.TestCase):
    """yt-dlp con un link di Samuele (un sito che non è YouTube) passa dal proxy del Mac su 127.0.0.1: ogni connessione
    (anche dopo un rimando, o con il nome risolto di nuovo) ricontrollata con _ip_vietato, mai verso il Mac, la rete di
    casa o Tailscale. Solo richieste per un proxy (CONNECT o indirizzo intero)."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_proxy_ytdlp")

        class Sito(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                corpo = ("ciao " + self.path).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(corpo)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(corpo)

            def log_message(self, *x):
                pass
        cls.sito = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Sito)
        threading.Thread(target=cls.sito.serve_forever, daemon=True).start()
        cls.porta = urlsplit(cls.m._proxy_ytdlp()).port

    @classmethod
    def tearDownClass(cls):
        cls.sito.shutdown()
        cls.sito.server_close()

    def test_vietati(self):
        sito = "127.0.0.1:%d" % self.sito.server_port
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_DNS_PROVE": "interno.example=192.168.1.20"}):
            for dest in (sito, "localhost:%d" % self.sito.server_port, "[::1]:443", "10.0.0.1:443", "192.168.1.1:80",
                         "100.64.0.10:443", "169.254.169.254:80", "[::ffff:127.0.0.1]:80", "interno.example:443",
                         "nonesiste.invalid:443"):
                r = proxy_chiede(self.porta, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n" % (dest, dest))
                self.assertRegex(r[:12], rb"^HTTP/1\.1 (403|502)", (dest, r[:200]))
            r = proxy_chiede(self.porta, "GET http://%s/x HTTP/1.1\r\nHost: %s\r\n\r\n" % (sito, sito))
            self.assertTrue(r.startswith(b"HTTP/1.1 403"), r[:200])
        # una richiesta normale (una pagina che arriva qui con il suo nome, DNS rebinding) non è per un proxy
        for testo in ("GET /x HTTP/1.1\r\nHost: %s\r\n\r\n" % sito, "POST / HTTP/1.1\r\nHost: x\r\n\r\n",
                      "CONNECT %s\r\n\r\n" % sito, "GET ftp://x/ HTTP/1.1\r\n\r\n"):
            r = proxy_chiede(self.porta, testo)
            self.assertTrue(r.startswith(b"HTTP/1.1 400"), (testo, r[:200]))

    def test_pubblici(self):
        sito = "127.0.0.1:%d" % self.sito.server_port
        with unittest.mock.patch.object(self.m, "_ip_vietato", lambda ip: ip != "127.0.0.1"):   # qui 127.0.0.1 è pubblico
            r = proxy_chiede(self.porta, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n\r\n" % (sito, sito),
                             poi=b"GET /galleria HTTP/1.0\r\nHost: x\r\n\r\n")
            self.assertTrue(r.startswith(b"HTTP/1.1 200"), r[:200])
            self.assertTrue(r.endswith(b"ciao /galleria"), r[-200:])
            r = proxy_chiede(self.porta, "GET http://%s/intero?a=1 HTTP/1.1\r\nHost: %s\r\nProxy-Connection: keep-alive"
                                         "\r\n\r\n" % (sito, sito))
            self.assertTrue(r.startswith(b"HTTP/1.0 200"), r[:200])
            self.assertTrue(r.endswith(b"ciao /intero?a=1"), r[-200:])


class FintoGestore:
    """Quanto basta di un gestore HTTP per scrivere una risposta su un socket vero, con il tempo del server."""

    def __init__(self, sock, intest=None):
        self.connection, self.headers, self.command = sock, dict(intest or {}), "GET"
        self.wfile = socketserver._SocketWriter(sock)
        self.protocol_version, self.close_connection, self.path = "HTTP/1.0", False, "/"

    def send_response(self, codice):
        self.wfile.write(b"HTTP/1.1 %d X\r\n" % codice)

    def send_header(self, k, v):
        self.wfile.write(("%s: %s\r\n" % (k, v)).encode())

    def end_headers(self):
        self.wfile.write(b"\r\n")


class TestScrittureLente(unittest.TestCase):
    """Un telefono lento o un video in pausa: file, catalogo e audio dal proxy si scrivono a pezzi, ognuno con un tempo
    lungo. Chi smette di leggere per più del tempo della richiesta (qui 1 s) non si vede tagliare la risposta."""

    DIM = 6 * 1024 * 1024

    def setUp(self):
        self.m = carica_modulo("musica_libreria_scritture")
        self.a, self.b = socket.socketpair()
        self.a.settimeout(1.0)   # come il server con ATLANTE_TEMPO_RICHIESTA=1
        self.letto = []

    def tearDown(self):
        self.a.close()
        self.b.close()

    def leggi_dopo(self, secondi):
        def leggi():
            time.sleep(secondi)
            self.b.settimeout(10)
            dati = b""
            while True:
                try:
                    x = self.b.recv(1 << 20)
                except OSError:
                    break
                if not x:
                    break
                dati += x
                if len(dati.partition(b"\r\n\r\n")[2]) >= self.DIM:
                    break
            self.letto.append(dati)
        f = threading.Thread(target=leggi)
        f.start()
        return f

    def corpo(self, f):
        f.join(30)
        return self.letto[0].partition(b"\r\n\r\n")[2]

    def test_file(self):
        base = tempfile.mkdtemp(prefix="atlante-scritture-")
        try:
            p = os.path.join(base, "film.mp4")
            with open(p, "wb") as fh:
                fh.write(b"f" * self.DIM)
            f = self.leggi_dopo(2.5)
            h = FintoGestore(self.a)
            self.m._invia_file(h, p, "video/mp4")
            self.assertEqual(len(self.corpo(f)), self.DIM)
            self.assertFalse(h.close_connection)
        finally:
            shutil.rmtree(base, ignore_errors=True)

    def test_catalogo(self):
        dati = b"c" * self.DIM
        with unittest.mock.patch.object(self.m, "_risposta_catalogo", lambda lib: (dati, dati, '"x"')):
            f = self.leggi_dopo(2.5)
            self.m._manda_catalogo(FintoGestore(self.a))
            self.assertEqual(len(self.corpo(f)), self.DIM)

    def test_audio_dal_proxy(self):
        class Risposta:
            def __init__(self, dati):
                self.dati = dati

            def isclosed(self):
                return False

            def read1(self, n):
                x, self.dati = self.dati[:n], self.dati[n:]
                return x
        f = self.leggi_dopo(2.5)
        self.m._proxy_media(FintoGestore(self.a), Risposta(b"a" * self.DIM), None, "https://x.example/a.mp3", self.DIM,
                            "audio/mpeg")
        self.assertEqual(len(self.corpo(f)), self.DIM)


class TestCodaInvitati(unittest.TestCase):
    """«Cerca e scarica» degli invitati senza server (nessuno lavora la coda: i brani restano «in coda»): al più 5 brani
    in arrivo per persona, la stima di ognuno prenotata subito nel limite di oggi e nello spazio libero, limite e spazio
    ricontrollati quando il brano parte, e al più PREPARA_MAX yt-dlp insieme per ascoltare e scaricare da YouTube."""

    def setUp(self):
        self.m = m = carica_modulo("musica_libreria_coda_invitati")
        self.base = tempfile.mkdtemp(prefix="atlante-coda-invitati-")
        m.avvia_extra(cache=self.base, musica_dir=os.path.join(self.base, "Musica"))
        m.avvia_caricamenti(self.base, os.path.join(self.base, "Da controllare"), os.path.join(self.base, "Film"),
                            os.path.join(self.base, "Tolti"), limite_gb=1, spazio_gb=0)
        m._CODE["musica"] = m.Coda(os.path.join(self.base, "musica.json"), 0, lambda *a: None)
        self.programma = unittest.mock.patch.object(m, "_programma", lambda nome: "/usr/bin/false")
        self.programma.start()

    def tearDown(self):
        self.programma.stop()
        shutil.rmtree(self.base, ignore_errors=True)

    def errore(self, codice, fn, *a, **k):
        with self.assertRaises(self.m.ErroreExtra) as e:
            fn(*a, **k)
        self.assertEqual(e.exception.codice, codice, e.exception.testo)
        return e.exception.testo

    def test_al_piu_cinque_in_arrivo(self):
        m = self.m
        primi = [m._nuova_musica({"id": "Cinque%05d" % i}, "anna", "Anna") for i in range(5)]
        self.assertIn("aspetta", self.errore(429, m._nuova_musica, {"id": "Cinque00005"}, "anna", "Anna"))
        self.assertEqual(m._nuova_musica({"id": "Cinque00000"}, "anna", "Anna"), primi[0])   # lo stesso brano: lo stesso lavoro
        m._nuova_musica({"id": "Bruno000001"}, "bruno", "Bruno")   # un'altra persona ha i suoi 5
        for i in range(7):   # Samuele non ha limite
            m._nuova_musica({"id": "Samuele%04d" % i}, samuele=True)
        m._coda("musica").annulla(primi[1])   # uno finito (qui annullato) lascia il posto
        m._nuova_musica({"id": "Cinque00005"}, "anna", "Anna")

    def test_stima_prenotata(self):
        m = self.m
        with unittest.mock.patch.object(m.QUOTE, "limite", 3 * m.STIMA_BRANO - 1):
            m._nuova_musica({"id": "Prenota0001"}, "carla", "Carla")
            m._nuova_musica({"id": "Prenota0002"}, "carla", "Carla")
            self.assertIn("di oggi", self.errore(429, m._nuova_musica, {"id": "Prenota0003"}, "carla", "Carla"))
        with unittest.mock.patch.object(m, "_libero_su", return_value=2 * m.STIMA_BRANO - 1):
            m._nuova_musica({"id": "Spazio00001"}, "dario", "Dario")
            self.errore(507, m._nuova_musica, {"id": "Spazio00002"}, "dario", "Dario")

    def test_ricontrollo_alla_partenza(self):
        m = self.m
        coda = m._coda("musica")
        l = dict(coda.lavori[m._nuova_musica({"id": "Partenza001"}, "elena", "Elena")])
        m.QUOTE.consuma("elena", m.QUOTE.limite, forza=True)   # nel frattempo ha caricato altro: il limite è finito
        with unittest.mock.patch.object(m, "_prepara_audio", side_effect=AssertionError("yt-dlp non doveva partire")):
            with self.assertRaises(Exception) as e:
                m._scarica_musica(coda, l, None)
            self.assertIn("di oggi", str(e.exception))
            l = dict(coda.lavori[m._nuova_musica({"id": "Partenza002"}, "franca", "Franca")])
            with unittest.mock.patch.object(m, "_libero_su", return_value=0):
                with self.assertRaises(Exception) as e:
                    m._scarica_musica(coda, l, None)
                self.assertIn("spazio", str(e.exception))

    def test_al_piu_tre_yt_dlp_insieme(self):
        m = self.m
        dentro, massimo, via, blocco = [0], [0], threading.Event(), threading.Lock()

        def finto(args, coda=None, id_=None, progresso=None):
            with blocco:
                dentro[0] += 1
                massimo[0] = max(massimo[0], dentro[0])
            via.wait(10)
            with blocco:
                dentro[0] -= 1
            return {"file": "", "errore": "finto"}

        def prova(vid):
            try:
                m._prepara_audio(vid, attesa=30)
            except (RuntimeError, m.ErroreExtra):
                pass
        with unittest.mock.patch.object(m, "_esegui_ytdlp", finto):
            fili = [threading.Thread(target=prova, args=("Insieme%04d" % i,)) for i in range(6)]
            for f in fili:
                f.start()
            time.sleep(0.6)
            self.assertLessEqual(massimo[0], getattr(m, "PREPARA_MAX", 3))
            # un ascolto che non trova posto aspetta poco, poi lo dice (503)
            self.errore(503, m._prepara_audio, "Attesa00001", attesa=0.2)
            via.set()
            for f in fili:
                f.join(10)
        self.assertLessEqual(massimo[0], 3)

    def test_yt_dlp_per_persona(self):
        """Un invitato al più un yt-dlp alla volta, la rete di casa due, e uno sempre libero per Samuele."""
        m = self.m
        dentro, massimo, blocco = collections.Counter(), collections.Counter(), threading.Lock()
        porte = collections.defaultdict(threading.Event)

        def finto(args, coda=None, id_=None, progresso=None):
            chi = args[-1].rsplit("=", 1)[-1][:4]   # Anna0000001 -> Anna
            with blocco:
                dentro[chi] += 1
                massimo[chi] = max(massimo[chi], dentro[chi])
            porte[chi].wait(10)
            with blocco:
                dentro[chi] -= 1
            return {"file": "", "errore": "finto"}

        def prova(vid, chi):
            try:
                m._prepara_audio(vid, attesa=8, chi=chi)
            except (RuntimeError, m.ErroreExtra):
                pass

        def parti(prefisso, chi, n):
            fili = [threading.Thread(target=prova, args=("%s%07d" % (prefisso, i), chi)) for i in range(n)]
            for f in fili:
                f.start()
            return fili
        with unittest.mock.patch.object(m, "_esegui_ytdlp", finto):
            fili = parti("Casa", "casa", 3)
            self.assertTrue(aspetta(lambda: dentro["Casa"] == 2, 3))
            fili += parti("Anna", "o:anna", 3)
            time.sleep(0.6)
            # casa ne ha 2 (non 3); Anna aspetta: il terzo posto è di Samuele
            self.assertEqual((massimo["Casa"], massimo["Anna"]), (2, 0))
            fili += parti("Samu", "p", 1)
            self.assertTrue(aspetta(lambda: dentro["Samu"] == 1, 2))   # Samuele entra subito
            porte["Casa"].set()
            self.assertTrue(aspetta(lambda: dentro["Anna"] == 1, 3))
            time.sleep(0.4)
            self.assertEqual(massimo["Anna"], 1)   # un invitato: uno alla volta
            porte["Anna"].set()
            porte["Samu"].set()
            for f in fili:
                f.join(15)
        self.assertEqual((massimo["Casa"], massimo["Anna"], massimo["Samu"]), (2, 1, 1))

    def test_yt_dlp_di_chi(self):
        """Ascolto e scaricamento dicono di chi è il yt-dlp: l'invitato, la rete di casa o Samuele."""
        m = self.m
        visti = []

        def finto(vid, coda=None, id_=None, progresso=None, attesa=None, chi="p"):
            visti.append(chi)
            raise m.ErroreExtra(503, "finto")
        with unittest.mock.patch.object(m, "_prepara_audio", finto):
            for ruolo, persona in (("invitato", "anna"), ("casa", None), ("proprietario", None)):
                h = FintaRisposta("127.0.0.1")
                h._chi = {"ruolo": ruolo, "persona": persona, "chiave": None}
                self.errore(503, m._ascolta, h, "Ascolta0001")
            coda = m._coda("musica")
            for di, samuele in (("anna", False), (None, False), (None, True)):
                l = dict(coda.lavori[m._nuova_musica({"id": "Lavoro%05d" % len(visti)}, di, "Anna", samuele)])
                with self.assertRaises(Exception):
                    m._scarica_musica(coda, l, None)
        self.assertEqual(visti, ["o:anna", "casa", "p", "o:anna", "casa", "p"])


class TestSicurezzaPiccole(unittest.TestCase):
    """Le correzioni piccole, senza server: dispositivi spenti della chat e della posizione al più CHAT_SPENTI_MAX e
    CHIAVI_SPENTE_MAX per persona, ascolti solo degli ultimi giorni, copertine con ogni rimando ricontrollato, l'indirizzo
    di casa tra quelli vietati e, senza accesso, nessun permesso."""

    @classmethod
    def setUpClass(cls):
        cls.m = carica_modulo("musica_libreria_sicurezza_piccole")

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-sicurezza-piccole-")
        self.m.PERS = self.m.Persone(os.path.join(self.base, "persone.json"))

    def tearDown(self):
        self.m.PERS = None
        shutil.rmtree(self.base, ignore_errors=True)

    def entrata(self, nome):
        a = self.m.PERS.crea(nome)
        return a["id"], self.m.PERS.usa_invito(self.m.PERS.invito(a["id"])[0], "iphone")

    def test_chat_dispositivi_spenti(self):
        m = self.m
        ch = m.Chat(os.path.join(self.base, "chat"))
        try:
            pid, acc = self.entrata("Anna")
            for _ in range(40):   # dati del sito cancellati 40 volte: ogni volta un dispositivo nuovo
                ch.registra(pid, acc, {"id": b64u(os.urandom(16)), "chiave": chiave_finta()}, "iphone")
            suoi = [x for x in ch.dati["dispositivi"].values() if x["persona"] == pid]
            self.assertEqual(sum(1 for x in suoi if x.get("attivo", True)), 1)
            self.assertLessEqual(len(suoi), 1 + getattr(m, "CHAT_SPENTI_MAX", 20))
        finally:
            if ch.timer:
                ch.timer.cancel()

    def test_chiavi_spente(self):
        m = self.m
        k = m.Chiavi(os.path.join(self.base, "chiavi.json"))
        pid, acc = self.entrata("Bruno")
        for _ in range(40):
            k.registra(pid, acc, {"id": b64u(os.urandom(16)), "chiave": chiave_finta()}, "iphone")
        suoi = [x for x in k.dati["dispositivi"].values() if x["persona"] == pid]
        self.assertEqual(sum(1 for x in suoi if x.get("attivo", True)), 1)
        self.assertLessEqual(len(suoi), 1 + getattr(m, "CHIAVI_SPENTE_MAX", 20))

    def test_ascolti_solo_recenti(self):
        m = self.m
        a = m.Ascoltati(os.path.join(self.base, "ascoltati.json"), persone=lambda: {"anna"}, nome=lambda p: "Anna",
                        catalogo=lambda: {})
        g, b = m._asc_giorno, "0123456789abcdef"
        self.assertEqual(a.ascolta("anna", [{"brano": b, "giorno": g(k)} for k in (0, 1, 2, -1)]), (4, 0))
        self.assertEqual(a.ascolta("anna", [{"brano": b, "giorno": g(k)} for k in (3, 10, 400)]), (0, 3))

    def test_copertine_ogni_rimando(self):
        m = self.m
        h = m._SoloSiti(m.HOST_COPERTINE)
        req = urllib.request.Request("https://i.ytimg.com/vi/x/hq720.jpg")
        for fuori in ("http://127.0.0.1:8790/api/extra/stato", "https://evil.example/x.jpg", "http://i.ytimg.com/x.jpg",
                      "https://i.ytimg.com.evil.example/x.jpg", "file:///etc/passwd"):
            with self.assertRaises(urllib.error.HTTPError, msg=fuori):
                h.redirect_request(req, None, 302, "Found", {}, fuori)
        self.assertIsNotNone(h.redirect_request(req, None, 302, "Found", {}, "https://yt3.ggpht.com/x=s800"))
        # e _scarica_immagine la usa davvero
        aperture = []

        class Apri:
            def open(self, *a, **k):
                raise OSError("finto")
        with unittest.mock.patch.object(m.urllib.request, "build_opener", lambda *h: aperture.append(h) or Apri()):
            self.assertFalse(m._scarica_immagine("https://i.ytimg.com/vi/x/hq720.jpg", os.path.join(self.base, "c.jpg")))
        self.assertTrue(any(isinstance(x, m._SoloSiti) for h in aperture for x in h), aperture)

    def test_indirizzo_di_casa(self):
        m = self.m
        casa = frozenset({m._ip("2a01:4f8:c010:1234::5"), m._ip("127.0.0.1")})
        with unittest.mock.patch.object(m, "_ip_del_mac", return_value=casa), \
                unittest.mock.patch.dict(os.environ, {"ATLANTE_IP_CASA": "81.56.10.20, 2a02:1810:aaaa:bbbb::1"}):
            for ip in ("2a01:4f8:c010:1234::abcd", "81.56.10.20", "::ffff:81.56.10.20", "2a02:1810:aaaa:bbbb::77"):
                self.assertTrue(m._ip_vietato(ip), ip)
            for ip in ("2a01:4f8:c010:1235::1", "81.56.10.21", "8.8.8.8", "2a02:1810:aaaa:bbbc::1"):
                self.assertFalse(m._ip_vietato(ip), ip)

    def test_senza_accesso_nessun_permesso(self):
        m = self.m
        h = FintaRisposta("127.0.0.1", {"Host": "127.0.0.1:8790"}, "/api/extra/io")   # nessuno ha deciso chi è
        self.assertNotEqual(m._chi_e(h)["ruolo"], "proprietario")
        m._instrada(h, "GET", ["io"], {})
        self.assertNotEqual(h.risposta()["ruolo"], "proprietario")
        self.assertNotIn("nuove", h.risposta())
        for fn, a in ((m._gestione, (h, "GET", ["persone"], {})), (m._instrada, (h, "GET", ["stato"], {})),
                      (m._instrada, (h, "GET", ["dispositivi"], {}))):
            with self.assertRaises(m.ErroreExtra, msg=a) as e:
                fn(*a)
            self.assertEqual(e.exception.codice, 403)


class TestSicurezzaApp(unittest.TestCase):
    """Sicurezza dell'app e dei moduli (titoli e copertine protetti, nessuna chiamata o scaricamento da un link senza un
    tocco, allegati della chat solo immagini raster) in JavaScriptCore: test_sicurezza.js. Senza osascript si salta."""

    def test_sicurezza_app(self):
        osa = shutil.which("osascript") or ("/usr/bin/osascript" if os.path.exists("/usr/bin/osascript") else None)
        if not osa:
            self.skipTest("osascript non c'è: non è un Mac")
        js = os.path.join(QUI, "test_sicurezza.js")
        app, x = os.path.abspath(os.path.join(QUI, "..")), os.path.abspath(os.path.join(QUI, "..", "x"))
        r = subprocess.run([osa, "-l", "JavaScript", js, app, x], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                           timeout=120)
        out, err = r.stdout.decode("utf-8", "replace").strip(), r.stderr.decode("utf-8", "replace").strip()
        if not out.startswith(("OK", "PROVA FALLITA")):   # JavaScriptCore non partito (non una prova sbagliata)
            self.skipTest("osascript non utilizzabile qui: " + (err or out)[-300:])
        self.assertTrue(out.startswith("OK"), out + "\n" + err)


class TestAtteseApp(unittest.TestCase):
    """Le attese lunghe dell'app (telecomando, chiamate, chat, posizione, Navigatore): quando il Mac risponde subito con
    «riprova» (troppe attese insieme da quel dispositivo), l'app aspetta quei secondi prima di richiedere, invece di
    richiedere subito all'infinito."""

    def test_riprova(self):
        app = os.path.abspath(os.path.join(QUI, ".."))
        visti = 0
        for nome in (["index.html"] + ["app/" + x for x in sorted(os.listdir(os.path.join(app, "app")))]
                     + ["x/" + x for x in sorted(os.listdir(os.path.join(app, "x")))]):
            if not nome.endswith((".html", ".js")):
                continue
            with open(os.path.join(app, nome), encoding="utf-8") as f:
                testo = f.read()
            for m in re.finditer(r"attesa=25", testo):
                visti += 1
                # nella stessa funzione (le 1500 lettere dopo la richiesta) l'app guarda «riprova»
                self.assertIn(".riprova", testo[m.end():m.end() + 1500], "%s: attesa lunga senza riprova" % nome)
        self.assertGreaterEqual(visti, 7)


class TestNotificheSW(unittest.TestCase):
    """Le notifiche nel service worker (musica/sw.js): messaggi e chiamate («Chiamata da…», «Videochiamata da…»,
    «Chiamata persa da…», tolta quando è «chiusa»), mai un «Nuovo messaggio» vuoto, e il tocco. Gira in JavaScriptCore:
    test_notifiche.js. Senza osascript (non è un Mac) si salta."""

    def test_notifiche(self):
        osa = shutil.which("osascript") or ("/usr/bin/osascript" if os.path.exists("/usr/bin/osascript") else None)
        if not osa:
            self.skipTest("osascript non c'è: non è un Mac")
        js, sw = os.path.join(QUI, "test_notifiche.js"), os.path.abspath(os.path.join(QUI, "..", "sw.js"))
        r = subprocess.run([osa, "-l", "JavaScript", js, sw], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        out, err = r.stdout.decode("utf-8", "replace").strip(), r.stderr.decode("utf-8", "replace").strip()
        if not out.startswith(("OK", "PROVA FALLITA")):   # JavaScriptCore non partito (non una prova sbagliata)
            self.skipTest("osascript non utilizzabile qui: " + (err or out)[-300:])
        self.assertTrue(out.startswith("OK"), out + "\n" + err)


class TestCondividiApp(unittest.TestCase):
    """«Condividi l'app»: Samuele crea subito il link d'invito (QR, Condividi, messaggio con le istruzioni per la schermata
    Home), in cima ad Altro e con il tasto in Libreria; gli invitati lo chiedono a lui; chi è in casa no; la copia offline
    nuova arriva anche alle app già installate. Gira in JavaScriptCore: test_condividi.js. Senza osascript si salta."""

    def test_condividi(self):
        osa = shutil.which("osascript") or ("/usr/bin/osascript" if os.path.exists("/usr/bin/osascript") else None)
        if not osa:
            self.skipTest("osascript non c'è: non è un Mac")
        js, cartella = os.path.join(QUI, "test_condividi.js"), os.path.abspath(os.path.join(QUI, ".."))
        r = subprocess.run([osa, "-l", "JavaScript", js, cartella], stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        out, err = r.stdout.decode("utf-8", "replace").strip(), r.stderr.decode("utf-8", "replace").strip()
        if not out.startswith(("OK", "PROVA FALLITA")):   # JavaScriptCore non partito (non una prova sbagliata)
            self.skipTest("osascript non utilizzabile qui: " + (err or out)[-300:])
        self.assertTrue(out.startswith("OK"), out + "\n" + err)


def _prova_jxa(caso, js, args, timeout=600):
    """Una prova JavaScript (test_*.js) in JavaScriptCore con osascript: «OK …» o «PROVA FALLITA: …». Senza osascript (non
    è un Mac) o con JavaScriptCore che non parte si salta: una prova sbagliata invece fallisce."""
    osa = shutil.which("osascript") or ("/usr/bin/osascript" if os.path.exists("/usr/bin/osascript") else None)
    if not osa:
        caso.skipTest("osascript non c'è: non è un Mac")
    r = subprocess.run([osa, "-l", "JavaScript", os.path.join(QUI, js)] + list(args), stdout=subprocess.PIPE,
                       stderr=subprocess.PIPE, timeout=timeout)
    out, err = r.stdout.decode("utf-8", "replace").strip(), r.stderr.decode("utf-8", "replace").strip()
    if not out.startswith(("OK", "PROVA FALLITA")):   # JavaScriptCore non partito (non una prova sbagliata)
        caso.skipTest("osascript non utilizzabile qui: " + (err or out)[-300:])
    caso.assertTrue(out.startswith("OK"), out + "\n" + err)


class TestMotoreApp(unittest.TestCase):
    """Il motore della nuova app (musica/app/motore.js) con un iPhone simulato: la musica non si ferma cambiando app, a
    schermo bloccato, con il Mac che sparisce o una rete lenta; i comandi della schermata bloccata; la dissolvenza tra i
    brani con i due lettori (e quando non parte, o un lettore ferma l'altro, si torna al cambio di sempre). test_motore.js."""

    def test_motore(self):
        _prova_jxa(self, "test_motore.js", [os.path.abspath(os.path.join(QUI, "..", "app"))])


class TestDissolvenzaMp3(unittest.TestCase):
    """La dissolvenza scritta dentro gli MP3 (musica/app/dissolvenza.js): solo il volume (global_gain) dei fotogrammi dei
    12 s in testa e in coda cambia, con il CRC rifatto; il silenzio in fondo si salta; ID3, Xing/Info, falsi inizi e file
    tagliati; mai un errore (un M4A, un file corto o illeggibile: il file com'è). test_dissolvenza.js."""

    def test_dissolvenza(self):
        _prova_jxa(self, "test_dissolvenza.js", [os.path.abspath(os.path.join(QUI, "..", "app"))])


class TestSpecchioSW(unittest.TestCase):
    """La copia dell'app su GitHub nel service worker (sw.js, 24/12/2026, «Non posso tenere il Mac acceso e
    raggiungibile»): con il Mac che non risponde la versione nuova arriva da GitHub Pages nella copia offline, completa e
    con gli indirizzi del Mac; una copia sbagliata non la tocca; al più ogni 10 minuti; con il Mac acceso mai; il Mac e
    GitHub insieme non la rompono. test_specchio.js (sw.js com'è, su un telefono finto, nessuna richiesta esce)."""

    def test_specchio(self):
        _prova_jxa(self, "test_specchio.js", [os.path.abspath(os.path.join(QUI, ".."))], timeout=300)


class TestAppIntera(unittest.TestCase):
    """La nuova app intera (index.html e app/*.js) con un iPhone simulato e un Mac finto: si apre subito e suona, in
    un'altra app e a schermo bloccato, comandata da un altro dispositivo, testo sincronizzato, karaoke (anche senza Mac,
    leggero o in pausa solo dopo le chiusure di iOS a karaoke aperto), Mac spento, archivio del telefono bloccato, niente
    codice da fuori nella pagina, nessun modulo riaperto da solo all'avvio, la dissolvenza tra i brani sul telefono (il
    file scritto dalla libreria, il secondo lettore, l'interruttore e le guardie). test_app.js."""

    def test_app(self):
        _prova_jxa(self, "test_app.js", [os.path.abspath(os.path.join(QUI, ".."))], timeout=900)

    def test_karaoke_non_copre_il_titolo(self):
        """Lo spazio sopra e sotto il testo (per portare al centro la prima e l'ultima riga) sta dentro quello che scorre
        (::before e ::after), non nel padding del riquadro: un padding alto non si restringe, il riquadro usciva dal suo
        spazio e la barra «Traduzione / ± 0,1 s» finiva sopra il titolo del brano (12/12/2026)."""
        with open(os.path.join(QUI, "..", "index.html"), encoding="utf-8") as f:
            css = f.read()
        regola = re.search(r"#npTesto\{([^}]*)\}", css)
        self.assertTrue(regola, "manca lo stile del riquadro del testo (#npTesto)")
        self.assertNotRegex(regola.group(1), r"padding[^;]*vh", "#npTesto con un padding in vh: il riquadro copre la barra del testo e il titolo")
        self.assertRegex(css, r"#npTesto::before\{height:\d+vh\}", "manca lo spazio sopra il testo (#npTesto::before)")
        self.assertRegex(css, r"#npTesto::after\{height:\d+vh\}", "manca lo spazio sotto il testo (#npTesto::after)")
        self.assertRegex(css, r"#npTesto::before,#npTesto::after\{content:'';display:block\}")


def _versione_app():
    spec = importlib.util.spec_from_file_location("versione_app_prova", os.path.join(QUI, "versione_app.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


class TestVersioneApp(unittest.TestCase):
    """Gli script della nuova app hanno nell'indirizzo la versione giusta (versione_app.py): il telefono e la copia
    offline prendono gli script nuovi insieme alla pagina nuova, mai un misto di vecchi e nuovi. Dopo aver cambiato uno
    script di musica/app: python3 versione_app.py --scrivi"""

    def test_versione_negli_indirizzi(self):
        va = _versione_app()
        pagina = va.nella_pagina()
        self.assertEqual(sorted(n for n, v in pagina), va.script_app(), "in index.html manca uno script dell'app, o ce n'è uno in più")
        self.assertEqual(len(pagina), len(set(n for n, v in pagina)), "uno script dell'app due volte in index.html")
        self.assertEqual({v for n, v in pagina}, {va.versione()}, "versione vecchia negli indirizzi: python3 versione_app.py --scrivi")
        with open(va.INDEX, encoding="utf-8") as f:
            self.assertEqual(len(re.findall(r'<script src="app/', f.read())), len(pagina), "uno script dell'app senza ?v=")

    def test_scrivi(self):
        va = _versione_app()
        with tempfile.TemporaryDirectory() as d:
            app = os.path.join(d, "app")
            os.makedirs(app)
            for nome, testo in (("a.js", "1"), ("b.js", "2"), ("Leggimi.js", "x"), ("note.txt", "y")):
                with open(os.path.join(app, nome), "w", encoding="utf-8") as f:
                    f.write(testo)
            idx = os.path.join(d, "index.html")
            with open(idx, "w", encoding="utf-8") as f:
                f.write('<script src="app/a.js?v=@V"></script>\n<script src="app/b.js?v=0123456789"></script>\n'
                        '<script src="x/posizione.js" async></script>\n')
            self.assertEqual(va.script_app(app), ["a.js", "b.js"])   # solo i nomi che il Mac dà anche agli invitati
            v = va.scrivi(idx, app)
            self.assertRegex(v, r"^[0-9a-f]{10}$")
            self.assertEqual(va.nella_pagina(idx), [("a.js", v), ("b.js", v)])
            with open(idx, encoding="utf-8") as f:
                self.assertIn('<script src="x/posizione.js" async>', f.read())
            self.assertEqual(va.scrivi(idx, app), v)   # di nuovo: niente cambia
            with open(os.path.join(app, "b.js"), "w", encoding="utf-8") as f:
                f.write("3")
            self.assertNotEqual(va.versione(app), v)   # uno script cambiato: versione nuova


# ----- Whisper che si ferma su un brano (SIGABRT): si riprova senza DTW, poi conta contro il brano, non contro il Mac -----
# whisper.cpp con --dtw su certi brani (pezzi classici quasi senza parole) si ferma con abort() in median_filter: segnale 6.
# Il whisper-cli finto fa lo stesso: «ferma: "dtw"» nelle parole del brano = solo con --dtw, «"sempre"» = anche senza.
FINTO_WHISPER_SI_FERMA = FINTO_WHISPER.replace('''if d.get("lento"):''', '''with open(os.path.join(os.environ["FINTO_DIR"], "whisper-ferma.log"), "a", encoding="utf-8") as f:
    f.write(json.dumps({"ferma": d.get("ferma"), "dtw": "--dtw" in a}) + "\\n")
if d.get("ferma") == "sempre" or (d.get("ferma") == "dtw" and "--dtw" in a):
    sys.stderr.write("whisper_full_with_state: median_filter\\n")
    sys.stderr.flush()
    os.abort()
if d.get("lento"):''')


class TestKaraokeWhisperSiFerma(unittest.TestCase):
    """Un whisper-cli che si ferma da solo (segnale 6) su un brano non è un errore di tutto il Mac: con il DTW si riprova
    senza DTW (i tempi delle parole vengono dai pezzi), e se si ferma anche così il brano non riesce e Whisper passa al
    prossimo. Prima un solo brano così fermava Whisper per sempre: 10 minuti di pausa, poi di nuovo lo stesso brano."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-karaoke-si-ferma-")
        cls.c = prepara_cartelle(cls.base)
        _scrivi_programma(os.path.join(cls.c["bin"], "ffmpeg"), FINTO_FFMPEG_TESTI)
        _scrivi_programma(os.path.join(cls.c["bin"], "whisper-cli"), FINTO_WHISPER_SI_FERMA)
        _brano_con_voce(cls.c["musica"], "Si ferma col DTW.mp3", "Si ferma col DTW", "Coro",
                        [[1.0, "canto"], [1.6, "lento"], [2.4, "piano"], [3.0, "sotto"], [3.5, "la"], [3.8, "luna"],
                         [4.4, "che"], [4.8, "sale"]], lingua="de", ferma="dtw")
        _brano_con_voce(cls.c["musica"], "Si ferma sempre.mp3", "Si ferma sempre", "Coro", [[1.0, "nota"]], ferma="sempre")
        _brano_con_voce(cls.c["musica"], "Normale.mp3", "Normale", "Coro", [[1.0, "tutto"], [1.5, "bene"], [2.0, "qui"],
                                                                         [2.4, "si"], [2.7, "canta"], [3.2, "ancora"],
                                                                         [3.8, "una"], [4.1, "volta"]])
        cls.modello = os.path.join(cls.base, "ggml-finto.bin")
        with open(cls.modello, "wb") as f:
            f.write(b"lmgg")
        cls.lrc = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibKaraoke)
        threading.Thread(target=cls.lrc.serve_forever, daemon=True).start()
        with unittest.mock.patch.dict(os.environ, {
                "ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.lrc.server_address[1],
                "ATLANTE_WHISPER": os.path.join(cls.c["bin"], "whisper-cli"), "ATLANTE_WHISPER_FILE_MODELLO": cls.modello}):
            cls.s = Server(cls.base, cls.c).avvia()
        brani = aspetta(lambda: (lambda b: b if len(b) == 3 else None)(cls.s.json("GET", "/api/musica/catalogo").get("brani") or []), 30)
        cls.ids = {b["title"]: b["id"] for b in brani or []}

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.lrc.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def chiamate(self):
        try:
            with open(os.path.join(self.c["finto"], "whisper-ferma.log"), encoding="utf-8") as f:
                return [json.loads(x) for x in f if x.strip()]
        except OSError:
            return []

    def test_si_riprova_senza_dtw_e_si_va_avanti(self):
        _accendi(self.s)
        # tutti e tre provati: due trascritti dalla voce (uno senza DTW), uno non riuscito; nessuna pausa per tutto il Mac
        j = aspetta(lambda: (lambda x: x if x["conteggi"].get("trascritti") == 2 and not x["ora"]["allinea"]
                             and len([c for c in self.chiamate() if c["ferma"] == "sempre"]) >= 2 else None)(
            self.s.json("GET", "/api/extra/gestione/testi")), 40, 0.2)
        log = self.s.leggi_log()
        self.assertIsNotNone(j, "%r\n%s" % (self.s.json("GET", "/api/extra/gestione/testi"), log[-3000:]))
        self.assertNotIn("Whisper aspetta", log)
        self.assertFalse((j["whisper"].get("pausa") or ""), j["whisper"])
        dtw = [c["dtw"] for c in self.chiamate() if c["ferma"] == "dtw"]
        self.assertEqual(dtw, [True, False])   # con il DTW si ferma, senza riesce
        self.assertEqual([c["dtw"] for c in self.chiamate() if c["ferma"] == "sempre"][:2], [True, False])
        r = self.s.json("GET", "/api/extra/testi/" + self.ids["Si ferma col DTW"])
        self.assertEqual((r["stato"], r["fonte"]), ("ok", "voce"))
        self.assertEqual(" ".join(x["testo"] for x in r["righe"]).split(),
                         ["canto", "lento", "piano", "sotto", "la", "luna", "che", "sale"])
        self.assertEqual(self.s.json("GET", "/api/extra/testi/" + self.ids["Normale"])["fonte"], "voce")
        self.assertIn("non riuscito", log)
        self.assertIn("segnale 6", log)
        # il brano che non riesce non è «fatto» (Whisper lo riproverà più tardi, come gli altri errori del brano)
        self.assertNotEqual(self.s.json("GET", "/api/extra/testi/" + self.ids["Si ferma sempre"]).get("allineamento"), "fatto")


# ----- LRCLIB sovraccarico: la ricerca esatta risponde «occupato» (503 ServerOverloaded) per i brani che non ha già
# pronti, mentre la ricerca a parole spesso risponde; e la ricerca a parole si rompe con i due punti nel titolo -----

class FintoLrclibOccupato(http.server.BaseHTTPRequestHandler):
    """LRCLIB come la sera del 30/10: /api/get sempre 503; /api/search 503 con «:» nel titolo (sintassi di Tantivy) o
    per «Tutto occupato», se no i brani qui sotto. Ricorda le richieste."""
    chieste = []
    VOCI = {"occupato esatto": {"id": 21, "trackName": "Occupato esatto", "artistName": "Anna", "duration": 120.0,
                                "instrumental": False, "plainLyrics": "Prima\nSeconda",
                                "syncedLyrics": "[00:02.00]Prima\n[00:04.00]Seconda"},
            "brahms lied del mattino": {"id": 22, "trackName": "Brahms: Lied del mattino", "artistName": "Coro",
                                        "duration": 100.0, "instrumental": False, "plainLyrics": "Guten Morgen",
                                        "syncedLyrics": "[00:03.00]Guten Morgen"}}

    def manda(self, stato, d):
        dati = json.dumps(d).encode("utf-8")
        self.send_response(stato)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        FintoLrclibOccupato.chieste.append((u.path, q))
        titolo = q.get("track_name", "")
        occupato = {"message": "The server is busy, please retry in a moment", "name": "ServerOverloaded", "statusCode": 503}
        if u.path == "/api/get" or ":" in titolo or titolo == "Tutto occupato":
            return self.manda(503, occupato)
        v = self.VOCI.get(" ".join(titolo.lower().split()))
        return self.manda(200, [v] if v else [])

    def log_message(self, *x):
        pass


class TestLrclibOccupato(unittest.TestCase):
    """Con LRCLIB sovraccarico il testo arriva lo stesso dalla ricerca a parole (senza i due punti, che la rompono); se è
    occupato anche quella, il brano non diventa «nessun testo» per una settimana: è un errore e si riprova."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-lrclib-occupato-")
        cls.c = prepara_cartelle(cls.base)
        for artista, titolo, ms in (("Anna", "Occupato esatto", 120000), ("Coro", "Brahms: Lied del mattino", 100000),
                                    ("Duo", "Tutto occupato", 90000)):
            mp3_con_testo(os.path.join(cls.c["musica"], "%s - %s.mp3" % (artista, titolo.replace(":", ""))), titolo, artista,
                          "", ms)
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoLrclibOccupato)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        FintoLrclibOccupato.chieste = []
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": "http://127.0.0.1:%d" % cls.web.server_address[1],
                                                   "ATLANTE_TESTI_ATTESA": "30", "no_proxy": "127.0.0.1,localhost"}):
            cls.s = Server(cls.base, cls.c).avvia()
        brani = aspetta(lambda: (lambda b: b if len(b) == 3 else None)(cls.s.json("GET", "/api/musica/catalogo")["brani"]), 30)
        cls.id = {x["title"]: x["id"] for x in brani or []}

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.base, ignore_errors=True)

    def chiedi(self, titolo):
        """La risposta finale (non «in arrivo»): (codice, JSON)."""
        def finale():
            st, _, b = self.s.get("/api/extra/testi/" + self.id[titolo])
            j = json.loads(b.decode("utf-8"))
            return None if j.get("stato") == "in arrivo" else (st, j)
        return aspetta(finale, 40, 0.3)

    def test_occupato_dalla_ricerca(self):
        st, r = self.chiedi("Occupato esatto")
        self.assertEqual((st, r["stato"], r["sincronizzato"], r["fonte"]), (200, "ok", True, "lrclib"))
        self.assertEqual([(x["t"], x["testo"]) for x in r["righe"]], [(2.0, "Prima"), (4.0, "Seconda")])

    def test_due_punti_tolti_dalla_ricerca(self):
        st, r = self.chiedi("Brahms: Lied del mattino")
        self.assertEqual((st, r["stato"], r["sincronizzato"]), (200, "ok", True), r)
        cercati = [q["track_name"] for p, q in FintoLrclibOccupato.chieste if p == "/api/search" and "Lied" in q["track_name"]]
        self.assertTrue(cercati)
        self.assertFalse([t for t in cercati if ":" in t], cercati)

    def test_tutto_occupato_non_e_nessun_testo(self):
        st, r = self.chiedi("Tutto occupato")
        self.assertEqual(st, 503, r)   # «riprova più tardi», non «nessun testo» (che varrebbe una settimana)
        self.assertIn("LRCLIB", r.get("errore", ""))


class FintoAltreFonti(http.server.BaseHTTPRequestHandler):
    """LRCLIB, NetEase e lyrics.ovh finti sullo stesso indirizzo: LRCLIB non ha niente; NetEase ha «Albachiara» a tempo
    (con i crediti in testa) e un «Solo testo» di durata sbagliata; lyrics.ovh ha «Solo testo» senza tempi."""
    chieste = []

    def manda(self, stato, d):
        dati = json.dumps(d).encode("utf-8")
        self.send_response(stato)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(dati)))
        self.end_headers()
        self.wfile.write(dati)

    def do_GET(self):
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        FintoAltreFonti.chieste.append((u.path, q))
        if u.path == "/api/get":
            return self.manda(404, {"code": 404})
        if u.path == "/api/search":
            return self.manda(200, [])
        if u.path == "/api/search/get":   # NetEase
            canzoni = []
            if "Albachiara" in q.get("s", ""):
                canzoni = [{"id": 11, "name": "Albachiara (Live)", "artists": [{"name": "Vasco Rossi"}], "duration": 300000},
                           {"id": 12, "name": "Albachiara", "artists": [{"name": "Vasco Rossi"}], "duration": 244500},
                           {"id": 13, "name": "Albachiara", "artists": [{"name": "Un altro"}], "duration": 244000}]
            if "Solo testo" in q.get("s", ""):
                canzoni = [{"id": 21, "name": "Solo testo", "artists": [{"name": "Duo"}], "duration": 200000}]
            return self.manda(200, {"result": {"songs": canzoni}, "code": 200})
        if u.path == "/api/song/lyric":
            if q.get("id") == "12":
                return self.manda(200, {"lrc": {"lyric": "[00:00.00] 作词 : Vasco Rossi\n[00:01.00] 作曲 : Vasco Rossi\n"
                                                         "[00:21.18]Ti addormenti di sera\n[00:22.93]Ti risvegli col sole\n"
                                                         "[00:25.57]Sei chiara come un'alba\n[00:28.10]Sei fresca come l'aria\n"}})
            return self.manda(200, {"nolyric": True})
        if u.path == "/v1/Duo/Solo%20testo":   # lyrics.ovh
            return self.manda(200, {"lyrics": "Paroles de la chanson Solo testo par Duo\n[Verse 1]\nPrima riga\nSeconda riga\n\n"
                                              "[Ritornello]\nTerza riga\nQuarta riga"})
        if u.path.startswith("/v1/"):
            return self.manda(404, {"error": "No lyrics found"})
        self.manda(404, {})

    def log_message(self, *x):
        pass


class TestTestiAltreFonti(unittest.TestCase):
    """Quando LRCLIB non ha il testo: NetEase (a tempo, solo con titolo, artista e durata giusti, senza i crediti) e poi
    lyrics.ovh (senza tempi, senza intestazioni). Un «nessun testo» di prima delle altre fonti si chiede solo a loro."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-altre-fonti-")
        cls.c = prepara_cartelle(cls.base)
        for artista, titolo, ms in (("Vasco Rossi", "Albachiara", 244000), ("Duo", "Solo testo", 180000),
                                    ("Nessuno", "Niente da nessuna parte", 150000)):
            mp3_con_testo(os.path.join(cls.c["musica"], "%s - %s.mp3" % (artista, titolo)), titolo, artista, "", ms)
        cls.web = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoAltreFonti)
        threading.Thread(target=cls.web.serve_forever, daemon=True).start()
        FintoAltreFonti.chieste = []
        cls.url = "http://127.0.0.1:%d" % cls.web.server_address[1]
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": cls.url, "ATLANTE_TESTI_ALTRE": cls.url,
                                                   "ATLANTE_TESTI_ATTESA": "30", "no_proxy": "127.0.0.1,localhost"}):
            cls.s = Server(cls.base, cls.c).avvia()
        brani = aspetta(lambda: (lambda b: b if len(b) == 3 else None)(cls.s.json("GET", "/api/musica/catalogo")["brani"]), 30)
        cls.id = {x["title"]: x["id"] for x in brani or []}

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.web.shutdown()
        cls.web.server_close()
        shutil.rmtree(cls.base, ignore_errors=True)

    def chiedi(self, titolo):
        def finale():
            st, _, b = self.s.get("/api/extra/testi/" + self.id[titolo])
            j = json.loads(b.decode("utf-8"))
            return None if j.get("stato") == "in arrivo" else (st, j)
        return aspetta(finale, 40, 0.3)

    def test_netease_a_tempo(self):
        st, r = self.chiedi("Albachiara")
        self.assertEqual((st, r["stato"], r["sincronizzato"], r["fonte"]), (200, "ok", True, "netease"), r)
        self.assertEqual([(x["t"], x["testo"]) for x in r["righe"] if x["testo"]][:2], [(21.18, "Ti addormenti di sera"),
                                                                                       (22.93, "Ti risvegli col sole")])
        self.assertFalse([x for x in r["righe"] if "作" in x["testo"]])   # i crediti no
        chiesti = [q.get("id") for p, q in FintoAltreFonti.chieste if p == "/api/song/lyric"]
        self.assertIn("12", chiesti)
        self.assertNotIn("11", chiesti)   # «(Live)» con un'altra durata: no
        self.assertNotIn("13", chiesti)   # un altro artista: no

    def test_lyricsovh_senza_tempi(self):
        st, r = self.chiedi("Solo testo")
        self.assertEqual((st, r["stato"], r["sincronizzato"], r["fonte"]), (200, "ok", False, "lyricsovh"), r)
        testi = [x["testo"] for x in r["righe"] if x["testo"]]
        self.assertEqual(testi, ["Prima riga", "Seconda riga", "Terza riga", "Quarta riga"])
        self.assertFalse([p for p, q in FintoAltreFonti.chieste if p == "/api/song/lyric" and q.get("id") == "21"])   # durata sbagliata

    def test_nessuno_e_vecchi_senza_testo(self):
        st, r = self.chiedi("Niente da nessuna parte")
        self.assertEqual((st, r["stato"]), (200, "nessuno"), r)
        m = modulo_server("musica_libreria_altre_fonti")
        self.assertTrue(m._serve_altre({"stato": "nessuno", "quando": 1}))
        self.assertTrue(m._serve_altre({"stato": "ok", "semplice": "a\nb"}))
        self.assertFalse(m._serve_altre({"stato": "ok", "lrc": "[00:01.00]a"}))
        self.assertFalse(m._serve_altre({"stato": "nessuno", "fv": m.TESTI_FONTI_V}))
        # un «nessun testo» di prima: solo NetEase e lyrics.ovh, LRCLIB non si richiede
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": self.url, "ATLANTE_TESTI_ALTRE": self.url,
                                                   "ATLANTE_LRCLIB_INTERVALLO": "0", "no_proxy": "127.0.0.1,localhost"}):
            prima = len(FintoAltreFonti.chieste)
            f = os.path.join(self.base, "una-voce.json")
            rec = m._testi_lrclib_cerca(f, "c" * 24, "Albachiara", "Vasco Rossi", "", 244.0, True,
                                        {"stato": "nessuno", "quando": 1})
        self.assertEqual((rec["fonte"], rec["fv"]), ("netease", m.TESTI_FONTI_V))
        nuove = [p for p, q in FintoAltreFonti.chieste[prima:]]
        self.assertNotIn("/api/get", nuove)
        self.assertIn("/api/search/get", nuove)
        # le prove con un LRCLIB finto (senza ATLANTE_TESTI_ALTRE) non escono su Internet
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_LRCLIB": self.url}):
            os.environ.pop("ATLANTE_TESTI_ALTRE", None)
            self.assertTrue(m._altre_spente())
            self.assertEqual(m._testi_altre_fonti({"stato": "nessuno"}, "Albachiara", "Vasco Rossi", 244.0)["stato"], "nessuno")


class TestLrclibSoloQuesto(unittest.TestCase):
    """LRCLIB che risponde ma è «occupato» solo per un brano (LrclibSoloQuesto): la ricerca su tutta la libreria e Whisper
    lo riprovano più tardi e passano al prossimo, senza la pausa di 10 minuti per tutti (che resta quando LRCLIB non
    risponde proprio). Prima un brano così fermava tutto, ogni 10 minuti sullo stesso brano."""

    @classmethod
    def setUpClass(cls):
        cls.m = modulo_server("musica_libreria_solo_questo")
        cls.base = tempfile.mkdtemp(prefix="atlante-solo-questo-")
        cls.p = os.path.join(cls.base, "Coro - Lied.mp3")
        mp3_con_testo(cls.p, "Lied", "Coro", "", 100000)
        cls.b = {"id": "a1b2c3d4e5f60718", "title": "Lied", "artist": "Coro", "album": "", "duration": 100.0, "_p": cls.p,
                 "_f": "1:1"}
        cls.m.LIB = FintaLibreria([cls.b])
        cls.m.LIB.percorsi = {cls.b["id"]: cls.p}
        cls.m.CONF["cache"] = os.path.join(cls.base, "cache")

    @classmethod
    def tearDownClass(cls):
        cls.m.LIB = None
        shutil.rmtree(cls.base, ignore_errors=True)

    def lavoro(self, errore):
        t = self.m.Testi(tempfile.mkdtemp(dir=self.base))
        t.schede[self.b["id"]] = {"v": self.m.TESTI_V, "f": "1:1", "t": "Lied", "a": "Coro", "s": "ok", "al": "attesa", "aln": 0}

        def solleva(*a, **k):
            raise errore
        return t, unittest.mock.patch.object(self.m, "testi_brano", solleva)

    def test_ricerca(self):
        t, finto = self.lavoro(self.m.LrclibSoloQuesto(503, "occupato solo per questo brano"))
        with finto:
            t.cerca(self.b["id"], self.b, {})
        self.assertEqual((t.pausa_rete, t.schede[self.b["id"]]["s"]), (0.0, "errore"))   # si riprova tra un'ora, gli altri subito
        t, finto = self.lavoro(self.m.ErroreExtra(503, "LRCLIB non risponde"))
        with finto:
            t.cerca(self.b["id"], self.b, {})
        self.assertGreater(t.pausa_rete, time.time())   # LRCLIB giù davvero: tutti aspettano, come prima

    def test_whisper(self):
        t, finto = self.lavoro(self.m.LrclibSoloQuesto(503, "occupato solo per questo brano"))
        with finto:
            self.assertFalse(t.allinea(self.b["id"], self.b))
        s = t.schede[self.b["id"]]
        self.assertEqual((s["al"], s.get("aln", 0), t.pausa_voce, t.pausa_rete), ("errore", 0, 0.0, 0.0))   # non conta
        t, finto = self.lavoro(self.m.ErroreExtra(503, "LRCLIB non risponde"))
        with finto:
            self.assertFalse(t.allinea(self.b["id"], self.b))
        self.assertGreater(t.pausa_voce, time.time())

    def test_domanda_di_controllo(self):
        """Ricerca esatta e ricerca a parole «occupate» per un brano: se LRCLIB risponde a un brano che ha di sicuro
        pronto (Bohemian Rhapsody), è quel brano (LrclibSoloQuesto); se no LRCLIB è giù (pausa per tutti). Al più una
        domanda di controllo al minuto."""
        chieste = []

        def finto(vivo):
            def chiedi(percorso, parametri, riprova=True, sfondo=False):
                chieste.append((percorso, parametri.get("track_name")))
                if parametri.get("track_name") == self.m.LRCLIB_CONTROLLO["track_name"] and vivo:
                    return {"id": 1, "trackName": "Bohemian Rhapsody", "syncedLyrics": "[00:01.00]Is this the real life"}
                raise self.m.ErroreExtra(503, "Il sito dei testi (LRCLIB) ha risposto con un errore (503): riprova più tardi")
            return unittest.mock.patch.object(self.m, "_lrclib_chiedi", chiedi)
        self.m._LRCLIB_VIVO[:] = [0.0, False]
        with finto(True):
            with self.assertRaises(self.m.LrclibSoloQuesto):
                self.m._lrclib_cerca("IV. Recitativo. Ach, schmelze doch", "Bach Collegium", "", 120)
            with self.assertRaises(self.m.LrclibSoloQuesto):   # subito dopo: senza un'altra domanda di controllo
                self.m._lrclib_cerca("V. Aria", "Bach Collegium", "", 200)
        self.assertEqual([c for c in chieste if c[1] == "Bohemian Rhapsody"], [("/api/get", "Bohemian Rhapsody")])
        self.m._LRCLIB_VIVO[:] = [0.0, False]
        with finto(False):
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.m._lrclib_cerca("IV. Recitativo. Ach, schmelze doch", "Bach Collegium", "", 120)
            self.assertNotIsInstance(e.exception, self.m.LrclibSoloQuesto)   # LRCLIB giù davvero: pausa per tutti


# ---------- trasloco nel cloud (api/extra/trasloco, Trasloco, --cloud) ----------
# Un Mac di prova (il server vero, in un processo) e il cloud (la classe Trasloco, qui dentro) con un tailscale finto che
# tiene due dispositivi nella stessa rete: i nomi sono unici come in Tailscale (un nome ancora preso dà «<nome>-1»).
# I percorsi del Mac sul cloud vanno sotto una cartella di prova (`radice`): sul cloud vero sono gli stessi del Mac.

FINTO_TAILSCALE_RETE = r'''
import fcntl, json, os, re, sys
a = sys.argv[1:]
cart, io = os.environ["FINTO_RETE"], os.environ["FINTO_NODO"]
DOMINIO = "tail1b5bf3.ts.net"
with open(os.path.join(cart, "rete.lock"), "w") as chiave:
    fcntl.flock(chiave, fcntl.LOCK_EX)
    fs = os.path.join(cart, "rete.json")
    with open(fs) as f:
        st = json.load(f)
    with open(os.path.join(cart, "tailscale-%s.log" % io), "a") as f:
        f.write(json.dumps(a) + "\n")
    me = st["nodi"][io]
    serve = me.setdefault("serve", {})

    def host(n):
        return "%s.%s" % (n["dns"], DOMINIO)

    def salva():
        with open(fs + ".tmp", "w") as f:
            json.dump(st, f)
        os.replace(fs + ".tmp", fs)

    def voce(n):
        return {"HostName": n["dns"], "DNSName": host(n) + ".", "OS": n["os"], "Online": n.get("acceso", True),
                "TailscaleIPs": [n["ip"]]}

    if a == ["status", "--json"]:
        print(json.dumps({"BackendState": "Running", "Self": voce(me), "MagicDNSSuffix": DOMINIO,
                          "Peer": {"nodekey:" + k: voce(n) for k, n in st["nodi"].items() if k != io}}))
    elif a in (["funnel", "status", "--json"], ["serve", "status", "--json"]):
        print(json.dumps(serve))
    elif len(a) == 2 and a[0] == "set" and a[1].startswith("--hostname="):
        if st.get("rifiuta_set", {}).get(io):
            sys.stderr.write("permesso negato\n")
            sys.exit(1)
        nome = a[1].split("=", 1)[1]
        if not st.get("manuale", {}).get(io):   # nome scelto a mano nel pannello: il nome nella rete non cambia
            altri = {n["dns"] for k, n in st["nodi"].items() if k != io}
            me["dns"] = nome if nome not in altri else nome + "-1"
        salva()
    elif a == ["serve", "reset"]:
        me["serve"] = {}
        salva()
    elif (len(a) == 4 and a[0] in ("serve", "funnel") and a[1] == "--bg" and re.match(r"^--https=\d+$", a[2])
          and re.match(r"^http://127\.0\.0\.1:\d+$", a[3])):
        if a[0] == "funnel" and st.get("funnel_vietato", {}).get(io):
            print("Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n  https://login.tailscale.com/f/funnel?node=nF\n")
            sys.exit(1)
        porta = a[2].split("=")[1]
        hp = "%s:%s" % (host(me), porta)
        serve.setdefault("TCP", {})[porta] = {"HTTPS": True}
        serve.setdefault("Web", {})[hp] = {"Handlers": {"/": {"Proxy": a[3]}}}
        if a[0] == "funnel":
            serve.setdefault("AllowFunnel", {})[hp] = True
        salva()
    else:
        sys.stderr.write("comando sconosciuto al finto: %r\n" % a)
        sys.exit(2)
'''


class ProvaTrasloco:
    """Il Mac di prova: musica, cache con file da copiare e da lasciare, un collegamento come le playlist del Mac."""

    @classmethod
    def prepara_mac(cls, nodi_extra=None, extra=()):
        cls.base = tempfile.mkdtemp(prefix="atlante-trasloco-")
        cls.c = prepara_cartelle(cls.base)
        cls.rete = os.path.join(cls.base, "rete")
        os.makedirs(cls.rete)
        p = os.path.join(cls.c["bin"], "tailscale")
        with open(p, "w", encoding="utf-8") as f:
            f.write("#!%s\n%s" % (sys.executable, FINTO_TAILSCALE_RETE))
        os.chmod(p, 0o755)
        mus = cls.c["musica"]
        os.makedirs(os.path.join(mus, "Artista", "Album"))
        cls.scrivi(os.path.join(mus, "Artista", "Album", "01 Uno.mp3"), mp3_finto("Uno", "Artista", "Album"))
        cls.scrivi(os.path.join(mus, "Artista", "Album", "02 Due.mp3"), mp3_finto("Due", "Artista", "Album", 40))
        cls.scrivi(os.path.join(mus, "Artista", "Album", "cover.jpg"), b"\xff\xd8\xff" + bytes(300))
        cls.scrivi(os.path.join(mus, ".nascosto.mp3"), MP3_FINTO)                 # nascosto: non si copia
        cls.scrivi(os.path.join(mus, "Artista", "Album", "03 Tre.mp3.part"), b"a meta")   # a metà: non si copia
        os.symlink(os.path.join(mus, "Artista", "Album", "01 Uno.mp3"), os.path.join(mus, "Collegato.mp3"))
        os.symlink("/etc", os.path.join(mus, "Fuori"))                            # una cartella collegata: non si entra
        cache = cls.c["cache"]
        cls.scrivi(os.path.join(cache, "liste", "samuele.json"), b'{"playlist": []}')
        cls.scrivi(os.path.join(cache, "extra", "tmp", "scarto.bin"), b"x" * 50)          # temporaneo: no
        cls.scrivi(os.path.join(cache, "auto", "python", "bin", "python3"), b"#!/bin/sh")  # programma del Mac: no
        cls.scrivi(os.path.join(cache, "auto", "token.json"), b'{"sessione": 1}')          # la sessione sì
        cls.scrivi(os.path.join(cache, "trasloco.json"), b'{"fatto": true}')             # del Mac: no
        cls.s = Server(cls.base, cls.c, extra, ambiente={"FINTO_RETE": cls.rete, "FINTO_NODO": "mac",
                                                  "ATLANTE_TRASLOCO_ATTESA_NOME": "1", "ATLANTE_PROPRIETARI": None})
        porta = cls.s.porta
        mac = "mac-mini-di-samuele.tail1b5bf3.ts.net"
        web = lambda d: {"Handlers": {"/": {"Proxy": d}}}   # noqa: E731
        nodi = {"mac": {"dns": "mac-mini-di-samuele", "os": "macOS", "ip": "100.64.0.1", "serve": {
                    "TCP": {"8448": {"HTTPS": True}, "10000": {"HTTPS": True}, "8443": {"HTTPS": True}},
                    "Web": {mac + ":8448": web("http://127.0.0.1:%d" % porta), mac + ":10000": web("http://127.0.0.1:%d" % porta),
                            mac + ":8443": web("http://127.0.0.1:9")},   # Atlante Accessi: un altro programma
                    "AllowFunnel": {mac + ":10000": True, mac + ":8443": True}}},
                "cloud": {"dns": "atlante-cloud", "os": "linux", "ip": "100.64.0.2", "serve": {}},
                "iphone": {"dns": "iphone-di-samuele", "os": "iOS", "ip": "100.64.0.3"}}
        nodi.update(nodi_extra or {})
        cls.rete_scrivi({"nodi": nodi})
        cls.s.avvia()
        cls.m = modulo_server("musica_libreria_trasloco_" + cls.__name__)

    @classmethod
    def finisci(cls):
        cls.s.ferma()
        shutil.rmtree(cls.base, ignore_errors=True)

    @staticmethod
    def scrivi(p, dati):
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, "wb") as f:
            f.write(dati)

    @classmethod
    def rete_scrivi(cls, st):
        with open(os.path.join(cls.rete, "rete.json"), "w") as f:
            json.dump(st, f)

    @classmethod
    def rete_leggi(cls):
        with open(os.path.join(cls.rete, "rete.json")) as f:
            return json.load(f)

    def cloud(self, nome="cloud", **k):
        """Il Trasloco del cloud, con i percorsi del Mac sotto <base>/<nome>, contro il Mac di prova."""
        k.setdefault("margine", 0)
        k.setdefault("margine_altro", 0)
        return self.m.Trasloco(os.path.join(self.base, nome + "-stato"), da="http://127.0.0.1:%d/" % self.s.porta,
                               radice=os.path.join(self.base, nome), pausa=0, aspetta_nome=0.5, **k)

    def sul_cloud(self, t, p):
        return t.qui(p)

    def come_cloud(self):
        """Il tailscale finto, per i comandi lanciati da qui (il cloud), risponde come il dispositivo «cloud»."""
        return unittest.mock.patch.dict(os.environ, {"FINTO_RETE": self.rete, "FINTO_NODO": "cloud",
                                                     "PATH": self.c["bin"] + os.pathsep + os.environ.get("PATH", "")})


class TestTraslocoMac(ProvaTrasloco, unittest.TestCase):
    """Il Mac: l'elenco e i file per il cloud, solo per Samuele dalla rete Tailscale; la copia e le sue regole."""

    @classmethod
    def setUpClass(cls):
        cls.prepara_mac()

    @classmethod
    def tearDownClass(cls):
        cls.finisci()

    def elenco(self, **k):
        return self.s.json("GET", "/api/extra/trasloco/elenco", **k)

    def test_1_elenco(self):
        el = self.elenco()
        self.assertEqual(el["versione"], 1)
        nomi = [(a["nome"], a["radice"]) for a in el["aree"]]
        self.assertEqual(nomi[:3], [("stato", self.c["cache"]), ("musica", self.c["musica"]), ("musica", self.c["scaricati"])])
        self.assertEqual(nomi[-1], ("film", self.c["film"]))   # i film per ultimi
        self.assertIn(("altro", self.c["libri"]), nomi)
        stato = {v[0]: v for v in el["aree"][0]["file"]}
        self.assertIn("liste/samuele.json", stato)
        self.assertIn("auto/token.json", stato)
        for no in ("extra/tmp/scarto.bin", "auto/python/bin/python3", "trasloco.json"):
            self.assertNotIn(no, stato)
        mus = {v[0]: v for v in el["aree"][1]["file"]}
        uno = os.path.join(self.c["musica"], "Artista", "Album", "01 Uno.mp3")
        st = os.stat(uno)
        self.assertEqual(mus["Artista/Album/01 Uno.mp3"], ["Artista/Album/01 Uno.mp3", st.st_size, st.st_mtime_ns])
        self.assertIn("Artista/Album/cover.jpg", mus)    # anche le copertine nelle cartelle
        self.assertEqual(mus["Collegato.mp3"], ["Collegato.mp3", -1, 0, uno])
        self.assertEqual(mus["Fuori"], ["Fuori", -1, 0, "/etc"])
        self.assertNotIn(".nascosto.mp3", mus)
        self.assertNotIn("Artista/Album/03 Tre.mp3.part", mus)
        self.assertFalse(any(k.startswith("Fuori/") for k in mus))   # nella cartella collegata non si entra
        self.assertEqual((el["porta"], el["nome"], el["sistema"]), (self.s.porta, "mac-mini-di-samuele.tail1b5bf3.ts.net", sys.platform))
        self.assertIn("--porta", el["argv"])
        self.assertEqual(el["home"], os.path.expanduser("~"))
        self.assertEqual(sorted((v["porta"], v["funnel"]) for v in el["serve"]), [(8443, True), (8448, False), (10000, True)])
        self.assertEqual(el["suonano"], 0)
        # compresso a chi lo chiede (con 50 000 file sono MB)
        st_, h, b = self.s.get("/api/extra/trasloco/elenco", intest={"Accept-Encoding": "gzip"})
        self.assertEqual((st_, h.get("Content-Encoding")), (200, "gzip"))
        self.assertEqual(json.loads(gzip.decompress(b))["versione"], 1)

    def test_2_solo_samuele_dalla_rete(self):
        # dalla rete Tailscale, come Samuele (tailscale serve aggiunge chi è): sì
        self.elenco(intest={"X-Forwarded-For": "100.64.0.2", "Tailscale-User-Login": "samuele@example.com"})
        # da Internet (Funnel, con il nome del Mac): serve la password...
        nome = "mac-mini-di-samuele.tail1b5bf3.ts.net:10000"
        fuori = dict(FUNNEL, Host=nome, **{"X-Forwarded-Host": nome})
        self.assertEqual(self.s.get("/api/extra/trasloco/elenco", intest=fuori)[0], 401)
        # ...e anche con il biscotto di Samuele (la password giusta) il trasloco da Internet no
        r = subprocess.run([sys.executable, "-I", SERVER, "--imposta-password", "--cache", self.c["cache"]],
                           input=b"password-di-prova\n", stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout)
        st, h, _ = richiesta(self.s.porta, "POST", "/accesso", b"nome=Atlante+Musica&password=password-di-prova",
                             intest=dict(fuori, **{"Content-Type": "application/x-www-form-urlencoded",
                                                   "Origin": "https://" + nome}))
        biscotto = next((v.split(";")[0] for v in h.get_all("Set-Cookie") or [] if v.startswith("am_accesso=")), "")
        self.assertTrue(biscotto, (st, h.get_all("Set-Cookie")))
        st, _, b = self.s.get("/api/extra/trasloco/elenco", intest=dict(fuori, Cookie=biscotto))
        self.assertEqual(st, 403, b)
        self.assertIn("rete Tailscale", json.loads(b)["errore"])
        # a che punto è sì (la Gestione lo mostra anche da Internet: non dice niente dei file)
        st, _, b = self.s.get("/api/extra/trasloco/stato", intest=dict(fuori, Cookie=biscotto))
        self.assertEqual((st, json.loads(b)["luogo"]), (200, "mac"))
        # un percorso fuori dall'area, un'area che non c'è, un collegamento verso fuori
        a = quote(self.c["musica"])
        for r, codice in (("../cache/liste/samuele.json", 400), ("/etc/passwd", 400), ("Artista//Album", 400),
                          ("Fuori/hostname", 404), ("Collegato.mp3", 200)):
            self.assertEqual(self.s.get("/api/extra/trasloco/file?a=%s&r=%s" % (a, quote(r)))[0], codice, r)
        self.assertEqual(self.s.get("/api/extra/trasloco/file?a=%s&r=passwd" % quote("/etc"))[0], 404)

    def test_3_file_con_range(self):
        uno = os.path.join(self.c["musica"], "Artista", "Album", "01 Uno.mp3")
        with open(uno, "rb") as f:
            dati = f.read()
        q = "/api/extra/trasloco/file?a=%s&r=%s" % (quote(self.c["musica"]), quote("Artista/Album/01 Uno.mp3"))
        st, h, b = self.s.get(q)
        self.assertEqual((st, b, h["X-Atlante-Mtime-Ns"]), (200, dati, str(os.stat(uno).st_mtime_ns)))
        st, h, b = self.s.get(q, intest={"Range": "bytes=10-"})
        self.assertEqual((st, b), (206, dati[10:]))

    def test_4_copia(self):
        t = self.cloud("copia")
        self.assertTrue(t.giro())
        uno = os.path.join(self.c["musica"], "Artista", "Album", "01 Uno.mp3")
        qui = t.qui(uno)
        with open(uno, "rb") as f, open(qui, "rb") as g:
            self.assertEqual(f.read(), g.read())
        self.assertEqual(os.stat(qui).st_mtime_ns, os.stat(uno).st_mtime_ns)   # la stessa data: la stessa firma
        self.assertTrue(os.path.isfile(t.qui(os.path.join(self.c["cache"], "liste", "samuele.json"))))
        self.assertTrue(os.path.isfile(t.qui(os.path.join(self.c["cache"], "auto", "token.json"))))
        for no in (os.path.join(self.c["cache"], "extra", "tmp", "scarto.bin"), os.path.join(self.c["cache"], "trasloco.json"),
                   os.path.join(self.c["musica"], ".nascosto.mp3")):
            self.assertFalse(os.path.exists(t.qui(no)), no)
        # i collegamenti uguali (un percorso assoluto del Mac è lo stesso percorso sul cloud)
        self.assertEqual(os.readlink(t.qui(os.path.join(self.c["musica"], "Collegato.mp3"))), qui)
        self.assertEqual(os.readlink(t.qui(os.path.join(self.c["musica"], "Fuori"))), t.qui("/etc"))
        self.assertTrue(os.path.isdir(t.qui(os.path.expanduser("~"))))
        # le opzioni del server del Mac per il server vero del cloud (senza --app)
        with open(os.path.join(t.cartella, "avvio.json"), encoding="utf-8") as f:
            avvio = json.load(f)
        self.assertEqual(avvio["porta"], self.s.porta)
        self.assertIn(self.c["musica"], avvio["argv"])
        self.assertNotIn("--app", avvio["argv"])
        self.assertEqual(avvio["home"], os.path.expanduser("~"))
        self.assertEqual(t.vedi()["fase"], "completa")
        # un secondo giro non copia niente
        self.assertTrue(t.giro())
        self.assertEqual(t.vedi()["nuovi"], 0)
        # cambiato sul Mac: si ricopia; tolto dal Mac: si toglie; nuovo: arriva
        due = os.path.join(self.c["musica"], "Artista", "Album", "02 Due.mp3")
        with open(due, "ab") as f:
            f.write(b"\x00" * 1000)
        os.utime(due, ns=(os.stat(due).st_atime_ns, os.stat(due).st_mtime_ns + 5 * 10 ** 9))
        nuovo = os.path.join(self.c["musica"], "Nuovo", "04 Quattro.mp3")
        self.scrivi(nuovo, mp3_finto("Quattro", "Nuovo"))
        cover = os.path.join(self.c["musica"], "Artista", "Album", "cover.jpg")
        os.rename(cover, cover + ".via")   # sul Mac un nome nuovo: sul cloud il vecchio va via, il nuovo arriva
        try:
            self.assertTrue(t.giro())
            self.assertEqual(os.path.getsize(t.qui(due)), os.path.getsize(due))
            self.assertEqual(os.stat(t.qui(due)).st_mtime_ns, os.stat(due).st_mtime_ns)
            self.assertTrue(os.path.isfile(t.qui(nuovo)))
            self.assertFalse(os.path.exists(t.qui(cover)))
            self.assertTrue(os.path.isfile(t.qui(cover + ".via")))
        finally:
            os.rename(cover + ".via", cover)
            os.unlink(nuovo)
            os.rmdir(os.path.dirname(nuovo))
        # un pezzo arrivato in un giro di prima si riprende con Range
        mt = os.stat(uno).st_mtime_ns
        os.unlink(qui)
        with open(uno, "rb") as f:
            dati = f.read()
        with open("%s.%d.trasloco-parte" % (qui, mt), "wb") as f:
            f.write(dati[:100])
        self.assertTrue(t.giro())
        with open(qui, "rb") as g:
            self.assertEqual(g.read(), dati)
        self.assertFalse(os.path.exists("%s.%d.trasloco-parte" % (qui, mt)))
        # cambiato sul Mac dopo l'elenco (un file che cambia di continuo): arriva la versione di adesso, con la sua data
        reg = os.path.join(self.c["cache"], "registro-prova.log")
        self.scrivi(reg, b"riga 1\n")
        vecchio = t.trova_mac()
        reg_mt = os.stat(reg).st_mtime_ns
        with open(reg, "ab") as f:
            f.write(b"riga 2\n")
        os.utime(reg, ns=(reg_mt, reg_mt + 7 * 10 ** 9))
        with unittest.mock.patch.object(t, "_leggi_elenco", return_value=vecchio):
            self.assertTrue(t.giro())
        with open(t.qui(reg), "rb") as g:
            self.assertEqual(g.read(), b"riga 1\nriga 2\n")
        self.assertEqual(os.stat(t.qui(reg)).st_mtime_ns, reg_mt + 7 * 10 ** 9)
        os.unlink(reg)
        # un pezzo di una versione vecchia non si attacca a quella nuova: si butta e al giro dopo si copia da capo
        vecchio = t.trova_mac()
        mt2 = os.stat(due).st_mtime_ns
        os.unlink(t.qui(due))
        with open(due, "rb") as f:
            prima = f.read()
        with open("%s.%d.trasloco-parte" % (t.qui(due), mt2), "wb") as f:
            f.write(prima[:50])
        with open(due, "ab") as f:
            f.write(b"\x02" * 300)
        os.utime(due, ns=(mt2, mt2 + 3 * 10 ** 9))
        with unittest.mock.patch.object(t, "_leggi_elenco", return_value=vecchio):
            self.assertFalse(t.giro())
        self.assertFalse(os.path.exists("%s.%d.trasloco-parte" % (t.qui(due), mt2)))
        self.assertTrue(t.giro())
        with open(due, "rb") as f, open(t.qui(due), "rb") as g:
            self.assertEqual(f.read(), g.read())

    def test_5_senza_spazio(self):
        t = self.cloud("pieno", margine=10 ** 18, margine_altro=10 ** 18)   # nessun disco ha tanto spazio: la musica non sta
        self.assertFalse(t.giro())
        st = t.vedi()
        self.assertGreater(st["senza_spazio"], 0)
        self.assertEqual(st["fase"], "copia")
        self.assertIn("non stanno sul disco", st["testo"])

    def test_6_mac_spento(self):
        t = self.m.Trasloco(os.path.join(self.base, "spento-stato"), da="http://127.0.0.1:%d/" % porta_libera(),
                            radice=os.path.join(self.base, "spento"), margine=0, pausa=0)
        self.assertFalse(t.giro())
        self.assertEqual(t.vedi()["fase"], "mac")
        with open(os.path.join(t.cartella, "trasloco.json"), encoding="utf-8") as f:
            self.assertEqual(json.load(f)["fase"], "mac")

    def test_7_cloud_comando(self):
        d = os.path.join(self.base, "comando")
        os.makedirs(d)
        with open(os.path.join(d, "avvio.json"), "w", encoding="utf-8") as f:
            json.dump({"home": "/Users/samuele", "porta": 8790, "argv": [
                "/Volumes/Backup/Musica", "--porta", "8790", "--app", "/Users/samuele/Atlante/musica", "--cert=/x.crt",
                "--chiave", "/x.key", "--pubblico", "https://mac-mini-di-samuele.tail1b5bf3.ts.net:10000/"],
                "ambiente": {"ATLANTE_PROPRIETARI": "samuele@example.com", "ATLANTE_ASCOLTO": "0.0.0.0", "PATH": "/no"}}, f)
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_ASCOLTO": "0.0.0.0"}):
            args, env = self.m._cloud_comando(d, "/opt/atlante/musica/server/musica_libreria.py")
        self.assertEqual(args[1:], ["-I", "/opt/atlante/musica/server/musica_libreria.py", "/Volumes/Backup/Musica", "--porta",
                                    "8790", "--pubblico", "https://mac-mini-di-samuele.tail1b5bf3.ts.net:10000/"])
        self.assertEqual((env["HOME"], env["ATLANTE_PROPRIETARI"], env["ATLANTE_CLOUD"]), ("/Users/samuele", "samuele@example.com", d))
        self.assertNotIn("ATLANTE_ASCOLTO", env)   # sul cloud solo 127.0.0.1: davanti c'è tailscale serve
        self.assertNotEqual(env.get("PATH"), "/no")
        self.assertEqual(env["ATLANTE_SPAZIO_MIN_GB"], "10")
        # il server vero sul cloud dice di essere lì (la Gestione lo mostra)
        with open(os.path.join(d, "trasloco.fatto"), "w", encoding="utf-8") as f:
            json.dump({"quando": 1764200000, "nome": "mac-mini-di-samuele"}, f)
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_CLOUD": d}):
            self.assertEqual(self.m._trasloco_stato_qui(), {"luogo": "cloud", "fatto": {"quando": 1764200000, "nome": "mac-mini-di-samuele"}})

    def test_8_pagina_durante_la_copia(self):
        porta, ferma = porta_libera(), threading.Event()
        d = os.path.join(self.base, "pagina")
        with unittest.mock.patch.dict(os.environ, {"ATLANTE_TRASLOCO_DA": "http://127.0.0.1:%d/" % porta_libera()}):
            fatto = []
            th = threading.Thread(target=lambda: fatto.append(self.m._modo_trasloco(d, porta, ferma)), daemon=True)
            th.start()
            try:
                aspetta(lambda: os.path.exists(os.path.join(d, "trasloco.json")), 10)
                st, h, b = richiesta(porta, "GET", "/api/extra/trasloco/stato")
                self.assertEqual((st, json.loads(b)["fase"]), (200, "mac"))
                st, h, b = richiesta(porta, "GET", "/")
                self.assertEqual(st, 200)
                self.assertIn("Atlante si sta trasferendo nel cloud", b.decode("utf-8"))
                self.assertIn("Il Mac non risponde", b.decode("utf-8"))
                self.assertEqual(richiesta(porta, "GET", "/api/musica/catalogo")[0], 503)
            finally:
                ferma.set()
                th.join(10)
        self.assertEqual(fatto, [1])


class TestTraslocoPassaggio(ProvaTrasloco, unittest.TestCase):
    """Il passaggio: il Mac si ferma, cede il nome, il cloud lo prende con gli stessi indirizzi; poi il Mac resta fermo."""

    @classmethod
    def setUpClass(cls):
        cls.prepara_mac()

    @classmethod
    def tearDownClass(cls):
        cls.finisci()

    def test_passaggio(self):
        t = self.cloud()
        self.assertTrue(t.giro())
        # qualcuno ascolta dal Mac: si aspetta
        t.elenco["suonano"] = 1
        self.assertFalse(t.passaggio())
        self.assertEqual(t.vedi()["fase"], "ascolto")
        self.s.json("POST", "/api/extra/liste", {"playlist": [], "dopo": 0})   # il Mac accetta ancora le modifiche
        t.elenco["suonano"] = 0
        with self.come_cloud():
            self.assertTrue(t.passaggio())
        rete = self.rete_leggi()["nodi"]
        self.assertEqual((rete["mac"]["dns"], rete["cloud"]["dns"]), ("mac-mini-di-samuele-casa", "mac-mini-di-samuele"))
        # sul cloud gli stessi indirizzi di Atlante sul Mac (non quello di Accessi), Funnel solo sulla 10000
        web = rete["cloud"]["serve"]
        h = "mac-mini-di-samuele.tail1b5bf3.ts.net"
        self.assertEqual(sorted(web["Web"]), [h + ":10000", h + ":8448"])
        self.assertEqual({k: v["Handlers"]["/"]["Proxy"] for k, v in web["Web"].items()},
                         {h + ":10000": "http://127.0.0.1:%d" % self.s.porta, h + ":8448": "http://127.0.0.1:%d" % self.s.porta})
        self.assertEqual(web["AllowFunnel"], {h + ":10000": True})
        self.assertTrue(os.path.exists(os.path.join(t.cartella, "trasloco.fatto")))
        self.assertEqual(t.vedi()["fase"], "fatto")
        # il Mac: fermo per le modifiche (anche dopo un riavvio), le letture vanno
        st = self.s.json("GET", "/api/extra/trasloco/stato")
        self.assertEqual((st["bloccato"], st["ceduto"]["vecchio"], st["ceduto"]["nuovo"], st["ceduto"]["fatto"]),
                         ("fatto", "mac-mini-di-samuele", "mac-mini-di-samuele-casa", True))
        self.assertEqual(st["copia"]["fase"], "completa")
        j = self.s.json("POST", "/api/extra/liste", {"playlist": [], "dopo": 0}, 503)
        self.assertIn("nel cloud", j["errore"])
        self.s.ferma()
        self.s.avvia()
        self.s.json("POST", "/api/extra/liste", {"playlist": [], "dopo": 0}, 503)
        self.assertEqual(self.s.get("/api/musica/catalogo")[0], 200)


class TestTraslocoAnnullato(ProvaTrasloco, unittest.TestCase):
    """Un passaggio che non riesce torna indietro: il Mac riprende il suo nome e accetta di nuovo le modifiche."""

    @classmethod
    def setUpClass(cls):
        cls.prepara_mac()

    @classmethod
    def tearDownClass(cls):
        cls.finisci()

    def setUp(self):
        st = self.rete_leggi()
        st["nodi"]["mac"]["dns"], st["nodi"]["cloud"]["dns"] = "mac-mini-di-samuele", "atlante-cloud"
        st.pop("manuale", None)
        self.rete_scrivi(st)

    def imposta(self, **k):
        st = self.rete_leggi()
        st.update(k)
        self.rete_scrivi(st)

    def controlla_tornato(self, t):
        rete = self.rete_leggi()["nodi"]
        self.assertEqual((rete["mac"]["dns"], rete["cloud"]["dns"]), ("mac-mini-di-samuele", "atlante-cloud"))
        self.assertFalse(os.path.exists(os.path.join(t.cartella, "trasloco.fatto")))
        self.assertEqual(t.vedi()["fase"], "errore")
        st = self.s.json("GET", "/api/extra/trasloco/stato")
        self.assertEqual((st["bloccato"], st["ceduto"]), ("", None))
        self.s.json("POST", "/api/extra/liste", {"playlist": [], "dopo": 0})   # le modifiche si accettano di nuovo

    def test_1_mac_con_nome_scelto_a_mano(self):
        self.imposta(manuale={"mac": True})
        t = self.cloud("a-mano")
        self.assertTrue(t.giro())
        with self.come_cloud():
            self.assertFalse(t.passaggio())
        self.assertIn("non ha cambiato nome", t.vedi()["testo"])
        self.controlla_tornato(t)

    def test_2_il_cloud_non_prende_il_nome(self):
        self.imposta(manuale={"cloud": True})
        t = self.cloud("senza-nome")
        self.assertTrue(t.giro())
        with self.come_cloud():
            self.assertFalse(t.passaggio())
        self.assertIn("non è passato al cloud", t.vedi()["testo"])
        self.controlla_tornato(t)

    def test_3_funnel_non_permesso_sul_cloud(self):
        self.imposta(funnel_vietato={"cloud": True})
        t = self.cloud("senza-funnel")
        self.assertTrue(t.giro())
        with self.come_cloud():
            self.assertFalse(t.passaggio())
        self.assertIn("funnel", t.vedi()["testo"])
        self.controlla_tornato(t)
        self.imposta(funnel_vietato={})


class TestTraslocoTrovaMac(ProvaTrasloco, unittest.TestCase):
    """Con «auto» il cloud cerca il Mac tra i dispositivi macOS accesi della rete Tailscale (qui nessuno risponde
    davvero all'indirizzo https: si guarda solo chi prova)."""

    @classmethod
    def setUpClass(cls):
        cls.prepara_mac({"macbook": {"dns": "macbook", "os": "macOS", "ip": "100.64.0.4", "acceso": False}})

    @classmethod
    def tearDownClass(cls):
        cls.finisci()

    def test_candidati(self):
        t = self.m.Trasloco(os.path.join(self.base, "auto-stato"), da="auto", pausa=0)
        with self.come_cloud():
            self.assertEqual(t._candidati(), ["https://mac-mini-di-samuele.tail1b5bf3.ts.net/",
                                              "https://mac-mini-di-samuele.tail1b5bf3.ts.net:8448/",
                                              "https://mac-mini-di-samuele.tail1b5bf3.ts.net:10000/"])


# oci finto (Oracle Cloud Shell): risponde come Oracle, una rete e una macchina alla volta; la macchina Arm all'inizio
# «Out of host capacity» per FINTO_PIENO tentativi. Scrive i comandi in oci.log e le cose create in oci.json.
FINTO_OCI = r"""
import json, os, sys
a = sys.argv[1:]
d = os.environ["FINTO_DIR"]
fs = os.path.join(d, "oci.json")
try:
    st = json.load(open(fs))
except (OSError, ValueError):
    st = {"lanci": 0}
with open(os.path.join(d, "oci.log"), "a") as f:
    f.write(json.dumps(a) + "\n")

def val(nome):
    return a[a.index(nome) + 1] if nome in a else None

def esce(x):
    json.dump(st, open(fs, "w"))
    print(x if isinstance(x, str) else json.dumps(x))
    sys.exit(0)

q = val("--query") or ""
cmd = " ".join(x for x in a[:3] if not x.startswith("-"))
if cmd == "iam region-subscription list":
    esce("eu-milan-1")
if cmd == "iam availability-domain list":
    esce(["xyz:EU-MILAN-1-AD-1", "xyz:EU-MILAN-1-AD-2"])
if cmd == "compute image list":
    esce("ocid1.image.ubuntu2404" if val("--operating-system-version") == "24.04" else "null")
for tipo in ("vcn", "internet-gateway", "subnet"):
    if cmd == "network %s list" % tipo:
        esce(st.get(tipo) or "null")
    if cmd == "network %s create" % tipo:
        st[tipo] = "ocid1.%s.uno" % tipo
        esce(st[tipo])
if cmd == "network vcn get":
    esce("ocid1.routetable.uno" if "route" in q else "ocid1.securitylist.uno")
if cmd == "network route-table update":
    st["strada"] = val("--route-rules")
    esce("{}")
if cmd == "network security-list get":
    esce([{"protocol": "6", "source": "0.0.0.0/0", "is-stateless": False,
           "tcp-options": {"destination-port-range": {"min": 22, "max": 22}, "source-port-range": None}}])
if cmd == "network security-list update":
    st["regole"] = json.load(open(val("--ingress-security-rules")[len("file://"):]))
    esce("{}")
if cmd == "compute instance list":
    esce(st.get("macchina") or "null")
if cmd == "compute instance launch":
    st["lanci"] += 1
    st["avvio"] = {k: val(k) for k in ("--shape", "--shape-config", "--boot-volume-size-in-gbs", "--availability-domain")}
    if st["lanci"] <= int(os.environ.get("FINTO_PIENO", "0")):
        json.dump(st, open(fs, "w"))
        sys.stderr.write('ServiceError: {"code": "InternalError", "message": "Out of host capacity.", "status": 500}\n')
        sys.exit(1)
    st["macchina"] = "ocid1.instance.uno"
    esce(st["macchina"])
if cmd == "compute instance get":
    esce("RUNNING" if "lifecycle" in q else "{}")
if cmd == "compute instance list-vnics":
    esce("203.0.113.10")
sys.stderr.write("comando sconosciuto al finto oci: %r\n" % a)
sys.exit(2)
"""


class TestCloudScript(unittest.TestCase):
    """server/cloud/: gli script si leggono (bash -n) e oracle.sh, con un oci finto, crea rete e macchina gratuite, riprova
    quando Oracle non ha macchine Arm libere, apre la porta di Tailscale, entra nella macchina e lancia installa.sh; una
    seconda volta non rifà niente."""

    CLOUD = os.path.join(QUI, "cloud")

    def test_1_sintassi(self):
        for n in ("oracle.sh", "installa.sh", "aggiorna-cloud.sh", "collega.sh"):
            r = subprocess.run(["bash", "-n", os.path.join(self.CLOUD, n)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            self.assertEqual(r.returncode, 0, n + ": " + r.stdout.decode("utf-8", "replace"))
        with open(os.path.join(self.CLOUD, "installa.sh"), encoding="utf-8") as f:
            testo = f.read()
        self.assertIn("--cloud $BASE/stato", testo)                  # il servizio parte nel modo trasloco
        self.assertIn('--https=10000 "http://127.0.0.1:$PORTA"', testo)   # Funnel solo sulla 10000
        self.assertNotRegex(testo, r"funnel[^\n]*--https=(443|8443)\b")

    def test_2_oracle(self):
        base = tempfile.mkdtemp(prefix="atlante-oracle-")
        self.addCleanup(shutil.rmtree, base, True)
        fbin, fdir = os.path.join(base, "bin"), os.path.join(base, "finto")
        os.makedirs(fbin)
        os.makedirs(fdir)
        for nome, codice in (("oci", FINTO_OCI),
                             ("ssh", "import json,os,sys\nopen(os.path.join(os.environ['FINTO_DIR'],'ssh.log'),'a').write(json.dumps(sys.argv[1:])+'\\n')"),
                             ("ssh-keygen", "import sys\nf=sys.argv[sys.argv.index('-f')+1]\nopen(f,'w').write('privata')\nopen(f+'.pub','w').write('ssh-ed25519 AAAA prova')")):
            p = os.path.join(fbin, nome)
            with open(p, "w", encoding="utf-8") as f:
                f.write("#!%s\n%s\n" % (sys.executable, codice))
            os.chmod(p, 0o755)
        env = dict(os.environ, PATH=fbin + os.pathsep + os.environ.get("PATH", ""), FINTO_DIR=fdir, HOME=base,
                   OCI_TENANCY="ocid1.tenancy.prova", ATLANTE_PAUSA="0", FINTO_PIENO="3")

        def lancia():
            r = subprocess.run(["bash", os.path.join(self.CLOUD, "oracle.sh")], env=env, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, timeout=120)
            return r.returncode, r.stdout.decode("utf-8", "replace")

        def comandi():
            with open(os.path.join(fdir, "oci.log")) as f:
                return [json.loads(x) for x in f]

        codice, out = lancia()
        self.assertEqual(codice, 0, out)
        with open(os.path.join(fdir, "oci.json")) as f:
            st = json.load(f)
        self.assertEqual(st["lanci"], 4)   # 3 volte «Out of host capacity» (sui due centri dati), poi la macchina
        self.assertIn("Oracle non ha macchine Arm libere in questo momento", out)
        self.assertEqual(st["avvio"]["--shape"], "VM.Standard.A1.Flex")
        self.assertEqual(json.loads(st["avvio"]["--shape-config"]), {"ocpus": 2, "memoryInGBs": 12})   # il gratuito
        self.assertEqual(st["avvio"]["--boot-volume-size-in-gbs"], "200")
        self.assertTrue(all(c[c.index("--region") + 1] == "eu-milan-1" for c in comandi()[1:]))   # la regione di casa
        self.assertIn('"networkEntityId":"ocid1.internet-gateway.uno"', st["strada"])
        # la porta di Tailscale si aggiunge alle regole di prima, scritte come le vuole oci (camelCase)
        self.assertEqual(st["regole"][0]["tcpOptions"]["destinationPortRange"], {"min": 22, "max": 22})
        self.assertEqual(st["regole"][1]["udpOptions"]["destinationPortRange"], {"min": 41641, "max": 41641})
        self.assertTrue(os.path.isfile(os.path.join(base, ".ssh", "atlante.pub")))
        with open(os.path.join(fdir, "ssh.log")) as f:
            ssh = [json.loads(x) for x in f]
        self.assertIn("ubuntu@203.0.113.10", ssh[-1])
        self.assertIn("-t", ssh[-1])
        self.assertIn("musica/server/cloud/installa.sh", ssh[-1][-1])
        self.assertIn("sudo bash /tmp/atlante-installa.sh", ssh[-1][-1])
        # la seconda volta: niente di nuovo da creare
        os.unlink(os.path.join(fdir, "oci.log"))
        codice, out = lancia()
        self.assertEqual(codice, 0, out)
        fatti = {" ".join(x for x in c[:3] if not x.startswith("-")) for c in comandi()}
        self.assertFalse({"network vcn create", "network subnet create", "network internet-gateway create",
                          "compute instance launch"} & fatti, fatti)


class TestTraslocoAbbinamento(ProvaTrasloco, unittest.TestCase):
    """Dal telefono, senza comandi: il link «Crea il server su Oracle» (lo stack di Oracle con il segreto dell'abbinamento
    e l'indirizzo pubblico del Mac già scritti) e gli avvisi del server nuovo, da Internet, con il segreto."""

    PUB = "https://mac-mini-di-samuele.tail1b5bf3.ts.net:10000/"
    FUORI = dict(FUNNEL, Host="mac-mini-di-samuele.tail1b5bf3.ts.net:10000",
                 **{"X-Forwarded-Host": "mac-mini-di-samuele.tail1b5bf3.ts.net:10000"})

    @classmethod
    def setUpClass(cls):
        cls.prepara_mac(extra=["--pubblico", cls.PUB])

    @classmethod
    def tearDownClass(cls):
        cls.finisci()

    def segreto(self):
        j = self.s.json("GET", "/api/extra/trasloco/oracle")
        return json.loads(parse_qs(urlsplit(j["link"]).query)["zipUrlVariables"][0])["segreto"]

    def avviso(self, corpo, codice=200):
        st, _, b = richiesta(self.s.porta, "POST", "/api/extra/trasloco/collega", corpo, intest=self.FUORI)
        self.assertEqual(st, codice, b)
        return json.loads(b)

    def test_1_link_per_oracle(self):
        j = self.s.json("GET", "/api/extra/trasloco/oracle")
        u = urlsplit(j["link"])
        self.assertEqual("%s://%s%s" % (u.scheme, u.netloc, u.path), "https://cloud.oracle.com/resourcemanager/stacks/create")
        q = parse_qs(u.query)
        self.assertEqual(q["zipUrl"], ["https://github.com/samuelemanfredi/atlante/raw/main/musica/server/cloud/oracle-stack.zip"])
        v = json.loads(q["zipUrlVariables"][0])
        self.assertEqual(v["mac"], self.PUB)
        self.assertRegex(v["segreto"], r"^[A-Za-z0-9_-]{20,100}$")   # la stessa regola di variables.tf
        self.assertEqual(j["iscrizione"], "https://signup.cloud.oracle.com/")
        self.assertEqual(self.segreto(), v["segreto"])   # rifatto: lo stesso abbinamento
        p = os.path.join(self.c["cache"], "trasloco-abbinamento.json")
        self.assertEqual(os.stat(p).st_mode & 0o777, 0o600)
        self.assertTrue(self.s.json("GET", "/api/extra/trasloco/stato")["abbinato"])
        # da Internet il link no (è di Samuele), e nemmeno l'elenco
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/trasloco/oracle", intest=self.FUORI)[0], 401)
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/trasloco/elenco", intest=self.FUORI)[0], 401)

    def test_2_avvisi_dal_cloud(self):
        s = self.segreto()
        self.avviso({"segreto": "x" * 43, "fase": "collega", "url": "https://login.tailscale.com/a/abc"}, 403)
        self.avviso({"fase": "collega"}, 403)
        self.avviso({"segreto": s, "fase": "installazione", "testo": "Il server nel cloud si sta installando"})
        self.assertEqual(self.s.json("GET", "/api/extra/trasloco/stato")["cloud"]["fase"], "installazione")
        self.avviso({"segreto": s, "fase": "collega", "url": "https://login.tailscale.com/a/abc123XYZ"})
        cl = self.s.json("GET", "/api/extra/trasloco/stato")["cloud"]
        self.assertEqual((cl["fase"], cl["url"]), ("collega", "https://login.tailscale.com/a/abc123XYZ"))
        # solo il link che quella fase può portare
        for fase, url in (("collega", "https://login.tailscale.evil.com/a/abc"), ("collega", "https://login.tailscale.com/a/x\"><b>"),
                          ("installazione", "https://login.tailscale.com/a/abc"), ("collegato", "javascript:alert(1)")):
            self.avviso({"segreto": s, "fase": fase, "url": url}, 400)
        self.avviso({"segreto": s, "fase": "boh"}, 400)
        self.avviso({"segreto": s, "fase": "funnel", "url": "https://login.tailscale.com/f/funnel?node=nAbc1"})
        self.avviso({"segreto": s, "fase": "errore", "testo": "riga\n" * 1000})
        self.assertEqual(len(self.s.json("GET", "/api/extra/trasloco/stato")["cloud"]["testo"]), 1499)
        # le righe del registro senza i colori del terminale
        self.avviso({"segreto": s, "fase": "errore", "testo": "\n\x1b[1m==> Programmi\x1b[0m\nE: pacchetto\x07 mancante"})
        self.assertEqual(self.s.json("GET", "/api/extra/trasloco/stato")["cloud"]["testo"], "==> Programmi\nE: pacchetto mancante")
        self.avviso({"segreto": s, "fase": "collegato", "url": "https://atlante-cloud.tail1b5bf3.ts.net/"})
        self.assertEqual(self.s.json("GET", "/api/extra/trasloco/stato")["cloud"]["fase"], "collegato")

    def test_3_senza_funnel(self):
        with unittest.mock.patch.object(self.m, "PUBBLICO", ""), unittest.mock.patch.object(self.m, "_tailscale_programma", lambda: None):
            self.assertEqual(self.m._trasloco_pubblico(), "")
            with self.assertRaises(self.m.ErroreExtra) as e:
                self.m._trasloco_oracle()
            self.assertEqual(e.exception.codice, 409)
            self.assertIn("Funnel", e.exception.testo)
        with unittest.mock.patch.object(self.m, "PUBBLICO", "https://Mac.Tail1b5bf3.ts.net:10000/musica/"):
            self.assertEqual(self.m._trasloco_pubblico(), "https://mac.tail1b5bf3.ts.net:10000/")

    def test_9_troppi_avvisi(self):
        codici = [richiesta(self.s.porta, "POST", "/api/extra/trasloco/collega", {"segreto": "y" * 43, "fase": "collega"},
                            intest=self.FUORI)[0] for _ in range(130)]
        self.assertEqual(set(codici), {403, 429})
        self.assertEqual(codici[-1], 429)


class TestCloudStack(unittest.TestCase):
    """server/cloud/oracle-stack.zip, lo stack che «Crea il server su Oracle» apre: uguale ai file di oracle-stack/
    (fai_stack.py), solo risorse gratuite, regole che proteggono lo script del primo avvio, installazione automatica."""

    CLOUD = os.path.join(QUI, "cloud")

    def leggi(self, n):
        with open(os.path.join(self.CLOUD, "oracle-stack", n), encoding="utf-8") as f:
            return f.read()

    def test_zip_uguale_ai_file(self):
        import zipfile
        spec = importlib.util.spec_from_file_location("fai_stack", os.path.join(self.CLOUD, "fai_stack.py"))
        m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(m)
        with zipfile.ZipFile(os.path.join(self.CLOUD, "oracle-stack.zip")) as z:
            dentro = {n: z.read(n) for n in z.namelist()}
        self.assertEqual(dentro, dict(m.contenuto()), "oracle-stack.zip è vecchio: va rifatto con python3 cloud/fai_stack.py")

    def test_solo_risorse_gratuite(self):
        main = self.leggi("main.tf")
        for x in ('shape               = "VM.Standard.A1.Flex"', "ocpus         = 2", "memory_in_gbs = 12",
                  "boot_volume_size_in_gbs = 200", "retry_duration_seconds = 10800", 'operating_system         = "Canonical Ubuntu"'):
            self.assertIn(x, main)
        self.assertEqual(json.loads(self.leggi("retries.json"))["max_attempts"], 0)   # riprova finché Oracle non ha posto
        self.assertNotIn("protocol = \"6\"", main)   # nessuna porta TCP aperta da Internet (niente SSH)

    def test_regole_e_avvio(self):
        var, avvio = self.leggi("variables.tf"), self.leggi("avvio.sh.tpl")
        self.assertIn('regex("^[A-Za-z0-9_-]{20,100}$", var.segreto)', var)
        self.assertIn('regex("^https://[a-z0-9.-]+(:[0-9]{1,5})?/$", var.mac)', var)
        self.assertIn("bash /root/atlante-installa.sh --automatico", avvio)
        self.assertIn("ATLANTE_SEGRETO=${segreto}", avvio)
        self.assertIn("visible: false", self.leggi("schema.yaml"))
        m = modulo_server("musica_libreria_stack")
        self.assertTrue(m.TRASLOCO_STACK.endswith("/raw/main/musica/server/cloud/oracle-stack.zip"), m.TRASLOCO_STACK)


FINTO_TAILSCALE_COLLEGA = r'''
import json, os, sys
a = sys.argv[1:]
d = os.environ["FINTO_DIR"]
fs = os.path.join(d, "ts.json")
st = json.load(open(fs))
open(os.path.join(d, "ts.log"), "a").write(json.dumps(a) + "\n")

def salva():
    json.dump(st, open(fs + ".tmp", "w"))
    os.replace(fs + ".tmp", fs)

if a == ["status", "--json"]:
    o = {"BackendState": st["stato"], "Self": {"DNSName": "atlante-cloud.tail1b5bf3.ts.net."}}
    if st["stato"] == "NeedsLogin" and st.get("su"):
        o["AuthURL"] = "https://login.tailscale.com/a/finto123"
    print(json.dumps(o))
elif a[:1] == ["up"]:
    st["su"] = True
    salva()
elif a[:2] in (["serve", "status"], ["funnel", "status"]):
    print(json.dumps(st.get("serve", {})))
elif a[:1] in (["serve"], ["funnel"]):
    st.setdefault("comandi", []).append(a)
    salva()
    if a[0] == "funnel" and st.get("funnel_vietato"):
        print("Funnel is not enabled on your tailnet.\nTo enable, visit:\n\n  https://login.tailscale.com/f/funnel?node=nF1\n")
        sys.exit(1)
elif a[:1] == ["set"]:
    pass
else:
    sys.exit(2)
'''


class TestCollegaScript(unittest.TestCase):
    """server/cloud/collega.sh, sulla macchina nuova: avvia tailscale up, manda al Mac (da Internet, con il segreto
    dell'abbinamento) il link per entrare nella rete Tailscale e, appena la macchina è dentro, gli indirizzi di Atlante e
    «collegato». Con un tailscale finto e un Mac finto qui: la macchina «entra» quando il Mac riceve il link."""

    def giro(self, stato_ts, fatto=False):
        base = tempfile.mkdtemp(prefix="atlante-collega-")
        self.addCleanup(shutil.rmtree, base, True)
        fbin, fdir = os.path.join(base, "bin"), os.path.join(base, "finto")
        os.makedirs(fbin)
        os.makedirs(fdir)
        os.makedirs(os.path.join(base, "opt", "stato"))
        if fatto:
            open(os.path.join(base, "opt", "stato", "trasloco.fatto"), "w").close()
        with open(os.path.join(fdir, "ts.json"), "w") as f:
            json.dump(stato_ts, f)
        for nome, codice in (("tailscale", "#!%s\n%s" % (sys.executable, FINTO_TAILSCALE_COLLEGA)),
                             ("timeout", "#!/bin/sh\nshift\nexec \"$@\"\n")):
            p = os.path.join(fbin, nome)
            with open(p, "w") as f:
                f.write(codice)
            os.chmod(p, 0o755)
        arrivati, cartella = [], fdir

        class Mac(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                corpo = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                arrivati.append((self.path, corpo))
                if corpo.get("fase") == "collega":   # Samuele tocca il link: la macchina entra nella rete
                    with open(os.path.join(cartella, "ts.json")) as f:
                        st = json.load(f)
                    st["stato"] = "Running"
                    with open(os.path.join(cartella, "ts.json.tmp"), "w") as f:
                        json.dump(st, f)
                    os.replace(os.path.join(cartella, "ts.json.tmp"), os.path.join(cartella, "ts.json"))
                self.send_response(200)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *x):
                pass

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Mac)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        self.addCleanup(srv.server_close)
        self.addCleanup(srv.shutdown)
        env_file = os.path.join(base, "collega.env")
        with open(env_file, "w") as f:
            f.write("ATLANTE_SEGRETO=segreto_di_prova_1234567890\nATLANTE_MAC_PUBBLICO=http://127.0.0.1:%d/\n" % srv.server_address[1])
        env = dict(os.environ, PATH=fbin + os.pathsep + os.environ.get("PATH", ""), FINTO_DIR=fdir, ATLANTE_COLLEGA_ENV=env_file,
                   ATLANTE_BASE=os.path.join(base, "opt"), ATLANTE_PAUSA="0.2", ATLANTE_PAUSA_AVVIO="0.1",
                   ATLANTE_REGISTRO_TS=os.path.join(base, "ts-up.log"))
        r = subprocess.run(["bash", os.path.join(QUI, "cloud", "collega.sh")], env=env, stdout=subprocess.PIPE,
                           stderr=subprocess.STDOUT, timeout=120)
        with open(os.path.join(fdir, "ts.json")) as f:
            st = json.load(f)
        return r.returncode, r.stdout.decode("utf-8", "replace"), arrivati, st

    def test_1_dal_link_alla_rete(self):
        codice, out, arrivati, st = self.giro({"stato": "NeedsLogin"})
        self.assertEqual(codice, 0, out)
        fasi = [c["fase"] for _, c in arrivati]
        self.assertEqual((fasi[0], fasi[-1]), ("collega", "collegato"), fasi)
        self.assertTrue(all(p == "/api/extra/trasloco/collega" and c["segreto"] == "segreto_di_prova_1234567890" for p, c in arrivati))
        self.assertEqual(arrivati[0][1]["url"], "https://login.tailscale.com/a/finto123")
        self.assertEqual(arrivati[-1][1]["url"], "https://atlante-cloud.tail1b5bf3.ts.net/")
        self.assertIn(["serve", "--bg", "--https=443", "http://127.0.0.1:8790"], st["comandi"])
        self.assertIn(["funnel", "--bg", "--https=10000", "http://127.0.0.1:8790"], st["comandi"])   # Funnel solo sulla 10000

    def test_2_funnel_da_permettere(self):
        codice, out, arrivati, _ = self.giro({"stato": "NeedsLogin", "funnel_vietato": True})
        self.assertEqual(codice, 0, out)
        per_fase = {c["fase"]: c for _, c in arrivati}
        self.assertEqual(per_fase["funnel"]["url"], "https://login.tailscale.com/f/funnel?node=nF1")
        self.assertEqual(arrivati[-1][1]["fase"], "collegato")

    def test_3_gia_nella_rete_o_trasloco_finito(self):
        codice, out, arrivati, st = self.giro({"stato": "Running"})
        self.assertEqual((codice, [c["fase"] for _, c in arrivati]), (0, ["collegato"]), out)
        codice, out, arrivati, st = self.giro({"stato": "NeedsLogin"}, fatto=True)
        self.assertEqual((codice, arrivati, st.get("comandi")), (0, [], None), out)


# ---------- Atlante Musica nel cloud (classe Cloud, api/extra/cloud) ----------
# Un Worker finto qui (le stesse regole di atlante-server/src/musica_cloud.js: richiama il Mac per l'abbinamento, firme
# HMAC su metodo, percorso, ora e lunghezza, pezzi da 1,9 MB) e il Mac di prova con la musica nel cloud accesa verso di lui.

class FintoWorker(http.server.BaseHTTPRequestHandler):
    """Lo stato in self.server.w: chiave, rapporti, catalogo, brani {id: {byte, tipo, firma, pezzi}}, copertine, liberi."""

    def log_message(self, *x):
        pass

    def _manda(self, codice, dati):
        b = json.dumps(dati).encode("utf-8")
        self.send_response(codice)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _corpo(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def _in_pausa(self):
        """I limiti gratuiti del giorno finiti (come il Worker vero): 503 con l'ora di ripresa per tutto il resto."""
        fino = self.server.w.get("pausa_fino")
        if not fino or fino <= time.time():
            return False
        # segnata prima di rispondere: il Mac ha la risposta appena scritta, e la prova conta subito le domande
        self.server.w.setdefault("in_pausa", []).append(self.path)
        b = json.dumps({"errore": "Cloud della musica in pausa: finiti i limiti gratuiti di oggi", "pausa_fino": fino}).encode()
        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Retry-After", str(max(60, int(fino - time.time()))))
        self.end_headers()
        self.wfile.write(b)
        return True

    def _firmata(self, corpo):
        w = self.server.w
        m = re.match(r"^(\d{9,12})\.([0-9a-f]{64})$", self.headers.get("X-Atlante-Firma") or "")
        if not w.get("chiave") or not m or abs(time.time() - int(m.group(1))) > 900:
            return False
        testo = "%s\n%s\n%s\n%d" % (self.command, self.path, m.group(1), len(corpo))
        atteso = hmac.new(base64.urlsafe_b64decode(w["chiave"] + "="), testo.encode("utf-8"), hashlib.sha256).hexdigest()
        return hmac.compare_digest(atteso, m.group(2))

    def do_POST(self):
        w, corpo = self.server.w, self._corpo()
        if self.path == "/atlante-cloud/abbina":
            o = json.loads(corpo)
            try:
                with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
                        o["mac"] + "api/extra/cloud/conferma?n=" + o["nonce"], timeout=10) as r:
                    j = json.loads(r.read())
            except urllib.error.HTTPError as e:
                return self._manda(403, {"errore": "il Mac non conferma (%d)" % e.code})
            if j.get("impronta") != hashlib.sha256(o["chiave"].encode()).hexdigest():
                return self._manda(403, {"errore": "impronta sbagliata"})
            w["chiave"] = o["chiave"]
            return self._manda(200, {"ok": True})
        if self._in_pausa():
            return
        if self.path == "/atlante-cloud/rapporto" and self._firmata(corpo):
            w.setdefault("rapporti", []).append(json.loads(corpo))
            return self._manda(200, {"ok": True})
        if self.path == "/atlante-cloud/condivisi/fatto" and self._firmata(corpo):   # l'elenco condiviso (come il Worker)
            for x in json.loads(corpo)["voci"]:
                w.setdefault("fatti", []).append(x)
                v = w.get("condivisi", {}).get(x["k"])
                if v is not None:
                    v.update({"sid": x["sid"], "errore": ""} if x.get("sid") else {"errore": x["errore"]})
            w["condivisi_v"] = w.get("condivisi_v", 1) + 1
            return self._manda(200, {"ok": True})
        self._manda(403, {"errore": "Firma del Mac non valida"})

    def do_GET(self):
        w = self.server.w
        if self._in_pausa():
            return
        u = urlsplit(self.path)
        if u.path == "/atlante-cloud/inventario" and self._firmata(b""):
            v = parse_qs(u.query).get("v", [None])[0]
            w.setdefault("inventari", []).append(v)
            if v is not None and v == str(w.get("versione", 1)):   # l'elenco non è cambiato: solo lo spazio
                return self._manda(200, {"uguale": True, "versione": w.get("versione", 1), "liberi": w["liberi"]})
            return self._manda(200, {"brani": {k: {"byte": v["byte"], "firma": v["firma"], "completo": len(v["pezzi"]) == v["di"]}
                                               for k, v in w.get("brani", {}).items()}, "liberi": w["liberi"], "versione": w.get("versione", 1)})
        if u.path == "/atlante-cloud/condivisi" and self._firmata(b""):
            v = parse_qs(u.query).get("v", [None])[0]
            w.setdefault("letture_condivisi", []).append(v)
            if v is not None and v == str(w.get("condivisi_v", 1)):
                return self._manda(200, {"uguale": True, "versione": w.get("condivisi_v", 1)})
            return self._manda(200, {"versione": w.get("condivisi_v", 1),
                                     "voci": [dict(x, k=k) for k, x in w.get("condivisi", {}).items()]})
        self._manda(403, {"errore": "Firma del Mac non valida"})

    def do_PUT(self):
        w, corpo = self.server.w, self._corpo()
        if self._in_pausa():
            return
        if not self._firmata(corpo):
            return self._manda(403, {"errore": "Firma del Mac non valida"})
        u = urlsplit(self.path)
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        if u.path == "/atlante-cloud/catalogo":
            w.setdefault("catalogo", {})[int(q["n"])] = corpo
            w["catalogo_firma"] = q["firma"]
            return self._manda(200, {"ok": True})
        if u.path.startswith("/atlante-cloud/brano/"):
            sid, n, di, byte = u.path.rsplit("/", 1)[1], int(q["n"]), int(q["di"]), int(q["byte"])
            if di != -(-byte // 1900000) or len(corpo) != (1900000 if n < di - 1 else byte - 1900000 * (di - 1)):
                return self._manda(400, {"errore": "Pezzo della lunghezza sbagliata"})
            if byte > w["liberi"]:
                return self._manda(507, {"errore": "Spazio gratuito finito"})
            b = w.setdefault("brani", {}).setdefault(sid, {"byte": byte, "firma": q["firma"], "tipo": q["tipo"], "di": di, "pezzi": {}})
            b["pezzi"][n] = corpo
            w["versione"] = w.get("versione", 1) + 1
            if len(b["pezzi"]) == di:
                w["liberi"] -= byte
                w.setdefault("ordine", []).append(sid)
            return self._manda(200, {"ok": True, "completo": len(b["pezzi"]) == di})
        if u.path.startswith("/atlante-cloud/copertina/"):
            w.setdefault("copertine", {})[u.path.rsplit("/", 1)[1]] = (q.get("tipo"), corpo)
            return self._manda(200, {"ok": True})
        self._manda(404, {"errore": "?"})


class TestCloudMusica(unittest.TestCase):
    """Il Mac si abbina al cloud da solo (il Worker lo richiama), manda rapporto, catalogo, copertine e brani convertiti,
    prima quelli delle playlist e dei preferiti; dà all'app il gettone firmato. La conferma vale solo per il nonce giusto."""

    @classmethod
    def setUpClass(cls):
        cls.base = tempfile.mkdtemp(prefix="atlante-cloud-musica-")
        cls.c = prepara_cartelle(cls.base)
        mus = cls.c["musica"]
        os.makedirs(os.path.join(mus, "A"))
        cls.percorsi = []
        for i, t in enumerate(("Primo", "Secondo", "Terzo")):
            p = os.path.join(mus, "A", "%d %s.mp3" % (i + 1, t))
            with open(p, "wb") as f:
                f.write(mp3_finto(t, "Artista", "Album"))
            os.utime(p, (1700000000 + i * 1000, 1700000000 + i * 1000))   # il più recente è «Terzo»
            cls.percorsi.append(p)
        cls.sid = [hashlib.sha1(os.path.abspath(p).encode("utf-8")).hexdigest()[:16] for p in cls.percorsi]
        # «Primo» è nei preferiti di Samuele: va per primo, anche se è il più vecchio
        os.makedirs(os.path.join(cls.c["cache"], "liste"))
        with open(os.path.join(cls.c["cache"], "liste", "p.json"), "w") as f:
            json.dump({"seq": 1, "liste": {"_preferiti": {"id": "_preferiti", "ids": ["r" + cls.sid[0]]}}}, f)
        cls.w = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoWorker)
        cls.w.w = {"liberi": 10 ** 9}
        threading.Thread(target=cls.w.serve_forever, daemon=True).start()
        cls.yt = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoYouTube)   # per i brani dell'elenco condiviso
        threading.Thread(target=cls.yt.serve_forever, daemon=True).start()
        cls.c["youtubei"] = "http://127.0.0.1:%d" % cls.yt.server_address[1]
        cls.s = Server(cls.base, cls.c, ["--spazio-min-gb", "0"])   # anche i caricamenti dal telefono (test_8)
        cls.s.ambiente.update({"ATLANTE_CLOUD_MUSICA": "1", "ATLANTE_CLOUD_URL": "http://127.0.0.1:%d/atlante-cloud/" % cls.w.server_address[1],
                               "ATLANTE_CLOUD_MAC": "http://127.0.0.1:%d/" % cls.s.porta})
        cls.s.avvia()

    @classmethod
    def tearDownClass(cls):
        cls.s.ferma()
        cls.w.shutdown()
        cls.w.server_close()
        cls.yt.shutdown()
        shutil.rmtree(cls.base, ignore_errors=True)

    def test_1_abbinamento_e_caricamento(self):
        w = self.w.w
        self.assertTrue(aspetta(lambda: len(w.get("ordine", [])) == 3, 60), (w.get("ordine"), self.s.leggi_log()[-2000:]))
        self.assertTrue(w.get("chiave"))
        self.assertEqual(w["ordine"][0], self.sid[0])   # i preferiti per primi
        self.assertEqual(w["ordine"][1:], [self.sid[2], self.sid[1]])   # poi i più recenti
        b = w["brani"][self.sid[0]]
        self.assertEqual(b["tipo"], "audio/mp4")
        self.assertTrue(b["firma"].endswith("-96"))
        self.assertEqual(w["rapporti"][0]["brani"], 3)
        cat = json.loads(gzip.decompress(b"".join(w["catalogo"][k] for k in sorted(w["catalogo"]))))
        self.assertEqual(sorted(x["id"] for x in cat["brani"]), sorted(self.sid))
        # la chiave sta sul Mac, solo per il suo utente
        st = os.stat(os.path.join(self.c["cache"], "cloud", "stato.json"))
        self.assertEqual(st.st_mode & 0o777, 0o600)
        stato = self.s.json("GET", "/api/extra/cloud/stato")
        self.assertTrue(stato["abbinato"])

    def test_2_gettone_per_l_app(self):
        self.assertTrue(aspetta(lambda: self.w.w.get("chiave"), 60))
        j = self.s.json("GET", "/api/extra/cloud/gettone")
        pay, firma = j["gettone"].split(".")
        atteso = base64.urlsafe_b64encode(hmac.new(base64.urlsafe_b64decode(self.w.w["chiave"] + "="), pay.encode(),
                                                   hashlib.sha256).digest()).rstrip(b"=").decode()
        self.assertEqual(firma, atteso)   # il Worker lo riconosce con la chiave dell'abbinamento
        o = json.loads(base64.urlsafe_b64decode(pay + "=" * (-len(pay) % 4)))
        self.assertEqual(o["p"], "p")
        self.assertGreater(o["e"], time.time() + 300 * 86400)
        self.assertEqual(j["url"], self.s.ambiente["ATLANTE_CLOUD_URL"])
        # da Internet senza biscotto: niente gettone
        st, _, _ = richiesta(self.s.porta, "GET", "/api/extra/cloud/gettone", intest=dict(FUNNEL))
        self.assertIn(st, (401, 421))

    def test_3_conferma_solo_del_nonce_giusto(self):
        self.assertEqual(richiesta(self.s.porta, "GET", "/api/extra/cloud/conferma?n=" + "a" * 24)[0], 403)
        # da Internet, senza biscotto, la rotta risponde (è del Worker) ma senza il nonce giusto dice di no
        st, _, b = richiesta(self.s.porta, "GET", "/api/extra/cloud/conferma?n=x", intest=dict(FUNNEL, Host="127.0.0.1"))
        self.assertEqual(st, 403, b)

    def test_4_scelta_e_spazio(self):
        m = modulo_server("musica_libreria_cloud")
        c = m.Cloud(os.path.join(self.base, "c2"), url="http://127.0.0.1:9/", mac="http://127.0.0.1:9/")
        brani = {"a1": {"added": 1}, "a2": {"added": 3}, "a3": {"added": 2}}
        m.LISTE, m.ASCOLTATI = None, type("A", (), {"conti": {"p": {"2026-12-01": {"ra3": 5, "a1": 1}}}})()
        self.assertEqual(c.scelta(brani), ["a3", "a1", "a2"])   # i più ascoltati, poi i più recenti
        self.assertEqual(c.vedi()["abbinato"], False)
        with self.assertRaises(m.ErroreExtra):
            c.gettone("p")   # non ancora abbinato

    def _worker_a_parte(self, nome):
        """Un Worker finto tutto per sé (il caricamento del Server di prova usa l'altro) e un Cloud già abbinato."""
        m = modulo_server("musica_libreria_cloud_" + nome)
        w = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoWorker)
        chiave = base64.urlsafe_b64encode(os.urandom(32)).rstrip(b"=").decode()
        w.w = {"liberi": 10 ** 9, "chiave": chiave}
        threading.Thread(target=w.serve_forever, daemon=True).start()
        self.addCleanup(w.server_close)
        self.addCleanup(w.shutdown)
        c = m.Cloud(os.path.join(self.base, nome), url="http://127.0.0.1:%d/atlante-cloud/" % w.server_address[1], mac="http://127.0.0.1:9/")
        c.scrivi(chiave=chiave)
        return m, w.w, c

    def test_5_inventario_solo_se_cambiato(self):
        """L'elenco intero dei brani nel cloud costa al Worker una riga letta per brano (7/12/2026: i limiti gratuiti del
        giorno finiti). Il Mac lo chiede intero solo se la versione è cambiata: altrimenti tiene il suo."""
        m, w, c = self._worker_a_parte("inv")
        w["brani"] = {"x1": {"byte": 10, "firma": "f", "tipo": "audio/mp4", "di": 1, "pezzi": {0: b"z"}}}
        w["versione"] = 7
        primo = c.inventario()
        self.assertEqual(list(primo["brani"]), ["x1"])
        secondo = c.inventario()
        self.assertEqual(secondo["brani"], primo["brani"])   # «uguale»: l'elenco tenuto dal Mac
        self.assertEqual(w["inventari"], [None, "7"])
        w["versione"] = 8
        w["brani"]["x2"] = {"byte": 20, "firma": "g", "tipo": "audio/mp4", "di": 1, "pezzi": {0: b"y"}}
        self.assertEqual(sorted(c.inventario()["brani"]), ["x1", "x2"])   # cambiato: di nuovo intero
        self.assertEqual(w["inventari"], [None, "7", "7"])
        self.assertEqual(c.inventario()["brani"].keys(), {"x1", "x2"})
        self.assertEqual(w["inventari"][-1], "8")

    def test_6_cloud_in_pausa_fino_a_mezzanotte(self):
        """Finiti i limiti gratuiti del giorno, il Worker risponde 503 con l'ora di ripresa (mezzanotte UTC): il Mac
        aspetta fino ad allora (più qualche minuto a caso), senza riprovare ogni 10 minuti né chiedere un nuovo
        abbinamento, e lo dice nello stato."""
        m, w, c = self._worker_a_parte("pausa")
        fino = int(time.time()) + 3 * 3600
        w["pausa_fino"] = fino
        with self.assertRaises(m.ErroreCloud) as e:
            c.inventario()
        self.assertTrue(str(e.exception).startswith("503"))
        self.assertEqual(e.exception.pausa_fino, fino)
        attese = []

        class Ferma:   # registra le attese del giro e si ferma alla prima
            def is_set(self):
                return bool(attese)

            def wait(self, t):
                attese.append(t)
                return True
        c.giro = lambda ferma=None: bool(c.inventario())
        c.lavora(Ferma())
        self.assertEqual(len(attese), 1)
        self.assertGreaterEqual(attese[0], fino - time.time() + 25)
        self.assertLessEqual(attese[0], fino - time.time() + 305)
        st = c.vedi()
        self.assertEqual(st["fase"], "pausa")
        self.assertEqual(st["pausa_fino"], fino)
        self.assertTrue(c.chiave())   # la chiave resta: nessun nuovo abbinamento
        self.assertEqual(len(w["in_pausa"]), 2)   # una domanda per errore, poi l'attesa
        # passata l'ora, si riparte
        w["pausa_fino"] = 0
        self.assertIn("brani", c.inventario())

    def test_7_elenco_condiviso(self):
        """24/12/2026 (Samuele: «Tieni solo un elenco della musica condiviso … ti autorizzo a scaricarle da dove le
        trovi»): i brani che sono solo su un dispositivo il Mac li prende nella libreria e li segna presi (sid). Quello
        che la libreria ha già non si riscarica; dal video di YouTube se si sa; dal disco di un telefono, o dal catalogo di
        Apple Music (scelto con il Mac spento quando il cloud non può cercare: solo il nome), cercando artista e titolo (la
        durata più vicina, entro 5 s); quello che non si trova non diventa un brano sbagliato."""
        w = self.w.w
        self.assertTrue(aspetta(lambda: w.get("chiave"), 60))
        w["condivisi"] = {
            "d:1111111111111111": {"titolo": "Secondo", "artista": "Artista", "album": "", "durata": 0, "fonte": "disco", "sid": "", "errore": ""},
            "yt:tqxRidAWER8": {"titolo": "Without Me", "artista": "Eminem", "album": "The Eminem Show", "durata": 291, "fonte": "yt",
                               "sid": "", "errore": ""},
            "d:2222222222222222": {"titolo": "Without Me", "artista": "Eminem", "durata": 290, "fonte": "disco", "sid": "", "errore": ""},
            "it:1440821643": {"titolo": "Without Me", "artista": "Eminem", "album": "The Eminem Show", "durata": 290, "fonte": "it", "sid": "", "errore": "",
                              "copertina": "https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/dd/5c/e6/x/0060.rgb.jpg/300x300bb.jpg"},
            "d:3333333333333333": {"titolo": "Niente di simile", "artista": "Nessuno", "durata": 100, "fonte": "disco", "sid": "", "errore": ""},
            "yt:YVkUvmDQ3HY": {"titolo": "Già preso", "artista": "X", "durata": 298, "fonte": "yt", "sid": "giapreso", "errore": ""}}
        w["condivisi_v"] = 50

        def segnati():
            self.s.json("POST", "/api/extra/cloud/condivisi", {})   # come l'app dopo aver messo un brano: il Mac rilegge ora
            return {x["k"]: x for x in w.get("fatti", [])}
        self.assertTrue(aspetta(lambda: len(segnati()) >= 4, 90), (w.get("fatti"), self.s.leggi_log()[-3000:]))
        f = segnati()
        self.assertEqual(f["d:1111111111111111"], {"k": "d:1111111111111111", "sid": self.sid[1]})   # c'era già
        sid = f["yt:tqxRidAWER8"].get("sid")
        self.assertTrue(sid and sid not in self.sid, f)
        self.assertEqual(f["d:2222222222222222"].get("sid"), sid)   # lo stesso video: un brano solo, niente doppioni
        self.assertEqual(f["it:1440821643"].get("sid"), sid)   # dal catalogo di Apple: cercato, lo stesso brano
        cat = self.s.json("GET", "/api/musica/catalogo")
        b = next(x for x in cat["brani"] if x["id"] == sid)
        self.assertEqual((b["title"], b["artist"]), ("Without Me", "Eminem"))
        self.assertNotIn("d:3333333333333333", f)   # niente di vicino: non si scarica un brano qualsiasi
        self.assertNotIn("yt:YVkUvmDQ3HY", f)
        lavori = self.s.json("GET", "/api/extra/musica")["lavori"]
        self.assertEqual(sorted(l["yt"] for l in lavori), ["tqxRidAWER8"])
        # l'elenco non cambiato si rilegge con la versione (una riga nel Worker)
        n = len(w["letture_condivisi"])
        self.assertTrue(aspetta(lambda: len(segnati()) and len(w["letture_condivisi"]) > n + 1, 30))
        self.assertTrue(w["letture_condivisi"][-1], w["letture_condivisi"][-3:])
        # tanti brani da scaricare: al più 5 in corso insieme (la coda resta libera per «Cerca e scarica»), anche con il
        # Mac svegliato più volte e il giro ravvicinato mentre scarica
        for n in range(7):
            w["condivisi"]["yt:lento%06d" % n] = {"titolo": "Lento %d" % n, "artista": "Prova", "durata": 0, "fonte": "yt", "sid": "", "errore": ""}
        w["condivisi_v"] += 1

        def lenti():
            return [x for x in self.s.json("GET", "/api/extra/musica")["lavori"] if str(x.get("yt")).startswith("lento") and x["stato"] in ("in coda", "in corso")]
        self.assertTrue(aspetta(lambda: self.s.json("POST", "/api/extra/cloud/condivisi", {}) and len(lenti()) >= 5, 30), lenti())
        for _ in range(3):
            self.s.json("POST", "/api/extra/cloud/condivisi", {})
            time.sleep(1.5)
        self.assertEqual(len(lenti()), 5, lenti())
        for x in lenti():
            self.s.json("POST", "/api/extra/musica/%s/annulla" % x["id"], {})

    def test_8_caricato_dal_telefono(self):
        """24/12/2026 (Samuele: «quando il mac si collega effettua l'upload della nuova musica non sul mac, ma nel mentre
        dammi la possibilità di effettuare il download su iPhone»): un brano che un telefono ha (la voce ha «da») il Mac
        non lo scarica da sé, nemmeno toccato per ascoltarlo mentre arriva: glielo carica il telefono. Arrivato (a pezzi,
        uno ripetuto si riprende), entra nella libreria con i nomi che sa il telefono e la voce si segna presa nel cloud;
        caricato di nuovo (un altro telefono, o un tentativo ripetuto) il Mac dà il brano senza riceverlo, e uno che la
        libreria ha già non si carica. L'originale dal disco di un telefono non si cerca per nome su internet. Le regole
        fini (le attese, gli scaricamenti del Mac in coda o in corso) sono in TestCaricatiDalTelefono."""
        w = self.w.w
        self.assertTrue(aspetta(lambda: w.get("chiave"), 60))
        w.setdefault("condivisi_v", 0)
        w.setdefault("condivisi", {}).update({
            "yt:Telefono001": {"titolo": "Dal telefono", "artista": "Prova", "album": "", "durata": 0, "fonte": "yt", "da": "iPhone",
                               "sid": "", "errore": ""},
            "d:5555555555555555": {"titolo": "Originale", "artista": "Disco", "durata": 0, "fonte": "disco", "da": "iPhone", "sid": "", "errore": ""}})
        w["condivisi_v"] += 1

        def giro(corpo=None):   # un giro intero dell'elenco sul Mac dopo adesso (il secondo comincia solo finito il primo)
            n = len(w.get("letture_condivisi", []))
            self.assertTrue(aspetta(lambda: self.s.json("POST", "/api/extra/cloud/condivisi", corpo or {}) and
                                    len(w.get("letture_condivisi", [])) > n + 1, 30, 0.3), self.s.leggi_log()[-2000:])
        giro()
        with open(os.path.join(self.c["cache"], "cloud", "stato.json"), encoding="utf-8") as f:
            st = json.load(f)["condivisi"]
        self.assertEqual(st["yt:Telefono001"]["v"]["da"], "iPhone")
        self.assertNotIn("Telefono001", [l.get("yt") for l in self.s.json("GET", "/api/extra/musica")["lavori"]])   # lo carica il telefono
        self.assertFalse([r for r in FintoYouTube.richieste if "Originale" in json.dumps(r[1])])   # l'originale non si cerca
        dati = mp3_finto("Titolo nel file", "Artista nel file")
        corpo = {"tipo": "brano", "nome": "Prova - Dal telefono.mp3", "dimensione": len(dati), "modificato": 1700000000000,
                 "k": "yt:Telefono001", "tag": {"titolo": "Dal telefono", "artista": "Prova", "album": "Dal mio iPhone"}, "durata": 0}
        s = self.s.json("POST", "/api/extra/caricamenti", corpo)
        self.assertEqual((s["stato"], s["ricevuti"], s["k"]), ("in arrivo", 0, "yt:Telefono001"), s)
        giro({"subito": ["yt:Telefono001"]})   # toccato su un altro dispositivo mentre arriva: il Mac non lo scarica
        self.assertNotIn("Telefono001", [l.get("yt") for l in self.s.json("GET", "/api/extra/musica")["lavori"]])

        def pezzo(da, b):
            st, _, r = richiesta(self.s.porta, "PUT", "/api/extra/caricamenti/%s?da=%d" % (s["id"], da), b,
                                 intest={"Content-Type": "application/octet-stream"})
            return st, json.loads(r)
        meta = len(dati) // 2
        self.assertEqual(pezzo(0, dati[:meta])[1]["ricevuti"], meta)
        st, j = pezzo(0, dati[:meta])   # ripetuto (la risposta si era persa): il Mac dice da dove riprendere
        self.assertEqual((st, j["ricevuti"]), (409, meta))
        st, j = pezzo(meta, dati[meta:])
        self.assertEqual((st, j["stato"]), (200, "fatto"), j)
        sid = j["brano"]
        self.assertRegex(sid, r"^[0-9a-f]{16}$")
        b = next(x for x in self.s.json("GET", "/api/musica/catalogo")["brani"] if x["id"] == sid)
        self.assertEqual((b["title"], b["artist"], b["album"]), ("Dal telefono", "Prova", "Dal mio iPhone"))   # i nomi del telefono
        # segnato preso nel cloud subito: gli altri dispositivi lo prendono dalla libreria
        self.assertTrue(aspetta(lambda: {"k": "yt:Telefono001", "sid": sid} in w.get("fatti", []), 30), w.get("fatti"))
        # mandato di nuovo dallo stesso telefono (la risposta all'ultimo pezzo si era persa): il suo esito, non «ce l'ha già»
        # (il telefono tiene il suo file, che è quello della libreria)
        x = self.s.json("POST", "/api/extra/caricamenti", corpo)
        self.assertEqual((x["id"], x["stato"], x["brano"], x.get("gia")), (s["id"], "fatto", sid, None), x)
        # caricato di nuovo (un altro telefono, o un altro file dello stesso brano): il brano, senza riceverlo
        n = len(self.s.json("GET", "/api/extra/caricamenti")["caricamenti"])
        self.assertEqual(self.s.json("POST", "/api/extra/caricamenti", dict(corpo, modificato=1)), {"stato": "fatto", "brano": sid, "gia": True})
        giro()   # anche dopo il giro che lo toglie dalle voci da prendere (il cloud ha il sid): il Mac se lo ricorda
        self.assertEqual(self.s.json("POST", "/api/extra/caricamenti", dict(corpo, modificato=2)), {"stato": "fatto", "brano": sid, "gia": True})
        self.assertEqual(len(self.s.json("GET", "/api/extra/caricamenti")["caricamenti"]), n)
        # uno che la libreria ha già (stesso titolo e artista): non si carica, e la voce si segna presa con quello
        x = self.s.json("POST", "/api/extra/caricamenti", dict(corpo, k="yt:Libreria001", tag={"titolo": "Secondo", "artista": "Artista"}))
        self.assertEqual(x, {"stato": "fatto", "brano": self.sid[1], "gia": True})
        self.assertTrue(aspetta(lambda: {"k": "yt:Libreria001", "sid": self.sid[1]} in w.get("fatti", []), 30), w.get("fatti"))
        # l'originale dal disco aspetta ancora il telefono che ce l'ha
        self.assertNotIn("d:5555555555555555", [x["k"] for x in w.get("fatti", [])])
        self.assertFalse([r for r in FintoYouTube.richieste if "Originale" in json.dumps(r[1])])


class FintaCoda:
    """La coda degli scaricamenti del Mac, quanto basta all'elenco condiviso: lavori «in coda» che si possono togliere (come
    quella vera: anche quelli in corso, che il Mac però non deve mai fermare per un caricamento)."""

    def __init__(self):
        self.lavori = {}

    def nuovo(self):
        l = "lav%d" % (len(self.lavori) + 1)
        self.lavori[l] = {"id": l, "stato": "in coda"}
        return l

    def annulla(self, l):
        x = self.lavori.get(l)
        if x and x["stato"] in ("in coda", "in corso"):
            x.update(stato="errore", errore="Annullato")


class TestCaricatiDalTelefono(unittest.TestCase):
    """24/12/2026 (Samuele: «quando il mac si collega effettua l'upload della nuova musica non sul mac, ma nel mentre
    dammi la possibilità di effettuare il download su iPhone»): le regole del Mac per i brani che gli arrivano dai
    telefoni, dentro il modulo: un Worker finto, la coda e la libreria finte (niente yt-dlp, niente rete)."""

    def setUp(self):
        self.base = tempfile.mkdtemp(prefix="atlante-dal-telefono-")
        self.addCleanup(shutil.rmtree, self.base, True)
        self.m = m = modulo_server("musica_libreria_dal_telefono")
        w = http.server.ThreadingHTTPServer(("127.0.0.1", 0), FintoWorker)
        chiave = base64.urlsafe_b64encode(os.urandom(32)).rstrip(b"=").decode()
        w.w = {"liberi": 10 ** 9, "chiave": chiave, "condivisi_v": 1}
        threading.Thread(target=w.serve_forever, daemon=True).start()
        self.addCleanup(w.server_close)
        self.addCleanup(w.shutdown)
        self.w = w.w
        self.c = m.Cloud(os.path.join(self.base, "cloud"), url="http://127.0.0.1:%d/atlante-cloud/" % w.server_address[1], mac="http://127.0.0.1:9/")
        self.c.scrivi(chiave=chiave)
        m.LIB = FintaLibreria([{"id": "aaaa000000000001", "title": "Nella libreria", "artist": "Qui", "duration": 200}])
        m.CARIC = None
        self.coda = FintaCoda()
        m._coda = lambda nome: self.coda   # mai la coda vera (il suo elenco sta nella cartella di chi lancia le prove)
        self.avviati = []

        def nuova(campi, samuele=False):
            self.avviati.append(campi["id"])
            return self.coda.nuovo()
        m._nuova_musica = nuova
        m.cerca_musica = lambda q, fonte: self.fail("cercato su internet: %s" % q)

    def voci(self, **voci):
        self.w["condivisi"] = {k.replace("_", ":", 1): dict({"artista": "Prova", "album": "", "durata": 0, "fonte": "yt", "da": "", "sid": "",
                                                             "errore": ""}, **v) for k, v in voci.items()}
        self.w["condivisi_v"] += 1

    def test_attese_e_subito(self):
        m, c, w = self.m, self.c, self.w
        self.voci(yt_Telefono001={"titolo": "Dal telefono", "da": "iPhone"},   # preso da internet su un telefono: un giorno
                  d_6666666666666666={"titolo": "Originale", "artista": "Disco", "fonte": "disco", "da": "iPhone"},   # una settimana
                  yt_Nessuno0001={"titolo": "Senza file"},   # nessun dispositivo ce l'ha (il cloud non l'ha dato): subito
                  yt_Libreria001={"titolo": "Nella libreria", "artista": "Qui", "da": "iPhone"})   # la libreria ce l'ha: preso
        c.condivisi()
        self.assertEqual(self.avviati, ["Nessuno0001"])
        self.assertIn({"k": "yt:Libreria001", "sid": "aaaa000000000001"}, w["fatti"])   # anche se aspettava il telefono
        st = c.leggi()["condivisi"]
        for k, giorni in (("yt:Telefono001", 1), ("d:6666666666666666", 7)):
            self.assertAlmostEqual(c._attesa(k, st[k]), st[k]["visto"] + giorni * 86400, delta=1)
        self.assertEqual(c._attesa("yt:Nessuno0001", st["yt:Nessuno0001"]), 0)
        c.condivisi()
        self.assertEqual(self.avviati, ["Nessuno0001"])   # il giro dopo: aspettano ancora
        # toccato per ascoltarlo su un altro dispositivo: il Mac lo prende subito; ma non uno che un telefono sta caricando
        # (anche dopo un riavvio del Mac: il caricamento a metà è sul disco)
        m.CARIC = type("FintiCaricamenti", (), {"in_arrivo": lambda self: {"yt:Telefono001"}})()
        c.sveglia_condivisi(["yt:Telefono001"])
        c.condivisi()
        self.assertEqual(self.avviati, ["Nessuno0001"])
        m.CARIC = None   # il caricamento fermo da più di un'ora: si scarica
        c.condivisi()
        self.assertEqual(self.avviati, ["Nessuno0001", "Telefono001"])
        # dopo l'avvio del Mac, la mezz'ora per i telefoni aperti anche se l'attesa era finita mentre era spento
        st = c.leggi()["condivisi"]
        st["d:6666666666666666"]["visto"] -= 7 * 86400 + 1
        c.scrivi(condivisi=st)
        c.condivisi()
        self.assertEqual(self.avviati, ["Nessuno0001", "Telefono001"])
        # passata anche quella, l'originale non è arrivato: si cerca per nome (durata, censurate: come prima)
        c.avvio -= m.CONDIVISI_ATTESA_AVVIO + 1
        m.cerca_musica = lambda q, fonte: {"risultati": [{"id": "Trovato0001", "titolo": "Originale", "artista": "Disco", "durata": 0}]}
        c.condivisi()
        self.assertEqual(self.avviati, ["Nessuno0001", "Telefono001", "Trovato0001"])

    def test_telefono_e_scaricamenti_del_mac(self):
        m, c, w = self.m, self.c, self.w
        self.voci(yt_InCoda00001={"titolo": "In coda"}, yt_InCorso0001={"titolo": "In corso"})
        c.condivisi()
        self.assertEqual(sorted(self.avviati), ["InCoda00001", "InCorso0001"])
        lc, lr = c._lavori_c["yt:InCoda00001"], c._lavori_c["yt:InCorso0001"]
        self.coda.lavori[lr]["stato"] = "in corso"
        # in corso: uno scaricamento non si interrompe mai, il telefono aspetta il suo
        self.assertEqual(c.prima_del_caricamento("yt:InCorso0001")["stato"], "attesa")
        self.assertEqual(self.coda.lavori[lr]["stato"], "in corso")
        # solo in coda: si toglie, il brano arriva dal telefono
        self.assertIsNone(c.prima_del_caricamento("yt:InCoda00001", {"titolo": "In coda", "artista": "Prova", "durata": 0}))
        self.assertEqual(self.coda.lavori[lc]["stato"], "errore")
        c.condivisi()   # il giro dopo: tolto per il telefono non è un tentativo fallito, e mentre arriva non si riavvia
        x = c.leggi()["condivisi"]["yt:InCoda00001"]
        self.assertEqual((x["p"], x["l"]), (0, ""))
        self.assertNotIn("yt:InCoda00001", [y["k"] for y in w.get("fatti", [])])
        self.assertEqual(sorted(self.avviati), ["InCoda00001", "InCorso0001"])
        # arrivato e messo nella libreria: preso subito per il prossimo telefono, segnato nel cloud al giro, ricordato
        m.LIB.brani["bbbb000000000002"] = {"id": "bbbb000000000002", "title": "In coda", "artist": "Prova"}
        c.caricato("yt:InCoda00001", "bbbb000000000002")
        self.assertEqual(c.prima_del_caricamento("yt:InCoda00001"), {"stato": "fatto", "brano": "bbbb000000000002", "gia": True})
        c.condivisi()
        self.assertIn({"k": "yt:InCoda00001", "sid": "bbbb000000000002"}, w["fatti"])
        d = c.leggi()
        self.assertEqual((d["caricati"], d["presi"]["yt:InCoda00001"]), ({}, "bbbb000000000002"))
        self.assertNotIn("yt:InCoda00001", d["condivisi"])   # il cloud ha il sid: non è più da prendere
        self.assertEqual(c.prima_del_caricamento("yt:InCoda00001")["brano"], "bbbb000000000002")
        # tolto dalla libreria intanto: il telefono lo carica di nuovo
        del m.LIB.brani["bbbb000000000002"]
        self.assertIsNone(c.prima_del_caricamento("yt:InCoda00001"))
        # un brano che la libreria ha già (stesso titolo e artista, durata entro 3 s): non si carica, preso con quello
        self.assertEqual(c.prima_del_caricamento("yt:Nuovo000000", {"titolo": "Nella libreria", "artista": "Qui", "durata": 202}),
                         {"stato": "fatto", "brano": "aaaa000000000001", "gia": True})
        self.assertEqual(c.leggi()["caricati"], {"yt:Nuovo000000": "aaaa000000000001"})

    def test_dati_e_copertina_del_telefono(self):
        m = self.m
        x = m.Caricamenti._dal_telefono({"k": "yt:Telefono001", "tag": {"titolo": "  Dal   telefono ", "artista": "Prova", "album": None, "altro": "x"},
                                         "copertina": "https://evil.example/c.jpg"})
        self.assertEqual(x, {"k": "yt:Telefono001", "tag": {"titolo": "Dal telefono", "artista": "Prova", "album": ""}})   # mai da un sito qualsiasi
        for k in ("yt:../../etc/x", "d:123", 5, ["yt:Telefono001"]):
            with self.assertRaises(m.ErroreExtra):
                m.Caricamenti._dal_telefono({"k": k})
        cop = "https://i.ytimg.com/vi/Telefono001/mqdefault.jpg"
        self.assertEqual(m.Caricamenti._dal_telefono({"tag": {"titolo": ""}, "copertina": cop}), {"copertina_url": cop})
        # la copertina: di YouTube prima quella grande del video; del catalogo di Apple la stessa più grande, in JPEG
        m.CONF["controllo_dir"] = os.path.join(self.base, "controllo")
        os.makedirs(os.path.join(m.CONF["controllo_dir"], ".in arrivo"))
        chieste = []

        def finta(url, dest, siti=m.HOST_COPERTINE):
            chieste.append(url)
            if not m._sito_tra(url, siti) or "maxresdefault" in url:   # il video non ha l'immagine più grande
                return False
            with open(dest, "wb") as f:
                f.write(b"\xff\xd8\xff" + b"0" * 200)
            return True
        m._scarica_immagine = finta
        s = {"id": "0123456789abcdef", "tipo": "brano", "k": "yt:Telefono001", "copertina_url": cop}
        p = m.Caricamenti._copertina_telefono(s)
        self.assertTrue(p.endswith(".copertina.jpg") and os.path.isfile(p), p)
        self.assertEqual(chieste, ["https://i.ytimg.com/vi/Telefono001/maxresdefault.jpg", "https://i.ytimg.com/vi/Telefono001/hq720.jpg"])
        del chieste[:]
        apple = "https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/dd/5c/e6/x/0060.rgb.jpg/300x300bb.webp"
        self.assertEqual(m.Caricamenti._dal_telefono({"copertina": apple}), {"copertina_url": apple})
        m.Caricamenti._copertina_telefono(dict(s, k="it:1440821643", copertina_url=apple))
        self.assertEqual(chieste, ["https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/dd/5c/e6/x/0060.rgb.jpg/600x600bb.jpg"])
        self.assertEqual(m.Caricamenti._copertina_telefono(dict(s, copertina_url="")), "")


# ---------- La mia Volkswagen (x/auto.html, auto_vw.py, auto_ponte.py): le prove stanno in test_auto.py e girano qui
# insieme alle altre, perché l'aggiornamento automatico del Mac mini (aggiorna.sh) lancia solo questo file ----------
def _prove_auto():
    spec = importlib.util.spec_from_file_location("test_auto", os.path.join(QUI, "test_auto.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


for _n, _c in list(vars(_prove_auto()).items()):
    if _n.startswith("TestAuto") and isinstance(_c, type) and issubclass(_c, unittest.TestCase):
        globals()[_n] = _c


if __name__ == "__main__":
    unittest.main(verbosity=2)
