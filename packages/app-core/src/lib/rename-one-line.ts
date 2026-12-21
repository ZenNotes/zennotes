/**
 * Renaming the one line a day journal: its name is the name of the folder its
 * year notes are in, so the two are changed together. The palette command asks
 * here; Settings has a field instead.
 */
import { getZenBridge } from '@zennotes/bridge-contract/bridge'
import type { ServerCapabilities, WorkspaceMode } from '@shared/ipc'
import { normalizeOneLineName, ONE_LINE_FOLDER, oneLineName } from '@shared/one-line'
import { promptApp } from './prompt-requests'
import { useStore } from '../store'

/** Whether whoever keeps this vault's settings keeps the journal's folder. */
export function canRenameOneLine(state: {
  workspaceMode: WorkspaceMode
  remoteWorkspaceInfo: { capabilities?: ServerCapabilities | null } | null
}): boolean {
  return state.workspaceMode === 'remote'
    ? state.remoteWorkspaceInfo?.capabilities?.supportsOneLineFolder === true
    : getZenBridge().getCapabilities().supportsOneLineFolder !== false
}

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
        value.trim() && !normalizeOneLineName(value) ? 'Use at least one letter or number' : null
    })
    // The answer was for the vault that asked, not whatever is open now.
    if (next === null || useStore.getState().vault?.root !== root) return
    issue = await useStore.getState().renameOneLine(next.trim() || null)
    if (!issue) return
    shown = next
  }
}
