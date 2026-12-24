'use strict';
// Recon Import: bring a bank statement in. CSV (with a saved column mapping) and OFX/QFX, turned into plain "candidates", checked
// against what the books already hold, put through the person's rules, and applied or undone as one batch.
//
// No Electron, no screen, no network, no packages. It reads text the app hands it; the person's bank is never contacted and no login
// is ever involved. It needs recon-money (give it as `money`) and works with recon-ledger by duck typing, never by requiring it.
//
// The rules:
//  - Refuse to guess. A date like 01/02/2026 that could be January or February is reported as ambiguous and the person chooses; a
//    number like 1,23 or 12,34,56 is refused, not read some way. Rows that cannot be read are LISTED, never silently dropped.
//  - Nothing is applied without a plan the person can look at first. A plan says, per row, new / duplicate / near match / seen and
//    voided before / repeated inside the file, and only "new" rows are selected to begin with.
//  - Seeing the same statement again adds nothing. Every candidate carries a fingerprint (date, amount, payee, and which of identical
//    rows it is that day) and, from OFX, the bank's own id; both are stored on the transaction as `refs`, so even a payee the person
//    renamed later is still recognised.
//  - Applying is all or nothing: if one row is refused by the books, the rows already added are undone again. A whole import can be
//    undone afterwards (while nothing has been changed on top of it).
//  - Imported text is treated as hostile: control characters removed, lengths cut to the books' limits (and said so), no entity
//    expansion, no regular expressions taken from files or from rules, size and row limits everywhere.

const crypto = require('node:crypto');

const LIMITS = Object.freeze({ maxBytes: 20 * 1024 * 1024, maxRows: 200000, maxCols: 200, maxDepth: 60, maxNodes: 2000000, payee: 200, memo: 2000, nearDays: 3, transferDays: 3 });

class ImportError extends Error { constructor(code, message, details) { super(message || code); this.name = 'ImportError'; this.code = code; if (details) this.details = details; } }
const fail = (code, message, details) => new ImportError(code, message, details);

// ---------- text ----------
// Bytes to text: a byte-order mark decides first; otherwise UTF-8 if it is valid, otherwise Windows-1252 (what many bank files really are).
function decodeText(input, { charset } = {}) {
  if (typeof input === 'string') return { text: input.replace(/^\uFEFF/, ''), encoding: 'string' };
  const b = Buffer.from(input);
  if (b.length > LIMITS.maxBytes) throw fail('too_big', 'the file is too large');
  const dec = (label, buf) => new TextDecoder(label).decode(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return { text: dec('utf-16le', b.subarray(2)), encoding: 'utf-16le' };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: dec('utf-16be', b.subarray(2)), encoding: 'utf-16be' };
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: dec('utf-8', b.subarray(3)), encoding: 'utf-8' };
  if (charset && /^(1252|windows-1252|cp1252|latin1|iso-8859-1)$/i.test(charset)) return { text: dec('windows-1252', b), encoding: 'windows-1252' };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' }; } catch { return { text: dec('windows-1252', b), encoding: 'windows-1252' }; }
}
// Text from a file, made safe to keep: no control characters, one line, tidy spaces, cut to `max` (and the caller told if it was cut).
function cleanText(s, max) {
  let t = String(s ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  let cut = false; if (t.length > max) { t = t.slice(0, max).trim(); cut = true; }
  return { text: t, cut };
}
const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// ---------- CSV ----------
function parseCsv(text, { delimiter } = {}) {
  if (typeof text !== 'string') throw fail('bad_input', 'text needed');
  if (text.length > LIMITS.maxBytes) throw fail('too_big', 'the file is too large');
  text = text.replace(/^\uFEFF/, '');
  const d = delimiter || detectDelimiter(text);
  const rows = []; let row = [], cell = '', inQ = false, line = 1, quoteLine = 1, justClosed = false;
  const endCell = () => { row.push(cell); cell = ''; if (row.length > LIMITS.maxCols) throw fail('bad_csv', `more than ${LIMITS.maxCols} columns`, { line }); };
  const endRow = () => { endCell(); if (!(row.length === 1 && row[0] === '')) { rows.push(row); if (rows.length > LIMITS.maxRows) throw fail('too_many_rows', `more than ${LIMITS.maxRows} rows`); } row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else { inQ = false; justClosed = true; } } else { if (c === '\n') line++; cell += c; }
    } else if (c === '"' && cell === '' && !justClosed) { inQ = true; quoteLine = line; }
    else if (c === d) { endCell(); justClosed = false; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; endRow(); line++; justClosed = false; }
    else { cell += c; justClosed = false; }
  }
  if (inQ) throw fail('bad_csv', `a quoted field starting on line ${quoteLine} never ends`, { line: quoteLine });
  if (cell !== '' || row.length) endRow();
  return { delimiter: d, rows };
}
function detectDelimiter(text) {
  const lines = text.split(/\r\n|\n|\r/).filter((l) => l.trim()).slice(0, 25); let best = ',', bestScore = 0;
  for (const d of [',', ';', '\t', '|']) {
    const counts = lines.map((l) => { let n = 0, q = false; for (const c of l) { if (c === '"') q = !q; else if (c === d && !q) n++; } return n; });
    const mode = counts.sort((a, b) => a - b)[counts.length >> 1] || 0, agree = counts.filter((n) => n === mode).length / (counts.length || 1);
    const score = mode > 0 ? agree * 100 + mode : 0; if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

// ---------- dates ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE_FORMATS = Object.freeze(['YYYY-MM-DD', 'YYYY/MM/DD', 'YYYYMMDD', 'MM/DD/YYYY', 'DD/MM/YYYY', 'DD.MM.YYYY', 'DD-MM-YYYY', 'MM-DD-YYYY', 'MM/DD/YY', 'DD/MM/YY', 'D MMM YYYY', 'MMM D, YYYY', 'DD-MMM-YYYY']);
const realDay = (y, m, d) => { const t = new Date(Date.UTC(y, m - 1, d)); return m >= 1 && m <= 12 && d >= 1 && t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d; };
const pad = (n, w = 2) => String(n).padStart(w, '0');
function parseDate(text, format) {
  const t = String(text ?? '').trim().replace(/\s+/g, ' ');
  if (!DATE_FORMATS.includes(format)) throw fail('bad_format', `unknown date format: ${format}`);
  const tokens = format.match(/YYYY|YY|MMM|MM|M|DD|D|[^YMD]+/g);
  const two = format === 'YYYYMMDD' ? '(\\d{2})' : '(\\d{1,2})'; // one or two digits, except in the compact form
  const re = new RegExp('^' + tokens.map((k) => ({ YYYY: '(\\d{4})', YY: '(\\d{2})', MMM: '([A-Za-z]{3,9})', MM: two, M: two, DD: two, D: two }[k] || k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('') + '$');
  const m = re.exec(t); if (!m) return null;
  let y, mo, d, i = 1;
  for (const k of tokens) {
    if (k === 'YYYY') y = +m[i++]; else if (k === 'YY') { const v = +m[i++]; y = v < 70 ? 2000 + v : 1900 + v; }
    else if (k === 'MMM') { mo = MONTHS.indexOf(m[i++].slice(0, 3).toLowerCase()) + 1; if (!mo) return null; }
    else if (k === 'MM' || k === 'M') mo = +m[i++]; else if (k === 'DD' || k === 'D') d = +m[i++];
  }
  return realDay(y, mo, d) ? `${pad(y, 4)}-${pad(mo)}-${pad(d)}` : null;
}
// Which format reads the dates? The one that reads the most (and at least 80 percent of them, so a stray junk row does not defeat it).
// Two formats reading exactly as many: ambiguous, and the person must choose. None good enough: nothing fits.
function detectDateFormat(values) {
  const vals = values.map((v) => String(v ?? '').trim()).filter(Boolean);
  if (!vals.length) return { format: null, candidates: [], unreadable: 0, reason: 'no dates' };
  const score = DATE_FORMATS.map((f) => ({ f, n: vals.filter((v) => parseDate(v, f) !== null).length })), best = Math.max(...score.map((x) => x.n));
  const ok = best >= Math.ceil(vals.length * 0.8) && best > 0 ? score.filter((x) => x.n === best).map((x) => x.f) : [];
  return { format: ok.length === 1 ? ok[0] : null, candidates: ok, unreadable: ok.length ? vals.length - best : vals.length, reason: ok.length === 0 ? 'no format reads the dates' : ok.length > 1 ? 'ambiguous: more than one reading fits every date' : '' };
}

// ---------- amounts ----------
// Text a person or a bank typed, to a plain decimal string ("-1234.56"), for explicit separators. Anything odd is refused.
function amountText(text, { decimal = '.', thousands = ',' } = {}) {
  // Symbols and codes around the number go; spaces INSIDE the digits are only a group mark if the profile says so, otherwise refused ("1 2" is not 12).
  let t = String(text ?? '').trim().replace(/[\u2212\u2012\u2013]/g, '-').replace(/\p{Sc}/gu, '').replace(/\b[A-Z]{3}\b/g, '').trim();
  if (thousands === ' ') t = t.replace(/[\s\u00a0\u202f]+/g, ' ');
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1).trim(); }
  if (/-$/.test(t)) { neg = !neg; t = t.slice(0, -1).trim(); }
  if (/^-/.test(t)) { neg = !neg; t = t.slice(1).trim(); } else if (/^\+/.test(t)) t = t.slice(1).trim();
  const esc = (c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), th = thousands && thousands !== decimal ? esc(thousands) : null;
  const re = new RegExp(`^(?:\\d{1,3}(?:${th || '(?!)'}\\d{3})+|\\d+)(?:${esc(decimal)}\\d+)?$|^${esc(decimal)}\\d+$`);
  if (!t || !re.test(t)) throw fail('bad_amount', `cannot read this as an amount: "${String(text).slice(0, 40)}"`);
  let plain = (th ? t.split(thousands).join('') : t).replace(decimal, '.'); if (plain.startsWith('.')) plain = '0' + plain;
  if (/^0+(\.0+)?$/.test(plain)) return '0';
  return (neg ? '-' : '') + plain;
}
function amountMinor(text, currency, money, seps) {
  const s = amountText(text, seps);
  try { return money.fromMajor(s, currency); } catch (e) { throw fail(e.code === 'too_many_decimals' ? 'amount_decimals' : 'bad_amount', `${String(text).slice(0, 40)}: ${e.message}`); }
}

// ---------- CSV: mapping and candidates ----------
const NAME_HINTS = [['date', /(^|\b)(posted|post|transaction|trans|booking|value|settlement)?\s*date\b|^datum$|^fecha$/i], ['debit', /debit|withdrawal|paid out|money out|charge/i], ['credit', /credit|deposit|paid in|money in/i], ['amount', /^(amount|amt|value|sum|betrag|importe)$/i],
  ['balance', /balance|saldo/i], ['ref', /^(transaction ?id|trans(action)? ?(no|number)|id|fitid|unique ?id)$/i], ['payee', /payee|description|merchant|name|details|narrative|beneficiary|text/i], ['memo', /memo|note|remark|category|reference/i]];
// Look at the rows and suggest a mapping. It never claims what it cannot tell: `needs` lists what the person must still choose.
function suggestProfile(rows, { name = 'My bank' } = {}) {
  if (!rows.length) throw fail('empty', 'no rows');
  const first = rows[0].map((c) => String(c).trim()), looksData = first.some((c) => { try { amountText(c); return /\d/.test(c) && detectDateFormat([c]).candidates.length === 0; } catch { return DATE_FORMATS.some((f) => parseDate(c, f)); } });
  const hasHeader = !looksData, cols = {}, used = new Set();
  if (hasHeader) for (const [key, re] of NAME_HINTS) first.forEach((h, i) => { if (!(key in cols) && !used.has(i) && re.test(h)) { cols[key] = i; used.add(i); } });
  if (hasHeader && cols.amount === undefined && (cols.debit === undefined || cols.credit === undefined)) { const i = first.findIndex((h, k) => !used.has(k) && /amount/i.test(h)); if (i >= 0) { cols.amount = i; used.add(i); } }
  const body = rows.slice(hasHeader ? 1 : 0, (hasHeader ? 1 : 0) + 500);
  if (!hasHeader || cols.date === undefined) { // no header words: find a column whose values all read as dates
    for (let i = 0; i < first.length && cols.date === undefined; i++) if (detectDateFormat(body.map((r) => r[i])).candidates.length) cols.date = i;
  }
  const dateCol = cols.date === undefined ? [] : body.map((r) => r[cols.date]);
  const df = detectDateFormat(dateCol), needs = [];
  if (cols.date === undefined) needs.push('dateColumn'); else if (!df.format) needs.push('dateFormat');
  if (cols.amount === undefined && (cols.debit === undefined || cols.credit === undefined)) needs.push('amountColumn');
  const amountVals = body.map((r) => r[cols.amount ?? cols.credit ?? cols.debit]).filter((v) => v !== undefined && String(v).trim() !== '');
  const comma = amountVals.some((v) => /\d,\d{1,2}$/.test(String(v).trim())) && !amountVals.some((v) => /\d\.\d{1,2}$/.test(String(v).trim()));
  if (cols.payee === undefined) needs.push('payeeColumn');
  return { profile: { kind: 'csv', name, hasHeader, skipRows: 0, delimiter: null, columns: cols, dateFormat: df.format, decimal: comma ? ',' : '.', thousands: comma ? '.' : ',', amountSign: 1 }, needs, dateCandidates: df.candidates };
}
function validateProfile(p) {
  const bad = (m) => { throw fail('bad_profile', m); };
  if (!p || p.kind !== 'csv') bad('a csv profile'); const c = p.columns || {};
  for (const [k, v] of Object.entries(c)) if (!(Number.isInteger(v) && v >= 0 && v < LIMITS.maxCols) && !(Array.isArray(v) && v.length && v.every((x) => Number.isInteger(x) && x >= 0 && x < LIMITS.maxCols) && (k === 'payee' || k === 'memo'))) bad(`column ${k}`);
  if (c.date === undefined) bad('no date column'); if (c.amount === undefined && (c.debit === undefined || c.credit === undefined)) bad('no amount column (or debit and credit columns)');
  if (!DATE_FORMATS.includes(p.dateFormat)) bad('date format must be chosen'); if (!['.', ','].includes(p.decimal) || ![',', '.', ' ', ''].includes(p.thousands) || p.thousands === p.decimal) bad('separators');
  if (![1, -1].includes(p.amountSign)) bad('amountSign is 1 or -1'); if (!Number.isInteger(p.skipRows) || p.skipRows < 0 || p.skipRows > 100) bad('skipRows'); return p;
}
const cellOf = (row, spec) => (Array.isArray(spec) ? spec.map((i) => String(row[i] ?? '').trim()).filter(Boolean).join(' ') : String(row[spec] ?? '').trim());

// Rows to candidates. Returns { items, problems, warnings }: a row that cannot be read is in `problems` with its line number.
function csvToCandidates(rows, profile, { money, currency }) {
  validateProfile(profile); const c = profile.columns, items = [], problems = [], warnings = [], start = profile.skipRows + (profile.hasHeader ? 1 : 0), seps = { decimal: profile.decimal, thousands: profile.thousands };
  for (let r = start; r < rows.length; r++) {
    const row = rows[r], line = r + 1;
    try {
      const date = parseDate(row[c.date], profile.dateFormat); if (!date) throw fail('bad_date', `not a ${profile.dateFormat} date: "${String(row[c.date] ?? '').slice(0, 30)}"`);
      let amount;
      if (c.amount !== undefined) amount = amountMinor(row[c.amount], currency, money, seps);
      else { const dr = String(row[c.debit] ?? '').trim(), cr = String(row[c.credit] ?? '').trim(); const mag = (v) => { const x = amountMinor(v, currency, money, seps); return x < 0n ? -x : x; }; amount = (cr ? mag(cr) : 0n) - (dr ? mag(dr) : 0n); if (!dr && !cr) throw fail('bad_amount', 'no debit and no credit'); } /* some banks print debits as negatives: both columns are read as magnitudes */
      amount *= BigInt(profile.amountSign);
      if (amount === 0n) { warnings.push({ line, code: 'zero_amount', message: 'a zero amount row was skipped' }); continue; }
      const p = cleanText(c.payee === undefined ? '' : cellOf(row, c.payee), LIMITS.payee), m = cleanText(c.memo === undefined ? '' : cellOf(row, c.memo), LIMITS.memo);
      if (p.cut || m.cut) warnings.push({ line, code: 'truncated', message: 'text was cut to fit' });
      const it = { index: items.length, line, date, amount, payee: p.text, memo: m.text, ref: c.ref !== undefined && String(row[c.ref] ?? '').trim() ? cleanText(row[c.ref], 100).text : null };
      if (c.balance !== undefined && String(row[c.balance] ?? '').trim()) { try { it.balance = amountMinor(row[c.balance], currency, money, seps); } catch { /* a balance that cannot be read is not a reason to refuse the row */ } }
      items.push(it);
    } catch (e) { if (!(e instanceof ImportError)) throw e; problems.push({ line, code: e.code, message: e.message }); }
  }
  return { items: finalize(items, warnings), problems, warnings };
}

// ---------- OFX / QFX ----------
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeOfx = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => { if (e[0] === '#') { const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isInteger(n) && n > 31 && n < 0x110000 ? String.fromCodePoint(n) : ''; } return ENTITIES[e.toLowerCase()] ?? m; });
function ofxTree(text) {
  if (text.length > LIMITS.maxBytes) throw fail('too_big', 'the file is too large');
  if (/<!DOCTYPE|<!ENTITY|<!\[CDATA\[/i.test(text)) throw fail('ofx_unsafe', 'this file has declarations that are not allowed in a bank statement');
  const at = text.search(/<OFX>/i); if (at < 0) throw fail('not_ofx', 'no <OFX> found: not a bank statement file');
  const root = { name: '#', kids: [], text: '' }, stack = [root]; let nodes = 0;
  const re = /<(\/?)([A-Za-z][A-Za-z0-9._]*)\s*>([^<]*)/g; re.lastIndex = at;
  for (let m; (m = re.exec(text)); ) {
    const [, close, tag, val] = m, name = tag.toUpperCase();
    if (close) { const i = stack.map((n) => n.name).lastIndexOf(name); if (i > 0) stack.length = i; continue; } // a stray close of a value already ended is ignored
    if (++nodes > LIMITS.maxNodes) throw fail('too_big', 'too many elements');
    const node = { name, kids: [], text: unescapeOfx(val.trim()) }; stack[stack.length - 1].kids.push(node);
    if (!node.text && !LEAVES.has(name)) { if (stack.length >= LIMITS.maxDepth) throw fail('ofx_unsafe', 'nested too deeply'); stack.push(node); } // no value: a container; with a value: a leaf (SGML has no closing tag for it)
  }
  return root;
}
const LEAVES = new Set(['TRNTYPE', 'DTPOSTED', 'DTUSER', 'DTAVAIL', 'TRNAMT', 'FITID', 'CORRECTFITID', 'SRVRTID', 'CHECKNUM', 'REFNUM', 'SIC', 'PAYEEID', 'NAME', 'MEMO', 'CURDEF', 'CURSYM', 'CURRATE', 'ACCTID', 'BANKID', 'BRANCHID', 'ACCTTYPE', 'ACCTKEY', 'BALAMT', 'DTASOF', 'DTSTART', 'DTEND', 'CODE', 'SEVERITY', 'MESSAGE', 'DTSERVER', 'LANGUAGE', 'ORG', 'FID', 'TRNUID', 'CLTCOOKIE']);
const find = (n, name) => n.kids.find((k) => k.name === name);
const all = (n, name, out = []) => { for (const k of n.kids) { if (k.name === name) out.push(k); all(k, name, out); } return out; };
const val = (n, name) => (n ? find(n, name)?.text ?? '' : '');
const ofxDate = (s) => { const m = /^(\d{4})(\d{2})(\d{2})/.exec(String(s).trim()); return m && realDay(+m[1], +m[2], +m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null; };

// A statement file to accounts with candidates. `money` converts amounts using the account's own currency (CURDEF).
function parseOfx(input, { money } = {}) {
  const raw = typeof input === 'string' ? input : decodeText(input).text;
  const head = /CHARSET:\s*(\w+)/i.exec(raw.slice(0, 600)); let text = raw;
  if (head && typeof input !== 'string' && /1252/.test(head[1])) text = decodeText(input, { charset: '1252' }).text;
  const tree = ofxTree(text), warnings = [], accounts = [];
  const sonrs = all(tree, 'SONRS')[0], code = val(find(sonrs || { kids: [] }, 'STATUS'), 'CODE');
  if (code && code !== '0') throw fail('ofx_error', `the bank's reply says it failed (code ${code}${val(find(sonrs, 'STATUS'), 'MESSAGE') ? ': ' + cleanText(val(find(sonrs, 'STATUS'), 'MESSAGE'), 100).text : ''})`);
  if (all(tree, 'INVSTMTRS').length) warnings.push({ code: 'investment_skipped', message: 'investment statements are not supported and were skipped' });
  for (const [tag, kind] of [['STMTRS', 'bank'], ['CCSTMTRS', 'card']]) for (const st of all(tree, tag)) {
    const cur = (val(st, 'CURDEF') || '').toUpperCase(), from = find(st, kind === 'bank' ? 'BANKACCTFROM' : 'CCACCTFROM'), accountId = cleanText(val(from, 'ACCTID'), 60).text;
    if (!/^[A-Z]{3}$/.test(cur)) throw fail('ofx_bad', 'the statement has no currency');
    if (!accountId) throw fail('ofx_bad', 'the statement has no account id');
    const items = [], problems = []; let foreign = 0;
    for (const t of all(st, 'STMTTRN')) {
      const line = items.length + problems.length + 1;
      try {
        const date = ofxDate(val(t, 'DTPOSTED') || val(t, 'DTUSER')); if (!date) throw fail('bad_date', 'no usable posted date');
        const rawAmt = val(t, 'TRNAMT'), dec = /,\d{1,2}$/.test(rawAmt) && !/\./.test(rawAmt) ? ',' : '.';
        const amount = amountMinor(rawAmt, cur, money, { decimal: dec, thousands: dec === '.' ? ',' : '.' });
        if (amount === 0n) { warnings.push({ line, code: 'zero_amount', message: 'a zero amount row was skipped' }); continue; }
        if (find(t, 'CURRENCY') || find(t, 'ORIGCURRENCY')) foreign++;
        const nm = cleanText(val(t, 'NAME') || val(find(t, 'PAYEE') || { kids: [] }, 'NAME') || val(t, 'MEMO'), LIMITS.payee), memo = cleanText(val(t, 'MEMO') === nm.text ? '' : val(t, 'MEMO'), LIMITS.memo);
        const fit = cleanText(val(t, 'FITID'), 100).text;
        items.push({ index: items.length, line, date, amount, payee: nm.text, memo: memo.text, ref: fit ? `ofx:${fit}` : null, type: val(t, 'TRNTYPE') || undefined, checkNumber: val(t, 'CHECKNUM') || undefined });
      } catch (e) { if (!(e instanceof ImportError)) throw e; problems.push({ line, code: e.code, message: e.message }); }
    }
    if (foreign) warnings.push({ code: 'foreign_currency_ignored', message: `${foreign} transaction(s) carry foreign-currency details; only the account-currency amount was used` });
    const bal = find(st, 'LEDGERBAL'); let ledgerBalance;
    if (bal) { const d = ofxDate(val(bal, 'DTASOF')); try { ledgerBalance = { amount: amountMinor(val(bal, 'BALAMT'), cur, money, { decimal: '.', thousands: ',' }), asOf: d }; } catch { /* no balance, no check */ } }
    accounts.push({ kind, accountId, accountIdEnding: accountId.slice(-4), bankId: val(from, 'BANKID') || undefined, accountType: val(from, 'ACCTTYPE') || undefined, currency: cur, items: finalize(items, warnings), problems, ledgerBalance });
  }
  if (!accounts.length) throw fail('ofx_empty', 'no bank or card statement found in this file');
  return { accounts, warnings };
}

// ---------- fingerprints ----------
// "The same row" must come out the same every time, and two genuinely identical rows on one day must stay two.
function finalize(items, warnings) {
  const seen = new Map(); const refs = new Map();
  for (const it of items) {
    const key = `${it.date}|${it.amount}|${norm(it.payee)}`, n = (seen.get(key) || 0) + 1; seen.set(key, n);
    it.fingerprint = 'h:' + crypto.createHash('sha256').update(`${key}#${n}`).digest('hex').slice(0, 16);
    if (it.ref) { if (refs.has(it.ref)) { it.repeatedInFile = true; warnings.push({ line: it.line, code: 'repeated_id', message: `the id ${it.ref} appears more than once in this file` }); } else refs.set(it.ref, it.index); }
  }
  return items;
}

// ---------- rules ----------
function validateRules(rules) {
  if (!Array.isArray(rules)) throw fail('bad_rules', 'rules is a list');
  const ids = new Set();
  for (const r of rules) {
    if (!r || typeof r.id !== 'string' || ids.has(r.id)) throw fail('bad_rules', 'every rule needs its own id'); ids.add(r.id);
    const w = r.if || {}, keys = Object.keys(w), allowed = ['payeeContains', 'payeeStartsWith', 'payeeEquals', 'memoContains', 'amountMin', 'amountMax', 'direction'];
    if (!keys.length || keys.some((k) => !allowed.includes(k))) throw fail('bad_rules', `rule ${r.id}: conditions are ${allowed.join(', ')}`);
    for (const k of ['payeeContains', 'payeeStartsWith', 'payeeEquals', 'memoContains']) if (k in w && (typeof w[k] !== 'string' || !w[k].trim())) throw fail('bad_rules', `rule ${r.id}: ${k} is text`);
    for (const k of ['amountMin', 'amountMax']) if (k in w) { try { BigInt(w[k]); } catch { throw fail('bad_rules', `rule ${r.id}: ${k} is a whole number of the smallest unit`); } }
    if ('direction' in w && !['in', 'out'].includes(w.direction)) throw fail('bad_rules', `rule ${r.id}: direction is in or out`);
    if (!r.then || (r.then.categoryId === undefined && r.then.setPayee === undefined)) throw fail('bad_rules', `rule ${r.id}: it must set a category or a payee`);
  }
  return rules;
}
function matchRule(item, rules) { // first rule that matches wins; no pattern language, so a rule can never run away
  const p = norm(item.payee), m = norm(item.memo);
  for (const r of rules) {
    const w = r.if;
    if (w.payeeContains && !p.includes(norm(w.payeeContains))) continue; if (w.payeeStartsWith && !p.startsWith(norm(w.payeeStartsWith))) continue; if (w.payeeEquals && p !== norm(w.payeeEquals)) continue;
    if (w.memoContains && !m.includes(norm(w.memoContains))) continue; if ('amountMin' in w && item.amount < BigInt(w.amountMin)) continue; if ('amountMax' in w && item.amount > BigInt(w.amountMax)) continue;
    if (w.direction === 'in' && item.amount < 0n) continue; if (w.direction === 'out' && item.amount > 0n) continue;
    return r;
  }
  return null;
}

// ---------- duplicates ----------
const dayNum = (s) => Math.round(Date.parse(s + 'T00:00:00Z') / 86400000);
const tokens = (s) => new Set(norm(s).split(/[^a-z0-9]+/).filter((t) => t.length > 1));
const similarity = (a, b) => { const A = tokens(a), B = tokens(b); if (!A.size || !B.size) return 0; let n = 0; for (const t of A) if (B.has(t)) n++; return n / (A.size + B.size - n); };
// Compare candidates with what the account already holds. Each existing transaction can explain only one candidate.
function findDuplicates(items, existing, ledger, accountId) {
  const byRef = new Map(), byAmount = new Map(), used = new Set(), out = [];
  for (const t of existing) {
    for (const r of t.refs || []) { if (!byRef.has(r)) byRef.set(r, []); byRef.get(r).push(t); }
    const k = String(ledger.amountIn(t, accountId)); if (!byAmount.has(k)) byAmount.set(k, []); byAmount.get(k).push(t);
  }
  const pending = [], sameAmount = (it) => byAmount.get(String(it.amount)) || [];
  for (const it of items) {
    if (it.repeatedInFile) { out[it.index] = { status: 'file_duplicate', reason: 'the same bank id appears earlier in this file' }; continue; }
    const hit = [it.ref, it.fingerprint].filter(Boolean).flatMap((r) => byRef.get(r) || []).find((t) => !used.has(t.id));
    if (hit) { used.add(hit.id); out[it.index] = hit.status === 'void' ? { status: 'voided_before', matchId: hit.id, reason: 'imported before, then voided' } : { status: 'duplicate', matchId: hit.id, reason: 'already imported (same bank id or same row)' }; } else pending.push(it);
  }
  for (const it of pending) { // rows the books know nothing about by id: same day, amount and payee still counts
    const hit = sameAmount(it).find((t) => !used.has(t.id) && t.status === 'active' && t.date === it.date && norm(t.payee) === norm(it.payee));
    if (hit) { used.add(hit.id); out[it.index] = { status: 'duplicate', matchId: hit.id, reason: 'same date, amount and payee as an entry already there' }; }
  }
  for (const it of pending) {
    if (out[it.index]) continue;
    const near = sameAmount(it).filter((t) => !used.has(t.id) && t.status === 'active' && Math.abs(dayNum(t.date) - dayNum(it.date)) <= LIMITS.nearDays)
      .map((t) => ({ t, days: Math.abs(dayNum(t.date) - dayNum(it.date)), sim: similarity(t.payee, it.payee) })).sort((a, b) => a.days - b.days || b.sim - a.sim)[0];
    if (near) { used.add(near.t.id); out[it.index] = { status: 'near', matchId: near.t.id, reason: `same amount ${near.days} day(s) apart${near.sim ? ', similar payee' : ''}`, days: near.days, similarity: Number(near.sim.toFixed(2)) }; }
    else out[it.index] = { status: 'new', reason: '' };
  }
  return out;
}

// ---------- plans ----------
// One account's statement against the books. Nothing is changed. `existing` is ledger.transactions({ accountId, status: 'any' }).
function buildPlan({ accountId, currency = null, items, existing, ledger, rules = [] }) {
  validateRules(rules);
  const dup = findDuplicates(items, existing, ledger, accountId), today = new Date().toISOString().slice(0, 10), plan = [];
  for (const it of items) {
    const d = dup[it.index], rule = d.status === 'new' ? matchRule(it, rules) : null, warnings = [];
    if (it.date < '1990-01-01' || dayNum(it.date) > dayNum(today) + 7) warnings.push('the date looks wrong');
    plan.push({ ...it, ...d, ruleId: rule?.id ?? null, categoryId: rule?.then.categoryId ?? null, payee: rule?.then.setPayee ?? it.payee, selected: d.status === 'new', warnings });
  }
  const count = (s) => plan.filter((p) => p.status === s).length;
  return { accountId, currency, items: plan, summary: { total: plan.length, new: count('new'), duplicate: count('duplicate'), near: count('near'), voided_before: count('voided_before'), file_duplicate: count('file_duplicate') } };
}
// A row leaving one account and the same amount arriving in another, days apart, is most likely one transfer. Suggested, never forced:
// only pairs with exactly opposite amounts, different accounts, within a few days, each row used once; `ambiguous` if there was a tie.
function matchTransfers(plans, { days = LIMITS.transferDays } = {}) {
  const cands = []; plans.forEach((p, pi) => p.items.forEach((it, ii) => { if (it.selected && it.status === 'new') cands.push({ pi, ii, accountId: p.accountId, date: it.date, amount: it.amount, currency: p.currency || null }); }));
  const pairs = [], taken = new Set();
  const byAmt = new Map(); for (const b of cands) if (b.amount > 0n) { const k = String(b.amount); if (!byAmt.has(k)) byAmt.set(k, []); byAmt.get(k).push(b); }
  const opts = []; for (const a of cands) if (a.amount < 0n) for (const b of byAmt.get(String(-a.amount)) || []) if (b.accountId !== a.accountId && a.currency === b.currency) { const dd = Math.abs(dayNum(a.date) - dayNum(b.date)); if (dd <= days) opts.push({ a, b, dd }); }
  opts.sort((x, y) => x.dd - y.dd || x.a.pi - y.a.pi || x.a.ii - y.a.ii || x.b.pi - y.b.pi || x.b.ii - y.b.ii);
  for (const o of opts) { const ka = `${o.a.pi}:${o.a.ii}`, kb = `${o.b.pi}:${o.b.ii}`; if (taken.has(ka) || taken.has(kb)) continue; taken.add(ka); taken.add(kb);
    const rivals = opts.filter((x) => x !== o && (`${x.a.pi}:${x.a.ii}` === ka || `${x.b.pi}:${x.b.ii}` === kb) && x.dd === o.dd).length; pairs.push({ from: { plan: o.a.pi, item: o.a.ii }, to: { plan: o.b.pi, item: o.b.ii }, days: o.dd, ambiguous: rivals > 0 }); }
  return pairs;
}
// The transactions to add. Selected rows only; a chosen transfer pair becomes ONE transfer, not two entries.
function toSpecs(plans, { transfers = [] } = {}) {
  const specs = [], skip = new Set(), refsOf = (it) => [it.ref, it.fingerprint].filter(Boolean);
  for (const t of transfers) { const a = plans[t.from.plan].items[t.from.item], b = plans[t.to.plan].items[t.to.item]; skip.add(`${t.from.plan}:${t.from.item}`); skip.add(`${t.to.plan}:${t.to.item}`);
    specs.push({ type: 'transfer', date: a.date, from: { accountId: plans[t.from.plan].accountId, amount: a.amount }, to: { accountId: plans[t.to.plan].accountId, amount: b.amount }, payee: 'Transfer', memo: '', refs: [...refsOf(a), ...refsOf(b)].slice(0, 4), cleared: true }); }
  plans.forEach((p, pi) => p.items.forEach((it, ii) => {
    if (!it.selected || skip.has(`${pi}:${ii}`)) return;
    specs.push({ type: 'entry', accountId: p.accountId, date: it.date, amount: it.amount, payee: it.payee, memo: it.memo, splits: [{ categoryId: it.categoryId ?? null, amount: it.amount }], refs: refsOf(it), cleared: true });
  }));
  return specs;
}

// ---------- apply and undo ----------
// All or nothing: if the books refuse one, whatever was added is undone again and the error says which row.
function applyImport(ledger, specs, { by } = {}) {
  const ids = [], seqs = [];
  for (let i = 0; i < specs.length; i++) {
    try { ids.push(ledger.addTransaction(specs[i], { by })); seqs.push(ledger.revision); }
    catch (e) {
      const undone = []; for (let k = seqs.length - 1; k >= 0; k--) { try { ledger.undo(seqs[k], { by }); undone.push(seqs[k]); } catch { /* reported below */ } }
      throw fail('apply_failed', `row ${i + 1} was refused (${e.message}); nothing was imported`, { index: i, cause: e.code || String(e.message), rolledBack: undone.length === seqs.length });
    }
  }
  return { ids, seqs };
}
// Undo a whole import. Anything changed on top of an imported transaction since stays, and is reported.
function undoImport(ledger, seqs, { by } = {}) {
  const undone = [], blocked = [];
  for (let k = seqs.length - 1; k >= 0; k--) { try { ledger.undo(seqs[k], { by }); undone.push(seqs[k]); } catch (e) { blocked.push({ seq: seqs[k], code: e.code, reason: e.message }); } }
  return { undone, blocked };
}
// After applying: does the account agree with the bank's own balance? (OFX gives one; so does a CSV with a balance column.)
function checkBalance(ledger, accountId, { amount, asOf }) {
  const actual = ledger.balance(accountId, asOf ? { asOf } : {}); return { expected: amount, actual, difference: actual - amount, matches: actual === amount };
}

module.exports = { LIMITS, DATE_FORMATS, ImportError, decodeText, cleanText, parseCsv, parseDate, detectDateFormat, amountText, amountMinor, suggestProfile, validateProfile, csvToCandidates, parseOfx, validateRules, matchRule, findDuplicates, buildPlan, matchTransfers, toSpecs, applyImport, undoImport, checkBalance };
