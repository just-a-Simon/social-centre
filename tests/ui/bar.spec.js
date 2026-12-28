import { expect, test } from '@playwright/test'
import { open, shell, texts } from './helpers.js'

const SERVICES = [
  ['Messenger', 'chats', 'www.facebook.com/messages/'], ['Facebook', 'social', 'www.facebook.com/'], ['Threads', 'social', 'www.threads.com/'],
  ['Reddit', 'social', 'www.reddit.com/'], ['zażółć.pl', 'added', 'xn--za-6ja4f8n1l.pl/'],
].map(([name, category, home]) => ({ name, category, icon: '', color: '#345', home: `https://${home}` }))
const BAR = { services: SERVICES, categories: ['chats', 'social', 'video', 'added'], order: [0, 1, 2, 3], theme: 'classic', autoLock: 15, autoLocks: [0, 5, 15, 30, 60] }

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.sent = []
    window.ipc = { postMessage: message => window.sent.push(message) }
  })
  await open(page, 'https://shell.test/', shell('pl', { bar: BAR }))
  await page.evaluate(() => { setLocked(false, '', 'password'); openList() })
})
const search = page => page.locator('#search')
const sent = (page, kind) => page.evaluate(kind => window.sent.filter(message => message.startsWith(kind + ':')), kind)

for (const [written, index] of [['facebook', 1], ['face', 1], ['FACEBOOK', 1], ['red', 3], ['threads', 2], ['zaż', 4], ['mess', 0], ['facebook.com', 0]]) {
  test(`Enter opens what fits "${written}" best`, async ({ page }) => {
    await search(page).fill(written)
    await search(page).press('Enter')
    expect(await sent(page, 'select')).toEqual([`select:${index}`])
  })
}

test('the shortcut of the list selects what is written, and closes the list the next time', async ({ page }) => {
  const selected = () => search(page).evaluate(e => e.value.slice(e.selectionStart, e.selectionEnd))
  const listing = () => page.evaluate(() => document.body.classList.contains('listing'))
  await search(page).fill('face')
  await page.evaluate(() => listShortcut())
  expect(await listing()).toBe(true)
  expect(await selected()).toBe('face')
  await page.evaluate(() => listShortcut())
  expect(await listing()).toBe(false)
  await page.evaluate(() => listShortcut())
  expect(await listing()).toBe(true)
  // Nothing is written, so there is nothing to select.
  await page.evaluate(() => listShortcut())
  expect(await listing()).toBe(false)
})

test('the time until the app locks itself can be chosen', async ({ page }) => {
  const picker = page.locator('#auto-lock')
  await expect(picker).toHaveValue('15')
  expect(await picker.locator('option').allTextContents()).toEqual(['Bez automatycznej blokady', ...[5, 15, 30, 60].map(count => `Blokada po minutach: ${count}`)])
  await picker.selectOption('5')
  expect(await sent(page, 'auto-lock')).toEqual(['auto-lock:5'])
  // It stays chosen when only the words change.
  await page.evaluate(now => setLanguage(now), texts('shell', 'en-US'))
  await expect(picker).toHaveValue('5')
  expect(await picker.locator('option').first().textContent()).toBe('No automatic lock')
})

test('nothing over the waves is blurred, as they never stand still', async ({ page }) => {
  await page.evaluate(() => { closeList(); setTheme('waves') })
  const blurred = await page.evaluate(() => [document.querySelector('nav'), ...document.querySelectorAll('nav *')].flatMap(e => [null, '::before']
    .map(part => getComputedStyle(e, part)).filter(style => (style.backdropFilter ?? style.webkitBackdropFilter ?? 'none') !== 'none').map(() => e.id || e.tagName)))
  expect(blurred).toEqual([])
})
