/* Atlante Musica – i brani sul telefono.
   «Scarica tutta la musica» è acceso di serie (non sul Mac mini stesso): un brano alla volta, prima preferiti, playlist
   e più ascoltati, poi il resto per artista e album; dei doppioni uno solo; i brani tolti a mano non tornano da soli;
   con lo spazio finito ci si ferma per un giorno. Un brano ascoltato per 10 s passa davanti; i prossimi 3 della coda
   si prendono subito. CON L'APP NASCOSTA SOLO QUELLO CHE SERVE ALLA MUSICA: i prossimi 3 brani (sotto i 40 MB);
   la libreria riprende quando l'app torna a schermo (iOS chiude le app nascoste che usano troppa memoria).
   CON IL MAC SPENTO SI SCARICA DAL CLOUD: i brani che il cloud ha (AAC più leggero); quando il Mac torna, quei brani si
   sostituiscono con il suo file (am-dacloud). */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const DL_MAX = 120e6, DL_NASCOSTA = 40 * 1024 * 1024, PIENO = 86400000;
if (!ls.get('am-tutto-2', false)) {   // (31/10) acceso di nuovo una volta dove era spento, non sul Mac mini
  ls.set('am-tutto-2', true);
  if (ls.get('am-tutto', true) === false && !(ls.get('am-io', {}) || {}).stessoMac) ls.del('am-tutto');
}
const D = {coda: ls.get('am-dlq', []), auto: new Set(ls.get('am-auto', [])), tolti: new Set(ls.get('am-tolti', [])),
  tutto: ls.get('am-tutto', true), ora: null, presi: new Set(), gira: false, attesa: false, disco: false, t: 0, salvaT: 0,
  fatti: 0, blocco: null, daCloud: new Set(ls.get('am-dacloud', []))};
const T = () => A.lib.T;
// da dove si scarica: il Mac (il suo file) o, con il Mac spento, il cloud (solo i brani che ha)
const cloudSu = () => !!(A.cloudPronto && A.cloudPronto() && !A.cloudGiu());
const rete = () => A.mac.su || cloudSu();
const raggiungibile = t => !!t && (A.mac.su || A.cloudHa(t.sid));
const pieno = () => Date.now() - ls.get('am-pieno', 0) < PIENO;
function salva(subito) {
  clearTimeout(D.salvaT);
  const f = () => { ls.set('am-dlq', D.coda); ls.set('am-auto', Array.from(D.auto)); ls.set('am-dacloud', Array.from(D.daCloud)); };
  if (subito) f(); else D.salvaT = setTimeout(f, 1500);
}
const tuttoScelto = () => { try { return G.localStorage.getItem('am-tutto') !== null; } catch (e) { return true; } };

/* l'ordine di «scarica tutto» (senza rete: lo provano le prove) */
function ordina(brani, o) {
  const rank = t => (t.fav ? 0 : o.inPl.has(t.id) ? 1 : t.plays ? 2 : 3);
  const tr = brani.filter(t => t.remote && !t.gone && !o.saved.has(t.id) && !o.tolti.has(t.id) && !o.inCoda.has(t.id) && !(t.size > DL_MAX));
  tr.sort((a, b) => rank(a) - rank(b) || (b.plays || 0) - (a.plays || 0) || A.cmp(a.albumArtist || a.artist, b.albumArtist || b.artist) ||
    A.cmp(a.album, b.album) || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0) || (a.added || 0) - (b.added || 0));
  const gm = o.gemelli, presi = new Set(), scelti = [];
  for (const t of tr) {
    const g = gm.get(t.id);
    if (g && g.some(x => x !== t.id && (presi.has(x) || o.inCoda.has(x) || o.tolti.has(x) || o.saved.has(x)))) continue;
    presi.add(t.id); scelti.push(t.id);
  }
  return scelti;
}

function tutto() {
  if (!D.tutto || !A.archivio.pronto() || !rete() || A.mac.scan || !(A.mac.su ? A.mac.n : T().size) || pieno()) return;
  const io = A.io || {};
  if (!io.ruolo && !tuttoScelto()) return;   // prima di sapere chi è questo dispositivo (forse il Mac mini stesso)
  if (io.stessoMac && !tuttoScelto()) return;
  const inCoda = new Set(D.coda);
  for (const x of Array.from(D.auto)) if (!inCoda.has(x)) D.auto.delete(x);
  const scelti = ordina(Array.from(T().values()), {saved: A.lib.saved, tolti: D.tolti, inCoda, gemelli: A.lib.gemelli(),
    inPl: A.liste ? A.liste.inPlaylist() : new Set(), brano: id => T().get(id)});
  if (!scelti.length) { salva(); return; }
  scelti.forEach(id => D.auto.add(id));
  D.coda.push.apply(D.coda, scelti);
  salva();
  if (!ls.get('am-tutto-avviso', false)) { ls.set('am-tutto-avviso', true); if (A.toast) A.toast('Scarico tutta la musica su questo dispositivo (' + scelti.length + ' brani)'); }
  gira();
}
function metti(ids, o) {   // «Scarica»: in coda (davanti con o.davanti); toccato a mano non è più «tolto»
  o = o || {};
  const inCoda = new Set(D.coda), gm = A.lib.gemelli(), nuovi = [];
  for (const id of ids || []) {
    const t = T().get(id);
    if (!t || !t.remote || A.lib.sulTelefono(id)) continue;
    const g = gm.get(id);
    if (g && g.some(x => x !== id && inCoda.has(x))) continue;
    if (!o.silenzio) { D.tolti.delete(id); D.auto.delete(id); }
    const k = D.coda.indexOf(id);
    if (k >= 0) { if (!o.davanti) continue; D.coda.splice(k, 1); }
    inCoda.add(id); nuovi.push(id);
  }
  if (o.davanti) D.coda.unshift.apply(D.coda, nuovi); else D.coda.push.apply(D.coda, nuovi);
  if (!o.silenzio) ls.set('am-tolti', Array.from(D.tolti));
  salva();
  A.archivio.persistente();
  gira();
  A.emetti('download');
  return nuovi.length;
}
function scegliTutto(on) {
  D.tutto = !!on; ls.set('am-tutto', D.tutto);
  if (on) { ls.set('am-pieno', 0); tutto(); }
  else { D.coda = D.coda.filter(x => !D.auto.has(x)); D.auto.clear(); salva(true); }
  A.emetti('download');
}
// brano ascoltato per 10 s: resta sul telefono (in testa alla coda, e subito se non si sta già prendendo altro)
function tieni(id) {
  const t = T().get(id);
  if (!t || !t.remote || A.lib.sulTelefono(id) || D.tolti.has(id)) return;
  D.auto.delete(id);
  const k = D.coda.indexOf(id); if (k >= 0) D.coda.splice(k, 1);
  D.coda.unshift(id); salva();
  if (!D.presi.size) prendi(id);
  gira();
}
// i 3 brani dopo quello che suona, subito (con l'app nascosta solo se piccoli)
function prossimi(ids) {
  if (!A.archivio.pronto() || !rete() || pieno()) return;
  for (const id of ids || []) {
    const t = T().get(id);
    if (t && t.remote && raggiungibile(t) && !A.lib.sulTelefono(id) && !D.tolti.has(id) && !(t.size > DL_MAX) && !(G.document.hidden && t.size > DL_NASCOSTA)) prendi(id);
  }
}
function prendi(id) {
  if (A.lib.saved.has(id) || D.presi.has(id) || D.ora === id) return;
  D.presi.add(id);
  uno(id).then(r => {
    D.presi.delete(id);
    if (r === 'ok' || r === 'full' || r === 'grande') { const k = D.coda.indexOf(id); if (k >= 0) { D.coda.splice(k, 1); salva(); } }
    if (r === 'full') segnaPieno();
    A.emetti('download', id);
  });
}
let catena = Promise.resolve();   // un file alla volta: la rete resta alla musica
function uno(id, meglio) { const p = catena.then(() => unoAdesso(id, meglio)); catena = p.catch(() => { }); return p; }
// meglio: il brano è sul telefono dal cloud e ora si prende il file del Mac
async function unoAdesso(id, meglio) {
  if (A.lib.sulTelefono(id) && !meglio) return 'ok';
  const t = T().get(id); if (!t) return 'wait'; if (!t.remote) return 'ok';
  if (t.size > DL_MAX) return 'grande';
  const cloud = !A.mac.su;
  if (meglio && cloud) return 'net';
  if (cloud && !A.cloudHa(t.sid)) return 'net';
  const c = new AbortController(); let tm = setTimeout(() => c.abort(), 20000);
  try {
    // no-store: il salvataggio non passa dalla cache HTTP (non rallenta lo streaming dello stesso brano)
    const r = await fetch(cloud ? A.urlCloud(t.sid) : A.urlMac(t.sid), {cache: 'no-store', signal: c.signal});
    clearTimeout(tm);
    if (cloud && (r.status === 429 || r.status >= 500)) { let j = null; try { j = await r.json(); } catch (e) { } A.cloudSegnaGiu(r, j, 'scarica'); return 'net'; }
    if (r.status === 404) return cloud ? 'net' : 'disk';
    if (!r.ok) return 'net';
    const n = +(r.headers.get('content-length') || 0);
    if (n > DL_MAX) { try { c.abort(); } catch (e) { } return 'grande'; }
    tm = setTimeout(() => c.abort(), 60000 + (n || t.size || 0) / 50);   // al più come a 50 KB/s, e almeno un minuto
    const b = await r.blob();
    clearTimeout(tm);
    await A.archivio.metti('files', b, id);
    A.lib.saved.add(id); D.fatti++;
    if (cloud) D.daCloud.add(id); else D.daCloud.delete(id);
    A.lib.tieniCopertina(t);
    return 'ok';
  } catch (e) {
    clearTimeout(tm);
    return e && (e.name === 'QuotaExceededError' || /quota/i.test(e.message || '')) ? 'full' : 'net';
  }
}
function segnaPieno() {
  ls.set('am-pieno', Date.now());
  A.diario('spazio esaurito: download fermi per un giorno');
  if (A.toast) A.toast('Spazio esaurito sul telefono: i download riprendono domani');
}
async function gira() {
  if (D.gira || !rete() || !(D.coda.length || (A.mac.su && D.daCloud.size)) || !A.archivio.pronto()) return;
  D.gira = true; D.attesa = false; D.disco = false; clearTimeout(D.t); D.t = 0;
  let falliti = 0, riletto = false;
  blocca(true);
  try {
    while (rete()) {
      if (G.document.hidden) break;   // con l'app nascosta la libreria aspetta
      let id = null, meglio = false;
      for (let k = 0; k < D.coda.length; k++) {
        const x = D.coda[k], t = T().get(x);
        if (A.lib.sulTelefono(x) || (t && !t.remote)) { D.coda.splice(k--, 1); continue; }
        if (t && !D.presi.has(x) && raggiungibile(t)) { id = x; break; }
      }
      // finita la coda, con il Mac: i brani presi dal cloud diventano il file del Mac (non quello che suona adesso)
      if (!id && A.mac.su) {
        const ora = A.motore ? A.motore.stato().id : null;
        for (const x of Array.from(D.daCloud)) {
          const t = T().get(x);
          if (!t || !t.remote || !A.lib.saved.has(x) || D.tolti.has(x)) { D.daCloud.delete(x); continue; }
          if (x !== ora && !D.presi.has(x)) { id = x; meglio = true; break; }
        }
      }
      if (!id) break;
      D.ora = id; A.emetti('download', id);
      const r = await uno(id, meglio);
      D.ora = null;
      if (meglio && r !== 'ok' && r !== 'net') D.daCloud.delete(id);   // il Mac non ce l'ha: resta quello del cloud
      const k = D.coda.indexOf(id);
      if (r === 'ok' || r === 'grande') { if (k >= 0) D.coda.splice(k, 1); falliti = 0; D.disco = false; }
      else if (r === 'full') { D.coda.length = 0; segnaPieno(); }
      else {
        if (k >= 0) D.coda.push(D.coda.splice(k, 1)[0]);
        D.disco = r === 'disk';
        if (D.disco && !riletto) { riletto = true; setTimeout(() => A.lib.catalogo(), 3000); }   // il disco di backup è scollegato?
        if (++falliti >= 3) D.attesa = true; else await A.pausa(4000);
      }
      salva(); A.emetti('download', id);
      if (D.attesa) break;
    }
  } finally {
    salva(true); D.gira = false; blocca(false);
    if (D.attesa && D.coda.length) D.t = setTimeout(() => { D.t = 0; if (rete() && !D.disco) gira(); else A.lib.catalogo(); }, 30000);
    A.emetti('download');
  }
}
// lo schermo resta acceso mentre si scarica con l'app aperta (si ferma da solo quando finisce)
async function blocca(on) {
  try {
    if (on && !D.blocco && G.navigator.wakeLock && !G.document.hidden && D.coda.length > 3) D.blocco = await G.navigator.wakeLock.request('screen');
    else if (!on && D.blocco) { const b = D.blocco; D.blocco = null; await b.release(); }
  } catch (e) { D.blocco = null; }
}
async function togli(ids) {   // «Rimuovi dal telefono»: non torna da solo
  for (const id of ids) {
    A.lib.saved.delete(id); D.tolti.add(id); D.auto.delete(id); D.daCloud.delete(id);
    const k = D.coda.indexOf(id); if (k >= 0) D.coda.splice(k, 1);
    await A.archivio.togli('files', id).catch(() => { });
  }
  ls.set('am-tolti', Array.from(D.tolti)); salva();
  A.lib.cambiata(); A.emetti('download');
}
// il file di questo brano è arrivato dal disco (disco.js): non si scarica più, né si sostituisce
function dalDisco(id) {
  D.tolti.delete(id); D.auto.delete(id); D.daCloud.delete(id);
  const k = D.coda.indexOf(id); if (k >= 0) D.coda.splice(k, 1);
  ls.set('am-tolti', Array.from(D.tolti)); salva();
}
// il file di questo brano è arrivato da internet o dal cloud (condivisi.js, con il Mac spento): con il Mac collegato si
// sostituisce con il suo file (la qualità migliore), come quelli presi dal cloud
function daRete(id) {
  D.tolti.delete(id); D.auto.delete(id); D.daCloud.add(id);
  const k = D.coda.indexOf(id); if (k >= 0) D.coda.splice(k, 1);
  ls.set('am-tolti', Array.from(D.tolti)); salva();
  if (A.mac.su) setTimeout(gira, 1000);   // il Mac c'è: il suo file adesso
}
// «Ferma i download»: la coda si svuota (anche i «Scarica» toccati a mano) e «Scarica tutta la musica» si spegne
function ferma() {
  const n = D.coda.length;
  D.tutto = false; ls.set('am-tutto', false);
  D.coda.length = 0; D.auto.clear(); salva(true);
  A.emetti('download');
  return n;
}
// «Cancella i brani scaricati»: via i file dei brani del Mac (restano sul Mac e si ascoltano quando risponde); i brani
// propri del telefono restano. Quello che suona adesso resta finché suona
async function cancella() {
  ferma();
  const ora = A.motore ? A.motore.stato().id : null;
  let n = 0;
  for (const id of Array.from(A.lib.saved)) {
    const t = T().get(id);
    if (!t || !t.remote || id === ora) continue;
    A.lib.saved.delete(id); n++;
    await A.archivio.togli('files', id).catch(() => { });
  }
  A.lib.cambiata(); A.emetti('download');
  return n;
}
G.document && G.document.addEventListener && G.document.addEventListener('visibilitychange', () => { if (!G.document.hidden) gira(); });
// l'elenco del cloud aggiornato (anche con il Mac spento): si scarica da lì quello che ha
A.su('cloud', () => { if (!A.mac.su) { tutto(); gira(); } });
// il Mac di nuovo collegato: la coda riparte subito (prima aspettava di riaprire l'app)
A.su('mac', su => { if (su) setTimeout(gira, 1000); });

A.scarica = {ordina, tutto, metti, scegliTutto, tieni, prossimi, gira, togli, ferma, cancella, dalDisco, daRete, D,
  stato: () => ({coda: D.coda.length, ora: D.ora, attesa: D.attesa, disco: D.disco, tutto: D.tutto, pieno: pieno(), fatti: D.fatti,
    cloud: !A.mac.su && cloudSu(), dalCloud: !A.mac.su && cloudSu() ? D.coda.filter(x => { const t = T().get(x); return t && A.cloudHa(t.sid); }).length : 0,
    daCloud: D.daCloud.size})};
})(window);
