// Renders docs/brand/icon.svg to build/icon.png (1024x1024) with Electron's own browser engine, for the installers.
// Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 800, height: 600 });
  await win.loadURL('data:text/html,<body></body>');
  const svg = fs.readFileSync(path.join(__dirname, '..', 'docs', 'brand', 'icon.svg'), 'utf8');
  const url = await win.webContents.executeJavaScript(`new Promise((res, rej) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = 1024; c.height = 1024; c.getContext('2d').drawImage(img, 0, 0, 1024, 1024); res(c.toDataURL('image/png')); }; img.onerror = () => rej(new Error('the svg did not load')); img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'; })`);
  fs.mkdirSync(path.join(__dirname, '..', 'build'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), Buffer.from(url.split(',')[1], 'base64'));
  app.quit();
});
