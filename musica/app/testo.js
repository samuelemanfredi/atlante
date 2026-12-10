/* Atlante Musica – il testo sincronizzato (karaoke), come in Apple Music.
   Il testo lo dà il Mac (api/extra/testi, vedi x/CONTRATTO.md) e resta sul telefono (IndexedDB «am-testi») per quando
   il Mac non risponde; mentre un brano suona si prende anche quello dei prossimi tre. La riga cantata è accesa, la luce
   scorre sulle parole al tempo del canto. SENZA BLOCCHI: si disegna solo mentre il testo si vede, un fotogramma alla
   volta leggendo il tempo del lettore; il motore non ne sa niente. Un tocco su una riga porta la musica lì; scorrendo
   con il dito si legge liberamente e dopo 4 s si torna alla riga cantata. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const ANTICIPO = 0.25, PAUSA = 4, LIBERO = 4000;
const LINGUE = [['it', 'Italiano'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['de', 'Deutsch'], ['pt', 'Português'],
  ['nl', 'Nederlands'], ['ca', 'Català'], ['ro', 'Română'], ['pl', 'Polski'], ['cs', 'Čeština'], ['hu', 'Magyar'], ['sv', 'Svenska'],
  ['da', 'Dansk'], ['no', 'Norsk'], ['fi', 'Suomi'], ['el', 'Ελληνικά'], ['tr', 'Türkçe'], ['ru', 'Русский'], ['uk', 'Українська'],
  ['hr', 'Hrvatski'], ['sq', 'Shqip'], ['ar', 'العربية'], ['he', 'עברית'], ['hi', 'हिन्दी'], ['zh', '中文'], ['ja', '日本語'],
  ['ko', '한국어'], ['vi', 'Tiếng Việt'], ['id', 'Bahasa Indonesia'], ['th', 'ไทย']];
const X = {el: null, k: '', j: null, righe: [], riga: -2, libero: 0, raf: 0, vis: false, poll: 0, chiesti: new Map(), rifare: false,
  scelta: ls.get('am-trad', 'auto'), ritardo: +ls.get('am-testo-ritardo', 0) || 0, avanti: new Set(), occupato: false};

/* ---------- tempi (senza DOM: lo provano le prove) ---------- */
function righe(j) {   // le righe con tempo, in ordine; la fine di ogni riga (dalla fonte, se no la riga dopo)
  const R = ((j && j.righe) || []).filter(r => r && typeof r.testo === 'string');
  const conT = R.filter(r => typeof r.t === 'number' && isFinite(r.t)).sort((a, b) => a.t - b.t);
  if (conT.length < R.length / 2) return {tempo: false, R};
  for (let i = 0; i < conT.length; i++) {
    const r = conT[i], dopo = conT[i + 1];
    const P = r.parole || [], ultima = P.length ? P[P.length - 1] : null;
    r.fine = typeof r.fine === 'number' ? r.fine : dopo ? (ultima ? Math.min(dopo.t, (ultima.fine || ultima.t + 1.5)) : dopo.t) : (ultima ? (ultima.fine || ultima.t + 1.5) : r.t + 5);
  }
  return {tempo: true, R: conT};
}
function rigaDi(R, t) {   // l'ultima riga già cominciata (un attimo prima), -1 prima della prima
  let lo = 0, hi = R.length - 1, k = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (R[m].t - ANTICIPO <= t) { k = m; lo = m + 1; } else hi = m - 1; }
  return k;
}
function luce(P, fine, t) {   // quanto è accesa ogni parola della riga: [0..1]
  return P.map((p, i) => {
    const a = p.t, b = p.fine || (P[i + 1] ? P[i + 1].t : fine);
    if (t <= a) return 0;
    if (t >= b || b <= a) return 1;
    return (t - a) / (b - a);
  });
}
const trad = () => {
  if (X.scelta !== 'auto') return X.scelta || '';
  const c = String(G.navigator.language || '').toLowerCase().split(/[-_]/)[0], x = {nb: 'no', nn: 'no', iw: 'he', in: 'id'}[c] || c;
  return LINGUE.some(l => l[0] === x) ? x : 'en';
};

/* ---------- da dove: il brano di questo dispositivo o di quello comandato ---------- */
function brano() {
  const rc = A.rc && A.rc.attivo() ? A.rc.stato() : null;
  if (rc) { const b = rc.brano || {}; return b.titolo ? {sid: b.sid || '', titolo: b.titolo, artista: b.artista || '', album: b.album || '', durata: b.durata || 0} : null; }
  const st = A.motore.stato(), t = st.id && A.lib.brano(st.id);
  if (!t) return null;
  return {sid: t.remote ? t.sid : '', titolo: t.title, artista: t.artist || '', album: t.album || '', durata: t.duration || st.d || 0};
}
function chiave(b) { return b.sid ? 's:' + b.sid : 'e:' + A.low(b.titolo) + '|' + A.low(b.artista); }
function url(b, conPos) {
  const lingua = trad(), q = [];
  if (lingua) q.push('lingua=' + lingua);
  if (b.sid) {
    if (conPos) q.push('pos=' + Math.round(tempo()));
    return A.XAPI + 'testi/' + encodeURIComponent(b.sid) + (q.length ? '?' + q.join('&') : '');
  }
  return A.XAPI + 'testi?titolo=' + encodeURIComponent(b.titolo) + '&artista=' + encodeURIComponent(b.artista) + '&album=' +
    encodeURIComponent(b.album) + '&durata=' + Math.round(b.durata || 0) + (lingua ? '&lingua=' + lingua : '');
}
function tempo() {
  if (A.rc && A.rc.attivo()) return A.rc.tempo();
  return A.motore.stato().t;
}

/* ---------- caricare ---------- */
async function chiedi(b) {
  const k = chiave(b);
  if (X.chiesti.has(k)) return X.chiesti.get(k);
  const p = (async () => {
    try {
      const x = await A.json(url(b, true), {}, 25000);
      if (x.ok && x.j && x.j.stato) {
        if (x.j.allineamento !== 'dal vivo' && x.j.stato !== 'nessuno') A.archivio.salvaTesto(k, x.j);
        return x.j;
      }
    } catch (e) { }
    return (await A.archivio.testo(k)) || {stato: 'errore'};
  })();
  X.chiesti.set(k, p);
  p.finally(() => setTimeout(() => X.chiesti.delete(k), 1500));
  return p;
}
async function aggiorna(forza) {
  if (!X.vis || !X.el) return;
  const b = brano();
  if (!b) { X.k = ''; mostra({stato: 'nessun brano'}, ''); return; }
  const k = chiave(b);
  if (k !== X.k || forza) {
    if (k !== X.k) {
      X.k = k; X.j = null; mostra({stato: 'carico'}, k);
      // quello già sul telefono si vede subito: il Mac può metterci fino a 25 s a non rispondere
      A.archivio.testo(k).then(c => { if (c && X.k === k && X.j && X.j.stato === 'carico') mostra(c, k); });
    }
    const j = await chiedi(b);
    if (X.k !== k) return;
    if (j.stato === 'errore' && X.j && X.j.stato !== 'carico') return;   // resta quello sul telefono
    mostra(j, k);
  }
  clearTimeout(X.poll);
  const j = X.j, tr = j && j.traduzione;
  // il testo che si scrive mentre si ascolta (o la traduzione) si richiede solo mentre si guarda: al ritorno riparte
  if (j && !G.document.hidden && (j.allineamento === 'dal vivo' || (tr && tr.stato === 'in corso'))) X.poll = setTimeout(() => aggiorna(true), j.allineamento === 'dal vivo' ? 2000 : 3000);
}
function mostra(j, k) {
  if (k && X.k !== k) return;
  const uguale = X.j && j && X.j.v && j.v === X.j.v && JSON.stringify(X.j.traduzione || null) === JSON.stringify(j.traduzione || null) && X.j.stato === j.stato;
  X.j = j;
  if (uguale && !X.rifare) return;
  if (G.document.hidden) { X.rifare = true; return; }   // a schermo spento non si disegna: lo si fa al ritorno
  X.rifare = false;
  const L = X.el, su = L.scrollTop;
  const {tempo: conTempo, R} = j && j.stato === 'ok' ? righe(j) : {tempo: false, R: []};
  X.righe = conTempo ? R : [];
  X.riga = -2;
  const tr = j && j.traduzione && Array.isArray(j.traduzione.righe) ? j.traduzione.righe : null;
  const tutte = j && j.stato === 'ok' ? (conTempo ? R : (j.righe || [])) : [];
  let h = '';
  if (!j || j.stato !== 'ok') {
    const msg = {carico: 'Carico il testo…', 'nessun brano': '', strumentale: 'Brano strumentale', errore: 'Il testo non si può caricare: il Mac non risponde',
      nessuno: j && j.allineamento === 'dal vivo' ? 'Il Mac sta scrivendo il testo mentre ascolti…' : 'Nessun testo per questo brano'}[j && j.stato] || 'Nessun testo';
    h = '<p class="vuoto">' + A.esc(msg) + '</p>';
  } else {
    const fonti = (j.righe || []);
    tutte.forEach((r, i) => {
      const P = conTempo && r.parole && r.parole.length ? r.parole : null;
      const corpo = P ? P.map((p, w) => '<span class="w" data-w="' + w + '">' + A.esc(p.testo) + '</span>').join('') : A.esc(r.testo || '…');
      const ti = tr ? tr[fonti.indexOf(r)] : '';
      h += '<p class="r' + (conTempo ? ' t' : '') + (/[֐-ࣿ]/.test(r.testo) ? ' rtl' : '') + '" data-i="' + i + '">' + corpo +
        (ti && ti !== r.testo ? '<span class="tr">' + A.esc(ti) + '</span>' : '') + '</p>';
    });
    const nota = [j.fonte === 'voce' ? 'Trascritto dalla voce' : j.fonte === 'lrclib' ? 'Testo da LRCLIB' : j.fonte === 'file' ? 'Testo dal file del brano' : '',
      !conTempo ? 'Senza tempi' : '', j.traduzione && j.traduzione.stato === 'in corso' ? 'Traduzione in corso…' : ''].filter(Boolean).join(' · ');
    if (nota) h += '<p class="nota">' + A.esc(nota) + '</p>';
  }
  L.innerHTML = h;
  L.scrollTop = su;
  L.classList.toggle('senza-tempo', !conTempo);
  disegna(true);
}

/* ---------- disegnare: solo mentre si vede ---------- */
function disegna(subito) {
  // un solo giro di disegno alla volta: chi lo richiama (testo nuovo, ritorno a schermo) toglie quello in attesa
  if (X.raf) G.cancelAnimationFrame(X.raf);
  X.raf = 0;
  if (!X.vis || !X.el || G.document.hidden) return;
  const R = X.righe;
  if (!R.length) return;   // testo senza tempi (o nessun testo): niente da muovere
  const L = X.el, t = tempo() + X.ritardo, i = rigaDi(R, t);
  if (i !== X.riga || subito) {
    L.querySelectorAll('.r.on').forEach(p => p.classList.remove('on'));
    const p = i >= 0 ? L.querySelector('.r[data-i="' + i + '"]') : null;
    const pausa = i >= 0 && R[i + 1] && R[i + 1].t - R[i].fine >= PAUSA && t > R[i].fine;
    L.classList.toggle('pausa', !!pausa);
    if (p && !pausa) p.classList.add('on');
    X.riga = i;
    // scorre solo il riquadro del testo (scrollIntoView su iPhone sposta anche la pagina sotto)
    if (p && Date.now() - X.libero > LIBERO) {
      const su = Math.max(0, p.offsetTop - L.clientHeight / 2 + p.offsetHeight / 2);
      try { L.scrollTo({top: su, behavior: subito ? 'auto' : 'smooth'}); } catch (e) { L.scrollTop = su; }
    }
  }
  if (i >= 0 && R[i].parole && R[i].parole.length) {
    const p = L.querySelector('.r[data-i="' + i + '"]');
    if (p) {
      const q = luce(R[i].parole, R[i].fine, t), W = p.children;
      for (let w = 0; w < q.length && w < W.length; w++) W[w].style.setProperty('--p', (q[w] * 100).toFixed(1) + '%');
    }
  }
  X.raf = G.requestAnimationFrame(() => disegna(false));
}
function apri(el) {
  X.el = el; X.vis = true;
  if (!el._testo) {
    el._testo = true;
    el.addEventListener('click', e => {
      const p = e.target.closest && e.target.closest('.r.t');
      if (!p) return;
      const r = X.righe[+p.dataset.i];
      if (!r) return;
      const t = Math.max(0, r.t - 0.1);
      if (A.rc && A.rc.attivo()) A.rc.comanda('seek', {t}); else { A.motore.cerca(t); if (!A.motore.stato().voluta) A.motore.riprendi(); }
      X.libero = 0;
    });
    const libero = () => { X.libero = Date.now(); };
    el.addEventListener('touchmove', libero, {passive: true});
    el.addEventListener('wheel', libero, {passive: true});
  }
  aggiorna(false);
  disegna(true);
}
function chiudi() { X.vis = false; clearTimeout(X.poll); if (X.raf) G.cancelAnimationFrame(X.raf); X.raf = 0; }
function sceltaLingua(c) { X.scelta = c; ls.set('am-trad', c); X.k = ''; X.chiesti.clear(); aggiorna(true); }
function sincronia(passo) {   // ±0,1 s; null = di nuovo a zero
  X.ritardo = passo == null ? 0 : Math.max(-3, Math.min(3, Math.round((X.ritardo + passo) * 100) / 100));
  ls.set('am-testo-ritardo', X.ritardo);
  X.riga = -2;
  return X.ritardo;
}
// i testi dei prossimi brani, sul telefono per quando il Mac non c'è (uno alla volta, solo con il Mac collegato)
async function prossimi(ids) {
  if (X.occupato || !A.mac.su) return;
  X.occupato = true;
  try {
    for (const id of ids || []) {
      const t = A.lib.brano(id);
      if (!t || !t.remote || X.avanti.has(id)) continue;
      X.avanti.add(id);
      const k = 's:' + t.sid;
      if (await A.archivio.testo(k)) continue;
      try {
        const x = await A.json(A.XAPI + 'testi/' + encodeURIComponent(t.sid), {}, 20000);
        if (x.ok && x.j && (x.j.stato === 'ok' || x.j.stato === 'strumentale') && x.j.allineamento !== 'dal vivo') A.archivio.salvaTesto(k, x.j);
      } catch (e) { }
    }
  } finally { X.occupato = false; }
}
A.su('brano', () => { if (X.vis) aggiorna(false); });
A.su('rc', () => { if (X.vis) aggiorna(false); });
if (G.document && G.document.addEventListener) G.document.addEventListener('visibilitychange', () => {
  if (G.document.hidden || !X.vis) return;
  if (X.rifare) mostra(X.j, X.k);   // il testo arrivato a schermo spento (brano cambiato in tasca)
  aggiorna(false);
  disegna(true);
});

A.testo = {apri, chiudi, aggiorna, sceltaLingua, sincronia, prossimi, righe, rigaDi, luce, LINGUE, lingua: trad,
  scelta: () => X.scelta, ritardo: () => X.ritardo, aperto: () => X.vis};
})(window);
