import { expect, test } from '@playwright/test'
import * as instagram from './instagram-page.js'
import { open, script, shell, TAGS, texts } from './helpers.js'
import * as messenger from './messenger-page.js'
import * as telegram from './telegram-page.js'

const ask = (page, what, question = {}) => page.evaluate(([what, detail]) => {
  dispatchEvent(new CustomEvent('social-centre-' + what, { detail }))
  return detail
}, [what, question])
const look = async page => (await ask(page, 'archive')).answer
const textsOf = answer => answer?.open?.messages.filter(m => !m.note).map(m => m.text)
/** Asks as often as the app does, until the page is done, and keeps every answer. */
const rewind = async (page, id, since) => {
  const answers = []
  expect((await ask(page, 'rewind', { id, since })).taken).toBe(true)
  await expect.poll(async () => {
    const answer = await look(page)
    answers.push(answer)
    return answers.filter(({ rewind }) => rewind === 'done').length
  }, { timeout: 30000, intervals: [100] }).toBeGreaterThanOrEqual(2)
  return answers
}

test.describe('dates in the words of a page', () => {
  const NOW = new Date(2027, 0, 6, 15, 30) // A Wednesday.
  // Only the functions are needed.
  const dates = async page => {
    await open(page, 'https://dates.test/', '')
    await page.addScriptTag({ content: script('archive').replace(/^ {2}const /gm, '  var ') })
  }
  const dayOf = (page, text, language) => page.evaluate(([text, language, now]) => {
    const day = window.dayOf(text, language, new Date(now))
    return day === null ? null : new Date(day).toDateString()
  }, [text, language, NOW.getTime()])

  for (const [text, language, year, month, day] of [
    ['12:34', 'pl', 2027, 0, 6], ['Dzisiaj', 'pl', 2027, 0, 6], ['Wczoraj, 12:34', 'pl', 2027, 0, 5], ['pon. 12:34', 'pl', 2027, 0, 4], ['środa 9:05', 'pl', 2026, 11, 30],
    ['3 sty 2027, 12:34', 'pl', 2027, 0, 3], ['24 grudnia', 'pl', 2026, 11, 24], ['24.12.2026, 08:00', 'pl', 2026, 11, 24],
    ['Yesterday at 9:05 PM', 'en', 2027, 0, 5], ['Mon 9:05 PM', 'en', 2027, 0, 4], ['December 24', 'en-US', 2026, 11, 24], ['12/24/26, 9:05 PM', 'en-US', 2026, 11, 24],
    ['24. Dezember', 'de', 2026, 11, 24], ['Hier', 'fr', 2027, 0, 5], ['1月3日', 'ja', 2027, 0, 3], ['11月3日 12:34', 'ja', 2026, 10, 3], ['昨天 12:34', 'zh-Hans', 2027, 0, 5],
    ['١٢:٣٤', 'ar', 2027, 0, 6],
  ]) test(`${language}: ${text}`, async ({ page }) => {
    await dates(page)
    expect(await dayOf(page, text, language)).toBe(new Date(year, month, day).toDateString())
  })

  test('what is no date is not taken for one', async ({ page }) => {
    await dates(page)
    for (const text of ['', 'Anna zmieniła temat', '…', 'Wiadomości są szyfrowane']) expect(await dayOf(page, text, 'pl'), text).toBeNull()
  })

  test('every language of the app knows its own dates', async ({ page }) => {
    await dates(page)
    const wrong = await page.evaluate(([tags, now]) => tags.flatMap(tag => [{ day: 'numeric', month: 'long', year: 'numeric' }, { day: 'numeric', month: 'short' }].flatMap(options =>
      [9, 40, 75, 120, 200, 300].map(days => new Date(now - days * 864e5)).filter(date => {
        // Written in another calendar, nobody can tell by the digits alone.
        const text = new Intl.DateTimeFormat(tag + '-u-ca-gregory', options).format(date)
        return window.dayOf(text, tag, new Date(now)) !== new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
      }).map(date => `${tag}: ${new Intl.DateTimeFormat(tag + '-u-ca-gregory', options).format(date)}`))), [TAGS, NOW.getTime()])
    expect(wrong).toEqual([])
  })
})

test.describe('Messenger', () => {
  const start = async page => {
    await page.context().addCookies([{ name: 'c_user', value: '100', url: 'https://www.facebook.com' }])
    await messenger.start(page)
    await page.evaluate(() => { document.documentElement.lang = 'pl' })
  }

  test('tells of the open conversation, and of whoever is signed in', async ({ page }) => {
    await start(page)
    await page.evaluate(() => showMessages('<div data-virtualized=false><div data-scope="date_break">Wczoraj, 12:30</div></div>', row('Anna', 'Cześć'), row('Ty', 'Hej')))
    await expect.poll(async () => textsOf(await look(page))).toEqual(['Cześć', 'Hej'])
    const { account, open } = await look(page)
    expect([account, open.id, open.path, open.name, open.at_end]).toEqual(['100', '1', '/messages/t/1', 'Anna', true])
    const [, first, second] = open.messages
    expect([first.mine, first.author, first.time, second.mine]).toEqual([false, 'Anna', '12:34', true])
    const wanted = new Date()
    wanted.setDate(wanted.getDate() - 1)
    expect(first.stamp).toBe(wanted.setHours(12, 34, 0, 0))
  })

  test('says nothing while the page still shows someone else', async ({ page }) => {
    await start(page)
    expect(textsOf(await look(page))).toEqual(['Cześć'])
    // The address is the first thing that changes.
    await page.evaluate(() => history.pushState(null, '', '/messages/t/2'))
    expect((await look(page)).open).toBeNull()
    await page.evaluate(() => { showChat('Bartek'); showMessages(row('Bartek', 'Siema')) })
    await expect.poll(async () => textsOf(await look(page))).toEqual(['Siema'])
    expect((await look(page)).open.id).toBe('2')
  })

  test('a place that the page has emptied is not a deleted message', async ({ page }) => {
    await start(page)
    await page.evaluate(() => showMessages(row('Anna', 'raz'), '<div data-virtualized=true style="height: 60px"></div>', row('Anna', 'trzy')))
    await expect.poll(async () => (await look(page)).open.messages.map(m => m.hole ? '?' : m.text)).toEqual(['raz', '?', 'trzy'])
    // What was read before is still known.
    await page.evaluate(() => { const row = document.querySelector('[role=log] [data-virtualized]'); row.replaceChildren(); row.style.height = '60px' })
    await expect.poll(async () => (await look(page)).open.messages.map(m => m.hole ? '?' : m.text)).toEqual(['raz', '?', 'trzy'])
  })

  test('a photo comes as it is, under a name that says nothing', async ({ page }) => {
    await start(page)
    await page.evaluate(async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 80 })
      canvas.getContext('2d').fillRect(0, 0, 80, 80)
      const url = URL.createObjectURL(await new Promise(done => canvas.toBlob(done)))
      showMessages(row('Anna', '').replace('<div role=toolbar', `<img src="${url}" style="width: 80px; height: 80px"><div role=toolbar`))
    })
    await expect.poll(async () => (await look(page)).open.messages[0].media.length).toBe(1)
    const [{ kind, src }] = (await look(page)).open.messages[0].media
    expect(kind).toBe('image')
    expect(src).toMatch(/^\d+$/)
    expect((await ask(page, 'media', { src })).media.state).toBe('waiting')
    let media
    await expect.poll(async () => (media = (await ask(page, 'media', { src })).media).state).toBe('ready')
    expect(Buffer.from(media.data, 'base64').subarray(1, 4).toString()).toBe('PNG')
    expect((await ask(page, 'media', { src: '999' })).media).toBeUndefined()
  })

  test('goes back until the time that the app names, and tells when it is there', async ({ page }) => {
    await start(page)
    await page.evaluate(() => {
      const date = days => { const d = new Date(Date.now() - days * 864e5); return `<div data-virtualized=false><div data-scope="date_break">${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}, 12:30</div></div>` }
      const log = document.querySelector('[role=log]')
      const day = n => date(n) + Array.from({ length: 20 }, (_, i) => row('Anna', `dzień ${n}, ${i}`)).join('')
      let days = 2, busy = false
      showMessages(day(2), day(1))
      log.scrollTop = log.scrollHeight
      window.loaded = () => days
      log.addEventListener('scroll', () => {
        if (log.scrollTop > 100 || busy || days >= 40) return
        busy = true
        setTimeout(() => { const before = log.scrollHeight; days += 4; log.insertAdjacentHTML('afterbegin', day(days)); log.scrollTop = log.scrollHeight - before; busy = false }, 150)
      })
    })
    const since = Date.now() - 14 * 864e5
    await expect.poll(async () => textsOf(await look(page))?.length).toBeGreaterThan(30)
    const answers = await rewind(page, '1', since)
    const states = answers.map(({ rewind }) => rewind)
    expect(states.filter((state, n) => state !== states[n - 1])).toEqual(['older', 'end', 'older', 'done'])
    expect(answers.filter(({ rewind }) => rewind === 'end').every(({ open }) => open.at_end)).toBe(true)
    const { open } = answers.findLast(({ rewind }) => rewind === 'done')
    expect(open.messages.find(m => m.stamp).stamp).toBeLessThan(since)
    // Not further than needed.
    expect(await page.evaluate(() => loaded())).toBeLessThan(40)
  })

  test('another conversation ends it', async ({ page }) => {
    await start(page)
    expect((await ask(page, 'rewind', { id: '2', since: 0 })).taken).toBeUndefined()
    expect((await ask(page, 'rewind', { id: '1', since: 0 })).taken).toBe(true)
    await page.evaluate(() => { history.pushState(null, '', '/messages/t/2'); showChat('Bartek'); showMessages(row('Bartek', 'Siema')) })
    await expect.poll(async () => { const { rewind, open } = await look(page); return [rewind, open?.id] }).toEqual(['no', '2'])
  })
})

test('Instagram tells of messages by their numbers, also of those that were taken back', async ({ page }) => {
  await instagram.start(page)
  await page.evaluate(() => {
    message('m1', 1, 9, { text_body: 'Hej' }); message('m2', 100, 8, { text_body: 'Cześć' }); message('m3', 1, 7, { text_body: 'Ups' }, { tombstone_reason: 'UNSENT' })
    message('m4', 100, 1, { text_body: 'Już piszę' }, { client__send_status: 'OPTIMISTIC' })
    thread('11', [1]); inbox(['11']); showMessages('11', ['m4', 'm3', 'm2', 'm1'])
    history.pushState(null, '', '/direct/t/11/')
  })
  await expect.poll(async () => (await look(page))?.open?.messages.filter(m => !m.note).map(m => [m.id, m.mine, m.removed])).toEqual([['m1', false, false], ['m2', true, false], ['m3', false, true]])
  const { account, open } = await look(page)
  expect(account).not.toBe('')
  expect(open.messages.filter(m => !m.note).every(m => Math.abs(m.stamp - Date.now()) < 36e5)).toBe(true)
})

for (const path of ['/a/', '/k/']) test.describe(`Telegram ${path}`, () => {
  const start = async page => {
    await page.addInitScript(() => localStorage.setItem('user_auth', JSON.stringify({ dcID: 2, id: '100' })))
    await telegram.start(page, path)
    await page.evaluate(() => { show({ id: '5', name: 'Anna' }, { id: '6', name: 'Bartek' }); talk('5') })
  }

  test('tells of the open conversation with the numbers of messages', async ({ page }) => {
    await start(page)
    await page.evaluate(() => { telegram.lines = [['1', false, 'Hej'], ['2', true, 'Cześć'], ['3.0001', true, 'w drodze']]; talk('5') })
    const { account, open } = await look(page)
    expect([account, open.id, open.name]).toEqual(['100', `${path}#5`, 'Anna'])
    expect(open.messages.filter(m => !m.note).map(m => [m.id, m.mine, m.text])).toEqual([['1', false, 'Hej'], ['2', true, 'Cześć']])
  })

  test('says nothing behind the lock of Telegram, nor without an account', async ({ page }) => {
    await start(page)
    await page.evaluate(() => localStorage.removeItem('user_auth'))
    expect(await look(page)).toBeUndefined()
    await page.evaluate(() => { localStorage.setItem('user_auth', JSON.stringify({ id: '100' })); document.body.insertAdjacentHTML('beforeend', '<div class="passcode-lock-screen">x</div>') })
    expect(await look(page)).toBeUndefined()
  })

  test('a page that keeps only a part shows every part twice while going back', async ({ page }) => {
    await start(page)
    await page.evaluate(() => {
      const box = document.querySelector('.lines')
      box.style.cssText = 'height: 300px; overflow-y: auto'
      let first = 160, busy = false
      const draw = () => { box.innerHTML = Array.from({ length: 40 }, (_, n) => line([String(first + n), false, 'tekst ' + (first + n)])).join('') }
      draw()
      box.scrollTop = box.scrollHeight
      box.addEventListener('scroll', () => {
        const isUp = box.scrollTop < 50, isDown = box.scrollHeight - box.scrollTop - box.clientHeight < 5
        if (busy || (isUp ? first <= 1 : !isDown || first >= 160)) return
        busy = true
        setTimeout(() => { first = Math.max(1, Math.min(160, first + (isUp ? -20 : 20))); draw(); box.scrollTop = isUp ? 200 : box.scrollHeight - 500; busy = false }, 60)
      })
    })
    const answers = await rewind(page, `${path}#5`, 0)
    const parts = new Map()
    for (const { open } of answers) {
      const key = open.messages.find(m => m.id).id
      parts.set(key, (parts.get(key) ?? 0) + 1)
    }
    expect([...new Set(answers.flatMap(({ open }) => open.messages.map(m => Number(m.id)).filter(Boolean)))].length).toBe(199)
    expect([...parts.values()].every(count => count >= 2), JSON.stringify([...parts])).toBe(true)
  })
})

test.describe('the panel', () => {
  const { texts: polish } = texts('shell', 'pl')
  const SERVICES = ['Messenger', 'Instagram'].map(name => ({ id: name.toLowerCase(), name, color: '#a855f7', category: 'chats', inbox: true, icon: '', home: 'https://x.test/' }))
  const BAR = { services: SERVICES, categories: ['chats', 'social', 'video', 'added'], order: [0, 1], theme: 'classic', size: 100, sizes: [100], options: [['archive', false]] }
  const ANNA = { i: 0, account: '100', id: '1', name: 'Anna', count: 12, differences: 0, running: false }, OLA = { ...ANNA, i: 1, id: '2', name: '<b>Ola</b>', differences: 3 }
  const show = async (page, ...list) => {
    await page.addInitScript(() => { window.sent = []; window.ipc = { postMessage: message => window.sent.push(message) } })
    await open(page, 'https://shell.test/', shell('pl', { bar: BAR, framed: true }))
    await page.evaluate(() => { setLocked(false, '', 'password'); openInbox() })
    await page.locator('#to-archive').click()
    if (list.length) await page.evaluate(list => setArchive(true, list), list)
  }
  const sent = page => page.evaluate(() => window.sent.filter(message => /archive|compare/.test(message)))

  test('says what the archive is before it is switched on', async ({ page }) => {
    await show(page)
    await expect(page.locator('#archive')).toContainText(polish.archive_off)
    await page.getByRole('button', { name: polish.archive_on }).click()
    expect(await sent(page)).toEqual(['archive', 'choose:archive=true'])
    await page.evaluate(() => setArchive(true, []))
    await expect(page.locator('#archive')).toContainText(polish.archive_empty)
  })

  test('compares one conversation and leads to the file', async ({ page }) => {
    await show(page, ANNA, OLA)
    await expect(page.locator('.kept')).toHaveCount(2)
    await expect(page.locator('.kept').nth(1)).toContainText('<b>Ola</b>')
    await expect(page.locator('.kept').nth(1).locator('.about b')).toHaveText(polish.archive_found.replace('{count}', 3))
    await page.locator('.kept').first().getByRole('button', { name: polish.archive_compare }).click()
    expect((await sent(page)).at(-1)).toBe('compare:[0,"100","1"]')
    await page.evaluate(list => setArchive(true, list), [{ ...ANNA, running: true }, OLA])
    await expect(page.locator('.kept button')).toHaveText([polish.archive_comparing, polish.archive_compare])
    for (const button of await page.locator('.kept button').all()) await expect(button).toBeDisabled()
    await page.evaluate(list => { setArchive(true, list); setCompared({ count: 2, file: 'Anna.html' }) }, [{ ...ANNA, differences: 2 }, OLA])
    const found = page.locator('.kept').first().locator('.found')
    await expect(found).toContainText(polish.archive_found.replace('{count}', 2))
    await expect(found).toContainText('Anna.html')
    await found.getByRole('button', { name: polish.archive_show }).click()
    expect((await sent(page)).at(-1)).toBe('archive-report')
    await page.evaluate(() => setCompared(null))
    await expect(found).toHaveText(polish.archive_failed)
  })

  test('goes back to the messages, and nothing of it stays after locking', async ({ page }) => {
    await show(page, ANNA)
    await page.keyboard.press('Escape')
    await expect(page.locator('#archive')).toBeHidden()
    await expect(page.locator('#unread')).toBeVisible()
    await expect(page.locator('#inbox h2 bdi')).toHaveText(polish.inbox)
    await page.locator('#to-archive').click()
    await page.evaluate(() => { setArchive(false, []); setLocked(true, '', 'password') })
    expect(await page.evaluate(() => document.body.innerHTML.includes('Anna'))).toBe(false)
  })

  for (const tag of TAGS) test(`fits into the panel (${tag})`, async ({ page }) => {
    await page.addInitScript(() => { window.ipc = { postMessage() {} } })
    await open(page, 'https://shell.test/', shell(tag, { bar: BAR, framed: true }))
    await page.evaluate(list => { setLocked(false, '', 'password'); openInbox(); document.getElementById('to-archive').click(); setArchive(true, list); setCompared(null) }, [{ ...ANNA, name: 'Bardzo Długie Nazwisko-Podwójne '.repeat(3) }, { ...OLA, running: true }])
    expect(await page.evaluate(() => [...document.querySelectorAll('#archive, #archive *, #inbox h2, #inbox h2 bdi')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => e.className || e.id))).toEqual([])
    const words = await page.evaluate(now => JSON.parse(formatTimes([now])), Date.UTC(2027, 0, 2, 12))
    expect(words[0]).not.toBe('')
    expect(words[1]).toMatch(/^\d{4}-\d\d-\d\d$/)
  })
})
