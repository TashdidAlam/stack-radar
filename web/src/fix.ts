// What is known about fixed versions, in words (rule 61), and the ticket text (rule 62).
import type { Cve, Story, Tool } from './api'
import { LABELS, date, level, list, percent } from './words'

/** Versions of one product, such as "Log4j: 2.15.0, 2.12.2 (not named for all versions)". */
export const productLines = ({ fix }: Cve): string[] =>
  fix.products.map(p => {
    if (p.fixed.length) return `${p.name}: ${p.fixed.join(', ')}${p.partial ? ' (no fix is named for some versions)' : ''}`
    if (p.last_affected.length) return `${p.name}: not known. Last version with the hole: ${p.last_affected.join(', ')}`
    return `${p.name}: not known`
  })

export const hasFix = (c: Cve) => c.fix.products.some(p => p.fixed.length > 0)

/** Why no fixed version can be named. Only for holes where `hasFix` is false. */
export function noFix({ fix }: Cve): string {
  if (fix.rejected) return 'Not known. The CVE record was rejected.'
  if (!fix.read) return 'Not known yet. The CVE record is not published yet, or was not read.'
  return 'Not known. The CVE record names no fixed version.'
}

export const fixSource = ({ fix }: Cve) => (fix.source === 'advisory' ? "GitHub's advisory" : 'the CVE record')

/** One line for the ticket and the week. The first products are enough there. */
export function fixLine(c: Cve): string {
  if (!hasFix(c)) return noFix(c).replace(/\.$/, '')
  const fixed = c.fix.products.filter(p => p.fixed.length)
  const some = fixed.slice(0, 3).map(p => `${p.name} ${p.fixed.join(', ')}`)
  const rest = fixed.length > 3 || c.fix.more ? ', and more' : ''
  const open = c.fix.products.some(p => p.partial || !p.fixed.length) ? ' (no fix is named for some versions or products)' : ''
  return `${some.join('; ')}${rest}${open}, says ${fixSource(c)}`
}

/** An http or https address as the browser reads it, or null. */
export function web(url: string | null): string | null {
  try {
    const parsed = new URL(url ?? '')
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href.replaceAll('`', '%60') : null
  } catch {
    return null
  }
}

/** Plain text for a ticket. Where it is pasted it must not run code or load a picture. */
const plain = (text: string) => text.replaceAll('`', "'").replaceAll('![', '! [').replace(/<(?=[^\s=\d])/g, '< ')

/** Some notices name hundreds of holes; a ticket holds the first ones. */
const IN_TICKET = 30

export function ticket(story: Story, tools: Map<string, Tool>, chosen: Map<string, string>): string {
  const own = story.tools.flatMap(id => (chosen.has(id) ? (tools.get(id)?.name ?? []) : []))
  const n = level(story)
  const lines = [
    plain(story.items[0].headline),
    `${LABELS[n] || 'News'}. ${own.length ? `We use ${list(own)}.` : 'Not one of the chosen tools.'}`,
  ]
  for (const c of story.cves.slice(0, IN_TICKET)) {
    lines.push(
      '',
      `${c.id}: ${LABELS[level(c)]}`,
      `Severity: ${c.cvss_score === null ? 'unknown' : `${c.cvss_score.toFixed(1)} of 10, ${c.severity}, says ${c.cvss_from === 'record' ? 'the CVE record' : 'NVD'}`}`,
      `Attackers use it: ${c.exploited === 'yes' ? `yes, on the list of CISA${c.exploited_since ? ` since ${date(c.exploited_since)}` : ''}` : c.exploited === 'no' ? 'no, not on the list of CISA' : 'unknown'}`,
      `Attack in the next 30 days: ${c.attack_probability === null ? 'unknown' : `${percent(c.attack_probability)}, says EPSS`}`,
      plain(`Fixed version: ${fixLine(c)}`),
    )
    for (const url of [web(c.url), hasFix(c) ? web(c.fix.url) : null]) if (url) lines.push(url)
  }
  if (story.cves.length > IN_TICKET) lines.push('', `And ${story.cves.length - IN_TICKET} more security holes.`)
  if (!story.cves.length && story.topics.includes('security')) lines.push('', 'No CVE number named, so no fixed version is known.')
  lines.push('', story.items.length === 1 ? 'Source:' : 'Sources:')
  for (const i of story.items) {
    const url = web(i.url)
    lines.push(`${plain(i.source_name)}: ${plain(i.headline)}`, ...(url ? [url] : []))
  }
  return lines.join('\n')
}
