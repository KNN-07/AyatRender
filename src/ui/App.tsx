import { useEffect, useState } from 'react'
import type { ComponentType, MouseEvent } from 'react'
import { AppWindow, Images, Keyboard, Layers, Palette, PersonStanding, ScanFace, Settings2, Smile, Clapperboard, Workflow, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { StudioState } from '../contract'
import { useStudio, studio } from '../studio'
import FaceLab from '../lab/FaceLab'
import { Button } from './controls'
import { Deck } from './Deck'
import { Stage } from './Stage'
import { TooltipLayer } from './Tooltip'
import { TopBar } from './TopBar'
import { BackdropPanel } from './panels/Backdrop'
import { EffectsPanel } from './panels/Effects'
import { HotkeysPanel } from './panels/Hotkeys'
import { ItemsPanel } from './panels/Items'
import { MappingPanel } from './panels/Mapping'
import { ModelPanel } from './panels/Model'
import { OutputPanel } from './panels/Output'
import { ScenesPanel } from './panels/Scenes'
import { SettingsPanel } from './panels/Settings'
import { TrackingPanel } from './panels/Tracking'
import './app.css'

export type PanelId = 'model' | 'scenes' | 'backdrop' | 'items' | 'effects' | 'tracking' | 'mapping' | 'hotkeys' | 'output' | 'settings'
export type PanelProps = { s: StudioState; go: (panel: PanelId | null) => void }

const PANELS: { id: PanelId; name: string; icon: LucideIcon; View: ComponentType<PanelProps>; gap?: boolean }[] = [
  { id: 'model', name: 'Model', icon: PersonStanding, View: ModelPanel },
  { id: 'tracking', name: 'Tracking', icon: ScanFace, View: TrackingPanel },
  { id: 'mapping', name: 'Mapping', icon: Workflow, View: MappingPanel },
  { id: 'scenes', name: 'Scenes', icon: Clapperboard, View: ScenesPanel, gap: true },
  { id: 'backdrop', name: 'Backdrop', icon: Images, View: BackdropPanel },
  { id: 'items', name: 'Items', icon: Layers, View: ItemsPanel },
  { id: 'effects', name: 'Effects', icon: Palette, View: EffectsPanel },
  { id: 'hotkeys', name: 'Hotkeys', icon: Keyboard, View: HotkeysPanel, gap: true },
  { id: 'output', name: 'Output', icon: AppWindow, View: OutputPanel },
  { id: 'settings', name: 'Settings', icon: Settings2, View: SettingsPanel },
]

export default function App() {
  const s = useStudio()
  const [panel, setPanel] = useState<PanelId | null>(() => window.innerWidth > 900 ? 'model' : null)
  const [focus, setFocus] = useState(false)
  const open = PANELS.find(p => p.id === panel)

  useEffect(() => {
    if (!focus) return
    const exit = (e: KeyboardEvent) => { if (e.key === 'Escape') setFocus(false) }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [focus])

  // Mouse presses must not leave focus on a button, or Space and Enter would repeat it instead of reaching hotkeys.
  const releaseFocus = (e: MouseEvent) => {
    if (e.detail) (e.target as Element).closest<HTMLElement>('button')?.blur()
  }

  return (
    <>
    <div className="studio" data-focus={focus || undefined} data-panel={open ? 'open' : 'closed'} onClick={releaseFocus}>
      <TopBar s={s} go={setPanel} />
      <nav className="rail" aria-label="Studio panels">
        <button type="button" className="perform" aria-pressed={!open} onClick={() => setPanel(null)}><Smile size={20} strokeWidth={1.7} /><span>Perform</span></button>
        {PANELS.map(({ id, name, icon: Icon, gap }) => (
          <button key={id} type="button" className={gap ? 'gap' : undefined} aria-pressed={panel === id} aria-controls={panel === id ? 'panel' : undefined} onClick={() => setPanel(panel === id ? null : id)}>
            <Icon size={20} strokeWidth={1.7} /><span>{name}</span>
          </button>
        ))}
      </nav>
      {open && (
        <aside className="panel" id="panel" aria-labelledby="panel-title">
          <header><h2 id="panel-title">{open.name}</h2><Button tone="quiet" icon={X} tip="Close panel" onClick={() => setPanel(null)} /></header>
          <div className="panel-body" key={open.id}><open.View s={s} go={setPanel} /></div>
        </aside>
      )}
      <Stage s={s} go={setPanel} focus={focus} setFocus={setFocus} />
      <Deck s={s} />
      <TooltipLayer />
    </div>
    {s.labOpen && <FaceLab onClose={studio.closeLab} />}
    </>
  )
}
