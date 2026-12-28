import { expect, test } from '@playwright/test'
import { open, script, shell } from './helpers.js'
import { entered, ours, start, write } from './messenger-page.js'

const message = (page, text) => page.locator('.message', { hasText: text })
const show = (page, ...rows) => page.evaluate(rows => window.showMessages(...rows.map(row => window.row(...row))), rows)
const many = Array.from({ length: 30 }, (_, i) => [i % 2 ? 'Ty' : 'Anna', `Dawna ${i}.`])

/** Notes what begins to move, and how, from the first picture of it on. */
const watch = page => page.evaluate(() => {
  window.moves = []
  const { animate } = Element.prototype
  Element.prototype.animate = function (frames, options) {
    window.moves.push({ text: this.textContent, kind: this.className, first: frames[0], properties: frames.flatMap(frame => Object.keys(frame)) })
    return animate.call(this, frames, options)
  }
})
const moves = page => page.evaluate(() => window.moves)
const heightIn = frame => Number(frame.transform?.match(/translate\([^,]+, (-?[\d.]+)px\)/)?.[1] ?? 0)

test('a message that comes rises in, and those above glide to make room', async ({ page }) => {
  await start(page)
  await show(page, ['Anna', 'Cześć'], ['Ty', 'Hej'])
  await expect(message(page, 'Hej')).toBeVisible()
  await watch(page)
  await show(page, ['Anna', 'Cześć'], ['Ty', 'Hej'], ['Anna', 'Co słychać?'])
  await expect(message(page, 'Co słychać?')).toBeVisible()
  const now = await moves(page), of = text => now.find(move => move.text === text)
  expect(of('Co słychać?').first.opacity).toBe(0)
  expect(heightIn(of('Co słychać?').first)).toBeGreaterThan(0)
  // From where it was, further down than before.
  for (const text of ['Cześć', 'Hej']) expect(heightIn(of(text).first)).toBeGreaterThan(20)
})

test('those above glide to make room for a message of ours too', async ({ page }) => {
  await start(page)
  await watch(page)
  await write(page, 'Hej')
  await expect(page.locator('[data-outgoing]')).toHaveCount(1)
  expect(heightIn((await moves(page)).find(move => move.text === 'Cześć').first)).toBeGreaterThan(20)
})

test('only what the engine can move by itself is animated', async ({ page }) => {
  await start(page)
  await watch(page)
  await write(page, 'Hej')
  await entered(page)
  await show(page, ['Anna', 'Cześć'], ['Ty', 'Hej'], ['Anna', 'No hej'])
  await expect(message(page, 'No hej')).toBeVisible()
  const properties = new Set((await moves(page)).flatMap(move => move.properties))
  expect([...properties].filter(name => !['transform', 'transformOrigin', 'opacity'].includes(name))).toEqual([])
  expect(properties.size).toBeGreaterThan(0)
})

test('nothing moves while older messages load above', async ({ page }) => {
  await start(page)
  await show(page, ...many)
  await expect(message(page, 'Dawna 29.')).toBeVisible()
  await watch(page)
  await show(page, ['Anna', 'Najdawniejsza'], ...many)
  await expect(message(page, 'Najdawniejsza')).toHaveCount(1)
  expect(await moves(page)).toEqual([])
})

test('a message that comes does not move what someone reads further up', async ({ page }) => {
  await start(page)
  await show(page, ...many)
  await expect(message(page, 'Dawna 29.')).toBeVisible()
  const box = page.locator('.messages')
  await box.evaluate(box => { box.scrollTop = 200 })
  await watch(page)
  const place = () => message(page, 'Dawna 8.').evaluate(row => row.getBoundingClientRect().top)
  const before = await place()
  await show(page, ...many, ['Anna', 'Nowa'])
  await expect(message(page, 'Nowa')).toHaveCount(1)
  expect(await place()).toBeCloseTo(before, 0)
  expect(await moves(page)).toEqual([])
})

test('a smaller or larger window keeps the end of the conversation in sight, or what is read further up', async ({ page }) => {
  await start(page)
  await show(page, ...many)
  await expect(message(page, 'Dawna 29.')).toBeVisible()
  const box = page.locator('.messages'), fromEnd = () => box.evaluate(box => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight))
  for (const height of [420, 760, 500]) {
    await page.setViewportSize({ width: 1200, height })
    await expect.poll(fromEnd, { message: String(height) }).toBeLessThan(2)
  }
  await box.evaluate(box => { box.scrollTop = 200 })
  await page.waitForTimeout(100)
  await page.setViewportSize({ width: 1200, height: 420 })
  await page.waitForTimeout(200)
  expect(await box.evaluate(box => box.scrollTop)).toBe(200)
})

test('a message goes on from where it is when the page takes it over', async ({ page }) => {
  await start(page)
  await write(page, 'Hej')
  await entered(page)
  // As if the picture had been taken in the middle of the way.
  await page.locator('[data-outgoing]').evaluate(row => {
    const [animation] = row.getAnimations().filter(a => !a.transitionProperty)
    animation.pause()
    animation.currentTime = 60
  })
  await watch(page)
  await show(page, ['Anna', 'Cześć'], ['Ty', 'Hej', '<span dir=auto>Wysłano</span>'])
  await expect(page.locator('[data-outgoing]')).toHaveCount(0)
  const taken = (await moves(page)).find(move => move.text === 'Hej' && move.kind.includes('mine'))
  expect(heightIn(taken.first)).toBeGreaterThan(5)
  expect(taken.first.opacity).toBeUndefined()
})

test('a chat with a new message glides to the top of the list', async ({ page }) => {
  await start(page)
  await watch(page)
  await page.evaluate(() => {
    const [first, second] = document.querySelectorAll('[role=grid] > div')
    first.before(second)
  })
  await expect(page.locator('.chat').first()).toHaveText('Bartek')
  const now = await moves(page)
  expect(heightIn(now.find(move => move.text === 'Bartek').first)).toBeGreaterThan(20)
  expect(heightIn(now.find(move => move.text === 'Anna').first)).toBeLessThan(-20)
})

test('the ring around the box for writing does not blink while a message is sent', async ({ page }) => {
  await start(page)
  const ring = () => page.locator('form').evaluate(form => getComputedStyle(form).outlineStyle)
  expect(await ring()).toBe('none')
  await ours(page).fill('Hej')
  expect(await ring()).toBe('solid')
  await ours(page).press('Enter')
  // The page's own box has the focus now.
  await entered(page)
  expect(await ring()).toBe('solid')
  await expect.poll(() => ours(page).evaluate(box => box.getRootNode().activeElement === box)).toBe(true)
  expect(await ring()).toBe('solid')
})

test('what became of a message changes in its place and never slides over others', async ({ page }) => {
  await start(page)
  await show(page, ['Ty', 'Raz', '<span dir=auto>Wysłano</span>'])
  await expect(page.locator('.state')).toHaveText('Wysłano')
  await watch(page)
  await show(page, ['Ty', 'Raz', '<span dir=auto>Wysłano</span>'], ['Anna', 'Dwa'])
  await expect(message(page, 'Dwa')).toBeVisible()
  const states = (await moves(page)).filter(move => move.kind.includes('state'))
  expect(states.length).toBeGreaterThan(0)
  for (const { first } of states) expect([heightIn(first), first.opacity]).toEqual([0, 0])
})

test('a chat on its way to the top covers those that it passes', async ({ page }) => {
  await start(page)
  const looks = await page.evaluate(() => new Promise(done => {
    const { animate } = Element.prototype, looks = {}
    Element.prototype.animate = function (...args) {
      queueMicrotask(() => { looks[this.textContent] = [getComputedStyle(this).zIndex, getComputedStyle(this).backgroundColor]; if (looks.Bartek && looks.Anna) done(looks) })
      return animate.apply(this, args)
    }
    for (const row of window.shadow.querySelectorAll('.chat')) row.style.transition = 'none'
    const [first, second] = document.querySelectorAll('[role=grid] > div')
    first.before(second)
  }))
  expect(looks.Bartek[0]).toBe('1')
  expect(looks.Bartek[1]).toMatch(/^rgb\(/)
  expect(looks.Anna[0]).toBe('auto')
  await expect(page.locator('.passing')).toHaveCount(0)
})

test('with less motion in the system everything is in its place at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await start(page)
  await watch(page)
  await write(page, 'Hej')
  await entered(page)
  await show(page, ['Anna', 'Cześć'], ['Ty', 'Hej'], ['Anna', 'No hej'])
  await expect(message(page, 'No hej')).toBeVisible()
  expect(await moves(page)).toEqual([])
})

test('a photo in full size goes away on a click and on Escape', async ({ page }) => {
  await start(page)
  const photo = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"/>'
  await page.evaluate(photo => window.showMessages(window.row('Anna', '').replace('<span dir=auto></span>',
    `<img width=200 height=200 src='data:image/svg+xml,${encodeURIComponent(photo)}'>`)), photo)
  for (const close of [() => page.locator('.full').click(), () => page.keyboard.press('Escape')]) {
    await page.locator('.message .media').click()
    await expect(page.locator('.full')).toBeVisible()
    await close()
    await expect(page.locator('.full')).toHaveCount(0)
  }
})

test('nothing in the conversation has to be blurred or masked while it scrolls', async ({ page }) => {
  await start(page)
  const heavy = await page.locator('.app').evaluate(app => [app, ...app.querySelectorAll('*')].filter(e => {
    const style = getComputedStyle(e)
    return [style.backdropFilter, style.webkitBackdropFilter, style.filter].some(value => value && value !== 'none')
      || [style.maskImage, style.webkitMaskImage].some(value => value && value !== 'none')
  }).map(e => e.className))
  expect(heavy).toEqual([])
})

for (const colorScheme of ['dark', 'light']) test(`the words of messages stand out, ${colorScheme}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme })
  await start(page)
  await show(page, ['Anna', 'Cześć'], ['Ty', 'Hej', '<span dir=auto>Wysłano</span>'])
  await expect(message(page, 'Hej')).toBeVisible()
  const contrasts = await page.locator('.app').evaluate(app => {
    const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    /** The colours of `e` and of all that is behind it, laid over each other. */
    const paint = (e, words) => {
      const layers = []
      for (let at = e; at; at = at.parentElement) layers.unshift(getComputedStyle(at).backgroundColor)
      pen.clearRect(0, 0, 1, 1)
      for (const color of words ? [...layers, getComputedStyle(e).color] : layers) { pen.fillStyle = color; pen.fillRect(0, 0, 1, 1) }
      const [r, g, b] = [...pen.getImageData(0, 0, 1, 1).data].map(c => c / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
      return .2126 * r + .7152 * g + .0722 * b
    }
    return ['.message:not(.mine) .bubble', '.mine .bubble', '.state', 'header .name', '.chat .name', 'h1'].map(selector => {
      const [dark, light] = [paint(app.querySelector(selector), false), paint(app.querySelector(selector), true)].sort((a, b) => a - b)
      return [selector, (light + .05) / (dark + .05)]
    })
  })
  for (const [selector, contrast] of contrasts) expect(contrast, selector).toBeGreaterThan(4.5)
})

test.describe('the lock screen and the bar', () => {
  const BAR = {
    services: [['a', 'Messenger'], ['b', 'Facebook']].map(([id, name]) => ({ id, name, category: 'chats', home: `https://${id}.example/`, icon: '', color: '#5865f2' })),
    categories: ['chats'], order: [0, 1], theme: 'classic',
  }
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { window.ipc = { postMessage: () => {} } })
    await open(page, 'https://app.example/', shell('pl', { bar: BAR }).replace('<!doctype html>', ''))
  })

  // A computer may stay locked for hours.
  test('the lock screen comes to rest', async ({ page }) => {
    await page.evaluate(() => setLocked(true, '', 'password'))
    const ends = await page.evaluate(() => document.getAnimations().map(a => a.effect.getComputedTiming().endTime))
    expect(ends.length).toBeGreaterThan(0)
    expect(Math.max(...ends)).toBeLessThanOrEqual(15000)
  })

  test('the mark of the open service fades instead of jumping', async ({ page }) => {
    await page.evaluate(() => { setLocked(false, '', 'password'); setActive(0) })
    const marks = () => page.evaluate(() => [...document.querySelectorAll('#apps button')].map(b => Number(getComputedStyle(b, '::after').opacity)))
    await expect.poll(marks).toEqual([1, 0])
    const moving = await page.evaluate(() => {
      setActive(1)
      getComputedStyle(document.querySelector('#apps button'), '::after').opacity
      return document.getAnimations().filter(a => a.effect.pseudoElement === '::after').length
    })
    expect(moving).toBeGreaterThan(0)
    await expect.poll(marks).toEqual([0, 1])
  })
})
