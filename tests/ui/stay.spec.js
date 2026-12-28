import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

const RULES = { own: ['x.com', 'twitter.com'], signIn: ['x.com', 'facebook.com'], paths: ['/login'], through: ['accounts.google.com', 'cdn.fbsbx.com'], away: ['l.facebook.com'] }
const PAGE = links => `<textarea></textarea>${links}<script>
  window.left = []
  // After ours: whether the page would now be left.
  addEventListener('click', e => { if (!e.defaultPrevented) left.push(e.target.closest('a').id); e.preventDefault() })
</script>`

test('a link to another site does not take the page away, and what is written stays', async ({ page }) => {
  await page.addInitScript({ content: script('stay').replace('/*RULES*/{}', JSON.stringify(RULES)) })
  await open(page, 'https://x.com/home', `<textarea></textarea><a id=away href="https://other.test/x"><b>inna</b></a>`)
  await page.locator('textarea').fill('Długi wpis')
  const requests = []
  page.on('request', request => requests.push(request.url()))
  await page.locator('#away b').click()
  await page.waitForTimeout(200)
  expect(page.url()).toBe('https://x.com/home')
  await expect(page.locator('textarea')).toHaveValue('Długi wpis')
  expect(requests).toEqual([])
})

test('only links that lead out are stopped', async ({ page }) => {
  await page.addInitScript({ content: script('stay').replace('/*RULES*/{}', JSON.stringify(RULES)) })
  const links = {
    away: 'href="https://other.test/x"', plain: 'href="http://other.test/"', lookalike: 'href="https://x.com.evil.test/"', shim: 'href="https://l.facebook.com/l.php?u=x"', other: 'href="https://www.facebook.com/friends"',
    own: 'href="/settings"', sub: 'href="https://api.twitter.com/a"', google: 'href="https://accounts.google.com/o"', login: 'href="https://www.facebook.com/login.php"', dialog: 'href="https://www.facebook.com/v21.0/dialog/oauth"',
    file: 'href="https://files.test/a.zip" download', window: 'href="https://other.test/x" target=_blank', mail: 'href="mailto:a@b.test"', hash: 'href="#top"',
  }
  await open(page, 'https://x.com/home', PAGE(Object.entries(links).map(([id, more]) => `<a id=${id} ${more}>${id}</a> `).join('')))
  for (const id of Object.keys(links)) await page.locator('#' + id).click()
  expect(await page.evaluate(() => window.left)).toEqual(['own', 'sub', 'google', 'login', 'dialog', 'file', 'window', 'mail', 'hash'])
})
