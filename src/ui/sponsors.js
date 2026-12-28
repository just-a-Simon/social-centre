// Leaves out the parts of videos on YouTube in which someone reads out an advert. People note where those are at
// SponsorBlock (https://sponsor.ajay.app). It is asked with the first four characters of a hash that thousands of videos
// share, so it does not learn which one is watched, but it does learn that someone watches. So this is only for those
// who have chosen it.
(() => {
  if (!/^((www|m|music)\.youtube|www\.youtube-nocookie)\.com$/.test(location.hostname)) return
  const idOf = () => new URLSearchParams(location.search).get('v') ?? location.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/)?.[1] ?? ''
  let id = '', parts = []
  const known = new Map()
  const ask = async id => {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))
    const hash = [...bytes.slice(0, 2)].map(byte => byte.toString(16).padStart(2, '0')).join('')
    const answer = await fetch(`https://sponsor.ajay.app/api/skipSegments/${hash}?category=sponsor&actionType=skip`, { credentials: 'omit', referrerPolicy: 'no-referrer' })
    // There is nothing about most videos.
    if (!answer.ok) return []
    const segments = (await answer.json()).find(video => video.videoID === id)?.segments ?? []
    return segments.map(({ segment }) => segment).filter(([from, to]) => from >= 0 && to > from)
  }
  const look = async () => {
    const now = idOf()
    if (now === id) return
    id = now
    parts = []
    if (!now) return
    if (!known.has(now)) known.set(now, ask(now).catch(() => []))
    const found = await known.get(now)
    if (id === now) parts = found
  }
  const skip = e => {
    const video = e.target
    if (!(video instanceof HTMLVideoElement)) return
    look()
    const { currentTime: at, duration } = video
    // Not while an advert of YouTube itself plays: it has a time of its own.
    if (!parts.length || document.querySelector('.ad-showing')) return
    const part = parts.find(([from, to]) => at >= from && at < to - .3)
    if (part) video.currentTime = Math.min(part[1], duration || part[1])
  }
  for (const name of ['timeupdate', 'playing', 'seeked']) addEventListener(name, skip, true)
})()
