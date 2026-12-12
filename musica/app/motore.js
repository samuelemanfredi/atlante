/* Atlante Musica – il motore di riproduzione (vedi PROGETTO.md, «Le regole del motore»).
   Senza DOM e senza Promise proprie: tutto quello che tocca il mondo arriva da `amb` (il lettore, il ponte,
   l'orologio, le fonti dei brani), così server/test_motore.js lo fa girare su un iPhone simulato, anche dentro
   osascript sul Mac (dove le Promise non girano da sole).

   amb = {
     lettore, ponte          elementi <audio>: la musica e il ponte (quasi silenzio in giro continuo, src già messo)
     lettore2                il secondo lettore della musica, per la dissolvenza tra i brani (si danno il cambio)
     ora()                   millisecondi
     dopo(fn, ms) / annulla(h)
     nascosta()              l'app non si vede (altra app, schermo bloccato)
     sessione()              navigator.audioSession.state: 'active' | 'inactive' | 'interrupted' | ''
     risolvi(id, cb, piano)  cb([{fonte:'tel'|'mac'|'cloud'|'ext', url}, …]) nell'ordine in cui provarle; piano =
                             {entrata: s, uscita: s}: le dissolvenze da scrivere nel file sul telefono (la fonte torna con
                             uscita {da, fine}: secondi dalla fine; entrata: s; pulita(): lo stesso file senza l'entrata)
     dissolvenza(a, b)       secondi di dissolvenza dal brano a al brano b (0 = no: spenta, podcast, brano corto…)
     spegniDissolvenza(tipo, m)  la dissolvenza ha dato un problema: 'tutto' o 'nascosta' (solo in secondo piano)
     rilascia(fonte)         la fonte non serve più (un blob: si libera)
     fallita(id, fonte, m)   una fonte non ha funzionato (il Mac o il cloud si segnano come giù per un po')
     sulTelefono(id)         il brano è scaricato sul telefono
     raggiungibile(id)       c'è una fonte non segnata giù (telefono, Mac, cloud che ce l'ha)
     silenzio                url del quasi silenzio: sblocca il lettore al primo tocco quando non ha ancora un brano
     diario(tipo, dati)
     ponteSpento             true: su questo telefono il ponte disturbava la musica (si ricorda)
     spegniPonte()           lo ricorda per le volte dopo
   } */
(function (G) {
'use strict';

const BLOCCO_NASCOSTA = 4000;   // ms senza avanzare, nascosta: si cambia fonte (iOS sospende dopo circa 10 s di silenzio)
const BLOCCO_VISIBILE = 8000;
const PRIMO_AVVIO = 12000;      // un brano appena chiesto ha più tempo per arrivare (Mac lontano, cloud)
const TENTATIVO_MIN = 1000, TENTATIVO_MAX = 30000;
const PONTE_CONFLITTO = 700;    // una pausa della musica così vicina all'avvio del ponte: il ponte la disturba
const CUFFIE = 3000;            // cuffie staccate e pausa entro 3 s: pausa voluta
const SALVA_OGNI = 5000;
const SALTI_MAX = 12;           // brani saltati di fila senza suonare niente: si aspetta la rete
const RETE_RIPROVA = 30000;
const ARRESA = 15 * 60000;      // nascosta, musica voluta ma muta da 15 minuti: il ponte si spegne (la batteria)
const SISTEMA_TENTATIVI = 2;    // pausa dal sistema senza un perché, nascosta: si riprova al più 2 volte
const RISOLVI_PAUSA = 1500;     // la fonte del brano chiesto tarda: il brano di prima intanto si ferma
const ASCOLTO = 30, TENUTO = 10;
// la dissolvenza (vedi PROGETTO.md, «La dissolvenza»): il brano dopo parte sull'altro lettore e diventa «il brano»
// solo quando avanza davvero; se no niente dissolvenza, il cambio a fine brano di sempre
const PROVA_MAX = 3000;         // il lettore che entra deve avanzare entro 3 s
const AVANZA_MIN = 0.15;        // s: avanzato così, suona davvero
const CONFLITTO = 700;          // il lettore di adesso fermato dal sistema così vicino all'avvio dell'altro: si disturbano
const DOPO_PASSAGGIO = 15000;   // in secondo piano, un fermo del nuovo lettore entro 15 s dal passaggio è colpa sua

function creaMotore(amb) {
  const L1 = amb.lettore, L2 = amb.lettore2 || null, P = amb.ponte;
  let L = L1;   // il lettore della musica di adesso: con la dissolvenza i due lettori si danno il cambio
  const altro = () => (L === L1 ? L2 : L1);
  const S = {
    coda: [], orig: null, i: -1, shuffle: false, repeat: 'off', da: '',
    voluta: false, id: null, fonte: null, fonti: [], provati: {}, pos: 0, gen: 0,
    attesa: '', caricato: 0, giocando: false, giocaDa: 0, tent: 0, prossimo: 0,
    avanzato: 0, ultimoT: -1, ultimaMusica: 0, salti: 0, risolto2: false, riprovaRete: 0, fallendo: false,
    nostre: 0, sistema: 0, tentSistema: 0, cuffie: -1e15, interrotta: false, arreso: false, serveTocco: false,
    ponteVia: !!amb.ponteSpento, ponteAvvio: -1e15, ponteGiocando: false, ponteSbloccato: false,
    lettoreSbloccato: false, sbloccando: false,
    pronto: null, timerFino: 0, timerFine: false, salvato: 0, suonato: 0, contati: '', tic: null,
    xf: null, xfTimer: null, xfNoGen: -1, sbloccati: [], passatoA: -1e15
  };
  if (P) P.loop = true;   // il ponte gira in tondo
  const asc = {};
  const emetti = (tipo, x) => (asc[tipo] || []).slice().forEach(f => { try { f(x); } catch (e) { } });
  function su(tipo, f) { (asc[tipo] = asc[tipo] || []).push(f); return () => { asc[tipo] = (asc[tipo] || []).filter(g => g !== f); }; }
  const ora = () => amb.ora();
  const nascosta = () => !!amb.nascosta();
  const sessione = () => { try { return amb.sessione() || ''; } catch (e) { return ''; } };
  const tempo = () => { const t = +L.currentTime; return isFinite(t) && t > 0 ? t : 0; };
  const posizione = () => (L.readyState > 0 && tempo() > 0 ? tempo() : S.pos || 0);
  const ponteSuona = () => !!P && !P.paused;
  function diario(tipo, d) {
    try {
      amb.diario(tipo, Object.assign({id: S.id, f: S.fonte ? S.fonte.fonte : '', t: Math.round(tempo() * 10) / 10,
        p: L.paused ? 1 : 0, rs: L.readyState, n: nascosta() ? 1 : 0, s: sessione(), ponte: ponteSuona() ? 1 : 0,
        v: S.voluta ? 1 : 0}, d || {}));
    } catch (e) { }
  }
  const quando = p => p && typeof p.then === 'function';

  /* ---------- la coda ---------- */
  function prossimoIndice() {
    if (S.i + 1 < S.coda.length) return S.i + 1;
    return S.repeat === 'all' && S.coda.length ? 0 : -1;
  }
  function rilascia(f) { if (f) try { amb.rilascia(f); } catch (e) { } }
  function rilasciaLista(l) { (l || []).forEach(f => { if (f !== S.fonte) rilascia(f); }); }
  function scartaPronto() { if (S.pronto) { rilasciaLista(S.pronto.lista); S.pronto = null; } }
  function preparaProssimo() {   // le fonti del brano dopo, pronte per il cambio a fine brano (nello stesso istante)
    const j = prossimoIndice(), id = j >= 0 ? S.coda[j] : null;
    if (S.xf && S.xf.fase === 'prova') {   // il brano dopo sta già entrando sull'altro lettore
      if (id === S.xf.id) return;
      annullaDissolvenza('coda cambiata');
    }
    if (!id || id === S.id) { scartaPronto(); return; }
    if (S.pronto && S.pronto.id === id) return;
    scartaPronto();
    const pr = S.pronto = {id, lista: null};
    // nel file del brano dopo: la dissolvenza in entrata se quello di adesso ha la sua in uscita, e la sua in uscita
    const piano = {entrata: S.fonte && S.fonte.uscita ? secondi(S.id, id) : 0, uscita: uscitaPer(j)};
    amb.risolvi(id, lista => {
      if (S.pronto !== pr) { rilasciaLista(lista); return; }
      pr.lista = lista || [];
      if (S.voluta && !S.attesa && !L.paused) controllaDissolvenza();   // arrivato tardi: la dissolvenza parte adesso
    }, piano);
  }

  /* ---------- caricare un brano ---------- */
  function carica(i, pos, perche) {
    if (i < 0 || i >= S.coda.length) return;
    chiudiDissolvenza('cambio brano');
    S.i = i; S.id = S.coda[i]; S.pos = pos || 0; S.provati = {}; S.risolto2 = false; S.suonato = 0;
    S.attesa = ''; S.contati = '';
    const g = ++S.gen;
    diario('brano', {perche: perche || ''});
    emetti('brano', S.id); emetti('coda');
    const pr = S.pronto;
    if (pr && pr.id === S.id && pr.lista && pr.lista.length) { S.pronto = null; avviaLista(pr.lista, pos); return; }
    scartaPronto();
    S.attesa = 'risolvi'; S.caricato = ora();
    const h = amb.dopo(() => { if (g === S.gen && S.attesa === 'risolvi') ferma(); }, RISOLVI_PAUSA);
    amb.risolvi(S.id, lista => {
      amb.annulla(h);
      if (g !== S.gen) { rilasciaLista(lista); return; }
      S.attesa = '';
      avviaLista(lista || [], pos);
    }, {entrata: 0, uscita: uscitaPer(i)});
  }
  function avviaLista(lista, pos) {
    lista = lista.filter(f => f && f.url && !S.provati[f.url]);
    if (!lista.length) { saltaAvanti('nessuna fonte'); return; }
    S.fonti = lista.slice(1);
    usaFonte(lista[0], pos);
  }
  function usaFonte(f, pos, intatta) {
    chiudiDissolvenza('cambio fonte');
    const vecchia = S.fonte;
    let via = null;
    // il file con le dissolvenze scritte dentro serve solo per le dissolvenze: da capo, quello con la testa pulita; per
    // ripetere il brano (intatta), il file com'è
    if (cotta(f) && (intatta || (f.entrata && (pos || 0) < f.entrata))) { via = f; f = f.pulita(!!intatta); }
    S.fonte = f; S.provati[f.url] = 1; S.pos = pos || 0; S.gen++;
    S.caricato = S.avanzato = ora(); S.ultimoT = -1; S.giocando = false; S.attesa = ''; S.partito = false;
    if (S.nostreSblocco) { S.nostreSblocco = false; L.muted = false; }   // lo sblocco è finito: adesso è musica
    diario('fonte', {f: f.fonte, pos: Math.round(S.pos)});
    giro();
    L.src = f.url;
    if (S.pos > 0.5) { try { L.currentTime = S.pos; } catch (e) { } }
    if (vecchia && vecchia !== f) rilascia(vecchia);
    if (via && via !== vecchia) rilascia(via);
    emetti('stato');
    if (S.voluta) gioca('carica');
    aggiornaPonte();
  }
  function fonteFallita(motivo) {
    // chi avvisiamo può richiamarci subito (la libreria segna il Mac spento, l'avviso torna qui con fonteGiu): lo stesso
    // guasto si gestisce una volta sola, se no si ricorre fino a esaurire la pila e poi si salta un brano per livello
    if (S.fallendo) return;
    const pos = posizione();
    diario('fonte fallita', {m: motivo});
    S.fallendo = true;
    try { if (S.fonte) amb.fallita(S.id, S.fonte, motivo); } catch (e) { } finally { S.fallendo = false; }
    if (S.fonti.length) { const f = S.fonti.shift(); usaFonte(f, pos); return; }
    if (!S.risolto2) {   // le fonti di nuovo: il Mac o il cloud appena segnati giù non ci sono più, magari c'è altro
      S.risolto2 = true;
      const g = ++S.gen, id = S.id;
      S.attesa = 'risolvi'; S.caricato = ora();
      amb.risolvi(id, lista => {
        if (g !== S.gen) { rilasciaLista(lista); return; }
        S.attesa = '';
        avviaLista(lista || [], pos);
      });
      return;
    }
    saltaAvanti(motivo);
  }
  function saltaAvanti(motivo) {   // il brano non si può suonare: il prossimo che si può (prima quelli sul telefono)
    S.salti++;
    diario('salto', {m: motivo, salti: S.salti});
    const n = S.coda.length;
    if (S.salti > SALTI_MAX || !n) { aspettaRete(); return; }
    const cerca = ok => {
      for (let k = 1; k < Math.min(n, 400); k++) {
        const x = S.i + k;
        if (x >= n && S.repeat !== 'all') break;
        if (ok(S.coda[x % n])) return x % n;
      }
      return -1;
    };
    let j = cerca(id => amb.sulTelefono(id));   // prima un brano scaricato: suona sempre
    if (j < 0 && amb.raggiungibile) j = cerca(id => amb.raggiungibile(id));   // poi uno da una fonte non giù
    if (j < 0 && !amb.raggiungibile) j = prossimoIndice();
    if (j < 0 || j === S.i) { aspettaRete(); return; }   // senza rete si aspetta qui: il posto nella coda resta
    carica(j, 0, 'salto');
  }
  function aspettaRete() {
    diario('aspetto la rete');
    S.attesa = 'rete'; S.riprovaRete = ora() + RETE_RIPROVA;
    ferma();
    emetti('stato');
  }

  /* ---------- suonare e fermare ---------- */
  function gioca(perche) {
    if (!S.fonte || S.attesa) return;
    if (sessione() === 'interrupted') { S.interrotta = true; return; }
    if (S.giocando || (!L.paused && !L.ended)) return;
    L.muted = false;
    S.giocando = true; S.giocaDa = ora();
    const g = S.gen, el = L;
    diario('play', {perche: perche || ''});
    let p;
    try { p = L.play(); } catch (e) { S.giocando = false; rifiutato(e); return; }
    if (!quando(p)) { S.giocando = false; return; }
    p.then(() => { if (S.sbloccati.indexOf(el) < 0) S.sbloccati.push(el); if (g === S.gen) { S.giocando = false; S.tent = 0; } },
      e => { if (g !== S.gen) return; S.giocando = false; rifiutato(e); });
  }
  function rifiutato(e) {
    const n = (e && e.name) || 'Errore';
    diario('play rifiutato', {err: n});
    if (n === 'AbortError') return;   // la fonte è cambiata o qualcuno ha messo in pausa: niente da fare
    if (n === 'NotSupportedError') { fonteFallita('non supportata'); return; }
    if (n === 'NotAllowedError' && !nascosta()) { S.serveTocco = true; emetti('serveTocco', true); }
    S.tent++;
    S.prossimo = ora() + Math.min(TENTATIVO_MAX, TENTATIVO_MIN * Math.pow(2, S.tent - 1));
    emetti('stato');
  }
  function ferma() { chiudiDissolvenza('ferma'); if (!L.paused) { S.nostre++; try { L.pause(); } catch (e) { S.nostre--; } } }

  /* ---------- il ponte ---------- */
  // il ponte suona quando la musica è voluta ma non si sente: sempre con l'app nascosta, e con l'app aperta mentre il
  // brano arriva o è fermo (così uscendo dall'app in quel momento la sessione audio è già attiva: iOS non lascia
  // cominciare un suono a un'app nascosta)
  const musicaSiSente = () => !L.paused && !L.ended && L.readyState >= 3 && S.partito && ora() - S.avanzato < 1500;
  function ponteVoluto() {
    return !!P && !S.ponteVia && S.voluta && !S.arreso && sessione() !== 'interrupted' && (nascosta() || !musicaSiSente());
  }
  function aggiornaPonte() {
    if (!P) return;
    if (ponteVoluto()) {
      if (P.paused && !S.ponteGiocando) {
        S.ponteGiocando = true; S.ponteAvvio = ora(); P.loop = true;
        let p;
        try { p = P.play(); } catch (e) { S.ponteGiocando = false; return; }
        const fine = ok => e => { S.ponteGiocando = false; if (!ok) diario('ponte rifiutato', {err: e && e.name}); };
        if (quando(p)) p.then(fine(true), fine(false)); else S.ponteGiocando = false;
      }
    } else if (!P.paused && !S.sbloccando) { try { P.pause(); } catch (e) { } }
  }
  function spegniPonte() {   // per questa apertura; l'app lo ricorda per qualche giorno (amb.spegniPonte)
    S.ponteVia = true;
    diario('ponte spento: disturbava la musica');
    try { if (amb.spegniPonte) amb.spegniPonte(); } catch (e) { }
    try { P.pause(); } catch (e) { }
  }
  function sblocca() {   // al primo tocco: gli elementi possono poi suonare senza tocco (in secondo piano, da un comando)
    sbloccaAltro();
    if (P && !S.ponteSbloccato) {
      S.ponteSbloccato = true; S.sbloccando = true;
      try {
        const p = P.play();
        const fatto = () => { S.sbloccando = false; if (!ponteVoluto()) { try { P.pause(); } catch (e) { } } };
        if (quando(p)) p.then(fatto, () => { S.sbloccando = false; S.ponteSbloccato = false; }); else fatto();
      } catch (e) { S.sbloccando = false; S.ponteSbloccato = false; }
    }
    if (S.voluta && S.fonte && !S.attesa && (L.paused || L.ended)) {   // «tocca per riprendere»: il play vero, nel tocco
      S.giocando = false; S.lettoreSbloccato = true;
      gioca('tocco');
      return;
    }
    if (S.lettoreSbloccato || !L.paused || S.voluta) return;
    if (!S.fonte && !amb.silenzio) return;
    S.lettoreSbloccato = true;
    const m = L.muted;
    try {   // un play muto e subito fermo (senza brano: sul silenzio del ponte)
      L.muted = true;
      S.nostreSblocco = true;
      if (!S.fonte) L.src = amb.silenzio;
      const p = L.play();
      const fatto = () => {
        if (!S.nostreSblocco) return;
        S.nostreSblocco = false;
        if (!S.voluta) ferma();
        L.muted = false;
      };
      if (quando(p)) p.then(fatto, () => { if (S.nostreSblocco) { S.nostreSblocco = false; L.muted = false; } });
      else fatto();
    } catch (e) { L.muted = m; S.nostreSblocco = false; }
  }
  function sbloccaAltro() {   // il lettore della dissolvenza: un play muto sul quasi silenzio, subito fermo e vuoto
    const el = altro();
    // con la musica che suona no: dove due lettori non suonano insieme, quel play la fermerebbe
    if (!el || !amb.silenzio || S.sbloccati.indexOf(el) >= 0 || !el.paused || !L.paused || (S.xf && S.xf.el === el)) return;
    S.sbloccati.push(el);
    const libero = () => !(S.xf && S.xf.el === el);
    const via = ok => () => {
      if (!ok) S.sbloccati = S.sbloccati.filter(x => x !== el);
      if (!libero()) return;
      try { el.pause(); } catch (e) { }
      try { el.removeAttribute('src'); } catch (e) { }
      el.muted = false;
    };
    try {
      el.muted = true; el.loop = false;
      el.src = amb.silenzio;
      const p = el.play();
      // AbortError: fermato da un altro play nello stesso tocco, ma il tocco l'ha sbloccato lo stesso
      if (quando(p)) p.then(via(true), e => via(!!e && e.name === 'AbortError')()); else via(true)();
    } catch (e) { via(false)(); }
  }

  /* ---------- quello che fa il lettore ---------- */
  const on = (el, ev, f) => el.addEventListener(ev, f);
  // ogni evento di tutti e due i lettori: quelli del lettore di adesso al motore, quelli dell'altro alla dissolvenza
  const deck = (ev, f) => [L1, L2].forEach(el => { if (el) on(el, ev, e => { if (el === L) f(e); else daAltro(el, ev); }); });
  deck('play', () => {
    if (S.nostreSblocco) return;
    if (!S.voluta && !S.giocando) { S.voluta = true; diario('play da fuori'); }   // es. iOS che riprende dopo una telefonata
    emetti('stato');
  });
  deck('playing', () => {
    if (S.nostreSblocco) return;
    const t = ora();
    S.avanzato = S.ultimaMusica = t; S.tent = 0; S.sistema = 0; S.tentSistema = 0; S.arreso = false; S.partito = true;
    if (S.serveTocco) { S.serveTocco = false; emetti('serveTocco', false); }
    diario('suona');
    emetti('suona'); emetti('stato');
    preparaProssimo();
    amb.dopo(aggiornaPonte, 1600);   // con l'app aperta il ponte si ferma appena la musica si sente
  });
  deck('pause', () => {
    if (S.nostreSblocco) return;
    if (S.nostre > 0) { S.nostre--; emetti('pausa'); emetti('stato'); return; }
    if (L.ended) return;   // fine del brano: arriva «ended»
    emetti('pausa'); emetti('stato');
    if (!S.voluta) return;
    const t = ora();
    if (S.xf && S.xf.fase === 'prova' && t - S.xf.t0 < CONFLITTO && sessione() !== 'interrupted') {   // l'altro lettore ha fermato questo
      annullaDissolvenza('conflitto', 'tutto');
      // come una pausa dal sistema (se sono le cuffie staccate, resta una pausa), ma si riparte subito
      S.sistema = t; S.tentSistema = 0; S.tent = 0; S.prossimo = t + TENTATIVO_MIN;
      amb.dopo(() => { if (S.voluta && S.sistema && !S.attesa && (L.paused || L.ended) && ora() - S.cuffie > CUFFIE) gioca('dopo la dissolvenza'); }, 400);
      return;
    }
    chiudiDissolvenza('pausa');
    if (t - S.cuffie < CUFFIE) { S.voluta = false; diario('pausa: cuffie staccate'); aggiornaPonte(); emetti('stato'); return; }
    if (!S.ponteVia && P && t - S.ponteAvvio < PONTE_CONFLITTO) { spegniPonte(); gioca('dopo il ponte'); return; }
    if (sessione() === 'interrupted') { S.interrotta = true; diario('pausa: interruzione'); aggiornaPonte(); return; }
    S.sistema = t; S.tentSistema = 0; S.tent = 0; S.prossimo = t + TENTATIVO_MIN;
    diario('pausa dal sistema');
    dopoPassaggio('pausa dal sistema');
  });
  deck('ended', () => {
    annullaDissolvenza('finito prima');
    diario('fine brano');
    contaAscolto(true);
    if (S.timerFine) {
      S.timerFine = false; S.voluta = false; emetti('timer', null);
      const j = prossimoIndice();
      if (j >= 0) carica(j, 0, 'timer'); else emetti('stato');
      return;
    }
    if (S.repeat === 'one') {
      // il file con le dissolvenze scritte non gira da solo: da qui gira il file com'è (senza sfumare a ogni giro)
      if (cotta(S.fonte)) { diario('ripeti: il file com\'è'); usaFonte(S.fonte, 0, true); return; }
      try { L.currentTime = 0; } catch (e) { } gioca('ripeti'); return;
    }
    const j = prossimoIndice();
    if (j < 0) { S.voluta = false; diario('fine della coda'); emetti('fine'); if (S.coda.length) carica(0, 0, 'fine coda'); return; }
    carica(j, 0, 'avanti');
  });
  deck('error', () => {
    if (!S.fonte || !L.error) return;
    fonteFallita('errore ' + (L.error.code || '?'));
  });
  deck('loadedmetadata', () => {
    if (S.pos > 0.5 && Math.abs(tempo() - S.pos) > 1) { try { L.currentTime = S.pos; } catch (e) { } }
    emetti('metadati'); emetti('stato');
  });
  deck('waiting', () => diario('aspetta dati'));
  deck('stalled', () => diario('dati fermi'));
  if (P) on(P, 'pause', () => { if (ponteVoluto() && !S.sbloccando) diario('ponte fermato da fuori'); });

  /* ---------- ascolti: 10 s (il brano resta sul telefono), 30 s o la fine (conta come ascoltato) ---------- */
  function contaAscolto(fine) {
    const d = +L.duration;
    if (!S.id) return;
    if (S.contati.indexOf('t') < 0 && (S.suonato >= TENUTO || fine)) { S.contati += 't'; emetti('tenuto', S.id); }
    if (S.contati.indexOf('a') < 0 && (S.suonato >= ASCOLTO || (isFinite(d) && d > 0 && S.suonato >= d / 2) || fine)) {
      S.contati += 'a'; emetti('ascoltato', S.id);
    }
  }

  /* ---------- il guardiano: una volta al secondo ---------- */
  function tic() {
    S.tic = null;
    try { guarda(); } catch (e) { diario('guardiano: errore', {err: String(e && e.message || e)}); }
    S.tic = amb.dopo(tic, 1000);
  }
  function guarda() {
    const t = ora(), nasc = nascosta(), ct = tempo();
    if (S.ultimoT < 0) S.ultimoT = ct;   // appena caricato o spostato: si comincia a misurare da qui
    else if (!L.paused && L.readyState >= 3 && Math.abs(ct - S.ultimoT) > 0.05) {
      const dt = ct - S.ultimoT;
      if (dt > 0 && dt < 3) { S.suonato += dt; contaAscolto(false); }
      S.ultimoT = ct; S.avanzato = S.ultimaMusica = t;
      if (S.suonato > 2) S.salti = 0;
    }
    if (S.timerFino && t >= S.timerFino) { S.timerFino = 0; diario('timer'); pausa(); emetti('timer', null); }
    if (S.voluta && !S.arreso) {
      if (sessione() === 'interrupted') S.interrotta = true;
      else if (S.attesa === 'rete') {
        if (t >= S.riprovaRete) { S.salti = 0; S.provati = {}; carica(S.i, posizione(), 'riprovo la rete'); }
      } else if (S.attesa === 'risolvi') {
        if (t - S.caricato > PRIMO_AVVIO) { S.attesa = ''; diario('fonti in ritardo'); saltaAvanti('fonti in ritardo'); }
      } else if (L.paused || L.ended) {
        const fermoSistema = S.sistema && nasc && S.tentSistema >= SISTEMA_TENTATIVI;
        if (!S.giocando && t >= S.prossimo && !fermoSistema && S.fonte) {
          if (S.sistema) S.tentSistema++;
          gioca('guardiano');
        }
      } else {
        const limite = S.partito ? (nasc ? BLOCCO_NASCOSTA : BLOCCO_VISIBILE) : PRIMO_AVVIO;   // appena chiesto: più tempo
        if (t - S.avanzato > limite) { dopoPassaggio('fermo'); fonteFallita('fermo'); }
        else controllaDissolvenza();
      }
      if (nasc && t - S.ultimaMusica > ARRESA && !S.arreso) { S.arreso = true; diario('mi arrendo: niente musica da 15 minuti'); }
    }
    if (S.xf && S.xf.fase === 'suona') {   // il brano che esce: via appena finita la sua parte che si sente
      const U = S.xf.el, d = +U.duration, fine = S.xf.fonte && S.xf.fonte.uscita ? S.xf.fonte.uscita.fine : 0;
      if (U.paused || U.ended || (d > 0 && +U.currentTime >= d - fine + 0.3)) chiudiUscente('finito');
    }
    aggiornaPonte();
    if (S.id && t - S.salvato >= SALVA_OGNI) { S.salvato = t; emetti('posizione', {id: S.id, t: posizione(), suona: !L.paused}); }
  }

  /* ---------- la dissolvenza tra i brani (vedi PROGETTO.md, «La dissolvenza») ----------
     I file sul telefono hanno la dissolvenza scritta dentro (in uscita nella coda, in entrata nella testa): i due
     lettori suonano a volume pieno. 12 s prima della fine (più il silenzio in fondo) il brano dopo parte sull'altro
     lettore; diventa «il brano» solo quando avanza davvero (fase «prova»), poi quello che esce finisce la sua coda
     (fase «suona") e si chiude. Un rifiuto, un lettore che non parte, uno che ferma l'altro: niente dissolvenza, il
     cambio di sempre a fine brano, e la dissolvenza si spegne da sola (in secondo piano o del tutto) per una settimana. */
  function secondi(a, b) { try { return L2 && a && b && a !== b && amb.dissolvenza ? Math.max(0, +amb.dissolvenza(a, b) || 0) : 0; } catch (e) { return 0; } }
  function dopoIndice(j) {   // il brano che viene dopo il brano j
    if (j < 0) return -1;
    if (j + 1 < S.coda.length) return j + 1;
    return S.repeat === 'all' && S.coda.length ? 0 : -1;
  }
  function cotta(f) { return !!(f && f.pulita && (f.entrata || f.uscita)); }   // un file con una dissolvenza scritta dentro
  function giro() {   // «ripeti il brano»: il lettore gira da solo, senza buchi, ma solo un file senza dissolvenze dentro
    L.loop = S.repeat === 'one' && !S.timerFine && !cotta(S.fonte);
  }
  function uscitaPer(i) {   // la dissolvenza da scrivere in fondo al brano i (verso il suo brano dopo)
    if (!L2 || S.timerFine || S.repeat === 'one') return 0;
    const k = dopoIndice(i);
    return k >= 0 && S.coda[k] !== S.coda[i] ? secondi(S.coda[i], S.coda[k]) : 0;
  }
  function controllaDissolvenza() {   // dal guardiano: è ora di far entrare il brano dopo?
    const f = S.fonte, d = +L.duration;
    if (S.xf || !L2 || !f || !f.uscita || !(d > 0) || !isFinite(d) || L.paused || L.ended || !S.partito || S.xfNoGen === S.gen) return;
    const t0 = Math.max(0, d - f.uscita.da), ct = tempo();
    if (ct < t0 - 1.2 || ct >= d - f.uscita.fine - 1) return;   // non ancora, o troppo tardi: finisce da solo
    if (ct < t0) {   // fra poco: un timer preciso
      if (!S.xfTimer) S.xfTimer = amb.dopo(() => { S.xfTimer = null; if (S.voluta && !S.attesa) controllaDissolvenza(); }, Math.max(10, (t0 - ct) * 1000));
      return;
    }
    if (!S.voluta || S.attesa || S.timerFine || S.repeat === 'one' || sessione() === 'interrupted') return;
    const j = prossimoIndice(), id = j >= 0 ? S.coda[j] : null, pr = S.pronto;
    if (!id || id === S.id || !pr || pr.id !== id || !pr.lista || !pr.lista.length) return;
    // il brano dopo entra solo dal file con la sua entrata scritta (un MP3 sul telefono): se no (un M4A, il file non
    // scritto in tempo) quello di adesso finisce la sua uscita e il brano dopo parte come sempre, alla fine
    if (!(pr.lista[0] && pr.lista[0].entrata > 0)) return;
    const X = secondi(S.id, id);
    if (X > 0) avviaDissolvenza(j, id, ct - t0, X);
  }
  function avviaDissolvenza(j, id, pos, X) {
    const D = altro(), lista = S.pronto.lista.filter(f => f && f.url);
    if (!D || !lista.length) return;
    S.pronto = null;
    const f = lista[0], x = S.xf = {fase: 'prova', el: D, id, j, fonte: f, resto: lista.slice(1), t0: ora(), pos0: pos, nasc: nascosta(), h: null};
    diario('dissolvenza: parte', {verso: id, pos: Math.round(pos * 10) / 10, X});
    let p;
    try {
      D.loop = false; D.muted = false;
      D.src = f.url;
      if (pos > 0.2) { try { D.currentTime = pos; } catch (e) { } }
      p = D.play();
    } catch (e) { annullaDissolvenza('rifiutata: ' + ((e && e.name) || '?')); return; }
    if (quando(p)) p.then(() => { if (S.xf === x) provaDissolvenza(); }, e => { if (S.xf === x) annullaDissolvenza('rifiutata: ' + ((e && e.name) || '?')); });
    if (S.xf === x) x.h = amb.dopo(provaDissolvenza, 250);
  }
  function provaDissolvenza() {   // il lettore che entra avanza? allora il passaggio
    const x = S.xf;
    if (!x || x.fase !== 'prova') return;
    amb.annulla(x.h); x.h = null;
    const D = x.el, ct = +D.currentTime || 0;
    if (!D.paused && D.readyState >= 3 && ct >= x.pos0 + AVANZA_MIN) { passaggio(); return; }
    if (ora() - x.t0 > PROVA_MAX) { annullaDissolvenza('non parte'); return; }
    x.h = amb.dopo(provaDissolvenza, 250);
  }
  function annullaDissolvenza(perche, guardia) {   // fase «prova»: il brano dopo torna pronto per il cambio di sempre
    const x = S.xf;
    if (!x || x.fase !== 'prova') return;
    S.xf = null; amb.annulla(x.h);
    try { x.el.pause(); } catch (e) { }
    try { x.el.removeAttribute('src'); } catch (e) { }
    const rotta = perche === 'errore';
    diario('dissolvenza annullata', {m: perche});
    // non ha funzionato: per questo brano niente altri tentativi (una pausa voluta, un salto sì: si riprova)
    if (/^(rifiutata|non parte|errore|conflitto|pausa dal sistema)/.test(perche)) S.xfNoGen = S.gen;
    const lista = rotta ? x.resto : [x.fonte].concat(x.resto);
    if (rotta) rilascia(x.fonte);
    if (!S.pronto && lista.length && S.coda[prossimoIndice()] === x.id) S.pronto = {id: x.id, lista}; else rilasciaLista(lista);
    // le guardie: un conflitto spegne tutto; un rifiuto o un lettore che non parte in secondo piano, solo lì
    if (!guardia && !rotta && perche !== 'finito prima' && perche !== 'coda cambiata' && sessione() !== 'interrupted' &&
        (x.nasc || nascosta()) && /^(rifiutata|non parte|pausa dal sistema)/.test(perche)) guardia = 'nascosta';
    if (guardia) spegniDissolvenza(guardia, perche);
  }
  function spegniDissolvenza(tipo, perche) {
    diario('dissolvenza spenta', {tipo, m: perche});
    try { if (amb.spegniDissolvenza) amb.spegniDissolvenza(tipo, perche); } catch (e) { }
  }
  function dopoPassaggio(cosa) {   // in secondo piano, il nuovo lettore si ferma subito dopo il passaggio: colpa della dissolvenza
    if (ora() - S.passatoA < DOPO_PASSAGGIO && nascosta()) { S.passatoA = -1e15; spegniDissolvenza('nascosta', 'dopo il passaggio: ' + cosa); }
  }
  function passaggio() {   // il brano dopo suona: adesso è lui il brano, quello di prima finisce la sua coda sull'altro lettore
    const x = S.xf, j = prossimoIndice();
    if (j !== x.j || S.coda[j] !== x.id || S.timerFine || S.repeat === 'one' || !S.voluta) { annullaDissolvenza('coda cambiata'); return; }
    amb.annulla(x.h);
    contaAscolto(true);
    const U = L, fa = S.fonte, da = S.id;
    L = x.el;
    S.i = j; S.id = x.id; S.fonte = x.fonte; S.fonti = x.resto; S.provati = {}; S.provati[x.fonte.url] = 1;
    S.pos = tempo(); S.gen++; S.risolto2 = false; S.suonato = 0; S.contati = ''; S.attesa = ''; S.giocando = false; S.partito = true;
    S.caricato = S.avanzato = S.ultimaMusica = ora(); S.ultimoT = -1; S.tent = 0; S.sistema = 0; S.tentSistema = 0; S.salti = 0;
    S.passatoA = ora();
    L.loop = false;
    if (S.sbloccati.indexOf(L) < 0) S.sbloccati.push(L);
    const resto = Math.max(1, (+U.duration || 0) - (+U.currentTime || 0));
    const y = S.xf = {fase: 'suona', el: U, fonte: fa, h: null};
    y.h = amb.dopo(() => { if (S.xf === y) chiudiUscente('tempo'); }, (resto + 2) * 1000);
    diario('dissolvenza', {da});
    emetti('brano', S.id); emetti('coda'); emetti('suona'); emetti('stato');
    preparaProssimo();
    aggiornaPonte();
  }
  function chiudiUscente(perche) {   // fase «suona»: il brano di prima ha finito (o non serve più)
    const x = S.xf;
    if (!x || x.fase !== 'suona') return;
    S.xf = null; amb.annulla(x.h);
    try { x.el.pause(); } catch (e) { }
    try { x.el.removeAttribute('src'); } catch (e) { }
    rilascia(x.fonte);
    diario('dissolvenza finita', {m: perche});
  }
  function chiudiDissolvenza(perche) { if (S.xf) { if (S.xf.fase === 'prova') annullaDissolvenza(perche); else chiudiUscente(perche); } }
  function daAltro(el, ev) {   // un evento del lettore che non è quello di adesso
    const x = S.xf;
    if (!x || x.el !== el) return;
    if (x.fase === 'prova') {
      if (ev === 'error') annullaDissolvenza('errore');
      else if (ev === 'playing') provaDissolvenza();
      else if (ev === 'loadedmetadata') { if (x.pos0 > 0.2 && Math.abs((+el.currentTime || 0) - x.pos0) > 1) { try { el.currentTime = x.pos0; } catch (e) { } } }
      else if (ev === 'pause') {
        if (sessione() === 'interrupted') annullaDissolvenza('interruzione');
        else annullaDissolvenza('pausa dal sistema', nascosta() || x.nasc ? 'nascosta' : 'tutto');
      }
    } else if (ev === 'ended' || ev === 'error' || ev === 'pause') {   // a fine file arriva «pause» e poi «ended»: è la fine
      chiudiUscente(ev === 'error' ? 'errore' : ev === 'ended' || el.ended ? 'finito' : 'pausa');
    }
  }

  /* ---------- quello che chiede chi usa l'app ---------- */
  function suona(ids, i, opz) {
    opz = opz || {};
    ids = (ids || []).filter(x => typeof x === 'string' && x);
    if (!ids.length) return false;
    i = Math.max(0, Math.min(ids.length - 1, i | 0));
    S.da = opz.da || '';
    S.salti = 0; S.attesa = ''; S.arreso = false; S.sistema = 0; S.tent = 0; S.prossimo = 0;
    if (opz.mescola != null) S.shuffle = !!opz.mescola;
    if (opz.ripeti) S.repeat = opz.ripeti;
    if (S.shuffle) {   // opz.caso: «Casuale» su tutta la lista (nessun brano scelto); se no il brano scelto per primo
      S.orig = ids.slice();
      const scelto = ids[i], resto = ids.slice(0, i).concat(ids.slice(i + 1));
      S.coda = opz.caso ? mischia(ids) : [scelto].concat(mischia(resto));
      i = 0;
    } else { S.orig = null; S.coda = ids.slice(); }
    S.voluta = opz.pausa ? false : true;
    scartaPronto();
    carica(i, opz.t || 0, 'suona');
    emetti('coda'); emetti('stato');
    aggiornaPonte();
    return true;
  }
  function mischia(a) {
    a = a.slice();
    for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); const x = a[k]; a[k] = a[j]; a[j] = x; }
    return a;
  }
  function vaiA(k) { if (k < 0 || k >= S.coda.length) return; S.voluta = true; S.salti = 0; S.attesa = ''; carica(k, 0, 'scelto'); aggiornaPonte(); }
  function avanti() {
    if (!S.coda.length) return;
    S.salti = 0; S.attesa = '';
    const j = prossimoIndice();
    if (j < 0) { S.voluta = false; ferma(); carica(0, 0, 'fine coda'); emetti('fine'); aggiornaPonte(); return; }
    carica(j, 0, 'avanti');
    aggiornaPonte();
  }
  function indietro() {
    if (!S.coda.length) return;
    if (tempo() > 3 || S.i <= 0) { cerca(0); if (S.voluta) gioca('indietro'); return; }
    S.salti = 0; S.attesa = '';
    carica(S.i - 1, 0, 'indietro');
  }
  function pausa() {
    S.voluta = false; S.sistema = 0;
    diario('pausa voluta');
    ferma(); aggiornaPonte(); emetti('stato');
  }
  function riprendi() {
    if (!S.coda.length) return;
    S.voluta = true; S.sistema = 0; S.tent = 0; S.prossimo = 0; S.arreso = false; S.salti = 0;
    diario('riprendi');
    if (S.attesa === 'rete' || !S.fonte) { S.attesa = ''; S.provati = {}; carica(Math.max(0, S.i), posizione(), 'riprendi'); }
    else gioca('riprendi');
    aggiornaPonte(); emetti('stato');
  }
  const alterna = () => (S.voluta && !L.paused ? pausa() : riprendi());
  function cerca(t) {
    t = +t; if (!isFinite(t)) return;
    chiudiDissolvenza('cerca');
    const d = +L.duration;
    t = Math.max(0, isFinite(d) && d > 0 ? Math.min(t, d - 0.25) : t);
    if (S.fonte && S.fonte.entrata && S.fonte.pulita && t < S.fonte.entrata) {   // nella testa scritta per entrare in dissolvenza
      diario('testa pulita', {pos: Math.round(t)});
      usaFonte(S.fonte, t);
      emetti('cercato', t); emetti('stato');
      return;
    }
    S.pos = t; S.avanzato = ora();
    try { L.currentTime = t; } catch (e) { }
    S.ultimoT = -1;
    emetti('cercato', t); emetti('stato');
  }
  function mescola(on) {
    on = !!on; if (on === S.shuffle) return;
    S.shuffle = on;
    const cur = S.coda[S.i];
    if (on) {
      S.orig = S.coda.slice();
      const resto = S.coda.filter((x, k) => k !== S.i);
      S.coda = (cur ? [cur] : []).concat(mischia(resto)); S.i = cur ? 0 : -1;
    } else if (S.orig) {
      S.coda = S.orig; S.orig = null;
      const k = S.coda.indexOf(cur); S.i = k >= 0 ? k : 0;
    }
    scartaPronto(); preparaProssimo();
    emetti('coda'); emetti('stato');
  }
  function ripeti(modo) {
    S.repeat = modo === 'all' || modo === 'one' ? modo : 'off';
    giro();
    preparaProssimo(); emetti('coda'); emetti('stato');
  }
  function aggiungi(ids, subito) {   // subito: «Riproduci dopo» (dopo il brano di adesso), se no in fondo alla coda
    ids = (ids || []).filter(x => typeof x === 'string' && x);
    if (!ids.length) return;
    if (!S.coda.length) { suona(ids, 0, {pausa: !S.voluta}); return; }
    const k = subito ? S.i + 1 : S.coda.length;
    S.coda.splice.apply(S.coda, [k, 0].concat(ids));
    if (S.orig) S.orig = S.orig.concat(ids);
    preparaProssimo(); emetti('coda');
  }
  function togli(k) {
    if (k < 0 || k >= S.coda.length || k === S.i) return;
    S.coda.splice(k, 1);
    if (k < S.i) S.i--;
    preparaProssimo(); emetti('coda');
  }
  function togliDopo() {   // «Svuota la coda»: via in un colpo tutto quello che viene dopo il brano di adesso
    const n = S.coda.length - S.i - 1;
    if (S.i < 0 || n <= 0) return 0;
    S.coda.length = S.i + 1;
    if (S.orig) S.orig = S.coda.slice();   // spegnendo «Casuale» quello tolto non torna
    preparaProssimo(); emetti('coda');
    return n;
  }
  function sposta(da, a) {
    if (da === a || da < 0 || a < 0 || da >= S.coda.length || a >= S.coda.length) return;
    const x = S.coda.splice(da, 1)[0];
    S.coda.splice(a, 0, x);
    if (da === S.i) S.i = a; else if (da < S.i && a >= S.i) S.i--; else if (da > S.i && a <= S.i) S.i++;
    preparaProssimo(); emetti('coda');
  }
  function timer(x) {   // minuti, 'fine' (alla fine del brano), 0 = niente
    S.timerFino = typeof x === 'number' && x > 0 ? ora() + x * 60000 : 0;
    S.timerFine = x === 'fine';
    giro();
    emetti('timer', S.timerFine ? 'fine' : S.timerFino || null);
  }
  function ripristina(st) {   // la coda salvata: il brano e il punto, fermo (si riparte con un tocco)
    st = st || {};
    const coda = (st.coda || []).filter(x => typeof x === 'string' && x);
    if (!coda.length) return false;
    S.coda = coda; S.orig = Array.isArray(st.orig) && st.orig.length ? st.orig.slice() : null;
    S.shuffle = !!st.shuffle && !!S.orig; S.repeat = st.repeat === 'all' || st.repeat === 'one' ? st.repeat : 'off';
    S.da = st.da || ''; S.voluta = false;
    carica(Math.max(0, Math.min(coda.length - 1, st.i | 0)), +st.t || 0, 'ripristino');
    return true;
  }
  function svuota() {
    S.voluta = false; ferma(); scartaPronto(); chiudiDissolvenza('svuota');
    S.coda = []; S.orig = null; S.i = -1; S.id = null; S.gen++;
    if (S.fonte) { const f = S.fonte; S.fonte = null; try { L.removeAttribute ? L.removeAttribute('src') : (L.src = ''); } catch (e) { } rilascia(f); }
    aggiornaPonte(); emetti('brano', null); emetti('coda'); emetti('stato');
  }
  function volume(v) { v = +v; if (isFinite(v)) [L1, L2].forEach(el => { if (el) try { el.volume = Math.max(0, Math.min(1, v)); } catch (e) { } }); emetti('stato'); }

  /* ---------- quello che dice il sistema ---------- */
  function visibilita() {
    const nasc = nascosta();
    diario(nasc ? 'nascosta' : 'visibile');
    if (!nasc) {
      S.sistema = 0; S.tentSistema = 0; S.arreso = false; S.tent = 0; S.prossimo = 0;
      if (S.attesa === 'rete') S.riprovaRete = 0;
      if (S.voluta && (L.paused || L.ended)) gioca('visibile');
    }
    aggiornaPonte();
  }
  function sessioneCambiata() {
    const s = sessione();
    diario('sessione', {stato: s});
    if (s === 'interrupted') S.interrotta = true;
    else if (S.interrotta) {
      S.interrotta = false; S.sistema = 0; S.tentSistema = 0; S.tent = 0; S.prossimo = 0;
      if (S.voluta && (L.paused || L.ended)) gioca('dopo l\'interruzione');
    }
    aggiornaPonte();
  }
  // il Mac (o il cloud) è appena stato dato per spento: un brano che aspetta i suoi dati da lì passa subito alla fonte
  // dopo, senza aspettare i 12 s del primo avvio. Uno che suona già (dai dati arrivati) continua: se si ferma, ci pensa
  // il guardiano
  function fonteGiu(tipo) {
    if (!S.voluta || !S.fonte || S.fonte.fonte !== tipo || S.attesa || S.partito) return;
    fonteFallita(tipo + ' spento');
  }
  function dispositiviCambiati() {
    const t = ora();
    S.cuffie = t;
    if (S.sistema && t - S.sistema < CUFFIE && L.paused) { S.voluta = false; S.sistema = 0; diario('pausa: cuffie staccate'); aggiornaPonte(); emetti('stato'); }
  }

  function stato() {
    const d = +L.duration;
    return {coda: S.coda, orig: S.orig, i: S.i, id: S.id, shuffle: S.shuffle, repeat: S.repeat, da: S.da,
      voluta: S.voluta, suona: !L.paused && !L.ended, t: posizione(), d: isFinite(d) && d > 0 ? d : 0,
      attesa: S.attesa, serveTocco: S.serveTocco, fonte: S.fonte ? S.fonte.fonte : '', ponte: ponteSuona(),
      ponteVia: S.ponteVia, timer: S.timerFine ? 'fine' : S.timerFino || 0, interrotta: S.interrotta,
      dissolvenza: S.xf ? S.xf.fase : ''};
  }

  S.tic = amb.dopo(tic, 1000);
  return {suona, vaiA, avanti, indietro, pausa, riprendi, alterna, cerca, mescola, ripeti, aggiungi, togli, togliDopo, sposta,
    timer, ripristina, svuota, volume, gesto: sblocca, visibilita, sessioneCambiata, dispositiviCambiati, fonteGiu, stato, su,
    prossimo: () => { const j = prossimoIndice(); return j >= 0 ? S.coda[j] : null; },
    lettore: () => L, interno: S};
}

/* ---------- schermata bloccata, Centro di Controllo, cuffie, auto (navigator.mediaSession) ----------
   opz = {info(id) → {title, artist, album, artwork:[{src, sizes, type}]}, parlato(id), Metadata, ora()} */
function collegaSchermata(m, ms, opz) {
  if (!ms) return null;
  const metti = (a, f) => { try { ms.setActionHandler(a, f); } catch (e) { } };
  let ultima = null;
  function registra() {
    const st = m.stato(), parlato = !!(st.id && opz.parlato && opz.parlato(st.id));
    metti('play', () => m.riprendi());
    metti('pause', () => m.pausa());
    metti('stop', () => m.pausa());
    metti('seekto', d => { if (d && isFinite(d.seekTime)) m.cerca(d.seekTime); });
    if (parlato) {   // podcast e audiolibri: ±15 s (iOS non mostra insieme ⏮ ⏭ e i salti)
      metti('previoustrack', null); metti('nexttrack', null);
      metti('seekbackward', d => m.cerca(m.stato().t - ((d && d.seekOffset) || 15)));
      metti('seekforward', d => m.cerca(m.stato().t + ((d && d.seekOffset) || 15)));
    } else {
      metti('seekbackward', null); metti('seekforward', null);
      metti('previoustrack', () => m.indietro());
      metti('nexttrack', () => m.avanti());
    }
  }
  function metadati() {
    const st = m.stato();
    if (!st.id) return;
    const i = (opz.info && opz.info(st.id)) || {};
    try {
      ms.metadata = new opz.Metadata({title: i.title || '', artist: i.artist || '', album: i.album || '', artwork: i.artwork || []});
    } catch (e) { }
  }
  function posizione(forza) {
    const st = m.stato(), d = st.d;
    if (!(d > 0) || !isFinite(d)) return;
    const t = Math.max(0, Math.min(st.t, d)), adesso = opz.ora();
    if (!forza && ultima && ultima.d === d) {
      const atteso = ultima.t + (ultima.suona ? (adesso - ultima.ora) / 1000 : 0);
      if (Math.abs(atteso - t) < 1.5 && ultima.suona === st.suona) return;
    }
    ultima = {d, t, ora: adesso, suona: st.suona};
    try { ms.setPositionState({duration: d, playbackRate: 1, position: t}); } catch (e) { }
  }
  m.su('brano', () => { ultima = null; metadati(); registra(); });
  m.su('suona', () => { registra(); try { ms.playbackState = 'playing'; } catch (e) { } posizione(true); });
  m.su('pausa', () => { try { ms.playbackState = 'paused'; } catch (e) { } posizione(true); });
  m.su('cercato', () => posizione(true));
  m.su('metadati', () => posizione(true));
  m.su('posizione', () => posizione(false));
  registra(); metadati();
  return {registra, metadati, posizione};
}

G.AtlanteMotore = {creaMotore, collegaSchermata};
})(typeof window !== 'undefined' ? window : globalThis);
