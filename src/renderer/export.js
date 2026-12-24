// Writing the books out as an Excel workbook. The file made is not locked, and the pop-up says so before anything is written.
import { h, call, modal, announce } from './dom.js';
import { state } from './state.js';

const lg = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
const BOOKS = [['monthly', 'Monthly summary', 'Income and spending by category and month, with live totals.', true], ['transactions', 'Transactions', 'Every transaction, one row each, ready to filter.'], ['bills', 'Bills and subscriptions', 'What each costs in the next 12 months and what to set aside.'], ['pay', 'Pay by job', 'Every pay day of a year, with totals per job.', true], ['networth', 'Net worth', 'Each account\u2019s balance today, with totals.']];

const OWN = ['own', 'My own template', 'Fills a workbook of your own: Excel tables named Transactions, Accounts, Bills or PayDays get today\u2019s figures. Your template is not changed.'];

export async function exportDialog() {
  const templates = await call('excel.templates', {});
  await modal('Export to Excel', (dlg, close) => {
    const books = lg().kind === 'business' ? [['business', 'Business book', 'Profit and loss for the year, each account with a running balance, and every transaction.', true], ...BOOKS, OWN] : [...BOOKS, OWN];
    const pick = h('select', { id: 'export-workbook' }, ...books.map(([v, l]) => h('option', { value: v, text: l })));
    const thisYear = Number(state.books.today.slice(0, 4));
    const year = h('select', { id: 'export-year' }, ...[0, 1, 2, 3, 4, 5].map((n) => h('option', { value: String(thisYear - n), text: String(thisYear - n) })));
    const about = h('p', { class: 'hint', id: 'export-about' }), yearRow = h('div', { class: 'field' }, h('label', { for: 'export-year', text: 'Year' }), year);
    // templates used before come first; the last choice asks for a file
    const template = h('select', { id: 'export-template' }, ...templates.map((t) => h('option', { value: String(t.index), text: `${t.name} (in ${t.folder})` })), h('option', { value: '', text: 'Choose a file\u2026' }));
    const error = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
    const starter = h('button', { type: 'button', class: 'tb-btn', id: 'export-starter', text: 'Save a starter template\u2026', on: { click: async () => {
      error.textContent = '';
      try { const r = await call('excel.starter', { ledgerId: lg().id }); if (r.saved) { close(); announce('Starter template saved. Change it as you like, then choose it here.'); } }
      catch (err) { error.textContent = err.message; }
    } } });
    const ownRow = h('div', { class: 'field' }, h('label', { for: 'export-template', text: 'Template' }), template, h('div', {}, starter));
    const show = () => { const b = books.find(([v]) => v === pick.value); about.textContent = b[2]; yearRow.hidden = !b[3]; ownRow.hidden = pick.value !== 'own'; };
    pick.addEventListener('change', show); show();
    dlg.append(h('form', { on: { submit: async (e) => {
      e.preventDefault(); error.textContent = '';
      try {
        const r = pick.value === 'own' ? await call('excel.fill', { ledgerId: lg().id, ...(template.value === '' ? {} : { template: Number(template.value) }) })
          : await call('excel.export', { ledgerId: lg().id, workbook: pick.value, ...(yearRow.hidden ? {} : { year: Number(year.value) }) });
        if (r.saved) { close(); announce('Workbook saved.'); }
      }
      catch (err) { error.textContent = err.message; }
    } } },
      h('div', { class: 'field' }, h('label', { for: 'export-workbook', text: 'What to export' }), pick), about, yearRow, ownRow,
      h('p', { id: 'export-warning', text: 'The workbook is not locked: anyone who has the file can read it.' }), error,
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', on: { click: () => close() }, text: 'Cancel' }), h('button', { type: 'submit', class: 'big-btn', id: 'export-save', text: 'Save workbook\u2026' }))));
  }, { guard: false });
}
