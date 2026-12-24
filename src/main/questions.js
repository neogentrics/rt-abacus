'use strict';
// Recovery questions: a third way in. Five questions with the person's own answers; any two of them open the books.
//
// Kept in the app's own folder, one file for each set of books (recovery/<books id>.rtrq), which updating and reinstalling leave alone:
//   { "format": 1, "redo": false, "sealed": "<base64>" }
// `sealed` holds the five questions and the books' file key locked under each pair of answers (recon-vault), and the whole of it is
// locked again by the operating system's protected store. So a copy taken to another computer, or another person's account on this
// one, opens nothing; and so it cannot help on a new or wiped computer (the recovery key does). Answers are never stored.
//
// Every version reads the formats before it: an update never takes a way in away. `redo` is set after a recovery, when the person is
// asked to make the answers again; the old ones keep working until the new ones are saved.
const nodeFs = require('node:fs');
const path = require('node:path');

const FORMAT = 1;
// The list the person picks from. The text is stored with each set, so changing this list never changes what an existing set asks.
const QUESTIONS = Object.freeze([
  'What would you name a pet dragon?',
  'Which animal is secretly up to something?',
  'What food would you never eat, no matter who cooked it?',
  'Which kitchen item would you grab for a zombie invasion?',
  'What would your wrestling entrance name be?',
  'What word would you ban forever?',
  'What everyday sound annoys you far more than it should?',
  'What made-up job did you want as a child?',
  'Which made-up place would you move to tomorrow?',
  'What did you secretly call your first car, computer or phone?',
  'What smell takes you straight back to being small?',
  'What useless thing are you surprisingly good at?',
  'What would you name your own private island?',
  'What completely useless superpower would you pick?',
  'What should never be allowed on a pizza?',
  'What would be in your secret room?',
  'What would you call a band you will never start?',
  'Which chore would you pay anything to never do again?',
  'Which creature would you least like to share a lift with?',
  'What did you believe for far too long as a child?',
  'What would you put on your own flag?',
  'What thing in your childhood home did you think was alive?',
  'What job would you be worst at?',
  'What colour would you paint the moon?',
  'What would your pirate name be?',
  'Which vegetable is your personal enemy?',
  'If animals could talk, which would be the rudest?',
  'What would you sell from a food truck?',
  'What did you use as a pretend sword as a child?',
  'What would you shout if you discovered a new planet?',
  'If you were a stripper, what would your stripper name be?',
]);

const problem = (code) => Object.assign(new Error(code), { code });

function makeQuestions({ dir, keychain, vault, params, fsApi = nodeFs }) {
  const folder = path.join(dir, 'recovery');
  const isId = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
  const fileOf = (id) => path.join(folder, `${id}.rtrq`);
  // The outer record, or null if there is none. A file that is there but cannot be made sense of is an error, never "none".
  function record(id) {
    if (!isId(id)) return null;
    let text; try { text = fsApi.readFileSync(fileOf(id), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    let j; try { j = JSON.parse(text); } catch { throw problem('questions_damaged'); }
    if (!j || typeof j !== 'object') throw problem('questions_damaged');
    if (j.format > FORMAT) throw problem('questions_too_new');
    if (j.format !== FORMAT || typeof j.sealed !== 'string') throw problem('questions_damaged');
    return j;
  }
  function write(id, value) {
    fsApi.mkdirSync(folder, { recursive: true });
    const file = fileOf(id), tmp = `${file}.tmp`, fd = fsApi.openSync(tmp, 'w', 0o600);
    try { fsApi.writeSync(fd, JSON.stringify(value)); fsApi.fsyncSync(fd); } finally { fsApi.closeSync(fd); }
    fsApi.renameSync(tmp, file);
  }
  return {
    // Reads only the app's own file: never the protected store, so it can be asked at any time without a system prompt.
    state(id) {
      try { const j = record(id); return { set: Boolean(j), redo: Boolean(j && j.redo) }; }
      catch { return { set: true, redo: false }; } // there, but not readable: asking says why
    },
    // Takes some seconds (ten slow key steps). The set is opened again before it replaces the old one.
    async save(id, key, questions, answers) {
      if (!isId(id)) throw problem('questions_damaged');
      const blob = await vault.sealAnswers(key, id, answers, params);
      const back = await vault.openAnswers(blob, 0, [answers[0], answers[1]]);
      const good = back.equals(key); back.fill(0); if (!good) throw problem('questions_damaged');
      const sealed = await keychain.seal(JSON.stringify({ questions, answers: blob.toString('base64') }));
      write(id, { format: FORMAT, redo: false, sealed: sealed.toString('base64') });
    },
    // { questions: the five, blob: the locked key }, or null if none are set up. May make the system ask the person something.
    async load(id) {
      const j = record(id); if (!j) return null;
      let text; try { text = await keychain.unseal(Buffer.from(j.sealed, 'base64')); } catch { throw problem('questions_locked'); }
      let inner; try { inner = JSON.parse(text); } catch { throw problem('questions_damaged'); }
      const { questions, answers } = inner || {};
      if (!Array.isArray(questions) || questions.length !== vault.ANSWERS.COUNT || !questions.every((q) => typeof q === 'string') || typeof answers !== 'string') throw problem('questions_damaged');
      const blob = Buffer.from(answers, 'base64');
      if (vault.answersFileId(blob) !== id) throw problem('questions_damaged');
      return { questions, blob };
    },
    markRedo(id) { const j = record(id); if (j && !j.redo) write(id, { ...j, redo: true }); },
    remove(id) { if (!isId(id)) return; try { fsApi.unlinkSync(fileOf(id)); } catch (e) { if (e.code !== 'ENOENT') throw e; } },
  };
}

module.exports = { makeQuestions, QUESTIONS, FORMAT };
