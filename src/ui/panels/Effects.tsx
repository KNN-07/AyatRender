import type { CSSProperties } from 'react'
import { RotateCcw } from 'lucide-react'
import { studio } from '../../studio'
import type { Effect } from '../../contract'
import type { PanelProps } from '../App'
import { Button, Section, Slider } from '../controls'

const NONE: Record<Effect, number> = { brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0, vignette: 0, bloom: 0, grain: 0 }
const LOOKS: { name: string; set: Partial<Record<Effect, number>> }[] = [
  { name: 'Clean', set: {} },
  { name: 'Golden', set: { brightness: 104, contrast: 106, saturation: 122, hue: -8, bloom: 34, vignette: 14 } },
  { name: 'Dream', set: { brightness: 108, contrast: 90, saturation: 92, bloom: 62 } },
  { name: 'Film', set: { contrast: 112, saturation: 80, vignette: 36, grain: 32 } },
  { name: 'Mono', set: { contrast: 118, saturation: 0, vignette: 28, grain: 20 } },
]
const effects = Object.keys(NONE) as Effect[]

const COLOR: [Effect, string, number, number, string][] = [['brightness', 'Brightness', 0, 200, '%'], ['contrast', 'Contrast', 0, 200, '%'], ['saturation', 'Saturation', 0, 200, '%'], ['hue', 'Hue', -180, 180, '°']]
const LENS: [Effect, string, number, number, string][] = [['bloom', 'Bloom', 0, 100, '%'], ['vignette', 'Vignette', 0, 100, '%'], ['blur', 'Blur', 0, 20, 'px'], ['grain', 'Grain', 0, 100, '%']]

export function EffectsPanel({ s }: PanelProps) {
  const now = s.scene.effects
  const matches = (set: Partial<Record<Effect, number>>) => effects.every(e => Math.abs(now[e] - (set[e] ?? NONE[e])) < 0.5)
  const slider = ([id, label, min, max, unit]: typeof COLOR[number]) => <Slider key={id} label={label} value={now[id]} min={min} max={max} step={id === 'blur' ? 0.5 : 1} digits={id === 'blur' ? 1 : 0} unit={unit} initial={NONE[id]} onChange={v => studio.effect(id, v)} />
  return (
    <>
      <Section title="Looks">
        <div className="looks">
          {LOOKS.map(({ name, set }) => {
            const e = { ...NONE, ...set }
            return (
              <button key={name} type="button" aria-pressed={matches(set)} onClick={() => studio.scene({ effects: { ...e } })}>
                <i style={{ filter: `brightness(${e.brightness + e.bloom / 5}%) contrast(${e.contrast}%) saturate(${e.saturation}%) hue-rotate(${e.hue}deg)`, '--v': e.vignette / 100 } as CSSProperties} /><span>{name}</span>
              </button>
            )
          })}
        </div>
      </Section>
      <Section title="Color" action={<Button tone="quiet" icon={RotateCcw} disabled={matches({})} onClick={() => studio.resetEffects()}>Reset all</Button>}>{COLOR.map(slider)}</Section>
      <Section title="Lens">{LENS.map(slider)}</Section>
    </>
  )
}
