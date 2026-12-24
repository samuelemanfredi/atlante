/* Atlante Musica – «Aggiungi dal disco»: brani scelti da un disco collegato al telefono (o da qualunque posto dell'app
   File) e copiati nell'archivio dell'app, senza Mac e senza rete.
   UN FILE ALLA VOLTA: si leggono i dati (titolo, artista, copertina…), si prova che il telefono lo sappia suonare, si copia
   e si rilegge quello che è stato scritto. Solo a lavoro finito l'app dice che il disco si può staccare.
   LO STESSO BRANO DEL CATALOGO NON SI DOPPIA: se il file è quello di un brano del Mac (stessi byte e durata, o stesso
   titolo, artista e durata) diventa il file scaricato di quel brano, con i suoi preferiti, playlist e testi. Gli altri
   sono brani propri del telefono: id «d…», remote assente; «Cancella i brani scaricati» non li tocca.
   Il disco si legge soltanto: niente viene scritto, spostato o cancellato lì. */
(function (G) {
'use strict';
const A = G.A;
const FILE_MAX = 200e6, TAG_MAX = 16e6, COP_MAX = 8e6, MARGINE = 50e6, PROVA_MAX = 8000, FALLITI_MAX = 3;
const TIPI = {mp3: 'audio/mpeg', m4a: 'audio/mp4', m4b: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav',
  aif: 'audio/aiff', aiff: 'audio/aiff', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg'};
const vuoto = () => ({nuovi: 0, agganciati: 0, gia: 0, no: []});
const S = {coda: [], gira: false, fermo: false, ora: '', tot: 0, fatti: 0, esito: null, perche: ''};
const T = () => A.lib.T;
const est = n => (/\.([a-z0-9]+)$/i.exec(n || '') || ['', ''])[1].toLowerCase();

/* ---------- i dati scritti nel file ---------- */
const pulisci = s => String(s || '').replace(/\0+$/, '').replace(/\0+/g, ', ').replace(/\s+/g, ' ').trim().slice(0, 300);
const numero = s => parseInt(s, 10) || 0;
const anno = s => (/\d{4}/.exec(s || '') || [''])[0];
function immagine(b) {   // solo JPEG e PNG veri, riconosciuti dai primi byte
  if (!b || b.length < 100 || b.length > COP_MAX) return null;
  const tipo = b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e ? 'image/png' : '';
  return tipo ? {tipo, byte: b} : null;
}
const ID3 = {TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album', TPE2: 'albumArtist', TP2: 'albumArtist',
  TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc', TCON: 'genre', TCO: 'genre', TDRC: 'year', TYER: 'year', TYE: 'year',
  TCOM: 'composer', TCM: 'composer', TCMP: 'compilation', TCP: 'compilation'};
async function daId3(B, f, h) {
  const v = h[3], fl = h[5], n = B.ss32(h, 6), o = {};
  if (v < 2 || v > 4 || !n) return o;
  let d = await B.leggi(f, 10, Math.min(n, TAG_MAX)), p = 0;
  const hs = v === 2 ? 6 : 10;
  if (fl & 0x80 && v < 4) d = B.unsync(d);
  if (fl & 0x40 && v >= 3) p = v === 4 ? B.ss32(d, 0) : B.u32(d, 0) + 4;
  while (p + hs <= d.length) {
    const fid = v === 2 ? String.fromCharCode(d[p], d[p + 1], d[p + 2]) : B.nome4(d, p);
    const sz = v === 2 ? (d[p + 3] << 16) | (d[p + 4] << 8) | d[p + 5] : v === 4 ? B.ss32(d, p + 4) : B.u32(d, p + 4);
    if (!/^[A-Z0-9]{3,4}$/.test(fid) || sz <= 0 || p + hs + sz > d.length) break;
    let r = d.subarray(p + hs, p + hs + sz);
    if (v === 4) { if (d[p + 9] & 2) r = B.unsync(r); if (d[p + 9] & 1) r = r.subarray(4); }
    const c = ID3[fid];
    if (c && !o[c]) o[c] = B.decodifica(r[0], r.subarray(1));
    else if ((fid === 'APIC' || fid === 'PIC') && !(o.cop && o.fronte)) {
      const m = fid === 'PIC' ? 4 : B.stringa(0, r, 1)[1], im = immagine(r.subarray(B.stringa(r[0], r, m + 1)[1]));
      if (im && (!o.cop || r[m] === 3)) { o.cop = im; o.fronte = r[m] === 3; }   // 3 = la copertina davanti
    }
    p += hs + sz;
  }
  return o;
}
const MP4 = {'\xa9nam': 'title', '\xa9ART': 'artist', '\xa9alb': 'album', aART: 'albumArtist', '\xa9day': 'year', '\xa9gen': 'genre', '\xa9wrt': 'composer'};
async function daMp4(B, f) {
  const o = {}, moov = await B.scatola(f, 0, f.size, 'moov');
  if (!moov) return o;
  const udta = await B.scatola(f, moov[0], moov[1], 'udta');
  const meta = (udta && await B.scatola(f, udta[0], udta[1], 'meta')) || await B.scatola(f, moov[0], moov[1], 'meta');
  if (!meta) return o;
  const x = await B.leggi(f, meta[0], 8), da = x.length >= 8 && /^(hdlr|ilst)$/.test(B.nome4(x, 4)) ? meta[0] : meta[0] + 4;
  const ilst = await B.scatola(f, da, meta[1], 'ilst');
  if (!ilst) return o;
  const d = await B.leggi(f, ilst[0], Math.min(ilst[1] - ilst[0], TAG_MAX));
  for (let p = 0; p + 24 <= d.length;) {   // ogni voce: [lunghezza, nome, «data»: [lunghezza, nome, tipo, lingua, valore]]
    const sz = B.u32(d, p), k = B.nome4(d, p + 4);
    if (sz < 8 || p + sz > d.length) break;
    if (sz > 24 && B.nome4(d, p + 12) === 'data') {
      const v = d.subarray(p + 24, Math.min(p + sz, p + 8 + B.u32(d, p + 8)));
      if (MP4[k]) o[MP4[k]] = B.utf8(v);
      else if (k === 'trkn') o.track = (v[2] << 8) | v[3];
      else if (k === 'disk') o.disc = (v[2] << 8) | v[3];
      else if (k === 'cpil') o.compilation = v[0] ? '1' : '';
      else if (k === 'covr') o.cop = immagine(v);
    }
    p += sz;
  }
  return o;
}
const FLAC = {TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist', 'ALBUM ARTIST': 'albumArtist', TRACKNUMBER: 'track',
  DISCNUMBER: 'disc', DATE: 'year', YEAR: 'year', GENRE: 'genre', COMPOSER: 'composer', COMPILATION: 'compilation'};
async function daFlac(B, f) {
  const o = {};
  for (let off = 4, n = 0; n < 64; n++) {
    const h = await B.leggi(f, off, 4);
    if (h.length < 4) break;
    const tipo = h[0] & 0x7f, lun = (h[1] << 16) | (h[2] << 8) | h[3];
    off += 4;
    if (tipo === 4) {
      const d = await B.leggi(f, off, lun);
      let p = 4 + B.le32(d, 0), quanti = B.le32(d, p);
      for (p += 4; quanti-- > 0 && p + 4 <= d.length;) {
        const lc = B.le32(d, p), s = B.utf8(d.subarray(p + 4, p + 4 + lc)), e = s.indexOf('=');
        p += 4 + lc;
        const c = e > 0 && FLAC[s.slice(0, e).toUpperCase()];
        if (c) o[c] = o[c] && c === 'artist' ? o[c] + ', ' + s.slice(e + 1) : o[c] || s.slice(e + 1);
      }
    } else if (tipo === 6 && !o.cop && lun <= COP_MAX) {
      const d = await B.leggi(f, off, lun), m = 8 + B.u32(d, 4), q = m + 4 + B.u32(d, m) + 16;
      o.cop = immagine(d.subarray(q + 4, q + 4 + B.u32(d, q)));
    }
    off += lun;
    if (h[0] & 0x80) break;
  }
  return o;
}
function dalNome(n) {   // «03 - Artista - Titolo.mp3», «03 Titolo.mp3»
  const s = String(n || '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ').trim(), t = /^(\d{1,3})(?:\s*[-.]\s*|\s+)(?=\S)/.exec(s);
  const p = (t ? s.slice(t[0].length) : s).split(/\s+-\s+/);
  return {title: (p.length > 1 ? p.slice(1).join(' - ') : p[0]) || s || 'Senza titolo', artist: p.length > 1 ? p[0] : '', track: t ? +t[1] : 0};
}
async function dati(f) {
  const B = A.testo && A.testo.byte, n = dalNome(f.name);
  const h = B ? await B.leggi(f, 0, 12) : null;   // un errore qui è il disco che non si legge: sale a chi chiama
  let o = {};
  if (h) try {
    if (h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) o = await daId3(B, f, h);
    else if (B.nome4(h, 4) === 'ftyp') o = await daMp4(B, f);
    else if (B.nome4(h, 0) === 'fLaC') o = await daFlac(B, f);
  } catch (e) { A.diario('dal disco: dati del brano illeggibili', {m: String(e && e.message || e).slice(0, 100)}); }
  const titolo = pulisci(o.title), genere = pulisci(o.genre);
  return {title: titolo || n.title, artist: pulisci(o.artist) || (titolo ? '' : n.artist), album: pulisci(o.album), albumArtist: pulisci(o.albumArtist),
    track: numero(o.track) || n.track, disc: numero(o.disc), year: anno(o.year), genre: /^\(?\d+\)?$/.test(genere) ? '' : genere,
    composer: pulisci(o.composer) || undefined, compilation: numero(o.compilation) === 1, cop: o.cop || null};
}

/* ---------- il telefono lo sa suonare? E quanto dura ----------
   {ok: false} solo se il lettore lo rifiuta; se non risponde in tempo si tiene (durata 0: la dirà suonando) */
function provaAudio(b) {
  return new Promise(fatto => {
    const a = G.document.createElement('audio'), u = URL.createObjectURL(b);
    let h = 0;
    const fine = r => {
      if (!h) return;
      clearTimeout(h); h = 0;
      try { a.removeAttribute('src'); a.load(); } catch (e) { }
      try { URL.revokeObjectURL(u); } catch (e) { }
      fatto(r);
    };
    h = setTimeout(() => fine({ok: true, durata: 0}), PROVA_MAX);
    a.addEventListener('loadedmetadata', () => fine({ok: true, durata: isFinite(a.duration) ? a.duration : 0}));
    a.addEventListener('error', () => fine({ok: false, durata: 0}));
    a.preload = 'metadata'; a.src = u;
    try { a.load(); } catch (e) { }
  });
}

/* ---------- è un brano che c'è già? ---------- */
function hash(s) {   // 64 bit (FNV-1a due volte): lo stesso file dà sempre lo stesso id
  let a = 0x811c9dc5, b = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = typeof s === 'string' ? s.charCodeAt(i) : s[i]; a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); }
  return [a, b].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}
function nelCatalogo(f, m, durata) {
  if (!durata) return null;
  const k = A.low(m.title), ar = A.nrmA(m.artist || m.albumArtist);
  let simile = null;
  for (const t of T().values()) {
    if (!t.remote || t.gone || !t.duration || Math.abs(t.duration - durata) > 3) continue;
    if (t.size && t.size === f.size) return t;   // stessi byte: è lui
    if (!simile && ar.trim() && A.low(t.title) === k && A.nrmA(t.artist || t.albumArtist) === ar) simile = t;
  }
  return simile;
}

/* ---------- la copia ---------- */
async function posto(n) {
  const st = G.navigator.storage;
  if (!st || !st.estimate) return true;
  try { const e = await st.estimate(); return !e.quota || e.quota - (e.usage || 0) > n + MARGINE; } catch (e) { return true; }
}
async function copia(id, b) {   // scritto e riletto: solo allora il brano è sul telefono
  await A.archivio.metti('files', b, id);
  const c = await A.archivio.prendi('files', id);
  if (!c || c.size !== b.size) { await A.archivio.togli('files', id).catch(() => { }); throw new Error('copia incompleta'); }
}
const pieno = e => !!e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || ''));
// 'ok' va avanti; 'pieno' e 'disco' fermano tutto
async function uno(f, R) {
  const no = perche => { R.no.push({nome: f.name, perche}); return 'ok'; };
  const x = est(f.name);
  if (!TIPI[x] && !/^audio\//.test(f.type || '')) return no('non è un brano');
  if (!f.size) return no('è vuoto');
  if (f.size > FILE_MAX) return no('supera i 200 MB');
  if (!await posto(f.size)) return 'pieno';
  let m;
  try { m = await dati(f); } catch (e) { no('il disco non lo fa leggere'); return 'disco'; }
  const b = f.slice(0, f.size, TIPI[x] || f.type);
  const p = await provaAudio(b);
  if (!p.ok) return no('questo telefono non lo sa suonare');
  const cat = nelCatalogo(f, m, p.durata), id = cat ? cat.id : 'd' + hash([f.name, f.size, m.title, m.artist, m.album].join('|'));
  const D = A.scarica && A.scarica.D;
  if (cat ? A.lib.sulTelefono(id) && !(D && D.daCloud.has(id)) : T().has(id) && A.lib.saved.has(id)) { R.gia++; return 'ok'; }
  try { await copia(id, b); } catch (e) {
    if (pieno(e)) return 'pieno';
    no('la copia non è riuscita'); return 'disco';
  }
  if (cat) {
    if (D && A.scarica.dalDisco) A.scarica.dalDisco(id);
    A.lib.saved.add(id); R.agganciati++;
    return 'ok';
  }
  let cover = null;
  if (m.cop) {   // la stessa copertina per tutto l'album si salva una volta sola
    cover = 'd' + hash(m.cop.byte);
    try { if (!await A.archivio.prendi('covers', cover)) await A.archivio.metti('covers', {key: cover, blob: new G.Blob([m.cop.byte], {type: m.cop.tipo})}); } catch (e) { cover = null; }
  }
  delete m.cop;
  const t = Object.assign({fav: false, plays: 0, last: 0}, T().get(id) || A.lib.GONE.get(id) || {}, m, {id, src: 'disco|' + f.name, duration: p.durata, added: Date.now(), size: f.size, cover});
  try { await A.archivio.metti('meta', t); } catch (e) {
    await A.archivio.togli('files', id).catch(() => { });
    if (pieno(e)) return 'pieno';
    return no('la copia non è riuscita');
  }
  T().set(id, t); A.lib.GONE.delete(id); A.lib.saved.add(id); R.nuovi++;
  return 'ok';
}

let blocco = null;   // lo schermo resta acceso mentre si copia: iOS ferma le app a schermo spento
async function sveglio(on) {
  try {
    if (on && !blocco && G.navigator.wakeLock && !G.document.hidden) blocco = await G.navigator.wakeLock.request('screen');
    else if (!on && blocco) { const b = blocco; blocco = null; await b.release(); }
  } catch (e) { blocco = null; }
}
async function aggiungi(lista) {   // lista: i File scelti. Altri scelti mentre copia si accodano
  const l = Array.from(lista || []);
  if (!l.length) return null;
  if (!A.archivio.pronto()) { if (A.toast) A.toast('L\'archivio del telefono non è pronto: riprova tra poco'); return null; }
  S.coda = S.coda.concat(l); S.tot += l.length;
  if (S.gira) { A.emetti('disco'); return null; }
  const R = vuoto();
  S.gira = true; S.fermo = false; S.fatti = 0; S.tot = S.coda.length; S.esito = null; S.perche = '';
  A.archivio.persistente(); sveglio(true);
  let falliti = 0, daMostrare = 0;
  try {
    while (S.coda.length && !S.fermo) {
      const f = S.coda[0];
      S.ora = f.name; A.emetti('disco');
      const prima = R.nuovi + R.agganciati;
      let r;
      try { r = await uno(f, R); } catch (e) {
        A.diario('errore: dal disco', {m: String(e && e.message || e).slice(0, 200)});
        R.no.push({nome: f.name, perche: 'qualcosa è andato storto'}); r = 'disco';
      }
      if (r === 'pieno') { S.perche = 'pieno'; break; }
      S.coda.shift(); S.fatti++;
      falliti = r === 'disco' ? falliti + 1 : 0;
      if (falliti >= FALLITI_MAX) { S.perche = 'disco'; break; }
      daMostrare += R.nuovi + R.agganciati - prima;
      if (daMostrare >= 25) { daMostrare = 0; A.lib.cambiata(); }
    }
  } finally {
    if (S.fermo) S.perche = 'fermato';
    R.restano = S.coda.length; R.perche = S.perche;
    S.coda = []; S.gira = false; S.ora = ''; S.esito = R; S.tot = 0;
    sveglio(false);
    A.lib.cambiata(); A.emetti('disco');
    A.diario('dal disco', {nuovi: R.nuovi, agganciati: R.agganciati, gia: R.gia, no: R.no.length, restano: R.restano, perche: R.perche});
  }
  return R;
}
async function elimina(id) {   // un brano proprio del telefono: qui è l'unica copia dell'app (l'originale resta sul disco)
  const t = T().get(id);
  if (!t || t.remote) return false;
  if (A.condivisi) A.condivisi.tolto(id);   // esce anche dall'elenco condiviso: dagli altri dispositivi
  await A.archivio.togli('files', id);
  await A.archivio.togli('meta', id).catch(() => { });
  T().delete(id); A.lib.saved.delete(id);
  if (t.cover && !Array.from(T().values()).some(x => x.cover === t.cover)) A.archivio.togli('covers', t.cover).catch(() => { });
  A.lib.cambiata();
  return true;
}

A.disco = {aggiungi, elimina, dati, dalNome, accetta: 'audio/*,' + Object.keys(TIPI).map(x => '.' + x).join(','),
  ferma: () => { S.fermo = true; },
  stato: () => ({gira: S.gira, ora: S.ora, tot: S.tot, fatti: S.fatti, esito: S.esito})};
})(window);
