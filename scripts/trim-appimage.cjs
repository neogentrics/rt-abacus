'use strict';
// Takes three libraries out of the Linux AppImage that this app never loads: libappindicator, libindicator (tray icons; the
// app has none) and GConf. electron-builder puts them in every AppImage; leaving them out also leaves out the only GPL code.
//
//   node scripts/trim-appimage.cjs    edits electron-builder in node_modules (npm run dist:linux does this first)
const fs = require('node:fs');
const path = require('node:path');

const HELPER = path.join(__dirname, '..', 'node_modules', 'app-builder-lib', 'out', 'targets', 'appimage', 'appImageUtil.js');
const FROM = 'await (0, builder_util_1.copyDir)(libraries, path.join(stageDir, "usr", "lib"));';
const DROP = /^lib(appindicator3?|indicator3?|gconf-2)\.so/;
const TO = `${FROM}
        for (const f of await fs.readdir(path.join(stageDir, "usr", "lib"))) if (${DROP}.test(f)) await fs.remove(path.join(stageDir, "usr", "lib", f)); // added by scripts/trim-appimage.cjs`;

/** The helper's text with the three libraries left out; throws if electron-builder no longer reads like this. */
function trim(text) {
  if (text.includes('scripts/trim-appimage.cjs')) return text;
  // only the FUSE-free toolset's copy is the first one in the file
  if (!text.includes(FROM)) throw new Error('electron-builder no longer copies the AppImage libraries the way this script expects; look at it again');
  return text.replace(FROM, () => TO);
}

if (require.main === module) {
  try { const text = fs.readFileSync(HELPER, 'utf8'), out = trim(text); if (out !== text) fs.writeFileSync(HELPER, out); console.log('appimage: the unused indicator and GConf libraries are left out'); }
  catch (err) { console.error(err.message); process.exit(1); }
}

module.exports = { trim, DROP, HELPER };
