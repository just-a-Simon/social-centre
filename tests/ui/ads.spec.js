import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { answer, open, script } from './helpers.js'

const hosts = readFileSync(new URL('../../src/ads/hosts.txt', import.meta.url), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#') && !line.includes('/'))

/** Shows `html` with the script that runs before every page. */
const visit = async (page, url, html, { partners = false } = {}) => {
  await page.addInitScript({ content: script('hide-ads').replace('/*HOSTS*/[]', JSON.stringify(hosts)).replace('/*PARTNERS*/false', partners) })
  await open(page, url, html)
}
/** Adds to the page what comes with scrolling. */
const load = (page, where, html) => page.evaluate(([where, html]) => document.querySelector(where).insertAdjacentHTML('beforeend', html), [where, html])
/** Elements named "ad…" have to go, and all others named by an id have to stay. */
const check = async (page, ids) => {
  for (const id of ids.filter(id => id.startsWith('ad'))) await expect(page.locator(`#${id}`), id).toBeHidden()
  // Labels that come later are looked for as well, so a mistake may take a while.
  await page.waitForTimeout(1800)
  for (const id of ids) await expect(page.locator(`#${id}`), id).toBeVisible({ visible: !id.startsWith('ad') })
}
const idsIn = html => [...html.matchAll(/ id=([\w-]+)/g)].map(([, id]) => id)

const link = (href, text) => `<a href="${href}">${text}</a>`
const picture = '<svg width=40 height=40><rect width=40 height=40 /></svg>'

const facebook = (id, date, { text = 'Tekst wpisu', number = true, more = '' } = {}) => `<div ${number ? 'aria-posinset=1' : ''} id=${id}><div role=article>
  ${link('/profil', picture)}<h4>${link('/profil', 'Strona')}</h4>${date}<div data-ad-preview=message data-ad-rendering-role=story_message>${text}</div>${more}</div></div>`
const instagram = (id, top, text = 'Podpis') => `<article id=${id}><header>${link('/osoba/', picture)}${link('/osoba/', 'osoba')}${top}</header>${picture}<ul><li><span>${text}</span></li></ul></article>`
const x = (id, { date = '', label = '', text = 'Tekst wpisu', more = '', open = false }) => `<div data-testid=cellInnerDiv id=${id}><article data-testid=tweet tabindex=${open ? -1 : 0}>
  <div data-testid=User-Name>${link('/osoba', 'Osoba')}${date && link('/osoba/status/1', `<time>${date}</time>`)}</div>${label && `<div><span>${label}</span></div>`}
  <div data-testid=tweetText><span>${text}</span></div>${more}</article></div>`
const linkedin = (id, top, text = 'Tekst wpisu') => `<div data-id="urn:li:activity:1" id=${id}><div><span>Firma</span><span>12 345 obserwujących</span><span>${top}</span></div>
  <div class=update-components-text><span>${text}</span></div></div>`
const tiktok = (id, tag, text = 'Opis filmu') => `<article data-e2e=recommend-list-item-container id=${id}><video></video><div data-e2e=video-desc><span>${text}</span></div><div><span>${tag}</span></div></article>`

for (const [name, url, list, html] of [
  ['Facebook', 'https://www.facebook.com/', '<div role=main><div id=list></div></div>', [
    facebook('ad-word', link('?__cft__[0]=x', 'Sponsorowane')),
    facebook('ad-english', link('?__cft__[0]=x', 'Ad')),
    facebook('ad-info', link('/ads/about/?entry=x', '<span>Gesponsert</span>')),
    facebook('ad-named', link('?__cft__[0]=x', '<span aria-labelledby=pool-1></span>')),
    facebook('ad-drawn', link('?__cft__[0]=x', '<svg width=80 height=16><use href="#svg-1" /></svg>')),
    facebook('ad-letters', link('?__cft__[0]=x', `<span style="display:inline-flex;position:relative;overflow:hidden;height:20px">
      <b style="order:2">pon</b><b style="order:1">S</b><b style="order:4">d</b><b style="order:3">sore</b><b style="position:absolute;top:3em">xyz</b></span>`)),
    facebook('ad-without-number', link('?__cft__[0]=x', 'Sponsored'), { number: false }),
    facebook('date', link('?__cft__[0]=x', '3 godz.')),
    facebook('date-drawn', link('?__cft__[0]=x', '<svg width=80 height=16><use href="#svg-date" /></svg>')),
    facebook('text', link('/profil/posts/1', '2 d'), { text: 'Sponsorowane' }),
    facebook('text-with-link', link('/profil/posts/1', '2 d'), { text: `<a href="?x">Sponsorowane</a> ${link('https://www.facebook.com/ads/about', 'Sponsored')}` }),
    facebook('planted', `${link('?__cft__[0]=x', '3 godz.')}<span style="display:none">Sponsorowane</span>`),
    facebook('planted-in-date', link('?__cft__[0]=x', '3 godz.<span style="display:none">Sponsorowane</span>')),
    facebook('comment', link('?__cft__[0]=x', '3 godz.'), { more: '<div role=article><a href="#">Sponsorowane</a></div>' }),
    facebook('partner', link('?__cft__[0]=x', 'Płatne partnerstwo')),
    `<div aria-posinset=9 id=page-named-so><h4>${link('/sponsored', 'Sponsored')}</h4>${link('/sponsored/posts/1', '1 d')}</div>`,
  ]],
  ['Instagram', 'https://www.instagram.com/', '<main><div id=list></div></main>', [
    instagram('ad-word', '<span>Sponsorowane</span>'),
    instagram('ad-arabic', '<span>مُموَّل</span>'),
    instagram('ad-japanese', '<div><span>広告</span></div>'),
    instagram('dated', '<time datetime=2026-12-25>2 d</time>'),
    instagram('caption', '<time datetime=2026-12-25>2 d</time>', 'Sponsored'),
    instagram('partner', '<time datetime=2026-12-25>2 d</time><span>Płatna współpraca</span>'),
    instagram('undated', '<span>Kraków</span>'),
  ]],
  ['Threads', 'https://www.threads.com/', '<div id=list></div>', [
    '<div data-pressable-container=true id=ad-word><a href="/@firma">firma</a><span>Sponsored</span><p>Kup</p></div>',
    '<div data-pressable-container=true id=dated><a href="/@osoba">osoba</a><time>2 h</time><p>Sponsored</p></div>',
  ]],
  ['X', 'https://x.com/home', '<main><div id=list></div></main>', [
    x('ad-word', { label: 'Reklama' }),
    x('ad-pixel', { more: '<div data-testid=top-impression-pixel></div>' }),
    x('ad-with-quote', { label: 'Ad', more: '<div role=link><div data-testid=User-Name>Ktoś<time>1 g.</time></div></div>' }),
    x('dated', { date: '3 g.' }),
    x('text', { date: '3 g.', text: 'Ad' }),
    // This one is also there around ordinary videos.
    x('video', { date: '3 g.', more: '<div data-testid=placementTracking><div>film</div></div>' }),
    x('pixel-with-date', { date: '3 g.', more: '<div data-testid=top-impression-pixel></div>' }),
    x('opened', { label: 'Ad', open: true }),
    '<div data-testid=cellInnerDiv id=who-to-follow><span>Promoted</span></div>',
  ]],
  ['LinkedIn', 'https://www.linkedin.com/feed/', '<main><div id=list></div></main>', [
    linkedin('ad-word', 'Promowane'),
    linkedin('ad-by', 'Promoted by Acme'),
    '<div data-id="urn:li:sponsoredContentV2:1" id=ad-address>Oferta</div>',
    linkedin('dated', '2 dni • Edytowano •'),
    linkedin('got-promoted', '3d •', 'Promoted'),
    // The class of the text has changed.
    '<div data-id="urn:li:activity:2" id=got-promoted-too><span>Osoba</span><span>1 tyg. •</span><p>Promoted</p></div>',
  ]],
  ['TikTok', 'https://www.tiktok.com/', '<div id=list></div>', [
    tiktok('ad-word', 'Sponsorowane'),
    tiktok('plain', 'Zobacz więcej'),
    tiktok('text', '', 'Sponsored'),
    '<article data-e2e=recommend-list-item-container id=unknown-page><p>Ad</p></article>',
  ]],
  ['Pinterest', 'https://www.pinterest.com/', '<div id=list></div>', [
    '<div data-grid-item=true id=ad-word><a href="/pin/1/">Buty</a><div>Promowane przez</div><div>Sklep</div></div>',
    '<div data-grid-item=true id=titled><a href="/pin/2/"><div>Sponsored</div></a><div>Osoba</div></div>',
  ]],
  ['Reddit', 'https://www.reddit.com/', '<div id=list></div>', [
    '<shreddit-ad-post id=ad-post>Kup</shreddit-ad-post>', '<shreddit-comments-page-ad id=ad-comments>Kup</shreddit-comments-page-ad>',
    '<article id=post><shreddit-post>Promoted</shreddit-post></article>',
  ]],
  ['old Reddit', 'https://old.reddit.com/', '<div id=list></div>', [
    '<div class="thing promotedlink" id=ad-link>Kup</div>', '<div class="thing link" id=link>Promoted</div>',
  ]],
  ['YouTube', 'https://www.youtube.com/', '<div id=list></div>', [
    '<ytd-rich-item-renderer id=ad-item><div id=content><ytd-ad-slot-renderer>Kup</ytd-ad-slot-renderer></div></ytd-rich-item-renderer>',
    '<ytd-rich-item-renderer id=video><div>Film: Sponsored</div></ytd-rich-item-renderer>',
    '<div class=html5-video-player id=player>Film<button class=ytp-skip-ad-button id=skip>Pomiń</button></div>',
    '<ytd-reel-video-renderer id=short><ytd-ad-slot-renderer id=short-content>Film</ytd-ad-slot-renderer></ytd-reel-video-renderer>',
  ]],
]) {
  test(`${name}: only sponsored posts disappear`, async ({ page }) => {
    const pool = `<div hidden><span id=pool-1>Sponsored</span></div><svg width=0 height=0><defs><text id=svg-3>Sponsored</text>
      <g id=svg-2><use xlink:href="#svg-3" /></g><g id=svg-1><use xlink:href="#svg-2" /></g><text id=svg-date>5 godz.</text></defs></svg>`
    const ids = html.flatMap(post => idsIn(post)).filter(id => !['content'].includes(id))
    // There from the start.
    await visit(page, url, list.replace('id=list>', `id=list>${html.join('')}`) + pool)
    await check(page, ids)
    // Loaded with scrolling, all together and one after another.
    await page.evaluate(() => document.querySelector('#list').replaceChildren())
    for (const post of html) await load(page, '#list', post)
    await check(page, ids)
  })
}

test('a sponsored post never flashes while scrolling', async ({ page }) => {
  await visit(page, 'https://x.com/home', '<div id=list></div>')
  await page.waitForTimeout(300)
  const seen = await page.evaluate(async html => {
    document.querySelector('#list').insertAdjacentHTML('beforeend', html)
    // What the first picture after the change shows.
    await new Promise(done => requestAnimationFrame(() => setTimeout(done)))
    return document.querySelector('#ad').getClientRects().length
  }, x('ad', { label: 'Ad' }))
  expect(seen).toBe(0)
})

test('an element that is used again for an ordinary post comes back', async ({ page }) => {
  await visit(page, 'https://x.com/home', `<div id=list>${x('cell', { label: 'Ad' })}</div>`)
  await expect(page.locator('#cell')).toBeHidden()
  await page.evaluate(html => {
    const parsed = new DOMParser().parseFromString(html, 'text/html')
    document.querySelector('#cell').replaceChildren(...parsed.querySelector('#other').childNodes)
  }, x('other', { date: '3 g.' }))
  await expect(page.locator('#cell')).toBeVisible()
})

test('an advert stays hidden while the page takes its label away for a moment', async ({ page }) => {
  await visit(page, 'https://x.com/home', `<div id=list>${x('ad', { more: '<i data-testid=top-impression-pixel></i>' })}</div>`)
  await expect(page.locator('#ad')).toBeHidden()
  await page.evaluate(() => document.querySelector('i').remove())
  await page.waitForTimeout(400)
  await expect(page.locator('#ad')).toBeHidden()
})

test('a label that comes later is noticed', async ({ page }) => {
  await visit(page, 'https://www.facebook.com/', `<div id=list>${facebook('ad', link('?x', '<span aria-labelledby=late></span>'))}</div>`)
  await page.waitForTimeout(500)
  await expect(page.locator('#ad')).toBeVisible()
  await load(page, 'body', '<div hidden><span id=late>Sponsored</span></div>')
  await expect(page.locator('#ad')).toBeHidden()
})

test('adverts next to the page on Facebook disappear, contacts stay', async ({ page }) => {
  await visit(page, 'https://www.facebook.com/', `<div role=complementary id=rail>
    <div id=ad><div><h3>Sponsorowane</h3></div><div>${link('https://l.facebook.com/l.php?u=x', 'Buty')}</div></div>
    <div id=contacts><h3>Kontakty</h3><ul><li>${link('/messages/t/1', 'Osoba')}</li></ul></div></div>
    <div role=complementary id=other><h3>Sponsored</h3><ul><li>Osoba</li></ul></div>`)
  await check(page, ['ad', 'contacts', 'rail', 'other'])
})

test('chats and windows are left alone', async ({ page }) => {
  const post = id => facebook(id, link('?x', 'Sponsorowane'))
  await visit(page, 'https://www.facebook.com/', `<div role=dialog>${post('window')}</div><div role=grid>${post('messages')}</div>
    ${facebook('draft', link('?x', 'Sponsored'), { more: '<div contenteditable>Mój komentarz</div>' })}
    ${facebook('password', link('?x', 'Sponsored'), { more: '<input type=password>' })}`)
  await check(page, ['window', 'messages', 'draft', 'password'])
  const chat = await page.context().newPage()
  await visit(chat, 'https://www.facebook.com/messages/t/1', post('chat'))
  await check(chat, ['chat'])
})

const site = 'https://portal.example/'
const frame = (id, attributes) => `<iframe id=${id} width=300 height=250 ${attributes}></iframe>`

test('places for adverts disappear on any site, together with their label', async ({ page }) => {
  const html = `<main id=page><p id=article>Artykuł</p>
    <div id=ad-box><span>REKLAMA</span><div><ins class=adsbygoogle style="display:block;height:90px"></ins></div></div>
    <div id=ad-gpt-box><div id="div-gpt-ad-1" style="height:250px"></div></div>
    <div id=ad-frame-box>${frame('ad-network', 'src="https://ads.doubleclick.net/x"')}</div>
    <div class="ad-slot top">${frame('ad-sized', 'src="https://cdn.unknown.example/x"')}</div>
    <div id=mixed>${frame('ad-in-text', 'src="https://x.criteo.com/"')}<p id=paragraph>Dalszy ciąg</p></div></main>`
  await visit(page, site, html)
  await check(page, ['page', 'article', 'ad-box', 'div-gpt-ad-1', 'ad-gpt-box', 'ad-frame-box', 'ad-network', 'ad-sized', 'mixed', 'ad-in-text', 'paragraph']
    .filter(id => id !== 'div-gpt-ad-1'))
  await expect(page.locator('#div-gpt-ad-1')).toBeHidden()
  await load(page, 'main', `<div id=ad-late><b>Reklama</b>${frame('ad-late-frame', 'src="https://cas.criteo.com/"')}</div>`)
  await check(page, ['ad-late', 'page'])
})

test('a box comes back when the page puts something into it', async ({ page }) => {
  await visit(page, site, '<div id=box><ins class=adsbygoogle></ins>&nbsp;<i>Reklama</i></div>')
  await expect(page.locator('#box')).toBeHidden()
  await load(page, '#box', '<a href="/tekst">Ważne</a>')
  await expect(page.locator('#box')).toBeVisible()
})

test('frames that only look like adverts stay', async ({ page }) => {
  const other = 'src="https://cdn.unknown.example/x"'
  await visit(page, site, `
    ${frame('only-size', other)}
    <div class=ad-slot><iframe id=only-name ${other} width=500 height=400></iframe></div>
    <div class="header shadow download-badge">${frame('similar-words', other)}</div>
    <div class=ads>${frame('captcha', 'src="https://www.google.com/recaptcha/api2/bframe"')}</div>
    <div class=ads>${frame('challenge', 'src="https://challenges.cloudflare.com/x"')}</div>
    <div class=ads>${frame('player', 'src="https://player.example/x" allowfullscreen')}</div>
    <div class=ads>${frame('own', 'src="/ramka"')}</div>
    <div role=dialog class=ads>${frame('consent', other)}</div>
    <div id=cookies class=banner><p>Reklama</p><button id=agree>Zgadzam się</button></div>
    <form id=sign-in class=ad-form><input type=password id=password><ins class=adsbygoogle></ins></form>
    <article id=post><p>Sponsorowane</p></article>`)
  await check(page, ['only-size', 'only-name', 'similar-words', 'captcha', 'challenge', 'player', 'own', 'consent', 'cookies', 'agree', 'sign-in', 'password', 'post'])
})

test('a site may show frames from its own domain', async ({ page }) => {
  await visit(page, 'https://www.pinterest.com/', frame('own', 'src="https://ads.pinterest.com/x"') + frame('ad-other', 'src="https://ads.tiktok.com/x"'))
  await check(page, ['own', 'ad-other'])
})

test('a hidden advert makes no sound', async ({ page }) => {
  await visit(page, 'https://www.tiktok.com/', '<div id=list></div>')
  await page.evaluate(() => {
    window.paused = 0
    HTMLMediaElement.prototype.pause = function () { window.paused++ }
  })
  await load(page, '#list', tiktok('ad', 'Sponsored'))
  await expect(page.locator('#ad')).toBeHidden()
  expect(await page.evaluate(() => window.paused)).toBe(1)
  await page.evaluate(() => document.querySelector('video').dispatchEvent(new Event('play')))
  expect(await page.evaluate(() => window.paused)).toBe(2)
})

test('the other scripts see the page as before', async ({ page }) => {
  await visit(page, 'https://www.reddit.com/', `<shreddit-ad-post>Kup</shreddit-ad-post><button>Log In</button>`)
  expect(await answer(page, 'signed-out')).toBe(true)
  expect(await answer(page, 'may-sleep')).toBe('')
})

test('a page that replaces all styles does not bring adverts back', async ({ page }) => {
  await visit(page, 'https://www.reddit.com/', '<shreddit-ad-post id=ad>Kup</shreddit-ad-post><p id=text>Tekst</p>')
  await page.evaluate(() => { document.adoptedStyleSheets = [new CSSStyleSheet()]; document.querySelector('#text').textContent = 'Nowy' })
  await expect(page.locator('#ad')).toBeHidden()
})

test('a long page stays fast', async ({ page }) => {
  await visit(page, 'https://www.facebook.com/', '<div id=list></div>')
  const post = facebook('post', link('?x', '3 godz.'), { more: '<div><span>słowo</span></div>'.repeat(300) }).replace(' id=post', '')
  const longest = await page.evaluate(async post => {
    let longest = 0
    const request = window.requestAnimationFrame
    window.requestAnimationFrame = run => request(time => {
      const start = performance.now()
      run(time)
      longest = Math.max(longest, performance.now() - start)
    })
    for (let round = 0; round < 40; round++) {
      document.querySelector('#list').insertAdjacentHTML('beforeend', post.repeat(5))
      await new Promise(done => setTimeout(done, 50))
    }
    return longest
  }, post)
  // One check of 200 posts with 120 000 elements. In practice a few milliseconds; the rest is for slow machines.
  expect(longest).toBeLessThan(100)
})

test.describe('posts that people were paid for', () => {
  const PAGES = [
    ['https://www.facebook.com/', '<div role=main><div id=list></div></div>', [
      facebook('ad-paid', `${link('?__cft__[0]=x', '3 godz.')}<span>Płatne partnerstwo z marką</span>`), facebook('text', link('?__cft__[0]=x', '3 godz.'), { text: 'Płatne partnerstwo to temat wpisu' })]],
    ['https://www.instagram.com/', '<main><div id=list></div></main>', [
      instagram('ad-paid', '<time datetime=2026-12-25>2 d</time><span>Płatna współpraca z marką</span>'), instagram('plain', '<time datetime=2026-12-25>2 d</time>')]],
    ['https://x.com/home', '<main><div id=list></div></main>', [
      x('ad-paid', { date: '3 g.', label: 'Paid partnership' }), x('text', { date: '3 g.', text: 'Paid partnership is what I write about' })]],
  ]
  for (const [url, list, posts] of PAGES) test(`go if the user wants it: ${new URL(url).hostname}`, async ({ page }) => {
    await visit(page, url, list, { partners: true })
    for (const post of posts) await load(page, '#list', post)
    await check(page, posts.flatMap(idsIn))
  })
})

test.describe('adverts between films on TikTok', () => {
  const film = (id, tag = '') => `<article data-e2e=recommend-list-item-container id=${id} style="height:100vh;scroll-snap-align:start"><video></video><div data-e2e=video-desc><span>Opis ${id}</span></div><div><span class=tag>${tag}</span></div></article>`
  const column = films => `<style>body { margin: 0 }</style><div id=column style="height:100vh;overflow-y:auto;scroll-snap-type:y mandatory">${films.join('')}</div>`
  const watched = page => page.evaluate(() => document.elementsFromPoint(innerWidth / 2, innerHeight / 2).find(e => e.matches('article'))?.id)

  test('nobody ever gets to one that is further down', async ({ page }) => {
    await visit(page, 'https://www.tiktok.com/foryou', column([film('one'), film('ad', 'Sponsorowane'), film('two')]))
    await expect(page.locator('#ad')).toBeHidden()
    expect(await watched(page)).toBe('one')
    await page.evaluate(() => { document.querySelector('#column').scrollTop += innerHeight })
    await expect.poll(() => watched(page)).toBe('two')
  })

  test('one that turns out to be an advert gives way to the next film, silently', async ({ page }) => {
    await visit(page, 'https://www.tiktok.com/foryou', column([film('one'), film('two'), film('three'), film('four')]))
    await page.evaluate(() => { document.querySelector('#column').scrollTop = innerHeight })
    await expect.poll(() => watched(page)).toBe('two')
    // The page learns of it only now, and the next one is an advert as well.
    await page.evaluate(() => { for (const id of ['two', 'three']) document.querySelector(`#${id} .tag`).textContent = 'Ad' })
    await expect.poll(() => watched(page)).toBe('four')
    expect(await page.locator('#two video').evaluate(video => [video.muted, video.paused])).toEqual([true, true])
  })

  test('after the last film the page is asked to go on', async ({ page }) => {
    await visit(page, 'https://www.tiktok.com/foryou', column([film('one'), film('two')]))
    await page.evaluate(() => {
      window.keys = []
      addEventListener('keydown', e => keys.push(e.key))
      document.querySelector('#column').scrollTop = innerHeight
    })
    await expect.poll(() => watched(page)).toBe('two')
    await page.evaluate(() => { document.querySelector('#two .tag').textContent = 'Ad' })
    await expect.poll(() => page.evaluate(() => window.keys)).toEqual(['ArrowDown'])
  })
})

test('an advert inside a stream on Twitch is neither seen nor heard, and the stream comes back as it was', async ({ page }) => {
  await visit(page, 'https://www.twitch.tv/kanal', '<div class=video-player><video></video><div id=over></div></div>')
  const look = () => page.locator('video').evaluate(video => [video.muted, getComputedStyle(video).opacity])
  expect(await look()).toEqual([false, '1'])
  await load(page, '#over', '<span data-a-target=video-ad-label>Ad 1 of 2</span>')
  await expect.poll(look).toEqual([true, '0'])
  await page.evaluate(() => document.querySelector('#over').replaceChildren())
  await expect.poll(look).toEqual([false, '1'])
})

test('what the services say of themselves: LinkedIn, Reddit and trends on X', async ({ page, context }) => {
  const scope = keys => `data-view-tracking-scope='[{"breadcrumb":{"transporterKeys":["${keys}"]}}]'`
  await visit(page, 'https://www.linkedin.com/feed/', `<main><div role=listitem id=ad ${scope('sponsored')}>Oferta</div><div role=listitem id=post ${scope('feed')}>Wpis sponsored</div></main>`)
  await check(page, ['ad', 'post'])
  const reddit = await context.newPage()
  await visit(reddit, 'https://www.reddit.com/', '<shreddit-comment-tree-ads id=ad>Kup</shreddit-comment-tree-ads><ad-event-tracker id=ad-rail>Kup</ad-event-tracker><shreddit-post id=post>Wpis</shreddit-post>')
  await check(reddit, ['ad', 'ad-rail', 'post'])
  const other = await context.newPage()
  await visit(other, 'https://x.com/explore', '<main><div data-testid=trend id=ad><span>Buty</span><span>Promoted by Acme</span></div><div data-testid=trend id=trend><span>Promoted</span><span>12 tys.</span></div></main>')
  await check(other, ['ad', 'trend'])
})
