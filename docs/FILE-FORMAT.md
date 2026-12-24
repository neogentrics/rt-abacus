# The books file (`.rtlg`)

What an RT Abacus file holds, so that a later version (or somebody rescuing their own data) can read it. `test/oldfiles.test.cjs`
opens a file made by every earlier version; it has to keep passing. The code is `recon-vault` (the locked file) and `recon-ledger`
(the books).

## The rules for changing it

- A newer app always reads an older file. An older app refuses a newer one and says so; it never guesses.
- A change to the books' shape raises the books version, brings older books up when they are opened, and adds a file made by the last
  version before the change to `test/fixtures/old/`.
- Adding is allowed. Renaming, removing or changing the meaning of a field is not.

## The locked file (container version 2)

Numbers are bytes. Everything is in this order:

| Part | Length | Holds |
|---|---|---|
| Header | 24 | `RTAB`, container version (2), chunk size as a power of two (16 = 64 KiB), 2 zero bytes, a 16-byte file id that never changes |
| Key settings | 24 | key maker (1 = scrypt), log2 N, r, p, 4 zero bytes, a 16-byte salt |
| Passphrase slot | 61 | type (1), 12-byte nonce, the 32-byte file key sealed with its 16-byte tag |
| Recovery slot | 61 | type (2), 12-byte nonce, the same file key sealed again |
| Base nonce | 8 | new on every save |
| Chunks | the rest | each chunk of the books, encrypted, followed by its 16-byte tag; only the last may be shorter |

Everything is AES-256-GCM.

- **Passphrase key:** scrypt of the passphrase (Unicode NFKC, UTF-8) with the salt and settings above, 32 bytes. New files use
  N = 2^17, r = 8, p = 1. A file asking for more than 256 MiB is refused before any work is done.
- **Recovery key:** 20 random bytes written as 32 characters (A to Z and 2 to 7) in groups of four. Its key is HKDF-SHA256 of the 20
  bytes, salt = the header, info = `rtab recovery v1`, 32 bytes.
- **Slot check data:** header, then (passphrase slot only) key settings, then the type byte.
- **Chunk number i** (from 0): nonce = base nonce, then i as 4 bytes, big end first. Check data = header, base nonce, then 1 for the
  last chunk or 0 for any other. A chunk that is moved, repeated, dropped or borrowed from another save fails the check.

A save writes a new file beside the old one, reads it back and opens it, and only then swaps it in. The last three saves stay beside
it as `name.rtlg.bak1` to `.bak3`, in the same format. Container version 1 was never used and is refused.

## The books (books version 3)

The decrypted chunks, joined, are one JSON object in UTF-8:

`format` (`"rt-ledger"`), `version`, `id`, `createdAt`, and the lists `users`, `ledgers`, `accounts`, `categories`, `transactions`,
`history`, `bills`, `holidays`, `jobs`, `shifts`.

- Every record has an `id` (a UUID) and points at others by id: an account at its `ledgerId`, a transaction at its `accountId`, a
  split at its `categoryId`, a shift at its `jobId`.
- **Money is text holding a whole number of the currency's smallest unit** (`"-4567"` is -45.67 in US dollars). Never a decimal.
  A minus sign is money out.
- Days are `YYYY-MM-DD`. Times are ISO 8601 in UTC.
- A transaction's `splits` add up to its `amount`.
- `history` keeps every change with what was there before, which is what Undo uses.

| Books version | What it added |
|---|---|
| 1 | ledgers, accounts, categories, transactions, history |
| 2 | bills, holidays, jobs, shifts |
| 3 | what pay needs on a job (`weekStart`, `tipsInPay`, `categoryId`, `received`) |
