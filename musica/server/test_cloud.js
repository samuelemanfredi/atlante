// Prove di «Atlante Musica nel cloud» nell'app (musica/index.html) con JavaScriptCore, che c'è su ogni Mac:
//
//     osascript -l JavaScript test_cloud.js ../index.html
//
// Le funzioni si prendono dall'app così come sono e si provano con un ambiente finto:
// - con il Mac spento (SRV falso, primo collegamento finito) un brano che il Mac ha messo nel cloud suona da lì: indirizzo
//   del cloud con il gettone, lettore con il permesso CORS (crossOrigin), «si può suonare», la guardia non aspetta il Mac;
// - con il Mac collegato, durante il primo collegamento, con il gettone scaduto o per un brano che non è nel cloud: dal
//   Mac, come prima, e il lettore senza crossOrigin;
// - cloudAggiorna: con il Mac il gettone (api/extra/cloud/gettone) e l'elenco dal cloud, tutto ricordato (am-cloud);
//   senza Mac solo l'elenco, dal cloud;
// - il cloud giù (503 con l'ora di ripresa, errori, rete): segnato e non riprovato prima dell'ora (07/12/2026);
// - il diario: con il Mac che non risponde va anche al cloud, senza doppioni, al più ogni 2 minuti e uscendo dall'app.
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
  if (i < 0) throw new Error("nell'app manca «" + inizio + "…»");
  return src.slice(i + 1, src.indexOf('\n', i + 1));
}
// le funzioni async diventano sincrone: le finte qui rispondono subito
const sincrona = f => f.replace(/^async function/, 'function').replace(/\bawait /g, '');
function carica(src, env) {
  const nomi = ['cloudPronto', 'dalCloud', 'fileUrl', 'cloudAggiorna', 'serveIlMac', 'cloudGiu', 'cloudSegnaGiu', 'streamWhy', 'diarioCloud'];
  const codice = [riga(src, 'const canPlay = '), riga(src, 'const DIACLOUD = ')].concat(nomi.map(n => sincrona(estrai(src, n)))).join('\n');
  const f = new Function('env', 'with (env) { return (function () {\n' + codice + '\nreturn {' + nomi.concat('canPlay').join(',') + '};\n})(); }');
  return f(env);
}

const ORA = 1800000000000;
function lettore() {
  const a = {crossOrigin: null};
  a.removeAttribute = n => { if (n === 'crossorigin') a.crossOrigin = null; };
  return a;
}
function ambiente(o) {
  const salvati = {}, chiamate = [];
  const T = new Map([['rs1', {id:'rs1', sid:'s1', remote:true}], ['rs2', {id:'rs2', sid:'s2', remote:true}], ['ext', {id:'ext', ext:true, url:'https://radio.esempio/a'}]]);
  const env = Object.assign({
    SRV:false, SRVKO:0, srvWait:false, API:'api/musica/', saved:new Set(), diari:[], opzioni:[],
    CLOUD:{url:'https://cycling.esempio/atlante-cloud/', g:'G.1', scade:ORA / 1000 + 86400 * 200, preso:ORA - 3600000, disp:['s1'], letto:ORA - 3600000},
    CLOUDSET:new Set(['s1']), cloudOra:false, salvati, chiamate,
    Date:Object.assign(function (...a) { return a.length ? new Date(...a) : new Date(env.Date.now()); }, {now:() => ORA}), TT:id => T.get(id), sulTel:id => env.saved.has(id),
    diario:(e, x) => { env.diari.push(Object.assign({e}, x || {})); }, sfondoAttivo:() => false,
    au:{ended:false}, S:{queue:['rs1', 'rs2'], qi:0}, curId:'rs1',
    ls:{get:(k, d) => (k in salvati ? salvati[k] : d), set:(k, v) => { salvati[k] = JSON.parse(JSON.stringify(v)); }},
    risposte:{},
    // una risposta: il corpo (200), o {__status, __h (intestazioni), __json} per una risposta d'errore, o {__rete} (niente rete)
    fetchT:(url, opt, ms) => {
      chiamate.push(url); env.opzioni.push(opt || {});
      const r = env.risposte[url.split('?')[0]];
      if (r && r.__rete) throw new TypeError('Load failed');
      if (r && r.__status) return {ok:r.__status < 300, status:r.__status, headers:{get:k => (r.__h || {})[k] || null}, json:() => r.__json || null};
      return r ? {ok:true, status:200, headers:{get:() => null}, json:() => r} : {ok:false, status:404, headers:{get:() => null}, json:() => null};
    },
  }, o || {});
  return env;
}

function prove(src, fatte) {
  const eq = (a, b, m) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(m + ': ' + x + ' invece di ' + y); };

  /* ---------- Mac spento: il brano del cloud suona da lì ---------- */
  let env = ambiente(), F = carica(src, env), el = lettore();
  eq(F.fileUrl(env.TT('rs1'), el), 'https://cycling.esempio/atlante-cloud/file/s1?g=G.1', 'Mac spento: dal cloud');
  eq(el.crossOrigin, 'anonymous', 'con il permesso CORS (senza, nel mixer sarebbe muto)');
  eq(F.fileUrl(env.TT('rs2'), el), 'api/musica/file/s2', 'un brano che non è nel cloud: indirizzo del Mac');
  eq(el.crossOrigin, null, 'e il lettore senza crossOrigin');
  eq([F.canPlay('rs1'), F.canPlay('rs2'), F.canPlay('ext')], [true, false, true], 'si può suonare: il brano del cloud sì, l\'altro no');
  eq(F.serveIlMac(), false, 'la guardia non aspetta il Mac per un brano del cloud');
  env.curId = 'rs2';
  eq(F.serveIlMac(), true, 'per un brano solo sul Mac lo aspetta');
  fatte.push('Mac spento');

  /* ---------- Mac collegato, primo collegamento, gettone scaduto: come prima ---------- */
  for (const [nome, o] of [['Mac collegato', {SRV:true}], ['primo collegamento', {srvWait:true}]]) {
    env = ambiente(o); F = carica(src, env); el = lettore(); el.crossOrigin = 'anonymous';
    eq(F.fileUrl(env.TT('rs1'), el), 'api/musica/file/s1', nome + ': dal Mac');
    eq(el.crossOrigin, null, nome + ': lettore senza crossOrigin');
  }
  env = ambiente(); env.CLOUD.scade = ORA / 1000 - 1; F = carica(src, env);
  eq([F.fileUrl(env.TT('rs1')), F.canPlay('rs1')], ['api/musica/file/s1', false], 'gettone scaduto: niente cloud');
  env = ambiente(); env.CLOUD.url = 'http://cycling.esempio/atlante-cloud/'; F = carica(src, env);
  eq(F.fileUrl(env.TT('rs1')), 'api/musica/file/s1', 'un indirizzo del cloud non https non vale');
  fatte.push('come prima');

  /* ---------- cloudAggiorna ---------- */
  env = ambiente({SRV:true}); env.CLOUD.preso = ORA - 2 * 86400000; env.CLOUD.letto = ORA - 2 * 3600000;
  env.risposte['api/extra/cloud/gettone'] = {gettone:'G.2', url:'https://cycling.esempio/atlante-cloud/', scade:ORA / 1000 + 400 * 86400};
  env.risposte['https://cycling.esempio/atlante-cloud/disponibili'] = {brani:['s1', 's2', 3]};
  F = carica(src, env);
  F.cloudAggiorna();
  eq(env.chiamate, ['api/extra/cloud/gettone', 'https://cycling.esempio/atlante-cloud/disponibili?g=G.2'], 'con il Mac: gettone, poi elenco con il gettone nuovo');
  eq([env.salvati['am-cloud'].g, env.salvati['am-cloud'].disp], ['G.2', ['s1', 's2']], 'ricordati sul telefono (solo id validi)');
  eq(env.CLOUDSET.has('s2'), true, 'l\'elenco nuovo vale subito');
  env = ambiente(); env.CLOUD.letto = ORA - 11 * 60000; env.risposte['https://cycling.esempio/atlante-cloud/disponibili'] = {brani:['s1']};
  F = carica(src, env);
  F.cloudAggiorna();
  eq(env.chiamate, ['https://cycling.esempio/atlante-cloud/disponibili?g=G.1'], 'senza Mac: solo l\'elenco, dal cloud');
  env = ambiente(); env.CLOUD.letto = ORA - 5 * 60000; F = carica(src, env);
  F.cloudAggiorna();
  eq(env.chiamate, [], 'elenco letto da poco: niente richieste');
  env = ambiente({SRV:true}); env.risposte['api/extra/cloud/gettone'] = {gettone:'G.3', url:'javascript:alert(1)', scade:ORA / 1000 + 9e6};
  env.CLOUD.preso = ORA - 2 * 86400000; F = carica(src, env);
  F.cloudAggiorna();
  eq(env.CLOUD.g, 'G.1', 'un indirizzo del cloud non https dal Mac non si prende');
  // l'elenco si chiede con «no-cache»: il browser lo rivalida con l'ETag e il cloud risponde 304 se non è cambiato (07/12/2026)
  env = ambiente(); env.CLOUD.letto = ORA - 11 * 60000; env.risposte['https://cycling.esempio/atlante-cloud/disponibili'] = {brani:['s1']};
  F = carica(src, env); F.cloudAggiorna();
  eq(env.opzioni.map(o => o.cache), ['no-cache'], 'l\'elenco del cloud con no-cache (ETag), non no-store');
  fatte.push('aggiornamento');

  /* ---------- il cloud giù (07/12/2026: finiti i limiti gratuiti del giorno, ogni brano 503) ---------- */
  const C = 'https://cycling.esempio/atlante-cloud/', FINO = ORA / 1000 + 3 * 3600;
  env = ambiente(); F = carica(src, env);
  eq(F.dalCloud(env.TT('rs1')), true, 'prima: il brano dal cloud');
  F.cloudSegnaGiu({status:503, headers:{get:k => (k === 'Retry-After' ? '600' : null)}}, {errore:'in pausa', pausa_fino:FINO}, 'brano');
  eq(env.CLOUD.giu, FINO * 1000, 'giù fino all\'ora detta dal cloud (pausa_fino: la mezzanotte UTC)');
  eq([F.cloudGiu(), F.dalCloud(env.TT('rs1')), F.canPlay('rs1'), F.fileUrl(env.TT('rs1'))], [true, false, false, 'api/musica/file/s1'], 'intanto i brani del cloud non si provano');
  eq(env.salvati['am-cloud'].giu, FINO * 1000, 'ricordato sul telefono (l\'app riaperta lo sa)');
  eq(env.diari.map(d => d.e), ['cloud giù'], 'nel diario, una volta');
  F.cloudSegnaGiu(null, null, 'brano');
  eq(env.diari.length, 1, 'già giù: niente voci in più');
  env.Date.now = () => FINO * 1000 + 1;
  eq([F.cloudGiu(), F.dalCloud(env.TT('rs1'))], [false, true], 'passata l\'ora, il cloud si riprova');
  const segna = (r, j) => { const e = ambiente(); carica(src, e).cloudSegnaGiu(r, j, 'prova'); return Math.round((e.CLOUD.giu - ORA) / 1000); };
  eq(segna({status:503, headers:{get:k => (k === 'Retry-After' ? '7200' : null)}}, null), 7200, 'senza pausa_fino: Retry-After');
  eq(segna({status:500, headers:{get:() => null}}, null), 300, 'errore senza ora: 5 minuti');
  eq(segna(null, null), 60, 'niente rete: 1 minuto');
  eq(segna({status:503, headers:{get:() => '3'}}, null), 30, 'almeno 30 s');
  eq(segna({status:503, headers:{get:() => null}}, {pausa_fino:ORA / 1000 + 9 * 86400}), 86400, 'al più un giorno');
  fatte.push('cloud giù');

  /* ---------- perché un brano non arriva: il cloud (07/12/2026) o il Mac ---------- */
  const perche = (risposta, url, o) => {
    const e = ambiente(o); e.risposte[(url || C + 'file/s1').split('?')[0]] = risposta;
    const G = carica(src, e), r = G.streamWhy(e.TT('rs1'), url || C + 'file/s1?g=G.1');
    return [r, Math.round(((e.CLOUD.giu || 0) - ORA) / 1000), e.CLOUDSET.has('s1'), e.CLOUD.preso];
  };
  eq(perche({__status:503, __h:{'Retry-After':'5400'}}).slice(0, 3), ['cloud', 5400, true], 'cloud 503 (limiti del giorno): giù fino a Retry-After');
  eq(perche({__status:500}).slice(0, 2), ['cloud', 300], 'cloud in errore: giù 5 minuti');
  eq(perche({__rete:true}).slice(0, 2), ['cloud', 60], 'cloud senza rete: giù 1 minuto');
  eq(perche({__status:404}).slice(0, 3), ['cloud', -ORA / 1000, false], 'brano non più nel cloud: tolto solo lui (il cloud resta su)');
  eq(perche({__status:401}), ['cloud', 300, true, 0], 'gettone rifiutato: giù e gettone nuovo dal Mac appena c\'è');
  eq(perche({}).slice(0, 2), ['ok', -ORA / 1000], 'cloud che lo dà: il file c\'è');
  eq(perche({__status:404}, 'api/musica/file/s1', {SRV:true})[0], 'disk', 'dal Mac, 404: disco scollegato, come prima');
  eq(perche({__rete:true}, 'api/musica/file/s1', {SRV:true}).slice(0, 2), ['mac', -ORA / 1000], 'dal Mac, niente risposta: il Mac, e il cloud non c\'entra');
  fatte.push('perché non arriva');

  /* ---------- il Mac che non risponde (SRVKO): il brano del cloud non lo aspetta (07/12/2026) ---------- */
  env = ambiente({SRV:true, SRVKO:ORA - 1000}); F = carica(src, env);
  eq([F.fileUrl(env.TT('rs1')), F.fileUrl(env.TT('rs2'))], [C + 'file/s1?g=G.1', 'api/musica/file/s2'], 'Mac che tace: dal cloud se c\'è, se no dal Mac');
  eq([F.canPlay('rs1'), F.canPlay('rs2')], [true, true], 'il Mac resta collegato (SRV) finché non tace da 30 s');
  env.curId = 'rs1';
  eq(F.serveIlMac(), false, 'la guardia non aspetta il Mac per un brano che è nel cloud');
  env = ambiente({SRV:true, SRVKO:ORA - 1000, srvWait:true}); F = carica(src, env);
  eq(F.fileUrl(env.TT('rs1')), 'api/musica/file/s1', 'durante il primo collegamento: dal Mac');
  fatte.push('Mac che tace');

  /* ---------- l'elenco dal cloud giù: segnato, e nessuna richiesta finché non torna ---------- */
  env = ambiente(); env.CLOUD.letto = ORA - 11 * 60000;
  env.risposte[C + 'disponibili'] = {__status:503, __h:{'Retry-After':'60'}, __json:{errore:'in pausa', pausa_fino:FINO}};
  F = carica(src, env); F.cloudAggiorna();
  eq([env.CLOUD.giu, env.CLOUDSET.has('s1')], [FINO * 1000, true], 'elenco 503: giù fino a pausa_fino, l\'elenco di prima resta');
  F.cloudAggiorna();
  eq(env.chiamate.length, 1, 'giù: niente altre richieste al cloud');
  env.Date.now = () => FINO * 1000 + 11 * 60000; env.risposte[C + 'disponibili'] = {brani:['s1', 's2']};
  F.cloudAggiorna();
  eq([env.chiamate.length, env.CLOUD.giu, env.CLOUDSET.has('s2')], [2, 0, true], 'passata l\'ora: elenco nuovo e il cloud di nuovo su');
  env = ambiente(); env.CLOUD.letto = ORA - 11 * 60000; env.risposte[C + 'disponibili'] = {__rete:true};
  F = carica(src, env); F.cloudAggiorna();
  eq(Math.round((env.CLOUD.giu - ORA) / 1000), 60, 'elenco senza rete: giù 1 minuto');
  fatte.push('elenco dal cloud giù');

  /* ---------- il diario nel cloud con il Mac spento (07/12/2026): chi mantiene Atlante lo legge anche così ---------- */
  const diarioEnv = o => {
    const e = ambiente(o), inviati = [], beacon = [];
    let ora = ORA;
    Object.assign(e, {DIARIO:[{q:'12-07T20:00:00', e:'avvio'}], DEV:{nome:'iPhone'}, au:{paused:false, currentTime:61.4, ended:false},
      suonaVoluta:ORA - 5000, pausaVoluta:0, document:{hidden:true}, PONTE:{paused:false}, INTERR:{da:0}, inviati, beacon, risposta:{status:200},
      navigator:{sendBeacon:(u, b) => { beacon.push([u, b]); return true; }}, Blob:function (p, o2) { this.testo = p.join(''); this.tipo = o2.type; },
      avanti:ms => { ora += ms; }});
    e.Date.now = () => ora;
    // una risposta che arriva subito (le promesse qui non girano da sole)
    e.fetchT = (u, opt) => { inviati.push([u, opt]); const r = Object.assign({headers:{get:() => null}}, e.risposta); return {then(ok) { ok(r); return {catch() {}}; }}; };
    return {e, G:carica(src, e)};
  };
  let D = diarioEnv();
  D.G.diarioCloud();
  eq(D.e.inviati.length, 1, 'Mac spento: il diario va al cloud');
  const [u0, o0] = D.e.inviati[0], c0 = JSON.parse(o0.body);
  eq([u0, o0.method, o0.headers['Content-Type'], o0.keepalive], [C + 'diario?g=G.1', 'POST', 'text/plain;charset=UTF-8', true], 'POST al cloud, testo semplice (niente richiesta preliminare)');
  eq([c0.dev, c0.voci.map(v => v.e), c0.stato.suona, c0.stato.voluta, c0.stato.t, c0.stato.ponte, c0.stato.mac], ['iPhone', ['avvio'], true, true, 61, true, false], 'le voci e lo stato del dispositivo');
  D.G.diarioCloud();
  eq(D.e.inviati.length, 1, 'niente di nuovo: niente invio');
  D.e.DIARIO.push({q:'12-07T20:01:00', e:'pagina', nascosta:true});
  D.e.avanti(60000); D.G.diarioCloud();
  eq(D.e.inviati.length, 1, 'una voce nuova dopo un minuto: aspetta');
  D.e.avanti(61000); D.G.diarioCloud();
  eq([D.e.inviati.length, JSON.parse(D.e.inviati[1][1].body).voci.length], [2, 2], 'passati 2 minuti: inviata');
  D.e.DIARIO.push({q:'12-07T20:02:00', e:'ponte: suona'});
  D.G.diarioCloud(true);
  eq([D.e.inviati.length, D.e.beacon.length, D.e.beacon[0] && D.e.beacon[0][0], D.e.beacon[0] && D.e.beacon[0][1].tipo], [2, 1, C + 'diario?g=G.1', 'text/plain;charset=UTF-8'],
    'uscendo dall\'app: subito, con sendBeacon (parte anche se iOS sospende la pagina)');
  D = diarioEnv({SRV:true}); D.G.diarioCloud(true);
  eq(D.e.inviati.length + D.e.beacon.length, 0, 'Mac collegato: il diario va al Mac, non al cloud');
  D = diarioEnv({SRV:true, SRVKO:ORA - 1000}); D.G.diarioCloud();
  eq(D.e.inviati.length, 1, 'Mac che non risponde: al cloud');
  D = diarioEnv(); D.e.CLOUD.giu = ORA + 60000; D.G.diarioCloud();
  eq(D.e.inviati.length, 0, 'cloud giù: niente invio');
  D = diarioEnv(); D.e.risposta = {status:503, headers:{get:k => (k === 'Retry-After' ? '900' : null)}}; D.G.diarioCloud();
  eq(Math.round((D.e.CLOUD.giu - ORA) / 1000), 900, 'il cloud risponde 503: segnato giù (anche per la musica)');
  D = diarioEnv(); D.e.DEV = undefined; D.G.diarioCloud();   // durante l'avvio, prima che tutto sia definito: nessun errore
  fatte.push('diario nel cloud');
}
