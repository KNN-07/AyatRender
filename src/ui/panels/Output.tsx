import { AppWindow, Camera, Circle, Square } from 'lucide-react'
import { studio } from '../../studio'
import type { PanelProps } from '../App'
import { Button, NumberInput, Section, Segmented, Select, Toggle } from '../controls'

const SIZES = [[1280, 720, '720p'], [1920, 1080, '1080p'], [2560, 1440, '1440p'], [3840, 2160, '4K'], [1080, 1920, 'Vertical'], [1080, 1080, 'Square']] as const

export function OutputPanel({ s, go }: PanelProps) {
  const { settings: set, recording } = s
  return (
    <>
      <Section title="Stream">
        <Button className="wide" tone={s.output ? 'plain' : 'accent'} icon={AppWindow} disabled={!s.ready} onClick={() => studio.output()}>{s.output ? 'Close output window' : 'Open output window'}</Button>
        <p className="note">Capture this window in OBS to stream the stage without controls. For chroma key, <button type="button" onClick={() => go('backdrop')}>pick a solid backdrop</button>.</p>
      </Section>
      <Section title="Record and photo">
        <div className="actions">
          <Button icon={recording ? Square : Circle} tone={recording ? 'danger' : 'plain'} disabled={!s.ready} onClick={() => studio.record()}>{recording ? 'Stop' : 'Record'}</Button>
          <Button icon={Camera} disabled={!s.ready} onClick={() => studio.photo()}>Photo</Button>
        </div>
        <Toggle label="Record microphone" checked={set.recordAudio} disabled={recording} onChange={recordAudio => studio.patch({ recordAudio })} tip="The microphone must be on" />
      </Section>
      <Section title="Quality">
        <Select label="Canvas" value={`${set.width}x${set.height}`} disabled={recording} onChange={v => { const [width, height] = v.split('x').map(Number); studio.patch({ width, height }) }}
          options={[...SIZES.map(([w, h, name]) => ({ value: `${w}x${h}`, label: `${name} · ${w} × ${h}` })), ...(SIZES.some(([w, h]) => w === set.width && h === set.height) ? [] : [{ value: `${set.width}x${set.height}`, label: `Custom · ${set.width} × ${set.height}` }])]} />
        <div className="range-pair"><span>Size</span>
          <NumberInput label="Canvas width" value={set.width} min={256} max={3840} step={2} disabled={recording} onChange={v => studio.patch({ width: Math.round(v / 2) * 2 })} /><i>×</i>
          <NumberInput label="Canvas height" value={set.height} min={256} max={3840} step={2} disabled={recording} onChange={v => studio.patch({ height: Math.round(v / 2) * 2 })} />
        </div>
        <Segmented titled label="Frame rate" value={set.fps} onChange={fps => { if (!recording) studio.patch({ fps }) }} options={[24, 30, 60].map(v => ({ value: v, label: `${v}` }))} />
        {recording && <p className="note">Quality is fixed until the recording stops.</p>}
      </Section>
    </>
  )
}
