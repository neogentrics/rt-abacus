'use strict';
// Recon Ledger, part two: what is planned. Bills and subscriptions (with a repeat rule), the holidays a person lists, jobs and their shifts.
// This file is attached to the books by ledger.js (`attach`); it shares the books' data, their checks and their history.
//
// The rules the app can lean on:
//  - A bill is an amount (a whole number of the account's smallest unit, always positive) that falls due on the dates its repeat rule gives,
//    moved off weekends (before or after) and listed holidays. Each date the rule gives is an occurrence, named by its ORIGINAL date (`on`):
//    that name never changes, even when the bill is moved, so "skip this one" and "this one is 5 more" stay attached to the right occurrence.
//  - An occurrence can be skipped, moved, or given another amount without touching the rule. It can be marked paid, which makes a real
//    transaction (so balances stay true) and remembers which. A paid mark whose transaction was voided or removed counts as not paid.
//  - Reading what is due needs the schedule engine (recon-schedule): pass it to createLedger({ money, schedule }).
//  - Jobs and shifts are stored and checked here; working out pay from them comes in a later version.
//  - Changes to these records go in the history (who, when, before, after) but cannot be undone by `undo`, which is for transactions.

const MAX = Object.freeze({ bills: 1000, holidays: 400, jobs: 50, shifts: 200000, overrides: 4000 });
const BILL_KINDS = Object.freeze(['bill', 'subscription']), WEEKENDS = Object.freeze(['none', 'before', 'after']), JOB_KINDS = Object.freeze(['hourly', 'salary', 'gig']);
const RULE_TYPES = Object.freeze(['weekly', 'monthly', 'semimonthly', 'yearly', 'nthweekday']);
const SAVING_TYPES = Object.freeze(['checking', 'savings', 'cash']); // accounts that cannot go below zero: the funds-ready warning looks at these
const INT64 = (1n << 63n) - 1n;

function attach(api, c) {
  const { d, need, bad, text, isDay, isIntStr, isDec, clone, canon, now, newId, record, accounts, ledgers, categories, users, txs, schedule, money } = c;
  const actor = c.actor;
  d.bills = d.bills || []; d.holidays = d.holidays || []; d.jobs = d.jobs || []; d.shifts = d.shifts || [];
  const index = (list) => new Map(list.map((x) => [x.id, x]));
  let bills = index(d.bills), holidays = index(d.holidays), jobs = index(d.jobs), shifts = index(d.shifts);
  const needSchedule = () => { if (!schedule) throw bad('no_schedule', 'give createLedger the recon-schedule module to read what is due: createLedger({ money, schedule })'); return schedule; };
  const intIn = (v, lo, hi, label) => { if (!Number.isInteger(v) || v < lo || v > hi) throw bad('invalid', `${label} must be a whole number from ${lo} to ${hi}`); return v; };
  const dayOfMonth = (v, label) => (v === 'last' ? 'last' : intIn(v, 1, 31, label));
  const posAmount = (s, label) => { if (!isIntStr(s) || BigInt(s) <= 0n || BigInt(s) > INT64) throw bad('invalid', `${label} must be a whole number above zero`); return String(BigInt(s)); };
  const nonNegative = (s, label) => { if (!isIntStr(s) || BigInt(s) < 0n || BigInt(s) > INT64) throw bad('invalid', `${label} must be a whole number`); return String(BigInt(s)); };
  const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

  // ---- repeat rules, in plain data (days as YYYY-MM-DD), checked and put in one fixed shape ----
  function ruleOf(r, label = 'rule') {
    if (!r || typeof r !== 'object' || !RULE_TYPES.includes(r.type)) throw bad('invalid', `${label}: the repeat is one of ${RULE_TYPES.join(', ')}`);
    if (!isDay(r.start)) throw bad('invalid', `${label}: the first day must be a day`);
    const out = { type: r.type, start: r.start };
    if (r.type === 'weekly') out.every = intIn(r.every ?? 1, 1, 52, `${label}: every`);
    else if (r.type === 'monthly') { out.every = intIn(r.every ?? 1, 1, 12, `${label}: every`); out.day = dayOfMonth(r.day, `${label}: day`); }
    else if (r.type === 'semimonthly') { if (!Array.isArray(r.days) || r.days.length !== 2) throw bad('invalid', `${label}: twice a month needs two days`); out.days = r.days.map((x) => dayOfMonth(x, `${label}: day`)); if (out.days[0] === out.days[1]) throw bad('invalid', `${label}: the two days must differ`); out.every = intIn(r.every ?? 1, 1, 12, `${label}: every`); }
    else if (r.type === 'yearly') { out.every = intIn(r.every ?? 1, 1, 10, `${label}: every`); out.month = intIn(r.month, 1, 12, `${label}: month`); out.day = dayOfMonth(r.day, `${label}: day`); }
    else { out.every = intIn(r.every ?? 1, 1, 12, `${label}: every`); out.n = r.n; if (![-1, 1, 2, 3, 4].includes(r.n)) throw bad('invalid', `${label}: which week is 1 to 4, or -1 for the last`); out.weekday = intIn(r.weekday, 0, 6, `${label}: weekday`); }
    return out;
  }
  const engineRule = (r) => { const S = needSchedule(), o = { ...r, start: S.parse(r.start) }; return o; };

  // ---- holidays: days a person lists, so a bill due on one moves like it would on a weekend ----
  Object.assign(api, {
    addHoliday({ date, name } = {}, opt) {
      const by = actor(opt); if (d.holidays.length >= MAX.holidays) throw bad('limit'); if (!isDay(date)) throw bad('invalid', 'a holiday is a day');
      if (d.holidays.some((h) => h.date === date)) throw bad('invalid', 'that day is already a holiday');
      const h = { id: newId(), date, name: text(name, 100, 'name'), createdBy: by, createdAt: now() }; d.holidays.push(h); holidays.set(h.id, h); record(by, 'addHoliday', h.id, null, h, null); return h.id;
    },
    removeHoliday(id, opt) { const by = actor(opt), h = need(holidays, id, 'holiday'); d.holidays.splice(d.holidays.indexOf(h), 1); holidays.delete(id); record(by, 'removeHoliday', id, h, null, null); },
    holidays: () => clone(d.holidays.slice().sort((a, b) => (a.date < b.date ? -1 : 1))),
  });
  const holidayDays = () => new Set(d.holidays.map((h) => schedule.parse(h.date)));

  // ---- bills ----
  function cleanBill(b) { // returns a clean copy or throws; the one validator for adding, editing and checking
    const acct = need(accounts, b.accountId, 'account'), lg = need(ledgers, b.ledgerId, 'ledger');
    if (acct.ledgerId !== b.ledgerId) throw bad('invalid', 'the account is in another ledger');
    if (!BILL_KINDS.includes(b.kind)) throw bad('invalid', 'a bill or a subscription');
    if (!WEEKENDS.includes(b.weekend)) throw bad('invalid', 'weekend: none, before or after');
    if (b.categoryId !== null && b.categoryId !== undefined) { const cat = need(categories, b.categoryId, 'category'); if (cat.ledgerId !== b.ledgerId) throw bad('invalid', 'a category of another ledger'); }
    const out = { id: b.id, ledgerId: lg.id, name: text(b.name, 100, 'name', { required: true }), payee: text(b.payee, 200, 'payee'), kind: b.kind, accountId: acct.id, amount: posAmount(b.amount, 'amount'), categoryId: b.categoryId ?? null,
      rule: ruleOf(b.rule), weekend: b.weekend, fundsBufferDays: intIn(b.fundsBufferDays ?? 0, 0, 60, 'days before'), endedOn: null, overrides: [], paid: [] };
    if (b.endedOn !== null && b.endedOn !== undefined) { if (!isDay(b.endedOn) || b.endedOn < out.rule.start) throw bad('invalid', 'the last day must be a day on or after the first'); out.endedOn = b.endedOn; }
    if (!Array.isArray(b.overrides) || b.overrides.length > MAX.overrides) throw bad('invalid', 'overrides');
    const seen = new Set(); out.overrides = b.overrides.map((o) => {
      if (!isDay(o.on) || seen.has(o.on)) throw bad('invalid', 'an exception names a day, once'); seen.add(o.on); const e = { on: o.on };
      if (o.skip) { if (o.date !== undefined || o.amount !== undefined) throw bad('invalid', 'a skipped one has nothing else changed'); e.skip = true; return e; }
      if (o.date !== undefined) { if (!isDay(o.date)) throw bad('invalid', 'the new day must be a day'); e.date = o.date; }
      if (o.amount !== undefined) e.amount = posAmount(o.amount, 'the new amount'); if (e.date === undefined && e.amount === undefined) throw bad('invalid', 'an exception has to change something'); return e;
    }).sort((x, y) => (x.on < y.on ? -1 : 1));
    if (!Array.isArray(b.paid)) throw bad('invalid', 'paid'); const seenPaid = new Set();
    out.paid = b.paid.map((p) => { if (!isDay(p.on) || seenPaid.has(p.on) || typeof p.txId !== 'string') throw bad('invalid', 'a paid mark names a day once and a transaction'); seenPaid.add(p.on); return { on: p.on, txId: p.txId }; }).sort((x, y) => (x.on < y.on ? -1 : 1));
    for (const k of ['createdBy', 'createdAt', 'updatedAt']) out[k] = b[k]; return out;
  }
  const billSpec = (s, by) => { const at = now(); return { ...s, id: newId(), kind: s.kind || 'bill', weekend: s.weekend || 'none', fundsBufferDays: s.fundsBufferDays ?? 0, categoryId: s.categoryId ?? null, endedOn: null, overrides: [], paid: [], amount: typeof s.amount === 'bigint' ? String(s.amount) : 'x', createdBy: by, createdAt: at, updatedAt: at }; };
  const reindex = (b) => { d.bills[d.bills.findIndex((x) => x.id === b.id)] = b; bills.set(b.id, b); };

  // The occurrences whose effective day falls in [from, to]: { billId, on, date, amount, status, paidTxId, skipped, changed, readyBy, ... }
  function billItems(b, from, to) {
    const S = needSchedule(), hol = holidayDays(), a = S.parse(from), z = S.parse(to), rule = engineRule(b.rule), last = b.endedOn ? S.parse(b.endedOn) : Infinity;
    const originals = new Set(S.occurrences(rule, a - 30, z + 30).filter((x) => x <= last)); const ov = new Map(b.overrides.map((o) => [o.on, o]));
    for (const o of b.overrides) { const x = S.parse(o.on); if (x <= last && S.occurrences(rule, x, x).length) originals.add(x); }
    const out = [], acct = accounts.get(b.accountId);
    for (const x of [...originals].sort((p, q) => p - q)) {
      const on = S.show(x), o = ov.get(on); let eff;
      if (o && o.date) eff = S.parse(o.date); else eff = S.adjust(x, { weekend: b.weekend, holidays: hol });
      if (eff < a || eff > z) continue;
      const amount = BigInt(o && o.amount ? o.amount : b.amount), mark = b.paid.find((p) => p.on === on), t = mark ? txs.get(mark.txId) : null, paid = !!(t && t.status === 'active');
      out.push({ billId: b.id, ledgerId: b.ledgerId, name: b.name, payee: b.payee, kind: b.kind, accountId: b.accountId, categoryId: b.categoryId, currency: acct.currency, on, date: S.show(eff), amount,
        status: o && o.skip ? 'skipped' : paid ? 'paid' : 'due', paidTxId: paid ? mark.txId : null, paidDate: paid ? t.date : null, changed: !!o, readyBy: S.show(S.fundsReadyBy(eff, b.fundsBufferDays, { weekend: 'before', holidays: hol })) });
    }
    return out;
  }
  const occurs = (b, on) => { const S = needSchedule(), x = S.parse(on); return S.occurrences(engineRule(b.rule), x, x).length === 1; };

  Object.assign(api, {
    addBill(spec, opt) {
      const by = actor(opt); if (d.bills.length >= MAX.bills) throw bad('limit'); need(ledgers, spec?.ledgerId, 'ledger');
      const b = cleanBill(billSpec(spec, by)); d.bills.push(b); bills.set(b.id, b); record(by, 'addBill', b.id, null, b, null); return b.id;
    },
    editBill(id, patch, opt) {
      const by = actor(opt), b = need(bills, id, 'bill'); const allowed = ['name', 'payee', 'kind', 'accountId', 'amount', 'categoryId', 'rule', 'weekend', 'fundsBufferDays', 'endedOn'];
      for (const k of Object.keys(patch)) if (!allowed.includes(k)) throw bad('invalid', `${k} cannot be edited`);
      const cand = clone(b); for (const [k, v] of Object.entries(patch)) cand[k] = k === 'amount' ? (typeof v === 'bigint' ? String(v) : 'x') : v; cand.updatedAt = now();
      const next = cleanBill(cand); if (patch.rule) next.overrides = next.overrides.filter((o) => occurs(next, o.on)); // an exception for a day the new rule no longer has is dropped
      const before = {}, after = {}; for (const k of Object.keys(next)) if (k !== 'updatedAt' && JSON.stringify(b[k]) !== JSON.stringify(next[k])) { before[k] = clone(b[k]); after[k] = clone(next[k]); }
      if (!Object.keys(after).length) return null; reindex(next); return record(by, 'editBill', id, before, after, null);
    },
    endBill(id, on, opt) { return api.editBill(id, { endedOn: on }, opt); }, // after this day the bill no longer falls due; what was paid stays
    removeBill(id, opt) {
      const by = actor(opt), b = need(bills, id, 'bill'); if (b.paid.length) throw bad('has_history', 'this bill has payments on record: end it instead');
      d.bills.splice(d.bills.indexOf(b), 1); bills.delete(id); record(by, 'removeBill', id, b, null, null);
    },
    // Skip one, move one, or change one amount, without touching the rule. `change` is { skip: true } or { date, amount }; null puts it back.
    setException(billId, on, change, opt) {
      const by = actor(opt), b = need(bills, billId, 'bill'); if (!isDay(on)) throw bad('invalid', 'a day'); if (!occurs(b, on)) throw bad('not_found', `this bill does not fall due on ${on}`);
      if (b.paid.some((p) => p.on === on && txs.get(p.txId)?.status === 'active')) throw bad('invalid', 'that one is paid: mark it unpaid first');
      const cand = clone(b), others = cand.overrides.filter((o) => o.on !== on), was = cand.overrides.find((o) => o.on === on);
      cand.overrides = change ? [...others, { on, ...change }] : others; cand.updatedAt = now(); const next = cleanBill(cand);
      if (canon(was) === canon(next.overrides.find((o) => o.on === on))) return null; reindex(next);
      return record(by, 'setException', billId, { on, was: was || null }, { on, now: next.overrides.find((o) => o.on === on) || null }, null);
    },
    // Pay one: makes the transaction (negative, in the bill's account, in the bill's category) and remembers it. `date` is the day it was paid.
    markPaid(billId, on, { date, amount } = {}, opt) {
      const by = actor(opt), b = need(bills, billId, 'bill'); if (!isDay(on)) throw bad('invalid', 'a day');
      const to = b.overrides.find((o) => o.on === on)?.date || on, it = billItems(b, addDays(on < to ? on : to, -30), addDays(on > to ? on : to, 30)).find((x) => x.on === on); // a moved one may be far from its own day
      if (!it) throw bad('not_found', `this bill does not fall due on ${on}`); if (it.status === 'skipped') throw bad('invalid', 'that one is skipped'); if (it.status === 'paid') throw bad('invalid', 'already paid');
      const paidAmount = amount === undefined ? it.amount : amount; if (typeof paidAmount !== 'bigint' || paidAmount <= 0n) throw bad('invalid', 'the amount paid must be a BigInt above zero');
      const txId = api.addTransaction({ type: 'entry', accountId: b.accountId, date: date || it.date, amount: -paidAmount, splits: [{ categoryId: b.categoryId, amount: -paidAmount }], payee: b.payee || b.name, memo: `Bill: ${b.name}`, refs: undefined }, { by });
      const cand = clone(b); cand.paid = [...cand.paid.filter((p) => p.on !== on), { on, txId }]; cand.updatedAt = now(); reindex(cleanBill(cand));
      record(by, 'markPaid', billId, null, { on, txId }, null); return txId;
    },
    unmarkPaid(billId, on, opt) {
      const by = actor(opt), b = need(bills, billId, 'bill'), mark = b.paid.find((p) => p.on === on); if (!mark) throw bad('not_found', 'that one is not marked paid');
      const t = txs.get(mark.txId); if (t && t.status === 'active') api.voidTransaction(mark.txId, `Marked unpaid: ${b.name}`, { by });
      const cand = clone(b); cand.paid = cand.paid.filter((p) => p.on !== on); cand.updatedAt = now(); reindex(cleanBill(cand)); record(by, 'unmarkPaid', billId, mark, null, null);
    },
    bills: (ledgerId) => clone(d.bills.filter((b) => !ledgerId || b.ledgerId === ledgerId)),
    getBill: (id) => clone(need(bills, id, 'bill')),
    // Every bill's occurrences with an effective day in [from, to], oldest first. `today` (a day) marks what is overdue.
    upcoming({ ledgerId, from, to, today, includeSkipped = true } = {}) {
      if (!isDay(from) || !isDay(to) || from > to) throw bad('invalid', 'from and to are days'); if (today !== undefined && !isDay(today)) throw bad('invalid', 'today is a day');
      const out = []; for (const b of d.bills) if (!ledgerId || b.ledgerId === ledgerId) for (const it of billItems(b, from, to)) { if (!includeSkipped && it.status === 'skipped') continue; it.overdue = !!today && it.status === 'due' && it.date < today; out.push(it); }
      return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    },
    // Where the money will not be there: for each unpaid bill, would its account hold it on the day it falls due, after the unpaid bills before it?
    // A warning is `active` once today is on or after the bill's funds-ready day (due day minus its "days before"). Credit and loan accounts are left out.
    fundsWarnings({ ledgerId, today, horizonDays = 60 } = {}) {
      if (!isDay(today)) throw bad('invalid', 'today is a day'); const S = needSchedule(), items = api.upcoming({ ledgerId, from: addDays(today, -90), to: addDays(today, horizonDays), today }).filter((i) => i.status === 'due');
      const committed = new Map(), out = [];
      // pay still to come (after today) that should be in the account by the day a bill falls due
      const pay = d.jobs.length ? api.payouts({ ledgerId, from: addDays(today, 1), to: addDays(today, horizonDays), today }).filter((p) => p.status === 'expected' && p.accountId && p.expected > 0n) : [];
      for (const it of items) {
        const acct = accounts.get(it.accountId); if (!SAVING_TYPES.includes(acct.type)) continue;
        const coming = pay.filter((p) => p.accountId === it.accountId && p.payDate <= it.date).reduce((n, p) => n + p.expected, 0n);
        const asOf = it.date > today ? it.date : today, have = api.balance(it.accountId, { asOf }) + coming - (committed.get(it.accountId) || 0n); committed.set(it.accountId, (committed.get(it.accountId) || 0n) + it.amount);
        if (have < it.amount) out.push({ billId: it.billId, name: it.name, on: it.on, date: it.date, readyBy: it.readyBy, accountId: it.accountId, currency: it.currency, amount: it.amount, available: have, expectedPay: coming, shortBy: it.amount - have, active: today >= it.readyBy, overdue: it.overdue });
      }
      return out;
    },
    // What to put aside each month so every bill is covered: the next 12 months of each bill, divided by 12 and rounded UP so the pot is never short.
    setAside({ ledgerId, today } = {}) {
      if (!isDay(today)) throw bad('invalid', 'today is a day'); const end = addDays(`${+today.slice(0, 4) + 1}${today.slice(4)}`.replace(/^(\d{4})-02-29$/, '$1-02-28'), -1);
      const items = [], totals = {};
      for (const b of d.bills) {
        if (ledgerId && b.ledgerId !== ledgerId) continue; const list = billItems(b, today, end).filter((i) => i.status !== 'skipped'); if (!list.length) continue;
        const yearly = list.reduce((s, i) => s + i.amount, 0n), perMonth = (yearly + 11n) / 12n, cur = accounts.get(b.accountId).currency;
        items.push({ billId: b.id, name: b.name, kind: b.kind, currency: cur, times: list.length, yearly, perMonth, sparse: list.length <= 4 }); const t = (totals[cur] = totals[cur] || { yearly: 0n, perMonth: 0n }); t.yearly += yearly; t.perMonth += perMonth;
      }
      return { items, totals };
    },
  });

  // ---- jobs and shifts: stored and checked here; pay is worked out later ----
  const decimalOk = (s, label, max) => { if (!isDec(s) && s !== '0') throw bad('invalid', `${label} must be a number`); if (max !== undefined && Number(s) > max) throw bad('invalid', `${label} is too large`); return s; };
  function cleanJob(j) {
    const lg = need(ledgers, j.ledgerId, 'ledger'); if (!JOB_KINDS.includes(j.kind)) throw bad('invalid', 'a job is hourly, salary or gig');
    const out = { id: j.id, ledgerId: lg.id, name: text(j.name, 100, 'name', { required: true }), employer: text(j.employer, 200, 'employer'), kind: j.kind, rate: posAmount(j.rate, 'the rate'), tipsEnabled: !!j.tipsEnabled, depositAccountId: null };
    if (j.depositAccountId) { const a = need(accounts, j.depositAccountId, 'account'); if (a.ledgerId !== lg.id) throw bad('invalid', 'the deposit account is in another ledger'); out.depositAccountId = a.id; }
    const ot = j.overtime || {}; out.overtime = { enabled: !!ot.enabled, afterHours: decimalOk(ot.afterHours ?? '40', 'overtime after hours', 168), multiplier: decimalOk(ot.multiplier ?? '1.5', 'overtime multiplier', 10) };
    const ne = j.nightExtra || {}; const time = (t, label) => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) throw bad('invalid', `${label} must be a time like 22:00`); return t; };
    out.nightExtra = { enabled: !!ne.enabled, perHour: nonNegative(ne.perHour ?? '0', 'the night extra per hour'), from: time(ne.from ?? '22:00', 'night from'), to: time(ne.to ?? '06:00', 'night to') };
    out.payRule = ruleOf(j.payRule, 'pay period'); out.payLagDays = intIn(j.payLagDays ?? 0, 0, 60, 'days from period end to pay day'); if (!WEEKENDS.includes(j.weekend ?? 'before')) throw bad('invalid', 'weekend: none, before or after'); out.weekend = j.weekend ?? 'before';
    const po = j.payout || { mode: 'direct' }; if (!['direct', 'instant'].includes(po.mode)) throw bad('invalid', 'payout is direct or instant');
    out.payout = { mode: po.mode }; if (po.mode === 'instant') { const f = po.fee || {}; if (!['flat', 'percent'].includes(f.type)) throw bad('invalid', 'the instant pay fee is flat or a percent'); out.payout.fee = f.type === 'flat' ? { type: 'flat', value: nonNegative(f.value, 'a flat fee') } : { type: 'percent', value: decimalOk(f.value, 'the fee percent', 100) }; }
    out.takeHome = null; if (j.takeHome) { const t = j.takeHome; if (!['amount', 'percent'].includes(t.type)) throw bad('invalid', 'take-home is an amount or a percent'); out.takeHome = t.type === 'amount' ? { type: 'amount', value: posAmount(t.value, 'take-home') } : { type: 'percent', value: decimalOk(t.value, 'take-home percent', 100) }; }
    out.endedOn = null; if (j.endedOn !== null && j.endedOn !== undefined) { if (!isDay(j.endedOn)) throw bad('invalid', 'the last day must be a day'); out.endedOn = j.endedOn; }
    out.weekStart = intIn(j.weekStart ?? 1, 0, 6, 'the first day of the work week'); out.tipsInPay = j.tipsInPay !== false; out.categoryId = null;
    if (j.categoryId) { const cat = need(categories, j.categoryId, 'category'); if (cat.ledgerId !== lg.id) throw bad('invalid', 'a category of another ledger'); out.categoryId = cat.id; }
    const marks = j.received ?? []; if (!Array.isArray(marks)) throw bad('invalid', 'received'); const seenPay = new Set();
    out.received = marks.map((r) => { if (!isDay(r.on) || seenPay.has(r.on) || typeof r.txId !== 'string') throw bad('invalid', 'a received mark names a day once and a transaction'); seenPay.add(r.on); return { on: r.on, txId: r.txId, made: Boolean(r.made) }; });
    for (const k of ['createdBy', 'createdAt', 'updatedAt']) out[k] = j[k]; return out;
  }
  function cleanShift(s) {
    jobs = index(d.jobs); const job = need(jobs, s.jobId, 'job'); if (!isDay(s.date)) throw bad('invalid', 'a shift is on a day');
    const out = { id: s.id, jobId: job.id, date: s.date, minutes: intIn(s.minutes ?? 0, 0, 1440, 'minutes worked'), nightMinutes: intIn(s.nightMinutes ?? 0, 0, 1440, 'night minutes'), gigs: intIn(s.gigs ?? 0, 0, 1000, 'gigs'), tips: '0', memo: text(s.memo, 500, 'memo') };
    if (out.nightMinutes > out.minutes) throw bad('invalid', 'night minutes cannot be more than the minutes worked');
    if (s.tips !== undefined && s.tips !== null) { if (!isIntStr(s.tips) || BigInt(s.tips) < 0n || BigInt(s.tips) > INT64) throw bad('invalid', 'tips must be a whole number'); out.tips = String(BigInt(s.tips)); }
    if (out.tips !== '0' && !job.tipsEnabled) throw bad('invalid', 'this job does not take tips');
    if (!out.minutes && !out.gigs && out.tips === '0') throw bad('invalid', 'a shift needs time, gigs or tips');
    for (const k of ['createdBy', 'createdAt', 'updatedAt']) out[k] = s[k]; return out;
  }
  const money64 = (v) => (typeof v === 'bigint' ? String(v) : v);
  Object.assign(api, {
    addJob(spec, opt) {
      const by = actor(opt); if (d.jobs.length >= MAX.jobs) throw bad('limit'); const at = now();
      const j = cleanJob({ ...spec, id: newId(), rate: money64(spec.rate), takeHome: spec.takeHome && { ...spec.takeHome, value: money64(spec.takeHome.value) }, payout: spec.payout && spec.payout.fee ? { ...spec.payout, fee: { ...spec.payout.fee, value: money64(spec.payout.fee.value) } } : spec.payout, nightExtra: spec.nightExtra && { ...spec.nightExtra, perHour: money64(spec.nightExtra.perHour) }, createdBy: by, createdAt: at, updatedAt: at, received: [] });
      d.jobs.push(j); jobs.set(j.id, j); record(by, 'addJob', j.id, null, j, null); return j.id;
    },
    editJob(id, patch, opt) {
      // amounts arrive as BigInt and are turned into text before anything is copied
      const given = { ...patch }; if ('rate' in given) given.rate = money64(given.rate);
      if (given.takeHome) given.takeHome = { ...given.takeHome, value: money64(given.takeHome.value) }; if (given.payout && given.payout.fee) given.payout = { ...given.payout, fee: { ...given.payout.fee, value: money64(given.payout.fee.value) } };
      if (given.nightExtra) given.nightExtra = { ...given.nightExtra, perHour: money64(given.nightExtra.perHour) };
      const by = actor(opt); jobs = index(d.jobs); const j = need(jobs, id, 'job'), cand = { ...clone(j), ...clone(given), updatedAt: now() };
      for (const k of ['id', 'ledgerId', 'createdBy', 'createdAt', 'received']) if (k in patch) throw bad('invalid', `${k} cannot be edited`);
      const next = cleanJob(cand), before = {}, after = {}; for (const k of Object.keys(next)) if (k !== 'updatedAt' && JSON.stringify(j[k]) !== JSON.stringify(next[k])) { before[k] = clone(j[k]); after[k] = clone(next[k]); }
      if (!Object.keys(after).length) return null; d.jobs[d.jobs.indexOf(j)] = next; jobs.set(id, next); return record(by, 'editJob', id, before, after, null);
    },
    endJob(id, on, opt) { return api.editJob(id, { endedOn: on }, opt); },
    removeJob(id, opt) { const by = actor(opt); jobs = index(d.jobs); const j = need(jobs, id, 'job'); if (d.shifts.some((s) => s.jobId === id) || j.received.length) throw bad('has_history', 'this job has shifts or pay on record: end it instead'); d.jobs.splice(d.jobs.indexOf(j), 1); jobs.delete(id); record(by, 'removeJob', id, j, null, null); },
    jobs: (ledgerId) => clone(d.jobs.filter((j) => !ledgerId || j.ledgerId === ledgerId)),
    addShift(spec, opt) {
      const by = actor(opt); if (d.shifts.length >= MAX.shifts) throw bad('limit'); const at = now(), s = cleanShift({ ...spec, id: newId(), tips: money64(spec.tips), createdBy: by, createdAt: at, updatedAt: at });
      d.shifts.push(s); shifts.set(s.id, s); record(by, 'addShift', s.id, null, s, null); return s.id;
    },
    editShift(id, patch, opt) {
      const by = actor(opt), s = need(shifts, id, 'shift'); for (const k of Object.keys(patch)) if (!['date', 'minutes', 'nightMinutes', 'gigs', 'tips', 'memo'].includes(k)) throw bad('invalid', `${k} cannot be edited`);
      const next = cleanShift({ ...clone(s), ...patch, tips: 'tips' in patch ? money64(patch.tips) : s.tips, updatedAt: now() }), before = {}, after = {};
      for (const k of Object.keys(next)) if (k !== 'updatedAt' && JSON.stringify(s[k]) !== JSON.stringify(next[k])) { before[k] = s[k]; after[k] = next[k]; } if (!Object.keys(after).length) return null;
      d.shifts[d.shifts.indexOf(s)] = next; shifts.set(id, next); return record(by, 'editShift', id, before, after, null);
    },
    removeShift(id, opt) { const by = actor(opt), s = need(shifts, id, 'shift'); d.shifts.splice(d.shifts.indexOf(s), 1); shifts.delete(id); record(by, 'removeShift', id, s, null, null); },
    shifts({ jobId, from, to } = {}) { return clone(d.shifts.filter((s) => (!jobId || s.jobId === jobId) && (!from || s.date >= from) && (!to || s.date <= to)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))); },
  });

  // ---- keeping the links true when a transaction goes away ----
  api._unlinkPaid = (txId) => {
    for (const b of d.bills) if (b.paid.some((p) => p.txId === txId)) reindex({ ...b, paid: b.paid.filter((p) => p.txId !== txId) });
    d.jobs.forEach((j, i) => { if (j.received.some((r) => r.txId === txId)) { d.jobs[i] = { ...j, received: j.received.filter((r) => r.txId !== txId) }; jobs.set(j.id, d.jobs[i]); } });
  };

  // ---- the part of the books' check that covers these records ----
  api._checkPlans = (add) => {
    const seen = new Set();
    for (const [name, list] of [['bill', d.bills], ['holiday', d.holidays], ['job', d.jobs], ['shift', d.shifts]]) for (const x of list) { if (!x || typeof x.id !== 'string' || seen.has(x.id)) add('bad_id', String(x && x.id), `a ${name} with a missing or repeated id`); else seen.add(x.id); }
    const reg = (map, list) => { map.clear(); for (const x of list) map.set(x.id, x); };
    reg(bills, d.bills); reg(holidays, d.holidays); reg(jobs, d.jobs); reg(shifts, d.shifts);
    for (const h of d.holidays) if (!isDay(h.date)) add('bad_holiday', h.id, 'a holiday that is not a day');
    for (const b of d.bills) {
      try { const v = cleanBill(b); if (canon(v) !== canon(b)) add('not_normal', b.id, 'a bill has unexpected fields'); } catch (e) { add('bad_bill', b.id, e.message); continue; }
      if (!users.has(b.createdBy)) add('bad_ref', b.id, 'unknown user');
      for (const p of b.paid) { const t = txs.get(p.txId); if (!t) add('bad_ref', b.id, 'paid mark for a transaction that is gone'); else if (t.type !== 'entry') add('bad_ref', b.id, 'paid mark that is not a payment'); } // it may have been paid from another account than the bill's usual one
    }
    for (const j of d.jobs) { try { const v = cleanJob(j); if (canon(v) !== canon(j)) add('not_normal', j.id, 'a job has unexpected fields'); for (const r of v.received) if (txs.get(r.txId)?.type !== 'entry') add('bad_ref', j.id, 'pay marked for a transaction that is gone'); } catch (e) { add('bad_job', j.id, e.message); } if (!users.has(j.createdBy)) add('bad_ref', j.id, 'unknown user'); }
    for (const s of d.shifts) { try { const v = cleanShift(s); if (canon(v) !== canon(s)) add('not_normal', s.id, 'a shift has unexpected fields'); } catch (e) { add('bad_shift', s.id, e.message); } if (!users.has(s.createdBy)) add('bad_ref', s.id, 'unknown user'); }
  };
}

module.exports = { attach, RULE_TYPES, BILL_KINDS, JOB_KINDS, WEEKENDS, MAX };
