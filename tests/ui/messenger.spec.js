import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

// A made-up page with the roles and attributes that `messenger.js` looks for.
const PAGE = `<style>body { margin: 0 } [role=log] { height: 600px; width: 900px; overflow-y: auto }</style>
<div role=navigation><div role=grid>
  <div data-virtualized=false><a href="/messages/t/1"><span dir=auto><span>Anna</span></span></a></div>
  <div data-virtualized=false><a href="/messages/t/2"><span dir=auto><span>Bartek</span></span></a></div>
</div></div>
<div role=main><h3>Anna</h3><div role=log></div><div role=group><div role=textbox contenteditable=true></div></div></div>
<script>
  const $ = selector => document.querySelector(selector), box = $('[role=textbox]')
  window.facebook = { sent: [], delay: 300, broken: false, onpaste: null }
  window.showChat = name => $('[role=log]').setAttribute('aria-label', 'Wiadomości w rozmowie z ' + name)
  // The hidden heading, the line with the bubble and the toolbar, then the status.
  window.row = (who, text, status = '') => \`<div data-virtualized=false>
    <div aria-label="O 12:34, \${who}: \${text}" aria-roledescription="wiadomość" data-scope=messages_table style="width: 880px">
      <h4 dir=auto style="margin: 0; height: 0; overflow: hidden">\${who === 'Ty' ? 'Wysłano' : who}</h4>
      <div style="display: flex; width: 880px; \${who === 'Ty' ? 'flex-direction: row-reverse' : ''}">
        <span dir=auto>\${text}</span><div role=toolbar style="width: 97px; height: 20px"></div></div>
      <div style="width: 880px; height: 22px">\${status}</div></div></div>\`
  window.showMessages = (...rows) => { $('[role=log]').innerHTML = rows.join('') }
  // Facebook's editor takes a paste, sends on Enter and empties itself a moment later.
  box.addEventListener('paste', e => {
    e.preventDefault()
    if (facebook.broken) return
    box.textContent = e.clipboardData.getData('text/plain')
    facebook.onpaste?.()
  })
  box.addEventListener('beforeinput', e => { if (facebook.broken) e.preventDefault() })
  box.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const text = box.textContent
    facebook.entered = true
    setTimeout(() => { facebook.sent.push(text); box.textContent = '' }, facebook.delay)
  })
  showChat('Anna')
  showMessages(row('Anna', 'Cześć'))
</script>`

const start = async page => {
  // Lets the test look into our layer, which pages cannot.
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (options) { return attach.call(this, { ...options, mode: 'open' }) }
  })
  await page.addInitScript({ content: script('messenger') })
  await open(page, 'https://www.facebook.com/messages/t/1', PAGE)
  await expect(page.locator('.message')).toHaveText('Cześć')
}
const ours = page => page.locator('form textarea')
const sent = page => page.evaluate(() => window.facebook.sent)
const busyWithFacebook = page => page.waitForFunction(() => document.activeElement?.matches('[role=textbox]'))
const entered = page => page.waitForFunction(() => window.facebook.entered)
const write = async (page, text) => {
  await ours(page).fill(text)
  await ours(page).press('Enter')
}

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

test('text typed while sending stays for the next message', async ({ page }) => {
  await page.evaluate(() => { window.facebook.delay = 1500 })
  await write(page, 'Raz')
  await busyWithFacebook(page)
  await page.keyboard.type('abc')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('d')
  // Another Enter must not send anything twice.
  await page.keyboard.press('Enter')
  await expect.poll(() => sent(page)).toEqual(['Raz'])
  await expect(ours(page)).toHaveValue('ab\nd')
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
