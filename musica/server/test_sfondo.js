// Prove della musica con l'app in secondo piano sull'iPhone (musica/index.html) con JavaScriptCore, che c'è su ogni Mac:
//
//     osascript -l JavaScript test_sfondo.js ../index.html
//
// 07/12/2026, «la musica si stoppa quando cambio app». Le funzioni del lettore si prendono dall'app così come sono
// (load, next, l'errore del lettore, la guardia, il cloud, il ponte) e girano in un iPhone simulato, con un orologio finto:
// - con l'app nascosta iOS tiene viva la pagina solo finché un lettore suona: dopo 10 s di silenzio la sospende e la
//   musica non riparte più finché non si torna nell'app. Le prove falliscono se succede quando c'era qualcosa da suonare;
// - in secondo piano parte solo un lettore che teneva la sessione audio (che suonava quando l'app si è nascosta): un
//   lettore diverso viene rifiutato (19/11 e 23/11/2026: lì «suona» e non si sente niente);
// - un lettore che arriva alla fine del brano, mentre nient'altro suona, chiude la sessione audio dell'app (23/11/2026;
//   WebKit, MediaSessionManagerCocoa::sessionWillEndPlayback);
// - il ponte (07/12/2026, un fruscio quasi muto in loop con l'app nascosta) a scelta: iOS lo lascia partire
//   (ponteOk, la previsione) o lo rifiuta (il caso peggiore: tutto deve andare come prima); unoSolo: un iOS che ferma un
//   lettore quando ne parte un altro (il ponte deve spegnersi da solo);
// - il Mac (spento, o che smette di rispondere) e il cloud (giù: 503 fino a mezzanotte UTC, errore, rete) a piacere.
// Scrive «OK …» o «PROVA FALLITA: …» (test_extra.py lo controlla).
ObjC.import('Foundation');

function run(argv) {
  const fatte = [];
  try {
    prove(leggi(argv[0] || '../index.html'), fatte);
    return 'OK ' + fatte.length + ' prove: ' + fatte.join(', ');
  } catch (e) {
    return 'PROVA FALLITA: ' + ((e && e.message) || e) + (fatte.length ? ' (dopo: ' + fatte.join(', ') + ')' : '');
  }
}

function leggi(p) {
  const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
  if (!s || s.isNil()) throw new Error('non trovo ' + p);
  return s.js;
}

/* ---------- estrazione delle funzioni dall'app (come in test_mix.js) ---------- */
function estrai(src, nome) {
  const m = new RegExp('\\n(async )?function ' + nome + '\\(').exec(src);
  if (!m) throw new Error("nell'app manca la funzione " + nome);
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
  if (i < 0) throw new Error("nell'app manca la riga «" + inizio + '…»');
  return src.slice(i + 1, src.indexOf('\n', i + 1));
}
const ha = (src, nome) => new RegExp('\\n(async )?function ' + nome + '\\(').test(src);

/* ---------- promesse finte: si risolvono quando lo dice la simulazione (drena), come i microtask del browser ---------- */
const MICRO = [];
function drena() { let n = 0; while (MICRO.length) { if (++n > 1e6) throw new Error('promesse senza fine'); MICRO.shift()(); } }
class SP {
  constructor(ex) {
    this.s = 0; this.v = undefined; this.cb = []; let fatto = false;
    const ok = v => { if (!fatto) { fatto = true; this._ris(v); } }, ko = e => { if (!fatto) { fatto = true; this._fin(2, e); } };
    try { ex(ok, ko); } catch (e) { ko(e); }
  }
  _ris(v) { if (v && typeof v.then === 'function') MICRO.push(() => v.then(x => this._fin(1, x), e => this._fin(2, e))); else this._fin(1, v); }
  _fin(s, v) { if (this.s) return; this.s = s; this.v = v; this.cb.splice(0).forEach(f => MICRO.push(f)); }
  then(ok, ko) {
    return new SP((res, rej) => {
      const f = () => { try { if (this.s === 1) res(typeof ok === 'function' ? ok(this.v) : this.v); else if (typeof ko === 'function') res(ko(this.v)); else rej(this.v); } catch (e) { rej(e); } };
      if (this.s) MICRO.push(f); else this.cb.push(f);
    });
  }
  catch(ko) { return this.then(null, ko); }
  finally(fn) { return this.then(v => { fn(); return v; }, e => { fn(); throw e; }); }
  static resolve(v) { return v instanceof SP ? v : new SP(r => r(v)); }
  static reject(e) { return new SP((r, j) => j(e)); }
  static all(a) { return new SP((res, rej) => { const out = []; let n = a.length; if (!n) return res(out); a.forEach((p, i) => SP.resolve(p).then(v => { out[i] = v; if (!--n) res(out); }, rej)); }); }
}
// una funzione «async function nome(…)» dell'app che gira con le promesse finte (diventa un generatore)
function sincrona(f) {
  const testa = f.slice(0, f.indexOf('{') + 1), corpo = f.slice(f.indexOf('{') + 1, -1);
  return testa.replace('async function', 'function') + ' return corri(function* () {' + corpo.replace(/\bawait /g, 'yield ') + '}.bind(this)); }';
}
function corri(gen) {
  return new SP((res, rej) => {
    const it = gen();
    const passo = (v, err) => { let r; try { r = err ? it.throw(v) : it.next(v); } catch (e) { return rej(e); } if (r.done) return res(r.value); SP.resolve(r.value).then(x => passo(x), e => passo(e, true)); };
    passo();
  });
}
function vero(c, msg) { if (!c) throw new Error(msg); }

/* ---------- le funzioni dell'app che servono al lettore ---------- */
const FUNZIONI = ['load', 'stop', 'next', 'controllaPassaggio', 'sfondoAttivo', 'sfondoImposta', 'sfondoControlla', 'lettoreErrore', 'streamWhy',
  'cloudPronto', 'dalCloud', 'fileUrl', 'serveIlMac', 'aspettaMac', 'macTornato', 'macTace', 'macRisponde', 'guardiaGiro', 'posVoluta',
  'seekOnLoad', 'riprendiDopoInterruzione', 'passaAlDiretto', 'verificaDiretto', 'fuoriTasto', 'fuoriStato'];
// quelle nuove del 07/12/2026: prima della correzione non c'erano (la prova gira lo stesso e mostra il difetto)
const NUOVE = ['cloudGiu', 'cloudSegnaGiu', 'ponteVuole', 'ponteGiro', 'ponteColpa', 'ponteCollega', 'ponteAudio', 'pausaInattesa'];
const RIGHE = ['const canPlay = ', 'var SFONDO = ', 'const GUARDIA = ', 'const MACATT = ', 'const ERRATT = ', 'const INTERR = ', 'const SRV_TOLLERA = '];
const RIGHE_NUOVE = ['const PONTE_IN = '];
function caricaApp(src, env) {
  const nomi = FUNZIONI.concat(NUOVE.filter(n => ha(src, n)));
  const righe = RIGHE.concat(RIGHE_NUOVE.filter(r => src.indexOf('\n' + r) >= 0)).map(r => riga(src, r));
  const codice = righe.join('\n') + '\n' + nomi.map(n => { const f = estrai(src, n); return /^async /.test(f) ? sincrona(f) : f; }).join('\n');
  const fuori = nomi.concat(['canPlay', 'SFONDO', 'GUARDIA', 'MACATT', 'ERRATT', 'INTERR'], RIGHE_NUOVE.filter(r => src.indexOf('\n' + r) >= 0).map(r => r.split(' ')[1]));
  const f = new Function('env', 'with (env) { return (function () {\n' + codice + '\nreturn {' + fuori.join(',') + '};\n})(); }');
  return f(env);
}

/* ---------- l'iPhone simulato ---------- */
// Date con l'orologio della simulazione (Date.now e new Date() senza argomenti)
function oraFinta(W) { const D = function (...a) { return a.length ? new Date(...a) : new Date(1.8e12 + W.t); }; D.now = () => 1.8e12 + W.t; return D; }
const CLOUD_URL = 'https://cloud.prova/atlante-cloud/';
const BRANI = [   // A e D sul telefono, B e C solo sul Mac e nel cloud
  {id:'rA', title:'Brano A', sid:'A', duration:200, tel:true},
  {id:'rB', title:'Brano B', sid:'B', duration:180},
  {id:'rC', title:'Brano C', sid:'C', duration:190},
  {id:'rD', title:'Brano D', sid:'D', duration:210, tel:true},
  {id:'rE', title:'Brano E', sid:'E', duration:170}];

function iphone(src, opz) {
  opz = opz || {};
  // silenzio: l'ultima volta che qualcosa suonava (il ponte compreso: iOS sospende l'app dopo 10 s senza); musica: l'ultima
  // volta che suonava la musica (maxSilenzio: il silenzio più lungo che si è sentito)
  const W = {t:0, timers:[], seq:0, nascosta:false, sospesa:0, silenzio:0, musica:0, maxSilenzio:0,
    mac:!!opz.mac, macErrMs:opz.macErrMs || 300, cloud:opz.cloud || 'ok', cloudManca:new Set(opz.cloudManca || []),
    ponteOk:!!opz.ponteOk, unoSolo:!!opz.unoSolo, pausaFino:0};
  const log = {diario:[], toast:[], rifiutati:[], ponteNo:[], fetch:[], src:[], azioni:0};
  const tempo = {
    setTimeout(fn, ms) { const id = ++W.seq; W.timers.push({id, at:W.t + Math.max(0, +ms || 0), fn}); return id; },
    setInterval(fn, ms) { const id = ++W.seq; W.timers.push({id, at:W.t + ms, fn, ogni:ms}); return id; },
    clear(id) { W.timers = W.timers.filter(x => x.id !== id); }
  };
  const brani = opz.brani || BRANI;
  const T = new Map(brani.map(b => [b.id, {id:b.id, title:b.title, sid:b.sid, remote:true, duration:b.duration}]));
  const saved = new Set(brani.filter(b => b.tel).map(b => b.id));
  const durata = sid => { const b = brani.find(x => x.sid === sid || x.id === sid); return b ? b.duration : 200; };
  // da dove arriva quello che si mette nel lettore: tempo di caricamento e durata, o errore
  const sorgente = u => {
    let m;
    if ((m = /^blob:(r.+)$/.exec(u))) return {ms:60, dur:durata(m[1])};
    if (u === 'blob:ponte') return {ms:5, dur:10};
    if (u === 'data:silenzio') return {ms:5, dur:0.05};
    if ((m = /^api\/musica\/file\/([^?]+)$/.exec(u))) return W.mac ? {ms:700, dur:durata(decodeURIComponent(m[1]))} : {err:true, ms:W.macErrMs};
    if (u.indexOf(CLOUD_URL + 'file/') === 0) {
      const sid = decodeURIComponent(u.slice((CLOUD_URL + 'file/').length).split('?')[0]);
      return W.cloud === 'ok' && !W.cloudManca.has(sid) ? {ms:900, dur:durata(sid)} : {err:true, ms:200};
    }
    return {err:true, ms:100};
  };
  const tutti = [];
  class Lettore {
    constructor(nome) {
      Object.assign(this, {nome, paused:true, _t:0, readyState:0, duration:NaN, ended:false, error:null, networkState:0, loop:false,
        muted:false, volume:1, playbackRate:1, crossOrigin:null, _src:null, _l:{}, _vuole:false, _da:0, sessione:false, giri:0,
        _seekJs:-1e9, _sbloccato:true, rifiuti:0, ultimoSuono:-1e9, played:{length:0}});
      tutti.push(this);
    }
    get currentTime() { return this._t; }
    set currentTime(v) { this._seekJs = W.t; this._t = v; }
    addEventListener(ev, fn, o) { (this._l[ev] = this._l[ev] || []).push({fn, once:!!(o && o.once)}); }
    removeEventListener(ev, fn) { this._l[ev] = (this._l[ev] || []).filter(x => x.fn !== fn); }
    emit(ev) { const l = (this._l[ev] || []).slice(); this._l[ev] = (this._l[ev] || []).filter(x => !x.once); l.forEach(x => x.fn({target:this, type:ev})); }
    getAttribute(a) { return a === 'src' ? this._src : a === 'crossorigin' ? this.crossOrigin : null; }
    removeAttribute(a) { if (a === 'src') this._src = null; if (a === 'crossorigin') this.crossOrigin = null; }
    load() {
      this.pause();
      Object.assign(this, {readyState:0, _t:0, duration:NaN, ended:false, error:null, _vuole:!this.paused, networkState:this._src ? 2 : 0});
      const u = this._src; if (!u) { this.emit('emptied'); return; }
      log.src.push([this.nome, u, W.t]);
      const f = sorgente(u);
      tempo.setTimeout(() => {
        if (this._src !== u) return;
        if (f.err) { this.error = {code:4}; this.networkState = 3; this.emit('error'); return; }
        this.duration = f.dur; this.readyState = 4; this.networkState = 1; this.emit('loadedmetadata'); this._forse();
      }, f.ms);
    }
    set src(u) { this._src = u; this.load(); }
    get src() { return this._src || ''; }
    play() {
      // iOS con l'app nascosta: parte solo un lettore che tiene la sessione audio dell'app
      if (W.nascosta && !this.sessione) { (this.nome === 'auP' ? log.ponteNo : log.rifiutati).push([this.nome, W.t]); const e = new Error('rifiutato in secondo piano'); e.name = 'NotAllowedError'; return SP.reject(e); }
      if (this.rifiuti > 0) { this.rifiuti--; const e = new Error('interrotto'); e.name = 'AbortError'; return SP.reject(e); }
      if (!this._src || this.error) { const e = new Error('niente da suonare'); e.name = 'NotSupportedError'; return SP.reject(e); }
      if (this.paused) {
        this.paused = false; this.ended = false; this._vuole = true;
        // unoSolo: un iOS che non lascia suonare due lettori insieme (WebKit lo fa solo con i video): ferma gli altri
        if (W.unoSolo) tutti.forEach(x => { if (x !== this && !x.paused) x.pause(); });
        this.emit('play'); this._forse();
      }
      return SP.resolve();
    }
    _forse() { if (!this.paused && this._vuole && this.readyState >= 3 && !this.error) { this._vuole = false; this._da = W.t + 20; tempo.setTimeout(() => { if (!this.paused) this.emit('playing'); }, 0); } }
    pause() { if (!this.paused) { this.paused = true; this._vuole = false; this.emit('pause'); } }
    suona() { return !this.paused && this.readyState >= 3 && !this._vuole && !this.error && W.t >= this._da; }
    avanza(dt) {
      if (!this.suona()) return;
      this.ultimoSuono = W.t;
      this._t += dt * this.playbackRate;
      if (this._t >= this.duration && this.loop) { this._t = 0; this.giri++; this.emit('seeking'); this.emit('seeked'); this.emit('timeupdate'); return; }
      if (this._t >= this.duration) {
        this._t = this.duration; this.ended = true; this.paused = true;
        // la sessione audio si chiude solo se nient'altro suona (con il ponte che suona, no)
        if (W.nascosta && !tutti.some(x => x !== this && x.suona())) { log.diario.push({e:'[iOS] fine del brano in secondo piano: sessione audio chiusa', t:W.t}); tutti.forEach(x => { x.sessione = false; }); }
        this.emit('pause'); this.emit('ended');
      }
    }
  }
  const DECKS = [new Lettore('au'), new Lettore('au2')], AUX = new Lettore('auX'), DIRETTO = new Lettore('auD'), DISSOLVI = new Lettore('auF'), PONTE = new Lettore('auP');
  const ALLAU = DECKS.concat(AUX, DIRETTO);
  const memoria = {};
  const risposta = (status, h, j) => ({ok:status >= 200 && status < 300, status, headers:{get:k => (h && h[k] != null ? String(h[k]) : null)}, json:() => SP.resolve(j || {})});
  const dopo = (ms, fn) => new SP((ok, ko) => tempo.setTimeout(() => { try { ok(fn()); } catch (e) { ko(e); } }, ms));
  const visib = [];
  const env = {
    au:DECKS[0], DECKS, AUX, DIRETTO, DISSOLVI, PONTE, ALLAU, SILENZIO:'data:silenzio', isIOS:true,
    curId:null, curUrl:null, keptFor:null, countFor:null, loadTok:0, seekH:null, caricatoT:0, suonaVoluta:0, pausaVoluta:0,
    errRun:0, errRiprovati:new Set(), saved, memFiles:new Map(), T, S:{queue:brani.map(b => b.id), orig:[], qi:0, shuffle:false, repeat:'off', from:''},
    SRV:!!opz.mac, srvWait:false, SRVKO:0, srvKoT:0, SRVN:brani.length, API:'api/musica/', NOMAC:'Il Mac non risponde',
    CLOUD:{url:CLOUD_URL, g:'G.1', scade:4e9, preso:1, disp:brani.map(b => b.sid), letto:1, giu:0}, CLOUDSET:new Set(brani.map(b => b.sid)),
    MIX:{on:true, fuori:false, act:null, salto:null, plan:null, ctx:null, gains:new Map(), direttoKo:0}, RC:{id:null}, CH:{aperta:false},
    navigator:{onLine:true}, document:{hidden:false, addEventListener:(ev, fn) => { if (ev === 'visibilitychange') visib.push(fn); }},
    ls:{get:(k, d) => k in memoria ? JSON.parse(memoria[k]) : d, set:(k, v) => { memoria[k] = JSON.stringify(v); }},
    Promise:SP, setTimeout:tempo.setTimeout, setInterval:tempo.setInterval, clearTimeout:tempo.clear, clearInterval:tempo.clear,
    performance:{now:() => W.t}, Date:oraFinta(W),
    URL:{createObjectURL:f => 'blob:' + f.nome, revokeObjectURL() {}}, Blob:function (parti, o) { this.nome = 'ponte'; this.tipo = o && o.type; this.dati = parti[0]; },
    TT:id => T.get(id), sulTel:id => saved.has(id), gemelloSalvato:() => null,
    getFile:id => SP.resolve(saved.has(id) ? {nome:id} : null),
    fetchT:(url, o, ms) => {
      log.fetch.push([(o && o.method) || 'GET', url, W.t]);
      if (url.indexOf(CLOUD_URL) === 0) {
        if (W.cloud === 'pausa') return dopo(80, () => risposta(503, {'Retry-After':Math.round((W.pausaFino - (1.8e12 + W.t)) / 1000)}, {errore:'Cloud della musica in pausa', pausa_fino:Math.round(W.pausaFino / 1000)}));
        if (W.cloud === 'errore') return dopo(80, () => risposta(500, null, {errore:'Errore nel cloud della musica'}));
        if (W.cloud === 'rete') return dopo(50, () => { throw new TypeError('Load failed'); });
        const sid = decodeURIComponent((/file\/([^?]+)/.exec(url) || [])[1] || '');
        return dopo(80, () => risposta(sid && W.cloudManca.has(sid) ? 404 : 200, null, {}));
      }
      if (W.mac) return dopo(60, () => risposta(200, null, {}));
      return dopo(Math.min(ms || 6000, W.macErrMs), () => { throw new TypeError('Load failed'); });
    },
    // come nell'app: se il Mac risponde è di nuovo collegato, se no conta come una richiesta andata male (macTace)
    loadServer:() => dopo(W.mac ? 60 : W.macErrMs, () => { if (W.mac) { env.SRV = true; F.macRisponde(); return true; } F.macTace(); return false; }),
    xfAbort() {}, xfEnd() {}, saltoAnnulla() {}, castUnLettore:() => false, castDalMac:() => false, setGain() {}, mixerMuto() {}, risveglia() {},
    updateNow() {}, saveState() {}, render() {}, runDl() {}, checkHeard() {}, sbloccaLettori() {},
    riavviaApp:p => log.diario.push({e:'riavvio chiesto', p, t:W.t}),
    toast:m => log.toast.push([m, W.t]),
    diario:(e, x) => log.diario.push(Object.assign({e, b:(T.get(env.curId) || {}).title || '', t:W.t}, x || {})),
    sessioneInterrotta:() => false, auOn:(ev, fn) => ALLAU.forEach(el => el.addEventListener(ev, e => { if (el === env.au) fn(e); })),
    fuoriPresto() {}, fuoriAzioni() { log.azioni++; }, MSS:{playbackState:'none'}
  };
  const F = caricaApp(src, env);
  // gli eventi come nell'app (auOn: contano solo quelli del lettore in uso)
  env.auOn('error', () => F.lettoreErrore());
  env.auOn('timeupdate', () => F.sfondoControlla());
  env.auOn('seeking', () => F.sfondoControlla());
  env.auOn('ended', () => F.next(true));
  env.auOn('playing', () => { env.errRun = 0; F.ERRATT.fino = 0; env.errRiprovati.delete(env.curId); F.INTERR.da = 0; });
  visib.push(() => F.sfondoImposta());
  if (F.ponteCollega) F.ponteCollega();
  if (F.pausaInattesa) env.auOn('pause', () => F.pausaInattesa());   // come nell'app, dopo il ponte
  tempo.setInterval(() => F.guardiaGiro(), 2000);
  // il mondo che va avanti: 5 ms alla volta, timeupdate ogni 250 ms; con l'app nascosta, 10 s senza suono = app sospesa
  const passa = (s, ogni) => {
    const fine = W.t + s * 1000;
    while (W.t < fine - 1e-9) {
      if (W.sospesa) { W.t = fine; break; }
      W.t += 5;
      tutti.forEach(el => el.avanza(0.005));
      for (;;) {
        const due = W.timers.filter(x => x.at <= W.t).sort((a, b) => a.at - b.at || a.id - b.id)[0]; if (!due) break;
        if (due.ogni) due.at += due.ogni; else W.timers = W.timers.filter(x => x !== due);
        due.fn(); drena();
      }
      if (W.t % 250 === 0) tutti.forEach(el => { if (el.suona()) el.emit('timeupdate'); });
      drena();
      const musica = tutti.some(el => el !== PONTE && el.suona());
      if (musica) W.musica = W.t; else if (W.nascosta) W.maxSilenzio = Math.max(W.maxSilenzio, W.t - W.musica);
      if (musica || PONTE.suona()) W.silenzio = W.t;
      else if (W.nascosta && W.t - W.silenzio > 10000) { W.sospesa = W.t; log.diario.push({e:'[iOS] app sospesa: 10 s senza suono in secondo piano', t:W.t}); }
      if (ogni) ogni();
    }
  };
  const fai = fn => { const v = fn(); drena(); return v; };
  const nascondi = v => {
    W.nascosta = v; env.document.hidden = v;
    // la sessione audio: ce l'ha chi suona adesso (o ha suonato da poco)
    // (anche il lettore in uso fermo da un attimo, tra un brano e l'altro); il ponte solo se la prova lo lascia partire
    if (v) tutti.forEach(el => { el.sessione = el.suona() || (el === env.au && W.t - el.ultimoSuono < 3000) || (el === PONTE && W.ponteOk); });
    W.silenzio = W.musica = W.t;
    visib.forEach(fn => fn()); drena();
  };
  // si comincia con il brano opz.da (A) che suona dal telefono, al secondo «a»
  const parti = (i, a) => {
    fai(() => { env.suonaVoluta = Date.now ? env.Date.now() : 0; F.load(i, true); });
    passa(1.5);
    if (a) DECKS[0].currentTime = a;
  };
  return {W, log, env, F, DECKS, AUX, DIRETTO, PONTE, tutti, passa, fai, nascondi, parti, memoria,
    stato:() => ({brano:env.curId, lettore:env.au.nome, suona:env.au.suona(), sospesa:W.sospesa, silenzioMax:W.maxSilenzio})};
}
const diario = (M, re) => M.log.diario.filter(x => re.test(x.e));
const descr = M => JSON.stringify(Object.assign(M.stato(), {diario:M.log.diario.slice(-8).map(x => x.e), rifiutati:M.log.rifiutati}));

/* ---------- le prove ---------- */
function prove(src, fatte) {
  const prova = (nome, fn) => { try { fn(); } catch (e) { throw new Error(nome + ': ' + ((e && e.message) || e)); } fatte.push(nome); };
  // le stesse con il ponte che iOS rifiuta (il caso peggiore) e con il ponte che parte
  for (const ponteOk of [false, true]) {
    const q = ponteOk ? ' (con il ponte)' : '';
    prova('cloud giù in secondo piano (7/12)' + q, () => cloudGiuInSecondoPiano(src, ponteOk));
    prova('lettore diretto: niente cambio in secondo piano' + q, () => direttoInSecondoPiano(src, ponteOk));
    prova('passaggio rifiutato: niente altro lettore' + q, () => passaggioRifiutato(src, ponteOk));
    prova('Mac che sparisce: il cloud subito' + q, () => macSparisceCloud(src, ponteOk));
    prova('Mac che sparisce: un brano sul telefono subito' + q, () => macSparisceTelefono(src, ponteOk));
  }
  prova('rete caduta: il ponte tiene viva l\'app', () => reteCaduta(src));
  prova('fine del brano senza loop: il ponte tiene la sessione', () => fineSenzaLoop(src));
  prova('ponte rifiutato: un tentativo per uscita', () => ponteRifiutato(src));
  prova('pausa dalla schermata di blocco: si ferma tutto', () => pausaDaFuori(src));
  prova('pausa con un errore per strada: niente riprove', () => pausaDuranteErrore(src));
  prova('ponte che ferma la musica: spento per sempre', () => ponteColpevole(src));
  prova('15 minuti senza musica: il ponte si ferma', () => quindiciMinuti(src));
}

// IL GUASTO DEL 7/12/2026: Mac spento, cloud senza più limiti gratuiti per il giorno (503 fino a mezzanotte UTC). Il brano
// sul telefono finisce con l'app nascosta e il dopo è nel cloud: prima l'app lo riprovava per sempre (lo prendeva per il
// Mac che non risponde), in silenzio, e dopo 10 s iOS la sospendeva. Deve passare subito al primo brano ascoltabile
function cloudGiuInSecondoPiano(src, ponteOk) {
  const M = iphone(src, {cloud:'pausa', ponteOk}), {W, env, DECKS} = M;
  W.pausaFino = 1.8e12 + 3 * 3600e3;   // la mezzanotte UTC tra 3 ore
  M.parti(0, 200 - 20);
  vero(env.curId === 'rA' && DECKS[0].suona(), 'all\'inizio suona A dal telefono: ' + descr(M));
  M.nascondi(true);
  M.passa(60);
  vero(!W.sospesa, 'app sospesa da iOS: la musica si è fermata in secondo piano (silenzio di ' + Math.round(W.maxSilenzio / 1000) + ' s) ' + descr(M));
  vero(env.curId === 'rD' && env.au === DECKS[0] && DECKS[0].suona(), 'deve suonare D (sul telefono), sullo stesso lettore: ' + descr(M));
  vero(W.maxSilenzio < 3000, 'troppo silenzio tra un brano e l\'altro: ' + W.maxSilenzio + ' ms');
  vero(!M.log.rifiutati.length, 'nessun lettore diverso in secondo piano: ' + JSON.stringify(M.log.rifiutati));
  // il cloud resta «giù» fino all'ora che ha detto (la mezzanotte UTC): C, nel cloud, non si prova nemmeno
  vero(env.CLOUD.giu >= W.pausaFino - 1000 && env.CLOUD.giu <= W.pausaFino + 1000, 'il cloud giù fino alla mezzanotte UTC: ' + env.CLOUD.giu + ' invece di ' + W.pausaFino);
  vero(!M.log.src.some(s => /file\/C\?/.test(s[1])), 'C (solo nel cloud) non si prova: ' + JSON.stringify(M.log.src.map(s => s[1])));
  vero(diario(M, /cloud/).length >= 1, 'nel diario il cloud che non risponde: ' + descr(M));
  // passata l'ora, il cloud si riprova
  W.t = W.pausaFino - 1.8e12 + 1000; W.cloud = 'ok';
  vero(M.F.dalCloud(env.T.get('rC')), 'passata la mezzanotte il cloud torna buono');
}

// 2. La musica sul lettore diretto (il mixer si era fermato, 16/11) e un tocco che rimette il mixer (MIX.fuori = false): il
// brano dopo, con l'app nascosta, partiva sul primo lettore, che in secondo piano iOS non lascia partire
function direttoInSecondoPiano(src, ponteOk) {
  const M = iphone(src, {ponteOk}), {W, env, DECKS, DIRETTO} = M;
  M.parti(0, 0);
  // come passaAlDiretto con l'app aperta: la musica sul lettore diretto
  M.fai(() => { env.MIX.fuori = true; DECKS[0].pause(); DECKS[0].removeAttribute('src'); env.au = DIRETTO; M.F.load(0, true, 200 - 20); });
  M.passa(1.5);
  vero(env.au === DIRETTO && DIRETTO.suona(), 'sul lettore diretto: ' + descr(M));
  env.MIX.fuori = false;   // il tocco: il mixer di nuovo pronto, «la dissolvenza torna dal brano dopo»
  M.nascondi(true);
  M.passa(40);
  vero(!W.sospesa, 'app sospesa da iOS: il brano dopo è partito su un lettore diverso ' + descr(M));
  vero(env.curId === 'rB' && env.au === DIRETTO && DIRETTO.suona(), 'il brano dopo sullo stesso lettore (diretto): ' + descr(M));
  vero(!M.log.rifiutati.length, 'nessun lettore diverso in secondo piano: ' + JSON.stringify(M.log.rifiutati));
}

// 3. Il brano dopo non parte al primo play() (l'iPhone lo rifiuta due volte): il controllo del passaggio lo spostava
// sull'altro lettore, anche con l'app nascosta
function passaggioRifiutato(src, ponteOk) {
  const M = iphone(src, {mac:true, ponteOk}), {W, env, DECKS} = M;
  M.parti(0, 200 - 20);
  DECKS[1]._sbloccato = true;
  M.nascondi(true);
  M.passa(19.5);   // A finisce, B si carica
  DECKS[0].rifiuti = 2;   // il play() del passaggio e quello del controllo: rifiutati
  M.passa(30);
  vero(!W.sospesa, 'app sospesa da iOS dopo il passaggio rifiutato ' + descr(M));
  vero(env.au === DECKS[0] && DECKS[0].suona() && env.curId === 'rB', 'il brano dopo sullo stesso lettore: ' + descr(M));
  vero(!M.log.rifiutati.length, 'nessun lettore diverso in secondo piano: ' + JSON.stringify(M.log.rifiutati));
}

// 4. Il Mac smette di rispondere (spento, a dormire) con l'app nascosta e il brano dopo è anche nel cloud: subito dal cloud,
// non 30 s ad aspettare il Mac (iOS sospende l'app molto prima)
function macSparisceCloud(src, ponteOk) {
  const M = iphone(src, {mac:true, ponteOk}), {W, env, DECKS} = M;
  M.parti(0, 200 - 15);
  M.nascondi(true);
  W.mac = false;   // il Mac si spegne
  M.passa(60);
  vero(!W.sospesa, 'app sospesa da iOS: si aspettava il Mac ' + descr(M));
  vero(env.curId === 'rB' && DECKS[0].suona() && env.au === DECKS[0], 'B dal cloud, sullo stesso lettore: ' + descr(M));
  vero(String(DECKS[0].getAttribute('src')).indexOf(CLOUD_URL) === 0, 'B deve arrivare dal cloud: ' + DECKS[0].getAttribute('src'));
  vero(W.maxSilenzio < 8000, 'troppo silenzio: ' + W.maxSilenzio + ' ms');
}

// 5. Come sopra, ma B e C non sono nel cloud: con l'app nascosta subito D (sul telefono), non 30 s ad aspettare il Mac
function macSparisceTelefono(src, ponteOk) {
  const M = iphone(src, {mac:true, ponteOk}), {W, env, DECKS} = M;
  env.CLOUDSET = new Set(['A', 'D', 'E']);
  M.parti(0, 200 - 15);
  M.nascondi(true);
  W.mac = false;
  M.passa(60);
  vero(!W.sospesa, 'app sospesa da iOS: si aspettava il Mac ' + descr(M));
  vero(env.curId === 'rD' && DECKS[0].suona() && env.au === DECKS[0], 'D dal telefono, sullo stesso lettore: ' + descr(M));
}

// solo A sul telefono: il resto arriva dal Mac o dal cloud
const SOLO_A = BRANI.map(b => Object.assign({}, b, {tel:b.id === 'rA'}));

// 6. La rete cade con l'app nascosta (galleria, ascensore, campagna): il brano dopo non arriva né dal Mac né dal cloud, e
// sul telefono non c'è altro. Prima, dopo 10 s di silenzio iOS sospendeva l'app e la musica non ripartiva più, nemmeno
// tornata la rete. Con il ponte l'app resta viva e la musica riparte da sola appena torna la rete
function reteCaduta(src) {
  const M = iphone(src, {mac:true, ponteOk:true, brani:SOLO_A}), {W, env, DECKS, PONTE} = M;
  M.parti(0, 200 - 15);
  M.nascondi(true);
  M.passa(0.5);
  vero(PONTE.suona(), 'con l\'app nascosta e la musica voluta il ponte suona: ' + descr(M));
  vero(M.log.azioni >= 1, 'partito il ponte, i tasti della schermata di blocco si registrano di nuovo');
  W.mac = false; W.cloud = 'rete';   // niente rete
  M.passa(90);
  vero(!W.sospesa, 'senza rete iOS ha sospeso l\'app: la musica non ripartirebbe più ' + descr(M));
  vero(!DECKS[0].suona() && PONTE.suona(), 'senza rete la musica tace, il ponte suona: ' + descr(M));
  W.mac = true; W.cloud = 'ok';   // torna la rete
  M.passa(40);
  vero(!W.sospesa && env.curId === 'rB' && env.au === DECKS[0] && DECKS[0].suona(), 'tornata la rete, B riparte da solo sullo stesso lettore: ' + descr(M));
  vero(!M.log.rifiutati.length, 'nessun lettore diverso in secondo piano: ' + JSON.stringify(M.log.rifiutati));
  M.nascondi(false); M.passa(1);
  vero(PONTE.paused && DECKS[0].suona(), 'tornati nell\'app il ponte si ferma, la musica no: ' + descr(M));
}

// 7. Se un brano arrivasse comunque alla fine con l'app nascosta (il loop non messo, un iOS che fa diverso): con il ponte
// che suona iOS non chiude la sessione audio e il brano dopo parte lo stesso
function fineSenzaLoop(src) {
  const M = iphone(src, {ponteOk:true}), {W, env, DECKS} = M;
  env.S.queue = ['rA', 'rD', 'rB', 'rC', 'rE'];   // il dopo è sul telefono
  M.parti(0, 200 - 15);
  M.nascondi(true);
  DECKS[0].loop = false;   // il loop della fine del brano non c'è: A arriva alla fine
  M.passa(40);
  vero(!diario(M, /sessione audio chiusa/).length, 'con il ponte iOS non chiude la sessione audio: ' + descr(M));
  vero(!W.sospesa && env.curId === 'rD' && DECKS[0].suona(), 'D parte sullo stesso lettore: ' + descr(M));
}

// 8. Il caso peggiore: iOS non lascia partire il ponte con l'app nascosta. Tutto come prima (la musica va avanti) e il
// ponte non si riprova ogni 2 s: una volta per ogni uscita dall'app
function ponteRifiutato(src) {
  const M = iphone(src), {W, env, DECKS} = M;
  env.S.queue = ['rA', 'rD', 'rB', 'rC', 'rE'];
  M.parti(0, 200 - 15);
  M.nascondi(true);
  M.passa(60);
  vero(!W.sospesa && env.curId === 'rD' && DECKS[0].suona(), 'la musica va avanti come prima: ' + descr(M));
  vero(M.log.ponteNo.length === 1, 'ponte rifiutato: provato una volta sola: ' + JSON.stringify(M.log.ponteNo));
  vero(diario(M, /^ponte rifiutato/).length === 1, 'nel diario una volta: ' + descr(M));
  M.nascondi(false); M.passa(2); M.nascondi(true); M.passa(10);
  vero(M.log.ponteNo.length === 2, 'alla prossima uscita dall\'app si riprova: ' + JSON.stringify(M.log.ponteNo));
}

// 9. La musica è ferma (il lettore rifiuta di ripartire) e intanto suona il ponte: sulla schermata di blocco l'app
// risulta «in riproduzione». La pausa da lì deve fermare tutto, il ponte e i tentativi della guardia: prima valeva solo
// se il lettore suonava, e con il lettore già fermo non succedeva niente
function pausaDaFuori(src) {
  const M = iphone(src, {ponteOk:true}), {W, env, DECKS, PONTE} = M;
  env.S.queue = ['rA', 'rD', 'rB', 'rC', 'rE'];
  M.parti(0, 200 - 15);
  M.nascondi(true);
  M.passa(14.5);
  DECKS[0].rifiuti = 1e6;   // da qui il lettore rifiuta ogni play(): il brano dopo non parte
  M.passa(20);
  vero(DECKS[0].paused && PONTE.suona() && !W.sospesa, 'il lettore fermo, il ponte suona: ' + descr(M));
  M.fai(() => M.F.fuoriStato());
  vero(env.MSS.playbackState === 'playing', 'sulla schermata di blocco «in riproduzione» (c\'è il tasto pausa): ' + env.MSS.playbackState);
  M.fai(() => M.F.fuoriTasto('pause'));
  M.passa(0.5);
  vero(PONTE.paused && env.pausaVoluta > env.suonaVoluta, 'la pausa dalla schermata di blocco ferma il ponte ed è voluta: ' + descr(M));
  M.fai(() => M.F.fuoriStato());
  vero(env.MSS.playbackState === 'paused', 'e sulla schermata di blocco «in pausa»: ' + env.MSS.playbackState);
  DECKS[0].rifiuti = 0;   // il lettore tornerebbe a partire: nessuno deve farlo ripartire
  M.passa(30);
  vero(!DECKS[0].suona(), 'dopo la pausa la musica non riparte da sola: ' + descr(M));
}

// 9b. La pausa arriva mentre un brano dal cloud non arriva (l'errore è per strada): l'errore non deve far ripartire la
// musica (prima riprovava lo stesso brano e la musica ripartiva da sola)
function pausaDuranteErrore(src) {
  const M = iphone(src, {cloud:'errore', ponteOk:true, brani:SOLO_A}), {W, env, DECKS, PONTE} = M;
  M.parti(0, 200 - 15);
  M.nascondi(true);
  let premuto = -1;
  M.passa(30, () => {   // appena il lettore chiede B al cloud: pausa
    if (premuto < 0 && M.log.src.some(x => x[1].indexOf(CLOUD_URL) === 0)) { premuto = M.log.src.length; M.fai(() => M.F.fuoriTasto('pause')); }
  });
  vero(premuto > 0, 'B doveva essere chiesto al cloud: ' + JSON.stringify(M.log.src.map(x => x[1])));
  vero(M.log.src.length === premuto && !DECKS[0].suona() && PONTE.paused, 'dopo la pausa nessun brano si riprova: ' + JSON.stringify(M.log.src.slice(premuto)) + ' ' + descr(M));
}

// 10. Un iOS che fermasse la musica quando parte il ponte (due lettori insieme: oggi WebKit lo fa solo con i video): il
// ponte se ne accorge, si spegne per sempre su questo dispositivo e la musica riparte
function ponteColpevole(src) {
  const M = iphone(src, {ponteOk:true, unoSolo:true}), {W, env, DECKS, PONTE, memoria} = M;
  env.S.queue = ['rA', 'rD', 'rB', 'rC', 'rE'];
  M.parti(0, 60);
  M.nascondi(true);
  M.passa(5);
  vero(DECKS[0].suona() && PONTE.paused, 'il ponte spento, la musica di nuovo in riproduzione: ' + descr(M));
  vero(!!memoria['am-ponte-ko'], 'spento per sempre (ricordato sul dispositivo)');
  vero(diario(M, /^ponte: ha fermato la musica/).length === 1, 'nel diario: ' + descr(M));
  M.nascondi(false); M.passa(2); M.nascondi(true); M.passa(20);
  vero(PONTE.paused && DECKS[0].suona() && !W.sospesa, 'alle uscite dopo il ponte non riparte: ' + descr(M));
}

// 11. Senza rete per sempre (in aereo): il ponte tiene viva l'app per 15 minuti, poi si ferma (la batteria) e iOS la
// sospende come prima
function quindiciMinuti(src) {
  const M = iphone(src, {mac:true, ponteOk:true, brani:SOLO_A}), {W, env, PONTE} = M;
  M.parti(0, 200 - 15);
  M.nascondi(true);
  W.mac = false; W.cloud = 'rete';
  M.passa(16 * 60);
  vero(W.sospesa, 'dopo 15 minuti senza musica l\'app deve poter essere sospesa: ' + descr(M));
  const fineMusica = W.musica;
  vero(W.sospesa - fineMusica >= 15 * 60000 && W.sospesa - fineMusica <= 15 * 60000 + 15000, 'sospesa 15 minuti dopo l\'ultima musica: ' + Math.round((W.sospesa - fineMusica) / 1000) + ' s');
  vero(diario(M, /^ponte: 15 minuti/).length === 1, 'nel diario: ' + descr(M));
}
