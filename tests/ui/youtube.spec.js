import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

const WATCH = 'https://www.youtube.com/watch?v=1'
const video = title => ({
  playabilityStatus: { status: 'OK' }, videoDetails: { title }, streamingData: { formats: [1] }, captions: { tracks: ['pl'] },
  adPlacements: [{ start: 0 }], adSlots: [{}], playerAds: [{}], adBreakHeartbeatParams: 'x',
})
const cleaned = title => {
  const { playabilityStatus, videoDetails, streamingData, captions } = video(title)
  return { playabilityStatus, videoDetails, streamingData, captions }
}
const visit = async (page, url, html) => {
  await page.addInitScript({ content: script('youtube-ads') })
  await open(page, url, html)
}

test('the first video comes without adverts', async ({ page }) => {
  // Exactly as the page does it.
  await visit(page, WATCH, `<script>var ytInitialPlayerResponse = ${JSON.stringify(video('Film'))};</script>`)
  expect(await page.evaluate(() => window.ytInitialPlayerResponse)).toEqual(cleaned('Film'))
})

test('the next videos come without adverts, however the page asks for them', async ({ page }) => {
  await visit(page, WATCH, '')
  const read = answer => page.evaluate(async text => [JSON.parse(text), await new Response(text).json()], JSON.stringify(answer))
  for (const [answer, want] of [
    [video('Film'), cleaned('Film')],
    [{ playerResponse: video('Film'), other: 1 }, { playerResponse: cleaned('Film'), other: 1 }],
    [[{ playerResponse: video('Film') }, { response: { adSlots: 1 } }], [{ playerResponse: cleaned('Film') }, { response: { adSlots: 1 } }]],
  ]) expect(await read(answer)).toEqual([want, want])
})

test('the window against ad blockers is left out, and other messages stay', async ({ page }) => {
  await visit(page, WATCH, '')
  const answer = messageRenderers => ({ ...cleaned('Film'), auxiliaryUi: { messageRenderers } })
  const read = await page.evaluate(text => JSON.parse(text), JSON.stringify(answer({ bkaEnforcementMessageViewModel: { a: 1 }, other: 1 })))
  expect(read).toEqual(answer({ other: 1 }))
})

test('sponsored short videos are left out of the list', async ({ page }) => {
  await visit(page, WATCH, '')
  const entry = (id, ad) => ({ command: { reelWatchEndpoint: { videoId: id, ...ad && { adClientParams: { isAd: true } } } } })
  const list = await page.evaluate(text => JSON.parse(text), JSON.stringify({ entries: [entry('a'), entry('b', true), entry('c')] }))
  expect(list).toEqual({ entries: [entry('a'), entry('c')] })
})

test('other data stays as it is', async ({ page }) => {
  await visit(page, WATCH, '')
  for (const value of [null, 1, 'adSlots', [], [null, 1], { adSlots: [1] }, { entries: [1, null, { a: 2 }] }, { entries: 'x' }]) {
    expect(await page.evaluate(text => JSON.parse(text), JSON.stringify(value))).toEqual(value)
  }
  // The page notices errors as before, and gives the same extra arguments.
  expect(await page.evaluate(() => { try { return JSON.parse('{') } catch (e) { return e.name } })).toBe('SyntaxError')
  expect(await page.evaluate(() => JSON.parse('{"a":1}', (key, value) => key === 'a' ? 2 : value))).toEqual({ a: 2 })
  expect(await page.evaluate(() => new Response('{').json().catch(e => e.name))).toBe('SyntaxError')
})

for (const url of ['https://studio.youtube.com/video/1', 'https://www.reddit.com/', 'https://youtube.com.example/']) {
  test(`nothing changes on ${new URL(url).hostname}`, async ({ page }) => {
    await visit(page, url, `<script>var ytInitialPlayerResponse = ${JSON.stringify(video('Film'))};</script>`)
    expect(await page.evaluate(() => window.ytInitialPlayerResponse)).toEqual(video('Film'))
    expect(await page.evaluate(text => JSON.parse(text), JSON.stringify(video('Film')))).toEqual(video('Film'))
  })
}

test('a video in a frame on another site comes without adverts', async ({ page }) => {
  await page.addInitScript({ content: script('youtube-ads') })
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: route.request().url().includes('youtube') ? '<p>Film</p>' : '<iframe src="https://www.youtube-nocookie.com/embed/1"></iframe>',
  }))
  await page.goto('https://blog.example/')
  expect(await page.frames()[1].evaluate(text => JSON.parse(text), JSON.stringify(video('Film')))).toEqual(cleaned('Film'))
})

/** A player of 100 seconds, which plays an advert if `type` is 2. */
const player = async (page, { type, showing = true, muted = false }) => {
  await visit(page, WATCH, '<div id=movie_player><video></video><div class=ytp-ad-module><button class=ytp-skip-ad-button>Pomiń</button></div></div>')
  await page.evaluate(([type, showing, muted]) => {
    const player = document.querySelector('#movie_player'), video = document.querySelector('video')
    window.type = type
    window.clicks = 0
    player.getPresentingPlayerType = () => window.type
    player.classList.toggle('ad-showing', showing)
    document.querySelector('button').onclick = () => window.clicks++
    let time = 5
    Object.defineProperties(video, { duration: { value: 100 }, currentTime: { get: () => time, set: value => { time = value } } })
    video.muted = muted
  }, [type, showing, muted])
  return () => page.evaluate(() => {
    const video = document.querySelector('video')
    video.dispatchEvent(new Event('timeupdate'))
    const seen = [video, document.querySelector('.ytp-ad-module')].map(part => getComputedStyle(part).opacity === '1')
    return { time: video.currentTime, muted: video.muted, clicks: window.clicks, seen }
  })
}

for (const muted of [false, true]) test(`an advert that starts anyway is skipped, and the sound is as before: muted ${muted}`, async ({ page }) => {
  const tick = await player(page, { type: 2, muted })
  expect(await tick()).toEqual({ time: 100, muted: true, clicks: 1, seen: [false, false] })
  await page.evaluate(() => {
    window.type = 1
    document.querySelector('video').currentTime = 0
  })
  // The class is still there, but the video has begun.
  expect(await tick()).toEqual({ time: 0, muted, clicks: 1, seen: [true, true] })
})

test('the video itself is never skipped or muted', async ({ page }) => {
  for (const state of [{ type: 1, showing: true }, { type: 1, showing: false }, { type: 2, showing: false }]) {
    const tick = await player(page, state)
    expect(await tick()).toEqual({ time: 5, muted: false, clicks: 0, seen: [true, true] })
  }
})
