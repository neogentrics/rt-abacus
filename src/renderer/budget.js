// The Budget view: a monthly target per category, against what the month really came to.
import { h, clear, call, announce, modal } from './dom.js';
import { money } from './format.js';
import { state } from './state.js';
import { actions } from './forms.js';

const lg = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
const monthName = (m) => new Intl.DateTimeFormat(state.locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
const step = (m, by) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + by, 1)).toISOString().slice(0, 7);

// field() in dom.js gives the control its own id; these keep theirs
const labelled = (label, control) => h('div', { class: 'field' }, h('label', { for: control.id, text: label }), control);

async function targetDialog(v, row, again) {
  await modal(`Monthly target: ${row.name}`, (dlg, close) => {
    const amount = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', id: 'budget-amount', value: row.targetText });
    const error = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
    const form = h('form', { on: { submit: async (e) => { e.preventDefault(); try { await call('budget.set', { ledgerId: lg().id, categoryId: row.id, amountText: amount.value }); close(); await again(); announce('Saved.'); } catch (err) { error.textContent = err.message; } } } },
      labelled(row.kind === 'income' ? `Money expected each month (${v.currency})` : `Most to spend each month (${v.currency})`, amount),
      h('p', { class: 'hint', text: 'Leave it empty to have no target. A target only compares; it never stops you entering anything.' }), error, actions(close));
    dlg.append(form);
  });
}

export async function budgetView(host) {
  state.ui.budgetMonth ??= null;
  const v = await call('budgets.view', { ledgerId: lg().id, ...(state.ui.budgetMonth ? { month: state.ui.budgetMonth } : {}) });
  if (!host.isConnected) return;
  const fm = (x, currency = v.currency, digits = v.digits) => money(x, currency, digits, state.locale);
  const again = () => budgetView(host);
  const go = (month, id) => async () => { state.ui.budgetMonth = month; await again(); document.getElementById(id)?.focus(); };
  const row = (r) => {
    const target = r.target === null ? null : BigInt(r.target), actual = BigInt(r.actual);
    const left = target === null ? null : target - actual, share = target === null ? 0 : Math.max(0, Math.min(100, Number((actual * 100n) / target)));
    // words and a mark carry the meaning; the colour only helps
    let said = '';
    if (target !== null && r.kind === 'expense') said = left < 0n ? `\u25b2 Over by ${fm(String(-left))}` : `${fm(String(left))} left`;
    else if (target !== null) said = left > 0n ? `${fm(String(left))} still to come` : `Reached${left < 0n ? `, ${fm(String(-left))} more` : ''}`;
    const over = r.kind === 'expense' && target !== null && left < 0n;
    return h('tr', { dataset: { id: r.id }, class: over ? 'over' : '' },
      h('th', { scope: 'row', class: r.parentId ? 'sub-cat' : '', text: r.name }),
      h('td', { class: 'num', text: fm(r.actual) }), h('td', { class: 'num', text: target === null ? '' : fm(r.target) }),
      h('td', { class: 'bar-cell' }, target === null ? null : h('progress', { max: '100', value: String(share), 'aria-hidden': 'true', class: over ? 'over' : '' }), h('span', { class: 'said', text: said })),
      h('td', { class: 'row-actions' }, h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `${target === null ? 'Set' : 'Change'} the target for ${r.name}`, on: { click: () => targetDialog(v, r, again) }, text: target === null ? 'Set target' : 'Change' })));
  };
  const table = (kind, caption, spent) => {
    const rows = v.rows.filter((r) => r.kind === kind); if (!rows.length) return null;
    return h('div', { class: 'table-wrap' }, h('table', { class: 'tx budget', id: `budget-${kind}` }, h('caption', { class: 'cap', text: caption }),
      h('thead', {}, h('tr', {}, ...['Category', spent, 'Target', 'How it stands', ''].map((t, i) => h('th', { scope: 'col', class: i === 1 || i === 2 ? 'num' : '', text: t })))), h('tbody', {}, ...rows.map(row))));
  };
  const nav = h('div', { class: 'list-head' }, h('h2', { class: 'list-title', id: 'budget-title', text: `Budget, ${monthName(v.month)}` }),
    h('button', { type: 'button', class: 'tb-btn small', id: 'budget-prev', on: { click: go(step(v.month, -1), 'budget-prev') }, text: 'Month before' }),
    h('button', { type: 'button', class: 'tb-btn small', id: 'budget-next', on: { click: go(step(v.month, 1), 'budget-next') }, text: 'Month after' }));
  clear(host).append(nav,
    v.total.count ? h('p', { id: 'budget-total', text: `Categories with a target: ${fm(v.total.actual)} spent of ${fm(v.total.target)}.` }) : h('p', { class: 'hint', text: 'Press Set target beside a category to say how much it may take each month.' }),
    table('expense', 'Spending', 'Spent') ?? h('p', { class: 'empty', text: 'No spending categories yet. Add them with Categories, on the left.' }),
    table('income', 'Income', 'Came in') ?? '',
    v.uncategorized !== '0' ? h('p', { class: 'hint', text: `${fm(v.uncategorized)} was spent with no category, so it is under no target.` }) : '',
    ...v.other.map((o) => h('p', { class: 'hint', text: `${fm(o.spent, o.currency, o.digits)} was also spent from ${o.currency} accounts. It is not counted against these targets.` })));
}
