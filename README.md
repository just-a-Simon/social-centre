<div align="center">

<img src="assets/icon.png" width="128" alt="Social Centre icon: a person in front of others who fade into the distance">

# Social Centre

**All your social media and messengers in one place, so that you move between them faster.**

One window, one lock and nothing but social media. Runs on macOS, Windows and Linux.

[![Rust 2024](https://img.shields.io/badge/Rust-2024-dea584?logo=rust&logoColor=white)](Cargo.toml) [![UI: wry](https://img.shields.io/badge/UI-wry-b7410e)](https://github.com/tauri-apps/wry) [![Platform: macOS, Windows, Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-444444)](#install) [![License: MIT](https://img.shields.io/badge/license-MIT-4c9a4c)](LICENSE) [![Build status](https://github.com/just-a-Simon/social-centre/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/just-a-Simon/social-centre/actions/workflows/build.yml)

[Features](#features) · [Install](#install) · [First steps](#first-steps) · [Controls](#controls) · [Security](#security) · [Privacy](#privacy) · [How it works](#how-it-works) · [Limits](#known-limits) · [Troubleshooting](#troubleshooting) · [Development](#development)

</div>

![Messages in the light look: the list of chats on the left, the conversation on the right](docs/images/messages-light.png)

Social Centre is one home for all your social media, not an app for a few chosen services. It brings chats, social
networks and video together in a single desktop app: 17 services are ready to use, and you can add others by their
address. Switch between them with a click or a shortcut, see at a glance where something new is waiting, and lock them
all at once.

It is written in Rust and uses the browser engine that comes with your system, so the program itself takes about 3 MB on
Linux. There is no server behind it, no account to create and no telemetry.

<details>
<summary>More pictures: the dark look, the list of apps and the lock screen</summary>

![Messages in the dark look](docs/images/messages-dark.png)
![The list of apps, open under the bar](docs/images/list-of-apps.png)
![The lock screen, which asks for the master password](docs/images/lock-screen.png)

</details>

The pictures come from the app on Linux. The people and messages in them are made up.

## Purpose

The main goal of Social Centre is to get you from one messenger to the next faster, whether you talk to clients and
colleagues for business or keep in touch with people you know.

- **For business and for contact.** Every service is one click or shortcut away, so you reply sooner and do not search
  for the right tab.
- **One central place.** Your messengers and social networks are together, and you always know where to look for them.
- **Only for social media.** The app is meant for browsing social media and for nothing else. It does not replace your
  browser: links that lead to other sites do not open in it.

## What is new

The latest round of work was about messages, smooth movement and everything that testing had found.

- **All unread messages in one place.** The icon in the top right corner opens a panel with everyone who has written to you
  on Messenger, Instagram and Telegram. A click on a message opens a small window where you can answer.
- **Telegram** is one of the built-in services.
- **Colours of their own.** Each service has its own on the bar, in the list, while it opens and in its messages.
- **A menu as large as you like,** from 80% to 150%.
- **Far fewer adverts.** They are now taken out of the data before a page sees them, on nine services. TikTok goes on with
  the next film, paid partnerships are hidden, and sponsored parts of YouTube videos can be skipped.
- **Much less memory.** Services open when you choose them and close three minutes after you leave them. With eight services
  on a test computer without a graphics chip, the app went from about 1000 MB to about 200 MB after the start.
- **Switches for all of that,** in the list of apps under **Adverts and memory**.
- **Lighter messages.** Messenger has a plain, flat look, and the private messages of Instagram have the same view.
- **Movement that flows.** Messages rise in, the ones above make room, and a chat with something new glides to the top of
  the list. Only position and transparency are animated, which the engine does by itself.
- **Quick typing.** Messages written one after another wait for their turn instead of running together. If one does not go
  out, it comes back to its own chat, and the list says so.
- **Automatic lock.** The app can lock itself after 5, 15, 30 or 60 minutes without use.
- **Nothing is lost to a wrong click.** A link to another site is stopped before the page is left, so a half-written post
  stays, and the other site never learns of the click.
- **A better search in the list of apps.** Enter opens the app that fits best, and sites keep their own letters, such as
  *zażółć.pl*.
- **Less work for the computer.** On a test computer without a graphics chip, the lock screen went from about a whole
  processor core to about 6% of one, and scrolling a conversation takes about a fourteenth of the drawing.

## Features

### All your social apps in one place

- **17 services ready to use.**

  | Chats | Social networks | Video |
  |---|---|---|
  | Messenger, WhatsApp, Telegram, Discord, Snapchat | Facebook, Instagram, X, Threads, LinkedIn, Reddit, Pinterest, Bluesky, Tumblr | TikTok, YouTube, Twitch |

- **Any other one by its address.** Type it in the list of apps, and it gets an icon on the bar like the rest. Each site
  has one icon: another address of the same site opens in it.
- **A list to choose from.** Search it, move in it with the arrow keys, or drag an app onto the bar.
- **A bar of your own.** Choose the icons and their order, and one of two themes: classic or slow black-and-white waves.
- **Unread counts on the icons.** Chats are always counted. Other services are counted from when you open them, or from the
  start with the memory saver off.

### All unread messages in one place

- **Who has written, and what.** The speech bubble in the top right corner opens a panel with the unread chats of Messenger,
  Instagram and Telegram: the app, the person and the message. The number on it says how many there are.
- **Answer right there.** A click lets the message grow into a small window with the conversation and a box for writing, in
  the colours of its service. Encrypted chats can be read there too, as the page of the service decrypts them as usual.
- **Nothing gets lost.** A message that did not go out comes back with the reason, also when you have closed the window
  meanwhile, and what you have begun to write stays with its chat.
- **Muted chats of Telegram stay out of it,** such as busy channels, unless someone has mentioned you there.
- **Straight to the service** with the arrow in the corner of the window, for photos, calls and all the rest.
- **Services that are asleep are asked too,** if you are signed in: the app opens their list of chats out of sight for as
  long as the panel is open.

### Quick to move around

- **One click or shortcut to each service.** The first nine have a number, from ⌘1 / Ctrl+1 on.
- **Nothing gets lost when you switch.** Conversations, scroll positions and unsent text stay as they were.
- **It starts where you left off,** with the same services, addresses, theme, language and window size.
- **Files go to your Downloads folder.** A tick on the icon of the service says that a file is there, and a message says
  when it could not be saved.

### What was deleted

- **An archive, if you want one.** The box icon in the panel turns it on. From then on the app keeps encrypted copies of the
  chats that you open in Messenger, Instagram and Telegram, on this computer only.
- **Compare the last two weeks.** The app goes back in the chat, compares it with the copy, and saves a file with what was
  deleted or changed: texts, photos and stickers, each with the messages around it.
- **No guesses.** What the page has not loaded is not called deleted, and the file says how far back it goes. The app cannot
  know what disappeared before it saw it. [More on the archive](docs/privacy.md#the-archive-of-conversations)

### Messages without the noise

- **One simple view for Messenger and for the messages of Instagram:** the chats, the names and the conversation, dark or
  light. The original page is one click away.
- **It shows how far your message got:** *Sending*, *Sent*, *Delivered*, *Read* or *Not delivered*, as far as the service
  tells.
- **Messages appear at once,** pale until they are sent, and you can go on writing meanwhile.
- **Drafts stay with their chat,** with the photos and files that you have chosen.
- **Your place stays.** While you read older messages, new ones do not move them away.
- **Photos open in full size,** and films, sound and shared posts are shown as well.

### Fewer adverts

- **Adverts are taken out before the page sees them,** by the marks that the services themselves give them: on Facebook,
  Instagram, Threads, X, TikTok, YouTube, Pinterest, Tumblr and Reddit. So they are not even loaded.
- **What gets through is hidden,** also on LinkedIn, and so are the empty places of advertising networks on all sites.
- **TikTok skips adverts** and goes on with the next film.
- **Videos on YouTube play without adverts**, also without YouTube Premium. What people read out in their own videos can be
  skipped as well, if you [turn that on](docs/adverts.md#sponsored-parts-of-videos).
- **Adverts inside streams on Twitch** are covered and silenced until the stream goes on.
- **Paid partnerships are hidden,** unless you want to see them.
- **Requests to about 250 advertising and tracking networks are refused** by the engine, before anything is sent.
- There is no extension to install and nothing to turn on. [What it can and cannot do](docs/adverts.md)

### Safe and private

- **One lock for everything:** Touch ID, Windows Hello or a master password. It can also lock by itself.
- **Encrypted logins.** Import passwords from your browser and fill them in with a shortcut.
- **Passkeys from your phone** for signing in to Google and Apple, on macOS.
- **Services stay separate.** Each one shows only its own pages and what signing in to it needs.
- **No server, no account, no telemetry.** The whole story is under [Security](#security) and [Privacy](#privacy).

### Light on your computer

- **No memory spent on services you do not use.** A service opens when you choose it and sleeps three minutes after you
  leave it, and then opens again at the last address. With the memory saver off, all services open at the start and sleep
  after 10 minutes. A page where nobody is signed in is closed after two minutes either way.
- **Only what is in sight is drawn.** Posts far away are left out of drawing, blur behind panels is switched off, and pages
  are not kept for going back.
- **Extras can go:** shelves of short videos, suggestions, trends and news around the posts, and videos that start by
  themselves.
- **No imitation of a graphics chip.** On Linux without one, pages are drawn plainly, which takes about a quarter of the
  memory and moves more smoothly.
- **Awake when it matters.** Messenger, WhatsApp, Telegram and Discord never sleep, and neither does a page with unsent text or a
  chosen photo, a call, something playing, a download or an open sign-in window.
- **Lighter videos on weaker computers.** With up to 8 GB of memory or 4 processor threads, pages are asked to play H.264,
  which nearly every graphics chip can play by itself.
- **It gets over trouble.** A page that crashes loads again, and one broken service does not hold up the others.

### At home on your system

- **macOS, Windows and Linux,** on ARM64 and x86-64.
- **Dark or light like your system,** with a bar of glass. With less motion or transparency set in the system, the app
  follows; on macOS a change of transparency shows after a restart, and on Linux that setting is not read.
- **A window of its own on Windows.** No title bar and no menu bar: the bar of apps holds the buttons of the window.
- **Dark everywhere on Windows.** While the system is dark, pages without a dark look of their own, such as those for
  signing in to Facebook and WhatsApp, are darkened as well.
- **23 languages,** also from right to left. It starts in the language of your system, and you can [change it](#language)
  at any time.

### Differences between systems

| | macOS | Windows | Linux |
|---|---|---|---|
| Engine | WebKit | WebView2 (Chromium) | WebKitGTK |
| Unlocking | Touch ID or the Mac password | Windows Hello | master password |
| Imported logins | Keychain | encrypted by Windows (DPAPI) | encrypted file |
| Passkey from a phone | yes | no | no |
| Menu bar | at the top of the screen | none; right-click the key for accounts | in the window |
| Pages without a dark look are darkened | no | yes | no |
| Automatic lock counts | time without using the Mac | time without using the computer | time without using the app |

A Mac without a password and Windows without Hello use a master password too.

## Install

Download the program for your computer. All files are in the
[latest release](https://github.com/just-a-Simon/social-centre/releases/latest).

| System | ARM64 | x86-64 | Needs |
|---|---|---|---|
| macOS 14 or newer | [`social-centre-macos-arm64.dmg`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-macos-arm64.dmg) | [`social-centre-macos-x86_64.dmg`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-macos-x86_64.dmg) | – |
| Windows 10 or 11 | [`social-centre-windows-arm64.exe`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-windows-arm64.exe) | [`social-centre-windows-x64.exe`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-windows-x64.exe) | WebView2 (included in Windows 11) |
| Debian and Ubuntu | [`social-centre-linux-arm64.deb`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-linux-arm64.deb) | [`social-centre-linux-amd64.deb`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-linux-amd64.deb) | WebKitGTK 4.1 (installed with it) |
| Other Linux | [`social-centre-linux-arm64`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-linux-arm64) | [`social-centre-linux-amd64`](https://github.com/just-a-Simon/social-centre/releases/latest/download/social-centre-linux-amd64) | WebKitGTK 4.1 |

A Mac with M1 or newer is ARM64, one with Intel is x86-64. Most computers with Windows or Linux are x86-64.

- **macOS:** open the disk image and drag *Social Centre* onto *Applications*. The app is not signed with an Apple
  certificate, so macOS may block the first start. In that case open **System Settings → Privacy & Security** and choose
  **Open Anyway**.
- **Windows:** start the `.exe`. It is the whole program and needs no installation, so put it wherever you like. It is not
  signed, so SmartScreen may show a warning: choose **More info → Run anyway**.
- **Debian and Ubuntu:** `sudo apt install ./social-centre-linux-amd64.deb` (or `arm64`).
- **Other Linux:** `chmod +x social-centre-linux-amd64`, then start it. There is also a `.tar.gz` with the icon and the entry
  for the menu.

`SHA256SUMS.txt` in the release tells whether a file has arrived as it was built. To have the newest state between two
releases, [build the app yourself](docs/development.md#building) or, signed in to GitHub, take the files of the latest run
on `main` in the **Actions** tab. What has changed is in the [list of changes](CHANGELOG.md).

## First steps

1. **Unlock.** Confirm with Touch ID or Windows Hello. If your system has neither, set a master password of at least
   8 characters.
2. **Choose your services.** Click **+** on the left of the bar or press ⌘A / Ctrl+A. Pick an app from the list,
   which is grouped into chats, social networks and video, or type the address of any other site.
3. **Sign in** to each service as you would in a browser. You stay signed in after a restart.
4. **Lock** with ⌘L / Ctrl+L whenever you leave the computer, or choose at the bottom of the list of apps after how many
   minutes the app should do it by itself.

## Controls

### Shortcuts

| Action | macOS | Windows and Linux |
|---|---|---|
| Open the service with this position on the bar | ⌘1 – ⌘9 | Ctrl+1 – Ctrl+9 |
| List of apps (selects text while you are typing) | ⌘A | Ctrl+A |
| Unread messages | ⌘⇧N | Ctrl+Shift+N |
| Lock | ⌘L | Ctrl+L |
| Reload | ⌘R | Ctrl+R |
| Back / forward | ⌘[ / ⌘] | Ctrl+[ / Ctrl+] |
| Home page of the service | ⌘⇧H | Ctrl+Shift+H |
| Fill in login | ⌘⇧L | Ctrl+Shift+L |
| Fill in the next account | ⌘⇧K | Ctrl+Shift+K |
| Quit | ⌘Q | Ctrl+Q |

### The bar

| To do this | Do that |
|---|---|
| Open a service | click its icon |
| Move an icon | drag it, or focus it and press Alt/⌥ with an arrow key; the number shortcuts follow the order |
| Open the list of apps | click **+** |
| Fill in a login | click the key |
| Import or delete logins | menu **Accounts**; on Windows, right-click the key |
| Lock | click the padlock |
| See all unread messages | click the speech bubble in the corner |
| Read a conversation there and answer | click the message, write and press Enter; Shift+Enter starts a new line |
| Go back to the list, or close the panel | Escape |

### The list of apps

| To do this | Do that |
|---|---|
| Find an app | type a part of its name, its address or its group |
| Move in the list | arrow keys |
| Open an app and add it to the bar | Enter, a click, or drag it onto the bar |
| Add another site | type its address, such as `example.com`, and press Enter |
| Take an app off the bar | Delete, or the cross next to it; this closes the app but does not sign you out |
| Change the theme of the bar or the language | at the top of the list |
| Make the bar, the list and the panel larger or smaller | **−** and **+** at the bottom of the list; a small window may allow less |
| Lock by itself after a while | at the bottom of the list |
| Block adverts, hide extras, save memory | **Adverts and memory** at the bottom of the list |
| Close the list | Escape |

### Messages

| To do this | Do that |
|---|---|
| Send | Enter, or the arrow |
| Start a new line | Shift+Enter |
| Attach files | the paper clip, or paste them |
| Find a person | the search above the chats |
| See a photo in full size | click it; Escape or another click closes it |
| Change between dark and light | the sun or the moon in the header |
| See the original page | the window button next to **Chats** |
| Go to the rest of Instagram | the house next to **Chats** |

### Filling in passwords

1. Export your passwords to a CSV file from Chrome, Edge, Firefox, Safari or Apple Passwords.
2. Choose **Accounts → Import Logins from a CSV File…**. Only logins for the 17 built-in services are kept.
3. Let the app delete the CSV file when it offers to: it holds **all** your passwords as plain text.
4. On a sign-in page press ⌘⇧L / Ctrl+Shift+L. With several accounts, ⌘⇧K / Ctrl+Shift+K fills in the next one.

### Signing in with a passkey from your phone (macOS)

When Google or Apple asks for a passkey, a QR code appears. Scan it with the camera of the phone that holds the passkey.
Both devices need Bluetooth, and macOS asks for permission the first time. This works only for signing in, not for
creating passkeys or using ones stored on the Mac.

### Messenger and Instagram

The app draws its own simple view over the page of the service, which keeps running underneath. The original page is
needed for signing in, the PIN of encrypted chats, calls, new chats and requests from strangers.

Messages are sent through the page's own box, and only if it belongs to the chat on the screen and holds exactly what you
have written. When the app is not sure, it sends nothing and gives the text back.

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
> [Corrections are welcome.](docs/development.md#common-changes)

- The services themselves use the language of your account there, not the one of the app.
- Some buttons come from the system and stay in its language, such as those in messages on Windows. On macOS the
  system's own windows follow your choice after a restart of the app.

## Security

### What it protects from, and what not

| Danger | What the app does |
|---|---|
| Someone sits down at your unlocked computer | The lock covers all services at once, by a shortcut or by itself after a while. It also closes the windows that pages have opened, and the title no longer says what was open |
| Someone copies the file with your logins | It is encrypted; without your account in the system or the master password it is of no use |
| A page tries to read your logins | Pages cannot talk to the app. A login is filled in only when you ask for it, and only on the service's own pages over HTTPS |
| A link leads to a false page | A service shows only its own domains and what signing in needs. Lookalikes such as `x.com.evil.test` do not count |
| A page opens windows by itself while you are away | None opens over the lock screen |
| Someone copies your whole disk | **Not covered.** Signed-in sessions are kept by the engine, as in any browser. Use FileVault, BitLocker or LUKS |
| Harmful software runs in your account | **Not covered.** It can do whatever you can |

### Encryption of imported logins

The logins are always encrypted on the disk. They have to be encrypted and not hashed, because a sign-in form needs the
password itself.

| System | Where | How |
|---|---|---|
| macOS | Keychain | encrypted by the system |
| Windows | `logins.dpapi` | DPAPI, tied to your Windows account on this computer |
| Linux, and wherever there is no Touch ID, Mac password or Windows Hello | `vault.bin` | XChaCha20-Poly1305 with a key from your master password |

The file with a master password works like this:

- **The key** comes from the password by **Argon2id** with 64 MiB of memory, 3 passes and one lane. That is a moment for
  you, and expensive for anyone who wants to guess in bulk. The salt has 16 random bytes and is made anew for each vault.
- **The contents** are encrypted with **XChaCha20-Poly1305**, with a new random 24-byte nonce for each save. The cipher
  also covers the header, so any change to the file is noticed.
- **Neither the password nor the key is stored.** The password is right if the file opens.
- **In memory,** the key, the decrypted list and the passwords in it are wiped after use, and locking throws the key away.
  Copies made on the way by the system, the engine or while a CSV file is read, such as in a sign-in form, are not.
- **Files are private.** On macOS and Linux only you can read them. The logins and the saved state are written to a
  temporary file first, so that a crash cannot leave half of one.

### The master password

- It has at least 8 characters, of any kind.
- **Nobody can recover it.** **I forgot my password** deletes the imported logins and signs you out everywhere. Otherwise
  it would be a way around the lock. If that is interrupted, the app finishes it at the next start before anything else.
- If Touch ID or Windows Hello worked before but is missing now, the app does not let anyone choose a new password. You can
  try again or start over in the same way.

### The lock

- It protects the window of the app. Pages keep running under it, so that calls and new messages are not cut off, but
  nothing of them can be seen or used.
- The automatic lock is off until you choose a time. It also counts the time while the computer sleeps, and it does not
  wait for a video to end.
- On Linux it counts from your last use of the app, as not every desktop tells how long the computer has not been used.
- Unsent text and scroll positions are still there after unlocking.

### Pages

- **Only HTTPS,** and certificates are checked by the engine.
- **Nobody else is asked for anything,** unless you turn on the skipping of sponsored parts of YouTube videos. Then
  SponsorBlock is asked, [without learning which video](docs/adverts.md#sponsored-parts-of-videos).
- **Links to other sites are stopped,** both in the page and in new windows. A page that gets away by itself is brought
  back, and after three times in a row it is closed.
- **Camera, microphone and location** are never granted by the app. The engine or the system asks you, or refuses.
- **The one exception to "pages cannot talk to the app"** is the passkey request on macOS, and only from the sign-in pages
  of Google and Apple.

### Dependencies

Every change is checked against the [RustSec](https://rustsec.org) list of known vulnerabilities, versions are fixed in
`Cargo.lock` and `package-lock.json`, and Dependabot looks for newer ones every week. The code for phone passkeys is a
[copy with small, marked changes](vendor/webauthn-authenticator-rs/README.md).

Found a weakness? Please report it privately under **Security → Report a vulnerability** if that is offered, and leave out
the details in a public issue.

## Privacy

Social Centre has no server, no account and no telemetry. Your computer talks directly to the services you use, and they
see you as they would in a browser. The services themselves collect what they always do.

What the app keeps, all on your computer:

| What | Why |
|---|---|
| Icons on the bar, theme, language, time until the lock, window size | to start as you left it |
| The last address in each service | to open it at the same place |
| Domains of sites that you have added | to keep you signed in there, also after you take them off the bar |
| Names and addresses of the top 20 chats in Messenger | to show the list at once. Never messages |
| Imported logins | to fill them in; always encrypted |
| Cookies and other data of the sites | to keep you signed in; kept by the engine |
| A log of errors and events | to find out what went wrong |

The log holds no passwords, user names, messages, page titles or full addresses, only the names of services and hosts. It
stays on your computer and never takes more than two files of about 1 MB.

| System | Folder |
|---|---|
| macOS | `~/Library/Application Support/SocialCentre` |
| Windows | `%LOCALAPPDATA%\SocialCentre` |
| Linux | `~/.local/share/SocialCentre` |

[More about privacy](docs/privacy.md)

## How it works

```mermaid
flowchart TB
  user([You]) --> bar["Bar, list of apps and lock screen<br/>src/ui/shell.html"]
  bar <--> core["The app in Rust<br/>src/main.rs"]
  core --> vault["Encrypted logins<br/>src/vault.rs, src/password.rs"]
  core --> state["Saved state and log<br/>src/state.rs, src/log.rs"]
  core --> pages["One page for each service<br/>in the engine of your system"]
  scripts["Our scripts in pages: messages, adverts, links, sleep<br/>src/ui/*.js"] --> pages
  pages <--> net([The services])
```

- **Each service is a page of its own** in the engine of your system. Switching only shows another one, which is why
  nothing is lost.
- **The app and the pages are kept apart.** The bar talks to the app; pages do not. The app asks a page simple questions,
  such as whether something unsent is there, and treats the answers with suspicion.
- **The view of messages stays inside the page.** It reads what the page shows and draws it again, so your messages never
  reach the Rust part of the app or the disk.
- **When in doubt, nothing happens.** An uncertain post is not hidden, an uncertain message is not sent, and a page that
  may hold something of yours is not closed.

| Part | Where |
|---|---|
| Window, switching, locking | `src/main.rs`, `src/msg.rs`, `src/menu.rs` |
| Who is signed in, what may sleep, when to lock | `src/watch.rs` |
| Services and rules for addresses | `src/services.rs` |
| Logins and the master password | `src/vault.rs`, `src/password.rs` |
| What differs between systems | `src/platform/` |
| Languages | `src/i18n.rs`, `src/i18n/` |
| Adverts, lighter pages and videos, switches | `src/ads.rs`, `src/options.rs`, `src/video.rs` |
| Bar and scripts for pages | `src/ui/` |

### Quality

- **Rust tests** cover the rules for addresses, the vault, the saved state, sleeping and locking. One of them opens a
  window and checks that the engine really refuses adverts.
- **Tests of the page scripts** run in WebKit and in Chromium, the engines of the app, on small made-up pages without any
  network or account.
- **Every pull request** is built and tested on Linux and Windows, for both processors, and every change on `main` on macOS
  as well.
- **By hand,** the app has been tried on Linux with stand-ins for the services. The sending of messages on the real pages
  of Instagram, and this version on macOS and Windows, still need a try by a person.

## Known limits

- **The views of messages, some counts and the hiding of adverts depend on other people's pages** and can break when those
  change. The original page still works. A count that cannot be read for a minute disappears, and the log says so.
- **YouTube does not allow ad blockers** and may show a warning, stop playing videos or limit an account.
- **Unread counts depend on the services.** Messenger counts chats, not messages, and Facebook only its notifications.
  Other services show a number only if they put it in the page title. A sleeping service keeps the count it had when it
  fell asleep.
- **The app is not signed** with a certificate, so macOS and Windows warn at the first start.
- **On Windows,** a separate window opened by a page is not checked again when it moves on to another address, and the
  shortcuts of the app do not work in it. Go back to the main window to lock.
- **Unsent text** survives switching and locking, but not a restart or a crash of the page.
- **A site that you have added and that signs in through another company** cannot always do so, as the app shows only that
  site, Google and Apple.
- **The translations were made by a machine** and have not been checked by people who speak these languages.

- **With the memory saver on,** a service that has slept takes a moment to open and forgets how far you had scrolled.
  Something unsent, a call or a download always keeps it awake.
- **Adverts change.** The services change their data and pages, and new kinds of adverts can get through until the app is
  updated. Most of this has been tested on made-up pages, not with real accounts.

## Troubleshooting

| Problem | What to do |
|---|---|
| Nothing starts on Windows 10 | Install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft. |
| Messenger shows no chats | Click the window button next to **Chats** and check whether the page asks for a sign-in or a PIN. |
| No QR code for a passkey | Turn on Bluetooth and allow it for Social Centre in **System Settings → Privacy & Security → Bluetooth**. |
| "No sign-in fields found" | Open the sign-in page of the service first. If the password is on a second screen, fill in again there. |
| Adverts from other networks show up everywhere | Look for `ads.filter.unavailable` in the [log](docs/privacy.md#what-the-app-keeps): the engine did not accept the list. |
| Messages of Instagram show the original page | It has changed, or it is a request from a stranger, which only the page can accept. |
| A site does not work or asks to turn off an ad blocker | Turn off **Block adverts and sponsored posts** under **Adverts and memory**. |
| A post that you wanted is missing | Turn off **Hide paid partnerships too** in the same place. |
| A link does nothing | It leads to another site. Copy its address and open it in your browser. |
| A file is not in Downloads | A message says when it could not be saved. Links of chats expire: reload the page and try again. |
| Something else | Look into `social-centre.log` in the folder [listed here](docs/privacy.md#what-the-app-keeps) and attach it to your report. |

## Development

Social Centre is written in Rust with [tao](https://github.com/tauri-apps/tao) and
[wry](https://github.com/tauri-apps/wry). It uses WebKit on macOS, WebView2 on Windows and WebKitGTK on Linux.

```sh
cargo run                                   # start the app
cargo test && cargo clippy --all-targets    # check the Rust part
cd tests/ui && npm ci && npm test           # check the scripts for pages
```

On Linux you need the packages from `scripts/linux.Dockerfile`, and for the page tests once
`npx playwright install webkit chromium`.

[How to build, test and change it](docs/development.md) · [Adverts](docs/adverts.md) · [Privacy](docs/privacy.md)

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
