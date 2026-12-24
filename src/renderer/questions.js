// Recovery questions: choosing them and answering them. The rules and the locking are in the main process; this is only the screen.
import { h, call, field, modal, announce, notify } from './dom.js';
import { state } from './state.js';

export const QUESTIONS_HINT = 'Five questions with your own answers. If you forget your passphrase, any two of them open your books, on this computer only.';

/**
 * Choose five questions and answer them.
 * mode 'new': just after the books were made. 'redo': after getting in by a recovery. 'change': from Preferences.
 */
export async function questionsDialog({ mode = 'change' } = {}) {
  const info = state.info?.questions; if (!info || !state.info.keychain?.ok) return undefined;
  const list = (await call('questions.list')).questions;
  const now = info.set ? (await call('questions.current')).questions.map((text) => list.indexOf(text)) : []; // filled in, so "the same five" needs no remembering
  const title = mode === 'redo' ? 'Answer your recovery questions again' : info.set ? 'Change your recovery questions' : 'Set up recovery questions';
  const lead = mode === 'redo' ? 'You got back in, so make your answers again: new answers to the same five, or five new questions. Until you save, the old answers still work.'
    : `${QUESTIONS_HINT} Capitals, spaces and punctuation do not matter. They do not work on a new or wiped computer: your recovery key still does.`;
  return modal(title, (dlg, close) => {
    const pass = info.proved ? null : field('Your passphrase', h('input', { type: 'password', autocomplete: 'current-password', maxlength: '1000' }), { hint: 'To show it is you.' });
    const rows = [0, 1, 2, 3, 4].map((n) => ({
      q: field(`Question ${n + 1}`, h('select', { class: 'q-pick' }, h('option', { value: '', text: 'Choose a question\u2026' }), ...list.map((text, i) => h('option', { value: String(i), text }))), { error: false }),
      a: field(`Your answer ${n + 1}`, h('input', { type: 'text', class: 'q-answer', autocomplete: 'off', spellcheck: 'false', maxlength: '200' }), { error: false }),
    }));
    // a question already chosen in one row cannot be chosen in another
    const sync = () => { const taken = new Set(rows.map((r) => r.q.control.value).filter(Boolean)); for (const r of rows) for (const o of r.q.control.options) o.disabled = o.value !== '' && o.value !== r.q.control.value && taken.has(o.value); };
    for (const r of rows) r.q.control.addEventListener('change', sync);
    rows.forEach((r, n) => { if (now[n] >= 0) r.q.control.value = String(now[n]); }); sync();
    const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'q-error' }), busy = h('p', { class: 'fine', role: 'status', id: 'q-busy' });
    const later = h('button', { type: 'button', class: 'tb-btn', id: 'q-later', 'data-dismiss': '', on: { click: () => close() }, text: mode === 'new' ? 'Not now' : mode === 'redo' ? 'Ask me next time' : 'Cancel' });
    const save = h('button', { type: 'submit', class: 'big-btn', id: 'q-save', text: 'Save the questions' });
    const off = info.set ? h('button', { type: 'button', class: 'tb-btn', id: 'q-off', text: 'Turn the questions off', on: { click: async () => {
      err.textContent = '';
      try { state.info = await call('questions.remove', pass ? { passphrase: pass.control.value } : {}); close('removed'); notify('Recovery questions are turned off.'); } catch (ex) { err.textContent = ex.message; announce(ex.message); }
    } } }) : null;
    const submit = async (e) => {
      e.preventDefault(); err.textContent = '';
      if (rows.some((r) => r.q.control.value === '')) { err.textContent = 'Choose all five questions.'; announce(err.textContent); return; }
      const args = { picks: rows.map((r) => Number(r.q.control.value)), answers: rows.map((r) => r.a.control.value) };
      if (pass) args.passphrase = pass.control.value;
      const buttons = [save, later, off].filter(Boolean); for (const b of buttons) b.disabled = true;
      busy.textContent = 'Locking your answers away. This takes a few seconds\u2026'; announce(busy.textContent);
      try { state.info = await call('questions.save', args); for (const r of rows) r.a.control.value = ''; if (pass) pass.control.value = ''; close('saved'); notify('Your recovery questions are saved.'); }
      catch (ex) { for (const b of buttons) b.disabled = false; busy.textContent = ''; err.textContent = ex.message; announce(ex.message); }
    };
    dlg.append(h('form', { novalidate: true, on: { submit } }, h('p', { text: lead }), pass, ...rows.map((r) => h('div', { class: 'qa' }, r.q, r.a)), err, busy,
      h('div', { class: 'dialog-actions' }, off, later, save)));
  }, { wide: true, id: 'questions-window' });
}
