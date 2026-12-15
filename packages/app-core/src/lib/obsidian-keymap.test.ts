import { expect, it } from 'vitest'
import { normalizeKeymapOverrides } from './keymaps'
import { normalizeCommandKeymaps } from './command-keymaps'
import { obsidianKeymap } from './obsidian-keymap'

it('round trips the preset through preferences and leaves unrelated shortcuts alone', () => {
  const overrides = { 'global.newQuickNote': 'Shift+Mod+G' }
  const commands = { 'nav.saved-places': 'Shift+Mod+J' }
  const preset = obsidianKeymap(overrides, commands)
  expect(preset.conflict).toBeUndefined()
  const next = preset.next!
  expect(next.overrides['global.searchNotes']).toBe('Mod+O')
  expect(next.overrides['global.searchNotesNonVim']).toBe('')
  const loaded = normalizeKeymapOverrides(next.overrides)
  const restored = obsidianKeymap(loaded, normalizeCommandKeymaps(next.commandKeymaps, loaded))
  expect(restored.active).toBe(true)
  expect(restored.next).toEqual({ overrides, commandKeymaps: commands })
})

it('refuses to overwrite a custom action or shadow an unrelated command', () => {
  expect(obsidianKeymap({ 'global.commandPalette': '' }, {}).conflict).toBeTruthy()
  expect(obsidianKeymap({}, { 'nav.saved-places': 'Shift+Mod+F' }).conflict).toBeTruthy()
  expect(obsidianKeymap({ 'global.newQuickNote': 'Mod+O' }, {}).conflict).toBeTruthy()
})
