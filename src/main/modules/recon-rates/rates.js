'use strict';
// Recon Rates: daily exchange rates for the apps, from three public sources, with the rule for which one is used.
//
// No Electron, no screen, no packages. Nothing here touches the disk: the app keeps `tables` and `state` (plain JSON) wherever it
// keeps its data, and gives them back. The network is a parameter (`fetch`), so the tests never use the internet.
//
// Rules:
//  - A rate is a decimal STRING ("150.25"), never a number. The JSON sources are read from their raw text so no rate passes through a float.
//  - A quote uses ONE source for both currencies, so two sources are never mixed in one conversion. A rate is "units of TO per 1 FROM".
//  - A rate for day D is the rate of the latest day on or before D that the source published (weekends and holidays have none),
//    and the quote says which day that was. A rate is never taken from a day after D.
//  - Every quote carries its source, the day it came from, and the attribution that source asks for.
//  - Automatic refreshes happen at most once a calendar day per source; after a failure, at most every six hours; the manual button
//    at most once a minute.

const SOURCES = Object.freeze({
  ecb: { id: 'ecb', priority: 1, name: 'European Central Bank euro foreign exchange reference rates', attribution: 'Source: European Central Bank, euro foreign exchange reference rates', home: 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html' },
  erapi: { id: 'erapi', priority: 2, name: 'ExchangeRate-API open access', attribution: 'Rates By Exchange Rate API', home: 'https://www.exchangerate-api.com' },
  fawaz: { id: 'fawaz', priority: 3, name: 'fawazahmed0 exchange-api (CC0)', attribution: 'Rates from fawazahmed0/exchange-api (CC0)', home: 'https://github.com/fawazahmed0/exchange-api' },
  manual: { id: 'manual', priority: 0, name: 'Typed by hand', attribution: '', home: '' },
});
// The only places the module will ever ask. A new place needs a new version of this file.
const ALLOWED_HOSTS = Object.freeze(['www.ecb.europa.eu', 'open.er-api.com', 'cdn.jsdelivr.net']);
const URLS = Object.freeze({
  ecbDaily: () => 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml',
  ecb90d: () => 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml',
  ecbHist: () => 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.xml', // 8 MB: only when a back-dated entry needs it
  erapiLatest: (base = 'EUR') => `https://open.er-api.com/v6/latest/${encodeURIComponent(base)}`,
  fawazLatest: (base = 'eur') => `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/${encodeURIComponent(base.toLowerCase())}.json`,
  fawazDated: (day, base = 'eur') => `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${day}/v1/currencies/${encodeURIComponent(base.toLowerCase())}.json`,
});
const LIMITS = Object.freeze({ timeoutMs: 15000, maxBytes: { ecbHist: 24e6, default: 2e6 }, staleDays: 7, autoRetryMs: 6 * 3600e3, manualGapMs: 60e3, minRate: [1n, 10n ** 9n], maxRate: [10n ** 10n, 1n] });

class RatesError extends Error { constructor(code, msg) { super(msg || code); this.name = 'RatesError'; this.code = code; } }

// ---------- decimals, exactly ----------
const DEC = /^(\d+)(?:\.(\d+))?$/;
function parseDec(s) { const m = DEC.exec(String(s)); if (!m) throw new RatesError('bad_rate', `not a plain decimal: ${s}`); const f = m[2] || ''; return { n: BigInt(m[1] + f), d: 10n ** BigInt(f.length) }; }
// A JSON number written as text ("0.5", "12", "1.2e-7") to a plain decimal string, without ever being a float.
function numberToDecimal(text) {
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(String(text).trim());
  if (!m) throw new RatesError('bad_rate', `not a number: ${text}`);
  const exp = Number(m[3] || 0); let int = m[1], frac = m[2] || '';
  if (Math.abs(exp) > 40) throw new RatesError('bad_rate', `exponent too large: ${text}`);
  if (exp > 0) { frac = frac.padEnd(exp, '0'); int += frac.slice(0, exp); frac = frac.slice(exp); }
  else if (exp < 0) { int = int.padStart(-exp + 1, '0'); frac = int.slice(int.length + exp) + frac; int = int.slice(0, int.length + exp); }
  int = int.replace(/^0+(?=\d)/, ''); frac = frac.replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}
function divRoundHalfEven(a, b) { const q = a / b, r = (a % b) * 2n; return r > b ? q + 1n : r < b ? q : (q % 2n === 0n ? q : q + 1n); }
// a fraction to a decimal string with `sig` significant digits (half-even), trailing zeros removed
function fractionToDecimal(num, den, sig = 20) {
  const mag = num.toString().length - den.toString().length; // the value is between 10^(mag-1) and 10^(mag+1)
  const places = Math.max(0, sig - mag + 1);
  const q = divRoundHalfEven(num * 10n ** BigInt(places), den);
  let s = q.toString().padStart(places + 1, '0');
  if (places) s = `${s.slice(0, -places)}.${s.slice(-places)}`.replace(/\.?0+$/, '');
  return s;
}
const rateOk = (str) => { const { n, d } = parseDec(str); return n > 0n && n * LIMITS.minRate[1] >= LIMITS.minRate[0] * d && n * LIMITS.maxRate[1] <= LIMITS.maxRate[0] * d; };
const day10 = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) throw new RatesError('bad_day', `not a day: ${s}`); return s; };
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

// ---------- reading what the sources send ----------
const keepCodes = (codes) => (c) => /^[A-Z]{3}$/.test(c) && (!codes || codes.has(c));
function table(source, base, date, pairs, accept) {
  const rates = {}, rejected = [];
  for (const [code, value] of pairs) {
    if (!accept(code)) continue;
    try { const v = numberToDecimal(value); if (rateOk(v)) rates[code] = v; else rejected.push(code); } catch { rejected.push(code); }
  }
  if (!Object.keys(rates).length) throw new RatesError('empty', `${source} gave no usable rates`);
  return { source, base, date: day10(date), rates, rejected };
}

// ECB: the daily, 90-day and history files all have <Cube time='DAY'> holding <Cube currency='USD' rate='1.0690'/> (single or double quotes).
function parseEcb(xml, { codes } = {}) {
  const accept = keepCodes(codes), out = [];
  for (const m of String(xml).matchAll(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g)) {
    const pairs = [...m[2].matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.eE+-]+)['"]\s*\/>/g)].map((x) => [x[1], x[2]]);
    pairs.push(['EUR', '1']); out.push(table('ecb', 'EUR', m[1], pairs, accept));
  }
  if (!out.length) throw new RatesError('not_ecb', 'no ECB rates found');
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}
// The text of a flat {"KEY": number, ...} object that follows `"name":`
function flatObject(text, name) {
  const i = text.search(new RegExp(`"${name}"\\s*:\\s*\\{`)); if (i < 0) throw new RatesError('bad_json', `no "${name}" in the reply`);
  const start = text.indexOf('{', i), end = text.indexOf('}', start); if (end < 0) throw new RatesError('bad_json', 'unterminated');
  return text.slice(start + 1, end);
}
const flatPairs = (obj) => [...obj.matchAll(/"([A-Za-z0-9_-]+)"\s*:\s*(-?[0-9.eE+-]+)/g)].map((m) => [m[1].toUpperCase(), m[2]]);

// ExchangeRate-API: {"result":"success", "time_last_update_utc":"Tue, 22 Dec 2026 00:02:31 +0000", "base_code":"EUR", "rates":{...}}
function parseErApi(text, { codes } = {}) {
  const j = JSON.parse(text); // for the few text fields only; the rates are read from the raw text below
  if (j.result !== 'success' || !/^[A-Z]{3}$/.test(j.base_code) || !j.time_last_update_utc) throw new RatesError('bad_json', 'not a good ExchangeRate-API reply');
  const d = new Date(j.time_last_update_utc); if (Number.isNaN(d.getTime())) throw new RatesError('bad_json', 'no update date');
  return table('erapi', j.base_code, d.toISOString().slice(0, 10), flatPairs(flatObject(text, 'rates')), keepCodes(codes));
}
// fawazahmed0: {"date":"2026-12-22","eur":{"usd":1.069,...}}  (the key beside "date" is the base, in lower case)
function parseFawaz(text, { codes } = {}) {
  const j = JSON.parse(text), base = Object.keys(j).find((k) => k !== 'date');
  if (!j.date || !base || typeof j[base] !== 'object') throw new RatesError('bad_json', 'not a fawazahmed0 reply');
  const pairs = flatPairs(flatObject(text, base)); pairs.push([base.toUpperCase(), '1']);
  return table('fawaz', base.toUpperCase(), j.date, pairs, keepCodes(codes));
}

// ---------- the book: all the tables the app holds, and the choice of rate ----------
const manualRate = (from, to, rate, day) => { if (!rateOk(rate)) throw new RatesError('bad_rate', `a rate must be a plain decimal between 0.000000001 and 10000000000: ${rate}`);
  return { rate: String(rate), from, to, source: 'manual', rateDate: day10(day), requestedDay: day, ageDays: 0, stale: false, attribution: '' }; };

function createBook(tables = []) {
  const bySource = {};
  for (const t of tables) (bySource[t.source] = bySource[t.source] || new Map()).set(t.date, t);
  const add = (list) => createBook([...tables.filter((t) => !list.some((n) => n.source === t.source && n.date === t.date)), ...list]);

  function quote(from, to, requestedDay, { sources = ['ecb', 'erapi', 'fawaz'], staleDays = LIMITS.staleDays } = {}) {
    day10(requestedDay);
    if (from === to) return { rate: '1', from, to, source: 'identity', rateDate: requestedDay, requestedDay, ageDays: 0, stale: false, attribution: '' };
    for (const id of sources) {
      const days = [...(bySource[id]?.keys() || [])].filter((d) => d <= requestedDay).sort();
      for (let i = days.length - 1; i >= 0; i--) { // the latest day that has BOTH currencies
        const t = bySource[id].get(days[i]), a = t.rates[from], b = t.rates[to];
        if (a === undefined || b === undefined) continue;
        const A = parseDec(a), B = parseDec(b); // units per 1 base:  FROM->TO = B / A
        const age = daysBetween(days[i], requestedDay);
        return { rate: fractionToDecimal(B.n * A.d, B.d * A.n), from, to, source: id, rateDate: days[i], requestedDay, ageDays: age, stale: age > staleDays, attribution: SOURCES[id].attribution };
      }
    }
    throw new RatesError('no_rate', `no rate for ${from} to ${to} on or before ${requestedDay}`);
  }
  const coverage = (id) => { const days = [...(bySource[id]?.keys() || [])].sort(); const last = days.length ? bySource[id].get(days[days.length - 1]) : null; return { days: days.length, first: days[0] || null, last: days[days.length - 1] || null, codes: last ? Object.keys(last.rates).sort() : [] }; };
  return { add, quote, coverage, tables: () => tables.slice() };
}

// ---------- when to refresh ----------
// state = { lastSuccessDay: { ecb: '2026-12-22' }, lastFailureAt: { ecb: 1797...ms }, lastManualAt: ms }, plain JSON the app keeps.
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
function refreshDue(state = {}, id, nowMs, { manual = false } = {}) {
  if (manual) return nowMs - (state.lastManualAt || 0) >= LIMITS.manualGapMs ? { due: true, reason: 'manual' } : { due: false, reason: 'manual button used less than a minute ago' };
  if (state.lastSuccessDay?.[id] === utcDay(nowMs)) return { due: false, reason: 'already refreshed today' };
  if (state.lastFailureAt?.[id] && nowMs - state.lastFailureAt[id] < LIMITS.autoRetryMs) return { due: false, reason: 'a recent attempt failed; waiting' };
  return { due: true, reason: 'new day' };
}

// ---------- fetching, carefully ----------
async function safeFetch(fetchImpl, url, { timeoutMs = LIMITS.timeoutMs, maxBytes = LIMITS.maxBytes.default } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS.includes(u.hostname)) throw new RatesError('bad_url', `not an allowed address: ${u.hostname}`);
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, redirect: 'error', headers: { 'user-agent': 'RT-Abacus-rates', accept: '*/*' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) throw new RatesError('http', `HTTP ${res.status}`);
    const len = Number(res.headers?.get?.('content-length') || 0); if (len > maxBytes) throw new RatesError('too_big', 'reply too large');
    const text = await res.text(); if (text.length > maxBytes) throw new RatesError('too_big', 'reply too large');
    return text;
  } catch (e) { throw e instanceof RatesError ? e : new RatesError(e.name === 'AbortError' ? 'timeout' : 'network', String(e.message || e)); }
  finally { clearTimeout(timer); }
}

// Refresh what is due. `ecbFile` is 'daily' (normal), '90d' (first run, or to fill a gap) or 'hist' (a back-dated entry needs it).
// ExchangeRate-API is asked every day; fawazahmed0 only when ExchangeRate-API failed, or for `days` it has to fill by date.
async function refresh({ fetch: fetchImpl, book = createBook(), state = {}, now = Date.now(), manual = false, ecbFile = 'daily', codes, days = [] } = {}) {
  const st = JSON.parse(JSON.stringify(state)), results = []; st.lastSuccessDay = st.lastSuccessDay || {}; st.lastFailureAt = st.lastFailureAt || {};
  let added = [];
  const run = async (id, label, task) => {
    const due = refreshDue(st, id, now, { manual: manual || ecbFile !== 'daily' && id === 'ecb' });
    if (!due.due) { results.push({ source: id, label, ok: true, skipped: due.reason }); return true; }
    try { const got = await task(); added = added.concat(got); st.lastSuccessDay[id] = utcDay(now); delete st.lastFailureAt[id]; results.push({ source: id, label, ok: true, tables: got.length }); return true; }
    catch (e) { st.lastFailureAt[id] = now; results.push({ source: id, label, ok: false, error: e.code || 'error', message: e.message }); return false; }
  };
  const big = ecbFile === 'hist' ? { maxBytes: LIMITS.maxBytes.ecbHist } : {};
  await run('ecb', 'ecb ' + ecbFile, async () => parseEcb(await safeFetch(fetchImpl, URLS[{ daily: 'ecbDaily', '90d': 'ecb90d', hist: 'ecbHist' }[ecbFile]](), big), { codes }));
  const erOk = await run('erapi', 'erapi latest', async () => [parseErApi(await safeFetch(fetchImpl, URLS.erapiLatest('EUR')), { codes })]);
  if (!erOk) await run('fawaz', 'fawaz latest', async () => [parseFawaz(await safeFetch(fetchImpl, URLS.fawazLatest('eur')), { codes })]);
  for (const day of days) { // by date: only fawazahmed0 offers this for free
    try { added.push(parseFawaz(await safeFetch(fetchImpl, URLS.fawazDated(day10(day), 'eur')), { codes })); results.push({ source: 'fawaz', label: `fawaz ${day}`, ok: true, tables: 1 }); }
    catch (e) { results.push({ source: 'fawaz', label: `fawaz ${day}`, ok: false, error: e.code || 'error', message: e.message }); }
  }
  if (manual) st.lastManualAt = now;
  return { book: book.add(added), state: st, results, suspect: suspectMoves(book, added) };
}
// A rate that moved more than half in one step is kept but flagged, so a person can look at it. (Real currency crises do this.)
function suspectMoves(book, fresh) {
  const out = [];
  for (const t of fresh) { const prev = book.tables().filter((p) => p.source === t.source && p.date < t.date).sort((a, b) => (a.date < b.date ? 1 : -1))[0]; if (!prev) continue;
    for (const [c, v] of Object.entries(t.rates)) { const p = prev.rates[c]; if (!p || c === t.base) continue; const A = parseDec(v), B = parseDec(p);
      const up = A.n * B.d > 2n * B.n * A.d, down = 2n * A.n * B.d < B.n * A.d; if (up || down) out.push({ source: t.source, code: c, from: p, to: v }); } }
  return out;
}

module.exports = { SOURCES, ALLOWED_HOSTS, URLS, LIMITS, RatesError, numberToDecimal, fractionToDecimal, parseEcb, parseErApi, parseFawaz, createBook, manualRate, refreshDue, safeFetch, refresh };
