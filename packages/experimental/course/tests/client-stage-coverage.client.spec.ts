// @vitest-environment jsdom
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { ConversationContentProps, ConversationViewsProps } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { en, type NS } from '../src/client/locales.ts'
import { SIM_PROTOCOL, SIM_HANDSHAKE_TIMEOUT_MS } from '../src/sim-protocol.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import { CodeStage } from '../src/client/stage/CodeStage.tsx'
import { CourseQaConversation, CourseStageTabTitle } from '../src/client/stage/CourseSlotViews.tsx'
import { CourseStageTab, CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { MathBoard } from '../src/client/stage/MathBoard.tsx'
import { QaOverlay } from '../src/client/stage/QaOverlay.tsx'
import { SimStage } from '../src/client/stage/SimStage.tsx'
import type { CourseStageRemoteActions } from '../src/client/qa-live-session.ts'
import type { CodeFileState, CourseState, CourseTtsStatus, MathStep, SimStageState } from '../src/types.ts'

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

describe('Client stage React component coverage', () => {
  it('covers MathBoard empty, derived steps, card click, and ask button click', () => {
    const onSelectStep = vi.fn()
    const onAskStep = vi.fn()
    const emptyView = render(createElement(MathBoard, {
      steps: [],
      highlightedStepId: null,
      onSelectStep,
      onAskStep,
      t,
    }))
    expect(emptyView.getByText(en['math.empty'])).toBeTruthy()
    emptyView.unmount()

    const steps: readonly MathStep[] = [
      { stepId: 's1', beatId: 'b1', latex: 'F = -kx', label: 'Hooke law', displayMode: true, derivedFrom: [] },
      { stepId: 's2', beatId: 'b1', latex: '\\omega = \\sqrt{k/m}', displayMode: true, derivedFrom: ['s1'] },
    ]
    const view = render(createElement(MathBoard, {
      steps,
      highlightedStepId: 's2',
      onSelectStep,
      onAskStep,
      t,
    }))
    const card = view.container.querySelector('[data-step-id="s1"]')
    expect(card).toBeTruthy()
    if (card !== null) fireEvent.click(card)
    expect(onSelectStep).toHaveBeenCalledWith('s1')
    expect(onAskStep).toHaveBeenCalledWith(steps[0])

    const askButtons = view.getAllByRole('button', { name: en['math.askStep'] })
    const secondBtn = askButtons[1]
    expect(secondBtn).toBeTruthy()
    if (secondBtn !== undefined) fireEvent.click(secondBtn)
    expect(onSelectStep).toHaveBeenCalledWith('s2')
    expect(onAskStep).toHaveBeenCalledWith(steps[1])
  })

  it('covers CourseQaConversation and CourseStageTabTitle', async () => {
    const capturedProps: ConversationContentProps[] = []
    const renderSlot = vi.fn(() => createElement('div', { 'data-testid': 'chat-view' }))
    const renderFactorySlot = vi.fn(
      (
        _name: string,
        props: ConversationContentProps,
        options?: { readonly slots?: { readonly views?: (viewProps: ConversationViewsProps) => unknown } },
      ) => {
        capturedProps.push(props)
        options?.slots?.views?.({ renderSlot } as never)
        return createElement('div', { 'data-testid': 'conv-factory', 'data-phase': props.phase })
      },
    )

    const qaLoading = render(createElement(CourseQaConversation, {
      useSession: (selector: (s: { openState: string }) => unknown) => selector({ openState: 'loading' }),
      renderFactorySlot,
    } as never))
    expect(qaLoading.getByTestId('conv-factory').getAttribute('data-phase')).toBe('settling')
    await capturedProps[0]?.onWorkspaceSelected?.('ws-1' as never, {} as never)
    expect(renderSlot).toHaveBeenCalledWith('conversation.session', { view: 'chat' })
    qaLoading.unmount()

    const qaActive = render(createElement(CourseQaConversation, {
      useSession: (selector: (s: { openState: string }) => unknown) => selector({ openState: 'ready' }),
      renderFactorySlot,
    } as never))
    expect(qaActive.getByTestId('conv-factory').getAttribute('data-phase')).toBe('active')
    qaActive.unmount()

    // CourseStageTabTitle: idle fallback, planning topic, and committed outline title
    const idleTitle = render(createElement(CourseStageTabTitle, {
      useProjection: () => createInitialCourseState(),
      t,
    } as never))
    expect(idleTitle.container.textContent).toContain(en['tab.title'])
    idleTitle.unmount()

    const planning = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Wave Optics',
    }).state
    const planTitle = render(createElement(CourseStageTabTitle, {
      useProjection: () => planning,
      t,
    } as never))
    expect(planTitle.container.textContent).toContain('Wave Optics')
    planTitle.unmount()

    const teaching = transitionCourseState(planning, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-1',
      title: 'Interference Lab',
      beatsCount: 3,
    }).state
    const teachTitle = render(createElement(CourseStageTabTitle, {
      useProjection: () => teaching,
      t,
    } as never))
    expect(teachTitle.container.textContent).toContain('Interference Lab')
  })

  it('covers CodeStage multi-file tabs, annotations, runOutput stderr/stdout, and incremental patch', async () => {
    const onSelectFile = vi.fn()
    const onAskLine = vi.fn()
    const fileA: CodeFileState = {
      filePath: 'main.py',
      language: 'python',
      content: 'x = 1\ny = 2',
      revision: 1,
      highlightLines: [1],
      lastAnnotations: [{ line: 1, text: 'init x' }],
      runOutput: { command: 'python main.py', stdout: 'ok', stderr: 'warn', exit_code: 1 },
    }
    const fileB: CodeFileState = {
      filePath: 'util.ts',
      language: 'typescript',
      content: 'export const n = 3',
      revision: 1,
      highlightLines: [],
      lastAnnotations: [],
      runOutput: null,
    }
    const view = render(createElement(CodeStage, {
      files: { 'main.py': fileA, 'util.ts': fileB },
      activeFilePath: 'main.py',
      latestPatch: null,
      onSelectFile,
      onAskLine,
      t,
    }))
    await waitFor(() => {
      expect(view.container.querySelector('.cm-content')).toBeTruthy()
    })
    expect(view.container.textContent).toContain('init x')
    expect(view.container.textContent).toContain('warn')
    fireEvent.click(view.getByRole('tab', { name: 'util.ts' }))
    expect(onSelectFile).toHaveBeenCalledWith('util.ts')

    // Rerender with +1 revision incremental patch, then switch to util.ts (javascript/ts language branch)
    const fileARev2: CodeFileState = { ...fileA, content: 'x = 10\ny = 2', revision: 2 }
    view.rerender(createElement(CodeStage, {
      files: { 'main.py': fileARev2, 'util.ts': fileB },
      activeFilePath: 'main.py',
      latestPatch: { filePath: 'main.py', revision: 2, changes: [{ from: 4, to: 5, insert: '10' }] },
      onSelectFile,
      onAskLine,
      t,
    }))
    view.rerender(createElement(CodeStage, {
      files: { 'main.py': fileARev2, 'util.ts': fileB },
      activeFilePath: 'util.ts',
      latestPatch: null,
      onSelectFile,
      onAskLine,
      t,
    }))

    // Cover tsx, js, jsx, unknown language, exitOk, noOutput, and click-a-line -> onAskLine
    const posSpy = vi.spyOn(EditorView.prototype, 'posAtCoords').mockReturnValue(1)
    try {
      const langs: readonly [string, CodeFileState['runOutput']][] = [
        ['tsx', { stdout: 'hello', stderr: '', exit_code: 0 }],
        ['js', { stdout: '', stderr: '', exit_code: 0 }],
        ['jsx', null],
        ['rust', null],
      ]
      for (const [lang, runOutput] of langs) {
        const f: CodeFileState = {
          filePath: `sample.${lang}`,
          language: lang,
          content: 'line1\nline2',
          revision: 1,
          highlightLines: [1, 99],
          lastAnnotations: [],
          runOutput,
        }
        view.rerender(createElement(CodeStage, {
          files: { [f.filePath]: f },
          activeFilePath: f.filePath,
          latestPatch: null,
          onSelectFile,
          onAskLine,
          t,
        }))
      }
      const cmContent = view.container.querySelector('.cm-content')
      expect(cmContent).toBeTruthy()
      if (cmContent !== null) fireEvent.click(cmContent, { clientX: 5, clientY: 5 })
      const askLineBtn = view.getByText(t('code.askLine', { line: '1' }))
      fireEvent.click(askLineBtn)
      expect(onAskLine).toHaveBeenCalledWith('sample.rust', 1, 'line1')
    } finally {
      posSpy.mockRestore()
    }
  })

  it('covers SimStage handshake, controls (slider/toggle/select), telemetry, actions, error, and timeout reload', () => {
    const onParamsChange = vi.fn()
    const onAskSim = vi.fn()
    const onReadoutsChange = vi.fn()

    const sim: SimStageState = {
      simId: 'sim-pendulum',
      beatId: 'b1',
      title: 'Pendulum Lab',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
      controls: [
        { kind: 'slider', name: 'L', label: 'Length', unit: 'm', min: 1, max: 5, step: 0.5, default_value: 2 },
        { kind: 'toggle', name: 'trail', label: 'Trail', default_value: true },
        { kind: 'select', name: 'mode', label: 'Mode', options: ['small', 'full'], default_value: 'small' },
      ],
      params: { L: 2, trail: true, mode: 'small' },
      autoPlay: true,
      aspectRatio: '4:3',
      mountRevision: 1,
    }

    // Intercept MessageChannel so we can simulate iframe port2 cleanly in jsdom
    const postedToPort1: unknown[] = []
    interface FakePort {
      onmessage: ((ev: MessageEvent) => void) | null
      start: () => void
      close: () => void
      postMessage: (data: unknown) => void
    }
    let lastPort1: FakePort | null = null
    class FakeMessageChannel {
      port1: FakePort
      port2: FakePort
      constructor() {
        const p1: FakePort = {
          onmessage: null,
          start: () => {},
          close: () => {},
          postMessage(data) { postedToPort1.push(data) },
        }
        const p2: FakePort = {
          onmessage: null,
          start: () => {},
          close: () => {},
          postMessage(data) { p1.onmessage?.(new MessageEvent('message', { data })) },
        }
        this.port1 = p1
        this.port2 = p2
        lastPort1 = p1
      }
    }
    const origChannel = globalThis.MessageChannel
    Object.assign(globalThis, { MessageChannel: FakeMessageChannel })

    try {
      document.documentElement.setAttribute('data-theme', 'dark')
      document.documentElement.style.setProperty('--dsw-surface-base', '#111111')

      const view = render(createElement(SimStage, {
        sim,
        params: sim.params,
        onParamsChange,
        onAskSim,
        onReadoutsChange,
        t,
      }))

      // Cover 1:1 and 16:9 aspectClass branches
      view.rerender(createElement(SimStage, {
        sim: { ...sim, aspectRatio: '1:1' },
        params: sim.params,
        onParamsChange,
        onAskSim,
        onReadoutsChange,
        t,
      }))
      view.rerender(createElement(SimStage, {
        sim: { ...sim, aspectRatio: '16:9' },
        params: sim.params,
        onParamsChange,
        onAskSim,
        onReadoutsChange,
        t,
      }))

      const iframe = view.container.querySelector('iframe')
      expect(iframe).toBeTruthy()
      const srcDoc = iframe?.getAttribute('srcdoc') ?? ''
      const nonceMatch = /"nonce":"([0-9a-f]+)"/.exec(srcDoc)
      const nonce = nonceMatch?.[1] ?? ''
      expect(nonce.length).toBeGreaterThan(0)

      const fakeIframeWin = { postMessage: vi.fn() }
      if (iframe !== null) {
        Object.defineProperty(iframe, 'contentWindow', { value: fakeIframeWin, configurable: true })
      }

      // 1. SIM_READY over window -> triggers HOST_INIT + MessageChannel upgrade
      act(() => {
        const readyEv = new Event('message')
        Object.defineProperties(readyEv, {
          origin: { value: 'null' },
          source: { value: fakeIframeWin },
          data: {
            value: {
              protocol: SIM_PROTOCOL,
              simId: sim.simId,
              nonce,
              seq: 0,
              type: 'SIM_READY',
              capabilities: { renderer: 'canvas', supportsStep: true },
            },
          },
        })
        window.dispatchEvent(readyEv)
      })
      expect(fakeIframeWin.postMessage).toHaveBeenCalled()
      expect(lastPort1).not.toBeNull()

      // 2. SIM_INIT_ACK -> status becomes 'running'
      act(() => {
        lastPort1?.onmessage?.(new MessageEvent('message', {
          data: { protocol: SIM_PROTOCOL, simId: sim.simId, nonce, seq: 1, type: 'SIM_INIT_ACK', appliedParams: sim.params },
        }))
      })
      expect(view.container.textContent).toContain(en['sim.statusRunning'])

      // 3. PARAM_CHANGE + TELEMETRY_SNAPSHOT from iframe
      act(() => {
        lastPort1?.onmessage?.(new MessageEvent('message', {
          data: {
            protocol: SIM_PROTOCOL,
            simId: sim.simId,
            nonce,
            seq: 2,
            type: 'PARAM_CHANGE',
            params: { L: 3 },
            source: 'canvas-interaction',
          },
        }))
        lastPort1?.onmessage?.(new MessageEvent('message', {
          data: {
            protocol: SIM_PROTOCOL,
            simId: sim.simId,
            nonce,
            seq: 3,
            type: 'TELEMETRY_SNAPSHOT',
            params: { L: 3 },
            readouts: { T: '2.8s' },
          },
        }))
      })
      expect(onParamsChange).toHaveBeenCalledWith({ L: 3 })
      expect(onReadoutsChange).toHaveBeenCalledWith({ T: '2.8s' })
      expect(view.container.textContent).toContain('T: 2.8s')

      // 4. Interact with slider, toggle, select, Pause/Play, Step, Reset, AskSim
      const rangeInput = view.container.querySelector('input[type="range"]')
      if (rangeInput !== null) fireEvent.change(rangeInput, { target: { value: '4' } })
      const checkbox = view.container.querySelector('input[type="checkbox"]')
      if (checkbox !== null) fireEvent.click(checkbox)
      const select = view.container.querySelector('select')
      if (select !== null) fireEvent.change(select, { target: { value: 'full' } })

      fireEvent.click(view.getByRole('button', { name: en['sim.pause'] }))
      fireEvent.click(view.getByRole('button', { name: en['sim.play'] }))
      fireEvent.click(view.getByRole('button', { name: en['sim.step'] }))
      fireEvent.click(view.getByRole('button', { name: en['sim.reset'] }))
      fireEvent.click(view.getByRole('button', { name: en['sim.askSim'] }))
      expect(onAskSim).toHaveBeenCalled()
      expect(postedToPort1.length).toBeGreaterThan(0)

      // 5. Non-fatal + fatal SIM_ERROR + invalid port/window messages + Reload button
      act(() => {
        const badWindowEv = new Event('message')
        Object.defineProperties(badWindowEv, {
          origin: { value: 'https://evil.example' },
          source: { value: fakeIframeWin },
          data: { value: { bad: true } },
        })
        window.dispatchEvent(badWindowEv)
        const ackOverWindowEv = new Event('message')
        Object.defineProperties(ackOverWindowEv, {
          origin: { value: 'null' },
          source: { value: fakeIframeWin },
          data: {
            value: {
              protocol: SIM_PROTOCOL,
              simId: sim.simId,
              nonce,
              seq: 4,
              type: 'SIM_ERROR',
              phase: 'runtime',
              message: 'mild warning',
              fatal: false,
            },
          },
        })
        window.dispatchEvent(ackOverWindowEv)
        lastPort1?.onmessage?.(new MessageEvent('message', { data: { invalid: true } }))
        lastPort1?.onmessage?.(new MessageEvent('message', {
          data: {
            protocol: SIM_PROTOCOL,
            simId: sim.simId,
            nonce,
            seq: 5,
            type: 'SIM_ERROR',
            phase: 'runtime',
            message: 'NaN energy',
            fatal: true,
          },
        }))
      })
      expect(view.container.textContent).toContain('NaN energy')
      fireEvent.click(view.getByRole('button', { name: en['sim.reload'] }))
      expect(view.container.textContent).toContain(en['sim.statusConnecting'])
      view.unmount()

      // 6. Handshake timeout path -> 'timeout' status
      vi.useFakeTimers()
      const timeoutView = render(createElement(SimStage, {
        sim: { ...sim, simId: 'sim-timeout', mountRevision: 2 },
        params: sim.params,
        onParamsChange,
        onAskSim,
        t,
      }))
      act(() => {
        vi.advanceTimersByTime(SIM_HANDSHAKE_TIMEOUT_MS + 50)
      })
      expect(timeoutView.container.textContent).toContain(en['sim.statusTimeout'])
      timeoutView.unmount()
    } finally {
      document.documentElement.removeAttribute('data-theme')
      document.documentElement.style.removeProperty('--dsw-surface-base')
      Object.assign(globalThis, { MessageChannel: origChannel })
    }
  })

  it('covers QaOverlay mock form submission and CourseStageView controls & checkpoints', async () => {
    const onSubmitQuestion = vi.fn()
    const onBackToClass = vi.fn()
    const qaView = render(createElement(QaOverlay, {
      qaSessionId: 'qa-mock-1',
      contextTitle: 'Hooke law',
      serializedContext: 'F = -kx',
      question: 'Why minus?',
      answerStatus: 'idle',
      answerText: '',
      resumeBeatLabel: 'Beat 1',
      onSubmitQuestion,
      onBackToClass,
      t,
    }))
    const input = qaView.getByRole('textbox')
    fireEvent.change(input, { target: { value: '  New follow-up  ' } })
    fireEvent.click(qaView.getByRole('button', { name: en['qa.askSubmit'] }))
    expect(onSubmitQuestion).toHaveBeenCalledWith('New follow-up')
    fireEvent.click(qaView.getByRole('button', { name: en['qa.backToClass'] }))
    expect(onBackToClass).toHaveBeenCalledWith(undefined)
    qaView.unmount()

    // CourseStageView in Mock mode: layout tabs, pane switching, mock controls, voice toggle, mock QA flow
    const onVoiceChange = vi.fn()
    const mockView = render(createElement(CourseStageView, {
      initialVoiceEnabled: false,
      onVoiceEnabledChange: onVoiceChange,
      t,
    }))
    fireEvent.click(mockView.getByText(en['stage.layoutTabs']))
    const codeTab = mockView.container.querySelector('[role="tab"]:nth-child(2)')
    if (codeTab !== null) fireEvent.click(codeTab)
    fireEvent.click(mockView.getByText(en['stage.layoutSplit']))
    fireEvent.click(mockView.getByText(en['stage.nextBeat']))
    fireEvent.click(mockView.getByText(en['stage.prevBeat']))
    fireEvent.click(mockView.getByText(en['stage.play']))
    fireEvent.click(mockView.getByText(en['stage.reset']))
    fireEvent.click(mockView.getByText(en['stage.voiceOff']))
    expect(onVoiceChange).toHaveBeenCalledWith(true)

    // Open mock QA by clicking first math ask button, then close
    const askBtns = mockView.getAllByText(en['math.askStep'])
    const firstAsk = askBtns[0]
    if (firstAsk !== undefined) fireEvent.click(firstAsk)
    expect(mockView.getByTestId('course-qa-overlay')).toBeTruthy()
    fireEvent.click(mockView.getByText(en['qa.backToClass']))
    mockView.unmount()

    // CourseStageView in Live mode: single_choice checkpoint + predict_sim checkpoint + remote error dismiss + Mock toggle
    const sPlan = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Oscillators',
    }).state
    const sTeach = transitionCourseState(sPlan, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-cp',
      title: 'Oscillators',
      beatsCount: 2,
    }).state
    const sSim = transitionCourseState(sTeach, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload: {
        beatId: 'b1',
        simId: 'sim-1',
        title: 'Sim',
        renderer: 'canvas',
        htmlBundle: '<canvas></canvas>',
        controls: [{ kind: 'slider', name: 'k', label: 'K', min: 1, max: 10, step: 1, default_value: 4 }],
      },
    }).state
    const sCpChoice = transitionCourseState(sSim, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-choice',
      beatId: 'b1',
      kind: 'single_choice',
      question: 'Pick A or B',
      options: [{ id: 'A', label: 'Alpha' }, { id: 'B', label: 'Beta' }],
      allowSkip: true,
    }).state

    const onSubmitCp = vi.fn(() => Promise.resolve())
    const onSkipCp = vi.fn(() => Promise.resolve())
    const onDismissErr = vi.fn()
    const liveView = render(createElement(CourseStageView, {
      projection: sCpChoice,
      onSubmitCheckpoint: onSubmitCp,
      onSkipCheckpoint: onSkipCp,
      remoteError: 'Transient failure',
      onDismissRemoteError: onDismissErr,
      initialVoiceEnabled: false,
      t,
    }))
    fireEvent.click(liveView.getByText(en['stage.qaDismiss']))
    expect(onDismissErr).toHaveBeenCalled()
    fireEvent.click(liveView.getByText('Alpha'))
    await act(async () => {
      fireEvent.click(liveView.getByText(en['stage.checkpointSubmit']))
    })
    expect(onSubmitCp).toHaveBeenCalledWith('cp-choice', 'A', expect.any(Number))
    await act(async () => {
      fireEvent.click(liveView.getByText(en['stage.checkpointSkip']))
    })
    expect(onSkipCp).toHaveBeenCalledWith('cp-choice')

    // Rerender with predict_sim checkpoint + attach sim snapshot + draft submit
    const sCpPredict: CourseState = transitionCourseState(sSim, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-predict',
      beatId: 'b1',
      kind: 'predict_sim',
      question: 'Predict period change',
      allowSkip: false,
    }).state
    liveView.rerender(createElement(CourseStageView, {
      projection: sCpPredict,
      onSubmitCheckpoint: onSubmitCp,
      initialVoiceEnabled: false,
      t,
    }))
    fireEvent.click(liveView.getByText(en['stage.checkpointAttachSimSnapshot']))
    const textarea = liveView.container.querySelector('textarea')
    expect(textarea).toBeTruthy()
    if (textarea !== null) fireEvent.change(textarea, { target: { value: 'Period increases' } })
    await act(async () => {
      fireEvent.click(liveView.getByText(en['stage.checkpointSubmit']))
    })
    expect(onSubmitCp).toHaveBeenCalledWith('cp-predict', 'Period increases', expect.any(Number))

    // Switch Live -> Mock -> Live
    fireEvent.click(liveView.getByText(en['stage.switchToMock']))
    expect(liveView.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('mock')
    fireEvent.click(liveView.getByText(en['stage.switchToLive']))
    expect(liveView.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('live')
  })

  it('covers QaOverlay live retain races/summary editing and CourseStageTab full remote wiring', async () => {
    // 1. QaOverlay empty draft submit + pending retain abort-release & non-Error reject + manual summary edit
    const onSubmitEmpty = vi.fn()
    const onBack = vi.fn()
    const q1 = render(createElement(QaOverlay, {
      qaSessionId: 'qa-empty',
      contextTitle: 'Ctx',
      serializedContext: 'Body',
      question: '   ',
      answerStatus: 'idle',
      answerText: '',
      resumeBeatLabel: 'b1',
      onSubmitQuestion: onSubmitEmpty,
      onBackToClass: onBack,
      t,
    }))
    const form = q1.container.querySelector('form')
    if (form !== null) fireEvent.submit(form)
    expect(onSubmitEmpty).not.toHaveBeenCalled()
    q1.unmount()

    const releaseLate = vi.fn()
    const deferredRef = Promise.withResolvers<SessionReference>()
    const qAbort = render(createElement(QaOverlay, {
      qaSessionId: 'qa-abort',
      contextTitle: 'Ctx',
      serializedContext: 'Body',
      question: 'Q',
      answerStatus: 'streaming',
      answerText: '',
      resumeBeatLabel: 'b1',
      liveSession: {
        retainSession: () => deferredRef.promise,
        SessionProvider: ({ children }) => createElement('div', null, children),
        renderConversation: () => createElement('div', null, 'conv'),
      },
      onBackToClass: onBack,
      t,
    }))
    qAbort.unmount()
    deferredRef.resolve({ release: releaseLate } as never)
    await Promise.resolve()
    expect(releaseLate).toHaveBeenCalled()

    const qNonErr = render(createElement(QaOverlay, {
      qaSessionId: 'qa-nonerr',
      contextTitle: 'Ctx',
      serializedContext: 'Body',
      question: 'Q',
      answerStatus: 'streaming',
      answerText: '',
      resumeBeatLabel: 'b1',
      liveSession: {
        retainSession: () => Promise.reject(new Error('retain failed')),
        SessionProvider: ({ children }) => createElement('div', null, children),
        renderConversation: () => createElement('div', null, 'conv'),
      },
      onBackToClass: onBack,
      t,
    }))
    await act(async () => { await Promise.resolve() })
    expect(qNonErr.container.textContent).toContain('retain failed')
    qNonErr.unmount()

    // Manual summary edit in live QaOverlay
    const emptyEvents = createSnapshotStore<{ readonly entries: readonly never[] }>({ entries: [] })
    const fakeBinding: SessionReference['binding'] = { eventSource: emptyEvents } as never
    const typedReadyRef = {
      sessionId: SessionId('qa-edit'),
      binding: fakeBinding,
      ready: Promise.resolve(fakeBinding),
      release: vi.fn(),
      [Symbol.dispose]: vi.fn(),
    } satisfies SessionReference
    const qEdit = render(createElement(QaOverlay, {
      qaSessionId: 'qa-edit',
      contextTitle: 'Ctx',
      serializedContext: 'Body',
      question: 'Q',
      answerStatus: 'streaming',
      answerText: '',
      resumeBeatLabel: 'b1',
      liveSession: {
        retainSession: () => Promise.resolve(typedReadyRef),
        SessionProvider: ({ children }) => createElement('div', null, children),
        renderConversation: () => createElement('div', null, 'conv'),
      },
      onBackToClass: onBack,
      t,
    }))
    await act(async () => { await Promise.resolve() })
    const summaryInput = qEdit.getByTestId('course-qa-summary-input')
    fireEvent.change(summaryInput, { target: { value: '  Student understood omega  ' } })
    fireEvent.click(qEdit.getByText(en['qa.backToClass']))
    expect(onBack).toHaveBeenCalledWith('Student understood omega')
    qEdit.unmount()

    // 2. CourseStageTab full wiring: ttsStatus updates, accountSignIn updates, raiseHand/resume/checkpoint success+error+throw
    const sPlan = transitionCourseState(createInitialCourseState(), { type: 'START_PLANNING', topic: 'Tab Topic' }).state
    const sTeach = transitionCourseState(sPlan, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-tab',
      title: 'Tab Course',
      beatsCount: 2,
    }).state
    const sMath = transitionCourseState(sTeach, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 'm1', latex: 'E = mc^2', label: 'Mass energy' },
    }).state
    const sCode = transitionCourseState(sMath, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: { beatId: 'b1', filePath: 'a.py', language: 'python', mode: 'replace', fullContent: 'x = 1' },
    }).state
    const sCode2 = transitionCourseState(sCode, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: { beatId: 'b1', filePath: 'b.py', language: 'python', mode: 'replace', fullContent: 'y = 2' },
    }).state
    const sSim = transitionCourseState(sCode2, {
      type: 'STAGE_MUTATION',
      tool: 'stage_mount_sim',
      payload: {
        beatId: 'b1',
        simId: 'sim-tab',
        title: 'Sim Tab',
        renderer: 'canvas',
        htmlBundle: '<canvas></canvas>',
        controls: [{ kind: 'slider', name: 'k', label: 'K', min: 1, max: 10, step: 1, default_value: 3 }],
      },
    }).state
    const sBeat = transitionCourseState(sSim, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: '测试主舞台标签页。',
      pauseAfterMs: 0,
    }).state
    const sQa = transitionCourseState(sBeat, {
      type: 'RAISE_HAND',
      qaSessionId: SessionId('qa-tab-1'),
      anchor: { pane: 'math', refId: 'm1' },
      audioOffsetMs: 0,
    }).state
    const sCp = transitionCourseState(sBeat, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-tab-1',
      beatId: 'b1',
      kind: 'short_answer',
      question: 'Why?',
      allowSkip: true,
    }).state
    const sDone = transitionCourseState(sBeat, { type: 'COMPLETE_COURSE', summary: 'Finished well.' }).state

    const ttsStore = createSnapshotStore<CourseTtsStatus>({ state: 'sign-in-required' })
    const signInStore = createSnapshotStore(false)
    const openSignIn = vi.fn()
    const renderSlot = vi.fn(() => createElement('div', { 'data-testid': 'qa-conv-slot' }))

    const raiseHandMock = vi.fn<CourseStageRemoteActions['raiseHand']>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'course/fork-failed', message: 'fork err' } as never })
      .mockRejectedValueOnce(new Error('raise threw'))
    const resumeMock = vi.fn<CourseStageRemoteActions['resumeFromQa']>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'course/invalid-transition', message: 'resume err' } as never })
      .mockRejectedValueOnce(new Error('resume threw'))
    const submitCpMock = vi.fn<CourseStageRemoteActions['submitCheckpoint']>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'course/invalid-argument', message: 'submit err' } as never })
      .mockRejectedValueOnce(new Error('submit threw'))
    const skipCpMock = vi.fn<CourseStageRemoteActions['skipCheckpoint']>()
      .mockResolvedValueOnce({ ok: false, error: { code: 'course/invalid-transition', message: 'skip err' } as never })
      .mockRejectedValueOnce(new Error('skip threw'))
    const synthBeatMock = vi.fn<NonNullable<CourseStageRemoteActions['synthesizeBeat']>>(() => ({
      dispose: () => {},
      [Symbol.asyncIterator]() {
        return { next: () => Promise.resolve({ value: undefined, done: true }) }
      },
    }) as never)

    const actions: CourseStageRemoteActions = {
      startCourse: () => Promise.resolve({ ok: true, value: { previousPhase: 'IDLE', nextPhase: 'PLANNING', eventType: 'START_PLANNING' } }),
      abortCourse: () => Promise.resolve({ ok: true, value: { previousPhase: 'TEACHING', nextPhase: 'IDLE', eventType: 'ABORT_COURSE' } }),
      raiseHand: raiseHandMock,
      resumeFromQa: resumeMock,
      submitCheckpoint: submitCpMock,
      skipCheckpoint: skipCpMock,
      synthesizeBeat: synthBeatMock,
    }

    let currentProj: CourseState | null = sBeat
    const makeTabProps = () => ({
      useProjection: () => currentProj,
      SessionProvider: ({ children }: { children?: unknown }) => createElement('div', null, children as never),
      renderSlot,
      courseActions: actions,
      retainQaSession: () => Promise.resolve(typedReadyRef),
      ttsStatus: ttsStore,
      accountSignInAvailable: signInStore,
      openAccountSignIn: openSignIn,
      t,
    })

    const tabView = render(createElement(CourseStageTab, makeTabProps() as never))
    // Update observables -> sign-in button appears & fires openAccountSignIn
    act(() => {
      signInStore.set(true)
      ttsStore.set({ state: 'sign-in-required' })
    })
    const signInBtn = tabView.getByTestId('course-tts-signin-button')
    fireEvent.click(signInBtn)
    expect(openSignIn).toHaveBeenCalled()
    act(() => {
      ttsStore.set({ state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } })
    })

    // Trigger live controls: pause toggle, replay beat, tab/file switch, sim slider, raise hand, dismiss QA banner
    fireEvent.click(tabView.getByTestId('course-live-pause-toggle'))
    fireEvent.click(tabView.getByTestId('course-replay-beat'))
    fireEvent.click(tabView.getByText(en['stage.layoutTabs']))
    const paneTab = tabView.container.querySelector('[role="tab"]:nth-child(2)')
    if (paneTab !== null) fireEvent.click(paneTab)
    fireEvent.click(tabView.getByText(en['stage.layoutSplit']))
    fireEvent.click(tabView.getByText('a.py'))
    const simRange = tabView.container.querySelector('input[type="range"]')
    if (simRange !== null) fireEvent.change(simRange, { target: { value: '7' } })

    // Raise hand twice (returns !ok then throws) + dismiss remote error + dismiss QA banner
    await act(async () => {
      fireEvent.click(tabView.getByText(en['sim.askSim']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('fork err')
    const dismissBtns = tabView.getAllByText(en['stage.qaDismiss'])
    for (const btn of dismissBtns) fireEvent.click(btn)

    await act(async () => {
      fireEvent.click(tabView.getByText(en['math.askStep']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('raise threw')

    // Switch projection to PAUSED_QA -> live QaOverlay + Back to class (!ok then throw)
    currentProj = sQa
    tabView.rerender(createElement(CourseStageTab, makeTabProps() as never))
    await act(async () => { await Promise.resolve() })
    await act(async () => {
      fireEvent.click(tabView.getByText(en['qa.backToClass']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('resume err')
    await act(async () => {
      fireEvent.click(tabView.getByText(en['qa.backToClass']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('resume threw')

    // Switch projection to CHECKPOINT -> submit (!ok then throw) and skip (!ok then throw)
    currentProj = sCp
    tabView.rerender(createElement(CourseStageTab, makeTabProps() as never))
    const cpInput = tabView.container.querySelector('textarea')
    if (cpInput !== null) fireEvent.change(cpInput, { target: { value: 'My answer' } })
    await act(async () => {
      fireEvent.click(tabView.getByText(en['stage.checkpointSubmit']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('submit err')
    await act(async () => {
      fireEvent.click(tabView.getByText(en['stage.checkpointSubmit']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('submit threw')
    await act(async () => {
      fireEvent.click(tabView.getByText(en['stage.checkpointSkip']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('skip err')
    await act(async () => {
      fireEvent.click(tabView.getByText(en['stage.checkpointSkip']))
    })
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('skip threw')

    // PLANNING notice + IDLE completed notice + CourseStageTab without optional props
    currentProj = sPlan
    tabView.rerender(createElement(CourseStageTab, makeTabProps() as never))
    expect(tabView.container.textContent).toContain('Tab Topic')
    currentProj = sDone
    tabView.rerender(createElement(CourseStageTab, makeTabProps() as never))
    expect(tabView.container.textContent).toContain('Finished well.')

    tabView.rerender(createElement(CourseStageTab, {
      useProjection: () => null,
      SessionProvider: ({ children }: { children?: unknown }) => createElement('div', null, children as never),
      renderSlot,
      t,
    } as never))
    tabView.unmount()
  })

  it('recovers Live playback when raiseHand fails or banner is dismissed, pushes external Sim params, keeps panes alive across tabs, and supports quick-start/abort UI', async () => {
    // 1. Live raiseHand failure recovers from qa-pending so pause/play controls return
    let liveState = createInitialCourseState()
    liveState = transitionCourseState(liveState, { type: 'START_PLANNING', topic: 'Recovery' }).state
    liveState = transitionCourseState(liveState, { type: 'COMMIT_OUTLINE', courseId: 'c-rec', title: 'Recovery', beatsCount: 1 }).state
    liveState = transitionCourseState(liveState, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'x = 1' },
    }).state
    liveState = transitionCourseState(liveState, { type: 'SPEAK_BEAT', beatId: 'b1', spokenScript: '第一拍。' }).state

    const onAbortCourse = vi.fn()
    const failedRaise = vi.fn(async () => false)
    const view = render(createElement(CourseStageView, {
      projection: liveState,
      voiceEnabled: false,
      skipHistoricalOnAttach: false,
      onRaiseHand: failedRaise,
      onAbortCourse,
      t,
    }))

    // Pause toggle visible before raise-hand
    expect(view.getByTestId('course-live-pause-toggle')).toBeTruthy()
    await act(async () => {
      fireEvent.click(view.getByText(en['math.askStep']))
      await Promise.resolve()
    })
    // Failed raiseHand clears qa-pending -> pause toggle stays available!
    await waitFor(() => {
      expect(view.getByTestId('course-live-pause-toggle')).toBeTruthy()
    })
    // Abort button triggers onAbortCourse
    fireEvent.click(view.getByTestId('course-abort-button'))
    expect(onAbortCourse).toHaveBeenCalledTimes(1)

    // Tabs mode keeps Sim pane mounted in DOM (hidden via CSS instead of unmounted)
    fireEvent.click(view.getByText(en['stage.layoutTabs']))
    expect(view.container.querySelector('section[aria-label="Interactive sim · Sandboxed simulation"]')).toBeTruthy()
    view.unmount()

    // 2. Idle quick-start card calls onStartCourse
    const onStartCourse = vi.fn()
    const idleView = render(createElement(CourseStageView, {
      projection: null,
      voiceEnabled: false,
      onStartCourse,
      t,
    }))
    const input = idleView.getByPlaceholderText(en['stage.quickStartPlaceholder'])
    fireEvent.change(input, { target: { value: 'Binary search' } })
    await act(async () => {
      fireEvent.click(idleView.getByText(en['stage.quickStartButton']))
      await Promise.resolve()
    })
    expect(onStartCourse).toHaveBeenCalledWith('Binary search')
    idleView.unmount()

    // 3. SimStage pushes external params prop changes over MessagePort without re-handshaking
    const simSpec: SimStageState = {
      simId: 'sim-sync',
      beatId: 'b1',
      title: 'Sync Sim',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas><script>window.DshSim.onInit(()=>{})</script>',
      controls: [{ kind: 'slider', name: 'k', label: 'K', min: 1, max: 20, step: 1, default_value: 4 }],
      params: { k: 4 },
      autoPlay: true,
      aspectRatio: '16:9',
      mountRevision: 1,
    }
    const simView = render(createElement(SimStage, {
      sim: simSpec,
      params: { k: 4 },
      onParamsChange: vi.fn(),
      onAskSim: vi.fn(),
      t,
    }))
    const iframe = simView.container.querySelector('iframe')!
    const postedToPort: unknown[] = []
    let capturedPort: MessagePort | null = null
    Object.defineProperty(iframe, 'contentWindow', {
      configurable: true,
      value: {
        postMessage(data: { nonce: string }, _target: string, transfer?: MessagePort[]) {
          capturedPort = transfer?.[0] ?? null
          if (capturedPort !== null) {
            capturedPort.onmessage = (ev: MessageEvent) => { postedToPort.push(ev.data) }
            capturedPort.start()
            capturedPort.postMessage({
              protocol: SIM_PROTOCOL,
              simId: 'sim-sync',
              nonce: data.nonce,
              seq: 1,
              type: 'SIM_INIT_ACK',
              appliedParams: { k: 4 },
            })
          }
        },
      },
    })
    const nonceMatch = /"nonce":"([^"]+)"/.exec(iframe.getAttribute('srcdoc') ?? '')
    expect(nonceMatch).not.toBeNull()
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'null',
        source: iframe.contentWindow,
        data: {
          protocol: SIM_PROTOCOL,
          simId: 'sim-sync',
          nonce: nonceMatch![1]!,
          seq: 0,
          type: 'SIM_READY',
          capabilities: { renderer: 'canvas', supportsStep: true },
        },
      }))
      await new Promise(r => setTimeout(r, 20))
    })
    // Rerender with updated external params -> pushes PARAM_SET over live port
    simView.rerender(createElement(SimStage, {
      sim: simSpec,
      params: { k: 12 },
      onParamsChange: vi.fn(),
      onAskSim: vi.fn(),
      t,
    }))
    await waitFor(() => {
      expect(postedToPort.some(msg => (msg as { type?: string; params?: { k?: number } }).type === 'PARAM_SET'
        && (msg as { params?: { k?: number } }).params?.k === 12)).toBe(true)
    })
    simView.unmount()
  })
})
