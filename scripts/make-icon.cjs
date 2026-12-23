// Renders docs/brand/icon.svg with Electron's own browser engine, for the installers: build/icon.png (1024) for Windows and
// macOS, and build/icons/NxN.png for Linux (GNOME looks for the ordinary sizes and shows a plain gear if there is only 1024).
// Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 800, height: 600 });
  await win.loadURL('data:text/html,<body></body>');
  const svg = fs.readFileSync(path.join(__dirname, '..', 'docs', 'brand', 'icon.svg'), 'utf8');
  const render = (n) => win.webContents.executeJavaScript(`new Promise((res, rej) => { const img = new Image(); img.onload = () => { const c = document.createElement('canvas'); c.width = ${n}; c.height = ${n}; c.getContext('2d').drawImage(img, 0, 0, ${n}, ${n}); res(c.toDataURL('image/png')); }; img.onerror = () => rej(new Error('the svg did not load')); img.src = 'data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}'; })`);
  const build = path.join(__dirname, '..', 'build'), save = async (file, n) => fs.writeFileSync(file, Buffer.from((await render(n)).split(',')[1], 'base64'));
  fs.mkdirSync(path.join(build, 'icons'), { recursive: true });
  await save(path.join(build, 'icon.png'), 1024);
  for (const n of [16, 24, 32, 48, 64, 128, 256, 512]) await save(path.join(build, 'icons', `${n}x${n}.png`), n);
  app.quit();
});
