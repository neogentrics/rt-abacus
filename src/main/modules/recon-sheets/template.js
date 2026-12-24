'use strict';
// Filling a person's own workbook. They make an .xlsx with Excel tables that carry agreed names ("Transactions", ...); the rows of each
// such table are replaced with today's figures and everything else in the workbook is left as they made it: their sheets, formulas,
// formats and charts. The template is read, never changed: a new workbook comes out.
//
// The rules:
//  - A column is found by its heading. A column whose heading is not one of ours keeps its formula (copied down every row); one with no
//    formula is left empty.
//  - Nothing of theirs is written over. A table that would grow into something under it is refused, and says which.
//  - Text is always written as text, so a payee can never become a formula.
//  - A chart drawn from the rows of a table is stretched to the new rows.
//  - Stored results of formulas are dropped and the workbook recalculates when opened, so no old figure is ever shown.
//  - The file is untrusted: it goes through the careful ZIP reader, with a size limit, and workbooks with macros are refused.

const { zip, unzip } = require('./zip');
const { colName, serial, minorToDecimal } = require('./xlsx');

const LIMITS = Object.freeze({ maxTemplateBytes: 20 * 1024 * 1024, maxContentBytes: 100 * 1024 * 1024, maxRows: 100000 });
class TemplateError extends Error { constructor(code, message) { super(message || code); this.name = 'TemplateError'; this.code = code; } }
const fail = (code, message) => new TemplateError(code, message);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const un = (s) => String(s).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const xmlSafe = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '');
const attrs = (s) => Object.fromEntries([...String(s).matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1], un(m[2] ?? m[3])]));
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const colIndex = (letters) => [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
function range(ref) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$/.exec(ref || ''); if (!m) throw fail('unreadable', `a range that cannot be read: ${String(ref).slice(0, 40)}`);
  return { c1: colIndex(m[1]), r1: +m[2], c2: colIndex(m[3] ?? m[1]), r2: +(m[4] ?? m[2]) };
}
const refOf = (c1, r1, c2, r2) => `${colName(c1)}${r1}:${colName(c2)}${r2}`;

// A formula copied down: row numbers without a $ move, except inside quotes, sheet names and table references.
function shiftFormula(f, down) {
  if (!down) return f;
  return f.replace(/("(?:[^"]|"")*")|('(?:[^']|'')*')|(\[(?:[^\[\]]|\[[^\]]*\])*\])|(?<![A-Za-z0-9_.])(\$?[A-Z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(!])/g,
    (m, text, sheet, table, col, fixed, row) => (col === undefined || fixed ? m : `${col}${+row + down}`));
}

// ---------- the parts of a workbook ----------
const resolve = (from, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = from.split('/').slice(0, -1); for (const p of target.split('/')) { if (p === '..') parts.pop(); else if (p !== '.') parts.push(p); } return parts.join('/');
};
const relsOf = (files, part) => {
  const at = part.split('/'), name = at.pop(), x = files.get([...at, '_rels', `${name}.rels`].join('/'));
  return x ? [...x.toString('utf8').matchAll(/<Relationship\b([^>]*?)\/?>/g)].map((m) => attrs(m[1])).filter((a) => a.TargetMode !== 'External').map((a) => ({ id: a.Id, type: a.Type || '', path: resolve(part, a.Target || '') })) : [];
};

function open(input) {
  if (!input || input.length > LIMITS.maxTemplateBytes) throw fail('too_big', 'That workbook is too large to use as a template.');
  let files; try { files = unzip(input, { maxZipBytes: LIMITS.maxTemplateBytes, maxTotalBytes: LIMITS.maxContentBytes }); } catch { throw fail('unreadable', 'That file is not an Excel workbook (.xlsx) that can be read. A workbook with a password cannot be used.'); }
  const types = (files.get('[Content_Types].xml') || '').toString(), wb = (files.get('xl/workbook.xml') || '').toString();
  if (!types || !/<sheet\b/.test(wb)) throw fail('unreadable', 'That file is not an Excel workbook (.xlsx).');
  if (/macroEnabled/i.test(types)) throw fail('macros', 'A workbook with macros cannot be used as a template. Save it as .xlsx first.');
  const rels = new Map(relsOf(files, 'xl/workbook.xml').map((r) => [r.id, r.path])), tables = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const a = attrs(m[1]), path = rels.get(a['r:id']); if (!path || !files.has(path)) continue;
    for (const r of relsOf(files, path).filter((r) => r.type.endsWith('/table'))) {
      const xml = (files.get(r.path) || '').toString(), head = /<table\b([^>]*?)>/.exec(xml); if (!head) continue;
      const t = attrs(head[1]), columns = [...xml.matchAll(/<tableColumn\b([^>]*?)(?:\/>|>([\s\S]*?)<\/tableColumn>)/g)].map((c) => ({ name: attrs(c[1]).name || '', formula: /<calculatedColumnFormula[^>]*>([\s\S]*?)<\/calculatedColumnFormula>/.exec(c[2] || '')?.[1] }));
      const box = range(t.ref), totals = +(t.totalsRowCount || 0), header = t.headerRowCount === undefined ? 1 : +t.headerRowCount;
      if (box.c2 - box.c1 + 1 !== columns.length) throw fail('unreadable', `The table ${t.displayName || t.name} cannot be read.`);
      tables.push({ name: t.displayName || t.name || '', sheet: a.name || '', sheetPath: path, path: r.path, xml, ...box, header, totals, columns });
    }
  }
  return { files, tables };
}

// The tables a workbook has, for a screen or a message: [{ name, sheet, columns }].
const readTemplate = (input) => open(input).tables.map((t) => ({ name: t.name, sheet: t.sheet, columns: t.columns.map((c) => c.name) }));

// ---------- a sheet as rows of cells ----------
function parseSheet(xml) {
  const data = /<sheetData\s*\/>|<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml); if (!data) throw fail('unreadable', 'A sheet of that workbook cannot be read.');
  const rows = new Map(); let r = 0;
  for (const m of (data[1] || '').matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const a = attrs(m[1]); r = a.r ? +a.r : r + 1; delete a.r; delete a.spans; const cells = new Map(); let c = -1;
    for (const x of (m[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ca = attrs(x[1]), ref = /^([A-Z]+)/.exec(ca.r || ''); c = ref ? colIndex(ref[1]) : c + 1; delete ca.r; cells.set(c, { attrs: ca, inner: x[2] || '' });
    }
    rows.set(r, { attrs: a, cells });
  }
  return { xml, at: data.index, length: data[0].length, rows };
}
const hasContent = (cell) => !!cell && /<(v|f|is)\b/.test(cell.inner);
const attrText = (a) => Object.entries(a).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');

function sheetText(s) {
  let maxRow = 1, maxCol = 0;
  const body = [...s.rows.keys()].sort((a, b) => a - b).map((r) => {
    const row = s.rows.get(r), cells = [...row.cells.keys()].sort((a, b) => a - b); maxRow = Math.max(maxRow, r); maxCol = Math.max(maxCol, ...cells, 0);
    return `<row r="${r}"${attrText(row.attrs)}>${cells.map((c) => { const x = row.cells.get(c); return `<c r="${colName(c)}${r}"${attrText(x.attrs)}${x.inner ? `>${x.inner}</c>` : '/>'}`; }).join('')}</row>`;
  }).join('');
  const out = `${s.xml.slice(0, s.at)}<sheetData>${body}</sheetData>${s.xml.slice(s.at + s.length)}`;
  return out.replace(/<dimension\b[^>]*\/>/, `<dimension ref="A1:${colName(maxCol)}${maxRow}"/>`);
}

function cellFor(value, digitsOf) {
  if (value === null || value === undefined || value === '') return { t: null, inner: '' };
  if (typeof value === 'string') return { t: 'inlineStr', inner: `<is><t xml:space="preserve">${esc(xmlSafe(value).slice(0, 32767))}</t></is>` };
  if (typeof value === 'number' && Number.isFinite(value)) return { t: null, inner: `<v>${value}</v>` };
  if (typeof value === 'object' && 'money' in value) return { t: null, inner: `<v>${minorToDecimal(value.money, value.digits ?? digitsOf(value.currency))}</v>` };
  if (typeof value === 'object' && 'date' in value) return { t: null, inner: `<v>${serial(value.date)}</v>` };
  if (typeof value === 'object' && 'number' in value && Number.isFinite(+value.number)) return { t: null, inner: `<v>${+value.number}</v>` };
  throw fail('bad_value', 'a value that cannot be written');
}

// The formula of the first data row of a column: its text and, for an array formula, that it is one.
function formulaOf(cell) {
  const m = cell && /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(cell.inner); if (!m || !m[2]) return null;
  const a = attrs(m[1]); return { text: un(m[2]), array: a.t === 'array' };
}

function fillTable(sheet, table, data, digitsOf) {
  const name = table.name, where = `the table ${name} on the sheet ${table.sheet}`;
  if (table.header !== 1) throw fail('no_header', `${where} needs a heading row.`);
  const first = table.r1 + 1, oldLast = table.r2 - table.totals, count = Math.max(1, data.rows.length), last = first + count - 1, end = last + table.totals;
  if (data.rows.length > LIMITS.maxRows) throw fail('too_big', 'There are too many rows to put in a template.');
  const room = () => fail('no_room', `There is something under ${where}, so it cannot grow to ${count} rows. Leave the space under it empty, or move it to its own sheet.`);
  for (let r = table.r2 + 1; r <= end; r++) for (let c = table.c1; c <= table.c2; c++) if (hasContent(sheet.rows.get(r)?.cells.get(c))) throw room();
  for (const m of sheet.xml.matchAll(/<mergeCell\b([^>]*?)\/?>/g)) { const b = range(attrs(m[1]).ref); if (b.r2 > table.r2 && b.r1 <= end && b.c2 >= table.c1 && b.c1 <= table.c2) throw room(); }
  const model = sheet.rows.get(first), totalsRow = table.totals ? sheet.rows.get(table.r2) : null;
  const columns = table.columns.map((col, i) => {
    const c = table.c1 + i, cell = model?.cells.get(c), field = data.columns.findIndex((f) => same(f, col.name)), own = field >= 0 ? null : formulaOf(cell) || (col.formula ? { text: un(col.formula), array: false } : null);
    return { c, field, style: cell?.attrs.s, formula: own, total: totalsRow?.cells.get(c) };
  });
  if (!columns.some((c) => c.field >= 0)) throw fail('no_columns', `No column of ${where} has a heading this app can fill. It can fill: ${data.columns.join(', ')}.`);
  const modelAttrs = model ? { ...model.attrs } : {};
  for (let r = first; r <= table.r2; r++) { const row = sheet.rows.get(r); if (row) for (const col of columns) row.cells.delete(col.c); }
  const rowAt = (r, a = {}) => { if (!sheet.rows.has(r)) sheet.rows.set(r, { attrs: { ...a }, cells: new Map() }); return sheet.rows.get(r); };
  for (let i = 0; i < count; i++) {
    const r = first + i, row = rowAt(r, modelAttrs), values = data.rows[i];
    for (const col of columns) {
      const a = col.style === undefined ? {} : { s: col.style }; let inner = '';
      if (col.field >= 0) { const v = cellFor(values?.[col.field], digitsOf); if (v.t) a.t = v.t; inner = v.inner; }
      else if (col.formula) { const f = esc(shiftFormula(col.formula.text, r - first)); inner = col.formula.array ? `<f t="array" ref="${colName(col.c)}${r}">${f}</f>` : `<f>${f}</f>`; }
      if (inner || col.style !== undefined) row.cells.set(col.c, { attrs: a, inner });
    }
  }
  if (table.totals) { const row = rowAt(end, totalsRow?.attrs); for (const col of columns) if (col.total) row.cells.set(col.c, col.total); }
  return table.xml.replace(/(<table\b[^>]*?\sref=")[^"]*(")/, `$1${refOf(table.c1, table.r1, table.c2, end)}$2`).replace(/(<autoFilter\b[^>]*?\sref=")[^"]*(")/, `$1${refOf(table.c1, table.r1, table.c2, last)}$2`);
}

// A chart keeps plain cell ranges, not the table's name: one that ran over the table's rows is stretched to the new ones.
function stretchChart(xml, grown) {
  return xml.replace(/<((?:\w+:)?f)>([^<]*)<\/\1>/g, (m, tag, text) => {
    const at = /^(?:'((?:[^']|'')+)'|([^'!,()]+))!\$([A-Z]{1,3})\$(\d+):\$([A-Z]{1,3})\$(\d+)$/.exec(un(text)); if (!at) return m;
    const sheet = (at[1] ?? at[2]).replace(/''/g, "'"), c1 = colIndex(at[3]), c2 = colIndex(at[5]), r1 = +at[4], r2 = +at[6];
    const g = grown.find((t) => t.sheet === sheet && c1 >= t.c1 && c2 <= t.c2 && (r1 === t.first || r1 === t.r1) && (r2 === t.oldLast || r2 === t.r2)); if (!g) return m;
    const to = r2 === g.oldLast ? g.last : g.end;
    return `<${tag}>${text.slice(0, text.lastIndexOf('$') + 1)}${to}</${tag}>`;
  }).replace(/<((?:\w+:)?(?:num|str)Cache)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1>)/g, '');
}

// No stored result is kept, so nothing shown can be older than the figures.
const dropResults = (xml) => xml.replace(/<c\b([^>]*?)(?<!\/)>([\s\S]*?)<\/c>/g, (m, a, inner) => (/<f\b/.test(inner) ? `<c${a.replace(/\st="(?:str|b|e|n|s)"/, '')}>${inner.replace(/<v\b[^>]*?(?:\/>|>[\s\S]*?<\/v>)/g, '')}</c>` : m));

// data: { TableName: { columns: ['Date', ...], rows: [[value, ...]] } }. A value is text, a number, null, { money, digits }, { date }, { number }.
// -> { bytes, filled: [{ table, rows }], left: [names of their tables that are not ours] }
function fillTemplate(input, data, { digitsOf = (c) => { throw fail('bad_value', `give digits for ${c}`); } } = {}) {
  const { files, tables } = open(input), names = Object.keys(data), sheets = new Map(), filled = [], left = [], done = new Set(), grown = [];
  for (const table of tables) {
    const key = names.find((n) => same(n, table.name)); if (!key) { left.push(table.name); continue; }
    if (!sheets.has(table.sheetPath)) sheets.set(table.sheetPath, parseSheet(files.get(table.sheetPath).toString('utf8')));
    files.set(table.path, Buffer.from(fillTable(sheets.get(table.sheetPath), table, data[key], digitsOf), 'utf8'));
    filled.push({ table: key, rows: data[key].rows.length }); done.add(key);
    const last = table.r1 + table.header + Math.max(1, data[key].rows.length) - 1;
    grown.push({ sheet: table.sheet, c1: table.c1, c2: table.c2, r1: table.r1, first: table.r1 + 1, oldLast: table.r2 - table.totals, r2: table.r2, last, end: last + table.totals });
  }
  if (!done.size) throw fail('no_tables', `No table in that workbook is named ${names.join(', ')}. In Excel, choose a table and set its name under Table Design.`);
  for (const [path, sheet] of sheets) files.set(path, Buffer.from(sheetText(sheet), 'utf8'));
  const edit = (path, fn) => { if (files.has(path)) files.set(path, Buffer.from(fn(files.get(path).toString('utf8')), 'utf8')); };
  for (const path of [...files.keys()]) {
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(path)) edit(path, dropResults);
    else if (/^xl\/charts\/chart[^/]*\.xml$/.test(path)) edit(path, (x) => stretchChart(x, grown));
    else if (/^xl\/pivotCache\/pivotCacheDefinition[^/]*\.xml$/.test(path)) edit(path, (x) => x.replace(/\srefreshOnLoad="[^"]*"/, '').replace(/<pivotCacheDefinition\b/, '<pivotCacheDefinition refreshOnLoad="1"'));
  }
  // the order of calculation they had no longer holds; Excel makes it again
  files.delete('xl/calcChain.xml');
  edit('xl/_rels/workbook.xml.rels', (x) => x.replace(/<Relationship\b[^>]*calcChain[^>]*\/>/g, ''));
  edit('[Content_Types].xml', (x) => x.replace(/<Override\b[^>]*calcChain[^>]*\/>/g, ''));
  edit('xl/workbook.xml', (x) => (/<calcPr\b/.test(x) ? x.replace(/<calcPr\b([^>]*?)\s*(\/?)>/, (m, a, end) => `<calcPr${a.replace(/\sfullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${end}>`) : x.replace(/<\/definedNames>|<\/sheets>(?![\s\S]*<\/definedNames>)/, (m) => `${m}<calcPr fullCalcOnLoad="1"/>`)));
  return { bytes: zip([...files].map(([name, bytes]) => ({ name, data: bytes }))), filled, left };
}

module.exports = { LIMITS, TemplateError, readTemplate, fillTemplate, shiftFormula };
