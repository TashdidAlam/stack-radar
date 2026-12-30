// The radar: four sectors, three rings, one dot for each thing to do. The list says the
// same in words, so for a screen reader it is one picture with a short name.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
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

function draw(w: number, todos: Todo[]) {
  const c = w / 2
  const r = c - 34
  const at = (a: number, part: number): [number, number] => [c + r * part * Math.cos(a), c + r * part * Math.sin(a)]
  const cells = new Map<string, Todo[]>()
  for (const t of todos) cells.set(`${t.kind}-${t.ring}`, [...(cells.get(`${t.kind}-${t.ring}`) ?? []), t])

  const taken: Box[] = [
    [0, 0, 120, 36], [w - 120, 0, w, 36], [w - 120, w - 36, w, w], [0, w - 36, 120, w],
    ...EDGE.map((e): Box => [c, c - r * e, c + 70, c - r * e + 20]),
  ]
  const dots: { todo: Todo; x: number; y: number; delay: number }[] = []
  const more: { x: number; y: number; text: string }[] = []
  for (const list of cells.values()) {
    const shown = list.slice(0, dotsFor(w))
    const { kind, ring } = list[0]
    const slots = shown.length + (list.length > shown.length ? 1 : 0)
    const place = (i: number) => {
      const a = CUT[kind] + (CUT[kind + 1] - CUT[kind]) * (0.08 + (0.84 * (i + 0.5)) / slots)
      const [x, y] = at(a, MIDDLE[ring])
      return { x, y, delay: ((a - CUT[0]) / (CUT[4] - CUT[0])) * 1.05 }
    }
    shown.forEach((todo, i) => {
      const p = place(i)
      dots.push({ todo, ...p })
      taken.push([p.x - 10, p.y - 10, p.x + 10, p.y + 10])
    })
    if (slots > shown.length) {
      const p = place(shown.length)
      more.push({ x: p.x, y: p.y, text: `+${list.length - shown.length}` })
      taken.push([p.x - 12, p.y - 10, p.x + 12, p.y + 10])
    }
  }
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
                <text className={off ? 'sector off' : 'sector'} x={x} y={y}>{name}</text>
                {off && <text x={x} y={y + 16}>not checked</text>}
              </g>
            )
          })}
          {RINGS.map((name, i) => <text key={name} x={c + 6} y={c - r * EDGE[i] + 15}>{name}</text>)}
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
