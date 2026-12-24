// The forms: a transaction (with parts), a transfer, an account, the categories, a void, and another set of books.
import { h, clear, call, field, modal, announce, confirmBox } from './dom.js';
import { money, currencyName, monthName, date } from './format.js';
import { shortRate, rateFrom, rateLine, currencyOptions, credits } from './rates.js';
import { state, hooks } from './state.js';

const books = () => state.books;
const ledger = () => books().ledgers.find((l) => l.id === state.ui.ledgerId) || books().ledgers[0];
const accountsOf = (ledgerId, { open = true } = {}) => books().accounts.filter((a) => a.ledgerId === ledgerId && (!open || !a.closedOn));
const refresh = async (said) => { await hooks.refreshBooks(); await hooks.refreshRows(); hooks.render(); if (said) announce(said); };
export const actions = (close, saveText = 'Save', extra = []) => h('div', { class: 'dialog-actions' }, ...extra, h('button', { type: 'button', class: 'tb-btn', on: { click: () => close(undefined) }, text: 'Cancel' }), h('button', { type: 'submit', class: 'big-btn', id: 'form-save', text: saveText }));

// Categories as a select: income and expenses in groups, a child shown under its parent.
export function categorySelect(ledgerId, { value = '', blank = 'Uncategorized' } = {}) {
  const cats = books().categories.filter((c) => c.ledgerId === ledgerId && (!c.archived || c.id === value)), sel = h('select', {}, h('option', { value: '', text: blank }));
  for (const [kind, label] of [['expense', 'Spending'], ['income', 'Income']]) {
    const g = h('optgroup', { label }); const tops = cats.filter((c) => c.kind === kind && !c.parentId).sort((a, b) => a.name.localeCompare(b.name));
    for (const t of tops) { g.append(h('option', { value: t.id, text: t.name })); for (const k of cats.filter((c) => c.parentId === t.id).sort((a, b) => a.name.localeCompare(b.name))) g.append(h('option', { value: k.id, text: `\u00a0\u00a0\u00a0${k.name}` })); }
    if (g.children.length) sel.append(g);
  }
  sel.value = value || ''; return sel;
}
const seg = (name, options, value, onChange) => {
  const wrap = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': name }); const buttons = options.map(([v, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(v === value), class: v === value ? 'active' : '', dataset: { value: v }, on: { click: () => { wrap.value = v; buttons.forEach((b) => { const on = b.dataset.value === v; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); }); onChange?.(v); } }, text: label }));
  wrap.value = value; wrap.append(...buttons); return wrap;
};
const today = () => books().today;

// ---------- a transaction ----------
export async function transactionForm({ id, date: startOn } = {}) {
  let ex = null; if (id) ex = await call('tx.get', { id });
  const lg = ledger(), accts = accountsOf(lg.id, { open: true });
  if (!accts.length) { await modal('Add an account first', (dlg, close) => dlg.append(h('p', { text: 'A transaction belongs to an account. Add one with the Add account button on the left.' }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'OK' })))); return; }
  const acct = field('Account', h('select', {}, ...accts.map((a) => h('option', { value: a.id, text: `${a.name} (${a.currency})` }))), {}); acct.control.value = ex?.accountId || state.ui.accountId || accts[0].id;
  const when = field('Date', h('input', { type: 'date', value: ex?.date || startOn || today(), required: true }));
  let direction = ex?.direction || 'out'; const dir = seg('Money out or in', [['out', 'Money out'], ['in', 'Money in']], direction, (v) => { direction = v; });
  const amount = field('Amount', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: ex && ex.splits.length === 1 ? ex.amountText : '' }), { hint: 'Type it without a sign: choose Money out or Money in above.' });
  const payee = field('Payee', h('input', { type: 'text', maxlength: '200', autocomplete: 'off', value: ex?.payee || '' }));
  const cat = field('Category', categorySelect(lg.id, { value: ex?.splits?.length === 1 ? ex.splits[0].categoryId || '' : '' }));
  const memo = field('Memo', h('textarea', { rows: '2', maxlength: '2000', value: ex?.memo || '' }));
  const cleared = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: ex?.cleared }), ' Cleared against a statement');
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
  // parts
  let split = ex ? ex.splits.length > 1 : false; const partsHost = h('div', { class: 'parts', hidden: !split }), parts = [];
  const addPart = (p = {}) => { const row = { cat: categorySelect(lg.id, { value: p.categoryId || '' }), amt: h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: p.amountText || '', 'aria-label': 'Amount of this part' }) }; row.node = h('div', { class: 'part' }, row.cat, row.amt, h('button', { type: 'button', class: 'tb-btn small', 'aria-label': 'Remove this part', on: { click: () => { parts.splice(parts.indexOf(row), 1); row.node.remove(); } }, text: 'Remove' })); row.cat.setAttribute('aria-label', 'Category of this part'); parts.push(row); partsHost.insertBefore(row.node, addBtn); };
  const addBtn = h('button', { type: 'button', class: 'tb-btn small', id: 'add-part', on: { click: () => addPart() }, text: 'Add another part' }); partsHost.append(addBtn);
  const splitBox = h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'split-toggle', checked: split, on: { change: (e) => { split = e.target.checked; partsHost.hidden = !split; amount.hidden = split; cat.hidden = split; if (split && !parts.length) { addPart({ categoryId: cat.control.value, amountText: amount.control.value }); addPart(); } } } }), ' Split between categories');
  if (split) ex.splits.forEach((s) => addPart(s)); amount.hidden = split; cat.hidden = split;
  // another currency than the account's: its amount, and the rate of that day
  let foreign = Boolean(ex?.original), typed = false, keep = ex?.original?.rateText || '', asking = 0;
  const accountCcy = () => books().accounts.find((a) => a.id === acct.control.value)?.currency;
  const oc = field('Its currency', h('select', {}, ...currencyOptions(ex?.original?.currency || (accts.find((a) => a.id === acct.control.value)?.currency === 'USD' ? 'EUR' : 'USD'))));
  const oAmount = field('Amount in that currency', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: ex?.original?.amountText || '' }), { hint: 'Without a sign.' });
  const rate = field('Rate', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: keep ? shortRate(keep.replace(',', '.')) : '' }));
  const rateNote = h('p', { class: 'hint', id: 'rate-note', role: 'status' }), rateCredit = h('div', {}); rate.append(rateNote, rateCredit);
  const foreignHost = h('div', { class: 'foreign', hidden: !foreign }, oc, oAmount, rate);
  const amountLabel = () => { amount.querySelector('label').textContent = foreign ? `What the account took (${accountCcy()})` : 'Amount'; amount.querySelector('.hint').textContent = foreign ? 'Leave empty to work it out from the rate.' : 'Type it without a sign: choose Money out or Money in above.'; };
  async function lookUp({ fill }) {
    if (!foreign) return; const from = oc.control.value, to = accountCcy(), n = ++asking;
    rate.querySelector('label').textContent = `Rate (1 ${from} in ${to})`; clear(rateCredit);
    if (from === to) { rateNote.textContent = 'That is the account\u2019s own currency: no rate is needed.'; return; }
    let q = null; try { q = await call('rates.quote', { from, to, date: when.control.value }); } catch { /* no day chosen yet */ }
    if (n !== asking) return;
    if (fill) { rate.control.value = q ? shortRate(q.rate) : ''; typed = false; keep = ''; }
    rateNote.textContent = q ? `${rateFrom({ source: q.source, rateDate: q.rateDate })}${q.stale ? ' (more than a week old)' : ''}: ${rateLine(from, to, q.rate)}. Type another if yours differed.` : 'No saved rate for that day. Type one, or what the account took, or turn on exchange rates in Settings.';
    const c = q?.attribution ? credits([{ id: q.source, text: q.attribution }]) : null; if (c && q.source !== 'manual') rateCredit.append(c);
  }
  rate.control.addEventListener('input', () => { typed = true; });
  oc.control.addEventListener('change', () => lookUp({ fill: true })); when.control.addEventListener('change', () => lookUp({ fill: true })); acct.control.addEventListener('change', () => { amountLabel(); lookUp({ fill: true }); });
  const foreignBox = h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'foreign-toggle', checked: foreign, on: { change: (e) => { foreign = e.target.checked; foreignHost.hidden = !foreign; amountLabel(); lookUp({ fill: true }); } } }), ' Paid or earned in another currency');
  amountLabel(); lookUp({ fill: false });
  // a rule of the person's own fills the category in, only where none has been chosen
  payee.control.addEventListener('change', () => {
    if (cat.control.value) return;
    const words = payee.control.value.toLowerCase(), kinds = new Map(books().categories.filter((c) => !c.archived).map((c) => [c.id, c.kind]));
    const rule = (books().rules || []).filter((r) => r.ledgerId === lg.id && kinds.get(r.categoryId) === (direction === 'in' ? 'income' : 'expense') && words.includes(r.contains.toLowerCase())).sort((a, b) => b.contains.length - a.contains.length)[0];
    if (rule) cat.control.value = rule.categoryId;
  });
  const form = h('form', { novalidate: true, class: 'tx-form', on: { submit: async (e) => {
    e.preventDefault(); err.textContent = ''; amount.setError('');
    const args = { date: when.control.value, payee: payee.control.value.trim(), memo: memo.control.value.trim(), cleared: cleared.querySelector('input').checked, accountId: acct.control.value, direction };
    if (split) args.splits = parts.map((p) => ({ categoryId: p.cat.value || null, amountText: p.amt.value })); else { args.amountText = amount.control.value; args.categoryId = cat.control.value || null; }
    if (foreign) { args.originalCurrency = oc.control.value; args.originalText = oAmount.control.value; const r = typed ? rate.control.value.trim() : keep; if (r) args.rateText = r; } else if (ex?.original) args.originalCurrency = '';
    try { if (ex) await call('tx.edit', { id: ex.id, ...args }); else await call('tx.add', { type: 'entry', ...args }); dlg.close(); dlg.remove(); await refresh(ex ? 'Saved.' : 'Added.'); } catch (ex2) { if (ex2.code === 'bad_amount') { amount.setError(ex2.message); (split ? parts[0]?.amt : amount.control).focus(); } err.textContent = ex2.message; }
  } } });
  const dlg = await new Promise((resolve) => { modal(ex ? 'Edit transaction' : 'Add transaction', (d, close) => { form.append(acct, when, h('div', { class: 'field' }, h('span', { class: 'label', text: 'Direction' }), dir), foreignBox, foreignHost, amount, cat, splitBox, partsHost, payee, memo, cleared, err, actions(close)); d.append(form); resolve(d); }, { wide: true }); });
}

// ---------- a transfer ----------
export async function transferForm({ id, from: fromId, to: toId, payee: words = '' } = {}) {
  let ex = null; if (id) ex = await call('tx.get', { id });
  const accts = books().accounts.filter((a) => !a.closedOn); // a transfer may cross sets of books: that is how a business pays its owner
  if (accts.length < 2) { await modal('Two accounts needed', (dlg, close) => dlg.append(h('p', { text: 'A transfer moves money between two accounts. Add another account first.' }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'OK' })))); return; }
  const lgName = (a) => books().ledgers.find((l) => l.id === a.ledgerId)?.name; const opt = (a) => h('option', { value: a.id, text: `${a.name} (${a.currency}, ${lgName(a)})` });
  const from = field('From', h('select', {}, ...accts.map(opt))), to = field('To', h('select', {}, ...accts.map(opt)));
  from.control.value = ex?.fromAccountId || fromId || state.ui.accountId || accts[0].id; to.control.value = ex?.toAccountId || toId || accts.find((a) => a.id !== from.control.value).id;
  const when = field('Date', h('input', { type: 'date', value: ex?.date || today() }));
  const out = field('Amount taken out', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: ex?.outText || '' }), { hint: 'Without a sign.' });
  const inn = field('Amount that arrived', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: ex?.inText || '' }), { hint: 'Type what actually arrived, or leave it empty to use that day\u2019s rate.' });
  const inNote = h('p', { class: 'hint', id: 'transfer-rate', role: 'status' }); inn.append(inNote); let looking = 0;
  const payee = field('Description', h('input', { type: 'text', maxlength: '200', value: ex?.payee || words })), memo = field('Memo', h('textarea', { rows: '2', maxlength: '2000', value: ex?.memo || '' }));
  const ccy = (sel) => books().accounts.find((a) => a.id === sel.control.value)?.currency;
  const sync = () => { const cross = ccy(from) !== ccy(to); inn.hidden = !cross; out.querySelector('label').textContent = cross ? `Amount taken out (${ccy(from)})` : 'Amount'; if (cross) inn.querySelector('label').textContent = `Amount that arrived (${ccy(to)})`; lookUpRate(); };
  async function lookUpRate() {
    const a = ccy(from), b = ccy(to), n = ++looking; inNote.textContent = ''; if (a === b) return;
    let q = null; try { q = await call('rates.quote', { from: a, to: b, date: when.control.value }); } catch { /* no day chosen yet */ }
    if (n === looking) inNote.textContent = q ? `${rateLine(a, b, q.rate)} (${rateFrom({ source: q.source, rateDate: q.rateDate })}).` : 'No saved rate for that day.';
  }
  when.control.addEventListener('change', lookUpRate);
  from.control.addEventListener('change', sync); to.control.addEventListener('change', sync); sync();
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
  const form = h('form', { novalidate: true, class: 'tx-form', on: { submit: async (e) => { e.preventDefault(); err.textContent = '';
    const args = { date: when.control.value, payee: payee.control.value.trim(), memo: memo.control.value.trim(), fromAccountId: from.control.value, toAccountId: to.control.value, outText: out.control.value, ...(ccy(from) !== ccy(to) ? { inText: inn.control.value } : {}) };
    try { if (ex) await call('tx.edit', { id: ex.id, ...args }); else await call('tx.add', { type: 'transfer', ...args }); dlg.close(); dlg.remove(); await refresh(ex ? 'Saved.' : 'Transfer added.'); } catch (ex2) { err.textContent = ex2.message; }
  } } });
  const dlg = await new Promise((resolve) => { modal(ex ? 'Edit transfer' : 'Transfer between accounts', (d, close) => { form.append(from, to, when, out, inn, payee, memo, err, actions(close)); d.append(form); resolve(d); }); });
}

// ---------- an account ----------
export async function accountForm() {
  const lg = ledger(); const types = [['checking', 'Checking'], ['savings', 'Savings'], ['cash', 'Cash'], ['credit', 'Credit card'], ['loan', 'Loan'], ['other', 'Other']];
  const name = field('Account name', h('input', { type: 'text', maxlength: '100', autocomplete: 'off' })), type = field('Type', h('select', {}, ...types.map(([v, l]) => h('option', { value: v, text: l }))));
  const currency = field('Currency', h('select', {}, ...state.currencies.map((c) => h('option', { value: c, text: `${c}: ${currencyName(c, state.locale)}` }))), { hint: 'One currency for the whole account.' }); currency.control.value = lg.currency;
  const opened = field('Opened on', h('input', { type: 'date', value: today() })), opening = field('Balance at that date', h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off' }), { hint: 'For a credit card or a loan, type what you owe with a minus sign, like -250.00. Leave empty for none.' });
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
  const form = h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; try { const r = await call('account.add', { ledgerId: lg.id, name: name.control.value.trim(), type: type.control.value, currency: currency.control.value, openedOn: opened.control.value, openingText: opening.control.value }); state.ui.accountId = r.id; dlg.close(); dlg.remove(); await refresh('Account added.'); } catch (ex) { err.textContent = ex.message; } } } });
  const dlg = await new Promise((resolve) => { modal(`Add an account to ${lg.name}`, (d, close) => { form.append(name, type, currency, opened, opening, err, actions(close, 'Add account')); d.append(form); resolve(d); }); });
}

// ---------- correcting, closing and deleting an account ----------
export async function editAccountForm(id) {
  const a = books().accounts.find((x) => x.id === id); if (!a) return;
  const types = [['checking', 'Checking'], ['savings', 'Savings'], ['cash', 'Cash'], ['credit', 'Credit card'], ['loan', 'Loan'], ['other', 'Other']];
  const first = (await call('tx.list', { accountId: id, from: a.openedOn, to: a.openedOn })).rows.find((r) => r.category === 'Opening balance');
  const d = first ? await call('tx.get', { id: first.id }) : null, was = d ? `${d.direction === 'out' ? '-' : ''}${d.amountText}` : '';
  const name = field('Account name', h('input', { type: 'text', maxlength: '100', autocomplete: 'off', value: a.name })), type = field('Type', h('select', {}, ...types.map(([v, l]) => h('option', { value: v, text: l })))); type.control.value = a.type;
  const locked = a.inUse || a.hasOpening;
  const currency = field('Currency', h('select', {}, ...state.currencies.map((c) => h('option', { value: c, text: `${c}: ${currencyName(c, state.locale)}` }))), { hint: locked ? 'It cannot change once the account holds a balance or transactions.' : 'One currency for the whole account.' }); currency.control.value = a.currency; currency.control.disabled = locked;
  const opening = field(`Balance when opened, ${date(a.openedOn, state.locale)}`, h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: was }), { hint: 'For money owed, use a minus sign.' });
  const err = h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
  await modal(`Edit ${a.name}`, (dlg, close) => {
    const act = async (cmd, args, said) => { err.textContent = ''; try { await call(cmd, args); close(); await refresh(said); } catch (ex) { err.textContent = ex.message; } };
    const shut = h('button', { type: 'button', class: 'tb-btn', id: 'account-close', text: a.closedOn ? 'Reopen account' : 'Close account', on: { click: async () => { if (a.closedOn) return act('account.reopen', { id }, 'Reopened.'); if (await confirmBox(`Close ${a.name}?`, 'It stays in the books with its history, and takes no new transactions. You can reopen it.', 'Close it', 'Keep it open')) await act('account.close', { id, on: books().today }, 'Account closed.'); } } });
    const del = a.inUse ? null : h('button', { type: 'button', class: 'tb-btn', id: 'account-delete', text: 'Delete account', on: { click: async () => { if (await confirmBox(`Delete ${a.name}?`, 'It has no transactions, bills or job. Its opening balance goes with it.', 'Delete', 'Keep it')) { state.ui.accountId = null; await act('account.remove', { id }, 'Account deleted.'); } } } });
    dlg.append(h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = '';
      try { const args = { id, name: name.control.value.trim(), type: type.control.value, currency: currency.control.value }; if (opening.control.value.trim() !== was) args.openingText = opening.control.value; await call('account.update', args); close(true); await refresh('Saved.'); } catch (ex) { err.textContent = ex.message; } } } }, name, type, currency, opening, err, actions(close)),
      h('section', {}, h('div', { class: 'actions' }, shut, del), a.inUse ? h('p', { class: 'fine', text: 'It has transactions, bills or a job, so it can be closed but not deleted.' }) : null));
  });
}

function renameCategory(c, lg) {
  const name = field('Name', h('input', { type: 'text', maxlength: '100', autocomplete: 'off', value: c.name })), hasChildren = books().categories.some((x) => x.parentId === c.id);
  const parent = field('Inside', h('select', {}, h('option', { value: '', text: 'Nothing: a main category' }), ...books().categories.filter((x) => x.ledgerId === lg.id && x.kind === c.kind && !x.parentId && x.id !== c.id).map((x) => h('option', { value: x.id, text: x.name })))); parent.control.value = c.parentId || ''; parent.hidden = hasChildren;
  const err = h('p', { class: 'field-error form-error', role: 'alert' });
  return modal(`Rename or move ${c.name}`, (dlg, close) => dlg.append(h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = '';
    try { await call('category.update', { id: c.id, name: name.control.value.trim(), parentId: parent.control.value || undefined }); close(true); } catch (ex) { err.textContent = ex.message; } } } }, name, parent, err, actions(close))));
}

// ---------- categories ----------
export async function categoriesDialog() {
  const lg = ledger();
  await modal(`Categories for ${lg.name}`, (dlg, close) => {
    const list = h('div', { class: 'cat-list' }); const err = h('p', { class: 'field-error form-error', role: 'alert' });
    const name = field('New category', h('input', { type: 'text', maxlength: '100', autocomplete: 'off' })), kind = field('Kind', h('select', {}, h('option', { value: 'expense', text: 'Spending' }), h('option', { value: 'income', text: 'Income' }))), parent = field('Inside (optional)', h('select', {}));
    kind.dataset.noGuard = parent.dataset.noGuard = ''; // choosing where the next one goes is not typing
    const fillParents = () => { clear(parent.control); parent.control.append(h('option', { value: '', text: 'Nothing: a main category' })); for (const c of books().categories.filter((x) => x.ledgerId === lg.id && !x.parentId && !x.archived && x.kind === kind.control.value)) parent.control.append(h('option', { value: c.id, text: c.name })); };
    const redo = async (said) => { err.textContent = ''; await hooks.refreshBooks(); draw(); dlg.dispatchEvent(new Event('rtab:categories')); if (said) announce(said); };
    const rename = (c) => h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `Rename or move ${c.name}`, text: 'Rename', on: { click: async () => { if (await renameCategory(c, lg)) await redo('Saved.'); } } });
    const remove = (c) => h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `Delete ${c.name}`, text: 'Delete', on: { click: async () => { if (!(await confirmBox(`Delete ${c.name}?`, 'Only a category that nothing uses can be deleted. One in use can be hidden instead.', 'Delete', 'Keep it'))) return; try { await call('category.remove', { id: c.id }); await redo('Deleted.'); } catch (ex) { err.textContent = ex.message; } } } });
    const draw = () => { clear(list); fillParents(); for (const [k, label] of [['expense', 'Spending'], ['income', 'Income']]) { const tops = books().categories.filter((c) => c.ledgerId === lg.id && c.kind === k && !c.parentId); if (!tops.length) continue; list.append(h('h3', { text: label })); const ul = h('ul', {});
      for (const t of tops) { const one = (c, ind) => h('li', { class: ind ? 'child' : '' }, h('span', { class: c.archived ? 'archived' : '', text: c.name + (c.archived ? ' (hidden)' : '') }), rename(c), remove(c), h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `${c.archived ? 'Show' : 'Hide'} ${c.name}`, on: { click: async () => { try { await call('category.archive', { id: c.id, archived: !c.archived }); await hooks.refreshBooks(); draw(); } catch (ex) { err.textContent = ex.message; } } }, text: c.archived ? 'Show' : 'Hide' })); ul.append(one(t, false)); for (const c of books().categories.filter((x) => x.parentId === t.id)) ul.append(one(c, true)); }
      list.append(ul); } if (!books().categories.some((c) => c.ledgerId === lg.id)) list.append(h('p', { class: 'hint', text: 'No categories yet. Add some below, or start from a plain set.' }), h('button', { type: 'button', class: 'tb-btn', id: 'cat-starters', text: 'Add the starter categories', on: { click: async () => { try { await call('category.addStarters', { ledgerId: lg.id }); await redo('Categories added.'); } catch (ex) { err.textContent = ex.message; } } } })); };
    kind.control.addEventListener('change', fillParents);
    const form = h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; try { await call('category.add', { ledgerId: lg.id, name: name.control.value.trim(), kind: kind.control.value, parentId: parent.control.value || undefined }); name.control.value = ''; await hooks.refreshBooks(); draw(); dlg.dispatchEvent(new Event('rtab:categories')); name.control.focus(); announce('Category added.'); } catch (ex) { err.textContent = ex.message; } } } }, name, kind, parent, err, h('div', { class: 'dialog-actions' }, h('button', { type: 'submit', class: 'tb-btn', id: 'cat-add', text: 'Add category' })));
    const ruleList = h('ul', { class: 'rule-list' }), ruleErr = h('p', { class: 'field-error form-error', role: 'alert', id: 'rule-error' });
    const words = field('Payee contains', h('input', { type: 'text', maxlength: '100', autocomplete: 'off' })), goes = field('Goes in', categorySelect(lg.id, { blank: 'Choose a category' }));
    goes.dataset.noGuard = '';
    const drawRules = () => {
      clear(ruleList); const byId = new Map(books().categories.map((c) => [c.id, c]));
      for (const r of (books().rules || []).filter((x) => x.ledgerId === lg.id)) ruleList.append(h('li', {}, h('span', { text: `${r.contains} \u2192 ${byId.get(r.categoryId)?.name || ''}` }), h('button', { type: 'button', class: 'tb-btn small', 'aria-label': `Remove the rule for ${r.contains}`, text: 'Remove', on: { click: async () => { try { await call('rule.remove', { id: r.id }); await hooks.refreshBooks(); drawRules(); announce('Rule removed.'); } catch (ex) { ruleErr.textContent = ex.message; } } } })));
      const keep = goes.control.value, fresh = categorySelect(lg.id, { value: keep, blank: 'Choose a category' }); clear(goes.control); goes.control.append(...fresh.childNodes); goes.control.value = keep;
    };
    const ruleForm = h('form', { novalidate: true, class: 'rules', on: { submit: async (e) => { e.preventDefault(); ruleErr.textContent = ''; words.setError('');
      if (!words.control.value.trim()) { words.setError('Type some words from the payee.'); return; } if (!goes.control.value) { goes.setError('Choose a category.'); return; }
      try { await call('rule.add', { ledgerId: lg.id, contains: words.control.value.trim(), categoryId: goes.control.value }); words.control.value = ''; goes.control.value = ''; await hooks.refreshBooks(); drawRules(); announce('Rule added.'); } catch (ex) { ruleErr.textContent = ex.message; } } } },
      h('h3', { text: 'Payee rules' }), h('p', { class: 'hint', text: 'A payee that contains these words is put in that category, when you type it and when you import a statement.' }), ruleList, words, goes, ruleErr, h('div', { class: 'dialog-actions' }, h('button', { type: 'submit', class: 'tb-btn', id: 'rule-add', text: 'Add rule' })));
    const redrawAll = draw;
    dlg.append(list, form, ruleForm, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'Done' }))); redrawAll(); drawRules();
    dlg.addEventListener('rtab:categories', drawRules);
  }, { wide: true });
  hooks.render();
}

// ---------- void ----------
export async function voidDialog(row) {
  await modal('Void this transaction?', (dlg, close) => {
    const why = field('Why? (kept with the transaction)', h('input', { type: 'text', maxlength: '500', autocomplete: 'off', placeholder: 'entered twice' })), err = h('p', { class: 'field-error form-error', role: 'alert' });
    dlg.append(h('p', { text: `${row.payee || 'This transaction'} on ${row.date} (${money(row.amount, row.currency, row.digits, state.locale)}) will stop counting in balances and totals. It stays in the books, and you can restore it.` }),
      h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; if (!why.control.value.trim()) { why.setError('Say why, so it makes sense later.'); return; } try { await call('tx.void', { id: row.id, reason: why.control.value.trim() }); close(true); } catch (ex) { err.textContent = ex.message; } } } }, why, err, actions(close, 'Void it')));
  }).then(async (ok) => { if (ok) await refresh('Voided.'); });
}

// ---------- another set of books ----------
export async function ledgerForm() {
  const name = field('Name', h('input', { type: 'text', maxlength: '100', autocomplete: 'off', placeholder: 'My press' })), kind = field('What is it for?', h('select', {}, h('option', { value: 'business', text: 'A business' }), h('option', { value: 'personal', text: 'My own money (personal)' })));
  const currency = field('Main currency', h('select', {}, ...state.currencies.map((c) => h('option', { value: c, text: `${c}: ${currencyName(c, state.locale)}` })))); currency.control.value = ledger().currency;
  const month = field('Year starts in', h('select', {}, ...Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1), text: monthName(i + 1, state.locale) }))), { hint: 'The month your business year begins, for profit and loss.' });
  const err = h('p', { class: 'field-error form-error', role: 'alert' });
  const form = h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; try { const r = await call('ledger.add', { starterCategories: true, name: name.control.value.trim(), kind: kind.control.value, currency: currency.control.value, fiscalYearStartMonth: Number(month.control.value) }); state.ui.ledgerId = r.id; state.ui.accountId = null; dlg.close(); dlg.remove(); await refresh('Added.'); } catch (ex) { err.textContent = ex.message; } } } });
  const dlg = await new Promise((resolve) => { modal('Add another set of books', (d, close) => { form.append(name, kind, currency, month, err, actions(close, 'Add')); d.append(form); resolve(d); }); });
}

// ---------- changing a set of books ----------
export async function ledgerEditForm() {
  const lg = ledger();
  await modal('Change this set of books', (dlg, close) => {
    const name = field('Name', h('input', { type: 'text', maxlength: '100', autocomplete: 'off', value: lg.name }));
    const month = field('Year starts in', h('select', {}, ...Array.from({ length: 12 }, (_, i) => h('option', { value: String(i + 1), text: monthName(i + 1, state.locale) }))), { hint: 'The month your business year begins, for profit and loss.' }); month.control.value = String(lg.fiscalYearStartMonth); month.hidden = lg.kind !== 'business';
    const err = h('p', { class: 'field-error form-error', role: 'alert' });
    const empty = books().ledgers.length > 1 && !books().accounts.some((a) => a.ledgerId === lg.id);
    const remove = empty ? h('button', { type: 'button', class: 'tb-btn', id: 'ledger-remove', text: 'Delete this set', on: { click: async () => { if (!(await confirmBox(`Delete ${lg.name}?`, 'It has no accounts. Its categories and rules go with it.', 'Delete', 'Keep it'))) return; try { await call('ledger.remove', { id: lg.id }); close(); state.ui.ledgerId = null; state.ui.accountId = null; await refresh('Deleted.'); } catch (ex) { err.textContent = ex.message; } } } }) : null;
    dlg.append(h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); err.textContent = ''; try { await call('ledger.update', { id: lg.id, name: name.control.value.trim(), fiscalYearStartMonth: Number(month.control.value) }); close(); await refresh('Saved.'); } catch (ex) { err.textContent = ex.message; } } } },
      name, month, err, actions(close, 'Save', remove ? [remove] : [])));
  });
}
