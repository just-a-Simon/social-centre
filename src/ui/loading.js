// Covers a service that has just been opened until its page is ready, and shows how far it got.
// Clicks stop here too: nobody should press what they cannot see.
(() => {
  // This also runs on every page visited later, which needs no cover.
  if (Date.now() - /*OPENED*/0 > 15000) return
  const { language, direction, texts } = /*TEXTS*/{}
  // The service opens in its own colours.
  const { name = '', color = '#8b93a5' } = /*LOOK*/{}
  const el = (className, ...children) => {
    const e = document.createElement('div')
    e.className = className
    e.append(...children)
    return e
  }
  const host = document.createElement('div')
  host.lang = language
  host.dir = direction
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(`
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; transition: opacity .25s;
            --bg: #000; --text: #f1f3f7; --track: #ffffff2e; --tone: color-mix(in srgb, ${color} 65%, var(--text)) }
    @media (prefers-color-scheme: light) { :host { --bg: #eeeef1; --text: #191c22; --track: #1b1d2226 } }
    :host(.done) { opacity: 0; pointer-events: none }
    .cover { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 16px;
             background: radial-gradient(60% 50% at 50% 46%, color-mix(in srgb, ${color} 20%, transparent), transparent) var(--bg); color: var(--text); font: 14px/1.4 system-ui, -apple-system, sans-serif }
    .name { padding: 0 8px; font-size: 24px; font-weight: 700; letter-spacing: -.01em }
    .spinner { width: 38px; height: 38px; box-sizing: border-box; border-radius: 50%; border: 3px solid var(--track);
               border-top-color: var(--tone); animation: spin .8s linear infinite }
    @keyframes spin { to { rotate: 1turn } }
    .track { width: 200px; height: 4px; border-radius: 2px; background: var(--track); overflow: hidden }
    .bar { height: 100%; width: 0; border-radius: 2px; background: var(--tone); transition: width .3s ease-out }
    @media (prefers-reduced-motion: reduce) { :host, .bar { transition: none } .spinner { animation-duration: 4s } }`)
  root.adoptedStyleSheets = [sheet]
  const text = el('text'), bar = el('bar'), track = el('track', bar)
  track.setAttribute('role', 'progressbar')
  track.setAttribute('aria-label', texts.page)
  root.append(el('cover', el('spinner'), el('name', name), text, track))
  const set = percent => {
    text.textContent = texts.progress.replace('{percent}', percent)
    bar.style.width = `${percent}%`
    track.setAttribute('aria-valuenow', percent)
  }
  const done = () => {
    set(100)
    host.classList.add('done')
    setTimeout(() => host.remove(), 300)
  }
  const show = () => document.documentElement?.append(host)
  set(25)
  show()
  if (!host.isConnected) {
    const early = new MutationObserver(() => { show(); if (host.isConnected) early.disconnect() })
    early.observe(document, { childList: true })
  }
  addEventListener('DOMContentLoaded', () => set(65))
  addEventListener('load', done)
  // Some pages never finish loading, but can be used.
  setTimeout(done, 8000)
})()
