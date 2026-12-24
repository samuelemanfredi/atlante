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
   Mac spento dal cloud (mp3juice, vedi il Worker), e il Mac lo sostituisce con il suo file quando torna (am-dacloud).
   IN PRODUZIONE (provato il 24/12/2026) mp3juice e YouTube rispondono 403 a Cloudflare: dal cloud non si cerca né si
   scarica. Allora «Cerca e scarica» cerca nel catalogo di Apple Music dal telefono (risponde a tutte le app, come
   LRCLIB per i testi; il limite di richieste è per indirizzo: quello del telefono, non quelli di Cloudflare, che sono
   di tutti), e il brano scelto entra nell'elenco: lo scarica il Mac appena si accende, e arriva su tutti i dispositivi.
   Un brano alla volta, con l'app a schermo. Solo per Samuele: gli invitati hanno la loro copia dei brani che scaricano.
   unisci() decide senza rete: la provano le prove. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const T = () => A.lib.T;
const GIRO = 10 * 60000, RIPROVA = 30 * 60000, RIPROVA_MAX = 6 * 3600000, PAUSA_CLOUD = 3600000, LOTTO = 200;
const idDi = k => (k.indexOf('yt:') === 0 ? 'y' + k.slice(3) : k.indexOf('sc:') === 0 ? 'q' + k.slice(3) : k.indexOf('it:') === 0 ? 'a' + k.slice(3) : 'd' + k.slice(2));
const kDi = id => (/^y[A-Za-z0-9_-]{11}$/.test(id) ? 'yt:' + id.slice(1) : /^q\d{1,20}$/.test(id) ? 'sc:' + id.slice(1) :
  /^a\d{1,15}$/.test(id) ? 'it:' + id.slice(1) : /^d[0-9a-f]{16}$/.test(id) ? 'd:' + id.slice(1) : '');
const RE_K = /^(?:yt:[A-Za-z0-9_-]{11}|sc:\d{1,20}|it:\d{1,15}|d:[0-9a-f]{16})$/;
const RE_COP_APPLE = /^https:\/\/is[1-5]-ssl\.mzstatic\.com\/image\/thumb\/[A-Za-z0-9._\/-]{1,400}\/\d{2,4}x\d{2,4}bb\.(?:jpg|png|webp)$/;   // come il Worker
// mandati: i brani di qui che l'elenco ha (solo quelli visti nell'elenco: uno rifiutato dal cloud, pieno o non valido,
// non si toglie mai da qui); rifiutati: si riprovano il giorno dopo; voluti: toccati per ascoltarli, arrivano per primi
// no: il cloud non vuole (403, non è Samuele): niente elenco per un giorno. reteNo: il cloud adesso non scarica da internet
// (mp3juice non accetta le richieste di Cloudflare, o non risponde): per un'ora i brani li prende il Mac, ma l'elenco va avanti
const C = {mandati: new Set(ls.get('am-cond-mandati', [])), togli: ls.get('am-cond-togli', []), falliti: ls.get('am-cond-falliti', {}),
  rifiutati: ls.get('am-cond-rifiutati', {}), voluti: new Set(), no: +ls.get('am-cond-no', 0) || 0, reteNo: +ls.get('am-cond-rete-no', 0) || 0,
  gira: false, t: 0, svegliato: 0,
  catalogo: 0, attesaSid: false, ora: '', letto: 0, voci: 0, presi: 0, inArrivo: 0};
const salva = () => { ls.set('am-cond-mandati', Array.from(C.mandati)); ls.set('am-cond-togli', C.togli); ls.set('am-cond-falliti', C.falliti); ls.set('am-cond-rifiutati', C.rifiutati); };
const suona = id => { try { return A.motore && A.motore.stato().id === id; } catch (e) { return false; } };
// da internet attraverso il cloud non si può adesso (non è colpa del brano): il brano resta nell'elenco e lo prende il Mac
const SENZA_RETE = /non accetta|non risponde|pagina di mp3juice/;
const soloMac = () => Object.assign(new Error('Dal cloud adesso non si scarica: lo prende il Mac appena si accende'), {soloMac: true});
function senzaRete(e) {
  if (!SENZA_RETE.test(String(e && e.message || e))) return false;
  C.reteNo = Date.now() + PAUSA_CLOUD; ls.set('am-cond-rete-no', C.reteNo);
  return true;
}

/* ---------- che cosa cambia in libreria con l'elenco arrivato (senza rete) ----------
   voci: l'elenco del cloud; o = {T, saved}. Torna {nuovi: [meta], collega: [[id, 'r'+sid]], togli: [id]} */
function unisci(voci, o) {
  const nuovi = [], collega = [], togli = [], visti = new Set();
  for (const v of voci) {
    if (!v || !RE_K.test(String(v.k || '')) || !v.titolo) continue;
    const id = idDi(v.k), t = o.T.get(id);
    visti.add(v.k);
    if (v.sid && o.T.has('r' + v.sid)) { if (t) collega.push([id, 'r' + v.sid]); continue; }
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
async function collega(da, a) {
  const t = T().get(da), r = T().get(a);
  if (!t || !r || suona(da)) return false;   // quello che suona si aggancia dopo
  if (A.lib.saved.has(da) && !A.lib.saved.has(a)) {
    const b = await A.archivio.prendi('files', da).catch(() => null);
    if (b) {
      await A.archivio.metti('files', b, a);
      A.lib.saved.add(a);
      // preso da internet o dal cloud: il Mac lo sostituisce con il suo file; dal disco è l'originale, resta
      if (t.daRete && A.scarica && A.scarica.daRete) A.scarica.daRete(a);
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
      copertina: RE_COP_APPLE.test(cop) ? cop : '', explicit: b.trackExplicitness === 'explicit', fonte: 'it'});
  }
  return {risultati: L, fonte: 'it'};
}
// «Cerca e scarica» con il Mac spento: mp3juice (o YouTube) attraverso il cloud; se il cloud adesso non può cercare su
// internet (non accetta, non risponde: per un'ora non si richiede), il catalogo di Apple Music dal telefono
async function trova(q) {
  if (!(C.reteNo > Date.now())) {
    try { return await cerca(q); } catch (e) { if (!senzaRete(e)) throw e; }
  }
  return catalogo(q);
}
async function file(t) {   // il file dal cloud, o un errore (con il motivo)
  const k = t.cond || kDi(t.id);
  let p;
  // il Mac l'ha già preso e messo nel cloud (il catalogo con il brano non è ancora qui): la sua copia
  if (t.sidCond && A.cloudHa(t.sidCond)) p = 'file/' + encodeURIComponent(t.sidCond);
  else if (k.indexOf('yt:') === 0) p = 'mp3juice/file?v=' + encodeURIComponent(k.slice(3));
  else if (k.indexOf('sc:') === 0 && t.url) p = 'mp3juice/file?sc=' + encodeURIComponent(t.url);
  else {   // dal disco di un altro telefono: si cerca artista e titolo, la durata più vicina (entro 5 s)
    const j = await cerca([t.artist, t.title].filter(Boolean).join(' '));
    const r = j.risultati.filter(x => x.fonte === 'yt' && !x.censurata && durataVicina(x, t.duration))
      .sort((a, b) => Math.abs((a.durata || 0) - (t.duration || 0)) - Math.abs((b.durata || 0) - (t.duration || 0)))[0];
    if (!r) throw new Error('non trovato su mp3juice');
    p = 'mp3juice/file?v=' + encodeURIComponent(r.id);
  }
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
      const u = unisci(voci, {T: T(), saved: A.lib.saved, mandati: C.mandati});
      for (const t of u.nuovi) { T().set(t.id, t); A.archivio.metti('meta', t).catch(() => { }); cambiata = true; }
      for (const [da, a] of u.collega) if (await collega(da, a)) cambiata = true;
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
  }
}
// i brani dell'elenco che sono solo su un altro dispositivo (o nel Mac, ma il catalogo qui non li ha ancora)
const daPrendere = () => Array.from(T().values()).filter(t => t.cond && !t.remote && !A.lib.saved.has(t.id));
function sveglia(subito) {   // il Mac rilegge l'elenco condiviso adesso (al più ogni 5 minuti, se non per un brano nuovo)
  if (!A.mac.su || (!subito && Date.now() - C.svegliato < 300000)) return;
  C.svegliato = Date.now();
  A.posta(A.XAPI + 'cloud/condivisi', {}, 10000).catch(() => { });
}
let catena = Promise.resolve();   // un brano alla volta (anche quelli toccati): la rete resta alla musica
function inFila(f) { const p = catena.then(f, f); catena = p.catch(() => { }); return p; }
async function prendiUno(id) {
  if (id && A.lib.saved.has(id)) return true;
  if (G.document.hidden || !A.archivio.pronto()) return false;
  if (A.mac.su) { sveglia(!!id); return false; }   // con il Mac lo scarica lui, alla qualità migliore
  const ora = Date.now();
  if (C.reteNo > ora) { if (id) throw soloMac(); return false; }   // il cloud adesso non scarica: aspetta il Mac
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
    const giu = senzaRete(e);   // per un'ora niente internet dal cloud; l'elenco condiviso invece va avanti
    A.diario('elenco condiviso: non preso', {id: t.id, m: String(e && e.message || e).slice(0, 200)});
    if (id) throw giu ? soloMac() : e;
    return false;
  } finally { C.ora = ''; A.emetti('download', t.id); }
}

/* ---------- da «Cerca e scarica» (x/cerca.html), con il Mac spento: il brano scelto, dal cloud sul telefono ----------
   r: un risultato della ricerca (mp3juice o YouTube attraverso il cloud, o il catalogo di Apple). Se il cloud non riesce
   a darlo, o è del catalogo (solo il nome), entra nell'elenco condiviso: lo prende il Mac appena si accende, e arriva qui.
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
    if (apple) throw soloMac();   // dal catalogo c'è solo il nome: lo cerca e lo scarica il Mac
    if (C.reteNo > Date.now()) throw soloMac();   // il cloud adesso non scarica: dritto nell'elenco, lo prende il Mac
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

A.su('archivio', () => setTimeout(sync, 3000));
A.su('mac', su => { if (su) setTimeout(sync, 4000); });
A.su('cloud', () => setTimeout(sync, 2000));
A.su('catalogo', () => { if (C.attesaSid) setTimeout(sync, 1500); });   // i brani presi dal Mac si agganciano appena il catalogo li ha
if (G.document && G.document.addEventListener) G.document.addEventListener('visibilitychange', () => { if (!G.document.hidden) { clearTimeout(C.t); C.t = setTimeout(sync, 5000); } });
setTimeout(sync, 15000);

// toccato per ascoltarlo: con il Mac lo scarica lui (poi il suo file arriva per primo), senza dal cloud adesso
function prendi(id) { C.voluti.add(id); return inFila(() => prendiUno(id)); }

A.condivisi = {unisci, idDi, kDi, sync, cerca, trova, catalogo, scarica, tolto, prendi, collega,
  stato: () => ({letto: C.letto, voci: C.voci, inArrivo: C.inArrivo, presi: C.presi, ora: C.ora, pausa: C.no > Date.now(), soloMac: C.reteNo > Date.now()})};
})(window);
