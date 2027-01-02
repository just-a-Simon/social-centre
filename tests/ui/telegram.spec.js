import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { script, texts } from './helpers.js'
import { start } from './telegram-page.js'

const INBOX = readFileSync(new URL('../../src/ui/inbox.js', import.meta.url), 'utf8').replace('/*SIGNED_OUT*/false', () => script('signed-out'))
const ask = async page => JSON.parse(await page.evaluate(INBOX) ?? 'null')
const show = (page, ...chats) => page.evaluate(chats => window.show(...chats), chats)
const go = (page, path) => page.evaluate(path => {
  const question = { path, opened: false }
  dispatchEvent(new CustomEvent('social-centre-open', { detail: question }))
  return question.opened
}, path)
const { texts: messages } = texts('telegram', 'pl')
const talkOf = (page, path) => page.evaluate(path => {
  const question = { path }
  dispatchEvent(new CustomEvent('social-centre-talk', { detail: question }))
  return question.talk
}, path)
const say = (page, path, key, text) => page.evaluate(detail => {
  dispatchEvent(new CustomEvent('social-centre-say', { detail }))
  return detail.taken === true
}, { path, key, text })
const ANNA = { id: '42', name: 'Anna', text: 'Będziesz jutro?', unread: 2 }

for (const version of ['/a/', '/k/']) test.describe(`Telegram at ${version}`, () => {
  test.beforeEach(({ page }) => start(page, version))

  test('names who has written, and leaves out what is read or muted', async ({ page }) => {
    await show(page, ANNA,
      { id: '43', name: 'Bartek', text: 'Ok' },
      { id: '-100200', name: 'Wyjazd', sender: 'Celina', text: 'Kto prowadzi?', unread: 5, kind: 'group' },
      { id: '-100300', name: 'Wiadomości', text: 'Z kraju', unread: 120, muted: true, kind: 'group' },
      { id: '-100400', name: 'Praca', sender: 'Darek', text: '@ja zerkniesz?', unread: 3, mention: true, muted: true, kind: 'group' })
    expect(await ask(page)).toEqual({ chats: [
      { name: 'Anna', texts: ['Będziesz jutro?'], time: '12:34', path: `${version}#42` },
      { name: 'Wyjazd', texts: ['Celina: Kto prowadzi?'], time: '12:34', path: `${version}#-100200` },
      { name: 'Praca', texts: ['Darek: @ja zerkniesz?'], time: '12:34', path: `${version}#-100400` },
    ] })
    await show(page, { ...ANNA, unread: 0 })
    expect(await ask(page)).toEqual({ chats: [] })
  })

  test('keeps the emoji, and keeps hidden what the sender has hidden', async ({ page }) => {
    const spoiler = version === '/a/' ? '<span data-entity-type="MessageEntitySpoiler"><span>Rosebud</span></span>' : '<span class="spoiler"><span class="spoiler-text">Rosebud</span></span>'
    const custom = version === '/a/' ? '<span data-alt="🎬"><img alt="🎬"></span>' : '<custom-emoji-element data-sticker-emoji="🎬"></custom-emoji-element>'
    await show(page, { ...ANNA, text: `Koniec <img class="emoji" alt="😀"> ${custom}: ${spoiler}` })
    const { chats } = await ask(page)
    expect(chats[0].texts).toEqual(['Koniec 😀 🎬: ▒▒▒'])
  })

  test('someone who types does not take the place of their message, and a draft of ours is not taken for one', async ({ page }) => {
    await show(page, ANNA)
    await ask(page)
    await show(page, { ...ANNA, typing: true })
    expect((await ask(page)).chats[0].texts).toEqual(['Będziesz jutro?'])
    await show(page, { ...ANNA, text: 'Jeszcze nie w', draft: true })
    expect((await ask(page)).chats[0].texts).toEqual([])
  })

  test('says nothing before the list is there', async ({ page }) => {
    expect(await ask(page)).toBe(null)
  })

  test('goes to a chat once, by what Telegram listens to', async ({ page }) => {
    await show(page, ANNA)
    expect(await go(page, `${version}#42`)).toBe(true)
    expect(await page.evaluate(() => telegram.opened)).toEqual(['chat-item-42'])
    // The other version has to be opened by its address.
    expect(await go(page, `${version === '/a/' ? '/k/' : '/a/'}#42`)).toBe(false)
  })

  test('shows a conversation and sends there, one after another', async ({ page }) => {
    await show(page, ANNA)
    expect(await talkOf(page, `${version}#42`)).toMatchObject({ ready: false, messages: [] })
    await go(page, `${version}#42`)
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).ready).toBe(true)
    const { messages, writable } = await talkOf(page, `${version}#42`)
    expect(messages.map(({ id, mine, text }) => [id, mine, text])).toEqual([['1', false, 'Będziesz jutro?']])
    expect(writable).toBe(true)
    expect(await say(page, `${version}#42`, 'k1', 'Tak 😀\nna pewno')).toBe(true)
    expect(await say(page, `${version}#42`, 'k2', 'O piątej')).toBe(true)
    // The same one again is not a new one.
    expect(await say(page, `${version}#42`, 'k2', 'O piątej')).toBe(true)
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).said).toEqual([['k1', 'sent', '', ''], ['k2', 'sent', '', '']])
    expect(await page.evaluate(() => telegram.sent)).toEqual([['42', 'Tak 😀\nna pewno'], ['42', 'O piątej']])
    expect((await talkOf(page, `${version}#42`)).messages.map(({ state }) => state)).toEqual(['', '', 'sent'])
  })

  test('keeps what the user has begun to write there', async ({ page }) => {
    await show(page, ANNA)
    await page.evaluate(() => { talk('42'); document.querySelector('[contenteditable=true]').textContent = 'zaczęte' })
    await say(page, `${version}#42`, 'k1', 'Z okienka')
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).said).toEqual([['k1', 'sent', '', '']])
    expect(await page.evaluate(() => [telegram.sent, document.querySelector('[contenteditable=true]').textContent])).toEqual([[['42', 'Z okienka']], 'zaczęte'])
  })

  test('sends nothing when it is not sure', async ({ page }) => {
    await show(page, ANNA, { ...ANNA, id: '43', name: 'Bartek' })
    await page.evaluate(() => { talk('42'); telegram.broken = true })
    await say(page, `${version}#42`, 'k1', 'Hej')
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).said).toEqual([['k1', 'failed', messages.text_refused, 'text_refused']])
    // An answer or a change of an old message is open there.
    await page.evaluate(version => { telegram.broken = false
      if (version === '/a/') document.querySelector('.talk').insertAdjacentHTML('beforeend', '<div class="ComposerEmbeddedMessage"></div>')
      else document.querySelector('.talk').classList.add('is-helper-active') }, version)
    await say(page, `${version}#42`, 'k2', 'Hej')
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).said.at(-1)).toEqual(['k2', 'failed', messages.not_ready, 'not_ready'])
    expect(await page.evaluate(() => telegram.sent)).toEqual([])
    expect(await say(page, `${version}#999`, 'k3', 'Hej')).toBe(false)
  })

  test('answers to two people at once both arrive, each at its own', async ({ page }) => {
    await show(page, ANNA, { ...ANNA, id: '43', name: 'Bartek' })
    await go(page, `${version}#42`)
    await say(page, `${version}#42`, 'k1', 'Do Anny')
    // The user goes on to the next one at once.
    await go(page, `${version}#43`)
    await say(page, `${version}#43`, 'k2', 'Do Bartka')
    await expect.poll(() => page.evaluate(() => telegram.sent)).toEqual([['42', 'Do Anny'], ['43', 'Do Bartka']])
    await expect.poll(async () => (await talkOf(page, `${version}#43`)).ready).toBe(true)
  })

  test('a chat that was chosen while a message is on its way opens afterwards', async ({ page }) => {
    await show(page, ANNA, { ...ANNA, id: '43', name: 'Bartek' })
    await say(page, `${version}#42`, 'k1', 'Do Anny')
    await go(page, `${version}#43`)
    await expect.poll(async () => (await talkOf(page, `${version}#43`)).ready).toBe(true)
    expect(await page.evaluate(() => telegram.sent)).toEqual([['42', 'Do Anny']])
  })

  test('a message that fails takes only those to the same person with it', async ({ page }) => {
    await show(page, ANNA, { ...ANNA, id: '43', name: 'Bartek' })
    await page.evaluate(() => { talk('42'); telegram.broken = '42' })
    for (const [path, key] of [['42', 'k1'], ['43', 'k2'], ['42', 'k3']]) await say(page, `${version}#${path}`, key, `Tekst ${key}`)
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).said.filter(([, state]) => state === 'failed').map(([key]) => key)).toEqual(['k1', 'k3'])
    await expect.poll(() => page.evaluate(() => telegram.sent)).toEqual([['43', 'Tekst k2']])
  })

  test('nothing of a message that did not go out stays in the box of the page', async ({ page }) => {
    await show(page, ANNA)
    // There is a box, but no button that sends.
    await page.evaluate(() => { talk('42'); document.querySelector('[contenteditable=true]').textContent = 'zaczęte'; document.querySelector('.talk button').className = 'other'; document.querySelector('.talk button').classList.toggle = () => {} })
    await say(page, `${version}#42`, 'k1', 'Nie wyjdzie')
    await expect.poll(async () => (await talkOf(page, `${version}#42`)).said).toEqual([['k1', 'failed', messages.text_refused, 'text_refused']])
    await expect(page.locator('[contenteditable=true]')).toHaveText('zaczęte')
  })

  /** Does something right before Telegram would be asked to send. */
  const beforeSending = (page, act) => page.evaluate(act => {
    const button = document.querySelector('.talk button'), toggle = button.classList.toggle
    button.classList.toggle = function (...args) { const result = toggle.apply(this, args); if (button.classList.contains('send')) new Function(act)(); return result }
  }, act)
  for (const [name, act] of [
    ['another chat has come in between', "document.querySelectorAll('.talk [data-peer-id], .talk[data-peer-id], a[data-peer-id]').forEach(e => { e.dataset.peerId = '43' })"],
    ['the text has changed in between', "document.querySelector('[contenteditable=true]').textContent = 'coś innego'"],
  ]) test(`sends nothing when ${name}`, async ({ page }) => {
    await show(page, ANNA)
    await page.evaluate(() => talk('42'))
    await beforeSending(page, act)
    await say(page, `${version}#42`, 'k1', 'Tylko do Anny')
    await expect.poll(async () => (await talkOf(page, `${version}#42`))?.said).toEqual([['k1', 'failed', messages.text_refused, 'text_refused']])
    expect(await page.evaluate(() => telegram.sent)).toEqual([])
  })

  test('starts again at a chat that is not drawn', async ({ page }) => {
    await show(page, ANNA)
    await page.evaluate(() => { window.before = true })
    await page.unrouteAll()
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }))
    await go(page, `${version}#777`).catch(() => {})
    await page.waitForFunction(() => window.before === undefined)
    expect(new URL(page.url()).hash).toBe('#777')
  })
})

test('the lists of other folders, topics and the archive do not count', async ({ page }) => {
  await start(page, '/k/')
  await show(page, ANNA, { ...ANNA, id: '50', more: 'data-thread-id="3"' }, { ...ANNA, id: '51', more: 'data-is-all-chats="true"' }, { ...ANNA, id: '52', more: 'data-community-dialog="true"' })
  await page.evaluate(anna => {
    document.body.insertAdjacentHTML('beforeend', `<div class="tab"><div data-filter-id="2">${row({ ...anna, id: '60' })}</div></div>
      <div class="tab active"><div data-filter-id="1">${row({ ...anna, id: '61' })}</div></div>`)
  }, ANNA)
  expect((await ask(page)).chats.map(({ path }) => path)).toEqual(['/k/#42'])
})

test('nothing is shown from behind the lock of Telegram', async ({ page }) => {
  await start(page, '/k/')
  await show(page, ANNA)
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div class="passcode-lock-screen"><input type="password"></div>'))
  expect(await ask(page)).toEqual({ signed_out: true })
  expect(await go(page, '/k/#42')).toBe(true)
  expect(await page.evaluate(() => telegram.opened)).toEqual([])
})

for (const mark of ['paid', 'has-paid-stars']) test(`a message that costs something is never sent by itself: ${mark}`, async ({ page }) => {
  await start(page, '/a/')
  await show(page, ANNA)
  await page.evaluate(mark => { talk('42'); document.querySelector('.talk button').classList.add(mark) }, mark)
  await say(page, '/a/#42', 'k1', 'Drogo')
  await expect.poll(async () => (await talkOf(page, '/a/#42')).said).toEqual([['k1', 'failed', messages.not_ready, 'not_ready']])
  expect(await page.evaluate(() => telegram.sent)).toEqual([])
})

test('nothing is written behind the lock of Telegram', async ({ page }) => {
  await start(page, '/k/')
  await show(page, ANNA)
  await page.evaluate(() => { talk('42'); document.body.insertAdjacentHTML('beforeend', '<div class="passcode-lock-screen"></div>') })
  expect(await say(page, '/k/#42', 'k1', 'Hej')).toBe(false)
  expect(await talkOf(page, '/k/#42')).toMatchObject({ ready: false, asks: true, messages: [] })
  expect(await page.evaluate(() => telegram.sent)).toEqual([])
})

test('a page out of sight goes on drawing, slowly, and each picture once', async ({ page }) => {
  // The engine draws nothing while the page is hidden.
  await page.addInitScript(() => {
    window.hidden = true
    const ask = window.requestAnimationFrame
    window.requestAnimationFrame = callback => window.hidden ? 1e6 + Math.floor(Math.random() * 1e6) : ask(callback)
    Object.defineProperty(document, 'hidden', { get: () => window.hidden })
  })
  await start(page, '/k/')
  const { calls, took } = await page.evaluate(async () => {
    const calls = [], from = performance.now()
    await new Promise(done => {
      requestAnimationFrame(() => { throw new Error('one that fails') })
      cancelAnimationFrame(requestAnimationFrame(() => calls.push('cancelled')))
      requestAnimationFrame(() => { calls.push('first'); requestAnimationFrame(() => { calls.push('second'); done() }) })
    })
    const took = performance.now() - from
    window.hidden = false
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    return { calls, took }
  })
  expect(calls).toEqual(['first', 'second'])
  expect(took).toBeGreaterThan(1500)
})
