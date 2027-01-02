// The panel with the unread messages and its small window for answers. A part of shell.html, so it shares its scope.

// ---------------------------------------------------------------- Unread messages of all services

const PANEL = 380, WIDE = 470
const [mail, inbox, unread] = ['mail', 'inbox', 'unread'].map(id => document.getElementById(id))
// What the services have said, by their index. Only here, and only until the app is locked.
const inboxes = new Map()
let inboxing = false, asking = new Set()
const make = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...children)
  return e
}
const tileOf = s => {
  const tile = make('span', { className: 'tile', ariaHidden: true })
  paintFor(tile, s)
  drawIcon(tile, s)
  return tile
}
const goTo = (i, { path }) => {
  send(`chat:${i}:${path}`)
  closeInbox()
}
/** One chat: where it is, who has written and what. All of it comes from a page, so it is only ever set as text. */
const drawMail = (i, chat) => {
  const s = services[i], id = idOf(i, chat.path), isTrouble = talks.get(id)?.news
  const said = isTrouble ? texts.talk_failed : chat.texts.at(-1)
  const card = make('button', { className: 'mail' },
    make('div', { className: 'from' }, tileOf(s), make('span', { textContent: fillIn('inbox_new', { name: s.name }) })),
    make('div', { className: 'who' }, make('bdi', { textContent: chat.name }), make('small', { textContent: chat.time })),
    make('div', { className: `words${isTrouble ? ' trouble' : said ? '' : ' hidden'}`, textContent: said || texts.inbox_hidden }))
  card.dataset.id = id
  card.onclick = () => openTalk(i, chat, card)
  paintFor(card, s)
  return make('div', { role: 'listitem' }, card)
}
/** A service without a list of chats: still asked, signed out or not readable. A click goes there. */
const drawState = (i, text) => {
  const line = make('button', { className: 'state', onclick: () => { send('select:' + i); closeInbox() } },
    tileOf(services[i]), make('span', {}, make('bdi', { textContent: services[i].name }), ': ' + text))
  line.setAttribute('role', 'listitem')
  return line
}
const drawInbox = () => {
  const asked = order.filter(i => services[i].inbox), of = i => inboxes.get(i) ?? { state: 'asking', chats: [] }
  const chats = asked.flatMap(i => of(i).chats.map(chat => [i, chat])), count = chats.length
  // What did not go out stays in sight, even if the chat has nothing new.
  const known = new Set(chats.map(([i, { path }]) => idOf(i, path)))
  chats.unshift(...[...talks.values()].filter(({ id, news }) => news && !known.has(id)).map(({ i, chat }) => [i, chat]))
  // Something that did not go out is more urgent than any number.
  const isTrouble = document.body.classList.contains('unlocked') && [...talks.values()].some(({ news }) => news)
  mail.querySelector('.badge').textContent = isTrouble ? '!' : count > 99 ? '99+' : count || ''
  mail.ariaLabel = isTrouble ? `${texts.inbox}: ${texts.talk_failed}` : count ? fillIn('unread', { name: texts.inbox, count }) : texts.inbox
  inbox.querySelector('h2 span').textContent = count || ''
  inbox.classList.toggle('asking', asked.some(i => asking.has(i)))
  drawArchive()
  if (!inboxing) return
  const words = { asking: 'inbox_asking', signed_out: 'inbox_signed_out', failed: 'inbox_failed' }
  const states = asked.filter(i => words[of(i).state]).map(i => drawState(i, texts[words[of(i).state]]))
  const none = !chats.length && !states.length ? [make('div', { className: 'none', textContent: texts.inbox_empty })] : []
  const { scrollTop } = unread, focused = unread.contains(document.activeElement) && document.activeElement.dataset.id
  unread.replaceChildren(...chats.map(([i, chat]) => drawMail(i, chat)), ...states, ...none)
  unread.scrollTop = scrollTop
  if (focused) unread.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
}
/** Called from Rust, as often as a page answers. */
const setInbox = (i, answer) => {
  const isSame = JSON.stringify(inboxes.get(i)) === JSON.stringify(answer)
  if (!asking.delete(i) && isSame) return
  inboxes.set(i, answer)
  // Drawing the same again would take away the focus and what is selected.
  if (isSame) inbox.classList.toggle('asking', asking.size > 0)
  else drawInbox()
}
const openInbox = () => {
  if (inboxing || !document.body.classList.contains('unlocked')) return
  inboxing = true
  asking = new Set(order.filter(i => services[i].inbox))
  // What failed the last time is tried again.
  for (const [i, { state }] of inboxes) if (state === 'failed') inboxes.delete(i)
  drawInbox()
  inbox.inert = false
  document.body.classList.add('inboxing')
  mail.setAttribute('aria-expanded', true)
  setWide(false)
  // Only now, or the page would have the keyboard in between.
  closeList()
}
const closeInbox = () => {
  if (!inboxing) return
  inboxing = false
  inbox.inert = true
  setArchiving(false)
  asking.clear()
  leaveTalk()
  document.body.classList.remove('inboxing')
  mail.setAttribute('aria-expanded', false)
  send('panel:0')
}

// ---------------------------------------------------------------- Copies of conversations, in the place of the list

const archiveBox = document.getElementById('archive'), toArchive = document.getElementById('to-archive')
// What Rust has told: whether copies are kept, of which conversations, and what the last comparison has found.
let archive = { on: false, list: [] }, compared, comparing = ''
const keyOf = ({ i, account, id }) => JSON.stringify([i, account, id])
const drawArchive = () => {
  const isOpen = !archiveBox.hidden
  toArchive.setAttribute('aria-pressed', isOpen)
  inbox.querySelector('h2 bdi').textContent = isOpen ? texts.archive : texts.inbox
  inbox.querySelector('h2 span').hidden = isOpen
  if (!isOpen) return
  const button = (text, onclick, className = 'small') => make('button', { className, textContent: text, onclick })
  const { scrollTop } = archiveBox, focused = archiveBox.contains(document.activeElement) && document.activeElement.dataset.key
  const isBusy = archive.list.some(({ running }) => running)
  const cards = archive.list.filter(({ i }) => services[i]).map(entry => {
    const { i, name, count, differences, running } = entry, s = services[i], key = keyOf(entry)
    const act = button(running ? texts.archive_comparing : texts.archive_compare, () => {
      compared = undefined
      comparing = key
      send('compare:' + key)
    })
    act.disabled = isBusy
    act.dataset.key = key
    const card = make('div', { className: `kept${running ? ' running' : ''}` },
      make('div', { className: 'from' }, tileOf(s), make('bdi', { textContent: s.name })),
      make('div', { className: 'who' }, make('bdi', { textContent: name || s.name })),
      make('div', { className: 'about' }, make('span', { textContent: fillIn('archive_count', { count }) }),
        differences ? make('b', { textContent: fillIn('archive_found', { count: differences }) }) : ''), act)
    if (compared !== undefined && comparing === key && !running) {
      const news = make('div', { className: `found${compared ? '' : ' trouble'}` })
      news.setAttribute('role', 'status')
      if (!compared) news.textContent = texts.archive_failed
      else news.append(make('span', { textContent: compared.count ? fillIn('archive_found', compared) : texts.archive_none }),
        make('bdi', { textContent: fillIn('downloaded', { name: compared.file }) }), button(texts.archive_show, () => send('archive-report')))
      card.append(news)
    }
    paintFor(card, s)
    return card
  })
  const hint = text => make('div', { className: 'none', textContent: text })
  archiveBox.replaceChildren(...!archive.on
    ? [hint(texts.archive_off), button(texts.archive_on, () => { send('choose:archive=true'); choices.querySelector('[name=archive]').checked = true }, 'small main')]
    : cards.length ? cards : [hint(texts.archive_empty)],
  ...archive.on && cards.length ? [button(texts.archive_delete, () => send('archive-delete'), 'small quiet')] : [])
  archiveBox.scrollTop = scrollTop
  if (focused) archiveBox.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true })
}
const setArchiving = isOpen => {
  archiveBox.hidden = !isOpen
  unread.hidden = isOpen
  if (isOpen) send('archive')
  drawArchive()
}
/** Called from Rust, whenever something in the list has changed. */
const setArchive = (on, list) => {
  const next = { on, list }
  if (JSON.stringify(next) === JSON.stringify(archive)) return
  archive = next
  drawArchive()
}
/** Called from Rust: how many differences were found and the name of the file, or null if it could not be done. */
const setCompared = result => {
  compared = result
  drawArchive()
}
/** Called from Rust: times in milliseconds as words in the language of the app, and today for the name of a file. */
const formatTimes = times => {
  const format = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }), now = new Date()
  return JSON.stringify([...times.map(time => format.format(time)), [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('-')])
}
toArchive.onclick = () => setArchiving(archiveBox.hidden)

// ---------------------------------------------------------------- One conversation, in the place of the list

const talkBox = document.getElementById('talk'), lines = document.getElementById('lines'), talkNews = document.getElementById('talk-news')
const [talkForm, talkInput, talkSend] = ['form', 'textarea', 'form button'].map(q => talkBox.querySelector(q))
const idOf = (i, path) => `${i} ${path}`
// What was written in each, sent or not. `news` says why something did not go out.
const talks = new Map()
let talk = null, answer = null, shrinking, lastKey = 0
const FLOW = { duration: 420, easing: 'cubic-bezier(.22, .9, .24, 1)' }
const wide = () => Math.round(Math.min(WIDE, Math.max(PANEL, innerWidth - 170)))

/** More room for a conversation. Where pages move in one step, they come back only once the panel has become narrow. */
const setWide = isWide => {
  clearTimeout(shrinking)
  const width = isWide ? wide() : PANEL
  document.documentElement.style.setProperty('--panel', width + 'px')
  const tell = () => { if (inboxing) send('panel:' + width) }
  if (isWide || !document.body.classList.contains('talking') || still.matches) tell()
  else shrinking = setTimeout(tell, /*FRAMED*/false && !titleless ? 0 : FLOW.duration)
}
/** Lets the window grow out of `card`, or shrink back into it. */
const grow = (card, how) => {
  if (still.matches) return
  const outer = inbox.getBoundingClientRect(), from = card?.isConnected ? card.getBoundingClientRect() : null
  const small = from ? `inset(${from.top - outer.top}px ${outer.right - from.right}px ${outer.bottom - from.bottom}px ${from.left - outer.left}px round 17px)` : 'inset(8% 8% 8% 8% round 24px)'
  const head = talkBox.querySelector('header'), way = from ? from.top - outer.top + 14 : 30
  const clip = talkBox.animate([{ clipPath: small, opacity: from ? 1 : 0 }, { clipPath: 'inset(0 round 24px)', opacity: 1 }], { ...FLOW, direction: how })
  head.animate([{ transform: `translateY(${way}px)` }, { transform: 'none' }], { ...FLOW, direction: how })
  lines.animate([{ transform: `translateY(${way / 2}px)`, opacity: 0 }, { opacity: 0, offset: .15 }, { transform: 'none', opacity: 1 }], { ...FLOW, direction: how })
  talkForm.animate([{ transform: 'translateY(64px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { ...FLOW, delay: how === 'normal' ? 130 : 0, fill: 'backwards', direction: how })
  return clip
}
const openTalk = (i, chat, card) => {
  const id = idOf(i, chat.path), s = services[i]
  if (!talks.has(id)) talks.set(id, { id, i, chat, draft: '', pending: [], found: new Set(), news: '' })
  talk = Object.assign(talks.get(id), { chat })
  answer = null
  paintFor(talkBox, s)
  talkBox.dataset.app = s.id ?? ''
  talkBox.ariaLabel = chat.name
  talkBox.querySelector('.face').replaceChildren(tileOf(s))
  talkBox.querySelector('bdi').textContent = chat.name
  talkBox.querySelector('small').textContent = s.name
  talkInput.value = talk.draft
  lines.replaceChildren()
  lines.nodes = new Map()
  drawTalk()
  for (const moving of talkBox.getAnimations({ subtree: true })) moving.cancel()
  talkBox.classList.remove('leaving')
  grow(card, 'normal')
  setWide(true)
  document.body.classList.add('talking')
  talkBox.inert = false
  inbox.querySelector('h2').inert = unread.inert = true
  fitInput()
  talkInput.focus({ preventScroll: true })
  send(`talk:${i}:${chat.path}`)
}
/** Keeps what is written. What is on its way is still sent. */
const leaveTalk = () => {
  if (!talk) return
  talk.draft = document.body.classList.contains('unlocked') ? talkInput.value : talk.news ? talkInput.value : ''
  talk = answer = null
  talkBox.inert = true
  inbox.querySelector('h2').inert = unread.inert = false
  document.body.classList.remove('talking')
  send('talk-closed')
}
const closeTalk = () => {
  if (!talk) return
  const { id } = talk
  setWide(false)
  leaveTalk()
  drawInbox()
  const card = unread.querySelector(`[data-id="${CSS.escape(id)}"]`)
  talkBox.classList.add('leaving')
  const moving = grow(card, 'reverse'), done = () => { if (!talk) talkBox.classList.remove('leaving') }
  if (moving) moving.onfinish = done
  else done()
  ;(card ?? mail).focus({ preventScroll: true })
}
const fitInput = () => {
  talkInput.style.height = 'auto'
  talkInput.style.height = `${Math.min(talkInput.scrollHeight, 128)}px`
  talkSend.disabled = !talkInput.value.trim()
}
const same = (a, b) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '')
const STATES = { sending: 'talk_sending', sent: 'talk_sent', delivered: 'talk_delivered', read: 'talk_read', failed: 'talk_failed' }
const makeLine = ({ note, mine, author, text, time, state, turn }) => {
  if (note) return make('div', { className: 'note', textContent: note })
  const line = make('div', { className: `line${mine ? ' mine' : ''}${turn ? ' turn' : ''}${state === 'sending' ? ' waiting' : ''}`, title: time })
  if (author) line.append(make('small', { textContent: author }))
  line.append(make('p', { textContent: text }))
  if (state) line.append(make('i', { className: state, textContent: texts[STATES[state]] ?? '' }))
  return line
}
/** The conversation as the page has it, and below it what it does not show yet. */
const drawTalk = () => {
  const isKnown = answer?.ready && answer.messages.length > 0
  // Until the page has opened the chat, there is what the list knows.
  const shown = isKnown ? answer.messages : talk.chat.texts.map((text, n) => ({ id: `known ${n}`, text, time: '', state: '' }))
  const mine = new Set(talk.pending.map(({ text }) => text.replace(/\s+/g, '')))
  const all = shown.filter(({ id, text }) => !(id.startsWith('out ') && mine.has(text.replace(/\s+/g, ''))))
    .concat(talk.pending.map(({ key, text, state }) => ({ id: `ours ${key}`, mine: true, text, time: '', state })))
  if (!isKnown) all.push({ id: 'loading', note: answer?.asks ? fillIn('talk_asks', { name: services[talk.i].name }) : texts.talk_loading })
  all.forEach((m, n) => { m.turn = n > 0 && !m.note && (Boolean(all[n - 1].note) || Boolean(all[n - 1].mine) !== Boolean(m.mine)) })
  const old = lines.nodes, atEnd = lines.scrollHeight - lines.scrollTop - lines.clientHeight < 60, wasKnown = lines.isKnown
  const gone = [...old].filter(([id]) => !all.some(m => m.id === id)).map(([, { m }]) => m)
  lines.nodes = new Map(all.map(m => {
    const before = old.get(m.id), look = JSON.stringify(m)
    return [m.id, before?.look === look ? before : { m, look, node: makeLine(m), isNew: !before }]
  }))
  const nodes = [...lines.nodes.values()]
  if (nodes.some(({ node }, n) => lines.children[n] !== node) || lines.children.length !== nodes.length) lines.replaceChildren(...nodes.map(({ node }) => node))
  if (atEnd || !wasKnown) lines.scrollTop = lines.scrollHeight
  for (const entry of nodes) {
    const { m, node, isNew } = entry
    entry.isNew = false
    // One that only takes the place of ours, or of what the list knew, is already there for the eye.
    if (!isNew || still.matches || m.note || gone.some(g => !g.note && same(g.text, m.text))) continue
    node.animate([{ transform: `translateY(${m.mine ? 26 : 14}px) scale(.96)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: isKnown && wasKnown ? 340 : 260, easing: EASE })
  }
  lines.isKnown = isKnown
  const isClosed = isKnown && !answer.writable && Boolean(answer.reason)
  talkNews.textContent = talk.news || (isClosed ? answer.reason : '')
  talkNews.hidden = !talkNews.textContent
  talkForm.hidden = isClosed
}
/** Text that did not go out comes back into its box, with the reason. */
const giveBack = (to, failed, why) => {
  if (!failed.length) return
  to.pending = to.pending.filter(message => !failed.includes(message))
  const text = failed.map(({ text }) => text).join('\n')
  to.news = why
  if (to === talk) {
    talkInput.value = [text, talkInput.value].filter(Boolean).join('\n')
    fitInput()
  } else to.draft = [text, to.draft].filter(Boolean).join('\n')
}
const say = () => {
  const text = talkInput.value.trim()
  if (!text || !talk) return
  talk.news = ''
  drawInbox()
  talkInput.value = ''
  fitInput()
  const message = { key: `${Date.now().toString(36)}-${++lastKey}`, text, state: 'sending', since: 0, known: new Set(answer?.messages.map(({ id }) => id)) }
  talk.pending.push(message)
  send('say:' + JSON.stringify([talk.i, talk.chat.path, message.key, text]))
  drawTalk()
  lines.scrollTop = lines.scrollHeight
}
/** Called from Rust: what became of messages, whichever conversation is open, or none. It tells of each one in the end. */
const setSaid = news => {
  for (const [key, state, why] of news) for (const at of talks.values()) {
    const message = at.pending.find(message => message.key === key)
    if (!message) continue
    if (state === 'failed') giveBack(at, [message], why || texts.talk_unsure)
    else if (state === 'sent' && message.state !== 'sent') Object.assign(message, { state: 'sent', since: Date.now() })
  }
  if (talk) drawTalk()
  drawInbox()
}
/** Called from Rust, as long as the window is open. */
const setTalk = (i, path, now) => {
  if (!talk || talk.id !== idOf(i, path)) return
  const { found } = talk
  // The page shows it now, so ours can go. Each of its messages stands for one of ours, as people do write the same
  // twice. Or it cannot be recognised there, and would stay for ever.
  talk.pending = talk.pending.filter(({ state, text, known, since }) => {
    const shown = now.messages.find(m => m.mine && !m.id.startsWith('out ') && !known.has(m.id) && !found.has(m.id) && same(m.text, text))
    if (shown) found.add(shown.id)
    return !shown && !(state === 'sent' && Date.now() - since > 6000)
  })
  answer = now
  drawTalk()
}
talkInput.oninput = fitInput
talkForm.onsubmit = e => { e.preventDefault(); say() }
talkInput.onkeydown = e => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
  e.preventDefault()
  say()
}
document.getElementById('talk-back').onclick = () => closeTalk()
document.getElementById('talk-open').onclick = () => { if (talk) goTo(talk.i, talk.chat) }

const toggleInbox = () => inboxing ? closeInbox() : openInbox()
mail.onclick = toggleInbox
addEventListener('keydown', e => {
  if (!inboxing || e.key !== 'Escape' || e.isComposing) return
  e.preventDefault()
  if (talk) closeTalk()
  else if (!archiveBox.hidden) setArchiving(false)
  else closeInbox()
})
