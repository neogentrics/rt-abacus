'use strict';
// Text contrast on whatever screen is showing, in many colour themes: the text's colour against the pixels really behind it.
// The walkthrough calls it wherever it takes a picture when RTABACUS_CONTRAST names a file for the report:
//   RTABACUS_CONTRAST=contrast.json xvfb-run -a npm run test:app     (CONTRAST_THEMES_ONLY=1: skip the other looks, much faster)
// A report, not a pass or fail: read it, and look at the screen it names. Text half scrolled out of sight can be reported
// wrongly, and so can the built-in time boxes.
const zlib = require('node:zlib');
const fs = require('node:fs');
const themes = require('../src/renderer/shared/theme/themes.json').themes;
const lookIds = require('../src/renderer/shared/theme/looks.json').looks.map((l) => l.id);

function decode(png) {
  let at = 8, w = 0, h = 0, type = 0; const idat = [];
  while (at < png.length) {
    const len = png.readUInt32BE(at), kind = png.toString('latin1', at + 4, at + 8), data = png.subarray(at + 8, at + 8 + len);
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); type = data[9]; }
    if (kind === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp, raw = zlib.inflateSync(Buffer.concat(idat)), out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = y && x >= bpp ? out[(y - 1) * stride + x - bpp] : 0;
      let p = 0;
      if (f === 1) p = a; else if (f === 2) p = b; else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * stride + x] = (raw[row + x] + p) & 255;
    }
  }
  return { w, h, bpp, data: out };
}
const lin = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

// in the page: every piece of text a person can see now
const collect = () => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255]; };
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest(':disabled') || el.tagName === 'OPTION' || el.closest('[aria-hidden="true"]')) continue;
    let rect = null, text = '';
    if (el.tagName === 'SELECT') { text = el.selectedOptions[0]?.textContent || ''; const r = el.getBoundingClientRect(); rect = { x: r.x + 8, y: r.y + 4, width: Math.max(4, r.width - 40), height: r.height - 8 }; }
    else if (el.tagName === 'INPUT' && !['checkbox', 'radio', 'password', 'range', 'color', 'hidden'].includes(el.type) && el.value) { text = el.value; const r = el.getBoundingClientRect(); rect = { x: r.x + 6, y: r.y + 4, width: Math.min(r.width - 12, 8 * text.length), height: r.height - 8 }; }
    else {
      const node = [...el.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
      if (!node) continue;
      const range = document.createRange(); range.selectNodeContents(node); const r = range.getClientRects()[0]; if (!r) continue; rect = r; text = node.textContent.trim();
    }
    if (rect.width < 3 || rect.height < 3) continue;
    const mx = rect.x + rect.width / 2, my = rect.y + rect.height / 2;
    if (mx < 0 || my < 0 || mx >= innerWidth || my >= innerHeight) continue;
    const hit = document.elementFromPoint(mx, my); if (!(hit === el || el.contains(hit))) continue;
    const cs = getComputedStyle(el), svg = el instanceof SVGElement;
    let opacity = 1, gone = false; for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); opacity *= Number(s.opacity); if (s.visibility === 'hidden') gone = true; }
    if (gone || opacity < 0.05) continue;
    const c = rgba(svg ? cs.fill : cs.color); c[3] *= opacity;
    const size = parseFloat(cs.fontSize), large = size >= 24 || (size >= 18.6 && Number(cs.fontWeight) >= 700);
    const who = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`;
    const holder = el.parentElement?.closest('[class]');
    out.push({ who: `${holder && typeof holder.className === 'string' ? `.${holder.className.trim().split(/\s+/)[0]} > ` : ''}${who}`, text: text.slice(0, 30), c, need: large ? 3 : 4.5, x: rect.x, y: rect.y, w: rect.width, h: rect.height });
  }
  return { items: out, vw: innerWidth };
};

const combos = [];
const deflook = lookIds.includes('solid') ? 'solid' : lookIds[0];
for (const t of themes) combos.push([t.id, t.tone, deflook]);
for (const look of lookIds) if (look !== deflook && !process.env.CONTRAST_THEMES_ONLY) for (const id of ['light', 'dark', 'yellow', 'blue', 'contrast']) { const t = themes.find((x) => x.id === id); if (t) combos.push([t.id, t.tone, look]); }

const worst = new Map();
async function measure(win, screen) {
  const only = process.env.CONTRAST_SCREENS; if (only && !only.split(',').some((s) => screen.startsWith(s))) return;
  const before = await win.evaluate(() => { const d = document.documentElement.dataset; const still = new CSSStyleSheet(); still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important; caret-color: transparent !important; }'); window.__still = still; document.adoptedStyleSheets = [...document.adoptedStyleSheets, still]; return { theme: d.theme, tone: d.tone, surface: d.surface }; });
  for (const [theme, tone, surface] of combos) {
    await win.evaluate((v) => Object.assign(document.documentElement.dataset, v), { theme, tone, surface });
    const { items, vw } = await win.evaluate(collect);
    await win.evaluate(() => { const s = new CSSStyleSheet(); s.replaceSync('*, *::before, *::after, ::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; text-decoration-color: transparent !important; } svg text, svg tspan { fill: transparent !important; }'); window.__hide = s; document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; });
    const img = decode(await win.screenshot());
    await win.evaluate(() => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== window.__hide); });
    const scale = img.w / vw;
    for (const it of items) {
      const found = [];
      for (let i = 1; i <= 9; i++) for (let j = 1; j <= 3; j++) {
        const px = Math.min(img.w - 1, Math.max(0, Math.round((it.x + (it.w * i) / 10) * scale))), py = Math.min(img.h - 1, Math.max(0, Math.round((it.y + (it.h * j) / 4) * scale))), o = (py * img.w + px) * img.bpp;
        const bg = [img.data[o], img.data[o + 1], img.data[o + 2]], fg = bg.map((v, k) => it.c[k] * it.c[3] + v * (1 - it.c[3]));
        found.push(ratio(lum(...fg), lum(...bg)));
      }
      found.sort((a, b) => a - b); const r = found[Math.floor(found.length * 0.25)];
      if (r < it.need) {
        const key = `${it.who} "${it.text}"`, e = worst.get(key) || { key, need: it.need, ratio: 99, at: '', combos: new Set(), screens: new Set() };
        if (r < e.ratio) { e.ratio = r; e.at = `${screen} ${theme}/${surface}`; }
        e.combos.add(`${theme}/${surface}`); e.screens.add(screen); worst.set(key, e);
      }
    }
  }
  await win.evaluate((v) => { Object.assign(document.documentElement.dataset, v); document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== window.__still); }, before);
  report();
}
function report() {
  const list = [...worst.values()].sort((a, b) => a.ratio - b.ratio).map((e) => ({ key: e.key, ratio: Number(e.ratio.toFixed(2)), need: e.need, worstAt: e.at, combos: e.combos.size, of: combos.length, screens: [...e.screens].slice(0, 3), some: [...e.combos].slice(0, 8) }));
  fs.writeFileSync(process.env.RTABACUS_CONTRAST, JSON.stringify(list, null, 1));
}
module.exports = { measure };
