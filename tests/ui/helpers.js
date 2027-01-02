import { readdirSync, readFileSync } from 'node:fs'

const src = name => new URL(`../../src/${name}`, import.meta.url)
/** On Windows, Git may end the lines of all files in its own way. */
const read = name => readFileSync(src(name), 'utf8').replaceAll('\r\n', '\n')

export const TAGS = readdirSync(src('i18n')).map(file => file.replace('.json', ''))

/** Those that `Language::right_to_left` names. */
export const RIGHT_TO_LEFT = [...read('i18n.rs').match(/\[([^\]]+)\]\.contains\(&self\.tag\)/)[1].matchAll(/"(.+?)"/g)].map(m => m[1])

/** Every language as [tag, name, continent], in the order of the list in i18n.rs. */
export const LANGUAGES = [...read('i18n.rs').matchAll(/^    "(\w*)" \{\n([^}]+)^    \}/gm)].flatMap(([, continent, lines]) =>
  [...lines.matchAll(/"([\w-]+)" "(.+)",/g)].map(([, tag, name]) => [tag, name, continent]))

/** What `i18n::section` gives to a page. The views of chats share their texts, which name the service. */
const VIEWS = { messenger: 'Messenger', instagram: 'Instagram', telegram: 'Telegram' }
export const texts = (section, language) => ({
  language,
  direction: RIGHT_TO_LEFT.includes(language) ? 'rtl' : 'ltr',
  texts: JSON.parse(JSON.stringify(JSON.parse(read(`i18n/${language}.json`))[section in VIEWS ? 'messenger' : section])
    .replaceAll('{name}', VIEWS[section] ?? '{name}')),
})

/** A script exactly as the app has it, before Rust fills in its placeholders; only the texts are there, in `language`. */
export const script = (name, language = 'pl') =>
  read(`ui/${name}.js`).replace('/*CHATS*/', () => read('ui/chats.js')).replace('/*ARCHIVE*/', () => read('ui/archive.js')).replace('/*TEXTS*/{}', () => JSON.stringify(texts(name, language)))

/** The bar, the list of apps and the lock screen, filled in like in `shell_html` in main.rs. */
export const shell = (language, { bar, framed = false, titleless = false }) => {
  const number = (file, name) => Number(read(file).match(new RegExp(`const ${name}: \\w+ = ([\\d.]+)`))[1])
  const values = {
    '/*BAR*/{}': JSON.stringify(bar),
    '/*HEIGHT*/0': number('main.rs', 'BAR_HEIGHT'),
    '/*TEXTS*/{}': JSON.stringify(texts('shell', language)),
    '/*LANGUAGES*/[]': JSON.stringify(LANGUAGES),
    '/*MIN*/0': number('password.rs', 'MIN_LENGTH'),
    '/*FRAMED*/false': framed,
    '/*TITLELESS*/false': titleless,
    '/*SOLID*/false': false,
    '/*MOD*/': 'Ctrl+',
  }
  const html = read('ui/shell.html').replace('/*PANEL_LOOK*/', () => read('ui/panel.css')).replace('/*PANEL*/', () => read('ui/panel.js'))
  return Object.entries(values).reduce((html, [from, to]) => html.replaceAll(from, () => to), html)
}

/** Shows `html` as if it came from `url`. Everything else is refused, so nothing reaches the network. What a page
 *  makes itself (blob:) never does, but WebKit asks about that too. */
export const open = async (page, url, html) => {
  await page.route(/^(?!blob:)/, route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body>${html}` })
    : route.abort())
  await page.goto(url)
}

/** The answer of a script that the app asks for one. */
export const answer = (page, name) => page.evaluate(script(name))
