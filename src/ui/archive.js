  // What the app asks for when the user has the copies of conversations switched on: the conversation on the page, its
  // photos, and going back in it. See `keeper.rs`. This file is put into `chats.js` and `telegram.js` at "ARCHIVE".

  // ---------------------------------------------------------------- Dates in the words of a page

  // Digits of other scripts, by their zeros.
  const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xbe6, 0xe50]
  const plainDigits = text => text.replace(/\p{Nd}/gu, c => {
    const code = c.codePointAt(0), zero = ZEROS.find(zero => code >= zero && code < zero + 10)
    return zero ? String(code - zero) : c
  })
  // Not the beginning of a date with dots.
  const CLOCK = /(?<![\d.])(\d{1,2})[:.](\d{2})(?!\.?\d)(?:\s*([ap])\.?\s?m\b\.?)?/i
  /** Hours and minutes of "9:05 PM", or null. */
  const clockOf = text => {
    const [, hours, minutes, half] = plainDigits(text).match(CLOCK) ?? []
    if (hours === undefined || hours > 23 || minutes > 59) return null
    return [half ? hours % 12 + (half.toLowerCase() === 'p' ? 12 : 0) : Number(hours), Number(minutes)]
  }
  const dayNames = new Map()
  const namesIn = language => {
    if (dayNames.has(language)) return dayNames.get(language)
    const clean = text => plainDigits(text).toLocaleLowerCase(language).replace(/\.(?!\d)/g, '').trim()
    // Services count the years like most of the world, whatever the calendar of a language is.
    const tag = `${language}-u-ca-gregory`
    const parts = (options, date, type) => {
      const all = new Intl.DateTimeFormat(tag, options).formatToParts(date), at = all.findIndex(part => part.type === type), name = all[at]?.value ?? ''
      // In some languages a month is a number with a sign after it, and the number alone could be a day.
      const sign = all[at + 1]?.value.trim()[0]
      return !/^\p{Nd}+$/u.test(name) ? name : sign ? name + sign : ''
    }
    const months = [], weekdays = []
    for (let n = 0; n < 12; n++) for (const month of ['long', 'short'])
      // Many languages write a month in another form next to a day.
      for (const options of [{ month }, { month, day: 'numeric' }]) months.push([clean(parts(options, new Date(2024, n, 15), 'month')), n])
    for (let n = 0; n < 7; n++) for (const weekday of ['long', 'short']) weekdays.push([clean(parts({ weekday }, new Date(2024, 8, 1 + n), 'weekday')), n])
    const relative = new Intl.RelativeTimeFormat(language, { numeric: 'auto' })
    const order = new Intl.DateTimeFormat(tag, { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date()).map(({ type }) => type).filter(type => type !== 'literal' && type !== 'era')
    const names = { clean, months, weekdays, days: [0, -1].map(n => [clean(relative.format(n, 'day')), n]), order }
    dayNames.set(language, names)
    return names
  }
  /** The midnight at which the day of "Wczoraj", "pon. 12:34" or "3 sty 2027, 12:34" begins, or null if nobody knows. */
  const dayOf = (text, language, now = new Date()) => {
    let names
    try { names = namesIn(language) } catch { return null }
    const at = (year, month, day) => new Date(year, month, day).getTime()
    const today = days => at(now.getFullYear(), now.getMonth(), now.getDate() + days)
    const rest = names.clean(text.replace(/[\u200e\u200f\u202a-\u202e]/g, '')).replace(CLOCK, ' ').trim()
    // Only the time: it was today.
    if (!/[\p{L}\d]/u.test(rest)) return clockOf(text) ? today(0) : null
    const [, a, b, c] = rest.match(/(\d{1,4})[./\-\s]+(\d{1,2})[./\-\s]+(\d{1,4})/) ?? []
    if (a) {
      const date = {}
      ;(a.length === 4 ? ['year', 'month', 'day'] : names.order).forEach((type, n) => { date[type] = Number([a, b, c][n]) })
      if (date.month > 12 || date.day > 31) return null
      return at(date.year < 100 ? 2000 + date.year : date.year, date.month - 1, date.day)
    }
    const inThisYear = (month, day) => {
      // Without a year, it is the last one that was.
      const found = at(now.getFullYear(), month, day)
      return found > now.getTime() ? at(now.getFullYear() - 1, month, day) : found
    }
    const short = rest.match(/^(\d{1,2})[./-](\d{1,2})\.?$/)
    if (short) {
      const [month, day] = names.order.indexOf('month') < names.order.indexOf('day') ? [short[1], short[2]] : [short[2], short[1]]
      return month >= 1 && month <= 12 && day >= 1 && day <= 31 ? inThisYear(month - 1, Number(day)) : null
    }
    const words = rest.split(/[\s,·]+/)
    // Some scripts have no spaces between words. Of names that are in others, such as 1月 in 11月, the longest is meant.
    const find = list => list.filter(([name]) => name && (words.includes(name) || (/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u.test(name) && rest.includes(name))))
      .sort(([a], [b]) => b.length - a.length)[0]
    const month = find(names.months)
    if (month) {
      const left = rest.replace(month[0], ' '), year = left.match(/\d{4}/)?.[0], day = Number(left.replace(/\d{4}/, ' ').match(/\d{1,2}/)?.[0])
      if (!(day >= 1 && day <= 31)) return null
      // Thailand is 543 years ahead.
      return year ? at(year > now.getFullYear() + 400 ? year - 543 : Number(year), month[1], day) : inThisYear(month[1], day)
    }
    const near = find(names.days)
    if (near) return today(near[1])
    const weekday = find(names.weekdays)
    return weekday ? today(-((now.getDay() - weekday[1] + 6) % 7 + 1)) : null
  }
  /** Gives messages without an exact time one, from the dates between them and what the page says about the hour. */
  const addStamps = (messages, language) => {
    let day = null, before = -1
    for (const message of messages) {
      if (message.note) {
        const found = dayOf(message.note, language)
        if (found !== null) [day, before] = [found, -1]
        continue
      }
      const clock = message.stamp === undefined ? clockOf(message.time ?? '') : null
      if (!clock || day === null) continue
      const minutes = clock[0] * 60 + clock[1]
      if (minutes < before) {
        const next = new Date(day)
        day = next.setDate(next.getDate() + 1)
      }
      before = minutes
      const date = new Date(day)
      message.stamp = date.setHours(...clock, 0, 0)
    }
    return messages
  }

  // ---------------------------------------------------------------- Questions of the app

  /** `page` has `account()`, `listed()`, `read()` for the open conversation or null, `isAtEnd()`, `showLatest()` and
   *  `showOlder()`. `isPart` is for one that keeps only some of the messages in the page. */
  const answerArchive = page => {
    const LARGEST = 8 * 1024 * 1024, SESSION = Math.random().toString(36).slice(2)
    // Usually only the end is asked for. Nobody has to look through a year every few seconds.
    const USUAL = 300
    let back = null

    // ---- Photos. The app gets short names for them, not addresses, which may open them for anyone.
    const sources = new Map(), names = new Map(), loading = new Map()
    let lastName = 0
    const nameFor = source => {
      const key = source.canvas ?? source.url
      if (!names.has(key)) {
        names.set(key, String(++lastName))
        sources.set(String(lastName), source)
        if (sources.size > 3000) {
          const [[oldest, { canvas, url }]] = sources
          sources.delete(oldest)
          names.delete(canvas ?? url)
        }
      }
      return names.get(key)
    }
    const TOO_LARGE = 'lost'
    const draw = source => {
      const canvas = document.createElement('canvas')
      ;[canvas.width, canvas.height] = [source.naturalWidth, source.naturalHeight]
      canvas.getContext('2d').drawImage(source, 0, 0)
      return new Promise((done, fail) => canvas.toBlob(blob => blob ? done(blob) : fail(new Error('no picture'))))
    }
    const fetchFile = async url => {
      const answer = await fetch(url)
      if (!answer.ok) throw new Error('not there')
      if (Number(answer.headers.get('content-length')) > LARGEST) {
        answer.body?.cancel()
        throw new Error(TOO_LARGE)
      }
      return answer.blob()
    }
    const fileOf = async ({ canvas, url, poster }) => {
      if (canvas) return new Promise((done, fail) => canvas.toBlob(blob => blob ? done(blob) : fail(new Error('no picture'))))
      try {
        const file = await fetchFile(url)
        if (file.size > LARGEST) throw new Error(TOO_LARGE)
        return file
      } catch (e) {
        // Of a film that cannot be had as a whole, its first picture is better than nothing.
        if (poster) return fetchFile(poster)
        const shown = [...document.images].find(image => image.currentSrc === url && image.naturalWidth)
        if (!shown || e.message === TOO_LARGE) throw e
        return draw(shown)
      }
    }
    const load = async name => {
      try {
        const file = await fileOf(sources.get(name))
        if (file.size > LARGEST) throw new Error(TOO_LARGE)
        const data = await new Promise((done, fail) => {
          const reader = new FileReader()
          reader.onload = () => done(reader.result.split(',')[1] ?? '')
          reader.onerror = fail
          reader.readAsDataURL(file)
        })
        loading.set(name, { state: 'ready', data })
      } catch (e) { loading.set(name, { state: e.message === TOO_LARGE ? 'lost' : 'failed' }) }
    }
    addEventListener('social-centre-media', ({ detail }) => {
      const name = detail.src
      if (!sources.has(name)) return
      const now = loading.get(name)
      if (!now) {
        loading.set(name, { state: 'waiting' })
        load(name)
      } else if (now.state !== 'waiting') loading.delete(name)
      detail.media = now ?? { state: 'waiting' }
    })

    // ---- The conversation
    addEventListener('social-centre-archive', ({ detail }) => {
      wake()
      const account = page.account()
      if (!account) return
      const open = page.read()
      if (back && open?.id !== back.id) back = null
      const isWhole = page.isPart || back?.state === 'done'
      detail.answer = {
        account, chats: page.listed(), rewind: back?.state ?? 'no',
        open: open && {
          id: open.id, path: open.path, name: open.name, session: SESSION, at_end: page.isAtEnd(),
          messages: (isWhole ? open.messages : open.messages.slice(-USUAL)).map(({ id = '', mine = false, author = '', text = '', time = '', stamp, note = '', media = [], hole = false, removed = false }) =>
            ({ id, mine, author, text, time, stamp: stamp ?? null, note, hole, removed, media: media.map(({ kind, ...source }) => ({ kind, src: nameFor(source) })) })),
        },
      }
      if (back) back.told++
    })

    /** Waits until the app has seen this state twice, as one look may be at a page that is just being drawn. */
    const told = async mine => {
      const wanted = mine.told + 2
      return until(() => back !== mine || mine.told >= wanted, 20000)
    }
    const edges = () => {
      const messages = page.read()?.messages.filter(({ note, hole }) => !note && !hole) ?? []
      return [messages.length, ...[messages[0], messages.at(-1)].map(m => m && `${m.id} ${m.time} ${m.text}`)].join('\n')
    }
    /** Waits until nothing new has come for a while. */
    const settled = async (act, quiet, longest) => {
      let before = edges(), since = Date.now()
      for (const end = since + longest; Date.now() < end && Date.now() - since < quiet; await wait(200)) {
        act()
        const now = edges()
        if (now !== before) [before, since] = [now, Date.now()]
      }
    }
    const goBack = async mine => {
      await settled(page.showLatest, 2000, 20000)
      if (back !== mine) return
      // Without a network, a page only seems to be at the end.
      if (navigator.onLine) mine.state = 'end'
      await told(mine)
      mine.state = 'older'
      const isFar = () => {
        const oldest = page.read()?.messages.find(({ stamp }) => stamp)?.stamp
        return Boolean(oldest) && oldest < mine.since
      }
      for (let isMore = true; isMore && back === mine && !isFar();) {
        const before = edges()
        page.showOlder()
        isMore = await until(() => back !== mine || edges() !== before, 2500)
        for (let n = 0; n < 3 && !isMore && back === mine; n++) {
          // Some pages only look again once something moves.
          page.nudge?.()
          page.showOlder()
          isMore = await until(() => back !== mine || edges() !== before, 2500)
        }
        // What leaves the page again has to be seen before.
        if (page.isPart && isMore) await told(mine)
      }
      if (back !== mine) return
      mine.state = 'done'
      await told(mine)
      if (back !== mine) return
      back = null
      page.showLatest()
    }
    addEventListener('social-centre-rewind', ({ detail }) => {
      const open = page.read()
      if (!open || open.id !== detail.id) return
      detail.taken = true
      if (back?.id === detail.id) return
      back = { id: detail.id, since: detail.since, state: 'older', told: 0 }
      goBack(back)
    })
    return { isBusy: () => Boolean(back) }
  }
