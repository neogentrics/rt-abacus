'use strict';
// Takes two parts out of the Windows installer and the portable file that this app has no use for and that have no
// clear licence to carry:
//
//  1. The WinShell plug-in. electron-builder's installer script calls it to put an app id on the shortcuts and to unpin
//     them again. Its author gives only the word "Freeware" (see THIRD_PARTY_NOTICES.md). NSIS puts a plug-in into a
//     file only when the script calls it, so with the calls gone the plug-in is in neither the installer, the
//     uninstaller nor the portable file. The shortcuts are made and removed by NSIS itself, as before.
//  2. elevate.exe. The installer is for one person and never asks for administrator rights, so nothing starts it. The
//     nsis option `packElevateHelper: false` leaves it out of the installer, but the portable file takes no such
//     option (it never reads one), so the portable file is told the same here.
//
//   node scripts/trim-installer.cjs           edits electron-builder in node_modules (npm run dist:win does this first)
//   node scripts/trim-installer.cjs --check   changes nothing; tries it on a copy and fails if it no longer fits
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const BUILDER = path.join(__dirname, '..', 'node_modules', 'app-builder-lib');
const TEMPLATES = path.join('templates', 'nsis');
const HELPER = path.join('out', 'targets', 'nsis', 'nsisUtil.js');
const CALL = /^[ \t]*WinShell::.*\r?\n/gm;

const ELEVATE_FROM = 'let isPackElevateHelper = target.options.packElevateHelper;';
const ELEVATE_TO = 'let isPackElevateHelper = target.isPortable ? false : target.options.packElevateHelper;      // changed by scripts/trim-installer.cjs';

/** The text without its lines that call WinShell. */
const strip = (text) => text.replace(CALL, '');

/** The helper's text with the portable file left out; throws if electron-builder no longer reads like this. */
function noPortableElevate(text) {
  if (text.includes(ELEVATE_TO)) return text;
  if (text.split(ELEVATE_FROM).length !== 2) throw new Error(`${HELPER} no longer has the line this script changes; look at it again`);
  return text.replace(ELEVATE_FROM, ELEVATE_TO);
}

const filesIn = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .flatMap((entry) => (entry.isDirectory() ? filesIn(path.join(dir, entry.name)) : [path.join(dir, entry.name)]))
  .filter((file) => /\.(nsh|nsi)$/i.test(file));

/** Trims the copy of electron-builder under `root`; returns how many WinShell calls went. Throws if a part is still there. */
function apply(root) {
  let removed = 0;
  for (const file of filesIn(path.join(root, TEMPLATES))) {
    const text = fs.readFileSync(file, 'utf8');
    const stripped = strip(text);
    removed += (text.match(CALL) || []).length;
    if (stripped !== text) fs.writeFileSync(file, stripped);
    if (/WinShell/i.test(stripped)) throw new Error(`${path.relative(root, file)} still mentions WinShell after the calls were removed`);
  }
  const helper = path.join(root, HELPER);
  const text = fs.readFileSync(helper, 'utf8');
  const changed = noPortableElevate(text);
  if (changed !== text) fs.writeFileSync(helper, changed);
  return removed;
}

function main(check) {
  if (!fs.existsSync(BUILDER)) throw new Error(`electron-builder is not at ${BUILDER}; run npm ci`);
  if (!check) {
    const removed = apply(BUILDER);
    console.log(removed ? `installer: ${removed} WinShell calls taken out, and elevate.exe left out of the portable file` : 'installer: already trimmed');
    return;
  }
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'rtcalc-builder-'));
  try {
    fs.cpSync(path.join(BUILDER, TEMPLATES), path.join(copy, TEMPLATES), { recursive: true });
    fs.mkdirSync(path.dirname(path.join(copy, HELPER)), { recursive: true });
    fs.copyFileSync(path.join(BUILDER, HELPER), path.join(copy, HELPER));
    console.log(`installer: ${apply(copy)} WinShell calls would be taken out, none is left, and the portable file would take no elevate.exe`);
  } finally {
    fs.rmSync(copy, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try { main(process.argv.includes('--check')); } catch (err) { console.error(err.message); process.exit(1); }
}

module.exports = { strip, noPortableElevate, apply, BUILDER, TEMPLATES, HELPER };
