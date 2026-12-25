import { expect, test } from '@playwright/test'
import { start, write } from './messenger-page.js'
import { answer, open } from './helpers.js'

// Pages in other languages than Polish and English. The markup of signed-out pages was copied from the real ones
// in December 2026. That of conversations is made up: they cannot be seen without an account.

for (const [name, url, html, want] of [
  ['Reddit in German', 'https://www.reddit.com/r/x', '<nav><a href="https://www.reddit.com/login/" id=login-button>Anmelden</a></nav>', true],
  ['Instagram in Greek', 'https://www.instagram.com/nasa/', '<a role=link href="/accounts/login/?next=%2Fnasa%2F&source=desktop_nav">Σύνδεση</a><main></main>', true],
  ['Threads in German', 'https://www.threads.com/@nasa', '<a role=link href="/login?show_choice_screen=false">Anmelden</a>', true],
  ['TikTok in Greek', 'https://www.tiktok.com/explore', '<button id=header-login-button>Είσοδος</button>', true],
  ['LinkedIn in German', 'https://www.linkedin.com/company/nasa', '<nav><a href="https://www.linkedin.com/login/de?session_redirect=x">Einloggen</a></nav>', true],
  ['the wall of LinkedIn in Greek', 'https://www.linkedin.com/authwall', '<main><button>Σύνδεση</button></main>', true],
  ['Facebook in German', 'https://www.facebook.com/NASA/', '<input type=email name=email><input type=password name=pass><div role=button>Anmelden</div><div><input name=email><input type=password name=pass></div>', true],
  ['Mastodon in Greek', 'https://mastodon.social/explore', '<nav><a href="/auth/sign_up">Δημιουργία λογαριασμού</a><a href="/auth/sign_in">Σύνδεση</a></nav>', true],
  ['Twitch in German', 'https://www.twitch.tv/', '<nav><button data-a-target=login-button>Anmelden</button></nav>', true],
  ['Bluesky in Spanish', 'https://bsky.app/', '<nav><button aria-label="Iniciar sesión">Iniciar sesión</button></nav>', true],
  ['a draft in German', 'https://www.reddit.com/r/x', '<nav><a href="/login/">Anmelden</a></nav><textarea>Entwurf</textarea>', null],

  ['an unknown word', 'https://blog.example/w', '<nav><a href="/konto">Σύνδεση</a><button>Anmelden</button></nav>', false],
  ['connecting with somebody on LinkedIn in French', 'https://www.linkedin.com/in/x', '<main><button>Se connecter</button></main>', false],
  ['a posted link to the sign-in page', 'https://forum.example/t/1', '<article><header><a href="/login">Hier</a></header></article><main><a href="/login">Hier</a></main><div><a href="/login">Hier</a></div>', false],
  ['the address of the sign-in page', 'https://forum.example/t/1', '<header><a href="/login">forum.example/login</a></header>', false],
  ['adding another account', 'https://git.example/', '<header><a href="/login?add_account=1">Konto hinzufügen</a><div role=menu><a href="/login">Konto wechseln</a></div></header>', false],
  ['a hidden link', 'https://forum.example/', '<nav hidden><a href="/login">Anmelden</a></nav>', false],
  ['a link to the sign-in page of another site', 'https://forum.example/', '<nav><a href="https://a.example/login">Anmelden</a></nav>', false],
  ['an article about signing in', 'https://forum.example/', '<nav><a href="/login-probleme">Anmelden</a></nav>', false],
]) {
  test(`${want}: ${name}`, async ({ page }) => {
    await open(page, url, html)
    expect(await answer(page, 'signed-out')).toBe(want)
  })
}

const PAGES = {
  German: { lang: 'de', you: 'Du', sent: 'Du hast gesendet', at: 'Um 12:34 Uhr, ', colon: ': ', chat: n => `Nachrichten in der Unterhaltung mit ${n}`,
    states: { Gesendet: 'Wysłano', Zugestellt: 'Dostarczono', Gesehen: 'Odczytano' } },
  Hungarian: { lang: 'hu', you: 'Te', sent: 'Elküldted', at: '12:34, ', colon: ': ', chat: n => `${n} beszélgetés üzenetei`,
    states: { Elküldve: 'Wysłano', Kézbesítve: 'Dostarczono', Látta: 'Odczytano' } },
  Greek: { lang: 'el', you: 'Εσείς', sent: 'Στείλατε', at: 'Στις 12:34 μ.μ., ', colon: ': ', chat: n => `Μηνύματα στη συνομιλία με ${n}`,
    states: { Στάλθηκε: 'Wysłano', Παραδόθηκε: 'Dostarczono', Διαβάστηκε: 'Odczytano' } },
  French: { lang: 'fr', you: 'Vous', sent: 'Vous avez envoyé', at: 'À 12:34, ', colon: ' : ', chat: n => `Messages dans la conversation avec ${n}`, states: {} },
  Arabic: { lang: 'ar', you: 'أنت', sent: 'لقد أرسلت', at: '12:34, ', colon: ': ', chat: n => `الرسائل في المحادثة مع ${n}`, states: {}, rtl: true },
}

/** Shows `rows` of [author, text, state] as a page in that language would; without an author they are ours. */
const show = (page, { lang, you, sent, at, colon, chat, rtl }, rows, name = 'Anna') => page.evaluate(([html, lang, rtl, label]) => {
  document.documentElement.lang = lang
  document.documentElement.dir = rtl ? 'rtl' : 'ltr'
  const log = document.querySelector('[role=log]')
  log.setAttribute('aria-label', label)
  log.innerHTML = html
}, [rows.map(([who, text, state = '']) => `<div data-virtualized=false>
  <div aria-label="${at}${who || you}${colon}${text}" aria-roledescription=x data-scope=messages_table style="width: 880px">
    <h4 dir=auto style="margin: 0; height: 0; overflow: hidden">${who || sent}</h4>
    <div style="display: flex; width: 880px; ${who ? '' : 'flex-direction: row-reverse'}">
      <div><span dir=auto>${text}</span></div><div role=toolbar style="width: 97px; height: 20px"></div></div>
    <div style="width: 880px; height: 22px"><span dir=auto>${state}</span></div></div></div>`).join(''), lang, rtl, chat(name)])

for (const [name, language] of Object.entries(PAGES)) {
  test(`${name}: our messages are told from those of others`, async ({ page }) => {
    await start(page)
    await show(page, language, [['Anna', 'a'], ['', 'b'], ['Anna', 'c']])
    await expect(page.locator('.bubble')).toHaveText(['a', 'b', 'c'])
    await expect(page.locator('.message.mine')).toHaveText(['b'])
    // One other person is no group, so nobody has to be named.
    await expect(page.locator('.author')).toHaveCount(0)
    await show(page, language, [['Anna', 'a'], ['', 'b'], ['Celina', 'c']])
    await expect(page.locator('.author')).toHaveText(['Anna', 'Celina'])
  })

  test(`${name}: a message on its way is found on the page`, async ({ page }) => {
    await start(page)
    await show(page, language, [['Anna', 'a']])
    await write(page, 'b')
    await expect(page.locator('[data-outgoing]')).toHaveCount(1)
    await page.waitForFunction(() => window.facebook.entered)
    await show(page, language, [['Anna', 'a'], ['', 'b']])
    await expect(page.locator('[data-outgoing]')).toHaveCount(0)
    await expect(page.locator('.message.mine')).toHaveText(['b'])
  })

  test(`${name}: only known states are shown`, async ({ page }) => {
    await start(page)
    for (const [state, shown] of Object.entries(language.states)) {
      await show(page, language, [['', state, state]])
      await expect(page.locator('.bubble')).toHaveText(state)
      await expect(page.locator('.state')).toHaveText(shown)
    }
    // The message itself does not count, nor words that only begin like a state.
    for (const [text, state] of [['Sent', 'xyz'], ...Object.keys(language.states).map(s => [s, `${s} xyz`])]) {
      await show(page, language, [['', text, state]])
      await expect(page.locator('.bubble')).toHaveText(text)
      await expect(page.locator('.state')).toHaveCount(0)
    }
  })

  test(`${name}: nothing is sent while the page shows another chat`, async ({ page }) => {
    await start(page)
    await show(page, language, [['Bartek', 'a']], 'Bartek')
    await write(page, 'Tylko dla Anny')
    await expect(page.locator('.error')).toHaveText('Rozmowa nie jest jeszcze gotowa.')
    expect(await page.evaluate(() => window.facebook.sent)).toEqual([])
  })
}

test('a longer name is not taken for a shorter one inside it', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { document.querySelectorAll('[role=grid] a span span')[1].textContent = 'Anna Nowak' })
  await expect(page.locator('.chat').nth(1)).toContainText('Anna Nowak')
  for (const label of ['Wiadomości w rozmowie z Anna Nowak', 'Anna Nowak beszélgetés üzenetei']) {
    await page.evaluate(label => document.querySelector('[role=log]').setAttribute('aria-label', label), label)
    await write(page, 'Tylko dla Anny')
    await expect(page.locator('.error')).toHaveText('Rozmowa nie jest jeszcze gotowa.')
  }
  expect(await page.evaluate(() => window.facebook.sent)).toEqual([])
})

test('a chat named like a word of the label does not stop sending', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    document.querySelectorAll('[role=grid] a span span')[1].textContent = 'beszélgetés'
    document.querySelector('[role=log]').setAttribute('aria-label', 'Anna beszélgetés üzenetei')
  })
  await expect(page.locator('.chat').nth(1)).toContainText('beszélgetés')
  await write(page, 'Hej')
  await expect.poll(() => page.evaluate(() => window.facebook.sent)).toEqual(['Hej'])
})

for (const [name, labels, want] of [
  ['another comma', ['Messenger، 2 غير مقروءة', 'الإشعارات، 3 غير مقروءة'], '3'],
  ['another word before Messenger', ['Öffne Messenger, 2 ungelesen', 'Benachrichtigungen'], ''],
  ['a label built in another way', ['Messenger', '3 ungelesene Benachrichtigungen'], ''],
]) {
  test(`unread-facebook: ${name}`, async ({ page }) => {
    await open(page, 'https://www.facebook.com/', `<div role=banner><div role=navigation>${labels.map(l => `<div role=button aria-label="${l}"></div>`).join('')}</div></div>`)
    expect(await answer(page, 'unread-facebook')).toBe(want)
  })
}
