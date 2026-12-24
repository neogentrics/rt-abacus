'use strict';
// Recon Charts, the arithmetic half: where will the balance be? From a starting balance and a list of events (bills, pay days, one-off
// payments), day by day, using recon-schedule's rules. And "what if": the same list with a change made to a COPY, so the real data is
// never touched. No drawing here; charts.js draws what this returns.
//
// An event is { id, name, amount: BigInt (signed: negative leaves the account), and either `date: 'YYYY-MM-DD'` (once) or
// `rule` (a recon-schedule rule whose `start` is written 'YYYY-MM-DD') }, plus optional `weekend: 'before'|'after'|'none'`,
// `holidays`, `lagDays` (pay arrives some days after the date the rule gives), `skip: [days]`, `moves: { from: to }` and
// `bufferDays` (for a bill: the money should be there this many days early).
//
// The rules: money is whole numbers (BigInt) from start to end. Events on the same day apply in the order given. The balance of a day
// is the balance after that day's events. Nothing here knows about accounts: it projects ONE balance.

class ProjectError extends Error { constructor(code, message) { super(message || code); this.name = 'ProjectError'; this.code = code; } }
const fail = (code, message) => new ProjectError(code, message);
const LIMITS = Object.freeze({ maxEvents: 5000, maxOccurrences: 200000, maxDays: 3660 });
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

function expand(schedule, ev, fromDay, toDay) { // -> [{ date, eventId, name, amount }] for one event, inside [fromDay, toDay]
  if (typeof ev.amount !== 'bigint') throw fail('bad_event', `${ev.id}: amount must be a BigInt`);
  const holidays = new Set((ev.holidays || []).map((d) => schedule.parse(d))), opt = { weekend: ev.weekend || 'none', holidays }, lag = ev.lagDays | 0;
  let days;
  if (ev.rule) {
    const rule = { ...ev.rule, start: schedule.parse(ev.rule.start) }; if (rule.start > toDay) return [];
    // look a little earlier and later, because a pay lag or a weekend move can carry a date across the edge of the window
    days = schedule.occurrences(rule, fromDay - 45, toDay + 45); // (never before the rule's own start)
  } else if (ev.date) days = [schedule.parse(ev.date)]; else throw fail('bad_event', `${ev.id}: an event needs a date or a rule`);
  const skip = new Set((ev.skip || []).map((d) => schedule.parse(d))), moves = new Map(Object.entries(ev.moves || {}).map(([a, b]) => [schedule.parse(a), schedule.parse(b)]));
  return days.filter((d) => !skip.has(d)).map((d) => moves.get(d) ?? schedule.adjust(d + lag, opt)).filter((d) => d >= fromDay && d <= toDay).map((d) => ({ day: d, eventId: ev.id, name: ev.name, amount: ev.amount, bufferDays: ev.bufferDays | 0, weekend: ev.weekend }));
}

// -> { points, occurrences, lowest, endBalance, firstBelow(threshold), warnings }
function projectBalance({ schedule, startBalance, from, to, events = [], threshold = 0n }) {
  if (typeof startBalance !== 'bigint') throw fail('bad_input', 'startBalance must be a BigInt'); if (!isDay(from) || !isDay(to) || to < from) throw fail('bad_input', 'from and to are days, in order');
  const f = schedule.parse(from), t = schedule.parse(to); if (t - f > LIMITS.maxDays) throw fail('too_long', 'a projection covers at most ten years'); if (events.length > LIMITS.maxEvents) throw fail('too_many', 'too many events');
  const ids = new Set(); for (const e of events) { if (typeof e.id !== 'string' || ids.has(e.id)) throw fail('bad_event', 'every event needs its own id'); ids.add(e.id); }
  const occ = []; events.forEach((e, order) => { for (const o of expand(schedule, e, f, t)) occ.push({ ...o, order }); if (occ.length > LIMITS.maxOccurrences) throw fail('too_many', 'too many occurrences'); });
  occ.sort((a, b) => a.day - b.day || a.order - b.order);
  let bal = startBalance; const occurrences = [], points = [{ date: from, balance: bal }], byDay = new Map(); let lowest = { date: from, balance: bal };
  for (const o of occ) { bal += o.amount; occurrences.push({ date: schedule.show(o.day), eventId: o.eventId, name: o.name, amount: o.amount, balance: bal }); byDay.set(o.day, bal); if (bal < lowest.balance) lowest = { date: schedule.show(o.day), balance: bal }; }
  for (const [d, b] of [...byDay].sort((x, y) => x[0] - y[0])) { const date = schedule.show(d); if (date === from) points[0] = { date, balance: b }; else points.push({ date, balance: b }); }
  if (points[points.length - 1].date !== to) points.push({ date: to, balance: bal });
  // The balance after a given day's events, by a binary search over the running balances (no rescanning per bill).
  const cum = []; { let b = startBalance; for (const o of occ) { b += o.amount; cum.push(b); } }
  const balanceOn = (day) => { let lo = 0, hi = occ.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (occ[mid].day <= day) lo = mid + 1; else hi = mid; } return lo === 0 ? startBalance : cum[lo - 1]; };
  // The funds-ready warning: for a bill with a buffer, was the bill's amount in the account `bufferDays` early (counted back off a weekend)?
  const warnings = [];
  for (const o of occ) if (o.amount < 0n && o.bufferDays > 0) {
    const ready = schedule.fundsReadyBy(o.day, o.bufferDays); if (ready < f) continue;
    const have = balanceOn(ready), shortBy = -o.amount - have; if (shortBy > 0n) warnings.push({ eventId: o.eventId, name: o.name, due: schedule.show(o.day), readyBy: schedule.show(ready), balanceThen: have, shortBy });
  }
  const first = (th = threshold) => { if (startBalance < th) return { date: from, balance: startBalance, shortBy: th - startBalance }; const o = occurrences.find((x) => x.balance < th); return o ? { date: o.date, balance: o.balance, shortBy: th - o.balance } : null; };
  return { points, occurrences, lowest, endBalance: bal, firstBelow: first(), warnings };
}

// A changed COPY of the events. changes: { add: [event], remove: [id], set: { id: { amount?, rule?, date?, weekend?, lagDays?, skip?, moves? } }, scale: { id: [num, den] }, shift: { id: days } }.
function scenario(events, changes = {}, schedule) {
  const out = events.filter((e) => !(changes.remove || []).includes(e.id)).map((e) => ({ ...e, skip: e.skip && [...e.skip], holidays: e.holidays && [...e.holidays], rule: e.rule && { ...e.rule, days: e.rule.days && [...e.rule.days] } }));
  for (const id of [...Object.keys(changes.set || {}), ...Object.keys(changes.scale || {}), ...Object.keys(changes.shift || {})]) if (!events.some((e) => e.id === id)) throw fail('bad_change', `no event ${id}`);
  for (const e of out) {
    if (changes.set?.[e.id]) Object.assign(e, changes.set[e.id]);
    if (changes.scale?.[e.id]) { const [n, d] = changes.scale[e.id].map(BigInt); if (d <= 0n) throw fail('bad_change', 'scale denominator'); const num = e.amount * n, q = num / d, r = (num % d) * 2n; e.amount = (r < 0n ? -r : r) >= d ? q + (num < 0n ? -1n : 1n) : q; } // half away from zero
    if (changes.shift?.[e.id]) { if (!schedule) throw fail('bad_change', 'shifting needs the schedule module'); const k = changes.shift[e.id] | 0; if (e.date) e.date = schedule.show(schedule.parse(e.date) + k); if (e.rule) e.rule = { ...e.rule, start: schedule.show(schedule.parse(e.rule.start) + k) }; }
  }
  for (const a of changes.add || []) { if (out.some((e) => e.id === a.id)) throw fail('bad_change', `${a.id} already exists`); out.push({ ...a }); }
  return out;
}
// How a changed plan differs from the plan, in numbers.
const compare = (base, changed) => ({ endDifference: changed.endBalance - base.endBalance, lowestDifference: changed.lowest.balance - base.lowest.balance, firstBelowBase: base.firstBelow?.date ?? null, firstBelowChanged: changed.firstBelow?.date ?? null, warningsBase: base.warnings.length, warningsChanged: changed.warnings.length });

module.exports = { LIMITS, ProjectError, projectBalance, scenario, compare };
