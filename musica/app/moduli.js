/* Atlante Musica – «Altro»: i moduli, cioè le pagine in x/ aperte in un riquadro sopra l'app (la musica continua e i
   suoi comandi restano sotto); chi è questo dispositivo per il Mac (IO); le copie dei brani che un invitato scarica con
   «Cerca e scarica»; le chiamate (x/chiamate.html in una cornice sua, sopra tutto); window.AM, i comandi che le pagine
   dei moduli usano attraverso x/kit.js.
   LE PAGINE DEI MODULI NON CAMBIANO: qui l'app fa per loro quello che faceva la vecchia, con gli stessi nomi (anche i
   nomi che x/posizione.js cerca nella pagina: IO, toast, fetchT, openX, closeNP, setTab, xCur). */
(function (G) {
'use strict';
const A = G.A, ls = A.ls, D = G.document, $ = id => D.getElementById(id);
const toast = m => { if (A.toast) A.toast(m); };

/* ---------- i riquadri ---------- */
// «Idee» è per tutti, anche per gli invitati: chi usa l'app propone come migliorarla, Samuele le legge in Gestione
const XIDEE = {k:'idee', t:'Idee', d:'Proponi come migliorare l\'app', i:'💡', c:'#ff9f0a'};
const XCHAT = {k:'chat', t:'Chat', d:'Messaggi cifrati da telefono a telefono', i:'💬', c:'#34c759'};
const XCHIAMATE = {k:'chiamate', t:'Chiamate', d:'Voce e video con chi è in Atlante', i:'📞', c:'#34c759'};
const XPOSIZIONE = {k:'posizione', t:'Condividi la posizione', d:'Dal vivo o un punto, cifrata', i:'📍', c:'#30b0c7'};
// «Rete e VPN» per tutti: dice se questo dispositivo arriva al Mac mini con Tailscale e come accenderlo (agli invitati
// spiega che non serve)
const XRETE = {g:'Rete', m:[{k:'rete', t:'Rete e VPN', d:'Tailscale su questo dispositivo', i:'🌐', c:'#0a84ff'}]};
const XMODS = [
  {g:'Chat', m:[XCHAT]},
  {g:'Ascolta', m:[
    {k:'cerca', t:'Cerca e scarica musica', d:'YouTube Music, YouTube, link da altri siti', i:'🔎', c:'#fa2d48'},
    {k:'carica', t:'Carica nella libreria', d:'Brani e film dal telefono al Mac', i:'⬆️', c:'#34c759'},
    {k:'podcast', t:'Podcast', d:'Cerca, iscriviti, ascolta e scarica', i:'🎙️', c:'#8e44ec'},
    {k:'libri', t:'Libri e audiolibri', d:'Leggi, fatti leggere, crea audiolibri', i:'📚', c:'#ff9500'},
    {k:'video', t:'Video e streaming', d:'Servizi di streaming e download', i:'🎬', c:'#ff3b30'},
    {k:'live', t:'Vai in diretta', d:'Social e piattaforme audio e video', i:'🔴', c:'#e0245e'}]},
  {g:'In viaggio', m:[XPOSIZIONE,
    // solo Samuele (anche il Mac controlla): dalla pagina si apre e si chiude l'auto
    {k:'auto', t:'La mia Volkswagen', d:'Apri e chiudi, clima, diario, autonomia', i:'🚐', c:'#30b0c7', solo:'proprietario'},
    {k:'naviga', t:'Navigatore', d:'GPS con la tua musica, vignette, veicolo', i:'🧭', c:'#007aff'}]},
  {g:'Per te', m:[XIDEE,
    {k:'benessere', t:'Benessere', d:'Calorie, Settimana, Trainer', i:'💪', c:'#34c759'},
    {k:'studio', t:'Studio e idee', d:'Atlante UCI, ciclismo, allenamenti, idee', i:'🚴', c:'#5856d6'},
    {k:'strumenti', t:'Strumenti', d:'Prezzi, negozi, test, carte, dispositivo', i:'🧰', c:'#8e8e93'}]},
  XRETE,
  {g:'Messaggi e chiamate', m:[XCHIAMATE]}
];
// le persone invitate: chat, «Cerca e scarica» (il brano arriva anche a Samuele), «Carica», «Condividi l'app» (il link
// lo dà Samuele), «Idee», «Rete», chiamate e posizione. Il Mac controlla comunque ogni richiesta
const XINVITATI = [{g:'Per te', m:[XCHAT,
  {k:'cerca', t:'Cerca e scarica musica', d:'Il brano arriva sul tuo telefono e a Samuele', i:'🔎', c:'#fa2d48'},
  {k:'carica', t:'Carica nella libreria', d:'Brani e film per Samuele', i:'⬆️', c:'#34c759'},
  {k:'inviti', t:'Condividi l\'app', d:'Invita un amico: il link te lo dà Samuele', i:'📲', c:'#007aff'}, XIDEE]},
  XRETE, {g:'Messaggi e chiamate', m:[XCHIAMATE]}, {g:'In viaggio', m:[XPOSIZIONE]}];
// «Controllo remoto»: lo schermo dei Mac con Atlante Accessi, dalla sua porta (8443) dello stesso nome del Mac mini. Non è
// una pagina in x/: si apre in una finestra a parte, grande, e la musica continua qui. Solo per Samuele
const ACCESSI_PORTA = '8443';
const XREMOTO = {k:'remoto', t:'Controllo remoto', d:'Lo schermo dei tuoi Mac, da qui', i:'🖥️', c:'#5e5ce6'};
const XGESTIONE = {g:'Gestione', m:[{k:'gestione', t:'Gestione', d:'Persone, Da controllare, contenuti, idee e rete', i:'🛡️', c:'#636366'}, XREMOTO,
  {k:'password', t:'Password', d:'Accesso da Internet, app Password e Face ID', i:'🔑', c:'#ff9f0a'}]};
// «Condividi l'app» (x/inviti.html): Samuele crea subito il link d'invito per chi non ha ancora Atlante
const XCONDIVIDI = {k:'inviti', t:'Condividi l\'app', d:'Invita chi non ha ancora Atlante: link, QR o messaggio', i:'📲', c:'#007aff'};

/* ---------- chi è questo dispositivo per il Mac ----------
   Samuele (con la Gestione), casa (la rete di casa: come Samuele, senza Gestione) o una persona invitata. Qui si sceglie
   solo cosa mostrare: il Mac controlla ogni richiesta. */
let IO = ls.get('am-io', null) || {ruolo:'', persona:null};
A.io = IO;
function visibili() {
  if (IO.ruolo === 'invitato') return XINVITATI;
  // una voce con «solo» (La mia Volkswagen: solo Samuele) la vede solo quel ruolo; un gruppo rimasto vuoto non c'è
  const mods = XMODS.map(g => ({g:g.g, m:g.m.filter(x => !x.solo || x.solo === IO.ruolo)})).filter(g => g.m.length);
  return (IO.ruolo === 'proprietario' ? [{g:'Condividi', m:[XCONDIVIDI]}, XGESTIONE] : []).concat(mods);
}
// chi può invitare (il tasto «Condividi l'app» anche in Libreria): Samuele crea il link, un invitato lo chiede a lui
const puoInvitare = () => IO.ruolo === 'proprietario' || IO.ruolo === 'invitato';
// quante cose nuove aspettano Samuele (richieste d'invito…): il numero sul riquadro Gestione
const nuoveGestione = () => Object.keys(IO.nuove || {}).reduce((a, k) => a + (+IO.nuove[k] || 0), 0);
let ioOra = null;
function ioCarica() {
  if (ioOra) return ioOra;
  ioOra = (async () => {
    if (!A.servito()) return;
    try {
      const x = await A.json(A.XAPI + 'io', {}, 6000);
      if (!x.ok || !x.j) return;
      const j = x.j, prima = JSON.stringify(IO);
      IO = A.io = {ruolo:j.ruolo || '', persona:j.persona || null, nuove:j.nuove || null, stessoMac:!!j.stesso_mac};
      ls.set('am-io', IO);
      // sul Mac mini stesso la musica è già sul suo disco: «Scarica tutto» non parte da solo (lo decide A.scarica)
      if (A.scarica) A.scarica.tutto();
      if (prima !== JSON.stringify(IO)) A.emetti('io', IO);
      if (IO.ruolo === 'invitato') copie();
      chAvvia();
    } catch (e) { }
  })().finally(() => { ioOra = null; });
  return ioOra;
}

/* ---------- i brani scaricati da un invitato con «Cerca e scarica»: una copia sul suo telefono ----------
   Finché Samuele non li approva non sono nella libreria di nessuno: chi li ha scaricati li ha come brani suoi. */
const COPIE = new Set(ls.get('am-copie', []) || []);
let copieOra = null;
function copie() {
  if (IO.ruolo !== 'invitato' || !A.servito() || !A.archivio.pronto()) return Promise.resolve();
  if (copieOra) return copieOra;
  copieOra = (async () => {
    try {
      const x = await A.json(A.XAPI + 'caricamenti', {}, 10000);
      if (!x.ok || !x.j) return;
      for (const b of x.j.brani || []) {
        if (!b || b.origine !== 'scaricato' || b.stato !== 'attesa' || COPIE.has(b.id)) continue;
        const r = await A.fetchT(A.XAPI + 'caricamenti/' + encodeURIComponent(b.id) + '/file', {cache:'no-store'}, 60000);
        if (!r.ok) continue;
        const blob = await r.blob();
        if (!blob.size) continue;
        await tieniCopia(b, blob);
        COPIE.add(b.id); ls.set('am-copie', Array.from(COPIE));
      }
    } catch (e) { A.diario('copia di un brano scaricato non riuscita', {err:String(e && e.message || e)}); }
  })().finally(() => { copieOra = null; });
  return copieOra;
}
async function tieniCopia(b, blob) {
  const id = 'c' + String(b.id).replace(/[^\w-]/g, '');
  const m = {id, src:'copia|' + b.id, title:b.titolo || 'Brano', artist:b.artista || '', album:b.album || '', albumArtist:'',
    track:0, disc:0, year:'', genre:'', duration:+b.durata || 0, added:Date.now(), fav:false, plays:0, last:0, cover:null};
  await A.archivio.metti('files', blob, id);
  await A.archivio.metti('meta', m);
  A.lib.T.set(id, m); A.lib.saved.add(id); A.lib.cambiata();
}

/* ---------- il riquadro del modulo ----------
   La pagina deve arrivare (evento «load» del riquadro): se dopo 8 s non è arrivata, un avviso con «Riprova» invece di un
   riquadro vuoto. Chiuso, il riquadro tiene la sua pagina: riaperto, il modulo è com'era (il Navigatore, un podcast). */
const X = {cur:'', tm:0, legato:false};
// un modulo si apre solo con un tocco o con un indirizzo che lo chiede: mai da solo all'avvio. La vecchia app riapriva
// da «am-x» l'ultimo usato, e con «Studio e idee» ogni apertura della musica finiva su Atlante UCI
ls.del('am-x');
function trova(k) { for (const g of visibili()) for (const x of g.m) if (x.k === k) return x; return null; }
function apri(k, q) {
  if (!trova(k)) return false;
  if (k === 'remoto') { apriRemoto(); return true; }
  const p = $('xp'), f = $('xf');
  if (!p || !f) return false;
  if (A.ui && A.ui.chiudiLettore) A.ui.chiudiLettore();
  X.cur = k;
  const src = 'x/' + k + '.html' + (q || '');
  if (f.getAttribute('src') !== src) { attesa(f); f.setAttribute('src', src); }
  p.hidden = false;
  D.body.classList.toggle('xnav', k === 'naviga');
  A.emetti('modulo', k);
  return true;
}
function attesa(f) {
  clearTimeout(X.tm); avvisoAttesa(false);
  if (!X.legato) { X.legato = true; f.addEventListener('load', () => { clearTimeout(X.tm); avvisoAttesa(false); }); }
  X.tm = setTimeout(() => { if (X.cur) { avvisoAttesa(true); A.diario('modulo che non arriva', {k:X.cur}); } }, 8000);
}
function avvisoAttesa(on) { const w = $('xattesa'); if (w) w.hidden = !on; }
function riprova() {
  const f = $('xf'), src = f && f.getAttribute('src');
  if (!src) return;
  attesa(f); f.setAttribute('src', 'about:blank'); setTimeout(() => f.setAttribute('src', src), 50);
}
function chiudi() {
  clearTimeout(X.tm); avvisoAttesa(false);
  const era = X.cur;
  D.body.classList.remove('xnav');
  const p = $('xp'); if (p) p.hidden = true;
  X.cur = '';
  A.emetti('modulo', '');
  if (era === 'gestione') ioCarica();   // i numeri del riquadro Gestione dopo averla usata
}
// l'indirizzo di Atlante Accessi: lo stesso nome del Mac mini (…ts.net, in https), la sua porta. Dal Mac stesso
// (127.0.0.1) il nome non si sa: allora ''
function remotoUrl(loc) {
  if (loc.protocol !== 'https:' || !/\.ts\.net$/i.test(loc.hostname)) return '';
  return 'https://' + loc.hostname + ':' + ACCESSI_PORTA + '/';
}
function apriRemoto() {
  const u = remotoUrl(G.location);
  if (!u) { toast('Da qui non so l\'indirizzo: apri Atlante dal suo link (…ts.net), il controllo remoto è sulla porta 8443'); return; }
  G.open(u, '_blank', 'noopener');
}
// modulo chiesto dall'indirizzo dell'app (?x=video&url=… da Condividi e Comandi Rapidi, ?x=chat&c=… dalle notifiche).
// L'indirizzo può venire da un link di chiunque: non porta mai le richieste che nei moduli partono da sole (subito: lo
// scaricamento di x/video.html; cornice e gettone: la chiamata di x/chiamate.html), che lì restano da confermare con un tocco
const SOLO_DALL_APP = ['x', 'subito', 'cornice', 'gettone'];
function daIndirizzo(search) {
  const qs = new URLSearchParams(search), k = qs.get('x');
  if (!k) return null;
  SOLO_DALL_APP.forEach(n => qs.delete(n));
  const q = qs.toString();
  return {k, q:q ? '?' + q : ''};
}

/* ---------- window.AM: i comandi per le pagine dei moduli (x/kit.js li usa come AX.host) ---------- */
const iscritti = new Set();
function avvisaModuli() {
  if (!iscritti.size) return;
  const n = AM.now();
  iscritti.forEach(cb => { try { cb(n); } catch (e) { } });
}
function assoluto(u) { try { return u ? new URL(u, G.location.href).href : ''; } catch (e) { return ''; } }
const AM = G.AM = {
  // podcast, audiolibri, video: brani di passaggio (non entrano in libreria). items: [{id, url, title, artist, album, cover}]
  playExternal(items, start, from) {
    const ids = [];
    (items || []).forEach(it => {
      const t = it && A.lib.esterno({id:it.id || it.url, url:it.url, title:it.title, artist:it.artist, album:it.album, cover:it.cover, parlato:it.parlato});
      if (t) ids.push(t.id);
    });
    if (!ids.length) return;
    if (A.rc && A.rc.attivo()) A.rc.scegli(null);   // si ascolta qui
    A.motore.suona(ids, Math.max(0, Math.min(start || 0, ids.length - 1)), {da:from || '', mescola:false});
  },
  toggle() { A.motore.alterna(); },
  next() { A.motore.avanti(); },
  prev() { A.motore.indietro(); },
  seek(t) { A.motore.cerca(+t || 0); },
  now() {
    const st = A.motore.stato(), t = st.id && A.lib.brano(st.id);
    if (!t) return null;
    return {id:t.ext ? t.id.slice(2) : t.id, title:t.title, artist:t.artist || '', album:t.album || '', cover:assoluto(A.lib.copertina(t, 640)),
      playing:!!st.suona, ext:!!t.ext, t:st.t || 0, d:st.d || 0};
  },
  onChange(cb) { if (typeof cb !== 'function') return () => { }; iscritti.add(cb); return () => iscritti.delete(cb); },
  toast(m) { toast(m); },
  close() { chiudi(); },
  server() { return !!A.mac.su; },
  accesso() { A.chiediAccesso(); },
  // rilegge il catalogo del Mac: i brani nuovi (es. appena scaricati da «Cerca e scarica») compaiono e si salvano qui
  libreria() { return A.lib.catalogo(); },
  copie() { return copie(); },   // «Cerca e scarica» di un invitato: la copia del brano sul suo telefono
  // brani della libreria del Mac (id del catalogo, senza la «r»): quanti ne ha trovati
  suona(ids, start, from) {
    const L = (ids || []).map(x => 'r' + x).filter(x => A.lib.T.has(x));
    if (L.length) { if (A.rc && A.rc.attivo()) A.rc.scegli(null); A.motore.suona(L, start || 0, {da:from || '', mescola:false}); }
    return L.length;
  },
  dopo(id) { const x = 'r' + id; if (!A.lib.T.has(x)) return false; A.motore.aggiungi([x], true); return true; },
  // «Cerca e scarica» (24/12/2026): il brano appena scaricato dal Mac arriva subito su questo telefono (in testa alla coda)
  prendi(ids) {
    const L = (ids || []).map(x => 'r' + x).filter(x => A.lib.T.has(x) && !A.lib.sulTelefono(x));
    if (L.length) A.scarica.metti(L, {davanti:true});
    return L.length;
  },
  // con il Mac spento: la ricerca e il brano scelto, direttamente sul telefono (condivisi.js: il cloud cerca su YouTube
  // Music e dà il file; se il cloud non può cercare, YouTube Music o il catalogo di Apple Music dal telefono)
  cloudOk() { return !!(A.condivisi && A.cloudPronto() && !A.cloudGiu() && IO.ruolo !== 'invitato'); },
  // perché no: 'invitato' (con il Mac spento cerca e scarica solo Samuele), 'senza' (il telefono non ha ancora il gettone
  // del cloud: lo prende dal Mac), 'giu' (il cloud adesso non risponde), '' (si può)
  cloudNo() { return IO.ruolo === 'invitato' ? 'invitato' : !A.condivisi || !A.cloudPronto() ? 'senza' : A.cloudGiu() ? 'giu' : ''; },
  cercaRete(q) { return A.condivisi.trova(q); },
  scaricaRete(r) { return A.condivisi.scarica(r); },
  // l'ascolto prima di scaricare, come un brano di passaggio: l'anteprima di Apple subito (nel tocco), il file dal cloud
  // quando è arrivato (i lettori li ha già sbloccati il tocco che ha aperto il modulo)
  anteprimaRete(r) {
    const suona = url => {
      const id = r.fonte === 'it' ? 'it:' + r.id : r.fonte === 'sc' ? String(r.id) : 'yt:' + r.id;
      AM.playExternal([{id, url, title:r.titolo || 'Anteprima', artist:r.artista || '', album:r.album || '', cover:r.copertina || ''}], 0, 'Anteprima da internet');
      return true;
    };
    if (r && r.fonte === 'it') { try { return Promise.resolve(suona(A.condivisi.anteprimaApple(r))); } catch (e) { return Promise.reject(e); } }
    return A.condivisi.anteprima(r).then(suona);
  },
  // l'editor dell'interfaccia non c'è più (PROGETTO.md): la Gestione lo dice invece di non fare niente
  interfaccia() { toast('L\'interfaccia di Atlante Musica è nuova e uguale per tutti: non si modifica più da qui'); },
  interfacciaRicarica() { },
  // chiamate (sotto): AM.chiama(persona o [persone], video) apre la chiamata; true se è partita
  chiama(persone, video) {
    const L = [].concat(persone || []).filter(Boolean);
    return L.length ? apriChiamata('?chiama=' + encodeURIComponent(L.join(',')) + (video ? '&video=1' : '')) : false;
  },
  chiamataFinita() { chiudiChiamata(); },
  gettoneChiamata(g) { return gettoneValido(g); },
  dispositivo() { return A.dispositivo ? A.dispositivo.DEV.id : ''; },
  contestoAudio() { return contesto(); }
};

/* ---------- chiamate vocali e video (x/chiamate.html) ----------
   Il Mac mini fa da centralino (api/extra/chiamate…): l'app tiene aperta un'attesa lunga e, quando qualcuno chiama, apre
   la schermata della chiamata in una cornice sua, sopra l'app e i moduli. Durante la chiamata la musica va in pausa e
   poi riprende. Ad app chiusa la chiamata arriva come notifica (Web Push): toccandola l'app si apre e, se squilla
   ancora, la chiamata compare da sola. La cornice porta un gettone usa e getta: x/chiamate.html lo restituisce con
   AM.gettoneChiamata prima di chiamare o rispondere da sola, così parte senza tocchi solo la cornice aperta qui. */
const CH = {seq:null, aperta:false, musica:false, ctx:null, gettone:'', gira:false};
const chSi = () => IO.ruolo === 'proprietario' || IO.ruolo === 'invitato';   // la rete di casa senza nessuno dietro no
function cornice() {
  let d = $('xc');
  if (!d) {
    d = D.createElement('div'); d.id = 'xc'; d.hidden = true;
    d.style.cssText = 'position:fixed;inset:0;z-index:85;background:#1c1c1e';
    const f = D.createElement('iframe'); f.title = 'Chiamata';
    f.setAttribute('allow', 'camera; microphone; autoplay; screen-wake-lock; speaker-selection');
    f.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#1c1c1e';
    d.appendChild(f); D.body.appendChild(d);
  }
  return d;
}
function apriChiamata(q) {
  if (CH.aperta) return false;   // una chiamata alla volta
  CH.aperta = true;
  const st = A.motore.stato();
  CH.musica = !!st.id && !!st.voluta && !(A.rc && A.rc.attivo());
  if (CH.musica) A.motore.pausa();
  const d = cornice();
  CH.gettone = gettone();
  d.firstChild.src = 'x/chiamate.html' + q + (q.indexOf('?') >= 0 ? '&' : '?') + 'cornice=1&gettone=' + CH.gettone;
  d.hidden = false;
  A.diario('chiamata aperta', {musica:CH.musica});
  return true;
}
function gettone() {   // 128 bit a caso, in esadecimale
  const b = new Uint8Array(16);
  G.crypto.getRandomValues(b);
  return Array.from(b, x => (x < 16 ? '0' : '') + x.toString(16)).join('');
}
// la pagina della chiamata restituisce il gettone una volta sola: dopo (anche se era sbagliato) non vale più
function gettoneValido(g) {
  const ok = CH.aperta && !!CH.gettone && typeof g === 'string' && g === CH.gettone;
  CH.gettone = '';
  return ok;
}
function chiudiChiamata() {
  if (!CH.aperta) return;
  CH.aperta = false; CH.gettone = '';
  const d = $('xc');
  if (d) { d.hidden = true; d.firstChild.src = 'about:blank'; }   // via la pagina: microfono e fotocamera si spengono
  if (CH.ctx && CH.ctx.state === 'running') CH.ctx.suspend().catch(() => { });
  A.diario('chiamata chiusa', {musica:CH.musica});
  if (CH.musica) { CH.musica = false; if (!A.motore.stato().voluta) A.motore.riprendi(); }
}
// gli squilli nascono qui: un contesto audio SOLO PER GLI SQUILLI (la musica non ci passa mai), sbloccato dal primo
// tocco e subito sospeso: suona anche quando chiamano più tardi
function contesto() {
  const AC = G.AudioContext || G.webkitAudioContext;
  if (!AC) return null;
  if (!CH.ctx || CH.ctx.state === 'closed') { try { CH.ctx = new AC(); } catch (e) { CH.ctx = null; return null; } }
  if (CH.ctx.state !== 'running') CH.ctx.resume().catch(() => { });
  return CH.ctx;
}
function sblocca() {
  if (!chSi()) return;
  const c = contesto();
  if (!c) return;
  ['touchend', 'click'].forEach(n => G.removeEventListener(n, sblocca, true));
  setTimeout(() => { if (!CH.aperta) c.suspend().catch(() => { }); }, 300);
}
// chiamate in arrivo: un'attesa lunga come i comandi del telecomando; sul telefono in tasca si smette (arriva la notifica)
function chAvvia() { if (!CH.gira && chSi() && A.servito()) { CH.gira = true; ascoltaChiamate(); } }
async function ascoltaChiamate() {
  for (;;) {
    const id = A.dispositivo ? A.dispositivo.DEV.id : '';
    const tasca = D.hidden && (A.isIOS || (A.dispositivo && A.dispositivo.DEV.tipo === 'android'));
    if (G.navigator.onLine === false || !chSi() || !id || CH.aperta || tasca) { CH.seq = null; await A.pausa(1500); continue; }
    try {
      const x = await A.json(A.XAPI + 'chiamate/attendi?disp=' + encodeURIComponent(id) + (CH.seq != null ? '&dopo=' + CH.seq + '&attesa=25' : ''), {}, 35000);
      if (!x.ok || !x.j) { CH.seq = null; await A.pausa(x.status === 403 ? 60000 : 5000); continue; }
      const j = x.j;
      CH.seq = j.seq;
      if (!CH.aperta) guardaChiamate(j.chiamate || []);
      if (j.riprova) await A.pausa(j.riprova * 1000);   // troppe attese insieme da qui: il Mac dice quando riprovare
    } catch (e) { CH.seq = null; await A.pausa(5000); }
  }
}
function guardaChiamate(L) {
  const mio = A.dispositivo ? A.dispositivo.DEV.id : '';
  for (const c of L) {
    const io = c && c.stato !== 'finita' && (c.partecipanti || []).find(x => x.io);
    if (!io) continue;
    if (io.stato === 'squilla') { apriChiamata('?entrante=' + encodeURIComponent(c.id)); return; }
    // una chiamata rimasta aperta su questo dispositivo (app ricaricata a metà): si chiude, così gli altri non aspettano
    if (io.stato === 'dentro' && io.disp === mio) A.posta(A.XAPI + 'chiamate/' + encodeURIComponent(c.id) + '/chiudi', {disp:mio}, 8000).catch(() => { });
  }
}

/* ---------- avvio: dopo l'interfaccia (servono #xp, #xf, #xattesa) ---------- */
function avvia() {
  // i comandi del lettore cambiati: i moduli che li mostrano (podcast, audiolibri) si aggiornano; ogni secondo mentre suona
  ['suona', 'pausa', 'brano', 'metadati', 'fine'].forEach(n => A.motore.su(n, avvisaModuli));
  setInterval(() => { if (iscritti.size && A.motore.stato().suona) avvisaModuli(); }, 1000);
  ['touchend', 'click'].forEach(n => G.addEventListener(n, sblocca, {capture:true, passive:true}));
  // la notifica di un messaggio toccata: si apre la sua chat
  const sw = G.navigator.serviceWorker;
  if (sw) {
    sw.addEventListener('message', e => {
      const d = e.data || {};
      if (d.tipo === 'apri-chat') { if (A.ui && A.ui.tab) A.ui.tab('altro'); apri('chat', d.conv ? '?c=' + encodeURIComponent(d.conv) : ''); }
    });
    try { sw.startMessages(); } catch (e) { }
  }
  ioCarica();
  chAvvia();
  G.setInterval(() => { if (!D.hidden) ioCarica(); }, 10 * 60000);
}

// x/posizione.js gira qui nell'app (la condivisione dal vivo continua mentre si ascolta o si apre un altro modulo) e
// cerca nella pagina questi nomi, come nella vecchia app
Object.defineProperty(G, 'IO', {get: () => IO, configurable: true});
Object.defineProperty(G, 'xCur', {get: () => X.cur, set: v => { X.cur = String(v || ''); A.emetti('modulo', X.cur); }, configurable: true});
G.toast = m => toast(m);
G.fetchT = (u, o, ms) => A.fetchT(u, o, ms);
G.openX = (k, q) => apri(k, q);
G.closeNP = () => { if (A.ui && A.ui.chiudiLettore) A.ui.chiudiLettore(); };
G.setTab = t => { if (A.ui && A.ui.tab) A.ui.tab(t); };

A.moduli = {XMODS, XINVITATI, XGESTIONE, XCONDIVIDI, XIDEE, visibili, puoInvitare, trova, apri, chiudi, riprova, aperto: () => X.cur, daIndirizzo,
  remotoUrl, nuoveGestione, ioCarica, copie, avvia, chiamataAperta: () => CH.aperta, gettoneValido, apriChiamata, chiudiChiamata};
})(window);
