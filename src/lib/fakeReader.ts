/** A stand-in for Reader's API, for tests. It answers the calls in reader.ts from a list held in memory. */

export interface FakeDocument {
  id: string
  title: string | null
  site_name: string | null
  source_url: string | null
  category: string
  location: string
  tags: Record<string, unknown>
  word_count: number | null
  reading_progress: number | null
  saved_at: string
  last_moved_at: string | null
  updated_at: string
}

export function makeDocument(overrides: Partial<FakeDocument> & { id: string }): FakeDocument {
  const saved = overrides.saved_at ?? '2024-01-01T09:00:00Z'
  return {
    title: `About ${overrides.id}`,
    site_name: 'Example',
    source_url: 'https://www.example.com/piece',
    category: 'article',
    location: 'later',
    tags: {},
    word_count: 1000,
    reading_progress: 0,
    saved_at: saved,
    last_moved_at: saved,
    updated_at: saved,
    ...overrides,
  }
}

export class FakeReader {
  token = 'good'
  pageSize = 100
  documents: FakeDocument[]
  /** What was asked for, such as "GET shortlist" or "PATCH a archive". */
  calls: string[] = []
  /** Answers this way until it's cleared: a status, or no connection at all. */
  fault: number | 'offline' | null = null

  constructor(documents: FakeDocument[] = []) {
    this.documents = documents
  }

  find(id: string): FakeDocument {
    const found = this.documents.find((d) => d.id === id)
    if (!found) throw new Error(`No document ${id}`)
    return found
  }

  fetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(input)
    const query = url.searchParams
    const body = init.body ? (JSON.parse(init.body as string) as { location: string }) : null
    const updating = url.pathname.match(/^\/api\/v3\/update\/([^/]+)\/$/)?.[1]
    this.calls.push(
      updating
        ? `${init.method} ${updating} ${body?.location}`
        : `GET ${query.get('id') ?? query.get('location')}${query.has('pageCursor') ? ` from ${query.get('pageCursor')}` : ''}`
    )

    if (this.fault === 'offline') throw new TypeError('Failed to fetch')
    if (this.fault) return Response.json({}, { status: this.fault })
    if (new Headers(init.headers).get('Authorization') !== `Token ${this.token}`) return Response.json({}, { status: 401 })

    if (updating) {
      const found = this.documents.find((d) => d.id === updating)
      if (!found || !body) return Response.json({}, { status: 404 })
      found.location = body.location
      return Response.json({ id: found.id })
    }

    const matching = this.documents.filter(
      (d) =>
        (!query.has('id') || d.id === query.get('id')) &&
        (!query.has('location') || d.location === query.get('location')) &&
        (!query.has('category') || d.category === query.get('category')) &&
        (!query.has('updatedAfter') || Date.parse(d.updated_at) > Date.parse(query.get('updatedAfter')!))
    )
    const start = Number(query.get('pageCursor') ?? 0)
    const end = start + this.pageSize
    return Response.json({
      count: matching.length,
      nextPageCursor: end < matching.length ? String(end) : null,
      results: matching.slice(start, end),
    })
  }
}
