'use strict';
// A pretend protected store inside a running app, for test screens that have no keyring (xvfb on Linux). It protects nothing: the
// real one is the computer's own. Call it after every launch that needs it.
module.exports = (app) => app.evaluate(({ safeStorage }) => {
  safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
  safeStorage.isAsyncEncryptionAvailable = async () => true;
  safeStorage.encryptStringAsync = async (text) => Buffer.from(`v11${Buffer.from(text, 'utf8').toString('base64')}`);
  safeStorage.decryptStringAsync = async (bytes) => ({ result: Buffer.from(bytes.subarray(3).toString(), 'base64').toString('utf8') });
});
