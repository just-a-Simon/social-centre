import { open, script } from './helpers.js'

// A made-up page with the store, the marks of React and the roles that `instagram.js` looks for.
const PAGE = `<style>body { margin: 0 } main, [role=main] { display: block }
  [data-pagelet^=IGDInboxThreadList] div, [data-pagelet=IGDMessagesList] { height: 300px; overflow-y: auto } [role=button] { height: 72px; display: block }</style>
<div role=navigation><a href="/">Instagram</a></div>
<div data-pagelet=IGDInboxThreadListScrollableAreaPagelet><div id=rows></div></div>
<div role=main>
  <div data-pagelet=IGDInboxHeaderOffMsys></div>
  <div data-pagelet=IGDMessagesList></div>
  <div data-pagelet=IGDComposerForCannes><div id=staged></div><div role=textbox contenteditable=true></div><input type=file multiple></div>
</div>
<script>
  const $ = selector => document.querySelector(selector), box = $('[role=textbox]'), records = new Map()
  window.instagram = { sent: [], opened: [], shared: [], delay: 100, stages: true }
  const refs = ids => ({ __refs: ids }), ref = id => ({ __ref: id })
  const put = (id, record) => { records.set(id, { ...records.get(id), __id: id, ...record }); return id }
  const react = (e, ...props) => {
    let fiber = null
    for (const memoizedProps of props) fiber = { memoizedProps, return: fiber }
    e['__reactFiber$test'] = fiber
  }
  const connect = (id, nodes) => put(id, { edges: refs(nodes.map(node => put('edge ' + id + node, { node: ref(node) }))) })
  react($('[role=navigation]'), { value: { environment: { getStore: () => ({ getSource: () => ({ get: id => records.get(id), getRecordIDs: () => [...records.keys()] }) }) } } }, {})

  // The one who is signed in is 100; each other account has the numbers 1 (in chats) and 'fb1' (in receipts).
  const user = (n, username, full_name) => put('user' + n, { username, full_name, profile_pic_url: '/' + username + '.png', interop_messaging_user_fbid: 'fb' + n, '$r:presence_info': ref('presence' + n) })
  user(1, 'anna.k', 'Anna Kowalska'); user(2, 'bartek_99', 'Bartek Nowak'); user(3, 'celina', 'Celina Lis')
  user(100, 'me', 'Ja')
  window.setPresence = (n, status) => {
    put('presence' + n, { __resolverValue: 'live' + n }); put('live' + n, { '$r:status': ref('status' + n) }); put('status' + n, { __resolverValue: status })
  }
  window.message = (id, from, minutesAgo, content, more = {}) => {
    const type = content.type ?? 'Text'
    put('content ' + id, { __typename: 'SlideMessage' + type, ...content })
    put('sender' + from, { igid: String(from), user_dict: ref('user' + from), name: 'Name' + from })
    return put(id, { __typename: 'SlideMessage', id, timestamp_ms: String(window.now - minutesAgo * 60000), sender: ref('sender' + from), content: ref('content ' + id),
      text_body: content.text_body, igd_snippet: (from === 100 ? 'Ty: ' : '') + (content.text_body ?? 'załącznik'), client__send_status: 'AUTHORITATIVE', ...more })
  }
  const text = text_body => ({ text_body })
  window.now = Date.now()
  window.thread = (key, users, more = {}) => {
    const id = 'XFBIGDirectViewerThread:' + key
    return put(id, { __typename: 'XFBIGDirectViewerThread', thread_key: key, viewer_id: '100', users: refs(users.map(n => 'user' + n)), system_folder: 'INBOX', slide_read_receipts: refs([]), ...more })
  }
  window.showMessages = (key, ids) => {
    put('XFBIGDirectViewerThread:' + key, { __IGDMessagesList_slide_messages_connection: ref(connect('messages ' + key, ids)) })
    $('[data-pagelet=IGDMessagesList]').replaceChildren(...ids.map(id => {
      const article = document.createElement('div'), button = document.createElement('div')
      article.setAttribute('role', 'article'); button.setAttribute('role', 'button')
      button.onclick = () => instagram.shared.push(id)
      article.append(button); react(article, { slideMessageRef: { __id: id } }, {})
      return article
    }))
  }
  window.receipt = (key, who, minutesAgo) => put('XFBIGDirectViewerThread:' + key, { slide_read_receipts: refs([
    ...(records.get('XFBIGDirectViewerThread:' + key).slide_read_receipts?.__refs ?? []),
    put('receipt ' + key + who, { participant_fbid: who, watermark_timestamp_ms: String(window.now - minutesAgo * 60000) })]) })
  window.inbox = keys => put('mailbox', { __typename: 'SlideMailbox',
    '__IGDThreadListOffMsys_SlideMailbox__threads_by_folder_connection(folder:"INBOX")': ref(connect('inbox', keys.map(key => put('slide ' + key, { as_ig_direct_thread: ref('XFBIGDirectViewerThread:' + key) })))) })
  // What the page draws when it opens a chat.
  window.show = key => {
    const thread = records.get('XFBIGDirectViewerThread:' + key)
    react(box, { threadKey: key }, {})
    $('[data-pagelet=IGDInboxHeaderOffMsys]').innerHTML = thread.users.__refs.map(id => '<a href="/' + records.get(id).username + '/">x</a>').join('') + (thread.thread_title ?? '')
  }
  window.openChat = key => {
    instagram.opened.push(key); history.pushState(null, '', '/direct/t/' + key + '/')
    setTimeout(() => show(key), instagram.delay)
  }
  window.showRows = keys => $('#rows').replaceChildren(...keys.map(key => {
    const row = document.createElement('div')
    row.setAttribute('role', 'button'); row.onclick = () => openChat(key); react(row, { threadKeyForSelection: key }, {})
    return row
  }))
  box.addEventListener('paste', e => { e.preventDefault(); box.textContent = e.clipboardData.getData('text/plain') })
  $('input[type=file]').onchange = e => { if (instagram.stages) $('#staged').innerHTML = [...e.target.files].map(() => '<img src="data:,">').join('') }
  box.addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    instagram.sent.push([location.pathname, box.textContent, $('#staged').children.length])
    box.textContent = ''; $('#staged').replaceChildren()
  })

  thread('11', [1], { last_activity_timestamp_ms: window.now - 3 * 60000 })
  thread('22', [2], { last_activity_timestamp_ms: window.now - 60000 })
  thread('33', [1, 2], { is_group: true, last_activity_timestamp_ms: window.now - 120000, is_pin: true })
  message('a1', 1, 5, text('Cześć')); message('a2', 100, 3, text('Hej'))
  message('b1', 2, 1, text('Nowe'))
  message('c1', 1, 4, text('W grupie')); message('c2', 2, 2, text('Też'))
  receipt('11', 'fb1', 4); receipt('22', 'fbme', 30); receipt('33', 'fbme', 1)
  for (const [key, id] of [['11', 'a2'], ['22', 'b1'], ['33', 'c2']])
    put('XFBIGDirectViewerThread:' + key, { __IGDInbox__slide_messages_connection: ref(connect('latest ' + key, [id])) })
  inbox(['11', '22', '33']); showRows(['33', '22', '11'])
  showMessages('33', ['c2', 'c1']); showMessages('22', ['b1']); showMessages('11', ['a2', 'a1'])
  show('11')
</script>`

export const URL = 'https://www.instagram.com/direct/t/11/'

/** Opens the chat of anna.k. The page is in Polish, like the account. */
export const start = async (page, { url = URL, language = 'pl', html = PAGE, signedIn = true } = {}) => {
  await page.addInitScript(() => {
    const attach = Element.prototype.attachShadow
    Element.prototype.attachShadow = function (options) { return window.shadow = attach.call(this, { ...options, mode: 'open' }) }
  })
  if (signedIn) await page.context().addCookies([{ name: 'ds_user_id', value: '100', domain: 'www.instagram.com', path: '/' }])
  await page.addInitScript({ content: script('instagram', language) })
  await open(page, url, html)
}
