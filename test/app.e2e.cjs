'use strict';
// The app used as a person uses it, in the real window: making books, the recovery key, accounts, categories, transactions with parts,
// transfers, voiding, undo, locking and opening again after a restart, and what the page can NOT do.
//   npm run test:app          (on Linux without a screen: xvfb-run -a npm run test:app)
// Screenshots go to RTABACUS_SHOTS (if set) so the look can be checked by eye. Every passphrase and amount here is made up.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const { _electron: electron } = require('playwright-core');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-e2e-')), books = path.join(os.tmpdir(), `rtabacus-e2e-${process.pid}.rtlg`);
const shots = process.env.RTABACUS_SHOTS; if (shots) fs.mkdirSync(shots, { recursive: true });
const PASS = 'purple giraffe eats lunch slowly', errors = [];
let app, win;

async function launch() {
  const env = { ...process.env, RTABACUS_TEST: '1', RTABACUS_FAST: '1', RTABACUS_USERDATA: profile }; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: require('electron'), args: [root, ...(process.platform === 'linux' ? ['--no-sandbox'] : [])], env });
  app.process().stdout.on('data', (d) => { if (process.env.RTABACUS_LOG) process.stdout.write(`[main] ${d}`); }); app.process().stderr.on('data', (d) => { if (process.env.RTABACUS_LOG || /rtabacus:/.test(String(d))) process.stderr.write(`[main] ${d}`); });
  win = await app.firstWindow();
  win.on('pageerror', (err) => errors.push(err.message)); win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.waitForSelector('html[data-ready="1"]'); await win.setViewportSize({ width: 1200, height: 800 });
}
// what a look leaves plain, looked for wherever a picture is taken: every screen and most pop-ups (recon-theme's own check)
const plain = new Map();
// in sight: the point at its middle is the thing itself, not something lying over it or beyond the window's edge
const seen = (sel) => win.$eval(sel, (el) => { const r = el.getBoundingClientRect(), at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return at === el || el.contains(at); });
const seenInSmallWindow = async (sel) => {
  await win.setViewportSize({ width: 900, height: 560 }); const ok = await seen(sel); await win.setViewportSize({ width: 1200, height: 800 });
  assert.ok(ok, `${sel} is in sight without scrolling`);
};
const picture = async (name) => { if (shots) await win.screenshot({ path: path.join(shots, `${name}.png`) }); };
const contrast = async (name) => { if (process.env.RTABACUS_CONTRAST) await require('./contrast.cjs').measure(win, name); }; // text readable in each theme
const shot = async (name) => { await contrast(name); await picture(name); const checkLooks = (await import('../src/renderer/shared/theme/look-check.js')).checkLooks; for (const x of await win.evaluate(checkLooks)) if (!plain.has(x.part)) plain.set(x.part, `${x.part} on ${name}: ${x.looks.join(' ')}; ${x.do}`); if (process.env.RTABACUS_KEYS) await require('./keyboard.cjs').measure(win, name); };
const next = (p) => app.evaluate((_, x) => { globalThis.__rt.next = x; }, p);
// A failure on a build server can only be read from its log: say what was on the screen.
async function onScreen() {
  try { console.log('on screen:', await win.evaluate(() => JSON.stringify({ title: document.title, focus: document.activeElement?.id, dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => d.querySelector('h2')?.textContent), page: document.getElementById('root')?.innerText.slice(0, 500) }))); } catch (e) { console.log('the page could not be read:', e.message); }
  console.log('page errors:', JSON.stringify(errors));
}
const step = async (name, fn) => { try { await fn(); } catch (e) { console.log('failed -', name); await onScreen(); throw e; } console.log('ok -', name); };
const rows = () => win.$$eval('#tx-table tbody tr', (trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean))); // empty cells (no memo) are left out
const side = () => win.$$eval('.acct', (bs) => bs.map((b) => b.textContent.trim().replace(/\s+/g, ' ')));
const pick = async (locator, text) => { const v = await locator.evaluate((sel, t) => [...sel.options].find((o) => o.textContent.replace(/\u00a0/g, '').trim() === t)?.value, text); assert.ok(v !== undefined, `no option ${text}`); await locator.selectOption(v); };
const dlg = () => win.locator('dialog[open]');
async function addAccount(name, type, opening, currency) {
  await win.click('#add-account'); await dlg().getByLabel('Account name').fill(name); if (type) await pick(dlg().getByLabel('Type'), type); if (currency) await dlg().getByLabel('Currency').selectOption(currency);
  await dlg().getByLabel('Opened on').fill('2026-01-01'); await dlg().getByLabel('Balance at that date').fill(opening || ''); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
}
// Every control on screen has a name a screen reader can say.
async function namedControls(where) {
  const bad = await win.$$eval('input:not([type=hidden]):not([type=checkbox]):not([type=radio]), select, textarea, button', (els) => els.filter((e) => e.offsetParent !== null).filter((e) => !(e.labels?.length || e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.textContent.trim() || e.title)).map((e) => e.outerHTML.slice(0, 80)));
  assert.deepEqual(bad, [], `unnamed controls on ${where}`);
}

(async () => {
  await launch();

  // a file with two sets asks which to open after unlocking; most steps only want to get past that
  const pastChooser = async () => { if (await win.locator('.choose-set').count()) { await win.keyboard.press('Escape'); await win.waitForSelector('.choose-set', { state: 'detached' }); } };
  await step('first run: the plain notice, then the welcome screen', async () => {
    await win.waitForSelector('#notice-ok'); assert.match(await dlg().textContent(), /not give financial, tax or legal advice/); assert.equal(await win.isChecked('#update-first'), false, 'update checks are off unless the person ticks the box'); assert.match(await dlg().textContent(), /Nothing is sent anywhere unless you tick/); await shot('00-notice'); await win.click('#notice-ok'); await win.waitForFunction(() => !document.querySelector('dialog[open]')); assert.equal((await win.evaluate(() => window.abacus.call('state.get'))).value.settings.updateChecks, false, 'saying I understand is not a yes to update checks');
    assert.equal(await win.textContent('h1'), 'Your books', 'the name is in the title bar, not repeated in the window'); await shot('01-welcome'); await namedControls('welcome');
  });
  await step('making books: a weak passphrase is refused in plain words, a good one makes the file', async () => {
    await win.click('#new-books'); await namedControls('create');
    await win.click('#create-back'); await win.waitForSelector('#new-books'); assert.equal(await dlg().count(), 0, 'an untouched form just closes'); await win.click('#new-books');
    await win.getByLabel('Passphrase', { exact: true }).fill('half typed'); await win.click('#create-back'); await win.waitForSelector('#discard-no'); await win.click('#discard-no'); assert.equal(await win.getByLabel('Passphrase', { exact: true }).inputValue(), 'half typed', 'keep editing keeps it');
    await win.keyboard.press('Escape'); await win.click('#discard-yes'); await win.waitForSelector('#new-books'); await win.click('#new-books');
    await win.click('#create-go'); assert.match(await win.textContent('#create-error'), /Choose where/);
    await next(books); await win.click('#choose-place'); await win.waitForFunction(() => document.getElementById('where').textContent.includes('rtlg'));
    assert.match(await win.textContent('#where'), /rtlg, in .+\./, 'the folder is shown'); assert.equal(await win.isChecked('#starter-categories'), true); assert.equal(await win.isChecked('#starter-holidays'), true); await win.uncheck('#starter-categories'); await win.uncheck('#starter-holidays');
    await win.$eval('main.screen', (el) => { el.scrollTop = 0; }); await seenInSmallWindow('#create-go'); await seenInSmallWindow('.create-form h2');
    await win.getByLabel('Passphrase', { exact: true }).fill('short'); await win.getByLabel('Type it again').fill('short'); await win.click('#create-go');
    assert.match(await win.locator('.field-error').allTextContents().then((a) => a.join(' ')), /at least 12 characters/); await shot('02-create-weak');
    await win.getByLabel('Passphrase', { exact: true }).fill(PASS); await win.getByLabel('Type it again').fill(PASS + 'x'); await win.click('#create-go'); assert.match(await win.locator('.field-error').allTextContents().then((a) => a.join(' ')), /not the same/); assert.ok(await seen('.field-error:not(:empty)'), 'the message is not hidden behind the buttons');
    await win.getByLabel('Type it again').fill(PASS); await win.waitForFunction(() => /Strength: (good|strong)/.test(document.getElementById('strength').textContent)); await shot('03-create');
    await win.click('#create-go'); await win.waitForSelector('.recovery-key');
  });
  let recoveryKey;
  await step('the recovery key is shown once and must be confirmed with its last group', async () => {
    const groups = await win.$$eval('.rk-group', (g) => g.map((x) => x.textContent)); assert.equal(groups.length, 8); recoveryKey = groups.join('-'); assert.match(recoveryKey, /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/); await shot('04-recovery'); await namedControls('recovery');
    await win.getByLabel('Last group of the recovery key').fill('AAAA'); await win.click('#recovery-confirm'); assert.match(await win.locator('.field-error').allTextContents().then((a) => a.join(' ')), /not the last group/);
    await win.click('#recovery-save'); await win.waitForFunction(() => /Saved/.test(document.getElementById('recovery-status').textContent)); const saved = await app.evaluate(() => globalThis.__rt.texts.at(-1)); assert.ok(saved.text.includes(recoveryKey) && saved.text.includes('.rtlg'), 'the saved text holds the key and the file name');
    await win.getByLabel('Last group of the recovery key').fill(groups[7].toLowerCase()); await win.click('#recovery-confirm'); await win.waitForSelector('#add-tx');
    assert.ok(!(await win.content()).includes(recoveryKey), 'the key is gone from the page once confirmed');
    // a computer with a protected store (Windows) offers recovery questions now; one without (a Linux build machine) does not
    if ((await win.evaluate(() => window.abacus.call('state.get'))).value.keychain.ok) { await win.click('#questions-window #q-later'); await win.waitForSelector('#questions-window', { state: 'detached' }); }
  });
  await step('accounts and categories', async () => {
    await shot('05-empty-books'); await addAccount('Checking', 'Checking', '1,000.00'); await addAccount('Savings', 'Savings', ''); await addAccount('Visa', 'Credit card', '-250.00'); await addAccount('UK bank', 'Checking', '50.00', 'GBP');
    const s = await side(); assert.equal(s.length, 5);
    assert.match(s[1], /Checking.*\$1,000\.00/); assert.match(s[3], /Visa.*-\$250\.00/); assert.match(s[4], /UK bank.*£50\.00/); assert.equal(await win.locator('.acct.row-selected').count(), 1);
    await win.click('#open-categories'); await dlg().getByLabel('New category').fill('Food'); await win.click('#cat-add'); await dlg().getByLabel('New category').fill('Pay'); await dlg().getByLabel('Kind').selectOption('income'); await win.click('#cat-add');
    await dlg().getByLabel('Kind').selectOption('expense'); await dlg().getByLabel('New category').fill('Groceries'); await pick(dlg().getByLabel('Inside (optional)'), 'Food'); await win.click('#cat-add'); assert.match(await dlg().locator('.cat-list').textContent(), /Food[\s\S]*Groceries/); await shot('06-categories'); await dlg().getByRole('button', { name: 'Done' }).click();
  });
  await step('a transaction: typed amounts are checked in plain words, then it is added with its category', async () => {
    await win.click('.acct >> text=Checking'); await win.click('#add-tx'); await namedControls('add transaction'); await seenInSmallWindow('#form-save');
    await win.keyboard.press('Escape'); await win.waitForSelector('dialog[open]', { state: 'detached' }); // nothing typed: Esc just closes
    await win.click('#add-tx'); await dlg().getByLabel('Payee').fill('Half a thought'); await win.keyboard.press('Escape'); await win.click('#discard-no'); assert.equal(await dlg().getByLabel('Payee').inputValue(), 'Half a thought', 'Esc asks, and keep editing keeps it');
    await dlg().getByRole('button', { name: 'Cancel' }).click(); await win.click('#discard-no'); assert.equal(await dlg().count(), 1, 'Cancel asks too');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await win.click('#discard-no'); assert.equal(await dlg().getByLabel('Payee').inputValue(), 'Half a thought', 'closing the window asks, and nothing closes');
    await dlg().getByRole('button', { name: 'Cancel' }).click(); await win.click('#discard-yes'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    await win.click('#add-tx'); await dlg().getByRole('radio', { name: 'Money in' }).click(); await win.keyboard.press('Escape'); await win.click('#discard-yes'); await win.waitForSelector('dialog[open]', { state: 'detached' }); // a changed choice counts
    await win.click('#add-tx');
    await dlg().getByLabel('Amount', { exact: true }).fill('-5'); await win.click('#form-save'); assert.match(await win.locator('.field-error').allTextContents().then((a) => a.join(' ')), /without a sign/);
    await dlg().getByLabel('Amount', { exact: true }).fill('12.345'); await win.click('#form-save'); assert.match(await win.locator('.field-error').allTextContents().then((a) => a.join(' ')), /2 decimal places/);
    await dlg().getByLabel('Amount', { exact: true }).fill('45.67'); await dlg().getByLabel('Payee').fill('Grocer'); await pick(dlg().getByLabel('Category'), 'Groceries'); await dlg().getByLabel('Date').fill('2026-03-05'); await shot('07-add-transaction'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    const r = await rows(); assert.equal(r.length, 2); assert.match(r[0].join(' '), /Mar 5, 2026 Grocer Food › Groceries -\$45\.67 \$954\.33/); assert.match(r[1].join(' '), /Opening balance \$1,000\.00/);
  });
  await step('a transaction split between categories, and money coming in', async () => {
    await win.click('#add-tx'); await dlg().getByLabel('Amount', { exact: true }).fill('30.00'); await win.click('#split-toggle'); const parts = dlg().locator('.part'); await pick(parts.nth(0).locator('select'), 'Groceries'); await parts.nth(0).locator('input').fill('30.00'); await pick(parts.nth(1).locator('select'), 'Food'); await parts.nth(1).locator('input').fill('12.50');
    await dlg().getByLabel('Payee').fill('Market'); await dlg().getByLabel('Date').fill('2026-03-06'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    let r = await rows(); assert.match(r[0].join(' '), /Market Split -\$42\.50 \$911\.83/);
    await win.click('#add-tx'); await dlg().getByRole('radio', { name: 'Money in' }).click(); await dlg().getByLabel('Amount', { exact: true }).fill('2,500.00'); await dlg().getByLabel('Payee').fill('Employer'); await pick(dlg().getByLabel('Category'), 'Pay'); await dlg().getByLabel('Date').fill('2026-03-07'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    r = await rows(); assert.match(r[0].join(' '), /Employer Income › Pay|Employer Pay \$2,500\.00 \$3,411\.83/); assert.equal(await win.locator('td.in').count(), 2, 'money in is marked (the opening balance and the wage)');
  });
  await step('transfers, also between currencies', async () => {
    await win.click('#add-transfer'); await pick(dlg().getByLabel('To'), 'Savings (USD, Personal)'); await dlg().getByLabel('Amount', { exact: true }).fill('200.00'); await dlg().getByLabel('Date').fill('2026-03-08'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    assert.match((await side()).join('|'), /Savings.*\$200\.00/); assert.match((await rows())[0].join(' '), /Transfer.*-\$200\.00/);
    await win.click('#add-transfer'); await pick(dlg().getByLabel('To'), 'UK bank (GBP, Personal)'); assert.equal(await dlg().getByLabel('Amount that arrived (GBP)').isVisible(), true, 'across currencies the amount that arrived is asked for'); await dlg().getByLabel('Amount taken out (USD)').fill('100.00'); await win.click('#form-save'); assert.match(await win.locator('.field-error').allTextContents().then((a) => a.join(' ')), /There is no saved rate for that day/);
    await dlg().getByLabel('Amount that arrived (GBP)').fill('79.00'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' }); assert.match((await side()).join('|'), /UK bank.*£129\.00/);
  });
  await step('voiding keeps the record out of the numbers; restoring brings it back; undo takes the last change back', async () => {
    const before = (await side()).join('|'); await win.locator('tr', { hasText: 'Market' }).getByRole('button', { name: /^Void/ }).click(); await dlg().getByLabel('Why?', { exact: false }).fill('entered twice'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    assert.equal((await rows()).some((r) => /Market/.test(r.join(' '))), false); assert.notEqual((await side()).join('|'), before); await win.check('#show-void'); await win.waitForFunction(() => document.querySelector('tr.is-void')); await shot('08-voided');
    await win.locator('tr.is-void').getByRole('button', { name: /^Restore/ }).click(); await win.waitForFunction(() => !document.querySelector('tr.is-void')); await win.uncheck('#show-void'); assert.equal((await side()).join('|'), before, 'restored: the balances are as they were');
    await win.click('#undo'); await win.waitForFunction(() => document.querySelector('#tx-table tbody tr td.payee')); assert.equal((await rows()).some((r) => /Market/.test(r.join(' '))), false, 'undo took back the restore, so it is voided again');
    await win.click('#undo'); assert.equal((await rows()).some((r) => /Market/.test(r.join(' '))), true, 'and again: the void is undone');
  });
  await step('search, and an account on its own with its running balance', async () => {
    await win.fill('#search', 'grocer'); await win.waitForFunction(() => document.querySelectorAll('#tx-table tbody tr').length === 1); await win.fill('#search', 'zzzz'); await win.waitForSelector('.empty'); assert.match(await win.textContent('.empty'), /Nothing matches/); await win.fill('#search', '');
    await win.click('.acct >> text=Savings'); const r = await rows(); assert.equal(r.length, 1); assert.match(r[0].join(' '), /Transfer \$200\.00 \$200\.00/); await win.click('#acct-all'); assert.ok((await rows()).length >= 5);
    // the keyboard keeps its place when a change redraws the list
    const tick = win.locator('#tx-table button[aria-label^="Cleared:"]').first(), label = await tick.getAttribute('aria-label'), was = await tick.getAttribute('aria-pressed');
    for (const next of [was === 'true' ? 'false' : 'true', was]) {
      await win.focus(`#tx-table button[aria-label="${label}"]`); await win.keyboard.press('Space'); await win.waitForFunction(([l, v]) => document.querySelector(`#tx-table button[aria-label="${l}"]`)?.getAttribute('aria-pressed') === v, [label, next]);
      await win.waitForTimeout(150); assert.equal(await win.evaluate(() => document.activeElement?.getAttribute('aria-label')), label, 'focus stays on the button that was pressed');
    }
  });
  await step('another set of books, for a business, kept apart', async () => {
    await win.selectOption('#ledger-select', '__new'); await dlg().getByLabel('Name').fill('Press'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    assert.equal(await win.inputValue('#ledger-select').then(async (v) => (await win.$eval('#ledger-select', (s) => s.selectedOptions[0].textContent))), 'Press (business)'); assert.match(await win.textContent('.empty'), /Start by adding an account/); await addAccount('Business checking', 'Checking', ''); assert.equal((await side()).length, 2);
    await win.selectOption('#ledger-select', { label: 'Personal' }); assert.ok((await side()).some((s) => /Checking/.test(s)) && !(await side()).some((s) => /Business checking/.test(s)));
  });
  await step('the sidebar heading follows the set of books that is chosen', async () => { assert.equal(await win.textContent('#side-title'), 'Personal'); await win.selectOption('#ledger-select', { label: 'Press (business)' }); assert.equal(await win.textContent('#side-title'), 'Press'); await win.selectOption('#ledger-select', { label: 'Personal' }); });
  await step('bills: add them, see what is coming and what will be short, pay, skip, and the calendar', async () => {
    const pad = (n) => String(n).padStart(2, '0'), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    await win.selectOption('#ledger-select', { label: 'Personal' }); await win.click('#view-bills'); await win.waitForSelector('#add-bill'); assert.match(await win.textContent('.empty'), /No bills yet/); await shot('13-bills-empty');
    const addBill = async (name, amount, date, repeat) => { await win.click('#add-bill'); await dlg().getByLabel('Name', { exact: true }).fill(name); await dlg().getByLabel('Amount', { exact: true }).fill(amount); await dlg().getByLabel('Paid from').selectOption({ label: 'Checking (USD)' });
      if (repeat) await dlg().getByLabel('How often').selectOption(repeat); await dlg().getByLabel('First due date').fill(date); await namedControls('add a bill'); await seenInSmallWindow('#form-save'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' }); };
    await win.click('#add-bill'); await dlg().getByLabel('Amount', { exact: true }).fill('-1'); await dlg().getByLabel('Name', { exact: true }).fill('Bad'); await win.click('#form-save'); await win.waitForFunction(() => /without a sign/.test(document.getElementById('form-error').textContent)); await win.keyboard.press('Escape'); await win.click('#discard-yes'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    await addBill('Rent', '800.00', inDays(10)); await addBill('Big repair plan', '99,000.00', inDays(20), 'yearly');
    await win.waitForSelector('#due-table'); assert.match(await win.textContent('#warnings'), /Big repair plan/); assert.match(await win.textContent('#warnings'), /short of \$99,000\.00/);
    assert.match(await win.textContent('#bill-table'), /Every month on the/); assert.match(await win.textContent('.set-aside'), /aside each month/); await shot('14-bills');
    const rentRow = win.locator('#due-table tr', { hasText: 'Rent' }).first(); await rentRow.getByRole('button', { name: /^Mark paid/ }).click(); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    await win.waitForFunction(() => /Paid /.test(document.querySelector('#due-table')?.textContent || ''));
    const repair = win.locator('#due-table tr', { hasText: 'Big repair' }); await repair.getByRole('button', { name: /^Skip/ }).click(); await win.waitForFunction(() => /Skipped/.test(document.querySelector('#due-table')?.textContent || '')); assert.equal(await win.locator('#warnings', { hasText: 'Big repair' }).count(), 0);
    await repair.getByRole('button', { name: /^Do not skip/ }).click(); await win.waitForSelector('#warnings');
    await win.click('#view-calendar'); await win.waitForSelector('#calendar'); if (!(await win.locator('.cal-item').count())) { await win.click('#cal-next'); await win.waitForSelector('.cal-item'); } await shot('15-calendar');
    await win.locator('.cal-item').first().click(); await dlg().getByRole('button', { name: 'Close' }).waitFor(); await win.click('#item-close'); await win.click('#cal-next'); await win.click('#cal-prev'); await win.click('#cal-today');
    await win.click('#view-bills'); await win.click('#holidays'); await dlg().getByLabel('Date').fill(inDays(40)); await dlg().getByLabel('Name (optional)').fill('Closed day'); await win.click('#holiday-add'); await win.waitForFunction(() => /Closed day/.test(document.querySelector('.holiday-list').textContent)); await win.click('#holidays-done');
    await win.click('#view-tx'); await win.waitForSelector('#tx-table'); assert.ok((await rows()).some((r) => /Rent/.test(r.join(' '))), 'the payment is an ordinary transaction');
  });
  await step('pay: add a job and a shift, see what should land, match it, and undo', async () => {
    const pad = (n) => String(n).padStart(2, '0'), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    const gone = () => win.waitForSelector('dialog[open]', { state: 'detached' });
    await win.click('#view-jobs'); await win.waitForSelector('#add-job'); assert.match(await win.textContent('.empty'), /No jobs yet/);
    await win.click('#add-job'); await dlg().getByLabel('Name', { exact: true }).fill('Cafe'); await dlg().getByLabel('Rate per hour').fill('-2'); await win.click('#form-save'); await win.waitForFunction(() => /without a sign/.test(document.getElementById('form-error').textContent));
    await dlg().getByLabel('Rate per hour').fill('18.50'); await dlg().getByLabel('Paid into').selectOption({ label: 'Checking (USD)' }); await dlg().getByLabel('Last day of a pay period').fill(inDays(-1)); await dlg().getByLabel('There are tips').check(); await namedControls('add a job'); await shot('16-job-form'); await win.click('#form-save'); await gone();
    await win.click('#add-shift'); await dlg().getByLabel('Date').fill(inDays(-2)); await dlg().getByLabel('Hours', { exact: true }).fill('8'); await dlg().getByLabel('Tips').fill('12.00'); await namedControls('add a shift'); await win.click('#form-save'); await gone();
    await win.waitForSelector('#pay-table'); const row = win.locator('#pay-table tr', { hasText: '$160.00' }); assert.equal(await row.count(), 1, 'eight hours at 18.50 and 12.00 of tips'); await shot('17-pay');
    await win.click('#view-calendar'); await win.waitForSelector('#calendar'); if (!(await win.locator('.cal-pay').count())) { await win.click('#cal-next'); await win.waitForSelector('.cal-pay'); } assert.match(await win.locator('.cal-pay').first().textContent(), /Cafe.*\$160\.00/); await shot('19-calendar-pay'); await win.locator('.cal-pay').first().click(); await win.waitForSelector('#pay-how'); await shot('19b-calendar-pay-actions'); await win.click('#pay-arrived'); await dlg().getByLabel('Arrived on').waitFor(); await win.keyboard.press('Escape'); await gone(); await win.locator('.cal-pay').first().click(); await win.click('#pay-open'); await win.waitForSelector('#pay-table'); await win.evaluate(() => { document.activeElement?.blur(); });
    await row.getByRole('button', { name: /is worked out$/ }).click(); assert.match(await win.textContent('#pay-detail'), /Pay before tax\$160\.00/); await dlg().getByRole('button', { name: 'Close' }).click(); await gone();
    await row.getByRole('button', { name: /arrived$/ }).click(); await dlg().getByLabel(/Amount that arrived/).fill('155.00'); await namedControls('pay arrived'); await win.click('#form-save'); await gone();
    await win.waitForSelector('#received-table'); assert.match(await win.textContent('#received-table'), /Short by \$5\.00/); await shot('18-pay-arrived');
    await win.locator('#received-table').getByRole('button', { name: /^Undo/ }).click(); await dlg().getByRole('button', { name: 'Undo it' }).click(); await win.waitForSelector('#received-table', { state: 'detached' });
    await win.click('#view-tx'); await win.waitForSelector('#tx-table'); assert.ok(!(await rows()).some((r) => /155\.00/.test(r.join(' '))), 'the added deposit was voided with the undo');
  });
  await step('a week of shifts at once; a day on the calendar offers to add to it', async () => {
    const pad = (n) => String(n).padStart(2, '0'), iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
    const gone = () => win.waitForSelector('dialog[open]', { state: 'detached' });
    await win.click('#view-jobs'); await win.waitForSelector('#add-week'); const before = await win.locator('tr[data-id]').count();
    await win.click('#add-week'); await dlg().getByLabel('Week starting').fill(inDays(-21));
    const cell = (row, col) => win.locator(`#week-grid tbody tr:nth-child(${row}) input`).nth(col);
    await cell(1, 0).fill('09:00'); await cell(1, 1).fill('17:00'); await cell(1, 2).fill('30'); await cell(2, 0).fill('22:00'); await cell(2, 1).fill('06:00');
    assert.match(await win.textContent('#week-total'), /Week: 15h 30m, of which 8h at night/); await namedControls('a week of shifts'); await shot('22-week'); await win.click('#form-save'); await gone();
    await win.waitForFunction((n) => document.querySelectorAll('tr[data-id]').length === n, before + 2);
    await win.click('#undo'); await win.waitForFunction((n) => document.querySelectorAll('tr[data-id]').length === n, before); assert.match(await win.textContent('#flash'), /Undone: a week of shifts\./, 'Undo is on the Pay screen and says what it took back');
    await win.click('#add-shift'); await dlg().getByLabel('Hours', { exact: true }).fill('2'); await dlg().getByLabel('Note (optional)').fill('covered for a friend'); await win.click('#form-save'); await gone(); await win.waitForSelector('#shift-table .payee .sub'); assert.equal(await win.locator('#shift-table .payee .sub').evaluate((n) => getComputedStyle(n).display), 'block', 'the note has its own line'); await shot('22b-shift-note');
    await win.click('#view-bills'); assert.ok(await win.isVisible('#undo'), 'and on the Bills screen');
    await win.click('#view-calendar'); await win.waitForSelector('#calendar'); await win.locator('.day-num').nth(10).click(); await shot('23-calendar-day');
    await win.click('#day-tx'); await dlg().getByLabel('Date').waitFor(); assert.equal(await dlg().getByLabel('Date').inputValue(), await win.locator('#calendar td').nth(10).getAttribute('data-day'), 'the day pressed is filled in'); await win.keyboard.press('Escape'); await gone();
    await win.locator('.day-num').nth(10).click(); await win.click('#day-close'); await gone(); await win.click('#view-tx'); await win.waitForSelector('#tx-table');
  });
  await step('a bank statement is chosen, looked at, added, and taken back with one Undo', async () => {
    const statement = path.join(os.tmpdir(), `rtabacus-statement-${process.pid}.csv`), today = new Date(), us = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`; };
    fs.writeFileSync(statement, `Date,Description,Amount\n${us(0)},Made-up Grocer,-21.40\n${us(0)},Made-up Refund,5.00\n`);
    await win.click('#view-tx'); await win.waitForSelector('#tx-table'); const before = await win.locator('#tx-table tbody tr').count();
    await next(statement); await win.click('#import-statement'); await win.waitForSelector('#import-table'); assert.match(await win.textContent('#import-summary'), /^2 new\./); await namedControls('the statement preview'); await shot('27-import');
    await dlg().getByRole('button', { name: 'Add 2 transactions' }).click(); await dlg().getByRole('button', { name: 'OK' }).click(); await win.waitForFunction((n) => document.querySelectorAll('#tx-table tbody tr').length === n, before + 2);
    await win.click('#undo'); await win.waitForFunction((n) => document.querySelectorAll('#tx-table tbody tr').length === n, before); assert.match(await win.textContent('#flash'), /Undone: an imported statement\./);
    fs.rmSync(statement);
  });

  await step('accounts and categories can be changed; the Theme button, text size and full-window Preferences', async () => {
    const gone = () => win.waitForSelector('dialog[open]', { state: 'detached' });
    await addAccount('Sprae', 'Cash', '9.00'); await win.click('.acct >> text=Sprae'); await win.click('#edit-account'); await dlg().getByLabel('Account name').fill('Spare'); await dlg().getByLabel(/Balance when opened/).fill('12.00'); await namedControls('edit account'); await win.click('#form-save'); await gone();
    assert.ok((await side()).some((s) => /Spare.*\$12\.00/.test(s)), 'renamed, and the starting balance corrected'); await win.click('#edit-account'); await shot('24-edit-account'); await win.click('#account-delete'); await dlg().getByRole('button', { name: 'Delete', exact: true }).click(); await gone();
    assert.ok(!(await side()).some((s) => /Spare/.test(s))); await win.click('.acct >> text=Checking'); await win.click('#edit-account'); assert.equal(await win.locator('#account-delete').count(), 0, 'an account in use is not offered for deletion'); await win.keyboard.press('Escape'); await gone(); await win.click('#acct-all');
    await win.click('#open-categories'); await dlg().getByRole('button', { name: 'Rename or move Food' }).click(); await dlg().last().getByLabel('Name', { exact: true }).fill('Food and drink'); await dlg().last().locator('#form-save').click(); await win.waitForFunction(() => /Food and drink/.test(document.querySelector('.cat-list').textContent)); await shot('25-categories'); for (const word of ['Rename', 'Delete']) { const xs = await dlg().locator('.cat-list button', { hasText: word }).evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().left))); assert.ok(xs.length > 1 && new Set(xs).size === 1, `${word} buttons sit in one column: ${xs}`); } await win.keyboard.press('Escape'); await gone();
    const barRows = () => win.evaluate(() => new Set([...document.querySelector('.toolbar').children].filter((e) => e.offsetWidth > 2).map((e) => Math.round((e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2) / 12))).size);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1180, 780)); await win.waitForTimeout(200); assert.equal(await barRows(), 1, 'the bar is one row at the usual window size'); await shot('12c-bar');
    const size = () => win.evaluate(() => getComputedStyle(document.body).fontSize);
    const normal = await size(); await win.click('#open-theme'); await dlg().getByRole('radio', { name: 'Auto', exact: true }).waitFor(); await namedControls('theme'); const themeBox = await dlg().boundingBox(); await dlg().getByLabel('Text size').selectOption('large'); assert.notEqual(await size(), normal, 'large text changes the text'); await shot('26-theme-large'); await dlg().getByLabel('Text size').selectOption('normal'); await win.click('#theme-done'); await gone();
    await win.click('#open-settings'); await dlg().getByRole('heading', { name: 'Updates' }).waitFor(); const box = await dlg().boundingBox(), view = await win.evaluate(() => ({ w: innerWidth, h: innerHeight })); assert.ok(box.width > view.w * 0.87 && box.height > view.h * 0.85, 'Preferences use the window'); assert.deepEqual([box.width, box.height], [themeBox.width, themeBox.height], 'the Theme window is the size of Preferences'); await shot('27-preferences');
    // a backup copy, from Preferences and from the menu: a second file, and the person stays in their own
    const copy = path.join(os.tmpdir(), 'from-preferences.rtlg'), other = path.join(os.tmpdir(), 'from-menu.rtlg'), mine = (await win.evaluate(() => window.abacus.call('state.get'))).value.fileName;
    await next(copy); await win.click('#backup-books'); await win.waitForFunction(() => /Backup saved as from-preferences\.rtlg/.test(document.getElementById('backup-result').textContent));
    assert.ok(fs.statSync(copy).size > 100, 'the copy was written'); await win.click('#settings-done'); await gone();
    await next(other); await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === '&File').submenu.items.find((i) => /backup/.test(i.label)).click());
    await win.waitForFunction(() => /Backup saved as from-menu\.rtlg/.test(document.getElementById('notify').textContent)); await win.click('#notify button'); assert.ok(fs.existsSync(other));
    assert.equal((await win.evaluate(() => window.abacus.call('state.get'))).value.fileName, mine, 'still in the same books');
    assert.equal(await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.some((m) => m.submenu?.items.some((i) => i.accelerator === 'CmdOrCtrl+='))), true, 'Ctrl+= zooms too');
  });
  await step('every change ends up saved, and the footer says so', async () => { await win.waitForFunction(() => document.getElementById('status-save').textContent === 'All changes saved'); });
  await step('settings: the look changes at once and is remembered; the quiet time; the notice', async () => {
    await win.click('#open-settings'); await namedControls('settings'); const radios = dlg().getByRole('radio'); await radios.first().waitFor(); const count = await radios.count(); assert.ok(count > 25, `the picker lists the colours, looks and typefaces (${count})`);
    const radio = (name) => dlg().getByRole('radio', { name, exact: true }), theme = () => win.getAttribute('html', 'data-theme'), saved = async () => (await win.evaluate(() => window.abacus.call('state.get'))).value.settings.choice;
    assert.equal(await theme(), 'dark'); await radio('Light').click(); assert.equal(await theme(), 'light'); assert.equal(await win.getAttribute('html', 'data-tone'), 'light'); await shot('09b-light');
    await dlg().getByRole('radio', { name: /^Glass/ }).click(); assert.equal(await win.getAttribute('html', 'data-surface'), 'glass'); await shot('09c-glass'); await dlg().getByRole('radio', { name: /^Solid/ }).click(); await radio('Ocean').click(); assert.equal(await theme(), 'blue', 'the light version of the family'); await radio('Dark').click(); assert.equal(await theme(), 'ocean');
    await radio('Auto').click(); await win.emulateMedia({ colorScheme: 'light' }); await win.waitForFunction(() => document.documentElement.dataset.theme === 'blue'); await win.emulateMedia({ colorScheme: 'dark' }); await win.waitForFunction(() => document.documentElement.dataset.theme === 'ocean'); assert.equal((await saved()).mode, 'auto', 'Auto was saved'); await win.emulateMedia({ colorScheme: null });
    await radio('Recon').click(); await radio('Light').click(); await dlg().getByLabel('Lock after').selectOption('5'); await win.click('#settings-done'); await win.click('#show-void'); await win.uncheck('#show-void'); await shot('09d-light-workspace');
    assert.equal((await win.evaluate(() => window.abacus.call('state.get'))).value.idleMinutes, 5); assert.deepEqual([(await saved()).theme, (await saved()).mode], ['light', 'light'], 'the look was saved');
    await win.click('#open-settings'); await radio('Dark').click(); await win.click('#settings-done');
  });
  await step('updates: off until asked; the card for a new version, Later, and the download page', async () => {
    const may = (u) => app.evaluate((_, x) => globalThis.__rt.updates.allows(x), u); assert.equal(await may('https://api.github.com/repos/neogentrics/rt-abacus/releases/latest'), false, 'nothing may leave while the setting is off');
    await win.click('#open-settings'); await dlg().getByRole('heading', { name: 'Updates' }).waitFor(); assert.equal(await win.isChecked('#update-setting'), false); await shot('09e-updates-setting'); await win.click('#settings-done');
    const emit = (s) => app.evaluate((_, x) => globalThis.__rt.updates._emit(x), s), card = win.locator('.rt-update-notice');
    assert.equal(await card.isVisible(), false); await win.click('#add-tx'); await win.waitForSelector('dialog[open]'); await win.keyboard.press('Escape');
    await emit({ state: 'downloading', version: '0.2.1' }); assert.equal(await card.isVisible(), false, 'no card while it downloads');
    await emit({ state: 'ready', version: '0.2.1' }); await card.waitFor(); assert.match(await card.textContent(), /Version 0\.2\.1 is ready to install\./); assert.match(await card.textContent(), /Restart to update/); await shot('09f-update-ready');
    await card.getByRole('button', { name: 'Later' }).click(); assert.equal(await card.isVisible(), false); assert.equal(await win.locator('#open-settings[data-update-dot]').count(), 1, 'a dot stays on the Preferences button');
    await emit({ state: 'available', version: '0.2.2', url: 'https://github.com/neogentrics/rt-abacus/releases/tag/v0.2.2' }); await card.waitFor(); assert.match(await card.textContent(), /Version 0\.2\.2 is available\./);
    await card.getByRole('button', { name: 'Open the download page' }).click(); await win.waitForTimeout(200); assert.equal(await app.evaluate(() => globalThis.__rt.opened), 'https://github.com/neogentrics/rt-abacus/releases/tag/v0.2.2', 'the page the updater found, and only that');
    await card.getByRole('button', { name: 'Later' }).click();
  });
  await step('idle lock in the real window: after the quiet time the books lock themselves and nothing of them stays on the page', async () => {
    assert.equal((await win.evaluate(() => window.abacus.call('state.get'))).value.state, 'unlocked'); assert.ok((await win.content()).includes('Grocer') || (await side()).length > 0);
    await app.evaluate(() => { globalThis.__rt.session.idleMs = 1200; globalThis.__rt.session.touch(); }); // the real timer, a short quiet time
    await win.waitForSelector('#unlock-go', { timeout: 15000 }); assert.match(await win.textContent('.notice-line, [role=alert]'), /Locked after/); assert.ok(!(await win.content()).includes('Grocer'), 'nothing of the books stays on the page'); assert.equal((await win.evaluate(() => window.abacus.call('tx.list', { ledgerId: 'x' }))).ok, false, 'the app refuses book commands while locked');
    await shot('10a-idle-locked'); await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await win.waitForSelector('#add-tx'); await pastChooser(); await app.evaluate(() => { globalThis.__rt.session.idleMs = 600000; globalThis.__rt.session.touch(); });
  });
  await step('locking: the books vanish from the page; a wrong passphrase says so; the right one opens them', async () => {
    await win.click('#lock'); await win.waitForSelector('#unlock-go'); assert.ok(!(await win.content()).includes('Grocer'), 'nothing of the books stays on the page'); assert.match(await win.textContent('h2'), /Open .*\.rtlg/); await shot('10-unlock'); await namedControls('unlock');
    await win.getByLabel('Passphrase').fill('not the passphrase at all'); await win.click('#unlock-go'); await win.waitForFunction(() => /Wrong passphrase/.test(document.getElementById('unlock-error').textContent));
    await win.click('#use-key'); await win.getByLabel('Recovery key').fill('AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA-AAAA'); await win.click('#unlock-go'); await win.waitForFunction(() => /does not open/.test(document.getElementById('unlock-error').textContent)); await win.click('#use-key');
    await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await win.waitForSelector('#add-tx'); await pastChooser(); assert.ok((await side()).some((s) => /Checking/.test(s)));
  });
  await step('after a restart: the recent list, the passphrase, and the same books (everything was saved)', async () => {
    await app.close(); await launch(); assert.equal(await win.locator('.recent-item').count(), 1); await shot('11-welcome-recent');
    await win.click('.recent-item'); await win.waitForSelector('#unlock-go'); await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await win.waitForSelector('#add-tx'); await pastChooser();
    await win.waitForSelector('#tx-table'); assert.ok((await rows()).length >= 5, 'All accounts lists its transactions as soon as the books open');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('rt:menu', 'close-books')); await win.waitForSelector('#new-books'); await contrast('26-welcome-recent'); assert.equal(await win.locator('#unlock-go').count(), 0); assert.ok(!(await win.content()).includes('Grocer'), 'Close books goes back to the start screen'); assert.equal(await win.locator('.recent-item').count(), 1);
    await win.click('.recent-item'); await win.waitForSelector('#unlock-go'); await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await win.waitForSelector('#tx-table'); await pastChooser();
    const s = await side(); assert.match(s.join('|'), /Checking.*\$/); assert.match(s.join('|'), /UK bank.*£129\.00/); await shot('12-workspace');
    await app.close(); await launch(); await win.click('#open-books'); /* the dialog is stubbed: nothing chosen */ await next(books); await win.click('#open-books'); await win.waitForSelector('#unlock-go');
    await win.click('#use-key'); await win.getByLabel('Recovery key').fill(recoveryKey.toLowerCase().replace(/-/g, ' ')); await win.click('#unlock-go'); await win.waitForSelector('#add-tx'); await win.click('#passphrase-window #change-later'); await win.waitForSelector('#passphrase-window', { state: 'detached' }); await pastChooser(); assert.ok((await side()).length >= 5, 'the recovery key opens the same books');
  });
  await step('earlier copies: a damaged file is refused in plain words, and an earlier copy is put back with the passphrase; the damaged file is kept', async () => {
    await win.click('#lock'); await win.waitForSelector('#unlock-go'); await app.close();
    const good = fs.readFileSync(books); assert.ok(fs.existsSync(`${books}.bak1`), 'the safe save kept earlier copies beside the file'); fs.writeFileSync(books, good.subarray(0, 300));
    await launch(); await win.click('.recent-item'); await win.waitForSelector('#unlock-go'); await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go');
    await win.waitForFunction(() => document.getElementById('unlock-error').textContent.length > 10); const said = await win.textContent('#unlock-error'); assert.ok(!/undefined|\[object|Error:/.test(said), said); await shot('12-damaged');
    await win.click('#restore-copy'); await dlg().getByRole('heading', { name: 'Earlier copies' }).waitFor(); assert.ok((await dlg().locator('input[type=radio]').count()) >= 1); await shot('12a-earlier-copies');
    await dlg().getByLabel('Passphrase', { exact: true }).fill('not the passphrase at all'); await win.click('#restore-go'); await win.waitForFunction(() => /Wrong passphrase/.test(document.getElementById('restore-error').textContent)); assert.equal(fs.readFileSync(books).length, 300, 'a refused restore changes nothing');
    await dlg().getByLabel('Passphrase', { exact: true }).fill(PASS); await win.click('#restore-go'); await win.waitForFunction(() => /^Done\./.test(document.getElementById('restore-result').textContent)); await shot('12b-restored');
    assert.ok(fs.readdirSync(os.tmpdir()).some((n) => n.startsWith(`${path.basename(books)}.replaced-`)), 'the damaged file was kept'); await win.click('#restore-close');
    await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await win.waitForSelector('#add-tx'); await pastChooser(); assert.ok((await side()).some((s) => /Checking/.test(s)), 'the books open with their accounts');
  });
  await step('other currencies: nothing is downloaded until asked; then the rate of the day, the total, and where it came from', async () => {
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    await app.evaluate((_, d) => {
      globalThis.__rt.asked_urls = [];
      globalThis.__rt.fetch = async (url) => { globalThis.__rt.asked_urls.push(url); const body = url.includes('ecb.europa.eu') ? `<Cube time='${d}'><Cube currency='USD' rate='1.2500'/><Cube currency='GBP' rate='0.8000'/></Cube>` : `{"result":"success","time_last_update_utc":"${new Date(d + 'T12:00:00Z').toUTCString()}","base_code":"EUR","rates":{"EUR":1,"USD":1.25,"GBP":0.8}}`; return { ok: true, status: 200, headers: { get: () => null }, text: async () => body }; };
    }, day);
    await win.click('#view-tx'); await win.click('#acct-all'); await win.waitForSelector('#show-totals:not([hidden])'); assert.match(await win.textContent('#show-totals'), /without GBP/, 'no rate yet: left out and said so');
    assert.equal(await app.evaluate(() => globalThis.__rt.asked_urls.length), 0, 'nothing asked before a yes');
    await win.click('#open-settings'); await win.check('#rate-setting'); await win.waitForFunction(() => /Newest saved rates/.test(document.getElementById('rate-age').textContent)); await shot('22-rate-settings'); await win.click('#settings-done');
    await win.waitForFunction(() => !/without/.test(document.getElementById('show-totals').textContent));
    // "new rates" carries no state of the books: what the page knows must stay, through a menu command and a redraw
    await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0].webContents; w.send('rt:event', { name: 'rates' }); w.send('rt:menu', 'bills'); }); await win.waitForSelector('#add-bill', { timeout: 5000 });
    await win.click('#view-tx'); await win.waitForSelector('#add-account', { timeout: 5000 });
    await win.click('.acct >> text=Checking'); await win.click('#add-tx'); await win.check('#foreign-toggle'); await dlg().getByLabel('Its currency').selectOption('GBP'); await win.waitForFunction(() => /European Central Bank/.test(document.getElementById('rate-note').textContent));
    await dlg().getByLabel('Amount in that currency').fill('8.00'); await dlg().getByLabel('Payee').fill('London cab'); await namedControls('add transaction in another currency'); await shot('23-foreign'); await win.click('#form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    const row = win.locator('#tx-table tr', { hasText: 'London cab' }); assert.match(await row.textContent(), /\u00a38\.00/); assert.match(await row.textContent(), /\$12\.50/);
    await row.getByRole('button', { name: /Edit/ }).click(); assert.equal(await dlg().getByLabel('Amount in that currency').inputValue(), '8.00'); await win.keyboard.press('Escape'); await win.waitForSelector('dialog[open]', { state: 'detached' }); // nothing changed: closes without asking
    await win.click('#add-transfer'); await dlg().getByLabel('From').selectOption({ label: 'Checking (USD, Personal)' }); await dlg().getByLabel('To').selectOption({ label: 'UK bank (GBP, Personal)' }); await win.waitForFunction(() => /1 USD = 0\.64 GBP/.test(document.getElementById('transfer-rate').textContent)); await win.keyboard.press('Escape'); await win.click('#discard-yes'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    await win.click('#acct-all'); await win.click('#show-totals'); await win.waitForSelector('#totals-table'); const t = await win.textContent('#totals-window'); assert.match(t, /Rates By Exchange Rate API|1 GBP = 1\.5625 USD/); assert.match(t, /Total: /); await shot('24-totals'); await win.click('#totals-close'); await win.waitForSelector('dialog[open]', { state: 'detached' });
  });
  await step('help pages open from the menu command and read as text', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('rt:menu', 'help')); await win.waitForSelector('#help-page h3');
    assert.ok((await win.locator('.help-nav button').count()) >= 6); await win.locator('.help-nav button', { hasText: 'Saving and keeping safe' }).click(); assert.match(await win.textContent('#help-page'), /does not close or lock/); assert.ok(!(await win.textContent('#help-page')).includes('**'), 'no raw markup'); await shot('20-help'); await win.click('#help-close');
  });
  const menu = (cmd) => app.evaluate(({ BrowserWindow }, c) => BrowserWindow.getAllWindows()[0].webContents.send('rt:menu', c), cmd);
  await step('a monthly target is set on the Budget screen and compared with the month', async () => {
    await menu('budget'); await win.waitForSelector('#budget-title'); await win.locator('#budget-expense tbody button').first().click(); await win.fill('#budget-amount', '50.00'); await win.locator('dialog[open] form button[type="submit"]').click();
    await win.waitForSelector('#budget-total'); assert.match(await win.textContent('#budget-total'), /spent of \$50\.00/); assert.match(await win.textContent('#budget-expense'), /left|Over by/); await shot('29-budget');
  });
  await step('graphs draw, a what-if moves the line, and a chart is saved as a picture', async () => {
    await menu('graphs'); await win.waitForSelector('#chart svg'); assert.match(await win.textContent('#chart-summary'), /^Today /); await shot('30-graph-ahead');
    assert.equal(await win.locator('#chart svg > title').count(), 0, 'no tooltip over the picture'); assert.match(await win.getAttribute('#chart svg', 'aria-label'), /^Balance to /, 'and it still has a name');
    assert.doesNotMatch(await win.locator('main').textContent(), /\d{4}-\d{2}-\d{2}/, 'dates read like the rest of the app');
    await win.locator('#whatif > summary').click(); await win.fill('#whatif-amount', '2000.00');
    // new exchange rates redraw the view: what is typed must still be there
    await win.evaluate(() => { document.querySelector('#whatif-amount').dataset.old = '1'; }); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('rt:event', { name: 'rates' })); await win.waitForSelector('#whatif-amount:not([data-old])', { timeout: 5000 }); assert.equal(await win.inputValue('#whatif-amount'), '2000.00');
    await win.click('#whatif-show'); await win.waitForFunction(() => /What if:/.test(document.getElementById('chart-summary')?.textContent ?? '')); await shot('31-graph-whatif');
    await win.selectOption('#graph-kind', 'category'); await win.waitForSelector('#chart svg > rect'); await shot('32-graph-category');
    const picture = path.join(path.dirname(books), 'chart.png'); await next(picture); await win.click('#graph-save'); for (let i = 0; i < 50 && !fs.existsSync(picture); i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal(fs.readFileSync(picture).subarray(1, 4).toString(), 'PNG'); fs.copyFileSync(picture, path.join(process.env.RTABACUS_SHOTS || path.dirname(books), '33-saved-chart.png'));
    for (const kind of ['month', 'account', 'job']) { await win.selectOption('#graph-kind', kind); await win.waitForFunction((k) => document.getElementById('graph-kind')?.value === k && document.querySelector('#chart svg, main .hint'), kind); }
    await menu('money'); await win.waitForSelector('#list-title');
  });
  await step('a starter template is saved, then filled from the books', async () => {
    const dir = path.dirname(books), mine = path.join(dir, 'mine.xlsx'), filled = path.join(dir, 'filled.xlsx');
    await next(mine); await menu('export'); await win.waitForSelector('#export-warning'); assert.equal(await win.locator('#export-template').isVisible(), false); await win.selectOption('#export-workbook', 'own');
    await shot('34b-export-own'); await win.click('#export-starter'); await win.waitForSelector('dialog[open]', { state: 'detached' }); assert.ok(fs.statSync(mine).size > 1000);
    await next(filled); await menu('export'); await win.selectOption('#export-workbook', 'own'); assert.equal(await win.locator('#export-template option').count(), 2); assert.match(await win.locator('#export-template option').first().textContent(), /^mine\.xlsx/);
    await win.click('#export-save'); await win.waitForSelector('dialog[open]', { state: 'detached' }); assert.ok(fs.statSync(filled).size > 1000);
  });
  await step('a workbook is exported from the File menu, with the warning that it is not locked', async () => {
    const out = path.join(path.dirname(books), 'out.xlsx'); await next(out); await menu('export'); await win.waitForSelector('#export-warning'); await shot('34-export'); await win.selectOption('#export-workbook', 'bills'); await win.click('#export-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    assert.equal(fs.readFileSync(out).subarray(0, 2).toString(), 'PK');
  });
  await step('a business beside personal money: added, paid from, seen side by side, with a payee rule, and asked for on unlocking', async () => {
    await menu('money'); await win.selectOption('#ledger-select', { label: 'Press (business)' }); await win.waitForSelector('#add-account');
    await win.click('#add-account'); await win.locator('dialog[open]').getByLabel('Name').fill('Till'); await win.click('dialog[open] #form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    await win.click('#open-categories'); await win.locator('dialog[open]').getByLabel('Payee contains').fill('printer'); await win.locator('dialog[open]').getByLabel('Goes in').selectOption({ label: 'Office and supplies' }); await win.click('#rule-add'); await win.waitForSelector('.rule-list li'); await shot('35-rules'); await win.getByRole('button', { name: 'Done' }).click();
    await win.click('#pay-yourself'); await win.locator('dialog[open]').getByLabel('Amount', { exact: true }).fill('25.00'); await win.click('dialog[open] #form-save'); await win.waitForSelector('dialog[open]', { state: 'detached' });
    await menu('split'); await win.waitForSelector('.split-col'); assert.equal(await win.locator('.split-col').count(), 2); await shot('36-side-by-side');
    await menu('export'); await win.waitForSelector('#export-warning'); assert.equal(await win.locator('#export-workbook').inputValue(), 'business'); await shot('37-business-export'); await win.getByRole('button', { name: 'Cancel' }).click();
    await win.click('#lock'); await win.waitForSelector('#unlock-go'); await win.getByLabel('Passphrase').fill(PASS); await win.click('#unlock-go'); await win.waitForSelector('.choose-set'); await shot('38-which-books');
    await win.locator('.choose-set', { hasText: 'Personal' }).click(); await win.waitForSelector('dialog[open]', { state: 'detached' }); await win.waitForSelector('#tx-table');
  });
  await step('a forgotten passphrase: after the recovery key a new one can be set, there and then or in Preferences', async () => {
    const NEW = 'seven quiet herons on the river', box = win.locator('#passphrase-window');
    const set = async (words) => { await box.getByLabel('New passphrase').fill(words); await box.getByLabel('Type the new one again').fill(words); await win.click('#change-go'); await win.waitForSelector('#passphrase-window', { state: 'detached' }); };
    const unlock = async (words) => { await win.getByLabel('Passphrase').fill(words); await win.click('#unlock-go'); };
    await win.click('#lock'); await win.waitForSelector('#unlock-go'); await win.click('#use-key'); await win.getByLabel('Recovery key').fill(recoveryKey); await win.click('#unlock-go'); await box.waitFor(); await shot('39-new-passphrase'); await namedControls('new passphrase');
    await set(NEW); await pastChooser(); await win.click('#lock'); await win.waitForSelector('#unlock-go');
    await unlock(PASS); await win.waitForFunction(() => /Wrong passphrase/.test(document.getElementById('unlock-error').textContent)); await unlock(NEW); await win.waitForSelector('#add-tx'); await pastChooser();
    // Preferences takes the recovery key in place of a current passphrase
    await win.click('#open-settings'); await win.click('#change-pass'); await box.locator('#change-use-key').click(); await box.getByLabel('Recovery key').fill(recoveryKey); await set(PASS); await win.click('#settings-done');
    await win.click('#lock'); await win.waitForSelector('#unlock-go'); await unlock(PASS); await win.waitForSelector('#add-tx'); await pastChooser();
  });
  await step('recovery questions: offered with new books; two of the five open them; then a new passphrase, and the answers again', async () => {
    const { QUESTIONS } = require('../src/main/questions.js');
    const second = books.replace(/\.rtlg$/, '-q.rtlg'), NEW = 'nine slow badgers cross the bridge', box = win.locator('#questions-window'), gone = () => win.waitForSelector('#questions-window', { state: 'detached' });
    const first = { picks: [0, 14, 24, 25, 30], answers: ['Sir Scorch', 'Pineapple', 'Red Meg', 'The turnip', 'Velvet Thunder'] }, then = { picks: [1, 2, 3, 4, 5], answers: ['swan', 'tripe', 'ladle', 'crusher', 'moist'] };
    const choose = async ({ picks, answers }) => { for (let i = 0; i < 5; i++) { await box.locator('.q-pick').nth(i).selectOption(String(picks[i])); await box.locator('.q-answer').nth(i).fill(answers[i]); } };
    const asked = () => win.$$eval('#q-box .field label', (ls) => ls.map((l) => l.textContent));
    const answer = async (given) => { for (let i = 0; i < 2; i++) await win.locator('.q-given').nth(i).fill(given[i]); await win.click('#unlock-go'); };
    const lock = async () => { await win.click('#lock'); await win.waitForSelector('#unlock-go'); };
    const openWith = async (words) => { await win.getByLabel('Passphrase').fill(words); await win.click('#unlock-go'); await win.waitForSelector('#add-tx'); };
    await require('./fake-keyring.cjs')(app);
    await lock(); await win.getByRole('button', { name: 'Choose another file' }).click(); await win.click('#new-books');
    await next(second); await win.click('#choose-place'); await win.waitForFunction(() => document.getElementById('where').textContent.includes('rtlg'));
    await win.getByLabel('Passphrase', { exact: true }).fill(PASS); await win.getByLabel('Type it again').fill(PASS); await win.click('#create-go'); await win.waitForSelector('.recovery-key');
    const groups = await win.$$eval('.rk-group', (g) => g.map((x) => x.textContent)); await win.getByLabel('Last group of the recovery key').fill(groups[groups.length - 1]); await win.click('#recovery-confirm');

    await box.waitFor(); assert.match(await box.textContent(), /Set up recovery questions/); assert.equal(await box.getByLabel('Your passphrase').count(), 0, 'the passphrase was just chosen: it is not asked for');
    assert.equal(await win.textContent('#q-later'), 'Not now'); await shot('40-questions-setup'); await namedControls('recovery questions'); await seenInSmallWindow('#q-save');
    await win.click('#q-save'); await win.waitForFunction(() => /Choose all five/.test(document.getElementById('q-error').textContent));
    await choose({ ...first, answers: ['same', 'same', 'other', 'words', 'here'] }); assert.equal(await box.locator('.q-pick').nth(1).locator('option[value="0"]').isDisabled(), true, 'a question cannot be chosen twice');
    await win.click('#q-save'); await win.waitForFunction(() => /different answer/.test(document.getElementById('q-error').textContent));
    await choose(first); await win.click('#q-save'); await gone(); assert.match(await win.textContent('#notify'), /saved/);

    await lock(); await win.click('#use-questions'); await win.waitForSelector('#q-box:not([hidden])'); const before = await asked(); assert.equal(before.length, 2); assert.ok(before.every((q) => first.picks.includes(QUESTIONS.indexOf(q))), 'two of the five chosen');
    await shot('41-unlock-questions'); await namedControls('unlock by questions');
    await answer(['not this', 'nor this']); await win.waitForFunction(() => /different pair/.test(document.getElementById('unlock-error').textContent)); const two = await asked(); assert.notDeepEqual(two, before, 'another pair');
    await answer(two.map((q) => ` ${first.answers[first.picks.indexOf(QUESTIONS.indexOf(q))].toUpperCase()}. `));
    const pass = win.locator('#passphrase-window'); await pass.waitFor(); assert.match(await pass.textContent(), /Set a new passphrase[\s\S]*recovery questions/); await shot('42-new-passphrase-after-questions');
    await pass.getByLabel('New passphrase').fill(NEW); await pass.getByLabel('Type the new one again').fill(NEW); await win.click('#change-go'); await win.waitForSelector('#passphrase-window', { state: 'detached' });
    await box.waitFor(); assert.match(await box.textContent(), /again[\s\S]*old answers still work/);
    assert.deepEqual(await box.locator('.q-pick').evaluateAll((all) => all.map((s) => Number(s.value))), first.picks, 'the five now set up are filled in'); assert.equal(await box.locator('.q-answer').first().inputValue(), '', 'never the answers'); await shot('43-questions-again'); await win.click('#q-later'); await gone();

    await lock(); await openWith(NEW); await box.waitFor(); await choose(then); await win.click('#q-save'); await gone(); // left for later, so asked at the next opening
    await lock(); await openWith(NEW); await win.waitForTimeout(600); assert.equal(await box.count(), 0, 'answered: not asked again');

    await win.click('#open-settings'); assert.match(await win.textContent('#questions-setup'), /^Change recovery questions/); await win.locator('#questions-setup').scrollIntoViewIfNeeded(); await shot('44-preferences-questions'); await win.click('#questions-setup');
    await box.waitFor(); await box.getByLabel('Your passphrase').fill('not the passphrase at all'); await win.click('#q-off'); await win.waitForFunction(() => /Wrong passphrase/.test(document.getElementById('q-error').textContent));
    await box.getByLabel('Your passphrase').fill(NEW); await win.click('#q-off'); await gone();
    await lock(); assert.equal(await win.locator('#use-questions').count(), 0, 'turned off: not offered');
    await win.getByRole('button', { name: 'Choose another file' }).click(); await win.locator('.recent-item', { hasText: path.basename(books) }).click(); await win.waitForSelector('#unlock-go'); await openWith(PASS); await pastChooser();
  });
  await step('Help, About: the version, and the support button opens the Patreon page in the browser', async () => {
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('rt:menu', 'about'); BrowserWindow.getAllWindows()[0].webContents.send('rt:menu', 'about'); }); await win.waitForSelector('#about-window[open]');
    assert.equal(await win.locator('#about-window').count(), 1, 'never two of them'); assert.match(await win.textContent('#about-window'), /RT Abacus 0\.\d+\.\d+[\s\S]*not financial advice/); assert.equal(await win.textContent('#about-support'), 'Support us on Patreon');
    await app.evaluate(() => { globalThis.__rt.opened = null; }); await win.focus('#about-support'); await win.keyboard.press('Enter'); await win.waitForFunction(() => /Opened in your web browser/.test(document.getElementById('about-said').textContent));
    assert.equal(await app.evaluate(() => globalThis.__rt.opened), 'https://www.patreon.com/ReconTowersSoftware'); await shot('29-about'); await namedControls('about'); await win.click('#about-close'); await win.waitForSelector('#about-window', { state: 'detached' });
  });
  await step('Help, What’s new shows this version in plain points', async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('rt:menu', 'whats-new')); await win.waitForSelector('dialog.wn[open]'); assert.match(await win.textContent('dialog.wn'), /What’s new in RT Abacus 0\.\d+\.\d+[\s\S]*Version 0\.\d+\.\d+/); await shot('28-whats-new'); await win.keyboard.press('Escape'); await win.waitForSelector('dialog.wn[open]', { state: 'detached' }).catch(() => win.waitForFunction(() => !document.querySelector('dialog.wn[open]')));
  });
  await step('closing with a save that fails: nothing closes until the books are saved somewhere', async () => {
    const copy = books.replace(/\.rtlg$/, '-kept.rtlg'), quit = () => app.evaluate(({ app: a }) => { a.quit(); });
    fs.appendFileSync(books, 'changed by another program'); const theirs = fs.readFileSync(books);
    await addAccount('Tin', 'Cash', ''); await win.waitForSelector('#save-copy:not([hidden])'); assert.match(await win.textContent('#status-save'), /Something else changed/);
    await quit(); await win.waitForTimeout(800); assert.equal((await app.evaluate(() => globalThis.__rt.asked.length)) >= 1, true, 'the person is told'); assert.equal(await win.locator('#save-copy').isVisible(), true, 'go back: still open');
    await win.click('#lock'); await win.waitForTimeout(300); assert.equal(await win.locator('#lock').count(), 1, 'and it does not lock'); await shot('21-save-failed');
    assert.ok(fs.readFileSync(books).equals(theirs), 'the other program\u2019s change was not written over');
    await next(copy); await win.click('#save-copy'); await win.waitForFunction(() => document.getElementById('status-save').textContent === 'All changes saved'); assert.ok(fs.existsSync(copy));
  });
  await step('what the page cannot do', async () => {
    const r = await win.evaluate(async () => {
      const out = {}; out.node = [typeof require, typeof process, typeof module, typeof Buffer]; out.api = Object.keys(window.abacus).sort(); out.frozen = Object.isFrozen(window.abacus);
      out.unknown = await window.abacus.call('nope.nothing', {}); out.proto = await window.abacus.call('__proto__', {}); out.extra = await window.abacus.call('tx.list', { surprise: 1 }); out.path = await window.abacus.call('file.create', { path: 'C:\\x.rtlg', passphrase: 'x' });
      try { await fetch('https://example.com/'); out.fetch = 'reached'; } catch { out.fetch = 'refused'; } try { await fetch('file:///C:/Windows/win.ini'); out.file = 'read'; } catch { out.file = 'refused'; }
      out.open = window.open('https://example.com/') === null; const before = location.href; location.href = 'https://example.com/'; await new Promise((x) => setTimeout(x, 300)); out.stayed = location.href === before;
      out.eval = (() => { try { return String(eval('1+1')); } catch { return 'blocked'; } })(); return out;
    });
    assert.deepEqual(r.node, ['undefined', 'undefined', 'undefined', 'undefined'], 'no Node in the page'); assert.deepEqual(r.api, ['call', 'copyRecovery', 'onCloseRequest', 'onEvent', 'onMenu', 'print', 'reportPending']); assert.equal(r.frozen, true);
    assert.equal(r.unknown.ok, false); assert.equal(r.proto.ok, false); assert.equal(r.extra.ok, false); assert.match(r.extra.message, /unknown argument/); assert.equal(r.path.ok, false);
    assert.equal(r.fetch, 'refused', 'no network from the page'); assert.equal(r.file, 'refused'); assert.equal(r.open, true, 'no new windows'); assert.equal(r.stayed, true, 'no going to another page'); assert.equal(r.eval, 'blocked', 'no eval: the content policy refuses it');
  });
  await step('every look reaches every part of every screen', async () => { assert.deepEqual([...plain.values()], []); });
  await step('no errors on the page, and no secret ever in what it was told', async () => { assert.deepEqual(errors.filter((e) => !/Electron Security Warning|Refused to evaluate|Failed to load resource|ERR_NAME_NOT_RESOLVED|net::ERR|violates the following Content Security Policy|Refused to connect|Fetch API cannot load/.test(e)), [], 'page errors'); });
  await app.close(); console.log('app e2e: all steps passed'); // closing goes through the guard: it returns only if the app let itself go
})().catch(async (e) => { console.error('FAILED:', e && e.stack || e); if (shots && win) await win.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {}); try { await app.close(); } catch { /* gone */ } process.exit(1); });
