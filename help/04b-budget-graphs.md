# Budget and graphs

## Budget

Open **Budget** and press **Set target** beside a category to say how much it may take in a month. The line shows what was spent, what is left, or how far over it is. A target only compares: it never stops you entering anything. **Month before** and **Month after** look at other months.

A target on a category covers the categories under it. Targets are in the currency of the set of books; spending from accounts in another currency is listed underneath and not counted.

## Graphs

Open **Graphs** and choose a chart:

- **Balance ahead**: where your money is heading, from the bills still to pay and the pay you expect.
- **Spending by category**, **Money in and out**, **Account balances**, **Pay by job**.

Every chart has the same numbers as a table under it. **Save as picture** writes it as a PNG file. The picture is not locked: anyone who has the file can see it.

Pay ahead counts salaries and the shifts you have already entered. It is what you expect, not what is promised.

## What if

Under **Balance ahead**, open **What if**. Try a new rate for a job, leave a job out, or add a bill, and a second line shows the difference. It is tried on a copy: nothing in your books changes.

## Excel

Press **Export to Excel** (File menu, or Ctrl+E) and choose a workbook: monthly summary, transactions, bills and subscriptions, pay by job, or net worth. Totals are live formulas, so they follow any change you make in the spreadsheet.

A business also has a **business book** workbook.

## Your own template

If you keep your own spreadsheet, RT Abacus can fill it. Choose **My own template** in Export to Excel. **Save a starter template** gives you a workbook to begin from: change it as you like.

The figures go into Excel tables with these names and headings. Use any of them; in Excel a table is named under Table Design.

- **Transactions**: Date, Account, Payee, Category, Memo, Amount, Currency, Cleared, Month
- **Accounts**: Account, Type, Currency, Balance
- **Bills**: Name, Kind, Account, Currency, Amount, Times a year, Cost in 12 months, Set aside each month, Next due
- **PayDays**: Job, Pay day, Work from, Work to, Hours, Currency, Gross, Expected to you, Arrived (last year and this year)

Your template is not changed: you choose where the filled copy goes. A column with a heading of your own keeps its formula. Point your formulas at the table by name, such as `=SUM(Transactions[Amount])`, so they cover every row. Leave the space under a table empty, or give each table its own sheet. A workbook with macros or a password cannot be used.

The workbook is not locked: anyone who has the file can read it. Changing it does not change your books.
