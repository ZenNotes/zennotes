import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // These tests run whole commands against real folders: every sync writes
    // and fsyncs files. A Windows runner's disk has taken a 25 ms write test
    // past 8 s before, and one test here is a dozen such runs.
    testTimeout: 60_000,
    hookTimeout: 60_000
  }
})
