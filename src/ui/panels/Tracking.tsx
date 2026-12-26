import { useState } from 'react'
import type { CSSProperties } from 'react'
import { ArrowRight, Crosshair, Eye, EyeOff, Mic, RotateCcw, Smartphone, Video } from 'lucide-react'
import { useLab } from '../../lab/index'
import { studio } from '../../studio'
import type { StudioState } from '../../contract'
import type { PanelProps } from '../App'
import { Button, Section, Select, Slider, Toggle } from '../controls'

const attachPreview = (el: HTMLVideoElement | null) => { studio.preview(el) }

const deviceOptions = (s: StudioState, kind: 'camera' | 'mic') => [
  { value: '', label: kind === 'camera' ? 'Default camera' : 'Default microphone' },
  ...s.devices.filter(d => d.kind === kind && d.id).map((d, i) => ({ value: d.id, label: d.label || `${kind === 'camera' ? 'Camera' : 'Microphone'} ${i + 1}` })),
]

function LabLink({ live }: { live: boolean }) {
  const { settings, usb, activeTransport } = useLab()
  const cable = settings.source === 'phone' && settings.transport !== 'wifi'
  const path = settings.source !== 'phone' || !activeTransport ? '' : activeTransport === 'usb' ? ' over USB' : ' over Wi-Fi'
  const text = live ? `iPhone is driving the face${path}`
    : cable && usb === 'waiting' ? 'Phone found. Tap Start in AyatLink'
    : cable && usb === 'connected' ? 'USB connected. No face in view'
    : window.ayatDesktop && cable && usb === 'searching' ? 'Plug in an iPhone to track with it'
    : 'iPhone tracking and curves'
  return (
    <button type="button" className="lab-link" aria-haspopup="dialog" data-live={live || undefined} onClick={() => studio.openLab()}>
      <Smartphone size={24} strokeWidth={1.5} />
      <span><b>Face Lab</b><span>{text}</span></span>
      <ArrowRight size={17} />
    </button>
  )
}

export function TrackingPanel({ s, go }: PanelProps) {
  const { settings: set } = s
  const [showSelf, setShowSelf] = useState(true)
  const live = s.camera !== 'off'
  const tracked = s.face || s.phoneTracking
  return (
    <>
      <LabLink live={s.phoneTracking} />

      <Section title="Camera" action={live && <Button tone="quiet" icon={showSelf ? Eye : EyeOff} tip={showSelf ? 'Hide my video' : 'Show my video'} onClick={() => setShowSelf(!showSelf)} />}>
        {live && (
          <div className="self" data-mirror={set.mirrorTracking || undefined}>
            {showSelf ? <video ref={attachPreview} muted playsInline autoPlay aria-label="Your camera" /> : <p>Video hidden</p>}
            <div className="found">
              <span data-on={s.face || undefined}>{s.camera === 'starting' ? 'Starting camera' : s.face ? 'Face found' : 'Looking for a face'}</span>
              {set.hands && s.camera === 'on' && <span data-on={s.hand || undefined}>{s.hand ? 'Hand found' : 'No hands'}</span>}
            </div>
          </div>
        )}
        <Button className="wide" tone={live ? 'plain' : 'accent'} icon={Video} onClick={() => studio.camera(!live)}>{live ? 'Stop camera' : 'Start camera'}</Button>
        {!live && <p className="note">Video is processed on this device and never uploaded.</p>}
        <Select label="Device" value={set.cameraId} options={deviceOptions(s, 'camera')} onChange={cameraId => studio.patch({ cameraId })} />
        <Toggle label="Track hands" checked={set.hands} onChange={hands => studio.patch({ hands })} />
        <Toggle label="Mirror movement" checked={set.mirrorTracking} onChange={mirrorTracking => studio.patch({ mirrorTracking })} tip="The model moves like your reflection" />
      </Section>

      <Section title="Response">
        <Button className="wide" icon={Crosshair} disabled={!tracked} tip="Look straight ahead, then press" hotkey={s.shortcuts.calibrate} onClick={() => studio.calibrate()}>Set resting pose</Button>
        <Slider label="Sensitivity" value={set.sensitivity} min={0} max={3} step={0.05} factor={100} unit="%" initial={1} onChange={sensitivity => studio.patch({ sensitivity })} />
        <Slider label="Smoothing" value={set.smoothing} min={0} max={1} step={0.01} factor={100} unit="%" onChange={smoothing => studio.patch({ smoothing })} />
        <button type="button" className="text-link" onClick={() => go('mapping')}>Choose what each movement drives<ArrowRight size={14} /></button>
      </Section>

      <Section title="Microphone">
        <Button className="wide" tone={s.mic === 'off' ? 'accent' : 'plain'} icon={Mic} onClick={() => studio.mic(s.mic === 'off')}>{s.mic === 'off' ? 'Start microphone' : s.mic === 'starting' ? 'Starting microphone' : 'Stop microphone'}</Button>
        <div className="meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.level * 100)} data-off={s.mic !== 'on' || undefined}><i style={{ '--level': s.level } as CSSProperties} /></div>
        <Select label="Device" value={set.micId} options={deviceOptions(s, 'mic')} onChange={micId => studio.patch({ micId })} />
        <Slider label="Gain" value={set.micGain} min={0} max={3} step={0.05} factor={100} unit="%" initial={1} onChange={micGain => studio.patch({ micGain })} />
      </Section>

      <button type="button" className="text-link" onClick={() => studio.refreshDevices()}><RotateCcw size={14} />Refresh device list</button>
    </>
  )
}
