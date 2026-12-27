import { afterAll, beforeEach } from 'vitest'

class FallbackResizeObserver implements ResizeObserver {
  private readonly targets = new Set<Element>()

  constructor(private readonly callback: ResizeObserverCallback) {}

  observe(target: Element): void {
    if (this.targets.has(target)) return
    this.targets.add(target)
    const width = target instanceof HTMLElement ? target.offsetWidth : 0
    const height = target instanceof HTMLElement ? target.offsetHeight : 0
    const size = [{ inlineSize: width, blockSize: height }]
    const rect = typeof DOMRectReadOnly === 'undefined'
      ? ({ x: 0, y: 0, width, height, top: 0, left: 0, bottom: height, right: width, toJSON: () => ({}) } as DOMRectReadOnly)
      : new DOMRectReadOnly(0, 0, width, height)
    this.callback([{
      target,
      contentRect: rect,
      borderBoxSize: size,
      contentBoxSize: size,
      devicePixelContentBoxSize: size,
    }], this)
  }

  unobserve(target: Element): void {
    this.targets.delete(target)
  }

  disconnect(): void {
    this.targets.clear()
  }
}

/**
 * Ensure jsdom exposes `ResizeObserver` even when a Vitest config omits the root
 * `scripts/test-dom-environment.ts` setup file (needed by `ui-primitives` `Tooltip`).
 * Leaves any already-installed global `ResizeObserver` untouched.
 */
export function installJsdomResizeObserverFallback(): void {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  let installed = false

  beforeEach(() => {
    if (typeof document !== 'undefined' && typeof ResizeObserver === 'undefined') {
      Object.defineProperty(globalThis, 'ResizeObserver', {
        configurable: true,
        writable: true,
        value: FallbackResizeObserver,
      })
      installed = true
    }
  })

  afterAll(() => {
    if (!installed) return
    if (original === undefined) Reflect.deleteProperty(globalThis, 'ResizeObserver')
    else Object.defineProperty(globalThis, 'ResizeObserver', original)
  })
}
