import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const ABOUT =
  'Sign-in tokens for zn-cloud. Any program that can read this file can sync your ' +
  'ZenNotes Cloud vaults. To end a token, run zn-cloud logout, or remove the device ' +
  'under Connected apps on zennotes.org.'

interface TokenFile {
  version: 1
  about: string
  tokens: Record<string, string>
}

/**
 * The sign-in token, in a file only its owner can read.
 *
 * The apps keep theirs in the OS secret store. A machine this client is meant
 * for often has none (a server, a container), so the token is a file with
 * mode 0600 in the folder `zn` already keeps its own tokens in, and the file
 * says what it is. That is the same trust as an SSH key without a passphrase:
 * anything running as this user can use it.
 */
export class CredentialStore {
  constructor(private readonly file: string) {}

  async get(baseUrl: string): Promise<string | null> {
    const token = (await this.read()).tokens[baseUrl]
    return typeof token === 'string' && token ? token : null
  }

  async set(baseUrl: string, token: string): Promise<void> {
    const current = await this.read()
    await this.write({ ...current, tokens: { ...current.tokens, [baseUrl]: token } })
  }

  async delete(baseUrl: string): Promise<void> {
    const current = await this.read()
    if (!(baseUrl in current.tokens)) return
    const tokens = { ...current.tokens }
    delete tokens[baseUrl]
    if (Object.keys(tokens).length === 0) {
      await fs.rm(this.file, { force: true })
      return
    }
    await this.write({ ...current, tokens })
  }

  private async read(): Promise<TokenFile> {
    let raw: string
    try {
      raw = await fs.readFile(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty()
      throw error
    }
    try {
      const parsed = JSON.parse(raw) as Partial<TokenFile> | null
      const tokens: Record<string, string> = {}
      if (parsed && typeof parsed.tokens === 'object' && parsed.tokens !== null) {
        for (const [url, token] of Object.entries(parsed.tokens)) {
          if (typeof token === 'string') tokens[url] = token
        }
      }
      return { version: 1, about: ABOUT, tokens }
    } catch {
      // A file that is not JSON holds no token this client can use. Signing in
      // again replaces it.
      return empty()
    }
  }

  private async write(value: TokenFile): Promise<void> {
    const directory = path.dirname(this.file)
    // 0700 applies only when this call creates the folder. One that `zn`
    // already made keeps the mode it has.
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    const temporary = `${this.file}.${process.pid}.${randomUUID()}.tmp`
    try {
      await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx'
      })
      // The mode above is cut down by the umask but never widened. A rename
      // keeps the new file's mode, so an older, wider file is replaced by a
      // private one.
      await fs.rename(temporary, this.file)
    } catch (error) {
      await fs.rm(temporary, { force: true })
      throw error
    }
  }
}

function empty(): TokenFile {
  return { version: 1, about: ABOUT, tokens: {} }
}
