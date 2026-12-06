# Atlante nel cloud gratuito

## La musica con il Mac spento, su Cloudflare (attivo, senza passi a mano)

Dal 6 dicembre 2026 il Mac si abbina da solo al Worker di Atlante su Cloudflare (repo atlante-server,
`src/musica_cloud.js`, pubblicato da GitHub) e gli manda il catalogo, le copertine e i brani più importanti, in AAC a
96 kbit/s: prima quelli delle playlist e dei preferiti di ogni account, poi i più ascoltati, poi i più recenti, finché
lo spazio gratuito basta (5 GB, circa 1.700 brani). L'app, quando il Mac non risponde, suona da lì quei brani, con il
gettone che il Mac le ha dato (vedi `fileUrl` in index.html e «Atlante Musica nel cloud» in musica_libreria.py). Tutto
parte da solo quando il Mac è acceso; mentre qualcuno ascolta dal Mac il caricamento aspetta.

La strada qui sotto, la macchina di Oracle, porterebbe nel cloud tutta la libreria e tutto il server, ma ha bisogno di
un account Oracle a nome di Samuele.


Atlante (musica, playlist, account, testi, chat, moduli) può girare su una macchina gratuita di **Oracle Cloud**
invece che sul Mac mini. È gratuita per sempre: nessun abbonamento (il piano «Always Free»: 2 processori Arm,
12 GB di memoria, 200 GB di disco, 10 TB di traffico al mese). Oracle chiede una carta solo per verificare chi sei:
non addebita niente finché l'account resta gratuito.

## Come si avvia

La macchina di Oracle ha bisogno di un account Oracle a nome di Samuele (identità, telefono, carta per la verifica).
Per la regola di lavoro (CLAUDE.md) non gli si chiede di crearlo: questa strada resta pronta e provata, ma non parte da
sola e la Gestione non mostra passi da fare. Se un account ci sarà, il server si crea così:

- dal telefono: il link di `api/extra/trasloco/oracle` (Oracle Resource Manager con lo stack di `oracle-stack.zip` e
  l'abbinamento già scritti), poi il link di Tailscale che il server nuovo manda al Mac;
- da un computer, in Oracle Cloud Shell:

```
curl -fsSL https://raw.githubusercontent.com/samuelemanfredi/atlante/main/musica/server/cloud/oracle.sh | bash
```

## Cosa succede dopo

- «Crea il server su Oracle» apre Oracle Resource Manager con lo stack `oracle-stack.zip` (i file di `oracle-stack/`,
  rifatto con `python3 fai_stack.py`) e, già scritti, il segreto dell'abbinamento e l'indirizzo pubblico del Mac
  (`zipUrlVariables`). Lo stack crea la rete (nessuna porta aperta da Internet, solo quella UDP di Tailscale) e la
  macchina; se Oracle in quel momento non ha macchine Arm libere («Out of host capacity», capita) riprova da solo per
  3 ore. Al primo avvio la macchina lancia `installa.sh --automatico`, che manda al Mac le fasi dell'installazione
  (POST `api/extra/trasloco/collega`, da Internet, valido solo con il segreto) e lascia al servizio `atlante-collega`
  (`collega.sh`) il collegamento a Tailscale: il link per entrare va al Mac e la Gestione lo mostra.
- `oracle.sh` (l'altro modo, in Cloud Shell) crea le stesse cose con il comando `oci`, riprova ogni minuto fino a 4 ore
  ed entra nella macchina per l'installazione. Si può rilanciare quando si vuole: quello che c'è già resta.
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
