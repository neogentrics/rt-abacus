'use strict';
// See update-before.js. After this, the page has `RTUpdate.createUpdateNotice` and no global `module`.
window.RTUpdate = window.module.exports;
delete window.module;
