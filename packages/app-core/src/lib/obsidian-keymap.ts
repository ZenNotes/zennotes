import {
  findKeymapConflict, getKeymapBinding, getKeymapDefinition,
  type KeymapOverrides
} from './keymaps'
import {
  findActionCommandConflicts, findCommandBindingConflicts, type CommandKeymaps
} from './command-keymaps'

const actions = {
  'global.searchNotes': 'Mod+O',
  'global.commandPalette': 'Mod+P',
  'global.openFile': 'Alt+Mod+O',
  'global.searchNotesNonVim': ''
} as const
const ids = Object.keys(actions) as (keyof typeof actions)[]
const search = 'nav.search-text'
const chord = 'Shift+Mod+F'

// Apply the preset as normal bindings, so it round-trips through config.toml
// and the shortcut editor. Refuse partial changes or collisions in either direction.
export function obsidianKeymap(overrides: KeymapOverrides, commandKeymaps: CommandKeymaps) {
  const active = ids.every((id) => overrides[id] === actions[id]) && commandKeymaps[search] === chord
  const next = { overrides: { ...overrides }, commandKeymaps: { ...commandKeymaps } }
  if (active) {
    for (const id of ids) delete next.overrides[id]
    delete next.commandKeymaps[search]
  } else {
    const custom = ids.find((id) => overrides[id] !== undefined)
    if (custom) return { active, conflict: getKeymapDefinition(custom).title }
    if (commandKeymaps[search] !== undefined) return { active, conflict: 'Search Text in Vault' }
    Object.assign(next.overrides, actions)
    next.commandKeymaps[search] = chord
    const { blocking, shadows } = findCommandBindingConflicts(search, chord, next)
    const conflict = blocking[0] ?? shadows[0]
    if (conflict) return { active, conflict: conflict.title }
  }
  for (const id of ids) {
    const binding = getKeymapBinding(next.overrides, id)
    if (!binding) continue
    const hit = findKeymapConflict(next.overrides, id, binding)
      ?? findActionCommandConflicts(id, binding, next)[0]
    if (hit) return { active, conflict: hit.title }
  }
  return { active, next }
}
