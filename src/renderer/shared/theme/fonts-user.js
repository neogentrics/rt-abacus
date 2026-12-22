// A font the person adds themselves: checked, kept in the app's own data folder, loaded when the app starts.
//
// Nothing here uses the network. A font file is read from the computer, loaded into the page with the FontFace API,
// and kept through a small `storage` the app supplies (fonts-folder.mjs is a ready one for Electron's main process).
// Nothing is uploaded, and the person's font file is never sent anywhere. No imports, so it runs anywhere a page does.
//
//   const fonts = createUserFonts({ storage });             // storage: see the contract below
//   await fonts.loadAll();                                  // at start: puts every added font back
//   const added = await fonts.add({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
//   fonts.use(added.id);                                    // sets data-font="user" and --font-reading; fonts.use(null) clears
//
// storage contract (every method returns a promise):
//   list()                      -> [{ id, family, format, size }]
//   read(id)                    -> Uint8Array
//   write({ id, family, format }, bytes)
//   remove(id)

/** What can be added. Collections (.ttc, .otc) hold several fonts in one file and are not accepted. */
export const USER_FONT_FORMATS = ['woff2', 'woff', 'ttf', 'otf'];
export const USER_FONT_MAX_BYTES = 5 * 1024 * 1024;
export const USER_FONT_MAX_COUNT = 40;

/** The words every app shows beside "Add a font", so the rules read the same everywhere. */
export const USER_FONT_HELP = 'Add a font file: woff2, woff, ttf or otf (not font collections such as .ttc). '
  + 'The file is kept in this app\u2019s own data folder on this computer and is never uploaded. '
  + 'You are responsible for the font\u2019s licence: only add fonts you are allowed to use.';
export const USER_FONT_LICENCE_NOTICE = 'You are responsible for the licence of any font you add.';

/** An error whose message can be shown to the person as it is. `code` says what went wrong. */
export class FontFileError extends Error {
  constructor(code, message) { super(message); this.name = 'FontFileError'; this.code = code; }
}

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/** What a file is, by its first bytes (not its name): 'woff2', 'woff', 'ttf', 'otf', 'collection', or null. */
export function sniffFormat(bytes) {
  if (!bytes || bytes.length < 4) return null;
  const tag = ascii(bytes, 0, 4);
  if (tag === 'wOF2') return 'woff2';
  if (tag === 'wOFF') return 'woff';
  if (tag === 'OTTO') return 'otf';
  if (tag === 'ttcf') return 'collection';
  if (tag === 'true' || (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0)) return 'ttf';
  return null;
}

/** The extension in lower case, without the dot ('' if there is none). */
export const extensionOf = (name) => (/\.([A-Za-z0-9]+)$/.exec(String(name || '')) || [, ''])[1].toLowerCase();

/**
 * The name a font is known by on the page. Letters, numbers, spaces, dots and underscores only, so it can sit
 * inside a CSS font-family without ever being able to close it.
 */
export function familyNameFor(fileName) {
  const base = String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.[^.]*$/, '');
  const name = base.normalize('NFC').replace(/[-_]+/g, ' ').replace(/[^\p{L}\p{N} .]/gu, '').replace(/\s+/g, ' ').replace(/^[ .]+/, '').slice(0, 60).replace(/[ .]+$/, '');
  if (!/[\p{L}\p{N}]/u.test(name)) return 'My font';
  // Windows treats a file called CON.ttf or COM1.otf as a device, not a file, and the name becomes a file name in the data folder.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name.split('.')[0]) ? `${name} font` : name;
}

/** A name not in `taken` already (case aside): "My Font", then "My Font 2", "My Font 3". */
export function uniqueFamily(name, taken) {
  const used = new Set([...taken].map((t) => t.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) if (!used.has(`${name} ${n}`.toLowerCase())) return `${name} ${n}`;
}

/** Whether this file can be added. Returns { format } or throws a FontFileError that says why, in plain words. */
export function checkFontFile({ name, bytes }) {
  const ext = extensionOf(name);
  if (ext === 'ttc' || ext === 'otc') throw new FontFileError('collection', 'That is a font collection (several fonts in one file). Add one font at a time: woff2, woff, ttf or otf.');
  if (!USER_FONT_FORMATS.includes(ext)) throw new FontFileError('format', `That file is not one we can use. Add a woff2, woff, ttf or otf file.`);
  if (!bytes || bytes.length === 0) throw new FontFileError('empty', 'That file is empty.');
  if (bytes.length > USER_FONT_MAX_BYTES) throw new FontFileError('size', `That font is larger than ${USER_FONT_MAX_BYTES / 1024 / 1024} MB.`);
  const found = sniffFormat(bytes);
  if (found === 'collection') throw new FontFileError('collection', 'That is a font collection (several fonts in one file). Add one font at a time: woff2, woff, ttf or otf.');
  // A .ttf may hold CFF outlines and a .otf TrueType ones, so those two are told apart by the file's contents only loosely.
  const sameKind = found === ext || (['ttf', 'otf'].includes(found) && ['ttf', 'otf'].includes(ext));
  if (!sameKind) throw new FontFileError('mismatch', `That file is named .${ext} but is not a ${ext.toUpperCase()} font, so it was not added.`);
  return { format: found === 'ttf' || found === 'otf' ? ext : found };
}

const toBytes = async (file) => {
  // { name, bytes } as given, or a File: a File's own .bytes is a method in newer browsers, so only real bytes are taken as they are.
  if (file.bytes instanceof Uint8Array) return file.bytes;
  if (file.bytes instanceof ArrayBuffer) return new Uint8Array(file.bytes);
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
  throw new FontFileError('empty', 'That file could not be read.');
};

/** A storage that keeps fonts in memory: for tests, and for a preview that must not write anything. */
export function memoryStorage() {
  const items = new Map();
  return {
    async list() { return [...items.values()].map(({ meta, bytes }) => ({ ...meta, size: bytes.length })); },
    async read(id) { return items.get(id).bytes; },
    async write(meta, bytes) { items.set(meta.id, { meta: { ...meta }, bytes: new Uint8Array(bytes) }); },
    async remove(id) { items.delete(id); },
  };
}

/** The set of fonts a person has added. `doc` and `FontFaceClass` can be given for tests. */
export function createUserFonts({ storage, doc = globalThis.document, FontFaceClass = globalThis.FontFace } = {}) {
  if (!storage) throw new Error('createUserFonts needs a storage');
  const loaded = new Map();     // id -> FontFace

  async function load(family, bytes) {
    const face = new FontFaceClass(`"${family}"`, bytes, { display: 'swap' });
    try { await face.load(); } catch { throw new FontFileError('unreadable', 'That file could not be read as a font. It may be damaged.'); }
    doc.fonts.add(face);
    return face;
  }

  return {
    /** What has been added: [{ id, family, format, size }]. */
    list: () => storage.list(),

    /** At start: put every added font back. A file that no longer loads is skipped, and reported in `.skipped`. */
    async loadAll() {
      const items = await storage.list();
      const skipped = [];
      for (const item of items) {
        if (loaded.has(item.id)) continue;
        try { loaded.set(item.id, await load(item.family, await storage.read(item.id))); } catch (error) { skipped.push({ ...item, reason: error.message }); }
      }
      return { loaded: items.length - skipped.length, skipped };
    },

    /** Add a font: { name, bytes } (or a File). Checks it, makes sure the page can read it, keeps it, and returns { id, family, format }. */
    async add(file) {
      const bytes = await toBytes(file);
      const { format } = checkFontFile({ name: file.name, bytes });
      const items = await storage.list();
      if (items.length >= USER_FONT_MAX_COUNT) throw new FontFileError('count', `You can add up to ${USER_FONT_MAX_COUNT} fonts. Remove one first.`);
      const family = uniqueFamily(familyNameFor(file.name), items.map((i) => i.family));
      const face = await load(family, bytes);
      const meta = { id: `${family}.${format}`, family, format };
      try { await storage.write(meta, bytes); } catch (error) { doc.fonts.delete(face); throw error; }
      loaded.set(meta.id, face);
      return meta;
    },

    /** Take a font away: from the page and from the data folder. */
    async remove(id) {
      const face = loaded.get(id);
      if (face) doc.fonts.delete(face);
      loaded.delete(id);
      await storage.remove(id);
      const style = doc.documentElement.style;
      if (face && style.getPropertyValue('--font-reading').includes(`"${face.family.replace(/"/g, '')}"`)) this.use(null);
    },

    /** Read with this font (id from list/add), or with the app's own again (null). Returns the family or null. */
    use(id) {
      const root = doc.documentElement;
      const face = id ? loaded.get(id) : null;
      if (!face) {
        if (root.dataset.font === 'user') delete root.dataset.font;
        root.style.removeProperty('--font-reading');
        return null;
      }
      const family = face.family.replace(/"/g, '');
      root.dataset.font = 'user';
      root.style.setProperty('--font-reading', `"${family}", var(--font-sans)`);
      return family;
    },
  };
}
