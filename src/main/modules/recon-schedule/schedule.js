'use strict';
// Step-zero schedule engine. A date is a plain calendar day, held as a whole number of days since 1970-01-01.
// There are no clock times and no time zones, so daylight saving cannot move a bill.

const day = (y, m, d) => { // civil date -> days since 1970-01-01 (Howard Hinnant's algorithm)
  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400), yoe = y - era * 400, doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  return era * 146097 + yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy - 719468;
};
const civil = (z) => {
  z += 719468;
  const era = Math.floor(z / 146097), doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp + (mp < 10 ? 3 : -9);
  return { y: yoe + era * 400 + (m <= 2 ? 1 : 0), m, d };
};
const parse = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); if (!m) throw new Error(`bad date ${s}`); return day(+m[1], +m[2], +m[3]); };
const show = (z) => { const { y, m, d } = civil(z); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
const weekday = (z) => (((z + 4) % 7) + 7) % 7; // Sunday 0 .. Saturday 6
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthLength = (y, m) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const pickDay = (y, m, d) => day(y, m, d === 'last' ? monthLength(y, m) : Math.min(d, monthLength(y, m))); // a too-long day clamps to the month end

// Every date a rule produces from `from` to `to`, both included, never before the rule's own start.
function occurrences(rule, from, to) {
  const out = [], lo = Math.max(from, rule.start), add = (z) => { if (z >= lo && z <= to) out.push(z); };
  const s = civil(rule.start), every = rule.every || 1;
  if (rule.type === 'weekly') {
    const step = 7 * every;
    for (let z = rule.start + Math.max(0, Math.ceil((lo - rule.start) / step)) * step; z <= to; z += step) add(z);
    return out;
  }
  const startIdx = s.y * 12 + s.m - 1, last = civil(to);
  if (rule.type === 'yearly') {
    for (let y = s.y; y <= last.y; y += every) add(pickDay(y, rule.month, rule.day));
    return out;
  }
  for (let idx = startIdx; idx <= last.y * 12 + last.m - 1; idx += every) {
    const y = Math.floor(idx / 12), m = (idx % 12) + 1;
    if (rule.type === 'monthly') add(pickDay(y, m, rule.day));
    else if (rule.type === 'semimonthly') [...new Set(rule.days.map((d) => pickDay(y, m, d)))].sort((a, b) => a - b).forEach(add);
    else if (rule.type === 'nthweekday') {
      const first = day(y, m, 1), len = monthLength(y, m);
      if (rule.n > 0) add(first + ((rule.weekday - weekday(first) + 7) % 7) + (rule.n - 1) * 7);
      else add(first + len - 1 - ((weekday(first + len - 1) - rule.weekday + 7) % 7) + (rule.n + 1) * 7);
    } else throw new Error(`unknown rule ${rule.type}`);
  }
  return out;
}

// Move a date off weekends and holidays. 'before' goes earlier, 'after' goes later, 'none' leaves it.
function adjust(z, { weekend = 'none', holidays = new Set() } = {}) {
  if (weekend === 'none') return z;
  const dir = weekend === 'before' ? -1 : 1;
  for (let i = 0; i < 14; i++, z += dir) { const w = weekday(z); if (w !== 0 && w !== 6 && !holidays.has(z)) return z; }
  throw new Error('no business day within 14 days');
}
const payDate = (periodEnd, { lagDays = 0, ...opt } = {}) => adjust(periodEnd + lagDays, opt);
const fundsReadyBy = (due, bufferDays, opt = { weekend: 'before' }) => adjust(due - bufferDays, opt);

// Skip some dates and move others, without changing the rule. `moves` maps an original date to its new date.
const withExceptions = (dates, { skip = new Set(), moves = new Map() } = {}) =>
  dates.filter((z) => !skip.has(z)).map((z) => moves.get(z) ?? z).sort((a, b) => a - b);

module.exports = { day, civil, parse, show, weekday, monthLength, occurrences, adjust, payDate, fundsReadyBy, withExceptions };
