<img src="assets/icon.png" width="128" alt="Social Centre icon: a person in front of others who fade into the distance">

# Social Centre

One window for Messenger, Facebook, Instagram, X, TikTok and any other site you add. Built with Rust and the browser engine that comes with
the system.

| System | ARM64 | x86-64 | Requirements |
|---|---|---|---|
| macOS 14+ | `social-centre-macos-arm64.zip` | `social-centre-macos-x86_64.zip` | – |
| Windows 10/11 | `social-centre-windows-arm64.zip` | `social-centre-windows-x64.zip` | WebView2 (included in Windows 11) |
| Linux | `social-centre-linux-arm64.deb` / `.tar.gz` | `social-centre-linux-amd64.deb` / `.tar.gz` | WebKitGTK 4.1 |

On Windows, keep `WebView2Loader.dll` from the zip next to `social-centre.exe`.

## Building

    cargo test
    ./scripts/macos.sh arm64        # or x86_64; the other CPU needs rustup
    ./scripts/linux.sh arm64        # or amd64; needs Docker
    ./scripts/windows.sh            # both CPUs; needs Docker

The results go to `dist/`. `.github/workflows/build.yml` builds everything on GitHub.

After changing `assets/icon.svg`, run `./scripts/icon.sh` to regenerate the other icon files.

## Unlocking and logins

| System | Unlocking | Imported logins |
|---|---|---|
| macOS | Touch ID or the Mac password | Keychain |
| Windows | Windows Hello | DPAPI (Windows account) |
| Linux; Windows without Hello; Mac without a password | master password | file encrypted with XChaCha20-Poly1305, key from Argon2id |

- The master password cannot be recovered. "Nie pamiętam hasła" (I forgot my password) deletes the logins and signs
  you out of every service.
- If Touch ID or Windows Hello was used before but is missing at start, the app does not offer a new master password.
  Try again, or start over, which deletes the logins and signs you out of every service.
- Logins are encrypted, not hashed: a hash cannot be turned back into the password that a sign-in form needs.
- To import, choose Konta → Importuj loginy z pliku CSV… (Accounts → Import logins from a CSV file). It reads exports
  from Chrome, Edge, Safari, Apple Passwords and Firefox, and keeps only logins for the supported services.
- The lock protects the app window. It does not encrypt sessions on disk; use FileVault, BitLocker or LUKS for that.

## Passkeys from a phone (macOS)

"Sign in with Google" and "Sign in with Apple" can use a passkey stored on a phone: scan the QR code with the phone's camera, with Bluetooth
on in both devices. macOS asks for Bluetooth access the first time. WebKit allows passkeys only in apps approved by
Apple, so the app talks to the phone itself. This works only on `accounts.google.com` and `appleid.apple.com`, and
only for signing in, not for creating passkeys or using ones stored on the Mac. The phone protocol comes from
`vendor/webauthn-authenticator-rs`, a copy with small changes listed in its README.

## Messenger view

Messenger has its own view: chats, names and the conversation, without profile photos. `src/ui/messenger.js` draws it over Facebook's
page, which keeps running underneath, so messages never leave that page. The window button next to "Czaty" shows the
original page, needed for signing in, the encrypted chat PIN and calls. When Facebook changes its page, parts of the
view may need fixing; the script says where.

## Staying inside a service

Each service shows only its own pages and what signing in needs (Google, Apple, Facebook login). A page that leads
elsewhere is replaced by the service's home page, and links to other sites do not open, not even in the browser. In
Messenger the rest of Facebook counts as elsewhere too: it leads back to the Messenger view. Links in messages are
plain text that can be copied. Files from chats are saved to Downloads. The rules are in `src/services.rs`.

On Windows, a window that a page has already opened is not checked again when it moves on.

## Top bar

- **List of apps:** the "+" on the left or ⌘A (Ctrl+A) opens it; while text is being edited, ⌘A selects text as usual.
  Arrow keys choose, Enter opens the app and puts it on the bar if needed, Delete removes it from the bar. Apps can
  also be dragged from the list onto the bar. For a site that is not listed, type its address.
- **Order:** drag the icons, or focus one and press Alt/⌥ with an arrow key. The shortcuts and the menu follow.
- **Themes:** classic, waves and cheese, chosen in the list. They are drawn only inside the bar.
- **Unread counts:** after unlocking, the services on the bar open in the background one after another, so counts appear
  without opening them. Messenger counts chats with unread messages; Facebook counts only its notifications.

Removing an app from the bar closes it but does not sign you out.

## Saved state

Each service has its own view that stays alive in the background, so conversations, scroll positions and unsent text are
kept. After a restart the last address comes back, but unsent text does not.

The app itself saves only which icons are on the bar, the theme, the active service, the last addresses and the window
size. The
Messenger view also keeps the theme, people's names and the top 20 chats (names and addresses, never messages), so the
list shows at once. On macOS, data left by sites other than the services is deleted after unlocking.

## Log

Errors go to `social-centre.log` next to the saved state (`~/Library/Application Support/SocialCentre` on macOS,
`%LOCALAPPDATA%\SocialCentre` on Windows, `~/.local/share/SocialCentre` on Linux), one JSON object per line. It stays on
this computer and never holds passwords, messages, page titles or full addresses.

## Shortcuts

Use ⌘ on macOS and Ctrl elsewhere: `1`–`9` services, `A` list of apps, `L` lock, `R` reload, `[` `]` back / forward, `Shift+H` service
home page, `Shift+L` fill in login, `Shift+K` next account.

## Code

- `src/services.rs`: catalogue of services, added sites and address rules
- `src/main.rs`, `src/menu.rs`: window, switching, menu
- `src/platform/`: everything that depends on the system
- `src/password.rs`, `src/vault.rs`: master password, login import and storage
- `src/state.rs`, `src/log.rs`: saved state, error log
- `src/ui/`: top bar, unread counts, lock screen, form filling, passkeys, Messenger view

Service icons: simple-icons (CC0).
