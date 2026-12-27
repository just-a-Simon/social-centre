import { expect, test } from '@playwright/test'
import { answer, script, texts } from './helpers.js'
import { start, URL } from './instagram-page.js'

const ours = page => page.locator('form textarea')
const names = page => page.locator('.chat .name')
const view = page => page.locator('.app')
const sent = page => page.evaluate(() => window.instagram.sent)
const write = async (page, text) => { await ours(page).fill(text); await ours(page).press('Enter') }

test('chats are named after accounts, pinned ones first', async ({ page }) => {
  await start(page)
  await expect(names(page)).toHaveText(['anna.k, bartek_99', 'bartek_99', 'anna.k'])
  await expect(page.locator('.chat .snippet')).toHaveText(['Też', 'Nowe', 'Ty: Hej'])
  await expect(page.locator('.chat.unread .name')).toHaveText(['bartek_99'])
  await expect(page.locator('.chat.current .name')).toHaveText('anna.k')
  await expect(page.locator('header .name')).toHaveText('anna.k')
  expect(await view(page).innerText()).not.toMatch(/Kowalska|Nowak/)
  expect(await page.locator('.chat .photo').count()).toBe(3)
})

test('a group that people have named keeps its title', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { window.thread('33', [1, 2], { is_group: true, named: true, thread_title: 'Wyjazd', is_pin: true }); document.body.append('x') })
  await expect(names(page).first()).toHaveText('Wyjazd')
})

test('people can be found by their real names too', async ({ page }) => {
  await start(page)
  await page.locator('.search').fill('nowak')
  await expect(names(page)).toHaveText(['anna.k, bartek_99', 'bartek_99'])
})

test('only someone who is there right now has a dot', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { window.setPresence(1, 0); window.setPresence(2, 2); document.body.append('x') })
  await expect(page.locator('.chat .online')).toHaveText(['anna.k, bartek_99', 'bartek_99'])
})

test('a chat marked as unread is unread', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { window.thread('11', [1], { marked_as_unread: true }); document.body.append('x') })
  await expect(page.locator('.chat.unread')).toHaveCount(2)
})

test('messages come in order, with what became of the last one', async ({ page }) => {
  await start(page)
  await expect(page.locator('.message')).toHaveText(['Cześć', 'Hej'])
  await expect(page.locator('.message.mine')).toHaveText('Hej')
  await expect(page.locator('.state')).toHaveText('Wysłano')
  await page.evaluate(() => { window.receipt('11', 'fb1', 0); document.body.append('x') })
  await expect(page.locator('.state')).toHaveText('Odczytano')
})

test('in a group, others are named by their accounts', async ({ page }) => {
  await start(page, { url: 'https://www.instagram.com/direct/t/33/' })
  await expect(page.locator('.author')).toHaveText(['anna.k', 'bartek_99'])
})

test('photos, films, sound and shared posts', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const put = (id, record) => window.eval('put')(id, record), refs = window.eval('refs'), ref = window.eval('ref')
    put('photo', { preview_cdn_url: '/photo.png' }); put('film', { attachment_cdn_url: '/film.mp4', preview_cdn_url: '/film.png' }); put('voice', { attachment_cdn_url: '/voice.mp4' })
    put('picture', { url: '/post.png' }); put('card', { header_title_text: 'celina', title_text: 'Opis', preview_image: ref('picture') })
    window.message('p1', 1, 2.5, { type: 'ImageContent', attachments: refs(['photo']) })
    window.message('p2', 1, 2.4, { type: 'VideosContent', videos: refs(['film']) })
    window.message('p3', 1, 2.3, { type: 'AudiosContent', audio_attachments: refs(['voice']) })
    window.message('p4', 1, 2.2, { type: 'XMAContent', xma: ref('card'), xma_text_body: 'Zobacz' })
    window.message('p5', 1, 2.1, { type: 'RavenContent' }, { igd_snippet: 'Zdjęcie na raz' })
    put('part', { plaintext: 'Polubiono' }); put('part2', { plaintext: 'anna.k zmienia nazwę' })
    window.message('p6', 1, 2.05, { type: 'AdminText', is_reaction_action_log: true, text_fragments: refs(['part']) })
    window.message('p7', 1, 2, { type: 'AdminText', text_fragments: refs(['part2']) })
    window.showMessages('11', ['p7', 'p6', 'p5', 'p4', 'p3', 'p2', 'p1', 'a2', 'a1'])
  })
  await expect(page.locator('img.media')).toHaveAttribute('src', '/photo.png')
  await expect(page.locator('video.media')).toHaveAttribute('src', '/film.mp4')
  await expect(page.locator('audio')).toHaveAttribute('src', '/voice.mp4')
  await expect(page.locator('.share')).toHaveText('celinaOpis')
  await expect(page.getByText('Zobacz')).toBeVisible()
  await expect(page.locator('.other')).toHaveText('Zdjęcie na raz')
  await expect(page.getByText('anna.k zmienia nazwę')).toBeVisible()
  await expect(page.getByText('Polubiono')).toHaveCount(0)

  await page.locator('.share').click()
  expect(await page.evaluate(() => window.instagram.shared)).toEqual(['p4'])
  await expect(view(page)).toBeHidden()
  await page.locator('.back').click()
  await expect(view(page)).toBeVisible()
})

test('a click opens the chat on the page, and a message goes there', async ({ page }) => {
  await start(page)
  await names(page).nth(1).click()
  await expect(page.locator('header .name')).toHaveText('bartek_99')
  await expect(page.locator('.message')).toHaveText('Nowe')
  expect(await page.evaluate(() => window.instagram.opened)).toEqual(['22'])
  await write(page, 'Do Bartka')
  await expect.poll(() => sent(page)).toEqual([['/direct/t/22/', 'Do Bartka', 0]])
})

test('a click that the page forgets is repeated', async ({ page }) => {
  await start(page)
  await expect(names(page)).toHaveCount(3)
  await page.evaluate(() => {
    const row = document.querySelectorAll('#rows [role=button]')[1], click = row.onclick
    window.forgotten = 0
    row.onclick = () => { window.forgotten++; row.onclick = click }
  })
  await names(page).nth(1).click()
  await expect(page.locator('.message')).toHaveText('Nowe')
  expect(await page.evaluate(() => [window.forgotten, window.instagram.opened])).toEqual([1, ['22']])
})

test('of two chats chosen quickly, the last one opens', async ({ page }) => {
  await start(page)
  await expect(names(page)).toHaveCount(3)
  await page.evaluate(() => { for (const row of document.querySelectorAll('#rows [role=button]')) { const click = row.onclick; row.onclick = () => { row.onclick = click } } })
  await names(page).nth(1).click()
  await names(page).nth(0).click()
  await expect(page.locator('.message')).toHaveText([/W grupie/, /Też/])
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.instagram.opened)).toEqual(['33'])
})

test('a chat that the page has no row for never costs a draft', async ({ page }) => {
  await start(page)
  await expect(names(page)).toHaveCount(3)
  await page.evaluate(() => { document.querySelector('#rows').replaceChildren(); window.same = true })
  await ours(page).fill('Szkic')
  await names(page).nth(1).click()
  await page.waitForTimeout(2500)
  expect(await page.evaluate(() => window.same)).toBe(true)
  await names(page).nth(2).click()
  await expect(ours(page)).toHaveValue('Szkic')
  await ours(page).fill('')
  const [request] = await Promise.all([page.waitForRequest('**/direct/t/22/'), names(page).nth(1).click()])
  expect(request.isNavigationRequest()).toBe(true)
})

test('what plays stops when the view gives way to the page', async ({ page }) => {
  await start(page)
  await page.evaluate(() => {
    const put = window.eval('put'), refs = window.eval('refs')
    put('voice', { attachment_cdn_url: '/voice.mp4' })
    window.message('p1', 1, 2, { type: 'AudiosContent', audio_attachments: refs(['voice']) })
    window.showMessages('11', ['p1', 'a2', 'a1'])
    window.paused = 0
    HTMLMediaElement.prototype.pause = () => { window.paused++ }
  })
  await expect(page.locator('audio')).toHaveCount(1)
  expect(await page.evaluate(() => window.paused)).toBe(0)
  await page.evaluate(() => history.pushState(null, '', '/reels/'))
  await expect.poll(() => page.evaluate(() => window.paused)).toBeGreaterThan(0)
})

test('a message written while the page still opens the chat waits for it', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { window.instagram.delay = 1200 })
  await names(page).nth(1).click()
  await write(page, 'Do Bartka')
  await page.waitForTimeout(500)
  expect(await sent(page)).toEqual([])
  await expect.poll(() => sent(page)).toEqual([['/direct/t/22/', 'Do Bartka', 0]])
})

for (const [name, change] of [
  ['belongs to another chat', () => window.eval('react')(document.querySelector('[role=textbox]'), { threadKey: '22' }, {})],
  ['does not say whose it is', () => window.eval('react')(document.querySelector('[role=textbox]'), {})],
  ['stands under another name', () => { document.querySelector('[data-pagelet^=IGDInboxHeader]').innerHTML = '<a href="/celina/">x</a>' }],
  ['already holds a file', () => { document.querySelector('#staged').innerHTML = '<img src="data:,">' }],
]) test(`nothing is sent when the box of the page ${name}`, async ({ page }) => {
  await start(page)
  await page.evaluate(change)
  await write(page, 'Tajne')
  await expect(page.locator('.error')).toHaveText(texts('instagram', 'pl').texts.not_ready, { timeout: 12000 })
  expect(await sent(page)).toEqual([])
  await expect(ours(page)).toHaveValue('Tajne')
})

test('where nobody may write, the page says why', async ({ page }) => {
  await start(page)
  await expect(ours(page)).toBeVisible()
  await page.evaluate(() => { document.querySelector('[data-pagelet^=IGDComposer]').innerHTML = '<div>Nie możesz tu pisać.</div><div>Więcej</div>' })
  await expect(page.locator('.dock')).toHaveText('Nie możesz tu pisać.', { useInnerText: true })
  await expect(ours(page)).toBeHidden()
})

test('photos go with the text, but not files that the page would not show', async ({ page }) => {
  await start(page)
  await page.locator('form input[type=file]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await write(page, 'Patrz')
  await expect.poll(() => sent(page)).toEqual([['/direct/t/11/', 'Patrz', 1]])
  await expect(ours(page)).toBeEnabled()
  await page.locator('form input[type=file]').setInputFiles({ name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') })
  await write(page, 'I to')
  await expect(page.locator('.error')).toHaveText(texts('instagram', 'pl').texts.file_refused)
  expect(texts('instagram', 'pl').texts.file_refused).toContain('Instagram')
  expect(await sent(page)).toHaveLength(1)
})

test('a sent message is not shown twice when the page gives it another number', async ({ page }) => {
  await start(page)
  await write(page, 'Nowa')
  await expect.poll(() => sent(page)).toHaveLength(1)
  await page.evaluate(() => { window.message('new', 100, 0, { text_body: 'Nowa' }, { client__send_status: 'OPTIMISTIC' }); window.showMessages('11', ['new', 'a2', 'a1']) })
  await expect(page.locator('[data-outgoing]')).toHaveCount(0)
  await expect(page.locator('.state')).toHaveText('Wysyłanie…')
  await page.evaluate(() => { window.message('mid', 100, 0, { text_body: 'Nowa' }); window.showMessages('11', ['mid', 'a2', 'a1']) })
  await expect(page.locator('.state')).toHaveText('Wysłano')
  await expect(page.locator('.message')).toHaveText(['Cześć', 'Hej', 'Nowa'])
  await page.evaluate(() => { window.message('mid', 100, 0, { text_body: 'Nowa' }, { client__send_status: 'ERROR' }); document.body.append('x') })
  await expect(page.locator('.state.failed')).toBeVisible()
})

for (const [name, options, path] of [
  ['the rest of Instagram', {}, '/reels/'],
  ['requests from strangers', {}, '/direct/requests/'],
  ['someone who is signed out', { signedIn: false }, null],
]) test(`${name} is not covered`, async ({ page }) => {
  await start(page, options)
  if (path) await page.evaluate(path => history.pushState(null, '', path), path)
  await expect(view(page)).toBeHidden()
  await expect(page.locator('.back')).toBeHidden()
  expect(await page.evaluate(() => document.documentElement.style.scrollbarWidth)).toBe('')
})

test('a chat among the requests is not covered', async ({ page }) => {
  await start(page)
  await page.evaluate(() => { window.thread('44', [3], { system_folder: 'PENDING' }); history.pushState(null, '', '/direct/t/44/') })
  await expect(view(page)).toBeHidden()
})

test('a page that cannot be read is given back', async ({ page }) => {
  await page.clock.install()
  await start(page, { html: '<div role=navigation></div><div role=main>Instagram</div>' })
  await expect(view(page)).toBeVisible()
  await page.clock.runFor(13000)
  await expect(view(page)).toBeHidden()
  await expect(page.locator('.back')).toBeHidden()
})

test('the original page can be shown, and ours is back after a visit elsewhere', async ({ page }) => {
  await start(page)
  await page.getByTitle(texts('instagram', 'pl').texts.original_plain).click()
  await expect(view(page)).toBeHidden()
  await expect(page.locator('.back')).toBeVisible()
  await page.evaluate(() => history.pushState(null, '', '/reels/'))
  await expect(page.locator('.back')).toBeHidden()
  await page.evaluate(() => history.pushState(null, '', '/direct/inbox/'))
  await expect(view(page)).toBeVisible()
  await page.evaluate(() => { document.querySelector('a[href="/"]').onclick = e => { e.preventDefault(); history.pushState(null, '', '/') } })
  await page.getByTitle('Otwórz Instagram').click()
  await expect(view(page)).toBeHidden()
})

test('a draft keeps the page awake, even one in another chat', async ({ page }) => {
  await start(page)
  await expect(names(page)).toHaveCount(3)
  expect(await answer(page, 'may-sleep')).toBe('')
  await ours(page).fill('Szkic')
  expect(await answer(page, 'may-sleep')).toBe('text')
  await names(page).nth(1).click()
  await expect(ours(page)).toHaveValue('')
  expect(await answer(page, 'may-sleep')).toBe('text')
  await names(page).nth(2).click()
  await expect(ours(page)).toHaveValue('Szkic')
  await ours(page).fill('')
  await expect.poll(() => answer(page, 'may-sleep')).toBe('')
})

test('it asks only for texts that exist', () => {
  const { texts: known } = texts('instagram', 'en-US')
  const code = script('instagram', 'en-US').replace(/^.*let \{ language, direction, texts \} = .*$/m, '')
  const asked = [...code.matchAll(/texts\.(\w+)|\b(?:asks|original): '(\w+)'|new Error\('(\w+)'\)/g)].map(m => m[1] ?? m[2] ?? m[3])
  expect(asked).toEqual(expect.arrayContaining(['asks_plain', 'original_plain']))
  expect(asked.filter(name => !(name in known))).toEqual([])
  expect(JSON.stringify(known)).not.toMatch(/Messenger|\{name\}/)
  expect(URL).toContain('/direct/t/')
})
