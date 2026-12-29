'use strict';
// Keyboard and screen reader check of whatever screen is showing: every control has a name, Tab reaches it, focus can be seen, and the
// screen (or pop-up) has a heading. The walkthrough calls it wherever it takes a picture when RTABACUS_KEYS names a file:
//   RTABACUS_KEYS=keys.json xvfb-run -a npm run test:app
// A report, not a pass or fail. It does not replace trying the app with a real screen reader.
const fs = require('node:fs');
const report = {};

function look() {
  const top = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
  const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !el.closest('[hidden], [inert]') && !(el.closest('details:not([open])') && !el.closest('summary')); };
  const words = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const nameOf = (el) => (el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(' ').map((id) => words(document.getElementById(id))).join(' ').trim()
    || [...(el.labels || [])].map(words).join(' ').trim() || (el.matches('button, a, summary, [role]') ? words(el) : '') || el.getAttribute('title') || '').trim();
  const told = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.trim().split(/\s+/).join('.')}` : ''} "${(nameOf(el) || words(el)).slice(0, 40)}"`;
  for (const el of document.querySelectorAll('[data-kb]')) delete el.dataset.kb;
  const all = [...top.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role=button], [role=radio], [role=tab]')].filter((el) => vis(el) && el.getAttribute('tabindex') !== '-1'); // -1: reached by arrow keys
  all.forEach((el, i) => { el.dataset.kb = String(i); });
  const group = (el) => (el.type === 'radio' ? `r:${el.name}` : el.getAttribute('role') === 'radio' ? `g:${words(el.parentElement).slice(0, 40)}` : null);
  return {
    unnamed: all.filter((el) => !nameOf(el)).map(told),
    controls: all.map((el) => ({ told: told(el), off: el.disabled === true, group: group(el) })),
    heading: top.tagName === 'DIALOG' ? Boolean(top.getAttribute('aria-labelledby') || top.getAttribute('aria-label')) : Boolean([...document.querySelectorAll('h1, h2')].some(vis)),
    mains: top === document.body ? [...document.querySelectorAll('main')].filter(vis).length : 1,
  };
}

module.exports.measure = async (win, name) => {
  await win.evaluate(() => { window.__kbWas = document.activeElement; });
  const seen = await win.evaluate(look), reached = new Set(), unmarked = new Set();
  await win.evaluate(() => document.activeElement?.blur());
  for (let i = 0; i < seen.controls.length * 4 + 30; i++) {
    await win.keyboard.press('Tab');
    const at = await win.evaluate(() => { const el = document.activeElement; if (!el?.dataset.kb) return null; const s = getComputedStyle(el); return { i: Number(el.dataset.kb), mark: (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none' }; });
    if (at) { reached.add(at.i); if (!at.mark) unmarked.add(seen.controls[at.i].told); }
  }
  await win.evaluate(() => window.__kbWas?.focus?.({ preventScroll: true }));
  const groups = new Set([...reached].map((i) => seen.controls[i].group).filter(Boolean));
  const unreached = seen.controls.filter((c, i) => !reached.has(i) && !c.off && !(c.group && groups.has(c.group))).map((c) => c.told);
  const problems = { unnamed: seen.unnamed, unreached, unmarked: [...unmarked], heading: seen.heading ? [] : ['no heading'], main: seen.mains === 1 ? [] : [`${seen.mains} main areas`] };
  for (const k of Object.keys(problems)) if (!problems[k].length) delete problems[k];
  report[name] = { controls: seen.controls.length, ...problems };
  fs.writeFileSync(process.env.RTABACUS_KEYS, JSON.stringify(report, null, 2));
};
