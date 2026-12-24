import { expect, test } from '@playwright/test'
import { answer, open, script } from './helpers.js'

const URL = 'https://www.example.com/'
/** Asks what would be lost; an empty answer means that the page may sleep. */
const maySleep = async (page, html) => {
  await open(page, URL, html)
  return () => answer(page, 'may-sleep')
}

test('a page with nothing to lose may sleep', async ({ page }) => {
  const ask = await maySleep(page, `<p>Tekst</p><video></video><textarea></textarea><div contenteditable><br></div>
    <input type=hidden value=x><input type=checkbox><input type=search value=koty><textarea style="display:none">x</textarea>`)
  expect(await ask()).toBe('')
})

for (const [name, html] of [
  ['a reply', '<textarea>Szkic</textarea>'],
  ['a post', '<div contenteditable>Szkic</div>'],
  ['a filled field', '<input value=Szkic>'],
]) test(`${name} keeps the page awake`, async ({ page }) => {
  expect(await (await maySleep(page, html))()).toBe('text')
})

test('text in a component keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<div id=host></div>')
  await page.evaluate(() => { document.querySelector('#host').attachShadow({ mode: 'open' }).innerHTML = '<textarea>Szkic</textarea>' })
  expect(await ask()).toBe('text')
})

test('a call keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<canvas></canvas><video></video>')
  await page.evaluate(() => {
    document.querySelector('canvas').getContext('2d')
    Object.defineProperty(document.querySelector('video'), 'srcObject', { value: { active: true } })
  })
  expect(await ask()).toBe('media')
})

test('something that plays keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<audio></audio>')
  await page.evaluate(() => Object.defineProperty(document.querySelector('audio'), 'paused', { value: false }))
  expect(await ask()).toBe('media')
})

test('text in a frame keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<iframe></iframe>')
  const write = (html, mode = 'off') => page.evaluate(([html, mode]) => {
    const inner = document.querySelector('iframe').contentDocument
    inner.body.innerHTML = html
    inner.designMode = mode
  }, [html, mode])
  expect(await ask()).toBe('')
  for (const mode of ['off', 'on']) {
    await write('<div contenteditable><br></div>', mode)
    expect(await ask()).toBe('')
  }
  await write('<div contenteditable>Wpis</div>')
  expect(await ask()).toBe('text')
  await write('<p>Wpis</p>', 'on')
  expect(await ask()).toBe('text')
  await write('<p>Reklama</p>')
  expect(await ask()).toBe('')
})

test('a frame of another site keeps the page awake once it was used', async ({ page }) => {
  // A sandboxed frame counts as another site.
  const ask = await maySleep(page, '<iframe sandbox srcdoc="<textarea></textarea>"></iframe><button>Dalej</button>')
  expect(await page.evaluate(() => document.querySelector('iframe').contentDocument)).toBe(null)
  expect(await ask()).toBe('')
  await page.frameLocator('iframe').locator('textarea').fill('Wpis')
  expect(await ask()).toBe('frame')
  await page.locator('button').focus()
  expect(await ask()).toBe('')
})

test('a chosen photo keeps the page awake', async ({ page }) => {
  const ask = await maySleep(page, '<input type=file style="display:none"><div id=preview></div>')
  expect(await ask()).toBe('')
  const input = page.locator('input')
  await input.setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('a') })
  expect(await ask()).toBe('file')
  // Many pages empty the field, so that the same photo can be chosen again.
  await page.evaluate(() => {
    const field = document.querySelector('input'), img = new Image(20, 20)
    img.src = URL.createObjectURL(field.files[0])
    field.value = ''
    document.querySelector('#preview').append(img)
  })
  expect(await ask()).toBe('file')
  await page.evaluate(() => document.querySelector('#preview').replaceChildren())
  expect(await ask()).toBe('')
})

/** Twenty seconds of a quiet tone, or as many as asked for. */
const tone = (seconds = 20) => {
  const size = 8000 * seconds, wav = Buffer.alloc(44 + size, 128)
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + size, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28)
  wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(size, 40)
  return wav
}
/** A page whose button runs `action`, as sound needs a click. */
const withButton = async (page, action, html = '') => {
  await page.addInitScript({ content: script('keeps-awake') })
  await page.route('**/*', route => {
    const { pathname } = new globalThis.URL(route.request().url())
    if (pathname === '/broken.wav') return route.fulfill({ status: 404 })
    if (pathname.endsWith('.wav')) return route.fulfill({ contentType: 'audio/wav', body: tone(pathname === '/short.wav' ? 1 : 20) })
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body><button>Graj</button>${html}` })
  })
  await page.goto(URL)
  const ask = () => answer(page, 'may-sleep')
  expect(await ask()).toBe('')
  await page.evaluate(action => { document.querySelector('button').onclick = new Function(action) }, action)
  await page.locator('button').click()
  return ask
}

test('a player that is not a part of the page keeps it awake while it plays', async ({ page }) => {
  const ask = await withButton(page, "window.a = new Audio('/long.wav'); a.play()")
  await page.waitForFunction(() => window.a.currentTime > 0)
  expect(await ask()).toBe('media')
  // The next song: the old one's events arrive when the new one already plays.
  await page.evaluate(() => { window.a.pause(); window.a.src = '/other.wav'; return window.a.play() })
  await page.waitForFunction(() => window.a.currentTime > 0)
  expect(await ask()).toBe('media')
  await page.evaluate(() => window.a.pause())
  expect(await ask()).toBe('')
  await page.evaluate(() => window.a.play())
  expect(await ask()).toBe('media')
  await page.evaluate(() => { window.a.muted = true })
  expect(await ask()).toBe('')
})

test('a player that ended or broke does not keep the page awake', async ({ page }) => {
  const ask = await withButton(page, "window.a = new Audio('/short.wav'); window.b = new Audio('/broken.wav'); a.play(); b.play().catch(() => {})")
  await page.waitForFunction(() => window.a.ended && window.b.error)
  expect(await ask()).toBe('')
})

test('a player in a frame keeps the page awake', async ({ page }) => {
  const ask = await withButton(page, "const inner = document.querySelector('iframe').contentWindow; window.a = new inner.Audio('/long.wav'); a.play()", '<iframe src="/frame"></iframe>')
  await page.waitForFunction(() => window.a.currentTime > 0)
  expect(await ask()).toBe('media')
})

test('generated sound keeps the page awake while it plays', async ({ page }) => {
  const ask = await withButton(page, 'window.c = new AudioContext(); window.o = c.createOscillator(); o.connect(c.destination); o.start()')
  await page.waitForFunction(() => window.c.state === 'running')
  expect(await ask()).toBe('media')
  await page.evaluate(() => window.o.stop())
  // The context goes on, but is silent.
  await expect.poll(ask).toBe('')
})

test('a window that the page has opened keeps it awake until it is closed', async ({ page }) => {
  const ask = await withButton(page, "window.w = open('/login', 'login', 'width=300,height=300')")
  await page.waitForFunction(() => window.w)
  expect(await ask()).toBe('window')
  // It may be used again under the same name.
  await page.evaluate(() => { open('/other', 'login') })
  expect(await ask()).toBe('window')
  await page.evaluate(() => window.w.close())
  await expect.poll(ask).toBe('')
})

test('a page that objects to being closed stays awake', async ({ page }) => {
  const ask = await maySleep(page, '<p>Wysyłanie filmu</p>')
  await page.evaluate(() => {
    window.uploading = true
    addEventListener('beforeunload', e => { if (window.uploading) e.preventDefault() })
  })
  expect(await ask()).toBe('objects')
  await page.evaluate(() => { window.uploading = false })
  expect(await ask()).toBe('')
  await page.evaluate(() => { window.onbeforeunload = e => { e.returnValue = 'Na pewno?' } })
  expect(await ask()).toBe('objects')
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
  // Nobody should press what they cannot see.
  await page.getByText('Klik').click({ force: true })
  expect(await page.evaluate(() => window.clicked)).toBe(undefined)
  await page.clock.runFor(9000)
  await expect(page.locator('.cover')).toHaveCount(0)
  await page.getByText('Klik').click()
  expect(await page.evaluate(() => window.clicked)).toBe(true)
})

test('pages visited later are not covered', async ({ page }) => {
  await load(page, { opened: Date.now() - 60000 })
  await expect(page.getByText('Klik')).toBeVisible()
  expect(await page.evaluate(() => window.said)).toEqual([])
})
