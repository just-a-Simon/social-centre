// The messages of Instagram, drawn like our Messenger by `chats.js`, with the names of accounts in place of names of
// people. The rest of Instagram stays as it is.
//
// The list on the page has neither those names nor the address of a chat. But the page keeps all that it shows in a
// store of its own (Relay, a library of Facebook), and this only reads there: nothing more is asked for or sent.
// When Instagram changes, fix `findStore`, `threads`, `messagesOf` and `readContent`. When nothing can be read, the
// original page stays in sight.
(() => {
  if (window.top !== window || window.opener || location.hostname !== 'www.instagram.com') return

  /*CHATS*/

  // ---------------------------------------------------------------- The store of the page

  /** What React knows about an element and all that is around it, from the inside out. */
  function* around(e, depth) {
    let fiber = e?.[Object.keys(e).find(key => key.startsWith('__reactFiber$'))]
    for (let i = 0; fiber && i < depth; i++, fiber = fiber.return) yield fiber
  }
  let store = null
  const findStore = () => {
    for (const { memoizedProps: props } of around(document.querySelector('[role=navigation], [role=main]'), 400)) {
      const environment = props?.value?.environment ?? props?.environment
      if (typeof environment?.getStore === 'function') return environment.getStore()
    }
    return null
  }
  const source = () => (store ??= findStore())?.getSource()
  const get = id => id ? source()?.get(id) ?? null : null
  // One record points to another, or to several.
  const at = link => get(link?.__ref)
  const list = links => (links?.__refs ?? []).map(get).filter(Boolean)
  const nodes = connection => list(at(connection)?.edges).map(edge => at(edge.node)).filter(Boolean)

  // Looking through everything takes a while, so what was found is remembered.
  const places = new Map(), missing = new Map()
  const find = (name, test) => {
    const known = get(places.get(name))
    if (known && test(known)) return known
    if (Date.now() - missing.get(name) < 500) return null
    const all = source()
    const id = all?.getRecordIDs().find(id => { const record = all.get(id); return Boolean(record) && test(record) })
    if (id) places.set(name, id)
    else missing.set(name, Date.now())
    return get(id)
  }

  /** The chats of the inbox that the page has asked for so far, or null while there are none. */
  const threads = () => {
    const mailbox = find('mailbox', record => record.__typename === 'SlideMailbox')
    const key = Object.keys(mailbox ?? {}).find(key => /^__.*threads_by_folder_connection\(.*"INBOX"/.test(key))
    if (!key) return null
    return nodes(mailbox[key]).map(node => at(node.as_ig_direct_thread) ?? node).filter(thread => thread.thread_key)
  }
  const isThread = (record, id) => record?.__typename === 'XFBIGDirectViewerThread' && record.thread_key === id
  const threadOf = id => {
    if (!id) return null
    const usual = get(`XFBIGDirectViewerThread:${id}`)
    return isThread(usual, id) ? usual : find(id, record => isThread(record, id))
  }
  const users = thread => list(thread.users)
  /** Messages from the newest one, or null while the page has not asked for them. The list knows only a few of each chat. */
  const messagesOf = thread => at(thread?.__IGDMessagesList_slide_messages_connection) && nodes(thread.__IGDMessagesList_slide_messages_connection)
  const newest = thread => [...messagesOf(thread) ?? [], ...nodes(thread.__IGDInbox__slide_messages_connection)]
    .reduce((last, m) => !last || stamp(m) > stamp(last) ? m : last, null)
  const stamp = message => Number(message.timestamp_ms)

  // ---------------------------------------------------------------- Reading

  const DAY = 24 * 60 * 60 * 1000
  const formats = new Map()
  const format = (time, options) => {
    const key = language + JSON.stringify(options)
    if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(language, options))
    return formats.get(key).format(time)
  }
  const clock = time => format(time, { hour: 'numeric', minute: '2-digit' })
  const isSameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()
  const date = (time, weekday) => {
    if (Date.now() - time < 6 * DAY) return format(time, { weekday })
    const thisYear = new Date(time).getFullYear() === new Date().getFullYear()
    return format(time, { day: 'numeric', month: 'short', ...thisYear ? {} : { year: 'numeric' } })
  }

  const nameOf = user => user?.username || user?.full_name || ''
  /** Accounts by their names. Only a group that people have named keeps its title. */
  const title = thread => (thread.is_group && thread.named && thread.thread_title)
    || users(thread).map(nameOf).filter(Boolean).join(', ') || thread.thread_title || 'Instagram'
  const photos = thread => (thread.is_group && thread.thread_image_url ? [thread.thread_image_url]
    : users(thread).slice(0, 2).map(user => user.profile_pic_url)).filter(Boolean)

  const isUser = (thread, id) => users(thread).some(user => user.interop_messaging_user_fbid === id)
  const isMine = (thread, message) => {
    const sender = at(message.sender)
    return sender?.igid ? sender.igid === thread.viewer_id : Boolean(message.sender_fbid) && !isUser(thread, message.sender_fbid)
  }
  /** Until when we, or anyone of the others, have read. */
  const readUntil = (thread, others) => Math.max(0, ...list(thread.slide_read_receipts)
    .filter(receipt => isUser(thread, receipt.participant_fbid) === others).map(receipt => Number(receipt.watermark_timestamp_ms)))

  /** Someone who is there right now. */
  const ACTIVE = 2
  const isActive = user => at(get(at(user['$r:presence_info'])?.__resolverValue)?.['$r:status'])?.__resolverValue === ACTIVE

  const isUnread = (thread, last, until) =>
    thread.marked_as_unread === true || (Boolean(last) && !isMine(thread, last) && stamp(last) > until)

  const readChats = () => (threads() ?? [])
    .sort((a, b) => Boolean(b.is_pin) - Boolean(a.is_pin) || b.last_activity_timestamp_ms - a.last_activity_timestamp_ms)
    .map(thread => {
      const last = newest(thread), time = Number(thread.last_activity_timestamp_ms)
      return {
        id: thread.thread_key,
        name: title(thread),
        // For searching: many remember only the name of a person.
        nick: [thread.thread_title, ...users(thread).map(user => user.full_name)].filter(Boolean).join(' '),
        // This already says who sent it, in the language of the account.
        snippet: last?.igd_snippet || last?.text_body || '',
        time: !time ? '' : isSameDay(time, Date.now()) ? clock(time) : date(time, 'short'),
        unread: isUnread(thread, last, readUntil(thread, false)),
        online: users(thread).some(isActive),
        photos: photos(thread),
      }
    })

  /** For the list of unread messages of all services: all that came since we have read the chat, as far as the page knows.
   *  Null while it has not asked for its chats, such as next to the posts. */
  const readUnread = () => threads()?.map(thread => ({ thread, last: newest(thread), until: readUntil(thread, false) }))
    .filter(({ thread, last, until }) => isUnread(thread, last, until))
    .sort((a, b) => b.thread.last_activity_timestamp_ms - a.thread.last_activity_timestamp_ms)
    .map(({ thread, last, until }) => {
      const known = new Map([...messagesOf(thread) ?? [], ...nodes(thread.__IGDInbox__slide_messages_connection)].map(m => [m.id, m]))
      // Whoever has answered has read what was there until then.
      const seen = Math.max(until, ...[...known.values()].filter(m => isMine(thread, m)).map(stamp))
      const news = [...known.values()].filter(m => !isMine(thread, m) && stamp(m) > seen && !at(m.content)?.is_reaction_action_log)
        .sort((a, b) => stamp(a) - stamp(b))
      const time = Number(thread.last_activity_timestamp_ms)
      const words = message => {
        const { text, share, summary } = readContent(message)
        const said = text.join('\n') || [share?.title, share?.text].filter(Boolean).join('\n')
        // What the page says by itself already names who has sent it.
        return said && thread.is_group ? `${nameOf(at(at(message.sender)?.user_dict))}: ${said}` : said || summary
      }
      // One that was marked as unread by hand has nothing new.
      const lines = (news.length ? news : [last]).filter(Boolean).map(words)
      return {
        name: title(thread),
        // Without the newest one, the others would look like all there is.
        texts: lines.at(-1) ? lines.filter(Boolean) : [],
        time: !time ? '' : isSameDay(time, Date.now()) ? clock(time) : date(time, 'short'),
        path: pathOf({ id: thread.thread_key }),
      }
    }) ?? null
  const pathOf = ({ id }) => `/direct/t/${id}/`

  const PATH = /^\/direct\/(?:inbox|t\/([^/]+))\/?$/
  const idAt = path => path.match(PATH)?.[1] ?? ''
  const chatId = () => idAt(location.pathname)
  const readHeader = () => {
    const thread = threadOf(chatId())
    return thread && { name: title(thread), status: '', photos: photos(thread) }
  }

  /** What is in a message, in the words of `chats.js`. */
  const readContent = message => {
    const content = at(message.content), type = content?.__typename
    const summary = message.igd_snippet || message.text_body || ''
    if (message.tombstone_reason || !content) return { text: [], media: [], summary, removed: Boolean(message.tombstone_reason) }
    const text = [content.text_body ?? content.xma_text_body].filter(Boolean)
    const media = type === 'SlideMessageImageContent' ? list(content.attachments).map(a => ({ image: a.preview_cdn_url || a.attachment_cdn_url }))
      : type === 'SlideMessageVideosContent' ? list(content.videos).map(a => ({ video: a.attachment_cdn_url, poster: a.preview_cdn_url ?? '' }))
      : type === 'SlideMessageAudiosContent' ? list(content.audio_attachments).map(a => ({ audio: a.attachment_cdn_url }))
      : []
    // A post, a story, a reel, a profile…
    const card = at(content.xma)
    const [heading, ...rest] = [card?.header_title_text, card?.title_text, card?.caption_body_text].filter(Boolean)
    const image = at(card?.preview_image)?.url
    const share = heading || image ? { image, title: heading, text: rest[0] } : undefined
    return { text, media: media.filter(m => m.image || m.video || m.audio), share, summary }
  }

  const readMessages = () => {
    const thread = threadOf(chatId()), found = messagesOf(thread)
    if (!found) return []
    const messages = [...found].sort((a, b) => stamp(a) - stamp(b)), read = readUntil(thread, true)
    const shown = []
    let before = 0
    for (const message of messages) {
      const content = at(message.content), time = stamp(message)
      const isNote = content?.__typename === 'SlideMessageAdminText'
      // Reactions, which the original page shows on the message itself.
      if (isNote && content.is_reaction_action_log) continue
      if (time - before > DAY / 24 || !isSameDay(time, before)) {
        shown.push({ element: `time ${message.id}`, note: isSameDay(time, Date.now()) ? clock(time) : `${date(time, 'long')}, ${clock(time)}` })
      }
      before = time
      if (isNote) {
        const note = list(content.text_fragments).map(part => part.plaintext ?? '').join('') || message.igd_snippet
        if (note) shown.push({ element: message.id, note })
        continue
      }
      const mine = isMine(thread, message), sender = at(message.sender)
      const status = message.client__send_status
      shown.push({
        element: message.id, mine, time: clock(time), stamp: time,
        author: nameOf(at(sender?.user_dict)) || sender?.name || '',
        inGroup: thread.is_group === true,
        state: !mine ? '' : status === 'ERROR' ? 'failed' : status === 'OPTIMISTIC' ? 'sending'
          // Only for the last one, like the page.
          : message !== messages.at(-1) ? '' : read >= time ? 'read' : 'sent',
        ...readContent(message),
      })
    }
    return shown
  }

  // ---------------------------------------------------------------- The page itself

  const pagelet = name => document.querySelector(`[data-pagelet^=${name}]`)
  const main = () => document.querySelector('[role=main]')
  const form = () => pagelet('IGDComposer') ?? main()
  const composer = () => form()?.querySelector('[role=textbox][contenteditable=true]')

  /** The chats that a part of the page belongs to, as far as React says. */
  const chatsOf = (e, depth) => {
    for (const { memoizedProps: now, alternate } of around(e, depth)) {
      const ids = [now, alternate?.memoizedProps].map(props =>
        props?.threadKeyForSelection ?? props?.threadKey ?? props?.viewerThreadRef?.thread_key).filter(Boolean)
      if (ids.length) return ids
    }
    return []
  }
  /** Whether the top of the conversation names the same people. It is drawn together with the box for writing. */
  const isInHeader = thread => {
    const header = pagelet('IGDInboxHeader')
    if (!thread || !header) return false
    if (thread.is_group) return !thread.thread_title || header.textContent.includes(thread.thread_title)
    const names = users(thread).map(user => user.username?.toLowerCase())
    return all('a[href]', header).some(link => names.includes(link.pathname.split('/')[1].toLowerCase()))
  }
  const showsOther = id => {
    const ids = chatsOf(composer(), 80)
    return ids.length > 0 && !ids.includes(id)
  }
  const takes = id => chatsOf(composer(), 80).includes(id) && isInHeader(threadOf(id))

  const rows = () => pagelet('IGDInboxThreadList')
  const rowOf = id => all('[role=button]', rows() ?? document.createElement('div')).find(row => chatsOf(row, 12).includes(id))
  /** The page empties rows that are far away, but keeps their boxes, in the order of our list. */
  const bringRow = async id => {
    let box = all('[role=button]', rows() ?? document.createElement('div')).find(row => chatsOf(row, 12).length)
    while (box && box.parentElement.children.length < 3) box = box.parentElement
    box?.parentElement.children[readChats().findIndex(chat => chat.id === id)]?.scrollIntoView({ block: 'center' })
    await until(() => rowOf(id), 600)
  }
  let wanted
  const openChat = async ({ id }, losesDrafts) => {
    wanted = id
    const from = location.pathname
    const isWaiting = () => wanted === id && location.pathname === from && chatId() !== id
    // The page forgets a click on a row that it is about to empty, so one may not be enough.
    for (let attempt = 0; attempt < 3 && isWaiting(); attempt++) {
      if (!rowOf(id)) await bringRow(id)
      const row = rowOf(id)
      if (!isWaiting()) return
      if (row) row.click()
      // Opening the page again would lose what is written elsewhere, so then the user has to choose.
      else if (!losesDrafts()) return location.assign(pathOf({ id }))
      await until(() => !isWaiting(), 1000)
    }
  }

  const idOf = article => {
    for (const { memoizedProps: props } of around(article, 60)) {
      const link = props?.slideMessageRef ?? props?.currentMessageRef
      if (link?.__id) return get(link.__id)?.id
    }
  }
  /** Only the page can show a post or a story, so it does, in its own look. */
  const openMessage = ({ element: id }) => {
    view.showOriginal()
    const article = all('[role=article]', pagelet('IGDMessagesList') ?? main()).find(article => idOf(article) === id)
    article?.scrollIntoView({ block: 'center' })
    ;(article?.querySelector('[role=button], a[href]') ?? article)?.click()
  }

  // The list of messages may be upside down, with the newest ones at 0.
  const scrollMessages = older => {
    const box = scroller(pagelet('IGDMessagesList'))
    if (!box) return
    const reversed = getComputedStyle(box).flexDirection === 'column-reverse'
    box.scrollTo(0, reversed ? (older ? -box.scrollHeight : 0) : older ? 0 : box.scrollHeight)
  }

  let since = 0
  const isHere = () => {
    if (!PATH.test(location.pathname) || !/(^|; )ds_user_id=/.test(document.cookie)) {
      since = 0
      return false
    }
    since ||= Date.now()
    // Requests from strangers have to be accepted or refused, which only the page can do.
    const thread = threadOf(chatId())
    if (thread?.system_folder && thread.system_folder !== 'INBOX') return false
    return Boolean(threads()) || Date.now() - since < 10000
  }

  const view = chatView({
    look: 'instagram',
    words: { asks: 'asks_plain', original: 'original_plain' },
    goHome: () => {
      const link = document.querySelector('a[href="/"]')
      if (link) link.click()
      else location.assign('/')
    },
    isHere, chatId, idAt, readChats, readUnread, pathOf, readHeader, readMessages, openChat, openMessage, showsOther, takes, composer, main, form,
    shows: chat => Boolean(messagesOf(threadOf(chat?.id))),
    asks: () => all('[role=dialog]').some(dialog => {
      const { width, height } = dialog.getBoundingClientRect()
      return width > 200 && height > 100 && !dialog.closest('[aria-hidden=true]')
    }),
    // A message that was sent takes the place of the one that was being sent.
    isGone: message => !messagesOf(threadOf(chatId()))?.some(m => m.id === message.element),
    // Others show no picture before they are sent, so nobody could be sure of them.
    accepts: ({ type, name }) => /^(image\/(png|jpeg)|video\/(mp4|quicktime))$/.test(type) || /\.(png|jpe?g|mp4|mov)$/i.test(name),
    // In place of its box, the page then says why.
    whyClosed: () => composer() ? '' : pagelet('IGDComposer')?.innerText.split('\n').find(line => line.trim()) ?? '',
    scrolls: true,
    account: () => document.cookie.match(/(?:^|; )ds_user_id=(\d+)/)?.[1] ?? '',
    // The store has the newest ones first, wherever the page is.
    isAtEnd: () => true,
    showFirstChats: () => scroller(rows())?.scrollTo(0, 0),
    showMoreChats: () => {
      const box = scroller(rows())
      box?.scrollTo(0, box.scrollHeight)
    },
    showOlder: () => scrollMessages(true),
    showLatest: () => scrollMessages(false),
  })
  view.start()
})()
