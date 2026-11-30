import { COMMANDS, EXIT_CODE_HELP, GLOBAL_OPTIONS, usageLine } from './commands'

/**
 * The parts of the `zennotes-sync` agent skill that are this client's own
 * facts: its commands and its exit codes. The skill file holds them between
 * markers, and a test fails when what is there is not what this builds, so
 * the page an agent reads cannot drift from the program it runs.
 */
export const SKILL_REGIONS: Record<string, () => string> = {
  'sync-commands': () =>
    [
      '| Command | What it does |',
      '| --- | --- |',
      ...COMMANDS.map((command) => `| \`${cell(usageLine(command))}\` | ${cell(command.summary)} |`),
      '',
      `Every command also takes ${GLOBAL_OPTIONS.filter((option) => option.name === 'json' || option.name === 'no-input')
        .map((option) => `\`--${option.name}\``)
        .join(' and ')}, and \`zn-cloud <command> --help\` shows one command in full.`
    ].join('\n'),
  'sync-exit-codes': () =>
    [
      '| Exit code | Meaning |',
      '| --- | --- |',
      ...EXIT_CODE_HELP.map(([code, meaning]) => `| ${code} | ${cell(meaning)} |`)
    ].join('\n')
}

const REGION = /<!-- generated:([a-z0-9-]+) -->\n(?:[\s\S]*?\n)?<!-- \/generated:\1 -->/g

/** The ids of the generated regions a skill file holds, in order. */
export function skillRegionIds(text: string): string[] {
  return [...text.matchAll(REGION)].map((match) => match[1]!)
}

/** The same text with every generated region rebuilt from the code. */
export function renderSkillRegions(text: string): string {
  return text.replace(REGION, (_whole, id: string) => {
    const build = SKILL_REGIONS[id]
    if (!build) throw new Error(`The skill names a generated region this client does not build: ${id}`)
    return `<!-- generated:${id} -->\n${build()}\n<!-- /generated:${id} -->`
  })
}

/** A pipe inside a table cell would end the cell. */
function cell(text: string): string {
  return text.replaceAll('|', '\\|')
}
