'use strict';
// Update checks: off until the person says yes ("sends nothing unless you say yes"). This file is the one place that decides whether the app
// may talk to GitHub, and what it may say:
//  - with the setting off, nothing is sent. A button "Check now" is a yes for that one check: it reads the list of releases and tells the person
//    what it found (no download, no timer);
//  - with the setting on, the shared updater (recon-core) checks after start and then every six hours, downloads in the background where the build
//    can replace itself (installed Windows app, Linux AppImage) and otherwise only tells;
//  - the only addresses ever allowed are GitHub's: the releases list and the release files. A request carries the app's name and version, nothing else.
// What the updater does and does not do is in recon-core's docs/updater.md.
const OWNER = 'neogentrics', REPO = 'rt-abacus';
const HOSTS = /^https:\/\/(api\.github\.com|github\.com|[a-z0-9-]+\.githubusercontent\.com)\//i;
const HOST_RULES = 'MAP * ~NOTFOUND, EXCLUDE api.github.com, EXCLUDE github.com, EXCLUDE *.githubusercontent.com, EXCLUDE www.ecb.europa.eu, EXCLUDE open.er-api.com, EXCLUDE cdn.jsdelivr.net'; // the last three: exchange rates (rates.js decides when)

function makeUpdates({ settings, Updater, send, env = process.env, manualMs = 90000, now = Date.now }) {
  let updater = null, started = false, manualUntil = 0, status = { state: 'idle' };
  const off = () => !!env.RTABACUS_DISABLE_UPDATES;
  const get = () => {
    if (!updater) updater = new Updater((s) => { status = s; send(s); }, { owner: OWNER, repo: REPO, userAgent: 'RTAbacus', appName: 'RT Abacus', disableEnv: 'RTABACUS_DISABLE_UPDATES' });
    return updater;
  };
  const enabled = () => !off() && settings.get().updateChecks === true;
  return {
    HOSTS, HOST_RULES,
    /** May this request go out? Only GitHub, and only when the setting is on or one "Check now" is in progress. */
    allows(url) { return !off() && HOSTS.test(String(url)) && (settings.get().updateChecks === true || now() < manualUntil); },
    enabled,
    /** After the app is ready, and again when the person turns checking on. */
    start() { if (started || !enabled()) return; started = true; get().start(); },
    status: () => ({ ...status, enabled: enabled(), disabledByEnv: off() }),
    /** The person pressed "Check now" (or chose Help, Check for Updates). */
    async check() {
      if (off()) return { state: 'off' };
      if (!enabled()) manualUntil = now() + manualMs;
      const r = await get().check({ silent: false });
      if (!enabled()) manualUntil = 0;
      if (r.state === 'available' || r.state === 'downloading') { status = r; send(r); }
      return r;
    },
    installNow: () => (updater ? updater.installNow() : false),
    cancelRestart: () => { if (updater) updater.cancelRestart(); },
    pageUrl: () => (status.url && HOSTS.test(status.url) ? status.url : `https://github.com/${OWNER}/${REPO}/releases/latest`),
    /** For tests: say what the updater reported. */
    _emit(s) { status = s; send(s); },
  };
}
module.exports = { makeUpdates, HOSTS, HOST_RULES, OWNER, REPO };
