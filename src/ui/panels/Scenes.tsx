import { useEffect, useState } from 'react'
import { Clapperboard, Download, Save, Upload } from 'lucide-react'
import { studio } from '../../studio'
import type { PanelProps } from '../App'
import { AssetTile, Button, FileButton, Section } from '../controls'

export function ScenesPanel({ s }: PanelProps) {
  const [name, setName] = useState(s.sceneName)
  useEffect(() => setName(s.sceneName), [s.sceneName])
  const clean = name.trim()
  return (
    <>
      <Section title="Save this look">
        <form className="save" onSubmit={e => { e.preventDefault(); if (clean) studio.saveScene(clean) }}>
          <input type="text" aria-label="Scene name" placeholder="Scene name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />
          <Button type="submit" tone="accent" icon={Save} disabled={!clean || !s.ready}>Save</Button>
        </form>
      </Section>
      <Section title="Saved scenes">
        {s.scenes.length ? (
          <div className="tiles two">
            {s.scenes.map(a => <AssetTile key={a.id} asset={a} icon={Clapperboard} selected={a.name === s.sceneName} onPick={() => studio.loadScene(a.id)} onDelete={() => studio.deleteAsset('scene', a.id)} />)}
          </div>
        ) : <p className="empty"><Clapperboard size={22} strokeWidth={1.5} />A scene keeps your model, backdrop, items and effects together. Name one above to save it.</p>}
      </Section>
      <Section title="Scene file">
        <div className="actions">
          <Button icon={Download} disabled={!s.ready} tip="Download this scene as .json" onClick={() => studio.exportScene()}>Export</Button>
          <FileButton icon={Upload} accept=".json,application/json" tip="Open a scene .json" onFiles={([f]) => studio.importScene(f)}>Import</FileButton>
        </div>
      </Section>
    </>
  )
}
