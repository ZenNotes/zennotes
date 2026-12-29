// Electron 44 needs macOS 13. electron-updater leaves an update alone when the
// feed names a newer system than the Mac runs, but electron-builder has no
// option that writes that line. Without it a Mac on macOS 12 would replace a
// working ZenNotes with one that cannot open.
const fs = require('node:fs')
const path = require('node:path')

// Compared with os.release(): Darwin 22 is macOS 13.
const MINIMUM_DARWIN = '22.0.0'

function stampFeed(feed) {
  if (/^minimumSystemVersion:/m.test(feed)) return feed
  return `${feed.trimEnd()}\nminimumSystemVersion: ${MINIMUM_DARWIN}\n`
}

module.exports = { MINIMUM_DARWIN, stampFeed }
if (require.main === module) {
  const file = path.resolve(__dirname, '../../../dist/latest-mac.yml')
  fs.writeFileSync(file, stampFeed(fs.readFileSync(file, 'utf8')))
}
