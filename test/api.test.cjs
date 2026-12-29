'use strict';
// The commands the screen can send: checked arguments, typed amounts in the person's locale, the books changing and saving, and what a
// locked app refuses. Everything here is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const { fs, path, vault, money, L, PASS, tmp, makeSession, fakeKeychain } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { makeSettings } = require('../src/main/settings.js');
const { AppError } = require('../src/main/session.js');

const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };
function rig({ locale = 'en-US', clock = () => new Date('2026-12-22T12:00:00Z') } = {}) {
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir }); let next = null, saved = null;
  const dialogs = { saveNew: async () => next, open: async () => next, saveText: async (name, text) => { saved = { name, text }; return true; } };
  const api = createApi({ session: ctx.session, settings, dialogs, money, L, vault, locale, now: clock, version: '0.2.0-alpha.1' });
  const call = (n, a) => api.call(n, a);
  async function create(name = 'books.rtlg', extra = {}) { next = path.join(dir, name); const { token } = await call('dialog.saveNew'); const r = await call('file.create', { token, passphrase: PASS, ...extra }); await call('recovery.confirm', { tail: r.recoveryKey.slice(-4) }); return r; }
  async function bits() { const b = await call('books.get'); return { b, lg: b.ledgers[0].id }; }
  return { dir, ...ctx, settings, api, call, create, bits, setNext: (p) => { next = p; }, saved: () => saved, dialogs };
}
const entry = (accountId, o = {}) => ({ type: 'entry', accountId, date: '2026-03-05', direction: 'out', amountText: '45.67', payee: 'Grocer', ...o });

test('a first run: choose a place, make the file, confirm the recovery key, add an account and a transaction, lock, open again', async () => {
  const r = rig(); const made = await r.create(); assert.equal(made.info.state, 'unlocked'); assert.match(made.recoveryKey, /^([A-Z2-7]{4}-){7}/);
  const { lg } = await r.bits(); const acct = await r.call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '1,000.00' }); const food = await r.call('category.add', { ledgerId: lg, name: 'Food', kind: 'expense' });
  const t = await r.call('tx.add', entry(acct.id, { categoryId: food.id })); const list = await r.call('tx.list', { accountId: acct.id });
  assert.equal(list.total, 2); assert.deepEqual(list.rows.map((x) => [x.payee, x.amount, x.balance]), [['Grocer', '-4567', '95433'], ['Opening balance', '100000', '100000']]); assert.equal(list.rows[0].category, 'Food'); assert.equal(list.rows[0].digits, 2); assert.equal((await r.call('books.get')).accounts[0].balance, '95433');
  const d = await r.call('tx.get', { id: t.id }); assert.deepEqual([d.direction, d.amountText, d.splits[0].categoryId === food.id], ['out', '45.67', true]);
  await r.call('file.lock'); assert.equal((await r.call('state.get')).state, 'locked'); assert.equal(await code(r.call('books.get')), 'locked');
  assert.equal((await r.call('recent.list')).length, 1); const chosenFile = await r.call('file.choose', { recent: 0 }); assert.deepEqual(chosenFile, { name: 'books.rtlg', questions: false, remembered: false }); const info = await r.call('file.open', { passphrase: PASS }); assert.equal(info.state, 'unlocked'); assert.equal((await r.call('books.get')).accounts[0].balance, '95433'); assert.equal((await r.call('tx.list', { ledgerId: lg })).total, 2);
});
test('file choices are single-use, expire, and a made-up path is never accepted', async () => {
  let t = Date.parse('2026-12-22T12:00:00Z'); const r = rig({ clock: () => new Date(t) }); r.setNext(path.join(r.dir, 'a.rtlg')); const { token } = await r.call('dialog.saveNew');
  await r.call('file.create', { token, passphrase: PASS }); await r.call('file.lock', { force: true }); assert.equal(await code(r.call('file.create', { token, passphrase: PASS })), 'bad_request', 'a token works once');
  r.setNext(path.join(r.dir, 'b.rtlg')); const second = await r.call('dialog.saveNew'); t += 6 * 60000; assert.equal(await code(r.call('file.create', { token: second.token, passphrase: PASS })), 'bad_request', 'and not for ever');
  assert.equal(await code(r.call('file.create', { path: path.join(r.dir, 'c.rtlg'), passphrase: PASS })), 'bad_request', 'the screen cannot name a path'); assert.equal(await code(r.call('file.create', { token: 'abc', passphrase: PASS })), 'bad_request'); assert.equal(await code(r.call('file.open', { passphrase: PASS })), 'bad_request', 'nothing chosen yet'); assert.equal(await code(r.call('file.choose', {})), 'bad_request'); assert.equal(await code(r.call('file.choose', { recent: 5 })), 'bad_request');
  r.setNext(null); assert.equal(await r.call('dialog.open'), null, 'cancelling a dialog gives nothing');
});
test('commands are checked completely: unknown, missing, extra, wrongly typed and oversized', async () => {
  const r = rig(); await r.create(); const { b, lg } = await r.bits(); const acct = (await r.call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01' })).id;
  const bad = async (name, args) => assert.equal(await code(r.call(name, args)), 'bad_request', `${name} ${typeof args === 'object' && args && !args.self ? JSON.stringify(args).slice(0, 60) : ''}`);
  await bad('nope.nothing', {}); await bad('__proto__', {}); await bad('constructor', {}); await bad(5, {}); await bad('tx.list', []); await bad('tx.list', 'x'); await bad('tx.list', { surprise: 1 }); await bad('tx.list', { accountId: 5 }); await bad('tx.list', { limit: 0 }); await bad('tx.list', { limit: 501 }); await bad('tx.list', { limit: 1.5 }); await bad('tx.list', { status: 'weird' }); await bad('tx.list', { from: '2026-02-30' }); await bad('tx.list', { text: 'x'.repeat(101) });
  await bad('tx.add', entry(acct, { surprise: true })); await bad('tx.add', entry(acct, { date: 'soon' })); await bad('tx.add', entry(acct, { payee: 5 })); await bad('tx.add', entry(acct, { payee: 'x'.repeat(201) })); await bad('tx.add', { ...entry(acct), type: 'swap' }); await bad('tx.add', entry(acct, { direction: 'sideways' })); await bad('tx.add', entry(acct, { cleared: 'yes' })); await bad('tx.add', entry(acct, { accountId: { $ne: 1 } }));
  await bad('tx.add', entry(acct, { splits: 'x' })); await bad('tx.add', entry(acct, { amountText: undefined, splits: [5] })); await bad('tx.add', entry(acct, { amountText: undefined, splits: [{ amountText: '1', surprise: 1 }] })); await bad('tx.add', entry(acct, { amountText: undefined, splits: Array(51).fill({ amountText: '1' }) }));
  await bad('account.add', { ledgerId: lg, name: 'x', type: 'piggybank', openedOn: '2026-01-01' }); await bad('settings.set', { idleMinutes: -1 }); await bad('settings.set', { idleMinutes: 241 }); await bad('settings.set', { choice: 'dark' }); await bad('file.lock', { force: 'yes' }); await bad('remember.set', {}); await bad('remember.set', { enabled: 'yes' });
  await bad('tx.add', entry(acct, { memo: 'x'.repeat(200 * 1024) })); const circular = {}; circular.self = circular; await bad('tx.list', circular);
  assert.equal(await code(r.call('tx.add', entry('no-such-account'))), 'not_found'); assert.equal(await code(r.call('tx.get', { id: 'ghost' })), 'ledger_not_found'); assert.equal(await code(r.call('tx.list', { accountId: 'ghost' })), 'not_found');
  assert.ok(r.api.names.includes('tx.add') && !r.api.names.includes('__proto__'));
});
test('typed amounts: signs, decimals, zero, other currencies and other locales', async () => {
  const r = rig(); await r.create(); const { lg } = await r.bits(); const usd = (await r.call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01' })).id, jpy = (await r.call('account.add', { ledgerId: lg, name: 'Yen', type: 'cash', currency: 'JPY', openedOn: '2026-01-01' })).id;
  const amt = async (id, text, o) => { const t = await r.call('tx.add', entry(id, { amountText: text, ...o })); return (await r.call('tx.get', { id: t.id })).amountText; };
  assert.equal(await amt(usd, '1,234.56'), '1234.56'); assert.equal(await amt(usd, ' 12.5 '), '12.50'); assert.equal(await amt(usd, '0.05'), '0.05'); assert.equal(await amt(jpy, '1,200'), '1200');
  const rej = async (id, text, why) => { const c = await code(r.call('tx.add', entry(id, { amountText: text }))); assert.equal(c, 'bad_amount', `${text}: ${why}`); };
  await rej(usd, '-5.00', 'a sign'); await rej(usd, '(5.00)', 'brackets'); await rej(usd, '5.00-', 'trailing minus'); await rej(usd, '+5', 'plus'); await rej(usd, '0', 'zero'); await rej(usd, '0.00', 'zero'); await rej(usd, '12.345', 'too many decimals'); await rej(jpy, '12.5', 'yen have none'); await rej(usd, '1.234,56', 'the wrong locale'); await rej(usd, '12,34,56', 'misplaced marks'); await rej(usd, 'abc', 'not a number'); await rej(usd, '', 'empty'); await rej(usd, '9'.repeat(30), 'too large'); await rej(usd, '1e5', 'exponent');
  const ex = await code(r.call('tx.add', entry(usd, { amountText: '12.345' }))); assert.equal(ex, 'bad_amount'); const e = await r.call('tx.add', entry(usd, { amountText: '12.345x' })).catch((x) => x); assert.match(e.message, /not an amount/);
  const de = rig({ locale: 'de-DE' }); await de.create(); const dlg = (await de.bits()).lg, da = (await de.call('account.add', { ledgerId: dlg, name: 'Giro', type: 'checking', currency: 'EUR', openedOn: '2026-01-01' })).id;
  const dt = await de.call('tx.add', entry(da, { amountText: '1.234,56' })); assert.equal((await de.call('tx.get', { id: dt.id })).amountText, '1234,56', 'shown back as this person would type it'); assert.equal(await code(de.call('tx.add', entry(da, { amountText: '1,234.56' }))), 'bad_amount'); assert.equal(await code(de.call('tx.add', entry(da, { amountText: '12.34' }))), 'bad_amount');
  const open = await de.call('account.add', { ledgerId: dlg, name: 'Visa', type: 'credit', currency: 'EUR', openedOn: '2026-01-01', openingText: '-250,00' }); assert.equal((await de.call('books.get')).accounts.find((a) => a.id === open.id).balance, '-25000', 'an opening balance may be typed negative: money owed');
});
test('splits, transfers across accounts and currencies, editing, voiding and undo', async () => {
  const r = rig(); await r.create(); const { lg } = await r.bits(); const mk = async (name, type, currency) => (await r.call('account.add', { ledgerId: lg, name, type, currency, openedOn: '2026-01-01', openingText: '1,000.00' })).id;
  const chk = await mk('Checking', 'checking'), sav = await mk('Savings', 'savings'), gbp = await mk('UK', 'checking', 'GBP'); const food = (await r.call('category.add', { ledgerId: lg, name: 'Food', kind: 'expense' })).id, groc = (await r.call('category.add', { ledgerId: lg, name: 'Groceries', kind: 'expense', parentId: food })).id;
  const split = await r.call('tx.add', entry(chk, { amountText: undefined, splits: [{ categoryId: groc, amountText: '30.00' }, { categoryId: food, amountText: '10.00' }, { categoryId: null, amountText: '5.00' }] })); let row = (await r.call('tx.list', { accountId: chk })).rows[0]; assert.deepEqual([row.amount, row.category, row.splits], ['-4500', 'Split', 3]);
  const tr = await r.call('tx.add', { type: 'transfer', date: '2026-03-06', fromAccountId: chk, toAccountId: sav, outText: '200.00', payee: 'Save' }); assert.equal((await r.call('books.get')).accounts.find((a) => a.id === sav).balance, '120000'); assert.equal((await r.call('tx.list', { accountId: sav })).rows[0].category, 'Transfer');
  assert.equal(await code(r.call('tx.add', { type: 'transfer', date: '2026-03-06', fromAccountId: chk, toAccountId: gbp, outText: '100.00' })), 'bad_amount', 'across currencies the amount that arrived is needed'); await r.call('tx.add', { type: 'transfer', date: '2026-03-06', fromAccountId: chk, toAccountId: gbp, outText: '100.00', inText: '79.00' }); assert.equal((await r.call('books.get')).accounts.find((a) => a.id === gbp).balance, '107900');
  assert.equal(await code(r.call('tx.add', { type: 'transfer', date: '2026-03-06', fromAccountId: chk, toAccountId: chk, outText: '1.00' })), 'ledger_invalid');
  await r.call('tx.edit', { id: split.id, payee: 'Corner grocer', memo: 'weekly', direction: 'out', amountText: undefined, splits: [{ categoryId: groc, amountText: '35.00' }, { categoryId: null, amountText: '5.00' }] }); const d = await r.call('tx.get', { id: split.id }); assert.deepEqual([d.payee, d.splits.length, d.amountText], ['Corner grocer', 2, '40.00']);
  const one = await r.call('tx.add', entry(chk, { amountText: '9.99', categoryId: food })); await r.call('tx.edit', { id: one.id, direction: 'in', amountText: '19.99', categoryId: groc }); const o = await r.call('tx.get', { id: one.id }); assert.deepEqual([o.direction, o.amountText, o.splits[0].categoryId === groc], ['in', '19.99', true]); await r.call('tx.edit', { id: one.id, categoryId: null }); assert.equal((await r.call('tx.get', { id: one.id })).splits[0].categoryId, null);
  await r.call('tx.edit', { id: tr.id, outText: '250.00' }); assert.equal((await r.call('books.get')).accounts.find((a) => a.id === sav).balance, '125000');
  await r.call('tx.void', { id: one.id, reason: 'entered twice' }); assert.equal((await r.call('tx.list', { accountId: chk })).rows.some((x) => x.id === one.id), false); assert.equal((await r.call('tx.list', { accountId: chk, status: 'void' })).rows.length, 1); await r.call('tx.unvoid', { id: one.id }); assert.equal((await r.call('tx.list', { accountId: chk })).rows.some((x) => x.id === one.id), true);
  await r.call('tx.cleared', { id: one.id, value: true }); assert.equal((await r.call('tx.get', { id: one.id })).cleared, true);
  const u1 = await r.call('history.undoLast'); assert.equal(u1.undid, 'tx.cleared'); assert.equal((await r.call('tx.get', { id: one.id })).cleared, false); const u2 = await r.call('history.undoLast'); assert.equal(u2.undid, 'tx.unvoid'); assert.equal((await r.call('tx.list', { accountId: chk })).rows.some((x) => x.id === one.id), false);
  assert.equal((await r.call('tx.list', { ledgerId: lg, text: 'corner' })).total, 1); assert.equal((await r.call('tx.list', { ledgerId: lg, from: '2026-03-06', to: '2026-03-06' })).total, 2, 'the two transfers of that day'); assert.equal((await r.call('tx.list', { ledgerId: lg, limit: 2, offset: 1 })).rows.length, 2);
  await r.call('account.close', { id: gbp, on: '2026-12-31' }); assert.equal(await code(r.call('tx.add', entry(gbp, { date: '2027-01-02' }))), 'ledger_account_closed'); await r.call('category.archive', { id: groc });
  assert.equal(r.session.ledger.check().length, 0, 'the books still add up'); await r.call('file.lock'); await r.call('file.choose', { recent: 0 }); await r.call('file.open', { passphrase: PASS }); assert.equal((await r.call('tx.get', { id: split.id })).splits.length, 2, 'everything was saved');
  const fresh = rig(); await fresh.create(); assert.equal(await code(fresh.call('history.undoLast')), 'nothing_to_undo');
});
test('recovery key, passphrase change and settings through the commands', async () => {
  const r = rig(); r.setNext(path.join(r.dir, 'k.rtlg')); const { token } = await r.call('dialog.saveNew'); const made = await r.call('file.create', { token, passphrase: PASS, remember: true }); assert.equal((await r.call('recovery.get')).recoveryKey, made.recoveryKey);
  assert.equal(await code(r.call('file.lock')), 'recovery_unconfirmed'); assert.equal((await r.call('recovery.saveText')).saved, true); assert.match(r.saved().text, new RegExp(made.recoveryKey)); assert.match(r.saved().text, /k\.rtlg/); assert.equal(r.saved().name, 'RT Abacus recovery key.txt');
  assert.equal(await code(r.call('recovery.confirm', { tail: 'AAAA' })), 'recovery_mismatch'); await r.call('recovery.confirm', { tail: made.recoveryKey.slice(-4) }); assert.equal((await r.call('recovery.get')).recoveryKey, null); assert.equal(await code(r.call('recovery.saveText')), 'bad_request', 'nothing left to save');
  assert.equal((await r.call('recovery.check', { recoveryKey: made.recoveryKey })).matches, true); assert.equal((await r.call('recovery.check', { recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA' })).matches, false);
  const weak = await r.call('passphrase.strength', { passphrase: 'abc' }); assert.equal(weak.label, 'weak'); assert.ok(weak.problem); assert.equal((await r.call('passphrase.strength', { passphrase: PASS })).problem, null); assert.equal((await r.call('passphrase.strength', { passphrase: '' })).problem, null);
  assert.equal(await code(r.call('passphrase.change', { current: 'wrong wrong wrong', next: 'a long enough new passphrase' })), 'wrong_secret'); assert.equal(await code(r.call('passphrase.change', { next: 'a long enough new passphrase' })), 'bad_request'); await r.call('passphrase.change', { current: PASS, next: 'a long enough new passphrase' });
  const s = await r.call('settings.set', { idleMinutes: 3, choice: { theme: 'light', look: 'glass', crystal: true, font: 'sans' } }); assert.deepEqual([s.idleMinutes, s.choice.theme, s.choice.look], [3, 'light', 'glass']); assert.equal((await r.call('state.get')).idleMinutes, 3);
  const hostile = await r.call('settings.set', { choice: { theme: '../../etc', look: 'x'.repeat(100), font: 'user:../x' } }); assert.equal(hostile.choice.theme, 'light', 'a made-up theme name is ignored'); assert.equal(hostile.choice.look, 'glass'); assert.equal((await r.call('notice.accept')).noticeAccepted, true);
  assert.equal(JSON.stringify(await r.call('state.get')).includes(PASS), false);
});
test('the app never overwrites, and a person with two kinds of books keeps them apart', async () => {
  const r = rig(); await r.create(); const { lg } = await r.bits(); const biz = (await r.call('ledger.add', { name: 'Press', kind: 'business', currency: 'USD', fiscalYearStartMonth: 7 })).id; const a = (await r.call('account.add', { ledgerId: biz, name: 'Business checking', type: 'checking', openedOn: '2026-01-01' })).id;
  const sales = (await r.call('category.add', { ledgerId: biz, name: 'Book sales', kind: 'income' })).id; await r.call('tx.add', entry(a, { direction: 'in', amountText: '120.00', payee: 'Distributor', categoryId: sales })); assert.equal((await r.call('tx.list', { ledgerId: lg })).total, 0); assert.equal((await r.call('tx.list', { ledgerId: biz })).total, 1);
  assert.equal(await code(r.call('ledger.add', { name: 'x', kind: 'club', currency: 'USD' })), 'bad_request'); assert.equal(await code(r.call('ledger.add', { name: 'x', kind: 'personal', currency: 'ZZZ' })), 'bad_currency'); const personalAcct = (await r.call('account.add', { ledgerId: lg, name: 'P', type: 'cash', openedOn: '2026-01-01' })).id;
  assert.equal(await code(r.call('tx.add', entry(personalAcct, { categoryId: sales }))), 'ledger_invalid', 'a category of another ledger is refused');
});

test('update commands: nothing without a yes, the first-run yes is remembered, and the page can only open the release page the app chose', async () => {
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir }), seen = { started: 0, opened: [], installs: 0 };
  const updates = { start: () => { seen.started++; }, status: () => ({ state: 'idle', enabled: settings.get().updateChecks }), check: async () => ({ state: 'available', version: '0.2.1', url: 'https://x' }), installNow: () => { seen.installs++; return true; }, pageUrl: () => 'https://github.com/neogentrics/rt-abacus/releases/latest' };
  const api = createApi({ session: ctx.session, settings, dialogs: {}, money, L, vault, version: '0.2.0-alpha.1', updates, openPage: async (u) => seen.opened.push(u) });
  assert.equal((await api.call('update.get')).enabled, false); assert.equal(seen.started, 0);
  const s = await api.call('notice.accept'); assert.equal(s.updateChecks, false, 'accepting the notice is not a yes to checking'); assert.equal(seen.started, 0);
  assert.equal((await api.call('settings.set', { updateChecks: true })).updateChecks, true); assert.equal(seen.started, 1);
  assert.deepEqual(await api.call('update.check'), { state: 'available', version: '0.2.1', message: undefined, url: undefined }, 'the page gets the state and version only');
  updates.check = async () => ({ state: 'unsupported', message: 'RT Abacus needs a newer Windows.' }); assert.equal((await api.call('update.check')).message, 'RT Abacus needs a newer Windows.', 'the reason reaches the person');
  assert.equal(await api.call('update.install'), true); await assert.rejects(() => api.call('update.openPage', { url: 'https://evil.example' }), /Unknown|argument/i); assert.equal(await api.call('update.openPage'), true); assert.deepEqual(seen.opened, ['https://github.com/neogentrics/rt-abacus/releases/latest']);
  const api2 = createApi({ session: ctx.session, settings: makeSettings({ dir: tmp() }), dialogs: {}, money, L, vault, updates }); assert.equal((await api2.call('notice.accept', { updateChecks: true })).updateChecks, true);
  assert.equal((await createApi({ session: ctx.session, settings: makeSettings({ dir: tmp() }), dialogs: {}, money, L, vault }).call('update.check')).state, 'off', 'no updater built in: off');
});

test('closing: saves what is waiting; a save that fails keeps the app open unless the books are put somewhere else', async () => {
  const r = rig(); await r.create(); const { lg } = await r.bits(); const where = path.join(r.dir, 'books.rtlg');
  assert.deepEqual(await r.call('close.prepare'), { ok: true }, 'nothing waiting');
  await r.call('account.add', { ledgerId: lg, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '' }); assert.equal(r.session.dirty, true);
  assert.deepEqual(await r.call('close.prepare'), { ok: true }); assert.equal(r.session.dirty, false, 'saved before closing');
  fs.appendFileSync(where, 'x'); await r.call('account.add', { ledgerId: lg, name: 'Savings', type: 'savings', openedOn: '2026-01-01', openingText: '' });
  const asked = []; r.dialogs.saveFailed = async (why) => { asked.push(why); return 'back'; };
  assert.deepEqual(await r.call('close.prepare'), { ok: false }); assert.match(asked[0], /Something else changed/); assert.equal(r.session.state, 'unlocked'); assert.equal(r.session.dirty, true);
  r.dialogs.saveFailed = async () => 'copy'; r.setNext(null); assert.deepEqual(await r.call('close.prepare'), { ok: false }, 'choosing nowhere closes nothing');
  r.setNext(path.join(r.dir, 'kept.rtlg')); assert.deepEqual(await r.call('close.prepare'), { ok: true }); assert.equal(r.session.dirty, false); assert.equal((await r.call('recent.list'))[0].name, 'kept.rtlg');
  await r.call('file.lock'); assert.deepEqual(await r.call('close.prepare'), { ok: true }, 'locked: nothing to lose');
});
test('closing: an unconfirmed recovery key is asked about first', async () => {
  const r = rig(); r.setNext(path.join(r.dir, 'n.rtlg')); const { token } = await r.call('dialog.saveNew'); await r.call('file.create', { token, passphrase: PASS });
  r.dialogs.closeRecovery = async () => false; assert.deepEqual(await r.call('close.prepare'), { ok: false });
  r.dialogs.closeRecovery = async () => true; assert.deepEqual(await r.call('close.prepare'), { ok: true });
});
test('help: every page has a title and is shipped with the app', () => {
  const { helpPages } = require('../src/main/help.js'); const pages = helpPages(); assert.ok(pages.length >= 6);
  for (const p of pages) { assert.ok(p.title && !p.title.endsWith('.md'), p.id); assert.ok(p.text.length > 200, p.id); }
  assert.ok(require('../package.json').build.files.includes('help/**/*'));
});
