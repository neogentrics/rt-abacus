'use strict';
// The shared update notice (core/update-notice/, copied unchanged from recon-core) is written as a Node module and ends with
// `module.exports = …`. The page's own code is an ES module, so these two small scripts give it somewhere to put that and take it back:
// this makes `module`, the notice runs, update-after.js keeps what it exported as `RTUpdate` and removes `module` again.
window.module = { exports: {} };
