import {
  resolveWikilinkOrder,
  type WikilinkOrder
} from '@shared/wikilink-order'
import { getZenBridge } from '@zennotes/bridge-contract/bridge'
import type { ServerCapabilities, VaultSettings, WorkspaceMode } from '@shared/ipc'

export { orderWikilinkParts } from '@shared/wikilink-order'
export type { WikilinkOrder } from '@shared/wikilink-order'

/** The open vault's wikilink order (#1189), read off its vault.json. */
export function wikilinkOrderOf(state: { vaultSettings: VaultSettings }): WikilinkOrder {
  return resolveWikilinkOrder(state.vaultSettings)
}

/** Whether whoever keeps this vault's settings keeps the wikilink order. A
 *  self-hosted server that would drop it on a save leaves the row hidden. */
export function canSetWikilinkOrder(state: {
  workspaceMode: WorkspaceMode
  remoteWorkspaceInfo: { capabilities?: ServerCapabilities | null } | null
}): boolean {
  return state.workspaceMode === 'remote'
    ? state.remoteWorkspaceInfo?.capabilities?.supportsWikilinkOrder === true
    : getZenBridge().getCapabilities().supportsWikilinkOrder !== false
}
