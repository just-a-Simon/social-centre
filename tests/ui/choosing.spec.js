import { expect, test } from '@playwright/test'
import { brightened, finishBrightening, noteBrightening, ours, sent, start, write } from './messenger-page.js'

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

  await noteBrightening(page)
  await page.evaluate(() => window.arrive())
  await expect(page.locator('.message')).toHaveText('Tu Bartek')
  await expect.poll(() => brightened(page)).toEqual(['chat current', 'messages', 'person'])
  await finishBrightening(page)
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
  // Playwright's own click waits for drawn pictures too.
  await chat(page, 'Bartek').evaluate(row => row.click())
  await noteBrightening(page)
  await page.evaluate(() => {
    window.weigh(400)
    window.arrive()
  })
  await expect(page.locator('.message')).toHaveText('Tu Bartek')
  await expect.poll(() => brightened(page)).toContain('chat current')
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

test.describe('when the page does not react to the click', () => {
  test.beforeEach(async ({ page }) => {
    await page.evaluate(() => {
      const now = Date.now
      Date.now = () => now() + (window.later ?? 0)
      window.stuck = true
      document.querySelector('[role=navigation]').addEventListener('click', e => {
        if (!window.stuck) return
        e.preventDefault()
        e.stopPropagation()
      }, true)
    })
  })
  const name = page => page.locator('header .name')
  const NOT_OPENED = 'Rozmowa się nie otworzyła. Wybierz ją jeszcze raz.'

  test('what is being written never ends up with the previous person', async ({ page }) => {
    await chat(page, 'Bartek').click()
    await ours(page).click()
    await page.keyboard.type('Tylko dla ')
    await page.evaluate(() => { window.later = 9000 })
    await expect(page.locator('.error')).toHaveText(NOT_OPENED)
    await page.keyboard.type('Bartka')
    await expect(name(page)).toHaveText('Bartek')
    await expect(page.locator('.chat.current')).toHaveText('Bartek')
    // Not the messages of the previous person either.
    expect(await shown(page)).toEqual([])
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1000)
    expect(await sent(page)).toEqual([])
    await expect(ours(page)).toHaveValue('Tylko dla Bartka')
    await expect(page.locator('.error')).toHaveText(NOT_OPENED)
  })

  test('a message sent too early comes back, and can be sent after choosing the chat again', async ({ page }) => {
    await chat(page, 'Bartek').click()
    await write(page, 'Do Bartka')
    await page.evaluate(() => { window.later = 9000 })
    await expect(ours(page)).toHaveValue('Do Bartka')
    await expect(page.locator('.error')).toHaveText(NOT_OPENED)
    await page.evaluate(() => { window.stuck = false })
    await chat(page, 'Bartek').click()
    await expect(page.locator('.error')).toBeHidden()
    await page.evaluate(() => window.arrive())
    await expect(page.locator('.message')).toHaveText('Tu Bartek')
    await ours(page).press('Enter')
    await expect.poll(() => sent(page)).toEqual(['Do Bartka'])
  })

  test('nothing says that the chat did not open once the page has moved there after all', async ({ page }) => {
    await chat(page, 'Bartek').click()
    await write(page, 'Do Bartka')
    await page.evaluate(() => {
      // The page moves at the very moment when the message comes back, before the view has noticed that it is late.
      new MutationObserver((_, observer) => {
        if (window.shadow.querySelector('.error').hidden) return
        observer.disconnect()
        window.stuck = false
        document.querySelectorAll('[role=grid] a')[1].click()
      }).observe(window.shadow, { subtree: true, attributeFilter: ['hidden'] })
      window.later = 9000
    })
    await expect(ours(page)).toHaveValue('Do Bartka')
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe('/messages/t/2')
    await expect(page.locator('.error')).toBeHidden()
    await page.evaluate(() => window.arrive())
    await expect(page.locator('.message')).toHaveText('Tu Bartek')
    await ours(page).press('Enter')
    await expect.poll(() => sent(page)).toEqual(['Do Bartka'])
  })

  test('the chat opens even if the page is late, and the previous one can be chosen', async ({ page }) => {
    await chat(page, 'Bartek').click()
    await ours(page).fill('Do Bartka')
    await page.evaluate(() => { window.later = 9000 })
    await expect(page.locator('.error')).toBeVisible()
    await page.evaluate(() => {
      window.stuck = false
      document.querySelectorAll('[role=grid] a')[1].click()
    })
    // The address has changed, but the page still shows the previous conversation.
    await expect(page.locator('.error')).toBeHidden()
    expect(await shown(page)).toEqual([])
    await page.evaluate(() => window.arrive())
    await expect(page.locator('.message')).toHaveText('Tu Bartek')
    await expect(ours(page)).toHaveValue('Do Bartka')

    await page.evaluate(() => { window.stuck = true })
    await chat(page, 'Anna').click()
    await page.evaluate(() => { window.later = 18000 })
    await expect(page.locator('.error')).toBeVisible()
    await chat(page, 'Bartek').click()
    await expect(page.locator('.message')).toHaveText('Tu Bartek')
    await expect(page.locator('.error')).toBeHidden()
    await expect(ours(page)).toHaveValue('Do Bartka')
  })
})

test('the first message to somebody does not wait for older ones', async ({ page }) => {
  await chat(page, 'Bartek').click()
  await write(page, 'Pierwsza')
  await page.evaluate(() => {
    window.arrive()
    window.showMessages()
  })
  // Far less than the time after which the page counts as late.
  await expect.poll(() => sent(page), { timeout: 3500 }).toEqual(['Pierwsza'])
  await expect(page.locator('.waiting:not(.message)')).toHaveCount(0)
})

test('a conversation without messages says so instead of loading for ever', async ({ page }) => {
  await chat(page, 'Bartek').click()
  await page.evaluate(() => {
    window.arrive()
    window.showMessages()
  })
  await expect(page.locator('.messages')).toHaveText('Nie ma tu jeszcze wiadomości.')
  await page.evaluate(() => window.showMessages(window.row('Bartek', 'Siema')))
  await expect(page.locator('.messages')).toHaveText('Siema')
})

test('chosen files stay with their chat', async ({ page }) => {
  await page.locator('form input[type=file]').setInputFiles({ name: 'kot.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await expect(page.locator('.files span')).toHaveText('kot.png')
  await chat(page, 'Bartek').click()
  await page.evaluate(() => window.arrive())
  await expect(page.locator('.message')).toHaveText('Tu Bartek')
  await expect(page.locator('.files').first()).toBeHidden()
  await chat(page, 'Anna').click()
  await expect(page.locator('.files span')).toHaveText('kot.png')
})

test('a message that did not go out is told of with its own chat', async ({ page }) => {
  await page.evaluate(() => { window.facebook.delay = 1200 })
  await ours(page).click()
  await page.keyboard.type('raz\ndwa\n', { delay: 20 })
  await page.waitForFunction(() => window.facebook.entered)
  await chat(page, 'Bartek').click()
  await page.evaluate(() => window.arrive())
  // Anna's row says so, and nothing is said to Bartek.
  const told = chat(page, 'Anna').locator('.snippet.trouble')
  await expect(told).toBeVisible()
  const words = await told.textContent()
  await expect(page.locator('.error')).toBeHidden()
  await expect(ours(page)).toHaveValue('')
  await chat(page, 'Anna').click()
  await expect(ours(page)).toHaveValue('dwa')
  await expect(page.locator('.error')).toHaveText(words)
  await expect(page.locator('.trouble')).toHaveCount(0)
  // Nothing is left to send, so there is nothing to tell either.
  await ours(page).fill('')
  await chat(page, 'Bartek').click()
  await expect(page.locator('.trouble')).toHaveCount(0)
})

test('a click that the page forgets is repeated', async ({ page }) => {
  await page.evaluate(() => {
    let clicks = 0
    document.querySelector('[role=navigation]').addEventListener('click', e => {
      if (clicks++) return
      e.preventDefault()
      e.stopPropagation()
    }, true)
  })
  await chat(page, 'Bartek').click()
  await expect.poll(() => new URL(page.url()).pathname, { timeout: 4000 }).toBe('/messages/t/2')
})

test('a long name of a file leaves the button next to it readable', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 })
  await page.locator('form input[type=file]').setInputFiles({ name: 'x'.repeat(200) + '.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  const { width, height } = await page.locator('.files button').first().boundingBox()
  expect(width).toBeGreaterThan(height)
  expect((await page.locator('.files').first().boundingBox()).height).toBeLessThan(80)
})
