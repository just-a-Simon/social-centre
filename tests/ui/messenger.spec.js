import { expect, test } from '@playwright/test'
import { busyWithFacebook, entered, ours, sent, start, write } from './messenger-page.js'

test.beforeEach(({ page }) => start(page))

test('sends the text to the chat on the screen', async ({ page }) => {
  await write(page, 'Hej 👋')
  await expect.poll(() => sent(page)).toEqual(['Hej 👋'])
  await expect(ours(page)).toHaveValue('')
  await expect(page.locator('.error')).toBeHidden()
})

test('sends nothing while the page shows another chat', async ({ page }) => {
  await page.evaluate(() => window.showChat('Bartek'))
  await write(page, 'Tylko dla Anny')
  await expect(page.locator('.error')).toHaveText('Rozmowa nie jest jeszcze gotowa.')
  await expect(ours(page)).toHaveValue('Tylko dla Anny')
  expect(await page.evaluate(() => document.querySelector('[role=textbox]').textContent)).toBe('')
  expect(await sent(page)).toEqual([])
})

test('sends nothing when the chat changes after the text is in', async ({ page }) => {
  await page.evaluate(() => { window.facebook.onpaste = () => window.showChat('Bartek') })
  await write(page, 'Tylko dla Anny')
  await expect(page.locator('.error')).toHaveText('Messenger nie przyjął tekstu.')
  await expect(ours(page)).toHaveValue('Tylko dla Anny')
  await page.waitForTimeout(500)
  expect(await sent(page)).toEqual([])
})

test('waits for the page to catch up with the chosen chat', async ({ page }) => {
  await page.evaluate(() => { window.showChat('Bartek'); setTimeout(() => window.showChat('Anna'), 700) })
  await write(page, 'Hej')
  await expect.poll(() => sent(page)).toEqual(['Hej'])
})

test('sends nothing that the page has changed', async ({ page }) => {
  await page.evaluate(() => { window.facebook.broken = true })
  await write(page, 'Hej')
  await expect(page.locator('.error')).toHaveText('Messenger nie przyjął tekstu.')
  await expect(ours(page)).toHaveValue('Hej')
  expect(await sent(page)).toEqual([])
})

test('says so when it is not known whether the message went out', async ({ page }) => {
  await page.evaluate(() => { window.facebook.delay = 1e9 })
  await write(page, 'Hej')
  await expect(page.locator('.error')).toContainText('Nie wiadomo, czy wiadomość wyszła')
  await expect(ours(page)).toHaveValue('Hej')
})

test('text typed while sending is the next message, and goes out once', async ({ page }) => {
  await page.evaluate(() => { window.facebook.delay = 1500 })
  await write(page, 'Raz')
  await busyWithFacebook(page)
  await page.keyboard.type('abc')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('d')
  await expect(ours(page)).toHaveValue('ab\nd')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect.poll(() => sent(page), { timeout: 8000 }).toEqual(['Raz', 'ab\nd'])
  await expect(ours(page)).toHaveValue('')
  await expect(ours(page)).toBeFocused()
  await expect(page.locator('.error')).toBeHidden()
})

test('text typed while sending stays with its chat', async ({ page }) => {
  await page.evaluate(() => { window.facebook.delay = 1000 })
  await write(page, 'Raz')
  await entered(page)
  await page.keyboard.type('ab')
  await page.evaluate(() => { history.pushState(0, '', '/messages/t/2'); window.showChat('Bartek') })
  await expect(page.locator('.chat.current')).toContainText('Bartek')
  await expect(ours(page)).toHaveValue('')
  await page.evaluate(() => { history.pushState(0, '', '/messages/t/1'); window.showChat('Anna') })
  await expect(ours(page)).toHaveValue('ab')
  await expect.poll(() => sent(page)).toEqual(['Raz'])
  await expect(ours(page)).toHaveValue('ab')
})

test('shows how far our messages got', async ({ page }) => {
  const states = async (...rows) => {
    await page.evaluate(rows => window.showMessages(...rows.map(r => window.row(...r))), rows)
    await expect(page.locator('.bubble')).toHaveText(rows.map(r => r[1]))
    return page.locator('.state')
  }
  const text = t => `<span dir=auto>${t}</span>`
  await expect(await states(['Ty', 'Pierwsza', text('Wysłano')])).toHaveText('Wysłano')
  await expect(await states(['Ty', 'Druga', text('Dostarczono')])).toHaveText('Dostarczono')
  await expect(await states(['Ty', 'Trzecia', text('Seen by Anna')])).toHaveText('Odczytano')
  await expect(await states(['Ty', 'Czwarta', text('Nie wysłano')])).toHaveText('Nie dostarczono – pokaż oryginał')
  // Neither the hidden heading, unknown words nor the message itself count.
  await expect(await states(['Ty', 'Seen', text('Coś innego')])).toHaveCount(0)
})
