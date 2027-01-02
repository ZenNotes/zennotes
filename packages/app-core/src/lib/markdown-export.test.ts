import { describe, expect, it } from 'vitest'
import { embedsVaultFiles } from './markdown-export'

describe('embedsVaultFiles', () => {
  it.each([
    ['![chart](attachements/chart.png)'],
    ['![chart](<my files/chart 1.png> "Chart")'],
    ['![[chart.png|300]]'],
    ['![[sketch.excalidraw]]'],
    ['<img alt="a chart" src="attachements/chart.png" width="300">'],
    ['text\n\n![[Another note]]']
  ])('sees a file the exported copy cannot show: %s', (markdown) => {
    expect(embedsVaultFiles(markdown)).toBe(true)
  })

  it.each([
    ['# Plain\n\nA [[wikilink]] and a [link](other.md).'],
    ['![badge](https://example.com/badge.svg)'],
    ['![dot](data:image/gif;base64,R0lGODlhAQABAAAAACw=)'],
    ['<img src="https://example.com/badge.svg">'],
    ['<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'],
    ['`![[chart.png]]`'],
    ['```\n![chart](chart.png)\n```'],
    ['']
  ])('leaves a note alone that travels whole: %s', (markdown) => {
    expect(embedsVaultFiles(markdown)).toBe(false)
  })
})
