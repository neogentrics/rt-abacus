'use strict';
// RT Abacus: the window, and the one place the books are held. The rules this file keeps from the first day:
//  - the page is a local file and cannot reach the network (every web request is refused below, and no name resolves);
//  - no page script can use Node, and the window cannot open another window or go to another page;
//  - the page can only send the commands in api.js, from this window's own page, and gets plain answers back;
//  - the passphrase, the file key and the file bytes never leave this process.
// The app makes no network request unless the person has said yes to update checks (updates.js); exchange rates come later, each by name.
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, shell, session: electronSession } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const vault = require('./modules/recon-vault/vault.js');
const money = require('./modules/recon-money/money.js');
const { MINOR_DIGITS } = require('./modules/recon-money/iso4217.js');
const L = require('./modules/recon-ledger/ledger.js');
const schedule = require('./modules/recon-schedule/schedule.js');
const { Session, AppError, FILE_EXTENSION } = require('./session');
const { createApi } = require('./api');
const { makeSettings } = require('./settings');
const { makeKeychain } = require('./keychain');
const { menuTemplate } = require('./menu');
const { makeUpdates, HOST_RULES } = require('./updates');
const { Updater } = require('./core/updater/updater');
const { refusePortable } = require('./core/system-check/system-check');

const RENDERER = path.join(__dirname, '..', 'renderer'), SHARED = path.join(RENDERER, 'shared', 'theme');
const TEST = !app.isPackaged && process.env.RTABACUS_TEST === '1';          // test hooks exist only in an unpackaged copy
const SMOKE = process.argv.includes('--smoke');
if (TEST && process.env.RTABACUS_USERDATA) app.setPath('userData', process.env.RTABACUS_USERDATA);
app.commandLine.appendSwitch('host-resolver-rules', HOST_RULES);            // a second lock under the refusal below: no name resolves except GitHub's, which updates.js allows only after a yes
if (TEST) globalThis.__rt = { next: null, texts: [] };                      // the tests say which path a dialog "chooses"

let win = null, session = null, api = null, settings = null, updates = null;

const readJson = (f) => JSON.parse(fs.readFileSync(path.join(SHARED, f), 'utf8'));
const themeLists = () => { try { return { themes: readJson('themes.json'), looks: readJson('looks.json'), fonts: readJson('fonts.json') }; } catch { return null; } };

const dialogs = {
  async saveNew() {
    if (TEST) { const p = globalThis.__rt.next; globalThis.__rt.next = null; return p; }
    const r = await dialog.showSaveDialog(win, { title: 'Where should the new books be kept?', defaultPath: path.join(app.getPath('documents'), `My books${FILE_EXTENSION}`), filters: [{ name: 'RT Abacus books', extensions: [FILE_EXTENSION.slice(1)] }], properties: ['createDirectory', 'showOverwriteConfirmation'] });
    return r.canceled || !r.filePath ? null : (r.filePath.toLowerCase().endsWith(FILE_EXTENSION) ? r.filePath : `${r.filePath}${FILE_EXTENSION}`);
  },
  async open() {
    if (TEST) { const p = globalThis.__rt.next; globalThis.__rt.next = null; return p; }
    const r = await dialog.showOpenDialog(win, { title: 'Open books', filters: [{ name: 'RT Abacus books', extensions: [FILE_EXTENSION.slice(1)] }], properties: ['openFile'] });
    return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
  },
  async saveText(name, text) {
    if (TEST) { globalThis.__rt.texts.push({ name, text }); return true; }
    const r = await dialog.showSaveDialog(win, { title: 'Save your recovery key', defaultPath: path.join(app.getPath('documents'), name), filters: [{ name: 'Text', extensions: ['txt'] }] });
    if (r.canceled || !r.filePath) return false; fs.writeFileSync(r.filePath, text, { encoding: 'utf8', flag: 'wx' }); return true;
  },
};

const trusted = (event) => win && event.sender === win.webContents && event.senderFrame && String(event.senderFrame.url).startsWith(pathToFileURL(RENDERER).href);
const send = (channel, payload) => { if (win && !win.isDestroyed()) win.webContents.send(channel, payload); };

function setup() {
  const dir = app.getPath('userData');
  settings = makeSettings({ dir });
  const keychain = makeKeychain({ safeStorage: require('electron').safeStorage, dir });
  session = new Session({ vault, L, money, schedule, keychain, params: TEST && process.env.RTABACUS_FAST === '1' ? { logN: 14, r: 8, p: 1 } : undefined, idleMs: settings.get().idleMinutes * 60000,
    wait: TEST && process.env.RTABACUS_FAST === '1' ? async () => {} : undefined, onEvent: (name) => send('rt:event', { name, info: session.info() }) });
  updates = makeUpdates({ settings, Updater, send: (s) => { send('rt:event', { name: 'update', status: { state: s.state, version: s.version } }); menu(); } });
  if (TEST) { globalThis.__rt.updates = updates; globalThis.__rt.session = session; }
  api = createApi({ session, settings, dialogs, money, L, vault, currencies: Object.keys(MINOR_DIGITS).sort(), themeLists, locale: app.getLocale() || 'en-US', version: app.getVersion(), updates, openPage: (url) => TEST ? (globalThis.__rt.opened = url, Promise.resolve()) : shell.openExternal(url) });

  ipcMain.handle('rt:call', async (event, name, args) => {
    if (!trusted(event)) return { ok: false, code: 'untrusted', message: 'That request did not come from the app.' };
    try { return { ok: true, value: await api.call(name, args) }; }
    catch (e) {
      if (e instanceof AppError) return { ok: false, code: e.code, message: e.message, tries: e.tries };
      console.error(`rtabacus: ${name} failed: ${e && e.name}: ${e && e.message}`); // the message only: never the arguments
      return { ok: false, code: 'error', message: 'Something went wrong. Nothing was changed.' };
    }
  });
  ipcMain.handle('rt:print', (event) => { if (!trusted(event)) return false; return new Promise((resolve) => win.webContents.print({ printBackground: false, silent: false }, (ok) => resolve(ok))); });
  ipcMain.handle('rt:copy-recovery', (event) => { // only the pending recovery key can be copied, and it is cleared from the clipboard after a minute
    if (!trusted(event)) return false; let key; try { key = session.recoveryKeyOnce(); } catch { return false; } if (!key) return false;
    clipboard.writeText(key); setTimeout(() => { try { if (clipboard.readText() === key) clipboard.clear(); } catch { /* the app is closing */ } }, 60000); return true;
  });
}

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ send: (command) => send('rt:menu', command), mac: process.platform === 'darwin', devtools: !app.isPackaged, update: updates ? updates.status() : null,
    about: () => dialog.showMessageBox(win, { type: 'info', title: 'About RT Abacus', message: `RT Abacus ${app.getVersion()}`, detail: 'A budget and money tracker kept in one file locked with your own passphrase. It sends nothing anywhere.\nIt keeps records and does arithmetic with them: it is not financial advice.\nBy the Recon Towers Dev Department.' }) })));
}

function open() {
  setup(); menu(); updates.start();
  const ses = electronSession.defaultSession;
  ses.webRequest.onBeforeRequest((details, done) => done({ cancel: !(/^(file|devtools|chrome-extension):/i.test(details.url) || (details.webContentsId == null && updates.allows(details.url))) })); // only the app's own files load; GitHub only for the updater, after a yes, never for the page
  ses.setSpellCheckerEnabled(false); ses.setPermissionRequestHandler((contents, permission, done) => done(false));
  win = new BrowserWindow({ width: 1180, height: 780, minWidth: 900, minHeight: 600, title: 'RT Abacus', show: !SMOKE, backgroundColor: '#14112b',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, webSecurity: true } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.on('close', (event) => { // never lose a recovery key or a change without saying so
    const info = session.info(); if (info.state !== 'unlocked' || TEST) return;
    if (info.recoveryPending) { const choice = dialog.showMessageBoxSync(win, { type: 'warning', buttons: ['Go back', 'Quit anyway'], defaultId: 0, cancelId: 0, title: 'Your recovery key', message: 'You have not confirmed your recovery key.', detail: 'It is shown only once. If you quit now and forget your passphrase, nobody can open your books.' }); if (choice === 0) { event.preventDefault(); return; } }
    if (info.dirty) { try { session.saveNow(); } catch (e) { const choice = dialog.showMessageBoxSync(win, { type: 'error', buttons: ['Go back', 'Quit and lose the latest changes'], defaultId: 0, cancelId: 0, title: 'Could not save', message: 'Your latest changes could not be saved.', detail: session.info().saveError || '' }); if (choice === 0) event.preventDefault(); } }
  });
  win.on('close', (event) => { if (event.defaultPrevented) updates.cancelRestart(); }); // someone kept a window open: a later quit is an ordinary quit
  win.on('closed', () => { try { session.dek && session.dek.fill(0); } catch { /* already gone */ } win = null; });
  win.loadFile(path.join(RENDERER, 'index.html'));
  if (SMOKE) win.webContents.once('did-finish-load', async () => {
    const ok = await win.webContents.executeJavaScript(`new Promise((done) => { const check = () => document.documentElement.dataset.ready === '1' ? done(true) : setTimeout(check, 50); check(); setTimeout(() => done(false), 20000); })`);
    console.log(ok ? 'rtabacus: window loaded' : 'rtabacus: window loaded but the page did not start'); app.exit(ok ? 0 : 1);
  });
}

// A portable file on an unsupported Windows says why and closes; an installed copy is never stopped at start.
if (refusePortable({ app, dialog, name: 'RT Abacus' })) { /* closing */ }
else if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.whenReady().then(open);
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
}
