import { expect, test } from '@playwright/test'
import { answer, open } from './helpers.js'

const chat = (id, name, weight) =>
  `<a href="/messages/t/${id}"><span dir=auto><span style="font-weight:${weight}">${name}</span></span><span dir=auto>Do jutra</span></a>`
const list = (...chats) => `<div role=navigation><div role=grid>${chats.join('')}</div></div>`
const bar = (...labels) => `<div role=banner><div role=navigation>${labels.map(l => `<div role=button aria-label="${l}"></div>`).join('')}</div></div>`

// Null keeps the last count, an empty text means that there is nothing new.
for (const [script, name, html, want] of [
  ['unread-messenger', 'still loading', '<div role=navigation></div>', null],
  ['unread-messenger', 'nothing unread', list(chat(1, 'Anna', 400), chat(2, 'Bartek', 400)), ''],
  ['unread-messenger', 'two unread', list(chat(1, 'Anna', 700), chat(2, 'Bartek', 400), chat(3, 'Celina', 600)), '2'],
  ['unread-messenger', 'the same chat twice', list(chat(1, 'Anna', 700), chat(1, 'Anna', 700)), '1'],
  ['unread-messenger', 'signed out', '<input name=pass>', ''],
  ['unread-facebook', 'still loading', '<div role=banner></div>', null],
  ['unread-facebook', 'nothing unread', bar('Menu', 'Messenger', 'Powiadomienia'), ''],
  ['unread-facebook', 'notifications without chats', bar('Menu', 'Messenger, 2 nieprzeczytane', 'Powiadomienia, 3 nieprzeczytane'), '3'],
  ['unread-facebook', 'chats only', bar('Messenger, 2 unread', 'Notifications'), ''],
  ['unread-facebook', 'very many', bar('Notifications, 20+ unread'), '20+'],
  ['unread-facebook', 'signed out', '<input name=pass>', ''],
]) {
  test(`${script}: ${name}`, async ({ page }) => {
    await open(page, 'https://www.facebook.com/messages/', html)
    expect(await answer(page, script)).toBe(want)
  })
}
