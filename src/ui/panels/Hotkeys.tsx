import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Play, X } from 'lucide-react'
import { studio } from '../../studio'
import type { StudioState } from '../../contract'
import type { PanelProps } from '../App'
import { comboFromEvent } from '../combo'
import { Button, SearchField, Section } from '../controls'

const GROUPS: Record<string, string> = { expression: 'Expressions', motion: 'Motions', scene: 'Scenes', item: 'Items', model: 'Models', background: 'Backdrops' }
const groupOf = (id: string) => GROUPS[/^(\w+)[:/.]/.exec(id)?.[1] ?? ''] ?? 'Studio'

export function HotkeysPanel({ s }: PanelProps) {
  const [query, setQuery] = useState('')
  const [listening, setListening] = useState('')
  const [moved, setMoved] = useState('')
  const q = query.trim().toLowerCase()
  const groups = new Map<string, StudioState['actions']>()
  for (const a of s.actions) {
    if (q && !`${a.name} ${s.shortcuts[a.id] ?? ''}`.toLowerCase().includes(q)) continue
    const g = groupOf(a.id)
    groups.set(g, [...groups.get(g) ?? [], a])
  }

  const capture = (id: string) => (e: KeyboardEvent<HTMLButtonElement>) => {
    if (listening !== id || e.key === 'Tab') return
    // Keep the pressed combo from also triggering the action it is bound to right now.
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Escape') return setListening('')
    if (e.key === 'Backspace' || e.key === 'Delete') { studio.shortcut(id, ''); return setListening('') }
    const combo = comboFromEvent(e.nativeEvent)
    if (!combo || e.repeat) return
    const taken = s.actions.find(a => a.id !== id && s.shortcuts[a.id] === combo)
    if (taken) studio.shortcut(taken.id, '')
    setMoved(taken ? `${combo} was moved from ${taken.name}.` : '')
    studio.shortcut(id, combo)
    setListening('')
  }

  return (
    <>
      <SearchField label="Find an action or key" value={query} onChange={setQuery} />
      <p className="note" role="status">{moved || (listening ? 'Press a key. Esc cancels, Backspace clears.' : 'Select a key to change it.')}</p>
      {[...groups].map(([title, actions]) => (
        <Section key={title} title={title}>
          <ul className="hotkeys">
            {actions.map(a => {
              const combo = s.shortcuts[a.id], on = listening === a.id
              return (
                <li key={a.id}>
                  <span className="name">{a.name}</span>
                  <Button tone="quiet" icon={Play} tip="Run now" aria-label={`Run ${a.name}`} onClick={() => studio.run(a.id)} />
                  {combo && !on && <Button tone="quiet" icon={X} tip="Clear key" aria-label={`Clear key for ${a.name}`} onClick={() => studio.shortcut(a.id, '')} />}
                  <button type="button" className="key" data-listening={on || undefined} data-empty={!combo || undefined} aria-label={`${a.name}: ${on ? 'press a key' : combo || 'no key'}`}
                    onKeyDown={capture(a.id)} onKeyUp={e => { if (on) e.preventDefault() }} onBlur={() => { if (on) setListening('') }}
                    onClick={e => { e.stopPropagation(); e.currentTarget.focus(); setMoved(''); setListening(on ? '' : a.id) }}>
                    {on ? 'Press key' : combo || 'Set key'}
                  </button>
                </li>
              )
            })}
          </ul>
        </Section>
      ))}
      {!groups.size && <p className="empty">{s.actions.length ? 'Nothing matches.' : 'Actions appear once the model has loaded.'}</p>}
    </>
  )
}
