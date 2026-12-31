// The radar: four sectors, three rings, one dot for each thing to do. The list says the
// same in words, so for a screen reader it is one picture with a short name.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ShapePath } from './parts'
import { RINGS, type Todo } from './todo'
import { count } from './words'

/** Clockwise from the top left: the order of `Todo.kind`. */
const SECTORS = ['Security holes', 'New versions', 'End of support', 'Outages']
const EDGE = [0.38, 0.7, 1]
const MIDDLE = [0.23, 0.55, 0.86]
const CUT = [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, Math.PI]
/** More dots than this in one cell hide each other; the rest is a number. */
const dotsFor = (w: number) => (w < 420 ? 3 : 5)

type Box = [number, number, number, number]
const overlaps = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]
/** Rough width of a text in the typeface of the radar. */
const wide = (text: string) => text.length * 7.2
/** The names of the rings follow their ring from the top, this far inside it, so that no line crosses them. */
const INSIDE = 15
/** Where the number of a cell can stand: its own place first, then a bit further out or in. */
const SHIFT = [0, 0.09, -0.09]

function draw(w: number, todos: Todo[]) {
  const c = w / 2
  const r = c - 34
  const at = (a: number, part: number): [number, number] => [c + r * part * Math.cos(a), c + r * part * Math.sin(a)]
  const cells = new Map<string, Todo[]>()
  for (const t of todos) cells.set(`${t.kind}-${t.ring}`, [...(cells.get(`${t.kind}-${t.ring}`) ?? []), t])

  // The names of the sectors in the corners and of the rings along their rings.
  const taken: Box[] = [
    [0, 0, 120, 36], [w - 120, 0, w, 36], [w - 120, w - 36, w, w], [0, w - 36, 120, w],
    ...EDGE.map((e, i): Box => {
      const turn = (wide(RINGS[i]) + 6) / (r * e - INSIDE)
      return [c, c - r * e + 4, c + wide(RINGS[i]) + 6, c - (r * e - INSIDE) * Math.cos(turn) + 4]
    }),
  ]

  const groups = [...cells.values()]
  const shown = groups.map(list => Math.min(list.length, dotsFor(w)))
  const place = (group: number, i: number, shift = 0) => {
    const { kind, ring } = groups[group][0]
    const slots = shown[group] + (groups[group].length > shown[group] ? 1 : 0)
    const a = CUT[kind] + (CUT[kind + 1] - CUT[kind]) * (0.08 + (0.84 * (i + 0.5)) / slots)
    const [x, y] = at(a, MIDDLE[ring] + shift)
    return { x, y, delay: ((a - CUT[0]) / (CUT[4] - CUT[0])) * 1.05 }
  }
  const mark = ({ x, y }: { x: number; y: number }): Box => [x - 10, y - 10, x + 10, y + 10]

  // A number never lies under a mark: it moves, or its cell shows one mark less.
  let numbers: { group: number; x: number; y: number; text: string; box: Box }[] = []
  for (let full = true; full;) {
    full = false
    const marks = groups.flatMap((_, g) => Array.from({ length: shown[g] }, (_, i) => mark(place(g, i))))
    numbers = []
    for (const [g, list] of groups.entries()) {
      if (list.length === shown[g]) continue
      const text = `+${list.length - shown[g]}`
      const half = wide(text) / 2 + 1
      const free = SHIFT.map(shift => {
        const p = place(g, shown[g], shift)
        const box: Box = [p.x - half, p.y - 7, p.x + half, p.y + 8]
        return { group: g, x: p.x, y: p.y, text, box }
      }).find(n => ![...marks, ...taken, ...numbers.map(o => o.box)].some(t => overlaps(t, n.box)))
      if (!free && shown[g] > 0) {
        shown[g]--
        full = true
        break
      }
      const p = place(g, shown[g])
      numbers.push(free ?? { group: g, x: p.x, y: p.y, text, box: [p.x - half, p.y - 7, p.x + half, p.y + 8] })
    }
  }

  const dots: { todo: Todo; x: number; y: number; delay: number }[] = groups.flatMap((list, g) =>
    list.slice(0, shown[g]).map((todo, i) => ({ todo, ...place(g, i) })))
  const more = numbers
  taken.push(...dots.map(mark), ...more.map(m => m.box))
  // Names for the dots of now and this week, only where nothing is in the way.
  const tags: { x: number; y: number; anchor: 'start' | 'middle' | 'end'; text: string }[] = []
  const named = new Set<string>()
  for (const d of dots) {
    const text = d.todo.tool
    const cell = `${d.todo.kind}-${d.todo.ring}-${text}`
    if (d.todo.ring > 1 || !text || named.has(cell)) continue
    const places = [
      { x: d.x + 14, y: d.y + 4, anchor: 'start' },
      { x: d.x - 14, y: d.y + 4, anchor: 'end' },
      { x: d.x, y: d.y - 15, anchor: 'middle' },
      { x: d.x, y: d.y + 25, anchor: 'middle' },
    ] as const
    for (const p of places) {
      const left = p.anchor === 'start' ? p.x : p.anchor === 'end' ? p.x - wide(text) : p.x - wide(text) / 2
      const box: Box = [left, p.y - 11, left + wide(text), p.y + 4]
      if (box[0] < 0 || box[2] > w || taken.some(t => overlaps(t, box))) continue
      taken.push(box)
      tags.push({ ...p, text })
      named.add(cell)
      break
    }
  }
  return { c, r, at, dots, more, tags }
}

interface Props {
  todos: Todo[]
  selected: string | null
  onOpen: (key: string) => void
  /** The sectors whose data is missing. They say so: an empty one must not look calm. */
  unread: number[]
}

export function Radar({ todos, selected, onOpen, unread }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setWidth] = useState(0)
  // It moves once, when the page opens.
  const [play, setPlay] = useState(true)
  const id = useId()
  useLayoutEffect(() => {
    const watch = new ResizeObserver(() => setWidth(box.current!.clientWidth))
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    const stop = setTimeout(() => setPlay(false), 1700)
    return () => clearTimeout(stop)
  }, [])

  const of = (kind: number) => todos.filter(t => t.kind === kind).length
  const gaps = unread.length ? ` Not checked: ${unread.map(i => SECTORS[i].toLowerCase()).join(' and ')}.` : ''
  const label = `Radar: ${count(of(0), 'security story', 'security stories')}, ${count(of(3), 'open problem')}, ${count(of(2), 'support date')} and ${count(of(1), 'new patch', 'new patches')} to do.${gaps} The list says the same in words.`
  const { c, r, at, dots, more, tags } = draw(w, todos)
  const words: [number, number, 'start' | 'end'][] = [[4, 14, 'start'], [w - 4, 14, 'end'], [w - 4, w - 20, 'end'], [4, w - 20, 'start']]
  return (
    <div ref={box} className={`scope ${play ? 'play' : ''}`}>
      {w > 0 && (
        <svg viewBox={`0 0 ${w} ${w}`} height={w} role="img" aria-label={label}>
          <circle className="ring3" cx={c} cy={c} r={r} />
          <circle className="ring2" cx={c} cy={c} r={r * EDGE[1]} />
          <circle className="ring1" cx={c} cy={c} r={r * EDGE[0]} />
          {CUT.slice(0, 4).map(a => <path key={a} className="line" d={`M${c} ${c}L${at(a, 1).join(' ')}`} />)}
          <g transform={`translate(${c} ${c}) scale(${r})`}><path className="sweep" d="M0 0 1 0A1 1 0 0 0 .866-.5z" /></g>
          {SECTORS.map((name, i) => {
            const [x, y, anchor] = words[i]
            const off = unread.includes(i)
            return (
              <g key={name} textAnchor={anchor}>
                <text className="sector" x={x} y={y}>{name}</text>
                {off && <text className="off-note" x={x} y={y + 16}>not checked</text>}
              </g>
            )
          })}
          {RINGS.map((name, i) => {
            const bend = r * EDGE[i] - INSIDE
            return (
              <g key={name}>
                <path id={`${id}-${i}`} fill="none" d={`M${c} ${c - bend}A${bend} ${bend} 0 0 1 ${c + bend} ${c}`} />
                <text><textPath href={`#${id}-${i}`} startOffset="6">{name}</textPath></text>
              </g>
            )
          })}
          {tags.map(t => <text key={`${t.x}-${t.y}`} className="tag" x={t.x} y={t.y} textAnchor={t.anchor}>{t.text}</text>)}
          {more.map(m => <text key={`${m.x}-${m.y}`} className="tag" x={m.x} y={m.y + 4} textAnchor="middle">{m.text}</text>)}
          {dots.map(({ todo, x, y, delay }) => (
            <g key={todo.key} className={`dot ${todo.key === selected ? 'on' : ''}`} data-key={todo.key}
              style={{ animationDelay: `${delay.toFixed(2)}s` }} onClick={() => onOpen(todo.key)}>
              <title>{todo.title}</title>
              <g transform={`translate(${x} ${y})`}>
                <circle className="hit" r="15" />
                <circle className="halo" r="14" />
                <ShapePath shape={todo.shape} />
              </g>
            </g>
          ))}
        </svg>
      )}
    </div>
  )
}
