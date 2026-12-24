// Whether this hidden page can be closed and opened again later without losing anything.
(() => {
  if (document.readyState !== 'complete' || !document.body) return false
  // What was searched for is in the address, so it is not lost.
  const search = '[type=search], [role=searchbox], [role=search] *, [name=q], [name=search_query]'
  const other = /^(hidden|checkbox|radio|button|submit|reset|image|range|color|file)$/
  const visible = e => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'
  const hasContent = e => e.textContent.trim() !== '' || e.querySelector('img') !== null
  const written = e => {
    if (e.isContentEditable) return hasContent(e)
    return e.matches('input, textarea') && !other.test(e.type) && !e.readOnly && !e.disabled
      && !e.matches(search) && e.value !== ''
  }
  const keepsAwake = e => {
    // Something plays, or this is a call.
    if (e.matches('video, audio')) return (!e.paused && !e.ended && !e.error) || Boolean(e.srcObject?.active)
    // The field itself is usually hidden behind a button. Some pages empty it and keep only the preview.
    if (e.matches('input[type=file]')) return e.files.length > 0
    if (e.matches('img[src^="blob:"]')) return visible(e)
    // Nobody can look into a frame of another site, so one that was used last is left alone.
    if (e.matches('iframe, frame'))
      return visible(e) && (e.contentDocument ? isBusy(e.contentDocument) : e.ownerDocument.activeElement === e)
    return written(e) && visible(e)
  }
  /** `root` is a document or a shadow root. */
  const isBusy = root => Boolean(root.defaultView?.[Symbol.for('social-centre-playing')]?.())
    || (root.designMode === 'on' && root.body !== null && hasContent(root.body))
    || [...root.querySelectorAll('*')].some(e => keepsAwake(e) || (e.shadowRoot && isBusy(e.shadowRoot)))
  if (isBusy(document)) return false
  // Last, ask the page itself, as when a tab is closed. It objects during an upload, for example.
  const leaving = document.createEvent('BeforeUnloadEvent')
  leaving.initEvent('beforeunload', false, true)
  dispatchEvent(leaving)
  return !leaving.defaultPrevented && !leaving.returnValue
})()
