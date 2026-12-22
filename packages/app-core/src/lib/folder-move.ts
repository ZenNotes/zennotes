import { getZenBridge } from '@zennotes/bridge-contract/bridge'
import type { NoteFolder, ServerCapabilities, WorkspaceMode } from '@shared/ipc'
import { humanIpcError } from './ipc-error'
import { useToastStore } from './toast'

/** Whether whoever keeps this vault's files can move a whole folder between
 *  the notes area and the Archive (#1188): this host, or the server a remote
 *  workspace is on, which only can from the release that added the route. */
export function canMoveFolders(state: {
  workspaceMode: WorkspaceMode
  remoteWorkspaceInfo: { capabilities?: ServerCapabilities | null } | null
}): boolean {
  return state.workspaceMode === 'remote'
    ? state.remoteWorkspaceInfo?.capabilities?.supportsFolderMove === true
    : getZenBridge().getCapabilities().supportsFolderMove === true
}

/** Move folders one after another, stopping at the first that fails or is
 *  answered with no. True when all of them moved. */
export async function runFolderMove(
  move: (folder: NoteFolder, subpath: string, target: 'inbox' | 'archive') => Promise<boolean>,
  folders: readonly { folder: NoteFolder; subpath: string }[],
  target: 'inbox' | 'archive'
): Promise<boolean> {
  try {
    for (const { folder, subpath } of folders) if (!(await move(folder, subpath, target))) return false
    return true
  } catch (error) {
    useToastStore.getState().addToast(humanIpcError(error, 'Could not move the folder.'), 'error')
    return false
  }
}
