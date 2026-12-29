'use strict';
// Every test file requires this first. All that the tests and the app they start put in the temporary folder goes into one folder of this
// run's own, which is removed when the run ends, also when a test has failed.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rtabacus-run-'));
for (const name of ['TMPDIR', 'TEMP', 'TMP']) process.env[name] = root;
process.on('exit', () => { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* a file still held open */ } });
for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.once(signal, () => process.exit(code));
module.exports = root;
