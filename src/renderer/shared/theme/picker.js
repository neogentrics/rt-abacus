// One picker for every app: the colours, the look, and the typeface, each chosen on its own.
//
//   import { mountPicker, applyChoice } from './picker.js';
//   const picker = mountPicker(element, { themes, looks, fonts, userFonts, choice, onChange });
//
// `themes`, `looks` and `fonts` are the parsed themes.json, looks.json and fonts.json. `choice` is
//   { theme: 'dark', mode: 'auto', look: 'crystal', crystal: false, font: 'theme' }
// Colours come in families, each with a light and a dark theme. `mode` is light, dark or auto (what the system uses); `theme` is the id
// of the one showing. A choice saved before v0.12.0 has no mode: it gets the one of its theme, and 'auto' or 'system' becomes auto.
// and onChange(choice) is called with the whole new choice each time a person picks something: save it as your own setting.
// applyChoice(root, choice, lists) puts a choice on the page (data-theme, data-tone, data-surface, data-crystal, data-font). The picker
// does not call it: your app does, in onChange and again at start with what it saved. Colours and looks are separate: every look
// works over every theme, so picking one never changes the other. For auto to follow the system while the app is open:
//   followSystem(() => applyChoice(document.documentElement, saved, lists));
//
// It draws with the theme's own tokens and the .rt-* classes of picker.css, builds everything with the DOM (no HTML strings, so a
// font name a person added can never become markup), and uses no network.

import { USER_FONT_FORMATS, USER_FONT_HELP, USER_FONT_LICENCE_NOTICE } from './fonts-user.js';

const HEX = /^#[0-9a-f]{6}$/i;
const STACK = /^[\w "',()-]+$/u;     // what may appear in a font stack taken from the list: names, quotes, commas and var(--font-x)

/** The words on the picker. Pass `text` to mountPicker to change any of them (for another language, say). */
export const PICKER_TEXT = {
  mode: 'Light, dark or auto', light: 'Light', dark: 'Dark', auto: 'Auto', modeHint: 'Auto follows your device.',
  colours: 'Colours', looks: 'Look', fonts: 'Typeface',
  coloursHint: 'The colours of the whole app, each with a light and a dark version. Any look works over any of them.',
  looksHint: 'How bars, panels and screens are finished. It does not change the colours.',
  flatHint: 'High Contrast is always flat, whichever look is chosen.',
  fontsHint: 'The typeface for reading. The three first ones are the app\u2019s own.',
  themeOwn: 'The theme\u2019s own', themeOwnNote: 'Whatever the theme sets.',
  easier: 'Easier to read', yourFonts: 'Your fonts', addFont: 'Add a font\u2026', remove: 'Remove', licence: USER_FONT_LICENCE_NOTICE, help: USER_FONT_HELP,
  selected: 'Selected',
};

const FONT_ONLY_BY_THE_THEME = 'theme';
const MODES = ['light', 'dark', 'auto'];
const SYSTEM_DARK = '(prefers-color-scheme: dark)';

/** Whether the system is light or dark now. */
export const systemTone = () => (globalThis.matchMedia?.(SYSTEM_DARK)?.matches ? 'dark' : 'light');

/** Call `again` each time the system goes from light to dark or back. Returns a function that stops it. */
export function followSystem(again) {
  const query = matchMedia(SYSTEM_DARK);
  const changed = () => again();
  query.addEventListener('change', changed);
  return () => query.removeEventListener('change', changed);
}

const named = (themes, id) => themes.themes.find((t) => t.id === id) || themes.themes.find((t) => t.aliases.includes(id));
const familyOf = (themes, id) => themes.families.find((f) => f.id === named(themes, id)?.family) || themes.families[0];
const themeFor = (family, mode) => family[mode === 'auto' ? systemTone() : mode];

/** For a saved theme that a release took out: { from, family }, the family that replaces it, so an app can say so once. Otherwise null. */
export function replacedTheme(saved, themes) {
  const now = themes.themes.find((t) => t.replaces?.includes(saved));
  return now ? { from: saved, family: themes.families.find((f) => f.id === now.family) } : null;
}

/** What is on the page now, as a choice (for the first time an app has no saved one). */
export function readChoice(root = document.documentElement) {
  const d = root.dataset;
  return { theme: d.theme || 'light', mode: d.mode, look: d.surface || 'solid', crystal: d.crystal === 'sapphire', font: d.font || FONT_ONLY_BY_THE_THEME };
}

/** A choice made safe: an unknown theme or look falls back, never to a blank page. */
export function cleanChoice(choice, { themes, looks }) {
  const system = choice?.theme === 'auto' || choice?.theme === 'system';     // an app's own Auto, from before there was a mode
  const theme = named(themes, choice?.theme) || themes.themes[0];
  const mode = system ? 'auto' : MODES.includes(choice?.mode) ? choice.mode : theme.tone;
  const look = looks.looks.find((l) => l.id === choice?.look) || looks.looks[0];
  return { theme: themeFor(familyOf(themes, theme.id), mode), mode, look: look.id, crystal: look.id === 'crystal' && !!choice?.crystal, font: typeof choice?.font === 'string' && choice.font ? choice.font : FONT_ONLY_BY_THE_THEME };
}

/** Put a choice on the page. A user font (font: 'user:<id>') is switched on by `userFonts`, if the app has one. */
export function applyChoice(root, choice, lists, userFonts = null) {
  const c = cleanChoice(choice, lists);
  const theme = lists.themes.themes.find((t) => t.id === c.theme);
  root.dataset.theme = theme.id;
  root.dataset.tone = theme.tone;
  root.dataset.mode = c.mode;
  root.dataset.surface = c.look;
  if (c.crystal) root.dataset.crystal = 'sapphire'; else delete root.dataset.crystal;
  if (c.font.startsWith('user:')) {
    if (!userFonts || !userFonts.use(c.font.slice(5))) delete root.dataset.font;
  } else {
    userFonts?.use(null);
    if (c.font === FONT_ONLY_BY_THE_THEME) delete root.dataset.font; else root.dataset.font = c.font;
  }
  return c;
}

/** Build an element (theme-button.js uses it too). */
export const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'style') Object.assign(node.style, v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.filter(Boolean));
  return node;
};

let uid = 0;

/**
 * Draw the picker into `host`. Returns { update(choice), refreshFonts(), destroy() }.
 * options: themes, looks, fonts (the three lists), userFonts (from createUserFonts, optional), choice, onChange,
 * sections (default all three of 'colours', which has light, dark and auto above it, 'looks' and 'fonts'), text.
 */
export function mountPicker(host, options) {
  const { themes, looks, fonts, userFonts = null, onChange = () => {}, sections = ['colours', 'looks', 'fonts'] } = options;
  const lists = { themes, looks };
  const text = { ...PICKER_TEXT, ...(options.text || {}) };
  let choice = cleanChoice(options.choice || readChoice(), lists);
  const id = `rt-${++uid}`;
  const syncs = [];
  const root = el('div', { class: 'rt-picker' });

  const set = (patch) => {
    choice = { ...choice, ...patch };
    if (choice.look !== 'crystal') choice.crystal = false;
    syncs.forEach((fn) => fn());
    onChange({ ...choice });
  };

  /** A group of radio buttons that moves with the arrow keys and has one tab stop. */
  function radios(label, build) {
    const group = el('div', { role: 'radiogroup', 'aria-label': label, class: 'rt-radios' });
    const items = [];
    const add = (container, option) => {
      const button = el('button', { type: 'button', role: 'radio', class: `rt-opt ${option.class || ''}`.trim(), tabindex: '-1', 'data-value': option.value }, ...option.content);
      button.addEventListener('click', () => option.pick());
      container.append(button);
      items.push({ button, on: option.on });
    };
    build(add, group);
    const sync = () => {
      let any = false;
      for (const { button, on } of items) { const yes = on(); button.setAttribute('aria-checked', String(yes)); button.tabIndex = yes ? 0 : -1; any = any || yes; }
      if (!any && items[0]) items[0].button.tabIndex = 0;
    };
    group.addEventListener('keydown', (event) => {
      const keys = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      const current = items.findIndex((i) => i.button === document.activeElement);
      if (current < 0) return;
      let next = current;
      if (event.key in keys) next = (current + keys[event.key] + items.length) % items.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = items.length - 1;
      else return;
      event.preventDefault();
      items[next].button.focus();
      items[next].button.click();
    });
    syncs.push(sync);
    return group;
  }

  const mark = () => el('span', { class: 'rt-mark', 'aria-hidden': 'true', text: '\u2713' });
  const section = (key, title, hint, ...kids) => {
    const headingId = `${id}-${key}`;
    return el('section', { class: 'rt-sec', 'data-sec': key, 'aria-labelledby': headingId }, el('h3', { id: headingId, text: title }), el('p', { class: 'rt-note', text: hint }), ...kids);
  };

  if (sections.includes('colours')) {
    const modes = radios(text.mode, (add, container) => {
      container.classList.add('rt-modes');
      for (const mode of MODES) {
        add(container, { value: mode, class: 'rt-mode', content: [el('span', { class: 'rt-name', text: text[mode] }), mark()], on: () => choice.mode === mode, pick: () => set({ mode, theme: themeFor(familyOf(themes, choice.theme), mode) }) });
      }
    });
    root.append(section('mode', text.mode, text.modeHint, modes));

    const group = radios(text.colours, (add, container) => {
      const swatch = (id) => named(themes, id).swatch;
      for (const g of themes.groups) {
        const members = themes.families.filter((f) => f.group === g.id);
        if (!members.length) continue;
        container.append(el('h4', { class: 'rt-group', text: g.label }));
        const grid = el('div', { class: 'rt-grid' });
        container.append(grid);
        for (const f of members) {
          const chip = el('span', { class: 'rt-chip', 'aria-hidden': 'true' });
          const [l, d] = [swatch(f.light), swatch(f.dark)];     // the light version on the left, the dark one on the right
          if ([l.desk, l.page, d.page, d.accent].every((c) => HEX.test(c || ''))) chip.style.background = `linear-gradient(115deg, ${l.desk} 0 28%, ${l.page} 28% 50%, ${d.page} 50% 72%, ${d.accent} 72%)`;
          add(grid, { value: f.id, class: 'rt-colour', content: [chip, el('span', { class: 'rt-name', text: f.label }), mark()], on: () => familyOf(themes, choice.theme).id === f.id, pick: () => set({ theme: themeFor(f, choice.mode) }) });
        }
      }
    });
    root.append(section('colours', text.colours, text.coloursHint, group));
  }

  if (sections.includes('looks')) {
    const sapphire = looks.looks.find((l) => l.id === 'crystal')?.options?.find((o) => o.attribute === 'data-crystal');
    const group = radios(text.looks, (add, container) => {
      for (const l of looks.looks) {
        add(container, { value: l.id, class: 'rt-look', content: [el('span', { class: 'rt-name', text: l.label }), el('span', { class: 'rt-blurb', text: l.blurb }), mark()], on: () => choice.look === l.id, pick: () => set({ look: l.id }) });
      }
    });
    const box = el('input', { type: 'checkbox', id: `${id}-sapphire` });
    box.addEventListener('change', () => set({ crystal: box.checked }));
    const option = sapphire && el('div', { class: 'rt-option' }, box, el('label', { for: `${id}-sapphire` }, el('span', { class: 'rt-name', text: sapphire.label }), el('span', { class: 'rt-blurb', text: sapphire.hint })));
    if (option) syncs.push(() => { option.hidden = choice.look !== 'crystal'; box.checked = !!choice.crystal; });
    root.append(section('looks', text.looks, text.looksHint, group, option, el('p', { class: 'rt-note rt-flat', text: text.flatHint })));
  }

  if (sections.includes('fonts')) {
    const userHost = el('div', { class: 'rt-userfonts' });
    const status = el('p', { class: 'rt-error', role: 'alert', hidden: true });
    const showError = (message) => { status.textContent = message || ''; status.hidden = !message; };
    const stackOf = (stack) => (STACK.test(stack) ? stack : '');
    let userItems = [];
    let renderUser = async () => {};
    let userSyncs = [];
    syncs.push(() => userSyncs.forEach((fn) => fn()));

    const choiceRow = (add, container, value, label, note, stack, tags = []) => add(container, {
      value, class: 'rt-font', on: () => choice.font === value, pick: () => set({ font: value }),
      content: [el('span', { class: 'rt-name', text: label, style: stack ? { fontFamily: stackOf(stack) } : {} }), tags.includes('dyslexia-friendly') && el('span', { class: 'rt-tag', text: text.easier }), note && el('span', { class: 'rt-blurb', text: note }), mark()],
    });

    const group = radios(text.fonts, (add, container) => {
      for (const d of fonts.defaults) choiceRow(add, container, d.id, d.label, '', d.stack);
      choiceRow(add, container, FONT_ONLY_BY_THE_THEME, text.themeOwn, text.themeOwnNote, '');
      for (const f of fonts.families) choiceRow(add, container, f.id, f.label, f.note, f.stack, f.tags);
      container.append(userHost);
      renderUser = async () => {
        userItems = userFonts ? await userFonts.list() : [];
        userHost.replaceChildren();
        userSyncs = [];
        if (!userItems.length) return;
        userHost.append(el('h4', { class: 'rt-group', text: text.yourFonts }));
        const list = el('div', { class: 'rt-grid rt-grid-fonts' });
        userHost.append(list);
        for (const item of userItems) {
          const value = `user:${item.id}`;
          const row = el('div', { class: 'rt-row' });
          const pick = el('button', { type: 'button', role: 'radio', class: 'rt-opt rt-font', tabindex: '-1', 'data-value': value }, el('span', { class: 'rt-name', text: item.family, style: { fontFamily: `"${item.family.replace(/[^\p{L}\p{N} .]/gu, '')}", var(--font-sans)` } }), mark());
          pick.addEventListener('click', () => set({ font: value }));
          const drop = el('button', { type: 'button', class: 'rt-remove', 'aria-label': `${text.remove} ${item.family}`, text: text.remove });
          drop.addEventListener('click', async () => { await userFonts.remove(item.id); if (choice.font === value) set({ font: FONT_ONLY_BY_THE_THEME }); await renderUser(); showError(''); });
          row.append(pick, drop);
          list.append(row);
          userSyncs.push(() => { pick.setAttribute('aria-checked', String(choice.font === value)); pick.tabIndex = choice.font === value ? 0 : -1; });
        }
        userSyncs.forEach((fn) => fn());
      };
    });

    const children = [group];
    if (userFonts) {
      const file = el('input', { type: 'file', class: 'rt-file', accept: USER_FONT_FORMATS.map((f) => `.${f}`).join(','), hidden: true, 'aria-hidden': 'true', tabindex: '-1' });
      const add = el('button', { type: 'button', class: 'rt-add', text: text.addFont });
      add.addEventListener('click', () => file.click());
      file.addEventListener('change', async () => {
        const picked = file.files && file.files[0];
        file.value = '';
        if (!picked) return;
        try {
          showError('');
          const added = await userFonts.add(picked);
          await renderUser();
          set({ font: `user:${added.id}` });
          userFonts.use(added.id);
        } catch (error) { showError(error.message); }
      });
      children.push(el('div', { class: 'rt-addrow' }, add, file), el('p', { class: 'rt-help', text: text.help }), status);
    }
    root.append(section('fonts', text.fonts, text.fontsHint, ...children));
    root.__renderUser = () => renderUser();
  }

  host.replaceChildren(root);
  syncs.forEach((fn) => fn());
  root.__renderUser?.();

  return {
    /** Show a choice the app changed some other way (a saved setting loaded late, say). Does not call onChange. */
    update(next) { choice = cleanChoice(next, lists); syncs.forEach((fn) => fn()); },
    /** Re-read the added fonts (after the app loads them at start). */
    async refreshFonts() { await root.__renderUser?.(); },
    destroy() { host.replaceChildren(); },
  };
}
