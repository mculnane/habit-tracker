import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeReader, makeDocument } from './fakeReader'
import { createTonight } from './tonightStore'
import type { FakeDocument } from './fakeReader'

const YESTERDAY = '2026-06-19T09:00:00Z'
const YEARS_AGO = '2023-02-01T09:00:00Z'

let reader: FakeReader
let store: Map<string, string>

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-06-20T20:00:00+01:00') })
  vi.spyOn(Math, 'random').mockReturnValue(0)
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  })
})

afterEach(async () => {
  // Or what's still under way would carry on into the next test, asking the real Reader
  await settle()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const shortlisted = (id: string, more: Partial<FakeDocument> = {}) =>
  makeDocument({ id, location: 'shortlist', saved_at: YESTERDAY, ...more })
const old = (id: string, more: Partial<FakeDocument> = {}) => makeDocument({ id, saved_at: YEARS_AGO, ...more })

/**
 * Lets whatever is under way finish. How many steps that takes differs between
 * versions of Node, so a test that doesn't wait can pass on this one and fail on GitHub's.
 */
const settle = () => vi.advanceTimersByTimeAsync(1_000)

/** Turned on, with the whole of Later read. */
async function turnedOn(...documents: FakeDocument[]) {
  reader = new FakeReader(documents)
  vi.stubGlobal('fetch', reader.fetch)
  const tonight = createTonight()
  expect(await tonight.turnOn('good')).toBeNull()
  await vi.advanceTimersByTimeAsync(60_000)
  reader.calls = []
  return tonight
}

/** Coming back to the app, and all that sets off. */
async function comeBack(tonight: ReturnType<typeof createTonight>) {
  await tonight.refresh()
  await settle()
}

const nextDay = async (days = 1) => {
  vi.setSystemTime(new Date(Date.now() + days * 86_400_000))
}

describe('turning it on', () => {
  it('keeps nothing if Readwise refuses the token', async () => {
    reader = new FakeReader()
    vi.stubGlobal('fetch', reader.fetch)
    const tonight = createTonight()
    expect(await tonight.turnOn('bad')).toBe('token')
    expect(tonight.current().on).toBe(false)
    expect(store.size).toBe(0)
  })

  it('puts up something from the Shortlist before Later has been read', async () => {
    reader = new FakeReader([...Array.from({ length: 250 }, (_, i) => old(`old${i}`)), shortlisted('a')])
    vi.stubGlobal('fetch', reader.fetch)
    const tonight = createTonight()
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(0)
    expect(tonight.current()).toMatchObject({ on: true, looking: false, card: { id: 'a' } })
    expect(tonight.current().firstRead).toBe(true)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(tonight.current()).toMatchObject({ choices: 251, firstRead: false })
    expect(reader.calls.filter((c) => c.startsWith('GET later'))).toEqual(['GET later', 'GET later from 100', 'GET later from 200'])
  })

  it('waits for Later when the Shortlist is empty, rather than saying there is nothing', async () => {
    reader = new FakeReader([old('a')])
    vi.stubGlobal('fetch', reader.fetch)
    const tonight = createTonight()
    const said: string[] = []
    tonight.subscribe(() => {
      const { card, looking } = tonight.current()
      said.push(card?.id ?? (looking ? 'looking' : 'nothing'))
    })
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(new Set(said)).toEqual(new Set(['looking', 'a']))
  })

  it('says so when there is nothing at all', async () => {
    const tonight = await turnedOn()
    expect(tonight.current()).toMatchObject({ card: null, looking: false, problem: null })
  })
})

/** Makes every call to Reader take this long. */
function slowly(ms: number) {
  vi.stubGlobal('fetch', async (...args: Parameters<FakeReader['fetch']>) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
    return reader.fetch(...args)
  })
}

describe('night by night', () => {
  it('shows the same card all day and a different one tomorrow', async () => {
    const tonight = await turnedOn(shortlisted('a'), shortlisted('b', { saved_at: '2026-06-18T09:00:00Z' }))
    await comeBack(tonight)
    expect(tonight.current().card?.id).toBe('a')
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current().card?.id).toBe('b')
  })

  it("never shows yesterday's card, even while it looks for tonight's", async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await nextDay()
    const reopened = createTonight()
    expect(reopened.current()).toMatchObject({ card: null, looking: true })

    // Nor when the app was left open overnight
    const said = new Set<string>()
    tonight.subscribe(() => said.add(tonight.current().card?.id ?? 'looking'))
    await comeBack(tonight)
    expect(said).toEqual(new Set(['looking', 'b']))
  })

  it('remembers the card between visits without asking Reader', async () => {
    await turnedOn(shortlisted('a'))
    reader.fault = 'offline'
    expect(createTonight().current()).toMatchObject({ on: true, card: { id: 'a' } })
  })

  it('still finds a new card with no connection', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await nextDay()
    reader.fault = 'offline'
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, problem: 'offline' })
  })

  it('passes over what has been archived or deleted since the list was read', async () => {
    const tonight = await turnedOn(old('a'), old('b'), old('c'), old('d'))
    expect(tonight.current().card?.id).toBe('a')
    reader.find('b').location = 'archive'
    reader.documents = reader.documents.filter((d) => d.id !== 'c')
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'd' }, choices: 2 })
  })

  it('asks only for what has changed in Later, twice a day at most', async () => {
    const tonight = await turnedOn(old('a'))
    await comeBack(tonight)
    expect(reader.calls).toEqual(['GET shortlist', 'GET a'])

    await nextDay()
    reader.documents.push(old('b', { updated_at: new Date().toISOString() }))
    const asked = vi.spyOn(reader, 'fetch')
    vi.stubGlobal('fetch', reader.fetch)
    await comeBack(tonight)
    expect(asked.mock.calls.some(([url]) => url.includes('location=later') && url.includes('updatedAfter=2026-06-20'))).toBe(true)
    expect(tonight.current().choices).toBe(2)
  })
})

describe('reading it', () => {
  it.each([
    ['archived', { location: 'archive' }],
    ['read to the end', { reading_progress: 0.93 }],
  ])('is done once it has been %s in Reader', async (_, change) => {
    const tonight = await turnedOn(shortlisted('a'), shortlisted('b', { saved_at: '2026-06-18T09:00:00Z' }))
    tonight.open()
    expect(tonight.current()).toMatchObject({ opened: true, done: false })
    await comeBack(tonight)
    expect(tonight.current().done).toBe(false)

    Object.assign(reader.find('a'), change)
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, done: true })

    await tonight.oneMore()
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, opened: false, done: false })
  })

  it('can come back the next night if it was opened but not finished', async () => {
    const tonight = await turnedOn(shortlisted('a'), shortlisted('b', { saved_at: '2026-06-18T09:00:00Z' }))
    tonight.open()
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, opened: false })
    // Left unopened this time, so it rests like any other
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current().card?.id).toBe('b')
  })

  it("doesn't come back if it was finished in Reader after the app was closed", async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    tonight.open()
    reader.find('a').location = 'archive'
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, done: false })
  })

  it("doesn't come back if it was read to the end but never archived", async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'), old('c'))
    tonight.open()
    reader.find('a').reading_progress = 0.95
    reader.find('b').reading_progress = 0.95
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'c' }, done: false })
  })

  it('leaves out something tagged as work since the list was read', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'), old('c'))
    reader.find('b').tags = { work: { name: 'work' } }
    await tonight.another()
    expect(tonight.current().card?.id).toBe('c')
  })

  it('finds another if the card is deleted in Reader', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    reader.documents.shift()
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, done: false })
  })
})

describe('another', () => {
  it('swaps it for a short one from further back, and goes back again', async () => {
    const tonight = await turnedOn(shortlisted('a', { word_count: 5000 }), shortlisted('b'), old('c'), old('d'))
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, canGoBack: false })
    await tonight.another()
    expect(tonight.current()).toMatchObject({ card: { id: 'c' }, canGoBack: true })
    await tonight.another()
    expect(tonight.current().card?.id).toBe('d')

    await tonight.back()
    expect(tonight.current().card?.id).toBe('c')
    await tonight.back()
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, canGoBack: false })
  })

  it('works during a check, whose answer is then about the wrong card', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    reader.find('a').location = 'archive'
    const checking = tonight.refresh()
    await tonight.another()
    await checking
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, done: false })
  })

  it('takes one press at a time', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'), old('c'))
    const pressed = tonight.another()
    expect(tonight.current().looking).toBe(true)
    await Promise.all([pressed, tonight.another(), tonight.archive(), tonight.back()])
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, looking: false, justArchived: null })
  })

  it('leaves the card alone when there is no other', async () => {
    const tonight = await turnedOn(shortlisted('a'))
    await tonight.another()
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, canGoBack: false })
  })

  it('leaves what was passed over for another time', async () => {
    const tonight = await turnedOn(old('a'), old('b'))
    await tonight.another()
    await nextDay()
    await comeBack(tonight)
    expect(tonight.current().card).toBeNull()
    await nextDay(59)
    await comeBack(tonight)
    expect(tonight.current().card?.id).toBe('a')
  })
})

describe('archiving', () => {
  it('moves on at once, and tells Reader when it can no longer be undone', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, justArchived: { id: 'a' } })
    await vi.advanceTimersByTimeAsync(4_900)
    expect(reader.find('a').location).toBe('shortlist')
    await vi.advanceTimersByTimeAsync(200)
    expect(reader.find('a').location).toBe('archive')
    expect(tonight.current().justArchived).toBeNull()
  })

  it('puts everything back on Undo, and Reader never hears of it', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    await tonight.undoArchive()
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, justArchived: null })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reader.calls.filter((c) => c.startsWith('PATCH'))).toEqual([])
    // The one that briefly took its place can still come up
    await tonight.another()
    expect(tonight.current().card?.id).toBe('b')
  })

  it('can be undone while the next one is still being found', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    const archiving = tonight.archive()
    tonight.undoArchive()
    await archiving
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, looking: false, justArchived: null })
  })

  it('sends the first of two at once, and lets the second be undone', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'), old('c'))
    await tonight.archive()
    await vi.advanceTimersByTimeAsync(4_000)
    await tonight.archive()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(reader.find('a').location).toBe('archive')
    expect(tonight.current().justArchived?.id).toBe('b')
    tonight.undoArchive()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reader.find('b').location).toBe('later')
    expect(tonight.current().card?.id).toBe('b')
  })

  it('can be undone while an earlier one is being sent', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'), old('c'))
    await tonight.archive()
    await vi.advanceTimersByTimeAsync(4_000)
    await tonight.archive()
    slowly(1_000)
    await vi.advanceTimersByTimeAsync(1_500)
    tonight.undoArchive()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(reader.find('a').location).toBe('archive')
    expect(reader.find('b').location).toBe('later')
  })

  it('gives the full time to undo it a second time', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    await vi.advanceTimersByTimeAsync(2_000)
    tonight.undoArchive()
    await tonight.archive()
    await vi.advanceTimersByTimeAsync(4_900)
    expect(tonight.current().justArchived?.id).toBe('a')
    expect(reader.find('a').location).toBe('shortlist')
  })

  it('can still be undone after a change in another tab', async () => {
    let otherTab: (event: { key: string }) => void = () => {}
    vi.stubGlobal('addEventListener', (_: string, listener: typeof otherTab) => (otherTab = listener))
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    otherTab({ key: 'tonight' })
    await tonight.undoArchive()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(tonight.current().card?.id).toBe('a')
    expect(reader.find('a').location).toBe('shortlist')
  })

  it('can be undone after a change in another tab, while an earlier one is being sent', async () => {
    let otherTab: (event: { key: string }) => void = () => {}
    vi.stubGlobal('addEventListener', (_: string, listener: typeof otherTab) => (otherTab = listener))
    const tonight = await turnedOn(shortlisted('a'), old('b'), old('c'))
    await tonight.archive()
    await vi.advanceTimersByTimeAsync(4_000)
    await tonight.archive()
    slowly(1_000)
    await vi.advanceTimersByTimeAsync(1_500)
    otherTab({ key: 'tonight' })
    tonight.undoArchive()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(reader.find('a').location).toBe('archive')
    expect(reader.find('b').location).toBe('later')
  })

  it('can be undone when it was pressed twice', async () => {
    let otherTab: (event: { key: string }) => void = () => {}
    vi.stubGlobal('addEventListener', (_: string, listener: typeof otherTab) => (otherTab = listener))
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    slowly(1_000)
    void tonight.archive()
    // Calls off the search for the next card, so the first stays up
    otherTab({ key: 'tonight' })
    void tonight.archive()
    tonight.undoArchive()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, justArchived: null })
    expect(reader.find('a').location).toBe('shortlist')
  })

  it('counts as finishing it if it had been opened', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    tonight.open()
    await tonight.archive()
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, done: true })
    await tonight.undoArchive()
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, opened: true, done: false })
  })

  it('is sent next time if the app was closed first', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    vi.clearAllTimers()
    await nextDay()
    await comeBack(createTonight())
    expect(reader.find('a').location).toBe('archive')
  })

  it.each(['offline' as const, 429, 500])('is kept until Reader takes it: %s', async (fault) => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    reader.fault = fault
    await vi.advanceTimersByTimeAsync(6_000)
    reader.fault = null
    await comeBack(tonight)
    expect(reader.find('a').location).toBe('archive')
  })

  it("isn't held up by one Reader no longer has", async () => {
    const tonight = await turnedOn(shortlisted('a'), shortlisted('b'), old('c'))
    await tonight.archive()
    reader.documents = reader.documents.filter((d) => d.id !== 'a')
    await vi.advanceTimersByTimeAsync(6_000)
    reader.calls = []
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'b' }, problem: null })
    expect(reader.calls).toEqual(['GET shortlist', 'GET b'])
  })
})

describe('when things go wrong', () => {
  it('asks for a new token, and keeps its place once it has one', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    reader.token = 'newer'
    await comeBack(tonight)
    expect(tonight.current().problem).toBe('token')
    expect(await tonight.turnOn('newer')).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    expect(tonight.current()).toMatchObject({ problem: null, card: { id: 'a' }, choices: 2 })
  })

  it('waits a minute when Reader is busy, then carries on reading Later from the same page', async () => {
    reader = new FakeReader([...Array.from({ length: 150 }, (_, i) => old(`old${i}`)), shortlisted('a')])
    vi.stubGlobal('fetch', reader.fetch)
    const tonight = createTonight()
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(1_000)
    reader.fault = 429
    await vi.advanceTimersByTimeAsync(10_000)
    reader.fault = null
    reader.calls = []
    await vi.advanceTimersByTimeAsync(60_000)
    expect(reader.calls).toEqual(['GET later from 100'])
    expect(tonight.current()).toMatchObject({ choices: 151, firstRead: false })
  })

  it('starts Later again if Reader will not carry on from where it was', async () => {
    reader = new FakeReader([...Array.from({ length: 150 }, (_, i) => old(`old${i}`)), shortlisted('a')])
    vi.stubGlobal('fetch', reader.fetch)
    const tonight = createTonight()
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(1_000)
    reader.fault = 400
    await vi.advanceTimersByTimeAsync(10_000)
    reader.fault = null
    reader.calls = []
    await comeBack(tonight)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reader.calls.filter((c) => c.startsWith('GET later'))).toEqual(['GET later', 'GET later from 100'])
    expect(tonight.current().choices).toBe(151)
  })

  it.each([429, 500, 'offline' as const])("doesn't say there is nothing when Later can't be read: %s", async (fault) => {
    reader = new FakeReader([old('a')])
    vi.stubGlobal('fetch', async (...args: Parameters<FakeReader['fetch']>) => {
      reader.fault = args[0].includes('location=later') ? fault : null
      return reader.fetch(...args)
    })
    const tonight = createTonight()
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(tonight.current().card).toBeNull()
    expect(tonight.current().problem).not.toBeNull()
    reader.fault = null
    vi.stubGlobal('fetch', reader.fetch)
    await comeBack(tonight)
    expect(tonight.current()).toMatchObject({ card: { id: 'a' }, problem: null })
  })

  it('finds something just saved to Later when there was nothing left', async () => {
    const tonight = await turnedOn()
    await vi.advanceTimersByTimeAsync(60_000)
    reader.documents.push(old('a', { updated_at: new Date().toISOString() }))
    await comeBack(tonight)
    expect(tonight.current().card?.id).toBe('a')
  })

  it('starts afresh if what was kept is unreadable', () => {
    store.set('tonight', '{oops')
    expect(createTonight().current().on).toBe(false)
  })
})

describe('turning it off', () => {
  it('forgets everything, even with a check under way', async () => {
    const tonight = await turnedOn(shortlisted('a'), old('b'))
    await tonight.archive()
    const checking = tonight.refresh()
    tonight.turnOff()
    await checking
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tonight.current()).toMatchObject({ on: false, card: null, justArchived: null })
    expect(store.size).toBe(0)
    // Bar the last thing it was asked to do
    expect(reader.find('a').location).toBe('archive')
  })

  it("doesn't save a token that was still being checked", async () => {
    reader = new FakeReader([shortlisted('a')])
    slowly(3_000)
    const tonight = createTonight()
    const turningOn = tonight.turnOn('good')
    tonight.turnOff()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await turningOn).toBeNull()
    expect(tonight.current().on).toBe(false)
    expect(store.size).toBe(0)
  })

  it('stops reading Later, and starts it again from the top if turned back on', async () => {
    reader = new FakeReader(Array.from({ length: 250 }, (_, i) => old(`old${i}`)))
    vi.stubGlobal('fetch', reader.fetch)
    const tonight = createTonight()
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(1_000)
    tonight.turnOff()
    reader.calls = []
    await vi.advanceTimersByTimeAsync(1_000)
    expect(reader.calls).toEqual([])
    await tonight.turnOn('good')
    await vi.advanceTimersByTimeAsync(20_000)
    expect(reader.calls.filter((c) => c.startsWith('GET later'))).toEqual(['GET later', 'GET later from 100', 'GET later from 200'])
    expect(tonight.current()).toMatchObject({ choices: 250, firstRead: false })
  })
})
