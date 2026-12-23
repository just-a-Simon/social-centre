((host, username, password) => {
  if (location.protocol !== 'https:' || location.hostname !== host) return 0
  const visible = e => !e.disabled && !e.readOnly && e.getClientRects().length > 0
  const find = s => [...document.querySelectorAll(s)].find(visible)
  // Frameworks such as React only notice values set through the native setter.
  const set = (e, value) => {
    if (!e || !value) return 0
    e.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, value)
    e.dispatchEvent(new Event('input', { bubbles: true }))
    e.dispatchEvent(new Event('change', { bubbles: true }))
    return 1
  }
  const user = find('input[autocomplete~="username"], input[name="email"], input[name="username"], input[type="email"]')
  const pass = find('input[type="password"]:not([autocomplete="new-password"])')
  return set(user, username) + set(pass, password)
})(.../*ARGS*/)
