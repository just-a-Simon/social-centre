// Reads the unread chats of Telegram for the panel of the app, and goes to one of them. The page itself stays as it is.
//
// There are two versions of it, at /a/ and at /k/, and the site chooses. Both are open source: Ajaxy/telegram-tt and
// morethanwords/tweb. This relies on what their code calls things, not on words, which are translated. When Telegram
// changes, fix `VERSIONS`.
(() => {
  if (window.top !== window || window.opener || location.hostname !== 'web.telegram.org') return

  const VERSIONS = {
    '/a/': {
      rows: '.Chat[data-testid^=chat-item-]:not(.community)',
      idOf: row => row.dataset.testid.replace('chat-item-', ''),
      name: '.info .title .fullName',
      time: '.LastMessageMeta .time',
      unread: '.subtitle [data-testid=chat-unread]',
      mention: '.subtitle [data-testid=chat-mention]',
      isMuted: row => row.querySelector('.info-row > .icon-muted') !== null,
      text: '.subtitle .last-message',
      typing: '.subtitle .typing-status',
      draft: '.subtitle .draft',
      button: '.ListItem-button',
    },
    '/k/': {
      // Not the topics of a group, nor the archive.
      rows: 'a.chatlist-chat[href][data-peer-id]:not([data-thread-id], [data-is-all-chats], [data-community-dialog], [data-filter-id="1"] *)',
      idOf: row => row.dataset.peerId,
      name: '.user-title .peer-title',
      time: '.message-time',
      unread: '.dialog-subtitle-badge-unread.is-visible:not(.backwards)',
      mention: '.dialog-subtitle-badge-mention.is-visible:not(.backwards)',
      isMuted: row => row.matches('.is-muted:not(.backwards)'),
      text: '.dialog-subtitle .row-subtitle',
      typing: '.dialog-subtitle .user-typing',
      draft: '.dialog-subtitle .row-subtitle > .danger',
    },
  }
  const version = () => VERSIONS[location.pathname]
  /** Telegram has a lock of its own, and nothing behind it may be shown. The other version takes its list away. */
  const isLocked = () => document.querySelector('.passcode-lock-screen') !== null

  // Pictures of letters, which would read as strange signs, and words for screen readers only.
  const SILENT = '.tgico, .overlayed-icon, .icon, .sr-only'
  const SPOILER = '.spoiler, .bluff-spoiler, [data-entity-type=MessageEntitySpoiler]'
  /** What someone sees there, with pictures of emoji turned back into characters. */
  const words = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.data
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(SILENT)) return ''
    if (node.matches(SPOILER)) return '▒▒▒'
    const emoji = node.dataset.stickerEmoji ?? node.dataset.alt ?? (node.tagName === 'IMG' ? node.alt : undefined)
    return emoji ?? [...node.childNodes].map(words).join('')
  }
  const read = (row, selector) => {
    const found = selector && row.querySelector(selector)
    return found ? words(found).replace(/\s+/g, ' ').trim() : ''
  }
  const isShown = row => row.getClientRects().length > 0
  const rows = ({ rows, idOf }) => new Map([...document.querySelectorAll(rows)].filter(isShown).map(row => [idOf(row), row]))

  // While someone is typing, the list says so in place of their message.
  const said = new Map()
  /** Null until Telegram has drawn its list. Chats that are muted are left out, unless someone has named us there. */
  const readUnread = () => {
    const page = version()
    if (!page || isLocked()) return null
    const all = rows(page)
    if (!all.size) return null
    for (const id of said.keys()) if (!all.has(id)) said.delete(id)
    return [...all].filter(([, row]) => row.querySelector(page.mention) || (row.querySelector(page.unread) && !page.isMuted(row))).map(([id, row]) => {
      // A draft of ours hides the message as well, and nothing tells what it was.
      if (!row.querySelector(page.typing)) said.set(id, row.querySelector(page.draft) ? '' : read(row, page.text))
      return { name: read(row, page.name), texts: [said.get(id)].filter(Boolean), time: read(row, page.time), path: `${location.pathname}#${id}` }
    })
  }

  /** Telegram acts when a button of the mouse goes down, and a click alone does nothing. */
  const press = e => {
    for (const type of ['mousedown', 'mouseup', 'click'])
      e.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, detail: 1 }))
  }
  const openChat = path => {
    const page = version(), [pathname, id] = path.split('#')
    if (!page || pathname !== location.pathname) return false
    // Whoever unlocks it finds the chat in the list.
    if (isLocked()) return true
    const row = rows(page).get(id)
    if (row) press(page.button ? row.querySelector(page.button) : row)
    else {
      // Far down in the list, so it is not drawn. Telegram looks at its address only when it starts.
      history.replaceState(null, '', path)
      location.reload()
    }
    return true
  }

  addEventListener('social-centre-unread', ({ detail }) => { detail.chats = readUnread() })
  addEventListener('social-centre-open', ({ detail }) => { detail.opened = openChat(detail.path) })

  // One of the versions changes its list only together with a picture, and a page out of sight draws none, so what is new
  // would not get there. About once in a second is enough for that.
  const { requestAnimationFrame: ask, cancelAnimationFrame: cancel } = window
  const waiting = new Map()
  let timer
  const draw = () => {
    timer = undefined
    if (!document.hidden) return
    const now = [...waiting]
    waiting.clear()
    for (const [id, callback] of now) {
      cancel.call(window, id)
      try { callback(performance.now()) } catch (error) { reportError(error) }
    }
  }
  const drawLater = () => { if (document.hidden && waiting.size) timer ??= setTimeout(draw, 1000) }
  window.requestAnimationFrame = callback => {
    const id = ask.call(window, time => { waiting.delete(id); callback(time) })
    waiting.set(id, callback)
    drawLater()
    return id
  }
  window.cancelAnimationFrame = id => { waiting.delete(id); cancel.call(window, id) }
  document.addEventListener('visibilitychange', drawLater)
})()
