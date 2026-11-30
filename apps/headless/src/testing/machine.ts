import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { run, type CliDeps } from '../cli'
import type { ExitCode } from '../errors'
import { MemoryCloud } from './memory-cloud'

export interface RunResult {
  code: ExitCode
  stdout: string
  stderr: string
  /** The answer, when the command was run with --json. */
  json: any
}

/**
 * One computer in a test: its own config and state folders, its own folders
 * of notes, and a browser that approves whatever sign-in it is shown.
 */
export class Machine {
  /** The token this machine was last given, to revoke it from "the website". */
  token: string | null = null
  /** Sign-in addresses its browser was handed. */
  readonly opened: string[] = []
  /** Whether the person at the browser approves. */
  approves = true

  private constructor(
    readonly cloud: MemoryCloud,
    readonly home: string,
    readonly name: string
  ) {}

  static async create(cloud: MemoryCloud, name = 'box'): Promise<Machine> {
    const home = await realpath(await mkdtemp(path.join(os.tmpdir(), `zn-cloud-${name}-`)))
    await mkdir(path.join(home, 'desktop-data'), { recursive: true })
    return new Machine(cloud, home, name)
  }

  get env(): NodeJS.ProcessEnv {
    return {
      ZENNOTES_CONFIG_DIR: path.join(this.home, 'config'),
      ZENNOTES_CLOUD_HOME: path.join(this.home, 'state'),
      // Where this machine's "ZenNotes app" would keep its data.
      ZENNOTES_USER_DATA_PATH: path.join(this.home, 'desktop-data')
    }
  }

  get tokenFile(): string {
    return path.join(this.home, 'config', 'cloud.json')
  }

  folder(name: string): string {
    return path.join(this.home, name)
  }

  async write(folder: string, file: string, text: string): Promise<void> {
    const target = path.join(this.folder(folder), file)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, text, 'utf8')
  }

  async read(folder: string, file: string): Promise<string | null> {
    return await readFile(path.join(this.folder(folder), file), 'utf8').catch(() => null)
  }

  async dispose(): Promise<void> {
    await rm(this.home, { recursive: true, force: true })
  }

  deps(overrides: Partial<CliDeps> = {}): CliDeps {
    return {
      env: this.env,
      cwd: this.home,
      home: this.home,
      hostname: this.name,
      // The website's two sign-in endpoints. Sync goes through `createClient`.
      fetchImplementation: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input))
        if (url.pathname === '/api/v1/app/exchange' && init?.method === 'POST') {
          if (!this.approves) return Response.json({ message: 'This code has expired.' }, { status: 422 })
          this.token = this.cloud.issueToken()
          const body = JSON.parse(String(init.body)) as { device_name: string }
          return Response.json({
            token: this.token,
            user: { name: 'Ada', email: 'ada@example.com' },
            device: { id: `device-${this.name}`, name: body.device_name, platform: 'desktop' }
          })
        }
        if (url.pathname === '/api/v1/devices/current' && init?.method === 'DELETE') {
          const token = new Headers(init.headers).get('Authorization')?.replace('Bearer ', '')
          if (token) this.cloud.revoke(token)
          return new Response(null, { status: 204 })
        }
        return Response.json({ message: 'Not part of this test.' }, { status: 404 })
      }) as typeof fetch,
      // The person at the browser: the website sends them back to the address
      // the client is listening on, with a one-use code.
      openBrowser: async (address) => {
        this.opened.push(address)
        const url = new URL(address)
        const callback = new URL(url.searchParams.get('callback_url')!)
        callback.searchParams.set('code', 'code123')
        callback.searchParams.set('state', url.searchParams.get('state')!)
        void fetch(callback).catch(() => undefined)
        return true
      },
      createClient: ((_baseUrl: string, token: string) => this.cloud.client(token)) as CliDeps['createClient'],
      timings: {
        loginGraceMs: 0,
        loginTimeoutMs: 5_000,
        lock: { settleMs: 0 }
      },
      ...overrides
    }
  }

  async run(argv: string[], overrides: Partial<CliDeps> = {}): Promise<RunResult> {
    const stdout: string[] = []
    const stderr: string[] = []
    const code = await run(argv, {
      ...this.deps(overrides),
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line)
    })
    const out = stdout.join('\n')
    let json: unknown = null
    if (argv.includes('--json')) {
      try {
        json = JSON.parse(out)
      } catch {
        // A stream of events: one object per line.
        json = out
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      }
    }
    return { code, stdout: out, stderr: stderr.join('\n'), json }
  }

  async signIn(): Promise<void> {
    const result = await this.run(['login', '--browser'])
    if (result.code !== 0) throw new Error(`sign-in failed: ${result.stderr}`)
  }
}
