'use strict';
// The operating system's protected store, used for two things: recovery questions (questions.js locks its file with seal/unseal) and
// "Remember on this PC": the FILE KEY (never the passphrase), sealed by the operating system's own protected store (Electron's
// safeStorage: Windows DPAPI, the macOS Keychain, a Linux keyring) and kept in a small file in the app's own folder.
//
// The store is not touched until the person asks to remember, or to use what was remembered. On a Linux desktop whose keyring
// is locked, merely asking "is it there?" opens a system password prompt, and Electron's older blocking calls froze the whole
// app behind it, even after Cancel (seen on Fedora 45, 2026-12-22). So status() only reads which kind of keyring was picked,
// and the store is reached through the asynchronous calls, with a time limit.
//
// On Linux, when the keyring cannot be opened, Electron seals with a fixed key that protects nothing ("v10"). Only bytes sealed
// with the keyring's own key ("v11", or "v12" through the desktop portal) are accepted. Where there is no keyring at all
// ("basic_text"), remembering is not offered. Where it is offered, it protects against another person's account on the same PC,
// not against another program running as the same person: the screen says so.
const path = require('node:path');

const WAIT_MS = 120000; // long enough to answer a system prompt

function makeKeychain({ safeStorage, dir, fsApi = require('node:fs'), platform = process.platform, waitMs = WAIT_MS }) {
  const file = path.join(dir, 'remembered.json'), isId = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id), forgotten = new Map();
  const read = () => { try { const j = JSON.parse(fsApi.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
  const write = (map) => { const tmp = `${file}.tmp`; fsApi.mkdirSync(dir, { recursive: true }); fsApi.writeFileSync(tmp, JSON.stringify(map), { mode: 0o600 }); fsApi.renameSync(tmp, file); };
  const within = (promise) => new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('the protected store did not answer')), waitMs); Promise.resolve(promise).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); }); });
  function status() {
    try {
      if (!safeStorage) return { ok: false, reason: 'This computer has no protected store available to RT Abacus.' };
      if (platform === 'linux') { const b = safeStorage.getSelectedStorageBackend?.(); if (!b || b === 'basic_text' || b === 'unknown') return { ok: false, reason: 'This Linux desktop has no keyring running (GNOME Keyring or KWallet), so a remembered key would not really be protected.' }; }
      return { ok: true, reason: '' };
    } catch (e) { return { ok: false, reason: 'The protected store could not be checked.' }; }
  }
  // Lock a short text so that only this person on this computer can get it back. Rejects where no store really protects it.
  async function seal(text) {
    if (!status().ok) throw new Error('no protected store');
    if (!(await within(safeStorage.isAsyncEncryptionAvailable()))) throw new Error('no protected store');
    const sealed = await within(safeStorage.encryptStringAsync(text));
    if (platform === 'linux' && !['v11', 'v12'].includes(sealed.subarray(0, 3).toString('latin1'))) throw new Error('no protected store');
    return sealed;
  }
  async function unseal(sealed) {
    if (!status().ok) throw new Error('no protected store');
    const { result } = await within(safeStorage.decryptStringAsync(sealed));
    return result;
  }
  return {
    status,
    seal,
    unseal,
    has: (id) => isId(id) && typeof read()[id] === 'string',
    // Resolves when the key is sealed and written; rejects if there is no store that really protects it.
    async store(id, key) {
      if (!isId(id) || !Buffer.isBuffer(key) || key.length !== 32) throw new Error('bad key');
      if (!status().ok) throw new Error('no protected store');
      const before = forgotten.get(id) || 0, sealed = await seal(key.toString('base64'));
      if ((forgotten.get(id) || 0) !== before) return; // forgotten again while the store was answering
      const map = read(); map[id] = sealed.toString('base64'); write(map);
    },
    // The key, or null if nothing usable is remembered. Rejects if the store could not be opened: what is remembered is then kept.
    async load(id) {
      if (!isId(id) || !status().ok) return null; const sealed = read()[id]; if (typeof sealed !== 'string') return null;
      const key = Buffer.from(await unseal(Buffer.from(sealed, 'base64')), 'base64'); return key.length === 32 ? key : null;
    },
    remove(id) { if (!isId(id)) return; forgotten.set(id, (forgotten.get(id) || 0) + 1); const map = read(); if (id in map) { delete map[id]; write(map); } },
  };
}

module.exports = { makeKeychain };
