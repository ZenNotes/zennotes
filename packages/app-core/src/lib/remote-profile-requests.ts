import type { RemoteWorkspaceProfileInput } from '@shared/ipc'
import type { RemoteWorkspaceProfileModalOptions } from '../components/RemoteWorkspaceProfileModal'

/** A saved remote opened for editing outside Settings (zennotesios#131): the
 *  phones list their servers in a sheet of their own, and PromptHost shows the
 *  desktop's dialog for them. */
export interface RemoteProfileRequest {
  options: RemoteWorkspaceProfileModalOptions
  /** Saves; what it throws is shown in the dialog, which stays open. */
  save: (input: RemoteWorkspaceProfileInput) => Promise<void>
  /** What was saved, or null when the dialog was cancelled. */
  resolve: (value: RemoteWorkspaceProfileInput | null) => void
}

let currentRequest: RemoteProfileRequest | null = null
const listeners = new Set<(request: RemoteProfileRequest | null) => void>()

function emit(): void {
  for (const listener of listeners) listener(currentRequest)
}

export function getRemoteProfileRequest(): RemoteProfileRequest | null {
  return currentRequest
}

export function subscribeRemoteProfileRequests(
  listener: (request: RemoteProfileRequest | null) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function promptRemoteProfileApp(
  options: RemoteWorkspaceProfileModalOptions,
  save: RemoteProfileRequest['save']
): Promise<RemoteWorkspaceProfileInput | null> {
  return new Promise((resolve) => {
    currentRequest = { options, save, resolve }
    emit()
  })
}

export function settleRemoteProfileRequest(
  request: RemoteProfileRequest,
  value: RemoteWorkspaceProfileInput | null
): void {
  if (currentRequest === request) {
    currentRequest = null
    emit()
  }
  queueMicrotask(() => request.resolve(value))
}
