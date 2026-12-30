// What people are talking about: Hacker News and Lobsters. Posts are never news or things to do.
import { useState } from 'react'
import type { Post, Tool } from './api'
import { Discussions, Out, Sources } from './parts'
import { mineOf, shownPosts } from './noise'
import { Gaps, type Freshness } from './today'
import { cap, clock, count, dayName, list, shortDay } from './words'

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

interface Props extends Freshness {
  posts: Post[] | null
  tools: Map<string, Tool>
  chosen: Map<string, string>
  muted: string[]
  onMute: (id: string, name: string) => void
  onOpen: (key: string) => void
  storyIds: Set<string>
}

export function Community(props: Props) {
  const { posts, tools, chosen, muted, onMute, onOpen, storyIds, status } = props
  const [mine, setMine] = useState(false)
  const [most, setMost] = useState(50)
  const all = shownPosts(posts ?? [], muted, chosen)
  const list_ = mine ? all.posts.filter(p => mineOf(p, chosen).length) : all.posts
  const days: [string, Post[]][] = []
  for (const post of list_.slice(0, most)) {
    const name = cap(dayName(post.posted_at))
    if (days.at(-1)?.[0] !== name) days.push([name, []])
    days.at(-1)![1].push(post)
  }
  const sites = status?.sources.filter(s => s.kind === 'community') ?? []
  const failed = sites.filter(s => s.state !== 'ok')
  const hidden = [
    all.few && `${count(all.few, 'post')} with few points`,
    all.muted && `${count(all.muted, 'post')} from muted websites`,
  ].filter(Boolean).join(' and ')

  return (
    <>
      <div className="head">
        <h1 tabIndex={-1}>Community</h1>
        <p>What people are talking about on Hacker News and Lobsters in the last 14 days. Points are not facts: a post never changes how urgent a story is.</p>
      </div>
      <Gaps {...props} />
      {posts === null && (
        <div className="gaps">
          <p><b>The posts could not be loaded.</b></p>
          <button type="button" onClick={props.retry}>Try again</button>
        </div>
      )}
      {failed.length > 0 && (
        <div className="gaps">
          <p><b>Not every community site was read.</b> {list(failed.map(s => s.name))} {failed.length === 1 ? 'is' : 'are'} missing or old.</p>
        </div>
      )}
      <div className="bar">
        {chosen.size > 0 && (
          <div className="seg">
            <button type="button" aria-pressed={mine} onClick={() => { setMine(!mine); setMost(50) }}>Your tools only</button>
          </div>
        )}
        <p role="status">{count(list_.length, 'post')}</p>
      </div>
      <div className="news-part">
        {days.map(([name, group]) => (
          <section key={name} className="group">
            <h2>{name}</h2>
            <ul className="news posts">
              {group.map(post => {
                const own = mineOf(post, chosen).flatMap(id => tools.get(id)?.name ?? [])
                const article = !post.discussions.some(d => d.url === post.url)
                return (
                  <li key={post.id} className="row" data-key={post.id} data-post>
                    <div className="post">
                      <time dateTime={post.posted_at}>{dayName(post.posted_at) === 'today' ? clock(post.posted_at) : shortDay(post.posted_at)}</time>
                      <span className="do">
                        <span className="link"><Out url={post.url}>{post.headline}</Out></span>
                        <span className="why">
                          {own.length ? `You use ${list(own)}` : post.points === null ? 'On the front page' : count(post.points, 'point')}
                        </span>
                      </span>
                      <span className="src">{article ? host(post.url) : 'Text post'}</span>
                    </div>
                    <div className="under">
                      <Discussions of={post.discussions} />
                      {post.story_id && storyIds.has(post.story_id) && (
                        <button type="button" className="link-btn" onClick={() => onOpen(post.story_id!)}>
                          Story in the news<span className="hidden">: {post.headline}</span>
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {!list_.length && posts !== null && (
          <p className="empty">{mine ? 'No post names one of your tools.' : 'No posts to show.'}</p>
        )}
        {list_.length > most && (
          <button type="button" className="more" onClick={() => setMost(most + 50)}>Show {Math.min(50, list_.length - most)} more</button>
        )}
        {hidden && <p className="note">Hidden: {hidden}. A post with few points shows up when it names one of your tools.</p>}
      </div>
      {status && <Sources sources={sites} muted={muted} onMute={onMute} />}
    </>
  )
}
