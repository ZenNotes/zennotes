import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { windowFrameOptions } from './window-frame'

describe('windowFrameOptions', () => {
  it('keeps Linux windows square and leaves the others to the system', () => {
    expect(windowFrameOptions('linux')).toEqual({ roundedCorners: false })
    expect(windowFrameOptions('darwin')).toEqual({})
    expect(windowFrameOptions('win32')).toEqual({})
  })

  it('is on every window without a system title bar', () => {
    const source = readFileSync(path.join(__dirname, 'index.ts'), 'utf8')
    const frameless = source.match(/titleBarStyle:/g) ?? []
    expect(frameless.length).toBeGreaterThan(0)
    expect(source.match(/\.\.\.windowFrameOptions\(\),\r?\n\s+titleBarStyle:/g)).toHaveLength(frameless.length)
  })
})
