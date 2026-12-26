import { useEffect, useRef, useState } from 'react'

type Tip = { text: string; key: string; x: number; y: number; side: 'right' | 'below' | 'above' }

/** One tooltip for the whole app. Any element opts in with data-tip, plus data-key for its shortcut. */
export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null)
  const timer = useRef(0)

  useEffect(() => {
    const show = (e: Event) => {
      const el = (e.target as Element | null)?.closest?.<HTMLElement>('[data-tip]')
      window.clearTimeout(timer.current)
      if (!el) return setTip(null)
      if (e.type === 'focusin' && !el.matches(':focus-visible')) return
      timer.current = window.setTimeout(() => {
        const text = el.dataset.tip
        if (!text || !el.isConnected) return
        const r = el.getBoundingClientRect()
        const rail = el.dataset.side === 'right' && window.innerWidth > 900
        const below = r.bottom + 46 < window.innerHeight
        setTip({
          text, key: el.dataset.key ?? '',
          side: rail ? 'right' : below ? 'below' : 'above',
          x: rail ? r.right + 8 : Math.min(window.innerWidth - 90, Math.max(90, r.left + r.width / 2)),
          y: rail ? r.top + r.height / 2 : below ? r.bottom + 8 : r.top - 8,
        })
      }, e.type === 'focusin' ? 120 : 420)
    }
    const hide = () => { window.clearTimeout(timer.current); setTip(null) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    document.addEventListener('pointerover', show)
    document.addEventListener('focusin', show)
    document.addEventListener('focusout', hide)
    document.addEventListener('pointerdown', hide)
    document.addEventListener('scroll', hide, true)
    document.addEventListener('keydown', onKey)
    return () => {
      hide()
      document.removeEventListener('pointerover', show)
      document.removeEventListener('focusin', show)
      document.removeEventListener('focusout', hide)
      document.removeEventListener('pointerdown', hide)
      document.removeEventListener('scroll', hide, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [])

  if (!tip) return null
  return (
    <div className="tooltip" data-side={tip.side} style={{ left: tip.x, top: tip.y }} aria-hidden="true">
      {tip.text}{tip.key && <kbd>{tip.key}</kbd>}
    </div>
  )
}
