'use strict';
// The keychain wrapper, the settings file and the pinned-module hashes. Fake protected store; nothing real is stored.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fs, path, tmp } = require('./helpers.cjs');
const { makeKeychain } = require('../src/main/keychain.js');
const { makeSettings, clean, MAX_RECENT } = require('../src/main/settings.js');

// Like Electron's asynchronous safeStorage. `tag` is what the sealed bytes start with: "v10" means sealed with the fixed key.
const fakeStore = (o = {}) => {
  const flip = (b) => Buffer.from(b).map((x) => x ^ 0x5a), calls = [], store = {
    calls, getSelectedStorageBackend: () => o.backend || 'gnome_libsecret',
    isAsyncEncryptionAvailable: async () => { calls.push('available'); if (o.hang) return new Promise(() => {}); return o.available !== false; },
    encryptStringAsync: async (s) => { calls.push('encrypt'); return Buffer.concat([Buffer.from(o.tag || 'v11'), flip(Buffer.from(s, 'utf8'))]); },
    decryptStringAsync: async (b) => { calls.push('decrypt'); if (o.locked) throw new Error('temporarily unavailable'); return { result: flip(b.subarray(3)).toString('utf8'), shouldReEncrypt: false }; },
    isEncryptionAvailable() { throw new Error('the blocking call must never be made'); },
  };
  return store;
};
const ID = 'a'.repeat(32);

test('keychain: the key round-trips; bad ids and bad data are refused', async () => {
  const dir = tmp(), key = crypto.randomBytes(32), k = makeKeychain({ safeStorage: fakeStore(), dir, platform: 'win32' });
  assert.deepEqual(k.status(), { ok: true, reason: '' }); assert.equal(k.has(ID), false); await k.store(ID, key); assert.equal(k.has(ID), true); assert.ok((await k.load(ID)).equals(key)); assert.ok(!fs.readFileSync(path.join(dir, 'remembered.json'), 'utf8').includes(key.toString('base64')));
  k.remove(ID); assert.equal(k.has(ID), false); assert.equal(await k.load(ID), null);
  for (const bad of ['', 'xyz', 'A'.repeat(32), '../../x', 5, null]) { assert.equal(k.has(bad), false); assert.equal(await k.load(bad), null); await assert.rejects(k.store(bad, key)); }
  await assert.rejects(k.store(ID, Buffer.alloc(5))); await assert.rejects(k.store(ID, 'text'));
  fs.writeFileSync(path.join(dir, 'remembered.json'), '{ not json'); assert.equal(k.has(ID), false);
  const pending = k.store(ID, key); k.remove(ID); await pending; assert.equal(k.has(ID), false, 'forgotten while the store was still answering stays forgotten');
});

test('keychain: nothing touches the store until asked, and only a store that really protects is used', async () => {
  const key = crypto.randomBytes(32), at = (o, extra = {}) => { const store = fakeStore(o); return { store, k: makeKeychain({ safeStorage: store, dir: tmp(), platform: 'linux', ...extra }) }; };
  const good = at(); assert.equal(good.k.status().ok, true); good.k.has(ID); assert.equal(await good.k.load(ID), null); assert.deepEqual(good.store.calls, [], 'starting the app asks the keyring nothing');
  const basic = at({ backend: 'basic_text' }); assert.equal(basic.k.status().ok, false); assert.match(basic.k.status().reason, /no keyring/); await assert.rejects(basic.k.store(ID, key), /no protected store/);
  const fallback = at({ tag: 'v10' }); await assert.rejects(fallback.k.store(ID, key), /no protected store/); assert.equal(fallback.k.has(ID), false, 'a key sealed with the fixed key is never kept');
  const portal = at({ tag: 'v12', backend: 'kwallet6' }); await portal.k.store(ID, key); assert.equal(portal.k.has(ID), true);
  const silent = at({ hang: true }, { waitMs: 20 }); await assert.rejects(silent.k.store(ID, key), /did not answer/);
  const dir = tmp(); await makeKeychain({ safeStorage: fakeStore(), dir, platform: 'linux' }).store(ID, key);
  const locked = makeKeychain({ safeStorage: fakeStore({ locked: true }), dir, platform: 'linux' }); await assert.rejects(locked.load(ID)); assert.equal(locked.has(ID), true, 'a locked keyring does not lose what was remembered');
  assert.equal(makeKeychain({ safeStorage: null, dir: tmp() }).status().ok, false);
});
test('settings: defaults, checked values, recent files, and an odd file never trusted', () => {
  const dir = tmp(), s = makeSettings({ dir }); assert.deepEqual(s.get().recent, []); assert.equal(s.get().idleMinutes, 10); assert.equal(s.get().noticeAccepted, false); assert.equal(s.get().choice.theme, 'dark');
  for (let i = 0; i < 12; i++) s.addRecent(`C:\\books\\file${i}.rtlg`); assert.equal(s.get().recent.length, MAX_RECENT); assert.equal(s.get().recent[0], 'C:\\books\\file11.rtlg'); s.addRecent('C:\\books\\file5.rtlg'); assert.equal(s.get().recent[0], 'C:\\books\\file5.rtlg'); assert.equal(new Set(s.get().recent).size, MAX_RECENT, 'no repeats'); s.removeRecent('C:\\books\\file5.rtlg'); assert.ok(!s.get().recent.includes('C:\\books\\file5.rtlg'));
  s.set({ idleMinutes: 30, choice: { theme: 'sepia', mode: 'auto', look: 'glass', crystal: true, font: 'inter' } }); const again = makeSettings({ dir }).get(); assert.deepEqual([again.idleMinutes, again.choice.theme, again.choice.look, again.choice.crystal, again.choice.font], [30, 'sepia', 'glass', true, 'inter'], 'saved and read back');
  assert.deepEqual(s.set({ idleMinutes: 9999, choice: { theme: 'BAD NAME', crystal: 'yes' } }).idleMinutes, 30); assert.equal(s.get().choice.theme, 'sepia', 'a bad value is ignored and the old one stays'); assert.equal(s.get().choice.crystal, true);
  for (const junk of ['{ not json', '[]', 'null', '5', '{"recent": "x", "idleMinutes": "ten", "choice": 5}']) { fs.writeFileSync(path.join(dir, 'settings.json'), junk); const g = makeSettings({ dir }).get(); assert.deepEqual([g.recent, g.idleMinutes, g.choice.theme], [[], 10, 'dark'], junk); }
  const c = clean({ recent: ['a.txt', 'b.rtlg', 5, null, 'x'.repeat(2000) + '.rtlg', 'ok.RTLG'], choice: { font: 'user:fonts/evil' } }); assert.deepEqual(c.recent, ['b.rtlg', 'ok.RTLG'], 'only .rtlg paths of sensible length'); assert.equal(c.choice.font, 'theme', 'a font name cannot be a path');
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), [], 'no temp file left behind');
});
test('the shared modules in this app are exactly the pinned tags (offline check of every hash)', async () => {
  const { verify, MODULES } = await import('../scripts/module-sync.mjs'); assert.deepEqual(verify(), []);
  const copy = tmp(); fs.cpSync(path.join(__dirname, '..', 'src', 'main', 'modules'), path.join(copy, 'src', 'main', 'modules'), { recursive: true }); fs.copyFileSync(path.join(__dirname, '..', 'modules.lock'), path.join(copy, 'modules.lock')); assert.deepEqual(verify(copy), []);
  fs.appendFileSync(path.join(copy, 'src/main/modules/recon-vault/vault.js'), '\n// changed here'); assert.ok(verify(copy).some((p) => /was changed here/.test(p)), 'an edited copy is caught');
  fs.writeFileSync(path.join(copy, 'src/main/modules/recon-vault/extra.js'), 'x'); assert.ok(verify(copy).some((p) => /isn’t in modules.lock/.test(p)), 'an added file is caught'); fs.rmSync(path.join(copy, 'src/main/modules/recon-vault/extra.js'));
  fs.rmSync(path.join(copy, 'src/main/modules/recon-money/money.js')); assert.ok(verify(copy).some((p) => /is missing/.test(p)), 'a removed file is caught'); assert.ok(verify(tmp()).length > 0, 'no lock at all is a problem');
  assert.deepEqual(Object.keys(MODULES), ['recon-money', 'recon-vault', 'recon-ledger', 'recon-schedule', 'recon-rates', 'recon-import', 'recon-charts', 'recon-sheets']); assert.ok(Object.values(MODULES).every((m) => /^v\d+\.\d+\.\d+$/.test(m.tag)));
});
test('the shared theme is exactly the pinned tag (offline)', async () => {
  const { verify } = await import('../scripts/theme-sync.mjs'); assert.deepEqual(verify(path.join(__dirname, '..')), []);
});

test('the shared updater and update card are the copies recon-core v0.11.2 gave, unedited', async () => {
  const { verify, TAG } = await import('../scripts/core-sync.mjs'); assert.equal(TAG, 'v0.11.2'); assert.deepEqual(verify(path.join(__dirname, '..')), []);
});

test('the AppImage trim still fits the installed electron-builder, and takes only the unused libraries', () => {
  const { trim, DROP, HELPER } = require('../scripts/trim-appimage.cjs');
  assert.match(trim(require('node:fs').readFileSync(HELPER, 'utf8')), /scripts\/trim-appimage\.cjs/);
  for (const f of ['libappindicator3.so.1', 'libindicator3.so.7.0.0', 'libgconf-2.so.4']) assert.ok(DROP.test(f), f);
  for (const f of ['libnotify.so.4', 'libXss.so.1', 'libXtst.so.6']) assert.ok(!DROP.test(f), f);
});


test('every stylesheet a look needs is linked, in order', async () => {
  const { checkLinks } = await import('../src/renderer/shared/theme/look-check.js');
  assert.deepEqual(checkLinks(require('node:fs').readFileSync(require('node:path').join(__dirname, '../src/renderer/index.html'), 'utf8')), []);
});

test('the recovery key note replaces an earlier one, and never a books file', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { writeKeyNote } = require('../src/main/keynote.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rta-note-')), note = path.join(dir, 'key.txt'), books = path.join(dir, 'looks-like-a-note.txt');
  writeKeyNote(note, 'first'); writeKeyNote(note, 'second'); assert.equal(fs.readFileSync(note, 'utf8'), 'second');
  fs.writeFileSync(books, 'RTAB\x02locked'); assert.throws(() => writeKeyNote(books, 'third'), (e) => e.code === 'is_books'); assert.equal(fs.readFileSync(books, 'utf8'), 'RTAB\x02locked');
  assert.throws(() => writeKeyNote(dir, 'x'), 'a folder is refused');
});
