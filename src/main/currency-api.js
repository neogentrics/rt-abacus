'use strict';
// The commands about other currencies: rates, the rate a transaction used, and totals in one currency.
// Every conversion is exact (recon-money); every rate is a decimal text that says where it came from and for which day.

function currencyCommands({ Args, AppError, ledgerOf, positive, money, rates, settings, openPage, locale, today }) {
  const dec = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value || '.';
  const known = (code) => { try { money.digits(code); return code; } catch { throw new AppError('bad_currency', `Not a currency: ${String(code).slice(0, 3)}`); } };
  const recordOf = (q) => ({ rate: q.rate, source: q.source, rateDate: q.rateDate, requestedDay: q.requestedDay, ...(q.attribution ? { attribution: q.attribution } : {}) });

  // Units of `to` per 1 `from` that two real amounts work out to, to 10 decimals.
  function worked(fromMinor, from, toMinor, to) {
    const abs = (n) => (n < 0n ? -n : n), a = abs(fromMinor) * 10n ** BigInt(money.digits(to)), b = abs(toMinor) * 10n ** BigInt(money.digits(from));
    const scaled = (b * 10n ** 10n + a / 2n) / a, s = scaled.toString().padStart(11, '0');
    return `${s.slice(0, -10)}.${s.slice(-10)}`.replace(/\.?0+$/, '') || '0';
  }
  const typedRate = (text) => {
    const s = String(text).trim().replace(dec, '.');
    if (!/^\d{1,12}(\.\d{1,30})?$/.test(s) || !/[1-9]/.test(s)) throw new AppError('bad_rate', 'Type the rate as a number, such as 1.0835.');
    return s;
  };
  const quoteOf = async (from, to, day) => (rates ? rates.quoteFor(from, to, day) : null);

  // What a transfer between two currencies keeps: what arrived (typed, or worked out from that day's rate) and the rate.
  async function transferSides({ from, to, out, inText, date }) {
    if (from.currency === to.currency) return { inn: out, rate: undefined };
    const q = await quoteOf(from.currency, to.currency, date);
    let inn;
    if (inText !== undefined && inText.trim()) inn = positive(inText, to.currency);
    else if (q) inn = money.convert(out, from.currency, to.currency, q.rate);
    else throw new AppError('bad_amount', 'There is no saved rate for that day. Type the amount that arrived.');
    if (inn <= 0n) throw new AppError('bad_amount', 'That rate gives nothing on the other side. Type the amount that arrived.');
    const byRate = q && money.convert(out, from.currency, to.currency, q.rate) === inn;
    return { inn, rate: byRate ? recordOf(q) : { rate: worked(out, from.currency, inn, to.currency), source: 'manual', rateDate: date } };
  }

  // An amount paid or earned in another currency than its account's. `sign` is the direction; `taken` is what the account really
  // moved (undefined to work it out from the rate); `before` is what the books already hold, kept when nothing about it changed.
  async function originalSide({ currency, originalText, rateText, account, date, sign, taken, before }) {
    known(currency);
    const orig = positive(originalText ?? '', currency) * sign, typed = rateText !== undefined && rateText.trim() ? typedRate(rateText) : null;
    let record;
    if (before && before.currency === currency && before.rate && (typed === null || typed === before.rate.rate) && before.date === date) record = before.rate;
    else {
      const q = await quoteOf(currency, account, date);
      if (typed !== null) record = q && q.rate === typed ? recordOf(q) : { rate: typed, source: 'manual', rateDate: date };
      else if (q) record = recordOf(q);
      else if (taken === undefined) throw new AppError('bad_rate', 'There is no saved rate for that day. Type the rate, or what the account took.');
    }
    const amount = taken !== undefined ? taken : money.convert(orig, currency, account, record.rate);
    if (amount === 0n) throw new AppError('bad_amount', 'At that rate this comes to nothing. Check the rate.');
    // The account moved a different sum than the rate says (the bank's own rate): keep the rate that really happened.
    if (!record || (typed === null && money.convert(orig, currency, account, record.rate) !== amount)) record = { rate: worked(orig, currency, amount, account), source: 'manual', rateDate: date };
    return { amount, original: { currency, amount: orig, rate: record } };
  }

  // Balances of one set of books in one currency, at today's saved rates. An account with no rate is left out and named.
  function totals(ledgerId, currency) {
    const ledger = ledgerOf(), lg = ledger.ledgers().find((l) => l.id === ledgerId); if (!lg) throw new AppError('not_found', 'Choose a ledger.');
    const into = currency || settings.get().totalCurrency || lg.currency; known(into);
    const balances = ledger.balances(), rows = [], missing = [], credits = new Map(); let total = 0n, oldest = null;
    for (const a of ledger.accounts().filter((x) => x.ledgerId === ledgerId)) {
      const balance = balances[a.id] ?? 0n, q = a.currency === into ? null : rates?.quote(a.currency, into, today());
      const row = { accountId: a.id, name: a.name, currency: a.currency, digits: money.digits(a.currency), balance: String(balance), converted: null };
      if (a.currency === into) row.converted = String(balance);
      else if (q) { row.converted = String(money.convert(balance, a.currency, into, q.rate)); Object.assign(row, { rate: q.rate, source: q.sourceName, rateDate: q.rateDate, stale: q.stale }); if (q.attribution) credits.set(q.source, q.attribution); if (!oldest || q.rateDate < oldest) oldest = q.rateDate; }
      else if (balance !== 0n) missing.push(a.currency);
      if (row.converted !== null) total += BigInt(row.converted);
      rows.push(row);
    }
    return { currency: into, digits: money.digits(into), total: String(total), rows, missing: [...new Set(missing)].sort(), oldestRate: oldest, credits: [...credits].map(([id, text]) => ({ id, text })), mixed: rows.some((r) => r.currency !== into) };
  }

  const need = () => { if (!rates) throw new AppError('bad_request', 'Exchange rates are not available.'); return rates; };
  const commands = {
    'rates.status': (a) => { new Args(a, 'rates.status').done(); return need().status(); },
    'rates.refresh': async (a) => { new Args(a, 'rates.refresh').done(); const r = await need().refresh({ byHand: true }); return { ...r, status: need().status() }; },
    'rates.quote': async (a) => {
      const A = new Args(a, 'rates.quote'), from = A.str('from', { max: 3 }), to = A.str('to', { max: 3 }), date = A.day('date'); A.done(); known(from); known(to);
      return quoteOf(from, to, date);
    },
    'rates.openSource': async (a) => { const A = new Args(a, 'rates.openSource'), id = A.oneOf('id', ['ecb', 'erapi', 'fawaz']); A.done(); const url = need().homeOf(id); if (url) await openPage(url); return Boolean(url); },
    'totals.get': (a) => { const A = new Args(a, 'totals.get'), ledgerId = A.id('ledgerId'), currency = A.str('currency', { max: 3, optional: true }); A.done(); return totals(ledgerId, currency); },
  };
  return { commands, transferSides, originalSide };
}

module.exports = { currencyCommands };
