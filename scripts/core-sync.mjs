// Takes the shared updater, system check, close guard and update card from neogentrics/recon-core into the app, at a TAG, with the same method module-sync.mjs uses.
//
//   node scripts/core-sync.mjs            copy the pieces below at the pinned tag and write core.lock
//   node scripts/core-sync.mjs --check    compare the copies here with that tag; writes nothing
//   --source <folder>                     a folder holding a clone of recon-core, instead of GitHub
//
// The copies and core.lock are committed: test/small.test.cjs recomputes every hash offline and fails if a copy is edited, removed or added to.
// Never edit a copy. Change it in recon-core, tag it there, and run this with the new tag (edit TAG below).
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO = 'neogentrics/recon-core', TAG = 'v0.10.0', LOCK = 'core.lock';
// piece: where it is in recon-core, where it goes here, and which files.
export const PIECES = {
  updater: { from: 'updater', into: 'src/main/core/updater', files: ['safe-logger.js', 'updater.js', 'version.js'] },
  'system-check': { from: 'system-check', into: 'src/main/core/system-check', files: ['system-check.js', 'system-check.nsh'] }, // the updater needs it
  'close-guard': { from: 'close-guard', into: 'src/main/core/close-guard', files: ['close-guard.js'] },
  'forms-guard': { from: 'close-guard', into: 'src/renderer/core/close-guard', files: ['forms.js'] },
  'update-notice': { from: 'update-notice', into: 'src/renderer/core/update-notice', files: ['update-notice.css', 'update-notice.js'] },
  'whats-new': { from: 'whats-new', into: 'src/renderer/core/whats-new', files: ['whats-new.css', 'whats-new.js'] },
  'whats-new-notes': { from: 'whats-new-notes', into: 'src/main/core/whats-new-notes', files: ['notes.js'] },
};
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const combined = (h) => sha256(Object.keys(h).sort().map((k) => `${k} ${h[k]}\n`).join(''));
const listFiles = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => fs.lstatSync(path.join(dir, n)).isFile()).sort() : []);

/** What is wrong with the copies, in words; empty when they are what core.lock says. */
export function verify(rootDir = root) {
  let lock; try { lock = JSON.parse(fs.readFileSync(path.join(rootDir, LOCK), 'utf8')); } catch (e) { return [`${LOCK} can’t be read: ${e.message}`]; }
  const problems = [], all = {};
  if (lock.tag !== TAG) problems.push(`the app pins ${TAG} but ${LOCK} has ${lock.tag}`);
  for (const [name, p] of Object.entries(PIECES)) {
    const got = lock.pieces?.[name]; if (!got) { problems.push(`${LOCK} doesn’t list ${name}`); continue; }
    if (JSON.stringify(Object.keys(got.files).sort()) !== JSON.stringify([...p.files].sort())) problems.push(`${name}: the files differ from the list in core-sync.mjs`);
    const here = listFiles(path.join(rootDir, p.into));
    for (const n of here) if (!got.files[n]) problems.push(`${p.into}/${n} isn’t in ${LOCK}`);
    for (const [n, h] of Object.entries(got.files)) {
      all[`${name}/${n}`] = h; const f = path.join(rootDir, p.into, n);
      if (!fs.existsSync(f)) problems.push(`${p.into}/${n} is missing`); else if (sha256(fs.readFileSync(f)) !== h) problems.push(`${p.into}/${n} was changed here: change it in recon-core and take it in again`);
    }
  }
  if (combined(all) !== lock.hash) problems.push(`the hash in ${LOCK} doesn’t match its files`);
  return problems;
}

const git = (args) => { try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim(); } catch (e) { throw new Error(`git failed: ${String(e.stderr || e.message).replace(/\/\/[^/@\s]+@/g, '//***@').trim()}`); } };

export function sync({ rootDir = root, source, check = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-sync-'));
  try {
    git(['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth', '1', '--branch', TAG, source || `https://github.com/${REPO}.git`, dir]);
    const commit = git(['-C', dir, 'rev-parse', 'HEAD']); let tagged = ''; try { tagged = git(['-C', dir, 'rev-parse', '--verify', '--quiet', `refs/tags/${TAG}^{commit}`]); } catch { /* not a tag */ }
    if (tagged !== commit) throw new Error(`${TAG} isn’t a tag in ${REPO}`);
    let before = null; try { before = JSON.parse(fs.readFileSync(path.join(rootDir, LOCK), 'utf8')); } catch { /* first time */ }
    if (before && before.tag === TAG && before.commit !== commit) throw new Error(`The tag ${TAG} has moved (${before.commit} then, ${commit} now): make a new tag instead.`);
    const pieces = {}, all = {}, bytes = {};
    for (const [name, p] of Object.entries(PIECES)) {
      pieces[name] = { files: {} };
      for (const n of [...p.files].sort()) {
        const f = path.join(dir, p.from, n); if (!fs.existsSync(f) || !fs.lstatSync(f).isFile()) throw new Error(`${REPO} ${TAG} has no ${p.from}/${n}`);
        const b = fs.readFileSync(f); bytes[`${name}/${n}`] = b; pieces[name].files[n] = sha256(b); all[`${name}/${n}`] = pieces[name].files[n];
      }
    }
    const lock = { source: REPO, tag: TAG, commit, pieces, hash: combined(all) };
    if (check) { const problems = verify(rootDir); if (JSON.stringify(before) !== JSON.stringify(lock)) problems.push(`${LOCK} isn’t what ${TAG} gives`); return { lock, problems }; }
    for (const [name, p] of Object.entries(PIECES)) { fs.rmSync(path.join(rootDir, p.into), { recursive: true, force: true }); fs.mkdirSync(path.join(rootDir, p.into), { recursive: true }); for (const n of p.files) fs.writeFileSync(path.join(rootDir, p.into, n), bytes[`${name}/${n}`]); }
    fs.writeFileSync(path.join(rootDir, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
    return { lock, problems: verify(rootDir) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--source'), source = at === -1 ? undefined : args.splice(at, 2)[1];
  try { const { lock, problems } = sync({ source, check: args.includes('--check') }); if (problems.length) { console.error(problems.map((p) => `✖ ${p}`).join('\n')); process.exit(1); } console.log(`${args.includes('--check') ? 'Matches' : 'Took in'} recon-core ${lock.tag} (${lock.commit.slice(0, 7)}): ${Object.keys(lock.pieces).join(', ')}`); }
  catch (e) { console.error(`✖ ${e.message}`); process.exit(1); }
}
