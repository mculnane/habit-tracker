import { differenceInCalendarDays, format, isSameYear, parseISO } from 'date-fns'
import type { Article } from './reader'

/**
 * Which one thing to put up each night.
 *
 * The rule comes from three months of real use of Reader. In the month after
 * something is saved, it gets read whatever its length. After that, short ones
 * are about ten times as likely to be picked up as longer ones.
 */

const NEW_DAYS = 31
const SHORT_MINUTES = 10
const LONGEST_MINUTES = 25

/** How many nights before something passed over can come round again. */
export const REST_NIGHTS = 60

/** The last night each article was on the card, as yyyy-MM-dd. */
export type Shown = Record<string, string>

const isShort = (a: Article) => a.minutes <= SHORT_MINUTES

const isNew = (a: Article, now: Date) => differenceInCalendarDays(now, parseISO(a.movedAt)) <= NEW_DAYS

/** Whether the card could ever show this, now or once it's older. Nothing else is worth keeping. */
export function isCandidate(a: Article, now: Date): boolean {
  return isShort(a) || (a.minutes <= LONGEST_MINUTES && isNew(a, now))
}

export function isRested(id: string, shown: Shown, now: Date): boolean {
  return !(id in shown) || differenceInCalendarDays(now, parseISO(shown[id])) >= REST_NIGHTS
}

/**
 * The night's own card: something new, short ones first, then whatever is in
 * the Shortlist, then the newest. An older one when there's nothing new left.
 */
export function pickNew(articles: Article[], shown: Shown, now: Date, random: () => number): Article | null {
  const fresh = articles.filter((a) => isNew(a, now) && a.minutes <= LONGEST_MINUTES && isRested(a.id, shown, now))
  fresh.sort(
    (a, b) =>
      Number(isShort(b)) - Number(isShort(a)) ||
      Number(b.shortlisted) - Number(a.shortlisted) ||
      parseISO(b.movedAt).getTime() - parseISO(a.movedAt).getTime()
  )
  return fresh[0] ?? pickOld(articles, shown, now, random)
}

/** For "Another": a short one from further back, by luck. Anything in the Shortlist goes first. */
export function pickOld(articles: Article[], shown: Shown, now: Date, random: () => number): Article | null {
  const old = articles.filter((a) => !isNew(a, now) && isShort(a) && isRested(a.id, shown, now))
  const shortlisted = old.filter((a) => a.shortlisted)
  const from = shortlisted.length > 0 ? shortlisted : old
  return from[Math.floor(random() * from.length)] ?? null
}

/** "today", "on Tuesday", "on 3 December", "in March 2024": to follow "saved". */
export function savedWhen(savedAt: string, now: Date): string {
  const saved = parseISO(savedAt)
  const days = differenceInCalendarDays(now, saved)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `on ${format(saved, 'EEEE')}`
  if (days <= NEW_DAYS) return `on ${format(saved, 'd MMMM')}`
  return `in ${format(saved, isSameYear(saved, now) ? 'MMMM' : 'MMMM yyyy')}`
}
