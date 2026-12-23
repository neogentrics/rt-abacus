'use strict';
// Where new books are first offered, and whether a folder is one that a cloud service copies away.
const SYNCED = /[\\/](OneDrive[^\\/]*|Dropbox|Google Drive|iCloud ?Drive|Mobile Documents)([\\/]|$)/i;
const isSynced = (p) => SYNCED.test(String(p));
/** Documents, unless it is copied to a cloud: then the home folder, so "kept on your own computer" is true unless the person chooses otherwise. */
const defaultFolder = ({ documents, home }) => (isSynced(documents) ? home : documents);
module.exports = { isSynced, defaultFolder };
