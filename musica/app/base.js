/* Atlante Musica – utilità comuni a tutta l'app (vedi PROGETTO.md). Tutto sta sotto window.A. */
(function (G) {
'use strict';
const A = G.A = G.A || {};

A.ls = {
  get(k, d) { try { const v = G.localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { G.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { G.localStorage.removeItem(k); } catch (e) { } }
};
A.esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
A.coll = (() => { try { return new Intl.Collator('it', {sensitivity: 'base', numeric: true}); } catch (e) { return {compare: (a, b) => (a < b ? -1 : a > b ? 1 : 0)}; } })();
A.cmp = (a, b) => A.coll.compare(String(a || ''), String(b || ''));
A.fmt = s => { s = +s; if (!isFinite(s) || s < 0) s = 0; s = Math.floor(s); const m = Math.floor(s / 60), x = s % 60; return m + ':' + (x < 10 ? '0' : '') + x; };
A.uid = () => (G.crypto && G.crypto.randomUUID ? G.crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
A.pausa = ms => new Promise(r => setTimeout(r, ms));
A.oggi = (d) => { d = d || new Date(); const p = n => (n < 10 ? '0' : '') + n; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
// testo per confronti e ricerche: minuscole, senza accenti, apostrofi uguali
A.fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
A.low = s => A.fold(s).replace(/[‘’`´]/g, '\'').replace(/\s+/g, ' ').trim();
// titolo e artista «semplici» (per i doppioni): via (feat. …), (Live), - Remaster, punteggiatura
A.nrm = s => A.fold(s).replace(/\s*[\(\[]\s*(explicit|clean)(\s+version)?\s*[\)\]]/g, '')
  .replace(/\s*[\(\[][^\)\]]*\b(feat|ft|featuring|with|remaster\w*|version\w*|live|edit)\b[^\)\]]*[\)\]]/g, '')
  .replace(/\s+-\s+[^-]*\b(remaster\w*|version\w*|live|edit)\b[^-]*$/, '').replace(/\s+(feat|ft|featuring)\b.*$/, '')
  .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const STOPA = new Set(['the', 'and', 'e', 'feat', 'ft', 'featuring', 'with', 'vs', 'x']);
A.nrmA = s => ' ' + A.nrm(s).split(' ').filter(w => w && !STOPA.has(w)).join(' ') + ' ';
A.isIOS = !!G.navigator && (/iP(hone|ad|od)/.test(G.navigator.userAgent) || (G.navigator.platform === 'MacIntel' && G.navigator.maxTouchPoints > 1));

/* ---------- eventi tra le parti dell'app ---------- */
const asc = {};
A.su = (tipo, f) => { (asc[tipo] = asc[tipo] || []).push(f); return () => { asc[tipo] = (asc[tipo] || []).filter(g => g !== f); }; };
A.emetti = (tipo, x) => (asc[tipo] || []).slice().forEach(f => { try { f(x); } catch (e) { A.diario('errore', {dove: tipo, err: String(e && e.message || e)}); } });

/* ---------- diario: cosa succede, per capire un problema sui fatti (va al Mac e al cloud) ---------- */
const DIARIO = A.ls.get('am-diario-2', []);
let diarioSalva = 0;
A.diario = (tipo, dati) => {
  const v = Object.assign({ora: new Date().toISOString().slice(5, 19), e: tipo}, dati || {});
  DIARIO.push(v);
  if (DIARIO.length > 400) DIARIO.splice(0, DIARIO.length - 300);
  if (!diarioSalva) diarioSalva = setTimeout(() => { diarioSalva = 0; A.ls.set('am-diario-2', DIARIO.slice(-150)); }, 3000);
  A.emetti('diario', v);
};
A.diarioUltime = n => DIARIO.slice(-(n || 30));
})(typeof window !== 'undefined' ? window : globalThis);
