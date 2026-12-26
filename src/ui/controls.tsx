import { useEffect, useId, useRef, useState } from 'react'
import type { ButtonHTMLAttributes, CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from 'react'
import { Check, RotateCcw, Search, Trash2, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { Asset } from '../contract'

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const tidy = (v: number, digits: number) => String(Number(v.toFixed(digits)))

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: LucideIcon; tone?: 'plain' | 'quiet' | 'accent' | 'danger'; tip?: string; hotkey?: string }

export function Button({ icon: Icon, tone = 'plain', tip, hotkey, className = '', children, ...rest }: ButtonProps) {
  return (
    <button type="button" className={`btn ${tone} ${children ? '' : 'icon-only'} ${className}`} data-tip={tip} data-key={hotkey || undefined} aria-label={children ? undefined : tip} {...rest}>
      {Icon && <Icon size={16} strokeWidth={1.9} />}{children}
    </button>
  )
}

export function FileButton({ accept, multiple, folder, onFiles, ...button }: ButtonProps & { accept?: string; multiple?: boolean; folder?: boolean; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.toggleAttribute('webkitdirectory', !!folder) }, [folder])
  return (
    <>
      <Button {...button} onClick={() => input.current?.click()} />
      <input ref={input} type="file" hidden accept={accept} multiple={multiple || folder} onChange={e => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        if (files.length) onFiles(files)
      }} />
    </>
  )
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  const id = useId()
  return (
    <section className="section" aria-labelledby={id}>
      <header><h3 id={id}>{title}</h3>{action}</header>
      {children}
    </section>
  )
}

export function Toggle({ label, checked, onChange, tip, disabled }: { label: string; checked: boolean; onChange: (on: boolean) => void; tip?: string; disabled?: boolean }) {
  return (
    <label className="toggle" data-tip={tip} aria-disabled={disabled}>
      <span>{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
    </label>
  )
}

export function Select({ label, value, onChange, options, disabled, signal }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; disabled?: boolean; signal?: boolean }) {
  const id = useId()
  const known = options.some(o => o.value === value)
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className={signal && value ? 'signal' : ''} value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
        {!known && <option value={value}>{value || 'None'}</option>}
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  )
}

export function Segmented<T extends string | number>({ label, titled, value, options, onChange }: { label: string; titled?: boolean; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const name = useId()
  return (
    <fieldset className={`segmented ${titled ? 'titled' : ''}`}>
      <legend>{label}</legend>{titled && <span className="caption" aria-hidden="true">{label}</span>}
      <div>{options.map(o => (
        <label key={o.value}><input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} /><span>{o.label}</span></label>
      ))}</div>
    </fieldset>
  )
}

type NumberProps = { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; factor?: number; digits?: number; unit?: string; disabled?: boolean; id?: string }

/** Text-editable number. Keeps a draft while typing so live state never overwrites the caret. */
export function NumberInput({ label, value, min, max, step, onChange, factor = 1, digits = 0, unit, disabled, id }: NumberProps) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? tidy(value * factor, digits)
  const commit = () => {
    if (draft === null) return
    const n = Number(draft.replace(',', '.'))
    if (draft.trim() && Number.isFinite(n)) onChange(clamp(n / factor, min, max))
    setDraft(null)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') commit()
    if (e.key === 'Escape') setDraft(null)
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      const from = draft !== null && Number.isFinite(Number(draft)) ? Number(draft) / factor : value
      onChange(clamp(from + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1), min, max))
      setDraft(null)
    }
  }
  return (
    <span className="number">
      <input id={id} role="spinbutton" aria-label={label} aria-valuenow={Number(tidy(value * factor, digits))} aria-valuemin={min * factor} aria-valuemax={max * factor} inputMode="decimal" size={5}
        value={shown} disabled={disabled} onFocus={e => e.target.select()} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={onKeyDown} />
      {unit && <i>{unit}</i>}
    </span>
  )
}

/** A number whose label can be dragged sideways to scrub. */
export function Scrub(props: NumberProps & { icon?: LucideIcon; short: string }) {
  const { label, short, value, min, max, step, onChange, disabled } = props
  const drag = useRef<{ x: number; from: number } | null>(null)
  const down = (e: PointerEvent<HTMLSpanElement>) => {
    if (disabled || e.button) return
    drag.current = { x: e.clientX, from: value }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: PointerEvent) => { if (drag.current) onChange(clamp(drag.current.from + (e.clientX - drag.current.x) * step * (e.shiftKey ? 5 : 1), min, max)) }
  const up = () => { drag.current = null }
  return (
    <div className="scrub" aria-disabled={disabled}>
      <span className="handle" data-tip={disabled ? undefined : `${label}: drag to adjust`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>{short}</span>
      <NumberInput {...props} />
    </div>
  )
}

export function Slider({ initial, ...n }: NumberProps & { initial?: number }) {
  const { label, value, min, max, step, onChange, disabled } = n
  const id = useId()
  const pct = (v: number) => ((clamp(v, min, max) - min) / (max - min || 1)) * 100
  const origin = initial !== undefined && initial > min ? pct(initial) : 0
  const changed = initial !== undefined && Math.abs(value - initial) > step / 2
  const at = pct(value)
  return (
    <div className="slider">
      <label htmlFor={id}>{label}</label>
      {changed && <button type="button" className="reset" aria-label={`Reset ${label.toLowerCase()}`} data-tip="Reset" disabled={disabled} onClick={() => onChange(initial)}><RotateCcw size={12} strokeWidth={2.2} /></button>}
      <NumberInput {...n} />
      <input id={id} type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={e => onChange(e.target.valueAsNumber)}
        style={{ '--from': `${Math.min(origin, at)}%`, '--to': `${Math.max(origin, at)}%` } as CSSProperties} />
    </div>
  )
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="search">
      <Search size={15} />
      <input type="search" aria-label={label} placeholder={label} value={value} onChange={e => onChange(e.target.value)} />
      {value && <button type="button" aria-label="Clear search" onClick={() => onChange('')}><X size={14} /></button>}
    </div>
  )
}

/** Two-step delete: the first press arms it, the second deletes, looking away disarms it. */
export function DeleteButton({ name, onDelete }: { name: string; onDelete: () => void }) {
  const [armed, setArmed] = useState(false)
  useEffect(() => {
    if (!armed) return
    const t = window.setTimeout(() => setArmed(false), 3500)
    return () => window.clearTimeout(t)
  }, [armed])
  return (
    <button type="button" className={`delete ${armed ? 'armed' : ''}`} aria-label={armed ? `Confirm deleting ${name}` : `Delete ${name}`} data-tip={armed ? undefined : 'Delete'}
      onBlur={() => setArmed(false)} onClick={e => { e.stopPropagation(); if (armed) onDelete(); setArmed(!armed) }}>
      {armed ? 'Delete?' : <Trash2 size={14} strokeWidth={1.9} />}
    </button>
  )
}

export function Thumb({ asset, icon: Icon }: { asset: Asset; icon: LucideIcon }) {
  const [broken, setBroken] = useState('')
  return asset.thumb && broken !== asset.thumb
    ? <img src={asset.thumb} alt="" draggable={false} loading="lazy" onError={() => setBroken(asset.thumb!)} />
    : <Icon size={20} strokeWidth={1.6} />
}

export function AssetTile({ asset, icon, selected, onPick, onDelete, tip, shape = 'wide' }: { asset: Asset; icon: LucideIcon; selected?: boolean; onPick: () => void; onDelete?: () => void; tip?: string; shape?: 'wide' | 'square' | 'portrait' }) {
  return (
    <div className={`tile ${shape}`} data-selected={selected || undefined}>
      <button type="button" className="pick" aria-pressed={selected} data-tip={tip} onClick={onPick}>
        <span className="thumb"><Thumb asset={asset} icon={icon} />{selected && <span className="tick"><Check size={12} strokeWidth={3} /></span>}</span>
        <span className="name">{asset.name}</span>
      </button>
      {onDelete && !asset.builtin && <DeleteButton name={asset.name} onDelete={onDelete} />}
    </div>
  )
}
