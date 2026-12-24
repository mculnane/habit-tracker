import { useEffect, useSyncExternalStore } from 'react'
import { createTonight } from '../lib/tonightStore'

/** One for the whole app, so reading Later carries on between screens. */
export const tonight = createTonight()

export function useTonight() {
  return useSyncExternalStore(tonight.subscribe, tonight.current)
}

/** Checks with Reader on opening the app, and on coming back to it. */
export function useTonightRefresh() {
  useEffect(() => {
    let again: ReturnType<typeof setTimeout>[] = []

    const look = () => {
      again.forEach(clearTimeout)
      again = []
      if (document.visibilityState !== 'visible') return
      void tonight.refresh()
      // Something archived on the way back can take Reader a few seconds to pass on
      again = [5_000, 20_000].map((ms) =>
        setTimeout(() => {
          const { opened, done } = tonight.current()
          if (opened && !done) void tonight.refresh()
        }, ms)
      )
    }

    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      again.forEach(clearTimeout)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])
}
