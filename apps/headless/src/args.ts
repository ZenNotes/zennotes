import { COMMANDS, GLOBAL_OPTIONS, findCommand, type CommandSpec } from './commands'
import { CliError, EXIT } from './errors'

export interface ParsedArgs {
  command: CommandSpec | null
  help: boolean
  version: boolean
  json: boolean
  positionals: string[]
  /** A switch maps to `true`, an option with a value to that value. */
  options: Map<string, string | true>
}

/** Whether the caller asked for JSON, readable even from a line that does not parse. */
export function wantsJson(argv: readonly string[]): boolean {
  const end = argv.indexOf('--')
  return (end === -1 ? argv : argv.slice(0, end)).includes('--json')
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  // No global option takes a value, so the first bare word is the command.
  const commandIndex = argv.findIndex((token) => !token.startsWith('-'))
  const terminator = argv.indexOf('--')
  const name = commandIndex !== -1 && (terminator === -1 || commandIndex < terminator) ? argv[commandIndex]! : null
  const command = name === null ? null : findCommand(name)
  if (name !== null && command === null) {
    throw usage(
      `There is no zn-cloud command “${name}”. The commands are: ${COMMANDS.map((entry) => entry.name).join(', ')}.`
    )
  }

  const known = new Map(
    [...GLOBAL_OPTIONS, ...(command?.options ?? [])].map((option) => [option.name, option])
  )
  const options = new Map<string, string | true>()
  const positionals: string[] = []
  const where = command ? `zn-cloud ${command.name}` : 'zn-cloud'

  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]!
    if (index === commandIndex && command) continue
    if (token === '--') {
      positionals.push(...argv.slice(index + 1))
      break
    }
    if (token === '-h') {
      options.set('help', true)
      continue
    }
    if (!token.startsWith('--')) {
      if (token.startsWith('-') && token.length > 1) {
        throw usage(`${where} has no option ${token}. Run: ${where} --help`)
      }
      positionals.push(token)
      continue
    }

    const equals = token.indexOf('=')
    const optionName = equals === -1 ? token.slice(2) : token.slice(2, equals)
    const spec = known.get(optionName)
    if (!spec) throw usage(`${where} has no option --${optionName}. Run: ${where} --help`)
    if (!spec.value) {
      if (equals !== -1) throw usage(`--${optionName} takes no value.`)
      options.set(optionName, true)
      continue
    }
    const value = equals === -1 ? argv[++index] : token.slice(equals + 1)
    if (value === undefined || value === '') {
      throw usage(`--${optionName} needs a value: --${optionName} <${spec.value}>`)
    }
    options.set(optionName, value)
  }

  const parsed: ParsedArgs = {
    command,
    help: options.has('help'),
    version: options.has('version'),
    json: options.has('json'),
    positionals,
    options
  }
  if (parsed.help || parsed.version || !command) return parsed

  const required = command.arguments.filter((argument) => argument.required).length
  if (positionals.length < required) {
    const missing = command.arguments[positionals.length]!
    throw usage(`${where} needs a ${missing.name}. Run: ${where} --help`)
  }
  if (positionals.length > command.arguments.length) {
    throw usage(
      `${where} takes ${command.arguments.length === 0 ? 'no arguments' : `at most ${command.arguments.length}`}, ` +
        `and got “${positionals[command.arguments.length]}” as well. Put a name with spaces in quotes.`
    )
  }
  return parsed
}

function usage(message: string): CliError {
  return new CliError('USAGE', message, EXIT.usage)
}
