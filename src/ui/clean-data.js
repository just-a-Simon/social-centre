// Takes adverts out of the data that a page gets from its own server, before the page sees them. So they are never
// drawn, their films are never loaded, and a list of films goes on with the next one. What still gets through is
// hidden by `hide-ads.js`.
//
// An entry goes only if the service itself says that it is an advert. Nothing is ever asked for, and answers that hold
// no advert are left exactly as they are. When a service changes its data, start with `SITES`.
(() => {
  if (window !== top) return
  const isObject = value => typeof value === 'object' && value !== null
  const has = value => value !== undefined && value !== null && value !== false && value !== ''
  const promoted = item => isObject(item) && (has(item.promotedMetadata) || has(item.promoted_metadata))

  // `marks` are looked for in the text first, as most answers have none and need no further look. `isAd` is asked
  // about each entry of each list. `empty` names lists that hold nothing but adverts.
  const SITES = {
    'tiktok.com': {
      marks: ['"isAd":true', '"is_ads":true', '"ad_info"', '"adInfo"', '"isSoftAd":true'],
      isAd: item => {
        const film = item.item ?? item.itemStruct ?? item
        return film.isAd === true || film.is_ads === true || film.isSoftAd === true || has((film.ad_info ?? film.adInfo)?.ad_id)
      },
    },
    'instagram.com': {
      marks: ['"ad":{', '"ad_media_items"', '"is_sponsored":true', '"ad_id":"'],
      isAd: ({ node }) => isObject(node) && [node, node.media, node.explore_story?.media].some(post => isObject(post)
        && (isObject(post.ad) || post.is_sponsored === true || (typeof post.ad_id === 'string' && post.ad_id !== ''))),
      empty: ['ad_media_items'],
    },
    'facebook.com': {
      marks: ['"sponsored_data":{', '"SPONSORED"', 'MarketplaceFeedAdStory', '"AdsSideFeedUnit', '"SEARCH_ADS"', '"instream_video_ads"'],
      isAd: entry => {
        const node = isObject(entry.node) ? entry.node : entry
        const stories = [node, node.story, entry.relay_rendering_strategy?.view_model?.story]
        return entry.category === 'SPONSORED' || node.role === 'SEARCH_ADS'
          || /^(MarketplaceFeedAdStory|AdsSideFeedUnit)/.test(node.__typename)
          || stories.some(story => isObject(story) && has(story.sponsored_data?.ad_id))
      },
      empty: ['instream_video_ads'],
    },
    'x.com': {
      marks: ['"promotedMetadata"', '"promoted_metadata"', '"promoted-'],
      isAd: entry => /^promoted-/.test(entry.entryId) || [entry.content?.itemContent, entry.item?.itemContent, entry.content?.itemContent?.trend,
        entry.item?.itemContent?.trend].some(promoted),
    },
    'pinterest.com': {
      marks: ['"is_promoted":true', '"isPromoted":true'],
      isAd: pin => pin.is_promoted === true || (isObject(pin.node) && pin.node.isPromoted === true),
    },
    'tumblr.com': {
      marks: ['_ad"', '_ad_'],
      isAd: post => /(^|_)ad(_|$)/.test(post.objectType ?? post.object_type),
    },
    'reddit.com': {
      marks: ['"isSponsored":true', '"promoted":true', '"AdPost"'],
      isAd: ({ node, data }) => (isObject(node) && (node.isSponsored === true || node.__typename === 'AdPost')) || (isObject(data) && data.promoted === true),
    },
    'youtube.com': {
      marks: ['"adSlotRenderer"', '"inFeedAdLayoutRenderer"', '"promotedSparklesWebRenderer"', '"promotedVideoRenderer"', '"displayAdRenderer"'],
      isAd: item => ['adSlotRenderer', 'inFeedAdLayoutRenderer', 'promotedSparklesWebRenderer', 'promotedVideoRenderer', 'displayAdRenderer']
        .some(name => isObject(item[name]) || isObject(item.richItemRenderer?.content?.[name])),
    },
  }
  SITES['twitter.com'] = SITES['x.com']
  SITES['threads.com'] = SITES['threads.net'] = SITES['instagram.com']
  const site = Object.entries(SITES).find(([domain]) => location.hostname === domain || location.hostname.endsWith(`.${domain}`))?.[1]
  if (!site) return

  const isAd = entry => {
    // An entry that looks different from what we know is no advert.
    try { return isObject(entry) && !Array.isArray(entry) && site.isAd(entry) } catch { return false }
  }
  /** Goes through an answer and shortens its lists in place. */
  const clean = answer => {
    const waiting = [answer]
    // More than any answer has. It must never keep the page waiting.
    for (let steps = 0; waiting.length && steps < 400000; steps++) {
      const value = waiting.pop()
      if (Array.isArray(value)) {
        const kept = value.filter(entry => !isAd(entry))
        // Pages stop asking for more when a list comes back with nothing in it. The last one is hidden instead.
        if (kept.length !== value.length && value.length) value.splice(0, value.length, ...kept.length ? kept : value.slice(-1))
        for (const entry of value) if (isObject(entry)) waiting.push(entry)
        continue
      }
      for (const name in value) {
        const part = value[name]
        if (!isObject(part)) continue
        if (site.empty?.includes(name) && Array.isArray(part)) part.length = 0
        else waiting.push(part)
      }
    }
    return answer
  }
  const concerns = text => typeof text === 'string' && text.length > 60 && site.marks.some(mark => text.includes(mark))
  const cleanSafely = answer => {
    // A page with adverts is better than none.
    try { return isObject(answer) ? clean(answer) : answer } catch { return answer }
  }

  const { parse } = JSON
  JSON.parse = new Proxy(parse, {
    apply: (parse, self, args) => {
      const answer = Reflect.apply(parse, self, args)
      return concerns(args[0]) ? cleanSafely(answer) : answer
    },
  })
  // The engine reads these by itself, so the text is asked for instead.
  Response.prototype.json = new Proxy(Response.prototype.json, {
    apply: async (json, self, args) => {
      if (!(self instanceof Response) || self.bodyUsed) return Reflect.apply(json, self, args)
      return JSON.parse(await self.text())
    },
  })
  const answered = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response')
  const cleaned = new WeakSet()
  Object.defineProperty(XMLHttpRequest.prototype, 'response', {
    ...answered,
    get() {
      const answer = answered.get.call(this)
      if (this.responseType !== 'json' || !isObject(answer) || cleaned.has(answer)) return answer
      cleaned.add(answer)
      return cleanSafely(answer)
    },
  })
  // What comes with the page itself, as a script of its own.
  for (const name of ['ytInitialData', 'SIGI_STATE', '__INITIAL_STATE__', '___INITIAL_STATE___']) {
    let value = window[name]
    try {
      Object.defineProperty(window, name, { configurable: true, enumerable: true, get: () => value, set: data => { value = cleanSafely(data) } })
    } catch { /* The page has it already, and keeps it. */ }
  }
})()
