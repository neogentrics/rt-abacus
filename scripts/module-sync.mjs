// Takes the shared Recon Towers modules this app uses (each its own private repository) into the app at a TAG.
// The method is the one scripts/theme-sync.mjs uses for the theme, adapted to "one repository per module".
//
//   node scripts/module-sync.mjs                     copy every module below at its pinned tag and write modules.lock
//   node scripts/module-sync.mjs --check             compare the copies here with those tags; writes nothing
//   node scripts/module-sync.mjs --update recon-vault v0.2.1    move one module to a new tag (edit MODULES, then sync)
//   --source <folder>                                where to find the repositories (a folder holding recon-money, ...):
//                                                    default is GitHub, with the Git login already on this computer
//
// The copies and modules.lock are committed, so building and testing the app (and CI) never reach for the other repositories:
// test/modules.test.cjs recomputes every hash offline and fails if a copy was edited, removed or added to.
// Never edit a file under src/main/modules/. Change it in its repository, tag it there, and run this with the new tag.
// A tag that has moved (the lock has one commit, the tag now has another) is refused: make a new tag instead.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const OWNER = 'neogentrics';
export const INTO = 'src/main/modules';
export const LOCK = 'modules.lock';
// Which tag of which module, and which of its files the app takes. Only these files are copied.
export const MODULES = {
  'recon-money': { tag: 'v0.1.0', files: ['money.js', 'iso4217.js'] },
  'recon-vault': { tag: 'v0.4.0', files: ['vault.js'] },
  'recon-ledger': { tag: 'v0.8.0', files: ['ledger.js', 'plans.js', 'pay.js'] },
  'recon-schedule': { tag: 'v0.1.0', files: ['schedule.js'] },
  'recon-rates': { tag: 'v0.1.0', files: ['rates.js'] },
  'recon-import': { tag: 'v0.1.0', files: ['import.js'] },
  'recon-charts': { tag: 'v0.2.0', files: ['charts.js', 'project.js'] },
  'recon-sheets': { tag: 'v0.3.0', files: ['xlsx.js', 'zip.js', 'presets.js', 'template.js'] },
};

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const combined = (hashes) => sha256(Object.keys(hashes).sort().map((k) => `${k} ${hashes[k]}\n`).join(''));
const hideLogins = (t) => String(t).replace(/\/\/[^/@\s]+@/g, '//***@');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function filesUnder(dir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`])).sort();
}

/** What is wrong with the copies in the app at `rootDir`, in words; an empty list when they are what modules.lock says. */
export function verify(rootDir = root, modules = MODULES) {
  let lock; try { lock = JSON.parse(fs.readFileSync(path.join(rootDir, LOCK), 'utf8')); } catch (e) { return [`${LOCK} can’t be read: ${e.message}`]; }
  const problems = [], listed = {}, here = {};
  for (const [repo, want] of Object.entries(modules)) {
    const got = lock.modules?.[repo];
    if (!got) { problems.push(`${LOCK} doesn’t list ${repo}`); continue; }
    if (got.tag !== want.tag) problems.push(`${repo}: the app pins ${want.tag} but ${LOCK} has ${got.tag}`);
    if (JSON.stringify(Object.keys(got.files).sort()) !== JSON.stringify([...want.files].sort())) problems.push(`${repo}: the files taken differ from the list in module-sync.mjs`);
    for (const [name, hash] of Object.entries(got.files)) listed[`${repo}/${name}`] = hash;
  }
  for (const repo of Object.keys(lock.modules || {})) if (!modules[repo]) problems.push(`${LOCK} lists ${repo}, which the app no longer takes`);
  for (const name of filesUnder(path.join(rootDir, INTO))) {
    const file = path.join(rootDir, INTO, name);
    if (!fs.lstatSync(file).isFile()) { problems.push(`${INTO}/${name} isn’t an ordinary file`); continue; }
    here[name] = sha256(fs.readFileSync(file)); if (!listed[name]) problems.push(`${INTO}/${name} isn’t in ${LOCK}`);
  }
  for (const [name, hash] of Object.entries(listed)) { if (!here[name]) problems.push(`${INTO}/${name} is missing`); else if (here[name] !== hash) problems.push(`${INTO}/${name} was changed here: change it in its repository instead`); }
  if (combined(here) !== lock.hash) problems.push(`the hash of ${INTO} doesn’t match ${LOCK}`);
  return problems;
}

function git(args) {
  try { return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }).trim(); }
  catch (e) { throw new Error(`git ${args.find((a) => !a.startsWith('-') && !a.includes('=')) || ''} failed: ${hideLogins(e.stderr || e.message).trim()}`); }
}
function fetchTag(repo, { tag, files }, source) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`“${tag}” isn’t a tag like v1.2.3. Shared code is only taken in at a tag.`);
  const url = source ? path.join(source, repo) : `https://github.com/${OWNER}/${repo}.git`, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'module-sync-'));
  try {
    git(['-c', 'core.autocrlf=false', '-c', 'advice.detachedHead=false', 'clone', '--quiet', '--depth', '1', '--branch', tag, url, dir]);
    const commit = git(['-C', dir, 'rev-parse', 'HEAD']); let tagged = '';
    try { tagged = git(['-C', dir, 'rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]); } catch { /* not a tag */ }
    if (tagged !== commit) throw new Error(`${tag} isn’t a tag in ${repo}`);
    const out = {};
    for (const name of [...files].sort()) {
      if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) throw new Error(`${repo}: “${name}” isn’t a plain file name`);
      const file = path.join(dir, name); if (!fs.existsSync(file) || !fs.lstatSync(file).isFile()) throw new Error(`${repo} ${tag} has no file ${name}`);
      out[name] = fs.readFileSync(file);
    }
    return { commit, files: out };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** Copy every module at its tag into the app (or with `check`, only compare). Returns { lock, problems }. */
export function sync({ rootDir = root, source, check = false, modules = MODULES } = {}) {
  let before = null; try { before = JSON.parse(fs.readFileSync(path.join(rootDir, LOCK), 'utf8')); } catch { /* the first time */ }
  const got = {}, all = {}, lockModules = {};
  for (const [repo, want] of Object.entries(modules)) {
    const r = fetchTag(repo, want, source); got[repo] = r;
    const prev = before?.modules?.[repo];
    if (prev && prev.tag === want.tag && prev.commit !== r.commit) throw new Error(`The tag ${want.tag} of ${repo} has moved: ${LOCK} has commit ${prev.commit}, and the tag now points to ${r.commit}. Make a new tag instead.`);
    const hashes = Object.fromEntries(Object.entries(r.files).map(([n, b]) => [n, sha256(b)]));
    for (const [n, h] of Object.entries(hashes)) all[`${repo}/${n}`] = h;
    lockModules[repo] = { tag: want.tag, commit: r.commit, files: hashes };
  }
  const lock = { source: `${OWNER}/*`, into: INTO, modules: lockModules, hash: combined(all) };
  if (check) { const problems = verify(rootDir, modules); if (JSON.stringify(before) !== JSON.stringify(lock)) problems.push(`${LOCK} isn’t what the pinned tags give`); return { lock, problems }; }
  fs.rmSync(path.join(rootDir, INTO), { recursive: true, force: true });
  for (const [repo, r] of Object.entries(got)) { const to = path.join(rootDir, INTO, repo); fs.mkdirSync(to, { recursive: true }); for (const [n, b] of Object.entries(r.files)) fs.writeFileSync(path.join(to, n), b); }
  fs.writeFileSync(path.join(rootDir, LOCK), `${JSON.stringify(lock, null, 2)}\n`);
  return { lock, problems: verify(rootDir, modules) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), at = args.indexOf('--source'), source = at === -1 ? undefined : args.splice(at, 2)[1];
  try {
    const { lock, problems } = sync({ source, check: args.includes('--check') });
    if (problems.length) { console.error(problems.map((p) => `✖ ${p}`).join('\n')); process.exit(1); }
    console.log(`${args.includes('--check') ? 'Matches' : 'Took in'} ${Object.entries(lock.modules).map(([r, m]) => `${r} ${m.tag} (${m.commit.slice(0, 7)})`).join(', ')}`);
  } catch (e) { console.error(`✖ ${hideLogins(e.message)}`); process.exit(1); }
}
