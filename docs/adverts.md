# Adverts

Social Centre keeps adverts out of pages without an extension, and there is nothing to turn on. What you can turn off, or
make stricter, is in the list of apps under **Adverts and memory**.

## How it works

1. **Adverts are taken out of the data** that a service sends to its own page, before the page sees them. So they are never
   drawn and their films are never loaded, and a list goes on with the next post or film. This works by the marks that the
   services give their own adverts, on Facebook, Instagram, Threads, X, TikTok, YouTube, Pinterest, Tumblr and Reddit.
2. **Requests to about 250 advertising and tracking networks are refused** by the browser engine itself, before anything
   is sent. A site may still load from its own domain.
3. **Adverts that a site serves by itself are hidden** if they got through, also those that come with scrolling: sponsored posts on
   Facebook, Instagram, Threads, X, LinkedIn, TikTok and Pinterest, adverts between posts on Reddit and Tumblr, between
   videos on YouTube, and next to the page on Facebook, LinkedIn and Twitch. On all sites the empty places of
   advertising networks go too.
4. **On TikTok, an advert is skipped.** Those further down are gone before you get there, and one that turns out to be an
   advert while you look at it is silenced, and the next film comes.
5. **On Twitch, an advert inside a stream is neither seen nor heard.** It cannot be left out, so the picture stays dark
   until the stream goes on.
6. **Videos on YouTube play without adverts**, also without YouTube Premium, on YouTube itself and in frames on other
   sites. The app takes the list of adverts out of what the player gets with a video, and sponsored videos out of
   Shorts. An advert that starts anyway is hidden, muted and skipped.

## What you can choose

| Choice | At first | What it does |
|---|---|---|
| Block adverts and sponsored posts | on | all of the above. Turn it off for a site that does not work without adverts |
| Hide paid partnerships too | on | hides posts that say that a company has paid their author, also of people you follow |
| Skip sponsored parts of YouTube videos | off | leaves out what people read out in their own videos, see below |

Pages load again to follow a change, except those with something unsent.

### Sponsored parts of videos

Nobody but a viewer can tell where someone reads out an advert, so the app asks [SponsorBlock](https://sponsor.ajay.app),
where viewers note such parts. This is off until you turn it on, because it is the one thing for which the app asks
somebody other than the services themselves. It sends only the first four characters of a hash that very many videos share,
without cookies or the address of the page. So SponsorBlock learns that someone at your address watches YouTube, but not
which video. The data belongs to SponsorBlock and is under
[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).

## What always stays

A post that is hidden by mistake is worse than an advert that is shown, so when in doubt the app shows it:

- A post disappears only with a sign that ordinary posts do not have, or with a label such as *Sponsored* in the place
  where others have their date. The size of a frame or its place on the page is never enough.
- Chats are not searched at all: Messenger, WhatsApp, Telegram, Discord, Snapchat and messages in other services. Windows that
  wait for an answer, such as those about cookies, sign-in forms, captchas and players stay too.
- A list never comes back empty, as pages would then stop loading more. If a service sends nothing but adverts, one is
  left in the data and hidden on the page.

## What still gets through

- **What a service does not mark as an advert**, such as someone who praises a product without saying that they are paid.
- **Promoted jobs on LinkedIn,** as most jobs there are promoted, and the search would be almost empty.
- **Adverts with a label that the app does not know.** It knows labels in its own languages, but nobody has checked them
  on the real pages in each one. When a service changes its page, its sponsored posts may come back until the app is
  updated.
- **Sponsored posts that look different from what the app expects.** So far only Reddit and YouTube have been checked on
  the real pages, both without an account. The rest follows descriptions of these pages and of their data, and is tested on
  made-up ones.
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
