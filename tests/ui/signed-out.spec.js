import { expect, test } from '@playwright/test'
import { answer, open, script } from './helpers.js'

// True closes the page, so whatever the user could lose has to give null.
for (const [name, url, html, want] of [
  ['an empty sign-in form', 'https://forum.example/konto', '<input type=password>', true],
  ['a guest', 'https://www.reddit.com/r/x', '<button>Log In</button>', true],
  ['our link on a subdomain', 'https://www.reddit.com/r/x', '<a href="https://old.reddit.com/login">Log in</a>', true],
  ['a link without an address', 'https://www.reddit.com/r/x', '<a>Log in</a>', true],
  ['an empty comment box', 'https://blog.example/w', '<button>Zaloguj</button><textarea></textarea><div contenteditable></div>', true],
  ['a guest who searched', 'https://blog.example/w', '<a href=/login>Log in</a><input name=q value=kot><form role=search><input value=kot></form>', true],
  ['fields that nobody typed in', 'https://blog.example/w', '<a href=/login>Log in</a><input type=hidden value=1><input readonly value=1><input type=checkbox><input style="display:none" value=1>', true],
  ['a guest on YouTube', 'https://www.youtube.com/results', '<script>ytcfg = { get: () => false }</script><input name=search_query value=kot>', true],
  ['a guest on the first page of YouTube', 'https://www.youtube.com/', '<script>ytcfg = { get: () => false }</script>', true],
  ['a guest on a channel', 'https://www.youtube.com/@watch/shorts', '<script>ytcfg = { get: () => false }</script>', true],
  ['the QR code of Telegram', 'https://web.telegram.org/a/', '<div id=auth-qr-form>Log in to Telegram by QR Code</div>', true],
  ['the other version of Telegram', 'https://web.telegram.org/k/', '<div id=auth-pages>Log in</div>', true],
  ['a video on another site', 'https://www.reddit.com/watch?v=1', '<button>Log In</button>', true],

  ['a guest with a video', 'https://www.youtube.com/watch?v=1', '<script>ytcfg = { get: () => false }</script>', null],
  ['a guest with a short video', 'https://www.youtube.com/shorts/1', '<script>ytcfg = { get: () => false }</script>', null],
  ['a guest with a live video', 'https://www.youtube.com/live/1', '<script>ytcfg = { get: () => false }</script>', null],
  ['a typed name', 'https://forum.example/konto', '<input autocomplete=username value=a><input type=password>', null],
  ['a half-filled registration', 'https://forum.example/r', '<input name=email><input type=password autocomplete=new-password><a href=/l>Zaloguj się</a><script>document.querySelector("input").value = "a@b.c"</script>', null],
  ['a draft', 'https://blog.example/w', '<button>Zaloguj</button><textarea>komentarz</textarea>', null],
  ['a draft in a rich editor', 'https://blog.example/w', '<button>Zaloguj</button><div contenteditable><p>komentarz</p></div>', null],
  ['a draft in a shadow root', 'https://www.reddit.com/r/x', '<button>Log In</button><div id=h></div><script>h.attachShadow({ mode: "open" }).innerHTML = "<textarea>szkic</textarea>"</script>', null],
  ['an empty field for a code', 'https://x.com/i/flow/verify', '<input autocomplete=one-time-code><a href=/x>Sign in</a>', null],

  ['someone signed in to Telegram', 'https://web.telegram.org/k/', '<div id=auth-pages style="display: none">Log in</div><div id=page-chats>Anna</div>', false],
  ['a page of someone signed in', 'https://www.threads.com/', '<button>Post</button>', false],
  ['someone signed in with a video', 'https://www.youtube.com/watch?v=1', '<script>ytcfg = { get: () => true }</script>', false],
  ['a link to another site', 'https://www.reddit.com/r/x', '<a href="https://a.example">Log in</a>', false],
  ['a link through a redirect', 'https://www.facebook.com/', '<a href="https://l.facebook.com/l.php?u=x">Log in</a>', false],
  ['the second step of signing in', 'https://www.instagram.com/accounts/login/two_factor', '<input name=code><a>Log in</a>', false],
]) {
  test(`${want}: ${name}`, async ({ page }) => {
    await open(page, url, html)
    expect(await answer(page, 'signed-out')).toBe(want)
  })
}

test('null: a window for signing in is open', async ({ page }) => {
  await page.addInitScript({ content: script('keeps-awake') })
  await open(page, 'https://www.reddit.com/r/x', '<button>Log In</button>')
  await page.evaluate(() => { document.querySelector('button').onclick = () => { window.w = window.open('/login', 'login', 'width=300,height=300') } })
  await page.click('button')
  await page.waitForFunction(() => window.w)
  expect(await answer(page, 'signed-out')).toBe(null)
  await page.evaluate(() => window.w.close())
  await expect.poll(() => answer(page, 'signed-out')).toBe(true)
})
