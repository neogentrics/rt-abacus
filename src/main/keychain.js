'use strict';
// "Remember on this PC": the FILE KEY (never the passphrase), sealed by the operating system's own protected store (Electron's
// safeStorage: Windows DPAPI, the macOS Keychain, a Linux keyring) and kept in a small file in the app's own folder.
//
// Only where that store is real. On a Linux desktop with no keyring running, Electron falls back to a plain-text "basic_text"
// backend that protects nothing; there the option is not offered at all (found in step zero: backend "basic_text", encryption
// unavailable). Where it is offered, it protects against another person's account on the same PC, not against another program
// running as the same person: the screen says so.
const path = require('node:path');

function makeKeychain({ safeStorage, dir, fsApi = require('node:fs'), platform = process.platform }) {
  const file = path.join(dir, 'remembered.json'), isId = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
  const read = () => { try { const j = JSON.parse(fsApi.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
  const write = (map) => { const tmp = `${file}.tmp`; fsApi.mkdirSync(dir, { recursive: true }); fsApi.writeFileSync(tmp, JSON.stringify(map), { mode: 0o600 }); fsApi.renameSync(tmp, file); };
  function status() {
    try {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) return { ok: false, reason: 'This computer has no protected store available to RT Abacus.' };
      if (platform === 'linux') { const b = safeStorage.getSelectedStorageBackend?.(); if (!b || b === 'basic_text' || b === 'unknown') return { ok: false, reason: 'This Linux desktop has no keyring running (GNOME Keyring or KWallet), so a remembered key would not really be protected.' }; }
      return { ok: true, reason: '' };
    } catch (e) { return { ok: false, reason: 'The protected store could not be checked.' }; }
  }
  return {
    status,
    has: (id) => isId(id) && typeof read()[id] === 'string',
    store(id, key) {
      if (!isId(id) || !Buffer.isBuffer(key) || key.length !== 32) throw new Error('bad key');
      if (!status().ok) throw new Error('no protected store');
      const map = read(); map[id] = safeStorage.encryptString(key.toString('base64')).toString('base64'); write(map);
    },
    load(id) {
      if (!isId(id) || !status().ok) return null; const sealed = read()[id]; if (typeof sealed !== 'string') return null;
      try { const key = Buffer.from(safeStorage.decryptString(Buffer.from(sealed, 'base64')), 'base64'); return key.length === 32 ? key : null; } catch { return null; }
    },
    remove(id) { if (!isId(id)) return; const map = read(); if (id in map) { delete map[id]; write(map); } },
  };
}

module.exports = { makeKeychain };
