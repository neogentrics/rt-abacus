'use strict';
// The only door between the page and the app. The page gets three things: `call` (a command by name, with plain arguments, answered with
// { ok, value } or { ok: false, code, message }), `on` (events from the app: locked, saved, ...), and two small actions for the recovery key.
// The main process decides which commands exist and who may send them; nothing here is trusted by the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('abacus', Object.freeze({
  call: (name, args) => ipcRenderer.invoke('rt:call', String(name), args),
  onEvent: (callback) => { const h = (event, payload) => callback(payload); ipcRenderer.on('rt:event', h); return () => ipcRenderer.removeListener('rt:event', h); },
  onMenu: (callback) => { const h = (event, command) => callback(String(command)); ipcRenderer.on('rt:menu', h); return () => ipcRenderer.removeListener('rt:menu', h); },
  print: () => ipcRenderer.invoke('rt:print'),
  copyRecovery: () => ipcRenderer.invoke('rt:copy-recovery'),
}));
