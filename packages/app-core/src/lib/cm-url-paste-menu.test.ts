// The link paste menu offers Embed / Bookmark / URL for a link the user
// pasted onto an empty line. Links the user did not paste (a share or clip
// appended to the open note, the note's file changing on disk) must not
// raise it.
import { describe, expect, it } from 'vitest'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import { showTooltip } from '@codemirror/view'
import { urlPasteMenuExtension } from './cm-url-paste-menu'
import { noteEditingSync } from './note-lifecycle-lock'

const URL_LINE = 'https://example.com/reading'
const BODY = '# Today\n\nRead later\n'

function appendLink(spec: Omit<TransactionSpec, 'changes'> = {}): EditorState {
  const state = EditorState.create({ doc: BODY, extensions: urlPasteMenuExtension })
  return state.update({
    ...spec,
    changes: { from: state.doc.length, insert: `\n${URL_LINE}\n` }
  }).state
}

const menuShown = (state: EditorState): boolean => state.facet(showTooltip).some(Boolean)

describe('link paste menu', () => {
  it('opens for a link put on its own line by a paste that fires no paste event (vim p)', () => {
    expect(menuShown(appendLink())).toBe(true)
  })

  it('stays closed for a clip appended to the open note (a share or clipper link)', () => {
    expect(menuShown(appendLink({ userEvent: 'input.clip' }))).toBe(false)
  })

  it("stays closed when the note's file changed on disk (zn append, an agent, sync)", () => {
    expect(menuShown(appendLink({ annotations: noteEditingSync.of(true) }))).toBe(false)
  })
})
