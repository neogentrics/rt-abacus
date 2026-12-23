'use strict';
// Exchange rates for this app: where the saved tables are kept, when they are fetched and what may be asked of the network.
// The reading of the three public sources and the choice between them is recon-rates (src/main/modules/recon-rates).
//  - Off until the person says yes. "Refresh now" is a yes for that one time.
//  - The tables are public numbers, so they live in the app's own folder (rates.json), not inside anyone's books. The rate a
//    transaction used is copied into the books with it, so old entries never depend on this file.
//  - A request names the source and, for an older day, that day. Nothing about the person or the books goes out.
const path = require('node:path');
const R = require('./modules/recon-rates/rates');

const FILE = 'rates.json', KEEP_DAYS = 100;
const SOURCE_IDS = ['ecb', 'erapi', 'fawaz'];
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const goodTable = (t) => Boolean(t) && SOURCE_IDS.includes(t.source) && isDay(t.date) && /^[A-Z]{3}$/.test(t.base) && t.rates && typeof t.rates === 'object'
  && Object.entries(t.rates).every(([c, v]) => /^[A-Z]{3}$/.test(c) && typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) && /[1-9]/.test(v));

function makeRates({ dir, settings, fetch, codes, fsApi = require('node:fs'), now = Date.now, onChange = () => {} }) {
  const file = path.join(dir, FILE), known = codes ? new Set(codes) : undefined;
  let tables = [], state = {}, asked = [], running = null, manual = 0;
  try {
    const saved = JSON.parse(fsApi.readFileSync(file, 'utf8'));
    tables = (Array.isArray(saved.tables) ? saved.tables : []).filter(goodTable);
    state = saved.state && typeof saved.state === 'object' ? saved.state : {};
    asked = (Array.isArray(saved.asked) ? saved.asked : []).filter(isDay);
  } catch { /* none yet, or not readable: start empty, the next refresh fills it */ }

  const enabled = () => settings.get().rateUpdates === true;
  const save = () => { try { fsApi.mkdirSync(dir, { recursive: true }); fsApi.writeFileSync(`${file}.tmp`, JSON.stringify({ tables, state, asked })); fsApi.renameSync(`${file}.tmp`, file); } catch { /* kept in memory until it can be written */ } };
  const book = () => R.createBook(tables);

  // The history file holds every working day since 1999. Keep the recent ones and, for each older day asked about, the one that answers it.
  function prune() {
    const cut = dayOf(now() - KEEP_DAYS * 86400000), ecb = tables.filter((t) => t.source === 'ecb').map((t) => t.date).sort();
    const wanted = new Set(asked.map((d) => [...ecb].reverse().find((x) => x <= d)).filter(Boolean));
    tables = tables.filter((t) => t.source !== 'ecb' || t.date >= cut || wanted.has(t.date));
  }

  async function run({ byHand, ecbFile, days }) {
    if (byHand) manual += 1;
    try {
      const first = !tables.some((t) => t.source === 'ecb');
      const file = ecbFile || (first ? '90d' : 'daily'), pressed = state.lastManualAt;
      // recon-rates holds the bigger files to the button's once-a-minute limit; a lookup for a date is not the button
      const r = await R.refresh({ fetch, book: book(), state: byHand ? state : { ...state, lastManualAt: 0 }, now: now(), manual: byHand, ecbFile: file, codes: known, days });
      tables = r.book.tables(); state = byHand ? r.state : { ...r.state, lastManualAt: pressed }; prune(); save(); onChange();
      return { results: r.results.map((x) => ({ source: x.source, ok: x.ok, skipped: x.skipped, error: x.error })), suspect: r.suspect.map((s) => s.code) };
    } finally { if (byHand) manual -= 1; }
  }
  // One refresh at a time: a second request waits for the first, then runs (it usually finds nothing left to do).
  function refresh({ byHand = false, ecbFile, days } = {}) {
    if (!byHand && !enabled()) return Promise.resolve({ results: [], suspect: [], off: true });
    const next = (running || Promise.resolve()).catch(() => {}).then(() => run({ byHand, ecbFile, days }));
    running = next; return next;
  }

  /** The rate for a day from what is saved, or null. */
  function quote(from, to, day) {
    try { const q = book().quote(from, to, day); return { ...q, sourceName: R.SOURCES[q.source]?.name || '' }; }
    catch (e) { if (e instanceof R.RatesError && e.code === 'no_rate') return null; throw e; }
  }
  /** The same, fetching an older day first if the person said yes to downloads and nothing saved answers it well. */
  async function quoteFor(from, to, day) {
    let q = quote(from, to, day);
    if ((q && !q.stale) || !enabled() || day > dayOf(now()) || asked.includes(day)) return q;
    await refresh();
    q = quote(from, to, day);
    if (q && !q.stale) return q;
    asked = [...asked, day].slice(-200);
    const old = day < dayOf(now() - 80 * 86400000);
    await refresh({ ecbFile: old ? 'hist' : '90d', days: [day] });
    return quote(from, to, day);
  }

  function status() {
    const sources = SOURCE_IDS.map((id) => { const c = book().coverage(id); return { id, name: R.SOURCES[id].name, attribution: R.SOURCES[id].attribution, home: R.SOURCES[id].home, days: c.days, last: c.last }; });
    const newest = sources.map((s) => s.last).filter(Boolean).sort().pop() || null;
    const age = newest ? Math.max(0, Math.round((Date.parse(`${dayOf(now())}T00:00:00Z`) - Date.parse(`${newest}T00:00:00Z`)) / 86400000)) : null;
    return { enabled: enabled(), newest, ageDays: age, stale: age !== null && age > R.LIMITS.staleDays, failed: Object.keys(state.lastFailureAt || {}), sources: sources.filter((s) => s.days) };
  }
  return {
    enabled, refresh, quote, quoteFor, status,
    /** May this request go out? Only the three sources, and only when the setting is on or "Refresh now" is running. */
    allows(url) { let u; try { u = new URL(String(url)); } catch { return false; } return u.protocol === 'https:' && R.ALLOWED_HOSTS.includes(u.hostname) && (enabled() || manual > 0); },
    homeOf: (id) => (R.SOURCES[id]?.home || null),
  };
}

module.exports = { makeRates, HOSTS: R.ALLOWED_HOSTS };
