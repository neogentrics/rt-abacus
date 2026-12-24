// Showing money and dates. An amount arrives as a whole number of the smallest unit, as text ("-4567"); it is shown by turning that text
// into an exact decimal text and handing THAT to Intl, so nothing passes through a floating-point number.

/** "-4567", 2 -> "-45.67" */
export function decimalText(minor, digits) {
  const neg = String(minor).startsWith('-'), a = String(minor).replace('-', '').padStart(digits + 1, '0');
  return (neg ? '-' : '') + (digits ? `${a.slice(0, -digits)}.${a.slice(-digits)}` : a);
}
const formats = new Map();
function formatter(locale, currency, digits) {
  const key = `${locale}|${currency}|${digits}`; let f = formats.get(key);
  if (!f) { f = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits, currencyDisplay: 'symbol' }); formats.set(key, f); }
  return f;
}
/** An amount for the screen: "$1,234.56", "-$45.67". */
export const money = (minor, currency, digits, locale = 'en-US') => formatter(locale, currency, digits).format(decimalText(minor, digits));
/** The same, but never a minus: the direction is shown by words or a colour class, so the sign is not the only signal. */
export const moneyAbs = (minor, currency, digits, locale) => money(String(minor).replace('-', ''), currency, digits, locale);
export const isNegative = (minor) => String(minor).startsWith('-') && !/^-0+$/.test(String(minor));

export const date = (iso, locale = 'en-US') => new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
export const monthName = (m, locale = 'en-US') => new Date(Date.UTC(2026, m - 1, 1)).toLocaleDateString(locale, { timeZone: 'UTC', month: 'long' });
/** A day of another month in a month calendar: it says which month, so it can't be taken for one of this month's. */
export const dayWithMonth = (iso, locale = 'en-US') => new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', month: 'short', day: 'numeric' });
export const currencyName = (code, locale = 'en-US') => { try { return new Intl.DisplayNames([locale], { type: 'currency' }).of(code) || code; } catch { return code; } };
export const groups = (key) => String(key).replace(/-/g, ' ');
