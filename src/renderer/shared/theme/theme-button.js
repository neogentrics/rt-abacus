// The Theme button, the same in every app: the crescent moon and the word "Theme". It opens the shared picker (picker.js).
//
//   import { mountThemeButton } from './theme-button.js';
//   const theme = mountThemeButton(host, { themes, looks, fonts, userFonts, choice, onChange });
//
// `host` is your own <button>, which is filled in and keeps its id and place, or any other element, which gets a new button at
// its end. The options are mountPicker's, handed on as they are; onChange(choice) is called with the whole new choice, and your app
// puts it on the page with applyChoice and saves it. `text.button` changes the word, for another language.
//
// The pop-up is a native one (popover="auto"), so a click elsewhere and Escape close it, Escape gives the focus back, and it is above
// everything. It has a close X, since it can lie over its own button. Its size and place are in picker.css: as big as Preferences, About and Help, from the app's window, and it grows with it.

import { el, mountPicker } from './picker.js';
import { closeButton } from './shell.js';

/** The crescent moon of icons/shared/theme.svg, the owner's choice. A test holds the two together. */
export const THEME_ICON_PATH = 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z';

function moon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const look = { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' };
  for (const [k, v] of Object.entries(look)) svg.setAttribute(k, v);
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', THEME_ICON_PATH);
  svg.append(path);
  return svg;
}

/** Make the button. Returns { button, popup, update(choice), refreshFonts(), open(), close(), destroy() }. */
export function mountThemeButton(host, options) {
  const { onChange = () => {} } = options;
  const word = options.text?.button || 'Theme';
  const own = host.tagName === 'BUTTON';
  const button = own ? host : el('button', { type: 'button' });
  button.type = 'button';
  button.classList.remove('tb-btn', 'tb-primary');     // it is one of the grey buttons every app shares (shell.css), and not an action of the app's own
  button.classList.add('rt-util', 'rt-themebtn');
  button.dataset.util = 'theme';
  button.dataset.tip ??= options.text?.tip || 'Colours, look and typeface.';
  button.removeAttribute('title');
  button.removeAttribute('aria-label');     // the word on it is its name
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  button.replaceChildren(moon(), el('span', { text: word }));
  if (!own) host.append(button);

  const popup = el('div', { class: 'popover rt-themepop', popover: 'auto', role: 'dialog', 'aria-label': word });
  const body = el('div', { class: 'rt-themepop-body' });
  popup.append(el('div', { class: 'rt-themepop-head' }, el('h2', { text: word }), closeButton({ text: options.text?.close, onClick: () => popup.hidePopover() })), body);
  // Not beside the button: a bar has colours of its own, which the pop-up would inherit. A modal dialog makes all that is outside it inert.
  (button.closest('dialog') || document.body).append(popup);
  button.popoverTargetElement = popup;

  let choice = options.choice;
  let picker = null;
  const before = (event) => {
    if (event.newState !== 'open') return;
    picker ??= mountPicker(body, { ...options, choice, onChange: (next) => { choice = next; onChange(next); } });     // drawn when first asked for
  };
  const after = (event) => {
    const open = event.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) popup.querySelector('[role="radio"][aria-checked="true"]')?.focus();
  };
  popup.addEventListener('beforetoggle', before);
  popup.addEventListener('toggle', after);

  return {
    button, popup,
    /** Show a choice made somewhere else, in Preferences say. Does not call onChange. */
    update(next) { choice = next; picker?.update(next); },
    async refreshFonts() { await picker?.refreshFonts(); },
    open() { if (!popup.matches(':popover-open')) popup.showPopover(); },
    close() { if (popup.matches(':popover-open')) popup.hidePopover(); },
    destroy() { button.popoverTargetElement = null; popup.remove(); if (!own) button.remove(); },
  };
}
