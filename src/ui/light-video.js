// Makes pages choose H.264 for their videos. HEVC, AV1 and VP9 save data, but where the graphics chip cannot play them,
// the processor has to, with far more work and memory. Nearly every chip plays H.264 by itself.
//
// Services keep each video in several formats and ask the browser which of them it plays, so this only changes the
// answers. What a page plays without asking still plays. Runs before the page, also in frames, and only on computers
// that `video.rs` finds weak.
(() => {
  const HEAVY = /(^|[^a-z0-9])(hev1|hvc1|dvh1|dvhe|av01|vp0?9)(?![a-z0-9])/i
  const isHeavy = type => HEAVY.test(String(type))
  const H264 = 'video/mp4; codecs="avc1.4d401f"'
  // One is a kind of the other in WebKit, or the only one, as on iPhones.
  const sources = [...new Set([window.MediaSource, window.ManagedMediaSource, window.WebKitMediaSource])]
    .filter(source => source && Object.hasOwn(source, 'isTypeSupported'))
  const real = new Map(sources.map(source => [source, source.isTypeSupported]))
  const { canPlayType } = HTMLMediaElement.prototype

  // Some Linux systems have no H.264 at all. There, a heavy video is better than none.
  let known
  const playsLight = () => known ??= sources.length
    ? sources.some(source => real.get(source).call(source, H264))
    : canPlayType.call(document.createElement('video'), H264) !== ''
  const refuses = type => isHeavy(type) && playsLight()

  for (const [source, isTypeSupported] of real) {
    source.isTypeSupported = new Proxy(isTypeSupported, {
      apply: (ask, self, args) => Reflect.apply(ask, self, args) && !refuses(args[0]),
    })
  }
  HTMLMediaElement.prototype.canPlayType = new Proxy(canPlayType, {
    apply: (ask, self, args) => {
      const answer = Reflect.apply(ask, self, args)
      return answer && refuses(args[0]) ? '' : answer
    },
  })
  const capabilities = window.MediaCapabilities?.prototype
  if (!capabilities?.decodingInfo) return
  capabilities.decodingInfo = new Proxy(capabilities.decodingInfo, {
    apply: async (ask, self, args) => {
      const info = await Reflect.apply(ask, self, args)
      // Calls have formats of their own, which both sides agree on.
      if (args[0].type === 'webrtc' || !info.supported || !refuses(args[0].video?.contentType)) return info
      // Its fields belong to the prototype, so they cannot be copied with "...".
      const { configuration, supportedConfiguration } = info
      return { configuration, supportedConfiguration, supported: false, smooth: false, powerEfficient: false, keySystemAccess: null }
    },
  })
})()
