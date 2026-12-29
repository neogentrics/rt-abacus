'use strict';
// Update checks are off until the person says yes. These tests prove it without a network: the updater is a made-up one.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeSettings } = require('../src/main/settings');
const { makeUpdates, HOSTS, HOST_RULES } = require('../src/main/updates');
const { menuTemplate } = require('../src/main/menu');

function fakeUpdater() {
  const calls = { started: 0, checks: 0, installs: 0, cancels: 0, options: null };
  class Fake { constructor(onStatus, options) { calls.options = options; this.onStatus = onStatus; this.status = { state: 'idle' }; }
    start() { calls.started++; } async check() { calls.checks++; return calls.next || { state: 'current', version: '0.2.0' }; } installNow() { calls.installs++; return true; } cancelRestart() { calls.cancels++; } }
  return { Fake, calls };
}
const rig = (env = {}) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-upd-')); const settings = makeSettings({ dir }); const f = fakeUpdater(), sent = []; let t = 1000; const clock = { now: () => t, tick: (ms) => { t += ms; } };
  const updates = makeUpdates({ settings, Updater: f.Fake, send: (s) => sent.push(s), env, now: clock.now }); return { settings, updates, ...f, sent, clock }; };

test('off by default: nothing starts, nothing is allowed out', () => {
  const r = rig(); assert.equal(r.settings.get().updateChecks, false); r.updates.start(); assert.equal(r.calls.started, 0, 'the updater is not even created');
  for (const u of ['https://api.github.com/repos/neogentrics/rt-abacus/releases/latest', 'https://github.com/neogentrics/rt-abacus/releases/download/x/y', 'https://example.com/']) assert.equal(r.updates.allows(u), false, u);
});
test('on: the updater starts once, and only GitHub is allowed', () => {
  const r = rig(); r.settings.set({ updateChecks: true }); r.updates.start(); r.updates.start(); assert.equal(r.calls.started, 1);
  assert.equal(r.calls.options.owner, 'neogentrics'); assert.equal(r.calls.options.repo, 'rt-abacus'); assert.equal(r.calls.options.disableEnv, 'RTABACUS_DISABLE_UPDATES');
  for (const u of ['https://api.github.com/repos/neogentrics/rt-abacus/releases/latest', 'https://github.com/neogentrics/rt-abacus/releases/download/v0.2.1/a.exe', 'https://release-assets.githubusercontent.com/github-production-release-asset/1']) assert.equal(r.updates.allows(u), true, u);
  for (const u of ['http://api.github.com/x', 'https://github.com.evil.example/x', 'https://evilgithub.com/x', 'https://api.github.com.evil.example/', 'https://example.com/', 'file:///C:/x', 'https://githubusercontent.com/x', 'ftp://github.com/x']) assert.equal(r.updates.allows(u), false, u);
});
test('"Check now" with the setting off is one yes: it opens a short window, then shuts it', async () => {
  const r = rig(); assert.equal(r.updates.allows('https://api.github.com/x'), false);
  r.calls.next = { state: 'available', version: '0.2.1', url: 'https://github.com/neogentrics/rt-abacus/releases/tag/v0.2.1' };
  let during; const orig = r.Fake.prototype.check; r.Fake.prototype.check = async function () { during = r.updates.allows('https://api.github.com/x'); return orig.call(this); };
  const res = await r.updates.check(); assert.equal(during, true, 'allowed while the one check runs'); assert.equal(res.state, 'available'); assert.equal(r.updates.allows('https://api.github.com/x'), false, 'shut again afterwards'); assert.equal(r.calls.started, 0, 'no timers, no download: it only tells');
  assert.equal(r.updates.pageUrl(), 'https://github.com/neogentrics/rt-abacus/releases/tag/v0.2.1'); assert.deepEqual(r.sent.at(-1).state, 'available');
});
test('the switch in the environment turns it all off, even after a yes', async () => {
  const r = rig({ RTABACUS_DISABLE_UPDATES: '1' }); r.settings.set({ updateChecks: true }); r.updates.start(); assert.equal(r.calls.started, 0); assert.equal(r.updates.allows('https://api.github.com/x'), false);
  assert.deepEqual(await r.updates.check(), { state: 'off' }); assert.equal(r.calls.checks, 0); assert.equal(r.updates.status().disabledByEnv, true);
});
test('a page address can never be used to open the download page elsewhere', () => {
  const r = rig(); r._ = null; r.updates._emit({ state: 'available', version: '9', url: 'https://evil.example/download' }); assert.equal(r.updates.pageUrl(), 'https://github.com/neogentrics/rt-abacus/releases/latest');
});
test('restart goes through the updater, and keeping a window open cancels it', () => {
  const r = rig(); assert.equal(r.updates.installNow(), false, 'no updater yet'); r.settings.set({ updateChecks: true }); r.updates.start(); assert.equal(r.updates.installNow(), true); r.updates.cancelRestart(); assert.equal(r.calls.installs, 1); assert.equal(r.calls.cancels, 1);
});
test('the setting is a real boolean and survives a restart; junk is ignored', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-upd-')); const a = makeSettings({ dir }); a.set({ updateChecks: 'yes' }); assert.equal(a.get().updateChecks, false); a.set({ updateChecks: true }); assert.equal(makeSettings({ dir }).get().updateChecks, true);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ updateChecks: 1 })); assert.equal(makeSettings({ dir }).get().updateChecks, false);
});
test('the name rules let in GitHub and nothing else, and the menu offers restart only when ready', () => {
  assert.match(HOST_RULES, /^MAP \* ~NOTFOUND(, EXCLUDE [a-z.*-]+)+$/); assert.ok(HOSTS.test('https://github.com/x'));
  const labels = (update) => menuTemplate({ send() {}, about() {}, update })[3].submenu.map((i) => i.label).filter(Boolean);
  assert.ok(!labels({ state: 'idle' }).some((l) => /Restart/.test(l))); assert.ok(labels({ state: 'ready', version: '0.2.1' }).some((l) => /Restart to Update \(0\.2\.1\)/.test(l))); assert.ok(labels(null).some((l) => /Check for &Updates/.test(l)));
});

test('on a Windows the app does not support, no update is asked for and the person is told why (the real shared updater)', async () => {
  const { Updater } = require('../src/main/core/updater/updater'), asked = [];
  const electron = { app: { isPackaged: true, getVersion: () => '0.4.0' }, net: { fetch: () => { asked.push('fetch'); throw new Error('no'); } } };
  const at = (build) => new Updater(() => {}, { owner: 'neogentrics', repo: 'rt-abacus', appName: 'RT Abacus', electron, system: { platform: 'win32', env: { RECON_TEST_WINDOWS_BUILD: build, RECON_TEST_WINDOWS_TYPE: 'Client' } } });
  const old = at('19044'); old.start(); const got = await old.check({ silent: false });
  assert.equal(got.state, 'unsupported'); assert.match(got.message, /^RT Abacus needs Windows 10 version 22H2 .*build 19044\.$/); assert.deepEqual(asked, [], 'nothing was asked');
  assert.equal(at('19045').unsupported(), null);
});

test('a portable file says why and closes on an unsupported Windows; an installed copy is never stopped', () => {
  const { refusePortable } = require('../src/main/core/system-check/system-check'), done = [];
  const app = { exit: (code) => done.push(code), getName: () => 'x' }, dialog = { showErrorBox: (title, text) => done.push(text) };
  const old = { RECON_TEST_WINDOWS_BUILD: '19044', RECON_TEST_WINDOWS_TYPE: 'Client' };
  assert.equal(refusePortable({ app, dialog, name: 'RT Abacus', env: old, platform: 'win32' }), false, 'installed'); assert.deepEqual(done, []);
  assert.equal(refusePortable({ app, dialog, name: 'RT Abacus', env: { ...old, PORTABLE_EXECUTABLE_DIR: 'x' }, platform: 'win32' }), true); assert.match(done[0], /^RT Abacus needs/); assert.equal(done[1], 1633);
});

