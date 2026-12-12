/* Atlante Musica – la dissolvenza tra i brani, scritta dentro l'MP3 (vedi PROGETTO.md, «La dissolvenza»).
   Ogni granulo di un MP3 (Layer III, 576 campioni) ha un «guadagno globale» di 8 bit: abbassarlo di 1 abbassa quel
   pezzetto di suono di 1,5 dB, senza decodificare niente e senza cambiare la lunghezza di un solo byte (come fa
   mp3gain). Così la dissolvenza in uscita si scrive nella coda del brano che finisce e quella in entrata nella testa
   di quello che comincia: i due lettori suonano a volume pieno, senza Web Audio (che su iPhone in secondo piano si
   ferma), senza volume (che su iPhone non si può cambiare), senza allineare niente. Si leggono solo la testa e la coda
   del file (meno di 2 MB); il nuovo file è il vecchio con due pezzetti cambiati (Blob fatto di fette del vecchio).
   Non sa niente del motore: dato un file e un piano {entrata: s, uscita: s} dà i pezzi da cui fare il Blob. */
(function (G) {
'use strict';

const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR = [[11025, 12000, 8000], null, [22050, 24000, 16000], [44100, 48000, 32000]];
const SILENZIO_MAX = 20;    // una coda muta più lunga di così non si salta (traccia nascosta, pausa voluta…)
const SOTTO = 36;           // muto = 36 passi (54 dB) sotto il livello forte della coda
const BYTE_S = 40000;       // 320 kbit/s, il massimo di un MP3: i byte di un secondo
const MARGINE = 65536;

const ascii = (b, i, s) => { if (i < 0 || i + s.length > b.length) return false; for (let k = 0; k < s.length; k++) if (b[i + k] !== s.charCodeAt(k)) return false; return true; };
// finito l'audio: ID3v1, APE, Lyrics3, ID3v2 in coda
const etichetta = (b, i) => ascii(b, i, 'TAG') || ascii(b, i, 'APETAGEX') || ascii(b, i, 'LYRICSBEGIN') || ascii(b, i, 'ID3') || ascii(b, i, '3DI');

// l'intestazione del fotogramma che comincia in b[i] (MPEG 1, 2 o 2.5, Layer III), o null
function testa(b, i) {
  if (i < 0 || i + 4 > b.length || b[i] !== 0xFF || (b[i + 1] & 0xE0) !== 0xE0) return null;
  const v = (b[i + 1] >> 3) & 3, lay = (b[i + 1] >> 1) & 3, bi = b[i + 2] >> 4, si = (b[i + 2] >> 2) & 3;
  if (v === 1 || lay !== 1 || bi === 0 || bi === 15 || si === 3 || (b[i + 3] & 3) === 2) return null;
  const m1 = v === 3, sr = SR[v][si], br = (m1 ? BR1 : BR2)[bi] * 1000, mono = (b[i + 3] >> 6) === 3;
  const crc = !(b[i + 1] & 1), side = m1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  const lung = Math.floor((m1 ? 144 : 72) * br / sr) + ((b[i + 2] >> 1) & 1);
  if (lung < 4 + (crc ? 2 : 0) + side) return null;
  return {m1, sr, br, mono, crc, side, lung, nch: mono ? 1 : 2, ng: m1 ? 2 : 1, spf: m1 ? 1152 : 576,
    firma: v * 8 + si * 2 + (mono ? 1 : 0)};
}

// da qui in avanti ci sono fotogrammi veri: cinque di fila uguali, o fino alla fine di quel che si è letto
function catena(b, i, firma) {
  for (let k = 0; k < 5; k++) {
    if (i + 4 > b.length || (k > 0 && etichetta(b, i))) return true;
    const h = testa(b, i);
    if (!h || h.firma !== firma) return false;
    i += h.lung;
  }
  return true;
}

// i fotogrammi interi di b: [{at, h, primo}]; «primo» = trovato cercando (il primo di una catena: potrebbe essere
// un falso), tranne il fotogramma in b[0] quando b comincia dove comincia l'audio
function fotogrammi(b, daZero) {
  const out = [];
  let i = 0, firma = -1;
  while (i + 4 <= b.length) {
    const h = testa(b, i);
    if (h && firma >= 0 && h.firma === firma) {
      if (i + h.lung > b.length) break;                    // l'ultimo, tagliato: non si tocca
      out.push({at: i, h, primo: false}); i += h.lung; continue;
    }
    if (firma >= 0 && etichetta(b, i)) break;
    if (h && catena(b, i, h.firma)) {
      if (i + h.lung > b.length) break;
      out.push({at: i, h, primo: !(daZero && i === 0)}); firma = h.firma; i += h.lung; continue;
    }
    firma = -1; i++;
  }
  return out;
}

// il fotogramma «Xing»/«Info»/«VBRI» in testa: non è musica, non si tocca (e non si conta nel tempo). Con il CRC
// LAME lo scrive comunque subito dopo le informazioni laterali contate senza CRC: si guarda in tutti e due i posti.
const info = (b, f) => {
  const o = f.at + 4 + f.h.side;
  return ascii(b, o, 'Xing') || ascii(b, o, 'Info') || ascii(b, o + 2, 'Xing') || ascii(b, o + 2, 'Info') || ascii(b, f.at + 36, 'VBRI');
};

function bit(b, i, off, n) { let v = 0; for (let k = 0; k < n; k++) { const p = off + k; v = v * 2 + ((b[i + (p >> 3)] >> (7 - (p & 7))) & 1); } return v; }
function scriviBit(b, i, off, n, v) {
  for (let k = 0; k < n; k++) { const p = off + k, m = 1 << (7 - (p & 7)), j = i + (p >> 3); if ((v >> (n - 1 - k)) & 1) b[j] |= m; else b[j] &= ~m; }
}
// dove comincia (in bit, dall'inizio delle informazioni laterali) il granulo g del canale c: part2_3_length (12 bit),
// big_values (9), global_gain (8)…
function granulo(h, g, c) {
  const base = h.m1 ? 9 + (h.mono ? 5 : 3) + 4 * h.nch : 8 + (h.mono ? 1 : 2);
  return base + (g * h.nch + c) * (h.m1 ? 59 : 63);
}
// CRC-16 dell'MPEG (0x8005, da 0xFFFF): copre i byte 2-3 dell'intestazione e le informazioni laterali
function crc16(b, i, n, c) {
  for (let k = 0; k < n; k++) { c ^= b[i + k] << 8; for (let j = 0; j < 8; j++) c = c & 0x8000 ? ((c << 1) ^ 0x8005) & 0xFFFF : (c << 1) & 0xFFFF; }
  return c;
}
const crcDi = (b, f) => crc16(b, f.at + 6, f.h.side, crc16(b, f.at + 2, 2, 0xFFFF));
const crcBuono = (b, f) => !f.h.crc || ((b[f.at + 4] << 8) | b[f.at + 5]) === crcDi(b, f);

// quanto è forte il fotogramma: il guadagno globale più alto tra i granuli che hanno suono (0 = muto). Senza «big
// values» un granulo è al più un fruscio di ±1 (alcuni codificatori riempiono il silenzio di bit di riempimento).
function forza(b, f) {
  const h = f.h, s = f.at + 4 + (h.crc ? 2 : 0);
  let m = 0;
  for (let g = 0; g < h.ng; g++) for (let c = 0; c < h.nch; c++) {
    const o = granulo(h, g, c);
    if (bit(b, s, o, 12) > 0 && bit(b, s, o + 12, 9) > 0) m = Math.max(m, bit(b, s, o + 21, 8));
  }
  return m;
}
// passi da togliere al guadagno per moltiplicare il suono per x (≤ 0,001 = tutto giù: zero)
const passi = x => (x >= 1 ? 0 : x <= 0.001 ? 255 : Math.round(-4 * Math.log2(x)));

// abbassa i granuli del fotogramma f (in b) per il fattore fatt(g); false se il fotogramma è da lasciare com'è
function abbassa(b, f, fatt) {
  const h = f.h, s = f.at + 4 + (h.crc ? 2 : 0);
  if (!crcBuono(b, f)) return false;
  let cambiato = false;
  for (let g = 0; g < h.ng; g++) {
    const giu = passi(fatt(g));
    if (!giu) continue;
    for (let c = 0; c < h.nch; c++) {
      const o = granulo(h, g, c);
      if (!bit(b, s, o, 12)) continue;
      scriviBit(b, s, o + 21, 8, Math.max(0, bit(b, s, o + 21, 8) - giu));
      cambiato = true;
    }
  }
  if (cambiato && h.crc) { const c = crcDi(b, f); b[f.at + 4] = c >> 8; b[f.at + 5] = c & 255; }
  return cambiato;
}

const durata = f => f.h.spf / f.h.sr;
const GRANULO = f => 576 / f.h.sr;

// la dissolvenza in entrata nella testa (b comincia dove comincia l'audio): {a, dati} o null
function entra(b, X) {
  const fr = fotogrammi(b, true);
  if (fr.length && info(b, fr[0])) fr.shift();
  if (!fr.length || fr[0].primo) return null;
  let t = 0, k1 = -1;
  for (let k = 0; k < fr.length; k++) {
    if (t < X) { if (fr[k].primo) return null; k1 = k; }
    t += durata(fr[k]);
  }
  if (t < X + 0.5 || k1 < 0) return null;
  const a = fr[0].at, c = b.slice(a, fr[k1].at + fr[k1].h.lung);
  t = 0;
  for (let k = 0; k <= k1; k++) {
    const f = fr[k], t0 = t;
    abbassa(c, {at: f.at - a, h: f.h}, g => { const tc = t0 + (g + 0.5) * GRANULO(f); return tc >= X ? 1 : Math.sin(Math.PI / 2 * tc / X); });
    t += durata(f);
  }
  return {a, dati: c};
}

// la dissolvenza in uscita nella coda (b finisce dove finisce il file): {uscita: {da, fine}, a, dati} o null.
// fine = i secondi muti in fondo (≤ 20), da = fine + X: la dissolvenza va da «da» a «fine» secondi dalla fine.
function esci(b, X) {
  const fr = fotogrammi(b, false), n = fr.length;
  if (n < 10) return null;
  const dopo = new Array(n);
  let t = 0;
  for (let k = n - 1; k >= 0; k--) { dopo[k] = t; t += durata(fr[k]); }
  const fz = fr.map(f => forza(b, f)), vivi = fz.filter(x => x > 0).sort((x, y) => x - y);
  let fine = 0;
  if (vivi.length) {
    const soglia = vivi[Math.floor(vivi.length * 0.9)] - SOTTO;
    let k = n - 1;
    while (k >= 0 && fz[k] < soglia) k--;
    fine = k < 0 || dopo[k] > SILENZIO_MAX ? 0 : dopo[k];
  }
  const da = fine + X;
  if (t < da + 0.5) return null;
  let k0 = -1, k1 = -1;
  for (let k = 0; k < n; k++) if (dopo[k] + durata(fr[k]) > fine && dopo[k] < da) { if (k0 < 0) k0 = k; k1 = k; }
  if (k0 < 0) return null;
  for (let k = k0; k <= k1; k++) if (fr[k].primo) return null;
  const a = fr[k0].at, c = b.slice(a, fr[k1].at + fr[k1].h.lung);
  for (let k = k0; k <= k1; k++) {
    const f = fr[k];
    abbassa(c, {at: f.at - a, h: f.h}, g => {
      const tc = dopo[k] + durata(f) - (g + 0.5) * GRANULO(f);     // il centro del granulo, in secondi dalla fine
      return tc >= da || tc <= fine ? 1 : Math.cos(Math.PI / 2 * (da - tc) / X);
    });
  }
  return {uscita: {da, fine}, a, dati: c};
}

// cosa leggere del file: t = i primi 10 byte (per saltare l'etichetta ID3v2)
function regioni(size, t, piano) {
  let ini = 0;
  if (t && t.length >= 10 && ascii(t, 0, 'ID3')) ini = 10 + (t[5] & 0x10 ? 10 : 0) + ((t[6] & 127) << 21 | (t[7] & 127) << 14 | (t[8] & 127) << 7 | (t[9] & 127));
  if (!(size > ini + 1024)) return null;
  const r = [], X1 = piano.entrata || 0, X2 = piano.uscita || 0;
  if (X1) r.push({a: ini, n: Math.min(size - ini, Math.ceil(X1 * BYTE_S) + MARGINE), testa: true});
  if (X2) { const n = Math.min(size - ini, Math.ceil((SILENZIO_MAX + X2 + 1) * BYTE_S) + MARGINE); r.push({a: size - n, n, coda: true}); }
  if (!r.length) return null;
  if (r.length === 2 && r[0].a + r[0].n >= r[1].a) return [{a: ini, n: size - ini, testa: true, coda: true}];
  return r;
}

// i pezzi del file nuovo: [{da, a}] = fette del file vecchio, [{dati}] = byte cambiati
function pezzi(size, tratti) {
  const out = [];
  let p = 0;
  tratti.slice().sort((x, y) => x.a - y.a).forEach(t => { if (t.a > p) out.push({da: p, a: t.a}); out.push({dati: t.dati}); p = t.a + t.dati.length; });
  if (p < size) out.push({da: p, a: size});
  return out;
}

// i conti, con i byte già letti: {pezzi, puliti, uscita, entrata} o null («puliti» = senza la dissolvenza in entrata)
function cuoci(size, reg, bufs, piano) {
  let su = null, giu = null;
  reg.forEach((r, k) => {
    const b = bufs[k];
    if (!b || b.length !== r.n) throw new Error('lettura corta');
    if (r.testa && piano.entrata) { const e = entra(b, piano.entrata); if (e) su = {a: r.a + e.a, dati: e.dati}; }
    if (r.coda && piano.uscita) { const u = esci(b, piano.uscita); if (u) giu = {a: r.a + u.a, dati: u.dati, uscita: u.uscita}; }
  });
  if (su && giu && su.a + su.dati.length > giu.a) giu = null;     // brano troppo corto per tutte e due
  if (!su && !giu) return null;
  const tr = [su, giu].filter(x => x);
  return {pezzi: pezzi(size, tr), puliti: pezzi(size, giu ? [giu] : []), uscita: giu ? giu.uscita : null, entrata: su ? piano.entrata : 0};
}

// legge n byte dal byte a del Blob → promessa di Uint8Array
const leggiBlob = (blob, a, n) => { const s = blob.slice(a, a + n); return (s.arrayBuffer ? s.arrayBuffer() : new G.Response(s).arrayBuffer()).then(x => new Uint8Array(x)); };

// tutto: file (Blob) + piano → promessa di {pezzi, puliti, uscita, entrata} o null. Mai un errore: nel dubbio null.
function prepara(file, piano, leggi) {
  leggi = leggi || leggiBlob;
  const no = () => null;
  const niente = () => (G.Promise ? G.Promise.resolve(null) : {then(ok) { return ok ? ok(null) : null; }, catch() { return this; }});
  try {
    if (!file || !piano || !(piano.entrata > 0 || piano.uscita > 0)) return niente();
    return leggi(file, 0, 10).then(t => {
      const reg = regioni(file.size, t, piano);
      if (!reg) return null;
      const fai = bufs => { try { return cuoci(file.size, reg, bufs, piano); } catch (e) { return null; } };
      return leggi(file, reg[0].a, reg[0].n).then(b0 => reg[1] ? leggi(file, reg[1].a, reg[1].n).then(b1 => fai([b0, b1])) : fai([b0]));
    }).then(x => x, no);
  } catch (e) { return niente(); }
}

// il Blob fatto dai pezzi: le fette restano sul disco, in memoria solo i byte cambiati
const blob = (file, pz) => new G.Blob(pz.map(p => (p.dati ? p.dati : file.slice(p.da, p.a))), {type: file.type || 'audio/mpeg'});

G.AtlanteDissolvenza = {prepara, blob, cuoci, regioni, pezzi, entra, esci, fotogrammi, testa, forza, info, crcDi, crcBuono, granulo, bit, passi,
  SILENZIO_MAX, SOTTO};
})(typeof window !== 'undefined' ? window : globalThis);
