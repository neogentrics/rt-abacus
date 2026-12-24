// The buttons every app shares, made here so that they are the same everywhere. Their styles are in shell.css.
//
//   import { utilityButton, actionButton, closeButton } from './shell.js';
//   bar.append(utilityButton('preferences', { onClick: openPreferences }), utilityButton('help', { onClick: openHelp }));
//   player.append(actionButton('play', { onClick }), actionButton('pause', { onClick }), actionButton('stop', { onClick }));
//   dialog.append(closeButton({ onClick: () => dialog.close() }));
//
// The Theme button is theme-button.js, which brings its pop-up. Accessibility is a section of Preferences, not a button (the
// owner's choice, 23 December 2026). `text`, `tip` and `keys` change the word, the line in its pop-up (tips.js) and its shortcut.

import { el } from './picker.js';

/** The drawings of icons/shared that these parts use. A test holds the two together. */
export const ICONS = {
  'theme': [["path", {"d": "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"}]],
  'settings': [["circle", {"cx": "12", "cy": "12", "r": "3"}], ["path", {"d": "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"}]],
  'help': [["circle", {"cx": "12", "cy": "12", "r": "9"}], ["path", {"d": "M9.5 9.2a2.6 2.6 0 0 1 5 .8c0 1.6-2.5 2.1-2.5 3.5"}], ["circle", {"cx": "12", "cy": "17", "r": "1", "fill": "currentColor", "stroke": "none"}]],
  'close': [["path", {"d": "M6 6l12 12M18 6L6 18"}]],
  'play': [["path", {"d": "M7 5l12 7-12 7z"}]],
  'pause': [["path", {"d": "M8 5v14M16 5v14"}]],
  'stop': [["rect", {"x": "6", "y": "6", "width": "12", "height": "12", "rx": "1.5"}]],
  'chevron-up': [["path", {"d": "M18 15l-6-6-6 6"}]],
  'chevron-down': [["path", {"d": "M6 9l6 6 6-6"}]],
  'more': [["circle", {"cx": "5", "cy": "12", "r": "1.5", "fill": "currentColor", "stroke": "none"}], ["circle", {"cx": "12", "cy": "12", "r": "1.5", "fill": "currentColor", "stroke": "none"}], ["circle", {"cx": "19", "cy": "12", "r": "1.5", "fill": "currentColor", "stroke": "none"}]],
  'fullscreen': [["path", {"d": "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4"}]],
  'back': [["path", {"d": "M19 12H5"}], ["path", {"d": "M12 19l-7-7 7-7"}]],
};

const SVG = 'http://www.w3.org/2000/svg';

/** An icon: a name from ICONS, a path of your own ("M4 6h16"), or an <svg> element, which is copied. Drawn 24 by 24, as in icons/. */
export function icon(what) {
  if (typeof what !== 'string') { const copy = what.cloneNode(true); copy.removeAttribute('id'); copy.setAttribute('aria-hidden', 'true'); return copy; }
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [tag, attributes] of ICONS[what] || [['path', { d: what }]]) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    svg.append(shape);
  }
  return svg;
}

const UTILITY = {
  preferences: { icon: 'settings', text: 'Preferences', tip: 'How this app looks and works.' },
  help: { icon: 'help', text: 'Help', tip: 'How to use this app.' },
};
const ACTIONS = { play: 'Play', pause: 'Pause', stop: 'Stop' };

/** What a button says in its pop-up and to a screen reader. */
export function describe(button, { tip = '', keys }) {
  button.dataset.tip = tip;
  if (keys) button.dataset.keys = keys;
  return button;
}

/** A grey button that does the same job in every app: 'preferences' or 'help'. */
export function utilityButton(kind, { onClick, text, tip, keys, small = false } = {}) {
  const made = UTILITY[kind];
  if (!made) throw new Error(`utilityButton: "${kind}" is not one of ${Object.keys(UTILITY).join(', ')}`);
  const button = el('button', { type: 'button', class: small ? 'rt-util rt-small' : 'rt-util', 'data-util': kind }, icon(made.icon), el('span', { text: text || made.text }));
  if (onClick) button.addEventListener('click', onClick);
  return describe(button, { tip: tip ?? made.tip, keys });
}

/** Play (green), pause (orange) or stop (red). The shape says it too. */
export function actionButton(act, { onClick, text, tip, keys } = {}) {
  if (!ACTIONS[act]) throw new Error(`actionButton: "${act}" is not one of ${Object.keys(ACTIONS).join(', ')}`);
  const button = el('button', { type: 'button', class: 'rt-act', 'data-act': act, 'aria-label': text || ACTIONS[act] }, icon(act));
  if (onClick) button.addEventListener('click', onClick);
  return describe(button, { tip, keys });
}

/** The X that closes a window or a panel, and glows red under the pointer. */
export function closeButton({ onClick, text = 'Close', tip, keys } = {}) {
  const button = el('button', { type: 'button', class: 'rt-x', 'aria-label': text }, icon('close'));
  if (onClick) button.addEventListener('click', onClick);
  return describe(button, { tip, keys });
}
