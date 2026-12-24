'use strict';
// Shared by the tests: the real pinned modules, quick key settings, a fresh folder, and a controllable clock and timers.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vault = require('../src/main/modules/recon-vault/vault.js');
const money = require('../src/main/modules/recon-money/money.js');
const L = require('../src/main/modules/recon-ledger/ledger.js');
const schedule = require('../src/main/modules/recon-schedule/schedule.js');
const { Session } = require('../src/main/session.js');

const FAST = { logN: 14, r: 8, p: 1 }; // the smallest the limits allow (16 MiB), so the tests run in seconds
const PASS = 'correct horse battery staple';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-'));

// Timers that only fire when the test says so.
function fakeTimers() {
  let id = 0, t = 0; const pending = new Map();
  return {
    set(fn, ms) { const k = ++id; pending.set(k, { fn, at: t + ms }); return k; },
    clear(k) { pending.delete(k); },
    advance(ms) { t += ms; for (const [k, p] of [...pending]) if (p.at <= t) { pending.delete(k); p.fn(); } },
    count: () => pending.size,
  };
}
function fakeKeychain({ ok = true } = {}) {
  const map = new Map(), own = require('node:crypto').randomBytes(32); // each pretend computer locks with its own key
  const box = (decrypt, iv, bytes) => { const c = require('node:crypto')[decrypt ? 'createDecipheriv' : 'createCipheriv']('aes-256-ctr', own, iv); return Buffer.concat([c.update(bytes), c.final()]); };
  const seal = async (text) => { const iv = require('node:crypto').randomBytes(16); return Buffer.concat([iv, box(false, iv, Buffer.from(`ok:${text}`))]); };
  const unseal = async (sealed) => { const text = box(true, sealed.subarray(0, 16), sealed.subarray(16)).toString(); if (!text.startsWith('ok:')) throw new Error('not sealed here'); return text.slice(3); };
  return { seal, unseal, status: () => (ok ? { ok: true, reason: '' } : { ok: false, reason: 'No protected store here.' }), has: (id) => map.has(id), store: async (id, key) => { map.set(id, Buffer.from(key)); }, load: async (id) => (map.has(id) ? Buffer.from(map.get(id)) : null), remove: (id) => map.delete(id), map };
}
function makeSession(over = {}) {
  const events = [], timers = over.timers || fakeTimers(), waits = [];
  const session = new Session({ vault, L, money, schedule, params: FAST, timers, wait: async (ms) => { waits.push(ms); }, onEvent: (e) => events.push(e), keychain: over.keychain === undefined ? fakeKeychain() : over.keychain, ...over });
  return { session, events, timers, waits };
}

module.exports = { fs, os, path, vault, money, L, FAST, PASS, tmp, fakeTimers, fakeKeychain, makeSession, Session };
