'use strict';
// Budgets and graphs: a monthly target per category against what was spent, charts of where the money went, and the balance carried forward
// from bills and expected pay, with "what if" tried on a copy of the books. Nothing here changes the books except setting a target.
// One chart is in one currency (the books' own, or the chosen account's); what is in another is said, never silently added.

const charts = require('./modules/recon-charts/charts.js');
const { projectBalance, compare } = require('./modules/recon-charts/project.js');
const presets = require('./modules/recon-sheets/presets.js');
const { fillTemplate } = require('./modules/recon-sheets/template.js');
const { templateData, starterTemplate } = require('./templates');
const path = require('node:path');

// The workbooks offered for a personal set of books. Each is written by recon-sheets; `year` asks for a year, `asOf` for a day.
const WORKBOOKS = Object.freeze({
  monthly: { title: 'Monthly summary', make: presets.workbookMonthly, year: true },
  transactions: { title: 'Transactions', make: presets.workbookTransactions },
  bills: { title: 'Bills and subscriptions', make: presets.workbookBills },
  pay: { title: 'Pay by job', make: presets.workbookPay, year: true },
  networth: { title: 'Net worth', make: presets.workbookBalances },
  business: { title: 'Business book', make: presets.workbookBusiness, year: true, business: true },
});

const MONEY_TYPES = Object.freeze(['checking', 'savings', 'cash']);
const REPEATS = Object.freeze(['once', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly']);
// a saved picture is read outside the app: its own white page and dark lines
const PAPER = Object.freeze({ bg: '#ffffff', fg: '#17151f', muted: '#4a4658', grid: '#d8d5e4', zero: '#4a4658', negative: '#b3261e', today: '#8a5a00', series: ['#4b3fc7', '#b85c00', '#00718f', '#b0285f', '#2e7d46', '#7a6300', '#7a5c22', '#9a4a2c', '#2462a8', '#5b4bb5', '#a8452c', '#23705c'] });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const monthStart = (month, back = 0) => { const y = +month.slice(0, 4), m = +month.slice(5, 7) - 1 - back; return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };
const monthEnd = (month, back = 0) => addDays(monthStart(month, back - 1), -1);
const monthsBack = (today, n) => Array.from({ length: n }, (_, i) => monthStart(today.slice(0, 7), n - 1 - i).slice(0, 7));
const monthLabel = (month, locale) => new Intl.DateTimeFormat(locale, { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

function reportCommands({ Args, LIMIT, AppError, ledgerOf, wrapLedger, commit, positive, money, locale, today, copyBooks, schedule, dialogs, settings, fsApi }) {
  const booksOf = (A) => { const id = A.id('ledgerId'), l = ledgerOf().ledgers().find((x) => x.id === id); if (!l) throw new AppError('not_found', 'No such set of books.'); return l; };
  const catName = (cats, c) => (c.parentId && cats.get(c.parentId) ? `${cats.get(c.parentId).name} \u203a ${c.name}` : c.name);
  const monthArg = (A) => { const v = A.str('month', { max: 7, optional: true }) ?? today().slice(0, 7); if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v) || v < '1900-01' || v > '2999-12') throw new AppError('bad_request', 'Choose a month.'); return v; };

  // ----- budgets -----
  function budgets(book, month) {
    const ledger = ledgerOf(), cats = new Map(ledger.categories(book.id).map((c) => [c.id, c])), totals = ledger.totalsByCategory({ ledgerId: book.id, from: monthStart(month), to: monthEnd(month) });
    const mine = totals[book.currency] || {};
    const rows = [...cats.values()].map((c) => {
      const got = mine[c.id]?.total ?? 0n, actual = c.kind === 'expense' ? -got : got, target = c.monthly ? BigInt(c.monthly) : null;
      return { id: c.id, name: catName(cats, c), kind: c.kind, parentId: c.parentId, archived: c.archived, target, actual };
    }).filter((r) => r.target !== null || r.actual !== 0n || !r.archived).sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'expense' ? -1 : 1));
    // the totals count each amount once: a part under a category with its own target is inside that target already
    const counted = (kind) => rows.filter((r) => r.kind === kind && r.target !== null && !(r.parentId && cats.get(r.parentId)?.monthly));
    const sum = (list, k) => list.reduce((n, r) => n + r[k], 0n);
    const loose = mine['']?.own ?? 0n;
    const other = Object.entries(totals).filter(([cur]) => cur !== book.currency).map(([cur, list]) => ({ currency: cur, digits: money.digits(cur),
      spent: String(-Object.entries(list).reduce((n, [id, v]) => n + (id ? (cats.get(id)?.kind === 'expense' ? v.own : 0n) : v.own < 0n ? v.own : 0n), 0n)) }));
    return { month, currency: book.currency, digits: money.digits(book.currency),
      rows: rows.map((r) => ({ ...r, target: r.target === null ? null : String(r.target), targetText: r.target === null ? '' : money.toMajorString(r.target, book.currency), actual: String(r.actual) })),
      total: { target: String(sum(counted('expense'), 'target')), actual: String(sum(counted('expense'), 'actual')), count: counted('expense').length },
      uncategorized: String(loose < 0n ? -loose : 0n), other: other.filter((o) => o.spent !== '0') };
  }

  // ----- what the charts are made of -----
  // Every entry line of this set of books in the books' own currency, with its category's kind. Money in without a category is income; money out, spending.
  function lines(book, from, to) {
    const ledger = ledgerOf(), accounts = new Map(ledger.accounts(book.id).map((a) => [a.id, a])), cats = new Map(ledger.categories(book.id).map((c) => [c.id, c]));
    const out = []; let other = 0;
    for (const t of ledger.transactions({ ledgerId: book.id, from, to })) {
      if (t.type !== 'entry' || t.kind === 'opening') continue; const a = accounts.get(t.accountId); if (!a) continue;
      if (a.currency !== book.currency) { other++; continue; }
      for (const s of t.splits) { const c = s.categoryId ? cats.get(s.categoryId) : null, amount = BigInt(s.amount); out.push({ month: t.date.slice(0, 7), amount, kind: c ? c.kind : amount > 0n ? 'income' : 'expense', category: c ? (c.parentId ? cats.get(c.parentId) : c) : null }); }
    }
    return { lines: out, other };
  }
  const otherNote = (n, currency) => (n ? [`${n} transaction${n === 1 ? '' : 's'} in accounts that are not in ${currency} ${n === 1 ? 'is' : 'are'} not counted.`] : []);

  function categoryChart(book, months) {
    const span = monthsBack(today(), months), { lines: all, other } = lines(book, `${span[0]}-01`, today()), sums = new Map();
    for (const l of all) if (l.kind === 'expense') { const k = l.category?.name ?? 'No category'; sums.set(k, (sums.get(k) || 0n) - l.amount); }
    let list = [...sums].filter(([, v]) => v > 0n).sort((a, b) => (a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0));
    if (list.length > 16) list = [...list.slice(0, 15), ['Everything else', list.slice(15).reduce((n, [, v]) => n + v, 0n)]];
    return { title: months === 1 ? 'Spending this month by category' : `Spending by category, last ${months} months`, kind: 'bar', categories: list.map(([k]) => k), series: [{ name: 'Spent', values: list.map(([, v]) => v) }], notes: otherNote(other, book.currency) };
  }
  function monthChart(book, months) {
    const span = monthsBack(today(), months), { lines: all, other } = lines(book, `${span[0]}-01`, today());
    const sum = (kind, sign) => span.map((m) => all.filter((l) => l.month === m && l.kind === kind).reduce((n, l) => n + sign * l.amount, 0n));
    return { title: `Money in and out, last ${months} months`, kind: 'bar', categories: span.map((m) => monthLabel(m, locale)), series: [{ name: 'Money in', values: sum('income', 1n) }, { name: 'Spending', values: sum('expense', -1n) }], notes: otherNote(other, book.currency) };
  }
  function accountChart(book, months) {
    const ledger = ledgerOf(), span = monthsBack(today(), months), all = ledger.accounts(book.id), mine = all.filter((a) => a.currency === book.currency && !a.closedOn).slice(0, charts.LIMITS.maxSeries);
    const series = mine.map((a) => ({ name: a.name, values: span.map((m) => ledger.balance(a.id, { asOf: monthEnd(m) < today() ? monthEnd(m) : today() })) }));
    const left = all.filter((a) => !a.closedOn).length - mine.length;
    return { title: `Account balances at the end of each month`, kind: 'line', categories: span.map((m) => monthLabel(m, locale)), series, notes: left ? [`${left} account${left === 1 ? ' is' : 's are'} not shown (another currency, or more than ${charts.LIMITS.maxSeries}).`] : [] };
  }
  function jobChart(book, months) {
    const ledger = ledgerOf(), span = monthsBack(today(), months);
    const pays = ledger.payouts({ ledgerId: book.id, from: `${span[0]}-01`, to: monthEnd(today().slice(0, 7)), today: today() }).filter((p) => p.currency === book.currency);
    const jobs = [...new Map(pays.map((p) => [p.jobId, p.name]))].slice(0, charts.LIMITS.maxSeries);
    const series = jobs.map(([id, name]) => ({ name, values: span.map((m) => pays.filter((p) => p.jobId === id && (p.received === null ? p.payDate : p.receivedDate).slice(0, 7) === m).reduce((n, p) => n + (p.received ?? p.expected), 0n)) }))
      .filter((s) => s.values.some((v) => v !== 0n));
    return { title: `Pay by job, last ${months} months`, kind: 'bar', categories: span.map((m) => monthLabel(m, locale)), series, notes: ['Pay that arrived is counted as it arrived; the rest is what is expected.'] };
  }
  const CHARTS = { category: categoryChart, month: monthChart, account: accountChart, job: jobChart };

  // ----- the balance carried forward -----
  function eventsFrom(ledger, book, accountIds, end) {
    const now = today(), events = [];
    for (const i of ledger.upcoming({ ledgerId: book.id, from: addDays(now, -90), to: end, today: now })) {
      if (i.status !== 'due' || !accountIds.has(i.accountId)) continue;
      events.push({ id: `bill:${i.billId}:${i.on}`, name: i.name, date: i.date < now ? now : i.date, amount: -i.amount }); // one not paid yet still has to be
    }
    for (const p of ledger.payouts({ ledgerId: book.id, from: now, to: end, today: now })) {
      if (p.status !== 'expected' || p.expected <= 0n || (p.accountId ? !accountIds.has(p.accountId) : p.currency !== book.currency)) continue;
      events.push({ id: `pay:${p.jobId}:${p.on}`, name: p.name, date: p.payDate, amount: p.expected });
    }
    // already entered with a later date
    for (const t of ledger.transactions({ ledgerId: book.id, from: addDays(now, 1), to: end })) {
      const amount = [...accountIds].reduce((n, id) => n + ledger.amountIn(t, id), 0n);
      if (amount !== 0n) events.push({ id: `tx:${t.id}`, name: t.payee || 'Entered', date: t.date, amount });
    }
    return events;
  }
  // `held` is what the accounts hold now. The projection's first point is what is left after what is due today, which is a different number.
  const project = (ledger, book, accountIds, end) => {
    const held = [...accountIds].reduce((n, id) => n + ledger.balance(id, { asOf: today() }), 0n);
    return { ...projectBalance({ schedule, from: today(), to: end, startBalance: held, events: eventsFrom(ledger, book, accountIds, end) }), held };
  };
  // the picture and the table start from what is held, so what is due today shows as a step down (or up)
  const fromHeld = (p) => (p.points[0].balance === p.held ? p : { ...p, points: [{ date: p.points[0].date, balance: p.held }, ...p.points] });
  // a date written the way the rest of the app writes one
  const niceDay = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });

  // "What if": the changes are made to a second copy of the books, so bills and pay work exactly as they would, and the real ones are untouched.
  function whatIf(A, book, currency) {
    const raw = A.raw('whatIf'); if (raw === undefined || raw === null) return null;
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new AppError('bad_request', 'graphs.projection: whatIf is not valid.');
    const W = new Args(raw, 'graphs.projection'), jobs = W.raw('jobs') ?? [], bill = W.raw('bill') ?? null; W.done();
    if (!Array.isArray(jobs) || jobs.length > 100) throw new AppError('bad_request', 'graphs.projection: whatIf.jobs is not valid.');
    const copy = copyBooks(), mine = new Map(copy.jobs(book.id).map((j) => [j.id, j])), dropped = new Set(); let changed = false;
    for (const one of jobs) {
      if (!one || typeof one !== 'object' || Array.isArray(one)) throw new AppError('bad_request', 'graphs.projection: whatIf.jobs is not valid.');
      const J = new Args(one, 'graphs.projection'), id = J.id('id'), rateText = J.str('rateText', { max: 40, optional: true, empty: true }), drop = J.bool('drop'); J.done();
      const job = mine.get(id); if (!job) throw new AppError('not_found', 'That job is no longer in the books.');
      if (drop) { dropped.add(id); changed = true; continue; }
      if (rateText && rateText.trim()) { const account = job.depositAccountId ? copy.accounts().find((a) => a.id === job.depositAccountId) : null; const rate = positive(rateText, account ? account.currency : book.currency); wrapLedger(() => copy.editJob(id, { rate })); changed = true; }
    }
    if (bill !== null) {
      if (typeof bill !== 'object' || Array.isArray(bill)) throw new AppError('bad_request', 'graphs.projection: whatIf.bill is not valid.');
      const B = new Args(bill, 'graphs.projection'), name = B.str('name', { max: LIMIT.name }), amountText = B.str('amountText', { max: 40 }), accountId = B.id('accountId'), first = B.day('firstDate'), repeat = B.oneOf('repeat', REPEATS); B.done();
      const account = copy.accounts().find((a) => a.id === accountId); if (!account || account.ledgerId !== book.id || account.currency !== currency) throw new AppError('bad_request', `Choose an account in ${currency} for the new bill.`);
      const day = +first.slice(8, 10);
      const rule = repeat === 'weekly' || repeat === 'fortnightly' ? { type: 'weekly', every: repeat === 'weekly' ? 1 : 2, start: first }
        : repeat === 'monthly' || repeat === 'quarterly' ? { type: 'monthly', every: repeat === 'monthly' ? 1 : 3, day, start: first }
          : repeat === 'yearly' ? { type: 'yearly', month: +first.slice(5, 7), day, start: first }
            : { type: 'monthly', every: 1, day, start: first };
      const amount = positive(amountText, currency);
      const id = wrapLedger(() => copy.addBill({ ledgerId: book.id, name, payee: '', kind: 'bill', accountId, amount, rule }));
      if (repeat === 'once') wrapLedger(() => copy.editBill(id, { endedOn: first }));
      changed = true;
    }
    return changed ? { copy, dropped } : null;
  }

  function projection(A, book, months, theme) {
    const accountId = A.id('accountId', { optional: true }), all = ledgerOf().accounts(book.id);
    const chosen = accountId ? all.filter((a) => a.id === accountId) : all.filter((a) => MONEY_TYPES.includes(a.type) && a.currency === book.currency && !a.closedOn);
    if (accountId && !chosen.length) throw new AppError('not_found', 'No such account.');
    const currency = chosen[0]?.currency ?? book.currency, ids = new Set(chosen.map((a) => a.id)), end = monthEnd(today().slice(0, 7), -months);
    const changes = whatIf(A, book, currency); A.done();
    const notes = ['Pay counts the shifts you have entered, and salaries. It is what you expect, not what is promised.'];
    if (!chosen.length) return { svg: '', table: { columns: [], rows: [] }, notes: [`Add a checking, savings or cash account in ${currency} to see this.`], summary: '' };
    const view = { ...book, currency };
    return wrapLedger(() => {
      const base = project(ledgerOf(), view, ids, end);
      let scenario;
      if (changes) {
        const without = { ...changes.copy, payouts: (q) => changes.copy.payouts(q).filter((p) => !changes.dropped.has(p.jobId)) };
        for (const k of ['upcoming', 'transactions', 'amountIn', 'balance']) without[k] = (...args) => changes.copy[k](...args);
        scenario = project(without, view, ids, end);
      }
      const options = { title: `Balance to ${niceDay(end)}`, currency, money, projection: fromHeld(base), scenario: scenario && fromHeld(scenario), today: today(), theme, markLowest: true, baseName: 'As planned', scenarioName: 'What if', formatDate: niceDay };
      const fmt = (v) => money.format(v, currency, locale);
      const due = base.points[0].balance !== base.held ? ` After what is due today: ${fmt(base.points[0].balance)}.` : '';
      let summary = `Today ${fmt(base.held)}.${due} On ${niceDay(end)}: ${fmt(base.endBalance)}. Lowest: ${fmt(base.lowest.balance)} on ${niceDay(base.lowest.date)}.`;
      if (scenario) { const c = compare(base, scenario); summary += ` What if: ${fmt(scenario.endBalance)} on ${niceDay(end)} (${c.endDifference >= 0n ? '+' : ''}${fmt(c.endDifference)}), lowest ${fmt(scenario.lowest.balance)} on ${niceDay(scenario.lowest.date)}.`; }
      const shown = scenario || base, table = charts.chartTable({ currency, money, projection: fromHeld(shown), locale, formatDate: niceDay });
      if (shown.points[0].balance !== shown.held) { table.rows[0][0] += ', now'; table.rows[1][0] += ', after what is due'; }
      if (scenario) table.columns = ['Date', 'Balance, what if'];
      return { svg: charts.projectionChart({ ...options, locale }), table, notes, summary };
    });
  }

  // ----- a person's own template -----
  // Their templates are offered again, newest first. Only names and folders go to the page: the full paths stay here, like recent books.
  const templates = () => settings.get().templates.filter((p) => fsApi.existsSync(p));
  const writeBook = (file, bytes) => { try { fsApi.writeFileSync(file, bytes); } catch { throw new AppError('save_failed', 'The workbook could not be saved there. Is it open in another program?'); } };
  const fileName = (s) => s.replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim() + '.xlsx';
  const sameFile = (a, b) => { const real = (p) => { try { return fsApi.realpathSync(p); } catch { return path.resolve(p); } }; const [x, y] = [real(a), real(b)]; return process.platform === 'linux' ? x === y : x.toLowerCase() === y.toLowerCase(); };

  async function fillOwn(a) {
    const A = new Args(a, 'excel.fill'), book = booksOf(A), index = A.int('template', { min: 0, max: 20, optional: true }); A.done();
    let source;
    if (index === undefined) { source = await dialogs.openTemplate(); if (!source) return { saved: false }; }
    else { source = templates()[index]; if (!source) throw new AppError('not_found', 'That template is not there any more. Choose it again.'); }
    let input; try { if (fsApi.statSync(source).size > 20 * 1024 * 1024) throw new AppError('template', 'That workbook is too large to use as a template.'); input = fsApi.readFileSync(source); } catch (e) { if (e instanceof AppError) throw e; throw new AppError('template', 'That template could not be read.'); }
    // made first, so a template that cannot be filled never asks where to put it
    let made;
    try { made = fillTemplate(input, wrapLedger(() => templateData(ledgerOf(), { money, ledgerId: book.id, today: today() })), { digitsOf: (c) => money.digits(c) }); }
    catch (e) { if (e && e.name === 'TemplateError') throw new AppError('template', e.message); throw e; }
    settings.addTemplate(source);
    const file = await dialogs.saveWorkbook(fileName(`${path.basename(source).replace(/\.xlsx$/i, '')} ${today()}`));
    if (!file) return { saved: false };
    if (sameFile(file, source)) throw new AppError('template', 'That would write over your template. Choose another name.');
    writeBook(file, made.bytes);
    return { saved: true, filled: made.filled };
  }

  return {
    'excel.templates': (a) => { new Args(a, 'excel.templates').done(); return templates().map((p, index) => ({ index, name: path.basename(p), folder: path.basename(path.dirname(p)) })); },
    'excel.fill': fillOwn,
    'excel.starter': async (a) => {
      const A = new Args(a, 'excel.starter'), book = booksOf(A); A.done();
      const bytes = starterTemplate({ currency: book.currency, digits: money.digits(book.currency), month: today().slice(0, 7), created: `${today()}T00:00:00Z` });
      const file = await dialogs.saveWorkbook('RT Abacus template.xlsx');
      if (!file) return { saved: false };
      writeBook(file, bytes); settings.addTemplate(file);
      return { saved: true };
    },
    'excel.export': async (a) => {
      const A = new Args(a, 'excel.export'), book = booksOf(A), which = A.oneOf('workbook', Object.keys(WORKBOOKS)), year = A.int('year', { min: 1970, max: 2999, optional: true }) ?? +today().slice(0, 4); A.done();
      const w = WORKBOOKS[which], now = today();
      if (w.business && book.kind !== 'business') throw new AppError('bad_request', 'The business book is for a business set of books.');
      // the business book is for the year it is asked for: up to today in this year, to the year's end otherwise
      const asOf = w.business && year !== +now.slice(0, 4) ? `${year}-12-31` : now;
      // made first, so a workbook that cannot be made never asks where to put it
      const bytes = wrapLedger(() => w.make(ledgerOf(), { money, ledgerId: book.id, year, today: now, asOf, created: `${now}T00:00:00Z` }));
      const file = await dialogs.saveWorkbook(`${book.name} - ${w.title}${w.year ? ` ${year}` : ` ${now}`}`.replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').trim() + '.xlsx');
      if (!file) return { saved: false };
      try { fsApi.writeFileSync(file, bytes); } catch { throw new AppError('save_failed', 'The workbook could not be saved there. Is it open in another program?'); }
      return { saved: true };
    },
    'budgets.view': (a) => { const A = new Args(a, 'budgets.view'), book = booksOf(A), month = monthArg(A); A.done(); return wrapLedger(() => budgets(book, month)); },
    'budget.set': (a) => {
      const A = new Args(a, 'budget.set'), book = booksOf(A), id = A.id('categoryId'), text = A.str('amountText', { max: 40, empty: true }); A.done();
      const c = ledgerOf().categories(book.id).find((x) => x.id === id); if (!c) throw new AppError('not_found', 'That category is no longer in the books.');
      const amount = text.trim() ? positive(text, book.currency) : null;
      const changed = wrapLedger(() => ledgerOf().setBudget(id, amount));
      return changed ? commit({ id }) : { id };
    },
    'graphs.view': (a) => {
      const A = new Args(a, 'graphs.view'), book = booksOf(A), kind = A.oneOf('kind', Object.keys(CHARTS)), months = A.int('months', { min: 1, max: 24 }), paper = A.bool('paper'); A.done();
      return wrapLedger(() => {
        const made = CHARTS[kind](book, months), theme = paper ? PAPER : undefined;
        const o = { title: made.title, categories: made.categories, series: made.series, currency: book.currency, money, locale, theme, legend: made.series.length > 1, hatch: true, includeZero: true };
        const empty = !made.categories.length || !made.series.length || made.series.every((s) => s.values.every((v) => v === 0n));
        const draw = made.kind === 'line' ? charts.lineChart : charts.barChart;
        return { svg: empty ? '' : draw(o), table: empty ? { columns: [], rows: [] } : charts.chartTable(o), notes: empty ? ['Nothing to show for this time yet.', ...made.notes] : made.notes, summary: '' };
      });
    },
    'graphs.projection': (a) => {
      const A = new Args(a, 'graphs.projection'), book = booksOf(A), months = A.int('months', { min: 1, max: 24 }), paper = A.bool('paper');
      return projection(A, book, months, paper ? PAPER : undefined);
    },
    // the page draws the picture; here it is only checked to be a picture and written where the person chooses
    'graphs.savePicture': async (a) => {
      const A = new Args(a, 'graphs.savePicture'), name = A.str('name', { max: 80 }), data = A.raw('data'); A.done();
      if (typeof data !== 'string' || data.length > 8 * 1024 * 1024) throw new AppError('bad_request', 'graphs.savePicture: the picture is too large.');
      const bytes = Buffer.from(data, 'base64'); if (bytes.length < 100 || !bytes.subarray(0, 8).equals(PNG)) throw new AppError('bad_request', 'graphs.savePicture: not a picture.');
      const file = await dialogs.savePicture(`${name.replace(/[^\p{L}\p{N} -]+/gu, ' ').trim() || 'chart'}.png`);
      if (!file) return { saved: false };
      try { fsApi.writeFileSync(file, bytes); } catch { throw new AppError('save_failed', 'The picture could not be saved there.'); }
      return { saved: true };
    },
  };
}

module.exports = { reportCommands };
