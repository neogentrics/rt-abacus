// What the page knows. Nothing here is a secret: the app never sends the passphrase, the file key or the file's bytes. The recovery key is
// held here only between "made" and "confirmed", for the one screen that shows it.
export const state = {
  info: null,            // { state: 'locked'|'unlocked', fileName, dirty, saveError, recoveryPending, keychain, ... }
  locale: 'en-US', settings: null, version: '',
  currencies: [], lists: null,
  books: null,           // { users, ledgers, accounts, categories, today } while unlocked
  recent: [],            // [{ index, name, folder, missing }]: no full paths
  chosen: null,          // { name, remembered } for the file being unlocked
  recoveryKey: null,
  rows: { rows: [], total: 0 },
  ui: { screen: 'welcome', step: 1, message: '', ledgerId: null, accountId: null, text: '', showVoid: false, limit: 200, selected: null, view: 'tx', month: null },
};
// Set by app.js, so a screen can ask for a redraw without importing it (which would be circular).
export const hooks = { render: () => {}, refreshBooks: async () => {}, refreshRows: async () => {}, start: async () => {} };
