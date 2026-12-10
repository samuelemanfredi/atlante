/* Atlante Musica – rete: il Mac (api/musica, api/extra) e il cloud (il Worker di Cloudflare con i brani del Mac).
   IL MAC NON SPARISCE PER UNA RISPOSTA LENTA: resta «collegato» finché non tace per 30 s di fila; intanto lo si
   richiama ogni 5 s. IL CLOUD CHE NON RISPONDE si segna «giù» fino all'ora che dice lui (pausa_fino, Retry-After),
   se no per 5 minuti: intanto i suoi brani non si provano. */
(function (G) {
'use strict';
const A = G.A, ls = A.ls;
const API = A.API = 'api/musica/', XAPI = A.XAPI = 'api/extra/';
const STREAMS = (() => { try { return !!new Response(new ReadableStream()).body; } catch (e) { return false; } })();

/* ---------- da Internet il Mac chiede la password: la sua pagina, appena la musica non serve ---------- */
let accessoChiesto = false;
A.chiediAccesso = () => {
  if (accessoChiesto) return;
  accessoChiesto = true;
  const suona = () => { try { return !!(A.motore && A.motore.stato().voluta); } catch (e) { return false; } };
  if (!suona()) { G.location.href = 'accesso'; return; }
  if (A.toast) A.toast('Da Internet il Mac chiede la password: si apre quando metti in pausa');
  const t = setInterval(() => { if (!suona()) { clearInterval(t); G.location.href = 'accesso'; } }, 1000);
};

/* ---------- richiesta con tempo massimo: `ms` senza ricevere niente (anche a metà della risposta) e si chiude ---------- */
A.fetchT = (url, opt, ms) => {
  const c = new AbortController();
  let tm = setTimeout(() => c.abort(), ms || 15000);
  return fetch(url, Object.assign({}, opt, {signal: c.signal})).then(r => {
    clearTimeout(tm);
    if (r.status === 401 && r.headers.get('X-Atlante-Accesso')) A.chiediAccesso();
    if (!r.body || !STREAMS) return r;
    const rd = r.body.getReader();
    const body = new ReadableStream({
      pull(ctl) {
        clearTimeout(tm); tm = setTimeout(() => c.abort(), ms || 15000);
        return rd.read().then(x => { clearTimeout(tm); if (x.done) ctl.close(); else ctl.enqueue(x.value); }, e => { clearTimeout(tm); ctl.error(e); });
      },
      cancel(why) { clearTimeout(tm); return rd.cancel(why); }
    });
    return new Response(body, {status: r.status, statusText: r.statusText, headers: r.headers});
  }, e => { clearTimeout(tm); throw e; });
};
A.json = async (url, opt, ms) => {
  const r = await A.fetchT(url, Object.assign({cache: 'no-store'}, opt || {}), ms || 15000);
  let j = null; try { j = await r.json(); } catch (e) { }
  return {ok: r.ok, status: r.status, j, r};
};
A.posta = (url, corpo, ms) => A.json(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(corpo)}, ms);
A.servito = () => /^https?:$/.test(G.location.protocol) && !/claude\.ai$/.test(G.location.hostname);

/* ---------- il Mac ---------- */
const SRV_TOLLERA = 30000;
const MAC = A.mac = {su: false, attesa: true, ko: 0, giuFino: 0, n: 0, scan: false, indirizzo: '', richiama: 0};
A.macRisponde = () => {
  if (MAC.ko) A.diario('il Mac risponde di nuovo', {s: Math.round((Date.now() - MAC.ko) / 1000)});
  const prima = MAC.su;
  MAC.su = true; MAC.attesa = false; MAC.ko = 0; MAC.giuFino = 0;
  clearTimeout(MAC.richiama); MAC.richiama = 0;
  if (!prima) A.emetti('mac', true);
};
A.macTace = perche => {   // una richiesta al Mac andata male: perso solo dopo 30 s di silenzio, richiamandolo ogni 5 s
  const ora = Date.now(), cercavo = MAC.attesa;
  MAC.attesa = false;
  if (!MAC.su) { if (cercavo) A.emetti('mac', false); return; }   // si annuncia solo quando lo si scopre, non a ogni richiesta
  if (!MAC.ko) { MAC.ko = ora; A.diario('il Mac non risponde: lo richiamo', {perche: perche || ''}); }
  if (ora - MAC.ko >= SRV_TOLLERA) {
    MAC.su = false; clearTimeout(MAC.richiama); MAC.richiama = 0;
    A.diario('Mac perso', {s: Math.round((ora - MAC.ko) / 1000)});
    A.emetti('mac', false);
    return;
  }
  if (!MAC.richiama) MAC.richiama = setTimeout(() => { MAC.richiama = 0; if (MAC.ko && A.lib) A.lib.catalogo(); }, 5000);
};
// per il lettore: il Mac va provato? (collegato o al primo collegamento, e non appena fallito un brano)
A.macBuono = () => (MAC.su || MAC.attesa) && MAC.giuFino <= Date.now();
A.urlMac = sid => API + 'file/' + encodeURIComponent(sid);

/* ---------- il cloud ---------- */
const CLOUD = A.cloud = Object.assign({url: '', g: '', scade: 0, preso: 0, disp: [], letto: 0, giu: 0}, ls.get('am-cloud', {}));
let CLOUDSET = new Set(Array.isArray(CLOUD.disp) ? CLOUD.disp : []);
let cloudOra = false;
A.cloudPronto = () => String(CLOUD.url || '').indexOf('https://') === 0 && !!CLOUD.g && CLOUD.scade * 1000 > Date.now();
A.cloudGiu = () => (+CLOUD.giu || 0) > Date.now();
A.cloudHa = sid => !!sid && A.cloudPronto() && !A.cloudGiu() && CLOUDSET.has(sid);
A.urlCloud = sid => CLOUD.url + 'file/' + encodeURIComponent(sid) + '?g=' + encodeURIComponent(CLOUD.g);
A.copertinaCloud = f => CLOUD.url + 'copertina/' + encodeURIComponent(f) + '?g=' + encodeURIComponent(CLOUD.g);
A.cloudSegnaGiu = (r, j, dove) => {
  const ora = Date.now(), ra = r && r.headers ? +r.headers.get('Retry-After') : 0;
  let fino = j && +j.pausa_fino > 0 ? +j.pausa_fino * 1000 : ra > 0 ? ora + ra * 1000 : ora + (r ? 300000 : 60000);
  fino = Math.min(Math.max(fino, ora + 30000), ora + 86400000);
  if (!A.cloudGiu()) A.diario('cloud giù', {dove, stato: r ? r.status : 'rete', fino: new Date(fino).toISOString().slice(5, 16)});
  CLOUD.giu = fino; ls.set('am-cloud', CLOUD);
  return fino;
};
// con il Mac collegato: il gettone (ogni giorno, e sempre se scade entro un mese); i brani nel cloud ogni ora (ogni 10
// minuti con il Mac spento, dal cloud stesso: se l'elenco non è cambiato non si riscarica, ETag)
A.cloudAggiorna = async () => {
  if (cloudOra || !A.servito()) return;
  cloudOra = true;
  try {
    const ora = Date.now();
    if (MAC.su && (!A.cloudPronto() || ora - (CLOUD.preso || 0) > 86400000 || CLOUD.scade * 1000 - ora < 30 * 86400000)) {
      const x = await A.json(XAPI + 'cloud/gettone', {}, 10000);
      const j = x.ok && x.j;
      if (j && typeof j.gettone === 'string' && String(j.url || '').indexOf('https://') === 0 && j.scade > 0) Object.assign(CLOUD, {url: j.url, g: j.gettone, scade: j.scade, preso: ora});
    }
    if (A.cloudPronto() && !A.cloudGiu() && ora - (CLOUD.letto || 0) > (MAC.su ? 3600000 : 600000)) {
      let r = null, j = null;
      try { r = await A.fetchT(CLOUD.url + 'disponibili?g=' + encodeURIComponent(CLOUD.g), {cache: 'no-cache'}, 15000); } catch (e) { A.cloudSegnaGiu(null, null, 'elenco'); }
      if (r) { try { j = await r.json(); } catch (e) { } }
      if (r && r.ok && j && Array.isArray(j.brani)) {
        CLOUD.disp = j.brani.filter(x => typeof x === 'string'); CLOUD.letto = ora; CLOUDSET = new Set(CLOUD.disp); CLOUD.giu = 0;
        A.emetti('cloud');
      } else if (r && (r.status >= 500 || r.status === 429)) A.cloudSegnaGiu(r, j, 'elenco');
    }
    ls.set('am-cloud', CLOUD);
  } catch (e) { }
  cloudOra = false;
};
})(window);
