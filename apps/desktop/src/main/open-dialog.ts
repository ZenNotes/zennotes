/**
 * The system's Open dialog, starting where the last one ended.
 *
 * macOS and Windows used to remember that folder themselves. Since Electron 43
 * a dialog opened without `defaultPath` always starts in Downloads, so the app
 * keeps the folder instead, across launches as the system did. Every picker
 * goes through here.
 */
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { app, dialog, type BrowserWindow, type OpenDialogOptions, type OpenDialogReturnValue } from 'electron'
import { loadConfig, updateConfig } from './vault'

async function isFolder(target: string): Promise<boolean> {
  try {
    return (await fsp.stat(target)).isDirectory()
  } catch {
    return false
  }
}

/** The remembered folder, or Documents before the first pick or once it is gone. */
async function startFolder(): Promise<string> {
  const last = (await loadConfig()).lastOpenFolder
  return last && (await isFolder(last)) ? last : app.getPath('documents')
}

export async function showOpenDialog(
  window: BrowserWindow | null | undefined,
  options: OpenDialogOptions
): Promise<OpenDialogReturnValue> {
  const withFolder = { defaultPath: await startFolder(), ...options }
  const result =
    window && !window.isDestroyed()
      ? await dialog.showOpenDialog(window, withFolder)
      : await dialog.showOpenDialog(withFolder)
  const picked = result.canceled ? undefined : result.filePaths[0]
  if (picked) {
    const lastOpenFolder = path.dirname(picked)
    // Forgetting the folder is not worth failing the pick over.
    await updateConfig((cfg) => ({ ...cfg, lastOpenFolder })).catch(() => {})
  }
  return result
}
