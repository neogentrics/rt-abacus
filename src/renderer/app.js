// RT Abacus: starting up, choosing which screen to show, and keeping what is on it fresh.
import { h, clear, call, $, announce, modal, notify, forms, formHooks, keepFocus } from './dom.js';
import { aboutDialog } from './about.js';
import { state, hooks } from './state.js';
import { welcomeScreen, createScreen, unlockScreen, recoveryScreen } from './welcome.js';
import { workspaceScreen } from './workspace.js';
import { noticeDialog, settingsDialog, checkForUpdates, applyTextSize } from './settings.js';
import { helpDialog } from './help.js';
import { ratesChanged } from './rates.js';

let current = null; // the open screen's node, when it can refresh itself

function screenName() {
  if (state.info?.state === 'unlocked') return state.info.recoveryPending ? 'recovery' : 'workspace';
  return ['welcome', 'create', 'unlock'].includes(state.ui.screen) ? state.ui.screen : 'welcome';
}
let drawn = '';
function render() {
  const again = screenName() === drawn; drawn = screenName();
  if (again) keepFocus(draw); else draw();
}
function draw() {
  const root = $('#root'), name = screenName(); clear(root); current = null;
  const build = { welcome: welcomeScreen, create: createScreen, unlock: unlockScreen, recovery: recoveryScreen, workspace: workspaceScreen }[name];
  const node = build(); root.append(node); if (node.refresh) current = node; document.title = name === 'workspace' && state.info?.fileName ? `${state.info.fileName}: RT Abacus` : 'RT Abacus';
  const focus = node.querySelector('[autofocus]') || (name === 'welcome' ? node.querySelector('#new-books') : null); focus?.focus();
}
async function refreshBooks() {
  if (state.info?.state !== 'unlocked') { state.books = null; return; }
  const first = !state.books; // just unlocked: the list must be loaded too, or it looks as if the books are empty
  state.books = await call('books.get'); if (!state.books.ledgers.some((l) => l.id === state.ui.ledgerId)) { state.ui.ledgerId = state.books.ledgers[0]?.id || null; state.ui.accountId = null; }
  if (state.ui.accountId && !state.books.accounts.some((a) => a.id === state.ui.accountId)) state.ui.accountId = null;
  if (first) { state.ui.askSet = true; await refreshRows(); }
}
async function refreshRows() {
  if (!state.books) return;
  const args = { ledgerId: state.ui.ledgerId, status: state.ui.showVoid ? 'any' : 'active', limit: state.ui.limit }; if (state.ui.accountId) args.accountId = state.ui.accountId; if (state.ui.text.trim()) args.text = state.ui.text.trim();
  state.rows = await call('tx.list', args);
}
async function loadRecent() { try { state.recent = await call('recent.list'); } catch { state.recent = []; } }
async function start() { // used after a lock: refresh what the welcome and unlock screens need, then draw
  await loadRecent(); render();
}
Object.assign(hooks, { render: () => { render(); }, refreshBooks, refreshRows, start });

// ---------- closing ----------
const reportPending = () => window.abacus.reportPending(forms.holding() || Boolean(state.info?.dirty || state.info?.saveError));
formHooks.changed = reportPending;
// Every way of closing comes here first: typed forms ask, then the app saves. The window goes only if both say yes.
const beforeClose = async () => (await forms.confirmAll()) && (await call('close.prepare')).ok === true;

// ---------- events from the app ----------
function onEvent({ name, info, status }) {
  if (name === 'update') { onUpdate(status); return; }
  // New rates: the total beside "All accounts" and Settings follow. No state of the books comes with this one, so what is known stays.
  if (name === 'rates') { current?.refresh?.(); ratesChanged(); return; }
  const was = state.info; state.info = info; reportPending();
  if (name === 'locked' || name === 'idle-locked') {
    const lost = forms.holding(); // only the idle lock can get here with something typed: a lock asked for asks first
    for (const d of document.querySelectorAll('dialog[open]')) d.dispatchEvent(new Event('cancel', { cancelable: true })); // nothing of the books stays on the page
    document.getElementById('notify').hidden = true; /* a notice about the books does not stay over the lock screen */
    state.books = null; state.rows = { rows: [], total: 0 }; state.recoveryKey = null; state.ui.screen = 'unlock'; state.ui.accountId = null; state.ui.text = ''; state.ui.view = 'tx'; state.ui.month = null;
    state.ui.message = name === 'idle-locked' ? `Locked after ${was?.idleMinutes ?? info.idleMinutes} minutes without use.${lost ? ' What was typed in an open form was not kept.' : ''}` : '';
    // The lock forgot the file's path on the screen's side; ask the app for the last file again, so the unlock screen knows it and whether a key is remembered.
    if (state.ui.closing) { state.ui.closing = false; state.ui.ledgerId = null; state.chosen = null; state.ui.screen = 'welcome'; state.ui.message = ''; loadRecent().then(render); return; } // Close books: back to the start screen
    loadRecent().then(() => call('file.choose', { recent: 0 })).then((c) => { state.chosen = c; render(); }).catch(() => { state.ui.screen = 'welcome'; render(); });
    return;
  }
  if (name === 'remember-failed') notify('The key was not remembered: the keyring did not open. Your books are fine; you will be asked for your passphrase.');
  if (name === 'idle-lock-blocked') { announce('The books could not lock yet: finish the recovery key or fix the save problem first.'); }
  if (['saved', 'changed', 'save-error'].includes(name)) current?.status?.();
}
/** The saved theme on the window, and Auto following the computer from here on. A theme that no longer exists is moved to its new one, and the person is told once. */
async function dressWindow(lists) {
  const picker = await import('./shared/theme/picker.js'), root = document.documentElement;
  const replaced = picker.replacedTheme(state.settings.choice.theme, lists.themes);
  if (replaced) {
    try { state.settings = await call('settings.set', { choice: picker.cleanChoice(state.settings.choice, lists) }); notify(`Your colour theme is no longer offered. It is now ${replaced.family.label}. You can change it under Theme.`); } catch { /* still shown in its new colours; asked again next time */ }
  }
  picker.applyChoice(root, state.settings.choice, lists);
  picker.followSystem(() => picker.applyChoice(root, state.settings.choice, lists));
}
// The shared card and window are made by recon-core: they are told here to take the look, as the theme asks (recon-theme 0.8.0).
const dressed = () => { document.querySelector('.rt-update-notice')?.classList.add('look-card'); document.getElementById('whatsNew')?.classList.add('shortcuts'); };
function onUpdate(status) { notice.update(status); notice.refresh?.(); dressed(); }
// The card for a new version (recon-core's update notice). Nothing here asks the network: the app's main process tells it what the updater found.
const notice = window.RTUpdate.createUpdateNotice({
  text: () => ({ ready: 'Version {version} is ready to install.', available: 'Version {version} is available.', restart: 'Restart to update', download: 'Open the download page', later: 'Later', label: 'Update', dot: 'Update ready' }),
  onRestart: () => call('update.install').catch(() => {}), onDownload: () => call('update.openPage').catch(() => {}),
  canRestart: () => (state.info?.recoveryPending ? 'Finish your recovery key first.' : ''),
  dotTarget: () => document.querySelector('#open-settings'),
});
// What changed, once after an update; Help, What's new shows this version's notes at any time.
const whatsNew = window.RTWhatsNew.create({ openOnline: () => call('whatsNew.openOnline').catch(() => {}) });
async function showWhatsNew(onStart) {
  const notes = await call('whatsNew.get', { onStart });
  if (notes || !onStart) whatsNew.show({ heading: `What’s new in RT Abacus ${state.version}`, entries: notes?.entries ?? [] });
  dressed();
}
function onMenu(cmd) {
  if (cmd === 'whats-new') { showWhatsNew(false).catch(() => {}); return; }
  if (cmd === 'update-restart') { call('update.install').catch(() => {}); return; }
  if (cmd === 'update-check') { checkForUpdates().then((m) => modal('Check for updates', (dlg, close) => { dlg.append(h('p', { role: 'status', text: m }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'update-dialog-close', on: { click: () => close() }, text: 'Close' }))); })); return; }
  if (cmd === 'notice') { noticeDialog(false); return; }
  if (cmd === 'help') { helpDialog(); return; }
  if (cmd === 'about') { aboutDialog(); return; }
  if (state.info?.state === 'unlocked' && !state.info.recoveryPending) { current?.menu?.(cmd); return; }
  if (state.info?.state !== 'unlocked') { if (cmd === 'new') { state.ui.screen = 'create'; render(); } else if (cmd === 'open') $('#open-books')?.click(); }
}

// Any use of the window keeps the books unlocked: tell the app, at most every few seconds.
let lastTouch = 0;
function touch() { const t = Date.now(); if (t - lastTouch < 5000 || state.info?.state !== 'unlocked') return; lastTouch = t; call('activity.touch').catch(() => {}); }

async function boot() {
  const s = await call('state.get'); state.info = s; state.locale = s.locale; state.settings = s.settings; state.version = s.version;
  applyTextSize(state.settings.textSize);
  const [currencies, lists] = await Promise.all([call('currencies.list'), call('theme.lists')]); state.currencies = currencies; state.lists = lists; await loadRecent();
  if (lists) await dressWindow(lists);
  window.abacus.onEvent(onEvent); window.abacus.onMenu(onMenu); window.abacus.onCloseRequest(beforeClose);
  for (const ev of ['keydown', 'pointerdown', 'wheel']) document.addEventListener(ev, touch, { passive: true, capture: true });
  call('update.get').then((u) => { onUpdate(u); }).catch(() => {});
  if (state.info.state === 'unlocked') await refreshBooks();
  render(); reportPending(); document.documentElement.dataset.ready = '1';
  if (!state.settings.noticeAccepted) await noticeDialog(true);
  showWhatsNew(true).catch(() => {});
}
boot().catch((e) => { clear($('#root')).append(h('main', { class: 'screen' }, h('div', { class: 'welcome-card look-card' }, h('h1', { text: 'RT Abacus could not start' }), h('p', { text: String(e && e.message || e) })))); document.documentElement.dataset.ready = '1'; });
