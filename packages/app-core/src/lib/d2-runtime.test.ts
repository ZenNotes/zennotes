import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { pageWorkerScript } from './d2-runtime'

describe('pageWorkerScript', () => {
  it('drops the export and hands the handler the port', () => {
    const source = [
      '"use strict";(() => { globalThis.Go = class {} })();',
      'var c;function bw(h,i,T){c=i;i.onmessage=(D)=>T(D.data)}',
      'bw(!1,self,(h)=>{return h});export{bw as setupMessageHandler};'
    ].join('\n')
    const script = pageWorkerScript(source)
    expect(script).not.toBeNull()
    expect(script).not.toMatch(/\bexport\b/)
    expect(script).not.toMatch(/\bself\b/)
    expect(script).toContain('bw(!1,port,(h)=>{return h});')
    expect(() => new Function('port', script!)).not.toThrow()
  })

  it('reads the handler name from the export, whatever the build calls it', () => {
    const script = pageWorkerScript('function $a(h,i){}\n$a(!1,self,null);\nexport { $a as setupMessageHandler }\n')
    expect(script).toBe('function $a(h,i){}\n$a(!1,port,null);\n')
  })

  it('refuses a script without the shape it expects', () => {
    // 0.1.x: an unminified script whose last line starts the handler.
    expect(pageWorkerScript('setupMessageHandler(false, self, initWasmBrowser);')).toBeNull()
    // The export names a handler that is never started with the worker's global.
    expect(pageWorkerScript('function bw(){}\nbw(!0,parentPort,x);export{bw as setupMessageHandler};')).toBeNull()
    // Started twice: which one is the entry is a guess, so no guess is made.
    expect(
      pageWorkerScript('bw(!1,self,a);bw(!1,self,b);export{bw as setupMessageHandler};')
    ).toBeNull()
  })

  it('turns the worker script of the installed @terrastruct/d2 into a valid function body', async () => {
    // The browser build assembles its worker from a Blob of strings as a D2
    // is constructed. Record that Blob, then refuse the Worker, so nothing
    // starts and the compiler is never decoded.
    const require = createRequire(import.meta.url)
    const browserBuild = join(dirname(require.resolve('@terrastruct/d2')), '..', 'browser', 'index.js')
    const { D2 } = (await import(/* @vite-ignore */ pathToFileURL(browserBuild).href)) as {
      D2: new () => { ready: Promise<void> }
    }
    let source: string | null = null
    const saved = { Blob: globalThis.Blob, Worker: globalThis.Worker }
    globalThis.Blob = class extends saved.Blob {
      constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
        super(parts, options)
        if (parts?.every((part) => typeof part === 'string')) source = parts.join('')
      }
    }
    globalThis.Worker = function NoWorker() {
      throw new Error('not started in tests')
    } as unknown as typeof Worker
    let ready: Promise<void>
    try {
      ready = new D2().ready
    } finally {
      globalThis.Blob = saved.Blob
      globalThis.Worker = saved.Worker
    }
    await expect(ready).rejects.toThrow()
    expect(source).not.toBeNull()
    const script = pageWorkerScript(source!)
    expect(script).not.toBeNull()
    expect(script).not.toMatch(/export\s*\{[^}]*setupMessageHandler/)
    // Parsing only: the Function is built, never called.
    expect(() => new Function('port', script!)).not.toThrow()
  })
})
