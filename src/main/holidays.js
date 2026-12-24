'use strict';
// The usual bank holidays of three money areas, worked out from their rules so no list has to be downloaded. They are a starting point:
// one-off holidays are not here, and the person can remove or add any day.
const iso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const nth = (y, m, wd, n) => iso(y, m, 1 + ((wd - weekday(y, m, 1) + 7) % 7) + (n - 1) * 7);
const last = (y, m, wd) => { const end = new Date(Date.UTC(y, m, 0)).getUTCDate(); return iso(y, m, end - ((weekday(y, m, end) - wd + 7) % 7)); };
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const isWeekend = (day) => [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());

/** Easter Sunday (the Gregorian rule). */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return iso(y, Math.floor(n / 31), (n % 31) + 1);
}

/** United States (Federal Reserve): a holiday on a Sunday is kept on the Monday; one on a Saturday closes no weekday. */
function us(y) {
  const fixed = (m, d, name) => ({ date: weekday(y, m, d) === 0 ? iso(y, m, d + 1) : iso(y, m, d), name });
  return [fixed(1, 1, "New Year's Day"), { date: nth(y, 1, 1, 3), name: 'Martin Luther King Jr. Day' }, { date: nth(y, 2, 1, 3), name: "Presidents' Day" }, { date: last(y, 5, 1), name: 'Memorial Day' }, fixed(6, 19, 'Juneteenth'), fixed(7, 4, 'Independence Day'),
    { date: nth(y, 9, 1, 1), name: 'Labor Day' }, { date: nth(y, 10, 1, 2), name: 'Columbus Day' }, fixed(11, 11, 'Veterans Day'), { date: nth(y, 11, 4, 4), name: 'Thanksgiving' }, fixed(12, 25, 'Christmas Day')];
}

/** England and Wales: a holiday on a weekend is kept on the next free weekday. */
function england(y) {
  const taken = new Set(), place = (day) => { let d = day; while (isWeekend(d) || taken.has(d)) d = addDays(d, 1); taken.add(d); return d; };
  const christmas = [{ date: iso(y, 12, 25), name: 'Christmas Day' }, { date: iso(y, 12, 26), name: 'Boxing Day' }].sort((a, b) => isWeekend(a.date) - isWeekend(b.date)).map((h) => ({ ...h, date: place(h.date) }));
  const e = easter(y);
  return [{ date: place(iso(y, 1, 1)), name: "New Year's Day" }, { date: addDays(e, -2), name: 'Good Friday' }, { date: addDays(e, 1), name: 'Easter Monday' }, { date: nth(y, 5, 1, 1), name: 'Early May bank holiday' },
    { date: last(y, 5, 1), name: 'Spring bank holiday' }, { date: last(y, 8, 1), name: 'Summer bank holiday' }, ...christmas];
}

/** The euro payment system's closing days (TARGET). */
function euro(y) {
  const e = easter(y);
  return [{ date: iso(y, 1, 1), name: "New Year's Day" }, { date: addDays(e, -2), name: 'Good Friday' }, { date: addDays(e, 1), name: 'Easter Monday' }, { date: iso(y, 5, 1), name: 'Labour Day' }, { date: iso(y, 12, 25), name: 'Christmas Day' }, { date: iso(y, 12, 26), name: '26 December' }];
}

const SETS = Object.freeze({ USD: { where: 'United States', days: us }, GBP: { where: 'England and Wales', days: england }, EUR: { where: 'euro payment system', days: euro } });
/** This year and the two after it, for the money area of a currency; nothing for a currency with no list here. */
const usualHolidays = (currency, year) => (SETS[currency] ? [year, year + 1, year + 2].flatMap((y) => SETS[currency].days(y)).sort((a, b) => a.date.localeCompare(b.date)) : []);

module.exports = { usualHolidays, easter, SETS };
