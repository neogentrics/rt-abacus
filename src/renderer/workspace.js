// The open books: a bar, the accounts down the side, and the list of transactions.
import { h, clear, call, announce, forms, keepFocus } from './dom.js';
import { money, moneyAbs, date, isNegative } from './format.js';
import { totalsDialog, rateLine, rateFrom } from './rates.js';
import { state, hooks } from './state.js';
import { transactionForm, transferForm, accountForm, editAccountForm, categoriesDialog, voidDialog, ledgerForm, ledgerEditForm } from './forms.js';
import { splitView, chooseSet, payYourself } from './split.js';
import { settingsDialog, themeDialog, backupBooks } from './settings.js';
import { billsView, calendarView, billForm } from './bills.js';
import { jobsView } from './jobs.js';
import { budgetView } from './budget.js';
import { graphsView } from './graphs.js';
import { importDialog } from './import.js';
import { exportDialog } from './export.js';

// what each command that can be undone is called in words
const UNDONE = {
  'tx.add': 'a new transaction', 'tx.edit': 'a change to a transaction', 'tx.void': 'voiding a transaction', 'tx.unvoid': 'restoring a transaction', 'tx.cleared': 'a cleared mark',
  'account.add': 'a new account', 'account.update': 'a change to an account', 'account.close': 'closing an account', 'account.reopen': 'reopening an account', 'account.remove': 'deleting an account',
  'category.add': 'a new category', 'category.update': 'a change to a category', 'category.remove': 'deleting a category', 'category.archive': 'hiding or showing a category', 'category.addStarters': 'the starter categories', 'ledger.add': 'a new set of books', 'ledger.update': 'a change to a set of books', 'ledger.remove': 'deleting a set of books', 'rule.add': 'a new payee rule', 'rule.remove': 'removing a payee rule',
  'bill.add': 'a new bill', 'bill.edit': 'a change to a bill', 'bill.end': 'stopping or restarting a bill', 'bill.remove': 'deleting a bill', 'due.pay': 'marking a bill paid', 'due.unpay': 'undoing a bill payment', 'due.change': 'a change to one bill date',
  'holiday.add': 'a new holiday', 'holiday.remove': 'removing a holiday', 'holiday.addUsual': 'the usual bank holidays',
  'job.add': 'a new job', 'job.edit': 'a change to a job', 'job.end': 'ending or restarting a job', 'job.remove': 'deleting a job', 'shift.add': 'a new shift', 'shift.addMany': 'a week of shifts', 'shift.edit': 'a change to a shift', 'shift.remove': 'deleting a shift',
  'import.apply': 'an imported statement', 'budget.set': 'a monthly target', 'pay.received': 'saying the pay arrived', 'pay.undo': 'taking back that the pay arrived',
};

const typeLabel = { checking: 'Checking', savings: 'Savings', cash: 'Cash', credit: 'Credit card', loan: 'Loan', other: 'Other' };
export const currentLedger = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
export const ledgerAccounts = () => state.books.accounts.filter((a) => a.ledgerId === currentLedger().id);

// The Theme button's picture: the same one as in the other Recon Towers apps.
function themeIcon() {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'ico'); svg.setAttribute('aria-hidden', 'true'); path.setAttribute('d', 'M12 3a9 9 0 1 0 9 9c0-.6-.6-1-1.2-.8A6 6 0 0 1 12.8 4.2c.2-.6-.2-1.2-.8-1.2z'); svg.append(path); return svg;
}

export function workspaceScreen() {
  const ledger = currentLedger(); state.ui.ledgerId = ledger.id;
  const sideList = h('div', { class: 'acct-list' }), listHost = h('div', { class: 'tx-host' }), title = h('h2', { id: 'list-title', class: 'list-title' }), status = h('span', { id: 'status-save', role: 'status' });
  const search = h('input', { type: 'search', id: 'search', class: 'side-filter', 'aria-label': 'Search transactions', placeholder: 'Search', value: state.ui.text, maxlength: '100', on: { input: (e) => { state.ui.text = e.target.value; state.ui.limit = 200; clearTimeout(search.t); search.t = setTimeout(async () => { await hooks.refreshRows(); fillList(); }, 150); } } });
  const view = () => state.ui.view || 'tx';
  const tabs = h('nav', { class: 'views', 'aria-label': 'Views' }, ...[['tx', 'Money', 'view-tx'], ['bills', 'Bills', 'view-bills'], ['calendar', 'Calendar', 'view-calendar'], ['jobs', 'Pay', 'view-jobs'], ['budget', 'Budget', 'view-budget'], ['graphs', 'Graphs', 'view-graphs']].map(([v, label, id]) => h('button', { type: 'button', class: `tb-btn${view() === v ? ' active' : ''}`, id, 'aria-pressed': String(view() === v), on: { click: () => show(v) }, text: label })));
  function show(v) { if (view() === v) return; state.ui.view = v; hooks.render(); document.getElementById(`view-${v}`)?.focus(); }
  const ledgerSelect = h('select', { id: 'ledger-select', 'aria-label': 'Set of books', on: { change: async (e) => { const v = e.target.value; if (v === '__new' || v === '__edit') { e.target.value = view() === 'split' ? '__both' : ledger.id; await (v === '__new' ? ledgerForm() : ledgerEditForm()); return; } if (v === '__both') { show('split'); return; } if (view() === 'split') state.ui.view = 'tx'; state.ui.ledgerId = v; state.ui.accountId = null; state.ui.limit = 200; await hooks.refreshRows(); hooks.render(); document.getElementById('ledger-select')?.focus(); } } },
    ...state.books.ledgers.map((l) => h('option', { value: l.id, text: `${l.name}${l.kind === 'business' ? ' (business)' : ''}`, selected: view() !== 'split' && l.id === ledger.id })), state.books.ledgers.length > 1 ? h('option', { value: '__both', text: 'Side by side', selected: view() === 'split' }) : null, h('option', { value: '__edit', text: 'Change this set of books\u2026' }), h('option', { value: '__new', text: 'Add another set of books\u2026' }));
  const btn = (text, id, fn, cls = 'tb-btn') => h('button', { type: 'button', class: cls, id, on: { click: fn }, text });
  const bar = h('header', { class: 'toolbar' }, h('h1', { class: 'sr-only', text: 'Your books' }), ledgerSelect, tabs, h('span', { class: 'spacer' }),
    btn('Add transaction', 'add-tx', () => transactionForm({}), 'tb-btn tb-primary'), btn('Transfer', 'add-transfer', () => transferForm({})), btn('Undo', 'undo', undo), h('button', { type: 'button', class: 'tb-btn', id: 'open-theme', on: { click: () => themeDialog() } }, themeIcon(), ' Theme'), btn('Preferences', 'open-settings', () => settingsDialog()), btn('Lock', 'lock', lockNow));

  function fillSide() {
    clear(sideList); const accts = ledgerAccounts();
    // one currency: the accounts add up, and the sum is shown
    const one = accts.length && accts.every((a) => a.currency === accts[0].currency), sum = one ? String(accts.reduce((n, a) => n + BigInt(a.balance), 0n)) : null;
    sideList.append(h('button', { type: 'button', class: `acct${state.ui.accountId === null ? ' row-selected' : ''}`, id: 'acct-all', 'aria-pressed': String(state.ui.accountId === null), on: { click: () => pick(null) } }, h('span', { class: 'n', text: 'All accounts' }), one ? h('span', { class: `bal${isNegative(sum) ? ' neg' : ''}`, text: money(sum, accts[0].currency, accts[0].digits, state.locale) }) : null));
    for (const a of accts) {
      const sel = state.ui.accountId === a.id, neg = isNegative(a.balance);
      sideList.append(h('button', { type: 'button', class: `acct${sel ? ' row-selected' : ''}`, dataset: { id: a.id }, 'aria-pressed': String(sel), on: { click: () => pick(a.id) } },
        h('span', { class: 'n' }, a.name, a.closedOn ? h('span', { class: 'tag', text: 'closed' }) : null), h('span', { class: 'sub', text: typeLabel[a.type] || a.type }), h('span', { class: `bal${neg ? ' neg' : ''}`, text: money(a.balance, a.currency, a.digits, state.locale) })));
    }
    if (!accts.length) sideList.append(h('p', { class: 'hint', text: 'No accounts yet. Add one to start.' }));
  }
  function fillList() {
    if (view() !== 'tx') { ({ bills: billsView, calendar: calendarView, jobs: jobsView, budget: budgetView, graphs: graphsView, split: splitView })[view()](listHost).then(() => { if (currentLedger().kind === 'business' && ['budget', 'graphs'].includes(view())) listHost.append(h('p', { class: 'fine biz-note', text: 'Your own record of this business, not tax or financial advice.' })); }).catch((e) => flash(e.message)); return; }
    clear(listHost); const a = state.books.accounts.find((x) => x.id === state.ui.accountId); title.textContent = a ? a.name : 'All accounts';
    const { rows, total } = state.rows, showBal = Boolean(a) && !state.ui.showVoid;
    showTotal(!a);
    editBtn.hidden = !a; if (a) editBtn.setAttribute('aria-label', `Edit account ${a.name}`);
    if (!rows.length) { listHost.append(h('p', { class: 'empty', text: state.ui.text ? 'Nothing matches that search.' : ledgerAccounts().length ? 'No transactions yet. Press Add transaction.' : 'Start by adding an account on the left.' })); return; }
    const head = ['Date', 'Payee', 'Category', 'Memo', 'Amount', ...(showBal ? ['Balance'] : []), ''];
    const table = h('table', { class: 'tx', id: 'tx-table' }, h('caption', { class: 'sr-only', text: `${title.textContent}: ${total} transactions` }), h('thead', {}, h('tr', {}, ...head.map((t, i) => h('th', { scope: 'col', class: i >= 4 && t ? 'num' : '', text: t })))), h('tbody', {}, ...rows.map((r) => row(r, showBal))));
    listHost.append(h('div', { class: 'table-wrap' }, table));
    if (total > rows.length) listHost.append(h('p', { class: 'more' }, h('button', { type: 'button', class: 'tb-btn', id: 'show-more', text: `Show more (${rows.length} of ${total})`, on: { click: async () => { state.ui.limit += 200; await hooks.refreshRows(); fillList(); } } })));
  }
  async function showTotal(wanted) {
    totalBtn.hidden = true; const accts = ledgerAccounts(); if (!wanted || !accts.length) return;
    try { const t = await call('totals.get', { ledgerId: currentLedger().id }); if (accts.every((a) => a.currency === t.currency)) return; /* the sum is already beside All accounts */ totalBtn.textContent = `Total ${money(t.total, t.currency, t.digits, state.locale)}${t.missing.length ? ` without ${t.missing.join(', ')}` : ''}`; totalBtn.hidden = false; } catch { /* the books are locking */ }
  }
  function row(r, showBal) {
    const voided = r.status === 'void', neg = isNegative(r.amount), acct = state.books.accounts.find((x) => x.id === r.accountId);
    // moving money between your own accounts is neither spending nor income: in All accounts it has no sign and no colour
    const moved = r.type === 'transfer' && state.ui.accountId === null && !r.across;
    const amountText = (moved ? moneyAbs : money)(r.amount, r.currency, r.digits, state.locale), toText = r.type === 'transfer' && r.toCurrency !== r.currency ? ` \u2192 ${money(r.toAmount, r.toCurrency, r.toDigits, state.locale)}` : '';
    const payee = h('td', { class: 'payee' }, h('span', { text: r.payee || '(no payee)' }), voided ? h('span', { class: 'tag void', text: 'Void' }) : null, r.original ? h('span', { class: 'tag orig', title: r.original.rate ? `${rateLine(r.original.currency, r.currency, r.original.rate.rate)}, ${rateFrom(r.original.rate)}` : undefined, text: money(r.original.amount, r.original.currency, r.original.digits, state.locale) }) : null, state.ui.accountId === null ? h('span', { class: 'sub', text: r.accountName }) : null);
    const cell = (text, cls = '') => h('td', { class: cls, text });
    const actions = h('td', { class: 'row-actions' },
      h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `Edit ${r.payee || 'transaction'} on ${r.date}`, on: { click: () => (r.type === 'transfer' ? transferForm({ id: r.id }) : transactionForm({ id: r.id })) }, text: 'Edit', disabled: voided }),
      h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `${voided ? 'Restore' : 'Void'} ${r.payee || 'transaction'} on ${r.date}`, on: { click: () => (voided ? change('tx.unvoid', { id: r.id }, 'Restored.') : voidDialog(r)) }, text: voided ? 'Restore' : 'Void' }),
      h('button', { type: 'button', class: 'tb-btn small', 'aria-pressed': String(r.cleared), 'aria-label': `Cleared: ${r.payee || 'transaction'} on ${r.date}`, title: 'Cleared against a statement', on: { click: () => change('tx.cleared', { id: r.id, value: !r.cleared }, r.cleared ? 'Marked not cleared.' : 'Marked cleared.') }, text: r.cleared ? 'Cleared \u2713' : 'Clear', disabled: voided }));
    return h('tr', { class: `${voided ? 'is-void' : ''}`, dataset: { id: r.id } }, cell(date(r.date, state.locale), 'date'), payee, cell(r.category), cell(r.memo, 'memo'),
      h('td', { class: `num amt${moved ? '' : neg ? ' out' : ' in'}`, title: r.type === 'transfer' && r.rate ? `${rateLine(r.fromCurrency, r.toCurrency, r.rate.rate)}, ${rateFrom(r.rate)}` : undefined, text: amountText + toText }), ...(showBal ? [cell(money(r.balance, r.currency, r.digits, state.locale), 'num bal')] : []), actions);
  }
  async function pick(id) { if (view() !== 'tx') { state.ui.view = 'tx'; state.ui.accountId = id; state.ui.limit = 200; await hooks.refreshRows(); hooks.render(); return; } state.ui.accountId = id; state.ui.limit = 200; await hooks.refreshRows(); fill(); announce(id ? `Showing ${state.books.accounts.find((a) => a.id === id).name}` : 'Showing all accounts'); }
  const fill = () => keepFocus(() => { sideTitle.textContent = currentLedger().name; fillSide(); fillList(); });
  async function undo() { try { const r = await call('history.undoLast'); await hooks.refreshBooks(); await hooks.refreshRows(); hooks.render(); const said = `Undone: ${UNDONE[r.undid] || 'the last change'}.`; announce(said); flash(said); } catch (e) { announce(e.message); flash(e.message); } }
  async function lockNow() { // the app's 'locked' event redraws the screen
    if (!(await forms.confirmAll())) return; // a form left open with something typed asks first
    try { await call('file.lock'); } catch (e) { flash(e.code === 'save_failed' ? 'Not locked: the latest changes are not saved yet.' : e.message); }
  }
  async function copyElsewhere() { // only offered when the file cannot be saved
    try { const r = await call('file.saveCopy'); if (r.saved) { state.info = r.info; hooks.render(); announce('Saved a copy. You are now working in the copy.'); } } catch (e) { flash(e.message); }
  }
  async function change(cmd, args, said) { try { await call(cmd, args); await hooks.refreshBooks(); await hooks.refreshRows(); fill(); announce(said); } catch (e) { flash(e.message); } }
  function flash(msg) { const f = document.getElementById('flash'); if (f) { f.textContent = msg; clearTimeout(f.t); f.t = setTimeout(() => { f.textContent = ''; }, 8000); } }

  const totalBtn = h('button', { type: 'button', class: 'tb-btn small', id: 'show-totals', hidden: true, title: 'Every account in one currency', on: { click: () => totalsDialog(currentLedger().id, () => showTotal(state.ui.accountId === null)) } });
  const editBtn = h('button', { type: 'button', class: 'tb-btn small', id: 'edit-account', hidden: true, on: { click: () => editAccountForm(state.ui.accountId) }, text: 'Edit account' });
  const sideTitle = h('h2', { class: 'side-h', id: 'side-title' }), side = h('nav', { class: 'sidebar', 'aria-label': 'Accounts' }, sideTitle, sideList,
    h('div', { class: 'side-foot' }, btn('Add account', 'add-account', () => accountForm()), btn('Categories', 'open-categories', () => categoriesDialog())));
  const main = h('main', { class: 'page ledger-main', 'aria-label': 'Books' }, view() === 'tx' ? h('div', { class: 'list-head' }, title, editBtn, search, btn('Import a statement', 'import-statement', () => importDialog(), 'tb-btn small'), totalBtn, h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'show-void', checked: state.ui.showVoid, on: { change: async (e) => { state.ui.showVoid = e.target.checked; state.ui.limit = 200; await hooks.refreshRows(); fillList(); } } }), ' Show voided'), ledger.kind === 'business' && payYourself(ledger.id) ? btn('Pay yourself', 'pay-yourself', () => payYourself(ledger.id)?.(), 'tb-btn small') : null, btn('Export to Excel', 'export-excel', () => exportDialog(), 'tb-btn small')) : null, listHost);
  const saveCopy = h('button', { type: 'button', class: 'tb-btn small', id: 'save-copy', hidden: true, on: { click: copyElsewhere }, text: 'Save a copy somewhere else\u2026' });
  const foot = h('footer', { class: 'statusbar tabstrip' }, status, saveCopy, h('span', { id: 'flash', class: 'flash', role: 'status' }), h('span', { class: 'spacer' }), h('span', { class: 'fine', text: 'Records only: not financial advice.' }));
  const node = h('div', { class: 'app' }, bar, h('div', { class: 'body' }, view() === 'split' ? null : side, main), foot);
  node.refresh = () => { fill(); }; node.status = () => { const i = state.info; status.textContent = !i ? '' : i.saveError ? `Not saved: ${i.saveError}` : i.dirty ? 'Saving\u2026' : 'All changes saved'; status.classList.toggle('bad', Boolean(i?.saveError)); saveCopy.hidden = !i?.saveError; };
  node.menu = (cmd) => ({ backup: () => backupBooks(), import: () => { show('tx'); importDialog(); }, add: () => transactionForm({}), transfer: () => transferForm({}), bill: () => billForm(), bills: () => show('bills'), calendar: () => show('calendar'), money: () => show('tx'), split: () => { if (state.books.ledgers.length > 1) show('split'); else flash('Add a second set of books first: the list at the top left.'); }, export: () => exportDialog(), budget: () => show('budget'), graphs: () => show('graphs'), pay: () => show('jobs'), undo, lock: lockNow, 'close-books': async () => { state.ui.closing = true; await lockNow(); if (state.info?.state === 'unlocked') state.ui.closing = false; }, find: () => { show('tx'); document.getElementById('search')?.focus(); }, settings: () => settingsDialog() }[cmd] || (() => {}))();
  fill(); node.status();
  if (state.ui.askSet) { state.ui.askSet = false; if (state.books.ledgers.length > 1) queueMicrotask(() => chooseSet()); }
  return node;
}
