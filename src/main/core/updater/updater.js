'use strict';
// One updater for every Recon Towers app, built from RT Markdown Reader's. It checks the app's GitHub Releases.
//  - Installed Windows app (NSIS) and Linux AppImage: electron-updater downloads the update in the background
//    and the person gets "Restart to update".
//  - Portable .exe and unsigned macOS builds can't replace themselves, so they are told a new version exists and
//    given the download page.
// What is the app's own is passed in (`options`): where its releases are, how it names itself, and the switch that
// turns updates off. Nothing here reaches the network by itself in a test: `electron` and `loadAutoUpdater` can be
// handed in.
const { compareVersions: defaultCompare } = require('./version');
const { safeLogger } = require('./safe-logger');
const { checkSystem } = require('../system-check/system-check');

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 8000;

// GitHub allows only so many questions an hour from one address, and answers 403 or 429 after that.
const BUSY = 'Could not check for updates just now. Please try again later.';
const isBusy = (status) => status === 403 || status === 429;

/** Can this build replace itself? An installed Windows app and a Linux AppImage can; a portable .exe, a .deb and a Mac can't. */
function canSelfUpdate({ platform = process.platform, env = process.env } = {}) {
  if (platform === 'win32') return !env.PORTABLE_EXECUTABLE_DIR;
  if (platform === 'linux') return !!env.APPIMAGE;
  return false;
}

class Updater {
  /**
   * @param {(status: { state: string, version?: string, url?: string, message?: string, reason?: string }) => void} onStatus
   * @param {object} options
   * @param {string} options.owner  GitHub owner of the releases
   * @param {string} options.repo   GitHub repository of the releases
   * @param {string} [options.userAgent]    the app's name for the releases page request; the version is added ("MyApp/0.2.0")
   * @param {string} [options.appName]      the app's name as a person reads it, for the message on an unsupported computer
   * @param {string|string[]} [options.disableEnv]  name(s) of environment variables that turn updates off when set
   * @param {(a: string, b: string) => number} [options.compareVersions]  replaces the built-in comparison
   * @param {(autoUpdater: object) => void} [options.configure]  the app's own settings on electron-updater, run after the defaults
   * @param {number} [options.firstCheckMs]  wait before the first check (8 s)
   * @param {number} [options.checkEveryMs]  wait between checks (6 h)
   * @param {{ app: object, net: object }} [options.electron]  for tests; the real one is used otherwise
   * @param {() => object} [options.loadAutoUpdater]  for tests; electron-updater's `autoUpdater` otherwise
   * @param {{ platform?: string, env?: object }} [options.system]  for tests; this computer otherwise
   */
  constructor(onStatus, options = {}) {
    const { owner, repo } = options;
    if (!owner || !repo) throw new Error('Updater needs options.owner and options.repo');
    this.onStatus = onStatus;          // ({ state, version, url, message }) => void
    this.options = options;
    this.owner = owner;
    this.repo = repo;
    this.releasesUrl = `https://github.com/${owner}/${repo}/releases/latest`;
    this.compare = options.compareVersions || defaultCompare;
    this.system = options.system || {};
    this.electron = options.electron || require('electron');
    this.status = { state: 'idle' };
    this.autoUpdater = null;
    this.restart = false;              // Restart to update was chosen, and the app is on its way out
  }

  /** Has the person (or a test) turned updates off with the app's environment switch? */
  disabled() {
    const env = this.system.env || process.env;
    return [].concat(this.options.disableEnv || []).some((name) => env[name]);
  }

  /** On a computer the app doesn't support, the status that says why; otherwise null. */
  unsupported() {
    const name = this.options.appName || this.options.userAgent || this.repo;
    const result = checkSystem({ name, ...this.system });
    return result.ok ? null : { state: 'unsupported', message: result.message };
  }

  start() {
    const { app } = this.electron;
    // An unsupported computer keeps the copy it has: nothing is asked for, downloaded or installed there.
    if (!app.isPackaged || this.disabled() || this.unsupported()) return;
    if (canSelfUpdate(this.system)) {
      try {
        this.autoUpdater = (this.options.loadAutoUpdater || (() => require('electron-updater').autoUpdater))();
        this.autoUpdater.logger = safeLogger();       // the library's own logger writes to the console, which may be a closed pipe
        this.autoUpdater.autoDownload = true;
        this.autoUpdater.autoInstallOnAppQuit = true;
        this.options.configure?.(this.autoUpdater);
        this.autoUpdater.on('update-available', (i) => this.emit({ state: 'downloading', version: i.version }));
        this.autoUpdater.on('update-downloaded', (i) => this.emit({ state: 'ready', version: i.version }));
        this.autoUpdater.on('error', (e) => { this.lastError = e; });
        app.on('will-quit', () => this.installAfterQuit());
      } catch { this.autoUpdater = null; }
    }
    setTimeout(() => this.check({ silent: true }), this.options.firstCheckMs ?? FIRST_CHECK_MS).unref?.();
    setInterval(() => this.check({ silent: true }), this.options.checkEveryMs ?? CHECK_EVERY_MS).unref?.();
  }

  emit(status) {
    this.status = status;
    this.onStatus(status);
  }

  /** Returns a status object; with silent=false the caller shows "up to date" etc. */
  async check({ silent = false } = {}) {
    const no = this.unsupported();
    if (no) return no;
    const { app, net } = this.electron;
    const current = app.getVersion();
    try {
      if (this.autoUpdater) {
        const res = await this.autoUpdater.checkForUpdates();
        const latest = res?.updateInfo?.version;
        if (latest && this.compare(latest, current) > 0) return this.status.state === 'ready' ? this.status : { state: 'downloading', version: latest };
        return { state: 'current', version: current };
      }
      // A test build (0.2.0-alpha.1) is told about test builds too; /releases/latest never lists them.
      const test = /^v?\d+(\.\d+)*-/.test(current);
      const api = `https://api.github.com/repos/${this.owner}/${this.repo}/releases`;
      const res = await net.fetch(test ? `${api}?per_page=10` : `${api}/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `${this.options.userAgent || this.repo}/${current}` },
      });
      let rel;
      if (isBusy(res.status)) rel = await this.fromWebsite(test, current);
      else {
        if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
        const body = await res.json();
        rel = test ? (Array.isArray(body) ? body.find((r) => r && !r.draft) : null) : body;
      }
      if (rel && this.compare(rel.tag_name, current) > 0) {
        const s = { state: 'available', version: String(rel.tag_name).replace(/^v/, ''), url: rel.html_url || this.releasesUrl };
        this.emit(s);
        return s;
      }
      return { state: 'current', version: current };
    } catch (err) {
      if (silent) return { state: 'error' };
      if (isBusy(err?.statusCode)) return { state: 'error', reason: 'busy', message: BUSY };
      return { state: 'error', message: String(err?.message || err) };
    }
  }

  /**
   * The newest release as GitHub's own pages name it. They do not count against the hourly limit, so this is asked when the
   * API has refused. The page of the latest release leaves test builds out, as the API's does; the feed has them all.
   */
  async fromWebsite(test, current) {
    const busy = () => Object.assign(new Error(BUSY), { statusCode: 403 });
    const site = `https://github.com/${this.owner}/${this.repo}/releases`;
    let page;
    try {
      const res = await this.electron.net.fetch(test ? `${site}.atom` : `${site}/latest`, { headers: { 'User-Agent': `${this.options.userAgent || this.repo}/${current}` } });
      if (!res.ok) throw busy();
      page = await res.text();
    } catch { throw busy(); }
    const address = (test ? /<link\b[^>]*\bhref="([^"]*\/releases\/tag\/[^"]+)"/ : /<meta property="og:url" content="([^"]*\/releases\/tag\/[^"]+)"/).exec(page)?.[1];
    const name = address?.split('/releases/tag/')[1];
    let tag = '';
    try { tag = decodeURIComponent(name || ''); } catch { /* not a tag */ }
    if (!/^v?\d+(\.\d+)*(-[0-9A-Za-z.-]+)?$/.test(tag)) throw busy();      // only a version is taken from the page, never an address
    return { tag_name: tag, html_url: `${site}/tag/${tag}` };
  }

  /**
   * Restart to update: quit first, which asks about unsaved edits, and start the installer only once every window has
   * closed. quitAndInstall() on its own starts the installer before those questions, and the installer closes the app.
   */
  installNow() {
    if (this.autoUpdater && this.status.state === 'ready') {
      this.restart = true;
      setImmediate(() => this.electron.app.quit());
      return true;
    }
    return false;
  }

  /** Someone chose to keep a window open: a later quit is an ordinary quit, which doesn't reopen the app. */
  cancelRestart() {
    this.restart = false;
  }

  /** Call from `will-quit` (start() does when the build can replace itself). */
  installAfterQuit() {
    if (!this.restart) return;
    this.restart = false;
    this.electron.app.releaseSingleInstanceLock();      // the new version is about to start
    this.autoUpdater.quitAndInstall(true, true);        // silent: no installer screens, then reopen
  }
}

module.exports = { Updater, canSelfUpdate, compareVersions: defaultCompare };
