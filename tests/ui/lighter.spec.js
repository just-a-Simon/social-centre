import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

const visit = async (page, url, html, wanted) => {
  await page.addInitScript({ content: script('lighter').replace('/*WANTED*/{}', JSON.stringify(wanted)) })
  await open(page, url, html)
}

test('extras go only where the user has chosen it, and posts stay', async ({ page, context }) => {
  const html = `<main><div data-testid=sidebarColumn><section id=trends><div data-testid=trend>x</div></section><aside id=who>Kogo obserwować</aside><form id=search>Szukaj</form></div>
    <article id=post>Wpis</article></main>`
  await visit(page, 'https://x.com/home', html, { extras: true })
  for (const id of ['trends', 'who']) await expect(page.locator('#' + id)).toBeHidden()
  for (const id of ['search', 'post']) await expect(page.locator('#' + id)).toBeVisible()
  const other = await context.newPage()
  await visit(other, 'https://x.com/home', html, { plain: true })
  for (const id of ['trends', 'who', 'search', 'post']) await expect(other.locator('#' + id)).toBeVisible()
})

test('nothing is blurred, and posts out of sight are not drawn', async ({ page }) => {
  await visit(page, 'https://www.instagram.com/', `<main><div id=glass style="backdrop-filter: blur(9px)">x</div>${'<article style="height:400px">Wpis</article>'.repeat(30)}</main>`, { plain: true })
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#glass')).backdropFilter ?? 'none')).toBe('none')
  expect(await page.locator('article').last().evaluate(e => getComputedStyle(e).contentVisibility)).toBe('auto')
  // They are still there for searching and scrolling.
  await page.locator('article').last().scrollIntoViewIfNeeded()
  await expect(page.locator('article').last()).toBeInViewport()
})

test('the sheet stays when the page sets its own', async ({ page }) => {
  await visit(page, 'https://www.youtube.com/', '<ytd-reel-shelf-renderer id=shorts>Shorts</ytd-reel-shelf-renderer><script>document.adoptedStyleSheets = [new CSSStyleSheet()]</script>', { extras: true })
  await expect(page.locator('#shorts')).toBeHidden()
})

test('films wait for a click, and one that was started goes on', async ({ page }) => {
  await visit(page, 'https://www.facebook.com/', '<video id=a></video><button id=start>Odtwórz</button>', { still: true })
  // Without a real film, what the page asks for is enough.
  const paused = await page.evaluate(() => {
    window.pauses = 0
    const video = document.querySelector('video')
    video.pause = () => { window.pauses++ }
    document.querySelector('#start').onclick = () => video.dispatchEvent(new Event('play'))
    video.dispatchEvent(new Event('play'))
    return window.pauses
  })
  expect(paused).toBe(1)
  await page.waitForTimeout(200)
  await page.locator('#start').click()
  await page.waitForTimeout(1700)
  expect(await page.evaluate(() => { document.querySelector('video').dispatchEvent(new Event('play')); return window.pauses })).toBe(1)
})
