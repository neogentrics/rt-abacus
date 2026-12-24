// The screens before the books are open: welcome, making new books, unlocking, and the recovery key.
import { h, call, field, announce, notify, modal, guard, ApiError } from './dom.js';
import { currencyName } from './format.js';
import { state, hooks } from './state.js';
import { passphraseDialog } from './settings.js';
import { questionsDialog } from './questions.js';

const NOTICE = 'RT Abacus keeps your records and does arithmetic with them. It is not financial, tax or legal advice, and an exchange rate it shows is for information only.';

async function choose(args) {
  try { state.chosen = await call('file.choose', args); state.ui.screen = 'unlock'; state.ui.message = ''; hooks.render(); }
  catch (e) { state.ui.message = e.message; hooks.render(); }
}
async function pickOpen() { const r = await call('dialog.open'); if (r) await choose({ token: r.token }); }

export function welcomeScreen() {
  const recent = state.recent || [];
  return h('main', { class: 'screen welcome', 'aria-labelledby': 'w-title' },
    h('div', { class: 'welcome-card look-card' },
      h('h1', { id: 'w-title', text: 'Your books' }),
      h('p', { class: 'lead', text: 'Your money, kept on your own computer, in one file that only your passphrase opens.' }),
      state.ui.message && h('p', { class: 'notice-line', role: 'alert', text: state.ui.message }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'big-btn', id: 'new-books', on: { click: () => { state.ui.screen = 'create'; state.ui.step = 1; state.ui.message = ''; hooks.render(); } }, text: 'Make new books' }),
        h('button', { type: 'button', class: 'tb-btn', id: 'open-books', on: { click: () => pickOpen().catch((e) => { state.ui.message = e.message; hooks.render(); }) }, text: 'Open books\u2026' })),
      recent.length ? h('section', { 'aria-labelledby': 'recent-h', class: 'recent' }, h('h2', { id: 'recent-h', text: 'Recent' }),
        h('ul', {}, ...recent.map((r) => h('li', {}, h('button', { type: 'button', class: 'tb-btn recent-item', on: { click: () => choose({ recent: r.index }) } }, h('span', { class: 'name', text: r.name }), h('span', { class: 'folder', text: r.missing ? 'not found where it was' : `in ${r.folder}` })))))) : null,
      h('p', { class: 'fine', text: NOTICE })));
}

// ---------- making new books ----------
export function createScreen() {
  const ccy = new Set(state.currencies); const locale = state.locale;
  let token = null, fileName = '', strengthTimer = 0;
  const name = field('Name of your first set of books', h('input', { type: 'text', value: 'Personal', maxlength: '100', autocomplete: 'off' }));
  const kind = field('What is it for?', h('select', {}, h('option', { value: 'personal', text: 'My own money (personal)' }), h('option', { value: 'business', text: 'A business' })), { hint: 'You can add more sets later, one for each business.' });
  const currency = field('Main currency', h('select', {}, ...state.currencies.filter((c) => ccy.has(c)).map((c) => h('option', { value: c, text: `${c}: ${currencyName(c, locale)}` }))), { hint: 'Each account can have its own currency too.' }); currency.control.value = 'USD';
  const pass = field('Passphrase', h('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', maxlength: '1000' }), { hint: 'At least 12 characters. A few ordinary words in a row, with spaces, is easy to remember and hard to guess.' });
  const again = field('Type it again', h('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', maxlength: '1000' }));
  const meter = h('p', { class: 'meter', id: 'strength', 'aria-live': 'polite' });
  const show = h('label', { class: 'check', 'data-no-guard': '' }, h('input', { type: 'checkbox', on: { change: (e) => { pass.control.type = again.control.type = e.target.checked ? 'text' : 'password'; } } }), ' Show the passphrase');
  const remember = state.info?.keychain?.ok ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'remember' }), ' Remember on this PC so I do not have to type it. ', h('span', { class: 'fine', text: 'It protects against another person using this computer, not against another program running as you.' })) : h('p', { class: 'fine', text: state.info?.keychain?.reason ? `Remembering the passphrase is not offered here: ${state.info.keychain.reason}` : '' });
  const where = h('p', { class: 'where', id: 'where', text: 'No place chosen yet.' }), chooseBtn = h('button', { type: 'button', class: 'tb-btn', id: 'choose-place', text: 'Choose where to keep the file\u2026' });
  const back = h('button', { type: 'button', class: 'tb-btn', id: 'create-back', 'data-dismiss': '', on: { click: () => { state.ui.screen = 'welcome'; hooks.render(); } }, text: 'Back' });
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'create-error' }), go = h('button', { type: 'submit', class: 'big-btn', id: 'create-go', text: 'Make the books' });
  chooseBtn.addEventListener('click', async () => { try { const r = await call('dialog.saveNew'); if (r) { token = r.token; fileName = r.name; where.textContent = `The file will be called ${r.name}, in ${r.folder}.${r.synced ? ' A cloud service copies that folder, so your (locked) books would be copied too.' : ''}`; } } catch (e) { err.textContent = e.message; } });
  pass.control.addEventListener('input', () => { clearTimeout(strengthTimer); strengthTimer = setTimeout(async () => { try { const s = await call('passphrase.strength', { passphrase: pass.control.value }); meter.textContent = pass.control.value ? `Strength: ${s.label}${s.problem ? `. ${s.problem}` : ''}` : ''; meter.dataset.level = s.label; } catch { /* the meter is a nicety */ } }, 150); });
  // what the new books start with: both can be changed afterwards
  const AREAS = { USD: 'United States', GBP: 'England and Wales', EUR: 'euro payment days' };
  const starters = h('input', { type: 'checkbox', id: 'starter-categories', checked: true }), holidays = h('input', { type: 'checkbox', id: 'starter-holidays', checked: true }), holidayWords = h('span', {});
  const starterRow = h('label', { class: 'check' }, starters, ' Start with a plain set of categories'), holidayRow = h('label', { class: 'check' }, holidays, holidayWords);
  const areaSync = () => { const where_ = AREAS[currency.control.value]; holidayRow.hidden = !where_; holidayWords.textContent = ` Add the usual bank holidays (${where_ || ''}), so bills are ready before the banks close`; };
  currency.control.addEventListener('change', areaSync); areaSync();
  const form = h('form', { class: 'create-form', novalidate: true, on: { submit: async (e) => {
    e.preventDefault(); err.textContent = ''; pass.setError(''); again.setError('');
    if (!token) { err.textContent = 'Choose where to keep the file first.'; return; }
    if (pass.control.value !== again.control.value) { again.setError('The two passphrases are not the same.'); again.control.focus(); return; }
    go.disabled = true;
    try {
      const r = await call('file.create', { token, passphrase: pass.control.value, ledgerName: name.control.value.trim() || 'Personal', kind: kind.control.value, currency: currency.control.value, remember: Boolean(document.getElementById('remember')?.checked), starterCategories: starters.checked, holidays: !holidayRow.hidden && holidays.checked });
      pass.control.value = again.control.value = ''; state.info = r.info; state.recoveryKey = r.recoveryKey; token = null; await hooks.refreshBooks(); state.ui.screen = 'recovery'; hooks.render();
    } catch (ex) { go.disabled = false; if (ex.code === 'weak_passphrase') { pass.setError(ex.message); pass.control.focus(); } else err.textContent = ex.message; }
  } } },
    h('h2', { text: 'Make new books' }), name, kind, currency, h('div', { class: 'place' }, chooseBtn, where), starterRow, holidayRow, pass, show, meter, again, remember, err,
    h('div', { class: 'dialog-actions' }, back, go));
  guard(form, { dismiss: '#create-back', isOpen: () => form.isConnected, close: () => back.click(), also: () => Boolean(token) }); // leaving with something typed asks first
  return h('main', { class: 'screen create', 'aria-label': 'Make new books' }, h('div', { class: 'welcome-card look-card' }, form, h('p', { class: 'fine', text: 'Your passphrase is never stored or sent anywhere. You will be shown a recovery key next. Lose both, with no recovery questions set up, and nobody can open your books, including us.' })));
}

// ---------- unlocking ----------
// Earlier copies: the safe save keeps the last three versions beside the file. If the file is damaged, or the latest changes were a mistake, one can be put back.
async function restoreDialog() {
  const info = await call('backups.list'), when = (iso) => new Intl.DateTimeFormat(state.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  return modal('Earlier copies', (dlg, close) => {
    const done = h('button', { type: 'button', class: 'tb-btn', id: 'restore-close', on: { click: () => close() }, text: 'Close' });
    if (!info.copies.length) { dlg.append(h('p', { id: 'restore-none', text: 'No earlier copies were found beside this file. One is kept each time the books are saved, up to three.' }), h('div', { class: 'dialog-actions' }, done)); return; }
    let pick = info.copies[0].index; const radios = info.copies.map((c, i) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'copy', value: String(c.index), checked: i === 0, on: { change: () => { pick = c.index; } } }), h('span', { text: `${i === 0 ? 'Newest copy' : `Older copy ${i + 1}`}: saved ${when(c.modified)} (${Math.max(1, Math.round(c.size / 1024))} KB)` })));
    const pass = field('Passphrase', h('input', { type: 'password', autocomplete: 'off', maxlength: '1000' }), { hint: 'The passphrase that copy had when it was saved. If you changed it since, use the old one, or type the recovery key below.' }), key = field('Recovery key (instead of the passphrase)', h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '60' }));
    const out = h('p', { role: 'status', id: 'restore-result' }), err = h('p', { class: 'field-error form-error', role: 'alert', id: 'restore-error' }), go = h('button', { type: 'submit', class: 'big-btn', id: 'restore-go', text: 'Put this copy back' });
    dlg.append(h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; go.disabled = true; try {
      const args = { index: pick }; if (key.control.value.trim()) args.recoveryKey = key.control.value; else args.passphrase = pass.control.value;
      const r = await call('backups.restore', args); pass.control.value = key.control.value = ''; out.textContent = `Done. The file you had before was kept as ${r.kept || '(there was none)'}. Now open the books as usual.`; go.hidden = true; announce(out.textContent); state.ui.message = 'An earlier copy was put back. Open the books as usual.'; dlg.dispatchEvent(new Event('formsaved'));
    } catch (ex) { go.disabled = false; err.textContent = ex.message; announce(ex.message); } } } },
      h('p', { text: 'The safe save keeps the last three versions of your books beside the file. Putting one back replaces the file with it. The file you have now is not deleted: it is kept beside, with a new name.' }), h('fieldset', {}, h('legend', { text: 'Which copy' }), ...radios), pass, key, err, out, h('div', { class: 'dialog-actions' }, done, go)));
  });
}

export function unlockScreen() {
  const chosen = state.chosen || { name: 'your books', remembered: false }; let way = 'pass'; // or 'key', or 'questions'
  const pass = field('Passphrase', h('input', { type: 'password', autocomplete: 'current-password', spellcheck: 'false', maxlength: '1000' }));
  const key = field('Recovery key', h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '60', placeholder: 'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567' }), { hint: 'The 32 letters you were shown when the books were made.' });
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'unlock-error' }), go = h('button', { type: 'submit', class: 'big-btn', id: 'unlock-go', text: 'Open' });
  const remember = state.info?.keychain?.ok ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'remember-unlock' }), ' Remember on this PC') : null;
  const keyBox = h('div', { hidden: true }, key), passBox = h('div', {}, pass), toggle = h('button', { type: 'button', class: 'link-btn', id: 'use-key', text: 'I forgot my passphrase: use my recovery key' });
  // the recovery questions: offered only where some were set up on this computer for these books
  const answers = [1, 2].map((n) => field(`Question ${n}`, h('input', { type: 'password', class: 'q-given', autocomplete: 'off', spellcheck: 'false', maxlength: '200' }), { error: false }));
  const show = h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'q-show', on: { change: (e) => { for (const a of answers) a.control.type = e.target.checked ? 'text' : 'password'; } } }), ' Show the answers');
  const qaBox = h('div', { hidden: true, id: 'q-box' }, h('p', { class: 'fine', text: 'Answer both. Capitals, spaces and punctuation do not matter.' }), ...answers, show);
  const asking = chosen.questions ? h('button', { type: 'button', class: 'link-btn', id: 'use-questions', text: 'Answer my recovery questions' }) : null;
  const ask = (two) => answers.forEach((a, i) => { a.querySelector('label').textContent = two[i]; a.control.value = ''; });
  const use = (next) => {
    way = next; passBox.hidden = way !== 'pass'; keyBox.hidden = way !== 'key'; qaBox.hidden = way !== 'questions'; err.textContent = '';
    toggle.textContent = way === 'key' ? 'Use my passphrase instead' : 'I forgot my passphrase: use my recovery key';
    if (asking) asking.textContent = way === 'questions' ? 'Use my passphrase instead' : 'Answer my recovery questions';
    if (remember) remember.hidden = way !== 'pass';
    (way === 'key' ? key : way === 'questions' ? answers[0] : pass).control.focus();
  };
  toggle.addEventListener('click', () => use(way === 'key' ? 'pass' : 'key'));
  asking?.addEventListener('click', async () => {
    if (way === 'questions') { use('pass'); return; }
    err.textContent = ''; asking.disabled = true;
    try { ask((await call('questions.ask')).questions); use('questions'); } catch (ex) { err.textContent = ex.message; announce(ex.message); }
    asking.disabled = false;
  });
  async function open(args) {
    err.textContent = ''; go.disabled = true;
    try {
      state.info = await call('file.open', args); if (remember?.querySelector('input')?.checked && !args.remembered && way === 'pass') call('remember.set', { enabled: true }).then((i) => { state.info = i; }, (e) => notify(e.message)); // the keyring may ask first: the books do not wait
      pass.control.value = key.control.value = ''; for (const a of answers) a.control.value = ''; state.ui.message = ''; await hooks.refreshBooks(); state.ui.screen = 'workspace'; hooks.render();
      // the passphrase is what was forgotten: offer a new one there and then (after the set-of-books chooser is up, so this is on top), and
      // after that ask for the recovery questions to be answered afresh
      const after = async () => {
        if (args.recoveryKey !== undefined) await passphraseDialog({ recoveryKey: args.recoveryKey });
        else if (args.answers) await passphraseDialog({ recovered: true });
        if (state.info?.questions?.redo) await questionsDialog({ mode: 'redo' });
      };
      queueMicrotask(() => after().catch((e) => notify(e.message)));
    } catch (ex) {
      go.disabled = false; const slow = ex.tries >= 3 ? ' Waiting a moment between tries.' : '';
      if (ex.code === 'wrong_answers') { ask(ex.questions); answers[0].control.focus(); err.textContent = `${ex.message}${slow}`; announce(err.textContent); return; }
      err.textContent = ex.code === 'wrong_secret' ? `${ex.message}${slow}` : ex.message; announce(err.textContent); (way === 'key' ? key : pass).control.select?.();
    }
  }
  const form = h('form', { novalidate: true, on: { submit: (e) => { e.preventDefault(); open(way === 'key' ? { recoveryKey: key.control.value } : way === 'questions' ? { answers: answers.map((a) => a.control.value) } : { passphrase: pass.control.value }); } } },
    h('h2', { text: `Open ${chosen.name}` }), state.ui.message && h('p', { class: 'notice-line', role: 'status', text: state.ui.message }), passBox, keyBox, qaBox, remember, err,
    h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', on: { click: () => { state.chosen = null; state.ui.screen = 'welcome'; state.ui.message = ''; hooks.render(); } }, text: 'Choose another file' }), go),
    h('p', {}, toggle), asking && h('p', {}, asking), h('p', {}, h('button', { type: 'button', class: 'link-btn', id: 'restore-copy', on: { click: () => restoreDialog().then(() => { err.textContent = ''; }).catch((e) => { err.textContent = e.message; }) }, text: 'Something wrong with this file? Open an earlier copy\u2026' })));
  if (chosen.remembered) form.querySelector('.dialog-actions').before(h('button', { type: 'button', class: 'tb-btn', id: 'open-remembered', on: { click: () => open({ remembered: true }) }, text: 'Open without a passphrase (remembered on this PC)' }));
  setTimeout(() => pass.control.focus(), 0);
  return h('main', { class: 'screen unlock', 'aria-label': 'Open your books' }, h('div', { class: 'welcome-card look-card' }, form, h('p', { class: 'fine', text: NOTICE })));
}

// ---------- the recovery key: shown once, then confirmed ----------
export function recoveryScreen() {
  const key = state.recoveryKey || '', groupsOf = key.split('-'), fileName = state.info?.fileName || '';
  const tail = field('Type the last group of your key', h('input', { type: 'text', maxlength: '9', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Last group of the recovery key' }), { hint: 'This shows you have copied it correctly.' });
  const saved = h('p', { class: 'fine', id: 'recovery-status', role: 'status' });
  const confirm = h('button', { type: 'submit', class: 'big-btn', id: 'recovery-confirm', text: 'I have kept it safe' });
  const act = (text, id, fn) => h('button', { type: 'button', class: 'tb-btn', id, on: { click: async () => { try { await fn(); } catch (e) { saved.textContent = e.message; } } }, text });
  const form = h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); tail.setError(''); try { state.info = await call('recovery.confirm', { tail: tail.control.value }); state.recoveryKey = null; state.ui.screen = 'workspace'; hooks.render(); announce('Recovery key confirmed.');
    if (state.info.questions && !state.info.questions.set && state.info.keychain?.ok) queueMicrotask(() => questionsDialog({ mode: 'new' }).catch((e) => notify(e.message))); } /* offered, and may be left for later */ catch (ex) { tail.setError(ex.message); tail.control.focus(); } } } }, tail, confirm);
  return h('main', { class: 'screen recovery', 'aria-labelledby': 'r-title' },
    h('div', { class: 'welcome-card look-card' },
      h('h1', { id: 'r-title', text: 'Keep your recovery key' }),
      h('p', { text: 'If you ever forget your passphrase, this key opens your books on any computer. It is shown once and RT Abacus cannot show it again. Anyone who has it can open your books, so keep it on paper or on a drive that is not kept with the file.' }),
      h('div', { class: 'recovery-key', role: 'group', 'aria-label': 'Your recovery key, in eight groups of four' }, ...groupsOf.map((g, i) => h('span', { class: 'rk-group', text: g, 'aria-label': `group ${i + 1}: ${g.split('').join(' ')}` }))),
      h('div', { class: 'actions' },
        act('Print', 'recovery-print', async () => { document.body.classList.add('printing'); try { await window.abacus.print(); } finally { document.body.classList.remove('printing'); } }),
        act('Save as a text file\u2026', 'recovery-save', async () => { const r = await call('recovery.saveText'); saved.textContent = r.saved ? 'Saved.' : 'Not saved.'; }),
        act('Copy', 'recovery-copy', async () => { const ok = await window.abacus.copyRecovery(); saved.textContent = ok ? 'Copied. It will be cleared from the clipboard in a minute.' : 'Could not copy.'; })),
      saved, form,
      h('p', { class: 'fine', text: 'If you lose your passphrase and this key, only recovery questions set up on this computer can open your books. Without those, nobody can, including us.' })),
    h('section', { class: 'print-only', 'aria-hidden': 'true' }, h('h1', { text: 'RT Abacus recovery key' }), h('p', { text: `File: ${fileName}` }), h('p', { class: 'print-key', text: key }), h('p', { text: 'This key opens the file if you forget your passphrase. Anyone who has it can open the file. Keep it on paper or on a drive that is not kept with the file.' })));
}
