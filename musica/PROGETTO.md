# Atlante Musica – la nuova app (dicembre 2026)

La vecchia app (un solo `index.html` di 8391 righe, sei lettori audio e un mixer Web Audio) si fermava in secondo
piano: il diario dell'iPhone del 9/12 mostra che ogni silenzio arrivava dopo un'interruzione del mixer (AudioContext
«interrupted») e dal passaggio tra un lettore e l'altro. Questa è riscritta da zero, con poche regole semplici.

## Le regole del motore (app/motore.js)

1. **Un lettore per la musica (due solo per la dissolvenza).** Un elemento `<audio>` suona i brani, uno dopo l'altro:
   niente Web Audio (su iPhone in secondo piano l'AudioContext viene interrotto, l'elemento no). Un secondo `<audio>`,
   uguale, serve solo per i 12 s della dissolvenza tra i brani e da lì continua lui: niente passaggi di mano (sotto,
   «La dissolvenza tra i brani»).
2. **Il brano dopo è già pronto.** Mentre suona un brano, il motore sa già da dove prendere il successivo (il file sul
   telefono come `blob:`, se no il Mac, se no il cloud): a `ended` cambia `src` e chiama `play()` nello stesso istante,
   quando iOS considera ancora l'app «che suona».
3. **Il ponte.** Un secondo `<audio>` con 10 s di quasi silenzio in giro continuo suona solo con l'app nascosta e la
   musica voluta: tiene aperta la sessione audio nei secondi in cui la musica cambia brano, aspetta la rete o riparte
   dopo un errore (iOS sospende un'app nascosta circa 10 s dopo l'ultimo suono). Se il ponte desse fastidio alla musica
   (la mette in pausa), si spegne da solo per una settimana su quel telefono (`am-ponte-no`), poi si riprova.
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
- La musica non dipende dal disegno dell'interfaccia: a schermo spento non gira niente di grafico (testo, liste, schede);
  quello che cambia mentre l'app è nascosta si ridisegna una volta sola, quando torna a schermo.

## L'avvio

- Ogni pezzo dell'avvio (libreria, playlist, interfaccia, dispositivo, moduli) va avanti da solo: un errore finisce nel
  diario e il resto parte lo stesso. Con l'interfaccia rotta la musica suona comunque, dalla schermata bloccata e da
  un altro dispositivo.
- Se iOS non apre l'archivio del telefono (IndexedDB bloccato) l'app lo dice e suona dal Mac; se manca anche il Mac lo
  dice, invece di restare su «Carico la libreria».
- **All'avvio si vede la musica (Libreria o Cerca).** Un modulo di «Altro» si apre solo con un tocco o con un
  indirizzo che lo chiede (`?x=…`): la vecchia app riapriva da sola l'ultimo usato (`am-x`), e dopo «Studio e idee»
  ogni apertura finiva su Atlante UCI (9/12). L'indirizzo apre solo i moduli che quel dispositivo vede.
- Gli script si caricano come `app/x.js?v=V`: V cambia con il loro contenuto (`server/versione_app.py --scrivi`), così
  il telefono non mescola mai script vecchi e nuovi. La copia offline (`sw.js`, `atlante-musica-v9`) prende una
  pagina nuova solo dopo tutti i suoi script.

## Testo sincronizzato (app/testo.js)

Il testo viene dal Mac (`api/extra/testi/<id>`, con la traduzione se scelta) e resta sul telefono (IndexedDB
`am-testi`) per quando il Mac è spento. La riga cantata è accesa e la luce scorre sulle parole al tempo del canto.
Il disegno segue `audio.currentTime` a ogni fotogramma solo mentre il testo si vede: il motore non ne sa niente,
quindi il testo non può mai fermare la musica. Un tocco su una riga porta la musica lì. Mentre il Mac trascrive dal
vivo (Whisper), le righe nuove arrivano da sole.

**Karaoke senza Mac (11/12/2026).** La «scorta» mette sul telefono il testo di ogni brano scaricato, uno alla volta e
solo con l'app a schermo: dal Mac quando risponde, se no dal file stesso (tag ID3 SYLT/USLT, MP4 ©lyr, FLAC) e da
LRCLIB chiesto dal telefono (lrclib.net risponde anche alle pagine; un brano ogni 1,5 s). Stesse regole del Mac: un
testo a tempo vale solo con la durata giusta (±3 s), le parole senza tempi si stimano dalle sillabe. «Nessun testo»
trovato dal telefono si tiene a parte (`n:<id>`): con il Mac di nuovo collegato si chiede a lui. Si spegne in «Sul
telefono» (`am-testi-scorta`). Dal file si leggono solo le intestazioni e i riquadri del testo (qualche centinaio di
byte): la copertina dentro il file (spesso 2-5 MB) e l'audio non entrano mai in memoria.

**Karaoke su tutti i brani con voce (24/12/2026).** Sul Mac il lavoro dei testi (LRCLIB, e Whisper per quelli che non
ci sono) è acceso di serie: una volta sola si accende anche dove era spento (`lavoro.json`, `v: 2`); una pausa voluta
resta. Sul telefono la scorta prende anche i testi dei brani che sono solo lì (dal disco, da internet): per titolo,
artista e durata, dal Mac o da LRCLIB (chiave `e:<titolo>|<artista>`).

**La guardia del karaoke (12/12/2026).** Il karaoke resta sempre acceso; cambia solo se iOS chiude l'app di colpo
mentre il karaoke è aperto e a schermo (la memoria del telefono finita). Lo dice la scatola nera (`am-vivo`, con
`karaoke`: non `testo`, che la vecchia app scriveva per il suo), scritta ogni 3 s, all'apertura e alla chiusura del karaoke e a ogni cambio di schermo; le chiusure stanno in
`am-karaoke`. Una chiusura nelle ultime 24 ore: karaoke **leggero** (righe senza la luce parola per parola, ridisegnate
4 volte al secondo invece che a ogni fotogramma, niente traduzione, scorta ferma). Due: karaoke **in pausa** (la
musica va; «Riaccendi adesso» lo riaccende leggero). Passato un giorno torna pieno da solo, anche con l'app aperta.
Una chiusura con l'app nascosta non conta: in tasca il karaoke non disegna, e iOS chiude le app nascoste quando serve
memoria ad altre. A karaoke chiuso righe e parole escono dalla pagina. Se lo script del karaoke non parte, il lettore
si apre sulla copertina e il tasto del testo non c'è.

## La dissolvenza tra i brani (app/dissolvenza.js, 12/12/2026)

La vecchia app sfumava con Web Audio (un mixer e un terzo lettore allineato al brano che finiva): proprio quello che in
secondo piano su iPhone ferma la musica. E nel diario dell'iPhone (9-12/12) non è mai riuscita: ogni «dissolvenza in
uscita» è stata saltata (il lettore della coda non si allineava: scarto da −83 a −366 ms, il limite era 60), e dopo i
cambi di lettore del «mix» (11/12, alle 12:01, 12:03 e 12:07) il lettore nuovo si fermava dopo circa 8 s («finito e mai
ripartito») e il brano dopo veniva saltato. Questa non usa Web Audio e non tocca il volume dei lettori (su iPhone
`volume` non si può cambiare):

1. **La dissolvenza è scritta nel file.** Un MP3 è fatto di fotogrammi da circa 26 ms, ognuno con il suo volume
   (`global_gain`, a passi di 1,5 dB). `app/dissolvenza.js` abbassa quel numero nei fotogrammi degli ultimi 12 s del
   brano (coseno: l'uscita) e dei primi 12 s del brano dopo (seno: l'entrata), e rifà il CRC. Nient'altro cambia: niente
   ricodifica, stessa durata, il resto del file identico bit per bit (provato decodificando con ffmpeg 9 tipi di MP3:
   CBR, VBR, con CRC, MPEG-2 e 2.5, mono, 320 kbit/s, shine, tag ID3; la sfumata segue seno e coseno entro 0,8 dB). Il
   silenzio in fondo al brano (fino a 20 s) si salta: si sfuma la musica, non il silenzio.
2. **Il file scritto è leggero.** Del file sul telefono si leggono solo testa e coda (circa 2 MB), mai tutto; il file
   nuovo è un Blob fatto di fette dell'originale più i pochi byte cambiati. Un file che non si può scrivere (M4A, FLAC…),
   che dà un errore o che tarda più di 1,2 s: il file com'è, senza dissolvenza. Mai senza musica.
3. **Due lettori uguali.** 12 s prima della fine (più il silenzio in fondo) il brano dopo parte sul secondo `<audio>`, e
   tutti e due suonano a volume pieno: le sfumate sono nei file. Diventa «il brano» (schermata bloccata, coda, ascolti)
   solo quando avanza davvero, e continua su quel lettore; il brano che esce finisce la sua coda e il suo lettore si
   svuota.
4. **Se qualcosa non va, il cambio di sempre.** Il secondo lettore rifiutato, che non avanza entro 3 s o che ferma il
   primo (un iPhone che non suona due cose insieme): il brano dopo torna pronto e parte alla fine come prima, dal file
   con la testa pulita (senza l'entrata). E la dissolvenza si spegne da sola per una settimana su quel telefono: solo con
   l'app nascosta per un rifiuto, una partenza mancata o un fermo del nuovo lettore entro 15 s dal passaggio in secondo
   piano (`am-dissolvenza-nascosta-no`); del tutto se un lettore ha fermato l'altro (`am-dissolvenza-no`). «Altro» lo dice.
5. **Quando no.** Solo tra due brani sul telefono, e il brano dopo deve avere la sua entrata scritta (un MP3); chi esce
   dura almeno 45 s, chi entra 30. Mai con il timer «fine del brano», «Ripeti il brano», dopo l'ultimo della coda, per
   podcast e brani da fuori (deciso a brano partito, la sua uscita resta: il brano sfuma e poi si ferma o ricomincia). Si
   spegne in «Altro» (`am-dissolvenza`, accesa di serie).
6. **I comandi.** Cercare dentro la testa scritta, tornare indietro, ripartire da capo: il file con la testa pulita,
   dallo stesso punto. «Ripeti il brano» su un file scritto: il giro in corso finisce (cambiare file a metà sarebbe un
   buco), poi gira il file com'è, senza sfumare a ogni giro. Pausa, avanti, svuota, telefonata durante la dissolvenza:
   tutti e due i lettori si fermano o si chiudono come serve.

Non torna il «mix a tempo» (la dissolvenza allineata ai battiti, BPM): serviva Web Audio.

## Una libreria sola e i download da dove vuoi (app/condivisi.js, 24/12/2026)

Samuele: «Dammi una app che prenda le risorse localmente sul dispositivo, ma che possa fare il download esattamente
come quella sul mac della risorsa che voglia presa da dove voglia … Tieni solo un elenco della musica condiviso, le
canzoni che non sono ancora salvate in locale, ma solo su un altro dispositivo ti autorizzo a scaricarle da dove le
trovi». E: «Fallo cercare anche su mp3juice».

- **Suona dal telefono.** Come prima: prima il file sul telefono, poi il Mac, poi il cloud.
- **Cerca e scarica da dove vuoi.** YouTube Music, YouTube e mp3juice (anche SoundCloud). Con il Mac acceso scarica il
  Mac (yt-dlp, la qualità migliore) e il brano arriva subito sul telefono (`AM.prendi`). Con il Mac spento la ricerca
  passa dal cloud: mp3juice, e YouTube quando mp3juice non accetta il cloud. Il file arriva dal cloud direttamente sul
  telefono se mp3juice lo dà; tornato il Mac, lo prende nella libreria e il telefono sostituisce la sua copia con il
  file del Mac (come i brani presi dal cloud). Se no il brano va nell'elenco condiviso: lo scarica il Mac appena si
  accende, e arriva sul telefono da solo. Quando il cloud non può cercare (in produzione: sotto), il telefono cerca nel
  catalogo di Apple Music (`condivisi.catalogo`): nomi, album, durate e copertine, lo stesso brano su due album una
  volta sola. Il brano scelto entra nell'elenco come `it:<numero>`; con il Mac acceso lo scarica il Mac, cercando
  artista, titolo e durata su YouTube Music (come i brani dal disco degli altri); con il Mac spento arriva direttamente
  sul telefono (sotto, «Il Mac spento»). Se nemmeno l'elenco lo prende, lo dice: «lo scarica il Mac» non sarebbe vero.
- **Perché mp3juice dal cloud non basta (provato in produzione il 24/12/2026).** La pagina di mp3juice dà due gettoni
  firmati da nginx (secure_link) e legati all'indirizzo che l'ha aperta. Da Cloudflare ogni richiesta può uscire da un
  indirizzo diverso, e la ricerca e il convertitore rispondono 403. Dal Mac funziona: l'indirizzo di casa non cambia.
  Il telefono non può leggere la pagina da solo, perché mp3juice non lo permette alle altre app. Falsificare
  l'indirizzo per aggirare il blocco non si fa. Dopo un 403 il cloud va diretto a YouTube per un'ora (2 s in meno a
  ricerca). Ma anche YouTube risponde 403 a Cloudflare (provato con `mp3juice/prova`, e ci mette fino a 8 s): dopo un
  403, o oltre 6 s, per un'ora il cloud non lo chiede più e risponde subito «non accetta». Il catalogo di Apple lo
  chiede il telefono, non il cloud: Apple limita le richieste per indirizzo, e quelli di Cloudflare li usano tutti (da
  un indirizzo di un centro dati, alla seconda richiesta: 403).
  Sul telefono, dopo un errore del file, per 15 minuti i brani non si prendono da soli (`am-cond-rete-no`), ma uno
  toccato si prova lo stesso; una ricerca che non risponde si salta per 10 minuti (sotto, «Il Mac spento»).
- **Un elenco solo.** I brani della libreria del Mac sono già di tutti. Quelli che sono solo su un dispositivo vanno
  nell'elenco condiviso del cloud (`condivisi`, vedi `x/CONTRATTO.md`): gli altri dispositivi li vedono subito in
  libreria, con la nuvola finché non arrivano. Lo stesso id dappertutto: `d<h>` (dal disco, come «Aggiungi dal
  disco»), `y<video>` (YouTube), `q<numero>` (SoundCloud; non `c`, che è delle copie degli invitati), `a<numero>` (dal
  catalogo di Apple Music: solo il nome, lo scarica il Mac). Toccato, un brano che è solo altrove si prende: con il Mac
  lo scarica il Mac (svegliato subito) e il suo file arriva per primo; senza, dal cloud, e suona appena c'è. Con
  «Scarica tutta la musica» acceso arrivano da soli, uno alla volta, con l'app a schermo.
- **Il Mac li prende tutti** nella libreria (`Cloud.condivisi` in `musica_libreria.py`): quello che la libreria ha già
  (stesso titolo, artista e durata entro 3 s) si segna senza riscaricarlo; quello che un telefono ha glielo carica il
  telefono (sotto, «Il Mac torna»), e il Mac aspetta; poi dal video, dal collegamento di
  SoundCloud o cercando artista e titolo (la durata più vicina entro 5 s, mai la versione censurata). Quello che non si
  trova dopo tre prove si segna «non trovato»: non diventa un brano sbagliato. Segnato con il suo id, sul telefono il
  brano diventa quello della libreria (file spostato, preferito, ascolti, playlist).
- **Togliere.** «Elimina» su un brano solo del telefono lo toglie dall'elenco di tutti; tolto da un altro dispositivo,
  esce anche da qui. Mai però: un brano che il cloud ha rifiutato (pieno, non valido) — resta sul telefono e si
  riprova il giorno dopo; un brano che il Mac ha già nella libreria; e un elenco arrivato vuoto non toglie niente.

## Il Mac spento: tutto direttamente sul telefono (24/12/2026)

Samuele: «"Mac non risponde: ricerca, ascolto e download funzionano solo con il Mac acceso." Non posso tenere il mac
acceso e raggiungibile, mi serve scaricare tutto in locale direttamente.»

- **La ricerca**, in quest'ordine (`condivisi.trova`): il cloud, che cerca su YouTube Music attraverso Piped (prima
  fonte del Worker, poi mp3juice e YouTube: vedi `atlante-server`); se il cloud non può (giù, o nessuna fonte gli
  risponde), il telefono chiede lui a YouTube Music attraverso Piped (`condivisi.pipedQui`: due istanze, prima le
  canzoni poi i video, le stesse regole del Worker: niente dirette né Shorts, «- Topic» e VEVO tolti, le censurate
  segnate e in fondo); se nemmeno così, il catalogo di Apple Music. Una fonte che non risponde si salta per 10 minuti.
- **Il file arriva sul telefono, sempre dal cloud** (il convertitore di riserva del Worker, provato in produzione il
  24/12/2026 da un centro dati negli Stati Uniti: MP3 di 7 MB e 5,9 MB). Anche un brano scelto dal catalogo di Apple, o
  un brano dell'elenco condiviso che è solo su un altro dispositivo: si cerca per artista e titolo su YouTube Music, e
  si prende il video con la durata più vicina entro 5 s, mai la versione censurata (`condivisi.videoDi`). Solo se il
  cloud non dà il file il brano va nell'elenco e lo scarica il Mac quando si accende; dopo un errore del file, per 15
  minuti i brani non si prendono da soli, ma uno toccato si prova lo stesso.
- **L'ascolto prima di scaricare** (`AM.anteprimaRete`): i brani del catalogo di Apple con la loro anteprima di 30 s
  (subito, nel tocco: iOS vuole il tocco per suonare; solo da `audio-ssl.itunes.apple.com`); gli altri con il file
  dal cloud tenuto in memoria (un indirizzo `blob:`, che `libreria.esterno` accetta solo così): se poi lo scarichi, non
  si riprende. Un ascolto in memoria non si mette nei preferiti (non è un brano della libreria). L'indirizzo di prima
  si libera dopo 30 s.
- **Gli aggiornamenti dell'app senza il Mac** (`sw.js`): GitHub Pages pubblica la stessa app (il ramo main da cui il
  Mac si aggiorna). Quando il Mac non dà la pagina entro 10 s (o risponde con un errore suo), o quando l'app lo chiede
  perché il Mac non risponde (ogni 30 minuti), la pagina e i suoi script si prendono da lì e vanno nella copia offline
  con gli indirizzi del Mac; si rinnovano anche i moduli già nella copia. La copia resta sempre completa (la pagina
  entra dopo tutti i suoi script; una pagina con meno di 5 script, un file del tipo sbagliato, un rimando altrove o
  nessuna risposta entro 20 s non toccano niente), una volta per volta con le pagine del Mac, al più ogni 10 minuti,
  senza biscotti verso GitHub. Poi l'app si ricarica da sola come quando la dà il Mac: solo se la musica non serve.
  Con il Mac acceso (anche se chiede la password) GitHub non si chiede mai: il Mac resta il primo.
- **I limiti, detti chiari.** `sw.js` stesso arriva solo dal Mac (il browser lo prende solo da lì): questa versione
  arriva sul telefono la prima volta che l'app si apre con il Mac raggiungibile, una volta sola; poi le versioni nuove
  arrivano anche da GitHub. Le istanze di Piped sono di volontari: se cadono entrambe resta il catalogo di Apple (e il
  file si cerca per nome). YouTube dal cloud va e viene (403, oppure oltre 6 s): per questo prima Piped.

## Il Mac torna: i brani presi sul telefono gli arrivano da qui (24/12/2026)

Samuele: «Dammi la possibilità di effettuare localmente il download della musica senza mac collegato, quando il mac si
collega effettua l'upload della nuova musica non sul mac, ma nel mentre dammi la possibilità di effettuare il download
su iPhone».

- **Cosa si carica** (`condivisi.daCaricare`): i brani che ci sono solo sul telefono. Sono quelli aggiunti dal disco
  (`d…`), quelli presi da internet con il Mac spento (`y…`, `q…`, `a…`) e quelli dell'elenco condiviso presi qui dal
  cloud. Prima quelli dal disco, perché l'originale c'è solo qui; poi i più recenti. Non si carica il brano dal disco di
  un altro dispositivo preso qui cercando il nome: qui c'è una copia diversa, e l'originale lo carica quel dispositivo.
- **Come** (`condivisi.carica`): solo quando il Mac risponde, l'app è a schermo e chi la usa è Samuele. Un brano alla
  volta, a pezzi di 2 MB, con `api/extra/caricamenti` (come «Carica nella libreria»). Con il file vanno la voce
  dell'elenco (`k`), i nomi e la copertina che sa il telefono.
  - Uno interrotto riprende da dove era arrivato il Mac. Se si è interrotta la rete e il Mac c'è ancora, riprende un
    minuto dopo; se è l'app che va via, quando torna a schermo.
  - È una catena a parte: i download sul telefono (dal Mac, dal cloud) vanno avanti intanto. Il riquadro «Sul telefono»
    lo dice.
  - La catena si richiama da sola quando scade l'attesa di un brano rimandato, anche se l'elenco condiviso è fermo.
- **Sul Mac** (`Caricamenti`, `Cloud.prima_del_caricamento`): il brano entra subito nella libreria con i nomi del
  telefono (in un file preso da internet possono mancare). La copertina arriva se il file non ne ha una sua: di
  YouTube prima quella grande del video, del catalogo di Apple la stessa a 600×600. Poi il brano si segna preso
  nell'elenco condiviso, e gli altri dispositivi lo prendono dalla libreria.
  - Niente doppioni. Un brano che il Mac ha già non si carica, e il Mac dà il suo: vale se l'ha preso dall'elenco, se
    l'ha caricato un altro telefono, o se nella libreria c'è lo stesso titolo e artista con la durata entro 3 s.
  - Un brano che il Mac sta scaricando si aspetta per mezz'ora: uno scaricamento in corso non si interrompe mai. Uno
    ancora in coda si toglie dalla coda e arriva dal telefono.
  - Lo stesso file mandato di nuovo dopo la fine (la risposta all'ultimo pezzo si era persa) riceve il suo esito.
  - Gli invitati non c'entrano: i loro brani vanno in «Da controllare» come sempre.
- **Le attese del Mac** per le voci dell'elenco che un telefono ha (`da`):
  - non le scarica da sé per una settimana se vengono dal disco (l'originale), per un giorno se vengono da internet;
  - mai nella prima mezz'ora dopo l'avvio, così i telefoni aperti fanno in tempo a caricarle;
  - una voce toccata per ascoltarla su un altro dispositivo si prende subito;
  - una voce senza `da` (nessuno ha il file) si prende subito;
  - un brano che un telefono sta caricando non si scarica, anche dopo un riavvio del Mac.
  Quello che la libreria ha già si segna anche mentre aspetta.
- **Sul telefono, dopo:** il brano di qui diventa quello della libreria con il suo file, senza riscaricarlo, con
  preferito, ascolti e playlist.
  - Se il Mac aveva già il suo file, quello sostituisce il file preso da internet (la qualità migliore). Un brano dal
    disco resta com'è.
  - Il Mac segna il brano nell'elenco condiviso al suo giro. Fino ad allora il telefono se lo ricorda
    (`am-agganciati`), così la voce non torna «solo su un altro dispositivo».
- **Le pause, dette chiare:**
  - disco del Mac pieno, troppi caricamenti a metà o un Mac senza i caricamenti: tutto fermo per un'ora (403: un
    giorno), e il riquadro lo dice;
  - un file che il Mac non vuole (400, 413, 415): quel brano si salta per un giorno.
  Questa versione arriva sul telefono quando l'app si apre (dal Mac, o da GitHub con il Mac spento: sopra).

## Telecomando tra dispositivi (app/telecomando.js)

- Ogni app aperta manda al Mac il suo stato (brano, posizione, coda) ogni 5 s mentre suona (10 s ferma, 30 s
  nascosta) e aspetta i comandi (attesa lunga di 25 s): ⏯ ⏮ ⏭, posizione, volume, «suona questa coda», stella.
- **Riproduci su…**: il lettore mostra un altro dispositivo e i tasti comandano lui (anche il testo segue il suo brano).
- **Ascolta qui**: la musica dell'altro dispositivo passa a questo, dallo stesso punto, e là si ferma.

## Cosa resta uguale

- I dati sul telefono: brani scaricati (22 000 e più), copertine, playlist, preferiti, impostazioni (`am-…`).
- Le API del Mac e del cloud (`api/musica/…`, `api/extra/…`, il Worker). Sul Mac una sola aggiunta: gli invitati
  possono caricare anche gli script `app/*.js` (come la pagina).
- I moduli di «Altro» (`x/*.html`: chat, chiamate, posizione, podcast, video, cerca, inviti, gestione…), con la
  stessa `window.AM` (vedi `x/CONTRATTO.md`).
- Scaricamento di tutta la libreria sul telefono, i brani dal cloud con il Mac spento, le playlist dell'account
  uguali su tutti i dispositivi, l'aggiornamento da solo, le chiamate in arrivo.

## Cosa non c'è più, e perché

| Tolto | Perché |
|---|---|
| Equalizzatore, volume uniforme, mix a tempo (BPM), «Mood» | servono Web Audio: in secondo piano su iPhone era la causa delle fermate. (La dissolvenza tra i brani è tornata senza Web Audio: sopra) |
| Videoclip sincronizzati | un secondo elemento con audio si contende la sessione |
| «Canta» con il microfono e Whisper sul telefono | il microfono cambia la sessione audio (può fermare la musica) e il modello da 80 MB pesa sul telefono; i testi li trascrive già il Mac. `x/canta.js` e `x/trascrivi.js` non si caricano più (né vanno nella copia offline) |
| Strato «modifica interfaccia» | complessità senza musica |
| Playlist di Apple Music importate, cartelle di playlist, compositori e opere, classifiche, «Per ritmo», «Crea con l'IA», stazioni | si possono rifare uno alla volta, ognuno con le sue prove, sopra il motore nuovo |
| Importare file dal telefono | si caricano sul Mac con il modulo «Carica» |
| Riaprire all'avvio l'ultimo modulo di «Altro» | aprendo la musica si deve vedere la musica (sopra, «L'avvio») |

## I file

| File | Cosa fa |
|---|---|
| `index.html` | stile e struttura della pagina, carica gli script in ordine |
| `app/base.js` | utilità comuni (impostazioni, eventi, testo sicuro, tempi) |
| `app/motore.js` | il motore di riproduzione (sopra) — senza DOM, provato con un iPhone simulato |
| `app/dissolvenza.js` | la dissolvenza scritta negli MP3 (volume dei fotogrammi in testa e in coda, CRC) — senza DOM |
| `app/archivio.js` | IndexedDB `atlante-musica` (meta, files, covers, playlists): lo stesso schema di prima |
| `app/rete.js` | richieste con tempo massimo, Mac e cloud (gettone, brani disponibili, «cloud giù»), le fonti di un brano |
| `app/libreria.js` | catalogo del Mac (ETag), brani, album, artisti, ricerca; il file sul telefono con la dissolvenza scritta |
| `app/scarica.js` | scaricamento sul telefono (tutta la libreria, prima i preferiti; nascosta solo i prossimi 3; Mac spento: dal cloud, poi sostituiti dal file del Mac) |
| `app/disco.js` | «Aggiungi dal disco»: brani scelti dall'app File (un disco collegato al telefono) e copiati nell'app, senza Mac né rete; quelli del catalogo si agganciano al loro brano |
| `app/condivisi.js` | l'elenco condiviso (una libreria sola su tutti i dispositivi); con il Mac spento ricerca (cloud, YouTube Music dal telefono, catalogo di Apple), ascolto e brani da internet direttamente sul telefono; tornato il Mac, il caricamento dei brani presi qui |
| `app/liste.js` | playlist, preferiti, sincronizzazione con l'account, playlist del Mac e di Atlante |
| `app/testo.js` | testo sincronizzato; karaoke senza Mac (scorta, tag del file, LRCLIB dal telefono) |
| `app/telecomando.js` | stato, comandi, telecomando, diario al Mac e al cloud, ascolti |
| `app/moduli.js` | scheda «Altro», moduli in riquadro, `window.AM`, chiamate, posizione |
| `app/ui.js` | interfaccia: Libreria, Cerca, Altro, lettore, coda, schede, timer, interruttore della dissolvenza |
| `app/avvio.js` | avvio, aggiornamento da solo (dal Mac, o dalla copia su GitHub con il Mac spento), service worker |
| `sw.js` | copia offline: la pagina con tutti i suoi script, i moduli, le notifiche; con il Mac spento le versioni nuove dalla copia su GitHub |
| `server/versione_app.py` | la versione degli script negli indirizzi di `index.html` (`--scrivi` dopo ogni modifica di `app/`) |

## Le prove

- `server/test_motore.js`: l'iPhone simulato (sospensione 10 s dopo l'ultimo suono, sessione chiusa a fine brano,
  interruzioni, rete del Mac e del cloud che cadono, schermata bloccata) con gli scenari veri del diario; la
  dissolvenza con i due lettori (a schermo acceso, nascosta, rifiutata, un lettore che ferma l'altro, il brano dopo che
  non parte o arriva tardi, i comandi durante, «Ripeti il brano», timer, spenta a metà).
- `server/test_dissolvenza.js`: la dissolvenza negli MP3 con fotogrammi costruiti dalla norma (MPEG-1, 2 e 2.5, mono e
  stereo, CRC, ID3, Xing/Info, falsi inizi, file tagliati) e due MP3 veri di LAME: cambia solo il volume, il CRC è
  giusto, il silenzio in fondo si salta; un M4A o un file illeggibile non danno mai un errore.
- `server/test_app.js`: l'app intera (index.html e tutti gli script) su un iPhone simulato con un Mac finto: si apre
  subito e suona; schermata bloccata; in un'altra app e a schermo bloccato senza disegnare; telecomando nei due
  sensi; testo sincronizzato; karaoke senza Mac; la guardia del karaoke (leggero, pausa, «Riaccendi», un giorno dopo
  pieno; la chiusura in tasca non conta); karaoke rotto; testo dal file senza leggere copertina e audio; Mac spento;
  archivio del telefono bloccato (anche senza Mac); chiusa da iOS mentre suonava; nessun modulo riaperto all'avvio; interfaccia rotta; niente codice da fuori nella pagina; aggiornamento solo
  quando la musica non serve; la dissolvenza tra MP3 sul telefono (il file scritto dalla libreria, il secondo lettore in
  un'altra app, l'interruttore, le guardie, un file che non si lascia leggere); una libreria sola (i miei brani
  nell'elenco, quelli degli altri dispositivi da internet attraverso il cloud, agganciati poi al brano del Mac con
  preferito e playlist, il rifiutato che resta, tolti da un dispositivo e da tutti); il karaoke dei brani solo del
  telefono; il Mac spento (ricerca dal cloud, da YouTube Music dal telefono e dal catalogo di Apple, il brano scelto o
  dell'elenco che arriva sul telefono cercato per nome, l'ascolto prima di scaricare, la versione nuova da GitHub
  aperta solo quando la musica non serve); il Mac che torna (i brani presi qui gli arrivano a pezzi con i loro nomi e
  la copertina, la ripresa dopo la rete persa e dopo l'app nascosta, intanto un download che arriva, il disco del Mac
  pieno, quello che il Mac ha già o sta scaricando, l'originale di un altro dispositivo che non parte, l'aggancio
  senza riscaricare anche prima che l'elenco lo sappia, la catena che si richiama da sola con il cloud in pausa). Ogni
  correzione è stata provata rimettendo il guasto (la prova deve fallire).
- `server/test_specchio.js`: `sw.js` com'è su un telefono finto, per la copia su GitHub: con il Mac che non risponde o
  dà un errore suo la versione nuova entra completa e con gli indirizzi del Mac (i moduli già nella copia rinnovati,
  nessuno aggiunto), l'app lo sa; una copia sbagliata non tocca niente e la volta dopo, sistemata, arriva; al più ogni
  10 minuti; con il Mac acceso o che chiede la password mai; il Mac e GitHub insieme una volta per volta.
- `server/test_extra.py`, `TestCloudMusica.test_8_caricato_dal_telefono` e `TestCaricatiDalTelefono`: il Mac che riceve
  i brani dei telefoni (le attese, la mezz'ora dopo l'avvio, «subito», niente doppioni, gli scaricamenti in coda o in
  corso, i nomi e la copertina del telefono, gli invitati esclusi).
- `server/test_sicurezza.js` e `server/test_condividi.js`: i pezzi dell'app uno per uno (copertine, nomi da fuori,
  gettone delle chiamate, indirizzo, controllo remoto solo verso Atlante Accessi, «Condividi l'app», copia offline).
- Le prove girano sul Mac prima di ogni aggiornamento (`aggiorna.sh` → `test_extra.py`, con JavaScriptCore): se una
  fallisce, il Mac tiene la versione di prima. `TestVersioneApp` blocca anche una versione degli script non aggiornata.
