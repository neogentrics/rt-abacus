'use strict';
// Every command the screen can send, in one place. The screen talks only through `call(name, args)`; each command checks its arguments
// completely (a missing, extra, oversized or wrongly typed value is refused with a plain sentence), turns typed amounts into whole
// numbers using recon-money in the person's own locale, changes the books through recon-ledger, and asks the session to save.
//
// What the screen never gets: the passphrase after it is checked, the file key, file bytes, or a path it made up. A path comes only
// from a dialog or the recent list, as a short-lived single-use token.
const crypto = require('node:crypto');
const path = require('node:path');
const { AppError } = require('./session');
const { QUESTIONS } = require('./questions');
const SUPPORT_PAGE = 'https://www.patreon.com/ReconTowersSoftware';
const { currencyCommands } = require('./currency-api');
const { billCommands } = require('./bills-api');
const { jobCommands } = require('./jobs-api');
const { reportCommands } = require('./reports-api');
const { importCommands } = require('./import-api.js');
const { due } = require('./core/whats-new-notes/notes.js');
const { usualHolidays, SETS } = require('./holidays');
const { isSynced } = require('./places');

// A plain set to start from; every one can be renamed, moved, hidden or deleted.
const STARTERS = Object.freeze({
  personal: { expense: ['Housing', 'Utilities', 'Groceries', 'Eating out', 'Transport', 'Health', 'Insurance', 'Phone and internet', 'Subscriptions', 'Shopping', 'Fun', 'Gifts', 'Other spending'], income: ['Pay', 'Other income'] },
  business: { expense: ['Advertising', 'Bank and platform fees', 'Car and mileage', 'Equipment', 'Insurance', 'Office and supplies', 'Phone and internet', 'Professional services', 'Software and subscriptions', 'Travel', 'Other expense'], income: ['Sales', 'Services', 'Gig platform income (1099)', 'Other income'] },
});

const LIMIT = Object.freeze({ name: 100, payee: 200, memo: 2000, text: 200, ids: 64, rows: 500, splits: 50, secret: 1000 });
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s && s >= '1901-01-01';
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Reads a command's arguments one by one, then refuses anything left over.
class Args {
  constructor(args, command) { if (args === undefined || args === null) args = {}; if (typeof args !== 'object' || Array.isArray(args)) throw new AppError('bad_request', `${command}: arguments must be an object.`); this.a = args; this.used = new Set(); this.c = command; }
  bad(k, why) { throw new AppError('bad_request', `${this.c}: ${k} ${why}.`); }
  raw(k) { this.used.add(k); return this.a[k]; }
  str(k, { max = LIMIT.text, optional = false, empty = false } = {}) { const v = this.raw(k); if (v === undefined || v === null) { if (optional) return undefined; this.bad(k, 'is needed'); } if (typeof v !== 'string') this.bad(k, 'must be text'); if (v.length > max) this.bad(k, `is too long (at most ${max})`); if (!empty && !optional && !v.trim()) this.bad(k, 'is needed'); return v; }
  id(k, { optional = false } = {}) { const v = this.raw(k); if (v === undefined || v === null) { if (optional) return undefined; this.bad(k, 'is needed'); } if (typeof v !== 'string' || !v || v.length > LIMIT.ids || /[\u0000-\u001f]/.test(v)) this.bad(k, 'is not a valid id'); return v; }
  day(k, { optional = false } = {}) { const v = this.raw(k); if (v === undefined || v === null) { if (optional) return undefined; this.bad(k, 'is needed'); } if (!isDay(v)) this.bad(k, 'must be a day like 2026-03-05'); return v; }
  bool(k, { optional = true, dflt = false } = {}) { const v = this.raw(k); if (v === undefined) { if (!optional) this.bad(k, 'is needed'); return dflt; } if (typeof v !== 'boolean') this.bad(k, 'must be true or false'); return v; }
  int(k, { min, max, optional = false } = {}) { const v = this.raw(k); if (v === undefined || v === null) { if (optional) return undefined; this.bad(k, 'is needed'); } if (!Number.isInteger(v) || v < min || v > max) this.bad(k, `must be a whole number from ${min} to ${max}`); return v; }
  oneOf(k, list, { optional = false } = {}) { const v = this.raw(k); if (v === undefined || v === null) { if (optional) return undefined; this.bad(k, 'is needed'); } if (!list.includes(v)) this.bad(k, `must be one of ${list.join(', ')}`); return v; }
  list(k, max, { optional = false } = {}) { const v = this.raw(k); if (v === undefined || v === null) { if (optional) return undefined; this.bad(k, 'is needed'); } if (!Array.isArray(v) || v.length > max) this.bad(k, `must be a list of at most ${max}`); return v; }
  done() { for (const k of Object.keys(this.a)) if (!this.used.has(k)) throw new AppError('bad_request', `${this.c}: unknown argument ${k.slice(0, 30)}.`); }
}

function createApi({ session, settings, dialogs, money, L, vault, currencies = [], themeLists = () => null, locale = 'en-US', now = () => new Date(), fsApi = require('node:fs'), version = '0.0.0', changelog = () => '', updates = null, openPage = async () => {}, helpPages = () => [], rates = null }) {
  const grants = new Map(), GRANT_MS = 5 * 60 * 1000; let chosen = null; // the one file the person has chosen to open (a path the screen never sees)
  const grant = (p) => { const token = crypto.randomBytes(16).toString('hex'); grants.set(token, { path: p, until: now().getTime() + GRANT_MS }); for (const [t, g] of grants) if (g.until < now().getTime()) grants.delete(t); return token; };
  const peek = (token) => { const g = grants.get(token); if (!g || g.until < now().getTime()) throw new AppError('bad_request', 'That file choice has expired. Choose it again.'); return g.path; };
  const take = (token) => { const p = peek(token); grants.delete(token); return p; }; // spent when it is used; a creation that fails (a weak passphrase) does not spend it
  const secret = (A, k, opt) => { const v = A.str(k, { max: LIMIT.secret, ...opt }); return v; };
  const isSecret = (v) => typeof v === 'string' && v.length <= LIMIT.secret;
  const dec = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value || '.';
  const plainText = (minor, currency) => money.toMajorString(minor < 0n ? -minor : minor, currency).replace('.', dec); // an amount as the person would type it, without grouping
  const parse = (text, currency, { signed = false } = {}) => {
    if (typeof text !== 'string' || text.length > 40) throw new AppError('bad_amount', 'Type an amount.');
    text = text.trim(); if (!text) throw new AppError('bad_amount', 'Type an amount.');
    if (!signed && /^[(+\-\u2212]|\)$|-$/.test(text)) throw new AppError('bad_amount', 'Type the amount without a sign, and choose Money out or Money in.');
    try { return money.parseTyped(text, currency, locale); } catch (e) {
      if (e.code === 'ambiguous') throw new AppError('bad_amount', `I cannot tell what “${text.slice(0, 20)}” means. Type it like ${new Intl.NumberFormat(locale, { minimumFractionDigits: 2 }).format(1234.5)}.`);
      if (e.code === 'too_many_decimals') throw new AppError('bad_amount', `${currency} amounts have ${money.digits(currency)} decimal place${money.digits(currency) === 1 ? '' : 's'}.`);
      if (e.code === 'overflow') throw new AppError('bad_amount', 'That amount is too large.');
      throw new AppError('bad_amount', `“${text.slice(0, 20)}” is not an amount.`);
    }
  };
  const positive = (text, currency) => { // a rate, a bill, a pay: there is no direction to choose
    if (typeof text === 'string' && /^\s*[(+\-\u2212]|[)\-]\s*$/.test(text)) throw new AppError('bad_amount', 'Type the amount without a sign.');
    const v = parse(text, currency); if (v <= 0n) throw new AppError('bad_amount', 'The amount must be more than zero.'); return v; };
  const category = (A) => { const v = A.raw('categoryId'); if (v === undefined) return { given: false, id: null }; if (v !== null && (typeof v !== 'string' || !v || v.length > LIMIT.ids)) throw new AppError('bad_request', 'A category is not valid.'); return { given: true, id: v }; };
  const ledgerOf = () => session.need();
  const wrapLedger = (fn) => { try { return fn(); } catch (e) { if (e instanceof AppError) throw e; if (e && e.name === 'LedgerError') throw new AppError(`ledger_${e.code}`, ledgerMessage(e)); throw e; } };
  const ledgerMessage = (e) => ({ account_closed: e.message, account_has_later_transactions: e.message, split_sum: 'The parts do not add up to the whole amount.', not_found: 'That is no longer in the books.', limit: 'The books have reached a size limit.', conflict: 'A later change depends on this one. Undo that first.', not_undoable: 'That change cannot be undone.', already_undone: 'That change was already undone.' }[e.code] || e.message);
  let running = null; // the command being run, to name the change for Undo
  const commit = (v) => { session.commit(running); return v; };
  const today = () => localDay(now()); // the day on this computer's calendar, not the day in Greenwich

  // ----- views -----
  const accountsMap = () => new Map(ledgerOf().accounts().map((a) => [a.id, a])), catsMap = () => new Map(ledgerOf().categories().map((c) => [c.id, c]));
  const catPath = (cats, id) => { if (!id) return ''; const c = cats.get(id); if (!c) return ''; const p = c.parentId ? cats.get(c.parentId) : null; return p ? `${p.name} \u203a ${c.name}` : c.name; };
  function booksView() {
    const ledger = ledgerOf(), bal = ledger.balances();
    return { users: ledger.users().map((u) => ({ id: u.id, name: u.name })), ledgers: ledger.ledgers(), today: today(),
      accounts: ledger.accounts().map((a) => { const u = ledger.accountUse(a.id); return { ...a, digits: money.digits(a.currency), balance: String(bal[a.id] ?? 0n), inUse: Boolean(u.transactions || u.bills || u.jobs), hasOpening: u.opening }; }), categories: ledger.categories(), rules: ledger.rules(), holidaySets: Object.keys(SETS) };
  }
  function rowOf(t, accts, cats, accountId, extra = {}) {
    const base = { id: t.id, type: t.type, date: t.date, payee: t.payee, memo: t.memo, status: t.status, cleared: t.cleared, voidReason: t.voidReason, ...extra };
    if (t.type === 'entry') { const a = accts.get(t.accountId); return { ...base, accountId: t.accountId, accountName: a.name, currency: a.currency, digits: money.digits(a.currency), amount: t.amount, category: t.kind === 'opening' ? 'Opening balance' : t.splits.length > 1 ? 'Split' : catPath(cats, t.splits[0].categoryId) || 'Uncategorized', splits: t.splits.length, original: t.original ? { currency: t.original.currency, amount: t.original.amount, digits: money.digits(t.original.currency), rate: t.original.rate } : undefined }; }
    const [o, i] = t.legs.map((l) => ({ ...l, a: accts.get(l.accountId) })), mine = accountId ? t.legs.find((l) => l.accountId === accountId) : null;
    return { ...base, accountId: accountId || o.accountId, accountName: accountId ? accts.get(accountId).name : `${o.a.name} \u2192 ${i.a.name}`, currency: (mine ? accts.get(mine.accountId) : o.a).currency, digits: money.digits((mine ? accts.get(mine.accountId) : o.a).currency), amount: mine ? mine.amount : o.amount, category: 'Transfer', fromName: o.a.name, toName: i.a.name, toAmount: i.amount, toCurrency: i.a.currency, toDigits: money.digits(i.a.currency), fromCurrency: o.a.currency, rate: t.rate };
  }
  function listTx(A) {
    const ledger = ledgerOf(), accountId = A.id('accountId', { optional: true }), ledgerId = A.id('ledgerId', { optional: true }), from = A.day('from', { optional: true }), to = A.day('to', { optional: true }), text = A.str('text', { max: 100, optional: true }),
      status = A.oneOf('status', ['active', 'any', 'void'], { optional: true }) || 'active', limit = A.int('limit', { min: 1, max: LIMIT.rows, optional: true }) ?? 200, offset = A.int('offset', { min: 0, max: 1e7, optional: true }) ?? 0; A.done();
    const accts = accountsMap(), cats = catsMap(); if (accountId && !accts.has(accountId)) throw new AppError('not_found', 'No such account.');
    let rows;
    if (accountId && status === 'active') rows = wrapLedger(() => ledger.register(accountId, { from, to })).map((r) => rowOf(r.transaction, accts, cats, accountId, { balance: String(r.balance) }));
    else rows = wrapLedger(() => ledger.transactions({ ledgerId, accountId, from, to, status })).map((t) => {
      const mine = !accountId && ledgerId && t.type === 'transfer' ? t.legs.filter((l) => accts.get(l.accountId).ledgerId === ledgerId) : [];
      if (mine.length !== 1) return rowOf(t, accts, cats, accountId);
      return { ...rowOf(t, accts, cats, mine[0].accountId), accountName: t.legs.map((l) => accts.get(l.accountId).name).join(' \u2192 '), across: true };
    });
    if (text) { const n = text.toLowerCase(); rows = rows.filter((r) => `${r.payee} ${r.memo} ${r.category} ${r.accountName}`.toLowerCase().includes(n)); }
    rows.reverse(); return { total: rows.length, rows: rows.slice(offset, offset + limit) };
  }
  function detail(id) {
    const ledger = ledgerOf(), t = wrapLedger(() => ledger.getTransaction(id)), accts = accountsMap();
    const base = { id: t.id, type: t.type, date: t.date, payee: t.payee, memo: t.memo, cleared: t.cleared, status: t.status, voidReason: t.voidReason };
    if (t.type === 'entry') { const a = accts.get(t.accountId), amt = BigInt(t.amount); return { ...base, accountId: t.accountId, currency: a.currency, opening: t.kind === 'opening', direction: amt < 0n ? 'out' : 'in', amountText: plainText(amt, a.currency), splits: t.splits.map((s) => ({ categoryId: s.categoryId, amountText: plainText(BigInt(s.amount), a.currency) })),
      original: t.original ? { currency: t.original.currency, amountText: plainText(BigInt(t.original.amount), t.original.currency), rateText: t.original.rate ? t.original.rate.rate.replace('.', dec) : '' } : undefined }; }
    const [o, i] = t.legs, ao = accts.get(o.accountId), ai = accts.get(i.accountId);
    return { ...base, fromAccountId: o.accountId, toAccountId: i.accountId, outText: plainText(BigInt(o.amount), ao.currency), inText: plainText(BigInt(i.amount), ai.currency), fromCurrency: ao.currency, toCurrency: ai.currency };
  }

  // ----- splitting an entry's amounts -----
  function entryAmounts(A, currency, { required = true } = {}) {
    const dir = A.oneOf('direction', ['out', 'in'], { optional: !required }), sign = dir === 'out' ? -1n : 1n, splitsIn = A.list('splits', LIMIT.splits, { optional: true }), amountText = A.str('amountText', { max: 40, optional: true });
    if (splitsIn !== undefined && splitsIn.length) {
      const splits = splitsIn.map((s, i) => { if (!s || typeof s !== 'object' || Array.isArray(s)) throw new AppError('bad_request', `split ${i + 1} is not valid.`); const cid = s.categoryId ?? null; if (cid !== null && (typeof cid !== 'string' || cid.length > LIMIT.ids)) throw new AppError('bad_request', 'A split has a bad category.'); for (const k of Object.keys(s)) if (!['categoryId', 'amountText'].includes(k)) throw new AppError('bad_request', 'A split has an unknown field.'); return { categoryId: cid, amount: positive(s.amountText, currency) * sign }; });
      return { amount: splits.reduce((n, s) => n + s.amount, 0n), splits, dir };
    }
    if (amountText === undefined || (!required && amountText === '')) { if (required) throw new AppError('bad_amount', 'Type an amount.'); return { dir }; }
    return { amount: positive(amountText, currency) * sign, dir };
  }

  // ----- what new books can start with -----
  function addStarters(ledgerId) {
    const ledger = ledgerOf(), set = ledger.ledgers().find((l) => l.id === ledgerId); if (!set) throw new AppError('not_found', 'Choose a set of books.');
    const have = new Set(ledger.categories(ledgerId).map((c) => `${c.kind}:${c.name.toLowerCase()}`)); let added = 0;
    for (const [kind, names] of Object.entries(STARTERS[set.kind])) for (const name of names) if (!have.has(`${kind}:${name.toLowerCase()}`)) { wrapLedger(() => ledger.addCategory({ ledgerId, name, kind })); added++; }
    return added;
  }
  function addHolidays(currency) {
    const ledger = ledgerOf(), have = new Set(ledger.holidays().map((h) => h.date)), from = today(); let added = 0;
    for (const h of usualHolidays(currency, Number(from.slice(0, 4)))) if (h.date >= from && !have.has(h.date)) { wrapLedger(() => ledger.addHoliday({ date: h.date, name: h.name })); added++; }
    return added;
  }

  const commands = {
    // ----- state, files -----
    'state.get': (a) => { new Args(a, 'state.get').done(); const { recent, templates, ...safe } = settings.get(); return { ...session.info(), version, settings: safe, locale }; }, // the full paths of recent files stay here
    'dialog.saveNew': async (a) => { new Args(a, 'dialog.saveNew').done(); const p = await dialogs.saveNew(); return p ? { token: grant(p), name: path.basename(p), folder: path.dirname(p), synced: isSynced(p) } : null; },
    'dialog.open': async (a) => { new Args(a, 'dialog.open').done(); const p = await dialogs.open(); return p ? { token: grant(p), name: path.basename(p) } : null; },
    'recent.list': (a) => { new Args(a, 'recent.list').done(); return settings.get().recent.map((p, index) => ({ index, name: path.basename(p), folder: path.basename(path.dirname(p)), missing: !fsApi.existsSync(p) })); },
    'recent.forget': (a) => { const A = new Args(a, 'recent.forget'), i = A.int('index', { min: 0, max: 20 }); A.done(); const p = settings.get().recent[i]; if (p) settings.removeRecent(p); return null; },
    'file.create': async (a) => {
      const A = new Args(a, 'file.create'), token = A.str('token', { max: 64 }), passphrase = secret(A, 'passphrase'), ledgerName = A.str('ledgerName', { max: LIMIT.name, optional: true }) || 'Personal', kind = A.oneOf('kind', ['personal', 'business'], { optional: true }) || 'personal', currency = A.str('currency', { max: 3, optional: true }) || 'USD', remember = A.bool('remember'), starters = A.bool('starterCategories'), holidays = A.bool('holidays'); A.done();
      const p = peek(token); const r = await session.create({ path: p, passphrase, ledgerName, kind, currency, remember }); grants.delete(token); settings.addRecent(p); session.setIdleMinutes(settings.get().idleMinutes);
      if (starters) addStarters(ledgerOf().ledgers()[0].id); if (holidays) addHolidays(currency); if (starters || holidays) session.commit(); // part of making the books, not something to undo
      return { info: session.info(), recoveryKey: r.recoveryKey };
    },
    // Choosing a file and opening it are two steps, so the unlock screen can say which file and whether a key is remembered for it.
    'file.choose': (a) => {
      const A = new Args(a, 'file.choose'), token = A.str('token', { max: 64, optional: true }), recent = A.int('recent', { min: 0, max: 20, optional: true }); A.done();
      let p; if (token) p = take(token); else if (recent !== undefined) { p = settings.get().recent[recent]; if (!p) throw new AppError('bad_request', 'That recent file is gone from the list.'); } else throw new AppError('bad_request', 'Choose a file.');
      let remembered = false; try { remembered = Boolean(session.keychain && session.keychain.has(vault.fileId(fsApi.readFileSync(p)))); } catch { /* unreadable: the open step says why */ }
      let questions = false; try { questions = Boolean(session.questions && session.keychain?.status().ok && session.questions.state(vault.fileId(fsApi.readFileSync(p))).set); } catch { /* the same */ }
      chosen = p; return { name: path.basename(p), remembered, questions };
    },
    'file.open': async (a) => {
      const A = new Args(a, 'file.open'), passphrase = secret(A, 'passphrase', { optional: true, empty: true }), recoveryKey = secret(A, 'recoveryKey', { optional: true }), answers = A.list('answers', 2, { optional: true }), remembered = A.bool('remembered'); A.done();
      if (!chosen) throw new AppError('bad_request', 'Choose a file first.');
      if (answers !== undefined && (answers.length !== 2 || !answers.every(isSecret))) throw new AppError('bad_request', 'Answer both questions.');
      const info = answers !== undefined ? await session.openByQuestions({ path: chosen, answers }) : await session.open({ path: chosen, passphrase, recoveryKey, remembered });
      settings.addRecent(chosen); session.setIdleMinutes(settings.get().idleMinutes); return info;
    },
    // ----- recovery questions -----
    'questions.list': (a) => { new Args(a, 'questions.list').done(); return { questions: QUESTIONS }; },
    'questions.current': async (a) => { new Args(a, 'questions.current').done(); return { questions: await session.currentQuestions() }; },
    'questions.ask': (a) => { new Args(a, 'questions.ask').done(); if (!chosen) throw new AppError('bad_request', 'Choose a file first.'); return session.askQuestions(chosen); },
    'questions.save': (a) => {
      const A = new Args(a, 'questions.save'), passphrase = secret(A, 'passphrase', { optional: true, empty: true }), picks = A.list('picks', 5), answers = A.list('answers', 5); A.done();
      if (!answers.every(isSecret)) throw new AppError('bad_request', 'An answer is too long.');
      return session.saveQuestions({ passphrase, picks, answers, list: QUESTIONS });
    },
    'questions.remove': (a) => { const A = new Args(a, 'questions.remove'), passphrase = secret(A, 'passphrase', { optional: true, empty: true }); A.done(); return session.removeQuestions({ passphrase }); },
    // The last three versions the safe save keeps beside the file, and putting one back (the old file is kept, never deleted).
    'backups.list': (a) => { new Args(a, 'backups.list').done(); if (!chosen) throw new AppError('bad_request', 'Choose a file first.'); return session.backups(chosen); },
    'backups.restore': async (a) => {
      const A = new Args(a, 'backups.restore'), index = A.int('index', { min: 1, max: 3 }), passphrase = secret(A, 'passphrase', { optional: true, empty: true }), recoveryKey = secret(A, 'recoveryKey', { optional: true }); A.done();
      if (!chosen) throw new AppError('bad_request', 'Choose a file first.'); return session.restoreBackup({ path: chosen, index, passphrase, recoveryKey });
    },
    'file.lock': async (a) => { const A = new Args(a, 'file.lock'), force = A.bool('force'); A.done(); return session.lock({ force }); },
    // When the file cannot be written: the books go to a new file.
    'file.saveCopy': async (a) => {
      new Args(a, 'file.saveCopy').done(); ledgerOf(); const p = await dialogs.saveNew('Save a copy of these books');
      if (!p) return { saved: false }; const info = session.saveAs(p); settings.addRecent(p); return { saved: true, info };
    },
    'file.backup': async (a) => {
      new Args(a, 'file.backup').done(); ledgerOf();
      const base = String(session.info().fileName || 'My books').replace(/\.rtlg$/i, ''), p = await dialogs.saveNew('Save a backup copy (another drive or a memory stick is safest)', `${base} backup ${today()}.rtlg`);
      if (!p) return { saved: false }; return { saved: true, ...session.backupTo(p) };
    },
    // The window or the app is closing (core/close-guard). True only when nothing would be lost; there is no "close anyway".
    'close.prepare': async (a) => {
      new Args(a, 'close.prepare').done();
      if (session.state !== 'unlocked') return { ok: true };
      if (session.info().recoveryPending && !(await dialogs.closeRecovery())) return { ok: false };
      if (!session.dirty) return { ok: true };
      let why; try { session.saveNow(); return { ok: true }; } catch (e) { why = session.friendly(e).message; }
      for (;;) {
        if ((await dialogs.saveFailed(why)) !== 'copy') return { ok: false };
        const p = await dialogs.saveNew('Save a copy of these books'); if (!p) return { ok: false };
        try { session.saveAs(p); settings.addRecent(p); return { ok: true }; } catch (e) { why = session.friendly(e).message; }
      }
    },
    'help.list': (a) => { new Args(a, 'help.list').done(); return helpPages(); },
    'currencies.list': (a) => { new Args(a, 'currencies.list').done(); return currencies; },
    'theme.lists': (a) => { new Args(a, 'theme.lists').done(); return themeLists(); },
    'activity.touch': (a) => { new Args(a, 'activity.touch').done(); session.touch(); return null; },

    // ----- keys -----
    'passphrase.strength': (a) => { const A = new Args(a, 'passphrase.strength'), p = secret(A, 'passphrase', { empty: true }); A.done(); const { strength, passphraseProblem } = require('./session'); return { ...strength(p), problem: p ? passphraseProblem(p)?.message || null : null }; },
    'passphrase.change': async (a) => { const A = new Args(a, 'passphrase.change'), current = secret(A, 'current', { optional: true, empty: true }), recoveryKey = secret(A, 'recoveryKey', { optional: true }), recovered = A.bool('recovered'), next = secret(A, 'next'); A.done(); if ([current !== undefined, recoveryKey !== undefined, recovered].filter(Boolean).length !== 1) throw new AppError('bad_request', 'Type your current passphrase or your recovery key.'); return session.changePassphrase({ current, recoveryKey, recovered, next }); },
    'recovery.get': (a) => { new Args(a, 'recovery.get').done(); return { recoveryKey: session.recoveryKeyOnce() }; },
    'recovery.confirm': (a) => { const A = new Args(a, 'recovery.confirm'), tail = A.str('tail', { max: 20 }); A.done(); return session.confirmRecovery({ tail }); },
    'recovery.check': (a) => { const A = new Args(a, 'recovery.check'), k = secret(A, 'recoveryKey'); A.done(); return session.checkRecovery({ recoveryKey: k }); },
    'recovery.renew': async (a) => { const A = new Args(a, 'recovery.renew'), p = secret(A, 'passphrase'); A.done(); return session.newRecoveryKey({ passphrase: p }); },
    'recovery.saveText': async (a) => {
      new Args(a, 'recovery.saveText').done(); const key = session.recoveryKeyOnce(); if (!key) throw new AppError('bad_request', 'There is no recovery key waiting to be saved.');
      const text = `RT Abacus recovery key\r\n\r\nFile: ${path.basename(session.path)}\r\nMade: ${today()}\r\n\r\n${key}\r\n\r\nThis key opens the file if you forget your passphrase. Anyone who has it can open the file. Keep it on paper or on a drive that is not kept with the file.\r\nIf you lose both the passphrase and this key, only recovery questions set up on your own computer can open the file. Without those, nobody can, including us.\r\n`;
      let saved; try { saved = await dialogs.saveText('RT Abacus recovery key.txt', text); } catch (e) { throw new AppError('save_failed', e.code === 'is_books' ? e.message : 'The key could not be saved there. Try another folder or name.'); }
      return { saved: Boolean(saved) };
    },
    'remember.set': async (a) => { const A = new Args(a, 'remember.set'), on = A.bool('enabled', { optional: false }); A.done(); return session.remember(on); },

    // ----- the books -----
    'books.get': (a) => { new Args(a, 'books.get').done(); return booksView(); },
    'tx.list': (a) => listTx(new Args(a, 'tx.list')),
    'tx.get': (a) => { const A = new Args(a, 'tx.get'), id = A.id('id'); A.done(); return detail(id); },
    'tx.add': async (a) => {
      const A = new Args(a, 'tx.add'), type = A.oneOf('type', ['entry', 'transfer']), date = A.day('date'), payee = A.str('payee', { max: LIMIT.payee, optional: true, empty: true }) || '', memo = A.str('memo', { max: LIMIT.memo, optional: true, empty: true }) || '', cleared = A.bool('cleared');
      const ledger = ledgerOf(), accts = accountsMap();
      if (type === 'entry') {
        const accountId = A.id('accountId'), acct = accts.get(accountId); if (!acct) throw new AppError('not_found', 'Choose an account.');
        const oc = A.str('originalCurrency', { max: 3, optional: true, empty: true }), originalText = A.str('originalText', { max: 40, optional: true, empty: true }), rateText = A.str('rateText', { max: 40, optional: true, empty: true });
        const foreign = Boolean(oc) && oc !== acct.currency;
        let { amount, splits, dir } = entryAmounts(A, acct.currency, { required: !foreign || Boolean(A.a.amountText) }); const cat = category(A); A.done();
        let original;
        if (foreign) { if (!dir) throw new AppError('bad_request', 'Choose Money out or Money in.'); ({ amount, original } = await cx.originalSide({ currency: oc, originalText, rateText, account: acct.currency, date, sign: dir === 'out' ? -1n : 1n, taken: amount })); }
        return commit({ id: wrapLedger(() => ledger.addTransaction({ type: 'entry', accountId, date, amount, payee, memo, cleared, original, splits: splits || [{ categoryId: cat.id, amount }] })) });
      }
      const fromId = A.id('fromAccountId'), toId = A.id('toAccountId'), outText = A.str('outText', { max: 40 }), inText = A.str('inText', { max: 40, optional: true }); A.done();
      const f = accts.get(fromId), t = accts.get(toId); if (!f || !t) throw new AppError('not_found', 'Choose both accounts.');
      const out = positive(outText, f.currency), { inn, rate } = await cx.transferSides({ from: f, to: t, out, inText, date });
      return commit({ id: wrapLedger(() => ledger.addTransaction({ type: 'transfer', date, from: { accountId: fromId, amount: -out }, to: { accountId: toId, amount: inn }, rate, payee, memo, cleared })) });
    },
    'tx.edit': async (a) => {
      const A = new Args(a, 'tx.edit'), id = A.id('id'), ledger = ledgerOf(), t = wrapLedger(() => ledger.getTransaction(id)), accts = accountsMap(), patch = {};
      const date = A.day('date', { optional: true }), payee = A.str('payee', { max: LIMIT.payee, optional: true, empty: true }), memo = A.str('memo', { max: LIMIT.memo, optional: true, empty: true }), cleared = A.bool('cleared', { dflt: undefined });
      if (date !== undefined) patch.date = date; if (payee !== undefined) patch.payee = payee; if (memo !== undefined) patch.memo = memo; if (cleared !== undefined) patch.cleared = cleared;
      if (t.type === 'entry') {
        const accountId = A.id('accountId', { optional: true }), acct = accts.get(accountId || t.accountId); if (accountId) { if (!accts.get(accountId)) throw new AppError('not_found', 'Choose an account.'); patch.accountId = accountId; }
        const cat = category(A), hasAmount = A.a.amountText !== undefined || (Array.isArray(A.a.splits) && A.a.splits.length > 0);
        const oc = A.str('originalCurrency', { max: 3, optional: true, empty: true }), originalText = A.str('originalText', { max: 40, optional: true, empty: true }), rateText = A.str('rateText', { max: 40, optional: true, empty: true });
        if (oc !== undefined && (!oc || oc === acct.currency)) patch.original = null;
        if (oc && oc !== acct.currency) {
          const r = entryAmounts(A, acct.currency, { required: false }), sign = (r.dir || (BigInt(t.amount) < 0n ? 'out' : 'in')) === 'out' ? -1n : 1n;
          const before = t.original ? { currency: t.original.currency, rate: t.original.rate, date: t.date } : undefined;
          const side = await cx.originalSide({ currency: oc, originalText, rateText, account: acct.currency, date: date ?? t.date, sign, taken: r.amount, before });
          patch.amount = side.amount; patch.original = side.original; patch.splits = r.splits || [{ categoryId: cat.given ? cat.id : (t.splits[0]?.categoryId ?? null), amount: side.amount }];
        }
        else if (hasAmount) { const r = entryAmounts(A, acct.currency); patch.amount = r.amount; patch.splits = r.splits || [{ categoryId: cat.given ? cat.id : (t.splits[0]?.categoryId ?? null), amount: r.amount }]; }
        else { A.raw('direction'); A.raw('splits'); A.raw('amountText'); if (cat.given && t.splits.length === 1) patch.splits = [{ categoryId: cat.id, amount: BigInt(t.amount) }]; }
      } else {
        const fromId = A.id('fromAccountId', { optional: true }), toId = A.id('toAccountId', { optional: true }), outText = A.str('outText', { max: 40, optional: true }), inText = A.str('inText', { max: 40, optional: true });
        const f = accts.get(fromId || t.legs[0].accountId), to = accts.get(toId || t.legs[1].accountId); if (!f || !to) throw new AppError('not_found', 'Choose both accounts.');
        if (outText !== undefined || fromId || toId || inText !== undefined) {
          const out = outText !== undefined ? positive(outText, f.currency) : -BigInt(t.legs[0].amount);
          const kept = inText === undefined && f.currency !== to.currency ? plainText(BigInt(t.legs[1].amount), to.currency) : inText;
          const { inn, rate } = await cx.transferSides({ from: f, to, out, inText: kept, date: date ?? t.date });
          patch.from = { accountId: f.id, amount: -out }; patch.to = { accountId: to.id, amount: inn }; patch.rate = rate || null;
        }
      }
      A.done(); wrapLedger(() => ledger.editTransaction(id, patch)); return commit({ id });
    },
    'tx.void': (a) => { const A = new Args(a, 'tx.void'), id = A.id('id'), reason = A.str('reason', { max: LIMIT.memo }); A.done(); wrapLedger(() => ledgerOf().voidTransaction(id, reason)); return commit({ id }); },
    'tx.unvoid': (a) => { const A = new Args(a, 'tx.unvoid'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().unvoidTransaction(id)); return commit({ id }); },
    'tx.cleared': (a) => { const A = new Args(a, 'tx.cleared'), id = A.id('id'), value = A.bool('value', { optional: false }); A.done(); wrapLedger(() => ledgerOf().setCleared(id, value)); return commit({ id }); },
    'history.undoLast': (a) => {
      new Args(a, 'history.undoLast').done(); ledgerOf(); const label = session.undo();
      if (!label) throw new AppError('nothing_to_undo', 'There is nothing to undo. Undo covers the changes made since the books were unlocked.');
      return { undid: label };
    },
    'account.add': (a) => {
      const A = new Args(a, 'account.add'), ledgerId = A.id('ledgerId'), name = A.str('name', { max: LIMIT.name }), type = A.oneOf('type', L.ACCOUNT_TYPES), openedOn = A.day('openedOn'), ccy = A.str('currency', { max: 3, optional: true }), openingText = A.str('openingText', { max: 40, optional: true, empty: true }); A.done();
      const ledger = ledgerOf(), lg = ledger.ledgers().find((l) => l.id === ledgerId); if (!lg) throw new AppError('not_found', 'Choose a ledger.'); const currency = ccy || lg.currency;
      try { money.digits(currency); } catch { throw new AppError('bad_currency', `Not a currency: ${currency}`); }
      const opening = openingText && openingText.trim() ? parse(openingText, currency, { signed: true }) : 0n;
      return commit({ id: wrapLedger(() => ledger.addAccount({ ledgerId, name, type, currency, openedOn, openingBalance: opening })) });
    },
    'account.close': (a) => { const A = new Args(a, 'account.close'), id = A.id('id'), on = A.day('on'); A.done(); wrapLedger(() => ledgerOf().closeAccount(id, on)); return commit({ id }); },
    // Correcting an account: its name and kind, its currency while it is empty, and the balance it started with.
    'account.update': (a) => {
      const A = new Args(a, 'account.update'), id = A.id('id'), name = A.str('name', { max: LIMIT.name }), type = A.oneOf('type', L.ACCOUNT_TYPES), ccy = A.str('currency', { max: 3, optional: true }), openingText = A.str('openingText', { max: 40, optional: true, empty: true }); A.done();
      const ledger = ledgerOf(), acct = accountsMap().get(id); if (!acct) throw new AppError('not_found', 'No such account.');
      const currency = ccy || acct.currency; try { money.digits(currency); } catch { throw new AppError('bad_currency', `Not a currency: ${currency}`); }
      const amount = openingText === undefined ? undefined : openingText.trim() ? parse(openingText, currency, { signed: true }) : 0n; // checked before anything changes
      wrapLedger(() => ledger.updateAccount(id, { name, type, currency }));
      if (amount !== undefined) {
        const open = ledger.transactions({ accountId: id, status: 'any' }).find((t) => t.kind === 'opening');
        if (!open) { if (amount !== 0n) wrapLedger(() => ledger.addTransaction({ type: 'entry', kind: 'opening', accountId: id, date: acct.openedOn, amount, payee: 'Opening balance' })); }
        else if (amount === 0n) { if (open.status !== 'void') wrapLedger(() => ledger.voidTransaction(open.id, 'Opening balance set to nothing')); }
        else { if (open.status === 'void') wrapLedger(() => ledger.unvoidTransaction(open.id)); wrapLedger(() => ledger.editTransaction(open.id, { amount })); }
      }
      return commit({ id });
    },
    'account.reopen': (a) => { const A = new Args(a, 'account.reopen'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().reopenAccount(id)); return commit({ id }); },
    'account.remove': (a) => { const A = new Args(a, 'account.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeAccount(id)); return commit({ id }); },
    'category.update': (a) => {
      const A = new Args(a, 'category.update'), id = A.id('id'), name = A.str('name', { max: LIMIT.name }), parentId = A.id('parentId', { optional: true }) ?? null; A.done();
      wrapLedger(() => ledgerOf().updateCategory(id, { name, parentId })); return commit({ id });
    },
    'category.remove': (a) => { const A = new Args(a, 'category.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeCategory(id)); return commit({ id }); },
    'category.addStarters': (a) => { const A = new Args(a, 'category.addStarters'), id = A.id('ledgerId'); A.done(); return commit({ added: addStarters(id) }); },
    'holiday.addUsual': (a) => { const A = new Args(a, 'holiday.addUsual'), id = A.id('ledgerId'); A.done(); const lg = ledgerOf().ledgers().find((l) => l.id === id); if (!lg) throw new AppError('not_found', 'Choose a set of books.'); return commit({ added: addHolidays(lg.currency) }); },
    'category.add': (a) => { const A = new Args(a, 'category.add'), ledgerId = A.id('ledgerId'), name = A.str('name', { max: LIMIT.name }), kind = A.oneOf('kind', ['income', 'expense']), parentId = A.id('parentId', { optional: true }) ?? null; A.done(); return commit({ id: wrapLedger(() => ledgerOf().addCategory({ ledgerId, name, kind, parentId })) }); },
    'category.archive': (a) => { const A = new Args(a, 'category.archive'), id = A.id('id'), archived = A.bool('archived', { dflt: true }); A.done(); wrapLedger(() => ledgerOf().archiveCategory(id, archived)); return commit({ id }); },
    'ledger.add': (a) => { const A = new Args(a, 'ledger.add'), name = A.str('name', { max: LIMIT.name }), kind = A.oneOf('kind', ['personal', 'business']), currency = A.str('currency', { max: 3 }), month = A.int('fiscalYearStartMonth', { min: 1, max: 12, optional: true }) ?? 1, starters = A.bool('starterCategories'); A.done(); try { money.digits(currency); } catch { throw new AppError('bad_currency', `Not a currency: ${currency}`); } const id = wrapLedger(() => ledgerOf().addLedger({ name, kind, currency, fiscalYearStartMonth: month })); if (starters) addStarters(id); return commit({ id }); },
    'ledger.update': (a) => { const A = new Args(a, 'ledger.update'), id = A.id('id'), name = A.str('name', { max: LIMIT.name }), month = A.int('fiscalYearStartMonth', { min: 1, max: 12, optional: true }); A.done(); wrapLedger(() => ledgerOf().updateLedger(id, { name, fiscalYearStartMonth: month })); return commit({ id }); },
    'ledger.remove': (a) => { const A = new Args(a, 'ledger.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeLedger(id)); return commit({ id }); },
    'rule.add': (a) => { const A = new Args(a, 'rule.add'), ledgerId = A.id('ledgerId'), contains = A.str('contains', { max: 100 }), categoryId = A.id('categoryId'); A.done(); return commit({ id: wrapLedger(() => ledgerOf().addRule({ ledgerId, contains, categoryId })) }); },
    'rule.remove': (a) => { const A = new Args(a, 'rule.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeRule(id)); return commit({ id }); },

    // ----- settings, notice -----
    'settings.set': (a) => {
      const A = new Args(a, 'settings.set'), idle = A.int('idleMinutes', { min: 0, max: 240, optional: true }), choice = A.raw('choice'), autoTheme = A.bool('autoTheme', { dflt: undefined }), updateChecks = A.bool('updateChecks', { dflt: undefined }), textSize = A.oneOf('textSize', ['normal', 'large', 'larger'], { optional: true }), rateUpdates = A.bool('rateUpdates', { dflt: undefined }), totalCurrency = A.str('totalCurrency', { max: 3, optional: true, empty: true }); A.done();
      const patch = {}; if (idle !== undefined) patch.idleMinutes = idle; if (choice !== undefined) { if (!choice || typeof choice !== 'object' || Array.isArray(choice)) throw new AppError('bad_request', 'settings.set: choice must be an object.'); patch.choice = choice; } if (rateUpdates !== undefined) patch.rateUpdates = rateUpdates; if (totalCurrency !== undefined) patch.totalCurrency = totalCurrency; if (autoTheme !== undefined) patch.autoTheme = autoTheme; if (updateChecks !== undefined) patch.updateChecks = updateChecks; if (textSize !== undefined) patch.textSize = textSize;
      const out = settings.set(patch); if (idle !== undefined) session.setIdleMinutes(idle); if (updateChecks && updates) updates.start(); if (rateUpdates && rates) rates.refresh().catch(() => {}); return out;
    },
    'notice.accept': (a) => { const A = new Args(a, 'notice.accept'), updateChecks = A.bool('updateChecks', { dflt: false }), rateUpdates = A.bool('rateUpdates', { dflt: false }); A.done(); const out = settings.set({ noticeAccepted: true, updateChecks, rateUpdates }); if (updateChecks && updates) updates.start(); if (rateUpdates && rates) rates.refresh().catch(() => {}); return out; },
    // ----- updates: off until the person says yes (see updates.js) -----
    'update.get': (a) => { new Args(a, 'update.get').done(); return updates ? updates.status() : { state: 'idle', enabled: false }; },
    'update.check': async (a) => { new Args(a, 'update.check').done(); if (!updates) return { state: 'off' }; const r = await updates.check(); return { state: r.state, version: r.version, message: r.state === 'unsupported' ? r.message : r.message ? 'Could not reach the release list. Nothing was changed.' : undefined, url: undefined }; },
    'update.install': (a) => { new Args(a, 'update.install').done(); return updates ? updates.installNow() : false; },
    // ----- what's new: the notes the app carries, for the versions not yet seen (recon-core) -----
    'whatsNew.get': (a) => {
      const A = new Args(a, 'whatsNew.get'), onStart = A.bool('onStart', { dflt: false }); A.done();
      let text = ''; try { text = changelog(); } catch { /* nothing to show */ }
      const { notes, remember } = due({ changelog: text, current: version, seen: settings.get().seenVersion, fresh: settings.fresh, onStart });
      if (remember) settings.setSeenVersion(remember);
      return notes;
    },
    'whatsNew.openOnline': async (a) => { new Args(a, 'whatsNew.openOnline').done(); await openPage('https://github.com/neogentrics/rt-abacus/blob/main/CHANGELOG.md'); return true; },
    // Help, About: the support page, in the person's own browser. The address is the app's own; the screen cannot choose it.
    'support.open': async (a) => { new Args(a, 'support.open').done(); await openPage(SUPPORT_PAGE); return true; },
    'update.openPage': async (a) => { new Args(a, 'update.openPage').done(); if (!updates) return false; await openPage(updates.pageUrl()); return true; },
  };
  const cx = currencyCommands({ Args, AppError, ledgerOf, positive, money, rates, settings, openPage, locale, today });
  Object.assign(commands, cx.commands);
  Object.assign(commands, billCommands({ Args, LIMIT, AppError, ledgerOf, wrapLedger, commit, positive, plainText, money, today }));
  Object.assign(commands, jobCommands({ Args, LIMIT, AppError, ledgerOf, wrapLedger, commit, rollback: () => session.rollback(), positive, plainText, money, locale, today }));
  Object.assign(commands, importCommands({ Args, AppError, ledgerOf, wrapLedger, commit, rollback: () => session.rollback(), session, settings, dialogs, money, fsApi }));
  Object.assign(commands, reportCommands({ Args, LIMIT, AppError, ledgerOf, wrapLedger, commit, positive, money, locale, today, copyBooks: () => session.fromBefore(ledgerOf().toBytes()), schedule: session.schedule, dialogs, settings, fsApi }));
  const names = Object.freeze(Object.keys(commands));
  async function call(name, args) {
    if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(commands, name)) throw new AppError('bad_request', 'Unknown command.');
    let size = 0; try { size = JSON.stringify(args ?? null).length; } catch { throw new AppError('bad_request', 'Arguments must be plain data.'); } if (size > 200 * 1024) throw new AppError('bad_request', 'Arguments are too large.');
    running = name; return commands[name](args);
  }
  return { call, names };
}

module.exports = { createApi, Args, LIMIT, isDay, localDay };
