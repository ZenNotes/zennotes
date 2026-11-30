import type { Plugin } from 'vite'

/**
 * What a built file would ask a machine for besides Node itself.
 *
 * The client is one file for a machine that has Node and nothing else, so
 * the build may leave no import that a `node_modules` folder would have to
 * answer. The bundler knows exactly what it left outside the file, statically
 * and behind `import()`, and this reads that list. It is not a search of the
 * file's text, which a new way of writing an import would slip past.
 */
export function leftOutside(chunk: { imports: readonly string[]; dynamicImports: readonly string[] }): string[] {
  return [...new Set([...chunk.imports, ...chunk.dynamicImports])].filter((id) => !id.startsWith('node:')).sort()
}

/** Fails the build when the file it wrote needs anything but Node. */
export function onlyNodeImports(): Plugin {
  return {
    name: 'zn-cloud:only-node-imports',
    generateBundle(_options, bundle) {
      for (const [name, chunk] of Object.entries(bundle)) {
        if (chunk.type !== 'chunk') continue
        const outside = leftOutside(chunk)
        if (outside.length > 0) {
          this.error(
            `${name} would need ${outside.join(', ')} from a node_modules folder. ` +
              'zn-cloud is one file that needs Node and nothing else: bundle it, or use a node: module.'
          )
        }
      }
    }
  }
}
