#!/usr/bin/env node
// First on purpose: it stops an old Node before the rest is loaded.
import './runtime'
import { run } from './cli'

// One ask stops what is running the considerate way: a watch finishes the run
// it is in, a sync ends its requests. A second ask stops now.
const stop = new AbortController()
let asked = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (asked) process.exit(130)
    asked = true
    stop.abort()
  })
}

// A reader that went away (`zn-cloud status | head -1`) is not an error.
process.stdout.on('error', () => undefined)

run(process.argv.slice(2), { stop: stop.signal }).then(
  // Exit once what was printed has been handed over, and no later: an idle
  // connection kept open for reuse should not hold a finished command.
  (code) => process.stdout.write('', () => process.exit(code)),
  (error: unknown) => {
    process.stderr.write(`zn-cloud: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
    process.exit(1)
  }
)
