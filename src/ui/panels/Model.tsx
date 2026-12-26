import { FolderOpen, PersonStanding, Upload } from 'lucide-react'
import { studio } from '../../studio'
import type { PanelProps } from '../App'
import { AssetTile, FileButton, Section, Toggle } from '../controls'

export function ModelPanel({ s }: PanelProps) {
  const { settings } = s
  const busy = !!s.loading
  return (
    <>
      <Section title="Library">
        <div className="tiles two">
          {s.models.map(m => <AssetTile key={m.id} asset={m} icon={PersonStanding} shape="portrait" selected={m.id === s.scene.model} onPick={() => studio.model(m.id)} onDelete={() => studio.deleteAsset('model', m.id)} />)}
        </div>
        <div className="actions">
          <FileButton icon={Upload} accept=".zip,.aom" disabled={busy} tip="Import a .zip or .aom model" onFiles={f => studio.importModel(f)}>Import file</FileButton>
          <FileButton icon={FolderOpen} folder disabled={busy} tip="Import an unpacked model folder" onFiles={f => studio.importModel(f)}>Folder</FileButton>
        </div>
      </Section>
      <Section title="Life">
        <Toggle label="Idle movement" checked={settings.idle} onChange={idle => studio.patch({ idle })} tip="Gentle breathing and sway" />
        <Toggle label="Auto blink" checked={settings.autoBlink} onChange={autoBlink => studio.patch({ autoBlink })} />
        <Toggle label="Look at cursor" checked={settings.followMouse} onChange={followMouse => studio.patch({ followMouse })} />
        <Toggle label="Physics" checked={settings.physics} onChange={physics => studio.patch({ physics })} tip="Hair, ears and clothing follow through" />
      </Section>
    </>
  )
}
