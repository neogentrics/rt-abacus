# RT Abacus roadmap

A budget and money tracker for Windows, macOS and Linux, with a personal mode and a business mode in one app. Phone app later. This file is the master list of every version and feature. The online roadmap page is built from it (`node docs/roadmap-page/build.mjs`), so change this file first.

Marks: `[ ]` planned, `[~]` being built, `[x]` done, `[?]` proposed and not yet agreed. No dates are promised. Bugs come before new features. The shared modules (see "Shared modules") are built and tagged first, then the app is assembled from them.

## Order of work: personal first
The personal side is finished and working completely before the business side is built out (decided 23 December 2026). Business features are not dropped: each one waits until the work reaches it.

- Built now and used by both: locked file, accounts, transactions, categories, bills, calendar, jobs and pay, other currencies. A second set of books marked business can already be made and works the same way.
- Waiting for the business side: everything in v0.8 (choosing personal or business on opening, business categories, money paid to yourself, self-employed gig income, the split screen, the notice on business reports), the business profit and loss and business workbooks in v0.9, and royalties into a business in v1.1.
- The starter categories are for personal books only until business categories are built.

## v0.1 | Step zero: prove it
Status: done except three checks that need things only the owner has (real bank exports, a Mac, a repo with releases)
Goal: Measure the risky parts before building the app. Nothing is released.

- [x] Check recon-core and recon-theme 0.7.0 for the app stack, updater, theme picker and any chart or spreadsheet code that already exists, so nothing is built twice (recon-core already has the updater, update card and the safe-write and sync-folder pieces; no chart or spreadsheet module; Electron 45 has scrypt built in but NOT Argon2id)
- [x] Encrypted file prototype: passphrase to key with scrypt (Argon2id was tried: it does not run inside Electron), AES-256-GCM in chunks, key slots for passphrase and recovery key, safe save (write new file, then swap), timed on an old PC and a new one (128 MiB (scrypt): 0.5 s on a new PC, 0.9 s on an old one, measured inside Electron)
- [x] Break tests on the prototype: wrong passphrase, one flipped bit, truncated file, power cut in the middle of a save. Each must refuse cleanly and never open half a file (every flipped byte, every cut length and every save cut-off refused cleanly; 32 tests pass on Linux and Windows)
- [x] Money maths prototype: whole numbers in the smallest unit for currencies with 0, 2, 3 and 4 decimals, rounding, splitting an amount so the parts add back exactly (165 currencies from the official list; found and fixed a typed-number bug)
- [x] Schedule engine prototype checked against 200 hand-written dates (month end, leap day, every two weeks across New Year, weekend moves, a pay date that slides) (4,000 random rules match an independent date library, 0 disagreements)
- [x] Rates check: read the ECB daily file and its history file, list exactly which currencies it covers, then choose and read the terms of a second source for the rest (the ECB covers only 30 currencies, so a second source is required)
- [ ] Statement import check on real bank exports (CSV and OFX), kept private and never committed (needs real bank exports)
- [x] Excel check: write a workbook with live formulas and open it in Excel and LibreOffice (Excel 16 and LibreOffice both calculate every formula correctly; dates need column widths)
- [ ] OS keychain check on Windows, macOS and Linux: confirm each really protects the remembered key, and say no on a system that only fakes it (Windows works; Linux with no keyring fakes it, so the app must say no; macOS still to test)
- [ ] Prove an update end to end on a throwaway build, same model as the Reader (waits for a repo with releases; proved with the first 0.2 build)
- [x] Licence list for every library and font, read before any is added (one package with no licence field still to read; the ECB and SIX data terms still to read)

## v0.2 | Alpha: the locked file
Status: in progress (the app runs and passes its tests on Windows and Linux; Windows and Linux packages build; the Mac run, the first real update and an installer run-through are still to do)
Goal: Make a ledger file, lock it, open it, and put money in it by hand.

- [~] The updater is in the very first build testers install (the shared updater and update card from recon-core 0.7.0 are in, and nothing is sent unless the person says yes; tested with a stand-in updater, so the first real update still has to be proved on a release)
- [x] First run: choose a passphrase, see the recovery key once, print it or save it, confirm you did (tested in the real window)
- [x] Open, lock and auto-lock after idle time; wrong passphrase gives a plain message and a delay (all tested in the real window, the idle lock with the real timer)
- [x] Open an earlier copy: the safe save keeps three, and a damaged file can be replaced by one after the passphrase proves it opens (the file replaced is kept, never deleted)
- [~] Optional remember-on-this-PC through the OS keychain, off by default, and not offered where the system only fakes a keychain (built and unit tested; real Windows keychain only)
- [x] Check my recovery key button, and the key is checked when the file is made
- [~] A file holds several ledgers and a list of local users from day one (several ledgers work and are tested; the user list is not shown yet)
- [x] Accounts: checking, savings, cash, credit card, loan; starting balances (accounts in other currencies work too)
- [x] Add, edit, split and void transactions by hand; categories; notes; transfers between accounts, also between currencies (voiding keeps the record, as agreed; undo for the last change)
- [x] Not financial advice notice on first run and in About
- [x] Rename, correct, close, reopen and delete accounts; rename, move and delete categories; a starting set of categories for new personal books (from the first full test)
- [x] Preferences and Help use the whole window; text size; a Theme button; File, Close books
- [~] Looks from recon-theme, Windows, macOS and Linux builds (the theme picker works; the Windows installer and portable file and the Linux AppImage, .deb and .tar.gz build, and the portable file, the unpacked Windows app and the AppImage start; the Windows installer has been built and checked but not yet run through an install; the Mac package cannot be built here and still needs a Mac)

## v0.3 | Alpha: bills and the calendar
Status: in progress (built and tested in the real window on Windows; not released)
Goal: Know what is due, and whether the money is there a week early.

- [x] Bills and subscriptions with a repeat rule (weekly, every two weeks, twice a month, monthly, last day, yearly, also every 3 or 6 months and the same weekday each month)
- [x] Calendar and upcoming list; mark paid; skip one; change one without changing the rest (marking paid adds the transaction)
- [x] Funds-ready warning: tell me when the account will not hold the bill, with each bill's own number of days before it is due
- [x] Yearly bills turned into a monthly set-aside amount
- [x] Weekend and holiday move rules (pay before or after); holidays are the ones you list
- [x] Add the usual bank holidays (United States, England and Wales, euro payment days) when the books are made or later
- [x] Press a day on the calendar to add a bill or a transaction on it; paid and skipped bills say so

## v0.4 | Alpha: jobs and pay
Status: in progress (built and tested on Windows; not released)
Goal: Type in a week's shifts and see what the pay will be and the day it lands.

- [x] Enter a week of shifts at once by start and end times, with night hours worked out from the job's night times
- [x] Jobs: one to many, hourly, salary, per job (gig) and tips
- [x] Overtime over 40 hours in a week and a night or shift extra, each switchable per job
- [x] Pay period, pay day and the delay between them
- [x] Payout choice per job: direct deposit, or instant pay with its fee (flat or percent, per job)
- [x] Expected pay shows on the calendar; match it to the real deposit and see the difference; press it there to say it arrived
- [x] Pay is gross; take-home is the amount you enter or a percent you set. No tax is worked out here

## v0.5 | Alpha: other currencies
Status: in progress (built and tested; not released)
Goal: Money in any currency, shown as it was earned.

- [x] Every amount keeps its own currency and the rate of that day
- [x] Daily refresh from the ECB (its 90-day file for the first run), a second source for the rest, at most once a day, plus a Refresh button
- [x] Every stored rate says which source and which date it came from; the second source's attribution is shown
- [x] Works offline from the saved rates; the screen says how old they are
- [x] Type a rate by hand when the real one differed
- [x] Totals in a currency you pick, with the original amounts one click away

## v0.6 | Beta: statement import
Status: in progress (built and tested; not released, and not yet tried on a real bank file)
Goal: Bring in what the bank already knows. No bank linking.

- [x] Import CSV with a column mapping that is saved per bank
- [x] Import OFX and QFX
- [x] Skip what is already there, and show the near matches for you to decide
- [x] A payee gets the category you gave it last time
- [x] Rules you write yourself that put a payee into a category
- [x] Match the two halves of a transfer between your own accounts
- [x] Preview before anything is saved; one step to undo the whole import

## v0.7 | Beta: graphs, budgets and projection
Status: in progress (built and tested; not released, and not yet tried by hand)
Goal: See where the money goes and where it is heading.

- [x] Bar and line charts by category, account, job and month
- [x] Projection of the balance forward from bills and expected pay
- [x] What-if: change a rate, add a bill or drop a job on a copy, and see the line move without touching real data
- [x] Monthly target per category, actual against target
- [x] Charts saved as pictures

## v0.8 | Beta: business mode
Status: in progress (built and tested; not released, and not yet tried by hand)
Goal: Run a business next to your personal money, and see both.

- [x] Asked on open: personal or business (and which business)
- [x] More than one business in one file
- [x] Income and expense categories for a business; money moved to yourself as a transfer
- [x] Self-employed gig income (for example Uber 1099) counted in a business and feeding personal
- [x] Split screen: personal on one side, business on the other
- [x] Not financial advice notice repeated on business reports

## v0.9 | Beta: Excel
Status: in progress (built and tested; not released, and not yet tried by hand)
Goal: Get the numbers out into a spreadsheet.

- [x] Preset workbooks: monthly summary, transactions, bills, pay by job, net worth
- [x] Business profit and loss workbook
- [x] Formulas stay live in the workbook, not pasted numbers, with money rounded to the currency's digits and columns wide enough to read
- [x] Custom templates you can import, filled from named tables
- [x] Business workbook with one sheet per account and a summary sheet
- [x] A clear warning that an exported file is not locked

## v1.0 | Release
Status: planned
Goal: Safe to trust with real money. Released when it is ready.

- [x] File format frozen and written down, with a test that opens every older alpha file
- [x] Backup and restore, with the last few saves kept (File, Save a backup copy, from 0.14)
- [~] Keyboard use and screen reader check on every screen (an automated check of every screen passes in 0.14; not yet tried with a real screen reader)
- [ ] Installers and auto-update proven on all three systems
- [ ] Full break tests on the locked file run again on the final build
- [ ] Help pages written in plain words

## v1.1 | Recon link and royalties
Status: planned
Goal: Book sales from Author Desk land in the right business.

- [ ] Receive per-book sales and royalties from RT Author Desk through the shared Recon link
- [ ] Choose which business and which bank account each book pays into (waits for business mode)
- [ ] Royalties per book and per account, in the currency they were paid in

## v1.2 | Household
Status: proposed
Goal: More than one person on the same file.

- [?] Switch between local users in one file (a view, not a second passphrase)
- [?] Say plainly in the app that everyone with the passphrase can see everything

## v2.0 | Phone app
Status: proposed
Goal: A phone companion. A big jump, so a new major version.

- [?] Android first, then iPhone; how the file reaches the phone is decided before this starts

## v3.0 | Taxes and document vault
Status: proposed
Goal: Later. A big jump.

- [?] Tax estimates and set-aside for self-employed income
- [?] Receipts and documents kept inside the locked file

## Shared modules
Status: planned
Goal: Built and tagged first, in this order. Each stands alone and has its own tests.

| Order | Module | What it does | Needs | Status |
|---|---|---|---|---|
| 1 | recon-money | Whole-number amounts, currency table, rounding, exact splits, rates as whole numbers, reading and showing amounts | nothing | Built v0.1.0 |
| 2 | recon-schedule | Repeat rules, pay periods, pay delay, weekend moves, next dates, projection | nothing | Built v0.1.0 |
| 3 | recon-vault | Locked file: key from passphrase, recovery key, chunked AES-256-GCM, safe save, backups, optional keychain | nothing | Built v0.4.0 (needs a second reader before 1.0) |
| 4 | recon-rates | Daily rates from the ECB and a second source, offline cache, manual rates | 1 | Built v0.1.0, in the app from 0.5 |
| 5 | recon-ledger | Accounts, ledgers, users, transactions, migrations, stored inside the vault | 1, 3 | Built v0.8.0 |
| 6 | recon-import | CSV and OFX reading, duplicate check, rules | 1 | Built v0.1.0, in the app from 0.6 |
| 7 | recon-sheets | Excel writer with live formulas, template import | 1 | Built v0.3.0, in the app from 0.9 |
| 8 | recon-charts | Bar, line, projection and what-if drawing, theme aware | 1, 2 | Built v0.1.1, in the app from 0.7 |

## Later ideas
Status: ideas

- [?] QIF import
- [?] Mileage log for gig work
- [?] Pay presets for common jobs, filled from checked research
- [?] Quick sync of the file between two PCs on a home network

## Not planned
Status: not planned

- Bank linking or any service that sees your bank login
- Cloud storage or any account with us
- Moving money or paying bills for you
- Stock, fund or crypto trading
- Investment or financial advice
- Ads, tracking or sending your data anywhere (only rate downloads and update checks go out, and they carry nothing about you)

## Changes to this roadmap
Status: log

- 2026-12-22 First version. Step zero measured; the first five shared modules built.
- 2026-12-23 0.5 built (not released): other currencies, rates with their source and date, and totals in a currency you pick.
- 2026-12-23 Personal side first: business features wait until the work reaches them. The first full test of 0.4.0-alpha.2 found eight faults (issues 3 to 10); 0.4.0-alpha.3 fixes them.
- 2026-12-23 0.9 templates built (not released): Export to Excel fills a workbook of your own through tables with agreed names.
