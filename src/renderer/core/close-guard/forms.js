// Closing never loses work, the forms half. Runs in the page. A dialog (or pop-up) where something was typed or changed
// asks before Esc, Cancel, Close or a click outside throws it away; with nothing changed it just closes.
//
//   const forms = guardForms({ ask: () => confirmThrowAway() });      // resolves true = throw it away
//   forms.add(dialogElement, { dismiss: '#cancel, #close' });
//   element.dispatchEvent(new Event('formsaved'));                    // what was typed is now saved or sent
//
// A field marked data-no-guard (or inside something marked so) is a view control, not typing. Search boxes and read-only
// fields never count.

const FIELDS = 'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=search]):not([type=file]):not([type=hidden]), textarea, select, [contenteditable=""], [contenteditable="true"]';

const valueOf = (f) => (f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.isContentEditable ? f.textContent : f.value);
const counts = (f) => !f.readOnly && !f.disabled && !f.closest('[data-no-guard]');
const shown = (f) => f.isConnected && (typeof f.checkVisibility !== 'function' || f.checkVisibility());

function guardForms({ ask, doc = document, onChange = () => {} }) {
  const forms = [];
  const view = doc.defaultView;
  let asking = null;

  const dirty = (f) => f.isOpen() && !!(f.changed
    ? f.changed()
    : [...f.touched].some((x) => shown(x) && valueOf(x) !== f.before.get(x)));
  const forget = (f) => { f.touched.clear(); f.before.clear(); };

  /** One question at a time. True = throw it away. */
  function confirm(f) {
    if (!asking) asking = Promise.resolve(ask(f.el)).then((yes) => yes === true).finally(() => { asking = null; });
    return asking;
  }
  async function dismiss(f, how) {
    if (!(await confirm(f))) return false;
    forget(f);
    f.passing = true;                       // the app's own handler runs this time
    try { how(); } finally { f.passing = false; }
    onChange();
    return true;
  }

  /**
   * @param {Element} el the dialog or pop-up
   * @param {object} [o]
   * @param {string} [o.dismiss] its Cancel and Close buttons (a selector)
   * @param {() => boolean} [o.changed] instead of watching fields: whether it holds something not yet saved
   * @param {() => boolean} [o.isOpen] for something that isn't a <dialog>
   * @param {() => void} [o.close] how to close it
   * @param {boolean} [o.outside] a click outside it closes it
   */
  function add(el, { dismiss: buttons = '[data-dismiss]', changed = null, isOpen = () => !!el.open, close = () => el.close(), outside = false } = {}) {
    if (!el) throw new Error('guardForms: no such element');
    const f = { el, buttons, changed, isOpen, close, outside, before: new Map(), touched: new Set(), passing: false };
    forms.push(f);
    // What each field held before the user's own hand reached it: a value the app puts there was not typed.
    const note = () => { for (const x of el.querySelectorAll(FIELDS)) if (!f.touched.has(x)) f.before.set(x, valueOf(x)); };
    for (const type of ['pointerdown', 'keydown', 'focusin', 'beforeinput', 'paste', 'drop']) el.addEventListener(type, note, true);
    for (const type of ['input', 'change']) {
      el.addEventListener(type, (e) => {
        if (f.before.has(e.target) && counts(e.target)) f.touched.add(e.target);
        onChange();
      }, true);
    }
    el.addEventListener('click', (e) => {
      const b = f.buttons && e.target.closest?.(f.buttons);
      if (!b || f.passing || !dirty(f)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      dismiss(f, () => b.click());
    }, true);
    el.addEventListener('close', () => { if (!el.open) { forget(f); onChange(); } });
    el.addEventListener('formsaved', () => { forget(f); onChange(); });
  }

  // Esc. Stopping the key itself also stops the dialog from closing.
  view.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const nowhere = e.target === doc.body || e.target === doc.documentElement;
    const f = [...forms].reverse().find((x) => dirty(x) && (nowhere || x.el.contains(e.target)));
    if (!f) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    dismiss(f, f.close);
  }, true);

  // A click outside a pop-up that would close it.
  view.addEventListener('mousedown', (e) => {
    const f = forms.find((x) => x.outside && dirty(x) && !x.el.contains(e.target));
    if (!f || e.target.closest?.('dialog:modal')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    view.addEventListener('click', (c) => { c.preventDefault(); c.stopImmediatePropagation(); }, { capture: true, once: true });
    dismiss(f, f.close);
  }, true);

  return {
    add,
    /** Is any open form holding something that hasn't been saved? */
    holding: () => forms.some(dirty),
    /** Before the window or a tab goes: true when nothing is held, or the user threw it away. */
    async confirmAll() {
      for (const f of forms) if (dirty(f) && !(await dismiss(f, f.close))) return false;
      return true;
    },
  };
}

module.exports = { guardForms };
