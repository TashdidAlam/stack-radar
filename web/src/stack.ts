// My stack: the groups, the ready-made sets and the link that carries a choice.

/** In the order of the page. The IDs are those of GROUPS in services/common/tools.py. */
export const GROUPS = [
  ['cloud', 'Cloud providers'],
  ['aws', 'AWS services'],
  ['azure', 'Azure services'],
  ['containers', 'Containers'],
  ['iac', 'Infrastructure as code'],
  ['cicd', 'Code and pipelines'],
  ['monitoring', 'Monitoring'],
  ['network', 'Web, network and security'],
  ['os', 'Operating systems'],
  ['languages', 'Languages and frameworks'],
  ['data', 'Databases and data'],
  ['apps', 'Apps'],
  ['ai', 'AI'],
] as const

/** The choice stands behind the #, which the browser sends to no server. Versions stay out. */
export const choiceLink = (ids: Iterable<string>) => `${location.origin}${location.pathname}#/use/${[...ids].sort().join(',')}`

/** The IDs of a link, without doubles. The page drops those it doesn't know. */
export const linkedIds = (text: string) => [...new Set(text.split(',').filter(Boolean))]
