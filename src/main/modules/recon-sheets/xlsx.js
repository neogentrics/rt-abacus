'use strict';
// An .xlsx writer for the numbers an app wants to hand over: sheets, text, exact money, dates, live formulas, simple styles,
// column widths, a frozen header row, filters and named cells. No packages (Node's zlib through ./zip.js).
//
// Why not a library: the one we tried (ExcelJS) pulls in 193 packages for what is here a few hundred lines, and an export of a person's
// money is not the place to trust 193 packages.
//
// The rules:
//  - Money is written as an exact decimal from the whole-number amount (BigInt in, text out): our code never does float arithmetic on
//    money. Excel stores a double, so formulas that add money must ROUND to the currency's digits; the presets do.
//  - Text is always written as text. A cell that starts with = + - or @ is a string, never a formula; only `{ f }` cells are formulas.
//  - Formulas come from the app, never from files, and are still checked: only an allowlist of functions, no references to other
//    files, no URLs, only sheets and names that exist in this workbook.
//  - Columns get a width, so a date never shows as ######## (a trap found in step zero).
//  - The same input gives the same bytes (the stored times are fixed), so an export can be tested.
//  - A sheet can be an Excel table (`table: { name }`, its first row the headings), and a formula may point at its columns by name.
//  - Workbooks recalculate when opened (fullCalcOnLoad), and a cached value can be given so viewers that do not calculate still show numbers.

const { zip, unzip } = require('./zip');

const LIMITS = Object.freeze({ maxSheets: 100, maxRows: 1048576, maxCols: 200, maxCellChars: 32767, maxFormulaChars: 8000, maxNames: 500 });
class XlsxError extends Error { constructor(code, message) { super(message || code); this.name = 'XlsxError'; this.code = code; } }
const fail = (code, message) => new XlsxError(code, message);

const FUNCTIONS = new Set(['SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'ABS', 'SIGN', 'MAX', 'MIN', 'AVERAGE', 'COUNT', 'COUNTA', 'COUNTIF', 'COUNTIFS', 'IF', 'IFERROR', 'AND', 'OR', 'NOT',
  'INDEX', 'MATCH', 'VLOOKUP', 'DATE', 'YEAR', 'MONTH', 'DAY', 'EOMONTH', 'TEXT', 'LEFT', 'RIGHT', 'LEN', 'CONCATENATE']);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const xmlSafe = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').normalize('NFC');
const colName = (i) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };

// ---------- values ----------
const serial = (day) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day); if (!m) throw fail('bad_date', `not a day: ${day}`); const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); if (new Date(t).toISOString().slice(0, 10) !== day || +m[1] < 1901) throw fail('bad_date', `not a usable day: ${day}`); return Math.round((t - Date.UTC(1899, 11, 30)) / 86400000); };
// A whole number of the smallest unit to an exact decimal in the major unit: 12345n with 2 digits -> "123.45".
function minorToDecimal(minor, digits) {
  if (typeof minor !== 'bigint') throw fail('bad_value', 'money is a BigInt'); if (!Number.isInteger(digits) || digits < 0 || digits > 6) throw fail('bad_value', 'digits 0 to 6');
  const neg = minor < 0n, a = (neg ? -minor : minor).toString().padStart(digits + 1, '0'); return (neg ? '-' : '') + (digits ? `${a.slice(0, -digits)}.${a.slice(-digits)}` : a);
}
const numText = (n) => { if (typeof n === 'bigint') return n.toString(); if (typeof n !== 'number' || !Number.isFinite(n)) throw fail('bad_value', 'a number must be finite'); return String(n); };
const DEC = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

// ---------- formulas ----------
function checkFormula(f, sheetNames, names, tables = new Map()) {
  if (typeof f !== 'string') throw fail('bad_formula', 'a formula is text'); const original = f.startsWith('=') ? f.slice(1) : f; let t = original;
  if (!t.trim() || t.length > LIMITS.maxFormulaChars) throw fail('bad_formula', 'empty or too long');
  if (/[\u0000-\u001f]/.test(t)) throw fail('bad_formula', 'control characters');
  t = t.replace(/"(?:[^"]|"")*"/g, '0'); // string literals may say anything: they are replaced by a plain number for checking
  if (/"/.test(t)) throw fail('bad_formula', 'a text in quotes never ends');
  let depth = 0; for (const ch of t) { if (ch === '(') depth++; else if (ch === ')' && --depth < 0) break; } if (depth !== 0) throw fail('bad_formula', 'brackets do not match');
  // a column of a table in this workbook, by name: Transactions[Amount]
  t = t.replace(/(?<![A-Za-z0-9_.])([A-Za-z_][A-Za-z0-9_.]*)\[([^\[\]]+)\]/g, (m, table, column) => (tables.get(table)?.includes(column) ? '0' : m));
  if (/[\[\]{}\\@]/.test(t) || /https?:|file:|ftp:|\.\.\//i.test(t)) throw fail('bad_formula', 'references to other files, arrays and links are not allowed');
  for (const m of t.matchAll(/([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g)) if (!FUNCTIONS.has(m[1].toUpperCase())) throw fail('bad_formula', `the function ${m[1]} is not allowed`);
  for (const m of t.matchAll(/(?:'((?:[^']|'')+)'|([A-Za-z0-9_.]+))!/g)) { const n = (m[1] ?? m[2]).replace(/''/g, "'"); if (!sheetNames.includes(n)) throw fail('bad_formula', `no sheet named ${n}`); }
  const bare = t.replace(/'(?:[^']|'')+'!|[A-Za-z0-9_.]+!/g, '').replace(/[A-Za-z_][A-Za-z0-9_.]*\s*\(/g, '');
  for (const m of bare.matchAll(/(?<![A-Za-z0-9_.$])([A-Za-z_][A-Za-z0-9_.]*)(?![A-Za-z0-9_.(])/g)) { const w = m[1]; if (/^\$?[A-Za-z]{1,3}\$?\d+$/.test(w) || /^(TRUE|FALSE)$/i.test(w)) continue; if (!names.includes(w)) throw fail('bad_formula', `unknown name ${w}`); }
  return original; // what the person wrote, not the copy with the quoted texts blanked out for checking
}
function checkName(n) {
  if (!/^[A-Za-z_][A-Za-z0-9_.]{0,254}$/.test(n) || /^[A-Za-z]{1,3}\d+$/.test(n) || /^[RrCc]\d*$/.test(n) || /^[RrCc]\d*[RrCc]\d*$/.test(n)) throw fail('bad_name', `not a usable name: ${n}`); return n;
}
function sheetTitle(name, taken) {
  let t = xmlSafe(name).replace(/[\[\]:*?\/\\]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet';
  if (/^history$/i.test(t)) t = 'History 1'; let base = t, n = 2; while (taken.some((x) => x.toLowerCase() === t.toLowerCase())) { const suffix = ` ${n++}`; t = base.slice(0, 31 - suffix.length) + suffix; } return t;
}

// ---------- styles ----------
class Styles {
  constructor() { this.fonts = ['<font><sz val="11"/><name val="Calibri"/></font>', '<font><b/><sz val="11"/><name val="Calibri"/></font>', '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>', '<font><i/><sz val="11"/><color rgb="FF595959"/><name val="Calibri"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>']; this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>', '<border><left/><right/><top/><bottom style="thin"><color rgb="FF7F7F7F"/></bottom><diagonal/></border>', '<border><left/><right/><top style="thin"><color rgb="FF7F7F7F"/></top><bottom/><diagonal/></border>'];
    this.numFmts = []; this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>']; this.index = new Map([['{}', 0]]); }
  fmtId(kind, digits) {
    if (kind === 'int') return 3; if (kind === 'percent') return 10; if (kind === 'text') return 49;
    const code = kind === 'date' ? 'yyyy-mm-dd' : kind === 'money' ? `#,##0${digits ? '.' + '0'.repeat(digits) : ''};-#,##0${digits ? '.' + '0'.repeat(digits) : ''}` : null; if (!code) return 0;
    let i = this.numFmts.indexOf(code); if (i < 0) { this.numFmts.push(code); i = this.numFmts.length - 1; } return 164 + i;
  }
  get(st = {}) {
    const key = JSON.stringify(Object.fromEntries(Object.entries(st).filter(([, v]) => v !== undefined && v !== false && v !== null).sort())); if (this.index.has(key)) return this.index.get(key);
    const font = st.header ? 2 : st.italic ? 3 : st.bold ? 1 : 0;
    let fill = 0; const rgb = st.header ? '1F2A5A' : st.fill; if (rgb) { if (!/^[0-9A-Fa-f]{6}$/.test(rgb)) throw fail('bad_style', 'fill is six hex digits'); const x = `<fill><patternFill patternType="solid"><fgColor rgb="FF${rgb.toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>`; fill = this.fills.indexOf(x); if (fill < 0) fill = this.fills.push(x) - 1; }
    const border = st.border === 'bottom' || st.header ? 1 : st.border === 'top' ? 2 : 0, fmt = st.format ? this.fmtId(st.format, st.digits) : 0;
    const align = st.align || st.wrap || st.indent ? `<alignment${st.align ? ` horizontal="${esc(st.align)}"` : ''}${st.wrap ? ' wrapText="1"' : ''}${st.indent ? ` indent="${Number(st.indent) | 0}"` : ''}/>` : '';
    if (st.align && !['left', 'center', 'right'].includes(st.align)) throw fail('bad_style', 'align is left, center or right');
    const xf = `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${fmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1">' + align + '</xf>' : '/>'}`;
    this.xfs.push(xf); this.index.set(key, this.xfs.length - 1); return this.xfs.length - 1;
  }
  xml() {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${this.numFmts.length ? `<numFmts count="${this.numFmts.length}">${this.numFmts.map((c, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(c)}"/>`).join('')}</numFmts>` : ''}`
      + `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts><fills count="${this.fills.length}">${this.fills.join('')}</fills><borders count="${this.borders.length}">${this.borders.join('')}</borders>`
      + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}

// ---------- cells ----------
// A cell is: null; a string; a number or bigint; a boolean; or an object:
//   { blank: true }  (a styled empty cell)
//   { text }  { number }  { money: BigInt, currency | digits }  { date: 'YYYY-MM-DD' }  { f: 'ROUND(SUM(B2:B9),2)', v: cachedValue, digits? }
// plus style fields: bold italic header fill align wrap indent border format('int'|'percent'|'text'|'money'|'date') digits.
function normalizeCell(c, digitsOf) {
  if (c === null || c === undefined || c === '') return null;
  if (typeof c === 'string') return { kind: 's', text: c, st: {} };
  if (typeof c === 'number' || typeof c === 'bigint') return { kind: 'n', v: numText(c), st: {} };
  if (typeof c === 'boolean') return { kind: 'b', v: c ? '1' : '0', st: {} };
  if (typeof c !== 'object') throw fail('bad_value', `cannot write a ${typeof c}`);
  const st = {}; for (const k of ['bold', 'italic', 'header', 'fill', 'align', 'wrap', 'indent', 'border']) if (c[k] !== undefined) st[k] = c[k];
  if (c.blank) return { kind: 'e', st: { ...st, format: c.format, digits: c.digits } };
  if ('text' in c) return { kind: 's', text: String(c.text), st };
  if ('number' in c) return { kind: 'n', v: numText(c.number), st: { ...st, format: c.format, digits: c.digits } };
  if ('money' in c) { const d = c.digits ?? digitsOf(c.currency); return { kind: 'n', v: minorToDecimal(c.money, d), st: { ...st, format: 'money', digits: d } }; }
  if ('date' in c) return { kind: 'n', v: String(serial(c.date)), st: { ...st, format: 'date' } };
  if ('f' in c) { let v = c.v; if (typeof v === 'bigint') v = c.format === 'money' || c.digits !== undefined ? minorToDecimal(v, c.digits ?? 2) : v.toString(); return { kind: 'f', f: c.f, v, st: { ...st, format: c.format, digits: c.digits } }; }
  throw fail('bad_value', 'a cell object needs text, number, money, date or f');
}

function sheetXml(sheet, ctx) {
  const rows = sheet.rows, styles = ctx.styles; let maxCol = 0; const widths = [], out = [];
  if (rows.length > LIMITS.maxRows) throw fail('too_big', 'too many rows');
  rows.forEach((row, r) => {
    if (row.length > LIMITS.maxCols) throw fail('too_big', 'too many columns'); const cells = [];
    row.forEach((raw, c) => {
      const cell = normalizeCell(raw, ctx.digitsOf); if (!cell) return; maxCol = Math.max(maxCol, c + 1);
      const ref = colName(c) + (r + 1), s = styles.get(cell.st), sAttr = s ? ` s="${s}"` : ''; let len = 0, xml;
      if (cell.kind === 'e') xml = `<c r="${ref}"${sAttr}/>`;
      else if (cell.kind === 's') { const t = xmlSafe(cell.text).slice(0, LIMITS.maxCellChars); len = Math.max(...t.split('\n').map((l) => l.length), 0); xml = `<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${esc(t)}</t></is></c>`; }
      else if (cell.kind === 'n') { len = cell.st.format === 'date' ? 10 : cell.v.length + (cell.st.format === 'money' ? Math.floor(cell.v.length / 3) : 0); xml = `<c r="${ref}"${sAttr}><v>${cell.v}</v></c>`; }
      else if (cell.kind === 'b') { len = 5; xml = `<c r="${ref}"${sAttr} t="b"><v>${cell.v}</v></c>`; }
      else { const f = checkFormula(cell.f, ctx.sheetNames, ctx.definedNames, ctx.tables); let v = '', t = '';
        if (cell.v !== undefined && cell.v !== null) { // a cached result, so a viewer that does not calculate still shows numbers
          if (typeof cell.v === 'number' || typeof cell.v === 'bigint') v = `<v>${numText(cell.v)}</v>`;
          else if (typeof cell.v === 'boolean') { t = ' t="b"'; v = `<v>${cell.v ? 1 : 0}</v>`; }
          else if (typeof cell.v === 'string' && DEC.test(cell.v)) v = `<v>${cell.v}</v>`;
          else { t = ' t="str"'; v = `<v>${esc(xmlSafe(String(cell.v)))}</v>`; } }
        len = cell.v === undefined || cell.v === null ? 12 : String(cell.v).length + 2; xml = `<c r="${ref}"${sAttr}${t}><f>${esc(f)}</f>${v}</c>`; }
      if (cell.st.header || cell.st.bold) len += 2; widths[c] = Math.max(widths[c] || 0, len); cells.push(xml);
    });
    out.push(`<row r="${r + 1}">${cells.join('')}</row>`);
  });
  const cols = Array.from({ length: maxCol }, (_, i) => { const w = sheet.columns?.[i]?.width ?? Math.min(60, Math.max(8, Math.ceil((widths[i] || 0) * 1.15) + 2)); return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`; }).join('');
  const fr = sheet.freeze?.rows | 0, fc = sheet.freeze?.cols | 0, top = colName(fc) + (fr + 1);
  const pane = fr || fc ? `<pane${fc ? ` xSplit="${fc}"` : ''}${fr ? ` ySplit="${fr}"` : ''} topLeftCell="${top}" activePane="${fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
  const lastRef = `${colName(Math.max(0, maxCol - 1))}${Math.max(1, rows.length)}`, af = sheet.autofilter && maxCol && rows.length > 1 ? `<autoFilter ref="A1:${lastRef}"/>` : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr>${sheet.tabColor && /^[0-9A-Fa-f]{6}$/.test(sheet.tabColor) ? `<tabColor rgb="FF${sheet.tabColor.toUpperCase()}"/>` : ''}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${lastRef}"/>`
    + `<sheetViews><sheetView workbookViewId="0"${ctx.first ? ' tabSelected="1"' : ''}>${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${out.join('')}</sheetData>${af}<pageMargins left="0.5" right="0.5" top="0.75" bottom="0.75" header="0.3" footer="0.3"/><pageSetup orientation="${sheet.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>${sheet.table ? '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>' : ''}</worksheet>`;
}

// A sheet that is one table: its headings, and what Excel needs to know about them.
function tableOf(sheet) {
  const head = (sheet.rows[0] || []).map((c) => (typeof c === 'string' ? c : c && c.text)), name = checkName(sheet.table.name);
  if (!head.length || head.some((h) => !h || /[\[\]#'\n]/.test(h)) || new Set(head.map((h) => h.toLowerCase())).size !== head.length) throw fail('bad_table', `${name}: every column needs its own plain heading`);
  if (sheet.rows.length < 2) throw fail('bad_table', `${name}: a table needs a row under its headings`);
  if (sheet.autofilter) throw fail('bad_table', `${name}: a table has its own filter`);
  return { name, head, ref: `A1:${colName(head.length - 1)}${sheet.rows.length}` };
}
const tableXml = (t, id) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${id}" name="${t.name}" displayName="${t.name}" ref="${t.ref}" totalsRowShown="0"><autoFilter ref="${t.ref}"/><tableColumns count="${t.head.length}">${t.head.map((h, i) => `<tableColumn id="${i + 1}" name="${esc(h)}"/>`).join('')}</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`;

// workbook = { sheets: [{ name, rows: [[cell...]], columns?: [{ width }], freeze?: { rows, cols }, autofilter?, tabColor?, landscape? }],
//              table?: { name },
//              names?: [{ name, ref: "Summary!$B$6" }], properties?: { title, creator, created } }
function writeXlsx(workbook, { digitsOf = (c) => { throw fail('bad_value', `give digits for ${c}`); } } = {}) {
  const sheetsIn = workbook.sheets || []; if (!sheetsIn.length || sheetsIn.length > LIMITS.maxSheets) throw fail('bad_workbook', 'between 1 and 100 sheets');
  const titles = []; for (const s of sheetsIn) titles.push(sheetTitle(s.name, titles));
  const names = (workbook.names || []).map((n) => { checkName(n.name); const m = /^(?:'((?:[^']|'')+)'|([A-Za-z0-9_.]+))!\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?$/.exec(n.ref); if (!m || !titles.includes((m[1] ?? m[2]).replace(/''/g, "'"))) throw fail('bad_name', `${n.name} must point at a cell of a sheet in this workbook`); return n; });
  if (names.length > LIMITS.maxNames || new Set(names.map((n) => n.name.toLowerCase())).size !== names.length) throw fail('bad_name', 'duplicate or too many names');
  const styles = new Styles(), ctx = { styles, sheetNames: titles, definedNames: names.map((n) => n.name), digitsOf, first: false };
  const tables = sheetsIn.map((s) => (s.table ? tableOf(s) : null)), made = tables.filter(Boolean);
  if (new Set([...made, ...names].map((x) => x.name.toLowerCase())).size !== made.length + names.length) throw fail('bad_name', 'a table and a name, or two tables, are called the same');
  ctx.tables = new Map(made.map((t) => [t.name, t.head]));
  const files = []; sheetsIn.forEach((s, i) => { ctx.first = i === 0; files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s, ctx) }); });
  tables.forEach((t, i) => { if (!t) return; const id = made.indexOf(t) + 1;
    files.push({ name: `xl/tables/table${id}.xml`, data: tableXml(t, id) }, { name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table${id}.xml"/></Relationships>` }); });
  const p = workbook.properties || {}, created = p.created || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(created)) throw fail('bad_workbook', 'created is like 2026-12-22T10:00:00Z');
  const wbXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><workbookPr/><bookViews><workbookView activeTab="0"/></bookViews><sheets>${titles.map((t, i) => `<sheet name="${esc(t)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>${names.length ? `<definedNames>${names.map((n) => `<definedName name="${esc(n.name)}">${esc(n.ref)}</definedName>`).join('')}</definedNames>` : ''}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', n = titles.length;
  const entries = [
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${titles.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}${made.map((_, i) => `<Override PartName="/xl/tables/table${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${R}/extended-properties" Target="docProps/app.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: wbXml },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${titles.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="${R}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: styles.xml() }, ...files,
    { name: 'docProps/core.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(xmlSafe(p.title || ''))}</dc:title><dc:creator>${esc(xmlSafe(p.creator || 'RT Abacus'))}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${created}</dcterms:created></cp:coreProperties>` },
    { name: 'docProps/app.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>RT Abacus</Application></Properties>` },
  ];
  return zip(entries, { date: new Date(created) });
}

// A small reader for what this module writes (and for tests): sheets as arrays of { ref, t, v, f, s }, defined names, styles xml.
function readXlsx(buf) {
  const files = unzip(buf), text = (n) => (files.get(n) || Buffer.alloc(0)).toString('utf8');
  const wb = text('xl/workbook.xml'), sheets = [...wb.matchAll(/<sheet name="([^"]*)" sheetId="(\d+)"/g)].map((m) => ({ name: m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'), id: +m[2] }));
  const un = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  sheets.forEach((s, i) => { const x = text(`xl/worksheets/sheet${i + 1}.xml`); s.xml = x; s.cells = [...x.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map((m) => ({ ref: m[1], attrs: m[2], t: /t="(\w+)"/.exec(m[2])?.[1], s: +(/ s="(\d+)"/.exec(m[2])?.[1] || 0), f: m[3] && /<f>([\s\S]*?)<\/f>/.exec(m[3])?.[1] !== undefined ? un(/<f>([\s\S]*?)<\/f>/.exec(m[3])[1]) : undefined, v: m[3] ? (/<t[^>]*>([\s\S]*?)<\/t>/.exec(m[3])?.[1] ?? /<v>([\s\S]*?)<\/v>/.exec(m[3])?.[1]) : undefined })).map((c) => ({ ...c, v: c.v === undefined ? undefined : un(c.v) })); });
  return { files, sheets, names: [...wb.matchAll(/<definedName name="([^"]*)">([^<]*)<\/definedName>/g)].map((m) => ({ name: m[1], ref: un(m[2]) })), styles: text('xl/styles.xml'), workbookXml: wb };
}

module.exports = { LIMITS, XlsxError, FUNCTIONS, colName, serial, minorToDecimal, checkFormula, checkName, sheetTitle, writeXlsx, readXlsx };
