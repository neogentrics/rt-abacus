'use strict';
/**
 * A logger for a library that wants one (electron-updater's `logger`). It writes to the console, and never throws:
 * the library's own logger does throw when the console is a closed pipe (an app started from a desktop icon).
 */
function safeLogger(sink = console) {
  const make = (level) => (...args) => { try { sink[level]?.(...args); } catch { /* the output is gone: nothing to tell */ } };
  return { info: make('info'), warn: make('warn'), error: make('error'), debug: make('debug') };
}

module.exports = { safeLogger };
