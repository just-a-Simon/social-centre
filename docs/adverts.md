# Adverts

Social Centre keeps adverts out of pages without an extension, and there is nothing to turn on.

## How it works

1. **Requests to about 160 advertising and tracking networks are refused** by the browser engine itself, before anything
   is sent. A site may still load from its own domain.
2. **Adverts that a site serves by itself are hidden**, also those that come with scrolling: sponsored posts on
   Facebook, Instagram, Threads, X, LinkedIn, TikTok and Pinterest, adverts between posts on Reddit and Tumblr, between
   videos on YouTube, and next to the page on Facebook, LinkedIn and Twitch. On all sites the empty places of
   advertising networks go too.
3. **Videos on YouTube play without adverts**, also without YouTube Premium, on YouTube itself and in frames on other
   sites. The app takes the list of adverts out of what the player gets with a video, and sponsored videos out of
   Shorts. An advert that starts anyway is hidden, muted and skipped.

## What always stays

A post that is hidden by mistake is worse than an advert that is shown, so when in doubt the app shows it:

- A post disappears only with a sign that ordinary posts do not have, or with a label such as *Sponsored* in the place
  where others have their date. The size of a frame or its place on the page is never enough.
- Chats are not searched at all: Messenger, WhatsApp, Discord, Snapchat and messages in other services. Windows that
  wait for an answer, such as those about cookies, sign-in forms, captchas and players stay too.
- Paid partnerships of people you follow are posts, not adverts.

## What still gets through

- **Adverts inside videos** on Twitch and TikTok, in stories, and those that people read out in their own videos on
  YouTube.
- **Promoted trends on X, promoted jobs on LinkedIn** and adverts that look like any other part of the page.
- **Adverts with a label that the app does not know.** It knows labels in its own languages, but nobody has checked them
  on the real pages in each one. When a service changes its page, its sponsored posts may come back until the app is
  updated.
- **Sponsored posts that look different from what the app expects.** So far only Reddit and YouTube have been checked on
  the real pages, both without an account. The rest follows descriptions of these pages.
- **Smaller networks**, mostly on sites that you add yourself. The list is short and comes with the app; nothing is
  downloaded later.

## YouTube

A video may start after up to 20 seconds of silence: its servers seem to wait for as long as the adverts would take.
YouTube does not allow ad blockers, so it may show a warning, stop playing videos or limit an account, and a change of
its player can bring adverts back. Requests to advertising networks are not refused there, as that is easy for the page
to notice.

## Sites that object

Some sites ask you to turn off ad blockers. There is no switch for that yet.

## Differences between systems

| System | How requests are refused | Differences |
|---|---|---|
| macOS | content rules of WebKit, as in Safari's blockers | also in the windows that pages open |
| Linux | content filters of WebKitGTK | not in the windows that pages open |
| Windows | WebView2 asks the app about addresses that look like adverts | not in the windows that pages open; WebView2 older than version 122 does not ask about frames of other sites |

If adverts from other networks show up everywhere, look for `ads.filter.unavailable` in the
[log](privacy.md#what-the-app-keeps): the engine did not accept the list.

To change what is refused or hidden, see [Development](development.md#common-changes).
