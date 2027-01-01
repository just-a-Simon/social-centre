import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import * as instagram from './instagram-page.js'
import { open, script, shell, TAGS, texts } from './helpers.js'
import * as messenger from './messenger-page.js'

const SERVICES = [
  ['Messenger', 'chats', '#a855f7', true], ['Facebook', 'social', '#1877f2', false], ['Instagram', 'social', '#e1306c', true],
].map(([name, category, color, inbox]) => ({ name, category, color, inbox, look: `${color}, #000`, icon: '', home: `https://${name.toLowerCase()}.com/` }))
const BAR = { services: SERVICES, categories: ['chats', 'social', 'video', 'added'], order: [0, 1, 2], theme: 'classic', size: 100, sizes: [80, 100, 150] }
const chat = (name, texts, more = {}) => ({ name, texts, time: '12:34', path: `/messages/t/${name}`, ...more })
const { texts: polish } = texts('shell', 'pl')

test.describe('the panel', () => {
  const show = async (page, options = {}) => {
    await page.addInitScript(() => {
      window.sent = []
      window.ipc = { postMessage: message => window.sent.push(message) }
    })
    await open(page, 'https://shell.test/', shell(options.language ?? 'pl', { bar: BAR, ...options }))
    await page.evaluate(() => { setLocked(false, '', 'password'); sent.length = 0 })
  }
  const answer = (page, index, chats, state = 'read') => page.evaluate(([index, answer]) => setInbox(index, answer), [index, { state, chats }])
  const sent = page => page.evaluate(() => window.sent)
  const mail = page => page.locator('#mail')
  const cards = page => page.locator('.mail')

  test('opens from the last icon in the corner and asks the services that can answer', async ({ page }) => {
    await show(page)
    const [icon, lock] = [await mail(page).boundingBox(), await page.locator('#lock').boundingBox()]
    expect(icon.x).toBeGreaterThan(lock.x)
    await mail(page).click()
    expect(await sent(page)).toEqual(['panel:380'])
    await expect(page.locator('#inbox .state > span:last-child')).toHaveText([`Messenger: ${polish.inbox_asking}`, `Instagram: ${polish.inbox_asking}`])
    await answer(page, 0, [])
    await answer(page, 2, [])
    await expect(page.locator('#inbox .none')).toHaveText(polish.inbox_empty)
    await page.keyboard.press('Escape')
    expect(await sent(page)).toEqual(['panel:380', 'panel:0'])
  })

  test('shows the app, the person and what they have written', async ({ page }) => {
    await show(page)
    await mail(page).click()
    await answer(page, 2, [chat('anna.k', ['Cześć', 'Jesteś?'])])
    await answer(page, 0, [chat('Bartek', ['Zadzwoń'])])
    await expect(cards(page)).toHaveCount(2)
    // In the order of the bar, whoever answers first.
    await expect(cards(page).nth(0).locator('.from')).toContainText('Messenger · nowa wiadomość')
    await expect(cards(page).nth(1).locator('.from')).toContainText('Instagram · nowa wiadomość')
    await expect(cards(page).nth(1).locator('.who')).toHaveText('anna.k12:34')
    // Only the last one until it is unfolded.
    await expect(cards(page).nth(1).locator('.words')).toHaveText('Jesteś?')
    const [from, who, words] = await Promise.all(['.from', '.who', '.words'].map(part => cards(page).nth(1).locator(part).boundingBox()))
    expect(from.y < who.y && who.y < words.y).toBe(true)
    await expect(mail(page).locator('.badge')).toHaveText('2')
    await expect(mail(page)).toHaveAttribute('aria-label', `${polish.inbox}, nieprzeczytane: 2`)
  })

  test('three dots, or a click on the message, unfold it', async ({ page }) => {
    await show(page)
    await mail(page).click()
    const long = 'Bardzo długa wiadomość. '.repeat(20).trim()
    await answer(page, 2, [chat('anna.k', ['Cześć', long])])
    const card = cards(page), dots = card.locator('.more'), words = card.locator('.words')
    const folded = (await words.boundingBox()).height
    await dots.click()
    await expect(words.locator('p')).toHaveText(['Cześć', long])
    expect((await words.boundingBox()).height).toBeGreaterThan(folded * 3)
    await expect(dots).toHaveAttribute('aria-expanded', 'true')
    await expect(dots).toBeFocused()
    await dots.click()
    await expect(words.locator('p')).toHaveText([long])
    await card.locator('.who').click()
    await expect(words.locator('p')).toHaveCount(2)
    // The same answer again keeps it as it is, and so does another message in another app.
    await answer(page, 2, [chat('anna.k', ['Cześć', long])])
    await answer(page, 0, [chat('Bartek', ['Hej'])])
    await expect(cards(page).nth(1).locator('.words p')).toHaveCount(2)
    expect((await sent(page)).filter(message => message.startsWith('chat:'))).toEqual([])
    await cards(page).nth(1).locator('.go').click()
    expect((await sent(page)).slice(-2)).toEqual(['chat:2:/messages/t/anna.k', 'panel:0'])
  })

  test('a message that cannot be shown leads straight to its chat', async ({ page }) => {
    await show(page)
    for (const part of ['.more', '.who']) {
      await mail(page).click()
      await answer(page, 0, [chat('Celina', [], { path: '/messages/e2ee/t/7/' })])
      await expect(cards(page).locator('.words')).toHaveText(polish.inbox_hidden)
      await cards(page).locator(part).click()
      expect((await sent(page)).slice(-2)).toEqual(['chat:0:/messages/e2ee/t/7/', 'panel:0'])
    }
  })

  test('tells which services are signed out or could not be read, and goes there', async ({ page }) => {
    await show(page)
    await mail(page).click()
    await answer(page, 0, [], 'signed_out')
    await answer(page, 2, [], 'failed')
    await expect(page.locator('#inbox .state > span:last-child')).toHaveText([`Messenger: ${polish.inbox_signed_out}`, `Instagram: ${polish.inbox_failed}`])
    await page.locator('#inbox .state').first().click()
    expect((await sent(page)).slice(-2)).toEqual(['select:0', 'panel:0'])
  })

  test('what people write is never taken for a part of the page', async ({ page }) => {
    await show(page)
    await mail(page).click()
    const bad = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>'
    await answer(page, 0, [chat(bad, [bad], { time: bad, path: `/messages/t/"]${bad}` })])
    await cards(page).locator('.more').click()
    await expect(cards(page).locator('.words')).toHaveText(bad)
    await expect(cards(page).locator('.who bdi')).toHaveText(bad)
    expect(await page.evaluate(() => [window.hacked, document.querySelectorAll('#inbox img, #inbox script').length])).toEqual([undefined, 0])
  })

  test('nothing of it is left behind the lock', async ({ page }) => {
    await show(page)
    await mail(page).click()
    await answer(page, 0, [chat('Bartek', ['Tajne'])])
    await page.evaluate(() => setLocked(true, '', 'password'))
    expect(await page.evaluate(() => document.body.innerHTML.includes('Tajne') || inboxes.size > 0)).toBe(false)
    await expect(mail(page).locator('.badge')).toBeEmpty()
    await page.evaluate(() => openInbox())
    await expect(page.locator('body')).not.toHaveClass(/inboxing/)
  })

  for (const titleless of [false, true]) {
    test(`the list and the panel take turns, and the page never gets the keyboard in between${titleless ? ', on Windows' : ''}`, async ({ page }) => {
      await show(page, { titleless })
      await mail(page).click()
      await page.locator('#open').click()
      await expect.poll(() => sent(page)).toEqual(['panel:380', 'drawer:380', 'panel:0'])
      await mail(page).click()
      expect((await sent(page)).slice(-2)).toEqual(['panel:380', 'drawer:0'])
      await expect(page.locator('body')).not.toHaveClass(/listing/)
      // A click on the page closes it.
      await page.evaluate(() => dispatchEvent(new Event('blur')))
      await expect(page.locator('body')).not.toHaveClass(/inboxing/)
    })
  }

  test('a service that leaves the bar takes its messages along', async ({ page }) => {
    await show(page)
    await answer(page, 2, [chat('anna.k', ['Cześć'])])
    await expect(mail(page).locator('.badge')).toHaveText('1')
    await page.evaluate(() => setBar({ services, order: [0, 1] }))
    await expect(mail(page).locator('.badge')).toBeEmpty()
  })

  test('fits into the smallest window in every language', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await show(page)
    await mail(page).click()
    await answer(page, 0, [chat('Ktoś o bardzo długim imieniu i jeszcze dłuższym nazwisku', ['w'.repeat(300)]), chat('Bartek', [])])
    await answer(page, 2, [], 'failed')
    await cards(page).first().locator('.more').click()
    const problems = []
    for (const tag of TAGS) {
      await page.evaluate(now => setLanguage(now), texts('shell', tag))
      const cut = await page.evaluate(() => {
        const outer = document.querySelector('#inbox').getBoundingClientRect()
        return [...document.querySelectorAll('#inbox h2, #inbox .mail, #inbox .more, #inbox .go, #inbox .words, #inbox .state')].filter(e => {
          const { left, right } = e.getBoundingClientRect()
          return left < outer.left || right > outer.right || e.scrollWidth > e.clientWidth + 1
        }).map(e => e.className || e.tagName)
      })
      if (cut.length) problems.push([tag, cut])
    }
    expect(problems).toEqual([])
  })
})

test.describe('the size of the menu', () => {
  const show = async (page, size) => {
    await page.addInitScript(() => {
      window.sent = []
      window.ipc = { postMessage: message => window.sent.push(message) }
    })
    await open(page, 'https://shell.test/', shell('pl', { bar: { ...BAR, size }, framed: true }))
    await page.evaluate(() => { setLocked(false, '', 'password'); openList() })
  }

  test('goes up and down in steps, as far as there are any', async ({ page }) => {
    await show(page, 100)
    const shown = page.locator('#sizes output')
    await expect(shown).toHaveText('100%')
    await page.locator('#larger').click()
    await expect(shown).toHaveText('150%')
    await expect(page.locator('#larger')).toBeDisabled()
    await page.locator('#smaller').click()
    await page.locator('#smaller').click()
    await expect(page.locator('#smaller')).toBeDisabled()
    expect((await page.evaluate(() => sent)).filter(message => message.startsWith('size:'))).toEqual(['size:150', 'size:100', 'size:80'])
  })

  test('keeps the frame on the page, which does not change its place at the sides', async ({ page }) => {
    await show(page, 100)
    // The engine enlarges everything; for the page that is the same as a smaller window.
    for (const scale of [1, 1.5, .8]) {
      await page.setViewportSize({ width: 1200 / scale, height: 720 / scale })
      await page.evaluate(scale => { closeList(); setScale(scale) }, scale)
      const { side, below, round } = await page.locator('#frame').evaluate(e => {
        const { left, bottom } = e.getBoundingClientRect()
        return { side: left, below: innerHeight - bottom, round: parseFloat(getComputedStyle(e).borderTopLeftRadius) }
      })
      for (const [found, wanted] of [[side, 24], [below, 14], [round, 26]]) expect(found * scale).toBeCloseTo(wanted, 1)
    }
  })

  test('many icons stay clear of the buttons in the smallest window', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 })
    await page.addInitScript(() => { window.ipc = { postMessage() {} } })
    for (const count of [5, 12, 17]) {
      const services = Array.from({ length: count }, (_, i) => ({ ...SERVICES[1], name: `App ${i}` }))
      await page.unrouteAll()
      await open(page, 'https://shell.test/', shell('pl', { bar: { ...BAR, services, order: services.map((_, i) => i) } }))
      await page.evaluate(() => setLocked(false, '', 'password'))
      const edge = (selector, side) => page.locator(selector).evaluate((e, side) => e.getBoundingClientRect()[side], side)
      expect(await edge('#apps', 'left'), `${count}`).toBeGreaterThan(await edge('#open', 'right') + 9)
      expect(await edge('#apps', 'right'), `${count}`).toBeLessThan(await edge('#tools', 'left') - 9)
    }
  })
})

test.describe('asking a page', () => {
  const INBOX = readFileSync(new URL('../../src/ui/inbox.js', import.meta.url), 'utf8').replace('/*SIGNED_OUT*/false', () => script('signed-out'))
  const ask = async page => JSON.parse(await page.evaluate(INBOX) ?? 'null')
  const go = (page, path) => page.evaluate(path => {
    const question = { path, opened: false }
    dispatchEvent(new CustomEvent('social-centre-open', { detail: question }))
    return question.opened
  }, path)

  test('Messenger names its unread chats, also when only the weight of a name changes', async ({ page }) => {
    await messenger.start(page)
    expect(await ask(page)).toEqual({ chats: [] })
    await page.evaluate(() => {
      const link = document.querySelectorAll('[role=grid] a')[1]
      link.insertAdjacentHTML('beforeend', '<span dir=auto>Kiedy wpadniesz?</span><abbr>5 min</abbr>')
      // A class is nothing that the view watches.
      document.head.append(Object.assign(document.createElement('style'), { textContent: '.new span { font-weight: 700 }' }))
      link.className = 'new'
    })
    expect(await ask(page)).toEqual({ chats: [{ name: 'Bartek', texts: ['Kiedy wpadniesz?'], time: '5 min', path: '/messages/t/2' }] })
    await page.evaluate(() => { document.querySelector('.new').className = '' })
    expect(await ask(page)).toEqual({ chats: [] })
  })

  test('an encrypted chat of Messenger without a preview has nothing to show', async ({ page }) => {
    await messenger.start(page)
    await page.evaluate(() => {
      const link = document.querySelectorAll('[role=grid] a')[1]
      link.setAttribute('href', '/messages/e2ee/t/2/')
      link.querySelector('span span').style.fontWeight = 700
    })
    expect(await ask(page)).toEqual({ chats: [{ name: 'Bartek', texts: [], time: '', path: '/messages/e2ee/t/2/' }] })
  })

  test('Messenger says nothing before its list is there, and that nobody is signed in', async ({ page }) => {
    await messenger.start(page)
    await page.evaluate(() => document.querySelector('[role=grid]').remove())
    expect(await ask(page)).toBe(null)
    await page.evaluate(() => { document.body.innerHTML = '<input name=pass type=password>' })
    expect(await ask(page)).toEqual({ signed_out: true })
  })

  test('Messenger goes to a chat that it knows, and back from the original page', async ({ page }) => {
    await messenger.start(page)
    await page.evaluate(() => document.querySelector('[role=grid]').addEventListener('click', e => {
      e.preventDefault()
      history.pushState(null, '', e.target.closest('a').getAttribute('href'))
      document.querySelector('h3').textContent = 'Bartek'
      showChat('Bartek')
      showMessages(row('Bartek', 'Tu Bartek'))
    }))
    await page.locator('.top .icon').first().click()
    await expect(page.locator('.app')).toBeHidden()
    expect(await go(page, '/messages/t/2')).toBe(true)
    await expect(page.locator('.message')).toHaveText('Tu Bartek')
    expect(new URL(page.url()).pathname).toBe('/messages/t/2')
    expect(await go(page, '/messages/t/999')).toBe(false)
  })

  test('Instagram gives every message that came since the chat was read', async ({ page }) => {
    await instagram.start(page)
    await page.evaluate(() => {
      message('b0', 2, 40, { text_body: 'Przeczytane' })
      message('b2', 2, .5, { type: 'ImageContent' }, { igd_snippet: 'bartek_99 wysłał(a) zdjęcie' })
      showMessages('22', ['b2', 'b1', 'b0'])
    })
    const { chats } = await ask(page)
    expect(chats.map(({ time, ...chat }) => chat)).toEqual([{ name: 'bartek_99', texts: ['Nowe', 'bartek_99 wysłał(a) zdjęcie'], path: '/direct/t/22/' }])
    // Asking has neither opened nor read anything.
    expect(await page.evaluate(() => window.instagram.opened)).toEqual([])
    expect(new URL(page.url()).pathname).toBe('/direct/t/11/')
  })

  test('Instagram says who has written in a group, and that a message cannot be shown', async ({ page }) => {
    await instagram.start(page)
    await page.evaluate(() => {
      receipt('22', 'fbme', 0)
      message('c3', 1, .1, { text_body: 'Kto idzie?' })
      message('a3', 1, .1, { type: 'Unknown' }, { igd_snippet: '', tombstone_reason: 'E2EE' })
      showMessages('33', ['c3', 'c2', 'c1'])
      showMessages('11', ['a3', 'a2', 'a1'])
    })
    const { chats } = await ask(page)
    expect(Object.fromEntries(chats.map(({ path, texts }) => [path, texts]))).toEqual({ '/direct/t/33/': ['anna.k: Kto idzie?'], '/direct/t/11/': [] })
  })

  test('Instagram goes to a chat, and says nothing where it knows none', async ({ page }) => {
    await instagram.start(page)
    expect(await go(page, '/direct/t/22/')).toBe(true)
    await expect.poll(() => page.evaluate(() => window.instagram.opened)).toEqual(['22'])
    await expect(page.locator('.message')).toHaveText('Nowe')
    // Among the posts. The app then opens the chat by its address.
    await page.evaluate(() => history.pushState(null, '', '/'))
    expect(await go(page, '/direct/t/11/')).toBe(false)
  })

  test('Instagram cannot tell before the page has asked for its chats', async ({ page }) => {
    await instagram.start(page, { url: 'https://www.instagram.com/', html: '<div role=navigation><a href="/">Instagram</a></div><div role=main>Posty</div>' })
    expect(await ask(page)).toBe(null)
  })
})

test('Messenger and Instagram keep their own colours', async ({ page }) => {
  const look = () => page.evaluate(() => getComputedStyle(window.shadow.querySelector('.app')).getPropertyValue('--mine').trim())
  await page.emulateMedia({ colorScheme: 'dark' })
  await messenger.start(page)
  const first = await look()
  const other = await page.context().newPage()
  await other.emulateMedia({ colorScheme: 'dark' })
  await instagram.start(other)
  await expect(other.locator('.app')).toHaveClass(/instagram/)
  expect(await other.evaluate(() => getComputedStyle(window.shadow.querySelector('.app')).getPropertyValue('--mine').trim())).not.toBe(first)
})
