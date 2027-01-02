// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it } from 'vitest'
import type { NoteContent } from '@shared/ipc'
import { useStore } from '../store'
import { NoteStatsLabel } from './NoteStatsLabel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const note = { path: 'Count.md', title: 'Count', body: 'alpha beta gamma', wikilinks: [] } as unknown as NoteContent

afterEach(() => useStore.setState({ editorSelectionWords: null }))

it('says the selection in the active pane only, to the eye and to a screen reader', () => {
  useStore.setState({ notes: [], editorSelectionWords: 2 })
  const host = document.createElement('div')
  const root = createRoot(host)
  const label = (): HTMLElement => host.querySelector<HTMLElement>('[data-note-stats]')!

  act(() => root.render(createElement(NoteStatsLabel, { note, active: true })))
  expect(label().textContent).toBe('2 of 3 words')
  expect(label().getAttribute('aria-label')).toMatch(/^2 of 3 words, /)

  act(() => root.render(createElement(NoteStatsLabel, { note, active: false })))
  expect(label().textContent).toBe('3 words')
  expect(label().getAttribute('aria-label')).toMatch(/^3 words, /)

  act(() => root.unmount())
})

it('keeps the room of its longest text, so a selection moves nothing beside it', () => {
  useStore.setState({ notes: [], editorSelectionWords: null })
  const host = document.createElement('div')
  const root = createRoot(host)
  const widest = (): string | undefined => host.querySelector<HTMLElement>('[data-word-count]')?.dataset.widest

  act(() => root.render(createElement(NoteStatsLabel, { note, active: true })))
  expect(widest()).toBe('3 of 3 words')
  act(() => useStore.getState().setEditorSelectionWords(1))
  expect(widest()).toBe('3 of 3 words')

  act(() => root.unmount())
})
