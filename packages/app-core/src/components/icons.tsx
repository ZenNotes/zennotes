import type { SVGProps } from 'react'

type IconProps = SVGProps<SVGSVGElement>

function I(props: IconProps & { children: React.ReactNode }): JSX.Element {
  const { children, ...rest } = props
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
    >
      {children}
    </svg>
  )
}

/** Two arrows chasing each other round: a task that repeats (#1036). */
export const RepeatIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m17 2 4 4-4 4" />
    <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
    <path d="m7 22-4-4 4-4" />
    <path d="M21 13v1a4 4 0 0 1-4 4H3" />
  </I>
)

/** A bell: a task with a reminder (#1036). */
export const BellIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </I>
)

/** A calendar page with a tick: a task planned for a day (#1119). */
export const PlannedIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
    <path d="M8 2.5v4M16 2.5v4M3 9.5h18" />
    <path d="m9 15.5 2.2 2.2 4-4.2" />
  </I>
)

/** A flag: the deadline of a task that sits on another day (#1119). */
export const FlagIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M5 21V4" />
    <path d="M5 4.5c5-2.5 8 2.5 14 0v9c-6 2.5-9-2.5-14 0" />
  </I>
)

export const SearchIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </I>
)

/** A source node fanning out to two downstream nodes: the shape of a pipeline. */
export const WorkflowIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="2.5" y="9.5" width="6" height="5" rx="1.5" />
    <rect x="15.5" y="3.5" width="6" height="5" rx="1.5" />
    <rect x="15.5" y="15.5" width="6" height="5" rx="1.5" />
    <path d="M8.5 12h3.5V6h3.5M12 12v6h3.5" />
  </I>
)

/** Three linked nodes: a constellation, the shape of the Atlas map. */
export const AtlasIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="18" cy="9" r="2.5" />
    <circle cx="10" cy="18" r="2.5" />
    <path d="M8.3 7 15.6 8.6M16.4 11 11.5 16M7 8.2l2.2 7.4" />
  </I>
)

/** A book open at one written line: One line a day. */
export const OneLineIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v18H6.5A1.5 1.5 0 0 1 5 19.5z" />
    <path d="M9 10h6" />
  </I>
)

export const TableIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18M3 15h18M9 3v18" />
  </I>
)

export const DatabaseIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
    <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
  </I>
)

export const ExcalidrawIcon = (p: IconProps): JSX.Element => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="16"
    height="16"
    viewBox="0 0 107 101"
    fill="currentColor"
    {...p}
  >
    <path fillRule="nonzero" transform="matrix(1 0 0 1 -26.41 -29.49)" d="M119.81 105.98a.549.549 0 0 0-.53-.12c-4.19-6.19-9.52-12.06-14.68-17.73l-.85-.93c0-.11-.05-.21-.12-.3a.548.548 0 0 0-.34-.2l-.17-.18-.12-.09c-.15-.32-.53-.56-.95-.35-1.58.81-3 1.97-4.4 3.04-1.87 1.43-3.7 2.92-5.42 4.52-.7.65-1.39 1.33-1.97 2.09-.28.37-.07.72.27.87-1.22 1.2-2.45 2.45-3.68 3.74-.11.12-.17.28-.16.44.01.16.09.31.22.41l2.16 1.65s.01.03.03.04c3.09 3.05 8.51 7.28 14.25 11.76.85.67 1.71 1.34 2.57 2.01.39.47.76.94 1.12 1.4.19.25.55.3.8.11.13.1.26.21.39.31a.57.57 0 0 0 .8-.1c.07-.09.1-.2.11-.31.04 0 .07.03.1.03.15 0 .31-.06.42-.18l10.18-11.12a.56.56 0 0 0-.04-.8l.01-.01Zm-29.23-3.85c.07.09.14.17.21.25 1.16.98 2.4 2.04 3.66 3.12l-5.12-3.91s-.32-.22-.52-.36c-.11-.08-.21-.16-.31-.24l-.38-.32s.07-.07.1-.11l.35-.35c1.72-1.74 4.67-4.64 6.19-6.06-1.61 1.62-4.87 6.37-4.17 7.98h-.01Zm17.53 13.81-4.22-3.22c-1.65-1.71-3.43-3.4-5.24-5.03 2.28 1.76 4.23 3.25 4.52 3.51 2.21 1.97 2.11 1.61 3.63 2.91l1.83 1.33c-.18.16-.36.33-.53.49l.01.01Zm1.06.81-.08-.06c.16-.13.33-.25.49-.38l-.4.44h-.01ZM42.24 51.45c.14.72.27 1.43.4 2.11.69 3.7 1.33 7.03 2.55 9.56l.48 1.92c.19.73.46 1.64.71 1.83 2.85 2.52 7.22 6.28 11.89 9.82.21.16.5.15.7-.01.01.02.03.03.04.04.11.1.24.15.38.15.16 0 .31-.06.42-.19 5.98-6.65 10.43-12.12 13.6-16.7.2-.25.3-.54.29-.84.2-.24.41-.48.6-.68a.558.558 0 0 0-.1-.86.578.578 0 0 0-.17-.36c-1.39-1.34-2.42-2.31-3.46-3.28-1.84-1.72-3.74-3.5-7.77-7.51-.02-.02-.05-.04-.07-.06a.555.555 0 0 0-.22-.14c-1.11-.39-3.39-.78-6.26-1.28-4.22-.72-10-1.72-15.2-3.27h-.04v-.01s-.02 0-.03.02h-.01l.04-.02s-.31.01-.37.04c-.08.04-.14.09-.19.15-.05.06-.09.12-.47.2-.38.08.08 0 .11 0h-.11v.03c.07.34.05.58.16.97-.02.1.21 1.02.24 1.11l1.83 7.26h.03Zm30.95 6.54s-.03.04-.04.05l-.64-.71c.22.21.44.42.68.66Zm-7.09 9.39s-.07.08-.1.12l-.02-.02c.04-.03.08-.07.13-.1h-.01Zm-7.07 8.47Zm3.02-28.57c.35.35 1.74 1.65 2.06 1.97-1.45-.66-5.06-2.34-6.74-2.88 1.65.29 3.93.66 4.68.91Zm-19.18-2.77c.84 1.44 1.5 6.49 2.16 11.4-.37-1.58-.69-3.12-.99-4.6-.52-2.56-1-4.85-1.67-6.88.14.01.31.03.49.05 0 .01 0 .02.02.03h-.01Zm-.29-1.21c-.23-.02-.44-.04-.62-.05-.02-.04-.03-.08-.04-.12l.66.18v-.01Zm-2.22.45v-.02.02ZM118.9 42.57c.04-.23-1.1-1.24-.74-1.26.85-.04.86-1.35 0-1.31-1.13.06-2.27.32-3.37.53-1.98.37-3.95.78-5.92 1.21-4.39.94-8.77 1.93-13.1 3.11-1.36.37-2.86.7-4.11 1.36-.42.22-.4.67-.17.95-.09.05-.18.08-.28.09-.37.07-.74.13-1.11.19a.566.566 0 0 0-.39.86c-2.32 3.1-4.96 6.44-7.82 9.95-2.81 3.21-5.73 6.63-8.72 10.14-9.41 11.06-20.08 23.6-31.9 34.64-.23.21-.24.57-.03.8.05.06.12.1.19.13-.16.15-.32.3-.48.44-.1.09-.14.2-.16.32-.08.08-.16.17-.23.25-.21.23-.2.59.03.8.23.21.59.2.8-.03.04-.04.08-.09.12-.13a.84.84 0 0 1 1.22 0c.69.74 1.34 1.44 1.95 2.09l-1.38-1.15a.57.57 0 0 0-.8.07c-.2.24-.17.6.07.8l14.82 12.43c.11.09.24.13.37.13.15 0 .29-.06.4-.17l.36-.36a.56.56 0 0 0 .63-.12c20.09-20.18 36.27-35.43 54.8-49.06.17-.12.25-.32.23-.51a.57.57 0 0 0 .48-.39c3.42-10.46 4.08-19.72 4.28-24.27 0-.03.01-.05.02-.07.02-.05.03-.1.04-.14.03-.11.05-.19.05-.19.26-.78.17-1.53-.15-2.15v.02ZM82.98 58.94c.9-1.03 1.79-2.04 2.67-3.02-5.76 7.58-15.3 19.26-28.81 33.14 9.2-10.18 18.47-20.73 26.14-30.12Zm-32.55 52.81-.03-.03c.11.02.19.04.2.04a.47.47 0 0 0-.17 0v-.01Zm6.9 6.42-.05-.04.03-.03c.02 0 .03.02.04.02 0 .02-.02.03-.03.05h.01Zm8.36-7.21 1.38-1.44c.01.01.02.03.03.05-.47.46-.94.93-1.42 1.39h.01Zm2.24-2.21c.26-.3.56-.65.87-1.02.01-.01.02-.03.04-.04 3.29-3.39 6.68-6.82 10.18-10.25.02-.02.05-.04.07-.06.86-.66 1.82-1.39 2.72-2.08-4.52 4.32-9.11 8.78-13.88 13.46v-.01Zm21.65-55.88c-1.86 2.42-3.9 5.56-5.63 8.07-5.46 7.91-23.04 27.28-23.43 27.65-2.71 2.62-10.88 10.46-16.09 15.37-.14.13-.25.24-.34.35a.794.794 0 0 1 .03-1.13c24.82-23.4 39.88-42.89 46-51.38-.13.33-.24.69-.55 1.09l.01-.02Zm16.51 7.1-.01.02c0-.02-.02-.07.01-.02Zm-.91-5.13Zm-5.89 9.45c-2.26-1.31-3.32-3.27-2.71-5.25l.19-.66c.08-.19.17-.38.28-.57.59-.98 1.49-1.85 2.52-2.36.05-.02.1-.03.15-.04a.795.795 0 0 1-.04-.43c.05-.31.25-.58.66-.58.67 0 2.75.62 3.54 1.3.24.19.47.4.68.63.3.35.74.92.96 1.33.13.06.23.62.38.91.14.46.2.93.18 1.4 0 .02 0 .02.01.03-.03.07 0 .37-.04.4-.1.72-.36 1.43-.75 2.05-.04.05-.07.11-.11.16 0 .01-.02.02-.03.04-.3.43-.65.83-1.08 1.13-1.26.89-2.73 1.16-4.2.79a6.33 6.33 0 0 1-.57-.25l-.02-.03Zm16.27-1.63c-.49 2.05-1.09 4.19-1.8 6.38-.03.08-.03.16-.03.23-.1.01-.19.05-.27.11-4.44 3.26-8.73 6.62-12.98 10.11 3.67-3.32 7.39-6.62 11.23-9.95a6.409 6.409 0 0 0 2.11-3.74l.56-3.37.03-.1c.25-.71 1.34-.4 1.17.33h-.02Z" />
  </svg>
)

export const InboxIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M4 13v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5" />
    <path d="M4 13 6.6 5.5A2 2 0 0 1 8.5 4h7a2 2 0 0 1 1.9 1.5L20 13" />
    <path d="M4 13h4l1.5 2.5h5L16 13h4" />
  </I>
)

export const ArchiveIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="4" width="18" height="4" rx="1" />
    <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" />
    <path d="M10 12h4" />
  </I>
)

/** A plain hash: every tag, on the minimal sidebar's icon line. */
export const HashIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M4.5 9h16M3.5 15h16M10 3.5 7.5 20.5M16.5 3.5 14 20.5" />
  </I>
)

export const HelpIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.3 9.2a2.8 2.8 0 0 1 5.4.9c0 1.9-2.7 2.4-2.7 4" />
    <path d="M12 17.2v.1" />
  </I>
)

export const TagIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M20.6 12.6 12.7 20.5a1.8 1.8 0 0 1-2.5 0L3 13.4V4h9.4l8.2 8.2a1.8 1.8 0 0 1 0 2.4Z" />
    <circle cx="7.5" cy="8.5" r="1.2" />
  </I>
)

export const SettingsIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </I>
)

export const FeedbackIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" />
  </I>
)

export const TrashIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M3 6h18" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <path d="m19 6-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </I>
)

export const PlusIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </I>
)

export const CommandIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 10h.01" />
    <path d="M10 10h7" />
    <path d="M7 14h.01" />
    <path d="M10 14h4" />
  </I>
)

export const PanelLeftIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
  </I>
)

export const PanelRightIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M15 4v16" />
  </I>
)

export const ColumnsIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M9 4v16" />
    <path d="M15 4v16" />
  </I>
)

export const ChevronRightIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m9 6 6 6-6 6" />
  </I>
)

export const ChevronLeftIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m15 6-6 6 6 6" />
  </I>
)

export const ImageIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <path d="m21 15-4.5-4.5L5 21" />
  </I>
)

/** A folder's Gallery: its notes as cards. */
export const GalleryIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
  </I>
)

export const PaperclipIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  </I>
)

export const ArrowLeftIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M19 12H5" />
    <path d="m12 19-7-7 7-7" />
  </I>
)

export const ArrowRightIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M5 12h14" />
    <path d="m12 5 7 7-7 7" />
  </I>
)

export const CalendarIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="5" width="18" height="16" rx="2" />
    <path d="M16 3v4" />
    <path d="M8 3v4" />
    <path d="M3 11h18" />
  </I>
)

/** Tabler's `timeline`: a line through four points, for the Timeline panel. */
export const TimelineIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M4 16l6-7 5 5 5-6" />
    <circle cx="15" cy="14" r="1" />
    <circle cx="10" cy="9" r="1" />
    <circle cx="4" cy="16" r="1" />
    <circle cx="20" cy="8" r="1" />
  </I>
)

export const KanbanIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="3" y="4" width="5" height="16" rx="1" />
    <rect x="10" y="4" width="5" height="16" rx="1" />
    <rect x="17" y="4" width="4" height="16" rx="1" />
  </I>
)

export const ListIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M8 6h13" />
    <path d="M8 12h13" />
    <path d="M8 18h13" />
    <path d="M3 6h.01" />
    <path d="M3 12h.01" />
    <path d="M3 18h.01" />
  </I>
)

export const MoreIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </I>
)

export const PencilIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </I>
)

export const CloseIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m18 6-12 12" />
    <path d="M6 6l12 12" />
  </I>
)

export const CheckIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M20 6 9 17l-5-5" />
  </I>
)

export const MaximizeIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M8 3H5a2 2 0 0 0-2 2v3" />
    <path d="M16 3h3a2 2 0 0 1 2 2v3" />
    <path d="M21 16v3a2 2 0 0 1-2 2h-3" />
    <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
  </I>
)

export const MinimizeIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M8 3v3a2 2 0 0 1-2 2H3" />
    <path d="M16 3v3a2 2 0 0 0 2 2h3" />
    <path d="M21 16h-3a2 2 0 0 0-2 2v3" />
    <path d="M3 16h3a2 2 0 0 1 2 2v3" />
  </I>
)

export const FolderPlusIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    <path d="M12 12v4" />
    <path d="M10 14h4" />
  </I>
)

export const NotePlusIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9" />
    <path d="M14 3v6h6" />
    <path d="M12 13v4" />
    <path d="M10 15h4" />
  </I>
)

export const SortIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M3 6h13" />
    <path d="M3 12h9" />
    <path d="M3 18h5" />
    <path d="m17 8 3-3 3 3" />
    <path d="M20 5v14" />
  </I>
)

export const FilterIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
  </I>
)

export const TargetIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" />
  </I>
)

export const ExpandAllIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m7 15 5 5 5-5" />
    <path d="m7 9 5-5 5 5" />
  </I>
)

export const ListTreeIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M21 12h-8" />
    <path d="M21 6H8" />
    <path d="M21 18h-8" />
    <path d="M3 6v4c0 1.1.9 2 2 2h3" />
    <path d="M3 10v6c0 1.1.9 2 2 2h3" />
  </I>
)

export const PinIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M12 17v5" />
    <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z" />
  </I>
)

/** View options: the Tasks views' View menu. */
export const SlidersIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M4 6h10" />
    <path d="M18 6h2" />
    <circle cx="16" cy="6" r="2" />
    <path d="M4 12h4" />
    <path d="M12 12h8" />
    <circle cx="10" cy="12" r="2" />
    <path d="M4 18h12" />
    <path d="M20 18h0" />
    <circle cx="18" cy="18" r="2" />
  </I>
)

/** Keyboard shortcuts: the Tasks views' Keys button. */
export const KeyboardIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <rect x="2.5" y="6" width="19" height="12" rx="2" />
    <path d="M6.5 10h.01" />
    <path d="M10 10h.01" />
    <path d="M13.5 10h.01" />
    <path d="M17 10h.01" />
    <path d="M8 14h8" />
  </I>
)

/** A warning: a Kanban column holding more cards than its WIP limit. */
export const AlertTriangleIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </I>
)

export const ZapIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" />
  </I>
)

/** Favorites: the section label on the home view. */
export const StarIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m12 3 2.8 5.9 6.2.8-4.5 4.4 1.1 6.4L12 17.4 6.4 20.5l1.1-6.4L3 9.7l6.2-.8Z" />
  </I>
)

export const ExternalIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </I>
)

export const ArrowUpRightIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M7 17 17 7" />
    <path d="M8 7h9v9" />
  </I>
)

export const CheckSquareIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m9 11 3 3 8-8" />
    <path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h11" />
  </I>
)

export const DocumentIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
  </I>
)

export const DocumentTextIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
    <path d="M9 13h6" />
    <path d="M9 17h6" />
  </I>
)

export const FileDownIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
    <path d="M14 3v5h5" />
    <path d="M12 11v6" />
    <path d="m9 14 3 3 3-3" />
  </I>
)

// --- inline-format toolbar icons (selection bubble) -----------------------
export const BoldIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M6 4h7a4 4 0 0 1 0 8H6z" />
    <path d="M6 12h8a4 4 0 0 1 0 8H6z" />
  </I>
)

export const ItalicIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <line x1="19" y1="4" x2="10" y2="4" />
    <line x1="14" y1="20" x2="5" y2="20" />
    <line x1="15" y1="4" x2="9" y2="20" />
  </I>
)

export const StrikethroughIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M16 4H9a3 3 0 0 0-2.83 4" />
    <path d="M14 12a4 4 0 0 1 0 8H6" />
    <line x1="4" y1="12" x2="20" y2="12" />
  </I>
)

export const HighlighterIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m9 11-6 6v3h3l6-6" />
    <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
  </I>
)

export const CodeIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <polyline points="16 18 22 12 16 6" />
    <polyline points="8 6 2 12 8 18" />
  </I>
)

export const SigmaIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M18 7V5a1 1 0 0 0-1-1H7l5 8-5 8h10a1 1 0 0 0 1-1v-2" />
  </I>
)

// --- database formatting bar ----------------------------------------------
/** The letter of the text color button; its color bar is drawn by the button. */
export const TextColorIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m5 20 7-16 7 16" />
    <path d="M7.6 14h8.8" />
  </I>
)

export const PaintBucketIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="m18 11-8-8-7.4 7.4a2 2 0 0 0 0 2.8l5.2 5.2a2 2 0 0 0 2.8 0Z" />
    <path d="m5 2 5 5" />
    <path d="M2 12h15" />
    <path d="M21.5 18a2 2 0 1 1-4 0c0-1.6 2-3 2-3s2 1.4 2 3" />
  </I>
)

export const AlignLeftIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M3 6h18M3 12h11M3 18h15" />
  </I>
)

export const AlignCenterIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M3 6h18M6.5 12h11M4.5 18h15" />
  </I>
)

export const AlignRightIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M3 6h18M10 12h11M6 18h15" />
  </I>
)

export const MoreCircleIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12h.01M12 12h.01M16 12h.01" strokeWidth="2.25" />
  </I>
)

export const LinkIcon = (p: IconProps): JSX.Element => (
  <I {...p}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </I>
)
