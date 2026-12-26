import type { Signals } from './types.ts'

type Expression = (values: Signals) => number
type Numeric = (...args: number[]) => number
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))

const functions: Record<string, Numeric> = {
  min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt, pow: Math.pow,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos,
  atan: Math.atan, atan2: Math.atan2, floor: Math.floor, ceil: Math.ceil,
  round: Math.round, sign: Math.sign, exp: Math.exp, log: Math.log,
  clamp: (x, lo, hi) => clamp(x, lo, hi),
  lerp: (a, b, t) => a + (b - a) * t,
  smoothstep: (lo, hi, x) => {
    const t = clamp((x - lo) / (hi - lo))
    return t * t * (3 - 2 * t)
  },
}

const binary: Record<string, [number, Numeric]> = {
  '||': [1, (a, b) => +(!!a || !!b)], '&&': [2, (a, b) => +(!!a && !!b)],
  '==': [3, (a, b) => +(a === b)], '!=': [3, (a, b) => +(a !== b)],
  '<': [4, (a, b) => +(a < b)], '>': [4, (a, b) => +(a > b)],
  '<=': [4, (a, b) => +(a <= b)], '>=': [4, (a, b) => +(a >= b)],
  '+': [5, (a, b) => a + b], '-': [5, (a, b) => a - b],
  '*': [6, (a, b) => a * b], '/': [6, (a, b) => a / b], '%': [6, (a, b) => a % b],
  '^': [7, Math.pow],
}

function finite(value: number) {
  if (!Number.isFinite(value)) throw Error('Result is not finite')
  return value
}

// Parse once on profile edits. Only numeric operations and own signal keys are accessible.
export function compile(source: string): Expression {
  if (source.length > 1024) throw Error('Formula exceeds 1024 characters')
  const tokens = source.match(/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*|<=|>=|==|!=|&&|\|\||\S/g) ?? []
  if (tokens.length > 256) throw Error('Formula exceeds 256 tokens')
  let pos = 0
  function accept(symbol: string) {
    if (tokens[pos] !== symbol) return false
    pos++
    return true
  }
  function expect(symbol: string) {
    if (!accept(symbol)) throw Error('Expected ' + symbol)
  }

  function primary(): Expression {
    if (accept('(')) {
      const result = expression()
      expect(')')
      return result
    }
    const token = tokens[pos++]
    if (!token) throw Error('Expected a value')
    if (token === '-' || token === '+' || token === '!') {
      const arg = expression(7)
      return s => token === '-' ? -arg(s) : token === '!' ? +!arg(s) : arg(s)
    }
    if (/^[.\d]/.test(token)) {
      const n = finite(Number(token))
      return () => n
    }
    if (!/^[a-z_]/i.test(token) || token in Object.prototype) throw Error('Unexpected ' + token)
    if (accept('(')) {
      if (!Object.hasOwn(functions, token)) throw Error('Unknown function ' + token)
      const fn = functions[token]
      const args = [expression()]
      while (accept(',')) args.push(expression())
      expect(')')
      if (token === 'min' || token === 'max' ? args.length < 2 : args.length !== fn.length)
        throw Error('Wrong argument count for ' + token)
      return s => finite(fn(...args.map(arg => arg(s))))
    }
    if (token === 'pi') return () => Math.PI
    if (token === 'e') return () => Math.E
    return s => {
      if (!Object.hasOwn(s, token)) throw Error('Unknown input ' + token)
      return finite(s[token])
    }
  }

  function expression(level = 0): Expression {
    let result = primary()
    while (Object.hasOwn(binary, tokens[pos])) {
      const op = tokens[pos]
      const [rank, fn] = binary[op]
      if (rank < level) break
      pos++
      const left = result
      const right = expression(op === '^' ? rank : rank + 1)
      if (op === '&&') result = s => +(!!left(s) && !!right(s))
      else if (op === '||') result = s => +(!!left(s) || !!right(s))
      else result = s => finite(fn(left(s), right(s)))
    }
    if (!level && accept('?')) {
      const condition = result
      const yes = expression()
      expect(':')
      const no = expression()
      return s => condition(s) ? yes(s) : no(s)
    }
    return result
  }

  const run = expression()
  if (pos !== tokens.length) throw Error('Unexpected ' + tokens[pos])
  return run
}
