import { afterEach, describe, expect, it, vi } from 'vitest'
import * as nodeFs from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CloudSyncUpsertMutation } from '@zennotes/bridge-contract/cloud-sync'
import { CloudServiceRequestError, createCloudSyncClient } from './cloud-sync-client'
import { CloudSyncPathRefusedError, cloudSyncPathRefusal } from '@zennotes/shared-domain/cloud-sync-refusal'
import { rememberCloudSyncUploadSource } from './cloud-sync-upload-source'

// Only this one: spying on the whole module also wraps the stream classes, and
// a wrapped ReadStream never opens its file.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  return { ...fs, createReadStream: vi.fn(fs.createReadStream) }
})

const INLINE_UPLOAD_LIMIT_BYTES = 5 * 1024 * 1024
const temporaryDirectories: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

describe('createCloudSyncClient', () => {
  it.each(['reject', 'early response'] as const)(
    'closes the file source before releasing the reservation after an upload %s',
    async (failure) => {
      const directory = await mkdtemp(path.join(os.tmpdir(), 'zennotes-upload-failure-'))
      temporaryDirectories.push(directory)
      const sourcePath = path.join(directory, 'image.jpg')
      const bytes = Buffer.alloc(8_100_000, 7)
      await writeFile(sourcePath, bytes)
      const mutation = upsertMutation(bytes.length, '')
      rememberCloudSyncUploadSource(mutation.content, sourcePath)
      const openFile = vi.spyOn(nodeFs, 'createReadStream')
      let destroyedBeforeAbort = false
      const fetchImplementation = vi.fn<typeof fetch>(async (input, options) => {
        const url = String(input)
        if (url.endsWith('/uploads') && options?.method === 'POST') {
          return jsonResponse({
            data: {
              id: 'interrupted',
              operation_id: mutation.operation_id,
              expected_bytes: bytes.length,
              upload: { method: 'PUT', url: 'https://objects.example.test/image', headers: {} }
            }
          })
        }
        if (url === 'https://objects.example.test/image') {
          if (failure === 'reject') throw new TypeError('fetch failed')
          return new Response(null, { status: 503 })
        }
        if (options?.method === 'DELETE') {
          destroyedBeforeAbort = openFile.mock.results[0]?.value.destroyed === true
          return new Response(null, { status: 204 })
        }
        throw new Error(`Unexpected request: ${url}`)
      })
      try {
        const client = createCloudSyncClient('https://zennotes.test', 'token', fetchImplementation)
        await expect(client.mutate('vault', { mutations: [mutation] })).rejects.toThrow()
        expect(destroyedBeforeAbort).toBe(true)
      } finally {
        // Keep the regression itself from leaking the old implementation's reader.
        for (const result of openFile.mock.results) result.value?.destroy()
      }
    }
  )

  it('authenticates requests without exposing the token in the URL', async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
    )
    const client = createCloudSyncClient(
      'https://zennotes.org/',
      'secret-token',
      fetchImplementation
    )

    await client.listVaults()

    expect(fetchImplementation).toHaveBeenCalledWith(
      'https://zennotes.org/api/v1/vaults',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer secret-token'
        })
      })
    )
    expect(fetchImplementation.mock.calls[0]?.[0]).not.toContain('secret-token')
  })

  it('preserves stable backend error codes', async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: 'FEATURE_NOT_ENTITLED', message: 'Upgrade required.' }
        }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      )
    )
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.listVaults()).rejects.toEqual(
      expect.objectContaining<Partial<CloudServiceRequestError>>({
        status: 403,
        code: 'FEATURE_NOT_ENTITLED',
        message: 'Upgrade required.'
      })
    )
  })

  it('surfaces Laravel validation messages', async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          message: 'The mutations.0.path field is required.',
          errors: {
            'mutations.0.path': ['The mutations.0.path field is required.']
          }
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      )
    )
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.mutate('vault-1', { mutations: [] })).rejects.toEqual(
      expect.objectContaining<Partial<CloudServiceRequestError>>({
        status: 422,
        code: null,
        message: 'The mutations.0.path field is required.'
      })
    )
  })

  it('surfaces field details from the cloud API validation envelope', async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'VALIDATION_FAILED',
            message: 'The request data is invalid.'
          },
          errors: {
            markdown: ['The markdown field must be present.']
          }
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      )
    )
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(
      client.publishNote({
        note_path: 'Empty.md',
        title: 'Empty',
        markdown: ''
      })
    ).rejects.toEqual(
      expect.objectContaining<Partial<CloudServiceRequestError>>({
        status: 422,
        code: 'VALIDATION_FAILED',
        message: 'The markdown field must be present.'
      })
    )
  })

  it('keeps which fields a 422 refused, so sync can set one path aside (#1004)', async () => {
    const refused = 'This path is not eligible for vault sync.'
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          error: { code: 'VALIDATION_FAILED', message: 'The request data is invalid.' },
          errors: { 'mutations.1.path': [refused] }
        },
        422
      )
    )
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)
    const body = {
      mutations: [
        { ...upsertMutation(4, 'YWJjZA=='), path: 'inbox/Note.md' },
        { ...upsertMutation(4, 'YWJjZA=='), operation_id: 'second', path: '.zennotes/agent-edits/inbox/Note.md.json' }
      ]
    }

    const error = await client.mutate('vault-1', body).catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      status: 422,
      code: 'VALIDATION_FAILED',
      message: refused,
      details: { errors: { 'mutations.1.path': [refused] } }
    })
    expect(cloudSyncPathRefusal(error, body)?.indices).toEqual([1])
  })

  it('names a direct upload refused for its path by its place in the batch, with what went before', async () => {
    const refused = 'This path is not eligible for vault sync.'
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 17)
    const small = { ...upsertMutation(4, 'YWJjZA=='), operation_id: 'small', item_id: 'small-item', path: 'inbox/Note.md' }
    const large = upsertMutation(bytes.byteLength, bytes.toString('base64'))
    const after = { ...small, operation_id: 'after', item_id: 'after-item', path: 'inbox/After.md' }
    const requests: string[] = []
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      requests.push(url.slice(url.lastIndexOf('/') + 1))
      if (url.endsWith('/mutations')) {
        return jsonResponse({
          acknowledged: [{ operation_id: 'small', item_id: 'small-item', revision: 1, sequence: 7 }],
          conflicts: [],
          cursor: 7
        })
      }
      if (url.endsWith('/uploads')) {
        return jsonResponse(
          { error: { code: 'VALIDATION_FAILED', message: 'The request data is invalid.' }, errors: { path: [refused] } },
          422
        )
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    const error = await client.mutate('vault-1', { mutations: [small, large, after] }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(CloudSyncPathRefusedError)
    const refusal = (error as CloudSyncPathRefusedError).refusal
    expect(refusal.indices).toEqual([1])
    expect(refusal.applied).toEqual({
      acknowledged: [{ operation_id: 'small', item_id: 'small-item', revision: 1, sequence: 7 }],
      conflicts: [],
      cursor: 7
    })
    expect(refusal.detail).toBe(`HTTP 422 · VALIDATION_FAILED · ${refused}`)
    // After.md was never sent; sync sends it again without the refused file.
    expect(requests).toEqual(['mutations', 'uploads'])
  })

  it('lets fetch set the multipart boundary for published-note assets', async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 42,
          slug: 'photo',
          url: 'https://zennotes.org/s/photo'
        }),
        {
          status: 201,
          headers: { 'Content-Type': 'application/json' }
        }
      )
    )
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await client.publishNote({
      note_path: 'Photo.md',
      title: 'Photo',
      markdown: '![Photo](photo.png)',
      assets: [
        {
          ref: 'photo.png',
          name: 'photo.png',
          mime: 'image/png',
          base64: 'AQID'
        }
      ]
    })

    const options = fetchImplementation.mock.calls[0]?.[1]
    expect(options?.body).toBeInstanceOf(FormData)
    expect(new Headers(options?.headers).has('Content-Type')).toBe(false)
  })

  it('streams a staged publish attachment to its presigned URL with an explicit length, never the token', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zennotes-publish-upload-'))
    temporaryDirectories.push(directory)
    const photo = path.join(directory, 'photo.png')
    await writeFile(photo, Buffer.from([1, 2, 3, 4]))
    const sent: Array<{ url: string; init: RequestInit; body: Buffer }> = []
    const fetchImplementation = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const chunks: Buffer[] = []
      for await (const chunk of init?.body as unknown as AsyncIterable<Buffer>) chunks.push(Buffer.from(chunk))
      sent.push({ url: String(input), init: init ?? {}, body: Buffer.concat(chunks) })
      return new Response(null, { status: 200 })
    }) as unknown as typeof fetch
    const client = createCloudSyncClient('https://zennotes.org', 'secret-token', fetchImplementation)
    const target = { ref: 'photo.png', method: 'PUT' as const, url: 'https://storage.test/shares/abc/photo.png?sig=1', headers: { Host: 'storage.test' } }

    await client.uploadPublishAsset(target, { mime: 'image/png', byteLength: 4, file: photo })

    expect(sent).toHaveLength(1)
    const headers = new Headers(sent[0]?.init.headers)
    expect(sent[0]?.url).toBe(target.url)
    expect(sent[0]?.init.method).toBe('PUT')
    expect(sent[0]?.init.redirect).toBe('error')
    expect(headers.get('content-length')).toBe('4')
    expect(headers.get('content-type')).toBe('image/png')
    expect(headers.get('authorization')).toBeNull()
    expect([...(sent[0]?.body ?? [])]).toEqual([1, 2, 3, 4])

    await expect(client.uploadPublishAsset(target, { mime: 'image/png', byteLength: 5, file: photo }))
      .rejects.toMatchObject({ code: 'DIRECT_UPLOAD_SIZE_MISMATCH' })
    await expect(client.uploadPublishAsset({ ...target, url: 'http://storage.test/x' }, { mime: 'image/png', byteLength: 4, file: photo }))
      .rejects.toThrow()
    expect(sent).toHaveLength(1)

    const refused = createCloudSyncClient('https://zennotes.org', 'secret-token', (async () =>
      new Response('denied', { status: 403 })) as unknown as typeof fetch)
    await expect(refused.uploadPublishAsset(target, { mime: 'image/png', byteLength: 4, bytes: new Uint8Array([1, 2, 3, 4]) }))
      .rejects.toMatchObject({ status: 403, code: 'DIRECT_UPLOAD_FAILED' })
  })

  it('keeps files at the inline limit in the mutation request', async () => {
    const fetchImplementation = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ acknowledged: [], conflicts: [], cursor: 0 }))
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await client.mutate('vault-1', {
      mutations: [upsertMutation(INLINE_UPLOAD_LIMIT_BYTES, 'inline')]
    })

    expect(fetchImplementation).toHaveBeenCalledTimes(1)
    expect(fetchImplementation.mock.calls[0]?.[0]).toBe(
      'https://zennotes.org/api/v1/vaults/vault-1/mutations'
    )
  })

  it('uploads files above the inline limit directly without sending the bearer token', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 7)
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zennotes-direct-upload-'))
    temporaryDirectories.push(directory)
    const sourcePath = path.join(directory, 'archive.zip')
    await writeFile(sourcePath, bytes)
    const mutation = upsertMutation(bytes.byteLength, '')
    rememberCloudSyncUploadSource(mutation.content, sourcePath)
    const acknowledgement = {
      operation_id: mutation.operation_id,
      item_id: mutation.item_id,
      revision: 3,
      sequence: 9
    }
    const uploadedBodies: Buffer[] = []
    let completionAttempts = 0
    const fetchImplementation = vi.fn<typeof fetch>(async (input, options) => {
      const url = String(input)
      if (url.endsWith('/uploads')) {
        return jsonResponse(
          {
            data: {
              id: 'upload-1',
              operation_id: mutation.operation_id,
              status: 'uploading',
              expected_bytes: bytes.byteLength,
              expires_at: '2026-08-19T18:30:00.000Z',
              upload: {
                method: 'PUT',
                url: 'https://objects.example.test/upload-1?signature=signed',
                // The Cloud service signs only the host: no length, no type.
                headers: { Host: 'objects.example.test', 'X-Upload-Header': 'signed-value' }
              }
            }
          },
          201
        )
      }
      if (url.startsWith('https://objects.example.test/')) {
        const chunks: Uint8Array[] = []
        for await (const chunk of options?.body as AsyncIterable<Uint8Array>) chunks.push(chunk)
        uploadedBodies.push(Buffer.concat(chunks))
        return new Response(null, { status: 200 })
      }
      if (url.endsWith('/complete')) {
        completionAttempts++
        if (completionAttempts === 1) {
          return jsonResponse(
            {
              error: { code: 'TEMPORARY_FAILURE', message: 'Try again.' }
            },
            503
          )
        }
        return jsonResponse({
          data: {
            id: 'upload-1',
            operation_id: mutation.operation_id,
            status: 'completed',
            result: {
              acknowledged: [acknowledgement],
              conflicts: [],
              cursor: 9
            }
          }
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient(
      'https://zennotes.org/',
      'secret-token',
      fetchImplementation
    )

    const result = await client.mutate('vault-1', { mutations: [mutation] })

    expect(result).toEqual({
      acknowledged: [acknowledgement],
      conflicts: [],
      cursor: 9
    })
    expect(fetchImplementation).toHaveBeenCalledTimes(4)
    expect(completionAttempts).toBe(2)

    const initiation = fetchImplementation.mock.calls[0]
    expect(initiation?.[0]).toBe('https://zennotes.org/api/v1/vaults/vault-1/uploads')
    expect(JSON.parse(String(initiation?.[1]?.body))).toEqual({
      operation_id: mutation.operation_id,
      item_id: mutation.item_id,
      base_revision: mutation.base_revision,
      path: mutation.path,
      kind: mutation.kind,
      content: {
        encoding: mutation.content.encoding,
        sha256: mutation.content.sha256,
        byte_length: mutation.content.byte_length,
        media_type: mutation.content.media_type
      }
    })

    const directUpload = fetchImplementation.mock.calls[1]
    expect(directUpload?.[0]).toBe('https://objects.example.test/upload-1?signature=signed')
    expect(directUpload?.[1]?.method).toBe('PUT')
    expect(directUpload?.[1]?.redirect).toBe('error')
    // The stream has no length of its own; without Content-Length the PUT
    // goes out chunked and object storage answers 411 (Discord, 2026-09-13).
    const putHeaders = new Headers(directUpload?.[1]?.headers)
    expect(putHeaders.get('Content-Length')).toBe(String(bytes.byteLength))
    expect(putHeaders.get('Content-Type')).toBe(mutation.content.media_type)
    expect(putHeaders.get('X-Upload-Header')).toBe('signed-value')
    expect(putHeaders.has('Authorization')).toBe(false)
    expect(uploadedBodies[0]?.byteLength).toBe(bytes.byteLength)
    expect(uploadedBodies[0]?.[0]).toBe(7)
    expect(uploadedBodies[0]?.at(-1)).toBe(7)

    const completion = fetchImplementation.mock.calls[3]
    expect(completion?.[0]).toBe(
      'https://zennotes.org/api/v1/vaults/vault-1/uploads/upload-1/complete'
    )
    expect(new Headers(completion?.[1]?.headers).get('Authorization')).toBe('Bearer secret-token')
  })

  it('keeps a Content-Length and Content-Type the service already set', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 7)
    const directory = await mkdtemp(path.join(os.tmpdir(), 'zennotes-direct-upload-'))
    temporaryDirectories.push(directory)
    const sourcePath = path.join(directory, 'archive.zip')
    await writeFile(sourcePath, bytes)
    const mutation = upsertMutation(bytes.byteLength, '')
    rememberCloudSyncUploadSource(mutation.content, sourcePath)
    const fetchImplementation = vi.fn<typeof fetch>(async (input, options) => {
      const url = String(input)
      if (url.endsWith('/uploads')) {
        return jsonResponse(
          {
            data: {
              id: 'upload-1',
              operation_id: mutation.operation_id,
              status: 'uploading',
              expected_bytes: bytes.byteLength,
              expires_at: '2026-08-19T18:30:00.000Z',
              upload: {
                method: 'PUT',
                url: 'https://objects.example.test/upload-1?signature=signed',
                headers: {
                  'Content-Length': String(bytes.byteLength),
                  'Content-Type': 'application/zip'
                }
              }
            }
          },
          201
        )
      }
      if (url.startsWith('https://objects.example.test/')) {
        for await (const _chunk of options?.body as AsyncIterable<Uint8Array>) {
          /* drain */
        }
        return new Response(null, { status: 200 })
      }
      if (url.endsWith('/complete')) {
        return jsonResponse({
          data: {
            id: 'upload-1',
            operation_id: mutation.operation_id,
            status: 'completed',
            result: { acknowledged: [], conflicts: [], cursor: 9 }
          }
        })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org/', 'secret-token', fetchImplementation)

    await client.mutate('vault-1', { mutations: [mutation] })

    const putHeaders = new Headers(fetchImplementation.mock.calls[1]?.[1]?.headers)
    expect(putHeaders.get('Content-Length')).toBe(String(bytes.byteLength))
    expect(putHeaders.get('Content-Type')).toBe('application/zip')
  })

  it('aborts the upload reservation when object storage rejects the PUT', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 11)
    const mutation = upsertMutation(bytes.byteLength, bytes.toString('base64'))
    const fetchImplementation = vi.fn<typeof fetch>(async (input, options) => {
      const url = String(input)
      if (url.endsWith('/uploads') && options?.method === 'POST') {
        return jsonResponse(
          {
            data: {
              id: 'upload-2',
              operation_id: mutation.operation_id,
              status: 'uploading',
              expected_bytes: bytes.byteLength,
              expires_at: '2026-08-19T18:30:00.000Z',
              upload: {
                method: 'PUT',
                url: 'https://objects.example.test/upload-2',
                headers: { 'Content-Type': 'application/octet-stream' }
              }
            }
          },
          201
        )
      }
      if (url === 'https://objects.example.test/upload-2') {
        return new Response(null, { status: 503 })
      }
      if (url.endsWith('/uploads/upload-2') && options?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.mutate('vault-1', { mutations: [mutation] })).rejects.toEqual(
      expect.objectContaining<Partial<CloudServiceRequestError>>({
        status: 503,
        code: 'DIRECT_UPLOAD_FAILED'
      })
    )

    expect(fetchImplementation.mock.calls.at(-1)?.[0]).toBe(
      'https://zennotes.org/api/v1/vaults/vault-1/uploads/upload-2'
    )
    expect(fetchImplementation.mock.calls.at(-1)?.[1]?.method).toBe('DELETE')
  })

  it('rejects insecure non-local upload URLs and releases the reservation', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 12)
    const mutation = upsertMutation(bytes.byteLength, bytes.toString('base64'))
    const fetchImplementation = vi.fn<typeof fetch>(async (input, options) => {
      const url = String(input)
      if (url.endsWith('/uploads') && options?.method === 'POST') {
        return jsonResponse(
          {
            data: {
              id: 'upload-insecure',
              operation_id: mutation.operation_id,
              status: 'uploading',
              expected_bytes: bytes.byteLength,
              expires_at: '2026-08-19T18:30:00.000Z',
              upload: {
                method: 'PUT',
                url: 'http://objects.example.test/upload-insecure',
                headers: { 'Content-Type': 'application/octet-stream' }
              }
            }
          },
          201
        )
      }
      if (url.endsWith('/uploads/upload-insecure') && options?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.mutate('vault-1', { mutations: [mutation] })).rejects.toEqual(
      expect.objectContaining<Partial<CloudServiceRequestError>>({
        status: 0,
        code: 'INSECURE_DIRECT_UPLOAD_URL'
      })
    )

    expect(fetchImplementation).toHaveBeenCalledTimes(2)
    expect(fetchImplementation.mock.calls.at(-1)?.[1]?.method).toBe('DELETE')
  })

  it('rejects mismatched upload instructions before sending file contents', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 14)
    const mutation = upsertMutation(bytes.byteLength, bytes.toString('base64'))
    const fetchImplementation = vi.fn<typeof fetch>(async (input, options) => {
      const url = String(input)
      if (url.endsWith('/uploads') && options?.method === 'POST') {
        return jsonResponse(
          {
            data: {
              id: 'upload-mismatch',
              operation_id: mutation.operation_id,
              status: 'uploading',
              expected_bytes: bytes.byteLength - 1,
              expires_at: '2026-08-19T18:30:00.000Z',
              upload: {
                method: 'PUT',
                url: 'https://objects.example.test/upload-mismatch',
                headers: { 'Content-Type': 'application/octet-stream' }
              }
            }
          },
          201
        )
      }
      if (url.endsWith('/uploads/upload-mismatch') && options?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.mutate('vault-1', { mutations: [mutation] })).rejects.toEqual(
      expect.objectContaining<Partial<CloudServiceRequestError>>({
        status: 0,
        code: 'INVALID_DIRECT_UPLOAD_RESPONSE'
      })
    )

    expect(fetchImplementation).toHaveBeenCalledTimes(2)
    expect(fetchImplementation.mock.calls.at(-1)?.[1]?.method).toBe('DELETE')
  })

  it('returns direct-upload initiation conflicts through the normal sync response', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 13)
    const mutation = upsertMutation(bytes.byteLength, bytes.toString('base64'))
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/uploads')) {
        return jsonResponse(
          {
            error: {
              code: 'REVISION_CONFLICT',
              message: 'The item changed before the upload could start.',
              details: {
                current_revision: 4,
                current_path: 'attachments/archive.zip'
              }
            }
          },
          409
        )
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.mutate('vault-1', { mutations: [mutation] })).resolves.toEqual({
      acknowledged: [],
      conflicts: [
        {
          operation_id: mutation.operation_id,
          item_id: mutation.item_id,
          code: 'REVISION_CONFLICT',
          current_revision: 4,
          current_path: 'attachments/archive.zip'
        }
      ],
      cursor: 0
    })
  })

  it('preserves structured capacity details from a direct-upload conflict', async () => {
    const bytes = Buffer.alloc(INLINE_UPLOAD_LIMIT_BYTES + 1, 15)
    const mutation = upsertMutation(bytes.byteLength, bytes.toString('base64'))
    const fetchImplementation = vi.fn<typeof fetch>(async (input) => {
      const url = String(input)
      if (url.endsWith('/uploads')) {
        return jsonResponse(
          {
            error: {
              code: 'CAPACITY_EXCEEDED',
              message: 'This upload would exceed the current Cloud capacity.',
              details: {
                dimension: 'sync_active_items',
                used: 100,
                reserved: 0,
                limit: 100,
                projected: 101,
                can_retry_after_reduction: true
              }
            }
          },
          409
        )
      }
      throw new Error(`Unexpected request: ${url}`)
    })
    const client = createCloudSyncClient('https://zennotes.org', 'token', fetchImplementation)

    await expect(client.mutate('vault-1', { mutations: [mutation] })).resolves.toEqual({
      acknowledged: [],
      conflicts: [
        {
          operation_id: mutation.operation_id,
          item_id: mutation.item_id,
          code: 'CAPACITY_EXCEEDED',
          current_revision: null,
          current_path: null,
          capacity: {
            dimension: 'sync_active_items',
            used: 100,
            reserved: 0,
            limit: 100,
            projected: 101,
            can_retry_after_reduction: true
          }
        }
      ],
      cursor: 0
    })
  })
})

function upsertMutation(byteLength: number, data: string): CloudSyncUpsertMutation {
  return {
    type: 'upsert',
    operation_id: '4b66f4b4-08f9-4e5a-a300-686ed4ef7e92',
    item_id: '9b0ff39e-7ace-4fae-82aa-9f80a7458543',
    base_revision: 2,
    path: 'attachments/archive.zip',
    kind: 'binary',
    content: {
      encoding: 'base64',
      data,
      sha256: 'a'.repeat(64),
      byte_length: byteLength,
      media_type: 'application/octet-stream'
    }
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}
