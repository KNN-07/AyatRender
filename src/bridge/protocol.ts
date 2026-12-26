export type Data = Record<string, unknown>

export class ApiError extends Error {
  errorID: number
  constructor(errorID: number, message: string) {
    super(message)
    this.errorID = errorID
  }
}

export function check(ok: unknown, code: number, message: string): asserts ok {
  if (!ok) throw new ApiError(code, message)
}

export function object(value: unknown): value is Data {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function between(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

export function randomID() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')
}
