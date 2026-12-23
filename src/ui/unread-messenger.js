// Chats with unread messages: their names are bold in Facebook's own list.
(() => {
  if (document.querySelector('input[name=pass]')) return ''
  const chats = [...document.querySelectorAll('[role=navigation] [role=grid] a[href*="/t/"]')]
  if (!chats.length) return null
  const unread = chats.filter(chat => {
    const name = [...chat.querySelectorAll('[dir=auto]')].find(e => !e.querySelector('[dir=auto]'))
    return name && Number(getComputedStyle(name.querySelector('span') ?? name).fontWeight) >= 600
  })
  return String(new Set(unread.map(chat => chat.pathname)).size || '')
})()
