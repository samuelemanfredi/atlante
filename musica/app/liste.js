/* Atlante Musica – playlist e Preferiti.
   Le playlist e i Preferiti stanno anche sul Mac, nell'account di chi usa l'app: così sono gli stessi su iPhone, iPad e
   Mac. Ogni modifica parte dopo 2 s; a ogni collegamento al Mac, ogni 30 s con l'app aperta e al ritorno in primo piano
   arriva quello che è cambiato sugli altri dispositivi (il Mac numera le modifiche: «seq»). Vince la modifica più
   recente. In più, in sola lettura: le playlist del Mac (cartelle «Playlist» del disco) e le Playlist di Atlante. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const P = [];
const SYNC = {visti: ls.get('am-pl-visti', {}), tolte: ls.get('am-pl-tolte', {}), seq: ls.get('am-pl-seq', 0), fav: ls.get('am-fav-agg', 0),
  favAltri: ls.get('am-fav-altri', []), toccate: new Set(), favToccati: false, t: 0, corre: false, ancora: false, no: false};
// l'ultimo elenco ricevuto resta sul telefono (am-mpl, am-atl, come prima): senza Mac si vedono lo stesso
const DELMAC = {playlist: arr(ls.get('am-mpl', [])), gruppi: arr((ls.get('am-atl', null) || {}).gruppi), letto: 0};
function arr(x) { return Array.isArray(x) ? x : []; }
let INPL = null;
const cambiate = () => { INPL = null; A.emetti('liste'); };
const salvaPl = p => A.archivio.metti('playlists', p).catch(() => { });
const T = () => A.lib.T;

async function avvia() {
  await leggi();
  A.su('archivio', () => { leggi().catch(() => { }); });   // archivio aperto in ritardo
  setInterval(() => { if (!G.document.hidden) sync(); }, 30000);
  G.document.addEventListener('visibilitychange', () => { if (!G.document.hidden) sync(); });
}
async function leggi() {
  const l = await A.archivio.tutti('playlists').catch(() => []);
  const ci = new Set(P.map(p => p.id));
  l.filter(p => p && p.id && Array.isArray(p.ids) && !ci.has(p.id)).forEach(p => P.push(p));
  P.sort((a, b) => (a.created || 0) - (b.created || 0));
  cambiate();
}
function inPlaylist() {
  if (!INPL) { INPL = new Set(); P.forEach(p => p.ids.forEach(x => INPL.add(x))); }
  return INPL;
}
const presto = () => { clearTimeout(SYNC.t); SYNC.t = setTimeout(sync, 2000); };
function tocca(p) { p.updated = Date.now(); SYNC.toccate.add(p.id); salvaPl(p); cambiate(); presto(); }

/* ---------- le mie playlist ---------- */
function crea(nome, ids) {
  const ora = Date.now();
  const p = {id: A.uid(), name: String(nome || 'Nuova playlist').slice(0, 120), ids: (ids || []).slice(), created: ora, updated: ora};
  P.push(p); tocca(p);
  return p;
}
const trova = id => P.find(p => p.id === id);
function rinomina(id, nome) { const p = trova(id); if (!p || !nome) return; p.name = String(nome).slice(0, 120); tocca(p); }
function elimina(id) {
  const k = P.findIndex(p => p.id === id); if (k < 0) return;
  P.splice(k, 1);
  A.archivio.togli('playlists', id).catch(() => { });
  SYNC.tolte[id] = Date.now(); ls.set('am-pl-tolte', SYNC.tolte);
  delete SYNC.visti[id]; ls.set('am-pl-visti', SYNC.visti);
  cambiate(); presto();
}
function aggiungi(id, ids) { const p = trova(id); if (!p) return 0; const n = (ids || []).filter(x => typeof x === 'string'); p.ids = p.ids.concat(n); tocca(p); return n.length; }
function togliBrano(id, k) { const p = trova(id); if (!p || k < 0 || k >= p.ids.length) return; p.ids.splice(k, 1); tocca(p); }
function sposta(id, da, a) {
  const p = trova(id); if (!p || da === a || da < 0 || a < 0 || da >= p.ids.length || a >= p.ids.length) return;
  p.ids.splice(a, 0, p.ids.splice(da, 1)[0]); tocca(p);
}

/* ---------- Preferiti ---------- */
// un brano dell'elenco condiviso è diventato quello della libreria del Mac (condivisi.js): nelle playlist l'id nuovo
function cambiaId(da, a) {
  let n = 0;
  for (const p of P) if (p.ids.indexOf(da) >= 0) { p.ids = p.ids.map(x => (x === da ? a : x)); tocca(p); n++; }
  return n;
}
function preferito(id, on) {
  const t = A.lib.brano(id); if (!t) return false;
  on = on == null ? !t.fav : !!on;
  if (!!t.fav === on) return on;
  if (t.ext && /^blob:/i.test(t.url || '')) return !!t.fav;   // un ascolto in memoria: riaperta l'app non c'è più
  t.fav = on;
  if (t.ext) {
    const l = (ls.get('am-fav-x', []) || []).filter(f => f && f.id !== id);
    if (on) l.push({id, url: t.url, title: t.title, artist: t.artist, album: t.album, cover: t.cover, parlato: t.parlato});
    ls.set('am-fav-x', l);
  } else {
    A.lib.salva(t);
    SYNC.fav = Date.now(); ls.set('am-fav-agg', SYNC.fav);
    if (SYNC.corre) SYNC.favToccati = true;
    presto();
  }
  A.emetti('preferito', id);
  return on;
}
function preferiti() {
  const l = [];
  for (const t of T().values()) if (t.fav && !t.gone) l.push(t);
  for (const t of A.lib.EXT.values()) if (t.fav) l.push(t);
  return l.sort((a, b) => A.cmp(a.title, b.title));
}
function favInvio() {   // i Preferiti di questo dispositivo, più quelli dell'account con brani che qui non ci sono ancora
  const ids = [], c = new Set();
  for (const t of T().values()) if (t.fav && t.remote) { ids.push(t.id); c.add(t.id); }
  for (const t of A.lib.GONE.values()) if (t.fav && !c.has(t.id)) { ids.push(t.id); c.add(t.id); }
  for (const id of SYNC.favAltri) if (!c.has(id) && !T().has(id) && !A.lib.GONE.has(id)) ids.push(id);
  return ids;
}

/* ---------- sincronizzazione con l'account ---------- */
const plInvio = p => {
  const x = {id: p.id, name: p.name, ids: p.ids, created: p.created || 1, updated: p.updated || p.created || 1};
  if (p.apple) x.apple = true; if (p.atl) x.atl = p.atl; if (p.cartella) x.cartella = p.cartella;
  return x;
};
async function sync() {
  clearTimeout(SYNC.t);
  if (!A.mac.su || !A.archivio.pronto() || SYNC.no) return;
  if (SYNC.corre) { SYNC.ancora = true; return; }
  SYNC.corre = true; SYNC.toccate.clear(); SYNC.favToccati = false;
  try {
    const manda = P.filter(p => (p.updated || p.created || 1) !== SYNC.visti[p.id]).map(plInvio);
    const tolte = Object.keys(SYNC.tolte);
    tolte.forEach(id => manda.push({id, deleted: true, updated: SYNC.tolte[id]}));
    const primo = SYNC.visti._preferiti === undefined;
    if (primo || SYNC.fav !== SYNC.visti._preferiti) {
      const ids = favInvio();
      if (!primo || ids.length) manda.push(Object.assign({id: '_preferiti', ids, updated: SYNC.fav || 1}, primo ? {unisci: true} : {}));
    }
    const gruppi = [[]]; let n = 0;   // a gruppi sotto i 700 KB: il Mac accetta 1 MB per richiesta
    for (const x of manda) {
      const k = JSON.stringify(x).length;
      if (n + k > 700000 && gruppi[gruppi.length - 1].length) { gruppi.push([]); n = 0; }
      gruppi[gruppi.length - 1].push(x); n += k;
    }
    const arr = [], alias = {};
    let seq = SYNC.seq, rifai = false;
    for (const g of gruppi) {
      const x = await A.posta(A.XAPI + 'liste', {playlist: g, dopo: SYNC.seq}, 20000);
      if (x.status === 403) { SYNC.no = true; return; }   // rete di casa senza account: le playlist restano qui
      if (!x.ok || !x.j) return;
      if ((x.j.seq || 0) < SYNC.seq) rifai = true;   // l'account sul Mac è ripartito da capo: si rimanda tutto
      arr.push.apply(arr, x.j.playlist || []); Object.assign(alias, x.j.alias || {}); seq = Math.max(seq, x.j.seq || 0);
    }
    tolte.forEach(id => delete SYNC.tolte[id]); ls.set('am-pl-tolte', SYNC.tolte);
    if (rifai) { SYNC.seq = 0; SYNC.visti = {}; ls.set('am-pl-seq', 0); ls.set('am-pl-visti', {}); SYNC.ancora = true; return; }
    applica(arr, alias);
    SYNC.seq = seq; ls.set('am-pl-seq', seq);
  } catch (e) { } finally {
    SYNC.corre = false;
    if (SYNC.ancora) { SYNC.ancora = false; presto(); }
  }
}
function applica(arr, alias) {
  let cambi = false;
  for (const vecchio of Object.keys(alias || {})) {   // la stessa playlist c'era già nell'account: resta quella
    const k = P.findIndex(p => p.id === vecchio); if (k < 0) continue;
    P.splice(k, 1); A.archivio.togli('playlists', vecchio).catch(() => { }); delete SYNC.visti[vecchio]; cambi = true;
  }
  for (const l of arr || []) {
    if (!l || !l.id) continue;
    if (l.id === '_preferiti') { applicaPreferiti(l); continue; }
    if (l.id.charAt(0) === '_') continue;   // _fissati, _meno: non ci sono in questa app (restano nell'account)
    if (SYNC.toccate.has(l.id)) continue;   // cambiata qui mentre si sincronizzava: parte la prossima volta
    SYNC.visti[l.id] = l.updated;
    const k = P.findIndex(p => p.id === l.id), loc = k >= 0 ? P[k] : null;
    if (l.deleted) { if (loc) { P.splice(k, 1); A.archivio.togli('playlists', l.id).catch(() => { }); cambi = true; } continue; }
    if (!Array.isArray(l.ids)) continue;
    if (loc && loc.updated === l.updated && loc.name === l.name && (loc.cartella || '') === (l.cartella || '') &&
        loc.ids.length === l.ids.length && loc.ids.every((x, i) => x === l.ids[i])) continue;
    const p = loc || {id: l.id};
    Object.assign(p, {name: l.name, ids: l.ids.slice(), created: l.created, updated: l.updated});
    ['apple', 'atl', 'cartella'].forEach(c => { if (l[c]) p[c] = l[c]; else delete p[c]; });
    if (!loc) P.push(p);
    salvaPl(p); cambi = true;
  }
  ls.set('am-pl-visti', SYNC.visti);
  if (cambi) { P.sort((a, b) => (a.created || 0) - (b.created || 0)); cambiate(); }
}
function applicaPreferiti(l) {
  if (SYNC.favToccati || !Array.isArray(l.ids)) return;
  SYNC.visti._preferiti = l.updated; SYNC.fav = l.updated; ls.set('am-fav-agg', SYNC.fav);
  const s = new Set(l.ids), ch = [];
  for (const t of T().values()) if (t.remote && !!t.fav !== s.has(t.id)) { t.fav = s.has(t.id); ch.push(t); }
  SYNC.favAltri = l.ids.filter(id => !T().has(id)); ls.set('am-fav-altri', SYNC.favAltri);
  ls.set('am-pl-visti', SYNC.visti);
  if (ch.length) { A.archivio.aPezzi('meta', ch, []).catch(() => { }); A.emetti('preferito'); A.emetti('liste'); }
}

/* ---------- playlist del Mac e di Atlante (sola lettura) ---------- */
async function delMac() {
  if (!A.mac.su || Date.now() - DELMAC.letto < 600000) return;
  DELMAC.letto = Date.now();
  try {
    const [a, b] = await Promise.all([A.json(A.XAPI + 'playlist', {}, 15000).catch(() => null), A.json(A.XAPI + 'tematiche', {}, 15000).catch(() => null)]);
    if (a && a.ok && a.j && Array.isArray(a.j.playlist)) DELMAC.playlist = a.j.playlist.filter(p => p && p.id && Array.isArray(p.brani));
    else if (a && a.status === 403) DELMAC.playlist = [];   // invitato: le playlist del Mac sono di Samuele
    if (b && b.ok && b.j && Array.isArray(b.j.gruppi)) DELMAC.gruppi = b.j.gruppi.filter(g => g && Array.isArray(g.playlist));
    ls.set('am-mpl', DELMAC.playlist); ls.set('am-atl', {gruppi: DELMAC.gruppi});
    A.emetti('liste');
  } catch (e) { DELMAC.letto = 0; }
}
async function tematica(id) {   // i brani di una Playlist di Atlante (id del catalogo → id della libreria)
  const x = await A.json(A.XAPI + 'tematiche/' + encodeURIComponent(id), {}, 15000);
  if (!x.ok || !x.j || !Array.isArray(x.j.brani)) throw new Error(x.status === 404 ? 'Playlist vuota' : 'Il Mac non risponde');
  return {nome: x.j.nome || '', descrizione: x.j.descrizione || '', ids: x.j.brani.map(b => 'r' + b)};
}

A.liste = {P, avvia, inPlaylist, crea, trova, rinomina, elimina, aggiungi, togliBrano, sposta, preferito, preferiti, cambiaId,
  sync, applica, delMac, tematica, DELMAC, SYNC};
})(window);
