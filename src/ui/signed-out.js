// Whether nobody is signed in: the page asks for a password or offers to sign in.
// Null while it is still loading.
(() => {
  if (document.readyState !== 'complete' || !document.body) return null
  // Between two steps, such as a code from a message: another app may be needed to finish.
  if (/\/(checkpoint|two_step_verification|two_factor|challenge)\b/.test(location.pathname)) return false
  // These two draw their buttons only once someone looks, but they say it themselves.
  if (/(^|\.)youtube\.com$/.test(location.hostname)) return window.ytcfg?.get?.('LOGGED_IN') === false
  if (/(^|\.)pinterest\.com$/.test(location.hostname)) {
    return [...document.scripts].some(s => s.textContent.includes('"is_authenticated":false'))
  }
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
  // Two fields mean a change of the password or a new account.
  const passwords = [...document.querySelectorAll('input[type=password]')].filter(visible)
  if (passwords.length === 1 && passwords[0].autocomplete !== 'new-password') return true
  if ([...document.querySelectorAll('input[autocomplete~=username]')].some(visible)) return true
  if (/^\/(login|signin|uas\/login)\b/.test(location.pathname)) return true
  // WhatsApp's screen with the QR code.
  if (document.querySelector('[data-testid^=link_device_qr]')) return true
  const offer = /^(log ?in|sign ?in|zaloguj( się)?)$/i
  return [...document.querySelectorAll('a, button, [role=button]')]
    .some(e => offer.test((e.textContent || e.ariaLabel || '').trim()) && visible(e))
})()
