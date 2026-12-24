import { describe, expect, it } from 'vitest'
import { isCandidate, pickNew, pickOld, savedWhen } from './tonight'
import { at, makeArticle } from './testFixtures'

const now = at(2026, 6, 20, 20)
const first = () => 0
const ids = (articles: { id: string }[]) => articles.map((a) => a.id)

/** Every card in turn, if each night's is passed over. */
function nights(articles: ReturnType<typeof makeArticle>[], count: number) {
  const shown: Record<string, string> = {}
  return Array.from({ length: count }, () => {
    const pick = pickNew(articles, shown, now, first)
    if (pick) shown[pick.id] = '2026-06-20'
    return pick?.id
  })
}

describe('pickNew', () => {
  it('goes through the new ones: short before long, the Shortlist before Later, then the newest', () => {
    const articles = [
      makeArticle({ id: 'long, Later', minutes: 20, movedAt: '2026-06-19T09:00:00Z' }),
      makeArticle({ id: 'long, Shortlist', minutes: 20, movedAt: '2026-06-01T09:00:00Z', shortlisted: true }),
      makeArticle({ id: 'short, Later, older', minutes: 5, movedAt: '2026-06-02T09:00:00Z' }),
      makeArticle({ id: 'short, Later, newer', minutes: 9, movedAt: '2026-06-18T09:00:00Z' }),
      makeArticle({ id: 'short, Shortlist', minutes: 10, movedAt: '2026-06-01T09:00:00Z', shortlisted: true }),
    ]
    expect(nights(articles, 6)).toEqual([
      'short, Shortlist',
      'short, Later, newer',
      'short, Later, older',
      'long, Shortlist',
      'long, Later',
      undefined,
    ])
  })

  it('counts something as new for a month after it last moved, however long ago it was saved', () => {
    const moved = makeArticle({ id: 'just shortlisted', minutes: 20, savedAt: '2022-01-01T09:00:00Z', movedAt: '2026-06-19T09:00:00Z', shortlisted: true })
    const month = makeArticle({ id: '31 days', minutes: 20, movedAt: '2026-05-20T09:00:00Z' })
    const more = makeArticle({ id: '32 days', minutes: 20, movedAt: '2026-05-19T09:00:00Z' })
    expect(nights([more, month, moved], 3)).toEqual(['just shortlisted', '31 days', undefined])
  })

  it('never puts up anything over 25 minutes', () => {
    expect(pickNew([makeArticle({ minutes: 26, movedAt: '2026-06-19T09:00:00Z', shortlisted: true })], {}, now, first)).toBeNull()
  })

  it('turns to the old ones when there is nothing new', () => {
    const old = makeArticle({ id: 'old', minutes: 6, movedAt: '2023-03-01T09:00:00Z' })
    expect(pickNew([old], {}, now, first)?.id).toBe('old')
  })
})

describe('pickOld', () => {
  const old = [
    makeArticle({ id: 'a', minutes: 4, movedAt: '2023-03-01T09:00:00Z' }),
    makeArticle({ id: 'b', minutes: 10, movedAt: '2024-03-01T09:00:00Z' }),
    makeArticle({ id: 'long', minutes: 11, movedAt: '2024-03-01T09:00:00Z' }),
    makeArticle({ id: 'new', minutes: 4, movedAt: '2026-06-19T09:00:00Z' }),
  ]

  it('draws from every short one over a month old, and nothing else', () => {
    const drawn = new Set(ids([0, 0.49, 0.5, 0.999].map((luck) => pickOld(old, {}, now, () => luck)!)))
    expect([...drawn].sort()).toEqual(['a', 'b'])
  })

  it('puts the Shortlist first', () => {
    const kept = makeArticle({ id: 'kept', minutes: 9, movedAt: '2024-03-01T09:00:00Z', shortlisted: true })
    expect(pickOld([...old, kept], {}, now, () => 0.999)?.id).toBe('kept')
  })

  it('rests something for 60 nights once it has been on the card', () => {
    const only = [old[0]]
    expect(pickOld(only, { a: '2026-04-22' }, now, first)).toBeNull()
    expect(pickOld(only, { a: '2026-04-21' }, now, first)?.id).toBe('a')
  })
})

describe('isCandidate', () => {
  it('keeps what the card could ever show', () => {
    const kept = (minutes: number, movedAt: string) => isCandidate(makeArticle({ minutes, movedAt }), now)
    expect(kept(10, '2020-01-01T09:00:00Z')).toBe(true)
    expect(kept(25, '2026-06-19T09:00:00Z')).toBe(true)
    expect(kept(11, '2020-01-01T09:00:00Z')).toBe(false)
    expect(kept(26, '2026-06-19T09:00:00Z')).toBe(false)
  })
})

describe('savedWhen', () => {
  it.each([
    ['2026-06-20T08:00:00Z', 'today'],
    ['2026-06-19T22:30:00Z', 'yesterday'],
    ['2026-06-16T08:00:00Z', 'on Tuesday'],
    ['2026-06-13T08:00:00Z', 'on 13 June'],
    ['2026-05-20T08:00:00Z', 'on 20 May'],
    ['2026-03-02T08:00:00Z', 'in March'],
    ['2024-03-02T08:00:00Z', 'in March 2024'],
  ])('%s is %s', (savedAt, words) => {
    expect(savedWhen(savedAt, now)).toBe(words)
  })

  it('goes by the day here, not in UTC', () => {
    // 23:30 UTC on the 18th is half past midnight on the 19th in London
    expect(savedWhen('2026-06-18T23:30:00Z', now)).toBe('yesterday')
  })
})
