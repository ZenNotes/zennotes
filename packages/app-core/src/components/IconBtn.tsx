import type { NoteToolbarButton } from '@shared/app-config'

/** A 28px icon button with its name in a tooltip below it. */
export function IconBtn({
  toolbarButton,
  hideTooltip,
  children,
  onClick,
  title,
  active = false,
  disabled = false,
  tab = false,
  tooltipAlign = 'center'
}: {
  toolbarButton?: NoteToolbarButton
  hideTooltip?: boolean
  children: JSX.Element
  onClick: () => void
  title: string
  active?: boolean
  disabled?: boolean
  /** One tab of a tablist: `active` says it is the selected one, and only that
   *  one takes the Tab key. */
  tab?: boolean
  /** 'left' / 'right' anchor the tooltip to that edge of the button so it
   *  never spills off that side of the window: the leftmost toolbar buttons
   *  use 'left', the last one 'right' (#1020). */
  tooltipAlign?: 'center' | 'left' | 'right'
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={title}
      role={tab ? 'tab' : undefined}
      aria-selected={tab ? active : undefined}
      aria-pressed={tab ? undefined : active}
      tabIndex={tab && !active ? -1 : undefined}
      data-toolbar-button={toolbarButton}
      className={[
        'group relative flex h-7 w-7 items-center justify-center rounded-md',
        disabled
          ? 'cursor-default text-ink-500/40'
          : active
            ? 'bg-paper-200 text-ink-900'
            : 'text-ink-500 hover:bg-paper-200 hover:text-ink-900'
      ].join(' ')}
    >
      <span className="pointer-events-none">{children}</span>
      <span
        className={[
          'pointer-events-none absolute top-full z-30 mt-1.5 hidden whitespace-nowrap rounded-md border border-paper-300 bg-paper-50 px-2 py-1 text-xs font-medium text-ink-800 shadow-panel',
          hideTooltip ? '' : 'group-hover:block group-focus-visible:block',
          tooltipAlign === 'left'
            ? 'left-0'
            : tooltipAlign === 'right'
              ? 'right-0'
              : 'left-1/2 -translate-x-1/2'
        ].join(' ')}
      >
        {title}
      </span>
    </button>
  )
}
