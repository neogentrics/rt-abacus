// The folder side of added fonts, for an Electron app's main process (or any Node program): the storage fonts-user.js asks for,
// kept as plain font files in one folder, e.g. path.join(app.getPath('userData'), 'fonts').
// Each font is one file named after its family: "My Font.woff2". Nothing here uses the network.
//
//   const storage = createFolderStorage(path.join(app.getPath('userData'), 'fonts'));
//   // expose list / read / write / remove to the page over IPC, and hand fonts-user.js an object that calls them.

import fs from 'node:fs';
import path from 'node:path';
import { USER_FONT_FORMATS, USER_FONT_MAX_COUNT, checkFontFile, extensionOf, familyNameFor } from './fonts-user.js';

// A file name that is a font name and nothing else: no folders, no leading dot, no odd characters.
const SAFE_ID = /^[\p{L}\p{N}][\p{L}\p{N} .]*\.(woff2|woff|ttf|otf)$/u;

export function createFolderStorage(dir) {
  const folder = path.resolve(dir);
  const fileFor = (id) => {
    if (typeof id !== 'string' || !SAFE_ID.test(id) || id.length > 80) throw new Error('That is not the name of an added font.');
    const file = path.join(folder, id);
    if (path.dirname(file) !== folder) throw new Error('That is not the name of an added font.');
    return file;
  };
  return {
    folder,
    async list() {
      if (!fs.existsSync(folder)) return [];
      const out = [];
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        if (!entry.isFile() || !SAFE_ID.test(entry.name)) continue;
        const format = extensionOf(entry.name);
        if (!USER_FONT_FORMATS.includes(format)) continue;
        out.push({ id: entry.name, family: familyNameFor(entry.name), format, size: fs.statSync(path.join(folder, entry.name)).size });
      }
      return out.sort((a, b) => a.family.localeCompare(b.family));
    },
    async read(id) { return new Uint8Array(fs.readFileSync(fileFor(id))); },
    async write(meta, bytes) {
      const file = fileFor(meta.id);
      checkFontFile({ name: meta.id, bytes });                       // checked again here: the page is not trusted to have done it
      if (!fs.existsSync(file) && (await this.list()).length >= USER_FONT_MAX_COUNT) throw new Error('Too many added fonts.');
      fs.mkdirSync(folder, { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, bytes);
      fs.renameSync(temp, file);
    },
    async remove(id) { fs.rmSync(fileFor(id), { force: true }); },
  };
}
