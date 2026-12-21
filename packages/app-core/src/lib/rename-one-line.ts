/**
 * Renaming the one line a day journal: its name is the name of the folder its
 * year notes are in, so the two are changed together. The palette command asks
 * here; Settings has a field instead.
 */
import { normalizeOneLineName, ONE_LINE_FOLDER, oneLineName } from '@shared/one-line'
import { promptApp } from './prompt-requests'
import { useStore } from '../store'

export async function renameOneLineWithPrompt(): Promise<void> {
  const state = useStore.getState()
  const root = state.vault?.root
  let issue: string | null = null
  let shown = oneLineName(state.vaultSettings)
  // A name that is taken comes back with the reason, to be changed and tried again.
  for (;;) {
    const next = await promptApp({
      title: `Rename ${oneLineName(state.vaultSettings)}`,
      description: issue ?? 'Its folder of notes is renamed too.',
      initialValue: shown,
      placeholder: ONE_LINE_FOLDER,
      okLabel: 'Rename',
      allowEmptySubmit: true,
      validate: (value) =>
        value.trim() && !normalizeOneLineName(value) ? 'A folder cannot have that name' : null
    })
    // The answer was for the vault that asked, not whatever is open now.
    if (next === null || useStore.getState().vault?.root !== root) return
    issue = await useStore.getState().renameOneLine(next.trim() || null)
    if (!issue) return
    shown = next
  }
}
