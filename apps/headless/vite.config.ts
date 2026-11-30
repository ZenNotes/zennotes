import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { onlyNodeImports } from './only-node-imports'

// One file with everything inside it. The client is meant to be dropped on a
// machine that has Node and nothing else, so nothing may be left for a
// `node_modules` folder to supply: every workspace package and every npm
// dependency is bundled, and only Node's own modules stay as imports.
export default defineConfig({
  plugins: [onlyNodeImports()],
  build: {
    ssr: resolve(__dirname, 'src/index.ts'),
    target: 'node22',
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    rollupOptions: {
      output: {
        format: 'es',
        entryFileNames: 'zn-cloud.mjs',
        inlineDynamicImports: true
      }
    }
  },
  ssr: {
    noExternal: true
  }
})
