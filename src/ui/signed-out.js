// Whether nobody is signed in: the page asks for a password or offers to sign in.
// Null while that is unknown: the page is still loading, or closing it would lose something.
(() => {
  if (document.readyState !== 'complete' || !document.body) return null
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
  const signedOut = () => {
    // Between two steps, such as a code from a message: another app may be needed to finish.
    if (/\/(checkpoint|two_step_verification|two_factor|challenge)\b/.test(location.pathname)) return false
    // These two draw their buttons only once someone looks, but they say it themselves.
    if (/(^|\.)youtube\.com$/.test(location.hostname)) return window.ytcfg?.get?.('LOGGED_IN') === false
    if (/(^|\.)pinterest\.com$/.test(location.hostname)) {
      return [...document.scripts].some(s => s.textContent.includes('"is_authenticated":false'))
    }
    // Two fields mean a change of the password or a new account.
    const passwords = [...document.querySelectorAll('input[type=password]')].filter(visible)
    if (passwords.length === 1 && passwords[0].autocomplete !== 'new-password') return true
    if ([...document.querySelectorAll('input[autocomplete~=username]')].some(visible)) return true
    if (/^\/(login|signin|uas\/login)\b/.test(location.pathname)) return true
    // WhatsApp's screen with the QR code.
    if (document.querySelector('[data-testid^=link_device_qr]')) return true
    const offer = /^(log ?in|sign ?in|zaloguj( się)?)$/i
    // People post links with such names too. Those lead to other sites, some through l.facebook.com and the like.
    const site = host => host.split('.').slice(-2).join('.')
    const ours = e => !/^https?:$/.test(e.protocol)
      || (site(e.hostname) === site(location.hostname) && !/^(l|lm|out)\./.test(e.hostname))
    return [...document.querySelectorAll('a, button, [role=button]')]
      .some(e => offer.test((e.textContent || e.ariaLabel || '').trim()) && ours(e) && visible(e))
  }
  // Text that the user has typed, or a code that they may have gone to look for.
  // What was searched for is in the address, so it is not lost.
  const search = '[type=search], [role=searchbox], [role=search] *, [name=q], [name=search_query]'
  const other = /^(hidden|checkbox|radio|button|submit|reset|image|range|color)$/
  const unfinished = e => {
    if (e.isContentEditable) return e.textContent.trim() !== ''
    if (!e.matches('input, textarea') || other.test(e.type) || e.readOnly || e.disabled || e.matches(search)) return false
    return e.value !== '' || e.autocomplete === 'one-time-code'
  }
  const anyUnfinished = root => [...root.querySelectorAll('*')]
    .some(e => (unfinished(e) && visible(e)) || (e.shadowRoot && anyUnfinished(e.shadowRoot)))
  if (!signedOut()) return false
  // Something plays, or a window is open where someone may be signing in; `keeps-awake.js` knows.
  if (window[Symbol.for('social-centre-awake')]?.()) return null
  return anyUnfinished(document) ? null : true
})()
