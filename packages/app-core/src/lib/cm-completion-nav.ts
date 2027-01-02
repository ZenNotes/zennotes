import {
  acceptCompletion,
  closeCompletion,
  completionKeymap,
  completionStatus,
  currentCompletions,
  moveCompletionSelection,
  selectedCompletion
} from '@codemirror/autocomplete'
import { Prec } from '@codemirror/state'
import { EditorView, keymap, type KeyBinding } from '@codemirror/view'
import { pickedTargetEnd, wikilinkDisplayTextEdit } from './cm-wikilink-tail'

/**
 * macOS AltGr-style keyboard layouts (custom Ukelele `.keylayout` files, a
 * common setup for Czech/Polish/German ISO users) emit a printable character
 * directly with Option held, mirroring Windows/Linux AltGr. `@codemirror/
 * autocomplete`'s stock `completionKeymap` binds mac-only `` Alt-` `` and
 * `Alt-i` to `startCompletion`, so on those layouts the Option combo that types
 * a backtick (or whatever Option+I produces) is matched, `preventDefault`ed, and
 * never inserted (#429). On Apple stock layouts those combos are dead keys
 * (`event.key === "Dead"`) so they never match, which is why most users never
 * see it. Drop the two offenders; `Ctrl-Space` still opens completion, so no
 * trigger is lost. (Same approach as the mac emacs chords filtered out in
 * cm-vim-default-keymap.ts.) Use this in place of the raw `completionKeymap`.
 */
const MAC_TEXT_ENTRY_CHORDS = new Set(['Alt-`', 'Alt-i'])

/**
 * Escape is spent on a completion only when there is a popup to close (#803).
 *
 * The stock `closeCompletion` reports the key handled whenever any source is
 * not inactive, and every typed character puts all sources into "pending" for
 * the `activateOnTyping` debounce (about 100ms) even when none of them will
 * match. This keymap runs at `Prec.highest`, ahead of the Vim plugin, so an
 * Escape pressed right after the last character was swallowed by a completion
 * nobody could see and Vim stayed in insert mode: easy to hit with Escape on
 * Caps Lock, and what kept a block `I` in insert mode for fast typists.
 *
 * A pending query is still cancelled, so a popup cannot open after the mode
 * has changed, but the key then falls through to whoever owns it.
 */
export function closeVisibleCompletion(view: EditorView): boolean {
  const visible = currentCompletions(view.state).length > 0
  closeCompletion(view)
  return visible
}

export const completionKeymapForEditor: readonly KeyBinding[] = completionKeymap
  .filter((binding) => !(typeof binding.mac === 'string' && MAC_TEXT_ENTRY_CHORDS.has(binding.mac)))
  .map((binding) =>
    binding.key === 'Escape' ? { ...binding, run: closeVisibleCompletion } : binding
  )

/**
 * Mount this instead of spreading the bindings into an editor's general
 * `keymap.of([...])`, where they lose to anything listed earlier — the arrows
 * then move the caret, which closes the popup. `Prec.highest` is what
 * `@codemirror/autocomplete` gives its own keymap.
 */
export const completionKeymapExtension = Prec.highest(
  keymap.of([...completionKeymapForEditor])
)

/**
 * Direction a Ctrl-based chord should move the autocomplete selection,
 * or `null` when the event isn't one of our nav chords.
 *
 *   Ctrl+N / Ctrl+J → 'next'
 *   Ctrl+P / Ctrl+K → 'previous'
 *
 * Pulled out as a pure function so it can be unit-tested without
 * standing up a live EditorView with an open completion tooltip.
 */
export function completionNavDirection(event: KeyboardEvent): 'next' | 'previous' | null {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null
  switch (event.key.toLowerCase()) {
    case 'n':
    case 'j':
      return 'next'
    case 'p':
    case 'k':
      return 'previous'
    default:
      return null
  }
}

/** `pickedTargetEnd` at the caret, as a document position. */
function pickedTargetEndInView(view: EditorView, alias: string | undefined): number {
  const pos = view.state.selection.main.head
  const line = view.state.doc.lineAt(pos)
  return line.from + pickedTargetEnd(line.text, pos - line.from, alias)
}

/**
 * Vim/Emacs-style navigation for autocomplete tooltips — the `[[`
 * reference picker, slash commands, date shortcuts, template variables.
 *
 * CodeMirror's default `completionKeymap` only binds the arrow keys, so
 * Ctrl+N/Ctrl+P never moved the selection. Worse, Ctrl+P then bubbled to
 * the window-level shortcut handler where, on Linux/Windows, it matches
 * the global "search notes" chord (Mod+P resolves to Ctrl+P) and yanked
 * the user into the search palette instead of moving down the list.
 *
 * We intercept the chord here, but only while a completion is actually
 * open, move the selection, and stop the event so it never reaches the
 * global handler. When no completion is open we return false and the key
 * keeps its normal meaning (e.g. Ctrl+P still opens search).
 *
 * `Prec.highest` ensures this runs before the built-in `completionKeymap`
 * and any other editor keydown handler.
 */
export const completionNavKeymap = Prec.highest(
  EditorView.domEventHandlers({
    keydown: (event, view) => {
      const direction = completionNavDirection(event)
      if (direction) {
        if (completionStatus(view.state) !== 'active') return false
        if (!moveCompletionSelection(direction === 'next')(view)) return false
        event.preventDefault()
        event.stopPropagation()
        return true
      }

      const noMods = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey

      // Enter — accept the highlighted completion whenever the popup is open,
      // the universal "menu open → Enter selects" behavior. This must run at
      // `Prec.highest` because the markdown Enter binding
      // (`insertNewlineContinueMarkup`) outranks the built-in completion accept
      // inside a blockquote — so without this, Enter in a callout header
      // (`> [!warn`) continues the quote instead of picking the type. When no
      // completion is open we bail and Enter keeps its normal meaning.
      if (event.key === 'Enter' && noMods) {
        if (completionStatus(view.state) !== 'active') return false
        if (!acceptCompletion(view)) return false
        event.preventDefault()
        event.stopPropagation()
        return true
      }

      // Ctrl+Y — accept the highlighted completion (Vim-style).
      if (
        event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'y'
      ) {
        if (completionStatus(view.state) !== 'active') return false
        if (!acceptCompletion(view)) return false
        event.preventDefault()
        event.stopPropagation()
        return true
      }

      // Tab accepts, but inside a wikilink it keeps the caret *inside* the
      // `[[…]]` so you can keep typing: a `#heading` after a note, a `|text`
      // after a heading or block. Slash commands and the rest accept normally;
      // with no completion Tab indents.
      if (event.key === 'Tab' && noMods) {
        if (completionStatus(view.state) !== 'active') return false
        const completion = selectedCompletion(view.state) as
          | { _kind?: string; _target?: string; _alias?: string }
          | null
        if (!acceptCompletion(view)) return false
        const keepsLinkOpen =
          completion?._kind === 'wikilink-anchor' ||
          (completion?._kind === 'wikilink' && completion._target != null)
        if (keepsLinkOpen) {
          const anchor = pickedTargetEndInView(view, completion?._alias)
          if (anchor !== view.state.selection.main.head) view.dispatch({ selection: { anchor } })
        }
        event.preventDefault()
        event.stopPropagation()
        return true
      }

      // `|` on a note, asset or database suggestion: the picker's own tip says
      // "Type | to change display text", so the key takes the highlighted
      // suggestion, the way Enter does, and leaves the caret behind a `|`
      // inside the brackets. It used to be plain text, which threw the
      // highlighted name away and left `[[|]]`. (#804)
      if (isTypedPipe(event)) {
        if (completionStatus(view.state) !== 'active') return false
        const completion = selectedCompletion(view.state) as
          | { _kind?: string; _target?: string; _alias?: string }
          | null
        if (completion?._kind !== 'wikilink' || completion._target == null) return false
        if (!acceptCompletion(view)) return false
        view.dispatch(
          wikilinkDisplayTextEdit(view.state, pickedTargetEndInView(view, completion._alias))
        )
        event.preventDefault()
        event.stopPropagation()
        return true
      }

      return false
    }
  })
)

/**
 * A `|` that is being typed, on any layout. It is Shift+\ on a US keyboard,
 * Option+7 on a German Mac and AltGr+< on a German PC (which reports Ctrl and
 * Alt together), so the modifiers cannot be pinned down; only a bare Ctrl or a
 * Cmd chord is certainly not text.
 */
export function isTypedPipe(event: KeyboardEvent): boolean {
  if (event.key !== '|' || event.metaKey) return false
  return !(event.ctrlKey && !event.altKey)
}
