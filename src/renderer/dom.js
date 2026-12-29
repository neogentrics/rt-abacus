// Small helpers shared by every screen. The page is built with the DOM only (never innerHTML), so nothing from the books can become markup.

/** h('button', { class: 'tb-btn', on: { click: fn }, text: 'Save' }, child, child) */
export function h(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'on') for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else if (k === 'value') node.value = v;
    else if (k === 'checked') node.checked = !!v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  node.append(...kids.flat().filter((x) => x !== undefined && x !== null && x !== false));
  return node;
}
export const clear = (node) => { while (node.firstChild) node.firstChild.remove(); return node; };
export const $ = (sel, root = document) => root.querySelector(sel);

/** Redraw part of the page without losing the keyboard's place: the control that had focus, or its twin in the new drawing, gets it back. */
export function keepFocus(draw) {
  const was = document.activeElement;
  if (!was?.closest('#root')) { draw(); return; }
  const mark = (el) => [el.tagName, el.id, el.getAttribute('aria-label') || el.textContent.trim(), el.closest('[data-id]')?.dataset.id || ''].join('|');
  const key = mark(was);
  draw();
  if (was.isConnected) return;
  const all = [...document.querySelectorAll('#root button, #root input, #root select, #root textarea, #root summary, #root a[href], #root [tabindex]')];
  const back = all.find((el) => mark(el) === key) || (was.id && document.getElementById(was.id)) || document.getElementById('add-tx');
  back?.focus({ preventScroll: true });
}

/** Say something to a screen reader (and nobody else). */
export function announce(message) { const live = document.getElementById('live'); live.textContent = ''; setTimeout(() => { live.textContent = message; }, 30); }

/** Something the person must see, whatever screen they are on: it stays until they press OK. Read out too. */
export function notify(message) { const box = document.getElementById('notify'); box.querySelector('p').textContent = message; box.querySelector('button').onclick = () => { box.hidden = true; }; box.hidden = false; announce(message); }

/** Ask the app for something. Throws ApiError (with .code, .message, .tries) when it says no. */
export class ApiError extends Error { constructor(r) { super(r.message || 'Something went wrong.'); this.code = r.code; this.tries = r.tries; this.questions = r.questions; } }
export async function call(name, args = {}) {
  const r = await window.abacus.call(name, args);
  if (!r || r.ok !== true) throw new ApiError(r || { code: 'error', message: 'Something went wrong.' });
  return r.value;
}

/** A field with its label, hint and error, wired together for a screen reader. */
let fieldId = 0;
export function field(label, control, { hint, error = true } = {}) {
  const id = `f${++fieldId}`; control.id = id;
  const hintNode = hint ? h('p', { class: 'hint', id: `${id}-h`, text: hint }) : null, errNode = error ? h('p', { class: 'field-error', id: `${id}-e`, role: 'alert' }) : null;
  const described = [hintNode && `${id}-h`, errNode && `${id}-e`].filter(Boolean).join(' '); if (described) control.setAttribute('aria-describedby', described);
  const wrap = h('div', { class: 'field' }, h('label', { for: id, text: label }), control, hintNode, errNode);
  wrap.setError = (msg) => { if (errNode) errNode.textContent = msg || ''; control.toggleAttribute('aria-invalid', !!msg); }; wrap.control = control;
  return wrap;
}

// ---------- closing never loses what was typed (core/close-guard/forms) ----------
export const formHooks = { changed: () => {} };
export const forms = window.RTForms.guardForms({ ask: () => throwAway(), onChange: () => formHooks.changed() });
const TYPED = 'input:not([type=button]):not([type=submit]):not([type=search]):not([type=file]):not([type=hidden]), textarea, select, [role=radio]';
const typed = (el) => JSON.stringify([...el.querySelectorAll(TYPED)].filter((f) => !f.readOnly && !f.closest('[data-no-guard]'))
  .map((f) => (f.getAttribute('role') === 'radio' ? f.getAttribute('aria-checked') : f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.value)));
/** Ask before Esc or Cancel throws away what was changed in `el`. A `formsaved` event on it means "what is there now is kept". */
export function guard(el, { also = () => false, ...options } = {}) {
  let before = typed(el); el.addEventListener('formsaved', () => { before = typed(el); });
  forms.add(el, { changed: () => typed(el) !== before || also(), ...options });
}
const throwAway = () => modal('Throw away what you typed?', (dlg, close) => dlg.append(h('p', { text: 'It has not been saved.' }), h('div', { class: 'dialog-actions' },
  h('button', { type: 'button', class: 'big-btn', id: 'discard-no', on: { click: () => close(false) }, text: 'Keep editing' }), h('button', { type: 'button', class: 'tb-btn', id: 'discard-yes', on: { click: () => close(true) }, text: 'Throw away' }))), { guard: false }).then((v) => v === true);
const DISMISS = ['Cancel', 'Close', 'Done'];

/** A modal dialog. build(dialog, close) fills it; resolves with whatever close(value) is given (undefined if dismissed). */
export function modal(title, build, { wide = false, full = false, id, guard: guarded = true } = {}) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: `shortcuts modal${wide ? ' wide' : ''}${full ? ' full rt-window' : ''}`, 'aria-labelledby': 'modal-title', id });
    const close = (value) => { dlg.close(); dlg.remove(); resolve(value); };
    dlg.append(h('h2', { id: 'modal-title', text: title }));
    build(dlg, close);
    for (const b of dlg.querySelectorAll('button')) if (b.type === 'button' && DISMISS.includes(b.textContent)) b.dataset.dismiss = '';
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(undefined); });
    document.body.append(dlg); dlg.showModal();
    const first = dlg.querySelector('[autofocus], input:not([type=hidden]), select, textarea, button'); first?.focus();
    if (guarded) guard(dlg, { close: () => close(undefined) });
  });
}

/** A plain yes/no question. */
export const confirmBox = (title, message, yes = 'Yes', no = 'Cancel') => modal(title, (dlg, close) => {
  dlg.append(h('p', { text: message }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', on: { click: () => close(false) }, text: no }), h('button', { type: 'button', class: 'big-btn', autofocus: true, on: { click: () => close(true) }, text: yes })));
}).then((v) => v === true);

// A message that appears out of sight (under the buttons that stay at the foot of a form) is brought into view.
new MutationObserver((list) => { for (const m of list) if (m.target.classList?.contains('field-error') && m.target.textContent) m.target.scrollIntoView({ block: 'center' }); }).observe(document.documentElement, { childList: true, subtree: true });
