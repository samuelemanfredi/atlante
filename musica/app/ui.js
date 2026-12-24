/* Atlante Musica – l'interfaccia: le schede Libreria, Cerca e Altro; il lettore (piccolo in basso e grande, con il
   testo sincronizzato e la coda); le schede delle azioni; «Riproduci su» (gli altri dispositivi); il timer; lo stato.
   DISEGNA SOLO CON L'APP A SCHERMO, e la musica (app/motore.js) non dipende da niente di qui: un errore o una lentezza
   dell'interfaccia non può fermare la musica. Le liste lunghe (22 000 brani) disegnano solo le righe sullo schermo. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls, D = G.document, $ = id => D.getElementById(id), esc = A.esc;
const M = () => A.motore;
const RC = () => !!(A.rc && A.rc.attivo());
const num = n => Number(n || 0).toLocaleString('it');
const nBrani = n => (n === 1 ? '1 brano' : num(n) + ' brani');
const durata = s => { s = Math.round(s || 0); const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? h + ' h ' + m + ' min' : m + ' min'; };
const gb = b => (b / 1e9).toLocaleString('it', {maximumFractionDigits: 1}) + ' GB';

/* ---------- icone ---------- */
const S = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const STELLA = 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z';
const RIPETI = '<path ' + S + ' d="M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4"/>';
const IC = {
  play: '<path fill="currentColor" d="M7 4.8v14.4c0 .8.9 1.3 1.6.9l11.3-7.2c.6-.4.6-1.4 0-1.8L8.6 3.9C7.9 3.5 7 4 7 4.8z"/>',
  pause: '<rect fill="currentColor" x="6" y="4" width="4.2" height="16" rx="1.2"/><rect fill="currentColor" x="13.8" y="4" width="4.2" height="16" rx="1.2"/>',
  next: '<path fill="currentColor" d="M2.5 6.6v10.8c0 .7.8 1.1 1.4.7l7.6-5.1v4.4c0 .7.8 1.1 1.4.7l8.2-5.4c.5-.4.5-1.1 0-1.5l-8.2-5.4c-.6-.4-1.4 0-1.4.7V11L3.9 5.9c-.6-.4-1.4 0-1.4.7z"/>',
  prev: '<path fill="currentColor" d="M21.5 6.6v10.8c0 .7-.8 1.1-1.4.7L12.5 13v4.4c0 .7-.8 1.1-1.4.7l-8.2-5.4c-.5-.4-.5-1.1 0-1.5l8.2-5.4c.6-.4 1.4 0 1.4.7V11l7.6-5.1c.6-.4 1.4 0 1.4.7z"/>',
  shuffle: '<path ' + S + ' d="M3 7h3c2.2 0 3.4 1 4.5 2.8l3 4.4C14.6 16 15.8 17 18 17h3M18 14l3 3-3 3M3 17h3c1.5 0 2.6-.5 3.4-1.4M14.6 8.4C15.4 7.5 16.5 7 18 7h3M18 4l3 3-3 3"/>',
  repeat: RIPETI,
  repeat1: RIPETI + '<text x="12" y="15.2" font-size="8" font-weight="800" text-anchor="middle" fill="currentColor" font-family="-apple-system,Arial">1</text>',
  more: '<circle fill="currentColor" cx="5" cy="12" r="1.9"/><circle fill="currentColor" cx="12" cy="12" r="1.9"/><circle fill="currentColor" cx="19" cy="12" r="1.9"/>',
  star: '<path ' + S + ' d="' + STELLA + '"/>',
  starOn: '<path fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" d="' + STELLA + '"/>',
  down: '<path ' + S + ' d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/>',
  cloud: '<path ' + S + ' d="M7 18.5a4.5 4.5 0 0 1-.4-9 6 6 0 0 1 11.5 1.4 4 4 0 0 1-.6 7.6z"/>',
  check: '<path ' + S + ' d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path ' + S + ' d="M6 6l12 12M18 6L6 18"/>',
  trash: '<path ' + S + ' d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
  plus: '<path ' + S + ' d="M12 5v14M5 12h14"/>',
  coda: '<path ' + S + ' d="M4 6h16M4 12h16M4 18h10"/>',
  testo: '<path ' + S + ' d="M5 4.5h14a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1zM8 9h8M8 12h5"/>',
  airplay: '<path ' + S + ' d="M6 17H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-1"/><path fill="currentColor" d="M12 13.5l5.5 7h-11z"/>',
  dispositivi: '<rect ' + S + ' x="6" y="2.5" width="12" height="19" rx="2"/><circle ' + S + ' cx="12" cy="14.5" r="3"/><circle fill="currentColor" cx="12" cy="7.2" r="1.2"/>',
  timer: '<path ' + S + ' d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  indietro: '<path ' + S + ' d="M15 5l-7 7 7 7"/>',
  avanti: '<path ' + S + ' d="M9 5l7 7-7 7"/>',
  giu: '<path ' + S + ' d="M5 9l7 7 7-7"/>',
  cerca: '<circle ' + S + ' cx="11" cy="11" r="7"/><path ' + S + ' d="M20 20l-4-4"/>',
  nota: '<path ' + S + ' d="M9 18V6l10-2v12"/><circle ' + S + ' cx="6" cy="18" r="3"/><circle ' + S + ' cx="16" cy="16" r="3"/>',
  libreria: '<path ' + S + ' d="M5 4v16M9.5 4v16M14 5l4.5 15"/>',
  altro: '<rect ' + S + ' x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect ' + S + ' x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect ' + S + ' x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect ' + S + ' x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
  telefono: '<rect ' + S + ' x="6" y="2.5" width="12" height="19" rx="2.5"/><path ' + S + ' d="M10.5 18.5h3"/>',
  computer: '<rect ' + S + ' x="3" y="4" width="18" height="12" rx="1.5"/><path ' + S + ' d="M8 20h8M12 16v4"/>',
  album: '<rect ' + S + ' x="3.5" y="3.5" width="17" height="17" rx="2.5"/><circle ' + S + ' cx="12" cy="12" r="3.5"/>',
  artista: '<circle ' + S + ' cx="12" cy="8" r="4"/><path ' + S + ' d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  playlist: '<path ' + S + ' d="M4 6h11M4 11h11M4 16h6M18 17.5V8l3-1"/><circle ' + S + ' cx="15.8" cy="17.5" r="2.2"/>',
  matita: '<path ' + S + ' d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4"/>',
  maniglia: '<path ' + S + ' d="M5 9h14M5 15h14"/>',
  info: '<circle ' + S + ' cx="12" cy="12" r="9"/><path ' + S + ' d="M12 11v5M12 8h.01"/>',
  dopo: '<path ' + S + ' d="M4 6h10M4 11h10M4 16h5"/><path fill="currentColor" d="M14 13v8l6.5-4z"/>',
  inCoda: '<path ' + S + ' d="M4 6h10M4 11h10M4 16h6M17 13v8M13 17h8"/>',
  vai: '<path ' + S + ' d="M7 17L17 7M9 7h8v8"/>',
  copia: '<rect ' + S + ' x="8" y="8" width="12" height="12" rx="2"/><path ' + S + ' d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'
};
const ic = n => '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + (IC[n] || '') + '</svg>';

/* ---------- avvisi ---------- */
let toastT = 0;
A.toast = (msg, lungo) => {
  const t = $('toast'); if (!t) return;
  t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), lungo ? 5200 : 2800);
};
const toast = A.toast;

/* ---------- copertine ---------- */
const copUrl = (t, lato) => (t ? A.lib.copertina(t, lato) : '');
function cop(t, lato) {
  const u = copUrl(t, lato);
  return u ? '<img class="cv" src="' + esc(u) + '" alt="" loading="lazy" decoding="async">' : '<span class="cv ph">' + ic('nota') + '</span>';
}
function copDa(u) { return u ? '<img class="cv" src="' + esc(u) + '" alt="" decoding="async">' : '<span class="cv ph">' + ic('nota') + '</span>'; }
function mosaico(tr) {   // la copertina di una playlist: le prime quattro diverse, o una sola
  const L = [], visti = new Set();
  for (const t of tr) { const u = copUrl(t, 320); if (u && !visti.has(u)) { visti.add(u); L.push(u); if (L.length === 4) break; } }
  if (L.length < 4) return L.length ? '<img class="cv" src="' + esc(L[0]) + '" alt="" loading="lazy">' : '<span class="cv ph">' + ic('playlist') + '</span>';
  return '<span class="cv mos">' + L.map(u => '<img src="' + esc(u) + '" alt="" loading="lazy">').join('') + '</span>';
}
// una copertina che non arriva (Mac spento, senza cloud): al suo posto il segnaposto
D.addEventListener('error', e => {
  const x = e.target;
  if (x && x.tagName === 'IMG' && x.classList.contains('cv')) { const s = D.createElement('span'); s.className = 'cv ph'; s.innerHTML = ic('nota'); x.replaceWith(s); }
}, true);

/* ---------- liste: le righe che si toccano sanno da quale lista vengono ---------- */
const LISTE = new Map();
let nL = 0;
function lista(ids, da, extra) { const k = 'L' + (++nL); LISTE.set(k, Object.assign({ids, da: da || ''}, extra || {})); return k; }
const RIGA = 58;   // px: l'altezza di una riga (come .trk nel CSS)
function rigaBrano(t, l, i, y, modo) {
  const st = M().stato();
  const sul = t.ext || A.lib.sulTelefono(t.id), ok = sul || A.fonti.raggiungibile(t.id);
  const sotto = modo === 'album' ? (t.artist || '') : [t.artist, t.album].filter(Boolean).join(' · ');
  return '<div class="trk' + (st.id === t.id ? ' cur' : '') + (ok ? '' : ' muto') + '" style="top:' + y + 'px" data-a="suona" data-l="' + l + '" data-i="' + i + '" data-id="' + esc(t.id) + '">' +
    (modo === 'album' ? '<span class="nr2">' + ((+t.track | 0) || '') + '</span>' : cop(t, 160)) +
    '<span class="tx"><b class="t1">' + esc(t.title || 'Senza titolo') + '</b><span class="t2">' + esc(sotto) + '</span></span>' +
    (t.fav ? '<span class="fav">' + ic('starOn') + '</span>' : '') + (sul ? '' : '<span class="nub" title="Non ancora sul telefono">' + ic('cloud') + '</span>') +
    '<button class="mo" data-a="menu" data-l="' + l + '" data-i="' + i + '" aria-label="Azioni sul brano">' + ic('more') + '</button></div>';
}
// lista virtuale: un foglio alto quanto tutta la lista, con sopra solo le righe sullo schermo (e un margine)
const VL = [];
function virtuale(el, n, h, riga) {
  if (!el) return null;
  const v = {el, n, h, riga, da: -1, a: -1};
  el.style.height = Math.max(0, n * h) + 'px';
  VL.push(v); disegnaV(v, true);
  return v;
}
function disegnaV(v, forza) {
  if (!v.el.isConnected) return;
  const r = v.el.getBoundingClientRect(), H = G.innerHeight || 800;
  const da = Math.max(0, Math.floor(-r.top / v.h) - 8), a = Math.min(v.n, Math.max(da, Math.ceil((H - r.top) / v.h) + 8));
  if (!forza && da === v.da && a === v.a) return;
  v.da = da; v.a = a;
  let s = '';
  for (let i = da; i < a; i++) s += v.riga(i, i * v.h);
  v.el.innerHTML = s;
}
const ridisegnaV = () => { if (D.hidden) { daRifare = true; return; } VL.forEach(v => disegnaV(v, true)); };
function listaBrani(el, tr, l, modo) { return virtuale(el, tr.length, RIGA, (i, y) => rigaBrano(tr[i], l, i, y, modo)); }
function grigliaV(el, items, tile) {   // riquadri (album) in righe virtuali: quante colonne ci stanno
  if (!el) return;
  const w = el.clientWidth || (G.innerWidth - 32), gap = 14;
  const cols = Math.max(2, Math.floor((w + gap) / (150 + gap))), tw = (w - gap * (cols - 1)) / cols, h = Math.round(tw + 52);
  virtuale(el, Math.ceil(items.length / cols), h, (r, y) => {
    let s = '';
    for (let c = 0; c < cols; c++) { const k = r * cols + c; if (k >= items.length) break; s += tile(items[k], 'top:' + y + 'px;left:' + (c * (tw + gap)).toFixed(1) + 'px;width:' + tw.toFixed(1) + 'px'); }
    return s;
  });
}
let scrollRaf = 0;
G.addEventListener('scroll', () => {
  if (!scrollRaf) scrollRaf = G.requestAnimationFrame(() => { scrollRaf = 0; VL.forEach(v => disegnaV(v)); titoloInAlto(); });
}, {passive: true});
let resizeT = 0;
G.addEventListener('resize', () => { clearTimeout(resizeT); resizeT = setTimeout(() => render(true), 200); });
function titoloInAlto() {   // il titolo piccolo nella barra compare quando quello grande è passato sotto
  const top = D.querySelector('#view .top'), lt = D.querySelector('#view .testa h1, #view .lt');
  if (top && lt) top.classList.toggle('titolo', lt.getBoundingClientRect().bottom < 50);
}

/* ---------- navigazione: tre schede, ognuna con la sua pila di pagine ---------- */
const NOMI = {libreria: 'Libreria', cerca: 'Cerca', altro: 'Altro'};
// all'avvio una scheda della musica: «Altro» (Studio con Atlante UCI, la chat, la posizione…) non si riapre da sola
const NAV = {tab: ['libreria', 'cerca'].indexOf(ls.get('am-tab-2', 'libreria')) >= 0 ? ls.get('am-tab-2', 'libreria') : 'libreria',
  pile: {libreria: [{p: 'home'}], cerca: [{p: 'cerca', q: ''}], altro: [{p: 'altro'}]}};
const pagina = () => { const p = NAV.pile[NAV.tab]; return p[p.length - 1]; };
function tab(t) {
  t = {library: 'libreria', search: 'cerca'}[t] || t;
  if (!NOMI[t]) return;
  if (A.moduli && A.moduli.aperto()) A.moduli.chiudi();
  if (t === NAV.tab) {   // la scheda già aperta: torna alla sua prima pagina (o in cima)
    const p = NAV.pile[t];
    if (p.length > 1) { p.length = 1; render(); } else G.scrollTo(0, 0);
    if (t === 'cerca') setTimeout(() => { const i = $('cIn'); if (i) i.focus(); }, 50);
    return;
  }
  pagina().y = G.scrollY;
  NAV.tab = t; ls.set('am-tab-2', t);
  render(); G.scrollTo(0, pagina().y || 0);
}
function vai(r) {
  if (A.moduli && A.moduli.aperto()) A.moduli.chiudi();
  chiudiLettore();
  pagina().y = G.scrollY;
  NAV.pile[NAV.tab].push(r);
  guardia();
  render(); G.scrollTo(0, 0);
}
function indietro() {
  const p = NAV.pile[NAV.tab];
  if (p.length < 2) return false;
  p.pop(); render(); G.scrollTo(0, p[p.length - 1].y || 0);
  return true;
}
// il tasto «indietro» di Android (e il gesto del browser): chiude la scheda, il lettore o il modulo, se no torna alla
// pagina di prima. Nella cronologia c'è al più UNA voce in più («guardia»), rimessa dopo ogni «indietro» finché serve:
// i tasti dell'app non toccano la cronologia, così non si torna mai indietro di due pagine
let conGuardia = false;
const serveGuardia = () => !$('sheet').hidden || NP.aperto || !!(A.moduli && A.moduli.aperto()) || NAV.pile[NAV.tab].length > 1;
function guardia() {
  if (conGuardia || !serveGuardia()) return;
  try { G.history.pushState({am: 1}, ''); conGuardia = true; } catch (e) { }
}
G.addEventListener('popstate', () => {
  conGuardia = false;
  if (!$('sheet').hidden) chiudiScheda();
  else if (NP.aperto) chiudiLettore();
  else if (A.moduli && A.moduli.aperto()) A.moduli.chiudi();
  else indietro();
  setTimeout(guardia, 0);
});

/* ---------- disegno della pagina ---------- */
let daRifare = false, dopo = [];
function render(tieni) {
  if (D.hidden) { daRifare = true; return; }   // a schermo spento niente disegno: si rifà al ritorno
  daRifare = false;
  const y = G.scrollY, r = pagina();
  LISTE.clear(); VL.length = 0; dopo = [];
  const f = PAG[r.p] || PAG.home;
  let h = '';
  try { h = f(r); } catch (e) { A.diario('errore interfaccia', {p: r.p, err: String(e && e.message || e)}); h = '<div class="vuoto-pag"><h3>Qualcosa non va</h3><p>' + esc(e && e.message || e) + '</p></div>'; }
  $('view').innerHTML = h;
  dopo.forEach(fn => { try { fn(); } catch (e) { A.diario('errore interfaccia', {p: r.p, err: String(e && e.message || e)}); } });
  if (tieni) G.scrollTo(0, y);
  D.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.t === NAV.tab));
  titoloInAlto();
}
// ridisegno dopo un cambio dei dati; in Cerca solo i risultati (la tastiera resta aperta)
const presto = (() => { let t = 0; return (ms) => { clearTimeout(t); t = setTimeout(() => { if (pagina().p === 'cerca' && $('cIn') && !D.hidden) risultati(pagina()); else render(true); }, ms || 300); }; })();
function barra(titolo, dx) {
  const p = NAV.pile[NAV.tab], prima = p.length > 1 ? p[p.length - 2] : null;
  const nome = prima ? (prima.titolo || NOMI[NAV.tab]) : NOMI[NAV.tab];
  return '<div class="top"><button class="back" data-a="indietro">' + ic('indietro') + esc(nome) + '</button><span class="tt">' + esc(titolo || '') + '</span><span class="dx">' + (dx || '') + '</span></div>';
}
const PAG = {};

/* ---------- Libreria ---------- */
function statoRete() {
  const mac = A.mac, n = mac.n || A.lib.braniOrdinati().length, qui = A.lib.saved.size;
  if (mac.su) return 'Mac collegato · ' + nBrani(n) + (qui ? ' · <b>' + num(qui) + '</b> sul telefono' : '');
  if (mac.attesa) return 'Mi collego al Mac…';
  if (A.cloudPronto() && !A.cloudGiu()) return 'Mac spento: suonano i brani sul telefono (' + num(qui) + ') e quelli nel cloud';
  return 'Il Mac non risponde: suonano i ' + num(qui) + ' brani sul telefono';
}
function navRiga(p, i, nome, sotto) {
  return '<button class="nr" data-a="vai" data-p="' + p + '">' + ic(i) + '<span class="l">' + esc(nome) + (sotto ? ' <small>' + esc(sotto) + '</small>' : '') + '</span><svg class="ic ch" viewBox="0 0 24 24">' + IC.avanti + '</svg></button>';
}
PAG.home = r => {
  r.titolo = 'Libreria';
  const tutti = A.lib.braniOrdinati(), DM = A.liste.DELMAC;
  let h = '<h1 class="lt">Libreria</h1><p class="stato" id="statoLib">' + statoRete() + '</p><div class="nav">' +
    navRiga('playlist', 'playlist', 'Playlist') + navRiga('preferiti', 'star', 'Preferiti') + navRiga('artisti', 'artista', 'Artisti') +
    navRiga('albums', 'album', 'Album') + navRiga('brani', 'nota', 'Brani') + navRiga('scaricati', 'down', 'Sul telefono');
  if (DM.playlist.some(p => p.brani.length)) h += navRiga('macpl', 'computer', 'Playlist del Mac');
  if (DM.gruppi.some(g => g.playlist.length)) h += navRiga('atlante', 'playlist', 'Playlist di Atlante');
  if (A.moduli && A.moduli.puoInvitare()) h += '<button class="nr" data-a="modulo" data-k="inviti">' + ic('vai') + '<span class="l">Condividi l\'app</span></button>';
  h += '</div>';
  if (!tutti.length) {
    // i dati arrivano tra un attimo: l'archivio del telefono o la prima risposta del Mac
    if (!A.lib.letta() || A.mac.attesa) return h + '<div class="vuoto-pag"><p>Carico la libreria…</p></div>';
    // l'archivio del telefono non si è aperto (iOS a volte lo blocca): la musica salvata qui c'è, ma non si legge ancora
    if (!A.archivio.pronto()) return h + '<div class="vuoto-pag"><h3>La musica sul telefono non si apre</h3><p>iOS non ha ancora aperto l\'archivio dell\'app: se non arriva tra poco, chiudi Atlante e riaprilo. Con il Mac acceso i brani arrivano lo stesso.</p></div>';
    return h + '<div class="vuoto-pag"><h3>La libreria è vuota</h3><p>I brani arrivano dal Mac: apri l\'app con il Mac acceso (in casa o con Tailscale). Poi restano anche qui sul telefono. Oppure copiali da un disco collegato al telefono.</p></div>' + bottoneDisco();
  }
  // aggiunti di recente: gli album con il brano più nuovo
  const g = A.lib.gruppi(), recenti = g.album.map(a => [a, Math.max.apply(null, a.brani.map(t => t.added || 0))]).sort((x, y) => y[1] - x[1]).slice(0, 12);
  h += '<h2 class="h2">Aggiunti di recente</h2><div class="tiles">' + recenti.map(([a]) => tileAlbum(a, '')).join('') + '</div>';
  const ascoltati = tutti.filter(t => t.last).sort((a, b) => b.last - a.last).slice(0, 20);
  if (ascoltati.length) {
    const l = lista(ascoltati.map(t => t.id), 'Ascoltati di recente');
    h += '<h2 class="h2">Ascoltati di recente</h2><div class="vl" id="vlRec"></div>';
    dopo.push(() => listaBrani($('vlRec'), ascoltati, l));
  }
  return h;
};
function tileAlbum(a, stile) {
  return '<button class="tile" data-a="vai" data-p="album" data-k="' + esc(a.k) + '"' + (stile ? ' style="' + stile + '"' : '') + '>' + cop(a.cover, 320) +
    '<div class="n">' + esc(a.nome) + '</div><div class="a">' + esc(a.artista) + '</div></button>';
}
function bottoni(l) {
  return '<div class="btns"><button data-a="riproduci" data-l="' + l + '">' + ic('play') + 'Riproduci</button><button data-a="casuale" data-l="' + l + '">' + ic('shuffle') + 'Casuale</button></div>';
}
PAG.brani = r => {
  r.titolo = 'Brani';
  const tr = A.lib.braniOrdinati(), l = lista(tr.map(t => t.id), 'Brani');
  dopo.push(() => listaBrani($('vlB'), tr, l));
  return barra('Brani') + '<h1 class="lt">Brani</h1><p class="sotto-lt">' + nBrani(tr.length) + '</p>' + bottoni(l) + '<div class="vl" id="vlB"></div>';
};
PAG.albums = r => {
  r.titolo = 'Album';
  const al = A.lib.gruppi().album;
  dopo.push(() => grigliaV($('vgA'), al, tileAlbum));
  return barra('Album') + '<h1 class="lt">Album</h1><p class="sotto-lt">' + num(al.length) + ' album</p><div class="vl vgr" id="vgA"></div>';
};
PAG.album = r => {
  const a = A.lib.gruppi().perAlbum.get(r.k);
  if (!a) return barra('Album') + '<div class="vuoto-pag"><h3>Album non trovato</h3></div>';
  r.titolo = a.nome;
  const l = lista(a.brani.map(t => t.id), a.nome), tot = a.brani.reduce((s, t) => s + (t.duration || 0), 0);
  dopo.push(() => listaBrani($('vlAl'), a.brani, l, 'album'));
  // l'artista dell'album (se ha una pagina sua), se no quello del primo brano
  const per = A.lib.gruppi().perArtista, kArt = per.has(A.low(a.artista)) ? A.low(a.artista) : A.low(a.brani[0].artist || a.brani[0].albumArtist || 'Artista sconosciuto');
  return barra(a.nome, '<button class="round" data-a="menu-lista" data-l="' + l + '" aria-label="Azioni sull\'album">' + ic('more') + '</button>') +
    '<div class="testa">' + cop(a.cover, 640) + '<h1>' + esc(a.nome) + '</h1><button class="di" data-a="vai" data-p="artista" data-k="' + esc(kArt) + '">' + esc(a.artista) + '</button>' +
    '<div class="meta">' + esc([a.anno, nBrani(a.brani.length), tot ? durata(tot) : ''].filter(Boolean).join(' · ')) + '</div></div>' + bottoni(l) + '<div class="vl" id="vlAl"></div>';
};
PAG.artisti = r => {
  r.titolo = 'Artisti';
  const ar = A.lib.gruppi().artisti;
  dopo.push(() => virtuale($('vlAr'), ar.length, RIGA, (i, y) => {
    const x = ar[i], t = x.brani.find(b => b.cover) || x.brani[0];
    return '<div class="trk art" style="top:' + y + 'px" data-a="vai" data-p="artista" data-k="' + esc(x.k) + '">' + cop(t, 160) +
      '<span class="tx"><b class="t1">' + esc(x.nome) + '</b><span class="t2">' + nBrani(x.brani.length) + '</span></span></div>';
  }));
  return barra('Artisti') + '<h1 class="lt">Artisti</h1><p class="sotto-lt">' + num(ar.length) + ' artisti</p><div class="vl" id="vlAr"></div>';
};
PAG.artista = r => {
  const g = A.lib.gruppi(), x = g.perArtista.get(r.k);
  if (!x) return barra('Artista') + '<div class="vuoto-pag"><h3>Artista non trovato</h3></div>';
  r.titolo = x.nome;
  const album = Array.from(x.album).map(k => g.perAlbum.get(k)).filter(Boolean).sort((a, b) => String(b.anno || '').localeCompare(String(a.anno || '')) || A.cmp(a.nome, b.nome));
  const tr = x.brani.slice().sort((a, b) => (b.plays || 0) - (a.plays || 0) || A.cmp(a.title, b.title));
  const l = lista(tr.map(t => t.id), x.nome);
  dopo.push(() => listaBrani($('vlArt'), tr, l));
  return barra(x.nome) + '<h1 class="lt">' + esc(x.nome) + '</h1><p class="sotto-lt">' + nBrani(tr.length) + '</p>' + bottoni(l) +
    (album.length ? '<h2 class="h2">Album</h2><div class="tiles">' + album.map(a => tileAlbum(a, '')).join('') + '</div>' : '') +
    '<h2 class="h2">Brani</h2><div class="vl" id="vlArt"></div>';
};
PAG.preferiti = r => {
  r.titolo = 'Preferiti';
  const tr = A.liste.preferiti(), l = lista(tr.map(t => t.id), 'Preferiti');
  dopo.push(() => listaBrani($('vlF'), tr, l));
  return barra('Preferiti') + '<h1 class="lt">Preferiti</h1><p class="sotto-lt">' + nBrani(tr.length) + '</p>' +
    (tr.length ? bottoni(l) + '<div class="vl" id="vlF"></div>' : '<div class="vuoto-pag"><p>Tocca ☆ nel lettore, o «…» su un brano, per metterlo tra i Preferiti.</p></div>');
};
PAG.playlist = r => {
  r.titolo = 'Playlist';
  const P = A.liste.P;
  let h = barra('Playlist') + '<h1 class="lt">Playlist</h1><div class="nav"><button class="nr" data-a="nuova-pl">' + ic('plus') + '<span class="l">Nuova playlist</span></button></div><div class="vl" id="vlP"></div>';
  dopo.push(() => virtuale($('vlP'), P.length, 72, (i, y) => {
    const p = P[i], tr = p.ids.map(id => A.lib.brano(id)).filter(Boolean);
    return '<div class="trk pl" style="top:' + y + 'px" data-a="vai" data-p="pl" data-k="' + esc(p.id) + '">' + mosaico(tr) +
      '<span class="tx"><b class="t1">' + esc(p.name || 'Playlist') + '</b><span class="t2">' + nBrani(p.ids.length) + '</span></span></div>';
  }));
  if (!P.length) h += '<div class="vuoto-pag"><p>Le playlist che crei qui sono le stesse su iPhone, iPad e Mac.</p></div>';
  return h;
};
PAG.pl = r => {
  const p = A.liste.trova(r.k);
  if (!p) return barra('Playlist') + '<div class="vuoto-pag"><h3>Playlist non trovata</h3><p>Forse è stata eliminata da un altro dispositivo.</p></div>';
  r.titolo = p.name;
  const pos = [], tr = [];
  p.ids.forEach((id, k) => { const t = A.lib.brano(id); if (t) { tr.push(t); pos.push(k); } });
  const l = lista(tr.map(t => t.id), p.name, {pl: p.id, pos}), tot = tr.reduce((s, t) => s + (t.duration || 0), 0);
  dopo.push(() => listaBrani($('vlPl'), tr, l));
  return barra(p.name, '<button class="round" data-a="menu-pl" data-k="' + esc(p.id) + '" data-l="' + l + '" aria-label="Azioni sulla playlist">' + ic('more') + '</button>') +
    '<div class="testa">' + mosaico(tr) + '<h1>' + esc(p.name) + '</h1><div class="meta">' + nBrani(tr.length) + (tot ? ' · ' + durata(tot) : '') +
    (tr.length < p.ids.length ? ' · ' + (p.ids.length - tr.length) + ' non ancora in libreria' : '') + '</div></div>' +
    (tr.length ? bottoni(l) : '<div class="vuoto-pag"><p>Aggiungi i brani con «…» → «Aggiungi a una playlist».</p></div>') + '<div class="vl" id="vlPl"></div>';
};
PAG.macpl = r => {
  r.titolo = 'Playlist del Mac';
  const L = A.liste.DELMAC.playlist.map(p => [p, p.brani.map(b => A.lib.brano('r' + b)).filter(Boolean)]).filter(x => x[1].length);
  return barra('Playlist del Mac') + '<h1 class="lt">Playlist del Mac</h1><p class="sotto-lt">Dalle cartelle «Playlist» del disco: si cambiano sul Mac</p><div class="nav">' +
    L.map(([p, tr]) => '<button class="nr" data-a="vai" data-p="macpl1" data-k="' + esc(p.id) + '">' + ic('computer') + '<span class="l">' + esc(p.nome) + ' <small>' + nBrani(tr.length) + '</small></span></button>').join('') + '</div>';
};
PAG.macpl1 = r => {
  const p = A.liste.DELMAC.playlist.find(x => x.id === r.k);
  if (!p) return barra('Playlist') + '<div class="vuoto-pag"><h3>Playlist non trovata</h3></div>';
  r.titolo = p.nome;
  const tr = p.brani.map(b => A.lib.brano('r' + b)).filter(Boolean), l = lista(tr.map(t => t.id), p.nome, {copia: p.nome});
  dopo.push(() => listaBrani($('vlM'), tr, l));
  return barra(p.nome, '<button class="round" data-a="menu-lista" data-l="' + l + '" aria-label="Azioni">' + ic('more') + '</button>') +
    '<div class="testa">' + mosaico(tr) + '<h1>' + esc(p.nome) + '</h1><div class="meta">Dal Mac · ' + nBrani(tr.length) + '</div></div>' + bottoni(l) + '<div class="vl" id="vlM"></div>';
};
PAG.atlante = r => {
  r.titolo = 'Playlist di Atlante';
  let h = barra('Playlist di Atlante') + '<h1 class="lt">Playlist di Atlante</h1>';
  A.liste.DELMAC.gruppi.forEach(g => {
    if (!g.playlist.length) return;
    h += '<h2 class="h2">' + esc(g.nome) + '</h2><div class="tiles">' + g.playlist.map(p => '<button class="tile" data-a="vai" data-p="atl1" data-k="' + esc(p.id) + '" data-n="' + esc(p.nome) + '">' +
      mosaico((p.copertine || []).map(k => ({cover: 's:' + k}))) + '<div class="n">' + esc(p.nome) + '</div><div class="a">' + nBrani(p.n | 0) + '</div></button>').join('') + '</div>';
  });
  return h;
};
const ATL = new Map();   // brani delle Playlist di Atlante già chiesti al Mac
PAG.atl1 = r => {
  const x = ATL.get(r.k);
  if (!x) {
    A.liste.tematica(r.k).then(v => { ATL.set(r.k, v); if (pagina() === r) render(true); }, e => { ATL.set(r.k, {nome: r.n || '', ids: [], errore: e.message}); if (pagina() === r) render(true); });
    return barra(r.n || 'Playlist') + '<div class="vuoto-pag"><p>Carico la playlist…</p></div>';
  }
  r.titolo = x.nome || r.n || 'Playlist';
  const tr = x.ids.map(id => A.lib.brano(id)).filter(Boolean), l = lista(tr.map(t => t.id), r.titolo, {copia: r.titolo});
  dopo.push(() => listaBrani($('vlAt'), tr, l));
  return barra(r.titolo, '<button class="round" data-a="menu-lista" data-l="' + l + '" aria-label="Azioni">' + ic('more') + '</button>') +
    '<div class="testa">' + mosaico(tr) + '<h1>' + esc(r.titolo) + '</h1><div class="meta">' + esc(x.descrizione || '') + (x.descrizione ? ' · ' : '') + nBrani(tr.length) + '</div></div>' +
    (x.errore ? '<div class="vuoto-pag"><p>' + esc(x.errore) + '</p></div>' : bottoni(l)) + '<div class="vl" id="vlAt"></div>';
};
PAG.scaricati = r => {
  r.titolo = 'Sul telefono';
  const tr = A.lib.braniOrdinati().filter(t => A.lib.saved.has(t.id)), l = lista(tr.map(t => t.id), 'Sul telefono');
  dopo.push(() => listaBrani($('vlS'), tr, l));
  dopo.push(spazio);
  return barra('Sul telefono') + '<h1 class="lt">Sul telefono</h1><p class="sotto-lt">' + nBrani(tr.length) + ': suonano anche senza rete</p>' +
    bottoneDisco() + '<div id="discoBox">' + statoDisco() + '</div>' +
    '<div class="box" id="dlBox">' + statoDownload() + '</div>' +
    '<div class="riga-sw"><span class="l">Scarica tutta la musica</span><button class="sw' + (A.scarica.D.tutto ? ' on' : '') + '" data-a="dl-tutto" role="switch" aria-checked="' + !!A.scarica.D.tutto + '" aria-label="Scarica tutta la musica"></button></div>' +
    (A.testo ? '<div class="riga-sw"><span class="l">Testi per il karaoke senza rete</span><button class="sw' + (A.testo.scortaStato().acceso ? ' on' : '') + '" data-a="testi-scorta" role="switch" aria-checked="' + !!A.testo.scortaStato().acceso + '" aria-label="Testi per il karaoke senza rete"></button></div>' : '') +
    (A.scarica.D.coda.length ? '<button class="pulsante" data-a="dl-ferma">' + ic('close') + 'Ferma i download</button>' : '') +
    (scaricatiMac() ? '<button class="pulsante rosso" data-a="dl-cancella">' + ic('trash') + 'Cancella i brani scaricati</button>' : '') +
    (tr.length ? bottoni(l) : '') + '<div class="vl" id="vlS"></div>';
};
// i brani propri del telefono (dal disco) non si contano tra quelli che «Cancella» toglie
const scaricatiMac = () => { let n = 0; for (const id of A.lib.saved) { const t = A.lib.T.get(id); if (t && t.remote) n++; } return n; };
const bottoneDisco = () => (A.disco ? '<button class="pulsante" data-a="disco-scegli">' + ic('plus') + 'Aggiungi dal disco</button>' : '');
function statoDisco() {
  if (!A.disco) return '';
  const s = A.disco.stato(), R = s.esito, r = [];
  if (s.gira) return '<div class="box"><p><b>Copio dal disco: ' + num(Math.min(s.fatti + 1, s.tot)) + ' di ' + num(s.tot) + '</b> · «' + esc(s.ora) + '»</p>' +
    '<p>Non staccare il disco e lascia l\'app aperta.</p></div><button class="pulsante" data-a="disco-ferma">' + ic('close') + 'Ferma la copia</button>';
  if (!R) return '<p class="sotto-lt">Collega il disco e scegli i brani: restano nell\'app, senza Mac e senza rete.</p>';
  const n = R.nuovi + R.agganciati;
  r.push('<p><b>' + (n ? nBrani(n) + (n === 1 ? ' copiato' : ' copiati') + ' sul telefono.' : 'Nessun brano nuovo.') + '</b>' + (R.gia ? ' ' + nBrani(R.gia) + (R.gia === 1 ? ' c\'era già.' : ' c\'erano già.') : '') + '</p>');
  if (R.perche === 'pieno') r.push('<p>Lo spazio sul telefono è finito: ' + nBrani(R.restano) + ' da copiare. Libera spazio e sceglili di nuovo.</p>');
  else if (R.perche === 'disco') r.push('<p>Il disco non si legge più: è collegato? ' + nBrani(R.restano) + ' da copiare: sceglili di nuovo, quelli già copiati si saltano.</p>');
  else if (R.perche === 'fermato') r.push('<p>Copia fermata: ' + nBrani(R.restano) + ' da copiare.</p>');
  R.no.slice(0, 5).forEach(x => r.push('<p>«' + esc(x.nome) + '»: ' + esc(x.perche) + '.</p>'));
  if (R.no.length > 5) r.push('<p>E altri ' + num(R.no.length - 5) + ' non copiati.</p>');
  if (R.perche !== 'disco') r.push('<p>Ora puoi staccare il disco.</p>');
  return '<div class="box">' + r.join('') + '</div>';
}
function statoDownload() {
  const s = A.scarica.stato(), t = s.ora && A.lib.brano(s.ora), r = [];
  if (s.coda) r.push('<p><b>In coda: ' + nBrani(s.coda) + '</b>' + (t ? ' · adesso «' + esc(t.title) + '»' : '') + '</p>');
  else r.push('<p><b>Niente da scaricare adesso.</b></p>');
  if (!A.mac.su && s.cloud && s.dalCloud) r.push('<p>Il Mac non risponde: intanto scarico dal cloud i brani che ha (' + nBrani(s.dalCloud) + '); il resto quando torna il Mac.</p>');
  else if (!A.mac.su) r.push('<p>Il Mac non risponde: i download riprendono quando torna.</p>');
  if (A.mac.su && s.daCloud) r.push('<p>' + nBrani(s.daCloud) + ' presi dal cloud: li sostituisco con il file del Mac.</p>');
  // i brani presi qui che il Mac non ha: glieli carica il telefono (condivisi.js), intanto i download vanno avanti
  const c = A.condivisi && A.condivisi.stato().carica, ct = c && c.ora && A.lib.brano(c.ora);
  if (c && c.gira) r.push('<p>Carico sul Mac i brani presi qui' + (ct ? ': adesso «' + esc(ct.title) + '»' : '') + (c.restano > 1 ? ' (ne restano ' + num(c.restano) + ')' : '') +
    '. Intanto i download vanno avanti.</p>');
  else if (c && c.ferma && c.perche) r.push('<p>Il caricamento sul Mac dei brani presi qui è in pausa: ' + esc(c.perche) + '.</p>');
  else if (c && c.restano) r.push('<p>' + nBrani(c.restano) + ' presi qui da caricare sul Mac: partono da soli con l\'app aperta.</p>');
  if (c && c.fatti) r.push('<p>' + nBrani(c.fatti) + ' caricati sul Mac da questo telefono: ora sono nella libreria.</p>');
  const k = A.testo && A.testo.scortaStato(), km = A.testo && A.testo.modo();
  if (km && km !== 'pieno') r.push('<p>Karaoke ' + (km === 'pausa' ? 'in pausa' : 'leggero') + ' fino ' + esc(A.testo.fino()) +
    ': iOS ha chiuso l\'app mentre era aperto. Intanto i testi per il karaoke senza rete non si raccolgono.</p>');
  else if (k && k.acceso && k.con >= 0) r.push('<p>Karaoke senza rete: ' + nBrani(k.con) + ' pronti sul telefono' + (k.mancano > 0 ? ', ne cerco ancora ' + num(k.mancano) + (A.mac.su ? ' dal Mac' : ' da LRCLIB e dai file') : '') + '.</p>');
  if (s.pieno) r.push('<p>Lo spazio sul telefono è finito: i download riprovano tra un giorno. Per averne di più libera spazio, o togli dei brani.</p>');
  if (s.disco) r.push('<p>Il Mac non trova alcuni file: il disco della musica è collegato?</p>');
  if (s.attesa && !s.disco) r.push('<p>Qualche brano non arriva: riprovo tra poco.</p>');
  if (A.isIOS) r.push('<p>Su iPhone e iPad si scarica con l\'app aperta (nascosta, solo i prossimi brani della coda). Per scaricare tutto lasciala aperta in carica.</p>');
  r.push('<p id="dlSpazio"></p>');
  return r.join('');
}
function spazio() {
  const N = G.navigator;
  if (!N.storage || !N.storage.estimate) return;
  N.storage.estimate().then(st => { const x = $('dlSpazio'); if (x && st && st.quota) x.textContent = 'Spazio usato dall\'app: ' + gb(st.usage || 0) + ' (al massimo ' + gb(st.quota) + ').'; }).catch(() => { });
}

/* ---------- Cerca ---------- */
PAG.cerca = r => {
  r.titolo = 'Cerca';
  const q = r.q || '';
  dopo.push(() => {
    const i = $('cIn');
    i.addEventListener('input', () => { r.q = i.value; clearTimeout(cercaT); cercaT = setTimeout(() => risultati(r), 160); });
    risultati(r);
  });
  return '<div class="cbox"><label>' + ic('cerca') + '<input id="cIn" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="Brani, artisti, album" value="' + esc(q) + '"></label></div><div id="cRis"></div>';
};
let cercaT = 0;
function risultati(r) {
  const el = $('cRis'); if (!el) return;
  const q = (r.q || '').trim();
  VL.length = 0;
  if (!q) {
    el.innerHTML = '<h1 class="lt">Cerca</h1><p class="consiglio">Cerca tra i brani della tua libreria, anche senza rete.</p>' +
      '<p class="consiglio"><button class="link" data-a="modulo" data-k="cerca">Cerca e scarica musica nuova ›</button></p>';
    return;
  }
  const x = A.lib.cerca(q, 200);
  if (r.lk) LISTE.delete(r.lk);
  let h = '';
  if (x.artisti.length) h += '<h2 class="h2">Artisti</h2><div class="nav">' + x.artisti.slice(0, 8).map(a => '<button class="nr" data-a="vai" data-p="artista" data-k="' + esc(a.k) + '">' + ic('artista') + '<span class="l">' + esc(a.nome) + ' <small>' + nBrani(a.brani.length) + '</small></span></button>').join('') + '</div>';
  if (x.album.length) h += '<h2 class="h2">Album</h2><div class="tiles">' + x.album.slice(0, 12).map(a => tileAlbum(a, '')).join('') + '</div>';
  const l = r.lk = lista(x.brani.map(t => t.id), 'Cerca: ' + q);
  if (x.brani.length) h += '<h2 class="h2">Brani</h2><div class="vl" id="vlC"></div>';
  if (!h) h = '<p class="consiglio">Niente nella libreria per «' + esc(q) + '».</p>';
  h += '<p class="consiglio"><button class="link" data-a="modulo" data-k="cerca" data-q="' + esc(q) + '">Cerca «' + esc(q) + '» e scaricalo ›</button></p>';
  el.innerHTML = h;
  if (x.brani.length) listaBrani($('vlC'), x.brani, l);
}

/* ---------- Altro ---------- */
PAG.altro = r => {
  r.titolo = 'Altro';
  const st = M().stato(), DEV = A.dispositivo.DEV, n = A.moduli.nuoveGestione();
  const tm = st.timer === 'fine' ? 'alla fine del brano' : st.timer ? 'fino alle ' + new Date(st.timer).toLocaleTimeString('it', {hour: '2-digit', minute: '2-digit'}) : '';
  let h = '<h1 class="lt">Altro</h1><div class="nav">' +
    '<button class="nr" data-a="dispositivi">' + ic('dispositivi') + '<span class="l">Riproduci su… <small>' + esc(RC() ? A.rc.nome() : 'questo ' + DEV.nome) + '</small></span></button>' +
    '<button class="nr" data-a="timer">' + ic('timer') + '<span class="l">Timer di spegnimento' + (tm ? ' <small>' + esc(tm) + '</small>' : '') + '</span></button>' +
    '<button class="nr" data-a="vai" data-p="stato">' + ic('info') + '<span class="l">Stato dell\'app</span></button></div>';
  if (A.dissolvenza) {
    const X = A.dissolvenza, on = X.accesa(), g = statoDissolvenza();
    h += '<div class="riga-sw"><span class="l">Dissolvenza tra i brani</span><button class="sw' + (on ? ' on' : '') + '" data-a="dissolvenza" role="switch" aria-checked="' + on + '" aria-label="Dissolvenza tra i brani"></button></div>' +
      '<p class="consiglio">' + esc(on ? (g || X.SECONDI + ' s tra due brani sul telefono (MP3); gli altri cambiano come sempre') : 'Spenta: i brani cambiano senza dissolvenza') + '</p>';
  }
  A.moduli.visibili().forEach(g => {
    h += '<h2 class="h2">' + esc(g.g) + '</h2><div class="mods">' + g.m.map(x => '<button class="mod" data-a="modulo" data-k="' + esc(x.k) + '"><span class="mi" style="background:' + esc(x.c) + '1f">' + esc(x.i) + '</span>' +
      '<span class="mt">' + esc(x.t) + '</span><span class="md">' + esc(x.d) + '</span>' + (x.k === 'gestione' && n ? '<span class="num">' + n + '</span>' : '') + '</button>').join('') + '</div>';
  });
  return h + '<p class="consiglio" style="text-align:center;font-size:13px">Atlante Musica · ' + esc(versione()) + '</p>';
};
// la guardia della dissolvenza (si spegne da sola per una settimana se su questo telefono ha dato un guaio)
function statoDissolvenza() {
  const X = A.dissolvenza, g = d => new Date(d).toLocaleDateString('it', {day: 'numeric', month: 'long'});
  const tutto = X.fino(X.NO), nasc = X.fino(X.NASCOSTA_NO);
  if (tutto) return 'In pausa fino al ' + g(tutto) + ': su questo telefono un lettore ha fermato l\'altro';
  if (nasc) return 'Solo con l\'app aperta fino al ' + g(nasc) + ': in secondo piano su questo telefono non partiva';
  return '';
}
function versione() { const s = D.querySelector('script[src*="app/ui.js"]'), m = s && /v=([\w-]+)/.exec(s.getAttribute('src')); return m ? 'versione ' + m[1] : 'versione di prova'; }
PAG.stato = r => {
  r.titolo = 'Stato';
  const st = M().stato(), mac = A.mac, c = A.cloud, s = A.scarica.stato(), DEV = A.dispositivo.DEV;
  const giu = A.cloudGiu() ? 'non risponde fino alle ' + new Date(c.giu).toLocaleTimeString('it', {hour: '2-digit', minute: '2-digit'}) : '';
  const righe = [
    ['Questo dispositivo', DEV.nome + ' (' + DEV.tipo + ')'],
    ['Mac', mac.su ? 'collegato, ' + nBrani(mac.n) + (mac.scan ? ' (sta leggendo il disco)' : '') : mac.attesa ? 'mi collego…' : 'non risponde'],
    ['Cloud', A.cloudPronto() ? (giu || 'pronto, ' + nBrani((c.disp || []).length)) : 'non configurato'],
    ['Sul telefono', nBrani(A.lib.saved.size) + (s.coda ? ' · in coda ' + num(s.coda) : '')],
    ['Musica', st.voluta ? (st.suona ? 'suona' : st.attesa === 'rete' ? 'aspetta la rete' : st.serveTocco ? 'aspetta un tocco' : 'riparte…') : 'in pausa'],
    ['Da dove', ({tel: 'file sul telefono', mac: 'dal Mac', cloud: 'dal cloud', ext: 'da Internet'})[st.fonte] || '—'],
    ['Ponte (app nascosta)', !A.isIOS ? 'non serve qui' : st.ponteVia ? 'spento per una settimana su questo telefono' : 'pronto'],
    ['Dissolvenza', !A.dissolvenza ? '—' : !A.dissolvenza.accesa() ? 'spenta' : (statoDissolvenza() || 'accesa') + (st.dissolvenza ? ' · adesso: ' + (st.dissolvenza === 'prova' ? 'il brano dopo sta entrando' : 'il brano di prima sta uscendo') : '')],
    ['Versione', versione()]
  ];
  const diario = A.diarioUltime(40).slice().reverse().map(v => {
    const resto = Object.keys(v).filter(k => k !== 'ora' && k !== 'e').map(k => k + '=' + (typeof v[k] === 'object' ? JSON.stringify(v[k]) : v[k])).join(' ');
    return v.ora + '  ' + v.e + (resto ? '  ' + resto : '');
  }).join('\n');
  return barra('Stato') + '<h1 class="lt">Stato</h1><div class="box">' + righe.map(x => '<p><b>' + esc(x[0]) + ':</b> ' + esc(x[1]) + '</p>').join('') + '</div>' +
    '<button class="pulsante" data-a="copia-diario">' + ic('copia') + 'Copia il diario</button>' +
    '<h2 class="h2">Diario</h2><div class="box diario">' + esc(diario || 'Vuoto') + '</div>';
};

/* ---------- le azioni ---------- */
const AZ = {};
D.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('[data-a]');
  if (!b || b.disabled) return;
  const f = AZ[b.dataset.a];
  if (!f) return;
  e.preventDefault();
  try { f(b, e); } catch (er) { A.diario('errore interfaccia', {a: b.dataset.a, err: String(er && er.message || er)}); }
});
AZ.tab = b => tab(b.dataset.t);
AZ.vai = b => vai({p: b.dataset.p, k: b.dataset.k, n: b.dataset.n});
AZ.indietro = () => indietro();
AZ.suona = b => suonaDa(b.dataset.l, +b.dataset.i);
AZ.riproduci = b => suonaDa(b.dataset.l, 0, {mescola: false, tutti: true});
AZ.casuale = b => suonaDa(b.dataset.l, 0, {mescola: true, caso: true, tutti: true});
AZ.menu = b => menuBrano(b.dataset.l, +b.dataset.i);
AZ['menu-lista'] = b => menuLista(b.dataset.l);
AZ['menu-pl'] = b => menuPlaylist(b.dataset.k, b.dataset.l);
AZ['nuova-pl'] = () => chiediNome('Nuova playlist', '', nome => { const p = A.liste.crea(nome); vai({p: 'pl', k: p.id}); });
AZ.modulo = b => { if (!A.moduli.apri(b.dataset.k, b.dataset.q ? '?q=' + encodeURIComponent(b.dataset.q) : '')) toast('Questo modulo qui non c\'è'); };
AZ['x-chiudi'] = () => A.moduli.chiudi();
AZ['x-riprova'] = () => A.moduli.riprova();
AZ['sheet-chiudi'] = () => chiudiScheda();
AZ.toggle = () => comando('toggle');
AZ.next = () => comando('next');
AZ.prev = () => comando('prev');
AZ.riprendi = () => M().riprendi();
AZ.shuffle = () => { const st = M().stato(); M().mescola(!st.shuffle); toast(st.shuffle ? 'Casuale spento' : 'Casuale'); };
AZ.repeat = () => { const r = M().stato().repeat, n = r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'; M().ripeti(n); toast({off: 'Ripeti spento', all: 'Ripeti la coda', one: 'Ripeti questo brano'}[n]); };
AZ['np-apri'] = () => apriLettore();
AZ['np-chiudi'] = () => chiudiLettore();
AZ['np-testo'] = () => modoLettore(NP.modo === 'testo' ? 'copertina' : 'testo');
AZ['np-coda'] = () => modoLettore(NP.modo === 'coda' ? 'copertina' : 'coda');
AZ['np-fav'] = () => { const st = M().stato(); if (!st.id) return; const on = A.liste.preferito(st.id); toast(on ? 'Aggiunto ai Preferiti' : 'Tolto dai Preferiti'); disegnaLettore(); };
AZ['np-menu'] = () => { const st = M().stato(); if (RC()) { menuDispositivi(); return; } if (st.id) menuBranoId(st.id, null); };
AZ.dispositivi = () => menuDispositivi();
AZ.timer = () => menuTimer();
AZ['rc-qui'] = () => { if (A.rc.ascoltaQui()) toast('La musica passa qui'); };
AZ['rc-esci'] = () => A.rc.scegli(null);
AZ['testo-lingua'] = () => menuLingua();
AZ['testo-meno'] = () => { const r = A.testo.sincronia(-0.1); toast('Testo ' + fmtRitardo(r)); };
AZ['testo-piu'] = () => { const r = A.testo.sincronia(0.1); toast('Testo ' + fmtRitardo(r)); };
AZ['karaoke-riaccendi'] = () => { A.testo.riaccendi(); modoLettore('testo'); toast('Karaoke riacceso, in versione leggera'); };
AZ['testi-scorta'] = () => { const on = !A.testo.scortaStato().acceso; A.testo.scortaScegli(on); toast(on ? 'Metto sul telefono i testi di tutti i brani scaricati' : 'Testi solo dei brani che ascolti'); render(true); };
AZ.dissolvenza = () => { const on = !A.dissolvenza.accesa(); A.dissolvenza.scegli(on); toast(on ? 'Dissolvenza tra i brani accesa' : 'Dissolvenza spenta: i brani cambiano senza'); render(true); };
AZ['dl-tutto'] = () => { const on = !A.scarica.D.tutto; A.scarica.scegliTutto(on); toast(on ? 'Scarico tutta la musica su questo dispositivo' : 'Scarico solo i brani che scegli'); render(true); };
AZ['dl-ferma'] = () => { const n = A.scarica.ferma(); toast('Download fermati' + (n ? ': ' + nBrani(n) + ' tolti dalla coda' : '') + '. Quelli scaricati restano'); render(true); };
AZ['dl-cancella'] = () => scheda('<div class="sh-t"><span class="tx"><b>Cancellare i brani scaricati?</b><span>Si libera lo spazio del telefono; i brani restano sul Mac e suonano quando risponde. I download si fermano.</span></span></div>',
  [{t: 'Cancella ' + nBrani(scaricatiMac()), i: 'trash', rosso: true, f: () => A.scarica.cancella().then(n => { toast(nBrani(n) + ' cancellati dal telefono'); render(true); })}]);
let discoIn = null;   // la scelta dei file di iOS: File → Sfoglia → il disco
AZ['disco-scegli'] = () => {
  if (!discoIn) {
    discoIn = D.createElement('input');
    discoIn.id = 'discoIn'; discoIn.type = 'file'; discoIn.multiple = true; discoIn.accept = A.disco.accetta; discoIn.hidden = true;
    discoIn.addEventListener('change', () => {
      const l = Array.from(discoIn.files || []);
      if (!l.length) return;
      if (pagina().p !== 'scaricati') vai({p: 'scaricati'});
      A.disco.aggiungi(l).then(R => { if (R) toast(R.nuovi + R.agganciati ? nBrani(R.nuovi + R.agganciati) + ' dal disco sul telefono' : 'Nessun brano nuovo dal disco'); });
    });
    D.body.appendChild(discoIn);
  }
  if (!A.disco.stato().gira) discoIn.value = '';   // la stessa scelta si può rifare (mai mentre copia: i file servono ancora)
  discoIn.click();
};
AZ['disco-ferma'] = () => A.disco.ferma();
AZ['copia-diario'] = () => {
  const testo = JSON.stringify({dispositivo: A.dispositivo.DEV.nome, stato: M().stato(), diario: A.diarioUltime(150)}, (k, v) => (k === 'coda' || k === 'orig' ? undefined : v), 1);
  try { G.navigator.clipboard.writeText(testo).then(() => toast('Diario copiato'), () => toast('Non riesco a copiarlo')); } catch (e) { toast('Non riesco a copiarlo'); }
};
AZ.sc = b => { const f = SH.az[+b.dataset.n]; chiudiScheda(); if (f) f(); };
AZ['sh-ok'] = () => { const i = $('shIn'), f = SH.ok; if (!i || !f) return; const v = i.value.trim(); if (!v) { i.focus(); return; } chiudiScheda(); f(v); };
D.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target && e.target.id === 'shIn') { e.preventDefault(); AZ['sh-ok'](); return; }
  if (e.key === 'Escape') { if (!$('sheet').hidden) chiudiScheda(); else if ($('np').classList.contains('on')) chiudiLettore(); return; }
  const tag = (e.target && e.target.tagName) || '';
  if (e.key === ' ' && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag) && !e.target.isContentEditable) { e.preventDefault(); comando('toggle'); }
});
const fmtRitardo = r => (r === 0 ? 'a tempo' : (r > 0 ? 'più avanti di ' : 'più indietro di ') + Math.abs(r).toLocaleString('it') + ' s');

/* ---------- suonare ---------- */
function suonaDa(l, i, opz) {
  const L = LISTE.get(l);
  if (!L || !L.ids.length) return;
  opz = opz || {};
  if (RC()) {   // si comanda un altro dispositivo: la lista suona là (solo i brani della libreria del Mac)
    const sids = [];
    for (let k = i; k < L.ids.length && sids.length < 300; k++) { const t = A.lib.brano(L.ids[k]); if (t && t.remote && t.sid) sids.push(t.sid); }
    if (!sids.length) { toast('Su ' + A.rc.nome() + ' si mandano solo i brani della libreria del Mac'); return; }
    A.rc.comanda('suona', {coda: sids, t: 0, da: L.da, shuffle: !!opz.mescola, repeat: M().stato().repeat});
    return;
  }
  const id = L.ids[i], t = A.lib.brano(id);
  // un brano dell'elenco condiviso che è solo su un altro dispositivo: si prende da dove si trova, poi suona
  if (!opz.tutti && t && t.cond && !A.fonti.raggiungibile(id)) { prendiCondiviso(id, () => M().suona(L.ids, i, {da: L.da, mescola: opz.mescola, caso: opz.caso})); return; }
  if (!opz.tutti && !A.fonti.raggiungibile(id)) { toast('Questo brano non è sul telefono e il Mac non risponde'); return; }
  M().suona(L.ids, i, {da: L.da, mescola: opz.mescola, caso: opz.caso});
}
// 24/12/2026 («le canzoni che non sono ancora salvate in locale, ma solo su un altro dispositivo ti autorizzo a
// scaricarle da dove le trovi»): con il Mac acceso lo scarica il Mac (la qualità migliore) e il suo file arriva qui per
// primo; con il Mac spento il cloud lo prende da internet (mp3juice) e suona appena è sul telefono
function prendiCondiviso(id, poi) {
  const t = A.lib.brano(id);
  if (!t || !A.condivisi) return;
  const prima = M().stato().id;
  if (A.mac.su) { A.condivisi.prendi(id).catch(() => { }); toast('Lo scarica il Mac: tra poco è sul telefono'); return; }
  if (!A.cloudPronto() || A.cloudGiu()) { A.condivisi.prendi(id).catch(() => { }); toast('È solo su ' + (t.da || 'un altro dispositivo') + ': arriva appena il Mac o il cloud rispondono'); return; }
  toast('Lo prendo da internet…');
  A.condivisi.prendi(id).then(ok => {
    if (!ok) { toast('Non riesco a prenderlo adesso: riprovo da solo'); return; }
    presto(50);
    if (poi && M().stato().id === prima) poi(); else toast('«' + (t.title || 'Il brano') + '» è sul telefono');
  }, e => toast(e && e.soloMac ? 'Dal cloud adesso non si scarica: lo prende il Mac appena si accende, poi arriva qui da solo' :
    'Non lo trovo: ' + String(e && e.message || e).slice(0, 120)));
}
function comando(az, dati) {
  if (RC()) { A.rc.comanda(az, dati); return; }
  const m = M();
  if (az === 'toggle') { const st = m.stato(); if (!st.id && !st.coda.length) { toast('Scegli un brano dalla Libreria'); return; } m.alterna(); }
  else if (az === 'next') m.avanti();
  else if (az === 'prev') m.indietro();
  else if (az === 'seek') m.cerca(dati.t);
}
function inCoda(ids, subito) {
  if (RC()) { toast('La coda di ' + A.rc.nome() + ' si cambia da lì'); return; }
  M().aggiungi(ids, subito);
  toast(subito ? 'Suona dopo questo brano' : 'Aggiunto in coda');
}

/* ---------- schede delle azioni ---------- */
const SH = {az: [], ok: null, n: 0};   // n: cambia a ogni scheda aperta o chiusa (per chi aspetta la rete)
function scheda(testa, voci) {
  SH.az = voci.map(v => v.f); SH.ok = null;
  $('sheetC').innerHTML = '<div class="grp">' + (testa || '') + voci.map((v, n) => '<button class="sv' + (v.rosso ? ' red' : '') + (v.ok ? ' ok' : '') + '" data-a="sc" data-n="' + n + '"' + (v.off ? ' disabled' : '') + '>' +
    '<span class="l">' + esc(v.t) + (v.sotto ? '<small>' + esc(v.sotto) + '</small>' : '') + '</span>' + (v.i ? ic(v.i) : '') + '</button>').join('') + '</div>' +
    '<div class="grp"><button class="sv canc" data-a="sheet-chiudi">Annulla</button></div>';
  apriScheda();
}
function apriScheda() {
  const s = $('sheet'); s.hidden = false; SH.n++;
  guardia();
  G.requestAnimationFrame(() => G.requestAnimationFrame(() => s.classList.add('on')));
}
function chiudiScheda() {
  const s = $('sheet'); s.classList.remove('on'); SH.n++;
  setTimeout(() => { if (!s.classList.contains('on')) { s.hidden = true; $('sheetC').innerHTML = ''; } }, 280);
}
function chiediNome(titolo, valore, ok) {
  SH.az = []; SH.ok = ok;
  $('sheetC').innerHTML = '<div class="grp"><div class="sh-t"><span class="tx"><b>' + esc(titolo) + '</b></span></div><div class="sv-in"><input id="shIn" maxlength="120" value="' + esc(valore) + '" placeholder="Nome"></div>' +
    '<button class="sv ok" data-a="sh-ok"><span class="l">Salva</span>' + ic('check') + '</button></div><div class="grp"><button class="sv canc" data-a="sheet-chiudi">Annulla</button></div>';
  apriScheda();
  setTimeout(() => { const i = $('shIn'); if (i) { i.focus(); i.select(); } }, 60);
}
function testaBrano(t) {
  return '<div class="sh-t">' + cop(t, 160) + '<span class="tx"><b>' + esc(t.title || 'Senza titolo') + '</b><span>' + esc([t.artist, t.album].filter(Boolean).join(' · ')) + '</span></span></div>';
}
function menuBrano(l, i) { const L = LISTE.get(l); if (L) menuBranoId(L.ids[i], L, i); }
function menuBranoId(id, L, i) {
  const t = A.lib.brano(id);
  if (!t) return;
  const g = A.lib.gruppi();
  const voci = [
    {t: 'Riproduci dopo', i: 'dopo', f: () => inCoda([id], true)},
    {t: 'Aggiungi in coda', i: 'inCoda', f: () => inCoda([id], false)},
    {t: t.fav ? 'Togli dai Preferiti' : 'Aggiungi ai Preferiti', i: t.fav ? 'starOn' : 'star', f: () => { const on = A.liste.preferito(id, !t.fav); toast(on ? 'Aggiunto ai Preferiti' : 'Tolto dai Preferiti'); presto(100); disegnaLettore(); }}
  ];
  if (!t.ext) voci.push({t: 'Aggiungi a una playlist…', i: 'playlist', f: () => sceltaPlaylist([id])});
  if (L && L.pl && A.liste.trova(L.pl)) voci.push({t: 'Togli da questa playlist', i: 'close', rosso: true, f: () => { A.liste.togliBrano(L.pl, L.pos[i]); presto(50); }});
  if (t.remote) {
    if (A.lib.saved.has(id)) voci.push({t: 'Togli dal telefono', sotto: 'Resta sul Mac; non si riscarica da solo', i: 'trash', f: () => A.scarica.togli([id]).then(() => { toast('Tolto dal telefono'); presto(50); })});
    else if (!A.lib.sulTelefono(id)) voci.push({t: 'Scarica sul telefono', i: 'down', f: () => { A.scarica.metti([id], {davanti: true}); toast(A.mac.su ? 'Lo scarico adesso' : 'Lo scarico quando il Mac risponde'); }});
  } else if (t.cond && !A.lib.saved.has(id) && !t.ext) {
    voci.push({t: 'Scarica sul telefono', sotto: (t.errore ? 'Il Mac non l\'ha trovato: ' + t.errore : t.cond.indexOf('it:') === 0 ?
      'Dal catalogo di Apple Music: lo scarica il Mac appena si accende' : 'È solo su ' + (t.da || 'un altro dispositivo')), i: 'down', f: () => prendiCondiviso(id)});
  }
  const daRete = id.charAt(0) === 'y' || id.charAt(0) === 'q' || id.charAt(0) === 'a';
  if (A.disco && !t.remote && !t.ext) voci.push({t: t.cond && !A.lib.saved.has(id) ? 'Togli dalla libreria' : 'Elimina dal telefono',
    sotto: (daRete ? 'Da internet' : 'Aggiunto dal disco') + ': esce dalla libreria di tutti i dispositivi', i: 'trash', rosso: true, f: () =>
    scheda('<div class="sh-t"><span class="tx"><b>Eliminare «' + esc(t.title) + '»?</b><span>' + (daRete ? 'Esce dalla libreria di tutti i dispositivi: puoi cercarlo e scaricarlo di nuovo.' :
      'Esce dalla libreria di tutti i dispositivi. Il file sul disco resta dov\'è: puoi aggiungerlo di nuovo.') + '</span></span></div>',
      [{t: 'Elimina', i: 'trash', rosso: true, f: () => {
        if (M().stato().id === id) { toast('Sta suonando: passa a un altro brano, poi eliminalo'); return; }
        A.disco.elimina(id).then(() => { toast('Eliminato dal telefono'); presto(50); }, () => toast('Non riesco a eliminarlo'));
      }}])});
  if (!t.ext) {   // le stesse chiavi di A.lib.gruppi()
    const ka = A.low(t.compilation ? 'Artisti vari' : A.lib.artistaDi(t)) + '|' + A.low(t.album || 'Album sconosciuto');
    if (g.perAlbum.has(ka)) voci.push({t: 'Vai all\'album', i: 'album', f: () => vai({p: 'album', k: ka})});
    const kr = A.low(t.artist || t.albumArtist || 'Artista sconosciuto');
    if (g.perArtista.has(kr)) voci.push({t: 'Vai all\'artista', i: 'artista', f: () => vai({p: 'artista', k: kr})});
  }
  scheda(testaBrano(t), voci);
}
function menuLista(l) {
  const L = LISTE.get(l); if (!L) return;
  const voci = [
    {t: 'Riproduci dopo', i: 'dopo', f: () => inCoda(L.ids, true)},
    {t: 'Aggiungi in coda', i: 'inCoda', f: () => inCoda(L.ids, false)},
    {t: 'Aggiungi a una playlist…', i: 'playlist', f: () => sceltaPlaylist(L.ids)},
    {t: 'Scarica sul telefono', i: 'down', f: () => { const n = A.scarica.metti(L.ids); toast(n ? nBrani(n) + ' in coda per il telefono' : 'Sono già tutti sul telefono'); }}
  ];
  if (L.copia) voci.push({t: 'Copia nelle mie playlist', i: 'copia', f: () => { const p = A.liste.crea(L.copia, L.ids); toast('Creata «' + p.name + '»'); }});
  scheda('<div class="sh-t"><span class="tx"><b>' + esc(L.da) + '</b><span>' + nBrani(L.ids.length) + '</span></span></div>', voci);
}
function menuPlaylist(k, l) {
  const p = A.liste.trova(k), L = LISTE.get(l); if (!p) return;
  scheda('<div class="sh-t"><span class="tx"><b>' + esc(p.name) + '</b><span>' + nBrani(p.ids.length) + '</span></span></div>', [
    {t: 'Riproduci dopo', i: 'dopo', off: !L || !L.ids.length, f: () => inCoda(L.ids, true)},
    {t: 'Rinomina', i: 'matita', f: () => chiediNome('Rinomina la playlist', p.name, nome => { A.liste.rinomina(k, nome); presto(50); })},
    {t: 'Scarica sul telefono', i: 'down', off: !L || !L.ids.length, f: () => { const n = A.scarica.metti(L.ids); toast(n ? nBrani(n) + ' in coda per il telefono' : 'Sono già tutti sul telefono'); }},
    {t: 'Elimina la playlist', i: 'trash', rosso: true, f: () => scheda('<div class="sh-t"><span class="tx"><b>Eliminare «' + esc(p.name) + '»?</b><span>Sparisce da tutti i tuoi dispositivi. I brani restano in libreria.</span></span></div>',
      [{t: 'Elimina', i: 'trash', rosso: true, f: () => { A.liste.elimina(k); indietro(); toast('Playlist eliminata'); }}])}
  ]);
}
function sceltaPlaylist(ids) {
  const P = A.liste.P.slice().sort((a, b) => (b.updated || 0) - (a.updated || 0));
  scheda('<div class="sh-t"><span class="tx"><b>Aggiungi a una playlist</b><span>' + nBrani(ids.length) + '</span></span></div>', [
    {t: 'Nuova playlist…', i: 'plus', f: () => chiediNome('Nuova playlist', '', nome => { A.liste.crea(nome, ids); toast('Creata «' + nome + '»'); })}
  ].concat(P.map(p => ({t: p.name || 'Playlist', sotto: nBrani(p.ids.length), i: 'playlist', f: () => {
    const gia = new Set(p.ids), nuovi = ids.filter(x => !gia.has(x));
    if (!nuovi.length) { toast('Già in «' + p.name + '»'); return; }
    A.liste.aggiungi(p.id, nuovi); toast('Aggiunto a «' + p.name + '»');
  }}))));
}
function menuTimer() {
  const st = M().stato(), voci = [15, 30, 45, 60, 90].map(n => ({t: n + ' minuti', i: 'timer', f: () => { M().timer(n); toast('La musica si ferma tra ' + n + ' minuti'); }}));
  voci.push({t: 'Alla fine del brano', i: 'timer', f: () => { M().timer('fine'); toast('La musica si ferma alla fine del brano'); }});
  if (st.timer) voci.push({t: 'Spegni il timer', i: 'close', rosso: true, f: () => { M().timer(0); toast('Timer spento'); }});
  const sotto = st.timer === 'fine' ? 'Si ferma alla fine del brano' : st.timer ? 'Si ferma alle ' + new Date(st.timer).toLocaleTimeString('it', {hour: '2-digit', minute: '2-digit'}) : 'La musica si ferma da sola';
  scheda('<div class="sh-t"><span class="tx"><b>Timer di spegnimento</b><span>' + esc(sotto) + '</span></span></div>', voci);
}
function menuLingua() {
  const sc = A.testo.scelta(), voci = [{t: 'Lingua del telefono', i: sc === 'auto' ? 'check' : '', ok: sc === 'auto', f: () => A.testo.sceltaLingua('auto')},
    {t: 'Nessuna traduzione', i: sc === '' ? 'check' : '', ok: sc === '', f: () => A.testo.sceltaLingua('')}];
  A.testo.LINGUE.forEach(l => voci.push({t: l[1], i: sc === l[0] ? 'check' : '', ok: sc === l[0], f: () => A.testo.sceltaLingua(l[0])}));
  scheda('<div class="sh-t"><span class="tx"><b>Traduzione del testo</b><span>Sotto ogni riga, quando il testo è in un\'altra lingua</span></span></div>', voci);
}

/* ---------- «Riproduci su»: questo dispositivo e gli altri (come Spotify Connect) ---------- */
const nomeTipo = t => ({iphone: 'iPhone', ipad: 'iPad', android: 'telefono Android', mac: 'Mac', pc: 'computer'}[t] || 'dispositivo');
async function menuDispositivi() {
  scheda('<div class="sh-t"><span class="tx"><b>Riproduci su…</b><span>Cerco i dispositivi con Atlante aperto…</span></span></div>', []);
  const n = SH.n;
  await A.rc.elenco();
  if (SH.n !== n) return;   // chiusa (o un'altra scheda) mentre si chiedeva al Mac
  const L = A.rc.dispositivi(), st = M().stato(), DEV = A.dispositivo.DEV, mio = st.id && A.lib.brano(st.id);
  const voci = [{t: 'Questo ' + nomeTipo(DEV.tipo), sotto: DEV.nome + (mio ? ' · ' + mio.title : ''), i: !RC() ? 'check' : 'telefono', ok: !RC(), f: () => { if (RC()) { A.rc.scegli(null); toast('Comandi questo dispositivo'); } }}];
  L.forEach(d => {
    const s = d.stato || {}, b = s.brano || {};
    voci.push({t: d.nome, sotto: b.titolo ? (s.suona ? '▶︎ ' : 'In pausa · ') + b.titolo + (b.artista ? ' – ' + b.artista : '') : 'Niente in riproduzione', i: A.rc.id() === d.id ? 'check' : (d.tipo === 'mac' || d.tipo === 'pc' ? 'computer' : 'telefono'), ok: A.rc.id() === d.id,
      f: () => menuUnDispositivo(d)});
  });
  const au = (M().lettore && M().lettore()) || $('au');   // il lettore che suona adesso (dopo una dissolvenza è l'altro)
  if (au && au.webkitShowPlaybackTargetPicker) voci.push({t: 'AirPlay e altoparlanti', sotto: 'Casse, TV e cuffie Bluetooth', i: 'airplay', f: () => { try { au.webkitShowPlaybackTargetPicker(); } catch (e) { toast('Scegli l\'uscita dal Centro di Controllo'); } }});
  if (!L.length) voci.push({t: 'Nessun altro dispositivo', sotto: 'Apri Atlante Musica sugli altri dispositivi (stesso account)', off: true});
  scheda('<div class="sh-t"><span class="tx"><b>Riproduci su…</b><span>I dispositivi con Atlante aperto, del tuo account</span></span></div>', voci);
}
function menuUnDispositivo(d) {
  const st = M().stato(), mio = st.id && A.lib.brano(st.id), s = d.stato || {};
  const voci = [{t: 'Comanda ' + d.nome, sotto: 'Il lettore mostra la sua musica e i tasti vanno a lui', i: 'dispositivi', f: () => { A.rc.scegli(d.id); toast('Comandi ' + d.nome); apriLettore(); }}];
  if (mio && mio.remote && !RC()) voci.push({t: 'Passa la mia musica a ' + d.nome, sotto: 'Dallo stesso punto; qui si ferma', i: 'vai', f: () => A.rc.riproduciSu(d.id).then(ok => { if (ok) { toast('Suona su ' + d.nome); apriLettore(); } })});
  if (Array.isArray(s.coda) && s.coda.length) voci.push({t: 'Ascolta qui la sua musica', sotto: 'Dallo stesso punto; là si ferma', i: 'down', f: () => { A.rc.scegli(d.id); if (A.rc.ascoltaQui()) toast('La musica passa qui'); }});
  scheda('<div class="sh-t"><span class="tx"><b>' + esc(d.nome) + '</b><span>' + esc(nomeTipo(d.tipo)) + '</span></span></div>', voci);
}

/* ---------- il lettore ---------- */
const NP = {aperto: false, modo: ls.get('am-np-modo', 'copertina'), trascina: null, cop: '', codaK: ''};
if (['copertina', 'testo', 'coda'].indexOf(NP.modo) < 0) NP.modo = 'copertina';
function inOnda() {   // cosa mostrare: il brano di qui o quello del dispositivo comandato
  if (RC()) {
    const s = A.rc.stato() || {}, b = s.brano || {};
    // la copertina la manda l'altro dispositivo: solo un indirizzo web vero
    const cop = /^https?:\/\/[^\s"'<>\\`]+$/i.test(b.copertina || '') ? b.copertina : '';
    return {rc: true, titolo: b.titolo || 'Niente in riproduzione', artista: b.artista || '', cop, suona: !!s.suona, t: A.rc.tempo(), d: +b.durata || 0,
      id: null, fav: false, da: 'Su ' + A.rc.nome()};
  }
  const st = M().stato(), t = st.id && A.lib.brano(st.id);
  if (!t) return null;
  return {titolo: t.title || 'Senza titolo', artista: [t.artist, t.album].filter(Boolean).join(' — '), cop: copUrl(t, 640), suona: st.voluta, t: st.t, d: st.d || t.duration || 0,
    id: t.id, fav: !!t.fav, da: st.da, attesa: st.attesa, serveTocco: st.serveTocco};
}
function apriLettore() {
  if (NP.aperto) return;
  if (!inOnda()) return;
  NP.aperto = true;
  const np = $('np'); np.classList.add('on'); np.setAttribute('aria-hidden', 'false');
  D.documentElement.style.overflow = 'hidden';
  guardia();
  modoLettore(NP.modo, true);
  disegnaLettore(); tic();
}
function chiudiLettore() {
  if (!NP.aperto) return;
  NP.aperto = false;
  const np = $('np'); np.classList.remove('on'); np.setAttribute('aria-hidden', 'true');
  D.documentElement.style.overflow = '';
  if (A.testo && A.testo.aperto()) A.testo.chiudi();
}
function modoLettore(m, subito) {
  const K = A.testo;   // il karaoke: se il suo script non è partito il tasto non c'è e il lettore va lo stesso
  if (m === 'testo' && !K) m = 'copertina'; else ls.set('am-np-modo', m);
  NP.modo = m;
  $('npArt').hidden = m !== 'copertina';
  $('npTesto').hidden = m !== 'testo';
  // in pausa niente sincronia; leggero e in pausa niente traduzione (la guardia del karaoke)
  $('npTBar').hidden = m !== 'testo' || !K || K.modo() === 'pausa';
  $('npLingua').hidden = !K || K.modo() !== 'pieno';
  $('npCoda').hidden = m !== 'coda';
  $('npBtTesto').classList.toggle('on', m === 'testo');
  $('npBtCoda').classList.toggle('on', m === 'coda');
  if (m === 'testo' && NP.aperto) K.apri($('npTesto')); else if (K && K.aperto()) K.chiudi();
  if (m === 'coda') disegnaCoda(true);
  if (!subito) disegnaLettore();
}
function disegnaLettore() {
  if (D.hidden) return;
  const x = inOnda(), mini = $('mini');
  mini.hidden = !x;
  D.body.classList.toggle('conmini', !!x);
  mini.classList.toggle('rc', RC());
  $('np').classList.toggle('rc', RC());
  if (!x) { if (NP.aperto) chiudiLettore(); return; }
  $('miniT').textContent = x.titolo; $('miniA').textContent = x.rc ? x.da : x.artista;
  const cu = x.cop || '';
  if ($('miniCv').dataset.u !== cu) { $('miniCv').dataset.u = cu; $('miniCv').innerHTML = copDa(cu); }
  const pp = x.suona ? ic('pause') : ic('play');
  if ($('miniPP').dataset.s !== String(x.suona)) { $('miniPP').dataset.s = String(x.suona); $('miniPP').innerHTML = pp; $('npPP').innerHTML = pp; }
  const tocca = $('tocca'); tocca.hidden = !x.serveTocco || NP.aperto;
  if (!NP.aperto) return;
  const np = $('np');
  np.classList.toggle('pausa', !x.suona);
  $('npT').textContent = x.titolo; $('npA').textContent = x.artista;
  $('npDa').textContent = x.rc ? x.da : x.attesa === 'rete' ? 'Aspetto la rete: riparte da solo' : x.serveTocco ? 'Tocca ▶︎ per riprendere' : x.da ? 'Da «' + x.da + '»' : '';
  if (NP.cop !== cu) { NP.cop = cu; $('npArt').innerHTML = copDa(cu); }
  $('npFav').innerHTML = ic(x.fav ? 'starOn' : 'star'); $('npFav').classList.toggle('on', x.fav);
  const st = M().stato();
  $('npSh').classList.toggle('on', st.shuffle);
  $('npRp').classList.toggle('on', st.repeat !== 'off'); $('npRp').innerHTML = ic(st.repeat === 'one' ? 'repeat1' : 'repeat');
  const rc = $('npRc'); rc.hidden = !x.rc;
  if (x.rc) $('npRcT').textContent = 'Comandi ' + A.rc.nome();
  $('npBtTimer').innerHTML = ic('timer') + (st.timer ? '<small>' + (st.timer === 'fine' ? 'fine' : Math.max(1, Math.round((st.timer - Date.now()) / 60000)) + "'") + '</small>' : '');
  $('npBtTimer').classList.toggle('on', !!st.timer);
  $('npBtDisp').classList.toggle('on', RC());
  if (NP.modo === 'coda') disegnaCoda(false);
}
function tic() {   // tempi e barre: quattro volte al secondo, solo con l'app a schermo
  if (D.hidden) return;
  const x = inOnda();
  if (!x) return;
  const d = x.d || 0, t = NP.trascina != null ? NP.trascina * d : Math.min(x.t || 0, d || Infinity);
  const f = d ? Math.max(0, Math.min(1, t / d)) : 0;
  $('miniBar').style.width = (f * 100).toFixed(2) + '%';
  if (!NP.aperto) return;
  $('npFill').style.width = (f * 100).toFixed(2) + '%';
  $('npT0').textContent = A.fmt(t);
  $('npT1').textContent = d ? '-' + A.fmt(Math.max(0, d - t)) : '';
}
setInterval(tic, 250);
// la barra del tempo: si tocca o si trascina; al rilascio la musica va lì
(function () {
  const bar = () => $('npBar');
  let su = false;
  const frazione = e => { const r = bar().getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
  D.addEventListener('pointerdown', e => {
    if (!e.target.closest || !e.target.closest('#npBar')) return;
    su = true; bar().classList.add('tocca'); NP.trascina = frazione(e);
    try { bar().setPointerCapture(e.pointerId); } catch (er) { }
    tic();
  });
  D.addEventListener('pointermove', e => { if (su) { NP.trascina = frazione(e); tic(); } });
  const fine = e => {
    if (!su) return;
    su = false; bar().classList.remove('tocca');
    const x = inOnda(), f = e.type === 'pointercancel' ? null : NP.trascina;
    NP.trascina = null;
    if (x && x.d && f != null) comando('seek', {t: f * x.d});
    tic();
  };
  D.addEventListener('pointerup', fine);
  D.addEventListener('pointercancel', fine);
})();
// scorrere giù il lettore lo chiude (dalla testata o dalla copertina)
(function () {
  let y0 = null;
  D.addEventListener('touchstart', e => { const t = e.target; y0 = t.closest && (t.closest('.nph') || t.closest('#npArt')) ? e.touches[0].clientY : null; }, {passive: true});
  D.addEventListener('touchend', e => { if (y0 != null && e.changedTouches[0].clientY - y0 > 90) chiudiLettore(); y0 = null; }, {passive: true});
})();

/* ---------- la coda nel lettore ---------- */
function disegnaCoda(forza) {
  const el = $('npCoda'); if (!el || el.hidden) return;
  if (RC()) {
    const s = A.rc.stato() || {}, k = 'rc|' + (s.coda || []).join(',');
    if (!forza && k === NP.codaK) return;
    NP.codaK = k;
    const tr = (s.coda || []).slice(1, 101).map(sid => A.lib.brano('r' + sid)).filter(Boolean);
    el.innerHTML = '<div class="h2">Dopo, su ' + esc(A.rc.nome()) + '</div>' + (tr.map(t => '<div class="q">' + cop(t, 160) + '<span class="tx"><b>' + esc(t.title) + '</b><span>' + esc(t.artist || '') + '</span></span></div>').join('') || '<p class="consiglio">Niente in coda</p>');
    return;
  }
  const st = M().stato(), k = st.i + '|' + st.coda.length + '|' + st.coda.slice(st.i, st.i + 120).join(',') + '|' + st.shuffle + st.repeat;
  if (!forza && k === NP.codaK) return;
  NP.codaK = k;
  let h = '<div class="h2">Dopo' + (st.da ? ' <small>da «' + esc(st.da) + '»</small>' : '') + '</div>';
  const fino = Math.min(st.coda.length, st.i + 1 + 200);
  let n = 0;
  for (let j = st.i + 1; j < fino; j++) {
    const t = A.lib.brano(st.coda[j]); if (!t) continue;
    n++;
    h += '<div class="q" data-j="' + j + '">' + cop(t, 160) + '<span class="tx"><b>' + esc(t.title) + '</b><span>' + esc(t.artist || '') + '</span></span>' +
      '<button class="x" data-a="coda-togli" data-j="' + j + '" aria-label="Togli dalla coda">' + ic('close') + '</button><span class="mn" aria-label="Sposta">' + ic('maniglia') + '</span></div>';
  }
  if (!n) h += '<p class="consiglio">Niente dopo questo brano' + (st.repeat === 'all' ? ': ricomincia la coda' : '') + '.</p>';
  else if (st.coda.length > fino) h += '<p class="consiglio">E altri ' + num(st.coda.length - fino) + '.</p>';
  if (st.coda.length > 1) h += '<button class="pulsante rosso" data-a="coda-svuota">' + ic('trash') + 'Svuota la coda</button>';
  el.innerHTML = h;
}
AZ['coda-togli'] = b => { M().togli(+b.dataset.j); };
AZ['coda-svuota'] = () => { const n = M().togliDopo(); if (n) toast(nBrani(n) + ' tolti dalla coda'); };
AZ['coda-suona'] = b => M().vaiA(+b.dataset.j);
// spostare un brano nella coda: si trascina dalla maniglia
(function () {
  let T = null;
  D.addEventListener('pointerdown', e => {
    const mn = e.target.closest && e.target.closest('#npCoda .mn'); if (!mn) return;
    const q = mn.closest('.q'); if (!q) return;
    e.preventDefault();
    T = {q, da: +q.dataset.j, y0: e.clientY, h: q.offsetHeight, righe: Array.from(D.querySelectorAll('#npCoda .q'))};
    q.classList.add('trascina');
    try { mn.setPointerCapture(e.pointerId); } catch (er) { }
  });
  D.addEventListener('pointermove', e => { if (T) T.q.style.transform = 'translateY(' + (e.clientY - T.y0) + 'px)'; });
  const fine = e => {
    if (!T) return;
    const passi = Math.round((e.clientY - T.y0) / T.h), k = T.righe.indexOf(T.q), dest = T.righe[Math.max(0, Math.min(T.righe.length - 1, k + passi))];
    T.q.classList.remove('trascina'); T.q.style.transform = '';
    const a = dest ? +dest.dataset.j : T.da;
    if (e.type !== 'pointercancel' && a !== T.da) M().sposta(T.da, a);
    T = null;
  };
  D.addEventListener('pointerup', fine);
  D.addEventListener('pointercancel', fine);
})();
// un tocco su un brano della coda lo fa suonare (non sulla maniglia né sulla ×)
D.addEventListener('click', e => {
  const q = e.target.closest && e.target.closest('#npCoda .q[data-j]');
  if (!q || e.target.closest('[data-a]') || e.target.closest('.mn')) return;
  M().vaiA(+q.dataset.j);
});

/* ---------- aggiornamenti dagli altri pezzi ---------- */
function segnaCorrente() {
  const id = RC() ? null : M().stato().id;
  D.querySelectorAll('.trk[data-id]').forEach(el => el.classList.toggle('cur', el.dataset.id === id));
}
function pagineCon(...p) { return p.indexOf(pagina().p) >= 0; }
function avvia() {
  // le icone dei tasti fissi
  const T = D.querySelectorAll('#tabs button');
  T[0].innerHTML = ic('libreria') + 'Libreria'; T[1].innerHTML = ic('cerca') + 'Cerca'; T[2].innerHTML = ic('altro') + 'Altro';
  D.querySelector('#mini [data-a="next"]').innerHTML = ic('next');
  D.querySelector('.nph .giu').innerHTML = ic('giu');
  D.querySelector('.nph .round').innerHTML = ic('more');
  $('npPrev').innerHTML = ic('prev'); $('npNext').innerHTML = ic('next'); $('npSh').innerHTML = ic('shuffle'); $('npRp').innerHTML = ic('repeat');
  $('npBtTesto').innerHTML = ic('testo'); $('npBtCoda').innerHTML = ic('coda'); $('npBtDisp').innerHTML = ic('dispositivi'); $('npBtTimer').innerHTML = ic('timer');
  $('npBtTesto').hidden = !A.testo;   // il karaoke si toglie solo se il suo script non è partito
  $('dlpill').innerHTML = ic('down') + '<span id="dlN"></span>';

  A.su('brano', () => { segnaCorrente(); disegnaLettore(); if (NP.modo === 'coda') disegnaCoda(true); });
  ['stato', 'suona', 'pausa', 'serveTocco', 'timer'].forEach(n => A.su(n, disegnaLettore));
  A.su('coda', () => { if (NP.aperto && NP.modo === 'coda') disegnaCoda(false); });
  A.su('rc', () => { disegnaLettore(); segnaCorrente(); if (pagineCon('altro')) presto(200); });
  A.su('preferito', () => { disegnaLettore(); if (pagineCon('preferiti')) presto(300); else ridisegnaV(); });
  A.su('libreria', () => presto(500));
  A.su('liste', () => { if (pagineCon('home', 'playlist', 'pl', 'macpl', 'macpl1', 'atlante')) presto(300); });
  // lo stato del Mac nella Libreria; con la libreria vuota la pagina intera («Carico la libreria…» o «è vuota»)
  const statoLib = () => {
    if (D.hidden) { daRifare = true; return; }
    if (pagineCon('home') && !A.lib.braniOrdinati().length) { presto(100); return; }
    const s = $('statoLib'); if (s) s.innerHTML = statoRete();
  };
  A.su('catalogo', statoLib);
  A.su('mac', () => { statoLib(); ridisegnaV(); });
  A.su('cloud', () => ridisegnaV());
  A.su('io', () => { if (pagineCon('altro', 'home')) presto(100); });
  let covT = 0;
  A.su('copertina', () => { clearTimeout(covT); covT = setTimeout(() => { ridisegnaV(); NP.cop = ''; disegnaLettore(); }, 250); });
  let dlT = 0;
  A.su('download', () => { clearTimeout(dlT); dlT = setTimeout(pillola, 400); });
  A.su('caricamento', () => { clearTimeout(dlT); dlT = setTimeout(pillola, 400); });
  A.su('disco', () => { if (D.hidden) { daRifare = true; return; } const x = $('discoBox'); if (x) x.innerHTML = statoDisco(); });
  A.su('testi', () => { clearTimeout(dlT); dlT = setTimeout(pillola, 400); });
  A.su('modulo', k => { if (k) { chiudiLettore(); guardia(); } });
  D.addEventListener('visibilitychange', () => { if (!D.hidden) { if (daRifare) render(true); disegnaLettore(); pillola(); } });
  render();
  disegnaLettore();
  pillola();
  // con l'app aperta su più dispositivi, quello che suona altrove si vede in «Riproduci su»: l'elenco si aggiorna da solo
  // solo quando serve (scheda aperta o dispositivo comandato), non in sottofondo
}
function pillola() {   // quanti brani stanno arrivando sul telefono (in alto a destra)
  if (D.hidden) return;
  const s = A.scarica.stato(), p = $('dlpill');
  const on = s.coda > 0 && (A.mac.su || !!s.ora) && !s.pieno;
  p.hidden = !on || pagineCon('scaricati');
  if (on) $('dlN').textContent = num(s.coda);
  if (pagineCon('scaricati')) { const b = $('dlBox'); if (b) { b.innerHTML = statoDownload(); spazio(); } }
}

A.ui = {avvia, tab, vai, indietro, render, apriLettore, chiudiLettore, chiudiScheda, scheda, inOnda, comando, LISTE, NAV};
})(window);
