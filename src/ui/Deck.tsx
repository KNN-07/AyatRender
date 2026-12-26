import { Repeat } from 'lucide-react'
import { studio } from '../studio'
import type { StudioState } from '../contract'
import { Face, MotionGlyph } from './glyphs'

function Pad({ name, active, hotkey, onPress, children }: { name: string; active: boolean; hotkey?: string; onPress: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="pad" aria-pressed={active} onClick={onPress} title={name.length > 11 ? name : undefined}>
      {children}<span>{name}</span>{hotkey && <kbd aria-hidden="true">{hotkey.replace('Shift+', '⇧')}</kbd>}
    </button>
  )
}

export function Deck({ s }: { s: StudioState }) {
  const { expression, motion, loop } = s.scene, keys = s.shortcuts
  return (
    <section className="deck" aria-label="Performance">
      <div className="bank expressions" role="group" aria-labelledby="deck-expr">
        <h2 id="deck-expr">Expression</h2>
        <div className="pads">
          <Pad name="Neutral" active={s.ready && !expression} hotkey={keys.neutral} onPress={() => studio.expression('')}><Face name="" /></Pad>
          {s.expressions.filter(Boolean).map(name => (
            <Pad key={name} name={name} active={expression === name} hotkey={keys[`expression:${name}`]} onPress={() => studio.expression(expression === name ? '' : name)}><Face name={name} /></Pad>
          ))}
        </div>
      </div>
      <div className="bank motions" role="group" aria-labelledby="deck-motion">
        <h2 id="deck-motion">Motion</h2>
        <button type="button" className="loop" aria-pressed={loop} data-tip={loop ? 'Motions repeat until stopped' : 'Motions play once'} onClick={() => motion ? studio.motion(motion, !loop) : studio.scene({ loop: !loop })}><Repeat size={13} strokeWidth={2.2} />Loop</button>
        <div className="pads">
          {s.motions.filter(Boolean).map(name => (
            <Pad key={name} name={name} active={motion === name} hotkey={keys[`motion:${name}`]} onPress={() => motion === name ? studio.motion('') : studio.motion(name, loop)}><MotionGlyph name={name} /></Pad>
          ))}
          {s.ready && !s.motions.length && <p className="empty-line">This model has no motions.</p>}
        </div>
      </div>
    </section>
  )
}
