  // The view of chats that Messenger and Instagram share: the list, names and the conversation, nothing else.
  //
  // The page of the service keeps running underneath. `messenger.js` and `instagram.js` read what it shows; this draws
  // it in a layer on top, and passes clicks and new messages back, so encrypted chats work. Only the unread messages leave
  // the page, for the list of all services in the bar; see `readUnread` and `inbox.rs`. Rust passes them on and keeps none.
  // This file is put into those two at "CHATS", so it shares their scope.

  // ---------------------------------------------------------------- Our own texts

  // In the language of the app, unlike the page, which has the one of the account.
  let { language, direction, texts } = /*TEXTS*/{}
  // The app may have changed it since it opened this view.
  const LANGUAGE = 'social-centre-language'
  // Questions of the app: which chats are unread, whether the page can go to one of them, what is written there, and
  // whether it takes a message for it. See `inbox.js` and `inbox.rs`.
  const UNREAD = 'social-centre-unread', OPEN = 'social-centre-open', TALK = 'social-centre-talk', SAY = 'social-centre-say'
  try { ({ language, direction, texts } = JSON.parse(sessionStorage.getItem(LANGUAGE)) ?? { language, direction, texts }) } catch {}
  /** Gives `e` texts by their names, such as `{ title: 'send' }`, and keeps the names for a change of language. */
  const say = (e, names) => {
    e.says = { ...e.says, ...names }
    for (const [property, name] of Object.entries(e.says)) e[property] = texts[name] ?? name
    return e
  }

  // ---------------------------------------------------------------- Reading a page

  const all = (selector, root = document) => [...root.querySelectorAll(selector)]
  // Engines slow down the clocks of a page out of sight to about one tick in a second. The questions of the app come more
  // often, so they wake whoever has waited long enough; see `wake`.
  const sleepers = new Set()
  const wait = ms => new Promise(done => {
    const sleeper = { due: Date.now() + ms, done: () => { sleepers.delete(sleeper); done() } }
    sleepers.add(sleeper)
    setTimeout(sleeper.done, ms)
  })
  const wake = () => { for (const { due, done } of [...sleepers]) if (due <= Date.now()) done() }

  /** Text with emoji pictures turned back into characters. */
  const rich = node => {
    if (node.nodeType === Node.TEXT_NODE) return node.data
    if (node.tagName === 'BR') return '\n'
    if (node.tagName === 'IMG') return node.alt
    return [...node.childNodes].map(rich).join('')
  }

  const scroller = root => {
    for (const e of root ? [root, ...all('div', root).slice(0, 40)] : [])
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
    for (let e = root?.parentElement; e; e = e.parentElement)
      if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(e).overflowY)) return e
  }

  const squash = text => text.replace(/[\s\u200b\ufeff]+/g, '')
  const until = async (test, ms) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (test()) return true
    return Boolean(test())
  }

  /*ARCHIVE*/

  /** Draws the view over a `page`, an object with what `messenger.js` and `instagram.js` know about theirs. */
  const chatView = page => {
    // While `send` edits the page's own box, so that `guard` can tell its input from the user's.
    let editing = false
    const edit = action => {
      editing = true
      try { action() } finally { editing = false }
    }

    /** Puts `text` into the page's own box and presses Enter there, right after `beforeEnter`. Throws the name of a text if unsure. */
    const send = async (id, text, files, beforeEnter) => {
      const box = page.composer()
      const here = () => page.chatId() === id && page.composer() === box && box.isConnected
      // Where a page can tell whose box this is, it has to be sure.
      const other = () => page.showsOther(id) || page.takes?.(id) === false
      await until(() => !other(), 2000)
      if (!box || !here() || other()) throw new Error('not_ready')
      const form = page.form(box)
      const previews = () => all('img, video', form).filter(e => /^(blob|data):/.test(e.src)).length + all('[role=list] [role=listitem]', form).length

      // Something chosen on the original page, or by us but shown too late, would go along.
      if (page.takes && previews()) throw new Error('not_ready')
      if (page.accepts && !files.every(page.accepts)) throw new Error('file_refused')

      if (files.length) {
        const input = form.querySelector('input[type=file]') ?? page.main().querySelector('input[type=file]')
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
      /* Flat and light: no glass, no shadows and nothing to blur, so that scrolling only moves what is drawn already. */
      .app { --bg: #000; --text: #f1f3f7; --dim: #a7adba; --soft: #c6cbd6; --focus: #8ab4ff; --bad: #ff9a9a;
             --warn: #33250f; --warntext: #ffe2ad; --accent: #8b3fe0; --mine: #3d2766; --minetext: #f3ecff;
             --hover: #ffffff12; --current: #a855f733; --field: #17171a; --bubble: #1c1c20; --line: #ffffff14; --thumb: #ffffff33;
             --ease: cubic-bezier(.2, .8, .2, 1); --spring: cubic-bezier(.3, 1.5, .5, 1); color-scheme: dark }
      /* "only" keeps the engine from darkening it when the user wants it light on a dark system; see dark.js. */
      .app.light { --bg: #eeeef1; --text: #191c22; --dim: #525968; --soft: #434a58; --focus: #1a5fd8; --bad: #b3261e;
             --warn: #fff0cf; --warntext: #6b4700; --mine: #e2d3fa; --minetext: #2a1450;
             --hover: #1b1d220d; --current: #a855f726; --field: #fff; --bubble: #fff; --line: #1b1d221a; --thumb: #1b1d2238; color-scheme: only light }
      /* Each service keeps its own colours. Those of Messenger are above. */
      .app { --look: linear-gradient(135deg, #0a7cff, #a033ff 60%, #ff5280) }
      .app.instagram { --look: linear-gradient(135deg, #f58529, #dd2a7b 50%, #8134af); --accent: #c9256f; --dot: #ee3a86;
             --mine: #5a1f45; --minetext: #ffe9f4; --current: #dd2a7b38 }
      .app.instagram.light { --mine: #fbd5e6; --minetext: #4b0f30; --current: #dd2a7b24 }
      .back.instagram { background: #c9256f }
      * { box-sizing: border-box; margin: 0 }
      .app, .back { font: 14px/1.4 system-ui, -apple-system, sans-serif; color: var(--text); pointer-events: auto }
      .app { position: absolute; inset: 0; isolation: isolate; display: grid; grid-template-columns: minmax(240px, 340px) 1fr;
             background: var(--bg);
             user-select: none; -webkit-user-select: none }
      [hidden] { display: none !important }
      button { font: inherit; color: inherit; border: 0; background: none; padding: 0; text-align: inherit; cursor: default }
      button:focus-visible, input:focus-visible { outline: 2px solid var(--focus, #8ab4ff); outline-offset: -2px }
      svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; display: block }
      .side { display: flex; flex-direction: column; min-height: 0; padding-inline-start: 8px; border-inline-end: 1px solid var(--line) }
      .top { display: flex; align-items: center; justify-content: space-between; padding-block: 16px 12px; padding-inline: 22px 14px }
      h1 { display: flex; align-items: center; gap: 10px; font-size: 22px; font-weight: 700 }
      /* The mark of the service, a drop in its colours. */
      h1::before { content: ""; width: 14px; height: 14px; border-radius: 50% 50% 50% 4px; background: var(--look) }
      .app[dir=rtl] h1::before { border-radius: 50% 50% 4px 50% }
      .icon { width: 36px; height: 36px; border-radius: 50%; display: grid; place-items: center; color: var(--soft); flex: none;
              transition: background-color .2s, color .2s, opacity .2s, scale .32s var(--spring) }
      .icon:hover { background-color: var(--hover); color: var(--text) }
      .icon:active { scale: .9 }
      .search { margin: 0 14px 10px; padding: 9px 16px; border: 0; border-radius: 20px; background: var(--field); color: inherit; font: inherit; -webkit-appearance: none; appearance: none }
      ::placeholder { color: var(--dim); opacity: 1 }
      .chats { position: relative; overflow-y: auto; flex: 1; padding: 4px 10px 12px }
      .chat { display: flex; width: 100%; gap: 12px; align-items: center; padding: 9px 12px; border-radius: 16px; transition: background-color .2s, opacity .4s ease-out }
      .chat:hover { background: var(--hover) }
      .chat.current { background: var(--current) }
      /* On its way over others. The colour of a chosen one lets them through. */
      .chat.passing { position: relative; z-index: 1; background-color: var(--bg); transition: none }
      .chat.current.passing { background-image: linear-gradient(var(--current), var(--current)) }
      /* Those of the engine fade in and out, which costs much where there is no graphics chip to do it. A Mac has one. */
      .bars .messages { padding-inline-end: 17px; scrollbar-gutter: stable }
      .bars ::-webkit-scrollbar { width: 9px }
      .bars ::-webkit-scrollbar-thumb { border: 2px solid transparent; border-radius: 5px; background: var(--line) content-box; background-color: var(--thumb) }
      .photo { position: relative; flex: none; width: 44px; height: 44px; border-radius: 50%; background: var(--hover) }
      /* Something new has a ring around it, like the stories there. */
      .instagram .unread .photo:not(.two) { background: var(--look) }
      .instagram .unread .photo:not(.two) img { inset: 2px; width: calc(100% - 4px); height: calc(100% - 4px); border: 2px solid var(--bg) }
      .photo img { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 50%; object-fit: cover }
      /* Two people of a group. */
      .photo.two { background: none }
      .photo.two img { width: 70%; height: 70%; inset: 0 auto auto 0 }
      .photo.two img + img { inset: auto 0 0 auto }
      .lines { min-width: 0; flex: 1 }
      .line { display: flex; gap: 8px; align-items: baseline }
      .name, .snippet { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 }
      .name { font-weight: 500; font-size: 15px }
      .snippet, .time { color: var(--dim); font-size: 13px }
      .current .snippet, .current .time { color: var(--soft) }
      .unread .name { font-weight: 700 }
      .unread .snippet { color: var(--text); font-weight: 600 }
      .trouble { color: var(--bad) }
      .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--dot, #a855f7); flex: none; align-self: center; animation: pop .32s var(--spring) }
      .online::after { content: ""; display: inline-block; width: 9px; height: 9px; margin-inline-start: 7px; border-radius: 50%; background: #31c46b }
      /* The conversation fills the pane; the header and the box for writing float over its ends. */
      .talk { position: relative; display: flex; flex-direction: column; justify-content: space-between; min-width: 0; min-height: 0 }
      .head, .dock { position: relative; z-index: 1; display: flex; flex-direction: column; gap: 8px; padding-block: 14px; padding-inline: 14px 18px; pointer-events: none }
      .head > *, .dock > * { pointer-events: auto }
      /* Messages fade out behind both ends. A picture on top costs far less than a mask on what scrolls. The scroll bar stays clear. */
      .head::before, .dock::before { content: ""; position: absolute; z-index: -1; inset: 0; inset-inline-end: 15px; pointer-events: none }
      .head::before { bottom: -14px; background: linear-gradient(var(--bg) calc(100% - 26px), transparent) }
      .dock::before { top: -14px; background: linear-gradient(transparent, var(--bg) 26px) }
      .dock:not(:has(> :not([hidden]))) { padding: 0 }
      .dock:not(:has(> :not([hidden])))::before { content: none }
      header { display: flex; align-items: center; gap: 12px; padding-inline: 12px 4px; min-height: 48px }
      .person { flex: 1; min-width: 0 }
      .person .photo { width: 40px; height: 40px }
      header .name { font-size: 16px; font-weight: 600 }
      header .snippet { display: block; color: var(--soft) }
      .notice { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 10px 20px; border-radius: 22px; background: var(--warn); color: var(--warntext) }
      .notice button { font-weight: 600; text-decoration: underline; flex: none }
      .messages { position: absolute; inset: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 2px; overflow-anchor: none;
                  padding: calc(var(--head, 76px) + 8px) 26px calc(var(--dock, 78px) + 6px); scroll-padding: var(--head, 76px) 0 var(--dock, 78px) }
      /* From right to left. Names and messages keep the direction of their own words. */
      .app[dir=rtl] :is(.name, .snippet, .author, .bubble, textarea) { unicode-bidi: plaintext }
      .app[dir=rtl] :is(.name, .snippet, .author) { text-align: right }
      .messages > :first-child { margin-top: auto }
      .note { align-self: center; color: var(--dim); font-size: 12px; padding: 14px 0 8px; text-align: center }
      .message { max-width: 72%; align-self: flex-start }
      .body { display: flex; flex-direction: column; gap: 3px; align-items: flex-start; min-width: 0 }
      .mine { align-self: flex-end }
      .mine .body { align-items: flex-end }
      .first { margin-top: 12px }
      .message { transition: opacity .35s ease-out }
      .messages, .person { transition: opacity .4s ease-out }
      /* Pale at once, but back to normal slowly. */
      .waiting { opacity: .55; transition: none }
      .author { color: var(--dim); font-size: 12px; padding: 0 12px }
      .bubble { padding: 8px 14px; border-radius: 18px; background: var(--bubble); white-space: pre-wrap; overflow-wrap: anywhere;
                user-select: text; -webkit-user-select: text; cursor: text; max-width: 100% }
      .mine .bubble { background: var(--mine); color: var(--minetext) }
      .bubble.other { font-style: italic; cursor: default }
      .bubble.share { display: grid; gap: 4px; width: 260px; cursor: default; user-select: none; -webkit-user-select: none }
      .share img { width: calc(100% + 28px); margin: -8px -14px 4px; max-height: 320px; object-fit: cover; border-radius: 18px 18px 0 0 }
      .share span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; font-size: 13px }
      .buttons { display: flex }
      .person { display: flex; gap: 12px; align-items: center }
      .media { border-radius: 18px; max-width: min(340px, 100%); max-height: 380px; display: block; background: var(--hover) }
      .state { align-self: flex-end; color: var(--soft); font-size: 11px; padding: 2px 6px 0 }
      .state.failed { color: var(--bad); font-weight: 600 }
      .empty { margin: auto; color: var(--dim); text-align: center; padding: 24px }
      form { display: flex; align-items: flex-end; gap: 6px; padding: 4px; border-radius: 24px; background: var(--field) }
      /* Sending takes the focus away for a moment. */
      form:is(.busy, :has(textarea:focus-visible)) { outline: 1.5px solid var(--focus); outline-offset: -1px }
      form .icon { width: 40px; height: 40px }
      textarea { flex: 1; min-width: 0; resize: none; border: 0; border-radius: 20px; padding: 10px 14px; background: none; color: inherit;
                 font: inherit; max-height: 160px; min-height: 40px; outline: none }
      .send, .send:hover { background-color: var(--accent); color: #fff }
      .send:disabled { background-color: transparent; color: var(--dim); scale: .9 }
      .files, .error { padding: 9px 18px; border-radius: 18px; background: var(--field) }
      /* What appears between the messages and the box for writing. */
      .files, .error, .notice { animation: rise .28s var(--ease) }
      .files { color: var(--text); display: flex; gap: 10px; align-items: center; overflow-wrap: anywhere }
      .files span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden }
      .files button { flex: none; text-decoration: underline }
      .error { color: var(--bad); user-select: text; -webkit-user-select: text }
      .full { position: absolute; inset: 0; background: #000000d9; display: grid; place-items: center; pointer-events: auto; animation: appear .2s; transition: opacity .16s }
      .full.leaving { opacity: 0; pointer-events: none }
      .full img { max-width: 94vw; max-height: 94vh; border-radius: 14px; animation: grow .3s var(--ease) }
      @keyframes appear { from { opacity: 0 } }
      @keyframes grow { from { transform: scale(.94) } }
      @keyframes pop { from { transform: scale(0) } }
      @keyframes rise { from { opacity: 0; transform: translateY(8px) } }
      .back { position: absolute; left: 16px; bottom: 16px; padding: 11px 18px; border-radius: 22px; background: #8b3fe0; color: #fff; font-weight: 600; animation: rise .28s ease-out }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important } }
    `
    const ICONS = {
      sun: ['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19'],
      moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z'],
      page: ['M4 5h16v14H4z', 'M4 9h16'],
      home: ['M4 11l8-7 8 7', 'M6 10v10h12V10'],
      clip: ['M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7'],
      send: ['M12 19V5', 'M6 11l6-6 6 6'],
    }

    // The services forbid building pages from strings of HTML, and so would good sense.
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
    const original = iconButton('page', page.words?.original ?? 'original')
    const home = page.goHome ? iconButton('home', 'home') : null
    const person = el('div', { className: 'person' })
    const theme = iconButton('sun', 'light')
    const header = el('header', {}, person, theme)
    const notice = el('div', { className: 'notice', hidden: true }, say(el('span'), { textContent: page.words?.asks ?? 'asks' }),
      say(el('button', { type: 'button', onclick: () => setCustom(false) }), { textContent: 'show' }))
    const messagesBox = el('div', { className: 'messages' })
    const error = el('div', { className: 'error', hidden: true })
    const fileNames = el('span')
    const filesBar = el('div', { className: 'files', hidden: true }, fileNames,
      say(el('button', { type: 'button', onclick: () => setFiles([]) }), { textContent: 'remove' }))
    const picker = el('input', { type: 'file', multiple: true, hidden: true })
    const attach = iconButton('clip', 'attach')
    const input = say(el('textarea', { rows: 1 }), { placeholder: 'write', ariaLabel: 'write' })
    const sendButton = iconButton('send', 'send', 'icon send')
    const form = el('form', {}, picker, attach, input, sendButton)
    const head = el('div', { className: 'head' }, header, notice)
    // Why the page does not let anyone write there, such as after being blocked.
    const closed = el('div', { className: 'files', hidden: true })
    const dock = el('div', { className: 'dock' }, error, filesBar, closed, form)
    const talk = el('div', { className: 'talk' }, head, messagesBox, dock)
    const app = el('div', { className: `app ${page.look ?? ''}`, lang: language, dir: direction },
      el('div', { className: 'side' },
        el('div', { className: 'top' }, say(el('h1'), { textContent: 'chats' }), el('div', { className: 'buttons' }, home, original)), search, chatsBox),
      talk)
    const back = say(el('button', { className: `back ${page.look ?? ''}`, dir: direction, type: 'button', onclick: () => setCustom(true) }), { textContent: 'back' })
    root.append(app, back)
    app.classList.toggle('bars', !/^Mac/.test(navigator.platform))

    // Tells the app that ⌘A should select text here.
    for (const type of ['focusin', 'focusout'])
      root.addEventListener(type, e => host.toggleAttribute('data-editing', type === 'focusin' && e.target.matches('input, textarea')))

    let custom = true, current = '', files = [], busy = false
    // What was written or chosen in other chats and not sent.
    const drafts = new Map()
    const draftOf = id => drafts.get(id) ?? { text: '', files: [] }
    // Why something of the current chat did not go out. It stays with what came back.
    let failure = ''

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
      noteUnsent()
      form.classList.toggle('busy', busy)
      sendButton.disabled = !page.composer() || (!input.value.trim() && !files.length)
    }

    /** Lets `may-sleep.js` know, which cannot look into our layer. */
    const noteUnsent = () => {
      const unsent = [{ text: input.value, files }, ...[...drafts].filter(([id]) => id !== current).map(([, draft]) => draft)]
      host.toggleAttribute('data-unsent', busy || unsent.some(({ text, files }) => files.length > 0 || Boolean(text.trim())))
    }

    /** Something `waiting` is pale. If it `was` so before, but is drawn anew, it still brightens slowly. */
    const setWaiting = (e, waiting, was) => {
      if (was && !waiting) {
        e.classList.add('waiting')
        e.offsetWidth // Without this, the browser would never see it pale.
      }
      e.classList.toggle('waiting', waiting)
    }

    // Only `transform` and `opacity` move: the engine does that by itself, even while the page below is busy.
    const still = matchMedia('(prefers-reduced-motion: reduce)')
    const GLIDE = { duration: 360, easing: 'cubic-bezier(.2, .8, .2, 1)' }
    const JUMP = { duration: 420, easing: 'cubic-bezier(.3, 1.3, .5, 1)' }
    const IN_PLACE = { x: 0, y: 0, scale: 1 }
    /** Moves `row` to its place from where it is seen now. A message grows from the lower corner on the side of its author. */
    const move = (row, { x = 0, y = 0, scale = 1, ...look }, how = GLIDE) => {
      if (still.matches) return
      const transformOrigin = row.classList.contains('mine') === (direction === 'rtl') ? '0 100%' : '100% 100%'
      row.motion?.cancel()
      row.motion = row.animate([
        { transformOrigin, transform: `translate(${x}px, ${y}px) scale(${scale})`, ...look },
        { transformOrigin, transform: 'none' },
      ], how)
    }
    /** How far `row` still is from its place. */
    const away = row => {
      if (!row.motion || ['idle', 'finished'].includes(row.motion.playState)) return IN_PLACE
      const { a, e, f } = new DOMMatrix(getComputedStyle(row).transform)
      return { x: e, y: f, scale: a }
    }
    /** Where the lower edge of each row is, and what `settle` needs to go on from there. */
    const places = (box, key = row => row) => new Map([...box.children].map(row =>
      [key(row), { at: row.offsetTop + row.offsetHeight - box.scrollTop, ...away(row) }]))
    /** After a change, lets the rows glide from their old `places` to the new ones. One that was not there may `enter`.
     *  Those that `stays` names are left alone. */
    const settle = (box, old, key, { enter, stays } = {}) => {
      if (still.matches) return
      const height = box.clientHeight
      for (const row of box.children) {
        const at = row.offsetTop + row.offsetHeight - box.scrollTop
        if (at < 0 || at - row.offsetHeight > height) continue // Nobody sees it.
        const from = old.get(key(row))
        if (!from) { enter?.(row); continue }
        if (stays?.(row, from.at - at)) continue
        // From no further than the edge of what is seen.
        const way = Math.max(-height, Math.min(height, from.at - at))
        const isNew = !row.motion && (from.x || from.y || from.scale !== 1)
        // Places are whole pixels, so one may be a matter of rounding.
        if (Math.abs(way) > 1 || isNew) move(row, { x: from.x, y: from.y + way, scale: from.scale })
      }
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
        opening = { id: chat.id, from: page.chatId(), until: patience(), late: false }
        setError('')
      }
      page.openChat(chat, () => host.hasAttribute('data-unsent'))
      draw()
    }
    /** Whether the page has caught up or went to yet another chat. Notes when it is late. */
    const hasOpened = () => {
      const { id, from } = opening, at = page.chatId()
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
      if (at !== id || page.showsOther(id)) return false
      if (page.readMessages().length) return true
      // Perhaps nobody has written there yet. The page names the chat a moment before it shows the messages.
      if (!page.shows(chats.find(c => c.id === id))) return false
      opening.empty ??= Date.now()
      return Date.now() - opening.empty > 1000
    }

    /** One picture, or two for a group. Without any, as in Messenger, there is no place for them either. */
    const photo = urls => urls?.length ? el('span', { className: `photo${urls.length > 1 ? ' two' : ''}` },
      ...urls.slice(0, 2).map(src => el('img', { src, alt: '', draggable: false, onerror: e => e.target.remove() }))) : null

    let chats = []
    const empty = name => say(el('div', { className: 'empty' }), { textContent: name })
    const drawChats = () => {
      const wanted = search.value.trim().toLocaleLowerCase()
      const list = chats.filter(c => `${c.name}\n${c.nick}`.toLocaleLowerCase().includes(wanted))
      if (!list.length) {
        return update(chatsBox, [chats.length ? 'nobody' : 'loading_chats'], name => name, empty)
      }
      const chatOf = row => row.chat, old = places(chatsBox, chatOf)
      const troubleOf = c => c.id === current ? '' : texts[draftOf(c.id).failure] ?? ''
      const key = c => JSON.stringify([c.id, c.name, c.snippet, c.time, c.unread, c.online, c.photos, troubleOf(c)])
      update(chatsBox, list, key, c => {
        const b = el('button', { type: 'button', className: `chat${c.unread ? ' unread' : ''}` }, photo(c.photos),
          el('div', { className: 'lines' },
            el('div', { className: 'line' }, el('span', { className: `name${c.online ? ' online' : ''}`, textContent: c.name }), el('span', { className: 'time', textContent: c.time })),
            el('div', { className: 'line' }, el('span', { className: `snippet${troubleOf(c) ? ' trouble' : ''}`, textContent: troubleOf(c) || c.snippet }), c.unread ? el('span', { className: 'dot' }) : null)))
        b.chat = c.id
        b.onclick = () => choose(chats.find(x => x.id === c.id) ?? c)
        return b
      })
      // Not a part of the key: a new row could not brighten.
      list.forEach((c, i) => {
        const row = chatsBox.children[i], chosen = c.id === current
        row.classList.toggle('current', chosen)
        setWaiting(row, chosen && isLoading(), chosen && wasLoading)
      })
      settle(chatsBox, old, chatOf)
      // Only one that goes up passes the others.
      for (const row of chatsBox.children) {
        if (!row.motion || row.motion.playState === 'finished' || !(away(row).y > row.offsetHeight / 2)) continue
        row.classList.add('passing')
        row.motion.onfinish = row.motion.oncancel = () => row.classList.remove('passing')
      }
    }

    const drawHeader = () => {
      const chat = chats.find(c => c.id === current)
      const info = current && ((!opening && page.readHeader()) || chat)
      const model = info ? [{ name: page.nameOf?.(current) ?? info.name, status: info.status ?? '', online: chat?.online, photos: info.photos ?? chat?.photos }] : []
      const lines = i => el('div', { className: 'lines' },
        el('div', { className: `name${i.online ? ' online' : ''}`, textContent: i.name }), el('span', { className: 'snippet', textContent: i.status }))
      update(person, model.flatMap(i => i.photos?.length ? [{ photos: i.photos }, i] : [i]), JSON.stringify, i => i.name === undefined ? photo(i.photos) : lines(i))
    }

    const showFull = src => root.append(el('div', { className: 'full', onclick: hideFull }, el('img', { src, alt: '' })))
    const hideFull = () => {
      const layer = root.querySelector('.full:not(.leaving)')
      layer?.classList.add('leaving')
      setTimeout(() => layer?.remove(), still.matches ? 0 : 160)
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
        if (item.audio) body.append(el('audio', { src: item.audio, controls: true, preload: 'none' }))
        else if (item.video) body.append(el('video', { className: 'media', src: item.video, poster: item.poster, controls: true, preload: 'metadata' }))
        else body.append(say(el('img', { className: 'media', src: item.image, onclick: () => showFull(item.image) }), { alt: 'photo' }))
      }
      if (m.share) {
        const { image, title, text } = m.share
        // The page opens it, as it knows how.
        body.append(el('button', { type: 'button', className: 'bubble share', onclick: () => page.openMessage(m) },
          image ? el('img', { src: image, alt: '', onerror: e => e.target.remove() }) : null,
          title ? el('b', { textContent: title }) : null, text ? el('span', { textContent: text }) : null))
      }
      // Links are plain text on purpose: they lead out of the service, but can be copied.
      for (const text of m.text) body.append(el('div', { className: 'bubble', textContent: text }))
      if (!m.text.length && !m.media.length && !m.share) {
        // Voice messages, files, calls…: describe them and let the page handle the click.
        const b = el('button', { type: 'button', className: 'bubble other', textContent: m.summary })
        if (!m.summary) say(b, { textContent: 'message' })
        b.onclick = () => page.openMessage(m)
        body.append(b)
      }
      const row = el('div', { className: `message${m.mine ? ' mine' : ''}${m.first ? ' first' : ''}`, title: m.time ?? '' })
      if (m.outgoing) row.dataset.outgoing = m.outgoing
      row.append(body)
      return row
    }
    // The conversation as it was drawn last, for the small window of the app.
    let drawnMessages = []
    // Messages that the page does not show yet, and those of the user that it showed before.
    let outgoing = [], lastKey = 0, before = []
    /** The user's messages that came after `before`. The page may have drawn the older ones anew. */
    const newOnPage = messages => {
      const mine = messages.filter(m => m.mine)
      const same = (a, b) => a.element === b.element || (page.isGone(b) && a.text.join('\n') === b.text.join('\n'))
      for (let end = mine.length; end > 0; end--) {
        const size = Math.min(end, before.length)
        if (size && before.slice(-size).every((b, i) => same(mine[end - size + i], b))) return mine.slice(end)
      }
      return mine
    }
    const announce = (id, text, attached) => {
      const message = { id, key: ++lastKey, entered: false, text: [...attached.map(f => f.name), text].filter(Boolean) }
      outgoing.push(message)
      drawMessages(false, true)
      return message
    }
    /** From now on, the page may show it. Everything there so far is older. */
    const entering = message => {
      if (message.id === current && !app.hidden) drawMessages(false)
      // Another one that is still on its way will show up as new.
      if (!outgoing.some(o => o.id === message.id && o.entered)) before = page.readMessages().filter(m => m.mine)
      message.entered = true
    }
    const forget = message => {
      if (!outgoing.includes(message)) return
      outgoing = outgoing.filter(o => o !== message)
      if (message.id === current && !app.hidden) drawMessages(false)
    }
    /** Makes a new message jump out of the box where it was written. */
    const jump = row => {
      const from = input.getBoundingClientRect(), to = row.getBoundingClientRect()
      // Our messages are at the end of the line.
      const side = direction === 'rtl' ? 'left' : 'right'
      move(row, { x: from[side] - to[side], y: from.bottom - to.bottom, scale: .8 }, JUMP)
    }

    let drawn = 0, quiet = 0
    /** `moved` when the conversation is another one or has just loaded. Those start at the end, and others stay there. */
    const drawMessages = (moved, toEnd = moved) => {
      const messages = current && !opening ? page.readMessages() : []
      // Those that the page shows now, with the number that ours had until then.
      const arrived = new Map()
      if (outgoing.some(o => o.id === current)) {
        const isExpected = o => o.id === current && o.entered
        for (const m of outgoing.some(isExpected) ? newOnPage(messages) : []) {
          const index = outgoing.findIndex(isExpected)
          if (index < 0) break
          arrived.set(m, outgoing.splice(index, 1)[0].key)
          before.push(m)
        }
        const author = messages.findLast(m => m.mine)?.author
        for (const { id, key, text } of outgoing)
          if (id === current) messages.push({ outgoing: key, mine: true, author, text, media: [], state: 'sending' })
      }
      drawnMessages = messages
      const authors = new Set(messages.filter(m => !m.note && !m.mine).map(m => m.author))
      const same = (a, b) => a && b && !a.note && !b.note && a.mine === b.mine && a.author === b.author
      const fallback = chats.find(c => c.id === current)
      page.learn?.(fallback, messages)
      const real = new Map(messages.filter(m => m.name).map(m => [m.author, m.name]))
      messages.forEach((m, i) => {
        if (m.note) return
        m.first = !same(messages[i - 1], m)
        m.group = authors.size > 1 || m.inGroup
        m.shownAs = real.get(m.author) ?? m.author
      })
      const box = messagesBox
      const fromEnd = box.scrollHeight - box.scrollTop
      const atEnd = toEnd || fromEnd - box.clientHeight < 60
      const keyOf = row => row.dataset.outgoing ?? row
      const old = places(box, keyOf), last = [...box.children].findLast(row => row.matches('.message'))
      // A line of its own, so that a new state does not draw the message (and its video) again.
      const lines = messages.flatMap(({ state, ...m }) => state ? [m, { state }] : [m])
      const jumping = messages.filter(m => m.outgoing && !box.querySelector(`[data-outgoing="${m.outgoing}"]`)).map(m => m.outgoing)
      if (messages.length) update(box, lines, ({ element, ...m }) => current + JSON.stringify(m), drawMessage)
      else {
        // The page names a conversation a moment before it shows the messages, so only time tells that there are none.
        const isOpen = current && !opening && page.shows(fallback)
        if (isOpen && !quiet) setTimeout(later, 1600)
        quiet = isOpen ? quiet || Date.now() : 0
        update(box, [opening?.late ? 'not_loaded' : !current ? 'choose' : quiet && Date.now() - quiet > 1500 ? 'no_messages' : 'loading_chat'], name => name, empty)
      }
      const taken = new Map()
      // Pale until it is sent. One that was sent before we could draw it still starts pale.
      if (messages.length) messages.reduce((line, m) => {
        const row = box.children[line]
        if (m.mine) setWaiting(row, m.state === 'sending', arrived.has(m))
        if (arrived.has(m)) taken.set(row, String(arrived.get(m)))
        return line + (m.state ? 2 : 1)
      }, 0)
      // Keep looking at the same ones, whether older messages appear above or new ones below.
      const anchor = [...box.children].find(row => old.get(row)?.at > 0)
      if (atEnd) box.scrollTop = box.scrollHeight
      else if (anchor) box.scrollTop = anchor.offsetTop + anchor.offsetHeight - old.get(anchor).at
      else box.scrollTop = box.scrollHeight - fromEnd
      const isMore = messages.length > drawn
      drawn = messages.length
      if (moved) {
        if (wasLoading && messages.length) move(box, { y: 10 })
      } else if (atEnd) settle(box, old, row => taken.get(row) ?? keyOf(row), { enter: row => {
        if (row.matches('.state')) move(row, { opacity: 0 })
        // Not one that is only drawn anew, such as when its picture has loaded.
        else if (isMore && !row.dataset.outgoing && (!last?.isConnected || last.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING))
          move(row, { y: 14, scale: .96, opacity: 0 })
      }, stays: (row, way) => {
        // The words under a message would slide over the next one.
        if (!row.matches('.state')) return false
        if (Math.abs(way) > 1) move(row, { opacity: 0 })
        return true
      } })
      for (const key of jumping) jump(box.querySelector(`[data-outgoing="${key}"]`))
      // Too short to scroll, so ask for older ones right away.
      if (messages.length && box.scrollHeight <= box.clientHeight) page.showOlder()
    }
    messagesBox.addEventListener('load', () => {
      if (pinned) messagesBox.scrollTop = messagesBox.scrollHeight
    }, true)

    // How high the conversation was when it was last looked at. Until `sizes` has noticed a new height, scrolling tells nothing.
    let height = 0
    let pinned = true, shown = '', wasLoading = false
    // The messages keep clear of what floats over their ends, however tall it gets.
    const sizes = new ResizeObserver(() => {
      talk.style.setProperty('--head', `${head.offsetHeight}px`)
      talk.style.setProperty('--dock', `${dock.offsetHeight}px`)
      height = messagesBox.clientHeight
      if (pinned) messagesBox.scrollTop = messagesBox.scrollHeight
    })
    sizes.observe(head)
    sizes.observe(dock)
    // The window, or the list of apps on Linux, may leave it less room.
    sizes.observe(messagesBox)
    // Nobody could stop what plays in a hidden layer, and the app cannot look into it.
    const pause = () => all('audio, video', root).forEach(media => media.pause())
    const draw = () => {
      if (!host.isConnected) document.documentElement.append(host)
      if (page.leaves?.()) { custom = true; return }
      shown = location.pathname
      const here = page.isHere()
      app.hidden = !here || !custom
      back.hidden = !here || custom
      // The scroll bar of the page itself would stay beside our layer.
      if (page.scrolls) document.documentElement.style.scrollbarWidth = app.hidden ? '' : 'none'
      // Where the page has much more than chats, ours is there again after a visit to the rest.
      if (!here && page.goHome) custom = true
      if (app.hidden) return pause()
      chats = page.readChats()
      if (opening && hasOpened()) {
        opening = null
        // A message that did not wait for it may have said so. What came back stays, ready to be sent.
        if (error.says?.textContent === 'not_opened') setError(failure = '')
      }
      const id = opening?.id ?? page.chatId()
      const moved = id !== current
      if (moved) {
        drafts.set(current, { text: input.value, files, failure: input.value.trim() || files.length ? failure : '' })
        current = id
        input.value = draftOf(id).text
        setFiles(draftOf(id).files)
        failure = draftOf(id).failure ?? ''
        setError(failure)
      }
      notice.hidden = !page.asks()
      const reason = (current && !isLoading() && page.whyClosed?.()) || ''
      closed.textContent = reason
      closed.hidden = !reason
      form.hidden = !current || Boolean(reason)
      drawChats()
      drawHeader()
      drawMessages(moved || (wasLoading && !opening))
      for (const e of [person, messagesBox]) setWaiting(e, isLoading(), wasLoading)
      wasLoading = isLoading()
      resize()
    }

    // ---------------------------------------------------------------- Events

    /** Messages that wait for their turn: the page has only one box. */
    let queue = []
    const submit = () => {
      const typed = input.value, text = typed.trim()
      if (!text && !files.length) return
      const job = { id: current, typed, text, files }
      failure = ''
      setError('')
      // Emptied at once: what is typed from now on belongs to the next message.
      input.value = ''
      setFiles([])
      queueUp(job)
    }
    const queueUp = job => {
      job.message = announce(job.id, job.text, job.files)
      queue.push(job)
      if (!busy) sendAll()
    }
    /** What became of the messages from the small window of the app, by their keys: 'waiting', 'sent', or 'failed' and why. */
    const said = new Map()
    // The chat that the app has chosen while something was on its way to another one.
    let next = null
    const chatAt = path => page.isHere() && page.readChats().find(c => page.pathOf(c) === path)
    /** Opens the chat of a message from the small window, unless it is open. */
    const goToChatOf = ({ id, path }) => {
      if (id === current && !opening?.late) return
      const chat = chatAt(path)
      if (!chat) throw new Error('not_opened')
      custom = true
      choose(chat)
    }
    const openFor = path => {
      const chat = chatAt(path)
      if (!chat) return false
      custom = true
      draw()
      choose(chat)
      return true
    }
    const sendAll = async () => {
      busy = true
      resize()
      let id, isOurs = false
      for (let job; job = queue.shift();) {
        id = job.id
        isOurs = !job.key
        try {
          if (job.key) goToChatOf(job)
          await until(() => !isLoading(), 8000)
          if (opening) throw new Error('not_opened')
          await send(id, job.text, job.files, () => entering(job.message))
          if (job.key) said.set(job.key, ['sent', '', ''])
          // Normally the page shows it at once. If we cannot recognise it there, do not keep ours for ever.
          setTimeout(forget, 10000, job.message)
        } catch (e) {
          // Those after it come back as well, or they would arrive without what they follow.
          const failed = [job, ...queue.filter(next => next.id === id)]
          queue = queue.filter(next => next.id !== id)
          for (const { message, key } of failed) {
            forget(message)
            // The small window has kept its text.
            if (key) said.set(key, ['failed', texts[e.message] ?? texts.unsure, e.message])
          }
          const ours = failed.filter(({ key }) => !key)
          if (!ours.length) continue
          const { text: next, files: chosen } = current === id ? { text: input.value, files } : draftOf(id)
          const draft = { text: [...ours.map(({ typed }) => typed), next].filter(Boolean).join('\n'), files: [...ours.flatMap(({ files }) => files), ...chosen] }
          if (current === id) {
            input.value = draft.text
            setFiles(draft.files)
            setError(failure = e.message)
          } else {
            // The list tells of it, as another conversation is on the screen.
            drafts.set(id, { ...draft, failure: e.message })
            later()
          }
        }
      }
      busy = false
      resize()
      if (custom && isOurs && current === id) input.focus()
      const path = next
      next = null
      if (path) openFor(path)
    }
    original.onclick = () => setCustom(false)
    if (home) home.onclick = () => page.goHome()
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

    addEventListener(UNREAD, ({ detail }) => { detail.chats = page.readUnread() })
    addEventListener(OPEN, ({ detail }) => {
      // What is on its way goes first: another chat in between would stop it.
      if (!busy) detail.opened = openFor(detail.path)
      else if (chatAt(detail.path)) {
        next = detail.path
        detail.opened = true
      }
    })
    const ids = new WeakMap()
    let lastId = 0
    const idOf = ({ element, outgoing }) => {
      if (outgoing) return `out ${outgoing}`
      if (typeof element === 'string') return element
      if (!ids.has(element)) ids.set(element, String(++lastId))
      return ids.get(element)
    }
    /** A message in words. What else is in it has a sign. */
    const describe = m => {
      if (m.note) return { id: idOf(m), note: m.note }
      const signs = m.media.map(({ image, video }) => image ? '📷' : video ? '🎬' : '🎤').join(' ')
      const text = [signs, m.share?.title, m.share?.text, ...m.text].filter(Boolean).join('\n')
      return { id: idOf(m), mine: m.mine, author: m.first && m.group && !m.mine ? m.shownAs ?? '' : '', text: text || m.summary || texts.message,
        time: m.time ?? '', state: m.state ?? '' }
    }
    addEventListener(TALK, ({ detail }) => {
      wake()
      if (!started || !page.isHere()) return
      // The page may be out of sight, where it does not draw by itself.
      draw()
      const ready = page.idAt(detail.path) === current && !app.hidden && !opening
      detail.talk = { ready, writable: Boolean(page.composer()), asks: Boolean(page.asks()), reason: page.whyClosed?.() ?? '',
        messages: ready ? drawnMessages.slice(-40).map(describe) : [], said: [...said].map(([key, now]) => [key, ...now]) }
    })
    addEventListener(SAY, ({ detail: { path, text, key }, detail }) => {
      const id = started && page.isHere() ? page.idAt(path) : ''
      if (!id || !text.trim() || !(id === current || chatAt(path))) return
      detail.taken = true
      if (said.has(key)) return
      for (const old of [...said.keys()].slice(0, -30)) said.delete(old)
      said.set(key, ['waiting', '', ''])
      queueUp({ id, path, typed: text, text: text.trim(), files: [], key })
    })

    // Right after a change, a page may still show the conversation from before under the new address.
    let arrived = { id: '', at: 0 }
    const KINDS = ['image', 'video', 'audio']
    const archive = answerArchive({
      account: () => started && page.isHere() ? page.account() : '',
      listed: () => (page.readUnread() ?? []).map(chat => ({ ...chat, id: page.idAt(chat.path) })),
      read: () => {
        if (!started || !page.isHere()) return null
        const id = page.chatId(), chat = page.readChats().find(c => c.id === id)
        if (id !== arrived.id) arrived = { id, at: Date.now() }
        if (!id || page.showsOther(id) || (!page.shows(chat) && Date.now() - arrived.at < 5000)) return null
        const messages = (page.readAll ?? page.readMessages)().filter(m => !['sending', 'failed'].includes(m.state)).map(m => m.note || m.hole ? { note: m.note, hole: m.hole } : {
          id: typeof m.element === 'string' ? m.element : '', mine: m.mine, author: m.name || m.author, time: m.time ?? '', stamp: m.stamp, removed: m.removed,
          // The same words every time, whether the picture has loaded or not.
          text: [m.share?.title, m.share?.text, ...m.text].filter(Boolean).join('\n') || m.summary || '',
          media: m.media.flatMap(item => KINDS.filter(kind => item[kind]).map(kind => ({ kind, url: item[kind], poster: item.poster }))),
        })
        return { id, path: chat ? page.pathOf(chat) : location.pathname, name: chat?.name ?? page.readHeader()?.name ?? '',
          messages: addStamps(messages, document.documentElement.lang || navigator.language) }
      },
      isAtEnd: () => page.isAtEnd(), showLatest: () => page.showLatest(), showOlder: () => page.showOlder(), nudge: () => page.showLatest(),
    })

    /** Puts text into our box, where the cursor was. */
    const insert = text => {
      input.setRangeText(text, input.selectionStart, input.selectionEnd, 'end')
      resize()
    }
    /** Sending needs the focus in the page's box. What the user types meanwhile goes to ours. */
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
        else if (e.key === 'Enter') e.shiftKey ? insert('\n') : submit()
        else if (e.key === 'Backspace') {
          const { selectionStart: start, selectionEnd: end } = input
          const last = [...input.value.slice(0, start)].at(-1) ?? ''
          input.setSelectionRange(start === end ? start - last.length : start, end)
          insert('')
        }
      }
    }

    // Pages listen for keys everywhere. Registered first, this keeps ours to ourselves.
    const guard = e => {
      if (busy && !app.hidden && e.isTrusted && !editing && e.target !== host) return redirect(e)
      // Nothing in our layer has the focus after a click on a photo.
      if (e.type === 'keydown' && e.key === 'Escape' && root.querySelector('.full')) {
        e.stopImmediatePropagation()
        return hideFull()
      }
      if (e.target !== host) return
      e.stopImmediatePropagation()
      if (e.type === 'keydown' && !e.isComposing) {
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
        if (chatsBox.scrollTop < 40) page.showFirstChats()
        return
      }
      page.showMoreChats()
    }, { passive: true })
    messagesBox.addEventListener('scroll', () => {
      if (messagesBox.clientHeight !== height) return
      pinned = messagesBox.scrollHeight - messagesBox.scrollTop - messagesBox.clientHeight < 60
      if (messagesBox.scrollTop < 200) page.showOlder()
      // While the app looks for older messages, the page stays there.
      else if (pinned && !archive.isBusy()) page.showLatest()
    }, { passive: true })

    let timer, started = false
    const later = () => { if (!document.hidden) timer ??= setTimeout(() => { timer = undefined; draw() }, 120) }
    const start = () => {
      new MutationObserver(records => {
        if (page.changed) for (const record of records) page.changed(record.target)
        later()
      }).observe(document.body, {
        subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: ['src', 'aria-current', 'aria-label', 'role'],
      })
      // Pictures get their size only once loaded.
      document.addEventListener('load', e => { if (e.target instanceof Element && e.target !== host) { page.changed?.(e.target); later() } }, true)
      // Addresses change without any event.
      setInterval(() => { if (location.pathname !== shown) draw() }, 200)
      document.addEventListener('visibilitychange', later)
      if (!page.playsHidden) document.addEventListener('visibilitychange', () => { if (document.hidden) pause() })
      // A short conversation keeps asking for older messages. Cheap: unchanged rows are not read again.
      setInterval(later, 2000)
      started = true
      draw()
    }
    return {
      later,
      show: () => setCustom(true),
      showOriginal: () => setCustom(false),
      start: () => { if (document.body) start(); else addEventListener('DOMContentLoaded', start) },
    }
  }
