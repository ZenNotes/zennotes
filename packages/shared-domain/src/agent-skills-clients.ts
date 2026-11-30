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
}

export const AGENT_SKILLS_CLIENTS: readonly AgentSkillsClientDescriptor[] = [
  // The same label the MCP row uses: the desktop app's Code tab runs Claude
  // Code and reads the same folder.
  { id: 'claude-code', label: 'Claude Code (CLI + Desktop Code tab)' },
  {
    id: 'codex',
    label: 'Codex',
    description: 'The shared agents folder, which Cline, Zed and Warp read too.'
  },
  { id: 'cursor', label: 'Cursor' },
  { id: 'gemini-cli', label: 'Gemini CLI' },
  { id: 'github-copilot', label: 'GitHub Copilot' },
  { id: 'hermes', label: 'Hermes Agent' },
  { id: 'opencode', label: 'OpenCode' }
]

export function isAgentSkillsClientId(value: unknown): value is AgentSkillsClientId {
  return AGENT_SKILLS_CLIENTS.some((client) => client.id === value)
}
