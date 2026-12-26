const NAMED: Record<string, string> = {
  Space: 'Space', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/',
}

/** Layout-independent key combo such as "Shift+1" or "A". Empty while only modifiers are held. */
export function comboFromEvent(e: Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string {
  if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'Dead', 'Unidentified'].includes(e.key) && !NAMED[e.code]) return ''
  const key = /^(Key|Digit)(.)$/.exec(e.code)?.[2] ?? NAMED[e.code] ?? (e.code || e.key)
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta', key].filter(Boolean).join('+')
}
