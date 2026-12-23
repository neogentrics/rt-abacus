// Jobs, shifts and pay: what is coming, matching it to the deposit that arrived, and the forms. All pay figures are gross.
import { h, clear, call, field, modal, announce, confirmBox } from './dom.js';
import { money, date } from './format.js';
import { state, hooks } from './state.js';
import { categorySelect, actions } from './forms.js';

const lg = () => state.books.ledgers.find((l) => l.id === state.ui.ledgerId) || state.books.ledgers[0];
const fmt = (x, key) => money(x[key], x.currency, x.digits, state.locale);
const day = (iso) => date(iso, state.locale);
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const KIND = { hourly: 'Hourly', salary: 'Salary', gig: 'Per job done' };
const EVERY = { weekly: 'every week', fortnightly: 'every two weeks', twice: 'twice a month', monthly: 'every month' };
const hours = (minutes) => `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
const isMonthEnd = (iso) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86400000).toISOString().slice(5, 7) !== iso.slice(5, 7);
const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;

const redraw = async (said) => { await hooks.refreshBooks(); await hooks.refreshRows(); hooks.render(); if (said) announce(said); };
const tell = (title, message) => modal(title, (dlg, close) => dlg.append(h('p', { role: 'alert', text: message }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'OK' }))));
const run = async (cmd, args, said) => { try { await call(cmd, args); await redraw(said); return true; } catch (e) { await tell('That did not work', e.message); return false; } };
const small = (text, label, fn) => h('button', { type: 'button', class: 'tb-btn small', 'aria-label': label, on: { click: fn }, text });
const errorLine = () => h('p', { class: 'field-error form-error', role: 'alert', id: 'form-error' });
const textInput = (value, extra = {}) => h('input', { type: 'text', autocomplete: 'off', value: value ?? '', ...extra });
const amountInput = (value, extra = {}) => textInput(value, { inputmode: 'decimal', ...extra });
const select = (pairs, value) => { const s = h('select', {}, ...pairs.map(([v, l]) => h('option', { value: v, text: l }))); if (value !== undefined && value !== null) s.value = String(value); return s; };
const check = (label, checked, id) => { const box = h('input', { type: 'checkbox', checked, id }); const node = h('label', { class: 'check' }, box, ` ${label}`); node.box = box; return node; };

const undoPay = async (p) => { if (await confirmBox('Undo this?', 'The pay shows as expected again. A deposit this added is voided; one you had entered yourself is left as it is.', 'Undo it', 'Keep it')) await run('pay.undo', { jobId: p.jobId, on: p.on }, 'Undone.'); };

/** A pay pressed on the calendar: what can be done with it. */
export async function payItemDialog(item) {
  const v = await call('jobs.view', { ledgerId: lg().id });
  const p = [...v.due, ...v.received].find((x) => x.jobId === item.jobId && x.on === item.on); // none for a pay far ahead
  const words = item.status === 'received' ? 'Pay arrived' : item.late ? 'Pay is late' : 'Pay expected';
  let next = null;
  await modal(`${item.name}, ${day(item.date)}`, (dlg, close) => {
    const pick = (id, text, fn) => h('button', { type: 'button', class: 'tb-btn', id, on: { click: () => { next = fn; close(); } }, text });
    dlg.append(h('p', { text: `${fmt(item, 'amount')}. ${words}.` }),
      item.status === 'received' ? null : h('p', { class: 'hint', text: 'This figure comes from your shifts and the job’s settings. Change those to change it.' }),
      h('div', { class: 'dialog-actions' },
        p && p.status === 'expected' && BigInt(p.expected) > 0n ? pick('pay-arrived', 'It arrived', () => receiveDialog(p)) : null,
        p && p.status === 'received' ? pick('pay-undo', 'Undo', () => undoPay(p)) : null,
        p ? pick('pay-how', 'Details', () => detailDialog(p)) : null,
        pick('pay-open', 'Open jobs and pay', () => { state.ui.view = 'jobs'; hooks.render(); }),
        h('button', { type: 'button', class: 'big-btn', id: 'pay-item-close', on: { click: () => close() }, text: 'Close' })));
  }, { guard: false });
  if (next) await next();
}

// ---------- the job form ----------
export async function jobForm({ id } = {}) {
  const ex = id ? await call('job.get', { id }) : null, ledger = lg(), accts = state.books.accounts.filter((a) => a.ledgerId === ledger.id && !a.closedOn);
  const custom = ex && !ex.choices;
  const name = field('Name', textInput(ex?.name, { maxlength: '100', placeholder: 'Cafe' }));
  const employer = field('Paid by (optional)', textInput(ex?.employer, { maxlength: '200' }), { hint: 'The name on the deposit.' });
  const kind = field('Kind of pay', select([['hourly', 'By the hour'], ['salary', 'Salary: the same each pay'], ['gig', 'Per job done']], ex?.kind || 'hourly'));
  const rate = field('Rate', amountInput(ex?.rateText));
  const acct = field('Paid into', select([...accts.map((a) => [a.id, `${a.name} (${a.currency})`]), ['', 'Not to an account (cash)']], ex ? ex.accountId || '' : accts[0]?.id || ''));
  const cat = field('Category', categorySelect(ledger.id, { value: ex?.categoryId || '' }));
  const freq = field('How often are you paid', select([...(custom ? [['', 'As it is now']] : []), ['weekly', 'Every week'], ['fortnightly', 'Every two weeks'], ['twice', 'Twice a month'], ['monthly', 'Every month']], custom ? '' : ex?.choices.frequency || 'fortnightly'));
  const end = field('Last day of a pay period', h('input', { type: 'date', value: ex?.choices?.periodEnd || state.books.today }), { hint: 'The next day a pay period ends. The others are counted from it.' });
  const second = field('The other day of the month', select([...Array.from({ length: 31 }, (_, i) => [String(i + 1), ordinal(i + 1)]), ['last', 'last day']], ex?.choices?.secondDay || 'last'));
  const lastDay = check('Always on the last day of the month', ex?.choices?.lastDay || false);
  const lag = field('Pay arrives this many days after the period ends', h('input', { type: 'number', min: '0', max: '60', step: '1', value: String(ex?.lagDays ?? 5) }));
  const weekend = field('If pay day is a weekend or holiday', select([['before', 'It comes the working day before'], ['after', 'It comes the working day after'], ['none', 'It keeps the date']], ex?.weekend || 'before'));

  const overtime = check('Overtime is paid', ex?.overtime ?? true, 'job-overtime');
  const after = field('Overtime after this many hours a week', textInput(ex?.overtimeAfter || '40', { inputmode: 'decimal' }));
  const times = field('Overtime pays this many times the rate', textInput(ex?.overtimeMultiplier || '1.5', { inputmode: 'decimal' }));
  const weekStart = field('The work week starts on', select(WEEK.map((w, i) => [String(i), w]), ex?.weekStart ?? 1));
  const night = field('Extra per night hour (optional)', amountInput(ex?.nightExtraText));
  const nightFrom = field('Night starts', h('input', { type: 'time', value: ex?.nightFrom || '22:00' })), nightTo = field('Night ends', h('input', { type: 'time', value: ex?.nightTo || '06:00' }));
  const tips = check('There are tips', ex?.tips || false, 'job-tips');
  const tipsInPay = check('Tips are part of the pay deposit', ex?.tipsInPay ?? true);

  const takeType = field('What reaches you', select([['none', 'Not said: show pay before tax'], ['percent', 'A percent of the pay'], ['amount', 'A set amount each pay']], ex?.takeHomeType || 'none'));
  const takeText = field('Percent or amount', textInput(ex?.takeHomeText, { inputmode: 'decimal' }), { hint: 'Look at a pay stub. RT Abacus does not work out tax.' });
  const instant = check('I cash out each day worked (instant pay)', ex?.instant || false, 'job-instant');
  const feeType = field('Instant pay fee', select([['flat', 'A set amount each time'], ['percent', 'A percent']], ex?.feeType || 'flat'));
  const feeText = field('Fee', amountInput(ex?.feeText), { hint: 'Leave empty if there is none.' });

  const hourlyBox = h('div', {}, overtime, after, times, weekStart, night, nightFrom, nightTo), tipsBox = h('div', {}, tips, tipsInPay), instantBox = h('div', {}, instant, feeType, feeText);
  const sync = () => {
    const k = kind.control.value, f = freq.control.value;
    rate.querySelector('label').textContent = k === 'hourly' ? 'Rate per hour' : k === 'salary' ? 'Gross for one pay period' : 'Rate per job done';
    second.hidden = f !== 'twice'; lastDay.hidden = !(['monthly', 'twice'].includes(f) && end.control.value && isMonthEnd(end.control.value)); end.hidden = f === '';
    hourlyBox.hidden = k !== 'hourly'; after.hidden = times.hidden = !overtime.box.checked; tipsInPay.hidden = !tips.box.checked;
    takeText.hidden = takeType.control.value === 'none'; instantBox.hidden = k === 'salary'; feeType.hidden = feeText.hidden = !instant.box.checked;
  };
  for (const el of [kind.control, freq.control, end.control, overtime.box, tips.box, takeType.control, instant.box]) el.addEventListener('change', sync);
  sync();
  const err = errorLine();
  await modal(ex ? 'Edit job' : 'Add a job', (dlg, close) => {
    dlg.append(h('form', { novalidate: true, class: 'tx-form', on: { submit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const keep = freq.control.value === '';
      const args = { name: name.control.value.trim(), employer: employer.control.value.trim(), kind: kind.control.value, rateText: rate.control.value, accountId: acct.control.value || null, categoryId: cat.control.value || null,
        lagDays: Number(lag.control.value || 0), weekend: weekend.control.value, weekStart: Number(weekStart.control.value), overtime: overtime.box.checked, overtimeAfter: after.control.value, overtimeMultiplier: times.control.value, nightExtraText: night.control.value, nightFrom: nightFrom.control.value, nightTo: nightTo.control.value,
        tips: tips.box.checked, tipsInPay: tipsInPay.box.checked, takeHomeType: takeType.control.value, takeHomeText: takeText.control.value, instant: instant.box.checked, feeType: feeType.control.value, feeText: feeText.control.value };
      if (keep) args.keepPeriods = true;
      else Object.assign(args, { frequency: freq.control.value, periodEnd: end.control.value, lastDay: !lastDay.hidden && lastDay.box.checked, ...(freq.control.value === 'twice' ? { secondDay: second.control.value === 'last' ? 'last' : Number(second.control.value) } : {}) });
      try { if (ex) await call('job.edit', { id: ex.id, ...args }); else await call('job.add', { ledgerId: ledger.id, ...args }); close(true); await redraw(ex ? 'Saved.' : 'Job added.'); } catch (x) { err.textContent = x.message; }
    } } }, name, employer, kind, rate, acct, cat, freq, end, second, lastDay, lag, weekend, hourlyBox, tipsBox, takeType, takeText, instantBox, err, actions(close)));
  }, { wide: true });
}

// ---------- shifts ----------
export async function shiftForm(jobs, { id, jobId } = {}) {
  const ex = id ? await call('shift.get', { id }) : null, open = jobs.filter((j) => !j.endedOn || j.id === ex?.jobId);
  if (!open.length) { await tell('Add a job first', 'A shift belongs to a job.'); return; }
  const job = field('Job', select(open.map((j) => [j.id, j.name]), ex?.jobId || jobId || open[0].id)); job.control.disabled = Boolean(ex);
  const when = field('Date', h('input', { type: 'date', value: ex?.date || state.books.today }));
  const hrs = field('Hours', h('input', { type: 'number', min: '0', max: '24', step: '1', value: ex ? String(Math.floor(ex.minutes / 60)) : '' }));
  const mins = field('Minutes', h('input', { type: 'number', min: '0', max: '59', step: '1', value: ex ? String(ex.minutes % 60) : '' }));
  const nightHrs = field('Of which at night, hours', h('input', { type: 'number', min: '0', max: '24', step: '0.25', value: ex?.nightMinutes ? String(ex.nightMinutes / 60) : '' }));
  const gigs = field('Jobs done', h('input', { type: 'number', min: '0', max: '1000', step: '1', value: ex?.gigs ? String(ex.gigs) : '' }));
  const tips = field('Tips', amountInput(ex?.tipsText));
  const memo = field('Note (optional)', textInput(ex?.memo, { maxlength: '500' }));
  const sync = () => { const j = open.find((x) => x.id === job.control.value); hrs.hidden = mins.hidden = j.kind === 'gig'; nightHrs.hidden = j.kind !== 'hourly'; gigs.hidden = j.kind !== 'gig'; tips.hidden = !j.tips; };
  job.control.addEventListener('change', sync); sync();
  const err = errorLine();
  await modal(ex ? 'Edit shift' : 'Add a shift', (dlg, close) => {
    dlg.append(h('form', { novalidate: true, class: 'tx-form', on: { submit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const j = open.find((x) => x.id === job.control.value), n = (f) => (f.hidden ? 0 : Number(f.control.value || 0));
      const args = { date: when.control.value, minutes: Math.round(n(hrs) * 60 + n(mins)), nightMinutes: Math.round(n(nightHrs) * 60), gigs: n(gigs), tipsText: j.tips ? tips.control.value : '', memo: memo.control.value.trim() };
      try { if (ex) await call('shift.edit', { id: ex.id, ...args }); else await call('shift.add', { jobId: j.id, ...args }); close(true); await redraw(ex ? 'Saved.' : 'Shift added.'); } catch (x) { err.textContent = x.message; }
    } } }, job, when, hrs, mins, nightHrs, gigs, tips, memo, err, actions(close)));
  });
}

// ---------- a week at once: start and end times, and the night hours are worked out ----------
const toMinutes = (t) => (/^\d\d:\d\d$/.test(t) ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null);
/** Minutes worked and how many of them fall in the night window. An end at or before the start is the next day. A break comes off the total. */
export function shiftTimes(start, end, breakMinutes, nightFrom, nightTo) {
  const s = toMinutes(start), e0 = toMinutes(end); if (s === null || e0 === null) return null;
  const e = e0 <= s ? e0 + 1440 : e0, f = toMinutes(nightFrom), t0 = toMinutes(nightTo), t = t0 <= f ? t0 + 1440 : t0;
  const inNight = [-1440, 0, 1440].reduce((n, k) => n + Math.max(0, Math.min(e, t + k) - Math.max(s, f + k)), 0);
  const minutes = Math.max(0, e - s - Math.max(0, breakMinutes || 0));
  return { minutes, nightMinutes: Math.min(inNight, minutes) };
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export async function weekForm(jobs, worked = []) {
  const open = jobs.filter((j) => !j.endedOn && j.kind !== 'gig');
  if (!open.length) { await tell('Add an hourly or salary job first', 'A week of times belongs to such a job. Work paid per job is added with Add a shift.'); return; }
  const job = field('Job', select(open.map((j) => [j.id, j.name]), open[0].id));
  let info = await call('job.get', { id: job.control.value });
  const startOf = (iso) => addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() - info.weekStart + 7) % 7));
  const week = field('Week starting', h('input', { type: 'date', value: startOf(state.books.today) }));
  const rows = Array.from({ length: 7 }, () => ({ name: h('th', { scope: 'row' }), start: h('input', { type: 'time' }), end: h('input', { type: 'time' }), pause: h('input', { type: 'number', min: '0', max: '600', step: '5' }), out: h('td', { class: 'num' }) }));
  const total = h('p', { class: 'total-line', role: 'status', id: 'week-total' });
  const times = (r) => shiftTimes(r.start.value, r.end.value, Number(r.pause.value || 0), info.nightFrom, info.nightTo);
  const sum = () => { let m = 0, n = 0; rows.forEach((r) => { const x = times(r); r.out.textContent = x ? `${hours(x.minutes)}${x.nightMinutes ? `, ${hours(x.nightMinutes)} at night` : ''}` : ''; if (x) { m += x.minutes; n += x.nightMinutes; } }); total.textContent = `Week: ${hours(m)}${n ? `, of which ${hours(n)} at night (${info.nightFrom} to ${info.nightTo})` : ''}`; };
  const days = () => rows.forEach((r, i) => { const d = addDays(week.control.value || state.books.today, i), already = worked.some((s) => s.jobId === job.control.value && s.date === d);
    clear(r.name).append(`${WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]} `, h('span', { class: 'sub', text: `${day(d)}${already ? ': already has a shift' : ''}` })); r.date = d;
    r.start.setAttribute('aria-label', `Start on ${d}`); r.end.setAttribute('aria-label', `End on ${d}`); r.pause.setAttribute('aria-label', `Break minutes on ${d}`); });
  rows.forEach((r) => { for (const el of [r.start, r.end, r.pause]) el.addEventListener('input', sum); });
  week.control.addEventListener('change', days); job.control.addEventListener('change', async () => { info = await call('job.get', { id: job.control.value }); days(); sum(); });
  days(); sum();
  const err = errorLine();
  await modal('Enter a week', (dlg, close) => {
    dlg.append(h('form', { novalidate: true, on: { submit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const filled = rows.map((r) => ({ r, x: times(r), any: r.start.value || r.end.value })).filter((f) => f.any);
      if (!filled.length) { err.textContent = 'Type a start and an end time for at least one day.'; return; }
      const half = filled.find((f) => !f.x || !f.x.minutes); if (half) { err.textContent = `Give both times, longer than the break, for ${day(half.r.date)}.`; return; }
      let saved = 0;
      try { for (const f of filled) { await call('shift.add', { jobId: job.control.value, date: f.r.date, minutes: f.x.minutes, nightMinutes: f.x.nightMinutes, gigs: 0, tipsText: '', memo: '' }); f.r.start.value = f.r.end.value = f.r.pause.value = ''; saved++; } close(true); await redraw(saved === 1 ? 'Shift added.' : `${saved} shifts added.`); }
      catch (x) { err.textContent = `${saved} saved, then: ${x.message}`; sum(); }
    } } }, job, week, h('p', { class: 'hint', text: 'Leave a day empty if you do not work it. An end earlier than the start means the next morning. Tips are added with Add a shift.' }),
      h('div', { class: 'table-wrap' }, h('table', { class: 'tx week-grid', id: 'week-grid' }, h('thead', {}, h('tr', {}, ...['Day', 'Start', 'End', 'Break (minutes)', 'Worked'].map((t) => h('th', { scope: 'col', text: t })))), h('tbody', {}, ...rows.map((r) => h('tr', {}, r.name, h('td', {}, r.start), h('td', {}, r.end), h('td', {}, r.pause), r.out))))), total, err, actions(close, 'Add these shifts')));
  }, { full: true });
}

// ---------- the money arriving ----------
async function receiveDialog(p) {
  const found = (await call('pay.candidates', { jobId: p.jobId, on: p.on })).items, accts = state.books.accounts.filter((a) => a.ledgerId === lg().id && !a.closedOn);
  await modal(`Pay from ${p.name}`, (dlg, close) => {
    const err = errorLine();
    const use = async (args, said) => { err.textContent = ''; try { await call('pay.received', { jobId: p.jobId, on: p.on, ...args }); close(true); await redraw(said); } catch (e) { err.textContent = e.message; } };
    dlg.append(h('p', { text: `Expected ${fmt(p, 'expected')} around ${day(p.payDate)}.` }));
    if (found.length) dlg.append(h('h3', { text: 'Already in your transactions?' }), h('ul', { class: 'holiday-list', id: 'pay-matches' }, ...found.map((t) => h('li', {}, h('span', { text: `${day(t.date)}: ${money(t.amount, t.currency, t.digits, state.locale)} ${t.payee || '(no payee)'} (${t.accountName})` }), small('This is it', `Use the deposit of ${t.date} as this pay`, () => use({ txId: t.id }, 'Matched.'))))));
    if (!accts.length) { dlg.append(err, h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'Close' }))); return; }
    const into = field('Into', select(accts.map((a) => [a.id, `${a.name} (${a.currency})`]), p.accountId || accts[0].id)), when = field('Arrived on', h('input', { type: 'date', value: p.payDate <= state.books.today ? p.payDate : state.books.today })), amount = field(`Amount that arrived (${p.currency})`, amountInput('', { placeholder: fmt(p, 'expected') }), { hint: `Leave empty for ${fmt(p, 'expected')}.` });
    dlg.append(h('h3', { text: found.length ? 'Or add it now' : 'Add the deposit' }), h('form', { novalidate: true, on: { submit: async (e) => { e.preventDefault(); const args = { accountId: into.control.value, date: when.control.value }; if (amount.control.value.trim()) args.amountText = amount.control.value; await use(args, 'Pay added.'); } } }, into, when, amount, err, actions(close, 'Add the deposit')));
  });
}

/** How a pay was worked out. */
function detailDialog(p) {
  const line = (label, value) => h('li', {}, h('span', { text: label }), h('span', { class: 'num', text: value }));
  return modal(`${p.name}: pay for ${p.periodStart === p.periodEnd ? day(p.periodEnd) : `${day(p.periodStart)} to ${day(p.periodEnd)}`}`, (dlg, close) => {
    const rows = [];
    if (p.minutes) rows.push(line('Time worked', hours(p.minutes) + (p.otMinutes ? `, of which ${hours(p.otMinutes)} overtime` : '')));
    if (p.gigs) rows.push(line('Jobs done', String(p.gigs)));
    if (p.kind === 'hourly') rows.push(line('Regular hours', fmt(p, 'regular'))); else rows.push(line(p.kind === 'salary' ? 'Salary' : 'Jobs', fmt(p, 'regular')));
    if (p.overtime !== '0') rows.push(line('Overtime', fmt(p, 'overtime')));
    if (p.night !== '0') rows.push(line('Night extra', fmt(p, 'night')));
    if (p.tips !== '0') rows.push(line('Tips', fmt(p, 'tips')));
    rows.push(line('Pay before tax', fmt(p, 'gross')));
    if (p.takeHome !== p.gross) rows.push(line('What reaches you', fmt(p, 'takeHome')));
    if (p.fee !== '0') rows.push(line('Instant pay fee', fmt(p, 'fee')));
    rows.push(line('Expected', fmt(p, 'expected')));
    if (p.received !== null) rows.push(line(`Arrived ${day(p.receivedDate)}`, fmt(p, 'received')));
    dlg.append(h('ul', { class: 'holiday-list', id: 'pay-detail' }, ...rows), h('p', { class: 'hint', text: 'An estimate from your shifts and settings. It is not tax or pay advice.' }), h('div', { class: 'dialog-actions' }, h('button', { type: 'button', class: 'big-btn', on: { click: () => close() }, text: 'Close' })));
  });
}

async function removeJob(j) {
  if (j.hasHistory) { if (await confirmBox(`End ${j.name}?`, 'It has shifts or pay on record, so it is not deleted. No pay is expected for days after today, and you can start it again.', 'End it', 'Cancel')) await run('job.end', { id: j.id, on: state.books.today }, 'Ended.'); return; }
  if (await confirmBox(`Delete ${j.name}?`, 'It has no shifts or pay, so nothing else is affected.', 'Delete', 'Cancel')) await run('job.remove', { id: j.id }, 'Deleted.');
}

// ---------- the view ----------
export async function jobsView(host) {
  const v = await call('jobs.view', { ledgerId: lg().id });
  const table = (caption, head, rows, id) => h('div', { class: 'table-wrap' }, h('table', { class: 'tx', id }, h('caption', { class: 'sr-only', text: caption }), h('thead', {}, h('tr', {}, ...head.map((t) => h('th', { scope: 'col', class: ['Expected', 'Arrived', 'Rate'].includes(t) ? 'num' : '', text: t })))), h('tbody', {}, ...rows)));
  const parts = [h('div', { class: 'list-head' }, h('h2', { id: 'list-title', class: 'list-title', text: 'Jobs and pay' }), h('span', { class: 'spacer' }),
    h('button', { type: 'button', class: 'tb-btn tb-primary', id: 'add-job', on: { click: () => jobForm() }, text: 'Add a job' }), v.jobs.length ? h('button', { type: 'button', class: 'tb-btn', id: 'add-shift', on: { click: () => shiftForm(v.jobs) }, text: 'Add a shift' }) : null, v.jobs.length ? h('button', { type: 'button', class: 'tb-btn', id: 'add-week', on: { click: () => weekForm(v.jobs, v.shifts) }, text: 'Enter a week' }) : null)];
  if (!v.jobs.length) { parts.push(h('p', { class: 'empty', text: 'No jobs yet. Add one to see what each pay should be and when it should land.' })); clear(host).append(...parts); return; }
  const what = (p) => (p.minutes ? hours(p.minutes) : p.gigs ? `${p.gigs} job${p.gigs === 1 ? '' : 's'}` : '');
  const due = v.due.map((p) => h('tr', { class: p.late ? 'overdue' : '', dataset: { job: p.jobId, on: p.on } }, h('td', { class: 'date', text: day(p.payDate) }), h('td', { class: 'payee' }, h('span', { text: p.name }), h('span', { class: 'sub', text: p.periodStart === p.periodEnd ? `Worked ${day(p.periodEnd)}` : `${day(p.periodStart)} to ${day(p.periodEnd)}` })), h('td', { text: what(p) }), h('td', { class: 'num amt', text: fmt(p, 'expected') }),
    h('td', { class: 'state', text: p.late ? 'Late' : p.open ? 'Still earning' : 'Due' }), h('td', { class: 'row-actions' }, small('Details', `How the pay from ${p.name} on ${p.payDate} is worked out`, () => detailDialog(p)), BigInt(p.expected) > 0n ? small('It arrived', `The pay from ${p.name} due ${p.payDate} arrived`, () => receiveDialog(p)) : null)));
  parts.push(h('h3', { text: 'Expected pay' }), due.length ? table('Pay expected', ['Pay day', 'Job', 'Worked', 'Expected', 'State', ''], due, 'pay-table') : h('p', { class: 'empty', text: 'Nothing is expected. Add the shifts you have worked or are booked for.' }));
  if (v.received.length) parts.push(h('h3', { text: 'Arrived' }), table('Pay that arrived', ['Date', 'Job', 'Expected', 'Arrived', ''], v.received.map((p) => h('tr', { dataset: { job: p.jobId, on: p.on } }, h('td', { class: 'date', text: day(p.receivedDate) }), h('td', {}, h('span', { text: p.name }), p.difference !== '0' ? h('span', { class: 'sub', text: `${p.difference.startsWith('-') ? 'Short by' : 'Over by'} ${money(p.difference.replace('-', ''), p.currency, p.digits, state.locale)}` }) : null), h('td', { class: 'num', text: fmt(p, 'expected') }), h('td', { class: 'num amt', text: fmt(p, 'received') }),
    h('td', { class: 'row-actions' }, small('Details', `How the pay from ${p.name} on ${p.payDate} was worked out`, () => detailDialog(p)), small('Undo', `Undo: the pay from ${p.name} did not arrive`, () => undoPay(p))))), 'received-table'));
  parts.push(h('h3', { text: 'Shifts' }), v.shifts.length ? table('Latest shifts', ['Date', 'Job', 'Worked', 'Tips', ''], v.shifts.map((s) => h('tr', { dataset: { id: s.id } }, h('td', { class: 'date', text: day(s.date) }), h('td', {}, h('span', { text: s.jobName }), s.memo ? h('span', { class: 'sub', text: s.memo }) : null), h('td', { text: s.gigs ? `${s.gigs} job${s.gigs === 1 ? '' : 's'}` : s.minutes ? hours(s.minutes) : '' }), h('td', { text: s.tips === '0' ? '' : fmt(s, 'tips') }),
    h('td', { class: 'row-actions' }, small('Edit', `Edit the shift on ${s.date}`, () => shiftForm(v.jobs, { id: s.id })), small('Delete', `Delete the shift on ${s.date}`, async () => { if (await confirmBox('Delete this shift?', `${s.jobName}, ${day(s.date)}. The expected pay changes with it.`, 'Delete', 'Cancel')) await run('shift.remove', { id: s.id }, 'Deleted.'); })))), 'shift-table') : h('p', { class: 'empty', text: 'No shifts yet.' }));
  parts.push(h('h3', { text: 'All jobs' }), table('All jobs', ['Job', 'Paid', 'Rate', 'Next pay', ''], v.jobs.map((j) => h('tr', { class: j.endedOn ? 'ended' : '', dataset: { id: j.id } }, h('td', { class: 'payee' }, h('span', { text: j.name }), h('span', { class: 'sub', text: `${KIND[j.kind]}${j.employer ? `, ${j.employer}` : ''}` })), h('td', { text: j.instant ? 'each day worked' : j.choices ? EVERY[j.choices.frequency] : 'on its own schedule' }), h('td', { class: 'num', text: fmt(j, 'rate') }), h('td', { class: 'date', text: j.endedOn ? `Ended ${day(j.endedOn)}` : j.next ? `${day(j.next.payDate)}` : '' }),
    h('td', { class: 'row-actions' }, small('Shift', `Add a shift for ${j.name}`, () => shiftForm(v.jobs, { jobId: j.id })), small('Edit', `Edit ${j.name}`, () => jobForm({ id: j.id })), j.endedOn ? small('Start again', `Start ${j.name} again`, () => run('job.end', { id: j.id, on: null }, 'Running again.')) : small(j.hasHistory ? 'End' : 'Delete', `${j.hasHistory ? 'End' : 'Delete'} ${j.name}`, () => removeJob(j))))), 'job-table'));
  parts.push(h('p', { class: 'fine', text: 'Pay is estimated from your shifts, before tax unless you said what reaches you. Public holidays listed under Bills move pay days too.' }));
  clear(host).append(...parts);
}
