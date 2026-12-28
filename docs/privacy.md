# Privacy and security

Social Centre has no server, no account and no telemetry. Your computer talks directly to the services you use, and they
see you as they would in a browser.

## Unlocking and imported logins

| System | Unlocking | Imported logins |
|---|---|---|
| macOS | Touch ID or the Mac password | Keychain |
| Windows | Windows Hello | encrypted for your Windows account (DPAPI) |
| Linux, Windows without Hello, Mac without a password | master password | encrypted file (XChaCha20-Poly1305, key from Argon2id) |

## What the lock does and does not do

- It protects the app window. It does not encrypt your signed-in sessions on the disk; use FileVault, BitLocker or LUKS
  for that.
- You can choose after how many minutes without use the app locks by itself. On Linux only use of the app counts.
- Locking closes the windows that pages have opened, and they cannot open new ones until you unlock.
- The master password cannot be recovered. **I forgot my password** deletes the imported logins and
  signs you out everywhere. If that is interrupted, the app finishes it at the next start before anything else.
- If Touch ID or Windows Hello worked before but is missing now, you can try again or start over in the same way.

## What the app keeps

- The bar, the theme, the language, the time until the lock and the switches that you have chosen, the window size and the last address in each service.
- The domains of sites you have added yourself, also after you remove them from the bar, so that you stay signed in.
- If the file with these gets damaged, a copy, `state.json.broken`. Until you delete it, the data of other sites is not
  cleaned up on macOS.
- For Messenger: people's names and the addresses of the top 20 chats, so that the list shows at once. Never messages.
- For Instagram: nothing but the look you have chosen. Its view reads names, photos and messages from the open page.
- A log, `social-centre.log`: errors, and events such as starting, locking and closing a page. It holds no passwords,
  messages or full addresses, does not say which adverts were refused or hidden, and never leaves your computer.

These are in `~/Library/Application Support/SocialCentre` on macOS, `%LOCALAPPDATA%\SocialCentre` on Windows and
`~/.local/share/SocialCentre` on Linux. The Messenger names and chats are kept with the data of the page.

## The one exception

If you turn on **Skip sponsored parts of YouTube videos**, the app asks SponsorBlock where those parts are.
[What it learns](adverts.md#sponsored-parts-of-videos)

## Services stay separate

- A service shows only its own pages and what signing in needs. Links to other sites do not open, not even in your
  browser; in our view of chats they are plain text that you can copy.
- Pages have no way to talk to the app, except for passkey requests from the sign-in pages of Google and Apple.
- On macOS, data left by sites other than your services is deleted after unlocking.
