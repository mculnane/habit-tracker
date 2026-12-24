import { useState } from 'react'
import { tonight, useTonight } from '../hooks/useTonight'

const problems = {
  token: 'Readwise doesn’t recognise that token.',
  offline: 'Can’t reach Readwise. Check your connection and try again.',
  busy: 'Readwise is busy. Try again in a minute.',
  other: 'Readwise had a problem. Try again in a minute.',
}

/** Turns the reading card on and off, and says what it has to choose from. */
export function TonightSettings() {
  const { on, choices, firstRead, problem } = useTonight()
  const refused = problem === 'token'
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setChecking(true)
    const problem = await tonight.turnOn(token.trim())
    setChecking(false)
    if (problem) setError(problems[problem])
    else setToken('')
  }

  return (
    <section className="space-y-2">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Tonight&rsquo;s read</h2>
      <div className="space-y-4 rounded-2xl bg-slate-800 px-4 py-3 text-sm text-slate-400">
        {on && (
          <div className="flex items-center justify-between gap-3">
            <p>
              {refused
                ? 'Readwise won’t accept your token any more.'
                : firstRead
                  ? `Still reading your list. ${choices} articles to choose from so far.`
                  : `${choices} articles to choose from.`}
            </p>
            <button
              onClick={() => tonight.turnOff()}
              className="shrink-0 rounded-lg px-2 py-1 font-medium text-slate-300 hover:bg-slate-700 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60"
            >
              Turn off
            </button>
          </div>
        )}
        {(!on || refused) && (
          <form onSubmit={handleSubmit} className="flex flex-col gap-3">
            <p>
              Puts one thing from Reader at the top of Do Now each day: something you saved lately, or a short one from
              further back. It needs your{' '}
              <a
                href="https://readwise.io/access_token"
                target="_blank"
                rel="noopener"
                className="font-medium text-indigo-400 hover:text-indigo-300"
              >
                Readwise access token
              </a>
              .
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                autoComplete="off"
                required
                aria-label="Readwise access token"
                placeholder="Paste it here"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-900/60 px-3 py-2 text-base text-slate-100 placeholder-slate-500 outline-none transition-colors focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/40"
              />
              <button
                type="submit"
                disabled={checking || token.trim() === ''}
                className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white transition-colors hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {checking ? 'Checking…' : 'Turn on'}
              </button>
            </div>
            {error && <p className="text-red-400">{error}</p>}
            <p className="text-xs text-slate-500">
              The token opens your whole Readwise account. It stays on this device, and goes when you turn this off or
              sign out here.
            </p>
          </form>
        )}
      </div>
    </section>
  )
}
