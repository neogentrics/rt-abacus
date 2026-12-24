'use strict';
// The only door between the page and the app. The page gets: `call` (a command by name, with plain arguments, answered with
// { ok, value } or { ok: false, code, message }), `on` (events from the app: locked, saved, ...), two small actions for the recovery key,
// and two for closing (core/close-guard): the app asks before the window goes, and the page says when something is unsaved.
// The main process decides which commands exist and who may send them; nothing here is trusted by the page.
const { contextBridge, ipcRenderer } = require('electron');

let beforeClose = null;
ipcRenderer.on('close-guard:save', async (event, id) => { // the window stays unless the page answers yes
  let ok = false;
  try { ok = beforeClose ? (await beforeClose()) === true : true; } finally { ipcRenderer.send('close-guard:saved', { id, ok }); }
});

contextBridge.exposeInMainWorld('abacus', Object.freeze({
  onCloseRequest: (callback) => { beforeClose = callback; },
  reportPending: (pending) => ipcRenderer.send('close-guard:state', { pending: Boolean(pending) }),
  call: (name, args) => ipcRenderer.invoke('rt:call', String(name), args),
  onEvent: (callback) => { const h = (event, payload) => callback(payload); ipcRenderer.on('rt:event', h); return () => ipcRenderer.removeListener('rt:event', h); },
  onMenu: (callback) => { const h = (event, command) => callback(String(command)); ipcRenderer.on('rt:menu', h); return () => ipcRenderer.removeListener('rt:menu', h); },
  print: () => ipcRenderer.invoke('rt:print'),
  copyRecovery: () => ipcRenderer.invoke('rt:copy-recovery'),
}));
