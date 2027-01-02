/**
 * ZenNotes MCP server. Exposes the vault operations defined in
 * ./vault-ops as MCP tools, and ships a note-taker-focused system
 * instruction so the model knows how to behave against real human-
 * curated notes.
 *
 * The transport-binding entry `runMcpServer()` is shared between the
 * legacy stdio entry (./index.ts, kept for backwards-compat with
 * already-installed clients) and the new `zn mcp` CLI subcommand.
 */

import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'

import { resolveInstructions } from './instructions-store.js'
import { createBackend, servedTarget, type VaultBackend } from '../cli/backend.js'
import { runRecordingAgentEdit } from './agent-edit-recorder.js'
import {
  REMOTE_TOKEN_ENV,
  resolveDefaultTarget,
  sameServer,
  sameVault,
  type VaultTarget
} from '../cli/vault-target.js'
import { RefusedRedirectError, RemoteRequestError } from '../main/remote/connection.js'
import { plannedDayOfTaskText, treatRecordPagesAsNotes, type NoteFolder } from './vault-ops.js'
import { addComment, listCommentThreads, replyToComment, resolveComment } from './comment-ops.js'
import {
  isMcpScopeActive,
  isMcpScopeRestricted,
  isMcpToolOffered,
  MCP_SCOPE_VAULT_INFO_NOTE,
  mcpScopeInstructions,
  mcpToolAnnotations,
  type McpScope
} from '@shared/mcp-scope'
import { outsideTemplateFolder } from '@shared/template-folder'
import { ScopedBackend, scopeBackend, scrubVaultRoot } from './scoped-backend.js'
import { ASSET_TOOLS, LIST_ASSETS_TOOL } from './asset-tools.js'
import { DATABASE_TOOLS } from './database-tools.js'
import { DATABASE_DESIGN_TOOLS } from './database-design-tools.js'
import { WORK_TOOLS } from './work-tools.js'
import {
  optionalBoolean,
  optionalNumber,
  optionalString,
  optionalStringArray,
  CutShortList,
  limited,
  RawToolResult,
  requireFolder,
  requireString,
  type ToolDef,
  wellFormedArguments
} from './tool-support.js'

/** A vault as an assistant sees it: on this machine, a database's record pages are
 *  notes, as they are on a server. */
function openVaultForAssistant(target: VaultTarget): VaultBackend {
  const backend = createBackend(target)
  if (backend.kind === 'local') treatRecordPagesAsNotes(backend.root)
  return backend
}

/* ---------- Comment authorship ---------------------------------------- */

// The MCP client's name from the initialize handshake ("claude-code",
// "claude-ai", "codex-cli"), read as a display name so a comment left by an
// assistant says who left it. Set once the session is initialized; the
// fallback covers direct callTool use and clients that send nothing.
let connectedClientName: string | null = null

const CLIENT_DISPLAY_NAMES: Record<string, string> = {
  'claude-ai': 'Claude',
  'claude-code': 'Claude Code',
  'claude-desktop': 'Claude',
  'codex-cli': 'Codex',
  codex: 'Codex'
}

export function commentAuthorForClient(clientName: string | null | undefined): string {
  const raw = (clientName ?? '').trim()
  if (!raw) return 'Assistant'
  const known = CLIENT_DISPLAY_NAMES[raw.toLowerCase()]
  if (known) return known
  return raw
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ')
}

function defaultCommentAuthor(): string {
  return commentAuthorForClient(connectedClientName)
}

/* ---------- Tool definitions ----------------------------------------- */

const TOOLS: ToolDef[] = [
  {
    schema: {
      name: 'vault_info',
      description:
        'Return where the currently configured ZenNotes vault lives (a folder on this machine, or a self-hosted server the desktop app is connected to) and its top-level layout. Call this once at the start of a session to confirm you are pointing at the right vault, and to learn whether the user runs in `inbox` or `root` primary mode (the answer changes how every other tool behaves).',
      inputSchema: { type: 'object', properties: {} }
    },
    handler: async (_args, backend, context) => {
      const scoped = backend instanceof ScopedBackend ? backend : null
      const [description, folders] = await Promise.all([
        backend.describe(),
        // A scope that shares nothing still answers vault_info, with the
        // reason under access.blocked.
        scoped ? backend.listFolders().catch(() => []) : backend.listFolders()
      ])
      const primaryNotesLocation = description.primaryNotesLocation
      const isRootMode = primaryNotesLocation === 'root'
      const switchNote = context?.previous
        ? `The vault changed: until this call the session worked in ${describeTarget(context.previous, !!scoped)}. Every tool runs here now, and paths or content you got from the previous vault do not apply to this one. `
        : ''
      const pathNotes =
        'IMPORTANT: Always use the `path` returned by other tools verbatim. Never prepend `inbox/` to a path you got back from list_notes / create_note / read_note. ' +
        (isRootMode
          ? 'This vault uses ROOT mode: notes for the conceptual `inbox` folder live directly at the vault root (e.g. `MyNote.md`), not under `inbox/`. The folders quick/, archive/, trash/ are real subdirectories at the root.'
          : 'This vault uses INBOX mode: notes for the conceptual `inbox` folder live under `inbox/` (e.g. `inbox/MyNote.md`).')
      if (scoped) {
        // An assistant with scoped access gets no absolute paths: it has no
        // use for them, and they name the user's home folder.
        return {
          kind: description.kind,
          ...(description.kind === 'remote'
            ? { server: description.baseUrl, serverName: description.name || null }
            : {}),
          primaryNotesLocation,
          topFolders: ['inbox', 'quick', 'archive', 'trash'],
          subfolders: folders,
          access: await scoped.accessInfo(),
          notes:
            switchNote +
            pathNotes +
            (isMcpScopeRestricted(scoped.scope) ? MCP_SCOPE_VAULT_INFO_NOTE : '')
        }
      }
      if (description.kind === 'remote') {
        // The workspace the desktop app has open is a server (#688). Every
        // tool reads and writes through its HTTP API; the only thing this
        // process cannot get from the app is its token.
        return {
          kind: 'remote',
          server: description.baseUrl,
          serverName: description.name || null,
          vaultPath: description.vaultPath,
          vaultName: description.vaultName,
          primaryNotesLocation,
          topFolders: ['inbox', 'quick', 'archive', 'trash'],
          subfolders: folders,
          authConfigured: description.authConfigured,
          notes:
            switchNote +
            'This vault lives on a self-hosted ZenNotes server, the workspace the desktop app currently has open. Every tool works on it through the server API; paths are vault-relative POSIX paths exactly as the server reports them. ' +
            pathNotes +
            (description.authConfigured
              ? ''
              : ` No token is configured for this server in this process. If calls fail with 401, ${tokenHint(description.baseUrl)}`)
        }
      }
      const vault = description.root
      return {
        kind: 'local',
        vaultRoot: vault,
        primaryNotesLocation,
        // Where the conceptual `inbox` folder actually lives on disk.
        // In root mode, inbox notes are at the vault root; in inbox
        // mode they sit in <vaultRoot>/inbox.
        inboxAbsolutePath: isRootMode ? vault : `${vault}/inbox`,
        topFolders: ['inbox', 'quick', 'archive', 'trash'],
        subfolders: folders,
        notes: switchNote + pathNotes
      }
    }
  },
  {
    schema: {
      name: 'list_notes',
      description:
        "List notes in the vault with metadata (title, folder, tags, wikilinks, excerpt, timestamps). Optional filters narrow by folder, tag, or wikilink target. Use this before editing to pick the right note. Trashed notes are included only when folder='trash' is explicit. The returned `path` field is the canonical reference: pass it back verbatim to read_note / write_note / move_note. In `primaryNotesLocation: root` vaults, inbox notes have a path WITHOUT an `inbox/` prefix (e.g. `MyNote.md`); never add one. Each note also carries `link`, a clickable zennotes:// URL that opens it in the app; use it verbatim when rendering note titles as markdown links for the user.",
      inputSchema: {
        type: 'object',
        properties: {
          folder: {
            type: 'string',
            enum: ['inbox', 'quick', 'archive', 'trash'],
            description: 'Only return notes in this top-level folder.'
          },
          subpath: {
            type: 'string',
            description:
              'POSIX subpath under the folder (e.g. "Work/Meetings"). Requires folder to be set.'
          },
          tag: {
            type: 'string',
            description:
              'Only return notes that contain this #tag. Notes in the vault’s template folder are left out.'
          },
          wikilinkTo: {
            type: 'string',
            description: 'Only return notes that link to a note with this title.'
          },
          updatedSinceMs: {
            type: 'number',
            description: 'Only return notes updated at or after this epoch millisecond timestamp.'
          },
          limit: {
            type: 'number',
            description: 'Cap the number of notes returned. Default: 200.'
          }
        }
      }
    },
    handler: async (args, backend) => {
      const folder = args.folder ? requireFolder(args, 'folder') : null
      const sub = optionalString(args, 'subpath')
      const tag = optionalString(args, 'tag')?.toLowerCase()
      const wikilinkTo = optionalString(args, 'wikilinkTo')?.toLowerCase()
      const since = optionalNumber(args, 'updatedSinceMs')
      const limit = optionalNumber(args, 'limit') ?? 200
      let notes = await backend.listNotes()
      if (folder) notes = notes.filter((n) => n.folder === folder)
      else notes = notes.filter((n) => n.folder !== 'trash')
      if (sub) {
        const prefix = `${folder ?? ''}/${sub.replace(/^\/+|\/+$/g, '')}/`
        notes = notes.filter((n) => n.path.startsWith(prefix))
      }
      if (tag) {
        // A tag finds no template (#1024): its tags are the note it will make.
        notes = outsideTemplateFolder(notes, await backend.templateFolder()).filter((n) =>
          n.tags.map((t) => t.toLowerCase()).includes(tag)
        )
      }
      if (wikilinkTo) {
        notes = notes.filter((n) =>
          n.wikilinks.some((w) => w.toLowerCase() === wikilinkTo)
        )
      }
      if (since != null) notes = notes.filter((n) => n.updatedAt >= since)
      notes.sort((a, b) => b.updatedAt - a.updatedAt)
      return limited(notes, limit, 'matching notes')
    }
  },
  {
    schema: {
      name: 'list_folders',
      description: 'List every subfolder in the vault grouped by top-level folder.',
      inputSchema: { type: 'object', properties: {} }
    },
    handler: async (_args, backend) => await backend.listFolders()
  },
  LIST_ASSETS_TOOL,
  {
    schema: {
      name: 'read_note',
      description:
        'Read the full body and metadata of a single note. Always read before you write. Use the path verbatim from list_notes / search_* / create_note. Never invent or prefix it.',
      inputSchema: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description:
              'Vault-relative POSIX path exactly as another tool returned it. In `primaryNotesLocation: root` vaults this looks like "MyNote.md"; in `inbox` mode it looks like "inbox/MyNote.md". Pass it through unchanged.'
          }
        },
        required: ['path']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      return await backend.readNote(rel)
    }
  },
  {
    schema: {
      name: 'write_note',
      description:
        'Overwrite the full body of an existing note. Destructive, so prefer append_to_note / replace_in_note for incremental edits. Keep frontmatter intact unless the user asked you to change it.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative POSIX path.' },
          body: { type: 'string', description: 'New full markdown body.' }
        },
        required: ['path', 'body']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const body = args['body']
      if (typeof body !== 'string') throw new Error('body must be a string')
      return await backend.writeNote(rel, body)
    }
  },
  {
    schema: {
      name: 'create_note',
      description:
        'Create a new note. Always picks a non-conflicting filename by appending a counter if needed. Use the `path` from the response to refer to the note in any follow-up tool calls. DO NOT reconstruct it from `folder + title`. In root-mode vaults, `folder: "inbox"` means the note lands directly at the vault root with a path like "MyNote.md" (no inbox/ prefix).',
      inputSchema: {
        type: 'object',
        properties: {
          folder: {
            type: 'string',
            enum: ['inbox', 'quick', 'archive'],
            description:
              'Conceptual folder. Refuses "trash". In `primaryNotesLocation: inbox` vaults, "inbox" maps to <root>/inbox/; in `primaryNotesLocation: root` vaults, "inbox" maps to the vault root itself. quick/ and archive/ are always real subdirectories. Default if omitted: "inbox".'
          },
          title: {
            type: 'string',
            description:
              'Human-readable title. Becomes the filename (sanitized). Optional; defaults to "Untitled".'
          },
          subpath: {
            type: 'string',
            description:
              'POSIX subpath under the folder. Example: "Work/Research". Missing parents are created.'
          },
          body: {
            type: 'string',
            description: 'Initial markdown body. Defaults to "# <title>\\n\\n".'
          }
        }
      }
    },
    handler: async (args, backend) => {
      const folder = args.folder ? requireFolder(args, 'folder') : ('inbox' as NoteFolder)
      if (folder === 'trash') throw new Error('Refusing to create a note directly in trash/')
      const title = optionalString(args, 'title')
      const subpath = optionalString(args, 'subpath') ?? ''
      const body = optionalString(args, 'body')
      return await backend.createNote(folder, title, subpath, body)
    }
  },
  {
    schema: {
      name: 'rename_note',
      description:
        'Rename a note in place (filename only, same folder). Check backlinks() first so you can warn the user about dangling wikilinks.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          newTitle: { type: 'string' }
        },
        required: ['path', 'newTitle']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const title = requireString(args, 'newTitle')
      return await backend.renameNote(rel, title)
    }
  },
  {
    schema: {
      name: 'move_note',
      description:
        'Move a note to a new folder or subfolder. Use archive_note/unarchive_note/move_to_trash for the special destinations rather than this tool.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          targetFolder: { type: 'string', enum: ['inbox', 'quick', 'archive', 'trash'] },
          targetSubpath: { type: 'string', description: 'Optional POSIX subpath under the folder.' }
        },
        required: ['path', 'targetFolder']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const folder = requireFolder(args, 'targetFolder')
      const sub = optionalString(args, 'targetSubpath') ?? ''
      return await backend.moveNote(rel, folder, sub)
    }
  },
  {
    schema: {
      name: 'duplicate_note',
      description: 'Duplicate a note next to itself with a " copy" suffix.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path']
      }
    },
    handler: async (args, backend) => await backend.duplicateNote(requireString(args, 'path'))
  },
  {
    schema: {
      name: 'move_to_trash',
      description: 'Soft-delete: move the note into trash/. Reversible via restore_from_trash.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path']
      }
    },
    handler: async (args, backend) => await backend.moveToTrash(requireString(args, 'path'))
  },
  {
    schema: {
      name: 'restore_from_trash',
      description: 'Restore a trashed note back to inbox/.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path']
      }
    },
    handler: async (args, backend) => await backend.restoreFromTrash(requireString(args, 'path'))
  },
  {
    schema: {
      name: 'empty_trash',
      description:
        'Permanently delete every note in trash/. Confirm with the user before calling: this is irreversible.',
      inputSchema: {
        type: 'object',
        properties: {
          confirm: {
            type: 'boolean',
            description: 'Must be true. Prevents accidental triggers.'
          }
        },
        required: ['confirm']
      }
    },
    handler: async (args, backend) => {
      if (args.confirm !== true) {
        throw new Error('empty_trash requires confirm=true. Ask the user first.')
      }
      await backend.emptyTrash()
      return { ok: true }
    }
  },
  {
    schema: {
      name: 'delete_note',
      description:
        'Permanently delete a single note file. Prefer move_to_trash unless the user explicitly asked for a hard delete.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          confirm: { type: 'boolean' }
        },
        required: ['path', 'confirm']
      }
    },
    handler: async (args, backend) => {
      if (args.confirm !== true) throw new Error('delete_note requires confirm=true.')
      await backend.deleteNote(requireString(args, 'path'))
      return { ok: true }
    }
  },
  {
    schema: {
      name: 'archive_note',
      description: 'Move a note into archive/.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path']
      }
    },
    handler: async (args, backend) => await backend.archiveNote(requireString(args, 'path'))
  },
  {
    schema: {
      name: 'unarchive_note',
      description: 'Move an archived note back to inbox/.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path']
      }
    },
    handler: async (args, backend) => await backend.unarchiveNote(requireString(args, 'path'))
  },
  {
    schema: {
      name: 'create_folder',
      description: 'Create a subfolder under inbox/, quick/, or archive/.',
      inputSchema: {
        type: 'object',
        properties: {
          folder: { type: 'string', enum: ['inbox', 'quick', 'archive'] },
          subpath: { type: 'string' }
        },
        required: ['folder', 'subpath']
      }
    },
    handler: async (args, backend) => {
      const folder = requireFolder(args, 'folder')
      if (folder === 'trash') throw new Error('Refusing to create subfolders inside trash/')
      await backend.createFolder(folder, requireString(args, 'subpath'))
      return { ok: true }
    }
  },
  {
    schema: {
      name: 'rename_folder',
      description: 'Rename or move a subfolder in place.',
      inputSchema: {
        type: 'object',
        properties: {
          folder: { type: 'string', enum: ['inbox', 'quick', 'archive'] },
          oldSubpath: { type: 'string' },
          newSubpath: { type: 'string' }
        },
        required: ['folder', 'oldSubpath', 'newSubpath']
      }
    },
    handler: async (args, backend) => {
      const folder = requireFolder(args, 'folder')
      if (folder === 'trash') throw new Error('Cannot rename inside trash/')
      return await backend.renameFolder(
        folder,
        requireString(args, 'oldSubpath'),
        requireString(args, 'newSubpath')
      )
    }
  },
  {
    schema: {
      name: 'delete_folder',
      description:
        'Delete a subfolder and everything inside it. Destructive. Confirm with the user first.',
      inputSchema: {
        type: 'object',
        properties: {
          folder: { type: 'string', enum: ['inbox', 'quick', 'archive'] },
          subpath: { type: 'string' },
          confirm: { type: 'boolean' }
        },
        required: ['folder', 'subpath', 'confirm']
      }
    },
    handler: async (args, backend) => {
      if (args.confirm !== true) throw new Error('delete_folder requires confirm=true.')
      const folder = requireFolder(args, 'folder')
      if (folder === 'trash') throw new Error('Cannot delete inside trash/')
      await backend.deleteFolder(folder, requireString(args, 'subpath'))
      return { ok: true }
    }
  },
  {
    schema: {
      name: 'search_text',
      description:
        'Full-text search across live notes (inbox/quick/archive), leaving out the vault’s template folder. Returns line-level matches with path, line number, and preview. Cheap first step when the user says "find" or "where did I write".',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: {
            type: 'number',
            description: 'Cap the number of matching lines returned. Default: 80.'
          }
        },
        required: ['query']
      }
    },
    handler: async (args, backend) => {
      const query = requireString(args, 'query')
      const asked = optionalNumber(args, 'limit') ?? 80
      const limit = asked <= 0 ? 80 : asked
      // One match past the limit tells that there are more, without reading the
      // rest of the vault.
      const matches = await backend.searchText(query, limit + 1)
      if (matches.length <= limit) return matches
      return new CutShortList(
        matches.slice(0, limit),
        `Only the first ${limit} matching lines are listed, and there are more. Pass a higher limit for the rest.`
      )
    }
  },
  {
    schema: {
      name: 'search_by_title',
      description:
        'Fuzzy-match notes by title (case-insensitive substring). Good for "open my note about …".',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: {
            type: 'number',
            description: 'Cap the number of notes returned, the last updated first. Default: 20.'
          }
        },
        required: ['query']
      }
    },
    handler: async (args, backend) => {
      const needle = requireString(args, 'query').toLowerCase()
      const limit = optionalNumber(args, 'limit') ?? 20
      const all = await backend.listNotes()
      const matches = all
        .filter((n) => n.folder !== 'trash' && n.title.toLowerCase().includes(needle))
        .sort((a, b) => b.updatedAt - a.updatedAt)
      return limited(matches, limit, 'matching notes')
    }
  },
  {
    schema: {
      name: 'search_by_tag',
      description:
        'Find notes carrying a specific inline #tag. Tags are case-insensitive; pass the name with or without the leading #. Notes in the vault’s template folder are left out.',
      inputSchema: {
        type: 'object',
        properties: {
          tag: { type: 'string' },
          limit: {
            type: 'number',
            description: 'Cap the number of notes returned, the last updated first. Default: 200.'
          }
        },
        required: ['tag']
      }
    },
    handler: async (args, backend) => {
      const raw = requireString(args, 'tag').replace(/^#/, '').toLowerCase()
      const limit = optionalNumber(args, 'limit') ?? 200
      const all = outsideTemplateFolder(await backend.listNotes(), await backend.templateFolder())
      const matches = all
        .filter(
          (n) => n.folder !== 'trash' && n.tags.map((t) => t.toLowerCase()).includes(raw)
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
      return limited(matches, limit, 'matching notes')
    }
  },
  {
    schema: {
      name: 'list_tags',
      description:
        'Enumerate every #tag used in the vault (excluding trash and the template folder) with the count of notes carrying it.',
      inputSchema: { type: 'object', properties: {} }
    },
    handler: async (_args, backend) => {
      const all = outsideTemplateFolder(await backend.listNotes(), await backend.templateFolder())
      const counts = new Map<string, number>()
      for (const n of all) {
        if (n.folder === 'trash') continue
        for (const t of n.tags) {
          const key = t.toLowerCase()
          counts.set(key, (counts.get(key) ?? 0) + 1)
        }
      }
      return [...counts.entries()]
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    }
  },
  {
    schema: {
      name: 'backlinks',
      description:
        'Return every note that links to the given note via [[wikilink]]. Run this before renaming a note: the rename will orphan these links.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative path to the target note.' }
        },
        required: ['path']
      }
    },
    handler: async (args, backend) => await backend.backlinks(requireString(args, 'path'))
  },
  {
    schema: {
      name: 'list_tasks',
      description:
        'Return every task (markdown checkbox) in live notes with parsed metadata: due date, priority, @waiting, tags, status, the column a Kanban board grouped by status shows it in (a task note’s `status:`, a line’s `@status:`, or the frontmatter `status:` of its note), and scheduled, the day the task is planned for (a line’s `@scheduled:`, a task note’s `scheduled:`). The app shows a task on its scheduled day when it has one and on its due date otherwise; due stays the deadline. Filter by state, priority, due date range, tag, or folder.',
      inputSchema: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: ['open', 'done', 'waiting', 'all'],
            description:
              'The task’s state, not its status column. open = not done, cancelled or waiting (default). done = checked. waiting = has @waiting. all = everything.'
          },
          priority: {
            type: 'string',
            enum: ['high', 'med', 'low'],
            description: 'Only tasks at this priority.'
          },
          dueBefore: { type: 'string', description: 'YYYY-MM-DD exclusive upper bound.' },
          dueAfter: { type: 'string', description: 'YYYY-MM-DD inclusive lower bound.' },
          tag: { type: 'string' },
          folder: {
            type: 'string',
            enum: ['inbox', 'quick', 'archive']
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Alternative to tag: require ALL of these tags.'
          },
          includeExcluded: {
            type: 'boolean',
            description:
              'Also scan notes opted out of Tasks (frontmatter `tasks: false` / `tasks: note`), folders on the vault\'s excluded list, its template folder, and notes outside its Task folders. Default false: excluded tasks are invisible.'
          }
        }
      }
    },
    handler: async (args, backend) => {
      const status = (optionalString(args, 'status') as
        | 'open'
        | 'done'
        | 'waiting'
        | 'all'
        | undefined) ?? 'open'
      const includeExcluded = args.includeExcluded === true
      const priority = optionalString(args, 'priority') as 'high' | 'med' | 'low' | undefined
      const dueBefore = optionalString(args, 'dueBefore')
      const dueAfter = optionalString(args, 'dueAfter')
      const tag = optionalString(args, 'tag')?.toLowerCase()
      const tags = optionalStringArray(args, 'tags')?.map((t) => t.toLowerCase())
      const folder = args.folder
        ? (requireFolder(args, 'folder') as 'inbox' | 'quick' | 'archive')
        : null
      const scanned = await backend.scanAllTasks(includeExcluded ? { includeExcluded: true } : undefined)
      // The local scanner reports a checkbox line's planned day; a remote
      // vault's server may not yet, so it is read from the line here.
      const all = scanned.map((t) => {
        if (t.kind === 'file' || t.scheduled) return t
        const scheduled = plannedDayOfTaskText(t.rawText ?? '')
        return scheduled ? { ...t, scheduled } : t
      })
      return all.filter((t) => {
        if (folder && t.noteFolder !== folder) return false
        // A `[>]` record's live copy sits in the destination note; listing the
        // record as open doubled every carried task for agents (#611 review).
        // A `[-]` cancelled task is abandoned, so it is not open either (#450, #476).
        if (status === 'open' && (t.checked || t.waiting || t.forwarded || t.cancelled)) {
          return false
        }
        if (status === 'done' && !t.checked) return false
        if (status === 'waiting' && !t.waiting) return false
        if (priority && t.priority !== priority) return false
        if (dueBefore && (!t.due || t.due >= dueBefore)) return false
        if (dueAfter && (!t.due || t.due < dueAfter)) return false
        if (tag && !t.tags.map((x) => x.toLowerCase()).includes(tag)) return false
        if (tags && !tags.every((need) => t.tags.map((x) => x.toLowerCase()).includes(need))) {
          return false
        }
        return true
      })
    }
  },
  {
    schema: {
      name: 'toggle_task',
      description:
        'Flip a task’s checkbox state using its id from list_tasks ("<path>#<index>"). An id counts the task’s position in its note, so list_tasks again after that note changes. Finishing a task with `@repeat:` writes its next occurrence above it and returns the finished one under its new id. Returns the updated task, or null if the id no longer matches a task.',
      inputSchema: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'Task id: sourcePath#taskIndex.'
          }
        },
        required: ['id']
      }
    },
    handler: async (args, backend) => await backend.toggleTask(requireString(args, 'id'))
  },
  {
    schema: {
      name: 'append_to_note',
      description:
        'Append markdown to the end of a note (inserts a blank line separator if needed). Preferred for adding entries to daily logs, running lists, meeting notes.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          text: { type: 'string', description: 'Markdown to append (no leading newline needed).' }
        },
        required: ['path', 'text']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const text = requireString(args, 'text')
      return await backend.appendToNote(rel, text)
    }
  },
  {
    schema: {
      name: 'prepend_to_note',
      description:
        'Insert markdown at the top of a note, after any frontmatter block. Good for "pin this to the top" or adding a banner.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          text: { type: 'string' }
        },
        required: ['path', 'text']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const text = requireString(args, 'text')
      return await backend.prependToNote(rel, text)
    }
  },
  {
    schema: {
      name: 'insert_at_line',
      description:
        'Insert text before a given zero-based line number. Line numbers come from read_note or list_tasks (which reports lineNumber).',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          lineNumber: { type: 'number', description: 'Zero-based line number.' },
          text: { type: 'string' }
        },
        required: ['path', 'lineNumber', 'text']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const lineNumber = optionalNumber(args, 'lineNumber')
      if (lineNumber == null) throw new Error('lineNumber is required')
      const text = requireString(args, 'text')
      return await backend.insertAtLine(rel, lineNumber, text)
    }
  },
  {
    schema: {
      name: 'replace_in_note',
      description:
        'Literal (non-regex) find-and-replace inside a single note. Returns the number of replacements made. Default scope: first occurrence.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          find: { type: 'string' },
          replace: { type: 'string' },
          occurrence: {
            type: 'string',
            enum: ['first', 'all'],
            description: 'Default: "first".'
          }
        },
        required: ['path', 'find', 'replace']
      }
    },
    handler: async (args, backend) => {
      const rel = requireString(args, 'path')
      const find = requireString(args, 'find')
      const replace = args.replace
      if (typeof replace !== 'string') throw new Error('replace must be a string')
      const occurrence = (optionalString(args, 'occurrence') as 'first' | 'all' | undefined) ?? 'first'
      return await backend.replaceInNote(rel, find, replace, occurrence)
    }
  },
  {
    schema: {
      name: 'list_comments',
      description:
        'The comment threads on a note: each top-level comment with the text it is anchored to, the line that text sits on now, who wrote it (author is null for the vault owner), and its replies in order. Read this before reviewing or answering a discussion; unresolved threads only unless include_resolved is true.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative note path.' },
          include_resolved: { type: 'boolean', description: 'Also list resolved threads. Default false.' }
        },
        required: ['path']
      }
    },
    handler: async (args, backend) =>
      await listCommentThreads(backend, requireString(args, 'path'), {
        includeResolved: optionalBoolean(args, 'include_resolved') ?? false
      })
  },
  {
    schema: {
      name: 'add_comment',
      description:
        'Start a new comment thread on a note, attributed to you. Pass anchor_text, a passage copied exactly from the note, to attach the comment to it (the app highlights it and jumps there); omit it for a note-level comment. Markdown is fine in the body. Returns the new thread.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative note path.' },
          body: { type: 'string', description: 'The comment, in Markdown.' },
          anchor_text: {
            type: 'string',
            description: 'Text from the note the comment is about, verbatim. Omit for a note-level comment.'
          },
          author: {
            type: 'string',
            description: 'Display name to sign with. Defaults to the connected client (e.g. "Claude Code").'
          }
        },
        required: ['path', 'body']
      }
    },
    handler: async (args, backend) =>
      await addComment(backend, {
        path: requireString(args, 'path'),
        body: requireString(args, 'body'),
        anchorText: optionalString(args, 'anchor_text'),
        author: optionalString(args, 'author') ?? defaultCommentAuthor()
      })
  },
  {
    schema: {
      name: 'reply_to_comment',
      description:
        'Answer a comment in its thread, attributed to you. id is a thread id (or any reply id in it) from list_comments; the reply keeps the thread\u2019s anchor. Use this to respond to the user\u2019s comments the way you would on a pull request, instead of editing the note body. Returns the updated thread.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative note path.' },
          id: { type: 'string', description: 'A comment id from list_comments.' },
          body: { type: 'string', description: 'The reply, in Markdown.' },
          author: {
            type: 'string',
            description: 'Display name to sign with. Defaults to the connected client.'
          }
        },
        required: ['path', 'id', 'body']
      }
    },
    handler: async (args, backend) =>
      await replyToComment(backend, {
        path: requireString(args, 'path'),
        id: requireString(args, 'id'),
        body: requireString(args, 'body'),
        author: optionalString(args, 'author') ?? defaultCommentAuthor()
      })
  },
  {
    schema: {
      name: 'resolve_comment',
      description:
        'Mark a comment thread resolved (or reopen it with resolved: false). Resolve only when the discussion is settled or the user asks; the thread stays in the note\u2019s history and moves to the Resolved section of the app\u2019s Comments panel.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Vault-relative note path.' },
          id: { type: 'string', description: 'A comment id from list_comments.' },
          resolved: { type: 'boolean', description: 'false reopens the thread. Default true.' }
        },
        required: ['path', 'id']
      }
    },
    handler: async (args, backend) =>
      await resolveComment(backend, {
        path: requireString(args, 'path'),
        id: requireString(args, 'id'),
        resolved: optionalBoolean(args, 'resolved') ?? true
      })
  },
  ...ASSET_TOOLS,
  ...WORK_TOOLS,
  ...DATABASE_TOOLS,
  ...DATABASE_DESIGN_TOOLS
]

/* ---------- Server plumbing ------------------------------------------ */

/** Run one tool by name, under a scope when one is given, as the stdio
 *  server runs it: a tool the scope does not offer is unknown, and the rest
 *  see the vault through the scope. The seam the tests use; the stdio server
 *  below goes through the same handlers. */
export async function callTool(
  name: string,
  args: Record<string, unknown>,
  backend: VaultBackend,
  scope: McpScope | null = null
): Promise<unknown> {
  const tool = TOOLS.find((t) => t.schema.name === name)
  if (!tool || !isMcpToolOffered(name, scope)) throw new Error(`Unknown tool: ${name}`)
  const seen = scopeBackend(backend, scope)
  return await runRecordingAgentEdit(name, args, seen, defaultCommentAuthor(), () =>
    tool.handler(args, seen)
  )
}

export function listToolNames(): string[] {
  return TOOLS.map((t) => t.schema.name)
}

/**
 * A server that turns the request away is the one failure an agent cannot
 * fix by retrying: the desktop app keeps its token in the OS secret store,
 * where this process cannot read it, so say how to give it one. `target` is
 * the vault the call ran against, null when none resolved. A client with
 * scoped access never sees the vault's absolute location. The Go `zn mcp`
 * (ZenNotes/tui, internal/mcp/server.go) words it the same way.
 */
export function describeToolError(
  err: unknown,
  target: VaultTarget | null = null,
  backend: VaultBackend | null = null
): string {
  let message = err instanceof Error ? err.message : String(err)
  if (backend instanceof ScopedBackend) message = scrubVaultRoot(message, backend.root)
  // A redirect that was not followed says nothing about the token.
  if (err instanceof RefusedRedirectError) return message
  if (err instanceof RemoteRequestError && (err.status === 401 || err.status === 403)) {
    const server = target?.kind === 'remote' ? target : null
    // The environment outranks a saved token, so a stale one there keeps
    // failing however often `zn connect` runs.
    const fromEnv = process.env[REMOTE_TOKEN_ENV]?.trim()
    if (server && fromEnv && server.authToken === fromEnv) {
      return (
        `${message} The rejected token is ZENNOTES_REMOTE_TOKEN from the MCP server's environment, which wins over one saved with \`zn connect\`: ` +
        `update it there, or remove it and run \`zn connect ${server.baseUrl} --no-default\` once in a terminal.`
      )
    }
    return (
      `${message} The MCP server has no valid token for this ZenNotes server; the desktop app keeps its copy in the OS secret store, which this process cannot read. ` +
      `To fix it, ${tokenHint(server?.baseUrl ?? '')}`
    )
  }
  return message
}

/**
 * How to hand this process a server token. This server ships inside the
 * desktop app, so the app's own way comes first: Settings → Connectors → Server token
 * saves the token where `zn connect` would (#830). `--no-default` matters for
 * the terminal way: a plain `zn connect` also makes the server zn's own
 * default, and a Go `zn mcp` that does not follow the app would then stop
 * following it.
 */
function tokenHint(serverUrl: string): string {
  return (
    'in the ZenNotes app, choose Let assistants use it under Settings → Connectors → Server token, ' +
    `or run \`zn connect ${serverUrl || '<server-url>'} --no-default\` once in a terminal. ` +
    'Either saves the token where zn and this MCP server look, and the next call uses it. ' +
    'Setting ZENNOTES_REMOTE_TOKEN in the MCP server\'s environment works too.'
  )
}

/** A vault named in a sentence. The app often names a saved server after its
 *  host already ("Server Vault (10.0.0.5:7878)"), so the name is quoted and
 *  the URL follows "at" rather than a second parenthesis. */
/** A client with scoped access is not told where a vault is on this machine. */
function describeTarget(target: VaultTarget, scoped = false): string {
  if (target.kind === 'local') {
    return scoped ? `the local vault "${path.basename(target.root)}"` : `the local vault ${target.root}`
  }
  const server = target.name
    ? `the server "${target.name}" at ${target.baseUrl}`
    : `the server at ${target.baseUrl}`
  // A server's vault goes by its name, never its path.
  return target.vaultName ? `the vault "${target.vaultName}" on ${server}` : server
}

function sameTarget(a: VaultTarget, b: VaultTarget): boolean {
  if (a.kind === 'local' || b.kind === 'local') {
    return a.kind === 'local' && b.kind === 'local' && a.root === b.root
  }
  return (
    a.baseUrl === b.baseUrl &&
    a.givenUrl === b.givenUrl &&
    a.name === b.name &&
    a.authToken === b.authToken &&
    a.vaultPath === b.vaultPath &&
    a.vaultName === b.vaultName
  )
}

/** The vault changed after the session last served a call. */
export class VaultSwitchedError extends Error {
  constructor(
    readonly from: VaultTarget,
    readonly to: VaultTarget,
    scoped = false
  ) {
    const was = describeTarget(from, scoped)
    const now = describeTarget(to, scoped)
    super(
      `The ZenNotes vault changed since this session's last call: it was ${was} ` +
        `and is now ${was === now ? 'a different vault with the same name' : now}. Nothing ran. Call vault_info to confirm the new vault and ` +
        'tell the user, then re-read anything you meant to change before you retry.'
    )
  }
}

/** A switch vault_info is confirming: the vault it is leaving and the one it
 *  runs on. The session stays where it is until finishMove. */
export interface VaultMove {
  from: VaultTarget
  to: VaultTarget
  opened: VaultBackend
}

export interface VaultStep {
  backend: VaultBackend
  target: VaultTarget
  move: VaultMove | null
  failure?: unknown
}

/**
 * The vault the tools run against, resolved again before every call so the
 * server follows the desktop app the way a fresh `zn` does. Pinning the first
 * vault for the life of the process left an agent working on a server after
 * the app had moved back to a local vault, until the client restarted the
 * server.
 *
 * A switch still never redirects work silently. An agent that read notes in
 * one vault and writes after the user switched would change a note at the
 * same path in the other one, so once the vault changes, every call except
 * vault_info fails with VaultSwitchedError until vault_info confirms the new
 * vault. That holds for a whole batch of parallel calls, not only the first.
 * The Go `zn mcp` (ZenNotes/tui, internal/mcp/session.go) behaves the same.
 *
 * The session moves only once vault_info has its answer ready, so a vault_info
 * that fails leaves the stop in place, and any call that began before the move
 * stops too. The one call that can pass is one that begins after the move but
 * was sent before the client had the answer.
 *
 * A self-hosted server can change its own vault with the URL staying the same,
 * so each call on a server first asks which vault it is serving: one request.
 * The answer can go stale before the call's own requests reach the server. A
 * switch landing there sends those requests to the other vault, and a tool that
 * reads a note and writes it back then overwrites the other vault's note with
 * this one's body. Closing that would take the server refusing a request meant
 * for another vault.
 */
export class VaultSession {
  private target: VaultTarget | null = null
  private backend: VaultBackend | null = null
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly resolve: () => Promise<VaultTarget>,
    private readonly open: (target: VaultTarget) => VaultBackend = openVaultForAssistant,
    /** Keeps absolute paths out of what a switch reports. */
    private readonly scoped = false,
    private readonly served: (
      target: VaultTarget,
      current: VaultTarget | null
    ) => Promise<VaultTarget> = servedTarget
  ) {}

  /** The decisions run one at a time, so a batch sees one consistent session.
   *  Asking a server does not: one slow answer should not hold up the batch. */
  private oneAtATime<T>(step: () => Promise<T>): Promise<T> {
    const next = this.queue.then(step)
    this.queue = next.catch(() => undefined)
    return next
  }

  /**
   * The backend for one call and the vault it reaches. `confirm` marks
   * vault_info, the only call that can move the session to a new vault; `move`
   * is set when it would, for the caller to finish once the call has succeeded.
   * When a server cannot say which vault it is serving, `failure` is why the
   * call stops, and the backend comes back too so the error can name the server.
   */
  async backendFor(confirm: boolean): Promise<VaultStep> {
    let target = await this.resolve()
    const entered = this.target
    const pinned = this.backend != null
    // A call that will stop anyway because the session is on another server or
    // a local vault stops without contacting the new one.
    if (confirm || !pinned || sameServer(entered, target)) {
      try {
        target = await this.served(target, entered)
      } catch (failure) {
        try {
          return { backend: this.open(target), target, move: null, failure }
        } catch {
          throw failure
        }
      }
    }
    const asked = target
    return await this.oneAtATime(() => this.decide(asked, entered, pinned, confirm))
  }

  private async decide(
    target: VaultTarget,
    entered: VaultTarget | null,
    pinned: boolean,
    confirm: boolean
  ): Promise<VaultStep> {
    // A vault_info may have finished while this call waited for its answer. The
    // call began on the old vault, so it stops even though the session has moved.
    let from = this.target
    if (pinned && entered && !(await sameVault(entered, target))) from = entered
    if (this.backend && from && !(await sameVault(from, target))) {
      if (!confirm) throw new VaultSwitchedError(from, target, this.scoped)
      const opened = this.open(target)
      return { backend: opened, target, move: { from, to: target, opened } }
    }
    // A new token or profile name for the same vault reopens quietly.
    if (!this.target || !this.backend || !sameTarget(this.target, target)) {
      this.backend = this.open(target)
      this.target = target
    }
    return { backend: this.backend, target: this.target, move: null }
  }

  /** Moves the session once vault_info has its answer ready. */
  finishMove(move: VaultMove): Promise<void> {
    return this.oneAtATime(async () => {
      this.target = move.to
      this.backend = move.opened
    })
  }
}

/**
 * The SDK's stdio transport closes the whole session on a message past its
 * limit, 10 MiB by default, which a legal upload_asset of about 7.5 MiB is. This
 * leaves room for one well past that tool's own limit, so an oversized file gets
 * its refusal rather than a dropped connection.
 */
const STDIO_MAX_MESSAGE_BYTES = 128 * 1024 * 1024

export function stdioServerTransport(stdin?: Readable, stdout?: Writable): StdioServerTransport {
  return new StdioServerTransport(stdin, stdout, { maxBufferSize: STDIO_MAX_MESSAGE_BYTES })
}

export interface McpServerOptions {
  /**
   * Which vault the tools run against, asked again before every tool call
   * (see VaultSession). `zn mcp` passes the target its `--vault` /
   * `--server` / `--token` flags name (#831); the legacy stdio entry has no
   * flags and follows the environment, then the workspace the desktop app
   * has open (#688), which is also the default here.
   */
  resolveTarget?: () => Promise<VaultTarget>
  /**
   * What clients may see and change (ZenNotes/tui#21), from the server's own
   * launch flags (`--allow-path`, `--deny-path`, `--read-only`, `--access`),
   * never from a tool call. Null is full access. It applies to whichever
   * vault the session follows: entries are vault-relative.
   */
  scope?: McpScope | null
  /** Defaults to stdio, the only transport the clients speak. Tests bind an
   *  in-memory pair instead. */
  transport?: Transport
}

export async function runMcpServer(options: McpServerOptions = {}): Promise<void> {
  const resolveTarget = options.resolveTarget ?? (() => resolveDefaultTarget())
  // When nothing resolves yet we still boot so the client surface stays
  // consistent; every tool call then reports the error, and the next call
  // tries again rather than repeating a stale failure.
  const vaults = new VaultSession(resolveTarget, openVaultForAssistant, isMcpScopeActive(options.scope))

  // Try at startup and say so on stderr when it fails: a terminal shows it at
  // once and MCP clients keep it in their server logs, whereas waiting for the
  // first tool call hid a `--vault` typo in a client config until the
  // assistant tripped over it (#831). stdout is the protocol channel and
  // stays clean. The session starts at the first call it serves, so a vault
  // the app left before that call never counts as a switch.
  await resolveTarget().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err)
    process.stderr.write(
      `[zennotes-mcp] ${message} The MCP server is running anyway; every tool call returns this error until a vault resolves.\n`
    )
  })

  const scope = isMcpScopeActive(options.scope) ? options.scope : null
  const instructions = (await resolveInstructions()) + (scope ? mcpScopeInstructions(scope) : '')
  const server = new Server(
    { name: 'zennotes', version: '0.1.0' },
    {
      capabilities: { tools: {} },
      instructions
    }
  )

  server.oninitialized = () => {
    connectedClientName = server.getClientVersion()?.name ?? null
  }

  // A tool the scope does not offer is not listed, so the model never plans
  // around it, and a call to it is an unknown tool. Every tool says whether
  // it only reads or can destroy, scoped or not.
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.filter((t) => isMcpToolOffered(t.schema.name, scope)).map((t) => ({
      ...t.schema,
      annotations: mcpToolAnnotations(t.schema.name)
    }))
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params
    const tool = TOOLS.find((t) => t.schema.name === name)
    if (!tool || !isMcpToolOffered(name, scope)) {
      return {
        content: [{ type: 'text', text: `Unknown tool: ${name}` }],
        isError: true
      }
    }
    let target: VaultTarget | null = null
    let backend: VaultBackend | null = null
    try {
      const resolved = await vaults.backendFor(name === 'vault_info')
      const { move } = resolved
      target = resolved.target
      backend = scopeBackend(resolved.backend, scope)
      if (resolved.failure !== undefined) throw resolved.failure
      const toolArgs = wellFormedArguments((args ?? {}) as Record<string, unknown>)
      const seen = backend
      // An edit to a note is recorded so the user can review it in the app.
      const result = await runRecordingAgentEdit(name, toolArgs, seen, defaultCommentAuthor(), () =>
        tool.handler(toolArgs, seen, { previous: move?.from ?? null })
      )
      // A tool that answers with more than text (read_asset) builds its own.
      if (result instanceof RawToolResult) return { content: result.content }
      const cut = result instanceof CutShortList ? result : null
      const payload =
        typeof result === 'string' ? result : JSON.stringify(cut ? cut.list : result, null, 2)
      // Only now can the assistant be told, so only now does the session move.
      if (move) await vaults.finishMove(move)
      const content = [{ type: 'text' as const, text: payload }]
      if (cut) content.push({ type: 'text', text: cut.note })
      return { content }
    } catch (err) {
      // No vault resolved: what failed names its location, which a scoped client
      // is not told. The same message went to stderr when the server started.
      const unopened = scope && !target && !(err instanceof VaultSwitchedError)
      const text = unopened ? 'The vault cannot be opened.' : describeToolError(err, target, backend)
      return { content: [{ type: 'text', text: `Error: ${text}` }], isError: true }
    }
  })

  await server.connect(options.transport ?? stdioServerTransport())
}
