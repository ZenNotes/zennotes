import { describe, expect, it } from 'vitest'
import { neverConnected, retryUnopenedConnection } from './connect-retry'
import { terminalWidth, wrapForTerminal } from './wrap'

/** What Node's fetch throws when the connection is never made, as seen on Node 22. */
function connectTimeout(): Error {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('Connect Timeout Error (attempted address: 10.255.255.1:81, timeout: 10000ms)'), {
      name: 'ConnectTimeoutError',
      code: 'UND_ERR_CONNECT_TIMEOUT'
    })
  })
}

/** A connection that opened and then broke: the request may have arrived. */
function brokenMidway(): Error {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('other side closed'), { name: 'SocketError', code: 'UND_ERR_SOCKET' })
  })
}

describe('a connection that never opened', () => {
  const noPause = { sleep: async () => undefined }

  it('is tried once more, whatever the request does', async () => {
    const calls: Array<{ url: string; method: string | undefined; body: unknown }> = []
    const flaky = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method, body: init?.body })
      if (calls.length === 1) throw connectTimeout()
      return Response.json({ made: true })
    }) as typeof fetch

    const response = await retryUnopenedConnection(flaky, noPause)('https://zennotes.org/api/v1/sync/vaults', {
      method: 'POST',
      body: JSON.stringify({ name: 'Work' })
    })

    expect(await response.json()).toEqual({ made: true })
    // The same request, twice: nothing was sent the first time.
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual(calls[0])
  })

  it('is tried only once more, and then says what the second try met', async () => {
    let calls = 0
    const down = (async () => {
      calls += 1
      throw connectTimeout()
    }) as typeof fetch

    await expect(retryUnopenedConnection(down, noPause)('https://zennotes.org/up')).rejects.toThrow('fetch failed')
    expect(calls).toBe(2)
  })

  it('leaves alone a connection that opened and broke, which may have carried the request', async () => {
    let calls = 0
    const broken = (async () => {
      calls += 1
      throw brokenMidway()
    }) as typeof fetch

    await expect(
      retryUnopenedConnection(broken, noPause)('https://zennotes.org/api/v1/sync/vaults', { method: 'POST', body: '{}' })
    ).rejects.toThrow('fetch failed')
    expect(calls).toBe(1)
    expect(neverConnected(brokenMidway())).toBe(false)
    expect(neverConnected(connectTimeout())).toBe(true)
    expect(neverConnected(new Error('anything else'))).toBe(false)
    expect(neverConnected(null)).toBe(false)
  })

  it('does not send a stream a second time, nor go on after being told to stop', async () => {
    let calls = 0
    const down = (async () => {
      calls += 1
      throw connectTimeout()
    }) as typeof fetch
    const retrying = retryUnopenedConnection(down, noPause)

    const stream = new ReadableStream({ start: (controller) => controller.close() })
    await expect(
      retrying('https://zennotes.org/upload', { method: 'PUT', body: stream, duplex: 'half' } as RequestInit)
    ).rejects.toThrow('fetch failed')
    expect(calls).toBe(1)

    const stopped = new AbortController()
    stopped.abort()
    await expect(retrying('https://zennotes.org/up', { signal: stopped.signal })).rejects.toThrow('fetch failed')
    expect(calls).toBe(2)

    // Told to stop during the pause: the first failure is the answer.
    const stopping = new AbortController()
    const pausing = retryUnopenedConnection(down, {
      sleep: async () => {
        stopping.abort()
      }
    })
    await expect(pausing('https://zennotes.org/up', { signal: stopping.signal })).rejects.toThrow('fetch failed')
    expect(calls).toBe(3)
  })

  it('pauses before the second try', async () => {
    const pauses: number[] = []
    let calls = 0
    const flaky = (async () => {
      calls += 1
      if (calls === 1) throw connectTimeout()
      return new Response('ok')
    }) as typeof fetch

    await retryUnopenedConnection(flaky, {
      sleep: async (ms) => {
        pauses.push(ms)
      }
    })('https://zennotes.org/up')

    expect(pauses).toEqual([300])
  })
})

describe('fitting text to a terminal', () => {
  const longest = (text: string): number => Math.max(...text.split('\n').map((line) => line.length))

  it('asks a terminal for its width, and nothing else', () => {
    expect(terminalWidth({ isTTY: true, columns: 80 })).toBe(79)
    // Piped, kept in a file, read by an agent: left as it is.
    expect(terminalWidth({ isTTY: false, columns: 80 })).toBeNull()
    expect(terminalWidth({ columns: 80 })).toBeNull()
    expect(terminalWidth(undefined)).toBeNull()
    // Too narrow for breaking lines to help.
    expect(terminalWidth({ isTTY: true, columns: 20 })).toBeNull()
    expect(terminalWidth({ isTTY: true })).toBeNull()
  })

  it('leaves text alone when there is no width, and lines that already fit', () => {
    const sentence =
      'zn-cloud: This device may not sync that vault: it was given chosen vaults only, and `zn-cloud status` says which.'
    expect(wrapForTerminal(sentence, null)).toBe(sentence)
    expect(wrapForTerminal('Settle:  zn-cloud resolve notes Trip.md --keep local', 79)).toBe(
      'Settle:  zn-cloud resolve notes Trip.md --keep local'
    )
  })

  it('breaks a long sentence between words, never inside one', () => {
    const sentence =
      'zn-cloud: ZenNotes Cloud does not sign in command line devices yet, so zn-cloud cannot be used for now. Nothing is wrong on this machine.'

    const wrapped = wrapForTerminal(sentence, 60)

    expect(longest(wrapped)).toBeLessThanOrEqual(60)
    expect(wrapped.split('\n').length).toBeGreaterThan(1)
    // The same words in the same order, with breaks where spaces were.
    expect(wrapped.replace(/\n/g, ' ')).toBe(sentence)
  })

  it('keeps a command whole, on a line of its own when it does not fit', () => {
    const line =
      'Nothing has been copied yet. Sync it with: zn-cloud sync "/Users/ada/Notes and plans/Work vault"'

    const wrapped = wrapForTerminal(line, 50).split('\n')

    expect(wrapped.at(-1)).toBe('  zn-cloud sync "/Users/ada/Notes and plans/Work vault"')
    expect(wrapped.slice(0, -1).join(' ')).toBe('Nothing has been copied yet. Sync it with:')

    // Wider than the terminal: still one line, for the terminal to fold.
    const settle =
      'Settle: zn-cloud resolve /root/notes Hello.md --keep local|cloud|both --local-sha 5cb97cb7c23fac0a0c8a3d1dd0cca7f34cade1e99bd39900e85410eab3a1f7f3 --cloud-revision 2'
    expect(wrapForTerminal(settle, 60)).toBe(
      'Settle:\n  zn-cloud resolve /root/notes Hello.md --keep local|cloud|both --local-sha 5cb97cb7c23fac0a0c8a3d1dd0cca7f34cade1e99bd39900e85410eab3a1f7f3 --cloud-revision 2'
    )

    // It stays on the line when there is room for it.
    expect(wrapForTerminal('Not signed in to ZenNotes Cloud on this machine at all. Run: zn-cloud login', 45)).toBe(
      'Not signed in to ZenNotes Cloud on this\nmachine at all. Run: zn-cloud login'
    )

    // A command printed on a line of its own is not touched.
    const own = '  zn-cloud link "/Users/ada/Notes and plans/Work vault" --vault "Work vault" --create'
    expect(wrapForTerminal(own, 40)).toBe(own)
    // A sentence that begins with the program's name is a sentence.
    expect(wrapForTerminal('zn-cloud 2.96.0: sync a ZenNotes Cloud vault from a command line, with no app.', 50)).toBe(
      'zn-cloud 2.96.0: sync a ZenNotes Cloud vault from\na command line, with no app.'
    )
  })

  it('never leaves the program’s name at the end of a line, nor breaks what is between backticks', () => {
    const line =
      'To get the files back, run zn-cloud unlink /root/ro, then zn-cloud link it again: that deletes nothing.'
    for (let width = 40; width <= 100; width++) {
      const wrapped = wrapForTerminal(line, width)
      expect(wrapped.replace(/\n/g, ' ')).toBe(line)
      for (const piece of wrapped.split('\n')) expect(piece.endsWith('zn-cloud')).toBe(false)
    }

    const ticks = 'This device may not sync that vault: it was given chosen vaults only, and `zn-cloud status` says which.'
    for (let width = 40; width <= 100; width++) {
      for (const piece of wrapForTerminal(ticks, width).split('\n')) {
        expect(piece.split('`').length % 2).toBe(1)
      }
    }
  })

  it('keeps a line’s indent on the lines it becomes, and each line of a message apart', () => {
    const message = [
      '1 file is waiting for a decision. Both versions are kept until you decide:',
      '  Plans/Trip.md  This folder and the Cloud vault each have a different file with this name',
      'Compare: zn-cloud conflicts /root/notes <path>'
    ].join('\n')

    const wrapped = wrapForTerminal(message, 50).split('\n')

    expect(wrapped).toEqual([
      '1 file is waiting for a decision. Both versions',
      'are kept until you decide:',
      '  Plans/Trip.md  This folder and the Cloud vault',
      '                 each have a different file with',
      '                 this name',
      'Compare: zn-cloud conflicts /root/notes <path>'
    ])

    // An indented sentence with no second column keeps its own indent.
    expect(
      wrapForTerminal('  The last run was refused: This device may not sync that vault, it was given others.', 50)
    ).toBe('  The last run was refused: This device may not\n  sync that vault, it was given others.')
  })

  it('sets the lines of an option under its description, as help prints them', () => {
    const option = '  --send-deletions  Send deletions made here while this device was read only'

    expect(wrapForTerminal(option, 60)).toBe(
      '  --send-deletions  Send deletions made here while this\n                    device was read only'
    )
    // A first column so wide that nothing would be left to write in: the line's own indent.
    const wide = `  ${'a-very-long-file-name-'.repeat(2)}.md  Changed on this machine and on another device`
    expect(wrapForTerminal(wide, 60).split('\n')[1]).toMatch(/^ {2}\S/)
  })
})
