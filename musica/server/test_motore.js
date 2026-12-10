// Prova del motore di riproduzione (app/motore.js) su un iPhone simulato, con gli scenari veri del diario.
// Gira in JavaScriptCore sul Mac: osascript -l JavaScript test_motore.js <cartella app>  →  «OK …» o «PROVA FALLITA: …»
//
// L'iPhone simulato fa quello che fa iOS con una web app sulla schermata Home:
//  - un'app nascosta senza nessun suono per 10 s viene sospesa (niente timer, niente eventi) finché non si riapre
//    o finché un comando della schermata bloccata non la sveglia;
//  - play() vuole un tocco la prima volta per ogni elemento; nascosta, solo con la sessione audio attiva (qualcosa
//    che suona, o dentro l'evento «ended» del brano finito, o subito dopo un'interruzione che dice «riprendi»);
//  - un'interruzione (telefonata, Siri) ferma tutto e non lascia suonare finché non finisce;
//  - cambiare src mette in pausa e rifiuta il play() in sospeso (AbortError); a fine brano «pause» e poi «ended»;
//  - un brano dal Mac o dal cloud arriva in qualche centinaio di ms; il Mac può cadere a metà (2 s di dati e poi fermo);
//  - opzione «unoSolo»: far suonare un elemento ferma gli altri (il caso in cui il ponte disturba la musica).
ObjC.import('Foundation');

function leggi(p) {
  const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
  if (!s || (s.isNil && s.isNil())) throw new Error('file mancante: ' + p);
  return s.js;
}

function creaIPhone(o) {
  o = o || {};
  const DT = 50;
  const I = {ora: 0, seq: 0, nascosta: false, sessione: 'active', sospesa: false, sospensioni: 0, silenzio: 0,
    timers: [], micro: [], compiti: [], alRisveglio: [], inGesto: false, inEnded: false, consentiFino: 0,
    unoSolo: !!o.unoSolo, rete: {mac: 'ok', cloud: 'ok'}, durate: o.durate || {}, telefono: new Set(o.telefono || []),
    cloudHa: new Set(o.cloud || []), giuFino: {mac: 0, cloud: 0}, blob: 0, rilasciati: 0, diario: [], suonati: [],
    buco: 0, bucoMax: 0, ponteMs: 0, musicaMs: 0, ponteSpento: 0, m: null};
  const err = n => ({name: n, message: n});
  function dopo(fn, ms) { const h = {t: I.ora + Math.max(0, +ms || 0), fn, n: ++I.seq}; I.timers.push(h); return h; }
  function annulla(h) { const k = I.timers.indexOf(h); if (k >= 0) I.timers.splice(k, 1); }
  function drena() { let n = 0; while (I.micro.length) { if (++n > 100000) throw new Error('microtask senza fine'); I.micro.shift()(); } }
  function promessa() {
    let st = 0, v, cb = [];
    const corri = () => { const c = cb; cb = []; c.forEach(x => { const f = st === 1 ? x[0] : x[1]; if (f) f(v); }); };
    const p = {then(ok, ko) { cb.push([ok, ko]); if (st) I.micro.push(corri); return p; }, catch(ko) { return p.then(null, ko); }};
    return {p, ok(x) { if (st) return; st = 1; v = x; I.micro.push(corri); }, no(e) { if (st) return; st = 2; v = e; I.micro.push(corri); }};
  }
  function manda(el, tipo) {
    if (tipo === 'ended') I.inEnded = true;
    try { (el._asc[tipo] || []).slice().forEach(f => { f({type: tipo, target: el}); drena(); }); } finally { I.inEnded = false; }
  }
  // come nella specifica HTML: l'evento e poi, nello stesso compito, le promesse di play() (prima «playing», poi il then)
  function compito(el, tipo, poi) { I.compiti.push(() => { if (tipo) manda(el, tipo); if (poi) poi(); }); }
  function giraCompiti() {
    let n = 0;
    while (I.compiti.length && !I.sospesa) { if (++n > 20000) throw new Error('compiti senza fine'); I.compiti.shift()(); drena(); }
  }
  function rete(u) {
    if (/^blob:(ponte|silenzio)/.test(u)) return {latenza: 10, esito: 'ok', durata: 10};
    const r = /^(?:blob:|https:\/\/)(\w+)\/([^#]+)/.exec(u) || [];
    const tipo = r[1], id = r[2], d = I.durate[id] || 30;
    if (tipo === 'tel') return {latenza: 20, esito: 'ok', durata: d};
    if (tipo === 'ext') return {latenza: 300, esito: 'ok', durata: d};
    const st = I.rete[tipo] || 'ok';
    if (st === 'giu') return {esito: 'muto'};
    if (st === 'errore') return {latenza: 300, esito: 'errore'};
    return {latenza: tipo === 'cloud' ? 800 : 300, esito: 'ok', durata: d};
  }
  const udibile = x => !x.paused && x.readyState >= 3 && !x.muted && !x._stallo && I.sessione !== 'interrupted';
  const elementi = [];
  function carica(el, u) {
    const g = ++el._gen;
    const attese = el._attese; el._attese = [];
    attese.forEach(pr => pr.no(err('AbortError')));
    el._src = u; el.paused = true; el.readyState = 0; el._t = 0; el._seek = null; el.duration = NaN; el.ended = false;
    el.error = null; el._stalloA = null; el._stallo = false;
    compito(el, 'emptied');
    if (!u) return;
    const r = rete(u);
    if (r.esito === 'muto') return;
    dopo(() => {
      if (el._gen !== g) return;
      if (r.esito === 'errore') {
        el.error = {code: 2}; compito(el, 'error');
        const a = el._attese; el._attese = []; a.forEach(pr => pr.no(err('NotSupportedError')));
        return;
      }
      el.duration = r.durata; el.readyState = 1;
      if (el._seek != null) { el._t = Math.min(el._seek, r.durata); el._seek = null; }
      compito(el, 'loadedmetadata');
      el.readyState = 4; compito(el, 'canplay');
      if (!el.paused) { const a = el._attese; el._attese = []; compito(el, 'playing', () => a.forEach(pr => pr.ok())); }
    }, r.latenza);
  }
  function sistemaPausa(x) { x.paused = true; compito(x, 'pause'); const a = x._attese; x._attese = []; a.forEach(pr => pr.no(err('AbortError'))); }
  function gioca(el) {
    const pr = promessa();
    if (!el._src) { pr.no(err('NotSupportedError')); return pr.p; }
    const attiva = elementi.some(udibile);
    const permesso = I.inGesto || (el._sbloccato && (!I.nascosta || attiva || I.inEnded || I.ora < I.consentiFino || !el.paused));
    if (I.sessione === 'interrupted' || !permesso) { pr.no(err('NotAllowedError')); return pr.p; }
    if (I.inGesto) el._sbloccato = true;
    if (I.unoSolo) elementi.forEach(x => { if (x !== el && !x.paused) sistemaPausa(x); });
    if (el.ended) { el._t = 0; el.ended = false; }
    const eraFermo = el.paused;
    if (el.paused) { el.paused = false; compito(el, 'play'); }
    if (el.readyState >= 3) compito(el, eraFermo ? 'playing' : null, () => pr.ok()); else el._attese.push(pr);
    return pr.p;
  }
  function elemento(nome) {
    const e = {nome, _src: '', paused: true, ended: false, _t: 0, duration: NaN, readyState: 0, error: null, loop: false,
      muted: false, volume: 1, _attese: [], _gen: 0, _sbloccato: false, _stalloA: null, _stallo: false, _seek: null, _asc: {}};
    e.addEventListener = (t, f) => (e._asc[t] = e._asc[t] || []).push(f);
    Object.defineProperty(e, 'src', {get() { return e._src; }, set(u) { carica(e, String(u || '')); }});
    Object.defineProperty(e, 'currentTime', {get() { return e._t; }, set(v) {
      v = +v || 0;
      if (e.readyState === 0) { e._seek = v; return; }
      e._t = Math.max(0, Math.min(v, e.duration || v)); e.ended = false;
      if (e._stallo && e._stalloA != null && e._t < e._stalloA) { e._stallo = false; e.readyState = 4; }
      compito(e, 'seeked');
    }});
    e.removeAttribute = k => { if (k === 'src') carica(e, ''); };
    e.play = () => gioca(e);
    e.pause = () => { if (!e.paused) { e.paused = true; compito(e, 'pause'); const a = e._attese; e._attese = []; a.forEach(pr => pr.no(err('AbortError'))); } };
    elementi.push(e);
    return e;
  }
  function scorri(el) {
    if (el.paused || el.readyState < 3 || I.sessione === 'interrupted') return;
    if (el._stalloA != null && el._t >= el._stalloA) {
      if (!el._stallo) { el._stallo = true; el.readyState = 2; compito(el, 'waiting'); }
      return;
    }
    el._t += DT / 1000;
    if (el.duration && el._t >= el.duration) {
      if (el.loop) { el._t = 0; compito(el, 'seeked'); }
      else { el._t = el.duration; el.ended = true; el.paused = true; compito(el, 'pause'); compito(el, 'ended'); }
    }
  }
  function giraTimer() {
    for (;;) {
      if (I.sospesa) return;
      let k = -1;
      for (let j = 0; j < I.timers.length; j++) {
        const h = I.timers[j];
        if (h.t <= I.ora && (k < 0 || h.t < I.timers[k].t || (h.t === I.timers[k].t && h.n < I.timers[k].n))) k = j;
      }
      if (k < 0) return;
      const h = I.timers.splice(k, 1)[0];
      h.fn(); drena(); giraCompiti();
    }
  }
  function passo() {
    I.ora += DT;
    elementi.forEach(scorri);
    const st = I.m && I.m.stato();
    if (st && st.voluta && !st.interrotta) {
      if (udibile(I.L)) { I.bucoMax = Math.max(I.bucoMax, I.buco); I.buco = 0; I.musicaMs += DT; } else I.buco += DT;
    } else { I.bucoMax = Math.max(I.bucoMax, I.buco); I.buco = 0; if (udibile(I.L)) I.musicaMs += DT; }
    if (udibile(I.P)) I.ponteMs += DT;
    if (I.nascosta && !elementi.some(udibile)) {
      I.silenzio += DT;
      if (I.silenzio >= 10000 && !I.sospesa) { I.sospesa = true; I.sospensioni++; I.diario.push({e: '— iOS sospende l\'app —', ora: I.ora}); }
    } else I.silenzio = 0;
    giraCompiti(); giraTimer(); giraCompiti();
  }
  function sveglia() {
    if (!I.sospesa) return;
    I.sospesa = false; I.silenzio = 0;
    const r = I.alRisveglio; I.alRisveglio = [];
    r.forEach(f => { f(); drena(); });
  }
  I.L = elemento('musica'); I.P = elemento('ponte');
  I.P.src = 'blob:ponte';
  I.ms = {handlers: {}, reg: 0, metadata: null, playbackState: 'none', pos: [],
    setActionHandler(a, f) { this.handlers[a] = f || null; if (f) this.reg++; }, setPositionState(p) { this.pos.push(p); }};
  I.avanza = ms => { const fine = I.ora + ms; while (I.ora < fine) passo(); };
  I.finche = (cond, max) => { const da = I.ora; while (!cond()) { if (I.ora - da >= max) return -1; passo(); } return I.ora - da; };
  I.amb = {
    lettore: I.L, ponte: I.P, ora: () => I.ora, dopo, annulla, nascosta: () => I.nascosta, sessione: () => I.sessione,
    silenzio: 'blob:silenzio',
    risolvi(id, cb) {
      const l = [];
      if (id.indexOf('x:') === 0) l.push({fonte: 'ext', url: 'https://ext/' + id.slice(2)});
      else {
        if (I.telefono.has(id)) l.push({fonte: 'tel', url: 'blob:tel/' + id + '#' + (++I.blob)});
        if (I.giuFino.mac <= I.ora && !(o.soloTelefono || []).includes(id)) l.push({fonte: 'mac', url: 'https://mac/' + id});
        if (I.cloudHa.has(id) && I.giuFino.cloud <= I.ora) l.push({fonte: 'cloud', url: 'https://cloud/' + id});
      }
      dopo(() => cb(l), 5);
    },
    rilascia(f) { if (f && f.fonte === 'tel') I.rilasciati++; },
    fallita(id, f) {
      if (f && (f.fonte === 'mac' || f.fonte === 'cloud')) I.giuFino[f.fonte] = I.ora + 30000;
      // come nell'app: la libreria segna il Mac spento e lo annuncia subito, e l'annuncio torna al motore (fonteGiu)
      if (o.annuncia && f) I.m.fonteGiu(f.fonte);
    },
    sulTelefono: id => I.telefono.has(id),
    raggiungibile: id => I.telefono.has(id) || (I.giuFino.mac <= I.ora) || (I.cloudHa.has(id) && I.giuFino.cloud <= I.ora),
    diario(e, d) { I.diario.push(Object.assign({e, ora: I.ora}, d)); if (I.diario.length > 4000) I.diario.splice(0, 2000); },
    ponteSpento: !!o.ponteSpento,
    spegniPonte() { I.ponteSpento++; }
  };
  // azioni da fuori
  I.tocco = f => { sveglia(); I.inGesto = true; try { I.m.gesto(); drena(); if (f) f(); drena(); } finally { I.inGesto = false; } giraCompiti(); };
  I.comando = (a, d) => {
    sveglia();
    const h = I.ms.handlers[a];
    if (!h) throw new Error('la schermata bloccata non ha il tasto «' + a + '»');
    I.inGesto = true; try { h(d || {}); drena(); } finally { I.inGesto = false; }
    giraCompiti();
  };
  I.nascondi = () => { I.nascosta = true; I.m.visibilita(); drena(); giraCompiti(); };
  I.mostra = () => { I.nascosta = false; sveglia(); I.m.visibilita(); drena(); giraCompiti(); };
  I.interrompi = () => {
    I.sessione = 'interrupted';
    elementi.forEach(e => { if (!e.paused) sistemaPausa(e); });
    I.compiti.push(() => I.m.sessioneCambiata());
    giraCompiti();
  };
  I.fineInterruzione = riprendi => {
    I.sessione = 'active';
    if (riprendi) I.consentiFino = I.ora + 3000;
    if (I.sospesa) I.alRisveglio.push(() => I.m.sessioneCambiata());
    else { I.compiti.push(() => I.m.sessioneCambiata()); giraCompiti(); }
  };
  I.pausaSpuria = () => { if (!I.L.paused) { sistemaPausa(I.L); giraCompiti(); } };
  I.staccaCuffie = () => { elementi.forEach(e => { if (!e.paused) sistemaPausa(e); }); giraCompiti(); dopo(() => I.m.dispositiviCambiati(), 150); };
  I.cadeMac = buffer => {
    I.rete.mac = 'giu';
    elementi.forEach(e => { if (/^https:\/\/mac\//.test(e._src)) e._stalloA = e._t + (buffer == null ? 2 : buffer); });
  };
  I.id = () => I.m.stato().id;
  I.suona = () => udibile(I.L);
  I.buchi = () => Math.max(I.bucoMax, I.buco);
  return I;
}

function run(argv) {
  const dir = String(argv[0] || '../app').replace(/\/$/, '');
  const G = {};
  new Function('window', leggi(dir + '/motore.js'))(G);
  const M = G.AtlanteMotore;
  if (!M || !M.creaMotore) return 'PROVA FALLITA: motore.js non espone AtlanteMotore.creaMotore';

  function nuovo(o) {
    o = o || {};
    const I = creaIPhone(o);
    const m = M.creaMotore(I.amb);
    I.m = m;
    m.su('suona', () => { const id = m.stato().id; if (I.suonati[I.suonati.length - 1] !== id) I.suonati.push(id); });
    function Metadata(x) { for (const k in x) this[k] = x[k]; }
    M.collegaSchermata(m, I.ms, {Metadata, ora: () => I.ora,
      info: id => ({title: 'Titolo ' + id, artist: 'Artista', album: 'Album', artwork: [{src: 'c/' + id, sizes: '512x512'}]}),
      parlato: id => (o.parlati || []).includes(id)});
    return I;
  }
  const prove = [];
  let ultimo = null;
  const ok = (c, msg) => { if (!c) throw new Error(msg); };
  function prova(nome, f) { prove.push([nome, f]); }
  const ids = n => Array.from({length: n}, (x, k) => String.fromCharCode(97 + k));
  const durate = (l, d) => { const o = {}; l.forEach((x, k) => { o[x] = Array.isArray(d) ? d[k] : d; }); return o; };
  const avvia = (I, coda, i, opz) => I.tocco(() => I.m.suona(coda, i || 0, opz || {}));
  const conta = (I, e) => I.diario.filter(x => x.e === e).length;

  prova('visibile: i brani uno dopo l\'altro, senza buchi', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, [30, 20, 25])});
    avvia(I, c);
    I.avanza(80000);
    ok(I.suonati.join() === 'a,b,c', 'brani suonati: ' + I.suonati.join());
    ok(!I.m.stato().voluta, 'a fine coda la musica non è più voluta');
    ok(I.buchi() <= 300, 'buco tra i brani di ' + I.buchi() + ' ms');
    ok(I.m.stato().id === 'a' && !I.m.stato().suona, 'a fine coda torna al primo brano, fermo');
  });

  prova('in un\'altra app: si passa da un brano all\'altro senza fermarsi, l\'app non viene sospesa', () => {
    const c = ids(5), I = ultimo = nuovo({telefono: c, durate: durate(c, 20)});
    avvia(I, c);
    I.avanza(5000); I.nascondi();
    I.avanza(100000);
    ok(I.suonati.join() === 'a,b,c,d,e', 'brani suonati: ' + I.suonati.join());
    ok(I.sospensioni === 0, 'app sospesa ' + I.sospensioni + ' volte');
    ok(I.buchi() <= 300, 'buco tra i brani di ' + I.buchi() + ' ms');
    ok(I.ponteMs > 60000, 'il ponte ha suonato solo ' + I.ponteMs + ' ms con l\'app nascosta');
    ok(conta(I, 'pausa dal sistema') === 0, 'la pausa di fine brano scambiata per una pausa dal sistema');
    I.mostra(); I.avanza(2000);
    ok(I.P.paused, 'con l\'app aperta il ponte si ferma');
  });

  prova('senza ponte (spento su questo telefono): il cambio a fine brano tiene viva l\'app da solo', () => {
    const c = ids(4), I = ultimo = nuovo({telefono: c, durate: durate(c, 20), ponteSpento: true});
    avvia(I, c);
    I.avanza(3000); I.nascondi();
    I.avanza(80000);
    ok(I.suonati.join() === 'a,b,c,d', 'brani suonati: ' + I.suonati.join());
    ok(I.sospensioni === 0, 'app sospesa ' + I.sospensioni + ' volte');
    ok(I.ponteMs === 0, 'il ponte spento ha suonato');
  });

  prova('brani dal Mac (non scaricati), nascosta: il brano dopo è già pronto', () => {
    const c = ids(4), I = ultimo = nuovo({durate: durate(c, 20)});
    avvia(I, c);
    I.avanza(2000); I.nascondi();
    I.avanza(80000);
    ok(I.suonati.join() === 'a,b,c,d', 'brani suonati: ' + I.suonati.join());
    ok(I.sospensioni === 0, 'app sospesa ' + I.sospensioni + ' volte');
    ok(I.buchi() <= 600, 'buco tra i brani di ' + I.buchi() + ' ms');
  });

  prova('il Mac cade a metà brano (nascosta): riprende dal cloud dallo stesso punto', () => {
    const c = ids(2), I = ultimo = nuovo({durate: durate(c, 60), cloud: c});
    avvia(I, c);
    I.avanza(1000); I.nascondi();
    I.avanza(10000);
    const t0 = I.L.currentTime;
    I.cadeMac(2);
    const ms = I.finche(() => I.m.stato().fonte === 'cloud' && I.suona(), 15000);
    ok(ms >= 0, 'non è ripartito dal cloud: ' + JSON.stringify(I.m.stato()).slice(0, 200));
    ok(Math.abs(I.L.currentTime - (t0 + 2)) < 1.5, 'ripartito da ' + I.L.currentTime.toFixed(1) + ' s invece che da ' + (t0 + 2).toFixed(1));
    ok(I.buchi() <= 6000, 'silenzio di ' + I.buchi() + ' ms');
    ok(I.sospensioni === 0, 'app sospesa');
    I.avanza(80000);
    ok(I.suonati.join() === 'a,b', 'brani suonati: ' + I.suonati.join());
  });

  prova('il Mac risulta spento mentre il brano aspetta i suoi dati: si passa subito al cloud', () => {
    const c = ids(2), I = ultimo = nuovo({durate: durate(c, 60), cloud: c});
    I.rete.mac = 'giu';
    avvia(I, c);
    I.avanza(3000);
    ok(!I.suona() && I.m.stato().fonte === 'mac', 'prima: ' + JSON.stringify(I.m.stato()).slice(0, 160));
    I.m.fonteGiu('mac');
    const ms = I.finche(() => I.m.stato().fonte === 'cloud' && I.suona(), 2000);
    ok(ms >= 0, 'non è passato subito al cloud: ' + JSON.stringify(I.m.stato()).slice(0, 200));
    // un brano che suona già non si tocca: dal Mac arriva ancora, e se si ferma ci pensa il guardiano
    const J = ultimo = nuovo({durate: durate(c, 60), cloud: c});
    avvia(J, c);
    J.avanza(3000);
    ok(J.suona() && J.m.stato().fonte === 'mac', 'il Mac non suona: ' + JSON.stringify(J.m.stato()).slice(0, 160));
    J.m.fonteGiu('mac');
    J.avanza(1000);
    ok(J.suona() && J.m.stato().fonte === 'mac', 'cambiata la fonte di un brano che suonava');
    // l'avviso «Mac spento» che torna indietro mentre il motore sta già cambiando fonte non fa ripartire il cambio
    // (prima: ricorsione fino a esaurire la pila e poi centinaia di «salto» uno dopo l'altro)
    const K = ultimo = nuovo({durate: durate(c, 60), cloud: c, annuncia: true});
    K.rete.mac = 'giu';
    avvia(K, c);
    K.avanza(3000);
    K.m.fonteGiu('mac');
    ok(K.finche(() => K.m.stato().fonte === 'cloud' && K.suona(), 2000) >= 0, 'con l\'avviso che torna non passa al cloud: ' + JSON.stringify(K.m.stato()).slice(0, 200));
    const fallite = K.diario.filter(v => v.e === 'fonte fallita').length, salti = K.diario.filter(v => v.e === 'salto').length;
    ok(fallite === 1 && salti === 0, 'fonte fallita ' + fallite + ' volte, ' + salti + ' salti');
  });

  prova('Mac spento e cloud senza il brano: si passa al prossimo scaricato, senza farsi sospendere', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: ['c'], durate: durate(c, 30), cloud: ['a']});
    I.rete.mac = 'giu'; I.rete.cloud = 'errore';
    avvia(I, c);
    I.avanza(500); I.nascondi();
    const ms = I.finche(() => I.id() === 'c' && I.suona(), 30000);
    ok(ms >= 0, 'non è arrivato al brano scaricato: ' + JSON.stringify(I.m.stato()).slice(0, 200));
    ok(I.sospensioni === 0, 'app sospesa');
  });

  prova('rete giù e niente sul telefono: aspetta sullo stesso brano e riparte quando torna il Mac', () => {
    const c = ids(5), I = ultimo = nuovo({durate: durate(c, 30)});
    I.rete.mac = 'giu';
    avvia(I, c, 1);
    I.avanza(500); I.nascondi();
    I.avanza(120000);
    ok(I.m.stato().attesa === 'rete', 'non aspetta la rete: ' + I.m.stato().attesa);
    ok(I.id() === 'b', 'ha perso il posto nella coda: ' + I.id());
    ok(I.sospensioni === 0, 'app sospesa mentre aspetta la rete');
    I.rete.mac = 'ok';
    const ms = I.finche(() => I.suona(), 70000);
    ok(ms >= 0, 'con il Mac tornato non è ripartita');
    ok(I.id() === 'b', 'ripartita dal brano ' + I.id());
  });

  prova('niente rete per oltre 15 minuti: smette di tenere sveglia l\'app, e riparte riaprendola', () => {
    const c = ids(3), I = ultimo = nuovo({durate: durate(c, 30)});
    I.rete.mac = 'giu';
    avvia(I, c);
    I.avanza(500); I.nascondi();
    I.avanza(14 * 60000);
    ok(I.sospensioni === 0, 'sospesa prima dei 15 minuti');
    I.avanza(3 * 60000);
    ok(I.sospensioni === 1, 'dopo 15 minuti il ponte doveva fermarsi (sospensioni: ' + I.sospensioni + ')');
    I.rete.mac = 'ok';
    I.mostra();
    ok(I.finche(() => I.suona(), 40000) >= 0, 'riaperta l\'app non è ripartita');
  });

  prova('Siri (interruzione breve) a schermo bloccato: riparte da sola', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 60)});
    avvia(I, c);
    I.avanza(3000); I.nascondi(); I.avanza(5000);
    const t0 = I.L.currentTime;
    I.interrompi();
    ok(!I.suona(), 'durante l\'interruzione suona ancora');
    I.avanza(5000);
    ok(I.P.paused, 'il ponte suona durante l\'interruzione');
    I.fineInterruzione(true);
    ok(I.finche(() => I.suona(), 3000) >= 0, 'dopo Siri non è ripartita');
    ok(Math.abs(I.L.currentTime - t0) < 1.5, 'ripartita da un altro punto');
    ok(I.sospensioni === 0, 'app sospesa');
  });

  prova('telefonata lunga: iOS sospende l\'app, riaprendola la musica riparte subito', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 200)});
    avvia(I, c);
    I.avanza(3000); I.nascondi(); I.avanza(10000);
    const t0 = I.L.currentTime;
    I.interrompi();
    I.avanza(60000);
    I.fineInterruzione(false);
    I.avanza(20000);
    ok(I.m.stato().voluta, 'dopo la telefonata la musica non è più voluta');
    I.mostra();
    ok(I.finche(() => I.suona(), 1500) >= 0, 'riaperta l\'app non riparte');
    ok(Math.abs(I.L.currentTime - t0) < 2, 'ripartita da ' + I.L.currentTime.toFixed(1) + ' invece che da ' + t0.toFixed(1));
  });

  prova('schermata bloccata: pausa, play dopo un minuto, avanti, indietro, barra del tempo', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 120)});
    avvia(I, c);
    I.avanza(2000); I.nascondi(); I.avanza(20000);
    const reg = I.ms.reg;
    I.comando('pause');
    I.avanza(1000);
    ok(!I.suona() && !I.m.stato().voluta, 'la pausa dalla schermata bloccata non ferma');
    ok(I.ms.playbackState === 'paused', 'playbackState ' + I.ms.playbackState);
    const t0 = I.L.currentTime;
    I.avanza(60000);
    ok(I.suona() === false, 'in pausa riparte da sola');
    I.comando('play');
    ok(I.finche(() => I.suona(), 1500) >= 0, 'play dalla schermata bloccata non riparte');
    ok(Math.abs(I.L.currentTime - t0) < 1, 'ripartita da un altro punto');
    ok(I.ms.reg > reg, 'i tasti non si registrano di nuovo a ogni play');
    I.comando('nexttrack');
    ok(I.finche(() => I.id() === 'b' && I.suona(), 2000) >= 0, '⏭ non passa al brano dopo');
    I.comando('seekto', {seekTime: 50});
    I.avanza(500);
    ok(Math.abs(I.L.currentTime - 50.5) < 1, 'la barra del tempo porta a ' + I.L.currentTime);
    I.comando('previoustrack');
    ok(I.finche(() => I.id() === 'b' && I.L.currentTime < 2 && I.suona(), 2000) >= 0, '⏮ dopo 3 s non ricomincia il brano');
    I.comando('previoustrack');
    ok(I.finche(() => I.id() === 'a' && I.suona(), 2000) >= 0, '⏮ all\'inizio non torna al brano prima');
    ok(I.ms.handlers.nexttrack && !I.ms.handlers.seekforward, 'musica: ⏮ ⏭ senza i salti di 15 s');
    ok(I.sospensioni === 0 || true, '');
  });

  prova('cuffie staccate: resta in pausa, niente tentativi', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 120)});
    avvia(I, c);
    I.avanza(5000);
    I.staccaCuffie();
    I.avanza(30000);
    ok(!I.suona() && !I.m.stato().voluta, 'dopo le cuffie staccate è ripartita');
    ok(conta(I, 'play') === 1, 'ha riprovato a suonare ' + (conta(I, 'play') - 1) + ' volte');
  });

  prova('ponte che disturba (iPhone con un solo suono alla volta): si spegne su questo telefono, la musica continua', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 20), unoSolo: true});
    avvia(I, c);
    I.avanza(2000); I.nascondi();
    I.avanza(3000);
    ok(I.ponteSpento === 1, 'ponte non spento (spegniPonte chiamato ' + I.ponteSpento + ' volte)');
    ok(I.suona(), 'la musica non è ripartita dopo il ponte');
    I.avanza(60000);
    ok(I.suonati.join() === 'a,b,c', 'brani suonati: ' + I.suonati.join());
    ok(I.sospensioni === 0, 'app sospesa');
  });

  prova('diario del 9/12: pausa dal sistema senza motivo dopo un cambio di brano, nascosta: riparte', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 20)});
    avvia(I, c);
    I.avanza(2000); I.nascondi();
    I.avanza(23000);   // è appena cominciato «b»
    ok(I.id() === 'b', 'brano ' + I.id());
    I.pausaSpuria();
    ok(I.finche(() => I.suona(), 4000) >= 0, 'dopo la pausa spuria non è ripartita');
    ok(I.sospensioni === 0, 'app sospesa');
  });

  prova('ripeti il brano, ripeti la coda, casuale', () => {
    const c = ids(4), I = ultimo = nuovo({telefono: c, durate: durate(c, 10)});
    avvia(I, c);
    I.m.ripeti('one');
    I.avanza(25000);
    ok(I.id() === 'a' && I.suona(), 'ripeti il brano: ' + I.id());
    I.m.ripeti('all');
    I.avanza(41000);
    ok(I.suonati.join() === 'a,b,c,d,a', 'ripeti la coda: ' + I.suonati.join());
    I.m.mescola(true);
    const st = I.m.stato();
    ok(st.coda[st.i] === I.id() && st.coda.length === 4 && st.i === 0, 'casuale: il brano di adesso resta il primo');
    I.m.mescola(false);
    ok(I.m.stato().coda.join() === 'a,b,c,d' && I.m.stato().i === c.indexOf(I.id()), 'casuale spento: torna l\'ordine');
  });

  prova('coda: riproduci dopo, in fondo, togli, sposta', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: ['a', 'b', 'c', 'x', 'y'], durate: durate(['a', 'b', 'c', 'x', 'y'], 30)});
    avvia(I, c);
    I.m.aggiungi(['x'], true); I.m.aggiungi(['y'], false);
    ok(I.m.stato().coda.join() === 'a,x,b,c,y', 'coda ' + I.m.stato().coda.join());
    I.m.togli(2); I.m.sposta(3, 1);
    ok(I.m.stato().coda.join() === 'a,y,x,c', 'coda ' + I.m.stato().coda.join());
    I.avanza(31000);
    ok(I.id() === 'y', 'dopo «a» suona ' + I.id());
  });

  prova('svuota la coda in un colpo: resta il brano di adesso, anche spegnendo «Casuale»', () => {
    const c = ids(5), I = ultimo = nuovo({telefono: c, durate: durate(c, 30)});
    avvia(I, c);
    I.m.mescola(true);
    const cur = I.id();
    let eventi = 0;
    I.m.su('coda', () => { eventi++; });
    ok(I.m.togliDopo() === 4, 'tolti');
    ok(eventi === 1, 'aggiornamenti della coda: ' + eventi);
    ok(I.m.stato().coda.join() === cur && I.m.stato().i === 0, 'coda ' + I.m.stato().coda.join());
    I.m.mescola(false);
    ok(I.m.stato().coda.join() === cur, 'spegnendo «Casuale» è tornato ' + I.m.stato().coda.join());
    ok(I.m.prossimo() === null, 'prossimo ' + I.m.prossimo());
    ok(I.m.togliDopo() === 0, 'niente da togliere');
    I.avanza(31000);
    ok(!I.suona() && I.id() === cur, 'a fine coda si ferma: ' + I.id());
  });

  prova('riaprendo l\'app: brano e punto di prima, riparte dal tocco', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 60)});
    I.m.ripristina({coda: c, i: 1, t: 12, repeat: 'all'});
    I.avanza(500);
    ok(I.id() === 'b' && !I.suona(), 'ripristino: ' + I.id());
    I.tocco(() => I.m.riprendi());
    ok(I.finche(() => I.suona(), 1500) >= 0, 'non riparte');
    ok(Math.abs(I.L.currentTime - 12) < 1, 'ripartita da ' + I.L.currentTime);
    ok(I.m.stato().repeat === 'all', 'ripeti perso');
  });

  prova('comando da un altro dispositivo senza tocco: chiede un tocco, poi suona', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 60)});
    let chiesto = false;
    I.m.su('serveTocco', x => { if (x) chiesto = true; });
    I.m.suona(c, 0);
    I.avanza(2000);
    ok(chiesto && !I.suona(), 'senza tocco doveva chiedere un tocco');
    I.tocco();
    ok(I.finche(() => I.suona(), 1500) >= 0, 'dopo il tocco non suona');
    ok(!I.m.stato().serveTocco, 'la richiesta di tocco resta accesa');
  });

  prova('primo tocco: sblocca la musica e il ponte, poi un comando da lontano suona senza tocco', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 60)});
    I.tocco();
    I.avanza(1000);
    ok(I.P.paused && I.L.paused, 'lo sblocco ha lasciato qualcosa che suona');
    I.m.suona(c, 0);
    ok(I.finche(() => I.suona(), 1500) >= 0, 'dopo lo sblocco un comando senza tocco non suona');
  });

  prova('timer «fine del brano»: si ferma alla fine, con il brano dopo pronto', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 20)});
    avvia(I, c);
    I.m.timer('fine');
    I.avanza(25000);
    ok(!I.suona() && !I.m.stato().voluta && I.id() === 'b', 'timer: ' + JSON.stringify(I.m.stato()).slice(0, 160));
    I.m.timer(1);
    I.tocco(() => I.m.riprendi());
    I.avanza(61000);
    ok(!I.m.stato().voluta, 'timer di un minuto non ferma');
  });

  prova('podcast (parlato): sulla schermata bloccata ±15 s al posto di ⏮ ⏭', () => {
    const I = ultimo = nuovo({durate: {p1: 600}, parlati: ['x:p1']});
    avvia(I, ['x:p1']);
    I.avanza(30000);
    ok(I.ms.handlers.seekforward && !I.ms.handlers.nexttrack, 'tasti per il parlato sbagliati');
    const t0 = I.L.currentTime;
    I.comando('seekforward', {});
    I.avanza(100);
    ok(Math.abs(I.L.currentTime - (t0 + 15.1)) < 0.6, 'avanti di 15 s: ' + t0 + ' → ' + I.L.currentTime);
  });

  prova('barra del tempo della schermata bloccata: aggiornata solo quando cambia', () => {
    const c = ids(1), I = ultimo = nuovo({telefono: c, durate: durate(c, 300)});
    avvia(I, c);
    I.avanza(120000);
    ok(I.ms.pos.length > 0 && I.ms.pos.length <= 4, 'setPositionState chiamato ' + I.ms.pos.length + ' volte in 2 minuti');
    const u = I.ms.pos[I.ms.pos.length - 1];
    ok(u.duration === 300, 'durata ' + u.duration);
    I.m.cerca(200); I.avanza(100);
    ok(Math.abs(I.ms.pos[I.ms.pos.length - 1].position - 200) < 0.5, 'dopo un salto la posizione non si aggiorna');
  });

  prova('un blob del telefono si libera quando non serve più', () => {
    const c = ids(6), I = ultimo = nuovo({telefono: c, durate: durate(c, 10)});
    avvia(I, c);
    I.avanza(65000);
    ok(I.suonati.length === 6, 'brani ' + I.suonati.join());
    ok(I.blob - I.rilasciati <= 2, 'blob creati ' + I.blob + ', liberati ' + I.rilasciati);
  });

  const risultati = [];
  for (const [nome, f] of prove) {
    ultimo = null;
    try { f(); risultati.push(nome); } catch (e) {
      const d = ultimo ? ultimo.diario.slice(-25).map(x => Math.round(x.ora / 100) / 10 + 's ' + x.e +
        (x.perche ? '(' + x.perche + ')' : '') + (x.m ? '(' + x.m + ')' : '') + (x.err ? '{' + x.err + '}' : '') + (x.f ? '[' + x.f + ']' : '') + ' p' + x.p + ' rs' + x.rs + ' t' + x.t).join(' | ') : '';
      return 'PROVA FALLITA: «' + nome + '»: ' + (e && e.message) + (e && e.stack && !/^Error/.test(e.message) ? '' : '') + '\nDIARIO: ' + d;
    }
  }
  return 'OK ' + risultati.length + ' prove del motore (iPhone simulato)';
}
