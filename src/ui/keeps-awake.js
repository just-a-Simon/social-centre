// Remembers for `may-sleep.js` what cannot be found in the page: players such as `new Audio()`, and open windows.
(() => {
  // Frames of other sites, such as captchas, are left alone: nobody could ask them anyway.
  try { if (!top.document) return } catch { return }
  const ENDS = ['pause', 'ended', 'error', 'emptied']
  const media = new Set(), sources = new Set(), windows = new Set()
  const isAudible = m => !m.paused && !m.ended && !m.error && !m.muted && m.volume > 0
  const { play } = HTMLMediaElement.prototype
  HTMLMediaElement.prototype.play = function () {
    if (!media.has(this)) {
      media.add(this)
      const forget = () => {
        // It may have been started again before this is called.
        if (!this.paused && !this.ended && !this.error) return
        media.delete(this)
        for (const name of ENDS) this.removeEventListener(name, forget)
      }
      for (const name of ENDS) this.addEventListener(name, forget)
    }
    return Reflect.apply(play, this, arguments)
  }
  for (const { prototype } of [window.AudioBufferSourceNode, window.OscillatorNode].filter(Boolean)) {
    const { start } = prototype
    prototype.start = function () {
      Reflect.apply(start, this, arguments)
      sources.add(this)
      this.addEventListener('ended', () => sources.delete(this), { once: true })
    }
  }
  const { open } = window
  window.open = function () {
    const opened = Reflect.apply(open, this, arguments)
    for (const w of windows) if (w.closed) windows.delete(w)
    if (opened) windows.add(opened)
    return opened
  }
  Object.defineProperty(window, Symbol.for('social-centre-awake'), {
    value: () => {
      if ([...media].some(isAudible) || [...sources].some(s => s.context.state === 'running')) return 'media'
      // Someone may be signing in there, and this page waits for the result.
      return [...windows].some(w => !w.closed) ? 'window' : ''
    },
  })
})()
