# Development

How to build and test Social Centre, and where to change what.

## Building

You need Rust 1.92 or newer on macOS. The Linux and Windows packages are built in Docker, from any system.

```sh
./scripts/macos.sh arm64        # or x86_64; building for the other CPU needs rustup
./scripts/linux.sh arm64        # or amd64
./scripts/windows.sh            # both CPUs
```

The results go to `dist/`.

### Making a release

1. Raise `version` in `Cargo.toml`, run `cargo build` for `Cargo.lock`, and describe the changes under a heading with that
   version in `CHANGELOG.md`.
2. When that is on `main`, choose **Actions → Build → Run workflow** and tick **release**.

This tests and builds everything, starts each program once, and publishes exactly those files. If any part fails, nothing
is published.

After changing `assets/icon.svg`, run `./scripts/icon.sh` to regenerate the other icon files. It needs macOS and Chrome.

## Testing

```sh
cargo test
cargo clippy --all-targets
```

`cargo test` also opens a small hidden window and checks that the engine of your system refuses adverts. The pages come
from the test itself. On Linux it needs a display, such as the one from `xvfb-run`, and is skipped without it.

The scripts that run inside pages, such as the view of chats, have tests of their own. They need Node.js and run the
scripts in WebKit and Chromium, the engines of the app, on small made-up pages, without any network or account:

```sh
cd tests/ui
npm ci && npx playwright install webkit chromium    # once
npm test                                            # one engine: npm test -- --project=webkit
```

GitHub Actions builds and tests every pull request on Linux and Windows, and every change on `main` on macOS as well. It
also runs clippy and looks for known vulnerabilities in the dependencies. Pull requests are not tested on macOS, and a
warning on them says so. Before merging, choose **Actions → Build → Run workflow** on the branch, or run `cargo test` and
`cargo clippy --all-targets` on a Mac.

## Where things are

| Path | What it does |
|---|---|
| `src/main.rs`, `src/msg.rs`, `src/menu.rs` | window, switching between services, commands, menu |
| `src/watch.rs` | what is noted about each service: who is signed in, crashes, when it may sleep; when the app locks itself |
| `src/services.rs` | list of services, added sites and the rules for addresses |
| `src/platform/` | everything that depends on the system |
| `src/inbox.rs`, `src/ui/inbox.js` | the unread messages of all services; `readUnread` in the script of a service finds them |
| `src/panel.rs`, `src/ui/panel.js`, `src/ui/panel.css` | the panel for both: the pages it needs, and how it looks |
| `src/archive.rs`, `src/archive/` | copies of conversations: how they are compared (`archive.rs`), what is asked of a page and when (`keeper.rs`), the encrypted files (`store.rs`) and the file with the differences (`report.rs`) |
| `src/recording.rs`, `src/ui/archive.js` | the same as far as pages are concerned: what they show, dates in their words, going back, and photos |
| `src/talk.rs` | the small window for answers: which conversation is open, which messages are on their way, and when one is given up |
| `src/password.rs`, `src/vault.rs` | master password, importing and storing logins |
| `src/i18n.rs`, `src/i18n/` | languages: the list, the choice at the first start, the texts |
| `src/ads.rs`, `src/ads/hosts.txt` | which requests are refused; `ads.rs` in `src/platform/` hands the list to the engine |
| `src/options.rs` | what the user can switch on and off, such as adverts and saving memory |
| `src/video.rs` | which computers get H.264 instead of heavier videos: up to 8 GB of memory or 4 threads; `light-video.js` in `src/ui/` tells the pages |
| `src/state.rs`, `src/log.rs` | saved state, log |
| `src/ui/` | bar, lock screen, the view of chats in Messenger and Instagram, unread counts, noticing who is signed out, noticing which pages are light, stopping links to other sites, hiding adverts, filling in logins, passkeys |
| `tests/ui/` | tests of the scripts that run inside pages |
| `tests/ads.rs` | test of refusing requests, in the real engine |
| `vendor/webauthn-authenticator-rs/` | phone passkey protocol, a copy with [small changes](../vendor/webauthn-authenticator-rs/README.md) |

## Common changes

- **To add a service,** add an entry to `SERVICES` in `src/services.rs` and its icon to `src/ui/icons/`.
- **To show the unread messages of another service,** give it an `inbox` in `src/services.rs` and a script with `readUnread`,
  which returns `{ name, texts, time, path }` for each chat, or null while it cannot tell. To answer
  there, it also needs the events `social-centre-open`, `-talk` and `-say`; `src/ui/telegram.js` has all of them, and
  `tests/ui/telegram.spec.js` shows how they are used.
- **To correct a translation,** edit its file in `src/i18n/`. Keep the names and what is in braces, such as `{name}`.
- **To add a text,** add it to `en-US.json` and to all the other files; `cargo test` names what is missing.
- **To add a language,** add its file and its entry under its continent in `LANGUAGES` in `src/i18n.rs`.
- **To refuse requests to another network,** add its host to `src/ads/hosts.txt`. The top of the file says what must not
  be there.
- **When adverts come back in the data of a service,** start with `SITES` in `src/ui/clean-data.js`. An entry needs a mark that
  only adverts have, and a test in `tests/ui/clean-data.spec.js` with an ordinary entry next to it.
- **When extras of a service come back,** start with `EXTRAS` in `src/ui/lighter.js`.
- **When sponsored posts come back,** start with `SITES` in `src/ui/hide-ads.js`. Add an ordinary post that looks
  similar to `tests/ui/ads.spec.js` as well.
- **When adverts in videos on YouTube come back,** start with `ADS` in `src/ui/youtube-ads.js`.
- **When a page is dark or light by mistake on Windows,** start with `src/ui/dark.js`. It decides what WebView2 darkens.
- **When a video does not play on a weak computer,** start with `src/ui/light-video.js`. A page may offer no H.264.
- **When Telegram is missing in the panel,** start with `VERSIONS` in `src/ui/telegram.js`. Both versions of its page are open
  source, and `tests/ui/telegram-page.js` says which files build the list.
- **When Facebook changes its page,** start with the functions named at the top of `src/ui/messenger.js`.
- **When Instagram changes its page,** start with those named at the top of `src/ui/instagram.js`. What both views share,
  such as drawing and sending, is in `src/ui/chats.js`.
