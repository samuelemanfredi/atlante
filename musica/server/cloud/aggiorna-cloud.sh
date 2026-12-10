#!/bin/bash
# Aggiornamento automatico di Atlante sul server nel cloud: come aggiorna.sh sul Mac mini, ma con systemd.
# Gira ogni 10 minuti (atlante-aggiorna.timer, come amministratore; installato da installa.sh in /opt/atlante/aggiorna.sh):
# se sul ramo main del repo samuelemanfredi/atlante la cartella musica/ è cambiata, la scarica, fa le prove del server
# (come utente «atlante») e solo se passano la mette al posto di quella installata e riavvia il servizio «atlante». Se le
# prove falliscono resta la versione di prima; se il server nuovo non risponde si torna a quella di prima.
# Mentre qualcuno ascolta musica (api/extra/suona) non si riavvia niente: si riprova al giro dopo, al più per 2 ore.
# Una volta al giorno anche yt-dlp si aggiorna da solo (YouTube cambia spesso).
set -u
BASE=${ATLANTE_BASE:-/opt/atlante}
REPO="$BASE/repo"
APP="$BASE/musica"
RAMO=${ATLANTE_RAMO:-main}
UTENTE=${ATLANTE_UTENTE:-atlante}
SERVIZIO=${ATLANTE_SERVIZIO:-atlante}
LOG="$BASE/registro.log"
export PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') aggiorna: $*" >> "$LOG"; }
come() { if [ "$(id -u)" = 0 ]; then runuser -u "$UTENTE" -- env HOME="$BASE/casa" "$@"; else "$@"; fi; }
porta() {   # la porta del server: quella del Mac dopo il passaggio (avvio.json), 8790 durante il trasloco
  python3 -c 'import json,sys; print(int(json.load(open(sys.argv[1])).get("porta") or 8790))' "$BASE/stato/avvio.json" 2>/dev/null \
    || echo 8790
}

exec 9>"$BASE/.aggiorna.lock"
flock -n 9 || exit 0

# yt-dlp una volta al giorno (solo la versione scaricata da GitHub, che si aggiorna da sola)
if [ -w /usr/local/bin/yt-dlp ] && [ -z "$(find "$BASE/.yt-dlp-aggiornato" -mmin -1440 2>/dev/null)" ]; then
  /usr/local/bin/yt-dlp -U >/dev/null 2>&1 && log "yt-dlp aggiornato"
  touch "$BASE/.yt-dlp-aggiornato"
fi

cd "$REPO" || { log "manca $REPO"; exit 1; }
come git fetch -q origin "$RAMO" || { log "fetch non riuscito"; exit 1; }
NUOVO=$(come git rev-parse "origin/$RAMO")
ATTUALE=$(sed -n 's/^commit //p' "$APP/VERSIONE.txt" 2>/dev/null | head -1)
[ "$NUOVO" = "$ATTUALE" ] && exit 0
if [ -n "$ATTUALE" ] && come git cat-file -e "$ATTUALE" 2>/dev/null && come git diff --quiet "$ATTUALE" "$NUOVO" -- musica; then
  printf 'commit %s\nramo %s\naggiornato %s\n' "$NUOVO" "$RAMO" "$(date '+%Y-%m-%d %H:%M')" | come tee "$APP/VERSIONE.txt" >/dev/null
  exit 0
fi

RIMANDATO="$BASE/.aggiorna.rimandato"
musica_in_corso() {
  local n primo ora
  n=$(curl -s -m 5 "http://127.0.0.1:$(porta)/api/extra/suona" 2>/dev/null | sed -n 's/.*"suonano": *\([0-9][0-9]*\).*/\1/p')
  if [ -z "$n" ] || [ "$n" -eq 0 ]; then rm -f "$RIMANDATO"; return 1; fi
  ora=$(date +%s)
  primo=$(cat "$RIMANDATO" 2>/dev/null || true)
  case "$primo" in ''|*[!0-9]*) primo=$ora; echo "$ora" > "$RIMANDATO"; log "musica in riproduzione: l'aggiornamento aspetta" ;; esac
  if [ $((ora - primo)) -ge "${AGGIORNA_ATTESA_MAX:-7200}" ]; then rm -f "$RIMANDATO"; log "musica da oltre 2 ore: installo lo stesso"; return 1; fi
  return 0
}
musica_in_corso && exit 0

PROVA=$(mktemp -d "$BASE/.prova.XXXX")
chown "$UTENTE" "$PROVA" 2>/dev/null || true
trap 'rm -rf "$PROVA"' EXIT
come git archive "$NUOVO" musica | come tar -x -C "$PROVA" || { log "estrazione non riuscita"; exit 1; }
if ! (cd "$PROVA/musica/server" && come env HOME="$PROVA" python3 -I test_extra.py >"$PROVA/prove.txt" 2>&1); then
  log "prove fallite su ${NUOVO:0:7}: resta la versione ${ATTUALE:0:7}"; tail -5 "$PROVA/prove.txt" >> "$LOG"; exit 1
fi
musica_in_corso && exit 0

VECCHIA="$APP.precedente"
rm -rf "$VECCHIA"
cp -a "$APP" "$VECCHIA"
rsync -a --delete --exclude VERSIONE.txt "$PROVA/musica/" "$APP/"
chown -R "$UTENTE:$UTENTE" "$APP" 2>/dev/null || true
printf 'commit %s\nramo %s\naggiornato %s\n' "$NUOVO" "$RAMO" "$(date '+%Y-%m-%d %H:%M')" > "$APP/VERSIONE.txt"
# lo script nuovo vale dal prossimo giro (bash continua a leggere il suo file di prima, che mv non tocca)
if [ -f "$APP/server/cloud/aggiorna-cloud.sh" ] && bash -n "$APP/server/cloud/aggiorna-cloud.sh"; then
  install -m 755 "$APP/server/cloud/aggiorna-cloud.sh" "$BASE/aggiorna.sh.nuovo" && mv -f "$BASE/aggiorna.sh.nuovo" "$BASE/aggiorna.sh"
fi
if [ -f "$APP/server/cloud/collega.sh" ] && bash -n "$APP/server/cloud/collega.sh"; then
  install -m 755 "$APP/server/cloud/collega.sh" "$BASE/collega.sh.nuovo" && mv -f "$BASE/collega.sh.nuovo" "$BASE/collega.sh"
fi
systemctl restart "$SERVIZIO"
sleep 8
if ! curl -s -m 10 -o /dev/null "http://127.0.0.1:$(porta)/"; then
  log "il server non risponde con ${NUOVO:0:7}: torno a ${ATTUALE:0:7}"
  rsync -a --delete "$VECCHIA/" "$APP/"
  systemctl restart "$SERVIZIO"
  exit 1
fi
log "installata la versione ${NUOVO:0:7}"
