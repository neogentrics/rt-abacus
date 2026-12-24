// Writing the books out as an Excel workbook. The file made is not locked, and the pop-up says so before anything is written.
import { h, call, modal, announce } from './dom.js';
import { state } from './state.js';

const lg = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
const BOOKS = [['monthly', 'Monthly summary', 'Income and spending by category and month, with live totals.', true], ['transactions', 'Transactions', 'Every transaction, one row each, ready to filter.'], ['bills', 'Bills and subscriptions', 'What each costs in the next 12 months and what to set aside.'], ['pay', 'Pay by job', 'Every pay day of a year, with totals per job.', true], ['networth', 'Net worth', 'Each account\u2019s balance today, with totals.']];

export async function exportDialog() {
  await modal('Export to Excel', (dlg, close) => {
    const books = lg().kind === 'business' ? [['business', 'Business book', 'Profit and loss for the year, each account with a running balance, and every transaction.', true], ...BOOKS] : BOOKS;
    const pick = h('select', { id: 'export-workbook' }, ...books.map(([v, l]) => h('option', { value: v, text: l })));
    const thisYear = Number(state.books.today.slice(0, 4));
    const year = h('select', { id: 'export-year' }, ...[0, 1, 2, 3, 4, 5].map((n) => h('option', { value: String(thisYear - n), text: String(thisYear - n) })));
    const about = h('p', { class: 'hint', id: 'export-about' }), yearRow = h('div', { class: 'field' }, h('label', { for: 'export-year', text: 'Year' }), year);
    const show = () => { const b = books.find(([v]) => v === pick.value); about.textContent = b[2]; yearRow.hidden = !b[3]; };
    pick.addEventListener('change', show); show();
    const error = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
    dlg.append(h('form', { on: { submit: async (e) => {
      e.preventDefault(); error.textContent = '';
      try { const r = await call('excel.export', { ledgerId: lg().id, workbook: pick.value, ...(yearRow.hidden ? {} : { year: Number(year.value) }) }); if (r.saved) { close(); announce('Workbook saved.'); } }
      catch (err) { error.textContent = err.message; }
    } } },
      h('div', { class: 'field' }, h('label', { for: 'export-workbook', text: 'What to export' }), pick), about, yearRow,
      h('p', { id: 'export-warning', text: 'The workbook is not locked: anyone who has the file can read it.' }), error,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', on: { click: () => close() }, text: 'Cancel' }), h('button', { type: 'submit', class: 'big-btn', id: 'export-save', text: 'Save workbook\u2026' }))));
  }, { guard: false });
}
