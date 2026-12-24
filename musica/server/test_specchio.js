// Prove della copia dell'app su GitHub nel service worker (musica/sw.js) con JavaScriptCore, che c'è su ogni Mac:
//
//     osascript -l JavaScript test_specchio.js <cartella musica>
//
// sw.js gira tutto com'è (async/await diventano generatori, con le funzioni di test_app.js) su un telefono finto: la copia
// offline (caches), la rete (il Mac e GitHub Pages, ognuno con i suoi file e i suoi guasti), l'orologio e le finestre
// dell'app. Nessuna richiesta esce. Si prova che:
// - con il Mac che non risponde (o che risponde con un errore suo) la pagina e i suoi script arrivano da GitHub nella
//   copia offline con gli indirizzi del Mac, la pagina dopo tutti gli script, i vecchi via; i moduli già nella copia si
//   rinnovano (uno che non arriva resta com'era, quelli che il Mac non dava non si aggiungono); l'app lo sa
//   («versione-nuova», solo la finestra dell'app); a GitHub nessun biscotto, e un rimando altrove si rifiuta;
// - una copia su GitHub sbagliata (non una pagina, meno di 5 script, uno script che manca o non è JavaScript, un
//   rimando, nessuna risposta, 404) non tocca la copia offline, e la volta dopo, sistemata, arriva;
// - al più ogni 10 minuti, anche quando l'app lo chiede (messaggio «specchio»); con il Mac acceso, o che chiede la
//   password, GitHub non si chiede mai;
// - il Mac e GitHub insieme: la copia offline si cambia una volta per volta, e alla fine è completa.
// Scrive «OK …» o «PROVA FALLITA: …» (test_extra.py lo controlla).
ObjC.import('Foundation');

function run(argv) {
  const dir = String(argv[0] || '..').replace(/\/$/, ''), fatte = [];
  try {
    prove(dir, fatte);
    return 'OK ' + fatte.length + ' prove della copia su GitHub (service worker): ' + fatte.join(' · ');
  } catch (e) {
    return 'PROVA FALLITA: ' + ((e && e.message) || e) + (fatte.length ? ' (dopo: ' + fatte.join(' · ') + ')' : '');
  }
}

function leggi(p) {
  const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
  if (!s || (s.isNil && s.isNil())) throw new Error('file mancante: ' + p);
  return s.js;
}
// una funzione di primo livello presa da un file così com'è (come in test_notifiche.js)
function estrai(src, nome) {
  const m = new RegExp('\\n(async )?function ' + nome + '\\(').exec(src);
  if (!m) throw new Error('manca la funzione ' + nome);
  const i = m.index + 1;
  let k = src.indexOf('{', src.indexOf(')', i)), d = 0;
  for (; k < src.length; k++) {
    const ch = src[k];
    if (ch === '"' || ch === "'" || ch === '`') { k++; while (k < src.length && src[k] !== ch) { if (src[k] === '\\') k++; k++; } continue; }
    if (ch === '/' && src[k + 1] === '/') { while (k < src.length && src[k] !== '\n') k++; continue; }
    if (ch === '/' && src[k + 1] === '*') { k = src.indexOf('*/', k + 2) + 1; continue; }
    if (ch === '{') d++;
    else if (ch === '}' && !--d) break;
  }
  return src.slice(i, k + 1);
}
function riga(src, inizio) {
  const i = src.indexOf('\n' + inizio);
  if (i < 0) throw new Error('manca la riga «' + inizio + '…»');
  return src.slice(i + 1, src.indexOf('\n', i + 1));
}
// async/await → generatori: le funzioni di test_app.js (in osascript le Promise non vanno avanti durante run())
function trasformatore(dir) {
  const t = leggi(dir + '/server/test_app.js');
  const codice = riga(t, 'const PRIMA_DI_REGEX = ') + '\n' + ['maschera', 'chiudi', 'finePrimaria', 'trasforma'].map(n => estrai(t, n)).join('\n');
  return new Function(codice + '\nreturn trasforma;')();
}

/* ================= il telefono finto ================= */
const MAC = 'https://mac.esempio.ts.net', SCOPE = MAC + '/musica/', SW_LOC = SCOPE + 'sw.js';
const GH = 'https://samuelemanfredi.github.io', SPECCHIO = GH + '/atlante/musica/';
const BASE = Date.UTC(2026, 11, 24, 12, 0, 0);
const TIPO = {html: 'text/html; charset=utf-8', js: 'application/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png',
  webmanifest: 'application/manifest+json'};
const tipoDi = p => (p === '' || /\/$/.test(p) ? TIPO.html : TIPO[(/\.([a-z]+)(?:\?|$)/.exec(p) || [])[1]] || 'application/octet-stream');
function versione(v, nomi) {
  const html = '<!doctype html><meta charset="utf-8"><title>Atlante Musica ' + v + '</title>\n' +
    nomi.map(n => '<script src="app/' + n + '.js?v=' + v + '"></script>').join('\n') + '\n';
  const script = {};
  nomi.forEach(n => { script['app/' + n + '.js?v=' + v] = '// ' + n + '.js, versione ' + v; });
  return {v, html, script};
}
const NOMI = ['archivio', 'libreria', 'rete', 'motore', 'ui', 'avvio'];
const V1 = versione('1111111111', NOMI), V2 = versione('2222222222', NOMI.slice(0, 5).concat(['condivisi', 'avvio'])),
  V3 = versione('3333333333', NOMI);
const MODULI_MAC = ['x/kit.css', 'x/kit.js', 'x/cerca.html', 'x/chat.html', 'x/rete.html', 'x/posizione.js'];
const modulo = (p, v) => (/\.html$/.test(p) ? '<!doctype html><title>' + p + ' ' + v + '</title>' : '/* ' + p + ' ' + v + ' */');

function telefono(trasforma, src) {
  const W = {ora: 0, richieste: [], fuori: [], errori: [], mac: 'ok', macPagina: V1.html, macRitardo: 40, ghRitardo: 50, guasti: {}, ghIndice: V2.html};

  /* ---------- Promise finte (vanno avanti con W.drena), come in test_app.js ---------- */
  const Q = [], nonGestite = new Set();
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
        Q.push(() => {
          let una = false;
          try { th.call(v, x => { if (!una) { una = true; risolvi(p, x); } }, e => { if (!una) { una = true; rifiuta(p, e); } }); } catch (e) { if (!una) { una = true; rifiuta(p, e); } }
        });
        return;
      }
    }
    p._s = 1; p._v = v; corri(p);
  }
  function rifiuta(p, e) { p._s = 2; p._v = e; if (!p._gestita) nonGestite.add(p); corri(p); }
  function corri(p) { const cb = p._cb; p._cb = []; cb.forEach(c => Q.push(() => esegui(p, c))); }
  function esegui(p, c) {
    const f = p._s === 1 ? c.ok : c.ko;
    if (typeof f !== 'function') { if (p._s === 1) risolvi(c.q, p._v); else rifiuta(c.q, p._v); return; }
    let x;
    try { x = f(p._v); } catch (e) { rifiuta(c.q, e); return; }
    risolvi(c.q, x);
  }
  P.prototype.then = function (ok, ko) {
    const q = new P(() => { }), c = {ok, ko, q};
    this._gestita = true; nonGestite.delete(this);
    if (this._s) Q.push(() => esegui(this, c)); else this._cb.push(c);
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
  W.drena = () => { let n = 0; while (Q.length) { if (++n > 500000) throw new Error('promesse senza fine'); Q.shift()(); } };
  W.nonGestite = nonGestite;

  /* ---------- orologio ---------- */
  const T = new Map();
  let nT = 0;
  const setTimeout = (fn, ms) => { const id = ++nT; T.set(id, {id, t: W.ora + Math.max(0, +ms || 0), fn}); return id; };
  const clearTimeout = id => { T.delete(id); };
  W.avanza = ms => {
    const fine = W.ora + ms;
    W.drena();
    for (let n = 0; ; n++) {
      if (n > 100000) throw new Error('timer senza fine');
      let h = null;
      for (const x of T.values()) if (x.t <= fine && (!h || x.t < h.t || (x.t === h.t && x.id < h.id))) h = x;
      if (!h) break;
      T.delete(h.id); W.ora = h.t;
      h.fn();
      W.drena();
    }
    W.ora = fine;
    W.drena();
  };
  function DateF(...a) { return a.length ? new Date(...a) : new Date(BASE + W.ora); }
  DateF.now = () => BASE + W.ora;

  /* ---------- URL, Request, Response ---------- */
  function URLF(u, base) {
    u = String(u && u.href || u);
    let h = u;
    if (!/^[a-z]+:\/\//i.test(u)) {
      const b = String(base && base.href || base || '');
      if (!b) throw new TypeError('indirizzo relativo senza base: ' + u);
      if (u.charAt(0) === '/') h = /^[a-z]+:\/\/[^/]+/i.exec(b)[0] + u;
      else {
        let d = b.split(/[?#]/)[0], r = u;
        d = d.slice(0, d.lastIndexOf('/') + 1);
        while (r.indexOf('./') === 0) r = r.slice(2);
        h = d + r;
      }
    }
    const m = /^([a-z]+:\/\/[^/?#]+)([^?#]*)(\?[^#]*)?/i.exec(h);
    this.href = h; this.origin = m[1]; this.pathname = m[2] || '/'; this.search = m[3] || '';
  }
  URLF.prototype.toString = function () { return this.href; };
  function ReqF(u, o) {
    const da = u instanceof ReqF ? u : null;
    // come nel browser: una richiesta «navigate» non si copia con opzioni nuove
    if (da && da.mode === 'navigate' && o && Object.keys(o).length) throw new TypeError('richiesta navigate con opzioni nuove');
    o = o || {};
    this.url = da ? da.url : new URLF(u, SW_LOC).href;
    ['method', 'mode', 'cache', 'credentials', 'redirect', 'signal'].forEach(k => { this[k] = o[k] !== undefined ? o[k] : da ? da[k] : undefined; });
    this.method = this.method || 'GET'; this.mode = this.mode || 'cors'; this.cache = this.cache || 'default';
    this.credentials = this.credentials || 'same-origin'; this.redirect = this.redirect || 'follow';
  }
  function ResF(corpo, o) {
    o = o || {};
    this._c = corpo == null ? '' : String(corpo); this._letto = false;
    this.status = o.status === undefined ? 200 : o.status;
    this.ok = this.status >= 200 && this.status < 300;
    const h = {};
    Object.keys(o.headers || {}).forEach(k => { h[k.toLowerCase()] = String(o.headers[k]); });
    this._h = h;
    this.headers = {get: k => (h[String(k).toLowerCase()] === undefined ? null : h[String(k).toLowerCase()])};
    this.type = o.type || 'default'; this.redirected = !!o.redirected; this.url = o.url || '';
  }
  ResF.prototype.text = function () {
    if (this._letto) return P.reject(new TypeError('risposta già letta'));
    this._letto = true;
    return P.resolve(this._c);
  };
  ResF.prototype.json = function () { return this.text().then(t => JSON.parse(t)); };
  ResF.prototype.clone = function () {
    if (this._letto) throw new TypeError('clone di una risposta già letta');
    return new ResF(this._c, {status: this.status, headers: this._h, type: this.type, redirected: this.redirected, url: this.url});
  };
  ResF.error = () => new ResF('', {status: 0, type: 'error'});
  function ACF() {
    const s = this.signal = {aborted: false, _f: [], addEventListener(t, f) { if (t === 'abort') s._f.push(f); }};
    this.abort = () => { if (s.aborted) return; s.aborted = true; s._f.forEach(f => f()); };
  }
  const errore = (nome, msg) => { const e = new Error(msg); e.name = nome; return e; };

  /* ---------- la rete: il Mac e GitHub Pages ---------- */
  function fileMac(p) {
    if (p === '' || p === 'index.html') return {corpo: W.macPagina};
    for (const V of [V1, V2, V3]) if (V.script[p] !== undefined) return {corpo: V.script[p]};
    if (/^(manifest\.webmanifest|icon-192\.png\?v=2|icon-512\.png\?v=2|icon-maskable-512\.png\?v=2|apple-touch-icon\.png\?v=2)$/.test(p)) return {corpo: 'file ' + p};
    if (MODULI_MAC.indexOf(p) >= 0) return {corpo: modulo(p, 'v1')};
    if (p === 'x/gestione.html') return {stato: 403, tipo: 'text/plain; charset=utf-8', corpo: 'non per questo account'};
    return {stato: 404, tipo: 'text/plain; charset=utf-8', corpo: 'non c\'è'};
  }
  function fileGH(p) {
    if (W.guasti[p]) return W.guasti[p];
    if (p === 'index.html') return {corpo: W.ghIndice};
    for (const V of [V2, V3]) if (V.script[p] !== undefined) return {corpo: V.script[p]};
    if (MODULI_MAC.indexOf(p) >= 0 || p === 'x/gestione.html' || p === 'x/podcast.html') return {corpo: modulo(p, 'v2')};
    return {stato: 404, tipo: 'text/html; charset=utf-8', corpo: '<!doctype html><title>404</title>'};
  }
  function fetch(r, o) {
    const q = new ReqF(r, o);
    const x = {url: q.url, method: q.method, mode: q.mode, cache: q.cache, credentials: q.credentials, redirect: q.redirect, t: W.ora, fine: null};
    W.richieste.push(x);
    return new P((ok, ko) => {
      let chiusa = false;
      const chiudi = f => { if (!chiusa) { chiusa = true; x.fine = W.ora; f(); } };
      if (q.signal) q.signal.addEventListener('abort', () => chiudi(() => ko(errore('AbortError', 'interrotta'))));
      const dopo = (ms, f) => setTimeout(() => chiudi(f), ms);
      const risposta = (f, p, extra) => new ResF(f.corpo, Object.assign({status: f.stato || 200, headers: {'Content-Type': f.tipo || tipoDi(p)}, url: q.url,
        type: q.url.indexOf(MAC) === 0 ? 'basic' : 'cors'}, extra || {}));
      if (q.url.indexOf(MAC + '/') === 0) {
        const p = q.url.indexOf(SCOPE) === 0 ? q.url.slice(SCOPE.length) : q.url;
        const m = W.mac;
        if (m === 'muto') return;   // un Mac spento dietro Tailscale: la connessione resta lì
        if (m === 'giu') { dopo(5, () => ko(new TypeError('Load failed'))); return; }
        if (typeof m === 'number') { dopo(W.macRitardo, () => ok(new ResF(m === 401 ? 'password' : 'Bad Gateway', {status: m, headers: {'Content-Type': 'text/plain'}, url: q.url}))); return; }
        dopo(W.macRitardo, () => { const f = fileMac(p); ok(risposta(f, p)); });
        return;
      }
      if (q.url.indexOf(SPECCHIO) === 0) {
        const p = q.url.slice(SPECCHIO.length), f = fileGH(p);
        if (f.muto) return;
        if (f.rimando) {
          if (q.redirect === 'error') { dopo(W.ghRitardo, () => ko(new TypeError('rimando non permesso'))); return; }
          W.fuori.push(f.rimando);   // seguito: la pagina di un altro sito
          dopo(W.ghRitardo, () => ok(new ResF(V3.html, {status: 200, headers: {'Content-Type': TIPO.html}, url: f.rimando, redirected: true, type: 'cors'})));
          return;
        }
        dopo(W.ghRitardo, () => ok(risposta(f, p)));
        return;
      }
      W.fuori.push(q.url);
      dopo(5, () => ko(new TypeError('rete finta: ' + q.url)));
    });
  }
  W.fetch = fetch;
  W.gh = () => W.richieste.filter(x => x.url.indexOf(GH) === 0);

  /* ---------- la copia offline (Cache API) ---------- */
  const nomi = new Map();
  const chiave = r => (r instanceof ReqF ? r.url : new URLF(r, SW_LOC).href);
  function cacheF() {
    const m = new Map();
    const metti = (r, res) => { if (res._letto) return P.reject(new TypeError('put di una risposta già letta')); m.set(chiave(r), res); return P.resolve(); };
    return {
      _m: m,
      match: r => P.resolve(m.has(chiave(r)) ? m.get(chiave(r)).clone() : undefined),
      put: metti,
      add: r => fetch(r).then(res => { if (!res.ok) throw new TypeError('add: ' + res.status); return metti(r, res); }),
      addAll: l => P.all(l.map(r => fetch(r).then(res => { if (!res.ok) throw new TypeError('addAll: ' + res.status); return res; })))
        .then(rs => { rs.forEach((res, i) => { m.set(chiave(l[i]), res); }); }),
      keys: () => P.resolve(Array.from(m.keys()).map(u => new ReqF(u))),
      delete: r => P.resolve(m.delete(chiave(r)))
    };
  }
  const caches = {
    open: n => { if (!nomi.has(n)) nomi.set(n, cacheF()); return P.resolve(nomi.get(n)); },
    match: r => { for (const c of nomi.values()) if (c._m.has(chiave(r))) return P.resolve(c._m.get(chiave(r)).clone()); return P.resolve(undefined); },
    keys: () => P.resolve(Array.from(nomi.keys())),
    delete: n => P.resolve(nomi.delete(n))
  };
  W.copia = () => {
    const c = nomi.get(W.CACHE), o = {};
    if (c) c._m.forEach((res, u) => { o[u] = {testo: res._c, tipo: res.headers.get('content-type'), h: res._h}; });
    return o;
  };

  /* ---------- il service worker ---------- */
  const asc = {};
  W.finestre = [{url: SCOPE, frameType: 'top-level', ricevuti: [], postMessage(m) { this.ricevuti.push(JSON.parse(JSON.stringify(m))); }},
    {url: SCOPE + 'x/cerca.html', frameType: 'nested', ricevuti: [], postMessage(m) { this.ricevuti.push(JSON.parse(JSON.stringify(m))); }}];
  const self = {
    registration: {scope: SCOPE, showNotification: () => P.resolve(), getNotifications: () => P.resolve([])},
    location: {href: SW_LOC, origin: MAC},
    addEventListener: (t, f) => { asc[t] = f; },
    skipWaiting: () => P.resolve(),
    clients: {claim: () => P.resolve(), matchAll: () => P.resolve(W.finestre.slice()), openWindow: () => P.resolve(null)}
  };
  const env = {self, location: self.location, caches, fetch, Request: ReqF, Response: ResF, URL: URLF, Promise: P, __co, setTimeout, clearTimeout,
    Date: DateF, AbortController: ACF, indexedDB: undefined, console: {log() { }}};
  new Function('env', 'with (env) {\n' + trasforma(src, 'sw.js') + '\n}')(env);
  W.CACHE = /const CACHE = '([^']+)'/.exec(src)[1];
  W.evento = (tipo, e) => {
    e.waitUntil = p => { P.resolve(p).then(null, err => { W.errori.push(tipo + ': ' + ((err && err.message) || err)); }); };
    if (!asc[tipo]) throw new Error('il service worker non ascolta «' + tipo + '»');
    asc[tipo](e);
    W.drena();
    return e;
  };
  W.installa = () => { W.evento('install', {}); W.avanza(1000); W.evento('activate', {}); W.avanza(100); };
  W.naviga = p => {
    let ris = null;
    W.evento('fetch', {request: new ReqF(SCOPE + p, {mode: 'navigate'}), respondWith(x) { P.resolve(x).then(r => { ris = r; }); }});
    return () => ris;
  };
  W.messaggio = d => W.evento('message', {data: d});
  return W;
}

/* ================= le prove ================= */
function prove(dir, fatte) {
  const trasforma = trasformatore(dir), src = leggi(dir + '/sw.js');
  const ok = (c, m) => { if (!c) throw new Error(m); };
  const prova = (nome, f) => { try { f(); } catch (e) { throw new Error('«' + nome + '»: ' + ((e && e.message) || e)); } fatte.push(nome); };
  const nuovo = () => { const W = telefono(trasforma, src); W.installa(); return W; };
  const pulito = W => {
    ok(!W.errori.length, 'errori nel service worker: ' + W.errori.join(' | '));
    ok(!W.nonGestite.size, 'promesse rifiutate senza nessuno che se ne occupa: ' + Array.from(W.nonGestite).map(p => String(p._v && p._v.message || p._v)).join(' | '));
    ok(!W.fuori.length, 'richieste fuori dal Mac e da GitHub: ' + W.fuori.join(' '));
    ok(W.gh().every(x => x.credentials === 'omit' && x.method === 'GET'), 'a GitHub con i biscotti: ' + JSON.stringify(W.gh().filter(x => x.credentials !== 'omit')));
  };
  const appJs = W => Object.keys(W.copia()).filter(u => /\/app\/[a-z]+\.js\?v=/.test(u)).sort();
  const chiavi = V => Object.keys(V.script).map(p => SCOPE + p).sort();
  const pagina = W => (W.copia()[SCOPE + 'index.html'] || {}).testo;
  // la copia offline è completa con la pagina di V: la pagina e tutti i suoi script (giusti)
  const completa = (W, V, dove) => {
    ok(pagina(W) === V.html, dove + ': nella copia offline non c\'è la pagina ' + V.v + ': ' + String(pagina(W)).slice(0, 120));
    const c = W.copia();
    Object.keys(V.script).forEach(p => { ok(c[SCOPE + p] && c[SCOPE + p].testo === V.script[p], dove + ': ' + p + ' manca o è diverso'); });
  };
  // ed è solo quella di V: gli script delle altre versioni via
  const copiaDi = (W, V, dove) => {
    completa(W, V, dove);
    ok(JSON.stringify(appJs(W)) === JSON.stringify(chiavi(V)), dove + ': gli script nella copia offline: ' + appJs(W).join(' '));
  };

  prova('Mac che non risponde: la versione nuova da GitHub nella copia offline, con gli indirizzi del Mac, per il prossimo avvio', () => {
    const W = nuovo();
    copiaDi(W, V1, 'installata');
    const c0 = W.copia();
    ok(MODULI_MAC.every(p => c0[SCOPE + p]) && !c0[SCOPE + 'x/gestione.html'], 'moduli installati: ' + Object.keys(c0).filter(u => /\/x\//.test(u)).join(' '));
    ok(!W.gh().length, 'GitHub chiesto con il Mac acceso');
    W.mac = 'muto';
    const r = W.naviga('');
    W.avanza(3100);
    ok(r() && r()._c === V1.html, 'con il Mac che non risponde non si apre la copia offline: ' + (r() && r()._c.slice(0, 80)));
    W.avanza(6800);
    ok(!W.gh().length, 'GitHub chiesto prima di 10 s');
    W.avanza(120);
    const g = W.gh();
    ok(g.length === 1 && g[0].url === SPECCHIO + 'index.html' && g[0].redirect === 'error' && /^(no-cache|no-store|reload)$/.test(g[0].cache),
      'dopo 10 s la pagina da GitHub: ' + JSON.stringify(g));
    W.avanza(5000);
    copiaDi(W, V2, 'da GitHub');
    const c = W.copia(), ip = c[SCOPE + 'index.html'];
    ok(/^text\/html/.test(ip.tipo) && ip.h['x-frame-options'] === 'SAMEORIGIN' && ip.h['content-security-policy'] === "frame-ancestors 'self'",
      'la pagina nella copia senza le protezioni del Mac: ' + JSON.stringify(ip.h));
    ok(chiavi(V2).every(u => /javascript/.test(c[u].tipo)), 'script senza il tipo: ' + chiavi(V2).map(u => c[u].tipo).join(' '));
    // i moduli già nella copia si rinnovano; uno che non arriva resta com'era; quelli che il Mac non dava non entrano
    ['x/kit.css', 'x/kit.js', 'x/cerca.html', 'x/chat.html', 'x/rete.html', 'x/posizione.js'].forEach(p => {
      ok(c[SCOPE + p] && c[SCOPE + p].testo === modulo(p, 'v2'), 'modulo non rinnovato: ' + p + ': ' + (c[SCOPE + p] && c[SCOPE + p].testo));
    });
    ok(/^text\/css/.test(c[SCOPE + 'x/kit.css'].tipo) && /javascript/.test(c[SCOPE + 'x/kit.js'].tipo), 'tipo dei file dei moduli');
    ok(c[SCOPE + 'x/cerca.html'].h['x-frame-options'] === 'SAMEORIGIN' && c[SCOPE + 'x/cerca.html'].h['content-security-policy'] === "frame-ancestors 'self'",
      'modulo senza le protezioni del Mac: ' + JSON.stringify(c[SCOPE + 'x/cerca.html'].h));
    ok(!c[SCOPE + 'x/gestione.html'] && !c[SCOPE + 'x/podcast.html'], 'entrati moduli che il Mac non dava');
    ok(c[SCOPE + 'manifest.webmanifest'] && c[SCOPE + 'icon-192.png?v=2'], 'la copia ha perso il resto');
    ok(JSON.stringify(W.finestre[0].ricevuti) === '[{"tipo":"versione-nuova"}]' && !W.finestre[1].ricevuti.length,
      'l\'app non sa della versione nuova: ' + JSON.stringify(W.finestre.map(f => f.ricevuti)));
    // al prossimo avvio si apre la versione nuova
    const r2 = W.naviga('');
    W.avanza(3100);
    ok(r2() && r2()._c === V2.html, 'al secondo avvio non si apre la versione nuova');
    pulito(W);
  });

  prova('al più ogni 10 minuti, anche quando l\'app lo chiede; la volta dopo, niente di nuovo: solo i moduli, e nessun avviso', () => {
    const W = nuovo();
    W.mac = 'muto';
    W.naviga('');
    W.avanza(20000);
    const n0 = W.gh().length;
    ok(n0 >= 8, 'richieste a GitHub: ' + n0);
    W.naviga('');
    W.avanza(20000);
    W.messaggio({tipo: 'specchio'});
    W.messaggio({tipo: 'altro'});
    W.messaggio(null);
    W.avanza(20000);
    ok(W.gh().length === n0, 'GitHub richiesto prima di 10 minuti: ' + W.gh().slice(n0).map(x => x.url.slice(GH.length)).join(' '));
    W.avanza(10 * 60000);
    W.messaggio({tipo: 'specchio'});
    W.avanza(20000);
    const nuove = W.gh().slice(n0).map(x => x.url.slice(SPECCHIO.length));
    ok(nuove[0] === 'index.html' && !nuove.some(p => /^app\//.test(p)) && nuove.indexOf('x/cerca.html') >= 0,
      'dopo 10 minuti: ' + nuove.join(' '));
    ok(W.finestre[0].ricevuti.length === 1, 'avviso di una versione nuova che non c\'è: ' + JSON.stringify(W.finestre[0].ricevuti));
    copiaDi(W, V2, 'la seconda volta');
    pulito(W);
  });

  prova('Mac con un errore suo (502) o che rifiuta la connessione: GitHub subito, senza aspettare 10 s', () => {
    [502, 'giu'].forEach(m => {
      const W = nuovo();
      W.mac = m;
      const t0 = W.ora, r = W.naviga('');
      W.avanza(300);
      ok(r() && r()._c === V1.html, m + ': non si apre la copia offline');
      const g = W.gh()[0];
      ok(g && g.url === SPECCHIO + 'index.html' && g.t - t0 <= 100, m + ': GitHub non chiesto subito: ' + JSON.stringify(g) + ' dalle ' + t0);
      W.avanza(5000);
      copiaDi(W, V2, m);
      pulito(W);
    });
  });

  prova('Mac acceso (con una versione sua) o che chiede la password: GitHub mai', () => {
    const W = nuovo();
    W.macPagina = V3.html;
    const r = W.naviga('');
    W.avanza(30000);
    ok(r() && r()._c === V3.html, 'con il Mac acceso non si apre la sua pagina');
    copiaDi(W, V3, 'dal Mac');
    ok(!W.gh().length, 'GitHub chiesto con il Mac acceso');
    ok(!W.finestre[0].ricevuti.length, 'avviso da GitHub con il Mac acceso');
    pulito(W);
    const W2 = nuovo();
    W2.mac = 401;
    W2.naviga('');
    W2.avanza(30000);
    ok(!W2.gh().length, 'GitHub chiesto con il Mac che chiede la password');
    copiaDi(W2, V1, 'con la password');
    pulito(W2);
  });

  prova('una copia su GitHub sbagliata non tocca la copia offline; sistemata, la volta dopo arriva', () => {
    const sbagliate = [
      ['non è una pagina', {'index.html': {tipo: 'text/plain; charset=utf-8', corpo: V2.html}}],
      ['meno di 5 script', (() => {   // una pagina che non è l'app, anche se i suoi script ci sono
        const V4 = versione('4444444444', ['archivio', 'libreria', 'rete', 'avvio']), g = {'index.html': {corpo: V4.html}};
        Object.keys(V4.script).forEach(p => { g[p] = {corpo: V4.script[p]}; });
        return g;
      })()],
      ['uno script che manca', {'app/condivisi.js?v=2222222222': {stato: 404, tipo: 'text/html; charset=utf-8', corpo: '<title>404</title>'}}],
      ['uno script che non è JavaScript', {'app/ui.js?v=2222222222': {tipo: 'text/html; charset=utf-8', corpo: '<title>altro</title>'}}],
      ['un rimando a un altro sito', {'index.html': {rimando: 'https://altro.esempio/musica/index.html'}}],
      ['nessuna risposta', {'index.html': {muto: true}}],
      ['la pagina non c\'è (404)', {'index.html': {stato: 404, tipo: 'text/html; charset=utf-8', corpo: '<title>404</title>'}}]
    ];
    sbagliate.forEach(([nome, guasti]) => {
      const W = nuovo();
      W.mac = 'muto';
      W.guasti = guasti;
      W.naviga('');
      W.avanza(60000);
      // gli script arrivati prima di quello sbagliato possono restare (giusti): la pagina resta quella di prima, completa
      completa(W, V1, nome);
      ok(appJs(W).every(u => chiavi(V1).indexOf(u) >= 0 || chiavi(V2).indexOf(u) >= 0), nome + ': script estranei nella copia: ' + appJs(W).join(' '));
      ok(MODULI_MAC.every(p => W.copia()[SCOPE + p].testo === modulo(p, 'v1')), nome + ': moduli cambiati da una copia sbagliata');
      ok(!W.finestre[0].ricevuti.length, nome + ': avviso di una versione nuova');
      pulito(W);
      W.guasti = {};
      W.avanza(10 * 60000);
      W.messaggio({tipo: 'specchio'});
      W.avanza(30000);
      copiaDi(W, V2, nome + ', poi sistemata');
      pulito(W);
    });
  });

  prova('il Mac e GitHub insieme: la copia offline si cambia una volta per volta, e alla fine è completa', () => {
    const W = nuovo();
    W.macPagina = V3.html;
    W.macRitardo = 11000;   // il Mac risponde dopo 11 s, mentre la copia su GitHub sta entrando
    W.ghRitardo = 500;
    const r = W.naviga('');
    W.avanza(3100);
    ok(r() && r()._c === V1.html, 'non si apre la copia offline');
    W.avanza(120000);
    const finiGH = W.gh().map(x => x.fine).filter(t => t !== null);
    const primo3 = W.richieste.filter(x => /v=3333333333/.test(x.url))[0];
    ok(finiGH.length >= 8 && primo3, 'richieste: ' + finiGH.length + ' ' + JSON.stringify(primo3));
    ok(primo3.t >= Math.max(...finiGH), 'la pagina del Mac è entrata mentre entrava quella di GitHub: script del Mac a ' + primo3.t + ' ms, GitHub fino a ' + Math.max(...finiGH) + ' ms');
    copiaDi(W, V3, 'alla fine');
    pulito(W);
  });
}
