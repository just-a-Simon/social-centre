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

- The bar, the theme, its size, the language, the time until the lock and the switches that you have chosen, the window size and the last address in each service.
- The domains of sites you have added yourself, also after you remove them from the bar, so that you stay signed in.
- If the file with these gets damaged, a copy, `state.json.broken`. Until you delete it, the data of other sites is not
  cleaned up on macOS.
- For Messenger: people's names and the addresses of the top 20 chats, so that the list shows at once. Never messages.
- For Instagram: nothing but the look you have chosen. Its view reads names, photos and messages from the open page.
- A log, `social-centre.log`: errors, and events such as starting, locking and closing a page. It holds no passwords,
  messages or full addresses, does not say which adverts were refused or hidden, and never leaves your computer.

These are in `~/Library/Application Support/SocialCentre` on macOS, `%LOCALAPPDATA%\SocialCentre` on Windows and
`~/.local/share/SocialCentre` on Linux. The Messenger names and chats are kept with the data of the page.

## The panel with unread messages

- It is made of what the pages of Messenger, Instagram and Telegram show in their lists of chats. Text that the sender has
  hidden stays hidden, and so does everything behind the lock of Telegram itself. The app holds it in memory only:
  nothing of it is written to the disk or to the log, and it is gone as soon as the app is locked. Only the archive below
  changes that, if you turn it on.
- If Instagram is asleep or shows something else, the app opens your inbox there, out of sight, until you close the panel.
  Instagram sees that like any visit to the inbox. The list itself opens no chat, so nobody is told that you have read a
  message.
- A click on a message does open its chat, out of sight, in the page of the service, which decrypts and sends as usual. So
  the other person may see that you have read it. The app passes on what the page shows and what you write, and keeps
  neither. What you have begun to write is gone once the app is locked. A message that is on its way at that moment is
  still sent; if that fails, its text waits in memory until you unlock.
- If sending fails, the log says so with the name of the service and the kind of problem, but not to whom or what.

## The archive of conversations

It is off until you turn it on, with the box icon in the panel or in the list of apps. From then on:

- The app keeps copies of the conversations in Messenger, Instagram and Telegram that you open, with photos and the like
  up to 8 MB each. Chats that you never open are not kept. Of a chat that is kept, the app also notes what the list of
  chats says about new messages.
- The copies stay on this computer. Nothing is sent anywhere, and the services are asked for nothing that the page does
  not load anyway. When you compare a conversation, the page loads its last two weeks.
- They are encrypted with a key of their own, which the system keeps (macOS, Windows) or your master password protects.
  Chats that are encrypted from end to end are in there as well, in a form that the app can read while it is unlocked.
- **Delete the archive** removes all copies and the key. Starting over does the same. Turning the archive off only stops it.
- The file with the differences is an ordinary page in your Downloads folder. It is **not encrypted**, so that you can
  open it, and it stays there until you delete it.
- The log says that a comparison was made, in which service and how many differences there were, but not with whom.

Others do not know that you keep copies of what they have deleted. Think of that before you pass such a file on.

## The one exception

If you turn on **Skip sponsored parts of YouTube videos**, the app asks SponsorBlock where those parts are.
[What it learns](adverts.md#sponsored-parts-of-videos)

## Services stay separate

- A service shows only its own pages and what signing in needs. Links to other sites do not open, not even in your
  browser; in our view of chats they are plain text that you can copy.
- Pages have no way to talk to the app, which only asks them, except for passkey requests from the sign-in pages of Google and Apple.
- On macOS, data left by sites other than your services is deleted after unlocking.
