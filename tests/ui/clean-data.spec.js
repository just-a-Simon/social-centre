import { expect, test } from '@playwright/test'
import { open, script } from './helpers.js'

/** What the page gets when its server answers with `answer`, by each way that there is. */
const get = async (page, url, answer) => {
  await page.addInitScript({ content: script('clean-data') })
  const text = typeof answer === 'string' ? answer : JSON.stringify(answer)
  await open(page, url, '<main></main>')
  await page.route('**/api', route => route.fulfill({ contentType: 'application/json', body: text }))
  const ways = await page.evaluate(async text => {
    const ask = type => new Promise(done => {
      const request = new XMLHttpRequest()
      request.open('GET', '/api')
      request.responseType = type
      request.onload = () => done(type === 'json' ? request.response : JSON.parse(request.responseText))
      request.send()
    })
    return [JSON.parse(text), await (await fetch('/api')).json(), await ask('json'), await ask('')]
  }, text)
  for (const way of ways) expect(way).toEqual(ways[0])
  return ways[0]
}
const ids = list => list.map(entry => entry.id ?? entry.entryId ?? entry.node?.id ?? entry.node?.code)

test('TikTok goes on with the next film where an advert would have been', async ({ page }) => {
  const film = (id, more = {}) => ({ id, desc: 'opis filmu', video: { playAddr: 'x' }, ...more })
  const answer = await get(page, 'https://www.tiktok.com/foryou', { hasMore: true, itemList: [
    film('1'), film('ad1', { isAd: true }), film('2', { isAd: false, ad_info: null }), film('ad2', { ad_info: { ad_id: '77' } }), film('ad3', { adInfo: { ad_id: '7' } }),
    film('3', { ad_info: {} }), film('4', { desc: '"isAd":true Sponsored' }),
  ] })
  expect(ids(answer.itemList)).toEqual(['1', '2', '3', '4'])
  expect(answer.hasMore).toBe(true)
})

test('Instagram: adverts in the list, in stories and between reels', async ({ page }) => {
  const post = (code, more) => ({ node: { code, caption: 'podpis', ...more } })
  const answer = await get(page, 'https://www.instagram.com/', { data: {
    xdt_api__v1__feed__timeline__connection: { edges: [post('a', { ad: null }), post('ad', { ad: { id: '1' } }), post('b', { media: { ad_id: null } }), post('ad2', { media: { ad_id: '55' } })], page_info: { end_cursor: 'x' } },
    xdt_injected_story_units: { ad_media_items: [{ id: 1 }], other: 1 }, xdt_injected_reels_units: { ad_media_items: [{ id: 2 }] },
  } })
  expect(ids(answer.data.xdt_api__v1__feed__timeline__connection.edges)).toEqual(['a', 'b'])
  expect(answer.data.xdt_api__v1__feed__timeline__connection.page_info).toEqual({ end_cursor: 'x' })
  expect(answer.data.xdt_injected_story_units).toEqual({ ad_media_items: [], other: 1 })
  expect(answer.data.xdt_injected_reels_units.ad_media_items).toEqual([])
})

test('Facebook: adverts in the list, the search, the marketplace and next to the page', async ({ page }) => {
  const edge = (id, more = {}, node = {}) => ({ node: { id, __typename: 'Story', ...node }, ...more })
  const answer = await get(page, 'https://www.facebook.com/', { data: { viewer: { news_feed: { edges: [
    edge('1', { category: 'ORGANIC' }), edge('ad1', { category: 'SPONSORED' }), edge('ad2', {}, { sponsored_data: { ad_id: '1' } }),
    edge('2', {}, { sponsored_data: null }), edge('ad3', {}, { story: { sponsored_data: { ad_id: '1' } } }), edge('ad4', {}, { __typename: 'MarketplaceFeedAdStory' }),
    edge('ad5', {}, { role: 'SEARCH_ADS' }), edge('3', { category: 'ENGAGEMENT' }, { message: 'SPONSORED' }),
  ] }, sideFeed: { nodes: [{ id: 'contacts', __typename: 'ContactsUnit' }, { id: 'ad6', __typename: 'AdsSideFeedUnit' }] }, instream_video_ads: [{ id: 1 }] } } })
  expect(ids(answer.data.viewer.news_feed.edges)).toEqual(['1', '2', '3'])
  expect(ids(answer.data.viewer.sideFeed.nodes)).toEqual(['contacts'])
  expect(answer.data.viewer.instream_video_ads).toEqual([])
})

test('X: promoted posts, those among replies and promoted trends', async ({ page }) => {
  const item = itemContent => ({ content: { itemContent } })
  const answer = await get(page, 'https://x.com/home', { data: { home: { instructions: [{ type: 'TimelineAddEntries', entries: [
    { entryId: 'tweet-1', ...item({ tweet_results: {} }) }, { entryId: 'promoted-tweet-2', ...item({}) }, { entryId: 'tweet-3', ...item({ promotedMetadata: { advertiser: 1 } }) },
    { entryId: 'conversation-4', content: { items: [{ entryId: 'a', item: { itemContent: {} } }, { entryId: 'b', item: { itemContent: { promotedMetadata: {} } } }] } },
    { entryId: 'trend-5', ...item({ name: 'x', promoted_metadata: { x: 1 } }) }, { entryId: 'cursor-bottom', content: { value: 'z' } },
  ] }] } } })
  const { entries } = answer.data.home.instructions[0]
  expect(ids(entries)).toEqual(['tweet-1', 'conversation-4', 'cursor-bottom'])
  expect(ids(entries[1].content.items)).toEqual(['a'])
})

test('YouTube, Pinterest, Tumblr and Reddit', async ({ page, context }) => {
  const video = id => ({ id, richItemRenderer: { content: { videoRenderer: { title: 'Sponsored' } } } })
  const youtube = await get(page, 'https://www.youtube.com/', { contents: [video('1'), { id: 'ad', richItemRenderer: { content: { adSlotRenderer: {} } } }, { id: 'ad2', adSlotRenderer: {} }, video('2')] })
  expect(ids(youtube.contents)).toEqual(['1', '2'])
  const others = {
    'https://www.pinterest.com/': [{ id: '1', is_promoted: false }, { id: 'ad', is_promoted: true }, { id: '2', promoter: null }],
    'https://www.tumblr.com/dashboard': [{ id: '1', objectType: 'post' }, { id: 'ad', objectType: 'client_side_ad_waterfall' }, { id: '2', objectType: 'title', text: 'client_side_ad_' }],
    'https://www.reddit.com/': [{ id: '1', node: { title: '"promoted":true' } }, { id: 'ad', node: { isSponsored: true } }, { id: '2', data: { promoted: false } }],
  }
  for (const [url, list] of Object.entries(others)) {
    const next = await context.newPage()
    expect(ids((await get(next, url, { list })).list), url).toEqual(['1', '2'])
  }
})

test('a list of nothing but adverts keeps one, so that the page asks for more', async ({ page }) => {
  const { itemList } = await get(page, 'https://www.tiktok.com/foryou', { note: 'x'.repeat(60), itemList: [{ id: 'ad1', isAd: true }, { id: 'ad2', isAd: true }] })
  expect(ids(itemList)).toEqual(['ad2'])
})

test('everything else stays as it is', async ({ page }) => {
  await page.addInitScript({ content: script('clean-data') })
  await open(page, 'https://www.tiktok.com/foryou', '<script>window.ytInitialData = { a: [1] }</script>')
  const seen = await page.evaluate(async () => {
    const fails = action => { try { action(); return '' } catch (e) { return e.name } }
    const reviver = JSON.parse('{"a":1,"isAd":true}', (key, value) => key === 'a' ? value + 1 : value)
    const response = new Response('nonsense')
    return [reviver, JSON.parse('null'), JSON.parse('[1,"2"]'), fails(() => JSON.parse('{')), await response.json().catch(e => e.name), response.bodyUsed,
      await new Response('{"a":[1]}').json(), window.ytInitialData, JSON.parse.name]
  })
  expect(seen).toEqual([{ a: 2, isAd: true }, null, [1, '2'], 'SyntaxError', 'SyntaxError', true, { a: [1] }, { a: [1] }, 'parse'])
})

test('a long answer without adverts takes no time', async ({ page }) => {
  await page.addInitScript({ content: script('clean-data') })
  await open(page, 'https://www.tiktok.com/foryou', '')
  const [plain, withAds] = await page.evaluate(() => {
    const text = mark => JSON.stringify({ itemList: Array.from({ length: 4000 }, (_, id) => ({ id, stats: { a: 1, b: [1, 2, 3] }, ...mark && id % 9 === 0 ? { isAd: true } : {} })) })
    return [false, true].map(mark => { const t = text(mark), start = performance.now(); JSON.parse(t); return performance.now() - start })
  })
  expect(plain).toBeLessThan(60)
  expect(withAds).toBeLessThan(200)
})
