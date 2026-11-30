import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  COMMAND_LINE_MARK,
  commandLineSyncDir,
  hasCommandLineMark,
  readHostLink,
  type HostEnvironment
} from '@zennotes/cloud-node/cloud-sync-hosts'

/**
 * A folder the command line client (`zn-cloud`) syncs on this computer is
 * that client's.
 *
 * The client refuses a folder this app has linked. This is the same refusal
 * from the other side: without it the app would link a folder the client is
 * already syncing, and each would read the other's writes as edits.
 *
 * What decides it is the mark the client leaves in every folder it links,
 * and will not sync a folder without. The mark is in the folder, so this
 * does not depend on the app and the client agreeing where the client keeps
 * its records, which they do not when a variable set in a shell profile
 * moves them and the app was started from the Dock. The client's record of
 * the link is read only to name the vault, when it is where the app looks.
 */
export async function refuseCommandLineFolder(
  root: string,
  environment: HostEnvironment = {}
): Promise<void> {
  // The client files a folder under its real path. This app knows it by the
  // path it was opened with, which may be a symlink.
  const real = await fs.realpath(root).catch(() => path.resolve(root))
  if (!(await hasCommandLineMark(real))) return
  const link = await readHostLink(commandLineSyncDir(environment), [real, root])
  throw new Error(
    `zn-cloud already syncs this folder${link ? ` with the Cloud vault “${link.vault_name}”` : ''} on this computer, ` +
      'and two sync clients on one folder would undo each other’s work. ' +
      'To sync it here, run zn-cloud unlink for this folder in a terminal first. ' +
      `If zn-cloud is no longer on this computer, delete ${COMMAND_LINE_MARK} in the folder instead.`
  )
}
