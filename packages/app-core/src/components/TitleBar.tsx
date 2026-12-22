import { useStore } from '../store'
import { isTasksTabPath } from '@shared/tasks'
import { isWorkflowsTabPath } from '@shared/workflows-view'
import { isAtlasTabPath } from '@shared/atlas-view'
import { isOneLineTabPath, oneLineName } from '@shared/one-line'
import { isTagsTabPath } from '@shared/tags'
import { isAssetsViewTabPath } from '@shared/assets-view'
import { isHelpTabPath } from '@shared/help'
import { isArchiveTabPath } from '@shared/archive'
import { isTrashTabPath } from '@shared/trash'
import { isQuickNotesTabPath } from '@shared/quick-notes'
import { resolveSystemFolderLabels } from '../lib/system-folder-labels'
import { useMinimalInterface } from '../lib/use-interface-style'

export function TitleBar({ standalone = false }: { standalone?: boolean }): JSX.Element | null {
  const showWindowTitleBar = useStore((s) => s.showWindowTitleBar)
  const vault = useStore((s) => s.vault)
  const activeNote = useStore((s) => s.activeNote)
  const selectedPath = useStore((s) => s.selectedPath)
  const systemFolderLabels = useStore((s) => s.systemFolderLabels)
  const workspaceMode = useStore((s) => s.workspaceMode)
  const oneLineTitle = useStore((s) => oneLineName(s.vaultSettings))
  const minimal = useMinimalInterface()
  const isMac = window.zen.platformSync() === 'darwin'
  const labels = resolveSystemFolderLabels(systemFolderLabels)

  // The minimal interface has no bar here: the row under it holds the window
  // buttons (App draws ours, macOS its own). With no workspace yet, onboarding
  // and the no-vault screen keep the bar.
  if (minimal && !standalone) return null

  if (showWindowTitleBar === false) {
    // Onboarding and the no-vault screen have no other chrome to move the
    // window by; in the workspace the sidebar header and tab strip carry it.
    return standalone && window.zen.getAppInfo().runtime === 'desktop' ? (
      <div aria-hidden className="drag-region h-8 shrink-0" />
    ) : null
  }

  const title = activeNote
    ? activeNote.title
    : isQuickNotesTabPath(selectedPath)
      ? labels.quick
    : isTasksTabPath(selectedPath)
      ? labels.tasks
    : isWorkflowsTabPath(selectedPath)
      ? 'Workflows'
    : isAtlasTabPath(selectedPath)
      ? 'Atlas'
    : isOneLineTabPath(selectedPath)
      ? oneLineTitle
      : isTagsTabPath(selectedPath)
        ? 'Tags'
        : isHelpTabPath(selectedPath)
          ? 'Help'
          : isAssetsViewTabPath(selectedPath)
            ? 'Assets'
          : isArchiveTabPath(selectedPath)
            ? labels.archive
          : isTrashTabPath(selectedPath)
            ? labels.trash
          : vault
            ? vault.name
            : 'ZenNotes'

  return (
    <div
      className="drag-region glass-titlebar flex h-11 shrink-0 items-center px-4 text-xs text-ink-500"
      style={{ paddingLeft: isMac ? 80 : 12 }}
    >
      <div className="flex flex-1 items-center justify-center gap-2 text-center tracking-wide">
        <span className="truncate">{title}</span>
        {workspaceMode === 'remote' && (
          <span className="rounded-full border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em] text-ink-700">
            Remote
          </span>
        )}
      </div>
      {!isMac && window.zen.getAppInfo().runtime === 'desktop' && (
        <WindowControls />
      )}
    </div>
  )
}

/** Minimize, maximize and close, for the platforms whose window has no frame. */
export function WindowControls({ className }: { className?: string }): JSX.Element {
  return (
    <div className={['flex items-center gap-1', className].filter(Boolean).join(' ')}>
      <WinButton onClick={() => window.zen.windowMinimize()} label="–" />
      <WinButton onClick={() => window.zen.windowToggleMaximize()} label="▢" />
      <WinButton
        onClick={() => window.zen.windowClose()}
        label="✕"
        className="hover:bg-red-500/90 hover:text-white"
      />
    </div>
  )
}

function WinButton({
  onClick,
  label,
  className
}: {
  onClick: () => void
  label: string
  className?: string
}): JSX.Element {
  return (
    <button
      className={`no-drag flex h-8 w-10 items-center justify-center rounded-md text-ink-600 hover:bg-paper-200 ${className ?? ''}`}
      onClick={onClick}
      aria-label={label}
    >
      {label}
    </button>
  )
}
