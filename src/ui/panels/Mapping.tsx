import { useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { ChevronDown, WandSparkles } from 'lucide-react'
import { studio } from '../../studio'
import type { Mapping, Parameter, StudioState } from '../../contract'
import type { PanelProps } from '../App'
import { Button, NumberInput, SearchField, Segmented, Select, Slider, Toggle } from '../controls'

const step = (p: Parameter) => p.max - p.min > 10 ? 0.5 : 0.01
const readable = (id: string) => id.replace(/^Param/, '').replace(/[_-]+/g, ' ').replace(/([a-z\d])([A-Z])/g, '$1 $2')
  .replace(/\b([LR])([A-Z])/g, '$1 $2').replace(/\bL\b/g, 'left').replace(/\bR\b/g, 'right').replace(/ [A-Z][a-z]+/g, w => w.toLowerCase()).trim() || id

function Row({ p, m, s, open, toggle }: { p: Parameter; m: Mapping; s: StudioState; open: boolean; toggle: () => void }) {
  const held = m.manual !== undefined
  const live = m.manual ?? s.values[p.id]
  const incoming = m.input ? s.values[m.input] : undefined
  const pct = (v: number) => Math.min(100, Math.max(0, (v - p.min) / (p.max - p.min || 1) * 100))
  const rest = pct(p.default), at = live === undefined ? rest : pct(live)
  const digits = p.max - p.min > 10 ? 1 : 2
  return (
    <li data-open={open || undefined}>
      <button type="button" className="map-head" aria-expanded={open} onClick={toggle}>
        <span className="map-name" title={p.id}>{readable(p.id)}</span>
        <span className="map-input" data-held={held || undefined} data-empty={!m.input || undefined}>{held ? 'Held' : m.input || 'Not mapped'}</span>
        <ChevronDown size={14} />
        <span className="map-meter" data-held={held || undefined} style={{ '--rest': `${rest}%`, '--from': `${Math.min(rest, at)}%`, '--to': `${Math.max(rest, at)}%` } as CSSProperties} />
      </button>
      {open && (
        <div className="map-body">
          <Select signal label="Movement" value={m.input} options={[{ value: '', label: 'None' }, ...s.inputs.filter(Boolean).map(i => ({ value: i, label: i }))]} onChange={input => studio.map(p.id, { input })} />
          {incoming !== undefined && <p className="incoming"><span>Incoming</span><output>{incoming.toFixed(2)}</output></p>}
          <div className="range-pair"><span>Range</span>
            <NumberInput label={`${readable(p.id)} low`} value={m.low} min={p.min} max={p.max} step={step(p)} digits={digits} disabled={!m.input} onChange={low => studio.map(p.id, { low })} />
            <i>to</i>
            <NumberInput label={`${readable(p.id)} high`} value={m.high} min={p.min} max={p.max} step={step(p)} digits={digits} disabled={!m.input} onChange={high => studio.map(p.id, { high })} />
            <Button tone="quiet" tip="Swap low and high" disabled={!m.input} onClick={() => studio.map(p.id, { low: m.high, high: m.low })}>Invert</Button>
          </div>
          <Toggle label="Hold at a value" checked={held} onChange={on => studio.map(p.id, { manual: on ? s.values[p.id] ?? p.default : undefined })} tip="Ignore tracking for this parameter" />
          {held && <Slider label="Value" value={m.manual!} min={p.min} max={p.max} step={step(p)} digits={digits} initial={p.default} onChange={manual => studio.map(p.id, { manual })} />}
        </div>
      )}
    </li>
  )
}

export function MappingPanel({ s }: PanelProps) {
  const [query, setQuery] = useState('')
  const [show, setShow] = useState<'all' | 'on' | 'off'>('all')
  const [open, setOpen] = useState('')
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return s.parameters.map(p => ({ p, m: s.mappings[p.id] ?? { input: '', low: p.min, high: p.max } }))
      .filter(({ p, m }) => (show === 'all' || (show === 'on') === (!!m.input || m.manual !== undefined)) && (!q || `${p.id} ${readable(p.id)} ${m.input}`.toLowerCase().includes(q)))
  }, [s.parameters, s.mappings, query, show])
  if (!s.parameters.length) return <p className="empty"><WandSparkles size={22} strokeWidth={1.5} />{s.ready ? 'This model has no adjustable parameters.' : 'Parameters appear once the model has loaded.'}</p>
  return (
    <>
      <div className="map-tools">
        <SearchField label="Find a parameter" value={query} onChange={setQuery} />
        <Segmented label="Show" value={show} onChange={setShow} options={[{ value: 'all', label: 'All' }, { value: 'on', label: 'Mapped' }, { value: 'off', label: 'Unmapped' }]} />
        <Button className="wide" icon={WandSparkles} tip="Match parameters to movements by name" onClick={() => studio.autoMap()}>Map automatically</Button>
      </div>
      {rows.length ? <ul className="mappings">{rows.map(({ p, m }) => <Row key={p.id} p={p} m={m} s={s} open={open === p.id} toggle={() => setOpen(open === p.id ? '' : p.id)} />)}</ul>
        : <p className="empty">Nothing matches.</p>}
    </>
  )
}
