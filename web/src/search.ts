// Finding stories (rule 64), and tools and actions in the menu (rule 65).
import type { Story, Tool } from './api'

const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)

/** True if every word of the query is in the text. */
export const holds = (text: string, query: string) => {
  const low = text.toLowerCase()
  return words(query).every(w => low.includes(w))
}

/** All that a story can be found by. */
export const storyText = (s: Story, tools: Map<string, Tool>) =>
  [
    ...s.items.flatMap(i => [i.headline, i.snippet, i.source_name]),
    ...s.cves.map(c => c.id),
    ...s.tools.map(id => tools.get(id)?.name ?? ''),
  ].join('\n')

/** For names: letters may be left out. The lower the better, null if it doesn't fit. */
export function rank(name: string, query: string): number | null {
  const low = name.toLowerCase()
  const wanted = query.trim().toLowerCase()
  if (!wanted) return 0
  if (low.startsWith(wanted)) return 0
  if (holds(low, wanted)) return 1
  let at = 0
  for (const letter of wanted.replace(/\s+/g, '')) {
    at = low.indexOf(letter, at) + 1
    if (!at) return null
  }
  // The first letter must be the start of a word, or nearly every name would fit.
  return new RegExp(`(^|[^a-z0-9])${wanted[0].replace(/[^a-z0-9]/, '\\$&')}`).test(low) ? 2 : null
}
