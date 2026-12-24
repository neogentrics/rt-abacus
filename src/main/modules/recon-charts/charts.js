'use strict';
// Recon Charts, the drawing half: bar charts, line charts and a balance projection, as SVG text. No DOM, no packages, no network.
// The app puts the string in the page (or saves it as a picture).
//
// The rules:
//  - Money stays whole numbers (BigInt, the smallest unit) until the last step. Axis steps are chosen in whole units of the currency
//    (1, 2 or 5 times a power of ten), so a tick label is exact. Only the pixel positions are floating point.
//  - Every chart is a picture AND data: it carries a title and a description for a screen reader, and `chartTable` gives the same
//    numbers as rows for a real table beside it. Colour is never the only signal: lines differ in dash and marker, and bars can be
//    hatched.
//  - Colours come from CSS variables with a fallback (`var(--rt-chart-1, #8b7bff)`), so the app's theme decides, and a saved picture
//    still looks right. Pass `theme` to fix them.
//  - Text from the books is escaped and cut short; an empty chart says so instead of drawing nothing; limits stop a runaway.
//  - The same input gives the same SVG.

class ChartError extends Error { constructor(code, message) { super(message || code); this.name = 'ChartError'; this.code = code; } }
const fail = (code, message) => new ChartError(code, message);
const LIMITS = Object.freeze({ maxSeries: 12, maxCategories: 500, maxPoints: 50000, drawPoints: 1500, maxText: 120 });

const DEFAULT_THEME = Object.freeze({ bg: 'transparent', fg: '#e8e6fa', muted: '#a9a3d6', grid: '#3a3470', zero: '#a9a3d6', negative: '#ff6b6b', today: '#ffd978', series: ['#8b7bff', '#ffb347', '#4fd8ff', '#ff6ab0', '#7fdc9d', '#ffe08a', '#c9a45c', '#d9896a', '#9ad0ff', '#b4a8ff', '#ff9f80', '#89e0c8'] });
const DASHES = ['', '10 5', '2 5', '10 4 2 4', '16 6', '4 4'], MARKERS = ['circle', 'square', 'triangle', 'diamond', 'cross', 'ring'];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clean = (s, max = LIMITS.maxText) => { let t = String(s ?? '').normalize('NFC').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u0080-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').replace(/\s+/g, ' ').trim(); if (t.length > max) t = t.slice(0, max - 1).trimEnd() + '\u2026'; return t; };
const num = (n) => (Math.round(n * 100) / 100).toString();
const colorOf = (theme, i) => `var(--rt-chart-${(i % 12) + 1}, ${theme.series[i % theme.series.length]})`;
const fgVar = (theme, key) => `var(--rt-chart-${key}, ${theme[key]})`;

// ---------- axes ----------
// A "nice" step for the range, as whole units: 1, 2 or 5 times a power of ten, never below `minStep` (one unit of the currency's digits).
function niceStep(range, target = 5, minStep = 1n) {
  if (range <= 0n) return minStep; const raw = range / BigInt(target) || 1n; let p = 1n; while (p * 10n <= raw) p *= 10n;
  const step = [1n, 2n, 5n, 10n].map((m) => m * p).find((c) => c >= raw) ?? 10n * p; return step < minStep ? minStep : step;
}
// -> { min, max, step, ticks } covering [lo, hi] (and zero when `includeZero`), all BigInt.
function axis(lo, hi, { includeZero = true, target = 5, unit = 1n } = {}) {
  if (includeZero) { if (lo > 0n) lo = 0n; if (hi < 0n) hi = 0n; } if (hi === lo) { hi = lo + unit * 10n; if (!includeZero) lo -= unit * 10n; }
  const step = niceStep(hi - lo, target, unit), fl = (v) => { const q = v / step; return (v < 0n && v % step !== 0n ? q - 1n : q) * step; }, ce = (v) => { const q = v / step; return (v > 0n && v % step !== 0n ? q + 1n : q) * step; };
  const min = fl(lo), max = ce(hi), ticks = []; for (let t = min; t <= max; t += step) ticks.push(t); return { min, max, step, ticks };
}
function formatter({ money, currency, locale = 'en-US' }) {
  if (!currency) return { digits: 0, unit: 1n, tick: (v, step) => new Intl.NumberFormat(locale).format(Number(v)), full: (v) => new Intl.NumberFormat(locale).format(Number(v)) };
  const digits = money.digits(currency), unit = 10n ** BigInt(digits), dec = (step) => (step % unit === 0n ? 0 : digits);
  const make = (d) => new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: d, maximumFractionDigits: d });
  return { digits, unit, tick: (v, step) => make(dec(step)).format(money.toMajorString(v, currency)), full: (v) => money.format(v, currency, locale) };
}
const big = (v) => { if (typeof v === 'bigint') return v; if (Number.isInteger(v)) return BigInt(v); throw fail('bad_data', 'values are BigInt whole numbers (or whole numbers)'); };
const n2day = (n) => new Date(n * 86400000).toISOString().slice(0, 10);
const day2n = (d) => { const t = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(d + 'T00:00:00Z') : NaN; const n = Math.round(t / 86400000); if (Number.isNaN(n) || n2day(n) !== d) throw fail('bad_data', `not a day: ${String(d).slice(0, 20)}`); return n; };

// ---------- the frame ----------
function frame({ title, desc, width = 800, height = 450, theme, idPrefix = 'rtc', body, legend, left = 84, bottom = 78 }) {
  const t = clean(title, 100) || 'Chart', d = clean(desc, 600);
  return { open: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-labelledby="${idPrefix}-t ${idPrefix}-d" font-family="system-ui,'Segoe UI',sans-serif" font-size="13">`
    + `<title id="${idPrefix}-t">${esc(t)}</title><desc id="${idPrefix}-d">${esc(d)}</desc>${theme.bg !== 'transparent' ? `<rect width="${width}" height="${height}" fill="${theme.bg}"/>` : ''}`, close: '</svg>',
    plot: { x0: left, x1: width - 24, y0: 40, y1: height - bottom }, title: `<text x="${left}" y="24" fill="${fgVar(theme, 'fg')}" font-size="16" font-weight="600">${esc(t)}</text>` };
}
function legendXml(series, theme, width, y, marks) {
  let x = 84, out = ''; series.forEach((s, i) => { const label = clean(s.name, 28), w = 44 + label.length * 7.2; if (x + w > width - 10) return; const c = colorOf(theme, i);
    out += marks === 'line' ? `<line x1="${x}" y1="${y}" x2="${x + 24}" y2="${y}" stroke="${c}" stroke-width="3" stroke-dasharray="${DASHES[i % DASHES.length]}"/>${marker(MARKERS[i % MARKERS.length], x + 12, y, c, 4.5)}` : `<rect x="${x}" y="${y - 7}" width="18" height="14" rx="2" fill="${i ? `url(#rtc-hatch-${i % 3})` : c}" stroke="${c}"/>`;
    out += `<text x="${x + 28}" y="${y + 4}" fill="${fgVar(theme, 'fg')}">${esc(label)}</text>`; x += w; }); return out;
}
function marker(kind, x, y, c, r = 4) {
  if (kind === 'square') return `<rect x="${num(x - r)}" y="${num(y - r)}" width="${num(2 * r)}" height="${num(2 * r)}" fill="${c}"/>`;
  if (kind === 'triangle') return `<path d="M${num(x)} ${num(y - r - 1)}L${num(x + r + 1)} ${num(y + r)}L${num(x - r - 1)} ${num(y + r)}Z" fill="${c}"/>`;
  if (kind === 'diamond') return `<path d="M${num(x)} ${num(y - r - 1)}L${num(x + r + 1)} ${num(y)}L${num(x)} ${num(y + r + 1)}L${num(x - r - 1)} ${num(y)}Z" fill="${c}"/>`;
  if (kind === 'cross') return `<path d="M${num(x - r)} ${num(y - r)}L${num(x + r)} ${num(y + r)}M${num(x + r)} ${num(y - r)}L${num(x - r)} ${num(y + r)}" stroke="${c}" stroke-width="2.5" fill="none"/>`;
  if (kind === 'ring') return `<path d="M${num(x - r)} ${num(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0" fill="none" stroke="${c}" stroke-width="2"/>`;
  return `<path d="M${num(x - r)} ${num(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z" fill="${c}"/>`;
}
const defs = (theme) => `<defs>${[0, 1, 2].map((k) => `<pattern id="rtc-hatch-${k}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(${[45, -45, 0][k]})"><rect width="7" height="7" fill="${colorOf(theme, k)}" fill-opacity="0.35"/><line x1="0" y1="0" x2="0" y2="7" stroke="${colorOf(theme, k)}" stroke-width="3"/></pattern>`).join('')}</defs>`;
function yAxisXml(ax, fmt, P, theme, yOf) {
  return ax.ticks.map((t) => { const y = yOf(t); return `<line x1="${P.x0}" y1="${num(y)}" x2="${P.x1}" y2="${num(y)}" stroke="${t === 0n ? fgVar(theme, 'zero') : fgVar(theme, 'grid')}" stroke-width="${t === 0n ? 1.6 : 1}"/><text x="${P.x0 - 8}" y="${num(y + 4)}" text-anchor="end" fill="${fgVar(theme, 'muted')}">${esc(fmt.tick(t, ax.step))}</text>`; }).join('');
}
const prepare = (o) => { const theme = { ...DEFAULT_THEME, ...(o.theme || {}) }; if (!o.money && o.currency) throw fail('bad_input', 'give recon-money as `money` when a currency is given'); return { theme, fmt: formatter(o) }; };
const emptyChart = (o, theme, message) => { const f = frame({ ...o, theme, desc: o.desc || message }); return `${f.open}${f.title}<text x="${(f.plot.x0 + f.plot.x1) / 2}" y="${(f.plot.y0 + f.plot.y1) / 2}" text-anchor="middle" fill="${fgVar(theme, 'muted')}" font-size="15">${esc(message)}</text>${f.close}`; };

// ---------- bar chart ----------
// { title, desc, categories: ['Jan', ...], series: [{ name, values: [BigInt] }], currency, money, stacked, hatch, valueLabels }
function barChart(o) {
  const { theme, fmt } = prepare(o), cats = (o.categories || []).map((c) => clean(c, 40)), series = o.series || [];
  if (series.length > LIMITS.maxSeries || cats.length > LIMITS.maxCategories) throw fail('too_big', 'too many series or categories');
  for (const s of series) if (!Array.isArray(s.values) || s.values.length !== cats.length) throw fail('bad_data', `series "${clean(s.name, 30)}" must have one value per category`);
  if (!cats.length || !series.length) return emptyChart(o, theme, 'No data to show.');
  const vals = series.map((s) => s.values.map(big)), stacked = !!o.stacked && series.length > 1;
  let lo = 0n, hi = 0n; for (let c = 0; c < cats.length; c++) { if (stacked) { let pos = 0n, neg = 0n; for (const v of vals) { if (v[c] >= 0n) pos += v[c]; else neg += v[c]; } hi = pos > hi ? pos : hi; lo = neg < lo ? neg : lo; } else for (const v of vals) { if (v[c] > hi) hi = v[c]; if (v[c] < lo) lo = v[c]; } }
  const ax = axis(lo, hi, { unit: fmt.unit }), f = frame({ ...o, theme, desc: o.desc || `Bar chart of ${series.map((s) => clean(s.name, 30)).join(', ')} for ${cats.length} categories.` }), P = f.plot, span = Number(ax.max - ax.min) || 1, yOf = (v) => P.y1 - (Number(v - ax.min) / span) * (P.y1 - P.y0);
  const slot = (P.x1 - P.x0) / cats.length, group = Math.min(slot * 0.8, 90), bw = stacked ? group : group / series.length, zero = yOf(0n);
  let bars = '', labels = '';
  for (let c = 0; c < cats.length; c++) {
    const cx = P.x0 + slot * (c + 0.5); let pos = 0n, neg = 0n;
    series.forEach((s, i) => {
      const v = vals[i][c]; if (v === 0n) return; let y0, y1, x = cx - group / 2 + (stacked ? 0 : bw * i);
      if (stacked) { const base = v >= 0n ? pos : neg; y0 = yOf(base); y1 = yOf(base + v); if (v >= 0n) pos += v; else neg += v; } else { y0 = zero; y1 = yOf(v); }
      const top = Math.min(y0, y1), h = Math.abs(y1 - y0); const fill = o.hatch && i ? `url(#rtc-hatch-${i % 3})` : colorOf(theme, i);
      bars += `<rect x="${num(x + 1)}" y="${num(top)}" width="${num(Math.max(1, bw - 2))}" height="${num(Math.max(1, h))}" fill="${fill}" stroke="${colorOf(theme, i)}" stroke-width="1"><title>${esc(`${cats[c]}, ${clean(s.name, 30)}: ${fmt.full(v)}`)}</title></rect>`;
      if (o.valueLabels && cats.length * series.length <= 24) labels += `<text x="${num(x + bw / 2)}" y="${num(v >= 0n ? top - 4 : top + h + 13)}" text-anchor="middle" fill="${fgVar(theme, 'fg')}" font-size="11">${esc(fmt.full(v))}</text>`;
    });
  }
  const rot = cats.length > 8 || cats.some((c) => c.length > 9), xl = cats.map((c, i) => { const x = P.x0 + slot * (i + 0.5), y = P.y1 + 18; return rot ? `<text transform="translate(${num(x)} ${y}) rotate(-35)" text-anchor="end" fill="${fgVar(theme, 'muted')}" font-size="12">${esc(c)}</text>` : `<text x="${num(x)}" y="${y}" text-anchor="middle" fill="${fgVar(theme, 'muted')}">${esc(c)}</text>`; }).join('');
  return `${f.open}${defs(theme)}${f.title}${yAxisXml(ax, fmt, P, theme, yOf)}${bars}${labels}${xl}${series.length > 1 || o.legend ? legendXml(series, theme, o.width ?? 800, (o.height ?? 450) - 14, 'bar') : ''}${f.close}`;
}

// ---------- line chart ----------
// x as days ('YYYY-MM-DD'): series: [{ name, points: [['2026-01-01', BigInt], ...] }]; or x as categories: { categories, series: [{ name, values }] }.
function downsample(points, max) { // keep the first, the last and each bucket's lowest and highest, so a spike is never lost
  if (points.length <= max) return points; const out = [points[0]], size = (points.length - 2) / ((max - 2) / 2);
  for (let i = 0; i < (max - 2) / 2; i++) { const a = 1 + Math.floor(i * size), b = Math.min(points.length - 1, 1 + Math.floor((i + 1) * size)); let lo = a, hi = a; for (let k = a; k < b; k++) { if (points[k][1] < points[lo][1]) lo = k; if (points[k][1] > points[hi][1]) hi = k; } const pair = lo < hi ? [lo, hi] : [hi, lo]; out.push(points[pair[0]]); if (pair[1] !== pair[0]) out.push(points[pair[1]]); }
  out.push(points[points.length - 1]); return out;
}
function lineChartCore(o, { step = false, zeroShade = false, today = null, annotate = null } = {}) {
  const { theme, fmt } = prepare(o), series = o.series || []; if (series.length > LIMITS.maxSeries) throw fail('too_big', 'too many series');
  const dated = !o.categories; let series2;
  if (dated) { series2 = series.map((s) => { if (!Array.isArray(s.points)) throw fail('bad_data', 'a series needs points'); if (s.points.length > LIMITS.maxPoints) throw fail('too_big', 'too many points'); return { ...s, pts: s.points.map(([d, v]) => [day2n(d), big(v)]).sort((a, b) => a[0] - b[0]) }; }); }
  else { const cats = o.categories.map((c) => clean(c, 30)); if (cats.length > LIMITS.maxCategories) throw fail('too_big', 'too many categories'); series2 = series.map((s) => { if (!Array.isArray(s.values) || s.values.length !== cats.length) throw fail('bad_data', 'one value per category'); return { ...s, pts: s.values.map((v, i) => [i, big(v)]) }; }); }
  const all = series2.flatMap((s) => s.pts); if (!all.length) return emptyChart(o, theme, 'No data to show.');
  let xmin = all[0][0], xmax = xmin, lo = all[0][1], hi = lo; for (const p of all) { if (p[0] < xmin) xmin = p[0]; if (p[0] > xmax) xmax = p[0]; if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]; } // loops, not Math.min(...), which fails on very long lists
  if (xmin === xmax) xmax = xmin + 1;
  const ax = axis(lo, hi, { includeZero: o.includeZero !== false, unit: fmt.unit }), f = frame({ ...o, theme, desc: o.desc || `Line chart of ${series.map((s) => clean(s.name, 30)).join(', ')}.` }), P = f.plot;
  const span = Number(ax.max - ax.min) || 1, yOf = (v) => P.y1 - (Number(v - ax.min) / span) * (P.y1 - P.y0), xOf = (x) => P.x0 + ((x - xmin) / (xmax - xmin)) * (P.x1 - P.x0);
  let paths = '', marks = '', shade = '';
  series2.forEach((s, i) => {
    const pts = downsample(s.pts, LIMITS.drawPoints), c = colorOf(theme, i); let d = '';
    pts.forEach((p, k) => { const x = xOf(p[0]), y = yOf(p[1]); d += k === 0 ? `M${num(x)} ${num(y)}` : step ? `H${num(x)}V${num(y)}` : `L${num(x)} ${num(y)}`; });
    paths += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2.5" stroke-linejoin="round" stroke-dasharray="${DASHES[i % DASHES.length]}"><title>${esc(clean(s.name, 40))}</title></path>`;
    if (pts.length <= 40) for (const p of pts) marks += marker(MARKERS[i % MARKERS.length], xOf(p[0]), yOf(p[1]), c, 3.8);
    if (zeroShade && i === 0 && lo < 0n) { const z = yOf(0n); let dd = `M${num(xOf(pts[0][0]))} ${num(z)}`; pts.forEach((p) => { dd += `H${num(xOf(p[0]))}V${num(Math.max(z, yOf(p[1])))}`; }); dd += `H${num(P.x1)}V${num(z)}Z`; shade = `<path d="${dd}" fill="${fgVar(theme, 'negative')}" fill-opacity="0.22"/>`; }
  });
  let xl = '';
  if (dated) { const first = new Date(xmin * 86400000), months = []; let y = first.getUTCFullYear(), m = first.getUTCMonth() + (first.getUTCDate() > 1 ? 1 : 0); for (;;) { const t = Date.UTC(y + Math.floor(m / 12), m % 12, 1) / 86400000; if (t > xmax) break; months.push(t); m++; if (months.length > 600) break; }
    const every = Math.max(1, Math.ceil(months.length / 8)); months.forEach((t, k) => { if (k % every) return; const x = xOf(t), dt = new Date(t * 86400000); xl += `<line x1="${num(x)}" y1="${P.y1}" x2="${num(x)}" y2="${P.y1 + 5}" stroke="${fgVar(theme, 'muted')}"/><text x="${num(x)}" y="${P.y1 + 20}" text-anchor="middle" fill="${fgVar(theme, 'muted')}">${dt.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })}${dt.getUTCMonth() === 0 || k === 0 ? ` ${dt.getUTCFullYear()}` : ''}</text>`; }); }
  else o.categories.forEach((c, i) => { const x = xOf(i); xl += `<text x="${num(x)}" y="${P.y1 + 20}" text-anchor="middle" fill="${fgVar(theme, 'muted')}">${esc(clean(c, 12))}</text>`; });
  let extra = ''; if (today && dated) { const tn = day2n(today); if (tn >= xmin && tn <= xmax) extra += `<line x1="${num(xOf(tn))}" y1="${P.y0}" x2="${num(xOf(tn))}" y2="${P.y1}" stroke="${fgVar(theme, 'today')}" stroke-width="1.5" stroke-dasharray="3 4"/><text x="${num(xOf(tn) + 5)}" y="${P.y0 + 12}" fill="${fgVar(theme, 'today')}" font-size="12">Today</text>`; }
  // the label of a point in the right half is written to its left, so it is never cut off at the edge
  if (annotate) { const x = xOf(day2n(annotate.date)), y = yOf(annotate.value), left = x > (P.x0 + P.x1) / 2; extra += `${marker('ring', x, y, fgVar(theme, 'negative'), 6)}<text x="${num(left ? x - 10 : x + 10)}" y="${num(y + (annotate.value < 0n ? -10 : 20))}" text-anchor="${left ? 'end' : 'start'}" fill="${fgVar(theme, 'fg')}" font-size="12">${esc(annotate.label)}</text>`; }
  return `${f.open}${defs(theme)}${f.title}${yAxisXml(ax, fmt, P, theme, yOf)}${shade}${paths}${marks}${xl}${extra}${series.length > 1 ? legendXml(series, theme, o.width ?? 800, (o.height ?? 450) - 14, 'line') : ''}${f.close}`;
}
const lineChart = (o) => lineChartCore(o);

// ---------- the balance projection ----------
// { title, currency, money, projection: result of projectBalance, scenario?: another result (shown dashed), today: 'YYYY-MM-DD', baseName, scenarioName,
//   formatDate?: (day) => text, how the app writes a date; left out, a date is written as 'YYYY-MM-DD' }
const sayDay = (o) => (typeof o.formatDate === 'function' ? o.formatDate : (d) => d);
function projectionChart(o) {
  const p = o.projection; if (!p || !p.points) throw fail('bad_input', 'give a projection from projectBalance');
  const { fmt } = prepare(o), say = sayDay(o), series = [{ name: o.baseName || 'Planned balance', points: p.points.map((x) => [x.date, x.balance]) }];
  if (o.scenario) series.push({ name: o.scenarioName || 'What if', points: o.scenario.points.map((x) => [x.date, x.balance]) });
  const note = p.firstBelow ? `Falls below zero on ${say(p.firstBelow.date)}.` : 'Stays at or above zero.';
  const annotate = p.lowest.balance < 0n || o.markLowest ? { date: p.lowest.date, value: p.lowest.balance, label: `Lowest: ${fmt.full(p.lowest.balance)} on ${say(p.lowest.date)}` } : null;
  return lineChartCore({ ...o, series, desc: o.desc || `Projected balance from ${say(p.points[0].date)} to ${say(p.points[p.points.length - 1].date)}. Ends at ${fmt.full(p.endBalance)}. ${note}` }, { step: true, zeroShade: true, today: o.today, annotate });
}

// The same numbers as rows, for a table beside (or instead of) the picture.
function chartTable(o) {
  const { fmt } = prepare(o);
  if (o.categories) return { columns: ['', ...(o.series || []).map((s) => clean(s.name, 40))], rows: o.categories.map((c, i) => [clean(c, 40), ...(o.series || []).map((s) => fmt.full(big(s.values[i])))]) };
  if (o.projection) return { columns: ['Date', 'Balance'], rows: o.projection.points.map((x) => [sayDay(o)(x.date), fmt.full(x.balance)]) };
  const days = [...new Set((o.series || []).flatMap((s) => s.points.map((p) => p[0])))].sort();
  return { columns: ['Date', ...(o.series || []).map((s) => clean(s.name, 40))], rows: days.map((d) => [sayDay(o)(d), ...(o.series || []).map((s) => { const p = s.points.find((x) => x[0] === d); return p ? fmt.full(big(p[1])) : ''; })]) };
}

module.exports = { LIMITS, DEFAULT_THEME, ChartError, niceStep, axis, downsample, barChart, lineChart, projectionChart, chartTable };
