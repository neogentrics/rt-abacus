'use strict';
// The locked file ("vault"). Node's own crypto only: scrypt for the passphrase, AES-256-GCM for everything else.
// (Argon2id was the first choice, but Electron's crypto is BoringSSL and refuses it: `crypto.argon2Sync` exists there and throws
// "Argon2 algorithm not supported". Scrypt runs in Node and in Electron on every system, so a file opens wherever it is taken. The key
// maker is named in the file (byte 0 of the key settings), so Argon2id can come back later, as a new id, without breaking anything.)
//
// Layout (format version 2)
//   FH    24 bytes  "RTAB", version, chunk size (log2), 2 reserved zero bytes, a 16-byte file id. Never changes for a file.
//   KDF   24 bytes  key maker (1 = scrypt), log2 N, r, p, 4 zero bytes, 16-byte salt. Changes when the passphrase changes.
//   slots 2 x 61    type (1 = passphrase, 2 = recovery), 12-byte nonce, the file key sealed (32 + 16-byte tag).
//   BASE  8 bytes   the base nonce of THIS save's chunks. A new one every save.
//   chunks          each is 2^chunkLog2 bytes of plain data + 16-byte tag; the last one may be shorter.
// One random 32-byte file key encrypts the chunks. Each slot holds that key sealed under a key made from a secret, so changing the
// passphrase rewrites KDF + one slot and leaves every chunk (and the recovery slot) byte for byte as it was.
// Saving new data with the key in hand (`resave`) writes a new BASE and new chunks and copies FH, KDF and both slots untouched: no
// passphrase, no recovery key and no slow key work is needed to save. (Version 1 put the base nonce inside FH, which the slots
// authenticate, so every save would have needed both secrets. Version 1 files were never used; they are refused as too old.)
// Chunk i uses nonce = BASE || i (u32). Its associated data is FH, BASE and a "last chunk" byte, so a chunk can't be moved, repeated,
// passed off as the last one, or taken from another save or another file, and cutting the file short is caught and named.
const crypto = require('node:crypto');
const fsReal = require('node:fs');
const path = require('node:path');

class VaultError extends Error { constructor(code, msg) { super(msg || code); this.name = 'VaultError'; this.code = code; } }

const MAGIC = Buffer.from('RTAB', 'latin1'), VERSION = 2, KDF_SCRYPT = 1, KDF_ARGON2ID = 2;
const FH_LEN = 24, KDF_LEN = 24, SLOT_LEN = 61, SLOTS_OFF = FH_LEN + KDF_LEN, TAG = 16, SLOT_COUNT = 2, BASE_LEN = 8;
const PAYLOAD_OFFSET = FH_LEN + KDF_LEN + SLOT_COUNT * SLOT_LEN + BASE_LEN;
const LAYOUT = Object.freeze({ FH: FH_LEN, KDF: KDF_LEN, SLOT: SLOT_LEN, SLOTS: SLOT_COUNT, BASE: BASE_LEN, PAYLOAD: PAYLOAD_OFFSET });
const DEFAULT_PARAMS = Object.freeze({ logN: 17, r: 8, p: 1 }); // 128 MiB: about 0.5 s on a new PC and 0.9 s on a 2017 one, in Electron (tools/bench.mjs); the minimum OWASP lists for scrypt
// What a file may ask the key maker to spend. Checked before any work is done, so a file from anywhere can't burn minutes or gigabytes.
const LIMITS = Object.freeze({ logN: [14, 20], r: [1, 16], p: [1, 4], chunkLog2: [12, 20], maxFile: 256 * 1024 * 1024, memoryCap: 256 * 1024 * 1024 }); // memory is 128 * N * r bytes: never more than 256 MiB

const nfkc = (s) => Buffer.from(String(s).normalize('NFKC'), 'utf8');
const inRange = (v, [lo, hi]) => Number.isInteger(v) && v >= lo && v <= hi;

const paramsOk = (p) => p && inRange(p.logN, LIMITS.logN) && inRange(p.r, LIMITS.r) && inRange(p.p, LIMITS.p) && 128 * 2 ** p.logN * p.r <= LIMITS.memoryCap;
function kdfBlock({ logN, r, p }, salt) {
  const b = Buffer.alloc(KDF_LEN); b[0] = KDF_SCRYPT; b[1] = logN; b[2] = r; b[3] = p; salt.copy(b, 8); return b;
}
function readKdf(b) {
  if (b[0] === KDF_ARGON2ID) throw new VaultError('kdf_unavailable', 'this file was made with Argon2id, which this version does not support');
  if (b[0] !== KDF_SCRYPT) throw new VaultError('too_new', 'a key maker this version does not know');
  const p = { logN: b[1], r: b[2], p: b[3] };
  if (!paramsOk(p) || b[4] || b[5] || b[6] || b[7]) throw new VaultError('bad_params', 'key settings outside what is allowed'); // checked before any slow work
  return { params: p, salt: b.subarray(8, 24) };
}

// ----- recovery key: 20 random bytes shown as 32 letters in groups of four (A-Z, 2-7) -----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function newRecoveryKey() {
  const raw = crypto.randomBytes(20); let bits = 0, acc = 0, s = '';
  for (const byte of raw) { acc = (acc << 8) | byte; bits += 8; while (bits >= 5) { s += B32[(acc >>> (bits - 5)) & 31]; bits -= 5; } }
  return s.match(/.{4}/g).join('-');
}
function recoveryBytes(text) {
  const t = String(text).toUpperCase().replace(/[\s-]/g, '').replace(/0/g, 'O').replace(/1/g, 'I').replace(/8/g, 'B');
  if (!/^[A-Z2-7]{32}$/.test(t)) throw new VaultError('bad_recovery_key', 'a recovery key is 32 letters and digits');
  const out = []; let bits = 0, acc = 0;
  for (const c of t) { acc = (acc << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((acc >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const recoveryKek = (raw, fh) => Buffer.from(crypto.hkdfSync('sha256', raw, fh, 'rtab recovery v1', 32));
const passKek = (pass, params, salt) => crypto.scryptSync(nfkc(pass), salt, 32, { N: 2 ** params.logN, r: params.r, p: params.p, maxmem: LIMITS.memoryCap + 64 * 1024 * 1024 });

const slotAad = (type, fh, kdf) => Buffer.concat([fh, type === 1 ? kdf : Buffer.alloc(0), Buffer.from([type])]);
function sealSlot(type, kek, dek, fh, kdf) {
  const nonce = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: TAG });
  c.setAAD(slotAad(type, fh, kdf));
  return Buffer.concat([Buffer.from([type]), nonce, c.update(dek), c.final(), c.getAuthTag()]);
}
function openSlot(slot, kek, fh, kdf) {
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', kek, slot.subarray(1, 13), { authTagLength: TAG });
    d.setAAD(slotAad(slot[0], fh, kdf)); d.setAuthTag(slot.subarray(45, 61));
    return Buffer.concat([d.update(slot.subarray(13, 45)), d.final()]);
  } catch { return null; }
}

function chunkCipher(dek, fh, base, i, last, decrypt) {
  const nonce = Buffer.alloc(12); base.copy(nonce, 0); nonce.writeUInt32BE(i, 8);
  const c = (decrypt ? crypto.createDecipheriv : crypto.createCipheriv)('aes-256-gcm', dek, nonce, { authTagLength: TAG });
  c.setAAD(Buffer.concat([fh, base, Buffer.from([last ? 1 : 0])]));
  return c;
}

// Make a locked file. Returns the file bytes and the recovery key (show it once, then it is never stored).
function seal(plain, { passphrase, params = DEFAULT_PARAMS, chunkLog2 = 16 }) {
  if (!passphrase || !String(passphrase).length) throw new VaultError('empty_passphrase');
  if (!paramsOk(params)) throw new VaultError('bad_params');
  if (!inRange(chunkLog2, LIMITS.chunkLog2)) throw new VaultError('bad_params');
  const fh = Buffer.alloc(FH_LEN); MAGIC.copy(fh); fh[4] = VERSION; fh[5] = chunkLog2; crypto.randomBytes(16).copy(fh, 8);
  const salt = crypto.randomBytes(16), kdf = kdfBlock(params, salt), dek = crypto.randomBytes(32), recovery = newRecoveryKey(), base = crypto.randomBytes(BASE_LEN);
  const slots = [sealSlot(1, passKek(passphrase, params, salt), dek, fh, kdf), sealSlot(2, recoveryKek(recoveryBytes(recovery), fh), dek, fh, kdf)];
  return { file: Buffer.concat([fh, kdf, ...slots, base, encryptChunks(plain, dek, fh, base)]), recoveryKey: recovery };
}
function encryptChunks(plain, dek, fh, base) {
  const size = 2 ** fh[5], n = Math.max(1, Math.ceil(plain.length / size)), out = [];
  for (let i = 0; i < n; i++) {
    const c = chunkCipher(dek, fh, base, i, i === n - 1, false);
    out.push(c.update(plain.subarray(i * size, (i + 1) * size)), c.final(), c.getAuthTag());
  }
  return Buffer.concat(out);
}

function parseHead(file) {
  if (file.length > LIMITS.maxFile) throw new VaultError('too_big');
  if (file.length < PAYLOAD_OFFSET + TAG || !file.subarray(0, 4).equals(MAGIC)) throw new VaultError('not_vault', 'not an RT Abacus file');
  if (file[4] > VERSION) throw new VaultError('too_new', 'made by a newer version of the app');
  if (file[4] === 1) throw new VaultError('too_old', 'made by an early test version that is no longer read');
  if (file[4] !== VERSION) throw new VaultError('not_vault');
  if (!inRange(file[5], LIMITS.chunkLog2)) throw new VaultError('bad_params');
  return { fh: file.subarray(0, FH_LEN), base: file.subarray(PAYLOAD_OFFSET - BASE_LEN, PAYLOAD_OFFSET), kdfRaw: file.subarray(FH_LEN, SLOTS_OFF), slots: [0, 1].map((i) => file.subarray(SLOTS_OFF + i * SLOT_LEN, SLOTS_OFF + (i + 1) * SLOT_LEN)) };
}

// Find the file key from a secret: { passphrase }, { recoveryKey } or { key } (a file key already in hand, from the answers below).
// Does the slow key work only after the settings pass the limits.
function unlock(file, secret) {
  const { fh, kdfRaw, slots } = parseHead(file);
  let dek = null;
  if (secret.passphrase !== undefined) {
    const { params, salt } = readKdf(kdfRaw);
    if (slots[0][0] === 1) dek = openSlot(slots[0], passKek(secret.passphrase, params, salt), fh, kdfRaw);
  } else if (secret.recoveryKey !== undefined) {
    if (slots[1][0] === 2) dek = openSlot(slots[1], recoveryKek(recoveryBytes(secret.recoveryKey), fh), fh, kdfRaw);
  } else if (secret.key !== undefined) {
    if (keyMatches(file, secret.key)) dek = Buffer.from(secret.key); // a copy: the caller wipes what it is given
  } else throw new VaultError('no_secret');
  if (!dek) throw new VaultError('wrong_secret', 'wrong passphrase or recovery key, or the key section of the file is damaged');
  return dek;
}

// Decrypt every chunk. Anything wrong refuses the whole file; no partial data is ever returned.
function readPayload(file, dek) {
  const { fh, base } = parseHead(file), size = 2 ** fh[5], rec = size + TAG, body = file.subarray(PAYLOAD_OFFSET), full = Math.floor(body.length / rec), rem = body.length % rec;
  if (body.length < TAG || (rem > 0 && rem < TAG)) throw new VaultError('damaged', 'file ends in the middle of a record');
  const n = full + (rem ? 1 : 0), parts = [];
  for (let i = 0; i < n; i++) {
    const rcd = body.subarray(i * rec, Math.min((i + 1) * rec, body.length)), last = i === n - 1;
    const tryOne = (flag) => { const d = chunkCipher(dek, fh, base, i, flag, true); d.setAuthTag(rcd.subarray(rcd.length - TAG)); return Buffer.concat([d.update(rcd.subarray(0, rcd.length - TAG)), d.final()]); };
    try { parts.push(tryOne(last)); } catch {
      let cut = false; if (last) { try { tryOne(false); cut = true; } catch { /* not a clean cut either */ } }
      throw new VaultError(cut ? 'truncated' : 'damaged', cut ? 'the end of the file is missing' : 'the file has been changed or damaged');
    }
  }
  return Buffer.concat(parts);
}
const open = (file, secret) => readPayload(file, unlock(file, secret));

// Is this recovery key still good for this file? (The app asks when the file is made and from a "check my recovery key" button.)
function verifyRecovery(file, recoveryKey) {
  try { readPayload(file, unlock(file, { recoveryKey })); return true; } catch { return false; }
}

// New passphrase, same data. The chunks and the recovery slot are copied as they are.
function changePassphrase(file, secret, newPassphrase, params = DEFAULT_PARAMS) {
  if (!newPassphrase) throw new VaultError('empty_passphrase');
  const dek = unlock(file, secret), { fh, slots } = parseHead(file), salt = crypto.randomBytes(16), kdf = kdfBlock(params, salt);
  readPayload(file, dek); // refuse to rewrite a file that does not read cleanly
  return Buffer.concat([fh, kdf, sealSlot(1, passKek(newPassphrase, params, salt), dek, fh, kdf), slots[1], file.subarray(PAYLOAD_OFFSET - BASE_LEN)]);
}

// Does this file key open this file? (First chunk only: quick, and it refuses a key that belongs to another file.)
function keyMatches(file, dek) {
  try {
    const { fh, base } = parseHead(file), size = 2 ** fh[5], rec = size + TAG, body = file.subarray(PAYLOAD_OFFSET);
    if (!Buffer.isBuffer(dek) || dek.length !== 32) return false;
    const first = body.subarray(0, Math.min(rec, body.length)), last = body.length <= rec;
    const d = chunkCipher(dek, fh, base, 0, last, true); d.setAuthTag(first.subarray(first.length - TAG)); d.update(first.subarray(0, first.length - TAG)); d.final(); return true;
  } catch { return false; }
}
// New data under the same file key: a new BASE and new chunks; the header, key settings and both slots are copied as they are, so
// neither the passphrase nor the recovery key is needed. Refuses a key that does not belong to this file.
function resave(file, dek, plain) {
  parseHead(file); if (!keyMatches(file, dek)) throw new VaultError('wrong_key', 'this key does not open this file');
  const { fh, base } = parseHead(file); let next = crypto.randomBytes(BASE_LEN); while (next.equals(base)) next = crypto.randomBytes(BASE_LEN);
  return Buffer.concat([file.subarray(0, PAYLOAD_OFFSET - BASE_LEN), next, encryptChunks(plain, dek, fh, next)]);
}
// A new recovery key for the same file key; the old one stops working. Needs the file key (from an unlock), not the old recovery key,
// so a person who lost the printed key but still knows the passphrase can make another. Only the recovery slot changes.
function rotateRecovery(file, dek) {
  const { fh, kdfRaw } = parseHead(file); if (!keyMatches(file, dek)) throw new VaultError('wrong_key', 'this key does not open this file');
  const recovery = newRecoveryKey(), slot = sealSlot(2, recoveryKek(recoveryBytes(recovery), fh), dek, fh, kdfRaw);
  return { file: Buffer.concat([file.subarray(0, SLOTS_OFF + SLOT_LEN), slot, file.subarray(SLOTS_OFF + 2 * SLOT_LEN)]), recoveryKey: recovery };
}
// The 16 random bytes that name this file for as long as it exists (hex). Survives saves and passphrase changes.
const fileId = (file) => parseHead(file).fh.subarray(8, 24).toString('hex');

// ----- a third way in: five answers, any two of them -----
// The file key sealed ten times, once under each pair of answers. Kept by the app, apart from the locked file, and useless without
// two right answers. Two answers are far easier to guess than a passphrase: the app must also lock this to the computer (the
// operating system's protected store), so that a copy taken elsewhere cannot be guessed at.
//   head   24 bytes  "RTRA", format (1), 3 zero bytes, the 16-byte id of the file the key opens
//   KDF    24 bytes  as in the file: scrypt settings and a salt of its own
//   slots 10 x 61    type 3, nonce, the file key sealed; one for each pair in PAIRS, in that order
const ANSWERS = Object.freeze({ COUNT: 5, FORMAT: 1, MIN: 2 });
const PAIRS = Object.freeze([[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]].map((p) => Object.freeze(p)));
const A_MAGIC = Buffer.from('RTRA', 'latin1'), A_HEAD = 24, A_LEN = A_HEAD + KDF_LEN + PAIRS.length * SLOT_LEN;
// What counts in an answer: letters and digits. Capitals, spaces and punctuation do not. FROZEN for format 1: changing it locks people out.
const tidyAnswer = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
const pairKek = (a, b, params, salt) => new Promise((resolve, reject) => crypto.scrypt(Buffer.from(`rtab answers v1\0${a}\0${b}`, 'utf8'), salt, 32,
  { N: 2 ** params.logN, r: params.r, p: params.p, maxmem: LIMITS.memoryCap + 64 * 1024 * 1024 }, (e, key) => (e ? reject(e) : resolve(key))));
const answerAad = (head, kdf, pair) => Buffer.concat([head, kdf, Buffer.from([3, pair])]);
function parseAnswers(blob) {
  if (!Buffer.isBuffer(blob) || blob.length < A_HEAD || !blob.subarray(0, 4).equals(A_MAGIC)) throw new VaultError('not_vault', 'not a set of answers');
  if (blob[4] > ANSWERS.FORMAT) throw new VaultError('too_new', 'made by a newer version of the app');
  if (blob[4] !== ANSWERS.FORMAT || blob.length !== A_LEN) throw new VaultError('damaged', 'the set of answers is incomplete');
  const head = blob.subarray(0, A_HEAD), kdf = blob.subarray(A_HEAD, A_HEAD + KDF_LEN);
  return { head, kdf, id: head.subarray(8, 24).toString('hex'), slot: (i) => blob.subarray(A_HEAD + KDF_LEN + i * SLOT_LEN, A_HEAD + KDF_LEN + (i + 1) * SLOT_LEN) };
}
const answersFileId = (blob) => parseAnswers(blob).id;

// Ten slow key steps, two at a time and off the main thread. `answers` are the five as typed, in the order of their questions.
async function sealAnswers(dek, id, answers, params = DEFAULT_PARAMS) {
  if (!Buffer.isBuffer(dek) || dek.length !== 32) throw new VaultError('wrong_key');
  if (typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id)) throw new VaultError('not_vault');
  if (!paramsOk(params)) throw new VaultError('bad_params');
  const tidy = Array.isArray(answers) && answers.length === ANSWERS.COUNT ? answers.map(tidyAnswer) : null;
  if (!tidy || tidy.some((a) => [...a].length < ANSWERS.MIN || a.length > 1000)) throw new VaultError('bad_answers', 'five answers of at least two letters or digits');
  const key = Buffer.from(dek), head = Buffer.alloc(A_HEAD), salt = crypto.randomBytes(16), kdf = kdfBlock(params, salt), slots = [];
  A_MAGIC.copy(head); head[4] = ANSWERS.FORMAT; Buffer.from(id, 'hex').copy(head, 8);
  const one = async (i) => {
    const kek = await pairKek(tidy[PAIRS[i][0]], tidy[PAIRS[i][1]], params, salt), nonce = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', kek, nonce, { authTagLength: TAG });
    c.setAAD(answerAad(head, kdf, i)); const slot = Buffer.concat([Buffer.from([3]), nonce, c.update(key), c.final(), c.getAuthTag()]); kek.fill(0); slots[i] = slot;
  };
  try { for (let i = 0; i < PAIRS.length; i += 2) await Promise.all([one(i), one(i + 1)]); } finally { key.fill(0); }
  return Buffer.concat([head, kdf, ...slots]);
}
// The file key, from the two answers of pair number `pair` (in the order of PAIRS). The caller still checks it opens the file (keyMatches).
async function openAnswers(blob, pair, answers) {
  const { head, kdf, slot } = parseAnswers(blob);
  if (!Number.isInteger(pair) || pair < 0 || pair >= PAIRS.length || !Array.isArray(answers) || answers.length !== 2) throw new VaultError('no_secret');
  const { params, salt } = readKdf(kdf), [a, b] = answers.map(tidyAnswer), s = slot(pair);
  const kek = await pairKek(a, b, params, salt);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', kek, s.subarray(1, 13), { authTagLength: TAG });
    d.setAAD(answerAad(head, kdf, pair)); d.setAuthTag(s.subarray(45, 61));
    return Buffer.concat([d.update(s.subarray(13, 45)), d.final()]);
  } catch { throw new VaultError('wrong_secret', 'those answers do not open it'); } finally { kek.fill(0); }
}

// ----- saving: write a new file beside the old one, check it, then swap. The path always holds a whole file. -----
function saveAtomic(target, bytes, { fs = fsReal, verify, keep = 3, platform = process.platform } = {}) {
  const tmp = `${target}.tmp-${crypto.randomBytes(4).toString('hex')}`;
  try {
    const fd = fs.openSync(tmp, 'wx');
    try { let off = 0; while (off < bytes.length) off += fs.writeSync(fd, bytes, off, bytes.length - off); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const back = fs.readFileSync(tmp);
    if (!back.equals(bytes)) throw new VaultError('write_check_failed', 'what was written does not match');
    if (verify) verify(back); // the caller opens it with the key: a file that cannot be opened is never swapped in
    if (fs.existsSync(target)) { // older copies first: copy, so the target itself is never missing
      for (let i = keep - 1; i >= 1; i--) if (fs.existsSync(`${target}.bak${i}`)) fs.renameSync(`${target}.bak${i}`, `${target}.bak${i + 1}`);
      fs.copyFileSync(target, `${target}.bak1`);
    }
    fs.renameSync(tmp, target);
    if (platform !== 'win32') { const d = fs.openSync(path.dirname(target), 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } }
  } catch (e) { try { fs.unlinkSync(tmp); } catch { /* the tmp may not exist */ } throw e; }
}
// On start: remove temp files left by a crash. Never touches the real file or the backups.
function cleanTemps(target, fs = fsReal) {
  const dir = path.dirname(target), base = path.basename(target) + '.tmp-';
  let n = 0; for (const f of fs.readdirSync(dir)) if (f.startsWith(base)) { fs.unlinkSync(path.join(dir, f)); n++; }
  return n;
}

module.exports = { VaultError, PAYLOAD_OFFSET, LAYOUT, DEFAULT_PARAMS, LIMITS, newRecoveryKey, seal, unlock, readPayload, open, verifyRecovery, changePassphrase, keyMatches, resave, rotateRecovery, fileId, saveAtomic, cleanTemps, ANSWERS, PAIRS, tidyAnswer, sealAnswers, openAnswers, answersFileId };
