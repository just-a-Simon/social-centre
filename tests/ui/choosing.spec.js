import { expect, test } from '@playwright/test'
import { ours, sent, start, write } from './messenger-page.js'

const chat = (page, name) => page.locator('.chat', { hasText: name })
const opacity = locator => locator.evaluate(e => Number(getComputedStyle(e).opacity))
const shown = page => page.locator('.message').allTextContents()

/** Like Facebook's page: the address changes at once, the conversation follows when `window.arrive()` is called. */
test.beforeEach(async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    document.querySelector('[role=grid]').addEventListener('click', e => {
      e.preventDefault()
      const link = e.target.closest('a'), name = link.textContent.trim()
      history.pushState(null, '', link.getAttribute('href'))
      window.arrive = () => {
        document.querySelector('h3').textContent = name
        window.showChat(name)
        window.showMessages(window.row(name, 'Tu ' + name))
      }
    })
  })
})

test('a chosen chat is selected at once, pale, and brightens when it is loaded', async ({ page }) => {
  // Read in the same turn as the click: nothing may wait for the page.
  const now = await chat(page, 'Bartek').evaluate(row => {
    row.click()
    const root = row.getRootNode(), style = e => Number(getComputedStyle(e).opacity)
    const current = root.querySelector('.current')
    return { current: current.textContent, pale: [current, root.querySelector('.person'), root.querySelector('.messages')].map(style),
      header: root.querySelector('header .name').textContent, messages: root.querySelectorAll('.message').length }
  })
  expect(now).toEqual({ current: 'Bartek', pale: [0.55, 0.55, 0.55], header: 'Bartek', messages: 0 })
  await expect(page.locator('.messages')).toHaveText('Wczytuję rozmowę…')
  await page.waitForTimeout(500)
  expect(await opacity(chat(page, 'Bartek'))).toBeCloseTo(0.55)

  await page.evaluate(() => {
    window.brightened = []
    window.shadow.addEventListener('transitionend', e => { if (e.propertyName === 'opacity' && e.target.matches('.chat, .messages, .person')) window.brightened.push(e.target.className) })
    window.arrive()
  })
  await expect(page.locator('.message')).toHaveText('Tu Bartek')
  await expect.poll(() => page.evaluate(() => window.brightened.sort())).toEqual(['chat current', 'messages', 'person'])
  expect(await opacity(chat(page, 'Bartek'))).toBe(1)
})

test('a row that changes while it loads brightens too', async ({ page }) => {
  await page.evaluate(() => {
    window.weigh = weight => {
      const old = document.querySelectorAll('[role=grid] a span span')[1], name = old.cloneNode(true)
      name.style.fontWeight = weight
      old.replaceWith(name)
    }
    window.weigh(700)
  })
  await expect(page.locator('.chat.unread')).toHaveText('Bartek')
  await chat(page, 'Bartek').click()
  await page.evaluate(() => {
    window.shadow.addEventListener('transitionrun', e => { if (e.propertyName === 'opacity' && e.target.matches('.chat.current')) window.started = true })
    window.weigh(400)
    window.arrive()
  })
  await expect(page.locator('.message')).toHaveText('Tu Bartek')
  await expect.poll(() => page.evaluate(() => window.started)).toBe(true)
})

test('a message written while the chat loads goes to that chat', async ({ page }) => {
  await chat(page, 'Bartek').click()
  await write(page, 'Do Bartka')
  // Longer than sending itself would wait.
  await page.waitForTimeout(2600)
  expect(await sent(page)).toEqual([])
  expect(await page.evaluate(() => document.querySelector('[role=textbox]').textContent)).toBe('')
  await page.evaluate(() => window.arrive())
  await expect.poll(() => sent(page)).toEqual(['Do Bartka'])
  await expect(page.locator('.error')).toBeHidden()
})

test('an older message is not taken for one written while the chat loads', async ({ page }) => {
  await chat(page, 'Bartek').click()
  await page.evaluate(() => { window.facebook.delay = 1500 })
  await write(page, 'Nowa')
  await page.evaluate(() => {
    window.arrive()
    window.showMessages(window.row('Ty', 'Stara', '<span dir=auto>Wysłano</span>'))
  })
  await expect(page.locator('.message').first()).toHaveText('Stara')
  await page.waitForTimeout(400)
  expect(await shown(page)).toEqual(['Stara', 'Nowa'])
})

test('unsent text stays with its chat', async ({ page }) => {
  await ours(page).fill('Do Anny')
  await chat(page, 'Bartek').click()
  await expect(ours(page)).toHaveValue('')
  await page.evaluate(() => window.arrive())
  await expect(page.locator('.message')).toHaveText('Tu Bartek')
  await chat(page, 'Anna').click()
  await expect(ours(page)).toHaveValue('Do Anny')
})

test('only the last of several chosen chats counts', async ({ page }) => {
  await chat(page, 'Bartek').click()
  await chat(page, 'Anna').click()
  await expect(page.locator('.chat.current')).toHaveText('Anna')
  await page.evaluate(() => window.arrive())
  await expect(page.locator('.message')).toHaveText('Tu Anna')
  await expect(page.locator('.waiting')).toHaveCount(0)
  expect(await shown(page)).toEqual(['Tu Anna'])
})

test('a chat that does not load is not pale for ever', async ({ page }) => {
  await page.evaluate(() => {
    const now = Date.now
    Date.now = () => now() + (window.later ?? 0)
  })
  await chat(page, 'Bartek').click()
  await expect(chat(page, 'Bartek')).toHaveClass(/waiting/)
  await page.evaluate(() => { window.later = 9000 })
  await expect(page.locator('.waiting')).toHaveCount(0)
})
