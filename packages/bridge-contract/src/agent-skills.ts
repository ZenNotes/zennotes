/**
 * Settings → Connectors → Agent skills: the skills that teach an AI agent the
 * vault's formats (`packaging/agent-skills`), copied into the folder an agent
 * loads its own skills from.
 *
 * The main process decides every path. The renderer names an agent by id and
 * gets back where that agent's skills live and what state they are in, never
 * a path it chose.
 */

/** The agents ZenNotes knows a user skills folder for. */
export type AgentSkillsClientId =
  | 'claude-code'
  | 'codex'
  | 'cursor'
  | 'gemini-cli'
  | 'github-copilot'
  | 'hermes'
  | 'opencode'

export type AgentSkillsInstallState =
  /** None of the ZenNotes skills is in the agent's folder. */
  | 'not-installed'
  /** ZenNotes put them there and they are the ones this version ships. */
  | 'installed'
  /** ZenNotes put them there from an older version; nobody changed them. */
  | 'outdated'
  /** ZenNotes put them there and a file has been edited or removed since. */
  | 'modified'
  /** Skills by these names are there and ZenNotes did not put them there (a
   *  marketplace plugin, `npx skills`, a hand copy, a link into a checkout).
   *  ZenNotes leaves them alone. */
  | 'foreign'

export interface AgentSkillsStatus {
  id: AgentSkillsClientId
  /** Absolute path of the folder the agent loads skills from. */
  skillsDir: string
  state: AgentSkillsInstallState
}

/** What Save a copy wrote, or null when the folder picker was cancelled. */
export interface AgentSkillsExportResult {
  /** The folder the skill folders were written into. */
  directory: string
  /** The skill folders written, by name. */
  skills: string[]
}
