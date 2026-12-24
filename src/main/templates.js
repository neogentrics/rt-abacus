'use strict';
// A person's own Excel template (roadmap v0.9): what goes into each named table, and a starter workbook that already has them.
// The filling itself is recon-sheets' template.js: it reads their workbook and makes a new one, and never changes theirs.

const presets = require('./modules/recon-sheets/presets.js');
const { writeXlsx } = require('./modules/recon-sheets/xlsx.js');

// The tables a template may have, and the columns each can be given. Help lists the same.
const TABLES = Object.freeze({
  Transactions: ['Date', 'Account', 'Payee', 'Category', 'Memo', 'Amount', 'Currency', 'Cleared', 'Month'],
  Accounts: ['Account', 'Type', 'Currency', 'Balance'],
  Bills: ['Name', 'Kind', 'Account', 'Currency', 'Amount', 'Times a year', 'Cost in 12 months', 'Set aside each month', 'Next due'],
  PayDays: ['Job', 'Pay day', 'Work from', 'Work to', 'Hours', 'Currency', 'Gross', 'Expected to you', 'Arrived'],
});
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// One set of books, as of today: every transaction, each open account's balance, the bills, and last year's and this year's pay days.
function templateData(ledger, { money, ledgerId, today }) {
  const cash = (v, currency) => (v === null || v === undefined ? null : { money: BigInt(v), currency });
  // the transaction rows are the ones the ready-made workbook writes (its last column, the status, is always empty here)
  const transactions = presets.sheetTransactions(ledger, { money, ledgerId, notice: false }).rows.slice(1).map((r) => [...r.slice(0, 8), r[0].date.slice(0, 7)]);
  const all = ledger.accounts(ledgerId), accounts = new Map(all.map((a) => [a.id, a])), balances = ledger.balances({ ledgerId, asOf: today });
  const bills = new Map(ledger.bills(ledgerId).map((b) => [b.id, b])), next = new Map();
  for (const i of ledger.upcoming({ ledgerId, from: today, to: addDays(today, 800), today })) if (i.status === 'due' && !next.has(i.billId)) next.set(i.billId, i.date);
  const billRows = ledger.setAside({ ledgerId, today }).items.sort((a, b) => a.name.localeCompare(b.name)).map((item) => {
    const b = bills.get(item.billId);
    return [item.name, item.kind === 'subscription' ? 'Subscription' : 'Bill', accounts.get(b.accountId).name, item.currency, cash(b.amount, item.currency), item.times, cash(item.yearly, item.currency), cash(item.perMonth, item.currency), next.has(item.billId) ? { date: next.get(item.billId) } : null];
  });
  const year = Number(today.slice(0, 4));
  const pays = ledger.payouts({ ledgerId, from: `${year - 1}-01-01`, to: `${year}-12-31`, today }).filter((p) => p.gross > 0n || p.status === 'received')
    .map((p) => [p.name, { date: p.payDate }, { date: p.periodStart }, { date: p.periodEnd }, { number: (p.minutes / 60).toFixed(2) }, p.currency, cash(p.gross, p.currency), cash(p.expected, p.currency), cash(p.received, p.currency)]);
  const rows = { Transactions: transactions, Accounts: all.filter((a) => a.openedOn <= today && !a.closedOn).map((a) => [a.name, a.type, a.currency, cash(balances[a.id] ?? 0n, a.currency)]), Bills: billRows, PayDays: pays };
  return Object.fromEntries(Object.entries(TABLES).map(([name, columns]) => [name, { columns, rows: rows[name] }]));
}

// The starter: an empty table of each kind, ready to be filled, and one sheet of their own that adds up a month by the tables' names.
function starterTemplate({ currency, digits, month, created }) {
  const money = new Set(['Amount', 'Balance', 'Cost in 12 months', 'Set aside each month', 'Gross', 'Expected to you', 'Arrived']);
  const style = (column) => (money.has(column) ? { blank: true, format: 'money', digits } : column === 'Hours' ? { blank: true, format: 'money', digits: 2 } : /^(Date|Next due|Pay day|Work from|Work to)$/.test(column) ? { blank: true, format: 'date' } : null);
  const sum = (sign) => `SUMIFS(Transactions[Amount],Transactions[Currency],$B$3,Transactions[Month],$B$4,Transactions[Amount],"${sign}0",Transactions[Category],"<>Transfer",Transactions[Category],"<>Opening balance")`;
  const amount = (f) => ({ f, format: 'money', digits });
  const summary = { name: 'Summary', columns: [{ width: 22 }, { width: 18 }], rows: [
    [{ text: 'A month at a glance', bold: true }], [],
    [{ text: 'Currency', bold: true }, currency], [{ text: 'Month (year-month)', bold: true }, month], [],
    ['Money in', amount(sum('>'))], ['Money out', amount(sum('<'))], [{ text: 'Left over', bold: true }, amount('B6+B7')], [],
    [{ text: 'Change anything here. Keep the names of the tables and the headings you want filled.', italic: true }],
    [{ text: 'Then, in RT Abacus: Export to Excel, My own template, and choose this file.', italic: true }],
  ] };
  const tables = Object.entries(TABLES).map(([name, columns]) => ({ name, table: { name }, freeze: { rows: 1 }, landscape: true, columns: columns.map((c) => ({ width: /^(Payee|Memo|Name|Account|Category|Job)$/.test(c) ? 24 : Math.max(12, c.length + 4) })), rows: [columns.map((c) => ({ text: c, header: true })), columns.map(style)] }));
  return writeXlsx({ sheets: [summary, ...tables], properties: { title: 'RT Abacus template', created } });
}

module.exports = { TABLES, templateData, starterTemplate };
