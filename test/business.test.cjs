'use strict';
// A business beside personal money, and payee rules. Every name and amount here is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { makeSettings } = require('../src/main/settings.js');
const { AppError } = require('../src/main/session.js');
const { readXlsx } = require('../src/main/modules/recon-sheets/xlsx.js');

const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };
async function rig() {
  const dir = tmp(), ctx = makeSession(), box = { book: null, statement: null };
  const api = createApi({ session: ctx.session, settings: makeSettings({ dir }), dialogs: { saveNew: async () => path.join(dir, 'b.rtlg'), saveWorkbook: async () => box.book, openStatement: async () => box.statement }, money, L, vault, locale: 'en-US', now: () => new Date(2026, 11, 23, 12) });
  const call = (n, a) => api.call(n, a);
  const { token } = await call('dialog.saveNew'); const made = await call('file.create', { token, passphrase: PASS, starterCategories: true }); await call('recovery.confirm', { tail: made.recoveryKey.slice(-4) });
  const mine = (await call('books.get')).ledgers[0].id, biz = (await call('ledger.add', { name: 'Press', kind: 'business', currency: 'USD', starterCategories: true })).id;
  const account = async (ledgerId, name) => (await call('account.add', { ledgerId, name, type: 'checking', openedOn: '2026-01-01', openingText: '100.00' })).id;
  const chk = await account(mine, 'Checking'), till = await account(biz, 'Till');
  const cat = async (ledgerId, name) => (await call('books.get')).categories.find((c) => c.ledgerId === ledgerId && c.name === name)?.id;
  return { ...ctx, call, mine, biz, chk, till, cat, box, dir };
}

test('a business starts with its own categories, and paying yourself is out for one side and in for the other', async () => {
  const r = await rig();
  assert.ok(await r.cat(r.biz, 'Gig platform income (1099)')); assert.ok(await r.cat(r.mine, 'Groceries')); assert.equal(await r.cat(r.biz, 'Groceries'), undefined);
  await r.call('tx.add', { type: 'transfer', date: '2026-12-01', fromAccountId: r.till, toAccountId: r.chk, outText: '40.00', payee: 'Owner pay' });
  const row = async (ledgerId) => (await r.call('tx.list', { ledgerId })).rows.find((x) => x.payee === 'Owner pay');
  const out = await row(r.biz), inn = await row(r.mine);
  assert.deepEqual([out.amount, out.across, inn.amount, inn.across], ['-4000', true, '4000', true]); assert.equal(inn.accountName, 'Till \u2192 Checking');
  // paying yourself is neither a business expense nor personal income
  for (const id of [r.mine, r.biz]) assert.deepEqual((await r.call('budgets.view', { ledgerId: id })).rows.filter((x) => x.actual !== '0'), []);
});

test('a set of books is renamed, only an empty one is deleted, and Undo brings it back', async () => {
  const r = await rig(), spare = (await r.call('ledger.add', { name: 'Spare', kind: 'business', currency: 'USD' })).id;
  await r.call('ledger.update', { id: r.biz, name: 'Press Co', fiscalYearStartMonth: 7 });
  assert.equal(await code(r.call('ledger.remove', { id: r.biz })), 'ledger_ledger_in_use');
  await r.call('ledger.remove', { id: spare }); assert.equal((await r.call('books.get')).ledgers.length, 2);
  assert.equal((await r.call('history.undoLast')).undid, 'ledger.remove'); assert.equal((await r.call('books.get')).ledgers.length, 3);
});

test('a payee rule fills the category of an imported row, ahead of what the payee was given last time', async () => {
  const r = await rig(), fuel = await r.cat(r.mine, 'Transport'), food = await r.cat(r.mine, 'Groceries');
  await r.call('tx.add', { type: 'entry', accountId: r.chk, date: '2026-11-02', direction: 'out', amountText: '25.00', payee: 'Corner Fuel 12', categoryId: food });
  const id = (await r.call('rule.add', { ledgerId: r.mine, contains: 'fuel', categoryId: fuel })).id;
  assert.equal(await code(r.call('rule.add', { ledgerId: r.mine, contains: 'FUEL', categoryId: fuel })), 'ledger_invalid');
  r.box.statement = path.join(r.dir, 's.csv'); fs.writeFileSync(r.box.statement, 'Date,Description,Amount\n12/15/2026,CORNER FUEL 99,-30.00\n12/16/2026,FUEL REFUND,5.00\n');
  const f = await r.call('import.choose'), plan = await r.call('import.plan', { token: f.token, accountId: r.chk, profile: f.profile });
  assert.deepEqual(plan.rows.map((x) => x.categoryId), [fuel, null]); // a spending rule leaves money coming in alone
  assert.equal((await r.call('books.get')).rules.length, 1); await r.call('rule.remove', { id }); assert.equal((await r.call('books.get')).rules.length, 0);
});

test('the business book is written for a business and refused for personal money', async () => {
  const r = await rig(); r.box.book = path.join(r.dir, 'biz.xlsx');
  assert.deepEqual(await r.call('excel.export', { ledgerId: r.biz, workbook: 'business', year: 2026 }), { saved: true });
  assert.ok(readXlsx(fs.readFileSync(r.box.book)));
  assert.equal(await code(r.call('excel.export', { ledgerId: r.mine, workbook: 'business' })), 'bad_request');
});
