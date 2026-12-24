import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeReader, makeDocument } from './fakeReader'
import { archiveArticle, findArticle, listArticles, readerLink, ReaderError } from './reader'
import type { FakeDocument } from './fakeReader'

function reading(...documents: (Partial<FakeDocument> & { id: string })[]) {
  const reader = new FakeReader(documents.map((d) => makeDocument({ location: 'shortlist', ...d })))
  vi.stubGlobal('fetch', reader.fetch)
  return reader
}

const list = async () => (await listArticles('good', { location: 'shortlist' })).articles

afterEach(() => vi.unstubAllGlobals())

describe('listArticles', () => {
  it('gives the minutes Reader does: 265 words each, rounded up', async () => {
    reading({ id: 'a', word_count: 2650 }, { id: 'b', word_count: 2651 })
    expect((await list()).map((a) => a.minutes)).toEqual([10, 11])
  })

  it('leaves out books, videos, PDFs, scraps, work and anything finished', async () => {
    reading(
      { id: 'article' },
      { id: 'email', category: 'email' },
      { id: 'feed', category: 'rss' },
      { id: 'book', category: 'epub' },
      { id: 'pdf', category: 'pdf' },
      { id: 'video', category: 'video', word_count: null },
      { id: 'login page', word_count: 199 },
      { id: 'unread by Reader', word_count: null },
      { id: 'work', tags: { work: { name: 'work' } } },
      { id: 'finished', reading_progress: 0.9 }
    )
    expect((await list()).map((a) => a.id)).toEqual(['article', 'email', 'feed'])
  })

  it.each([
    ['Plain title', 'Example', 'Plain title'],
    ['Broken\n  over lines ', 'Example', 'Broken over lines'],
    ['A piece | Example', 'Example', 'A piece'],
    ['A piece - EXAMPLE', 'Example', 'A piece'],
    ['A piece – by someone', 'Example', 'A piece – by someone'],
    ['Example', 'Example', 'Example'],
    ['https://www.example.com/why-ducks-swim-290089?utm=x', 'Example', 'Why ducks swim'],
    ['https://www.example.com/', 'Example', 'example.com'],
    ['', 'Example', 'Untitled'],
    [null, null, 'Untitled'],
  ])('tidies %j', async (title, site_name, tidied) => {
    reading({ id: 'a', title, site_name })
    expect((await list())[0].title).toBe(tidied)
  })

  it("falls back on the address when Reader doesn't know the site", async () => {
    reading({ id: 'a', site_name: null }, { id: 'b', site_name: null, source_url: null })
    expect((await list()).map((a) => a.site)).toEqual(['example.com', ''])
  })

  it.each([
    [401, 'token'],
    [403, 'token'],
    [429, 'busy'],
    [500, 'other'],
    ['offline' as const, 'offline'],
  ])('says what went wrong: %s', async (fault, problem) => {
    reading().fault = fault
    const error = await list().catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ReaderError)
    expect((error as ReaderError).problem).toBe(problem)
  })
})

describe('one article', () => {
  it('finds where it has got to', async () => {
    reading({ id: 'a', reading_progress: 0.4 }, { id: 'b', location: 'archive', reading_progress: null })
    expect(await findArticle('good', 'a')).toEqual({ finished: false, waiting: true })
    expect(await findArticle('good', 'b')).toEqual({ finished: true, waiting: false })
    expect(await findArticle('good', 'gone')).toBeNull()
  })

  it('archives it', async () => {
    const reader = reading({ id: 'a' })
    await archiveArticle('good', 'a')
    expect(reader.find('a').location).toBe('archive')
    await expect(archiveArticle('good', 'gone')).resolves.toBeUndefined()
    await expect(archiveArticle('bad', 'a')).rejects.toThrow(ReaderError)
  })

  it('links to it in Reader', () => {
    expect(readerLink('01abc')).toBe('https://read.readwise.io/read/01abc')
  })
})
