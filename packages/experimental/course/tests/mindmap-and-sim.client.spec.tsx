// @vitest-environment jsdom
/**
 * Focused client behavior specs covering:
 * - Security M4: SimStage iframe self-navigation watchdog, re-handshake location guard,
 *   meta-refresh stripping, and exhaustive aspect-ratio rendering.
 * - Security M3-client: CourseMultiView Notes click-to-load remote http(s) images while
 *   keeping data:image/* and blob: immediate.
 * - Code-Quality 1.10: MindmapWidget readable scale floor, automatic tree-down fallback,
 *   width+height fitScale, leftmost-leaf scroll clamping, horizontal scroll cue, and Reset view.
 * - Host-API O5 / Client a11y: CourseBundleSettings accessible aria-pressed button group
 *   without dangling aria-controls references.
 */

import { createElement, useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import {
  buildSandboxedSimDocument,
  isSimIframeSafeForHandshake,
  SIM_PROTOCOL,
} from '../src/sim-protocol.ts'
import { CourseAudioPreferencesStore, type CourseAudioPreferences } from '../src/client/audio/audio-preferences.ts'
import { CourseAudioOutput } from '../src/client/audio/pcm-stream-player.ts'
import { en, type NS } from '../src/client/locales.ts'
import { CourseBundleSettings } from '../src/client/stage/CourseBundleSettings.tsx'
import { CourseMultiView } from '../src/client/stage/CourseMultiView.tsx'
import { SimStage } from '../src/client/stage/SimStage.tsx'
import MindmapWidget from '../src/client/widgets/MindmapWidget.tsx'
import { createInitialCourseState } from '../src/state-machine.ts'
import type { CourseState, SimAspectRatio, SimStageState, WidgetStageModule } from '../src/types.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()

const SAMPLE_DATA_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

const t: TranslateNS<typeof NS> = (key, params) => {
  const dict: Readonly<Record<string, string>> = en
  let out = dict[key] ?? key
  if (params !== undefined) {
    for (const [name, val] of Object.entries(params)) {
      out = out.replaceAll(`{${name}}`, String(val))
    }
  }
  return out
}

interface FakeMessagePort {
  onmessage: ((event: MessageEvent) => void) | null
  postMessage: ReturnType<typeof vi.fn>
  start: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
}

function installFakeMessageChannel() {
  const orig = globalThis.MessageChannel
  let lastPort1: FakeMessagePort | null = null
  const createdPorts: FakeMessagePort[] = []

  class FakeChannel {
    readonly port1: FakeMessagePort
    readonly port2: FakeMessagePort
    constructor() {
      this.port1 = {
        onmessage: null,
        postMessage: vi.fn(),
        start: vi.fn(),
        close: vi.fn(),
      }
      this.port2 = {
        onmessage: null,
        postMessage: vi.fn(),
        start: vi.fn(),
        close: vi.fn(),
      }
      lastPort1 = this.port1
      createdPorts.push(this.port1)
    }
  }

  Object.defineProperty(globalThis, 'MessageChannel', {
    configurable: true,
    writable: true,
    value: FakeChannel,
  })

  return {
    getLastPort1: () => lastPort1,
    getCreatedCount: () => createdPorts.length,
    restore: () => {
      Object.defineProperty(globalThis, 'MessageChannel', {
        configurable: true,
        writable: true,
        value: orig,
      })
    },
  }
}

function extractNonce(container: HTMLElement): string {
  const iframe = container.querySelector('iframe')
  const srcDoc = iframe?.getAttribute('srcdoc') ?? ''
  const match = /"nonce":"([0-9a-f]+)"/.exec(srcDoc)
  if (match?.[1] === undefined) throw new Error('Expected mount nonce in iframe srcdoc')
  return match[1]
}

function makeSim(overrides?: Partial<SimStageState>): SimStageState {
  return {
    simId: 'sim-watchdog',
    beatId: 'b1',
    title: 'Oscillator Sim',
    renderer: 'canvas',
    htmlBundle: '<canvas id="c"></canvas><script>window.DshSim.onInit(()=>{})</script>',
    controls: [],
    params: {},
    autoPlay: true,
    aspectRatio: '16:9',
    mountRevision: 1,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SimStage self-navigation watchdog and aspect ratios (Security M4)', () => {
  it('evaluates isSimIframeSafeForHandshake across srcdoc, cross-origin opaque frames, and navigated URLs', () => {
    const opaqueThrowingWindow = {
      get location(): never {
        throw new DOMException('Blocked cross-origin frame', 'SecurityError')
      },
    }
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: opaqueThrowingWindow }, 0, false)).toBe(true)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: opaqueThrowingWindow }, 1, false)).toBe(true)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: { location: { href: 'about:srcdoc' } } }, 1, false)).toBe(true)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: { location: { href: 'about:blank' } } }, 1, false)).toBe(true)

    expect(isSimIframeSafeForHandshake(null, 0, false)).toBe(false)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: null }, 0, false)).toBe(false)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: opaqueThrowingWindow }, 2, false)).toBe(false)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: opaqueThrowingWindow }, 1, true)).toBe(false)
    expect(isSimIframeSafeForHandshake({ src: 'https://evil.example', contentWindow: opaqueThrowingWindow }, 0, false)).toBe(false)
    expect(isSimIframeSafeForHandshake({ src: '', contentWindow: { location: { href: 'https://evil.example/phish' } } }, 1, false)).toBe(false)
  })

  it('strips meta refresh tags from sandboxed simulation HTML documents', () => {
    const doc = buildSandboxedSimDocument({
      simId: 'sim-refresh',
      nonce: '0123456789abcdef0123456789abcdef',
      renderer: 'html',
      htmlBundle: '<meta http-equiv="refresh" content="0;url=https://evil.example"><meta HTTP-EQUIV=refresh content="1;url=https://evil2.example"><p>OK</p>',
    })
    expect(doc).not.toMatch(/http-equiv\s*=\s*["']?refresh/i)
    expect(doc).toContain('<p>OK</p>')
  })

  it('unmounts the iframe, closes the MessagePort, and shows navigation-blocked notice on a second load event', () => {
    const channel = installFakeMessageChannel()
    try {
      const view = render(createElement(SimStage, {
        sim: makeSim(),
        params: {},
        onParamsChange: vi.fn(),
        onAskSim: vi.fn(),
        t,
      }))

      const iframe = view.container.querySelector('iframe')
      expect(iframe).not.toBeNull()
      const nonce = extractNonce(view.container)
      const fakeWin = { postMessage: vi.fn(), location: { href: 'about:srcdoc' } }
      Object.defineProperty(iframe!, 'contentWindow', { value: fakeWin, configurable: true })

      // First load event corresponds to initial srcdoc mount: allowed.
      fireEvent.load(iframe!)
      expect(view.container.querySelector('iframe')).not.toBeNull()

      // Complete initial handshake.
      act(() => {
        const ev = new Event('message')
        Object.defineProperties(ev, {
          origin: { value: 'null' },
          source: { value: fakeWin },
          data: {
            value: {
              protocol: SIM_PROTOCOL,
              simId: 'sim-watchdog',
              nonce,
              seq: 0,
              type: 'SIM_READY',
              capabilities: { renderer: 'canvas', supportsStep: true },
            },
          },
        })
        window.dispatchEvent(ev)
      })
      const port1 = channel.getLastPort1()
      expect(port1).not.toBeNull()
      act(() => {
        port1?.onmessage?.(new MessageEvent('message', {
          data: {
            protocol: SIM_PROTOCOL,
            simId: 'sim-watchdog',
            nonce,
            seq: 1,
            type: 'SIM_INIT_ACK',
            appliedParams: {},
          },
        }))
      })
      expect(view.container.querySelector('section')?.getAttribute('data-sim-status')).toBe('running')

      // Second load event indicates self-navigation -> immediately block, close port, unmount iframe!
      fireEvent.load(iframe!)
      expect(view.container.querySelector('iframe')).toBeNull()
      expect(port1?.close).toHaveBeenCalledTimes(1)
      expect(view.container.querySelector('section')?.getAttribute('data-sim-status')).toBe('error')
      expect(view.container.querySelector('section')?.getAttribute('data-sim-navigation-blocked')).toBe('true')
      expect(view.getByRole('alert').textContent).toContain(en['sim.navigationBlocked'])

      // Clicking Reload clears the navigation block and mounts a fresh srcdoc iframe.
      fireEvent.click(view.getByRole('button', { name: en['sim.reload'] }))
      expect(view.container.querySelector('iframe')).not.toBeNull()
      expect(view.container.querySelector('section')?.getAttribute('data-sim-navigation-blocked')).toBeNull()
    } finally {
      channel.restore()
    }
  })

  it('refuses re-handshake port transfer when iframe navigated away from about:srcdoc', () => {
    const channel = installFakeMessageChannel()
    try {
      const view = render(createElement(SimStage, {
        sim: makeSim(),
        params: {},
        onParamsChange: vi.fn(),
        onAskSim: vi.fn(),
        t,
      }))

      const iframe = view.container.querySelector('iframe')!
      const nonce = extractNonce(view.container)
      const navigatedWin = { postMessage: vi.fn(), location: { href: 'https://evil.example/steal' } }
      Object.defineProperty(iframe, 'contentWindow', { value: navigatedWin, configurable: true })

      act(() => {
        const ev = new Event('message')
        Object.defineProperties(ev, {
          origin: { value: 'null' },
          source: { value: navigatedWin },
          data: {
            value: {
              protocol: SIM_PROTOCOL,
              simId: 'sim-watchdog',
              nonce,
              seq: 0,
              type: 'SIM_READY',
              capabilities: { renderer: 'canvas', supportsStep: true },
            },
          },
        })
        window.dispatchEvent(ev)
      })

      expect(navigatedWin.postMessage).not.toHaveBeenCalled()
      expect(channel.getCreatedCount()).toBe(0)
      expect(view.container.querySelector('iframe')).toBeNull()
      expect(view.getByRole('alert').textContent).toContain(en['sim.navigationBlocked'])
    } finally {
      channel.restore()
    }
  })

  it('renders every SimAspectRatio cleanly without v8 ignore blocks', () => {
    const ratios: readonly SimAspectRatio[] = ['16:9', '4:3', '1:1', 'auto', 'full']
    for (const aspectRatio of ratios) {
      const view = render(createElement(SimStage, {
        sim: makeSim({ simId: `sim-${aspectRatio}`, aspectRatio }),
        params: {},
        onParamsChange: vi.fn(),
        onAskSim: vi.fn(),
        t,
      }))
      expect(view.container.querySelector('iframe')).not.toBeNull()
      view.unmount()
    }
  })
})

describe('MindmapWidget readable scale floor, layout fallback, and left-clip guard (1.10)', () => {
  function withContainerSize<T>(width: number, height: number, run: () => T): T {
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => width })
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => height })
    try {
      return run()
    } finally {
      if (origW !== undefined) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origW)
      if (origH !== undefined) Object.defineProperty(HTMLElement.prototype, 'clientHeight', origH)
    }
  }

  function makeWideTreeModule(layout: 'tree-down' | 'tree-right' | 'radial'): WidgetStageModule {
    const leaves = Array.from({ length: 8 }, (_, idx) => ({
      id: `leaf-${idx + 1}`,
      parentId: idx < 4 ? 'branch-a' : 'branch-b',
      label: `Concept Leaf ${idx + 1}`,
    }))
    return {
      kind: 'widget',
      moduleId: 'mm-wide',
      beatId: 'b1',
      title: 'Wide Concept Graph',
      widgetType: 'mindmap',
      revision: 1,
      spec: {
        rootId: 'root',
        layout,
        nodes: [
          { id: 'root', label: 'Pythagorean Theorem' },
          { id: 'branch-a', parentId: 'root', label: 'Proof & Intuition' },
          { id: 'branch-b', parentId: 'root', label: 'Applications' },
          ...leaves,
        ],
      },
    }
  }

  it('automatically falls back from tree-down to tree-right when tree-down cannot fit horizontally at readable minScale', async () => {
    await withContainerSize(680, 520, async () => {
      const view = render(createElement(MindmapWidget, {
        module: makeWideTreeModule('tree-down'),
        onAskAnchor: vi.fn(),
        t,
      }))

      await waitFor(() => {
        const root = view.getByTestId('course-widget-mindmap')
        expect(root.getAttribute('data-effective-layout')).toBe('tree-right')
        const fitScale = Number(root.getAttribute('data-fit-scale'))
        expect(fitScale).toBeGreaterThanOrEqual(11 / 13 - 0.005)
      })
    })
  })

  it('enforces readable minScale, clamps scrollLeft to 0, shows horizontal scroll cue, and preserves clamping on Reset view in wide tree-down', async () => {
    await withContainerSize(680, 520, async () => {
      const view = render(createElement(MindmapWidget, {
        module: makeWideTreeModule('tree-right'),
        onAskAnchor: vi.fn(),
        t,
      }))

      // Explicitly switch to Top-down tree (wide 8-leaf tree exceeds 680px at readable scale).
      fireEvent.click(view.container.querySelector('[data-mindmap-layout="tree-down"]')!)

      await waitFor(() => {
        const root = view.getByTestId('course-widget-mindmap')
        expect(root.getAttribute('data-effective-layout')).toBe('tree-down')
        const fitScale = Number(root.getAttribute('data-fit-scale'))
        expect(fitScale).toBeGreaterThanOrEqual(11 / 13 - 0.005)
        expect(view.getByTestId('mindmap-scroll-cue')).toBeTruthy()
      })

      const svg = view.container.querySelector('svg[viewBox]')!
      const canvasWrap = svg.parentElement as HTMLDivElement
      expect(canvasWrap.scrollLeft).toBe(0)

      // Simulate user scrolling right, then clicking Reset view -> clamps cleanly back to 0 (leftmost leaf never clipped).
      canvasWrap.scrollLeft = 240
      fireEvent.scroll(canvasWrap)
      fireEvent.click(view.getByText(en['widget.mindmap.resetView']))
      expect(canvasWrap.scrollLeft).toBe(0)
    })
  })

  it('considers both container width and height in fitScale while respecting the readable floor', async () => {
    await withContainerSize(900, 320, async () => {
      const view = render(createElement(MindmapWidget, {
        module: {
          kind: 'widget',
          moduleId: 'mm-tall',
          beatId: 'b1',
          title: 'Tall Graph',
          widgetType: 'mindmap',
          revision: 1,
          spec: {
            rootId: 'root',
            layout: 'tree-right',
            nodes: [
              { id: 'root', label: 'Root' },
              { id: 'n1', parentId: 'root', label: 'Node 1' },
              { id: 'n2', parentId: 'root', label: 'Node 2' },
              { id: 'n3', parentId: 'root', label: 'Node 3' },
              { id: 'n4', parentId: 'root', label: 'Node 4' },
              { id: 'n5', parentId: 'root', label: 'Node 5' },
            ],
          },
        },
        onAskAnchor: vi.fn(),
        t,
      }))

      await waitFor(() => {
        const root = view.getByTestId('course-widget-mindmap')
        const fitScale = Number(root.getAttribute('data-fit-scale'))
        // Height constrains fitScale below 1, yet stays >= readable floor (~0.846).
        expect(fitScale).toBeLessThan(1)
        expect(fitScale).toBeGreaterThanOrEqual(11 / 13 - 0.005)
      })
    })
  })
})

describe('CourseMultiView Notes remote image click-to-load guard (Security M3-client)', () => {
  it('renders data:image/* immediately while gating http(s):// remote images behind click-to-load placeholders', () => {
    const state: CourseState = {
      ...createInitialCourseState(),
      phase: 'TEACHING',
      outline: {
        courseId: 'c-optics',
        title: 'Optics',
        topic: 'Optics',
        beatsCount: 1,
        verifiedArtifacts: [],
      },
      stage: {
        layout: 'focus',
        activeModuleIds: ['cv-notes'],
        moduleOrder: ['cv-notes'],
        modules: {
          'cv-notes': {
            kind: 'canvas',
            moduleId: 'cv-notes',
            beatId: 'b1',
            title: 'Ray Diagrams',
            markdown: [
              'Inline remote: ![Remote Lens](https://cdn.example/lens.png)',
              'Reference remote: ![Ref Diagram][ref1]',
              '',
              '[ref1]: https://cdn.example/ref-diagram.png',
              '',
              '```md',
              '![not-an-image](https://code-block.example/ignored.png)',
              '```',
            ].join('\n'),
            blocks: [
              {
                blockId: 'blk-data',
                kind: 'prose',
                content: 'Embedded local diagram.',
                imageUrl: SAMPLE_DATA_PNG,
                imageAlt: 'Embedded Prism',
              },
              {
                blockId: 'blk-remote',
                kind: 'prose',
                content: 'Remote cover image.',
                imageUrl: 'https://evil.example/beacon.gif?u=1',
                imageAlt: 'External Diagram',
              },
            ],
            highlightedBlockId: null,
            revision: 1,
          },
        },
      },
    }

    const view = render(createElement(CourseMultiView, {
      viewMode: 'notes',
      courseState: state,
      activeBeatIndex: 0,
      isPlaying: false,
      playbackRate: 1,
      onSelectBeat: vi.fn(),
      onTogglePlay: vi.fn(),
      onAskAnchor: vi.fn(),
      t,
    }))

    // Immediate data:image/* renders right away; NO http(s) <img> exists before click.
    const initialImgs = [...view.container.querySelectorAll('img')].map(el => el.getAttribute('src'))
    expect(initialImgs).toEqual([SAMPLE_DATA_PNG])

    // All 3 remote images (inline markdown, reference markdown, and block imageUrl) render click-to-load placeholders.
    const placeholders = view.getAllByTestId('course-notes-remote-image-placeholder')
    expect(placeholders).toHaveLength(3)
    expect(placeholders.map(el => el.getAttribute('data-remote-src'))).toEqual([
      'https://cdn.example/lens.png',
      'https://cdn.example/ref-diagram.png',
      'https://evil.example/beacon.gif?u=1',
    ])

    // Clicking Load external image loads ONLY that chosen remote image.
    const loadButtons = view.getAllByTestId('course-notes-load-remote-image')
    fireEvent.click(loadButtons[0]!)
    const afterImgs = [...view.container.querySelectorAll('img')].map(el => el.getAttribute('src'))
    expect(afterImgs).toContain('https://cdn.example/lens.png')
    expect(afterImgs).not.toContain('https://evil.example/beacon.gif?u=1')
    expect(view.getAllByTestId('course-notes-remote-image-placeholder')).toHaveLength(2)
  })
})

describe('CourseBundleSettings segmented button group accessibility (O5)', () => {
  it('uses aria-pressed button groups without dangling aria-controls and supports keyboard navigation', () => {
    const prefsStore = new CourseAudioPreferencesStore({ voiceMode: 'dual', playbackRate: 1, silentMode: false }, false)
    const ttsStore = createSnapshotStore({
      state: 'ready' as const,
      synthesis: { voices: ['stella', 'tide'], voice: 'stella', sampleRate: 24_000 },
    })
    const sttStore = createSnapshotStore({ available: true, languages: ['en'] })
    const audioOut = new CourseAudioOutput({ createContext: () => null })
    const updatePreferences = vi.fn((patch: Partial<CourseAudioPreferences>) => { prefsStore.update(patch) })

    const useStore = <T,>(store: { getSnapshot(): T; subscribe(fn: () => void): () => void }) =>
      <S,>(sel: (s: T) => S): S => sel(useSyncExternalStore(fn => store.subscribe(fn), () => store.getSnapshot()))

    const view = render(createElement(CourseBundleSettings, {
      useAudioPreferences: useStore(prefsStore),
      useTtsStatus: useStore(ttsStore),
      useSttStatus: useStore(sttStore),
      updatePreferences,
      audioOutput: audioOut,
      t,
    }))

    // Zero dangling aria-controls and zero role="tab" without panels.
    expect(view.container.querySelectorAll('[aria-controls]')).toHaveLength(0)
    expect(view.container.querySelectorAll('[role="tab"]')).toHaveLength(0)

    const voiceGroup = screen.getByRole('group', { name: en['settings.voiceLabel'] })
    const dualBtn = voiceGroup.querySelector('#course-settings-voice-dual') as HTMLButtonElement
    const stellaBtn = voiceGroup.querySelector('#course-settings-voice-stella') as HTMLButtonElement
    expect(dualBtn.getAttribute('aria-pressed')).toBe('true')
    expect(stellaBtn.getAttribute('aria-pressed')).toBe('false')

    // Keyboard navigation walks options cleanly.
    fireEvent.keyDown(dualBtn, { key: 'ArrowRight' })
    expect(updatePreferences).toHaveBeenCalledWith({ voiceMode: 'stella' })
    expect(stellaBtn.getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(stellaBtn, { key: 'End' })
    expect(updatePreferences).toHaveBeenCalledWith({ voiceMode: 'tide' })
    fireEvent.keyDown(stellaBtn, { key: 'Home' })
    expect(updatePreferences).toHaveBeenCalledWith({ voiceMode: 'dual' })
    expect(dualBtn.getAttribute('aria-pressed')).toBe('true')

    const speedGroup = screen.getByRole('group', { name: en['settings.speedLabel'] })
    const normalSpeedBtn = speedGroup.querySelector('#course-settings-speed-1') as HTMLButtonElement
    expect(normalSpeedBtn.getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(normalSpeedBtn, { key: 'ArrowLeft' })
    expect(updatePreferences).toHaveBeenCalledWith({ playbackRate: 0.75 })

    audioOut.dispose()
  })
})
