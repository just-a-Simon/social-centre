import { expect, test } from '@playwright/test'
import { answer, open, script } from './helpers.js'

const URL = 'https://www.example.com/'
const maySleep = async (page, html) => {
  await open(page, URL, html)
  return () => answer(page, 'may-sleep')
}

test('a page with nothing to lose may sleep', async ({ page }) => {
  const ask = await maySleep(page, `<p>Tekst</p><video></video><textarea></textarea><div contenteditable><br></div>
    <input type=hidden value=x><input type=checkbox><input type=search value=koty><textarea style="display:none">x</textarea>`)
  expect(await ask()).toBe(true)
})

for (const [name, html] of [
  ['a reply', '<textarea>Szkic</textarea>'],
  ['a post', '<div contenteditable>Szkic</div>'],
  ['a filled field', '<input value=Szkic>'],
]) test(`${name} keeps the page awake`, async ({ page }) => {
  expect(await (await maySleep(page, html))()).toBe(false)
})

test('text in a component keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<div id=host></div>')
  await page.evaluate(() => { document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<textarea>Szkic</textarea>' })
  expect(await ask()).toBe(false)
})

test('a call keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<canvas></canvas><video></video>')
  await page.evaluate(() => {
    document.querySelector('canvas').getContext('2d')
    Object.defineProperty(document.querySelector('video'), 'srcObject', { value: { active: true } })
  })
  expect(await ask()).toBe(false)
})

test('something that plays keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<audio></audio>')
  await page.evaluate(() => Object.defineProperty(document.querySelector('audio'), 'paused', { value: false }))
  expect(await ask()).toBe(false)
})

test('a page that objects to being closed stays awake', async ({ page }) => {
  const ask = await maySleep(page, '<p>Wysyłanie filmu</p>')
  await page.evaluate(() => {
    window.uploading = true
    addEventListener('beforeunload', e => { if (window.uploading) e.preventDefault() })
  })
  expect(await ask()).toBe(false)
  await page.evaluate(() => { window.uploading = false })
  expect(await ask()).toBe(true)
  await page.evaluate(() => { window.onbeforeunload = e => { e.returnValue = 'Na pewno?' } })
  expect(await ask()).toBe(false)
})

/** Shows a page whose picture takes `delay` to load, and gathers what the cover says. */
const load = async (page, { opened = Date.now(), delay = 600 } = {}) => {
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow
    window.said = []
    Element.prototype.attachShadow = function (options) {
      const root = attach.call(this, { ...options, mode: 'open' })
      new MutationObserver(() => {
        const text = root.querySelector('.text')?.textContent
        if (text && window.said.at(-1) !== text) window.said.push(text)
      }).observe(root, { subtree: true, childList: true })
      return root
    }
  })
  await page.addInitScript({ content: script('loading').replace('/*OPENED*/0', String(opened)) })
  await page.route('**/*', route => route.request().url() === URL
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><body><button onclick="window.clicked = true">Klik</button><img src=/slow.png>' })
    : new Promise(done => setTimeout(done, delay)).then(() => route.abort()))
  await page.goto(URL, { waitUntil: 'commit' })
}

test('a service that opens shows how far it got, then its page', async ({ page }) => {
  await load(page)
  await expect(page.locator('.cover')).toBeVisible()
  await expect(page.locator('.cover')).toHaveCount(0)
  expect(await page.evaluate(() => window.said)).toEqual(['Ładowanie… 25%', 'Ładowanie… 65%', 'Ładowanie… 100%'])
})

test('a page that never finishes loading is shown anyway', async ({ page }) => {
  await page.clock.install()
  await load(page, { delay: 60000 })
  await expect(page.locator('.cover')).toBeVisible()
  // Not in the way of clicks either.
  await page.getByText('Klik').click({ force: true })
  expect(await page.evaluate(() => window.clicked)).toBe(true)
  await page.clock.runFor(9000)
  await expect(page.locator('.cover')).toHaveCount(0)
})

test('pages visited later are not covered', async ({ page }) => {
  await load(page, { opened: Date.now() - 60000 })
  await expect(page.getByText('Klik')).toBeVisible()
  expect(await page.evaluate(() => window.said)).toEqual([])
})
