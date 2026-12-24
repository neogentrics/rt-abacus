// The pop-up that explains a button: its name, its keys, and one line on what it does.
//
//   <button aria-label="Read aloud" data-tip="Reads this page to you, from where you are." data-keys="Ctrl+Shift+U">…</button>
//
//   import { mountTips } from './tips.js';
//   const tips = mountTips({ on: settings.hints });     // once, for the whole window
//   tips.set(false);                                    // the switch in Preferences, Accessibility (preferences.js has it built in)
//
// It shows with the pointer resting on the button, with the keyboard on it, and on a long press of a finger, which then does not
// also press the button. It goes with the pointer, with Escape, and on a click. A `title` is taken over, so there are never two.
// The name is the button's own (its aria-label or its words). The styles are in shell.css.

import { el } from './picker.js';

const GAP = 8;

/** Under the button, or over it where there is no room; always inside the window. */
export function placeTip(button, view, size) {
  const left = Math.max(GAP, Math.min((button.left + button.right) / 2 - size.width / 2, view.width - size.width - GAP));
  const under = button.bottom + GAP, over = button.top - GAP - size.height;
  return { left, top: under + size.height + GAP <= view.height || over < GAP ? Math.max(GAP, Math.min(under, view.height - size.height - GAP)) : over };
}

const nameOf = (node) => (node.getAttribute('aria-label') || node.innerText || '').trim().replace(/\s+/g, ' ');

export function mountTips({ on = true, delay = 500, press = 500, root = document } = {}) {
  const tip = el('div', { class: 'rt-tip', role: 'tooltip', id: `rt-tip-${Math.random().toString(36).slice(2, 8)}`, popover: 'manual' });
  let shown = null, waiting = 0, leaving = 0, held = false;

  /** The part a tip belongs to, with any title taken over. */
  const partOf = (target) => {
    const node = target instanceof Element ? target.closest('[data-tip], button[title], [role="button"][title], a[title], select[title], input[title]') : null;
    if (node?.title) {
      const words = node.title;
      node.removeAttribute('title');
      if (!nameOf(node)) node.setAttribute('aria-label', words);
      node.dataset.tip ??= words === nameOf(node) ? '' : words;
    }
    return node;
  };
  const hide = () => {
    clearTimeout(waiting); clearTimeout(leaving);
    if (!shown) return;
    const was = (shown.getAttribute('aria-describedby') || '').split(' ').filter((id) => id && id !== tip.id).join(' ');
    if (was) shown.setAttribute('aria-describedby', was); else shown.removeAttribute('aria-describedby');
    shown = null;
    if (tip.isConnected && tip.matches(':popover-open')) tip.hidePopover();
    tip.remove();
  };
  const show = (node) => {
    clearTimeout(leaving);
    if (!on || shown === node || !node.isConnected) return;
    hide();
    const name = nameOf(node), line = node.dataset.tip, keys = node.dataset.keys;
    if (!name && !line) return;
    tip.replaceChildren(el('div', { class: 'rt-tip-top' }, el('span', { text: name || line }), keys && el('kbd', { text: keys })), name && line && line !== name && el('p', { text: line }) || '');
    // Not beside the button, whose bar has colours of its own; and inside a modal dialog, since all outside it is out of reach.
    (node.closest('dialog') || document.body).append(tip);
    tip.showPopover();
    const spot = placeTip(node.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, tip.getBoundingClientRect());
    tip.style.left = `${spot.left}px`; tip.style.top = `${spot.top}px`;
    node.setAttribute('aria-describedby', [node.getAttribute('aria-describedby'), tip.id].filter(Boolean).join(' '));
    shown = node;
  };
  const soon = (node, after) => { clearTimeout(waiting); waiting = setTimeout(() => show(node), after); };

  const over = (event) => {
    if (event.pointerType === 'touch') return;
    if (tip.contains(event.target)) { clearTimeout(leaving); return; }     // the pointer may rest on the pop-up itself
    const node = partOf(event.target);
    if (node === shown && node) { clearTimeout(leaving); return; }
    clearTimeout(waiting);
    if (shown) { clearTimeout(leaving); leaving = setTimeout(hide, 150); }
    if (node && on) soon(node, delay);
  };
  const focused = (event) => { const node = partOf(event.target); if (node && node.matches(':focus-visible')) soon(node, Math.min(delay, 200)); };
  const blurred = () => hide();
  const down = (event) => {
    hide(); held = false;
    if (event.pointerType !== 'touch' || !on) return;
    const node = partOf(event.target);
    if (node) waiting = setTimeout(() => { held = true; show(node); }, press);
  };
  const up = (event) => { if (event.pointerType === 'touch') { clearTimeout(waiting); if (held) leaving = setTimeout(hide, 2500); } };
  const click = (event) => { if (held) { event.preventDefault(); event.stopPropagation(); held = false; } };     // a long press explains; it does not press
  const menu = (event) => { if (held) event.preventDefault(); };
  const key = (event) => {
    if (event.key === 'Escape' && shown) { hide(); if (!event.target.closest?.('[popover], dialog')) event.stopPropagation(); } else if (!['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) hide();
  };
  const heard = [['pointerover', over], ['focusin', focused], ['focusout', blurred], ['pointerdown', down], ['pointerup', up], ['pointercancel', up], ['click', click], ['contextmenu', menu], ['keydown', key], ['scroll', hide]];
  for (const [name, does] of heard) root.addEventListener(name, does, true);
  const left = () => { clearTimeout(waiting); leaving = setTimeout(hide, 150); };
  document.documentElement.addEventListener('pointerleave', left);

  return {
    tip,
    get on() { return on; },
    set(next) { on = !!next; if (!on) hide(); },
    hide,
    destroy() { hide(); for (const [name, does] of heard) root.removeEventListener(name, does, true); document.documentElement.removeEventListener('pointerleave', left); },
  };
}
