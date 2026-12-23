'use strict';
// The keychain wrapper, the settings file and the pinned-module hashes. Fake protected store; nothing real is stored.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fs, path, tmp } = require('./helpers.cjs');
const { makeKeychain } = require('../src/main/keychain.js');
const { makeSettings, clean, MAX_RECENT } = require('../src/main/settings.js');

const fakeStore = (o = {}) => ({ isEncryptionAvailable: () => o.available !== false, getSelectedStorageBackend: () => o.backend || 'gnome_libsecret', encryptString: (s) => Buffer.from(s, 'utf8').map((b) => b ^ 0x5a), decryptString: (b) => Buffer.from(b).map((x) => x ^ 0x5a).toString('utf8') });
const ID = 'a'.repeat(32);

test('keychain: only a real protected store is offered; the key round-trips; bad ids and bad data are refused', () => {
  const dir = tmp(), key = crypto.randomBytes(32), k = makeKeychain({ safeStorage: fakeStore(), dir, platform: 'win32' });
  assert.deepEqual(k.status(), { ok: true, reason: '' }); assert.equal(k.has(ID), false); k.store(ID, key); assert.equal(k.has(ID), true); assert.ok(k.load(ID).equals(key)); assert.ok(!fs.readFileSync(path.join(dir, 'remembered.json'), 'utf8').includes(key.toString('base64')), 'the file does not hold the key in the clear');
  k.remove(ID); assert.equal(k.has(ID), false); assert.equal(k.load(ID), null);
  for (const bad of ['', 'xyz', 'A'.repeat(32), '../../x', 5, null]) { assert.equal(k.has(bad), false); assert.equal(k.load(bad), null); assert.throws(() => k.store(bad, key)); } assert.throws(() => k.store(ID, Buffer.alloc(5))); assert.throws(() => k.store(ID, 'not a buffer'));
  fs.writeFileSync(path.join(dir, 'remembered.json'), '{ not json'); assert.equal(k.has(ID), false); k.status(); fs.writeFileSync(path.join(dir, 'remembered.json'), JSON.stringify({ [ID]: 'garbage' })); assert.equal(k.load(ID), null, 'unreadable data is not a key');
  const linux = makeKeychain({ safeStorage: fakeStore({ backend: 'basic_text' }), dir: tmp(), platform: 'linux' }); assert.equal(linux.status().ok, false); assert.match(linux.status().reason, /no keyring/); assert.throws(() => linux.store(ID, key), /no protected store/);
  assert.equal(makeKeychain({ safeStorage: fakeStore({ backend: 'kwallet6' }), dir: tmp(), platform: 'linux' }).status().ok, true); assert.equal(makeKeychain({ safeStorage: fakeStore({ available: false }), dir: tmp() }).status().ok, false); assert.equal(makeKeychain({ safeStorage: null, dir: tmp() }).status().ok, false);
  assert.equal(makeKeychain({ safeStorage: { isEncryptionAvailable() { throw new Error('boom'); } }, dir: tmp() }).status().ok, false, 'a store that throws is not trusted');
});
test('settings: defaults, checked values, recent files, and an odd file never trusted', () => {
  const dir = tmp(), s = makeSettings({ dir }); assert.deepEqual(s.get().recent, []); assert.equal(s.get().idleMinutes, 10); assert.equal(s.get().noticeAccepted, false); assert.equal(s.get().choice.theme, 'dark');
  for (let i = 0; i < 12; i++) s.addRecent(`C:\\books\\file${i}.rtlg`); assert.equal(s.get().recent.length, MAX_RECENT); assert.equal(s.get().recent[0], 'C:\\books\\file11.rtlg'); s.addRecent('C:\\books\\file5.rtlg'); assert.equal(s.get().recent[0], 'C:\\books\\file5.rtlg'); assert.equal(new Set(s.get().recent).size, MAX_RECENT, 'no repeats'); s.removeRecent('C:\\books\\file5.rtlg'); assert.ok(!s.get().recent.includes('C:\\books\\file5.rtlg'));
  s.set({ idleMinutes: 30, choice: { theme: 'sepia', look: 'glass', crystal: true, font: 'inter' } }); const again = makeSettings({ dir }).get(); assert.deepEqual([again.idleMinutes, again.choice.theme, again.choice.look, again.choice.crystal, again.choice.font], [30, 'sepia', 'glass', true, 'inter'], 'saved and read back');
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
  assert.deepEqual(Object.keys(MODULES), ['recon-money', 'recon-vault', 'recon-ledger', 'recon-schedule']); assert.ok(Object.values(MODULES).every((m) => /^v\d+\.\d+\.\d+$/.test(m.tag)));
});
test('the shared theme is exactly the pinned tag (offline)', async () => {
  const { verify } = await import('../scripts/theme-sync.mjs'); assert.deepEqual(verify(path.join(__dirname, '..')), []);
});

test('the shared updater and update card are the copies recon-core v0.7.0 gave, unedited', async () => {
  const { verify, TAG } = await import('../scripts/core-sync.mjs'); assert.equal(TAG, 'v0.7.0'); assert.deepEqual(verify(path.join(__dirname, '..')), []);
});

test('the AppImage trim still fits the installed electron-builder, and takes only the unused libraries', () => {
  const { trim, DROP, HELPER } = require('../scripts/trim-appimage.cjs');
  assert.match(trim(require('node:fs').readFileSync(HELPER, 'utf8')), /scripts\/trim-appimage\.cjs/);
  for (const f of ['libappindicator3.so.1', 'libindicator3.so.7.0.0', 'libgconf-2.so.4']) assert.ok(DROP.test(f), f);
  for (const f of ['libnotify.so.4', 'libXss.so.1', 'libXtst.so.6']) assert.ok(!DROP.test(f), f);
});

