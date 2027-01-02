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
const PAGES = { '/a/': A, '/k/': K }

export const start = async (page, version) => {
  await page.addInitScript({ content: script('telegram') })
  await open(page, `https://web.telegram.org${version}`, PAGES[version])
}
