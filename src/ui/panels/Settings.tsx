import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { studio } from '../../studio'
import type { PanelProps } from '../App'
import { Button, Section, Toggle } from '../controls'

function Copyable({ label, text }: { label: string; text: string }) {
  const [state, setState] = useState<'' | 'done' | 'failed'>('')
  useEffect(() => {
    if (!state) return
    const t = window.setTimeout(() => setState(''), 1800)
    return () => window.clearTimeout(t)
  }, [state])
  const copy = () => { (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => setState('done'), () => setState('failed')) }
  return (
    <div className="copyable"><span>{label}</span><code>{text}</code>
      <Button tone="quiet" icon={state === 'done' ? Check : Copy} aria-label={`Copy ${label.toLowerCase()}`} tip={state === 'done' ? 'Copied' : state === 'failed' ? 'Copy blocked, select the text' : 'Copy'} onClick={copy} />
    </div>
  )
}

const CONTROLS = [['Move', 'Drag', '← ↑ ↓ →'], ['Resize', 'Scroll or pinch', '+ −'], ['Rotate', '', '[ ]'], ['Reset', 'Double-click', '']]

export function SettingsPanel({ s, go }: PanelProps) {
  const { api } = s.settings
  return (
    <>
      <Section title="Plugins" action={api && <span className="status" data-on={s.apiConnected || undefined}>{s.apiConnected ? 'Bridge connected' : 'Waiting for bridge'}</span>}>
        <Toggle label="Allow local plugins" checked={api} onChange={on => studio.patch({ api: on })} tip="For plugins made for VTube Studio" />
        {api && (
          <>
            {!s.apiConnected && <p className="note">{window.ayatDesktop ? 'Enable Plugin bridge (local) in the AyatRender menu.' : 'Start the bridge from the AyatRender folder. It connects on its own.'}</p>}
            {!window.ayatDesktop && <Copyable label="Command" text="npm run bridge" />}
            <Copyable label="Address" text="ws://127.0.0.1:8001" />
          </>
        )}
      </Section>
      <Section title="Stage controls">
        <table className="controls-table"><thead><tr><th /><th>Pointer</th><th>Keys</th></tr></thead>
          <tbody>{CONTROLS.map(([what, pointer, keys]) => <tr key={what}><th scope="row">{what}</th><td>{pointer}</td><td>{keys && <kbd>{keys}</kbd>}</td></tr>)}</tbody>
        </table>
        <p className="note">Keys work while the stage has focus. Hold Shift for larger steps. <button type="button" onClick={() => go('hotkeys')}>Change hotkeys</button></p>
      </Section>
      <Section title="About">
        {window.ayatDesktop && <p className="note"><a href="https://ndi.video/" target="_blank" rel="noreferrer">NDI®</a> is a registered trademark of Vizrt NDI AB.</p>}
        <p className="note">Models are rendered by the Ayatsuri2D engine. <a href="/engine/Ayatsuri2D-LICENSE.txt" target="_blank" rel="noreferrer">Engine license</a></p>
      </Section>
    </>
  )
}
