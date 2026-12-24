'use strict';
// The recovery key's text file. The save window has already asked before replacing, so an earlier copy is written over.
// A books file never is, whatever it is called: that would destroy the books.
const nodeFs = require('node:fs');

function writeKeyNote(file, text, fs = nodeFs) {
  const head = Buffer.alloc(4);
  try { const fd = fs.openSync(file, 'r'); try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); } } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (head.toString('latin1') === 'RTAB') throw Object.assign(new Error('That is a books file. Choose another name for the recovery key.'), { code: 'is_books' });
  fs.writeFileSync(file, text, 'utf8');
}

module.exports = { writeKeyNote };
