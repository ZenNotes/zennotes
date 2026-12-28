import { EventEmitter } from 'node:events'
import type { Notification } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createNotificationGate,
  probeNotificationService,
  showClickableNotification,
  type ProbeRunner
} from './native-notification'

describe('probeNotificationService (#1160)', () => {
  it('asks the service through gdbus with a short timeout', async () => {
    const calls: Array<[string, string[]]> = []
    const run: ProbeRunner = async (file, args) => {
      calls.push([file, args])
      return 'ok'
    }
    expect(await probeNotificationService(run)).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe('gdbus')
    expect(calls[0][1]).toContain('org.freedesktop.Notifications.GetServerInformation')
    expect(calls[0][1].slice(-2)).toEqual(['--timeout', '3'])
  })

  it('reports a service that does not answer', async () => {
    expect(await probeNotificationService(async () => 'failed')).toBe(false)
  })

  it('falls back to dbus-send, and knows nothing without either tool', async () => {
    const files: string[] = []
    const viaDbusSend: ProbeRunner = async (file) => {
      files.push(file)
      return file === 'gdbus' ? 'missing' : 'ok'
    }
    expect(await probeNotificationService(viaDbusSend)).toBe(true)
    expect(files).toEqual(['gdbus', 'dbus-send'])
    expect(await probeNotificationService(async () => 'missing')).toBeNull()
  })
})

describe('createNotificationGate (#1160)', () => {
  it('never asks on macOS or Windows', async () => {
    const probe = vi.fn(async () => false)
    for (const platform of ['darwin', 'win32'] as const) {
      expect(await createNotificationGate({ platform, probe }).canShow()).toBe(true)
    }
    expect(probe).not.toHaveBeenCalled()
  })

  it('holds a Linux notification back while the service is silent, and says so once', async () => {
    let clock = 0
    const onSilent = vi.fn()
    const probe = vi.fn(async () => false)
    const gate = createNotificationGate({ platform: 'linux', probe, now: () => clock, onSilent })
    expect(await gate.canShow()).toBe(false)
    expect(await gate.canShow()).toBe(false)
    expect(probe).toHaveBeenCalledTimes(1)
    clock += 61_000
    expect(await gate.canShow()).toBe(false)
    expect(probe).toHaveBeenCalledTimes(2)
    expect(onSilent).toHaveBeenCalledTimes(1)
  })

  it('shows once the service answers, and keeps the old behavior when it cannot ask', async () => {
    expect(await createNotificationGate({ platform: 'linux', probe: async () => true }).canShow()).toBe(true)
    expect(await createNotificationGate({ platform: 'linux', probe: async () => null }).canShow()).toBe(true)
  })

  it('shares one probe between notifications that arrive together', async () => {
    let resolve!: (value: boolean) => void
    const probe = vi.fn(() => new Promise<boolean>((r) => (resolve = r)))
    const gate = createNotificationGate({ platform: 'linux', probe })
    const both = Promise.all([gate.canShow(), gate.canShow()])
    resolve(true)
    expect(await both).toEqual([true, true])
    expect(probe).toHaveBeenCalledTimes(1)
  })
})

describe('showClickableNotification', () => {
  afterEach(() => vi.restoreAllMocks())

  const shown = (onClick?: () => void) => {
    const emitter = Object.assign(new EventEmitter(), { show: vi.fn() })
    const notification = emitter as unknown as Notification
    const live = new Set<Notification>()
    showClickableNotification(notification, live, onClick)
    return { emitter, notification, live }
  }

  it('holds the notification until it is clicked, then runs the click', () => {
    const onClick = vi.fn()
    const { emitter, notification, live } = shown(onClick)
    expect(live.has(notification)).toBe(true)
    emitter.emit('click')
    expect(live.size).toBe(0)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('lets it go when it closes', () => {
    const { emitter, live } = shown()
    emitter.emit('close')
    expect(live.size).toBe(0)
  })

  it('lets it go when the system reports it as failed, and says why', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const onClick = vi.fn()
    const { emitter, live } = shown(onClick)
    emitter.emit('failed', {}, 'not allowed')
    expect(live.size).toBe(0)
    expect(onClick).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith(expect.any(String), 'not allowed')
  })
})
