import type { CSSProperties } from 'react'
import { AppWindow, Camera, ChevronDown, Mic, MicOff, Smartphone, Video, VideoOff } from 'lucide-react'
import { studio } from '../studio'
import type { PanelProps } from './App'
import { Button } from './controls'
import { Mark } from './glyphs'

const clock = (t: number) => {
  const n = Math.floor(t), pad = (v: number) => String(v).padStart(2, '0')
  return `${n >= 3600 ? `${Math.floor(n / 3600)}:` : ''}${pad(Math.floor(n / 60) % 60)}:${pad(n % 60)}`
}

export function TopBar({ s, go }: PanelProps) {
  const cam = s.camera, mic = s.mic, keys = s.shortcuts
  return (
    <header className="topbar">
      <h1 className="brand"><Mark /><span>AyatRender</span></h1>
      <button type="button" className="scene-name" data-tip="Open scenes" onClick={() => go('scenes')}><span>{s.sceneName || 'Untitled scene'}</span><ChevronDown size={14} /></button>

      <div className="signals" role="group" aria-label="Tracking sources">
        <button type="button" className="source" aria-pressed={cam !== 'off'} aria-label="Camera tracking" data-state={cam} data-tip={cam === 'off' ? 'Start camera tracking' : 'Stop camera'} data-key={keys.camera || undefined} onClick={() => studio.camera(cam === 'off')}>
          {cam === 'off' ? <VideoOff size={16} /> : <Video size={16} />}
          <span>{cam === 'off' ? 'Camera' : cam === 'starting' ? 'Starting' : s.face ? 'Face found' : 'No face'}</span>
        </button>
        <button type="button" className="source" aria-pressed={mic !== 'off'} aria-label="Microphone tracking" data-state={mic} data-tip={mic === 'off' ? 'Start microphone' : 'Stop microphone'} data-key={keys.mic || undefined} onClick={() => studio.mic(mic === 'off')}>
          {mic === 'off' ? <MicOff size={16} /> : <Mic size={16} />}
          <span>{mic === 'starting' ? 'Starting' : 'Mic'}</span>
          {mic === 'on' && <i className="level" style={{ '--level': s.level } as CSSProperties} />}
        </button>
        <button type="button" className="source" aria-haspopup="dialog" aria-label="iPhone tracking in Face Lab" data-state={s.phoneTracking ? 'on' : 'off'} data-tip={s.phoneTracking ? 'iPhone is driving the face. Open Face Lab' : 'Connect an iPhone in Face Lab'} onClick={() => studio.openLab()}>
          <Smartphone size={16} /><span>iPhone</span>
        </button>
      </div>

      <div className="capture">
        <Button tone="quiet" icon={Camera} tip="Take a photo" hotkey={keys.photo} disabled={!s.ready} onClick={() => studio.photo()} />
        <button type="button" className="btn output" aria-pressed={s.output} aria-label="Clean output window" disabled={!s.ready} data-tip={s.output ? 'Close the clean output window' : 'Open a clean window to capture in OBS'} data-key={keys.output || undefined} onClick={() => studio.output()}><AppWindow size={16} strokeWidth={1.9} /><span>Output</span></button>
        <button type="button" className="record" aria-pressed={s.recording} aria-label={s.recording ? 'Stop recording' : 'Record'} disabled={!s.ready} data-tip={s.recording ? 'Stop and save' : 'Record the stage'} data-key={keys.record || undefined} onClick={() => studio.record()}>
          <i /><span>{s.recording ? clock(s.seconds) : 'Record'}</span>
        </button>
      </div>
    </header>
  )
}
