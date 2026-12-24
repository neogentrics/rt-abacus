// Bills and subscriptions: what is coming up, a month calendar, the funds-ready warnings, and the forms for them.
import { h, clear, call, field, modal, announce, confirmBox } from './dom.js';
import { money, date, monthName, dayWithMonth } from './format.js';
import { state, hooks } from './state.js';
import { categorySelect, actions, transactionForm } from './forms.js';
import { payItemDialog } from './jobs.js';

const lg = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
const fmt = (x, key = 'amount') => money(x[key], x.currency, x.digits, state.locale);
const day = (iso) => date(iso, state.locale);
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const weekdayName = (iso, form = 'long') => utc(iso).toLocaleDateString(state.locale, { weekday: form, timeZone: 'UTC' });
const isMonthEnd = (iso) => addDays(iso, 1).slice(5, 7) !== iso.slice(5, 7);
const ordinal = (n) => (n === 'last' ? 'last day' : `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`);
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const KIND = { bill: 'Bill', subscription: 'Subscription' };

/** A repeat rule in words. */
export function repeatWords(r) {
  const n = r.every || 1;
  if (r.type === 'weekly') return n === 1 ? `Every ${weekdayName(r.start)}` : n === 2 ? `Every other ${weekdayName(r.start)}` : `Every ${n} weeks on ${weekdayName(r.start)}`;
  if (r.type === 'monthly') return `${n === 1 ? 'Every month' : `Every ${n} months`} on the ${ordinal(r.day)}`;
  if (r.type === 'semimonthly') return `Twice a month: the ${ordinal(r.days[0])} and the ${ordinal(r.days[1])}`;
  if (r.type === 'yearly') return `${n === 1 ? 'Every year' : `Every ${n} years`} on ${monthName(r.month, state.locale)} ${r.day === 'last' ? '(last day)' : r.day}`;
  return `The ${r.n === -1 ? 'last' : ordinal(r.n)} ${WEEK[r.weekday]} of ${n === 1 ? 'every month' : `every ${n} months`}`;
}

const redraw = async (said) => { await hooks.refreshBooks(); await hooks.refreshRows(); hooks.render(); if (said) announce(said); };
const tell = (title, message) => modal(title, (dlg, close) => dlg.append(h('p', { role: 'alert', text: message }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'OK' }))));
const run = async (cmd, args, said) => { try { await call(cmd, args); await redraw(said); return true; } catch (e) { await tell('That did not work', e.message); return false; } };
const small = (text, label, fn, extra = {}) => h('button', { type: 'button', class: 'tb-btn small', 'aria-label': label, on: { click: fn }, text, ...extra });
const statusWords = (i) => (i.status === 'paid' ? `Paid ${day(i.paidDate)}` : i.status === 'skipped' ? 'Skipped' : i.overdue ? 'Overdue' : 'Due');

// ---------- what you can do with one date of one bill ----------
function dueActions(i) {
  const what = `${i.name} on ${i.date}`;
  if (i.status === 'paid') return [small('Undo payment', `Undo the payment of ${what}`, async () => { if (await confirmBox('Undo this payment?', `The payment of ${fmt(i)} for ${i.name} will be voided, and the bill shows as due again.`, 'Undo the payment', 'Keep it')) await run('due.unpay', { billId: i.billId, on: i.on }, 'Payment undone.'); })];
  if (i.status === 'skipped') return [small('Do not skip', `Do not skip ${what}`, () => run('due.change', { billId: i.billId, on: i.on, reset: true }, 'Back on the list.'))];
  return [small('Mark paid', `Mark paid: ${what}`, () => payDialog(i)), small('Change', `Change only ${what}`, () => changeDialog(i)), small('Skip', `Skip ${what}`, () => run('due.change', { billId: i.billId, on: i.on, skip: true }, 'Skipped. The next ones are unchanged.'))];
}
function payDialog(i) {
  return modal(`Mark ${i.name} paid`, (dlg, close) => {
    const when = field('Paid on', h('input', { type: 'date', value: i.date <= state.books.today ? i.date : state.books.today })), amount = field(`Amount paid (${i.currency})`, h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: '' , placeholder: fmt(i) }), { hint: `Leave empty for ${fmt(i)}.` }), err = h('p', { class: 'field-error form-error', role: 'alert' });
    dlg.append(h('p', { text: `This adds a ${fmt(i)} payment from ${i.accountName} to your transactions.` }), h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = '';
      try { const args = { billId: i.billId, on: i.on, date: when.control.value }; if (amount.control.value.trim()) args.amountText = amount.control.value; await call('due.pay', args); close(true); await redraw('Marked paid.'); } catch (ex) { err.textContent = ex.message; } } } }, when, amount, err, actions(close, 'Mark paid')));
  });
}
function changeDialog(i) {
  return modal(`Change one date of ${i.name}`, (dlg, close) => {
    const when = field('Due on', h('input', { type: 'date', value: i.date })), amount = field(`Amount this time (${i.currency})`, h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: fmt(i) }), { hint: 'Leave empty to keep the amount.' }), err = h('p', { class: 'field-error form-error', role: 'alert' });
    dlg.append(h('p', { text: 'Only this one changes. The others stay as they are.' }), h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = '';
      try { const args = { billId: i.billId, on: i.on }; if (when.control.value !== i.date) args.date = when.control.value; if (amount.control.value.trim()) args.amountText = amount.control.value; await call('due.change', args); close(true); await redraw('Changed this one.'); } catch (ex) { err.textContent = ex.message; } } } }, when, amount, err,
      actions(close, 'Save', i.changed ? [h('button', { type: 'button', class: 'tb-btn', on: { click: async () => { close(); await run('due.change', { billId: i.billId, on: i.on, reset: true }, 'Back to normal.'); } }, text: 'Put back to normal' })] : [])));
  });
}

// ---------- adding and editing a bill ----------
const REPEATS = [['weekly', 'Every week'], ['fortnightly', 'Every two weeks'], ['monthly', 'Every month'], ['twice', 'Twice a month'], ['weekday', 'Every month, on the same weekday'], ['quarterly', 'Every 3 months'], ['halfyearly', 'Every 6 months'], ['yearly', 'Every year']];
export async function billForm({ id, date: startOn } = {}) {
  const ex = id ? await call('bill.get', { id }) : null, ledger = lg(), accts = state.books.accounts.filter((a) => a.ledgerId === ledger.id && !a.closedOn);
  if (!accts.length) { await tell('Add an account first', 'A bill is paid from an account. Add one with the Add account button on the left.'); return; }
  const custom = ex && !ex.choices; // a repeat this form cannot show is left as it is unless a new one is chosen
  const name = field('Name', h('input', { type: 'text', maxlength: '100', autocomplete: 'off', value: ex?.name || '', placeholder: 'Rent' }));
  const kind = field('Kind', h('select', {}, h('option', { value: 'bill', text: 'Bill' }), h('option', { value: 'subscription', text: 'Subscription' }))); kind.control.value = ex?.kind || 'bill';
  const amount = field('Amount', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: ex?.amountText || '' }));
  const acct = field('Paid from', h('select', {}, ...accts.map((a) => h('option', { value: a.id, text: `${a.name} (${a.currency})` })))); acct.control.value = ex?.accountId || (accts.some((a) => a.id === state.ui.accountId) ? state.ui.accountId : accts[0].id);
  const cat = field('Category', categorySelect(ledger.id, { value: ex?.categoryId || '' }));
  const repeat = field('How often', h('select', {}, ...(custom ? [h('option', { value: '', text: 'As it is now' })] : []), ...REPEATS.map(([v, l]) => h('option', { value: v, text: l })))); repeat.control.value = custom ? '' : ex?.choices.repeat || 'monthly';
  const first = field(ex ? 'Next due date' : 'First due date', h('input', { type: 'date', value: ex?.choices?.firstDate || startOn || state.books.today }), { hint: ex ? 'Changing how often or this date starts the repeat again from this date.' : 'Choose the next time it is due.' });
  if (ex) { const upcoming = (await call('bills.view', { ledgerId: ledger.id })).bills.find((b) => b.id === ex.id)?.next; if (upcoming && !custom) first.control.value = upcoming.on; }
  const was = { repeat: repeat.control.value, first: first.control.value };
  const second = field('Second day of the month', h('select', {}, ...Array.from({ length: 31 }, (_, i) => h('option', { value: String(i + 1), text: ordinal(i + 1) })), h('option', { value: 'last', text: 'last day' }))); second.control.value = String(ex?.choices?.secondDay || 'last');
  const lastDay = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ex ? ex.choices?.lastDay : false }), ' Always on the last day of the month');
  const lastWas = lastDay.querySelector('input').checked, secondWas = second.control.value;
  const sync = () => { const r = repeat.control.value; second.hidden = r !== 'twice'; lastDay.hidden = !(['monthly', 'twice', 'quarterly', 'halfyearly', 'yearly'].includes(r) && first.control.value && isMonthEnd(first.control.value)); };
  repeat.control.addEventListener('change', sync); first.control.addEventListener('change', sync); sync();
  const weekend = field('If it falls on a weekend or holiday', h('select', {}, h('option', { value: 'none', text: 'Keep the date' }), h('option', { value: 'before', text: 'Pay the working day before' }), h('option', { value: 'after', text: 'Pay the working day after' }))); weekend.control.value = ex?.weekend || 'none';
  const before = field('Have the money ready this many days before', h('input', { type: 'number', min: '0', max: '60', step: '1', value: String(ex?.daysBefore ?? 3) }));
  const payee = field('Payee (optional)', h('input', { type: 'text', maxlength: '200', autocomplete: 'off', value: ex?.payee || '' }));
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
  await modal(ex ? 'Edit bill' : 'Add a bill', (dlg, close) => {
    const form = h('form', { novalidate: true, class: 'tx-form', on: { submit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const args = { name: name.control.value.trim(), payee: payee.control.value.trim(), kind: kind.control.value, accountId: acct.control.value, amountText: amount.control.value, categoryId: cat.control.value || null, weekend: weekend.control.value, daysBefore: Number(before.control.value || 0) };
      const r = repeat.control.value, lastOn = !lastDay.hidden && lastDay.querySelector('input').checked;
      const ruleChanged = !ex || (r !== '' && (r !== was.repeat || first.control.value !== was.first || lastOn !== lastWas || (r === 'twice' && second.control.value !== secondWas)));
      if (ruleChanged) Object.assign(args, { repeat: r, firstDate: first.control.value, lastDay: lastOn, ...(r === 'twice' ? { secondDay: second.control.value === 'last' ? 'last' : Number(second.control.value) } : {}) });
      try { if (ex) await call('bill.edit', { id: ex.id, ...args }); else await call('bill.add', { ledgerId: ledger.id, ...args }); close(true); await redraw(ex ? 'Saved.' : 'Bill added.'); } catch (x) { err.textContent = x.message; }
    } } }, name, kind, amount, acct, cat, repeat, first, second, lastDay, weekend, before, payee, err, actions(close));
    dlg.append(form);
  }, { wide: true });
}

async function removeBill(b) {
  if (b.paidCount) { if (await confirmBox(`Stop ${b.name}?`, 'It has payments on record, so it is not deleted. It stops falling due after today, and you can start it again.', 'Stop it', 'Cancel')) await run('bill.end', { id: b.id, on: state.books.today }, 'Stopped.'); return; }
  if (await confirmBox(`Delete ${b.name}?`, 'It has no payments, so nothing else is affected.', 'Delete', 'Cancel')) await run('bill.remove', { id: b.id }, 'Deleted.');
}

function holidaysDialog(list) {
  return modal('Holidays', (dlg, close) => {
    const host = h('ul', { class: 'holiday-list' }), err = h('p', { class: 'field-error form-error', role: 'alert' });
    const when = field('Date', h('input', { type: 'date' })), name = field('Name (optional)', h('input', { type: 'text', maxlength: '100', autocomplete: 'off' }));
    let items = list;
    const draw = () => { clear(host); for (const x of items) host.append(h('li', {}, h('span', { text: `${day(x.date)}${x.name ? `: ${x.name}` : ''}` }), small('Remove', `Remove the holiday on ${x.date}`, async () => { await call('holiday.remove', { id: x.id }); items = items.filter((y) => y.id !== x.id); draw(); }))); if (!items.length) host.append(h('li', { class: 'hint', text: 'None listed.' })); };
    const set = state.books.holidaySets?.includes(lg().currency);
    const usual = set ? h('button', { type: 'button', class: 'tb-btn', id: 'holiday-usual', text: 'Add the usual bank holidays', on: { click: async () => { err.textContent = ''; try { const r = await call('holiday.addUsual', { ledgerId: lg().id }); items = (await call('bills.view', { ledgerId: lg().id })).holidays; draw(); announce(r.added ? `${r.added} holidays added.` : 'They are all listed already.'); } catch (x) { err.textContent = x.message; } } } }) : null;
    dlg.append(h('p', { text: 'Days when banks are closed. A bill set to pay before or after a weekend moves for these too.' }), usual, host, h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = '';
      try { const r = await call('holiday.add', { date: when.control.value, name: name.control.value.trim() }); items = [...items, { id: r.id, date: when.control.value, name: name.control.value.trim() }].sort((a, b) => a.date.localeCompare(b.date)); when.control.value = ''; name.control.value = ''; draw(); announce('Holiday added.'); } catch (x) { err.textContent = x.message; } } } },
      when, name, err, h('div', { class: 'dialog-actions' }, h('button', { type: 'submit', class: 'tb-btn', id: 'holiday-add', text: 'Add holiday' }), h('button', { type: 'button', class: 'big-btn', id: 'holidays-done', on: { click: () => close() }, text: 'Done' }))));
    draw();
  }).then(() => redraw());
}

// ---------- the bills list ----------
export async function billsView(host) {
  const v = await call('bills.view', { ledgerId: lg().id });
  const table = (caption, head, rows, id) => h('div', { class: 'table-wrap' }, h('table', { class: 'tx', id }, h('caption', { class: 'sr-only', text: caption }), h('thead', {}, h('tr', {}, ...head.map((t) => h('th', { scope: 'col', class: t === 'Amount' || t === 'Per month' || t === 'A year' ? 'num' : '', text: t })))), h('tbody', {}, ...rows)));
  const head = h('div', { class: 'list-head' }, h('h2', { id: 'list-title', class: 'list-title', text: 'Bills and subscriptions' }), h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'tb-btn tb-primary', id: 'add-bill', on: { click: () => billForm() }, text: 'Add a bill' }), h('button', { type: 'button', class: 'tb-btn', id: 'holidays', on: { click: () => holidaysDialog(v.holidays) }, text: 'Holidays' }));
  const parts = [head];
  if (!v.bills.length) { parts.push(h('p', { class: 'empty', text: 'No bills yet. Add rent, power, phone and subscriptions, and they show here before they are due.' })); clear(host).append(...parts); return; }
  if (v.warnings.length) parts.push(h('section', { class: 'warnings', id: 'warnings', 'aria-label': 'Money that will not be there' }, h('h3', { text: 'Not enough money' }), h('ul', {}, ...v.warnings.map((w) => h('li', { class: w.active ? 'now' : '' }, h('strong', { text: `${w.name}, ${day(w.date)}: ` }), BigInt(w.shortBy) >= BigInt(w.amount) ? `${w.accountName} will have nothing left for this ${fmt(w)} after the bills before it.` : `${w.accountName} will be ${fmt(w, 'shortBy')} short of ${fmt(w)}.`, w.active ? h('span', { class: 'tag void', text: w.overdue ? 'Overdue' : 'Act now' }) : h('span', { class: 'sub', text: ` Ready by ${day(w.readyBy)}.` }))))));
  const due = v.upcoming.map((i) => h('tr', { class: `due-${i.status}${i.overdue ? ' overdue' : ''}`, dataset: { bill: i.billId, on: i.on } }, h('td', { class: 'date', text: day(i.date) }), h('td', { class: 'payee' }, h('span', { text: i.name }), i.changed && i.status !== 'skipped' ? h('span', { class: 'tag', text: 'changed' }) : null), h('td', { text: i.accountName }), h('td', { class: 'num amt', text: fmt(i) }), h('td', { class: 'state', text: statusWords(i) }), h('td', { class: 'row-actions' }, ...dueActions(i))));
  parts.push(h('h3', { text: 'Coming up' }), due.length ? table('Bills due in the next 60 days', ['Date', 'Bill', 'Paid from', 'Amount', 'State', ''], due, 'due-table') : h('p', { class: 'empty', text: 'Nothing is due in the next 60 days.' }));
  const all = v.bills.map((b) => h('tr', { class: b.endedOn ? 'ended' : '', dataset: { id: b.id } }, h('td', { class: 'payee' }, h('span', { text: b.name }), h('span', { class: 'sub', text: `${KIND[b.kind]} from ${b.accountName}` })), h('td', { text: repeatWords(b.rule) }), h('td', { class: 'num amt', text: fmt(b) }),
    h('td', { class: 'date', text: b.next ? day(b.next.date) : b.endedOn ? `Stopped ${day(b.endedOn)}` : '' }), h('td', { class: 'row-actions' }, small('Edit', `Edit ${b.name}`, () => billForm({ id: b.id })), b.endedOn ? small('Start again', `Start ${b.name} again`, () => run('bill.end', { id: b.id, on: null }, 'Running again.')) : small(b.paidCount ? 'Stop' : 'Delete', `${b.paidCount ? 'Stop' : 'Delete'} ${b.name}`, () => removeBill(b)))));
  parts.push(h('h3', { text: 'All bills' }), table('All bills and subscriptions', ['Bill', 'Repeats', 'Amount', 'Next', ''], all, 'bill-table'));
  if (v.setAside.totals.length) {
    parts.push(h('h3', { text: 'Set aside' }), ...v.setAside.totals.map((t) => h('p', { class: 'set-aside', text: `Putting ${money(t.perMonth, t.currency, t.digits, state.locale)} aside each month covers the next 12 months of bills (${money(t.yearly, t.currency, t.digits, state.locale)}).` })));
    if (v.setAside.rare.length) parts.push(table('Bills that come rarely, as a monthly amount', ['Bill', 'Times a year', 'A year', 'Per month'], v.setAside.rare.map((r) => h('tr', {}, h('td', { text: r.name }), h('td', { text: String(r.times) }), h('td', { class: 'num', text: money(r.yearly, r.currency, r.digits, state.locale) }), h('td', { class: 'num', text: money(r.perMonth, r.currency, r.digits, state.locale) }))), 'aside-table'));
  }
  clear(host).append(...parts);
}

// ---------- the month calendar ----------
export async function calendarView(host) {
  const today = state.books.today, month = state.ui.month || today.slice(0, 7);
  const firstDay = `${month}-01`, weekStart = (() => { try { const l = new Intl.Locale(state.locale); return (l.weekInfo || l.getWeekInfo()).firstDay % 7; } catch { return 0; } })();
  const lead = (utc(firstDay).getUTCDay() - weekStart + 7) % 7, from = addDays(firstDay, -lead), nextMonth = addDays(firstDay, 31).slice(0, 7), lastDay = addDays(`${nextMonth}-01`, -1);
  const to = addDays(from, Math.ceil((lead + Number(lastDay.slice(8))) / 7) * 7 - 1);
  const v = await call('bills.range', { ledgerId: lg().id, from, to });
  const go = async (m) => { state.ui.month = m; await calendarView(host); host.querySelector('#cal-title')?.focus(); };
  const head = h('div', { class: 'list-head' }, h('h2', { id: 'cal-title', class: 'list-title', tabindex: '-1', text: `${monthName(Number(month.slice(5)), state.locale)} ${month.slice(0, 4)}` }), h('span', { class: 'spacer' }),
    small('Earlier', 'The month before', () => go(addDays(firstDay, -1).slice(0, 7)), { id: 'cal-prev' }), small('Today', 'This month', () => go(today.slice(0, 7)), { id: 'cal-today' }), small('Later', 'The month after', () => go(nextMonth), { id: 'cal-next' }));
  const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const cell = (d) => {
    const holiday = v.holidays.find((x) => x.date === d), items = v.items.filter((i) => i.date === d), pay = v.pay.filter((p) => p.date === d);
    return h('td', { class: `${d.slice(0, 7) === month ? '' : 'other'}${d === today ? ' today' : ''}`, dataset: { day: d }, on: { click: (e) => { if (e.target.tagName === 'TD') dayDialog(d); } } }, h('button', { type: 'button', class: 'n day-num', 'aria-label': `Add on ${day(d)}`, title: 'Add on this day', on: { click: () => dayDialog(d) }, text: d.slice(0, 7) === month ? String(Number(d.slice(8))) : dayWithMonth(d, state.locale) }), holiday ? h('span', { class: 'sub', text: holiday.name || 'Holiday' }) : null,
      ...pay.map((p) => { const words = p.status === 'received' ? 'Pay arrived' : p.late ? 'Pay is late' : 'Pay expected'; return h('button', { type: 'button', class: `cal-item cal-pay${p.late ? ' overdue' : ''}`, 'aria-label': `${words}: ${p.name}, ${fmt(p)}`, on: { click: () => payItemDialog(p) } }, h('span', { text: `+ ${p.name}` }), h('span', { class: 'a', text: fmt(p) })); }),
      ...items.map((i) => h('button', { type: 'button', class: `cal-item due-${i.status}${i.overdue ? ' overdue' : ''}`, 'aria-label': `${i.name}, ${fmt(i)}, ${statusWords(i)}`, on: { click: () => itemDialog(i) } }, h('span', { text: i.status === 'skipped' ? `${i.name} (skipped)` : i.status === 'paid' ? `${i.name} (paid)` : i.name }), h('span', { class: 'a', text: fmt(i) }))));
  };
  const rows = []; for (let i = 0; i < days.length; i += 7) rows.push(h('tr', {}, ...days.slice(i, i + 7).map(cell)));
  clear(host).append(head, h('table', { class: 'calendar', id: 'calendar' }, h('caption', { class: 'sr-only', text: 'Pay and bills by day' }), h('thead', {}, h('tr', {}, ...days.slice(0, 7).map((d) => h('th', { scope: 'col', text: weekdayName(d, 'short') })))), h('tbody', {}, ...rows)));
}
function dayDialog(d) {
  return modal(day(d), (dlg, close) => dlg.append(h('div', { class: 'dialog-actions' },
    h('button', { type: 'button', class: 'tb-btn', id: 'day-bill', text: 'Add a bill due this day', on: { click: () => { close(); billForm({ date: d }); } } }),
    h('button', { type: 'button', class: 'tb-btn', id: 'day-tx', text: 'Add a transaction on this day', on: { click: () => { close(); transactionForm({ date: d }); } } }),
    h('button', { type: 'button', class: 'big-btn', id: 'day-close', text: 'Close', on: { click: () => close() } }))), { guard: false });
}
function itemDialog(i) {
  return modal(`${i.name}, ${day(i.date)}`, (dlg, close) => {
    const row = h('div', { class: 'dialog-actions' }, ...dueActions(i), h('button', { type: 'button', class: 'big-btn', id: 'item-close', on: { click: () => close() }, text: 'Close' }));
    row.addEventListener('click', (e) => { if (e.target.id !== 'item-close' && e.target.tagName === 'BUTTON') close(); }, true); // the action opens its own dialog, or redraws
    dlg.append(h('p', { text: `${fmt(i)} from ${i.accountName}. ${statusWords(i)}.` }), row);
  });
}
