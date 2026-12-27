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

  // ---------------------------------------------------------------- Our own texts

  // In the language of the app, unlike the page, which has the one of the Facebook account.
  let { language, direction, texts } = /*TEXTS*/{}
  // The app may have changed it since it opened this view.
  const LANGUAGE = 'social-centre-language'
  try { ({ language, direction, texts } = JSON.parse(sessionStorage.getItem(LANGUAGE)) ?? { language, direction, texts }) } catch {}
  /** Gives `e` texts by their names, such as `{ title: 'send' }`, and keeps the names for a change of language. */
  const say = (e, names) => {
    e.says = { ...e.says, ...names }
    for (const [property, name] of Object.entries(e.says)) e[property] = texts[name] ?? name
    return e
  }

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
  const textsIn = root => all('[dir=auto]', root).filter(e => !e.querySelector('[dir=auto]'))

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

  /** Something on the page needs the user, such as the PIN for encrypted chats. */
  const pageDialog = () => all('[role=dialog]').find(d => {
    const { width, height } = d.getBoundingClientRect()
    return width > 200 && height > 100 && !d.closest('[aria-hidden=true]')
  })
  const onMessages = () => location.pathname.startsWith('/messages') && !document.querySelector('input[name=pass]')

  // ---------------------------------------------------------------- Acting on the page

  /** Right after switching, the page may still show the previous chat. */
  const showsOther = id => !shows(chats.find(c => c.id === id)) && chats.some(c => c.id !== id && shows(c))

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

  /** Puts `text` into Facebook's own box and presses Enter there, right after `beforeEnter`. Throws the name of a text if unsure. */
  const send = async (id, text, files, beforeEnter) => {
    const box = composer()
    const here = () => chatId(location.pathname) === id && composer() === box && box.isConnected
    const other = () => showsOther(id)
    await until(() => !other(), 2000)
    if (!box || !here() || other()) throw new Error('not_ready')
    const form = box.closest('[role=group]') ?? main()
    const previews = () => all('img, video', form).filter(e => /^(blob|data):/.test(e.src)).length + all('[role=list] [role=listitem]', form).length

    if (files.length) {
      const input = form.querySelector('input[type=file]') ?? main().querySelector('input[type=file]')
      if (!input) throw new Error('no_attaching')
      const before = previews(), data = new DataTransfer()
      for (const file of files) data.items.add(file)
      input.files = data.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      if (!await until(() => previews() > before, 8000)) throw new Error('file_refused')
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
    if (!here() || other() || written() !== wanted) throw new Error('text_refused')

    beforeEnter()
    const attached = files.length ? previews() : 0
    const enter = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
    edit(() => {
      box.dispatchEvent(new KeyboardEvent('keydown', enter))
      box.dispatchEvent(new KeyboardEvent('keyup', enter))
    })
    const gone = () => (!wanted || !box.isConnected || !written()) && (!attached || previews() < attached)
    if (!await until(gone, files.length ? 15000 : 3000))
      throw new Error('unsure')
  }

  // ---------------------------------------------------------------- Drawing

  const CSS = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none }
    /* The same glass as in shell.html. Here it floats over the conversation, which shows through. */
    .app { --bg: #000; --text: #f1f3f7; --dim: #a7adba; --soft: #c6cbd6; --hint: #a7adba; --focus: #8ab4ff; --bad: #ff9a9a;
           --warn: #4a3514d9; --warntext: #ffe2ad;
           --glass: #1f1f2399; --side: #ffffff12; --hover: #ffffff17; --current: #a855f747; --field: #00000040; --bubble: #ffffff1f; --line: #ffffff17;
           --rim: inset 0 1px 1px -.5px #ffffffa6, inset 0 -1px 1px -.5px #ffffff40, inset 0 0 0 .5px #ffffff2e, inset 0 0 12px #ffffff0d;
           --lift: 0 6px 20px #0000004d, 0 1px 3px #00000040;
           --blur: blur(16px) saturate(1.7); --ease: cubic-bezier(.2, .8, .2, 1); --spring: cubic-bezier(.3, 1.5, .5, 1); color-scheme: dark }
    /* "only" keeps the engine from darkening it when the user wants it light on a dark system; see dark.js. */
    .app.light { --bg: #eeeef1; --text: #191c22; --dim: #525968; --soft: #434a58; --hint: #525968; --focus: #1a5fd8; --bad: #b3261e;
           --warn: #fff0cfe0; --warntext: #6b4700;
           --glass: #ffffff99; --side: #ffffff80; --hover: #ffffffa6; --current: #a855f733; --field: #ffffffa6; --bubble: #ffffffb8; --line: #1b1d221a;
           --rim: inset 0 1px 1px -.5px #fff, inset 0 -1px 1px -.5px #ffffffb3, inset 0 0 0 .5px #ffffff99, 0 0 0 .5px #1b1d2224;
           --lift: 0 6px 20px #2a355529, 0 1px 3px #2a35551f; color-scheme: only light }
    /* Without blur, or when the user wants less transparency. */
    .app.solid { --blur: none; --glass: #1c1c1f; --side: #161618; --hover: #28282c; --field: #0c0c0e; --bubble: #2a2a2e; --warn: #4a3514 }
    .app.solid.light { --glass: #fff; --side: #fafafb; --hover: #e8e8ec; --field: #f1f1f4; --bubble: #dedee3; --warn: #fff0cf }
    * { box-sizing: border-box; margin: 0 }
    .app, .back { font: 14px/1.4 system-ui, -apple-system, sans-serif; color: var(--text); pointer-events: auto }
    .app { position: absolute; inset: 0; isolation: isolate; display: grid; grid-template-columns: minmax(240px, 340px) 1fr;
           background: var(--bg);
           user-select: none; -webkit-user-select: none }
    [hidden] { display: none !important }
    button { font: inherit; color: inherit; border: 0; background: none; padding: 0; text-align: inherit; cursor: default }
    button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--focus, #8ab4ff); outline-offset: -2px }
    svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; display: block }
    .glass { background: var(--glass); box-shadow: var(--rim), var(--lift); -webkit-backdrop-filter: var(--blur); backdrop-filter: var(--blur) }
    /* Nothing passes behind the list, so it needs no blur. */
    .side { display: flex; flex-direction: column; min-height: 0; margin-block: 14px; margin-inline-start: 14px; border-radius: 26px; overflow: hidden;
            background: var(--side); box-shadow: var(--rim), var(--lift) }
    .top { display: flex; align-items: center; justify-content: space-between; padding-block: 16px 12px; padding-inline: 22px 14px }
    h1 { font-size: 22px; font-weight: 700 }
    .icon { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: var(--soft); flex: none;
            transition: background-color .2s, color .2s, opacity .2s, scale .32s var(--spring) }
    .icon:hover { background-color: var(--hover); color: var(--text) }
    .icon:active { scale: .9 }
    .search { margin: 0 14px 10px; padding: 9px 16px; border: 0; border-radius: 20px; background: var(--field); color: inherit; font: inherit;
              box-shadow: inset 0 1px 3px #0000002e, inset 0 0 0 .5px var(--line); -webkit-appearance: none; appearance: none }
    ::placeholder { color: var(--hint); opacity: 1 }
    .chats { overflow-y: auto; flex: 1; padding: 4px 10px 12px; border-radius: 18px 18px 0 0 }
    .chat { display: flex; width: 100%; gap: 12px; align-items: center; padding: 9px 12px; border-radius: 17px; transition: background-color .18s, opacity .6s ease-out }
    .chat:hover { background: var(--hover) }
    .chat.current { background: var(--current); box-shadow: inset 0 1px 1px -.5px #ffffff80, inset 0 0 0 .5px #ffffff2e }
    .lines { min-width: 0; flex: 1 }
    .line { display: flex; gap: 8px; align-items: baseline }
    .name, .snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 }
    .name { font-weight: 500; font-size: 15px }
    .snippet, .time { color: var(--dim); font-size: 13px }
    .current .snippet, .current .time { color: var(--soft) }
    .unread .name { font-weight: 700 }
    .unread .snippet { color: var(--text); font-weight: 600 }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #a855f7; box-shadow: inset 0 1px 1px -.5px #ffffffb3; flex: none; align-self: center }
    .online::after { content: ""; display: inline-block; width: 9px; height: 9px; margin-inline-start: 7px; border-radius: 50%; background: #31c46b }
    /* The conversation fills the pane; the header and the box for writing float over its ends. */
    .talk { position: relative; display: flex; flex-direction: column; justify-content: space-between; min-width: 0; min-height: 0 }
    .head, .dock { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 8px; padding-block: 14px; padding-inline: 14px 18px; pointer-events: none }
    .head > *, .dock > * { pointer-events: auto }
    .dock:not(:has(> :not([hidden]))) { padding: 0 }
    header { display: flex; align-items: center; gap: 12px; padding-block: 7px; padding-inline: 20px 10px; border-radius: 28px; min-height: 56px }
    .person { flex: 1; min-width: 0 }
    header .name { font-size: 16px; font-weight: 600 }
    header .snippet { display: block; color: var(--soft) }
    .notice { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 10px 20px; border-radius: 22px; background: var(--warn); color: var(--warntext) }
    .notice button { font-weight: 600; text-decoration: underline; flex: none }
    /* Messages fade behind the glass, so that what is on it can be read even without blur.
       The scroll bar at the side does not. */
    .messages { position: absolute; inset: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; overflow-anchor: none;
                padding: calc(var(--head, 84px) + 8px) 26px calc(var(--dock, 78px) + 6px); scroll-padding: var(--head, 84px) 0 var(--dock, 78px);
                --fade: linear-gradient(#0000 16px, #0006 30px, #0006 calc(var(--head, 84px) - 22px), #000 calc(var(--head, 84px) + 6px),
                        #000 calc(100% - var(--dock, 78px) - 4px), #0006 calc(100% - var(--dock, 78px) + 22px), #0006 calc(100% - 30px), #0000 calc(100% - 16px)), linear-gradient(#000, #000) var(--bar, right) / 15px 100% no-repeat;
                -webkit-mask: var(--fade); mask: var(--fade) }
    /* From right to left, the scroll bar is on the other side. Names and messages keep the direction of their own words. */
    .app[dir=rtl] { --bar: left }
    .app[dir=rtl] :is(.name, .snippet, .author, .bubble, textarea) { unicode-bidi: plaintext }
    .app[dir=rtl] :is(.name, .snippet, .author) { text-align: right }
    .messages > :first-child { margin-top: auto }
    .note { align-self: center; color: var(--dim); font-size: 12px; padding: 14px 0 8px; text-align: center }
    .message { max-width: 72%; align-self: flex-start }
    .body { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; min-width: 0 }
    .mine { align-self: flex-end }
    .mine .body { align-items: flex-end }
    .first { margin-top: 12px }
    .message { transition: opacity .45s ease-out }
    .messages, .person { transition: opacity .6s ease-out }
    /* Pale at once, but back to normal slowly. */
    .waiting { opacity: .55; transition: none }
    .author { color: var(--dim); font-size: 12px; padding: 0 12px }
    .bubble { padding: 8px 14px; border-radius: 20px; background: var(--bubble); white-space: pre-wrap; overflow-wrap: anywhere;
              box-shadow: inset 0 1px 1px -.5px #ffffff73, inset 0 0 0 .5px #ffffff1f, 0 1px 3px #0000001f;
              user-select: text; -webkit-user-select: text; cursor: text; max-width: 100% }
    .mine .bubble { background: #8b3fe0; color: #fff; box-shadow: inset 0 1px 1px -.5px #ffffffcc, inset 0 -1px 1px -.5px #ffffff59, inset 0 0 0 .5px #ffffff33, 0 2px 8px #8b3fe040 }
    .bubble.other { font-style: italic; cursor: default }
    .media { border-radius: 20px; max-width: min(340px, 100%); max-height: 380px; display: block; background: var(--hover); box-shadow: 0 2px 10px #0003 }
    .state { align-self: flex-end; color: var(--soft); font-size: 11px; padding: 2px 6px 0 }
    .state.failed { color: var(--bad); font-weight: 600 }
    .empty { margin: auto; color: var(--dim); text-align: center; padding: 24px }
    form { display: flex; align-items: flex-end; gap: 6px; padding: 5px; border-radius: 28px }
    form .icon { width: 40px; height: 40px }
    textarea { flex: 1; min-width: 0; resize: none; border: 0; border-radius: 20px; padding: 10px 14px; background: none; color: inherit;
               font: inherit; max-height: 160px; min-height: 40px }
    .send { background-color: #8b3fe0; color: #fff; box-shadow: inset 0 1px 1px -.5px #ffffffd9, inset 0 0 0 .5px #ffffff40, inset 0 7px 9px -6px #ffffff66, 0 3px 12px #8b3fe066 }
    .send:hover { background-color: #7a30cc; color: #fff }
    .send:disabled { opacity: .45 }
    .files, .error { padding: 9px 18px; border-radius: 20px }
    .files { color: var(--text); display: flex; gap: 10px; align-items: center; overflow-wrap: anywhere }
    .files button { text-decoration: underline }
    .error { color: var(--bad); user-select: text; -webkit-user-select: text }
    .full { position: absolute; inset: 0; background: #000000b3; -webkit-backdrop-filter: blur(24px); backdrop-filter: blur(24px); display: grid; place-items: center;
            pointer-events: auto; animation: appear .2s }
    .full img { max-width: 94vw; max-height: 94vh; border-radius: 18px; box-shadow: 0 12px 50px #0009 }
    @keyframes appear { from { opacity: 0 } }
    .back { position: absolute; left: 16px; bottom: 16px; padding: 11px 18px; border-radius: 22px; background: #8b3fe0eb;
            -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); color: #fff; font-weight: 600;
            box-shadow: inset 0 1px 1px -.5px #ffffffd9, inset 0 -1px 1px -.5px #ffffff59, inset 0 0 0 .5px #ffffff40, 0 6px 20px #0006 }
    @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important } }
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
    return say(el('button', { type: 'button', className }, icon(name)), { title: label, ariaLabel: label })
  }
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(CSS)
  root.adoptedStyleSheets = [sheet]

  const search = say(el('input', { className: 'search', type: 'search' }), { placeholder: 'search', ariaLabel: 'search' })
  const chatsBox = el('div', { className: 'chats' })
  const original = iconButton('page', 'original')
  const person = el('div', { className: 'person' })
  const theme = iconButton('sun', 'light')
  const header = el('header', { className: 'glass' }, person, theme)
  const notice = el('div', { className: 'notice glass', hidden: true }, say(el('span'), { textContent: 'asks' }),
    say(el('button', { type: 'button', onclick: () => setCustom(false) }), { textContent: 'show' }))
  const messagesBox = el('div', { className: 'messages' })
  const error = el('div', { className: 'error glass', hidden: true })
  const fileNames = el('span')
  const filesBar = el('div', { className: 'files glass', hidden: true }, fileNames,
    say(el('button', { type: 'button', onclick: () => setFiles([]) }), { textContent: 'remove' }))
  const picker = el('input', { type: 'file', multiple: true, hidden: true })
  const attach = iconButton('clip', 'attach')
  const input = say(el('textarea', { rows: 1 }), { placeholder: 'write', ariaLabel: 'write' })
  const sendButton = iconButton('send', 'send', 'icon send')
  const form = el('form', { className: 'glass' }, picker, attach, input, sendButton)
  const head = el('div', { className: 'head' }, header, notice)
  const dock = el('div', { className: 'dock' }, error, filesBar, form)
  const talk = el('div', { className: 'talk' }, head, messagesBox, dock)
  const app = el('div', { className: 'app', lang: language, dir: direction },
    el('div', { className: 'side' },
      el('div', { className: 'top' }, say(el('h1'), { textContent: 'chats' }), original), search, chatsBox),
    talk)
  const back = say(el('button', { className: 'back', dir: direction, type: 'button', onclick: () => setCustom(true) }), { textContent: 'back' })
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
    const name = light ? 'dark' : 'light'
    say(theme, { title: name, ariaLabel: name })
  }
  // Like the system and the bar, until the user chooses.
  const bright = matchMedia('(prefers-color-scheme: light)')
  const followSystem = () => setTheme((localStorage.getItem(THEME) ?? (bright.matches ? 'light' : 'dark')) === 'light')
  followSystem()
  bright.addEventListener('change', followSystem)
  // WebKit does not know this setting; on macOS the app asks the system.
  const plainGlass = matchMedia('(prefers-reduced-transparency: reduce)')
  const blurs = ['backdrop-filter', '-webkit-backdrop-filter'].some(name => window.CSS.supports(name, 'blur(1px)'))
  const setSolid = () => app.classList.toggle('solid', /*SOLID*/false || plainGlass.matches || !blurs)
  setSolid()
  plainGlass.addEventListener('change', setSolid)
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
  /** Shows a text by its name, or nothing. */
  const setError = name => { say(error, { textContent: name }); error.hidden = !name }
  const resize = () => {
    input.style.height = 'auto'
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`
    sendButton.disabled = busy || !composer() || (!input.value.trim() && !files.length)
  }

  /** Something `waiting` is pale. If it `was` so before, but is drawn anew, it still brightens slowly. */
  const setWaiting = (e, waiting, was) => {
    if (was && !waiting) {
      e.classList.add('waiting')
      e.offsetWidth // Without this, the browser would never see it pale.
    }
    e.classList.toggle('waiting', waiting)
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
    const list = [...nodes.values()], wanted = new Set(list)
    // The rest stays where it is: taking a node out would cut its animation or video short.
    for (const n of [...box.children]) if (!wanted.has(n)) n.remove()
    list.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] ?? null) })
  }

  // The chat that the user has chosen, until the page shows it. It is ours to show at once.
  // It stays chosen even if the page is `late`: the user may be writing to that person.
  let opening = null
  const patience = () => Date.now() + 8000
  const isLoading = () => Boolean(opening) && !opening.late
  const choose = chat => {
    if (chat.id !== current || opening) {
      opening = { id: chat.id, from: chatId(location.pathname), until: patience(), late: false }
      setError('')
    }
    openChat(chat)
    draw()
  }
  /** Whether the page has caught up or went to yet another chat. Notes when it is late. */
  const hasOpened = () => {
    const { id, from } = opening, at = chatId(location.pathname)
    if (at !== id && at !== from) return true
    if (at === id && opening.late) {
      // It moves after all.
      Object.assign(opening, { late: false, until: patience() })
      setError('')
    }
    if (Date.now() > opening.until) {
      if (at === id) return true
      if (!opening.late) setError('not_opened')
      opening.late = true
      return false
    }
    if (at !== id || showsOther(id)) return false
    if (readMessages().length) return true
    // Perhaps nobody has written there yet. The page names the chat a moment before it shows the messages.
    if (!shows(chats.find(c => c.id === id))) return false
    opening.empty ??= Date.now()
    return Date.now() - opening.empty > 1000
  }

  let chats = []
  const empty = name => say(el('div', { className: 'empty' }), { textContent: name })
  const drawChats = () => {
    const wanted = search.value.trim().toLocaleLowerCase()
    const list = chats.filter(c => `${c.name}\n${c.nick}`.toLocaleLowerCase().includes(wanted))
    if (!list.length) {
      return update(chatsBox, [chats.length ? 'nobody' : 'loading_chats'], name => name, empty)
    }
    const key = c => JSON.stringify([c.id, c.name, c.snippet, c.time, c.unread, c.online])
    update(chatsBox, list, key, c => {
      const b = el('button', { type: 'button', className: `chat${c.unread ? ' unread' : ''}` },
        el('div', { className: 'lines' },
          el('div', { className: 'line' }, el('span', { className: `name${c.online ? ' online' : ''}`, textContent: c.name }), el('span', { className: 'time', textContent: c.time })),
          el('div', { className: 'line' }, el('span', { className: 'snippet', textContent: c.snippet }), c.unread ? el('span', { className: 'dot' }) : null)))
      b.onclick = () => choose(chats.find(x => x.id === c.id) ?? c)
      return b
    })
    // Not a part of the key: a new row could not brighten.
    list.forEach((c, i) => {
      const row = chatsBox.children[i], chosen = c.id === current
      row.classList.toggle('current', chosen)
      setWaiting(row, chosen && isLoading(), chosen && wasLoading)
    })
  }

  const drawHeader = () => {
    const chat = chats.find(c => c.id === current)
    const info = current && ((!opening && readHeader()) || chat)
    const model = info ? [{ name: names[current] ?? info.name, status: info.status ?? '', online: chat?.online }] : []
    update(person, model, JSON.stringify, i => el('div', { className: 'lines' },
      el('div', { className: `name${i.online ? ' online' : ''}`, textContent: i.name }), el('span', { className: 'snippet', textContent: i.status })))
  }

  const showFull = src => {
    const layer = el('div', { className: 'full', onclick: () => layer.remove() }, el('img', { src, alt: '' }))
    root.append(layer)
  }
  const drawMessage = m => {
    if (m.state === 'failed')
      return say(el('button', { type: 'button', className: 'state failed', onclick: () => setCustom(false) }),
        { textContent: 'failed', title: 'failed_hint' })
    // The other states are the names of their texts: sending, sent, delivered and read.
    if (m.state) return say(el('div', { className: 'state' }), { textContent: m.state })
    if (m.note) return el('div', { className: 'note', textContent: m.note })
    const body = el('div', { className: 'body' })
    if (m.first && m.group && !m.mine) body.append(el('div', { className: 'author', textContent: m.shownAs }))
    for (const item of m.media) {
      if (item.video) body.append(el('video', { className: 'media', src: item.video, poster: item.poster, controls: true, preload: 'metadata' }))
      else body.append(say(el('img', { className: 'media', src: item.image, onclick: () => showFull(item.image) }), { alt: 'photo' }))
    }
    // Links are plain text on purpose: they lead out of Messenger, but can be copied.
    for (const text of m.text) body.append(el('div', { className: 'bubble', textContent: text }))
    if (!m.text.length && !m.media.length) {
      // Voice messages, files, calls…: describe them and let the page handle the click.
      const b = el('button', { type: 'button', className: 'bubble other', textContent: m.summary })
      if (!m.summary) say(b, { textContent: 'message' })
      b.onclick = () => all('[role=button], a[href]', m.element).find(e => !e.closest('[role=toolbar]') && e.getBoundingClientRect().width > 28)?.click()
      body.append(b)
    }
    const row = el('div', { className: `message${m.mine ? ' mine' : ''}${m.first ? ' first' : ''}`, title: m.time ?? '' })
    if (m.outgoing) row.dataset.outgoing = m.outgoing
    row.append(body)
    return row
  }
  // Messages that the page does not show yet, and those of the user that it showed before.
  let outgoing = [], lastKey = 0, before = []
  /** The user's messages that came after `before`. The page may have drawn the older ones anew. */
  const newOnPage = messages => {
    const mine = messages.filter(m => m.mine)
    const same = (a, b) => a.element === b.element || (!b.element.isConnected && a.text.join('\n') === b.text.join('\n'))
    for (let end = mine.length; end > 0; end--) {
      const size = Math.min(end, before.length)
      if (size && before.slice(-size).every((b, i) => same(mine[end - size + i], b))) return mine.slice(end)
    }
    return mine
  }
  const announce = (id, text, attached) => {
    const message = { id, key: ++lastKey, entered: false, text: [...attached.map(f => f.name), text].filter(Boolean) }
    outgoing.push(message)
    drawMessages(true)
    return message
  }
  /** From now on, the page may show it. Everything there so far is older. */
  const entering = message => {
    if (message.id === current && !app.hidden) drawMessages(false)
    // Another one that is still on its way will show up as new.
    if (!outgoing.some(o => o.id === message.id && o.entered)) before = readMessages().filter(m => m.mine)
    message.entered = true
  }
  const forget = message => {
    if (!outgoing.includes(message)) return
    outgoing = outgoing.filter(o => o !== message)
    if (message.id === current && !app.hidden) drawMessages(false)
  }
  /** Makes a new message jump out of the box where it was written. */
  const jump = row => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const from = input.getBoundingClientRect(), to = row.getBoundingClientRect()
    // Our messages are at the end of the line.
    const [side, transformOrigin] = direction === 'rtl' ? ['left', '0 100%'] : ['right', '100% 100%']
    row.animate([
      { transformOrigin, transform: `translate(${from[side] - to[side]}px, ${from.bottom - to.bottom}px) scale(.8)` },
      { transformOrigin, transform: 'none' },
    ], { duration: 420, easing: 'cubic-bezier(.3, 1.3, .5, 1)' })
  }

  const drawMessages = moved => {
    const messages = current && !opening ? readMessages() : []
    const arrived = new Set()
    if (outgoing.some(o => o.id === current)) {
      const isExpected = o => o.id === current && o.entered
      for (const m of outgoing.some(isExpected) ? newOnPage(messages) : []) {
        const index = outgoing.findIndex(isExpected)
        if (index < 0) break
        outgoing.splice(index, 1)
        before.push(m)
        arrived.add(m)
      }
      const author = messages.findLast(m => m.mine)?.author
      for (const { id, key, text } of outgoing)
        if (id === current) messages.push({ outgoing: key, mine: true, author, text, media: [], state: 'sending' })
    }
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
    const jumping = messages.filter(m => m.outgoing && !box.querySelector(`[data-outgoing="${m.outgoing}"]`)).map(m => m.outgoing)
    if (messages.length) update(box, lines, ({ element, ...m }) => current + JSON.stringify(m), drawMessage)
    else update(box, [opening?.late ? 'not_loaded' : current ? 'loading_chat' : 'choose'], name => name, empty)
    // Pale until it is sent. One that was sent before we could draw it still starts pale.
    if (messages.length) messages.reduce((line, m) => {
      const row = box.children[line]
      if (m.mine) setWaiting(row, m.state === 'sending', arrived.has(m))
      return line + (m.state ? 2 : 1)
    }, 0)
    // Older messages appear above; keep looking at the same ones.
    box.scrollTop = atEnd ? box.scrollHeight : box.scrollHeight - fromEnd
    for (const key of jumping) jump(box.querySelector(`[data-outgoing="${key}"]`))
    // Too short to scroll, so ask for older ones right away.
    if (messages.length && box.scrollHeight <= box.clientHeight) scroller(log())?.scrollTo(0, 0)
  }
  messagesBox.addEventListener('load', () => {
    if (pinned) messagesBox.scrollTop = messagesBox.scrollHeight
  }, true)

  let pinned = true, shown = '', wasLoading = false
  // The messages keep clear of the glass that floats over their ends, however tall it gets.
  const sizes = new ResizeObserver(() => {
    talk.style.setProperty('--head', `${head.offsetHeight}px`)
    talk.style.setProperty('--dock', `${dock.offsetHeight}px`)
    if (pinned) messagesBox.scrollTop = messagesBox.scrollHeight
  })
  sizes.observe(head)
  sizes.observe(dock)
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
    if (opening && hasOpened()) opening = null
    const id = opening?.id ?? chatId(location.pathname)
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
    drawMessages(moved || (wasLoading && !opening))
    for (const e of [person, messagesBox]) setWaiting(e, isLoading(), wasLoading)
    wasLoading = isLoading()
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
    const message = announce(id, text, attached)
    try {
      await until(() => !isLoading(), 8000)
      if (opening) throw new Error('not_opened')
      await send(id, text, attached, () => entering(message))
      // Normally the page shows it at once. If we cannot recognise it there, do not keep ours for ever.
      setTimeout(forget, 10000, message)
    } catch (e) {
      forget(message)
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

  // The app has another language now. Only words change, so nothing that is typed, played or scrolled is lost.
  addEventListener(LANGUAGE, e => {
    const now = JSON.parse(e.detail)
    if (now.language === language) return
    ;({ language, direction, texts } = now)
    sessionStorage.setItem(LANGUAGE, e.detail)
    app.lang = language
    app.dir = back.dir = direction
    for (const e of all('*', root)) if (e.says) say(e, {})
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
