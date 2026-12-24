'use strict';
// The shared form guard (core/close-guard/forms.js, copied unchanged from recon-core) is written as a Node module. update-before.js
// made `module`; this keeps what the guard exported as `RTForms` and leaves `module` empty for the update notice that follows.
window.RTForms = window.module.exports;
window.module.exports = {};
