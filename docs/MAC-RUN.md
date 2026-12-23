# A Mac run

RT Abacus has not yet been built or run on a Mac. This is the check that does it. It takes a Mac (Intel or Apple silicon), [Node.js](https://nodejs.org) 22 or newer and Git. Use made-up names and amounts.

## Build it

In Terminal:

```sh
git clone https://github.com/neogentrics/rt-abacus.git
cd rt-abacus
npm ci
npm test
npm run test:app
npm run dist:mac
```

`npm test` should end with `fail 0`. `npm run test:app` opens a window, drives it by itself and should end with `app e2e: all steps passed`. `npm run dist:mac` leaves two `.dmg` files and two `.zip` files in `dist/`; open the `.dmg` that matches the Mac (`x64` for Intel, `arm64` for Apple silicon).

The build is not signed or notarised, so macOS may refuse it the first time. Right-click the app and choose **Open**, or allow it under **System Settings > Privacy & Security**.

## Check by hand

1. First screen: read the notice and leave **update checks unticked**.
2. **New books**: choose a place, type a passphrase of a few words, and keep the recovery key it shows.
3. Add an account, a transaction and a bill; look at **Bills** and **Calendar**.
4. **Lock**, then unlock with the passphrase. Lock again and unlock with the recovery key.
5. In **Settings**, turn on **Remember on this PC** (the label says PC on a Mac too), lock, and open it without the passphrase. macOS may ask about the Keychain; say what it asked.
6. Quit and start the app again; the file should be in the recent list.
7. Try the menu shortcuts: Cmd+1, Cmd+2, Cmd+3, Cmd+N, Cmd+B, Cmd+L, Cmd+Q.

## Send back

The Mac model and macOS version, the last lines of `npm test` and `npm run test:app`, and anything that looked wrong or said something odd (a screenshot helps). Do not send a books file or a recovery key.
