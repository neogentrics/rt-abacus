'use strict';
// Recovery questions: the third way in, kept in the app's folder and locked to the computer.
require('./temp.cjs'); // first: the run's own temporary folder, removed at the end
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fs, path, vault, PASS, FAST, tmp, fakeKeychain, makeSession } = require('./helpers.cjs');
const { makeQuestions, QUESTIONS } = require('../src/main/questions.js');

const PICKS = [0, 14, 24, 25, 30], ANSWERS = ['Sir Scorch', 'Pineapple', 'Red Meg', 'The turnip', 'Velvet Thunder'];
const code = async (p) => { try { await p; return null; } catch (e) { return e.code; } };
const NEW = 'a wholly new passphrase 42';

// One computer: an app folder, a protected store, and as many sessions on them as a test likes.
function computer(over = {}) {
  const dir = tmp(), keychain = fakeKeychain(over);
  const session = (more = {}) => makeSession({ keychain, questions: makeQuestions({ dir, keychain, vault, params: FAST }), ...more });
  return { dir, keychain, session, file: (id) => path.join(dir, 'recovery', `${id}.rtrq`) };
}
async function books(pc) {
  const { session } = pc.session(), target = path.join(tmp(), 'q.rtlg');
  const { recoveryKey } = await session.create({ path: target, passphrase: PASS }); session.confirmRecovery({ tail: recoveryKey.slice(-4) });
  return { session, target, recoveryKey, id: vault.fileId(fs.readFileSync(target)) };
}
const save = (session, more = {}) => session.saveQuestions({ picks: PICKS, answers: ANSWERS, list: QUESTIONS, ...more });
// the answers to whatever two questions are being asked
const reply = (two, answers = ANSWERS, picks = PICKS) => two.map((q) => answers[picks.indexOf(QUESTIONS.indexOf(q))]);

test('the support page: the address is the app\u2019s own, and the screen cannot name another', async () => {
  const opened = [], { createApi } = require('../src/main/api.js');
  const api = createApi({ session: makeSession().session, settings: { get: () => ({ recent: [] }) }, dialogs: {}, money: require('./helpers.cjs').money, L: require('./helpers.cjs').L, vault, openPage: async (url) => { opened.push(url); } });
  assert.equal(await api.call('support.open'), true); assert.deepEqual(opened, ['https://www.patreon.com/ReconTowersSoftware']);
  await assert.rejects(api.call('support.open', { url: 'https://example.com/' }), /unknown argument/); assert.equal(opened.length, 1);
});

test('the list: thirty-one different questions', () => { assert.equal(QUESTIONS.length, 31); assert.equal(new Set(QUESTIONS).size, 31); });

test('set up after making the books, then in by two answers, and a new passphrase without the old one', async () => {
  const pc = computer(), { session, target, id } = await books(pc);
  assert.deepEqual(session.info().questions, { set: false, redo: false, proved: true });
  await save(session); assert.deepEqual(session.info().questions, { set: true, redo: false, proved: false });
  const kept = fs.readFileSync(pc.file(id), 'utf8'); for (const word of [...ANSWERS, QUESTIONS[0], 'dragon']) assert.ok(!kept.includes(word), 'neither answers nor questions are readable in the file');
  await session.lock();
  const { questions } = await session.askQuestions(target); assert.equal(questions.length, 2); assert.deepEqual((await session.askQuestions(target)).questions, questions, 'the same two until answered');
  await session.openByQuestions({ path: target, answers: reply(questions).map((a) => ` ${a.toUpperCase()}! `) });
  assert.equal(session.state, 'unlocked'); assert.equal(session.info().forgot, true); assert.deepEqual(await session.currentQuestions(), PICKS.map((i) => QUESTIONS[i])); assert.deepEqual(session.info().questions, { set: true, redo: true, proved: true });
  await session.changePassphrase({ recovered: true, next: NEW }); assert.equal(session.info().forgot, false);
  assert.equal(await code(session.changePassphrase({ recovered: true, next: `${NEW}!` })), 'need_passphrase', 'only once');
  await session.lock();
  assert.equal(await code(session.open({ path: target, passphrase: PASS })), 'wrong_secret');
  await session.open({ path: target, passphrase: NEW });
  assert.deepEqual(session.info().questions, { set: true, redo: true, proved: true }, 'closing before answering again asks again, and the old answers still work');
  await session.saveQuestions({ picks: [1, 2, 3, 4, 5], answers: ['swan', 'tripe', 'ladle', 'crusher', 'moist'], list: QUESTIONS });
  assert.equal(session.info().questions.redo, false); await session.lock();
  const two = (await session.askQuestions(target)).questions; await session.openByQuestions({ path: target, answers: reply(two, ['swan', 'tripe', 'ladle', 'crusher', 'moist'], [1, 2, 3, 4, 5]) });
  assert.equal(session.state, 'unlocked');
});

test('wrong answers: two others every time, all ten pairs before one comes back, and slowed', async () => {
  const pc = computer(), { session, target } = await books(pc); await save(session); await session.lock();
  // picks that would bring the tenth pair straight back when a new round starts, if it were allowed to
  let picked = 0; const { session: s, waits } = pc.session({ pick: (n) => (picked++ < 10 ? 0 : n - 1) }); const seen = [];
  let two = (await s.askQuestions(target)).questions;
  for (let i = 0; i < 10; i++) {
    seen.push(two.join('|'));
    try { await s.openByQuestions({ path: target, answers: ['not this', 'nor this'] }); assert.fail('opened'); }
    catch (e) { assert.equal(e.code, 'wrong_answers'); assert.equal(e.tries, i + 1); assert.notEqual(e.questions.join('|'), two.join('|')); two = e.questions; }
  }
  assert.equal(new Set(seen).size, 10); assert.equal(s.state, 'locked'); assert.equal(waits.length, 7, 'the first three tries are free');
});

test('after the recovery key the answers are asked for again; turning them off needs proof', async () => {
  const pc = computer(), { session, target, recoveryKey, id } = await books(pc); await save(session); await session.lock();
  await session.open({ path: target, passphrase: PASS });
  assert.deepEqual(session.info().questions, { set: true, redo: false, proved: false });
  assert.equal(await code(save(session)), 'need_passphrase'); assert.equal(await code(save(session, { passphrase: 'not the passphrase at all' })), 'wrong_secret');
  assert.throws(() => session.removeQuestions({}), { code: 'need_passphrase' });
  await session.lock(); await session.open({ path: target, recoveryKey });
  assert.deepEqual(session.info().questions, { set: true, redo: true, proved: true });
  await session.lock(); assert.equal(JSON.parse(fs.readFileSync(pc.file(id), 'utf8')).redo, true);
  await session.open({ path: target, passphrase: PASS }); session.removeQuestions({ passphrase: PASS });
  assert.equal(fs.existsSync(pc.file(id)), false); await session.lock(); assert.equal(await code(session.askQuestions(target)), 'no_questions');
});

test('a new passphrase, a new recovery key and a moved file leave the questions working', async () => {
  const pc = computer(), { session, target } = await books(pc); await save(session);
  await session.changePassphrase({ current: PASS, next: NEW }); await session.newRecoveryKey({ passphrase: NEW }); await session.lock({ force: true });
  const moved = path.join(tmp(), 'elsewhere.rtlg'); fs.renameSync(target, moved);
  const two = (await session.askQuestions(moved)).questions; await session.openByQuestions({ path: moved, answers: reply(two) }); assert.equal(session.state, 'unlocked');
});

test('what is refused: fewer than five, the same question or answer twice, a one-letter answer, no protected store', async () => {
  const pc = computer(), { session } = await books(pc);
  for (const picks of [[0, 1, 2, 3], [0, 1, 2, 3, 3], [0, 1, 2, 3, 31], [0, 1, 2, 3, -1], [0, 1, 2, 3, '4']]) assert.equal(await code(save(session, { picks })), 'bad_questions');
  assert.equal(await code(save(session, { answers: ['aa', 'bb', 'cc', 'dd', 'e'] })), 'bad_answers');
  assert.equal(await code(save(session, { answers: ['aa', 'bb', 'cc', 'dd', 'A A!'] })), 'bad_answers');
  const none = computer({ ok: false }), made = await books(none); assert.equal(await code(save(made.session)), 'no_keychain');
});

test('a copy taken to another computer opens nothing; a damaged or newer file says so', async () => {
  const pc = computer(), { session, target, id } = await books(pc); await save(session); await session.lock();
  const other = computer(); fs.mkdirSync(path.join(other.dir, 'recovery')); fs.copyFileSync(pc.file(id), other.file(id));
  assert.equal(await code(other.session().session.askQuestions(target)), 'questions_locked');
  const good = fs.readFileSync(pc.file(id), 'utf8');
  for (const [text, want] of [['{', 'questions_damaged'], ['{"format":1}', 'questions_damaged'], ['{"format":2,"sealed":""}', 'questions_too_new']]) {
    fs.writeFileSync(pc.file(id), text); const s = pc.session().session;
    assert.equal(await code(s.askQuestions(target)), want); await s.open({ path: target, passphrase: PASS }); assert.equal(s.info().questions.set, true); await s.lock();
  }
  fs.writeFileSync(pc.file(id), good); assert.equal((await session.askQuestions(target)).questions.length, 2);
});

test('locking while the answers are being saved still saves them', async () => {
  const pc = computer(), { session, target } = await books(pc);
  const saving = save(session); await session.lock(); await saving;
  const two = (await session.askQuestions(target)).questions; await session.openByQuestions({ path: target, answers: reply(two) }); assert.equal(session.state, 'unlocked');
});
