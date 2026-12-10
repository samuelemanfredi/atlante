#!/bin/bash
# Atlante nel cloud: installa Atlante sulla macchina gratuita (Ubuntu, Arm). La lancia oracle.sh da Oracle Cloud Shell;
# a mano, sulla macchina:   curl -fsSL https://raw.githubusercontent.com/samuelemanfredi/atlante/main/musica/server/cloud/installa.sh -o i.sh && sudo bash i.sh
# Si può rilanciare: rifà solo quello che manca.
#
# Mette: Python, ffmpeg, yt-dlp e deno (per scaricare la musica), Tailscale, l'utente «atlante», il repo in /opt/atlante,
# il servizio «atlante» (systemd) e l'aggiornamento automatico ogni 10 minuti (come aggiorna.sh sul Mac mini).
# Il server parte nel modo «trasloco» (musica_libreria.py --cloud): copia dal Mac, nella rete Tailscale, stato e musica
# negli stessi percorsi del Mac (/Users/…, /Volumes/…) e poi prende il nome del Mac, così l'app non cambia indirizzo.
# Alla fine scrive il link per collegare la macchina a Tailscale: va aperto con l'account Tailscale del Mac.
#
#   installa.sh               a mano o da oracle.sh (Cloud Shell): il link di Tailscale qui, nel terminale
#   installa.sh --automatico  dal primo avvio della macchina (stack di Oracle, avvio.sh.tpl): nessuna domanda. Le fasi e
#                             il link di Tailscale vanno al Mac (collega.sh, con l'abbinamento di /etc/atlante/collega.env)
#                             e la Gestione di Atlante li mostra a Samuele sul telefono.
set -euo pipefail
AUTOMATICO=0
[ "${1:-}" = "--automatico" ] && AUTOMATICO=1

REPO_URL=${ATLANTE_REPO_URL:-https://github.com/samuelemanfredi/atlante.git}
RAMO=${ATLANTE_RAMO:-main}
BASE=/opt/atlante
UTENTE=atlante
PORTA=8790
NOME=atlante-cloud
export DEBIAN_FRONTEND=noninteractive

passo() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "Va lanciato come amministratore: sudo bash $0"; exit 1; }
come() { runuser -u "$UTENTE" -- env HOME="$BASE/casa" "$@"; }
# un avviso al Mac (solo nel modo automatico, con l'abbinamento): la Gestione di Atlante lo mostra
avvisa() {
  [ "$AUTOMATICO" = 1 ] && [ -r /etc/atlante/collega.env ] || return 0
  ( set +eu
    # shellcheck disable=SC1091
    . /etc/atlante/collega.env
    [ -n "${ATLANTE_SEGRETO:-}" ] && [ -n "${ATLANTE_MAC_PUBBLICO:-}" ] || exit 0
    python3 - "$ATLANTE_MAC_PUBBLICO" "$ATLANTE_SEGRETO" "$@" <<'PY'
import json, sys, urllib.request
mac, segreto, fase = sys.argv[1:4]
testo = sys.argv[4] if len(sys.argv) > 4 else ""
corpo = json.dumps({"segreto": segreto, "fase": fase, "testo": testo[-1500:], "url": ""}).encode("utf-8")
r = urllib.request.Request(mac + "api/extra/trasloco/collega", data=corpo,
                           headers={"Content-Type": "application/json", "User-Agent": "Atlante cloud"})
try:
    urllib.request.urlopen(r, timeout=20).read()
except Exception as e:
    print("avviso al Mac non riuscito: %s" % e, file=sys.stderr)
PY
  ) || true
}
if [ "$AUTOMATICO" = 1 ]; then
  # un errore ferma l'installazione: il Mac lo sa (le ultime righe del registro), Samuele lo vede nella Gestione
  trap 'avvisa errore "$(tail -n 15 /var/log/atlante-installa.log 2>/dev/null)"' ERR
  avvisa installazione "Il server nel cloud si sta installando: ci vogliono circa 10 minuti"
fi

passo "Programmi (Python, ffmpeg, git)"
# al primo avvio Ubuntu spesso sta già aggiornando da solo: si aspetta il suo turno (fino a 15 minuti) e si riprova
for _ in 1 2 3; do apt-get -o DPkg::Lock::Timeout=900 update -q && break; sleep 20; done
apt-get -o DPkg::Lock::Timeout=900 install -y -q python3 python3-venv ffmpeg git curl ca-certificates rsync unzip
ARCH=$(uname -m)
case "$ARCH" in
  aarch64|arm64) YTDLP=yt-dlp_linux_aarch64 ;;
  *) YTDLP=yt-dlp_linux ;;
esac
if ! command -v yt-dlp >/dev/null 2>&1; then
  curl -fsSL "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YTDLP" -o /usr/local/bin/yt-dlp
  chmod 755 /usr/local/bin/yt-dlp
fi
# deno: yt-dlp lo usa per YouTube (come sul Mac). Se non si installa, yt-dlp funziona lo stesso per il resto.
if ! command -v deno >/dev/null 2>&1; then
  curl -fsSL https://deno.land/install.sh | DENO_INSTALL=/usr/local sh -s -- -y >/dev/null 2>&1 \
    || echo "  (deno non installato: yt-dlp funziona lo stesso, YouTube forse meno)"
fi

passo "Utente e cartelle"
mkdir -p "$BASE"
if ! id "$UTENTE" >/dev/null 2>&1; then
  useradd --system --create-home --home-dir "$BASE/casa" --shell /usr/sbin/nologin "$UTENTE"
fi
mkdir -p "$BASE/stato" "$BASE/casa"
# i percorsi del Mac: la copia rifà qui gli stessi (cartella di casa del Mac e dischi esterni)
mkdir -p /Users /Volumes
chown "$UTENTE:$UTENTE" "$BASE" "$BASE/stato" "$BASE/casa" /Users /Volumes

passo "Atlante (dal repo su GitHub)"
if [ ! -d "$BASE/repo/.git" ]; then
  come git clone -q --filter=blob:none --branch "$RAMO" "$REPO_URL" "$BASE/repo"
else
  come git -C "$BASE/repo" fetch -q origin "$RAMO"
  come git -C "$BASE/repo" checkout -q -B "$RAMO" "origin/$RAMO"
fi
if [ ! -f "$BASE/musica/server/musica_libreria.py" ]; then
  come mkdir -p "$BASE/musica"
  come rsync -a --delete "$BASE/repo/musica/" "$BASE/musica/"
  printf 'commit %s\nramo %s\naggiornato %s\n' "$(come git -C "$BASE/repo" rev-parse HEAD)" "$RAMO" "$(date '+%Y-%m-%d %H:%M')" \
    | come tee "$BASE/musica/VERSIONE.txt" >/dev/null
fi
install -m 755 "$BASE/musica/server/cloud/aggiorna-cloud.sh" "$BASE/aggiorna.sh"
install -m 755 "$BASE/musica/server/cloud/collega.sh" "$BASE/collega.sh"

passo "Servizi"
cat > /etc/systemd/system/atlante.service <<EOF
[Unit]
Description=Atlante (musica e moduli), dal Mac mini al cloud
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=$UTENTE
Group=$UTENTE
WorkingDirectory=$BASE
Environment=PYTHONUNBUFFERED=1
Environment=ATLANTE_PORTA=$PORTA
ExecStart=/usr/bin/python3 -I $BASE/musica/server/musica_libreria.py --cloud $BASE/stato
Restart=always
RestartSec=5
TimeoutStopSec=30
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/atlante-aggiorna.service <<EOF
[Unit]
Description=Aggiornamento di Atlante dal repo (solo se le prove passano)

[Service]
Type=oneshot
ExecStart=/bin/bash $BASE/aggiorna.sh
EOF
cat > /etc/systemd/system/atlante-collega.service <<EOF
[Unit]
Description=Atlante: collegamento alla rete Tailscale (il link va al Mac, la Gestione lo mostra)
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/bin/bash $BASE/collega.sh
Restart=on-failure
RestartSec=30

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/atlante-aggiorna.timer <<EOF
[Unit]
Description=Aggiornamento di Atlante ogni 10 minuti

[Timer]
OnBootSec=5min
OnUnitActiveSec=10min

[Install]
WantedBy=timers.target
EOF
# Oracle può riprendersi le macchine gratuite che per 7 giorni sembrano ferme (processore, rete e memoria sotto il 20%).
# Un server di musica lo sembra spesso: un piccolo servizio tiene occupato poco più del 20% della memoria (12 GB), che
# tanto il server non usa tutta.
cat > /etc/systemd/system/atlante-riserva.service <<'EOF'
[Unit]
Description=Atlante: memoria tenuta occupata (la macchina gratuita non sembra ferma a Oracle)

[Service]
Type=simple
Nice=19
ExecStart=/usr/bin/python3 -I -c "import os,signal; n=int(os.sysconf('SC_PAGE_SIZE')*os.sysconf('SC_PHYS_PAGES')*0.23); b=bytearray(n); [b.__setitem__(i,1) for i in range(0,n,4096)]; signal.pause()"
Restart=always
RestartSec=60

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now atlante-riserva.service >/dev/null 2>&1 || true

passo "Rete: la porta di Tailscale"
# le macchine Ubuntu di Oracle rifiutano tutto tranne SSH: si apre la porta di Tailscale per i collegamenti diretti
if command -v iptables >/dev/null 2>&1 && ! iptables -C INPUT -p udp --dport 41641 -j ACCEPT 2>/dev/null; then
  iptables -I INPUT -p udp --dport 41641 -j ACCEPT || true
  command -v netfilter-persistent >/dev/null 2>&1 && netfilter-persistent save >/dev/null 2>&1 || true
fi

passo "Tailscale"
command -v tailscale >/dev/null 2>&1 || curl -fsSL https://tailscale.com/install.sh | sh
systemctl enable --now tailscaled >/dev/null 2>&1
collegato() { tailscale status --json 2>/dev/null | python3 -c 'import json,sys; sys.exit(json.load(sys.stdin).get("BackendState") != "Running")'; }
if [ "$AUTOMATICO" = 1 ]; then
  # niente terminale: il link per entrare nella rete Tailscale va al Mac (collega.sh), che lo mostra nella Gestione
  systemctl enable --now atlante.service atlante-aggiorna.timer >/dev/null
  systemctl enable atlante-collega.service >/dev/null
  systemctl start --no-block atlante-collega.service
  avvisa installazione "Installato: ora il server nel cloud chiede di entrare nella tua rete Tailscale"
  echo "Installazione automatica finita: il collegamento a Tailscale continua nel servizio atlante-collega."
  exit 0
fi
if ! collegato; then
  echo
  echo "Ora collega questa macchina alla tua rete Tailscale: apri il link qui sotto (sul telefono o sul computer) ed entra"
  echo "con lo STESSO account Tailscale del Mac mini. Poi torna qui: l'installazione continua da sola."
  tailscale up --hostname="$NOME" --operator="$UTENTE" --accept-dns=true
fi
tailscale set --operator="$UTENTE" >/dev/null 2>&1 || true
NOME_DNS=$(tailscale status --json 2>/dev/null | python3 -c 'import json,sys; print((json.load(sys.stdin).get("Self") or {}).get("DNSName", "").rstrip("."))' || true)
[ -n "$NOME_DNS" ] || NOME_DNS="$NOME"
echo "Collegata come $NOME_DNS"
if ! collegato; then
  echo "  Tailscale non è ancora attivo su questa macchina (va approvata nel pannello di Tailscale?): https://login.tailscale.com/admin/machines"
fi
# la pagina del trasloco: dalla rete Tailscale (443) e, per provare subito che Funnel è permesso anche qui, da Internet
# (solo la porta 10000, come sul Mac). Dopo il passaggio il server rifà gli stessi indirizzi che aveva il Mac.
if ! tailscale serve status --json 2>/dev/null | grep -q "127.0.0.1:$PORTA"; then
  tailscale serve --bg --https=443 "http://127.0.0.1:$PORTA" >/dev/null || echo "  (pagina nella rete Tailscale non ancora pronta)"
  echo "Se qui sotto compare un link, aprilo per permettere a questa macchina di rispondere anche da Internet (Funnel),"
  echo "come fa il Mac mini; poi torna qui."
  timeout 900 tailscale funnel --bg --https=10000 "http://127.0.0.1:$PORTA" \
    || echo "  Funnel non ancora permesso: il server riproverà al momento del passaggio."
fi

passo "Avvio"
systemctl enable --now atlante.service atlante-aggiorna.timer >/dev/null
sleep 3
systemctl is-active --quiet atlante.service && echo "Atlante è partito."
cat <<EOF

Fatto. Adesso la macchina nel cloud copia dal Mac mini la musica, le playlist, gli account e il resto, nella rete
Tailscale: con una casa di 20 Mbit/s in uscita ci vogliono circa 12 ore ogni 100 GB. Lascia il Mac acceso finché
non ha finito. A che punto è, da un dispositivo con Tailscale acceso:  https://$NOME_DNS/
Alla fine, quando nessuno sta ascoltando, il cloud prende il nome del Mac: l'app resta la stessa, all'indirizzo di
sempre, e il Mac si può spegnere.

Un'ultima cosa nel pannello di Tailscale (https://login.tailscale.com/admin/machines): sulla riga di «$NOME»,
menu «…» → «Disable key expiry». Così la macchina resta nella rete per sempre, senza rifare l'accesso ogni 6 mesi.
EOF
