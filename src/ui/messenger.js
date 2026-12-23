// Our own Messenger: chats, names and the conversation, nothing else.
//
// Facebook's page keeps running underneath. This script reads what that page shows, draws
// it in a layer on top, and passes clicks and new messages back. Nothing leaves the page,
// so encrypted chats work, and Rust never sees a message.
//
// Selectors rely on roles and data attributes, not on class names (which change with every
// release) or on labels (which are translated). When Facebook changes, fix `readChats`,
// `readHeader`, `readMessages`, `STATES` and `send`.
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

  // ---------------------------------------------------------------- Reading the page

  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const isEmoji = img => /emoji/.test(img.src) || (img.alt && img.getBoundingClientRect().width <= 32 && !/^(blob|data):/.test(img.src) && /\p{Extended_Pictographic}/u.test(img.alt))
  const wait = ms => new Promise(done => setTimeout(done, ms))

  /** Text with emoji pictures turned back into characters. */
  const rich = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.data
    if (node.tagName === 'BR') return '\n'
    if (node.tagName === 'IMG') return node.alt
    return [...node.childNodes].map(rich).join('')
  }
  const plain = node => node ? rich(node).replace(/\s+/g, ' ').trim() : ''
  /** Innermost elements that hold user-visible text. */
  const texts = root => all('[dir=auto]', root).filter(e => !e.querySelector('[dir=auto]'))

  const scroller = root => {
    for (const e of root ? [root, ...all('div', root).slice(0, 40)] : [])
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
    for (let e = root?.parentElement; e; e = e.parentElement)
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
  }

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
  /** Whether the conversation on the page is this chat's: it changes a moment after the address. */
  const shows = chat => {
    const label = letters(log()?.getAttribute('aria-label') ?? ''), nick = letters(chat?.nick ?? '')
    return Boolean(nick) && label.endsWith(nick)
  }
  const learnName = (chat, messages) => {
    // Only a private chat has a link to a profile in its header.
    if (!shows(chat) || !all('a[href]', main()).some(a => a.querySelector('h3'))) return
    const name = messages.findLast(m => m.name)?.name ?? composer()?.getAttribute('aria-label')?.split(': ').slice(1).join(': ').trim()
    if (!name || names[chat.id] === name) return
    names[chat.id] = name
    localStorage.setItem(NAMES, JSON.stringify(names))
    later()
  }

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
    const text = JSON.stringify(chats.slice(0, 20).map(c => ({ id: c.id, nick: c.nick, path: new URL(c.link.href, location.href).pathname })))
    if (text !== keptText) localStorage.setItem(CHATS, keptText = text)
  }

  const readChats = () => {
    const chats = new Map()
    const parse = row => all('a[href*="/messages/"]', row).flatMap(link => {
      const id = chatId(new URL(link.href, location.href).pathname)
      const [title, ...rest] = texts(link)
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

  const main = () => document.querySelector('[role=main]')
  const log = () => main()?.querySelector('[role=log]')
  const composer = () => main()?.querySelector('[role=textbox][contenteditable=true]')

  const readHeader = () => {
    const end = log()
    const title = all('h3', main() ?? document.createElement('div')).find(h =>
      h.getBoundingClientRect().width > 1 && (!end || h.compareDocumentPosition(end) & Node.DOCUMENT_POSITION_FOLLOWING))
    if (!title) return null
    const box = title.closest('a, [role=button]') ?? title.parentElement.parentElement
    const status = texts(box).find(e => !title.contains(e) && plain(e))
    return { name: plain(title), status: plain(status) }
  }

  const NOT_CONTENT = 'h4, h5, [role=toolbar], [role=button]'

  // What the page says about our message, in Polish and English. Only here do labels matter;
  // one that is not known shows nothing. Failures go first: "Nie wysłano" is not "Wysłano".
  const STATES = [
    ['failed', /^(nie (udało się )?(wysła|dostarcz)|błąd|(message )?(not (sent|delivered)|failed)|(couldn.?t|could not|can.?t|unable to) (send|deliver))/i],
    ['sending', /^(wysyłanie|sending)/i],
    ['read', /^(wyświetlon|odczytan|seen|read)/i],
    ['delivered', /^(dostarczon|delivered)/i],
    ['sent', /^(wysłano|sent)(?=$|[\s·.,:]*($|\d|przed|teraz|o |just|at |now|a ))/i],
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
    const [, time = '', author = '', summary = ''] =
      label.match(/(\d{1,2}[:.]\d{2}(?:\s?[AP]M)?)[^,:]*,\s*([^:]*(?::[^\s][^:]*)*):\s+([\s\S]*)/i) ?? []
    const own = e.getBoundingClientRect()
    // Lines above and below the bubble hold the author and "Sent", "Delivered" or "Seen".
    // The bubble shares its line with the toolbar for reacting, except while being sent.
    let line = e.querySelector('[role=toolbar]')
    while (line && line !== e && line.getBoundingClientRect().width < own.width * 0.9) line = line.parentElement
    const found = texts(line ?? e).filter(t => !t.closest(NOT_CONTENT) && plain(t))
    const bodies = line ? found : found.slice(0, 1)
    const media = all('img, video', line ?? e).filter(m => {
      const { width, height } = m.getBoundingClientRect()
      return Math.min(width, height) >= 40 && !(m.tagName === 'IMG' && isEmoji(m))
    })
    const avatar = all('img', e).find(i => {
      const { width, left } = i.getBoundingClientRect()
      return width >= 20 && width < 40 && left - own.left < 40 && !isEmoji(i)
    })
    // Ours are aligned to the right.
    const box = (bodies[0]?.parentElement ?? media[0] ?? all('[role=button]', e)[0])?.getBoundingClientRect()
    const mine = /^(Ty|You)$/.test(author) || (!author && Boolean(box) && own.right - box.right < box.left - own.left)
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

  /** Something on the page needs the user, such as the PIN for encrypted chats. */
  const pageDialog = () => all('[role=dialog]').find(d => {
    const { width, height } = d.getBoundingClientRect()
    return width > 200 && height > 100 && !d.closest('[aria-hidden=true]')
  })
  const onMessages = () => location.pathname.startsWith('/messages') && !document.querySelector('input[name=pass]')

  // ---------------------------------------------------------------- Acting on the page

  const openChat = async chat => {
    if (!chat.link) return location.assign(chat.path)
    if (!chat.link.isConnected) {
      // The row was emptied; bring it back first.
      chat.row.scrollIntoView({ block: 'center' })
      await wait(300)
      chat = readChats().find(c => c.id === chat.id) ?? chat
    }
    if (chat.link.isConnected) chat.link.click()
    else location.assign(chat.link.href)
  }

  const squash = text => text.replace(/[\s\u200b\ufeff]+/g, '')
  const until = async (test, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (test()) return true
    return Boolean(test())
  }

  // While `send` edits Facebook's box, so that `guard` can tell its input from the user's.
  let editing = false
  const edit = action => {
    editing = true
    try { action() } finally { editing = false }
  }

  /** Puts `text` into Facebook's own box and presses Enter there. Throws if unsure. */
  const send = async (id, text, files) => {
    const box = composer()
    const here = () => chatId(location.pathname) === id && composer() === box && box.isConnected
    // Right after switching, the box may still belong to the previous chat.
    const other = () => !shows(chats.find(c => c.id === id)) && chats.some(c => c.id !== id && shows(c))
    await until(() => !other(), 2000)
    if (!box || !here() || other()) throw new Error('Rozmowa nie jest jeszcze gotowa.')
    const form = box.closest('[role=group]') ?? main()
    const previews = () => all('img, video', form).filter(e => /^(blob|data):/.test(e.src)).length + all('[role=list] [role=listitem]', form).length

    if (files.length) {
      const input = form.querySelector('input[type=file]') ?? main().querySelector('input[type=file]')
      if (!input) throw new Error('Nie można dołączyć pliku.')
      const before = previews(), data = new DataTransfer()
      for (const file of files) data.items.add(file)
      input.files = data.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      if (!await until(() => previews() > before, 8000)) throw new Error('Messenger nie przyjął pliku.')
    }

    box.focus()
    const wanted = squash(text)
    const written = () => squash(rich(box))
    const select = async () => {
      box.focus() // The user may have clicked elsewhere.
      getSelection().selectAllChildren(box)
      await wait(60) // The editor notices the selection asynchronously.
    }
    if (text || written()) {
      const ways = [
        () => {
          const data = new DataTransfer()
          data.setData('text/plain', text)
          box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
        },
        () => document.execCommand('insertText', false, text),
      ]
      for (const way of ways) {
        if (written() === wanted) break
        await select()
        edit(text ? way : () => document.execCommand('delete'))
        await until(() => written() === wanted, 500)
      }
    }
    // Never send anything but exactly what was typed, to exactly the chat on the screen.
    if (!here() || other() || written() !== wanted) throw new Error('Messenger nie przyjął tekstu.')

    const attached = files.length ? previews() : 0
    const enter = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
    edit(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', enter))
      box.dispatchEvent(new KeyboardEvent('keyup', enter))
    })
    const gone = () => (!wanted || !box.isConnected || !written()) && (!attached || previews() < attached)
    if (!await until(gone, files.length ? 15000 : 3000))
      throw new Error('Nie wiadomo, czy wiadomość wyszła. Sprawdź w oryginalnym widoku.')
  }

  // ---------------------------------------------------------------- Drawing

  const CSS = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none }
    .app { --warntext: #ffe2ad; --warn: #4a3514; --bad: #ff8a8a; --text: #eceef2; --dim: #8f96a5; --hover: #22262e; --hint: #8a91a0; --field: #262a32; --bubble: #2a2e37; --soft: #a3a9b6; --edge: #272b33; --side: #1a1d23; --bg: #15171c; --current: #a855f733; color-scheme: dark }
    .app.light { --bg: #ffffff; --side: #f5f6f8; --text: #1b1d22; --edge: #e2e4e9; --soft: #5b6270; --bubble: #eceef2; --field: #e9ebf0; --hint: #6b7280; --hover: #e9ebf0; --dim: #656c7a; --bad: #c62828; --warn: #fff0cf; --warntext: #6b4700; --current: #a855f726; color-scheme: light }
    * { box-sizing: border-box; margin: 0 }
    .app, .back { font: 14px/1.4 system-ui, -apple-system, sans-serif; color: var(--text); pointer-events: auto }
    .app { position: absolute; inset: 0; display: grid; grid-template-columns: minmax(240px, 340px) 1fr;
           background: var(--bg); user-select: none; -webkit-user-select: none }
    [hidden] { display: none !important }
    button { font: inherit; color: inherit; border: 0; background: none; padding: 0; text-align: inherit; cursor: default }
    button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #8ab4ff; outline-offset: -2px }
    svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; display: block }
    .side { display: flex; flex-direction: column; min-height: 0; background: var(--side); border-right: 1px solid var(--edge) }
    .top { display: flex; align-items: center; justify-content: space-between; padding: 18px 16px 10px 20px }
    h1 { font-size: 22px; font-weight: 700 }
    .icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; color: var(--soft); flex: none }
    .icon:hover { background: var(--bubble); color: var(--text) }
    .search { margin: 0 16px 10px; padding: 9px 14px; border: 0; border-radius: 10px; background: var(--field); color: inherit; font: inherit }
    ::placeholder { color: var(--hint) }
    .chats { overflow-y: auto; flex: 1; padding: 0 8px 8px }
    .chat { display: flex; width: 100%; gap: 12px; align-items: center; padding: 9px 12px; border-radius: 12px }
    .chat:hover { background: var(--hover) }
    .chat.current { background: var(--current) }
    .lines { min-width: 0; flex: 1 }
    .line { display: flex; gap: 8px; align-items: baseline }
    .name, .snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 }
    .name { font-weight: 500; font-size: 15px }
    .snippet, .time { color: var(--dim); font-size: 13px }
    .unread .name { font-weight: 700 }
    .unread .snippet { color: var(--text); font-weight: 600 }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #a855f7; flex: none; align-self: center }
    .online::after { content: ""; display: inline-block; width: 9px; height: 9px; margin-left: 7px; border-radius: 50%; background: #31c46b }
    .talk { display: flex; flex-direction: column; min-width: 0; min-height: 0 }
    header { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid var(--edge); min-height: 65px }
    .person { flex: 1; min-width: 0 }
    header .name { font-size: 16px; font-weight: 600 }
    header .snippet { display: block }
    .notice { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 10px 20px; background: var(--warn); color: var(--warntext) }
    .notice button { font-weight: 600; text-decoration: underline; flex: none }
    .messages { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 2px; overflow-anchor: none }
    .messages > :first-child { margin-top: auto }
    .note { align-self: center; color: var(--dim); font-size: 12px; padding: 14px 0 8px; text-align: center }
    .message { max-width: 72%; align-self: flex-start }
    .body { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; min-width: 0 }
    .mine { align-self: flex-end }
    .mine .body { align-items: flex-end }
    .first { margin-top: 12px }
    .author { color: var(--dim); font-size: 12px; padding: 0 12px }
    .bubble { padding: 8px 13px; border-radius: 18px; background: var(--bubble); white-space: pre-wrap; overflow-wrap: anywhere;
              user-select: text; -webkit-user-select: text; cursor: text; max-width: 100% }
    .mine .bubble { background: #8b3fe0; color: #fff }
    .bubble.other { font-style: italic; cursor: default }
    .media { border-radius: 16px; max-width: min(340px, 100%); max-height: 380px; display: block; background: var(--hover) }
    .state { align-self: flex-end; color: var(--dim); font-size: 11px; padding: 1px 6px 0 }
    .state.failed { color: var(--bad); font-weight: 600 }
    .empty { margin: auto; color: var(--dim); text-align: center; padding: 24px }
    form { display: flex; align-items: flex-end; gap: 8px; padding: 12px 16px 16px }
    textarea { flex: 1; resize: none; border: 0; border-radius: 20px; padding: 10px 16px; background: var(--field); color: inherit;
               font: inherit; max-height: 160px; min-height: 40px }
    .send { background: #8b3fe0; color: #fff; border-radius: 50%; width: 40px; height: 40px }
    .send:hover { background: #9d57ea; color: #fff }
    .send:disabled { opacity: .4 }
    .files { padding: 8px 20px 0; color: var(--text); display: flex; gap: 10px; align-items: center }
    .files button { text-decoration: underline }
    .error { color: var(--bad); padding: 8px 20px 0; user-select: text; -webkit-user-select: text }
    .full { position: absolute; inset: 0; background: #000d; display: grid; place-items: center }
    .full img { max-width: 94vw; max-height: 94vh }
    .back { position: absolute; left: 16px; bottom: 16px; padding: 10px 16px; border-radius: 20px; background: #8b3fe0;
            color: #fff; font-weight: 600; box-shadow: 0 4px 16px #0006 }
  `
  const ICONS = {
    sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19'],
    moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z'],
    page: ['M4 5h16v14H4z', 'M4 9h16'],
    clip: ['M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7'],
    send: ['M12 19V5', 'M6 11l6-6 6 6'],
  }

  // Facebook forbids building pages from strings of HTML, and so would good sense.
  const el = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props)
    e.append(...children.filter(c => c != null))
    return e
  }
  const icon = name => {
    const make = tag => document.createElementNS('http://www.w3.org/2000/svg', tag)
    const svg = make('svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    for (const d of ICONS[name]) svg.appendChild(make('path')).setAttribute('d', d)
    return svg
  }
  const iconButton = (name, label, className = 'icon') => {
    const b = el('button', { type: 'button', className, title: label }, icon(name))
    b.setAttribute('aria-label', label)
    return b
  }
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(CSS)
  root.adoptedStyleSheets = [sheet]

  const search = el('input', { className: 'search', type: 'search', placeholder: 'Szukaj na liście' })
  const chatsBox = el('div', { className: 'chats' })
  const original = iconButton('page', 'Pokaż oryginalną stronę (logowanie, PIN, połączenia)')
  const person = el('div', { className: 'person' })
  const theme = iconButton('sun', 'Jasny motyw')
  const header = el('header', {}, person, theme)
  const notice = el('div', { className: 'notice', hidden: true }, 'Messenger o coś pyta, np. o kod PIN do szyfrowanych rozmów.',
    el('button', { type: 'button', textContent: 'Pokaż', onclick: () => setCustom(false) }))
  const messagesBox = el('div', { className: 'messages' })
  const error = el('div', { className: 'error', hidden: true })
  const fileNames = el('span')
  const filesBar = el('div', { className: 'files', hidden: true }, fileNames,
    el('button', { type: 'button', textContent: 'Usuń', onclick: () => setFiles([]) }))
  const picker = el('input', { type: 'file', multiple: true, hidden: true })
  const attach = iconButton('clip', 'Dołącz zdjęcie lub plik')
  const input = el('textarea', { rows: 1, placeholder: 'Napisz wiadomość' })
  const sendButton = iconButton('send', 'Wyślij', 'icon send')
  const form = el('form', {}, picker, attach, input, sendButton)
  const app = el('div', { className: 'app', lang: 'pl' },
    el('div', { className: 'side' },
      el('div', { className: 'top' }, el('h1', { textContent: 'Czaty' }), original), search, chatsBox),
    el('div', { className: 'talk' }, header, notice, messagesBox, error, filesBar, form))
  const back = el('button', { className: 'back', type: 'button', textContent: 'Wróć do mojego widoku', onclick: () => setCustom(true) })
  root.append(app, back)

  // Tells the app that ⌘A should select text here.
  for (const type of ['focusin', 'focusout'])
    root.addEventListener(type, e => host.toggleAttribute('data-editing', type === 'focusin' && e.target.matches('input, textarea')))

  let custom = true, current = '', files = [], busy = false
  const drafts = new Map()

  // Kept by the page, like its own settings.
  const THEME = 'social-centre-theme'
  const setTheme = light => {
    app.classList.toggle('light', light)
    theme.replaceChildren(icon(light ? 'moon' : 'sun'))
    theme.title = light ? 'Ciemny motyw' : 'Jasny motyw'
    theme.setAttribute('aria-label', theme.title)
  }
  setTheme(localStorage.getItem(THEME) === 'light')
  theme.onclick = () => {
    const light = !app.classList.contains('light')
    localStorage.setItem(THEME, light ? 'light' : 'dark')
    setTheme(light)
  }

  const setCustom = value => { custom = value; draw() }
  const setFiles = list => {
    files = list
    filesBar.hidden = !files.length
    fileNames.textContent = files.map(f => f.name).join(', ')
    resize()
  }
  const setError = text => { error.textContent = text; error.hidden = !text }
  const resize = () => {
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`
    sendButton.disabled = busy || !composer() || (!input.value.trim() && !files.length)
  }

  /** Replaces the children of `box`, keeping the nodes whose content has not changed. */
  const update = (box, items, key, make) => {
    const old = box.nodes ?? new Map(), nodes = new Map()
    for (const item of items) {
      let id = key(item)
      while (nodes.has(id)) id += '+'
      nodes.set(id, old.get(id) ?? make(item))
    }
    box.nodes = nodes
    const list = [...nodes.values()]
    if (list.length !== box.children.length || list.some((n, i) => box.children[i] !== n)) box.replaceChildren(...list)
  }

  let chats = []
  const drawChats = () => {
    const wanted = search.value.trim().toLocaleLowerCase()
    const list = chats.filter(c => `${c.name}\n${c.nick}`.toLocaleLowerCase().includes(wanted))
    if (!list.length) {
      const text = chats.length ? 'Brak takiej osoby na liście.' : 'Wczytuję czaty…'
      return update(chatsBox, [text], t => t, t => el('div', { className: 'empty', textContent: t }))
    }
    const key = c => JSON.stringify([c.id, c.name, c.snippet, c.time, c.unread, c.online, c.id === current])
    update(chatsBox, list, key, c => {
      const b = el('button', { type: 'button', className: `chat${c.unread ? ' unread' : ''}${c.id === current ? ' current' : ''}` },
        el('div', { className: 'lines' },
          el('div', { className: 'line' }, el('span', { className: `name${c.online ? ' online' : ''}`, textContent: c.name }), el('span', { className: 'time', textContent: c.time })),
          el('div', { className: 'line' }, el('span', { className: 'snippet', textContent: c.snippet }), c.unread ? el('span', { className: 'dot' }) : null)))
      b.onclick = () => openChat(chats.find(x => x.id === c.id) ?? c)
      return b
    })
  }

  const drawHeader = () => {
    const chat = chats.find(c => c.id === current)
    const info = current && (readHeader() ?? chat)
    const model = info ? [{ name: names[current] ?? info.name, status: info.status ?? '', online: chat?.online }] : []
    update(person, model, JSON.stringify, i => el('div', { className: 'lines' },
      el('div', { className: `name${i.online ? ' online' : ''}`, textContent: i.name }), el('span', { className: 'snippet', textContent: i.status })))
  }

  const showFull = src => {
    const layer = el('div', { className: 'full', onclick: () => layer.remove() }, el('img', { src, alt: '' }))
    root.append(layer)
  }
  const STATE_NAMES = { sending: 'Wysyłanie…', sent: 'Wysłano', delivered: 'Dostarczono', read: 'Odczytano' }
  const drawMessage = m => {
    if (m.state === 'failed')
      return el('button', { type: 'button', className: 'state failed', textContent: 'Nie dostarczono – pokaż oryginał',
        title: 'Wiadomość można wysłać ponownie w oryginalnym widoku', onclick: () => setCustom(false) })
    if (m.state) return el('div', { className: 'state', textContent: STATE_NAMES[m.state] })
    if (m.note) return el('div', { className: 'note', textContent: m.note })
    const body = el('div', { className: 'body' })
    if (m.first && m.group && !m.mine) body.append(el('div', { className: 'author', textContent: m.shownAs }))
    for (const item of m.media) {
      if (item.video) body.append(el('video', { className: 'media', src: item.video, poster: item.poster, controls: true, preload: 'metadata' }))
      else body.append(el('img', { className: 'media', src: item.image, alt: 'Zdjęcie', onclick: () => showFull(item.image) }))
    }
    // Links are plain text on purpose: they lead out of Messenger, but can be copied.
    for (const text of m.text) body.append(el('div', { className: 'bubble', textContent: text }))
    if (!m.text.length && !m.media.length) {
      // Voice messages, files, calls…: describe them and let the page handle the click.
      const b = el('button', { type: 'button', className: 'bubble other', textContent: m.summary || 'Wiadomość' })
      b.onclick = () => all('[role=button], a[href]', m.element).find(e => !e.closest('[role=toolbar]') && e.getBoundingClientRect().width > 28)?.click()
      body.append(b)
    }
    const row = el('div', { className: `message${m.mine ? ' mine' : ''}${m.first ? ' first' : ''}`, title: m.time })
    row.append(body)
    return row
  }
  const drawMessages = moved => {
    const messages = current ? readMessages() : []
    const authors = new Set(messages.filter(m => !m.note && !m.mine).map(m => m.author))
    const same = (a, b) => a && b && !a.note && !b.note && a.mine === b.mine && a.author === b.author
    const fallback = chats.find(c => c.id === current)
    learnName(fallback, messages)
    const real = new Map(messages.filter(m => m.name).map(m => [m.author, m.name]))
    messages.forEach((m, i) => {
      if (m.note) return
      m.first = !same(messages[i - 1], m)
      m.group = authors.size > 1
      m.shownAs = real.get(m.author) ?? m.author
    })
    const box = messagesBox
    const fromEnd = box.scrollHeight - box.scrollTop
    const atEnd = moved || fromEnd - box.clientHeight < 60
    // A line of its own, so that a new state does not draw the message (and its video) again.
    const lines = messages.flatMap(({ state, ...m }) => state ? [m, { state }] : [m])
    if (messages.length) update(box, lines, ({ element, ...m }) => current + JSON.stringify(m), drawMessage)
    else update(box, [current ? 'Wczytuję rozmowę…' : 'Wybierz rozmowę z listy.'], t => t, t => el('div', { className: 'empty', textContent: t }))
    // Older messages appear above; keep looking at the same ones.
    box.scrollTop = atEnd ? box.scrollHeight : box.scrollHeight - fromEnd
    // Too short to scroll, so ask for older ones right away.
    if (messages.length && box.scrollHeight <= box.clientHeight) scroller(log())?.scrollTo(0, 0)
  }
  messagesBox.addEventListener('load', () => {
    if (pinned) messagesBox.scrollTop = messagesBox.scrollHeight
  }, true)

  let pinned = true, shown = ''
  const draw = () => {
    if (!host.isConnected) document.documentElement.append(host)
    if (astray()) { custom = true; return comeBack() }
    if (onMessages()) place = location.pathname
    shown = location.pathname
    const here = onMessages()
    app.hidden = !here || !custom
    back.hidden = !here || custom
    if (app.hidden) return
    chats = readChats()
    const id = chatId(location.pathname)
    const moved = id !== current
    if (moved) {
      drafts.set(current, input.value)
      current = id
      input.value = drafts.get(id) ?? ''
      setFiles([])
      setError('')
    }
    notice.hidden = !pageDialog()
    form.hidden = !current
    drawChats()
    drawHeader()
    drawMessages(moved)
    resize()
  }

  // ---------------------------------------------------------------- Events

  const submit = async () => {
    const typed = input.value, text = typed.trim(), id = current, attached = files
    if (busy || (!text && !attached.length)) return
    busy = true
    setError('')
    // Emptied at once: what is typed from now on belongs to the next message.
    input.value = ''
    setFiles([])
    try {
      await send(id, text, attached)
    } catch (e) {
      const back = next => next ? `${typed}\n${next}` : typed
      if (current === id) {
        input.value = back(input.value)
        setFiles([...attached, ...files])
      } else drafts.set(id, back(drafts.get(id)))
      setError(e.message)
    }
    busy = false
    resize()
    if (custom && current === id) input.focus()
  }
  original.onclick = () => setCustom(false)
  search.oninput = drawChats
  input.oninput = resize
  attach.onclick = () => picker.click()
  picker.onchange = () => { setFiles([...files, ...picker.files]); picker.value = '' }
  form.onsubmit = e => { e.preventDefault(); submit() }
  sendButton.onclick = submit

  // On the original page, links to anywhere else bring our view back instead.
  addEventListener('click', e => {
    const link = e.composedPath().find(n => n instanceof Element && n.matches('a[href]'))
    if (!link || !onMessages()) return
    const url = new URL(link.href, location.href)
    const inner = /^lm?\.facebook\.com$/.test(url.hostname) ? url.searchParams.get('u') ?? '' : url.href
    if (!/^https?:/.test(url.href) || allowed(url) || /^https:\/\/cdn\.fbsbx\.com\//.test(inner)) return
    e.preventDefault()
    e.stopImmediatePropagation()
    setCustom(true)
  }, true)

  /** Puts text into our box, where the cursor was. */
  const insert = text => {
    input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
    resize()
  }
  /** Sending needs the focus in Facebook's box. What the user types meanwhile goes to ours. */
  const redirect = e => {
    e.stopImmediatePropagation()
    const shortcut = (e.ctrlKey || e.metaKey) && !e.getModifierState?.('AltGraph')
    // Shortcuts may go on: what they would change arrives as another event below.
    if (e.type === 'copy' || shortcut) return
    e.preventDefault()
    if (e.type === 'paste') {
      insert(e.clipboardData.getData('text/plain'))
      if (e.clipboardData.files.length) setFiles([...files, ...e.clipboardData.files])
    } else if (e.type === 'beforeinput') {
      if (e.inputType === 'insertText' && e.data) insert(e.data)
    } else if (e.type === 'keydown') {
      if ([...e.key].length === 1) insert(e.key)
      else if (e.key === 'Enter' && e.shiftKey) insert('\n')
      else if (e.key === 'Backspace') {
        const { selectionStart: start, selectionEnd: end } = input
        const last = [...input.value.slice(0, start)].at(-1) ?? ''
        input.setSelectionRange(start === end ? start - last.length : start, end)
        insert('')
      }
    }
  }

  // Facebook listens for keys everywhere. Registered first, this keeps ours to ourselves.
  const guard = e => {
    if (busy && custom && e.isTrusted && !editing && e.target !== host) return redirect(e)
    if (e.target !== host) return
    e.stopImmediatePropagation()
    if (e.type === 'keydown' && !e.isComposing) {
      if (e.key === 'Escape') root.querySelector('.full')?.remove()
      if (e.key === 'Enter' && !e.shiftKey && root.activeElement === input) { e.preventDefault(); submit() }
    }
    if (e.type === 'paste' && root.activeElement === input && e.clipboardData.files.length) {
      e.preventDefault()
      setFiles([...files, ...e.clipboardData.files])
    }
  }
  for (const type of ['keydown', 'keypress', 'keyup', 'paste', 'copy', 'cut', 'beforeinput']) addEventListener(type, guard, true)

  // Reaching the end of our list makes the page load more of its own.
  chatsBox.addEventListener('scroll', () => {
    if (chatsBox.scrollHeight - chatsBox.scrollTop - chatsBox.clientHeight > 300) {
      if (chatsBox.scrollTop < 40) scroller(chatList())?.scrollTo(0, 0)
      return
    }
    const page = scroller(chatList())
    page?.scrollTo(0, page.scrollHeight)
  }, { passive: true })
  messagesBox.addEventListener('scroll', () => {
    pinned = messagesBox.scrollHeight - messagesBox.scrollTop - messagesBox.clientHeight < 60
    const page = scroller(log())
    if (messagesBox.scrollTop < 200) page?.scrollTo(0, 0)
    else if (pinned) page?.scrollTo(0, page.scrollHeight)
  }, { passive: true })

  let timer
  const later = () => { if (!document.hidden) timer ??= setTimeout(() => { timer = undefined; draw() }, 120) }
  const start = () => {
    new MutationObserver(records => {
      for (const record of records) changed(record.target)
      later()
    }).observe(document.body, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ['src', 'aria-current', 'aria-label', 'role'],
    })
    // Pictures get their size only once loaded.
    document.addEventListener('load', e => { if (e.target instanceof Element && e.target !== host) { changed(e.target); later() } }, true)
    // Addresses change without any event.
    setInterval(() => { if (location.pathname !== shown) draw() }, 200)
    document.addEventListener('visibilitychange', later)
    // A short conversation keeps asking for older messages. Cheap: unchanged rows are not read again.
    setInterval(later, 2000)
    draw()
  }
  if (document.body) start()
  else addEventListener('DOMContentLoaded', start)
})()
