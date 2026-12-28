import { expect } from '@playwright/test'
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
  // Chromium does not ask an editor about what a script does, WebKit does.
  const execCommand = document.execCommand
  document.execCommand = function (...args) { return !facebook.broken && execCommand.apply(this, args) }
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

/** The page is in Polish, like the account; `language` is that of the app. */
export const start = async (page, language = 'pl') => {
  // Lets the test look into our layer, which pages cannot.
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (options) { return window.shadow = attach.call(this, { ...options, mode: 'open' }) }
  })
  await page.addInitScript({ content: script('messenger', language) })
  await open(page, 'https://www.facebook.com/messages/t/1', PAGE)
  await expect(page.locator('.message')).toHaveText('Cześć')
}
export const ours = page => page.locator('form textarea')
export const sent = page => page.evaluate(() => window.facebook.sent)
export const busyWithFacebook = page => page.waitForFunction(() => document.activeElement?.matches('[role=textbox]'))
export const entered = page => page.waitForFunction(() => window.facebook.entered)
export const write = async (page, text) => {
  await ours(page).fill(text)
  await ours(page).press('Enter')
}

/** Notes the classes of what begins to brighten. Asks the elements themselves: events come only with a drawn picture,
 *  and a busy computer may draw none for seconds. */
export const noteBrightening = page => page.evaluate(() => {
  window.brightened = new Set()
  new MutationObserver(records => {
    for (const { target } of records) {
      if (target.getAnimations().some(a => a.transitionProperty === 'opacity')) window.brightened.add(target.className)
    }
  }).observe(window.shadow, { subtree: true, attributeFilter: ['class'] })
})
export const brightened = page => page.evaluate(() => [...window.brightened].sort())
export const finishBrightening = page => page.evaluate(() => {
  for (const e of window.shadow.querySelectorAll('*')) {
    for (const a of e.getAnimations()) if (a.transitionProperty === 'opacity') a.finish()
  }
})
