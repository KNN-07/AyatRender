import { rangeOf } from '../animation.ts'
import { between, check, object, type Data } from './protocol.ts'

type Values = Record<string, number>
type Injection = { client: number; value: number; weight: number; expires: number }

export type Channel = {
  name: string
  min: number
  max: number
  defaultValue: number
  addedBy: string
  owner: string
}
export class Signals {
  channels = new Map<string, Channel>()
  register(owner: string, data: Data, inputs: string[]) {
    const { parameterName: name, min, max, defaultValue, explanation } = data
    check(
      typeof name === 'string' && /^[a-zA-Z0-9]{4,32}$/.test(name) && !(name in Object.prototype),
      400,
      'Use 4–32 alphanumeric characters.',
    )
    check(
      explanation === undefined || (typeof explanation === 'string' && explanation.length < 256),
      401,
      'Invalid explanation.',
    )
    check(
      between(min, -1e6, 1e6) && between(max, -1e6, 1e6) && min < max && between(defaultValue, min, max),
      402,
      'Invalid parameter bounds or default.',
    )
    const existing = this.channels.get(name)
    check(existing ? existing.owner === owner : !inputs.includes(name), 403, 'Parameter already exists.')
    check(
      existing ||
        ([...this.channels.values()].filter((p) => p.owner === owner).length < 100 &&
          this.channels.size < 512),
      404,
      'Parameter limit reached.',
    )
    const addedBy = JSON.parse(owner)[0] as string
    this.channels.set(name, { name, min, max, defaultValue, addedBy, owner })
    return { parameterName: name }
  }
  remove(owner: string, data: Data) {
    const { parameterName: name } = data
    check(
      typeof name === 'string' && this.channels.get(name)?.owner === owner,
      410,
      'Only the creator can remove this custom parameter.',
    )
    this.channels.delete(name)
    this.overrides.delete(name)
    for (const entries of this.additions.values()) entries.delete(name)
    return { parameterName: name }
  }
  private raw: Values = {}
  private overrides = new Map<string, Injection>()
  private additions = new Map<number, Map<string, Injection>>()
  private faces = new Map<number, number>()

  disconnect(client: number) {
    for (const [id, entry] of this.overrides) {
      if (entry.client === client) this.overrides.delete(id)
    }
    this.additions.delete(client)
    this.faces.delete(client)
  }

  inject(client: number, data: Data, inputs: string[]) {
    const { parameterValues, faceFound, mode = 'set' } = data
    check(mode === 'set' || mode === 'add', 455, 'Expected set or add mode.')
    check(Array.isArray(parameterValues) && parameterValues.length > 0, 450, 'Missing parameter values.')
    check(faceFound === undefined || typeof faceFound === 'boolean', 451, 'Invalid faceFound.')
    const now = performance.now()
    const expires = now + 1000
    const pending = new Map<string, Injection>()
    for (const param of parameterValues) {
      check(
        object(param) &&
          typeof param.id === 'string' &&
          (inputs.includes(param.id) || this.channels.has(param.id)),
        453,
        'Unknown input.',
      )
      const { id, value, weight = 1 } = param
      check(between(value, -1e6, 1e6), 451, 'Invalid value.')
      check(between(weight, 0, 1), 452, 'Invalid weight.')
      const owner = this.overrides.get(id)
      check(
        mode === 'add' || !owner || owner.expires <= now || owner.client === client,
        454,
        'Another plugin controls this input.',
      )
      pending.set(id, { value, weight, client, expires })
    }

    // Validate the whole request before applying any part of it.
    const target = mode === 'set' ? this.overrides : (this.additions.get(client) ?? new Map())
    for (const [id, entry] of pending) target.set(id, entry)
    if (mode === 'add') this.additions.set(client, target)
    if (faceFound === true) this.faces.set(client, expires)
    if (faceFound === false) this.faces.delete(client)
    return {}
  }

  faceFound() {
    const now = performance.now()
    return [...this.faces.values()].some((expires) => expires > now)
  }

  sample(inputs: Values) {
    if (this.channels.size) {
      inputs = { ...inputs }
      for (const channel of this.channels.values())
        inputs[channel.name] = inputs[channel.name] ?? channel.defaultValue
    }
    this.raw = inputs
    if (!this.overrides.size && !this.additions.size) return inputs
    const merged = { ...inputs }
    const now = performance.now()
    for (const [id, entry] of this.overrides) {
      if (entry.expires <= now) this.overrides.delete(id)
      else merged[id] = entry.value * entry.weight + (inputs[id] ?? 0) * (1 - entry.weight)
    }
    for (const [client, entries] of this.additions) {
      for (const [id, entry] of entries) {
        if (entry.expires <= now) entries.delete(id)
        else merged[id] = (merged[id] ?? 0) + entry.value
      }
      if (!entries.size) this.additions.delete(client)
    }
    return merged
  }

  parameters(inputs: string[]) {
    const values = this.sample(this.raw)
    return [...new Set([...inputs, ...this.channels.keys()])].map((name) => {
      const custom = this.channels.get(name)
      if (custom) {
        const { min, max, defaultValue, addedBy } = custom
        return { name, min, max, defaultValue, addedBy, value: values[name] ?? defaultValue }
      }
      const [min, max] = rangeOf(name)
      const defaultValue = name.startsWith('EyeOpen') ? 1 : name.startsWith('Brow') ? 0.5 : 0
      return { name, min, max, defaultValue, value: values[name] ?? defaultValue, addedBy: 'AyatRender' }
    })
  }
}
