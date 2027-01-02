// The unread chats of a service, as text for `inbox.rs`. Null while the page cannot tell yet.
// The script of the service answers, as only it can read its page; see `readUnread` in `messenger.js`, `instagram.js` and
// `telegram.js`.
(() => {
  const question = { chats: null }
  dispatchEvent(new CustomEvent('social-centre-unread', { detail: question }))
  if (question.chats) return JSON.stringify({ chats: question.chats })
  const signedOut = /*SIGNED_OUT*/false
  return signedOut ? '{"signed_out":true}' : null
})()
