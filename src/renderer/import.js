// Bringing a bank statement in: pick the file, say which column is which (kept for next time), look at what would be added, add it.
import { h, clear, call, field, modal, announce } from './dom.js';
import { money, date } from './format.js';
import { state, hooks } from './state.js';
import { categorySelect, actions } from './forms.js';

const day = (iso) => date(iso, state.locale);
const select = (pairs, value) => { const s = h('select', {}, ...pairs.map(([v, l]) => h('option', { value: v, text: l }))); if (value !== undefined && value !== null) s.value = String(value); return s; };
const tell = (title, message) => modal(title, (dlg, close) => dlg.append(h('p', { role: 'alert', text: message }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'OK' }))));
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const STATUS = { duplicate: 'Already in your books', near: 'Looks like one already there', voided_before: 'Imported before, then voided', file_duplicate: 'Twice in this file' };
const COLUMN_FIELDS = [['date', 'Date'], ['payee', 'Payee or description'], ['amount', 'Amount (one column)'], ['debit', 'Money out (own column)'], ['credit', 'Money in (own column)'], ['memo', 'Memo']];

export async function importDialog() {
  const ledger = state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
  const accounts = state.books.accounts.filter((a) => a.ledgerId === ledger.id && !a.closedOn);
  if (!accounts.length) return tell('Add an account first', 'A statement is imported into one of your accounts.');
  let file;
  try { file = await call('import.choose'); } catch (e) { return tell('That file was not read', e.message); }
  if (!file) return;

  let added = null;
  await modal('Import a statement', (dlg, close) => {
    const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'import-error' }), preview = h('div', { id: 'import-preview' });
    const first = accounts.find((a) => a.id === state.ui.accountId) || (file.kind === 'ofx' && accounts.find((a) => a.currency === file.statements[0].currency)) || accounts[0];
    const into = field('Into the account', select(accounts.map((a) => [a.id, `${a.name} (${a.currency})`]), first.id), { error: false });
    const top = h('div', { class: 'import-top' }, into);
    const picked = new Set(), joined = new Set(), categories = {};
    let statement = null, cols = null, run = 0;

    if (file.kind === 'ofx' && file.statements.length > 1) { statement = field('Statement in the file', select(file.statements.map((s) => [s.index, `${s.type} ending ${s.ending}, ${s.currency}, ${count(s.count, 'row')}`]), 0), { error: false }); top.append(statement); }

    let columns = null;
    if (file.kind === 'csv') {
      const p = file.profile, choices = [['', 'Not in this file'], ...file.columns.map((c) => [c.index, `${c.index + 1}: ${c.heading || c.example || '(empty)'}`])];
      cols = Object.fromEntries(COLUMN_FIELDS.map(([k, label]) => [k, field(label, select(choices, Array.isArray(p.columns[k]) ? p.columns[k][0] : p.columns[k] ?? ''), { error: false })]));
      cols.dateFormat = field('Dates are written as', select([['', 'Choose one'], ...file.dateFormats.map((f) => [f, f])], p.dateFormat), { error: false, hint: 'D is the day, M the month, Y the year.' });
      cols.decimal = field('Cents are written after', select([['.', 'a point: 1,234.56'], [',', 'a comma: 1.234,56']], p.decimal), { error: false });
      cols.hasHeader = h('input', { type: 'checkbox', checked: p.hasHeader, id: 'import-headings' });
      cols.flip = h('input', { type: 'checkbox', checked: p.amountSign === -1, id: 'import-flip' });
      columns = h('details', { class: 'import-cols', open: !file.ready, id: 'import-columns' }, h('summary', { text: file.saved ? 'Columns in this file (as you set them last time)' : 'Columns in this file' }),
        h('div', { class: 'import-grid' }, ...COLUMN_FIELDS.map(([k]) => cols[k]), cols.dateFormat, cols.decimal),
        h('label', { class: 'check' }, cols.hasHeader, ' The first line is headings'), h('label', { class: 'check' }, cols.flip, ' Money out is written as a plain number, money in with a minus'));
    }

    const profile = () => {
      const columnsChosen = {}; for (const [k] of COLUMN_FIELDS) if (cols[k].control.value !== '') columnsChosen[k] = Number(cols[k].control.value);
      return { columns: columnsChosen, dateFormat: cols.dateFormat.control.value, decimal: cols.decimal.control.value, hasHeader: cols.hasHeader.checked, amountSign: cols.flip.checked ? -1 : 1 };
    };
    const submit = () => form.querySelector('button[type=submit]');
    const sum = () => { const b = submit(); if (!b) return; b.textContent = picked.size ? `Add ${count(picked.size, 'transaction')}` : 'Add transactions'; b.disabled = !picked.size; };

    const show = (plan) => {
      picked.clear(); joined.clear(); for (const k of Object.keys(categories)) delete categories[k];
      const fmt = (v) => money(v, plan.currency, plan.digits, state.locale);
      const rows = plan.rows.map((r) => {
        const box = h('input', { type: 'checkbox', checked: r.selected, 'aria-label': `Add the row of ${day(r.date)}, ${r.payee || 'no payee'}`, on: { change: (e) => { if (e.target.checked) picked.add(r.index); else picked.delete(r.index); sum(); } } });
        if (r.selected) picked.add(r.index);
        const cat = categorySelect(ledger.id, { value: r.categoryId || '' }); cat.setAttribute('aria-label', `Category for ${r.payee || 'no payee'} on ${day(r.date)}`); cat.addEventListener('change', () => { categories[r.index] = cat.value || null; });
        const notes = [STATUS[r.status], r.early ? `Dated before this account was opened here (${day(plan.openedOn)}); the opening balance may already hold it` : null, r.odd ? 'Check the date' : null].filter(Boolean);
        const note = h('td', { class: 'import-note' }, h('span', { text: notes.join('. ') }));
        if (r.transfer) note.append(h('label', { class: 'check' }, h('input', { type: 'checkbox', class: 'import-join', on: { change: (e) => { if (e.target.checked) joined.add(r.index); else joined.delete(r.index); cat.disabled = e.target.checked; } } }), ` Add as a transfer with ${r.transfer.accountName} (the entry of ${day(r.transfer.date)})`));
        return h('tr', { dataset: { row: r.index, status: r.status } }, h('td', {}, box), h('td', { class: 'date', text: day(r.date) }), h('td', { class: 'payee' }, h('span', { text: r.payee }), r.memo ? h('span', { class: 'sub', text: r.memo }) : null), h('td', { class: 'num amt', text: fmt(r.amount) }), h('td', {}, cat), note);
      });
      const s = plan.summary, words = [`${s.new} new`, s.duplicate ? `${s.duplicate} already in your books` : null, s.near ? `${s.near} to check` : null, s.voided_before ? `${s.voided_before} voided before` : null, s.file_duplicate ? `${s.file_duplicate} twice in the file` : null].filter(Boolean);
      clear(preview).append(h('p', { id: 'import-summary', text: `${words.join(', ')}. Only ticked rows are added; one Undo takes the whole import back.` }));
      if (plan.problemCount) preview.append(h('details', { class: 'import-problems' }, h('summary', { text: `${count(plan.problemCount, 'line')} could not be read` }), h('ul', {}, ...plan.problems.map((x) => h('li', { text: `Line ${x.line}: ${x.message}` })))));
      if (plan.cut) preview.append(h('p', { class: 'hint', text: 'Some very long text was cut to fit.' }));
      preview.append(rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'tx', id: 'import-table' }, h('caption', { class: 'sr-only', text: 'Rows in the statement' }), h('thead', {}, h('tr', {}, ...['Add', 'Date', 'Payee', 'Amount', 'Category', 'Note'].map((t) => h('th', { scope: 'col', text: t })))), h('tbody', {}, ...rows))) : h('p', { class: 'empty', text: 'No rows could be read.' }));
    };

    const replan = async () => {
      const mine = ++run; err.textContent = ''; picked.clear(); sum();
      const args = { token: file.token, accountId: into.control.value };
      if (statement) args.statement = Number(statement.control.value);
      if (cols) {
        const p = profile();
        if (p.columns.date === undefined || !p.dateFormat || (p.columns.amount === undefined && (p.columns.debit === undefined || p.columns.credit === undefined))) { clear(preview).append(h('p', { class: 'empty', text: 'Choose the date column, how dates are written, and the amount column (or money out and money in).' })); columns.open = true; return; }
        args.profile = p;
      }
      try { const plan = await call('import.plan', args); if (mine === run) { show(plan); sum(); } }
      catch (e) { if (mine === run) { clear(preview); err.textContent = e.message; } }
    };

    const form = h('form', { novalidate: true, on: { submit: async (e) => {
      e.preventDefault(); err.textContent = ''; if (!picked.size) return;
      try { added = await call('import.apply', { token: file.token, rows: [...picked], categories, transfers: [...joined].filter((i) => picked.has(i)) }); close(true); }
      catch (x) { err.textContent = x.message; }
    } } }, h('p', { class: 'hint', text: `${file.name}. It is read on this computer and nothing is sent anywhere.` }), top, columns, preview, err, actions(close, 'Add transactions'));
    for (const c of [into.control, statement?.control, ...(cols ? Object.values(cols).map((f) => f.control || f) : [])]) c?.addEventListener('change', replan);
    dlg.append(form);
    replan();
  }, { full: true });

  if (!added) return;
  await hooks.refreshBooks(); await hooks.refreshRows(); hooks.render();
  announce(`${count(added.added, 'transaction')} added.`);
  const b = added.balance, fmt = (v) => money(v, b.currency, b.digits, state.locale);
  const lines = [`${count(added.added, 'transaction')} added${added.transfers ? `, ${count(added.transfers, 'of them as a transfer', 'of them as transfers')}` : ''}. One Undo takes the whole import back.`];
  if (b) lines.push(b.matches ? `Your account now agrees with the bank: ${fmt(b.books)} on ${day(b.asOf)}.` : `The bank says ${fmt(b.bank)} on ${day(b.asOf)}; your books say ${fmt(b.books)}. A row may be missing or added twice, or the opening balance may need correcting.`);
  await tell('Imported', lines.join(' '));
}
