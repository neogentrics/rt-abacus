'use strict';
// Which computers a Recon Towers Electron app supports, and the one message said on the others. The installer's side is
// system-check.nsh, beside this file: keep the two in step (a test compares the number and the words).
//
// Windows: 10 version 22H2 (build 19045) or later, 64-bit, not a server edition. macOS is held to its oldest version by
// the app's own LSMinimumSystemVersion. Linux is not checked: the packages' dependencies cover old systems, and telling a
// server apart is not reliable there.
//
// For tests (see README.md): RECON_SYSTEM_CHECK=skip passes everything; RECON_TEST_WINDOWS_BUILD and
// RECON_TEST_WINDOWS_TYPE (Client or Server) stand in for what Windows says.
const os = require('node:os');

const MIN_BUILD = 19045;
/** Windows' own number for "installation is not supported on this platform". */
const EXIT_CODE = 1633;

const required = (name) => `${name} needs Windows 10 version 22H2 (build ${MIN_BUILD}) or later, 64-bit. Windows Server editions are not supported.`;

/**
 * { ok: true }, or { ok: false, found, message } for a computer the app doesn't support. Anything that can't be read
 * passes: a supported computer is never refused over a reading that failed.
 */
function checkSystem({ name = 'This app', platform = process.platform, env = process.env, arch = process.arch, release, version } = {}) {
  if (platform !== 'win32' || env.RECON_SYSTEM_CHECK === 'skip') return { ok: true };
  const build = env.RECON_TEST_WINDOWS_BUILD || /^\d+\.\d+\.(\d+)$/.exec(release ?? os.release())?.[1];
  const type = env.RECON_TEST_WINDOWS_TYPE || version || os.version();
  let found = null;
  if (/server/i.test(type)) found = 'Windows Server';
  else if (arch === 'ia32' && !env.PROCESSOR_ARCHITEW6432) found = '32-bit Windows';
  else if (build && Number(build) < MIN_BUILD) found = `Windows build ${Number(build)}`;
  return found ? { ok: false, found, message: `${required(name)} This computer has ${found}.` } : { ok: true };
}

/**
 * Call first thing in the main process, and stop there when it answers true. A portable .exe has no installer to turn the
 * computer away, so it says so itself and closes with EXIT_CODE. An installed copy is never stopped here: whatever is
 * already on a computer keeps working. RECON_SYSTEM_CHECK_QUIET (for tests) leaves out the message box, which would
 * wait for a click.
 */
function refusePortable({ app, dialog, name = app.getName(), env = process.env, ...system }) {
  if (!env.PORTABLE_EXECUTABLE_DIR) return false;
  const result = checkSystem({ name, env, ...system });
  if (result.ok) return false;
  if (!env.RECON_SYSTEM_CHECK_QUIET) dialog.showErrorBox(name, result.message);
  app.exit(EXIT_CODE);
  return true;
}

module.exports = { checkSystem, refusePortable, MIN_BUILD, EXIT_CODE };
