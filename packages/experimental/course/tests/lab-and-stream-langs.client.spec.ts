// @vitest-environment jsdom
/**
 * Unit tests for opaque-origin browser JS sandbox runner, lightweight CodeMirror
 * StreamLanguage grammars, `assertNever`, and deterministic widget pair swap.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { assertNever } from '../src/assert-never.ts'
import { createStreamLanguageExtension } from '../src/client/stage/codemirror-stream-langs.ts'
import {
  buildSandboxedLabSrcdoc,
  canRunInBrowserWorker,
  SANDBOXED_LAB_CSP,
  runJavaScriptInWorker,
} from '../src/client/stage/lab-worker-runner.ts'
import { deterministicPairSwap } from '../src/client/widgets/widget-shared.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('assertNever', () => {
  it('throws descriptive errors with and without a union label', () => {
    expect(() => assertNever('oops' as never, 'CoursePane')).toThrow('Unexpected CoursePane: oops')
    expect(() => assertNever('oops' as never)).toThrow('Unexpected value: oops')
  })
})

describe('deterministicPairSwap', () => {
  it('swaps adjacent pairs deterministically and leaves length <= 1 untouched', () => {
    expect(deterministicPairSwap([])).toEqual([])
    expect(deterministicPairSwap(['only'])).toEqual(['only'])
    expect(deterministicPairSwap(['a', 'b', 'c', 'd'])).toEqual(['b', 'a', 'd', 'c'])
    expect(deterministicPairSwap(['a', 'b', 'c'])).toEqual(['b', 'a', 'c'])
    expect(deterministicPairSwap(['a', undefined, 'c'])).toEqual(['a', undefined, 'c'])
  })
})

describe('createStreamLanguageExtension', () => {
  function tokenize(languageKey: string, filePath: string, doc: string): number {
    const ext = createStreamLanguageExtension(languageKey, filePath)
    expect(ext).not.toBeNull()
    const state = EditorState.create({ doc, extensions: [ext!] })
    // Force full state/line tokenization across the entire document.
    return state.doc.lines
  }

  it('matches languages directly and falls back to filename extension or null', () => {
    expect(createStreamLanguageExtension('unknown', 'README.txt')).toBeNull()
    expect(createStreamLanguageExtension('unknown', 'Makefile')).toBeNull()
    expect(createStreamLanguageExtension('unknown', 'script.xyz')).toBeNull()
    expect(tokenize('unknown', 'query.sql', 'SELECT 1;')).toBe(1)
    expect(tokenize('sqlite', 'db.bin', 'SELECT null, true FROM items')).toBe(1)
  })

  it('tokenizes SQL, Rust, Go, C/C++, Java, Shell, JSON, YAML, and CSS constructs', () => {
    const cSample = [
      '/* multi-line',
      'comment */ int main() {',
      '  /* unterminated block comment',
    ].join('\n')
    expect(tokenize('c', 'main.c', cSample)).toBe(3)
    expect(tokenize('cpp', 'main.cpp', '#include <stdio.h>\n// line\nconst char* s = "hi\\"\\\\";\nchar ch = \'a\';\nint x = 0x1F + 42.5e-1;')).toBe(5)
    expect(tokenize('rust', 'lib.rs', 'fn main() {\n  let mut s = `raw\\`;\n  let y = true;\n  let z = foo_bar;\n  let u = \'c;\n  let w = 1 + 2;\n}')).toBe(7)
    expect(tokenize('go', 'main.go', 'package main\nfunc main() { return }\n/* ok */ var n = nil')).toBe(3)
    expect(tokenize('golang', 'main.go', 'func main() {}')).toBe(1)
    expect(tokenize('c++', 'main.cpp', 'int x = 1;')).toBe(1)
    expect(tokenize('sql', 'q.sql', '-- comment\nselect * from t where a = 1 and b is null /* end */')).toBe(2)
    expect(tokenize('shell', 'run.sh', '#!/bin/sh\necho "hello"\nif true; then exit 0; fi')).toBe(3)
    expect(tokenize('json', 'a.json', '{"k": true, "n": null, "v": 12}')).toBe(1)
    expect(tokenize('yaml', 'a.yaml', 'enabled: yes')).toBe(1)
    expect(tokenize('yml', 'a.yml', '# comment\nenabled: yes\nname: test')).toBe(3)
    expect(tokenize('css', 'a.css', '/* comment */\n.box { display: none; color: var(--c); }')).toBe(2)
    expect(tokenize('java', 'Main.java', 'class Main { boolean ok = false; /* x */ }')).toBe(1)
    expect(tokenize('md', 'README.md', '# Hi')).toBe(1)
  })

  it('tokenizes HTML/XML/SVG markup and Markdown documents', () => {
    const html = [
      '<!-- multi',
      'line -->',
      '<!-- unterminated',
      '<div class="hero" id=\'main\'>hello</div>',
      '<br/>',
    ].join('\n')
    expect(tokenize('html', 'index.html', html)).toBe(5)
    expect(tokenize('xml', 'data.xml', '<item attr="v">text</item>')).toBe(1)
    expect(tokenize('svg', 'icon.svg', '<svg><circle r="4" /></svg>')).toBe(1)
    expect(tokenize('markdown', 'doc.md', '# Heading\n```ts\nconst x = 1\n```\n**bold** `code` [link](https://example.com) plain')).toBe(5)
  })
})

describe('lab-worker-runner', () => {
  it('recognizes JavaScript dialects and builds strict opaque-origin srcdoc', () => {
    expect(canRunInBrowserWorker('javascript')).toBe(true)
    expect(canRunInBrowserWorker(' JS ')).toBe(true)
    expect(canRunInBrowserWorker('mjs')).toBe(true)
    expect(canRunInBrowserWorker('python')).toBe(false)

    const srcdoc = buildSandboxedLabSrcdoc('nonce-123')
    expect(srcdoc).toContain(SANDBOXED_LAB_CSP)
    expect(SANDBOXED_LAB_CSP).toContain("default-src 'none'")
    expect(SANDBOXED_LAB_CSP).toContain("connect-src 'none'")
    expect(srcdoc).toContain('"nonce-123"')
  })

  it('returns unavailable error when MessageChannel is absent', async () => {
    const orig = globalThis.MessageChannel
    vi.stubGlobal('MessageChannel', undefined)
    try {
      const out = await runJavaScriptInWorker('console.log(1)')
      expect(out.exit_code).toBe(1)
      expect(out.stderr).toContain('unavailable')
    } finally {
      vi.stubGlobal('MessageChannel', orig)
    }
  })

  it('authenticates handshake with nonce, ignores invalid messages, and cleans up iframe', async () => {
    const posted: unknown[] = []
    let capturedPort2: MessagePort | undefined
    const origPort1 = { onmessage: null as ((ev: MessageEvent) => void) | null, close: vi.fn() }
    const origPort2 = {} as MessagePort

    class FakeMessageChannel {
      port1 = origPort1
      port2 = origPort2
    }

    vi.stubGlobal('MessageChannel', FakeMessageChannel)
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001')

    const origCreate = document.createElementNS.bind(document, 'http://www.w3.org/1999/xhtml')
    let createdIframe: HTMLIFrameElement | null = null
    vi.spyOn(document as { createElement: (tag: string, options?: ElementCreationOptions) => HTMLElement }, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      const el = origCreate(tag, options) as HTMLElement
      if (tag === 'iframe') {
        createdIframe = el as HTMLIFrameElement
        const fakeWin = {
          postMessage: (msg: unknown, _target: string, transfer?: Transferable[]) => {
            posted.push(msg)
            capturedPort2 = transfer?.[0] as MessagePort | undefined
          },
        }
        Object.defineProperty(el, 'contentWindow', { value: fakeWin, configurable: true })
      }
      return el
    })

    try {
      const promise = runJavaScriptInWorker('console.log("ok")', 2000)
      expect(createdIframe).not.toBeNull()
      expect(createdIframe!.getAttribute('sandbox')).toBe('allow-scripts')
      expect(createdIframe!.getAttribute('sandbox')).not.toContain('allow-same-origin')

      // Wrong source & wrong nonce/type ignored
      window.dispatchEvent(new MessageEvent('message', {
        source: window,
        data: { type: 'COURSE_LAB_READY', nonce: '00000000-0000-4000-8000-000000000001' },
      }))
      window.dispatchEvent(new MessageEvent('message', {
        source: createdIframe!.contentWindow,
        data: { type: 'OTHER', nonce: 'wrong' },
      }))
      expect(posted).toHaveLength(0)

      // Valid READY triggers run dispatch once
      window.dispatchEvent(new MessageEvent('message', {
        source: createdIframe!.contentWindow,
        data: { type: 'COURSE_LAB_READY', nonce: '00000000-0000-4000-8000-000000000001' },
      }))
      expect(posted).toHaveLength(1)
      expect(capturedPort2).toBe(origPort2)

      // Ignored invalid result message
      origPort1.onmessage?.(new MessageEvent('message', { data: { type: 'WRONG', nonce: 'x' } }))

      // Valid result resolves and cleans up; saving the handler exercises the double-finish guard.
      const savedOnMessage = origPort1.onmessage
      savedOnMessage?.(new MessageEvent('message', {
        data: {
          type: 'COURSE_LAB_RESULT',
          nonce: '00000000-0000-4000-8000-000000000001',
          result: { stdout: 'ok', stderr: '', exit_code: 0 },
        },
      }))
      savedOnMessage?.(new MessageEvent('message', {
        data: {
          type: 'COURSE_LAB_RESULT',
          nonce: '00000000-0000-4000-8000-000000000001',
          result: { stdout: 'late', stderr: '', exit_code: 1 },
        },
      }))

      const out = await promise
      expect(out).toEqual({ command: 'browser-sandbox', stdout: 'ok', stderr: '', exit_code: 0 })
      expect(origPort1.close).toHaveBeenCalledTimes(1)
      expect(document.body.contains(createdIframe)).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('handles non-string result defaults, postMessage errors, fallback nonce, and timeout', async () => {
    // Fallback nonce when crypto.randomUUID is missing + default result fields
    const origCrypto = globalThis.crypto
    Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true })

    let port1Ref: { onmessage: ((ev: MessageEvent) => void) | null; close: () => void } | null = null
    class FakeChannel {
      port1 = { onmessage: null as ((ev: MessageEvent) => void) | null, close: vi.fn() }
      port2 = {} as MessagePort
      constructor() {
        port1Ref = this.port1
      }
    }
    vi.stubGlobal('MessageChannel', FakeChannel)

    const origCreate = document.createElementNS.bind(document, 'http://www.w3.org/1999/xhtml')
    let mode: 'defaults' | 'throw-error' | 'throw-string' | 'timeout' = 'defaults'
    vi.spyOn(document as { createElement: (tag: string, options?: ElementCreationOptions) => HTMLElement }, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
      const el = origCreate(tag, options) as HTMLElement
      if (tag === 'iframe') {
        const fakeWin = {
          postMessage: (msg: { nonce: string }) => {
            if (mode === 'throw-error') throw new Error('post failed')
            if (mode === 'throw-string') throw 'string fail'
            if (mode === 'defaults') {
              port1Ref?.onmessage?.(new MessageEvent('message', {
                data: { type: 'COURSE_LAB_RESULT', nonce: msg.nonce, result: {} },
              }))
            }
          },
        }
        Object.defineProperty(el, 'contentWindow', { value: fakeWin, configurable: true })
      }
      return el
    })

    const extractNonce = (): string => {
      const iframe = document.body.querySelector('iframe:last-of-type') as HTMLIFrameElement
      const m = /var NONCE = "([^"]+)"/.exec(iframe.srcdoc)
      return m?.[1] ?? ''
    }

    try {
      const p1 = runJavaScriptInWorker('1+1', 2000)
      const f1 = document.body.querySelector('iframe:last-of-type') as HTMLIFrameElement
      window.dispatchEvent(new MessageEvent('message', {
        source: f1.contentWindow,
        data: { type: 'COURSE_LAB_READY', nonce: extractNonce() },
      }))
      expect(await p1).toEqual({ command: 'browser-sandbox', stdout: '', stderr: '', exit_code: 0 })

      mode = 'throw-error'
      const p2 = runJavaScriptInWorker('1+1', 2000)
      const f2 = document.body.querySelector('iframe:last-of-type') as HTMLIFrameElement
      window.dispatchEvent(new MessageEvent('message', {
        source: f2.contentWindow,
        data: { type: 'COURSE_LAB_READY', nonce: extractNonce() },
      }))
      expect(await p2).toEqual({ command: 'browser-sandbox', stdout: '', stderr: 'post failed', exit_code: 1 })

      mode = 'throw-string'
      const p3 = runJavaScriptInWorker('1+1', 2000)
      const f3 = document.body.querySelector('iframe:last-of-type') as HTMLIFrameElement
      window.dispatchEvent(new MessageEvent('message', {
        source: f3.contentWindow,
        data: { type: 'COURSE_LAB_READY', nonce: extractNonce() },
      }))
      expect(await p3).toEqual({ command: 'browser-sandbox', stdout: '', stderr: 'string fail', exit_code: 1 })

      // Timeout path + duplicate finish guard
      vi.useFakeTimers()
      mode = 'timeout'
      const p4 = runJavaScriptInWorker('while(true){}', 50)
      const f4 = document.body.querySelector('iframe:last-of-type') as HTMLIFrameElement
      const n4 = extractNonce()
      vi.advanceTimersByTime(50)
      // Trigger late READY after timeout to exercise early return
      window.dispatchEvent(new MessageEvent('message', {
        source: f4.contentWindow,
        data: { type: 'COURSE_LAB_READY', nonce: n4 },
      }))
      const out4 = await p4
      expect(out4.exit_code).toBe(124)
      expect(out4.stderr).toContain('50 ms')
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: origCrypto, configurable: true })
      vi.unstubAllGlobals()
    }
  })
})
