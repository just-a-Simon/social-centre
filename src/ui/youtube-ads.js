// Plays videos on YouTube without adverts. They cannot be refused by address, as they come from the same hosts as the
// videos. But the page is told about them together with the video, so the player never learns of any.
// Runs before the page, also in frames, as other sites show its videos too.
(() => {
  // Not in YouTube Studio, where people choose the adverts in their own videos.
  if (!/^((www|m|music)\.youtube|www\.youtube-nocookie)\.com$/.test(location.hostname)) return
  // Only the player's lists of adverts have these names.
  const ADS = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams']
  const isObject = value => typeof value === 'object' && value !== null
  /** Takes the adverts out of an answer about a video, or about several of them. Everything else stays as it is. */
  const clean = answer => {
    if (!isObject(answer)) return answer
    // Some answers are lists, with a video in one of the parts.
    for (const part of Array.isArray(answer) ? answer.slice(0, 20) : [answer]) {
      if (!isObject(part)) continue
      for (const video of [part, part.playerResponse]) {
        // Without these it is something else that only uses the same name.
        if (!isObject(video) || !(video.videoDetails || video.streamingData || video.playabilityStatus)) continue
        for (const name of ADS) delete video[name]
        // The window that asks to turn off the ad blocker, and stops the video.
        delete video.auxiliaryUi?.messageRenderers?.bkaEnforcementMessageViewModel
      }
      // Short videos come as a list to swipe through.
      const shorts = part.reelWatchSequenceResponse ?? part
      const isAd = entry => Boolean(entry?.command?.reelWatchEndpoint?.adClientParams?.isAd)
      if (Array.isArray(shorts.entries) && shorts.entries.some(isAd)) shorts.entries = shorts.entries.filter(entry => !isAd(entry))
    }
    return answer
  }
  const cleanSafely = answer => {
    // A video with adverts is better than none.
    try { return clean(answer) } catch { return answer }
  }

  // The first video is a part of the page.
  let first
  Object.defineProperty(window, 'ytInitialPlayerResponse', {
    configurable: true,
    enumerable: true,
    get: () => first,
    set: answer => { first = cleanSafely(answer) },
  })
  // The next ones are asked for.
  JSON.parse = new Proxy(JSON.parse, { apply: (parse, self, args) => cleanSafely(Reflect.apply(parse, self, args)) })
  Response.prototype.json = new Proxy(Response.prototype.json, {
    apply: (json, self, args) => Reflect.apply(json, self, args).then(cleanSafely),
  })

  // In case an advert starts anyway: to its end, unseen and without a sound.
  const SKIP = '.ytp-skip-ad-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button'
  /** The sound before the advert, while one plays. */
  let muted = null
  const isAd = player => player.classList.contains('ad-showing')
    // The class may stay for a moment when the video has already begun.
    && player.getPresentingPlayerType?.() === 2
  /** The picture, and the texts and buttons above it. */
  const show = (player, visible) => {
    for (const part of player.querySelectorAll('video, .ytp-ad-module')) part.style.opacity = visible ? '' : '0'
  }
  const skip = () => {
    const player = document.querySelector('#movie_player')
    const video = player?.querySelector('video')
    if (!video) return
    if (!isAd(player)) {
      if (muted === null) return
      video.muted = muted
      muted = null
      show(player, true)
      return
    }
    muted ??= video.muted
    video.muted = true
    show(player, false)
    player.querySelector(SKIP)?.click()
    if (Number.isFinite(video.duration) && video.currentTime < video.duration - 0.1) video.currentTime = video.duration
  }
  // These events do not bubble, but can be caught on their way to the player.
  for (const name of ['loadedmetadata', 'durationchange', 'playing', 'timeupdate']) addEventListener(name, skip, true)
})()
