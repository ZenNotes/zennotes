// Packs zn-cloud, installs the packed file the way a person would, and runs
// the command that install put on the path. Nothing here reaches a network:
// the package has no dependencies, so npm installs it offline.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { runNpm } from './pack-shared-package.mjs'
import { bundleProblems, importsOf, packZnCloud, publishedManifest, withLineFeeds } from './pack-zn-cloud.mjs'

describe('what may be published', () => {
  test('a file that needs only Node is accepted', () => {
    const source = '#!/usr/bin/env node\nimport os from "node:os";\nimport { watch } from "node:fs";\nconsole.log(os.EOL, watch);\n'

    assert.deepEqual(importsOf(source), ['node:fs', 'node:os'])
    assert.deepEqual(bundleProblems(source), [])
  })

  test('a file that would need node_modules is refused, however it asks', () => {
    for (const line of [
      'import chalk from "chalk";',
      "import { z } from 'zod';",
      'import "dotenv/config";',
      'import os from "os";',
      // Minified: no space anywhere.
      'import{a}from"pkg";',
      'import*as b from"pkg";',
      'import a,{b}from"pkg";',
      // Not at the start of a line.
      'const x=1;import y from "pkg";',
      // Passed straight on.
      'export { x } from "pkg";',
      'export * from "pkg";',
      'export*as ns from"pkg";',
      // Over several lines.
      'import {\n  one,\n  two\n} from "pkg";'
    ]) {
      const problems = bundleProblems(`#!/usr/bin/env node\nimport os from "node:os";\n${line}\n`)
      assert.equal(problems.length, 1, line)
      assert.match(problems[0], /does not carry/, line)
    }
  })

  test('a file that loads something at run time is refused, whatever it loads', () => {
    for (const [line, how] of [
      ['const got = await import("got");', /import\(\)/],
      ['const got = await import(`got`);', /import\(\)/],
      ['const lazy = await import(name);', /import\(\)/],
      ['const builtin = await import("node:zlib");', /import\(\)/],
      ['const fs = require("fs-extra");', /require\(\)/],
      ['var x = __require("pkg");', /require\(\)/],
      ['const load = createRequire(import.meta.url);', /require\(\)/]
    ]) {
      const problems = bundleProblems(`#!/usr/bin/env node\n${line}\n`)
      assert.equal(problems.length, 1, line)
      assert.match(problems[0], how, line)
    }
  })

  test('ordinary code that only looks a little like an import is let through', () => {
    const source = [
      '#!/usr/bin/env node',
      'import { promises } from "node:fs";',
      'const where = import.meta.url;',
      'const list = Array.from("abc");',
      'const text = "Run: zn-cloud link <folder>";',
      'export { where, list, text };',
      ''
    ].join('\n')

    assert.deepEqual(bundleProblems(source), [])
  })

  test('a file that would not run as a command is refused', () => {
    assert.match(bundleProblems('import os from "node:os";\n')[0], /would not run as a command/)
  })

  test('text goes in with LF line endings, whatever the checkout holds it with', () => {
    assert.equal(withLineFeeds('# zn-cloud\r\n\r\nSync.\r\n'), '# zn-cloud\n\nSync.\n')
    assert.equal(withLineFeeds('MIT License\n'), 'MIT License\n')
  })

  test('the published fields are the kept ones with this build\'s version, and never private', () => {
    const fields = publishedManifest({ name: 'x', private: true, version: '0.0.0', bin: { x: 'x.mjs' } }, '2.96.0')

    assert.deepEqual(fields, { name: 'x', version: '2.96.0', bin: { x: 'x.mjs' } })
  })
})

describe('the packed client, installed', () => {
  let scratch
  let packed
  let command
  let installed
  let environment

  before(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'zn-cloud-pack-'))
    packed = await packZnCloud({ output: join(scratch, 'out') })

    const prefix = join(scratch, 'prefix')
    runNpm(['install', '--global', '--prefix', prefix, '--offline', '--no-audit', '--no-fund', packed.archive], {
      cwd: scratch,
      stdio: ['ignore', 'ignore', 'inherit']
    })
    const windows = process.platform === 'win32'
    command = windows ? join(prefix, `${packed.command}.cmd`) : join(prefix, 'bin', packed.command)
    installed = windows
      ? join(prefix, 'node_modules', packed.name)
      : join(prefix, 'lib', 'node_modules', packed.name)
    // Its own settings and state, so a run never reads this machine's, and an
    // address nothing listens on, so a mistake could not reach the service.
    environment = {
      ...process.env,
      ZENNOTES_CONFIG_DIR: join(scratch, 'config'),
      ZENNOTES_CLOUD_HOME: join(scratch, 'state'),
      ZENNOTES_CLOUD_BASE_URL: 'http://127.0.0.1:9'
    }
  })

  after(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true })
  })

  // The file npm put on the path, run as a shell would run it. On Windows that
  // file is a .cmd, which only a shell can start.
  const run = (...args) =>
    spawnSync(process.platform === 'win32' ? `"${command}"` : command, args, {
      env: environment,
      encoding: 'utf8',
      shell: process.platform === 'win32',
      timeout: 60_000
    })

  test('the package is four files, and its fields are the published ones', async () => {
    assert.deepEqual(packed.files, ['LICENSE', 'README.md', 'package.json', 'zn-cloud.mjs'])
    assert.match(packed.archive, new RegExp(`${packed.name}-${packed.version.replaceAll('.', '\\.')}\\.tgz$`))

    const product = JSON.parse(await readFile(new URL('../../apps/headless/package.json', import.meta.url), 'utf8'))
    const fields = JSON.parse(await readFile(join(packed.packageDir, 'package.json'), 'utf8'))
    assert.equal(fields.version, product.version)
    assert.equal(fields.private, undefined)
    assert.equal(fields.dependencies, undefined)
    assert.equal(fields.scripts, undefined)
    assert.deepEqual(fields.bin, { 'zn-cloud': 'zn-cloud.mjs' })

    const sum = await readFile(`${packed.archive}.sha256`, 'utf8')
    assert.ok(sum.startsWith(`${packed.sha256}  `))
  })

  test('installing it brings nothing else with it', async () => {
    assert.deepEqual((await readdir(installed)).sort(), ['LICENSE', 'README.md', 'package.json', 'zn-cloud.mjs'])
    assert.ok((await stat(command)).isFile())
  })

  test('the installed command says its version', () => {
    const result = run('--version')

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout.trim(), packed.version)
  })

  test('the installed command lists what it does', () => {
    const result = run('--help')

    assert.equal(result.status, 0, result.stderr)
    for (const name of ['login', 'vaults', 'link', 'sync', 'conflicts', 'resolve', 'logout']) {
      assert.match(result.stdout, new RegExp(`\\b${name}\\b`), name)
    }
  })

  test('the installed command answers on a machine that never signed in', () => {
    const result = run('status', '--json')
    const answer = JSON.parse(result.stdout)

    // 4 is "not signed in", which is the right answer here.
    assert.equal(result.status, 4, result.stderr)
    assert.equal(answer.signed_in, false)
    assert.deepEqual(answer.folders, [])
    assert.equal(answer.state_dir, environment.ZENNOTES_CLOUD_HOME)
  })
})
