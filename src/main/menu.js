'use strict';
// The menu. Every item only tells the page what the person asked for; the page does it (and refuses what is not possible just then).
function menuTemplate({ send, about, mac = false, devtools = false, update = null }) {
  const item = (label, command, accelerator) => ({ label, accelerator, click: () => send(command) });
  const file = [item('&New books\u2026', 'new', 'CmdOrCtrl+Shift+N'), item('&Open books\u2026', 'open', 'CmdOrCtrl+O'), { type: 'separator' }, item('&Close books', 'close-books'), item('&Lock now', 'lock', 'CmdOrCtrl+L'), { type: 'separator' }, mac ? { role: 'close' } : { role: 'quit' }];
  const edit = [item('&Add a transaction', 'add', 'CmdOrCtrl+N'), item('Add a &transfer', 'transfer', 'CmdOrCtrl+T'), item('Add a &bill', 'bill', 'CmdOrCtrl+B'), { type: 'separator' }, item('&Undo last change', 'undo', 'CmdOrCtrl+Z'), { type: 'separator' }, item('&Find', 'find', 'CmdOrCtrl+F'), { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' }, item('Pre&ferences\u2026', 'settings', 'CmdOrCtrl+,')];
  const view = [item('&Money', 'money', 'CmdOrCtrl+1'), item('&Bills', 'bills', 'CmdOrCtrl+2'), item('&Calendar', 'calendar', 'CmdOrCtrl+3'), item('Jobs and &pay', 'pay', 'CmdOrCtrl+4'), { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomIn', accelerator: 'CmdOrCtrl+=', visible: false }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(devtools ? [{ type: 'separator' }, { role: 'toggleDevTools' }] : [])];
  const help = [item('Help &pages', 'help', 'F1'), { type: 'separator' }, item('&Not financial advice', 'notice'), { type: 'separator' }, ...(update && update.state === 'ready' ? [item(`&Restart to Update (${String(update.version || '').replace(/[^0-9A-Za-z.+-]/g, '')})`, 'update-restart')] : []), item('Check for &Updates\u2026', 'update-check'), { label: `&About RT Abacus`, click: about }];
  const t = [{ label: '&File', submenu: file }, { label: '&Edit', submenu: edit }, { label: '&View', submenu: view }, { label: '&Help', submenu: help }];
  return mac ? [{ label: 'RT Abacus', submenu: [{ label: 'About RT Abacus', click: about }, { type: 'separator' }, { role: 'hide' }, { role: 'quit' }] }, ...t] : t;
}
module.exports = { menuTemplate };
