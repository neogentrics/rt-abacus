'use strict';
// The commands for jobs, shifts and pay. Same rules as api.js: every argument is checked, typed amounts become whole numbers here, and
// the books are only changed through recon-ledger. All pay figures are gross: no tax is worked out.

const KINDS = Object.freeze(['hourly', 'salary', 'gig']);
const FREQUENCIES = Object.freeze(['weekly', 'fortnightly', 'twice', 'monthly']);
const AHEAD = 60, BACK = 90, RECENT_SHIFTS = 40; // days, days, rows

const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dayNumber = (iso) => +iso.slice(8, 10);
const monthEnd = (iso) => addDays(iso, 1).slice(5, 7) !== iso.slice(5, 7);

/** The pay period rule: `end` is the last day of one period (the next one to finish). */
function periodRule(frequency, end, { secondDay, lastDay = false } = {}) {
  const day = lastDay && monthEnd(end) ? 'last' : dayNumber(end);
  if (frequency === 'weekly' || frequency === 'fortnightly') return { type: 'weekly', every: frequency === 'weekly' ? 1 : 2, start: end };
  if (frequency === 'monthly') return { type: 'monthly', every: 1, day, start: end };
  return { type: 'semimonthly', every: 1, days: [day, secondDay], start: end };
}
/** The form's choices that give this rule, or null if the form cannot say it. */
function periodChoices(rule) {
  const every = rule.every || 1, out = { periodEnd: rule.start, secondDay: undefined, lastDay: rule.day === 'last' || (rule.days || [])[0] === 'last' };
  if (rule.type === 'weekly' && every <= 2) return { ...out, frequency: every === 1 ? 'weekly' : 'fortnightly' };
  if (rule.type === 'monthly' && every === 1) return { ...out, frequency: 'monthly' };
  if (rule.type === 'semimonthly' && every === 1) return { ...out, frequency: 'twice', secondDay: rule.days[1] };
  return null;
}

function jobCommands({ Args, LIMIT, AppError, ledgerOf, wrapLedger, commit, rollback, positive, plainText, money, locale, today }) {
  const dec = new Intl.NumberFormat(locale).formatToParts(1.5).find((p) => p.type === 'decimal')?.value || '.';
  // hours, a multiplier or a percent, as typed: kept as exact decimal text
  const number = (A, key, label, max) => {
    const raw = (A.str(key, { max: 20, optional: true, empty: true }) || '').trim(); if (!raw) return undefined;
    const s = raw.split(dec).join('.'); if (!/^\d{1,4}(\.\d{1,4})?$/.test(s) || Number(s) > max) throw new AppError('bad_amount', `${label} must be a number up to ${max}.`);
    return s;
  };
  const whole = (A, key, label, max) => A.int(key, { min: 0, max, optional: true }) ?? 0;
  const ledgerId = (A) => { const id = A.id('ledgerId'); if (!ledgerOf().ledgers().some((l) => l.id === id)) throw new AppError('not_found', 'No such set of books.'); return id; };
  const jobOf = (id) => { const j = ledgerOf().jobs().find((x) => x.id === id); if (!j) throw new AppError('not_found', 'That job is no longer in the books.'); return j; };
  const currencyOf = (job) => (job.depositAccountId ? ledgerOf().accounts().find((a) => a.id === job.depositAccountId).currency : ledgerOf().ledgers().find((l) => l.id === job.ledgerId).currency);
  const amountOrZero = (text, currency) => ((text || '').trim() ? positive(text, currency) : 0n);
  const optionalId = (A, key) => { const v = A.raw(key); if (v !== undefined && v !== null && v !== '' && (typeof v !== 'string' || v.length > LIMIT.ids)) throw new AppError('bad_request', `${key} is not valid.`); return v || null; };

  const payOut = (p, accounts) => {
    const digits = money.digits(p.currency), out = { jobId: p.jobId, on: p.on, name: p.name, kind: p.kind, periodStart: p.periodStart, periodEnd: p.periodEnd, payDate: p.payDate, currency: p.currency, digits, accountId: p.accountId, accountName: p.accountId ? accounts.get(p.accountId)?.name || '' : '',
      minutes: p.minutes, otMinutes: p.otMinutes, nightMinutes: p.nightMinutes, gigs: p.gigs, shiftCount: p.shiftCount, status: p.status, open: p.open, late: p.late, receivedDate: p.receivedDate };
    for (const k of ['regular', 'overtime', 'night', 'tips', 'gross', 'takeHome', 'fee', 'expected']) out[k] = String(p[k]);
    out.received = p.received === null ? null : String(p.received); out.difference = p.difference === null ? null : String(p.difference);
    return out;
  };

  // Everything the form says about a job, as the ledger wants it.
  const jobSpec = (A, ledger, keepRule = null) => {
    const kind = A.oneOf('kind', KINDS), accountId = optionalId(A, 'accountId');
    const account = accountId ? ledgerOf().accounts().find((a) => a.id === accountId) : null; if (accountId && !account) throw new AppError('not_found', 'Choose an account.');
    const currency = account ? account.currency : ledger.currency;
    const spec = { name: A.str('name', { max: LIMIT.name }), employer: A.str('employer', { max: LIMIT.payee, optional: true, empty: true }) || '', kind, rate: positive(A.str('rateText', { max: 40 }), currency), depositAccountId: accountId, categoryId: optionalId(A, 'categoryId') };
    if (keepRule) spec.payRule = keepRule;
    else {
      const frequency = A.oneOf('frequency', FREQUENCIES), end = A.day('periodEnd'), lastDay = A.bool('lastDay'), second = A.raw('secondDay');
      if (second !== undefined && second !== null && second !== 'last' && !(Number.isInteger(second) && second >= 1 && second <= 31)) throw new AppError('bad_request', 'The second day must be from 1 to 31, or the last day.');
      if (frequency === 'twice') { if (second === undefined || second === null) throw new AppError('bad_request', 'Choose the second day of the month.'); if (second === (lastDay && monthEnd(end) ? 'last' : dayNumber(end))) throw new AppError('same_days', 'The two days of the month must be different.'); }
      spec.payRule = periodRule(frequency, end, { secondDay: second, lastDay });
    }
    spec.payLagDays = A.int('lagDays', { min: 0, max: 60 }); spec.weekend = A.oneOf('weekend', ['none', 'before', 'after']);
    const hourly = kind === 'hourly', weekStart = A.int('weekStart', { min: 0, max: 6, optional: true }) ?? 1;
    const overtime = A.bool('overtime'), after = number(A, 'overtimeAfter', 'Hours before overtime', 168), multiplier = number(A, 'overtimeMultiplier', 'The overtime multiplier', 10), night = A.str('nightExtraText', { max: 40, optional: true, empty: true });
    const perHour = hourly ? amountOrZero(night, currency) : 0n;
    spec.weekStart = weekStart; spec.overtime = { enabled: hourly && overtime, afterHours: after || '40', multiplier: multiplier || '1.5' }; const nightFrom = A.str('nightFrom', { max: 5, optional: true, empty: true }), nightTo = A.str('nightTo', { max: 5, optional: true, empty: true });
    spec.nightExtra = { enabled: perHour > 0n, perHour, ...(nightFrom ? { from: nightFrom } : {}), ...(nightTo ? { to: nightTo } : {}) };
    spec.tipsEnabled = A.bool('tips'); spec.tipsInPay = A.bool('tipsInPay', { dflt: true });
    const takeType = A.oneOf('takeHomeType', ['none', 'amount', 'percent'], { optional: true }) || 'none', takeText = A.str('takeHomeText', { max: 40, optional: true, empty: true });
    spec.takeHome = null;
    if (takeType === 'amount') spec.takeHome = { type: 'amount', value: positive(takeText || '', currency) };
    if (takeType === 'percent') { const v = number(A, 'takeHomeText', 'The take-home percent', 100); if (!v) throw new AppError('bad_amount', 'Type the percent that reaches you.'); spec.takeHome = { type: 'percent', value: v }; }
    const instant = A.bool('instant'), feeType = A.oneOf('feeType', ['flat', 'percent'], { optional: true }) || 'flat', feeText = A.str('feeText', { max: 40, optional: true, empty: true });
    spec.payout = { mode: 'direct' };
    if (instant && kind !== 'salary') spec.payout = { mode: 'instant', fee: feeType === 'flat' ? { type: 'flat', value: amountOrZero(feeText, currency) } : { type: 'percent', value: number(A, 'feeText', 'The fee percent', 100) || '0' } };
    return spec;
  };

  const shiftValues = (A, job) => ({
    date: A.day('date'), minutes: whole(A, 'minutes', 'Minutes', 1440), nightMinutes: whole(A, 'nightMinutes', 'Night minutes', 1440), gigs: whole(A, 'gigs', 'Jobs done', 1000),
    tips: amountOrZero(A.str('tipsText', { max: 40, optional: true, empty: true }), currencyOf(job)), memo: A.str('memo', { max: 500, optional: true, empty: true }) || '',
  });

  return {
    'jobs.view': (a) => {
      const A = new Args(a, 'jobs.view'), lid = ledgerId(A); A.done();
      const ledger = ledgerOf(), now = today(), accounts = new Map(ledger.accounts().map((x) => [x.id, x]));
      return wrapLedger(() => {
        const all = ledger.payouts({ ledgerId: lid, from: addDays(now, -BACK), to: addDays(now, AHEAD), today: now });
        // nothing earned in a finished period is not worth a line; the period still running is shown even at zero
        const due = all.filter((p) => p.status === 'expected' && (p.gross > 0n || (p.open && p.periodStart <= now))), received = all.filter((p) => p.status === 'received').reverse();
        const shifts = ledger.shifts({}), mine = new Map(ledger.jobs(lid).map((j) => [j.id, j]));
        const jobs = [...mine.values()].map((j) => { const currency = currencyOf(j), next = due.find((p) => p.jobId === j.id && p.payDate >= now);
          return { id: j.id, name: j.name, employer: j.employer, kind: j.kind, rate: j.rate, currency, digits: money.digits(currency), choices: periodChoices(j.payRule), payLagDays: j.payLagDays, tips: j.tipsEnabled, endedOn: j.endedOn, instant: j.payout.mode === 'instant',
            next: next ? { payDate: next.payDate, expected: String(next.expected) } : null, hasHistory: j.received.length > 0 || shifts.some((s) => s.jobId === j.id) }; }).sort((x, y) => x.name.localeCompare(y.name));
        const recent = shifts.filter((s) => mine.has(s.jobId)).reverse().slice(0, RECENT_SHIFTS).map((s) => { const j = mine.get(s.jobId), currency = currencyOf(j); return { id: s.id, jobId: s.jobId, jobName: j.name, date: s.date, minutes: s.minutes, nightMinutes: s.nightMinutes, gigs: s.gigs, tips: s.tips, currency, digits: money.digits(currency), memo: s.memo }; });
        return { today: now, jobs, due: due.map((p) => payOut(p, accounts)), received: received.map((p) => payOut(p, accounts)), shifts: recent };
      });
    },
    'job.get': (a) => {
      const A = new Args(a, 'job.get'), id = A.id('id'); A.done(); const j = jobOf(id), currency = currencyOf(j), text = (v) => plainText(BigInt(v), currency);
      return { id: j.id, ledgerId: j.ledgerId, name: j.name, employer: j.employer, kind: j.kind, rateText: text(j.rate), accountId: j.depositAccountId, categoryId: j.categoryId, choices: periodChoices(j.payRule), lagDays: j.payLagDays, weekend: j.weekend, weekStart: j.weekStart,
        overtime: j.overtime.enabled, overtimeAfter: j.overtime.afterHours.replace('.', dec), overtimeMultiplier: j.overtime.multiplier.replace('.', dec), nightExtraText: j.nightExtra.enabled ? text(j.nightExtra.perHour) : '', nightFrom: j.nightExtra.from, nightTo: j.nightExtra.to, tips: j.tipsEnabled, tipsInPay: j.tipsInPay,
        takeHomeType: j.takeHome?.type || 'none', takeHomeText: !j.takeHome ? '' : j.takeHome.type === 'amount' ? text(j.takeHome.value) : j.takeHome.value.replace('.', dec),
        instant: j.payout.mode === 'instant', feeType: j.payout.fee?.type || 'flat', feeText: !j.payout.fee ? '' : j.payout.fee.type === 'flat' ? (j.payout.fee.value === '0' ? '' : text(j.payout.fee.value)) : j.payout.fee.value.replace('.', dec), endedOn: j.endedOn };
    },
    'job.add': (a) => {
      const A = new Args(a, 'job.add'), lid = ledgerId(A), spec = jobSpec(A, ledgerOf().ledgers().find((l) => l.id === lid)); A.done();
      return commit({ id: wrapLedger(() => ledgerOf().addJob({ ...spec, ledgerId: lid })) });
    },
    // The whole form, every time. A repeat the form cannot show is kept when no frequency is sent.
    'job.edit': (a) => {
      const A = new Args(a, 'job.edit'), id = A.id('id'), j = jobOf(id), keep = A.bool('keepPeriods');
      const spec = jobSpec(A, ledgerOf().ledgers().find((l) => l.id === j.ledgerId), keep ? j.payRule : null); A.done();
      wrapLedger(() => ledgerOf().editJob(id, spec)); return commit({ id });
    },
    'job.end': (a) => { const A = new Args(a, 'job.end'), id = A.id('id'), raw = A.raw('on'); const on = raw === null ? null : A.day('on'); A.done(); wrapLedger(() => ledgerOf().editJob(id, { endedOn: on })); return commit({ id }); },
    'job.remove': (a) => { const A = new Args(a, 'job.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeJob(id)); return commit({ id }); },

    'shift.get': (a) => {
      const A = new Args(a, 'shift.get'), id = A.id('id'); A.done(); const s = ledgerOf().shifts({}).find((x) => x.id === id); if (!s) throw new AppError('not_found', 'That shift is no longer in the books.');
      return { id: s.id, jobId: s.jobId, date: s.date, minutes: s.minutes, nightMinutes: s.nightMinutes, gigs: s.gigs, tipsText: s.tips === '0' ? '' : plainText(BigInt(s.tips), currencyOf(jobOf(s.jobId))), memo: s.memo };
    },
    'shift.add': (a) => { const A = new Args(a, 'shift.add'), jobId = A.id('jobId'), values = shiftValues(A, jobOf(jobId)); A.done(); return commit({ id: wrapLedger(() => ledgerOf().addShift({ jobId, ...values })) }); },
    // a week typed at once: all of it or none, and one step to undo
    'shift.addMany': (a) => {
      const A = new Args(a, 'shift.addMany'), jobId = A.id('jobId'), list = A.raw('shifts'); A.done();
      if (!Array.isArray(list) || !list.length || list.length > 31) throw new AppError('bad_request', 'shift.addMany: give 1 to 31 shifts.');
      const job = jobOf(jobId), all = list.map((one) => { if (!one || typeof one !== 'object' || Array.isArray(one)) throw new AppError('bad_request', 'shift.addMany: each shift must be an object.'); const I = new Args(one, 'shift.addMany'), values = shiftValues(I, job); I.done(); return values; });
      try { return commit({ ids: wrapLedger(() => all.map((values) => ledgerOf().addShift({ jobId, ...values }))) }); } catch (e) { rollback(); throw e; }
    },
    'shift.edit': (a) => {
      const A = new Args(a, 'shift.edit'), id = A.id('id'), s = ledgerOf().shifts({}).find((x) => x.id === id); if (!s) throw new AppError('not_found', 'That shift is no longer in the books.');
      const values = shiftValues(A, jobOf(s.jobId)); A.done(); wrapLedger(() => ledgerOf().editShift(id, values)); return commit({ id });
    },
    'shift.remove': (a) => { const A = new Args(a, 'shift.remove'), id = A.id('id'); A.done(); wrapLedger(() => ledgerOf().removeShift(id)); return commit({ id }); },

    // ----- the money arriving -----
    'pay.candidates': (a) => {
      const A = new Args(a, 'pay.candidates'), id = A.id('jobId'), on = A.day('on'); A.done(); const j = jobOf(id), currency = currencyOf(j), accounts = new Map(ledgerOf().accounts().map((x) => [x.id, x]));
      return wrapLedger(() => ({ items: ledgerOf().payCandidates(id, on).slice(0, 10).map((t) => ({ id: t.id, date: t.date, amount: t.amount, payee: t.payee, accountName: accounts.get(t.accountId).name, currency: accounts.get(t.accountId).currency, digits: money.digits(accounts.get(t.accountId).currency) })), currency }));
    },
    // With txId: that deposit is this pay. Without: add the deposit now.
    'pay.received': (a) => {
      const A = new Args(a, 'pay.received'), id = A.id('jobId'), on = A.day('on'), txId = A.id('txId', { optional: true }), date = A.day('date', { optional: true }), amountText = A.str('amountText', { max: 40, optional: true }), accountId = A.id('accountId', { optional: true }); A.done();
      const j = jobOf(id), opts = {}; if (txId !== undefined) opts.txId = txId; else { if (date !== undefined) opts.date = date; if (accountId !== undefined) opts.accountId = accountId; if (amountText !== undefined) opts.amount = positive(amountText, accountId ? ledgerOf().accounts().find((x) => x.id === accountId)?.currency || currencyOf(j) : currencyOf(j)); }
      return commit({ txId: wrapLedger(() => ledgerOf().markReceived(id, on, opts)) });
    },
    'pay.undo': (a) => { const A = new Args(a, 'pay.undo'), id = A.id('jobId'), on = A.day('on'); A.done(); wrapLedger(() => ledgerOf().unmarkReceived(id, on)); return commit({ jobId: id }); },
  };
}

module.exports = { jobCommands, periodRule, periodChoices, KINDS, FREQUENCIES };
