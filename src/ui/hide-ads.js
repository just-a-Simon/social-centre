// Hides adverts that come from the site itself, so that they cannot be refused by address: sponsored posts, and the
// places for adverts that would stay empty. Runs before the page and watches what it loads later.
//
// A post that is hidden by mistake is worse than an advert that is shown. So one hint is never enough, unless only
// adverts can have it, such as an element that the site itself calls an advert. A label like "Sponsored" counts only
// where the site puts it, and only if the post does not say when it was written, as all others do.
//
// When a site changes its page, start with `SITES` below.
(() => {
  if (window !== top) return
  /** Hosts of advertising networks, from `ads/hosts.txt`. */
  const HOSTS = /*HOSTS*/[]
  /** Whether posts go too that people were paid for. The user can choose that. */
  const PARTNERS = /*PARTNERS*/false
  const MARK = 'data-social-centre-ad'
  const within = domain => location.hostname === domain || location.hostname.endsWith(`.${domain}`)

  // What the scripts of advertising networks look for in every page.
  const SLOTS = [
    'ins.adsbygoogle', '[id^="div-gpt-ad"]', '[id^="google_ads_iframe_"]', '[data-google-query-id]', 'amp-ad', 'amp-sticky-ad',
    '[id^="taboola-"]', '.trc_related_container', '.OUTBRAIN[data-widget-id]', '#carbonads', '[id^="bsa-zone_"]', '[id^="adocean"]',
  ]
  const NETWORK_SLOTS = SLOTS.join()
  // What the sites themselves call an advert.
  const OWN_SLOTS = {
    'youtube.com': [
      // An empty short video would be worse than an advert that can be skipped.
      'ytd-ad-slot-renderer:not(ytd-reel-video-renderer *)', 'ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer)',
      'ytd-in-feed-ad-layout-renderer', 'ytd-promoted-sparkles-web-renderer', 'ytd-promoted-video-renderer', 'ytd-display-ad-renderer',
      'ytd-companion-slot-renderer', 'ytd-action-companion-ad-renderer', '#masthead-ad', '#player-ads', '.ytp-ad-overlay-container',
    ],
    'reddit.com': [
      'shreddit-ad-post', 'shreddit-comments-page-ad', 'shreddit-comment-tree-ad', 'shreddit-comment-tree-ads', 'shreddit-sidebar-ad',
      'ad-event-tracker', 'shreddit-ad-supplementary-text', 'shreddit-dynamic-ad-link',
      '.thing.promotedlink', '.thing[data-promoted="true"]',
    ],
    'linkedin.com': ['.ad-banner-container', '.ad-slot-container', 'iframe[data-ad-banner]', '[data-id^="urn:li:sponsored"]', '[data-urn^="urn:li:sponsored"]'],
    'twitch.tv': ['.stream-display-ad__container', '[data-test-selector="sda-wrapper"]', '[data-a-target="outstream-ax-overlay"]', '[data-test-selector="ad-banner-default-id"]'],
    'x.com': ['[data-testid="super-upsell-UpsellCardRenderProperties"]', '[data-testid="sidebarColumn"] aside:has(a[href^="/i/premium_sign_up"])'],
    'tiktok.com': ['[data-e2e="feed-ad"]', '[data-e2e^="ad-"]'],
    'tumblr.com': ['[data-cell-id*="client_side_ad"]', '[data-cell-id*="backfill_ad"]', '[data-cell-id*="display_io"]'],
  }
  for (const [domain, slots] of Object.entries(OWN_SLOTS)) if (within(domain)) SLOTS.push(...slots)
  const HIDDEN = [`[${MARK}]`, ...SLOTS].join()

  // The label of an advert, on its own, in the languages of the app. Words with another common meaning in such a place
  // are left out, and so are paid partnerships, which are posts of people that the user follows.
  const LABELS = new Set([
    'Ad', 'Sponsored', 'Promoted', 'Advertisement', // English
    'إعلان', 'مُموَّل', 'إعلان مُموَّل', 'مُروَّج', // Arabic
    'বিজ্ঞাপন', 'স্পনসর্ড', 'স্পনসর করা', // Bengali
    'Anzeige', 'Gesponsert', 'Werbung', // German
    'Anuncio', 'Publicidad', 'Patrocinado', 'Promocionado', // Spanish
    'آگهی', 'تبلیغ', 'حمایت‌شده', 'دارای پشتیبانی مالی', // Persian
    'May Sponsor', 'Patalastas', // Filipino
    'Publicité', 'Sponsorisé', 'Post sponsorisé', 'Contenu sponsorisé', // French
    'विज्ञापन', 'प्रायोजित', // Hindi
    'Iklan', 'Bersponsor', 'Disponsori', 'Dipromosikan', // Indonesian
    'Annuncio', 'Pubblicità', 'Sponsorizzato', 'Post sponsorizzato', // Italian
    '広告', 'スポンサー', 'プロモーション', // Japanese
    '광고', '스폰서', // Korean
    'Reklama', 'Sponsorowane', 'Promowane', 'Post sponsorowany', 'Treść sponsorowana', // Polish
    'Anúncio', 'Publicidade', 'Promovido', // Portuguese, with "Patrocinado"
    'Реклама', 'Спонсируется', 'Продвигается', // Russian
    'விளம்பரம்', 'ஸ்பான்சர் செய்யப்பட்டது', // Tamil
    'โฆษณา', 'ได้รับการสนับสนุน', 'ได้รับการโปรโมท', // Thai
    'Reklam', 'Sponsorlu', // Turkish
    'اشتہار', 'سپانسرڈ', // Urdu
    'Quảng cáo', 'Được tài trợ', 'Được quảng cáo', // Vietnamese
    '广告', '赞助内容', '廣告', '贊助', '推廣', '推广', // Chinese
  ].map(word => plain(word)))
  /** Without marks that change nothing for the reader: Arabic vowels, joiners, signs of direction. */
  function plain(text) {
    return text.normalize('NFKC').replace(/[\p{Cf}\u064B-\u0652]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase()
  }
  const isLabel = text => text.length <= 40 && LABELS.has(plain(text))
  /** How the sites say that a company has paid the author. The name of the company often follows. */
  const PAID = [
    'Paid partnership', 'Paid promotion', // English
    'Płatne partnerstwo', 'Płatna współpraca', 'Płatna promocja', // Polish
    'Bezahlte Partnerschaft', 'Bezahlte Werbepartnerschaft', // German
    'Colaboración pagada', 'Colaboración de pago', 'Partenariat rémunéré', 'Partnership pubblicizzata', 'Parceria paga', // Spanish, French, Italian, Portuguese
    'Оплаченное партнерство', 'Платное партнерство', 'Ücretli ortaklık', 'Ücretli iş ortaklığı', // Russian, Turkish
    'Kemitraan berbayar', 'Quan hệ đối tác được trả phí', 'Bayad na partnership', // Indonesian, Vietnamese, Filipino
    'شراكة مدفوعة', 'همکاری پولی', 'بامعاوضہ شراکت داری', // Arabic, Persian, Urdu
    'पेड पार्टनरशिप', 'পেইড পার্টনারশিপ', 'கட்டணக் கூட்டாண்மை', 'การเป็นพาร์ทเนอร์แบบชำระเงิน', // Hindi, Bengali, Tamil, Thai
    'タイアップ投稿', '有償パートナーシップ', '유료 파트너십', '유료 파트너쉽', '付费合作', '付費合作', // Japanese, Korean, Chinese
  ].map(words => plain(words))
  const isPaid = text => PAID.some(words => plain(text).startsWith(words))

  // Nothing here may disappear: messages, windows that wait for an answer, signing in.
  const ANSWERS = 'dialog, [role=dialog], [role=alertdialog]'
  const SAFE = `${ANSWERS}, [role=log], [role=grid]`
  const NEEDED = `${ANSWERS}, main, [role=main], [role=feed], input[type=password], input[autocomplete~="one-time-code"], `
    + 'input[autocomplete~="webauthn"], iframe[src*="captcha"], iframe[title*="captcha" i], iframe[src*="challenges.cloudflare.com"], '
    + 'iframe[src*="arkoselabs.com"]'
  const isNeeded = e => e.closest(SAFE) !== null || e.matches(`html, body, ${NEEDED}`) || e.querySelector(NEEDED) !== null
    || (e.contains(document.activeElement) && document.activeElement.matches('input, textarea, iframe, [contenteditable]'))
    || [...e.querySelectorAll('textarea, [contenteditable]')].some(field => (field.value ?? field.textContent).trim() !== '')
  /** Conversations, and pages of a single post that the user has chosen. */
  const isQuiet = () => /^\/(messages|messaging|direct|i\/chat|chat|jobs|p|reel)(\/|$)/.test(location.pathname)

  /** Short texts at the top of a post, in order, up to what its author wrote. */
  const heading = (post, body) => {
    const found = []
    const texts = document.createTreeWalker(post, NodeFilter.SHOW_TEXT)
    while (texts.nextNode() && found.length < 14) {
      const text = texts.currentNode.data.trim(), parent = texts.currentNode.parentElement
      if (body && parent.closest(body)) break
      if (text && text !== '•' && text !== '·' && !parent.closest('script, style')) found.push(text)
    }
    return found
  }
  const adLink = 'a[href^="/ads/about"], a[href*="facebook.com/ads/about"], a[href*="instagram.com/ads/about"]'

  /** Facebook's label may be drawn, or named by an element elsewhere. */
  const drawn = (id, depth = 0) => {
    const target = id && depth < 30 ? document.getElementById(id) : null
    if (!target) return ''
    const inner = [target, ...target.querySelectorAll('use')].filter(e => e.matches('use'))
    return inner.length ? inner.map(use => drawn(reference(use), depth + 1)).join('') : target.textContent
  }
  const reference = use => (use.getAttribute('href') ?? use.getAttribute('xlink:href') ?? '').replace(/^#/, '')
  /** What someone sees: letters may be out of order, with others in between that are moved out of sight. */
  const seen = link => {
    if (!link.childElementCount) return link.textContent
    const box = link.getBoundingClientRect(), letters = []
    const texts = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
    while (texts.nextNode() && letters.length < 80) {
      const range = document.createRange()
      range.selectNodeContents(texts.currentNode)
      const place = range.getBoundingClientRect(), middle = place.top + place.height / 2
      const style = getComputedStyle(texts.currentNode.parentElement)
      if (place.width > 0 && middle > box.top && middle < box.bottom && place.left >= box.left - 1 && place.right <= box.right + 1
        && style.visibility === 'visible' && style.opacity !== '0') letters.push([place.left, texts.currentNode.data])
    }
    return letters.sort((a, b) => a[0] - b[0]).map(([, text]) => text).join('')
  }
  const names = link => [link, ...link.querySelectorAll('[aria-label], [aria-labelledby], use')].flatMap(e => [
    e.getAttribute('aria-label') ?? '',
    ...(e.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => drawn(id)),
    e.matches('use') ? drawn(reference(e)) : '',
  ]).concat(seen(link)).map(text => text.trim()).filter(Boolean)

  /** Not what the author wrote, where the words may mean anything. */
  const isPartner = post => heading(post, site.written).some(isPaid)
  /** Someone else pays for a trend, and it says who. */
  const PROMOTED_BY = /^(Promoted by|Promowane przez|Gesponsert von|Promocionado por|Sponsorisé par|Promosso da|Promovido por|Dipromosikan oleh) \S/

  const isDated = text => /^\d{1,2}\s?\p{L}{1,10}\.?(\s*•.*)?$/u.test(text)

  // `posts` finds what may be an advert, and `isAd` tells whether it is one.
  const SITES = {
    'facebook.com': {
      posts: '[role=feed] > *, [aria-posinset], [data-pagelet^="FeedUnit"]',
      // Its adverts may lack the number that other posts in the list have.
      numbered: '[aria-posinset]',
      written: '[data-ad-preview=message], [data-ad-comet-preview=message], [data-ad-rendering-role=story_message]',
      isAd: post => {
        const written = '[data-ad-preview=message], [data-ad-comet-preview=message], [data-ad-rendering-role=story_message]'
        // The picture, the name and the label, or in other posts the date. Links that people posted come later.
        const links = [...post.querySelectorAll('a')].filter(a => !a.closest(`${written}, [role=article] [role=article]`))
        return links.slice(0, 4).some(a => {
          const href = a.getAttribute('href') ?? ''
          // Someone may be called "Sponsored", but then the name leads to them.
          const leadsNowhere = href === '' || /^[?#]/.test(href) || a.matches(adLink)
          if (!leadsNowhere) return false
          const texts = names(a)
          return texts.some(isLabel) && !texts.some(text => /\d/.test(text))
        })
      },
    },
    'instagram.com': {
      posts: 'article',
      isAd: post => !post.querySelector('time') && (post.querySelector(adLink) !== null || heading(post).some(isLabel)),
    },
    'x.com': {
      posts: '[data-testid=cellInnerDiv]',
      written: '[data-testid=tweetText]',
      isAd: cell => {
        const post = cell.querySelector('article')
        // The post that was opened has no date next to the name either.
        if (!post?.querySelector('[data-testid=User-Name]') || post.tabIndex === -1) return false
        // A quoted post has a date of its own.
        if ([...post.querySelectorAll('time')].some(time => !time.closest('div[role=link]'))) return false
        return post.querySelector('[data-testid=top-impression-pixel]') !== null || heading(post, '[data-testid=tweetText]').some(isLabel)
      },
    },
    'linkedin.com': {
      posts: '[data-id^="urn:li:"], [data-urn^="urn:li:activity"], [data-view-name=feed-full-update], [role=listitem]',
      written: '.update-components-text, .feed-shared-text, [data-view-name=feed-commentary]',
      isAd: post => {
        // What the site notes for itself about a post that is seen.
        if ([post, ...post.querySelectorAll('[data-view-tracking-scope]')].some(e => /"transporterKeys"\s*:\s*\[[^\]]*"sponsored"/i.test(e.getAttribute('data-view-tracking-scope') ?? ''))) return true
        const texts = heading(post, '.update-components-text, .feed-shared-text, [data-view-name=feed-commentary]')
        return texts.some(text => isLabel(text) || /^(Promoted by|Promowane przez) \S/.test(text)) && !texts.some(isDated)
      },
    },
    'tiktok.com': {
      posts: '[data-e2e=recommend-list-item-container]',
      written: '[data-e2e*=desc], [data-e2e*=comment]',
      isAd: post => {
        // Without these there is no telling the label from what people wrote.
        const written = '[data-e2e*=desc], [data-e2e*=author], [data-e2e*=comment], [data-e2e*=music], a, strong'
        return post.querySelector('[data-e2e*=desc]') !== null
          && [...post.querySelectorAll('span, div, p')].some(e => !e.childElementCount && isLabel(e.textContent) && !e.closest(written))
      },
    },
    'pinterest.com': {
      posts: '[data-grid-item]',
      isAd: pin => [...pin.querySelectorAll('span, div')].some(e => !e.childElementCount
        && (isLabel(e.textContent) || /^(Promoted by|Promowane przez)$/.test(e.textContent.trim()))
        && !e.closest('a[href*="/pin/"], h1, h2, h3, [data-test-id*=title i], [data-test-id*=desc i]')),
    },
  }
  SITES['twitter.com'] = SITES['x.com']
  SITES['threads.com'] = SITES['threads.net'] = { ...SITES['instagram.com'], posts: '[data-pressable-container=true]' }
  const site = Object.entries(SITES).find(([domain]) => within(domain))?.[1]

  /** Where one film fills the window at a time: whether it is this one. */
  const isWatched = e => {
    if (!within('tiktok.com') || !site.posts || !e.matches(site.posts)) return false
    const { top, bottom } = e.getBoundingClientRect(), middle = innerHeight / 2
    return top < middle && bottom > middle
  }
  /** Goes on with the film after an advert, as if the user had swiped it away. */
  const goOn = advert => {
    let next = advert
    do next = next.nextElementSibling
    while (next && (!next.matches(site.posts) || next.closest(HIDDEN)))
    if (next) return next.scrollIntoView({ block: 'start' })
    // It is the last one so far. The page loads more when the user wants to go on.
    const key = { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40, bubbles: true, cancelable: true }
    document.body.dispatchEvent(new KeyboardEvent('keydown', key))
  }

  /** Twitch puts adverts into the film itself, so there is nothing to leave out. Nobody has to see or hear them, though. */
  let before = null
  const coverStream = () => {
    const player = document.querySelector('.video-player, [data-a-target=video-player]'), video = player?.querySelector('video')
    const plays = Boolean(video) && player.querySelector('[data-a-target=video-ad-label], [data-a-target=video-ad-countdown], [data-test-selector=ad-banner-default-text]') !== null
    if (plays && !before) {
      before = { video, muted: video.muted }
      video.muted = true
      video.style.opacity = '0'
    } else if (!plays && before) {
      before.video.muted = before.muted
      before.video.style.opacity = ''
      before = null
    }
  }

  /** What was hidden, with something that tells whether it still shows the same. */
  const hidden = new WeakMap()
  const content = e => [...e.querySelectorAll('a[href]')].slice(0, 5).map(a => a.pathname).join()
  const hide = e => {
    const wasWatched = isWatched(e)
    hidden.set(e, content(e))
    e.setAttribute(MARK, '')
    for (const media of e.querySelectorAll('video, audio')) {
      media.muted = true
      media.pause()
    }
    if (wasWatched) goOn(e)
  }
  const show = e => {
    hidden.delete(e)
    e.removeAttribute(MARK)
  }
  const checkPost = post => {
    if ((site.isAd(post) || (PARTNERS && isPartner(post))) && !isNeeded(post)) {
      if (hidden.has(post)) hidden.set(post, content(post))
      else hide(post)
    }
    // Pages use an element again for another post, but also take the label away for a moment.
    else if (hidden.has(post) && hidden.get(post) !== content(post)) show(post)
  }

  const SIZES = new Set(['300x250', '336x280', '300x600', '160x600', '120x600', '728x90', '970x90', '970x250', '468x60', '320x50', '320x100'])
  const AD_WORD = /(^|[^a-z])(ads?|adslot|adunit|adframe|advert(isement)?s?|reklam[ay]?|werbung|publicidad|sponsored)([^a-z]|$)/i
  const described = e => `${e.id} ${e.getAttribute('class') ?? ''} ${e.getAttribute('name') ?? ''} ${e.title} ${e.getAttribute('aria-label') ?? ''}`
  const isAdFrame = frame => {
    if (frame.closest(ANSWERS) || frame.matches(NEEDED) || document.activeElement === frame) return false
    let host = ''
    try { host = new URL(frame.src).hostname } catch { /* It is written by a script. */ }
    // A frame of the site itself, or a player.
    const domain = name => name.split('.').slice(-2).join('.')
    if (host && domain(host) === domain(location.hostname)) return false
    if (HOSTS.some(ad => host === ad || host.endsWith(`.${ad}`))) return true
    if (frame.allowFullscreen) return false
    // Neither the usual size of an advert nor its name is enough alone.
    if (![frame, frame.parentElement, frame.parentElement?.parentElement].some(e => e && AD_WORD.test(described(e)))) return false
    const { width, height } = frame.getBoundingClientRect()
    return SIZES.has(`${Math.round(width)}x${Math.round(height)}`) || SIZES.has(`${frame.width}x${frame.height}`)
  }
  /** Whether nothing is left in `box` but adverts and their label. */
  const isEmpty = box => {
    const gone = e => { const ad = e.closest(HIDDEN); return ad !== null && ad !== box && box.contains(ad) }
    const things = 'img, picture, video, audio, canvas, svg, iframe, object, embed, input, textarea, select, button, a[href]'
    if ([...box.querySelectorAll(things)].some(e => !gone(e))) return false
    let text = ''
    const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    while (texts.nextNode()) {
      const parent = texts.currentNode.parentElement
      if (!parent.closest('script, style, noscript') && !gone(parent)) text += texts.currentNode.data
      if (text.length > 200) return false
    }
    return text.trim() === '' || isLabel(text)
  }
  const boxes = new Set()
  /** Takes away the box around an advert of a network, with the word above it. Not around posts: that may be the whole list. */
  const hideBoxes = ad => {
    for (let box = ad.parentElement, level = 0; box && level < 3; box = box.parentElement, level++) {
      if (box.matches(HIDDEN)) continue
      if (isNeeded(box) || !isEmpty(box)) return
      boxes.add(box)
      hide(box)
    }
  }

  /** On Facebook, adverts next to the page stand under a heading of their own. */
  const checkRail = () => {
    const outside = 'a[href*="//l.facebook.com/"], a[href*="/ads/"], a[target=_blank][rel~=nofollow]'
    for (const title of document.querySelectorAll('[role=complementary] :is(h2, h3, h4, [role=heading])')) {
      if (!isLabel(title.textContent) || title.closest(`[${MARK}]`)) continue
      const rail = title.closest('[role=complementary]')
      let box = title
      while (box !== rail && !box.querySelector(outside)) box = box.parentElement
      const others = [...box.querySelectorAll('h2, h3, h4, [role=heading]')].filter(e => e !== title && !title.contains(e) && !e.closest(outside))
      if (box !== rail && !others.length && !isNeeded(box)) hide(box)
    }
  }

  const sheet = new CSSStyleSheet()
  // One by one, as a selector that the engine does not know would spoil the others.
  for (const selector of [`[${MARK}]`, ...SLOTS]) {
    try { sheet.insertRule(`${selector} { display: none !important }`) } catch { /* An older engine shows this advert. */ }
  }

  /** The elements of a list in which only some posts have a number. */
  let list = null
  const findList = () => {
    if (list?.isConnected || !site?.numbered) return false
    list = null
    const count = e => [...e.children].filter(child => child.matches(site.numbered) || child.querySelector(site.numbered)).length
    for (let e = document.querySelector(site.numbered)?.parentElement; e && e !== document.body; e = e.parentElement) {
      if (count(e) > 1) {
        list = e
        return true
      }
    }
    return false
  }
  const postOf = e => {
    const post = e.closest(site.posts)
    if (post || !list?.contains(e) || e === list) return post
    while (e.parentElement !== list) e = e.parentElement
    return e
  }

  // Elements in which something changed, and those that are new.
  let changed = new Set(), added = new Set(), planned = false, last = 0
  /** Posts that are not adverts so far. Labels may come later than the post, so they are looked at again. */
  let young = new Map()
  const LOOKS = 4
  const check = () => {
    planned = false
    last = performance.now()
    if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
    const posts = new Set(), frames = new Set(), ads = new Set()
    const newList = findList()
    for (const e of changed) {
      const post = site && e.isConnected ? postOf(e) : null
      if (post) posts.add(post)
    }
    for (const e of added) {
      if (!e.isConnected) continue
      if (site) {
        const post = postOf(e)
        if (post) posts.add(post)
        else for (const post of e.querySelectorAll(site.posts)) posts.add(post)
      }
      for (const frame of e.matches('iframe') ? [e] : e.querySelectorAll('iframe')) frames.add(frame)
      for (const slot of e.matches(NETWORK_SLOTS) ? [e] : e.querySelectorAll(NETWORK_SLOTS)) ads.add(slot)
    }
    if (newList) for (const post of list.children) posts.add(post)
    changed = new Set()
    added = new Set()
    if (within('twitch.tv')) coverStream()
    if (site && !isQuiet()) {
      for (const post of posts) {
        checkPost(post)
        if (!hidden.has(post) && !young.has(post)) young.set(post, 0)
      }
      if (within('facebook.com')) checkRail()
      if (within('x.com')) {
        for (const trend of document.querySelectorAll(`[data-testid=trend]:not([${MARK}])`)) {
          if ([...trend.querySelectorAll('span')].some(e => !e.childElementCount && PROMOTED_BY.test(e.textContent.trim()))) hide(trend)
        }
      }
    }
    for (const frame of frames) {
      const isAd = isAdFrame(frame)
      if (isAd) {
        hide(frame)
        ads.add(frame)
      } else if (hidden.has(frame)) show(frame)
    }
    for (const ad of ads) hideBoxes(ad)
    for (const box of boxes) {
      if (!box.isConnected) boxes.delete(box)
      else if (!isEmpty(box)) {
        boxes.delete(box)
        show(box)
      }
    }
  }
  /** Before the next picture is drawn, so that adverts do not flash, but not at every change of a busy page. */
  const plan = () => {
    if (planned) return
    planned = true
    const draw = () => requestAnimationFrame(check), wait = last + 100 - performance.now()
    // Not even a timer of zero: the next picture could be faster.
    if (wait > 0) setTimeout(draw, wait)
    else draw()
  }
  setInterval(() => {
    if (document.hidden || !young.size) return
    const looks = young
    young = new Map()
    for (const [post, count] of looks) {
      if (!post.isConnected || hidden.has(post) || isQuiet()) continue
      checkPost(post)
      if (count + 1 < LOOKS && !hidden.has(post)) young.set(post, count + 1)
    }
  }, 1500)
  new MutationObserver(records => {
    for (const { type, target, addedNodes } of records) {
      const e = target.nodeType === Node.ELEMENT_NODE ? target : target.parentElement
      if (e) changed.add(e)
      if (type === 'attributes') added.add(target)
      for (const node of addedNodes) if (node.nodeType === Node.ELEMENT_NODE) added.add(node)
    }
    // Nothing is drawn while the page is out of sight, so nothing is checked either.
    if (changed.size + added.size > 5000) {
      changed = new Set()
      added = new Set([document.documentElement])
    }
    plan()
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['src', 'aria-labelledby'] })
  // A hidden video must not be heard.
  addEventListener('play', e => { if (e.target.closest?.(HIDDEN)) e.target.pause() }, true)
})()
