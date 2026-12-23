# Money in and out

## A transaction

Press **Add transaction**. Choose the account, the date, **Money out** or **Money in**, and type the amount without a sign. A payee, a category and a memo are up to you.

Tick **Split between categories** when one payment covers several things.

## A transfer

**Transfer** moves money between two of your accounts. When the two use different currencies, type what left and what actually arrived.

## Other currencies

- An account keeps one currency. Choose it when you add the account.
- **Paid or earned in another currency** on a transaction keeps the amount you paid or earned and the rate of that day. Leave the account amount empty to work it out, or type what your bank really took.
- A transfer between two currencies can take the arriving amount from the rate of the day, or you type what arrived.
- **Total** beside *All accounts* adds everything up in one currency you choose, with each account's own amount beside it.

Rates are downloaded only if you turn on **Download exchange rates** in **Preferences**, or press **Refresh now** there. They come from the European Central Bank and Rates By Exchange Rate API, with fawazahmed0 exchange-api when those cannot answer. Offline, the saved rates are used and the app says how old they are. A rate is for information only: no bank or shop will give you exactly it.

## Categories

**Categories** under the account list adds your own, such as Food or Rent, with one level inside each. Hide the ones you no longer use.

## Mistakes

- **Edit** changes a transaction.
- **Void** takes it out of balances and totals but keeps the record, with your reason. **Restore** brings it back.
- **Undo** (Ctrl+Z) takes back your last change, whatever it was: a transaction, a bill and its payment, a shift, a category. Press it again for the one before. It covers the changes made since you unlocked the books.

## Finding things

Type in the search box above the list, or pick an account on the left to see it with a running balance. **Clear** marks a line as checked against your bank statement.

## Changing what you set up

- **Edit account** (beside an account's name) renames it, corrects its kind or starting balance, closes it, or deletes it if nothing uses it.
- **Categories** renames, moves, hides or deletes them. Only an unused one can be deleted.
- **File, Close books** saves, locks and goes back to the start screen.
- **Theme** changes the colours; **Preferences** also has **Text size**.

## Importing a bank statement

Download a statement from your bank as CSV, OFX or QFX, then press **Import a statement** (Ctrl+I). RT Abacus reads it on your computer; nothing is sent anywhere and it never signs in to your bank.

- For a CSV, check which column is which. It is remembered for the next statement with the same headings.
- You see every row before anything is added. Rows already in your books are left unticked.
- A payee gets the category you gave it last time. Change any of them before adding.
- When a row matches an entry in another of your accounts, you can add the two as one transfer.
- One **Undo** takes the whole import back.
