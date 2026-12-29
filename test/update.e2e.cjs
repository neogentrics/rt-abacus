'use strict';
// The owner's rule: an update never loses a way in. Books are set up with the released version, then opened by this one with the
// same app data: by the passphrase, by the recovery key, and by the passphrase remembered on the computer where there is a keyring.
// Recovery questions: set up by the released version if it has them and opened by this one; if it has none, set up by this one and
// opened again after a restart. They use a pretend keyring here (fake-keyring.cjs).
//   git worktree add ../rt-abacus-old v0.11.0   (then `npm ci` in it)
//   RTABACUS_OLD=../rt-abacus-old npm run test:update      (on Linux without a screen: xvfb-run -a ...)
// Every passphrase and amount here is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

assert.ok(process.env.RTABACUS_OLD, 'RTABACUS_OLD is the folder of the released version to update from');
const NEW = path.join(__dirname, '..'), OLD = path.resolve(process.env.RTABACUS_OLD);
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-update-')), profile = path.join(work, 'profile'), books = path.join(work, 'books.rtlg');
const PASS = 'purple giraffe eats lunch slowly';
const versionOf = (root) => JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
let app, win;

const fakeKeyring = require('./fake-keyring.cjs');
const PICKS = [0, 14, 24, 25, 30], ANSWERS = ['Sir Scorch', 'Pineapple', 'Red Meg', 'The turnip', 'Velvet Thunder'];
const hasQuestions = (root) => fs.existsSync(path.join(root, 'src', 'main', 'questions.js'));
async function byQuestions() {
  const { questions } = await call('questions.list');
  await win.click('#use-questions'); await win.waitForSelector('#q-box:not([hidden])');
  const two = await win.$$eval('#q-box .field label', (ls) => ls.map((l) => l.textContent));
  for (let i = 0; i < 2; i++) await win.locator('.q-given').nth(i).fill(ANSWERS[PICKS.indexOf(questions.indexOf(two[i]))]);
  await win.click('#unlock-go');
  await win.locator('#passphrase-window #change-later').click(); await win.locator('#questions-window #q-later').click(); await win.waitForSelector('#questions-window', { state: 'detached' });
  await opened('the recovery questions'); await toUnlock();
}
async function launch(root) {
  const env = { ...process.env, RTABACUS_TEST: '1', RTABACUS_FAST: '1', RTABACUS_USERDATA: profile }; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: require('electron'), args: [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  win = await app.firstWindow(); await win.waitForSelector('html[data-ready="1"]');
}
const call = (name, args = {}) => win.evaluate(async ([n, a]) => { const r = await window.abacus.call(n, a); if (!r.ok) throw new Error(`${n}: ${r.message}`); return r.value; }, [name, args]);
const opened = async (how) => { await win.waitForSelector('#add-tx'); assert.match(await win.textContent('body'), /\$1,234\.56/, `the money is there, opened by ${how}`); console.log(`ok  ${how}`); };
const toUnlock = async () => { await win.click('#lock'); await win.waitForSelector('#unlock-go'); };

(async () => {
  await launch(OLD);
  console.log(`set up with ${versionOf(OLD)}`);
  await win.click('#notice-ok'); await win.click('#new-books');
  await app.evaluate((_, p) => { globalThis.__rt.next = p; }, books); await win.click('#choose-place'); await win.waitForFunction(() => document.getElementById('where').textContent.includes('rtlg'));
  await win.getByLabel('Passphrase', { exact: true }).fill(PASS); await win.getByLabel('Type it again').fill(PASS);
  const remember = await win.locator('#remember').count() > 0; if (remember) await win.check('#remember');
  await win.click('#create-go'); await win.waitForSelector('.recovery-key');
  const groups = await win.$$eval('.rk-group', (g) => g.map((x) => x.textContent)), key = groups.join('-');
  await win.getByLabel('Last group of the recovery key').fill(groups[groups.length - 1]); await win.click('#recovery-confirm'); await win.waitForSelector('#add-tx');
  const ledgerId = (await call('books.get')).ledgers[0].id;
  await call('account.add', { ledgerId, name: 'Checking', type: 'checking', openedOn: '2026-01-01', openingText: '1234.56' });
  if (hasQuestions(OLD)) { await fakeKeyring(app); await call('questions.save', { picks: PICKS, answers: ANSWERS }); }
  await win.click('#open-theme'); await win.getByLabel('Text size').selectOption('large');
  // Dusk is gone from the theme in 0.12.4: someone who had it must land on its new name and be told once
  const dusk = win.getByRole('radio', { name: /^Dusk/ }), had = await dusk.count() > 0; if (had) { await dusk.click(); await win.waitForFunction(() => document.documentElement.dataset.theme === 'dusk'); await win.waitForTimeout(500); }
  await win.click('#theme-done');
  const size = () => win.evaluate(() => getComputedStyle(document.body).fontSize), big = await size();
  await app.close();

  await launch(NEW);
  if (hasQuestions(OLD)) await fakeKeyring(app);
  console.log(`opened with ${versionOf(NEW)}`);
  if (versionOf(NEW) !== versionOf(OLD)) { await win.waitForSelector('#whatsNew[open]'); await win.keyboard.press('Escape'); await win.waitForSelector('#whatsNew[open]', { state: 'detached' }); console.log("ok  what's new was shown"); }
  assert.equal(await win.locator('.recent-item').count(), 1, 'the recent list carried over');
  assert.equal(await size(), big, 'the text size carried over');
  if (had) { await win.waitForFunction(() => document.documentElement.dataset.theme === 'plum'); assert.match(await win.textContent('#notify'), /Plum/); assert.equal((await call('state.get')).settings.choice.theme, 'plum', 'saved, so it is told once'); console.log('ok  Dusk became Plum, and said so'); }
  assert.equal(await win.locator('#notice-ok').count(), 0, 'the notice is not asked again');
  await win.click('.recent-item'); await win.waitForSelector('#unlock-go');
  if (remember) { await win.click('#open-remembered'); await opened('the remembered passphrase'); await toUnlock(); }
  else console.log('--  remembered passphrase: not tried, there is no keyring here');
  await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await opened('the passphrase'); await toUnlock();
  if (hasQuestions(OLD)) await byQuestions();
  await win.click('#use-key'); await win.getByLabel('Recovery key').fill(key); await win.click('#unlock-go');
  const later = win.locator('#passphrase-window #change-later'); if (await later.waitFor({ timeout: 5000 }).then(() => true, () => false)) await later.click();
  await opened('the recovery key');
  if (!hasQuestions(OLD)) {
    // the released version has no questions: set them up on the books it made, and open by them after a restart
    await app.close(); await launch(NEW); await fakeKeyring(app);
    await win.click('.recent-item'); await win.waitForSelector('#unlock-go'); await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await opened('the passphrase, after a restart');
    await call('questions.save', { passphrase: PASS, picks: PICKS, answers: ANSWERS });
    await app.close(); await launch(NEW); await fakeKeyring(app);
    await win.click('.recent-item'); await win.waitForSelector('#unlock-go'); await byQuestions();
  }
  await app.close(); fs.rmSync(work, { recursive: true, force: true });
})().catch(async (e) => { console.log('FAILED', e.message); try { await app.close(); } catch { /* already gone */ } process.exit(1); });
