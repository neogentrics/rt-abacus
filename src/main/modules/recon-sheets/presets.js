'use strict';
// Ready-made workbooks from the books. Each takes a recon-ledger (by its methods, never by requiring it) and recon-money (for the
// number of decimals), and gives back a workbook for xlsx.js. Nothing is converted between currencies: a statement of money in
// three currencies has three blocks, each in its own currency, because a total across currencies needs a rate and a date that the
// person should choose.
//
// The numbers a person adds up are live formulas (ROUND(SUM(...), digits)), with the result also stored so a viewer that does not
// calculate still shows them. Every sheet ends with a plain notice: not locked, not financial advice.

const { writeXlsx, minorToDecimal, colName } = require('./xlsx');

const NOTICE = 'Exported from RT Abacus. This file is not locked or encrypted. It is a record of your own entries, not financial advice.';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PRESETS = Object.freeze([
  { id: 'transactions', title: 'Transactions', about: 'Every transaction in a date range, one row each, filterable.' },
  { id: 'monthly', title: 'Monthly summary', about: 'Income and spending by category and month, with live totals.' },
  { id: 'networth', title: 'Account balances', about: 'Each account\'s balance on a day, with totals per currency.' },
  { id: 'business', title: 'Business book', about: 'Profit and loss for the fiscal year, each account\'s register with a running balance, and all transactions.' },
  { id: 'bills', title: 'Bills and subscriptions', about: 'Each one, what it costs in the next 12 months, and what to set aside each month.' },
  { id: 'pay', title: 'Pay by job', about: 'Every pay day of a year for each job, with totals per job.' },
]);

const pad = (n) => String(n).padStart(2, '0');
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const monthEnd = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const H = (text) => ({ text, header: true });

function helpers(ledger, money, ledgerId) {
  const accounts = new Map(ledger.accounts().map((a) => [a.id, a])), cats = new Map(ledger.categories().map((c) => [c.id, c]));
  const path = (id) => { if (!id) return ''; const c = cats.get(id); if (!c) return ''; const p = c.parentId ? cats.get(c.parentId) : null; return p ? `${p.name} \u203a ${c.name}` : c.name; };
  const inLedger = (a) => !ledgerId || a.ledgerId === ledgerId;
  return { accounts, cats, path, inLedger, digits: (cur) => money.digits(cur), ledgerName: (id) => ledger.ledgers().find((l) => l.id === id)?.name || '' };
}

// ---------- the transaction list ----------
function sheetTransactions(ledger, { money, ledgerId, from, to, includeVoid = false, name = 'Transactions', notice = true } = {}) {
  const h = helpers(ledger, money, ledgerId), rows = [[H('Date'), H('Account'), H('Payee'), H('Category'), H('Memo'), H('Amount'), H('Currency'), H('Cleared'), H('Status')]];
  for (const t of ledger.transactions({ ledgerId, from, to, status: includeVoid ? 'any' : 'active' })) {
    const legs = t.type === 'entry' ? [{ accountId: t.accountId, amount: t.amount }] : t.legs;
    for (const l of legs) {
      const a = h.accounts.get(l.accountId); if (!h.inLedger(a)) continue;
      const cat = t.type === 'transfer' ? 'Transfer' : t.kind === 'opening' ? 'Opening balance' : t.splits.length > 1 ? 'Split' : h.path(t.splits[0].categoryId) || 'Uncategorized';
      rows.push([{ date: t.date }, a.name, t.payee, cat, t.memo, { money: BigInt(l.amount), currency: a.currency }, a.currency, t.cleared ? 'Yes' : '', t.status === 'void' ? 'Void' : '']);
    }
  }
  if (notice) rows.push([], [{ text: NOTICE, italic: true }]);
  return { name, rows, freeze: { rows: 1 }, autofilter: true, landscape: true };
}

// ---------- categories by month, with live totals (the monthly summary and the profit and loss are the same sheet) ----------
function sheetCategoryByMonth(ledger, { money, ledgerId, start, title = 'Summary', name = 'Summary', notice = true } = {}) {
  if (!/^\d{4}-\d{2}-01$/.test(start)) throw new Error('start is the first day of a month: YYYY-MM-01');
  const h = helpers(ledger, money, ledgerId), y0 = +start.slice(0, 4), m0 = +start.slice(5, 7) - 1, months = [];
  for (let i = 0; i < 12; i++) { const m = (m0 + i) % 12, y = y0 + Math.floor((m0 + i) / 12); months.push({ label: `${MONTHS[m]} ${y}`, from: `${y}-${pad(m + 1)}-01`, to: monthEnd(y, m + 1) }); }
  const sums = {}; // currency -> kind -> categoryId -> [12 BigInts]
  for (const t of ledger.transactions({ ledgerId, from: months[0].from, to: months[11].to, includeOpening: false })) {
    if (t.type !== 'entry') continue; const a = h.accounts.get(t.accountId); if (!h.inLedger(a)) continue;
    const mi = months.findIndex((m) => t.date >= m.from && t.date <= m.to); if (mi < 0) continue;
    for (const s of t.splits) { const amt = BigInt(s.amount), c = s.categoryId ? h.cats.get(s.categoryId) : null, kind = c ? c.kind : amt >= 0n ? 'income' : 'expense', key = s.categoryId || ''; const by = ((sums[a.currency] ||= { income: {}, expense: {} })[kind][key] ||= Array(12).fill(0n)); by[mi] += amt; }
  }
  const rows = [[{ text: `${title}: ${months[0].label} to ${months[11].label}`, bold: true }], []], currencies = Object.keys(sums).sort();
  if (!currencies.length) rows.push([{ text: 'No entries in this period.', italic: true }]);
  for (const cur of currencies) {
    const d = h.digits(cur), money0 = (v) => ({ money: v, digits: d }), fmtF = (f, v, bold) => ({ f, v: minorToDecimal(v, d), format: 'money', digits: d, bold });
    rows.push([{ text: `Currency ${cur}`, bold: true }], [H('Category'), ...months.map((m) => H(m.label)), H('Total')]);
    const totals = {};
    for (const [kind, label] of [['income', 'Income'], ['expense', 'Expenses']]) {
      rows.push([{ text: label, bold: true, fill: 'E8E6F5' }, ...Array(13).fill({ text: '', fill: 'E8E6F5' })]);
      const ids = Object.keys(sums[cur][kind]); const order = (id) => { const c = h.cats.get(id); const p = c && c.parentId ? h.cats.get(c.parentId) : c; return `${p ? p.name.toLowerCase() : '~'}|${c && c.parentId ? 1 : 0}|${c ? c.name.toLowerCase() : ''}`; };
      ids.sort((x, y) => (order(x) < order(y) ? -1 : 1)); const first = rows.length + 1, colTotals = Array(12).fill(0n);
      for (const id of ids) { const vals = sums[cur][kind][id], r = rows.length + 1, nm = id ? h.path(id) : kind === 'income' ? 'Uncategorized income' : 'Uncategorized';
        rows.push([{ text: id && h.cats.get(id)?.parentId ? h.cats.get(id).name : nm, indent: id && h.cats.get(id)?.parentId ? 1 : 0 }, ...vals.map((v) => (v === 0n ? null : money0(v))), fmtF(`ROUND(SUM(B${r}:M${r}),${d})`, vals.reduce((a, b) => a + b, 0n))]); vals.forEach((v, i) => { colTotals[i] += v; }); }
      const last = rows.length, tr = rows.length + 1; totals[kind] = { row: tr, vals: colTotals };
      rows.push([{ text: `Total ${label.toLowerCase()}`, bold: true, border: 'top' }, ...colTotals.map((v, i) => ({ ...fmtF(ids.length ? `ROUND(SUM(${colName(i + 1)}${first}:${colName(i + 1)}${last}),${d})` : `0`, v, true), border: 'top' })), { ...fmtF(`ROUND(SUM(B${tr}:M${tr}),${d})`, colTotals.reduce((a, b) => a + b, 0n), true), border: 'top' }]);
    }
    const nr = rows.length + 1, net = months.map((_, i) => totals.income.vals[i] + totals.expense.vals[i]);
    rows.push([{ text: 'Net', bold: true, border: 'top' }, ...net.map((v, i) => ({ ...fmtF(`ROUND(${colName(i + 1)}${totals.income.row}+${colName(i + 1)}${totals.expense.row},${d})`, v, true), border: 'top' })), { ...fmtF(`ROUND(SUM(B${nr}:M${nr}),${d})`, net.reduce((a, b) => a + b, 0n), true), border: 'top' }], []);
  }
  if (notice) rows.push([{ text: NOTICE, italic: true }]);
  return { name, rows, freeze: { rows: 0, cols: 1 }, landscape: true };
}

// ---------- balances ----------
function sheetBalances(ledger, { money, ledgerId, asOf, name = 'Account balances', notice = true } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error('asOf is a day: YYYY-MM-DD');
  const h = helpers(ledger, money, ledgerId), bal = ledger.balances({ ledgerId, asOf }), rows = [[{ text: `Account balances on ${asOf}`, bold: true }], [], [H('Account'), H('Ledger'), H('Type'), H('Currency'), H('Balance')]], first = rows.length + 1, byCur = {};
  for (const a of ledger.accounts(ledgerId).filter((x) => x.openedOn <= asOf)) { const b = bal[a.id] ?? 0n; rows.push([a.name, h.ledgerName(a.ledgerId), a.type, a.currency, { money: b, currency: a.currency }]); byCur[a.currency] = (byCur[a.currency] || 0n) + b; }
  const last = rows.length; rows.push([]);
  for (const cur of Object.keys(byCur).sort()) { const d = h.digits(cur); rows.push([{ text: `Total ${cur}`, bold: true, border: 'top' }, null, null, { text: cur, border: 'top' }, { f: `ROUND(SUMIF(D${first}:D${last},"${cur}",E${first}:E${last}),${d})`, v: minorToDecimal(byCur[cur], d), format: 'money', digits: d, bold: true, border: 'top' }]); }
  if (notice) rows.push([], [{ text: NOTICE, italic: true }]);
  return { name, rows, freeze: { rows: 3 }, landscape: false };
}

// ---------- one account's register, with a live running balance ----------
function sheetRegister(ledger, { money, accountId, from, to, name, notice = true } = {}) {
  const h = helpers(ledger, money), a = h.accounts.get(accountId); if (!a) throw new Error(`no such account: ${accountId}`); const d = h.digits(a.currency);
  const reg = ledger.register(accountId, { from, to }), carried = from ? ledger.balance(accountId, { asOf: addDays(from, -1) }) : 0n;
  const rows = [[H('Date'), H('Payee'), H('Category'), H('Memo'), H('Amount'), H('Balance')], [null, { text: 'Balance brought forward', italic: true }, null, null, null, { money: carried, digits: d }]];
  for (const r of reg) { const t = r.transaction, n = rows.length + 1, cat = t.type === 'transfer' ? 'Transfer' : t.kind === 'opening' ? 'Opening balance' : t.splits.length > 1 ? 'Split' : h.path(t.splits[0].categoryId) || 'Uncategorized';
    rows.push([{ date: t.date }, t.payee, cat, t.memo, { money: r.amount, digits: d }, { f: `ROUND(F${n - 1}+E${n},${d})`, v: minorToDecimal(r.balance, d), format: 'money', digits: d }]); }
  if (notice) rows.push([], [{ text: NOTICE, italic: true }]);
  return { name: name || a.name, rows, freeze: { rows: 1 }, autofilter: false, landscape: true };
}

// ---------- bills and subscriptions, and what they come to in a year ----------
// Needs a ledger with bills (setAside and upcoming). A bill's year is what its own dates come to, so a changed date or amount is counted.
function sheetBills(ledger, { money, ledgerId, today, name = 'Bills', notice = true } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) throw new Error('today is a day: YYYY-MM-DD');
  const h = helpers(ledger, money, ledgerId), bills = new Map(ledger.bills(ledgerId).map((b) => [b.id, b]));
  const next = new Map(); for (const i of ledger.upcoming({ ledgerId, from: today, to: addDays(today, 800), today })) if (i.status === 'due' && !next.has(i.billId)) next.set(i.billId, i.date);
  const rows = [[{ text: `Bills and subscriptions, the 12 months from ${today}`, bold: true }], [], [H('Name'), H('Kind'), H('Account'), H('Currency'), H('Amount now'), H('Times'), H('Cost in 12 months'), H('Set aside each month'), H('Next due')]], first = rows.length + 1, byCur = {};
  for (const item of ledger.setAside({ ledgerId, today }).items.sort((a, b) => a.name.localeCompare(b.name))) {
    const b = bills.get(item.billId), a = h.accounts.get(b.accountId), d = h.digits(item.currency), n = rows.length + 1;
    rows.push([item.name, item.kind === 'subscription' ? 'Subscription' : 'Bill', a.name, item.currency, { money: BigInt(b.amount), currency: item.currency }, item.times, { money: item.yearly, currency: item.currency }, { f: `ROUNDUP(G${n}/12,${d})`, v: minorToDecimal(item.perMonth, d), format: 'money', digits: d }, next.has(item.billId) ? { date: next.get(item.billId) } : null]);
    const t = (byCur[item.currency] ||= { yearly: 0n, perMonth: 0n }); t.yearly += item.yearly; t.perMonth += item.perMonth;
  }
  const last = rows.length; rows.push([]);
  for (const cur of Object.keys(byCur).sort()) { const d = h.digits(cur), sum = (col, v) => ({ f: `ROUND(SUMIF(D${first}:D${last},"${cur}",${col}${first}:${col}${last}),${d})`, v: minorToDecimal(v, d), format: 'money', digits: d, bold: true, border: 'top' });
    rows.push([{ text: `Total ${cur}`, bold: true, border: 'top' }, null, null, { text: cur, border: 'top' }, null, null, sum('G', byCur[cur].yearly), sum('H', byCur[cur].perMonth)]); }
  if (notice) rows.push([], [{ text: NOTICE, italic: true }]);
  return { name, rows, freeze: { rows: 3 }, landscape: true };
}

// ---------- pay by job ----------
// Needs a ledger with jobs (payouts). Totals are by a job's number, so that no job name can be read as a condition by SUMIF.
function sheetPay(ledger, { money, ledgerId, from, to, today, name = 'Pay by job', notice = true } = {}) {
  const h = helpers(ledger, money, ledgerId), pays = ledger.payouts({ ledgerId, from, to, today }).filter((p) => p.gross > 0n || p.status === 'received');
  const jobs = [...new Map(pays.map((p) => [p.jobId, { name: p.name, currency: p.currency }])).entries()].sort((a, b) => a[1].name.localeCompare(b[1].name)), number = new Map(jobs.map(([id], i) => [id, i + 1]));
  const rows = [[{ text: `Pay by job, ${from} to ${to}`, bold: true }], [], [H('Job no.'), H('Job'), H('Pay day'), H('Work from'), H('Work to'), H('Hours'), H('Currency'), H('Gross'), H('Expected to you'), H('Arrived')]], first = rows.length + 1;
  for (const p of pays) rows.push([number.get(p.jobId), p.name, { date: p.payDate }, { date: p.periodStart }, { date: p.periodEnd }, { number: Math.round((p.minutes * 100) / 60) / 100, format: 'money', digits: 2 }, p.currency, { money: p.gross, currency: p.currency }, { money: p.expected, currency: p.currency }, p.received === null ? null : { money: p.received, currency: p.currency }]);
  const last = rows.length; rows.push([]);
  if (pays.length) rows.push([H('Job no.'), H('Totals'), null, null, null, null, H('Currency'), H('Gross'), H('Expected to you'), H('Arrived')]);
  for (const [id, job] of jobs) {
    const mine = pays.filter((p) => p.jobId === id), d = h.digits(job.currency), n = rows.length + 1;
    const sum = (col, v) => ({ f: `ROUND(SUMIF(A${first}:A${last},A${n},${col}${first}:${col}${last}),${d})`, v: minorToDecimal(v, d), format: 'money', digits: d, bold: true });
    const total = (k) => mine.reduce((s, p) => s + (p[k] ?? 0n), 0n);
    rows.push([number.get(id), job.name, null, null, null, null, job.currency, sum('H', total('gross')), sum('I', total('expected')), sum('J', total('received'))]);
  }
  if (notice) rows.push([], [{ text: 'Pay figures are before tax unless a job says what reaches you. ' + NOTICE, italic: true }]);
  return { name, rows, freeze: { rows: 3 }, landscape: true };
}

// ---------- whole workbooks ----------
const book = (sheets, money, title, created, names) => writeXlsx({ sheets, names, properties: { title, created } }, { digitsOf: (c) => money.digits(c) });
const workbookTransactions = (ledger, o) => book([sheetTransactions(ledger, o)], o.money, 'Transactions', o.created);
const workbookMonthly = (ledger, o) => book([sheetCategoryByMonth(ledger, { ...o, start: `${o.year}-01-01`, title: `Monthly summary ${o.year}` }), sheetTransactions(ledger, { ...o, from: `${o.year}-01-01`, to: `${o.year}-12-31`, name: 'Transactions' })], o.money, `Monthly summary ${o.year}`, o.created);
const workbookBalances = (ledger, o) => book([sheetBalances(ledger, o)], o.money, 'Account balances', o.created);
const workbookBills = (ledger, o) => book([sheetBills(ledger, o)], o.money, 'Bills and subscriptions', o.created);
const workbookPay = (ledger, o) => book([sheetPay(ledger, { ...o, from: `${o.year}-01-01`, to: `${o.year}-12-31` })], o.money, `Pay by job ${o.year}`, o.created);
function workbookBusiness(ledger, o) {
  const fy = ledger.fiscalYear(o.ledgerId, o.asOf), sheets = [sheetCategoryByMonth(ledger, { ...o, start: fy.start, title: `Profit and loss ${fy.label}`, name: 'Profit and loss' }), sheetBalances(ledger, { ...o, name: 'Accounts' })];
  for (const a of ledger.accounts(o.ledgerId)) sheets.push(sheetRegister(ledger, { ...o, accountId: a.id, from: fy.start, to: fy.end }));
  sheets.push(sheetTransactions(ledger, { ...o, from: fy.start, to: fy.end }));
  return book(sheets, o.money, `Business book ${fy.label}`, o.created);
}

module.exports = { NOTICE, PRESETS, sheetTransactions, sheetCategoryByMonth, sheetBalances, sheetRegister, sheetBills, sheetPay, workbookTransactions, workbookMonthly, workbookBalances, workbookBills, workbookPay, workbookBusiness };
