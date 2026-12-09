# Atlante Musica – la nuova app (dicembre 2026)

La vecchia app (un solo `index.html` di 8391 righe, sei lettori audio e un mixer Web Audio) si fermava in secondo
piano: il diario dell'iPhone del 9/12 mostra che ogni silenzio arrivava dopo un'interruzione del mixer (AudioContext
«interrupted») e dal passaggio tra un lettore e l'altro. Questa è riscritta da zero, con poche regole semplici.

## Le regole del motore (app/motore.js)

1. **Un solo lettore per la musica.** Un elemento `<audio>` suona tutti i brani, uno dopo l'altro: niente lettori che
   si passano la mano, niente Web Audio (su iPhone in secondo piano l'AudioContext viene interrotto, l'elemento no).
2. **Il brano dopo è già pronto.** Mentre suona un brano, il motore sa già da dove prendere il successivo (il file sul
   telefono come `blob:`, se no il Mac, se no il cloud): a `ended` cambia `src` e chiama `play()` nello stesso istante,
   quando iOS considera ancora l'app «che suona».
3. **Il ponte.** Un secondo `<audio>` con 10 s di quasi silenzio in giro continuo suona solo con l'app nascosta e la
   musica voluta: tiene aperta la sessione audio nei secondi in cui la musica cambia brano, aspetta la rete o riparte
   dopo un errore (iOS sospende un'app nascosta circa 10 s dopo l'ultimo suono). Se il ponte desse fastidio alla musica
   (la mette in pausa), si spegne da solo per sempre su quel telefono.
4. **Un solo guardiano.** Una volta al secondo il motore confronta quello che vuoi (musica sì/no) con quello che
   succede: musica voluta ma ferma → riprova con attese crescenti; ferma da troppo (4 s nascosta, 8 s visibile) →
   riprende lo stesso brano dallo stesso punto da un'altra fonte; se nessuna fonte va → il brano dopo che si può
   suonare (prima quelli sul telefono). Nessun'altra parte dell'app fa ripartire la musica.
5. **Le interruzioni del sistema si rispettano.** Telefonata, Siri, sveglia: il motore aspetta che finiscano
   (`navigator.audioSession.state`) e poi riparte se la musica era voluta. Cuffie staccate = pausa voluta.
6. **Si ricorda tutto.** Coda, posizione e scelta (suona/pausa) restano sul telefono: riaprendo l'app riparte da lì.
7. **Diario.** Ogni evento del motore (con lo stato del lettore e del ponte) va nel diario, che arriva al Mac (scatola
   nera dei dispositivi) e al cloud: un problema si studia sui fatti.

## Fuori dall'app: schermata bloccata, altre app, Centro di Controllo

- `navigator.mediaSession`: titolo, artista, album e copertina (512 px); tasti ⏮ ⏯ ⏭ e la barra del tempo. I gestori si
  registrano di nuovo a ogni `play` (iOS a volte li dimentica). Per podcast e audiolibri (dai moduli) ±15 s al posto di
  ⏮ ⏭ (iOS non li mostra insieme). La posizione si manda solo quando cambia davvero.
- La musica non dipende dal disegno dell'interfaccia: a schermo spento non gira niente di grafico (testo, liste).

## Testo sincronizzato (app/testo.js)

Il testo viene dal Mac (`api/extra/testi/<id>`, con la traduzione se scelta) e resta sul telefono (IndexedDB
`am-testi`) per quando il Mac è spento. La riga cantata è accesa e la luce scorre sulle parole al tempo del canto.
Il disegno segue `audio.currentTime` a ogni fotogramma solo mentre il testo si vede: il motore non ne sa niente,
quindi il testo non può mai fermare la musica. Un tocco su una riga porta la musica lì. Mentre il Mac trascrive dal
vivo (Whisper), le righe nuove arrivano da sole.

## Telecomando tra dispositivi (app/telecomando.js)

- Ogni app aperta manda al Mac il suo stato (brano, posizione, coda) ogni 5 s mentre suona (10 s ferma, 30 s
  nascosta) e aspetta i comandi (attesa lunga di 25 s): ⏯ ⏮ ⏭, posizione, volume, «suona questa coda», stella.
- **Riproduci su…**: il lettore mostra un altro dispositivo e i tasti comandano lui (anche il testo segue il suo brano).
- **Ascolta qui**: la musica dell'altro dispositivo passa a questo, dallo stesso punto, e là si ferma.

## Cosa resta uguale

- I dati sul telefono: brani scaricati (22 000 e più), copertine, playlist, preferiti, impostazioni (`am-…`).
- Le API del Mac e del cloud (`api/musica/…`, `api/extra/…`, il Worker): niente da cambiare sul server.
- I moduli di «Altro» (`x/*.html`: chat, chiamate, posizione, podcast, video, cerca, inviti, gestione…), con la
  stessa `window.AM` (vedi `x/CONTRATTO.md`).
- Scaricamento di tutta la libreria sul telefono, i brani dal cloud con il Mac spento, le playlist dell'account
  uguali su tutti i dispositivi, l'aggiornamento da solo, le chiamate in arrivo.

## Cosa non c'è più, e perché

| Tolto | Perché |
|---|---|
| Equalizzatore, volume uniforme, mix a tempo (BPM), dissolvenza tra i brani | servono Web Audio e due lettori: in secondo piano su iPhone erano la causa delle fermate |
| Videoclip sincronizzati | un secondo elemento con audio si contende la sessione |
| «Canta» con il microfono e Whisper sul telefono | il microfono cambia la sessione audio (può fermare la musica) e il modello da 80 MB pesa sul telefono; i testi li trascrive già il Mac |
| Strato «modifica interfaccia» | complessità senza musica |
| Playlist di Apple Music importate, cartelle di playlist, compositori e opere, classifiche, «Per ritmo», «Crea con l'IA», stazioni | si possono rifare uno alla volta, ognuno con le sue prove, sopra il motore nuovo |
| Importare file dal telefono | si caricano sul Mac con il modulo «Carica» |

## I file

| File | Cosa fa |
|---|---|
| `index.html` | stile e struttura della pagina, carica gli script in ordine |
| `app/base.js` | utilità comuni (impostazioni, eventi, testo sicuro, tempi) |
| `app/motore.js` | il motore di riproduzione (sopra) — senza DOM, provato con un iPhone simulato |
| `app/archivio.js` | IndexedDB `atlante-musica` (meta, files, covers, playlists): lo stesso schema di prima |
| `app/rete.js` | richieste con tempo massimo, Mac e cloud (gettone, brani disponibili, «cloud giù»), le fonti di un brano |
| `app/libreria.js` | catalogo del Mac (ETag), brani, album, artisti, ricerca |
| `app/scarica.js` | scaricamento sul telefono (tutta la libreria, prima i preferiti; nascosta solo i prossimi 3) |
| `app/liste.js` | playlist, preferiti, sincronizzazione con l'account, playlist del Mac e di Atlante |
| `app/testo.js` | testo sincronizzato |
| `app/telecomando.js` | stato, comandi, telecomando, diario al Mac e al cloud, ascolti |
| `app/moduli.js` | scheda «Altro», moduli in riquadro, `window.AM`, chiamate, posizione |
| `app/ui.js` | interfaccia: Libreria, Cerca, Altro, lettore, coda, schede, timer |
| `app/avvio.js` | avvio, aggiornamento da solo, service worker |

## Le prove

- `server/test_motore.js`: l'iPhone simulato (sospensione 10 s dopo l'ultimo suono, sessione chiusa a fine brano,
  interruzioni, rete del Mac e del cloud che cadono, schermata bloccata) con gli scenari veri del diario.
- `server/test_app.js`: libreria, fonti, download, playlist, testo, telecomando, `window.AM`.
- Le prove girano sul Mac prima di ogni aggiornamento (`aggiorna.sh` → `test_extra.py`): se una fallisce, il Mac
  tiene la versione di prima.
