import { describe, expect, it } from 'vitest'
import { callableDefaultExport } from './diagram-renderers'

describe('callableDefaultExport', () => {
  const plot = (): string => 'drawn'

  it('takes a default that is already the function (Electron renderer build)', () => {
    expect(callableDefaultExport(plot, 'function-plot')).toBe(plot)
    expect(callableDefaultExport({ default: plot }, 'function-plot')).toBe(plot)
  })

  it('looks one default deeper when default is the whole module.exports (phone build)', () => {
    const moduleExports = { __esModule: true, Chart: class {}, default: plot }
    expect(callableDefaultExport({ default: moduleExports }, 'function-plot')).toBe(plot)
  })

  it('says what failed when nothing callable is there', () => {
    expect(() => callableDefaultExport({ default: { Chart: {} } }, 'function-plot')).toThrow(
      'function-plot did not load as a function'
    )
    expect(() => callableDefaultExport(undefined, 'function-plot')).toThrow(
      'function-plot did not load as a function'
    )
  })
})
