import type { ReactNode } from 'react'

/** Brand mark: a fox ear that is also a peak and an A, with the sun setting in its notch. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M13.2 4.6c1.2-2.3 4.4-2.3 5.6 0l10.4 20.2c1 2-.4 4.2-2.6 4.2h-3.1a7.6 7.6 0 0 0-15 0H5.4c-2.2 0-3.6-2.2-2.6-4.2Z" fill="var(--accent)" />
      <path d="M11.6 29a4.5 4.5 0 0 1 8.8 0Z" fill="var(--text)" />
    </svg>
  )
}

const HEAD = 'M7 20 5.6 5.6C5.5 4 6.8 3.5 8 4.3l7 5.2a19 19 0 0 1 10 0l7-5.2c1.2-.8 2.5-.3 2.4 1.3L33 20l3.2 5.4-4.7 1.3C28.5 32 24.5 35 20 35s-8.5-3-11.5-8.3l-4.7-1.3Z'

const FACES: Record<string, ReactNode> = {
  neutral: <><g className="ink"><circle cx="14.7" cy="20" r="1.7" /><circle cx="25.3" cy="20" r="1.7" /></g><path d="M18 26h4" /></>,
  happy: <><path d="M12 20.800c.8-2.6 4.2-2.6 5 0M23 20.800c.8-2.6 4.2-2.6 5 0" /><path className="ink" d="M16.5 24.500h7c0 5-7 5-7 0Z" /></>,
  wink: <><circle className="ink" cx="14.7" cy="20" r="1.7" /><path d="M23 20.400c1.4 1.2 3.6 1.2 5 0M17 25c1 2.2 5 2.2 6 0" /></>,
  surprise: <><circle cx="14.5" cy="19.5" r="2.6" /><circle cx="25.5" cy="19.5" r="2.6" /><ellipse className="ink" cx="20" cy="27" rx="1.7" ry="2.2" /></>,
  sleepy: <><path d="M12 19.500c.8 2 4.2 2 5 0M23 19.500c.8 2 4.2 2 5 0" /><circle className="ink" cx="20" cy="26.5" r="1.3" /></>,
  angry: <><path d="m12 16.5 5 2.200M28 16.500l-5 2.200M17 27.500c1-2 5-2 6 0" /><g className="ink"><circle cx="15" cy="21.2" r="1.6" /><circle cx="25" cy="21.2" r="1.6" /></g></>,
  sad: <><path d="m12 18 4.5-2M28 18l-4.5-2M17.5 27.500c.8-1.6 4.2-1.6 5 0" /><g className="ink"><circle cx="14.8" cy="20.8" r="1.6" /><circle cx="25.2" cy="20.8" r="1.6" /><path d="M27 23.500c1.6 2.2 1.3 3.7 0 3.700s-1.6-1.5 0-3.700Z" /></g></>,
  blush: <><path d="M12.5 19.500c.8-2.2 3.6-2.2 4.4 0M23.1 19.500c.8-2.2 3.6-2.2 4.4 0M17.4 25c.6 1.5 2.2 1.5 2.6 0 .4 1.5 2 1.5 2.6 0" /><g className="cheek"><ellipse cx="12.6" cy="23.5" rx="2.5" ry="1.5" /><ellipse cx="27.4" cy="23.5" rx="2.5" ry="1.5" /></g></>,
}
/* Imported models bring their own expression names; those get a neutral star instead of a guessed face. */
const CUSTOM = <path className="ink" d="m20 15.5 1.7 3.9 4.2.4-3.2 2.8 1 4.2-3.7-2.2-3.7 2.2 1-4.2-3.2-2.8 4.2-.4Z" />

export function Face({ name, size = 44 }: { name: string; size?: number }) {
  return (
    <svg className="glyph" width={size} height={size} viewBox="0 0 40 38" aria-hidden="true">
      <path className="head" d={HEAD} />
      {FACES[name.toLowerCase() || 'neutral'] ?? CUSTOM}
    </svg>
  )
}

const TRAILS: Record<string, string> = {
  nod: 'M36.5 12v13m-2-2.3 2 2.3 2-2.300M34.5 14.300l2-2.3 2 2.3',
  shake: 'M13 36.500h14m-2.3-2 2.3 2-2.3 2M15.3 34.500l-2.3 2 2.3 2',
  bounce: 'M12 37h16M15 34.500h10',
  sway: 'M10 35.500c6 3 14 3 20 0m-3-.8 3 .8-.8 2.9',
}

export function MotionGlyph({ name, size = 44 }: { name: string; size?: number }) {
  const key = name.toLowerCase()
  return (
    <svg className="glyph" data-motion={key in TRAILS ? key : 'custom'} width={size} height={size} viewBox="0 0 40 40" aria-hidden="true">
      <g className="actor" transform="translate(4 2) scale(.8)">
        <g className="performer"><path className="head" d={HEAD} /><g className="ink"><circle cx="14.7" cy="20" r="1.8" /><circle cx="25.3" cy="20" r="1.8" /></g></g>
      </g>
      <path className="trail" d={TRAILS[key] ?? 'M33 13l5 4-5 4'} />
    </svg>
  )
}
