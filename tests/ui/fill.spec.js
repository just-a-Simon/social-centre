import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

const FORM = '<input name=email><input type=password>'
const fill = (page, host) => page.evaluate(script('fill').replace('/*ARGS*/', JSON.stringify([host, 'anna', 'p"1'])))
const values = page => page.locator('input').evaluateAll(all => all.map(e => e.value))

test('fills in the name and the password, and tells the page', async ({ page }) => {
  await open(page, 'https://www.facebook.com/login', FORM)
  await page.evaluate(() => { window.events = []; addEventListener('input', e => window.events.push(e.target.value)) })
  expect(await fill(page, 'www.facebook.com')).toBe(2)
  expect(await values(page)).toEqual(['anna', 'p"1'])
  expect(await page.evaluate(() => window.events)).toEqual(['anna', 'p"1'])
})

for (const [name, url] of [
  ['another site', 'https://evil.test/login'],
  ['a site with a similar name', 'https://www.facebook.com.evil.test/login'],
  ['another subdomain', 'https://apps.facebook.com/login'],
  ['a page without encryption', 'http://www.facebook.com/login'],
]) {
  test(`gives nothing to ${name}`, async ({ page }) => {
    await open(page, url, FORM)
    expect(await page.evaluate(() => location.href)).toBe(url)
    expect(await fill(page, 'www.facebook.com')).toBe(0)
    expect(await values(page)).toEqual(['', ''])
  })
}

test('leaves hidden, locked and new password fields alone', async ({ page }) => {
  await open(page, 'https://www.facebook.com/login',
    '<input name=email style="display:none"><input type=email readonly><input type=password disabled><input type=password autocomplete=new-password>')
  expect(await fill(page, 'www.facebook.com')).toBe(0)
  expect(await values(page)).toEqual(['', '', '', ''])
})
