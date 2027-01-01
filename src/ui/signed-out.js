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
    // Facebook's public pages have two of these: one at the top and one in a window.
    if (/(^|\.)facebook\.com$/.test(location.hostname) && [...document.querySelectorAll('input[name=pass]')].some(visible)) return true
    // Two fields mean a change of the password or a new account.
    const passwords = [...document.querySelectorAll('input[type=password]')].filter(visible)
    if (passwords.length === 1 && passwords[0].autocomplete !== 'new-password') return true
    if ([...document.querySelectorAll('input[autocomplete~=username]')].some(visible)) return true
    if (/^\/(login|signin|uas\/login|authwall)\b/.test(location.pathname)) return true
    // WhatsApp's screen with the QR code.
    if (document.querySelector('[data-testid^=link_device_qr]')) return true
    // Those of Telegram, in both of its versions: a QR code, or the number of a phone.
    if (location.hostname === 'web.telegram.org') {
      return [...document.querySelectorAll('#auth-pages, #auth-qr-form, #auth-phone-number-form')].some(visible)
    }
    // The buttons of Reddit, TikTok and Twitch say what they are in every language.
    const button = '#login-button, #header-login-button, #top-right-action-bar-login-button, [data-a-target=login-button]'
    if ([...document.querySelectorAll(button)].some(visible)) return true
    // People post links with such names too. Those lead to other sites, some through l.facebook.com and the like.
    const site = host => host.split('.').slice(-2).join('.')
    const ours = e => !/^https?:$/.test(e.protocol)
      || (site(e.hostname) === site(location.hostname) && !/^(l|lm|out)\./.test(e.hostname))
    const label = e => (e.textContent || e.ariaLabel || '').trim()
    // A link to the sign-in page, whatever it is called. Only at the top of the page: elsewhere anyone may have
    // posted it, and in a menu it may add another account. Instagram and Threads do not mark their top.
    const signIn = /^\/((accounts|auth|users?)\/)?(log[-_]?in|sign[-_]?in)(\/[a-z]{2})?\/?$/i
    const top = /(^|\.)(instagram|threads)\.com$/.test(location.hostname) ? '*' : 'header, nav, [role=banner], [role=navigation]'
    const content = 'main, article, dialog, [role=main], [role=article], [role=dialog], [role=menu]'
    const leadsToSignIn = e => signIn.test(e.pathname) && !/\badd/i.test(e.search) && !/\w[./]\w/.test(label(e))
      && e.closest(top) && !e.closest(content)
    if ([...document.querySelectorAll('a[href]')].some(e => leadsToSignIn(e) && ours(e) && visible(e))) return true
    // Last, words, for buttons that say nothing else. Only those that mean nothing but signing in: "Se connecter" is
    // also LinkedIn's "Connect", and "Anmelden" may be for a newsletter. A missing one only keeps the page open.
    const offer = new RegExp(`^(${[
      'log ?in', 'sign ?in', 'zaloguj( się)?', 'einloggen', 'inloggen', 'logga in', 'logg inn', 'log ind', 'kirjaudu sisään',
      'iniciar sesión', 'iniciar sessão', 'bejelentkezés', 'giriş yap', 'oturum aç',
    ].join('|')})$`, 'i')
    return [...document.querySelectorAll('a, button, [role=button]')].some(e => offer.test(label(e)) && ours(e) && visible(e))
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
  // Many people watch YouTube without an account. A video stays, and sleeps like any other page.
  if (/(^|\.)youtube\.com$/.test(location.hostname) && /^\/(watch$|(shorts|live)\/.)/.test(location.pathname)) return null
  // Something plays, or a window is open where someone may be signing in; `keeps-awake.js` knows.
  if (window[Symbol.for('social-centre-awake')]?.()) return null
  return anyUnfinished(document) ? null : true
})()
