import { expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { open, script } from './helpers.js'

const ID = 'abcdefghijk', HASH = createHash('sha256').update(ID).digest('hex')
const visit = async (page, url, answer) => {
  const asked = []
  await page.addInitScript({ content: script('sponsors') })
  await open(page, url, '<div class=player><video></video></div>')
  await page.route('https://sponsor.ajay.app/**', route => {
    asked.push(route.request())
    return answer ? route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: answer }) : route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: 'Not Found' })
  })
  await page.evaluate(() => {
    const video = document.querySelector('video')
    let at = 0
    Object.defineProperties(video, { duration: { get: () => 100 }, currentTime: { get: () => at, set: time => { at = time } } })
    window.play = async time => {
      video.currentTime = time
      video.dispatchEvent(new Event('timeupdate'))
      await new Promise(done => setTimeout(done, 150))
      video.dispatchEvent(new Event('timeupdate'))
      return video.currentTime
    }
  })
  return asked
}
const ANSWER = [{ videoID: 'someoneelse', segments: [{ segment: [0, 90] }] }, { videoID: ID, segments: [{ segment: [10, 25.5] }, { segment: [95, 120] }] }]

test('sponsored parts of a video are left out, and nothing else', async ({ page }) => {
  await visit(page, `https://www.youtube.com/watch?v=${ID}`, ANSWER)
  expect(await page.evaluate(() => play(5))).toBe(5)
  expect(await page.evaluate(() => play(12))).toBe(25.5)
  expect(await page.evaluate(() => play(60))).toBe(60)
  // No further than the end.
  expect(await page.evaluate(() => play(96))).toBe(100)
})

test('nobody learns which video it is', async ({ page }) => {
  const asked = await visit(page, `https://www.youtube.com/watch?v=${ID}`, ANSWER)
  await page.evaluate(() => play(1))
  await page.evaluate(() => play(2))
  expect(asked).toHaveLength(1)
  const url = asked[0].url()
  expect(new URL(url).pathname).toBe(`/api/skipSegments/${HASH.slice(0, 4)}`)
  expect(url).not.toContain(ID)
  expect(asked[0].headers().referer).toBeUndefined()
  expect(asked[0].headers().cookie).toBeUndefined()
})

test('a video that nobody has noted plays to its end, and other sites ask nothing', async ({ page, context }) => {
  await visit(page, `https://www.youtube.com/watch?v=${ID}`, null)
  expect(await page.evaluate(() => play(12))).toBe(12)
  const other = await context.newPage()
  const asked = await visit(other, `https://example.com/watch?v=${ID}`, ANSWER)
  expect(await other.evaluate(() => play(12))).toBe(12)
  expect(asked).toHaveLength(0)
})
