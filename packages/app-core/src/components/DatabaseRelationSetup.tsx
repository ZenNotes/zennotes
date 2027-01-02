/**
 * The menus that set up the two fields that reach into another database: which
 * one a Record links field links to, and what a Linked total adds up. The same
 * menus change either later.
 */
import { useMemo, useState } from 'react'
import type { DatabaseDoc, DbField, DbRollup, DbTotal } from '@shared/databases'
import { DB_TOTALS } from '@shared/database-format'
import { linkedCsvPath, linkedDatabasesFrom, relationOf, rollupOf } from '@shared/database-relations'
import { confirmApp } from '../lib/confirm-requests'
import { TOTAL_LABELS } from '../lib/database-format-menus'
import { listDatabaseLinkTargets } from '../lib/database-links'
import { fieldsToTotal, linkedDatabaseTitle, linkFieldTo, totalField, typedCells } from '../lib/database-relations'
import { useToastStore } from '../lib/toast'
import { useStore } from '../store'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'

export interface RelationSetup {
  kind: 'links' | 'total'
  fieldId: string
  x: number
  y: number
}

/** The fields of `doc` a total in `fieldId` can read through. Never that field
 *  itself: becoming a total would take the links it is to read. */
export function linkFields(doc: DatabaseDoc, fieldId: string): DbField[] {
  return doc.fields.filter((field) => field.id !== fieldId && relationOf(field))
}

/** A link needs its target's row ids to last, and a row added outside the app has
 *  one only until its database is saved. */
export function keepRowIds(target: DatabaseDoc | 'missing' | undefined): void {
  if (target && target !== 'missing' && target.rowIdsUnsaved) useStore.getState().updateDatabaseRows(target.path, target)
}

const say = (text: string): void => useToastStore.getState().addToast(text, 'info')

/** A few of them by name, and how many more there are. */
function someOf(names: string[]): string {
  const shown = names.slice(0, 3).map((name) => `“${name.slice(0, 40)}”`).join(', ')
  return names.length > 3 ? `${shown} and ${names.length - 3} more` : shown
}

async function linkTo(csvPath: string, fieldId: string, targetPath: string): Promise<void> {
  const store = useStore.getState()
  const loaded = targetPath === csvPath ? store.databases[csvPath] : await store.loadLinkedDatabase(targetPath)
  // Read again after every wait: the grid stays usable meanwhile.
  const latest = (path: string): DatabaseDoc | undefined => useStore.getState().databases[path]
  const linked = (): ReturnType<typeof linkFieldTo> => {
    const doc = latest(csvPath)
    const target = latest(targetPath)
    return doc && target ? linkFieldTo(doc, fieldId, target, linkedDatabasesFrom(useStore.getState().databases)) : null
  }
  const doc = latest(csvPath)
  const result = linked()
  if (!loaded || !doc || !result) return
  if (result.unmatched.length > 0) {
    const name = doc.fields.find((field) => field.id === fieldId)?.name ?? 'this field'
    const n = result.unmatched.length
    const ok = await confirmApp({
      title: `Link ${name} to records in ${loaded.title}?`,
      description: `${someOf(result.unmatched)} ${n === 1 ? 'does' : 'do'} not name one record there, and will be cleared. This cannot be undone.`,
      confirmLabel: 'Link and clear',
      danger: true
    })
    if (!ok) return
  }
  // Nothing was asked, so nothing has changed since.
  const settled = result.unmatched.length > 0 ? linked() : result
  if (!settled) return
  if (targetPath !== csvPath) keepRowIds(latest(targetPath))
  useStore.getState().updateDatabaseSchema(csvPath, settled.doc)
}

async function totalUp(csvPath: string, fieldId: string, rollup: DbRollup): Promise<void> {
  const doc = useStore.getState().databases[csvPath]
  const field = doc?.fields.find((f) => f.id === fieldId)
  if (!doc || !field) return
  const typed = typedCells(doc, field)
  if (typed > 0) {
    const ok = await confirmApp({
      title: `Fill ${field.name} with totals?`,
      description: `It replaces ${typed} ${typed === 1 ? 'value' : 'values'}. This cannot be undone.`,
      confirmLabel: 'Fill column',
      danger: true
    })
    if (!ok) return
  }
  const { databases, updateDatabaseSchema } = useStore.getState()
  const latest = databases[csvPath]
  if (latest) updateDatabaseSchema(csvPath, totalField(latest, fieldId, rollup, linkedDatabasesFrom(databases)))
}

export function DatabaseRelationSetup({
  csvPath,
  doc,
  setup,
  onClose
}: {
  csvPath: string
  doc: DatabaseDoc
  setup: RelationSetup
  onClose: () => void
}): JSX.Element | null {
  const folders = useStore((s) => s.folders)
  const vaultSettings = useStore((s) => s.vaultSettings)
  const databases = useStore((s) => s.databases)
  const field = doc.fields.find((f) => f.id === setup.fieldId)
  const relations = linkFields(doc, setup.fieldId)
  const current = field ? rollupOf(field) : null
  const [relationId, setRelationId] = useState<string | null>(relations.length === 1 ? relations[0].id : null)
  const [total, setTotal] = useState<DbTotal | null>(null)

  const targets = useMemo(() => {
    const list = listDatabaseLinkTargets(folders, vaultSettings)
    const count = new Map<string, number>()
    for (const { title } of list) count.set(title, (count.get(title) ?? 0) + 1)
    return list
      .map((target) => ({
        ...target,
        // Only two of one name need telling apart.
        where: (count.get(target.title) ?? 0) > 1 ? target.csvPath.split('/').slice(0, -2).join('/') || 'Vault root' : undefined
      }))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }))
  }, [folders, vaultSettings])

  if (!field) return null
  const at = { x: setup.x, y: setup.y }

  if (setup.kind === 'links') {
    const linked = linkedCsvPath(field)
    const items: ContextMenuItem[] = targets.map((target) => ({
      label: target.title,
      mark: target.csvPath === csvPath ? 'This database' : target.where,
      checked: target.csvPath === linked,
      onSelect: () => linkTo(csvPath, field.id, target.csvPath)
    }))
    return <ContextMenu {...at} items={items} title="Link to records in" findPlaceholder="Find a database" onClose={onClose} />
  }

  // Each menu closes as it picks; the next takes its place unless it was the last.
  if (!relationId) {
    let picked = false
    return (
      <ContextMenu
        key="relation"
        {...at}
        title="Total the records in"
        items={relations.map((relation) => ({
          label: relation.name,
          mark: linkedDatabaseTitle(relation) ?? undefined,
          checked: current?.relation === relation.id,
          onSelect: () => {
            picked = true
            setRelationId(relation.id)
          }
        }))}
        onClose={() => queueMicrotask(() => !picked && onClose())}
      />
    )
  }

  const relation = doc.fields.find((f) => f.id === relationId)
  const path = relation ? linkedCsvPath(relation) : null
  const target = path ? databases[path] : undefined
  if (!total) {
    let picked = false
    return (
      <ContextMenu
        key="total"
        {...at}
        title={`Total ${relation ? linkedDatabaseTitle(relation) : ''}`}
        items={DB_TOTALS.map((kind) => ({
          label: TOTAL_LABELS[kind],
          keywords: kind === 'min' ? ['earliest', 'smallest', 'minimum'] : kind === 'max' ? ['latest', 'largest', 'maximum'] : undefined,
          checked: current?.relation === relationId && current.total === kind,
          onSelect: () => {
            if (kind === 'count') return totalUp(csvPath, field.id, { relation: relationId, total: kind })
            if (!target) return say(`${relation ? linkedDatabaseTitle(relation) : 'The linked database'} could not be read.`)
            if (fieldsToTotal(target, kind).length === 0) return say(`${target.title} has no field to total.`)
            picked = true
            setTotal(kind)
          }
        }))}
        onClose={() => queueMicrotask(() => !picked && onClose())}
      />
    )
  }

  return (
    <ContextMenu
      key="field"
      {...at}
      title={`${TOTAL_LABELS[total]} of`}
      items={(target ? fieldsToTotal(target, total) : []).map((source) => ({
        label: source.name,
        checked: current?.relation === relationId && current.total === total && current.field === source.id,
        onSelect: () => totalUp(csvPath, field.id, { relation: relationId, field: source.id, total })
      }))}
      onClose={onClose}
    />
  )
}
