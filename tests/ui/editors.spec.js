import { expect, test } from '@playwright/test'
import { buildSync } from 'esbuild'
import * as messenger from './messenger-page.js'
import { start } from './telegram-page.js'

// The boxes of the services are editors of their own, which keep the text themselves and only draw it. Messenger and
// Instagram use Lexical, and Telegram uses Tiptap. So here are the real ones, in a page that nobody sees.
const EDITORS = buildSync({
  bundle: true, write: false, format: 'iife', stdin: { resolveDir: import.meta.dirname, contents: `
    import { $createParagraphNode, $getRoot, COMMAND_PRIORITY_CRITICAL, createEditor, KEY_ENTER_COMMAND } from 'lexical'
    import { registerPlainText } from '@lexical/plain-text'
    import { Editor } from '@tiptap/core'
    import StarterKit from '@tiptap/starter-kit'
    window.sentByEditor = []
    window.useLexical = old => {
      const box = old.cloneNode(false), editor = createEditor({ onError: e => { throw e } })
      old.replaceWith(box)
      editor.setRootElement(box)
      registerPlainText(editor)
      editor.registerCommand(KEY_ENTER_COMMAND, e => {
        e?.preventDefault()
        const text = $getRoot().getTextContent()
        if (text) sentByEditor.push(text)
        $getRoot().clear().append($createParagraphNode()).selectEnd()
        return true
      }, COMMAND_PRIORITY_CRITICAL)
    }
    window.useTiptap = (old, button) => {
      const place = document.createElement('div')
      old.replaceWith(place)
      const editor = new Editor({ element: place, extensions: [StarterKit], onUpdate: () => button.classList.toggle('send', !editor.isEmpty) })
      editor.view.dom.id = old.id
      editor.view.dom.classList.add(...old.classList)
      const sender = button.cloneNode(true)
      button.replaceWith(sender)
      button = sender
      sender.onclick = () => { sentByEditor.push(editor.getText({ blockSeparator: '\\n' })); editor.commands.clearContent(true) }
      window.tiptap = editor
    }` },
}).outputFiles[0].text

/** As engines treat a page out of sight: no pictures, and clocks that tick about once in a second. */
const hide = page => page.addInitScript(() => {
  const { setTimeout: later } = window
  Object.defineProperty(document, 'hidden', { get: () => window.unseen === true })
  window.requestAnimationFrame = () => 0
  window.setTimeout = (callback, ms = 0, ...rest) => later(callback, window.unseen ? Math.max(ms, 1000) : ms, ...rest)
})
const talkOf = (page, path) => page.evaluate(path => {
  const question = { path }
  dispatchEvent(new CustomEvent('social-centre-talk', { detail: question }))
  return question.talk?.said.map(([key, state]) => `${key} ${state}`)
}, path)
const say = (page, path, key, text) => page.evaluate(detail => { dispatchEvent(new CustomEvent('social-centre-say', { detail })) }, { path, key, text })
/** The app asks this often while something is on its way. */
const often = { intervals: [80], timeout: 10000 }
const TEXTS = ['Cześć 😀 żółw', 'dwie\nlinie', '<b>nie</b> & **tak**']

test('Lexical, the editor of Messenger and Instagram, takes what the app writes', async ({ page }) => {
  await hide(page)
  await messenger.start(page)
  await page.evaluate(EDITORS)
  await page.evaluate(() => { useLexical(document.querySelector('[role=textbox]')); window.unseen = true })
  for (const [n, text] of TEXTS.entries()) await say(page, '/messages/t/1', `k${n}`, text)
  await expect.poll(() => talkOf(page, '/messages/t/1'), often).toEqual(['k0 sent', 'k1 sent', 'k2 sent'])
  expect(await page.evaluate(() => sentByEditor)).toEqual(TEXTS)
})

for (const version of ['/a/', '/k/']) test(`Tiptap, the editor of Telegram at ${version}, takes what the app writes`, async ({ page }) => {
  await hide(page)
  await start(page, version)
  await page.evaluate(EDITORS)
  await page.evaluate(() => {
    show({ id: '42', name: 'Anna', text: 'x', unread: 1 })
    talk('42')
    useTiptap(document.querySelector('.talk [contenteditable]'), document.querySelector('.talk button'))
    tiptap.commands.setContent('zaczęte')
    window.unseen = true
  })
  for (const [n, text] of TEXTS.entries()) await say(page, `${version}#42`, `k${n}`, text)
  await expect.poll(() => talkOf(page, `${version}#42`), often).toEqual(['k0 sent', 'k1 sent', 'k2 sent'])
  // Telegram makes the marks into bold letters, as it does for everyone who writes there.
  expect(await page.evaluate(() => sentByEditor)).toEqual([TEXTS[0], TEXTS[1], '<b>nie</b> & tak'])
  expect(await page.evaluate(() => tiptap.getText())).toBe('zaczęte')
})
