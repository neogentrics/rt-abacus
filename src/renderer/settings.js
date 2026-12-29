// Settings: the look, how long before it locks, remembering on this PC, the passphrase, the recovery key, and the plain notice.
import { h, call, field, modal, announce, notify } from './dom.js';
import { questionsDialog, QUESTIONS_HINT } from './questions.js';
import { ratesSection, RATES_HINT } from './rates.js';
import { state, hooks } from './state.js';

export const NOTICE_TITLE = 'Not financial advice';
export const NOTICE_TEXT = 'RT Abacus keeps your records and does arithmetic with them. It does not give financial, tax or legal advice. An exchange rate it shows is for information only and is not the rate any bank or shop will give you. Check anything that matters with a qualified person.';

export const UPDATE_HINT = 'Looks at the list of RT Abacus releases on github.com about every six hours. It sends only the app\u2019s name and version, nothing about you or your books. Off unless you turn it on.';

export const noticeDialog = (first = false) => { let wantUpdates = false, wantRates = false; return modal(first ? 'Before you start' : NOTICE_TITLE, (dlg, close) => {
  const ask = first ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'update-first', on: { change: (e) => { wantUpdates = e.target.checked; } } }), h('span', {}, h('strong', { text: 'Tell me when a new version is out. ' }), h('span', { class: 'fine', text: UPDATE_HINT }))) : null;
  const askRates = first ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'rates-first', on: { change: (e) => { wantRates = e.target.checked; } } }), h('span', {}, h('strong', { text: 'Download exchange rates. ' }), h('span', { class: 'fine', text: RATES_HINT }))) : null;
  dlg.append(h('p', { text: NOTICE_TEXT }), h('p', { text: first ? 'Your books are kept in one file on this computer, locked with your passphrase. Nothing is sent anywhere unless you tick a box below.' : 'Your books are kept in one file on this computer, locked with your passphrase. Nothing is sent anywhere.' }), ask, askRates, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'notice-ok', on: { click: () => close(true) }, text: first ? 'I understand' : 'Close' })));
}, { guard: false }).then(async (ok) => { if (first && ok) state.settings = await call('notice.accept', { updateChecks: wantUpdates, rateUpdates: wantRates }); }); };

// recoveryKey is given when it was just used to open the books: then there is no current passphrase to ask for, since that is what was forgotten.
export function passphraseDialog({ recoveryKey, recovered = false } = {}) {
  const opened = recoveryKey !== undefined || recovered, title = opened ? 'Set a new passphrase' : 'Change passphrase', go = opened ? 'Set the passphrase' : 'Change passphrase';
  return modal(title, (dlg, close) => {
    let useKey = false;
    const cur = field('Current passphrase', h('input', { type: 'password', autocomplete: 'current-password', maxlength: '1000' })), key = field('Recovery key', h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '60' }), { hint: 'The 32 letters you were shown when the books were made.' }), next = field('New passphrase', h('input', { type: 'password', autocomplete: 'new-password', maxlength: '1000' }), { hint: 'At least 12 characters. A few ordinary words in a row, with spaces, works well.' }), again = field('Type the new one again', h('input', { type: 'password', autocomplete: 'new-password', maxlength: '1000' }));
    const curBox = h('div', {}, cur), keyBox = h('div', { hidden: true }, key), toggle = h('button', { type: 'button', class: 'link-btn', id: 'change-use-key', text: 'I forgot it: use my recovery key' });
    toggle.addEventListener('click', () => { useKey = !useKey; keyBox.hidden = !useKey; curBox.hidden = useKey; toggle.textContent = useKey ? 'Use my current passphrase instead' : 'I forgot it: use my recovery key'; (useKey ? key : cur).control.focus(); err.textContent = ''; });
    const err = h('p', { class: 'field-error form-error', role: 'alert' });
    const submit = async (e) => {
      e.preventDefault(); err.textContent = '';
      if (next.control.value !== again.control.value) { again.setError('The two are not the same.'); return; }
      const proof = recovered ? { recovered: true } : opened ? { recoveryKey } : useKey ? { recoveryKey: key.control.value } : { current: cur.control.value };
      try { state.info = await call('passphrase.change', { ...proof, next: next.control.value }); close(true); } catch (ex) { if (ex.code === 'weak_passphrase') next.setError(ex.message); else err.textContent = ex.message; }
    };
    const proofRows = opened ? [h('p', { text: `You opened your books with your ${recovered ? 'recovery questions' : 'recovery key'}. Set a new passphrase now and you will not need ${recovered ? 'them' : 'the key'} next time. You can also do it later in Preferences.` })] : [curBox, keyBox, h('p', {}, toggle)];
    dlg.append(h('form', { novalidate: true, on: { submit } }, ...proofRows, next, again, err,
      h('p', { class: 'fine', text: 'Your recovery key keeps working. A passphrase remembered on this PC is forgotten and must be remembered again.' }),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', id: 'change-later', 'data-dismiss': '', on: { click: () => close() }, text: opened ? 'Not now' : 'Cancel' }), h('button', { type: 'submit', class: 'big-btn', id: 'change-go', text: go }))));
  }, { id: 'passphrase-window' }).then((ok) => { if (ok) announce(opened ? 'New passphrase set.' : 'Passphrase changed.'); return ok; });
}

function checkRecoveryDialog() {
  return modal('Check my recovery key', (dlg, close) => {
    const key = field('Recovery key', h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '60', placeholder: 'ABCD-EFGH-IJKL-MNOP-QRST-UVWX-YZ23-4567' }), { hint: 'Type or paste the key you kept. Nothing is changed.' }), out = h('p', { role: 'status', id: 'check-result' });
    dlg.append(h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); out.textContent = ''; try { const r = await call('recovery.check', { recoveryKey: key.control.value }); out.textContent = r.matches ? 'Yes: this key opens your books.' : 'No: this key does not open your books.'; out.className = r.matches ? 'ok' : 'bad'; dlg.dispatchEvent(new Event('formsaved')); } catch (ex) { out.textContent = ex.message; } } } }, key, out, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', on: { click: () => close() }, text: 'Close' }), h('button', { type: 'submit', class: 'big-btn', text: 'Check' }))));
  });
}

function renewRecoveryDialog() {
  return modal('Make a new recovery key', (dlg, close) => {
    const pass = field('Your passphrase', h('input', { type: 'password', autocomplete: 'current-password', maxlength: '1000' }), { hint: 'The old recovery key stops working the moment the new one is made.' }), err = h('p', { class: 'field-error form-error', role: 'alert' });
    dlg.append(h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; try { const r = await call('recovery.renew', { passphrase: pass.control.value }); state.info = r.info; state.recoveryKey = r.recoveryKey; close(true); } catch (ex) { err.textContent = ex.message; } } } }, pass, err, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', on: { click: () => close() }, text: 'Cancel' }), h('button', { type: 'submit', class: 'big-btn', text: 'Make a new key' }))));
  }).then((ok) => { if (ok) { state.ui.screen = 'recovery'; hooks.render(); } });
}

export const TEXT_SIZES = { normal: 1, large: 1.15, larger: 1.3 };
export const applyTextSize = (size) => document.documentElement.style.setProperty('--font-scale', String(TEXT_SIZES[size] || 1));

async function lookHost() {
  const picker = await import('./shared/theme/picker.js'), lists = state.lists, look = h('div', { class: 'look-host', id: 'look-host' });
  if (lists) picker.mountPicker(look, { themes: lists.themes, looks: lists.looks, fonts: lists.fonts, choice: state.settings.choice, sections: ['colours', 'looks', 'fonts'], onChange: async (c) => { picker.applyChoice(document.documentElement, c, lists); try { state.settings = await call('settings.set', { choice: c }); } catch { /* the look still applies for now */ } } });
  return look;
}
function textSizeField() {
  const size = field('Text size', h('select', { id: 'text-size' }, h('option', { value: 'normal', text: 'Normal' }), h('option', { value: 'large', text: 'Large' }), h('option', { value: 'larger', text: 'Larger' })));
  size.control.value = state.settings.textSize || 'normal';
  size.control.addEventListener('change', async () => { applyTextSize(size.control.value); try { state.settings = await call('settings.set', { textSize: size.control.value }); announce('Saved.'); } catch (ex) { size.setError(ex.message); } });
  return size;
}

export const BACKUP_HINT = 'A locked copy of these books, as they are now, wherever you choose. It opens with File, Open books and the passphrase you have today.';
export async function backupBooks(say = notify) {
  try { const r = await call('file.backup'); if (r.saved) say(`Backup saved as ${r.name}. You are still working in your own books.`); } catch (e) { say(e.message); }
}

/** The Theme button: the same choices as in Preferences, on their own. */
export async function themeDialog() {
  const look = await lookHost();
  await modal('Theme', (dlg, close) => dlg.append(textSizeField(), look, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'theme-done', on: { click: () => close() }, text: 'Done' }))), { full: true, id: 'theme-window', guard: false });
}

export async function settingsDialog() {
  const look = await lookHost();
  await modal('Preferences', (dlg, close) => {
    const idle = field('Lock after', h('select', {}, ...[[0, 'Never'], [1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour']].map(([v, l]) => h('option', { value: String(v), text: l }))), { hint: 'Without any use. Your changes are saved first.' }); idle.control.value = String(state.settings.idleMinutes);
    idle.control.addEventListener('change', async () => { try { state.settings = await call('settings.set', { idleMinutes: Number(idle.control.value) }); state.info = await call('state.get'); announce('Saved.'); } catch (ex) { idle.setError(ex.message); } });
    const rememberNote = h('p', { class: 'fine', role: 'status' });
    const kc = state.info?.keychain, remember = kc?.ok ? h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'remember-setting', checked: state.info.remembered, on: { change: async (e) => { try { state.info = await call('remember.set', { enabled: e.target.checked }); announce(e.target.checked ? 'Remembered on this PC.' : 'Forgotten.'); } catch (ex) { e.target.checked = !e.target.checked; rememberNote.textContent = ex.message; announce(ex.message); } } } }), ' Remember on this PC, so I do not have to type my passphrase here') : h('p', { class: 'fine', text: `Remembering is not offered on this computer: ${kc?.reason || 'no protected store.'}` });
    const upd = h('input', { type: 'checkbox', id: 'update-setting', checked: !!state.settings.updateChecks, on: { change: async (e) => { try { state.settings = await call('settings.set', { updateChecks: e.target.checked }); announce('Saved.'); } catch (ex) { e.target.checked = !e.target.checked; updResult.textContent = ex.message; } } } }), updResult = h('p', { class: 'fine', id: 'update-result', role: 'status' });
    const checkNow = h('button', { type: 'button', class: 'tb-btn', id: 'update-check-now', text: 'Check now', on: { click: async () => { updResult.textContent = 'Looking\u2026'; updResult.textContent = await checkForUpdates(); } } });
    const updates = h('div', { class: 'updates' }, h('label', { class: 'check' }, upd, h('span', {}, h('strong', { text: 'Tell me when a new version is out. ' }), h('span', { class: 'fine', text: UPDATE_HINT }))), h('div', { class: 'actions' }, checkNow), updResult);
    const btn = (text, id, fn) => h('button', { type: 'button', class: 'tb-btn', id, on: { click: fn }, text });
    const backupNote = h('p', { class: 'fine', id: 'backup-result', role: 'status' });
    dlg.append(h('div', { class: 'prefs' }, h('section', {}, h('h3', { text: 'Look' }), textSizeField(), look), h('div', { class: 'prefs-side' }, h('section', {}, h('h3', { text: 'Privacy' }), idle, remember, rememberNote), h('section', {}, h('h3', { text: 'Updates' }), updates), ratesSection(),
      h('section', {}, h('h3', { text: 'Backup' }), h('p', { class: 'fine', text: BACKUP_HINT }), h('div', { class: 'actions' }, btn('Save a backup copy\u2026', 'backup-books', () => { backupNote.textContent = ''; backupBooks((m) => { backupNote.textContent = m; }); })), backupNote),
      h('section', {}, h('h3', { text: 'Passphrase and recovery' }), h('div', { class: 'actions' }, btn('Change passphrase\u2026', 'change-pass', async () => {
        // after getting in by a recovery the old passphrase is not asked for; after using the key here, the questions are asked for afresh
        const ok = await passphraseDialog({ recovered: Boolean(state.info?.forgot) }); if (ok && state.info?.questions?.redo) { close(); await questionsDialog({ mode: 'redo' }); } }), btn('Check my recovery key\u2026', 'check-recovery', () => checkRecoveryDialog()), btn('Make a new recovery key\u2026', 'renew-recovery', () => { close(); renewRecoveryDialog(); }),
        kc?.ok && state.info?.questions ? btn(state.info.questions.set ? 'Change recovery questions\u2026' : 'Set up recovery questions\u2026', 'questions-setup', () => { close(); questionsDialog().catch((e) => notify(e.message)); }) : null),
        h('p', { class: 'fine', id: 'questions-note', text: kc?.ok ? QUESTIONS_HINT : `Recovery questions are not offered on this computer: ${kc?.reason || 'no protected store.'}` })),
      h('section', {}, h('h3', { text: NOTICE_TITLE }), h('p', { class: 'fine', text: NOTICE_TEXT }), h('p', { class: 'fine', text: `RT Abacus ${state.version}, by the Recon Towers Dev Department.` })))),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'settings-done', on: { click: () => close() }, text: 'Done' })));
  }, { full: true, id: 'prefs-window', guard: false }); // preferences apply as they are chosen: nothing to throw away
}

/** "Check now" and Help, Check for Updates: one look at the release list, and the answer in plain words. */
export async function checkForUpdates() {
  try {
    const r = await call('update.check');
    if (r.state === 'unsupported') return r.message;
    if (r.state === 'off') return 'Update checks are switched off on this computer.';
    if (r.state === 'error') return r.message || 'Could not reach the release list. Nothing was changed.';
    if (r.state === 'current') return 'No newer version was found.'; // also the true answer when there are no releases yet
    return r.state === 'downloading' ? `Version ${r.version} is available and is downloading. You will be asked before it is installed.` : `Version ${r.version} is available.`;
  } catch (e) { return e.message; }
}
