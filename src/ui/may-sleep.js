// Whether this hidden page can be closed and opened again later without losing anything.
(() => {
  if (document.readyState !== 'complete' || !document.body) return false
  const media = [...document.querySelectorAll('video, audio')]
  // Something plays, or this is a call.
  if (media.some(m => (!m.paused && !m.ended) || m.srcObject?.active)) return false
  // What was searched for is in the address, so it is not lost.
  const search = '[type=search], [role=searchbox], [role=search] *, [name=q], [name=search_query]'
  const other = /^(hidden|checkbox|radio|button|submit|reset|image|range|color)$/
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
  const written = e => {
    if (e.isContentEditable) return e.textContent.trim() !== ''
    return e.matches('input, textarea') && !other.test(e.type) && !e.readOnly && !e.disabled
      && !e.matches(search) && e.value !== ''
  }
  const anyWritten = root => [...root.querySelectorAll('*')]
    .some(e => (written(e) && visible(e)) || (e.shadowRoot && anyWritten(e.shadowRoot)))
  if (anyWritten(document)) return false
  // Last, ask the page itself, as when a tab is closed. It objects during an upload, for example.
  const leaving = document.createEvent('BeforeUnloadEvent')
  leaving.initEvent('beforeunload', false, true)
  dispatchEvent(leaving)
  return !leaving.defaultPrevented && !leaving.returnValue
})()
