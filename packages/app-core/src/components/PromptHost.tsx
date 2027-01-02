import { lazy, Suspense, useEffect, useState } from 'react'
import {
  getPromptRequest,
  settlePromptRequest,
  subscribePromptRequests,
  type PromptRequest
} from '../lib/prompt-requests'
import {
  getRemoteAuthRequest,
  settleRemoteAuthRequest,
  subscribeRemoteAuthRequests,
  type RemoteAuthRequest
} from '../lib/remote-auth-requests'
import {
  getRemoteProfileRequest,
  settleRemoteProfileRequest,
  subscribeRemoteProfileRequests,
  type RemoteProfileRequest
} from '../lib/remote-profile-requests'

const PromptModal = lazy(async () => {
  const module = await import('./PromptModal')
  return { default: module.PromptModal }
})

const RemoteAuthModal = lazy(async () => {
  const module = await import('./RemoteAuthModal')
  return { default: module.RemoteAuthModal }
})

const RemoteWorkspaceProfileModal = lazy(async () => {
  const module = await import('./RemoteWorkspaceProfileModal')
  return { default: module.RemoteWorkspaceProfileModal }
})

export function PromptHost(): JSX.Element | null {
  const [request, setRequest] = useState<PromptRequest | null>(getPromptRequest)
  const [remoteAuth, setRemoteAuth] = useState<RemoteAuthRequest | null>(getRemoteAuthRequest)
  const [remoteProfile, setRemoteProfile] = useState<RemoteProfileRequest | null>(getRemoteProfileRequest)

  useEffect(() => {
    return subscribePromptRequests(setRequest)
  }, [])

  useEffect(() => {
    return subscribeRemoteAuthRequests(setRemoteAuth)
  }, [])

  useEffect(() => {
    return subscribeRemoteProfileRequests(setRemoteProfile)
  }, [])

  if (remoteAuth) {
    return (
      <Suspense fallback={null}>
        <RemoteAuthModal
          onSubmit={(value) => settleRemoteAuthRequest(remoteAuth, value)}
          onCancel={() => settleRemoteAuthRequest(remoteAuth, null)}
        />
      </Suspense>
    )
  }

  if (remoteProfile) {
    return (
      <Suspense fallback={null}>
        <RemoteWorkspaceProfileModal
          options={remoteProfile.options}
          onSubmit={async (value) => {
            await remoteProfile.save(value)
            settleRemoteProfileRequest(remoteProfile, value)
          }}
          onCancel={() => settleRemoteProfileRequest(remoteProfile, null)}
        />
      </Suspense>
    )
  }

  if (!request) return null

  return (
    <Suspense fallback={null}>
      <PromptModal
        options={request.options}
        onSubmit={(value) => settlePromptRequest(request, value)}
        onCancel={() => settlePromptRequest(request, null)}
      />
    </Suspense>
  )
}
