// The help pages, in a window of their own. They are plain text with a little markup, built as elements: never as HTML.
import { h, clear, call, modal } from './dom.js';

const inline = (text) => text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map((s) => (s.startsWith('**') ? h('strong', { text: s.slice(2, -2) }) : s.startsWith('`') ? h('code', { text: s.slice(1, -1) }) : s));

/** Headings, paragraphs and lists, which is all the pages use. */
function page(text) {
  const out = []; let list = null;
  for (const block of text.split('\n')) {
    const item = block.match(/^(-|\d+\.) (.*)$/), head = block.match(/^(#{1,3}) (.*)$/);
    if (item) { const tag = item[1] === '-' ? 'ul' : 'ol'; if (!list || list.tagName.toLowerCase() !== tag) { list = h(tag, {}); out.push(list); } list.append(h('li', {}, ...inline(item[2]))); continue; }
    list = null;
    if (head) out.push(h(head[1].length === 1 ? 'h3' : 'h4', {}, ...inline(head[2])));
    else if (block.trim()) out.push(h('p', {}, ...inline(block)));
  }
  return out;
}

export async function helpDialog() {
  if (document.getElementById('help-window')) return;
  const pages = await call('help.list');
  await modal('Help', (dlg, close) => {
    const body = h('div', { class: 'help-page', id: 'help-page', tabindex: '0', role: 'region', 'aria-label': 'Help page' }), nav = h('nav', { class: 'help-nav', 'aria-label': 'Help pages' });
    const show = (i) => { clear(body).append(...page(pages[i].text)); body.scrollTop = 0; [...nav.children].forEach((b, n) => { b.classList.toggle('active', n === i); b.setAttribute('aria-pressed', String(n === i)); }); };
    pages.forEach((p, i) => nav.append(h('button', { type: 'button', class: 'tb-btn', on: { click: () => show(i) }, text: p.title })));
    dlg.append(pages.length ? h('div', { class: 'help' }, nav, body) : h('p', { text: 'The help pages are not available.' }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', id: 'help-close', on: { click: () => close() }, text: 'Close' })));
    if (pages.length) show(0);
  }, { full: true, id: 'help-window', guard: false });
}
