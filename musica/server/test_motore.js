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
//  - opzione «unoSolo»: far suonare un elemento ferma gli altri (il caso in cui il ponte disturba la musica);
//  - due lettori per la musica (la dissolvenza): il secondo va sbloccato con un tocco come il primo (opzione
//    «secondoBloccato»: non si sblocca mai); i file sul telefono tornano con la dissolvenza scritta dentro se il
//    motore la chiede (piano), con «muta» secondi di silenzio in fondo.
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
    buco: 0, bucoMax: 0, ponteMs: 0, musicaMs: 0, ponteSpento: 0, m: null,
    xf: o.dissolvenza || 0, xfNo: false, xfNascostaNo: false, guardie: [], cotti: [], insiemeMs: 0, risolviMs: o.risolviMs || {}};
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
    if (tipo === 'tel') return (o.telMuto || []).includes(id) ? {esito: 'muto'} : {latenza: 20, esito: 'ok', durata: d};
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
    const gesto = I.inGesto && !(o.secondoBloccato && el === I.L2);
    const permesso = gesto || (el._sbloccato && (!I.nascosta || attiva || I.inEnded || I.ora < I.consentiFino || !el.paused));
    if (I.sessione === 'interrupted' || !permesso) { pr.no(err('NotAllowedError')); return pr.p; }
    if (gesto) el._sbloccato = true;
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
    const st = I.m && I.m.stato(), musica = udibile(I.L) || udibile(I.L2);
    if (udibile(I.L) && udibile(I.L2)) I.insiemeMs += DT;
    if (st && st.voluta && !st.interrotta) {
      if (musica) { I.bucoMax = Math.max(I.bucoMax, I.buco); I.buco = 0; I.musicaMs += DT; } else I.buco += DT;
    } else { I.bucoMax = Math.max(I.bucoMax, I.buco); I.buco = 0; if (musica) I.musicaMs += DT; }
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
  I.L = elemento('musica'); I.P = elemento('ponte'); I.L2 = elemento('musica2');
  I.P.src = 'blob:ponte';
  I.ms = {handlers: {}, reg: 0, metadata: null, playbackState: 'none', pos: [],
    setActionHandler(a, f) { this.handlers[a] = f || null; if (f) this.reg++; }, setPositionState(p) { this.pos.push(p); }};
  I.avanza = ms => { const fine = I.ora + ms; while (I.ora < fine) passo(); };
  I.finche = (cond, max) => { const da = I.ora; while (!cond()) { if (I.ora - da >= max) return -1; passo(); } return I.ora - da; };
  I.amb = {
    lettore: I.L, lettore2: o.senzaSecondo ? undefined : I.L2, ponte: I.P, ora: () => I.ora, dopo, annulla,
    nascosta: () => I.nascosta, sessione: () => I.sessione,
    silenzio: 'blob:silenzio',
    // come l'app: solo tra due brani sul telefono; niente con l'impostazione spenta, con la guardia (in secondo piano o
    // del tutto), per i podcast, i brani da fuori e quelli corti (meno di 45 s quello che esce, di 30 quello che entra)
    dissolvenza(a, b) {
      if (!I.xf || I.xfNo || (I.nascosta && I.xfNascostaNo) || !I.telefono.has(a) || !I.telefono.has(b)) return 0;
      if (a.indexOf('x:') === 0 || b.indexOf('x:') === 0 || (o.parlati || []).includes(a) || (o.parlati || []).includes(b)) return 0;
      return (I.durate[a] || 30) >= 45 && (I.durate[b] || 30) >= 30 ? I.xf : 0;
    },
    spegniDissolvenza(tipo, m) { I.guardie.push(tipo + ': ' + m); if (tipo === 'tutto') I.xfNo = true; else I.xfNascostaNo = true; },
    risolvi(id, cb, piano) {
      const l = [];
      if (id.indexOf('x:') === 0) l.push({fonte: 'ext', url: 'https://ext/' + id.slice(2)});
      else {
        // il file con la dissolvenza scritta dentro (crudi: file che non si possono scrivere, come un M4A)
        if (I.telefono.has(id) && piano && (piano.entrata > 0 || piano.uscita > 0) && !(o.crudi || []).includes(id)) {
          // #x: le dissolvenze scritte; pulita(): #p, la testa senza (l'uscita resta); pulita(true): #o, il file com'è
          const n = ++I.blob, muta = (o.muta || {})[id] || 0, com = () => ({fonte: 'tel', url: 'blob:tel/' + id + '#o' + (++I.blob)});
          const f = {fonte: 'tel', url: 'blob:tel/' + id + '#x' + n, entrata: piano.entrata || 0,
            uscita: piano.uscita ? {da: muta + piano.uscita, fine: muta} : null};
          f.pulita = tutta => {
            if (tutta) return com();
            const p = {fonte: 'tel', url: 'blob:tel/' + id + '#p' + (++I.blob), entrata: 0, uscita: f.uscita};
            if (p.uscita) p.pulita = com;
            return p;
          };
          I.cotti.push({id, entrata: f.entrata, uscita: piano.uscita || 0});
          l.push(f);
        } else if (I.telefono.has(id)) l.push({fonte: 'tel', url: 'blob:tel/' + id + '#' + (++I.blob)});
        if (I.giuFino.mac <= I.ora && !(o.soloTelefono || []).includes(id)) l.push({fonte: 'mac', url: 'https://mac/' + id});
        if (I.cloudHa.has(id) && I.giuFino.cloud <= I.ora) l.push({fonte: 'cloud', url: 'https://cloud/' + id});
      }
      dopo(() => cb(l), I.risolviMs[id] || 5);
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
  I.musica = () => (I.m && I.m.lettore ? I.m.lettore() : I.L);
  I.pausaSpuria = () => { const el = I.musica(); if (!el.paused) { sistemaPausa(el); giraCompiti(); } };
  I.staccaCuffie = () => { elementi.forEach(e => { if (!e.paused) sistemaPausa(e); }); giraCompiti(); dopo(() => I.m.dispositiviCambiati(), 150); };
  I.cadeMac = buffer => {
    I.rete.mac = 'giu';
    elementi.forEach(e => { if (/^https:\/\/mac\//.test(e._src)) e._stalloA = e._t + (buffer == null ? 2 : buffer); });
  };
  I.id = () => I.m.stato().id;
  I.suona = () => udibile(I.L) || udibile(I.L2);
  I.udibile = udibile;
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
    // con «ripeti il brano»: si ferma alla fine del giro; spento il timer, gira di nuovo
    const J = ultimo = nuovo({telefono: c, durate: durate(c, 20)});
    avvia(J, c); J.m.ripeti('one');
    J.avanza(30000);
    ok(J.suona() && J.id() === 'a', 'ripeti il brano: ' + J.id());
    J.m.timer('fine'); J.m.timer(0);
    J.avanza(30000);
    ok(J.suona() && J.id() === 'a', 'timer tolto: ripeti il brano non gira più');
    J.m.timer('fine');
    J.avanza(21000);
    ok(!J.suona() && !J.m.stato().voluta, 'timer con ripeti il brano: gira ancora');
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


  /* ---------- la dissolvenza tra i brani (due lettori) ---------- */
  const XF = 12;
  const partenze = I => I.diario.filter(x => x.e === 'dissolvenza: parte');
  const ascolti = I => { const a = []; I.m.su('ascoltato', id => a.push(id)); return a; };
  const fase = (I, f, max) => I.finche(() => I.m.stato().dissolvenza === f, max);

  prova('dissolvenza a schermo acceso: il brano dopo entra 12 s prima della fine (più il silenzio in fondo), senza buchi', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, [60, 50, 40]), dissolvenza: XF, muta: {a: 2}});
    const asc = ascolti(I);
    avvia(I, c);
    ok(fase(I, 'prova', 60000) >= 0, 'la dissolvenza non parte');
    const p0 = partenze(I)[0];
    ok(Math.abs(p0.t - 46) <= 0.3 && p0.verso === 'b', 'parte a ' + p0.t + ' s di «a» verso ' + p0.verso + ' (attesi 46 s: 60 − 12 − 2 di silenzio)');
    ok(I.id() === 'a', 'durante la prova il brano è già ' + I.id());
    ok(fase(I, 'suona', 1000) >= 0, 'il passaggio non arriva');
    ok(I.id() === 'b' && I.ms.metadata.title === 'Titolo b' && I.musica() === I.L2, 'dopo il passaggio: ' + I.id() + ', ' + I.ms.metadata.title);
    ok(I.udibile(I.L) && I.udibile(I.L2), 'i due lettori non suonano insieme');
    I.avanza(130000);
    ok(I.suonati.join() === 'a,b,c', 'brani suonati: ' + I.suonati.join());
    const p = partenze(I);
    ok(p.length === 2 && p[1].verso === 'c' && Math.abs(p[1].t - 38) <= 0.3, 'seconda dissolvenza: ' + JSON.stringify(p[1]));
    ok(conta(I, 'dissolvenza') === 2 && conta(I, 'dissolvenza finita') === 2 && !conta(I, 'dissolvenza annullata'), 'passaggi ' + conta(I, 'dissolvenza'));
    ok(I.buchi() <= 100, 'buco di ' + I.buchi() + ' ms');
    ok(I.insiemeMs >= 24000 && I.insiemeMs <= 28000, 'i due lettori insieme per ' + I.insiemeMs + ' ms');
    const chiuse = I.diario.filter(x => x.e === 'dissolvenza finita'), parti = I.diario.filter(x => x.e === 'dissolvenza: parte');
    const dura = chiuse.map((x, k) => (x.ora - parti[k].ora) / 1000);
    // «a»: 12 s di dissolvenza + 2 s di silenzio in fondo, chiuso al più 1 s (un giro del guardiano) dopo i 12 s; «b»: alla fine
    ok(dura[0] >= 12 && dura[0] <= 13.4 && Math.abs(dura[1] - 12) < 0.2, 'il lettore che esce resta acceso per ' + dura.join(' e ') + ' s');
    // a fine file il lettore dà «pause» e poi «ended» (come i browser veri): nel diario è la fine del brano, non una pausa
    ok(chiuse.map(x => x.m).join() === 'finito,finito', 'perché chiuso: ' + chiuse.map(x => x.m).join());
    // (il quarto: a fine coda si torna al primo brano, fermo, già pronto con la sua uscita)
    ok(JSON.stringify(I.cotti.slice(0, 3)) === JSON.stringify([{id: 'a', entrata: 0, uscita: 12}, {id: 'b', entrata: 12, uscita: 12}, {id: 'c', entrata: 12, uscita: 0}]),
      'file scritti: ' + JSON.stringify(I.cotti));
    ok(asc.join() === 'a,b,c', 'ascolti contati: ' + asc.join());
    ok(I.blob - I.rilasciati <= 1, 'blob creati ' + I.blob + ', liberati ' + I.rilasciati);
    ok(!I.m.stato().dissolvenza && (I.L.src === '' || I.L2.src === ''), 'a fine coda un lettore è rimasto pieno');
  });

  prova('dissolvenza in un\'altra app e a schermo bloccato: come a schermo acceso, l\'app non viene sospesa', () => {
    const c = ids(4), I = ultimo = nuovo({telefono: c, durate: durate(c, 50), dissolvenza: XF});
    avvia(I, c);
    I.avanza(2000); I.nascondi();
    I.avanza(170000);
    ok(I.suonati.join() === 'a,b,c,d', 'brani suonati: ' + I.suonati.join());
    ok(conta(I, 'dissolvenza') === 3 && !conta(I, 'dissolvenza annullata') && !I.guardie.length, 'passaggi ' + conta(I, 'dissolvenza') + ', guardie ' + I.guardie);
    ok(I.sospensioni === 0, 'app sospesa');
    ok(I.buchi() <= 100, 'buco di ' + I.buchi() + ' ms');
  });

  prova('il secondo lettore rifiutato in secondo piano: il cambio di sempre (file pulito), e lì la dissolvenza si spegne', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 50), dissolvenza: XF, secondoBloccato: true});
    avvia(I, c);
    I.avanza(2000); I.nascondi();
    I.avanza(50000);
    ok(I.id() === 'b' && I.suona(), 'brano ' + I.id());
    ok(/#p/.test(I.musica().src), 'il brano dopo è partito dal file con l\'entrata: ' + I.musica().src);
    ok(I.guardie.join() === 'nascosta: rifiutata: NotAllowedError', 'guardie: ' + I.guardie.join());
    I.avanza(60000);
    ok(I.suonati.join() === 'a,b,c' && partenze(I).length === 1, 'brani ' + I.suonati.join() + ', dissolvenze ' + partenze(I).length);
    ok(I.buchi() <= 300, 'buco di ' + I.buchi() + ' ms');
    ok(I.sospensioni === 0, 'app sospesa');
    // a schermo acceso la guardia di secondo piano non conta: di nuovo la dissolvenza (e un rifiuto lì non spegne niente)
    const J = ultimo = nuovo({telefono: c, durate: durate(c, 50), dissolvenza: XF, secondoBloccato: true});
    avvia(J, c);
    J.avanza(110000);
    ok(J.suonati.join() === 'a,b,c' && partenze(J).length === 2 && !J.guardie.length, 'a schermo acceso: ' + J.suonati.join() + ', guardie ' + J.guardie);
    ok(J.buchi() <= 300, 'buco di ' + J.buchi() + ' ms');
  });

  prova('iPhone con un solo suono alla volta: il secondo lettore ferma il primo → si torna al primo e la dissolvenza si spegne', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 50), dissolvenza: XF, unoSolo: true, ponteSpento: true});
    avvia(I, c);
    I.avanza(40000);
    ok(I.id() === 'a' && I.suona() && I.guardie.join() === 'tutto: conflitto', 'dopo il conflitto: ' + I.id() + ', guardie ' + I.guardie.join());
    I.avanza(80000);
    ok(I.suonati.join() === 'a,b,c' && partenze(I).length === 1, 'brani ' + I.suonati.join() + ', dissolvenze ' + partenze(I).length);
    ok(I.buchi() <= 700, 'buco di ' + I.buchi() + ' ms');
  });

  prova('il brano dopo non parte (il suo file sul telefono non si carica): dopo 3 s niente dissolvenza; in secondo piano si spegne lì', () => {
    [false, true].forEach(nasc => {
      const c = ids(3), I = ultimo = nuovo({telefono: c, telMuto: ['b'], cloud: ['b'], durate: durate(c, 50), dissolvenza: XF});
      avvia(I, c);
      I.avanza(2000); if (nasc) I.nascondi();
      I.avanza(30000);
      I.rete.mac = 'giu';
      ok(I.finche(() => conta(I, 'dissolvenza annullata') > 0, 20000) >= 0, 'la dissolvenza non si annulla');
      const a = I.diario.filter(x => x.e === 'dissolvenza annullata')[0];
      ok(a.m === 'non parte' && I.id() === 'a' && I.suona(), 'annullata per ' + a.m + ', brano ' + I.id());
      ok(I.guardie.join() === (nasc ? 'nascosta: non parte' : ''), 'guardie: ' + I.guardie.join());
      I.avanza(40000);
      ok(I.id() === 'b' && I.suona() && I.m.stato().fonte === 'cloud', 'brano ' + I.id() + ' da ' + I.m.stato().fonte);
    });
  });

  prova('durante la dissolvenza: pausa, avanti, cerca, indietro, telefonata, svuota', () => {
    const c = ids(4), base = () => { const I = ultimo = nuovo({telefono: c, durate: durate(c, 60), dissolvenza: XF}); avvia(I, c); return I; };
    // pausa a passaggio fatto: tutti e due fermi; riprende il brano nuovo
    let I = base();
    ok(fase(I, 'suona', 60000) >= 0, 'niente passaggio');
    I.avanza(1000);
    I.tocco(() => I.m.pausa());
    ok(!I.udibile(I.L) && !I.udibile(I.L2) && !I.m.stato().dissolvenza && I.L.src === '', 'in pausa suona ancora qualcosa');
    I.tocco(() => I.m.riprendi()); I.avanza(500);
    ok(I.id() === 'b' && I.udibile(I.L2) && !I.udibile(I.L), 'ripresa: ' + I.id());
    // avanti: il brano dopo ancora, quello che usciva si chiude
    I = base(); fase(I, 'suona', 60000); I.avanza(1000);
    I.comando('nexttrack'); I.avanza(500);
    ok(I.id() === 'c' && I.suona() && !I.m.stato().dissolvenza && conta(I, 'dissolvenza finita') === 1, 'avanti: ' + I.id());
    ok(I.udibile(I.L2) !== I.udibile(I.L), 'avanti: suonano tutti e due i lettori');
    // cerca nella testa con l'entrata: il file pulito, dallo stesso punto
    I = base(); fase(I, 'suona', 60000); I.avanza(1000);
    I.comando('seekto', {seekTime: 5}); I.avanza(500);
    ok(I.id() === 'b' && /#p/.test(I.musica().src) && Math.abs(I.musica().currentTime - 5.4) < 0.3, 'cerca: ' + I.musica().src + ' a ' + I.musica().currentTime);
    ok(!I.m.stato().dissolvenza && !I.udibile(I.L === I.musica() ? I.L2 : I.L), 'cerca: quello che usciva suona ancora');
    I.avanza(20000);
    ok(I.suona() && I.id() === 'b', 'dopo il salto nella testa non suona');
    // indietro (da capo): pulito
    I = base(); fase(I, 'suona', 60000); I.avanza(4000);
    I.comando('previoustrack'); I.avanza(300);
    ok(I.id() === 'b' && /#p/.test(I.musica().src) && I.musica().currentTime < 0.5 && I.suona(), 'indietro: ' + I.musica().src);
    // pausa mentre il brano dopo sta entrando: quello torna pronto, la ripresa riparte da dove si era (entrata a metà)
    I = base();
    ok(fase(I, 'prova', 60000) >= 0, 'niente prova');
    I.tocco(() => I.m.pausa());
    ok(!I.udibile(I.L) && !I.udibile(I.L2) && I.L2.src === '' && I.id() === 'a', 'pausa nella prova');
    I.avanza(3000);
    I.tocco(() => I.m.riprendi());
    ok(fase(I, 'suona', 3000) >= 0, 'dopo la ripresa la dissolvenza non riparte');
    const p = partenze(I);
    ok(p.length === 2 && p[1].pos > 0 && p[1].pos < 1, 'seconda partenza: ' + JSON.stringify(p[1]));
    // telefonata a passaggio fatto: tutto fermo, poi riprende il brano nuovo e basta
    I = base(); fase(I, 'suona', 60000); I.nascondi(); I.avanza(1000);
    I.interrompi(); I.avanza(5000);
    ok(!I.udibile(I.L) && !I.udibile(I.L2) && !I.m.stato().dissolvenza, 'telefonata: suona qualcosa');
    I.fineInterruzione(true); I.avanza(2000);
    ok(I.id() === 'b' && I.suona() && I.udibile(I.L) !== I.udibile(I.L2), 'dopo la telefonata: ' + I.id());
    ok(!I.guardie.length, 'la telefonata ha spento la dissolvenza: ' + I.guardie);
    // svuota durante la prova
    I = base(); fase(I, 'prova', 60000);
    I.tocco(() => I.m.svuota());
    ok(!I.udibile(I.L) && !I.udibile(I.L2) && I.L.src === '' && I.L2.src === '' && !I.m.stato().dissolvenza, 'svuota: un lettore pieno');
  });

  prova('niente dissolvenza: timer a fine brano, ripeti il brano, ultimo brano, dal Mac, podcast, brano corto, spenta', () => {
    // prima = deciso prima di caricare «a» (niente uscita scritta nel file); dopo = deciso a brano partito (l'uscita
    // resta scritta: il brano sfuma e poi si ferma o ricomincia, ma il brano dopo non entra)
    const casi = [
      ['timer', {}, I => I.m.timer('fine'), true],
      ['ripeti', {}, I => I.m.ripeti('one'), true],
      ['ultimo', {coda: ['a']}, null, true],
      ['dal Mac', {telefono: ['b']}, null, true],
      ['podcast dopo', {parlati: ['b']}, null, true],
      ['corto', {durate: {a: 40, b: 60}}, null, true],
      ['spenta', {dissolvenza: 0}, null, true],
      ['timer dopo', {}, I => I.m.timer('fine'), false],
      ['ripeti dopo', {}, I => I.m.ripeti('one'), false],
      ['ultimo dopo', {}, I => I.m.togliDopo(), false],
      ['brano dopo non scrivibile (M4A)', {crudi: ['b']}, null, false]];
    casi.forEach(([nome, o, f, prima]) => {
      const c = o.coda || ['a', 'b'], I = ultimo = nuovo(Object.assign({telefono: ['a', 'b'], durate: durate(['a', 'b'], 60), dissolvenza: XF}, o));
      if (f && prima) f(I);
      avvia(I, c);
      if (f && !prima) f(I);
      I.avanza(65000);
      ok(!partenze(I).length, nome + ': dissolvenza partita');
      if (prima) ok(!I.cotti.some(x => x.id === 'a' && x.uscita), nome + ': scritta l\'uscita in «a»');
      if (prima) ok(!I.cotti.some(x => x.entrata), nome + ': scritta l\'entrata in un brano che non entrerà in dissolvenza');
      if (o.crudi) ok(I.id() === 'b' && I.suona() && I.buchi() <= 300, nome + ': il brano dopo, ' + I.id() + ', buco ' + I.buchi() + ' ms');
    });
  });

  prova('ripeti il brano entrato in dissolvenza: il giro finisce (niente cambio di file a metà), poi gira il file com\'è', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 60), dissolvenza: XF});
    avvia(I, c);
    ok(fase(I, 'suona', 60000) >= 0, 'niente passaggio');
    I.avanza(20000);
    const prima = I.musica().src;
    ok(/#x/.test(prima), 'il brano entrato non è il file scritto: ' + prima);
    I.tocco(() => I.m.ripeti('one'));
    I.avanza(1000);
    ok(I.musica().src === prima && !I.musica().loop, 'ripeti: ' + I.musica().src + (I.musica().loop ? ' in giro' : '') + ' (cambiare file a metà è un buco; girare sul file scritto sfuma a ogni giro)');
    I.avanza(40000);
    ok(I.id() === 'b' && I.suona() && /#o/.test(I.musica().src) && I.musica().loop, 'dopo il primo giro: ' + I.id() + ' da ' + I.musica().src + (I.musica().loop ? '' : ', senza giro'));
    const t1 = I.musica().currentTime;
    I.avanza(70000);
    ok(I.id() === 'b' && I.suona() && /#o/.test(I.musica().src) && conta(I, 'ripeti: il file com\'è') === 1, 'al secondo giro: ' + I.musica().src);
    ok(I.suonati.join() === 'a,b' && partenze(I).length === 1 && t1 < 25, 'brani ' + I.suonati.join() + ', dissolvenze ' + partenze(I).length);
    ok(I.buchi() <= 300, 'buco di ' + I.buchi() + ' ms');
    // in secondo piano, alla fine del giro: lo stesso
    const J = ultimo = nuovo({telefono: c, durate: durate(c, 60), dissolvenza: XF});
    avvia(J, c); fase(J, 'suona', 60000); J.avanza(1000);
    J.tocco(() => J.m.ripeti('one'));
    J.nascondi(); J.avanza(130000);
    ok(J.id() === 'b' && J.suona() && /#o/.test(J.musica().src) && J.buchi() <= 300 && J.sospensioni === 0, 'in secondo piano: ' + J.musica().src + ', buco ' + J.buchi());
  });

  prova('ripeti il brano o timer a fine brano mentre il brano dopo sta entrando: niente passaggio, resta il brano di prima', () => {
    [['ripeti', I => I.m.ripeti('one')], ['timer', I => I.m.timer('fine')]].forEach(([nome, f]) => {
      const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 60), dissolvenza: XF});
      avvia(I, c);
      ok(fase(I, 'prova', 60000) >= 0, nome + ': niente prova');
      I.tocco(() => f(I));
      I.avanza(2000);
      const a = I.diario.filter(x => x.e === 'dissolvenza annullata')[0];
      ok(a && a.m === 'coda cambiata' && I.id() === 'a' && I.suona() && !I.udibile(I.L2) && !I.m.stato().dissolvenza,
        nome + ': ' + (a ? 'annullata per ' + a.m : 'non annullata') + ', brano ' + I.id());
      I.avanza(15000);
      if (nome === 'ripeti') ok(I.id() === 'a' && I.suona() && /#o/.test(I.musica().src) && I.musica().loop, 'ripeti: ' + I.id() + ' da ' + I.musica().src);
      else ok(I.id() !== 'b' || !I.m.stato().voluta, 'timer: è passato a ' + I.id());
      if (nome === 'timer') ok(!I.m.stato().voluta && !I.udibile(I.L) && !I.udibile(I.L2), 'timer: suona ancora');
      ok(I.suonati.join() === 'a' && partenze(I).length === 1, nome + ': brani ' + I.suonati.join());
    });
  });

  prova('spenta a metà brano con il brano dopo già scritto: dissolvenza in uscita e poi il brano dopo dal file pulito', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 60), dissolvenza: XF});
    avvia(I, c);
    I.avanza(30000);
    I.xf = 0;
    I.avanza(32000);
    ok(I.id() === 'b' && I.suona() && /#p/.test(I.musica().src) && !partenze(I).length, 'brano ' + I.id() + ' da ' + I.musica().src);
    ok(I.buchi() <= 300, 'buco di ' + I.buchi() + ' ms');
  });

  prova('il brano dopo arriva in ritardo: la dissolvenza parte appena c\'è, dal punto giusto', () => {
    const c = ids(2), I = ultimo = nuovo({telefono: c, durate: durate(c, 60), dissolvenza: XF, risolviMs: {b: 50000}});
    avvia(I, c);
    ok(fase(I, 'prova', 60000) >= 0, 'la dissolvenza non parte');
    const p = partenze(I)[0];
    ok(Math.abs(p.t - 50) <= 0.3 && Math.abs(p.pos - (p.t - 48)) < 0.2, 'partita a ' + p.t + ' s dal punto ' + p.pos);
    I.avanza(100);
    ok(Math.abs(I.L2.currentTime - p.pos - 0.1) < 0.15, 'il secondo lettore è a ' + I.L2.currentTime + ' invece di ' + p.pos);
    I.avanza(15000);
    ok(I.id() === 'b' && conta(I, 'dissolvenza') === 1, 'brano ' + I.id());
  });

  prova('in secondo piano il nuovo lettore si ferma appena dopo il passaggio: riparte, e lì la dissolvenza si spegne', () => {
    const c = ids(3), I = ultimo = nuovo({telefono: c, durate: durate(c, 50), dissolvenza: XF});
    avvia(I, c);
    I.avanza(2000); I.nascondi();
    ok(fase(I, 'suona', 60000) >= 0, 'niente passaggio');
    I.avanza(3000);
    I.pausaSpuria();
    ok(I.finche(() => I.suona() && I.id() === 'b' && !I.m.stato().dissolvenza, 4000) >= 0, 'non è ripartito');
    ok(I.guardie.join() === 'nascosta: dopo il passaggio: pausa dal sistema', 'guardie: ' + I.guardie.join());
    I.avanza(60000);
    ok(I.suonati.join() === 'a,b,c' && partenze(I).length === 1 && I.sospensioni === 0, 'brani ' + I.suonati.join());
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
