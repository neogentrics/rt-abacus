'use strict';
// The job, shift and pay commands. Every name and amount is made up. "Today" is 22 December 2026.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const { path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { periodRule, periodChoices, FREQUENCIES } = require('../src/main/jobs-api.js');
const { makeSettings } = require('../src/main/settings.js');
const { AppError } = require('../src/main/session.js');

const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };
async function rig() {
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir }), file = path.join(dir, 'j.rtlg');
  const api = createApi({ session: ctx.session, settings, dialogs: { saveNew: async () => file, open: async () => file, saveText: async () => true }, money, L, vault, locale: 'en-US', now: () => new Date(2026, 11, 22, 12, 0), version: '0.4.0' });
  const call = (n, a) => api.call(n, a);
  const { token } = await call('dialog.saveNew'); const made = await call('file.create', { token, passphrase: PASS }); await call('recovery.confirm', { tail: made.recoveryKey.slice(-4) });
  const lg = (await call('books.get')).ledgers[0].id;
  const acct = (await call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '100.00' })).id;
  // two-week periods ending on a Sunday, paid the Friday after
  const form = (o = {}) => ({ name: 'Cafe', employer: 'Corner Cafe', kind: 'hourly', rateText: '20.00', accountId: acct, categoryId: null, frequency: 'fortnightly', periodEnd: '2026-12-20', lastDay: false, lagDays: 5, weekend: 'before', weekStart: 1,
    overtime: true, overtimeAfter: '40', overtimeMultiplier: '1.5', nightExtraText: '', tips: true, tipsInPay: true, takeHomeType: 'none', takeHomeText: '', instant: false, feeType: 'flat', feeText: '', ...o });
  const add = async (o) => (await call('job.add', { ledgerId: lg, ...form(o) })).id;
  const shift = (jobId, date, o = {}) => call('shift.add', { jobId, date, minutes: 480, nightMinutes: 0, gigs: 0, tipsText: '', memo: '', ...o });
  return { ...ctx, call, lg, acct, form, add, shift, file };
}
const view = (r) => r.call('jobs.view', { ledgerId: r.lg });

test('every way of being paid the form offers becomes a rule, and reads back as the same choice', () => {
  for (const frequency of FREQUENCIES) { const c = periodChoices(periodRule(frequency, '2027-01-15', { secondDay: 'last' })); assert.equal(c.frequency, frequency); assert.equal(c.periodEnd, '2027-01-15'); }
  assert.equal(periodRule('monthly', '2027-01-31', { lastDay: true }).day, 'last'); assert.equal(periodChoices({ type: 'yearly', month: 1, day: 1, start: '2027-01-01' }), null);
});

test('a job and its shifts give the expected pay, as exact text for the screen', async () => {
  const r = await rig(), id = await r.add();
  await r.shift(id, '2026-12-21', { tipsText: '12.50' }); await r.shift(id, '2026-12-23');
  const v = await view(r);
  const next = v.due.find((p) => p.periodEnd === '2027-01-03');
  assert.deepEqual([next.periodStart, next.payDate, next.minutes, next.gross, next.expected, next.tips, next.open], ['2026-12-21', '2027-01-08', 960, '33250', '33250', '1250', true]);
  const cal = await r.call('bills.range', { ledgerId: r.lg, from: '2027-01-01', to: '2027-01-31' });
  assert.deepEqual(cal.pay.map((p) => [p.date, p.name, p.amount, p.status]), [['2027-01-08', 'Cafe', '33250', 'expected']], 'expected pay is on the calendar; empty periods are not');
  assert.equal(v.jobs[0].next.payDate, '2027-01-08'); assert.equal(v.jobs[0].hasHistory, true); assert.equal(v.shifts.length, 2);
  const got = await r.call('job.get', { id }); assert.deepEqual([got.rateText, got.choices.frequency, got.lagDays, got.overtimeAfter, got.takeHomeType], ['20.00', 'fortnightly', 5, '40', 'none']);
  await r.call('job.edit', { id, ...r.form({ rateText: '21', takeHomeType: 'percent', takeHomeText: '80' }) });
  assert.equal((await view(r)).due.find((p) => p.periodEnd === '2027-01-03').expected, '27880', '(16h at 21.00 + 12.50) x 80%');
  const rule = (await r.call('job.get', { id })).choices.periodEnd;
  const { frequency, periodEnd, lastDay, ...rest } = r.form(); await r.call('job.edit', { id, ...rest, keepPeriods: true });
  assert.equal((await r.call('job.get', { id })).choices.periodEnd, rule, 'the pay periods are left as they were');
});

test('what is refused', async () => {
  const r = await rig();
  assert.equal(await code(r.add({ rateText: '0' })), 'bad_amount'); assert.equal(await code(r.add({ rateText: '-1' })), 'bad_amount');
  assert.equal(await code(r.add({ overtimeAfter: '200' })), 'bad_amount'); assert.equal(await code(r.add({ takeHomeType: 'percent', takeHomeText: '' })), 'bad_amount');
  assert.equal(await code(r.add({ takeHomeType: 'percent', takeHomeText: '101' })), 'bad_amount'); assert.equal(await code(r.add({ frequency: 'twice' })), 'bad_request');
  assert.equal(await code(r.add({ frequency: 'twice', periodEnd: '2027-01-15', secondDay: 15 })), 'same_days'); assert.equal(await code(r.add({ lagDays: 61 })), 'bad_request');
  assert.equal(await code(r.call('job.add', { ledgerId: r.lg, ...r.form(), surprise: 1 })), 'bad_request');
  assert.equal((await view(r)).jobs.length, 0);
  const id = await r.add({ tips: false });
  assert.equal(await code(r.shift(id, '2026-12-21', { tipsText: '1' })), 'ledger_invalid', 'no tips on this job');
  assert.equal(await code(r.shift(id, '2026-12-21', { minutes: 1441 })), 'bad_request'); assert.equal(await code(r.shift(id, '2026-12-21', { minutes: 0 })), 'ledger_invalid');
});

test('matching the pay to a deposit, adding one, undoing, and keeping the record', async () => {
  const r = await rig(), id = await r.add();
  await r.shift(id, '2026-12-14'); // period to 20 December, pay day 25 December
  const real = (await r.call('tx.add', { type: 'entry', accountId: r.acct, date: '2026-12-22', amountText: '150.00', direction: 'in', payee: 'CORNER CAFE', memo: '', cleared: false, splits: [] })).id;
  const c = await r.call('pay.candidates', { jobId: id, on: '2026-12-20' }); assert.deepEqual(c.items.map((t) => [t.payee, t.amount]).slice(0, 1), [['CORNER CAFE', '15000']]);
  await r.call('pay.received', { jobId: id, on: '2026-12-20', txId: real });
  let v = await view(r); assert.deepEqual(v.received.map((p) => [p.expected, p.received, p.difference]), [['16000', '15000', '-1000']]);
  assert.equal(await code(r.call('job.remove', { id })), 'ledger_has_history');
  await r.call('pay.undo', { jobId: id, on: '2026-12-20' }); assert.equal((await view(r)).received.length, 0);
  await r.call('pay.received', { jobId: id, on: '2026-12-20', accountId: r.acct, date: '2026-12-22', amountText: '161.00' });
  v = await view(r); assert.equal(v.received[0].difference, '100');
  await r.call('job.end', { id, on: '2026-12-22' }); assert.equal((await view(r)).jobs[0].endedOn, '2026-12-22');
  await r.session.lock(); // saved to the file and read back
  const { token } = await r.call('dialog.open'); await r.call('file.choose', { token }); await r.call('file.open', { passphrase: PASS });
  assert.equal((await view(r)).received[0].received, '16100');
});

test('undo takes back the last change whatever it was, and never only half of one (issue 11)', async () => {
  const r = await rig(), job = await r.add();
  const bill = async (name) => (await r.call('bill.add', { ledgerId: r.lg, name, kind: 'bill', accountId: r.acct, amountText: '30.00', weekend: 'none', daysBefore: 0, repeat: 'monthly', firstDate: '2026-12-01' })).id;
  const rent = await bill('Rent'), water = await bill('Water'), shift = (await r.shift(job, '2026-12-18')).id;
  const balance = async () => (await r.call('books.get')).accounts[0].balance;
  const rentDue = async () => (await r.call('bills.range', { ledgerId: r.lg, from: '2026-12-01', to: '2026-12-31' })).items.find((i) => i.billId === rent);
  await r.call('due.pay', { billId: rent, on: '2026-12-01' }); assert.equal(await balance(), '7000');
  await r.call('due.unpay', { billId: rent, on: '2026-12-01' });
  await r.call('bill.edit', { id: water, amountText: '45.00' }); await r.call('shift.remove', { id: shift });
  assert.equal((await r.call('history.undoLast')).undid, 'shift.remove'); assert.equal((await r.call('shift.get', { id: shift })).minutes, 480);
  assert.equal((await r.call('history.undoLast')).undid, 'bill.edit'); assert.equal((await r.call('bill.get', { id: water })).amountText, '30.00');
  assert.equal((await r.call('history.undoLast')).undid, 'due.unpay'); assert.equal((await rentDue()).status, 'paid', 'the money is out AND the bill says so'); assert.equal(await balance(), '7000');
  assert.equal(r.session.ledger.check().length, 0);
  const week = [{ date: '2026-12-14', minutes: 60, nightMinutes: 0, gigs: 0, tipsText: '', memo: '' }, { date: '2026-12-15', minutes: 60, nightMinutes: 0, gigs: 0, tipsText: '', memo: '' }];
  const count = () => r.session.ledger.shifts({}).length, before = count();
  assert.equal(await code(r.call('shift.addMany', { jobId: job, shifts: [week[0], { ...week[1], minutes: 5000 }] })), 'bad_request'); assert.equal(count(), before, 'all or nothing');
  await r.call('shift.addMany', { jobId: job, shifts: week }); assert.equal(count(), before + 2); await r.call('history.undoLast'); assert.equal(count(), before, 'a week is one step');
  await r.call('file.lock'); await r.call('file.choose', { recent: 0 }); await r.call('file.open', { passphrase: PASS }); assert.equal(await code(r.call('history.undoLast')), 'nothing_to_undo');
});
