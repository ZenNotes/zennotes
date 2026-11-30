/**
 * Every command this client has, in one table.
 *
 * The parser reads it to know which options a command takes, `--help` prints
 * it, and the `zennotes-sync` skill's command table will be generated from
 * it. A command that is not here does not exist.
 */
export interface OptionSpec {
  /** As typed, without the dashes. */
  name: string
  /** The placeholder for its value. A switch has none. */
  value?: string
  summary: string
}

export interface ArgumentSpec {
  name: string
  required: boolean
}

export interface CommandSpec {
  name: string
  arguments: readonly ArgumentSpec[]
  options: readonly OptionSpec[]
  summary: string
  /** Sentences for `zn-cloud <command> --help`, below the usage line. */
  notes: readonly string[]
}

export const GLOBAL_OPTIONS: readonly OptionSpec[] = [
  { name: 'json', summary: 'Answer in JSON on standard output' },
  { name: 'no-input', summary: 'Never ask a question. This client never does; scripts may pass it anyway' },
  { name: 'help', summary: 'Show help' },
  { name: 'version', summary: 'Show the version' }
]

export const COMMANDS: readonly CommandSpec[] = [
  {
    name: 'login',
    arguments: [],
    options: [
      { name: 'browser', summary: 'Sign in through a browser on this machine, with no code to type' },
      { name: 'no-open', summary: 'With --browser: print the address and do not open the browser' }
    ],
    summary: 'Sign this machine in to ZenNotes Cloud',
    notes: [
      'It shows a short code and an address. You open the address in any browser, on any device, type the code and approve. Nothing is typed here: the client never asks for a password.',
      'When you approve, you choose which vaults this device may sync, and whether it may change notes or only read them. It can sync notes and nothing else: no sharing, no backups.',
      'If it is stopped while waiting, run it again. The same code keeps working until it runs out, ten minutes after it was shown.',
      'The token is kept in a file only you can read. `zn-cloud status` says where.'
    ]
  },
  {
    name: 'logout',
    arguments: [],
    options: [],
    summary: 'Sign this machine out and forget its token',
    notes: ['Linked folders keep their files and their links.']
  },
  {
    name: 'status',
    arguments: [],
    options: [],
    summary: 'The account, the linked folders, their last sync and what is waiting',
    notes: [
      'Reads only what is on this machine. It makes no request.',
      'Exits 4 when this machine is not signed in, and 3 when a linked folder has files waiting.'
    ]
  },
  {
    name: 'vaults',
    arguments: [],
    options: [],
    summary: 'The Cloud vaults on the account',
    notes: ['End-to-end encrypted vaults are listed and cannot be linked: this client does not open them.']
  },
  {
    name: 'link',
    arguments: [{ name: 'folder', required: true }],
    options: [
      { name: 'vault', value: 'name', summary: 'The Cloud vault, by name or id' },
      { name: 'create', summary: 'Make the vault when none has that name' }
    ],
    summary: 'Link a folder to a Cloud vault',
    notes: [
      'The folder is made if it does not exist. Nothing is copied until you run `zn-cloud sync`.',
      'A folder that already has files can be linked to a vault that already has files: identical files are matched, the rest are copied across, and files that differ wait for a decision.',
      'Never link a folder the ZenNotes app on this machine syncs.',
      'It leaves one small file in the folder, .zennotes/zn-cloud.json, which never syncs. It is how a later sync knows the folder is still the one that was linked.'
    ]
  },
  {
    name: 'unlink',
    arguments: [{ name: 'folder', required: true }],
    options: [],
    summary: 'Stop syncing a folder',
    notes: [
      'The files stay where they are, on this machine and in Cloud.',
      'Linking the folder again starts it over: files are matched, copied or left waiting, and nothing is deleted on either side.'
    ]
  },
  {
    name: 'sync',
    arguments: [{ name: 'folder', required: true }],
    options: [
      { name: 'watch', summary: 'Keep syncing until stopped' },
      { name: 'send-deletions', summary: 'Send deletions made here while this device was read only' }
    ],
    summary: 'Sync a linked folder with its Cloud vault',
    notes: [
      'Without --watch it syncs once and exits: 0 when everything is in step, 3 when files are waiting for a decision.',
      'With --watch it syncs when a file changes here or in Cloud, until it is stopped with Ctrl-C or a TERM signal.',
      'It syncs a folder only while the folder carries the mark left in it by `zn-cloud link` (.zennotes/zn-cloud.json). An empty folder left by a disk that is not mounted has no mark and is refused: syncing it would delete the vault everywhere.',
      'On a read-only device it only pulls. What is changed here stays here and is listed by every run. It is uploaded only if the device is later allowed to change notes.',
      'Files deleted here while the device was read only are not deleted in Cloud by that first upload: the sync stops and lists them. --send-deletions sends them. To get the files back instead, unlink and link the folder again, which deletes nothing.',
      'A synced folder is a readable copy of the vault on this machine, for as long as this machine keeps it.'
    ]
  },
  {
    name: 'conflicts',
    arguments: [
      { name: 'folder', required: true },
      { name: 'path', required: false }
    ],
    options: [],
    summary: 'Files waiting for a decision, or both versions of one',
    notes: [
      'With a path it shows this machine’s version and Cloud’s, to compare before deciding. It works while a watch is running on the folder.',
      'Sync never picks a winner. A waiting file keeps both versions until `zn-cloud resolve` settles it.'
    ]
  },
  {
    name: 'resolve',
    arguments: [
      { name: 'folder', required: true },
      { name: 'path', required: true }
    ],
    options: [
      { name: 'keep', value: 'local|cloud|both', summary: 'Which version stays' },
      { name: 'as', value: 'path', summary: 'With --keep both: where this machine’s version goes' },
      { name: 'merged', value: 'file', summary: 'Settle it with the text in this file instead' },
      {
        name: 'local-sha',
        value: 'sha256',
        summary: 'Refuse if this machine’s version is no longer the one with this hash'
      },
      {
        name: 'cloud-revision',
        value: 'number',
        summary: 'Refuse if Cloud’s version is no longer this revision'
      }
    ],
    summary: 'Settle one waiting file, then sync',
    notes: [
      '--keep local keeps this machine’s version everywhere. --keep cloud takes Cloud’s. --keep both keeps the two as separate files.',
      'On a read-only device nothing is sent: --keep local and --merged keep that version on this machine, and Cloud keeps its own.',
      'While `zn-cloud sync --watch` is running on the folder, the watch carries the decision out and this command prints its answer. Nothing has to be stopped.',
      '`zn-cloud conflicts <folder> <path>` prints the --local-sha and --cloud-revision to pass, so that what is settled is exactly what was compared.'
    ]
  }
]

export const EXIT_CODE_HELP: readonly [number, string][] = [
  [0, 'Done. For sync: everything is in step'],
  [1, 'Failed: no network, or something unexpected'],
  [2, 'The command line was wrong'],
  [3, 'Done, and files are waiting for a decision'],
  [4, 'Not signed in'],
  [5, 'Refused: a busy folder, a folder another client syncs, a folder that lost its mark, an encrypted vault']
]

export const ENVIRONMENT_HELP: readonly [string, string][] = [
  ['ZENNOTES_CONFIG_DIR', 'Where the sign-in token is kept (default ~/.config/zennotes)'],
  ['ZENNOTES_CLOUD_HOME', 'Where links and sync state are kept (default ~/.local/state/zennotes-cloud)']
]

export function findCommand(name: string): CommandSpec | null {
  return COMMANDS.find((command) => command.name === name) ?? null
}

export function usageLine(command: CommandSpec): string {
  const parts = [`zn-cloud ${command.name}`]
  for (const argument of command.arguments) {
    parts.push(argument.required ? `<${argument.name}>` : `[${argument.name}]`)
  }
  for (const option of command.options) {
    parts.push(option.value ? `[--${option.name} <${option.value}>]` : `[--${option.name}]`)
  }
  return parts.join(' ')
}

export function mainHelp(version: string): string {
  const width = Math.max(...COMMANDS.map((command) => shortUsage(command).length))
  const lines = [
    `zn-cloud ${version}: sync a ZenNotes Cloud vault from a command line, with no app.`,
    '',
    'Usage: zn-cloud <command> [options]',
    '',
    'Commands:',
    ...COMMANDS.map((command) => `  ${shortUsage(command).padEnd(width)}  ${command.summary}`),
    '',
    'Options for every command:',
    ...optionLines(GLOBAL_OPTIONS),
    '',
    'Exit codes:',
    ...EXIT_CODE_HELP.map(([code, meaning]) => `  ${code}  ${meaning}`),
    '',
    'Environment:',
    ...ENVIRONMENT_HELP.map(([name, meaning]) => `  ${name}  ${meaning}`),
    '',
    'Run `zn-cloud <command> --help` for one command.'
  ]
  return lines.join('\n')
}

export function commandHelp(command: CommandSpec): string {
  const lines = [`${command.summary}.`, '', `Usage: ${usageLine(command)}`]
  if (command.options.length > 0) lines.push('', 'Options:', ...optionLines(command.options))
  if (command.notes.length > 0) lines.push('', ...command.notes)
  return lines.join('\n')
}

function shortUsage(command: CommandSpec): string {
  return [
    command.name,
    ...command.arguments.map((argument) => (argument.required ? `<${argument.name}>` : `[${argument.name}]`))
  ].join(' ')
}

function optionLines(options: readonly OptionSpec[]): string[] {
  const labels = options.map((option) => (option.value ? `--${option.name} <${option.value}>` : `--${option.name}`))
  const width = Math.max(...labels.map((label) => label.length))
  return options.map((option, index) => `  ${labels[index]!.padEnd(width)}  ${option.summary}`)
}
