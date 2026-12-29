// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { EXPORT_GRAPH_MAX_HEIGHT_PX, fitExportGraphs } from './export-graphs'

function zoomOf(className: string, height: number): number {
  document.body.innerHTML = `<div class="${className}" style="width: 560px; height: ${height}px"></div>`
  fitExportGraphs(document)
  const host = document.body.firstElementChild as HTMLElement
  expect(host.style.height).toBe(`${height}px`)
  return Number(host.style.getPropertyValue('zoom') || 1)
}

afterEach(() => document.body.replaceChildren())

describe('fitExportGraphs', () => {
  it.each(['zen-jxg-host', 'zen-function-plot-host'])('scales a tall %s to one page', (name) => {
    expect(zoomOf(name, 1200) * 1200).toBeCloseTo(EXPORT_GRAPH_MAX_HEIGHT_PX)
  })

  it('leaves a graph that fits, and anything else, at its own size', () => {
    expect(zoomOf('zen-function-plot-host', 320)).toBe(1)
    expect(zoomOf('zen-jxg-host', EXPORT_GRAPH_MAX_HEIGHT_PX)).toBe(1)
    expect(zoomOf('other', 1200)).toBe(1)
  })
})
