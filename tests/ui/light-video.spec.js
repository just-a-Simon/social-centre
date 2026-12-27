import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

// What the engine plays differs between systems, so the page gets one that plays exactly `formats`.
const start = async (page, formats) => {
  await page.addInitScript(formats => {
    const plays = type => formats.some(format => String(type).toLowerCase().includes(format))
    window.MediaSource = class { static isTypeSupported(type) { return plays(type) } }
    window.ManagedMediaSource = class extends window.MediaSource {}
    HTMLMediaElement.prototype.canPlayType = type => plays(type) ? 'probably' : ''
    window.MediaCapabilities = class {
      async decodingInfo(configuration) {
        if (!configuration) throw new TypeError('nothing to check')
        const supported = plays(configuration.video?.contentType ?? configuration.audio.contentType)
        // As in browsers, the fields are not the object's own.
        return Object.create({ configuration, supported, smooth: supported, powerEfficient: supported })
      }
    }
    Object.defineProperty(navigator, 'mediaCapabilities', { value: new window.MediaCapabilities() })
  }, formats)
  await page.addInitScript({ content: script('light-video') })
  await open(page, 'https://example.com/', '<video></video>')
}
const answers = (page, type) => page.evaluate(async type => ({
  source: MediaSource.isTypeSupported(type),
  managed: ManagedMediaSource.isTypeSupported(type),
  element: document.querySelector('video').canPlayType(type),
  file: (await navigator.mediaCapabilities.decodingInfo({ type: 'file', video: { contentType: type } })).supported,
}), type)
const YES = { source: true, managed: true, element: 'probably', file: true }
const NO = { source: false, managed: false, element: '', file: false }

const ALL = ['avc1', 'hev1', 'hvc1', 'dvh1', 'av01', 'vp09', 'vp9', 'vp8', 'opus', 'mp4a', 'video/webm']
const HEAVY = [
  'video/mp4; codecs="hvc1.1.6.L93.B0"', 'video/mp4; codecs="hev1.1.6.L120.90"', 'video/mp4; codecs="dvh1.05.06"',
  'video/mp4; codecs="av01.0.05M.08"', 'video/webm; codecs="vp9"', 'video/webm; codecs="vp9.2"', "video/webm;codecs='vp9,opus'",
  'video/mp4; codecs="vp09.00.51.08.01.01.01.01.00"', 'video/mp4; codecs="mp4a.40.2, hvc1.1.6.L93.B0"', 'video/webm; codecs=vp9',
]

test('pages are told that heavy formats do not play', async ({ page }) => {
  await start(page, ALL)
  for (const type of HEAVY) expect(await answers(page, type), type).toEqual(NO)
})

test('H.264, sound and what does not name a format still play', async ({ page }) => {
  await start(page, ALL)
  for (const type of ['video/mp4; codecs="avc1.64001f, mp4a.40.2"', 'audio/webm; codecs="opus"', 'audio/mp4; codecs="mp4a.40.2"',
    'video/webm; codecs="vp8"', 'video/webm']) expect(await answers(page, type), type).toEqual(YES)
})

test('what the engine cannot play stays so', async ({ page }) => {
  await start(page, ['avc1'])
  expect(await answers(page, 'video/mp4; codecs="ac-4"')).toEqual(NO)
  expect(await answers(page, 'video/webm; codecs="vp9"')).toEqual(NO)
})

test('heavy formats stay where there is no H.264', async ({ page }) => {
  await start(page, ['vp9', 'av01'])
  expect(await answers(page, 'video/webm; codecs="vp9"')).toEqual(YES)
  expect(await answers(page, 'video/mp4; codecs="av01.0.05M.08"')).toEqual(YES)
})

test('calls keep all of their formats', async ({ page }) => {
  await start(page, ALL)
  const supported = type => page.evaluate(async type =>
    (await navigator.mediaCapabilities.decodingInfo({ type, video: { contentType: 'video/VP9' } })).supported, type)
  expect(await supported('webrtc')).toBe(true)
  expect(await supported('media-source')).toBe(false)
})

test('mistakes of a page fail as they would without us', async ({ page }) => {
  await start(page, ALL)
  const error = await page.evaluate(() => navigator.mediaCapabilities.decodingInfo().catch(e => e.name))
  expect(error).toBe('TypeError')
  expect(await page.evaluate(() => MediaSource.isTypeSupported())).toBe(false)
})
