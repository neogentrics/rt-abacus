// Does every look reach the whole window? For an app's tests: it names the parts a look leaves as they were in Solid.
//
//   checkLooks(options)   runs in the app's window, and returns what was missed. It uses nothing outside itself, so a test tool can
//                         send it there: await win.evaluate(checkLooks). Open each screen, panel and dialog and run it again on each.
//   checkLinks(html)      runs anywhere: reads the app's index.html, and returns the stylesheets it leaves out or loads in the wrong order.
//
// Both return a list, empty when all is well. The theme and look the window had are put back.

/**
 * @param {{ looks?: string[], smallest?: number }} [options] looks: the looks the app offers. smallest: the least area of a part, in
 *   square pixels. A part that is meant to stay plain, such as a colour swatch or a video, carries data-look-plain (its contents too).
 * @returns {{ part: string, looks: string[], do: string }[]}
 */
export function checkLooks(options = {}) {
  const looks = options.looks || ['metallic', 'glass', 'crystal', 'neon', 'matte', 'retro', 'holographic', 'carbon'];
  const smallest = options.smallest || 8000;
  const root = document.documentElement;
  if (matchMedia('(forced-colors: active)').matches || matchMedia('(prefers-contrast: more)').matches || matchMedia('(prefers-reduced-transparency: reduce)').matches) {
    throw new Error('checkLooks: this computer asks for more contrast or less transparency, where looks are flat on purpose. Turn that off for the test.');
  }
  // What is drawn in its own way, or is a control with a rule of its own; and what a person wrote, where a document's own boxes stay as they are.
  const OWN = 'input, select, textarea, progress, meter, img, picture, video, canvas, svg, iframe, webview, object, embed, .tb-btn, .big-btn, .tb-primary, [data-look-plain]';
  const WRITTEN = '.page *, .sheet *, .markdown-body *, svg *, [data-look-plain] *';
  const NAMED = '.toolbar, .tabstrip, .sidebar, dialog.shortcuts, .popover, .palette, .find-bar, .speak-bar, .audio-job, .screen, .page, .look-card';

  const had = ['surface', 'theme', 'tone'].map((name) => [name, root.dataset[name]]);
  const still = new CSSStyleSheet();     // so that no colour is caught half-way through a fade
  still.replaceSync('*, *::before, *::after { transition: none !important; animation: none !important; }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, still];

  const fill = (el) => { const cs = getComputedStyle(el); return [cs.backgroundColor, cs.backgroundImage, cs.backdropFilter].join(' | '); };
  const clear = (el) => { const cs = getComputedStyle(el); return cs.backgroundImage === 'none' && /^(transparent|rgba\(.*, 0\))$/.test(cs.backgroundColor); };
  const area = (el) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
  };
  const called = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + [...el.classList].map((c) => `.${c}`).join('');
  const isDialog = (el) => el.matches('dialog, [popover], [role="dialog"]');
  const advice = (el) => {
    if (el === document.body) return 'load backdrop.css (or looks.css) after your own styles, and give the body no background that beats it';
    if (el.matches(NAMED)) return 'it has the right class, but a background of its own beats the look: an inline style, an #id rule or !important. Take that away';
    if (isDialog(el)) return 'add class "shortcuts" to a dialog, or "popover" to a pop-up';
    const r = el.getBoundingClientRect();
    if (r.width * r.height > 0.4 * innerWidth * innerHeight) return 'take its background away, so the window shows through, or add class "screen"';
    if (r.width > 0.6 * innerWidth && r.height < 110) return r.top < 30 && !el.matches('nav, [role="tablist"]') ? 'add class "toolbar"' : 'add class "tabstrip"';
    if (r.height > 0.5 * innerHeight) return 'add class "sidebar"';
    return 'add class "look-card", or data-look-plain if it is meant to stay plain';
  };

  const missed = new Map();
  try {
    if (!root.dataset.theme || root.dataset.theme.startsWith('contrast')) Object.assign(root.dataset, { theme: 'light', tone: 'light' });     // High Contrast is flat in every look
    root.dataset.surface = 'solid';
    const parts = [...document.body.querySelectorAll('*')].filter((el) => !el.matches(OWN) && !el.matches(WRITTEN)
      && (isDialog(el) || (!clear(el) && area(el) >= smallest && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))));
    const plain = new Map([document.body, ...parts].map((el) => [el, fill(el)]));
    for (const look of looks) {
      root.dataset.surface = look;
      const dressed = (el) => plain.has(el) && fill(el) !== plain.get(el);
      const found = [];
      for (const el of plain.keys()) {
        if (dressed(el)) continue;
        // A small box on a part that has the look is a detail of it. One that covers most of the part hides the look.
        let on = el === document.body ? null : el.parentElement;
        while (on && on !== document.body && !dressed(on)) on = on.parentElement;
        if (!isDialog(el) && on && on !== document.body && area(el) < 0.5 * area(on)) continue;
        found.push(el);
      }
      for (const el of found) {
        if (found.some((other) => other !== document.body && other !== el && other.contains(el) && !isDialog(el))) continue;     // said once, for the outermost
        const part = called(el);
        if (!missed.has(part)) missed.set(part, { part, looks: [], do: advice(el) });
        const { looks: list } = missed.get(part);
        if (!list.includes(look)) list.push(look);
      }
    }
  } finally {
    for (const [name, value] of had) { if (value === undefined) delete root.dataset[name]; else root.dataset[name] = value; }
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== still);
  }
  return [...missed.values()];
}

const LOOK_FILES = ['glass.css', 'metallic.css', 'crystal.css', 'neon.css', 'matte.css', 'retro.css', 'holographic.css', 'carbon.css'];

/** @param {string} html the app's index.html @returns {string[]} what is wrong, in words */
export function checkLinks(html) {
  // What is commented out does not count. Cut at the marks, not replaced: code scanning flags a replace here in every app that takes this file in (issue 34).
  const shown = html.split('<!--').map((part, i) => (i ? part.split('-->').slice(1).join('-->') : part)).join('');
  const links = [...shown.matchAll(/<link\b[^>]*>/gi)].map(([tag]) => tag)
    .filter((tag) => /\brel\s*=\s*["']?stylesheet/i.test(tag)).map((tag) => /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? '');
  const at = (file) => links.findIndex((href) => href.split(/[?#]/)[0].split('/').pop() === file);
  const wrong = [];
  if (at('theme.css') < 0) wrong.push('theme.css is not loaded');
  if (at('looks.css') >= 0) {
    if (at('looks.css') !== links.length - 1) wrong.push('looks.css has to be the last stylesheet');
    if (at('theme.css') > at('looks.css')) wrong.push('theme.css has to come before looks.css');
    return wrong;
  }
  for (const file of [...LOOK_FILES, 'backdrop.css', 'shape.css', 'buttons.css']) if (at(file) < 0) wrong.push(`${file} is not loaded (looks.css loads them all)`);
  if (at('backdrop.css') >= 0 && LOOK_FILES.some((file) => at(file) > at('backdrop.css'))) wrong.push('backdrop.css has to come after the looks');
  if (at('buttons.css') >= 0 && at('buttons.css') !== links.length - 1) wrong.push('buttons.css has to be the last stylesheet');
  return wrong;
}
