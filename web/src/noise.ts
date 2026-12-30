// The rules against noise that need the reader's choice. Nothing of it is sent anywhere.
import type { Post, Story } from './api'
import { count, level } from './words'

export interface Hidden {
  adverts: number
  muted: number
  /** Hidden stories about the reader's tools with something to do, only because of a mute. */
  mine: number
}

/**
 * The stories without adverts and muted websites. Rule 5: a story about one of the reader's
 * tools with a hole that attackers use is always shown, whole.
 */
export function shown(stories: Story[], muted: string[], chosen: Map<string, string>) {
  const off = new Set(muted)
  const out: Story[] = []
  const hidden: Hidden = { adverts: 0, muted: 0, mine: 0 }
  for (const story of stories) {
    const mine = story.tools.some(t => chosen.has(t))
    if (mine && story.cves.some(c => c.exploited === 'yes')) {
      out.push(story)
      continue
    }
    const real = story.items.filter(i => !i.advert)
    const items = real.filter(i => !off.has(i.source_id))
    if (items.length === story.items.length) out.push(story)
    else if (items.length) out.push({ ...story, items })
    else if (!real.length) hidden.adverts++
    else {
      hidden.muted++
      if (mine && level(story) < 4) hidden.mine++
    }
  }
  return { stories: out, hidden }
}

export function hiddenNote({ adverts, muted }: Hidden): string {
  const why = [adverts && count(adverts, 'advert'), muted && `${muted} from muted websites`].filter(Boolean).join(', ')
  return adverts + muted ? `${count(adverts + muted, 'story', 'stories')} hidden: ${why}.` : ''
}

export const mineOf = (post: Post, chosen: Map<string, string>) => post.tools.filter(t => chosen.has(t))

/** Rule 3: a post shows up above a number of points, or if it names one of the reader's tools. */
export function shownPosts(posts: Post[], muted: string[], chosen: Map<string, string>) {
  const off = new Set(muted)
  const out: Post[] = []
  let few = 0
  let quiet = 0
  for (const post of posts) {
    const discussions = post.discussions.filter(d => !off.has(d.source_id))
    if (!discussions.length) quiet++
    else if (!post.popular && !mineOf(post, chosen).length) few++
    else out.push(discussions.length === post.discussions.length ? post : { ...post, discussions })
  }
  return { posts: out, few, muted: quiet }
}
