// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionProviderComponent } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { CourseAudioPreferencesStore } from '../src/client/audio/audio-preferences.ts'
import { CourseAudioOutput } from '../src/client/audio/pcm-stream-player.ts'
import type { TtsPlaybackEngine } from '../src/client/audio/tts-backends.ts'
import type { MockCourseScript } from '../src/client/beat-player.ts'
import { en, type NS } from '../src/client/locales.ts'
import type { CourseStageRemoteActions } from '../src/client/qa-live-session.ts'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { CourseStageTab, type CourseStageTabProps } from '../src/client/stage/CourseStageTab.tsx'
import { DynamicStageSurface } from '../src/client/stage/DynamicStageSurface.tsx'
import { SimStage } from '../src/client/stage/SimStage.tsx'
import { SIM_PROTOCOL } from '../src/sim-protocol.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { TtsBackend } from '../src/tts-types.ts'
import type {
  CourseCoStudyStatus,
  CourseState,
  CourseSttStatus,
  CourseTtsStatus,
  SimStageState,
  StageModule,
  StageSceneState,
} from '../src/types.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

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

const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

interface FakePort {
  onmessage: ((ev: MessageEvent) => void) | null
  start: () => void
  close: () => void
  postMessage: (data: unknown) => void
}

function installFakeMessageChannel(): {
  readonly postedToPort1: unknown[]
  readonly getLastPort1: () => FakePort | null
  readonly restore: () => void
} {
  const postedToPort1: unknown[] = []
  let lastPort1: FakePort | null = null
  const origChannel = globalThis.MessageChannel

  class FakeMessageChannel {
    port1: FakePort
    port2: FakePort
    constructor() {
      const p1: FakePort = {
        onmessage: null,
        start: () => {},
        close: () => {},
        postMessage(data) {
          postedToPort1.push(data)
        },
      }
      const p2: FakePort = {
        onmessage: null,
        start: () => {},
        close: () => {},
        postMessage(data) {
          p1.onmessage?.(new MessageEvent('message', { data }))
        },
      }
      this.port1 = p1
      this.port2 = p2
      lastPort1 = p1
    }
  }

  Object.assign(globalThis, { MessageChannel: FakeMessageChannel })
  return {
    postedToPort1,
    getLastPort1: () => lastPort1,
    restore: () => {
      Object.assign(globalThis, { MessageChannel: origChannel })
    },
  }
}

function extractNonce(container: HTMLElement): string {
  const iframe = container.querySelector('iframe')
  const srcDoc = iframe?.getAttribute('srcdoc') ?? ''
  return /"nonce":"([0-9a-f]+)"/.exec(srcDoc)?.[1] ?? ''
}

function handshakeSimIframe(
  container: HTMLElement,
  simId: string,
  channel: ReturnType<typeof installFakeMessageChannel>,
  controlsParams: Readonly<Record<string, unknown>> = {},
): { readonly nonce: string; readonly fakeWin: { postMessage: ReturnType<typeof vi.fn> } } {
  const iframe = container.querySelector('iframe')
  if (iframe === null) throw new Error('Expected SimStage iframe')
  const nonce = extractNonce(container)
  const fakeWin = { postMessage: vi.fn() }
  Object.defineProperty(iframe, 'contentWindow', { value: fakeWin, configurable: true })

  act(() => {
    const readyEv = new Event('message')
    Object.defineProperties(readyEv, {
      origin: { value: 'null' },
      source: { value: fakeWin },
      data: {
        value: {
          protocol: SIM_PROTOCOL,
          simId,
          nonce,
          seq: 0,
          type: 'SIM_READY',
          capabilities: { renderer: 'canvas', supportsStep: true },
        },
      },
    })
    window.dispatchEvent(readyEv)
  })
  act(() => {
    channel.getLastPort1()?.onmessage?.(new MessageEvent('message', {
      data: {
        protocol: SIM_PROTOCOL,
        simId,
        nonce,
        seq: 1,
        type: 'SIM_INIT_ACK',
        appliedParams: controlsParams,
      },
    }))
  })
  return { nonce, fakeWin }
}

function buildFullMultiBeatState(): CourseState {
  let state = createInitialCourseState()
  state = transitionCourseState(state, {
    type: 'START_PLANNING',
    topic: 'Harmonic Analysis',
    outlineGoal: 'Master Fourier intuition',
    targetLevel: 'intermediate',
  }).state
  state = transitionCourseState(state, {
    type: 'COMMIT_OUTLINE',
    courseId: 'c-heavy',
    title: 'Harmonic Analysis',
    beatsCount: 2,
  }).state
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'math_append_step',
    payload: { beatId: 'b1', stepId: 'm1', latex: 'f(x)=\\sin x', label: 'Base sine' },
  }).state
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'code_apply_patch',
    payload: { beatId: 'b1', filePath: 'wave.py', language: 'python', mode: 'replace', fullContent: 'def f(x): return x' },
  }).state
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'stage_mount_sim',
    payload: {
      beatId: 'b1',
      simId: 'sim-wave',
      title: 'Wave Sim',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
      controls: [{ kind: 'slider', name: 'freq', label: 'Freq', min: 1, max: 10, step: 1, default_value: 2 }],
    },
  }).state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'b1',
    spokenScript: 'Beat one introduces the sine wave.',
    pauseAfterMs: 0,
  }).state
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'math_append_step',
    payload: { beatId: 'b2', stepId: 'm2', latex: 'f(x)=\\sin(2x)', label: 'Double frequency' },
  }).state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'b2',
    spokenScript: 'Beat two doubles the frequency.',
    pauseAfterMs: 0,
  }).state
  return state
}

function buildMinimalSessionRef(id: SessionId): SessionReference {
  const emptyEvents = createSnapshotStore<{ readonly entries: readonly never[] }>({ entries: [] })
  const binding = { eventSource: emptyEvents } as never as SessionReference['binding']
  return {
    sessionId: id,
    binding,
    ready: Promise.resolve(binding),
    release: vi.fn(),
    [Symbol.dispose]: vi.fn(),
  }
}

function makeCourseStageTabProps(options: {
  readonly projection: CourseState | null
  readonly actions?: CourseStageRemoteActions
  readonly useTabInfo?: CourseStageTabProps['useTabInfo']
  readonly audioOutput?: CourseAudioOutput
  readonly audioPreferences?: CourseAudioPreferencesStore
  readonly ttsStatus?: ReturnType<typeof createSnapshotStore<CourseTtsStatus>>
  readonly sttStatus?: ReturnType<typeof createSnapshotStore<CourseSttStatus>>
  readonly accountSignInAvailable?: ReturnType<typeof createSnapshotStore<boolean>>
  readonly openAccountSignIn?: () => void
  readonly onStageVisibilityChange?: (visible: boolean) => void
  readonly openDocumentResource?: (uri: string, page?: number) => void
  readonly openWebInBrowser?: (url: string) => void
  readonly openTerminal?: () => void
  readonly retainQaSession?: (qaId: SessionId, signal: AbortSignal) => Promise<SessionReference>
}): CourseStageTabProps {
  const SessionProvider: SessionProviderComponent = ({ children }) => createElement('div', null, children)
  const useProjection: CourseStageTabProps['useProjection'] = () => options.projection as never
  const useTheme = (selector: (s: { readonly active: { readonly colorScheme: 'light'; readonly id: string; readonly tokens: Record<string, string> } }) => unknown) =>
    selector({ active: { colorScheme: 'light', id: 'light', tokens: {} } })
  return {
    useProjection,
    useTheme,
    ...(options.useTabInfo === undefined ? {} : { useTabInfo: options.useTabInfo }),
    SessionProvider,
    renderSlot: () => createElement('div', { 'data-testid': 'qa-slot-mock' }),
    ...(options.actions === undefined ? {} : { courseActions: options.actions }),
    ...(options.retainQaSession === undefined ? {} : { retainQaSession: options.retainQaSession }),
    ...(options.audioOutput === undefined ? {} : { audioOutput: options.audioOutput }),
    ...(options.audioPreferences === undefined ? {} : { audioPreferences: options.audioPreferences }),
    ...(options.ttsStatus === undefined ? {} : { ttsStatus: options.ttsStatus }),
    ...(options.sttStatus === undefined ? {} : { sttStatus: options.sttStatus }),
    ...(options.accountSignInAvailable === undefined ? {} : { accountSignInAvailable: options.accountSignInAvailable }),
    ...(options.openAccountSignIn === undefined ? {} : { openAccountSignIn: options.openAccountSignIn }),
    ...(options.onStageVisibilityChange === undefined ? {} : { onStageVisibilityChange: options.onStageVisibilityChange }),
    ...(options.openDocumentResource === undefined ? {} : { openDocumentResource: options.openDocumentResource }),
    ...(options.openWebInBrowser === undefined ? {} : { openWebInBrowser: options.openWebInBrowser }),
    ...(options.openTerminal === undefined ? {} : { openTerminal: options.openTerminal }),
    t,
  } as never as CourseStageTabProps
}

describe('SimStage uncovered branch coverage', () => {
  it('covers full aspect, degenerate ranges, invalid xy_pad values, mismatched param types, reference upload, error storm, and getComputedStyle fallback', () => {
    const channel = installFakeMessageChannel()
    const origCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const origRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    const origGetComputedStyle = Object.getOwnPropertyDescriptor(window, 'getComputedStyle')
    const origLang = document.documentElement.lang
    const origNavLang = Object.getOwnPropertyDescriptor(globalThis.navigator, 'language')

    const createObjectURL = vi.fn(() => 'blob:sim-ref-1')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true })

    try {
      const onParamsChange = vi.fn()
      const onAskSim = vi.fn()
      const sim: SimStageState = {
        simId: 'sim-edge',
        beatId: 'b1',
        title: 'Edge Sim',
        renderer: 'canvas',
        htmlBundle: '<canvas></canvas>',
        aspectRatio: 'full',
        autoPlay: false,
        mountRevision: 1,
        referenceImages: [{ id: 'base-ref', label: 'Base', dataUrl: SAMPLE_PNG }],
        controls: [
          { kind: 'slider', name: 'flatSlider', label: 'Flat Slider', min: 5, max: 5, step: 1, default_value: 5 },
          { kind: 'toggle', name: 'flag', label: 'Flag', default_value: false },
          { kind: 'select', name: 'choice', label: 'Choice', options: ['a', 'b'], default_value: 'a' },
          { kind: 'button', name: 'btn', label: 'Pulse', default_value: 0 },
          {
            kind: 'preset',
            name: 'pre',
            label: 'Preset',
            presets: [{ id: 'p1', label: 'Preset One', values: { flatSlider: 5 } }],
            default_value: 'p1',
          },
          { kind: 'xy_pad', name: 'xyDefault', label: 'XY Default', min_x: 0, max_x: 10, min_y: 0, max_y: 10, default_value: '2,3' },
          { kind: 'xy_pad', name: 'xyZero', label: 'XY Zero', min_x: 4, max_x: 4, min_y: 6, max_y: 6, default_value: 'bad-default' },
          { kind: 'text', name: 'txt', label: 'Txt', default_value: 'hi' },
          { kind: 'color', name: 'col', label: 'Col', default_value: '#112233' },
        ],
        params: {},
      }

      // 1. Missing params fall back to defaults; also pass mismatched runtime types
      const view = render(createElement(SimStage, {
        sim,
        params: {},
        allowReferenceUpload: true,
        onParamsChange,
        onAskSim,
        t,
      }))

      // Test mismatched runtime param types so every control type guard fallback runs
      view.rerender(createElement(SimStage, {
        sim,
        params: {
          flatSlider: 'bad',
          flag: 'bad',
          choice: 123,
          btn: 'bad',
          pre: 123,
          xyDefault: 123,
          xyZero: 'not-a-coord',
          txt: 123,
          col: 123,
        },
        allowReferenceUpload: true,
        onParamsChange,
        onAskSim,
        t,
      }))

      // Exercise XY pad pointer guards (pointermove buttons=0, zero rect, valid rect, drag) and keyboard arrows
      const xyPad = view.getByRole('slider', { name: 'XY Default' })
      fireEvent.pointerMove(xyPad, { buttons: 0, clientX: 10, clientY: 10 })
      const origRectDesc = Object.getOwnPropertyDescriptor(xyPad, 'getBoundingClientRect')
      Object.defineProperty(xyPad, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) }),
      })
      fireEvent.pointerDown(xyPad, { buttons: 1, clientX: 10, clientY: 10 })
      Object.defineProperty(xyPad, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }),
      })
      fireEvent.pointerDown(xyPad, { buttons: 1, clientX: 50, clientY: 25 })
      fireEvent.pointerMove(xyPad, { buttons: 1, clientX: 80, clientY: 20 })
      if (origRectDesc === undefined) Reflect.deleteProperty(xyPad, 'getBoundingClientRect')
      else Object.defineProperty(xyPad, 'getBoundingClientRect', origRectDesc)
      fireEvent.keyDown(xyPad, { key: 'ArrowLeft' })
      fireEvent.keyDown(xyPad, { key: 'ArrowUp' })
      fireEvent.keyDown(xyPad, { key: 'ArrowDown' })
      fireEvent.keyDown(xyPad, { key: 'Enter' })
      expect(onParamsChange).toHaveBeenCalledWith({ xyDefault: '5,7.5' })

      // Reference image upload: click picker, empty files, non-image file, then valid image file
      fireEvent.click(view.getByTestId('sim-upload-reference'))
      const fileInput = view.container.querySelector('input[type="file"]') as HTMLInputElement
      fireEvent.change(fileInput, { target: { files: [] } })
      fireEvent.change(fileInput, { target: { files: [new File(['hello'], 'note.txt', { type: 'text/plain' })] } })
      fireEvent.change(fileInput, { target: { files: [new File(['png'], 'ref.png', { type: 'image/png' })] } })
      expect(createObjectURL).toHaveBeenCalledTimes(1)

      // Handshake with empty lang + missing getComputedStyle to hit locale & computedStyle fallbacks
      document.documentElement.lang = ''
      Object.defineProperty(globalThis.navigator, 'language', { value: '', configurable: true })
      Object.defineProperty(window, 'getComputedStyle', { value: undefined, configurable: true, writable: true })

      const { nonce, fakeWin } = handshakeSimIframe(view.container, 'sim-edge', channel)
      const initMsg = fakeWin.postMessage.mock.calls[0]?.[0] as {
        locale?: string
        referenceImages?: readonly { id: string }[]
      }
      expect(initMsg.locale).toBe('en-US')
      expect(initMsg.referenceImages?.map(r => r.id)).toEqual(['base-ref', 'upload-1'])

      // Click preset button AFTER handshake so handleApplyPreset posts PARAM_SET over the live MessagePort
      fireEvent.click(view.getByText('Preset One'))
      expect(channel.postedToPort1.some(m => (m as { type?: string }).type === 'PARAM_SET')).toBe(true)

      // Trigger >10 non-fatal SIM_ERRORs within 1 second -> trips error status & pauses
      act(() => {
        for (let i = 0; i < 11; i += 1) {
          channel.getLastPort1()?.onmessage?.(new MessageEvent('message', {
            data: {
              protocol: SIM_PROTOCOL,
              simId: 'sim-edge',
              nonce,
              seq: 10 + i,
              type: 'SIM_ERROR',
              phase: 'runtime',
              message: `warn-${i}`,
              fatal: false,
            },
          }))
        }
      })
      expect(view.container.querySelector('section')?.getAttribute('data-sim-status')).toBe('error')

      // Unmount revokes uploaded blob URL
      view.unmount()
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:sim-ref-1')
    } finally {
      document.documentElement.lang = origLang
      if (origNavLang !== undefined) Object.defineProperty(globalThis.navigator, 'language', origNavLang)
      if (origGetComputedStyle !== undefined) Object.defineProperty(window, 'getComputedStyle', origGetComputedStyle)
      if (origCreateObjectUrl !== undefined) Object.defineProperty(URL, 'createObjectURL', origCreateObjectUrl)
      if (origRevokeObjectUrl !== undefined) Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectUrl)
      channel.restore()
    }
  })

  it('guards SIM_READY when iframe contentWindow is null', () => {
    const channel = installFakeMessageChannel()
    try {
      const sim: SimStageState = {
        simId: 'sim-null-win',
        beatId: 'b1',
        title: 'Null Win',
        renderer: 'canvas',
        htmlBundle: '<canvas></canvas>',
        controls: [],
        params: {},
        autoPlay: true,
        aspectRatio: '16:9',
        mountRevision: 1,
      }
      const view = render(createElement(SimStage, {
        sim,
        params: {},
        onParamsChange: vi.fn(),
        onAskSim: vi.fn(),
        t,
      }))
      const iframe = view.container.querySelector('iframe')!
      const nonce = extractNonce(view.container)
      Object.defineProperty(iframe, 'contentWindow', { value: null, configurable: true })
      act(() => {
        const ev = new Event('message')
        Object.defineProperties(ev, {
          origin: { value: 'null' },
          source: { value: null },
          data: {
            value: {
              protocol: SIM_PROTOCOL,
              simId: 'sim-null-win',
              nonce,
              seq: 0,
              type: 'SIM_READY',
              capabilities: { renderer: 'canvas', supportsStep: false },
            },
          },
        })
        window.dispatchEvent(ev)
      })
      expect(channel.getLastPort1()).toBeNull()
      view.unmount()
    } finally {
      channel.restore()
    }
  })
})

describe('DynamicStageSurface full layout & module coverage', () => {
  it('covers all 5 module kinds, focus tab switching, LabModuleView file/run/submit/ask, StudioModuleView overrides/ask, canvas/source fallbacks, and all layouts', async () => {
    const channel = installFakeMessageChannel()
    const posSpy = vi.spyOn(EditorView.prototype, 'posAtCoords').mockReturnValue(1)
    try {
      const onSelectModule = vi.fn()
      const onAskAnchor = vi.fn()
      const onRunLabCode = vi.fn(async () => ({ stdout: 'lab-ok', stderr: '', exit_code: 0 }))
      const onSubmitLabWork = vi.fn()
      const onOpenDocument = vi.fn()
      const onOpenTerminal = vi.fn()

      const makeScene = (overrides?: Partial<StageSceneState>): Omit<StageSceneState, 'modules'> & { modules: Record<string, StageModule> } => ({
        layout: 'focus',
        activeModuleIds: ['mod-canvas'],
        moduleOrder: ['mod-canvas', 'missing-mod-id', 'mod-lab', 'mod-studio', 'mod-source', 'mod-widget'],
        modules: {
          'mod-canvas': {
            kind: 'canvas',
            moduleId: 'mod-canvas',
            beatId: 'b1',
            title: 'Canvas Mod',
            highlightedBlockId: null,
            revision: 1,
            blocks: [
              {
                blockId: 'blk-plain',
                kind: 'prose',
                content: 'Plain note content',
                annotations: [{ term: 'alpha', note: 'First Greek letter' }],
              },
              {
                blockId: 'blk-titled',
                kind: 'prose',
                title: 'Block Title',
                content: 'Titled note content',
                annotations: [{ term: 'beta', reading: 'bēta', note: 'Second Greek letter' }],
              },
            ],
          },
          'mod-lab': {
            kind: 'lab',
            moduleId: 'mod-lab',
            beatId: 'b1',
            title: 'Lab Mod',
            mode: 'editable',
            runnable: true,
            activeFilePath: 'a.py',
            revision: 1,
            files: {
              'a.py': {
                filePath: 'a.py',
                language: 'python',
                content: 'print(1)',
                revision: 1,
                highlightLines: [],
                lastAnnotations: [],
                runOutput: null,
                mode: 'editable',
                runnable: true,
              },
              'b.py': {
                filePath: 'b.py',
                language: 'python',
                content: 'print(2)',
                revision: 1,
                highlightLines: [],
                lastAnnotations: [],
                runOutput: null,
                mode: 'editable',
                runnable: true,
              },
            },
          },
          'mod-studio': {
            kind: 'studio',
            moduleId: 'mod-studio',
            beatId: 'b1',
            title: 'Studio Mod',
            revision: 1,
            sim: {
              simId: 'studio-sim-1',
              beatId: 'b1',
              title: 'Studio Sim',
              renderer: 'canvas',
              htmlBundle: '<canvas></canvas>',
              autoPlay: true,
              aspectRatio: '16:9',
              mountRevision: 1,
              controls: [{ kind: 'slider', name: 'k', label: 'Gain', min: 0, max: 10, step: 1, default_value: 2 }],
              params: { k: 2 },
            },
          },
          'mod-source': {
            kind: 'source',
            moduleId: 'mod-source',
            beatId: 'b1',
            title: 'Source Mod',
            sourceKind: 'document',
            uri: 'doc.pdf',
            caption: 'Fallback caption',
            revision: 1,
          },
          'mod-widget': {
            kind: 'widget',
            moduleId: 'mod-widget',
            beatId: 'b1',
            title: 'Widget Mod',
            widgetType: 'roleplay_stage',
            revision: 1,
            spec: {
              sceneTitle: 'Cafe',
              setting: 'Order coffee',
              backdropStyle: 'cafe',
              learnerRole: { name: 'Me', role: 'Guest' },
              partnerRole: { name: 'Pat', role: 'Host' },
              turns: [],
              objectives: [],
              suggestedReplies: [],
            },
          },
        },
        ...overrides,
      })

      const view = render(createElement(DynamicStageSurface, {
        scene: makeScene(),
        containerNarrow: false,
        onSelectModule,
        onAskAnchor,
        onRunLabCode,
        onSubmitLabWork,
        onOpenDocument,
        onOpenTerminal,
        t,
      }))

      // Focus tabs render icons for all 5 kinds; clicking fires onSelectModule
      fireEvent.click(view.container.querySelector('[data-module-tab="mod-lab"]')!)
      expect(onSelectModule).toHaveBeenCalledWith('mod-lab')

      // Canvas ask whole module (block === null), block without title, block with title, term without reading, term with reading
      fireEvent.click(view.getByTestId('canvas-ask-module'))
      fireEvent.click(view.getByTestId('canvas-ask-block-blk-plain'))
      fireEvent.click(view.getByTestId('canvas-ask-block-blk-titled'))
      fireEvent.click(view.getByTestId('canvas-term-alpha'))
      fireEvent.click(view.container.querySelector('[data-block-id="blk-plain"] [data-testid="canvas-ask-term"]')!)
      fireEvent.click(view.getByTestId('canvas-term-beta'))
      fireEvent.click(view.container.querySelector('[data-block-id="blk-titled"] [data-testid="canvas-ask-term"]')!)
      expect(onAskAnchor).toHaveBeenCalledWith(
        expect.objectContaining({ moduleId: 'mod-canvas', moduleKind: 'canvas', excerpt: 'Canvas Mod' }),
        'Canvas Mod',
      )
      expect(onAskAnchor).toHaveBeenCalledWith(
        expect.objectContaining({ moduleId: 'mod-canvas', refId: 'blk-plain', excerpt: 'Plain note content' }),
        'Canvas Mod',
      )
      expect(onAskAnchor).toHaveBeenCalledWith(
        expect.objectContaining({ moduleId: 'mod-canvas', refId: 'blk-titled', excerpt: 'Titled note content' }),
        'Canvas Mod · Block Title',
      )
      expect(onAskAnchor).toHaveBeenCalledWith(
        expect.objectContaining({ excerpt: 'alpha: First Greek letter' }),
        'Canvas Mod · alpha',
      )
      expect(onAskAnchor).toHaveBeenCalledWith(
        expect.objectContaining({ excerpt: 'beta (bēta): Second Greek letter' }),
        'Canvas Mod · beta',
      )

      // Source ask with no page + caption fallback, then with page + no caption/excerpt (uri fallback)
      fireEvent.click(view.getByTestId('course-source-ask'))
      expect(onAskAnchor).toHaveBeenLastCalledWith(
        expect.objectContaining({ moduleId: 'mod-source', moduleKind: 'source', excerpt: 'Fallback caption' }),
        'Source Mod',
      )
      const sceneSourcePage = makeScene()
      sceneSourcePage.modules['mod-source'] = {
        kind: 'source',
        moduleId: 'mod-source',
        beatId: 'b1',
        title: 'Source Mod',
        sourceKind: 'document',
        uri: 'fallback-uri.pdf',
        page: 3,
        revision: 2,
      }
      view.rerender(createElement(DynamicStageSurface, {
        scene: sceneSourcePage,
        containerNarrow: false,
        activeModuleOverride: 'mod-source',
        onSelectModule,
        onAskAnchor,
        onRunLabCode,
        onSubmitLabWork,
        onOpenDocument,
        onOpenTerminal,
        t,
      }))
      fireEvent.click(view.getByTestId('course-source-ask'))
      expect(onAskAnchor).toHaveBeenLastCalledWith(
        expect.objectContaining({ excerpt: 'fallback-uri.pdf' }),
        'Source Mod · p.3',
      )

      // LabModuleView: switch file, Run, Submit, ask line, and handle removed selected file
      view.rerender(createElement(DynamicStageSurface, {
        scene: makeScene(),
        containerNarrow: false,
        activeModuleOverride: 'mod-lab',
        onSelectModule,
        onAskAnchor,
        onRunLabCode,
        onSubmitLabWork,
        onOpenDocument,
        onOpenTerminal,
        t,
      }))
      await waitFor(() => {
        expect(view.container.querySelector('.cm-content')).toBeTruthy()
      }, { timeout: 10_000 })
      fireEvent.click(view.getByRole('tab', { name: /b\.py/ }))
      fireEvent.click(view.getByTestId('course-lab-run'))
      await waitFor(() => {
        expect(onRunLabCode).toHaveBeenCalledWith(expect.objectContaining({ moduleId: 'mod-lab', filePath: 'b.py' }))
      })
      fireEvent.click(view.getByTestId('course-lab-submit'))
      expect(onSubmitLabWork).toHaveBeenCalledWith(expect.objectContaining({ moduleId: 'mod-lab', filePath: 'b.py' }))
      fireEvent.click(view.container.querySelector('.cm-content')!, { clientX: 5, clientY: 5 })
      fireEvent.click(view.getByText(t('code.askLine', { line: '1' })))
      expect(onAskAnchor).toHaveBeenLastCalledWith(
        expect.objectContaining({ pane: 'code', moduleId: 'mod-lab', moduleKind: 'lab', refId: 'b.py', lines: [1] }),
        'b.py:L1 · print(2)',
      )
      // Remove b.py so selectedFile falls back to activeFilePath; also omit onRunLabCode/onSubmitLabWork
      const labReduced = makeScene()
      const labMod = labReduced.modules['mod-lab']
      if (labMod?.kind === 'lab') {
        labReduced.modules['mod-lab'] = {
          ...labMod,
          files: { 'a.py': labMod.files['a.py']! },
        }
      }
      view.rerender(createElement(DynamicStageSurface, {
        scene: labReduced,
        containerNarrow: false,
        activeModuleOverride: 'mod-lab',
        onSelectModule,
        onAskAnchor,
        t,
      }))

      // StudioModuleView: override params twice (prev === null, prev.key === mountKey), bump mountRevision, override again, ask sim
      view.rerender(createElement(DynamicStageSurface, {
        scene: makeScene(),
        containerNarrow: false,
        activeModuleOverride: 'mod-studio',
        onSelectModule,
        onAskAnchor,
        t,
      }))
      const studioSection = view.container.querySelector('[data-stage-module="mod-studio"]')!
      const studioSlider = studioSection.querySelector('input[type="range"]')!
      fireEvent.change(studioSlider, { target: { value: '5' } })
      fireEvent.change(studioSlider, { target: { value: '7' } })
      fireEvent.click(view.getByRole('button', { name: en['sim.askSim'] }))
      expect(onAskAnchor).toHaveBeenLastCalledWith(
        expect.objectContaining({ pane: 'sim', moduleId: 'mod-studio', moduleKind: 'studio', refId: 'studio-sim-1' }),
        'Studio Sim',
      )
      // Bump mountRevision so paramOverride.key !== mountKey
      const bumpedScene = makeScene()
      const studioMod = bumpedScene.modules['mod-studio']
      if (studioMod?.kind === 'studio') {
        bumpedScene.modules['mod-studio'] = {
          ...studioMod,
          sim: { ...studioMod.sim, mountRevision: 2 },
        }
      }
      view.rerender(createElement(DynamicStageSurface, {
        scene: bumpedScene,
        containerNarrow: false,
        activeModuleOverride: 'mod-studio',
        onSelectModule,
        onAskAnchor,
        t,
      }))
      fireEvent.change(studioSection.querySelector('input[type="range"]')!, { target: { value: '9' } })

      // Layout branches: gallery, split-vertical, split-horizontal with override outside base,
      // base.length < 2, 1 module (base=1 & base=0), empty scene
      view.rerender(createElement(DynamicStageSurface, {
        scene: makeScene({ layout: 'gallery' }),
        containerNarrow: false,
        onSelectModule,
        onAskAnchor,
        t,
      }))
      expect(view.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('gallery')

      view.rerender(createElement(DynamicStageSurface, {
        scene: makeScene({ layout: 'split-vertical', activeModuleIds: ['mod-canvas', 'mod-lab'] }),
        containerNarrow: false,
        activeModuleOverride: 'mod-source',
        onSelectModule,
        onAskAnchor,
        t,
      }))
      expect(view.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('split-vertical')

      view.rerender(createElement(DynamicStageSurface, {
        scene: makeScene({ layout: 'split-horizontal', activeModuleIds: ['mod-canvas'] }),
        containerNarrow: false,
        onSelectModule,
        onAskAnchor,
        t,
      }))
      expect(view.container.querySelector('[data-visible-count="2"]')).toBeTruthy()

      const singleModScene: StageSceneState = {
        layout: 'split-horizontal',
        activeModuleIds: ['mod-canvas'],
        moduleOrder: ['mod-canvas'],
        modules: { 'mod-canvas': makeScene().modules['mod-canvas']! },
      }
      view.rerender(createElement(DynamicStageSurface, {
        scene: singleModScene,
        containerNarrow: false,
        onSelectModule,
        onAskAnchor,
        t,
      }))
      view.rerender(createElement(DynamicStageSurface, {
        scene: { ...singleModScene, activeModuleIds: [] },
        containerNarrow: false,
        onSelectModule,
        onAskAnchor,
        t,
      }))
      view.rerender(createElement(DynamicStageSurface, {
        scene: { layout: 'focus', activeModuleIds: [], moduleOrder: [], modules: {} },
        containerNarrow: false,
        activeModuleOverride: 'missing',
        onSelectModule,
        onAskAnchor,
        t,
      }))
      expect(view.container.querySelector('[data-visible-count="0"]')).toBeTruthy()
      view.unmount()
    } finally {
      posSpy.mockRestore()
      channel.restore()
    }
  })
})

describe('CourseStageTab uncovered remote wiring & voice STT coverage', () => {
  it('covers getCoStudyStatus ok/error/reject/cancel, shareCoStudy ok/dedupe/fail/non-Error, startCourse prefs, outline chapters, lab/widget actions, export, raiseHand abort/non-Error, and STT', async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
    const origMediaDevices = Object.getOwnPropertyDescriptor(globalThis.navigator, 'mediaDevices')
    const origMediaRecorder = Object.getOwnPropertyDescriptor(globalThis, 'MediaRecorder')
    const origAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext')
    const origCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const origRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:exp-1'), configurable: true, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true, writable: true })
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      const clipboardWrite = vi.fn(() => Promise.reject(new Error('copy denied')))
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        value: { writeText: clipboardWrite },
        configurable: true,
      })

      // 1. Mock getUserMedia + MediaRecorder + AudioContext for Host STT via CourseVoiceButton
      class FakeMediaRecorder {
        state: RecordingState = 'inactive'
        mimeType = 'audio/webm'
        ondataavailable: ((e: BlobEvent) => void) | null = null
        private readonly stopListeners: (() => void)[] = []
        start() {
          this.state = 'recording'
        }
        stop() {
          this.state = 'inactive'
          this.ondataavailable?.({ data: new Blob([new Uint8Array(8)], { type: 'audio/webm' }) } as BlobEvent)
          for (const fn of this.stopListeners) fn()
        }
        addEventListener(type: string, fn: () => void) {
          if (type === 'stop') this.stopListeners.push(fn)
        }
      }
      class FakeAudioContext {
        decodeAudioData() {
          return Promise.resolve({
            sampleRate: 16_000,
            getChannelData: () => new Float32Array([0, 0.2, -0.2, 0.1]),
          })
        }
        close() {
          return Promise.resolve()
        }
      }
      Object.defineProperty(globalThis.navigator, 'mediaDevices', {
        value: {
          getUserMedia: vi.fn(async () => ({
            getTracks: () => [{ stop: vi.fn() }],
          })),
        },
        configurable: true,
      })
      Object.defineProperty(globalThis, 'MediaRecorder', { value: FakeMediaRecorder, configurable: true, writable: true })
      Object.defineProperty(window, 'AudioContext', { value: FakeAudioContext, configurable: true, writable: true })

      // 2. Prepare state with Dynamic Stage (lab + widget) + sim + checkpoint
      let teaching = buildFullMultiBeatState()
      teaching = transitionCourseState(teaching, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: {
          beatId: 'b1',
          moduleId: 'lab-1',
          kind: 'lab',
          title: 'Lab 1',
          filePath: 'main.py',
          language: 'python',
          content: 'print("hi")',
          labMode: 'editable',
          runnable: true,
        },
      }).state
      teaching = transitionCourseState(teaching, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: {
          beatId: 'b1',
          moduleId: 'rp-1',
          kind: 'widget',
          title: 'Roleplay',
          widgetType: 'roleplay_stage',
          keepExisting: true,
          spec: {
            sceneTitle: 'Cafe',
            setting: 'Order tea',
            backdropStyle: 'cafe',
            learnerRole: { name: 'A', role: 'Guest' },
            partnerRole: { name: 'B', role: 'Host' },
            turns: [],
            objectives: [],
            suggestedReplies: ['Green tea please'],
          },
        },
      }).state
      const cpState = transitionCourseState(teaching, {
        type: 'ENTER_CHECKPOINT',
        checkpointId: 'cp-stt',
        beatId: 'b1',
        kind: 'short_answer',
        question: 'Explain?',
        allowSkip: true,
      }).state

      const pendingRaise = Promise.withResolvers<{
        readonly ok: true
        readonly value: { readonly qaSessionId: SessionId; readonly phase: 'PAUSED_QA'; readonly serializedContext: string }
      }>()
      const actions: CourseStageRemoteActions = {
        startCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'IDLE' as const, nextPhase: 'PLANNING' as const, eventType: 'START_PLANNING' as const } })),
        abortCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'IDLE' as const, eventType: 'ABORT_COURSE' as const } })),
        raiseHand: vi.fn<CourseStageRemoteActions['raiseHand']>()
          .mockResolvedValueOnce({ ok: true, value: { qaSessionId: SessionId('qa-ok'), phase: 'PAUSED_QA', serializedContext: 'ok' } })
          .mockImplementationOnce(() => pendingRaise.promise)
          .mockRejectedValueOnce('raw raise string error'),
        resumeFromQa: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'PAUSED_QA' as const, nextPhase: 'TEACHING' as const, eventType: 'RESUME_FROM_QA' as const } })),
        submitCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT' as const, nextPhase: 'TEACHING' as const, eventType: 'SUBMIT_CHECKPOINT' as const } })),
        skipCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT' as const, nextPhase: 'TEACHING' as const, eventType: 'SKIP_CHECKPOINT' as const } })),
        updateOutlineChapters: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'PLANNING' as const, nextPhase: 'PLANNING' as const, eventType: 'UPDATE_OUTLINE_CHAPTERS' as const } })),
        runLabCode: vi.fn<NonNullable<CourseStageRemoteActions['runLabCode']>>()
          .mockResolvedValueOnce({ ok: true, value: { runOutput: { stdout: '42', stderr: '', exit_code: 0 }, runner: 'host-shell' } })
          .mockResolvedValueOnce({ ok: false, error: { code: 'course/invalid-argument', message: 'lab run failed' } as never }),
        submitLabWork: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'TEACHING' as const, eventType: 'STAGE_MUTATION' as const } })),
        submitWidgetAction: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'TEACHING' as const, eventType: 'STAGE_MUTATION' as const, imageAttached: false } })),
        setPedagogyMode: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'TEACHING' as const, eventType: 'SET_PEDAGOGY_MODE' as const } })),
        steerCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'TEACHING' as const, eventType: 'STEER_COURSE' as const } })),
        exportCourse: vi.fn<NonNullable<CourseStageRemoteActions['exportCourse']>>()
          .mockResolvedValueOnce({ ok: true, value: { filename: 'c.md', mimeType: 'text/markdown', content: '# OK' } })
          .mockResolvedValueOnce({ ok: false, error: { code: 'course/invalid-argument', message: 'export fallback' } as never }),
        transcribeVoice: vi.fn<NonNullable<CourseStageRemoteActions['transcribeVoice']>>()
          .mockResolvedValueOnce({ ok: true, value: { text: 'voice transcript', audioSeconds: 1, inferenceSeconds: 0.1 } })
          .mockResolvedValueOnce({ ok: false, error: { code: 'course/voice-error', message: 'stt failed' } as never }),
        getCoStudyStatus: vi.fn(async (): Promise<{ readonly ok: true; readonly value: CourseCoStudyStatus }> => ({
          ok: true,
          value: {
            available: true,
            activeShares: [{ shareId: 'sh-1', link: 'https://live.example/1', sessionId: 's1', allowsFork: true, sessionMode: 'view', online: true }],
          },
        })),
        shareCoStudyClassroom: vi.fn<NonNullable<CourseStageRemoteActions['shareCoStudyClassroom']>>()
          .mockResolvedValueOnce({ ok: true, value: { shareId: 'sh-1', link: 'https://live.example/2', sessionId: 's1', allowsFork: true, sessionMode: 'view', online: true } })
          .mockResolvedValueOnce({ ok: false, error: { code: 'course/invalid-argument', message: 'share failed' } as never })
          .mockRejectedValueOnce('plain share reject'),
        synthesizeBeat: vi.fn(() => ({
          dispose: () => {},
          [Symbol.asyncIterator]() {
            return { next: () => Promise.resolve({ value: undefined, done: true }) }
          },
        })) as never,
      }

      const onVisibility = vi.fn()
      const audioPrefs = new CourseAudioPreferencesStore({ voiceMode: 'stella', playbackRate: 1.25 }, false)
      const sttStore = createSnapshotStore<CourseSttStatus>({ available: true, languages: ['en'] })
      const ttsStore = createSnapshotStore<CourseTtsStatus>({
        state: 'ready',
        synthesis: { voices: ['stella'], voice: 'stella', sampleRate: 24_000 },
      })

      const view = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: cpState,
        actions,
        audioPreferences: audioPrefs,
        sttStatus: sttStore,
        ttsStatus: ttsStore,
        onStageVisibilityChange: onVisibility,
        retainQaSession: async id => buildMinimalSessionRef(id),
      })))
      expect(onVisibility).toHaveBeenCalledWith(false)

      // Wait for co-study status banner & share button
      await waitFor(() => {
        expect(view.getByTestId('course-costudy-share-btn')).toBeTruthy()
        expect(view.getByTestId('course-costudy-banner')).toBeTruthy()
      })
      fireEvent.click(view.getByTestId('course-costudy-copy'))
      // First share: open popover -> confirm (ok)
      fireEvent.click(view.getByTestId('course-costudy-share-btn'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-costudy-confirm'))
      })
      // Second share: open popover -> confirm (error result)
      fireEvent.click(view.getByTestId('course-costudy-share-btn'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-costudy-confirm'))
      })
      // Third share: popover remains open on error -> confirm again (rejected promise)
      await act(async () => {
        fireEvent.click(view.getByTestId('course-costudy-confirm'))
      })
      expect(view.getByTestId('course-remote-error').textContent).toContain('plain share reject')
      fireEvent.click(view.getByTestId('course-costudy-cancel'))

      // Lab run ok -> wait for output -> submit (with runOutput) -> lab run !ok
      fireEvent.click(view.getByTestId('course-lab-run'))
      await waitFor(() => {
        expect(actions.runLabCode).toHaveBeenCalledTimes(1)
        expect(view.container.textContent).toContain('42')
      })
      fireEvent.click(view.getByTestId('course-lab-submit'))
      await waitFor(() => {
        expect(actions.submitLabWork).toHaveBeenCalledTimes(1)
      })
      fireEvent.click(view.getByTestId('course-lab-run'))
      await waitFor(() => {
        expect(view.getByTestId('course-remote-error').textContent).toContain('lab run failed')
      })

      // Widget action via Roleplay (both lab-1 and rp-1 are visible in default split-horizontal layout)
      const replyInput = await screen.findByTestId('roleplay-reply-input')
      fireEvent.change(replyInput, { target: { value: 'Green tea please' } })
      fireEvent.click(view.getByTestId('roleplay-send-btn'))
      await waitFor(() => {
        expect(actions.submitWidgetAction).toHaveBeenCalledTimes(1)
      })

      // Pedagogy mode switch & steering signal
      fireEvent.click(view.getByTestId('course-pedagogy-mode-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['mode.socratic'] }))
      await waitFor(() => {
        expect(actions.setPedagogyMode).toHaveBeenCalledWith('socratic')
      })
      fireEvent.click(view.getByTestId('course-steer-slower'))
      await waitFor(() => {
        expect(actions.steerCourse).toHaveBeenCalledWith('slower', undefined)
      })

      // Export course: ok then !ok (fallback to buildCourseExportArtifact)
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['export.markdown'] }))
      await waitFor(() => {
        expect(actions.exportCourse).toHaveBeenCalledTimes(1)
      })
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['export.ankiCsv'] }))
      await waitFor(() => {
        expect(actions.exportCourse).toHaveBeenCalledTimes(2)
      })

      // Voice STT via CourseVoiceButton inside checkpoint card (ok then !ok)
      const voiceBtn = view.getByTestId('course-checkpoint-voice-btn')
      await act(async () => {
        fireEvent.click(voiceBtn)
      })
      await act(async () => {
        fireEvent.click(voiceBtn)
      })
      await waitFor(() => {
        expect(actions.transcribeVoice).toHaveBeenCalledTimes(1)
      })
      await act(async () => {
        fireEvent.click(voiceBtn)
      })
      await act(async () => {
        fireEvent.click(voiceBtn)
      })
      await waitFor(() => {
        expect(actions.transcribeVoice).toHaveBeenCalledTimes(2)
      })

      // Raise hand: #1 ok, #2 aborted by #3, #3 rejects with plain string
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-qa-intent-explain'))
      })
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-qa-intent-explain'))
      })
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-qa-intent-explain'))
      })
      pendingRaise.resolve({ ok: true, value: { qaSessionId: SessionId('qa-late'), phase: 'PAUSED_QA', serializedContext: '' } })
      await act(async () => {
        await Promise.resolve()
      })
      expect(view.getByTestId('course-remote-error').textContent).toContain('raw raise string error')
      view.unmount()

      // 3. Planning card outline chapter toggle + Idle startCourse (with and without prefs)
      const planWithChapters = transitionCourseState(createInitialCourseState(), {
        type: 'START_PLANNING',
        topic: 'Systems',
        chapters: [{ chapterId: 'c1', title: 'Intro', estimatedBeats: 2, included: true }],
      }).state
      const planView = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: planWithChapters,
        actions,
      })))
      fireEvent.click(planView.getByRole('checkbox', { name: 'Intro' }))
      await waitFor(() => {
        expect(actions.updateOutlineChapters).toHaveBeenCalledTimes(1)
      })
      planView.unmount()

      // Idle startCourse with NO preferences and WITH all preferences
      const idleView = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: createInitialCourseState(),
        actions,
      })))
      const topicInput = idleView.getByPlaceholderText(en['stage.quickStartPlaceholder'])
      fireEvent.change(topicInput, { target: { value: 'Plain topic' } })
      await act(async () => {
        fireEvent.click(idleView.getByText(en['stage.quickStartButton']))
      })
      fireEvent.click(idleView.getByTestId('course-pref-level-beginner'))
      fireEvent.click(idleView.getByTestId('course-pref-style-socratic'))
      fireEvent.click(idleView.getByTestId('course-pref-pace-quick'))
      fireEvent.change(topicInput, { target: { value: 'Full prefs topic' } })
      await act(async () => {
        fireEvent.click(idleView.getByText(en['stage.quickStartButton']))
      })
      expect(actions.startCourse).toHaveBeenCalledTimes(2)
      idleView.unmount()

      // 4. getCoStudyStatus rejection & delayed cancellation on unmount; shareCoStudy with prev undefined
      const deferredStatus = Promise.withResolvers<{ readonly ok: true; readonly value: CourseCoStudyStatus }>()
      const rejectActions: CourseStageRemoteActions = {
        ...actions,
        getCoStudyStatus: () => Promise.reject(new Error('no liveshare')),
      }
      const rView = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: cpState,
        actions: rejectActions,
      })))
      await act(async () => {
        await Promise.resolve()
      })
      rView.unmount()

      const cancelActions: CourseStageRemoteActions = {
        ...actions,
        getCoStudyStatus: () => deferredStatus.promise,
      }
      const cView = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: cpState,
        actions: cancelActions,
      })))
      cView.unmount()
      deferredStatus.resolve({ ok: true, value: { available: true, activeShares: [] } })
      await Promise.resolve()

      // 5. Legacy CourseStageTab synthesizeBeat invoked with voice + speechRate
      const { exportCourse: _omittedExport, ...actionsWithoutExport } = actions
      const noTtsFallback = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: buildFullMultiBeatState(),
        actions: {
          ...actionsWithoutExport,
          getCoStudyStatus: () => Promise.resolve({ ok: false, error: { code: 'x', message: 'nope' } as never }),
        },
        audioPreferences: audioPrefs,
      })))
      fireEvent.click(noTtsFallback.getByTestId('course-replay-beat'))
      await waitFor(() => {
        expect(actions.synthesizeBeat).toHaveBeenCalledWith(
          expect.objectContaining({ voice: 'stella', speechRate: 1.25 }),
          expect.any(AbortSignal),
        )
      })
      // Export when exportCourse is undefined falls back to buildCourseExportArtifact
      fireEvent.click(noTtsFallback.getByTestId('course-more-menu-button'))
      fireEvent.click(noTtsFallback.getByRole('menuitem', { name: en['export.markdown'] }))
      noTtsFallback.unmount()

      // 6. CourseStageTab: shareCoStudy with undefined coStudyStatus + null outline/planningTopic,
      //    raiseHand abort-then-reject, legacy lab without moduleId/runOutput, widget without payload
      //    + with snapshotImage, default voice omitted
      const rejectAfterAbort = Promise.withResolvers<never>()
      const edgeActions: CourseStageRemoteActions = {
        startCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'IDLE' as const, nextPhase: 'PLANNING' as const, eventType: 'START_PLANNING' as const } })),
        abortCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'IDLE' as const, eventType: 'ABORT_COURSE' as const } })),
        raiseHand: vi.fn<CourseStageRemoteActions['raiseHand']>()
          .mockImplementationOnce(() => rejectAfterAbort.promise)
          .mockResolvedValueOnce({ ok: true, value: { qaSessionId: SessionId('qa-e2'), phase: 'PAUSED_QA', serializedContext: 'c' } }),
        resumeFromQa: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'PAUSED_QA' as const, nextPhase: 'TEACHING' as const, eventType: 'RESUME_FROM_QA' as const } })),
        submitCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT' as const, nextPhase: 'TEACHING' as const, eventType: 'SUBMIT_CHECKPOINT' as const } })),
        skipCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT' as const, nextPhase: 'TEACHING' as const, eventType: 'SKIP_CHECKPOINT' as const } })),
        runLabCode: vi.fn(async () => ({ ok: true as const, value: { runOutput: { stdout: 'ok', stderr: '', exit_code: 0 }, runner: 'host-shell' as const } })),
        submitLabWork: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'TEACHING' as const, eventType: 'STAGE_MUTATION' as const } })),
        submitWidgetAction: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING' as const, nextPhase: 'TEACHING' as const, eventType: 'STAGE_MUTATION' as const, imageAttached: false } })),
        synthesizeBeat: vi.fn(() => ({
          dispose: () => {},
          [Symbol.asyncIterator]() {
            return { next: () => Promise.resolve({ value: undefined, done: true }) }
          },
        })) as never,
        shareCoStudyClassroom: vi.fn(async () => ({
          ok: true as const,
          value: { shareId: 'sh-new', link: 'https://live.example/new', sessionId: 's1', allowsFork: true, sessionMode: 'view' as const, online: true },
        })),
      }
      const noOutlinePlan: CourseState = {
        ...transitionCourseState(createInitialCourseState(), {
          type: 'START_PLANNING',
          topic: 'Planned Topic',
        }).state,
      }
      // Exercise legacy CodeStage (no moduleId, no runOutput) + no simParamsSnapshot + raiseHand abort-then-reject
      let legacyLab = transitionCourseState(noOutlinePlan, {
        type: 'COMMIT_OUTLINE',
        courseId: 'c-leg',
        title: 'Legacy',
        beatsCount: 1,
      }).state
      legacyLab = transitionCourseState(legacyLab, {
        type: 'STAGE_MUTATION',
        tool: 'code_apply_patch',
        payload: { beatId: 'b1', filePath: 'solo.py', language: 'python', mode: 'replace', fullContent: 'x = 1', runnable: true, modeOverride: undefined } as never,
      }).state
      const edgeView = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: legacyLab,
        actions: edgeActions,
        audioPreferences: new CourseAudioPreferencesStore({ voiceMode: 'auto' }, false),
      })))
      fireEvent.click(edgeView.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(edgeView.getByTestId('course-qa-intent-explain'))
      })
      fireEvent.click(edgeView.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(edgeView.getByTestId('course-qa-intent-explain'))
      })
      rejectAfterAbort.reject(new Error('late aborted reject'))
      await act(async () => { await Promise.resolve() })
      // Replay beat with default/auto voice
      const speakLeg = transitionCourseState(legacyLab, {
        type: 'SPEAK_BEAT',
        beatId: 'b1',
        spokenScript: 'Legacy beat.',
      }).state
      edgeView.rerender(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: speakLeg,
        actions: edgeActions,
        audioPreferences: new CourseAudioPreferencesStore({ voiceMode: 'auto' }, false),
      })))
      fireEvent.click(edgeView.getByTestId('course-replay-beat'))
      edgeView.unmount()

      // Test shareCoStudy with undefined prev coStudyStatus + planningTopic fallback + null outline/topic
      const coStudyDirectView = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: { ...noOutlinePlan, phase: 'TEACHING', outline: null, planningTopic: 'Fallback Plan' },
        actions: {
          ...edgeActions,
          getCoStudyStatus: () => Promise.resolve({ ok: true as const, value: { available: true, activeShares: [] } }),
        },
      })))
      await waitFor(() => {
        expect(coStudyDirectView.getByTestId('course-costudy-share-btn')).toBeTruthy()
      })
      fireEvent.click(coStudyDirectView.getByTestId('course-costudy-share-btn'))
      await act(async () => {
        fireEvent.click(coStudyDirectView.getByTestId('course-costudy-confirm'))
      })
      expect(edgeActions.shareCoStudyClassroom).toHaveBeenCalledWith({
        title: 'Fallback Plan',
        allowsFork: false,
        ttlMinutes: 120,
      })
      coStudyDirectView.rerender(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: { ...noOutlinePlan, phase: 'TEACHING', outline: null, planningTopic: null },
        actions: {
          ...edgeActions,
          getCoStudyStatus: () => Promise.resolve({ ok: true as const, value: { available: true, activeShares: [] } }),
        },
      })))
      fireEvent.click(coStudyDirectView.getByTestId('course-costudy-share-btn'))
      await act(async () => {
        fireEvent.click(coStudyDirectView.getByTestId('course-costudy-confirm'))
      })
      expect(edgeActions.shareCoStudyClassroom).toHaveBeenLastCalledWith({
        allowsFork: false,
        ttlMinutes: 120,
      })
      coStudyDirectView.unmount()

      // Also test widget action without payload & with snapshotImage via dynamic canvas_sketch / roleplay
      const sketchState = transitionCourseState(
        transitionCourseState(createInitialCourseState(), { type: 'START_INSTANT_TEACHING', topic: 'Lab Legacy' }).state,
        {
          type: 'STAGE_MUTATION',
          tool: 'stage_present',
          payload: {
            beatId: 'b1',
            moduleId: 'lab-ed',
            kind: 'lab',
            title: 'Lab Ed',
            filePath: 'ed.py',
            language: 'python',
            content: 'print(1)',
            labMode: 'editable',
            runnable: true,
          },
        },
      ).state
      const legacyCodeTab = render(createElement(CourseStageTab, makeCourseStageTabProps({
        projection: {
          ...sketchState,
          stage: undefined,
          code: {
            activeFilePath: 'raw.py',
            files: {
              'raw.py': {
                filePath: 'raw.py',
                language: 'python',
                content: 'print(1)',
                revision: 1,
                highlightLines: [],
                lastAnnotations: [],
                runOutput: null,
                mode: 'editable',
                runnable: true,
              },
            },
          },
        },
        actions: edgeActions,
      })))
      fireEvent.click(legacyCodeTab.getByTestId('course-lab-submit'))
      await waitFor(() => {
        expect(edgeActions.submitLabWork).toHaveBeenCalledWith(expect.objectContaining({ filePath: 'raw.py' }))
      })
      fireEvent.click(legacyCodeTab.getByTestId('course-lab-run'))
      await waitFor(() => {
        expect(edgeActions.runLabCode).toHaveBeenCalledWith(expect.objectContaining({ filePath: 'raw.py' }))
      })
      legacyCodeTab.unmount()
    } finally {
      anchorClickSpy.mockRestore()
      if (origClipboard !== undefined) Object.defineProperty(globalThis.navigator, 'clipboard', origClipboard)
      if (origMediaDevices !== undefined) Object.defineProperty(globalThis.navigator, 'mediaDevices', origMediaDevices)
      if (origMediaRecorder !== undefined) Object.defineProperty(globalThis, 'MediaRecorder', origMediaRecorder)
      if (origAudioContext !== undefined) Object.defineProperty(window, 'AudioContext', origAudioContext)
      if (origCreateObjectUrl !== undefined) Object.defineProperty(URL, 'createObjectURL', origCreateObjectUrl)
      if (origRevokeObjectUrl !== undefined) Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectUrl)
    }
  })
})

describe('CourseStage deep branch & lifecycle coverage', () => {
  it('covers ResizeObserver width detection, autoplay blocked banner, script swap, mock TTS pause/resume/complete, mock QA stream/follow-up, and mock error banner', async () => {
    const origRO = globalThis.ResizeObserver
    const origCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const origRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:mock-exp'), configurable: true, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true, writable: true })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    let roCallback: ResizeObserverCallback | null = null
    globalThis.ResizeObserver = class MockRO implements ResizeObserver {
      constructor(cb: ResizeObserverCallback) { roCallback = cb }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    try {
      const blockedCtx = {
        state: 'suspended' as AudioContextState,
        currentTime: 0,
        destination: {},
        createBuffer: (_c: number, len: number, sr: number) => ({ duration: len / sr, getChannelData: () => new Float32Array(len) }),
        createBufferSource: () => ({ buffer: null, connect: () => {}, start: () => {}, stop: () => {}, addEventListener: () => {} }),
        resume: () => Promise.reject(new Error('autoplay blocked')),
        suspend: () => Promise.resolve(),
        close: () => Promise.resolve(),
      }
      const audioOut = new CourseAudioOutput({ createContext: () => blockedCtx })
      await audioOut.unlock()
      // Force blocked snapshot via playing a buffer while suspended
      const ac = new AbortController()
      const handle = audioOut.playPcmBuffer(new Uint8Array(8), 24_000, 100, ac.signal)
      ac.abort()
      await handle.finished.catch(() => {})

      const immediatePlayer: TtsPlaybackEngine = {
        play: () => ({
          finished: Promise.resolve(),
          pause: () => {},
          resume: () => {},
          cancel: () => {},
        }),
      }
      const silentPrimary: TtsBackend = {
        kind: 'silent-timer',
        isAvailable: () => true,
        synthesize: () => Promise.resolve({ kind: 'silent', durationMs: 1, backend: 'silent-timer' }),
      }

      const errorScript: MockCourseScript = {
        courseId: 'mock-err',
        title: 'Error Demo',
        subtitle: '',
        beats: [
          {
            beatId: 'eb1',
            title: 'Broken Patch',
            spokenScript: 'First beat.',
            durationMs: 100,
            syncTarget: { pane: 'sim' },
            actions: [
              {
                tool: 'code_apply_patch',
                payload: {
                  beatId: 'eb1',
                  filePath: 'missing.py',
                  language: 'python',
                  mode: 'hunks',
                  baseRevision: 1,
                  hunks: [{ start_line: 99, delete_count: 1, insert_lines: [] }],
                },
              },
              {
                tool: 'stage_mount_sim',
                payload: {
                  beatId: 'eb1',
                  simId: 'mock-sim',
                  title: 'Mock Sim',
                  renderer: 'canvas',
                  htmlBundle: '<canvas></canvas>',
                  controls: [{ kind: 'slider', name: 'k', label: 'K', min: 1, max: 5, step: 1, default_value: 2 }],
                },
              },
              {
                tool: 'math_append_step',
                payload: { beatId: 'eb1', stepId: 'ms1', latex: 'x=1', label: 'S1' },
              },
            ],
          },
          {
            beatId: 'eb2',
            title: 'Second Beat',
            spokenScript: 'Second beat.',
            durationMs: 100,
            actions: [],
          },
        ],
      }

      const onVoiceChange = vi.fn()
      const audioPrefs = new CourseAudioPreferencesStore({ silentMode: false }, false)
      const view = render(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: errorScript,
        audioOutput: audioOut,
        audioPreferences: audioPrefs,
        ttsBackend: silentPrimary,
        ttsPlayer: immediatePlayer,
        onVoiceEnabledChange: onVoiceChange,
        t,
      }))

      // Trigger ResizeObserver narrow width
      const root = view.getByTestId('course-stage-root')
      Object.defineProperty(root, 'clientWidth', { value: 500, configurable: true })
      act(() => {
        roCallback?.([{ target: root, contentRect: { width: 500 } as DOMRectReadOnly } as never], {} as ResizeObserver)
      })

      // Autoplay banner (unlock & silent fallback) if blocked
      if (view.queryByTestId('course-autoplay-unlock') !== null) {
        fireEvent.click(view.getByTestId('course-autoplay-unlock'))
        fireEvent.click(view.getByTestId('course-autoplay-silent'))
      }

      // Mock error banner rendered from failed code_apply_patch
      expect(view.container.querySelector('[role="alert"]')).toBeTruthy()

      // Toggle voice with audioPreferences provided
      fireEvent.click(view.getByRole('button', { name: en['stage.voiceOn'] }))
      expect(audioPrefs.getSnapshot().silentMode).toBe(true)
      fireEvent.click(view.getByRole('button', { name: en['stage.voiceOff'] }))

      // Exercise mock Sim params change, ask sim, math select, code select (after script swap)
      const mockRange = view.container.querySelector('input[type="range"]')
      if (mockRange !== null) fireEvent.change(mockRange, { target: { value: '4' } })
      fireEvent.click(view.getByRole('button', { name: en['sim.askSim'] }))
      fireEvent.click(view.getByTestId('course-raise-hand-cancel'))

      const mathCard = view.container.querySelector('[data-step-id="ms1"] > div:last-child')
      if (mathCard !== null) fireEvent.click(mathCard)

      // Open & close pedagogy menu in mock mode; open & export in mock mode; close more menu
      fireEvent.click(view.getByTestId('course-pedagogy-mode-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['mode.workshop'] }))
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['export.markdown'] }))
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })

      // Multi-view play toggle in mock mode
      fireEvent.click(view.getByTestId('course-view-tab-audio'))
      fireEvent.click(view.getByTestId('course-multiview-audio').querySelector('button')!)
      fireEvent.click(view.getByTestId('course-view-tab-theater'))

      // Open mock QA, let streaming timers run, submit follow-up question
      vi.useFakeTimers()
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      fireEvent.click(view.getByTestId('course-qa-intent-analogy'))
      act(() => {
        vi.advanceTimersByTime(1500)
      })
      const qaOverlay = view.getByTestId('course-qa-overlay')
      const qaInput = qaOverlay.querySelector('input[type="text"], textarea') as HTMLInputElement | HTMLTextAreaElement
      fireEvent.change(qaInput, { target: { value: 'Follow-up mock Q?' } })
      fireEvent.click(qaOverlay.querySelector('button[type="submit"]')!)
      act(() => {
        vi.advanceTimersByTime(1500)
      })
      fireEvent.click(view.getByRole('button', { name: en['qa.backToClass'] }))
      vi.useRealTimers()

      // Swap script prop -> triggers prevScript !== script reset
      const altScript: MockCourseScript = {
        courseId: 'mock-alt',
        title: 'Alt Demo',
        subtitle: 'Alt',
        beats: [
          {
            beatId: 'ab1',
            title: 'Code Beat',
            spokenScript: 'Code beat.',
            durationMs: 50,
            actions: [
              { tool: 'code_apply_patch', payload: { beatId: 'ab1', filePath: 'a.py', language: 'python', mode: 'replace', fullContent: 'x=1' } },
              { tool: 'code_apply_patch', payload: { beatId: 'ab1', filePath: 'b.py', language: 'python', mode: 'replace', fullContent: 'y=2' } },
            ],
          },
        ],
      }
      view.rerender(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: altScript,
        ttsBackend: silentPrimary,
        ttsPlayer: immediatePlayer,
        t,
      }))
      fireEvent.click(view.getByRole('tab', { name: /b\.py/ }))

      // Test without ResizeObserver + live clientWidth branch
      Object.defineProperty(globalThis, 'ResizeObserver', { value: undefined, configurable: true, writable: true })
      const noRoView = render(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: altScript,
        initialVoiceEnabled: false,
        t,
      }))
      noRoView.unmount()

      view.unmount()
      audioOut.dispose()
    } finally {
      clickSpy.mockRestore()
      globalThis.ResizeObserver = origRO
      if (origCreateObjectUrl !== undefined) Object.defineProperty(URL, 'createObjectURL', origCreateObjectUrl)
      if (origRevokeObjectUrl !== undefined) Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectUrl)
    }
  })

  it('covers Live multi-beat buffer controls, dock sim/fallback raise-hand, raiseHand rejection, live readouts, export/new-course menu, split-vertical, QA fallbacks, unavailable TTS, and IDLE completed summary', async () => {
    const channel = installFakeMessageChannel()
    const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard')
    const origCreateObjectUrl = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
    const origRevokeObjectUrl = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:live-exp'), configurable: true, writable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true, writable: true })
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      const state = buildFullMultiBeatState()
      const noPlanState: CourseState = {
        ...state,
        planningBeatsCount: null,
        outline: state.outline === null ? null : { ...state.outline, beatsCount: 0 },
      }
      const onRaiseHand = vi.fn().mockRejectedValueOnce(new Error('network fail'))
      const onExportCourse = vi.fn(async (format: string) => ({ filename: `f.${format}`, mimeType: 'text/plain', content: 'ok', format }))
      const onShareCoStudy = vi.fn(async () => ({ shareId: 'cs-1', link: 'https://share.test/1', sessionId: 's1', allowsFork: true, sessionMode: 'view' as const, online: true }))

      // 1. Live multi-beat controls (prev, next, segment click, jump-to-latest) + unavailable TTS notice + readouts not in simParams
      const view = render(createElement(CourseStageView, {
        projection: noPlanState,
        skipHistoricalOnAttach: false,
        hostTtsStatus: { state: 'unavailable' },
        coStudyStatus: { available: true, activeShares: [] },
        onShareCoStudy,
        onExportCourse,
        onRaiseHand,
        voiceEnabled: true,
        t,
      }))
      expect(view.getByTestId('course-tts-unavailable-notice')).toBeTruthy()
      expect(view.getByTestId('course-live-beat-progress').textContent).toContain('1')

      // Click next beat -> then prev beat -> then segment 1 -> then jump to latest
      fireEvent.click(view.getByTestId('course-live-next-beat'))
      fireEvent.click(view.getByTestId('course-live-prev-beat'))
      fireEvent.click(view.getByTestId('course-live-beat-segment-1'))
      if (view.queryByTestId('course-jump-to-latest') !== null) {
        fireEvent.click(view.getByTestId('course-jump-to-latest'))
      }

      // Trigger sim handshake + telemetry readout key not in simParams
      const { nonce } = handshakeSimIframe(view.container, 'sim-wave', channel)
      act(() => {
        channel.getLastPort1()?.onmessage?.(new MessageEvent('message', {
          data: {
            protocol: SIM_PROTOCOL,
            simId: 'sim-wave',
            nonce,
            seq: 2,
            type: 'TELEMETRY_SNAPSHOT',
            params: { freq: 2 },
            readouts: { wavelength: '3.1m' },
          },
        }))
      })

      // Dock raise-hand on sim pane + reject onRaiseHand
      fireEvent.click(view.getByRole('tab', { name: en['stage.layoutTabs'] }))
      fireEvent.click(view.getByRole('tab', { name: new RegExp(en['stage.paneSim']) }))
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-qa-intent-explain'))
        await Promise.resolve()
      })

      // Multi-view transcript click & play toggle in live mode
      fireEvent.click(view.getByTestId('course-view-tab-audio'))
      fireEvent.click(view.getByTestId('course-audio-beat-1'))
      fireEvent.click(view.getByTestId('course-multiview-audio').querySelector('button')!)
      fireEvent.click(view.getByTestId('course-view-tab-theater'))

      // Co-study share with clipboard undefined + export-html
      Object.defineProperty(globalThis.navigator, 'clipboard', { value: undefined, configurable: true })
      fireEvent.click(view.getByTestId('course-costudy-share-btn'))
      await act(async () => {
        fireEvent.click(view.getByTestId('course-costudy-confirm'))
      })
      fireEvent.click(view.getByTestId('course-costudy-copy'))
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['export.offlineHtml'] }))
      await waitFor(() => {
        expect(onExportCourse).toHaveBeenCalledWith('offline_html')
      })

      // Test live empty stage dock raise-hand fallback
      const emptyTeach = transitionCourseState(
        transitionCourseState(createInitialCourseState(), { type: 'START_PLANNING', topic: 'Empty' }).state,
        { type: 'COMMIT_OUTLINE', courseId: 'c-e', title: 'Empty', beatsCount: 1 },
      ).state
      view.rerender(createElement(CourseStageView, {
        projection: emptyTeach,
        t,
      }))
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      expect(view.getByTestId('course-raise-hand-popover')).toBeTruthy()
      fireEvent.click(view.getByTestId('course-raise-hand-cancel'))

      // Test PLANNING with empty topic fallback
      const emptyPlan: CourseState = { ...createInitialCourseState(), phase: 'PLANNING', planningTopic: '' }
      view.rerender(createElement(CourseStageView, { projection: emptyPlan, t }))
      expect(view.getByTestId('course-planning-card').textContent).toContain(en['tab.title'])

      // Test PAUSED_QA with no refId and no resumeCursor.beatId
      const qaBase: CourseState = {
        ...transitionCourseState(emptyTeach, {
          type: 'RAISE_HAND',
          qaSessionId: SessionId('qa-no-ref'),
          anchor: { pane: 'math', excerpt: 'excerpt-only' },
          audioOffsetMs: 0,
        }).state,
      }
      view.rerender(createElement(CourseStageView, { projection: qaBase, t }))
      expect(view.getByTestId('course-qa-overlay')).toBeTruthy()

      // Test COMPLETED new-course menu item + IDLE with lastSummary
      const doneState = transitionCourseState(emptyTeach, { type: 'COMPLETE_COURSE', summary: 'All done.' }).state
      view.rerender(createElement(CourseStageView, {
        projection: doneState,
        onStartCourse: vi.fn(),
        t,
      }))
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['stage.newCourse'] }))
      expect(view.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('idle')

      // Test dynamic stage split-vertical + moduleId navigationRequest + handleSelectDynamicModule
      let dynSplit = transitionCourseState(createInitialCourseState(), { type: 'START_INSTANT_TEACHING', topic: 'Dyn' }).state
      dynSplit = transitionCourseState(dynSplit, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: { beatId: 'b1', moduleId: 'd1', kind: 'canvas', title: 'D1', markdown: 'hi' },
      }).state
      dynSplit = transitionCourseState(dynSplit, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: { beatId: 'b1', moduleId: 'd2', kind: 'canvas', title: 'D2', markdown: 'yo', keepExisting: true },
      }).state
      dynSplit = transitionCourseState(dynSplit, {
        type: 'STAGE_MUTATION',
        tool: 'stage_layout',
        payload: { beatId: 'b1', layout: 'split-vertical', activeModuleIds: ['d1', 'd2'] } as never,
      }).state
      view.rerender(createElement(CourseStageView, {
        projection: dynSplit,
        navigationRequest: { revision: 2, params: { moduleId: 'd2', beatId: 'missing' } },
        t,
      }))
      expect(view.getByTestId('course-dynamic-stage').getAttribute('data-stage-layout')).toBe('split-vertical')

      // Test IDLE with lastSummary when initialSourcePreference='live'
      const idleSummaryView = render(createElement(CourseStageView, {
        initialSourcePreference: 'live',
        projection: { ...createInitialCourseState(), lastSummary: 'Finished previously' },
        t,
      }))
      expect(idleSummaryView.getByTestId('course-completed-banner').textContent).toContain('Finished previously')
      idleSummaryView.unmount()

      view.unmount()
    } finally {
      clickSpy.mockRestore()
      if (origClipboard !== undefined) Object.defineProperty(globalThis.navigator, 'clipboard', origClipboard)
      if (origCreateObjectUrl !== undefined) Object.defineProperty(URL, 'createObjectURL', origCreateObjectUrl)
      if (origRevokeObjectUrl !== undefined) Object.defineProperty(URL, 'revokeObjectURL', origRevokeObjectUrl)
      channel.restore()
    }
  })

  it('covers remaining CourseStage branches: clientWidth>0, controlled autoplay silent, TTS pause/resume/complete, empty script QA, dock math/code fallbacks, keyboard edge guards, navigation beatId/excerpt, pedagogy close, co-study reject, dynamic tab select', async () => {
    const channel = installFakeMessageChannel()
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    const origSpeechSynth = Object.getOwnPropertyDescriptor(window, 'speechSynthesis')
    const origUtt = Object.getOwnPropertyDescriptor(globalThis, 'SpeechSynthesisUtterance')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { value: 520, configurable: true })

    try {
      // 1. Autoplay blocked banner triggered cleanly before aborting; controlled voiceEnabled + onVoiceEnabledChange
      const blockedCtx = {
        state: 'suspended' as AudioContextState,
        currentTime: 0,
        destination: {},
        createBuffer: (_c: number, len: number, sr: number) => ({ duration: len / sr, getChannelData: () => new Float32Array(len) }),
        createBufferSource: () => ({ buffer: null, connect: () => {}, start: () => {}, stop: () => {}, addEventListener: () => {} }),
        resume: () => Promise.reject(new Error('blocked by browser')),
        suspend: () => Promise.resolve(),
        close: () => Promise.resolve(),
      }
      const blockedOut = new CourseAudioOutput({ createContext: () => blockedCtx })
      const ac = new AbortController()
      const pendingPlay = blockedOut.playPcmBuffer(new Uint8Array(8), 24_000, 100, ac.signal)
      await new Promise(r => setTimeout(r, 10))
      ac.abort()
      await pendingPlay.finished.catch(() => {})

      const onVoiceChange = vi.fn()
      const singleBeatScript: MockCourseScript = {
        courseId: 'mock-one',
        title: 'Single Beat',
        subtitle: 'Sub',
        beats: [{ beatId: 'o1', title: 'Only', spokenScript: 'One beat.', durationMs: 1, actions: [] }],
      }
      const pendingDeferred = Promise.withResolvers<undefined>()
      let finishImmediately = false
      const controllablePlayer: TtsPlaybackEngine = {
        play: () => ({
          finished: finishImmediately ? Promise.resolve() : pendingDeferred.promise,
          pause: () => {},
          resume: () => {},
          cancel: () => {},
        }),
      }
      const silentBackend: TtsBackend = {
        kind: 'silent-timer',
        isAvailable: () => true,
        synthesize: () => Promise.resolve({ kind: 'silent', durationMs: 1, backend: 'silent-timer' }),
      }

      const view = render(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: singleBeatScript,
        audioOutput: blockedOut,
        ttsBackend: silentBackend,
        ttsPlayer: controllablePlayer,
        voiceEnabled: true,
        onVoiceEnabledChange: onVoiceChange,
        t,
      }))

      // Autoplay banner visible: unlock and silent fallback (controlled voiceEnabled=true)
      await waitFor(() => {
        expect(view.getByTestId('course-autoplay-unlock')).toBeTruthy()
      })
      fireEvent.click(view.getByTestId('course-autoplay-unlock'))
      fireEvent.click(view.getByTestId('course-autoplay-silent'))
      expect(onVoiceChange).toHaveBeenCalledWith(false)
      // Toggle voice button while voiceEnabled is controlled
      fireEvent.click(view.getByRole('button', { name: en['stage.voiceOn'] }))
      expect(onVoiceChange).toHaveBeenCalledTimes(2)

      // Mock play -> pause -> resume -> cancel raise-hand while playing -> Space pause
      // -> steering chip -> pedagogy menu Escape -> Exit demo while playing
      const mockRoot = view.getByTestId('course-stage-root')
      fireEvent.click(view.getByRole('button', { name: en['stage.play'] }))
      await new Promise(r => setTimeout(r, 10))
      fireEvent.click(view.getByRole('button', { name: en['stage.pause'] }))
      fireEvent.click(view.getByRole('button', { name: en['stage.play'] }))
      fireEvent.click(view.getByTestId('course-view-tab-audio'))
      fireEvent.click(view.getByTestId('course-multiview-audio').querySelector('button')!)
      fireEvent.click(view.getByTestId('course-view-tab-theater'))
      fireEvent.click(view.getByRole('button', { name: en['stage.play'] }))
      fireEvent.keyDown(mockRoot, { key: ' ', code: 'Space' })
      fireEvent.click(view.getByRole('button', { name: en['stage.play'] }))
      fireEvent.click(view.getByTestId('course-raise-hand-button'))
      // Keyboard ignored while pendingRaiseHand !== null
      fireEvent.keyDown(mockRoot, { key: 't' })
      fireEvent.click(view.getByTestId('course-raise-hand-cancel'))
      // Steering in mock mode & pedagogy menu Escape close
      fireEvent.click(view.getByTestId('course-steer-faster'))
      fireEvent.click(view.getByTestId('course-pedagogy-mode-button'))
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
      // Unhandled key & 'f' without onToggleFullscreen
      fireEvent.keyDown(mockRoot, { key: 'z' })
      fireEvent.keyDown(mockRoot, { key: 'f' })
      // Exit demo while playing
      fireEvent.click(view.getByTestId('course-more-menu-button'))
      fireEvent.click(view.getByRole('menuitem', { name: en['stage.exitDemo'] }))
      view.unmount()

      // 2. Autoplay silent fallback with uncontrolled voiceEnabled=true + mock queue completion
      finishImmediately = true
      const blockedOut2 = new CourseAudioOutput({ createContext: () => blockedCtx })
      const ac2 = new AbortController()
      const p2 = blockedOut2.playPcmBuffer(new Uint8Array(8), 24_000, 100, ac2.signal)
      await new Promise(r => setTimeout(r, 10))
      ac2.abort()
      await p2.finished.catch(() => {})
      const completeView = render(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: singleBeatScript,
        audioOutput: blockedOut2,
        ttsBackend: silentBackend,
        ttsPlayer: controllablePlayer,
        initialVoiceEnabled: true,
        t,
      }))
      await waitFor(() => {
        expect(completeView.getByTestId('course-autoplay-silent')).toBeTruthy()
      })
      fireEvent.click(completeView.getByTestId('course-autoplay-silent'))
      fireEvent.click(completeView.getByRole('button', { name: en['stage.play'] }))
      await new Promise(r => setTimeout(r, 400))
      completeView.unmount()

      // 2b. Autoplay silent fallback when voiceEnabled is already false
      const blockedOut3 = new CourseAudioOutput({ createContext: () => blockedCtx })
      const ac3 = new AbortController()
      const p3 = blockedOut3.playPcmBuffer(new Uint8Array(8), 24_000, 100, ac3.signal)
      await new Promise(r => setTimeout(r, 10))
      ac3.abort()
      await p3.finished.catch(() => {})
      const mutedAutoplayView = render(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: singleBeatScript,
        audioOutput: blockedOut3,
        ttsBackend: silentBackend,
        ttsPlayer: controllablePlayer,
        initialVoiceEnabled: false,
        t,
      }))
      await waitFor(() => {
        expect(mutedAutoplayView.getByTestId('course-autoplay-silent')).toBeTruthy()
      })
      fireEvent.click(mutedAutoplayView.getByTestId('course-autoplay-silent'))
      mutedAutoplayView.unmount()
      blockedOut.dispose()
      blockedOut2.dispose()
      blockedOut3.dispose()

      // 3. Empty mock script (0 beats): displayMockIndex=0, spokenScript=null, Space/Arrows/t no-op, QA without resume beatId
      const emptyScript: MockCourseScript = { courseId: 'empty', title: 'Empty', subtitle: '', beats: [] }
      const emptyView = render(createElement(CourseStageView, {
        initialSourcePreference: 'mock',
        script: emptyScript,
        initialVoiceEnabled: false,
        t,
      }))
      const emptyRoot = emptyView.getByTestId('course-stage-root')
      fireEvent.keyDown(emptyRoot, { key: ' ', code: 'Space' })
      fireEvent.keyDown(emptyRoot, { key: 'ArrowLeft' })
      fireEvent.keyDown(emptyRoot, { key: 'ArrowRight' })
      fireEvent.keyDown(emptyRoot, { key: 't' })
      fireEvent.click(emptyView.getByTestId('course-raise-hand-button'))
      fireEvent.click(emptyView.getByTestId('course-qa-intent-explain'))
      expect(emptyView.getByTestId('course-qa-overlay')).toBeTruthy()
      emptyView.unmount()

      // 4. Live edge cases: queueComplete, stale raiseHand reject, dock math/code fallbacks, browserSpeechAvailable partial,
      //    readout matching simParams key, navigation beatId matching + excerpt during planning,
      //    co-study reject, dynamic tab click, keyboard guards
      Object.defineProperty(window, 'speechSynthesis', { value: {}, configurable: true })
      Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { value: undefined, configurable: true })
      const liveState = buildFullMultiBeatState()
      const staleRaise1 = Promise.withResolvers<boolean>()
      const onRaiseHand = vi.fn()
        .mockImplementationOnce(() => staleRaise1.promise)
        .mockResolvedValueOnce(true)
      const onShareReject = vi.fn(() => Promise.reject(new Error('share boom')))

      const liveView = render(createElement(CourseStageView, {
        projection: liveState,
        skipHistoricalOnAttach: false,
        ttsBackend: silentBackend,
        ttsPlayer: controllablePlayer,
        coStudyStatus: { available: true, activeShares: [] },
        onShareCoStudy: onShareReject,
        onRaiseHand,
        navigationRequest: { revision: 1, params: { beatId: 'b1' } },
        t,
      }))

      // Wait for live queue completion; test ArrowLeft on first beat & ArrowRight on last beat
      await new Promise(r => setTimeout(r, 400))
      liveView.rerender(createElement(CourseStageView, {
        projection: liveState,
        skipHistoricalOnAttach: false,
        ttsBackend: silentBackend,
        ttsPlayer: controllablePlayer,
        coStudyStatus: { available: true, activeShares: [] },
        onShareCoStudy: onShareReject,
        onRaiseHand,
        navigationRequest: { revision: 2, params: { beatId: 'no-such-beat' } },
        t,
      }))
      const liveRoot = liveView.getByTestId('course-stage-root')
      fireEvent.keyDown(liveRoot, { key: 'ArrowLeft' })
      fireEvent.keyDown(liveRoot, { key: 'ArrowRight' })
      fireEvent.keyDown(liveRoot, { key: 'ArrowRight' })
      fireEvent.keyDown(liveRoot, { key: 'ArrowLeft' })
      fireEvent.keyDown(liveRoot, { key: 'ArrowLeft' })

      // Co-study share rejects cleanly
      fireEvent.click(liveView.getByTestId('course-costudy-share-btn'))
      await act(async () => {
        fireEvent.click(liveView.getByTestId('course-costudy-confirm'))
      })

      // Sim telemetry readout with key already in simParams
      const { nonce } = handshakeSimIframe(liveView.container, 'sim-wave', channel)
      act(() => {
        channel.getLastPort1()?.onmessage?.(new MessageEvent('message', {
          data: {
            protocol: SIM_PROTOCOL,
            simId: 'sim-wave',
            nonce,
            seq: 2,
            type: 'TELEMETRY_SNAPSHOT',
            params: { freq: 2 },
            readouts: { freq: 2 },
          },
        }))
      })

      // Stale raiseHand rejection (seq superseded by second raiseHand)
      fireEvent.click(liveView.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(liveView.getByTestId('course-qa-intent-explain'))
      })
      fireEvent.click(liveView.getByTestId('course-raise-hand-button'))
      await act(async () => {
        fireEvent.click(liveView.getByTestId('course-qa-intent-explain'))
      })
      staleRaise1.reject(new Error('stale'))
      await act(async () => { await Promise.resolve() })
      // Dismiss live qaNoticeBanner (handleDismissQa live path)
      const qaDismissBtn = liveView.queryByRole('button', { name: en['stage.qaDismiss'] })
      if (qaDismissBtn !== null) fireEvent.click(qaDismissBtn)

      // Dock math fallback (no highlightedStepId) & code fallback (highlightLines past EOF)
      const unhighlightedMath: CourseState = {
        ...liveState,
        activePane: 'math',
        math: { ...liveState.math, highlightedStepId: null },
        code: {
          activeFilePath: 'wave.py',
          files: {
            'wave.py': { ...liveState.code.files['wave.py']!, highlightLines: [99] },
          },
        },
      }
      liveView.rerender(createElement(CourseStageView, { projection: unhighlightedMath, t }))
      fireEvent.click(liveView.getByTestId('course-raise-hand-button'))
      fireEvent.click(liveView.getByTestId('course-raise-hand-cancel'))
      liveView.rerender(createElement(CourseStageView, { projection: { ...unhighlightedMath, activePane: 'code' }, t }))
      fireEvent.click(liveView.getByTestId('course-raise-hand-button'))
      fireEvent.click(liveView.getByTestId('course-raise-hand-cancel'))

      // Dynamic stage focus tab click (handleSelectDynamicModule)
      let dynFocus = transitionCourseState(createInitialCourseState(), { type: 'START_INSTANT_TEACHING', topic: 'DynTab' }).state
      dynFocus = transitionCourseState(dynFocus, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: { beatId: 'b1', moduleId: 'm1', kind: 'canvas', title: 'M1', markdown: 'one' },
      }).state
      dynFocus = transitionCourseState(dynFocus, {
        type: 'STAGE_MUTATION',
        tool: 'stage_present',
        payload: { beatId: 'b1', moduleId: 'm2', kind: 'canvas', title: 'M2', markdown: 'two', keepExisting: true },
      }).state
      dynFocus = transitionCourseState(dynFocus, {
        type: 'STAGE_MUTATION',
        tool: 'stage_layout',
        payload: { beatId: 'b1', layout: 'focus', activeModuleIds: ['m1'] } as never,
      }).state
      liveView.rerender(createElement(CourseStageView, { projection: dynFocus, t }))
      fireEvent.click(liveView.container.querySelector('[data-module-tab="m2"]')!)

      // Live Space when totalFrames === 0 + pendingSelectionExcerpt while planning & while activeQaOpen
      const planningState = transitionCourseState(createInitialCourseState(), { type: 'START_PLANNING', topic: 'PlanNav' }).state
      liveView.rerender(createElement(CourseStageView, {
        projection: planningState,
        navigationRequest: { revision: 2, params: { pendingSelectionExcerpt: 'ignored while planning' } },
        t,
      }))
      const zeroFrameTeach = transitionCourseState(planningState, {
        type: 'COMMIT_OUTLINE',
        courseId: 'c-zero',
        title: 'Zero',
        beatsCount: 1,
      }).state
      const qaNavState = transitionCourseState(zeroFrameTeach, {
        type: 'RAISE_HAND',
        qaSessionId: SessionId('qa-nav-ign'),
        anchor: { pane: 'math', excerpt: 'x' },
        audioOffsetMs: 0,
      }).state
      liveView.rerender(createElement(CourseStageView, {
        projection: qaNavState,
        navigationRequest: { revision: 3, params: { pendingSelectionExcerpt: 'ignored while qa' } },
        t,
      }))
      liveView.rerender(createElement(CourseStageView, { projection: zeroFrameTeach, t }))
      fireEvent.keyDown(liveView.getByTestId('course-stage-root'), { key: ' ', code: 'Space' })
      liveView.unmount()
    } finally {
      if (origClientWidth !== undefined) Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth)
      if (origSpeechSynth !== undefined) Object.defineProperty(window, 'speechSynthesis', origSpeechSynth)
      else Reflect.deleteProperty(window, 'speechSynthesis')
      if (origUtt !== undefined) Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', origUtt)
      else Reflect.deleteProperty(globalThis, 'SpeechSynthesisUtterance')
      channel.restore()
    }
  })
})
