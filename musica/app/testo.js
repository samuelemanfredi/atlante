/* Atlante Musica – il testo sincronizzato (karaoke), come in Apple Music.
   Il testo lo dà il Mac (api/extra/testi, vedi x/CONTRATTO.md) e resta sul telefono (IndexedDB «am-testi») per quando
   il Mac non risponde; mentre un brano suona si prende anche quello dei prossimi tre. La riga cantata è accesa, la luce
   scorre sulle parole al tempo del canto. SENZA BLOCCHI: si disegna solo mentre il testo si vede, un fotogramma alla
   volta leggendo il tempo del lettore; il motore non ne sa niente. Un tocco su una riga porta la musica lì; scorrendo
   con il dito si legge liberamente e dopo 4 s si torna alla riga cantata. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const ANTICIPO = 0.25, PAUSA = 4, LIBERO = 4000;
const LINGUE = [['it', 'Italiano'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['pt', 'Português'],
  ['nl', 'Nederlands'], ['ca', 'Català'], ['ro', 'Română'], ['pl', 'Polski'], ['cs', 'Čeština'], ['hu', 'Magyar'], ['sv', 'Svenska'],
  ['da', 'Dansk'], ['no', 'Norsk'], ['fi', 'Suomi'], ['el', 'Ελληνικά'], ['tr', 'Türkçe'], ['ru', 'Русский'], ['uk', 'Українська'],
  ['hr', 'Hrvatski'], ['sq', 'Shqip'], ['ar', 'العربية'], ['he', 'עברית'], ['hi', 'हिन्दी'], ['zh', '中文'], ['ja', '日本語'],
  ['ko', '한국어'], ['vi', 'Tiếng Việt'], ['id', 'Bahasa Indonesia'], ['th', 'ไทย']];
const X = {el: null, k: '', j: null, righe: [], riga: -2, libero: 0, raf: 0, tim: 0, vis: false, poll: 0, chiesti: new Map(), rifare: false,
  scelta: ls.get('am-trad', 'auto'), ritardo: +ls.get('am-testo-ritardo', 0) || 0, avanti: new Set(), occupato: false};

/* ---------- LA GUARDIA DEL KARAOKE (12/12/2026, Samuele: «toglilo SOLO quando l'app potrebbe funzionare male e
   chiudersi, altrimenti lascialo attivo nel modo meno problematico per la ram del telefono»).
   Il karaoke resta acceso. Cambia solo se iOS ha CHIUSO L'APP DI COLPO MENTRE IL KARAOKE ERA APERTO E A SCHERMO (la
   memoria del telefono finita: «Si è verificato ripetutamente un errore»). Lo dice la scatola nera dell'avvio
   (am-vivo, scritta ogni 3 s, all'apertura e alla chiusura del karaoke, con «karaoke»: la vecchia app scriveva «testo»
   per il suo, e le sue chiusure non contano per questo):
   - la prima volta: karaoke LEGGERO per un giorno (le righe senza la luce parola per parola, ridisegnate 4 volte al
     secondo invece che a ogni fotogramma, niente traduzione, la scorta dei testi ferma);
   - la seconda nello stesso giorno: karaoke IN PAUSA per un giorno, con «Riaccendi» (che lo riaccende leggero).
   Passato un giorno senza chiusure torna pieno da solo. Una chiusura con l'app nascosta non conta: in tasca il karaoke
   non disegna, e iOS chiude le app nascoste quando gli serve memoria per altre. ---------- */
const GIORNO = 86400000;
const K = {crolli: [], nuovo: false};
(function () {
  // am-vivo qui è ancora quella dell'ultima apertura: avvio.js gira dopo e la riscrive
  const g = ls.get('am-karaoke', null), v = ls.get('am-vivo', null), ora = Date.now();
  K.crolli = (g && Array.isArray(g.crolli) ? g.crolli : []).filter(t => typeof t === 'number' && ora - t < GIORNO);
  if (v && !v.uscita && v.karaoke && !v.nascosta && ora - (+v.t || 0) < GIORNO && K.crolli.indexOf(+v.t) < 0) {
    K.crolli.push(+v.t);
    K.nuovo = true;
  }
  ls.set('am-karaoke', {crolli: K.crolli});
})();
function modo() {   // 'pieno', 'leggero' o 'pausa'
  const ora = Date.now(), n = K.crolli.filter(t => ora - t < GIORNO).length;
  return n >= 2 ? 'pausa' : n === 1 ? 'leggero' : 'pieno';
}
function finoA() {   // quando cambia da solo: la pausa diventa leggero, il leggero torna pieno (0: è già pieno)
  const ora = Date.now(), c = K.crolli.filter(t => ora - t < GIORNO).sort((a, b) => a - b);   // solo le chiusure che contano ancora
  return c.length ? (c.length >= 2 ? c[c.length - 2] : c[c.length - 1]) + GIORNO : 0;
}
function quando(t) {   // «alle 14:05» oppure «alle 14:05 di domani»
  const d = new Date(t), o = new Date(), domani = new Date(o.getFullYear(), o.getMonth(), o.getDate() + 1);
  return 'alle ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + (d >= domani ? ' di domani' : '');
}
function riaccendi() {   // «Riaccendi» (c'è solo nella pausa): al karaoke leggero; un'altra chiusura lo rimette in pausa
  K.crolli = K.crolli.slice().sort((a, b) => a - b).slice(-1);
  ls.set('am-karaoke', {crolli: K.crolli});
  A.diario('karaoke riacceso a mano', {modo: modo()});
}
const segnaVivo = () => { try { if (A.avvio && A.avvio.vivo) A.avvio.vivo(); } catch (e) { } };
if (K.nuovo) A.diario('karaoke: iOS ha chiuso l\'app mentre era aperto', {modo: modo(), chiusure: K.crolli.length});

/* ---------- tempi (senza DOM: lo provano le prove) ---------- */
function righe(j) {   // le righe con tempo, in ordine; la fine di ogni riga (dalla fonte, se no la riga dopo)
  const R = ((j && j.righe) || []).filter(r => r && typeof r.testo === 'string');
  const conT = R.filter(r => typeof r.t === 'number' && isFinite(r.t)).sort((a, b) => a.t - b.t);
  if (conT.length < R.length / 2) return {tempo: false, R};
  for (let i = 0; i < conT.length; i++) {
    const r = conT[i], dopo = conT[i + 1];
    const P = r.parole || [], ultima = P.length ? P[P.length - 1] : null;
    r.fine = typeof r.fine === 'number' ? r.fine : dopo ? (ultima ? Math.min(dopo.t, (ultima.fine || ultima.t + 1.5)) : dopo.t) : (ultima ? (ultima.fine || ultima.t + 1.5) : r.t + 5);
  }
  return {tempo: true, R: conT};
}
function rigaDi(R, t) {   // l'ultima riga già cominciata (un attimo prima), -1 prima della prima
  let lo = 0, hi = R.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (R[m].t - ANTICIPO <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  return k;
}
function luce(P, fine, t) {   // quanto è accesa ogni parola della riga: [0..1]
  return P.map((p, i) => {
    const a = p.t, b = p.fine || (P[i + 1] ? P[i + 1].t : fine);
    if (t <= a) return 0;
    if (t >= b || b <= a) return 1;
    return (t - a) / (b - a);
  });
}
const trad = () => {
  if (X.scelta !== 'auto') return X.scelta || '';
  const c = String(G.navigator.language || '').toLowerCase().split(/[-_]/)[0], x = {nb: 'no', nn: 'no', iw: 'he', in: 'id'}[c] || c;
  return LINGUE.some(l => l[0] === x) ? x : 'en';
};

/* ---------- da dove: il brano di questo dispositivo o di quello comandato ---------- */
function brano() {
  const rc = A.rc && A.rc.attivo() ? A.rc.stato() : null;
  if (rc) { const b = rc.brano || {}; return b.titolo ? {sid: b.sid || '', titolo: b.titolo, artista: b.artista || '', album: b.album || '', durata: b.durata || 0} : null; }
  const st = A.motore.stato(), t = st.id && A.lib.brano(st.id);
  if (!t) return null;
  return {id: t.id, sid: t.remote ? t.sid : '', titolo: t.title, artista: t.artist || '', album: t.album || '', durata: t.duration || st.d || 0};
}
function chiave(b) { return b.sid ? 's:' + b.sid : 'e:' + A.low(b.titolo) + '|' + A.low(b.artista); }
function url(b, conPos) {
  const lingua = modo() === 'pieno' ? trad() : '', q = [];   // leggero: niente traduzione
  if (lingua) q.push('lingua=' + lingua);
  if (b.sid) {
    if (conPos) q.push('pos=' + Math.round(tempo()));
    return A.XAPI + 'testi/' + encodeURIComponent(b.sid) + (q.length ? '?' + q.join('&') : '');
  }
  return A.XAPI + 'testi?titolo=' + encodeURIComponent(b.titolo) + '&artista=' + encodeURIComponent(b.artista) + '&album=' +
    encodeURIComponent(b.album) + '&durata=' + Math.round(b.durata || 0) + (lingua ? '&lingua=' + lingua : '');
}
function tempo() {
  if (A.rc && A.rc.attivo()) return A.rc.tempo();
  return A.motore.stato().t;
}

/* ---------- KARAOKE SENZA IL MAC: il testo dal file del brano (tag ID3, MP4, FLAC) o da LRCLIB, chiesto dal telefono
   (lrclib.net è gratuito e risponde anche alle pagine). Le stesse regole del Mac: un testo a tempo vale solo se la sua
   durata coincide con quella del brano (±3 s); le parole senza tempi si stimano dentro la riga dalle sillabe. Senza
   DOM: lo provano le prove. ---------- */
const SILLABA = 0.28, SCARTO = 3, RIGHE_MAX = 5000, TESTO_MAX = 256 * 1024, LRCLIB = 'https://lrclib.net/api/';
const RIQUADRO_MAX = 512 * 1024;   // un riquadro del testo (USLT, SYLT, ©lyr) più grande non è un testo: non si legge
const LRC_T = /^\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]\s*/;
const LRC_P = /<(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)>/;
const LRC_META = /^\[([a-z#]+):(.*)\]$/i;
const VOC = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿœаеёиоуыэюяіїєαεηιουωάέήίόύώ]+/gi;
const CJK = /[぀-ヿ㐀-䶿一-鿿豈-﫿]/;
const sec = (m, s) => +m * 60 + parseFloat(String(s).replace(':', '.'));
const spazi = x => String(x || '').replace(/\s+/g, ' ');
const tre = x => Math.round(Math.max(0, x) * 1000) / 1000;
const aRighe = x => String(x || '').slice(0, TESTO_MAX).split(/\r\n|\r|\n/);
function pezziRiga(P) {   // [[tempo, testo]] delle parole: spazi semplici, niente spazi ai due capi, niente pezzi vuoti
  const v = P.map(p => [p[0], spazi(p[1])]).filter(p => p[1].trim());
  if (v.length) { v[0][1] = v[0][1].replace(/^\s+/, ''); v[v.length - 1][1] = v[v.length - 1][1].replace(/\s+$/, ''); }
  return v;
}
function riga(t, testo, P, fine) {
  const r = {t: tre(t), testo};
  if (P && P.length > 1) r.parole = P.map(p => ({t: tre(p[0]), testo: p[1]}));
  if (fine != null && fine > t) r.fine = tre(fine);
  return r;
}
function eLrc(x) {   // un testo scritto in formato LRC (anche dentro un tag)?
  const R = aRighe(x).map(r => r.trim()).filter(r => r && !LRC_META.test(r));
  const n = R.filter(r => LRC_T.test(r)).length;
  return n > 0 && n * 2 >= R.length;
}
function lrc(x) {   // le righe a tempo di un LRC: più tempi sulla riga (il ritornello), [offset:±ms], <mm:ss.xx> delle parole
  let spost = 0;
  const R = [];
  for (let r of aRighe(x)) {
    if (R.length >= RIGHE_MAX) break;
    r = r.trim().replace(/^﻿/, '');
    const tempi = [];
    for (let m = LRC_T.exec(r); m; m = LRC_T.exec(r)) { tempi.push(sec(m[1], m[2])); r = r.slice(m[0].length); }
    if (!tempi.length) {
      const m = LRC_META.exec(r);
      if (m && m[1].toLowerCase() === 'offset') spost = (parseInt(m[2], 10) || 0) / 1000;   // in avanti: le righe arrivano prima
      continue;
    }
    const pz = r.split(new RegExp(LRC_P.source));
    let P = [], fine = null, testo;
    if (pz.length > 1) {
      if (pz[0].trim()) P.push([tempi[0], pz[0]]);
      for (let k = 1; k + 2 < pz.length; k += 3) {
        const a = sec(pz[k], pz[k + 1]), w = pz[k + 2];
        if (w.trim()) P.push([a, w]); else fine = a;   // un tempo senza parola: dove finisce quella prima
      }
      P = pezziRiga(P);
      testo = P.map(p => p[1]).join('');
    } else testo = spazi(r).trim();
    for (const t of tempi) {
      if (R.length >= RIGHE_MAX) break;
      const d = t - tempi[0] - spost;
      R.push(riga(t - spost, testo, P.map(p => [p[0] + d, p[1]]), fine == null ? null : fine + d));
    }
  }
  return R.sort((a, b) => a.t - b.t);
}
function semplici(x) {   // le righe di un testo senza tempi: al più una riga vuota tra le strofe
  const R = [];
  for (let r of aRighe(x)) {
    if (R.length >= RIGHE_MAX) break;
    r = spazi(r).trim();
    if (r || (R.length && R[R.length - 1].testo)) R.push({t: null, testo: r});
  }
  while (R.length && !R[R.length - 1].testo) R.pop();
  return R;
}
function pezzi(x) {   // le parole della riga con lo spazio che le segue (cinese e giapponese: un carattere alla volta)
  x = spazi(x).trim();
  if (CJK.test(x) && (x.match(/ /g) || []).length * 6 < x.length) return Array.from(x).reduce((o, c) => { if (c === ' ') { if (o.length) o[o.length - 1] += c; } else o.push(c); return o; }, []);
  return x.match(/\S+\s*/g) || [];
}
function stima(R) {   // le parole delle righe a tempo che non le hanno, dentro la riga in proporzione alle sillabe
  for (let i = 0; i < R.length; i++) {
    const r = R[i];
    if (typeof r.t !== 'number' || !r.testo || (r.parole && r.parole.length)) continue;
    const P = pezzi(r.testo);
    if (P.length < 2) continue;
    const pesi = P.map(w => Math.max(1, (w.match(VOC) || []).length) + (/[,;:]\s*$/.test(w) ? 0.5 : /[.!?…]\s*$/.test(w) ? 1 : 0));
    const tot = pesi.reduce((a, b) => a + b, 0), dopo = R[i + 1] && typeof R[i + 1].t === 'number' ? R[i + 1].t : null;
    const spazio = (typeof r.fine === 'number' ? r.fine : dopo != null ? dopo : r.t + tot * SILLABA + 1) - r.t;
    const canto = Math.max(0.3, Math.min(spazio * 0.95, tot * SILLABA));
    let t = r.t;
    r.parole = P.map((w, k) => { const p = {t: tre(t), testo: w}; t += canto * pesi[k] / tot; return p; });
    r.parole[r.parole.length - 1].fine = tre(r.t + canto);
  }
  return R;
}
function impronta(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function finito(j) { if (j.righe) stima(j.righe); j.v = 't' + impronta(JSON.stringify(j.righe || j.stato)); j.dal = 'telefono'; return j; }
function daTesti(sylt, testi, fonte) {   // vince quello a tempo: SYLT, poi un tag scritto in LRC; senza tempi il primo
  if (sylt && sylt.some(r => r.testo)) return finito({stato: 'ok', fonte, righe: sylt});
  let sem = null;
  for (const x of testi || []) {
    const R = eLrc(x) ? lrc(x) : [];
    if (R.some(r => r.testo)) return finito({stato: 'ok', fonte, righe: R});
    sem = sem || semplici(x);
  }
  return sem && sem.length ? finito({stato: 'ok', fonte, righe: sem}) : null;
}

/* il testo dentro il file, LEGGERO PER LA MEMORIA DEL TELEFONO: dal Blob si leggono solo le intestazioni dei riquadri
   e i riquadri del testo. La copertina dentro il file (spesso 1-5 MB) e le tabelle dell'audio non entrano mai in
   memoria: la scorta passa così migliaia di brani uno dopo l'altro (12/12/2026, Samuele: «lascialo attivo nel modo meno
   problematico per la ram del telefono») */
const leggi = (blob, a, n) => (blob.slice(a, a + n).arrayBuffer ? blob.slice(a, a + n).arrayBuffer() : new G.Response(blob.slice(a, a + n)).arrayBuffer()).then(b => new Uint8Array(b));
const ss32 = (b, i) => ((b[i] & 0x7f) << 21) | ((b[i + 1] & 0x7f) << 14) | ((b[i + 2] & 0x7f) << 7) | (b[i + 3] & 0x7f);
const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const le32 = (b, i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
const nome4 = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
function unsync(b) { const o = new Uint8Array(b.length); let n = 0; for (let i = 0; i < b.length; i++) { o[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0) i++; } return o.subarray(0, n); }
// senza TextDecoder (le prove del Mac girano in JavaScriptCore, che non l'ha): latin-1, UTF-16, UTF-8
function aPezzi(n, f) { let s = ''; for (let i = 0; i < n; i += 4096) s += String.fromCharCode.apply(null, f(i, Math.min(n, i + 4096))); return s; }
const latin1 = b => aPezzi(b.length, (i, j) => Array.prototype.slice.call(b, i, j));
const utf16 = (b, be) => aPezzi(b.length >> 1, (i, j) => { const o = []; for (let k = i; k < j; k++) o.push(be ? (b[2 * k] << 8) | b[2 * k + 1] : b[2 * k] | (b[2 * k + 1] << 8)); return o; });
function utf8(b, rigido) {   // rigido: un UTF-8 sbagliato è un errore (allora si legge come latin-1)
  let s = '';
  for (let i = 0; i < b.length; i++) s += (b[i] < 16 ? '%0' : '%') + b[i].toString(16);
  try { return decodeURIComponent(s); } catch (e) { if (rigido) throw e; return latin1(b); }
}
function decodifica(enc, b) {
  if (enc === 1 || enc === 2) {
    let be = enc === 2;
    if (b[0] === 0xfe && b[1] === 0xff) { be = true; b = b.subarray(2); } else if (b[0] === 0xff && b[1] === 0xfe) { be = false; b = b.subarray(2); }
    return utf16(b, be);
  }
  if (enc === 3) { try { return utf8(b, true); } catch (e) { } }
  return latin1(b);
}
function stringa(enc, b, i) {   // [testo, posizione dopo il terminatore] della stringa ID3 che comincia in b[i]
  let j = i;
  if (enc === 1 || enc === 2) { while (j + 1 < b.length && !(b[j] === 0 && b[j + 1] === 0)) j += 2; return [decodifica(enc, b.subarray(i, j)), j + 2]; }
  while (j < b.length && b[j] !== 0) j++;
  return [decodifica(enc, b.subarray(i, j)), j + 1];
}
function syltRighe(voci) {   // una voce per riga, o pezzi di riga quando le righe nuove cominciano con «\n» (karaoke)
  voci = voci.map(v => [v[0], v[1].replace(/\r\n|\r/g, '\n')]);
  const aCapo = voci.slice(1).some(v => v[1].charAt(0) === '\n') || voci.slice(0, -1).some(v => /\n$/.test(v[1]));
  const G2 = [];
  let chiusa = true;
  for (const v of voci) {
    if (!aCapo || chiusa || v[1].charAt(0) === '\n') G2.push([]);
    chiusa = /\n$/.test(v[1]);
    G2[G2.length - 1].push([v[0], v[1].replace(/^\n+|\n+$/g, '')]);
  }
  return G2.map(g => { const P = pezziRiga(g); return riga(g[0][0], P.map(p => p[1]).join(''), P); }).sort((a, b) => a.t - b.t);
}
function id3(b) {   // {sylt: righe a tempo, uslt: [testi]} dal tag ID3v2 (b comincia con «ID3»)
  const v = b[3], fl = b[5];
  let d = b.subarray(10, 10 + ss32(b, 6)), p = 0, sylt = null;
  const uslt = [], hs = v === 2 ? 6 : 10;
  if (fl & 0x80 && v < 4) d = unsync(d);
  if (fl & 0x40 && v >= 3) p = v === 4 ? ss32(d, 0) : u32(d, 0) + 4;
  while (p + hs <= d.length) {
    const fid = v === 2 ? String.fromCharCode(d[p], d[p + 1], d[p + 2]) : nome4(d, p);
    const sz = v === 2 ? (d[p + 3] << 16) | (d[p + 4] << 8) | d[p + 5] : v === 4 ? ss32(d, p + 4) : u32(d, p + 4);
    if (!/^[A-Z0-9]{3,4}$/.test(fid) || sz <= 0 || p + hs + sz > d.length) break;
    let fr = d.subarray(p + hs, p + hs + sz);
    if (v === 4) { if (d[p + 9] & 0x02) fr = unsync(fr); if (d[p + 9] & 0x01) fr = fr.subarray(4); }
    if ((fid === 'USLT' || fid === 'ULT') && fr.length > 4) {
      const x = decodifica(fr[0], fr.subarray(stringa(fr[0], fr, 4)[1])).replace(/\0/g, '');   // dopo lingua e descrizione
      if (x.trim()) uslt.push(x);
    } else if ((fid === 'SYLT' || fid === 'SLT') && fr.length > 6 && !sylt && (fr[4] === 1 || fr[4] === 2) && fr[5] <= 2) {
      const enc = fr[0], fmt = fr[4], voci = [];
      let i = stringa(enc, fr, 6)[1];
      while (i < fr.length) {
        const s = stringa(enc, fr, i);
        i = s[1];
        if (i + 4 > fr.length) break;
        const n = u32(fr, i); i += 4;
        voci.push([fmt === 2 ? n / 1000 : n * 1152 / 44100, s[0]]);   // millisecondi o fotogrammi MPEG
      }
      if (voci.length) sylt = syltRighe(voci);
    }
    p += hs + sz;
  }
  return {sylt, uslt};
}
// ID3v2 un riquadro alla volta: dei riquadri si leggono solo USLT e SYLT (con la loro intestazione), poi id3() li legge
// come un tag piccolo. Con la «desincronizzazione» su tutto il tag (ID3v2.2 e 2.3, rara) i riquadri si trovano solo
// leggendolo intero: allora solo se è piccolo (al più 1 MB: senza una copertina grande)
async function id3DalFile(blob, h) {
  const v = h[3], fl = h[5], n = ss32(h, 6), fine = 10 + n, hs = v === 2 ? 6 : 10;
  if (n <= 0 || n > 32e6 || v < 2 || v > 4) return null;
  if (fl & 0x80 && v < 4) return n <= 1048576 ? id3(await leggi(blob, 0, fine)) : null;
  let p = 10;
  if (fl & 0x40 && v >= 3) {
    const e = await leggi(blob, 10, 4);
    p += v === 4 ? ss32(e, 0) : u32(e, 0) + 4;
  }
  const parti = [];
  for (let k = 0; k < 1000 && p + hs <= fine; k++) {
    const t = await leggi(blob, p, hs);
    if (t.length < hs) break;
    const fid = v === 2 ? String.fromCharCode(t[0], t[1], t[2]) : nome4(t, 0);
    const sz = v === 2 ? (t[3] << 16) | (t[4] << 8) | t[5] : v === 4 ? ss32(t, 4) : u32(t, 4);
    if (!/^[A-Z0-9]{3,4}$/.test(fid) || sz <= 0 || p + hs + sz > fine) break;   // fine dei riquadri (o riempitivo)
    if (/^(USLT|SYLT|ULT|SLT)$/.test(fid) && sz <= RIQUADRO_MAX) {
      parti.push(t);
      parti.push(await leggi(blob, p + hs, sz));
    }
    p += hs + sz;   // gli altri (la copertina APIC, i titoli…) si saltano senza leggerli
  }
  let m = 0;
  for (const x of parti) m += x.length;
  const b = new Uint8Array(10 + m);
  b.set([0x49, 0x44, 0x33, v, 0, 0, (m >> 21) & 127, (m >> 14) & 127, (m >> 7) & 127, m & 127]);
  let o = 10;
  for (const x of parti) { b.set(x, o); o += x.length; }
  return id3(b);
}
// la prima scatola MP4 di nome «nome» tra i byte a e b del file: [dove cominciano i suoi dati, dove finisce], o null.
// Si leggono solo le intestazioni (16 byte): le scatole grandi (l'audio, le sue tabelle, la copertina) si saltano
async function scatola(blob, a, b, nome) {
  for (let off = a, n = 0; n < 200 && off + 8 <= b; n++) {
    const h = await leggi(blob, off, 16);
    if (h.length < 8) break;
    let sz = u32(h, 0), hs = 8;
    if (sz === 1 && h.length >= 16) { sz = u32(h, 8) * 4294967296 + u32(h, 12); hs = 16; } else if (sz === 0) sz = b - off;
    if (sz < hs) break;
    if (nome4(h, 4) === nome) return [off + hs, Math.min(b, off + sz)];
    off += sz;
  }
  return null;
}
async function mp4(blob) {   // il testo (©lyr) di un M4A: moov → udta → meta → ilst → ©lyr → data
  const moov = await scatola(blob, 0, blob.size, 'moov');
  if (!moov) return '';
  let meta = null;
  const udta = await scatola(blob, moov[0], moov[1], 'udta');
  if (udta) meta = await scatola(blob, udta[0], udta[1], 'meta');
  if (!meta) meta = await scatola(blob, moov[0], moov[1], 'meta');
  if (!meta) return '';
  // «meta» di solito è una FullBox (4 byte di versione e opzioni prima delle scatole che contiene); in qualche file no
  const p = await leggi(blob, meta[0], 8);
  const dentro = p.length >= 8 && /^(hdlr|ilst)$/.test(nome4(p, 4)) ? meta[0] : meta[0] + 4;
  const ilst = await scatola(blob, dentro, meta[1], 'ilst');
  if (!ilst) return '';
  const lyr = await scatola(blob, ilst[0], ilst[1], '\xa9lyr');
  if (!lyr || lyr[1] - lyr[0] < 16 || lyr[1] - lyr[0] > RIQUADRO_MAX) return '';
  const d = await leggi(blob, lyr[0], lyr[1] - lyr[0]);
  return nome4(d, 4) === 'data' ? utf8(d.subarray(16, Math.min(d.length, u32(d, 0)))) : '';
}
async function flac(blob) {   // SYNCEDLYRICS, LYRICS, UNSYNCEDLYRICS dai commenti di un FLAC
  for (let off = 4, n = 0; n < 64; n++) {
    const h = await leggi(blob, off, 4);
    if (h.length < 4) break;
    const lun = (h[1] << 16) | (h[2] << 8) | h[3];
    off += 4;
    if ((h[0] & 0x7f) === 4) {
      const d = await leggi(blob, off, lun), T = {};
      let p = 4 + le32(d, 0);
      const quanti = le32(d, p); p += 4;
      for (let k = 0; k < quanti && p + 4 <= d.length; k++) {
        const lc = le32(d, p), s = utf8(d.subarray(p + 4, p + 4 + lc)), e = s.indexOf('=');
        p += 4 + lc;
        if (e > 0) { const c = s.slice(0, e).trim().toUpperCase(); if (!(c in T)) T[c] = s.slice(e + 1); }
      }
      return ['SYNCEDLYRICS', 'LYRICS', 'UNSYNCEDLYRICS'].map(c => T[c]).filter(x => x && x.trim());
    }
    off += lun;
    if (h[0] & 0x80) break;
  }
  return [];
}
async function dalFile(blob) {
  try {
    if (!blob || !blob.size) return null;
    const h = await leggi(blob, 0, 10);
    if (h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) {
      const x = await id3DalFile(blob, h);
      return x ? daTesti(x.sylt, x.uslt, 'file') : null;
    }
    if (nome4(h, 4) === 'ftyp') return daTesti(null, [await mp4(blob)].filter(x => x.trim()), 'file');
    if (nome4(h, 0) === 'fLaC') return daTesti(null, await flac(blob), 'file');
  } catch (e) { }
  return null;
}
async function daLrclib(b) {   // null: LRCLIB non risponde (si riprova un'altra volta)
  const qs = o => Object.keys(o).filter(k => o[k]).map(k => k + '=' + encodeURIComponent(o[k])).join('&');
  const prendi = async u => {
    const r = await A.fetchT(u, {cache: 'no-store'}, 12000);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('LRCLIB ' + r.status);
    return r.json();
  };
  const d = Math.round(b.durata || 0), vicino = x => !d || !(x.duration > 0) || Math.abs(x.duration - d) <= SCARTO;
  const scegli = L => { const v = Array.isArray(L) ? L.filter(x => x && typeof x === 'object') : []; return v.find(x => x.syncedLyrics && vicino(x)) || v.find(x => x.plainLyrics && vicino(x)) || v.find(x => x.plainLyrics) || v.find(x => x.instrumental) || null; };
  let rec = null;
  try {
    rec = await prendi(LRCLIB + 'get?' + qs({track_name: b.titolo, artist_name: b.artista, album_name: b.album, duration: d}));
    if (!rec || !(rec.syncedLyrics || rec.plainLyrics || rec.instrumental)) rec = scegli(await prendi(LRCLIB + 'search?' + qs({track_name: b.titolo, artist_name: b.artista})));
    // un titolo scritto male («Canzone - Artista (Lyrics) 🎵»): la ricerca libera con titolo e artista semplici
    const libero = (A.nrm(b.titolo) + ' ' + A.nrm(b.artista)).trim();
    if (!rec && libero) rec = scegli(await prendi(LRCLIB + 'search?' + qs({q: libero})));
  } catch (e) { return null; }
  if (!rec) return {stato: 'nessuno', fonte: 'lrclib', v: 't0', dal: 'telefono'};
  if (rec.instrumental && !rec.syncedLyrics && !rec.plainLyrics) return {stato: 'strumentale', fonte: 'lrclib', v: 'ts', dal: 'telefono'};
  const sinc = rec.syncedLyrics && vicino(rec) ? lrc(rec.syncedLyrics) : [];
  if (sinc.some(r => r.testo)) return finito({stato: 'ok', fonte: 'lrclib', righe: sinc});
  const sem = rec.plainLyrics ? semplici(rec.plainLyrics) : [];
  return sem.length ? finito({stato: 'ok', fonte: 'lrclib', righe: sem}) : {stato: 'nessuno', fonte: 'lrclib', v: 't0', dal: 'telefono'};
}
// senza il Mac: il file sul telefono, poi LRCLIB (con la rete). null se nessuno dei due risponde adesso
async function senzaMac(b) {
  if (b.id) {
    const f = await A.archivio.prendi('files', b.id).catch(() => null);
    const j = await dalFile(f);
    if (j) return j;
  }
  if (G.navigator.onLine === false || !b.titolo) return null;
  return daLrclib(b);
}
// «nessun testo» trovato dal telefono si ricorda a parte (n:…): con il Mac di nuovo collegato si chiede a lui, che ha
// anche i file .lrc e il suo lavoro su tutta la libreria
const chiaveNo = k => 'n:' + k.slice(2);
async function salvaTrovato(k, j) {
  if (j.stato === 'nessuno' && j.dal === 'telefono') return A.archivio.salvaTesto(chiaveNo(k), j);
  return A.archivio.salvaTesto(k, j);
}

/* ---------- caricare ---------- */
const FINITI = ['ok', 'strumentale', 'nessuno'];
async function chiedi(b) {
  const k = chiave(b);
  if (X.chiesti.has(k)) return X.chiesti.get(k);
  const p = (async () => {
    if (A.macBuono()) {
      try {
        const x = await A.json(url(b, true), {}, 25000);
        if (x.ok && x.j && x.j.stato) {
          if (x.j.allineamento !== 'dal vivo' && FINITI.indexOf(x.j.stato) >= 0) A.archivio.salvaTesto(k, x.j);
          return x.j;
        }
      } catch (e) { }
    }
    const c = (await A.archivio.testo(k)) || (await A.archivio.testo(chiaveNo(k)));
    if (c) return c;
    const j = await senzaMac(b);
    if (j) { salvaTrovato(k, j); return j; }
    return {stato: 'errore'};
  })();
  X.chiesti.set(k, p);
  p.finally(() => setTimeout(() => X.chiesti.delete(k), 1500));
  return p;
}
async function aggiorna(forza) {
  if (!X.vis || !X.el || modo() === 'pausa') return;
  const b = brano();
  if (!b) { X.k = ''; mostra({stato: 'nessun brano'}, ''); return; }
  const k = chiave(b);
  if (k !== X.k || forza) {
    if (k !== X.k) {
      X.k = k; X.j = null; mostra({stato: 'carico'}, k);
      // quello già sul telefono si vede subito: il Mac può metterci fino a 25 s a non rispondere
      A.archivio.testo(k).then(c => { if (c && X.k === k && X.j && X.j.stato === 'carico') mostra(c, k); });
    }
    const j = await chiedi(b);
    if (X.k !== k) return;
    if (j.stato === 'errore' && X.j && X.j.stato !== 'carico') return;   // resta quello sul telefono
    mostra(j, k);
  }
  clearTimeout(X.poll);
  const j = X.j, tr = modo() === 'pieno' && j && j.traduzione;
  // il testo che si scrive mentre si ascolta (o la traduzione) si richiede solo mentre si guarda: al ritorno riparte
  // «in arrivo»: il Mac sta ancora cercando il testo su LRCLIB (risponde entro 4 s, poi la ricerca continua da sola)
  if (j && !G.document.hidden && (j.stato === 'in arrivo' || j.allineamento === 'dal vivo' || (tr && tr.stato === 'in corso'))) X.poll = setTimeout(() => aggiorna(true), j.allineamento === 'dal vivo' || j.stato === 'in arrivo' ? 2000 : 3000);
}
function mostra(j, k) {
  if (k && X.k !== k) return;
  const uguale = X.j && j && X.j.v && j.v === X.j.v && JSON.stringify(X.j.traduzione || null) === JSON.stringify(j.traduzione || null) && X.j.stato === j.stato;
  X.j = j;
  if (uguale && !X.rifare) return;
  // a karaoke chiuso o a schermo spento non si disegna: lo si fa al ritorno
  if (!X.vis || !X.el || G.document.hidden) { X.rifare = true; return; }
  X.rifare = false;
  const L = X.el, su = L.scrollTop, lieve = modo() !== 'pieno';
  const {tempo: conTempo, R} = j && j.stato === 'ok' ? righe(j) : {tempo: false, R: []};
  X.righe = conTempo ? R : [];
  X.riga = -2;
  // leggero: le righe senza le parole una per una e senza traduzione (meno pezzi nella pagina, niente luce che scorre)
  const tr = !lieve && j && j.traduzione && Array.isArray(j.traduzione.righe) ? j.traduzione.righe : null;
  const tutte = j && j.stato === 'ok' ? (conTempo ? R : (j.righe || [])) : [];
  let h = '';
  if (!j || j.stato !== 'ok') {
    const msg = {carico: 'Carico il testo…', 'in arrivo': 'Cerco il testo…', 'nessun brano': '', strumentale: 'Brano strumentale',
      errore: 'Il testo di questo brano non è ancora sul telefono, e senza rete non si può cercare',
      nessuno: j && j.allineamento === 'dal vivo' ? 'Il Mac sta scrivendo il testo mentre ascolti…' : 'Nessun testo per questo brano'}[j && j.stato] || 'Nessun testo';
    h = '<p class="vuoto">' + A.esc(msg) + '</p>';
  } else {
    const fonti = (j.righe || []);
    tutte.forEach((r, i) => {
      const P = !lieve && conTempo && r.parole && r.parole.length ? r.parole : null;
      const corpo = P ? P.map((p, w) => '<span class="w" data-w="' + w + '">' + A.esc(p.testo) + '</span>').join('') : A.esc(r.testo || '…');
      const ti = tr ? tr[fonti.indexOf(r)] : '';
      h += '<p class="r' + (conTempo ? ' t' : '') + (/[֐-ࣿ]/.test(r.testo) ? ' rtl' : '') + '" data-i="' + i + '">' + corpo +
        (ti && ti !== r.testo ? '<span class="tr">' + A.esc(ti) + '</span>' : '') + '</p>';
    });
    const nota = [j.fonte === 'voce' ? 'Trascritto dalla voce' : j.fonte === 'lrclib' ? 'Testo da LRCLIB' : j.fonte === 'file' ? 'Testo dal file del brano' : '',
      !conTempo ? 'Senza tempi' : '', !lieve && j.traduzione && j.traduzione.stato === 'in corso' ? 'Traduzione in corso…' : '',
      lieve ? 'Karaoke leggero fino ' + quando(finoA()) + ': iOS ha chiuso l\'app mentre era aperto' : ''].filter(Boolean).join(' · ');
    if (nota) h += '<p class="nota">' + A.esc(nota) + '</p>';
  }
  L.innerHTML = h;
  L.scrollTop = su;
  L.classList.toggle('senza-tempo', !conTempo);
  disegna(true);
}

/* ---------- disegnare: solo mentre si vede ---------- */
function ferma() {
  if (X.raf) G.cancelAnimationFrame(X.raf);
  if (X.tim) clearTimeout(X.tim);
  X.raf = 0; X.tim = 0;
}
function disegna(subito) {
  // un solo giro di disegno alla volta: chi lo richiama (testo nuovo, ritorno a schermo) toglie quello in attesa
  ferma();
  if (!X.vis || !X.el || G.document.hidden) return;
  const R = X.righe;
  if (!R.length) return;   // testo senza tempi (o nessun testo): niente da muovere
  const lieve = modo() !== 'pieno';
  const L = X.el, t = tempo() + X.ritardo, i = rigaDi(R, t);
  if (i !== X.riga || subito) {
    L.querySelectorAll('.r.on').forEach(p => p.classList.remove('on'));
    const p = i >= 0 ? L.querySelector('.r[data-i="' + i + '"]') : null;
    const pausa = i >= 0 && R[i + 1] && R[i + 1].t - R[i].fine >= PAUSA && t > R[i].fine;
    L.classList.toggle('pausa', !!pausa);
    if (p && !pausa) p.classList.add('on');
    X.riga = i;
    // scorre solo il riquadro del testo (scrollIntoView su iPhone sposta anche la pagina sotto)
    if (p && Date.now() - X.libero > LIBERO) {
      const su = Math.max(0, p.offsetTop - L.clientHeight / 2 + p.offsetHeight / 2);
      try { L.scrollTo({top: su, behavior: subito ? 'auto' : 'smooth'}); } catch (e) { L.scrollTop = su; }
    }
  }
  if (!lieve && i >= 0 && R[i].parole && R[i].parole.length) {
    const p = L.querySelector('.r[data-i="' + i + '"]');
    if (p) {
      const q = luce(R[i].parole, R[i].fine, t), W = p.children;
      for (let w = 0; w < q.length && w < W.length; w++) W[w].style.setProperty('--p', (q[w] * 100).toFixed(1) + '%');
    }
  }
  // pieno: a ogni fotogramma (la luce scorre sulle parole); leggero: 4 volte al secondo, basta per la riga accesa
  if (lieve) X.tim = setTimeout(() => disegna(false), 250);
  else X.raf = G.requestAnimationFrame(() => disegna(false));
}
function mostraPausa() {   // il karaoke in pausa: niente testo da cercare né da disegnare, e il tasto per riaccenderlo
  ferma(); clearTimeout(X.poll);
  X.righe = []; X.riga = -2; X.k = ''; X.j = null; X.rifare = true;
  X.el.classList.remove('pausa'); X.el.classList.remove('senza-tempo');
  X.el.innerHTML = '<p class="vuoto">Karaoke in pausa fino ' + A.esc(quando(finoA())) + '</p>' +
    '<p class="nota kp">iOS ha chiuso l\'app due volte mentre il karaoke era aperto: per un giorno la memoria del telefono resta tutta alla musica. Poi si riaccende da solo.</p>' +
    '<button class="pulsante" data-a="karaoke-riaccendi">Riaccendi adesso</button>';
}
function apri(el) {
  X.el = el; X.vis = true;
  if (!el._testo) {
    el._testo = true;
    el.addEventListener('click', e => {
      const p = e.target.closest && e.target.closest('.r.t');
      if (!p) return;
      const r = X.righe[+p.dataset.i];
      if (!r) return;
      const t = Math.max(0, r.t - 0.1);
      if (A.rc && A.rc.attivo()) A.rc.comanda('seek', {t}); else { A.motore.cerca(t); if (!A.motore.stato().voluta) A.motore.riprendi(); }
      X.libero = 0;
    });
    const libero = () => { X.libero = Date.now(); };
    el.addEventListener('touchmove', libero, {passive: true});
    el.addEventListener('wheel', libero, {passive: true});
  }
  if (modo() === 'pausa') mostraPausa();
  else {
    if (X.rifare && X.j) mostra(X.j, X.k);   // il testo di prima, tolto dalla pagina alla chiusura
    aggiorna(false);
    disegna(true);
  }
  segnaVivo();
}
function chiudi() {
  X.vis = false; clearTimeout(X.poll); ferma();
  // a karaoke chiuso righe e parole escono dalla pagina (meno memoria): riaprendolo si ridisegnano dal testo tenuto da parte
  if (X.el) X.el.innerHTML = '';
  X.righe = []; X.riga = -2; X.rifare = true;
  segnaVivo();
}
function sceltaLingua(c) { X.scelta = c; ls.set('am-trad', c); X.k = ''; X.chiesti.clear(); aggiorna(true); }
function sincronia(passo) {   // ±0,1 s; null = di nuovo a zero
  X.ritardo = passo == null ? 0 : Math.max(-3, Math.min(3, Math.round((X.ritardo + passo) * 100) / 100));
  ls.set('am-testo-ritardo', X.ritardo);
  X.riga = -2;
  return X.ritardo;
}
// il testo di un brano per la scorta: dal Mac se risponde (i brani della libreria per id, quelli solo sul telefono per
// titolo e artista), se no dal file o da LRCLIB. true: fatto (anche «nessun testo» o strumentale); false: da riprovare
// (il Mac lo sta ancora cercando, LRCLIB non risponde)
const perScorta = t => ({id: t.id, sid: t.remote ? t.sid : '', titolo: t.title, artista: t.artist || '', album: t.album || '', durata: t.duration || 0});
async function metti(t, presi) {
  const b = perScorta(t), k = chiave(b);
  if (A.mac.su) {
    let j = null;
    const u = b.sid ? A.XAPI + 'testi/' + encodeURIComponent(b.sid) : A.XAPI + 'testi?titolo=' + encodeURIComponent(b.titolo) + '&artista=' +
      encodeURIComponent(b.artista) + '&album=' + encodeURIComponent(b.album) + '&durata=' + Math.round(b.durata);
    try { const x = await A.json(u, {}, 20000); j = x.ok && x.j; } catch (e) { }
    if (!j || FINITI.indexOf(j.stato) < 0 || j.allineamento === 'dal vivo') return false;   // «in arrivo»: al prossimo giro
    await A.archivio.salvaTesto(k, j);
    return true;
  }
  if (presi && presi.has(chiaveNo(k))) return true;   // il telefono l'ha già cercato: senza il Mac non c'è
  const j = await senzaMac(b);
  if (!j) return false;
  await salvaTrovato(k, j);
  return true;
}
// i testi dei prossimi brani, sul telefono prima che servano (uno alla volta)
async function prossimi(ids) {
  if (X.occupato || modo() === 'pausa') return;
  X.occupato = true;
  try {
    for (const id of ids || []) {
      const t = A.lib.brano(id);
      if (!t || t.ext || !t.title || X.avanti.has(id)) continue;
      X.avanti.add(id);
      if (await A.archivio.testo(chiave(perScorta(t)))) continue;
      if (!A.mac.su && G.navigator.onLine === false && !A.lib.saved.has(id)) continue;
      await metti(t, null);
    }
  } finally { X.occupato = false; }
}

/* ---------- LA SCORTA: il testo di OGNI brano sul telefono (24/12/2026: anche quelli solo sul telefono, dal disco o
   scaricati da internet: «il karaoke su tutti i brani con voce»), per il karaoke senza Mac e senza rete. Un brano alla
   volta, con l'app a schermo (nascosta iOS la chiude se lavora troppo): dal Mac quando risponde (veloce: ha già i
   testi), se no dal file e da LRCLIB (un brano ogni 1,5 s: LRCLIB è gratuito, non va affollato). Prima i preferiti e
   i più ascoltati. Si spegne in «Sul telefono» (am-testi-scorta). ---------- */
const S = {gira: false, con: -1, mancano: -1, t: 0};
const scortaAccesa = () => ls.get('am-testi-scorta', true) !== false;
async function scorta() {
  clearTimeout(S.t); S.t = 0;
  // karaoke leggero o in pausa (iOS ha chiuso l'app mentre era aperto): la scorta aspetta che torni pieno
  if (S.gira || !scortaAccesa() || modo() !== 'pieno' || !A.archivio.pronto() || !A.lib || !A.lib.saved) return;
  if (G.document.hidden) return;
  S.gira = true;
  let rimasti = 0;
  try {
    const presi = new Set(await A.archivio.chiaviTesti());
    const mac = A.mac.su;
    const vuoti = Array.from(A.lib.saved).map(id => A.lib.brano(id)).filter(t => {
      if (!t || t.ext || !t.title || (t.remote && !t.sid)) return false;
      const k = chiave(perScorta(t));
      return !presi.has(k) && (mac || !presi.has(chiaveNo(k)));
    });
    vuoti.sort((a, b) => (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || (b.plays || 0) - (a.plays || 0));
    S.con = presi.size;
    S.mancano = rimasti = vuoti.length;
    A.emetti('testi');
    for (const t of vuoti) {
      if (G.document.hidden || !scortaAccesa() || modo() !== 'pieno' || A.mac.su !== mac) break;
      if (!mac && G.navigator.onLine === false) break;
      if (await metti(t, presi)) {
        rimasti--; S.mancano--;
        if (!presi.has(chiaveNo(chiave(perScorta(t))))) S.con++;
        if ((S.con & 15) === 0) A.emetti('testi');
      }
      await A.pausa(mac ? 120 : 1500);
    }
  } catch (e) {
    A.diario('scorta dei testi', {err: String(e && e.message || e)});
  } finally {
    S.gira = false;
    A.emetti('testi');
    // ancora da fare («in arrivo» dal Mac, app nascosta): si riprova tra un minuto; finita, tra mezz'ora (brani nuovi)
    S.t = setTimeout(scorta, rimasti > 0 ? 60000 : 30 * 60000);
  }
}
function scortaScegli(on) { ls.set('am-testi-scorta', !!on); if (on) scorta(); A.emetti('testi'); }
A.su('mac', su => { if (su) setTimeout(scorta, 5000); });
A.su('archivio', () => setTimeout(scorta, 5000));
setTimeout(scorta, 20000);   // dopo l'avvio: la libreria è letta
A.su('brano', () => { if (X.vis) aggiorna(false); });
A.su('rc', () => { if (X.vis) aggiorna(false); });
if (G.document && G.document.addEventListener) G.document.addEventListener('visibilitychange', () => {
  if (G.document.hidden || !X.vis) return;
  if (modo() === 'pausa') { mostraPausa(); return; }
  if (X.rifare && X.j) mostra(X.j, X.k);   // il testo arrivato a schermo spento (brano cambiato in tasca)
  aggiorna(false);
  disegna(true);
});
if (G.document && G.document.addEventListener) G.document.addEventListener('visibilitychange', () => { if (!G.document.hidden && !S.gira) { clearTimeout(S.t); S.t = setTimeout(scorta, 4000); } });

A.testo = {apri, chiudi, aggiorna, sceltaLingua, sincronia, prossimi, righe, rigaDi, luce, LINGUE, lingua: trad,
  scelta: () => X.scelta, ritardo: () => X.ritardo, aperto: () => X.vis,
  // la guardia: 'pieno', 'leggero' o 'pausa'; fino a quando; «Riaccendi»; aperto e acceso (per la scatola nera)
  modo, fino: () => quando(finoA()), riaccendi, attivo: () => X.vis && modo() !== 'pausa',
  // karaoke senza Mac
  byte: {leggi, ss32, u32, le32, nome4, unsync, utf8, decodifica, stringa, scatola},   // per i dati dei brani (disco.js)
  lrc, eLrc, semplici, stima, id3, dalFile, daLrclib, senzaMac, scorta, scortaScegli,
  scortaStato: () => ({acceso: scortaAccesa(), gira: S.gira, con: S.con, mancano: S.mancano})};
})(window);
