'use strict';
// Closing never loses work: the main-process half (docs/close-guard.md). The page half is save-all.js.
//
// Every way of closing a window or the app waits here until the page says everything is saved: the close button and
// Alt+F4, Quit, a tray's quit, Restart to update, and Windows or Linux sign-out and shutdown. A page that says no, or
// whose user cancels, keeps its window, and the app stays open. This file only uses what the app hands it.

const CHANNELS = Object.freeze({
  ask: 'close-guard:save',       // main → page, (id): save everything, then answer
  answer: 'close-guard:saved',   // page → main, ({ id, ok })
  state: 'close-guard:state',    // page → main, ({ pending }): at load, and whenever "something is unsaved" changes
});

/**
 * app, ipcMain: Electron's. powerMonitor: Electron's, once the app is ready (Linux and macOS shutdown), or null.
 * onCancel(what): a close ('window') or a quit ('quit') did not happen, so the app can undo its own "we're closing".
 */
function createCloseGuard({ app, ipcMain, powerMonitor = null, onCancel = () => {} }) {
  const windows = new Map();
  let asked = 0;
  let quitCleared = false;       // every window has saved, so let the quit through
  let quitting = null;           // the quit that is waiting on the pages, if one is

  const usable = (win) => !win.isDestroyed() && !win.webContents.isDestroyed?.() && !win.webContents.isCrashed();
  const entryFor = (contents) => [...windows].find(([win]) => !win.isDestroyed() && win.webContents === contents)?.[1];
  const anyPending = () => [...windows.values()].some((entry) => entry.pending);

  ipcMain.on(CHANNELS.state, (event, state) => {
    const entry = entryFor(event.sender);
    if (entry) { entry.ready = true; entry.pending = !!state?.pending; }
  });
  ipcMain.on(CHANNELS.answer, (event, reply) => {
    const entry = entryFor(event.sender);
    if (entry && reply && reply.id === entry.askId) entry.answer?.(reply.ok === true);
  });

  /** Ask one window's page to save. True when it is safe to close that window. */
  function ask(win) {
    const entry = windows.get(win);
    // Nothing can be asked of a page that never started or has gone; drafts.js covers what it held.
    if (!entry || !entry.ready || !usable(win)) return Promise.resolve(true);
    if (entry.asking) return entry.asking;
    if (entry.pending) {                 // the user may have to choose where to save: bring the window to them
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    entry.asking = new Promise((resolve) => {
      const gone = () => done(true);
      function done(ok) {
        if (entry.answer !== done) return;
        entry.answer = null;
        entry.asking = null;
        entry.cleared = ok;
        if (!win.isDestroyed()) win.webContents.removeListener('render-process-gone', gone);
        resolve(ok);
      }
      entry.answer = done;
      entry.askId = ++asked;
      win.webContents.once('render-process-gone', gone);
      win.webContents.send(CHANNELS.ask, entry.askId);
    });
    return entry.asking;
  }

  /** Quit, once every window has saved. Stops at the first one that says no. */
  function quit() {
    if (!quitting) {
      quitting = (async () => {
        for (const win of [...windows.keys()]) if (!(await ask(win))) return false;
        return true;
      })().then((ok) => {
        quitting = null;
        if (ok) { quitCleared = true; app.quit(); } else { reset(); onCancel('quit'); }
        return ok;
      });
    }
    return quitting;
  }

  /** Forget what was cleared, when a close or a quit that was let through didn't happen after all. */
  function reset() {
    quitCleared = false;
    for (const entry of windows.values()) entry.cleared = false;
  }

  /**
   * Guard a window. Its listener goes first, whenever this is called; the app's own 'close' listeners must do nothing
   * when event.defaultPrevented is set: the window isn't closing yet.
   */
  function watch(win) {
    const entry = { ready: false, pending: false, cleared: false, asking: null, answer: null, askId: 0 };
    windows.set(win, entry);
    win.prependListener('close', (event) => {
      if (entry.cleared || quitCleared || !entry.ready || !usable(win)) return;
      event.preventDefault();
      if (quitting) return;
      ask(win).then((ok) => {
        if (!ok) onCancel('window');
        else if (!win.isDestroyed()) win.close();
      });
    });
    // Windows sign-out or shutdown. Holding it is only right when something would be lost.
    win.on('query-session-end', (event) => { if (anyPending()) { event.preventDefault(); quit(); } });
    win.on('closed', () => { entry.answer?.(true); windows.delete(win); });
  }

  // First in line, so the app's own before-quit work can see that the quit is being held.
  app.prependListener('before-quit', (event) => {
    if (quitCleared || ![...windows.values()].some((entry) => entry.ready)) return;
    event.preventDefault();
    quit();
  });
  // Linux and macOS shutdown.
  powerMonitor?.on('shutdown', (event) => { if (anyPending()) { event.preventDefault(); quit(); } });

  return { watch, reset, quit, anyPending };
}

module.exports = { createCloseGuard, CHANNELS };
