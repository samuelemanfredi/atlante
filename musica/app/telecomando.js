/* Atlante Musica – questo dispositivo e gli altri (come Spotify Connect), gli ascolti e il diario.
   Ogni app aperta è un «dispositivo»: manda al Mac il suo stato (brano, posizione, coda dei brani della libreria) ogni
   5 s mentre suona (10 s ferma, 30 s nascosta) e a ogni cambio, e tiene aperta un'attesa lunga per i comandi degli
   altri. Da qui si può comandare un altro dispositivo («Riproduci su»: il lettore mostra il suo brano e i tasti vanno a
   lui), prendere la sua musica («Ascolta qui») o passargli la propria. Si spostano solo i brani della libreria del Mac. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const DEV = A.dev = (() => {
  const ua = G.navigator.userAgent;
  const tipo = A.isIOS ? (/iPhone|iPod/.test(ua) ? 'iphone' : 'ipad') : /Android/.test(ua) ? 'android' : /Mac/.test(ua) ? 'mac' : 'pc';
  const base = {iphone: 'iPhone', ipad: 'iPad', android: 'Android', mac: 'Mac', pc: 'Computer'}[tipo];
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : 'Safari';
  let id = ls.get('am-dev-id', '');
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) { id = A.uid().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40); ls.set('am-dev-id', id); }
  return {id, tipo, nome: ls.get('am-dev-nome', '') || (tipo === 'mac' || tipo === 'pc' ? base + ' · ' + br : base)};
})();
const R = {t: 0, corre: false, ultimo: 0, cambio: 0, attesa: false, persi: 0};
const inLib = t => !!t && !!t.remote && !!t.sid;

/* ---------- lo stato di questo dispositivo ---------- */
function stato() {
  const m = A.motore, st = m.stato(), t = st.id && A.lib.brano(st.id);
  const diario = {diario: A.diarioUltime(30)};
  if (!t) return {suona: false, vuole: false, dalMac: false, vol: 1, bloccato: !!G.document.hidden, mix: diario};
  const coda = [];
  for (let k = Math.max(0, st.i); k < st.coda.length && coda.length < 300; k++) { const x = A.lib.brano(st.coda[k]); if (inLib(x)) coda.push(x.sid); }
  const prossimo = m.prossimo(), tp = prossimo && A.lib.brano(prossimo);
  const cop = A.lib.copertina(t, 320);
  return {brano: {sid: inLib(t) ? t.sid : '', titolo: t.title, artista: t.artist || '', album: t.album || '',
    copertina: /^https?:\/\//.test(cop) ? cop : cop && !/^blob:/.test(cop) ? new URL(cop, G.location.href).href : '', durata: st.d || t.duration || 0},
    esterno: !inLib(t), suona: st.suona, t: st.t, vol: 1, vuole: st.voluta,
    dalMac: st.voluta && (st.fonte === 'mac' || (!!tp && inLib(tp) && !A.lib.sulTelefono(prossimo))),
    coda, da: st.da || '', shuffle: st.shuffle, repeat: st.repeat, bloccato: !!G.document.hidden, mix: diario};
}
function ogni() { const st = A.motore.stato(); return G.document.hidden ? 30000 : st.suona ? 5000 : 10000; }
async function invia() {
  clearTimeout(R.t); R.t = 0;
  if (!A.servito() || R.corre) { R.t = setTimeout(invia, ogni()); return; }
  R.corre = true; R.ultimo = Date.now();
  try {
    const x = await A.posta(A.XAPI + 'dispositivi/' + encodeURIComponent(DEV.id) + '/stato', {nome: DEV.nome, tipo: DEV.tipo, stato: stato()}, 10000);
    if (x.ok && x.j) (x.j.comandi || []).forEach(esegui);
  } catch (e) { }
  R.corre = false;
  R.t = setTimeout(invia, ogni());
}
const presto = () => { clearTimeout(R.cambio); R.cambio = setTimeout(invia, 400); };

/* ---------- i comandi degli altri ---------- */
function esegui(c) {
  if (!c || typeof c !== 'object') return;
  const m = A.motore;
  A.diario('comando', {azione: c.azione});
  switch (c.azione) {
    case 'toggle': m.alterna(); break;
    case 'play': m.riprendi(); break;
    case 'pause': m.pausa(); break;
    case 'next': m.avanti(); break;
    case 'prev': m.indietro(); break;
    case 'seek': if (isFinite(+c.t)) m.cerca(+c.t); break;
    case 'volume': if (isFinite(+c.v)) m.volume(+c.v); break;
    case 'suona': {
      const ids = (Array.isArray(c.coda) ? c.coda : []).filter(x => typeof x === 'string').map(x => 'r' + x).filter(id => A.lib.brano(id));
      if (ids.length) m.suona(ids, 0, {t: +c.t || 0, da: c.da || '', mescola: !!c.shuffle, ripeti: c.repeat || 'off'});
      break;
    }
    case 'preferito': if (typeof c.id === 'string') A.liste.preferito(c.id, !!c.on); break;
  }
  presto();
}
async function attendi() {
  for (;;) {
    if (!A.servito()) return;
    const st = A.motore.stato();
    if (A.isIOS && G.document.hidden && !st.voluta) { R.attesa = false; return; }   // ripartono con l'app a schermo o la musica
    R.attesa = true;
    let dopo = 1000;
    try {
      const x = await A.json(A.XAPI + 'dispositivi/' + encodeURIComponent(DEV.id) + '/comandi?attesa=25', {}, 35000);
      if (x.ok && x.j) (x.j.comandi || []).forEach(esegui);
      dopo = x.j && +x.j.riprova > 0 ? +x.j.riprova * 1000 : x.ok ? 0 : x.status === 403 ? 60000 : 5000;   // il Mac dice quando
    } catch (e) { dopo = 5000; }
    if (dopo) await A.pausa(dopo);
  }
}
const riattiva = () => { if (!R.attesa) attendi(); };

/* ---------- comandare un altro dispositivo ---------- */
const RC = {id: null, nome: '', st: null, preso: 0, elenco: [], t: 0, persi: 0};
async function elenco() {
  try {
    const x = await A.json(A.XAPI + 'dispositivi', {}, 8000);
    if (x.ok && x.j && Array.isArray(x.j.dispositivi)) RC.elenco = x.j.dispositivi.filter(d => d && d.id !== DEV.id);
  } catch (e) { }
  if (RC.id) {
    const d = RC.elenco.find(d => d.id === RC.id);
    if (d) { RC.st = d.stato || {}; RC.preso = Date.now() - (+d.fa || 0) * 1000; RC.persi = 0; }
    else if (++RC.persi > 5) { A.diario('dispositivo comandato sparito'); scegli(null); if (A.toast) A.toast(RC.nome + ' non risponde più'); }
  }
  A.emetti('rc');
  return RC.elenco;
}
function scegli(id) {
  clearInterval(RC.t); RC.t = 0;
  const d = id && RC.elenco.find(x => x.id === id);
  RC.id = d ? id : null; RC.nome = d ? d.nome : ''; RC.st = d ? d.stato || {} : null; RC.preso = Date.now(); RC.persi = 0;
  if (RC.id) RC.t = setInterval(() => { if (!G.document.hidden) elenco(); }, 2000);
  A.emetti('rc'); A.emetti('brano');
}
async function comanda(azione, dati) {
  if (!RC.id) return false;
  if (RC.st && azione === 'seek') { RC.st.t = dati.t; RC.preso = Date.now(); }
  if (RC.st && (azione === 'toggle' || azione === 'pause' || azione === 'play')) RC.st.suona = azione === 'toggle' ? !RC.st.suona : azione === 'play';
  A.emetti('rc');
  try {
    const x = await A.posta(A.XAPI + 'dispositivi/' + encodeURIComponent(RC.id) + '/comando', Object.assign({azione}, dati || {}), 8000);
    if (!x.ok && A.toast) A.toast((x.j && x.j.errore) || 'Il dispositivo non risponde');
    setTimeout(elenco, 600);
    return x.ok;
  } catch (e) { if (A.toast) A.toast('Il Mac non risponde'); return false; }
}
function tempoRC() {
  const s = RC.st || {};
  const t = (+s.t || 0) + (s.suona ? (Date.now() - RC.preso) / 1000 : 0);
  const d = s.brano && s.brano.durata;
  return d ? Math.min(t, d) : t;
}
// «Ascolta qui»: la musica dell'altro dispositivo passa qui, dallo stesso punto, e là si ferma
function ascoltaQui() {
  const s = RC.st, id = RC.id;
  if (!s || !Array.isArray(s.coda) || !s.coda.length) { if (A.toast) A.toast('Là non suona un brano della libreria'); return false; }
  const ids = s.coda.map(x => 'r' + x).filter(x => A.lib.brano(x));
  if (!ids.length) return false;
  A.motore.suona(ids, 0, {t: tempoRC(), da: s.da || '', mescola: !!s.shuffle, ripeti: s.repeat || 'off'});
  comanda('pause');
  scegli(null);
  A.diario('ascolta qui', {da: id});
  return true;
}
// «Riproduci su»: la musica di qui passa all'altro dispositivo, e qui si ferma
async function riproduciSu(id) {
  await elenco();
  const st = A.motore.stato(), s = stato();
  if (!s.brano || !s.brano.sid || !s.coda.length) { if (A.toast) A.toast('Si spostano solo i brani della libreria del Mac'); return false; }
  scegli(id);
  if (!RC.id) return false;
  const ok = await comanda('suona', {coda: s.coda, t: st.t, da: st.da, shuffle: st.shuffle, repeat: st.repeat});
  if (ok) A.motore.pausa();
  return ok;
}

/* ---------- ascolti: i brani che hanno suonato davvero (classifiche e consigli sul Mac) ---------- */
const ASCQ = ls.get('am-asc-coda', []);
let ascInvio = false;
function ascoltato(id) {
  const t = A.lib.brano(id);
  if (!t || t.ext) return;
  t.plays = (t.plays || 0) + 1; t.last = Date.now(); A.lib.salva(t);
  if (!inLib(t)) return;
  ASCQ.push({brano: t.sid, giorno: A.oggi()});
  if (ASCQ.length > 2000) ASCQ.splice(0, ASCQ.length - 2000);
  ls.set('am-asc-coda', ASCQ); ascInvia();
}
async function ascInvia() {
  if (ascInvio || !ASCQ.length || !A.servito() || !A.mac.su) return;
  ascInvio = true;
  try {
    while (ASCQ.length) {
      const lotto = ASCQ.slice(0, 200);
      const x = await A.posta(A.XAPI + 'ascoltati', {ascolti: lotto}, 10000);
      if (x.status === 401 || x.status === 429 || x.status >= 500 || !x.status) break;   // si riprova più tardi
      ASCQ.splice(0, lotto.length); ls.set('am-asc-coda', ASCQ);
    }
  } catch (e) { }
  ascInvio = false;
}

/* ---------- il diario al cloud, quando il Mac non c'è (ogni 2 minuti, e all'uscita) ---------- */
const DC = {t: 0, ultima: ''};
function diarioCloud(uscita) {
  try {
    if ((A.mac.su && !A.mac.ko) || !A.cloudPronto() || A.cloudGiu()) return;
    const voci = A.diarioUltime(30); if (!voci.length) return;
    const ora = Date.now(), ultima = JSON.stringify(voci[voci.length - 1]);
    if (ultima === DC.ultima || (!uscita && ora - DC.t < 120000)) return;
    const st = A.motore.stato(), t = st.id && A.lib.brano(st.id);
    const corpo = JSON.stringify({dev: DEV.nome, voci, stato: {suona: st.suona, voluta: st.voluta, brano: t ? t.title : '', t: Math.round(st.t),
      nascosta: !!G.document.hidden, mac: !!A.mac.su && !A.mac.ko, ponte: st.ponte, fonte: st.fonte, attesa: st.attesa, app: 'nuova'}});
    DC.t = ora; DC.ultima = ultima;
    const url = A.cloud.url + 'diario?g=' + encodeURIComponent(A.cloud.g);
    if (uscita && G.navigator.sendBeacon && G.navigator.sendBeacon(url, new Blob([corpo], {type: 'text/plain;charset=UTF-8'}))) return;
    A.fetchT(url, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=UTF-8'}, body: corpo, cache: 'no-store', keepalive: true}, 10000)
      .then(r => { if (r.status >= 500 || r.status === 429) A.cloudSegnaGiu(r, null, 'diario'); }, () => { });
  } catch (e) { }
}

function avvia() {
  const m = A.motore;
  ['brano', 'suona', 'pausa', 'coda'].forEach(e => m.su(e, presto));
  m.su('ascoltato', ascoltato);
  m.su('suona', riattiva);
  A.su('mac', su => { if (su) { ascInvia(); presto(); riattiva(); } });
  G.document.addEventListener('visibilitychange', () => { presto(); if (!G.document.hidden) riattiva(); });
  setInterval(diarioCloud, 120000);
  G.addEventListener('pagehide', () => diarioCloud(true));
  invia(); attendi(); ascInvia();
}

A.rc = {attivo: () => !!RC.id, id: () => RC.id, nome: () => RC.nome, stato: () => RC.st, tempo: tempoRC, elenco, scegli, comanda,
  ascoltaQui, riproduciSu, dispositivi: () => RC.elenco};
A.dispositivo = {avvia, stato, esegui, invia: presto, DEV};
})(window);
