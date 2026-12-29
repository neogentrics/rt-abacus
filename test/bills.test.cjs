'use strict';
// The bill, calendar and holiday commands. Every name and amount is made up. "Today" is 22 December 2026.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const { path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi, localDay } = require('../src/main/api.js');
const { ruleFrom, choicesFrom, REPEATS } = require('../src/main/bills-api.js');
const { makeSettings } = require('../src/main/settings.js');
const { AppError } = require('../src/main/session.js');

const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };
async function rig() {
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir }), file = path.join(dir, 'b.rtlg');
  const api = createApi({ session: ctx.session, settings, dialogs: { saveNew: async () => file, open: async () => file, saveText: async () => true }, money, L, vault, locale: 'en-US', now: () => new Date(2026, 11, 22, 12, 0), version: '0.3.0' });
  const call = (n, a) => api.call(n, a);
  const { token } = await call('dialog.saveNew'); const made = await call('file.create', { token, passphrase: PASS }); await call('recovery.confirm', { tail: made.recoveryKey.slice(-4) });
  const lg = (await call('books.get')).ledgers[0].id;
  const acct = (await call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '1,000.00' })).id;
  const add = async (o = {}) => (await call('bill.add', { ledgerId: lg, name: 'Rent', kind: 'bill', accountId: acct, amountText: '800.00', weekend: 'none', daysBefore: 5, repeat: 'monthly', firstDate: '2027-01-01', ...o })).id;
  return { ...ctx, call, lg, acct, add, file };
}

test('the day is this computer\'s own day, not the day in Greenwich', () => { assert.equal(localDay(new Date(2026, 11, 31, 23, 59)), '2026-12-31'); assert.equal(localDay(new Date(2027, 0, 1, 0, 1)), '2027-01-01'); });

test('every repeat the form offers becomes a rule, and reads back as the same choice', () => {
  for (const repeat of REPEATS) { const rule = ruleFrom(repeat, '2027-01-12', { secondDay: 26 }); const c = choicesFrom(rule); assert.equal(c.repeat, repeat, repeat); assert.equal(c.firstDate, '2027-01-12'); }
  assert.deepEqual(ruleFrom('weekday', '2027-01-12'), { type: 'nthweekday', n: 2, weekday: 2, start: '2027-01-12' });
  assert.equal(ruleFrom('weekday', '2027-03-30').n, -1, 'a fifth Tuesday means the last');
  assert.equal(ruleFrom('monthly', '2027-01-31', { lastDay: true }).day, 'last'); assert.equal(ruleFrom('monthly', '2027-01-30', { lastDay: true }).day, 30, 'not a month end');
  assert.equal(choicesFrom({ type: 'weekly', every: 5, start: '2027-01-01' }), null);
});

test('adding bills: what the screen gets, typed amounts, and what is refused', async () => {
  const r = await rig(); await r.add(); await r.add({ name: 'Phone', amountText: '300', firstDate: '2027-01-02', daysBefore: 3 });
  const v = await r.call('bills.view', { ledgerId: r.lg });
  assert.equal(v.today, '2026-12-22');
  assert.deepEqual(v.upcoming.map((i) => [i.date, i.name, i.amount, i.status]).slice(0, 3), [['2027-01-01', 'Rent', '80000', 'due'], ['2027-01-02', 'Phone', '30000', 'due'], ['2027-02-01', 'Rent', '80000', 'due']]);
  assert.deepEqual(v.warnings.slice(0, 1).map((w) => [w.name, w.shortBy, w.active]), [['Phone', '10000', false]]);
  assert.equal(v.bills.find((b) => b.name === 'Rent').next.date, '2027-01-01'); assert.equal(v.setAside.totals[0].currency, 'USD');
  assert.equal(await code(r.add({ amountText: '-3' })), 'bad_amount'); assert.equal(await code(r.add({ amountText: '1.234' })), 'bad_amount');
  assert.equal(await code(r.add({ repeat: 'daily' })), 'bad_request'); assert.equal(await code(r.add({ repeat: 'twice' })), 'bad_request', 'twice a month needs the second day');
  assert.equal(await code(r.add({ repeat: 'twice', firstDate: '2027-01-15', secondDay: 15 })), 'same_days');
  assert.equal(await code(r.add({ daysBefore: 61 })), 'bad_request'); assert.equal(await code(r.call('bill.add', { ledgerId: r.lg, surprise: 1 })), 'bad_request');
  assert.equal((await r.call('bills.view', { ledgerId: r.lg })).bills.length, 2, 'nothing was added by the refused ones');
  assert.equal(await code(r.call('bills.range', { ledgerId: r.lg, from: '2027-01-01', to: '2027-12-31' })), 'bad_request');
});

test('paying, undoing a payment, skipping and changing one date', async () => {
  const r = await rig(); const id = await r.add();
  const item = async (on = '2027-01-01') => (await r.call('bills.range', { ledgerId: r.lg, from: '2026-12-25', to: '2027-02-20' })).items.find((i) => i.on === on);
  await r.call('due.change', { billId: id, on: '2027-01-01', amountText: '850' }); assert.equal((await item()).amount, '85000');
  await r.call('due.change', { billId: id, on: '2027-01-01', date: '2027-01-05' }); assert.deepEqual([(await item()).date, (await item()).amount], ['2027-01-05', '85000'], 'the amount changed earlier is kept');
  await r.call('due.change', { billId: id, on: '2027-01-01', reset: true }); assert.deepEqual([(await item()).date, (await item()).amount, (await item()).changed], ['2027-01-01', '80000', false]);
  await r.call('due.change', { billId: id, on: '2027-01-01', skip: true }); assert.equal((await item()).status, 'skipped'); assert.equal((await item('2027-02-01')).status, 'due');
  assert.equal(await code(r.call('due.pay', { billId: id, on: '2027-01-01' })), 'ledger_invalid'); await r.call('due.change', { billId: id, on: '2027-01-01', reset: true });
  await r.call('due.pay', { billId: id, on: '2027-01-01', date: '2026-12-22', amountText: '795.00' });
  assert.deepEqual([(await item()).status, (await item()).amount, (await item()).paidDate], ['paid', '79500', '2026-12-22']);
  assert.equal((await r.call('books.get')).accounts[0].balance, '20500'); assert.equal((await r.call('tx.list', {})).rows.some((x) => x.payee === 'Rent' && x.amount === '-79500'), true);
  assert.equal(await code(r.call('bill.remove', { id })), 'ledger_has_history');
  await r.call('due.unpay', { billId: id, on: '2027-01-01' }); assert.equal((await item()).status, 'due'); assert.equal((await r.call('books.get')).accounts[0].balance, '100000');
  assert.equal(await code(r.call('due.pay', { billId: id, on: '2027-01-09' })), 'ledger_not_found');
});

test('editing keeps the repeat unless it is given; stopping, starting again and deleting', async () => {
  const r = await rig(); const id = await r.add();
  await r.call('due.change', { billId: id, on: '2027-02-01', skip: true });
  await r.call('bill.edit', { id, name: 'Flat', amountText: '900' }); let b = await r.call('bill.get', { id });
  assert.deepEqual([b.name, b.amountText, b.choices.repeat, b.choices.firstDate, b.daysBefore], ['Flat', '900.00', 'monthly', '2027-01-01', 5]);
  assert.equal((await r.call('bills.range', { ledgerId: r.lg, from: '2027-02-01', to: '2027-02-01' })).items[0].status, 'skipped', 'the skip is still there');
  await r.call('bill.edit', { id, repeat: 'weekly', firstDate: '2027-01-08' }); b = await r.call('bill.get', { id }); assert.equal(b.choices.repeat, 'weekly');
  assert.equal(await code(r.call('bill.edit', { id, repeat: 'weekly' })), 'bad_request');
  await r.call('bill.end', { id, on: '2027-01-10' }); assert.equal((await r.call('bills.view', { ledgerId: r.lg })).upcoming.length, 1);
  await r.call('bill.end', { id, on: null }); assert.ok((await r.call('bills.view', { ledgerId: r.lg })).upcoming.length > 5);
  await r.call('bill.remove', { id }); assert.equal((await r.call('bills.view', { ledgerId: r.lg })).bills.length, 0);
});

test('holidays move a bill, and everything is still there after locking and opening again', async () => {
  const r = await rig(); await r.add({ weekend: 'before' });
  const h = await r.call('holiday.add', { date: '2027-01-01', name: 'New Year' });
  const first = async () => (await r.call('bills.view', { ledgerId: r.lg })).upcoming[0];
  assert.deepEqual([(await first()).on, (await first()).date], ['2027-01-01', '2026-12-31']);
  await r.call('file.lock'); assert.equal(await code(r.call('bills.view', { ledgerId: r.lg })), 'locked');
  await r.call('file.choose', { recent: 0 }); await r.call('file.open', { passphrase: PASS });
  assert.equal((await first()).date, '2026-12-31'); await r.call('holiday.remove', { id: h.id }); assert.equal((await first()).date, '2027-01-01');
});
