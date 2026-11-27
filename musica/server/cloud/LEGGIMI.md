# Atlante nel cloud gratuito

Atlante (musica, playlist, account, testi, chat, moduli) può girare su una macchina gratuita di **Oracle Cloud**
invece che sul Mac mini. È gratuita per sempre: nessun abbonamento (il piano «Always Free»: 2 processori Arm,
12 GB di memoria, 200 GB di disco, 10 TB di traffico al mese). Oracle chiede una carta solo per verificare chi sei:
non addebita niente finché l'account resta gratuito.

## I passi di Samuele (una volta sola)

1. **Account Oracle Cloud**: <https://signup.cloud.oracle.com>. Come «Home Region» scegli **Italy Northwest (Milan)**
   (oppure un'altra europea). Non si può cambiare dopo: le risorse gratuite stanno solo lì.
2. **Una riga in Cloud Shell**: nella console di Oracle tocca l'icona `>_` in alto a destra («Cloud Shell»), incolla
   questa riga e premi Invio:

   ```
   curl -fsSL https://raw.githubusercontent.com/samuelemanfredi/atlante/main/musica/server/cloud/oracle.sh | bash
   ```

3. **Il link di Tailscale** che compare alla fine: aprilo ed entra con lo stesso account Tailscale del Mac mini.
   Poi, nel pannello di Tailscale (Machines), sulla riga di `atlante-cloud`: «…» → **Disable key expiry**.

Il resto lo fa da solo.

## Cosa succede dopo

- `oracle.sh` (in Cloud Shell) crea la rete e la macchina nella regione di casa. Se Oracle in quel momento non ha
  macchine Arm libere («Out of host capacity», capita) riprova ogni minuto, fino a 4 ore. Si può rilanciare quando si
  vuole: quello che c'è già resta.
- `installa.sh` (sulla macchina) mette Python, ffmpeg, yt-dlp, deno, Tailscale, il servizio `atlante` e
  l'aggiornamento automatico ogni 10 minuti (`aggiorna-cloud.sh`, come `aggiorna.sh` sul Mac: installa una versione
  nuova solo se le prove passano).
- Il server parte nel modo **trasloco** (`musica_libreria.py --cloud /opt/atlante/stato`): nella rete Tailscale copia
  dal Mac lo stato (indice, copertine, account, playlist, testi, BPM, chat…), la musica e il resto **negli stessi
  percorsi del Mac** (`/Users/…`, `/Volumes/…`), con le stesse date. Gli id dei brani vengono dal percorso: restano
  uguali, e con loro preferiti, playlist e brani salvati sull'iPhone. A che punto è: `https://atlante-cloud.<rete>.ts.net/`
  da un dispositivo con Tailscale acceso. Il Mac deve restare acceso finché la copia non è finita.
- Quando la copia è completa e nessuno sta ascoltando, il **passaggio**: il Mac si ferma un momento per le modifiche,
  il cloud copia le ultime cose, il Mac prende il nome `mac-mini-di-samuele-casa` nella rete Tailscale e il cloud
  prende `mac-mini-di-samuele`, con gli stessi indirizzi (stesse porte; Funnel solo sulla 10000). **L'app resta la
  stessa, all'indirizzo di sempre** (anche l'icona sulla schermata Home). Da lì in poi risponde il cloud e il Mac si
  può spegnere. Se un passo non riesce, si torna indietro da soli e si riprova più tardi.

## Cosa resta solo sul Mac

Le cose che usano programmi del Mac: Apple Music (playlist lette dall'app Musica), le voci e gli audiolibri con `say`,
l'IA locale (Ollama), Whisper per le parole a tempo e Atlante Accessi (lo schermo dei Mac). Sul cloud queste parti
dicono che non ci sono; tutto il resto funziona come prima.

## Note

- Oracle può riprendersi una macchina gratuita che per 7 giorni sembra ferma (processore, rete **e** memoria sotto il
  20%). Il servizio `atlante-riserva` tiene occupato il 23% della memoria, così non succede.
- I file della macchina: `/opt/atlante` (repo, app installata, `registro.log`, `stato/`), la musica e la cache negli
  stessi percorsi del Mac. Registro del server: `journalctl -u atlante`.
- Le rotte del trasloco (`api/extra/trasloco/…`) rispondono solo a Samuele dalla rete Tailscale, mai da Internet.
