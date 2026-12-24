// The Graphs view: where the money went, and where the balance is heading. The app's main process draws each chart as SVG; this puts it in
// the page with the same numbers as a table, and can save it as a picture.
import { h, clear, call, announce } from './dom.js';
import { state } from './state.js';

const lg = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
const KINDS = [['projection', 'Balance ahead'], ['category', 'Spending by category'], ['month', 'Money in and out'], ['account', 'Account balances'], ['job', 'Pay by job']];
const select = (id, pairs, value, fn) => { const s = h('select', { id, on: { change: (e) => fn(e.target.value) } }, ...pairs.map(([v, l]) => h('option', { value: v, text: l }))); s.value = value; return s; };
// field() in dom.js gives the control its own id; these keep theirs
const labelled = (label, control) => h('div', { class: 'field' }, h('label', { for: control.id, text: label }), control);
// The drawing's own title would pop up over it as a tooltip and hide part of it, so on screen the same words are its aria-label.
// (A saved picture keeps the title.)
const svgNode = (text) => {
  const svg = document.importNode(new DOMParser().parseFromString(text, 'image/svg+xml').documentElement, true), title = svg.querySelector(':scope > title'), desc = svg.querySelector(':scope > desc');
  if (title) { svg.setAttribute('aria-label', title.textContent); if (desc) svg.setAttribute('aria-describedby', desc.id); svg.removeAttribute('aria-labelledby'); title.remove(); }
  return svg;
};

// The chart as a PNG, twice the size it was drawn, on its own white page.
async function toPng(svg) {
  const image = new Image(); image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; await image.decode();
  const canvas = h('canvas', {}); canvas.width = image.naturalWidth * 2; canvas.height = image.naturalHeight * 2;
  const g = canvas.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png').split(',')[1];
}

export async function graphsView(host) {
  const ui = state.ui; ui.graph ??= 'projection'; ui.graphMonths ??= 6; ui.graphAccount ??= ''; ui.whatIf ??= { ledgerId: null, jobs: {}, bill: null };
  if (ui.whatIf.ledgerId !== lg().id) { Object.assign(ui.whatIf, { ledgerId: lg().id, jobs: {}, bill: null, draft: null }); ui.graphAccount = ''; }
  const projecting = ui.graph === 'projection', again = async (focus) => { await graphsView(host); if (focus) document.getElementById(focus)?.focus(); };
  const accounts = state.books.accounts.filter((a) => a.ledgerId === lg().id && !a.closedOn);
  if (ui.graphAccount && !accounts.some((a) => a.id === ui.graphAccount)) ui.graphAccount = '';
  const args = (paper) => {
    const base = { ledgerId: lg().id, months: ui.graphMonths, ...(paper ? { paper: true } : {}) };
    if (!projecting) return { ...base, kind: ui.graph };
    const jobs = Object.entries(ui.whatIf.jobs).filter(([, j]) => j.drop || j.rateText).map(([id, j]) => ({ id, ...(j.drop ? { drop: true } : { rateText: j.rateText }) }));
    return { ...base, ...(ui.graphAccount ? { accountId: ui.graphAccount } : {}), ...(jobs.length || ui.whatIf.bill ? { whatIf: { jobs, ...(ui.whatIf.bill ? { bill: ui.whatIf.bill } : {}) } } : {}) };
  };
  const command = projecting ? 'graphs.projection' : 'graphs.view';
  let v, problem = '';
  try { v = await call(command, args()); } catch (e) { problem = e.message; v = { svg: '', table: { columns: [], rows: [] }, notes: [], summary: '' }; }
  const jobs = projecting ? (await call('jobs.view', { ledgerId: lg().id })).jobs.filter((j) => !j.endedOn) : [];
  if (!host.isConnected) return;
  const focused = host.contains(document.activeElement) ? document.activeElement.id : ''; // new exchange rates redraw the view under the person

  const span = (projecting ? [[3, 'Next 3 months'], [6, 'Next 6 months'], [12, 'Next 12 months'], [24, 'Next 2 years']] : [[1, 'This month'], [3, 'Last 3 months'], [6, 'Last 6 months'], [12, 'Last 12 months'], [24, 'Last 2 years']]).map(([n, l]) => [String(n), l]);
  if (!span.some(([n]) => n === String(ui.graphMonths))) ui.graphMonths = 6;
  const head = h('div', { class: 'list-head' }, h('h2', { class: 'list-title', text: 'Graphs' }),
    labelled('Chart', select('graph-kind', KINDS, ui.graph, (x) => { ui.graph = x; again('graph-kind'); })),
    labelled('Time', select('graph-months', span, String(ui.graphMonths), (x) => { ui.graphMonths = Number(x); again('graph-months'); })),
    projecting ? labelled('Accounts', select('graph-account', [['', 'Checking, savings and cash'], ...accounts.map((a) => [a.id, a.name])], ui.graphAccount, (x) => { ui.graphAccount = x; again('graph-account'); })) : null);

  const save = h('button', { type: 'button', class: 'tb-btn small', id: 'graph-save', on: { click: async () => {
    try { const paper = await call(command, args(true)); const r = await call('graphs.savePicture', { name: KINDS.find(([k]) => k === ui.graph)[1], data: await toPng(paper.svg) }); if (r.saved) announce('Picture saved.'); }
    catch (e) { note.textContent = e.message; }
  } }, text: 'Save as picture\u2026' });
  const note = h('p', { class: 'field-error', role: 'alert' }, problem);
  const chart = v.svg ? h('div', { class: 'chart', id: 'chart' }, svgNode(v.svg)) : null;
  const numbers = v.table.rows.length ? h('details', { class: 'chart-numbers' }, h('summary', { text: 'The same numbers as a table' }), h('div', { class: 'table-wrap' }, h('table', { class: 'tx', id: 'chart-table' },
    h('thead', {}, h('tr', {}, ...v.table.columns.map((c, i) => h('th', { scope: 'col', class: i ? 'num' : '', text: c || 'Item' })))),
    h('tbody', {}, ...v.table.rows.map((r) => h('tr', {}, ...r.map((c, i) => h(i ? 'td' : 'th', { class: i ? 'num' : '', ...(i ? {} : { scope: 'row' }), text: c })))))))) : null;

  clear(host).append(head, note, v.summary ? h('p', { id: 'chart-summary', text: v.summary }) : '', chart ?? '', v.svg ? h('p', {}, save) : '', ...v.notes.map((t) => h('p', { class: 'hint', text: t })), numbers ?? '', projecting ? whatIfPanel(jobs, accounts, again) : '');
  if (focused) document.getElementById(focused)?.focus();
}

// Try a change without making it: a job's rate, a job left out, a new bill.
function whatIfPanel(jobs, accounts, again) {
  // draft: typed into the form and not yet tried. A redraw must not lose it.
  const ui = state.ui, w = ui.whatIf, bill = { ...w.bill, ...w.draft?.bill };
  const rows = jobs.map((j) => {
    const set = w.draft?.jobs[j.id] ?? w.jobs[j.id] ?? {};
    const rate = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value: set.rateText ?? '', 'aria-label': `New rate for ${j.name}`, dataset: { job: j.id, part: 'rate' }, size: '10' });
    const drop = h('input', { type: 'checkbox', checked: Boolean(set.drop), dataset: { job: j.id, part: 'drop' } });
    return h('div', { class: 'whatif-row' }, h('span', { class: 'n', text: j.name }), h('label', {}, 'New rate ', rate), h('label', { class: 'check' }, drop, ' Leave this job out'));
  });
  const input = (id, value, extra = {}) => h('input', { type: 'text', autocomplete: 'off', id, value: value ?? '', ...extra });
  const name = input('whatif-name', bill.name, { maxlength: '100' }), amount = input('whatif-amount', bill.amountText, { inputmode: 'decimal' }), first = h('input', { type: 'date', id: 'whatif-date', value: bill.firstDate ?? state.books.today });
  const repeat = select('whatif-repeat', [['once', 'Once'], ['weekly', 'Every week'], ['fortnightly', 'Every two weeks'], ['monthly', 'Every month'], ['quarterly', 'Every three months'], ['yearly', 'Every year']], bill.repeat ?? 'monthly', () => {});
  const account = select('whatif-account', accounts.map((a) => [a.id, `${a.name} (${a.currency})`]), bill.accountId ?? accounts[0]?.id ?? '', () => {});
  const typedJobs = () => { const out = {}; for (const el of form.querySelectorAll('[data-job]')) { const j = (out[el.dataset.job] ??= {}); if (el.dataset.part === 'drop') j.drop = el.checked; else j.rateText = el.value.trim(); } return out; };
  const typedBill = () => ({ name: name.value, amountText: amount.value, accountId: account.value, firstDate: first.value, repeat: repeat.value });
  const keep = () => { w.draft = { jobs: typedJobs(), bill: typedBill() }; };
  const form = h('form', { id: 'whatif-form', on: { input: keep, change: keep, submit: (e) => {
    e.preventDefault(); w.jobs = typedJobs(); w.draft = null;
    w.bill = amount.value.trim() ? { ...typedBill(), name: name.value.trim() || 'New bill' } : null;
    again('whatif-show');
  } } },
    ...rows,
    h('fieldset', {}, h('legend', { text: 'Add a bill' }), h('div', { class: 'whatif-bill' }, labelled('Name', name), labelled('Amount', amount), labelled('Account', account), labelled('First date', first), labelled('Repeats', repeat))),
    h('div', { class: 'whatif-actions' }, h('button', { type: 'submit', class: 'tb-btn', id: 'whatif-show', text: 'Show what if' }),
      h('button', { type: 'button', class: 'tb-btn', id: 'whatif-clear', on: { click: () => { w.jobs = {}; w.bill = null; w.draft = null; again('whatif-show'); } }, text: 'Back to as planned' })));
  return h('details', { class: 'whatif', id: 'whatif', open: Boolean(w.bill || Object.values(w.jobs).some((j) => j.drop || j.rateText)) || Boolean(ui.whatIfOpen), on: { toggle: (e) => { ui.whatIfOpen = e.target.open; } } },
    h('summary', { text: 'What if\u2026' }), h('p', { class: 'hint', text: 'Tried on a copy. Nothing in your books changes.' }), form);
}
