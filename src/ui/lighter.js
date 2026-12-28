// Makes pages lighter, as far as the user has chosen it in the list of apps. Not in chats.
//
// Only looks change here, with rules that a page can lose at any time without breaking. When a service changes its
// page, start with `EXTRAS`.
(() => {
  if (window !== top) return
  const { extras, still, plain } = /*WANTED*/{}
  const within = domain => location.hostname === domain || location.hostname.endsWith(`.${domain}`)
  const of = sites => Object.entries(sites).find(([domain]) => within(domain))?.[1] ?? []
  const rules = []

  // What services put around the posts of those whom the user follows.
  const EXTRAS = {
    'facebook.com': [
      '[data-pagelet="Stories"]', '[data-pagelet="VideoChatHomeUnit"]', '[data-pagelet="VideoChatHomeUnitNoDDD"]',
      '[role=feed] > *:has(a[href*="/friends/suggestions"])', '[role=feed] > *:has(a[href^="/reel/?s="])', '[role=feed] > *:has(a[href*="/groups/discover"])',
    ],
    'instagram.com': ['main aside', 'main div:has(> div > a[href^="/explore/people"])', 'main [data-pagelet="story_tray"]'],
    'x.com': [
      '[data-testid=sidebarColumn] section:has([data-testid=trend])', '[data-testid=sidebarColumn] aside', '[data-testid=GrokDrawer]',
      '[data-testid=news_sidebar]', 'a[href^="/i/premium_sign_up"]', 'a[href="/i/verified-orgs-signup"]',
    ],
    'youtube.com': [
      'ytd-rich-section-renderer', 'ytd-reel-shelf-renderer', 'ytd-merch-shelf-renderer', 'ytd-statement-banner-renderer', 'ytd-mealbar-promo-renderer',
      'ytd-brand-video-singleton-renderer', 'ytd-brand-video-shelf-renderer', '.ytp-ce-element', '.ytp-cards-teaser', 'ytd-popup-container ytd-mealbar-promo-renderer',
    ],
    'reddit.com': ['community-highlight-carousel', 'reddit-recent-pages', 'shreddit-async-loader[bundlename*="trending"]', 'games-section-badge-controller'],
    'linkedin.com': ['.scaffold-layout__aside', '#feed-news-module', '.feed-follows-module', '.launchpad-v2'],
    'tiktok.com': ['[data-e2e="suggest-accounts"]', '[data-e2e="nav-shop"]', '[data-e2e^="shop-"]', '[data-e2e="search-transfer-guess-search-item"]'],
    'twitch.tv': ['[data-a-target="front-page-carousel"]', '.community-highlight-stack__card', '[data-test-selector="prime-offers-icon"]', '.top-nav__prime'],
    'pinterest.com': ['[data-test-id="shopping-spotlight"]', '[data-test-id*="todayTab"]'],
    'threads.com': ['[data-pressable-container] ~ aside'],
    'tumblr.com': ['[data-cell-id*="blog_card"]', '[data-cell-id*="tag_carousel"]', '[data-cell-id*="followed_tag"]'],
  }
  EXTRAS['twitter.com'] = EXTRAS['x.com']
  if (extras) for (const selector of of(EXTRAS)) rules.push(`${selector} { display: none !important }`)

  // Lists that only grow: what is out of sight is not drawn, and the engine may forget its pictures. The other services
  // take posts out of the page by themselves, or `hide-ads.js` has to measure theirs.
  const POSTS = {
    'instagram.com': ['main article'], 'linkedin.com': ['.scaffold-finite-scroll__content > *'], 'reddit.com': ['shreddit-feed > article', '.sitetable > .thing'],
    'tumblr.com': ['[data-timeline] article'], 'youtube.com': ['ytd-comment-thread-renderer', 'ytd-compact-video-renderer'],
  }
  if (plain) {
    // Blurring what lies behind costs much with each movement, and here it is hardly seen.
    rules.push('*, *::before, *::after { -webkit-backdrop-filter: none !important; backdrop-filter: none !important }')
    for (const selector of of(POSTS)) rules.push(`${selector} { content-visibility: auto; contain-intrinsic-size: auto 500px }`)
  }

  const sheet = new CSSStyleSheet()
  // One by one, as a selector that the engine does not know would spoil the others.
  for (const rule of rules) try { sheet.insertRule(rule) } catch { /* An older engine leaves this one out. */ }
  const apply = () => { if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet] }
  if (rules.length) {
    apply()
    // Some pages set their own list of sheets later.
    addEventListener('DOMContentLoaded', apply)
    addEventListener('load', () => { apply(); setTimeout(apply, 3000) })
  }

  if (still) {
    // A film plays after a click or a key. Services start them again and again, so the last one that the user has
    // started may go on by itself, for example after it has loaded more.
    let touched = -Infinity
    const wanted = new WeakSet()
    for (const name of ['pointerdown', 'keydown']) addEventListener(name, e => { if (e.isTrusted) touched = performance.now() }, true)
    addEventListener('play', e => {
      const media = e.target
      if (!(media instanceof HTMLMediaElement)) return
      if (performance.now() - touched < 1500) wanted.add(media)
      else if (!wanted.has(media)) media.pause()
    }, true)
    addEventListener('pause', e => { if (performance.now() - touched < 1500) wanted.delete(e.target) }, true)
  }
})()
