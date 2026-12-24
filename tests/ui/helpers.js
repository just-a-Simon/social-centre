import { readFileSync } from 'node:fs'

/** A script exactly as the app has it, before Rust fills in its placeholders. */
export const script = name => readFileSync(new URL(`../../src/ui/${name}.js`, import.meta.url), 'utf8')

/** Shows `html` as if it came from `url`. Everything else is refused, so nothing reaches the network. */
export const open = async (page, url, html) => {
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><body>${html}` })
    : route.abort())
  await page.goto(url)
}

/** The answer of a script that the app asks for one. */
export const answer = (page, name) => page.evaluate(script(name))
