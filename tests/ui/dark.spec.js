import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

const URL = 'https://forum.example/'
const show = async (page, html, colorScheme = 'dark') => {
  await page.emulateMedia({ colorScheme })
  await page.addInitScript({ content: script('dark') })
  await open(page, URL, html)
}
const full = 'position: absolute; inset: 0'

// Only a light page is darkened. "says" and "own" are both left alone.
for (const [name, html, want] of [
  ['a light page', '<style>body { background: #f0f2f5 }</style>', 'made'],
  ['a page without any colour', '<p>text', 'made'],
  ['a light page over a dark body', `<style>body { background: #222 }</style><div style="${full}; background: #fff"></div>`, 'made'],
  ['a light page that says it can be dark', '<style>:root { color-scheme: light dark } body { background: #fff }</style>', 'made'],
  ['a light page behind a shade', `<style>body { background: #fff }</style><div style="${full}; background: #0009"></div>`, 'made'],
  ['a dark page', '<style>body { background: #111 }</style>', 'own'],
  ['a dark page with bright buttons', '<style>body { background: #111 } button { background: #fff }</style><button>a</button><button>b</button>', 'own'],
  ['a dark page in newer colours', '<style>body { background: oklab(0.18 0 0) }</style>', 'own'],
  ['a dark page that says so', '<style>:root { color-scheme: dark; background: #111 }</style>', 'says'],
  ['a dark page that says so in its head', '<meta name=color-scheme content=dark><style>body { background: #111 }</style>', 'says'],
]) {
  test(`${want}: ${name}`, async ({ page }) => {
    await show(page, html)
    await expect(page.locator('html')).toHaveAttribute('data-social-centre-dark', want)
  })
}

test('nothing is marked on a light system', async ({ page }) => {
  await show(page, '<style>body { background: #fff }</style>', 'light')
  // Longer than a page without a colour has to wait.
  await page.waitForTimeout(3000)
  await expect(page.locator('html')).not.toHaveAttribute('data-social-centre-dark')
})

test('a page that changes its theme is looked at again', async ({ page }) => {
  await show(page, '<style>body { background: #fff } .night { background: #111 }</style>')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-social-centre-dark', 'made')
  await page.evaluate(() => { document.body.className = 'night' })
  await expect(html).toHaveAttribute('data-social-centre-dark', 'own')
  // Some pages take away what they do not know.
  await page.evaluate(() => { document.documentElement.removeAttribute('data-social-centre-dark'); document.body.append('x') })
  await expect(html).toHaveAttribute('data-social-centre-dark', 'own')
})

test('a large light window on a dark page is darkened, but not one with a picture', async ({ page }) => {
  const picture = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='
  await show(page, `<style>body { background: #111 } div { position: absolute; width: 40vw; height: 60vh; top: 20vh; background: #fff }</style>
    <div id=plain style="left: 5vw"></div><div id=picture style="left: 55vw"><img src="${picture}" style="width: 100%; height: 100%"></div>`)
  await expect(page.locator('#plain')).toHaveAttribute('data-social-centre-part', 'made')
  await expect(page.locator('#picture')).not.toHaveAttribute('data-social-centre-part')
})

test('a code to scan keeps its light tile', async ({ page }) => {
  await show(page, `<style>body { background: #fff }</style>
    <div id=tile style="width: 200px; background: #fff"><div role=img aria-label="QR code to log in"><canvas width=180 height=180></canvas></div></div>`)
  await expect(page.locator('#tile')).toHaveAttribute('data-social-centre-part', 'keep')
})

test('a frame without a colour goes with what is under it', async ({ page }) => {
  await show(page, '<style>body { background: #111 }</style><iframe width=100 height=60></iframe>')
  const scheme = () => page.evaluate(() => document.querySelector('iframe').contentDocument.documentElement.style.colorScheme)
  await expect.poll(scheme).toMatch(/only/)
  await page.evaluate(() => { document.body.style.background = '#fff' })
  await expect.poll(scheme).toBe('light')
})
