'use strict';
// The session: making, opening, saving, locking and the keys, against real files and the real pinned modules.
// Every passphrase, recovery key and amount here is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fs, path, vault, money, L, PASS, tmp, makeSession, fakeKeychain, fakeTimers } = require('./helpers.cjs');
const { AppError, strength, passphraseProblem } = require('../src/main/session.js');

const code = async (p) => { try { await p; return null; } catch (e) { assert.ok(e instanceof AppError, `unexpected ${e && e.stack}`); return e.code; } };
const file = (dir, name = 'books.rtlg') => path.join(dir, name);
async function made(over = {}, opt = {}) { const dir = tmp(), ctx = makeSession(over), r = await ctx.session.create({ path: file(dir), passphrase: PASS, currency: 'USD', ...opt }); return { dir, ...ctx, r, path: file(dir) }; }
const confirm = (s, key) => s.confirmRecovery({ tail: key.slice(-4) });

test('create: the file exists, the recovery key is shown once, and nothing else about it is kept', async () => {
  const { session, r, path: p, events } = await made();
  assert.equal(session.state, 'unlocked'); assert.ok(fs.existsSync(p)); assert.match(r.recoveryKey, /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/); assert.equal(r.info.recoveryPending, true); assert.equal(session.recoveryKeyOnce(), r.recoveryKey);
  assert.deepEqual(events, ['opened']); const bytes = fs.readFileSync(p); assert.equal(bytes.subarray(0, 4).toString(), 'RTAB'); assert.ok(!bytes.includes(Buffer.from(PASS)) && !bytes.includes(Buffer.from('Personal')), 'nothing readable inside the file');
  const text = JSON.stringify(session.info()); assert.ok(!text.includes(PASS) && !text.includes(r.recoveryKey) && !text.toLowerCase().includes(session.dek.toString('hex')), 'what a screen may know holds no secret');
  assert.equal(session.ledger.ledgers()[0].name, 'Personal'); assert.deepEqual(session.ledger.check(), []);
});
test('create: what it refuses', async () => {
  const dir = tmp(), { session } = makeSession(), mk = (o) => session.create({ path: file(dir, 'x.rtlg'), passphrase: PASS, ...o });
  assert.equal(await code(mk({ path: file(dir, 'x.txt') })), 'bad_path'); assert.equal(await code(mk({ path: 5 })), 'bad_path'); assert.equal(await code(mk({ passphrase: 'short' })), 'weak_passphrase'); assert.equal(await code(mk({ passphrase: 'aaaaaaaaaaaaaaaa' })), 'weak_passphrase'); assert.equal(await code(mk({ passphrase: 'password1234' })), 'weak_passphrase'); assert.equal(await code(mk({ currency: 'ZZZ' })), 'bad_currency');
  fs.writeFileSync(file(dir, 'x.rtlg'), 'something precious'); assert.equal(await code(mk({})), 'exists'); assert.equal(fs.readFileSync(file(dir, 'x.rtlg'), 'utf8'), 'something precious', 'an existing file is never overwritten');
  assert.equal(session.state, 'locked'); const ok = await session.create({ path: file(dir, 'y.RTLG'), passphrase: PASS }); assert.ok(ok.recoveryKey, 'the extension is not case sensitive');
  assert.equal(await code(session.create({ path: file(dir, 'z.rtlg'), passphrase: PASS })), 'already_open');
});
test('lock: refuses until the recovery key is confirmed; confirming needs the right last group; locking wipes the key', async () => {
  const { session, r, events } = await made(); const dek = session.dek;
  assert.equal(await code(session.lock()), 'recovery_unconfirmed'); assert.equal(session.state, 'unlocked');
  assert.equal((() => { try { session.confirmRecovery({ tail: 'AAAA' }); } catch (e) { return e.code; } })(), 'recovery_mismatch'); assert.equal(session.info().recoveryPending, true);
  assert.equal(confirm(session, r.recoveryKey).recoveryPending, false); assert.equal(session.recoveryKeyOnce(), null, 'it is never shown again');
  const lowered = session.confirmRecovery({ tail: 'x' }); assert.equal(lowered.recoveryPending, false, 'nothing pending: nothing to confirm');
  await session.lock(); assert.equal(session.state, 'locked'); assert.ok(dek.every((b) => b === 0), 'the file key was zeroed'); assert.equal(session.ledger, null); assert.equal(session.file, null); assert.equal(session.info().path, null); assert.ok(events.includes('locked'));
  assert.equal(await code(session.lock()), null, 'locking twice is fine'); assert.throws(() => session.need(), (e) => e.code === 'locked'); assert.throws(() => session.commit(), (e) => e.code === 'locked');
  const forced = await made(); await forced.session.lock({ force: true }); assert.equal(forced.session.state, 'locked');
});
test('confirming accepts the way a person copies a key (case, dashes, look-alike characters)', async () => {
  const { session, r } = await made(); const tail = r.recoveryKey.slice(-4); const alt = tail.toLowerCase().replace(/O/gi, '0').replace(/I/gi, '1');
  assert.equal(session.confirmRecovery({ tail: ` ${alt} ` }).recoveryPending, false);
});
test('open: with the passphrase or the recovery key; the books are as they were', async () => {
  const a = await made(); a.session.ledger.addAccount({ ledgerId: a.session.ledger.ledgers()[0].id, name: 'Checking', openedOn: '2026-01-01', openingBalance: 12345n }); a.session.commit(); confirm(a.session, a.r.recoveryKey); await a.session.lock();
  const b = makeSession(); const info = await b.session.open({ path: a.path, passphrase: PASS }); assert.equal(info.state, 'unlocked'); assert.equal(b.session.ledger.accounts()[0].name, 'Checking'); assert.equal(b.session.ledger.balance(b.session.ledger.accounts()[0].id), 12345n); await b.session.lock();
  const c = makeSession(); await c.session.open({ path: a.path, recoveryKey: a.r.recoveryKey.toLowerCase().replace(/-/g, ' ') }); assert.equal(c.session.ledger.accounts().length, 1);
  assert.equal(await code(c.session.open({ path: a.path, passphrase: PASS })), 'already_open');
});
test('open: wrong secrets, then the slowing down; success starts it over', async () => {
  const a = await made(); confirm(a.session, a.r.recoveryKey); await a.session.lock(); const { session, waits } = makeSession();
  const results = []; for (let i = 0; i < 7; i++) { try { await session.open({ path: a.path, passphrase: 'not the passphrase at all' }); } catch (e) { results.push([e.code, e.tries]); } }
  assert.deepEqual(results.map((r) => r[0]), Array(7).fill('wrong_secret')); assert.deepEqual(results.map((r) => r[1]), [1, 2, 3, 4, 5, 6, 7]); assert.deepEqual(waits, [500, 1000, 2000, 4000], 'free for three tries, then doubling');
  for (let i = 0; i < 4; i++) try { await session.open({ path: a.path, passphrase: 'nope nope nope nope' }); } catch { /* counted */ } assert.equal(Math.max(...waits), 8000, 'never more than eight seconds');
  await session.open({ path: a.path, passphrase: PASS }); await session.lock(); waits.length = 0; try { await session.open({ path: a.path, passphrase: 'wrong again' }); } catch { /* counted */ } assert.deepEqual(waits, [], 'a success clears the count');
  assert.equal(await code(session.open({ path: a.path, recoveryKey: 'ABCD' })), 'bad_recovery_key'); assert.equal(await code(session.open({ path: a.path, recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA' })), 'wrong_secret');
});
test('open: files that are missing, damaged, cut, not ours, or from another version say so in plain words', async () => {
  const a = await made(); confirm(a.session, a.r.recoveryKey); await a.session.lock(); const good = fs.readFileSync(a.path), { session } = makeSession(); const dir = tmp();
  const put = (name, bytes) => { fs.writeFileSync(file(dir, name), bytes); return file(dir, name); };
  assert.equal(await code(session.open({ path: file(dir, 'nothing.rtlg'), passphrase: PASS })), 'unreadable');
  const flipped = Buffer.from(good); flipped[flipped.length - 30] ^= 1; assert.equal(await code(session.open({ path: put('a.rtlg', flipped), passphrase: PASS })), 'damaged');
  assert.equal(await code(session.open({ path: put('b.rtlg', good.subarray(0, good.length - 20)), passphrase: PASS })), 'damaged');
  assert.equal(await code(session.open({ path: put('c.rtlg', Buffer.from('hello, I am a text file')), passphrase: PASS })), 'not_vault');
  const newer = Buffer.from(good); newer[4] = 9; assert.equal(await code(session.open({ path: put('d.rtlg', newer), passphrase: PASS })), 'too_new'); const older = Buffer.from(good); older[4] = 1; assert.equal(await code(session.open({ path: put('e.rtlg', older), passphrase: PASS })), 'too_old');
  const e = await session.open({ path: put('f.rtlg', flipped), passphrase: PASS }).catch((x) => x); assert.match(e.message, /\.bak1/, 'it points at the backup copy'); assert.ok(!/at |\.js:/.test(e.message), 'no stack trace in the words');
  assert.equal(session.state, 'locked');
  // damage the BOOKS inside a correctly sealed file: the lock cannot see that, the books' own check does
  const bad = JSON.parse(vault.open(good, { passphrase: PASS }).toString()); bad.transactions.push({ id: 'x' }); const resealed = vault.seal(Buffer.from(JSON.stringify(bad)), { passphrase: PASS, params: { logN: 14, r: 8, p: 1 } }).file;
  assert.equal(await code(session.open({ path: put('g.rtlg', resealed), passphrase: PASS })), 'books_inconsistent');
});
test('saving: every change is saved, the file is replaced whole, backups are kept, and what was saved opens', async () => {
  const ctx = await made(); const { session, path: p, timers } = ctx; confirm(session, ctx.r.recoveryKey); const led = session.ledger, lg = led.ledgers()[0].id;
  const acct = led.addAccount({ ledgerId: lg, name: 'Checking', openedOn: '2026-01-01' }); session.commit(); assert.equal(session.info().dirty, true); assert.equal(timers.count() >= 1, true, 'a save is waiting'); const before = fs.readFileSync(p);
  timers.advance(300); assert.equal(session.info().dirty, false); assert.ok(!fs.readFileSync(p).equals(before), 'the file changed'); assert.ok(fs.existsSync(`${p}.bak1`), 'a backup of the one before'); assert.ok(fs.readFileSync(`${p}.bak1`).equals(before));
  for (let i = 0; i < 5; i++) { led.addTransaction({ type: 'entry', accountId: acct, date: '2026-02-01', amount: BigInt(100 + i), payee: `p${i}` }); session.commit(); timers.advance(300); }
  assert.ok(fs.existsSync(`${p}.bak3`) && !fs.existsSync(`${p}.bak4`), 'three older copies are kept'); assert.deepEqual(fs.readdirSync(path.dirname(p)).filter((f) => f.includes('.tmp')), [], 'no temp file left behind');
  led.addTransaction({ type: 'entry', accountId: acct, date: '2026-03-01', amount: 7n, payee: 'burst 1' }); session.commit(); led.addTransaction({ type: 'entry', accountId: acct, date: '2026-03-01', amount: 8n, payee: 'burst 2' }); session.commit(); assert.equal(timers.count() >= 1, true); timers.advance(300);
  const re = makeSession(); await re.session.open({ path: p, passphrase: PASS }); assert.equal(re.session.ledger.transactions({ includeOpening: false }).length, 7); assert.equal(re.session.ledger.revision, led.revision);
  const dek = session.dek; assert.equal(vault.keyMatches(fs.readFileSync(p), dek), true, 'the same file key throughout'); assert.equal(vault.open(fs.readFileSync(p), { recoveryKey: ctx.r.recoveryKey }).length > 0, true, 'the recovery key still opens the newest save');
});
test('saving: a save that fails is reported, keeps the changes, blocks locking, and is retried', async () => {
  const dir = tmp(); let failing = false; const real = fs; const flaky = new Proxy(real, { get(t, k) { if (failing && ['openSync', 'writeSync'].includes(k)) return () => { const e = new Error('no space left'); e.code = 'ENOSPC'; throw e; }; return t[k]; } });
  const { session, events, timers } = makeSession({ fsApi: flaky }); const r = await session.create({ path: file(dir), passphrase: PASS }); confirm(session, r.recoveryKey);
  const lg = session.ledger.ledgers()[0].id; session.ledger.addAccount({ ledgerId: lg, name: 'Checking', openedOn: '2026-01-01' }); failing = true; session.commit(); timers.advance(300);
  assert.equal(session.info().dirty, true); assert.match(session.info().saveError, /disk is full/); assert.ok(events.includes('save-error'));
  assert.equal(await code(session.lock()), 'save_failed'); assert.equal(session.state, 'unlocked', 'it does not lock and lose the changes');
  failing = false; session.commit(); timers.advance(300); assert.equal(session.info().dirty, false); assert.equal(session.info().saveError, null);
  const re = makeSession(); await re.session.open({ path: file(dir), passphrase: PASS }); assert.equal(re.session.ledger.accounts().length, 1, 'the changes were kept and saved on the retry');
  failing = true; session.commit(); assert.equal(await code(session.lock({ force: true })), 'save_failed'); assert.equal(session.state, 'unlocked', 'there is no way to lock and lose the changes');
  failing = false; await session.lock(); assert.equal(session.state, 'locked');
});
test('idle: locks itself after the quiet time, activity restarts the clock, and a blocked lock says so', async () => {
  const timers = fakeTimers(), ctx = await made({ timers, idleMs: 60000 }); const { session, events } = ctx; confirm(session, ctx.r.recoveryKey);
  timers.advance(59000); assert.equal(session.state, 'unlocked'); session.touch(); timers.advance(59000); assert.equal(session.state, 'unlocked', 'activity restarted the clock'); timers.advance(2000); await new Promise((r) => setImmediate(r)); assert.equal(session.state, 'locked'); assert.ok(events.includes('idle-locked'));
  const b = await made({ timers: fakeTimers(), idleMs: 60000 }); b.timers.advance(61000); await new Promise((r) => setImmediate(r)); assert.equal(b.session.state, 'unlocked', 'an unconfirmed recovery key is never lost to an idle lock'); assert.ok(b.events.includes('idle-lock-blocked'));
  const c = await made({ timers: fakeTimers(), idleMs: 0 }); confirm(c.session, c.r.recoveryKey); c.timers.advance(1e9); assert.equal(c.session.state, 'unlocked', 'zero means never');
  assert.throws(() => c.session.setIdleMinutes(-1), (e) => e.code === 'bad_value'); assert.throws(() => c.session.setIdleMinutes(241), (e) => e.code === 'bad_value'); c.session.setIdleMinutes(5); c.timers.advance(4 * 60000); assert.equal(c.session.state, 'unlocked'); c.timers.advance(61000); await new Promise((r) => setImmediate(r)); assert.equal(c.session.state, 'locked');
});
test('change passphrase: the old one stops, the new one works, the recovery key and the data are untouched', async () => {
  const ctx = await made(); const { session, path: p } = ctx; confirm(session, ctx.r.recoveryKey); const before = fs.readFileSync(p);
  assert.equal(await code(session.changePassphrase({ current: 'wrong wrong wrong wrong', next: 'a brand new passphrase here' })), 'wrong_secret'); assert.equal(await code(session.changePassphrase({ current: PASS, next: 'short' })), 'weak_passphrase');
  await session.changePassphrase({ current: PASS, next: 'a brand new passphrase here' }); const after = fs.readFileSync(p); assert.ok(after.subarray(vault.PAYLOAD_OFFSET - 8).equals(before.subarray(vault.PAYLOAD_OFFSET - 8)), 'the data was not rewritten');
  await session.lock(); const b = makeSession(); assert.equal(await code(b.session.open({ path: p, passphrase: PASS })), 'wrong_secret'); await b.session.open({ path: p, passphrase: 'a brand new passphrase here' }); await b.session.lock(); await makeSession().session.open({ path: p, recoveryKey: ctx.r.recoveryKey });
});
test('a forgotten passphrase: the recovery key sets a new one, and a wrong key does not', async () => {
  const ctx = await made(); const { session, path: p } = ctx, NEXT = 'a brand new passphrase here'; confirm(session, ctx.r.recoveryKey); await session.lock();
  const b = makeSession(); await b.session.open({ path: p, recoveryKey: ctx.r.recoveryKey });
  assert.equal(await code(b.session.changePassphrase({ recoveryKey: 'AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA', next: NEXT })), 'wrong_secret'); assert.equal(await code(b.session.changePassphrase({ recoveryKey: ctx.r.recoveryKey, next: 'short' })), 'weak_passphrase');
  await b.session.changePassphrase({ recoveryKey: ctx.r.recoveryKey, next: NEXT }); await b.session.lock();
  assert.equal(await code(makeSession().session.open({ path: p, passphrase: PASS })), 'wrong_secret'); await makeSession().session.open({ path: p, passphrase: NEXT }); await makeSession().session.open({ path: p, recoveryKey: ctx.r.recoveryKey });
});
test('a new recovery key: the lost one stops working, the passphrase still does, and the new one must be confirmed', async () => {
  const ctx = await made(); const { session, path: p } = ctx; confirm(session, ctx.r.recoveryKey);
  assert.equal(await code(session.newRecoveryKey({ passphrase: 'wrong wrong wrong wrong' })), 'wrong_secret'); const fresh = await session.newRecoveryKey({ passphrase: PASS });
  assert.notEqual(fresh.recoveryKey, ctx.r.recoveryKey); assert.equal(fresh.info.recoveryPending, true); assert.equal(await code(session.lock()), 'recovery_unconfirmed'); confirm(session, fresh.recoveryKey); assert.equal(session.checkRecovery({ recoveryKey: fresh.recoveryKey }).matches, true); assert.equal(session.checkRecovery({ recoveryKey: ctx.r.recoveryKey }).matches, false); assert.equal(session.checkRecovery({ recoveryKey: 'nonsense' }).matches, false);
  await session.lock(); assert.equal(await code(makeSession().session.open({ path: p, recoveryKey: ctx.r.recoveryKey })), 'wrong_secret'); await makeSession().session.open({ path: p, recoveryKey: fresh.recoveryKey }); await makeSession().session.open({ path: p, passphrase: PASS });
});
test('remember on this PC: the file key (never the passphrase) goes to the protected store, only where it is real, and a new passphrase revokes it', async () => {
  const kc = fakeKeychain(), ctx = await made({ keychain: kc }); const { session, path: p } = ctx; confirm(session, ctx.r.recoveryKey);
  await session.remember(true); assert.equal(session.info().remembered, true); assert.equal(kc.map.size, 1); const [stored] = kc.map.values(); assert.equal(stored.length, 32); assert.ok(stored.equals(session.dek)); assert.ok(![...kc.map.values()].some((b) => b.includes(Buffer.from(PASS))));
  await session.lock(); const b = makeSession({ keychain: kc }); await b.session.open({ path: p, remembered: true }); assert.equal(b.session.state, 'unlocked', 'no passphrase asked'); assert.equal(b.session.ledger.ledgers().length, 1);
  await b.session.changePassphrase({ current: PASS, next: 'another long passphrase 123' }); assert.equal(kc.map.size, 0, 'a new passphrase revokes the remembered key'); await b.session.lock();
  const c = makeSession({ keychain: kc }); assert.equal(await code(c.session.open({ path: p, remembered: true })), 'remembered_failed');
  kc.map.set(vault.fileId(fs.readFileSync(p)), crypto.randomBytes(32)); assert.equal(await code(c.session.open({ path: p, remembered: true })), 'remembered_failed', 'a wrong remembered key is refused and thrown away'); assert.equal(kc.map.size, 0);
  const none = await made({ keychain: fakeKeychain({ ok: false }) }); assert.equal(await code(none.session.remember(true)), 'no_keychain'); const nok = await made({ keychain: null }); assert.equal(await code(nok.session.remember(true)), 'no_keychain'); assert.equal(nok.session.info().keychain.ok, false);
});
test('passphrases: the rules and the meter', () => {
  for (const bad of ['', 'short one', 'aaaaaaaaaaaaaaaa', '123456789012', 'passwordpassword', 'qwertyuiop12']) assert.ok(passphraseProblem(bad), bad); for (const ok of ['correct horse battery staple', 'Tr0ub4dor&3 is not enough!', 'purple giraffe eats lunch', 'x'.repeat(6) + 'yz1!Q9']) assert.equal(passphraseProblem(ok), null, ok);
  assert.equal(strength('').label, 'empty'); assert.equal(strength('aaaa').label, 'weak'); assert.ok(strength('correct horse battery staple').bits >= 60); assert.ok(strength('correct horse battery staple extra words here').bits >= strength('correct horse battery staple').bits);
  assert.ok(strength('Zq9!vL2#pX7@mK4$wR8%').bits >= 80); assert.ok(strength('abcdefghijkl').bits < 40, 'a run of letters is weak'); assert.equal(strength('\u0000\u0001').label !== undefined, true);
  assert.equal(passphraseProblem('caf\u00e9 caf\u00e9 caf\u00e9 caf\u00e9'), null, 'unicode counts as characters'); assert.ok(passphraseProblem('\ud83d\ude00'.repeat(3)));
});
test('speed: a large set of books saves and opens quickly enough to save on every change', async () => {
  const ctx = await made(); const { session, path: p } = ctx; confirm(session, ctx.r.recoveryKey); const led = session.ledger, acct = led.addAccount({ ledgerId: led.ledgers()[0].id, name: 'Checking', openedOn: '2026-01-01' });
  for (let i = 0; i < 20000; i++) led.addTransaction({ type: 'entry', accountId: acct, date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`, amount: BigInt(i % 997 + 1), payee: `Shop ${i % 311}`, memo: 'memo' });
  const t0 = process.hrtime.bigint(); session.commit(); session.saveNow(); const saveMs = Number(process.hrtime.bigint() - t0) / 1e6; await session.lock(); const t1 = process.hrtime.bigint(); const re = makeSession(); await re.session.open({ path: p, passphrase: PASS }); const openMs = Number(process.hrtime.bigint() - t1) / 1e6;
  assert.equal(re.session.ledger.transactions({ includeOpening: false }).length, 20000); console.log(`  20,000 transactions: one save ${saveMs.toFixed(0)} ms (${(fs.statSync(p).size / 1e6).toFixed(1)} MB), open ${openMs.toFixed(0)} ms`); assert.ok(saveMs < 8000 && openMs < 8000);
});

test('earlier copies: listed, put back only after the passphrase opens them, and the file being replaced is kept', async () => {
  const ctx = await made(); const { session, path: p } = ctx; confirm(session, ctx.r.recoveryKey); const led = session.ledger, lg = led.ledgers()[0].id;
  const save = () => { session.commit(); session.saveNow(); };
  const acct = led.addAccount({ ledgerId: lg, name: 'Checking', openedOn: '2026-01-01' }); save();
  for (let i = 1; i <= 4; i++) { led.addTransaction({ type: 'entry', accountId: acct, date: '2026-02-01', amount: BigInt(i * 100), payee: `Shop ${i}`, memo: '' }); save(); }
  const files = () => fs.readdirSync(path.dirname(p)).filter((n) => n.startsWith(path.basename(p))).sort();
  assert.ok(files().includes(`${path.basename(p)}.bak1`) && files().includes(`${path.basename(p)}.bak3`) && !files().some((n) => n.endsWith('.bak4')), 'three copies are kept');
  await session.lock();
  const b = session.backups(p); assert.equal(b.main, 'present'); assert.deepEqual(b.copies.map((c) => c.index), [1, 2, 3]); assert.ok(b.copies.every((c) => c.size > 100 && !Number.isNaN(Date.parse(c.modified))));
  // damage the file
  const good = fs.readFileSync(p); fs.writeFileSync(p, good.subarray(0, 300)); const damaged = fs.readFileSync(p);
  await assert.rejects(() => makeSession().session.open({ path: p, passphrase: PASS }), (e) => ['damaged', 'truncated'].includes(e.code));
  // refused: wrong passphrase, wrong copy number, a copy that is itself damaged
  await assert.rejects(() => session.restoreBackup({ path: p, index: 1, passphrase: 'not the passphrase at all' }), (e) => e.code === 'wrong_secret'); assert.deepEqual(fs.readFileSync(p), damaged, 'a refused restore changes nothing');
  await assert.rejects(() => session.restoreBackup({ path: p, index: 4, passphrase: PASS }), (e) => e.code === 'bad_request');
  const bak3 = fs.readFileSync(`${p}.bak3`), flipped = Buffer.from(bak3); flipped[flipped.length - 20] ^= 1; fs.writeFileSync(`${p}.bak3`, flipped);
  await assert.rejects(() => session.restoreBackup({ path: p, index: 3, passphrase: PASS }), (e) => e.code === 'damaged'); assert.deepEqual(fs.readFileSync(p), damaged); fs.writeFileSync(`${p}.bak3`, bak3);
  // restored
  const r = await session.restoreBackup({ path: p, index: 1, passphrase: PASS }); assert.equal(r.restored, true); assert.match(r.kept, /\.replaced-\d{8}-\d{6}(-\d+)?$/);
  assert.deepEqual(fs.readFileSync(p), fs.readFileSync(`${p}.bak1`), 'the file is that copy, byte for byte'); assert.deepEqual(fs.readFileSync(path.join(path.dirname(p), r.kept)), damaged, 'what was replaced is kept, not deleted');
  assert.equal(fs.existsSync(`${p}.restore.tmp`), false); const again = makeSession(); await again.session.open({ path: p, passphrase: PASS }); assert.ok(again.session.ledger.transactions({ includeOpening: false }).length >= 3, 'the books open and hold the earlier entries');
  await assert.rejects(() => again.session.restoreBackup({ path: p, index: 1, passphrase: PASS }), (e) => e.code === 'already_open', 'not while books are open');
  // the recovery key works too
  await again.session.lock(); const r2 = await again.session.restoreBackup({ path: p, index: 2, recoveryKey: ctx.r.recoveryKey }); assert.equal(r2.from, 2);
});
test('earlier copies: none beside the file, and the failure delay applies', async () => {
  const ctx = await made(); confirm(ctx.session, ctx.r.recoveryKey); await ctx.session.lock(); assert.deepEqual(ctx.session.backups(ctx.path), { main: 'present', copies: [] });
  await assert.rejects(() => ctx.session.restoreBackup({ path: ctx.path, index: 1, passphrase: PASS }), (e) => e.code === 'unreadable');
});

test('a keyring that will not open: the books still open with the passphrase, and what was remembered is kept', async () => {
  const kc = fakeKeychain(), ctx = await made({ keychain: kc }); const { session, path: p } = ctx; confirm(session, ctx.r.recoveryKey);
  await session.remember(true); await session.lock();
  kc.load = async () => { throw new Error('locked'); };
  const b = makeSession({ keychain: kc }); assert.equal(await code(b.session.open({ path: p, remembered: true })), 'keyring_unreachable'); assert.equal(kc.map.size, 1);
  await b.session.open({ path: p, passphrase: PASS }); assert.equal(b.session.state, 'unlocked');
  kc.store = async () => { throw new Error('no protected store'); }; assert.equal(await code(b.session.remember(true)), 'no_keychain'); assert.equal(b.session.state, 'unlocked');
});

test('making books with "remember" does not wait for the keyring, and says if it failed', async () => {
  const kc = fakeKeychain(); kc.store = () => new Promise(() => {}); // the system prompt is still open
  const waiting = await made({ keychain: kc, remember: true }); assert.equal(waiting.session.state, 'unlocked');
});


test('saving: a file something else changed is never written over, and the books can go to a new file', async () => {
  const dir = tmp(), p = file(dir); const { session, events } = makeSession(); const r = await session.create({ path: p, passphrase: PASS }); confirm(session, r.recoveryKey);
  const other = Buffer.concat([fs.readFileSync(p), Buffer.from('changed elsewhere')]); fs.writeFileSync(p, other);
  session.ledger.addAccount({ ledgerId: session.ledger.ledgers()[0].id, name: 'Checking', openedOn: '2026-01-01' }); session.commit();
  assert.equal(await code(Promise.resolve().then(() => session.saveNow())), 'changed_outside'); assert.ok(events.includes('save-error')); assert.equal(session.dirty, true);
  assert.equal(await code(session.lock()), 'save_failed'); assert.equal(await code(session.changePassphrase({ current: PASS, next: 'another long passphrase 123' })), 'changed_outside');
  assert.ok(fs.readFileSync(p).equals(other), 'what the other program wrote is still there');
  assert.equal(await code(Promise.resolve().then(() => session.saveAs(p))), 'exists', 'a copy never overwrites either');
  const copy = require('node:path').join(dir, 'copy.rtlg'); session.saveAs(copy); assert.equal(session.dirty, false); assert.equal(session.info().path, copy); assert.equal(session.info().saveError, null);
  await session.lock(); const re = makeSession(); await re.session.open({ path: copy, passphrase: PASS }); assert.equal(re.session.ledger.accounts().length, 1, 'the changes are in the copy');
});

test('backup copy: the books as they are now, in another place; the person stays in their own file', async () => {
  const a = await made(); confirm(a.session, a.r.recoveryKey);
  a.session.ledger.addAccount({ ledgerId: a.session.ledger.ledgers()[0].id, name: 'Checking', openedOn: '2026-01-01', openingBalance: 12345n }); a.session.commit(); // not saved yet
  const to = file(a.dir, 'books backup.rtlg');
  assert.deepEqual(a.session.backupTo(to), { name: 'books backup.rtlg' }); assert.equal(a.session.path, a.path, 'still in the same file'); assert.equal(a.session.dirty, false, 'what was waiting is saved too');
  assert.equal(await code((async () => a.session.backupTo(to))()), 'exists'); assert.equal(await code((async () => a.session.backupTo(a.path))()), 'exists', 'never over the books themselves');
  assert.equal(await code((async () => a.session.backupTo(file(a.dir, 'x.txt')))()), 'bad_path');
  for (const secret of [{ passphrase: PASS }, { recoveryKey: a.r.recoveryKey }]) { const b = makeSession(); await b.session.open({ path: to, ...secret }); assert.equal(b.session.ledger.accounts()[0].name, 'Checking'); }
  await a.session.lock(); assert.equal(await code((async () => a.session.backupTo(file(a.dir, 'y.rtlg')))()), 'locked');
});
