import { useStore } from '../store'
import { isMacPlatform } from '../lib/keymaps'
import { obsidianKeymap } from '../lib/obsidian-keymap'

export function ObsidianShortcuts(): JSX.Element {
  const overrides = useStore((s) => s.keymapOverrides)
  const commands = useStore((s) => s.commandKeymaps)
  const apply = useStore((s) => s.applyKeymaps)
  const { active, conflict, next } = obsidianKeymap(overrides, commands)
  const mac = isMacPlatform()
  const mod = mac ? '⌘' : 'Ctrl+'
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-paper-300/70 bg-paper-100/60 px-4 py-3">
      <div className="min-w-[14rem] flex-1">
        <div className="text-sm font-medium text-ink-900">Obsidian shortcuts</div>
        <p className="mt-1 text-xs leading-5 text-ink-600">
          {mod}O switches notes, {mod}P opens commands, {mac ? '⇧⌘F' : 'Ctrl+Shift+F'} searches the vault and {mod}F finds text in the editor. Open File moves to {mac ? '⌥⌘O' : 'Ctrl+Alt+O'}. Vim keeps its jump keys.
        </p>
        {conflict && <p className="mt-1 text-xs text-ink-700">Resolve the binding for “{conflict}” in Keymap first.</p>}
      </div>
      <button type="button" disabled={!next} onClick={() => next && apply(next.overrides, next.commandKeymaps)}
        className="rounded-lg border border-paper-300 bg-paper-50 px-3 py-2 text-xs font-medium text-ink-800 hover:bg-paper-200 disabled:opacity-50">
        {active ? 'Restore ZenNotes shortcuts' : 'Use Obsidian shortcuts'}
      </button>
    </div>
  )
}
