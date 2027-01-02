/**
 * The slice of the ZenNotes server API the `zn` CLI needs (#493).
 *
 * A deliberately smaller thing than the desktop app's RemoteServerClient:
 * no WebSocket watcher. A CLI command
 * runs once and exits, so there is nothing to keep in sync — and staying
 * fetch-only is what lets this ship inside the standalone `cli.js` bundle
 * (see the note in main/remote/connection.ts).
 *
 * Return types are the CLI's own NoteMeta / VaultTask rather than the app's
 * richer @shared/ipc ones. The server sends a superset of both, so the
 * commands keep printing exactly the fields they print for a local vault.
 */

import {
  RemoteRequestError,
  normalizeBaseUrl,
  remoteBytesRequest,
  remoteFormRequest,
  remoteJsonRequest,
  secureServerAddress
} from '../../main/remote/connection.js'
import { remoteHeadersFromEnv, type RemoteHeader } from '@shared/remote-headers'
import { noteChangedOnServerMessage } from '@shared/remote-conditional-write'
import { readSavedServerToken } from '../../mcp/vault-ops.js'
import type {
  CustomTemplateFile,
  DeletedVaultAsset,
  ImportedVaultAsset,
  NoteComment,
  NoteCommentInput,
  NoteContent,
  NoteFolder,
  NoteMeta,
  VaultTask,
  VaultTextSearchMatch
} from '../../mcp/vault-ops.js'

/** `GET /api/vault`: the vault the server is serving, as the Go side names
 *  it (`root`, not `path`; mirrors `VaultInfo` in the Go vault package). */
export interface RemoteVaultInfo {
  root: string
  name: string
  /** The system folders that are, or sit under, a link. A server too old to
   *  know leaves it out, which does not mean there are none. */
  linkedSystemFolders?: unknown
}

export interface RemoteAssetMeta {
  path: string
  name: string
  size: number
  updatedAt: number
  symlink?: boolean
}

/** Where a server is really asked, and the token that goes there. */
export interface ServerAddress {
  baseUrl: string
  authToken: string | null
}

export class CliRemoteClient {
  private server: Promise<ServerAddress> | null = null

  /**
   * `headers` defaults to `ZENNOTES_REMOTE_HEADERS` (#1091): this bundled
   * `zn` and MCP server cannot read the app's secret store, where the desktop
   * app keeps a remote's extra headers, so a server behind an access gateway
   * gets them from the environment. The standalone Go `zn` (ZenNotes/tui)
   * reads the same variable under the same rules. A value that does not parse throws here, before
   * any request, with the reason.
   *
   * `knownUrl` is where this server answered a moment ago. It is not looked
   * for again then.
   */
  constructor(
    private readonly givenUrl: string,
    private readonly givenToken: string | null,
    private readonly headers: readonly RemoteHeader[] = remoteHeadersFromEnv(process.env),
    private readonly knownUrl: string | null = null
  ) {}

  /** Found before the first request and kept. A server that did not answer is
   *  asked again by the next one: an assistant's session outlives an outage. */
  address(): Promise<ServerAddress> {
    this.server ??= this.findServer().catch((error: unknown) => {
      this.server = null
      throw error
    })
    return this.server
  }

  /**
   * An http server that sends requests on to https is asked at its https
   * address, so the token, the extra headers and the notes never go out in the
   * clear. Saved tokens are kept by address, and the app moves one along when
   * it moves the server, so the https address is looked up too. Only after the
   * move: a token saved for https must not go to a server that has only http.
   */
  private async findServer(): Promise<ServerAddress> {
    const baseUrl = this.knownUrl ?? (await secureServerAddress(this.givenUrl))
    const moved = baseUrl !== normalizeBaseUrl(this.givenUrl)
    return {
      baseUrl,
      authToken: this.givenToken ?? (moved ? await readSavedServerToken(baseUrl) : null)
    }
  }

  private async get<T>(path: string): Promise<T> {
    return remoteJsonRequest<T>(path, { ...(await this.address()), headers: this.headers })
  }

  private async post<T>(path: string, body?: unknown): Promise<T> {
    return remoteJsonRequest<T>(path, {
      ...(await this.address()),
      headers: this.headers,
      method: 'POST',
      body: body ?? {}
    })
  }

  /* --- reads --- */

  getCapabilities(): Promise<{
    supportsSymlinkMarks?: boolean
    supportsScopedNoteRename?: boolean
  } | null> {
    return this.get('/api/capabilities')
  }

  getCurrentVault(): Promise<RemoteVaultInfo | null> {
    return this.get<RemoteVaultInfo | null>('/api/vault')
  }

  /** The layout facts database path composition needs (#556), and the
   *  template folder the tag tools leave out (#1024). */
  getVaultSettings(): Promise<{
    primaryNotesLocation?: string
    systemFolderPaths?: Record<string, string> | null
    templates?: unknown
    [key: string]: unknown
  }> {
    return this.get('/api/vault/settings')
  }

  listNotes(): Promise<NoteMeta[]> {
    return this.get<NoteMeta[]>('/api/notes')
  }

  listFolders(): Promise<{ folder: NoteFolder; subpath: string }[]> {
    return this.get<{ folder: NoteFolder; subpath: string }[]>('/api/folders')
  }

  readNote(relPath: string): Promise<NoteContent> {
    return this.get<NoteContent>(`/api/notes/read?path=${encodeURIComponent(relPath)}`)
  }

  /** Without a limit a server answers with its default; one older than 2.83
   *  ignores the limit. */
  searchText(query: string, limit?: number): Promise<VaultTextSearchMatch[]> {
    const params = new URLSearchParams({ q: query, backend: 'auto' })
    if (limit) params.set('limit', String(limit))
    return this.get<VaultTextSearchMatch[]>(`/api/search/text?${params.toString()}`)
  }

  /** A note's comment sidecar, through the same two routes the desktop
   *  remote client and the web client use (#738). */
  readComments(relPath: string): Promise<NoteComment[]> {
    return this.get<NoteComment[]>(`/api/comments/read?path=${encodeURIComponent(relPath)}`)
  }

  writeComments(relPath: string, comments: NoteCommentInput[]): Promise<NoteComment[]> {
    return this.post<NoteComment[]>('/api/comments/write', { path: relPath, comments })
  }

  scanTasks(opts?: { includeExcluded?: boolean }): Promise<VaultTask[]> {
    return this.get<VaultTask[]>(
      opts?.includeExcluded ? '/api/tasks?includeExcluded=1' : '/api/tasks'
    )
  }

  /** Every file under the vault's attachment directories, as the server
   *  lists them for the app's Assets view. */
  listAssets(): Promise<RemoteAssetMeta[]> {
    return this.get<RemoteAssetMeta[]>('/api/assets')
  }

  async readAsset(relPath: string): Promise<Uint8Array> {
    return remoteBytesRequest(`/api/assets/raw?path=${encodeURIComponent(relPath)}`, {
      ...(await this.address()),
      headers: this.headers
    })
  }

  listDeletedAssets(): Promise<DeletedVaultAsset[] | null> {
    return this.get<DeletedVaultAsset[] | null>('/api/assets/deleted')
  }

  listTemplates(): Promise<CustomTemplateFile[] | null> {
    return this.get<CustomTemplateFile[] | null>('/api/templates')
  }

  scanTasksForPath(
    relPath: string,
    opts?: { includeExcluded?: boolean }
  ): Promise<VaultTask[]> {
    const suffix = opts?.includeExcluded ? '&includeExcluded=1' : ''
    return this.get<VaultTask[]>(
      `/api/tasks/for?path=${encodeURIComponent(relPath)}${suffix}`
    )
  }

  /* --- writes --- */

  /** Multipart, not JSON: the server reads a `file` form part plus the owning
   *  note's path, which an upload from a tool does not have. */
  async uploadAsset(filename: string, bytes: Uint8Array): Promise<ImportedVaultAsset> {
    const form = new FormData()
    form.append('notePath', '')
    form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), filename)
    return remoteFormRequest<ImportedVaultAsset>('/api/assets/upload', form, {
      ...(await this.address()),
      headers: this.headers
    })
  }

  renameAsset(relPath: string, name: string): Promise<RemoteAssetMeta> {
    return this.post<RemoteAssetMeta>('/api/assets/rename', { path: relPath, name })
  }

  moveAsset(relPath: string, targetDir: string): Promise<RemoteAssetMeta> {
    return this.post<RemoteAssetMeta>('/api/assets/move', { path: relPath, targetDir })
  }

  duplicateAsset(relPath: string): Promise<RemoteAssetMeta> {
    return this.post<RemoteAssetMeta>('/api/assets/duplicate', { path: relPath })
  }

  deleteAsset(relPath: string): Promise<DeletedVaultAsset> {
    return this.post<DeletedVaultAsset>('/api/assets/delete', { path: relPath })
  }

  restoreDeletedAsset(deleted: DeletedVaultAsset): Promise<RemoteAssetMeta> {
    return this.post<RemoteAssetMeta>('/api/assets/restore', deleted)
  }

  /** With `baseSha256` (from a read or a write of this note), a server with
   *  conditional writes refuses with 409 when the note changed since (#1108);
   *  an older server ignores the field. */
  async writeNote(relPath: string, body: string, baseSha256?: string): Promise<NoteMeta> {
    try {
      return await this.post<NoteMeta>(
        '/api/notes/write',
        baseSha256 ? { path: relPath, body, baseSha256 } : { path: relPath, body }
      )
    } catch (err) {
      if (baseSha256 && err instanceof RemoteRequestError && err.status === 409) {
        throw new RemoteRequestError(noteChangedOnServerMessage(relPath), 409)
      }
      throw err
    }
  }

  createNote(folder: NoteFolder, title?: string, subpath = ''): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/create', { folder, title, subpath })
  }

  /** `scope` holds the rename to one destination and to links in the notes it names.
   *  Only a server with `supportsScopedNoteRename` reads it. */
  renameNote(
    relPath: string,
    nextTitle: string,
    scope?: { path: string; rewriteLinksIn: string[] }
  ): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/rename', {
      path: relPath,
      title: nextTitle,
      ...(scope ? { scope } : {})
    })
  }

  moveNote(relPath: string, targetFolder: NoteFolder, targetSubpath: string): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/move', { path: relPath, targetFolder, targetSubpath })
  }

  archiveNote(relPath: string): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/archive', { path: relPath })
  }

  unarchiveNote(relPath: string): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/unarchive', { path: relPath })
  }

  moveToTrash(relPath: string): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/trash', { path: relPath })
  }

  restoreFromTrash(relPath: string): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/restore', { path: relPath })
  }

  duplicateNote(relPath: string): Promise<NoteMeta> {
    return this.post<NoteMeta>('/api/notes/duplicate', { path: relPath })
  }

  async deleteNote(relPath: string): Promise<void> {
    await this.post<void>('/api/notes/delete', { path: relPath })
  }

  async emptyTrash(): Promise<void> {
    await this.post<void>('/api/notes/empty-trash')
  }

  async createFolder(folder: NoteFolder, subpath: string): Promise<void> {
    await this.post<void>('/api/folders/create', { folder, subpath })
  }

  async renameFolder(
    folder: NoteFolder,
    oldSubpath: string,
    newSubpath: string
  ): Promise<string> {
    const resp = await this.post<{ subpath: string }>('/api/folders/rename', {
      folder,
      oldSubpath,
      newSubpath
    })
    return resp.subpath
  }

  async deleteFolder(folder: NoteFolder, subpath: string): Promise<void> {
    await this.post<void>('/api/folders/delete', { folder, subpath })
  }
}
