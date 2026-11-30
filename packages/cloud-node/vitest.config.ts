import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Every test here writes real files, and the code under test fsyncs them.
    // As part of the desktop's suite these ran after the large suites had
    // finished. As a package of their own they run beside them, and on a
    // Windows runner that is the difference between 1.2 s for the download
    // tests and 30 s: two of them, moving 6 MB files, went past the default
    // five seconds on both Windows runners while every assertion was on its
    // way to passing. The limit is there to catch a hang, and a minute still
    // does. It is the limit the slowest tests in this package already carried.
    testTimeout: 60_000,
    hookTimeout: 60_000
  }
})
