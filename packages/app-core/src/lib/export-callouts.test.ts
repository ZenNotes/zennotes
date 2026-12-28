// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { openExportCallouts } from './export-callouts'

afterEach(() => document.body.replaceChildren())

describe('openExportCallouts', () => {
  it('opens folded callouts, nested ones too, and no other details', () => {
    document.body.innerHTML =
      '<details class="callout"><summary>a</summary><details class="callout"></details></details><details></details>'
    openExportCallouts(document)
    expect(Array.from(document.querySelectorAll('details')).map((el) => el.open)).toEqual([
      true,
      true,
      false
    ])
  })
})
