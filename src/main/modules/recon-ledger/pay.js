'use strict';
// Recon Ledger, part three: what each job should pay, when it should land, and matching it with what really did.
// Attached to the books by ledger.js, after plans.js (which stores the jobs and shifts).
//
// The rules the app can lean on:
//  - A job's pay rule gives the LAST day of each pay period. A period runs from the day after the one before it, up to and including that day.
//    Pay lands that many days later, moved off weekends and listed holidays as the job says.
//  - Hourly: the rate is per hour. Past the weekly hours (the job's own week, starting on its own day) an hour is paid at the multiplier,
//    counted in date order and credited to the period the shift falls in. Night hours earn the night extra on top (not multiplied).
//    Salary: the rate is the gross for one pay period. Gig: the rate is per job done. Tips are added; a job can say its tips are not part
//    of the deposit (cash in hand), and then they count in the gross but not in what is expected to land.
//  - Instant pay (hourly and gig): every worked day is its own payout, landing that day, less the fee.
//  - These are GROSS figures. No tax is worked out. Take-home is what the person says it is: a set amount, or a percent of the pay.
//  - Every amount is exact: each line is worked out as a fraction and rounded half up to the currency's smallest unit once.

const SEARCH_BACK = 80, SEARCH_AHEAD = 20, MATCH_DAYS = 10;

function attach(api, c) {
  const { d, need, bad, isDay, clone, now, record, accounts, ledgers, txs, schedule } = c;
  const actor = c.actor;
  const engine = () => { if (!schedule) throw bad('no_schedule', 'give createLedger the recon-schedule module to work out pay: createLedger({ money, schedule })'); return schedule; };
  const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
  const jobOf = (id) => need(new Map(d.jobs.map((j) => [j.id, j])), id, 'job');
  const frac = (s) => { const [i, f = ''] = String(s).split('.'); return [BigInt(i + f), 10n ** BigInt(f.length)]; }; // a decimal text, exactly
  const round = (num, den) => (num * 2n + den) / (den * 2n); // half up; nothing here is below zero
  const holidayDays = () => new Set(d.holidays.map((h) => engine().parse(h.date)));

  function previousEnd(rule, firstEnd) {
    const S = engine(), every = rule.every || 1;
    if (rule.type === 'weekly') return firstEnd - 7 * every;
    const s = S.civil(rule.start); let from;
    if (rule.type === 'yearly') from = S.day(s.y - every * 2, 1, 1); else { const idx = s.y * 12 + s.m - 1 - every * 2; from = S.day(Math.floor(idx / 12), (idx % 12) + 1, 1); }
    const list = S.occurrences({ ...rule, start: from }, from, firstEnd - 1); return list[list.length - 1];
  }
  // The pay periods whose last day is in [a, z] (day numbers).
  function periods(job, a, z) {
    const S = engine(), rule = { ...job.payRule, start: S.parse(job.payRule.start) };
    const ends = S.occurrences(rule, rule.start, z); if (!ends.length) return [];
    const before = previousEnd(rule, ends[0]);
    return ends.map((end, i) => ({ start: (i ? ends[i - 1] : before) + 1, end })).filter((p) => p.end >= a);
  }
  // How many minutes of each shift are past the weekly hours.
  function overtime(job, shifts) {
    const out = new Map(); if (job.kind !== 'hourly' || !job.overtime.enabled) return out;
    const S = engine(), [n, den] = frac(job.overtime.afterHours), limit = Number(round(n * 60n, den)), worked = new Map();
    for (const s of shifts) { const week = Math.floor((S.parse(s.date) + 4 - job.weekStart) / 7), before = worked.get(week) || 0; out.set(s.id, Math.max(0, before + s.minutes - Math.max(before, limit))); worked.set(week, before + s.minutes); }
    return out;
  }
  function figure(job, shifts, ot) { // what these shifts are worth
    const rate = BigInt(job.rate), sum = (k) => shifts.reduce((n, s) => n + s[k], 0), minutes = job.kind === 'gig' ? 0 : sum('minutes'), gigs = sum('gigs');
    const otMinutes = shifts.reduce((n, s) => n + (ot.get(s.id) || 0), 0), night = job.kind === 'hourly' && job.nightExtra.enabled ? sum('nightMinutes') : 0, tips = shifts.reduce((n, s) => n + BigInt(s.tips), 0n);
    let regular = 0n, extra = 0n;
    if (job.kind === 'hourly') { regular = round(BigInt(minutes - otMinutes) * rate, 60n); const [m, md] = frac(job.overtime.multiplier); extra = round(BigInt(otMinutes) * rate * m, 60n * md); }
    else if (job.kind === 'salary') regular = rate; else regular = BigInt(gigs) * rate;
    const nightPay = round(BigInt(night) * BigInt(job.nightExtra.perHour), 60n), gross = regular + extra + nightPay + tips;
    const paid = gross - (job.tipsInPay ? 0n : tips);
    let take = paid; if (job.takeHome) { if (job.takeHome.type === 'amount') take = paid > 0n ? BigInt(job.takeHome.value) : 0n; else { const [p, pd] = frac(job.takeHome.value); take = round(paid * p, pd * 100n); } }
    let fee = 0n; if (job.payout.mode === 'instant' && take > 0n) { const f = job.payout.fee; if (f.type === 'flat') fee = BigInt(f.value) < take ? BigInt(f.value) : take; else { const [p, pd] = frac(f.value); fee = round(take * p, pd * 100n); } }
    return { regular, overtime: extra, night: nightPay, tips, gross, takeHome: take, fee, expected: take - fee, minutes, otMinutes, nightMinutes: night, gigs, shiftCount: shifts.length };
  }

  // Every payout of one job whose pay day is in [from, to], oldest first.
  function jobPayouts(job, from, to, today) {
    const S = engine(), a = S.parse(from), z = S.parse(to), last = job.endedOn || '9999-12-31';
    const shifts = d.shifts.filter((s) => s.jobId === job.id).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.createdAt < y.createdAt ? -1 : 1));
    const ot = overtime(job, shifts), worked = shifts.filter((s) => s.date <= last), currency = job.depositAccountId ? accounts.get(job.depositAccountId).currency : ledgers.get(job.ledgerId).currency;
    let list;
    if (job.payout.mode === 'instant' && job.kind !== 'salary') {
      const days = [...new Set(worked.map((s) => s.date))].filter((day) => day >= from && day <= to);
      list = days.map((day) => ({ on: day, periodStart: day, periodEnd: day, payDate: day, ...figure(job, worked.filter((s) => s.date === day), ot) }));
    } else {
      const hol = holidayDays();
      list = periods(job, a - SEARCH_BACK, z + SEARCH_AHEAD).filter((p) => S.show(p.start) <= last).map((p) => {
        const start = S.show(p.start), end = S.show(p.end), pay = S.show(S.payDate(p.end, { lagDays: job.payLagDays, weekend: job.weekend, holidays: hol }));
        return { on: end, periodStart: start, periodEnd: end, payDate: pay, ...figure(job, worked.filter((s) => s.date >= start && s.date <= end), ot) };
      }).filter((p) => p.payDate >= from && p.payDate <= to);
    }
    return list.map((p) => {
      const mark = job.received.find((r) => r.on === p.on), t = mark ? txs.get(mark.txId) : null, got = t && t.status === 'active' ? BigInt(t.amount) : null;
      return { jobId: job.id, ledgerId: job.ledgerId, name: job.name, employer: job.employer, kind: job.kind, accountId: job.depositAccountId, currency, ...p,
        status: got === null ? 'expected' : 'received', received: got, difference: got === null ? null : got - p.expected, txId: got === null ? null : mark.txId, receivedDate: got === null ? null : t.date,
        open: Boolean(today) && p.periodEnd >= today && got === null, late: Boolean(today) && got === null && p.expected > 0n && p.payDate < today };
    });
  }
  const payoutOn = (job, on) => jobPayouts(job, addDays(on, -30), addDays(on, 120)).find((p) => p.on === on);
  const linked = (txId) => d.jobs.some((j) => j.received.some((r) => r.txId === txId && txs.get(r.txId)?.status === 'active'));
  const reindex = (job) => { d.jobs[d.jobs.findIndex((x) => x.id === job.id)] = job; };

  Object.assign(api, {
    payouts({ ledgerId, jobId, from, to, today } = {}) {
      if (!isDay(from) || !isDay(to) || from > to) throw bad('invalid', 'from and to are days'); if (today !== undefined && !isDay(today)) throw bad('invalid', 'today is a day');
      return d.jobs.filter((j) => (!ledgerId || j.ledgerId === ledgerId) && (!jobId || j.id === jobId)).flatMap((j) => jobPayouts(j, from, to, today)).sort((x, y) => (x.payDate < y.payDate ? -1 : x.payDate > y.payDate ? 1 : x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    },
    // Deposits already in the books that could be this pay: money in, within ten days of the pay day, not used for another pay. Closest amount first.
    payCandidates(jobId, on) {
      const job = jobOf(jobId), p = payoutOn(job, on); if (!p) throw bad('not_found', 'no such pay');
      const lo = addDays(p.payDate, -MATCH_DAYS), hi = addDays(p.payDate, MATCH_DAYS), gap = (t) => { const x = BigInt(t.amount) - p.expected; return x < 0n ? -x : x; };
      return clone(d.transactions.filter((t) => t.type === 'entry' && t.status === 'active' && t.kind === 'normal' && BigInt(t.amount) > 0n && t.date >= lo && t.date <= hi && !linked(t.id)
        && (job.depositAccountId ? t.accountId === job.depositAccountId : accounts.get(t.accountId).ledgerId === job.ledgerId)).sort((a, b) => (gap(a) < gap(b) ? -1 : gap(a) > gap(b) ? 1 : 0)));
    },
    // The pay arrived. Give `txId` to point at a deposit already in the books, or leave it out to add the deposit now.
    markReceived(jobId, on, { txId, date, amount, accountId } = {}, opt) {
      const by = actor(opt), job = jobOf(jobId); if (!isDay(on)) throw bad('invalid', 'a day'); const p = payoutOn(job, on);
      if (!p) throw bad('not_found', `no pay for ${on}`); if (p.status === 'received') throw bad('invalid', 'already marked received');
      let id = txId, made = false;
      if (txId !== undefined) {
        const t = txs.get(txId); if (!t || t.type !== 'entry' || t.status !== 'active' || BigInt(t.amount) <= 0n || accounts.get(t.accountId).ledgerId !== job.ledgerId) throw bad('invalid', 'that is not money coming in to these books');
        if (linked(txId)) throw bad('invalid', 'that deposit is already used for another pay');
      } else {
        const to = accountId || job.depositAccountId; if (!to) throw bad('invalid', 'say which account the pay goes into');
        const value = amount === undefined ? p.expected : amount; if (typeof value !== 'bigint' || value <= 0n) throw bad('invalid', 'the amount received must be above zero');
        id = api.addTransaction({ type: 'entry', accountId: to, date: date || p.payDate, amount: value, splits: [{ categoryId: job.categoryId, amount: value }], payee: job.employer || job.name, memo: `Pay: ${job.name}` }, { by }); made = true;
      }
      const next = clone(job); next.received = [...next.received.filter((r) => r.on !== on), { on, txId: id, made }].sort((x, y) => (x.on < y.on ? -1 : 1)); next.updatedAt = now(); reindex(next);
      record(by, 'markReceived', jobId, null, { on, txId: id }, null); return id;
    },
    // Takes the mark back. A deposit this added is voided; one that was already in the books is left as it is.
    unmarkReceived(jobId, on, opt) {
      const by = actor(opt), job = jobOf(jobId), mark = job.received.find((r) => r.on === on); if (!mark) throw bad('not_found', 'that pay is not marked received');
      if (mark.made && txs.get(mark.txId)?.status === 'active') api.voidTransaction(mark.txId, `Marked not received: ${job.name}`, { by });
      const next = clone(jobOf(jobId)); next.received = next.received.filter((r) => r.on !== on); next.updatedAt = now(); reindex(next); record(by, 'unmarkReceived', jobId, mark, null, null);
    },
  });
}

module.exports = { attach };
