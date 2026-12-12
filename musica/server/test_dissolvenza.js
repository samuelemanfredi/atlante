// Prova della dissolvenza scritta dentro gli MP3 (app/dissolvenza.js). I fotogrammi si costruiscono qui da capo secondo
// lo standard (ISO 11172-3 e 13818-3: intestazione, informazioni laterali campo per campo, CRC calcolato bit per bit),
// senza usare il modulo; in fondo due MP3 veri fatti con LAME con il controllo d'errore (CRC).
// Gira in JavaScriptCore sul Mac: osascript -l JavaScript test_dissolvenza.js <cartella app>  →  «OK …» o «PROVA FALLITA: …»
ObjC.import('Foundation');

function leggi(p) {
  const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
  if (!s || (s.isNil && s.isNil())) throw new Error('file mancante: ' + p);
  return s.js;
}

// numeri a caso, ma sempre gli stessi
function caso(seme) { let s = (seme >>> 0) || 1; return n => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s >>> 8) % n; }; }

const SR = {3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000]};
const BR = {1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]};

// CRC-16 dello standard, bit per bit con il registro a scorrimento: bit 16-31 dell'intestazione + informazioni laterali
function crcStandard(b, at, side) {
  const bits = [];
  for (let i = at + 2; i < at + 4; i++) for (let k = 7; k >= 0; k--) bits.push((b[i] >> k) & 1);
  for (let i = at + 6; i < at + 6 + side; i++) for (let k = 7; k >= 0; k--) bits.push((b[i] >> k) & 1);
  let c = 0xFFFF;
  for (const x of bits) { const alto = (c >> 15) & 1; c = (c << 1) & 0xFFFF; if (alto ^ x) c ^= 0x8005; }
  return c;
}

// le informazioni laterali campo per campo (per sapere dove sta ogni global_gain senza chiederlo al modulo)
function campi(m1, mono) {
  const nch = mono ? 1 : 2, out = [];
  out.push(['mdb', m1 ? 9 : 8], ['priv', m1 ? (mono ? 5 : 3) : (mono ? 1 : 2)]);
  if (m1) for (let c = 0; c < nch; c++) out.push(['scfsi', 4]);
  for (let g = 0; g < (m1 ? 2 : 1); g++) for (let c = 0; c < nch; c++) {
    out.push(['p23', 12, g, c], ['bv', 9, g, c], ['gg', 8, g, c], ['sfc', m1 ? 4 : 9], ['wsf', 1], ['blocchi', 22], ['code', m1 ? 3 : 2]);
  }
  return out;
}
// le posizioni (in bit dall'inizio delle informazioni laterali) di p23 e gg di ogni granulo/canale
function posizioni(m1, mono) {
  let p = 0;
  const out = [];
  campi(m1, mono).forEach(([nome, n, g, c]) => { if (nome === 'p23') out.push({g, c, p23: p, gg: p + 21}); p += n; });
  return {gr: out, side: p / 8};
}
function bitDa(b, i, off, n) { let v = 0; for (let k = 0; k < n; k++) { const p = off + k; v = v * 2 + ((b[i + (p >> 3)] >> (7 - (p & 7))) & 1); } return v; }

// un fotogramma Layer III. o = {v: 3|2|0, si, bi, mono, crc, pad, gr(g, c) → {p23, bv, gg}, rnd, info: 'Info'|'Xing'}
function fotogramma(o) {
  const m1 = o.v === 3, sr = SR[o.v][o.si], br = BR[m1 ? 1 : 2][o.bi] * 1000, rnd = o.rnd;
  const lung = Math.floor((m1 ? 144 : 72) * br / sr) + (o.pad ? 1 : 0);
  const b = new Uint8Array(lung);
  b[0] = 0xFF; b[1] = 0xE0 | (o.v << 3) | (1 << 1) | (o.crc ? 0 : 1);
  b[2] = (o.bi << 4) | (o.si << 2) | ((o.pad ? 1 : 0) << 1) | rnd(2);
  b[3] = ((o.mono ? 3 : rnd(3)) << 6) | (rnd(4) << 4) | (rnd(4) << 2);
  const bits = [], metti = (v, n) => { for (let k = n - 1; k >= 0; k--) bits.push(Math.floor(v / Math.pow(2, k)) & 1); };
  campi(m1, o.mono).forEach(([nome, n, g, c]) => {
    if (o.info) return metti(0, n);
    const x = g == null ? null : o.gr(g, c);
    metti(nome === 'p23' ? x.p23 : nome === 'bv' ? x.bv : nome === 'gg' ? x.gg : rnd(Math.pow(2, Math.min(n, 16))), n);
  });
  const side = bits.length / 8, s0 = 4 + (o.crc ? 2 : 0);
  if (o.info) {
    const t = o.info, at = 4 + side;     // come LAME: subito dopo le informazioni laterali, CRC o no
    for (let k = 0; k < 4; k++) b[at + k] = t.charCodeAt(k);
  } else {
    for (let i = s0 + side; i < lung; i++) b[i] = rnd(256);
    // dentro i dati: falsi inizi di fotogramma, uguali a quello vero
    for (let i = s0 + side + rnd(40); i + 4 < lung; i += 23 + rnd(60)) for (let k = 0; k < 4; k++) b[i + k] = b[k];
  }
  for (let k = 0; k < bits.length; k++) if (bits[k]) b[s0 + (k >> 3)] |= 1 << (7 - (k & 7));
  if (o.crc) { const c = crcStandard(b, 0, side); b[4] = c >> 8; b[5] = c & 255; }
  return b;
}
function unisci(l) { const n = l.reduce((s, x) => s + x.length, 0), out = new Uint8Array(n); let p = 0; l.forEach(x => { out.set(x, p); p += x.length; }); return out; }

// un flusso di n fotogrammi: voce(k, g, c) → {p23, bv, gg}. → {b, fot: [{at, lung}], d (secondi a fotogramma), gran}
function flusso(n, o, voce, inizio) {
  const rnd = caso(o.seme || 7), parti = inizio ? [inizio] : [], fot = [];
  let at = inizio ? inizio.length : 0;
  if (o.conInfo) { const f = fotogramma(Object.assign({}, o, {rnd, pad: 0, info: o.conInfo})); parti.push(f); fot.push({at, lung: f.length, info: true}); at += f.length; }
  for (let k = 0; k < n; k++) {
    const kk = k;
    const f = fotogramma(Object.assign({}, o, {rnd, pad: o.pad ? rnd(2) : 0, gr: (g, c) => voce(kk, g, c)}));
    parti.push(f); fot.push({at, lung: f.length}); at += f.length;
  }
  const m1 = o.v === 3, sr = SR[o.v][o.si];
  return {b: unisci(parti), fot, d: (m1 ? 1152 : 576) / sr, gran: 576 / sr, m1, mono: !!o.mono, crc: !!o.crc};
}

const passi = x => (x >= 1 ? 0 : x <= 0.001 ? 255 : Math.round(-4 * Math.log(x) / Math.LN2));

// confronto tra il flusso originale e quello cotto: fuori dai global_gain e dal CRC tutto uguale bit per bit, ogni
// global_gain come dice atteso(k, g, c, gg, p23) (al più un passo di scarto, per i conti in virgola mobile, nello 0,5%
// dei granuli), il CRC giusto. → {cambiati, granuli}
function confronta(F, cotto, base, atteso, nome) {
  const P = posizioni(F.m1, F.mono), orig = F.b;
  const a = orig.slice(base, base + cotto.length), z = cotto.slice();
  let cambiati = 0, granuli = 0, scarti = 0;
  F.fot.forEach((f, k) => {
    if (f.at < base || f.at + f.lung > base + cotto.length) return;
    const at = f.at - base, s = at + 4 + (F.crc ? 2 : 0);
    if (F.crc) {
      if (((z[at + 4] << 8) | z[at + 5]) !== crcStandard(z, at, P.side)) throw new Error(nome + ': CRC sbagliato nel fotogramma ' + k);
      a[at + 4] = a[at + 5] = z[at + 4] = z[at + 5] = 0;
    }
    if (f.info) return;
    P.gr.forEach(x => {
      const vecchio = bitDa(a, s, x.gg, 8), nuovo = bitDa(z, s, x.gg, 8), p23 = bitDa(a, s, x.p23, 12);
      const giusto = atteso(k - (F.fot[0].info ? 1 : 0), x.g, x.c, vecchio, p23);
      granuli++;
      if (nuovo !== vecchio) cambiati++;
      if (nuovo !== giusto) {
        scarti++;
        if (Math.abs(nuovo - giusto) > 1) throw new Error(nome + ': fotogramma ' + k + ' granulo ' + x.g + '/' + x.c + ': guadagno ' + nuovo + ', doveva essere ' + giusto + ' (era ' + vecchio + ')');
      }
      for (let q = 0; q < 8; q++) { const p = x.gg + q, m = ~(1 << (7 - (p & 7))); a[s + (p >> 3)] &= m; z[s + (p >> 3)] &= m; }
    });
  });
  if (scarti > Math.max(1, granuli * 0.005)) throw new Error(nome + ': ' + scarti + ' guadagni di un passo fuori su ' + granuli);
  for (let i = 0; i < a.length; i++) if (a[i] !== z[i]) throw new Error(nome + ': cambiato il byte ' + (base + i) + ' fuori dai guadagni e dal CRC');
  return {cambiati, granuli};
}
// la dissolvenza attesa in uscita (n fotogrammi musicali, gli ultimi «muti» senza suono) e in entrata
const inUscita = (F, n, fine, X) => (k, g, c, gg, p23) => {
  if (!p23) return gg;
  const tc = (n - k) * F.d - (g + 0.5) * F.gran, da = fine + X;
  return tc >= da || tc <= fine ? gg : Math.max(0, gg - passi(Math.cos(Math.PI / 2 * (da - tc) / X)));
};
const inEntrata = (F, X) => (k, g, c, gg, p23) => {
  if (!p23) return gg;
  const tc = k * F.d + (g + 0.5) * F.gran;
  return tc >= X ? gg : Math.max(0, gg - passi(Math.sin(Math.PI / 2 * tc / X)));
};

// promesse finte che si risolvono subito: tutto il giro di prepara() senza aspettare niente
const subito = v => ({then(ok) { try { const r = ok ? ok(v) : v; return r && r.then ? r : subito(r); } catch (e) { return fallita(e); } }, catch() { return this; }});
const fallita = e => ({then(ok, ko) { if (!ko) return fallita(e); try { const r = ko(e); return r && r.then ? r : subito(r); } catch (x) { return fallita(x); } }, catch(ko) { return this.then(null, ko); }});
const fileFinto = b => ({size: b.length, type: 'audio/mpeg', b});
const leggiFinto = (f, a, n) => subito(f.b.slice(a, a + n));
function ricomponi(f, pz) { return unisci(pz.map(p => (p.dati ? p.dati : f.b.slice(p.da, p.a)))); }

function b64(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', out = [];
  let v = 0, n = 0;
  for (let i = 0; i < s.length; i++) { const x = A.indexOf(s[i]); if (x < 0) continue; v = ((v << 6) | x) & 0xFFFFFF; n += 6; if (n >= 8) { n -= 8; out.push((v >> n) & 255); } }
  return new Uint8Array(out);
}

function run(argv) {
  const dir = String(argv[0] || '../app').replace(/\/$/, '');
  const G = {Uint8Array, Math};
  new Function('window', 'globalThis', leggi(dir + '/dissolvenza.js'))(G, G);
  const D = G.AtlanteDissolvenza;
  if (!D || !D.prepara) return 'PROVA FALLITA: dissolvenza.js non espone AtlanteDissolvenza.prepara';
  const prove = [];
  const ok = (c, msg) => { if (!c) throw new Error(msg); };
  function prova(nome, f) { prove.push([nome, f]); }
  const FORTE = () => ({p23: 1500, bv: 200, gg: 170});
  const FORMATI = [
    {nome: 'MPEG 1 stereo', v: 3, si: 0, bi: 9}, {nome: 'MPEG 1 mono con CRC', v: 3, si: 1, bi: 5, mono: true, crc: true},
    {nome: 'MPEG 1 stereo con CRC', v: 3, si: 2, bi: 14, crc: true}, {nome: 'MPEG 2 stereo', v: 2, si: 0, bi: 8},
    {nome: 'MPEG 2 mono con CRC', v: 2, si: 2, bi: 3, mono: true, crc: true}, {nome: 'MPEG 2.5 stereo con CRC', v: 0, si: 1, bi: 4, crc: true},
    {nome: 'MPEG 2.5 mono', v: 0, si: 2, bi: 1, mono: true}];

  prova('intestazioni: MPEG 1, 2 e 2.5, mono e stereo, con e senza CRC; le altre no', () => {
    const rnd = caso(3);
    FORMATI.forEach(o => [0, 1].forEach(pad => {
      const b = fotogramma(Object.assign({}, o, {rnd, pad, gr: FORTE})), h = D.testa(b, 0), m1 = o.v === 3;
      ok(h, o.nome + ': intestazione non riconosciuta');
      ok(h.lung === b.length, o.nome + ': lunghezza ' + h.lung + ' invece di ' + b.length);
      ok(h.sr === SR[o.v][o.si] && h.spf === (m1 ? 1152 : 576) && h.nch === (o.mono ? 1 : 2) && h.crc === !!o.crc, o.nome + ': ' + JSON.stringify(h));
      ok(h.side === posizioni(m1, o.mono).side, o.nome + ': informazioni laterali di ' + h.side + ' byte');
    }));
    const b = fotogramma({v: 3, si: 0, bi: 9, rnd, gr: FORTE});
    const prova1 = (i, x, cosa) => { const c = b.slice(); c[i] = x; ok(!D.testa(c, 0), 'accettata un\'intestazione con ' + cosa); };
    prova1(1, (b[1] & ~6) | (2 << 1), 'Layer II');
    prova1(1, (b[1] & ~6) | (3 << 1), 'Layer I');
    prova1(1, (b[1] & ~0x18) | (1 << 3), 'la versione riservata');
    prova1(2, b[2] & 0x0F, 'il bitrate libero');
    prova1(2, (b[2] & 0x0F) | 0xF0, 'il bitrate 15');
    prova1(2, b[2] | 0x0C, 'la frequenza riservata');
    prova1(3, (b[3] & ~3) | 2, 'l\'enfasi riservata');
    prova1(0, 0xFE, 'una sincronia sbagliata');
  });

  prova('il guadagno di ogni granulo sta dove dice lo standard (per tutti i formati)', () => {
    const rnd = caso(5);
    FORMATI.forEach(o => {
      const b = fotogramma(Object.assign({}, o, {rnd, gr: (g, c) => ({p23: 1000 + 10 * g + c, bv: 100 + 10 * g + c, gg: 150 + 10 * g + c})}));
      const h = D.testa(b, 0), s = 4 + (o.crc ? 2 : 0);
      for (let g = 0; g < h.ng; g++) for (let c = 0; c < h.nch; c++) {
        const p = D.granulo(h, g, c);
        ok(D.bit(b, s, p, 12) === 1000 + 10 * g + c && D.bit(b, s, p + 12, 9) === 100 + 10 * g + c && D.bit(b, s, p + 21, 8) === 150 + 10 * g + c,
          o.nome + ': granulo ' + g + '/' + c + ' letto nel posto sbagliato');
      }
    });
  });

  prova('CRC: lo stesso dello standard; un bit cambiato lo rompe', () => {
    const rnd = caso(9);
    FORMATI.filter(o => o.crc).forEach(o => {
      const b = fotogramma(Object.assign({}, o, {rnd, gr: FORTE})), f = {at: 0, h: D.testa(b, 0)};
      ok(D.crcDi(b, f) === crcStandard(b, 0, f.h.side) && D.crcBuono(b, f), o.nome + ': CRC diverso dallo standard');
      b[10] ^= 4;
      ok(!D.crcBuono(b, f), o.nome + ': un bit cambiato e il CRC torna lo stesso');
    });
  });

  prova('fotogrammi: dentro i dati falsi inizi a ogni passo, spazzatura prima, ID3v1 e un fotogramma tagliato in fondo', () => {
    const rnd = caso(11), sporco = new Uint8Array(3000);
    for (let i = 0; i < sporco.length; i++) sporco[i] = [0xFF, 0xFB, 0x90, 0x64, 0xE2, 0x00, rnd(256)][rnd(7)];
    const F = flusso(300, {v: 3, si: 0, bi: 9, pad: true}, FORTE, sporco), v1 = new Uint8Array(128);
    v1.set([84, 65, 71]); v1[127] = 255;
    v1.set([0xFF, 0xFB, 0x10, 0x00], 24);      // nell'ID3v1 un falso fotogramma (32 kbit/s, 104 byte) che arriva giusto alla fine
    const veri = new Set(F.fot.map(f => f.at));
    const tutto = unisci([F.b, v1]), fr = D.fotogrammi(tutto, false);
    ok(fr.length === 300 && fr.every(f => veri.has(f.at)), 'trovati ' + fr.length + ' fotogrammi su 300, falsi: ' + fr.filter(f => !veri.has(f.at)).length);
    ok(fr[0].primo && fr.slice(1).every(f => !f.primo), 'solo il primo trovato cercando è da confermare');
    // la coda di un file letta da metà di un fotogramma, e un fotogramma tagliato in fondo
    for (let taglio = 1; taglio < 900; taglio += 97) {
      const base = F.fot[100].at + taglio, fine = F.b.length - 50, pezzo = F.b.slice(base, fine), g = D.fotogrammi(pezzo, false);
      const interi = F.fot.filter(f => f.at >= base && f.at + f.lung <= fine).length;
      ok(g.every(f => veri.has(f.at + base)), 'taglio ' + taglio + ': un fotogramma falso');
      ok(g.length === interi, 'taglio ' + taglio + ': ' + g.length + ' fotogrammi invece di ' + interi);
      ok(g[g.length - 1].at + base === F.fot[298].at, 'taglio ' + taglio + ': preso anche l\'ultimo fotogramma tagliato');
    }
  });

  prova('in uscita: silenzio finale trovato, guadagni a coseno, tutto il resto uguale bit per bit (ogni formato)', () => {
    FORMATI.forEach((o, i) => {
      const F0 = flusso(10, o, FORTE), d = F0.d, n = Math.ceil(40 / d), muti = Math.round(3 / d);
      const F = flusso(n, Object.assign({seme: 20 + i, pad: true}, o), k => (k < n - muti ? FORTE() : {p23: 0, bv: 0, gg: 210}));
      const u = D.esci(F.b, 12), fine = muti * d;
      ok(u, o.nome + ': niente dissolvenza in uscita');
      ok(Math.abs(u.uscita.fine - fine) < 1e-6 && Math.abs(u.uscita.da - fine - 12) < 1e-6, o.nome + ': ' + JSON.stringify(u.uscita) + ' invece di fine ' + fine);
      const r = confronta(F, u.dati, u.a, inUscita(F, n, fine, 12), o.nome);
      // nel primo quarto della finestra il coseno resta sopra −0,75 dB: lì niente cambia
      ok(r.cambiati > 12 / d * 0.65 * (F.m1 ? 2 : 1) * (F.mono ? 1 : 2), o.nome + ': cambiati solo ' + r.cambiati + ' guadagni');
    });
  });

  prova('in entrata: il fotogramma Info/Xing non si tocca, guadagni a seno, poi tutto uguale (ogni formato)', () => {
    FORMATI.forEach((o, i) => {
      const n = Math.ceil(20 / flusso(1, o, FORTE).d);
      const F = flusso(n, Object.assign({seme: 40 + i, conInfo: i % 2 ? 'Xing' : 'Info'}, o), FORTE);
      ok(D.info(F.b, {at: 0, h: D.testa(F.b, 0)}), o.nome + ': il fotogramma ' + (i % 2 ? 'Xing' : 'Info') + ' non è riconosciuto');
      const e = D.entra(F.b, 12);
      ok(e && e.a === F.fot[1].at, o.nome + ': la dissolvenza in entrata non parte dal primo fotogramma di musica');
      const r = confronta(F, e.dati, e.a, inEntrata(F, 12), o.nome);
      ok(r.cambiati > 0, o.nome + ': niente cambiato');
      ok(e.a + e.dati.length <= F.fot[Math.ceil(12 / F.d) + 2].at, o.nome + ': copiati più fotogrammi di quelli da cambiare');
    });
  });

  prova('silenzio di riempimento (dati senza big_values) e silenzio finale troppo lungo (> 20 s: non si salta)', () => {
    const o = {v: 3, si: 0, bi: 9}, d = 1152 / 44100, n = Math.ceil(60 / d);
    const riempito = Math.round(2 / d);
    const F = flusso(n, o, k => (k < n - riempito ? FORTE() : {p23: 3056, bv: 0, gg: 177}));
    const u = D.esci(F.b, 12);
    ok(u && Math.abs(u.uscita.fine - riempito * d) < 1e-6, 'riempimento contato come suono: ' + JSON.stringify(u && u.uscita));
    const lungo = Math.round(25 / d), F2 = flusso(n, o, k => (k < n - lungo ? FORTE() : {p23: 0, bv: 0, gg: 210}));
    const u2 = D.esci(F2.b, 12);
    ok(u2 && u2.uscita.fine === 0 && u2.uscita.da === 12, 'silenzio di 25 s saltato: ' + JSON.stringify(u2 && u2.uscita));
    // musica piano (−45 dB = 30 passi sotto) in fondo: è musica, non silenzio
    const piano = Math.round(4 / d), F3 = flusso(n, o, k => (k < n - piano ? FORTE() : {p23: 600, bv: 40, gg: 140}));
    ok(D.esci(F3.b, 12).uscita.fine === 0, 'una coda piano scambiata per silenzio');
    const F4 = flusso(n, o, k => (k < n - piano ? FORTE() : {p23: 600, bv: 40, gg: 130}));
    ok(Math.abs(D.esci(F4.b, 12).uscita.fine - piano * d) < 1e-6, 'una coda a −60 dB non presa per silenzio');
  });

  prova('fotogramma con il CRC già sbagliato: lasciato com\'è; un buco nella finestra: niente dissolvenza', () => {
    const o = {v: 3, si: 0, bi: 9, crc: true}, d = 1152 / 44100, n = Math.ceil(40 / d);
    const F = flusso(n, o, FORTE), k = n - Math.round(6 / d), at = F.fot[k].at;
    F.b[at + 5] ^= 1;
    const u = D.esci(F.b, 12), rel = at - u.a;
    ok(u, 'niente dissolvenza');
    for (let i = 0; i < F.fot[k].lung; i++) ok(u.dati[rel + i] === F.b[at + i], 'il fotogramma con il CRC sbagliato è stato cambiato');
    let dopo = 0;
    for (let i = 0; i < F.fot[k + 1].lung; i++) if (u.dati[F.fot[k + 1].at - u.a + i] !== F.b[F.fot[k + 1].at + i]) dopo++;
    ok(dopo > 0, 'il fotogramma dopo non è stato cambiato');
    const G2 = flusso(n, {v: 3, si: 0, bi: 9}, FORTE), j = G2.fot[n - Math.round(5 / d)].at;
    const rotto = unisci([G2.b.slice(0, j), new Uint8Array(333), G2.b.slice(j)]);
    ok(!D.esci(rotto, 12), 'dissolvenza scritta su un pezzo con un buco nel mezzo');
  });

  prova('regioni da leggere: ID3v2 (anche con piè di pagina), file piccoli in una lettura sola, file non MP3', () => {
    const t = [73, 68, 51, 4, 0, 0, 0, 0, 2, 1];              // ID3, dimensione 0x101 = 257 (syncsafe)
    let r = D.regioni(10000000, new Uint8Array(t), {entrata: 12, uscita: 12});
    ok(r.length === 2 && r[0].a === 267 && r[0].testa && r[0].n === 12 * 40000 + 65536, 'testa: ' + JSON.stringify(r[0]));
    ok(r[1].coda && r[1].a + r[1].n === 10000000 && r[1].n === 33 * 40000 + 65536, 'coda: ' + JSON.stringify(r[1]));
    t[5] = 0x10;
    ok(D.regioni(10000000, new Uint8Array(t), {entrata: 12})[0].a === 277, 'il piè di pagina dell\'ID3v2 non è contato');
    r = D.regioni(1500000, new Uint8Array(10), {entrata: 12, uscita: 12});
    ok(r.length === 1 && r[0].a === 0 && r[0].n === 1500000 && r[0].testa && r[0].coda, 'file piccolo: ' + JSON.stringify(r));
    ok(D.regioni(1000000, new Uint8Array(10), {uscita: 12})[0].n === 1000000 && D.regioni(1500000, new Uint8Array(10), {uscita: 12})[0].n === 33 * 40000 + 65536, 'coda più lunga del file');
    ok(!D.regioni(900, new Uint8Array(10), {uscita: 12}) && !D.regioni(10000000, new Uint8Array(10), {}), 'regioni per niente');
  });

  prova('prepara: tutto il giro (ID3v2 con copertina, Info, musica, silenzio, ID3v1) da un file lungo e da uno corto', () => {
    const rnd = caso(77), pic = new Uint8Array(40000);
    for (let i = 0; i < pic.length; i++) pic[i] = [0xFF, 0xFB, 0x90, 0x44, 0xE2, rnd(256)][rnd(6)];
    const n = pic.length + 10, id3 = unisci([new Uint8Array([73, 68, 51, 3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]), new Uint8Array(10), pic]);
    const v1 = new Uint8Array(128); v1.set([84, 65, 71]);
    const d = 1152 / 44100;
    [[150, 'lungo'], [50, 'corto']].forEach(([sec, nome]) => {
      const nf = Math.ceil(sec / d), muti = Math.round(2 / d);
      const F = flusso(nf, {v: 3, si: 0, bi: 9, pad: true, conInfo: 'Info', seme: sec}, k => (k < nf - muti ? FORTE() : {p23: 0, bv: 0, gg: 210}), id3);
      const tutto = unisci([F.b, v1]), file = fileFinto(tutto);
      let r = 'niente';
      D.prepara(file, {entrata: 12, uscita: 12}, leggiFinto).then(x => { r = x; });
      ok(r && r.entrata === 12 && r.uscita && Math.abs(r.uscita.fine - muti * d) < 1e-6, nome + ': ' + JSON.stringify(r && {e: r.entrata, u: r.uscita}));
      ok(r.pezzi.filter(p => p.dati).length === 2 && r.puliti.filter(p => p.dati).length === 1, nome + ': pezzi cambiati ' + r.pezzi.filter(p => p.dati).length);
      const nuovo = ricomponi(file, r.pezzi), pulito = ricomponi(file, r.puliti);
      ok(nuovo.length === tutto.length && pulito.length === tutto.length, nome + ': lunghezza cambiata');
      const Fc = {b: tutto, fot: F.fot, d, gran: 576 / 44100, m1: true, mono: false, crc: false};
      confronta(Fc, nuovo, 0, (k, g, c, gg, p23) => Math.min(inEntrata(F, 12)(k, g, c, gg, p23), inUscita(F, nf, muti * d, 12)(k, g, c, gg, p23)), nome);
      confronta(Fc, pulito, 0, inUscita(F, nf, muti * d, 12), nome + ' (pulito)');
      for (let i = 0; i < id3.length + F.fot[0].lung; i++) ok(nuovo[i] === tutto[i], nome + ': toccata l\'etichetta o il fotogramma Info');
      for (let i = tutto.length - 128; i < tutto.length; i++) ok(nuovo[i] === tutto[i], nome + ': toccata l\'ID3v1');
      // il piano decide cosa si scrive
      let solo = null;
      D.prepara(file, {uscita: 12}, leggiFinto).then(x => { solo = x; });
      ok(solo && solo.entrata === 0 && solo.pezzi.filter(p => p.dati).length === 1, nome + ': con il solo piano di uscita cambiata anche la testa');
    });
    // brano di 20 s: le due dissolvenze si sovrapporrebbero → solo l'entrata
    const nf = Math.ceil(20 / d), F = flusso(nf, {v: 3, si: 0, bi: 9}, FORTE);
    let r = null;
    D.prepara(fileFinto(F.b), {entrata: 12, uscita: 12}, leggiFinto).then(x => { r = x; });
    ok(r && r.entrata === 12 && !r.uscita, 'brano corto: ' + JSON.stringify(r && {e: r.entrata, u: r.uscita}));
  });

  prova('prepara: mai un errore (non MP3, lettura che fallisce o corta, piano vuoto) → null', () => {
    const m4a = new Uint8Array(500000);
    m4a.set([0, 0, 0, 32, 102, 116, 121, 112, 77, 52, 65, 32], 0);
    const prove1 = [
      ['M4A', fileFinto(m4a), leggiFinto, {entrata: 12, uscita: 12}],
      ['lettura che fallisce', fileFinto(m4a), () => fallita(new Error('disco')), {entrata: 12}],
      ['lettura corta', fileFinto(flusso(2000, {v: 3, si: 0, bi: 9}, FORTE).b), (f, a, n) => subito(f.b.slice(a, a + Math.max(0, n - 7))), {uscita: 12}],
      ['piano vuoto', fileFinto(m4a), leggiFinto, {entrata: 0, uscita: 0}],
      ['niente file', null, leggiFinto, {entrata: 12}],
      ['lettore che lancia', fileFinto(m4a), () => { throw new Error('rotto'); }, {entrata: 12}]];
    prove1.forEach(([nome, file, l, piano]) => {
      let r = 'niente', errore = null;
      try { const p = D.prepara(file, piano, l); if (p && p.then) p.then(x => { r = x; }, e => { errore = e; }); else r = p; } catch (e) { errore = e; }
      ok(!errore && r === null, nome + ': ' + (errore ? 'errore ' + errore.message : JSON.stringify(r)));
    });
  });

  prova('MP3 veri di LAME con il CRC (MPEG 1 stereo a 32 kHz, MPEG 2.5 mono a 8 kHz): fotogrammi, CRC, dissolvenze', () => {
    [[FX1, 71, true, 32000, 2], [FX2, 44, false, 8000, 1]].forEach(([s, n, m1, sr, nch], i) => {
      const b = b64(s), fr = D.fotogrammi(b, true), nome = 'MP3 vero ' + (i + 1);
      ok(fr.length === n, nome + ': ' + fr.length + ' fotogrammi invece di ' + n + ' (come conta ffprobe)');
      ok(fr.every(f => f.h.crc && f.h.m1 === m1 && f.h.sr === sr && f.h.nch === nch), nome + ': formato letto male');
      ok(fr.every(f => D.crcBuono(b, f) && crcStandard(b, f.at, f.h.side) === ((b[f.at + 4] << 8) | b[f.at + 5])), nome + ': CRC di LAME non riconosciuto');
      const F = {b, fot: fr.map(f => ({at: f.at, lung: f.h.lung})), d: fr[0].h.spf / sr, gran: 576 / sr, m1, mono: nch === 1, crc: true};
      const u = D.esci(b, 0.5);
      ok(u && Math.abs(u.uscita.fine - 0.5) < 0.12, nome + ': silenzio finale ' + JSON.stringify(u && u.uscita));
      const r = confronta(F, u.dati, u.a, inUscita(F, n, u.uscita.fine, 0.5), nome + ' in uscita');
      const e = D.entra(b, 0.5), r2 = confronta(F, e.dati, e.a, inEntrata(F, 0.5), nome + ' in entrata');
      ok(r.cambiati > 0 && r2.cambiati > 0, nome + ': niente cambiato');
    });
  });

  const risultati = [];
  for (const [nome, f] of prove) {
    try { f(); risultati.push(nome); } catch (e) { return 'PROVA FALLITA: «' + nome + '»: ' + (e && e.message); }
  }
  return 'OK ' + risultati.length + ' prove della dissolvenza negli MP3';
}

// MP3 veri: lame -p -b 32 --resample 32 (2 s di rumore rosa e 0,5 s di silenzio) e lame -p -b 8 (2,5 s + 0,5 s)
const FX1 = `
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
yKlioxhjyAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZF3z54PxlxZYwekYcgAADSAAAAEGwK1gpJhlSAAANIAAAARVVVVVVVVVVVVVVVVVVVVV
VVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVV//oYZMy26ADxrBNaYMkxIgAADSAAAAEGxIdndMGACAAANIKAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZOhG5wACYi5RJmWgAAAADSDAAAAAAAGk
HAAAIAAANIOAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVV
TEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAA
IAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFN
RTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oY
ZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAA
NIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMu
MTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3N
yo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAA
AARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMuMTAw
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/w
AABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABpAAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//oYZD3Nyo/wAABp
AAAACAAADSAAAAEAAAGkAAAAIAAANIAAAARVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV
VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV`;
const FX2 = `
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`;
