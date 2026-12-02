/**
 * The agents whose skills folder ZenNotes can install its agent skills into
 * (Settings → Connectors → Agent skills), in the order the settings page
 * lists them.
 *
 * The folder itself is resolved in the main process, because it depends on
 * the home directory and on each agent's own environment overrides. The
 * locations follow the table the `skills` installer keeps for every agent
 * (github.com/vercel-labs/skills, docs/agents.md, read 2026-11-30), so a copy
 * made here lands where `npx skills add` would put it.
 *
 * Claude Desktop's Chat tab is not here on purpose: it has no skills folder
 * on disk. Save a copy covers it and every agent not listed.
 */
import type { AgentSkillsClientId } from '@zennotes/bridge-contract/agent-skills'

export type {
  AgentSkillsClientId,
  AgentSkillsExportResult,
  AgentSkillsInstallState,
  AgentSkillsStatus
} from '@zennotes/bridge-contract/agent-skills'

export interface AgentSkillsClientDescriptor {
  id: AgentSkillsClientId
  /** Name shown in Settings. */
  label: string
  /** One line under the name, only where the name alone would mislead. */
  description?: string
  /**
   * The agent's own way in: terminal commands that install the `zennotes`
   * plugin from the public ZenNotes/agent-skills repository, one per line, so
   * a paste runs them in turn in any shell. The agent then keeps the plugin up
   * to date itself. Only for agents whose plugin route was run end to end;
   * each line is also in that repository's README.
   */
  pluginCommands?: readonly string[]
}

export const AGENT_SKILLS_CLIENTS: readonly AgentSkillsClientDescriptor[] = [
  // The same label the MCP row uses: the desktop app's Code tab runs Claude
  // Code and reads the same folder.
  {
    id: 'claude-code',
    label: 'Claude Code (CLI + Desktop Code tab)',
    pluginCommands: [
      'claude plugin marketplace add ZenNotes/agent-skills',
      'claude plugin install zennotes@zennotes'
    ]
  },
  {
    id: 'codex',
    label: 'Codex',
    description: 'The shared agents folder, which Cline, Zed and Warp read too.',
    pluginCommands: [
      'codex plugin marketplace add ZenNotes/agent-skills',
      'codex plugin add zennotes@zennotes'
    ]
  },
  { id: 'cursor', label: 'Cursor' },
  {
    id: 'gemini-cli',
    label: 'Gemini CLI',
    pluginCommands: ['gemini extensions install https://github.com/ZenNotes/agent-skills']
  },
  { id: 'github-copilot', label: 'GitHub Copilot' },
  {
    id: 'hermes',
    label: 'Hermes Agent',
    // Hermes installs a plugin switched off.
    pluginCommands: [
      'hermes plugins install ZenNotes/agent-skills/plugins/zennotes',
      'hermes plugins enable zennotes'
    ]
  },
  { id: 'opencode', label: 'OpenCode' }
]

export function isAgentSkillsClientId(value: unknown): value is AgentSkillsClientId {
  return AGENT_SKILLS_CLIENTS.some((client) => client.id === value)
}
