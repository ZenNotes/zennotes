/**
 * The oldest Node this client runs on. The published package says the same
 * under `engines`, and a test holds the two together.
 */
export const MINIMUM_NODE = 22

/** What to say on a Node that is too old, or null when this one will do. */
export function tooOldFor(version: string, minimum: number = MINIMUM_NODE): string | null {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10)
  if (Number.isFinite(major) && major >= minimum) return null
  return `zn-cloud needs Node.js ${minimum} or newer. This is Node.js ${version}.`
}

// Asked before anything else is loaded. npm only warns about `engines`, so an
// older Node gets as far as running this file, and without the question it
// would stop somewhere inside with a stack trace about a missing function.
const refusal = tooOldFor(process.versions.node)
if (refusal) {
  process.stderr.write(`${refusal}\n`)
  process.exit(1)
}
