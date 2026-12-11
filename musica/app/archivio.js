/* Atlante Musica – l'archivio del telefono (IndexedDB «atlante-musica», lo stesso di prima: niente si perde).
   meta      {id, …}       i brani: quelli del Mac hanno id «r» + id del catalogo, remote:true
   files     chiave = id   il file audio (Blob) dei brani scaricati
   covers    {key, blob}   le copertine salvate
   playlists {id, name, ids, created, updated, …}
   Il testo dei brani sta in un archivio a parte, «am-testi» (store «testi»). */
(function (G) {
'use strict';
const A = G.A;
let DB = null, apertura = null;
// SENZA BLOCCHI: un archivio che non risponde (un'altra finestra lo tiene, un iOS che si inceppa) non ferma l'app.
// Dopo 8 s si parte senza; se poi si apre, lo dice con l'evento «archivio» (la libreria lo legge allora)
const entro = (p, ms, v) => Promise.race([p, new Promise(r => setTimeout(() => r(v), ms))]);
const APRI_MAX = 8000, TESTO_MAX = 3000;

function apri() {
  if (apertura) return apertura;
  let tardi = false;
  const p = new Promise(ok => {
    try {
      const r = G.indexedDB.open('atlante-musica', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('meta', {keyPath: 'id'}); d.createObjectStore('files');
        d.createObjectStore('covers', {keyPath: 'key'}); d.createObjectStore('playlists', {keyPath: 'id'});
      };
      r.onsuccess = () => {
        DB = r.result; DB.onversionchange = () => { try { DB.close(); } catch (e) { } };
        ok(true);
        if (tardi) { A.diario('archivio aperto in ritardo'); A.emetti('archivio'); }
      };
      r.onerror = () => { A.diario('archivio non disponibile', {err: String(r.error)}); ok(false); };
      r.onblocked = () => A.diario('archivio bloccato da un\'altra finestra');
    } catch (e) { ok(false); }
  });
  apertura = entro(p, APRI_MAX, null).then(x => {
    if (x === null) { tardi = true; A.diario('archivio lento: parto senza'); return false; }
    return x;
  });
  return apertura;
}
const rq = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const st = (n, m) => DB.transaction(n, m || 'readonly').objectStore(n);
// una scrittura è fatta solo a transazione conclusa: così «spazio esaurito» arriva come errore vero
function scrivi(n, fn) {
  if (!DB) return Promise.reject(new Error('archivio non disponibile'));
  return new Promise((ok, ko) => {
    const tx = DB.transaction(n, 'readwrite');
    fn(tx.objectStore(n));
    tx.oncomplete = () => ok();
    tx.onerror = e => ko((e.target && e.target.error) || tx.error);
    tx.onabort = () => ko(tx.error);
  });
}

A.archivio = {
  apri,
  pronto: () => !!DB,
  tutti: n => (DB ? rq(st(n).getAll()) : Promise.resolve([])),
  chiavi: n => (DB ? rq(st(n).getAllKeys()) : Promise.resolve([])),
  prendi: (n, k) => (DB ? rq(st(n).get(k)) : Promise.resolve(undefined)),
  metti: (n, v, k) => scrivi(n, s => (k === undefined ? s.put(v) : s.put(v, k))),
  togli: (n, k) => scrivi(n, s => s.delete(k)),
  // tante scritture a gruppi di 400, lasciando respirare l'app tra un gruppo e l'altro
  async aPezzi(n, metti, togli) {
    metti = metti || []; togli = togli || [];
    for (let i = 0; i < Math.max(metti.length, togli.length); i += 400) {
      await scrivi(n, s => { metti.slice(i, i + 400).forEach(v => s.put(v)); togli.slice(i, i + 400).forEach(k => s.delete(k)); });
      await A.pausa(0);
    }
  },
  // il telefono non deve cancellare i brani salvati quando fa spazio
  persistente() { try { if (G.navigator.storage && G.navigator.storage.persist) G.navigator.storage.persist().catch(() => { }); } catch (e) { } }
};

/* ---------- testi (karaoke) sul telefono ---------- */
let testiDB = null;
function apriTesti() {
  if (!testiDB) testiDB = new Promise((ok, ko) => {
    try {
      const r = G.indexedDB.open('am-testi', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('testi');
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
    } catch (e) { ko(e); }
  });
  return testiDB;
}
A.archivio.testo = k => entro((async () => { try { const d = await apriTesti(); const x = await rq(d.transaction('testi').objectStore('testi').get(k)); return x && x.j; } catch (e) { return null; } })(), TESTO_MAX, null);
// le chiavi dei testi sul telefono (per la scorta: quali brani ce l'hanno già), [] se l'archivio non risponde
A.archivio.chiaviTesti = () => entro((async () => { try { const d = await apriTesti(); return await rq(d.transaction('testi').objectStore('testi').getAllKeys()); } catch (e) { return []; } })(), 15000, []);
A.archivio.salvaTesto = async (k, j) => { try { const d = await apriTesti(); d.transaction('testi', 'readwrite').objectStore('testi').put({j, t: Date.now()}, k); } catch (e) { } };
})(window);
