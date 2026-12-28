<div align="center">

<img src="assets/icon.png" width="128" alt="Social Centre icon: a person in front of others who fade into the distance">

# Social Centre

**All your social media and messengers in one place, so that you move between them faster.**

One window, one lock and nothing but social media. Runs on macOS, Windows and Linux.

[![Rust 2024](https://img.shields.io/badge/Rust-2024-dea584?logo=rust&logoColor=white)](Cargo.toml) [![UI: wry](https://img.shields.io/badge/UI-wry-b7410e)](https://github.com/tauri-apps/wry) [![Platform: macOS, Windows, Linux](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-444444)](#install) [![License: MIT](https://img.shields.io/badge/license-MIT-4c9a4c)](LICENSE) [![Build status](https://github.com/just-a-Simon/social-centre/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/just-a-Simon/social-centre/actions/workflows/build.yml)

[Purpose](#purpose) · [Features](#features) · [Install](#install) · [First steps](#first-steps) · [Shortcuts](#shortcuts) · [Privacy](#privacy) · [Troubleshooting](#troubleshooting) · [Development](#development)

</div>

Social Centre is one home for all your social media, not an app for a few chosen services. It brings chats, social
networks and video together in a single desktop app: 16 services are ready to use, and you can add others by their
address. Switch between them with a click or a shortcut, see at a glance where something new is waiting, and lock them
all at once.

## Purpose

The main goal of Social Centre is to get you from one messenger to the next faster, whether you talk to clients and
colleagues for business or keep in touch with people you know.

- **For business and for contact.** Every service is one click or shortcut away, so you reply sooner and do not search
  for the right tab.
- **One central place.** Your messengers and social networks are together, and you always know where to look for them.
- **Only for social media.** The app is meant for browsing social media and for nothing else. It does not replace your
  browser: links that lead to other sites do not open in it.

## Features

### All your social apps in one place

- **16 services ready to use.**

  | Chats | Social networks | Video |
  |---|---|---|
  | Messenger, WhatsApp, Discord, Snapchat | Facebook, Instagram, X, Threads, LinkedIn, Reddit, Pinterest, Bluesky, Tumblr | TikTok, YouTube, Twitch |

- **Any other one by its address.** Type it in the list of apps, and it gets an icon on the bar like the rest.
- **A list to choose from.** Search it, move in it with the arrow keys, or drag an app onto the bar.
- **A bar of your own.** Choose the icons and their order, and one of two themes: classic or slow black-and-white waves.
- **Unread counts on the icons**, also for services you have not opened yet.

### Quick to move around

- **One click or shortcut to each service.** The first nine have a number, from ⌘1 / Ctrl+1 on.
- **Nothing gets lost when you switch.** Conversations, scroll positions and unsent text stay as they were.
- **It starts where you left off,** with the same services, addresses and window size.
- **A calmer Messenger.** Only chats, names and the conversation, in a plain dark or light look without glass, so that it
  stays quick on weak computers. It says whether your messages were sent, delivered and read.
- **Fewer adverts.** Requests to advertising networks are refused, sponsored posts are hidden and videos on YouTube play
  without adverts, all without an extension. [What it can and cannot do](docs/adverts.md)

### Safe and private

- **One lock for everything.** Touch ID, Windows Hello or a master password.
- **Sign-in help.** Import passwords from your browser and fill them in with a shortcut. They are stored encrypted. On
  macOS you can also use a passkey from your phone for Google and Apple.
- **Services stay separate.** Each one shows only its own pages and what signing in to it needs.
- **No server, no account, no telemetry.** [What stays on your computer](docs/privacy.md)

### Light on your computer

- **Small,** because it uses the browser engine that comes with your system.
- **No memory spent on services you do not use.** A page where nobody is signed in is closed two minutes after you leave
  it. Others sleep after 10 minutes out of sight and open again at the last address. Messenger, WhatsApp and Discord
  stay awake, and so does a page with unsent text or a chosen photo, a call, something playing, a download or an open
  sign-in window.
- **It gets over trouble.** A page that crashes loads again, and one broken service does not hold up the others.

### At home on your system

- **macOS, Windows and Linux,** on ARM64 and x86-64.
- **A look of glass**, dark or light like your system. With less transparency or motion set in the system, the app
  follows; on macOS a change of transparency shows after a restart, and on Linux that setting is not read.
- **A window of its own on Windows.** No title bar and no menu bar: the bar of apps holds the buttons of the window. Pages
  fill the window and have the same corners.
- **Dark everywhere on Windows.** While the system is dark, pages without a dark look of their own, such as those for
  signing in to Facebook and WhatsApp, are darkened as well.
- **23 languages,** also from right to left. It starts in the language of your system, and you can [change it](#language)
  at any time.

## Install

There are no published releases yet. You can [build the app yourself](docs/development.md#building) or, signed in to GitHub,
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
> [Corrections are welcome.](docs/development.md#common-changes)

- The services themselves use the language of your account there, not the one of the app.
- Some buttons come from the system and stay in its language, such as those in messages on Windows. On macOS the
  system's own windows follow your choice after a restart of the app.

### Filling in passwords

1. Export your passwords to a CSV file from Chrome, Edge, Firefox, Safari or Apple Passwords.
2. Choose **Accounts → Import Logins from a CSV File…**. On Windows, right-click the key on the bar for this
   menu. Only logins for the 16 built-in services are kept.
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

## Privacy

Social Centre has no server, no account and no telemetry. Your computer talks directly to the services you use, and they
see you as they would in a browser.

- **The lock protects the app window.** It does not encrypt your signed-in sessions on the disk; use FileVault,
  BitLocker or LUKS for that.
- **The master password cannot be recovered.** **I forgot my password** deletes the imported logins and signs you out
  everywhere.
- **Links to other sites do not open,** not even in your browser.

[Where logins are kept, and what the app stores](docs/privacy.md)

## Good to know

- **Unread counts depend on the services.** Messenger counts chats, not messages, and Facebook only its notifications.
  Other services show a number only if they put it in the page title. A sleeping service keeps the count it had when it
  fell asleep.
- **The Messenger view and some counts can break** when Facebook changes its page. The original page still works.
  A count that cannot be read for a minute disappears, and the log says so.
- **Files that you download** go to your Downloads folder. A tick on the icon of the service says that a file is there,
  and a message says when it could not be saved.
- **A site that always redirects to another domain** goes back to its home page three times and is then closed.
  Choose its icon to try again.
- **On Windows,** a separate window opened by a page is not checked again when it moves on to another address.
- **A service you are not signed in to** is closed two minutes after you leave it and loads again when you choose it. That
  also goes for sites you only browse as a guest. A page stays open while it holds text you have typed, waits for a
  code from a message, downloads a file or has a sign-in window open. So does a video on YouTube, which sleeps after 10
  minutes like the pages of services you are signed in to.
- **Unsent text** survives switching and locking, but not a restart.

## Troubleshooting

| Problem | What to do |
|---|---|
| Nothing starts on Windows 10 | Install the [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) from Microsoft. |
| Messenger shows no chats | Click the window button next to **Chats** and check whether the page asks for a sign-in or a PIN. |
| No QR code for a passkey | Turn on Bluetooth and allow it for Social Centre in **System Settings → Privacy & Security → Bluetooth**. |
| "No sign-in fields found" | Open the sign-in page of the service first. If the password is on a second screen, fill in again there. |
| Adverts from other networks show up everywhere | Look for `ads.filter.unavailable` in the [log](docs/privacy.md#what-the-app-keeps): the engine did not accept the list. |
| Something else | Look into `social-centre.log` in the folder [listed here](docs/privacy.md#what-the-app-keeps) and attach it to your report. |

## Development

Social Centre is written in Rust with [tao](https://github.com/tauri-apps/tao) and
[wry](https://github.com/tauri-apps/wry). It uses WebKit on macOS, WebView2 on Windows and WebKitGTK on Linux.

[How to build, test and change it](docs/development.md)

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
