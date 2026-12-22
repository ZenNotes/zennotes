import { useStore } from '../store'
import { matchesSequenceToken } from './keymaps'
import { focusPanel } from './pane-nav'
import { SIDE_PANEL_IDS } from './side-panel-tabs'

/**
 * Keys of the minimal interface's one line after its tabs: the new-note
 * button, Cloud while the sidebar is hidden, the note's tools and the … that
 * holds them (EditorPane's `noteEnd`).
 *
 * `l` past the last tab comes in at the start of it, the leader key straight at
 * the tools. The buttons hold real DOM focus (`focusedPanel` is 'notetools'),
 * which is also what shows the tools while they are hidden behind the …
 * (styles/index.css).
 */
const LINE_BUTTON = [
  '[data-line-new] button',
  '[data-line-sync] button',
  '[data-note-tools] button',
  '[data-note-tools-row] button',
  '[data-note-more] button'
].join(', ')

function activePane(): HTMLElement | null {
  const { activePaneId } = useStore.getState()
  return (
    Array.from(document.querySelectorAll<HTMLElement>('[data-pane-id]')).find(
      (pane) => pane.dataset.paneId === activePaneId
    ) ?? null
  )
}

const buttonsOf = (pane: HTMLElement): HTMLButtonElement[] =>
  Array.from(pane.querySelectorAll<HTMLButtonElement>(LINE_BUTTON)).filter((b) => !b.disabled)

function focusButton(button: HTMLElement | undefined): boolean {
  if (!button) return false
  // Tools that are hidden take no focus. The … always does, and shows them.
  button
    .closest('[data-note-end]')
    ?.querySelector<HTMLElement>('[data-note-more] button')
    ?.focus({ preventScroll: true })
  button.focus({ preventScroll: true })
  // After the focus: the pane claims the keyboard for the editor when anything
  // else in it is focused.
  useStore.getState().setFocusedPanel('notetools')
  return true
}

/** The keyboard goes to the note's line: its start, its tools or its end.
 *  False where there is no such line. */
export function enterNoteTools(at: 'start' | 'tools' | 'end'): boolean {
  if (useStore.getState().interfaceStyle !== 'minimal') return false
  const pane = activePane()
  const more = pane?.querySelector<HTMLElement>('[data-note-more] button')
  if (!pane) return false
  if (at !== 'start' && !more) return false
  const buttons = buttonsOf(pane)
  if (at === 'start') return focusButton(buttons[0])
  if (at === 'end') return focusButton(more ?? undefined)
  return focusButton(buttons.find((b) => !b.closest('[data-line-new], [data-line-sync]')))
}

/** The button whose menu was opened with a key, while that menu is open. */
let menuButton: HTMLElement | null = null

/**
 * The toolbar's menu closed: the keyboard goes back to the button it was opened
 * from. The menu tries that itself, but the tools hide while it has the focus,
 * and a hidden button takes none. By then the pane has claimed the keyboard for
 * the note as well, so what counts is where the menu was opened, not who has it.
 */
export function resumeNoteTools(): void {
  const button = menuButton
  menuButton = null
  if (!button) return
  const menu = document.activeElement
  let framesLeft = 20
  const check = (): void => {
    const active = document.activeElement
    if (active === document.body || active === button) {
      if (button.isConnected) focusButton(button)
      // The menu took that button off the toolbar.
      else enterNoteTools('end')
    } else if (active === menu && framesLeft-- > 0) requestAnimationFrame(check)
  }
  requestAnimationFrame(check)
}

function leaveToEditor(): void {
  ;(document.activeElement as HTMLElement | null)?.blur?.()
  focusPanel('editor')
}

function press(button: HTMLElement, pane: HTMLElement): void {
  const sidePanel = (): HTMLElement | null => pane.querySelector('[data-side-panel="tabs"]')
  const hadSidePanel = sidePanel() !== null
  button.click()
  requestAnimationFrame(() => {
    const opened = hadSidePanel ? null : sidePanel()?.dataset.sidePanelId
    const id = SIDE_PANEL_IDS.find((panel) => panel === opened)
    // Opened with a key, the side panel takes the keyboard.
    if (id) focusPanel(id)
    // The button went with what it did, and nothing else asked for the keys.
    else if (!button.isConnected && document.activeElement === document.body) leaveToEditor()
  })
}

/** One key while the line has the keyboard. Vim mode only, like the tabs. */
export function handleNoteToolsKey(e: KeyboardEvent, toTabs: () => boolean): void {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const { keymapOverrides } = useStore.getState()
  const pane = activePane()
  const buttons = pane ? buttonsOf(pane) : []
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  const button = buttons[index]
  if (!pane || !button) {
    // What had the focus is gone, such as the tools of a note since closed.
    e.preventDefault()
    e.stopImmediatePropagation()
    leaveToEditor()
    return
  }
  const bound = (id: Parameters<typeof matchesSequenceToken>[2]): boolean =>
    matchesSequenceToken(e, keymapOverrides, id)

  if (e.key === 'ArrowRight' || bound('nav.moveRight')) focusButton(buttons[index + 1])
  else if (e.key === 'ArrowLeft' || bound('nav.moveLeft')) {
    if (index > 0) focusButton(buttons[index - 1])
    else toTabs()
  } else if (e.key === '$' || e.key === 'End') focusButton(buttons.at(-1))
  else if (e.key === '0' || e.key === 'Home') toTabs()
  else if (e.key === 'Enter') press(button, pane)
  else if (e.key === 'Escape' || e.key === 'ArrowDown' || bound('nav.moveDown')) leaveToEditor()
  else if (
    bound('nav.contextMenu') ||
    e.key === 'ContextMenu' ||
    (e.shiftKey && e.key === 'F10')
  ) {
    const rect = button.getBoundingClientRect()
    const opened = !button.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left,
        clientY: rect.bottom
      })
    )
    menuButton = opened ? button : null
  } else if (e.key !== 'ArrowUp' && !bound('nav.moveUp')) return
  e.preventDefault()
  e.stopImmediatePropagation()
}
