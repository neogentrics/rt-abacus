'use strict';
// Books made by every earlier version still open, with nothing lost. test/fixtures/old/vN.rtlg was written by that version's own code
// (made-up figures, the tests' passphrase) and vN.json is what it held then. The format is described in docs/FILE-FORMAT.md: a change that
// makes this test fail would strand somebody's books.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const { fs, path, vault, money, L, PASS, tmp, makeSession } = require('./helpers.cjs');
const { createApi } = require('../src/main/api.js');
const { makeSettings } = require('../src/main/settings.js');

const DIR = path.join(__dirname, 'fixtures', 'old');
const FILES = fs.readdirSync(DIR).filter((f) => f.endsWith('.rtlg')).sort();

// Everything the old version wrote is still there with the same value; a later version may only add to it.
function holds(now, then, at) {
  if (Array.isArray(then)) { assert.equal(now?.length, then.length, `${at}: how many`); then.forEach((x, i) => holds(now[i], x, `${at}[${i}]`)); }
  else if (then && typeof then === 'object') for (const k of Object.keys(then)) holds(now?.[k], then[k], `${at}.${k}`);
  else assert.equal(now, then, at);
}

test('there is a file from each version that could save books', () => {
  assert.deepEqual(FILES, ['v0.10', 'v0.11', 'v0.2', 'v0.3', 'v0.4', 'v0.5', 'v0.6', 'v0.7', 'v0.9'].map((v) => `${v}.rtlg`));
});

for (const name of FILES) {
  test(`books made by ${name.replace('.rtlg', '')} open, keep everything, can be changed and open again`, async () => {
    const { recoveryKey, data } = JSON.parse(fs.readFileSync(path.join(DIR, name.replace('.rtlg', '.json')), 'utf8'));
    const dir = tmp(), file = path.join(dir, name), ctx = makeSession();
    fs.copyFileSync(path.join(DIR, name), file);
    assert.deepEqual([...fs.readFileSync(file).subarray(0, 5)], [...Buffer.from('RTAB'), 2], 'the locked file format');
    const api = createApi({ session: ctx.session, settings: makeSettings({ dir }), dialogs: { saveNew: async () => null, open: async () => file, saveText: async () => true }, money, L, vault, locale: 'en-US', version: '0.0.0' });
    const call = (n, a) => api.call(n, a);
    const unlock = async (secret) => { const { token } = await call('dialog.open'); await call('file.choose', { token }); await call('file.open', secret); return JSON.parse(ctx.session.ledger.toBytes().toString('utf8')); };
    const { version, ...then } = data;

    const opened = await unlock({ passphrase: PASS });
    assert.equal(opened.version, L.VERSION); assert.ok(opened.version >= version);
    holds(opened, then, 'books');

    const lg = (await call('books.get')).ledgers[0].id;
    await call('account.add', { ledgerId: lg, name: 'Added today', type: 'savings', openedOn: '2026-12-24' });
    await call('file.lock');
    const again = await unlock({ recoveryKey });
    assert.equal(again.accounts.length, data.accounts.length + 1);
    holds(again.accounts.slice(0, data.accounts.length), then.accounts, 'accounts after saving');
    holds(again.transactions.slice(0, data.transactions.length), then.transactions, 'transactions after saving');
    await call('file.lock');
  });
}
