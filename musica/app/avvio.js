/* Atlante Musica – l'avvio: crea il motore con gli elementi <audio> (i due lettori della musica, uguali, e su iPhone e
   iPad il ponte), lo
   collega alla schermata bloccata e al sistema (app nascosta, chiamate e Siri, cuffie, primo tocco), ricorda la coda e
   il punto, prepara i brani dopo, si aggiorna da solo QUANDO LA MUSICA NON SERVE, e tiene la scatola nera per le
   chiusure improvvise. Gira per ultimo: le altre parti (dati, rete, interfaccia) sono già caricate. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls, D = G.document, N = G.navigator;

/* ---------- il quasi silenzio del ponte ----------
   10 s di WAV a 8 kHz, 16 bit, mono, campioni −1, 0, +1 (circa −90 dB: sotto la soglia dell'udito, ma non il silenzio
   digitale che iOS può trattare come «niente che suona"). Fatto qui, senza file da scaricare. */
function fruscio() {
  const n = 8000 * 10, b = new ArrayBuffer(44 + n * 2), v = new DataView(b);
  const s = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); s(36, 'data'); v.setUint32(40, n * 2, true);
  let x = 2463534242;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; v.setInt16(44 + i * 2, (x >>> 16) % 3 - 1, true); }
  return URL.createObjectURL(new Blob([b], {type: 'audio/wav'}));
}

/* ---------- la scatola nera: cosa faceva l'app se iOS l'ha chiusa all'improvviso ---------- */
const VIVO_PRIMA = ls.get('am-vivo', null);
const CHIUSA = !!(VIVO_PRIMA && !VIVO_PRIMA.uscita && VIVO_PRIMA.suona && Date.now() - (+VIVO_PRIMA.t || 0) < 6 * 3600e3);

/* ---------- la coda salvata ----------
   am-coda: i brani (riscritta quando cambia la coda); am-punto: brano e secondo (ogni 5 s mentre suona, e a ogni pausa).
   Dalla vecchia app: am-play {queue, orig, qi, shuffle, repeat, from, t}. */
function codaSalvata() {
  const c = ls.get('am-coda', null), p = ls.get('am-punto', null);
  if (c && Array.isArray(c.coda)) return Object.assign({}, c, p || {});
  const v = ls.get('am-play', null);
  if (v && Array.isArray(v.queue)) return {coda: v.queue, orig: v.shuffle ? v.orig : null, i: v.qi | 0, shuffle: !!v.shuffle, repeat: v.repeat, da: v.from || '', t: +v.t || 0};
  return null;
}
function ripristina(m) {
  const s = codaSalvata();
  if (!s || !s.coda.length) return false;
  const id = s.id || s.coda[s.i | 0];
  const coda = s.coda.filter(x => typeof x === 'string' && A.lib.brano(x));   // via i brani che qui non ci sono più
  if (!coda.length) return false;
  let i = coda.indexOf(id);
  const t = i >= 0 ? +s.t || 0 : 0;
  if (i < 0) i = Math.min(coda.length - 1, s.i | 0);
  const orig = s.shuffle && Array.isArray(s.orig) ? s.orig.filter(x => typeof x === 'string' && A.lib.brano(x)) : null;
  return m.ripristina({coda, orig, i, shuffle: !!orig, repeat: s.repeat, da: s.da, t});
}
function salvaCoda(m) {
  const st = m.stato();
  if (!st.coda.length) { ls.del('am-coda'); ls.del('am-punto'); return; }
  ls.set('am-coda', {coda: st.coda, orig: st.shuffle ? st.orig : null, shuffle: st.shuffle, repeat: st.repeat, da: st.da});
  salvaPunto(m);
}
function salvaPunto(m) {
  const st = m.stato();
  if (st.id) ls.set('am-punto', {i: st.i, id: st.id, t: Math.round(st.t * 10) / 10});
}

/* ---------- l'aggiornamento da solo ----------
   Sull'iPhone l'app torna dal sottofondo senza ricaricarsi e può restare per giorni alla versione vecchia. Al ritorno a
   schermo (e ogni 30 minuti) chiede al Mac la data di index.html (che cambia a ogni versione: gli script hanno la
   versione nel nome): se è cambiata si ricarica, MA SOLO SE LA MUSICA NON È VOLUTA, non c'è un modulo o una chiamata
   aperti e l'app è a schermo. Coda, punto e download riprendono da soli.
   Con il Mac che non risponde (24/12/2026) la versione nuova viene dalla copia dell'app su GitHub: la chiede il service
   worker (messaggio «specchio»), e quando l'ha messa nella copia offline lo dice («versione-nuova»): stessa regola. */
const VER = {v: '', nuova: false};
// '' = il Mac ha risposto senza la data (la password, un errore suo); null = il Mac non risponde (spento, fuori rete, o
// tailscale serve con il server della musica fermo: 502)
async function versione() {
  if (!A.servito()) return '';
  const c = new AbortController(), tm = setTimeout(() => c.abort(), 15000);   // un Mac spento può non rispondere per minuti
  try {
    const r = await fetch('index.html', {method: 'HEAD', cache: 'no-store', signal: c.signal});
    if (r.status >= 500) return null;
    return r.ok ? (r.headers.get('last-modified') || '') + '|' + (r.headers.get('content-length') || '') : '';
  } catch (e) { return null; } finally { clearTimeout(tm); }
}
async function controllaVersione() {
  const v = await versione();
  if (v === null) { specchio(); return; }
  if (!v) return;
  if (!VER.v) { VER.v = v; return; }
  if (v === VER.v) return;
  VER.nuova = true;
  try { N.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => { }); } catch (e) { }
  aggiorna();
}
// il Mac non risponde: il service worker guarda se nella copia dell'app su GitHub c'è una versione nuova (sw.js)
function specchio() {
  try { const c = A.servito() && N.serviceWorker && N.serviceWorker.controller; if (c) c.postMessage({tipo: 'specchio'}); } catch (e) { }
}
function aggiorna() {
  if (!VER.nuova || D.hidden) return;
  const st = A.motore.stato();
  if (st.voluta || st.suona || (A.moduli && (A.moduli.aperto() || A.moduli.chiamataAperta()))) return;   // si riprova dopo
  VER.nuova = false; ls.set('am-aggiornata', Date.now());
  A.diario('app aggiornata');
  salvaCoda(A.motore);
  ls.set('am-vivo', {uscita: 'aggiornamento', t: Date.now()});
  G.location.reload();
}

/* ---------- avvio ---------- */
async function avvia() {
  // IPHONE E IPAD: LA SESSIONE AUDIO «PLAYBACK» SUBITO, ALL'APERTURA: la musica suona a schermo bloccato e con il tasto
  // silenzioso, qualunque sia il modo in cui è partita
  if (A.isIOS) { try { if (N.audioSession) N.audioSession.type = 'playback'; } catch (e) { } }

  const lettore = D.getElementById('au'), lettore2 = D.getElementById('au2'), ponte = D.getElementById('auP');
  const fr = fruscio();
  if (ponte) { ponte.src = fr; ponte.loop = true; ponte.muted = false; }
  // il ponte solo su iPhone e iPad (come prima, 07/12): lì iOS sospende un'app nascosta che tace. Se mai disturbasse la
  // musica (un iOS che non lascia suonare due lettori insieme) si spegne per una settimana su questo dispositivo
  const PONTE_NO = 'am-ponte-no', SETTIMANA = 7 * 86400000;
  // la dissolvenza tra i brani (PROGETTO.md, «La dissolvenza»): 12 s, solo tra due brani sul telefono (il file con la
  // dissolvenza scritta dentro), mai per podcast e brani da fuori, né per brani corti. Se su questo telefono dà un guaio
  // (un lettore che ferma l'altro, uno che non parte o si ferma in secondo piano) si spegne da sola per una settimana:
  // solo con l'app nascosta, o del tutto
  const XF = A.dissolvenza = {
    SECONDI: 12, NO: 'am-dissolvenza-no', NASCOSTA_NO: 'am-dissolvenza-nascosta-no',
    accesa: () => ls.get('am-dissolvenza', true) !== false,
    scegli(on) { ls.set('am-dissolvenza', !!on); A.diario(on ? 'dissolvenza accesa' : 'dissolvenza spenta da te'); },
    fino: k => { const t = +ls.get(k, 0) || 0; return Date.now() - t < SETTIMANA ? t + SETTIMANA : 0; },   // la guardia: fino a quando
    secondi(a, b) {
      if (!lettore2 || !XF.accesa() || XF.fino(XF.NO) || (D.hidden && XF.fino(XF.NASCOSTA_NO))) return 0;
      const x = A.lib.brano(a), y = A.lib.brano(b);
      if (!x || !y || !A.fonti.sulTelefono(a) || !A.fonti.sulTelefono(b)) return 0;   // (podcast e brani da fuori non sono sul telefono)
      return (!(x.duration > 0) || x.duration >= 45) && (!(y.duration > 0) || y.duration >= 30) ? XF.SECONDI : 0;
    },
    spegni(tipo, m) {
      ls.set(tipo === 'tutto' ? XF.NO : XF.NASCOSTA_NO, Date.now());
      A.diario('dissolvenza spenta per una settimana su questo dispositivo', {tipo, m});
    }
  };
  const amb = {
    lettore, lettore2, ponte: A.isIOS && ponte ? ponte : null,
    ora: () => Date.now(),
    dopo: (f, ms) => setTimeout(f, ms), annulla: h => clearTimeout(h),
    nascosta: () => !!D.hidden,
    sessione: () => { try { return (N.audioSession && N.audioSession.state) || ''; } catch (e) { return ''; } },
    risolvi: (id, cb, piano) => A.fonti.risolvi(id, cb, piano),
    dissolvenza: (a, b) => XF.secondi(a, b),
    spegniDissolvenza: (tipo, m) => XF.spegni(tipo, m),
    rilascia: f => A.fonti.rilascia(f),
    fallita: (id, f, mot) => A.fonti.fallita(id, f, mot),
    sulTelefono: id => A.fonti.sulTelefono(id),
    raggiungibile: id => A.fonti.raggiungibile(id),
    silenzio: fr,
    diario: (t, d) => A.diario(t, d),
    ponteSpento: Date.now() - (+ls.get(PONTE_NO, 0) || 0) < SETTIMANA,
    spegniPonte: () => { ls.set(PONTE_NO, Date.now()); A.diario('ponte spento per una settimana su questo dispositivo'); }
  };
  const m = A.motore = G.AtlanteMotore.creaMotore(amb);
  // gli eventi del motore anche sul bus dell'app (interfaccia, testo, moduli)
  ['brano', 'coda', 'stato', 'suona', 'pausa', 'cercato', 'metadati', 'serveTocco', 'timer', 'fine'].forEach(n => m.su(n, x => A.emetti(n, x)));

  // la schermata bloccata, il Centro di Controllo, le cuffie, l'auto
  const sch = G.AtlanteMotore.collegaSchermata(m, N.mediaSession, {
    info(id) {
      const t = A.lib.brano(id);
      if (!t) return {};
      const c = A.lib.copertina(t, 640);
      let src = '';
      try { src = new URL(c || 'icon-512.png?v=2', G.location.href).href; } catch (e) { }
      return {title: t.title || '', artist: t.artist || '', album: t.album || '',
        artwork: src ? [c ? {src, sizes: '512x512'} : {src, sizes: '512x512', type: 'image/png'}] : []};
    },
    parlato: id => { const t = A.lib.brano(id); return !!(t && t.ext && t.parlato); },
    Metadata: G.MediaMetadata,
    ora: () => Date.now()
  });
  if (sch) A.su('copertina', () => sch.metadati());

  // il sistema: app nascosta o a schermo, interruzioni (telefonate, Siri, sveglie), cuffie, primo tocco
  D.addEventListener('visibilitychange', () => {
    m.visibilita();
    if (!D.hidden) { vivo(); controllaVersione(); if (!A.mac.su) A.lib.catalogo(); }
    else { salvaCoda(m); vivo(); }
  });
  try { if (N.audioSession) N.audioSession.addEventListener('statechange', () => m.sessioneCambiata()); } catch (e) { }
  try { if (N.mediaDevices && N.mediaDevices.addEventListener) N.mediaDevices.addEventListener('devicechange', () => m.dispositiviCambiati()); } catch (e) { }
  // ogni tocco: il motore sblocca i lettori la prima volta e, se la musica è voluta ma iOS ha chiesto un tocco, riparte
  ['touchend', 'click', 'keydown'].forEach(n => G.addEventListener(n, () => m.gesto(), {capture: true, passive: true}));
  G.addEventListener('online', () => { if (!A.mac.su) A.lib.catalogo(); });
  G.addEventListener('pagehide', () => { salvaCoda(m); ls.set('am-vivo', {uscita: 'pulita', t: Date.now()}); });

  // la coda: si ricorda (i brani quando cambia, il punto ogni 5 s e a ogni pausa)
  let codaT = 0;
  m.su('coda', () => { clearTimeout(codaT); codaT = setTimeout(() => salvaCoda(m), 800); });
  ['brano', 'pausa', 'cercato', 'posizione'].forEach(n => m.su(n, () => salvaPunto(m)));
  // i 3 brani dopo: il file sul telefono e il testo, prima che servano
  m.su('brano', () => {
    const st = m.stato(), dopo = [];
    for (let k = st.i + 1; k < st.coda.length && dopo.length < 3; k++) dopo.push(st.coda[k]);
    if (st.repeat === 'all') for (let k = 0; k < st.i && dopo.length < 3; k++) dopo.push(st.coda[k]);
    if (A.scarica) A.scarica.prossimi(dopo);
    if (A.testo) A.testo.prossimi(dopo);
  });
  m.su('tenuto', id => { if (A.scarica) A.scarica.tieni(id); });
  m.su('pausa', () => { if (VER.nuova) setTimeout(aggiorna, 5000); });   // messo in pausa e lasciato lì: si aggiorna
  // il Mac o il cloud tornano: la musica che aspettava la rete riparte subito (senza aspettare il prossimo tentativo)
  // il Mac dato per spento: il brano che aspettava i suoi dati passa subito al cloud o al prossimo sul telefono
  const riparti = () => { const st = m.stato(); if (st.voluta && st.attesa === 'rete') m.riprendi(); };
  A.su('mac', su => { if (su) riparti(); else m.fonteGiu('mac'); });
  A.su('cloud', riparti);

  // i dati sul telefono (libreria e playlist), poi la coda di prima. OGNI PASSO PER CONTO SUO: un pezzo che si inceppa
  // finisce nel diario e l'app parte lo stesso. L'INTERFACCIA ASPETTA I DATI AL PIÙ 1,5 s: un archivio lento (un iOS che
  // lo tiene bloccato) non lascia lo schermo vuoto, e intanto arriva il catalogo del Mac
  const passo = async (nome, f) => { try { return await f(); } catch (e) { A.diario('errore all\'avvio', {passo: nome, err: String(e && e.message || e)}); } };
  const dati = passo('libreria', () => A.lib.avvia()).then(() => passo('playlist', () => A.liste && A.liste.avvia()));
  await Promise.race([dati, A.pausa(1500)]);
  await passo('interfaccia', () => A.ui && A.ui.avvia());
  await passo('dispositivo', () => A.dispositivo && A.dispositivo.avvia());
  await passo('moduli', () => A.moduli && A.moduli.avvia());

  // il Mac: il catalogo subito, poi ogni 30 s finché non risponde (e ogni 10 minuti quando risponde: brani nuovi)
  A.lib.catalogo();
  setInterval(() => { if (!A.mac.su && !D.hidden) A.lib.catalogo(); }, 30000);
  setInterval(() => { if (A.mac.su && !D.hidden) A.lib.catalogo(); }, 10 * 60000);
  A.cloudAggiorna();

  // la coda di prima ha bisogno della libreria (i brani che qui non ci sono più si tolgono). Se intanto è già partito un
  // brano (archivio lento e un tocco su un brano del Mac), quello resta
  await dati;
  const ripresa = !!(await passo('coda', () => !m.stato().coda.length && ripristina(m)));
  // chiusa all'improvviso mentre suonava (iOS che chiude la pagina): si scrive nel diario e si riparte dallo stesso
  // punto; se iOS vuole un tocco, il lettore lo chiede («Tocca per riprendere»)
  if (CHIUSA) {
    A.diario('chiusura improvvisa', {prima: VIVO_PRIMA});
    if (ripresa) m.riprendi();
  }
  ls.set('am-vivo', {t: Date.now(), avvio: true});

  // la scatola nera, ogni 3 s
  setInterval(vivo, 3000);
  // l'aggiornamento da solo
  controllaVersione();
  setInterval(controllaVersione, 30 * 60000);
  // la copia offline dell'app (la musica è salvata a parte, in IndexedDB)
  if (A.servito() && N.serviceWorker) { try { N.serviceWorker.register('sw.js'); } catch (e) { } }
  // una versione nuova presa dalla copia su GitHub con il Mac spento (sw.js): come quando la dà il Mac
  try {
    if (N.serviceWorker) N.serviceWorker.addEventListener('message', e => { if (e.data && e.data.tipo === 'versione-nuova') { VER.nuova = true; aggiorna(); } });
  } catch (e) { }

  // modulo chiesto dall'indirizzo (?x=video&url=… da Condividi e Comandi Rapidi, ?x=chat&c=… dalle notifiche)
  await passo('indirizzo', () => {
    const da = A.moduli && A.moduli.daIndirizzo(G.location.search);
    if (da) { if (A.ui && A.ui.tab) A.ui.tab('altro'); A.moduli.apri(da.k, da.q); }
  });
  A.diario('avvio', {ripresa, ponte: !!amb.ponte && !amb.ponteSpento, ios: A.isIOS});
}
function vivo() {
  try {
    const st = A.motore.stato();
    // «karaoke»: aperto e acceso (se iOS chiude l'app così, a schermo, la guardia del karaoke lo alleggerisce). Non «testo»:
    // la vecchia app scriveva «testo» per il suo karaoke, e le sue chiusure non devono contare per questo
    ls.set('am-vivo', {t: Date.now(), suona: !!st.voluta && !(A.rc && A.rc.attivo()), id: st.id || '', pos: Math.round(st.t * 10) / 10,
      fonte: st.fonte, attesa: st.attesa, ponte: st.ponte, nascosta: !!D.hidden, mac: !!A.mac.su, x: A.moduli ? A.moduli.aperto() : '',
      karaoke: !!(A.testo && A.testo.attivo && A.testo.attivo())});
  } catch (e) { }
}

A.avvio = {avvia, ripristina, salvaCoda, codaSalvata, controllaVersione, fruscio, VER, vivo};
const parti = () => avvia().catch(e => A.diario('errore all\'avvio', {err: String(e && e.message || e)}));
if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', parti); else parti();
})(window);
