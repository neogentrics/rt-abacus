'use strict';
// Other currencies through the app's commands: saying yes first, the rate kept with a transaction, typed rates, transfers and totals.
// The three sources are stood in for here; the rates are made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const { fs, path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { makeSettings } = require('../src/main/settings.js');
const { makeRates } = require('../src/main/rates.js');
const { AppError } = require('../src/main/session.js');

const NOW = Date.parse('2026-12-22T12:00:00Z');
const ecb = `<Envelope><Cube><Cube time='2026-12-21'><Cube currency='USD' rate='1.2000'/><Cube currency='GBP' rate='0.8000'/></Cube><Cube time='2026-12-22'><Cube currency='USD' rate='1.2500'/><Cube currency='GBP' rate='0.8000'/></Cube></Cube></Envelope>`;
const erapi = '{"result":"success","time_last_update_utc":"Tue, 22 Dec 2026 00:00:00 +0000","base_code":"EUR","rates":{"EUR":1,"USD":1.25,"NGN":1800.5}}';
function rig({ yes = true } = {}) {
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir }); if (yes) settings.set({ rateUpdates: true });
  const asked = [], opened = [];
  const fetch = async (url) => { asked.push(url); const body = url.includes('ecb.europa.eu') ? ecb : url.includes('er-api') ? erapi : '{"date":"2026-12-22","eur":{"usd":1.25,"ngn":1800}}'; return { ok: true, status: 200, headers: { get: () => null }, text: async () => body }; };
  const rates = makeRates({ dir, settings, fetch, now: () => NOW, codes: ['EUR', 'USD', 'GBP', 'NGN', 'JPY'] });
  let next = null; const dialogs = { saveNew: async () => next };
  const api = createApi({ session: ctx.session, settings, dialogs, money, L, vault, rates, locale: 'en-US', now: () => new Date(NOW), openPage: async (u) => { opened.push(u); } });
  const call = (n, a) => api.call(n, a);
  async function books() {
    next = path.join(dir, 'b.rtlg'); const { token } = await call('dialog.saveNew'); const r = await call('file.create', { token, passphrase: PASS }); await call('recovery.confirm', { tail: r.recoveryKey.slice(-4) });
    const lg = (await call('books.get')).ledgers[0].id;
    const usd = (await call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '100.00' })).id;
    const gbp = (await call('account.add', { ledgerId: lg, name: 'UK', type: 'checking', currency: 'GBP', openedOn: '2026-01-01', openingText: '10.00' })).id;
    return { lg, usd, gbp };
  }
  return { dir, settings, rates, asked, opened, call, books };
}
const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };

test('rates: nothing is asked until the person says yes; "Refresh now" is a yes for that once', async () => {
  const r = rig({ yes: false });
  await r.rates.refresh(); assert.equal(r.asked.length, 0); assert.equal(r.rates.allows('https://www.ecb.europa.eu/x'), false);
  assert.equal(await r.rates.quoteFor('EUR', 'USD', '2026-12-22'), null); assert.equal(r.asked.length, 0);
  const out = await r.call('rates.refresh'); assert.ok(out.results.every((x) => x.ok)); assert.ok(r.asked.some((u) => u.includes('hist-90d')), 'the first time takes 90 days');
  assert.equal(out.status.newest, '2026-12-22'); assert.equal(out.status.ageDays, 0); assert.ok(out.status.sources.some((s) => s.attribution === 'Rates By Exchange Rate API'));
  assert.equal(r.rates.allows('https://www.ecb.europa.eu/x'), false, 'the yes was for that once');
  await r.call('settings.set', { rateUpdates: true }); assert.equal(r.rates.allows('https://open.er-api.com/v6/latest/EUR'), true); assert.equal(r.rates.allows('https://example.com/'), false); assert.equal(r.rates.allows('http://open.er-api.com/'), false);
  await r.call('rates.openSource', { id: 'erapi' }); assert.deepEqual(r.opened, ['https://www.exchangerate-api.com']);
});

test('rates: saved ones are used when offline, and a failure changes nothing', async () => {
  const first = rig(); await first.call('rates.refresh');
  const again = makeRates({ dir: first.dir, settings: first.settings, fetch: async () => { throw new Error('offline'); }, now: () => NOW + 30 * 86400000 });
  assert.equal(again.quote('EUR', 'USD', '2027-01-21').rate, '1.25'); assert.equal(again.quote('EUR', 'USD', '2027-01-21').stale, true); assert.equal(again.status().ageDays, 30);
  const out = await again.refresh({ byHand: true }); assert.ok(out.results.some((x) => !x.ok)); assert.equal(again.quote('EUR', 'USD', '2027-01-21').rate, '1.25');
  fs.writeFileSync(path.join(first.dir, 'rates.json'), '{"tables":[{"source":"ecb","date":"x"}]}'); assert.equal(makeRates({ dir: first.dir, settings: first.settings, fetch: null }).quote('EUR', 'USD', '2026-12-22'), null, 'a damaged file is ignored');
});

test('paid in another currency: the original amount and that day\u2019s rate are kept; a typed rate or the bank\u2019s own sum wins', async () => {
  const r = rig(); const { usd } = await r.books();
  const add = async (extra) => (await r.call('tx.add', { type: 'entry', accountId: usd, date: '2026-12-22', direction: 'out', originalCurrency: 'GBP', originalText: '8.00', ...extra })).id;
  const rowOf = async (id) => (await r.call('tx.list', { accountId: usd })).rows.find((x) => x.id === id);
  const one = await r.call('tx.get', { id: await add({ amountText: '' }) });
  assert.equal(one.amountText, '12.50'); assert.deepEqual(one.original, { currency: 'GBP', amountText: '8.00', rateText: '1.5625' });
  const row = await rowOf(one.id); assert.equal(row.original.rate.source, 'ecb'); assert.equal(row.original.rate.rateDate, '2026-12-22'); assert.equal(row.original.digits, 2);
  const two = await r.call('tx.get', { id: await add({ rateText: '1.5' }) }); assert.equal(two.amountText, '12.00');
  const bank = await rowOf(await add({ amountText: '13.00' })); assert.equal(bank.amount, '-1300'); assert.deepEqual([bank.original.rate.source, bank.original.rate.rate], ['manual', '1.625']);
  // changing only the memo keeps the rate as it was; removing the other currency removes it
  await r.call('tx.edit', { id: one.id, memo: 'x', direction: 'out', originalCurrency: 'GBP', originalText: '8.00', rateText: '1.5625', amountText: '12.50' });
  assert.equal((await rowOf(one.id)).original.rate.source, 'ecb');
  await r.call('tx.edit', { id: one.id, direction: 'out', originalCurrency: '', amountText: '12.50' }); assert.equal((await r.call('tx.get', { id: one.id })).original, undefined);
  assert.equal(await code(add({ rateText: 'much' })), 'bad_rate'); assert.equal(await code(r.call('tx.add', { type: 'entry', accountId: usd, date: '2026-12-22', direction: 'out', originalCurrency: 'ZZZ', originalText: '1' })), 'bad_currency');
  const offline = rig({ yes: false }); const o = await offline.books();
  assert.equal(await code(offline.call('tx.add', { type: 'entry', accountId: o.usd, date: '2026-12-22', direction: 'out', originalCurrency: 'GBP', originalText: '8.00' })), 'bad_rate', 'no rate and no amount: asked for one');
});

test('a transfer between currencies: the arriving amount can be left to that day\u2019s rate, and what arrived sets the rate', async () => {
  const r = rig(); const { usd, gbp } = await r.books();
  const t = await r.call('tx.add', { type: 'transfer', date: '2026-12-22', fromAccountId: usd, toAccountId: gbp, outText: '12.50', inText: '' });
  const row = async () => (await r.call('tx.list', {})).rows.find((x) => x.id === t.id);
  assert.equal((await row()).toAmount, '800'); assert.equal((await row()).rate.source, 'ecb');
  await r.call('tx.edit', { id: t.id, outText: '12.50', inText: '7.50' }); assert.deepEqual([(await row()).toAmount, (await row()).rate.source, (await row()).rate.rate], ['750', 'manual', '0.6']);
});

test('totals: in a currency you pick, with each account\u2019s own amount; an account with no rate is named, not guessed', async () => {
  const r = rig(); const { lg } = await r.books();
  await r.call('account.add', { ledgerId: lg, name: 'Yen', type: 'cash', currency: 'JPY', openedOn: '2026-01-01', openingText: '500' });
  let t = await r.call('totals.get', { ledgerId: lg }); assert.equal(t.currency, 'USD'); assert.deepEqual(t.missing, ['GBP', 'JPY']); assert.equal(t.total, '10000');
  await r.call('rates.refresh'); t = await r.call('totals.get', { ledgerId: lg });
  assert.equal(t.total, '11562'); assert.deepEqual(t.missing, ['JPY']); const gbp = t.rows.find((x) => x.currency === 'GBP'); assert.deepEqual([gbp.balance, gbp.converted], ['1000', '1562']); assert.equal(t.oldestRate, '2026-12-22'); assert.equal(t.mixed, true);
  await r.call('settings.set', { totalCurrency: 'GBP' }); assert.equal((await r.call('totals.get', { ledgerId: lg })).currency, 'GBP');
});

test('rates: an older day is fetched when it is asked about, also just after "Refresh now"', async () => {
  const r = rig(); await r.call('rates.refresh'); r.asked.length = 0;
  await r.rates.quoteFor('GBP', 'USD', '2025-03-03');
  assert.ok(r.asked.some((u) => u.endsWith('/eurofxref-hist.xml')), 'the history file'); assert.ok(r.asked.some((u) => u.includes('@2025-03-03/')), 'and that day from the source that has it by date');
  r.asked.length = 0; await r.rates.quoteFor('GBP', 'USD', '2025-03-03'); assert.equal(r.asked.length, 0, 'once is enough');
});
