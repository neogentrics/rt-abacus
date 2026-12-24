// Two sets of books side by side: the person's own money on one side, a business on the other.
import { h, clear, call, modal } from './dom.js';
import { money, moneyAbs, date, isNegative } from './format.js';
import { state, hooks } from './state.js';
import { transactionForm, transferForm } from './forms.js';

const sets = () => state.books.ledgers;
const open = (ledgerId) => state.books.accounts.filter((a) => a.ledgerId === ledgerId && !a.closedOn);
export const kindName = (l) => (l.kind === 'business' ? 'Business' : 'Personal');
const saysKind = (l) => l.name.toLowerCase().includes(kindName(l).toLowerCase());

// Which two sets are shown: the ones last picked, else a personal one and a business one.
function pair() {
  const has = (id) => sets().some((l) => l.id === id), chosen = state.ui.split || {};
  const left = has(chosen.left) ? chosen.left : (sets().find((l) => l.kind === 'personal') || sets()[0]).id;
  const right = has(chosen.right) && chosen.right !== left ? chosen.right : (sets().find((l) => l.kind === 'business' && l.id !== left) || sets().find((l) => l.id !== left) || sets()[0]).id;
  return { left, right };
}

// The transfer that pays the owner: out of a business account, into a personal one.
export function payYourself(businessId, personalId) {
  const from = open(businessId)[0], to = open(personalId || sets().find((l) => l.kind === 'personal' && open(l.id).length)?.id)[0];
  return from && to ? () => transferForm({ from: from.id, to: to.id, payee: 'Owner pay' }) : null;
}

async function column(side, ledgerId) {
  const l = sets().find((x) => x.id === ledgerId), accts = open(ledgerId);
  const pick = h('select', { id: `split-${side}`, 'aria-label': `${side === 'left' ? 'Left' : 'Right'} side`, on: { change: (e) => { const now = pair(); state.ui.split = { ...now, [side]: e.target.value, ...(e.target.value === now[side === 'left' ? 'right' : 'left'] ? { [side === 'left' ? 'right' : 'left']: now[side] } : {}) }; hooks.render(); } } },
    ...sets().map((x) => h('option', { value: x.id, text: saysKind(x) ? x.name : `${x.name} (${kindName(x).toLowerCase()})`, selected: x.id === ledgerId })));
  const { rows } = await call('tx.list', { ledgerId, limit: 12 });
  const totals = new Map(); for (const a of accts) totals.set(a.currency, { sum: (totals.get(a.currency)?.sum || 0n) + BigInt(a.balance), digits: a.digits });
  const act = (fn) => async () => { state.ui.ledgerId = ledgerId; state.ui.accountId = null; await hooks.refreshRows(); await fn(); };
  return h('section', { class: 'split-col', id: `split-col-${side}`, 'aria-label': l.name }, pick,
    h('p', { class: 'split-total' }, h('span', { class: 'fine', text: 'In the accounts ' }), ...[...totals].map(([cur, t]) => h('strong', { class: isNegative(String(t.sum)) ? 'neg' : '', text: money(String(t.sum), cur, t.digits, state.locale) }))),
    h('ul', { class: 'split-accounts' }, ...accts.map((a) => h('li', {}, h('span', { text: a.name }), h('span', { class: isNegative(a.balance) ? 'neg' : '', text: money(a.balance, a.currency, a.digits, state.locale) })))),
    accts.length ? null : h('p', { class: 'hint', text: 'No accounts here yet. Open this set and add one.' }),
    h('div', { class: 'split-actions' }, accts.length ? h('button', { type: 'button', class: 'tb-btn small split-add', text: 'Add to this side', on: { click: act(() => transactionForm({})) } }) : null,
      h('button', { type: 'button', class: 'tb-btn small split-open', text: 'Open', 'aria-label': `Open ${l.name}`, on: { click: act(() => { state.ui.view = 'tx'; hooks.render(); }) } })),
    h('table', { class: 'tx' }, h('caption', { class: 'sr-only', text: `Latest in ${l.name}` }), h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Date' }), h('th', { scope: 'col', text: 'Payee' }), h('th', { scope: 'col', class: 'num', text: 'Amount' }))),
      h('tbody', {}, ...rows.map((r) => { const moved = r.type === 'transfer' && !r.across; return h('tr', {}, h('td', { class: 'date', text: date(r.date, state.locale) }), h('td', { class: 'payee', text: r.payee || '(no payee)' }), h('td', { class: `num amt${moved ? '' : isNegative(r.amount) ? ' out' : ' in'}`, text: (moved ? moneyAbs : money)(r.amount, r.currency, r.digits, state.locale) })); }))));
}

let drawing = 0;
export async function splitView(host) {
  const n = ++drawing, { left, right } = pair(); state.ui.split = { left, right };
  const cols = [await column('left', left), await column('right', right)];
  if (n !== drawing || state.ui.view !== 'split') return;
  const kind = (id) => sets().find((l) => l.id === id).kind;
  const biz = [left, right].find((id) => kind(id) === 'business'), mine = [left, right].find((id) => kind(id) === 'personal'), pay = biz && mine ? payYourself(biz, mine) : null;
  clear(host); host.append(h('div', { class: 'split-head' }, h('h2', { class: 'list-title', text: 'Side by side' }), pay ? h('button', { type: 'button', class: 'tb-btn small', id: 'pay-yourself', text: 'Pay yourself', on: { click: pay } }) : null),
    h('div', { class: 'split' }, ...cols), biz ? h('p', { class: 'fine', text: 'Your own record of these books, not tax or financial advice.' }) : null);
}

// Asked after unlocking, when the file holds more than one set.
export async function chooseSet() {
  await modal('Which books?', (dlg, close) => {
    const go = async (fn) => { close(); fn(); await hooks.refreshRows(); hooks.render(); };
    dlg.append(h('div', { class: 'set-list' }, ...sets().map((l) => h('button', { type: 'button', class: 'tb-btn choose-set', dataset: { id: l.id }, autofocus: l.id === state.ui.ledgerId ? 'autofocus' : undefined, on: { click: () => go(() => { state.ui.ledgerId = l.id; state.ui.accountId = null; state.ui.view = 'tx'; }) } }, h('span', { text: l.name }), saysKind(l) ? null : h('span', { class: 'sub', text: kindName(l) })))),
      h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'tb-btn', id: 'choose-both', text: 'Side by side', on: { click: () => go(() => { state.ui.view = 'split'; }) } })));
  }, { guard: false });
}
