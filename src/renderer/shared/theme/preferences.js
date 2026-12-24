// The Preferences window, the same in every app. The app hands over what is its own; the frame, the order and the shared parts
// are made here, and an app can add to them but not leave them out or put its own in their place.
//
//   import { mountPreferences, row, switchRow } from './preferences.js';
//   const prefs = mountPreferences({
//     appearance: { themes, looks, fonts, userFonts, choice, onChange, more: (host) => {…your text size, your page width…} },
//     general: (host) => host.append(switchRow({ label: 'Open the last file at start', checked, onChange })),
//     sections: [{ id: 'reading-aloud', label: 'Reading Aloud', render: (host) => {…} }],     // your own, in your order
//     accessibility: (host) => {…}, backups: …, linkedApps: …, shortcuts: …, updates: …,       // each optional; it is left out if you have none
//     tips, onTips: (on) => save({ hints: on }), onHelp: openHelp,
//   });
//   button.onclick = () => prefs.open();     prefs.open('appearance');
//
// General and Appearance come first, then the app's own sections, then Accessibility and the rest. Appearance has the shared
// picker in it, and Accessibility the switch for the hover pop-ups, without the app doing anything. A section is drawn when it is
// first looked at. In a narrow window the list becomes a menu; on a phone it is a page of its own. The styles are in shell.css.

import { el, mountPicker } from './picker.js';
import { closeButton, icon, utilityButton } from './shell.js';

/** The names every app shares, and their order. The app's own sections go in after `appearance`. */
export const SHARED_SECTIONS = { general: 'General', appearance: 'Appearance', accessibility: 'Accessibility', backups: 'Backups', linkedApps: 'Linked Apps', shortcuts: 'Shortcuts', updates: 'Updates' };

/** The sections in order, as { id, label, own }. `has(id)` says whether there is anything for a shared one to show. */
export function sectionList(own, has, text = {}) {
  const taken = new Set([...Object.keys(SHARED_SECTIONS), ...Object.values(SHARED_SECTIONS).map((label) => label.toLowerCase())]);
  for (const { id, label } of own) {
    if (!id || !label) throw new Error('Preferences: a section needs an id and a label');
    if (taken.has(id) || taken.has(label.toLowerCase())) throw new Error(`Preferences: "${label}" (${id}) is a shared section or is there twice. Give yours another name, or hand it over as the shared one`);
    taken.add(id).add(label.toLowerCase());
  }
  const shared = Object.keys(SHARED_SECTIONS).filter(has).map((id) => ({ id, label: text[id] || SHARED_SECTIONS[id], own: false }));
  const first = shared.filter(({ id }) => id === 'general' || id === 'appearance');
  return [...first, ...own.map(({ id, label }) => ({ id, label, own: true })), ...shared.slice(first.length)];
}

let count = 0;

/** One setting: its name, a line about it, and its control. */
export function row({ label, note, control }) {
  const id = `rt-row-${++count}`;
  if (control && !control.hasAttribute('aria-label') && !control.hasAttribute('aria-labelledby')) control.setAttribute('aria-labelledby', id);
  if (control && note) control.setAttribute('aria-describedby', `${id}-note`);
  return el('div', { class: 'rt-row' }, el('div', { class: 'rt-row-words' }, el('span', { id, text: label }), note && el('span', { class: 'rt-row-note', id: `${id}-note`, text: note })), control);
}

/** One setting that is on or off. */
export function switchRow({ label, note, checked = false, onChange = () => {} }) {
  const control = el('input', { type: 'checkbox', role: 'switch', class: 'rt-switch' });
  control.checked = checked;
  control.addEventListener('change', () => onChange(control.checked));
  return row({ label, note, control });
}

const TEXT = { title: 'Preferences', done: 'Done', back: 'Back', close: 'Close', sections: 'Sections', hints: 'Explain buttons', hintsNote: 'A small pop-up says what a button does when you rest on it, or press and hold it.' };

export function mountPreferences(options) {
  const { sections = [], tips, onTips = () => {}, onHelp, onClose = () => {} } = options;
  const text = { ...TEXT, ...options.text };
  if (!options.appearance) throw new Error('Preferences: Appearance is in every app. Hand over the themes, looks, fonts, choice and onChange');
  const list = sectionList(sections, (id) => id === 'appearance' || typeof options[id] === 'function' || (id === 'accessibility' && !!tips), text);
  const heading = `rt-prefs-${++count}`;
  let picker = null, choice = options.appearance.choice, now = null;

  const drawn = new Map();     // id -> its <section>
  const fill = {
    appearance(host) {
      const box = el('div');
      host.append(box);
      picker = mountPicker(box, { ...options.appearance, choice, onChange: (next) => { choice = next; options.appearance.onChange?.(next); } });
      if (options.appearance.more) { const more = el('div', { class: 'rt-prefs-more' }); host.append(more); options.appearance.more(more); }
    },
    accessibility(host) {
      if (tips) host.append(switchRow({ label: text.hints, note: text.hintsNote, checked: tips.on, onChange: (on) => { tips.set(on); onTips(on); } }));
      const own = el('div', { class: 'rt-prefs-more' });
      host.append(own);
      options.accessibility?.(own);
    },
  };

  const nav = el('nav', { class: 'rt-prefs-nav', 'aria-label': text.sections });
  const pick = el('select', { class: 'rt-prefs-pick', 'aria-label': text.sections });
  const pane = el('div', { class: 'rt-prefs-pane' });
  const back = el('button', { type: 'button', class: 'rt-prefs-back', 'aria-label': text.back }, icon('back'));
  const title = el('h2', { id: heading, text: text.title });
  const done = el('button', { type: 'button', class: 'rt-prefs-done', text: text.done });
  // "shortcuts" is the class by which every look knows a dialog
  const dialog = el('dialog', { class: 'shortcuts rt-prefs', 'aria-labelledby': heading, 'data-view': 'list' },
    el('div', { class: 'rt-prefs-head' }, back, title, closeButton({ text: text.close, onClick: () => dialog.close() })),
    nav, pick, pane, el('div', { class: 'rt-prefs-foot' }, onHelp && utilityButton('help', { onClick: onHelp }), done));

  let before = null;
  for (const section of list) {
    if (before !== null && before !== section.own) nav.append(el('hr'));
    before = section.own;
    const button = el('button', { type: 'button', text: section.label, 'data-section': section.id });
    button.addEventListener('click', () => { show(section.id); dialog.dataset.view = 'section'; if (dialog.hasAttribute('data-touch')) heads(section.id); });
    nav.append(button);
    pick.append(el('option', { value: section.id, text: section.label }));
  }
  const heads = (id) => drawn.get(id).querySelector('.rt-prefs-title').focus();

  function draw(id) {
    const { label } = list.find((one) => one.id === id);
    const section = el('section', { 'data-section': id }, el('h3', { class: 'rt-prefs-title', tabindex: '-1', text: label }));
    const host = el('div');
    section.append(host);
    drawn.get(id)?.replaceWith(section);
    if (!section.isConnected) pane.append(section);
    drawn.set(id, section);
    (fill[id] || options[id] || sections.find((one) => one.id === id).render)(host);
    return section;
  }
  function show(id) {
    if (!list.some((one) => one.id === id)) throw new Error(`Preferences: there is no section "${id}"`);
    if (!drawn.has(id)) draw(id);
    for (const [name, section] of drawn) section.hidden = name !== id;
    for (const button of nav.querySelectorAll('button')) button.setAttribute('aria-current', String(button.dataset.section === id));
    pick.value = id;
    if (now !== id) pane.scrollTop = 0;
    now = id;
  }
  const phone = matchMedia('(pointer: coarse) and (max-width: 700px)');
  const touch = () => dialog.toggleAttribute('data-touch', options.touch ?? phone.matches);
  phone.addEventListener('change', touch);
  pick.addEventListener('change', () => show(pick.value));
  back.addEventListener('click', () => { dialog.dataset.view = 'list'; nav.querySelector(`[data-section="${now}"]`)?.focus(); });
  done.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => onClose());
  document.body.append(dialog);

  return {
    dialog, sections: list,
    /** Open the window, at a section if you name one, and otherwise where it was left. */
    open(id) {
      touch();
      show(id || now || list[0].id);
      dialog.dataset.view = id ? 'section' : 'list';
      if (!dialog.open) dialog.showModal();
      if (id) heads(id); else (dialog.hasAttribute('data-touch') ? nav.querySelector('button') : nav.checkVisibility() ? nav.querySelector('[aria-current="true"]') : pick)?.focus();
    },
    close() { dialog.close(); },
    /** Draw a section again, after its settings changed somewhere else. */
    refresh(id) { if (drawn.has(id)) { const hidden = drawn.get(id).hidden; if (id === 'appearance') picker = null; draw(id).hidden = hidden; } },
    /** Show a choice of theme made somewhere else, with the Theme button say. Does not call onChange. */
    update(next) { choice = next; picker?.update(next); },
    async refreshFonts() { await picker?.refreshFonts(); },
    destroy() { phone.removeEventListener('change', touch); if (dialog.open) dialog.close(); dialog.remove(); },
  };
}
