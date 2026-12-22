# Changelog

All notable changes to RT Abacus are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

Nothing released yet. The roadmap lists what is planned.

### Added (0.2.0 alpha, in progress)
- The app window: welcome, make new books, unlock, recovery key screens; accounts, categories, transactions with splits, transfers (also between currencies), void and undo, search; several sets of books in one file (personal and business kept apart); settings with the shared look picker.
- The locked file (`.rtlg`): scrypt and AES-256-GCM, passphrase and recovery key, safe saves with three backups, idle lock, optional remember-on-this-PC through the OS keychain.
- The page can only ask the main process for a fixed list of things; it has no file, network or Node access.
- Tests: 26 unit tests and a 17-step end-to-end run in the real window.
