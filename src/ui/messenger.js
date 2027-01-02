// Our own Messenger. `chats.js` draws it; this reads Facebook's page and acts on it.
//
// Selectors rely on roles and data attributes, not on class names (which change with every
// release) or on labels (which are translated). When Facebook changes, fix `readChats`,
// `readUnread`, `readHeader`, `readMessages`, `STATES` and, in `chats.js`, `send`.
(() => {
  if (window.top !== window || window.opener || location.hostname !== 'www.facebook.com') return

  // ---------------------------------------------------------------- Staying in Messenger

  const PATHS = /*PATHS*/[] // Sign-in pages and calls, from `services.rs`.
  const HOME = '/messages/'
  const allowed = url => /^(www\.)?facebook\.com$/.test(url.hostname)
    && (url.pathname.startsWith('/messages') || url.pathname.includes('/dialog/oauth') || PATHS.some(p => url.pathname.startsWith(p)))
  /** Signed in, but on some other part of Facebook. */
  const astray = () => /(^|; )c_user=/.test(document.cookie) && !allowed(location) && !document.querySelector('input[name=pass]')
  let place = HOME
  const comeBack = () => {
    // In case Facebook insists on another page, do not fight it all the time.
    const KEY = 'social-centre-return', now = Date.now()
    if (now - sessionStorage.getItem(KEY) < 5000) return
    sessionStorage.setItem(KEY, now)
    location.replace(place)
  }
  // Before Facebook's page is even drawn.
  if (astray()) comeBack()

  /*CHATS*/

  // ---------------------------------------------------------------- Reading the page

  const isEmoji = img => /emoji/.test(img.src) || (img.alt && img.getBoundingClientRect().width <= 32 && !/^(blob|data):/.test(img.src) && /\p{Extended_Pictographic}/u.test(img.alt))
  const plain = node => node ? rich(node).replace(/\s+/g, ' ').trim() : ''
  /** Innermost elements that hold user-visible text. */
  const textsIn = root => all('[dir=auto]', root).filter(e => !e.querySelector('[dir=auto]'))

  // Rows are read again only after they change. Facebook empties rows that are scrolled far
  // away but keeps their boxes, so what was in them is remembered.
  const ROW = '[data-virtualized]'
  const seen = new WeakMap(), fresh = new WeakSet()
  const readRows = (root, parse) =>
    all(ROW, root).flatMap(row => {
      if (!fresh.has(row)) {
        const found = parse(row)
        if (found.length || !seen.has(row)) seen.set(row, found)
        fresh.add(row)
      }
      return seen.get(row)
    })
  const changed = node => {
    const row = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest(ROW)
    if (row) fresh.delete(row)
  }

  // The list knows people by nickname only. Their real names appear inside the conversation,
  // so they are remembered, by the page, once it has been opened.
  // Kept for each account, so that the next one does not get them.
  const ACCOUNT = document.cookie.match(/(?:^|; )c_user=(\d+)/)?.[1] ?? ''
  const NAMES = `social-centre-names-${ACCOUNT}`
  // Older versions did not note whose names these were. They are learned again.
  localStorage.removeItem('social-centre-names')
  let names = {}
  try { names = JSON.parse(localStorage.getItem(NAMES)) ?? {} } catch {}
  const letters = text => text.replace(/[^\p{L}\p{N}]/gu, '')
  const spaced = text => ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
  const logLabel = () => log()?.getAttribute('aria-label') ?? ''
  /** "Messages in conversation with Anna", as in Polish and English. */
  const endsWithNick = chat => Boolean(letters(chat.nick)) && letters(logLabel()).endsWith(letters(chat.nick))
  /** Whether the conversation on the page is this chat's: it changes a moment after the address. */
  const shows = chat => {
    if (!chat) return false
    const last = chats.filter(endsWithNick)
    // Other languages may put the name elsewhere.
    const label = spaced(logLabel())
    const found = last.length ? last : chats.filter(c => letters(c.nick) && label.includes(spaced(c.nick)))
    // "Anna Nowak" is not "Nowak". Two names that have nothing in common tell nothing: one may be a word of the label.
    const longest = found.map(c => spaced(c.nick)).sort((a, b) => b.length - a.length)[0]
    return Boolean(longest) && spaced(chat.nick) === longest && (last.length > 0 || found.every(c => longest.includes(spaced(c.nick))))
  }
  const learnName = (chat, messages) => {
    // Only a private chat has a link to a profile in its header.
    if (!shows(chat) || !all('a[href]', main()).some(a => a.querySelector('h3'))) return
    const name = messages.findLast(m => m.name)?.name
      // "Write to: Anna Nowak". Where the name does not come last, this could be anything.
      ?? (endsWithNick(chat) ? composer()?.getAttribute('aria-label')?.split(': ').slice(1).join(': ').trim() : '')
    if (!name || names[chat.id] === name) return
    names[chat.id] = name
    localStorage.setItem(NAMES, JSON.stringify(names))
    view.later()
  }

  let chats = []
  const CHAT = /^\/messages\/(?:e2ee\/)?t\/([^/]+)/
  const chatId = path => path.match(CHAT)?.[1] ?? ''
  const chatList = () => all('[role=navigation] [role=grid]').find(g => g.querySelector('a[href*="/messages/"]'))

  // The top of the list, shown at once on the next start. Only names and addresses:
  // what people write must not end up in another place on the disk.
  const CHATS = `social-centre-chats-${ACCOUNT}`
  let kept = [], keptText = ''
  try { kept = JSON.parse(localStorage.getItem(CHATS)) ?? [] } catch {}
  kept = kept.map(c => ({ ...c, snippet: '', time: '', unread: false, online: false }))
  const keepChats = chats => {
    const text = JSON.stringify(chats.slice(0, 20).map(c => ({ id: c.id, nick: c.nick, path: pathOf(c) })))
    if (text !== keptText) localStorage.setItem(CHATS, keptText = text)
  }

  const readChats = () => {
    const chats = new Map()
    const parse = row => all('a[href*="/messages/"]', row).flatMap(link => {
      const id = chatId(new URL(link.href, location.href).pathname)
      const [title, ...rest] = textsIn(link)
      if (!id || !title) return []
      const time = link.querySelector('abbr')
      const snippet = rest.find(e => !e.querySelector('abbr') && !e.closest('abbr') && !/^[·\s]*$/.test(plain(e)))
      let photo = link.querySelector('img, image')
      while (photo && photo !== link && !photo.parentElement.contains(title)) photo = photo.parentElement
      return [{
        id, link, row,
        nick: plain(title),
        snippet: plain(snippet),
        time: plain(time),
        unread: Number(getComputedStyle(title.querySelector('span') ?? title).fontWeight) >= 600,
        // Next to the photo there is a hidden "Active now".
        online: Boolean(photo?.textContent.trim()),
      }]
    })
    const grid = chatList()
    if (grid) for (const chat of readRows(grid, parse)) if (!chats.has(chat.id)) chats.set(chat.id, chat)
    if (chats.size) keepChats([...chats.values()])
    return (chats.size ? [...chats.values()] : kept).map(c => ({ ...c, name: names[c.id] ?? c.nick }))
  }

  /** For the list of unread messages of all services. Null until Facebook has drawn its list. */
  const readUnread = () => {
    const list = onMessages() && chatList()
    if (!list) return null
    // That a chat is unread may be only a matter of its looks, which nobody tells us about.
    for (const row of all(ROW, list)) fresh.delete(row)
    const chats = readChats().filter(c => c.link)
    // Of an encrypted chat there may be nothing to show.
    return chats.length ? chats.filter(c => c.unread).map(c => ({ name: c.name, texts: [c.snippet].filter(Boolean), time: c.time, path: pathOf(c) })) : null
  }
  const pathOf = chat => chat.link ? new URL(chat.link.href, location.href).pathname : chat.path

  const main = () => document.querySelector('[role=main]')
  const log = () => main()?.querySelector('[role=log]')
  const composer = () => main()?.querySelector('[role=textbox][contenteditable=true]')

  const readHeader = () => {
    const end = log()
    const title = all('h3', main() ?? document.createElement('div')).find(h =>
      h.getBoundingClientRect().width > 1 && (!end || h.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING))
    if (!title) return null
    const box = title.closest('a, [role=button]') ?? title.parentElement.parentElement
    const status = textsIn(box).find(e => !title.contains(e) && plain(e))
    return { name: plain(title), status: plain(status) }
  }

  const NOT_CONTENT = 'h4, h5, [role=toolbar], [role=button]'

  // What the page says about our message. Only here do labels matter; one that is not known shows nothing.
  // Failures go first: "Nie wysłano" is not "Wysłano". The German, Hungarian and Greek ones are names quoted in
  // Facebook's help, not seen on the page, so they must match exactly. Do not guess others: that help itself uses
  // several words for one state.
  const STATES = [
    ['failed', /^(nie (udało się )?(wysła|dostarcz)|błąd|(message )?(not (sent|delivered)|failed)|(couldn.?t|could not|can.?t|unable to) (send|deliver))/i],
    ['sending', /^(wysyłanie|sending)/i],
    ['read', /^(wyświetlon|odczytan|seen|read|(gesehen|látta|διαβάστηκε)$)/i],
    ['delivered', /^(dostarczon|delivered|(zugestellt|kézbesítve|παραδόθηκε)$)/i],
    ['sent', /^((wysłano|sent)(?=$|[\s·.,:]*($|\d|przed|teraz|o |just|at |now|a ))|(gesendet|elküldve|στάλθηκε)$)/i],
  ]
  /** How far our message got, or '' when the page does not say. `bubble` is its line. */
  const readState = (e, bubble) => {
    const below = n => Boolean(bubble.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING) && !bubble.contains(n)
    const words = [
      ...all('[aria-label], [title], svg title', e).filter(n => !n.closest('h4, h5, [role=toolbar], a'))
        .map(n => n.getAttribute('aria-label') || n.getAttribute('title') || (n.tagName === 'title' ? n.textContent : '')),
      // The line above holds a hidden "Wysłano" ("You sent") for every message of ours.
      ...all('*', e).filter(n => !n.children.length && below(n) && !n.closest('h4, h5, [role=toolbar]')).map(plain),
    ].map(t => t.trim()).filter(t => t && t.length < 80)
    const state = STATES.find(([, test]) => words.some(t => test.test(t)))?.[0]
    // A tiny photo of everyone who has read up to here.
    const reader = all('img, image', e).some(i => {
      const { width } = i.getBoundingClientRect()
      return below(i) && width >= 10 && width < 20 && !isEmoji(i)
    })
    return state === 'failed' ? state : reader ? 'read' : state ?? ''
  }
  const readMessage = e => {
    // "At 12:34, Anna Nowak: see you tomorrow"
    const label = e.getAttribute('aria-label') ?? ''
    const [, time = '', called = '', summary = ''] =
      label.match(/(\d{1,2}[:.]\d{2}(?:\s?[AP]M)?)[^,:]*,\s*([^:]*(?::[^\s][^:]*)*):\s+([\s\S]*)/i) ?? []
    const author = called.trim() // French has a space before the colon.
    const own = e.getBoundingClientRect()
    // Lines above and below the bubble hold the author and "Sent", "Delivered" or "Seen".
    // The bubble shares its line with the toolbar for reacting, except while being sent.
    let line = e.querySelector('[role=toolbar]')
    while (line && line !== e && line.getBoundingClientRect().width < own.width * 0.9) line = line.parentElement
    const found = textsIn(line ?? e).filter(t => !t.closest(NOT_CONTENT) && plain(t))
    const bodies = line ? found : found.slice(0, 1)
    const media = all('img, video', line ?? e).filter(m => {
      const { width, height } = m.getBoundingClientRect()
      return Math.min(width, height) >= 40 && !(m.tagName === 'IMG' && isEmoji(m))
    })
    const rtl = getComputedStyle(e).direction === 'rtl'
    const avatar = all('img', e).find(i => {
      const { width, left, right } = i.getBoundingClientRect()
      return width >= 20 && width < 40 && (rtl ? own.right - right : left - own.left) < 40 && !isEmoji(i)
    })
    // Ours are aligned to the end of the line. What the page calls us, such as "You", depends on its language.
    const wide = bodies[0]?.parentElement.getBoundingClientRect().width >= own.width * 0.9
    const box = ((wide ? bodies[0] : bodies[0]?.parentElement) ?? media[0] ?? all('[role=button]', e)[0])?.getBoundingClientRect()
    const atLeft = box ? box.left - own.left : 0, atRight = box ? own.right - box.right : 0
    // Only others have a photo, or their name in the heading; ours says "You sent".
    const theirs = author && (avatar || all('h4, h5', e).some(h => plain(h) === author))
    const mine = /^(Ty|You)$/.test(author) || (!theirs && (rtl ? atLeft < atRight : atRight < atLeft))
    const bubble = line ?? bodies[0]
    return {
      element: e, mine, time, author, summary,
      state: mine && bubble ? readState(e, bubble) : '',
      name: avatar?.alt.trim() ?? '',
      text: bodies.map(rich),
      media: media.map(m => m.tagName === 'VIDEO'
        ? { video: m.currentSrc || m.src, poster: m.poster }
        : { image: m.currentSrc || m.src }).filter(m => m.image || m.video),
    }
  }
  const readMessages = () => {
    const root = log()
    if (!root) return []
    return readRows(root, row => all('[data-scope]', row).flatMap(e => {
      if (e.parentElement.closest('[data-scope]') && row.contains(e.parentElement.closest('[data-scope]'))) return []
      if (e.hasAttribute('aria-roledescription')) return [readMessage(e)]
      // Of the rest only dates matter.
      const date = e.matches('[data-scope*=date]') ? e : e.querySelector('[data-scope*=date]')
      const note = plain(date)
      return note ? [{ element: e, note }] : []
    }))
  }

  /** With the places that the page has emptied before anyone could read them: nobody knows what is there. */
  const readAll = () => {
    const root = log()
    if (!root) return []
    readMessages()
    const isEmpty = row => !row.textContent.trim() && !row.querySelector('img, image, svg, video') && row.getBoundingClientRect().height > 20
    return all(ROW, root).flatMap(row => seen.get(row)?.length ? seen.get(row) : isEmpty(row) ? [{ hole: true }] : [])
  }

  /** Something on the page needs the user, such as the PIN for encrypted chats. */
  const pageDialog = () => all('[role=dialog]').find(d => {
    const { width, height } = d.getBoundingClientRect()
    return width > 200 && height > 100 && !d.closest('[aria-hidden=true]')
  })
  const onMessages = () => location.pathname.startsWith('/messages') && !document.querySelector('input[name=pass]')

  // ---------------------------------------------------------------- Acting on the page

  /** Right after switching, the page may still show the previous chat. */
  const showsOther = id => !shows(chats.find(c => c.id === id)) && chats.some(c => c.id !== id && shows(c))

  let wanted
  const openChat = async chat => {
    if (!chat.link) return location.assign(chat.path)
    wanted = chat.id
    const from = location.pathname
    const isWaiting = () => wanted === chat.id && location.pathname === from && chatId(from) !== chat.id
    // The page may draw its list anew at this very moment and forget the click.
    for (let attempt = 0; attempt < 3 && (attempt === 0 || isWaiting()); attempt++) {
      if (!chat.link.isConnected) {
        // The row was emptied; bring it back first.
        chat.row.scrollIntoView({ block: 'center' })
        await wait(300)
        if (wanted !== chat.id) return
        chat = readChats().find(c => c.id === chat.id) ?? chat
      }
      if (!chat.link.isConnected) return location.assign(chat.link.href)
      chat.link.click()
      await until(() => !isWaiting(), 1000)
    }
  }

  // ---------------------------------------------------------------- The view

  const view = chatView({
    playsHidden: true,
    isHere: () => {
      const here = onMessages()
      if (here) place = location.pathname
      return here
    },
    leaves: () => {
      const away = astray()
      if (away) comeBack()
      return away
    },
    asks: pageDialog,
    chatId: () => chatId(location.pathname),
    readChats: () => chats = readChats(),
    idAt: chatId,
    account: () => ACCOUNT,
    readAll,
    isAtEnd: () => {
      const list = scroller(log())
      return !list || list.scrollHeight - list.scrollTop - list.clientHeight < 60
    },
    readUnread, pathOf, readHeader, readMessages, openChat, shows, showsOther, composer, main,
    nameOf: id => names[id],
    learn: learnName,
    form: box => box.closest('[role=group]') ?? main(),
    isGone: message => !message.element.isConnected,
    openMessage: message => all('[role=button], a[href]', message.element)
      .find(e => !e.closest('[role=toolbar]') && e.getBoundingClientRect().width > 28)?.click(),
    showFirstChats: () => scroller(chatList())?.scrollTo(0, 0),
    showMoreChats: () => {
      const list = scroller(chatList())
      list?.scrollTo(0, list.scrollHeight)
    },
    showOlder: () => scroller(log())?.scrollTo(0, 0),
    showLatest: () => {
      const list = scroller(log())
      list?.scrollTo(0, list.scrollHeight)
    },
    changed,
  })

  // On the original page, links to anywhere else bring our view back instead.
  addEventListener('click', e => {
    const link = e.composedPath().find(n => n instanceof Element && n.matches('a[href]'))
    if (!link || !onMessages()) return
    const url = new URL(link.href, location.href)
    const inner = /^lm?\.facebook\.com$/.test(url.hostname) ? url.searchParams.get('u') ?? '' : url.href
    if (!/^https?:/.test(url.href) || allowed(url) || /^https:\/\/cdn\.fbsbx\.com\//.test(inner)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    view.show()
  }, true)

  view.start()
})()
