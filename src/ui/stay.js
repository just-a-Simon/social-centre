// Stops a click on a link that leads out of the service, before the page is left. The app would bring the service back,
// but what was typed there would be gone, and the other site would know of the visit.
//
// Only a help: the app itself decides what may be shown; see `Service::allows`. New windows are up to it as well.
(() => {
  const { own, signIn, paths, through, away } = /*RULES*/{}
  const within = (host, domains) => domains.some(domain => host === domain || host.endsWith('.' + domain))
  const stays = ({ hostname, pathname }) => !away.includes(hostname) && (within(hostname, own) || through.includes(hostname)
    || (within(hostname, signIn) && (paths.some(path => pathname.startsWith(path)) || pathname.includes('/dialog/oauth'))))
  addEventListener('click', e => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey) return
    const link = e.composedPath().find(node => node instanceof Element && node.matches('a[href], area[href]'))
    // A file is saved, and the page stays.
    if (!link || link.hasAttribute('download') || !['', '_self', '_top', '_parent'].includes(link.target.toLowerCase())) return
    let url
    try { url = new URL(link.href, document.baseURI) } catch { return }
    if (/^https?:$/.test(url.protocol) && !stays(url)) e.preventDefault()
  }, true)
})()
