// What would be lost if this hidden page were closed and opened again later. Empty if nothing;
// otherwise one of the words that `Sleep` in `main.rs` knows.
(() => {
  if (document.readyState !== 'complete' || !document.body) return 'loading'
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
  const reason = e => {
    // Something plays, or this is a call.
    if (e.matches('video, audio')) return (!e.paused && !e.ended && !e.error) || e.srcObject?.active ? 'media' : ''
    // The field itself is usually hidden behind a button. Some pages empty it and keep only the preview.
    if (e.matches('input[type=file]')) return e.files.length ? 'file' : ''
    if (e.matches('img[src^="blob:"]')) return visible(e) ? 'file' : ''
    if (e.matches('iframe, frame')) {
      if (!visible(e)) return ''
      if (e.contentDocument) return inside(e.contentDocument)
      // Nobody can look into a frame of another site, so one that was used last is left alone.
      return e.ownerDocument.activeElement === e ? 'frame' : ''
    }
    // Our view of the chats, which nobody can look into; see `chats.js`.
    if (e.matches('[data-unsent]')) return 'text'
    return written(e) && visible(e) ? 'text' : ''
  }
  /** What there is to lose in `root`, a document or a shadow root. */
  const inside = root => {
    const hidden = root.defaultView?.[Symbol.for('social-centre-awake')]?.()
    if (hidden) return hidden
    if (root.designMode === 'on' && root.body && hasContent(root.body)) return 'text'
    for (const e of root.querySelectorAll('*')) {
      const found = reason(e) || (e.shadowRoot && inside(e.shadowRoot))
      if (found) return found
    }
    return ''
  }
  const found = inside(document)
  if (found) return found
  // Last, ask the page itself, as when a tab is closed. It objects during an upload, for example.
  const leaving = document.createEvent('BeforeUnloadEvent')
  leaving.initEvent('beforeunload', false, true)
  dispatchEvent(leaving)
  return leaving.defaultPrevented || leaving.returnValue ? 'objects' : ''
})()
