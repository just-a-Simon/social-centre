import { open, script } from './helpers.js'

// Made-up lists of chats, built like the two versions of Telegram build theirs: Ajaxy/telegram-tt at /a/ (Chat.tsx,
// useChatListEntry.tsx, ChatBadge.tsx) and morethanwords/tweb at /k/ (dialogElement.ts, dialogSubtitle.ts).
const A = `<div class="chat-list"></div><script>
  window.telegram = { opened: [] }
  window.row = ({ id, name, text = '', sender, unread, mention, muted, typing, draft, kind = 'private' }) => \`
    <div class="ListItem Chat chat-item-clickable \${kind}" data-testid="chat-item-\${id}">
      <a class="ListItem-button" href="#\${id}">
        <div class="status"><div class="avatar-wrapper"><div class="Xa1"><div data-testid="chat-unread">9</div></div></div></div>
        <div class="info"><div class="info-row"><div class="title Yb2"><h3 class="fullName Zc3">\${name}</h3></div>
          \${muted ? '<i class="icon icon-muted" aria-hidden="true"></i>' : ''}<div class="separator"></div>
          <div class="LastMessageMeta"><span class="time">12:34</span></div></div>
        <div class="subtitle">\${typing ? '<span class="Qq typing-status"><span>pisze</span></span>' : \`<p class="last-message">
          \${draft ? '<span class="draft">Szkic</span>' : sender ? \`<span class="sender-name">\${sender}</span><span class="colon">:</span>\` : ''}
          <span class="last-message-summary" dir="auto">\${text}</span></p>\`}
          \${mention ? '<div class="hH4"><div data-testid="chat-mention"><i class="icon icon-mention"></i></div></div>' : ''}
          \${unread ? '<div class="hH5"><div data-testid="chat-unread"><span>' + unread + '</span></div></div>' : ''}</div></div>
      </a></div>\`
  // It acts when the button of the mouse goes down. A click only keeps the link from being followed.
  document.addEventListener('mousedown', e => { const r = e.target.closest('.ListItem-button'); if (r && !e.button) telegram.opened.push(r.parentElement.dataset.testid) })
  document.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault() })
  window.show = (...chats) => { document.querySelector('.chat-list').innerHTML = chats.map(row).join('') }
</script>`
const K = `<style>.tab { display: none } .tab.active { display: block }</style>
<div class="tab active"><div data-filter-id="0"><ul class="chatlist"></ul></div></div><script>
  window.telegram = { opened: [] }
  window.row = ({ id, name, text = '', sender, unread, mention, muted, typing, draft, more = '' }) => \`
    <a class="row chatlist-chat chatlist-chat-bigger \${muted ? 'is-muted' : ''}" href="#\${id}" data-peer-id="\${id}" \${more}>
      <div class="row-title-row dialog-title"><div class="row-title user-title"><span class="peer-title">\${name}<span class="tgico">\\ue900</span></span>
        \${muted ? '<span class="tgico dialog-muted-icon">\\ue901</span>' : ''}</div>
        <div class="dialog-title-details"><span class="message-status"></span><span class="message-time">12:34</span></div></div>
      <div class="row-subtitle-row dialog-subtitle"><div class="row-subtitle dialog-subtitle-parts \${typing ? 'user-typing' : ''}">\${typing ? 'pisze' :
          \`\${draft ? '<span class="danger">Szkic: </span>' : sender ? \`<span class="primary-text"><span class="peer-title">\${sender}</span>: </span>\` : ''}<span>\${text}</span>\`}</div>
        \${mention ? '<div class="dialog-subtitle-badge badge dialog-subtitle-badge-mention is-visible"><span class="tgico">\\ue902</span></div>' : ''}
        \${unread ? '<div class="dialog-subtitle-badge badge dialog-subtitle-badge-unread unread is-visible">' + unread + '</div>' : ''}</div></a>\`
  document.querySelector('.chatlist').addEventListener('mousedown', e => { const r = e.target.closest('a'); if (r && !e.button) telegram.opened.push('chat-item-' + r.dataset.peerId) })
  document.addEventListener('click', e => { if (e.target.closest('a')) e.preventDefault() })
  window.show = (...chats) => { document.querySelector('.chatlist').innerHTML = chats.map(row).join('') }
</script>`
// What both do with a conversation: the box takes a paste like an editor does, and the button sends what is in it.
const TALK = `<script>
  Object.assign(telegram, { sent: [], delay: 50, broken: false, lines: [['1', false, 'Będziesz jutro?']], id: '' })
  // For everyone, or for one person.
  const isBroken = () => telegram.broken === true || telegram.broken === telegram.id
  const execCommand = document.execCommand
  document.execCommand = function (...args) { return !isBroken() && execCommand.apply(this, args) }
  window.talk = id => { telegram.id = id; document.querySelector('.talk')?.remove(); document.body.insertAdjacentHTML('beforeend', frame(id, telegram.lines.map(line).join('')))
    const box = document.querySelector('[contenteditable=true]'), button = document.querySelector('.talk button'), note = () => button.classList.toggle('send', box.textContent !== '')
    box.addEventListener('paste', e => { e.preventDefault(); if (isBroken()) return; box.textContent = e.clipboardData.getData('text/plain'); note() })
    box.addEventListener('beforeinput', e => { if (isBroken()) e.preventDefault() })
    box.addEventListener('input', note)
    button.addEventListener('click', () => { const text = box.textContent; setTimeout(() => {
      telegram.sent.push([telegram.id, text]); telegram.lines.push([String(telegram.lines.length + 1), true, text, true]); box.textContent = ''; note()
      document.querySelector('.lines').innerHTML = telegram.lines.map(line).join('') }, telegram.delay) }) }
  document.addEventListener('mousedown', e => { const r = e.target.closest('[data-testid^=chat-item], a[data-peer-id]'); if (r) setTimeout(() => talk(r.dataset.peerId ?? r.dataset.testid.slice(10)), 30) })
</script>`
const A_TALK = `<script>
  const line = ([id, mine, text, sent]) => \`<div class="Message message-list-item \${mine ? 'own' : ''}" data-message-id="\${id}"><div class="message-content"><div class="text-content">\${text}
    <span class="MessageMeta"><span class="message-time">12:34</span>\${sent ? '<div data-testid="message-status" data-status="succeeded"></div>' : ''}</span></div></div></div>\`
  const frame = (id, lines) => \`<div class="talk messages-layout"><div class="MiddleHeader"><div class="ChatInfo"><div class="Avatar" data-peer-id="\${id}"></div></div></div>
    <div class="MessageList lines">\${lines}</div><div id="editable-message-text" contenteditable="true"></div><button class="main-button">x</button></div>\`
</script>`
const K_TALK = `<script>
  const line = ([id, mine, text, sent]) => \`<div class="bubble \${mine ? 'is-out' : 'is-in'} \${sent ? 'is-sent' : ''}" data-mid="\${id}" data-peer-id="\${telegram.id}" data-timestamp="1700000000">
    <div class="bubble-content"><div class="message">\${text}<span class="time"><span class="tgico">\\ue903</span>12:34</span></div></div></div>\`
  const frame = (id, lines) => { for (const a of document.querySelectorAll('a[data-peer-id]')) a.classList.toggle('active', a.dataset.peerId === id)
    return \`<div class="talk chat active"><div class="lines">\${lines}</div><div class="input-message-input" contenteditable="true"></div><button class="btn-send">x</button></div>\` }
</script>`
const PAGES = { '/a/': A + A_TALK + TALK, '/k/': K + K_TALK + TALK }

export const start = async (page, version) => {
  await page.addInitScript({ content: script('telegram') })
  await open(page, `https://web.telegram.org${version}`, PAGES[version])
}
