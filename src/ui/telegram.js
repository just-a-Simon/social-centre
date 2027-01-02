// Reads the unread chats of Telegram for the panel of the app, and one conversation for its small window, and sends what is
// written there through the page's own box. The page itself stays as it is.
//
// There are two versions of it, at /a/ and at /k/, and the site chooses. Both are open source: Ajaxy/telegram-tt and
// morethanwords/tweb. This relies on what their code calls things, not on words, which are translated. When Telegram
// changes, fix `VERSIONS`.
(() => {
  if (window.top !== window || window.opener || location.hostname !== 'web.telegram.org') return

  let { texts } = /*TEXTS*/{}
  addEventListener('social-centre-language', e => { ({ texts } = JSON.parse(e.detail)) })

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
      // One chat slides in over another, which is then not the open one any more.
      isOpen: id => {
        const shown = [...document.querySelectorAll('.MiddleHeader .ChatInfo .Avatar[data-peer-id]:not(.Transition_slide-from *)')]
        return shown.length > 0 && shown.every(e => e.dataset.peerId === id)
      },
      composer: '.messages-layout [id=editable-message-text][contenteditable=true]:not(.Transition_slide-from *)',
      // Something else would happen to the text there: a change of an old message, an answer, or a payment.
      occupied: '.messages-layout .ComposerEmbeddedMessage, .messages-layout .main-button:is(.paid, .has-paid-stars)',
      send: '.messages-layout .main-button.send:not([disabled], .Transition_slide-from *)',
      messages: '.messages-layout .MessageList .Message[data-message-id]:not(.Transition_slide-from *)',
      messageId: e => e.dataset.messageId,
      day: e => e.closest('.message-date-group')?.querySelector('.sticky-date')?.textContent.trim() ?? '',
      sticker: '.Sticker, .sticker, [class*=sticker i]',
      isMine: e => e.classList.contains('own'),
      body: '.text-content',
      author: '.sender-title',
      clock: e => read(e, '.message-time'),
      state: e => ({ pending: 'sending', succeeded: 'sent', read: 'read', failed: 'failed' })[e.querySelector('[data-testid=message-status]')?.dataset.status] ?? '',
      signs: [['🎬', '.media-inner video'], ['📷', '.media-inner img'], ['🎤', '.Audio'], ['📎', '.File']],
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
      isOpen: id => {
        const row = document.querySelector('a.chatlist-chat.active[href][data-peer-id]')
        const shown = [...document.querySelectorAll('.chat.active .bubble[data-peer-id]')]
        return row?.dataset.peerId === id && shown.every(e => e.dataset.peerId === id)
      },
      composer: '.chat.active .input-message-input[contenteditable=true]:not(.input-field-input-fake)',
      occupied: '.chat.active.is-helper-active',
      send: '.chat.active .btn-send.send',
      messages: '.chat.active .bubble[data-mid]:not(.service, .is-date, .is-sponsored)',
      messageId: e => e.dataset.mid,
      // Each message tells its own time.
      day: () => '',
      openId: () => document.querySelector('a.chatlist-chat.active[href][data-peer-id]')?.dataset.peerId ?? '',
      sticker: '.media-sticker-wrapper',
      isMine: e => e.classList.contains('is-out'),
      body: '.message',
      author: '.colored-name .peer-title',
      clock: e => e.dataset.timestamp ? new Date(e.dataset.timestamp * 1000).toLocaleTimeString(document.documentElement.lang || undefined, { hour: 'numeric', minute: '2-digit' }) : '',
      state: e => [['failed', 'is-error'], ['sending', 'is-sending'], ['read', 'is-read'], ['sent', 'is-sent']].find(([, name]) => e.classList.contains(name))?.[0] ?? '',
      signs: [['🎬', '.attachment video'], ['📷', '.attachment img'], ['🎤', 'audio-element'], ['📎', '.document-container']],
    },
  }
  const version = () => VERSIONS[location.pathname]
  /** Telegram has a lock of its own, and nothing behind it may be shown. The other version takes its list away. */
  const isLocked = () => document.querySelector('.passcode-lock-screen') !== null

  // Pictures of letters, which would read as strange signs, and words for screen readers only.
  const SILENT = '.tgico, .overlayed-icon, .icon, .sr-only, .MessageMeta, .Reactions, .time, .reactions, reactions-element, .reply, .document-container, audio-element'
  const SPOILER = '.spoiler, .bluff-spoiler, [data-entity-type=MessageEntitySpoiler]'
  /** What someone sees there, with pictures of emoji turned back into characters. */
  const words = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.data
    if (node.nodeType !== Node.ELEMENT_NODE || node.matches(SILENT)) return ''
    if (node.matches(SPOILER)) return '▒▒▒'
    const emoji = node.dataset.stickerEmoji ?? node.dataset.alt ?? (node.tagName === 'IMG' ? node.alt : undefined)
    return emoji ?? inside(node)
  }
  const inside = node => [...node.childNodes].map(words).join('')
  const read = (row, selector) => {
    const found = selector && row.querySelector(selector)
    return found ? inside(found).replace(/\s+/g, ' ').trim() : ''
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
  const pressRow = (page, row) => { if (row) press(page.button ? row.querySelector(page.button) : row) }
  const openChat = path => {
    const page = version(), [pathname, id] = path.split('#')
    if (!page || pathname !== location.pathname) return false
    // Whoever unlocks it finds the chat in the list.
    if (isLocked()) return true
    // What is on its way goes first: another chat in between would stop it.
    if (busy) {
      next = path
      return true
    }
    const row = rows(page).get(id)
    if (row) pressRow(page, row)
    else {
      // Far down in the list, so it is not drawn. Telegram looks at its address only when it starts.
      history.replaceState(null, '', path)
      location.reload()
    }
    return true
  }

  // ---------------------------------------------------------------- The small window of the app

  // Engines slow down the clocks of a page out of sight to about one tick in a second. The questions of the app come more
  // often, so they wake whoever has waited long enough; see `wake`.
  const sleepers = new Set()
  const wait = ms => new Promise(done => {
    const sleeper = { due: Date.now() + ms, done: () => { sleepers.delete(sleeper); done() } }
    sleepers.add(sleeper)
    setTimeout(sleeper.done, ms)
  })
  const wake = () => { for (const { due, done } of [...sleepers]) if (due <= Date.now()) done() }
  const until = async (test, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (test()) return true
    return Boolean(test())
  }
  const last = selector => [...document.querySelectorAll(selector)].at(-1)
  const composer = () => last(version().composer)

  const readMessages = page => [...document.querySelectorAll(page.messages)].slice(-40).map((e, i, all) => {
    const mine = page.isMine(e), signs = page.signs.filter(([, selector]) => e.querySelector(selector)).map(([sign]) => sign)
    const body = e.querySelector(page.body), said = body ? words(body).trim() : ''
    // Only under the last one, like in the other windows.
    const isLast = mine && !all.slice(i + 1).some(page.isMine)
    return { id: page.messageId(e), mine, author: mine ? '' : read(e, page.author), text: [signs[0], said].filter(Boolean).join('\n') || texts.message,
      time: page.clock(e), state: mine && (isLast || page.state(e) === 'failed') ? page.state(e) : '' }
  })

  // The editors may draw emoji as pictures without a name, and make marks such as **these** into a style. Neither counts.
  const bare = text => text.replace(/[\s\u200b-\u200d\u2060\ufeff\ufe0f*_~`|]+|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}/gu, '')
  const isWritten = (box, text) => bare(words(box)) === bare(text) && Boolean(words(box).trim()) === Boolean(text.trim())
  /** Puts `text` in place of all that is in the box. */
  const write = async (box, text) => {
    const ways = [
      () => {
        const data = new DataTransfer()
        data.setData('text/plain', text)
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
      },
      () => document.execCommand('insertText', false, text),
    ]
    for (const way of ways) {
      box.focus()
      getSelection().selectAllChildren(box)
      await wait(60) // The editor notices the selection a moment later.
      if (text) way()
      else document.execCommand('delete')
      if (await until(() => isWritten(box, text), 800)) return true
    }
    return false
  }
  /** Sends `text` to exactly this chat, or throws the name of a text that says why not. */
  const send = async (id, text) => {
    const page = version()
    if (!page.isOpen(id)) pressRow(page, rows(page).get(id))
    if (!await until(() => page.isOpen(id) && composer(), 10000)) throw new Error('not_opened')
    const box = composer(), isHere = () => page.isOpen(id) && composer() === box && box.isConnected
    if (document.querySelector(page.occupied)) throw new Error('not_ready')
    // What the user has begun to write there comes back afterwards.
    const draft = box.innerText.trim()
    try {
      if (!await write(box, text) || !await until(() => last(page.send), 2000)) throw new Error('text_refused')
      if (!isHere() || !isWritten(box, text) || document.querySelector(page.occupied)) throw new Error('text_refused')
      press(last(page.send))
      if (!await until(() => !box.isConnected || !words(box).trim(), 4000)) throw new Error('unsure')
    } finally {
      // Nor may ours stay there: it is back in the small window, and could be sent twice.
      if (isHere() && !isWritten(box, draft)) await write(box, draft)
    }
  }

  /** What became of each message, by its key. */
  const sent = new Map()
  // The chat that was chosen while something was on its way to another one.
  let queue = [], busy = false, next = null
  const sendAll = async () => {
    busy = true
    for (let job; job = queue.shift();) {
      try {
        await send(job.id, job.text)
        sent.set(job.key, ['sent', '', ''])
      } catch (e) {
        // Those after it to the same person come back as well, or they would arrive without what they follow.
        for (const { key } of [job, ...queue.filter(({ id }) => id === job.id)]) sent.set(key, ['failed', texts[e.message] ?? texts.unsure, e.message])
        queue = queue.filter(({ id }) => id !== job.id)
      }
    }
    busy = false
    const path = next
    next = null
    if (path) openChat(path)
  }

  /*ARCHIVE*/

  // ---------------------------------------------------------------- Copies of conversations

  /** A preview of a link comes later than the message, and changes by itself. */
  const MORE = '.webpage, .WebPage, .web'
  const textOf = body => {
    const copy = body.cloneNode(true)
    for (const e of copy.querySelectorAll(MORE)) e.remove()
    return words(copy).replace(/[^\S\n]+/g, ' ').trim()
  }
  const openId = page => {
    if (page.openId) return page.openId()
    return document.querySelector('.MiddleHeader .ChatInfo .Avatar[data-peer-id]:not(.Transition_slide-from *)')?.dataset.peerId ?? ''
  }
  const mediaOf = (page, e) => {
    const found = [...e.querySelectorAll('canvas, img, video')].filter(m => {
      const { width, height } = m.getBoundingClientRect()
      return Math.min(width, height) >= 60 && !m.closest('.Avatar, .avatar, .reply, .EmbeddedMessage') && !m.closest(MORE)
    })
    const isSticker = m => m.closest(page.sticker) !== null
    // The same picture is often there twice: as a blurred one that is small, and in full.
    const full = found.filter(m => m.tagName === 'VIDEO' || (m.tagName === 'IMG' && m.naturalWidth > 90) || (m.tagName === 'CANVAS' && isSticker(m)))
    const one = full.some(m => m.tagName !== 'CANVAS') ? full.filter(m => m.tagName !== 'CANVAS') : full
    return one.map(m => {
      const kind = isSticker(m) ? 'sticker' : m.tagName === 'VIDEO' ? 'video' : 'image'
      return m.tagName === 'CANVAS' ? { kind, canvas: m } : { kind, url: m.currentSrc || m.src, poster: m.poster || undefined }
    }).filter(({ canvas, url }) => canvas || url)
  }
  const boxOf = page => {
    for (let e = document.querySelector(page.messages)?.parentElement; e; e = e.parentElement)
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
    return null
  }
  const readTalk = () => {
    const page = version()
    if (!page || isLocked()) return null
    const id = openId(page)
    if (!id || !page.isOpen(id)) return null
    let day, author = ''
    const messages = [...document.querySelectorAll(page.messages)].flatMap(e => {
      const number = page.messageId(e), mine = page.isMine(e), list = []
      const date = page.day(e)
      if (date && date !== day) list.push({ note: day = date })
      // One that is still on its way has no number of its own yet.
      if (!/^\d+$/.test(number) || ['sending', 'failed'].includes(page.state(e))) return list
      const body = e.querySelector(page.body)
      author = mine ? '' : read(e, page.author) || author
      const signs = page.signs.filter(([, selector]) => e.querySelector(selector)).map(([sign]) => sign)
      list.push({ id: number, mine, author, text: (body ? textOf(body) : '') || signs[0] || '', time: page.clock(e), media: mediaOf(page, e),
        stamp: e.dataset.timestamp ? e.dataset.timestamp * 1000 : undefined })
      return list
    })
    const row = rows(page).get(id)
    return { id: `${location.pathname}#${id}`, path: `${location.pathname}#${id}`, name: row ? read(row, page.name) : '',
      messages: addStamps(messages, document.documentElement.lang || navigator.language) }
  }
  const scrollTalk = to => {
    const page = version(), box = page && boxOf(page)
    if (box) box.scrollTop = to === 'end' ? box.scrollHeight : to
  }
  answerArchive({
    isPart: true,
    account: () => {
      if (!version() || isLocked()) return ''
      // Each account of several has a number in the address.
      const slot = new URLSearchParams(location.search).get('account') ?? '1'
      for (const key of slot === '1' ? ['account1', 'user_auth'] : ['account' + slot]) {
        try {
          const { userId, id } = JSON.parse(localStorage.getItem(key)) ?? {}
          if (userId ?? id) return String(userId ?? id)
        } catch {}
      }
      return ''
    },
    listed: () => (readUnread() ?? []).map(chat => ({ ...chat, id: chat.path })),
    read: readTalk,
    isAtEnd: () => {
      const page = version(), box = page && boxOf(page)
      return !box || box.scrollHeight - box.scrollTop - box.clientHeight < 5
    },
    showLatest: () => scrollTalk('end'),
    showOlder: () => scrollTalk(0),
    nudge: () => scrollTalk(200),
  })

  let asked = 0
  addEventListener('social-centre-talk', ({ detail }) => {
    asked = Date.now()
    wake()
    const page = version(), id = detail.path.split('#')[1]
    if (!page || (!isLocked() && !rows(page).size)) return
    const ready = !isLocked() && page.isOpen(id)
    detail.talk = { ready, writable: ready && Boolean(composer()), asks: isLocked(), reason: '', messages: ready ? readMessages(page) : [],
      said: [...sent].map(([key, now]) => [key, ...now]) }
  })
  addEventListener('social-centre-say', ({ detail: { path, text, key }, detail }) => {
    const page = version(), id = path.split('#')[1]
    if (!page || isLocked() || !text.trim() || !(page.isOpen(id) || rows(page).has(id))) return
    detail.taken = true
    if (sent.has(key)) return
    for (const old of [...sent.keys()].slice(0, -30)) sent.delete(old)
    sent.set(key, ['waiting', '', ''])
    queue.push({ id, text: text.trim(), key })
    if (!busy) sendAll()
  })

  addEventListener('social-centre-unread', ({ detail }) => { detail.chats = readUnread() })
  addEventListener('social-centre-open', ({ detail }) => { detail.opened = openChat(detail.path) })

  // One of the versions changes its list only together with a picture, and a page out of sight draws none, so what is new
  // would not get there. About once in a second is enough for that, unless someone is writing in the small window.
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
  const drawLater = () => { if (document.hidden && waiting.size) timer ??= setTimeout(draw, Date.now() - asked < 3000 ? 40 : 1000) }
  window.requestAnimationFrame = callback => {
    const id = ask.call(window, time => { waiting.delete(id); callback(time) })
    waiting.set(id, callback)
    drawLater()
    return id
  }
  window.cancelAnimationFrame = id => { waiting.delete(id); cancel.call(window, id) }
  document.addEventListener('visibilitychange', drawLater)
})()
