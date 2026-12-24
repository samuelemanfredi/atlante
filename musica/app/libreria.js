/* Atlante Musica – la libreria: i brani del Mac (catalogo), quelli sul telefono, album, artisti, ricerca, copertine,
   e da dove suona ogni brano (A.fonti, per il motore: prima il file sul telefono, poi il Mac, poi il cloud). */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const T = new Map();      // i brani: id → meta
const GONE = new Map();   // spariti dal catalogo (disco scollegato?): preferiti, ascolti e playlist restano per quando tornano
const EXT = new Map();    // di passaggio (podcast, audiolibri dai moduli): non entrano in libreria
const saved = new Set();  // id dei brani con il file sul telefono
let versione = 0, CATET = '', scanT = 0, catOra = null, ORD = null, GRUPPI = null, GEMELLI = null, CHIAVI = new Map();

function cambiata() { versione++; ORD = null; GRUPPI = null; GEMELLI = null; CHIAVI = new Map(); A.emetti('libreria'); }

/* ---------- unire il catalogo del Mac alla libreria (senza rete: lo provano le prove) ----------
   j = {brani:[{id,title,…}], aggiornato, tolti?, indirizzo?}; inPl(id): il brano è in una playlist */
function unisci(j, inPl) {
  const now = new Set(), put = [], del = [], cambiati = [], tolti = [];
  let arrivati = 0;
  const scan = !j.aggiornato;   // il Mac non ha finito di leggere il disco: non si toglie niente
  const diversi = (a, b) => ['title', 'artist', 'album', 'albumArtist', 'track', 'disc', 'year', 'genre', 'duration', 'added', 'size', 'cover', 'compilation', 'composer', 'work', 'movement']
    .some(k => (a[k] || '') !== (b[k] || '')) || !!a.gone;
  for (const b of j.brani) {
    if (!b || b.id == null) continue;
    const id = 'r' + b.id; now.add(id);
    const old = T.get(id) || GONE.get(id); GONE.delete(id);
    if (!old) arrivati++;
    if (old && old.added && b.added && old.added !== b.added && saved.has(id)) cambiati.push(id);
    const coverMac = b.cover ? 's:' + b.cover : null;
    const coverTel = old && old.cover && !old.cover.startsWith('s:') && (!b.cover || old.cover === 'm' + String(b.cover).replace(/\.\w+$/, ''));
    const m = Object.assign({fav: false, plays: 0, last: 0}, old || {}, {id, sid: String(b.id), remote: true, src: 'srv|' + b.id,
      title: b.title || '', artist: b.artist || '', album: b.album || '', albumArtist: b.albumArtist || '', track: b.track || 0,
      disc: b.disc || 0, year: b.year || '', genre: b.genre || '', duration: b.duration || (old && old.duration) || 0,
      added: b.added || (old && old.added) || Date.now(), size: b.size || 0, compilation: !!b.compilation,
      composer: b.composer || undefined, work: b.work || undefined, movement: b.movement || undefined,
      cover: coverTel ? old.cover : coverMac});
    delete m.gone;
    if (!old || diversi(old, m)) put.push(m);
    T.set(id, m);
  }
  if (!scan) {   // brani non più nel catalogo: restano solo se sul telefono; gli altri si nascondono (o si annotano)
    for (const t of Array.from(T.values())) if (t.remote && !now.has(t.id) && !saved.has(t.id)) {
      T.delete(t.id);
      if (t.fav || t.plays || inPl(t.id)) { t.gone = true; GONE.set(t.id, t); put.push(t); } else del.push(t.id);
    }
  }
  for (const x of Array.isArray(j.tolti) ? j.tolti : []) {   // tolti da Samuele: via anche dai telefoni
    const id = 'r' + x, t = T.get(id);
    if (!t || now.has(id)) continue;
    T.delete(id); saved.delete(id); tolti.push(id);
    if (t.fav || t.plays || inPl(id)) { t.gone = true; GONE.set(id, t); put.push(t); } else del.push(id);
  }
  return {put, del, cambiati, tolti, arrivati, scan, n: j.brani.length};
}

/* ---------- doppioni: stesso titolo, stessi artisti, durata entro 3 s. Sul telefono se ne salva uno solo ---------- */
function gemelli() {
  if (GEMELLI) return GEMELLI;
  const per = new Map(); GEMELLI = new Map();
  for (const t of T.values()) {
    if (!t.title) continue;
    const k = A.low(t.title) + '|' + A.nrmA(t.artist || t.albumArtist);
    const g = per.get(k); if (g) g.push(t); else per.set(k, [t]);
  }
  for (const g of per.values()) {
    if (g.length < 2) continue;
    g.sort((a, b) => (a.duration || 0) - (b.duration || 0));
    let cur = [g[0]];
    const chiudi = () => { if (cur.length > 1) { const ids = cur.map(t => t.id); ids.forEach(id => GEMELLI.set(id, ids)); } };
    for (let i = 1; i < g.length; i++) {
      const a = cur[cur.length - 1].duration, b = g[i].duration;
      if (!a || !b || b - a <= 3) cur.push(g[i]); else { chiudi(); cur = [g[i]]; }
    }
    chiudi();
  }
  return GEMELLI;
}
function gemelloSalvato(id) {
  if (saved.has(id)) return null;
  const g = gemelli().get(id); if (!g) return null;
  // solo un file che c'è davvero: un brano dell'elenco condiviso può essere in libreria e non ancora sul telefono
  for (const x of g) if (x !== id && saved.has(x) && T.has(x)) return x;
  return null;
}
const sulTelefono = id => saved.has(id) || !!gemelloSalvato(id);

/* ---------- avvio: quello che c'è già sul telefono ---------- */
let letta = false;   // quello che c'è sul telefono è già in libreria (o l'archivio non si apre)
async function avvia() {
  const ok = await A.archivio.apri();
  if (!ok) {
    letta = true; cambiata();   // l'interfaccia smette di dire «Carico la libreria…»
    // aperto in ritardo: si legge allora, e si salva il catalogo arrivato intanto (prima non si poteva)
    A.su('archivio', () => { leggi().then(() => A.archivio.aPezzi('meta', Array.from(T.values()).filter(t => t.remote), [])).catch(() => { }); });
    return false;
  }
  await leggi();
  return true;
}
async function leggi() {
  const [meta, chiavi] = await Promise.all([A.archivio.tutti('meta').catch(() => []), A.archivio.chiavi('files').catch(() => [])]);
  for (const t of meta) {
    if (!t || !t.id) continue;
    const gia = T.get(t.id);
    if (gia) {   // già arrivato dal catalogo (archivio aperto in ritardo): restano preferito e ascolti salvati
      gia.fav = !!(gia.fav || t.fav); gia.plays = Math.max(gia.plays || 0, t.plays || 0); gia.last = Math.max(gia.last || 0, t.last || 0);
      continue;
    }
    if (t.gone) GONE.set(t.id, t); else T.set(t.id, t);
  }
  for (const k of chiavi) saved.add(String(k));
  for (const f of ls.get('am-fav-x', []) || []) {   // podcast e audiolibri messi tra i Preferiti
    if (f && typeof f.id === 'string' && f.id.indexOf('x:') === 0 && /^https?:\/\//i.test(f.url || '')) EXT.set(f.id, Object.assign({}, f, {ext: true, fav: true}));
  }
  letta = true;
  cambiata();
}

/* ---------- il catalogo del Mac ---------- */
function catalogo() {
  if (catOra) return catOra;
  catOra = catalogoUno().finally(() => { catOra = null; });
  return catOra;
}
async function catalogoUno() {
  if (!A.servito()) { A.mac.attesa = false; return false; }
  let j = null, et = '';
  try {
    const r = await A.fetchT(A.API + 'catalogo', {cache: 'no-cache'}, A.mac.su ? 15000 : 8000);
    if (r.ok && (r.headers.get('content-type') || '').indexOf('json') >= 0) {
      et = r.headers.get('etag') || '';
      if (et && et === CATET) {   // lo stesso catalogo già messo in libreria: niente da rifare
        try { if (r.body) r.body.cancel().catch(() => { }); } catch (e) { }
        A.macRisponde(); dopoCatalogo(false);
        return true;
      }
      j = await r.json();
    }
  } catch (e) { }
  if (!j || !Array.isArray(j.brani)) { A.macTace('catalogo'); A.cloudAggiorna(); return false; }
  A.macRisponde();
  A.mac.n = j.brani.length;
  A.mac.indirizzo = typeof j.indirizzo === 'string' && /^https?:\/\//i.test(j.indirizzo) ? j.indirizzo : '';
  const inPl = A.liste ? A.liste.inPlaylist() : new Set();
  const u = unisci(j, id => inPl.has(id));
  A.mac.scan = u.scan;
  if (u.tolti.length) u.tolti.forEach(id => A.archivio.togli('files', id).catch(() => { }));
  A.archivio.aPezzi('meta', u.put, u.del).catch(() => { });
  if (u.cambiati.length && u.cambiati.length <= Math.max(300, saved.size * 0.2) && A.scarica) {
    // file cambiato sul Mac (es. la versione explicit al posto di quella censurata): la copia vecchia si rifà
    for (const id of u.cambiati) { saved.delete(id); A.archivio.togli('files', id).catch(() => { }); }
    A.scarica.metti(u.cambiati, {silenzio: true});
  }
  if (u.put.length || u.del.length || u.tolti.length) cambiata();
  CATET = u.scan ? '' : et;
  dopoCatalogo(u.scan);
  return true;
}
function dopoCatalogo(scan) {
  clearTimeout(scanT); scanT = scan ? setTimeout(catalogo, 5000) : 0;
  if (A.scarica) A.scarica.tutto();
  if (A.liste) { A.liste.sync(); A.liste.delMac(); }
  A.cloudAggiorna();
  A.emetti('catalogo');
}

/* ---------- copertine ---------- */
const COV = new Map(), covAttesa = new Set();
// copertine da fuori (moduli, feed, altri dispositivi): solo indirizzi web e blob:, mai javascript: o data:
const sicura = u => (/^(https?:\/\/|blob:https?:\/\/)[^\s"'<>\\`]+$/i.test(u) ? u : '');
// il Mac fa le copie ridotte solo di 160, 320 e 640 pixel (COPERTINA_LATI): un altro lato gli farebbe mandare l'originale
const latoMac = lato => (lato <= 160 ? 160 : lato <= 320 ? 320 : 640);
function copertina(t, lato) {
  const k = t && t.cover;
  if (!k) return '';
  if (k.indexOf('u:') === 0) return sicura(k.slice(2));
  if (/^https?:\/\//.test(k) || t.ext) return sicura(k);
  if (k.indexOf('s:') === 0) {
    const f = k.slice(2);
    if (!A.mac.su && !A.mac.attesa && A.cloudPronto()) return A.copertinaCloud(f);
    return A.API + 'copertina/' + encodeURIComponent(f) + '?lato=' + latoMac(lato || 640);
  }
  const u = COV.get(k);
  if (u) return u;
  if (!covAttesa.has(k)) {
    covAttesa.add(k);
    A.archivio.prendi('covers', k).then(c => {
      if (c && c.blob) { COV.set(k, URL.createObjectURL(c.blob)); A.emetti('copertina', k); }
    }).catch(() => { });
  }
  return '';
}
// la copertina del Mac resta sul telefono insieme al brano (una alla volta)
let covCoda = Promise.resolve();
const covIn = new Set();
function tieniCopertina(t) {
  if (!t || !t.cover || t.cover.indexOf('s:') !== 0 || !A.mac.su || covIn.has(t.cover)) return;
  const vecchia = t.cover, key = 'm' + vecchia.slice(2).replace(/\.\w+$/, '');
  covIn.add(vecchia);
  covCoda = covCoda.then(async () => {
    try {
      const c = await A.archivio.prendi('covers', key);
      if (!c) {
        const r = await A.fetchT(A.API + 'copertina/' + encodeURIComponent(vecchia.slice(2)) + '?lato=640', {}, 15000);
        if (!r.ok) return;
        await A.archivio.metti('covers', {key, blob: await r.blob()});
      }
      const ch = [];
      for (const x of T.values()) if (x.cover === vecchia) { x.cover = key; ch.push(x); }
      if (ch.length) await A.archivio.aPezzi('meta', ch, []);
    } catch (e) { }
  }).finally(() => covIn.delete(vecchia));
}

/* ---------- il file sul telefono ---------- */
async function fileDi(id) {
  let k = saved.has(id) ? id : gemelloSalvato(id);
  if (!k) return null;
  try {
    const b = await A.archivio.prendi('files', k);
    if (b && typeof b.size === 'number' && b.size > 0) return b;
    if (!b) { saved.delete(k); }
  } catch (e) { }
  return null;
}

/* ---------- ordini e gruppi (rifatti solo quando la libreria cambia) ---------- */
const visibile = t => !!t && !t.gone;
function braniOrdinati() {
  if (ORD) return ORD;
  ORD = Array.from(T.values()).filter(visibile).sort((a, b) => A.cmp(a.title, b.title) || A.cmp(a.artist, b.artist));
  return ORD;
}
const artistaDi = t => t.albumArtist || t.artist || 'Artista sconosciuto';
function gruppi() {
  if (GRUPPI) return GRUPPI;
  const alb = new Map(), art = new Map();
  for (const t of T.values()) {
    if (!visibile(t)) continue;
    const aa = t.compilation ? 'Artisti vari' : artistaDi(t);
    const ka = A.low(aa) + '|' + A.low(t.album || 'Album sconosciuto');
    let a = alb.get(ka);
    if (!a) alb.set(ka, a = {k: ka, nome: t.album || 'Album sconosciuto', artista: aa, anno: '', brani: [], cover: null});
    a.brani.push(t);
    if (t.year && (!a.anno || String(t.year) < String(a.anno))) a.anno = t.year;
    if (!a.cover && t.cover) a.cover = t;
    const kr = A.low(t.artist || t.albumArtist || 'Artista sconosciuto');
    let r = art.get(kr);
    if (!r) art.set(kr, r = {k: kr, nome: t.artist || t.albumArtist || 'Artista sconosciuto', brani: [], album: new Set()});
    r.brani.push(t); r.album.add(ka);
  }
  const ordBrani = l => l.sort((x, y) => (x.disc || 0) - (y.disc || 0) || (x.track || 0) - (y.track || 0) || A.cmp(x.title, y.title));
  const album = Array.from(alb.values()).sort((x, y) => A.cmp(x.nome, y.nome) || A.cmp(x.artista, y.artista));
  album.forEach(a => ordBrani(a.brani));
  const artisti = Array.from(art.values()).sort((x, y) => A.cmp(x.nome, y.nome));
  GRUPPI = {album, artisti, perAlbum: alb, perArtista: art};
  return GRUPPI;
}
function chiave(t) {
  let k = CHIAVI.get(t.id);
  if (k === undefined) { k = A.fold([t.title, t.artist, t.album, t.albumArtist].join(' ')); CHIAVI.set(t.id, k); }
  return k;
}
function cerca(q, max) {
  const p = A.fold(q).split(/\s+/).filter(Boolean);
  if (!p.length) return {brani: [], album: [], artisti: []};
  const ok = s => p.every(w => s.indexOf(w) >= 0);
  const brani = [];
  for (const t of braniOrdinati()) { if (ok(chiave(t))) { brani.push(t); if (brani.length >= (max || 200)) break; } }
  const g = gruppi();
  return {brani, album: g.album.filter(a => ok(A.fold(a.nome + ' ' + a.artista))).slice(0, 30),
    artisti: g.artisti.filter(a => ok(A.fold(a.nome))).slice(0, 30)};
}

/* ---------- brani di passaggio (dai moduli: podcast, audiolibri, video) ---------- */
function esterno(x) {   // {id, url, title, artist, album, cover, parlato}; url anche blob: (l'ascolto dal cloud, condivisi.js)
  if (!x || !x.id || !/^(?:https?:\/\/|blob:)/i.test(x.url || '')) return null;
  const id = String(x.id).indexOf('x:') === 0 ? String(x.id) : 'x:' + x.id;
  const t = {id, ext: true, url: x.url, title: x.title || 'Senza titolo', artist: x.artist || '', album: x.album || '',
    cover: x.cover && /^https?:\/\//i.test(x.cover) ? x.cover : null, parlato: x.parlato !== false, fav: EXT.has(id) && EXT.get(id).fav};
  EXT.set(id, t);
  return t;
}

A.lib = {T, GONE, EXT, saved, unisci, gemelli, gemelloSalvato, sulTelefono, avvia, catalogo, copertina, tieniCopertina,
  fileDi, braniOrdinati, gruppi, cerca, esterno, cambiata, artistaDi,
  letta: () => letta,
  brano: id => T.get(id) || EXT.get(id) || GONE.get(id),
  versione: () => versione,
  salva: t => { if (t && !t.ext) return A.archivio.metti('meta', t).catch(() => { }); }};

/* ---------- la dissolvenza scritta nel file sul telefono (dissolvenza.js; PROGETTO.md, «La dissolvenza») ----------
   piano (dal motore): {entrata, uscita} = i secondi di dissolvenza da scrivere in testa e in coda. Il file scritto è un
   Blob fatto di pezzi dell'originale più i pochi byte cambiati; porta con sé pulita(): la testa senza l'entrata (l'uscita
   resta) e pulita(true): il file com'è. Se scriverlo non si può (un M4A), va storto o tarda oltre COTTURA_MAX: il file
   com'è. Mai un errore e mai un'attesa lunga: al più senza dissolvenza, mai senza musica. */
const COTTURA_MAX = 1200;
const fonteFile = b => ({fonte: 'tel', url: URL.createObjectURL(b), blob: true});
function fonteCotta(b, r) {
  const DS = G.AtlanteDissolvenza;
  const f = Object.assign(fonteFile(DS.blob(b, r.pezzi)), {entrata: r.entrata || 0, uscita: r.uscita || null});
  f.pulita = tutta => {
    if (tutta || !r.uscita) return fonteFile(b);
    const p = Object.assign(fonteFile(DS.blob(b, r.puliti)), {entrata: 0, uscita: r.uscita});
    p.pulita = () => fonteFile(b);
    return p;
  };
  return f;
}
function cuoci(id, b, piano, cb) {
  const DS = G.AtlanteDissolvenza;
  if (!DS || !piano || !(piano.entrata > 0 || piano.uscita > 0)) { cb(fonteFile(b)); return; }
  const t0 = Date.now();
  let fatto = false, h = 0;
  const fine = (r, perche) => {
    if (fatto) return;
    fatto = true; clearTimeout(h);
    let f = null;
    if (r) { try { f = fonteCotta(b, r); } catch (e) { perche = 'errore: ' + (e && e.message || e); } }
    if (perche) A.diario('dissolvenza: il file com\'è', {id, m: perche, ms: Date.now() - t0});
    cb(f || fonteFile(b));
  };
  h = setTimeout(() => fine(null, 'lento'), COTTURA_MAX);
  try { DS.prepara(b, piano).then(r => fine(r), e => fine(null, 'errore: ' + (e && e.message || e))); } catch (e) { fine(null, 'errore: ' + (e && e.message || e)); }
}

/* ---------- da dove suona un brano (per il motore) ---------- */
A.fonti = {
  risolvi(id, cb, piano) {   // piano: la dissolvenza da scrivere nel file sul telefono (vedi sopra)
    const t = A.lib.brano(id), lista = [];
    if (!t) { cb(lista); return; }
    if (t.ext) { if (t.url) lista.push({fonte: 'ext', url: t.url}); cb(lista); return; }
    const resto = () => {
      if (t.remote && t.sid) {
        if (A.macBuono()) lista.push({fonte: 'mac', url: A.urlMac(t.sid)});
        if (A.cloudHa(t.sid)) lista.push({fonte: 'cloud', url: A.urlCloud(t.sid)});
      }
      cb(lista);
    };
    if (!sulTelefono(id)) { resto(); return; }
    fileDi(id).then(b => {
      if (!b) { resto(); return; }
      cuoci(id, b, piano, f => { lista.push(f); resto(); });
    }, resto);
  },
  rilascia(f) { if (f && f.blob) try { URL.revokeObjectURL(f.url); } catch (e) { } },
  fallita(id, f, motivo) {
    if (!f) return;
    if (f.fonte === 'mac') { A.mac.giuFino = Date.now() + 30000; A.macTace('brano: ' + motivo); }
    else if (f.fonte === 'cloud') A.cloudSegnaGiu(null, null, 'brano: ' + motivo);
    else if (f.fonte === 'tel') A.diario('file sul telefono non va', {id, m: motivo});
  },
  sulTelefono: id => sulTelefono(id),
  raggiungibile(id) {
    const t = A.lib.brano(id);
    if (!t) return false;
    if (t.ext || sulTelefono(id)) return true;
    return !!(t.remote && t.sid && (A.macBuono() || A.cloudHa(t.sid)));
  }
};
})(window);
