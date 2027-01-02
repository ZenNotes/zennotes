/**
 * HTTP client for a self-hosted ZenNotes server, the mobile counterpart of
 * `apps/desktop/src/main/remote/server-client.ts`. Endpoint strings and
 * request/response shapes are kept in sync with that file (there is no shared
 * client module upstream; desktop and web each carry their own copy).
 *
 * Every request goes through the host's HTTP, on the phones CapacitorHttp
 * (native URLSession), not webview fetch: native requests carry no Origin and are outside CORS, so the server
 * needs no ZENNOTES_ALLOWED_ORIGINS entry for the app, and the Bearer header
 * works for binary asset fetches too (an <img> tag could never send it).
 */
import {
  portableHost,
  type HttpTransportRequest as HttpRequest,
  type HttpTransportResponse as HttpResponse
} from './host'
import type {
  AssetMeta,
  DeletedAsset,
  DirectoryBrowseResult,
  FolderEntry,
  FolderMoveStep,
  NoteComment,
  NoteCommentInput,
  NoteContent,
  NoteFolder,
  NoteMeta,
  ServerCapabilities,
  VaultDemoTourResult,
  VaultInfo,
  VaultSettings,
  VaultTextSearchMatch
} from '@zennotes/shared-domain/ipc'
import type { VaultTask } from '@zennotes/shared-domain/tasks'
import { sayOneLine } from '@zennotes/shared-domain/one-line'
import {
  gatewayPageMessage,
  gatewayRedirectMessage,
  gatewayRefusedMessage,
  isHtmlContentType,
  mayFollowWithHeaders
} from '@zennotes/shared-domain/remote-gateway'
import { sanitizeRemoteHeaders, type RemoteHeader } from '@zennotes/shared-domain/remote-headers'
import { httpsAddressFor, movedToHttps, normalizeServerAddress } from '@zennotes/shared-domain/server-address'
import { importedAssetFilename } from './imported-assets'
import { localAssetTargetKind } from './vault-core'

export interface RemoteClientOptions {
  baseUrl: string
  authToken?: string | null
  /** Extra headers for an access gateway in front of the server (#1091). */
  headers?: readonly RemoteHeader[] | null
}

const TIMEOUT_MS = 15000
// What fetch allows is 20; a server that needs more than a few is looping.
const MAX_REDIRECTS = 5

export interface AssetUploadRequest {
  url: string
  fileName: string
  base64Data: string
  targetDir?: string
}

/**
 * The multipart upload for an attachment.
 *
 * This used to hand-build the body as one string, with the file part carrying
 * `Content-Transfer-Encoding: base64` and the base64 text as its content. That
 * header is a MIME construct: RFC 7578 dropped it from multipart/form-data, and
 * Go's `mime/multipart` (what the server parses with) does not honour it. The
 * server therefore wrote the base64 TEXT to disk as the file's bytes, so an
 * attachment arrived in `assets/` with the right name, about a third larger
 * than the original, and unreadable by anything (zennotesandroid#40; this app
 * carries the same client).
 *
 * The bytes have to stay base64 to cross the native bridge at all, since a
 * CapacitorHttp string body is written out as UTF-8 and would mangle anything
 * above 0x7F. `dataType: 'formData'` is the supported way through: both native
 * layers decode a `base64File` entry and write the raw bytes into the part
 * (Android `CapacitorHttpUrlConnection.writeFormDataRequestBody`, iOS
 * `CapacitorUrlRequest.getRequestDataFromFormData`), which is what the server
 * expects. The sibling direct-object upload already used the same mechanism
 * with `dataType: 'file'`.
 */
export function assetUploadOptions(request: AssetUploadRequest) {
  // Both native layers reuse the boundary from the header when it carries one,
  // so the body and the header cannot disagree.
  const boundary = `----ZenNotesUpload${Date.now().toString(16)}`
  return {
    url: request.url,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    dataType: 'formData' as const,
    data: [
      { type: 'string', key: 'dir', value: request.targetDir ?? '' },
      {
        type: 'base64File',
        key: 'file',
        // Capacitor inserts this value directly into Content-Disposition on
        // both native platforms, so use the same safe name written to disk.
        fileName: importedAssetFilename(request.fileName),
        contentType: 'application/octet-stream',
        value: request.base64Data
      }
    ],
    connectTimeout: TIMEOUT_MS,
    readTimeout: TIMEOUT_MS
  }
}

/**
 * An HTTP answer outside 2xx, carrying the status the server actually sent.
 * Transport failures (no answer at all) stay plain Errors: the distinction is
 * load-bearing for the absence-aware database reader in remote-vault.ts,
 * which must never read "the request never arrived" as "the file is absent".
 */
export class RemoteRequestError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'RemoteRequestError'
    this.status = status
  }
}

/**
 * Transport-level failure message, ending with the host's hint for what on
 * its platform stops a connection (HostShell.remoteConnectionHint).
 */
export function connectionErrorMessage(baseUrl: string, error: unknown): string {
  const detail =
    error instanceof Error && error.message ? ` Could not reach the server: ${error.message}.` : ''
  return (
    `Could not connect to the ZenNotes server at ${baseUrl}. ` +
    `Make sure the server is running and the URL is correct.${detail}` +
    (portableHost().shell.remoteConnectionHint?.(baseUrl) ?? '')
  )
}

/**
 * The iPhone's hint. iOS drops connections to local-network hosts until the
 * user grants the Local Network permission (the app declares
 * NSLocalNetworkUsageDescription so the prompt appears on first use), and a
 * denied prompt looks exactly like a server that is down, so the message says
 * where to turn it back on.
 */
export function localNetworkConnectionHint(): string {
  return ` If the server is on your local network (e.g. your Mac), check that ZenNotes` +
    ` is allowed under Settings → Privacy & Security → Local Network.`
}

/**
 * Android's hint. Android has no Local Network permission to point at (the
 * text above was once carried over from the iPhone app). What does stop an
 * Android connection that a browser on the same phone makes is an HTTPS
 * server whose certificate comes from the user's own certificate authority:
 * since zennotesandroid#141 the app trusts certificates installed in the user
 * store, so say where to install one.
 */
export function userCertificateConnectionHint(baseUrl: string): string {
  return /^https:/i.test(baseUrl)
    ? ` If the server uses a certificate from your own certificate authority, install that` +
      ` authority's certificate under Settings → Security → Encryption & credentials →` +
      ` Install a certificate.`
    : ''
}

/** The phones' native layers spell header names differently (iOS lowercases
 *  them, Android keeps the server's case). */
function responseHeader(response: HttpResponse, name: string): string {
  for (const [key, value] of Object.entries(response.headers ?? {})) {
    if (key.toLowerCase() === name) return String(value)
  }
  return ''
}

export const normalizeBaseUrl = normalizeServerAddress

/**
 * The address to connect to for a saved or typed one. A server behind a proxy
 * that sends http on to https would be asked over http every time, token and
 * extra headers in the clear, so it is asked once without them, and answers
 * with where it lives. The desktop app does the same (server-client.ts).
 */
export async function secureServerAddress(value: string): Promise<string> {
  const baseUrl = normalizeBaseUrl(value)
  if (!httpsAddressFor(baseUrl)) return baseUrl
  const asked = `${baseUrl}/api/capabilities`
  let response: HttpResponse
  try {
    response = await portableHost().http.request({
      url: asked,
      method: 'GET',
      headers: { 'Cache-Control': 'no-store' },
      connectTimeout: TIMEOUT_MS,
      readTimeout: TIMEOUT_MS,
      disableRedirects: true
    })
  } catch (error) {
    throw new Error(connectionErrorMessage(baseUrl, error))
  }
  const location = response.status >= 300 && response.status < 400 && responseHeader(response, 'location')
  return (location && movedToHttps(baseUrl, asked, location)) || baseUrl
}

export class RemoteClient {
  readonly baseUrl: string
  private token: string | null = null
  private extraHeaders: readonly RemoteHeader[] = []

  constructor(options: RemoteClientOptions) {
    this.baseUrl = normalizeBaseUrl(options.baseUrl)
    this.setCredentials(options.authToken, options.headers)
  }

  get authToken(): string | null {
    return this.token
  }

  /** What this server is asked with from now on. A saved remote edited while
   *  it is connected changes here, so a note waiting to be saved goes out with
   *  the new credentials and not the ones the gateway stopped taking. */
  setCredentials(
    authToken: string | null | undefined,
    headers: readonly RemoteHeader[] | null | undefined
  ): void {
    this.token = authToken?.trim() || null
    this.extraHeaders = sanitizeRemoteHeaders(headers ?? [])
  }

  async getCapabilities(): Promise<ServerCapabilities> {
    return this.jsonRequest<ServerCapabilities>('GET', '/api/capabilities')
  }

  async getCurrentVault(): Promise<VaultInfo | null> {
    return this.jsonRequest<VaultInfo | null>('GET', '/api/vault')
  }

  async getVaultSettings(): Promise<VaultSettings> {
    return this.jsonRequest<VaultSettings>('GET', '/api/vault/settings')
  }

  async setVaultSettings(next: VaultSettings): Promise<VaultSettings> {
    return this.jsonRequest<VaultSettings>('POST', '/api/vault/settings', sayOneLine(next))
  }

  async selectVaultPath(path: string): Promise<VaultInfo> {
    return this.jsonRequest<VaultInfo>('POST', '/api/vault/select', { path })
  }

  async browseDirectories(path = ''): Promise<DirectoryBrowseResult> {
    const query = path ? `?path=${encodeURIComponent(path)}` : ''
    return this.jsonRequest<DirectoryBrowseResult>('GET', `/api/fs/browse${query}`)
  }

  async listNotes(): Promise<NoteMeta[]> {
    return this.jsonRequest<NoteMeta[]>('GET', '/api/notes')
  }

  async listFolders(): Promise<FolderEntry[]> {
    return this.jsonRequest<FolderEntry[]>('GET', '/api/folders')
  }

  async listAssets(): Promise<AssetMeta[]> {
    return this.jsonRequest<AssetMeta[]>('GET', '/api/assets')
  }

  async hasAssetsDir(): Promise<boolean> {
    const resp = await this.jsonRequest<{ exists: boolean }>('GET', '/api/assets/exists')
    return resp.exists
  }

  async generateDemoTour(): Promise<VaultDemoTourResult> {
    return this.jsonRequest<VaultDemoTourResult>('POST', '/api/demo/generate')
  }

  async removeDemoTour(): Promise<VaultDemoTourResult> {
    return this.jsonRequest<VaultDemoTourResult>('POST', '/api/demo/remove')
  }

  async searchVaultText(query: string): Promise<VaultTextSearchMatch[]> {
    const params = new URLSearchParams({ q: query, backend: 'auto' })
    return this.jsonRequest<VaultTextSearchMatch[]>('GET', `/api/search/text?${params.toString()}`)
  }

  async readNote(relPath: string): Promise<NoteContent> {
    return this.jsonRequest<NoteContent>(
      'GET',
      `/api/notes/read?path=${encodeURIComponent(relPath)}`
    )
  }

  async readNoteComments(relPath: string): Promise<NoteComment[]> {
    return this.jsonRequest<NoteComment[]>(
      'GET',
      `/api/comments/read?path=${encodeURIComponent(relPath)}`
    )
  }

  async writeNoteComments(relPath: string, comments: NoteCommentInput[]): Promise<NoteComment[]> {
    return this.jsonRequest<NoteComment[]>('POST', '/api/comments/write', {
      path: relPath,
      comments
    })
  }

  async scanTasks(): Promise<VaultTask[]> {
    return this.jsonRequest<VaultTask[]>('GET', '/api/tasks')
  }

  async scanTasksForPath(relPath: string): Promise<VaultTask[]> {
    return this.jsonRequest<VaultTask[]>(
      'GET',
      `/api/tasks/for?path=${encodeURIComponent(relPath)}`
    )
  }

  async writeNote(relPath: string, body: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/write', { path: relPath, body })
  }

  async createNote(folder: NoteFolder, title?: string, subpath = ''): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/create', { folder, title, subpath })
  }

  async createExcalidraw(folder: NoteFolder, subpath = '', title?: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/excalidraw/create', { folder, subpath, title })
  }

  async renameNote(relPath: string, nextTitle: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/rename', {
      path: relPath,
      title: nextTitle
    })
  }

  async deleteNote(relPath: string): Promise<void> {
    await this.jsonRequest<void>('POST', '/api/notes/delete', { path: relPath })
  }

  async moveToTrash(relPath: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/trash', { path: relPath })
  }

  async restoreFromTrash(relPath: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/restore', { path: relPath })
  }

  async emptyTrash(): Promise<void> {
    await this.jsonRequest<void>('POST', '/api/notes/empty-trash')
  }

  async archiveNote(relPath: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/archive', { path: relPath })
  }

  async unarchiveNote(relPath: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/unarchive', { path: relPath })
  }

  async duplicateNote(relPath: string): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/duplicate', { path: relPath })
  }

  async moveNote(
    relPath: string,
    targetFolder: NoteFolder,
    targetSubpath: string
  ): Promise<NoteMeta> {
    return this.jsonRequest<NoteMeta>('POST', '/api/notes/move', {
      path: relPath,
      targetFolder,
      targetSubpath
    })
  }

  async createFolder(folder: NoteFolder, subpath: string): Promise<void> {
    await this.jsonRequest<void>('POST', '/api/folders/create', { folder, subpath })
  }

  async renameFolder(folder: NoteFolder, oldSubpath: string, newSubpath: string): Promise<string> {
    const resp = await this.jsonRequest<{ subpath: string }>('POST', '/api/folders/rename', {
      folder,
      oldSubpath,
      newSubpath
    })
    return resp.subpath
  }

  async moveFolder(
    folder: NoteFolder,
    subpath: string,
    target: NoteFolder
  ): Promise<FolderMoveStep[]> {
    const resp = await this.jsonRequest<{ steps: FolderMoveStep[] }>('POST', '/api/folders/move', {
      folder,
      subpath,
      targetFolder: target
    })
    return resp.steps
  }

  async deleteFolder(folder: NoteFolder, subpath: string): Promise<void> {
    await this.jsonRequest<void>('POST', '/api/folders/delete', { folder, subpath })
  }

  async duplicateFolder(folder: NoteFolder, subpath: string): Promise<string> {
    const resp = await this.jsonRequest<{ subpath: string }>('POST', '/api/folders/duplicate', {
      folder,
      subpath
    })
    return resp.subpath
  }

  async renameAsset(relPath: string, nextName: string): Promise<AssetMeta> {
    return this.jsonRequest<AssetMeta>('POST', '/api/assets/rename', {
      path: relPath,
      name: nextName
    })
  }

  async moveAsset(relPath: string, targetDir: string): Promise<AssetMeta> {
    return this.jsonRequest<AssetMeta>('POST', '/api/assets/move', {
      path: relPath,
      targetDir
    })
  }

  // The asset-mutation family the server grew in 2.24, including its
  // deleted-assets store. Gated by ServerCapabilities.supportsAssetOps at the
  // call site (RemoteVault): an older server answers 404 for all of these,
  // and "the route is missing" is worth saying out loud rather than showing
  // as a bare failure.

  async duplicateAsset(relPath: string): Promise<AssetMeta> {
    return this.jsonRequest<AssetMeta>('POST', '/api/assets/duplicate', { path: relPath })
  }

  async deleteAsset(relPath: string): Promise<DeletedAsset> {
    return this.jsonRequest<DeletedAsset>('POST', '/api/assets/delete', { path: relPath })
  }

  async listDeletedAssets(): Promise<DeletedAsset[]> {
    return this.jsonRequest<DeletedAsset[]>('GET', '/api/assets/deleted')
  }

  async restoreDeletedAsset(deleted: DeletedAsset): Promise<AssetMeta> {
    return this.jsonRequest<AssetMeta>('POST', '/api/assets/restore', deleted)
  }

  async purgeDeletedAsset(undoToken: string): Promise<void> {
    await this.jsonRequest<void>('POST', '/api/assets/purge', { undoToken })
  }

  async emptyDeletedAssets(): Promise<void> {
    await this.jsonRequest<void>('POST', '/api/assets/empty-deleted')
  }

  /** Raw asset bytes as base64 (native request, the Bearer header works). */
  async fetchAssetBase64(assetPath: string): Promise<{ base64: string; mimeType: string }> {
    const response = await this.send(
      {
        method: 'GET',
        url: `${this.baseUrl}/api/assets/raw?path=${encodeURIComponent(assetPath)}`,
        headers: this.headers(),
        responseType: 'blob',
        connectTimeout: TIMEOUT_MS,
        readTimeout: TIMEOUT_MS
      },
      // An attachment can be a web page itself, and the server calls any file
      // it does not know HTML when it starts like some (a .vue, a README). Only
      // an image, a PDF, a sound or a video never is.
      { mayBeHtml: ['file', null].includes(localAssetTargetKind(assetPath)) }
    )
    if (response.status < 200 || response.status >= 300 || typeof response.data !== 'string') {
      throw new Error(`Remote asset request failed (${response.status}) for ${assetPath}`)
    }
    const contentType =
      responseHeader(response, 'content-type').split(';')[0].trim() || 'application/octet-stream'
    return { base64: response.data, mimeType: contentType }
  }

  async uploadAsset(fileName: string, base64Data: string, targetDir = ''): Promise<AssetMeta> {
    const options = assetUploadOptions({
      url: `${this.baseUrl}/api/assets/upload`,
      fileName,
      base64Data,
      targetDir
    })
    const response = await this.send({
      method: 'POST',
      ...options,
      headers: { ...this.headers(), ...options.headers }
    })
    if (response.status < 200 || response.status >= 300) {
      throw new Error(`Asset upload failed (${response.status}) for ${fileName}`)
    }
    return (
      typeof response.data === 'string' ? JSON.parse(response.data) : response.data
    ) as AssetMeta
  }

  /** The extra headers, then the token. The header rules keep Authorization
   *  and Content-Type out of the extra ones, so nothing here is replaced. */
  private headers(): Record<string, string> {
    const headers: Record<string, string> = {}
    for (const { name, value } of this.extraHeaders) {
      if (name.toLowerCase() !== 'cache-control') headers[name] = value
    }
    // iOS keeps an answer on disk together with the request it belongs to,
    // headers and all, unless the request says not to. These are secrets.
    if (this.extraHeaders.length > 0) headers['Cache-Control'] = 'no-store'
    if (this.token) headers.Authorization = `Bearer ${this.token}`
    return headers
  }

  /**
   * Every request to the server goes through here: the extra headers never
   * leave for another host, and a gateway answering in the server's place is
   * named instead of read as data.
   *
   * Both native layers follow a redirect with the request's own headers on it,
   * whatever host it points at, so with extra headers set the redirects are
   * followed here, where the next address is checked first. Without them the
   * native layer follows as it always did.
   */
  private async send(
    request: HttpRequest,
    options: { mayBeHtml?: boolean } = {}
  ): Promise<HttpResponse> {
    const response =
      this.extraHeaders.length > 0
        ? await this.requestFollowingHere(request)
        : await this.request(request)
    if (options.mayBeHtml && response.status >= 200 && response.status < 300) return response
    if (!isHtmlContentType(responseHeader(response, 'content-type'))) return response
    // An app that cannot be given the headers must not ask for them.
    const takesHeaders = Boolean(portableHost().shell.capabilities?.supportsRemoteHeaders)
    const redirected =
      this.extraHeaders.length === 0 &&
      gatewayRedirectMessage(this.baseUrl, { redirected: true, url: response.url ?? '' }, takesHeaders)
    if (redirected) throw new RemoteRequestError(redirected, 403)
    if (response.status === 401 || response.status === 403) {
      throw new RemoteRequestError(gatewayRefusedMessage(this.baseUrl, takesHeaders), response.status)
    }
    // 403, not the page's own 2xx: what reads a status (the absence-aware
    // database reader) must take this as a refusal, never as an answer.
    if (response.status >= 200 && response.status < 300) {
      throw new RemoteRequestError(gatewayPageMessage(this.baseUrl, takesHeaders), 403)
    }
    // A proxy's error page (a 502) keeps its status; its markup is only noise.
    return { ...response, data: '' }
  }

  private async request(request: HttpRequest): Promise<HttpResponse> {
    try {
      return await portableHost().http.request(request)
    } catch (error) {
      throw new Error(connectionErrorMessage(this.baseUrl, error))
    }
  }

  private async requestFollowingHere(request: HttpRequest): Promise<HttpResponse> {
    let next = request
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const response = await this.request({ ...next, disableRedirects: true })
      const location = responseHeader(response, 'location')
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) return response
      let target: string
      try {
        target = new URL(location, next.url).toString()
      } catch {
        return response
      }
      if (!mayFollowWithHeaders(next.url, target)) {
        throw new RemoteRequestError(
          gatewayRedirectMessage(this.baseUrl, { redirected: true, url: target }) ??
            `The ZenNotes server at ${this.baseUrl} sent the request on to ${new URL(target).origin}. The extra headers only go to the server they were saved for, so nothing was sent there. If the server moved, change the server URL of this remote.`,
          403
        )
      }
      // 303 means "read the answer over there". The others keep the request
      // whole: a server moving http to https still has to get the saved note.
      next =
        response.status === 303
          ? { ...next, url: target, method: 'GET', data: undefined, dataType: undefined }
          : { ...next, url: target }
    }
    throw new RemoteRequestError(
      `The ZenNotes server at ${this.baseUrl} keeps redirecting the request.`,
      403
    )
  }

  private async jsonRequest<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const response = await this.send({
      url: `${this.baseUrl}${path}`,
      method,
      headers: {
        ...this.headers(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      data: body,
      connectTimeout: TIMEOUT_MS,
      readTimeout: TIMEOUT_MS
    })
    if (response.status === 401) {
      throw new RemoteRequestError(
        `The ZenNotes server rejected the connection. Check the auth token for ${this.baseUrl} and try again.`,
        response.status
      )
    }
    if (response.status < 200 || response.status >= 300) {
      const text = typeof response.data === 'string' ? response.data : ''
      throw new RemoteRequestError(
        `Remote server request failed (${response.status}) for ${path}${text ? `: ${text}` : ''}`,
        response.status
      )
    }
    if (response.status === 204 || response.data === undefined || response.data === '') {
      return undefined as T
    }
    return (
      typeof response.data === 'string' ? JSON.parse(response.data) : response.data
    ) as T
  }
}
