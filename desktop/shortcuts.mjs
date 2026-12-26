// Match the physical-key names emitted by src/ui/combo.ts. Pass only known
// accelerators to the native parser, including when loading an old session.
const binding = /^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?([A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Space|Enter|Arrow(?:Up|Right|Down|Left))$/
const reserved = [
  /^(Ctrl|Meta)\+(Shift\+)?[ACFHNOPQRSTVWXYZ]$/,
  /^(Ctrl|Meta|Alt|Shift\+Meta)\+(Space|Enter|Arrow\w+)$/,
  /^Alt\+(Shift\+)?F4$/, /^Ctrl\+F4$/, /^Ctrl\+Alt\+F\d+$/,
  /^Meta\+([0-9BDEGIKLMU]|F\d+)$/, /^Shift\+Meta\+([345S]|Arrow\w+)$/,
  /^Ctrl\+Alt\+(Arrow\w+|T)$/,
]

export function accelerator(combo) {
  const match = binding.exec(combo)
  if (!match || !(match[1] || match[2] || match[4])) return
  if (reserved.some(pattern => pattern.test(combo))) return
  return combo.replace('Arrow', '').replace('Meta+', 'Super+')
}

export function registerShortcuts(api, bindings, send) {
  const active = []
  const skipped = []
  for (const [id, combo] of Object.entries(bindings)) {
    if (!combo || !/^(Ctrl|Alt|(?:Shift\+)?Meta)\+/.test(combo)) continue
    const key = accelerator(combo)
    if (key && active.length < 64 && !active.includes(combo)) {
      try {
        if (api.register(key, () => send(id))) {
          active.push(combo)
          continue
        }
      } catch {
        // Some platforms throw instead of returning false for unavailable keys.
      }
    }
    skipped.push(combo)
  }
  return { active, skipped }
}

export function validBindings(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length <= 512 &&
    Object.entries(value).every(([id, combo]) =>
      id.length > 0 && id.length <= 256 && typeof combo === 'string' && combo.length <= 40)
}
