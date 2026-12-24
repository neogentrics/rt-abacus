<div align="center">

<a href="ROADMAP.md"><img src="docs/brand/banner.png" width="100%" alt="RT Abacus by the Recon Towers Dev Department. Your money, kept on your own computer."></a>

<br>

**[What it will do](#what-it-will-do)** &nbsp;·&nbsp; **[How it is built](#how-it-is-built)** &nbsp;·&nbsp; **[Roadmap](ROADMAP.md)** &nbsp;·&nbsp; **[What's new](CHANGELOG.md)** &nbsp;·&nbsp; **[Get help](SUPPORT.md)**

</div>

<br>

A budget and money tracker for Windows, macOS and Linux, with a personal mode and a business mode in one app. Your pay, your bills, your accounts in any currency and a small business next to your own money, kept in one file that only your passphrase opens, on your own computer. There is no account and no bank link.

RT Abacus is one of the **RT Folio** business apps from the Recon Towers Dev Department. It stands on its own: it needs no other Recon Towers app.

> **Status: first release, still below 1.0.** [Download it from the releases page](https://github.com/neogentrics/rt-abacus/releases/latest). The builds are unsigned, so your computer warns you the first time. No person has tried it on a Mac yet. Keep a copy of your books file and recovery key somewhere else. The [roadmap](ROADMAP.md) lists what comes next; nothing there is a promise of a date.

> **Not financial advice.** RT Abacus keeps your records and does arithmetic with them. It does not give financial, tax or investment advice, and an exchange rate it shows is for information only.

## What it does

- **Personal and business in one app.** You are asked which when you open it, and the two can sit side by side.
- **Your pay.** Enter a week's shifts and see what the pay will be and the day it lands, including instant-pay fees.
- **Your bills.** Due dates, subscriptions, yearly bills turned into a monthly amount, and a warning when the money will not be there a week early.
- **Any currency.** Every amount keeps the currency and the day's rate it was earned in. Rates come from public sources, refresh at most once a day, and work offline from the last copy.
- **Bring in statements.** CSV and OFX files from your bank. No bank login is ever asked for.
- **Graphs and what-ifs.** Where the money goes and where it is heading, with changes tried on a copy.
- **Excel.** Ready-made workbooks with live formulas, and your own templates.

## How it is built

- **One locked file.** Your books live in a single file sealed with your passphrase (scrypt and AES-256-GCM) and a printed recovery key. If you like, five questions with your own answers are a third way in, on your own computer only. With none of the three, nobody can open it, including us. Exports to Excel or CSV are not locked, and the app says so when you make one.
- **Whole numbers for money.** Amounts are stored as whole numbers of the smallest unit of each currency, never as decimals that drift.
- **Nothing is sent about you.** The only things that go out are the daily rate download and the update check. Both are off until you turn them on, and they carry nothing about you or your books.
- **Shared modules, built first.** Money maths, repeat dates, the locked file, exchange rates and the books themselves are separate, tested modules (`recon-money`, `recon-schedule`, `recon-vault`, `recon-rates`, `recon-ledger`) that other Recon Towers apps can use too.

## Windows

Windows 10 version 22H2 (build 19045) or later, 64-bit. Windows Server is not supported.

## Linux

The Linux builds are a `.rpm` (Fedora), a `.deb` (Ubuntu and Debian), an AppImage and a `.tar.gz`. Nothing has to be installed by hand: the `.rpm` and `.deb` name what they need and the system fetches it, and the AppImage runs without libfuse2. Remembering the file's key on this PC is offered only where the desktop has a keyring (GNOME Keyring or KWallet); without one the app works the same and asks for your passphrase.

"Remember on this PC" uses your desktop's keyring. If the keyring is locked (common when you are logged in automatically), your system asks for its password; if you cancel, nothing is remembered and you type your passphrase as usual.

## Help and licence

Bugs and questions: see [SUPPORT.md](SUPPORT.md). Security problems: see [SECURITY.md](SECURITY.md); please do not open a public issue for them. This project is proprietary software ([LICENSE](LICENSE)); contributions are by invitation ([CONTRIBUTING.md](CONTRIBUTING.md)).
