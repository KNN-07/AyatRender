import type { CSSProperties } from 'react'
import { Image, Upload } from 'lucide-react'
import { studio } from '../../studio'
import type { PanelProps } from '../App'
import { AssetTile, FileButton, Section } from '../controls'

const SWATCHES = [
  ['#00b140', 'Chroma green'], ['#0047bb', 'Chroma blue'], ['#ff00ff', 'Magenta'], ['#ffd9c2', 'Peach'],
  ['#c9d8ee', 'Morning blue'], ['#23263a', 'Night navy'], ['#f4f0ea', 'Paper'], ['#111114', 'Graphite'],
] as const

export function BackdropPanel({ s }: PanelProps) {
  const { background, color } = s.scene
  const isColor = background === 'color'
  const setColor = (c: string) => studio.scene({ background: 'color', color: c })
  return (
    <>
      <Section title="Pictures and video">
        <div className="tiles two">
          {s.backgrounds.map(b => <AssetTile key={b.id} asset={b} icon={Image} selected={b.id === background} onPick={() => studio.scene({ background: b.id })} onDelete={() => studio.deleteAsset('background', b.id)} />)}
        </div>
        <div className="actions"><FileButton icon={Upload} accept="image/*,video/*" onFiles={([f]) => studio.importBackground(f)}>Import image or video</FileButton></div>
      </Section>
      <Section title="Solid color">
        <div className="swatches">
          {SWATCHES.map(([c, name]) => <button key={c} type="button" style={{ '--c': c } as CSSProperties} aria-label={name} data-tip={name} aria-pressed={isColor && color.toLowerCase() === c} onClick={() => setColor(c)} />)}
        </div>
        <label className="color-row"><span>Custom</span><code>{color}</code><input type="color" value={/^#[\da-f]{6}$/i.test(color) ? color : '#000000'} onChange={e => setColor(e.target.value)} /></label>
      </Section>
      <Section title="No backdrop">
        <button type="button" className="transparent" aria-pressed={background === 'transparent'} onClick={() => studio.scene({ background: 'transparent' })}><i /><span>Transparent</span></button>
      </Section>
    </>
  )
}
