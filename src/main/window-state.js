'use strict';
// The window comes back where it was: its place, its size and whether it filled the screen. A place that is no longer on any screen is ignored.
const fs = require('node:fs');
const path = require('node:path');

const onScreen = (b, displays) => displays.some(({ workArea: a }) => b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 100);

function rememberWindow({ dir, screen, width, height }) {
  const file = path.join(dir, 'window.json'); let saved = null;
  try { const s = JSON.parse(fs.readFileSync(file, 'utf8')); if (['x', 'y', 'width', 'height'].every((k) => Number.isInteger(s[k])) && s.width >= 900 && s.height >= 600 && onScreen(s, screen.getAllDisplays())) saved = s; } catch { /* first start, or a damaged file: the usual size */ }
  return {
    bounds: saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : { width, height },
    watch(win) {
      if (saved?.maximized) win.maximize();
      win.on('close', () => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* not remembering is harmless */ } });
    },
  };
}

module.exports = { rememberWindow, onScreen };
