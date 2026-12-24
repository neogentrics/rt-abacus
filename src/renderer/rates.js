// Other currencies on the screen: how a rate is written, where it came from, the total in one currency and the exchange rate settings.
import { h, clear, call, field, modal, announce } from './dom.js';
import { money, date, currencyName } from './format.js';
import { state } from './state.js';

/** A rate for reading: eight significant figures are enough to read; the exact text stays in the books. */
export const shortRate = (rate) => Number(rate).toLocaleString(state.locale, { maximumSignificantDigits: 8, useGrouping: false });
/** "1 GBP = 1.5625 USD" */
export const rateLine = (from, to, rate) => `1 ${from} = ${shortRate(rate)} ${to}`;
const sourceNames = { ecb: 'European Central Bank', erapi: 'ExchangeRate-API', fawaz: 'fawazahmed0 exchange-api', manual: 'typed by hand' };
export const rateFrom = (r) => `${sourceNames[r.source] || r.source}, ${date(r.rateDate, state.locale)}`;

/** The credit each source asks for, with a button to its page. */
export const credits = (list) => (list.length ? h('p', { class: 'fine credits' }, ...list.flatMap((c) => [h('button', { type: 'button', class: 'linkish', on: { click: () => call('rates.openSource', { id: c.id }) }, text: c.text }), ' '])) : null);

export const currencyOptions = (first) => [...new Set([first, ...state.currencies])].map((c) => h('option', { value: c, text: `${c} ${currencyName(c, state.locale)}` }));

export const RATES_HINT = 'Downloads public rates once a day from the European Central Bank and ExchangeRate-API (and fawazahmed0 exchange-api when those cannot answer). It sends nothing about you or your books. Off unless you turn it on.';

const age = (s) => (s.newest === null ? 'No rates saved yet.' : `Newest saved rates: ${date(s.newest, state.locale)}${s.ageDays === 0 ? ' (today)' : s.ageDays === 1 ? ' (yesterday)' : ` (${s.ageDays} days old)`}.`);

let shown = null; // Settings, while its exchange rate part is on the screen
/** New rates were saved (the app says so): what is showing them reads them again. */
export const ratesChanged = () => { if (shown?.node.isConnected) shown.read(); };

/** The "Exchange rates" part of Settings: yes or no, how old the saved rates are, where they came from, and Refresh. */
export function ratesSection() {
  const box = h('input', { type: 'checkbox', id: 'rate-setting', checked: !!state.settings.rateUpdates });
  const line = h('p', { class: 'fine', id: 'rate-age', role: 'status' }), from = h('div', { class: 'rate-sources' });
  const show = (s) => { line.textContent = age(s); const c = credits(s.sources.filter((x) => x.attribution).map((x) => ({ id: x.id, text: x.attribution }))); clear(from); if (c) from.append(c); };
  const refresh = h('button', { type: 'button', class: 'tb-btn', id: 'rate-refresh', text: 'Refresh now', on: { click: async () => {
    line.textContent = 'Getting rates\u2026';
    try { const r = await call('rates.refresh'); show(r.status); if (r.results.some((x) => !x.ok)) line.textContent = `Some rates could not be fetched. ${age(r.status)}`; else if (r.results.every((x) => x.skipped)) line.textContent = `Already up to date. ${age(r.status)}`; } catch (e) { line.textContent = e.message; }
  } } });
  box.addEventListener('change', async () => { try { state.settings = await call('settings.set', { rateUpdates: box.checked }); announce('Saved.'); } catch (e) { box.checked = !box.checked; line.textContent = e.message; } });
  const read = () => call('rates.status').then(show).catch(() => {});
  read();
  const node = h('section', {}, h('h3', { text: 'Exchange rates' }), h('label', { class: 'check' }, box, h('span', {}, h('strong', { text: 'Download exchange rates. ' }), h('span', { class: 'fine', text: RATES_HINT }))), h('div', { class: 'actions' }, refresh), line, from);
  shown = { node, read };
  return node;
}

/** Every account of a set of books in one currency, beside its own amount. Resolves when closed. */
export function totalsDialog(ledgerId, onChange) {
  return modal('Totals', (dlg) => {
    const pick = field('Show the total in', h('select', { id: 'total-currency' })), host = h('div', { id: 'totals-host' }), note = h('p', { class: 'fine', role: 'status' });
    const draw = async () => {
      const t = await call('totals.get', { ledgerId });
      if (!pick.control.options.length) pick.control.append(...currencyOptions(t.currency));
      pick.control.value = t.currency; clear(host);
      const rows = t.rows.map((r) => h('tr', {}, h('td', { text: r.name }), h('td', { class: 'num', text: money(r.balance, r.currency, r.digits, state.locale) }),
        h('td', { text: r.currency === t.currency ? '' : r.rate ? rateLine(r.currency, t.currency, r.rate) : 'No rate' }), h('td', { text: r.rateDate ? `${date(r.rateDate, state.locale)}${r.stale ? ' (old)' : ''}` : '' }), h('td', { text: r.source || '' }),
        h('td', { class: 'num', text: r.converted === null ? 'Not counted' : money(r.converted, t.currency, t.digits, state.locale) })));
      host.append(h('div', { class: 'table-wrap' }, h('table', { class: 'tx', id: 'totals-table' }, h('caption', { class: 'sr-only', text: `Accounts in ${t.currency}` }),
        h('thead', {}, h('tr', {}, ...['Account', 'Its own amount', 'Rate', 'Rate date', 'Source', `In ${t.currency}`].map((x, i) => h('th', { scope: 'col', class: i === 1 || i === 5 ? 'num' : '', text: x })))), h('tbody', {}, ...rows))),
        h('p', { class: 'total-line', id: 'total-line' }, h('strong', { text: `Total: ${money(t.total, t.currency, t.digits, state.locale)}` })));
      if (t.missing.length) host.append(h('p', { class: 'field-error', text: `Not in the total, with no saved rate: ${t.missing.join(', ')}. Get rates in Preferences.` }));
      if (t.mixed) host.append(h('p', { class: 'fine', text: 'Converted at the saved rates for information only. No bank or shop will give you exactly these.' }));
      const c = credits(t.credits); if (c) host.append(c);
    };
    pick.control.addEventListener('change', async () => { try { state.settings = await call('settings.set', { totalCurrency: pick.control.value }); await draw(); onChange?.(); } catch (e) { note.textContent = e.message; } });
    dlg.append(pick, host, note, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'totals-close', on: { click: () => dlg.dispatchEvent(new Event('cancel', { cancelable: true })) }, text: 'Close' })));
    draw().catch((e) => { note.textContent = e.message; });
  }, { wide: true, id: 'totals-window', guard: false });
}
