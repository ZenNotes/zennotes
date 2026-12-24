import { isTagsViewActive, useStore } from '../store'
import type { ContextMenuItem } from './ContextMenu'
import { confirmApp } from '../lib/confirm-requests'
import { promptApp } from '../lib/prompt-requests'

/** The right-click menu of a tag, in the sidebar and in the tags panel. */
export function tagMenuItems(tag: string): ContextMenuItem[] {
  const state = useStore.getState()
  const { selectedTags } = state
  // When the Tags view is filtering, offer selection actions up top so the
  // sidebar can clear the filter without hunting for each chip's ×. (#356)
  const selectionItems: ContextMenuItem[] =
    isTagsViewActive(state) && selectedTags.length > 0
      ? [
          ...(selectedTags.includes(tag)
            ? [{ label: `Deselect #${tag}`, onSelect: () => state.toggleTagSelection(tag) }]
            : []),
          ...(selectedTags.length > 1
            ? [{ label: 'Unselect others', onSelect: () => state.setSelectedTags([tag]) }]
            : []),
          { label: 'Clear all tags', onSelect: () => state.setSelectedTags([]) },
          { kind: 'separator' }
        ]
      : []
  return [
    ...selectionItems,
    {
      label: `Copy #${tag}`,
      onSelect: async () => {
        await navigator.clipboard.writeText(`#${tag}`)
      }
    },
    {
      label: 'Rename tag…',
      onSelect: async () => {
        const next = await promptApp({
          title: `Rename #${tag}`,
          initialValue: tag,
          okLabel: 'Rename',
          validate: (v) => {
            const clean = v.replace(/^#/, '').trim()
            if (!/^\p{L}[\p{L}\p{M}\p{Join_C}\d_/-]*$/u.test(clean)) {
              return 'Tag must start with a letter and contain only letters, digits, -, _, or /'
            }
            return null
          }
        })
        if (!next) return
        const clean = next.replace(/^#/, '').trim()
        if (!clean || clean === tag) return
        await useStore.getState().renameTag(tag, clean)
      }
    },
    { kind: 'separator' },
    {
      label: 'Delete tag from all notes',
      danger: true,
      onSelect: async () => {
        const ok = await confirmApp({
          title: `Remove #${tag} from every note that contains it?`,
          description: 'The notes themselves are left intact.',
          confirmLabel: 'Remove tag',
          danger: true
        })
        if (!ok) return
        await useStore.getState().deleteTag(tag)
      }
    }
  ]
}
