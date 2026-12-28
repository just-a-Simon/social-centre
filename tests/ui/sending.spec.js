import { expect, test } from '@playwright/test'
import { brightened, entered, finishBrightening, noteBrightening, ours, start, write } from './messenger-page.js'

const mine = page => page.locator('.message.mine')
const opacity = locator => locator.evaluate(e => Number(getComputedStyle(e).opacity))
/** What the page shows after sending. */
const show = (page, text, state) => page.evaluate(([text, state]) =>
  window.showMessages(window.row('Anna', 'Cześć'), window.row('Ty', text, `<span dir=auto>${state}</span>`)), [text, state])

test('a message shows at once, pale, and brightens when it is sent', async ({ page }) => {
  await start(page)
  await write(page, 'Hej')
  await expect(mine(page)).toHaveText('Hej')
  await expect(page.locator('.state')).toHaveText('Wysyłanie…')
  await expect.poll(() => opacity(mine(page))).toBeCloseTo(0.55)
  await entered(page)

  await show(page, 'Hej', 'Wysyłanie')
  await expect(page.locator('[data-outgoing]')).toHaveCount(0)
  await expect(mine(page)).toHaveCount(1)
  expect(await opacity(mine(page))).toBeCloseTo(0.55)

  // The status changes without drawing the message again, so the change can be seen.
  await mine(page).evaluate(row => { window.sameRow = row })
  await noteBrightening(page)
  await show(page, 'Hej', 'Wysłano')
  await expect.poll(async () => (await brightened(page)).join()).toMatch(/^message mine\b/)
  await finishBrightening(page)
  expect(await opacity(mine(page))).toBe(1)
  expect(await mine(page).evaluate(row => row === window.sameRow)).toBe(true)
})

test('a message that the page shows as already sent brightens too', async ({ page }) => {
  await start(page)
  await write(page, 'Hej')
  await entered(page)
  await noteBrightening(page)
  await show(page, 'Hej', 'Wysłano')
  await expect.poll(async () => (await brightened(page)).join()).toMatch(/^message mine\b/)
  await expect(mine(page)).toHaveCount(1)
  await expect(page.locator('[data-outgoing]')).toHaveCount(0)
  await finishBrightening(page)
  expect(await opacity(mine(page))).toBe(1)
})

test('a message jumps out of the box where it was written', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const at = this.getBoundingClientRect().bottom, animation = animate.apply(this, args)
      window.jumped = { from: this.getBoundingClientRect().bottom, to: at }
      return animation
    }
  })
  await write(page, 'Hej')
  await expect(mine(page)).toHaveText('Hej')
  const { from, to } = await page.evaluate(() => window.jumped)
  const box = await ours(page).boundingBox()
  expect(from).toBeCloseTo(box.y + box.height, 0)
  expect(to).toBeLessThan(box.y)
})

test('nothing jumps when the system asks for less motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await start(page)
  await write(page, 'Hej')
  await expect(mine(page)).toHaveText('Hej')
  expect(await mine(page).evaluate(row => row.getAnimations({ subtree: true }).length)).toBe(0)
})

test('a message that was not accepted disappears and its text comes back', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { window.facebook.broken = true })
  await write(page, 'Hej')
  await expect(mine(page)).toHaveCount(1)
  await expect(page.locator('.error')).toBeVisible()
  await expect(mine(page)).toHaveCount(0)
  await expect(ours(page)).toHaveValue('Hej')
})

test('the same words sent twice stay two messages', async ({ page }) => {
  await start(page)
  await page.evaluate(() => window.showMessages(window.row('Ty', 'ok', '<span dir=auto>Wysłano</span>')))
  await expect(mine(page)).toHaveCount(1)
  await write(page, 'ok')
  await expect(mine(page)).toHaveCount(2)
  await expect(mine(page).last()).toHaveAttribute('data-outgoing', '1')
  await entered(page)
  await page.evaluate(() => {
    const more = document.createElement('div')
    more.innerHTML = window.row('Ty', 'ok', '<span dir=auto>Wysłano</span>')
    document.querySelector('[role=log]').append(...more.children)
  })
  await expect(page.locator('[data-outgoing]')).toHaveCount(0)
  await expect(mine(page)).toHaveCount(2)
})

test('a message on its way stays in its own conversation', async ({ page }) => {
  await start(page)
  await write(page, 'Do Anny')
  await entered(page)
  await page.evaluate(() => { window.showChat('Bartek'); window.showMessages(window.row('Bartek', 'Siema')); history.pushState(null, '', '/messages/t/2') })
  await expect(mine(page)).toHaveCount(0)
  await expect(page.locator('.message')).toHaveText('Siema')
})

test('older messages drawn anew are not taken for the one on its way', async ({ page }) => {
  await start(page)
  const texts = () => page.locator('.message').allTextContents()
  const show = (...rows) => page.evaluate(rows => window.showMessages(...rows.map(text => window.row('Ty', text))), rows)
  await show('Pierwsza', 'Tak')
  await expect.poll(texts).toEqual(['Pierwsza', 'Tak'])
  await page.evaluate(() => { window.facebook.delay = 2500 })
  await write(page, 'Tak')
  await expect.poll(texts).toEqual(['Pierwsza', 'Tak', 'Tak'])
  await entered(page)
  // All of them, then with an older one loaded above.
  for (const older of [[], ['Dawna']]) {
    await show(...older, 'Pierwsza', 'Tak')
    await page.waitForTimeout(400)
    expect(await texts()).toEqual([...older, 'Pierwsza', 'Tak', 'Tak'])
    await expect(page.locator('.message[data-outgoing]')).toHaveCount(1)
  }
  await show('Dawna', 'Pierwsza', 'Tak', 'Tak')
  await expect(page.locator('.message[data-outgoing]')).toHaveCount(0)
  expect(await texts()).toEqual(['Dawna', 'Pierwsza', 'Tak', 'Tak'])
})

test('messages written quickly one after another stay apart, in their order', async ({ page }) => {
  await start(page)
  await ours(page).click()
  await page.keyboard.type('ok\nhej\nno\n', { delay: 25 })
  await expect(mine(page)).toHaveText(['ok', 'hej', 'no'])
  await expect.poll(() => page.evaluate(() => window.facebook.sent)).toEqual(['ok', 'hej', 'no'])
  await expect(ours(page)).toHaveValue('')
})

test('when one does not go out, those after it come back as well', async ({ page }) => {
  await start(page)
  await ours(page).click()
  await page.evaluate(() => {
    window.facebook.delay = 600
    window.facebook.onpaste = () => { document.querySelector('[role=textbox]').textContent = 'coś innego' }
    document.execCommand = () => false
  })
  await page.keyboard.type('raz\ndwa\n', { delay: 25 })
  await expect(page.locator('.error')).toBeVisible()
  await expect(ours(page)).toHaveValue('raz\ndwa')
  await expect(mine(page)).toHaveCount(0)
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => window.facebook.sent)).toEqual([])
})
