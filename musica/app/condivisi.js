/* Atlante Musica – una libreria sola, e i brani presi da internet sul telefono (24/12/2026, Samuele: «Dammi una app che
   prenda le risorse localmente sul dispositivo, ma che possa fare il download esattamente come quella sul mac della
   risorsa che voglia presa da dove voglia … Tieni solo un elenco della musica condiviso, le canzoni che non sono ancora
   salvate in locale, ma solo su un altro dispositivo ti autorizzo a scaricarle da dove le trovi»).

   L'ELENCO CONDIVISO. I brani del Mac sono già di tutti i dispositivi (il catalogo). Quelli che sono solo su un
   dispositivo (dal disco, da internet con il Mac spento) vanno nell'elenco condiviso del cloud (il Worker, «condivisi»):
   gli altri dispositivi li vedono subito in libreria (con la nuvola finché non arrivano) e li prendono da dove li
   trovano; il Mac li scarica nella libreria e li segna (sid): allora il brano di qui diventa quello della libreria
   (stesso file, preferito, ascolti e playlist). Lo stesso id su tutti i dispositivi: 'd:<h>' → 'd<h>' (come «Aggiungi
   dal disco»), 'yt:<video>' → 'y<video>', 'sc:<numero>' → 'q<numero>' (non 'c': è delle copie degli invitati),
   'it:<numero>' → 'a<numero>' (un brano del catalogo di Apple Music, scelto con il Mac spento: non ha ancora un file da
   nessuna parte, lo cerca e lo scarica il Mac). Tolto da un dispositivo, esce da tutti.
   DA DOVE: con il Mac acceso lo scarica il Mac (yt-dlp, la qualità migliore: il telefono prende poi il suo file); con il
   Mac spento dal cloud, direttamente sul telefono. Quando il Mac torna raggiungibile è il telefono a caricarglielo (vedi
   «il caricamento sul Mac», in fondo): il Mac lo mette nella libreria e il telefono tiene il suo file.
   IL MAC SPENTO (24/12/2026, Samuele: «Non posso tenere il mac acceso e raggiungibile, mi serve scaricare tutto in
   locale direttamente»). Provato in produzione: il cloud cerca su YouTube Music attraverso Piped (mp3juice rifiuta
   Cloudflare, YouTube quasi sempre), e il file lo dà il convertitore di riserva di mp3juice (vedi il Worker). Se il
   cloud adesso non può cercare, YouTube Music dal telefono (le stesse istanze di Piped, aperte a tutte le app); se
   nemmeno quelle rispondono, il catalogo di Apple Music dal telefono (come LRCLIB per i testi). Anche un brano con solo
   il nome (dal catalogo, dal disco di un altro dispositivo) arriva sul telefono: si cerca artista e titolo, la durata
   più vicina (entro 5 s), mai una censurata. Solo se il cloud non dà il file il brano entra nell'elenco, e lo scarica il
   Mac quando si accende. Un errore della ricerca non ferma i file: reteNo è solo del convertitore.
   L'ASCOLTO prima di scaricare: l'anteprima di Apple (30 s) per il catalogo; per gli altri il file intero dal cloud
   (Safari su iPhone suona solo gli indirizzi che danno il file a pezzi, e il convertitore no), tenuto in memoria: se poi
   lo scarichi è subito qui, senza riprenderlo.
   Un brano alla volta, con l'app a schermo. Solo per Samuele: gli invitati hanno la loro copia dei brani che scaricano.
   unisci() decide senza rete: la provano le prove. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const T = () => A.lib.T;
const GIRO = 10 * 60000, RIPROVA = 30 * 60000, RIPROVA_MAX = 6 * 3600000, PAUSA_FILE = 15 * 60000, PAUSA_CERCA = 10 * 60000, LOTTO = 200;
const idDi = k => (k.indexOf('yt:') === 0 ? 'y' + k.slice(3) : k.indexOf('sc:') === 0 ? 'q' + k.slice(3) : k.indexOf('it:') === 0 ? 'a' + k.slice(3) : 'd' + k.slice(2));
const kDi = id => (/^y[A-Za-z0-9_-]{11}$/.test(id) ? 'yt:' + id.slice(1) : /^q\d{1,20}$/.test(id) ? 'sc:' + id.slice(1) :
  /^a\d{1,15}$/.test(id) ? 'it:' + id.slice(1) : /^d[0-9a-f]{16}$/.test(id) ? 'd:' + id.slice(1) : '');
const RE_K = /^(?:yt:[A-Za-z0-9_-]{11}|sc:\d{1,20}|it:\d{1,15}|d:[0-9a-f]{16})$/;
const RE_COP_APPLE = /^https:\/\/is[1-5]-ssl\.mzstatic\.com\/image\/thumb\/[A-Za-z0-9._\/-]{1,400}\/\d{2,4}x\d{2,4}bb\.(?:jpg|png|webp)$/;   // come il Worker
// mandati: i brani di qui che l'elenco ha (solo quelli visti nell'elenco: uno rifiutato dal cloud, pieno o non valido,
// non si toglie mai da qui); rifiutati: si riprovano il giorno dopo; voluti: toccati per ascoltarli, arrivano per primi
// no: il cloud non vuole (403, non è Samuele): niente elenco per un giorno. reteNo: il convertitore del cloud adesso non dà
// i file (non accetta le richieste di Cloudflare, o non risponde): per 15 minuti i brani dell'elenco non si prendono da
// soli (toccati o scelti sì). cercaNo, pipedNo: la ricerca del cloud, e YouTube Music dal telefono, adesso non rispondono:
// per 10 minuti non si chiedono. ante: l'ultimo brano ascoltato prima di scaricarlo, {k, blob, url}
const C = {mandati: new Set(ls.get('am-cond-mandati', [])), togli: ls.get('am-cond-togli', []), falliti: ls.get('am-cond-falliti', {}),
  rifiutati: ls.get('am-cond-rifiutati', {}), voluti: new Set(), no: +ls.get('am-cond-no', 0) || 0, reteNo: +ls.get('am-cond-rete-no', 0) || 0,
  gira: false, t: 0, svegliato: 0, cercaNo: 0, pipedNo: 0, ante: null,
  catalogo: 0, attesaSid: false, ora: '', letto: 0, voci: 0, presi: 0, inArrivo: 0};
const salva = () => { ls.set('am-cond-mandati', Array.from(C.mandati)); ls.set('am-cond-togli', C.togli); ls.set('am-cond-falliti', C.falliti); ls.set('am-cond-rifiutati', C.rifiutati); };
const suona = id => { try { return A.motore && A.motore.stato().id === id; } catch (e) { return false; } };
// da internet attraverso il cloud non si può adesso (non è colpa del brano). Il file: il brano resta nell'elenco e lo
// prende il Mac. La ricerca (ricerca: true): si cerca altrove, e i file dal cloud vanno avanti
const SENZA_RETE = /non accetta|non risponde|pagina di mp3juice/;
const msg = e => String(e && e.message || e);
const soloMac = () => Object.assign(new Error('Dal cloud adesso non si scarica: lo prende il Mac appena si accende'), {soloMac: true});
function senzaRete(e) {
  if (!e || e.ricerca || !SENZA_RETE.test(msg(e))) return false;
  C.reteNo = Date.now() + PAUSA_FILE; ls.set('am-cond-rete-no', C.reteNo);
  return true;
}

/* ---------- che cosa cambia in libreria con l'elenco arrivato (senza rete) ----------
   voci: l'elenco del cloud; o = {T, saved, mandati, agganciati}. agganciati: k → il brano della libreria che ha preso un
   brano caricato da qui (il Mac lo segna nell'elenco al suo giro: fino ad allora vale questo). Torna {nuovi: [meta],
   collega: [[id, 'r'+sid]], togli: [id]} */
function unisci(voci, o) {
  const nuovi = [], collega = [], togli = [], visti = new Set();
  for (const v of voci) {
    if (!v || !RE_K.test(String(v.k || '')) || !v.titolo) continue;
    const id = idDi(v.k), t = o.T.get(id), sid = v.sid || (o.agganciati && o.agganciati[v.k]) || '';
    visti.add(v.k);
    if (sid && o.T.has('r' + sid)) { if (t) collega.push([id, 'r' + sid]); continue; }
    if (t) continue;
    nuovi.push({id, cond: v.k, fonte: v.fonte || 'disco', title: v.titolo, artist: v.artista || '', album: v.album || '',
      duration: +v.durata || 0, added: +v.t || Date.now(), size: 0, cover: v.copertina ? 'u:' + v.copertina : null,
      url: v.url || undefined, da: v.da || '', sidCond: v.sid || undefined, errore: v.errore || undefined, fav: false, plays: 0, last: 0});
  }
  // tolti dall'elenco da un altro dispositivo: via anche da qui. Un elenco vuoto non toglie niente (il cloud azzerato?);
  // nemmeno quello che il Mac ha già nella libreria (sid): resta, e diventa il brano della libreria quando arriva
  if (voci.length) {
    for (const t of o.T.values()) {
      if (t.remote || t.ext || t.sidCond) continue;
      const k = t.cond || (o.mandati && o.mandati.has(kDi(t.id)) ? kDi(t.id) : '');
      if (k && !visti.has(k)) togli.push(t.id);
    }
  }
  return {nuovi, collega, togli};
}

/* ---------- la rete: il cloud con il gettone (testo semplice: niente richiesta preliminare CORS) ---------- */
const indirizzo = p => A.cloud.url + p + (p.indexOf('?') >= 0 ? '&' : '?') + 'g=' + encodeURIComponent(A.cloud.g);
const pronto = () => A.cloudPronto() && !A.cloudGiu() && C.no <= Date.now() && !(A.io && A.io.ruolo && A.io.ruolo !== 'proprietario');
async function manda(p, corpo) {
  const r = await A.fetchT(indirizzo(p), {method: 'POST', cache: 'no-store', headers: {'Content-Type': 'text/plain;charset=UTF-8'}, body: JSON.stringify(corpo)}, 20000);
  if (r.status === 403) { C.no = Date.now() + 86400000; ls.set('am-cond-no', C.no); }
  if (r.status === 429 || r.status >= 500) { let j = null; try { j = await r.json(); } catch (e) { } A.cloudSegnaGiu(r, j, 'condivisi'); }
  if (!r.ok) throw new Error('cloud ' + r.status);
  return r.json();
}

/* ---------- i brani di questo dispositivo nell'elenco ---------- */
function mieiNuovi() {
  const L = [], nome = (A.dispositivo && A.dispositivo.DEV && A.dispositivo.DEV.nome) || '', ora = Date.now();
  for (const t of T().values()) {
    const k = kDi(t.id);
    if (!k || t.remote || t.ext || t.gone || t.cond || C.mandati.has(k) || !A.lib.saved.has(t.id) || !t.title || C.rifiutati[k] > ora) continue;
    const v = {k, titolo: t.title, artista: t.artist || '', album: t.album || '', durata: Math.round(t.duration || 0),
      fonte: k[0] === 'd' ? 'disco' : k[0] === 'y' ? 'yt' : k[0] === 'i' ? 'it' : 'sc', da: String(nome).slice(0, 40)};
    if (t.url) v.url = t.url;
    if (k[0] === 'y') v.copertina = 'https://i.ytimg.com/vi/' + k.slice(3) + '/mqdefault.jpg';
    L.push(v);
  }
  return L;
}

/* ---------- il brano di qui diventa quello della libreria del Mac ---------- */
async function collega(da, a, tieni) {
  const t = T().get(da), r = T().get(a);
  if (!t || !r || suona(da)) return false;   // quello che suona si aggancia dopo
  if (A.lib.saved.has(da) && !A.lib.saved.has(a)) {
    const b = await A.archivio.prendi('files', da).catch(() => null);
    if (b) {
      await A.archivio.metti('files', b, a);
      A.lib.saved.add(a);
      // preso da internet o dal cloud: il Mac lo sostituisce con il suo file; dal disco è l'originale, resta. Caricato da qui
      // (tieni): il file del Mac è questo, resta
      if (t.daRete && !tieni && A.scarica && A.scarica.daRete) A.scarica.daRete(a);
      else if (A.scarica && A.scarica.dalDisco) A.scarica.dalDisco(a);
    }
  }
  r.plays = (r.plays || 0) + (t.plays || 0); r.last = Math.max(r.last || 0, t.last || 0);
  A.lib.salva(r);
  if (t.fav && !r.fav && A.liste) A.liste.preferito(a, true);   // anche nei Preferiti dell'account
  if (A.liste && A.liste.cambiaId) A.liste.cambiaId(da, a);
  // toccato per ascoltarlo mentre il Mac lo scaricava: il file del Mac arriva per primo
  if (C.voluti.delete(da) && !A.lib.saved.has(a) && A.scarica) A.scarica.metti([a], {davanti: true});
  await togliQui(da);
  return true;
}
async function togliQui(id) {
  if (suona(id)) return false;
  await A.archivio.togli('files', id).catch(() => { });
  await A.archivio.togli('meta', id).catch(() => { });
  T().delete(id); A.lib.saved.delete(id);
  return true;
}

/* ---------- prendere un brano da internet, dal cloud (con il Mac spento) ---------- */
const durataVicina = (r, d) => !d || (r.durata && Math.abs(r.durata - d) <= 5);
async function cerca(q) {
  if (!A.cloudPronto() || A.cloudGiu()) throw new Error('Il cloud non è pronto: apri l\'app una volta con il Mac acceso');
  const x = await A.json(indirizzo('mp3juice/cerca?q=' + encodeURIComponent(q)), {}, 60000);
  if (x.status === 403) throw new Error('Con il Mac spento cerca e scarica solo Samuele');
  if (!x.ok || !x.j || !Array.isArray(x.j.risultati)) throw new Error((x.j && x.j.errore) || 'mp3juice non risponde dal cloud');
  return x.j;
}
/* il catalogo di Apple Music, chiesto dal telefono (CORS aperto a tutti, nessuna chiave). Solo nomi, durate e copertine:
   lo stesso brano su due album (raccolte, edizioni) una volta sola. Le versioni «cleaned» non si segnano: il Mac cerca
   artista, titolo e durata su YouTube Music e lascia stare le censurate */
const APPLE = 'https://itunes.apple.com/search?entity=song&limit=25&country=it&term=';
// l'anteprima di 30 s di Apple (un M4A sul suo sito, che lo dà a pezzi e a tutte le app): solo da lì
const RE_ANTE_APPLE = /^https:\/\/audio-ssl\.itunes\.apple\.com\/itunes-assets\/[A-Za-z0-9._\/-]{1,400}\.(?:m4a|aac|mp3)$/;
async function catalogo(q) {
  const x = await A.json(APPLE + encodeURIComponent(String(q).slice(0, 100)), {credentials: 'omit'}, 15000);
  if (x.status === 403 || x.status === 429) throw new Error('Il catalogo di Apple Music non risponde adesso: riprova tra un minuto');
  if (!x.ok || !x.j || !Array.isArray(x.j.results)) throw new Error('Il catalogo di Apple Music non risponde (' + x.status + ')');
  const L = [], visti = new Set();
  for (const b of x.j.results) {
    if (!b || b.kind !== 'song' || !/^\d{1,15}$/.test(String(b.trackId || '')) || !b.trackName) continue;
    const titolo = String(b.trackName).slice(0, 300), artista = String(b.artistName || '').slice(0, 300);
    const durata = Math.round((+b.trackTimeMillis || 0) / 1000), doppio = A.low(artista) + '|' + A.low(titolo) + '|' + durata;
    if (visti.has(doppio)) continue;
    visti.add(doppio);
    const cop = String(b.artworkUrl100 || '').replace(/\/100x100bb\.(jpg|png|webp)$/, '/300x300bb.$1');
    L.push({id: String(b.trackId), titolo, artista, album: String(b.collectionName || '').slice(0, 300), durata,
      copertina: RE_COP_APPLE.test(cop) ? cop : '', explicit: b.trackExplicitness === 'explicit', fonte: 'it',
      anteprima: RE_ANTE_APPLE.test(String(b.previewUrl || '')) ? String(b.previewUrl) : ''});
  }
  return {risultati: L, fonte: 'it'};
}
/* YouTube Music chiesto dal telefono (Piped: aperto a tutte le app, nessuna chiave), quando il cloud non può cercare.
   Le stesse istanze e le stesse regole del Worker (src/mp3juice.js, cercaPiped): le canzoni, se no i video; niente
   dirette né Shorts; l'artista dal canale (senza «- Topic»), il titolo senza «(Official Video)»; le censurate in fondo.
   Niente lookbehind nelle espressioni (Safari prima di iOS 16.4 non le legge, e lo script intero non partirebbe) */
const PIPED = ['https://pipedapi.ducks.party', 'https://api.piped.private.coffee'];
const RE_PIPED = /^\/watch\?v=([A-Za-z0-9_-]{11})$/;
const RUMORE = /\s*[([][^()[\]]*\b(official|video|audio|lyrics?|testo|visuali[sz]er|videoclip|ufficiale|hd|4k|mv)\b[^()[\]]*[)\]]/gi;
const EXPLICIT = /[([][^()[\]]{0,60}?\b(explicit|dirty)\b[^()[\]]{0,60}[)\]]/i;
const CENSURATA = /[([\-–—][^()[\]]{0,100}?\b(clean|censored|censurat[ao]|edited|radio edit)\b/i;
function daPiped(items, canzoni) {
  const L = [], visti = new Set();
  for (const x of items) {
    const m = x && x.type === 'stream' ? RE_PIPED.exec(String(x.url || '')) : null;
    if (!m || visti.has(m[1]) || x.isShort === true || !(+x.duration > 0)) continue;   // dirette (-1) e Shorts no
    visti.add(m[1]);
    const nome = String(x.title || '').trim(), pulito = nome.replace(RUMORE, '').trim();
    let artista = String(x.uploaderName || '').replace(/\s*(?:- Topic|VEVO)$/, '').trim(), titolo = pulito || nome;
    if (!canzoni) { const d = / [-–—] /.exec(pulito); if (d) { artista = pulito.slice(0, d.index).trim() || artista; titolo = pulito.slice(d.index + 3).trim(); } }
    if (!titolo) continue;
    L.push({id: m[1], titolo: titolo.slice(0, 300), artista: artista.slice(0, 300), album: '', durata: Math.floor(+x.duration),
      copertina: 'https://i.ytimg.com/vi/' + m[1] + '/mqdefault.jpg', explicit: EXPLICIT.test(nome), fonte: 'yt'});
    if (L.length >= 30) break;
  }
  const n = s => String(s || '').toLowerCase().replace(/\W+/g, ' ').trim(), conE = new Set(L.filter(r => r.explicit).map(r => n(r.titolo) + '|' + n(r.artista)));
  for (const r of L) r.censurata = CENSURATA.test(r.titolo + ' ' + r.album) || (!r.explicit && conE.has(n(r.titolo) + '|' + n(r.artista)));
  return L.filter(r => !r.censurata).concat(L.filter(r => r.censurata));
}
async function pipedQui(q) {
  const err = [];
  for (const base of PIPED) {
    try {
      for (const filtro of ['music_songs', 'videos']) {
        const x = await A.json(base + '/search?q=' + encodeURIComponent(String(q).slice(0, 100)) + '&filter=' + filtro, {credentials: 'omit'}, 8000);
        if (!x.ok || !x.j || !Array.isArray(x.j.items)) throw new Error(base.slice(8) + ' ' + x.status);
        const L = daPiped(x.j.items, filtro === 'music_songs');
        if (L.length) return {risultati: L, fonte: filtro === 'music_songs' ? 'ytm' : 'yt', qui: true};
      }
      return {risultati: [], fonte: 'ytm', qui: true};   // ha risposto: non c'è
    } catch (e) { err.push(base.slice(8) + ': ' + msg(e).slice(0, 60)); }
  }
  throw Object.assign(new Error('YouTube Music non risponde (' + err.join(', ') + ')'), {giu: true});
}
// i video di YouTube con il Mac spento: la ricerca del cloud (YouTube Music, mp3juice, YouTube); se adesso non può (non
// accetta, non risponde, non in tempo: per 10 minuti non si richiede), YouTube Music dal telefono
const giuCerca = e => !!e && (e.giu === true || e.name === 'AbortError' || SENZA_RETE.test(msg(e)));
async function trovaYt(q) {
  if (!(C.cercaNo > Date.now())) {
    try { return await cerca(q); } catch (e) {
      if (!giuCerca(e)) throw e;
      C.cercaNo = Date.now() + PAUSA_CERCA;
      A.diario('ricerca dal cloud: non può', {m: msg(e).slice(0, 200)});
    }
  }
  if (!(C.pipedNo > Date.now())) {
    try { return await pipedQui(q); } catch (e) {
      C.pipedNo = Date.now() + PAUSA_CERCA;
      A.diario('YouTube Music dal telefono: non risponde', {m: msg(e).slice(0, 200)});
    }
  }
  throw Object.assign(new Error('Adesso la ricerca non risponde (né il cloud né YouTube Music)'), {giu: true});
}
// «Cerca e scarica» con il Mac spento: i video di YouTube (sopra); se nessuno risponde, il catalogo di Apple Music dal
// telefono (solo i nomi: il brano scelto si cerca per artista, titolo e durata, vedi videoDi)
async function trova(q) {
  try { return await trovaYt(q); } catch (e) { if (!giuCerca(e)) throw e; }
  return catalogo(q);
}
// un brano con solo il nome (dal catalogo di Apple, dal disco di un altro dispositivo): il video con artista e titolo e la
// durata più vicina (entro 5 s), mai una censurata. Un errore qui è della ricerca, non del convertitore (ricerca: true)
async function videoDi(t) {
  const d = +t.duration || 0;
  let j;
  try { j = await trovaYt([t.artist, t.title].filter(Boolean).join(' ')); } catch (e) { throw Object.assign(new Error(msg(e)), {ricerca: true}); }
  const r = j.risultati.filter(x => x.fonte === 'yt' && !x.censurata && durataVicina(x, d))
    .sort((a, b) => d ? Math.abs((a.durata || 0) - d) - Math.abs((b.durata || 0) - d) : 0)[0];
  if (!r) throw Object.assign(new Error('non trovato su YouTube Music'), {ricerca: true});
  return r.id;
}
async function file(t) {   // il file dal cloud, o un errore (con il motivo)
  const k = t.cond || kDi(t.id);
  if (C.ante && C.ante.k === k) return C.ante.blob;   // appena ascoltato: è già qui
  let p;
  // il Mac l'ha già preso e messo nel cloud (il catalogo con il brano non è ancora qui): la sua copia
  if (t.sidCond && A.cloudHa(t.sidCond)) p = 'file/' + encodeURIComponent(t.sidCond);
  else if (k.indexOf('yt:') === 0) p = 'mp3juice/file?v=' + encodeURIComponent(k.slice(3));
  else if (k.indexOf('sc:') === 0 && t.url) p = 'mp3juice/file?sc=' + encodeURIComponent(t.url);
  else p = 'mp3juice/file?v=' + encodeURIComponent(await videoDi(t));   // solo il nome: si cerca
  const r = await A.fetchT(indirizzo(p), {cache: 'no-store'}, 150000);   // la conversione può durare più di un minuto
  if (!r.ok) { let j = null; try { j = await r.json(); } catch (e) { } throw new Error((j && j.errore) || 'il cloud non dà il file (' + r.status + ')'); }
  const b = await r.blob();
  if (!b.size) throw new Error('file vuoto');
  return b;
}
async function prendiDaRete(t) {
  const b = await file(t);
  await A.archivio.metti('files', b, t.id);
  t.size = b.size; t.daRete = true; delete t.errore;
  A.lib.saved.add(t.id);
  await A.archivio.metti('meta', t).catch(() => { });
  if (A.scarica && A.scarica.D) A.scarica.D.fatti++;
  return true;
}

/* ---------- il giro: tolti, i miei nuovi, l'elenco, un brano da prendere ---------- */
async function sync() {
  clearTimeout(C.t); C.t = 0;
  if (C.gira || !A.servito() || !A.archivio.pronto() || !(A.lib.letta && A.lib.letta()) || !pronto()) return;
  C.gira = true;
  let cambiata = false;
  try {
    if (C.togli.length) { await manda('condivisi/togli', {k: C.togli.slice(0, LOTTO)}); C.togli = C.togli.slice(LOTTO); salva(); }
    const nuovi = mieiNuovi();
    for (let i = 0; i < nuovi.length; i += LOTTO) await manda('condivisi', {voci: nuovi.slice(i, i + LOTTO)});
    if (nuovi.length && A.mac.su) sveglia(true);   // il Mac li prende subito, non al suo prossimo giro
    const r = await A.fetchT(indirizzo('condivisi'), {cache: 'no-cache'}, 20000);
    if (r.status === 403) { C.no = Date.now() + 86400000; ls.set('am-cond-no', C.no); return; }
    if (r.status === 429 || r.status >= 500) { let j = null; try { j = await r.json(); } catch (e) { } A.cloudSegnaGiu(r, j, 'condivisi'); return; }
    if (r.ok && r.status !== 304) {
      const j = await r.json(), voci = Array.isArray(j && j.voci) ? j.voci : [];
      C.letto = Date.now(); C.voci = voci.length;
      if (!voci.length && C.mandati.size) C.mandati.clear();   // il cloud è stato azzerato: i miei si rimandano
      const nell = new Set(voci.map(v => v && v.k));
      for (const v of nuovi) { if (nell.has(v.k)) C.mandati.add(v.k); else C.rifiutati[v.k] = Date.now() + 86400000; }
      salva();
      const u = unisci(voci, {T: T(), saved: A.lib.saved, mandati: C.mandati, agganciati: K.agganciati});
      // l'elenco sa ormai il brano della libreria (o la voce non c'è più): non serve ricordarlo
      const conSid = new Set(voci.filter(v => v && v.sid).map(v => v.k));
      for (const k of Object.keys(K.agganciati)) if (conSid.has(k) || (voci.length && !nell.has(k))) delete K.agganciati[k];
      salvaK();
      for (const t of u.nuovi) { T().set(t.id, t); A.archivio.metti('meta', t).catch(() => { }); cambiata = true; }
      for (const [da, a] of u.collega) if (await collega(da, a, tieneFile(da))) cambiata = true;
      for (const id of u.togli) if (await togliQui(id)) { C.mandati.delete(kDi(id)); cambiata = true; }
      if (u.togli.length) salva();
      // aggiornati: il Mac non l'ha trovato (errore) o ce l'ha (sid, il brano della libreria arriva con il catalogo)
      C.attesaSid = false;
      for (const v of voci) {
        const t = RE_K.test(String(v && v.k || '')) && T().get(idDi(v.k));
        if (!t || t.remote) continue;
        if (t.errore !== (v.errore || undefined) || t.sidCond !== (v.sid || undefined)) {
          t.errore = v.errore || undefined; t.sidCond = v.sid || undefined; A.lib.salva(t); cambiata = true;
        }
        if (v.sid) C.attesaSid = true;   // preso dal Mac: il brano arriva con il catalogo, poi si aggancia
      }
      if (C.attesaSid && A.mac.su && Date.now() - C.catalogo > 60000) { C.catalogo = Date.now(); A.lib.catalogo(); }
    }
    if (cambiata) A.lib.cambiata();
    // da soli solo con «Scarica tutta la musica» acceso (di serie); se no quando si toccano
    if (A.scarica && A.scarica.D && A.scarica.D.tutto) await inFila(() => prendiUno());
  } catch (e) {
    A.diario('elenco condiviso', {m: String(e && e.message || e).slice(0, 200)});
  } finally {
    C.gira = false;
    C.inArrivo = daPrendere().length;
    A.emetti('condivisi');
    if (cambiata) A.emetti('download');
    // qualcosa in arrivo: si ricontrolla presto (il Mac lo sta scaricando, o il cloud lo dà un brano alla volta)
    C.t = setTimeout(sync, C.voluti.size && A.mac.su ? 20000 : C.inArrivo && !A.mac.su ? 60000 : GIRO);
    if (A.mac.su) setTimeout(carica, 2000);   // i brani di qui che il Mac non ha
  }
}
// i brani dell'elenco che sono solo su un altro dispositivo (o nel Mac, ma il catalogo qui non li ha ancora)
const daPrendere = () => Array.from(T().values()).filter(t => t.cond && !t.remote && !A.lib.saved.has(t.id));
// il Mac rilegge l'elenco condiviso adesso (al più ogni 5 minuti, se non per un brano nuovo). k: un brano toccato per
// ascoltarlo: il Mac lo prende subito, senza aspettare che glielo carichi il telefono che ce l'ha
function sveglia(subito, k) {
  if (!A.mac.su || (!subito && Date.now() - C.svegliato < 300000)) return;
  C.svegliato = Date.now();
  A.posta(A.XAPI + 'cloud/condivisi', k ? {subito: [k]} : {}, 10000).catch(() => { });
}
let catena = Promise.resolve();   // un brano alla volta (anche quelli toccati): la rete resta alla musica
function inFila(f) { const p = catena.then(f, f); catena = p.catch(() => { }); return p; }
async function prendiUno(id) {
  if (id && A.lib.saved.has(id)) return true;
  if (G.document.hidden || !A.archivio.pronto()) return false;
  if (A.mac.su) { const x = id && T().get(id); sveglia(!!id, x && x.cond); return false; }   // con il Mac lo scarica lui, alla qualità migliore
  const ora = Date.now();
  if (!id && C.reteNo > ora) return false;   // il convertitore adesso non dà i file: da soli no (toccati sì)
  const L = id ? [T().get(id)].filter(t => t && !t.remote) : daPrendere().filter(t => !(C.falliti[t.cond] > ora))
    .sort((a, b) => (C.voluti.has(b.id) ? 1 : 0) - (C.voluti.has(a.id) ? 1 : 0));
  const t = L[0];
  if (!t) return false;
  C.ora = t.id; A.emetti('download', t.id);
  try {
    await prendiDaRete(t);
    delete C.falliti[t.cond]; delete C.falliti['p:' + t.cond]; salva();
    C.voluti.delete(t.id);
    C.presi++;
    A.lib.cambiata();
    return true;
  } catch (e) {
    const prima = C.falliti[t.cond] ? Math.min(RIPROVA_MAX, 2 * Math.max(RIPROVA, C.falliti['p:' + t.cond] || RIPROVA)) : RIPROVA;
    C.falliti[t.cond] = ora + prima; C.falliti['p:' + t.cond] = prima; salva();
    const giu = senzaRete(e);   // per 15 minuti niente file dal cloud da soli; l'elenco condiviso invece va avanti
    A.diario('elenco condiviso: non preso', {id: t.id, m: String(e && e.message || e).slice(0, 200)});
    if (id) throw giu ? soloMac() : e;
    return false;
  } finally { C.ora = ''; A.emetti('download', t.id); }
}

/* ---------- da «Cerca e scarica» (x/cerca.html), con il Mac spento: il brano scelto, dal cloud sul telefono ----------
   r: un risultato della ricerca (YouTube Music, mp3juice o YouTube, attraverso il cloud o dal telefono; o il catalogo di
   Apple: solo il nome, si cerca per artista, titolo e durata). Scelto a mano si prova sempre, anche con il convertitore
   in pausa. Se il cloud non riesce a darlo entra nell'elenco condiviso: lo prende il Mac appena si accende, e arriva qui.
   Se nemmeno l'elenco lo prende (il cloud non risponde), un errore: «lo scarica il Mac» non sarebbe vero */
async function scarica(r) {
  if (!r || !r.id || !A.archivio.pronto()) throw new Error('L\'archivio del telefono non è pronto');
  const apple = r.fonte === 'it', k = apple ? 'it:' + r.id : r.fonte === 'sc' ? String(r.id) : 'yt:' + r.id;
  if (!RE_K.test(k)) throw new Error('Brano non valido');
  const id = idDi(k), gia = T().get(id);
  if (gia && A.lib.saved.has(id)) return {id, gia: true};
  const cop = apple ? (RE_COP_APPLE.test(r.copertina || '') ? r.copertina : '') : r.fonte === 'sc' ? '' : 'https://i.ytimg.com/vi/' + r.id + '/mqdefault.jpg';
  const t = Object.assign({fav: false, plays: 0, last: 0}, gia || {}, {id, title: r.titolo || 'Senza titolo', artist: r.artista || '',
    album: r.album || '', duration: +r.durata || 0, added: Date.now(), size: 0, src: 'rete|' + k,
    cover: cop ? 'u:' + cop : null, url: r.url || undefined});
  delete t.cond;
  T().set(id, t);
  try {
    await inFila(async () => { C.ora = id; A.emetti('download', id); await prendiDaRete(t); });
    A.lib.cambiata();
    sync();   // nell'elenco condiviso: gli altri dispositivi lo vedono, il Mac lo prende nella libreria
    return {id};
  } catch (e) {
    // il cloud non ce la fa: nell'elenco condiviso come brano «in arrivo», lo scarica il Mac appena risponde
    senzaRete(e);
    t.cond = k; t.errore = undefined;
    try {
      await manda('condivisi', {voci: [{k, titolo: t.title, artista: t.artist, album: t.album, durata: Math.round(t.duration),
        fonte: apple ? 'it' : r.fonte === 'sc' ? 'sc' : 'yt', url: t.url, copertina: cop || undefined}]});
    } catch (e2) {
      if (gia) T().set(id, gia); else T().delete(id);
      A.lib.cambiata();
      throw new Error('Il cloud non risponde: non riesco a passarlo al Mac. Riprova tra poco');
    }
    await A.archivio.metti('meta', t).catch(() => { });
    A.lib.cambiata();
    return {id, inArrivo: true, perche: String(e && e.message || e)};
  } finally { C.ora = ''; A.emetti('download', id); }
}
// tolto da questo dispositivo (Elimina): esce dall'elenco di tutti
function tolto(id) {
  const t = T().get(id), k = (t && t.cond) || kDi(id);
  if (!k) return;
  C.mandati.delete(k);
  if (C.togli.indexOf(k) < 0) C.togli.push(k);
  salva();
  setTimeout(sync, 500);
}

/* ---------- il caricamento sul Mac (24/12/2026, Samuele: «quando il mac si collega effettua l'upload della nuova musica
   non sul mac, ma nel mentre dammi la possibilità di effettuare il download su iPhone») ----------
   Quando il Mac risponde, i brani presi su questo telefono che il Mac non ha (dal disco, da internet con il Mac spento)
   gli arrivano da qui, a pezzi (come «Carica nella libreria»): uno interrotto riprende da dove era arrivato. Il Mac li
   mette nella libreria con i nomi e la copertina che sa il telefono e li segna presi nell'elenco condiviso (gli altri
   dispositivi li prendono da lì); il brano di qui diventa quello della libreria e tiene il suo file: niente da
   riscaricare. Se il Mac l'ha già (anche solo nella libreria) non si carica, si aggancia; se lo sta scaricando lui si
   aspetta il suo. Una catena a parte: i download sul telefono (dal Mac, dal cloud) vanno avanti intanto. Un brano alla
   volta, con l'app a schermo, solo per Samuele. Un brano dal disco di un altro dispositivo preso qui cercando il nome no:
   l'originale è là (lo carica quel dispositivo).
   caricati: id di qui → {s: il brano della libreria, f: 1 se il Mac ha il file di qui (resta), 0 se aveva già il suo}:
   si agganciano appena il catalogo ha il brano; poi agganciati (k → s) finché l'elenco condiviso non ha il brano (vedi
   unisci: senza, la voce tornerebbe «solo su un altro dispositivo»). no: k → fino a quando non si riprova (il Mac non lo vuole, o adesso no) */
const PEZZO_MAX = 2 * 1048576, PAUSA_CARICA = 3600000, PAUSA_NO = 86400000, PAUSA_ATTESA = 30 * 60000;
const K = {gira: false, ora: '', fatti: 0, gia: 0, ferma: 0, perche: '', t: 0, d: 0, no: ls.get('am-carica-no', {}), caricati: ls.get('am-caricati', {}),
  agganciati: ls.get('am-agganciati', {})};
const salvaK = () => { ls.set('am-carica-no', K.no); ls.set('am-caricati', K.caricati); ls.set('am-agganciati', K.agganciati); };
const ha = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const tieneFile = id => !!(ha(K.caricati, id) && K.caricati[id].f);
function daCaricare() {
  const L = [], ora = Date.now();
  for (const t of T().values()) {
    const k = t.cond || kDi(t.id);
    if (!RE_K.test(k) || t.remote || t.ext || t.gone || t.sidCond || !t.title || !A.lib.saved.has(t.id) || ha(K.caricati, t.id) || K.no[k] > ora) continue;
    if (t.cond && k.indexOf('d:') === 0) continue;   // dal disco di un altro dispositivo: qui c'è una versione cercata per nome
    L.push(t);
  }
  // prima quelli dal disco (l'originale c'è solo qui), poi i più recenti
  return L.sort((a, b) => ((b.id[0] === 'd' ? 1 : 0) - (a.id[0] === 'd' ? 1 : 0)) || (b.added || 0) - (a.added || 0));
}
const puoCaricare = () => A.mac.su && A.servito() && A.archivio.pronto() && !!(A.lib.letta && A.lib.letta()) && !G.document.hidden &&
  !!A.io && A.io.ruolo === 'proprietario' && !(K.ferma > Date.now());
const EST_TIPO = {'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a', 'audio/aac': 'aac',
  'audio/flac': 'flac', 'audio/x-flac': 'flac', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/aiff': 'aiff',
  'audio/x-aiff': 'aiff', 'audio/ogg': 'ogg', 'audio/opus': 'opus'};
const RE_EST = /^(?:mp3|m4a|m4b|aac|flac|wav|aif|aiff|ogg|oga|opus|mp4)$/;
async function estensione(t, b) {   // quella del file sul disco; se no dal tipo; se no dai primi byte
  const n = (/\.([a-z0-9]{2,4})$/i.exec(String(t.src || '').indexOf('disco|') === 0 ? t.src : '') || ['', ''])[1].toLowerCase();
  if (RE_EST.test(n)) return n;
  const x = EST_TIPO[String(b.type || '').split(';')[0].trim().toLowerCase()];
  if (x) return x;
  try {
    const h = new Uint8Array(await b.slice(0, 12).arrayBuffer()), s = (a, z) => String.fromCharCode.apply(null, Array.from(h.subarray(a, z)));
    if (s(4, 8) === 'ftyp') return 'm4a';
    if (s(0, 4) === 'fLaC') return 'flac';
    if (s(0, 4) === 'RIFF') return 'wav';
    if (s(0, 4) === 'OggS') return 'ogg';
    if (s(0, 4) === 'FORM') return 'aiff';
  } catch (e) { }
  return 'mp3';
}
const nomeFile = (t, est) => ((t.artist ? t.artist + ' - ' : '') + t.title).replace(/[\\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180) + '.' + est;
// un errore del Mac: il brano si salta per un giorno (non lo vuole: 400, 413, 415), o si fermano tutti per un'ora (disco
// pieno, troppi a metà, un Mac senza i caricamenti) o per un giorno (403: non è Samuele)
function noDalMac(k, st, j, pausa) {
  const e = (j && j.errore) || ('il Mac risponde ' + st);
  K.perche = e;
  if (st === 400 || st === 413 || st === 415 || pausa) { K.no[k] = Date.now() + (pausa || PAUSA_NO); salvaK(); return 'salta'; }
  K.ferma = Date.now() + (st === 403 ? PAUSA_NO : PAUSA_CARICA);
  return 'ferma';
}
async function caricaUno(t) {
  const k = t.cond || kDi(t.id);
  let b = null;
  try { b = await A.archivio.prendi('files', t.id); } catch (e) { }
  if (!b || !b.size) { K.no[k] = Date.now() + PAUSA_NO; salvaK(); return 'salta'; }   // il file non si legge: domani
  const corpo = {tipo: 'brano', nome: nomeFile(t, await estensione(t, b)), dimensione: b.size, modificato: Math.round(+t.added || 0) || 1, k,
    tag: {titolo: t.title, artista: t.artist || '', album: t.album || ''}, durata: Math.round(+t.duration || 0)};
  if (/^u:https:\/\//.test(String(t.cover || ''))) corpo.copertina = t.cover.slice(2);
  let x;
  try { x = await A.posta(A.XAPI + 'caricamenti', corpo, 30000); } catch (e) { K.perche = 'il Mac non risponde'; return 'ferma'; }
  if (!x.ok || !x.j) return noDalMac(k, x.status, x.j);
  let j = x.j;
  if (j.stato === 'attesa') { K.no[k] = Date.now() + PAUSA_ATTESA; salvaK(); return 'salta'; }   // lo sta scaricando il Mac
  if (j.stato !== 'fatto') {
    if (!/^[0-9a-f]{16}$/.test(String(j.id || ''))) return noDalMac(k, 500, null);
    const pezzo = Math.max(65536, Math.min(+j.pezzo || PEZZO_MAX, PEZZO_MAX));
    let da = +j.ricevuti || 0, rifiuti = 0;
    while (j.stato === 'in arrivo') {
      if (!puoCaricare()) return 'ferma';   // l'app va via, il Mac sparisce: si riprende da qui la prossima volta
      const prima = da;
      let r;
      try {
        r = await A.json(A.XAPI + 'caricamenti/' + j.id + '?da=' + da, {method: 'PUT', headers: {'Content-Type': 'application/octet-stream'},
          body: b.slice(da, Math.min(b.size, da + pezzo))}, 180000);
      } catch (e) { K.perche = 'il Mac non risponde'; return 'ferma'; }
      if (r.status === 409 && r.j && typeof r.j.ricevuti === 'number') {   // il Mac ha già di più (o di meno): da lì
        if (r.j.stato && r.j.stato !== 'in arrivo') {   // finito intanto (la risposta all'ultimo pezzo si era persa)
          const g = await A.json(A.XAPI + 'caricamenti/' + j.id, {}, 30000).catch(() => null);
          if (!g || !g.ok || !g.j) return 'ferma';
          j = g.j;
          break;
        }
        if (++rifiuti > 5) return noDalMac(k, 409, r.j, PAUSA_ATTESA);
        da = r.j.ricevuti;
        continue;
      }
      // sparito sul Mac (lasciato a metà troppo a lungo): si ricomincia tra poco, da capo
      if (r.status === 404) return noDalMac(k, 404, r.j, 10 * 60000);
      if (!r.ok || !r.j) return noDalMac(k, r.status, r.j);
      j = r.j; da = +j.ricevuti || 0; rifiuti = 0;
      if (j.stato === 'in arrivo' && da <= prima) return noDalMac(k, 500, {errore: 'il Mac non prende i pezzi'}, PAUSA_ATTESA);
    }
  }
  if (j.stato === 'errore') { K.no[k] = Date.now() + PAUSA_NO; salvaK(); K.perche = String(j.errore || 'non riuscito'); return 'salta'; }
  if (j.stato !== 'fatto') return 'ferma';
  // nella libreria (o il Mac l'aveva già: gia): si aggancia quando il catalogo ha il brano. Senza brano (è in «Da
  // controllare» sul Mac) non si ricarica
  K.caricati[t.id] = {s: /^[0-9a-f]{16}$/.test(String(j.brano || '')) ? j.brano : '', f: j.gia ? 0 : 1};
  salvaK();
  if (j.gia) K.gia++; else K.fatti++;
  A.diario(j.gia ? 'caricamento: il Mac l\'aveva già' : 'caricato sul Mac', {id: t.id, sid: j.brano || ''});
  return 'ok';
}
// il prossimo giro della catena, da sé (non aspetta l'elenco condiviso): la rete interrotta a metà con il Mac ancora lì, tra
// un minuto; fermi (il disco del Mac pieno, …) fino a quando dice il Mac; un brano rimandato, quando scade la sua attesa
function prossimo(rete) {
  clearTimeout(K.t); K.t = 0;
  if (!A.mac.su) return;   // quando il Mac torna riparte da sé (l'evento «mac»)
  const ora = Date.now();
  let t = rete ? ora + 60000 : K.ferma > ora ? K.ferma : Infinity;
  for (const k of Object.keys(K.no)) { if (K.no[k] <= ora) delete K.no[k]; else if (K.no[k] < t) t = K.no[k]; }
  if (t < Infinity) K.t = setTimeout(carica, Math.min(Math.max(t - ora + 1000, 30000), 6 * 3600000));
}
async function carica() {
  if (K.gira) return;
  if (!puoCaricare()) { if (K.ferma > Date.now()) prossimo(false); return; }
  K.gira = true; K.perche = '';
  let n = 0, e = '';
  try {
    for (let t = daCaricare()[0]; t && puoCaricare(); t = daCaricare()[0]) {
      K.ora = t.id; A.emetti('caricamento', t.id);
      e = await caricaUno(t);
      if (e === 'ok') n++;
      if (e === 'ferma') break;
    }
  } catch (x) {
    A.diario('caricamento sul Mac', {m: msg(x).slice(0, 200)});
  } finally {
    K.gira = false; K.ora = '';
    A.emetti('caricamento');
    if (n) aggancia(true);
    prossimo(e === 'ferma' && K.perche === 'il Mac non risponde');   // interrotto dalla rete: da dove era arrivato
  }
}
// i brani caricati diventano quelli della libreria appena il catalogo li ha (con il loro file: niente da riscaricare)
let agganciaOra = false;
async function aggancia(catalogo) {
  if (agganciaOra) return;
  agganciaOra = true;
  let manca = false, cambiata = false;
  try {
    for (const id of Object.keys(K.caricati)) {
      const x = K.caricati[id];
      if (!T().has(id) || !x || !x.s) { if (!T().has(id)) delete K.caricati[id]; continue; }   // tolto intanto, o niente da agganciare
      if (!T().has('r' + x.s)) { manca = true; continue; }
      const k = T().get(id).cond || kDi(id);
      if (await collega(id, 'r' + x.s, !!x.f)) { delete K.caricati[id]; if (RE_K.test(k)) K.agganciati[k] = x.s; cambiata = true; }
    }
    salvaK();
    if (cambiata) { A.lib.cambiata(); A.emetti('download'); }
    if (manca && catalogo && A.mac.su && A.lib.catalogo) A.lib.catalogo();   // il brano nuovo arriva con il catalogo
  } finally { agganciaOra = false; }
}

A.su('archivio', () => setTimeout(sync, 3000));
A.su('mac', su => { if (su) { setTimeout(sync, 4000); setTimeout(carica, 6000); } });
A.su('disco', () => { clearTimeout(K.d); K.d = setTimeout(carica, 5000); });   // brani nuovi dal disco: al Mac, finito di aggiungerli
A.su('cloud', () => setTimeout(sync, 2000));
A.su('catalogo', () => {   // i brani presi dal Mac (e quelli caricati da qui) si agganciano appena il catalogo li ha
  if (C.attesaSid) setTimeout(sync, 1500);
  if (Object.keys(K.caricati).length) setTimeout(aggancia, 500);
});
if (G.document && G.document.addEventListener) G.document.addEventListener('visibilitychange', () => {
  if (!G.document.hidden) { clearTimeout(C.t); C.t = setTimeout(sync, 5000); clearTimeout(K.d); K.d = setTimeout(carica, 6000); }   // riprende anche il caricamento
});
setTimeout(sync, 15000);

// toccato per ascoltarlo: con il Mac lo scarica lui (poi il suo file arriva per primo), senza dal cloud adesso
function prendi(id) { C.voluti.add(id); return inFila(() => prendiUno(id)); }

/* ---------- l'ascolto prima di scaricare, con il Mac spento (x/cerca.html) ----------
   Torna l'indirizzo da suonare: l'anteprima di Apple per un brano del catalogo; per gli altri il file intero dal cloud,
   tenuto in memoria (uno solo, l'ultimo): se poi lo scarichi, scarica() lo prende da qui. Il file di prima si lascia
   (l'indirizzo) mezzo minuto dopo: intanto il motore è passato al nuovo, anche con la dissolvenza */
function anteprimaApple(r) {   // subito (nel tocco: iOS suona senza chiedere un altro tocco)
  if (!r || !RE_ANTE_APPLE.test(String(r.anteprima || ''))) throw new Error('Il catalogo di Apple non ha l\'anteprima di questo brano');
  return r.anteprima;
}
async function anteprima(r) {
  if (!r || !r.id) throw new Error('Brano non valido');
  if (r.fonte === 'it') return anteprimaApple(r);
  const k = r.fonte === 'sc' ? String(r.id) : 'yt:' + r.id;
  if (!RE_K.test(k)) throw new Error('Brano non valido');
  if (C.ante && C.ante.k === k) return C.ante.url;
  const b = await file({id: idDi(k), cond: k, url: r.url, title: r.titolo, artist: r.artista, duration: +r.durata || 0});
  const prima = C.ante;
  C.ante = {k, blob: b, url: URL.createObjectURL(b)};
  if (prima) setTimeout(() => { try { URL.revokeObjectURL(prima.url); } catch (e) { } }, 30000);
  return C.ante.url;
}

A.condivisi = {unisci, idDi, kDi, sync, cerca, trova, catalogo, pipedQui, anteprima, anteprimaApple, scarica, tolto, prendi, collega, daCaricare,
  stato: () => ({letto: C.letto, voci: C.voci, inArrivo: C.inArrivo, presi: C.presi, ora: C.ora, pausa: C.no > Date.now(), soloMac: C.reteNo > Date.now(),
    cercaNo: C.cercaNo > Date.now(), pipedNo: C.pipedNo > Date.now(), ascoltato: C.ante ? C.ante.k : '',
    carica: {gira: K.gira, ora: K.ora, fatti: K.fatti, gia: K.gia, restano: A.mac.su ? daCaricare().length : 0, ferma: K.ferma > Date.now(), perche: K.perche}}),
  carica, aggancia};
})(window);
