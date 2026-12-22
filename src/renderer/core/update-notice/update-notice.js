'use strict';
// The one update notice for every app (docs/update-notice.md). A card at the bottom centre of the window that says
// an update is ready (or, for a build that can't replace itself, available), with a Later button.
//
// The app keeps its own updater and only tells the card what state it is in. This file knows nothing about
// Electron, files or the network: plain DOM, no framework, no imports. It runs in the page.
//
// Words come from the app (each app translates them with the rest of its own). English is the fallback.

const DEFAULT_TEXT = Object.freeze({
  ready: 'Version {version} is ready to install.',
  available: 'Version {version} is available.',
  restart: 'Restart to update',
  download: 'Open the download page',
  later: 'Later',
  label: 'Update',         // the card's name for screen readers
  dot: 'Update ready',      // read after the name of the button that carries the dot
});

const STATES = ['ready', 'available'];

/** -1, 0 or 1. Numbers are compared as numbers; a version with a suffix such as -beta.1 is older than the same one without. */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?/.exec(String(v ?? '').trim());
    return m ? { nums: m[1].split('.').map(Number), pre: m[2] ? m[2].split('.') : [] } : { nums: [0], pre: [] };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (x.pre[i] === undefined) return -1;
    if (y.pre[i] === undefined) return 1;
    const [p, q] = [x.pre[i], y.pre[i]];
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn && Number(p) !== Number(q)) return Number(p) < Number(q) ? -1 : 1;
    if (pn !== qn) return pn ? -1 : 1;
    if (!(pn && qn) && p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/**
 * @param {object} options
 * @param {Document} [options.document]   the page (default: the global one)
 * @param {Element}  [options.parent]     where the card goes (default: document.body)
 * @param {object|function} [options.text]  the words, or a function that returns them (called each time the card is drawn,
 *                                        so a language change is picked up). `{version}` is replaced in `ready` and `available`
 * @param {function} options.onRestart    the person chose Restart to update
 * @param {function} options.onDownload   the person chose Open the download page
 * @param {function} [options.onLater]    the person chose Later (or pressed Escape on the card); gets the version
 * @param {function} [options.canRestart] returns '' when the app can restart now, otherwise one line saying why not
 * @param {function|Element|string} [options.dotTarget]  the button that carries the dot while an update waits: an element,
 *                                        a selector, or a function returning one (called each time, since buttons come and go)
 */
function createUpdateNotice(options = {}) {
  const doc = options.document || globalThis.document;
  if (!doc) throw new Error('createUpdateNotice needs a document');
  const parent = options.parent || doc.body;
  const call = (fn, ...args) => (typeof fn === 'function' ? fn(...args) : undefined);

  let status = { state: 'idle', version: '' };     // what the updater last said
  let laterVersion = '';                           // the newest version the person put off, until the app is next started
  let blocked = '';                                // why the app can't restart right now ('' = it can)
  let dotHost = null;
  let before = null;                               // where the person's focus was before they came to the card
  let destroyed = false;

  const words = () => {
    const given = typeof options.text === 'function' ? options.text() : options.text;
    return { ...DEFAULT_TEXT, ...(given || {}) };
  };
  const make = (tag, cls, attrs = {}) => {
    const el = doc.createElement(tag);
    if (cls) el.className = cls;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };

  // The card is built once and shown or hidden, so it keeps its place in the Tab order.
  const card = make('div', 'rt-update-notice', { role: 'group' });
  card.hidden = true;
  const message = make('span', 'rt-update-text');
  const why = make('span', 'rt-update-why', { id: `rt-update-why-${Math.random().toString(36).slice(2, 8)}` });
  why.hidden = true;
  const body = make('div', 'rt-update-body');
  body.append(message, why);
  const act = make('button', 'rt-update-btn rt-update-primary', { type: 'button' });
  const later = make('button', 'rt-update-btn rt-update-later', { type: 'button' });
  card.append(body, act, later);
  // Announced to screen readers without moving focus: a quiet live region that is always in the page.
  const announcer = make('div', 'rt-update-sr', { role: 'status', 'aria-live': 'polite' });
  parent.append(card, announcer);

  const remember = (e) => { if (!card.contains(e.target)) before = e.target; };
  doc.addEventListener('focusin', remember);

  const visibleState = () => STATES.includes(status.state) && !!status.version;
  const putOff = () => !!laterVersion && compareVersions(status.version, laterVersion) <= 0;
  const shown = () => visibleState() && !putOff();

  function dotElement() {
    const t = options.dotTarget;
    const el = typeof t === 'function' ? t() : t;
    return typeof el === 'string' ? doc.querySelector(el) : el || null;
  }

  /** The dot: a small mark on a button, with a hidden word so a screen reader says it too. Only while a version is put off. */
  function paintDot() {
    const want = visibleState() && putOff() ? dotElement() : null;
    if (dotHost && dotHost !== want) clearDot();
    if (!want) return;
    dotHost = want;
    dotHost.setAttribute('data-update-dot', '');
    let sr = dotHost.querySelector(':scope > .rt-update-dot-text');
    if (!sr) { sr = make('span', 'rt-update-sr rt-update-dot-text'); dotHost.append(sr); }
    sr.textContent = `, ${words().dot}`;
  }
  function clearDot() {
    if (!dotHost) return;
    dotHost.removeAttribute('data-update-dot');
    dotHost.querySelector(':scope > .rt-update-dot-text')?.remove();
    dotHost = null;
  }

  function paint() {
    if (destroyed) return;
    const t = words();
    blocked = '';
    if (status.state === 'ready') blocked = String(call(options.canRestart) || '');
    const was = !card.hidden;
    const on = shown();
    if (on) {
      const ready = status.state === 'ready';
      message.textContent = (ready ? t.ready : t.available).replaceAll('{version}', status.version);
      act.textContent = ready ? t.restart : t.download;
      later.textContent = t.later;
      card.setAttribute('aria-label', t.label);
      why.hidden = !blocked;
      why.textContent = blocked;
      act.toggleAttribute('data-blocked', !!blocked);
      if (blocked) { act.setAttribute('aria-disabled', 'true'); act.setAttribute('aria-describedby', why.id); } else { act.removeAttribute('aria-disabled'); act.removeAttribute('aria-describedby'); }
      card.dataset.state = status.state;
    }
    // If the person is on the card when it goes (Later, with the keyboard), put them back where they were, not at the top.
    if (!on && card.contains(doc.activeElement)) {
      if (before && before.isConnected && typeof before.focus === 'function') before.focus();
      else doc.activeElement.blur();
    }
    card.hidden = !on;
    if (on && !was) announcer.textContent = `${t.label}: ${message.textContent}`;
    if (!on) announcer.textContent = '';
    paintDot();
  }

  act.addEventListener('click', () => {
    if (!shown()) return;
    if (status.state === 'ready') {
      blocked = String(call(options.canRestart) || '');       // ask again: what was true when the card was drawn may not be now
      if (blocked) { paint(); return; }
      call(options.onRestart, status.version);
    } else {
      call(options.onDownload, status.version);
    }
  });
  const choseLater = () => {
    if (!shown()) return;
    const version = status.version;
    laterVersion = version;
    paint();
    call(options.onLater, version);
  };
  later.addEventListener('click', choseLater);
  // Escape means Later, but only when the person is on the card: everywhere else it belongs to the app.
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    e.stopPropagation();
    choseLater();
  });

  paint();

  return {
    /** The updater's state: `{ state: 'ready' | 'available' | anything else, version }`. Anything else shows no card. */
    update(next) {
      const s = next && typeof next === 'object' ? next : {};
      status = { state: String(s.state || 'idle'), version: s.version ? String(s.version).replace(/^v/, '') : '' };
      paint();
    },
    /** Put a version off without the person pressing Later here (another window did, or the app remembers it). */
    setLater(version) {
      const v = version ? String(version).replace(/^v/, '') : '';
      if (!laterVersion || compareVersions(v, laterVersion) > 0) laterVersion = v;
      paint();
    },
    /** Draw again: the words, the dot's button or whether the app can restart changed. */
    refresh: paint,
    get shown() { return !card.hidden; },
    get blocked() { return blocked; },
    get element() { return card; },
    destroy() {
      destroyed = true;
      doc.removeEventListener('focusin', remember);
      clearDot();
      card.remove();
      announcer.remove();
    },
  };
}

module.exports = { createUpdateNotice, compareVersions, DEFAULT_TEXT };
