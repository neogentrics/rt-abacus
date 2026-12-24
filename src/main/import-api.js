'use strict';
// Bringing a bank statement in. The file is read here, never sent anywhere; nothing is added until the person has seen what would be
// added and said so, and a whole import is one change, so one Undo takes it back. recon-import does the reading and the comparing.
const path = require('node:path');
const crypto = require('node:crypto');
const I = require('./modules/recon-import/import.js');

const MAX_ROWS = 5000, SHOWN_PROBLEMS = 50, TRANSFER_DAYS = 3;
const COLUMNS = ['date', 'payee', 'memo', 'amount', 'debit', 'credit'];
const day = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
// "SHELL 1234 12/03" and "SHELL 5678" are the same shop: numbers and punctuation are left out when a payee is compared
const plainPayee = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();
const headingKey = (rows, hasHeader) => crypto.createHash('sha256').update(hasHeader ? rows[0].map((c) => String(c).trim().toLowerCase()).join('\u0001') : `no headings:${rows[0].length}`).digest('hex').slice(0, 24);

const WORDS = {
  empty: 'There is nothing in that file.', bad_csv: 'That file does not read as a list of rows.', not_ofx: 'That file is not an OFX or QFX statement.', ofx_bad: 'That statement file is damaged.',
  ofx_error: 'The bank’s file holds an error message, not a statement.', ofx_empty: 'No bank or card statement was found in that file.', ofx_unsafe: 'That statement file holds something a bank would not send, so it was not read.',
  too_big: 'That file is too large.', too_many_rows: 'That file has too many rows.', bad_profile: 'Choose the date, the date format and the amount columns.',
};

function importCommands({ Args, AppError, ledgerOf, wrapLedger, commit, rollback, session, settings, dialogs, money, fsApi }) {
  const read = (fn) => { try { return fn(); } catch (e) { if (e instanceof I.ImportError) throw new AppError(`import_${e.code}`, WORDS[e.code] || e.message); throw e; } };
  // the statement being looked at; it goes when the books lock
  const pending = (token) => { const p = session.scratch; ledgerOf(); if (!p || p.token !== token) throw new AppError('import_gone', 'Choose the statement file again.'); return p; };
  const accountOf = (id) => { const a = ledgerOf().accounts().find((x) => x.id === id); if (!a) throw new AppError('not_found', 'Choose an account.'); if (a.closedOn) throw new AppError('account_closed', `${a.name} is closed.`); return a; };

  // What the person chose on the screen, made into a profile recon-import will accept. Nothing else in it is kept.
  const profileFrom = (raw) => {
    const bad = () => new AppError('import_bad_profile', WORDS.bad_profile);
    if (!raw || typeof raw !== 'object' || !raw.columns || typeof raw.columns !== 'object') throw bad();
    const columns = {}; for (const k of COLUMNS) { const v = raw.columns[k]; if (Number.isInteger(v) && v >= 0) columns[k] = v; }
    const comma = raw.decimal === ',';
    const p = { kind: 'csv', name: 'My bank', hasHeader: raw.hasHeader !== false, skipRows: 0, delimiter: null, columns, dateFormat: String(raw.dateFormat || ''), decimal: comma ? ',' : '.', thousands: comma ? '.' : ',', amountSign: raw.amountSign === -1 ? -1 : 1 };
    try { I.validateProfile(p); } catch { throw bad(); }
    return p;
  };

  // The category this payee was given last time, for money going the same way.
  const lastCategories = (ledgerId) => {
    const ledger = ledgerOf(), live = new Set(ledger.categories().filter((c) => !c.archived).map((c) => c.id)), out = new Map();
    for (const t of ledger.transactions({ ledgerId, includeOpening: false }).sort((a, b) => a.date.localeCompare(b.date))) {
      if (t.type !== 'entry' || t.splits.length !== 1 || !live.has(t.splits[0].categoryId)) continue;
      const p = plainPayee(t.payee); if (p) out.set(`${BigInt(t.amount) < 0n}|${p}`, t.splits[0].categoryId);
    }
    return out;
  };

  // An entry in another of the person's accounts that is the other half of this row: the same money, the other way, days apart.
  const otherHalves = (account, items) => {
    const ledger = ledgerOf(), accounts = new Map(ledger.accounts().map((a) => [a.id, a])), used = new Set(), out = new Map();
    const entries = ledger.transactions({ ledgerId: account.ledgerId, includeOpening: false }).filter((t) => { const a = accounts.get(t.accountId); return t.type === 'entry' && t.accountId !== account.id && a && !a.closedOn && a.currency === account.currency; });
    for (const it of items) {
      if (it.status !== 'new') continue;
      const hit = entries.filter((t) => !used.has(t.id) && BigInt(t.amount) === -it.amount && t.date >= day(it.date, -TRANSFER_DAYS) && t.date <= day(it.date, TRANSFER_DAYS))
        .sort((a, b) => Math.abs(Date.parse(a.date) - Date.parse(it.date)) - Math.abs(Date.parse(b.date) - Date.parse(it.date)))[0];
      if (hit) { used.add(hit.id); out.set(it.index, { txId: hit.id, date: hit.date, payee: hit.payee || '', accountName: accounts.get(hit.accountId).name }); }
    }
    return out;
  };

  return {
    'import.choose': async (a) => {
      new Args(a, 'import.choose').done(); ledgerOf();
      const file = await dialogs.openStatement(); if (!file) return null;
      let bytes; try { if (fsApi.statSync(file).size > I.LIMITS.maxBytes) throw new AppError('import_too_big', WORDS.too_big); bytes = fsApi.readFileSync(file); }
      catch (e) { if (e instanceof AppError) throw e; throw new AppError('unreadable', 'That file could not be read.'); }
      ledgerOf(); // still unlocked after the dialog
      const token = crypto.randomBytes(16).toString('hex'), name = path.basename(file);
      const head = bytes.subarray(0, 4000).toString('latin1');
      if (/\.(ofx|qfx)$/i.test(name) || /OFXHEADER|<OFX>/i.test(head)) {
        const parsed = read(() => I.parseOfx(bytes, { money }));
        if (parsed.accounts.some((x) => x.items.length > MAX_ROWS)) throw new AppError('import_too_many_rows', `That statement has more than ${MAX_ROWS} rows. Ask the bank for a shorter period.`);
        session.scratch = { token, kind: 'ofx', accounts: parsed.accounts, warnings: parsed.warnings };
        return { token, kind: 'ofx', name, statements: parsed.accounts.map((x, index) => ({ index, ending: x.accountIdEnding, type: x.accountType || x.kind, currency: x.currency, count: x.items.length })) };
      }
      const rows = read(() => I.parseCsv(I.decodeText(bytes).text).rows);
      if (!rows.length) throw new AppError('import_empty', WORDS.empty);
      if (rows.length > MAX_ROWS + 100) throw new AppError('import_too_many_rows', `That file has more than ${MAX_ROWS} rows. Ask the bank for a shorter period.`);
      const guess = read(() => I.suggestProfile(rows)), saved = settings.mapping(headingKey(rows, guess.profile.hasHeader)), profile = saved || guess.profile;
      session.scratch = { token, kind: 'csv', rows };
      const width = rows.slice(0, 50).reduce((n, r) => Math.max(n, r.length), 0), cell = (v) => String(v ?? '').slice(0, 40);
      return { token, kind: 'csv', name, columns: Array.from({ length: Math.min(width, 60) }, (_, i) => ({ index: i, heading: profile.hasHeader ? cell(rows[0][i]) : '', example: cell(rows[profile.hasHeader ? 1 : 0]?.[i]) })),
        profile: { hasHeader: profile.hasHeader, columns: profile.columns, dateFormat: profile.dateFormat || '', decimal: profile.decimal, amountSign: profile.amountSign }, ready: Boolean(saved) || !guess.needs.filter((n) => n !== 'payeeColumn').length, saved: Boolean(saved), dateFormats: I.DATE_FORMATS };
    },

    'import.plan': (a) => {
      const A = new Args(a, 'import.plan'), token = A.str('token', { max: 64 }), accountId = A.id('accountId'), statement = A.int('statement', { min: 0, max: 100, optional: true }) ?? 0, raw = A.raw('profile'); A.done();
      const p = pending(token), ledger = ledgerOf(), account = accountOf(accountId), currency = account.currency;
      let items, problems, warnings = [], profile = null, bank = null;
      if (p.kind === 'ofx') {
        const s = p.accounts[statement]; if (!s) throw new AppError('bad_request', 'Choose a statement in the file.');
        if (s.currency !== currency) throw new AppError('import_currency', `That statement is in ${s.currency} and ${account.name} is in ${currency}. Choose an account in ${s.currency}.`);
        items = s.items; problems = s.problems; warnings = p.warnings; if (s.ledgerBalance?.asOf) bank = s.ledgerBalance;
      } else {
        profile = profileFrom(raw);
        ({ items, problems, warnings } = read(() => I.csvToCandidates(p.rows, profile, { money, currency })));
      }
      // the person's own rules come first (the longest words are the most particular), then what the payee was given last time
      const cats = new Map(ledger.categories().filter((c) => !c.archived).map((c) => [c.id, c]));
      const rules = ledger.rules(account.ledgerId).filter((r) => cats.has(r.categoryId)).sort((a, b) => b.contains.length - a.contains.length)
        .map((r) => ({ id: r.id, if: { payeeContains: r.contains, direction: cats.get(r.categoryId).kind === 'income' ? 'in' : 'out' }, then: { categoryId: r.categoryId } }));
      const plan = I.buildPlan({ accountId, currency, items, existing: ledger.transactions({ accountId, status: 'any' }), ledger, rules });
      const guesses = lastCategories(account.ledgerId), halves = otherHalves(account, plan.items);
      for (const it of plan.items) {
        it.categoryId = it.status === 'new' ? it.categoryId || guesses.get(`${it.amount < 0n}|${plainPayee(it.payee)}`) || null : null;
        it.early = it.date < account.openedOn; if (it.early) it.selected = false; // the opening balance may already hold it
      }
      p.plan = plan; p.halves = halves; p.accountId = accountId; p.profile = profile; p.bank = bank;
      return { digits: money.digits(currency), currency, summary: plan.summary,
        rows: plan.items.map((it) => ({ index: it.index, date: it.date, amount: String(it.amount), payee: it.payee, memo: it.memo.slice(0, 200), status: it.status, selected: it.selected, early: it.early, odd: it.warnings.length > 0, categoryId: it.categoryId, transfer: halves.get(it.index) || null })),
        openedOn: account.openedOn, problems: problems.slice(0, SHOWN_PROBLEMS).map((x) => ({ line: x.line, message: x.message })), problemCount: problems.length, cut: warnings.some((w) => w.code === 'truncated') };
    },

    'import.apply': (a) => {
      const A = new Args(a, 'import.apply'), token = A.str('token', { max: 64 }), take = A.raw('rows'), cats = A.raw('categories'), joined = A.raw('transfers'); A.done();
      const p = pending(token), ledger = ledgerOf(); if (!p.plan) throw new AppError('import_gone', 'Look at what would be added first.');
      const account = accountOf(p.accountId), items = p.plan.items;
      const indexes = (v) => { if (!Array.isArray(v) || v.some((i) => !Number.isInteger(i) || !items[i])) throw new AppError('bad_request', 'Those rows are not in the statement.'); return new Set(v); };
      const chosen = indexes(take), transfers = indexes(joined || []), mine = new Set(ledger.categories().filter((c) => c.ledgerId === account.ledgerId).map((c) => c.id));
      if (!chosen.size) throw new AppError('import_nothing', 'Nothing is ticked, so there is nothing to add.');
      for (const it of items) {
        it.selected = chosen.has(it.index);
        if (cats && Object.prototype.hasOwnProperty.call(cats, it.index)) { const c = cats[it.index]; if (c !== null && c !== '' && !mine.has(c)) throw new AppError('not_found', 'Choose a category from these books.'); it.categoryId = c || null; }
      }
      const joins = items.filter((it) => it.selected && transfers.has(it.index) && p.halves.has(it.index));
      for (const it of joins) it.selected = false; // added below as one transfer, not as a second entry
      let added = 0;
      try {
        wrapLedger(() => {
          const specs = I.toSpecs([p.plan]); if (specs.length) added = I.applyImport(ledger, specs).ids.length;
          for (const it of joins) {
            const other = ledger.getTransaction(p.halves.get(it.index).txId);
            if (other.status !== 'active' || BigInt(other.amount) !== -it.amount) throw new AppError('import_changed', 'The other half of a transfer has changed. Look at the statement again.');
            const out = it.amount < 0n, size = out ? -it.amount : it.amount, here = account.id, there = other.accountId;
            ledger.voidTransaction(other.id, 'matched as a transfer on import');
            ledger.addTransaction({ type: 'transfer', date: out ? it.date : other.date, from: { accountId: out ? here : there, amount: -size }, to: { accountId: out ? there : here, amount: size }, payee: other.payee || it.payee || 'Transfer', memo: it.memo, cleared: true,
              refs: [...new Set([it.ref, it.fingerprint, ...(other.refs || [])].filter(Boolean))].slice(0, 4) });
            added++;
          }
        });
      } catch (e) { rollback(); throw e; }
      if (p.profile) settings.saveMapping(headingKey(p.rows, p.profile.hasHeader), p.profile);
      const balance = p.bank ? I.checkBalance(ledger, account.id, p.bank) : null;
      session.scratch = null;
      return commit({ added, transfers: joins.length, balance: balance && { matches: balance.matches, bank: String(balance.expected), books: String(balance.actual), asOf: p.bank.asOf, currency: account.currency, digits: money.digits(account.currency) } });
    },
  };
}

module.exports = { importCommands, plainPayee };
