'use strict';
// Step-zero money maths. Whole numbers of the smallest unit, BigInt everywhere, one rounding per calculation.
// Rates are exact decimals kept as a fraction (n/d), never a float.
const { MINOR_DIGITS } = require('./iso4217.js');

const INT64_MAX = (1n << 63n) - 1n;

class MoneyError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

function digits(code) {
  const d = MINOR_DIGITS[code];
  if (d === undefined) throw new MoneyError('unknown_currency', `no such currency: ${code}`);
  return d;
}

// Every amount that is stored or returned must fit a signed 64-bit whole number (the file keeps integers).
function check(minor) {
  if (typeof minor !== 'bigint') throw new MoneyError('not_integer', 'amounts are BigInt whole numbers');
  if (minor > INT64_MAX || minor < -INT64_MAX) throw new MoneyError('overflow', 'amount does not fit 64 bits');
  return minor;
}

// Divide a/b (b > 0) to a whole number with a named rule. Exact, no floats.
function divRound(a, b, mode = 'half-even') {
  if (b <= 0n) throw new MoneyError('bad_divisor');
  let q = a / b, r = a % b; // truncates toward zero; r has the sign of a
  if (r === 0n) return q;
  const neg = a < 0n, absR2 = (r < 0n ? -r : r) * 2n;
  const up = neg ? q - 1n : q + 1n; // the neighbour away from zero
  switch (mode) {
    case 'floor': return neg ? up : q;
    case 'ceil': return neg ? q : up;
    case 'trunc': return q;
    case 'half-up': return absR2 >= b ? up : q; // ties go away from zero
    case 'half-even': return absR2 > b ? up : absR2 < b ? q : (q % 2n === 0n ? q : up);
    default: throw new MoneyError('bad_mode');
  }
}

// "12.34" -> {n:1234n, d:100n}. Strict: digits, one optional dot, optional leading minus. No exponent, no spaces, no commas.
function parseDecimal(s) {
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(String(s));
  if (!m) throw new MoneyError('bad_decimal', `not a plain decimal: ${s}`);
  const frac = m[3] || '';
  const n = BigInt(m[2] + frac) * (m[1] ? -1n : 1n);
  return { n, d: 10n ** BigInt(frac.length) };
}

// "12.34" in USD -> 1234n. Refuses extra decimals unless a rounding rule is given.
function fromMajor(str, code, mode) {
  const e = digits(code), { n, d } = parseDecimal(str);
  const scale = 10n ** BigInt(e);
  const exact = (n * scale) % d === 0n;
  if (!exact && !mode) throw new MoneyError('too_many_decimals', `${code} has ${e} decimals: ${str}`);
  return check(divRound(n * scale, d, mode));
}

function toMajorString(minor, code) {
  const e = digits(code), neg = minor < 0n, a = neg ? -minor : minor;
  let s = a.toString().padStart(e + 1, '0');
  if (e) s = s.slice(0, -e) + '.' + s.slice(-e);
  return (neg ? '-' : '') + s;
}

// Locale-aware display. Intl takes the exact decimal string, so nothing passes through a float.
function format(minor, code, locale = 'en-US') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency: code, minimumFractionDigits: digits(code), maximumFractionDigits: digits(code) })
    .format(toMajorString(minor, code));
}

// Read what a person typed, for one locale. Group and decimal marks come from Intl, and an ambiguous string is refused, not guessed.
function parseTyped(text, code, locale = 'en-US') {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5);
  const group = parts.find((p) => p.type === 'group')?.value, dec = parts.find((p) => p.type === 'decimal')?.value;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const g = group ? group.replace(/\u00a0|\u202f/g, '') : '';
  let t = String(text).trim().replace(/\s|\u00a0|\u202f/g, '');
  // Group marks are only allowed in the right places (1,234,567.89); "12,34,56" is refused, not guessed.
  if (g && t.includes(g) && !new RegExp(`^-?\\d{1,3}(?:${esc(g)}\\d{3})+(?:${esc(dec)}\\d+)?$`).test(t))
    throw new MoneyError('ambiguous', `cannot read "${text}" in ${locale}`);
  if (g) t = t.split(g).join('');
  if (dec !== '.') t = t.replace(dec, '.');
  return fromMajor(t, code);
}

// Convert with an exact rate (quoted as "units of TO per 1 unit of FROM"). One rounding, at the very end.
function convert(minor, from, to, rateStr, mode = 'half-even') {
  const { n, d } = parseDecimal(rateStr);
  if (n <= 0n) throw new MoneyError('bad_rate');
  const num = minor * n * 10n ** BigInt(digits(to)), den = d * 10n ** BigInt(digits(from));
  return check(divRound(num, den, mode));
}

// A percent of an amount (for example a 1.25 percent instant-pay fee), one rounding.
function percentOf(minor, pctStr, mode = 'half-even') {
  const { n, d } = parseDecimal(pctStr);
  return check(divRound(minor * n, d * 100n, mode));
}

// Split an amount by weights so the parts always add back to the total. Largest remainder; ties go to the earlier part.
function allocate(total, weights) {
  if (!weights.length || weights.some((w) => w < 0n)) throw new MoneyError('bad_weights');
  const sum = weights.reduce((a, b) => a + b, 0n);
  if (sum === 0n) throw new MoneyError('zero_weights');
  const neg = total < 0n, t = neg ? -total : total;
  const base = weights.map((w) => (t * w) / sum);
  let left = t - base.reduce((a, b) => a + b, 0n);
  const order = weights.map((w, i) => ({ i, r: (t * w) % sum })).sort((x, y) => (x.r === y.r ? x.i - y.i : x.r > y.r ? -1 : 1));
  for (const { i } of order) { if (left === 0n) break; base[i] += 1n; left -= 1n; }
  return base.map((v) => (neg ? -v : v));
}

module.exports = { INT64_MAX, MoneyError, digits, check, divRound, parseDecimal, fromMajor, toMajorString, format, parseTyped, convert, percentOf, allocate };
