// Atlante Musica: copia offline dell'app (la musica è salvata a parte, in IndexedDB).
// v9 (09/12/2026): la nuova app, con i suoi script in app/ (ognuno con la versione nell'indirizzo, app/x.js?v=…)
// 24/12/2026: con il Mac che non risponde, le versioni nuove arrivano dalla copia dell'app su GitHub (SPECCHIO, più giù)
const CACHE = 'atlante-musica-v9';
const FILES = ['./', './index.html', './manifest.webmanifest', './icon-192.png?v=2', './icon-512.png?v=2', './icon-maskable-512.png?v=2', './apple-touch-icon.png?v=2'];
// moduli della scheda Altro: si mettono in copia uno per uno (se uno manca, gli altri restano)
// (18/11/2026, «"Cerca e scarica musica" non si apre»: non era nella copia, e un Mac lento a rispondere lasciava il riquadro
// bianco. Ora ci sono tutti; quelli che un account non può aprire il Mac li rifiuta e restano fuori)
const MODULI = ['x/kit.css', 'x/kit.js'].concat(['cerca', 'carica', 'chat', 'podcast', 'libri', 'video', 'live', 'naviga', 'benessere',
  'strumenti', 'studio', 'inviti', 'idee', 'posizione', 'chiamate', 'password', 'contenuti', 'gestione', 'controllo', 'auto'].map(m => 'x/' + m + '.html'));
// «Rete e VPN» serve proprio quando il Mac non risponde (Tailscale spento fuori casa): deve aprirsi anche offline
MODULI.push('x/rete.html');
// gli script in x/ che servono anche con il Mac spento: la posizione (gira nell'app), la cifratura della chat, il QR del codice
// (09/12/2026: via canta.js e trascrivi.js, che servivano solo a «Canta», tolto con l'app nuova)
MODULI.push('x/posizione.js', 'x/chat-cifra.js', 'x/cifra.js', 'x/qrcode.js');
const ATTESA = 3000;   // se il Mac non risponde entro 3 s l'app si apre dalla copia offline
const ATTESA_MODULI = 2500;   // e un modulo (x/…) entro 2,5 s, se ce n'è la copia (la rete aggiorna comunque la copia)

/* ---------- gli script dell'app (app/x.js?v=…) ----------
   LA COPIA OFFLINE È SEMPRE COMPLETA: una pagina nuova entra nella copia solo dopo che ci sono entrati tutti i suoi script
   (se uno non arriva resta la pagina di prima, con i suoi). Poi le versioni vecchie degli script si tolgono */
const scriptDi = html => { const L = [], re = /<script src="(app\/[a-z]+\.js\?v=[0-9a-f]{10})"/g; let m; while ((m = re.exec(html))) L.push(new URL(m[1], self.registration.scope).href); return L; };
// gli script mancanti dal Mac, o dalla copia su GitHub (specchio: vero)
async function conScript(c, html, specchio) {
  const L = scriptDi(html);
  await Promise.all(L.map(async u => {
    if (await c.match(u)) return;
    if (specchio) { await c.put(u, await dalloSpecchio(u)); return; }
    const res = await fetch(new Request(u, {cache:'reload'}));
    if (!res.ok) throw new Error('script ' + u + ': ' + res.status);
    await c.put(u, res);
  }));
  return L;
}
async function viaVecchi(c, tieni) {
  const s = new Set(tieni);
  for (const k of await c.keys()) if (/\/app\/[a-z]+\.js$/.test(new URL(k.url).pathname) && !s.has(k.url)) await c.delete(k);
}
// le pagine nella copia (l'app e i moduli dalla copia su GitHub) con le stesse protezioni che mette il Mac: non si aprono
// dentro un altro sito
const PAGINA = {'Content-Type':'text/html; charset=utf-8', 'X-Frame-Options':'SAMEORIGIN', 'Content-Security-Policy':"frame-ancestors 'self'"};
async function mettiPagina(html, specchio) {
  const c = await caches.open(CACHE), L = await conScript(c, html, specchio);
  await c.put('./index.html', new Response(html, {headers:PAGINA}));
  await viaVecchi(c, L);
}
// la copia offline si cambia una volta per volta: il Mac e la copia su GitHub insieme si toglierebbero gli script a vicenda
let coda = Promise.resolve();
function inCoda(f) { const p = coda.then(f); coda = p.catch(() => {}); return p; }

/* ---------- la copia su GitHub (24/12/2026, «Non posso tenere il Mac acceso e raggiungibile») ----------
   GitHub Pages pubblica lo stesso ramo main da cui il Mac si aggiorna da solo (aggiorna.sh): è la stessa app. Quando il
   Mac non dà la pagina (spento, fuori rete, server fermo: nessuna risposta buona entro ATTESA_SPECCHIO), o quando l'app
   lo chiede perché il Mac non risponde (messaggio «specchio», ogni 30 minuti), la pagina e i suoi script si prendono da
   lì e vanno nella copia offline con gli indirizzi del Mac, come se li avesse dati lui: la versione nuova si apre al
   prossimo avvio, o subito se l'app è ferma (messaggio «versione-nuova», avvio.js). Si rinnovano anche i moduli (x/…)
   già nella copia: quelli che il Mac non dà a un account non ci sono e non si aggiungono. La copia offline resta sempre
   completa: la pagina entra solo dopo tutti i suoi script, e una pagina che non sembra l'app (meno di 5 script) non entra.
   Al più ogni OGNI_SPECCHIO. Quando il Mac risponde resta il primo: la sua pagina prende il posto di questa.
   Solo sw.js non può arrivare da lì (il browser lo prende solo dal Mac). A GitHub non va nessun biscotto né credenziale,
   e un rimando altrove si rifiuta */
const SPECCHIO = 'https://samuelemanfredi.github.io/atlante/musica/';
const ATTESA_SPECCHIO = 10000, OGNI_SPECCHIO = 10 * 60000, LIMITE_SPECCHIO = 20000;
const TIPI = [[/\.html$/, /^text\/html/i, PAGINA], [/\.css$/, /^text\/css/i, {'Content-Type':'text/css; charset=utf-8'}],
  [/\.js$/, /javascript/i, {'Content-Type':'text/javascript; charset=utf-8'}]];
// un file dell'app (indirizzo del Mac, nella cartella dell'app) preso dalla copia su GitHub, pronto per la copia offline
async function dalloSpecchio(u) {
  const base = self.registration.scope, p = new URL(u).pathname, t = TIPI.find(x => x[0].test(p));
  if (u.indexOf(base) !== 0 || !t) throw new Error('non è un file dell\'app: ' + u);
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), LIMITE_SPECCHIO);
  try {
    const res = await fetch(SPECCHIO + u.slice(base.length), {credentials:'omit', cache:'no-cache', redirect:'error', signal:ac.signal});
    if (!res.ok || !t[1].test(res.headers.get('content-type') || '')) throw new Error('copia su GitHub: ' + p + ': ' + res.status);
    return new Response(await res.text(), {headers:t[2]});
  } finally { clearTimeout(tm); }
}
async function daSpecchio() {
  const c = await caches.open(CACHE), base = self.registration.scope;
  const html = await (await dalloSpecchio(new URL('./index.html', base).href)).text();
  if (scriptDi(html).length < 5) throw new Error('la copia su GitHub non è l\'app');
  const prima = await c.match('./index.html'), nuova = !prima || (await prima.text()) !== html;
  await mettiPagina(html, true);
  // i moduli già nella copia, uno per uno: se uno non arriva resta quello di prima
  const x = new URL('./x/', base).pathname;
  for (const k of await c.keys()) {
    if (new URL(k.url).pathname.indexOf(x) !== 0) continue;
    try { await c.put(k, await dalloSpecchio(k.url)); } catch (e) { }
  }
  if (nuova) for (const w of await self.clients.matchAll({type:'window'})) if (w.frameType !== 'nested') w.postMessage({tipo:'versione-nuova'});
}
let specchioA = 0;
function provaSpecchio() {
  if (Date.now() - specchioA < OGNI_SPECCHIO) return Promise.resolve();
  specchioA = Date.now();
  return inCoda(daSpecchio).catch(() => {});
}
self.addEventListener('message', e => { if (e.data && e.data.tipo === 'specchio') e.waitUntil(provaSpecchio()); });
// 'reload': la copia offline si prende dal Mac, non da una vecchia copia nella cache del browser
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache:'reload'})))
  .then(() => c.match('./index.html')).then(r => r.text()).then(html => conScript(c, html))
  .then(() => Promise.all(MODULI.map(f => c.add(new Request(f, {cache:'reload'})).catch(() => {}))))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('atlante-musica-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  const u = new URL(r.url);
  // la musica del Mac (catalogo, brani, copertine, aggiorna) va sempre chiesta al Mac: niente /api/ nella copia offline
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.indexOf('/api/') >= 0) return;
  if (r.mode === 'navigate') {
    // solo la pagina dell'app (./ o ./index.html, anche con ?…): le altre pagine dello stesso indirizzo (un'icona, una cartella)
    // passano senza toccare la copia offline, che altrimenti verrebbe sostituita da loro
    const base = new URL('./', self.registration.scope).pathname;
    // pagine dei moduli (x/…): prima la rete (versione nuova), ma con un limite d'attesa come l'app: se il Mac non risponde
    // entro ATTESA_MODULI, o risponde con un errore suo (502/503/504 di tailscale serve, Mac occupato), la copia sul
    // telefono. Prima l'attesa non aveva limite: un Mac lento lasciava il riquadro bianco (18/11/2026). La password
    // (401/403) e i rimandi passano com'erano: lì decide il Mac
    if (u.pathname.startsWith(base + 'x/') && u.pathname.endsWith('.html')) {
      const k = new Request(u.origin + u.pathname), net = fetch(r);
      // la copia si aggiorna con ogni risposta buona (prima di consegnarla: il clone va fatto prima che la pagina la legga)
      e.waitUntil(net.then(res => { if (res.ok) { const cp = res.clone(); return caches.open(CACHE).then(c => c.put(k, cp)); } }).catch(() => {}));
      e.respondWith(new Promise(ok => {
        let fatto = false;
        const usa = p => { if (!fatto) { fatto = true; clearTimeout(tm); ok(p); } };
        const tm = setTimeout(() => caches.match(k).then(hit => { if (hit) usa(hit); }), ATTESA_MODULI);
        net.then(res => {
          if (res.ok || res.status === 401 || res.status === 403 || res.type === 'opaqueredirect' || res.redirected) { usa(res); return; }
          caches.match(k).then(hit => usa(hit || res));   // un errore del Mac: la copia, se c'è
        }, () => caches.match(k).then(hit => usa(hit || Response.error())));
      }));
      return;
    }
    if (u.pathname !== base && u.pathname !== base + 'index.html') return;
    // prima la rete (versione nuova), ma con un limite d'attesa: un Mac in stop o fuori rete può tenere
    // la connessione aperta senza rispondere, e la pagina resterebbe bianca. La rete aggiorna comunque la copia.
    // 'no-cache': si chiede sempre al Mac se la pagina è cambiata (altrimenti il browser può riusare per giorni una versione vecchia)
    let req = r; try { req = new Request(r, {cache:'no-cache'}); } catch (err) {}
    const net = fetch(req);
    // una risposta che non è la pagina (errore del Mac, 502 di tailscale serve con il server della musica fermo) non è l'app
    const buona = res => res.ok && /text\/html/i.test(res.headers.get('content-type') || '');
    e.waitUntil(net.then(res => { if (buona(res) && !res.redirected) return res.clone().text().then(html => inCoda(() => mettiPagina(html))); }).catch(() => {}));
    // il Mac non dà l'app (spento, fuori rete, server fermo, niente entro ATTESA_SPECCHIO): la versione nuova, se c'è, dalla
    // copia su GitHub. La password (401/403) e i rimandi sono il Mac che risponde
    const risponde = res => buona(res) || res.type === 'opaqueredirect' || res.redirected || res.status === 401 || res.status === 403;
    e.waitUntil(Promise.race([net.then(risponde, () => false), new Promise(ok => setTimeout(() => ok(false), ATTESA_SPECCHIO))])
      .then(si => si || provaSpecchio()));
    const copia = () => caches.match('./index.html').then(hit => hit || net);
    e.respondWith(new Promise(ok => {
      let fatto = false;
      const usa = p => { if (!fatto) { fatto = true; clearTimeout(tm); ok(p); } };
      const tm = setTimeout(() => usa(copia()), ATTESA);
      net.then(res => usa(buona(res) || res.type === 'opaqueredirect' ? res : copia()), () => usa(copia()));
    }));
    return;
  }
  // file comuni dei moduli (x/kit.*): prima la rete, così un aggiornamento arriva insieme alle pagine
  // (18/11/2026: con lo stesso limite d'attesa delle pagine: un Mac che non risponde lasciava il modulo senza stile né kit)
  if (u.pathname.startsWith(new URL('./x/', self.registration.scope).pathname)) {
    const net = fetch(r);
    e.waitUntil(net.then(res => { if (res.ok) { const cp = res.clone(); return caches.open(CACHE).then(c => c.put(r, cp)); } }).catch(() => {}));
    e.respondWith(new Promise(ok => {
      let fatto = false;
      const usa = p => { if (!fatto) { fatto = true; clearTimeout(tm); ok(p); } };
      const tm = setTimeout(() => caches.match(r).then(hit => { if (hit) usa(hit); }), ATTESA_MODULI);
      net.then(res => { if (res.ok) usa(res); else caches.match(r).then(hit => usa(hit || res)); },
        () => caches.match(r).then(hit => usa(hit || Response.error())));
    }));
    return;
  }
  e.respondWith(caches.match(r).then(hit => hit || fetch(r).then(res => {
    if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); }
    return res;
  })));
});

/* ---------- chat (fase 5a) e chiamate (fasi 5b e 5c): notifiche senza contenuto ----------
   La notifica arriva vuota (il Mac mini non conosce i testi): qui si chiede al Mac mini (chat/avvisi) chi ha scritto e
   quali chiamate ci sono, con il biscotto di questo telefono e l'id del suo dispositivo della chat (in IndexedDB,
   «ax-chat»), e si mostra «Nuovo messaggio da …», «Chiamata da …», «Videochiamata da …» o «Chiamata persa da …».
   Ogni chiamata ha una notifica sola (etichetta «chiamata-<id>»): «persa» prende il posto di «arriva», e quando si è
   risposto o rifiutato, anche da un altro dispositivo («chiusa»), la notifica si toglie. Toccandola si apre l'app: se
   squilla ancora, la chiamata compare da sola.
   Safari vuole una notifica per ogni push (dopo tre push senza notifica smette di mandarle): se il Mac mini non risponde
   se ne mostra una generica; se risponde ma non c'è niente di nuovo, se ne mostra una che si chiude subito. Mai un
   «Nuovo messaggio» senza chi l'ha scritto: il push può essere anche una chiamata.
   Sull'iPhone le notifiche ci sono solo con l'app sulla schermata Home (iOS 16.4 o successivo). */
function chatDispositivo() {
  return new Promise(ok => {
    let r;
    try { r = indexedDB.open('ax-chat'); } catch (e) { return ok(''); }
    r.onupgradeneeded = () => { try { r.transaction.abort(); } catch (e) {} };   // la chat qui non è mai stata aperta: non la si crea vuota
    r.onerror = () => ok('');
    r.onsuccess = () => {
      const db = r.result;
      try {
        const q = db.transaction('io').objectStore('io').get('disp');
        q.onsuccess = () => { db.close(); ok(typeof q.result === 'string' ? q.result : ''); };
        q.onerror = () => { db.close(); ok(''); };
      } catch (e) { db.close(); ok(''); }
    };
  });
}
// le chiamate già mostrate («id istante» → quando), in una cache a parte che gli aggiornamenti dell'app non toccano: una
// chiamata persa tolta a mano non torna a ogni messaggio dell'ora dopo (il Mac mini la ricorda per un'ora)
const VISTE = 'atlante-chiamate';
async function chiamateViste() {
  try {
    const r = await (await caches.open(VISTE)).match('viste');
    const v = r ? await r.json() : {};
    return v && typeof v === 'object' ? v : {};
  } catch (e) { return {}; }
}
async function segnaViste(v) {
  try { await (await caches.open(VISTE)).put('viste', new Response(JSON.stringify(v), {headers:{'Content-Type':'application/json'}})); } catch (e) {}
}
async function chatNotifiche() {
  let avvisi = [], chiamate = [], risposto = false;
  try {
    const disp = await chatDispositivo();
    if (disp) {
      const r = await fetch(new URL('api/extra/chat/avvisi?disp=' + encodeURIComponent(disp), self.registration.scope), {credentials:'same-origin', cache:'no-store'});
      if (r.ok) {
        const j = await r.json();
        avvisi = (j.avvisi || []).filter(a => a && typeof a.nome === 'string');
        chiamate = (j.chiamate || []).filter(c => c && c.id && typeof c.nome === 'string' && ['arriva', 'persa', 'chiusa'].indexOf(c.evento) >= 0);
        risposto = true;
      }
    }
  } catch (err) {}
  const reg = self.registration, icona = new URL('icon-192.png?v=2', reg.scope).href;
  // il Mac mini non risponde: non si sa se è un messaggio o una chiamata. Il tocco apre la chat (una chiamata che squilla
  // ancora compare lo stesso, sopra tutto)
  if (!risposto) return reg.showNotification('Atlante Musica', {body:'Un messaggio o una chiamata: tocca per aprire', tag:'chat', icon:icona, data:{conv:''}});
  const mostra = avvisi.slice(0, 4).map(a => reg.showNotification('Nuovo messaggio da ' + a.nome, {
    body:a.gruppo ? 'Nel gruppo «' + a.gruppo + '»' : (a.n > 1 ? a.n + ' messaggi nuovi' : 'Tocca per leggerlo'), tag:'chat-' + a.conv, icon:icona, data:{conv:a.conv}}));
  const viste = await chiamateViste(), ora = Date.now(), chiuse = [];
  for (const k in viste) if (!(ora - viste[k] < 2 * 3600e3)) delete viste[k];   // dopo due ore il Mac mini non le ha più
  for (const c of chiamate) {
    const tag = 'chiamata-' + c.id, tipo = c.video ? 'Videochiamata' : 'Chiamata', data = {chiamata:String(c.id)};
    if (c.evento === 'chiusa') { chiuse.push({tag, titolo:tipo + ' da ' + c.nome, data}); continue; }
    const k = c.id + ' ' + c.t;   // ogni avviso del Mac mini ha il suo istante: «arriva» e poi «persa» sono due avvisi
    if (viste[k]) continue;   // già mostrato (e forse tolto a mano): non si ripete
    viste[k] = ora;
    mostra.push(reg.showNotification(c.evento === 'persa' ? 'Chiamata persa da ' + c.nome : tipo + ' da ' + c.nome, {
      body:c.evento === 'persa' ? (c.video ? 'Videochiamata senza risposta' : 'Chiamata vocale senza risposta') : 'Tocca per rispondere', tag, icon:icona, data}));
  }
  // niente da mostrare (già letto nell'app, chiamata finita o già vista): Safari vuole lo stesso una notifica. Prende il
  // posto di quella da togliere (o della generica) e si chiude subito, insieme alle chiamate chiuse
  if (!mostra.length) {
    const x = chiuse[0] || {tag:'chat', titolo:'Atlante Musica', data:{conv:''}};
    await reg.showNotification(x.titolo, {body:chiuse.length ? 'Non squilla più' : 'Niente di nuovo', tag:x.tag, icon:icona, data:x.data, silent:true});
    if (!chiuse.length) chiuse.push(x);
  }
  await Promise.all(mostra);
  await segnaViste(viste);
  // risposto o rifiutato (anche da un altro dispositivo): via la notifica che squillava
  for (const x of chiuse) for (const n of await reg.getNotifications({tag:x.tag})) n.close();
}
// tocco su una notifica: una chiamata apre l'app (se squilla ancora, la chiamata compare da sola), un messaggio la chat
async function apriNotifica(d) {
  const conv = d.conv || '';
  const base = new URL('./', self.registration.scope);
  const L = await self.clients.matchAll({type:'window', includeUncontrolled:true});
  const w = L.find(c => c.frameType !== 'nested' && new URL(c.url).pathname.startsWith(base.pathname));
  if (d.chiamata) return w ? w.focus() : self.clients.openWindow(base.href);
  if (w) { w.postMessage({tipo:'apri-chat', conv}); return w.focus(); }
  return self.clients.openWindow(new URL('./?x=chat' + (conv ? '&c=' + encodeURIComponent(conv) : ''), base).href);
}
self.addEventListener('push', e => { e.waitUntil(chatNotifiche()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(apriNotifica(e.notification.data || {}));
});
