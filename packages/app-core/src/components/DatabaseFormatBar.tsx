import type { DbCellFormat } from '@shared/databases'
import type { DatabaseFormatTool } from '../lib/database-grid-keys'
import { DATABASE_FORMAT_KEYS } from '../lib/database-grid-keys'
import { cellColor, cellFill } from '../lib/database-cell-look'
import { formatKeyToken } from '../lib/keymaps'
import { IconButton, Button } from './ui/Button'
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  BoldIcon,
  ChevronRightIcon,
  ItalicIcon,
  MoreCircleIcon,
  PaintBucketIcon,
  SigmaIcon,
  TextColorIcon
} from './icons'

export const NUMBER_FORMAT_LABELS = {
  automatic: 'Automatic',
  number: 'Number',
  currency: 'Currency',
  percent: 'Percent'
} as const

interface Props {
  /** What the selected cells share. */
  look: DbCellFormat
  /** Whether a column in the selection has a total already. */
  hasTotal: boolean
  disabled: boolean
  vimMode: boolean
  onTool: (tool: DatabaseFormatTool) => void
}

/** The formatting buttons above a database table. They act on the grid's
 *  selection, so pressing one never takes the keyboard from the grid. */
export function DatabaseFormatBar({ look, hasTotal, disabled, vimMode, onTool }: Props): JSX.Element {
  // A key is named only where it works: f and its second key need Vim mode.
  const title = (label: string, tool: DatabaseFormatTool, chord?: string): string => {
    const keys = [chord, vimMode ? `f ${DATABASE_FORMAT_KEYS[tool]}` : ''].filter(Boolean)
    return keys.length > 0 ? `${label} (${keys.join(', ')})` : label
  }
  const button = (
    tool: DatabaseFormatTool,
    label: string,
    icon: JSX.Element,
    options: { on?: boolean; menu?: boolean; chord?: string } = {}
  ): JSX.Element => (
    <IconButton
      size="sm"
      variant={options.on ? 'secondary' : 'ghost'}
      data-db-tool={tool}
      disabled={disabled}
      title={title(label, tool, options.chord)}
      aria-label={label}
      aria-pressed={options.on}
      aria-haspopup={options.menu ? 'menu' : undefined}
      onClick={() => onTool(tool)}
    >
      {icon}
    </IconButton>
  )
  const color = cellColor(look.color)
  const fill = cellFill(look.fill)
  const align = look.align ?? 'left'
  return (
    <div
      role="toolbar"
      aria-label="Cell formatting"
      onMouseDown={(e) => e.preventDefault()}
      className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-0.5"
    >
      <Button
        variant="ghost"
        size="sm"
        data-db-tool="number"
        disabled={disabled}
        title={title('Number format', 'number')}
        aria-label={`Number format: ${NUMBER_FORMAT_LABELS[look.number ?? 'automatic']}`}
        aria-haspopup="menu"
        onClick={() => onTool('number')}
      >
        <span className="w-16 text-left">{NUMBER_FORMAT_LABELS[look.number ?? 'automatic']}</span>
        <ChevronRightIcon className="h-3 w-3 rotate-90" />
      </Button>
      <Divider />
      {button('bold', 'Bold', <BoldIcon />, { on: !!look.bold, chord: formatKeyToken('Mod+B') })}
      {button('italic', 'Italic', <ItalicIcon />, { on: !!look.italic, chord: formatKeyToken('Mod+I') })}
      {button('color', 'Text color', <Swatch icon={<TextColorIcon className="h-3.5 w-3.5" />} color={color} />, { menu: true })}
      {button('fill', 'Fill color', <Swatch icon={<PaintBucketIcon className="h-3.5 w-3.5" />} color={fill?.solid} />, { menu: true })}
      <Divider />
      {button('align-left', 'Align left', <AlignLeftIcon />, { on: align === 'left' })}
      {button('align-center', 'Align center', <AlignCenterIcon />, { on: align === 'center' })}
      {button('align-right', 'Align right', <AlignRightIcon />, { on: align === 'right' })}
      <Divider />
      {button('total', 'Total', <SigmaIcon />, { on: hasTotal, menu: hasTotal })}
      {button('more', 'More formatting', <MoreCircleIcon />, { menu: true })}
    </div>
  )
}

function Divider(): JSX.Element {
  return <span className="mx-1 h-4 w-px shrink-0 bg-paper-300" aria-hidden="true" />
}

/** A glyph over the bar of color it would apply again. */
function Swatch({ icon, color }: { icon: JSX.Element; color?: string }): JSX.Element {
  return (
    <span className="flex flex-col items-center gap-0.5">
      {icon}
      <span
        className="h-0.5 w-4 rounded-full bg-ink-500"
        style={color ? { backgroundColor: color } : undefined}
        aria-hidden="true"
      />
    </span>
  )
}
