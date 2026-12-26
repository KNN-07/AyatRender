import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, DragEvent, KeyboardEvent } from 'react'
import { CaretsToAxisDashedVertical, Image, LoaderCircle, Lock, LockOpen, Maximize2, Minimize2, PersonStanding, RotateCcw, Sticker, TriangleAlert, Trash2, X } from 'lucide-react'
import { studio } from '../studio'
import type { Item, Pose, StudioState } from '../contract'
import type { PanelProps } from './App'
import { Button, Scrub, Thumb } from './controls'
import { dropModelFiles } from './drop'

// Stable identity: an inline ref would detach and re-attach the canvas on every render.
const attachCanvas = (el: HTMLCanvasElement | null) => { studio.attach(el) }

export function selection(s: StudioState) {
  const item = s.scene.items.find(i => i.id === s.selected)
  const pose: Pose = item ?? s.scene.pose
  const model = s.models.find(m => m.id === s.scene.model)
  return {
    item, pose, model,
    limits: item ? { min: 0.02, max: 2 } : { min: 0.1, max: 4 },
    patch: (p: Partial<Pose>) => item ? studio.item(item.id, p) : studio.pose(p),
    reset: () => item ? studio.item(item.id, { x: 50, y: 50, rotation: 0, mirror: false } satisfies Partial<Item>) : studio.resetPose(),
  }
}

export function Stage({ s, go, focus, setFocus }: PanelProps & { focus: boolean; setFocus: (on: boolean) => void }) {
  const { item, pose, model, limits, patch, reset } = selection(s)
  const { width, height } = s.settings
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  useEffect(() => {
    if (!s.notice || s.error) return
    const t = window.setTimeout(() => studio.dismiss(), 4500)
    return () => window.clearTimeout(t)
  }, [s.notice, s.error])

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const by = e.shiftKey ? 5 : 0.5
    const zoom = (f: number) => ({ scale: Math.min(limits.max, Math.max(limits.min, pose.scale * f)) })
    const moves: Record<string, Partial<Pose>> = {
      ArrowLeft: { x: pose.x - by }, ArrowRight: { x: pose.x + by }, ArrowUp: { y: pose.y - by }, ArrowDown: { y: pose.y + by },
      Equal: zoom(1.05), NumpadAdd: zoom(1.05), Minus: zoom(1 / 1.05), NumpadSubtract: zoom(1 / 1.05),
      BracketLeft: { rotation: pose.rotation - (e.shiftKey ? 15 : 1) }, BracketRight: { rotation: pose.rotation + (e.shiftKey ? 15 : 1) },
    }
    const move = moves[e.code]
    if (!move) return
    e.preventDefault()
    e.stopPropagation()
    if (!pose.locked) patch(move)
  }

  const isFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  const endDrag = () => { depth.current = 0; setDragging(false) }
  const dropFiles = (use: (file: File) => void) => (e: DragEvent) => { e.preventDefault(); for (const f of [...e.dataTransfer.files]) use(f) }

  return (
    <main className="stage" style={{ '--ar': width / height || 16 / 9 } as CSSProperties}>
      <div className="stage-room"
        onDragEnter={e => { if (isFiles(e)) { e.preventDefault(); depth.current++; setDragging(true) } }}
        onDragOver={e => { if (isFiles(e)) e.preventDefault() }}
        onDragLeave={e => { if (isFiles(e) && --depth.current <= 0) endDrag() }}
        onDrop={e => { e.preventDefault(); endDrag() }}>
        <div className="frame" data-recording={s.recording || undefined} data-transparent={s.scene.background === 'transparent' || undefined}>
          <canvas ref={attachCanvas} tabIndex={0} role="img" aria-label={`Live stage. ${item?.name ?? model?.name ?? 'Model'} selected. Arrow keys move it, plus and minus resize, brackets rotate.`} onKeyDown={onKeyDown} />
          {!s.ready && (s.loading
            ? <div className="curtain" role="status"><LoaderCircle className="spin" size={22} /><span>{s.loading}</span></div>
            : <div className="curtain"><span>The stage stopped.</span><Button icon={RotateCcw} onClick={() => location.reload()}>Reload studio</Button></div>)}
          {s.ready && s.loading && <div className="busy" role="status"><LoaderCircle className="spin" size={15} />{s.loading}</div>}
          {dragging && (
            <div className="drop">
              <div onDrop={e => { e.preventDefault(); void dropModelFiles(e.dataTransfer).then(files => { if (files.length) studio.importModel(files) }) }}><PersonStanding size={24} strokeWidth={1.6} /><b>Model</b><span>.zip, .aom or folder</span></div>
              <div onDrop={dropFiles(f => studio.importBackground(f))}><Image size={24} strokeWidth={1.6} /><b>Backdrop</b><span>Image or video</span></div>
              <div onDrop={dropFiles(f => studio.importProp(f))}><Sticker size={24} strokeWidth={1.6} /><b>Item</b><span>Image or GIF</span></div>
            </div>
          )}
          {focus && <Button className="leave-focus" icon={Minimize2} tip="Show controls" hotkey="Esc" onClick={() => setFocus(false)} />}
          <div className="toasts">
            {s.error && <div className="toast bad" role="alert"><TriangleAlert size={16} /><p>{s.error}</p><button type="button" aria-label="Dismiss" onClick={() => studio.dismiss()}><X size={15} /></button></div>}
            {s.notice && !s.error && <div className="toast" role="status"><p>{s.notice}</p><button type="button" aria-label="Dismiss" onClick={() => studio.dismiss()}><X size={15} /></button></div>}
          </div>
        </div>
      </div>

      <div className="strip" role="toolbar" aria-label="Selected layer">
        <button type="button" className="selected" data-tip="Open layers" onClick={() => go('items')}>
          <span className={`thumb ${item ? 'item' : ''}`}>{item ? <Thumb asset={item} icon={Sticker} /> : <Thumb asset={model ?? { id: '', name: 'Model' }} icon={PersonStanding} />}</span>
          <span>{item?.name ?? model?.name ?? 'Model'}</span>
        </button>
        <div className="scrubs">
          <Scrub short="X" label="Horizontal position" value={pose.x} min={-100} max={200} step={0.25} digits={1} unit="%" disabled={pose.locked} onChange={x => patch({ x })} />
          <Scrub short="Y" label="Vertical position" value={pose.y} min={-100} max={200} step={0.25} digits={1} unit="%" disabled={pose.locked} onChange={y => patch({ y })} />
          <Scrub short="Size" label="Size" value={pose.scale} {...limits} step={0.005} factor={100} unit="%" disabled={pose.locked} onChange={scale => patch({ scale })} />
          <Scrub short="Turn" label="Rotation" value={pose.rotation} min={-360} max={360} step={0.5} digits={1} unit="°" disabled={pose.locked} onChange={rotation => patch({ rotation })} />
        </div>
        <div className="strip-tools">
          <Button tone="quiet" icon={CaretsToAxisDashedVertical} tip="Mirror" hotkey={item ? undefined : s.shortcuts.mirror} aria-pressed={pose.mirror} disabled={pose.locked} onClick={() => patch({ mirror: !pose.mirror })} />
          <Button tone="quiet" icon={pose.locked ? Lock : LockOpen} tip={pose.locked ? 'Unlock position' : 'Lock position'} hotkey={item ? undefined : s.shortcuts.lock} aria-pressed={pose.locked} onClick={() => patch({ locked: !pose.locked })} />
          <Button tone="quiet" icon={RotateCcw} tip={item ? 'Center item' : 'Reset pose'} hotkey={item ? undefined : s.shortcuts.reset} disabled={pose.locked} onClick={reset} />
          {item && <Button tone="quiet" icon={Trash2} tip="Remove item" onClick={() => studio.removeItem(item.id)} />}
        </div>
        <div className="strip-end">
          <button type="button" className="readout" data-tip="Output settings" onClick={() => go('output')}>{width} × {height}<i />{Math.round(s.fps)} fps</button>
          <Button tone="quiet" icon={Maximize2} tip="Stage only" onClick={() => setFocus(true)} />
        </div>
      </div>
    </main>
  )
}
