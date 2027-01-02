import { describe, expect, it } from 'vitest'
import { httpsAddressFor, movedToHttps, normalizeServerAddress, sameServerAddress } from './server-address'

describe('a server address as it is typed', () => {
  it.each([
    // A public name: the token must not go out in the clear.
    ['notes.example.com', 'https://notes.example.com'],
    [' Notes.Example.com/zen// ', 'https://Notes.Example.com/zen'],
    ['laptop.tailnet.ts.net', 'https://laptop.tailnet.ts.net'],
    ['localhost.example.com', 'https://localhost.example.com'],
    ['notes.local.example.com', 'https://notes.local.example.com'],
    ['notes.example.com:443', 'https://notes.example.com:443'],
    ['notes.example.com:7878', 'https://notes.example.com:7878'],
    ['notes.example.com:8443/zen', 'https://notes.example.com:8443/zen'],
    ['203.0.113.5', 'https://203.0.113.5'],
    ['203.0.113.5:7878', 'https://203.0.113.5:7878'],
    ['172.32.0.1:7878', 'https://172.32.0.1:7878'],
    ['100.128.0.1:7878', 'https://100.128.0.1:7878'],
    ['[2001:db8::1]:7878', 'https://[2001:db8::1]:7878'],
    // At home, where the server answers plain http.
    ['localhost', 'http://localhost'],
    ['localhost:7878', 'http://localhost:7878'],
    ['127.0.0.1:7878', 'http://127.0.0.1:7878'],
    ['192.168.1.5', 'http://192.168.1.5'],
    ['192.168.1.5:7878/', 'http://192.168.1.5:7878'],
    ['[::1]:7878', 'http://[::1]:7878'],
    ['[fd00::5]', 'http://[fd00::5]'],
    ['[fe80::1]:7878', 'http://[fe80::1]:7878'],
    ['10.0.0.2:7878', 'http://10.0.0.2:7878'],
    ['172.16.4.2:7878', 'http://172.16.4.2:7878'],
    ['100.101.102.103:7878', 'http://100.101.102.103:7878'],
    ['nas:7878', 'http://nas:7878'],
    ['nas', 'http://nas'],
    ['nas.local', 'http://nas.local'],
    ['NAS.local.', 'http://NAS.local.'],
    ['nas.local:7878/zen', 'http://nas.local:7878/zen'],
    ['zen.home.arpa', 'http://zen.home.arpa'],
    ['server.lan', 'http://server.lan'],
    // Port 80 is http by name.
    ['notes.example.com:80', 'http://notes.example.com:80'],
    // A scheme that was typed is the user's choice.
    ['http://notes.example.com/', 'http://notes.example.com'],
    ['http://notes.example.com:7878', 'http://notes.example.com:7878'],
    ['HTTP://notes.example.com', 'HTTP://notes.example.com'],
    ['https://192.168.1.5:7878', 'https://192.168.1.5:7878'],
    ['https://notes.example.com', 'https://notes.example.com']
  ])('%s is %s', (typed, address) => {
    expect(normalizeServerAddress(typed)).toBe(address)
    expect(normalizeServerAddress(address)).toBe(address)
  })

  it('leaves what is no address for the caller to refuse', () => {
    for (const typed of ['', '   ', 'two words', 'http://']) {
      expect(() => new URL(normalizeServerAddress(typed)), typed).toThrow()
    }
  })

  it('takes a long run of slashes in its stride', () => {
    const long = `notes.example.com/${'/'.repeat(200_000)}x`
    const started = performance.now()
    expect(normalizeServerAddress(long)).toBe(`https://${long}`)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('moving up to https', () => {
  it('is for plain http on its own port', () => {
    expect(httpsAddressFor('http://notes.example.com')).toBe('https://notes.example.com')
    expect(httpsAddressFor('http://notes.example.com:80/zen')).toBe('https://notes.example.com/zen')
    expect(httpsAddressFor('HTTP://Notes.Example.com/Zen')).toBe('https://Notes.Example.com/Zen')
    for (const address of ['https://notes.example.com', 'http://192.168.1.5:7878', 'not a url']) {
      expect(httpsAddressFor(address), address).toBeNull()
    }
  })

  it('keeps the host and the path, wherever on that host the redirect lands', () => {
    const base = 'http://notes.example.com/zen'
    const asked = `${base}/api/capabilities`
    expect(movedToHttps(base, asked, 'https://notes.example.com/zen/api/capabilities')).toBe('https://notes.example.com/zen')
    expect(movedToHttps(base, asked, '//notes.example.com/zen/api/capabilities')).toBeNull()
    for (const location of [
      '/login',
      'https://team.cloudflareaccess.com/login',
      'https://www.notes.example.com/zen',
      'https://notes.example.com:8443/zen/api/capabilities',
      'http://notes.example.com/zen/',
      'https://'
    ]) {
      expect(movedToHttps(base, asked, location), location).toBeNull()
    }
  })
})

it('knows an address by where it leads, not by how it is written', () => {
  expect(sameServerAddress('https://Notes.Example.com:443/', 'notes.example.com')).toBe(true)
  for (const other of ['http://notes.example.com', 'https://notes.example.com:8443', 'https://notes.example.com/Zen', 'two words']) {
    expect(sameServerAddress('https://notes.example.com', other), other).toBe(false)
  }
})
