import type { OneLineStamp as Stamp } from '@shared/one-line'
import { useStore } from '../store'
import { formatClockTime } from '../lib/cm-date-shortcuts'

/** When and where a line was written, small at the end of its row. Nothing for
 *  a line that does not say. */
export function OneLineStamp({ stamp }: { stamp: Stamp | undefined }): JSX.Element | null {
  const timeFormat = useStore((s) => s.timeFormat)
  if (!stamp) return null
  const [hours, minutes] = (stamp.time ?? '0:0').split(':').map(Number)
  const place = stamp.place
  return (
    <span data-one-line-stamp className="flex max-w-48 shrink-0 gap-1.5 text-xs text-ink-400">
      {place && (
        <span className="truncate" title={place}>
          {place}
        </span>
      )}
      {stamp.time && (
        <time dateTime={stamp.time} className="shrink-0 tabular-nums">
          {formatClockTime(new Date(2000, 0, 1, hours, minutes), timeFormat)}
        </time>
      )}
    </span>
  )
}
