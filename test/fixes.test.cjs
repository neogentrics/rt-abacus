'use strict';
// Faults from the first full test: changing what was set up, what new books start with, bank holidays and where books are offered.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const { path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { makeSettings } = require('../src/main/settings.js');
const { AppError } = require('../src/main/session.js');
const { usualHolidays, easter } = require('../src/main/holidays.js');
const { isSynced, defaultFolder } = require('../src/main/places.js');
const { onScreen } = require('../src/main/window-state.js');

const NOW = Date.parse('2026-12-22T12:00:00Z');
async function books(extra = {}) {
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir });
  const api = createApi({ session: ctx.session, settings, dialogs: { saveNew: async () => path.join(dir, 'b.rtlg') }, money, L, vault, locale: 'en-US', now: () => new Date(NOW) });
  const call = (n, a) => api.call(n, a);
  const { token } = await call('dialog.saveNew'); const r = await call('file.create', { token, passphrase: PASS, ...extra }); await call('recovery.confirm', { tail: r.recoveryKey.slice(-4) });
  const get = () => call('books.get'); const lg = (await get()).ledgers[0].id;
  const account = (name, openingText = '') => call('account.add', { ledgerId: lg, name, type: 'checking', openedOn: '2026-01-01', openingText }).then((x) => x.id);
  return { call, get, lg, account, settings };
}
const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };

test('an account is corrected, closed, reopened and deleted; one in use is only closed', async () => {
  const b = await books(); const a = await b.account('Chekcing', '100.00'), spare = await b.account('Spare', '5.00');
  const of = async (id) => (await b.get()).accounts.find((x) => x.id === id);
  await b.call('account.update', { id: a, name: 'Checking', type: 'savings', openingText: '120.00' }); assert.deepEqual([(await of(a)).name, (await of(a)).type, (await of(a)).balance, (await of(a)).inUse], ['Checking', 'savings', '12000', false]);
  await b.call('account.update', { id: a, name: 'Checking', type: 'savings', openingText: '' }); assert.equal((await of(a)).balance, '0');
  await b.call('account.update', { id: a, name: 'Checking', type: 'savings', openingText: '-7.00' }); assert.equal((await of(a)).balance, '-700');
  await b.call('tx.add', { type: 'entry', accountId: a, date: '2026-02-01', direction: 'out', amountText: '1.00' }); assert.equal((await of(a)).inUse, true);
  assert.equal(await code(b.call('account.remove', { id: a })), 'ledger_account_in_use');
  await b.call('account.close', { id: a, on: '2026-12-22' }); assert.ok((await of(a)).closedOn); await b.call('account.reopen', { id: a }); assert.equal((await of(a)).closedOn, null);
  // Undo takes back the newest change, here the deleting of an account
  await b.call('account.update', { id: spare, name: 'Spare', type: 'checking', openingText: '6.00' }); await b.call('account.remove', { id: spare }); assert.equal(await of(spare), undefined);
  assert.equal((await b.call('history.undoLast')).undid, 'account.remove'); assert.equal((await of(spare)).balance, '600', 'the account is back with its opening balance');
});

test('new personal books can start with categories and bank holidays; categories can be renamed, moved and deleted', async () => {
  const b = await books({ starterCategories: true, holidays: true }); let v = await b.get();
  assert.equal(v.categories.length, 15); assert.equal((await b.call('category.addStarters', { ledgerId: b.lg })).added, 0);
  const find = (n) => v.categories.find((c) => c.name === n);
  await b.call('category.update', { id: find('Eating out').id, name: 'Restaurants', parentId: find('Groceries').id }); v = await b.get(); assert.equal(find('Restaurants').parentId, find('Groceries').id);
  assert.equal(await code(b.call('category.remove', { id: find('Groceries').id })), 'ledger_category_in_use'); await b.call('category.remove', { id: find('Restaurants').id }); v = await b.get(); assert.equal(find('Restaurants'), undefined);
  const view = await b.call('bills.view', { ledgerId: b.lg }); assert.ok(view.holidays.some((h) => h.date === '2026-12-25')); assert.ok(view.holidays.some((h) => h.date === '2027-01-01')); assert.ok(view.holidays.every((h) => h.date >= '2026-12-22'));
  assert.equal((await b.call('holiday.addUsual', { ledgerId: b.lg })).added, 0);
  const plain = await books(); assert.equal((await plain.get()).categories.length, 0); assert.equal((await plain.call('bills.view', { ledgerId: plain.lg })).holidays.length, 0);
});

test('bank holidays are worked out by their rules', () => {
  assert.equal(easter(2026), '2026-04-05'); assert.equal(easter(2027), '2027-03-28');
  const on = (ccy, y) => usualHolidays(ccy, y).filter((h) => h.date.startsWith(String(y))).map((h) => h.date);
  assert.deepEqual(on('USD', 2027), ['2027-01-01', '2027-01-18', '2027-02-15', '2027-05-31', '2027-06-19', '2027-07-05', '2027-09-06', '2027-10-11', '2027-11-11', '2027-11-25', '2027-12-25']);
  assert.deepEqual(on('GBP', 2027), ['2027-01-01', '2027-03-26', '2027-03-29', '2027-05-03', '2027-05-31', '2027-08-30', '2027-12-27', '2027-12-28']);
  assert.ok(on('GBP', 2026).includes('2026-12-28')); assert.equal(on('EUR', 2027).length, 6); assert.deepEqual(usualHolidays('JPY', 2027), []);
});

test('a cloud-synced Documents folder is not where new books are offered, and a window off every screen is not restored', () => {
  assert.equal(isSynced('C:\\Users\\x\\OneDrive - Home\\Documents'), true); assert.equal(isSynced('C:\\Users\\x\\Documents'), false); assert.equal(isSynced('/home/x/Dropbox/a'), true);
  assert.equal(defaultFolder({ documents: 'C:\\Users\\x\\OneDrive\\Documents', home: 'C:\\Users\\x' }), 'C:\\Users\\x'); assert.equal(defaultFolder({ documents: '/home/x/Documents', home: '/home/x' }), '/home/x/Documents');
  const screens = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  assert.equal(onScreen({ x: 100, y: 50, width: 1180, height: 780 }, screens), true); assert.equal(onScreen({ x: 2500, y: 50, width: 1180, height: 780 }, screens), false);
});

test('preferences keep the text size; a job keeps its night times', async () => {
  const b = await books(); assert.equal((await b.call('settings.set', { textSize: 'large' })).textSize, 'large'); assert.equal(await code(b.call('settings.set', { textSize: 'huge' })), 'bad_request');
  const a = await b.account('Checking');
  const j = await b.call('job.add', { ledgerId: b.lg, name: 'Nights', employer: '', kind: 'hourly', rateText: '15', accountId: a, categoryId: null, lagDays: 5, weekend: 'before', weekStart: 1, overtime: false, overtimeAfter: '40', overtimeMultiplier: '1.5', nightExtraText: '0.50', nightFrom: '21:00', nightTo: '05:00', tips: false, tipsInPay: true, takeHomeType: 'none', takeHomeText: '', instant: false, feeType: 'flat', feeText: '', frequency: 'weekly', periodEnd: '2026-12-20', lastDay: false });
  const got = await b.call('job.get', { id: j.id }); assert.deepEqual([got.nightFrom, got.nightTo], ['21:00', '05:00']);
});
