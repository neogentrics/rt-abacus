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
// everything. It stays inside the window as the window is resized. Its styles are in picker.css.

import { el, mountPicker } from './picker.js';

/** The crescent moon of icons/shared/theme.svg, the owner's choice. A test holds the two together. */
export const THEME_ICON_PATH = 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z';

const GAP = 8;     // the least room left between the pop-up and the edge of the window
const LEAST = 260;     // with less room than this under the button, the pop-up goes over it, if there is more room there

/** Where the pop-up goes: under the button, or over it, and always inside the window. Plain numbers, so it can be tested. */
export function placePopup(button, view, wanted) {
  const width = Math.min(wanted, view.width - 2 * GAP);
  const left = Math.max(GAP, Math.min(button.right - width, view.width - width - GAP));
  const under = view.height - button.bottom - 2 * GAP, over = button.top - 2 * GAP;
  if (under < LEAST && over > under) return { left, width, bottom: view.height - button.top + GAP, maxHeight: over };
  return { left, width, top: button.bottom + GAP, maxHeight: Math.max(under, 0) };
}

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
  const { onChange = () => {}, width = 620 } = options;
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
  // Not beside the button: a bar has colours of its own, which the pop-up would inherit. A modal dialog makes all that is outside it inert.
  (button.closest('dialog') || document.body).append(popup);
  button.popoverTargetElement = popup;

  let choice = options.choice;
  let picker = null;
  const place = () => {
    const spot = placePopup(button.getBoundingClientRect(), { width: innerWidth, height: innerHeight }, width);
    for (const side of ['left', 'top', 'bottom', 'width', 'maxHeight']) popup.style[side] = side in spot ? `${spot[side]}px` : 'auto';
  };
  const before = (event) => {
    if (event.newState !== 'open') return;
    picker ??= mountPicker(popup, { ...options, choice, onChange: (next) => { choice = next; onChange(next); } });     // drawn when first asked for
    place();
  };
  const after = (event) => {
    const open = event.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) popup.querySelector('[role="radio"][aria-checked="true"]')?.focus();
  };
  const resized = () => { if (popup.matches(':popover-open')) place(); };
  popup.addEventListener('beforetoggle', before);
  popup.addEventListener('toggle', after);
  addEventListener('resize', resized);

  return {
    button, popup,
    /** Show a choice made somewhere else, in Preferences say. Does not call onChange. */
    update(next) { choice = next; picker?.update(next); },
    async refreshFonts() { await picker?.refreshFonts(); },
    open() { if (!popup.matches(':popover-open')) popup.showPopover(); },
    close() { if (popup.matches(':popover-open')) popup.hidePopover(); },
    destroy() { removeEventListener('resize', resized); button.popoverTargetElement = null; popup.remove(); if (!own) button.remove(); },
  };
}
