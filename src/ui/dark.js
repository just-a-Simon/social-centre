// Decides what the engine should darken. It can darken any page, and while the system is dark it does so with all of
// them. That takes the background away from bright buttons, so pages that are dark by themselves are better left alone.
// This looks at the colours that a page really has and answers the engine through `color-scheme`: "light" may be
// darkened, "only light" and "dark" may not.
(() => {
  // On the page: "made" for a light one, "own" for a dark one, "says" for a dark one that tells the engine by itself.
  const PAGE = 'data-social-centre-dark'
  // On a part of it: "made" for a large light part of a dark page, "keep" for a code to scan, which needs a light surface.
  const PART = 'data-social-centre-part'
  const wanted = matchMedia('(prefers-color-scheme: dark)')
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(`
    html[${PAGE}=own] { color-scheme: only light !important }
    html[${PAGE}=made], html[${PAGE}] [${PART}=made] { color-scheme: light !important }
    html[${PAGE}] [${PART}=keep] { color-scheme: only light !important; background-color: #fff !important }`)

  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const known = new Map()
  /** How bright a colour is, from 0 to 1, or null if what lies under it shows through. */
  const brightness = colour => {
    if (!known.has(colour)) {
      pen.clearRect(0, 0, 1, 1)
      pen.fillStyle = colour
      pen.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
      if (known.size > 500) known.clear()
      known.set(colour, a < 230 ? null : (.299 * r + .587 * g + .114 * b) / 255)
    }
    return known.get(colour)
  }
  /** Not changed by the engine, which darkens only while drawing. */
  const surface = e => brightness(getComputedStyle(e).backgroundColor)

  /** What lies at 20 points of a page or a frame, from the top, each with its size as a part of the window. */
  const stacks = doc => {
    const { innerWidth: width, innerHeight: height } = doc.defaultView
    return [.1, .3, .5, .7, .9].flatMap(x => [.15, .4, .65, .9].map(y =>
      doc.elementsFromPoint(width * x, height * y).map(e => {
        const box = e.getBoundingClientRect()
        return { e, size: box.width * box.height / (width * height) }
      })))
  }
  /** The first in a stack that has a colour. Buttons, posts and small windows do not count. */
  const first = (stack, least) => stack.find(({ e, size }) => size >= least && surface(e) !== null)?.e

  /** How much of a page or a frame is light, from 0 to 1, or null while nothing has a colour. */
  const lightPart = (doc, points) => {
    const base = surface(doc.body) ?? surface(doc.documentElement)
    const found = points.map(stack => { const e = first(stack, .25); return e ? surface(e) : base }).filter(value => value !== null)
    return found.length ? found.filter(value => value > .5).length / found.length : null
  }

  /** Only a page without such a style asks the one in its head. */
  const headSaysDark = () => /\bdark\b/.test(document.querySelector('meta[name=color-scheme]')?.content)
  /** Whether the page tells the engine by itself that it is dark. The mark would hide the answer. */
  const saysDark = () => {
    const page = document.documentElement
    page.removeAttribute(PAGE)
    const { colorScheme } = getComputedStyle(page)
    if (state) page.setAttribute(PAGE, state)
    return colorScheme === 'normal' ? headSaysDark() : /\bdark\b/.test(colorScheme)
  }

  const keepCodes = () => {
    for (const e of document.querySelectorAll('[aria-label*="QR"], [alt*="QR"], [data-testid*="qr" i]')) {
      const { width, height } = e.getBoundingClientRect()
      if (width < 80 || Math.abs(width - height) > width / 5 || e.closest(`[${PART}=keep]`)) continue
      // The tile under the code, or the largest element that holds nothing else.
      let tile = e
      for (let up = e.parentElement, i = 0; up && i < 5; up = up.parentElement, i++) {
        const box = up.getBoundingClientRect()
        if (box.width > width * 1.5 || box.height > height * 1.5) break
        if (box.width < width * 1.1 && box.height < height * 1.1) tile = up
        if (surface(up) > .5) { tile = up; break }
      }
      tile.setAttribute(PART, 'keep')
    }
  }

  const isPicture = e => e.matches('img, video, canvas, svg') || getComputedStyle(e).backgroundImage.includes('url(')
  /** Such as a window about cookies, which often stays white. */
  const darkenParts = points => {
    for (const stack of points) {
      const e = first(stack, .1)
      if (!e || !(surface(e) > .7) || e === document.body || e === document.documentElement) continue
      // The engine does not darken a picture, so light words on a light one could not be read.
      if (stack.slice(0, stack.findIndex(part => part.e === e) + 1).some(part => part.size >= .05 && isPicture(part.e))) continue
      e.setAttribute(PART, 'made')
    }
    for (const e of document.querySelectorAll(`[${PART}=made]`)) if (!(surface(e) > .7)) e.removeAttribute(PART)
  }

  /** Frames that belong to the page. The engine asks each one, and one without a colour has to match what is under it. */
  const settleFrames = () => {
    for (const frame of document.querySelectorAll('iframe')) {
      let doc = null
      try { doc = frame.contentDocument } catch { /* From another site; the engine leaves most of these alone. */ }
      if (!doc?.body || frame.offsetWidth < 50 || frame.offsetHeight < 50) continue
      const light = lightPart(doc, stacks(doc))
      const darken = light === null ? !/only|dark/.test(getComputedStyle(frame).colorScheme) : light > .5
      const scheme = darken ? 'light' : 'only light', { style } = doc.documentElement
      if (style.colorScheme !== scheme) style.setProperty('color-scheme', scheme, 'important')
    }
  }

  let state = null, doubt = false, timer, loaded = Infinity
  /** What the page is, or undefined if it is too early to say. */
  const judge = points => {
    const light = lightPart(document, points)
    // The browser's own white, unless the page is still about to draw something.
    if (light === null) return loaded === Infinity || performance.now() - loaded < 2000 ? undefined : saysDark() ? 'says' : 'made'
    // A page of both kinds stays as it was.
    if (state && light >= .4 && light <= .6) return state
    if (light > .5) return 'made'
    // Asking takes a while, so once the page is there, only if there is something new.
    if (loaded !== Infinity && (state === 'says' || (state === 'own' && !headSaysDark()))) return state
    return saysDark() ? 'says' : 'own'
  }
  const look = () => {
    timer = undefined
    // A page out of sight is looked at only once, to be ready when it is shown.
    if (!wanted.matches || !document.body || (document.hidden && state)) return
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    const points = stacks(document), next = judge(points)
    // One look is not enough to change a page that is there: something may only pass by.
    if (!next || (state && next !== state && loaded !== Infinity && !doubt)) {
      doubt = Boolean(next)
      return soon()
    }
    doubt = false
    state = next
    // Some pages take away what they do not know.
    if (document.documentElement.getAttribute(PAGE) !== next) document.documentElement.setAttribute(PAGE, next)
    keepCodes()
    if (next !== 'made') darkenParts(points)
    settleFrames()
  }
  const soon = () => { timer ??= setTimeout(look, loaded === Infinity ? 100 : 700) }

  // Pages show their theme in various places, so any change may matter. Not the marks above, which would never end.
  new MutationObserver(soon).observe(document, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'theme', 'data-theme', 'data-color-mode'],
  })
  addEventListener('load', () => { loaded = performance.now(); soon() })
  document.addEventListener('visibilitychange', soon)
  // On a light system the engine darkens nothing, whatever the marks say.
  wanted.addEventListener('change', soon)
})()
