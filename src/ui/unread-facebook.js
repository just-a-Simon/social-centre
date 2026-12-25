// Facebook's notifications, without chats. Buttons in the page header are labelled
// "Notifications, 3 unread" and "Messenger, 2 unread", in the user's language.
// A label built in another way shows no number.
(() => {
  if (document.querySelector('input[name=pass]')) return ''
  const labels = [...document.querySelectorAll('[role=banner] [role=navigation] [role=button][aria-label]')]
    .map(e => e.getAttribute('aria-label'))
  if (!labels.length) return null
  return labels.filter(l => !/messenger/i.test(l)).map(l => l.match(/[,،、，]\s*(\d+\+?)/)?.[1]).find(Boolean) ?? ''
})()
