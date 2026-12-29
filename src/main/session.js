'use strict';
// The unlocked books, in the main process only. Nothing here knows about Electron or a screen, so it is tested without either.
//
// What it holds while unlocked: the file's bytes, the FILE KEY (so saving needs no passphrase), and the books (recon-ledger) in memory.
// The renderer never sees the key, the passphrase after it is checked, or the bytes: it asks for views of the books and sends changes.
//
// The rules:
//  - A file is only ever replaced by a whole new file that was read back and proven to open (recon-vault's saveAtomic), and the
//    last few copies are kept beside it (.bak1 to .bak3).
//  - Every change is saved shortly after it is made (a quarter of a second, so a burst of changes is one save). Locking and quitting
//    save first; if the save fails the app says why and stays open and unlocked. There is no way to close and lose changes: the
//    person fixes the problem or saves a copy somewhere else.
//  - A file that something else changed since it was read (a sync folder, another computer) is never written over.
//  - Wrong passphrases are slowed down: the first three tries are free, then each wait doubles up to eight seconds, per file.
//  - After a set time with no activity the books lock themselves. Locking zeroes the file key and drops the books.
//  - A new file's recovery key is shown once. The books stay locked-for-leaving until the person confirms they have it.
//  - Recovery questions (questions.js) are a third way in. After getting in by them or by the recovery key, a new passphrase can be
//    set without the old one, and the answers are asked to be made again.
//  - "Remember on this PC" keeps the FILE KEY (not the passphrase) in the operating system's own protected store, only where that
//    store is real; it is revoked when the passphrase changes.
//  - The first thing on a bad file is a plain sentence, never a stack trace.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

class AppError extends Error { constructor(code, message, extra) { super(message || code); this.name = 'AppError'; this.code = code; if (extra) Object.assign(this, extra); } }
const MIN_PASSPHRASE = 12, FILE_EXTENSION = '.rtlg', DEFAULT_IDLE_MS = 10 * 60 * 1000;
const UNDO_STEPS = 50, UNDO_BYTES = 64 * 1024 * 1024;

// A rough count of how hard a passphrase is to guess, for a meter. It is an estimate and says so: it cannot know a person's pet names.
function strength(passphrase) {
  const p = String(passphrase ?? '').normalize('NFKC'); if (!p) return { bits: 0, label: 'empty' };
  const pools = [[/[a-z]/, 26], [/[A-Z]/, 26], [/\d/, 10], [/[^A-Za-z0-9\s]/, 32], [/\s/, 1], [/[^\u0000-\u007f]/, 100]];
  const pool = pools.reduce((n, [re, size]) => n + (re.test(p) ? size : 0), 0) || 1, unique = new Set(p).size;
  let bits = Math.min(p.length, unique * 3) * Math.log2(pool);
  if (/^(.)\1+$/.test(p) || /^(?:0123|1234|abcd|qwer|asdf|pass|word)/i.test(p)) bits = Math.min(bits, 20);
  if (/\s/.test(p.trim()) && p.trim().split(/\s+/).length >= 4) bits = Math.max(bits, Math.min(p.trim().split(/\s+/).length * 11, 90)); // a few random words: about 11 bits each
  bits = Math.round(bits);
  return { bits, label: bits < 40 ? 'weak' : bits < 60 ? 'fair' : bits < 80 ? 'good' : 'strong' };
}
function passphraseProblem(passphrase) {
  const p = String(passphrase ?? '').normalize('NFKC');
  if ([...p].length < MIN_PASSPHRASE) return { code: 'weak_passphrase', message: `Use at least ${MIN_PASSPHRASE} characters. A few ordinary words in a row, with spaces, is easy to remember and hard to guess.` };
  if (new Set(p).size < 5) return { code: 'weak_passphrase', message: 'That has too few different characters. Try a few ordinary words.' };
  if (strength(p).bits < 40) return { code: 'weak_passphrase', message: 'That is too easy to guess. Try a few ordinary words in a row, with spaces.' };
  return null;
}
const normalizeRecoveryTail = (s) => String(s ?? '').toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');

class Session {
  constructor({ vault, L, money, schedule, fsApi = fs, keychain = null, questions = null, pick = (n) => crypto.randomInt(n), now = Date.now, wait = (ms) => new Promise((r) => setTimeout(r, ms)), timers = { set: setTimeout, clear: clearTimeout },
    params, onEvent = () => {}, idleMs = DEFAULT_IDLE_MS, saveDelayMs = 250 }) {
    Object.assign(this, { vault, L, money, schedule, fs: fsApi, keychain, questions, pick, now, wait, timers, params: params || vault.DEFAULT_PARAMS, onEvent, idleMs, saveDelayMs });
    this.state = 'locked'; this.path = null; this.file = null; this.dek = null; this.ledger = null; this.pendingRecovery = null;
    this.dirty = false; this.saveTimer = null; this.idleTimer = null; this.failures = new Map(); this.lastSaveError = null; this.lastSaved = null;
    this.before = null; this.steps = []; // for undo: the books as they were before each change, in memory only, gone on lock
    this.forgot = false; // got in by a recovery and no new passphrase yet: one may be set without the old
    this.proved = false; // the person showed who they are in a way that lets the questions be set without typing the passphrase again
    this.asking = new Map(); // per set of books: which pair is being asked, and which have been answered wrongly
  }

  // ---------- what a screen may know ----------
  info() {
    const unlocked = this.state === 'unlocked';
    return { state: this.state, path: unlocked ? this.path : null, fileName: unlocked ? path.basename(this.path) : null, revision: unlocked ? this.ledger.revision : null, dirty: this.dirty, saveError: this.lastSaveError,
      recoveryPending: Boolean(this.pendingRecovery), remembered: unlocked ? this.isRemembered() : false, idleMinutes: Math.round(this.idleMs / 60000), lastSaved: this.lastSaved,
      keychain: this.keychain ? this.keychain.status() : { ok: false, reason: 'No protected store on this computer.' },
      questions: unlocked && this.questions ? { ...this.questions.state(this.vault.fileId(this.file)), proved: this.proved } : null, forgot: unlocked && this.forgot };
  }
  need() { if (this.state !== 'unlocked') throw new AppError('locked', 'The books are locked.'); return this.ledger; }
  isRemembered() { try { return Boolean(this.keychain && this.keychain.has(this.vault.fileId(this.file))); } catch { return false; } }

  // ---------- making, opening, locking ----------
  async create({ path: target, passphrase, ledgerName = 'Personal', kind = 'personal', currency = 'USD', remember = false }) {
    if (this.state === 'unlocked') throw new AppError('already_open', 'Lock the books you have open first.');
    if (typeof target !== 'string' || !target.toLowerCase().endsWith(FILE_EXTENSION)) throw new AppError('bad_path', `The file name must end in ${FILE_EXTENSION}.`);
    if (this.fs.existsSync(target)) throw new AppError('exists', 'There is already a file there. Choose a new name; RT Abacus never overwrites.');
    const weak = passphraseProblem(passphrase); if (weak) throw new AppError(weak.code, weak.message);
    try { this.money.digits(currency); } catch { throw new AppError('bad_currency', `Not a currency: ${String(currency).slice(0, 10)}`); }
    const ledger = this.L.createLedger({ money: this.money, schedule: this.schedule }); ledger.addLedger({ name: ledgerName, kind, currency });
    const sealed = this.vault.seal(ledger.toBytes(), { passphrase, params: this.params }), dek = this.vault.unlock(sealed.file, { recoveryKey: sealed.recoveryKey }); // the recovery key opens it instantly: no second slow key
    try {
      this.vault.unlock(sealed.file, { passphrase }); // a file whose passphrase does not open it is never handed over
      this.vault.saveAtomic(target, sealed.file, { fs: this.fs, verify: (b) => { if (!this.vault.open(b, { recoveryKey: sealed.recoveryKey }).equals(ledger.toBytes())) throw new Error('the new file did not read back'); } });
    } catch (e) { dek.fill(0); throw this.friendly(e); }
    Object.assign(this, { state: 'unlocked', path: target, file: sealed.file, dek, ledger, pendingRecovery: sealed.recoveryKey, dirty: false, lastSaved: this.now() });
    this.forgetSteps(); this.before = ledger.toBytes(); this.forgot = false; this.proved = true;
    if (remember) this.remember(true).then(() => this.onEvent('remembered'), () => this.onEvent('remember-failed')); // the store may ask the person something: the books do not wait
    this.touch(); this.onEvent('opened'); return { recoveryKey: sealed.recoveryKey, info: this.info() };
  }

  async open({ path: target, passphrase, recoveryKey, remembered = false }) {
    if (this.state === 'unlocked') throw new AppError('already_open', 'Lock the books you have open first.');
    if (typeof target !== 'string') throw new AppError('bad_path', 'No file chosen.');
    const tries = this.failures.get(target) || 0;
    if (tries >= 3 && !remembered) await this.wait(Math.min(500 * 2 ** (tries - 3), 8000));
    const bytes = this.read(target);
    let dek;
    try {
      if (remembered) {
        try { dek = this.keychain && await this.keychain.load(this.vault.fileId(bytes)); } catch { throw new AppError('keyring_unreachable', 'Your keyring could not be opened. Type your passphrase.'); }
        if (this.state === 'unlocked') { dek?.fill(0); throw new AppError('already_open', 'Lock the books you have open first.'); }
        if (!dek || !this.vault.keyMatches(bytes, dek)) { try { this.keychain?.remove(this.vault.fileId(bytes)); } catch { /* nothing to remove */ } throw new AppError('remembered_failed', 'The remembered key no longer works. Type your passphrase.'); }
      }
      else if (recoveryKey !== undefined) dek = this.vault.unlock(bytes, { recoveryKey });
      else dek = this.vault.unlock(bytes, { passphrase });
    } catch (e) { if (e && (e.code === 'wrong_secret' || e.code === 'bad_recovery_key')) this.failures.set(target, tries + 1); throw this.friendly(e, { tries: this.failures.get(target) || 0, byRecovery: recoveryKey !== undefined }); }
    return this.enter(target, bytes, dek, recoveryKey !== undefined ? 'recovery' : remembered ? 'remembered' : 'passphrase');
  }
  read(target) {
    try { if (this.fs.statSync(target).size > this.vault.LIMITS.maxFile) throw new AppError('too_big', 'That file is too large to be one of ours.'); return this.fs.readFileSync(target); }
    catch (e) { if (e instanceof AppError) throw e; throw new AppError('unreadable', e.code === 'ENOENT' ? 'That file is not there any more. Has it been moved?' : `That file could not be read (${e.code || 'error'}).`); }
  }
  // With the file key found: read the books and become unlocked. `by` is how the key was got.
  enter(target, bytes, dek, by) {
    let plain, ledger;
    try { plain = this.vault.readPayload(bytes, dek); ledger = this.L.fromBytes(plain, { money: this.money, schedule: this.schedule }); } catch (e) { dek.fill(0); throw this.friendly(e); }
    this.failures.delete(target);
    Object.assign(this, { state: 'unlocked', path: target, file: bytes, dek, ledger, pendingRecovery: null, dirty: false, lastSaved: this.now(), lastSaveError: null });
    this.forgetSteps(); this.before = ledger.toBytes();
    const recovered = by === 'recovery' || by === 'questions';
    this.forgot = recovered; this.proved = recovered;
    if (recovered) this.markRedo();
    else if (by === 'passphrase' && this.questions?.state(this.vault.fileId(bytes)).redo) this.proved = true;
    this.touch(); this.onEvent('opened'); return this.info();
  }

  // ---------- recovery questions ----------
  // The two to answer now for the books in `target`, before they are open. The same two are asked until they are answered wrongly.
  async askQuestions(target) {
    if (this.state === 'unlocked') throw new AppError('already_open', 'Lock the books you have open first.');
    if (typeof target !== 'string') throw new AppError('bad_path', 'No file chosen.');
    const { id, set } = await this.loadQuestions(target);
    return { questions: this.pairFor(id).map((i) => set.questions[i]) };
  }
  async loadQuestions(target) {
    const bytes = this.read(target);
    let id, set; try { id = this.vault.fileId(bytes); set = this.questions && await this.questions.load(id); } catch (e) { throw this.friendly(e); }
    if (!set) throw new AppError('no_questions', 'No recovery questions are set up on this computer for these books.');
    return { bytes, id, set };
  }
  pairFor(id) {
    let a = this.asking.get(id); if (!a) { a = { wrong: new Set(), pair: null }; this.asking.set(id, a); }
    if (a.pair === null) {
      const all = this.vault.PAIRS.map((_, i) => i); let left = all.filter((i) => !a.wrong.has(i));
      if (!left.length) { a.wrong.clear(); left = all.filter((i) => i !== a.last); } // a new round never starts with the two just answered
      a.pair = left[this.pick(left.length)];
    }
    return this.vault.PAIRS[a.pair];
  }
  async openByQuestions({ path: target, answers }) {
    if (this.state === 'unlocked') throw new AppError('already_open', 'Lock the books you have open first.');
    if (typeof target !== 'string') throw new AppError('bad_path', 'No file chosen.');
    const tries = this.failures.get(target) || 0;
    if (tries >= 3) await this.wait(Math.min(500 * 2 ** (tries - 3), 8000));
    const { bytes, id, set } = await this.loadQuestions(target);
    this.pairFor(id); const asked = this.asking.get(id);
    let dek;
    try { dek = await this.vault.openAnswers(set.blob, asked.pair, answers); if (!this.vault.keyMatches(bytes, dek)) { dek.fill(0); throw new AppError('questions_stale', 'Those answers belong to another copy of these books. Use your passphrase or recovery key.'); } }
    catch (e) {
      if (e?.code !== 'wrong_secret') throw this.friendly(e);
      this.failures.set(target, tries + 1); asked.wrong.add(asked.pair); asked.last = asked.pair; asked.pair = null;
      throw new AppError('wrong_answers', 'Those answers do not open the books. Here is a different pair of questions.', { tries: tries + 1, questions: this.pairFor(id).map((i) => set.questions[i]) });
    }
    if (this.state === 'unlocked') { dek.fill(0); throw new AppError('already_open', 'Lock the books you have open first.'); }
    this.asking.delete(id);
    return this.enter(target, bytes, dek, 'questions');
  }
  // The five now set up, so that answering again can start from them. An empty list if they cannot be read: they are only a convenience.
  async currentQuestions() {
    this.need(); if (!this.questions) return [];
    try { return (await this.questions.load(this.vault.fileId(this.file)))?.questions || []; } catch { return []; }
  }
  markRedo() { try { this.questions?.markRedo(this.vault.fileId(this.file)); } catch { /* the answers that are there still work */ } }
  // Changing or removing the questions needs the passphrase, unless the person has just shown who they are (new books, a recovery).
  proveFor(passphrase) {
    if (passphrase === undefined || passphrase === '') { if (!this.proved) throw new AppError('need_passphrase', 'Type your passphrase to change the recovery questions.'); return; }
    let dek; try { dek = this.vault.unlock(this.file, { passphrase }); } catch (e) { throw this.friendly(e); } dek.fill(0);
  }
  async saveQuestions({ passphrase, picks, answers, list }) {
    this.need();
    const st = this.keychain?.status(); if (!this.questions || !st?.ok) throw new AppError('no_keychain', st?.reason || 'Recovery questions need the protected store of this computer, and there is none.');
    this.proveFor(passphrase);
    if (!Array.isArray(picks) || picks.length !== this.vault.ANSWERS.COUNT || picks.some((i) => !Number.isInteger(i) || i < 0 || i >= list.length) || new Set(picks).size !== picks.length) throw new AppError('bad_questions', 'Choose five different questions.');
    const tidy = answers.map((a) => this.vault.tidyAnswer(a));
    if (answers.length !== picks.length || tidy.some((a) => [...a].length < this.vault.ANSWERS.MIN)) throw new AppError('bad_answers', 'Give an answer of at least two letters or numbers to each question.');
    if (new Set(tidy).size !== tidy.length) throw new AppError('bad_answers', 'Use a different answer for each question.');
    const id = this.vault.fileId(this.file), key = Buffer.from(this.dek); // a copy: locking wipes the original while this is still working
    this.touch();
    try { await this.questions.save(id, key, picks.map((i) => list[i]), answers); }
    catch (e) { if (e?.code) throw this.friendly(e); throw new AppError('no_keychain', 'The questions could not be saved: the protected store of this computer did not open. Nothing was changed.'); }
    finally { key.fill(0); }
    this.asking.delete(id); if (this.state === 'unlocked' && !this.forgot) this.proved = false;
    return this.info();
  }
  removeQuestions({ passphrase }) {
    this.need(); if (!this.questions) return this.info();
    this.proveFor(passphrase);
    const id = this.vault.fileId(this.file); try { this.questions.remove(id); } catch (e) { throw this.friendly(e); }
    this.asking.delete(id); return this.info();
  }

  // ---------- earlier copies ----------
  // The safe save keeps the last three versions beside the file (name.rtlg.bak1 is the newest). These two let a person see them and put one back.
  backups(target) {
    if (typeof target !== 'string') throw new AppError('bad_path', 'No file chosen.');
    const out = []; for (let i = 1; i <= 3; i++) { try { const st = this.fs.statSync(`${target}.bak${i}`); if (st.isFile()) out.push({ index: i, modified: st.mtime.toISOString(), size: st.size }); } catch { /* not there */ } }
    let main = 'missing'; try { const st = this.fs.statSync(target); main = st.isFile() ? 'present' : 'missing'; } catch { /* not there */ }
    return { main, copies: out };
  }
  // Put copy `index` back as the file, after proving the person can open it (their passphrase or recovery key opens that copy, and every byte of it is
  // whole). The file being replaced is never deleted: it is kept beside as name.rtlg.replaced-<time>. Nothing is opened; the person unlocks as usual.
  async restoreBackup({ path: target, index, passphrase, recoveryKey }) {
    if (this.state === 'unlocked') throw new AppError('already_open', 'Lock the books you have open first.');
    if (typeof target !== 'string') throw new AppError('bad_path', 'No file chosen.');
    if (![1, 2, 3].includes(index)) throw new AppError('bad_request', 'Choose copy 1, 2 or 3.');
    const from = `${target}.bak${index}`, tries = this.failures.get(target) || 0;
    if (tries >= 3) await this.wait(Math.min(500 * 2 ** (tries - 3), 8000));
    let bytes; try { bytes = this.fs.readFileSync(from); } catch { throw new AppError('unreadable', 'That earlier copy is not there any more.'); }
    let dek;
    try { dek = recoveryKey !== undefined ? this.vault.unlock(bytes, { recoveryKey }) : this.vault.unlock(bytes, { passphrase }); }
    catch (e) { if (e && (e.code === 'wrong_secret' || e.code === 'bad_recovery_key')) this.failures.set(target, tries + 1); throw this.friendly(e, { tries: this.failures.get(target) || 0, byRecovery: recoveryKey !== undefined }); }
    try { this.L.fromBytes(this.vault.readPayload(bytes, dek), { money: this.money }); } catch (e) { throw this.friendly(e); } finally { dek.fill(0); }
    this.failures.delete(target);
    const t = new Date(this.now()), pad = (n) => String(n).padStart(2, '0'), stamp = `${t.getFullYear()}${pad(t.getMonth() + 1)}${pad(t.getDate())}-${pad(t.getHours())}${pad(t.getMinutes())}${pad(t.getSeconds())}`;
    let kept = null; if (this.fs.existsSync(target)) { for (let n = 0; ; n++) { kept = `${target}.replaced-${stamp}${n ? `-${n}` : ''}`; if (!this.fs.existsSync(kept)) break; if (n > 50) throw new AppError('error', 'Too many kept files beside this one. Remove some of the .replaced files first.'); } this.fs.copyFileSync(target, kept, this.fs.constants.COPYFILE_EXCL); }
    const tmp = `${target}.restore.tmp`; this.fs.writeFileSync(tmp, bytes); this.fs.renameSync(tmp, target);
    this.onEvent('restored'); return { restored: true, from: index, kept: kept ? require('node:path').basename(kept) : null };
  }

  // Save what is waiting, then forget everything. Changes that could not be saved are never given up. `force` only locks past an
  // unconfirmed recovery key.
  async lock({ force = false } = {}) {
    if (this.state !== 'unlocked') return this.info();
    if (this.pendingRecovery && !force) throw new AppError('recovery_unconfirmed', 'You have not confirmed your recovery key yet. It is shown only once.');
    if (this.dirty) { try { this.saveNow(); } catch (e) { throw new AppError('save_failed', `Your latest changes could not be saved (${this.friendly(e).message}) Fix the problem, or save a copy somewhere else, and then lock.`); } }
    this.timers.clear(this.saveTimer); this.timers.clear(this.idleTimer); this.saveTimer = this.idleTimer = null;
    this.forgetSteps(); this.scratch = null; this.dek.fill(0); this.forgot = false; this.proved = false; Object.assign(this, { state: 'locked', path: null, file: null, dek: null, ledger: null, pendingRecovery: null, dirty: false, lastSaveError: null });
    this.onEvent('locked'); return this.info();
  }

  // ---------- saving ----------
  // Undo takes the books back to just before the last change, whatever kind it was: a half-reversed change (a payment back, its bill
  // still due) cannot happen. `label` names the change; a change with no label (setting up new books) is not one to undo.
  remember_(label) {
    let now; try { now = this.ledger.toBytes(); } catch { return; } // books that cannot be written are reported by the save
    if (this.before && now.equals(this.before)) return;
    if (label && this.before) this.steps.push({ label, bytes: this.before });
    this.before = now;
    for (let size = this.steps.reduce((n, s) => n + s.bytes.length, 0); this.steps.length > UNDO_STEPS || (size > UNDO_BYTES && this.steps.length > 1);) { const old = this.steps.shift(); size -= old.bytes.length; old.bytes.fill(0); }
  }
  fromBefore(bytes) { return this.L.fromBytes(bytes, { money: this.money, schedule: this.schedule }); }
  undo() {
    this.need(); const step = this.steps.pop(); if (!step) return null;
    this.ledger = this.fromBefore(step.bytes); this.before = this.ledger.toBytes(); this.commit(); return step.label;
  }
  // Throw away what a command did before it failed part way.
  rollback() { this.need(); if (this.before) this.ledger = this.fromBefore(this.before); }
  forgetSteps() { for (const s of this.steps) s.bytes.fill(0); this.steps = []; this.before = null; }
  commit(label) { this.need(); this.remember_(label); this.dirty = true; this.touch(); this.timers.clear(this.saveTimer); this.saveTimer = this.timers.set(() => { try { this.saveNow(); } catch { /* reported through the event */ } }, this.saveDelayMs); this.onEvent('changed'); }
  // Never write over what something else wrote. A file that has gone is simply written again: nothing is covered.
  assertUnchanged() {
    let disk; try { disk = this.fs.readFileSync(this.path); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
    if (!disk.equals(this.file)) throw new AppError('changed_outside', 'Something else changed this file since RT Abacus last read it, so it was not written over. Save a copy somewhere else to keep your changes.');
  }
  write(target) {
    this.timers.clear(this.saveTimer); this.saveTimer = null;
    const plain = this.ledger.toBytes(), next = this.vault.resave(this.file, this.dek, plain);
    this.vault.saveAtomic(target, next, { fs: this.fs, verify: (b) => { if (!this.vault.readPayload(b, this.dek).equals(plain)) throw new Error('the saved file did not read back'); } });
    this.path = target; this.file = next; this.dirty = false; this.lastSaveError = null; this.lastSaved = this.now(); this.onEvent('saved');
  }
  saveNow() {
    this.need();
    try { this.assertUnchanged(); this.write(this.path); }
    catch (e) { this.lastSaveError = this.friendly(e).message; this.onEvent('save-error'); throw e; }
  }
  // The way out when the file cannot be written: the books go to a new file, which is the one being worked on from then.
  saveAs(target) {
    this.need();
    if (typeof target !== 'string' || !target.toLowerCase().endsWith(FILE_EXTENSION)) throw new AppError('bad_path', `The file name must end in ${FILE_EXTENSION}.`);
    if (this.fs.existsSync(target)) throw new AppError('exists', 'There is already a file there. Choose a new name; RT Abacus never overwrites.');
    try { this.write(target); } catch (e) { throw this.friendly(e); }
    return this.info();
  }

  // A backup: the books as they are now, written somewhere else (another drive, a memory stick). The person goes on in the same file.
  // It opens with the passphrase and the recovery key the books have today. An existing file is never written over.
  backupTo(target) {
    this.need();
    if (typeof target !== 'string' || !target.toLowerCase().endsWith(FILE_EXTENSION)) throw new AppError('bad_path', `The file name must end in ${FILE_EXTENSION}.`);
    if (this.fs.existsSync(target)) throw new AppError('exists', 'There is already a file there. Choose a new name; RT Abacus never overwrites.');
    if (this.dirty) { try { this.saveNow(); } catch { /* the books in memory still go into the backup */ } }
    try {
      const plain = this.ledger.toBytes();
      this.vault.saveAtomic(target, this.vault.resave(this.file, this.dek, plain), { fs: this.fs, verify: (b) => { if (!this.vault.readPayload(b, this.dek).equals(plain)) throw new Error('the backup did not read back'); } });
    } catch (e) { throw this.friendly(e); }
    this.touch(); return { name: require('node:path').basename(target) };
  }

  // ---------- idle ----------
  touch() { if (this.state !== 'unlocked') return; this.timers.clear(this.idleTimer); if (this.idleMs > 0) this.idleTimer = this.timers.set(() => { this.lock({ force: false }).then(() => this.onEvent('idle-locked')).catch(() => this.onEvent('idle-lock-blocked')); }, this.idleMs); }
  setIdleMinutes(minutes) { if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240) throw new AppError('bad_value', 'Minutes of quiet before locking: 0 (never) to 240.'); this.idleMs = minutes * 60000; this.touch(); }

  // ---------- keys ----------
  // The current passphrase or the recovery key proves it: a forgotten passphrase must be replaceable. `recovered` is for books just
  // opened by a recovery, where the proof has been given already.
  async changePassphrase({ current, recoveryKey, recovered = false, next }) {
    this.need(); const weak = passphraseProblem(next); if (weak) throw new AppError(weak.code, weak.message);
    if (recovered && !this.forgot) throw new AppError('need_passphrase', 'Type your current passphrase or your recovery key.');
    const byRecovery = recoveryKey !== undefined, proof = recovered ? { key: this.dek } : byRecovery ? { recoveryKey } : { passphrase: current };
    let dek; try { dek = this.vault.unlock(this.file, proof); } catch (e) { throw this.friendly(e, { byRecovery }); } dek.fill(0);
    const file = this.vault.changePassphrase(this.file, proof, next, this.params);
    try { this.assertUnchanged(); this.vault.saveAtomic(this.path, file, { fs: this.fs, verify: (b) => { this.vault.unlock(b, { passphrase: next }); } }); } catch (e) { throw this.friendly(e); }
    this.file = file; try { this.keychain?.remove(this.vault.fileId(file)); } catch { /* nothing remembered */ }
    this.forgot = false; if (byRecovery) { this.proved = true; this.markRedo(); }
    this.touch(); this.onEvent('saved'); return this.info();
  }
  async newRecoveryKey({ passphrase }) {
    this.need(); let dek; try { dek = this.vault.unlock(this.file, { passphrase }); } catch (e) { throw this.friendly(e); } dek.fill(0);
    const r = this.vault.rotateRecovery(this.file, this.dek);
    try { this.assertUnchanged(); this.vault.saveAtomic(this.path, r.file, { fs: this.fs, verify: (b) => { if (!this.vault.verifyRecovery(b, r.recoveryKey)) throw new Error('the new recovery key does not open the new file'); } }); } catch (e) { throw this.friendly(e); }
    this.file = r.file; this.pendingRecovery = r.recoveryKey; this.touch(); return { recoveryKey: r.recoveryKey, info: this.info() };
  }
  confirmRecovery({ tail }) {
    this.need(); if (!this.pendingRecovery) return this.info();
    const want = normalizeRecoveryTail(this.pendingRecovery.slice(-4)); if (normalizeRecoveryTail(tail) !== want) throw new AppError('recovery_mismatch', 'That is not the last group of your recovery key. Look at it again.');
    this.pendingRecovery = null; return this.info();
  }
  checkRecovery({ recoveryKey }) { this.need(); try { return { matches: this.vault.verifyRecovery(this.file, recoveryKey) }; } catch { return { matches: false }; } }
  recoveryKeyOnce() { this.need(); return this.pendingRecovery; } // only while it is still to be confirmed
  async remember(enabled) {
    this.need(); if (!this.keychain) throw new AppError('no_keychain', 'This computer has no protected store RT Abacus can trust.');
    const st = this.keychain.status(); const id = this.vault.fileId(this.file);
    if (!enabled) { this.keychain.remove(id); return this.info(); }
    if (!st.ok) throw new AppError('no_keychain', st.reason);
    const key = Buffer.from(this.dek); // a copy: locking wipes the original while the store may still be asking the person
    try { await this.keychain.store(id, key); } catch { throw new AppError('no_keychain', 'The key could not be remembered: the keyring did not open. Unlock it, then start RT Abacus again.'); } finally { key.fill(0); }
    return this.info();
  }

  // ---------- plain sentences for what went wrong ----------
  friendly(e, ctx = {}) {
    if (e instanceof AppError) return e;
    const c = e && e.code, m = { too_old: 'This file was made by an early test version that is no longer read.', too_new: 'This file was saved by a newer version of RT Abacus. Update the app to open it.', not_vault: 'That is not an RT Abacus file.', bad_params: 'This file has settings the app will not accept.', too_big: 'That file is too large to be one of ours.' };
    if (c === 'wrong_secret') return new AppError('wrong_secret', ctx.byRecovery ? 'That recovery key does not open this file.' : 'Wrong passphrase, or the file is damaged.', { tries: ctx.tries });
    if (c === 'bad_recovery_key') return new AppError('bad_recovery_key', 'A recovery key is 32 letters and digits in groups of four.');
    if (c === 'damaged' || c === 'truncated') return new AppError('damaged', c === 'truncated' ? 'The end of this file is missing. A recent copy may be beside it with the ending .bak1.' : 'This file has been changed or damaged. A recent copy may be beside it with the ending .bak1.');
    if (c === 'inconsistent') return new AppError('books_inconsistent', 'The file opened but its books do not add up, so it was not loaded. A recent copy may be beside it with the ending .bak1.');
    if (m[c]) return new AppError(c, m[c]);
    if (c === 'questions_locked') return new AppError(c, 'The protected store of this computer did not open the recovery questions. Use your passphrase or recovery key.');
    if (c === 'questions_damaged') return new AppError(c, 'The recovery questions kept for these books cannot be read. Use your passphrase or recovery key, then set the questions up again.');
    if (c === 'questions_too_new') return new AppError(c, 'The recovery questions were saved by a newer version of RT Abacus. Update the app to use them.');
    if (c === 'ENOSPC') return new AppError('disk_full', 'The disk is full.'); if (c === 'EACCES' || c === 'EPERM') return new AppError('no_permission', 'RT Abacus is not allowed to write there.'); if (c === 'EBUSY') return new AppError('busy', 'The file is in use by another program.');
    return new AppError('error', `Something went wrong (${String(e && e.message || e).slice(0, 120)}).`);
  }
}

module.exports = { Session, AppError, strength, passphraseProblem, MIN_PASSPHRASE, FILE_EXTENSION, DEFAULT_IDLE_MS };
