// Text for a notes app (rule 67). Headlines are from strangers, and some notes apps run code
// inside Markdown, such as Obsidian with Dataview. So a text from outside can only be text.
import { web } from './fix'

/** Every sign that means something in Markdown or in Obsidian. */
const SIGNS = /[\\*_[\]#<>|~=$%^&{}!]/g

export const escape = (text: string) =>
  text
    // Backticks start code, and `= in a notes app can run.
    .replaceAll('`', '')
    // One line, without characters that can't be seen.
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(SIGNS, '\\$&')
    // "key:: value" is a field in Dataview; "https://" and "www." would become links.
    .replace(/:(?=[:/])/g, '\\:')
    .replace(/(?<=\bwww)\./gi, '\\.')
    .replace(/(?<=\w)@(?=\w)/g, '\\@')
    // At the start of a line these would make a list.
    .replace(/^([-+.])/, '\\$1')
    .replace(/^(\d+)([.)])/, '$1\\$2')

/** An address that stays one link: nothing in it ends the brackets or means something. */
const address = (url: string) =>
  web(url)
    ?.replace(/[\s<>()[\]`|\\"]/g, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0').toUpperCase())
    .replaceAll('::', '%3A%3A')
    .replace(/%(?![0-9a-fA-F]{2})/g, '%25')

/** A link, or only its words if the address is no web address. */
export const link = (text: string, url: string | null) => {
  const to = url && address(url)
  return to ? `[${escape(text) || 'link'}](${to})` : escape(text)
}

export interface Entry {
  title: string
  url: string | null
  /** Short facts below the title. Text from outside like the title. */
  facts: string[]
}
export interface Section {
  heading: string
  entries: Entry[]
  empty: string
}

export function markdown(title: string, notes: string[], sections: Section[]): string {
  const lines = [`# ${escape(title)}`, ...notes.flatMap(n => ['', escape(n)])]
  for (const s of sections) {
    lines.push('', `## ${escape(s.heading)}`, '')
    if (!s.entries.length) lines.push(escape(s.empty))
    for (const e of s.entries) lines.push(`- ${link(e.title, e.url)}`, ...e.facts.map(f => `    - ${escape(f)}`))
  }
  return lines.join('\n') + '\n'
}
