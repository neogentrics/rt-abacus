'use strict';
// Budgets and graphs. Every name and amount here is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { makeSettings } = require('../src/main/settings.js');
const { AppError } = require('../src/main/session.js');

const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };
async function rig() {
  const dir = tmp(), ctx = makeSession(), box = { picture: null, book: null, template: null };
  const api = createApi({ session: ctx.session, settings: makeSettings({ dir }), dialogs: { saveNew: async () => path.join(dir, 'r.rtlg'), savePicture: async () => box.picture, saveWorkbook: async () => box.book, openTemplate: async () => box.template }, money, L, vault, locale: 'en-US', now: () => new Date(2026, 11, 15, 12) });
  const call = (n, a) => api.call(n, a);
  const { token } = await call('dialog.saveNew'); const made = await call('file.create', { token, passphrase: PASS }); await call('recovery.confirm', { tail: made.recoveryKey.slice(-4) });
  const lg = (await call('books.get')).ledgers[0].id;
  const chk = (await call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '1000.00' })).id;
  const category = async (name, kind = 'expense', parentId) => (await call('category.add', { ledgerId: lg, name, kind, ...(parentId ? { parentId } : {}) })).id;
  const spend = (date, amountText, categoryId, direction = 'out') => call('tx.add', { type: 'entry', accountId: chk, date, direction, amountText, payee: 'Shop', ...(categoryId ? { categoryId } : {}) });
  return { ...ctx, call, lg, chk, category, spend, box, dir };
}

test('a monthly target is compared with what the month came to, parts counted once, and Undo takes it back', async () => {
  const r = await rig(), food = await r.category('Food'), out = await r.category('Eating out', 'expense', food), pay = await r.category('Wages', 'income');
  await r.spend('2026-12-02', '60.00', food); await r.spend('2026-12-03', '50.00', out); await r.spend('2026-11-20', '999.00', food); await r.spend('2026-12-04', '7.00'); await r.spend('2026-12-01', '800.00', pay, 'in');
  await r.call('budget.set', { ledgerId: r.lg, categoryId: food, amountText: '100.00' }); await r.call('budget.set', { ledgerId: r.lg, categoryId: out, amountText: '40.00' });
  const v = await r.call('budgets.view', { ledgerId: r.lg });
  assert.equal(v.month, '2026-12'); const row = (id) => v.rows.find((x) => x.id === id);
  assert.deepEqual([row(food).target, row(food).actual, row(out).actual, row(pay).actual], ['10000', '11000', '5000', '80000']);
  assert.deepEqual(v.total, { target: '10000', actual: '11000', count: 1 }, 'the part is inside the whole');
  assert.equal(v.uncategorized, '700');
  assert.equal((await r.call('budgets.view', { ledgerId: r.lg, month: '2026-11' })).rows.find((x) => x.id === food).actual, '99900');
  assert.equal(await code(r.call('budget.set', { ledgerId: r.lg, categoryId: food, amountText: '-5' })), 'bad_amount');
  assert.equal(await code(r.call('budgets.view', { ledgerId: r.lg, month: '2026-13' })), 'bad_request');
  await r.call('budget.set', { ledgerId: r.lg, categoryId: food, amountText: '' });
  assert.equal((await r.call('history.undoLast')).undid, 'budget.set');
  assert.equal((await r.call('budgets.view', { ledgerId: r.lg })).rows.find((x) => x.id === food).target, '10000');
});

test('charts are drawn from the books, and the balance is carried forward with a what-if that changes nothing', async () => {
  const r = await rig(), food = await r.category('Food');
  await r.spend('2026-12-02', '60.00', food);
  await r.call('bill.add', { ledgerId: r.lg, name: 'Rent', kind: 'bill', accountId: r.chk, amountText: '400.00', weekend: 'none', daysBefore: 0, repeat: 'monthly', firstDate: '2026-12-20' });
  const job = (await r.call('job.add', { ledgerId: r.lg, name: 'Desk', employer: '', kind: 'salary', rateText: '500.00', accountId: r.chk, categoryId: null, frequency: 'monthly', periodEnd: '2026-12-31', lastDay: true, lagDays: 0, weekend: 'before', weekStart: 1,
    overtime: false, overtimeAfter: '40', overtimeMultiplier: '1.5', nightExtraText: '', tips: false, tipsInPay: true, takeHomeType: 'none', takeHomeText: '', instant: false, feeType: 'flat', feeText: '' })).id;
  for (const kind of ['category', 'month', 'account', 'job']) {
    const g = await r.call('graphs.view', { ledgerId: r.lg, kind, months: 3 });
    assert.equal(g.table.rows.length > 0, true, kind);
    assert.match(g.svg, /^<svg [\s\S]*<\/svg>$/, kind);
  }
  assert.deepEqual((await r.call('graphs.view', { ledgerId: r.lg, kind: 'category', months: 1 })).table.rows, [['Food', '$60.00']]);
  assert.match((await r.call('graphs.projection', { ledgerId: r.lg, months: 3, whatIf: { jobs: [{ id: job, rateText: '900.00' }] } })).summary, /What if: .*\(\+\$/, 'a higher rate ends higher');
  const before = r.session.ledger.toBytes();
  const plain = await r.call('graphs.projection', { ledgerId: r.lg, months: 3 });
  assert.match(plain.summary, /^Today \$940\.00\./); assert.match(plain.svg, /As planned|Balance to/);
  const what = await r.call('graphs.projection', { ledgerId: r.lg, months: 3, whatIf: { jobs: [], bill: { name: 'Car', amountText: '100.00', accountId: r.chk, firstDate: '2026-12-21', repeat: 'once' } } });
  assert.match(what.summary, /What if: .*\(-\$100\.00\)/); assert.match(what.svg, /What if/);
  assert.match((await r.call('graphs.projection', { ledgerId: r.lg, months: 3, whatIf: { jobs: [{ id: job, drop: true }] } })).summary, /What if: .*\(-/);
  assert.ok(before.equals(r.session.ledger.toBytes()), 'nothing in the books changed');
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
  r.box.picture = path.join(r.dir, 'c.png');
  assert.deepEqual(await r.call('graphs.savePicture', { name: 'Spending', data: png.toString('base64') }), { saved: true }); assert.ok(fs.readFileSync(r.box.picture).equals(png));
  assert.equal(await code(r.call('graphs.savePicture', { name: 'x', data: Buffer.alloc(300).toString('base64') })), 'bad_request');
});

test('each workbook is written where chosen, as a spreadsheet file, and nothing is written when cancelled', async () => {
  const r = await rig(), food = await r.category('Food'); await r.spend('2026-12-02', '60.00', food);
  await r.call('bill.add', { ledgerId: r.lg, name: 'Rent', kind: 'bill', accountId: r.chk, amountText: '400.00', weekend: 'none', daysBefore: 0, repeat: 'monthly', firstDate: '2026-12-20' });
  const { readXlsx } = require('../src/main/modules/recon-sheets/xlsx.js');
  for (const workbook of ['monthly', 'transactions', 'bills', 'pay', 'networth']) {
    r.box.book = path.join(r.dir, `${workbook}.xlsx`); assert.deepEqual(await r.call('excel.export', { ledgerId: r.lg, workbook, year: 2026 }), { saved: true }, workbook);
    assert.ok(readXlsx(fs.readFileSync(r.box.book)), workbook);
  }
  r.box.book = null; assert.deepEqual(await r.call('excel.export', { ledgerId: r.lg, workbook: 'bills' }), { saved: false });
  assert.equal(await code(r.call('excel.export', { ledgerId: r.lg, workbook: 'business' })), 'bad_request');
});

test('a person’s own template: a starter is made, filled from the books, offered again, and never written over', async () => {
  const r = await rig(), food = await r.category('Food'); await r.spend('2026-12-02', '60.00', food); await r.spend('2026-12-03', '1.50', food);
  await r.call('bill.add', { ledgerId: r.lg, name: 'Rent', kind: 'bill', accountId: r.chk, amountText: '400.00', weekend: 'none', daysBefore: 0, repeat: 'monthly', firstDate: '2026-12-20' });
  const { readXlsx } = require('../src/main/modules/recon-sheets/xlsx.js'), { readTemplate } = require('../src/main/modules/recon-sheets/template.js'), { TABLES } = require('../src/main/templates.js');
  const mine = path.join(r.dir, 'My budget.xlsx'), out = path.join(r.dir, 'filled.xlsx');
  r.box.book = mine; assert.deepEqual(await r.call('excel.starter', { ledgerId: r.lg }), { saved: true });
  assert.deepEqual(readTemplate(fs.readFileSync(mine)).map((t) => [t.name, t.columns]), Object.entries(TABLES), 'every table help names, with its columns');
  assert.deepEqual(await r.call('excel.templates'), [{ index: 0, name: 'My budget.xlsx', folder: path.basename(r.dir) }]);
  assert.equal(JSON.stringify(await r.call('state.get')).includes('My budget'), false, 'where their files are stays in the main process');
  const before = fs.readFileSync(mine);
  r.box.book = out; const done = await r.call('excel.fill', { ledgerId: r.lg, template: 0 });
  assert.deepEqual(done.filled.map((f) => [f.table, f.rows]), [['Transactions', 3], ['Accounts', 1], ['Bills', 1], ['PayDays', 0]], 'the opening balance is a transaction too');
  assert.ok(fs.readFileSync(mine).equals(before), 'the template is as it was');
  const sheet = readXlsx(fs.readFileSync(out)).sheets[1], texts = sheet.cells.map((c) => c.v);
  assert.ok(texts.includes('-60.00') && texts.includes('-1.50') && texts.includes('Food') && texts.includes('2026-12'), texts.join(' '));
  r.box.book = mine; assert.equal(await code(r.call('excel.fill', { ledgerId: r.lg, template: 0 })), 'template'); assert.ok(fs.readFileSync(mine).equals(before));
  r.box.template = out; r.box.book = null; assert.deepEqual(await r.call('excel.fill', { ledgerId: r.lg }), { saved: false }, 'chosen from a dialog, then the save cancelled');
  r.box.template = null; assert.deepEqual(await r.call('excel.fill', { ledgerId: r.lg }), { saved: false });
  r.box.template = path.join(r.dir, 'notes.xlsx'); fs.writeFileSync(r.box.template, 'not a workbook'); assert.equal(await code(r.call('excel.fill', { ledgerId: r.lg })), 'template');
  r.box.template = path.join(r.dir, 'gone.xlsx'); assert.equal(await code(r.call('excel.fill', { ledgerId: r.lg })), 'template');
  assert.equal(await code(r.call('excel.fill', { ledgerId: r.lg, template: 9 })), 'not_found');
});

test('graphs: Today is what is held now, what is due today is its own step, and dates read like the rest of the app', async () => {
  const r = await rig(), now = (await r.call('books.get')).today;
  await r.call('bill.add', { ledgerId: r.lg, name: 'Water', kind: 'bill', accountId: r.chk, amountText: '80.00', weekend: 'none', daysBefore: 0, repeat: 'monthly', firstDate: now });
  const g = await r.call('graphs.projection', { ledgerId: r.lg, months: 3 });
  assert.match(g.summary, /^Today \$1,000\.00\. After what is due today: \$920\.00\. On [A-Z][a-z]{2} \d{1,2}, \d{4}: /);
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(g.summary + g.svg + JSON.stringify(g.table)), 'no date is written as 2027-06-30');
  assert.deepEqual(g.table.rows.slice(0, 2).map((x) => [x[0].replace(/^.*\d{4}, /, ''), x[1]]), [['now', '$1,000.00'], ['after what is due', '$920.00']]);
});
