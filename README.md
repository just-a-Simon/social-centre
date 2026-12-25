<div align="center">

<img src="assets/icon.png" width="128" alt="Social Centre icon: a person in front of others who fade into the distance">

# Social Centre

**All your social apps in one window, behind one lock. Runs on macOS, Windows and Linux.**

[![Rust 2024](https://img.shields.io/badge/Rust-2024-dea584?logo=rust&logoColor=white)](Cargo.toml) [![UI: wry](https://img.shields.io/badge/UI-wry-b7410e)](https://github.com/tauri-apps/wry) [![Platform: macOS, Windows, Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-444444)](#install) [![License: MIT](https://img.shields.io/badge/license-MIT-4c9a4c)](LICENSE) [![Build status](https://github.com/just-a-Simon/social-centre/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/just-a-Simon/social-centre/actions/workflows/build.yml)

[Install](#install) · [Features](#features) · [First steps](#first-steps) · [Shortcuts](#shortcuts) · [Privacy](#privacy-and-security) · [Troubleshooting](#troubleshooting) · [Development](#development)

</div>

Social Centre keeps Messenger, Facebook, Instagram, X, TikTok and other services side by side in a single desktop app.
Switch between them with a click or a shortcut, see at a glance where something new is waiting, and lock them all at once.

It is small because it uses the browser engine that comes with your system.

## Features

- **16 services ready to use, and any site you add.** Messenger, Facebook, Instagram, X, TikTok, WhatsApp, Discord,
  Threads, LinkedIn, Reddit, YouTube, Pinterest, Twitch, Bluesky, Snapchat and Tumblr.
- **One lock for everything.** Touch ID, Windows Hello or a master password.
- **Unread counts on the icons**, also for services you have not opened yet.
- **Nothing gets lost when you switch.** Conversations, scroll positions and unsent text stay as they were.
- **No memory spent on services you do not use.** A page where nobody is signed in is closed when you switch away.
  Others sleep after 10 minutes out of sight and open again at the last address. Messenger, WhatsApp and Discord stay
  awake, and so does a page with unsent text or a chosen photo, a call, something playing, a download or an open
  sign-in window.
- **A calmer Messenger.** Only chats, names and the conversation, in a dark or light look.
- **Fewer adverts.** Requests to advertising networks are refused and sponsored posts are hidden, without an extension.
  [What it can and cannot do](#adverts)
- **Sign-in help.** Import passwords from your browser and fill them in with a shortcut. On macOS you can also use a
  passkey from your phone for Google and Apple.
- **A bar of your own.** Choose the icons, their order and one of two themes: classic or slow black-and-white waves.
- **23 languages.** It starts in the language of your system, and you can [change it](#language) at any time.
- **A look of glass**, dark or light like your system. With less transparency or motion set in the system, the app
  follows; on macOS a change of transparency shows after a restart, and on Linux that setting is not read.

## Install

There are no published releases yet. You can [build the app yourself](#building) or, signed in to GitHub,
download it from the latest successful run on `main` in the **Actions** tab.

| System | ARM64 | x86-64 | Needs |
|---|---|---|---|
| macOS 14 or newer | `social-centre-macos-arm64.zip` | `social-centre-macos-x86_64.zip` | – |
| Windows 10 or 11 | `social-centre-windows-arm64.zip` | `social-centre-windows-x64.zip` | WebView2 (included in Windows 11) |
| Linux | `social-centre-linux-arm64.deb` or `.tar.gz` | `social-centre-linux-amd64.deb` or `.tar.gz` | WebKitGTK 4.1 |

These are the files that the build scripts make. In the Actions tab they come in packages named after the system, and
the Windows package holds only `social-centre.exe`.

- **macOS:** unzip and move *Social Centre* to Applications. The app is not signed with an Apple certificate, so macOS
  may block the first start. In that case open **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Windows:** unzip and start `social-centre.exe`. Keep `WebView2Loader.dll` next to it if it is in the zip. The app is
  not signed, so SmartScreen may show a warning.
- **Debian and Ubuntu:** `sudo apt install ./social-centre-linux-amd64.deb` (or `arm64`).

## First steps

1. **Unlock.** Confirm with Touch ID or Windows Hello. If your system has neither, set a master password of at least
   8 characters.
2. **Choose your services.** Click **+** on the left of the bar or press ⌘A / Ctrl+A. Pick an app from the list,
   which is grouped into chats, social networks and video, or type the address of any other site.
3. **Sign in** to each service as you would in a browser. You stay signed in after a restart.
4. **Lock** with ⌘L / Ctrl+L whenever you leave the computer. The app does not lock by itself.

### Arranging the bar

- **Add:** press Enter on an app in the list, or drag it onto the bar.
- **Remove:** select the app in the list and press Delete. This closes the app but does not sign you out.
- **Reorder:** drag an icon, or focus it and press Alt/⌥ with an arrow key. The number shortcuts follow the order.
- **Theme:** choose it at the top of the list. It is what shows behind the glass of the bar.

### Language

On the first start the app speaks the language of your system, or American English if it does not know that one. Choose
another at the top of the list of apps or on the lock screen. It changes at once, and pages, unsent text and passwords
that you are typing stay as they were. Until you choose, the app keeps following the system.

It has the languages that most people speak, from about 60 million up, and Polish. The list is grouped by continent,
with American English first:

- **Europe:** French, German, Italian, Polish, Portuguese, Russian and Spanish.
- **Asia:** Arabic, Bengali, Chinese (simplified and traditional), Filipino, Hindi, Indonesian, Japanese, Korean,
  Persian, Tamil, Thai, Turkish, Urdu and Vietnamese.

In Arabic, Persian and Urdu the app is laid out from right to left. The icons on the bar keep your order, and messages
keep the direction of their own words.

> The translations were made by a machine and have not been checked by people who speak these languages.
> [Corrections are welcome.](#where-things-are)

- The services themselves use the language of your account there, not the one of the app.
- Some buttons come from the system and stay in its language, such as those in messages on Windows. On macOS the
  system's own windows follow your choice after a restart of the app.

### Filling in passwords

1. Export your passwords to a CSV file from Chrome, Edge, Firefox, Safari or Apple Passwords.
2. Choose **Accounts → Import Logins from a CSV File…**. Only logins for the 16 built-in services
   are kept.
3. Let the app delete the CSV file when it offers to: it holds **all** your passwords as plain text.
4. On a sign-in page press ⌘⇧L / Ctrl+Shift+L. With several accounts, ⌘⇧K / Ctrl+Shift+K fills in the next one.

### Signing in with a passkey from your phone (macOS)

When Google or Apple asks for a passkey, a QR code appears. Scan it with the camera of the phone that holds the passkey.
Both devices need Bluetooth, and macOS asks for permission the first time. This works only for signing in, not for
creating passkeys or using ones stored on the Mac.

### Messenger

The app draws its own simple view over Facebook's page. The window button next to **Chats** shows the original
page, which you need for signing in, the PIN of encrypted chats, and calls.

It is dark or light like your system until you choose with the button in the header.

Under your latest messages it says how far they got: *Sent*, *Delivered*, *Read* or *Not delivered*.

### Adverts

There is nothing to turn on. The app works in three ways:

1. **Requests to about 150 advertising and tracking networks are refused** by the browser engine itself, before anything is
   sent. A site may still load from its own domain.
2. **Adverts that a site serves by itself are hidden**, also those that come with scrolling: sponsored posts on Facebook,
   Instagram, Threads, X, LinkedIn, TikTok and Pinterest, adverts between posts on Reddit and Tumblr, between videos on
   YouTube, and next to the page on Facebook, LinkedIn and Twitch. On all sites the empty places of advertising networks go too.
3. **Videos on YouTube play without adverts**, also without YouTube Premium, on YouTube itself and in frames on other sites.
   The app takes the list of adverts out of what the player gets with a video, and sponsored videos out of Shorts. An advert
   that starts anyway is hidden, muted and skipped.

A post that is hidden by mistake is worse than an advert that is shown, so when in doubt the app shows it:

- A post disappears only with a sign that ordinary posts do not have, or with a label such as *Sponsored* in the place where
  others have their date. The size of a frame or its place on the page is never enough.
- Chats are not searched at all: Messenger, WhatsApp, Discord, Snapchat and messages in other services. Windows that wait
  for an answer, such as those about cookies, sign-in forms, captchas and players stay too.
- Paid partnerships of people you follow are posts, not adverts.

What still gets through:

- **Adverts inside videos** on Twitch and TikTok, in stories, and those that people read out in their own videos on YouTube.
- **Promoted trends on X, promoted jobs on LinkedIn** and adverts that look like any other part of the page.
- **Adverts with a label that the app does not know.** It knows labels in its own languages, but nobody has checked them on
  the real pages in each one. When a service changes its page, its sponsored posts may come back until the app is updated.
- **Sponsored posts that look different from what the app expects.** So far only Reddit and YouTube have been checked on the real
  pages, both without an account. The rest follows descriptions of these pages.
- **Smaller networks**, mostly on sites that you add yourself. The list is short and comes with the app; nothing is
  downloaded later.

On YouTube a video may start after up to 20 seconds of silence: its servers seem to wait for as long as the adverts would take. YouTube
does not allow ad blockers, so it may show a warning, stop playing videos or limit an account, and a change of its player
can bring adverts back. Requests to advertising networks are not refused there, as that is easy for the page to notice.

Some sites ask you to turn off ad blockers. There is no switch for that yet.

| System | How requests are refused | Differences |
|---|---|---|
| macOS | content rules of WebKit, as in Safari's blockers | also in the windows that pages open |
| Linux | content filters of WebKitGTK | not in the windows that pages open |
| Windows | WebView2 asks the app about addresses that look like adverts | not in the windows that pages open; WebView2 older than version 122 does not ask about frames of other sites |

## Shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Open the service with this position on the bar | ⌘1 – ⌘9 | Ctrl+1 – Ctrl+9 |
| List of apps (selects text while you are typing) | ⌘A | Ctrl+A |
| Lock | ⌘L | Ctrl+L |
| Reload | ⌘R | Ctrl+R |
| Back / forward | ⌘[ / ⌘] | Ctrl+[ / Ctrl+] |
| Home page of the service | ⌘⇧H | Ctrl+Shift+H |
| Fill in login | ⌘⇧L | Ctrl+Shift+L |
| Fill in the next account | ⌘⇧K | Ctrl+Shift+K |
| Quit | ⌘Q | Ctrl+Q |

## Privacy and security

Social Centre has no server, no account and no telemetry. Your computer talks directly to the services you use, and they
see you as they would in a browser.

**How it unlocks and where imported logins are kept**

| System | Unlocking | Imported logins |
|---|---|---|
| macOS | Touch ID or the Mac password | Keychain |
| Windows | Windows Hello | encrypted for your Windows account (DPAPI) |
| Linux, Windows without Hello, Mac without a password | master password | encrypted file (XChaCha20-Poly1305, key from Argon2id) |

**What the lock does and does not do**

- It protects the app window. It does not encrypt your signed-in sessions on the disk; use FileVault, BitLocker or LUKS
  for that.
- Locking closes the windows that pages have opened, and they cannot open new ones until you unlock.
- The master password cannot be recovered. **I forgot my password** deletes the imported logins and
  signs you out everywhere. If that is interrupted, the app finishes it at the next start before anything else.
- If Touch ID or Windows Hello worked before but is missing now, you can try again or start over in the same way.

**What the app itself keeps**

- The bar, the theme, the language you have chosen, the window size and the last address in each service.
- The domains of sites you have added yourself, also after you remove them from the bar, so that you stay signed in.
- If the file with these gets damaged, a copy, `state.json.broken`. Until you delete it, the data of other sites is not
  cleaned up on macOS.
- For Messenger: people's names and the addresses of the top 20 chats, so that the list shows at once. Never messages.
- An error log without passwords, messages or addresses. It never leaves your computer. It does not say which adverts
  were refused or hidden.

These are in `~/Library/Application Support/SocialCentre` on macOS, `%LOCALAPPDATA%\SocialCentre` on Windows and
`~/.local/share/SocialCentre` on Linux. The Messenger names and chats are kept with the data of the page.

**Services stay separate**

- A service shows only its own pages and what signing in needs. Links to other sites do not open, not even in your
  browser; in the Messenger view they are plain text that you can copy.
- Pages have no way to talk to the app, except for passkey requests from the sign-in pages of Google and Apple.
- On macOS, data left by sites other than your services is deleted after unlocking.

## Good to know

- **Unread counts depend on the services.** Messenger counts chats, not messages, and Facebook only its notifications.
  A sleeping service keeps the count it had when it fell asleep.
  Other services show a number only if they put it in the page title.
- **The Messenger view and some counts can break** when Facebook changes its page. The original page still works.
  A count that cannot be read for a minute disappears, and the log says so.
- **Files that you download** go to your Downloads folder. A tick on the icon of the service says that a file is there,
  and a message says when it could not be saved.
- **A site that always redirects to another domain** goes back to its home page three times and is then closed.
  Choose its icon to try again.
- **On Windows,** a separate window opened by a page is not checked again when it moves on to another address.
- **A service you are not signed in to** is closed within seconds of leaving it and loads again when you choose it. That
  also goes for sites you only browse as a guest. A page stays open while it holds text you have typed, waits for a
  code from a message, downloads a file or has a sign-in window open. So does a video on YouTube, which sleeps after 10
  minutes like the pages of services you are signed in to.
- **Unsent text** survives switching and locking, but not a restart.

## Troubleshooting

| Problem | What to do |
|---|---|
| Adverts from other networks show up everywhere | Look for `ads.filter.unavailable` in the log: the engine did not accept the list. |
| Nothing starts on Windows 10 | Install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft. |
| Messenger shows no chats | Click the window button next to **Chats** and check whether the page asks for a sign-in or a PIN. |
| No QR code for a passkey | Turn on Bluetooth and allow it for Social Centre in **System Settings → Privacy & Security → Bluetooth**. |
| "No sign-in fields found" | Open the sign-in page of the service first. If the password is on a second screen, fill in again there. |
| Something else | Look into `social-centre.log` in the folder [listed above](#privacy-and-security) and attach it to your report. |

## Development

Social Centre is written in Rust with [tao](https://github.com/tauri-apps/tao) and
[wry](https://github.com/tauri-apps/wry). It uses WebKit on macOS, WebView2 on Windows and WebKitGTK on Linux.

### Building

You need Rust 1.92 or newer on macOS. The Linux and Windows packages are built in Docker, from any system.

```sh
cargo test                      # tests
./scripts/macos.sh arm64        # or x86_64; building for the other CPU needs rustup
./scripts/linux.sh arm64        # or amd64
./scripts/windows.sh            # both CPUs
```

The scripts that run inside pages, such as the Messenger view, have tests of their own. They need Node.js and run the
scripts in WebKit on small made-up pages, without any network or account:

```sh
cd tests/ui
npm ci && npx playwright install webkit    # once
npm test
```

`cargo test` also opens a small hidden window and checks that the engine of your system refuses adverts. The pages come from
the test itself. On Linux it needs a display, such as the one from `xvfb-run`, and is skipped without it.

The results of the builds go to `dist/`. GitHub Actions builds and tests every change on `main` on all three systems, and
every pull request on Linux and Windows. It also runs clippy and looks for known vulnerabilities in the
dependencies. Run `cargo test` and `cargo clippy --all-targets` on a Mac before merging.

After changing `assets/icon.svg`, run `./scripts/icon.sh` to regenerate the other icon files. It needs macOS and Chrome.

### Where things are

| Path | What it does |
|---|---|
| `src/main.rs`, `src/menu.rs` | window, switching between services, menu |
| `src/services.rs` | list of services, added sites and the rules for addresses |
| `src/platform/` | everything that depends on the system |
| `src/password.rs`, `src/vault.rs` | master password, importing and storing logins |
| `src/i18n.rs`, `src/i18n/` | languages: the list, the choice at the first start, the texts |
| `src/ads.rs`, `src/ads/hosts.txt` | which requests are refused; `ads.rs` in `src/platform/` hands the list to the engine |
| `src/state.rs`, `src/log.rs` | saved state, error log |
| `src/ui/` | bar, lock screen, Messenger view, unread counts, noticing who is signed out, hiding adverts, filling in logins, passkeys |
| `tests/ui/` | tests of the scripts that run inside pages |
| `tests/ads.rs` | test of refusing requests, in the real engine |
| `vendor/webauthn-authenticator-rs/` | phone passkey protocol, a copy with [small changes](vendor/webauthn-authenticator-rs/README.md) |

- **To add a service,** add an entry to `SERVICES` in `src/services.rs` and its icon to `src/ui/icons/`.
- **To correct a translation,** edit its file in `src/i18n/`. Keep the names and what is in braces, such as `{name}`.
- **To add a text,** add it to `en-US.json` and to all the other files; `cargo test` names what is missing.
- **To add a language,** add its file and its entry under its continent in `LANGUAGES` in `src/i18n.rs`.
- **To refuse requests to another network,** add its host to `src/ads/hosts.txt`. The top of the file says what must not be there.
- **When sponsored posts come back,** start with `SITES` in `src/ui/hide-ads.js`. Add an ordinary post that looks similar
  to `tests/ui/ads.spec.js` as well.
- **When adverts in videos on YouTube come back,** start with `ADS` in `src/ui/youtube-ads.js`.
- **When Facebook changes its page,** start with the functions named at the top of `src/ui/messenger.js`.

## License

Social Centre is released under the [MIT License](LICENSE).

Parts by others keep their own terms:

- `vendor/webauthn-authenticator-rs/` is under the [Mozilla Public License 2.0](vendor/webauthn-authenticator-rs/LICENSE).
- The service icons come from [simple-icons](https://github.com/simple-icons/simple-icons) (CC0 1.0).
- Libraries listed in `Cargo.toml` are under their own licenses.

The list of advertising networks was written for this project. Larger ones, such as [EasyList](https://easylist.to/pages/licence.html),
are under the GPL 3 or CC BY-SA 3.0, and those terms would then apply to parts of this app as well.

Social Centre is an independent project, not affiliated with or endorsed by any of the services it shows. Their names and
logos are trademarks of their owners.
