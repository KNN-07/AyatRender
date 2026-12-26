import { useId, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { AppWindow, Camera, Circle, Layers2, Network, Square, TriangleAlert, Webcam } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { OutputKind } from '../../contract'
import { studio } from '../../studio'
import type { PanelProps } from '../App'
import { Button, NumberInput, Section, Segmented, Select, Toggle } from '../controls'
import '../broadcast.css'

const SIZES = [[1280, 720, '720p'], [1920, 1080, '1080p'], [2560, 1440, '1440p'], [3840, 2160, '4K'], [1080, 1920, 'Vertical'], [1080, 1080, 'Square']] as const
const STATUS = { off: 'Off', starting: 'Starting', live: 'Live', stopping: 'Stopping', error: 'Failed' } as const
const DEVICE = 'auto|/dev/video[0-9]+'
const NDI_NAME = String.raw`[^\\\/:*?"<>\|]+`

type BroadcastProps = {
  s: PanelProps['s']; kind: OutputKind; title: string; icon: LucideIcon; about: ReactNode; setup: ReactNode
  /** Label of the editable target. Without one, the output picks its own. */
  field?: string; hint?: string; pattern?: string; fallback: string; children?: ReactNode
}

function Broadcast({ s, kind, title, icon: Icon, about, setup, field, hint, pattern, fallback, children }: BroadcastProps) {
  const { status, name, error, fps } = s.outputs[kind]
  const [draft, setDraft] = useState(() => name && (!pattern || RegExp(`^(${pattern})$`).test(name)) ? name : fallback)
  const id = useId()
  const active = status === 'starting' || status === 'live' || status === 'stopping'
  const failed = status === 'error'
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (active) studio.stopOutput(kind)
    else studio.startOutput(kind, field ? draft.trim() || fallback : fallback)
  }
  return (
    <li className="broadcast" data-state={status}>
      <form aria-labelledby={`${id}-title`} onSubmit={submit}>
        <header>
          <Icon size={17} strokeWidth={1.8} />
          <h4 id={`${id}-title`}>{title}</h4>
          {status === 'live' && fps > 0 && <span className="rate">{Math.round(fps)} fps</span>}
          <span className="state" role="status">{STATUS[status]}</span>
        </header>
        <p className="note" id={`${id}-about`}>{about}</p>
        <div className="save">
          {field && <input type="text" aria-label={field} aria-describedby={`${id}-about`} value={active ? name || draft : draft} placeholder={fallback} pattern={pattern} title={pattern && hint} maxLength={64} spellCheck={false} autoComplete="off" disabled={active} onChange={e => setDraft(e.target.value)} />}
          <Button type="submit" className={field ? '' : 'wide'} aria-label={`${active ? 'Stop' : failed ? 'Try again:' : 'Start'} ${title}`} disabled={status === 'stopping' || (!active && !s.ready)}>
            {active ? 'Stop' : failed ? 'Try again' : 'Start'}
          </Button>
        </div>
        {failed && <p className="fault" role="alert"><TriangleAlert size={15} /><span>{error || 'This output stopped. Check the setup below, then try again.'}</span></p>}
        {status === 'live' && !field && name && name !== fallback && <p className="note">Choose <b>{name}</b> as the camera in your other app.</p>}
        <details key={String(failed)} open={failed}><summary>Setup</summary><div className="note">{setup}</div></details>
        {children}
      </form>
    </li>
  )
}

function Broadcasts({ s }: Pick<PanelProps, 's'>) {
  const linux = s.platform === 'linux'
  return (
    <Section title="Send to other apps">
      <p className="note">Video only. Send your microphone from the app that receives it.</p>
      <ul className="broadcasts">
        <Broadcast s={s} kind="camera" title="Virtual camera" icon={Webcam} fallback="auto"
          about="Use your avatar as a webcam in calls. Transparent areas turn black."
          field={linux ? 'Virtual camera device' : undefined} hint={linux ? 'Enter auto or a device such as /dev/video2' : undefined} pattern={linux ? DEVICE : undefined}
          setup={linux
            ? <><p>Use a writable v4l2loopback camera. For example, on a system with the driver installed and video2 free, an administrator can run</p><code>sudo modprobe v4l2loopback devices=1 video_nr=2 card_label=AyatRender exclusive_caps=1</code><p>Leave the device on auto, or enter /dev/video2.</p></>
            : s.platform === 'darwin'
              ? <p>Enable OBS Virtual Camera, start it once and stop it. Set AYAT_CAMERA_PYTHON to a Python environment with pyvirtualcam and NumPy before opening AyatRender.</p>
              : <p>Install the OBS Virtual Camera component. Stop the virtual camera in OBS before starting it here.</p>} />
        {s.platform === 'win32'
          ? <Broadcast s={s} kind="spout" title="Spout2" icon={Layers2} fallback="AyatRender" field="Spout2 sender name"
            about="Send to apps on this PC. Keeps transparency."
            setup={<p>In OBS, install the Spout2 plugin and add a Spout2 Capture source. Then pick this name.</p>} />
          : <li className="broadcast" data-state="unavailable"><header><Layers2 size={17} strokeWidth={1.8} /><h4>Spout2</h4><span className="state">Windows only</span></header></li>}
        <Broadcast s={s} kind="ndi" title="NDI®" icon={Network} fallback="AyatRender" field="NDI source name" pattern={NDI_NAME} hint={'Avoid \\ / : * ? " < > |'}
          about="Send over your network. Keeps transparency. Once started, anyone on the network can see this video, so use one you trust."
          setup={<p>Install the NDI 6 runtime from <a href="https://ndi.video/" target="_blank" rel="noreferrer">ndi.video</a>, then restart AyatRender. The receiving app needs NDI support too. If the source is missing there, check the firewall on both computers.</p>}>
          <p className="legal">NDI® is a registered trademark of Vizrt NDI AB. <a href="https://ndi.video/" target="_blank" rel="noreferrer">ndi.video</a></p>
        </Broadcast>
      </ul>
    </Section>
  )
}

export function OutputPanel({ s, go }: PanelProps) {
  const { settings: set, recording } = s
  const desktop = s.platform !== 'web'
  const sending = Object.values(s.outputs).some(o => o.status === 'starting' || o.status === 'live' || o.status === 'stopping')
  const locked = recording || sending
  return (
    <>
      {desktop && <Broadcasts s={s} />}
      <Section title="Stream">
        <Button className="wide" tone={s.output ? 'plain' : 'accent'} icon={AppWindow} disabled={!s.ready} onClick={() => studio.output()}>{s.output ? 'Close output window' : 'Open output window'}</Button>
        <p className="note">Capture this window in OBS to stream the stage without controls. For chroma key, <button type="button" onClick={() => go('backdrop')}>pick a solid backdrop</button>.</p>
        {!desktop && <p className="note">After adding the window in OBS, choose Start Virtual Camera for video calls. For direct video outputs, use AyatRender Desktop.</p>}
      </Section>
      <Section title="Record and photo">
        <div className="actions">
          <Button icon={recording ? Square : Circle} tone={recording ? 'danger' : 'plain'} disabled={!s.ready} onClick={() => studio.record()}>{recording ? 'Stop' : 'Record'}</Button>
          <Button icon={Camera} disabled={!s.ready} onClick={() => studio.photo()}>Photo</Button>
        </div>
        <Toggle label="Record microphone" checked={set.recordAudio} disabled={recording} onChange={recordAudio => studio.patch({ recordAudio })} tip="The microphone must be on" />
      </Section>
      <Section title="Quality">
        <fieldset className="quality" disabled={locked} aria-label="Canvas quality" aria-describedby={locked ? 'quality-lock' : undefined}>
          <Select label="Canvas" value={`${set.width}x${set.height}`} onChange={v => { const [width, height] = v.split('x').map(Number); studio.patch({ width, height }) }}
            options={[...SIZES.map(([w, h, name]) => ({ value: `${w}x${h}`, label: `${name} · ${w} × ${h}` })), ...(SIZES.some(([w, h]) => w === set.width && h === set.height) ? [] : [{ value: `${set.width}x${set.height}`, label: `Custom · ${set.width} × ${set.height}` }])]} />
          <div className="range-pair"><span>Size</span>
            <NumberInput label="Canvas width" value={set.width} min={256} max={3840} step={2} onChange={v => studio.patch({ width: Math.round(v / 2) * 2 })} /><i>×</i>
            <NumberInput label="Canvas height" value={set.height} min={256} max={3840} step={2} onChange={v => studio.patch({ height: Math.round(v / 2) * 2 })} />
          </div>
          <Segmented titled label="Frame rate" value={set.fps} onChange={fps => studio.patch({ fps })} options={[24, 30, 60].map(v => ({ value: v, label: `${v}` }))} />
        </fieldset>
        {locked && <p className="note" id="quality-lock">{recording && sending ? 'Quality is fixed until the recording and every video output stop.' : recording ? 'Quality is fixed until the recording stops.' : 'Quality is fixed until every video output stops.'}</p>}
      </Section>
    </>
  )
}
