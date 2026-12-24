import { Link } from 'react-router-dom'
import { tonight, useTonight, useTonightRefresh } from '../hooks/useTonight'
import { readerLink } from '../lib/reader'
import { savedWhen } from '../lib/tonight'

const quietButton =
  'rounded-xl px-3 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-700/60 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60'

/** One thing to read tonight, from Reader. Shows nothing until it's turned on in Manage. */
export function TonightCard() {
  const { on, card, opened, done, canGoBack, looking, problem } = useTonight()
  useTonightRefresh()

  if (!on) return null
  const refused = problem === 'token'

  return (
    <section
      aria-label="Tonight's read"
      aria-busy={looking}
      className={`rounded-2xl bg-indigo-500/10 px-4 py-4 ring-1 ring-indigo-400/20 transition-opacity ${card && looking ? 'opacity-50' : ''}`}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
          {done && !refused ? 'Read tonight' : 'Tonight'}
        </h2>
        {card && !refused && (
          // Up here so they stay put from one card to the next, however long the title
          <div className="-my-2.5 -mr-3 flex">
            {canGoBack && !done && (
              <button onClick={() => tonight.back()} className={quietButton}>
                Back
              </button>
            )}
            <button onClick={() => (done ? tonight.oneMore() : tonight.another())} className={quietButton}>
              {done ? 'One more' : 'Another'}
            </button>
          </div>
        )}
      </div>

      {refused ? (
        <p className="mt-2 text-sm text-slate-300">
          Reader won&rsquo;t accept your token any more.{' '}
          <Link to="/manage" className="font-medium text-indigo-400 hover:text-indigo-300">
            Put in a new one
          </Link>
        </p>
      ) : card ? (
        <>
          <p className="mt-2 line-clamp-3 text-lg font-semibold leading-snug text-slate-100">{card.title}</p>
          <p className="mt-1 text-sm text-slate-400">
            {card.minutes} min · {card.site && `${card.site} · `}saved {savedWhen(card.savedAt, new Date())}
          </p>
          {!done && (
            <div className="mt-3 flex items-center gap-2">
              <a
                href={readerLink(card.id)}
                target="_blank"
                rel="noopener"
                onClick={() => tonight.open()}
                className="rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-indigo-900/40 transition-colors hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900"
              >
                {opened ? 'Carry on' : 'Read it'}
              </a>
              <button onClick={() => tonight.archive()} className={quietButton}>
                Archive
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="mt-2 text-sm text-slate-400">
          {looking
            ? 'Finding something to read…'
            : problem
              ? 'Reader isn’t answering. It’ll try again when you come back.'
              : 'Nothing to read. Save something in Reader and it’ll turn up here.'}
        </p>
      )}
    </section>
  )
}
