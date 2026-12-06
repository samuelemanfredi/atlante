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
//   senza Mac solo l'elenco, dal cloud.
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
  const nomi = ['cloudPronto', 'dalCloud', 'fileUrl', 'cloudAggiorna', 'serveIlMac'];
  const codice = [riga(src, 'const canPlay = ')].concat(nomi.map(n => sincrona(estrai(src, n)))).join('\n');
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
    SRV:false, srvWait:false, API:'api/musica/', saved:new Set(),
    CLOUD:{url:'https://cycling.esempio/atlante-cloud/', g:'G.1', scade:ORA / 1000 + 86400 * 200, preso:ORA - 3600000, disp:['s1'], letto:ORA - 3600000},
    CLOUDSET:new Set(['s1']), cloudOra:false, salvati, chiamate,
    Date:{now:() => ORA}, TT:id => T.get(id), sulTel:id => env.saved.has(id),
    au:{ended:false}, S:{queue:['rs1', 'rs2'], qi:0}, curId:'rs1',
    ls:{get:(k, d) => (k in salvati ? salvati[k] : d), set:(k, v) => { salvati[k] = JSON.parse(JSON.stringify(v)); }},
    risposte:{},
    fetchT:(url, opt, ms) => { chiamate.push(url); const r = env.risposte[url.split('?')[0]]; return r ? {ok:true, json:() => r} : {ok:false, json:() => null}; },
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
  fatte.push('aggiornamento');
}
