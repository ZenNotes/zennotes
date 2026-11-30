// Builds zn-cloud and puts it together as the package people install:
//
//   dist/zn-cloud/package/           what `npm publish` is run in
//   dist/zn-cloud/<name>-<version>.tgz    the same thing packed, with its sha256
//
// It publishes nothing. `apps/headless/npm` holds the page and the fields the
// package is published with; the program is the one bundled file, and the
// version is the workspace's.
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runNpm } from './pack-shared-package.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const workspace = join(repoRoot, 'apps/headless')

/**
 * What the bundled file asks the machine for, besides itself, as far as its
 * text shows: `import ... from`, `export ... from` and a bare `import`, on
 * one line or many, spaced or not.
 *
 * The exact answer is the bundler's, and the build already refuses on it
 * (apps/headless/only-node-imports.ts). This reads the file that was really
 * built, in case it was not built that way, and it errs on the side of
 * finding too much: a false alarm stops a publish, a miss ships a program
 * that does not start.
 */
export function importsOf(source) {
  const found = new Set()
  for (const pattern of [
    /\b(?:import|export)\b[^;"'`()]*?\bfrom\s*["'`]([^"'`\n]+)["'`]/g,
    /\bimport\s*["'`]([^"'`\n]+)["'`]/g
  ]) {
    for (const match of source.matchAll(pattern)) found.add(match[1])
  }
  return [...found].sort()
}

/** Why this file cannot be the package's program, one line per reason. */
export function bundleProblems(source) {
  const problems = []
  if (!source.startsWith('#!/usr/bin/env node\n')) {
    problems.push('It does not start with "#!/usr/bin/env node", so it would not run as a command.')
  }
  const foreign = importsOf(source).filter((name) => !name.startsWith('node:'))
  if (foreign.length > 0) {
    problems.push(`It imports what the package does not carry: ${foreign.join(', ')}.`)
  }
  // The client has none of these today. Each is a way to load something at
  // run time that no reading of the file can vouch for, so one appearing is
  // for a person to look at, not for this script to wave through.
  if (/\bimport\s*\(/.test(source)) {
    problems.push('It loads something with import(), which may not be in the package.')
  }
  if (/require\s*\(|\bcreateRequire\b/.test(source)) {
    problems.push('It loads something with require(), which may not be in the package.')
  }
  return problems
}

/** The same text as a Windows checkout and any other hold it. */
export function withLineFeeds(text) {
  return text.replaceAll('\r\n', '\n')
}

/** The fields the package is published with: the kept ones, and this build's version. */
export function publishedManifest(template, version) {
  const { private: _private, ...fields } = template
  return { ...fields, version }
}

export async function packZnCloud({ output = join(repoRoot, 'dist/zn-cloud'), build = true } = {}) {
  if (build) {
    runNpm(['run', 'build', '--workspace', '@zennotes/headless'], { cwd: repoRoot, stdio: ['ignore', 'inherit', 'inherit'] })
  }
  const product = JSON.parse(await readFile(join(workspace, 'package.json'), 'utf8'))
  const template = JSON.parse(await readFile(join(workspace, 'npm/package.json'), 'utf8'))
  const manifest = publishedManifest(template, product.version)
  const program = Object.values(manifest.bin)[0]

  const bundlePath = join(workspace, 'dist', program)
  const bundle = await readFile(bundlePath, 'utf8')
  const problems = bundleProblems(bundle)
  if (!bundle.includes(JSON.stringify(product.version))) {
    problems.push(`It was not built from version ${product.version}. Build it again.`)
  }
  if (problems.length > 0) throw new Error(`${bundlePath} cannot be published.\n${problems.join('\n')}`)

  const packageDir = join(output, 'package')
  await rm(output, { recursive: true, force: true })
  await mkdir(packageDir, { recursive: true })
  await writeFile(join(packageDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  await copyFile(bundlePath, join(packageDir, program))
  await chmod(join(packageDir, program), 0o755)
  // The two text files go in with LF line endings whatever this checkout
  // holds them with, so the packed file is the same bytes on every system.
  for (const [from, name] of [[join(workspace, 'npm/README.md'), 'README.md'], [join(repoRoot, 'LICENSE'), 'LICENSE']]) {
    await writeFile(join(packageDir, name), withLineFeeds(await readFile(from, 'utf8')))
  }

  const [packed] = JSON.parse(
    runNpm(['pack', '--json', '--pack-destination', output], { cwd: packageDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  )
  const archive = join(output, packed.filename)
  const sha256 = createHash('sha256').update(await readFile(archive)).digest('hex')
  await writeFile(`${archive}.sha256`, `${sha256}  ${packed.filename}\n`)

  return {
    name: manifest.name,
    version: manifest.version,
    command: Object.keys(manifest.bin)[0],
    packageDir,
    archive,
    sha256,
    files: packed.files.map((file) => file.path).sort()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await packZnCloud({ build: !process.argv.includes('--no-build') })
  console.log(JSON.stringify(result, null, 2))
}
