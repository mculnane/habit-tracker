/** Readwise Reader's public API, called straight from the browser. https://readwise.io/reader_api */

const API = 'https://readwise.io/api/v3'

/** Reader's own reading speed, so its app and this one show the same minutes. */
const WORDS_A_MINUTE = 265

export interface Article {
  id: string
  title: string
  site: string
  minutes: number
  shortlisted: boolean
  /** ISO timestamps: when it was first saved, and when it last changed place. */
  savedAt: string
  movedAt: string
}

/** Where an article has got to, which only Reader knows. */
export interface Whereabouts {
  /** Archived, or read to the end. */
  finished: boolean
  /** Still something to put up: not finished, and not tagged as work since. */
  waiting: boolean
}

export interface Page {
  articles: Article[]
  /** Pass back as `cursor` for the next page. Null on the last one. */
  next: string | null
}

export type ReaderProblem = 'token' | 'busy' | 'offline' | 'other'

export class ReaderError extends Error {
  problem: ReaderProblem

  constructor(problem: ReaderProblem) {
    super(`Reader: ${problem}`)
    this.problem = problem
  }
}

interface ReaderDocument {
  id: string
  title: string | null
  site_name: string | null
  source_url: string | null
  category: string
  location: string
  tags: Record<string, unknown> | null
  word_count: number | null
  reading_progress: number | null
  saved_at: string
  last_moved_at: string | null
}

interface ReaderList {
  nextPageCursor: string | null
  results: ReaderDocument[]
}

/** Things to read in a sitting: not books, PDFs or videos. */
const READABLE = ['article', 'email', 'rss']

/** Fewer words than this and Reader saved a login page or a video's blurb. */
const FEWEST_WORDS = 200

/** Scrolled this far, an article counts as read even if it hasn't been archived. */
const READ_TO = 0.9

async function call(token: string, path: string, init: RequestInit = {}): Promise<Response> {
  let response: Response
  try {
    response = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Token ${token}`, 'Content-Type': 'application/json' },
    })
  } catch {
    throw new ReaderError('offline')
  }
  if (response.status === 401 || response.status === 403) throw new ReaderError('token')
  if (response.status === 429) throw new ReaderError('busy')
  return response
}

async function list(token: string, query: Record<string, string>): Promise<ReaderList> {
  const response = await call(token, `/list/?${new URLSearchParams(query)}`)
  if (!response.ok) throw new ReaderError('other')
  return response.json()
}

export async function listArticles(
  token: string,
  query: { location: 'shortlist' | 'later'; category?: 'article'; updatedAfter?: string; pageCursor?: string }
): Promise<Page> {
  const { results, nextPageCursor } = await list(token, query)
  return { articles: results.filter(isWaiting).map(toArticle), next: nextPageCursor }
}

/** Null if it has been deleted. */
export async function findArticle(token: string, id: string): Promise<Whereabouts | null> {
  const { results } = await list(token, { id })
  const found = results.find((d) => d.id === id)
  return found ? { finished: isFinished(found), waiting: isWaiting(found) } : null
}

export async function archiveArticle(token: string, id: string): Promise<void> {
  const response = await call(token, `/update/${encodeURIComponent(id)}/`, {
    method: 'PATCH',
    body: JSON.stringify({ location: 'archive' }),
  })
  // Deleted in the meantime is as good as archived
  if (!response.ok && response.status !== 404) throw new ReaderError('other')
}

export function readerLink(id: string): string {
  return `https://read.readwise.io/read/${encodeURIComponent(id)}`
}

function isFinished(d: ReaderDocument): boolean {
  return d.location === 'archive' || (d.reading_progress ?? 0) >= READ_TO
}

function isWaiting(d: ReaderDocument): boolean {
  if (isFinished(d)) return false
  // Evenings are for anything but work
  return READABLE.includes(d.category) && (d.word_count ?? 0) >= FEWEST_WORDS && !('work' in (d.tags ?? {}))
}

function toArticle(d: ReaderDocument): Article {
  const site = tidy(d.site_name) || hostOf(d.source_url)
  return {
    id: d.id,
    title: titleOf(d, site),
    site,
    minutes: Math.ceil((d.word_count ?? 0) / WORDS_A_MINUTE),
    shortlisted: d.location === 'shortlist',
    savedAt: d.saved_at,
    movedAt: d.last_moved_at ?? d.saved_at,
  }
}

function titleOf(d: ReaderDocument, site: string): string {
  const title = tidy(d.title)
  // Some arrive with their address as a title: read the words out of it
  if (/^https?:\/\//.test(title)) return titleFromAddress(title)
  // Others with the site's name on the end, which the card already shows
  const end = title.slice(-site.length - 3)
  const repeatsSite = site !== '' && /^ [|–—-] /.test(end) && end.slice(3).toLowerCase() === site.toLowerCase()
  return (repeatsSite ? title.slice(0, -end.length).trim() : title) || 'Untitled'
}

function titleFromAddress(address: string): string {
  const slug = address.split(/[?#]/)[0].split('/').filter(Boolean).pop() ?? ''
  const words = slug.replace(/\.\w+$/, '').replace(/-\d+$/, '').replace(/[-_]+/g, ' ').trim()
  return words.includes(' ') ? words[0].toUpperCase() + words.slice(1) : hostOf(address)
}

function hostOf(address: string | null): string {
  try {
    return new URL(address ?? '').hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function tidy(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim()
}
