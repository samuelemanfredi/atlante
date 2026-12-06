#!/bin/bash
# Atlante nel cloud: collega la macchina alla rete Tailscale di Samuele senza comandi (servizio atlante-collega,
# installato da installa.sh --automatico). Avvia «tailscale up» in sottofondo e manda al Mac, al suo indirizzo pubblico
# e con il segreto dell'abbinamento (/etc/atlante/collega.env, scritto al primo avvio dallo stack di Oracle), il link per
# entrare: la Gestione di Atlante lo mostra a Samuele, che lo tocca dal telefono. Appena la macchina è nella rete: gli
# indirizzi di Atlante (tailscale serve e, per provare che Funnel è permesso, funnel sulla 10000) e un ultimo avviso al
# Mac. Poi esce. A trasloco finito (il server del cloud ha già preso il posto del Mac) non fa più niente.
#
#   collega.sh                         il giro (sopra)
#   collega.sh --avvisa FASE [TESTO] [LINK]   solo un avviso al Mac (lo usa installa.sh)
set -u
ENV_FILE=${ATLANTE_COLLEGA_ENV:-/etc/atlante/collega.env}
BASE=${ATLANTE_BASE:-/opt/atlante}
UTENTE=${ATLANTE_UTENTE:-atlante}
PORTA=${ATLANTE_PORTA:-8790}
NOME=${ATLANTE_NOME:-atlante-cloud}
PAUSA=${ATLANTE_PAUSA:-20}
PRIMA=${ATLANTE_PAUSA_AVVIO:-5}   # dopo «tailscale up», prima di leggere il link
REGISTRO=${ATLANTE_REGISTRO_TS:-/var/log/atlante-tailscale.log}
# shellcheck disable=SC1090
[ -r "$ENV_FILE" ] && . "$ENV_FILE"
SEGRETO=${ATLANTE_SEGRETO:-}
MAC=${ATLANTE_MAC_PUBBLICO:-}

avvisa() {   # FASE [TESTO] [LINK]: al Mac, da Internet (api/extra/trasloco/collega), con il segreto dell'abbinamento
  [ -n "$SEGRETO" ] && [ -n "$MAC" ] || return 0
  python3 - "$MAC" "$SEGRETO" "$@" <<'PY'
import json, sys, urllib.request
mac, segreto, fase = sys.argv[1:4]
testo = sys.argv[4] if len(sys.argv) > 4 else ""
link = sys.argv[5] if len(sys.argv) > 5 else ""
corpo = json.dumps({"segreto": segreto, "fase": fase, "testo": testo[-1500:], "url": link}).encode("utf-8")
r = urllib.request.Request(mac + "api/extra/trasloco/collega", data=corpo,
                           headers={"Content-Type": "application/json", "User-Agent": "Atlante cloud"})
try:
    urllib.request.urlopen(r, timeout=20).read()
except Exception as e:   # il Mac spento o lontano: si riprova al giro dopo
    print("avviso al Mac non riuscito: %s" % e, file=sys.stderr)
PY
}

if [ "${1:-}" = "--avvisa" ]; then
  shift
  avvisa "$@"
  exit 0
fi

[ -f "$BASE/stato/trasloco.fatto" ] && exit 0   # il server del cloud ha già preso il posto del Mac

stato() {   # «BackendState|AuthURL|nome DNS» di questa macchina in Tailscale
  tailscale status --json 2>/dev/null | python3 -c 'import json, sys
try:
    d = json.load(sys.stdin)
except ValueError:
    d = {}
print("%s|%s|%s" % (d.get("BackendState", ""), d.get("AuthURL", ""), ((d.get("Self") or {}).get("DNSName") or "").rstrip(".")))'
}

PID=""
while :; do
  IFS='|' read -r BS LINK DNS <<<"$(stato)"
  [ "$BS" = Running ] && break
  if [ "$BS" = NeedsMachineAuth ]; then
    avvisa approva "Tailscale chiede di approvare la macchina «$NOME» nel pannello" "https://login.tailscale.com/admin/machines"
  else
    if [ -z "$PID" ] || ! kill -0 "$PID" 2>/dev/null; then
      tailscale up --hostname="$NOME" --operator="$UTENTE" --accept-dns=true >"$REGISTRO" 2>&1 &
      PID=$!
      sleep "$PRIMA"
      IFS='|' read -r BS LINK DNS <<<"$(stato)"
      [ "$BS" = Running ] && break
    fi
    [ -n "$LINK" ] || LINK=$(grep -o 'https://login\.tailscale\.com/a/[A-Za-z0-9]*' "$REGISTRO" 2>/dev/null | tail -1)
    [ -n "$LINK" ] && avvisa collega "Tocca il link ed entra con il tuo account Tailscale (lo stesso del Mac)" "$LINK"
  fi
  sleep "$PAUSA"
done

tailscale set --operator="$UTENTE" >/dev/null 2>&1 || true
if ! tailscale serve status --json 2>/dev/null | grep -q "127.0.0.1:$PORTA"; then
  tailscale serve --bg --https=443 "http://127.0.0.1:$PORTA" >/dev/null 2>&1 || true
  # Funnel solo sulla 10000, come sul Mac. Se nella rete Tailscale non è permesso a questa macchina, tailscale scrive il
  # link per permetterlo e resta ad aspettare: si manda il link al Mac e si va avanti (il passaggio riproverà)
  out=$(timeout 60 tailscale funnel --bg --https=10000 "http://127.0.0.1:$PORTA" 2>&1) || {
    link=$(grep -o 'https://login\.tailscale\.com/f/funnel?node=[A-Za-z0-9]*' <<<"$out" | head -1)
    avvisa funnel "Permetti al server nel cloud di rispondere anche da Internet (Funnel), come il Mac" "$link"
  }
fi
IFS='|' read -r BS LINK DNS <<<"$(stato)"
avvisa collegato "Il server nel cloud è nella rete Tailscale: ora copia dal Mac musica e dati" "https://$DNS/"
exit 0
