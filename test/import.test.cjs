'use strict';
// Bringing a statement in. Every statement, name and amount here is made up.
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
  const dir = tmp(), ctx = makeSession(), settings = makeSettings({ dir }), box = { statement: null };
  const api = createApi({ session: ctx.session, settings, dialogs: { saveNew: async () => path.join(dir, 'i.rtlg'), openStatement: async () => box.statement }, money, L, vault, locale: 'en-US', now: () => new Date(2026, 11, 23, 12, 0) });
  const call = (n, a) => api.call(n, a);
  const { token } = await call('dialog.saveNew'); const made = await call('file.create', { token, passphrase: PASS }); await call('recovery.confirm', { tail: made.recoveryKey.slice(-4) });
  const lg = (await call('books.get')).ledgers[0].id;
  const account = async (name) => (await call('account.add', { ledgerId: lg, name, type: 'checking', openedOn: '2026-01-01', openingText: '100.00' })).id;
  const chk = await account('Checking'), sav = await account('Savings');
  const file = (name, text) => { box.statement = path.join(dir, name); fs.writeFileSync(box.statement, text); return call('import.choose'); };
  const balance = async (id) => (await call('books.get')).accounts.find((a) => a.id === id).balance;
  return { ...ctx, call, lg, chk, sav, file, balance, settings, box, dir };
}
const CSV = 'Date,Description,Amount\n12/02/2026,SHELL 4411 HOUSTON,-30.00\n12/15/2026,Cafe payroll,500.00\n12/20/2026,Move to savings,-40.00\n';

test('a CSV is read, previewed, added with one Undo, and not added twice', async () => {
  const r = await rig();
  const fuel = (await r.call('category.add', { ledgerId: r.lg, name: 'Fuel', kind: 'expense' })).id;
  await r.call('tx.add', { type: 'entry', accountId: r.chk, date: '2026-11-02', direction: 'out', amountText: '25.00', payee: 'Shell 9900 Houston', categoryId: fuel });
  await r.call('tx.add', { type: 'entry', accountId: r.sav, date: '2026-12-21', direction: 'in', amountText: '40.00', payee: 'From checking' });
  const f = await r.file('dec.csv', CSV); assert.equal(f.kind, 'csv'); assert.equal(f.ready, true, 'headings and unambiguous dates are enough'); assert.equal(f.profile.dateFormat, 'MM/DD/YYYY');
  const profile = { ...f.profile }, plan = await r.call('import.plan', { token: f.token, accountId: r.chk, profile });
  assert.equal(plan.summary.new, 3); assert.equal(plan.rows[0].categoryId, fuel, 'the category this shop had last time'); assert.equal(plan.rows[2].transfer.accountName, 'Savings');
  assert.equal(await r.balance(r.chk), '7500', 'looking adds nothing');
  const done = await r.call('import.apply', { token: f.token, rows: [0, 1, 2], transfers: [2] }); assert.deepEqual([done.added, done.transfers], [3, 1]);
  assert.equal(await r.balance(r.chk), '50500'); assert.equal(await r.balance(r.sav), '14000', 'the entry already there became one half of the transfer, not a second one');
  assert.equal(r.session.ledger.check().length, 0);
  const again = await r.file('dec.csv', CSV); assert.equal(again.saved, true, 'the columns are remembered');
  const twice = await r.call('import.plan', { token: again.token, accountId: r.chk, profile: again.profile }); assert.equal(twice.summary.new, 0); assert.equal(twice.summary.duplicate, 3);
  assert.equal((await r.call('history.undoLast')).undid, 'import.apply'); assert.equal(await r.balance(r.chk), '7500'); assert.equal(await r.balance(r.sav), '14000', 'the entry that was there is back as it was');
});

test('an OFX statement says whether the books agree with the bank; wrong files and locked books are refused', async () => {
  const r = await rig();
  const ofx = `OFXHEADER:100\n\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD<BANKACCTFROM><BANKID>1<ACCTID>0000001234<ACCTTYPE>CHECKING</BANKACCTFROM><BANKTRANLIST><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203<TRNAMT>-12.50<FITID>A1<NAME>Bakery</STMTTRN></BANKTRANLIST><LEDGERBAL><BALAMT>87.50<DTASOF>20261205</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const f = await r.file('dec.ofx', ofx); assert.equal(f.kind, 'ofx'); assert.equal(f.statements[0].ending, '1234');
  const plan = await r.call('import.plan', { token: f.token, accountId: r.chk }); assert.equal(plan.summary.new, 1);
  assert.equal(await code(r.call('import.apply', { token: f.token, rows: [] })), 'import_nothing'); assert.equal(await code(r.call('import.apply', { token: f.token, rows: [7] })), 'bad_request');
  const done = await r.call('import.apply', { token: f.token, rows: [0] }); assert.equal(done.balance.matches, true);
  assert.equal(await code(r.file('empty.csv', '')), 'import_empty');
  const g = await r.file('dec.csv', CSV); await r.call('file.lock'); assert.equal(await code(r.call('import.plan', { token: g.token, accountId: r.chk, profile: g.profile })), 'locked'); assert.equal(r.session.scratch, null, 'the statement goes when the books lock');
  r.box.statement = null;
});

test('what’s new: nothing on a first run, the unseen versions after an update, this version from Help', async () => {
  const dir = tmp(), ctx = makeSession(), text = '# Changelog\n\n## [2.0.0] - 2026-12-23\n\n### In short\n- **New.** A thing.\n\n## [1.0.0] - 2026-12-01\n\n- First.\n';
  const api = (settings, version) => createApi({ session: ctx.session, settings, dialogs: {}, money, L, vault, version, changelog: () => text });
  const first = makeSettings({ dir }); assert.equal(first.fresh, true); assert.equal(await api(first, '1.0.0').call('whatsNew.get', { onStart: true }), null);
  const later = makeSettings({ dir }); assert.equal(later.fresh, false); const notes = await api(later, '2.0.0').call('whatsNew.get', { onStart: true }); assert.deepEqual(notes.versions, ['2.0.0']); assert.equal(notes.entries[0].points[0].title, 'New.');
  assert.equal(await api(makeSettings({ dir }), '2.0.0').call('whatsNew.get', { onStart: true }), null, 'once');
  assert.deepEqual((await api(makeSettings({ dir }), '2.0.0').call('whatsNew.get', {})).versions, ['2.0.0'], 'and again from Help');
  const real = require('node:fs').readFileSync(path.join(__dirname, '..', 'CHANGELOG.md'), 'utf8'), pkg = require('../package.json');
  const { entryFor } = require('../src/main/core/whats-new-notes/notes.js'); assert.ok(entryFor(real, pkg.version)?.points.length, 'this version has its In short list');
});
