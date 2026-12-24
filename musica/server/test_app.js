// Prova dell'APP INTERA (index.html + app/*.js, nell'ordine della pagina) su un iPhone simulato, con il Mac, il cloud e
// l'archivio del telefono finti: si apre subito, suona dal Mac, dal cloud e dal telefono, in un'altra app e a schermo
// bloccato, con il testo sincronizzato, comandata da un altro dispositivo; un archivio bloccato o un pezzo rotto non la
// fermano; i testi che arrivano da fuori non diventano codice nella pagina.
// Gira in JavaScriptCore sul Mac: osascript -l JavaScript test_app.js <cartella musica>  →  «OK …» o «PROVA FALLITA: …»
//
// Come in test_motore.js, l'iPhone simulato fa quello che fa iOS con una web app sulla schermata Home (nascosta e muta
// per 10 s: sospesa; play() vuole un tocco la prima volta; nascosta, solo con la sessione audio attiva). In più qui c'è
// la pagina vera: il corpo di index.html diventa un piccolo DOM (con i selettori che l'app usa) e l'app scrive le sue
// pagine con innerHTML come nel browser. Nessuna richiesta esce: il Mac e il cloud sono finti.
//
// In osascript le Promise non vanno avanti durante run(): il codice dell'app si carica TRASFORMATO, async/await →
// generatori guidati da Promise finte che vanno avanti con l'orologio della prova (uno solo per tutto).
ObjC.import('Foundation');

function leggi(p) {
  const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
  if (!s || (s.isNil && s.isNil())) throw new Error('file mancante: ' + p);
  return s.js;
}

/* ================= 1. async/await → generatori ================= */
// la maschera: stringhe, commenti ed espressioni regolari coperti (stesse posizioni), per cercare le parole del codice
const PRIMA_DI_REGEX = ['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'new', 'throw', 'else', 'do', 'yield', 'await', 'instanceof'];
function maschera(s) {
  const o = s.split(''), n = s.length;
  const copri = (a, b, c) => { for (let k = a; k < b; k++) if (o[k] !== '\n') o[k] = c; };
  let i = 0, ult = '', parola = '';
  while (i < n) {
    const c = s[i];
    if (c === '/' && s[i + 1] === '/') { let e = s.indexOf('\n', i); if (e < 0) e = n; copri(i, e, ' '); i = e; continue; }
    if (c === '/' && s[i + 1] === '*') { let e = s.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; copri(i, e, ' '); i = e; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && s[j] !== c) { if (s[j] === '\\') j++; j++; }
      copri(i + 1, j, '_'); i = j + 1; ult = 'x'; parola = ''; continue;
    }
    if (/[\w$]/.test(c)) { let j = i; while (j < n && /[\w$]/.test(s[j])) j++; parola = s.slice(i, j); ult = 'x'; i = j; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && (!ult || '(,=:[!&|?{};+-*%<>~^'.indexOf(ult) >= 0 || (ult === 'x' && PRIMA_DI_REGEX.indexOf(parola) >= 0))) {
      let j = i + 1, cl = false;
      while (j < n && s[j] !== '\n') {
        const d = s[j];
        if (d === '\\') { j += 2; continue; }
        if (cl) { if (d === ']') cl = false; } else if (d === '[') cl = true; else if (d === '/') break;
        j++;
      }
      if (s[j] === '/') { copri(i + 1, j, '_'); j++; while (j < n && /[a-z]/i.test(s[j])) j++; i = j; ult = 'x'; parola = ''; continue; }
    }
    ult = c; parola = ''; i++;
  }
  return o.join('');
}
function chiudi(m, j) {
  let liv = 0;
  for (let k = j; k < m.length; k++) {
    const c = m[k];
    if (c === '(' || c === '[' || c === '{') liv++;
    else if (c === ')' || c === ']' || c === '}') { liv--; if (liv === 0) return k; }
  }
  throw new Error('parentesi non chiusa: ' + m.slice(j, j + 50));
}
function finePrimaria(m, a, nome) {   // l'operando di await: new? (nome | (…) | […] | stringa) seguito da .x ?.x (…) […]
  let j = a;
  if (/^new\s/.test(m.slice(j, j + 4))) { j += 3; while (/\s/.test(m[j])) j++; }
  if (m[j] === '(' || m[j] === '[') j = chiudi(m, j) + 1;
  else if (m[j] === '"' || m[j] === "'") j = m.indexOf(m[j], j + 1) + 1;
  else { const d = j; while (j < m.length && /[\w$]/.test(m[j])) j++; if (j === d) throw new Error('await senza operando in ' + nome + ': ' + m.slice(a - 20, a + 30)); }
  for (;;) {
    if (m[j] === '.' && /[\w$]/.test(m[j + 1] || '')) { j++; while (/[\w$]/.test(m[j])) j++; continue; }
    if (m[j] === '?' && m[j + 1] === '.') { j += 2; if (m[j] === '(' || m[j] === '[') j = chiudi(m, j) + 1; else while (/[\w$]/.test(m[j])) j++; continue; }
    if (m[j] === '(' || m[j] === '[') { j = chiudi(m, j) + 1; continue; }
    return j;
  }
}
function trasforma(s, nome) {
  let m = maschera(s);
  if (m.length !== s.length) throw new Error('maschera sbagliata in ' + nome);
  const cambia = (a, b, pezzi) => {
    const f = t => pezzi.map(p => (typeof p === 'string' ? p : t.slice(p[0], p[1]))).join('');
    s = s.slice(0, a) + f(s) + s.slice(b); m = m.slice(0, a) + f(m) + m.slice(b);
  };
  const ultima = re => { let x, k = -1; re.lastIndex = 0; while ((x = re.exec(m))) k = x.index; return k; };
  const spazi = j => { while (j < m.length && /\s/.test(m[j])) j++; return j; };
  for (let g = 0; ; g++) {
    if (g > 5000) throw new Error('troppi await in ' + nome);
    const k = ultima(/\bawait\b/g);
    if (k < 0) break;
    const a = spazi(k + 5), e = finePrimaria(m, a, nome);
    cambia(k, e, ['(yield ', [a, e], ')']);
  }
  for (let g = 0; ; g++) {
    if (g > 5000) throw new Error('troppi async in ' + nome);
    const k = ultima(/\basync\b/g);
    if (k < 0) break;
    const j = spazi(k + 5);
    const corpo = b => { if (m[b] !== '{') throw new Error('async senza graffe in ' + nome + ': ' + s.slice(k, k + 60)); return chiudi(m, b); };
    const funzione = (inizio, b) => { const be = corpo(b); cambia(k, be + 1, [[inizio, b], '{ return __co((function* () {', [b + 1, be], '}).apply(this, arguments)); }']); };
    const freccia = (inizio, b) => { const be = corpo(b); cambia(k, be + 1, [[inizio, b], '__co((function* () {', [b + 1, be], '}).call(this))']); };
    if (/^function\b/.test(m.slice(j, j + 9))) funzione(j, spazi(chiudi(m, m.indexOf('(', j)) + 1));
    else if (m[j] === '(') {
      const f = spazi(chiudi(m, j) + 1);
      if (m.slice(f, f + 2) !== '=>') throw new Error('async ( senza => in ' + nome);
      freccia(j, spazi(f + 2));
    } else if (/[\w$]/.test(m[j])) {
      let w = j; while (/[\w$]/.test(m[w])) w++;
      const f = spazi(w);
      if (m[f] === '(') funzione(j, spazi(chiudi(m, f) + 1));   // metodo di un oggetto: async nome(…) {…}
      else if (m.slice(f, f + 2) === '=>') freccia(j, spazi(f + 2));
      else throw new Error('async sconosciuto in ' + nome + ': ' + s.slice(k, k + 60));
    } else throw new Error('async sconosciuto in ' + nome + ': ' + s.slice(k, k + 60));
  }
  return s;
}

/* ================= 2. il mondo: orologio, Promise, rete, archivio, pagina, iPhone ================= */
const DT = 50, BASE = Date.UTC(2026, 11, 9, 20, 0, 0), ORIGINE = 'https://mac.esempio.ts.net', PAGINA = ORIGINE + '/musica/';
const CLOUD = 'https://cloud.esempio/';
const TRASFORMATI = {};
const VUOTI = /^(img|input|br|hr|meta|link|source|area|base|col|embed|param|track|wbr)$/i;
const ENT = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
const decodifica = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (x, e) => (e[0] === '#' ?
  String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] != null ? ENT[e] : x));
const camel = s => s.replace(/-([a-z])/g, (x, c) => c.toUpperCase());
const RE_TAG = /<!--[\s\S]*?-->|<\/\s*([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)|</g;
const RE_ATTR = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const SELETTORI = new Map();
function compilaSel(s) {
  let c = SELETTORI.get(s);
  if (c) return c;
  c = s.split(',').map(alt => (alt.trim().match(/(?:[^\s\[]+|\[[^\]]*\])+/g) || []).map(p => {
    const x = {tag: null, id: null, cls: [], at: []}, re = /^([a-zA-Z*][\w-]*)|#([\w-]+)|\.([\w-]+)|\[\s*([\w-]+)\s*(?:([*^$]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*))\s*)?\]/g;
    let y, fine = 0;
    while ((y = re.exec(p))) {
      if (y.index !== fine || !y[0]) throw new Error('selettore non capito: ' + s);
      fine = re.lastIndex;
      if (y[1]) x.tag = y[1] === '*' ? null : y[1].toLowerCase();
      else if (y[2]) x.id = y[2];
      else if (y[3]) x.cls.push(y[3]);
      else x.at.push({n: y[4].toLowerCase(), op: y[5] || '', v: y[6] != null ? y[6] : y[7] != null ? y[7] : y[8]});
    }
    if (fine !== p.length) throw new Error('selettore non capito: ' + s);
    return x;
  }));
  SELETTORI.set(s, c);
  return c;
}
function combacia(el, c) {
  if (el.nodeType !== 1) return false;
  if (c.tag && el.localName !== c.tag) return false;
  if (c.id && el.id !== c.id) return false;
  for (let k = 0; k < c.cls.length; k++) if (el._cls.indexOf(c.cls[k]) < 0) return false;
  for (let k = 0; k < c.at.length; k++) {
    const a = c.at[k], v = el.getAttribute(a.n);
    if (v == null) return false;
    if (a.op === '=' && v !== a.v) return false;
    if (a.op === '*=' && v.indexOf(a.v) < 0) return false;
    if (a.op === '^=' && v.indexOf(a.v) !== 0) return false;
    if (a.op === '$=' && v.slice(-a.v.length) !== a.v) return false;
  }
  return true;
}
function corrisponde(el, s) {
  return compilaSel(s).some(ch => {
    if (!combacia(el, ch[ch.length - 1])) return false;
    let k = ch.length - 2;
    for (let x = el.parentNode; k >= 0 && x; x = x.parentNode) if (combacia(x, ch[k])) k--;
    return k < 0;
  });
}

// i brani del Mac (ordine per titolo: Alba, Brezza, Cielo, Duna, Eco, Faro)
const BRANI = [
  {id: 1, title: 'Alba', artist: 'Mina', album: 'Uno', albumArtist: 'Mina', track: 1, duration: 30, size: 3e6, added: 100, cover: '1.jpg'},
  {id: 2, title: 'Brezza', artist: 'Mina', album: 'Uno', albumArtist: 'Mina', track: 2, duration: 25, size: 2.5e6, added: 100, cover: '1.jpg'},
  {id: 3, title: 'Cielo', artist: 'Lucio Dalla', album: 'Due', track: 1, duration: 35, size: 3.5e6, added: 200, cover: '2.jpg'},
  {id: 4, title: 'Duna', artist: 'Lucio Dalla', album: 'Due', track: 2, duration: 28, size: 2.8e6, added: 200},
  {id: 5, title: 'Eco', artist: 'Battiato', album: 'Tre', track: 1, duration: 40, size: 4e6, added: 300, cover: '3.jpg'},
  {id: 6, title: 'Faro', artist: 'Battiato', album: 'Tre', track: 2, duration: 22, size: 2.2e6, added: 300}
];

function mondo(dir, o) {
  o = o || {};
  const memoria = o.memoria || {ls: new Map(), idb: {}};
  const W = {o, memoria, ora: +o.ora || 0, Q: [], compiti: [], eccezioni: [], nonGestite: new Set(), raf: [], nRaf: 0, rafNascosti: 0,
    nascosta: false, sospesa: false, sospensioni: 0, silenzio: 0, inGesto: false, inEnded: false, consentiFino: 0,
    sessione: 'active', rete: {mac: o.mac || 'ok', cloud: o.statoCloud || 'ok'}, richieste: [], sconosciute: [],
    stati: [], comandiAltri: [], comandiCoda: [], poll: null, pollChiamate: null, ascolti: [], chiestiTesti: [], listeInviate: [], seqListe: 0,
    altri: o.altri || [], testi: o.testi || {}, versione: 'Tue, 08 Dec 2026 10:00:00 GMT', ruolo: o.ruolo == null ? 'proprietario' : o.ruolo,
    cloudBrani: new Set(o.cloudBrani || []), blobs: new Map(), nBlob: 0, revocati: 0, storia: [], aperte: [],
    ricaricata: 0, scrittureNascoste: [], idbAttesa: [], idbMuto: !!o.idbMuto, audio: [], suonati: [], buco: 0, bucoMax: 0,
    ponteMs: 0, diarioCloud: [], aggiornato: 1, vCat: 1, scaricatiCloud: [], chiestiLrclib: [], lrclib: o.lrclib || {},
    // l'elenco condiviso del cloud (24/12/2026) e mp3juice attraverso il cloud
    condivisi: (o.condivisi || []).map(v => Object.assign({sid: '', errore: '', t: 1}, v)), condivisiMandati: [], condivisiTolti: [],
    sveglieCondivisi: 0, cercaMj: [], fileMj: [], mj: o.mj || {risultati: [], fonte: 'mj'}, mjGuasto: false, mjCercaNo: '',
    chiestiApple: [], apple: o.apple || {resultCount: 0, results: []}, appleStato: 200,
    // YouTube Music (Piped) chiesto dal telefono: di solito giù (502, come le istanze guaste vere), se no W.piped per filtro
    chiestiPiped: [], piped: o.piped || {}, pipedStato: o.pipedStato || {'*': 502},
    // i caricamenti dal telefono sul Mac (24/12/2026): W.macHa k → il brano che il Mac ha già; W.macAttesa: k che il Mac sta
    // scaricando lui; W.caricStato: un errore per ogni nuovo caricamento (507: disco pieno); W.caricLento: ms per pezzo;
    // W.caricPerdi: i numeri dei pezzi (contati da 1) la cui risposta si perde (il Mac il pezzo l'ha preso)
    caric: new Map(), caricPost: [], caricOre: [], caricPezzi: [], macHa: {}, macAttesa: [], caricStato: 0, caricLento: 0, caricPerdi: new Set()};
  W.brani = new Map((o.brani || BRANI).map(b => [String(b.id), b]));
  if (o.ls) Object.keys(o.ls).forEach(k => memoria.ls.set(k, JSON.stringify(o.ls[k])));
  const errore = (nome, msg) => { const e = nome === 'TypeError' ? new TypeError(msg) : new Error(msg); if (nome !== 'TypeError') e.name = nome; e.finto = true; return e; };
  W.eccezione = (dove, e) => { W.eccezioni.push({dove, msg: String((e && e.stack) || e).slice(0, 400)}); };

  /* ---------- Promise finte (vanno avanti con W.drena) ---------- */
  function P(es) {
    this._s = 0; this._v = undefined; this._cb = []; this._gestita = false;
    let fatto = false;
    const ok = v => { if (!fatto) { fatto = true; risolvi(this, v); } };
    const ko = e => { if (!fatto) { fatto = true; rifiuta(this, e); } };
    try { es(ok, ko); } catch (e) { ko(e); }
  }
  function risolvi(p, v) {
    if (v === p) { rifiuta(p, new TypeError('promessa che aspetta se stessa')); return; }
    if (v && (typeof v === 'object' || typeof v === 'function')) {
      let th;
      try { th = v.then; } catch (e) { rifiuta(p, e); return; }
      if (typeof th === 'function') {
        W.Q.push(() => {
          let una = false;
          try { th.call(v, x => { if (!una) { una = true; risolvi(p, x); } }, e => { if (!una) { una = true; rifiuta(p, e); } }); } catch (e) { if (!una) { una = true; rifiuta(p, e); } }
        });
        return;
      }
    }
    p._s = 1; p._v = v; corri(p);
  }
  function rifiuta(p, e) { p._s = 2; p._v = e; if (!p._gestita) W.nonGestite.add(p); corri(p); }
  function corri(p) { const cb = p._cb; p._cb = []; cb.forEach(c => W.Q.push(() => esegui(p, c))); }
  function esegui(p, c) {
    const f = p._s === 1 ? c.ok : c.ko;
    if (typeof f !== 'function') { if (p._s === 1) risolvi(c.q, p._v); else rifiuta(c.q, p._v); return; }
    let x;
    try { x = f(p._v); } catch (e) { rifiuta(c.q, e); return; }
    risolvi(c.q, x);
  }
  P.prototype.then = function (ok, ko) {
    const q = new P(() => { }), c = {ok, ko, q};
    this._gestita = true; W.nonGestite.delete(this);
    if (this._s) W.Q.push(() => esegui(this, c)); else this._cb.push(c);
    return q;
  };
  P.prototype.catch = function (ko) { return this.then(undefined, ko); };
  P.prototype.finally = function (f) { return this.then(v => P.resolve(f()).then(() => v), e => P.resolve(f()).then(() => { throw e; })); };
  P.resolve = v => (v instanceof P ? v : new P(ok => ok(v)));
  P.reject = e => new P((ok, ko) => ko(e));
  P.all = l => new P((ok, ko) => {
    const a = Array.from(l), r = new Array(a.length);
    let n = a.length;
    if (!n) { ok(r); return; }
    a.forEach((x, i) => P.resolve(x).then(v => { r[i] = v; if (--n === 0) ok(r); }, ko));
  });
  P.race = l => new P((ok, ko) => { Array.from(l).forEach(x => P.resolve(x).then(ok, ko)); });
  W.P = W.Promessa = P;   // W.P diventa poi il lettore «ponte»: le prove usano W.Promessa
  function __co(g) {
    return new P((ok, ko) => {
      const passo = (metodo, x) => {
        let r;
        try { r = g[metodo](x); } catch (e) { ko(e); return; }
        if (r.done) { ok(r.value); return; }
        P.resolve(r.value).then(v => passo('next', v), e => passo('throw', e));
      };
      passo('next', undefined);
    });
  }
  W.drena = () => { let n = 0; while (W.Q.length) { if (++n > 500000) throw new Error('promesse senza fine'); W.Q.shift()(); } };

  /* ---------- timer, compiti, fotogrammi ---------- */
  const T = new Map();
  let nT = 0;
  const arma = (fn, ms, ogni, args) => { if (typeof fn !== 'function') return 0; const id = ++nT; T.set(id, {id, t: W.ora + Math.max(0, +ms || 0), fn, ogni, args}); return id; };
  const setTimeout = (fn, ms, ...a) => arma(fn, ms, 0, a);
  const clearTimeout = id => { T.delete(id); };
  const setInterval = (fn, ms, ...a) => arma(fn, ms, Math.max(10, +ms || 10), a);
  W.dopo = (fn, ms) => arma(fn, ms, 0, []);
  W.annulla = id => { T.delete(id); };
  W.compito = fn => { W.compiti.push(fn); };
  function giraCompiti() {
    let n = 0;
    while (W.compiti.length && !W.sospesa) {
      if (++n > 50000) throw new Error('compiti senza fine');
      try { W.compiti.shift()(); } catch (e) { W.eccezione('compito', e); }
      W.drena();
    }
  }
  function giraTimer() {
    for (let n = 0; ; n++) {
      if (W.sospesa) return;
      if (n > 100000) throw new Error('timer senza fine');
      let h = null;
      for (const x of T.values()) if (x.t <= W.ora && (!h || x.t < h.t || (x.t === h.t && x.id < h.id))) h = x;
      if (!h) return;
      if (h.ogni) { h.t += h.ogni; if (h.t <= W.ora) h.t = W.ora + h.ogni; } else T.delete(h.id);
      try { h.fn.apply(null, h.args); } catch (e) { W.eccezione('timer', e); }
      W.drena(); giraCompiti();
    }
  }
  const requestAnimationFrame = fn => { const id = ++W.nRaf; W.raf.push({id, fn}); if (W.nascosta) W.rafNascosti++; return id; };
  const cancelAnimationFrame = id => { W.raf = W.raf.filter(x => x.id !== id); };
  function giraRaf() {
    if (W.nascosta || !W.raf.length) return;
    const l = W.raf; W.raf = [];
    l.forEach(x => { try { x.fn(BASE + W.ora); } catch (e) { W.eccezione('fotogramma', e); } W.drena(); });
  }

  /* ---------- Date, URL, Blob, AbortController ---------- */
  const RealDate = Date;
  function DateF(...a) {
    if (!new.target) return new RealDate(BASE + W.ora).toString();
    return a.length ? new RealDate(...a) : new RealDate(BASE + W.ora);
  }
  DateF.now = () => BASE + W.ora; DateF.UTC = RealDate.UTC; DateF.parse = RealDate.parse; DateF.prototype = RealDate.prototype;
  // un Blob con i suoi pezzi: slice() e arrayBuffer() danno i byte veri (_dati, o zeri per i file finti senza); un Blob fatto
  // di pezzi di un brano (il file con la dissolvenza scritta) dura quanto il brano
  function BlobF(parti, opz) {
    let n = 0;
    const pz = [];
    (parti || []).forEach(p => {
      if (p == null) return;
      n += typeof p === 'string' ? p.length : p.byteLength != null ? p.byteLength : p.size || 0;
      pz.push(p);
      if (this._durata == null && p._durata) this._durata = p._durata;
    });
    this.size = n; this.type = (opz && opz.type) || ''; this._parti = pz;
  }
  function byteBlob(b, a, n) {   // n byte dal byte a
    const out = new Uint8Array(Math.max(0, Math.min(n, b.size - a)));
    if (!out.length) return out;
    if (b._di) return byteBlob(b._di, b._da + a, out.length);
    if (b._dati) { out.set(b._dati.subarray(a, a + out.length)); return out; }
    let o = 0;
    (b._parti || []).forEach(p => {
      const k = typeof p === 'string' ? p.length : p.byteLength != null ? p.byteLength : p.size || 0;
      const da = Math.max(a, o), fino = Math.min(a + out.length, o + k);
      if (da < fino) {
        const x = typeof p === 'string' ? Uint8Array.from(p.slice(da - o, fino - o), c => c.charCodeAt(0) & 255)
          : p instanceof ArrayBuffer ? new Uint8Array(p, da - o, fino - da) : ArrayBuffer.isView(p) ? new Uint8Array(p.buffer, p.byteOffset + da - o, fino - da)
          : byteBlob(p, da - o, fino - da);
        out.set(x, da - a);
      }
      o += k;
    });
    return out;
  }
  BlobF.prototype.slice = function (a, z, tipo) {
    const n = this.size, x = v => (v < 0 ? Math.max(0, n + v) : Math.min(v, n));
    a = a == null ? 0 : x(a); z = z == null ? n : x(z);
    const s = new BlobF([], {type: tipo || ''}); s.size = Math.max(0, z - a); s._di = this; s._da = a; s._durata = this._durata;
    return s;
  };
  BlobF.prototype.arrayBuffer = function () { W.letti += this.size; return P.resolve(byteBlob(this, 0, this.size).buffer); };
  W.Blob = BlobF; W.byte = b => byteBlob(b, 0, b.size); W.letti = 0;
  function URLF(u, base) {
    let s = String(u);
    if (!/^[a-z][\w+.-]*:/i.test(s)) {
      if (base == null) throw new TypeError('Invalid URL: ' + s);
      const b = new URLF(base);
      if (s.indexOf('//') === 0) s = b.protocol + s;
      else if (s[0] === '/') s = b.origin + s;
      else if (s[0] === '?') s = b.origin + b.pathname + s;
      else if (s[0] === '#') s = b.origin + b.pathname + b.search + s;
      else s = b.origin + b.pathname.replace(/[^/]*$/, '') + s;
    }
    const m = /^([a-z][\w+.-]*:)(\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(s);
    if (!m) throw new TypeError('Invalid URL: ' + s);
    this.protocol = m[1].toLowerCase(); this.host = m[3] || ''; this.hostname = this.host.replace(/:\d+$/, '');
    this.pathname = m[4] || (m[2] ? '/' : ''); this.search = m[5] && m[5] !== '?' ? m[5] : ''; this.hash = m[6] || '';
    this.origin = m[2] ? this.protocol + '//' + this.host : 'null';
    this.href = (m[2] ? this.protocol + '//' + this.host : this.protocol) + this.pathname + this.search + this.hash;
  }
  URLF.prototype.toString = function () { return this.href; };
  URLF.createObjectURL = b => { const u = 'blob:' + ORIGINE + '/' + (++W.nBlob); W.blobs.set(u, b); return u; };
  URLF.revokeObjectURL = u => { if (W.blobs.delete(u)) W.revocati++; };
  function URLSearchParamsF(q) {
    this._l = [];
    String(q || '').replace(/^\?/, '').split('&').filter(Boolean).forEach(x => {
      const i = x.indexOf('='), d = y => decodeURIComponent(y.replace(/\+/g, ' '));
      this._l.push(i < 0 ? [d(x), ''] : [d(x.slice(0, i)), d(x.slice(i + 1))]);
    });
  }
  URLSearchParamsF.prototype.get = function (k) { const x = this._l.find(y => y[0] === k); return x ? x[1] : null; };
  URLSearchParamsF.prototype.has = function (k) { return this._l.some(y => y[0] === k); };
  URLSearchParamsF.prototype.delete = function (k) { this._l = this._l.filter(y => y[0] !== k); };
  URLSearchParamsF.prototype.set = function (k, v) { this.delete(k); this._l.push([k, String(v)]); };
  URLSearchParamsF.prototype.toString = function () { const e = y => encodeURIComponent(y).replace(/%20/g, '+'); return this._l.map(y => e(y[0]) + '=' + e(y[1])).join('&'); };
  function AbortControllerF() { const s = this.signal = {aborted: false, _f: [], addEventListener(t, f) { if (t === 'abort') s._f.push(f); }}; }
  AbortControllerF.prototype.abort = function () {
    const s = this.signal;
    if (s.aborted) return;
    s.aborted = true;
    s._f.splice(0).forEach(f => { try { f(); } catch (e) { W.eccezione('abort', e); } });
  };

  /* ---------- localStorage e IndexedDB (restano tra una apertura e l'altra: W.memoria) ---------- */
  const LS = {
    getItem: k => (memoria.ls.has(String(k)) ? memoria.ls.get(String(k)) : null),
    setItem: (k, v) => { memoria.ls.set(String(k), String(v)); },
    removeItem: k => { memoria.ls.delete(String(k)); },
    clear: () => memoria.ls.clear()
  };
  const clona = v => {
    if (v == null || typeof v !== 'object' || v instanceof BlobF) return v;
    if (Array.isArray(v)) return v.map(clona);
    const r = {};
    Object.keys(v).forEach(k => { r[k] = clona(v[k]); });
    return r;
  };
  function chiama(f, ev) { if (typeof f !== 'function') return; try { f(ev); } catch (e) { W.eccezione('callback', e); } W.drena(); }
  function negozio(st, tx) {
    const rich = f => {
      const r = {result: undefined, error: null, onsuccess: null, onerror: null};
      tx._aperte++;
      W.compito(() => {
        try { r.result = f(); chiama(r.onsuccess, {target: r}); } catch (e) { r.error = e; chiama(r.onerror, {target: r}); }
        tx._aperte--;
      });
      return r;
    };
    const chiave = (v, k) => (k !== undefined ? k : st.keyPath ? v[st.keyPath] : undefined);
    return {
      get: k => rich(() => clona(st.dati.get(String(k)))),
      getAll: () => rich(() => Array.from(st.dati.keys()).sort().map(k => clona(st.dati.get(k)))),
      getAllKeys: () => rich(() => Array.from(st.dati.keys()).sort()),
      put(v, k) {
        if (tx.mode !== 'readwrite') throw errore('ReadOnlyError', 'transazione in sola lettura');
        const kk = chiave(v, k);
        if (kk === undefined) throw errore('DataError', 'chiave mancante');
        const c = clona(v);
        return rich(() => { if (W.quota && v instanceof BlobF) throw errore('QuotaExceededError', 'spazio finito'); st.dati.set(String(kk), c); return kk; });
      },
      delete: k => rich(() => { st.dati.delete(String(k)); })
    };
  }
  function transazione(db, nomi, modo) {
    const tx = {oncomplete: null, onerror: null, onabort: null, error: null, _aperte: 0, mode: modo};
    tx.objectStore = n => {
      if (nomi.indexOf(n) < 0 || !db.stores[n]) throw errore('NotFoundError', 'archivio ' + n + ' mancante');
      return negozio(db.stores[n], tx);
    };
    const fine = () => { if (tx._aperte > 0) { W.compito(fine); return; } chiama(tx.oncomplete, {target: tx}); };
    W.compito(fine);
    return tx;
  }
  const IDB = {
    open(nome, ver) {
      const req = {result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null};
      const fai = () => {
        const db = memoria.idb[nome] = memoria.idb[nome] || {ver: 0, stores: {}};
        req.result = {
          createObjectStore(n, opz) { db.stores[n] = {keyPath: (opz && opz.keyPath) || null, dati: new Map()}; },
          transaction(n, m) { return transazione(db, [].concat(n), m || 'readonly'); },
          close() { }, onversionchange: null
        };
        if (db.ver < (ver || 1)) { db.ver = ver || 1; chiama(req.onupgradeneeded, {target: req}); }
        chiama(req.onsuccess, {target: req});
      };
      if (W.idbMuto) W.idbAttesa.push(fai); else W.compito(fai);
      return req;
    }
  };
  W.apriArchivio = () => { W.idbMuto = false; W.idbAttesa.splice(0).forEach(f => W.compito(f)); };
  W.archivio = (db, st) => { const d = memoria.idb[db]; return d && d.stores[st] ? d.stores[st].dati : new Map(); };

  /* ---------- la pagina: un piccolo DOM ---------- */
  function Stile() { this._p = {}; }
  Stile.prototype.setProperty = function (k, v) { this._p[k] = String(v); };
  Stile.prototype.getPropertyValue = function (k) { return this._p[k] || ''; };
  Stile.prototype.removeProperty = function (k) { delete this._p[k]; };
  Object.defineProperty(Stile.prototype, 'cssText', {
    get() { return ''; },
    set(v) {
      String(v).split(';').forEach(d => {
        const i = d.indexOf(':');
        if (i > 0) { const k = d.slice(0, i).trim(), x = d.slice(i + 1).trim(); if (k.indexOf('--') === 0) this._p[k] = x; else this[camel(k)] = x; }
      });
    }
  });
  function Testo(t) { this.nodeType = 3; this.data = t; this.parentNode = null; }
  Object.defineProperty(Testo.prototype, 'textContent', {get() { return this.data; }, set(v) { this.data = String(v); }});
  function El(tag) {
    this.nodeType = 1; this.localName = String(tag).toLowerCase(); this.tagName = this.localName.toUpperCase();
    this.childNodes = []; this.parentNode = null; this._asc = {}; this._a = {}; this._cls = []; this.dataset = {};
    this.style = new Stile(); this._hidden = false; this.id = ''; this.scrollTop = 0; this.value = ''; this.disabled = false;
  }
  const E = El.prototype;
  Object.defineProperty(E, 'hidden', {get() { return this._hidden; }, set(v) { this._hidden = !!v; }});
  Object.defineProperty(E, 'className', {get() { return this._cls.join(' '); }, set(v) { this._cls = String(v).split(/\s+/).filter(Boolean); }});
  Object.defineProperty(E, 'classList', {get() {
    if (!this._cl) {
      const el = this;
      this._cl = {
        add(...c) { c.forEach(x => { if (el._cls.indexOf(x) < 0) el._cls.push(x); }); },
        remove(...c) { el._cls = el._cls.filter(x => c.indexOf(x) < 0); },
        toggle(c, f) { const ha = el._cls.indexOf(c) >= 0, on = f === undefined ? !ha : !!f; if (on && !ha) el._cls.push(c); if (!on && ha) el._cls = el._cls.filter(x => x !== c); return on; },
        contains: c => el._cls.indexOf(c) >= 0
      };
    }
    return this._cl;
  }});
  Object.defineProperty(E, 'children', {get() { return this.childNodes.filter(x => x.nodeType === 1); }});
  Object.defineProperty(E, 'firstChild', {get() { return this.childNodes[0] || null; }});
  Object.defineProperty(E, 'isConnected', {get() { let x = this; while (x.parentNode) x = x.parentNode; return x === D; }});
  Object.defineProperty(E, 'textContent', {
    get() { return this.childNodes.map(x => x.textContent).join(''); },
    set(v) { this.childNodes.forEach(x => { x.parentNode = null; }); this.childNodes = []; if (String(v)) this.appendChild(new Testo(String(v))); }
  });
  Object.defineProperty(E, 'innerHTML', {
    get() { return this.childNodes.map(serializza).join(''); },
    set(v) {
      if (W.nascosta && this !== D.body) W.scrittureNascoste.push(this.id || this.className || this.localName);
      this.childNodes.forEach(x => { x.parentNode = null; }); this.childNodes = [];
      analizza(String(v), this);
    }
  });
  Object.defineProperty(E, 'offsetTop', {get() { const p = this.parentNode; return p ? p.children.indexOf(this) * 40 : 0; }});
  Object.defineProperty(E, 'offsetHeight', {get() { return 40; }});
  Object.defineProperty(E, 'clientHeight', {get() { return 400; }});
  Object.defineProperty(E, 'clientWidth', {get() { return 358; }});
  E.getAttribute = function (n) {
    n = String(n).toLowerCase();
    if (n === 'id') return this.id || null;
    if (n === 'class') return this._cls.length ? this._cls.join(' ') : null;
    if (n === 'hidden') return this._hidden ? '' : null;
    if (n.indexOf('data-') === 0) { const v = this.dataset[camel(n.slice(5))]; return v === undefined ? null : String(v); }
    const v = this._a[n];
    return v === undefined ? null : v;
  };
  E.setAttribute = function (n, v) {
    n = String(n).toLowerCase(); v = String(v);
    if (n === 'id') this.id = v;
    else if (n === 'class') this._cls = v.split(/\s+/).filter(Boolean);
    else if (n === 'hidden') this._hidden = true;
    else if (n.indexOf('data-') === 0) this.dataset[camel(n.slice(5))] = v;
    else if (n === 'style') { this._a.style = v; this.style.cssText = v; }
    else { this._a[n] = v; if (n === 'value') this.value = v; if (n === 'disabled') this.disabled = true; }
    if (this._suAttr) this._suAttr(n, v);
  };
  E.hasAttribute = function (n) { return this.getAttribute(n) != null; };
  E.removeAttribute = function (n) {
    n = String(n).toLowerCase();
    if (n === 'hidden') this._hidden = false; else if (n === 'class') this._cls = []; else if (n.indexOf('data-') === 0) delete this.dataset[camel(n.slice(5))];
    else { delete this._a[n]; if (n === 'disabled') this.disabled = false; }
  };
  E.appendChild = function (c) { if (c.parentNode) c.parentNode.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; };
  E.removeChild = function (c) { const k = this.childNodes.indexOf(c); if (k >= 0) { this.childNodes.splice(k, 1); c.parentNode = null; } return c; };
  E.remove = function () { if (this.parentNode) this.parentNode.removeChild(this); };
  E.replaceWith = function (x) { const p = this.parentNode; if (!p) return; const k = p.childNodes.indexOf(this); if (x.parentNode) x.parentNode.removeChild(x); p.childNodes[k] = x; x.parentNode = p; this.parentNode = null; };
  E.matches = function (s) { return corrisponde(this, s); };
  E.closest = function (s) { for (let x = this; x && x.nodeType === 1; x = x.parentNode) if (corrisponde(x, s)) return x; return null; };
  E.querySelectorAll = function (s) {
    const r = [], pila = this.childNodes.slice().reverse();
    while (pila.length) {
      const x = pila.pop();
      if (x.nodeType !== 1) continue;
      if (corrisponde(x, s)) r.push(x);
      for (let k = x.childNodes.length - 1; k >= 0; k--) pila.push(x.childNodes[k]);
    }
    return r;
  };
  E.querySelector = function (s) { return this.querySelectorAll(s)[0] || null; };
  E.getBoundingClientRect = function () { return {top: 0, left: 0, bottom: 844, right: 390, width: 390, height: 844, x: 0, y: 0}; };
  E.scrollTo = function (a, b) { this.scrollTop = typeof a === 'object' && a ? +a.top || 0 : +b || 0; };
  E.focus = function () { W.fuoco = this; };
  E.blur = function () { }; E.select = function () { }; E.setPointerCapture = function () { }; E.releasePointerCapture = function () { };
  E.addEventListener = function (t, f, o) { aggiungi(this, t, f, o); };
  E.removeEventListener = function (t, f, o) { togli(this, t, f, o); };
  E.dispatchEvent = function (ev) { manda(this, ev); return !ev.defaultPrevented; };
  E.click = function () { manda(this, new Ev('click')); };
  function serializza(x) {
    if (x.nodeType === 3) return x.data.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    return '<' + x.localName + (x.id ? ' id="' + x.id + '"' : '') + (x._cls.length ? ' class="' + x._cls.join(' ') + '"' : '') + '>' + x.childNodes.map(serializza).join('') + '</' + x.localName + '>';
  }
  function crea(tag) {
    const el = new El(tag);
    if (el.localName === 'audio') rendiAudio(el);
    if (el.localName === 'iframe') el._suAttr = (n, v) => { if (n === 'src') W.dopo(() => manda(el, new Ev('load', {bubbles: false})), 200); };
    return el;
  }
  function analizza(h, radice) {
    const pila = [radice];
    const re = new RegExp(RE_TAG.source, 'g');
    let x;
    while ((x = re.exec(h))) {
      const top = pila[pila.length - 1];
      if (x[1]) { const t = x[1].toLowerCase(); for (let k = pila.length - 1; k > 0; k--) if (pila[k].localName === t) { pila.length = k; break; } continue; }
      if (x[2]) {
        const el = crea(x[2]);
        const ra = new RegExp(RE_ATTR.source, 'g');
        let a;
        while ((a = ra.exec(x[3] || ''))) el.setAttribute(a[1], decodifica(a[2] != null ? a[2] : a[3] != null ? a[3] : a[4] != null ? a[4] : ''));
        top.appendChild(el);
        if (!x[4] && !VUOTI.test(x[2])) pila.push(el);
        continue;
      }
      if (x[5]) { top.appendChild(new Testo(decodifica(x[5]))); continue; }
      if (x[0] === '<') top.appendChild(new Testo('<'));
    }
  }
  W.analizza = analizza;

  /* ---------- eventi ---------- */
  function Ev(tipo, o) { this.type = tipo; this.bubbles = true; this.defaultPrevented = false; this._stop = false; if (o) Object.keys(o).forEach(k => { this[k] = o[k]; }); }
  Ev.prototype.preventDefault = function () { this.defaultPrevented = true; };
  Ev.prototype.stopPropagation = function () { this._stop = true; };
  Ev.prototype.stopImmediatePropagation = function () { this._stop = true; };
  W.Ev = Ev;
  function aggiungi(t, tipo, f, o) {
    if (typeof f !== 'function') return;
    const c = o === true || !!(o && o.capture), l = t._asc[tipo] = t._asc[tipo] || [];
    if (!l.some(x => x.f === f && x.c === c)) l.push({f, c});
  }
  function togli(t, tipo, f, o) { const c = o === true || !!(o && o.capture); if (t._asc[tipo]) t._asc[tipo] = t._asc[tipo].filter(x => !(x.f === f && x.c === c)); }
  function sentono(n, ev, c) {
    if (ev._stop) return;
    const l = (n._asc[ev.type] || []).filter(x => x.c === c);
    ev.currentTarget = n;
    for (const x of l) {
      try { x.f.call(n, ev); } catch (e) { W.eccezione('evento ' + ev.type, e); }
      W.drena();
      if (ev._stop) return;
    }
  }
  function manda(target, ev) {
    ev.target = target;
    const via = [];
    for (let x = target; x; x = x.parentNode) via.push(x);
    if (via[via.length - 1] === D && target !== G) via.push(G);
    for (let k = via.length - 1; k >= 1; k--) sentono(via[k], ev, true);
    sentono(target, ev, true); sentono(target, ev, false);
    if (ev.bubbles) for (let k = 1; k < via.length; k++) sentono(via[k], ev, false);
  }
  W.manda = manda;

  /* ---------- document e window ---------- */
  const D = new El('#document');
  D.nodeType = 9;
  const html = crea('html'), head = crea('head'), body = crea('body');
  D.appendChild(html); html.appendChild(head); html.appendChild(body);
  D.documentElement = html; D.body = body; D.head = head; D.readyState = 'loading';
  Object.defineProperty(D, 'hidden', {get: () => W.nascosta});
  Object.defineProperty(D, 'visibilityState', {get: () => (W.nascosta ? 'hidden' : 'visible')});
  D.getElementById = id => {
    const pila = [html];
    while (pila.length) {
      const x = pila.pop();
      if (x.id === id) return x;
      for (let k = x.childNodes.length - 1; k >= 0; k--) if (x.childNodes[k].nodeType === 1) pila.push(x.childNodes[k]);
    }
    return null;
  };
  D.createElement = t => crea(t);
  D.createTextNode = t => new Testo(String(t));
  const MS = {handlers: {}, metadata: null, playbackState: 'none', pos: [],
    setActionHandler(a, f) { this.handlers[a] = f || null; }, setPositionState(p) { this.pos.push(p); if (this.pos.length > 200) this.pos.splice(0, 100); }};
  const AS = {type: '', _asc: [], get state() { return W.sessione === 'interrupted' ? 'interrupted' : 'active'; }, addEventListener(t, f) { if (t === 'statechange') this._asc.push(f); }};
  const N = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    platform: 'iPhone', maxTouchPoints: 5, language: 'it-IT', onLine: true, mediaSession: MS, audioSession: AS,
    mediaDevices: {_asc: [], addEventListener(t, f) { this._asc.push(f); }},
    serviceWorker: {registrati: [], _asc: [], register(u) { this.registrati.push(u); return P.resolve({}); }, getRegistration: () => P.resolve(null),
      addEventListener(t, f) { this._asc.push(f); }, startMessages() { }, controller: {inviati: [], postMessage(m) { this.inviati.push(JSON.parse(JSON.stringify(m))); }},
      manda(d) { this._asc.forEach(f => chiama(f, {data: d})); }},
    clipboard: {writeText: t => { W.appunti = t; return P.resolve(); }},
    sendBeacon: (u, b) => { W.diarioCloud.push(u); return true; }
  };
  function MediaMetadataF(x) { Object.keys(x || {}).forEach(k => { this[k] = x[k]; }); }
  let nUuid = 0;
  const G = {
    document: D, navigator: N, localStorage: LS, indexedDB: IDB, MediaMetadata: MediaMetadataF, innerHeight: 844, innerWidth: 390, scrollY: 0,
    crypto: {randomUUID: () => '00000000-0000-4000-8000-' + String(++nUuid).padStart(12, '0'), getRandomValues: b => { for (let k = 0; k < b.length; k++) b[k] = (k * 37 + nUuid * 11) & 255; return b; }},
    location: {href: PAGINA + (o.search || ''), protocol: 'https:', hostname: 'mac.esempio.ts.net', host: 'mac.esempio.ts.net', origin: ORIGINE,
      pathname: '/musica/', search: o.search || '', hash: '', reload() { W.ricaricata++; }},
    history: {pushState(s) { W.storia.push(s); }, replaceState() { }},
    setTimeout, clearTimeout, setInterval, clearInterval: clearTimeout, requestAnimationFrame, cancelAnimationFrame,
    scrollTo(a, b) { G.scrollY = typeof a === 'object' && a ? +a.top || 0 : +b || 0; },
    open(u) { W.aperte.push(u); return null; },
    _asc: {}, addEventListener(t, f, o) { aggiungi(G, t, f, o); }, removeEventListener(t, f, o) { togli(G, t, f, o); },
    dispatchEvent(ev) { manda(G, ev); return true; }
  };
  G.Blob = BlobF; G.Promise = P;
  W.G = G; W.D = D; W.ms = MS; W.N = N;

  /* ---------- il lettore audio, come su iPhone (vedi test_motore.js) ---------- */
  const udibile = x => !x.paused && x.readyState >= 3 && !x.muted && !x._stallo && W.sessione !== 'interrupted';
  W.udibile = udibile;
  // come nella specifica HTML: l'evento e poi, nello stesso compito, le promesse di play() (prima «playing», poi il then)
  function compitoAudio(el, tipo, poi) {
    W.compito(() => {
      if (tipo) { if (tipo === 'ended') W.inEnded = true; try { manda(el, new Ev(tipo, {bubbles: false})); } finally { W.inEnded = false; } }
      if (poi) poi();
    });
  }
  function rifiutaAttese(el, nome) { const a = el._attese; el._attese = []; a.forEach(pr => pr.ko(errore(nome, nome))); }
  function reteAudio(u) {
    if (/^blob:/.test(u)) {
      const b = W.blobs.get(u);
      return b ? {latenza: 20, esito: 'ok', durata: b._durata || 10} : {latenza: 20, esito: 'errore'};
    }
    let x = /^api\/musica\/file\/([^?#]+)$/.exec(u);
    if (x) {
      const b = W.brani.get(decodeURIComponent(x[1]));
      if (W.rete.mac === 'giu') return {esito: 'muto'};
      return W.rete.mac === 'errore' || !b ? {latenza: 200, esito: 'errore'} : {latenza: 250, esito: 'ok', durata: b.duration, dove: 'mac'};
    }
    x = /^https:\/\/cloud\.esempio\/file\/([^?#]+)\?g=/.exec(u);
    if (x) {
      if (W.rete.cloud === 'giu') return {esito: 'muto'};
      const sid = decodeURIComponent(x[1]), b = W.brani.get(sid);
      return W.rete.cloud === 'errore' || !b || !W.cloudBrani.has(sid) ? {latenza: 300, esito: 'errore'} : {latenza: 600, esito: 'ok', durata: b.duration, dove: 'cloud'};
    }
    if (/^https?:\/\//.test(u)) return {latenza: 300, esito: 'ok', durata: o.durataEsterni || 600};
    return {latenza: 50, esito: 'errore'};
  }
  function caricaAudio(el, u) {
    const g = ++el._gen;
    rifiutaAttese(el, 'AbortError');
    el._src = u; el.paused = true; el.readyState = 0; el._t = 0; el._seek = null; el.duration = NaN; el.ended = false;
    el.error = null; el._stalloA = null; el._stallo = false; el._dove = '';
    compitoAudio(el, 'emptied');
    if (!u) return;
    const r = reteAudio(u);
    if (r.esito === 'muto') return;
    W.dopo(() => {
      if (el._gen !== g) return;
      if (r.esito === 'errore') { el.error = {code: 4}; compitoAudio(el, 'error'); rifiutaAttese(el, 'NotSupportedError'); return; }
      el.duration = r.durata; el.readyState = 1; el._dove = r.dove || '';
      if (el._seek != null) { el._t = Math.min(el._seek, r.durata); el._seek = null; }
      compitoAudio(el, 'loadedmetadata');
      el.readyState = 4; compitoAudio(el, 'canplay');
      if (!el.paused) { const a = el._attese; el._attese = []; compitoAudio(el, 'playing', () => a.forEach(pr => pr.ok())); }
    }, r.latenza);
  }
  function giocaAudio(el) {
    let pr = null;
    const p = new P((ok, ko) => { pr = {ok, ko}; });
    if (!el._src) { pr.ko(errore('NotSupportedError', 'senza sorgente')); return p; }
    const attiva = W.audio.some(udibile);
    const permesso = W.inGesto || (el._sbloccato && (!W.nascosta || attiva || W.inEnded || W.ora < W.consentiFino || !el.paused));
    if (W.sessione === 'interrupted' || !permesso) { pr.ko(errore('NotAllowedError', 'serve un tocco')); return p; }
    if (W.inGesto) el._sbloccato = true;
    if (el.ended) { el._t = 0; el.ended = false; }
    const eraFermo = el.paused;
    if (el.paused) { el.paused = false; compitoAudio(el, 'play'); }
    if (el.readyState >= 3) compitoAudio(el, eraFermo ? 'playing' : null, () => pr.ok()); else el._attese.push(pr);
    return p;
  }
  function rendiAudio(el) {
    Object.assign(el, {_src: '', paused: true, ended: false, _t: 0, duration: NaN, readyState: 0, error: null, loop: false, muted: false,
      volume: 1, _attese: [], _gen: 0, _sbloccato: false, _stalloA: null, _stallo: false, _seek: null, _dove: ''});
    Object.defineProperty(el, 'src', {get() { return el._src; }, set(u) { caricaAudio(el, String(u || '')); }});
    Object.defineProperty(el, 'currentTime', {get() { return el._t; }, set(v) {
      v = +v || 0;
      if (el.readyState === 0) { el._seek = v; return; }
      el._t = Math.max(0, Math.min(v, el.duration || v)); el.ended = false;
      if (el._stallo && el._stalloA != null && el._t < el._stalloA) { el._stallo = false; el.readyState = 4; }
      compitoAudio(el, 'seeked');
    }});
    el._suAttr = (n, v) => { if (n === 'src') caricaAudio(el, v); if (n === 'loop') el.loop = true; };
    el.removeAttribute = n => { if (n === 'src') caricaAudio(el, ''); else E.removeAttribute.call(el, n); };
    el.play = () => giocaAudio(el);
    el.pause = () => { if (!el.paused) { el.paused = true; compitoAudio(el, 'pause'); rifiutaAttese(el, 'AbortError'); } };
    W.audio.push(el);
  }
  function scorri(el) {
    if (el.paused || el.readyState < 3 || W.sessione === 'interrupted') return;
    if (el._stalloA != null && el._t >= el._stalloA) { if (!el._stallo) { el._stallo = true; el.readyState = 2; compitoAudio(el, 'waiting'); } return; }
    el._t += DT / 1000;
    if (el.duration && el._t >= el.duration) {
      if (el.loop) { el._t = 0; compitoAudio(el, 'seeked'); }
      else { el._t = el.duration; el.ended = true; el.paused = true; compitoAudio(el, 'pause'); compitoAudio(el, 'ended'); }
    }
  }

  /* ---------- il Mac e il cloud finti ---------- */
  W.catalogo = () => Array.from(W.brani.values()).map(b => Object.assign({}, b, {cover: b.cover || undefined}));
  W.fileMac = b => { const f = new BlobF([], {type: 'audio/mpeg'}); f.size = b.size || 1000; f._durata = b.duration; f._sid = String(b.id); return f; };
  const json = (stato, j, testa) => ({dove: 'mac', stato, json: j, testa});
  // un'attesa lunga (25 s), una per tipo (i comandi e le chiamate): finisce prima se arriva un comando. Una nuova attesa
  // dello stesso tipo prende il posto della vecchia, che riceve subito la sua risposta vuota
  function attesaLunga(cb, vuota) {
    const comandi = vuota === undefined, tipo = comandi ? 'poll' : 'pollChiamate', vuoto = () => json(200, comandi ? {comandi: []} : vuota);
    const vecchia = W[tipo];
    if (vecchia) { W.annulla(vecchia.t); W[tipo] = null; W.dopo(() => vecchia.cb(vuoto()), 0); }
    if (comandi && W.comandiCoda.length) { const c = W.comandiCoda.splice(0); W.dopo(() => cb(json(200, {comandi: c})), 30); return; }
    const p = {cb};
    p.t = W.dopo(() => { if (W[tipo] === p) W[tipo] = null; if (W.rete.mac === 'ok') cb(vuoto()); }, 25000);
    W[tipo] = p;
  }
  W.manda1 = c => {   // un comando da un altro dispositivo, per questo
    if (W.poll && W.rete.mac === 'ok') { const p = W.poll; W.poll = null; W.annulla(p.t); W.dopo(() => p.cb(json(200, {comandi: [c]})), 30); }
    else W.comandiCoda.push(c);
  };
  function instrada(metodo, u, corpo) {
    let x;
    if (u.indexOf(CLOUD) === 0) {
      const p = u.slice(CLOUD.length);
      if (/^disponibili\?g=/.test(p)) return {dove: 'cloud', stato: 200, json: {brani: Array.from(W.cloudBrani)}};
      if (/^diario\?g=/.test(p)) { W.diarioCloud.push(corpo); return {dove: 'cloud', stato: 200, json: {ok: true}}; }
      if ((x = /^file\/([^?]+)\?g=g-prova$/.exec(p))) {   // «Scarica» con il Mac spento: il file dal cloud
        const sid = decodeURIComponent(x[1]), b = W.brani.get(sid);
        W.scaricatiCloud.push(sid);
        return b && W.cloudBrani.has(sid) ? {dove: 'cloud', stato: 200, blob: W.fileMac(b), testa: {'content-length': String(b.size || 1000)}} : {dove: 'cloud', stato: 404, json: {}};
      }
      if (/^condivisi\?g=g-prova$/.test(p) && metodo === 'GET') return {dove: 'cloud', stato: 200, json: {voci: W.condivisi}};
      if (/^condivisi\?g=g-prova$/.test(p) && metodo === 'POST' && W.condivisiErrore) return {dove: 'cloud', stato: W.condivisiErrore, json: {errore: 'Richiesta non leggibile'}};
      if (/^condivisi\?g=g-prova$/.test(p) && metodo === 'POST') {
        const c = JSON.parse(corpo), nuovi = [];
        W.condivisiMandati.push(c);
        for (const v of c.voci || []) {
          if (!v || !v.k || !v.titolo || W.condivisi.some(x => x.k === v.k) || (o.rifiuta || []).indexOf(v.k) >= 0) continue;   // pieno, o non valido
          W.condivisi.push(Object.assign({sid: '', errore: '', t: BASE + W.ora}, v)); nuovi.push(v.k);
        }
        return {dove: 'cloud', stato: 200, json: {ok: true, nuovi}};
      }
      if (/^condivisi\/togli\?g=g-prova$/.test(p) && metodo === 'POST') {
        const c = JSON.parse(corpo);
        W.condivisiTolti.push.apply(W.condivisiTolti, c.k || []);
        W.condivisi = W.condivisi.filter(x => (c.k || []).indexOf(x.k) < 0);
        return {dove: 'cloud', stato: 200, json: {ok: true}};
      }
      if ((x = /^mp3juice\/cerca\?q=([^&]*)&g=g-prova$/.exec(p))) {
        W.cercaMj.push(decodeURIComponent(x[1]));
        // come in produzione: mp3juice e YouTube rifiutano Cloudflare (il Worker lo dice con «non accetta»)
        if (W.mjCercaNo) return {dove: 'cloud', stato: 502, json: {errore: W.mjCercaNo}};
        return {dove: 'cloud', stato: 200, json: W.mj};
      }
      if ((x = /^mp3juice\/file\?(v|sc)=([^&]*)&g=g-prova$/.exec(p))) {
        const chi = x[1] + ':' + decodeURIComponent(x[2]);
        W.fileMj.push(chi);
        if (W.mjGuasto) return {dove: 'cloud', stato: 502, json: {errore: 'mp3juice non risponde: prova'}};
        const f = new BlobF([], {type: 'audio/mpeg'}); f.size = 4321; f._durata = 200; f._mj = chi;
        return {dove: 'cloud', stato: 200, blob: f, testa: {'content-length': '4321'}};
      }
      W.sconosciute.push(metodo + ' ' + u);
      return {dove: 'cloud', stato: 404, json: {errore: 'non c\'è'}};
    }
    // LRCLIB chiesto dal telefono (karaoke senza Mac): risponde W.lrclib (titolo → record), se no 404 / elenco vuoto
    if (u.indexOf('https://lrclib.net/api/') === 0) {
      W.chiestiLrclib.push(u);
      const q = {};
      (u.split('?')[1] || '').split('&').forEach(c => { const i = c.indexOf('='); if (i > 0) q[c.slice(0, i)] = decodeURIComponent(c.slice(i + 1)); });
      const rec = W.lrclib[q.track_name || q.q || ''];
      if (/\/api\/get\?/.test(u)) return rec ? {dove: 'lrclib', stato: 200, json: rec} : {dove: 'lrclib', stato: 404, json: {code: 404}};
      return {dove: 'lrclib', stato: 200, json: rec ? [rec] : []};
    }
    // il catalogo di Apple Music chiesto dal telefono (Mac spento, e il cloud non può cercare su internet): W.apple
    if (u.indexOf('https://itunes.apple.com/search?') === 0 && metodo === 'GET') {
      W.chiestiApple.push(u);
      return {dove: 'apple', stato: W.appleStato, json: W.appleStato === 200 ? W.apple : {}};
    }
    // YouTube Music (Piped) chiesto dal telefono, quando il cloud non può cercare: W.piped = {music_songs: [...], videos: [...]}
    if ((x = /^https:\/\/(pipedapi\.ducks\.party|api\.piped\.private\.coffee)\/search\?q=[^&]*&filter=(music_songs|videos)$/.exec(u)) && metodo === 'GET') {
      W.chiestiPiped.push(u);
      const st = W.pipedStato[x[1]] || W.pipedStato['*'] || 200;
      if (st !== 200) return {dove: 'piped', stato: st, json: {error: 'prova'}};
      return {dove: 'piped', stato: 200, json: {items: (W.piped[x[2]] || []).concat([{url: '/channel/UC1', type: 'channel', name: 'Un canale'}]), nextpage: null}};
    }
    if (/^[a-z]+:/i.test(u)) { W.sconosciute.push(metodo + ' ' + u); return {dove: 'fuori', stato: 404}; }   // nessun sito esterno
    if (u === 'index.html' && metodo === 'HEAD') return {dove: 'mac', stato: 200, testa: {'last-modified': W.versione, 'content-length': '20000'}};
    if (u === 'api/musica/catalogo') return json(200, {brani: W.catalogo(), aggiornato: W.aggiornato, indirizzo: ''}, {etag: '"c' + W.vCat + '"'});
    if ((x = /^api\/musica\/file\/([^?]+)$/.exec(u))) {
      const b = W.brani.get(decodeURIComponent(x[1]));
      return b ? {dove: 'mac', stato: 200, blob: W.fileMac(b), testa: {'content-length': String(b.size || 1000)}} : json(404, {});
    }
    if ((x = /^api\/musica\/copertina\/([^?]+)\?lato=(160|320|640)$/.exec(u))) { const f = new BlobF(['jpg'], {type: 'image/jpeg'}); return {dove: 'mac', stato: 200, blob: f}; }
    if (u.indexOf('api/extra/') !== 0) { W.sconosciute.push(metodo + ' ' + u); return json(404, {}); }
    const p = u.slice('api/extra/'.length);
    let c = null;
    try { c = corpo ? JSON.parse(corpo) : null; } catch (e) { c = corpo; }
    if (p === 'io') return json(200, {ruolo: W.ruolo, persona: W.ruolo ? {nome: 'Samuele'} : null, nuove: {}, stesso_mac: false});
    if ((x = /^dispositivi\/([\w-]+)\/stato$/.exec(p)) && metodo === 'POST') { W.stati.push(c); if (W.stati.length > 400) W.stati.splice(0, 200); return json(200, {ok: true, comandi: []}); }
    if (/^dispositivi\/[\w-]+\/comandi\?attesa=25$/.test(p)) return {dove: 'mac', attesa: cb => attesaLunga(cb)};
    if (p === 'dispositivi') return json(200, {dispositivi: W.altri});
    if ((x = /^dispositivi\/([\w-]+)\/comando$/.exec(p)) && metodo === 'POST') { W.comandiAltri.push(Object.assign({a: x[1]}, c)); return json(200, {ok: true}); }
    if (p === 'liste' && metodo === 'POST') { W.listeInviate.push(c); return json(200, {seq: ++W.seqListe, playlist: W.listeDalMac || [], alias: {}}); }
    if (p === 'playlist') return json(200, {playlist: []});
    if (p === 'tematiche') return json(200, {gruppi: []});
    if ((x = /^testi\/([^?]+)(\?.*)?$/.exec(p))) { const sid = decodeURIComponent(x[1]); W.chiestiTesti.push(sid); return json(200, W.testi[sid] || {stato: 'nessuno'}); }
    if (/^testi\?titolo=/.test(p)) return json(200, {stato: 'nessuno'});
    if (p === 'ascoltati' && metodo === 'POST') { W.ascolti.push(c); return json(200, {ok: true}); }
    if (p === 'cloud/condivisi' && metodo === 'POST') { W.sveglieCondivisi++; return json(200, {ok: true, attivo: true}); }
    if (p === 'cloud/gettone') return json(200, {gettone: 'g-prova', url: CLOUD, scade: Math.floor((BASE + W.ora) / 1000) + 90 * 86400});
    // i caricamenti come il Mac vero (musica_libreria.py, Caricamenti e Cloud.prima_del_caricamento), quanto basta all'app:
    // lo stesso file (nome, dimensione, data) riprende da dove era arrivato; arrivato tutto entra nella libreria (il catalogo)
    // con i nomi del telefono; mandato di nuovo dopo la fine, il suo esito
    const pubblicoC = r => ({id: r.id, tipo: 'brano', nome: r.nome, dimensione: r.dimensione, ricevuti: r.ricevuti, pezzo: 8 * 1048576,
      stato: r.stato, brano: r.brano, k: r.k, gia: r.gia});
    const stesso = (r, c2) => r.nome === c2.nome && r.dimensione === c2.dimensione && r.modificato === c2.modificato && r.k === c2.k;
    if (p === 'caricamenti' && metodo === 'GET') return json(200, {brani: [], caricamenti: Array.from(W.caric.values()).map(pubblicoC)});
    if (p === 'caricamenti' && metodo === 'POST') {
      W.caricPost.push(c); W.caricOre.push(W.ora);
      if (!c || c.tipo !== 'brano' || !c.nome || !(c.dimensione > 0) || !/\.(mp3|m4a|flac|wav|aiff|ogg|opus|aac)$/.test(c.nome)) return json(400, {errore: 'Caricamento non valido'});
      const fatto = Array.from(W.caric.values()).find(r => r.stato === 'fatto' && stesso(r, c));
      if (fatto) return json(200, pubblicoC(fatto));
      if (W.macHa[c.k]) return json(200, {stato: 'fatto', brano: W.macHa[c.k], gia: true});
      if (W.macAttesa.indexOf(c.k) >= 0) return json(200, {stato: 'attesa', errore: 'Il Mac lo sta scaricando adesso: arriva da lì'});
      if (W.caricStato) return json(W.caricStato, {errore: 'Sul Mac mini restano meno di 50 GB liberi: i caricamenti sono fermi'});
      const g = Array.from(W.caric.values()).find(r => r.stato === 'in arrivo' && stesso(r, c));
      if (g) return json(200, pubblicoC(g));
      const r = {id: 'f' + String(W.caric.size + 1).padStart(15, '0'), nome: c.nome, dimensione: c.dimensione, modificato: c.modificato, k: c.k,
        tag: c.tag || {}, durata: c.durata, copertina: c.copertina, ricevuti: 0, stato: 'in arrivo', parti: []};
      W.caric.set(r.id, r);
      return json(200, pubblicoC(r));
    }
    if ((x = /^caricamenti\/([0-9a-f]{16})\?da=(\d+)$/.exec(p)) && metodo === 'PUT') {
      const r = W.caric.get(x[1]), da = +x[2], n = W.caricPezzi.push({id: x[1], da, n: c && c.size});
      let rr;
      if (!r) rr = json(404, {errore: 'Caricamento non trovato'});
      else if (r.stato !== 'in arrivo') rr = json(409, {errore: 'Caricamento già finito', ricevuti: r.ricevuti, stato: r.stato});
      else if (da !== r.ricevuti) rr = json(409, {errore: 'Il pezzo non è quello atteso', ricevuti: r.ricevuti});
      else if (!c || !c.size || da + c.size > r.dimensione) rr = json(400, {errore: 'Pezzo non valido'});
      else {
        r.parti.push(W.byte(c)); r.ricevuti += c.size;
        if (r.ricevuti === r.dimensione) {   // nella libreria, con i nomi del telefono
          const sid = 'e' + String(W.caric.size).padStart(15, '0');
          W.brani.set(sid, {id: sid, title: r.tag.titolo, artist: r.tag.artista, album: r.tag.album || '', duration: r.durata || 0, size: r.dimensione,
            added: Math.floor((BASE + W.ora) / 1000)});
          W.vCat++;
          r.stato = 'fatto'; r.brano = sid;
        }
        rr = json(200, pubblicoC(r));
      }
      if (W.caricPerdi.has(n)) rr = {dove: 'perso'};   // il Mac l'ha preso, la risposta non arriva
      return W.caricLento ? {dove: 'mac', attesa: cb => W.dopo(() => cb(rr), W.caricLento)} : rr;
    }
    if ((x = /^caricamenti\/([0-9a-f]{16})$/.exec(p)) && metodo === 'GET') { const r = W.caric.get(x[1]); return r ? json(200, pubblicoC(r)) : json(404, {}); }
    if ((x = /^chiamate\/attendi\?disp=[\w-]+(&dopo=\d+&attesa=25)?$/.exec(p))) return x[1] ? {dove: 'mac', attesa: cb => attesaLunga(cb, {seq: 1, chiamate: []})} : json(200, {seq: 1, chiamate: []});
    W.sconosciute.push(metodo + ' ' + u);
    return json(404, {errore: 'non c\'è'});
  }
  function risposta(rr) {
    const testa = {};
    Object.keys(rr.testa || {}).forEach(k => { testa[k.toLowerCase()] = String(rr.testa[k]); });
    if (rr.json !== undefined && !testa['content-type']) testa['content-type'] = 'application/json; charset=utf-8';
    if (rr.blob && !testa['content-type']) testa['content-type'] = rr.blob.type || 'application/octet-stream';
    return {ok: rr.stato >= 200 && rr.stato < 300, status: rr.stato, statusText: '', body: null,
      headers: {get: k => { const v = testa[String(k).toLowerCase()]; return v === undefined ? null : v; }},
      json: () => (rr.json !== undefined ? P.resolve(JSON.parse(JSON.stringify(rr.json))) : P.reject(errore('SyntaxError', 'non è JSON'))),
      text: () => P.resolve(rr.json !== undefined ? JSON.stringify(rr.json) : ''),
      blob: () => P.resolve(rr.blob || new BlobF([], {}))};
  }
  const statoRete = dove => (dove === 'mac' ? W.rete.mac : dove === 'cloud' ? W.rete.cloud : dove === 'lrclib' ? W.rete.lrclib || 'ok' : dove === 'perso' ? 'errore' : 'ok');
  function fetchF(url, opt) {
    opt = opt || {};
    const metodo = String(opt.method || 'GET').toUpperCase(), u = String(url);
    W.richieste.push(metodo + ' ' + u);
    if (W.richieste.length > 3000) W.richieste.splice(0, 1500);
    return new P((ok, ko) => {
      let finita = false;
      const fine = f => { if (!finita) { finita = true; f(); } };
      const sig = opt.signal;
      if (sig) {
        if (sig.aborted) { ko(errore('AbortError', 'interrotta')); return; }
        sig.addEventListener('abort', () => fine(() => ko(errore('AbortError', 'interrotta'))));
      }
      let rr;
      try { rr = instrada(metodo, u, opt.body); } catch (e) { W.eccezione('server finto', e); rr = json(500, {}); }
      const st = statoRete(rr.dove);
      if (st === 'giu') return;
      if (st === 'errore') { W.dopo(() => fine(() => ko(errore('TypeError', 'Load failed'))), 80); return; }
      if (rr.attesa) { rr.attesa(x => fine(() => (x.dove === 'perso' ? ko(errore('TypeError', 'Load failed')) : ok(risposta(x))))); return; }
      W.dopo(() => { if (statoRete(rr.dove) !== 'giu') fine(() => ok(risposta(rr))); }, rr.dove === 'cloud' ? 120 : 40);
    });
  }

  /* ---------- caricare l'app ---------- */
  const NOMI = ['window', 'Promise', '__co', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
    'cancelAnimationFrame', 'fetch', 'AbortController', 'URL', 'URLSearchParams', 'Blob', 'Response', 'ReadableStream', 'Date',
    'navigator', 'document', 'location', 'localStorage', 'indexedDB', 'history', 'crypto', 'MediaMetadata', 'console'];
  const VALORI = [G, P, __co, setTimeout, clearTimeout, setInterval, clearTimeout, requestAnimationFrame, cancelAnimationFrame,
    fetchF, AbortControllerF, URLF, URLSearchParamsF, BlobF, undefined, undefined, DateF, N, D, G.location, LS, IDB, G.history,
    G.crypto, MediaMetadataF, {log() { }, warn() { }, error() { }}];
  W.carica = () => {
    const pagina = leggi(dir + '/index.html');
    const corpo = /<body[^>]*>([\s\S]*)<\/body>/i.exec(pagina);
    if (!corpo) throw new Error('index.html senza <body>');
    analizza(corpo[1], body);
    const script = [], re = /<script src="(app\/[a-z]+\.js)\?v=[\w-]+"><\/script>/g;
    let x;
    while ((x = re.exec(pagina))) script.push(x[1]);
    if (!script.length) throw new Error('index.html senza gli script dell\'app');
    W.script = script;
    W.L = D.getElementById('au'); W.L2 = D.getElementById('au2'); W.P = D.getElementById('auP');
    for (const s of script) {
      const src = TRASFORMATI[s] || (TRASFORMATI[s] = trasforma(leggi(dir + '/' + s), s));
      let f;
      try { f = new Function(NOMI.join(','), src); } catch (e) { throw new Error(s + ' (trasformato) non si legge: ' + e.message); }
      try { f.apply(undefined, VALORI); } catch (e) { W.eccezione('caricando ' + s, e); }
      W.drena(); giraCompiti();
    }
    W.A = G.A;
    if (o.primaDellAvvio) o.primaDellAvvio(G);
    D.readyState = 'interactive';
    manda(D, new Ev('DOMContentLoaded'));
    W.drena(); giraCompiti();
    D.readyState = 'complete';
    W.m = G.A.motore;
    if (W.m) W.m.su('suona', () => { const id = W.m.stato().id; if (W.suonati[W.suonati.length - 1] !== id) W.suonati.push(id); });
    return W;
  };

  /* ---------- il tempo e quello che fa la persona ---------- */
  function sveglia() { if (W.sospesa) { W.sospesa = false; W.silenzio = 0; } }
  function passo() {
    W.ora += DT;
    W.audio.forEach(scorri);
    const st = W.m && W.m.stato();
    if (st && st.voluta && !st.interrotta && !st.serveTocco) {
      if (udibile(W.L) || (W.L2 && udibile(W.L2))) { W.bucoMax = Math.max(W.bucoMax, W.buco); W.buco = 0; } else W.buco += DT;
    } else { W.bucoMax = Math.max(W.bucoMax, W.buco); W.buco = 0; }
    if (W.P && udibile(W.P) && W.nascosta) W.ponteMs += DT;
    if (W.nascosta && !W.audio.some(udibile)) {
      W.silenzio += DT;
      if (W.silenzio >= 10000 && !W.sospesa) { W.sospesa = true; W.sospensioni++; }
    } else W.silenzio = 0;
    if (W.sospesa) return;
    giraCompiti(); giraTimer(); giraRaf(); giraCompiti();
  }
  W.avanza = ms => { const fine = W.ora + ms; while (W.ora < fine) passo(); };
  W.finche = (cond, max) => { const da = W.ora; while (!cond()) { if (W.ora - da >= max) return -1; passo(); } return W.ora - da; };
  W.buchi = () => Math.max(W.bucoMax, W.buco);
  W.azzeraBuchi = () => { W.bucoMax = 0; W.buco = 0; };
  W.$ = id => D.getElementById(id);
  W.uno = s => D.querySelector(s);
  W.tutti = s => D.querySelectorAll(s);
  W.testo = s => { const e = typeof s === 'string' ? D.querySelector(s) : s; return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
  W.riga = id => D.querySelector('#view .trk[data-id="' + id + '"]');
  W.tocca = x => {
    const el = typeof x === 'string' ? D.querySelector(x) : x;
    if (!el) throw new Error('niente da toccare: ' + x);
    sveglia();
    W.inGesto = true;
    try {
      const t = [{clientX: 100, clientY: 300}];
      manda(el, new Ev('touchstart', {touches: t, changedTouches: t}));
      manda(el, new Ev('touchend', {touches: [], changedTouches: t}));
      manda(el, new Ev('click', {clientX: 100, clientY: 300}));
    } finally { W.inGesto = false; }
    giraCompiti();
  };
  W.voce = t => {   // una voce della scheda delle azioni aperta
    const v = W.tutti('#sheetC .sv').find(b => b.textContent.indexOf(t) >= 0);
    if (!v) throw new Error('nella scheda non c\'è «' + t + '»: ' + W.tutti('#sheetC .sv').map(b => b.textContent).join(' | '));
    W.tocca(v);
  };
  W.manda = (el, tipo) => { manda(el, new Ev(tipo)); giraCompiti(); };
  W.scrivi = (s, v) => { const el = D.querySelector(s); el.value = v; manda(el, new Ev('input')); };
  W.nascondi = () => { W.nascosta = true; manda(D, new Ev('visibilitychange')); giraCompiti(); };
  W.mostra = () => { W.nascosta = false; sveglia(); manda(D, new Ev('visibilitychange')); giraCompiti(); };
  W.schermata = (a, d) => {   // un tasto della schermata bloccata (o delle cuffie, dell'auto)
    sveglia();
    const h = MS.handlers[a];
    if (!h) throw new Error('la schermata bloccata non ha il tasto «' + a + '»');
    W.inGesto = true;
    try { h(d || {}); W.drena(); } catch (e) { W.eccezione('schermata ' + a, e); } finally { W.inGesto = false; }
    giraCompiti();
  };
  W.indietro = () => { if (W.storia.length) { W.storia.pop(); manda(G, new Ev('popstate', {bubbles: false})); giraCompiti(); } };
  W.cadeMac = buffer => {
    W.rete.mac = 'giu';
    if (W.poll) { W.annulla(W.poll.t); W.poll = null; }
    W.audio.forEach(e => { if (/^api\/musica\/file\//.test(e._src)) e._stalloA = e._t + (buffer == null ? 2 : buffer); });
  };
  W.musica = () => (W.m && W.m.lettore ? W.m.lettore() : W.L);   // il lettore di adesso (dopo una dissolvenza, l'altro)
  W.suona = () => udibile(W.musica());
  W.id = () => W.m.stato().id;
  W.diario = e => W.A.diarioUltime(400).filter(x => x.e === e);
  W.ultimeVoci = n => W.A.diarioUltime(n || 30).map(v => {
    const r = Object.keys(v).filter(k => k !== 'ora' && k !== 'e').map(k => k + '=' + (typeof v[k] === 'object' ? JSON.stringify(v[k]) : v[k])).join(' ');
    return v.ora.slice(6) + ' ' + v.e + (r ? ' ' + r.slice(0, 120) : '');
  }).join(' | ');
  return W;
}

/* ================= 3. le prove ================= */
function run(argv) {
  const dir = String(argv[0] || '..').replace(/\/$/, '');
  const prove = [];
  let ultimo = null;
  const ok = (c, msg) => { if (!c) { const e = new Error(msg); e.name = 'Prova'; throw e; } };
  const prova = (nome, f) => prove.push([nome, f]);
  const nuovo = o => (ultimo = mondo(dir, o));
  const NON_TUTTO = {'am-tutto': false, 'am-tutto-2': true};
  const stato = W => JSON.stringify(W.m.stato(), (k, v) => (k === 'coda' || k === 'orig' ? undefined : v)).slice(0, 300);
  const metaDi = b => ({fav: false, plays: 0, last: 0, id: 'r' + b.id, sid: String(b.id), remote: true, src: 'srv|' + b.id, title: b.title,
    artist: b.artist, album: b.album, albumArtist: b.albumArtist || '', track: b.track || 0, disc: 0, year: '', genre: '', duration: b.duration,
    added: b.added, size: b.size, compilation: false, cover: b.cover ? 's:' + b.cover : null});
  function memoriaCon(meta, files, ls) {   // un telefono che ha già usato l'app
    const dati = new Map(meta.map(m => [m.id, m])), file = new Map();
    Object.keys(files || {}).forEach(k => { file.set(k, files[k]); });
    const mem = {ls: new Map(), idb: {'atlante-musica': {ver: 1, stores: {meta: {keyPath: 'id', dati}, files: {keyPath: null, dati: file},
      covers: {keyPath: 'key', dati: new Map()}, playlists: {keyPath: 'id', dati: new Map()}}}}};
    Object.keys(ls || {}).forEach(k => mem.ls.set(k, JSON.stringify(ls[k])));
    return mem;
  }
  // nessun errore nascosto: eccezioni, errori nel diario, promesse rifiutate senza nessuno che se ne occupa, richieste sconosciute
  function pulito(W, attesi) {
    attesi = attesi || [];
    W.drena();
    ok(!W.eccezioni.length, 'eccezioni: ' + W.eccezioni.slice(0, 3).map(x => x.dove + ': ' + x.msg).join(' || '));
    const err = W.A.diarioUltime(400).filter(v => /^errore|guardiano: errore/.test(v.e) && !attesi.some(a => v.e === a.e && (!a.passo || v.passo === a.passo)));
    ok(!err.length, 'errori nel diario: ' + JSON.stringify(err.slice(0, 3)));
    const rif = Array.from(W.nonGestite).map(p => p._v).filter(e => !(e && e.finto));
    ok(!rif.length, 'promesse rifiutate e lasciate lì: ' + rif.slice(0, 3).map(e => String((e && e.stack) || e).slice(0, 300)).join(' || '));
    ok(!W.sconosciute.length, 'richieste che il Mac non conosce: ' + W.sconosciute.slice(0, 5).join(', '));
  }
  // niente di quello che arriva da fuori diventa codice: nessun attributo on…, nessuno script o indirizzo javascript:
  function sicura(W, dove) {
    const pila = [W.D.body], male = [];
    while (pila.length) {
      const x = pila.pop();
      if (x.nodeType !== 1) continue;
      Object.keys(x._a).forEach(a => { if (/^on/i.test(a)) male.push(x.localName + '[' + a + ']'); });
      if (x.localName === 'script' && !/^app\/[a-z]+\.js\?v=|^x\/posizione\.js$/.test(x._a.src || '')) male.push('script ' + (x._a.src || x.textContent.slice(0, 30)));
      ['src', 'href'].forEach(a => { if (/^\s*javascript:/i.test(x._a[a] || '')) male.push(x.localName + '[' + a + '=javascript:]'); });
      if (x.localName === 'img' && x._a.src === 'x') male.push('img src=x');
      for (let k = 0; k < x.childNodes.length; k++) pila.push(x.childNodes[k]);
    }
    ok(!male.length, 'codice entrato nella pagina (' + dove + '): ' + male.slice(0, 5).join(', '));
  }
  const apriBrani = W => { W.tocca('#tabs button[data-t="libreria"]'); W.tocca('#view [data-a="vai"][data-p="brani"]'); W.avanza(100); };

  prova('si apre subito e suona dal Mac; schermata bloccata con titolo, copertina e tasti', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    W.avanza(100);
    ok(W.testo('#view h1') === 'Libreria', 'dopo 0,1 s la Libreria non c\'è: «' + W.testo('#view').slice(0, 80) + '»');
    W.avanza(1200);
    ok(/Mac collegato · 6 brani/.test(W.testo('#statoLib')), 'stato della libreria: «' + W.testo('#statoLib') + '»');
    ok(/Aggiunti di recente/.test(W.testo('#view')), 'la Libreria non mostra gli album: «' + W.testo('#view').slice(0, 120) + '»');
    apriBrani(W);
    ok(W.tutti('#view .trk').length === 6, 'righe in «Brani»: ' + W.tutti('#view .trk').length);
    W.tocca(W.riga('r3'));
    ok(W.finche(() => W.suona() && W.id() === 'r3', 1500) >= 0, 'Cielo non suona: ' + stato(W));
    ok(W.L.src === 'api/musica/file/3', 'non suona dal Mac: ' + W.L.src);
    ok(!W.$('mini').hidden && W.testo('#miniT') === 'Cielo', 'il lettore piccolo non mostra il brano');
    const md = W.ms.metadata || {};
    ok(md.title === 'Cielo' && md.artist === 'Lucio Dalla' && md.album === 'Due', 'schermata bloccata: ' + JSON.stringify(md));
    ok(md.artwork && md.artwork[0] && md.artwork[0].src === PAGINA + 'api/musica/copertina/2.jpg?lato=640', 'copertina: ' + JSON.stringify(md.artwork));
    ok(W.ms.playbackState === 'playing', 'stato della schermata bloccata: ' + W.ms.playbackState);
    ['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'].forEach(a => ok(typeof W.ms.handlers[a] === 'function', 'manca il tasto «' + a + '»'));
    ok(W.finche(() => W.id() === 'r4' && W.suona(), 40000) >= 0, 'dopo Cielo non arriva Duna: ' + stato(W));
    ok(W.ascolti.some(x => x.ascolti.some(a => a.brano === '3')), 'l\'ascolto di Cielo non è arrivato al Mac');
    ok(W.A.lib.saved.has('r3') && W.A.lib.saved.has('r4'), 'il brano ascoltato e i prossimi non sono sul telefono');
    W.tocca('#miniPP');
    W.avanza(300);
    ok(!W.suona() && !W.m.stato().voluta && W.ms.playbackState === 'paused', 'pausa dal lettore piccolo: ' + stato(W));
    pulito(W);
  });

  prova('archivio del telefono bloccato: l\'interfaccia compare in 1,5 s e la musica suona dal Mac', () => {
    const mem = memoriaCon([Object.assign(metaDi(BRANI[1]), {fav: true, plays: 7})], {}, NON_TUTTO);
    const W = nuovo({memoria: mem, idbMuto: true}).carica();
    W.avanza(300);
    W.avanza(1300);
    ok(W.testo('#view h1') === 'Libreria', 'dopo 1,6 s niente interfaccia: «' + W.testo('#view').slice(0, 80) + '»');
    W.avanza(700);
    ok(/Aggiunti di recente/.test(W.testo('#view')), 'il catalogo del Mac non si vede: «' + W.testo('#view').slice(0, 120) + '»');
    apriBrani(W);
    W.tocca(W.riga('r1'));
    ok(W.finche(() => W.suona() && W.id() === 'r1', 1500) >= 0, 'Alba non suona: ' + stato(W));
    W.avanza(8000);
    ok(W.diario('archivio lento: parto senza').length === 1, 'l\'archivio lento non è nel diario');
    ok(W.suona(), 'la musica si è fermata aspettando l\'archivio');
    W.apriArchivio();
    W.avanza(1000);
    ok(W.diario('archivio aperto in ritardo').length === 1, 'l\'archivio aperto in ritardo non è nel diario');
    const t = W.A.lib.brano('r2');
    ok(t && t.fav && t.plays === 7, 'preferito e ascolti salvati sul telefono persi: ' + JSON.stringify(t));
    ok(W.archivio('atlante-musica', 'meta').size === 6, 'il catalogo non è stato salvato sul telefono: ' + W.archivio('atlante-musica', 'meta').size);
    ok(W.suona(), 'la musica si è fermata');
    pulito(W);
  });

  prova('archivio del telefono bloccato e Mac spento: la Libreria non resta su «Carico…» e lo dice', () => {
    const mem = memoriaCon(BRANI.map(metaDi), {}, NON_TUTTO);
    const W = nuovo({memoria: mem, idbMuto: true, mac: 'errore'}).carica();
    W.avanza(3000);
    ok(/Carico la libreria/.test(W.testo('#view')), 'all\'inizio: «' + W.testo('#view').slice(0, 120) + '»');
    W.avanza(7000);   // l'archivio si arrende dopo 8 s
    ok(/La musica sul telefono non si apre/.test(W.testo('#view')), 'dopo 10 s: «' + W.testo('#view').slice(0, 160) + '»');
    W.apriArchivio();
    W.avanza(1000);
    ok(/Aggiunti di recente/.test(W.testo('#view')), 'aperto in ritardo, la musica sul telefono non si vede: «' + W.testo('#view').slice(0, 160) + '»');
    pulito(W);
  });

  prova('Mac spento: suonano il cloud e il telefono, il brano che non c\'è lo dice e la musica continua', () => {
    const ora = BASE / 1000;
    const ls = Object.assign({'am-cloud': {url: CLOUD, g: 'g-prova', scade: ora + 80 * 86400, preso: BASE - 3600e3, disp: ['2', '3'], letto: BASE - 60e3, giu: 0},
      'am-io': {ruolo: 'proprietario', persona: null}}, NON_TUTTO);
    const f1 = {size: 3e6, type: 'audio/mpeg', _durata: 30};
    const mem = memoriaCon(BRANI.map(metaDi), {r1: f1}, ls);
    const W = nuovo({memoria: mem, mac: 'giu', cloudBrani: ['2', '3'], primaDellAvvio: G => { G.A.su('mac', su => { if (!su) annunci++; }); }});
    let annunci = 0;
    W.Blob.prototype.constructor = W.Blob;
    Object.setPrototypeOf(f1, W.Blob.prototype);
    W.carica();
    W.avanza(500);
    ok(/Mi collego al Mac/.test(W.testo('#statoLib')), 'all\'apertura: «' + W.testo('#statoLib') + '»');
    apriBrani(W);
    ok(W.tutti('#view .trk').length === 6, 'i brani sul telefono non si vedono: ' + W.tutti('#view .trk').length);
    // toccato prima che si sappia che il Mac è spento: appena lo si sa, passa al cloud (non aspetta 12 s)
    W.tocca(W.riga('r3'));
    const ms = W.finche(() => W.suona() && W.id() === 'r3', 12000);
    ok(ms >= 0 && W.ora < 10500, 'Cielo dal cloud arriva tardi (' + W.ora + ' ms): ' + stato(W));
    ok(W.L.src.indexOf(CLOUD + 'file/3?g=g-prova') === 0, 'non suona dal cloud: ' + W.L.src);
    W.tocca('#tabs button[data-t="libreria"]'); W.avanza(400);
    ok(/Mac spento: suonano i brani sul telefono \(1\) e quelli nel cloud/.test(W.testo('#statoLib')), 'stato: «' + W.testo('#statoLib') + '»');
    W.tocca('#view [data-a="vai"][data-p="brani"]'); W.avanza(100);
    ok(W.riga('r4').classList.contains('muto') && !W.riga('r1').classList.contains('muto'), 'i brani che non suonano non sono segnati');
    W.tocca(W.riga('r4'));
    W.avanza(300);
    ok(/non è sul telefono e il Mac non risponde/.test(W.testo('#toast')), 'nessun avviso per il brano che non c\'è: «' + W.testo('#toast') + '»');
    ok(W.suona() && W.id() === 'r3', 'il tocco su un brano che non c\'è ha fermato la musica');
    W.tocca(W.riga('r1'));
    ok(W.finche(() => W.suona() && W.id() === 'r1', 1500) >= 0, 'il brano sul telefono non suona: ' + stato(W));
    ok(/^blob:/.test(W.L.src), 'Alba non suona dal telefono: ' + W.L.src);
    const md = W.ms.metadata || {};
    ok(md.artwork && md.artwork[0] && md.artwork[0].src.indexOf(CLOUD + 'copertina/1.jpg?g=') === 0, 'copertina con il Mac spento: ' + JSON.stringify(md.artwork));
    W.avanza(60000);   // le richieste al Mac continuano a fallire: «spento» si dice una volta, quando lo si scopre
    ok(annunci === 1, 'il Mac spento annunciato ' + annunci + ' volte');
    pulito(W);
  });

  prova('in un\'altra app e a schermo bloccato: la musica va avanti, la schermata bloccata la comanda', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    W.avanza(1300);
    apriBrani(W);
    W.tocca(W.riga('r1'));
    W.avanza(3000);
    ok(W.suona(), 'non suona: ' + stato(W));
    W.nascondi();
    W.azzeraBuchi();
    W.avanza(60000);
    ok(W.suonati.slice(0, 3).join() === 'r1,r2,r3', 'brani suonati: ' + W.suonati.join());
    ok(W.sospensioni === 0, 'iOS ha sospeso l\'app ' + W.sospensioni + ' volte mentre suonava');
    ok(W.buchi() <= 1000, 'silenzio di ' + W.buchi() + ' ms tra i brani');
    ok(W.ponteMs > 30000, 'il ponte ha suonato solo ' + W.ponteMs + ' ms con l\'app nascosta');
    // nessun avviso ridisegna la pagina a schermo spento (il Mac che va e viene, il catalogo, le playlist, i download…)
    ['catalogo', 'libreria', 'liste', 'preferito', 'io', 'copertina', 'download', 'coda', 'cloud'].forEach(e => W.A.emetti(e));
    W.A.emetti('mac', false); W.A.emetti('mac', true);
    W.avanza(1500);
    ok(W.suona(), 'gli avvisi a schermo spento hanno fermato la musica: ' + stato(W));
    ok(!W.scrittureNascoste.length, 'disegnato a schermo spento: ' + W.scrittureNascoste.slice(0, 5).join(', '));
    ok((W.ms.metadata || {}).title === 'Cielo', 'schermata bloccata ferma a: ' + JSON.stringify(W.ms.metadata));
    ok(W.stati.length && W.stati[W.stati.length - 1].stato.bloccato === true, 'al Mac non arriva che è in tasca');
    W.schermata('pause');
    W.avanza(500);
    ok(!W.suona() && W.ms.playbackState === 'paused', 'pausa dalla schermata bloccata: ' + stato(W));
    W.avanza(15000);
    ok(W.sospesa, 'in pausa e nascosta iOS la sospende (qui no?)');
    W.schermata('play');
    ok(W.finche(() => W.suona(), 1500) >= 0, 'play dalla schermata bloccata (app sospesa): ' + stato(W));
    W.schermata('nexttrack');
    ok(W.finche(() => W.suona() && W.id() === 'r4', 1500) >= 0, 'avanti dalla schermata bloccata: ' + stato(W));
    W.schermata('seekto', {seekTime: 12});
    W.avanza(200);
    ok(Math.abs(W.L.currentTime - 12.2) < 0.5, 'salto a 12 s dalla schermata bloccata: ' + W.L.currentTime);
    W.schermata('previoustrack');
    W.avanza(200);
    ok(W.id() === 'r4' && W.L.currentTime < 1, 'indietro a metà brano non ricomincia il brano: ' + stato(W));
    W.mostra();
    W.avanza(500);
    ok(W.testo('#miniT') === 'Duna' && /Brani/.test(W.testo('#view h1')), 'al ritorno la pagina non è aggiornata: ' + W.testo('#miniT'));
    ok(parseFloat(W.$('miniBar').style.width) > 0, 'la barra del tempo non si muove');
    pulito(W);
  });

  prova('comandata da un altro dispositivo, anche in tasca; e lei comanda gli altri', () => {
    const IPAD = {id: 'ipad1', nome: 'iPad di casa', tipo: 'ipad', fa: 1, stato: {brano: {sid: '5', titolo: 'Eco', artista: 'Battiato', album: 'Tre',
      copertina: PAGINA + 'api/musica/copertina/3.jpg?lato=320', durata: 40}, suona: true, t: 12, coda: ['5', '6'], da: 'Album', shuffle: false, repeat: 'off'}};
    const W = nuovo({ls: NON_TUTTO, altri: [IPAD]}).carica();
    W.avanza(1300);
    apriBrani(W);
    W.tocca(W.riga('r1'));
    W.avanza(2000);
    W.nascondi();
    W.avanza(2000);
    W.manda1({azione: 'next'});
    ok(W.finche(() => W.id() === 'r2' && W.suona(), 2000) >= 0, '«avanti» da lontano, in tasca: ' + stato(W));
    W.manda1({azione: 'seek', t: 10});
    W.avanza(500);
    ok(Math.abs(W.L.currentTime - 10.4) < 0.6, '«vai a 10 s» da lontano: ' + W.L.currentTime);
    W.manda1({azione: 'preferito', id: 'r5', on: true});
    W.avanza(500);
    ok(W.A.lib.brano('r5').fav === true, '«preferito» da lontano');
    W.manda1({azione: 'suona', coda: ['5', '6'], t: 3});
    ok(W.finche(() => W.id() === 'r5' && W.suona(), 2000) >= 0, '«suona» da lontano: ' + stato(W));
    ok(W.L.currentTime > 2.5 && W.L.currentTime < 5, '«suona» dal secondo 3: ' + W.L.currentTime);
    W.manda1({azione: 'pause'});
    W.avanza(1000);
    ok(!W.suona() && !W.m.stato().voluta, '«pausa» da lontano: ' + stato(W));
    W.avanza(12000);
    ok(W.sospesa, 'in pausa e in tasca iOS la sospende');
    W.mostra();
    W.avanza(1500);
    W.manda1({azione: 'play'});
    ok(W.finche(() => W.suona(), 2000) >= 0, '«play» da lontano con l\'app aperta: ' + stato(W));
    ok(W.diario('comando').length >= 6, 'comandi nel diario: ' + W.diario('comando').length);
    const ultimo = W.stati[W.stati.length - 1].stato;
    ok(ultimo.brano && ultimo.brano.sid === '5' && ultimo.coda.join() === '5,6', 'lo stato mandato al Mac: ' + JSON.stringify(ultimo).slice(0, 200));
    // da qui si comanda l'iPad
    W.tocca('#mini .mtap');
    ok(W.$('np').classList.contains('on'), 'il lettore grande non si apre');
    W.tocca('#npBtDisp');
    W.avanza(300);
    W.voce('iPad di casa');
    W.voce('Comanda iPad di casa');
    W.avanza(300);
    ok(W.testo('#npT') === 'Eco' && !W.$('npRc').hidden, 'il lettore non mostra l\'iPad: ' + W.testo('#npT'));
    W.tocca('#npPP');
    W.avanza(300);
    const c = W.comandiAltri[W.comandiAltri.length - 1] || {};
    ok(c.a === 'ipad1' && c.azione === 'toggle', 'il tasto play non va all\'iPad: ' + JSON.stringify(c));
    ok(W.suona(), 'comandando l\'iPad la musica di qui si è fermata');
    W.tocca('#npRc [data-a="rc-qui"]');
    ok(W.finche(() => W.suona() && W.id() === 'r5' && W.L.currentTime > 11.5, 2000) >= 0, '«Ascolta qui»: ' + stato(W) + ' t=' + W.L.currentTime);
    ok(W.comandiAltri.some(x => x.azione === 'pause'), '«Ascolta qui» non ferma l\'iPad');
    ok(!W.A.rc.attivo(), 'dopo «Ascolta qui» si comanda ancora l\'iPad');
    W.tocca('#npBtDisp');
    W.avanza(300);
    W.voce('iPad di casa');
    W.voce('Passa la mia musica a iPad di casa');
    W.avanza(600);
    const s = W.comandiAltri[W.comandiAltri.length - 1] || {};
    ok(s.azione === 'suona' && s.coda && s.coda[0] === '5' && s.t > 11, '«Riproduci su» manda: ' + JSON.stringify(s));
    ok(!W.m.stato().voluta, 'dopo «Riproduci su» qui suona ancora');
    pulito(W);
  });

  const TESTO1 = {stato: 'ok', v: 1, fonte: 'lrclib', righe: [
    {t: 2, testo: 'Prima riga', parole: [{t: 2, testo: 'Prima '}, {t: 3, testo: 'riga'}]},
    {t: 6, testo: 'Seconda riga'}, {t: 10, testo: 'Terza riga'}, {t: 15, testo: 'Quarta riga'}, {t: 20, testo: 'Quinta riga'}]};
  const TESTO2 = {stato: 'ok', v: 1, fonte: 'lrclib', righe: [{t: 1, testo: 'Vento'}, {t: 4, testo: 'Sabbia'}, {t: 8, testo: 'Mare'}]};
  prova('testo sincronizzato: segue la musica, non disegna a schermo spento, senza Mac c\'è quello salvato', () => {
    const W = nuovo({ls: NON_TUTTO, testi: {'1': TESTO1, '2': TESTO2}}).carica();
    W.avanza(1300);
    apriBrani(W);
    W.tocca(W.riga('r1'));
    W.avanza(1000);
    W.tocca('#mini .mtap');
    W.tocca('#npBtTesto');
    W.avanza(300);
    ok(W.tutti('#npTesto .r').length === 5, 'righe del testo: ' + W.tutti('#npTesto .r').length + ' «' + W.testo('#npTesto').slice(0, 80) + '»');
    ok(W.finche(() => W.L.currentTime >= 6.5, 10000) >= 0, 'la musica non va avanti');
    W.avanza(100);
    const accesa = () => { const r = W.uno('#npTesto .r.on'); return r ? +r.dataset.i : -1; };
    ok(accesa() === 1, 'a ' + W.L.currentTime.toFixed(1) + ' s è accesa la riga ' + accesa() + ' invece della 2ª');
    const p = W.uno('#npTesto .r[data-i="0"] .w').style.getPropertyValue('--p');
    ok(p === '100.0%', 'la luce sulle parole della prima riga: ' + p);
    W.nascondi();
    W.avanza(6000);
    ok(W.rafNascosti === 0, 'disegnato ' + W.rafNascosti + ' volte a schermo spento');
    ok(W.suona(), 'a schermo spento la musica si è fermata');
    W.mostra();
    W.avanza(100);
    ok(accesa() === 2 || accesa() === 3, 'al ritorno la riga accesa è la ' + accesa() + ' a ' + W.L.currentTime.toFixed(1) + ' s');
    W.tocca('#npTesto .r[data-i="4"]');
    W.avanza(100);
    ok(Math.abs(W.L.currentTime - 20) < 0.5 && accesa() === 4, 'un tocco sulla riga non porta la musica lì: ' + W.L.currentTime);
    ok(W.archivio('am-testi', 'testi').has('s:2'), 'il testo del brano dopo non è sul telefono');
    W.cadeMac();
    W.tocca('#npNext');
    ok(W.finche(() => W.id() === 'r2' && W.suona(), 1500) >= 0, 'Brezza (sul telefono) non suona con il Mac spento: ' + stato(W));
    W.avanza(300);
    ok(W.tutti('#npTesto .r').length === 3, 'con il Mac spento il testo salvato non arriva subito: «' + W.testo('#npTesto').slice(0, 80) + '»');
    W.tocca('[data-a="testo-piu"]');
    ok(W.A.testo.ritardo() === 0.1, 'sincronia del testo: ' + W.A.testo.ritardo());
    // in tasca, con il testo aperto, il brano cambia: niente righe né fotogrammi finché non si guarda, poi il testo giusto
    W.nascondi();
    const scritte = W.scrittureNascoste.length;
    W.schermata('nexttrack');
    ok(W.finche(() => W.id() === 'r3' && W.suona(), 1500) >= 0, 'avanti in tasca (Cielo, sul telefono): ' + stato(W));
    W.avanza(3000);
    ok(W.rafNascosti === 0 && W.scrittureNascoste.length === scritte, 'testo disegnato in tasca: ' + W.rafNascosti + ' fotogrammi, ' +
      W.scrittureNascoste.slice(scritte, scritte + 5).join(', '));
    W.mostra();
    W.avanza(100);
    ok(!W.tutti('#npTesto .r').length && /Carico il testo|Nessun testo/.test(W.testo('#npTesto')), 'al ritorno il testo è ancora quello di prima: «' +
      W.testo('#npTesto').slice(0, 80) + '»');
    W.avanza(3000);   // il Mac aveva già detto «nessun testo» (con i prossimi brani): resta quello, LRCLIB non si richiede
    ok(/Nessun testo per questo brano/.test(W.testo('#npTesto')), 'il testo che non c\'è: «' + W.testo('#npTesto').slice(0, 80) + '»');
    ok(!W.chiestiLrclib.length, 'LRCLIB richiesto dopo il «nessun testo» del Mac: ' + W.chiestiLrclib[0]);
    pulito(W);
  });

  // 11/12/2026, Samuele: «Trova anche un modo di mantenere il karaoke in locale senza bisogno del Mac»
  prova('karaoke senza Mac: la scorta prende da LRCLIB i testi di tutti i brani sul telefono, poi suonano anche senza rete', () => {
    const fs = {}, metas = BRANI.slice(0, 4).map(metaDi);
    metas.forEach(m => { fs[m.id] = {size: 1e6, type: 'audio/mpeg', _durata: m.duration}; });
    const mem = memoriaCon(BRANI.map(metaDi), fs, NON_TUTTO);
    const W = nuovo({memoria: mem, mac: 'giu', lrclib: {
      Cielo: {trackName: 'Cielo', duration: 35, syncedLyrics: '[ar:Lucio Dalla]\n[00:01.00]Cielo che ci guardi\n[00:05.50]e non dici niente\n[00:12.00]Cielo che ci guardi'},
      Duna: {trackName: 'Duna', duration: 90, syncedLyrics: '[00:01.00]fuori tempo', plainLyrics: 'Sabbia e vento\n\nancora sabbia'},
      Alba: {trackName: 'Alba', duration: 30, instrumental: true}}});
    W.Blob.prototype.constructor = W.Blob;
    Object.keys(fs).forEach(k => Object.setPrototypeOf(fs[k], W.Blob.prototype));
    W.carica();
    W.avanza(40000);   // la scorta parte dopo 20 s: un brano ogni 1,5 s
    const T = W.archivio('am-testi', 'testi'), j = k => (T.get(k) || {}).j || {};
    ok(j('s:3').stato === 'ok' && j('s:3').fonte === 'lrclib' && j('s:3').righe.length === 3, 'Cielo: ' + JSON.stringify(j('s:3')).slice(0, 200));
    const r0 = j('s:3').righe[0];
    ok(r0.t === 1 && r0.parole && r0.parole.length === 4 && r0.parole[0].t === 1 && r0.parole[3].t > r0.parole[2].t && r0.parole[3].fine <= 5.5,
      'parole stimate della prima riga: ' + JSON.stringify(r0));
    ok(j('s:4').stato === 'ok' && j('s:4').righe.length === 3 && j('s:4').righe[0].t === null, 'Duna (durata diversa: il testo senza tempi): ' + JSON.stringify(j('s:4')).slice(0, 200));
    ok(j('s:1').stato === 'strumentale', 'Alba strumentale: ' + JSON.stringify(j('s:1')));
    ok(T.has('n:2') && !T.has('s:2'), 'Brezza senza testo: ' + JSON.stringify(Array.from(T.keys())));
    ok(!W.chiestiLrclib.some(u => /Eco|Faro/.test(u)), 'chiesti i testi di brani che non sono sul telefono');
    const chiesti = W.chiestiLrclib.length;
    W.avanza(70000);
    ok(W.chiestiLrclib.length === chiesti, 'la scorta richiede brani già fatti: ' + W.chiestiLrclib.slice(chiesti, chiesti + 3).join(' '));
    // ora anche senza rete: il testo si vede subito, con la luce sulle parole
    W.rete.lrclib = 'giu';
    W.N.onLine = false;
    apriBrani(W);
    W.tocca(W.riga('r3'));
    ok(W.finche(() => W.suona() && W.id() === 'r3', 1500) >= 0, 'Cielo dal telefono non suona: ' + stato(W));
    W.tocca('#mini .mtap');
    W.tocca('#npBtTesto');
    W.avanza(300);
    ok(W.tutti('#npTesto .r').length === 3 && W.tutti('#npTesto .r .w').length >= 8, 'testo senza rete: «' + W.testo('#npTesto').slice(0, 120) + '»');
    ok(/Testo da LRCLIB/.test(W.testo('#npTesto')), 'manca la fonte: «' + W.testo('#npTesto').slice(-60) + '»');
    pulito(W);
  });

  prova('karaoke: con il Mac la scorta prende i testi dal Mac (non da LRCLIB) e li tiene sul telefono', () => {
    const fs = {};
    BRANI.slice(0, 3).map(metaDi).forEach(m => { fs[m.id] = {size: 1e6, type: 'audio/mpeg', _durata: m.duration}; });
    const mem = memoriaCon(BRANI.map(metaDi), fs, NON_TUTTO);
    const W = nuovo({memoria: mem, testi: {'1': TESTO1, '2': {stato: 'in arrivo'}}});
    W.Blob.prototype.constructor = W.Blob;
    Object.keys(fs).forEach(k => Object.setPrototypeOf(fs[k], W.Blob.prototype));
    W.carica();
    W.avanza(30000);
    const T = W.archivio('am-testi', 'testi');
    ok(T.has('s:1') && T.has('s:3') && !T.has('s:2'), 'testi dal Mac: ' + JSON.stringify(Array.from(T.keys())));
    ok(['1', '2', '3'].every(x => W.chiestiTesti.indexOf(x) >= 0) && W.chiestiTesti.indexOf('4') < 0, 'chiesti al Mac: ' + W.chiestiTesti.join(','));
    ok(!W.chiestiLrclib.length, 'con il Mac collegato il telefono chiede a LRCLIB: ' + W.chiestiLrclib[0]);
    W.testi['2'] = TESTO2;   // «in arrivo»: il Mac l'ha trovato, al prossimo giro (un minuto) arriva
    W.avanza(65000);
    ok(T.has('s:2'), 'il testo «in arrivo» non è arrivato al giro dopo');
    W.tocca('#tabs button[data-t="libreria"]');
    W.tocca('#view [data-a="vai"][data-p="scaricati"]');
    W.avanza(500);
    ok(/Karaoke senza rete: 3 brani pronti sul telefono\./.test(W.testo('#view')), '«Sul telefono»: «' + W.testo('#view').slice(0, 400) + '»');
    pulito(W);
  });

  prova('karaoke dal file del brano: LRC (ritornello, offset, parole a tempo), SYLT e USLT dei tag ID3', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    const X = W.A.testo;
    const R = X.lrc('[ti:Prova]\n[offset:+500]\n[00:10.00][00:30.00]Ritornello qui\n[00:20.50]<00:20.50>Una <00:21.00>riga <00:22.00>bella <00:23.00>\nsenza tempo');
    ok(R.length === 3 && R[0].t === 9.5 && R[2].t === 29.5 && R[0].testo === 'Ritornello qui', 'LRC: ' + JSON.stringify(R));
    ok(R[1].parole && R[1].parole.length === 3 && R[1].parole[1].t === 20.5 && R[1].fine === 22.5 && R[1].testo === 'Una riga bella', 'parole a tempo: ' + JSON.stringify(R[1]));
    ok(X.eLrc('[00:01.00]a\n[00:02.00]b\nc') && !X.eLrc('solo testo\naltra riga'), 'riconoscere un LRC');
    // un tag ID3v2.3: USLT (UTF-16 con BOM) e SYLT (latin-1, millisecondi, righe che cominciano con «\n»)
    const by = [];
    const str = x => { for (const c of x) by.push(c.charCodeAt(0)); };
    const u32 = n => { by.push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255); };
    const frame = (id, corpo) => { str(id); u32(corpo.length); by.push(0, 0); corpo.forEach(b => by.push(b)); };
    const uslt = [1, 105, 116, 97, 0xff, 0xfe, 0, 0, 0xff, 0xfe];
    for (const c of 'Già vista\nancora') { uslt.push(c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8); }
    const sylt = [0, 105, 116, 97, 2, 1, 0];
    [['Ciao ', 1000], ['mondo', 1500], ['\nSecondo ', 4000], ['verso', 4600]].forEach(v => { for (const c of v[0]) sylt.push(c.charCodeAt(0)); sylt.push(0, (v[1] >>> 24) & 255, (v[1] >>> 16) & 255, (v[1] >>> 8) & 255, v[1] & 255); });
    const corpo = [];
    by.length = 0;
    frame('USLT', uslt); frame('SYLT', sylt);
    corpo.push.apply(corpo, by);
    const n = corpo.length, tag = [73, 68, 51, 3, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127].concat(corpo);
    const x = X.id3(new Uint8Array(tag));
    ok(x.uslt.length === 1 && x.uslt[0] === 'Già vista\nancora', 'USLT: ' + JSON.stringify(x.uslt));
    ok(x.sylt && x.sylt.length === 2 && x.sylt[0].testo === 'Ciao mondo' && x.sylt[0].t === 1 && x.sylt[1].t === 4 && x.sylt[1].parole[1].t === 4.6,
      'SYLT: ' + JSON.stringify(x.sylt));
    const S = X.stima([{t: 1, testo: 'una due tre quattro'}, {t: 9, testo: 'fine'}]);
    ok(S[0].parole.length === 4 && S[0].parole[0].t === 1 && S[0].parole[3].fine < 9 && S[0].parole[3].fine > 2.5, 'parole stimate: ' + JSON.stringify(S[0]));
    pulito(W);
  });

  // 12/12/2026, Samuele: «Ora è sparito il karaoke, toglilo SOLO quando l'app potrebbe funzionare male e chiudersi,
  // altrimenti lascialo attivo nel modo meno problematico per la ram del telefono». Conta solo la chiusura di iOS con il
  // karaoke aperto e a schermo (la memoria del telefono finita); in tasca il karaoke non disegna, e quella non conta
  prova('karaoke sempre acceso: leggero dopo una chiusura di iOS a karaoke aperto, in pausa solo alla seconda, poi torna da solo', () => {
    const testi = {'1': TESTO1, '2': TESTO2}, CROLLO = 'karaoke: iOS ha chiuso l\'app mentre era aperto';
    const vivo = W => JSON.parse(W.memoria.ls.get('am-vivo') || '{}');
    const accesa = W => { const r = W.uno('#npTesto .r.on'); return r ? +r.dataset.i : -1; };
    const chiestiTesti = W => W.richieste.filter(u => /api\/extra\/testi/.test(u));
    // riaperta un minuto dopo la chiusura (o «dopo» ms): «Tocca per riprendere», poi il lettore, che si riapre sul testo
    const riapri = (prima, dopo) => {
      const W = nuovo({memoria: prima.memoria, testi, ora: prima.ora + (dopo || 60000)}).carica();
      W.avanza(2000);
      W.tocca('#tocca');
      ok(W.finche(() => W.suona(), 1500) >= 0, 'riaperta, la musica non riparte: ' + stato(W));
      W.tocca('#mini .mtap');
      W.avanza(300);
      return W;
    };
    // 0. il telefono com'è: la vecchia app chiusa di colpo con il suo karaoke a schermo (la sua scatola nera dice
    // «testo»). Non conta: il karaoke nuovo parte pieno
    const VECCHIA = {t: BASE - 60000, suona: true, id: 'r1', pos: 12, tel: false, dl: true, np: true, testo: true, x: '', mixer: 'running',
      fuori: false, nascosta: false, srv: true};
    const W = nuovo({ls: Object.assign({'am-vivo': VECCHIA}, NON_TUTTO), testi}).carica();
    W.avanza(1300);
    ok(W.A.testo.modo() === 'pieno' && !W.diario(CROLLO).length, 'una chiusura della vecchia app conta per il karaoke nuovo: ' + W.A.testo.modo());
    apriBrani(W);
    W.tocca(W.riga('r1'));
    W.avanza(1000);
    W.tocca('#mini .mtap');
    W.tocca('#npBtTesto');
    W.avanza(300);
    ok(W.A.testo.modo() === 'pieno' && W.tutti('#npTesto .r').length === 5 && W.tutti('#npTesto .r .w').length === 2 && !W.$('npLingua').hidden,
      'karaoke pieno: ' + W.A.testo.modo() + ' «' + W.testo('#npTesto').slice(0, 80) + '»');
    ok(chiestiTesti(W).some(u => /testi\/1\?lingua=it/.test(u)), 'pieno: la traduzione non si chiede: ' + chiestiTesti(W).join(' '));
    ok(vivo(W).karaoke === true && vivo(W).nascosta === false, 'la scatola nera non sa che il karaoke è aperto: ' + JSON.stringify(vivo(W)));
    // 1. in tasca, con il karaoke aperto, iOS chiude l'app: non conta
    W.nascondi();
    W.avanza(3500);
    ok(vivo(W).nascosta === true, 'la scatola nera non sa che l\'app è nascosta: ' + JSON.stringify(vivo(W)));
    const T = riapri(W);
    ok(T.A.testo.modo() === 'pieno' && !T.diario(CROLLO).length, 'una chiusura in tasca toglie il karaoke pieno: ' + T.A.testo.modo());
    ok(T.tutti('#npTesto .r .w').length === 2, 'riaperta, il karaoke non è pieno: «' + T.testo('#npTesto').slice(0, 80) + '»');
    T.avanza(3500);
    pulito(T);
    // 2. a schermo, con il karaoke aperto, iOS chiude l'app (la memoria finita): il karaoke resta, leggero. Riaperta
    // due ore dopo
    const W2 = riapri(T, 2 * 3600e3);
    ok(W2.A.testo.modo() === 'leggero' && W2.diario(CROLLO).length === 1, 'dopo la chiusura a karaoke aperto: ' + W2.A.testo.modo() + ', nel diario ' +
      W2.diario(CROLLO).length);
    ok(W2.tutti('#npTesto .r').length === 5 && !W2.tutti('#npTesto .w').length, 'leggero: righe ' + W2.tutti('#npTesto .r').length +
      ', parole una per una ' + W2.tutti('#npTesto .w').length);
    ok(/Karaoke leggero fino alle \d\d:\d\d/.test(W2.testo('#npTesto')), 'leggero: manca la nota: «' + W2.testo('#npTesto').slice(-120) + '»');
    ok(W2.$('npLingua').hidden && !W2.$('npTBar').hidden, 'leggero: la traduzione si sceglie ancora, o manca la sincronia');
    ok(chiestiTesti(W2).length && !chiestiTesti(W2).some(u => /lingua=/.test(u)), 'leggero: chiesta la traduzione: ' + chiestiTesti(W2).join(' '));
    W2.tocca('#npTesto .r[data-i="0"]');   // un tocco su una riga porta la musica lì, anche leggero
    const fotogrammi = W2.nRaf;
    ok(W2.finche(() => W2.L.currentTime >= 6.5, 10000) >= 0, 'la musica non va avanti');
    W2.avanza(300);
    ok(accesa(W2) === 1, 'leggero: a ' + W2.L.currentTime.toFixed(1) + ' s è accesa la riga ' + accesa(W2) + ' invece della 2ª');
    ok(W2.nRaf === fotogrammi, 'leggero: disegnato a ogni fotogramma (' + (W2.nRaf - fotogrammi) + ')');
    W2.schermata('pause');
    W2.avanza(25000);   // la scorta dei testi parte 20 s dopo l'avvio: leggero aspetta
    ok(W2.A.testo.scortaStato().con === -1, 'leggero: la scorta dei testi è partita');
    W2.schermata('play');
    W2.avanza(3500);
    ok(W2.suona() && vivo(W2).karaoke === true, 'leggero: la scatola nera non conta il karaoke: ' + JSON.stringify(vivo(W2)));
    pulito(W2);
    // 3. di nuovo nello stesso giorno: karaoke in pausa (la musica va), con «Riaccendi adesso»
    const W3 = riapri(W2), d3 = W3.diario(CROLLO);   // il diario resta sul telefono: c'è anche la chiusura di prima
    ok(W3.A.testo.modo() === 'pausa' && d3.length === 2 && d3[1].chiusure === 2 && d3[1].modo === 'pausa', 'dopo la seconda chiusura: ' +
      W3.A.testo.modo() + ' ' + JSON.stringify(d3));
    ok(/Karaoke in pausa fino alle \d\d:\d\d/.test(W3.testo('#npTesto')) && W3.uno('#npTesto [data-a="karaoke-riaccendi"]'),
      'pausa: «' + W3.testo('#npTesto').slice(0, 160) + '»');
    ok(W3.$('npTBar').hidden && !W3.tutti('#npTesto .r').length, 'pausa: restano le righe o i tasti del testo');
    W3.tocca('#npNext');   // il brano dopo: il karaoke resta in pausa, e il suo testo non si chiede
    ok(W3.finche(() => W3.suona() && W3.id() === 'r2', 1500) >= 0, 'pausa: il brano dopo non suona: ' + stato(W3));
    W3.avanza(3500);
    ok(/Karaoke in pausa/.test(W3.testo('#npTesto')) && !W3.tutti('#npTesto .r').length, 'pausa, brano dopo: «' + W3.testo('#npTesto').slice(0, 80) + '»');
    ok(W3.suona() && vivo(W3).karaoke === false, 'pausa: la musica si è fermata, o la scatola nera conta il karaoke: ' + JSON.stringify(vivo(W3)));
    ok(!chiestiTesti(W3).length, 'pausa: chiesti dei testi: ' + chiestiTesti(W3).join(' '));
    W3.tocca('[data-a="np-chiudi"]');
    W3.tocca('#tabs button[data-t="libreria"]');
    W3.tocca('#view [data-a="vai"][data-p="scaricati"]');
    W3.avanza(500);
    ok(/Karaoke in pausa fino alle \d\d:\d\d( di domani)?: iOS ha chiuso l'app mentre era aperto/.test(W3.testo('#view')),
      '«Sul telefono»: «' + W3.testo('#view').slice(0, 400) + '»');
    W3.tocca('#mini .mtap');
    W3.avanza(300);
    // un giorno dopo la prima chiusura, con l'app rimasta aperta: torna leggero, fino a un giorno dopo la seconda
    const cr = JSON.parse(W3.memoria.ls.get('am-karaoke')).crolli.slice().sort((a, b) => a - b);
    const hhmm = t => { const d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); };
    W3.ora = cr[0] + 24 * 3600e3 + 60000 - BASE;
    W3.avanza(100);
    ok(cr.length === 2 && W3.A.testo.modo() === 'leggero' && W3.A.testo.fino().indexOf(hhmm(cr[1] + 24 * 3600e3)) >= 0,
      'un giorno dopo la prima chiusura: ' + W3.A.testo.modo() + ' fino ' + W3.A.testo.fino() + ' (un giorno dopo la seconda: ' + hhmm(cr[1] + 24 * 3600e3) + ')');
    W3.tocca('#npTesto [data-a="karaoke-riaccendi"]');
    W3.avanza(300);
    ok(W3.A.testo.modo() === 'leggero' && W3.tutti('#npTesto .r').length === 3 && W3.diario('karaoke riacceso a mano').length === 1,
      'Riaccendi: ' + W3.A.testo.modo() + ' «' + W3.testo('#npTesto').slice(0, 80) + '»');
    ok(!W3.$('npTBar').hidden && W3.$('npLingua').hidden, 'riacceso: mancano i tasti della sincronia, o c\'è la traduzione');
    W3.avanza(3500);
    ok(vivo(W3).karaoke === true, 'riacceso: la scatola nera non conta il karaoke');
    // un giorno dopo l'ultima chiusura, con l'app rimasta aperta: torna pieno senza riaprirla (luce a ogni fotogramma)
    W3.ora += 24 * 3600e3;
    W3.avanza(300);
    const f3 = W3.nRaf;
    W3.avanza(500);
    ok(W3.A.testo.modo() === 'pieno' && W3.nRaf > f3, 'un giorno dopo, con l\'app aperta: ' + W3.A.testo.modo() + ', fotogrammi ' + (W3.nRaf - f3));
    W3.tocca('[data-a="np-chiudi"]');
    W3.tocca('#mini .mtap');
    W3.avanza(300);
    ok(!W3.$('npLingua').hidden && !/Karaoke leggero/.test(W3.testo('#npTesto')) && W3.tutti('#npTesto .r').length === 3,
      'un giorno dopo, riaperto il lettore: «' + W3.testo('#npTesto').slice(0, 120) + '»');
    pulito(W3);
    // 4. riaperta più di un giorno dopo l'ultima chiusura: pieno, scorta compresa
    const W4 = nuovo({memoria: W3.memoria, testi, ora: W3.ora + 25 * 3600e3}).carica();
    W4.avanza(1300);
    ok(W4.A.testo.modo() === 'pieno' && W4.diario(CROLLO).length === 2 && JSON.parse(W4.memoria.ls.get('am-karaoke')).crolli.length === 0,
      'dopo un giorno: ' + W4.A.testo.modo() + ' ' + W4.memoria.ls.get('am-karaoke'));
    apriBrani(W4);
    W4.tocca(W4.riga('r1'));
    W4.avanza(1000);
    W4.tocca('#mini .mtap');
    W4.avanza(300);
    ok(W4.tutti('#npTesto .r .w').length === 2 && !W4.$('npLingua').hidden && !/Karaoke leggero/.test(W4.testo('#npTesto')),
      'dopo un giorno il karaoke non è pieno: «' + W4.testo('#npTesto').slice(0, 80) + '»');
    W4.avanza(21000);
    ok(W4.A.testo.scortaStato().con >= 0, 'dopo un giorno la scorta dei testi non riparte');
    pulito(W4);
  });

  prova('karaoke rotto (il suo script non è partito): il lettore si apre lo stesso, sulla copertina, e la musica va', () => {
    const W = nuovo({ls: Object.assign({'am-np-modo': 'testo'}, NON_TUTTO), primaDellAvvio: G => { delete G.A.testo; }}).carica();
    W.avanza(1300);
    ok(W.$('npBtTesto').hidden, 'senza il karaoke c\'è ancora il suo tasto');
    apriBrani(W);
    W.tocca(W.riga('r2'));
    ok(W.finche(() => W.suona() && W.id() === 'r2', 1500) >= 0, 'senza il karaoke non suona: ' + stato(W));
    W.tocca('#mini .mtap');
    W.avanza(300);
    ok(W.$('np').classList.contains('on') && !W.$('npArt').hidden && W.$('npTesto').hidden && W.$('npTBar').hidden,
      'senza il karaoke il lettore non si apre sulla copertina');
    ok(W.memoria.ls.get('am-np-modo') === '"testo"', 'la scelta del testo si è persa: ' + W.memoria.ls.get('am-np-modo'));
    W.tocca('#npNext');
    ok(W.finche(() => W.suona() && W.id() === 'r3', 1500) >= 0, 'senza il karaoke il brano dopo non suona: ' + stato(W));
    W.avanza(3500);
    ok(JSON.parse(W.memoria.ls.get('am-vivo')).karaoke === false, 'scatola nera: ' + W.memoria.ls.get('am-vivo'));
    pulito(W);
  });

  prova('karaoke dal file, leggero per la memoria: dal brano si leggono poche centinaia di byte, mai la copertina né l\'audio', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    const unisci = L => { let n = 0; L.forEach(x => { n += x.length; }); const b = new Uint8Array(n); let o = 0; L.forEach(x => { b.set(x, o); o += x.length; }); return b; };
    const byte = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
    const n32 = (n, ss) => new Uint8Array(ss ? [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127] : [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
    // un file finto che conta i byte letti davvero (quelli che entrano in memoria)
    const file = b => {
      const f = {size: b.length, letti: 0, slice(a, z) {
        const s = b.subarray(Math.max(0, a), Math.min(b.length, z == null ? b.length : z));
        return {size: s.length, arrayBuffer: () => { f.letti += s.length; return W.Promessa.resolve(s.slice().buffer); }};
      }};
      return f;
    };
    const leggi = f => { let r = 'niente'; W.A.testo.dalFile(f).then(x => { r = x; }); W.drena(); return r; };
    const COPERTINA = new Uint8Array(2e6), AUDIO = new Uint8Array(1e6);
    // MP3: il tag ID3 (v2.3 e v2.4) con la copertina (2 MB) prima dei testi, poi l'audio
    const sylt = [0, 105, 116, 97, 2, 1, 0];
    [['Ciao ', 1000], ['mondo', 1500], ['\nSecondo ', 4000], ['verso', 4600]].forEach(v => {
      for (const c of v[0]) sylt.push(c.charCodeAt(0));
      sylt.push(0); Array.prototype.push.apply(sylt, Array.from(n32(v[1])));
    });
    const uslt = unisci([new Uint8Array([0, 105, 116, 97, 0]), byte('Una riga\naltra riga')]);
    const apic = unisci([byte('\0image/jpeg\0\x03\0'), COPERTINA]);
    const mp3 = (v, conTesto) => {
      const fr = (id, c) => unisci([byte(id), n32(c.length, v === 4), new Uint8Array(2), c]);
      const corpo = unisci([fr('APIC', apic)].concat(conTesto ? [fr('USLT', uslt), fr('SYLT', new Uint8Array(sylt))] : [], [new Uint8Array(512)]));
      return unisci([byte('ID3'), new Uint8Array([v, 0, 0]), n32(corpo.length, true), corpo, AUDIO]);
    };
    [3, 4].forEach(v => {
      const f = file(mp3(v, true)), j = leggi(f);
      ok(j && j.stato === 'ok' && j.fonte === 'file' && j.righe.length === 2 && j.righe[0].testo === 'Ciao mondo' && j.righe[1].t === 4,
        'ID3v2.' + v + ': ' + JSON.stringify(j).slice(0, 200));
      ok(f.letti < 4096, 'ID3v2.' + v + ': letti ' + f.letti + ' byte su ' + f.size + ' (la copertina?)');
    });
    const senza = file(mp3(3, false));
    ok(leggi(senza) === null && senza.letti < 4096, 'MP3 senza testo: letti ' + senza.letti + ' byte');
    // un tag «desincronizzato» per intero (ID3v2.3) si legge solo se è piccolo: con la copertina dentro no
    const des = mp3(3, true);
    des[5] = 0x80;
    const fd = file(des);
    ok(leggi(fd) === null && fd.letti < 4096, 'tag desincronizzato grande: letti ' + fd.letti + ' byte');
    // M4A: l'audio (mdat) prima di tutto, la copertina (covr) prima del testo (©lyr)
    const box = (nome, c) => unisci([n32(8 + c.length), byte(nome), c]);
    const lyr = box('data', unisci([new Uint8Array([0, 0, 0, 1, 0, 0, 0, 0]), byte('[00:01.00]Prima riga\n[00:03.00]Seconda riga')]));
    const ilst = box('ilst', unisci([box('covr', box('data', unisci([new Uint8Array(8), COPERTINA]))), box('\xa9lyr', lyr)]));
    const moov = box('moov', unisci([box('mvhd', new Uint8Array(100)), box('trak', new Uint8Array(300000)),
      box('udta', box('meta', unisci([new Uint8Array(4), box('hdlr', new Uint8Array(25)), ilst])))]));
    const fm = file(unisci([box('ftyp', byte('M4A \0\0\0\0isomM4A ')), box('mdat', AUDIO), moov])), jm = leggi(fm);
    ok(jm && jm.stato === 'ok' && jm.righe.length === 2 && jm.righe[1].testo === 'Seconda riga' && jm.righe[1].t === 3, 'M4A: ' + JSON.stringify(jm).slice(0, 200));
    ok(fm.letti < 4096, 'M4A: letti ' + fm.letti + ' byte su ' + fm.size + ' (la copertina, l\'audio?)');
    pulito(W);
  });

  // 11/12/2026, Samuele: «Crea una versione che mi faccia scaricare anche localmente tutta la libreria del Mac»
  prova('Mac spento: «Scarica tutta la musica» prende dal cloud i brani che ha; tornato il Mac, li sostituisce con il suo file', () => {
    const ora = BASE / 1000;
    const ls = {'am-cloud': {url: CLOUD, g: 'g-prova', scade: ora + 80 * 86400, preso: BASE - 3600e3, disp: ['2', '3'], letto: BASE - 3600e3, giu: 0},
      'am-io': {ruolo: 'proprietario', persona: null}, 'am-tutto': true, 'am-tutto-2': true, 'am-testi-scorta': false};
    const mem = memoriaCon(BRANI.map(metaDi), {}, ls);
    const W = nuovo({memoria: mem, mac: 'giu', cloudBrani: ['2', '3']});
    W.carica();
    W.avanza(15000);
    ok(W.scaricatiCloud.indexOf('2') >= 0 && W.scaricatiCloud.indexOf('3') >= 0, 'dal cloud: ' + W.scaricatiCloud.join(','));
    ok(W.A.lib.saved.has('r2') && W.A.lib.saved.has('r3') && W.A.lib.saved.size === 2, 'sul telefono: ' + Array.from(W.A.lib.saved).join(','));
    ok(W.A.scarica.stato().daCloud === 2, 'brani dal cloud ricordati: ' + W.A.scarica.stato().daCloud);
    W.rete.mac = 'ok';
    W.mostra && W.nascondi && (W.nascondi(), W.mostra());
    W.avanza(60000);
    ok(W.A.lib.saved.size === 6, 'tornato il Mac, non scarica il resto: ' + Array.from(W.A.lib.saved).join(','));
    ok(W.richieste.indexOf('GET api/musica/file/2') >= 0 && W.richieste.indexOf('GET api/musica/file/3') >= 0, 'i brani del cloud non diventano il file del Mac');
    ok(W.A.scarica.stato().daCloud === 0, 'ancora segnati come dal cloud: ' + W.A.scarica.stato().daCloud);
    pulito(W);
  });

  prova('aggiungi dal disco: senza Mac i brani scelti restano sul telefono; quelli del catalogo non si doppiano', () => {
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi), {}, Object.assign({'am-testi-scorta': false}, NON_TUTTO)), mac: 'giu'});
    W.carica(); W.avanza(2000);
    const cc = s => Array.from(s).map(c => c.charCodeAt(0) & 255), l4 = n => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
    const fr = (id, d) => cc(id).concat(l4(d.length), [0, 0], d), u16 = s => [1, 0xff, 0xfe].concat(...Array.from(s).map(c => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8]));
    const jpg = [0xff, 0xd8].concat(new Array(300).fill(7));
    const tag = (...f) => { const c = [].concat(...f); return cc('ID3').concat([3, 0, 0, (c.length >> 21) & 127, (c.length >> 14) & 127, (c.length >> 7) & 127, c.length & 127], c); };
    const file = (name, byte, durata) => { const f = new W.Blob([Uint8Array.from(byte.concat(new Array(500).fill(0)))]); f.name = name; f._durata = durata; return f; };
    const nuovoF = file('07 traccia.mp3', tag(fr('TIT2', u16('Perché no')), fr('TPE1', [0].concat(cc('Gruppo Nuovo'))), fr('TALB', [0].concat(cc('Disco'))),
      fr('TRCK', [0].concat(cc('7/12'))), fr('APIC', [0].concat(cc('image/jpeg'), [0, 3, 0], jpg))), 200);
    const b = BRANI[0];
    const gemello = file('x.mp3', tag(fr('TIT2', [0].concat(cc(b.title))), fr('TPE1', [0].concat(cc(b.artist)))), b.duration);
    const senza = file('03 - Autore - Canzone.wav', cc('RIFF'), 100), testo = file('note.txt', [1], 1);
    W.tocca('#view [data-p="scaricati"]'); W.avanza(400);
    W.tocca('#view [data-a="disco-scegli"]');
    const inp = W.$('discoIn');
    ok(inp && inp.multiple && /\.flac/.test(inp.accept), 'la scelta dei file non c\'è');
    inp.files = [nuovoF, gemello, senza, testo];
    W.manda(inp, 'change'); W.avanza(5000);
    const R = W.A.disco.stato().esito, T = W.A.lib.T, miei = Array.from(T.values()).filter(t => !t.remote);
    ok(R && R.nuovi === 2 && R.agganciati === 1 && R.no.length === 1, 'esito: ' + JSON.stringify(R));
    const n = miei.find(t => t.title === 'Perché no'), s = miei.find(t => t.title === 'Canzone');
    ok(n && n.artist === 'Gruppo Nuovo' && n.album === 'Disco' && n.track === 7 && n.duration === 200 && n.cover, 'dati dal tag: ' + JSON.stringify(n));
    ok(s && s.artist === 'Autore' && s.track === 3, 'dati dal nome: ' + JSON.stringify(s));
    ok(miei.length === 2 && W.A.lib.saved.has('r' + b.id), 'il brano del catalogo si è doppiato');
    ok(/3 brani copiati/.test(W.testo('#discoBox')) && /puoi staccare/.test(W.testo('#discoBox')), 'il resoconto: ' + W.testo('#discoBox'));
    W.m.suona([n.id, 'r' + b.id], 0);
    ok(W.finche(() => W.suona() && W.id() === n.id, 3000) >= 0, 'senza Mac non suona: ' + stato(W));
    // la stessa scelta di nuovo: niente doppioni, e i preferiti restano
    W.A.liste.preferito(n.id, true);
    W.A.disco.aggiungi([nuovoF, gemello]); W.avanza(3000);
    ok(W.A.disco.stato().esito.gia === 2 && T.get(n.id).fav, 'rifatta: ' + JSON.stringify(W.A.disco.stato().esito));
    // il disco staccato a metà: si ferma da solo, dopo tre file che non si leggono
    const rotti = [1, 2, 3, 4, 5].map(k => { const f = file('rotto' + k + '.mp3', [k], 9); f.slice = () => ({arrayBuffer: () => W.Promessa.reject({finto: true, message: 'NotReadableError'})}); return f; });
    W.A.disco.aggiungi(rotti); W.avanza(2000);
    ok(W.A.disco.stato().esito.perche === 'disco' && W.A.disco.stato().esito.restano === 2, 'disco staccato: ' + JSON.stringify(W.A.disco.stato().esito));
    // spazio finito: si ferma e lo dice
    W.N.storage = {estimate: () => W.Promessa.resolve({quota: 100, usage: 90})};
    W.A.disco.aggiungi([file('altro.mp3', [1], 9)]); W.avanza(2000);
    ok(W.A.disco.stato().esito.perche === 'pieno' && /spazio sul telefono è finito/.test(W.testo('#discoBox')), 'spazio finito: ' + W.testo('#discoBox'));
    // «Cancella i brani scaricati» non tocca quelli del disco (sul Mac non ci sono); si eliminano uno alla volta
    W.A.scarica.cancella(); W.avanza(1000);
    ok(W.A.lib.saved.has(n.id) && W.A.lib.saved.has(s.id) && !W.A.lib.saved.has('r' + b.id), 'dopo «Cancella»: ' + Array.from(W.A.lib.saved));
    W.A.disco.elimina(s.id); W.avanza(500);
    ok(!T.has(s.id) && !W.A.lib.saved.has(s.id), 'eliminato e ancora lì');
    pulito(W);
  });

  // 24/12/2026, Samuele: «Tieni solo un elenco della musica condiviso, le canzoni che non sono ancora salvate in locale,
  // ma solo su un altro dispositivo ti autorizzo a scaricarle da dove le trovi»
  prova('una libreria sola: i brani solo di questo telefono vanno nell\'elenco condiviso, quelli degli altri compaiono e a Mac spento arrivano da internet attraverso il cloud; poi diventano i brani del Mac', () => {
    const ora = BASE / 1000;
    const ls = Object.assign({'am-cloud': {url: CLOUD, g: 'g-prova', scade: ora + 80 * 86400, preso: BASE - 3600e3, disp: [], letto: BASE - 60e3, giu: 0},
      'am-io': {ruolo: 'proprietario', persona: null}, 'am-testi-scorta': false, 'am-dev-nome': 'iPhone di prova'}, NON_TUTTO);
    const mio = {id: 'd0123456789abcdef', src: 'disco|mia.mp3', title: 'Mia canzone', artist: 'Io', album: 'Casa', duration: 180, added: 50, size: 5000,
      fav: false, plays: 0, last: 0, cover: null};
    const fMio = {size: 5000, type: 'audio/mpeg', _durata: 180};
    const rif = {id: 'd1111111111111111', src: 'disco|rif.mp3', title: 'Rifiutato', artist: 'Io', album: '', duration: 90, added: 50, size: 5000,
      fav: false, plays: 0, last: 0, cover: null}, fRif = {size: 5000, type: 'audio/mpeg', _durata: 90};
    const condivisi = [
      {k: 'yt:AAAAAAAAAAA', titolo: 'Dal video', artista: 'Altro', album: '', durata: 200, fonte: 'yt', copertina: 'https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg', da: 'iPad'},
      {k: 'd:fedcba9876543210', titolo: 'Dal disco altrui', artista: 'Qualcuno', durata: 150, fonte: 'disco', da: 'iPad'},
      {k: 'sc:12345', titolo: 'Remix', artista: 'DJ', durata: 240, fonte: 'sc', url: 'https://s.thetacloud.org/d/?s=abc&t=DJ%20-%20Remix', da: 'iPad'},
      {k: 'cattivo', titolo: 'Non valido'}];
    const mj = {risultati: [{id: 'CCCCCCCCCCC', titolo: 'Dal disco altrui (dal vivo)', artista: 'Qualcuno', durata: 400, fonte: 'yt'},
      {id: 'DDDDDDDDDDD', titolo: 'Dal disco altrui', artista: 'Qualcuno', durata: 151, fonte: 'yt', censurata: true},
      {id: 'BBBBBBBBBBB', titolo: 'Dal disco altrui', artista: 'Qualcuno', durata: 152, fonte: 'yt'}], fonte: 'mj'};
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi).concat([mio, rif]), {[mio.id]: fMio, [rif.id]: fRif}, ls), mac: 'giu', cloudBrani: [], condivisi, mj,
      rifiuta: ['d:1111111111111111']});
    W.Blob.prototype.constructor = W.Blob;
    Object.setPrototypeOf(fMio, W.Blob.prototype);
    Object.setPrototypeOf(fRif, W.Blob.prototype);
    W.carica();
    W.avanza(20000);
    const T = W.A.lib.T, saved = W.A.lib.saved;
    // il brano solo di questo telefono è nell'elenco, con il nome del dispositivo
    const mandati = [].concat(...W.condivisiMandati.map(c => c.voci || []));
    const m = mandati.find(v => v.k === 'd:0123456789abcdef');
    ok(m && m.titolo === 'Mia canzone' && m.artista === 'Io' && m.durata === 180 && m.fonte === 'disco' && m.da === 'iPhone di prova', 'il mio brano nell\'elenco: ' + JSON.stringify(mandati));
    ok(mandati.map(v => v.k).sort().join() === 'd:0123456789abcdef,d:1111111111111111', 'mandati anche brani del Mac o degli altri: ' + JSON.stringify(mandati));
    // quelli degli altri dispositivi sono in libreria, con la nuvola finché non arrivano
    ['yAAAAAAAAAAA', 'dfedcba9876543210', 'q12345'].forEach(id => ok(T.has(id) && T.get(id).cond && !saved.has(id), 'brano dell\'elenco ' + id + ': ' + JSON.stringify(T.get(id))));
    ok(!Array.from(T.values()).some(t => t.title === 'Non valido'), 'una voce non valida è entrata in libreria');
    ok(T.get('yAAAAAAAAAAA').cover === 'u:https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg' && T.get('dfedcba9876543210').da === 'iPad', 'dati: ' + JSON.stringify(T.get('yAAAAAAAAAAA')));
    ok(!W.fileMj.length, '«Scarica tutta la musica» spento, e si scarica lo stesso: ' + W.fileMj.join());
    // rifiutato dal cloud (pieno, o non valido): resta sul telefono, e si riprova solo il giorno dopo
    W.A.condivisi.sync(); W.avanza(3000);
    const volte = () => W.condivisiMandati.filter(c => (c.voci || []).some(v => v.k === 'd:1111111111111111')).length;
    ok(T.has('d1111111111111111') && saved.has('d1111111111111111') && volte() === 1, 'il brano rifiutato dal cloud: ' + volte() + ' ' + T.has('d1111111111111111'));
    apriBrani(W);
    ok(W.riga('dfedcba9876543210') && W.riga('dfedcba9876543210').querySelector('.nub'), 'il brano solo sull\'iPad non ha la nuvola');
    W.tocca('#tabs button[data-t="libreria"]'); W.tocca('#view [data-p="scaricati"]'); W.avanza(300);
    ok(W.riga('d0123456789abcdef') && !W.riga('dfedcba9876543210'), '«Sul telefono» mostra brani che non ci sono');
    // toccato: lo cerca su mp3juice (artista e titolo; la durata più vicina, non il dal vivo né la censurata) e suona appena è qui
    apriBrani(W);
    W.tocca(W.riga('dfedcba9876543210'));
    W.avanza(200);
    ok(/Lo prendo da internet/.test(W.testo('#toast')), 'avviso: «' + W.testo('#toast') + '»');
    ok(W.finche(() => W.suona() && W.id() === 'dfedcba9876543210', 5000) >= 0, 'non suona: ' + stato(W) + ' ' + W.fileMj.join());
    ok(W.cercaMj[0] === 'Qualcuno Dal disco altrui' && W.fileMj[0] === 'v:BBBBBBBBBBB', 'cercato e preso: ' + W.cercaMj.join() + ' / ' + W.fileMj.join());
    ok(saved.has('dfedcba9876543210') && T.get('dfedcba9876543210').daRete, 'non è rimasto sul telefono');
    // SoundCloud: dal suo collegamento
    W.A.condivisi.prendi('q12345'); W.avanza(2000);
    ok(W.fileMj[1] === 'sc:https://s.thetacloud.org/d/?s=abc&t=DJ%20-%20Remix' && saved.has('q12345'), 'SoundCloud: ' + W.fileMj.join());
    // il cloud che non ce la fa: non diventa un brano rotto, si riprova più tardi
    W.mjGuasto = true;
    W.A.condivisi.prendi('yAAAAAAAAAAA'); W.avanza(2000);
    ok(!saved.has('yAAAAAAAAAAA') && W.fileMj[2] === 'v:AAAAAAAAAAA', 'col cloud guasto: ' + W.fileMj.join());
    W.mjGuasto = false;
    // l'ora di pausa di internet dal cloud non ferma l'elenco condiviso: un brano nuovo di un altro dispositivo arriva
    // lo stesso (prima la pausa fermava tutto l'elenco)
    W.condivisi.push({k: 'yt:FFFFFFFFFFF', titolo: 'Arrivato nella pausa', artista: 'Altro', durata: 120, fonte: 'yt', sid: '', errore: '', t: 3});
    W.A.condivisi.sync(); W.avanza(3000);
    ok(T.has('yFFFFFFFFFFF') && T.get('yFFFFFFFFFFF').cond, 'mp3juice giù ferma anche l\'elenco condiviso');
    // toccato nella pausa del convertitore: si chiede lo stesso al cloud (la pausa è dei brani che arrivano da soli), e suona
    let nFile = W.fileMj.length;
    apriBrani(W);
    W.tocca(W.riga('yFFFFFFFFFFF'));
    ok(W.finche(() => W.suona() && W.id() === 'yFFFFFFFFFFF', 5000) >= 0 && W.fileMj.length === nFile + 1 && W.fileMj[nFile] === 'v:FFFFFFFFFFF' &&
      saved.has('yFFFFFFFFFFF'), 'toccato nella pausa: «' + W.testo('#toast') + '» ' + stato(W) + ' ' + W.fileMj.join());
    // il convertitore ancora giù, toccato: lo dice chiaro e lo lascia al Mac
    W.mjGuasto = true;
    W.condivisi.push({k: 'yt:GGGGGGGGGGG', titolo: 'Ancora giù', artista: 'Altro', durata: 90, fonte: 'yt', sid: '', errore: '', t: 4});
    W.A.condivisi.sync(); W.avanza(3000);
    apriBrani(W);
    W.tocca(W.riga('yGGGGGGGGGGG')); W.avanza(2500);
    ok(/^Dal cloud adesso non si scarica: lo prende il Mac appena si accende, poi arriva qui da solo/.test(W.testo('#toast')) &&
      W.fileMj.slice(-1)[0] === 'v:GGGGGGGGGGG' && !saved.has('yGGGGGGGGGGG'), 'toccato con il convertitore giù: «' + W.testo('#toast') + '» ' + W.fileMj.join());
    W.mjGuasto = false;
    // «Scarica tutta la musica» acceso: nella pausa (15 minuti) niente richieste al cloud da sole; passata, il resto arriva
    W.A.scarica.scegliTutto(true);
    nFile = W.fileMj.length;
    W.avanza(600e3);
    ok(W.fileMj.length === nFile, 'nella pausa si chiede lo stesso al cloud: ' + W.fileMj.join());
    W.avanza(3100e3);
    ok(saved.has('yAAAAAAAAAAA'), 'con «Scarica tutta la musica» non arriva da solo: ' + W.fileMj.join());
    W.A.liste.preferito('yAAAAAAAAAAA', true);
    const pl = W.A.liste.crea('Mista', ['r1', 'yAAAAAAAAAAA']);
    // il Mac si accende, prende il brano (sid 7) e lo mette nella libreria: il brano di qui diventa quello del Mac
    W.brani.set('7', {id: 7, title: 'Dal video', artist: 'Altro', album: '', duration: 200, size: 4321, added: 400});
    W.vCat++;
    W.condivisi.find(v => v.k === 'yt:AAAAAAAAAAA').sid = '7';
    W.caricStato = 503;   // questo Mac non prende i brani di qui: il caricamento è nella prova «Mac tornato»
    W.rete.mac = 'ok';
    W.nascondi(); W.mostra();
    W.avanza(90000);
    ok(!T.has('yAAAAAAAAAAA') && T.has('r7') && saved.has('r7'), 'non agganciato al brano del Mac: ' + JSON.stringify(T.get('yAAAAAAAAAAA') || null) + ' ' + saved.has('r7'));
    ok(T.get('r7').fav && W.A.liste.trova(pl.id).ids.join() === 'r1,r7', 'preferito e playlist: ' + T.get('r7').fav + ' ' + W.A.liste.trova(pl.id).ids.join());
    ok(W.richieste.indexOf('GET api/musica/file/7') >= 0, 'il file da internet non diventa quello del Mac (la qualità migliore)');
    // il Mac acceso: un brano nuovo degli altri dispositivi lo scarica lui (svegliato subito), poi arriva qui
    W.condivisi.push({k: 'yt:EEEEEEEEEEE', titolo: 'Nuovo', artista: 'Altro', durata: 100, fonte: 'yt', sid: '', errore: '', t: 2});
    W.A.condivisi.sync(); W.avanza(3000);
    const sveglie = W.sveglieCondivisi;
    apriBrani(W);
    W.tocca(W.riga('yEEEEEEEEEEE')); W.avanza(300);
    ok(/Lo scarica il Mac/.test(W.testo('#toast')) && W.sveglieCondivisi > sveglie && W.fileMj.indexOf('v:EEEEEEEEEEE') < 0, 'con il Mac acceso: «' + W.testo('#toast') + '» ' + W.fileMj.join());
    // eliminato qui: esce dall'elenco di tutti; tolto da un altro dispositivo: esce da qui
    W.A.disco.elimina('d0123456789abcdef'); W.avanza(3000);
    ok(W.condivisiTolti.indexOf('d:0123456789abcdef') >= 0, 'eliminato qui e ancora nell\'elenco: ' + W.condivisiTolti.join());
    W.condivisi = W.condivisi.filter(v => v.k !== 'sc:12345');
    W.A.condivisi.sync(); W.avanza(3000);
    ok(!T.has('q12345') && !saved.has('q12345'), 'tolto dall\'iPad e ancora qui');
    ok(T.has('d1111111111111111') && saved.has('d1111111111111111') && volte() === 1, 'il brano rifiutato, un\'ora dopo (rimandato o tolto): ' + volte());
    ok(T.has('dfedcba9876543210'), 'tolto un brano che è ancora nell\'elenco');
    pulito(W);
  });

  // 24/12/2026, Samuele: «Dammi la possibilità di effettuare localmente il download della musica senza mac collegato,
  // quando il mac si collega effettua l'upload della nuova musica non sul mac, ma nel mentre dammi la possibilità di
  // effettuare il download su iPhone». I brani presi qui con il Mac spento (dal disco, da internet) il Mac non li ha: quando
  // risponde, il telefono glieli carica a pezzi (uno interrotto riprende da dove era arrivato) e intanto i download vanno
  // avanti. Nella libreria diventano i brani del Mac con il file di qui, senza riscaricarli; uno che il Mac ha già non si
  // carica (il suo file sostituisce quello preso da internet), uno che sta scaricando lui si aspetta, l'originale dal disco
  // di un altro dispositivo non si carica (qui c'è una copia cercata per nome). Con il disco del Mac pieno si ferma per un'ora
  prova('Mac tornato: il telefono gli carica i brani presi qui (a pezzi, con la ripresa) e intanto scarica; poi sono i brani della libreria, senza riscaricarli', () => {
    const ora = BASE / 1000;
    const ls = Object.assign({'am-cloud': {url: CLOUD, g: 'g-prova', scade: ora + 80 * 86400, preso: BASE - 3600e3, disp: [], letto: BASE - 60e3, giu: 0},
      'am-io': {ruolo: 'proprietario', persona: null}, 'am-testi-scorta': false, 'am-dev-nome': 'iPhone di prova'}, NON_TUTTO);
    const brano = (id, x) => Object.assign({id, title: '', artist: '', album: '', duration: 180, added: 50, size: 1e6, fav: false, plays: 0, last: 0, cover: null}, x);
    const dati = n => { const u = new Uint8Array(n); for (let i = 0; i < n; i++) u[i] = (i * 7 + (i >> 11)) & 255; return u; };
    const uguali = (parti, u) => { let o = 0; for (const x of parti) { for (let i = 0; i < x.length; i++) if (x[i] !== u[o + i]) return false; o += x.length; } return o === u.length; };
    const mio = brano('d0123456789abcdef', {src: 'disco|mia canzone.flac', title: 'Mia canzone', artist: 'Io', album: 'Casa', size: 5e6, added: 40, fav: true});
    const rete = brano('yAAAAAAAAAAA', {title: 'Dal video', artist: 'Altro', size: 3e6, added: 90, daRete: true, cover: 'u:https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg'});
    const gia = brano('yBBBBBBBBBBB', {title: 'Già sul Mac', artist: 'Altro', added: 80, daRete: true});
    const lui = brano('yCCCCCCCCCCC', {title: 'Lo scarica il Mac', artist: 'Altro', added: 70, daRete: true});
    const altrui = brano('dfedcba9876543210', {cond: 'd:fedcba9876543210', title: 'Dal disco altrui', artist: 'Qualcuno', added: 60, daRete: true, da: 'iPad'});
    const meta = [mio, rete, gia, lui, altrui], uMio = dati(5e6), uRete = dati(3e6);
    const files = {[mio.id]: {size: 5e6, type: 'audio/flac', _dati: uMio}, [rete.id]: {size: 3e6, type: 'audio/mpeg', _dati: uRete}};
    [gia, lui, altrui].forEach(t => { files[t.id] = {size: 1e6, type: 'audio/mpeg', _dati: dati(1e6)}; });
    const condivisi = [{k: 'd:fedcba9876543210', titolo: 'Dal disco altrui', artista: 'Qualcuno', durata: 180, fonte: 'disco', da: 'iPad'}];
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi).concat(meta), files, ls), mac: 'giu', cloudBrani: [], condivisi});
    Object.keys(files).forEach(k => Object.setPrototypeOf(files[k], W.Blob.prototype));
    W.carica();
    W.avanza(20000);
    const T = W.A.lib.T, saved = W.A.lib.saved, C = W.A.condivisi;
    W.nascondi(); W.mostra(); W.avanza(10000);   // riaperta con il Mac spento: niente caricamenti
    ok(!W.caricPost.length, 'caricato con il Mac spento: ' + JSON.stringify(W.caricPost));
    ok(C.daCaricare().map(t => t.id).join() === 'd0123456789abcdef,yAAAAAAAAAAA,yBBBBBBBBBBB,yCCCCCCCCCCC',
      'da caricare (prima dal disco, poi i più recenti; non l\'originale di un altro): ' + C.daCaricare().map(t => t.id).join());
    // il Mac torna, con il disco pieno: un tentativo, poi tutto fermo per un'ora, e lo dice
    W.macHa['yt:BBBBBBBBBBB'] = 'b000000000000008';
    W.brani.set('b000000000000008', {id: 'b000000000000008', title: 'Già sul Mac', artist: 'Altro', album: '', duration: 180, size: 2e6, added: 300});
    W.vCat++;
    W.macAttesa.push('yt:CCCCCCCCCCC');
    W.caricStato = 507; W.caricLento = 3000; W.caricPerdi.add(2);
    W.rete.mac = 'ok';
    W.nascondi(); W.mostra();
    ok(W.finche(() => W.caricPost.length, 60000) >= 0, 'il Mac è tornato e non carica niente');
    W.avanza(1000);
    W.tocca('#tabs button[data-t="libreria"]'); W.tocca('#view [data-p="scaricati"]'); W.avanza(300);
    ok(/Il caricamento sul Mac dei brani presi qui è in pausa: Sul Mac mini restano meno di 50 GB liberi/.test(W.testo('#dlBox')), 'disco del Mac pieno: «' + W.testo('#dlBox') + '»');
    W.avanza(30 * 60e3);
    ok(W.caricPost.length === 1 && !W.caricPezzi.length, 'con il disco del Mac pieno riprova prima di un\'ora: ' + W.caricPost.length);
    // liberato: si carica, a pezzi di 2 MB, i nomi e la copertina del telefono
    W.caricStato = 0;
    ok(W.finche(() => W.caricPezzi.length, 40 * 60e3) >= 0, 'dopo un\'ora non riprende');
    ok(W.caricOre[1] - W.caricOre[0] <= 3600e3 + 90e3, 'riprende tardi: ' + (W.caricOre[1] - W.caricOre[0]) / 1000 + ' s');
    const p0 = W.caricPost[1];
    ok(p0.k === 'd:0123456789abcdef' && p0.nome === 'Io - Mia canzone.flac' && p0.dimensione === 5e6 && p0.modificato === 40 && p0.durata === 180 &&
      JSON.stringify(p0.tag) === '{"titolo":"Mia canzone","artista":"Io","album":"Casa"}' && !p0.copertina, 'il primo: ' + JSON.stringify(p0));
    // intanto i download vanno avanti: un brano del Mac toccato adesso arriva mentre il caricamento è a metà
    W.A.scarica.metti(['r3'], {davanti: true});
    ok(W.finche(() => saved.has('r3'), 2500) >= 0 && C.stato().carica.gira, 'il download aspetta il caricamento: ' + saved.has('r3') + ' ' + JSON.stringify(C.stato().carica));
    W.avanza(500);   // il riquadro si ridisegna 400 ms dopo l'ultimo cambiamento
    ok(/Carico sul Mac i brani presi qui: adesso «Mia canzone» \(ne restano 4\)\. Intanto i download vanno avanti/.test(W.testo('#dlBox')), 'mentre carica: «' + W.testo('#dlBox') + '»');
    // la risposta al secondo pezzo si perde (il Mac l'ha preso): un minuto dopo riprende da dove è arrivato il Mac
    ok(W.finche(() => !C.stato().carica.gira, 30000) >= 0 && C.stato().carica.perche === 'il Mac non risponde', 'risposta persa: ' + JSON.stringify(C.stato().carica));
    ok(W.finche(() => W.caric.get('f000000000000001').stato === 'fatto', 120000) >= 0, 'non riprende: ' + JSON.stringify(W.caricPezzi));
    const rMio = W.caric.get('f000000000000001'), pezzi = W.caricPezzi.filter(x => x.id === rMio.id);
    ok(pezzi.map(x => x.da).join() === '0,2097152,4194304' && pezzi.every(x => x.n <= 2097152) && uguali(rMio.parti, uMio),
      'i pezzi: ' + JSON.stringify(pezzi) + ' ' + uguali(rMio.parti, uMio));
    // l'app va via a metà del secondo (iOS la ferma presto): si ferma al pezzo, e riprende da lì quando torna a schermo
    ok(W.finche(() => W.caricPezzi.some(x => x.id === 'f000000000000002'), 30000) >= 0, 'il secondo non parte: ' + JSON.stringify(C.stato().carica));
    W.nascondi();
    const nP = W.caricPezzi.length;
    W.avanza(60000);
    ok(W.caricPezzi.length === nP && W.caric.get('f000000000000002').stato === 'in arrivo', 'caricato con l\'app nascosta: ' + JSON.stringify(W.caricPezzi.slice(nP)));
    W.mostra();
    // poi gli altri: quello preso da internet con la sua copertina; quello che il Mac ha già e quello che sta scaricando lui no
    ok(W.finche(() => C.stato().carica.fatti === 2 && !C.stato().carica.gira, 120000) >= 0, 'non finisce: ' + JSON.stringify(C.stato().carica));
    const rRete = W.caric.get('f000000000000002'), ks = W.caricPost.map(c => c.k);
    ok(rRete && rRete.k === 'yt:AAAAAAAAAAA' && rRete.copertina === 'https://i.ytimg.com/vi/AAAAAAAAAAA/mqdefault.jpg' && rRete.nome === 'Altro - Dal video.mp3' &&
      uguali(rRete.parti, uRete) && W.caricPezzi.filter(x => x.id === 'f000000000000002').map(x => x.da).join() === '0,2097152', 'il brano da internet: ' + JSON.stringify(rRete && Object.assign({}, rRete, {parti: rRete.parti.length})));
    ok(ks.indexOf('yt:BBBBBBBBBBB') >= 0 && ks.indexOf('yt:CCCCCCCCCCC') >= 0 && ks.indexOf('d:fedcba9876543210') < 0 && W.caric.size === 2 &&
      W.caricPezzi.every(x => x.id === rMio.id || x.id === rRete.id), 'caricati: ' + ks.join() + ' / ' + W.caric.size);
    ok(C.stato().carica.gia === 1, 'il Mac l\'aveva già: ' + JSON.stringify(C.stato().carica));
    // nella libreria: i brani di qui diventano quelli del Mac con il loro file (niente da riscaricare), preferito compreso
    const sMio = 'r' + rMio.brano, sRete = 'r' + rRete.brano;
    ok(W.finche(() => T.has(sMio) && T.has(sRete) && !T.has(mio.id) && !T.has(rete.id) && T.has('rb000000000000008') && !T.has(gia.id), 30000) >= 0,
      'non agganciati: ' + [sMio, sRete, mio.id, rete.id, gia.id].map(id => id + ':' + T.has(id)).join(' '));
    ok(saved.has(sMio) && saved.has(sRete) && T.get(sMio).title === 'Mia canzone' && T.get(sMio).fav, 'il brano agganciato: ' + JSON.stringify(T.get(sMio)));
    // l'elenco condiviso non sa ancora che il Mac li ha (lo segna al suo giro): non tornano «solo su un altro dispositivo»
    ok(['d:0123456789abcdef', 'yt:AAAAAAAAAAA', 'yt:BBBBBBBBBBB'].every(k => W.condivisi.some(v => v.k === k && !v.sid)), 'non nell\'elenco: ' + JSON.stringify(W.condivisi));
    C.sync(); W.avanza(3000);
    ok(!T.has(mio.id) && !T.has(rete.id) && !T.has(gia.id), 'tornati dall\'elenco: ' + [mio.id, rete.id, gia.id].map(id => id + ':' + T.has(id)).join(' '));
    // il Mac li segna: non serve più ricordarlo
    W.condivisi.find(v => v.k === 'd:0123456789abcdef').sid = rMio.brano;
    C.sync(); W.avanza(3000);
    const agg = JSON.parse(W.memoria.ls.get('am-agganciati'));
    ok(!agg['d:0123456789abcdef'] && agg['yt:AAAAAAAAAAA'] === rRete.brano && !T.has(mio.id) && T.has(sMio), 'ricordati: ' + JSON.stringify(agg));
    W.avanza(120000);
    ok(W.richieste.indexOf('GET api/musica/file/' + rMio.brano) < 0 && W.richieste.indexOf('GET api/musica/file/' + rRete.brano) < 0,
      'riscaricato un brano caricato da qui');
    // quello che il Mac aveva già: il suo file sostituisce quello preso da internet (la qualità migliore)
    ok(W.richieste.indexOf('GET api/musica/file/b000000000000008') >= 0 && saved.has('rb000000000000008'), 'il file del Mac non è arrivato');
    // quello che il Mac stava scaricando: mezz'ora dopo si richiede; il Mac l'ha preso, si aggancia senza caricarlo. Anche con
    // il cloud in pausa (i limiti del giorno finiti: l'elenco condiviso si ferma), il caricamento è una catena a parte
    W.A.cloudSegnaGiu(null, {pausa_fino: Math.floor((BASE + W.ora) / 1000) + 3 * 3600}, 'prova');
    W.macAttesa.length = 0;
    W.macHa['yt:CCCCCCCCCCC'] = 'c000000000000009';
    W.brani.set('c000000000000009', {id: 'c000000000000009', title: 'Lo scarica il Mac', artist: 'Altro', album: '', duration: 180, size: 2e6, added: 400});
    W.vCat++;
    W.avanza(35 * 60e3);
    ok(T.has('rc000000000000009') && !T.has(lui.id) && W.caric.size === 2, 'quello scaricato dal Mac: ' + T.has(lui.id) + ' ' + W.caricPost.map(c => c.k).join());
    const oreC = W.caricPost.map((c, i) => c.k === 'yt:CCCCCCCCCCC' ? W.caricOre[i] : -1).filter(t => t >= 0);
    ok(oreC.length === 2 && oreC[1] - oreC[0] >= 30 * 60e3 && oreC[1] - oreC[0] <= 30 * 60e3 + 90e3, 'richiesto dopo: ' + oreC.map(t => t / 1000).join());
    ok(T.has(altrui.id) && saved.has(altrui.id) && !C.daCaricare().length, 'resta da caricare: ' + C.daCaricare().map(t => t.id).join());
    pulito(W);
  });

  // 24/12/2026, Samuele: «Non posso tenere il mac acceso e raggiungibile, mi serve scaricare tutto in locale direttamente».
  // Con il Mac spento il cloud cerca su YouTube Music; se non può, YouTube Music dal telefono e poi il catalogo di Apple
  // Music. Il brano del catalogo si cerca per nome (artista, titolo, la durata entro 5 s, mai una censurata) e arriva sul
  // telefono; un errore della ricerca non ferma i file. Solo se il cloud non dà il file va nell'elenco, per il Mac
  prova('Mac spento: il cloud e YouTube Music non possono cercare, il catalogo di Apple; il brano scelto si cerca per nome e arriva sul telefono', () => {
    const ora = BASE / 1000;
    const ls = Object.assign({'am-cloud': {url: CLOUD, g: 'g-prova', scade: ora + 80 * 86400, preso: BASE - 3600e3, disp: [], letto: BASE - 60e3, giu: 0},
      'am-io': {ruolo: 'proprietario', persona: null}, 'am-testi-scorta': false, 'am-dev-nome': 'iPhone di prova'}, NON_TUTTO);
    const COP = 'https://is1-ssl.mzstatic.com/image/thumb/Music118/v4/dd/5c/e6/x/00602537526.rgb.jpg/';
    const ANTE = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/60/7d/60/607d6038/mzaf_1333.plus.aac.p.m4a';
    const apple = {resultCount: 6, results: [
      {wrapperType: 'track', kind: 'song', trackId: 1440821643, trackName: 'Without Me', artistName: 'Eminem', collectionName: 'The Eminem Show',
        trackTimeMillis: 290120, trackExplicitness: 'cleaned', artworkUrl100: COP + '100x100bb.jpg', previewUrl: ANTE},
      {wrapperType: 'track', kind: 'song', trackId: 1440723697, trackName: 'Without Me', artistName: 'Eminem', collectionName: 'Curtain Call: The Hits',
        trackTimeMillis: 290400, trackExplicitness: 'cleaned', artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/27/y/z.rgb.jpg/100x100bb.jpg'},
      {wrapperType: 'track', kind: 'song', trackId: 1481418646, trackName: 'Without Me', artistName: 'Halsey', collectionName: 'Manic',
        trackTimeMillis: 201661, trackExplicitness: 'explicit', artworkUrl100: 'javascript:alert(1)//100x100bb.jpg', previewUrl: 'http://audio-ssl.itunes.apple.com/itunes-assets/x/a.m4a'},
      {wrapperType: 'track', kind: 'song', trackId: 1440903625, trackName: 'Lose Yourself', artistName: 'Eminem', collectionName: '8 Mile',
        trackTimeMillis: 326466, trackExplicitness: 'explicit', previewUrl: 'https://altro.esempio/itunes-assets/a.m4a'},
      {wrapperType: 'track', kind: 'song', trackId: 1440903700, trackName: 'Mockingbird', artistName: 'Eminem', collectionName: 'Encore', trackTimeMillis: 250760},
      {wrapperType: 'track', kind: 'music-video', trackId: 5, trackName: 'Video', artistName: 'Qualcuno', trackTimeMillis: 1000}]};
    // la ricerca del cloud quando torna: il video giusto (291 s), la censurata più vicina (290 s) e il dal vivo (330 s)
    const mj = {fonte: 'ytm', risultati: [{id: 'VideoLiveWM', titolo: 'Without Me (dal vivo)', artista: 'Eminem', durata: 330, fonte: 'yt'},
      {id: 'VideoCleanW', titolo: 'Without Me', artista: 'Eminem', durata: 290, fonte: 'yt', censurata: true},
      {id: 'VideoWM0001', titolo: 'Without Me', artista: 'Eminem', durata: 291, fonte: 'yt'},
      {id: 'VideoLY0001', titolo: 'Lose Yourself', artista: 'Eminem', durata: 326, fonte: 'yt'},
      {id: 'VideoMB0001', titolo: 'Mockingbird', artista: 'Eminem', durata: 251, fonte: 'yt'}]};
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi), {}, ls), mac: 'giu', cloudBrani: [], condivisi: [], apple, mj});
    W.mjCercaNo = 'YouTube Music (Piped) non risponde dal cloud (pipedapi.ducks.party 502, api.piped.private.coffee 502); ' +
      'mp3juice non accetta le richieste del cloud (403); YouTube non accetta le richieste del cloud (403)';
    W.carica();
    W.avanza(20000);
    const T = W.A.lib.T, saved = W.A.lib.saved, AM = W.G.AM, C = W.A.condivisi;
    const aspetta = (p, ms) => { let x = {fatto: false}; p.then(v => { x = {fatto: true, v}; }, e => { x = {fatto: true, e}; }); W.avanza(ms || 3000); return x; };
    // la prima ricerca: il cloud non può (una volta sola), YouTube Music dal telefono nemmeno (le due istanze), allora il catalogo
    let x = aspetta(AM.cercaRete('eminem without me'));
    ok(x.fatto && x.v && x.v.fonte === 'it', 'ricerca con il cloud che non può: ' + JSON.stringify(x).slice(0, 300));
    ok(W.cercaMj.length === 1 && W.chiestiPiped.length === 2 && W.chiestiPiped[0] === 'https://pipedapi.ducks.party/search?q=eminem%20without%20me&filter=music_songs' &&
      W.chiestiPiped[1] === 'https://api.piped.private.coffee/search?q=eminem%20without%20me&filter=music_songs' &&
      W.chiestiApple.length === 1 && /[?&]term=eminem%20without%20me(&|$)/.test(W.chiestiApple[0]) && /[?&]country=it(&|$)/.test(W.chiestiApple[0]) &&
      /[?&]entity=song(&|$)/.test(W.chiestiApple[0]), 'richieste: ' + W.cercaMj.join() + ' / ' + W.chiestiPiped.join() + ' / ' + W.chiestiApple.join());
    const R = x.v.risultati;
    // lo stesso brano su due album una volta sola; i video no; la copertina grande e l'anteprima di Apple, e nessun'altra
    ok(R.map(r => r.id).join() === '1440821643,1481418646,1440903625,1440903700', 'risultati: ' + JSON.stringify(R));
    ok(R[0].titolo === 'Without Me' && R[0].artista === 'Eminem' && R[0].album === 'The Eminem Show' && R[0].durata === 290 && R[0].fonte === 'it' &&
      R[0].copertina === COP + '300x300bb.jpg' && R[0].anteprima === ANTE && !R[0].explicit && !R[0].censurata, 'brano del catalogo: ' + JSON.stringify(R[0]));
    ok(R[1].copertina === '' && R[1].explicit === true && R[1].anteprima === '' && R[2].anteprima === '', 'copertina e anteprime che non sono di Apple: ' + JSON.stringify(R.slice(1, 3)));
    // per 10 minuti né il cloud né YouTube Music dal telefono: dritti al catalogo
    x = aspetta(AM.cercaRete('halsey without me'));
    ok(x.v && x.v.fonte === 'it' && W.cercaMj.length === 1 && W.chiestiPiped.length === 2 && W.chiestiApple.length === 2,
      'seconda ricerca: ' + W.cercaMj.join() + ' / ' + W.chiestiPiped.length + ' / ' + W.chiestiApple.length);
    // scelto adesso: per nome non si può cercare (nessuno risponde), allora nell'elenco con il nome e la copertina, per il
    // Mac. Un errore della ricerca non è del convertitore: i file dal cloud non vanno in pausa
    const nPost = W.condivisiMandati.length;
    x = aspetta(AM.scaricaRete(R[0]));
    ok(x.v && x.v.id === 'a1440821643' && x.v.inArrivo && /la ricerca non risponde/.test(x.v.perche), 'scelto con la ricerca giù: ' + JSON.stringify(x));
    ok(!W.fileMj.length && W.cercaMj.length === 1 && W.chiestiPiped.length === 2 && !C.stato().soloMac, 'richieste e pause: ' + W.fileMj.join() + ' / ' +
      W.cercaMj.join() + ' / ' + JSON.stringify(C.stato()));
    const v = [].concat(...W.condivisiMandati.slice(nPost).map(c => c.voci || [])).find(y => y.k === 'it:1440821643');
    ok(v && v.fonte === 'it' && v.titolo === 'Without Me' && v.artista === 'Eminem' && v.album === 'The Eminem Show' && v.durata === 290 &&
      v.copertina === COP + '300x300bb.jpg', 'voce nell\'elenco: ' + JSON.stringify(v));
    const t = T.get('a1440821643');
    ok(t && t.cond === 'it:1440821643' && !saved.has('a1440821643') && t.cover === 'u:' + COP + '300x300bb.jpg', 'in libreria: ' + JSON.stringify(t));
    // passati i 10 minuti il cloud cerca di nuovo: scelto, si cerca per nome e arriva sul telefono. Il video con la durata
    // più vicina che non sia una censurata (non il dal vivo)
    W.mjCercaNo = '';
    W.avanza(600e3);
    x = aspetta(AM.scaricaRete(R[2]), 4000);
    ok(x.v && x.v.id === 'a1440903625' && !x.v.inArrivo && W.cercaMj.slice(-1)[0] === 'Eminem Lose Yourself' && W.fileMj.join() === 'v:VideoLY0001',
      'dal catalogo sul telefono: ' + JSON.stringify(x) + ' ' + W.cercaMj.join() + ' / ' + W.fileMj.join());
    const ly = T.get('a1440903625');
    ok(ly && saved.has('a1440903625') && ly.daRete && !ly.cond && ly.size === 4321 && ly.title === 'Lose Yourself', 'sul telefono: ' + JSON.stringify(ly));
    // non trovato per nome (nessun video entro 5 s): nell'elenco, per il Mac, e i file non vanno in pausa
    x = aspetta(AM.scaricaRete(R[1]), 4000);
    ok(x.v && x.v.inArrivo && /non trovato su YouTube Music/.test(x.v.perche) && W.fileMj.length === 1 && !C.stato().soloMac && T.get('a1481418646').cond === 'it:1481418646',
      'non trovato: ' + JSON.stringify(x) + ' ' + W.fileMj.join());
    // quello già nell'elenco arriva da solo con «Scarica tutta la musica» acceso: cercato per nome, il video giusto
    W.A.scarica.scegliTutto(true);
    ok(W.finche(() => saved.has('a1440821643'), 240e3) >= 0 && W.fileMj.indexOf('v:VideoWM0001') >= 0 && W.fileMj.indexOf('v:VideoCleanW') < 0 &&
      W.fileMj.indexOf('v:VideoLiveWM') < 0, 'dall\'elenco sul telefono: ' + W.fileMj.join() + ' ' + JSON.stringify(T.get('a1440821643')));
    W.A.scarica.scegliTutto(false);
    // il convertitore giù: nell'elenco, per il Mac; e per 15 minuti i brani dell'elenco non si prendono da soli
    W.mjGuasto = true;
    x = aspetta(AM.scaricaRete(R[3]), 4000);
    ok(x.v && x.v.inArrivo && W.fileMj.slice(-1)[0] === 'v:VideoMB0001' && C.stato().soloMac, 'convertitore giù: ' + JSON.stringify(x) + ' ' + JSON.stringify(C.stato()));
    W.mjGuasto = false;
    // l'elenco che non lo prende: lo dice, e non resta in libreria un brano che non arriverà mai
    W.condivisiErrore = 400; W.mjGuasto = true;
    const altro = Object.assign({}, R[3], {id: '1440903701', titolo: 'Mockingbird (Live)'});
    x = aspetta(AM.scaricaRete(altro), 4000);
    ok(x.e && /non riesco a passarlo al Mac/.test(x.e.message) && !T.has('a1440903701'), 'elenco che non lo prende: ' + JSON.stringify(x) + ' ' + T.has('a1440903701'));
    W.condivisiErrore = 0; W.mjGuasto = false;
    // il Mac si accende, cerca Halsey (artista, titolo e durata) e lo scarica: il brano di qui diventa quello della libreria
    W.brani.set('9', {id: 9, title: 'Without Me', artist: 'Halsey', album: 'Manic', duration: 201, size: 4321, added: 500});
    W.vCat++;
    W.condivisi.find(y => y.k === 'it:1481418646').sid = '9';
    W.rete.mac = 'ok';
    W.nascondi(); W.mostra();
    W.avanza(90000);
    ok(!T.has('a1481418646') && T.has('r9'), 'non agganciato al brano del Mac: ' + JSON.stringify(T.get('a1481418646') || null) + ' ' + T.has('r9'));
    pulito(W);
  });

  // l'ascolto prima di scaricare con il Mac spento, e YouTube Music chiesto dal telefono quando il cloud non può cercare
  prova('Mac spento: YouTube Music attraverso il cloud o dal telefono, l\'ascolto prima di scaricare (il file dal cloud in memoria, l\'anteprima di Apple) e il brano sul telefono senza riprenderlo', () => {
    const ora = BASE / 1000;
    const ls = Object.assign({'am-cloud': {url: CLOUD, g: 'g-prova', scade: ora + 80 * 86400, preso: BASE - 3600e3, disp: [], letto: BASE - 60e3, giu: 0},
      'am-io': {ruolo: 'proprietario', persona: null}, 'am-testi-scorta': false, 'am-dev-nome': 'iPhone di prova'}, NON_TUTTO);
    const mj = {fonte: 'ytm', risultati: [{id: 'CanzoneUno1', titolo: 'Without Me', artista: 'Eminem', durata: 291, fonte: 'yt',
      copertina: 'https://i.ytimg.com/vi/CanzoneUno1/mqdefault.jpg', explicit: false, censurata: false}]};
    const brano = (id, titolo, canale, durata, altro) => Object.assign({url: '/watch?v=' + id, type: 'stream', title: titolo, uploaderName: canale, duration: durata, isShort: false}, altro || {});
    const piped = {music_songs: [brano('PipedUno001', 'Without Me (Official Audio)', 'Eminem - Topic', 291), brano('Diretta0001', 'Radio', 'Radio', -1),
      brano('Short000001', 'Uno Short', 'Eminem', 30, {isShort: true}), brano('PipedUno001', 'Without Me', 'Eminem', 291), {url: '/watch?v=corto', type: 'stream', title: 'id sbagliato', duration: 9},
      brano('PipedDue002', 'Without Me (Clean)', 'EminemVEVO', 290), brano('PipedTre003', 'Lose Yourself', 'EminemVEVO', 326, {title: 'Lose Yourself [Explicit]'})],
      videos: [brano('VideoPip001', 'Eminem - Without Me (Official Music Video)', 'EminemMusic', 298)]};
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi), {}, ls), mac: 'giu', cloudBrani: [], condivisi: [], mj, piped});
    W.carica();
    W.avanza(20000);
    const T = W.A.lib.T, saved = W.A.lib.saved, AM = W.G.AM, C = W.A.condivisi;
    const aspetta = (p, ms) => { let x = {fatto: false}; p.then(v => { x = {fatto: true, v}; }, e => { x = {fatto: true, e}; }); W.avanza(ms || 3000); return x; };
    // la ricerca del cloud: le canzoni di YouTube Music, e nient'altro chiesto
    let x = aspetta(AM.cercaRete('eminem without me'));
    ok(x.v && x.v.fonte === 'ytm' && x.v.risultati.length === 1 && W.cercaMj.length === 1 && !W.chiestiPiped.length && !W.chiestiApple.length,
      'ricerca del cloud: ' + JSON.stringify(x).slice(0, 300) + ' ' + W.chiestiPiped.length + ' ' + W.chiestiApple.length);
    const r = x.v.risultati[0];
    // l'ascolto: il file intero dal cloud, suonato da un indirizzo in memoria (blob:), come brano di passaggio. I lettori
    // li sblocca il tocco che apre il modulo (qui un tocco qualsiasi dell'app)
    W.tocca('#tabs button[data-t="libreria"]'); W.avanza(300);
    x = aspetta(AM.anteprimaRete(r), 3000);
    ok(x.v === true && W.fileMj.join() === 'v:CanzoneUno1' && C.stato().ascoltato === 'yt:CanzoneUno1', 'ascolto: ' + JSON.stringify(x) + ' ' + W.fileMj.join() + ' ' + JSON.stringify(C.stato()));
    ok(W.finche(() => W.suona() && W.id() === 'x:yt:CanzoneUno1', 3000) >= 0 && AM.now().id === 'yt:CanzoneUno1' && /^blob:/.test(W.musica()._src) && AM.now().title === 'Without Me',
      'non suona: ' + stato(W) + ' ' + JSON.stringify(AM.now()) + ' ' + W.musica()._src);
    ok(!T.has('yCanzoneUno1') && !saved.has('yCanzoneUno1'), 'l\'ascolto è entrato in libreria');
    // un ascolto in memoria non diventa un preferito (riaperta l'app non ci sarebbe più)
    ok(W.A.liste.preferito('x:yt:CanzoneUno1', true) === false && !(W.G.localStorage.getItem('am-fav-x') || '').includes('blob:'), 'preferito un ascolto in memoria');
    // scaricato dopo averlo ascoltato: subito sul telefono, senza riprenderlo dal cloud
    x = aspetta(AM.scaricaRete(r), 2000);
    ok(x.v && x.v.id === 'yCanzoneUno1' && !x.v.inArrivo && saved.has('yCanzoneUno1') && W.fileMj.length === 1 && T.get('yCanzoneUno1').size === 4321,
      'scaricato dopo l\'ascolto: ' + JSON.stringify(x) + ' ' + W.fileMj.join());
    // un altro ascolto: il file di prima si lascia mezzo minuto dopo (intanto il motore è passato al nuovo)
    const r2 = Object.assign({}, r, {id: 'CanzoneDue2', titolo: 'Lose Yourself'}), rev = W.revocati;
    x = aspetta(AM.anteprimaRete(r2), 3000);
    ok(x.v === true && W.fileMj.slice(-1)[0] === 'v:CanzoneDue2' && W.revocati === rev, 'secondo ascolto: ' + W.fileMj.join() + ' ' + (W.revocati - rev));
    W.avanza(31000);
    ok(W.revocati > rev && W.id() === 'x:yt:CanzoneDue2', 'il file del primo ascolto resta in memoria: ' + (W.revocati - rev) + ' ' + W.id());
    // il convertitore giù: l'ascolto lo dice, e niente suona al posto suo
    W.mjGuasto = true;
    x = aspetta(AM.anteprimaRete(Object.assign({}, r, {id: 'CanzoneTre3'})), 3000);
    ok(x.e && /non risponde/.test(x.e.message) && W.id() === 'x:yt:CanzoneDue2', 'ascolto con il convertitore giù: ' + JSON.stringify(x) + ' ' + W.id());
    W.mjGuasto = false;
    // dal catalogo di Apple: l'anteprima di 30 s, dal suo sito, subito (nel tocco), senza il cloud; senza anteprima, no
    const ANTE = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/aa/mzaf_1.plus.aac.p.m4a';
    const nF = W.fileMj.length, nC = W.cercaMj.length;
    let fatto = false;
    AM.anteprimaRete({id: '1440821643', fonte: 'it', titolo: 'Without Me', artista: 'Eminem', anteprima: ANTE}).then(() => { fatto = true; });
    ok(W.m.stato().id === 'x:it:1440821643', 'l\'anteprima di Apple non parte nel tocco: ' + W.m.stato().id);
    W.avanza(2000);
    ok(fatto && W.suona() && W.musica()._src === ANTE && W.fileMj.length === nF && W.cercaMj.length === nC, 'anteprima di Apple: ' + stato(W) + ' ' + W.musica()._src);
    x = aspetta(AM.anteprimaRete({id: '1481418646', fonte: 'it', titolo: 'Without Me', anteprima: 'https://audio-ssl.itunes.apple.com.esempio/itunes-assets/a.m4a'}), 500);
    ok(x.e && /non ha l'anteprima/.test(x.e.message), 'anteprima che non è di Apple: ' + JSON.stringify(x));
    // il cloud non può cercare: YouTube Music dal telefono (le canzoni: artista dal canale, niente dirette, Shorts, doppioni,
    // id sbagliati; la censurata in fondo, segnata), e il file lo dà sempre il cloud
    W.mjCercaNo = 'YouTube Music (Piped) non risponde dal cloud (pipedapi.ducks.party oltre 5 s, api.piped.private.coffee 502); mp3juice non accetta le richieste del cloud (403)';
    W.pipedStato = {'*': 200};
    x = aspetta(AM.cercaRete('eminem without me'));
    const P = x.v && x.v.risultati;
    ok(x.v && x.v.fonte === 'ytm' && x.v.qui && P.map(y => y.id).join() === 'PipedUno001,PipedTre003,PipedDue002' && W.chiestiPiped.length === 1 && !W.chiestiApple.length,
      'YouTube Music dal telefono: ' + JSON.stringify(x).slice(0, 400) + ' ' + W.chiestiPiped.join());
    ok(P[0].titolo === 'Without Me' && P[0].artista === 'Eminem' && P[0].durata === 291 && P[0].fonte === 'yt' && P[0].copertina === 'https://i.ytimg.com/vi/PipedUno001/mqdefault.jpg' &&
      P[1].artista === 'Eminem' && P[1].explicit === true && P[2].censurata === true && !P[0].censurata, 'canzoni dal telefono: ' + JSON.stringify(P));
    x = aspetta(AM.scaricaRete(P[0]), 2000);
    ok(x.v && !x.v.inArrivo && saved.has('yPipedUno001') && W.fileMj.slice(-1)[0] === 'v:PipedUno001', 'scaricato dalla ricerca del telefono: ' + JSON.stringify(x) + ' ' + W.fileMj.join());
    // senza canzoni: i video (artista e titolo dal nome del video)
    W.piped = {music_songs: [], videos: piped.videos};
    x = aspetta(AM.cercaRete('eminem without me video'));
    ok(x.v && x.v.fonte === 'yt' && x.v.risultati.length === 1 && x.v.risultati[0].artista === 'Eminem' && x.v.risultati[0].titolo === 'Without Me' &&
      /filter=videos$/.test(W.chiestiPiped.slice(-1)[0]), 'video dal telefono: ' + JSON.stringify(x).slice(0, 300) + ' ' + W.chiestiPiped.slice(-2).join());
    // la prima istanza giù: la seconda
    W.piped = piped; W.pipedStato = {'pipedapi.ducks.party': 502, '*': 200};
    const nP = W.chiestiPiped.length;
    x = aspetta(AM.cercaRete('eminem lose yourself'));
    ok(x.v && x.v.fonte === 'ytm' && W.chiestiPiped.length === nP + 2 && /^https:\/\/api\.piped\.private\.coffee\//.test(W.chiestiPiped[nP + 1]), 'la seconda istanza: ' + W.chiestiPiped.slice(nP).join());
    pulito(W);
  });

  prova('elenco condiviso senza rete: chi entra, chi si aggancia al brano del Mac, chi esce (un elenco vuoto non toglie niente)', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    W.avanza(500);
    const C = W.A.condivisi;
    const T = new Map([['r9', {id: 'r9', remote: true, sid: '9', title: 'Nove'}], ['yAAAAAAAAAAA', {id: 'yAAAAAAAAAAA', cond: 'yt:AAAAAAAAAAA', title: 'A'}],
      ['d0000000000000001', {id: 'd0000000000000001', title: 'Mio'}], ['d0000000000000002', {id: 'd0000000000000002', title: 'Mio 2'}],
      ['d0000000000000003', {id: 'd0000000000000003', title: 'Mio, rifiutato dal cloud'}],
      ['q77', {id: 'q77', cond: 'sc:77', title: 'Preso dal Mac', sidCond: '12'}]]);
    const mandati = new Set(['d:0000000000000001', 'd:0000000000000002']);
    const u = C.unisci([{k: 'yt:AAAAAAAAAAA', titolo: 'A', sid: '9'}, {k: 'd:0000000000000001', titolo: 'Mio'},
      {k: 'yt:BBBBBBBBBBB', titolo: 'B', durata: 10, copertina: 'https://i.ytimg.com/vi/BBBBBBBBBBB/mqdefault.jpg'},
      {k: 'yt:../../xx', titolo: 'cattivo'}, {k: 'd:1', titolo: 'corto'}, {k: 'sc:5'}], {T, saved: new Set(), mandati});
    ok(JSON.stringify(u.collega) === '[["yAAAAAAAAAAA","r9"]]', 'agganciati: ' + JSON.stringify(u.collega));
    ok(u.nuovi.length === 1 && u.nuovi[0].id === 'yBBBBBBBBBBB' && u.nuovi[0].cond === 'yt:BBBBBBBBBBB' &&
      u.nuovi[0].cover === 'u:https://i.ytimg.com/vi/BBBBBBBBBBB/mqdefault.jpg' && u.nuovi[0].duration === 10, 'nuovi: ' + JSON.stringify(u.nuovi));
    // via solo il mio che era nell'elenco; restano quello mai accettato dal cloud e quello già nella libreria del Mac
    ok(JSON.stringify(u.togli) === '["d0000000000000002"]', 'tolti: ' + JSON.stringify(u.togli));
    ok(!C.unisci([], {T, saved: new Set(), mandati}).togli.length, 'un elenco vuoto toglie i brani');
    ok(C.idDi('sc:42') === 'q42' && C.idDi('d:0123456789abcdef') === 'd0123456789abcdef' && C.kDi('yAAAAAAAAAAA') === 'yt:AAAAAAAAAAA' &&
      C.kDi('r5') === '' && C.kDi('d12') === '' && C.kDi('c12345') === '', 'id e chiavi (le copie degli invitati, c…, non sono di SoundCloud)');
    pulito(W);
  });

  prova('karaoke su tutti i brani con voce: la scorta prende anche i testi dei brani solo del telefono (dal disco, da internet)', () => {
    const mio = {id: 'd0123456789abcdef', src: 'disco|mia.mp3', title: 'Mia canzone', artist: 'Io', album: 'Casa', duration: 60, added: 50, size: 5000,
      fav: false, plays: 0, last: 0, cover: null};
    const f = {size: 5000, type: 'audio/mpeg', _durata: 60};
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi).concat([mio]), {[mio.id]: f}, NON_TUTTO), mac: 'giu', lrclib: {
      'Mia canzone': {trackName: 'Mia canzone', duration: 60, syncedLyrics: '[00:01.00]La mia canzone\n[00:04.00]la canto io'}}});
    W.Blob.prototype.constructor = W.Blob;
    Object.setPrototypeOf(f, W.Blob.prototype);
    W.carica();
    W.avanza(40000);
    const T = W.archivio('am-testi', 'testi'), j = (T.get('e:mia canzone|io') || {}).j || {};
    ok(j.stato === 'ok' && j.righe && j.righe.length === 2, 'testo del brano dal disco: ' + JSON.stringify(Array.from(T.keys())) + ' ' + JSON.stringify(j).slice(0, 200));
    ok(W.chiestiLrclib.some(u => /Mia%20canzone|Mia\+canzone/.test(u)), 'LRCLIB non chiesto: ' + W.chiestiLrclib.join(' '));
    pulito(W);
  });

  prova('chiusa da iOS mentre suonava: riapre lo stesso brano dallo stesso punto, con un tocco', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    W.avanza(1300);
    apriBrani(W);
    W.tocca(W.riga('r2'));
    W.avanza(12500);
    ok(W.suona() && W.id() === 'r2', 'non suona: ' + stato(W));
    const W2 = nuovo({memoria: W.memoria}).carica();
    W2.avanza(2000);
    ok(W2.id() === 'r2', 'la coda di prima non c\'è: ' + stato(W2));
    ok(W2.diario('chiusura improvvisa').length === 1, 'la chiusura improvvisa non è nel diario');
    ok(!W2.$('tocca').hidden, 'manca «tocca per riprendere»: ' + stato(W2));
    W2.tocca('#tocca');
    ok(W2.finche(() => W2.suona(), 1500) >= 0, 'il tocco non fa ripartire la musica: ' + stato(W2));
    ok(W2.L.currentTime > 8 && W2.L.currentTime < 14, 'riparte da ' + W2.L.currentTime.toFixed(1) + ' s invece che da circa 12');
    pulito(W2);
  });

  // 10/12/2026, Samuele: «Non aprire l'app Atlante d'exam quando apri l'app Atlante musica». La vecchia app all'avvio
  // riapriva l'ultimo modulo («am-x») se l'ultima scheda era «Altro»: con «Studio e idee» ogni apertura della musica finiva
  // su Atlante UCI, l'app d'esame
  prova('aprendo la musica si vede la musica: nessun modulo (Atlante UCI, l\'app d\'esame) si riapre da solo', () => {
    // il telefono com'era: l'ultima scheda «Altro» e «Studio e idee» aperto, per la vecchia app e per la nuova
    const W = nuovo({ls: Object.assign({'am-tab': 'altro', 'am-x': 'studio', 'am-tab-2': 'altro'}, NON_TUTTO)}).carica();
    W.avanza(1500);
    ok(W.$('xp').hidden && !W.$('xf').getAttribute('src'), 'all\'avvio si è aperto un modulo: ' + W.$('xf').getAttribute('src'));
    ok(W.testo('#view h1') === 'Libreria' && W.uno('#tabs button[data-t="libreria"]').classList.contains('on'), 'all\'avvio non c\'è la Libreria: «' +
      W.testo('#view').slice(0, 60) + '»');
    ok(!W.memoria.ls.has('am-x'), 'il modulo ricordato dalla vecchia app è rimasto');
    // Samuele apre «Studio e idee», poi iOS chiude l'app (o la riapre lui): riparte sulla musica, non sul modulo
    W.tocca('#tabs button[data-t="altro"]'); W.avanza(100);
    W.tocca('#view [data-k="studio"]'); W.avanza(100);
    ok(!W.$('xp').hidden && /^x\/studio\.html/.test(W.$('xf').getAttribute('src') || ''), '«Studio e idee» non si apre: ' + W.$('xf').getAttribute('src'));
    const W2 = nuovo({memoria: W.memoria}).carica();
    W2.avanza(1500);
    ok(W2.$('xp').hidden && !W2.$('xf').getAttribute('src'), 'riaperta, l\'app torna sul modulo: ' + W2.$('xf').getAttribute('src'));
    ok(W2.testo('#view h1') === 'Libreria', 'riaperta, l\'app non è sulla Libreria: «' + W2.testo('#view').slice(0, 60) + '»');
    pulito(W2);
    // solo un indirizzo che lo chiede apre un modulo (Condividi, Comandi Rapidi, le notifiche della chat)
    const W3 = nuovo({ls: NON_TUTTO, search: '?x=idee'}).carica();
    W3.avanza(1500);
    ok(!W3.$('xp').hidden && /^x\/idee\.html/.test(W3.$('xf').getAttribute('src') || ''), 'l\'indirizzo con ?x=idee non apre il modulo: ' + W3.$('xf').getAttribute('src'));
    pulito(W3);
  });

  prova('un pezzo che si rompe non ferma l\'app (playlist rotte, interfaccia rotta)', () => {
    const W = nuovo({ls: NON_TUTTO, primaDellAvvio: G => { G.A.liste.avvia = () => { throw new Error('rotte per prova'); }; }}).carica();
    W.avanza(1300);
    ok(W.diario('errore all\'avvio').some(v => v.passo === 'playlist'), 'il passo rotto non è nel diario');
    apriBrani(W);
    W.tocca(W.riga('r1'));
    ok(W.finche(() => W.suona(), 1500) >= 0, 'con le playlist rotte non suona: ' + stato(W));
    pulito(W, [{e: 'errore all\'avvio', passo: 'playlist'}]);
    const W2 = nuovo({ls: NON_TUTTO, primaDellAvvio: G => { G.A.ui.avvia = () => { throw new Error('rotta per prova'); }; }}).carica();
    W2.avanza(1300);
    W2.tocca(W2.D.body);   // il primo tocco sblocca i lettori
    W2.manda1({azione: 'suona', coda: ['3', '4']});
    ok(W2.finche(() => W2.suona() && W2.id() === 'r3', 2000) >= 0, 'con l\'interfaccia rotta non suona da lontano: ' + stato(W2));
    W2.schermata('nexttrack');
    ok(W2.finche(() => W2.suona() && W2.id() === 'r4', 2000) >= 0, 'con l\'interfaccia rotta la schermata bloccata non va: ' + stato(W2));
    pulito(W2, [{e: 'errore all\'avvio', passo: 'interfaccia'}]);
  });

  prova('quello che arriva da fuori (titoli, testi, nomi dei dispositivi) non diventa codice nella pagina', () => {
    const CATTIVO = {id: 7, title: '<img src=x onerror=alert(1)>', artist: '"><svg onload=alert(2)>', album: '</b><script>alert(3)</script>',
      albumArtist: "'><i onclick=alert(4)>", duration: 30, size: 1e6, added: 400, cover: '" onerror="alert(5)'};
    const ALTRO = {id: 'x1', nome: '<img src=x onerror=alert(6)>', tipo: 'pc', fa: 1, stato: {brano: {sid: '7', titolo: '<b onmouseover=alert(7)>t</b>',
      artista: '<i onclick=alert(8)>', copertina: 'javascript:alert(9)', durata: 30}, suona: true, t: 1, coda: ['7']}};
    const W = nuovo({ls: NON_TUTTO, brani: BRANI.concat([CATTIVO]), altri: [ALTRO],
      testi: {'7': {stato: 'ok', v: 1, righe: [{t: 1, testo: '<img src=x onerror=alert(10)>', parole: [{t: 1, testo: '<i onclick=alert(11)>'}]}],
        traduzione: {stato: 'ok', righe: ['<img src=x onerror=alert(12)>']}}}}).carica();
    W.avanza(1300);
    sicura(W, 'Libreria');
    apriBrani(W);
    sicura(W, 'Brani');
    W.tocca(W.riga('r7'));
    W.avanza(1000);
    sicura(W, 'lettore piccolo');
    W.tocca(W.riga('r7').querySelector('.mo'));
    sicura(W, 'scheda del brano');
    W.voce('Vai all\'album');
    W.avanza(100);
    sicura(W, 'album');
    W.tocca('#view .testa .di');
    W.avanza(100);
    sicura(W, 'artista');
    W.tocca('#tabs button[data-t="cerca"]');
    W.scrivi('#cIn', 'img');
    W.avanza(400);
    ok(W.tutti('#view .trk').length === 1, 'la ricerca non trova il brano: ' + W.testo('#cRis').slice(0, 80));
    sicura(W, 'Cerca');
    W.tocca('#mini .mtap');
    W.tocca('#npBtTesto');
    W.avanza(400);
    ok(W.tutti('#npTesto .r').length === 1, 'il testo non si vede');
    sicura(W, 'testo');
    W.tocca('#npBtCoda');
    sicura(W, 'coda');
    W.tocca('#npBtDisp');
    W.avanza(300);
    sicura(W, 'dispositivi');
    W.voce('alert(6)');   // l'altro dispositivo (anche «Questo iPhone» ha il titolo cattivo, nel brano che suona)
    W.voce('Comanda');
    W.avanza(300);
    sicura(W, 'lettore che comanda l\'altro dispositivo');
    ok(!W.uno('#npArt img'), 'la copertina javascript: è finita nel lettore');
    W.tocca('#tabs button[data-t="altro"]');
    W.tocca('#view [data-a="vai"][data-p="stato"]');
    W.avanza(100);
    sicura(W, 'stato dell\'app');
    pulito(W);
  });

  prova('si aggiorna da sola solo quando la musica non serve', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    W.avanza(1300);
    ok(!W.N.serviceWorker.controller.inviati.length, 'la copia su GitHub chiesta con il Mac acceso: ' + JSON.stringify(W.N.serviceWorker.controller.inviati));
    apriBrani(W);
    W.tocca(W.riga('r1'));
    W.avanza(2000);
    W.versione = 'Wed, 09 Dec 2026 21:00:00 GMT';
    W.nascondi(); W.avanza(1000); W.mostra(); W.avanza(1000);
    ok(W.ricaricata === 0, 'ricaricata mentre suonava');
    ok(W.suona(), 'la musica si è fermata per l\'aggiornamento');
    W.tocca('#miniPP');
    W.avanza(6000);
    ok(W.ricaricata === 1, 'in pausa non si è aggiornata');
    const c = JSON.parse(W.memoria.ls.get('am-coda') || 'null');
    ok(c && c.coda && c.coda.length === 6, 'la coda non è stata salvata prima di ricaricare');
    pulito(W);
  });

  prova('Mac spento: la versione nuova dalla copia su GitHub (chiesta al service worker), aperta solo quando la musica non serve', () => {
    const f1 = {size: 3e6, type: 'audio/mpeg', _durata: 300};
    const W = nuovo({memoria: memoriaCon(BRANI.map(metaDi), {r1: f1}, Object.assign({'am-testi-scorta': false}, NON_TUTTO)), mac: 'giu'});
    Object.setPrototypeOf(f1, W.Blob.prototype);
    W.carica();
    W.avanza(1300);
    const sw = W.N.serviceWorker;
    ok(!sw.controller.inviati.length, 'la copia su GitHub chiesta prima di sapere se il Mac risponde');
    W.avanza(15000);
    ok(JSON.stringify(sw.controller.inviati) === '[{"tipo":"specchio"}]', 'il Mac non risponde e la copia su GitHub non si chiede: ' + JSON.stringify(sw.controller.inviati));
    W.avanza(30 * 60000);
    ok(sw.controller.inviati.length === 2, 'ogni 30 minuti si richiede: ' + sw.controller.inviati.length);
    apriBrani(W);
    W.tocca(W.riga('r1'));
    W.avanza(2000);
    ok(W.suona(), 'non suona dal telefono con il Mac spento');
    sw.manda({tipo: 'altro'});
    sw.manda({tipo: 'versione-nuova'});
    W.avanza(1000);
    ok(W.ricaricata === 0, 'ricaricata mentre suonava');
    W.tocca('#miniPP');
    W.avanza(6000);
    ok(W.ricaricata === 1, 'in pausa la versione nuova non si è aperta: ' + W.ricaricata);
    pulito(W);
  });

  prova('coda, schede e tasto «indietro»: uno alla volta, senza tornare indietro di due pagine', () => {
    const W = nuovo({ls: NON_TUTTO}).carica();
    W.avanza(1300);
    apriBrani(W);
    ok(W.storia.length === 1, 'pagina «Brani» senza la voce per «indietro»: ' + W.storia.length);
    W.tocca(W.riga('r1'));
    W.avanza(500);
    W.tocca('#mini .mtap');
    W.tocca('#npBtCoda');
    ok(W.tutti('#npCoda .q').length === 5, 'brani dopo nella coda: ' + W.tutti('#npCoda .q').length);
    W.tocca('#npCoda [data-a="coda-svuota"]');
    W.avanza(100);
    ok(W.m.stato().coda.length === 1 && W.tutti('#npCoda .q').length === 0, 'la coda non si svuota: ' + W.m.stato().coda.length);
    ok(W.suona(), 'svuotando la coda la musica si è fermata');
    W.indietro();
    W.avanza(100);
    ok(!W.$('np').classList.contains('on'), '«indietro» non chiude il lettore');
    ok(/Brani/.test(W.testo('#view h1')), '«indietro» ha cambiato pagina invece di chiudere il lettore');
    W.tocca(W.riga('r2').querySelector('.mo'));
    W.avanza(400);
    ok(!W.$('sheet').hidden, 'la scheda del brano non si apre');
    W.indietro();
    W.avanza(400);
    ok(W.$('sheet').hidden && /Brani/.test(W.testo('#view h1')), '«indietro» con la scheda aperta');
    W.indietro();
    W.avanza(100);
    ok(W.testo('#view h1') === 'Libreria', '«indietro» non torna alla Libreria: ' + W.testo('#view h1'));
    ok(W.storia.length === 0, 'resta una voce in più nella cronologia: ' + W.storia.length);
    pulito(W);
  });

  prova('scarica tutta la musica sul telefono (acceso di serie), un brano alla volta', () => {
    const W = nuovo({}).carica();
    W.avanza(3000);
    ok(W.A.lib.saved.size === 6, 'brani sul telefono: ' + W.A.lib.saved.size);
    ok(W.archivio('atlante-musica', 'files').size === 6, 'file nell\'archivio: ' + W.archivio('atlante-musica', 'files').size);
    W.tocca('#view [data-a="vai"][data-p="scaricati"]');
    W.avanza(100);
    ok(W.tutti('#view .trk').length === 6 && /6 brani: suonano anche senza rete/.test(W.testo('#view')), '«Sul telefono»: ' + W.testo('#view').slice(0, 120));
    W.cadeMac();
    W.tocca(W.riga('r5'));
    ok(W.finche(() => W.suona() && W.id() === 'r5', 1000) >= 0 && /^blob:/.test(W.L.src), 'senza Mac il brano scaricato non suona: ' + stato(W));
    pulito(W);
  });

  // 12/12/2026, Samuele: «Hai tolto anche il crossfade progressivo / Rimettilo»
  // un MP3 finto ma vero per chi lo legge: MPEG-1 Layer III, 32 kHz, 32 kbit/s, mono, fotogrammi da 144 byte (36 ms), volume
  // (global_gain) 170 in tutti e due i granuli, part2_3_length e big_values > 0 (musica, non silenzio), dati a zero
  const mp3Finto = sec => {
    const n = Math.ceil(sec * 32000 / 1152), L = 144, b = new Uint8Array(n * L);
    const metti = (o, pos, v, k) => { for (let i = k - 1; i >= 0; i--, pos++) if ((v >> i) & 1) b[o + (pos >> 3)] |= 128 >> (pos & 7); return pos; };
    for (let f = 0; f < n; f++) {
      const o = f * L;
      b[o] = 0xFF; b[o + 1] = 0xFB; b[o + 2] = 0x18; b[o + 3] = 0xC4;
      let pos = 18;   // main_data_begin, private_bits, scfsi
      for (let g = 0; g < 2; g++) { pos = metti(o + 4, pos, 400, 12); pos = metti(o + 4, pos, 100, 9); pos = metti(o + 4, pos, 170, 8); pos += 30; }
    }
    return b;
  };
  const volumeDi = (b, f) => { let v = 0; for (let i = 0; i < 8; i++) { const pos = (f * 144 + 4) * 8 + 39 + i; v = (v << 1) | ((b[pos >> 3] >> (7 - (pos & 7))) & 1); } return v; };

  prova('dissolvenza tra i brani sul telefono: la libreria scrive il file, il brano dopo entra sull\'altro lettore, anche in un\'altra app; si spegne in «Altro»', () => {
    const lunghi = BRANI.map(b => Object.assign({}, b, {duration: b.id <= 4 ? 60 : b.duration}));
    const fs = {};
    lunghi.slice(0, 4).forEach(b => { const d = mp3Finto(b.duration); fs['r' + b.id] = {size: d.length, type: 'audio/mpeg', _durata: b.duration, _dati: d}; });
    const W = nuovo({memoria: memoriaCon(lunghi.map(metaDi), fs, NON_TUTTO), brani: lunghi});
    W.Blob.prototype.constructor = W.Blob;
    Object.keys(fs).forEach(k => Object.setPrototypeOf(fs[k], W.Blob.prototype));
    W.carica(); W.avanza(1300);
    apriBrani(W);
    W.tocca(W.riga('r1'));
    ok(W.finche(() => W.suona() && W.id() === 'r1', 2000) >= 0, 'Alba non suona: ' + stato(W));
    W.avanza(2000); W.nascondi(); W.azzeraBuchi();
    // 12 s prima della fine di Alba entra Brezza, sull'altro lettore
    ok(W.finche(() => W.id() === 'r2', 60000) >= 0, 'Brezza non arriva: ' + stato(W));
    const p1 = W.diario('dissolvenza: parte');
    ok(p1.length === 1 && p1[0].verso === 'r2' && p1[0].X === 12, 'la dissolvenza non è partita: ' + JSON.stringify(p1));
    ok(W.musica() === W.L2 && W.suona() && /^blob:/.test(W.L2.src), 'Brezza non suona dall\'altro lettore: ' + W.L2.src);
    ok(W.udibile(W.L), 'Alba non sta uscendo insieme a Brezza');
    // il file scritto: lungo uguale, cambia solo il volume, nei primi 12 s (l'entrata) e negli ultimi 12 (l'uscita)
    const cotto = W.byte(W.blobs.get(W.L2.src)), orig = fs.r2._dati, nf = orig.length / 144, X = Math.ceil(12 / 0.036);
    ok(cotto.length === orig.length, 'lunghezza cambiata: ' + cotto.length + ' invece di ' + orig.length);
    let fuori = 0;
    for (let i = 0; i < orig.length; i++) if (cotto[i] !== orig[i]) { const f = Math.floor(i / 144), k = i % 144; if ((f >= X && f < nf - X - 1) || k < 4 || k >= 21) fuori++; }
    ok(!fuori, fuori + ' byte cambiati fuori dal volume dei 12 s in testa e in coda');
    const v = f => volumeDi(cotto, f);
    ok(v(0) < 140 && v(Math.round(X / 2)) >= 166 && v(Math.round(X / 2)) <= 169 && v(X + 5) === 170 && v(Math.floor(nf / 2)) === 170 && v(nf - 1) < 140,
      'volume nel file scritto: inizio ' + v(0) + ', 6 s ' + v(Math.round(X / 2)) + ', metà ' + v(Math.floor(nf / 2)) + ', fine ' + v(nf - 1));
    // poi Cielo: 2 dissolvenze, senza buchi e senza sospensioni
    ok(W.finche(() => W.id() === 'r3' && W.diario('dissolvenza finita').length === 2, 60000) >= 0, 'Cielo non arriva: ' + stato(W));
    ok(W.diario('dissolvenza').length === 2 && !W.diario('dissolvenza annullata').length, 'passaggi: ' + W.diario('dissolvenza').length);
    ok(W.buchi() <= 100, 'buco di ' + W.buchi() + ' ms');
    ok(W.sospensioni === 0, 'iOS ha sospeso l\'app');
    // «Altro»: l'interruttore. Spento: Duna arriva come sempre, alla fine di Cielo (che finisce la sua uscita già scritta)
    W.mostra();
    W.tocca('#tabs button[data-t="altro"]'); W.avanza(200);
    const sw = () => W.uno('#view [data-a="dissolvenza"]');
    ok(sw() && sw().classList.contains('on') && /12 s tra due brani sul telefono/.test(W.testo('#view')), 'l\'interruttore della dissolvenza: «' + W.testo('#view').slice(0, 200) + '»');
    W.tocca(sw()); W.avanza(300);
    ok(W.G.localStorage.getItem('am-dissolvenza') === 'false' && !sw().classList.contains('on'), 'l\'interruttore non si spegne');
    ok(W.finche(() => W.id() === 'r4' && W.suona(), 70000) >= 0, 'Duna non arriva: ' + stato(W));
    ok(W.diario('dissolvenza: parte').length === 2 && W.buchi() <= 300, 'con la dissolvenza spenta: ' + W.diario('dissolvenza: parte').length + ' dissolvenze, buco ' + W.buchi());
    ok(volumeDi(W.byte(W.blobs.get(W.musica().src)), 0) === 170, 'Duna (scritta per entrare) parte dalla testa scritta, non da quella pulita');
    W.tocca(sw()); W.avanza(300);
    ok(W.G.localStorage.getItem('am-dissolvenza') === 'true' && sw().classList.contains('on'), 'l\'interruttore non si riaccende');
    pulito(W);
  });

  prova('dissolvenza: solo tra due brani sul telefono abbastanza lunghi, mai per i podcast; le guardie di una settimana', () => {
    const lunghi = BRANI.map(b => Object.assign({}, b, {duration: b.id <= 4 ? 60 : b.duration}));
    const fs = {};
    lunghi.filter(b => b.id !== 4).forEach(b => { fs['r' + b.id] = {size: 1e5, type: 'audio/mpeg', _durata: b.duration}; });   // Duna solo sul Mac
    const W = nuovo({memoria: memoriaCon(lunghi.map(metaDi), fs, NON_TUTTO), brani: lunghi});
    W.Blob.prototype.constructor = W.Blob;
    Object.keys(fs).forEach(k => Object.setPrototypeOf(fs[k], W.Blob.prototype));
    W.carica(); W.avanza(1500);
    const X = W.A.dissolvenza, x = (a, b) => X.secondi(a, b);
    const est = W.A.lib.esterno({id: 'p1', url: 'https://podcast.esempio/p1.mp3', title: 'Puntata', parlato: true});
    ok(x('r1', 'r2') === 12 && x('r3', 'r5') === 12, 'tra brani sul telefono: ' + x('r1', 'r2') + ', ' + x('r3', 'r5'));
    ok(x('r1', 'r4') === 0 && x('r4', 'r1') === 0, 'con un brano solo sul Mac: ' + x('r1', 'r4') + ', ' + x('r4', 'r1'));
    ok(x('r5', 'r1') === 0 && x('r1', 'r6') === 0, 'brani corti (40 s che esce, 22 s che entra): ' + x('r5', 'r1') + ', ' + x('r1', 'r6'));
    ok(x('r1', est.id) === 0 && x(est.id, 'r1') === 0 && x('r1', 'r99') === 0, 'podcast o brano che non c\'è');
    // le guardie: «nascosta» solo con l'app nascosta, «tutto» sempre; per una settimana
    X.spegni('nascosta', 'prova');
    ok(x('r1', 'r2') === 12, 'guardia di secondo piano a schermo acceso');
    W.nascondi();
    ok(x('r1', 'r2') === 0, 'guardia di secondo piano in secondo piano');
    W.mostra();
    W.tocca('#tabs button[data-t="altro"]'); W.avanza(200);
    ok(/Solo con l'app aperta fino al/.test(W.testo('#view')), 'la guardia non si vede in «Altro»: «' + W.testo('#view').slice(0, 300) + '»');
    X.spegni('tutto', 'prova');
    ok(x('r1', 'r2') === 0, 'guardia «tutto»');
    const ieri = k => W.G.localStorage.setItem(k, JSON.stringify(BASE + W.ora - 7 * 86400000 + 1000));   // spenta quasi una settimana fa
    ieri(X.NO); ieri(X.NASCOSTA_NO);
    W.nascondi();
    ok(x('r1', 'r2') === 0, 'la guardia è finita prima di una settimana');
    W.avanza(2000);
    ok(x('r1', 'r2') === 12, 'dopo una settimana la dissolvenza non torna: ' + x('r1', 'r2'));
    ok(W.diario('dissolvenza spenta per una settimana su questo dispositivo').length === 2, 'le guardie non sono nel diario');
    W.mostra();
    // un file che non si lascia leggere (un archivio bloccato): dopo poco il brano parte lo stesso, senza dissolvenza
    fs.r1.slice = () => ({size: 10, arrayBuffer: () => new W.Promessa(() => { })});
    W.m.suona(['r1', 'r2'], 0);
    ok(W.finche(() => W.suona() && W.id() === 'r1', 2500) >= 0, 'con il file che non si legge Alba non parte: ' + stato(W));
    ok(W.diario('dissolvenza: il file com\'è').some(v => v.m === 'lento' && v.id === 'r1'), 'il file lento non è nel diario');
    pulito(W);
  });

  // per cercare un guasto: il secondo argomento sceglie le prove (un pezzo del nome), il terzo quante voci del diario
  const filtro = argv[1] || '', voci = +argv[2] || 25;
  const fatte = [];
  for (const [nome, f] of prove) {
    if (filtro && nome.indexOf(filtro) < 0) continue;
    ultimo = null;
    try { f(); fatte.push(nome); } catch (e) {
      const W = ultimo;
      let d = '';
      try { d = W && W.A ? W.ultimeVoci(voci) : ''; } catch (x) { }
      const ecc = W && W.eccezioni.length ? '\nECCEZIONI: ' + W.eccezioni.slice(0, 3).map(x => x.dove + ': ' + x.msg).join(' || ') : '';
      const pila = e && e.name !== 'Prova' && e.stack ? '\n' + String(e.stack).split('\n').slice(0, 6).join('\n') : '';   // un guasto della prova o dell'app, non un controllo
      return 'PROVA FALLITA: «' + nome + '»: ' + (e && e.message) + pila + ecc + '\nDIARIO: ' + d;
    }
  }
  return 'OK ' + fatte.length + ' prove dell\'app intera (iPhone simulato): ' + fatte.map(n => n.split(':')[0]).join(' · ');
}
