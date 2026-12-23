'use strict';
// The help pages (help/*.md at the top of the app), read for the Help window. A page's title is its first "# " line.
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..', '..', 'help');

function helpPages(dir = DIR) {
  let names; try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch { return []; }
  return names.map((n) => {
    const text = fs.readFileSync(path.join(dir, n), 'utf8').replace(/\r\n/g, '\n');
    return { id: n.replace(/\.md$/, ''), title: (text.match(/^# (.+)$/m) || [null, n])[1], text };
  });
}

module.exports = { helpPages };
