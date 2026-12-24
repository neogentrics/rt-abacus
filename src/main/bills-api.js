'use strict';
// The commands for bills, the upcoming list and the calendar. Same rules as api.js: every argument is checked, typed amounts become whole
// numbers here, and the books are only changed through recon-ledger. Days are plain days on this computer's own calendar.

const WINDOW_BACK = 90, COMING = 60, NEXT_SEARCH = 800, MAX_RANGE = 62; // days
const REPEATS = Object.freeze(['weekly', 'fortnightly', 'monthly', 'twice', 'weekday', 'quarterly', 'halfyearly', 'yearly']);
const EVERY_MONTHS = { monthly: 1, quarterly: 3, halfyearly: 6 };

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayNumber = (iso) => +iso.slice(8, 10);
const monthEnd = (iso) => addDays(iso, 1).slice(5, 7) !== iso.slice(5, 7);

/** What the form's choices mean as a repeat rule. `first` is the first (or next) date it falls due. */
function ruleFrom(repeat, first, { secondDay, lastDay = false } = {}) {
  const day = lastDay && monthEnd(first) ? 'last' : dayNumber(first);
  if (repeat === 'weekly' || repeat === 'fortnightly') return { type: 'weekly', every: repeat === 'weekly' ? 1 : 2, start: first };
  if (EVERY_MONTHS[repeat]) return { type: 'monthly', every: EVERY_MONTHS[repeat], day, start: first };
  if (repeat === 'twice') return { type: 'semimonthly', days: [day, secondDay], start: first };
  if (repeat === 'yearly') return { type: 'yearly', month: +first.slice(5, 7), day, start: first };
  const nth = Math.ceil(dayNumber(first) / 7); // "the second Tuesday"; a fifth one can only mean the last one
  return { type: 'nthweekday', n: nth > 4 ? -1 : nth, weekday: new Date(`${first}T00:00:00Z`).getUTCDay(), start: first };
}
/** The form's choices that give this rule, or null if the form cannot say it. */
function choicesFrom(rule) {
  const every = rule.every || 1, out = { firstDate: rule.start, secondDay: undefined, lastDay: rule.day === 'last' || (rule.days || [])[0] === 'last' };
  if (rule.type === 'weekly' && every <= 2) return { ...out, repeat: every === 1 ? 'weekly' : 'fortnightly' };
  if (rule.type === 'monthly') { const repeat = Object.keys(EVERY_MONTHS).find((k) => EVERY_MONTHS[k] === every); return repeat ? { ...out, repeat } : null; }
  if (rule.type === 'semimonthly' && every === 1) return { ...out, repeat: 'twice', secondDay: rule.days[1] };
  if (rule.type === 'yearly' && every === 1) return { ...out, repeat: 'yearly' };
  if (rule.type === 'nthweekday' && every === 1) return { ...out, repeat: 'weekday' };
  return null;
}

function billCommands({ Args, LIMIT, AppError, ledgerOf, wrapLedger, commit, positive, plainText, money, today }) {
  const view = (ledger) => {
    const accounts = new Map(ledger.accounts().map((a) => [a.id, a]));
    const money_ = (accountId) => { const a = accounts.get(accountId); return { accountId, accountName: a.name, currency: a.currency, digits: money.digits(a.currency) }; };
    const item = (i) => ({ billId: i.billId, on: i.on, date: i.date, name: i.name, payee: i.payee, kind: i.kind, ...money_(i.accountId), status: i.status, overdue: Boolean(i.overdue), changed: i.changed, readyBy: i.readyBy, paidDate: i.paidDate,
      // a paid one shows what was really paid, which may not be what the bill says now
      amount: String(i.paidTxId ? -BigInt(ledger.getTransaction(i.paidTxId).amount || -i.amount) : i.amount) });
    return { accounts, money_, item };
  };
  const ledgerId = (A) => { const id = A.id('ledgerId'); if (!ledgerOf().ledgers().some((l) => l.id === id)) throw new AppError('not_found', 'No such set of books.'); return id; };
  const billOf = (id) => wrapLedger(() => ledgerOf().getBill(id));
  const currencyOf = (accountId) => { const a = ledgerOf().accounts().find((x) => x.id === accountId); if (!a) throw new AppError('not_found', 'Choose an account.'); return a.currency; };
  const categoryArg = (A) => { const v = A.raw('categoryId'); if (v !== undefined && v !== null && (typeof v !== 'string' || !v || v.length > LIMIT.ids)) throw new AppError('bad_request', 'A category is not valid.'); return v; };
  // The repeat choices of the form: all together or not at all.
  const ruleArg = (A, { required }) => {
    const repeat = A.oneOf('repeat', REPEATS, { optional: !required }), first = A.day('firstDate', { optional: !required }), lastDay = A.bool('lastDay'), second = A.raw('secondDay');
    if (second !== undefined && second !== 'last' && !(Number.isInteger(second) && second >= 1 && second <= 31)) throw new AppError('bad_request', 'The second day must be from 1 to 31, or the last day.');
    if (repeat === undefined && first === undefined) return undefined;
    if (repeat === undefined || first === undefined) throw new AppError('bad_request', 'Give how often it repeats and the date together.');
    if (repeat === 'twice') { if (second === undefined) throw new AppError('bad_request', 'Choose the second day of the month.'); if (second === (lastDay && monthEnd(first) ? 'last' : dayNumber(first))) throw new AppError('same_days', 'The two days of the month must be different.'); }
    return ruleFrom(repeat, first, { secondDay: second, lastDay });
  };

  return {
    'bills.view': (a) => {
      const A = new Args(a, 'bills.view'), lid = ledgerId(A); A.done();
      const ledger = ledgerOf(), now = today(), v = view(ledger);
      return wrapLedger(() => {
        const all = ledger.upcoming({ ledgerId: lid, from: addDays(now, -WINDOW_BACK), to: addDays(now, NEXT_SEARCH), today: now });
        const next = new Map(); for (const i of all) if (i.status === 'due' && !next.has(i.billId)) next.set(i.billId, { on: i.on, date: i.date, overdue: Boolean(i.overdue) });
        const upcoming = all.filter((i) => i.date <= addDays(now, COMING) && (i.date >= now || i.overdue)).map(v.item);
        const warnings = ledger.fundsWarnings({ ledgerId: lid, today: now, horizonDays: COMING }).map((w) => ({ billId: w.billId, on: w.on, name: w.name, date: w.date, readyBy: w.readyBy, ...v.money_(w.accountId), amount: String(w.amount), available: String(w.available), shortBy: String(w.shortBy), active: w.active, overdue: Boolean(w.overdue) }));
        const bills = ledger.bills(lid).map((b) => ({ id: b.id, name: b.name, kind: b.kind, ...v.money_(b.accountId), amount: b.amount, rule: b.rule, weekend: b.weekend, fundsBufferDays: b.fundsBufferDays, endedOn: b.endedOn, next: next.get(b.id) || null, paidCount: b.paid.length })).sort((x, y) => x.name.localeCompare(y.name));
        const aside = ledger.setAside({ ledgerId: lid, today: now }), dg = (c) => money.digits(c);
        return { today: now, upcoming, warnings, bills, holidays: ledger.holidays(),
          setAside: { totals: Object.entries(aside.totals).map(([currency, t]) => ({ currency, digits: dg(currency), yearly: String(t.yearly), perMonth: String(t.perMonth) })), rare: aside.items.filter((i) => i.sparse).map((i) => ({ name: i.name, currency: i.currency, digits: dg(i.currency), yearly: String(i.yearly), perMonth: String(i.perMonth), times: i.times })) } };
      });
    },
    'bills.range': (a) => {
      const A = new Args(a, 'bills.range'), lid = ledgerId(A), from = A.day('from'), to = A.day('to'); A.done();
      if (from > to || to > addDays(from, MAX_RANGE)) throw new AppError('bad_request', 'bills.range: ask for at most two months.');
      const ledger = ledgerOf(), now = today(), v = view(ledger);
      return wrapLedger(() => ({ today: now, items: ledger.upcoming({ ledgerId: lid, from, to, today: now }).map(v.item),
        pay: ledger.payouts({ ledgerId: lid, from, to, today: now }).filter((p) => p.expected > 0n || p.status === 'received').map((p) => ({ jobId: p.jobId, on: p.on, name: p.name, date: p.payDate, currency: p.currency, digits: money.digits(p.currency), amount: String(p.received ?? p.expected), status: p.status, late: p.late })),
        holidays: ledger.holidays().filter((h) => h.date >= from && h.date <= to) }));
    },
    'bill.get': (a) => {
      const A = new Args(a, 'bill.get'), id = A.id('id'); A.done(); const b = billOf(id);
      return { id: b.id, ledgerId: b.ledgerId, name: b.name, payee: b.payee, kind: b.kind, accountId: b.accountId, categoryId: b.categoryId, amountText: plainText(BigInt(b.amount), currencyOf(b.accountId)), weekend: b.weekend, daysBefore: b.fundsBufferDays, endedOn: b.endedOn, choices: choicesFrom(b.rule), paidCount: b.paid.length };
    },
    'bill.add': (a) => {
      const A = new Args(a, 'bill.add'), lid = ledgerId(A), name = A.str('name', { max: LIMIT.name }), payee = A.str('payee', { max: LIMIT.payee, optional: true, empty: true }) || '', kind = A.oneOf('kind', ['bill', 'subscription']),
        accountId = A.id('accountId'), amountText = A.str('amountText', { max: 40 }), categoryId = categoryArg(A) ?? null, weekend = A.oneOf('weekend', ['none', 'before', 'after']), daysBefore = A.int('daysBefore', { min: 0, max: 60 }), rule = ruleArg(A, { required: true }); A.done();
      const amount = positive(amountText, currencyOf(accountId));
      return commit({ id: wrapLedger(() => ledgerOf().addBill({ ledgerId: lid, name, payee, kind, accountId, amount, categoryId, rule, weekend, fundsBufferDays: daysBefore })) });
    },
    'bill.edit': (a) => {
      const A = new Args(a, 'bill.edit'), id = A.id('id'), b = billOf(id), patch = {};
      const name = A.str('name', { max: LIMIT.name, optional: true }), payee = A.str('payee', { max: LIMIT.payee, optional: true, empty: true }), kind = A.oneOf('kind', ['bill', 'subscription'], { optional: true }), accountId = A.id('accountId', { optional: true }),
        amountText = A.str('amountText', { max: 40, optional: true }), categoryId = categoryArg(A), weekend = A.oneOf('weekend', ['none', 'before', 'after'], { optional: true }), daysBefore = A.int('daysBefore', { min: 0, max: 60, optional: true }), rule = ruleArg(A, { required: false }); A.done();
      if (name !== undefined) patch.name = name; if (payee !== undefined) patch.payee = payee; if (kind !== undefined) patch.kind = kind; if (accountId !== undefined) patch.accountId = accountId;
      if (amountText !== undefined) patch.amount = positive(amountText, currencyOf(accountId || b.accountId)); if (categoryId !== undefined) patch.categoryId = categoryId; if (weekend !== undefined) patch.weekend = weekend; if (daysBefore !== undefined) patch.fundsBufferDays = daysBefore; if (rule) patch.rule = rule;
      wrapLedger(() => ledgerOf().editBill(id, patch)); return commit({ id });
    },
    // Stop a bill after a day, or (on: null) let it run again.
    'bill.end': (a) => { const A = new Args(a, 'bill.end'), id = A.id('id'), raw = A.raw('on'); const on = raw === null ? null : A.day('on'); A.done(); wrapLedger(() => ledgerOf().editBill(id, { endedOn: on })); return commit({ id }); },
    'bill.remove': (a) => { const A = new Args(a, 'bill.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeBill(id)); return commit({ id }); },

    // ----- one date of one bill -----
    'due.pay': (a) => {
      const A = new Args(a, 'due.pay'), id = A.id('billId'), on = A.day('on'), date = A.day('date', { optional: true }), amountText = A.str('amountText', { max: 40, optional: true }); A.done();
      const b = billOf(id), opts = {}; if (date !== undefined) opts.date = date; if (amountText !== undefined) opts.amount = positive(amountText, currencyOf(b.accountId));
      return commit({ txId: wrapLedger(() => ledgerOf().markPaid(id, on, opts)) });
    },
    'due.unpay': (a) => { const A = new Args(a, 'due.unpay'), id = A.id('billId'), on = A.day('on'); A.done(); wrapLedger(() => ledgerOf().unmarkPaid(id, on)); return commit({ billId: id }); },
    // Skip this one, or give it another day or amount. The rule and the other dates are not touched.
    'due.change': (a) => {
      const A = new Args(a, 'due.change'), id = A.id('billId'), on = A.day('on'), skip = A.bool('skip'), reset = A.bool('reset'), date = A.day('date', { optional: true }), amountText = A.str('amountText', { max: 40, optional: true }); A.done();
      const b = billOf(id); let change = null;
      if (skip) change = { skip: true };
      else if (!reset) { // what is not given keeps what was changed before
        const was = b.overrides.find((o) => o.on === on), next = {}; if (was?.date) next.date = was.date; if (was?.amount) next.amount = was.amount;
        if (date !== undefined) next.date = date; if (amountText !== undefined) { const v = String(positive(amountText, currencyOf(b.accountId))); if (v === b.amount) delete next.amount; else next.amount = v; }
        if (Object.keys(next).length) change = next;
      }
      wrapLedger(() => ledgerOf().setException(id, on, change)); return commit({ billId: id });
    },

    'holiday.add': (a) => { const A = new Args(a, 'holiday.add'), date = A.day('date'), name = A.str('name', { max: LIMIT.name, optional: true, empty: true }) || ''; A.done(); return commit({ id: wrapLedger(() => ledgerOf().addHoliday({ date, name })) }); },
    'holiday.remove': (a) => { const A = new Args(a, 'holiday.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeHoliday(id)); return commit({ id }); },
  };
}

module.exports = { billCommands, ruleFrom, choicesFrom, REPEATS };
