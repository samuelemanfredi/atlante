# Moduli extra di Atlante Musica — contratto comune

L'app Musica (`musica/index.html`) ha una scheda **Altro** che apre ogni modulo (`musica/x/<nome>.html`)
in un riquadro a tutto schermo **dentro l'app**: la musica continua a suonare, il mini player resta.
Su iPad e Mac (finestra da 800 × 560 px in su) il riquadro sta accanto alla barra laterale, che elenca tutti i moduli:
largo circa 540–1100 px, e l'utente passa da un modulo all'altro senza tornare ad Altro.
Il server sul Mac (`musica/server/musica_libreria.py`) serve sia l'app sia queste pagine e le API `api/extra/`.

## Regole per ogni modulo
- Un file HTML autonomo in `musica/x/`, in italiano, che include `kit.css` e `kit.js` (`window.AX`).
- Nessun framework; librerie esterne solo da `cdn.jsdelivr.net/npm/<pacchetto>@<versione esatta>` o `unpkg.com`, caricate solo quando servono.
- Funziona su iPhone (Safari, PWA installata) e su Mac (Safari/Chrome); larghezza minima 320 px; tema chiaro/scuro da `kit.css`.
- Dati dell'utente: `AX.store` (localStorage, prefisso `ax-`) o IndexedDB proprio del modulo (nome `ax-<modulo>`). Mai numeri completi di carte di pagamento, CVV o password.
- Se il Mac non risponde (`(await AX.stato()).ok === false`) il modulo resta usabile per tutto ciò che non dipende dal Mac e lo dice con una nota chiara.
- Audio da riprodurre (podcast, audiolibri, voce) → `AX.player.play([{id,title,artist,album,url,cover}], start, 'Nome lista')`: suona nel lettore dell'app (schermata di blocco, CarPlay, cuffie).
- Intestazione con `AX.header('Titolo')` (pulsante «‹ Altro» che chiude il riquadro).
- Niente `alert()`/`confirm()`: usare `AX.toast` e controlli nella pagina.

## API del Mac (`AX.api(path, opt)` → JSON; errori: `{errore:"testo"}` con codice ≥ 400)
Aperta da Internet (`tailscale funnel`) senza password, ogni API risponde 401 con `X-Atlante-Accesso: richiesto`: `AX.fetchT` (e quindi `AX.api`, `AX.proxy`) fa aprire all'app la pagina della password.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `stato` | `{ytdlp:bool, ffmpeg:bool, say:bool, ollama:bool, modelli:[nomi], video_dir, libri_dir, sistema}` |
| GET | `proxy?url=<url codificato>` | il contenuto della pagina/feed (stesso Content-Type), max 15 MB, solo http/https pubblici (`AX.proxy(url)` restituisce la Response) |
| POST | `video` `{url, tipo:'video'|'audio', qualita:'1080'|'720'|'best'}` | `{id}` — scaricamento con yt-dlp in sottofondo |
| GET | `video` | `{lavori:[{id,url,titolo,tipo,stato:'in coda'|'in corso'|'fatto'|'errore',progresso:0-100,file,nome,dimensione,errore}]}` |
| GET | `video/file/<id>` | il file scaricato (con Range) |
| POST | `video/<id>/annulla` | `{ok:true}` |
| GET | `musica/cerca?q=<testo>&fonte=ytm\|yt` | `{fonte, risultati:[{id,titolo,artista,album,durata,copertina,explicit,censurata}]}` — YouTube Music (predefinita) o YouTube; le censurate in fondo |
| GET | `musica/ascolta/<id YouTube>` | l'audio del brano per ascoltarlo prima (m4a, con Range; la prima volta ~15 s) |
| POST | `musica` `{id, titolo, artista, album, copertina, explicit}` oppure `{url}` | `{id}` — scarica il brano in MP3 (tag, copertina, purl) nella cartella della musica scaricata, che fa parte della libreria; lo stesso brano due volte = lo stesso lavoro |
| GET | `musica` | `{lavori:[{id,yt,url,titolo,artista,album,stato,progresso,nome,dimensione,brano,errore}]}` — `brano` = id nel catalogo quando è in libreria |
| POST | `musica/<id>/annulla` | `{ok:true}` — ferma lo scaricamento; uno finito esce dall'elenco (il brano resta) |
| GET | `dispositivi` | `{dispositivi:[{id,nome,tipo,fa,stato}]}` — le app aperte sentite negli ultimi 60 s (telecomando dell'app: `fa` = secondi dall'ultimo stato) |
| POST | `dispositivi/<id>/stato` `{nome,tipo,stato}` | `{comandi:[…]}` — lo manda ogni app ogni pochi secondi |
| GET | `dispositivi/<id>/comandi?attesa=25` | `{comandi:[…]}` appena arriva un comando (attesa lunga) |
| POST | `dispositivi/<id>/comando` `{azione, …}` | `{ok:true}` — toggle, play, pause, next, prev, seek {t}, volume {v}, suona {coda,t,da,shuffle,repeat}, preferito {id,on} |
| POST | `preferito` `{azione:'aggiungi'\|'togli'\|'cambia', tipo}` (anche nell'indirizzo) | `{ok, preferito, prima, brano:{id,titolo,artista,album}, dispositivo:{id,nome,tipo}, testo}` — ★ dalla schermata di blocco: il brano che suona su un dispositivo della persona (prima uno che suona, poi quello del `tipo`, poi l'ultimo sentito) va nei Preferiti dell'account e l'app riceve `preferito` {id, on}; con `?formato=testo` solo la riga `testo` (anche gli errori, con ⚠️), sempre 200: la mostra il comando rapido. Solo con un account |
| GET | `preferito/comando-rapido` | il comando rapido «Preferito Atlante» firmato (`<cache>/preferito.shortcut`, preparato da uno script sul Mac); 404 se non c'è. Solo Samuele |
| POST | `libreria-app/codice` `{id, nome, tipo}` | `{codice, invio, scade, comando}` — l'indirizzo d'invio per il comando rapido «Libreria per Atlante» (vale 30 minuti, per l'account di chi lo chiede). Con un account |
| POST | `libreria-app/invio/<codice>` testo: una riga per brano `titolo⇥artista⇥album` | un testo da mostrare (✓ o ⚠️): lo manda il comando rapido, anche da Internet senza biscotto (la chiave è il codice). La libreria del dispositivo sostituisce quella di prima (al più 50 000 brani, 8 MB) |
| GET | `libreria-app` | `{librerie:[{id,nome,tipo,ricevuta,n}], comando}` — le librerie lette dai dispositivi dell'account (al più 8) |
| GET DELETE | `libreria-app/<id>` | `{id,nome,tipo,ricevuta,brani:[[titolo,artista,album]]}` / `{ok}` |
| GET | `libreria-app/comando-rapido` | il comando rapido «Libreria per Atlante» generato e firmato dal Mac (`shortcuts sign --mode anyone`, in `<cache>/comandi-rapidi/`); 503 se non si può firmare (allora si crea a mano) |
| POST | `libreria-app/mac` | `{ok,id:'mac-musica',n}` — la libreria di Musica del Mac stesso (osascript; la prima volta macOS chiede il permesso in Automazione). Solo Samuele |
| GET | `diari` | `{dispositivi:[{id,nome,tipo,agg,voci:[…]}]}` — solo Samuele: la scatola nera dei diari audio (`stato.mix.diario`) dei suoi dispositivi, tenuta sul disco del Mac (al più 400 voci per dispositivo, 30 dispositivi) |
| GET | `voci` | `{voci:[{nome, lingua, esempio}]}` — voci di sintesi del Mac (`say -v ?`), prima quelle italiane |
| POST | `audiolibro` `{titolo, autore, voce, velocita, capitoli:[{titolo, testo}]}` | `{id}` — ogni capitolo diventa un file m4a con `say` |
| GET | `audiolibro` | `{lavori:[{id,titolo,autore,stato,progresso,capitoli:[{n,titolo,pronto:bool,durata}]}]}` |
| GET | `audiolibro/file/<id>/<n>` | m4a del capitolo n (da 0), con Range |
| DELETE | `audiolibro/<id>` | `{ok:true}` |
| GET | `ia` | `{attiva:bool, modelli:[...], modello}` |
| POST | `ia` `{prompt, sistema, json:bool, modello}` | `{testo}` — IA locale (Ollama su `localhost:11434`), tempo massimo 180 s |
| GET | `idee` | `{idee:[{id,testo,creato,stato}], restano, max_caratteri, max_giorno}` — le idee di chi chiede (anche un invitato), la più recente per prima; `stato` = nuova, proposta, accettata, scartata, fatta |
| POST | `idee` `{testo}` | `{idea, restano}` — al più 2000 caratteri e 10 idee al giorno per persona (429 oltre) |
| GET | `tematiche` | `{gruppi:[{id,nome,playlist:[{id,nome,descrizione,n,durata,copertine}]}], stato:{attivo,fatti,totale,ora}, ia:{rimaste,al_giorno}}` — Playlist di Atlante fatte dal Mac (anche per gli invitati); le vuote non ci sono |
| GET | `tematiche/<id>` | `{id,nome,descrizione,n,brani:[id del catalogo]}` (404 se vuota o sconosciuta) |
| GET | `tematiche/ritmi` | `{ritmi:{id:[bpm,regolarita,energia,modo,db,mood]}, buonumore:[[id,peso]], umori:[{id,nome}]}` — per «Per ritmo», «Mood», «Mettimi di buonumore» e il volume uniforme (l'app lo tiene per quando non c'è rete); modo 1 maggiore, -1 minore, 0 incerto; db: volume del brano (dB RMS dei pezzi misurati), null se misurato prima; mood: un bit per ogni voce di `umori` (Focus, Rilassamento, Attivazione… le playlist di Atlante non vuote, in quell'ordine); un brano con un mood ma senza audio misurato ha bpm null |
| GET | `tematiche/campione` | `{stato, brani:[{titolo,artista,anno,generi,fonte,italiano,bpm,energia,regolarita,tonalita,playlist}]}` — solo Samuele: controllo a mano dei dati dei brani |
| POST | `tematiche/ia` `{richiesta}` oppure `{su_misura:true, ascolti:[{id,n,fav}]}` | `{nome,criteri,riassunto,brani,durata,note,rimaste}` — anteprima: l'IA traduce la richiesta in criteri, il Mac sceglie i brani dalla libreria; una richiesta all'IA alla volta, 20 al giorno per persona (429) |
| POST | `tematiche/condivise` `{nome,brani,locale}` | `{id,n}` — «Condividi in Atlante» (la stessa `locale` di nuovo la aggiorna) |
| DELETE | `tematiche/condivise/<id>` | `{ok:true}` — solo chi l'ha condivisa o Samuele |
| GET | `dispositivo` | `{nome, sistema, versione, avvio, memoria:{totale,libera}, dischi:[{nome,percorso,totale,libero}], pulizia:[{nome,percorso,dimensione}]}` |
| GET | `ascoltati` | `{io:{nome,condivido,ascolti,cambia}, settimana:[…], mese:[…], per_te:[{…,da}], condivisi:[{nome,brani}], soglia}` — classifiche «I più ascoltati in Atlante» (uguali per tutti; un brano solo se l'hanno ascoltato almeno `soglia` persone), «Per te» e «Cosa ascolta …» di chi condivide; ogni brano `{brano,titolo,artista,album,copertina}` |
| POST | `ascoltati` `{ascolti:[{brano, giorno:'AAAA-MM-GG'}]}` | `{contati, scartati}` — brani del catalogo che hanno suonato davvero (anche quelli di giorni passati, fatti senza rete) |
| POST | `ascoltati/condividi` `{si:bool}` | `{condivido}` — «Condividi i miei ascolti» (spento all'inizio) |
| DELETE | `ascoltati` | `{ok, cancellati}` — cancella dal Mac mini i propri ascolti |
| GET | `ascoltati/anche/<brano>` | `{brani:[…]}` — «Chi ascolta questo brano ascolta anche…» |

### Chat cifrata (`chat/…`, fase 5a)
Per Samuele (`"p"`) e per gli invitati; dalla rete di casa senza biscotto 403. Il Mac mini riceve solo cifrato (vedi
`x/chat-cifra.js`): ognuno vede solo le sue conversazioni e solo i messaggi diretti ai suoi dispositivi, Samuele compreso.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `chat/stato` | `{io:{id,nome}, dispositivi:[{id,tipo,creato,visto,notifiche,questo}], vapid, pezzo, giorni, v}` |
| POST | `chat/dispositivi` `{id, chiave}` | come `chat/stato` — chiave pubblica P-256 non compressa in base64url; 409 se l'id è di un altro |
| GET | `chat/persone` | `{io, persone:[{id,nome,dispositivi:[{id,chiave,attivo}]}], bloccati:[id], v}` |
| GET | `chat/conversazioni` | `{conversazioni:[{id,tipo:'due'\|'gruppo',membri,nome,creatore,creato,ultimo,stati:{persona:{c,l}},eventi}], v}` |
| POST | `chat/conversazioni` `{con}` o `{nome, membri}` | `{conversazione}` — la chat a due è sempre la stessa; gruppi al più 32 persone |
| POST / DELETE | `chat/conversazioni/<id>/membri` `{persone}` · `…/membri/<persona>` | aggiunge, toglie (chi ha creato il gruppo) o esce (sé stessi) |
| POST | `chat/conversazioni/<id>/letto` `{seq}` | `{ok:true}` |
| POST | `chat/messaggi` `{id, conv, disp, corpo, sale, chiavi:{disp:chiave}, allegati}` | `{seq, t}`; 409 `{mancano:[disp]}` se manca un dispositivo (chiavi cambiate), 409 `{nessuno:true}` se l'altra persona non ha ancora la chat |
| GET | `chat/messaggi?disp=&dopo=&v=&attesa=25` | `{messaggi:[{seq,id,conv,da,disp,t,corpo,sale,chiave,allegati}], fino, altri, v}` — attesa lunga; `dopo` conferma la consegna |
| POST | `chat/allegati` `{conv, dimensione, pezzi}` | `{id, pezzo}` — al più 200 MB in chiaro, pezzi da 8 MB (+28 byte cifrati) |
| POST / GET | `chat/allegati/<id>/<n>` | il pezzo cifrato (`application/octet-stream`); si scarica solo se si è ricevuto il messaggio |
| POST / DELETE | `chat/blocchi` `{persona}` · `chat/blocchi/<persona>` | `{bloccati}` |
| POST / DELETE | `chat/push` `{disp, endpoint}` · `chat/push/<disp>` | notifiche (solo servizi di Apple, Google, Mozilla, Microsoft) |
| GET | `chat/avvisi?disp=` | `{avvisi:[{conv,da,nome,gruppo,n,t}], chiamate:[{id,evento:'arriva'\|'persa'\|'chiusa',nome,video,t}]}` — per il testo della notifica, letto dal service worker (`sw.js`: «Chiamata da…», «Videochiamata da…», «Chiamata persa da…», etichetta `chiamata-<id>`; «chiusa» la toglie) |

Playlist dell'account: `GET api/extra/liste?dopo=<seq>` e `POST api/extra/liste {playlist:[{id,name,ids,created,updated,deleted?,cartella?}], dopo}` → `{playlist, alias, seq}`; le usa l'app (Samuele e ogni invitato hanno le loro, uguali su tutti i loro dispositivi; `_preferiti` sono i Preferiti; `_fissati` i Fissati in cima alla Libreria, con `fissati:[{t:'song'|'album'|'artist'|'playlist', k}]` al più 30 e `ids:[]`; `cartella` = nome della cartella della playlist, al più 100 caratteri). Il catalogo del Mac dà anche `composer`, `work` e `movement` quando i tag li hanno (TCOM/MVNM, ©wrt/©wrk/©mvn, COMPOSER/WORK/MOVEMENTNAME).

## API dell'app che ospita (`AX.player`, oppure `parent.AM`)
`playExternal(items, start, from)`, `toggle()`, `next()`, `prev()`, `seek(sec)`,
`now()` → `{id,title,artist,album,cover,playing,ext,t,d}` oppure `null`, `onChange(cb)` → funzione per smettere, `toast(msg)`, `close()`,
`libreria()` → Promise (rilegge il catalogo del Mac), `suona(ids, start, from)` e `dopo(id)` per i brani della libreria (id del catalogo, es. `brano` di `musica`).
Dal 24/12/2026, per «Cerca e scarica»: `prendi(ids)` → quanti (i brani della libreria appena scaricati dal Mac vanno sul
telefono, in testa alla coda dei download); con il Mac spento `cloudOk()` → true se il cloud c'è ed è Samuele,
`cloudNo()` → perché no: `'invitato'` (cerca e scarica solo Samuele), `'senza'` (il telefono non ha ancora la chiave del
cloud), `'giu'` (il cloud adesso non risponde) o `''`;
`cercaRete(q)` → Promise `{risultati, fonte:'ytm'|'yt'|'mj'|'it', qui?}` (`'ytm'`: YouTube Music, attraverso il cloud
o, con `qui:true`, chiesto dal telefono; `'yt'`: video di YouTube; `'mj'`: mp3juice; `'it'`: né il cloud né YouTube
Music rispondono, e i risultati vengono dal catalogo di Apple Music, chiesto dal telefono: nomi, durate, copertine e
`anteprima`, l'indirizzo dell'anteprima di 30 s di Apple o `''`); `scaricaRete(r)` → Promise `{id}` (il brano è sul
telefono: anche uno del catalogo, cercato per artista, titolo e durata su YouTube Music) o `{id, inArrivo:true}` (il
cloud adesso non dà il file: è nell'elenco condiviso e lo scarica il Mac appena si accende); un errore se nemmeno
l'elenco lo prende. `anteprimaRete(r)` → Promise: suona un risultato prima di scaricarlo (`fonte 'it'`: l'anteprima di
Apple, chiamato nel tocco; gli altri: il file dal cloud tenuto in memoria, che `scaricaRete` poi usa senza riprenderlo);
un errore se non si può.

## Moduli
| File | Contenuto |
|---|---|
| `cerca.html` | cerca su YouTube Music e YouTube (anche dalla barra del tasto **+** dell'app), ascolta prima, scarica nella libreria, scarica da un link; con il Mac spento cerca attraverso il cloud (o dal telefono, o nel catalogo di Apple), ascolta prima e scarica direttamente sul telefono; «Cerca anche su» altri siti (mp3juice.sc segnato come sito a rischio, voluto da Samuele) |
| `podcast.html` | cerca (iTunes Search API), iscrizioni, episodi dal feed (via proxy), ascolto con ripresa del punto, scarica per l'ascolto offline |
| `libri.html` | libri (EPUB, TXT, PDF testuale, testo incollato) e lettore; lettura ad alta voce con voce naturale; «Crea audiolibro» col Mac; audiolibri (anche LibriVox) |
| `video.html` | accesso ai servizi di streaming; scarica video/audio da qualsiasi sito supportato da yt-dlp sul Mac; elenco scaricati |
| `live.html` | andare in diretta su social e piattaforme di streaming audio/video: collegamenti, prova fotocamera/microfono, chiavi di trasmissione (solo sul dispositivo) |
| `naviga.html` | navigatore GPS con musica (comandi del lettore sempre visibili), istruzioni vocali, vignette autostradali con link ufficiali, scheda veicolo da foto e targa |
| `auto.html` | «La mia Volkswagen», solo Samuele (voce `solo:'proprietario'` in XMODS, e il Mac risponde 403 agli altri): stato dell'auto, apri e chiudi con l'S-PIN, clima, sbrinamento, ricarica, posizione; Diario; Rendimento della batteria secondo la temperatura; Viaggio con le soste di ricarica. Vedi la sua sezione |
| `benessere.html` | conta calorie (Open Food Facts), «Settimana» (dispendio dal calendario .ics, bilancio dieta e integratori, confronto prezzi), Trainer |
| `strumenti.html` | ricerca del prezzo migliore, negozi per categoria, risolutore di test (crocette e domande aperte), carte fedeltà e di pagamento, gestore dispositivo |
| `idee.html` | «Idee»: l'invito a proporre miglioramenti dell'app, il modulo per mandarne una e «Le tue idee» con lo stato (aperto anche agli invitati); le idee di tutti sono in Gestione → Idee |
| `studio.html` | Atlante UCI (accesso con le proprie credenziali), notizie di ciclismo, allenamenti creati dall'IA su qualsiasi argomento, Assistente Idee |
| *(nessun file)* | «Controllo remoto» (gruppo Gestione, solo Samuele): non è una pagina in `x/`. Apre in una finestra a parte Atlante Accessi, lo schermo dei Mac, dalla sua porta pubblica: `https://<nome del Mac mini>:8443/` (Funnel, `remotoUrl` nell'app), lo stesso link con Tailscale acceso o spento. La sicurezza è di Accessi (utente e password, senza codice a 6 cifre, poi la password del Mac). Accessi non si lascia aprire dentro un riquadro (`frame-ancestors 'none'`). Da `127.0.0.1` il nome non si sa: l'app lo spiega con un avviso |

## Playlist del Mac e disco di backup (nell'app, non nei moduli)
In Libreria › Playlist, sotto «Dal Mac», l'app mostra le playlist del Mac, di sola lettura: le cartelle di
`Musica Cloud/Playlist` (una per playlist, con i link ai brani; id `AM-…` come nell'app del Cloud) e quelle della vecchia
pagina radio (`~/.cloud-web/playlist.json`, id `RA-…`). I brani sono quelli del catalogo; «Copia nelle mie playlist» ne fa
una del telefono. Sul server: `--playlist-dir` o `ATLANTE_PLAYLIST_DIR`, `--playlist-json` o `ATLANTE_PLAYLIST_JSON`; il
disco di backup con `--backup-dir` o `ATLANTE_BACKUP_DIR` (letto dopo le cartelle, senza doppioni; col disco principale
staccato i brani arrivano da lì con lo stesso id). Cartelle, file della radio e backup si leggono soltanto.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `playlist` | `{playlist:[{id, nome, fonte:'disco'\|'radio', brani:[id del catalogo], fuori}]}` — solo Samuele (vuoto per gli altri, 403 agli invitati); `fuori` = voci che la libreria non ha; quelle senza brani della libreria non ci sono |

## Rete: Tailscale (Gestione → Rete e modulo «Rete e VPN»)
Un'app web non può accendere il VPN del telefono: si comanda Tailscale sul Mac mini e si guida il telefono.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `io` | `{ruolo, persona, nuove, via:'tailscale'\|'casa'\|'internet'}` — `via`: da dove arriva questo dispositivo (per tutti) |
| GET | `gestione/rete` | solo Samuele: `{installato, collegato, stato, errore, versione, nome, dns, indirizzo, rete, dispositivi:[{nome,sistema,indirizzo,online,visto}], serve:[{porta,indirizzo,destino,funnel}], questo, pannello, funnel:{acceso,porta,indirizzo,destino,porte,predefiniti:{porta,destino},pubblico}, uscita:{annunciata,approvata}}` |
| POST | `gestione/rete/funnel` `{acceso, porta?:443\|8443\|10000, destino?:'http://127.0.0.1:<porta>'}` | lo stato come sopra; se Tailscale dice di no 409 `{errore, dettaglio, link, pannello, rete}` (`pannello`: va permesso nel pannello di Tailscale) |
| POST | `gestione/rete/uscita` `{acceso}` | uscita da casa (exit node): lo stato come sopra, o 409 come per Funnel |

| File | Contenuto |
|---|---|
| `canta.js` | **non più usato (09/12/2026): l'app nuova non ha «Canta» e non lo carica; resta qui finché il Mac lo serve, poi si può togliere.** Prima: non un modulo, girava dentro index.html, dopo il karaoke. Il tasto 🎤 del testo accende il microfono: il bordo della parola diventa verde se la canti a tempo, rosso se fuori tempo (mappa tempo/testo dal testo a tempo; riga per riga si riallinea alla musica misurando l'entrata; il ritardo cuffie/microfono si misura da solo). Per i brani senza testo (né file, né LRCLIB, né Whisper del Mac, nemmeno dal vivo) li trascrive sul telefono con `trascrivi.js` mentre suonano; il testo resta in IndexedDB («am-testi», chiave `tel|<brano>`) e vale finché il Mac non ne dà uno |
| `trascrivi.js` | **non più usato (09/12/2026), come `canta.js`.** Prima: Web Worker (modulo): Whisper base nell'app con transformers.js 3.8.1 (jsdelivr) e il modello `onnx-community/whisper-base_timestamped` (Hugging Face, circa 80 MB, una volta sola, poi nella Cache Storage); WebGPU se c'è, se no WebAssembly; la lingua dal primo pezzo con la voce; pezzi da 25 s ogni 20 con le parole a tempo |
| `password.html` | solo Samuele (Gestione): password per aprire Atlante da Internet. Dalla rete Tailscale o dal Mac si rifà senza quella vecchia, da Internet serve quella di adesso; la crea («Creane una per me») e la fa salvare nell'app Password dell'iPhone (Face ID); «Esci da tutti gli altri dispositivi». Il modulo è un vero invio a `../accesso` (campo `torna=password`): il Mac rimanda qui con `?fatto`, `?uscito` o `?errore=` |
| `rete.html` | per tutti: se questo dispositivo arriva con Tailscale, dalla rete di casa o da Internet; come accendere Tailscale (App Store, Google Play); agli invitati spiega che non serve. Resta nella copia offline |

## Caricamenti, «Da controllare», film e contenuti (Gestione, parte 2)
Moduli: `carica.html` (Carica nella libreria: brani e film, «I miei caricamenti»; per tutti, invitati compresi),
`controllo.html` e `contenuti.html` (Gestione → Da controllare e Contenuti, solo Samuele, aperti da `gestione.html`).
Un invitato usa anche `cerca.html`: i brani che scarica vanno in «Da controllare» e l'app ne prende una copia
(`AM.copie()`). Ognuno vede e tocca solo i suoi caricamenti; Samuele non ha il limite giornaliero e i suoi brani entrano subito.

| Metodo | Percorso | Risposta |
|---|---|---|
| POST | `caricamenti` `{tipo:'brano', nome, dimensione, modificato}` | il caricamento `{id, ricevuti, stato:'in arrivo', pezzo}`; lo stesso file (nome, dimensione, data) a metà: lo stesso, da riprendere |
| POST | `caricamenti` `{tipo:'brano', nome, dimensione, modificato, k, tag:{titolo, artista, album}, durata, copertina}` (solo Samuele: l'app carica i brani presi sul telefono, `app/condivisi.js`) | come sopra, con la voce dell'elenco condiviso `k` (400 se non valida); oppure `{stato:'fatto', brano, gia:true}` (il Mac l'ha già: niente da caricare), `{stato:'attesa', errore}` (lo sta scaricando il Mac) o l'esito dello stesso file già arrivato. Arrivato: nella libreria con i nomi `tag` (e la copertina, solo da YouTube o dal catalogo di Apple) e segnato preso nell'elenco |
| POST | `caricamenti` `{tipo:'film', titolo, nome, dimensione, modificato}` | la richiesta `{id, stato:'richiesta'}` (di Samuele: `'consentito'`) |
| PUT | `caricamenti/<id>?da=<byte>` (corpo: i byte, al più 8 MB) | `{ricevuti, stato}`; alla fine `fatto` (brano: `elemento`; film: `finale`) o `errore`; 409 `{ricevuti}` = riprendi da lì; 429 limite di oggi; 507 disco quasi pieno |
| GET | `caricamenti` | `{caricamenti:[a metà e film], brani:[{id, stato:'attesa'\|'approvato'\|'scartato', origine:'caricato'\|'scaricato', titolo, artista…}], oggi:{usati, limite}\|null}` |
| GET / DELETE | `caricamenti/<id>` | il caricamento / annulla |
| GET | `caricamenti/<id>/file` | un mio brano di «Da controllare» (la copia per il telefono) |
| GET | `film` · `film/file/<nome>` | film nel Cloud `{film:[{nome, titolo, dimensione, quando, chi_nome}]}` · il file (con Range) — solo Samuele |
| GET | `gestione/controllo` | `{brani:[… tag, originali, chi_nome, doppioni]}, film:[richieste], scartati, libero, libero_film, spazio_min}` |
| GET | `gestione/controllo/<id>/file` · `…/copertina` | ascolto (con Range) · copertina |
| POST | `gestione/controllo/<id>` `{titolo, artista, album}` | tag corretti; PUT `…/copertina` (JPEG o PNG) copertina nuova |
| POST | `gestione/controllo/<id>/approva` `{forza}` | `{ok, brano, nome}`; 409 `{doppioni}` se c'è già lo stesso artista e titolo |
| POST | `gestione/controllo/<id>/scarta` · `gestione/film/<id>/consenti\|rifiuta` | `{ok:true}` |
| GET | `gestione/contenuti?q=` · `gestione/contenuti/tolti` | ricerca nella libreria (senza `q` gli ultimi arrivati) · brani tolti |
| POST | `gestione/contenuti/<id>` `{titolo, artista, album}` · PUT `…/copertina` · POST `…/ripristina` | correzione (in `correzioni.json`, il file non cambia) · copertina · via le correzioni |
| POST | `gestione/contenuti/<id>/togli` · `gestione/contenuti/tolti/<id>/rimetti` | il file in «Tolti» (stesso disco) e fuori dal catalogo, che elenca gli id in `tolti` · di nuovo al suo posto |
| `chat.html` | chat cifrata da telefono a telefono (a due e di gruppo): testo, foto, video, vocali, brani della libreria, letto/consegnato, Blocca, codice di sicurezza, notifiche; la cifratura è in `chat-cifra.js` (WebCrypto, provata con Deno in `server/test_chat_cifra.js`) |
## Chiamate vocali e video (`chiamate.html`)
Voce e video da telefono a telefono con WebRTC, cifrati (DTLS-SRTP); il Mac mini fa solo da centralino (chi chiama chi,
squillo su tutti i dispositivi della persona chiamata, risponde il primo; rifiutata, occupato, nessuna risposta dopo 40 s).
Gruppi fino a 4 persone, collegati ognuno con ognuno (chi entra manda l'offerta a chi è già dentro). Per Samuele e gli
invitati; la rete di casa senza nessuno dietro no. Le persone sono `"p"` (Samuele) o l'id dell'invitato.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `chiamate/persone` | `{io:{id,nome}, persone:[{id,nome}]}` — tutte tranne chi chiede, solo id e nome |
| GET | `chiamate/ice` | `{iceServers:[…], turn:bool}` — STUN (`--stun`/`ATLANTE_STUN`) e, se configurato, TURN con credenziali a tempo |
| GET | `chiamate/attendi?disp=<id>&dopo=<seq>&attesa=25` | `{seq, chiamate:[…], eventi:[{seq,tipo:'chiamata'\|'segnale',chiamata,da,segnale,dati}]}` — senza `dopo`: subito, con il `seq` da cui partire |
| POST | `chiamate` `{a:[persone], video, disp}` | `{chiamata}` |
| POST | `chiamate/<id>/rispondi` \| `rifiuta` \| `chiudi` `{disp}` | `{chiamata}` |
| POST | `chiamate/<id>/aggiungi` `{a:[persone], disp}` | `{chiamata}` |
| POST | `chiamate/<id>/segnale` `{disp, a:persona, tipo:'offerta'\|'risposta'\|'candidati'\|'stato'\|'riprova', dati}` | `{ok:true}` — solo tra chi è dentro |

`chiamata` = `{id, da, da_nome, video, stato:'squilla'|'in corso'|'finita', motivo, partecipanti:[{id, nome, stato, io?, disp?, scade?}]}`
(il proprio `disp` solo per sé). Dall'app che ospita: `AM.chiama(persona o [persone], video)` apre la chiamata in una
cornice sopra tutto (true se è partita); oppure `x/chiamate.html?chiama=<persona>&video=1`. Notifiche ad app chiusa:
`avviso_chiamata(persona, evento, chiamata)` in `musica_libreria.py` (eventi `arriva`, `persa`, `chiusa`); il blocco
di una persona: `chiamata_bloccata(da, a)`.
## Posizione condivisa (cifrata da telefono a telefono)
`posizione.html` (riquadro «Condividi la posizione» in «Altro», anche per gli invitati): la propria posizione **dal vivo**
per 15 minuti, un'ora o finché la si ferma (al più 12 ore), oppure **un punto solo**, a una o più persone di Atlante. Il
motore gira nell'app (`x/posizione.js`, `window.POS` per la pagina): la barra in alto «Stai condividendo la posizione con
…» con «Ferma», e a chi riceve «*Nome* condivide la sua posizione» con **Raggiungilo**, che apre `naviga.html` (anche agli
invitati, solo da lì: la pagina non usa il Mac) con `#verso=persona:<id>` (dal vivo: percorso ricalcolato quando la
persona si sposta di più di 50 m) o `#verso=<lat>,<lon>` (un punto); dopo il `#`, così le coordinate non vanno al Mac.
Cifratura: `x/cifra.js` (`window.Cifra`), lo schema e i formati della chat (ECDH P-256, HKDF-SHA256, AES-GCM con una
chiave nuova per aggiornamento cifrata per ciascun dispositivo; etichetta `atlante-posizione/1`); chiavi del dispositivo
in IndexedDB `ax-cifra`. Il Mac mini tiene in memoria solo l'ultimo aggiornamento cifrato.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `chiavi` | `{io, persone:[{id, nome, dispositivi:[{id, chiave, attivo}]}]}` — chi è in Atlante (Samuele `"p"` per primo) e le chiavi pubbliche dei dispositivi attivi |
| POST | `chiavi` `{id, chiave}` | `{ok, io}` — la chiave pubblica di questo dispositivo (P-256 non compressa, base64url; id di 16 byte casuali) |
| GET | `posizione?disp=&v=&attesa=25` | `{v, io:{id,nome}, mie:[{id,tipo,durata,inizio,scade,seq,t,a:[{id,nome}],disp,mancano}], per_me:[{…, da:{id,nome}, pos:{id,disp,corpo,sale,chiave}\|null}]}` — attesa lunga finché cambia la versione `v`; in `pos` solo la chiave cifrata per `disp` |
| POST | `posizione` `{tipo:'vivo'\|'punto', a:[persone], durata:900\|3600\|0, disp}` | `{condivisione}` — una sola dal vivo per persona (la nuova prende il posto della vecchia), al più 10 attive |
| POST | `posizione/<id>` `{id, disp, corpo, sale, chiavi:{disp: chiave cifrata}}` | `{seq, t, scade, mancano}` — al più uno ogni 2 s sul Mac (il telefono: ogni 5 s e 20 m); `mancano` = dispositivi nuovi dei destinatari |
| DELETE | `posizione/<id>` | `{ok:true}` — solo chi l'ha avviata |

Tutte rispondono 403 dalla rete di casa senza biscotto (lì non si sa chi c'è) e sono permesse agli invitati.
## Testo sincronizzato (karaoke) nel lettore
Il tasto «Testo» del lettore a tutto schermo (in `index.html`, blocco «testo sincronizzato») mostra le parole del brano a
tempo con la musica, come in Apple Music: la luce scorre dentro le parole lettera per lettera (più lenta sulle vocali),
un tocco su una riga o su una parola porta la musica lì, nei tre puntini di una pausa il punto toccato vale il suo secondo
(anche durante il mix e comandando un altro dispositivo); sotto ogni riga la traduzione: all'inizio nella lingua del
telefono (`navigator.language`; se non è tra le 31, l'inglese), dal tasto in alto un'altra lingua o nessuna (`am-trad`:
`auto`, `''` o il codice). Sincronia: il tasto col cronometro apre «Prima»/«Dopo» (0,05 s) per il ritardo
dell'uscita audio di questo dispositivo (cuffie Bluetooth, AirPlay, CarPlay; `am-testo-ritardo`, da −0,5 a 1,5 s; senza
scelta vale `outputLatency` + `baseLatency` del mixer, dove il browser li dà, se no 0). Il testo viene da un
file `.lrc` accanto al brano, dal file del brano (ID3 SYLT/USLT, MP4 ©lyr, FLAC LYRICS, anche in formato LRC) o da LRCLIB
(`lrclib.net`, gratuito, senza chiave; `ATLANTE_LRCLIB` per un indirizzo diverso), chiesto dal Mac una richiesta alla volta
(al più una al secondo) e tenuto in `<cache>/testi/`; sul telefono resta in IndexedDB `am-testi`. Con LRCLIB sovraccarico
(«occupato», 503, alla ricerca esatta dei brani che non ha pronti) si prova la ricerca a parole, senza i due punti e i
simboli che la rompono; un brano «occupato» solo lui si riprova più tardi e il lavoro su tutta la libreria (anche
Whisper) va avanti con gli altri, invece della pausa di 10 minuti per tutti (che resta quando LRCLIB non risponde). Se per
un brano sono occupate sia la ricerca esatta sia quella a parole, una domanda di controllo (al più una al minuto) su un
brano che LRCLIB ha di sicuro pronto (Bohemian Rhapsody) decide: risponde → è solo quel brano; non risponde → LRCLIB giù. Le righe vengono dal
testo, i tempi delle parole dalla fonte o da Whisper sul Mac (le parole dalla voce), se no si stimano dentro la riga.
Anche per gli invitati; la traduzione per loro (e per chi non è Samuele) solo con MyMemory: l'IA del Mac solo per
Samuele, al più 3 brani a testa e 50 in tutto in coda. La Gestione solo Samuele.

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `testi/<id del catalogo>[?lingua=xx][&pos=secondi]` | `{stato:'ok'\|'nessuno'\|'strumentale', sincronizzato, parole, parole_da:'fonte'\|'voce'\|'stima'\|'', fonte:'file'\|'lrclib'\|'netease'\|'lyricsovh'\|'voce', lingua, v, allineamento?, traduzione?, righe:[{t, testo, parole?:[{t,testo,fine?}], fine?}]}` — `t` in secondi (null senza tempi); `fine` solo quando la dà la fonte o la voce (mai stimata); `parole` vero se i tempi delle parole sono veri (dalla fonte o dalla voce), con `parole_da:'stima'` sono stimati dentro la riga; con `pos` (dove si è nel brano che suona) un brano senza testo da nessuna parte Whisper lo trascrive subito sul Mac, a pezzi di al più 30 s tagliati nel silenzio, da lì in avanti e poi quelli passati (anche con il lavoro su tutta la libreria in pausa, non con Whisper escluso): intanto `allineamento:'dal vivo'` e `dal_vivo:{pezzi, fatti, durata, fase, ora:[da, a]\|null, trascritti:[[da, a]…]}`, con `stato:'nessuno'` finché il primo pezzo non è pronto e poi `stato:'ok'` con le righe fatte fin qui (l'app richiede ogni 2 s e non le tiene sul telefono); finito, il testo è quello `fonte:'voce'` per tutti, e i pezzi fatti restano in `<cache>/testi/brani/<id>.vivo.json` se il brano si lascia a metà; dopo LRCLIB il Mac chiede a NetEase (testi a tempo, solo con titolo, artista e durata giusti) e poi a lyrics.ovh (senza tempi: le parole le mette a tempo Whisper); `fonte:'voce'`: trascritto da Whisper (brano senza testo da nessuna parte); `v` cambia quando cambiano testo o tempi; `allineamento` ('in coda'\|'in corso'\|'fatto'\|'non riuscito'\|'spento') solo con il lavoro su tutta la libreria acceso o già fatto; con `lingua` (it, en, es, fr, de, pt, … 31 lingue) `traduzione:{lingua, stato:'pronta'\|'in corso'\|'uguale'\|'non riuscita'\|'senza testo'\|'lingua non disponibile', righe?:[una per riga], motore?, motivo?}` (per Samuele l'IA del Mac se c'è, se no e per tutti gli altri MyMemory; una traduzione a metà non è «pronta»: le righe che mancano restano da fare); 404 se il brano non c'è; 503 `{errore}` se LRCLIB non risponde e il file non ha un testo |
| POST | `pronuncia` `{righe:[testo]}` | `{righe:[in lettere latine]}` — una per riga (al più 300, di al più 300 caratteri): con la trascrizione di macOS (ICU: pinyin con i toni, Hangul, cirillico, greco, arabo, ebraico, devanagari, thai; per il giapponese solo i kana); le righe già in lettere latine tornano uguali; 503 fuori da un Mac |
| GET | `testi/cerca?q=frase` | ricerca nei testi: `{q, brani:[{id, riga}], indicizzati}` — i brani della libreria con la frase nel testo (al più 30; senza maiuscole, accenti e segni, dall'inizio di una parola; almeno 4 lettere), con la riga dove sta; l'indice si riempie quando un brano si cerca o si ascolta e, con il lavoro sui testi acceso, nei momenti liberi |
| GET | `testi?titolo=&artista=&album=&durata=[&lingua=xx]` | come sopra, per un brano che non è nella libreria (solo LRCLIB, niente Whisper: l'audio è sul telefono); 400 senza titolo |
| GET | `gestione/testi` | solo Samuele: `{acceso, con_whisper, totale, conteggi:{cercati, da_cercare, con_testo, strumentali, senza_testo, trascritti, parole_fonte, parole_allineate, parole_stimate, parole_nessuna, da_allineare, non_allineati}, ora:{cerca, allinea, traduce, vivo}, lrclib, whisper:{stato, modello, programma, modello_scaricato}, traduzioni:{motore, in_coda, fatte}}` |
| POST | `gestione/testi` `{acceso?, whisper?}` | solo Samuele: accende o mette in pausa il lavoro su tutta la libreria (testi di tutti i brani e, con `whisper`, le parole dalla voce); resta così dopo un riavvio; lo stato come sopra; 400 senza `acceso` né `whisper` |
| POST | `gestione/testi/riprova` | solo Samuele: `{ok:true}`, i lavori fermi per un errore riprovano adesso |
| GET | `gestione/testi/nei-file` | solo Samuele: l'ultimo lavoro «testo dentro i file»: `{stato:'nessuno'\|'in corso'\|'finito'\|'interrotto'\|'errore', prova, quando, finito?, totale, fatti, avviso, conti:{da_scrivere?, scritto?, gia?, senza_testo?, saltato?, errore?}, brani:[{id, titolo, artista, esito, motivo?, fonte?, righe?}]}` (resta dopo un riavvio) |
| POST | `gestione/testi/nei-file` `{prova?, giorni?, ultimi?, ids?}` | solo Samuele: avvia (in sottofondo, un brano alla volta) la ricerca del testo dei brani nuovi — `ids`, oppure gli `ultimi` N, oppure aggiunti negli ultimi `giorni` (14 se non si dice altro) — e lo scrive come USLT (testo senza tempi) nei tag ID3 degli MP3 che non ce l'hanno. `prova` vale `true` se manca: non scrive niente, dice solo cosa scriverebbe (`da_scrivere`); con `prova:false` scrive. Il file si riscrive accanto, si rilegge (stessi tag più il testo, stesso audio) e solo allora sostituisce l'originale, con la stessa data di modifica. Non si toccano: chi ha già un testo (USLT o SYLT), altri formati (M4A, FLAC…), testi con meno di 4 righe, tag ID3v2.2 o con unsynchronisation. Se LRCLIB non risponde il lavoro si ferma (`interrotto`). 409 se un altro è in corso; 400 con valori non validi |

Il lavoro su tutta la libreria è spento finché Samuele non lo accende da Gestione → Testi e karaoke: solo allora il Mac
cerca i testi di tutti i brani e, con Whisper, la prima volta installa whisper-cpp con Homebrew e scarica il modello
(`large-v3-turbo-q5_0`, 574 MB, in `<cache>/testi/modelli/`). Lavora un brano alla volta, con `nice`, e in pausa si
ferma anche a metà di un brano. In `<cache>/testi/`: le risposte di LRCLIB, `lavoro.json` (acceso, whisper),
`schede.json` (a che punto è ogni brano), `brani/<id>.json` (le parole dalla voce o il testo trascritto, per quel file),
`traduzioni/`, `tmp/` e `figli/` (i file temporanei e i programmi accesi per Whisper: con SIGTERM il server li ferma
prima di uscire, dopo un arresto brusco li ferma all'avvio). Il modello si scarica solo se dopo restano almeno 2 GB
liberi, e in pausa lo scaricamento riprende da dove era. Un errore di tutto il Mac (disco della musica scollegato,
ffmpeg o Whisper che non partono, disco pieno, rete giù) non conta contro i brani: Whisper aspetta 10 minuti. Un
`whisper-cli` che si ferma da solo su un brano (SIGABRT: con `--dtw` capita, abort in `median_filter`) invece sì: si
riprova senza DTW (i tempi delle parole dai pezzi) e, se si ferma anche così, quel brano non riesce e Whisper va avanti.
`ATLANTE_WHISPER=0` spegne Whisper (oppure il percorso di un whisper-cli).

## La mia Volkswagen (`auto.html`, solo Samuele)
Il Mac mini parla con il cloud Volkswagen (lo stesso dell'app Volkswagen) con l'account di Samuele: sull'auto non si
installa niente. Il collegamento è un processo a parte, `server/auto_ponte.py`, con CarConnectivity
(github.com/tillsteinbach/CarConnectivity) in un suo ambiente Python che il Mac prepara da solo la prima volta
(`<cache>/auto/python`). CarConnectivity vuole Python 3.10 o più nuovo (requests 2.34): se quello del server è più
vecchio (il 3.9 del Mac), uv lo scarica una volta sola per il ponte (Python 3.12 in `<cache>/auto/pythons`, uv in
`<cache>/auto/strumenti`); un ambiente fatto con un Python troppo vecchio si rifà da capo. Dal 27/05/2026 Volkswagen
blocca il suo cloud alle app non ufficiali (403 alla pagina di accesso, issue #107 di CarConnectivity-connector-volkswagen,
aperta al 12/11/2026): la fonte «app» (connettore `volkswagen`, apri/chiudi e clima) lo dice chiaro (`codice: vw_blocca`,
niente «ricollega l'account») e riprova ogni 6 ore, o subito se l'account si ricollega o si aggiorna la libreria.
Perciò la fonte predefinita è «dati» (impostazione `collegamento.fonte`): il portale EU Data Act di Volkswagen
(connettore `vw_eu_data_act`, `eu-data-act.drivesomethinggreater.com`), in sola lettura, un dato ogni ~15 min, senza GPS
e senza comandi — l'unica via che funziona. Chiede a Samuele di attivare una volta sul portale una «richiesta dati
continua» a 15 minuti; `collegamento.paese`/`lingua`/`marca` sono i parametri OIDC del portale (marca predefinita
`VOLKSWAGEN_PASSENGER_CARS`). Cambiare fonte riavvia il ponte; con «dati» i comandi danno 409. Il resto
(`server/auto_vw.py`) usa solo la libreria standard. Email in `<cache>/auto/account.json`,
password nel Portachiavi del Mac (servizio «Atlante - La mia Volkswagen»; senza Portachiavi nello stesso file, 0600);
l'S-PIN arriva con il singolo comando e non si salva mai. Lettura ogni 5 minuti con la fonte «app», ogni 15 con «dati»
(il portale pubblica un dato ogni ~15 min).
Il cloud non dà il tracciato GPS: un viaggio è «ferma in A, poi ferma in B con più chilometri»; la strada mostrata è la
più probabile (OSRM). Dai viaggi (almeno 5 km e 2% di batteria, senza ricariche in mezzo) il Mac impara due fattori,
stile di guida e clima, sopra un modello fisico della ID. Buzz (aria, rotolamento, salite, freddo, clima, elettronica,
musica). Servizi senza chiavi: OSRM, Open-Meteo (quote e meteo), Overpass/OpenStreetMap (colonnine CCS), Nominatim.
Tutte le rotte: 403 a chi non è Samuele (anche alla rete di casa). Prove: `server/test_auto.py` (girano con test_extra.py).

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `auto/stato` | `{account:{collegato, utente (mascherato), dove:'portachiavi'\|'file', forza_accesso, fonte:'dati'\|'app', solo_lettura, ponte:{fase:'spento'\|'installazione'\|'avvio'\|'collegato'\|'attesa'\|'errore', messaggio, dal}, bloccato}, veicoli:[{vin, nome, modello, anno, targa, soc, autonomia, km, est, batteria:{min,max}, clima:{stato,target,fine,senza_cavo}, sbrina, porte, porte_aperte, finestrini, ricarica:{stato,tipo,potenza,velocita,fine,obiettivo,spina}, posizione:{lat,lon,dal,nome,indirizzo}\|null, stato, online, aggiornato, letto, comandi:{porte,clima,sbrina}}], lettura, intervallo, ora}` |
| POST | `auto/account` `{utente, password, forza_accesso}` | lo stato — collega l'account (il ponte parte in un filo); senza utente e password lo stesso account riparte, e con `forza_accesso` cambia solo quell'opzione |
| DELETE | `auto/account` | lo stato — via email, password e sessione dal Mac |
| POST | `auto/libreria` | lo stato — riscarica CarConnectivity (se il cloud Volkswagen è cambiato) e riparte |
| POST | `auto/comando` `{vin, azione:'blocca'\|'sblocca'\|'clima_on'\|'clima_off'\|'sbrina_on'\|'sbrina_off'\|'aggiorna', spin?, temperatura?}` | `{ok, messaggio}` — blocca e sblocca vogliono `spin` (4 cifre); clima_on `temperatura` 16–29,5; aspetta la risposta di Volkswagen (al più 50 s: 504); con fonte «dati» ogni comando tranne `aggiorna` dà 409 (sola lettura) |
| GET | `auto/diario?giorni=30[&vin=]` | `{giorni, viaggi:[{id, partenza, arrivo, durata_stimata, da_lat, da_lon, a_lat, a_lon, da_nome, a_nome, km, km_stimati, soc_da, soc_a, kwh, kwh_100, temp, temp_fonte, con_ricarica, valido, minuti, …}], soste:[{id, lat, lon, arrivo, partenza, nome, indirizzo}], ricariche:[{id, inizio, fine, soc_da, soc_a, potenza_max, tipo, nome}], totali:{viaggi, km, ore, kwh_100}}` |
| POST | `auto/diario/cancella` `{conferma:true}` | `{ok}` — via viaggi, soste, ricariche e letture (i nomi dei posti restano) |
| GET | `auto/viaggi/<id>/percorso` | `{punti:[[lat,lon]…], km, ricostruito:true, km_registrati}` |
| POST | `auto/luoghi` `{lat, lon, nome}` | `{ok, nome}` — il nome di un posto (entro 150 m), es. «Casa»; nome vuoto lo toglie |
| GET | `auto/rendimento[?vin=]` | `{fasce:[{da, a, viaggi, km, kwh_100, km_per_pct, autonomia_100, rendimento_pct, temp_media}], curva:[{t, kwh_100, autonomia_100, rendimento_pct}], calibrazione:{k_guida, k_clima, viaggi, km, errore_pct, tipici}, velocita_tipica, viaggio_tipico_km, capacita_kwh, viaggi_validi, auto}` — rendimento_pct: km rispetto a 20 °C |
| GET / POST | `auto/impostazioni` | `{auto:{nome, capacita_kwh, massa_kg, carico_kg, cda, crr, rend_motore, rend_recupero, elettronica_kw, musica_kw, pompa_calore, dc_max_kw}, regole:{arrivo_min, arrivo_ideale, toll_min, toll_max, ricarica_max, destinazione_min}, viaggio:{velocita_max, abitacolo_c, musica, ionity_prima, precondiziona}, prezzi:{ionity_IT, ionity_FR, ionity_ES, ionity_altri, altri}, collegamento:{fonte:'dati'\|'app', paese, lingua, marca}}`; POST con i gruppi da cambiare (400 se un valore è fuori misura o le soglie non sono in ordine); cambiare `collegamento` riavvia il ponte |
| GET | `auto/cerca?q=` | `{risultati:[{nome, lat, lon}]}` (Nominatim, almeno 3 lettere) |
| POST | `auto/viaggio` `{a:{lat,lon}, da?:{lat,lon}, soc?, partenza?, vin?, opzioni?:{velocita_max, abitacolo_c, carico_kg, musica, ionity_prima, precondiziona}}` | `{km, ore_guida, partenza, arrivo, soc_partenza, soc_arrivo, riuscito, soste:[{nome, operatore, ionity, lat, lon, km, kw, kw_noto, arrivo_soc, partenza_soc, fascia:'ideale'\|'tollerata'\|'fuori', minuti, deviazione_km, ora_arrivo, ora_partenza, paese, prezzo_kwh, costo}], minuti_ricarica, costo, energia:{guida, recupero, clima, elettronica, musica, preriscaldo, precondizionamento, totale}, kwh_100, temperature:{min,max,media}, profilo:[{km, soc, quota, sosta?}], geo:[[lat,lon]…], avvisi, colonnine_viste, regole, calibrazione, velocita_max, musica}` — senza `da` parte da dove è parcheggiata l'auto, senza `soc` con la sua batteria |

Le soste si scelgono con la programmazione dinamica sulle colonnine CCS lungo la strada (al più 3 ogni 10 km, le più
rapide, Ionity prima): il costo è la fascia d'arrivo (0 all'ideale 33%; 25–33% preferita; 20–25% e 33–45% tollerate solo
se convengono; sotto il 20% mai), i minuti di ricarica (curva della ID. Buzz, batteria scaldata o fredda), le deviazioni e
8 punti per ogni sosta; le aree di servizio della carreggiata opposta (in autostrada, a sinistra entro 400 m) si scartano.

## Atlante nel cloud: il trasloco dal Mac mini (Gestione → «Atlante nel cloud»; vedi `server/cloud/LEGGIMI.md`)
Un server gratuito (Oracle Cloud) copia dal Mac, nella rete Tailscale, stato e musica negli stessi percorsi; poi prende il
nome del Mac (`mac-mini-di-samuele` → il Mac diventa `mac-mini-di-samuele-casa`): l'app resta allo stesso indirizzo.
Solo Samuele; `elenco`, `file` e `passa` solo dalla rete Tailscale o dal Mac stesso (mai da Internet).

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `trasloco/stato` | sul Mac `{luogo:'mac', bloccato:''\|'passaggio'\|'fatto', ceduto:{vecchio, nuovo, dominio, fatto}\|null, copia:{fase, testo, file, fatti, byte, byte_fatti, senza_spazio, errori}\|null, visto}`; sul cloud dopo il passaggio `{luogo:'cloud', fatto:{quando, nome, mac}}` |
| GET | `trasloco/elenco` | `{versione, home, argv, ambiente, porta, nome, serve, suonano, sistema, aree:[{nome:'stato'\|'musica'\|'altro'\|'film', radice, solo?, esiste, mancante, file:[[percorso, byte, data_ns] \| [percorso, -1, 0, collegamento]]}]}` (gzip se chiesto) |
| GET | `trasloco/file?a=<radice>&r=<percorso>` | il file, con Range e `X-Atlante-Mtime-Ns` |
| POST | `trasloco/passa` `{fase:'blocca'\|'cedi'\|'annulla'\|'fatto'\|'avanza', stato?, cloud?}` | `{ok, …}`; durante il passaggio (e dopo) le altre richieste che cambiano qualcosa rispondono 503 |
| GET | `trasloco/oracle` | solo Samuele: `{link, iscrizione, pubblico}` — `link` apre Oracle Resource Manager con lo stack (`server/cloud/oracle-stack.zip`) e, già scritti, il segreto dell'abbinamento e l'indirizzo pubblico del Mac; 409 se Funnel è spento |
| POST | `trasloco/collega` `{segreto, fase:'installazione'\|'collega'\|'approva'\|'funnel'\|'collegato'\|'errore', testo?, url?}` | dal server nuovo, da Internet e senza biscotto: vale solo il segreto (403 se sbagliato, 429 oltre 120 al minuto); `url` solo quello della fase (link di Tailscale per entrare, per Funnel, il pannello o l'indirizzo del server nuovo). Lo si vede in `trasloco/stato` → `cloud:{fase, testo, url, t}` |

## Atlante Musica nel cloud (Cloudflare, gratis: la musica con il Mac spento)
Il Mac si abbina da solo al Worker di Atlante su Cloudflare (repo atlante-server, `src/musica_cloud.js`) e gli manda
catalogo, copertine e i brani più importanti in AAC a 96 kbit/s (playlist e preferiti, i più ascoltati, i più recenti),
finché lo spazio gratuito basta (circa 6,8 GB: 3,8 nei Durable Objects e 3 in 9 database D1). L'app, quando il Mac non
risponde, suona da lì i brani che ci sono (`fileUrl` in index.html).

| Metodo | Percorso | Risposta |
|---|---|---|
| GET | `cloud/conferma?n=<nonce>` | per il Worker, da Internet senza biscotto: `{ok, impronta}` solo per il nonce appena mandato, se no 403 |
| GET | `cloud/gettone` | Samuele, chi è in casa e gli invitati: `{gettone, url, scade}` — il gettone (firmato con la chiave dell'abbinamento, 400 giorni) per leggere dal cloud; 503 se non ancora abbinato |
| GET | `cloud/stato` | solo Samuele: `{fase, testo, caricati, byte, liberi, giro, errore, abbinato}` |
| POST | `cloud/condivisi` | solo Samuele: `{ok, attivo}` — il Mac rilegge adesso l'elenco condiviso (sotto) |

Dal cloud l'app legge, con `?g=<gettone>`: `catalogo`, `disponibili` (`{brani:[id del Mac]}`), `file/<id>` (Range) e
`copertina/<chiave>`.

**Una libreria sola: l'elenco condiviso (24/12/2026).** I brani che sono solo su un dispositivo (aggiunti dal disco,
scaricati da internet con il Mac spento) stanno nell'elenco condiviso del Worker: gli altri dispositivi li vedono in
libreria e li prendono da dove si trovano; il Mac li scarica nella libreria (dal video di YouTube, dal collegamento di
SoundCloud, o cercando artista e titolo con la durata entro 5 s) e li segna con il suo id: allora su ogni dispositivo
diventano il brano della libreria (stesso file, preferito, ascolti, playlist). Solo Samuele (gettone `p`).

| Metodo | Percorso (Worker, `?g=`) | Risposta |
|---|---|---|
| GET | `condivisi` | `{voci:[{k, titolo, artista, album, durata, fonte, url?, copertina?, da, sid, errore, t}]}`, con ETag (304 se uguale) |
| POST | `condivisi` (testo semplice: `{voci}`) | `{ok, nuovi}` — quante voci nuove (al più 200 per volta, 5000 in tutto); `k` è `d:<16 esadecimali>`, `yt:<video>`, `sc:<numero>` o `it:<numero>` (dal catalogo di Apple Music: lo cerca il Mac); `fonte` è `disco`, `yt`, `sc` o `it`; `copertina` solo di `i.ytimg.com` o di `isN-ssl.mzstatic.com` |
| POST | `condivisi/togli` (`{k:[…]}`) | `{ok, tolti}` — tolto da un dispositivo, esce da tutti |
| GET | `mp3juice/cerca?q=` | `{risultati, fonte}` come `musica/cerca?fonte=mj` del Mac; `fonte:'yt'` se mp3juice non accetta il cloud (403) o non risponde: allora YouTube (youtubei, come il Mac). 502 `{errore}` con «non accetta» o «non risponde» se nemmeno YouTube (in produzione rispondono 403 tutti e due): dopo un 403 (o 6 s senza risposta) il servizio resta in pausa per un'ora, e la ricerca risponde subito |
| GET | `mp3juice/file?v=<video>` o `?sc=<collegamento>` | il file audio (mp3juice lo converte: fino a 100 s); 502 «non accetta le richieste del cloud» se mp3juice rifiuta Cloudflare |

Il Mac legge l'elenco con la firma (`GET condivisi?v=`, «uguale» se non è cambiato) e segna quello che ha preso
(`POST condivisi/fatto`, `{voci:[{k, sid}|{k, errore}]}`).
