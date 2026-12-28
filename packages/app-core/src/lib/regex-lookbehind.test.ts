import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchUnlessAfter } from '@shared/match-unless-after'

const PACKAGES = resolve(__dirname, '../../..')
const SHIPPED = ['app-core', 'bridge-contract', 'portable-vault', 'shared-domain', 'shared-ui']

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

describe('regular expressions older Safaris can parse', () => {
  it('uses no lookbehind in code the phones and browsers load (zennotesios#136)', () => {
    const files = SHIPPED.flatMap((name) => sources(join(PACKAGES, name, 'src')))
    expect(files.length).toBeGreaterThan(300)
    const found = files.flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          /\(\?<[=!]/.test(line) && !/^\s*(?:\*|\/\/)/.test(line)
            ? [`${file.slice(PACKAGES.length + 1)}:${i + 1}`]
            : []
        )
    )
    expect(found).toEqual([])
  })

  it('matchUnlessAfter tries the next position after a match it refuses', () => {
    const at = (text: string, re: RegExp, before: RegExp): number[] =>
      matchUnlessAfter(text, re, before).map((match) => match.index)
    expect(at('$$ a $$', /\$\$/g, /\\/)).toEqual([0, 5])
    // `\$$$`: the escaped dollar is refused, the pair right behind it is not.
    expect(at('\\$$$', /\$\$/g, /\\/)).toEqual([2])
    expect(at('$a$$b$', /\$[^$]+\$/g, /\\/)).toEqual([0, 3])
  })
})
