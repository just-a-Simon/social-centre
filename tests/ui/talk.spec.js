import { expect, test } from '@playwright/test'
import * as instagram from './instagram-page.js'
import { open, shell, TAGS, texts } from './helpers.js'
import * as messenger from './messenger-page.js'

const { texts: polish } = texts('shell', 'pl'), { texts: messages } = texts('messenger', 'pl')
const SERVICES = [['Messenger', '#a855f7'], ['Instagram', '#e1306c'], ['Telegram', '#1f8fd6']]
  .map(([name, color]) => ({ id: name.toLowerCase(), name, color, look: `${color}, #000`, category: 'chats', inbox: true, icon: '', home: `https://${name.toLowerCase()}.com/` }))
const BAR = { services: SERVICES, categories: ['chats', 'social', 'video', 'added'], order: [0, 1, 2], theme: 'classic', size: 100, sizes: [100] }
const PATH = '/messages/t/1'
const ANNA = { name: 'Anna', texts: ['Hej', 'Jesteś?'], time: '12:34', path: PATH }
const line = (id, text, more = {}) => ({ id, text, mine: false, author: '', time: '12:34', state: '', note: '', ...more })
const TALK = { ready: true, writable: true, asks: false, reason: '', messages: [line('1', 'Hej'), line('2', 'Jesteś?')] }

test.describe('the small window', () => {
  const show = async (page, { card = true, ...options } = {}) => {
    await page.addInitScript(() => {
      window.sent = []
      window.ipc = { postMessage: message => window.sent.push(message) }
    })
    await open(page, 'https://shell.test/', shell('pl', { bar: BAR, framed: true, ...options }))
    await page.evaluate(anna => { setLocked(false, '', 'password'); openInbox(); setInbox(0, { state: 'read', chats: [anna] }); setInbox(1, { state: 'read', chats: [] }); setInbox(2, { state: 'read', chats: [] }) }, ANNA)
    if (card) await page.locator('.mail').click()
  }
  const answer = (page, more = {}, path = PATH) => page.evaluate(([path, talk]) => setTalk(0, path, talk), [path, { ...TALK, ...more }])
  const tell = (page, ...news) => page.evaluate(news => setSaid(news), news)
  const sent = (page, kind) => page.evaluate(kind => window.sent.filter(message => message.startsWith(kind)), kind)
  const said = async page => (await sent(page, 'say:')).map(message => JSON.parse(message.slice(4)))
  const input = page => page.locator('#talk textarea')
  const shown = page => page.locator('#lines p').allTextContents()

  test('a click on the message opens it in a wider panel, ready for writing', async ({ page }) => {
    await show(page, { card: false })
    const before = (await page.locator('#inbox').boundingBox()).width
    await page.locator('.mail').click()
    await expect(page.locator('#talk')).toBeVisible()
    await expect(input(page)).toBeFocused()
    await expect(page.locator('#talk header')).toContainText('AnnaMessenger')
    // What the list knows is there at once.
    expect(await shown(page)).toEqual(['Hej', 'Jesteś?'])
    await expect(page.locator('#lines .note')).toHaveText(polish.talk_loading)
    await expect.poll(async () => (await page.locator('#inbox').boundingBox()).width).toBeGreaterThan(before + 60)
    expect(await sent(page, 'talk')).toEqual([`talk:0:${PATH}`])
    expect(await sent(page, 'panel')).toEqual(['panel:380', 'panel:470'])
  })

  test('it grows out of the message, and the box for writing rises', async ({ page }) => {
    await show(page, { card: false })
    // The panel itself has to be there first.
    await page.waitForTimeout(600)
    const card = await page.locator('.mail').boundingBox(), panel = await page.locator('#inbox').boundingBox()
    const moving = await page.evaluate(() => {
      document.querySelector('.mail').click()
      // Besides those there may be others, such as for the colour of an edge.
      const first = (e, name) => e.getAnimations().map(a => a.effect.getKeyframes()[0][name]).find(Boolean)
      return { clip: first(document.getElementById('talk'), 'clipPath'), form: first(document.querySelector('#talk form'), 'transform') }
    })
    const [top, , bottom] = moving.clip.match(/[\d.]+(?=px)/g).map(Number)
    expect(top).toBeCloseTo(card.y - panel.y, 0)
    expect(bottom).toBeCloseTo(panel.y + panel.height - card.y - card.height, 0)
    expect(moving.form).toBe('translateY(64px)')
  })

  test('moves nothing for people who do not want that', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await show(page)
    await answer(page)
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('#talk')).toBeHidden()
  })

  test('a message is there at once, and once, until the page shows it', async ({ page }) => {
    await show(page)
    await answer(page)
    await input(page).fill('Tak, zaraz')
    await input(page).press('Enter')
    await expect(input(page)).toHaveValue('')
    await expect(page.locator('.line.waiting')).toHaveText(`Tak, zaraz${polish.talk_sending}`)
    const [[index, path, key, text]] = await said(page)
    expect([index, path, text]).toEqual([0, PATH, 'Tak, zaraz'])
    // The view of the service announces it as well.
    await answer(page, { messages: [...TALK.messages, line('out 1', 'Tak, zaraz', { mine: true, state: 'sending' })] })
    expect(await shown(page)).toEqual(['Hej', 'Jesteś?', 'Tak, zaraz'])
    await tell(page, [key, 'sent', ''])
    await expect(page.locator('.line.mine')).toHaveText(`Tak, zaraz${polish.talk_sent}`)
    await answer(page, { messages: [...TALK.messages, line('3', 'Tak, zaraz', { mine: true, state: 'read' })] })
    await expect(page.locator('.line.mine')).toHaveText(`Tak, zaraz${polish.talk_read}`)
    expect(await said(page)).toHaveLength(1)
  })

  test('the same words twice are two messages', async ({ page }) => {
    await show(page)
    await answer(page)
    for (let n = 0; n < 2; n++) { await input(page).fill('ok'); await input(page).press('Enter') }
    await answer(page, { messages: [...TALK.messages, line('3', 'ok', { mine: true })] })
    expect(await shown(page)).toEqual(['Hej', 'Jesteś?', 'ok', 'ok'])
    await answer(page, { messages: [...TALK.messages, line('3', 'ok', { mine: true }), line('4', 'ok', { mine: true })] })
    expect(await shown(page)).toEqual(['Hej', 'Jesteś?', 'ok', 'ok'])
    await expect(page.locator('.line.waiting')).toHaveCount(0)
  })

  test('Shift and Enter start a new line, and nothing empty is sent', async ({ page }) => {
    await show(page)
    await input(page).press('Enter')
    await expect(page.locator('#talk form button')).toBeDisabled()
    await input(page).pressSequentially('raz')
    await input(page).press('Shift+Enter')
    await input(page).pressSequentially('dwa')
    await page.locator('#talk form button').click()
    expect((await said(page)).map(([, , , text]) => text)).toEqual(['raz\ndwa'])
  })

  test('what did not go out comes back with the reason', async ({ page }) => {
    await show(page)
    await answer(page)
    await input(page).fill('Ważne')
    await input(page).press('Enter')
    await input(page).fill('dalej')
    const [[, , key]] = await said(page)
    await tell(page, [key, 'failed', 'Messenger nie przyjął tekstu.'])
    await expect(input(page)).toHaveValue('Ważne\ndalej')
    await expect(page.locator('#talk-news')).toHaveText('Messenger nie przyjął tekstu.')
    expect(await shown(page)).toEqual(['Hej', 'Jesteś?'])
  })

  test('a message that fails after the window is closed is not lost', async ({ page }) => {
    await show(page)
    await answer(page)
    await input(page).fill('Ważne')
    await input(page).press('Enter')
    const [[, , key]] = await said(page)
    await page.keyboard.press('Escape')
    expect(await sent(page, 'talk-closed')).toHaveLength(1)
    await page.keyboard.press('Escape')
    // It has been read, so the list does not have it any more.
    await page.evaluate(() => setInbox(0, { state: 'read', chats: [] }))
    const mail = page.locator('#mail')
    await expect(mail.locator('.badge')).toBeEmpty()
    await tell(page, [key, 'failed', 'Nie wyszło'])
    // The icon tells of it, without the panel.
    await expect(mail.locator('.badge')).toHaveText('!')
    await expect(mail).toHaveAttribute('aria-label', `${polish.inbox}: ${polish.talk_failed}`)
    await mail.click()
    await expect(page.locator('.mail .words')).toHaveText(polish.talk_failed)
    await page.locator('.mail').click()
    await expect(input(page)).toHaveValue('Ważne')
    await expect(page.locator('#talk-news')).toHaveText('Nie wyszło')
    // Once it is sent after all, there is nothing to tell any more.
    await input(page).press('Enter')
    await expect(mail.locator('.badge')).toBeEmpty()
  })

  test('a message nobody has answered for comes back in words of ours', async ({ page }) => {
    await show(page)
    await input(page).fill('Ważne')
    await input(page).press('Enter')
    const [[, , key]] = await said(page)
    await tell(page, [key, 'failed', ''])
    await expect(page.locator('#talk-news')).toHaveText(polish.talk_unsure)
    await expect(input(page)).toHaveValue('Ważne')
  })

  test('a message to one person fails while another conversation is open', async ({ page }) => {
    await show(page)
    await input(page).fill('Do Anny')
    await input(page).press('Enter')
    const [[, , key]] = await said(page)
    await page.keyboard.press('Escape')
    await page.evaluate(() => setInbox(0, { state: 'read', chats: [{ name: 'Bartek', texts: ['Hej'], time: '', path: '/messages/t/2' }] }))
    await page.locator('.mail', { hasText: 'Bartek' }).click()
    await input(page).fill('Do Bartka')
    await tell(page, [key, 'failed', 'Nie wyszło'])
    await expect(input(page)).toHaveValue('Do Bartka')
    await expect(page.locator('#talk-news')).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(page.locator('.mail .trouble')).toHaveText(polish.talk_failed)
  })

  test('what is on its way when the app is locked is told of after unlocking, and nothing shows meanwhile', async ({ page }) => {
    await show(page)
    await answer(page)
    await input(page).fill('Ważne')
    await input(page).press('Enter')
    const [[, , key]] = await said(page)
    await input(page).fill('zaczęte')
    await page.evaluate(() => setLocked(true, '', 'password'))
    await tell(page, [key, 'failed', 'Nie wyszło'])
    expect(await page.evaluate(() => ['Ważne', 'Anna', 'Nie wyszło', 'zaczęte'].filter(text => document.body.innerHTML.includes(text) || [...document.querySelectorAll('textarea, input')].some(e => e.value.includes(text))))).toEqual([])
    await expect(page.locator('#mail .badge')).toBeEmpty()
    await page.evaluate(() => setLocked(false, '', 'password'))
    await expect(page.locator('#mail .badge')).toHaveText('!')
    await page.locator('#mail').click()
    await page.locator('.mail').click()
    await expect(input(page)).toHaveValue('Ważne')
  })

  test('Escape goes back to the list and then closes the panel; what is begun stays', async ({ page }) => {
    await show(page)
    await input(page).fill('zaczęte')
    await page.keyboard.press('Escape')
    await expect(page.locator('#talk')).toBeHidden()
    await expect(page.locator('.mail')).toBeFocused()
    await expect.poll(() => sent(page, 'panel')).toEqual(['panel:380', 'panel:470', 'panel:380'])
    await page.locator('.mail').click()
    await expect(input(page)).toHaveValue('zaczęte')
    await page.locator('#talk-back').click()
    await page.keyboard.press('Escape')
    expect((await sent(page, 'panel')).at(-1)).toBe('panel:0')
  })

  test('on Linux the page comes back only when the panel is narrow again', async ({ page }) => {
    await show(page, { framed: false })
    await page.keyboard.press('Escape')
    expect(await sent(page, 'panel')).toEqual(['panel:380', 'panel:470'])
    await expect.poll(() => sent(page, 'panel')).toEqual(['panel:380', 'panel:470', 'panel:380'])
  })

  test('says when the service needs the user, or when nobody can write there', async ({ page }) => {
    await show(page)
    await answer(page, { ready: false, asks: true, messages: [] })
    await expect(page.locator('#lines .note')).toHaveText(polish.talk_asks.replace('{name}', 'Messenger'))
    await answer(page, { writable: false, reason: 'Nie możesz odpowiedzieć.' })
    await expect(page.locator('#talk form')).toBeHidden()
    await expect(page.locator('#talk-news')).toHaveText('Nie możesz odpowiedzieć.')
    await page.locator('#talk-open').click()
    expect(await sent(page, 'chat:')).toEqual([`chat:0:${PATH}`])
  })

  test('new messages keep the place of whoever reads older ones', async ({ page }) => {
    await show(page)
    const many = Array.from({ length: 30 }, (_, n) => line(`m${n}`, `Wiadomość ${n}`))
    await answer(page, { messages: many })
    const top = () => page.locator('#lines').evaluate(e => e.scrollTop)
    const end = await top()
    expect(end).toBeGreaterThan(100)
    await answer(page, { messages: [...many, line('new', 'Nowa')] })
    expect(await top()).toBeGreaterThan(end)
    await page.locator('#lines').evaluate(e => { e.scrollTop = 40 })
    await answer(page, { messages: [...many, line('new', 'Nowa'), line('newer', 'Nowsza')] })
    expect(await top()).toBe(40)
  })

  test('nothing of it is left behind the lock', async ({ page }) => {
    await show(page)
    await answer(page, { messages: [line('1', 'Tajne')] })
    await input(page).fill('Sekret')
    await page.evaluate(() => setLocked(true, '', 'password'))
    expect(await page.evaluate(() => [document.body.innerHTML.includes('Tajne'), document.body.innerHTML.includes('Anna'), document.querySelector('#talk textarea').value, talks.size])).toEqual([false, false, '', 0])
  })

  test('each service has bubbles of its own', async ({ page }) => {
    await show(page, { card: false })
    const looks = []
    for (const [index, name] of ['messenger', 'instagram', 'telegram'].entries()) {
      await page.evaluate(([index, anna]) => { openTalk(index, anna); setTalk(index, anna.path, { ready: true, writable: true, messages: [{ id: '1', mine: true, text: 'x' }] }) }, [index, ANNA])
      await expect(page.locator('#talk')).toHaveAttribute('data-app', name)
      looks.push(await page.locator('.line.mine p').evaluate(e => getComputedStyle(e).background + getComputedStyle(e).borderTopLeftRadius))
      await page.keyboard.press('Escape')
    }
    expect(new Set(looks).size).toBe(3)
  })

  test('fits into the smallest window in every language', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await show(page)
    await answer(page, { messages: [line('1', 'w'.repeat(300)), line('2', 'Ok', { mine: true, state: 'delivered' })] })
    const problems = []
    for (const tag of TAGS) {
      await page.evaluate(now => setLanguage(now), texts('shell', tag))
      const cut = await page.evaluate(() => {
        const outer = document.querySelector('#talk').getBoundingClientRect()
        return [...document.querySelectorAll('#talk header, #talk header button, #lines, .line, .line p, #talk form, #talk textarea, #talk form button')].filter(e => {
          const { left, right, bottom } = e.getBoundingClientRect()
          return left < outer.left - .5 || right > outer.right + .5 || (!e.closest('#lines') && bottom > outer.bottom) || e.scrollWidth > e.clientWidth + 1
        }).map(e => e.id || e.className || e.tagName)
      })
      if (cut.length) problems.push([tag, cut])
    }
    expect(problems).toEqual([])
  })
})

test.describe('the page of a service', () => {
  const talkOf = (page, path) => page.evaluate(path => {
    const question = { path }
    dispatchEvent(new CustomEvent('social-centre-talk', { detail: question }))
    return question.talk
  }, path)
  const say = (page, path, key, text) => page.evaluate(detail => {
    dispatchEvent(new CustomEvent('social-centre-say', { detail }))
    return detail.taken === true
  }, { path, key, text })

  test('Messenger shows a conversation and sends to it', async ({ page }) => {
    await messenger.start(page)
    const { ready, writable, messages: [first] } = await talkOf(page, '/messages/t/1')
    expect([ready, writable, first.text, first.mine]).toEqual([true, true, 'Cześć', false])
    expect(await say(page, '/messages/t/1', 'k1', 'Z okienka')).toBe(true)
    expect((await talkOf(page, '/messages/t/1')).messages.at(-1)).toMatchObject({ text: 'Z okienka', mine: true, state: 'sending' })
    await expect.poll(async () => (await talkOf(page, '/messages/t/1')).said).toEqual([['k1', 'sent', '', '']])
    expect(await messenger.sent(page)).toEqual(['Z okienka'])
    // Asked twice, it says yes again and sends nothing more.
    expect(await say(page, '/messages/t/1', 'k1', 'Z okienka')).toBe(true)
    await page.waitForTimeout(500)
    expect(await messenger.sent(page)).toEqual(['Z okienka'])
  })

  test('Messenger opens another chat first, and keeps what is written in the page', async ({ page }) => {
    await messenger.start(page)
    await page.evaluate(() => document.querySelector('[role=grid]').addEventListener('click', e => {
      e.preventDefault()
      const link = e.target.closest('a'), name = link.textContent.trim()
      history.pushState(null, '', link.getAttribute('href'))
      setTimeout(() => { document.querySelector('h3').textContent = name; showChat(name); showMessages(row(name, 'Tu ' + name)) }, 300)
    }))
    await messenger.ours(page).fill('szkic dla Anny')
    expect(await say(page, '/messages/t/2', 'k1', 'Do Bartka')).toBe(true)
    await expect.poll(async () => (await talkOf(page, '/messages/t/2')).said).toEqual([['k1', 'sent', '', '']])
    expect(await messenger.sent(page)).toEqual(['Do Bartka'])
    await page.locator('.chat', { hasText: 'Anna' }).click()
    await expect(messenger.ours(page)).toHaveValue('szkic dla Anny')
  })

  /** Like Facebook's page: the address changes at once, and the conversation a moment later. */
  const follow = (page, delay = 300) => page.evaluate(delay => document.querySelector('[role=grid]').addEventListener('click', e => {
    e.preventDefault()
    const link = e.target.closest('a'), name = link.textContent.trim()
    history.pushState(null, '', link.getAttribute('href'))
    setTimeout(() => { document.querySelector('h3').textContent = name; showChat(name); showMessages(row(name, 'Tu ' + name)) }, delay)
  }), delay)
  const go = (page, path) => page.evaluate(path => {
    const question = { path }
    dispatchEvent(new CustomEvent('social-centre-open', { detail: question }))
    return question.opened
  }, path)

  test('answers to two people at once both arrive, each at its own', async ({ page }) => {
    await messenger.start(page)
    await follow(page)
    await page.evaluate(() => { window.to = []; document.querySelector('[role=textbox]').addEventListener('keydown', e => { if (e.key === 'Enter') to.push(location.pathname + ' ' + e.target.textContent) }, true) })
    await say(page, '/messages/t/1', 'k1', 'Do Anny')
    expect(await go(page, '/messages/t/2')).toBe(true)
    await say(page, '/messages/t/2', 'k2', 'Do Bartka')
    await expect.poll(async () => (await talkOf(page, '/messages/t/2')).said, { timeout: 12000 }).toEqual([['k1', 'sent', '', ''], ['k2', 'sent', '', '']])
    expect(await page.evaluate(() => to)).toEqual(['/messages/t/1 Do Anny', '/messages/t/2 Do Bartka'])
    await expect.poll(async () => (await talkOf(page, '/messages/t/2')).ready).toBe(true)
  })

  test('a chat that opens late and has left the list gives the message back', async ({ page }) => {
    const errors = []
    // WebKit reports it here when a size is to be looked at again with the next picture. That is no failure of a script.
    page.on('pageerror', error => { if (!error.message.startsWith('ResizeObserver loop')) errors.push(error.message) })
    await messenger.start(page)
    await page.evaluate(() => {
      const now = Date.now
      Date.now = () => now() + (window.later ?? 0)
      document.querySelector('[role=navigation]').addEventListener('click', e => { e.preventDefault(); e.stopPropagation() }, true)
    })
    await page.locator('.chat', { hasText: 'Bartek' }).click()
    await page.evaluate(() => { window.later = 9000; document.querySelectorAll('[role=grid] > div')[1].remove() })
    await talkOf(page, '/messages/t/2')
    expect(await say(page, '/messages/t/2', 'k1', 'Hej')).toBe(true)
    await expect.poll(async () => (await talkOf(page, '/messages/t/2')).said).toEqual([['k1', 'failed', messages.not_opened, 'not_opened']])
    expect([errors, await messenger.sent(page)]).toEqual([[], []])
  })

  test('a message that fails goes back to the small window, not into the page', async ({ page }) => {
    await messenger.start(page)
    await page.evaluate(() => { window.facebook.broken = true })
    await say(page, '/messages/t/1', 'k1', 'Nie przejdzie')
    await expect.poll(async () => (await talkOf(page, '/messages/t/1')).said).toEqual([['k1', 'failed', messages.text_refused.replace('{name}', 'Messenger'), 'text_refused']])
    await expect(messenger.ours(page)).toHaveValue('')
    await expect(page.locator('.error')).toBeHidden()
    expect(await say(page, '/messages/t/999', 'k2', 'Nikt')).toBe(false)
  })

  test('Instagram opens the chat, shows it and sends to it', async ({ page }) => {
    await instagram.start(page)
    expect((await talkOf(page, '/direct/t/22/')).ready).toBe(false)
    expect(await say(page, '/direct/t/22/', 'k1', 'Super')).toBe(true)
    await expect.poll(async () => (await talkOf(page, '/direct/t/22/')).said).toEqual([['k1', 'sent', '', '']])
    expect(await page.evaluate(() => window.instagram.sent)).toEqual([['/direct/t/22/', 'Super', 0]])
    const { ready, messages } = await talkOf(page, '/direct/t/22/')
    expect([ready, messages.find(m => m.text === 'Nowe')?.mine]).toEqual([true, false])
  })

  test('slow clocks of a hidden page do not hold up a message', async ({ page }) => {
    // Every timer takes ten seconds. Only the questions of the app come in time.
    await page.addInitScript(() => {
      const later = window.setTimeout
      window.soon = later
      window.setTimeout = (callback, ms, ...rest) => later(callback, window.slow ? 10000 : ms, ...rest)
    })
    await messenger.start(page)
    await page.evaluate(() => { window.slow = true; window.facebook.delay = 0 })
    await page.evaluate(() => {
      const send = window.facebook
      document.querySelector('[role=textbox]').addEventListener('keydown', e => { if (e.key === 'Enter') { const box = e.target, text = box.textContent; window.soon(() => { send.sent.push(text); box.textContent = '' }, 20) } }, true)
    })
    await say(page, '/messages/t/1', 'k1', 'Szybko')
    await expect.poll(async () => (await talkOf(page, '/messages/t/1')).said, { intervals: [60], timeout: 5000 }).toEqual([['k1', 'sent', '', '']])
  })
})
