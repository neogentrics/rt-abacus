'use strict';
// The two things that lean on the computer's own protected store, tried against the real one (Windows DPAPI, the macOS Keychain, a
// Linux keyring): recovery questions, and the passphrase remembered on this computer. Each is set up, the app is closed, started
// again and used. No pretend keyring here.
//   npm run test:store      RTABACUS_NEED_STORE=1 makes "there is no store here" a failure (for build machines that have one).
// Every passphrase and answer is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..'), work = fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-store-')), profile = path.join(work, 'profile'), books = path.join(work, 'books.rtlg');
const PASS = 'purple giraffe eats lunch slowly';
const PICKS = [0, 14, 24, 25, 30], ANSWERS = ['Sir Scorch', 'Pineapple', 'Red Meg', 'The turnip', 'Velvet Thunder'];
let app, win;

async function launch() {
  const env = { ...process.env, RTABACUS_TEST: '1', RTABACUS_FAST: '1', RTABACUS_USERDATA: profile }; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: require('electron'), args: [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  app.process().stderr.on('data', (d) => { if (/rtabacus:/.test(String(d))) process.stdout.write(`[main] ${d}`); });
  win = await app.firstWindow(); await win.waitForSelector('html[data-ready="1"]');
}
const call = (name, args = {}) => win.evaluate(async ([n, a]) => { const r = await window.abacus.call(n, a); if (!r.ok) throw new Error(`${n}: ${r.message}`); return r.value; }, [name, args]);
const recent = async () => { await win.click('.recent-item'); await win.waitForSelector('#unlock-go'); };
const again = async () => { await app.close(); await launch(); await recent(); };

(async () => {
  await launch();
  await win.click('#notice-ok'); await win.click('#new-books');
  await app.evaluate((_, p) => { globalThis.__rt.next = p; }, books); await win.click('#choose-place'); await win.waitForFunction(() => document.getElementById('where').textContent.includes('rtlg'));
  await win.getByLabel('Passphrase', { exact: true }).fill(PASS); await win.getByLabel('Type it again').fill(PASS); await win.click('#create-go'); await win.waitForSelector('.recovery-key');
  const groups = await win.$$eval('.rk-group', (g) => g.map((x) => x.textContent)); await win.getByLabel('Last group of the recovery key').fill(groups[groups.length - 1]); await win.click('#recovery-confirm'); await win.waitForSelector('#add-tx');
  const { keychain } = await call('state.get');
  if (!keychain.ok) {
    console.log(`--  nothing tried: ${keychain.reason}`); await app.close(); fs.rmSync(work, { recursive: true, force: true });
    if (process.env.RTABACUS_NEED_STORE) { console.log('FAILED: a protected store was expected here'); process.exit(1); }
    return;
  }
  const box = win.locator('#questions-window'); await box.waitFor();
  for (let i = 0; i < 5; i++) { await box.locator('.q-pick').nth(i).selectOption(String(PICKS[i])); await box.locator('.q-answer').nth(i).fill(ANSWERS[i]); }
  await win.click('#q-save'); await win.waitForSelector('#questions-window', { state: 'detached', timeout: 90000 }); console.log('ok  questions saved in the real protected store');
  await call('remember.set', { enabled: true }); assert.equal((await call('state.get')).remembered, true); console.log('ok  passphrase remembered in the real protected store');

  await again(); await win.click('#open-remembered'); await win.waitForSelector('#add-tx'); console.log('ok  after a restart: opened by the remembered passphrase');
  await again();
  const { questions } = await call('questions.list');
  await win.click('#use-questions'); await win.waitForSelector('#q-box:not([hidden])');
  const two = await win.$$eval('#q-box .field label', (ls) => ls.map((l) => l.textContent));
  for (let i = 0; i < 2; i++) await win.locator('.q-given').nth(i).fill(ANSWERS[PICKS.indexOf(questions.indexOf(two[i]))]);
  await win.click('#unlock-go'); await win.locator('#passphrase-window #change-later').click(); await win.locator('#questions-window #q-later').click(); await win.waitForSelector('#questions-window', { state: 'detached' }); await win.waitForSelector('#add-tx');
  console.log('ok  after a restart: opened by two of the recovery questions');
  await app.close(); fs.rmSync(work, { recursive: true, force: true });
})().catch(async (e) => { console.log('FAILED', e.message); try { await app.close(); } catch { /* already gone */ } process.exit(1); });
