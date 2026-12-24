'use strict';
// The app's own small settings file (in its own folder, never inside a person's books): recent files, the look, the quiet time before
// locking, whether the not-financial-advice notice has been read, and whether the person said yes to update checks (off until they do). Every value is checked when read and when set; an unreadable or
// odd file falls back to the defaults and is never trusted.
const path = require('node:path');
const { validateProfile } = require('./modules/recon-import/import.js');

const MAX_RECENT = 8, FILE = 'settings.json';
const DEFAULTS = Object.freeze({ recent: [], templates: [], idleMinutes: 10, noticeAccepted: false, updateChecks: false, textSize: 'normal', rateUpdates: false, totalCurrency: '', seenVersion: '', importMappings: {}, choice: { theme: 'dark', look: 'solid', crystal: false, font: 'theme' }, autoTheme: true });
const THEME_ID = /^[a-z0-9][a-z0-9-]{0,40}$/, FONT_ID = /^(theme|sans|serif|mono|[a-z0-9][a-z0-9-]{0,40}|user:[^\u0000-\u001f/\\]{1,80})$/;

function clean(raw) {
  const out = JSON.parse(JSON.stringify(DEFAULTS)); if (!raw || typeof raw !== 'object') return out;
  if (Array.isArray(raw.recent)) out.recent = [...new Set(raw.recent.filter((p) => typeof p === 'string' && p.length > 0 && p.length < 1024 && /\.rtlg$/i.test(p)))].slice(0, MAX_RECENT);
  // Excel templates used before, offered again: only the app writes these
  if (Array.isArray(raw.templates)) out.templates = [...new Set(raw.templates.filter((p) => typeof p === 'string' && p.length > 0 && p.length < 1024 && /\.xlsx$/i.test(p)))].slice(0, 5);
  if (Number.isInteger(raw.idleMinutes) && raw.idleMinutes >= 0 && raw.idleMinutes <= 240) out.idleMinutes = raw.idleMinutes;
  if (typeof raw.noticeAccepted === 'boolean') out.noticeAccepted = raw.noticeAccepted;
  if (typeof raw.updateChecks === 'boolean') out.updateChecks = raw.updateChecks;
  if (typeof raw.rateUpdates === 'boolean') out.rateUpdates = raw.rateUpdates;
  if (typeof raw.totalCurrency === 'string' && /^([A-Z]{3})?$/.test(raw.totalCurrency)) out.totalCurrency = raw.totalCurrency;
  if (typeof raw.autoTheme === 'boolean') out.autoTheme = raw.autoTheme;
  if (['normal', 'large', 'larger'].includes(raw.textSize)) out.textSize = raw.textSize;
  // which column is which, for each kind of statement file: keyed by a mark of its headings, at most 20, the newest kept
  if (raw.importMappings && typeof raw.importMappings === 'object') for (const [k, v] of Object.entries(raw.importMappings).slice(-20)) if (/^[0-9a-f]{24}$/.test(k)) { try { out.importMappings[k] = validateProfile(v); } catch { /* left out */ } }
  // the version whose notes were last shown: only the app writes it
  if (typeof raw.seenVersion === 'string' && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]{1,30})?$/.test(raw.seenVersion)) out.seenVersion = raw.seenVersion;
  const c = raw.choice; if (c && typeof c === 'object') { if (typeof c.theme === 'string' && THEME_ID.test(c.theme)) out.choice.theme = c.theme; if (typeof c.look === 'string' && THEME_ID.test(c.look)) out.choice.look = c.look; if (typeof c.crystal === 'boolean') out.choice.crystal = c.crystal; if (['light', 'dark', 'auto'].includes(c.mode)) out.choice.mode = c.mode; if (typeof c.font === 'string' && FONT_ID.test(c.font)) out.choice.font = c.font; }
  return out;
}

function makeSettings({ dir, fsApi = require('node:fs') }) {
  const file = path.join(dir, FILE); let value;
  const load = () => { try { value = clean(JSON.parse(fsApi.readFileSync(file, 'utf8'))); } catch { value = clean(null); } return value; };
  const save = () => { const tmp = `${file}.tmp`; fsApi.mkdirSync(dir, { recursive: true }); fsApi.writeFileSync(tmp, JSON.stringify(value, null, 2)); fsApi.renameSync(tmp, file); };
  const fresh = !fsApi.existsSync(file); // no settings yet: a first run, not an update
  load();
  return {
    fresh,
    setSeenVersion(v) { value = clean({ ...value, seenVersion: v }); save(); },
    get: () => JSON.parse(JSON.stringify(value)),
    set(patch) { // only these can be set from outside; a bad value is ignored and the old one stays
      const next = { ...value, choice: { ...value.choice } }; patch = patch && typeof patch === 'object' ? patch : {};
      for (const k of ['idleMinutes', 'noticeAccepted', 'autoTheme', 'updateChecks', 'textSize', 'rateUpdates', 'totalCurrency']) if (k in patch && clean({ [k]: patch[k] })[k] === patch[k]) next[k] = patch[k];
      if (patch.choice && typeof patch.choice === 'object') for (const k of ['theme', 'mode', 'look', 'crystal', 'font']) if (k in patch.choice && clean({ choice: { [k]: patch.choice[k] } }).choice[k] === patch.choice[k]) next.choice[k] = patch.choice[k];
      value = clean(next); save(); return JSON.parse(JSON.stringify(value));
    },
    mapping: (key) => (value.importMappings[key] ? JSON.parse(JSON.stringify(value.importMappings[key])) : null),
    saveMapping(key, profile) { const rest = { ...value.importMappings }; delete rest[key]; value = clean({ ...value, importMappings: { ...rest, [key]: profile } }); save(); },
    addTemplate(p) { value = clean({ ...value, templates: [p, ...value.templates.filter((x) => x !== p)] }); save(); },
    addRecent(p) { value = clean({ ...value, recent: [p, ...value.recent.filter((x) => x !== p)] }); save(); },
    removeRecent(p) { value = clean({ ...value, recent: value.recent.filter((x) => x !== p) }); save(); },
  };
}

module.exports = { makeSettings, clean, DEFAULTS, MAX_RECENT };
