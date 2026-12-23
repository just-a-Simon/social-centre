// Our own Messenger: chats, names, photos and the conversation, nothing else.
//
// Facebook's page keeps running underneath. This script reads what that page shows, draws
// it in a layer on top, and passes clicks and new messages back. Nothing leaves the page,
// so encrypted chats work, and Rust never sees a message.
//
// Selectors rely on roles and data attributes, not on class names (which change with every
// release) or on labels (which are translated). When Facebook changes, fix `readChats`,
// `readHeader`, `readMessages` and `send`.
(() => {
  if (window.top !== window || window.opener || location.hostname !== 'www.facebook.com') return

  // ---------------------------------------------------------------- Reading the page

  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  const isEmoji = img => /emoji/.test(img.src) || (img.alt && img.getBoundingClientRect().width <= 32 && !/^(blob|data):/.test(img.src) && /\p{Extended_Pictographic}/u.test(img.alt))
  const wait = ms => new Promise(done => setTimeout(done, ms))

  /** Text as [{ text, href? }], with emoji pictures turned back into characters. */
  const rich = node => {
    const parts = []
    const add = (text, href) => {
      const last = parts.at(-1)
      if (last && last.href === href) last.text += text
      else if (text) parts.push({ text, href })
    }
    const walk = (n, href) => {
      if (n.nodeType === Node.TEXT_NODE) return add(n.data, href)
      if (n.nodeType !== Node.ELEMENT_NODE) return
      if (n.tagName === 'BR') return add('\n', href)
      if (n.tagName === 'IMG') return add(n.alt, href)
      if (n.tagName === 'A' && /^https?:/.test(n.href)) href = n.href
      for (const child of n.childNodes) walk(child, href)
    }
    walk(node)
    return parts
  }
  const plain = node => node ? rich(node).map(p => p.text).join('').replace(/\s+/g, ' ').trim() : ''
  /** Innermost elements that hold user-visible text. */
  const texts = root => all('[dir=auto]', root).filter(e => !e.querySelector('[dir=auto]'))
  const pictures = (root, min) =>
    all('img, image', root)
      .filter(e => e.getBoundingClientRect().width >= min && !(e.tagName === 'IMG' && isEmoji(e)))
      .map(e => e.currentSrc || e.src || e.getAttribute('href') || e.getAttribute('xlink:href'))
      .filter(Boolean)

  const scroller = root => {
    for (const e of root ? [root, ...all('div', root).slice(0, 40)] : [])
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
    for (let e = root?.parentElement; e; e = e.parentElement)
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
  }

  // Facebook empties rows that are scrolled far away but keeps their boxes, so remember them.
  const seen = new WeakMap()
  const readRows = (root, parse) =>
    all('[data-virtualized]', root).flatMap(row => {
      const found = parse(row)
      if (found.length) seen.set(row, found)
      return found.length ? found : seen.get(row) ?? []
    })

  const CHAT = /^\/messages\/(?:e2ee\/)?t\/([^/]+)/
  const chatId = path => path.match(CHAT)?.[1] ?? ''
  const chatList = () => all('[role=navigation] [role=grid]').find(g => g.querySelector('a[href*="/messages/"]'))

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
        name: plain(title),
        snippet: plain(snippet),
        time: plain(time),
        photos: pictures(link, 24).slice(0, 2),
        unread: Number(getComputedStyle(title.querySelector('span') ?? title).fontWeight) >= 600,
        // Next to the photo there is a hidden "Active now".
        online: Boolean(photo?.textContent.trim()),
      }]
    })
    const grid = chatList()
    if (grid) for (const chat of readRows(grid, parse)) if (!chats.has(chat.id)) chats.set(chat.id, chat)
    return [...chats.values()]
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
    return { name: plain(title), status: plain(status), photos: pictures(box, 24).slice(0, 2) }
  }

  const NOT_CONTENT = 'h4, h5, [role=toolbar], [role=button]'
  const readMessage = e => {
    // "At 12:34, Anna Nowak: see you tomorrow"
    const label = e.getAttribute('aria-label') ?? ''
    const [, time = '', author = '', summary = ''] =
      label.match(/(\d{1,2}[:.]\d{2}(?:\s?[AP]M)?)[^,:]*,\s*([^:]*(?::[^\s][^:]*)*):\s+([\s\S]*)/i) ?? []
    const own = e.getBoundingClientRect()
    const bodies = texts(e).filter(t => !t.closest(NOT_CONTENT) && plain(t))
    const media = all('img, video', e).filter(m => {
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
    return {
      element: e, mine, time, author, summary,
      avatar: avatar?.src ?? '',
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
      const note = plain(e)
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

  /** Puts `text` into Facebook's own box and presses Enter there. Throws if unsure. */
  const send = async (id, text, files) => {
    const box = composer()
    const here = () => chatId(location.pathname) === id && composer() === box && box.isConnected
    if (!box || !here()) throw new Error('Rozmowa nie jest jeszcze gotowa.')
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
    const written = () => squash(rich(box).map(p => p.text).join(''))
    const select = async () => {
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
        if (text) way()
        else document.execCommand('delete')
        await until(() => written() === wanted, 500)
      }
    }
    // Never send anything but exactly what was typed, to exactly the chat on the screen.
    if (!here() || written() !== wanted) throw new Error('Messenger nie przyjął tekstu.')

    const attached = files.length ? previews() : 0
    const enter = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
    box.dispatchEvent(new KeyboardEvent('keydown', enter))
    box.dispatchEvent(new KeyboardEvent('keyup', enter))
    const gone = () => (!wanted || !box.isConnected || !written()) && (!attached || previews() < attached)
    if (!await until(gone, files.length ? 15000 : 3000))
      throw new Error('Nie wiadomo, czy wiadomość wyszła. Sprawdź w oryginalnym widoku.')
  }

  // ---------------------------------------------------------------- Drawing

  const CSS = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none }
    * { box-sizing: border-box; margin: 0 }
    .app, .back { font: 14px/1.4 system-ui, -apple-system, sans-serif; color: #eceef2; pointer-events: auto }
    .app { position: absolute; inset: 0; display: grid; grid-template-columns: minmax(240px, 340px) 1fr;
           background: #15171c; user-select: none; -webkit-user-select: none }
    [hidden] { display: none !important }
    button { font: inherit; color: inherit; border: 0; background: none; padding: 0; text-align: inherit; cursor: default }
    button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #8ab4ff; outline-offset: -2px }
    svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; display: block }
    .side { display: flex; flex-direction: column; min-height: 0; background: #1a1d23; border-right: 1px solid #272b33 }
    .top { display: flex; align-items: center; justify-content: space-between; padding: 18px 16px 10px 20px }
    h1 { font-size: 22px; font-weight: 700 }
    .icon { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; color: #a3a9b6; flex: none }
    .icon:hover { background: #2a2e37; color: #eceef2 }
    .search { margin: 0 16px 10px; padding: 9px 14px; border: 0; border-radius: 10px; background: #262a32; color: inherit; font: inherit }
    ::placeholder { color: #8a91a0 }
    .chats { overflow-y: auto; flex: 1; padding: 0 8px 8px }
    .chat { display: flex; width: 100%; gap: 12px; align-items: center; padding: 9px 12px; border-radius: 12px }
    .chat:hover { background: #22262e }
    .chat.current { background: #a855f733 }
    .lines { min-width: 0; flex: 1 }
    .line { display: flex; gap: 8px; align-items: baseline }
    .name, .snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 }
    .name { font-weight: 500; font-size: 15px }
    .snippet, .time { color: #8f96a5; font-size: 13px }
    .unread .name { font-weight: 700 }
    .unread .snippet { color: #eceef2; font-weight: 600 }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: #a855f7; flex: none; align-self: center }
    .photo { position: relative; width: 48px; height: 48px; flex: none }
    .photo img, .letter { width: 100%; height: 100%; border-radius: 50%; object-fit: cover; display: block; background: #30343e }
    .photo.two img { position: absolute; width: 68%; height: 68% }
    .photo.two img:first-child { right: 0; top: 0 }
    .photo.two img:nth-child(2) { left: 0; bottom: 0; border: 2px solid #1a1d23 }
    .letter { display: grid; place-items: center; font-weight: 600; font-size: 18px }
    .online::after { content: ""; position: absolute; right: 0; bottom: 0; width: 13px; height: 13px;
                     border-radius: 50%; background: #31c46b; border: 2px solid #1a1d23 }
    .talk { display: flex; flex-direction: column; min-width: 0; min-height: 0 }
    header { display: flex; align-items: center; gap: 12px; padding: 12px 20px; border-bottom: 1px solid #272b33; min-height: 65px }
    header .photo { width: 40px; height: 40px }
    header .name { font-size: 16px; font-weight: 600 }
    header .snippet { display: block }
    .notice { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 10px 20px; background: #4a3514; color: #ffe2ad }
    .notice button { font-weight: 600; text-decoration: underline; flex: none }
    .messages { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 2px; overflow-anchor: none }
    .messages > :first-child { margin-top: auto }
    .note { align-self: center; color: #8f96a5; font-size: 12px; padding: 14px 0 8px; text-align: center }
    .message { display: grid; grid-template-columns: 30px minmax(0, max-content); gap: 0 8px; max-width: 72%; align-self: flex-start }
    .message .photo { width: 30px; height: 30px; align-self: end; grid-column: 1 }
    .message .letter { font-size: 13px }
    .body { grid-column: 2; display: flex; flex-direction: column; gap: 3px; align-items: flex-start; min-width: 0 }
    .mine { align-self: flex-end; grid-template-columns: minmax(0, max-content) }
    .mine .body { grid-column: 1; align-items: flex-end }
    .first { margin-top: 12px }
    .author { color: #8f96a5; font-size: 12px; padding: 0 12px }
    .bubble { padding: 8px 13px; border-radius: 18px; background: #2a2e37; white-space: pre-wrap; overflow-wrap: anywhere;
              user-select: text; -webkit-user-select: text; cursor: text; max-width: 100% }
    .mine .bubble { background: #8b3fe0; color: #fff }
    .bubble a { color: inherit }
    .bubble.other { font-style: italic; cursor: default }
    .media { border-radius: 16px; max-width: min(340px, 100%); max-height: 380px; display: block; background: #22262e }
    .empty { margin: auto; color: #8f96a5; text-align: center; padding: 24px }
    form { display: flex; align-items: flex-end; gap: 8px; padding: 12px 16px 16px }
    textarea { flex: 1; resize: none; border: 0; border-radius: 20px; padding: 10px 16px; background: #262a32; color: inherit;
               font: inherit; max-height: 160px; min-height: 40px }
    .send { background: #8b3fe0; color: #fff; border-radius: 50%; width: 40px; height: 40px }
    .send:hover { background: #9d57ea; color: #fff }
    .send:disabled { opacity: .4 }
    .files { padding: 8px 20px 0; color: #c9cdd6; display: flex; gap: 10px; align-items: center }
    .files button { text-decoration: underline }
    .error { color: #ff8a8a; padding: 8px 20px 0; user-select: text; -webkit-user-select: text }
    .full { position: absolute; inset: 0; background: #000d; display: grid; place-items: center }
    .full img { max-width: 94vw; max-height: 94vh }
    .back { position: absolute; left: 16px; bottom: 16px; padding: 10px 16px; border-radius: 20px; background: #8b3fe0;
            color: #fff; font-weight: 600; box-shadow: 0 4px 16px #0006 }
  `
  const ICONS = {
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
  const photo = (urls, name, online) => {
    const letter = () => el('div', { className: 'letter', textContent: [...name.trim()][0]?.toUpperCase() ?? '?' })
    const box = el('div', { className: `photo${urls.length > 1 ? ' two' : ''}${online ? ' online' : ''}` })
    if (!urls.length) box.append(letter())
    for (const src of urls) {
      const img = el('img', { src, alt: '', draggable: false })
      img.onerror = () => { box.classList.remove('two'); box.replaceChildren(letter()) }
      box.append(img)
    }
    return box
  }

  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(CSS)
  root.adoptedStyleSheets = [sheet]

  const search = el('input', { className: 'search', type: 'search', placeholder: 'Szukaj na liście' })
  const chatsBox = el('div', { className: 'chats' })
  const original = iconButton('page', 'Pokaż oryginalną stronę (logowanie, PIN, połączenia)')
  const header = el('header')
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

  let custom = true, current = '', files = [], busy = false
  const drafts = new Map()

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
    const list = chats.filter(c => c.name.toLocaleLowerCase().includes(wanted))
    if (!list.length) {
      const text = chats.length ? 'Brak takiej osoby na liście.' : 'Wczytuję czaty…'
      return update(chatsBox, [text], t => t, t => el('div', { className: 'empty', textContent: t }))
    }
    const key = c => JSON.stringify([c.id, c.name, c.snippet, c.time, c.photos, c.unread, c.online, c.id === current])
    update(chatsBox, list, key, c => {
      const b = el('button', { type: 'button', className: `chat${c.unread ? ' unread' : ''}${c.id === current ? ' current' : ''}` },
        photo(c.photos, c.name, c.online),
        el('div', { className: 'lines' },
          el('div', { className: 'line' }, el('span', { className: 'name', textContent: c.name }), el('span', { className: 'time', textContent: c.time })),
          el('div', { className: 'line' }, el('span', { className: 'snippet', textContent: c.snippet }), c.unread ? el('span', { className: 'dot' }) : null)))
      b.onclick = () => openChat(chats.find(x => x.id === c.id) ?? c)
      return b
    })
  }

  const drawHeader = () => {
    const chat = chats.find(c => c.id === current)
    const info = current && (readHeader() ?? chat)
    const model = info ? [{ name: info.name, status: info.status ?? '', photos: info.photos.length ? info.photos : chat?.photos ?? [], online: chat?.online }] : []
    update(header, model, JSON.stringify, i => el('div', { className: 'line', style: 'align-items:center;gap:12px;min-width:0' },
      photo(i.photos, i.name, i.online),
      el('div', { className: 'lines' }, el('div', { className: 'name', textContent: i.name }), el('span', { className: 'snippet', textContent: i.status }))))
  }

  const showFull = src => {
    const layer = el('div', { className: 'full', onclick: () => layer.remove() }, el('img', { src, alt: '' }))
    root.append(layer)
  }
  const drawMessage = m => {
    if (m.note) return el('div', { className: 'note', textContent: m.note })
    const body = el('div', { className: 'body' })
    if (m.first && m.group && !m.mine) body.append(el('div', { className: 'author', textContent: m.author }))
    for (const item of m.media) {
      if (item.video) body.append(el('video', { className: 'media', src: item.video, poster: item.poster, controls: true, preload: 'metadata' }))
      else body.append(el('img', { className: 'media', src: item.image, alt: 'Zdjęcie', onclick: () => showFull(item.image) }))
    }
    for (const parts of m.text) {
      body.append(el('div', { className: 'bubble' }, ...parts.map(p =>
        p.href ? el('a', { href: p.href, target: '_blank', rel: 'noopener', textContent: p.text }) : p.text)))
    }
    if (!m.text.length && !m.media.length) {
      // Voice messages, files, calls…: describe them and let the page handle the click.
      const b = el('button', { type: 'button', className: 'bubble other', textContent: m.summary || 'Wiadomość' })
      b.onclick = () => all('[role=button], a[href]', m.element).find(e => !e.closest('[role=toolbar]') && e.getBoundingClientRect().width > 28)?.click()
      body.append(b)
    }
    const row = el('div', { className: `message${m.mine ? ' mine' : ''}${m.first ? ' first' : ''}`, title: m.time })
    if (!m.mine) row.append(m.last ? photo(m.avatar ? [m.avatar] : [], m.author) : el('span'))
    row.append(body)
    return row
  }
  const drawMessages = changed => {
    const messages = current ? readMessages() : []
    const authors = new Set(messages.filter(m => !m.note && !m.mine).map(m => m.author))
    const avatars = new Map(messages.filter(m => m.avatar).map(m => [m.author, m.avatar]))
    const same = (a, b) => a && b && !a.note && !b.note && a.mine === b.mine && a.author === b.author
    const fallback = chats.find(c => c.id === current)
    messages.forEach((m, i) => {
      if (m.note) return
      m.first = !same(messages[i - 1], m)
      m.last = !same(m, messages[i + 1])
      m.group = authors.size > 1
      m.avatar = avatars.get(m.author) ?? (m.group ? '' : fallback?.photos[0] ?? '')
    })
    const box = messagesBox
    const fromEnd = box.scrollHeight - box.scrollTop
    const atEnd = changed || fromEnd - box.clientHeight < 60
    if (messages.length) update(box, messages, ({ element, ...m }) => current + JSON.stringify(m), drawMessage)
    else update(box, [current ? 'Wczytuję rozmowę…' : 'Wybierz rozmowę z listy.'], t => t, t => el('div', { className: 'empty', textContent: t }))
    // Older messages appear above; keep looking at the same ones.
    box.scrollTop = atEnd ? box.scrollHeight : box.scrollHeight - fromEnd
    // Too short to scroll, so ask for older ones right away.
    if (messages.length && box.scrollHeight <= box.clientHeight) scroller(log())?.scrollTo(0, 0)
  }
  messagesBox.addEventListener('load', () => {
    if (pinned) messagesBox.scrollTop = messagesBox.scrollHeight
  }, true)

  let pinned = true
  const draw = () => {
    if (!host.isConnected) document.documentElement.append(host)
    const here = onMessages()
    app.hidden = !here || !custom
    back.hidden = !here || custom
    if (app.hidden) return
    chats = readChats()
    const id = chatId(location.pathname)
    const changed = id !== current
    if (changed) {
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
    drawMessages(changed)
    resize()
  }

  // ---------------------------------------------------------------- Events

  const submit = async () => {
    const text = input.value.trim(), id = current, attached = files
    if (busy || (!text && !attached.length)) return
    busy = true
    setError('')
    resize()
    try {
      await send(id, text, attached)
      if (current === id) { input.value = ''; setFiles([]) } else drafts.delete(id)
    } catch (e) {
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

  // Facebook listens for keys everywhere. Registered first, this keeps ours to ourselves.
  const guard = e => {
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
  const later = () => { timer ??= setTimeout(() => { timer = undefined; draw() }, 120) }
  const start = () => {
    new MutationObserver(later).observe(document.body, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ['src', 'aria-current', 'aria-label', 'role'],
    })
    // Addresses change without any event, and a missed change should not last.
    setInterval(later, 2000)
    draw()
  }
  if (document.body) start()
  else addEventListener('DOMContentLoaded', start)
})()
