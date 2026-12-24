'use strict';
// Recon Ledger: the books themselves. Users, ledgers (personal or business), accounts, categories, transactions, and (plans.js) bills,
// holidays, jobs and shifts, in plain memory,
// with a history of every change and an undo. No disk, no network, no packages. The app saves `toBytes()` through recon-vault.
//
// The rules the rest of the app can lean on:
//  - An amount is a BigInt count of the smallest unit of its account's currency (see recon-money); in the file it is a decimal string.
//  - One account holds one currency. An entry may also keep the ORIGINAL currency and amount it was earned in, with the rate record
//    of that day. A transfer between accounts of two currencies keeps both amounts, and the rate if there was one.
//  - A transaction is an entry (one account, split across categories) or a transfer (two accounts, which may be in two ledgers: that is
//    how a business pays its owner). The splits of an entry always add up to its amount. A transfer always takes out of one account and
//    puts into another.
//  - "Delete" voids: the transaction stays, marked, and drops out of balances and totals. Purging is a separate, deliberate act.
//  - Every change is a history entry (who, when, what was there before and after). The newest change to a transaction can be undone.
//  - A transaction may carry `refs`: the bank's own ids for it (1 to 4 texts), so a later import can tell it has been seen.
//  - A file is only accepted if `check()` finds nothing wrong with it. A damaged or hand-edited file is refused, never half-loaded.

const crypto = require('node:crypto');

const RULE_TEXT = 100, RULE_LIMIT = 2000;
const FORMAT = 'rt-ledger', VERSION = 3; // 2 added bills, holidays, jobs and shifts; 3 added what pay needs on a job; older files are brought up when opened
const LIMITS = Object.freeze({ maxBytes: 200 * 1024 * 1024, name: 100, payee: 200, memo: 2000, splits: 100, transactions: 2000000, users: 20, ledgers: 50, accounts: 500, categories: 2000 });
const ACCOUNT_TYPES = Object.freeze(['checking', 'savings', 'cash', 'credit', 'loan', 'other']);
const LEDGER_KINDS = Object.freeze(['personal', 'business']);
const RATE_SOURCES = Object.freeze(['ecb', 'erapi', 'fawaz', 'manual', 'identity']);
const INT64 = (1n << 63n) - 1n;

class LedgerError extends Error { constructor(code, message, details) { super(message || code); this.name = 'LedgerError'; this.code = code; if (details) this.details = details; } }
const bad = (code, msg, details) => new LedgerError(code, msg, details);

const isDay = (s) => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const t = Date.parse(`${s}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s; }; // month 13 is "not a day", not a crash
const isDec = (s) => typeof s === 'string' && /^\d+(\.\d+)?$/.test(s) && /[1-9]/.test(s);
const isIntStr = (s) => typeof s === 'string' && /^-?\d+$/.test(s) && !/^-?0\d/.test(s) && s !== '-0';
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((key) => [key, v[key]])) : v)); // same data, key order ignored
function text(v, max, label, { required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad('invalid', `${label} must be text`);
  const t = v.trim();
  if (required && !t) throw bad('invalid', `${label} is needed`);
  if (t.length > max) throw bad('invalid', `${label} is longer than ${max} characters`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(t)) throw bad('invalid', `${label} has control characters`);
  return t;
}

function emptyData(newId, now) {
  return { format: FORMAT, version: VERSION, id: newId(), createdAt: now(), users: [], ledgers: [], accounts: [], categories: [], transactions: [], history: [], bills: [], holidays: [], jobs: [], shifts: [] };
}

function createLedger({ money, now = () => new Date().toISOString(), newId = () => crypto.randomUUID(), data, schedule } = {}) {
  if (!money) { try { money = require('./money'); } catch { throw bad('no_money', 'give createLedger the recon-money module: createLedger({ money })'); } }
  const d = data || emptyData(newId, now);
  if (!data) d.users.push({ id: newId(), name: 'Me', createdAt: now() });

  // ---- lookups (built once, kept up to date by the operations below) ----
  const byId = (list) => new Map(list.map((x) => [x.id, x]));
  let users = byId(d.users), ledgers = byId(d.ledgers), accounts = byId(d.accounts), categories = byId(d.categories), txs = byId(d.transactions);
  const need = (map, id, what) => { const x = map.get(id); if (!x) throw bad('not_found', `no such ${what}: ${id}`); return x; };
  const S = (b) => b.toString();
  const amountOk = (a, label = 'amount') => { if (typeof a !== 'bigint') throw bad('invalid', `${label} must be a BigInt`); if (a === 0n) throw bad('invalid', `${label} cannot be zero`); if (a > INT64 || a < -INT64) throw bad('invalid', `${label} does not fit 64 bits`); return a; };
  const curOk = (c) => { try { money.digits(c); } catch { throw bad('invalid', `unknown currency: ${c}`); } return c; };
  const actor = (opt) => { const by = opt?.by ?? d.users[0]?.id; need(users, by, 'user'); return by; };

  function record(by, op, target, before, after, undo) {
    d.history.push({ seq: d.history.length + 1, at: now(), by, op, target, before: clone(before), after: clone(after), undo: undo ? clone(undo) : null });
    return d.history.length;
  }

  // ---- transactions: one validator for adding, editing and checking ----
  function rateRecord(r, label) {
    if (r === undefined || r === null) return undefined;
    if (!isDec(r.rate) || !RATE_SOURCES.includes(r.source) || !isDay(r.rateDate)) throw bad('invalid', `${label}: a rate record needs rate, source and rateDate`);
    const out = { rate: r.rate, source: r.source, rateDate: r.rateDate };
    if (r.requestedDay !== undefined) { if (!isDay(r.requestedDay)) throw bad('invalid', `${label}: bad requestedDay`); out.requestedDay = r.requestedDay; }
    if (r.attribution) out.attribution = text(r.attribution, 200, 'attribution');
    return out;
  }
  function validateTx(t) { // returns a clean copy or throws
    if (!isDay(t.date)) throw bad('invalid', `not a day: ${t.date}`);
    if (!['active', 'void'].includes(t.status)) throw bad('invalid', 'bad status');
    const out = { id: t.id, type: t.type, date: t.date, payee: text(t.payee, LIMITS.payee, 'payee'), memo: text(t.memo, LIMITS.memo, 'memo'), cleared: !!t.cleared, status: t.status };
    if (t.status === 'void') out.voidReason = text(t.voidReason, LIMITS.memo, 'void reason');
    if (t.refs !== undefined) { // the bank's own ids for this transaction (an OFX FITID, a statement reference): how a re-import knows it has seen it
      if (!Array.isArray(t.refs) || t.refs.length < 1 || t.refs.length > 4) throw bad('invalid', 'refs is a list of 1 to 4 texts');
      const seenRefs = new Set(); out.refs = t.refs.map((r) => { const v = text(r, 200, 'ref', { required: true }); if (seenRefs.has(v)) throw bad('invalid', 'the same ref twice'); seenRefs.add(v); return v; });
    }
    for (const k of ['createdBy', 'createdAt', 'updatedAt']) out[k] = t[k];
    if (t.type === 'entry') {
      const acct = need(accounts, t.accountId, 'account'); if (!isIntStr(t.amount)) throw bad('invalid', 'amount must be a whole number');
      const amount = amountOk(BigInt(t.amount));
      if (!['normal', 'opening'].includes(t.kind)) throw bad('invalid', 'bad kind');
      if (acct.closedOn && t.date > acct.closedOn) throw bad('account_closed', `${acct.name} was closed on ${acct.closedOn}`);
      if (!Array.isArray(t.splits) || t.splits.length < 1 || t.splits.length > LIMITS.splits) throw bad('invalid', 'an entry needs between 1 and 100 splits');
      let sum = 0n; const splits = t.splits.map((s) => {
        if (s.categoryId !== null && s.categoryId !== undefined) { const c = need(categories, s.categoryId, 'category'); if (c.ledgerId !== acct.ledgerId) throw bad('invalid', 'a category of another ledger'); }
        if (!isIntStr(s.amount)) throw bad('invalid', 'a split amount must be a whole number'); const a = amountOk(BigInt(s.amount), 'split amount'); sum += a; return { categoryId: s.categoryId ?? null, amount: S(a) };
      });
      if (sum !== amount) throw bad('split_sum', `the splits add up to ${sum}, not ${amount}`);
      Object.assign(out, { kind: t.kind, accountId: t.accountId, amount: S(amount), splits });
      if (t.original) {
        const o = t.original, oc = curOk(o.currency); if (oc === acct.currency) throw bad('invalid', 'the original currency is the account currency: leave original out');
        if (!isIntStr(o.amount)) throw bad('invalid', 'original amount must be a whole number'); const oa = amountOk(BigInt(o.amount), 'original amount'); if ((oa < 0n) !== (amount < 0n)) throw bad('invalid', 'original and account amounts must have the same sign');
        out.original = { currency: oc, amount: S(oa), rate: rateRecord(o.rate, 'original') };
        if (!out.original.rate) delete out.original.rate;
      }
    } else if (t.type === 'transfer') {
      if (!Array.isArray(t.legs) || t.legs.length !== 2) throw bad('invalid', 'a transfer has two legs');
      const [a, b] = t.legs.map((l, i) => { const ac = need(accounts, l.accountId, 'account'); if (!isIntStr(l.amount)) throw bad('invalid', 'leg amount must be a whole number'); const amt = amountOk(BigInt(l.amount), 'leg amount');
        if (ac.closedOn && t.date > ac.closedOn) throw bad('account_closed', `${ac.name} was closed on ${ac.closedOn}`); return { ac, amt, i }; });
      if (a.ac.id === b.ac.id) throw bad('invalid', 'a transfer needs two different accounts');
      if (a.amt > 0n || b.amt < 0n) throw bad('invalid', 'a transfer takes out of the first account (negative) and puts into the second (positive)');
      if (a.ac.currency === b.ac.currency && -a.amt !== b.amt) throw bad('invalid', 'the two sides of a same-currency transfer must match');
      out.legs = [{ accountId: a.ac.id, amount: S(a.amt) }, { accountId: b.ac.id, amount: S(b.amt) }];
      const r = rateRecord(t.rate, 'transfer'); if (r) { if (a.ac.currency === b.ac.currency) throw bad('invalid', 'a rate on a same-currency transfer'); out.rate = r; }
    } else throw bad('invalid', 'a transaction is an entry or a transfer');
    return out;
  }
  function stamp(t, by) { const at = now(); return { ...t, id: t.id || newId(), createdBy: t.createdBy || by, createdAt: t.createdAt || at, updatedAt: at }; }
  function normaliseNew(spec, by) {
    const base = { type: spec.type, date: spec.date, payee: spec.payee, memo: spec.memo, cleared: spec.cleared, status: 'active', refs: spec.refs };
    if (spec.type === 'transfer') return stamp({ ...base, legs: [{ accountId: spec.from?.accountId, amount: spec.from && typeof spec.from.amount === 'bigint' ? S(spec.from.amount) : 'x' }, { accountId: spec.to?.accountId, amount: spec.to && typeof spec.to.amount === 'bigint' ? S(spec.to.amount) : 'x' }], rate: spec.rate }, by);
    if (spec.type !== 'entry') throw bad('invalid', 'a transaction is an entry or a transfer');
    if (typeof spec.amount !== 'bigint') throw bad('invalid', 'amount must be a BigInt');
    const splits = (spec.splits || [{ categoryId: null, amount: spec.amount }]).map((s) => ({ categoryId: s.categoryId ?? null, amount: typeof s.amount === 'bigint' ? S(s.amount) : 'x' }));
    const o = spec.original ? { currency: spec.original.currency, amount: typeof spec.original.amount === 'bigint' ? S(spec.original.amount) : 'x', rate: spec.original.rate } : undefined;
    return stamp({ ...base, kind: spec.kind || 'normal', accountId: spec.accountId, amount: S(spec.amount), splits, original: o }, by);
  }

  const api = {
    // ---------- structure ----------
    addUser(name, opt) { const by = actor(opt); if (d.users.length >= LIMITS.users) throw bad('limit'); const u = { id: newId(), name: text(name, LIMITS.name, 'name', { required: true }), createdAt: now() }; d.users.push(u); users.set(u.id, u); record(by, 'addUser', u.id, null, u); return u.id; },
    addLedger({ name, kind = 'personal', currency = 'USD', fiscalYearStartMonth = 1 } = {}, opt) {
      const by = actor(opt); if (d.ledgers.length >= LIMITS.ledgers) throw bad('limit');
      if (!LEDGER_KINDS.includes(kind)) throw bad('invalid', 'a ledger is personal or business'); if (!Number.isInteger(fiscalYearStartMonth) || fiscalYearStartMonth < 1 || fiscalYearStartMonth > 12) throw bad('invalid', 'year start month is 1 to 12');
      const l = { id: newId(), name: text(name, LIMITS.name, 'name', { required: true }), kind, currency: curOk(currency), fiscalYearStartMonth, createdBy: by, createdAt: now() };
      d.ledgers.push(l); ledgers.set(l.id, l); record(by, 'addLedger', l.id, null, l); return l.id;
    },
    // Rename a set of books or move the month its year starts in. Its kind and currency stay: figures were entered on the strength of them.
    updateLedger(id, { name, fiscalYearStartMonth } = {}, opt) {
      const by = actor(opt), l = need(ledgers, id, 'ledger'), next = { name: name === undefined ? l.name : text(name, LIMITS.name, 'name', { required: true }), fiscalYearStartMonth: fiscalYearStartMonth === undefined ? l.fiscalYearStartMonth : fiscalYearStartMonth };
      if (!Number.isInteger(next.fiscalYearStartMonth) || next.fiscalYearStartMonth < 1 || next.fiscalYearStartMonth > 12) throw bad('invalid', 'year start month is 1 to 12');
      const before = {}, after = {}; for (const k of ['name', 'fiscalYearStartMonth']) if (l[k] !== next[k]) { before[k] = l[k]; after[k] = next[k]; }
      if (!Object.keys(after).length) return null; Object.assign(l, after); return record(by, 'updateLedger', id, before, after);
    },
    // Only a set with no accounts, bills or jobs can go, and never the last one. Its categories and rules go with it.
    removeLedger(id, opt) {
      const by = actor(opt), l = need(ledgers, id, 'ledger');
      if (d.ledgers.length === 1) throw bad('last_ledger', 'the books need at least one set');
      const accounts_ = new Set(d.accounts.filter((a) => a.ledgerId === id).map((a) => a.id));
      if (accounts_.size || (d.jobs || []).some((j) => j.ledgerId === id) || (d.bills || []).some((b) => b.ledgerId === id)) throw bad('ledger_in_use', `${l.name} has accounts in it, so it cannot be deleted`);
      for (const c of d.categories.filter((c) => c.ledgerId === id)) categories.delete(c.id);
      d.categories = d.categories.filter((c) => c.ledgerId !== id); if (d.rules) d.rules = d.rules.filter((r) => r.ledgerId !== id);
      d.ledgers.splice(d.ledgers.indexOf(l), 1); ledgers.delete(id); return record(by, 'removeLedger', id, l, null);
    },
    addAccount({ ledgerId, name, type = 'checking', currency, openedOn, openingBalance = 0n } = {}, opt) {
      const by = actor(opt), lg = need(ledgers, ledgerId, 'ledger'); if (d.accounts.length >= LIMITS.accounts) throw bad('limit');
      if (!ACCOUNT_TYPES.includes(type)) throw bad('invalid', `account type must be one of ${ACCOUNT_TYPES.join(', ')}`); if (!isDay(openedOn)) throw bad('invalid', 'openedOn must be a day');
      if (typeof openingBalance !== 'bigint') throw bad('invalid', 'openingBalance must be a BigInt');
      const a = { id: newId(), ledgerId, name: text(name, LIMITS.name, 'name', { required: true }), type, currency: curOk(currency || lg.currency), openedOn, closedOn: null, createdBy: by, createdAt: now() };
      d.accounts.push(a); accounts.set(a.id, a); record(by, 'addAccount', a.id, null, a);
      if (openingBalance !== 0n) api.addTransaction({ type: 'entry', kind: 'opening', accountId: a.id, date: openedOn, amount: openingBalance, payee: 'Opening balance' }, { by, _noUndo: true });
      return a.id;
    },
    closeAccount(id, on, opt) { const by = actor(opt), a = need(accounts, id, 'account'); if (!isDay(on)) throw bad('invalid', 'a day'); if (d.transactions.some((t) => t.date > on && (t.type === 'entry' ? t.accountId === id : t.legs.some((l) => l.accountId === id)))) throw bad('account_has_later_transactions', `${a.name} has transactions after ${on}`); const before = { closedOn: a.closedOn }; a.closedOn = on; record(by, 'closeAccount', id, before, { closedOn: on }); },
    addCategory({ ledgerId, name, kind = 'expense', parentId = null } = {}, opt) {
      const by = actor(opt); need(ledgers, ledgerId, 'ledger'); if (d.categories.length >= LIMITS.categories) throw bad('limit');
      if (!['income', 'expense'].includes(kind)) throw bad('invalid', 'a category is income or expense');
      if (parentId !== null) { const p = need(categories, parentId, 'category'); if (p.parentId !== null) throw bad('invalid', 'categories nest two levels at most'); if (p.ledgerId !== ledgerId) throw bad('invalid', 'the parent is in another ledger'); if (p.kind !== kind) throw bad('invalid', 'a child has its parent\'s kind'); }
      const c = { id: newId(), ledgerId, name: text(name, LIMITS.name, 'name', { required: true }), kind, parentId, archived: false, createdBy: by, createdAt: now() };
      d.categories.push(c); categories.set(c.id, c); record(by, 'addCategory', c.id, null, c); return c.id;
    },
    archiveCategory(id, archived = true, opt) { const by = actor(opt), c = need(categories, id, 'category'); const before = { archived: c.archived }; c.archived = !!archived; record(by, 'archiveCategory', id, before, { archived: c.archived }); },

    // Correcting and removing what was set up. Something in use is never removed: the books must still add up, and the past stays true.
    accountUse(id) {
      need(accounts, id, 'account'); const touches = (t) => (t.type === 'entry' ? t.accountId === id : t.legs.some((l) => l.accountId === id));
      return { transactions: d.transactions.filter((t) => t.kind !== 'opening' && touches(t)).length, opening: d.transactions.some((t) => t.kind === 'opening' && touches(t)), bills: (d.bills || []).filter((b) => b.accountId === id).length, jobs: (d.jobs || []).filter((j) => j.depositAccountId === id).length };
    },
    updateAccount(id, patch = {}, opt) {
      const by = actor(opt), a = need(accounts, id, 'account'), next = { ...a };
      for (const k of Object.keys(patch)) if (!['name', 'type', 'currency'].includes(k)) throw bad('invalid', `${k} cannot be edited on an account`);
      if ('name' in patch) next.name = text(patch.name, LIMITS.name, 'name', { required: true });
      if ('type' in patch) { if (!ACCOUNT_TYPES.includes(patch.type)) throw bad('invalid', `account type must be one of ${ACCOUNT_TYPES.join(', ')}`); next.type = patch.type; }
      if ('currency' in patch && patch.currency !== a.currency) { const u = api.accountUse(id); if (u.transactions || u.opening || u.bills || u.jobs) throw bad('account_in_use', 'the currency cannot change once the account has a balance, transactions, bills or a job'); next.currency = curOk(patch.currency); }
      const before = {}, after = {}; for (const k of ['name', 'type', 'currency']) if (a[k] !== next[k]) { before[k] = a[k]; after[k] = next[k]; }
      if (!Object.keys(after).length) return null; Object.assign(a, after); return record(by, 'updateAccount', id, before, after);
    },
    reopenAccount(id, opt) { const by = actor(opt), a = need(accounts, id, 'account'); if (a.closedOn === null) return null; const before = { closedOn: a.closedOn }; a.closedOn = null; return record(by, 'reopenAccount', id, before, { closedOn: null }); },
    removeAccount(id, opt) {
      const by = actor(opt), a = need(accounts, id, 'account'), u = api.accountUse(id);
      if (u.transactions || u.bills || u.jobs) throw bad('account_in_use', `${a.name} has transactions, bills or a job: close it instead`);
      const gone = d.transactions.filter((t) => t.kind === 'opening' && t.accountId === id);
      for (const t of gone) { d.transactions.splice(d.transactions.indexOf(t), 1); txs.delete(t.id); }
      d.accounts.splice(d.accounts.indexOf(a), 1); accounts.delete(id); return record(by, 'removeAccount', id, { account: a, opening: gone }, null);
    },
    updateCategory(id, patch = {}, opt) {
      const by = actor(opt), c = need(categories, id, 'category'), next = { ...c };
      for (const k of Object.keys(patch)) if (!['name', 'parentId'].includes(k)) throw bad('invalid', `${k} cannot be edited on a category`);
      if ('name' in patch) next.name = text(patch.name, LIMITS.name, 'name', { required: true });
      if ('parentId' in patch && patch.parentId !== c.parentId) {
        if (patch.parentId !== null) { const p = need(categories, patch.parentId, 'category'); if (p.id === id || p.parentId !== null) throw bad('invalid', 'categories nest two levels at most'); if (p.ledgerId !== c.ledgerId || p.kind !== c.kind) throw bad('invalid', 'the new place is in another ledger or of another kind'); if (d.categories.some((x) => x.parentId === id)) throw bad('invalid', 'a category with others inside it stays a main one'); }
        next.parentId = patch.parentId;
      }
      const before = {}, after = {}; for (const k of ['name', 'parentId']) if (c[k] !== next[k]) { before[k] = c[k]; after[k] = next[k]; }
      if (!Object.keys(after).length) return null; Object.assign(c, after); return record(by, 'updateCategory', id, before, after);
    },
    // A monthly target for a category, in the books' own currency; null takes it away. It changes no money: it is only compared with.
    setBudget(id, amount, opt) {
      const by = actor(opt), c = need(categories, id, 'category');
      if (amount !== null && (typeof amount !== 'bigint' || amount <= 0n || amount > INT64)) throw bad('invalid', 'a target is an amount above zero, or null');
      const next = amount === null ? undefined : amount.toString(); if (next === c.monthly) return null;
      const before = { monthly: c.monthly ?? null }; if (next === undefined) delete c.monthly; else c.monthly = next;
      return record(by, 'setBudget', id, before, { monthly: next ?? null });
    },
    // The person's own payee rules: "a payee containing this goes in that category". The app applies them; the books only keep them.
    // `rules` is absent until the first one is made, so books without rules are written exactly as before.
    rules(ledgerId) { return clone((d.rules || []).filter((r) => (!ledgerId || r.ledgerId === ledgerId) && categories.has(r.categoryId))); },
    addRule({ ledgerId, contains, categoryId }, opt) {
      const by = actor(opt); need(ledgers, ledgerId, 'ledger'); const c = need(categories, categoryId, 'category');
      if (c.ledgerId !== ledgerId) throw bad('invalid', 'that category belongs to another set of books');
      const words = typeof contains === 'string' ? contains.trim() : '';
      if (!words || words.length > RULE_TEXT) throw bad('invalid', `a rule needs some words from the payee, up to ${RULE_TEXT} characters`);
      const list = (d.rules ||= []);
      if (list.length >= RULE_LIMIT) throw bad('limit', 'too many rules');
      if (list.some((r) => r.ledgerId === ledgerId && r.contains.toLowerCase() === words.toLowerCase() && categories.get(r.categoryId)?.kind === c.kind)) throw bad('invalid', `there is already a rule for “${words}”`);
      const rule = { id: newId(), ledgerId, contains: words, categoryId }; list.push(rule); record(by, 'addRule', rule.id, null, rule); return rule.id;
    },
    removeRule(id, opt) {
      const by = actor(opt), i = (d.rules || []).findIndex((r) => r.id === id); if (i < 0) throw bad('not_found', `no such rule: ${id}`);
      const [rule] = d.rules.splice(i, 1); return record(by, 'removeRule', id, rule, null);
    },
    removeCategory(id, opt) {
      const by = actor(opt), c = need(categories, id, 'category');
      const used = d.categories.some((x) => x.parentId === id) || d.transactions.some((t) => t.type === 'entry' && t.splits.some((s) => s.categoryId === id)) || (d.bills || []).some((b) => b.categoryId === id) || (d.jobs || []).some((j) => j.categoryId === id);
      if (used) throw bad('category_in_use', `${c.name} is in use: hide it instead`);
      d.categories.splice(d.categories.indexOf(c), 1); categories.delete(id); if (d.rules) d.rules = d.rules.filter((r) => r.categoryId !== id); return record(by, 'removeCategory', id, c, null);
    },

    // ---------- transactions ----------
    addTransaction(spec, opt) {
      const by = actor(opt); if (d.transactions.length >= LIMITS.transactions) throw bad('limit');
      const t = validateTx(normaliseNew(spec, by)); d.transactions.push(t); txs.set(t.id, t);
      record(by, 'addTransaction', t.id, null, t, opt?._noUndo ? null : { op: 'remove' }); return t.id;
    },
    editTransaction(id, patch, opt) {
      const by = actor(opt), t = need(txs, id, 'transaction'); if (t.status === 'void') throw bad('invalid', 'a voided transaction cannot be edited; unvoid it first');
      const allowed = t.type === 'entry' ? ['date', 'payee', 'memo', 'cleared', 'accountId', 'amount', 'splits', 'original'] : ['date', 'payee', 'memo', 'cleared', 'from', 'to', 'rate'];
      for (const k of Object.keys(patch)) if (!allowed.includes(k)) throw bad('invalid', `${k} cannot be edited on this kind of transaction`);
      const cand = clone(t), p = { ...patch };
      if (t.type === 'entry') {
        if ('amount' in p) { if (typeof p.amount !== 'bigint') throw bad('invalid', 'amount must be a BigInt'); cand.amount = S(p.amount); if (!('splits' in p)) { if (cand.splits.length !== 1) throw bad('invalid', 'a split transaction needs its splits given with a new amount'); cand.splits = [{ categoryId: cand.splits[0].categoryId, amount: S(p.amount) }]; } delete p.amount; }
        if ('splits' in p) { cand.splits = p.splits.map((s) => ({ categoryId: s.categoryId ?? null, amount: typeof s.amount === 'bigint' ? S(s.amount) : 'x' })); delete p.splits; }
        if ('original' in p) { const o = p.original; cand.original = o ? { currency: o.currency, amount: typeof o.amount === 'bigint' ? S(o.amount) : 'x', rate: o.rate } : undefined; delete p.original; }
      } else {
        if ('from' in p) { cand.legs[0] = { accountId: p.from.accountId, amount: typeof p.from.amount === 'bigint' ? S(p.from.amount) : 'x' }; delete p.from; }
        if ('to' in p) { cand.legs[1] = { accountId: p.to.accountId, amount: typeof p.to.amount === 'bigint' ? S(p.to.amount) : 'x' }; delete p.to; }
        if ('rate' in p) { cand.rate = p.rate || undefined; delete p.rate; }
      }
      Object.assign(cand, p); cand.updatedAt = now();
      const next = validateTx(cand), before = {}, after = {};
      for (const k of new Set([...Object.keys(t), ...Object.keys(next)])) if (JSON.stringify(t[k]) !== JSON.stringify(next[k]) && k !== 'updatedAt') { before[k] = clone(t[k]); after[k] = clone(next[k]); }
      if (!Object.keys(after).length) return null; // nothing changed: no history entry
      const idx = d.transactions.indexOf(t); d.transactions[idx] = next; txs.set(id, next);
      return record(by, 'editTransaction', id, before, after, { op: 'restore', fields: before });
    },
    voidTransaction(id, reason, opt) { const by = actor(opt), t = need(txs, id, 'transaction'); if (t.status === 'void') throw bad('invalid', 'already void'); const why = text(reason, LIMITS.memo, 'reason', { required: true }); t.status = 'void'; t.voidReason = why; t.updatedAt = now(); return record(by, 'voidTransaction', id, { status: 'active' }, { status: 'void', voidReason: why }, { op: 'unvoid' }); },
    unvoidTransaction(id, opt) { const by = actor(opt), t = need(txs, id, 'transaction'); if (t.status !== 'void') throw bad('invalid', 'not void'); const was = t.voidReason; const acct = t.type === 'entry' ? [accounts.get(t.accountId)] : t.legs.map((l) => accounts.get(l.accountId)); for (const a of acct) if (a.closedOn && t.date > a.closedOn) throw bad('account_closed', `${a.name} was closed`); t.status = 'active'; delete t.voidReason; t.updatedAt = now(); return record(by, 'unvoidTransaction', id, { status: 'void', voidReason: was }, { status: 'active' }, { op: 'void', reason: was }); },
    setCleared(id, value, opt) { const by = actor(opt), t = need(txs, id, 'transaction'); const prev = !!t.cleared; if (prev === !!value) return null; t.cleared = !!value; t.updatedAt = now(); return record(by, 'setCleared', id, { cleared: prev }, { cleared: !!value }, { op: 'cleared', value: prev }); },
    // Real deletion. Leaves a note in the history (what it was is kept there too: a purge is for removing it from the books, not from the record).
    purgeTransaction(id, opt) { const by = actor(opt), t = need(txs, id, 'transaction'); d.transactions.splice(d.transactions.indexOf(t), 1); txs.delete(id); api._unlinkPaid(id); return record(by, 'purgeTransaction', id, t, null, null); },

    // Undo the newest change to a transaction. A change with a later change on top of it must wait: undo the later one first.
    undo(seq, opt) {
      const by = actor(opt), e = d.history[seq - 1]; if (!e) throw bad('not_found', `no history entry ${seq}`);
      if (!e.undo) throw bad('not_undoable', 'this change cannot be undone'); if (e.undoneBy) throw bad('already_undone', 'already undone');
      for (let i = d.history.length; i > seq; i--) { const l = d.history[i - 1]; if (l.target === e.target && !l.undoneBy && l.op !== 'undo' && l.undo !== undefined) throw bad('conflict', `a later change (${l.seq}) must be undone first`); }
      const u = e.undo; let t = txs.get(e.target);
      if (u.op === 'remove') { if (!t) throw bad('not_found', 'the transaction is gone'); d.transactions.splice(d.transactions.indexOf(t), 1); txs.delete(t.id); api._unlinkPaid(t.id); }
      else {
        if (!t) throw bad('not_found', 'the transaction is gone');
        if (u.op === 'unvoid') { if (t.status === 'void') api.unvoidTransactionRaw(t); }
        else if (u.op === 'void') { t.status = 'void'; t.voidReason = u.reason || 'undone'; t.updatedAt = now(); }
        else if (u.op === 'cleared') { t.cleared = u.value; t.updatedAt = now(); }
        else if (u.op === 'restore') { const cand = clone(t); for (const [k, v] of Object.entries(u.fields)) { if (v === undefined || v === null) delete cand[k]; else cand[k] = clone(v); } cand.updatedAt = now(); const next = validateTx(cand); d.transactions[d.transactions.indexOf(t)] = next; txs.set(t.id, next); }
      }
      e.undoneBy = d.history.length + 1; return record(by, 'undo', e.target, null, { of: seq }, undefined);
    },
    unvoidTransactionRaw(t) { t.status = 'active'; delete t.voidReason; t.updatedAt = now(); },

    // ---------- reading ----------
    users: () => clone(d.users), ledgers: () => clone(d.ledgers), accounts: (ledgerId) => clone(d.accounts.filter((a) => !ledgerId || a.ledgerId === ledgerId)), categories: (ledgerId) => clone(d.categories.filter((c) => !ledgerId || c.ledgerId === ledgerId)),
    getTransaction: (id) => clone(need(txs, id, 'transaction')),
    transactions({ ledgerId, accountId, categoryId, from, to, status = 'active', text: q, includeOpening = true, ref } = {}) {
      const needle = q ? String(q).toLowerCase() : null;
      const touches = (t) => (t.type === 'entry' ? [t.accountId] : t.legs.map((l) => l.accountId));
      const order = new Map(d.transactions.map((t, i) => [t.id, i]));
      return d.transactions.filter((t) => (status === 'any' || t.status === status) && (!from || t.date >= from) && (!to || t.date <= to)
        && (includeOpening || t.kind !== 'opening')
        && (!accountId || touches(t).includes(accountId)) && (!ledgerId || touches(t).some((a) => accounts.get(a).ledgerId === ledgerId))
        && (!categoryId || (t.type === 'entry' && t.splits.some((s) => s.categoryId === categoryId)))
        && (!ref || (t.refs && t.refs.includes(ref)))
        && (!needle || `${t.payee} ${t.memo}`.toLowerCase().includes(needle)))
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : order.get(a.id) - order.get(b.id))).map(clone);
    },
    // The amount one transaction moves in one account (0n if it does not touch it).
    amountIn(t, accountId) { if (t.type === 'entry') return t.accountId === accountId ? BigInt(t.amount) : 0n; return t.legs.filter((l) => l.accountId === accountId).reduce((s, l) => s + BigInt(l.amount), 0n); },
    balance(accountId, { asOf } = {}) { need(accounts, accountId, 'account'); let sum = 0n; for (const t of d.transactions) if (t.status === 'active' && (!asOf || t.date <= asOf)) sum += api.amountIn(t, accountId); return sum; },
    balances({ ledgerId, asOf } = {}) { const out = {}; for (const a of d.accounts) if (!ledgerId || a.ledgerId === ledgerId) out[a.id] = 0n; for (const t of d.transactions) { if (t.status !== 'active' || (asOf && t.date > asOf)) continue; for (const l of t.type === 'entry' ? [{ accountId: t.accountId, amount: t.amount }] : t.legs) if (l.accountId in out) out[l.accountId] += BigInt(l.amount); } return out; },
    // A running balance down an account's register, oldest first.
    register(accountId, { from, to } = {}) { need(accounts, accountId, 'account'); let run = 0n; const rows = []; for (const t of api.transactions({ accountId, to })) { const a = api.amountIn(t, accountId); run += a; if (!from || t.date >= from) rows.push({ transaction: t, amount: a, balance: run }); } return rows; },
    // Category totals for one ledger in a date range, per currency. Transfers and opening balances are left out.
    totalsByCategory({ ledgerId, from, to } = {}) {
      need(ledgers, ledgerId, 'ledger'); const out = {};
      for (const t of d.transactions) {
        if (t.type !== 'entry' || t.status !== 'active' || t.kind === 'opening' || (from && t.date < from) || (to && t.date > to)) continue;
        const a = accounts.get(t.accountId); if (a.ledgerId !== ledgerId) continue; const cur = (out[a.currency] = out[a.currency] || {});
        for (const s of t.splits) { const key = s.categoryId || ''; (cur[key] = cur[key] || { own: 0n, total: 0n }).own += BigInt(s.amount); }
      }
      for (const cur of Object.values(out)) { for (const [k, v] of Object.entries(cur)) v.total = v.own; for (const c of d.categories) if (c.parentId && cur[c.id]) { (cur[c.parentId] = cur[c.parentId] || { own: 0n, total: 0n }).total += cur[c.id].own; } }
      return out;
    },
    fiscalYear(ledgerId, day) {
      const m = need(ledgers, ledgerId, 'ledger').fiscalYearStartMonth; if (!isDay(day)) throw bad('invalid', 'a day'); const y = +day.slice(0, 4), mo = +day.slice(5, 7), sy = mo >= m ? y : y - 1, pad = (n) => String(n).padStart(2, '0');
      const end = new Date(Date.UTC(sy + 1, m - 1, 1) - 86400000).toISOString().slice(0, 10);
      return { start: `${sy}-${pad(m)}-01`, end, label: m === 1 ? String(sy) : `FY${sy}-${sy + 1}` };
    },
    // The rate a transfer really got: units of the second currency per 1 of the first, to 10 decimals.
    effectiveRate(t) {
      if (t.type !== 'transfer') throw bad('invalid', 'only a transfer has one'); const [a, b] = t.legs.map((l) => ({ ac: accounts.get(l.accountId), amt: BigInt(l.amount) }));
      if (a.ac.currency === b.ac.currency) return '1'; const num = b.amt * 10n ** BigInt(money.digits(a.ac.currency)) * 10n ** 10n, den = -a.amt * 10n ** BigInt(money.digits(b.ac.currency));
      const q = (num * 2n + den) / (den * 2n); let s = q.toString().padStart(11, '0'); s = `${s.slice(0, -10)}.${s.slice(-10)}`.replace(/\.?0+$/, ''); return s;
    },
    history({ target, limit } = {}) { const h = d.history.filter((e) => !target || e.target === target); return clone(limit ? h.slice(-limit) : h); },

    // ---------- the file ----------
    // Everything that could be wrong with the data, as a list. An empty list is the only thing that lets a file be opened.
    check() {
      const problems = [], add = (code, id, message) => problems.push({ code, id, message });
      const seen = new Set(); for (const [name, list] of [['user', d.users], ['ledger', d.ledgers], ['account', d.accounts], ['category', d.categories], ['transaction', d.transactions]]) for (const x of list) { if (!x || typeof x.id !== 'string') { add('bad_id', null, `a ${name} without an id`); continue; } if (seen.has(x.id)) add('dup_id', x.id, `id used twice: ${x.id}`); seen.add(x.id); }
      for (const l of d.ledgers) { if (!LEDGER_KINDS.includes(l.kind)) add('bad_kind', l.id, 'ledger kind'); if (!Number.isInteger(l.fiscalYearStartMonth) || l.fiscalYearStartMonth < 1 || l.fiscalYearStartMonth > 12) add('bad_month', l.id, 'year start month'); try { curOk(l.currency); } catch { add('bad_currency', l.id, l.currency); } }
      for (const c of d.categories) if (c.monthly !== undefined && !(typeof c.monthly === 'string' && /^[1-9]\d{0,18}$/.test(c.monthly) && BigInt(c.monthly) <= INT64)) add('bad_budget', c.id, 'a monthly target that is not an amount');
      const openings = new Map();
      for (const a of d.accounts) { if (!ledgers.has(a.ledgerId)) add('bad_ref', a.id, 'account in no ledger'); if (!ACCOUNT_TYPES.includes(a.type)) add('bad_type', a.id, a.type); try { curOk(a.currency); } catch { add('bad_currency', a.id, a.currency); } if (!isDay(a.openedOn) || (a.closedOn !== null && !isDay(a.closedOn))) add('bad_day', a.id, 'account days'); }
      for (const c of d.categories) { if (!ledgers.has(c.ledgerId)) add('bad_ref', c.id, 'category in no ledger'); if (c.parentId !== null) { const p = categories.get(c.parentId); if (!p) add('bad_ref', c.id, 'unknown parent'); else if (p.parentId !== null) add('category_depth', c.id, 'more than two levels'); else if (p.ledgerId !== c.ledgerId || p.kind !== c.kind) add('category_parent', c.id, 'parent differs in ledger or kind'); } }
      for (const t of d.transactions) {
        try { const v = validateTx(t); if (canon(v) !== canon(t)) add('not_normal', t.id, 'transaction has unexpected fields'); }
        catch (e) { add(e instanceof LedgerError ? (e.code === 'invalid' ? 'bad_transaction' : e.code) : 'bad_transaction', t.id, e.message); continue; }
        if (!users.has(t.createdBy)) add('bad_ref', t.id, 'unknown user');
        if (t.kind === 'opening') { openings.set(t.accountId, (openings.get(t.accountId) || 0) + 1); }
      }
      for (const [acc, n] of openings) if (n > 1) add('dup_opening', acc, 'two opening balances');
      d.history.forEach((e, i) => { if (e.seq !== i + 1) add('history_gap', String(i + 1), 'history numbers are not 1, 2, 3 ...'); if (e.undoneBy && !(d.history[e.undoneBy - 1] && d.history[e.undoneBy - 1].op === 'undo')) add('undone_ref', String(e.seq), 'undone by something that is not an undo'); });
      if (d.rules !== undefined) {
        const ids = new Set();
        if (!Array.isArray(d.rules) || d.rules.length > RULE_LIMIT) add('bad_rule', 'rules', 'the payee rules are not a list');
        else for (const r of d.rules) {
          if (!r || typeof r.id !== 'string' || ids.has(r.id) || !ledgers.has(r.ledgerId) || typeof r.categoryId !== 'string' || typeof r.contains !== 'string' || !r.contains.trim() || r.contains.length > RULE_TEXT) add('bad_rule', String(r?.id), 'a payee rule that cannot be read');
          else ids.add(r.id);
        }
      }
      api._checkPlans(add);
      return problems;
    },
    snapshot: () => clone(d),
    toBytes() { const p = api.check(); if (p.length) throw bad('inconsistent', `refusing to write books with ${p.length} problem(s)`, p); return Buffer.from(JSON.stringify(d), 'utf8'); },
    get revision() { return d.history.length; },
    get id() { return d.id; },
  };
  require('./pay').attach(api, { d, need, bad, actor, isDay, clone, now, record, accounts, ledgers, txs, schedule });
  require('./plans').attach(api, { d, need, bad, actor, text, isDay, isIntStr, isDec, clone, canon, now, newId, record, accounts, ledgers, categories, users, txs, schedule, money });
  return api;
}

// Open books from bytes. Refuses anything it does not fully understand or that does not check out.
function fromBytes(bytes, opts = {}) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) throw bad('not_ledger', 'bytes needed');
  if (bytes.length > LIMITS.maxBytes) throw bad('too_big', 'books are too large');
  let data; try { data = JSON.parse(Buffer.from(bytes).toString('utf8')); } catch { throw bad('not_ledger', 'not a ledger file'); }
  if (!data || data.format !== FORMAT) throw bad('not_ledger', 'not a ledger file');
  if (!Number.isInteger(data.version) || data.version < 1) throw bad('not_ledger', 'bad version');
  if (data.version > VERSION) throw bad('too_new', 'these books were saved by a newer version of the app');
  if (data.version === 1) Object.assign(data, { version: 2, bills: [], holidays: [], jobs: [], shifts: [] });
  if (data.version === 2 && Array.isArray(data.jobs)) { data.version = 3; for (const j of data.jobs) if (j && typeof j === 'object') Object.assign(j, { weekStart: j.weekStart ?? 1, tipsInPay: j.tipsInPay ?? true, categoryId: j.categoryId ?? null, received: j.received ?? [] }); }
  for (const k of ['users', 'ledgers', 'accounts', 'categories', 'transactions', 'history', 'bills', 'holidays', 'jobs', 'shifts']) if (!Array.isArray(data[k])) throw bad('not_ledger', `${k} missing`);
  if (!data.users.length) throw bad('not_ledger', 'no users');
  const led = createLedger({ ...opts, data }), problems = led.check();
  if (problems.length) throw bad('inconsistent', `the books do not add up (${problems.length} problem(s), first: ${problems[0].message})`, problems);
  return led;
}

module.exports = { FORMAT, VERSION, LIMITS, ACCOUNT_TYPES, LEDGER_KINDS, LedgerError, createLedger, fromBytes };
