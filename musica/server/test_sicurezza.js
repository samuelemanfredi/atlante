// Prove di sicurezza dell'app (musica/app/*.js) e dei moduli (musica/x/) con JavaScriptCore, che c'è su ogni Mac:
//
//     osascript -l JavaScript test_sicurezza.js ..          (la cartella musica: l'app in app/, i moduli in x/)
//
// Le funzioni si prendono dai file così come sono e si provano con un ambiente finto:
// - nomi e titoli che arrivano da fuori (altri dispositivi, moduli, feed) non diventano HTML («Riproduci su», le schede);
// - le copertine (A.lib.copertina, cop, mosaico, il brano di un altro dispositivo, i feed dei podcast, i libri EPUB) solo
//   http, https e blob:, sempre protette; i podcast salvati da una versione di prima si ripuliscono, e AX.player
//   (x/kit.js) lo controlla per tutti;
// - un link da fuori non fa partire da solo una chiamata (x/chiamate.html ?chiama=: chiama da sola solo la cornice
//   dell'app, con il suo gettone usa e getta) né uno scaricamento (x/video.html: il link resta scritto, serve un tocco);
//   l'indirizzo dell'app non porta queste richieste e apre solo i moduli che questo dispositivo vede;
// - gli allegati della chat: immagini solo raster (mai SVG), video e audio con tipi conosciuti, il resto come file;
// - numeri, id e testi che arrivano dal Mac (inviti, gestione, controllo, strumenti, playlist del Mac e di Atlante)
//   non diventano HTML, e i link solo http e https; il controllo remoto solo verso Atlante Accessi (https, porta 8443).
// Le prove dell'app intera (test_app.js) rifanno lo stesso con la pagina vera: queste guardano ogni pezzo da vicino.
// Scrive «OK …» o «PROVA FALLITA: …» (test_extra.py lo controlla).
ObjC.import('Foundation');

function run(argv) {
  const fatte = [], errori = [];
  try {
    // la cartella musica (prima si passava la pagina, …/index.html: vale ancora la sua cartella)
    let dir = argv[0] || '..';
    if (/\.html$/.test(dir)) dir = dir.replace(/\/?[^\/]*$/, '') || '.';
    const x = argv[1] || dir + '/x', letti = {};
    const app = n => letti[n] || (letti[n] = leggi(dir + '/app/' + n));
    prove(app, p => leggi(x + '/' + p), fatte, errori);
  } catch (e) {
    errori.push((e && e.message) || String(e));
  }
  if (errori.length) return 'PROVA FALLITA: ' + errori.join(' ‖ ') + (fatte.length ? ' (riuscite: ' + fatte.join(', ') + ')' : '');
  return 'OK ' + fatte.length + ' prove: ' + fatte.join(', ');
}

function leggi(p) {
  const s = $.NSString.stringWithContentsOfFileEncodingError(p, $.NSUTF8StringEncoding, null);
  if (!s || s.isNil()) throw new Error('non trovo ' + p);
  return s.js;
}

/* ---------- estrazione delle funzioni dai file ----------
   Qui anche le funzioni rientrate (dentro un blocco dei moduli) e quelle chiamate subito, «(async function avvio() {…})()» */
function trova(src, nome) {
  return new RegExp('\\n[ \\t]*\\(?(async )?function ' + nome + '\\(').exec(src);
}
function estrai(src, nome) {
  const m = trova(src, nome);
  if (!m) throw new Error('nella pagina manca la funzione ' + nome);
  const i = m.index + m[0].indexOf(m[1] ? 'async' : 'function');
  return src.slice(i, chiusa(src, src.indexOf('{', src.indexOf(')', i))) + 1);
}
// istruzione che comincia con `inizio` (es. «pages.classifica = function», «$('x').onchange =») fino alla sua graffa chiusa
function blocco(src, inizio) {
  const m = new RegExp('\\n[ \\t]*' + inizio.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).exec(src);
  if (!m) throw new Error('nella pagina manca «' + inizio + '…»');
  const i = m.index + m[0].length - inizio.length, k = chiusa(src, src.indexOf('{', i + inizio.length));
  return src.slice(i, k + 1) + ';';
}
// in k comincia una stringa, un commento o un'espressione regolare (/…/ dopo «(», «=», «,», «return»…)? dove finisce;
// se no -1. Serve a contare le parentesi senza farsi ingannare da quelle scritte dentro
function salta(src, k) {
  const ch = src[k];
  if (ch === '"' || ch === "'" || ch === '`') { k++; while (k < src.length && src[k] !== ch) { if (src[k] === '\\') k++; k++; } return k; }
  if (ch !== '/') return -1;
  if (src[k + 1] === '/') { while (k < src.length && src[k] !== '\n') k++; return k; }
  if (src[k + 1] === '*') return src.indexOf('*/', k + 2) + 1;
  let j = k - 1;
  while (j >= 0 && /\s/.test(src[j])) j--;
  if (j >= 0 && !/[(,=:[!&|?{};+\-*%<>~^]/.test(src[j]) && !/\b(return|typeof|case)$/.test(src.slice(Math.max(0, j - 6), j + 1))) return -1;   // una divisione
  let classe = false;
  for (k++; k < src.length && src[k] !== '\n'; k++) {
    if (src[k] === '\\') { k++; continue; }
    if (src[k] === '[') classe = true;
    else if (src[k] === ']') classe = false;
    else if (src[k] === '/' && !classe) return k;
  }
  return k;
}
// la parentesi che chiude quella in k: «(» → «)», «{» → «}»
function chiusaDi(src, k, apre, chiude) {
  let d = 0;
  for (; k < src.length; k++) {
    const f = salta(src, k);
    if (f >= 0) { k = f; continue; }
    if (src[k] === apre) d++;
    else if (src[k] === chiude && !--d) break;
  }
  return k;
}
const chiusaTonda = (src, k) => chiusaDi(src, k, '(', ')');
const chiusa = (src, k) => chiusaDi(src, k, '{', '}');
// JavaScriptCore qui non fa girare le promesse da solo: le funzioni «async» diventano sincrone (via «await»), e le finte
// rispondono subito
function sincrona(f) { return f.replace(/^async function/, 'function').replace(/\bawait /g, ''); }
function riga(src, inizio) {
  const m = new RegExp('\\n[ \\t]*' + inizio.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).exec(src);
  if (!m) throw new Error('nella pagina manca la riga «' + inizio + '…»');
  const i = m.index + 1;
  return src.slice(i, src.indexOf('\n', i));
}
const c_e = (src, inizio) => new RegExp('\\n[ \\t]*' + inizio.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(src);
// righe (costanti) e funzioni; quelle in `forse` solo se la pagina le ha (aiutanti nuovi). forse.esporta: costanti
// (delle righe) da restituire insieme alle funzioni
function carica(src, nomi, righe, env, forse) {
  forse = forse || {};
  const r = righe.concat((forse.righe || []).filter(x => c_e(src, x)));
  const n = nomi.concat((forse.nomi || []).filter(x => trova(src, x)));
  const codice = r.map(x => riga(src, x)).join('\n') + '\n' + n.map(x => sincrona(estrai(src, x))).join('\n');
  const f = new Function('env', 'with (env) { return (function () {\n' + codice + '\nreturn {' + n.concat(forse.esporta || []).join(',') + '};\n})(); }');
  return f(env);
}
// codice qualsiasi (un blocco, più righe) fatto girare con l'ambiente finto
function esegui(codice, env) { return new Function('env', 'with (env) {\n' + codice + '\n}')(env); }
// le prime n righe da quella che comincia con `inizio` (costanti scritte su più righe)
function righe(src, inizio, n) {
  const r = riga(src, inizio), i = src.indexOf(r);
  return src.slice(i).split('\n').slice(0, n).join('\n');
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

// URL minimo (JavaScriptCore non ce l'ha): assoluti, «//host/…», «/percorso», relativi con «./» e «../»; href, host
function URLfinto(u, base) {
  u = String(u).replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  const sch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(u);
  let href;
  if (sch) href = sch[1].toLowerCase() + u.slice(sch[1].length);
  else {
    if (base === undefined || base === null) throw new TypeError('URL non valido: ' + u);
    const b = new URLfinto(base).href, m = /^([a-z][a-z0-9+.-]*:)(\/\/[^\/?#]*)?([^?#]*)/.exec(b);
    if (u.slice(0, 2) === '//') href = m[1] + u;
    else if (u[0] === '/') href = m[1] + (m[2] || '') + punti(u);
    else href = m[1] + (m[2] || '') + punti(m[3].replace(/[^\/]*$/, '') + u);
  }
  const h = /^[a-z][a-z0-9+.-]*:\/\/([^\/?#]*)/.exec(href);
  this.href = href; this.protocol = href.slice(0, href.indexOf(':') + 1); this.host = h ? h[1] : '';
}
function punti(p) {   // via «.» e «..» dal percorso (non dalla query)
  const i = p.search(/[?#]/), percorso = i < 0 ? p : p.slice(0, i), resto = i < 0 ? '' : p.slice(i), out = [];
  const pezzi = percorso.split('/');
  pezzi.forEach((x, k) => {
    if (x === '..') { if (out.length > 1) out.pop(); } else if (x !== '.') out.push(x);
    if ((x === '..' || x === '.') && k === pezzi.length - 1) out.push('');
  });
  return out.join('/') + resto;
}

// URLSearchParams minimo (JavaScriptCore non ce l'ha): get, has, delete, toString
function Parametri(s) {
  this.v = String(s || '').replace(/^\?/, '').split('&').filter(Boolean).map(p => {
    const i = p.indexOf('='), d = x => decodeURIComponent(x.replace(/\+/g, ' '));
    return i < 0 ? [d(p), ''] : [d(p.slice(0, i)), d(p.slice(i + 1))];
  });
}
Parametri.prototype.get = function (k) { const x = this.v.find(p => p[0] === k); return x ? x[1] : null; };
Parametri.prototype.has = function (k) { return this.v.some(p => p[0] === k); };
Parametri.prototype.delete = function (k) { this.v = this.v.filter(p => p[0] !== k); };
Parametri.prototype.toString = function () { return this.v.map(p => encodeURIComponent(p[0]) + '=' + encodeURIComponent(p[1])).join('&'); };

function prove(app, modulo, fatte, errori) {
  // ogni gruppo di prove va avanti da solo: un errore non nasconde gli altri
  const gruppo = f => { try { f(); } catch (e) { errori.push((e && e.message) || String(e)); } };
  const eq = (a, b, m) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error(m + ': ' + x + ' invece di ' + y); };
  const vero = (c, m) => { if (!c) throw new Error(m); };
  // HTML scritto da fuori che non deve mai diventare un elemento (né un attributo nuovo)
  const pulito = (h, m) => {
    for (const x of ['<img src=x', '<svg', '<script', '<i>tel', '" onerror=', '" onload=', 'javascript:', '<b>di</b>'])
      vero(h.indexOf(x) < 0, m + ': nel codice HTML c\'è «' + x + '» → ' + h.slice(0, 400));
  };

  // la protezione vera dell'app (A.esc in app/base.js), non una copia
  const escApp = esegui(riga(app('base.js'), 'A.esc =').replace(/^A\.esc =/, 'return'), {});
  eq(escApp('<a href="x">\'&'), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;', 'A.esc: non protegge più tutto');

  /* ---------- «Riproduci su» e le schede (app/ui.js): titoli e nomi degli altri dispositivi ---------- */
  gruppo(() => {
    const ui = app('ui.js'), el = {innerHTML:''};
    const ALTRO = {id:'x1', nome:'<i>tel</i>', tipo:'pc', stato:{suona:true, brano:{titolo:'<svg onload=alert(2)>', artista:'<script>x</script>', copertina:'javascript:alert(3)'}}};
    const env = {SH:{n:0, az:[], ok:null}, $:() => el, esc:escApp, ic:() => '', apriScheda() {}, toast() {}, apriLettore() {}, RC:() => false,
      M:() => ({stato:() => ({id:'r1'})}),
      A:{rc:{elenco() {}, dispositivi:() => [ALTRO], id:() => null}, dispositivo:{DEV:{tipo:'iphone', nome:'iPhone <b>di</b> Anna'}},
        lib:{brano:() => ({id:'r1', title:'<img src=x onerror=alert(1)>', remote:true})}}};
    const F = carica(ui, ['scheda', 'menuDispositivi', 'menuUnDispositivo'], ['const nomeTipo ='], env);
    F.menuDispositivi();
    vero(el.innerHTML.indexOf('Riproduci su') >= 0, '«Riproduci su»: la scheda non si apre');
    pulito(el.innerHTML, '«Riproduci su»: titolo o nome di un altro dispositivo non protetto');
    vero(el.innerHTML.indexOf('&lt;img src=x onerror=alert(1)&gt;') >= 0, '«Riproduci su»: il brano in ascolto qui non si vede (protetto)');
    vero(el.innerHTML.indexOf('iPhone &lt;b&gt;di&lt;/b&gt; Anna') >= 0, '«Riproduci su»: il nome di questo dispositivo non si vede (protetto)');
    vero(el.innerHTML.indexOf('&lt;i&gt;tel&lt;/i&gt;') >= 0 && el.innerHTML.indexOf('&lt;svg onload=alert(2)&gt;') >= 0,
      '«Riproduci su»: l\'altro dispositivo e il suo brano non si vedono (protetti)');
    F.menuUnDispositivo(ALTRO);
    pulito(el.innerHTML, '«Riproduci su»: la scheda dell\'altro dispositivo non è protetta');
    vero(el.innerHTML.indexOf('Comanda &lt;i&gt;tel&lt;/i&gt;') >= 0, '«Riproduci su»: la scheda dell\'altro dispositivo non si vede ' + el.innerHTML.slice(0, 300));
    fatte.push('riproduci su');
  });

  /* ---------- copertine (app/libreria.js, app/ui.js): solo http, https e blob:, sempre protette ---------- */
  gruppo(() => {
    const lib = app('libreria.js'), ui = app('ui.js');
    const A = {mac:{su:true, attesa:false}, cloudPronto:() => false, API:'api/musica/', archivio:{prendi:() => new Promise(() => { })}};
    const L = carica(lib, ['copertina', 'esterno'], ['const sicura =', 'const latoMac ='],
      {A, COV:new Map([['k1', 'blob:https://mac.esempio/1']]), covAttesa:new Set(), EXT:new Map(), URL:{}});
    const c = (cover, lato, ext) => L.copertina({cover, ext}, lato);
    eq(c('u:javascript:alert(1)'), '', 'copertina: javascript: da un modulo o da un altro dispositivo');
    eq(c('u: JavaScript:alert(1)'), '', 'copertina: javascript: con uno spazio davanti');
    eq(c('u:data:text/html,<script>alert(1)</script>'), '', 'copertina: data:text/html');
    eq(c('u:vbscript:x'), '', 'copertina: un altro schema');
    eq(c('u:https://x.esempio/a.jpg" onerror="alert(1)'), '', 'copertina: virgolette nell\'indirizzo');
    eq(c('u:https://i.ytimg.com/vi/abc/hq.jpg'), 'https://i.ytimg.com/vi/abc/hq.jpg', 'copertina: https');
    eq(c('u:http://esempio.it/c.jpg'), 'http://esempio.it/c.jpg', 'copertina: http');
    eq(c('u:blob:https://mac.esempio/123'), 'blob:https://mac.esempio/123', 'copertina: blob:');
    eq(c('javascript:alert(1)', 0, true), '', 'copertina: javascript: di un brano di passaggio');
    eq(c('https://x.esempio/c.jpg"><script>alert(1)</script>', 0, true), '', 'copertina: https con dentro del codice');
    eq(c('k1'), 'blob:https://mac.esempio/1', 'copertina: salvata qui');
    eq(c('s:a b.jpg', 640), 'api/musica/copertina/a%20b.jpg?lato=640', 'copertina del Mac, ridotta');
    eq(c('s:a.jpg', 100), 'api/musica/copertina/a.jpg?lato=160', 'copertina del Mac: lato piccolo');
    eq(c('s:../x"y.jpg', 320), 'api/musica/copertina/..%2Fx%22y.jpg?lato=320', 'copertina del Mac: nome strano');
    // i brani di passaggio dei moduli (podcast, audiolibri, video): indirizzo e copertina solo web
    eq(L.esterno({id:'p1', url:'javascript:alert(1)'}), null, 'brano di passaggio: indirizzo javascript:');
    eq(L.esterno({id:'p1', url:'data:audio/mpeg;base64,AAAA'}), null, 'brano di passaggio: indirizzo data:');
    // l'ascolto dal cloud con il Mac spento (condivisi.js): un file in memoria, blob: di questa pagina
    const e0 = L.esterno({id:'yt:CanzoneUno1', url:'blob:https://mac.esempio/7', title:'Ascolto'});
    vero(e0 && e0.id === 'x:yt:CanzoneUno1' && e0.url === 'blob:https://mac.esempio/7', 'brano di passaggio: indirizzo blob: ' + JSON.stringify(e0));
    eq(L.esterno({id:'p1', url:' blob:https://mac.esempio/7'}), null, 'brano di passaggio: indirizzo che non comincia con blob:');
    const e1 = L.esterno({id:'p1', url:'https://feed.esempio/e.mp3', cover:'javascript:alert(1)'});
    vero(e1 && e1.id === 'x:p1' && e1.cover === null, 'brano di passaggio: copertina javascript: ' + JSON.stringify(e1));
    eq(L.esterno({id:'p2', url:'https://feed.esempio/e.mp3', cover:'data:image/svg+xml,<svg onload=alert(1)>'}).cover, null, 'brano di passaggio: copertina data:');
    eq(L.copertina(L.esterno({id:'p3', url:'https://feed.esempio/e.mp3', cover:'https://x.esempio/c.jpg" onerror="alert(1)'})), '', 'brano di passaggio: copertina con le virgolette');
    eq(L.copertina(L.esterno({id:'p4', url:'https://feed.esempio/e.mp3', cover:'https://x.esempio/c.jpg'})), 'https://x.esempio/c.jpg', 'brano di passaggio: copertina https');

    // l'interfaccia protegge di nuovo quello che scrive nella pagina, anche una copertina sfuggita ai controlli
    const U = carica(ui, ['cop', 'copDa', 'mosaico'], ['const copUrl ='], {A:{lib:{copertina:t => t.u}}, esc:escApp, ic:() => ''});
    const a1 = U.cop({u:'https://x.esempio/a.jpg" onerror="alert(1)'});
    pulito(a1, 'cop: virgolette nella copertina');
    vero(a1.indexOf('<img') >= 0 && a1.indexOf('&quot;') >= 0, 'cop: la copertina non si vede più ' + a1);
    pulito(U.copDa('https://x.esempio/a.jpg"><script>alert(1)</script>'), 'copDa: copertina non protetta');
    pulito(U.mosaico(['1', '2"><script>alert(1)</script>', '3" onerror="alert(1)', '4"><svg onload=alert(1)>', '5'].map(n => ({u:'https://x.esempio/' + n + '.jpg'}))),
      'mosaico: copertina non protetta');
    // e con le copertine vere
    const R = carica(ui, ['cop', 'mosaico'], ['const copUrl ='], {A:{lib:{copertina:L.copertina}}, esc:escApp, ic:() => ''});
    vero(R.cop({cover:'u:javascript:alert(1)'}).indexOf('<img') < 0, 'cop: copertina javascript: mostrata');
    pulito(R.mosaico(['u:https://x.esempio/1.jpg', 'u:https://x.esempio/2.jpg"><script>alert(1)</script>', 'u:javascript:alert(1)', 's:abc.jpg'].map(cover => ({cover}))),
      'mosaico: copertina non protetta');
    // il brano di un altro dispositivo («Riproduci su»): la copertina la manda lui
    const rc = copertina => carica(ui, ['inOnda'], [], {RC:() => true,
      A:{rc:{stato:() => ({suona:true, brano:{titolo:'t', copertina}}), tempo:() => 0, nome:() => 'Altro'}}}).inOnda().cop;
    eq(rc('javascript:alert(1)'), '', 'lettore: copertina javascript: di un altro dispositivo');
    eq(rc('data:image/png;base64,AAAA'), '', 'lettore: copertina data: di un altro dispositivo');
    eq(rc('https://x.esempio/c.jpg" onerror="alert(1)'), '', 'lettore: copertina con le virgolette di un altro dispositivo');
    eq(rc('https://x.esempio/c.jpg'), 'https://x.esempio/c.jpg', 'lettore: copertina https di un altro dispositivo');
    eq(rc(undefined), '', 'lettore: altro dispositivo senza copertina');
    fatte.push('copertine');
  });

  /* ---------- podcast: copertine dai feed e da Apple ---------- */
  gruppo(() => {
    const pod = modulo('podcast.html');
    vero(c_e(pod, 'const copertinaSicura ='), 'podcast.html: manca copertinaSicura (le copertine dei feed passano com\'erano)');
    const g = esegui(riga(pod, 'const copertinaSicura =') + '\nreturn copertinaSicura;', {URL:URLfinto});
    eq(g('javascript:alert(1)'), '', 'podcast: copertina javascript: dal feed');
    eq(g('data:image/svg+xml,<svg onload=alert(1)>'), '', 'podcast: copertina data: dal feed');
    eq(g(' https://feed.esempio/c.jpg '), 'https://feed.esempio/c.jpg', 'podcast: copertina https');
    eq(g(null), '', 'podcast: copertina mancante');
    // indirizzi relativi del feed: letti dall'indirizzo del feed, poi lo schema
    const feed = 'https://feed.esempio/podcast/rss.xml';
    eq(g('//cdn.esempio/c.jpg', feed), 'https://cdn.esempio/c.jpg', 'podcast: copertina «//cdn…» del feed');
    eq(g('img/c.jpg', feed), 'https://feed.esempio/podcast/img/c.jpg', 'podcast: copertina relativa del feed');
    eq(g('/c.jpg', feed), 'https://feed.esempio/c.jpg', 'podcast: copertina «/…» del feed');
    eq(g('javascript:alert(1)', feed), '', 'podcast: copertina javascript: con l\'indirizzo del feed');
    eq(g('//cdn.esempio/c.jpg'), '', 'podcast: copertina relativa senza feed');
    eq(g('https://cdn.esempio/c.jpg', 'non un indirizzo'), 'https://cdn.esempio/c.jpg', 'podcast: copertina https con un feed strano');
    const pf = estrai(pod, 'parseFeed'), di = riga(pod, 'const daItunes =');
    const cop = (pf + '\n' + di).match(/\bcover:[^,}]*/g) || [];
    vero(cop.length >= 3 && cop.every(c => c.indexOf('copertinaSicura(') >= 0), 'podcast: copertine del feed non controllate: ' + cop.join(' | '));
    // nel feed ogni copertina si legge dall'indirizzo del feed
    const chiamate = [];
    for (let i = pf.indexOf('copertinaSicura('); i >= 0; i = pf.indexOf('copertinaSicura(', i + 1)) chiamate.push(pf.slice(i, chiusaTonda(pf, i + 15) + 1));
    vero(chiamate.length >= 2 && chiamate.every(c => /, feed\)$/.test(c)), 'podcast: copertine del feed non lette dal suo indirizzo: ' + chiamate.join(' | '));
    fatte.push('podcast');
  });

  /* ---------- podcast salvati da una versione di prima: ripuliti quando si rileggono (x/podcast.html) ---------- */
  gruppo(() => {
    const pod = modulo('podcast.html');
    const F = carica(pod, ['pulisciSalvato'], ['const copertinaSicura ='], {URL:URLfinto});
    const ep = F.pulisciSalvato({feed:'https://feed.esempio/p/rss', agg:1, info:{titolo:'P', cover:'javascript:alert(1)'},
      lista:[{id:'e1', url:'javascript:alert(2)', cover:'data:image/svg+xml,<svg onload=alert(3)>'}, {id:'e2', url:' https://feed.esempio/e2.mp3 ', cover:'//cdn.esempio/e2.jpg'}]});
    eq(ep.info.cover, '', 'podcast salvati: copertina javascript: del podcast');
    eq(ep.lista.map(e => [e.url, e.cover]), [['', ''], ['https://feed.esempio/e2.mp3', 'https://cdn.esempio/e2.jpg']], 'podcast salvati: episodi');
    eq(ep.info.titolo, 'P', 'podcast salvati: il resto non cambia');
    const st = F.pulisciSalvato({id:'e3', feed:'https://feed.esempio/p/rss', t:12, pod:{titolo:'P', cover:'vbscript:x'}, ep:{titolo:'E', url:'https://feed.esempio/e3.mp3', cover:'img/e3.jpg'}});
    eq([st.pod.cover, st.ep.cover, st.ep.url, st.t], ['', 'https://feed.esempio/p/img/e3.jpg', 'https://feed.esempio/e3.mp3', 12], 'podcast salvati: «Continua ad ascoltare»');
    eq(F.pulisciSalvato({feed:'https://feed.esempio/p/rss', cover:'https://x.esempio/c.jpg'}).cover, 'https://x.esempio/c.jpg', 'podcast salvati: iscrizione con copertina https');
    eq(F.pulisciSalvato(undefined), undefined, 'podcast salvati: niente in archivio');
    // tutto quello che si rilegge dall'archivio (iscrizioni, episodi, «Continua», scaricati) passa di lì
    vero(/\n\s*get: \(s, k\) => run\([^\n]*pulisciSalvato\(/.test(pod) && /\n\s*all: s => run\([^\n]*pulisciSalvato\(/.test(pod), 'podcast: l\'archivio non ripulisce quello che rilegge');
    vero(/S\.top = cache\.list\.map\(p => pulisciSalvato\(p\)\)/.test(pod), 'podcast: la classifica salvata non si ripulisce');
    fatte.push('podcast salvati');
  });

  /* ---------- chiamate: un link non chiama da solo (x/chiamate.html) ---------- */
  gruppo(() => {
    const ch = modulo('chiamate.html');
    const R = (c_e(ch, 'const IN_CORNICE =') ? ['const IN_CORNICE ='] : []).concat(['const CORNICE =']);
    const prova = (q, host, frame, nome) => {
      const fatto = [];
      const env = {Q:new Parametri(q), host, window:{frameElement:frame, parent:frame ? {AM:host} : null},
        AX:{header() {}, api() { return {then() { return {catch() {}}; }}; }}, $:() => ({}), history:{replaceState() {}},
        location:{pathname:'/x/chiamate.html'}, C:{preparando:false, attivo:false}, disegnaRecenti() {}, caricaPersone:() => true,
        ascoltaEntrate() {}, entrata:id => fatto.push('entrata ' + id), chiama:(ids, v) => fatto.push('chiama ' + ids.join(',') + (v ? ' video' : '')),
        avvia:(ids, v) => fatto.push('avvia ' + ids.join(',') + (v ? ' video' : '')), proponi:(ids, v) => fatto.push('proponi ' + ids.join(',') + (v ? ' video' : ''))};
      if (host) host.chiamataFinita = () => fatto.push('finita');
      carica(ch, ['avvio'], R, env, {nomi:['nellaCornice', 'gettoneValido']}).avvio();
      return fatto;
    };
    // l'app finta: il gettone usa e getta che apriChiamata ha messo nell'indirizzo della cornice
    const app_ = g => { let gt = g || ''; return {chiama() {}, gettoneChiamata(x) { const ok = !!gt && x === gt; gt = ''; return ok; }}; };
    // un link mandato da qualcuno, aperto da solo nel browser
    eq(prova('chiama=abc12345&video=1', null, null, 'da solo'), ['proponi abc12345 video'], 'chiamate: link aperto da solo');
    // lo stesso link passato all'app (?x=chiamate&chiama=…&cornice=1): la pagina è nel riquadro dei moduli, non nella cornice
    eq(prova('chiama=abc12345&video=1&cornice=1', app_(), {id:'xf', parentElement:{id:'xp'}}), ['proponi abc12345 video'],
      'chiamate: link passato all\'app con cornice=1 (riquadro dei moduli)');
    // la cornice vera, aperta dall'app (apriChiamata in index.html) con il suo gettone: chiama subito, risponde a chi chiama
    const G = '0123456789abcdef0123456789abcdef', xc = {parentElement:{id:'xc'}};
    eq(prova('chiama=abc12345&video=1&cornice=1&gettone=' + G, app_(G), xc), ['chiama abc12345 video'], 'chiamate: cornice dell\'app');
    eq(prova('entrante=c1&cornice=1&gettone=' + G, app_(G), xc), ['entrata c1'], 'chiamate: chiamata in arrivo nella cornice');
    // nella cornice senza il gettone giusto (o con uno già usato) non chiama: la cornice si chiude
    eq(prova('chiama=abc12345&video=1&cornice=1', app_(G), xc), ['finita'], 'chiamate: cornice senza gettone');
    eq(prova('chiama=abc12345&video=1&cornice=1&gettone=fedcba9876543210fedcba9876543210', app_(G), xc), ['finita'], 'chiamate: cornice con un gettone sbagliato');
    eq(prova('entrante=c1&cornice=1&gettone=' + G, app_(''), xc), ['finita'], 'chiamate: chiamata in arrivo con un gettone che l\'app non ha dato');
    const una = app_(G);
    prova('chiama=abc12345&cornice=1&gettone=' + G, una, xc);
    eq(prova('chiama=abc12345&cornice=1&gettone=' + G, una, xc), ['finita'], 'chiamate: gettone usato due volte');
    fatte.push('chiamate');
  });

  /* ---------- chiamate: il gettone usa e getta dell'app (apriChiamata e AM.gettoneChiamata in app/moduli.js) ---------- */
  gruppo(() => {
    const mod = app('moduli.js');
    let n = 0;
    const xc = {hidden:true, firstChild:{src:''}};
    const env = {CH:{seq:null, aperta:false, musica:false, ctx:null, gettone:'', gira:false}, cornice:() => xc, $:() => xc,
      A:{motore:{stato:() => ({id:null, voluta:false}), pausa() {}, riprendi() {}}, rc:null, diario() {}},
      G:{crypto:{getRandomValues(b) { for (let i = 0; i < b.length; i++) b[i] = (n++ * 37 + 11) & 255; return b; }}}};
    const F = carica(mod, ['apriChiamata', 'chiudiChiamata', 'gettone', 'gettoneValido'], [], env);
    vero(F.apriChiamata('?chiama=abc12345&video=1'), 'apriChiamata: la chiamata non si apre');
    const m = /^x\/chiamate\.html\?chiama=abc12345&video=1&cornice=1&gettone=([0-9a-f]{32})$/.exec(xc.firstChild.src);
    vero(m, 'apriChiamata: nell\'indirizzo della cornice manca il gettone: ' + xc.firstChild.src);
    vero(!xc.hidden, 'apriChiamata: la cornice resta nascosta');
    eq(F.apriChiamata('?chiama=def67890'), false, 'apriChiamata: due chiamate insieme');
    eq(F.gettoneValido('f'.repeat(32)), false, 'gettone sbagliato');
    eq(F.gettoneValido(m[1]), false, 'gettone giusto dopo uno sbagliato (vale una volta sola)');
    F.chiudiChiamata();
    eq([xc.hidden, xc.firstChild.src], [true, 'about:blank'], 'chiudiChiamata: la pagina della chiamata resta aperta (microfono e fotocamera)');
    F.apriChiamata('?entrante=c1');
    const m2 = /^x\/chiamate\.html\?entrante=c1&cornice=1&gettone=([0-9a-f]{32})$/.exec(xc.firstChild.src);
    vero(m2 && m2[1] !== m[1], 'apriChiamata: lo stesso gettone due volte ' + xc.firstChild.src);
    eq(F.gettoneValido(m2[1]), true, 'gettone giusto');
    eq(F.gettoneValido(m2[1]), false, 'gettone usato due volte');
    F.chiudiChiamata();
    eq(F.gettoneValido(m2[1]), false, 'gettone a chiamata chiusa');
    F.apriChiamata('?chiama=abc12345');
    const m3 = /gettone=([0-9a-f]{32})$/.exec(xc.firstChild.src);
    eq([F.gettoneValido(undefined), F.gettoneValido(m3 && m3[1])], [false, false], 'gettone mancante (e dopo, quello giusto)');
    F.chiudiChiamata();
    vero(/\n\s*gettoneChiamata\(g\) \{ return gettoneValido\(g\); \},?\n/.test(mod), 'moduli.js: AM.gettoneChiamata manca');
    fatte.push('gettone delle chiamate');
  });

  /* ---------- video: un link non scarica mai da solo (x/video.html) ---------- */
  gruppo(() => {
    const vid = modulo('video.html');
    // l'app non manda più «subito»: niente partenza automatica rimasta nella pagina
    for (const x of ['partenzaAutomatica', 'avvioAutomatico', "get('subito')"]) vero(vid.indexOf(x) < 0, 'video.html: resta la partenza automatica (' + x + ')');
    // il Comando Rapido «Scarica con Atlante» apre …/x/video.html?url=…: il link si vede scritto e aspetta un tocco
    const campi = {url:{value:''}, addr:{value:''}};
    let pulito_ = false;
    const F = carica(vid, ['linkDaIndirizzo', 'estraiUrl'], ['const urlRe ='], {$:id => campi[id], history:{replaceState() { pulito_ = true; }}, location:{pathname:'/musica/x/video.html'}});
    eq(F.linkDaIndirizzo(new Parametri('url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Dabc&subito=1')), 'https://www.youtube.com/watch?v=abc', 'video: link del Comando Rapido');
    eq([campi.url.value, campi.addr.value], ['https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/watch?v=abc'], 'video: il link non è scritto');
    vero(pulito_, 'video: l\'indirizzo resta (un ricaricamento lo rimanderebbe)');
    eq(F.linkDaIndirizzo(new Parametri('text=Guarda%20https%3A%2F%2Fvm.tiktok.com%2Fabc%2F')), 'https://vm.tiktok.com/abc/', 'video: link nel testo condiviso');
    eq(F.linkDaIndirizzo(new Parametri('')), '', 'video: senza link');
    vero(/const daIndirizzo = linkDaIndirizzo\(qs\)/.test(vid), 'video.html: l\'apertura con ?url= non usa linkDaIndirizzo');
    vero(/\$\('scBase'\)\.textContent = BASE \+ '\?url=';/.test(vid), 'video.html: l\'indirizzo per il Comando Rapido è cambiato');
    fatte.push('video');
  });

  /* ---------- l'indirizzo dell'app (?x=modulo&…) non porta le richieste che partono da sole (app/moduli.js) ---------- */
  gruppo(() => {
    const mod = app('moduli.js');
    const F = carica(mod, ['daIndirizzo'], ['const SOLO_DALL_APP ='], {URLSearchParams:Parametri});
    eq(F.daIndirizzo('?x=video&url=https%3A%2F%2Fx.esempio%2Fv&subito=1&tipo=audio'),
      {k:'video', q:'?url=https%3A%2F%2Fx.esempio%2Fv&tipo=audio'}, 'indirizzo: subito tolto');
    eq(F.daIndirizzo('?x=chiamate&chiama=abc12345&video=1&cornice=1'), {k:'chiamate', q:'?chiama=abc12345&video=1'}, 'indirizzo: cornice tolta');
    eq(F.daIndirizzo('?x=chiamate&chiama=abc12345&cornice=1&gettone=0123456789abcdef0123456789abcdef'), {k:'chiamate', q:'?chiama=abc12345'}, 'indirizzo: gettone tolto');
    eq(F.daIndirizzo('?x=chat&c=d0123'), {k:'chat', q:'?c=d0123'}, 'indirizzo: la chat dalle notifiche');
    eq(F.daIndirizzo('?x=gestione'), {k:'gestione', q:''}, 'indirizzo: senza altro');
    eq(F.daIndirizzo(''), null, 'indirizzo: nessun modulo');
    eq(F.daIndirizzo('?url=https%3A%2F%2Fx.esempio%2Fv&subito=1'), null, 'indirizzo: senza modulo');
    vero(/A\.moduli\.daIndirizzo\(G\.location\.search\)/.test(app('avvio.js')), 'avvio.js: l\'apertura dall\'indirizzo non usa daIndirizzo');
    // e apre solo un modulo che questo dispositivo vede: niente pagine a caso («?x=../…»), niente Gestione per chi è invitato
    const liste = mod.slice(mod.indexOf('\nconst XIDEE ='), mod.indexOf('\n/* ---------- chi è questo dispositivo'));
    vero(liste.length > 500 && liste.indexOf('const XGESTIONE =') > 0, 'moduli.js: non trovo gli elenchi dei moduli');
    const vede = ruolo => esegui(liste + '\n' + estrai(mod, 'visibili') + '\n' + estrai(mod, 'trova') + '\nreturn trova;', {IO:{ruolo}});
    vero(vede('proprietario')('gestione') && vede('proprietario')('video') && vede('invitato')('chat'), 'moduli: i moduli di ognuno non si aprono più');
    eq([vede('invitato')('gestione'), vede('invitato')('auto'), vede('invitato')('remoto'), vede('')('gestione'), vede('casa')('auto')],
      [null, null, null, null, null], 'moduli: un indirizzo apre un modulo che questo dispositivo non vede');
    eq([vede('proprietario')('../index'), vede('proprietario')('x/../../sw'), vede('proprietario')('')], [null, null, null], 'moduli: un indirizzo apre una pagina che non è un modulo');
    vero(/\nfunction apri\(k, q\) \{\n\s*if \(!trova\(k\)\) return false;/.test(mod), 'moduli.js: apri non controlla più il modulo chiesto');
    fatte.push('indirizzo dell\'app');
  });

  /* ---------- chat: allegati, immagini solo raster ---------- */
  gruppo(() => {
    const chat = modulo('chat.html');
    const T = {righe:['const TIPI_ALLEGATO =', 'const ALIAS_ALLEGATO ='], nomi:['mimeAllegato']};
    const F = carica(chat, ['pulisci'], [], {MAX_TESTO:4000, MAX_ALLEGATO:200 * 1024 * 1024}, T);
    const al = mime => ({id:'A'.repeat(22), chiave:'B'.repeat(43), pezzi:1, dimensione:10, mime, nome:'x'});
    eq(F.pulisci({tipo:'foto', allegato:al('image/svg+xml')}).allegato.mime, '', 'chat: foto SVG');
    eq(F.pulisci({tipo:'video', allegato:al('image/svg+xml')}).allegato.mime, '', 'chat: video con tipo SVG');
    eq(F.pulisci({tipo:'foto', allegato:al('image/jpeg')}).allegato.mime, 'image/jpeg', 'chat: foto JPEG');
    eq(F.pulisci({tipo:'foto', allegato:al('image/heic')}).allegato.mime, 'image/heic', 'chat: foto HEIC');
    eq(F.pulisci({tipo:'video', allegato:al('video/mp4')}).allegato.mime, 'video/mp4', 'chat: video');
    eq(F.pulisci({tipo:'vocale', allegato:al('audio/mp4')}).allegato.mime, 'audio/mp4', 'chat: vocale');
    // video e audio solo con i tipi conosciuti: un «…+xml» si aprirebbe come una pagina
    eq(F.pulisci({tipo:'video', allegato:al('video/x+xml')}).allegato.mime, '', 'chat: video con tipo XML');
    eq(F.pulisci({tipo:'audio', allegato:al('audio/svg+xml')}).allegato.mime, '', 'chat: audio con tipo SVG');
    eq(F.pulisci({tipo:'audio', allegato:al('audio/html')}).allegato.mime, '', 'chat: audio con tipo HTML');
    eq(F.pulisci({tipo:'video', allegato:al('video/quicktime')}).allegato.mime, 'video/quicktime', 'chat: video dell\'iPhone');
    eq(F.pulisci({tipo:'audio', allegato:al('audio/mpeg')}).allegato.mime, 'audio/mpeg', 'chat: MP3');
    eq(F.pulisci({tipo:'foto', allegato:al('image/jpg')}).allegato.mime, 'image/jpeg', 'chat: foto image/jpg (altro nome)');
    // un allegato già salvato sul telefono con il tipo SVG (da una versione di prima): il suo blob: non è più un SVG
    let creato = null;
    const blob = t => ({type:t, size:10, slice(a, b, tipo) { return blob(tipo || ''); }});
    const env = {URLS:new Map(), blobDi:a => blob(a.mime), URL:{createObjectURL:b => { creato = b; return 'blob:x'; }}};
    const G = carica(chat, ['urlDi'], [], env, T);
    G.urlDi({id:'s1', mime:'image/svg+xml'});
    vero(creato && creato.type !== 'image/svg+xml', 'chat: blob: di un SVG aperto come SVG (' + (creato && creato.type) + ')');
    G.urlDi({id:'j1', mime:'image/jpeg'});
    eq(creato.type, 'image/jpeg', 'chat: blob: di una foto');
    // senza tipo (un browser lo indovinerebbe, magari HTML): file qualsiasi
    G.urlDi({id:'v1', mime:''});
    eq(creato.type, 'application/octet-stream', 'chat: blob: senza tipo');
    G.urlDi({id:'x1', mime:'video/x+xml'});
    eq(creato.type, 'application/octet-stream', 'chat: blob: di un video con tipo XML');
    G.urlDi({id:'j2', mime:'image/jpg'});
    eq(creato.type, 'image/jpeg', 'chat: blob: di una foto image/jpg');
    fatte.push('allegati della chat');
  });

  /* ---------- chat: foto dalla libreria con altri nomi del tipo, immagini di altri tipi come file (x/chat.html) ---------- */
  gruppo(() => {
    const chat = modulo('chat.html'), T = {righe:['const TIPI_ALLEGATO =', 'const ALIAS_ALLEGATO ='], nomi:['mimeAllegato']};
    // la scelta dalla libreria: niente foto rifiutate
    const mandati = [], avvisi = [], el = {};
    esegui(blocco(chat, "$('sceltaMedia').onchange ="), {$:() => el, mandaFile:(f, t) => mandati.push([f.type, t]), toast:m => avvisi.push(m),
      TIPI_ALLEGATO:esegui(riga(chat, 'const TIPI_ALLEGATO =') + '\nreturn TIPI_ALLEGATO;', {})});
    for (const t of ['image/jpg', 'image/pjpeg', 'image/x-png', 'image/apng', 'image/svg+xml', 'image/x-icon', 'video/mp4']) el.onchange({target:{files:[{type:t}], value:'x'}});
    eq(mandati, [['image/jpg', 'foto'], ['image/pjpeg', 'foto'], ['image/x-png', 'foto'], ['image/apng', 'foto'], ['image/svg+xml', 'foto'], ['image/x-icon', 'foto'], ['video/mp4', 'video']],
      'chat: foto rifiutate dalla scelta (avvisi: ' + avvisi.join(' | ') + ')');
    // mandaFile: il tipo giusto per i nomi diversi, vuoto (file qualsiasi) per quelli che non si mostrano
    const contenuti = [];
    const env = {aperta:'c1', MAX_ALLEGATO:200 * 1024 * 1024, C:{pezzi:() => 1}, anteprimaDi:() => '', durataDi:() => 0, toast() {}, carica() {},
      nuovoMessaggio:(conv, c) => { contenuti.push(c); return {id:'m' + contenuti.length}; }, db:{put() {}}};
    const F = carica(chat, ['mandaFile'], [], env, T);
    const tipo = t => { F.mandaFile({size:10, type:t, name:'f'}, 'foto'); return contenuti[contenuti.length - 1].allegato.mime; };
    eq(['image/jpg', 'image/pjpeg', 'image/x-png', 'image/apng', 'image/png', 'image/heic'].map(tipo), ['image/jpeg', 'image/jpeg', 'image/png', 'image/png', 'image/png', 'image/heic'], 'chat: tipo delle foto mandate');
    eq(['image/svg+xml', 'image/x-icon', 'text/html', ''].map(tipo), ['', '', '', ''], 'chat: immagini di altri tipi mandate come file');
    fatte.push('foto della chat');
  });

  /* ---------- libri: copertine degli EPUB solo raster (x/libri.html) ---------- */
  gruppo(() => {
    const lib = modulo('libri.html');
    const blob = t => ({type:t, size:10, slice(a, b, tipo) { return blob(tipo || ''); }});
    const creati = [];
    const env = {S:{covers:new Map(), urlsHost:new Map()}, URL:{createObjectURL:b => { creati.push(b.type); return 'blob:https://mac.esempio/' + creati.length; }},
      urlHost:b => { creati.push(b.type); return 'blob:https://mac.esempio/h' + creati.length; }, hashN:() => 7};
    const F = carica(lib, ['coverHtml', 'coverPerLettore'], [], env, {righe:['const TIPI_COPERTINA =', 'const tipoCopertina ='], nomi:['copertinaBlob']});
    // un libro importato prima, con la copertina SVG: niente blob: SVG, né qui né nell'app (lettore)
    const svg = {id:'b1', tipo:'testo', titolo:'<img src=x onerror=alert(1)>', autore:'A', cover:blob('image/svg+xml')};
    const h = F.coverHtml(svg, '');
    vero(h.indexOf('<img') < 0 && creati.length === 0, 'libri: copertina SVG mostrata (' + creati.join(',') + ') ' + h);
    pulito(h, 'libri: titolo nella copertina disegnata');
    eq(F.coverPerLettore(svg), '', 'libri: copertina SVG passata al lettore dell\'app');
    eq(creati, [], 'libri: blob: SVG creato');
    vero(F.coverHtml({id:'b2', tipo:'testo', titolo:'T', cover:blob('image/png')}, '').indexOf('src="blob:https://mac.esempio/1"') >= 0, 'libri: la copertina PNG non si vede');
    eq(F.coverPerLettore({id:'b3', tipo:'testo', titolo:'T', cover:blob('image/jpeg')}), 'blob:https://mac.esempio/h2', 'libri: copertina JPEG al lettore');
    eq(creati, ['image/png', 'image/jpeg'], 'libri: tipi dei blob: creati');
    const G = carica(lib, ['copertinaBlob'], ['const TIPI_COPERTINA =', 'const tipoCopertina ='], {}, {esporta:['tipoCopertina']});
    eq(['image/svg+xml', 'image/jpeg', 'image/jpg', 'IMAGE/PNG', 'image/webp', 'image/gif', 'text/html', 'image/svg+xml; charset=utf-8', 'constructor', '', null].map(G.tipoCopertina),
      ['', 'image/jpeg', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', '', '', '', '', ''], 'libri: tipi delle copertine');
    eq(G.copertinaBlob({cover:blob('image/svg+xml')}), null, 'libri: copertina SVG salvata');
    eq(G.copertinaBlob({cover:blob('')}), null, 'libri: copertina senza tipo');
    eq(G.copertinaBlob({cover:blob('image/jpg')}).type, 'image/jpeg', 'libri: copertina image/jpg');
    eq(G.copertinaBlob({cover:null}), null, 'libri: senza copertina');
    // all'importazione dell'EPUB: si sceglie e si salva solo una copertina raster, con il suo tipo giusto
    const ep = estrai(lib, 'leggiEpub');
    vero(/new Blob\(\[await f\.async\('arraybuffer'\)\], \{type:tipoCopertina\(cov\.tipo\)\}\)/.test(ep), 'libri: la copertina dell\'EPUB si salva con il tipo del file');
    vero(/if \(!cov \|\| !tipoCopertina\(cov\.tipo\)\)/.test(ep) && ep.indexOf('/^image\\//') < 0, 'libri: la copertina dell\'EPUB può essere un SVG');
    fatte.push('copertine dei libri');
  });

  /* ---------- AX.player: indirizzi e copertine solo http, https e blob: per tutti i moduli (x/kit.js) ---------- */
  gruppo(() => {
    const kit = modulo('kit.js');
    let dato = null;
    const win = {parent:{AM:{playExternal(items, start, from) { dato = {items, start, from}; }}}};
    esegui(kit, {window:win, location:{href:'https://mac.esempio/musica/x/podcast.html'}, URL:URLfinto, document:{title:'Podcast'}});
    const P = win.AX.player;
    P.play([{id:'a', url:'javascript:alert(1)', cover:'https://x.esempio/a.jpg'},
      {id:'b', url:'https://x.esempio/b.mp3', cover:'javascript:alert(2)'},
      {id:'c', url:'blob:https://mac.esempio/123', cover:'data:image/svg+xml,<svg onload=alert(3)>'},
      {id:'d', url:'../api/musica/file/abc', cover:'../api/musica/copertina/x.jpg'},
      {id:'e', url:' JavaScript:alert(4)', cover:''}], 2, 'Prova');
    vero(dato, 'kit: l\'app non ha ricevuto niente');
    eq(dato.items.map(i => i.id), ['b', 'c', 'd'], 'kit: brani con indirizzo javascript: passati all\'app');
    eq(dato.items.map(i => i.url), ['https://x.esempio/b.mp3', 'blob:https://mac.esempio/123', 'https://mac.esempio/musica/api/musica/file/abc'], 'kit: indirizzi dei brani');
    eq(dato.items.map(i => i.cover), ['', '', 'https://mac.esempio/musica/api/musica/copertina/x.jpg'], 'kit: copertine javascript: o data: passate all\'app');
    eq([dato.start, dato.from], [1, 'Prova'], 'kit: non parte il brano scelto');
    dato = null;
    P.play([{id:'a', url:'javascript:alert(1)'}, {id:'b', url:'https://x.esempio/b.mp3'}], 0);
    eq([dato.items.map(i => i.id), dato.start], [['b'], 0], 'kit: il brano scelto non va: parte il seguente');
    dato = null;
    P.play([{id:'a', url:'javascript:alert(1)'}], 0);
    eq(dato, null, 'kit: nessun brano buono, ma l\'app ha ricevuto qualcosa');
    fatte.push('lettore dei moduli');
  });

  /* ---------- inviti: lo stato che arriva dal Mac (x/inviti.html) ---------- */
  gruppo(() => {
    const inv = modulo('inviti.html');
    const el = {innerHTML:'', querySelectorAll:() => []};
    const env = {$:() => el, api:() => ({inviti:[{stato:'<img src=x onerror=alert(1)>', nome:'Anna'}, {stato:'consentita', nome:'Bea', link:'https://mac.esempio/i/abc', scade:1900000000}]}), toast() {}};
    carica(inv, ['disegna'], ['const STATI ='], env).disegna();
    pulito(el.innerHTML, 'inviti: stato non protetto');
    vero(el.innerHTML.indexOf('&lt;img src=x') >= 0 && el.innerHTML.indexOf('Consentito') >= 0, 'inviti: gli stati non si vedono ' + el.innerHTML.slice(0, 300));
    fatte.push('inviti');
  });

  /* ---------- app: nomi, numeri e link che arrivano dal Mac (app/libreria.js, app/moduli.js, app/ui.js) ---------- */
  gruppo(() => {
    const X = '<img src=x onerror=alert(1)>', Y = '<svg onload=alert(2)>', ui = app('ui.js'), mod = app('moduli.js');
    // l'indirizzo https fisso del Mac: solo http o https
    vero(/\n\s*A\.mac\.indirizzo = typeof j\.indirizzo === 'string' && \/\^https\?:/.test(app('libreria.js')), 'libreria.js: l\'indirizzo del Mac non è controllato quando arriva');
    // «Controllo remoto»: solo Atlante Accessi, in https sulla porta 8443 dello stesso nome del Mac mini (…ts.net)
    const R = carica(mod, ['remotoUrl'], ['const ACCESSI_PORTA ='], {});
    eq(R.remotoUrl({protocol:'https:', hostname:'mac-mini.tail1234.ts.net'}), 'https://mac-mini.tail1234.ts.net:8443/', 'controllo remoto: indirizzo di Atlante Accessi');
    eq([R.remotoUrl({protocol:'http:', hostname:'mac-mini.tail1234.ts.net'}), R.remotoUrl({protocol:'https:', hostname:'127.0.0.1'}),
      R.remotoUrl({protocol:'https:', hostname:'ts.net.esempio.com'}), R.remotoUrl({protocol:'https:', hostname:'atlante.esempio.workers.dev'})],
      ['', '', '', ''], 'controllo remoto: un indirizzo che non è Atlante Accessi');
    vero(/\n\s*G\.open\(u, '_blank', 'noopener'\);/.test(mod), 'moduli.js: il controllo remoto non si apre a parte (noopener)');
    // playlist del Mac e di Atlante: nomi, id e numeri dei brani (anche il tasto «indietro» con il nome della pagina di prima)
    const DM = {playlist:[{id:X, nome:Y, brani:[1, 2]}],
      gruppi:[{nome:X, playlist:[{id:Y, nome:X, n:Y, copertine:['a"b']}, {id:'p2', nome:'P', n:12, copertine:[]}]}]};
    const pag = (nome, r, extra) => {
      const env = Object.assign({A:{liste:{DELMAC:DM}, lib:{brano:id => ({id})}}, esc:escApp, ic:() => '', NAV:{pile:{libreria:[{titolo:X}, {}]}, tab:'libreria'},
        NOMI:{libreria:'Libreria'}, mosaico:() => '', lista:() => 'L1', dopo:[], bottoni:() => '', listaBrani() {}, $:() => null, PAG:{}}, extra || {});
      esegui(riga(ui, 'const num =') + '\n' + riga(ui, 'const nBrani =') + '\n' + estrai(ui, 'barra') + '\n' + blocco(ui, 'PAG.' + nome + ' = r =>'), env);
      return env.PAG[nome](r || {});
    };
    const h1 = pag('macpl');
    pulito(h1, 'Playlist del Mac: nome o id non protetti');
    vero(h1.indexOf('&lt;svg onload=alert(2)&gt; <small>2 brani') >= 0, 'Playlist del Mac: la playlist non si vede ' + h1.slice(0, 300));
    const h2 = pag('macpl1', {k:X});
    pulito(h2, 'Playlist del Mac: la pagina della playlist non è protetta');
    vero(h2.indexOf('Dal Mac · 2 brani') >= 0, 'Playlist del Mac: i brani della playlist non si contano ' + h2.slice(0, 300));
    const h3 = pag('atlante');
    pulito(h3, 'Playlist di Atlante: nomi, id o numero dei brani non protetti');
    vero(h3.indexOf('>0 brani<') >= 0 && h3.indexOf('>12 brani<') >= 0, 'Playlist di Atlante: il numero dei brani non si vede ' + h3.slice(0, 400));
    const h4 = pag('atl1', {k:'t1', n:Y}, {ATL:new Map([['t1', {nome:X, descrizione:Y, ids:['r1'], errore:'<script>x</script>'}]])});
    pulito(h4, 'Playlist di Atlante: la pagina della playlist (nome, descrizione, errore del Mac) non è protetta');
    vero(h4.indexOf('&lt;script&gt;x&lt;/script&gt;') >= 0, 'Playlist di Atlante: l\'errore del Mac non si vede ' + h4.slice(0, 400));
    fatte.push('numeri dell\'app');
  });

  /* ---------- gestione: id, numeri e testi dal Mac (x/gestione.html) ---------- */
  gruppo(() => {
    const ges = modulo('gestione.html');
    const X = '"><img src=x onerror=alert(1)>', N = '<svg onload=alert(2)>';
    const els = {}, $ = id => els[id] || (els[id] = {innerHTML:'', hidden:false, querySelectorAll:() => []});
    // persone, richieste, dispositivi
    const persone = {persone:[{id:'p1" onload="alert(1)', nome:'Anna', dispositivi:[{id:X, visto:0, tipo:'iphone'}]},
      {id:'p2', nome:'Bea', dispositivi:{length:N, map:() => []}}], tuoi:[]};
    const env = {$, api:p => p === 'gestione/persone' ? persone : {richieste:[{stato:'attesa', id:X, nome:'Cleo', da_nome:'Anna', creato:0}]},
      Promise:{all:L => L}, aperta:'p1" onload="alert(1)', quando:() => 'oggi', descrivi:() => 'iPhone', dettagli:() => '', toast() {}};
    carica(ges, ['disegna'], [], env).disegna();
    pulito(els.rlist.innerHTML, 'gestione: id delle richieste');
    pulito(els.plist.innerHTML, 'gestione: id e numeri delle persone');
    vero(els.plist.innerHTML.indexOf('data-p="p2"') >= 0 && els.plist.innerHTML.indexOf('0 dispositivi') >= 0, 'gestione: le persone non si vedono');
    // classifiche degli ascolti
    carica(ges, ['ascolti'], [], {$, api:() => ({soglia:N, settimana:[{titolo:'T', artista:'A', ascolti:X}], mese:[], condivisi:[], io:{condivido:false}})}).ascolti();
    pulito(els.alist.innerHTML, 'gestione: soglia e ascolti');
    // classifiche e musica libera
    const cls = ges.slice(ges.indexOf('// ----- Classifiche e musica libera'));
    const j = {blocco:null, attivo:true, pausa:null, ora:'', fonte:{in_coda:X, nome:'F'}, oggi:N, totale:X, provati:N, spazio_libero_gb:12, spazio_min_gb:'" onerror="alert(3)',
      jamendo:true, ultimi:[], libere:[{esito:'ok', brani:X, nome:'L', letta:0}], classifiche:[]};
    carica(cls, ['disegna', 'riga', 'licenza'], ['const pill ='], {$, api:() => j, quando:() => 'oggi', alle:() => 'alle 10:00', document:{querySelectorAll:() => []}}).disegna();
    pulito(els.cl.innerHTML, 'gestione: numeri delle classifiche');
    // Atlante nel cloud: il testo della copia, il nome nuovo del Mac, la data, le fasi e i link del server nuovo arrivano da fuori
    const tra = ges.slice(ges.indexOf('// ----- Atlante nel cloud'));
    const T = carica(tra, ['testo'], ['const MACCHINE', 'const gb', 'const giorno', 'const bottone'], {esc});
    pulito(T.testo({luogo:'mac', copia:{testo:X, byte:N, byte_fatti:X}}), 'gestione: testo della copia nel cloud');
    pulito(T.testo({luogo:'mac', ceduto:{fatto:true, nuovo:X}}), 'gestione: nome nuovo del Mac');
    pulito(T.testo({luogo:'cloud', fatto:{quando:X}}), 'gestione: data del passaggio al cloud');
    pulito(T.testo({luogo:'mac', cloud:{fase:'errore', testo:X}}), 'gestione: errore dal server nel cloud');
    pulito(T.testo({luogo:'mac', cloud:{fase:'installazione', testo:N}}), 'gestione: fase del server nel cloud');
    vero(T.testo({luogo:'mac', cloud:{fase:'collega', url:'javascript:alert(1)'}}).indexOf('javascript:') < 0, 'gestione: un link non https dal server nel cloud');
    vero(T.testo({luogo:'mac', copia:{testo:'Copia', byte:200, byte_fatti:50}}).indexOf('copia 25%') >= 0, 'gestione: percentuale della copia');
    // senza un server nel cloud non si mostra niente: nessun passo chiesto a Samuele (regola di lavoro)
    eq(T.testo({luogo:'mac', bloccato:'', ceduto:null, copia:null, cloud:null}), '', 'gestione: senza trasloco il riquadro deve restare vuoto');
    vero(!/signup\.cloud\.oracle|Crea l'account/.test(ges), 'gestione: niente passi da fare a mano per creare il server');
    fatte.push('gestione');
  });

  /* ---------- controllo: l'indirizzo d'origine di un brano diventa un link solo se è http o https (x/controllo.html) ---------- */
  gruppo(() => {
    const con = modulo('controllo.html');
    const els = {}, $ = id => els[id] || (els[id] = {innerHTML:'', hidden:false});
    const b = url => ({id:'b1', origine:'scaricato', chi_nome:'Anna', quando:0, copertina:'', titolo:'T', artista:'A', doppioni:[], durata:0, dimensione:0, formato:'', nome:'',
      url, tag:{titolo:'', artista:'', album:''}});
    const prova = url => {
      carica(con, ['disegna'], [], {$, D:{brani:[b(url)], scartati:[]}, aperto:'b1', conferma:'', bozza:{}, versione:1, document:{querySelectorAll:() => []},
        disegnaFilm() {}, quando:() => '', durata:() => '', misura:() => '', copUrl:() => '', campo:() => ''}).disegna();
      return els.brani.innerHTML;
    };
    for (const u of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,<script>alert(1)</script>'])
      vero(!/href="\s*(javascript|data):/i.test(prova(u)), 'controllo: link ' + u + ' → ' + prova(u).slice(0, 300));
    vero(prova('https://www.youtube.com/watch?v=abc').indexOf('<a href="https://www.youtube.com/watch?v=abc"') >= 0, 'controllo: il link https non c\'è più');
    fatte.push('controllo');
  });

  /* ---------- strumenti: le misure che arrivano dal Mac (x/strumenti.html) ---------- */
  gruppo(() => {
    const F = carica(modulo('strumenti.html'), ['fmtB'], [], {});
    pulito(F.fmtB('<img src=x onerror=alert(1)>'), 'strumenti: fmtB di un testo');
    eq(F.fmtB(null), '—', 'strumenti: fmtB senza numero');
    vero(/ KB$/.test(F.fmtB(2048)), 'strumenti: fmtB di un numero ' + F.fmtB(2048));
    fatte.push('strumenti');
  });
}
