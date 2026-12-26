import { ArrowDown, ArrowUp, Eye, EyeOff, Lock, PersonStanding, Sticker, Upload } from 'lucide-react'
import { studio } from '../../studio'
import type { Item } from '../../contract'
import type { PanelProps } from '../App'
import { AssetTile, Button, FileButton, Section, Slider, Thumb, Toggle } from '../controls'

export function ItemsPanel({ s }: PanelProps) {
  const { items } = s.scene
  const model = s.models.find(m => m.id === s.scene.model)
  const picked = items.find(i => i.id === s.selected)
  // Listed the way they stack on screen: front at the top, items behind the model below it.
  const front = items.filter(i => !i.behind).reverse(), back = items.filter(i => i.behind).reverse()

  // moveItem steps through one shared list, so step past items on the other side of the model.
  const neighbor = (dir: -1 | 1) => {
    if (!picked) return 0
    let i = items.indexOf(picked) + dir
    while (items[i] && items[i].behind !== picked.behind) i += dir
    return items[i] ? Math.abs(i - items.indexOf(picked)) : 0
  }
  const shift = (dir: -1 | 1) => { for (let n = neighbor(dir); n > 0; n--) studio.moveItem(picked!.id, dir) }

  const row = (i: Item) => (
    <li key={i.id} data-selected={i.id === s.selected || undefined} data-hidden={i.hidden || undefined}>
      <button type="button" className="layer" aria-pressed={i.id === s.selected} onClick={() => studio.select(i.id)}><span className="thumb item"><Thumb asset={i} icon={Sticker} /></span><span className="name">{i.name}</span>{i.locked && <Lock size={13} aria-label="Locked" />}</button>
      <Button tone="quiet" icon={i.hidden ? EyeOff : Eye} tip={i.hidden ? 'Show' : 'Hide'} aria-label={`${i.hidden ? 'Show' : 'Hide'} ${i.name}`} onClick={() => studio.item(i.id, { hidden: !i.hidden })} />
    </li>
  )

  return (
    <>
      <Section title="Layers">
        <ul className="layers">
          {front.map(row)}
          <li data-selected={!picked || undefined}>
            <button type="button" className="layer" aria-pressed={!picked} onClick={() => studio.select('')}><span className="thumb"><Thumb asset={model ?? { id: '', name: '' }} icon={PersonStanding} /></span><span className="name">{model?.name ?? 'Model'}</span>{s.scene.pose.locked && <Lock size={13} aria-label="Locked" />}</button>
          </li>
          {back.map(row)}
        </ul>
        {picked && (
          <div className="inspector" aria-label={`${picked.name} options`} role="group">
            <Slider label="Opacity" value={picked.opacity} min={0} max={1} step={0.01} factor={100} unit="%" initial={1} onChange={opacity => studio.item(picked.id, { opacity })} />
            <Toggle label="Attach to head" checked={picked.pinned} onChange={pinned => studio.item(picked.id, { pinned })} tip="Moves with the model" />
            <Toggle label="Behind model" checked={picked.behind} onChange={behind => studio.item(picked.id, { behind })} />
            <div className="actions">
              <Button icon={ArrowUp} disabled={!neighbor(1)} onClick={() => shift(1)}>Forward</Button>
              <Button icon={ArrowDown} disabled={!neighbor(-1)} onClick={() => shift(-1)}>Back</Button>
            </div>
          </div>
        )}
      </Section>
      <Section title="Add an item">
        <div className="tiles three">
          {s.props.filter(p=>!p.id.startsWith('rig:')).map(p => <AssetTile key={p.id} onDelete={()=>studio.deleteAsset('prop',p.id)} asset={p} icon={Sticker} shape="square" onPick={() => studio.addItem(p.id)} />)}
        </div>
        <div className="actions"><FileButton icon={Upload} accept="image/*" multiple onFiles={files => files.forEach(f => studio.importProp(f))}>Import image or GIF</FileButton></div>
      </Section>
      <Section title="Live models">
        <div className="tiles three">
          {s.props.filter(p=>p.id.startsWith('rig:')).map(p=><AssetTile key={p.id} asset={p} icon={PersonStanding} shape="square" onPick={()=>studio.addItem(p.id)} />)}
        </div>
        <p className="note">Add a second puppet that follows your tracking. Each model uses its own parameter mappings.</p>
      </Section>
    </>
  )
}
