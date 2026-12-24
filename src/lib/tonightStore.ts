import { getPeriodKey } from './periods'
import { archiveArticle, findArticle, listArticles, ReaderError } from './reader'
import { isCandidate, isRested, pickNew, pickOld } from './tonight'
import type { Article, ReaderProblem } from './reader'
import type { Shown } from './tonight'

const KEY = 'tonight'

/** How long an archived article can be had back. Reader isn't told until this is up. */
const UNDO_MS = 5_000

/** Reader allows twenty lists a minute, and the card needs a few of them. */
const PAGE_GAP_MS = 4_000
const BUSY_MS = 60_000

const LATER_EVERY_MS = 12 * 60 * 60 * 1000

/** Everything kept on the device, including the token. None of it goes to Supabase. */
interface Kept {
  token: string
  /** What the card can choose from, by id. */
  articles: Record<string, Article>
  /** Later takes many pages: where reading it has got to, and null between reads. */
  cursor: string | null
  /** When the read under way began, and when the last one to finish did. */
  readingSince: string | null
  readAt: string | null
  /** Archived here, and not yet in Reader. */
  archiving: { article: Article; opened: boolean }[]
  shown: Shown
  /** The night the rest is about, as yyyy-MM-dd. */
  night: string
  card: Article | null
  /** Tonight's earlier cards, to go back to. */
  earlier: Article[]
  opened: boolean
  done: boolean
}

/** What the screens need to know. */
export interface Tonight {
  on: boolean
  card: Article | null
  opened: boolean
  done: boolean
  canGoBack: boolean
  /** Finding the next card. Until then, the buttons on this one do nothing. */
  looking: boolean
  problem: ReaderProblem | null
  /** Just archived, and can still be undone. */
  justArchived: Article | null
  /** How many it can choose from. More are on their way until Later has been read once. */
  choices: number
  firstRead: boolean
}

const blank = (): Omit<Kept, 'token'> => ({
  articles: {},
  cursor: null,
  readingSince: null,
  readAt: null,
  archiving: [],
  shown: {},
  night: '',
  card: null,
  earlier: [],
  opened: false,
  done: false,
})

/**
 * Looks after tonight's card. Buttons work at once, even while Reader is being
 * asked something, so each answer is checked against what's there when it
 * arrives.
 */
export function createTonight() {
  let kept = load()
  let problem: ReaderProblem | null = null
  let justArchived: Article | null = null
  /** Whose Later is being read. */
  let reading: Kept | null = null
  /** False until Reader has been asked about tonight, or can't be. */
  let asked = false
  /** The search for the next card, if there's one under way. */
  let search: symbol | null = null
  /** The token being tried, if there is one. */
  let trying: symbol | null = null
  let undoTimer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()

  if (kept) startNight(kept)
  let snapshot = describe()

  function describe(): Tonight {
    return {
      on: kept !== null,
      card: kept?.card ?? null,
      opened: kept?.opened ?? false,
      done: kept?.done ?? false,
      canGoBack: (kept?.earlier.length ?? 0) > 0,
      looking: search !== null || (!kept?.card && (!asked || reading !== null)),
      problem,
      justArchived,
      choices: Object.keys(kept?.articles ?? {}).length,
      firstRead: kept?.readAt === null,
    }
  }

  function tell() {
    snapshot = describe()
    listeners.forEach((listener) => listener())
  }

  function changed() {
    save(kept)
    tell()
  }

  function startNight(k: Kept) {
    const now = new Date()
    const night = getPeriodKey('daily', now)
    if (k.night === night) return
    // Something half read can come straight back
    if (k.card && k.opened && !k.done) delete k.shown[k.card.id]
    for (const id of Object.keys(k.shown)) if (isRested(id, k.shown, now)) delete k.shown[id]
    Object.assign(k, { night, card: null, earlier: [], opened: false, done: false })
    asked = false
  }

  /** Sees how things stand in Reader, and puts a card up if there's none. */
  async function refresh() {
    const k = kept
    if (!k) return
    startNight(k)
    changed()
    let failed: ReaderProblem | null = null
    try {
      await checkReader(k)
    } catch (error) {
      failed = problemOf(error)
    }
    if (kept !== k) return
    problem = failed
    asked = true
    if (!failed) void readLater()
    // With no signal, what was read last time will do
    if (!k.card) await choose([pickNew], putUp)
    changed()
  }

  async function checkReader(k: Kept) {
    await sendArchived(k)
    const card = k.done ? null : k.card
    const [shortlist, found] = await Promise.all([
      listArticles(k.token, { location: 'shortlist' }),
      card && findArticle(k.token, card.id),
    ])
    for (const a of Object.values(k.articles)) if (a.shortlisted) delete k.articles[a.id]
    keep(k, shortlist.articles)
    if (!card || card !== k.card) return
    if (!found) k.card = null
    else if (found.finished) k.done = true
  }

  function keep(k: Kept, articles: Article[]) {
    const now = new Date()
    for (const a of articles) {
      if (isCandidate(a, now)) k.articles[a.id] = a
      else delete k.articles[a.id]
    }
  }

  /** Reads all of Later the first time, a page every few seconds, and after that only what has changed. */
  async function readLater() {
    const k = kept
    if (!k || reading === k) return
    // With nothing to show, anything saved since is worth asking for
    if (k.card && !k.cursor && k.readAt && Date.now() - Date.parse(k.readAt) < LATER_EVERY_MS) return
    reading = k
    if (!k.cursor) k.readingSince = new Date().toISOString()
    try {
      while (kept === k) {
        const page = await listArticles(k.token, {
          location: 'later',
          category: 'article',
          ...(k.readAt && { updatedAfter: k.readAt }),
          ...(k.cursor && { pageCursor: k.cursor }),
        })
        if (kept !== k) break
        problem = null
        keep(k, page.articles)
        k.cursor = page.next
        if (!k.cursor) k.readAt = k.readingSince
        changed()
        if (!k.card) await choose([pickNew], putUp)
        if (!k.cursor) break
        await wait(PAGE_GAP_MS)
      }
    } catch (error) {
      if (kept === k && !k.card) problem = problemOf(error)
      if (problemOf(error) === 'busy') setTimeout(readLater, BUSY_MS)
      // It may be the cursor Reader has forgotten, so the next read starts again
      else if (problemOf(error) === 'other') k.cursor = null
    }
    if (reading === k) reading = null
    changed()
  }

  /** Looks for the next card, then does `then` with it. Undo and turning off both call that off. */
  async function choose(picks: (typeof pickNew)[], then: (k: Kept, next: Article | null) => void) {
    const k = kept
    if (!k || search) return
    const mine = (search = Symbol())
    changed()
    let next: Article | null = null
    try {
      for (const pick of picks) next ??= await firstWaiting(k, pick)
    } catch (error) {
      if (search === mine) problem = problemOf(error)
    }
    if (search !== mine) return
    search = null
    then(k, next)
    changed()
  }

  /** The first pick that's still to be read. Later may have been read hours ago, so Reader is asked. */
  async function firstWaiting(k: Kept, pick: typeof pickNew): Promise<Article | null> {
    for (;;) {
      const next = pick(Object.values(k.articles), k.shown, new Date(), Math.random)
      if (!next || (await isWaiting(k, next))) return next
      delete k.articles[next.id]
    }
  }

  async function isWaiting(k: Kept, article: Article): Promise<boolean> {
    // The Shortlist has only just been read
    if (article.shortlisted) return true
    try {
      const found = await findArticle(k.token, article.id)
      return found !== null && found.waiting
    } catch (error) {
      if (problemOf(error) === 'token') throw error
      return true
    }
  }

  function putUp(k: Kept, article: Article | null) {
    if (article) k.shown[article.id] = k.night
    Object.assign(k, { card: article, opened: false, done: false })
  }

  /** Swaps the card for something short from further back. */
  function another() {
    return choose([pickOld, pickNew], (k, next) => {
      if (!next) return
      if (k.card) k.earlier.push(k.card)
      putUp(k, next)
    })
  }

  function back() {
    if (!kept || search) return
    kept.card = kept.earlier.pop() ?? kept.card
    kept.opened = false
    changed()
  }

  function oneMore() {
    return choose([pickNew], putUp)
  }

  function open() {
    if (!kept) return
    kept.opened = true
    changed()
  }

  /** Archives the card: the end of it if it was opened, and on to the next if not. */
  async function archive() {
    const k = kept
    if (!k?.card || search) return
    const article = k.card
    k.archiving.push({ article, opened: k.opened })
    delete k.articles[article.id]
    justArchived = article
    undoTimer = setTimeout(() => {
      if (justArchived === article) justArchived = null
      tell()
      if (kept) void sendArchived(kept)
    }, UNDO_MS)
    if (k.opened) k.done = true
    else await choose([pickNew], putUp)
    changed()
  }

  function undoArchive() {
    const k = kept
    const item = k?.archiving.find((i) => i.article.id === justArchived?.id)
    justArchived = null
    clearTimeout(undoTimer)
    if (k && item) {
      // Every time it was pressed, or it would go anyway
      k.archiving = k.archiving.filter((other) => other.article.id !== item.article.id)
      k.articles[item.article.id] = item.article
      // What took its place was barely seen, so it can come round again
      if (k.card && k.card.id !== item.article.id) delete k.shown[k.card.id]
      search = null
      Object.assign(k, { card: item.article, opened: item.opened, done: false })
    }
    changed()
  }

  /** Tells Reader what has been archived, bar what can still be undone. Anything it can't take waits for next time. */
  async function sendArchived(k: Kept) {
    for (const item of k.archiving) {
      // Undo may have taken it out while an earlier one was being sent
      if (!k.archiving.includes(item) || item.article.id === justArchived?.id) continue
      try {
        await archiveArticle(k.token, item.article.id)
        k.archiving = k.archiving.filter((other) => other !== item)
        changed()
      } catch {
        // Whatever stopped it will stop the next thing Reader is asked, which reports it
      }
    }
  }

  /** Says what's wrong if Reader won't have the token. */
  async function turnOn(token: string): Promise<ReaderProblem | null> {
    const mine = (trying = Symbol())
    try {
      await listArticles(token, { location: 'shortlist' })
    } catch (error) {
      return problemOf(error)
    }
    // Signed out while Readwise was thinking about it
    if (trying !== mine) return null
    kept = { ...(kept ?? blank()), token }
    problem = null
    search = null
    asked = false
    void refresh()
    return null
  }

  /** Forgets the token and everything else, once Reader has had anything just archived. */
  function turnOff() {
    justArchived = null
    if (kept) void sendArchived(kept)
    kept = null
    problem = null
    search = null
    trying = null
    changed()
  }

  // Turned off, or moved on, in another tab
  globalThis.addEventListener?.('storage', (event) => {
    if (event.key !== KEY && event.key !== null) return
    // What's read back has its own list to send, and Undo only knows about that one
    if (kept) kept.archiving = []
    kept = load()
    search = null
    tell()
  })

  return {
    current: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    refresh,
    another,
    back,
    oneMore,
    open,
    archive,
    undoArchive,
    turnOn,
    turnOff,
  }
}

function problemOf(error: unknown): ReaderProblem {
  return error instanceof ReaderError ? error.problem : 'other'
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function load(): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null
    return kept?.token ? { ...blank(), ...kept } : null
  } catch {
    return null
  }
}

function save(kept: Kept | null) {
  try {
    if (kept) localStorage.setItem(KEY, JSON.stringify(kept))
    else localStorage.removeItem(KEY)
  } catch {
    // A full or blocked store only means asking Reader again next time
  }
}
