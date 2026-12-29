# Changelog

All notable changes to RT Abacus are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

Nothing yet. The roadmap lists what is planned.

## [0.14.0] - not released yet

### In short

- **File, Save a backup copy** puts a locked copy of your books wherever you choose, and you carry on working in your own.
- A new look from our shared theme: one colour on each theme's bars, and the same window size for Preferences, About, Theme and Help.
- Easier to use from the keyboard: your place is kept when a list redraws.

### Added

- **Save a backup copy**, in the File menu (Ctrl+Shift+S) and in Preferences. An existing file is never written over.

### Changed

- The shared theme is now recon-theme 0.14.1: one colour on the bars, Storm (dark) in plain grey, and clearer hint text in empty boxes.
- The shared update parts are now recon-core 0.11.2: the update check says so when GitHub is busy, and What's new takes the theme's look.

### Fixed

- After a button in a list was used from the keyboard (Clear, for example), the keyboard jumped back to the start of the page. It now stays where it was.
- Date and time boxes show a ring when the keyboard is in them.
- The text of a Help page is named for screen readers, and its lines are no longer very long in the large window.

## [0.13.0] - 2026-12-24

### In short

- A third way back in: five recovery questions with your own answers. If you forget your passphrase, any two of them open your books.
- They work only on the computer where you set them up, and you can skip them.
- Help, About has a **Support us on Patreon** button.

### Added

- **Support us on Patreon** in Help, About. It opens our Patreon page in your web browser; nothing in the app depends on it. About is now a window in the app, the same size as Preferences and Help.

- Recovery questions. Pick five from a list of 31 when you make your books (**Not now** skips it), or later in Preferences. On the unlock screen, **Answer my recovery questions** asks two of the five, and a different pair after a wrong answer. Capitals, spaces and punctuation do not matter. Answers are never stored.
- After getting in by the questions or by your recovery key, you set a new passphrase and are asked to make your answers again. The old answers keep working until the new ones are saved.
- The questions are locked to your computer's own protected store as well as to your answers, so a copy of your files taken elsewhere cannot be guessed at. They do not help on a new or wiped computer (your recovery key does), and they are not offered on a Linux desktop with no keyring.

### Changed

- The shared locked file is now recon-vault 0.5.0. Your books file is not changed by this: books made before open as they did.

## [0.12.4] - 2026-12-24

### In short

- A new set of colours and looks, the same as in the other Recon Towers apps: each colour comes light and dark, and Auto follows your computer.
- Some old colour themes are gone. If you had one, you are moved to its new name and told once.

### Changed

- The shared theme is now version 0.12.0: 14 colour families, Light, Dark or Auto, redrawn looks, and new button colours. The bars look quite different, above all in Metallic, Neon Glow, Retro CRT, Holographic and Carbon.
- In the month calendar, days of the month before and after say which month they are in.
- The strip that holds Save or Done at the bottom of a window has a line above it.

### Fixed

- The calendar's days from other months could hardly be told from this month's in most colour themes.

## [0.12.3] - 2026-12-24

### In short

- The Theme, Preferences and Help windows, and the start screens, now grow with the app's window.

### Changed

- The Theme window is the same size as Preferences and Help, and none of the three stops growing on a large screen.
- The start, unlock and new-books screens are wider in a large window instead of a narrow column.

## [0.12.2] - 2026-12-24

### In short

- Text that could not be read in some colour themes now can.

### Fixed

- Money in, negative balances, the Void mark, error messages and the passphrase strength were a fixed pale red or green. They are now mixed with the text colour of wherever they sit (issue 22).
- Days of another month on the calendar are shaded instead of faded.
- The folder of a recent file, the "Business" tag, the recovery key and the "Today" line's label on the graph can be read.

## [0.12.1] - 2026-12-24

### In short

- Saving your recovery key over an earlier copy now works.

### Fixed

- Saving the recovery key to a file that was already there said "Something went wrong" and kept the old file, even after agreeing to replace it (issue 20). A books file is still never written over.

## [0.12.0] - 2026-12-24

### In short

- Forgot your passphrase? After opening with the recovery key you can now set a new one.
- Graphs: Today now shows what you hold, with today's bills as their own step.
- Save and Cancel stay in sight in long forms.

### Fixed

- After opening with the recovery key there was no way to set a new passphrase, because Change passphrase asked for the old one (issue 15).
- Graphs: with a bill due today and not paid, Today showed less than the accounts held. It now shows what is held, then what is left after what is due today (issue 17).
- Graphs writes dates the same way as the rest of the app, and no longer pops a label over the picture under the pointer (issue 18).
- Add transaction, Add a bill and Make new books keep their buttons in sight without scrolling (issue 18).
- Every button now changes when the pointer is over it.

### Changed

- The books file and its format are written down (docs/FILE-FORMAT.md), and a test opens a file made by every earlier version.

## [0.11.0] - 2026-12-24

### In short
- **The first release.** Personal and business books in one locked file, on your own computer.
- **Pay, bills and budgets.** Shifts to pay days, what is due, warnings when money runs short, and graphs.
- **Any currency, bank statements and Excel.** CSV and OFX import, ready-made workbooks and your own templates.

### New
- The first released version. It is what the test builds below added up to.

## [0.11.0-alpha.1] - 2026-12-23

### In short
- **Your own spreadsheet.** Export to Excel can now fill a workbook you made. Choose **My own template**, or save a starter template to begin from.

### New
- Excel tables named Transactions, Accounts, Bills or PayDays are filled with your figures. Your formulas and charts keep working, and your template is not changed.
- A starter template with those tables and a sheet that adds up a month.
- Templates you have used are offered again.

## [0.10.0-alpha.2] - 2026-12-23

### In short
- **Looks.** Metallic, Glass and the other looks now show on the whole window, and are easier to see.

### Changes
- The shared theme is at 0.8.0, with its two checks in the tests: the start screens, the status line, the update card and the What’s new window now take the look.

## [0.10.0-alpha.1] - 2026-12-23

### In short
- **Business.** Keep a business next to your own money, pay yourself from it, and see both side by side.
- **Payee rules.** Say which category a payee belongs in.
- **Business workbook.** Profit and loss for the year, with a register for each account.

### Changes
- Asked which set of books to open when the file has more than one. Rename a set, or delete one with no accounts.
- A new business starts with business categories.
- Side by side view (Ctrl+7) and Pay yourself.
- Money moved between a business and your own accounts shows as out on one side and in on the other.
- Payee rules, in Categories: used when typing a payee and when importing a statement.
- Business book workbook.

## [0.9.0-alpha.1] - 2026-12-23

### In short
- **Excel.** Export your summary, transactions, bills, pay or net worth as a workbook with live totals.

### Changes
- Export to Excel (File menu, Ctrl+E, or the button beside the list): five workbooks. The pop-up says the file is not locked before writing it.
- Your own templates and the business workbook are not built yet.

## [0.7.0-alpha.1] - 2026-12-23

### In short
- **A budget.** Set a monthly target for a category and see how the month stands.
- **Graphs.** See where the money went and where your balance is heading.
- **What if.** Try a new rate or a new bill without changing your books.

### Changes
- Budget view: a monthly target per category against what was spent or came in; one Undo takes a target back.
- Graphs view: balance ahead from bills and expected pay, spending by category, money in and out, account balances, pay by job; each with its numbers as a table.
- What if, on a copy of the books: a job's rate, a job left out, an added bill.
- A chart can be saved as a picture (PNG).
- Search is beside the list of transactions, to make room for the two new views.

## [0.6.0-alpha.2] - 2026-12-23

### In short
- **What’s new.** After an update the app shows what changed, and Help can show it again.

### Changes
- The shared What’s new window (recon-core v0.10.0), with Help, What’s new.

## [0.6.0-alpha.1] - 2026-12-23

### In short
- **Bank statements.** Bring in a CSV, OFX or QFX file and see every row before it is added.
- **One Undo.** A whole import is taken back in one step.

### Changes
- Import a bank statement (CSV, OFX, QFX): see every row first, skip what is already there, keep the category a payee had last time, join the two halves of a transfer, and take it all back with one Undo.

## [0.5.0-alpha.1] - 2026-12-23

### In short
- **Other currencies.** Keep what you paid or earned abroad, with the rate of that day.
- **A total in one currency.** All your accounts added up, in the currency you pick.

### Changes
- Other currencies: a transaction can keep what was paid or earned in another currency, with the rate of that day and where it came from.
- Transfers between currencies can take the arriving amount from the day's rate.
- A total of all accounts in a currency you pick, with each account's own amount, the rate, its date and its source.
- Exchange rates from the European Central Bank and Rates By Exchange Rate API (fawazahmed0 exchange-api when those cannot answer). Off until you turn them on; "Refresh now" asks once. Saved rates are used offline.
- A rate you type, or the sum your bank really took, is kept instead of the public rate.
- Everything in 0.4.0-alpha.3 to 0.4.0-alpha.5.

## [0.4.0-alpha.5] - 2026-12-23

### In short
- **Undo works everywhere.** It takes back your whole last change, on every screen.

### Changes
- Undo takes back the last change whatever it was, and all of it. Undoing after a bill payment was taken back could restore the money and leave the bill due (issue 11).
- Undo is on every screen. A week of shifts is saved, and undone, as one change.
- A shift note has its own line (issue 12).

## [0.4.0-alpha.4] - 2026-12-23

### In short
- **Pay on the calendar.** Press a pay to say it arrived or to see how it was worked out.

### Changes
- A pay on the calendar opens its own actions: it arrived, undo, details, open Jobs and pay.
- The buttons in the Categories list line up in columns.

## [0.4.0-alpha.3] - 2026-12-23

### In short
- **Fixes from the first test.** Accounts and categories can be changed, bank holidays added, and a week of shifts entered at once.

### Changes
From the first full test (issues 3 to 10):
- The list of transactions is loaded as soon as the books open. It could look empty after unlocking.
- Accounts can be renamed, corrected, closed, reopened and deleted; categories renamed, moved and deleted. New personal books can start with a plain set of categories.
- The usual bank holidays (United States, England and Wales, euro payment days) can be added when the books are made or later.
- Preferences and Help use the window. Text size, a Theme button, Preferences under Edit, and File, Close books.
- Ctrl+= zooms in as well as Ctrl++.
- A week of shifts can be entered at once, with night hours worked out from the job's night times.
- On the calendar a day offers to add a bill or a transaction; paid and skipped bills say so.
- New books are not offered a cloud-synced Documents folder; the chosen folder is shown; the window comes back where it was; All accounts shows the total when there is one currency; moves between your own accounts are not shown as spending; "Check now" no longer says "up to date" when there is nothing to compare with.

## [0.4.0-alpha.2] - 2026-12-22

### In short
- **Safer closing.** Closing and locking can no longer lose changes.
- **Help pages.** Press F1.

### Changes
- Closing and locking can no longer lose changes. If a save fails, the app says why and stays open, and offers to save a copy somewhere else. "Quit and lose the latest changes" and "Lock and lose them" are gone.
- A file that another program or computer has changed is no longer written over.
- Esc, Cancel, Back and closing the window ask before throwing away what was typed in a form.
- An open form or window is closed when the books lock, so nothing of them stays on the screen.
- Help pages in the app (F1).
- The app name is in the title bar only, no longer repeated inside the window.
- A release workflow for Windows, macOS and Linux builds. It runs only when the owner starts it.

## [0.4.0-alpha.1] - 2026-12-22

### In short
- **Jobs and pay.** Shifts, tips and overtime, and what each pay should be.

### Changes
- Jobs and pay: hourly, salary and per-job work, tips, overtime past 40 hours in a week (or your own number), a night extra, pay periods and pay days moved off weekends and holidays, instant pay with its fee.
- Shifts, what each pay should be and how it was worked out, expected pay on the calendar, and matching it to the deposit that arrived (or adding it). Expected pay counts when bills are checked for enough money.
- Figures are before tax unless you say what reaches you, as a set amount or a percent.

Linux packages:

- A Fedora `.rpm` beside the `.deb`, AppImage and `.tar.gz`. The AppImage no longer needs libfuse2. Checked on a clean Fedora 45 in a container.
- The AppImage no longer carries the tray-icon and GConf libraries the app never used; with them went its only GPL code.
- Checked on a Fedora 45 GNOME desktop (a virtual machine): both builds start, and the app now has its own icon in the dock.

Supported Windows:

- Windows 10 version 22H2 (build 19045) or later, 64-bit; no server editions. The installer and the portable file say so and stop on anything else (a silent install ends with code 1633). An installed copy keeps working and is offered no updates there.

- On a Linux desktop with a locked keyring, the app could freeze at start behind a system password prompt, and stay frozen after Cancel. The keyring is now only asked when you ask to remember, or to open what was remembered; the app carries on while the prompt is open, and says so if the key was not remembered.

## [0.3.0-alpha.1] - 2026-12-22

### In short
- **Bills and a calendar.** See what is coming and what will run short.

### Changes
- Bills and subscriptions: repeat rules (weekly to yearly, last day of the month, the same weekday each month), a coming-up list and a month calendar, mark paid (adds the transaction), skip or change one date, stop or delete a bill.
- A warning when an account will not hold a bill, a monthly set-aside figure for the next twelve months, and your own list of holidays for the weekend rules.
- Fix: the day shown as today is this computer's day, not the day in Greenwich.

## [0.2.0-alpha.1] - 2026-12-22

### In short
- **A locked file.** Your books open only with your passphrase or recovery key.

### Changes
- The app window: welcome, make new books, unlock, recovery key screens; accounts, categories, transactions with splits, transfers (also between currencies), void and undo, search; several sets of books in one file (personal and business kept apart); settings with the shared look picker.
- The locked file (`.rtlg`): scrypt and AES-256-GCM, passphrase and recovery key, safe saves with three backups, idle lock, optional remember-on-this-PC through the OS keychain.
- The page can only ask the main process for a fixed list of things; it has no file, network or Node access.
- Update checks, off until you say yes: a box on the first screen and in Settings, and a Check now button. With it off nothing is sent; with it on the app reads the list of releases on github.com (its name and version only) and shows a card when a new version is ready (an installed Windows app or a Linux AppImage updates itself after you press Restart; other builds are told).
- Open an earlier copy: a damaged file can be replaced by one of the three copies the safe save keeps, after your passphrase or recovery key proves it opens. The file replaced is kept beside it.
- Windows installer and portable file (electron-builder), with the same licence clean-up as RT Calculator.
- The locked file uses scrypt (Argon2id does not run inside Electron).
- Tests: 38 unit tests and a 20-step end-to-end run in the real window.
