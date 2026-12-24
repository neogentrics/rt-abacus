// A ribbon, as in Word: tabs along the top, and under them the tab's commands in named groups. An app describes it; nothing in here
// knows what the app does.
//
//   import { mountRibbon } from './ribbon.js';
//   const ribbon = mountRibbon(bar, {
//     tabs: [{ id: 'home', label: 'Home', groups: [{ id: 'text', label: 'Text', items: [
//       { id: 'bold', label: 'Bold', glyph: 'B', glyphStyle: 'bold', toggle: true, keys: 'Ctrl+B', tip: 'Makes the words you picked bold.', most: true },
//       { id: 'open', label: 'Open', icon: openIcon, show: 'big', tip: 'Opens a file.' },
//       { id: 'speak', label: 'Play', act: 'play', show: 'big' } ] }] }],
//     state: 'full', tab: 'home', onRun: (id, event) => run(id), onState: (state) => save(state), onTab: (id) => {},
//   });
//   ribbon.end.append(theme, preferences, help);     // room at the right of the tabs, for the shared buttons
//   ribbon.update('bold', { pressed: true });        // or disabled, hidden, label, tip, keys
//
// `bar` is an element inside your .toolbar, whose colours and look it takes. An item shows its `icon` (or `glyph`) alone, with its
// word ('both'), over its word ('big'), or the word alone ('word', and when it has neither). `act` is play, pause or stop.
//
// It has three states: 'full'; 'minimised', only the tabs, where a tab opens over the page until you click elsewhere; and
// 'hidden', only a small button to bring it back. Ctrl+F1 goes between the first two, as in Word. What does not fit goes under
// More, last group first. A narrow window has one row and a menu for the tabs. On a phone it is a bar over the keyboard with the
// items marked `most`, and everything else in a sheet. The styles are in shell.css.

import { el } from './picker.js';
import { icon } from './shell.js';

export const RIBBON_STATES = ['full', 'minimised', 'hidden'];
const TEXT = { ribbon: 'Commands', tabs: 'Ribbon tabs', more: 'More', moreTip: 'The commands that do not fit here.', minimise: 'Minimise the ribbon', minimiseTip: 'Leaves only the tabs. A click on a tab opens it over the page.', expand: 'Keep the ribbon open', expandTip: 'Shows the commands under the tabs all the time.',
  hide: 'Hide the ribbon', hideTip: 'Leaves only the page, and a small button to bring the ribbon back.', show: 'Show ribbon', showTip: 'Brings the ribbon back.', all: 'All commands', allTip: 'Opens every tab.' };

/** 'wide', 'narrow' (one row) or 'touch' (a phone), from the room there is. */
export const ribbonMode = (width, coarse) => (width >= 700 ? 'wide' : coarse ? 'touch' : 'narrow');

/** Faults in a description of a ribbon, as text. Empty when all is well. */
export function ribbonFaults(tabs) {
  const faults = [], seen = new Set();
  const once = (kind, id) => { if (!id) faults.push(`a ${kind} has no id`); else if (seen.has(`${kind} ${id}`)) faults.push(`${kind} "${id}" is there twice`); seen.add(`${kind} ${id}`); };
  if (!tabs?.length) faults.push('it has no tabs');
  for (const tab of tabs || []) {
    once('tab', tab.id);
    if (!tab.label) faults.push(`tab "${tab.id}" has no label`);
    for (const group of tab.groups || []) {
      if (!group.label) faults.push(`a group in "${tab.id}" has no label`);
      for (const item of group.items || []) { once('item', item.id); if (!item.label) faults.push(`item "${item.id}" has no label`); }
    }
  }
  return faults;
}

export function mountRibbon(host, options) {
  const { tabs, onRun = () => {}, onState = () => {}, onTab = () => {} } = options;
  const text = { ...TEXT, ...options.text };
  const faults = ribbonFaults(tabs);
  if (faults.length) throw new Error(`Ribbon: ${faults.join('; ')}`);
  let state = RIBBON_STATES.includes(options.state) ? options.state : 'full';
  let last = state === 'hidden' ? 'full' : state;     // what to go back to from hidden
  let tab = tabs.some((one) => one.id === options.tab) ? options.tab : tabs[0].id;
  let mode = null, width = -1;

  const items = new Map();     // id -> { item, nodes }: a command can be on the ribbon and on a phone's bar
  function command(item) {
    const picture = item.act ? el('span', { class: 'rt-act', 'data-act': item.act }, icon(item.act)) : item.icon ? icon(item.icon) : item.glyph ? el('span', { class: 'rt-rb-glyph', 'data-style': item.glyphStyle, 'aria-hidden': 'true', text: item.glyph }) : null;
    const button = el('button', { type: 'button', class: 'rt-rb', 'data-item': item.id, 'data-show': picture ? item.show || 'icon' : 'word', tabindex: '-1' }, picture, el('span', { class: 'rt-rb-word' }));
    button.addEventListener('mousedown', (event) => event.preventDefault());     // the words picked in the page stay picked
    button.addEventListener('click', (event) => { if (item.run) item.run(event); else onRun(item.id, event); });
    if (!items.has(item.id)) items.set(item.id, { item: { ...item }, nodes: [] });
    items.get(item.id).nodes.push(button);
    dress(item.id);
    return button;
  }
  function dress(id) {
    const { item, nodes } = items.get(id);
    for (const node of nodes) {
      node.querySelector('.rt-rb-word').textContent = item.label;
      node.setAttribute('aria-label', item.label);
      node.dataset.tip = item.tip || '';
      if (item.keys) node.dataset.keys = item.keys; else delete node.dataset.keys;
      if (item.toggle) node.setAttribute('aria-pressed', String(!!item.pressed));
      node.disabled = !!item.disabled;
      node.hidden = !!item.hidden;
    }
  }
  const small = (name, label, tip, does) => {
    const button = el('button', { type: 'button', class: 'rt-rb', 'data-show': 'icon', 'aria-label': label, 'data-tip': tip }, icon(name));
    if (does) button.addEventListener('click', does);
    return button;
  };

  const root = el('div', { class: 'rt-ribbon', role: 'region', 'aria-label': text.ribbon });
  const sheet = el('div', { class: 'rt-rib-sheet' });
  const tablist = el('div', { class: 'rt-rib-tabs', role: 'tablist', 'aria-label': text.tabs });
  const pick = el('select', { class: 'rt-rib-pick', 'aria-label': text.tabs });
  const end = el('div', { class: 'rt-rib-end' });
  const fold = small('chevron-up', text.minimise, text.minimiseTip, () => setState(state === 'full' ? 'minimised' : 'full'));
  fold.dataset.keys = 'Ctrl+F1';
  const away = small('fullscreen', text.hide, text.hideTip, () => { setState('hidden'); showButton.focus(); });
  const showButton = el('button', { type: 'button', class: 'rt-util rt-small rt-rib-show', 'data-tip': text.showTip }, icon('chevron-down'), el('span', { text: text.show }));
  showButton.addEventListener('click', () => { setState(last); tabOf(tab).focus(); });
  const quick = el('div', { class: 'rt-rib-quick', role: 'toolbar', 'aria-label': text.ribbon });
  sheet.append(el('div', { class: 'rt-rib-top' }, tablist, pick, end, fold, away));

  const key = Math.random().toString(36).slice(2, 7);
  const panels = new Map();     // id -> { panel, groups, more, rest }
  const tabOf = (id) => tablist.querySelector(`[data-tab="${id}"]`);
  for (const one of tabs) {
    const button = el('button', { type: 'button', role: 'tab', class: 'rt-rib-tab', id: `rt-tab-${key}-${one.id}`, 'data-tab': one.id, 'aria-controls': `rt-cmds-${key}-${one.id}`, text: one.label });
    const more = small('more', text.more, text.moreTip);
    more.classList.add('rt-rib-more');
    more.setAttribute('aria-haspopup', 'true');
    const rest = el('div', { class: 'popover rt-rib-over rt-rib-rest', popover: 'auto', role: 'group', 'aria-label': text.more });
    more.popoverTargetElement = rest;
    const groups = (one.groups || []).map((group) => {
      const nodes = (group.items || []).map(command);
      const box = el('div', { class: 'rt-rib-items' }, ...nodes);
      if (nodes.length > 1 && nodes.every((node) => node.dataset.show !== 'big')) { box.dataset.rows = '2'; box.style.setProperty('--rt-across', Math.ceil(nodes.length / 2)); }
      return { nodes, box, node: el('div', { class: 'rt-rib-group', role: 'group', 'aria-label': group.label }, box, el('div', { class: 'rt-rib-name', 'aria-hidden': 'true', text: group.label })) };
    });
    const panel = el('div', { class: 'rt-rib-cmds', role: 'tabpanel', id: `rt-cmds-${key}-${one.id}`, 'aria-labelledby': button.id, 'data-tab': one.id });
    rest.addEventListener('beforetoggle', (event) => {
      if (event.newState !== 'open') return;
      const at = more.getBoundingClientRect(), wide = 232;
      Object.assign(rest.style, { width: `${wide}px`, top: `${at.bottom + 6}px`, left: `${Math.max(8, Math.min(at.right - wide, innerWidth - wide - 8))}px`, maxHeight: `${Math.max(120, innerHeight - at.bottom - 16)}px` });
    });
    rest.addEventListener('toggle', (event) => { if (event.newState === 'open' && more.matches(':focus-visible')) buttonsIn(rest)[0]?.focus(); });
    panel.addEventListener('beforetoggle', (event) => {
      if (event.target !== panel || event.newState !== 'open') return;
      const top = sheet.firstChild.getBoundingClientRect();
      Object.assign(panel.style, { left: `${top.left}px`, width: `${top.width}px`, top: `${top.bottom}px` });
    });
    panel.addEventListener('toggle', (event) => {
      if (event.target !== panel) return;
      button.setAttribute('aria-expanded', String(event.newState === 'open'));
      if (event.newState !== 'open') return;
      fit();
      if (button.matches(':focus-visible')) buttonsIn(panel)[0]?.focus();
    });
    button.addEventListener('click', () => { if (tab !== one.id) setTab(one.id, true); });
    tablist.append(button);
    pick.append(el('option', { value: one.id, text: one.label }));
    sheet.append(panel);
    panels.set(one.id, { panel, groups, more, rest });
  }
  pick.addEventListener('change', () => { setTab(pick.value, true); if (state === 'minimised') panels.get(tab).panel.showPopover(); });

  const mostUsed = tabs.flatMap((one) => (one.groups || []).flatMap((group) => (group.items || []).filter((item) => item.most)));
  const raise = small('chevron-up', text.all, text.allTip);
  quick.append(...mostUsed.slice(0, 5).map((item) => { const node = command(item); node.dataset.show = node.dataset.show === 'big' ? 'icon' : node.dataset.show; return node; }), raise);
  root.append(sheet, quick, showButton);
  host.append(root);

  const buttonsIn = (place) => [...place.querySelectorAll('.rt-rb')].filter((node) => !node.disabled && node.checkVisibility());

  /** Put back what was moved under More, then move what does not fit: whole groups, or in one row one command at a time. */
  function fit() {
    const { panel, groups, more, rest } = panels.get(tab);
    const focus = panel.contains(document.activeElement) ? document.activeElement : null;
    if (rest.matches(':popover-open')) rest.hidePopover();
    for (const group of groups) { group.box.replaceChildren(...group.nodes); group.node.hidden = group.nodes.every((node) => node.hidden); }
    panel.replaceChildren(...groups.map((group) => group.node), more, rest);
    rest.replaceChildren();
    more.hidden = true;
    if (mode !== 'touch' && panel.clientWidth) {
      const over = () => panel.scrollWidth > panel.clientWidth + 1;
      const left = groups.filter((group) => !group.node.hidden);
      while (over() && left.length) {
        more.hidden = false;
        const group = left.at(-1);
        if (mode === 'wide' && left.length > 1) { rest.prepend(group.node); left.pop(); continue; }
        const node = [...group.box.children].filter((one) => !one.hidden).at(-1);
        rest.prepend(node);
        if (![...group.box.children].some((one) => !one.hidden)) { group.node.hidden = true; left.pop(); }
      }
    }
    if (focus && document.activeElement !== focus) focus.focus();
    rove();
  }
  /** One stop for the Tab key in the row; the arrow keys go along it. */
  function rove(to) {
    for (const place of [panels.get(tab).panel, quick]) {
      const all = buttonsIn(place), on = to && all.includes(to) ? to : all.find((node) => node.tabIndex === 0) || all[0];
      for (const node of place.querySelectorAll('.rt-rb')) node.tabIndex = node === on ? 0 : -1;
    }
  }
  function setTab(id, told = false) {
    if (!panels.has(id)) throw new Error(`Ribbon: there is no tab "${id}"`);
    tab = id;
    pick.value = id;
    for (const button of tablist.children) { const on = button.dataset.tab === id; button.setAttribute('aria-selected', String(on)); button.tabIndex = on ? 0 : -1; }
    for (const [name, { panel }] of panels) panel.hidden = name !== id;
    fit();
    if (told) onTab(id);
  }
  function arrange() {
    const wide = mode === 'wide', phone = mode === 'touch', over = !phone && state === 'minimised';
    root.dataset.mode = mode; root.dataset.state = state;
    if (sheet.popover && sheet.matches(':popover-open')) sheet.hidePopover();
    sheet.popover = phone ? 'auto' : null;
    raise.popoverTargetElement = phone ? sheet : null;
    for (const [id, { panel }] of panels) {
      if (panel.popover && panel.matches(':popover-open')) panel.hidePopover();
      panel.classList.toggle('rt-rib-over', over); panel.classList.toggle('popover', over);
      panel.popover = over ? 'auto' : null;
      const button = tabOf(id);
      button.popoverTargetElement = over ? panel : null;
      if (over) button.setAttribute('aria-expanded', 'false'); else button.removeAttribute('aria-expanded');
      if (!over) for (const side of ['left', 'top', 'width']) panel.style[side] = '';
    }
    tablist.hidden = !(wide || phone); pick.hidden = wide || phone;
    fold.hidden = away.hidden = phone;
    const open = state === 'full';
    fold.replaceChildren(icon(open ? 'chevron-up' : 'chevron-down'));
    fold.setAttribute('aria-label', open ? text.minimise : text.expand);
    fold.dataset.tip = open ? text.minimiseTip : text.expandTip;
    setTab(tab);
  }
  function setState(next) {
    if (!RIBBON_STATES.includes(next)) throw new Error(`Ribbon: "${next}" is not one of ${RIBBON_STATES.join(', ')}`);
    if (next === state) return;
    if (next !== 'hidden') last = next;
    state = next;
    arrange();
    onState(state);
  }

  const coarse = matchMedia('(pointer: coarse)');
  const sized = () => {
    const room = mode === 'touch' ? innerWidth : host.clientWidth;
    if (room === width || !room) return;
    width = room;
    const next = options.mode || ribbonMode(room, coarse.matches);
    if (next !== mode) { mode = next; arrange(); } else fit();
  };
  const watch = new ResizeObserver(sized);
  // A phone's keyboard lies over the page and does not make it smaller: keep the bar on top of it.
  const keyboard = () => root.style.setProperty('--rt-keyboard', `${Math.max(0, Math.round(innerHeight - visualViewport.height - visualViewport.offsetTop))}px`);
  const pressed = (event) => {
    if (event.key === 'F1' && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && mode !== 'touch') { event.preventDefault(); setState(state === 'hidden' ? last : state === 'full' ? 'minimised' : 'full'); }
  };
  const along = (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    const onTabs = event.target.matches('.rt-rib-tab'), place = event.target.closest('.rt-rib-rest, .rt-rib-cmds, .rt-rib-quick');
    if ((!step && event.key !== 'Home' && event.key !== 'End') || !(onTabs || (place && event.target.matches('.rt-rb')))) return;
    if (onTabs && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return;
    const all = onTabs ? [...tablist.children] : buttonsIn(place), at = all.indexOf(event.target);
    const to = event.key === 'Home' ? all[0] : event.key === 'End' ? all.at(-1) : all[(at + step + all.length) % all.length];
    event.preventDefault();
    if (onTabs) setTab(to.dataset.tab, true); else rove(to);
    to.focus();
  };
  root.addEventListener('keydown', along);
  root.addEventListener('focusin', (event) => { if (event.target.matches('.rt-rib-cmds .rt-rb, .rt-rib-quick .rt-rb')) rove(event.target); });
  if (options.shortcut !== false) document.addEventListener('keydown', pressed);
  visualViewport?.addEventListener('resize', keyboard);
  visualViewport?.addEventListener('scroll', keyboard);
  addEventListener('resize', sized);
  watch.observe(host);
  keyboard();
  mode = options.mode || ribbonMode(host.clientWidth || innerWidth, coarse.matches);
  width = host.clientWidth;
  arrange();

  return {
    root, end,
    get state() { return state; }, get tab() { return tab; }, get mode() { return mode; },
    setState, setTab: (id) => setTab(id),
    /** Change a command: pressed, disabled, hidden, label, tip, keys. */
    update(id, change) {
      if (!items.has(id)) throw new Error(`Ribbon: there is no item "${id}"`);
      const { item } = items.get(id), hidden = !!item.hidden, label = item.label;
      Object.assign(item, change);
      dress(id);
      if (!!item.hidden !== hidden || item.label !== label) fit(); else if ('disabled' in change) rove();
    },
    destroy() { watch.disconnect(); removeEventListener('resize', sized); document.removeEventListener('keydown', pressed); visualViewport?.removeEventListener('resize', keyboard); visualViewport?.removeEventListener('scroll', keyboard); root.remove(); },
  };
}
