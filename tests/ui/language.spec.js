import { expect, test } from '@playwright/test'
import { LANGUAGES, open, RIGHT_TO_LEFT, script, shell, TAGS, texts } from './helpers.js'
import { ours, sent, start, write } from './messenger-page.js'

const SERVICES = [
  ['Messenger', 'chats'], ['Facebook', 'social'], ['Instagram', 'social'], ['TikTok', 'video'], ['example.com', 'added'],
].map(([name, category]) => ({ name, category, icon: '', color: '#345', home: `https://${name.toLowerCase()}/` }))
const BAR = { services: SERVICES, categories: ['chats', 'social', 'video', 'added'], order: [0, 1, 2], theme: 'classic' }
/** The smallest window that the app allows; the size is in main.rs. */
const SMALL = { width: 640, height: 480 }

const showShell = async (page, language = 'en-US', options = {}) => {
  await page.addInitScript(() => {
    window.sent = []
    window.ipc = { postMessage: message => window.sent.push(message) }
  })
  await open(page, 'https://shell.test/', shell(language, { bar: BAR, ...options }))
}
const lock = (page, mode) => page.evaluate(mode => setLocked(true, '', mode), mode)
const showList = page => page.evaluate(() => { setLocked(false, '', 'native'); openList() })
const speak = (page, language) => page.evaluate(now => setLanguage(now), texts('shell', language))
const commands = page => page.evaluate(() => window.sent.filter(message => message.startsWith('language:')))

test('languages are listed by their own names, and the current one is chosen', async ({ page }) => {
  await showShell(page, 'ru')
  await lock(page, 'password')
  const picker = page.locator('main .language select')
  await expect(picker).toHaveValue('ru')
  const names = await picker.locator('option').allTextContents()
  expect(names).toHaveLength(TAGS.length)
  expect(names).toEqual(expect.arrayContaining(['English (US)', 'Polski', 'Русский', '한국어', '简体中文', '繁體中文']))
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru')
})

test('languages are grouped by continent, under names in the current language', async ({ page }) => {
  await showShell(page, 'pl')
  await lock(page, 'password')
  const picker = page.locator('main .language select')
  const groups = () => picker.evaluate(e => [...e.children].map(c => c.matches('optgroup') ? [c.label, c.children.length] : c.value))
  const count = continent => LANGUAGES.filter(language => language[2] === continent).length
  expect(count('europe') + count('asia')).toBe(TAGS.length - 1)
  expect(await groups()).toEqual(['en-US', ['Europa', count('europe')], ['Azja', count('asia')]])
  await expect(picker.locator('optgroup[label=Azja] option[value=ja]')).toHaveText('日本語')
  await speak(page, 'ja')
  expect(await groups()).toEqual(['en-US', ['ヨーロッパ', count('europe')], ['アジア', count('asia')]])
  await expect(picker).toHaveValue('ja')
})

test('some languages go from right to left, and back', async ({ page }) => {
  await showShell(page, 'ar')
  await showList(page)
  const middle = selector => page.locator(selector).evaluate(e => { const { left, right } = e.getBoundingClientRect(); return (left + right) / 2 })
  const icons = () => page.locator('#apps button:visible').evaluateAll(all => all.map(b => b.getBoundingClientRect().left))
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  expect(await middle('#search')).toBeGreaterThan(await middle('#drawer .language'))
  // The user has put the icons in this order, and their numbers follow it.
  const order = await icons()
  expect(order).toEqual([...order].sort((a, b) => a - b))
  // The next app is on the left.
  const chosen = () => middle('.app.selected')
  await page.locator('#search').press('ArrowDown')
  const first = await chosen()
  await page.locator('#search').press('ArrowLeft')
  expect(await chosen()).toBeLessThan(first)
  // The mark behind the chosen theme is where its name is, and the arrow goes to the next one on that side.
  const themes = page.locator('#themes button')
  await themes.nth(1).click()
  const off = () => page.evaluate(() => {
    const { left } = themes.getBoundingClientRect(), mark = getComputedStyle(themes, '::before')
    const start = themes.clientWidth - parseFloat(mark.insetInlineStart) - parseFloat(mark.width) + new DOMMatrix(mark.transform).e
    return Math.abs(left + start - themes.querySelectorAll('button')[1].getBoundingClientRect().left)
  })
  await expect.poll(off).toBeLessThan(3)
  await speak(page, 'fa')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  await speak(page, 'en-US')
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  expect(await middle('#search')).toBeLessThan(await middle('#drawer .language'))
  expect(await icons()).toEqual(order)
})

test('Messenger turns around, but the messages keep their own direction', async ({ page }) => {
  await start(page, 'en-US')
  await page.evaluate(() => window.showMessages(window.row('Anna', 'Cześć!'), window.row('Ty', 'שלום!', 'Wysłano 2 min temu')))
  const place = selector => page.locator(selector).first().evaluate(e => { const { left, right } = e.getBoundingClientRect(); return (left + right) / 2 })
  expect(await place('.side')).toBeLessThan(await place('.talk'))
  expect(await place('.message:not(.mine)')).toBeLessThan(await place('.message.mine'))
  for (const tag of RIGHT_TO_LEFT) {
    await page.evaluate(detail => dispatchEvent(new CustomEvent('social-centre-language', { detail })), JSON.stringify(texts('messenger', tag)))
    expect(await place('.side')).toBeGreaterThan(await place('.talk'))
    expect(await place('.message:not(.mine)')).toBeGreaterThan(await place('.message.mine'))
    await expect(page.locator('.bubble').first()).toHaveCSS('unicode-bidi', 'plaintext')
  }
  await write(page, 'سلام')
  await expect.poll(() => sent(page)).toEqual(['سلام'])
})

test('another language on the lock screen keeps what is typed', async ({ page }) => {
  await showShell(page)
  await lock(page, 'create')
  await page.locator('#password').fill('correct horse')
  await page.locator('#repeat').fill('corr')
  await page.locator('main .language select').selectOption('de')
  expect(await commands(page)).toEqual(['language:de'])
  await speak(page, 'de')
  const { texts: german } = texts('shell', 'de')
  await expect(page.locator('#unlock')).toHaveText(german.set_password)
  await expect(page.locator('#hint')).toHaveText(german.hint_create)
  await expect(page.locator('#repeat')).toHaveAttribute('placeholder', german.repeat)
  await expect(page.locator('#password')).toHaveValue('correct horse')
  await expect(page.locator('#repeat')).toHaveValue('corr')
  await page.locator('#unlock').click()
  await expect(page.locator('#error')).toHaveText(german.different)
})

test('every state of the lock screen has its words', async ({ page }) => {
  await showShell(page, 'fr')
  const { texts: french } = texts('shell', 'fr')
  for (const [mode, hint, action] of [
    ['native', 'hint_unlock', 'unlock'], ['password', 'hint_unlock', 'unlock'], ['create', 'hint_create', 'set_password'],
    ['unavailable', 'hint_unavailable', 'try_again'], ['resetting', 'hint_resetting', 'finish'],
  ]) {
    await lock(page, mode)
    await expect(page.locator('#hint')).toHaveText(french[hint])
    await expect(page.locator('#unlock')).toHaveText(french[action])
  }
  await page.evaluate(() => setBusy())
  await speak(page, 'it')
  await expect(page.locator('#unlock')).toHaveText(texts('shell', 'it').texts.deleting)
  await expect(page.locator('#unlock')).toBeDisabled()
})

test('another language keeps the list open, the search and the counts', async ({ page }) => {
  await showShell(page)
  await showList(page)
  await page.evaluate(() => setBadge(0, '3'))
  await page.locator('#search').fill('instagram')
  await expect(page.locator('.app')).toHaveCount(1)
  await page.locator('#drawer .language select').selectOption('tr')
  expect(await commands(page)).toEqual(['language:tr'])
  await speak(page, 'tr')
  const { texts: turkish } = texts('shell', 'tr')
  await expect(page.locator('body')).toHaveClass(/listing/)
  await expect(page.locator('#search')).toHaveValue('instagram')
  // Turkish has its own small letter for "I".
  await expect(page.locator('.app .text')).toHaveText('Instagram' + turkish.on_bar)
  await expect(page.locator('.tip')).toHaveText(turkish.tip)
  await expect(page.locator('#apps button').first()).toHaveAttribute('aria-label', turkish.unread.replace('{name}', 'Messenger').replace('{count}', '3'))
  await expect(page.locator('#lock')).toHaveAttribute('title', turkish.lock + '  Ctrl+L')
  await expect(page.locator('#apps button').first().locator('.badge')).toHaveText('3')
})

test('a group is found by its name in the current language', async ({ page }) => {
  await showShell(page, 'es')
  await showList(page)
  await page.locator('#search').fill(texts('shell', 'es').texts.social.toUpperCase())
  await expect(page.locator('.app')).toHaveCount(2)
})

test('the list of languages does not close the list of apps', async ({ page }) => {
  await showShell(page)
  await showList(page)
  await page.locator('#drawer .language select').dispatchEvent('pointerdown')
  await page.evaluate(() => dispatchEvent(new Event('blur')))
  await expect(page.locator('body')).toHaveClass(/listing/)
  await page.mouse.move(300, 300)
  await page.evaluate(() => dispatchEvent(new Event('blur')))
  await expect(page.locator('body')).not.toHaveClass(/listing/)
})

/** Texts that are cut off or stick out of `box`. */
const cutOff = (page, box, selector) => page.evaluate(([box, selector]) => {
  const outer = document.querySelector(box).getBoundingClientRect()
  return [...document.querySelectorAll(selector)].filter(e => e.offsetParent).filter(e => {
    // The list scrolls, and tall letters make it longer.
    if (e.closest('#list')) e.scrollIntoView({ block: 'nearest' })
    const { left, right, top, bottom } = e.getBoundingClientRect()
    return left < outer.left || right > outer.right || top < outer.top || bottom > outer.bottom
      || top < 0 || bottom > innerHeight || e.scrollWidth > e.clientWidth + 1
  }).map(e => (e.id || e.className || e.tagName) + ` ${e.getBoundingClientRect().bottom}`)
}, [box, selector])

test('the lock screen fits into the smallest window in every language', async ({ page }) => {
  await page.setViewportSize(SMALL)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await showShell(page)
  const problems = []
  for (const tag of TAGS) {
    await speak(page, tag)
    for (const mode of ['native', 'password', 'create', 'unavailable', 'resetting']) {
      await lock(page, mode)
      // The longest message that can appear there.
      await page.evaluate(() => { error.textContent = fillIn('too_short', { count: 8 }) })
      const cut = await cutOff(page, '.card', '.card h1, .card p, .card input, .card button, .card .language')
      if (cut.length) problems.push([tag, mode, cut])
    }
  }
  expect(problems).toEqual([])
})

test('the list of apps fits into the smallest window in every language', async ({ page }) => {
  await page.setViewportSize(SMALL)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await showShell(page)
  await showList(page)
  const problems = []
  for (const tag of TAGS) {
    await speak(page, tag)
    const cut = await cutOff(page, '#drawer', '.top > *, #themes button, .tip, .group h2')
    const { width, apps } = await page.evaluate(() => ({ width: search.offsetWidth, apps: list.clientHeight }))
    if (cut.length || width < 150 || apps < 180) problems.push([tag, cut, width, apps])
  }
  expect(problems).toEqual([])
})

test('Messenger changes its words and nothing else', async ({ page }) => {
  await start(page, 'en-US')
  const { texts: english } = texts('messenger', 'en-US')
  await expect(ours(page)).toHaveAttribute('placeholder', english.write)
  await ours(page).fill('Not sent yet')
  await page.evaluate(() => {
    window.before = [...window.shadow.querySelectorAll('.message')]
    window.changed = 0
    new MutationObserver(all => { window.changed += all.length }).observe(document.querySelector('[role=main]'), { subtree: true, childList: true, attributes: true })
  })
  const now = JSON.stringify(texts('messenger', 'hi'))
  const change = detail => page.evaluate(detail => dispatchEvent(new CustomEvent('social-centre-language', { detail })), detail)
  await change(now)
  const { texts: hindi } = texts('messenger', 'hi')
  await expect(ours(page)).toHaveAttribute('placeholder', hindi.write)
  await expect(ours(page)).toHaveValue('Not sent yet')
  const named = await page.evaluate(() => [...window.shadow.querySelectorAll('*')].flatMap(e => Object.values(e.says ?? {})).filter(Boolean))
  expect(named.length).toBeGreaterThan(10)
  expect(named.filter(name => !(name in hindi))).toEqual([])
  // The same elements, so whatever plays or is scrolled goes on.
  expect(await page.evaluate(() => window.before.length && window.before.every(e => e.isConnected))).toBe(true)
  expect(await page.evaluate(() => window.changed)).toBe(0)
  // Facebook's page is still in Polish, and is still understood.
  await page.evaluate(() => window.showMessages(window.row('Anna', 'Cześć'), window.row('Ty', 'Hej', 'Wysłano 2 min temu')))
  await expect(page.locator('.message')).toHaveText(['Cześć', 'Hej'])
  await expect(page.getByText(hindi.sent, { exact: true })).toBeVisible()
  await write(page, 'नमस्ते')
  await expect.poll(() => sent(page)).toEqual(['नमस्ते'])
  // The scripts of a view keep the language it was opened with.
  await page.reload()
  await expect(ours(page)).toHaveAttribute('placeholder', hindi.write)
})

test('the cover of a page that opens speaks the language of the app', async ({ page }) => {
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (options) { return window.shadow = attach.call(this, { ...options, mode: 'open' }) }
  })
  await page.addInitScript({ content: script('loading', 'bn').replace('/*OPENED*/0', 'Date.now()') })
  await page.route('**/*', route => route.request().url().endsWith('.png')
    ? new Promise(() => {}) : route.fulfill({ contentType: 'text/html', body: '<!doctype html><img src=/slow.png>' }))
  await page.goto('https://slow.test/', { waitUntil: 'commit' })
  const { texts: bengali } = texts('loading', 'bn')
  await expect(page.locator('.text')).toHaveText(bengali.progress.replace('{percent}', '65'))
  await expect(page.locator('.track')).toHaveAttribute('aria-label', bengali.page)
})

/** The Rust tests check that every text is used; this one that every text that is asked for exists. */
test('pages ask only for texts that exist', async ({ page }) => {
  await showShell(page)
  const { texts: known } = texts('shell', 'en-US')
  const asked = await page.evaluate(() => [...document.querySelectorAll('*')]
    .flatMap(e => [e.dataset?.text, e.dataset?.label, e.dataset?.title, e.dataset?.placeholder]).filter(Boolean))
  expect(asked.length).toBeGreaterThan(10)
  expect(asked.filter(name => !(name in known))).toEqual([])
  const { texts: messenger } = texts('messenger', 'en-US')
  const code = script('messenger', 'en-US').replace(/^.*let \{ language, direction, texts \} = .*$/m, '')
  const names = [
    ...[...code.matchAll(/\b(?:title|ariaLabel|textContent|placeholder|alt): '(\w+)'/g)].map(m => m[1]),
    ...[...code.matchAll(/(?:setError|new Error)\('(\w+)'\)/g)].map(m => m[1]),
    ...[...code.matchAll(/texts\.(\w+)/g)].map(m => m[1]),
  ]
  expect(names.length).toBeGreaterThan(10)
  expect(names.filter(name => !(name in messenger))).toEqual([])
})

test('the list closes for a page, but not when the focus comes right back', async ({ page }) => {
  await showShell(page)
  await showList(page)
  await page.evaluate(() => { dispatchEvent(new Event('blur')); dispatchEvent(new Event('focus')) })
  // Longer than the list waits for the focus.
  await page.waitForTimeout(200)
  await expect(page.locator('body')).toHaveClass(/listing/)
  await page.evaluate(() => dispatchEvent(new Event('blur')))
  await expect(page.locator('body')).not.toHaveClass(/listing/)
})

test('on Windows the whole list is there before the page makes room for it', async ({ page }) => {
  await showShell(page, 'en-US', { titleless: true })
  const [before, after] = await page.evaluate(() => {
    const look = () => {
      const { visibility, opacity, transform } = getComputedStyle(document.querySelector('#drawer'))
      return [visibility, opacity, transform, sent.filter(message => message.startsWith('drawer:')).join()]
    }
    setLocked(false, '', 'native')
    const before = look()
    openList()
    return [before, look()]
  })
  expect(before[0]).toBe('hidden')
  expect(after).toEqual(['visible', '1', 'none', ''])
  await expect.poll(() => page.evaluate(() => sent.filter(message => message.startsWith('drawer:')))).toEqual(['drawer:380'])
})
