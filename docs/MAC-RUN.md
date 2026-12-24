# Trying RT Abacus on a Mac

RT Abacus has not yet been tried on a Mac by a person. This is that check. It takes about 20 minutes. **Use made-up names and amounts, and a made-up passphrase.**

## Get it

1. Sign in to GitHub and open the latest **Mac test build** run: <https://github.com/neogentrics/rt-abacus/actions/workflows/mac-test.yml>
2. Under **Artifacts**, download **rt-abacus-mac-test** and unzip it. (Someone can also download it for you and pass you the file.)
3. Open the file ending **arm64.dmg** on a Mac with an Apple chip (M1 and later), or **x64.dmg** on an Intel Mac. **Apple menu > About This Mac** says which you have.
4. Drag **RT Abacus** to **Applications** and open it.

This is a test build that Apple has not checked, so macOS will stop it the first time. Choose **Done**, open **System Settings > Privacy & Security**, scroll down and press **Open Anyway**. If it says the app is damaged instead, stop there and tell us.

## Try it

Mark each one as worked, or say what happened.

1. First screen: read the notice. Leave update checks off.
2. **New books**: choose where to save, type a passphrase of a few words, keep the recovery key it shows.
3. Add an account, two transactions and a bill. Look at **Bills** and **Calendar**, then mark the bill paid.
4. **Pay**: add a job and one shift.
5. **Undo** once, and check that the last thing you did is gone.
6. **Import a statement** (Cmd+I). Save the four lines below as `test.csv` with TextEdit (first choose **Format > Make Plain Text**), then add them.

   ```
   Date,Description,Amount
   2026-12-01,Corner Shop,-12.50
   2026-12-02,Example Employer,850.00
   2026-12-03,Bus Pass,-40.00
   ```

7. **Lock** (Cmd+L) and unlock with the passphrase. Lock again and unlock with the recovery key.
8. **Preferences** (Cmd+,): change the look and the text size. Turn on **Remember on this PC** (it says PC on a Mac too), lock, and open without the passphrase. Say what macOS asked, if anything.
9. **Budget**: set a target on a category. **Graphs**: try each chart, open **What if**, and use **Save as picture**. Then **Export to Excel** (Cmd+E): save one workbook and open it in Numbers or Excel. In the same window, choose **My own template**, save a starter template, then fill it and open the result.
10. **Help > What's new**, and **Help > Help pages**.
11. Press Cmd+1 to Cmd+6. Make the window small, then full screen.
12. Close the window with the red button. Open the app again: your books should be in the list and hold everything.
13. Quit with Cmd+Q while a half-filled form is open. It should ask before throwing it away.

## Send back

- The Mac model and macOS version.
- What did not work or looked wrong. A screenshot helps (Shift+Cmd+4).

Do not send a books file or a recovery key.

## Building it yourself instead

With [Node.js](https://nodejs.org) 22 or newer and Git:

```sh
git clone https://github.com/neogentrics/rt-abacus.git
cd rt-abacus
npm ci
npm test
npm run test:app
npm run dist:mac
```

The `.dmg` files are left in `dist/`.
