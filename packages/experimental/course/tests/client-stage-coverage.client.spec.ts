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
import { PartialArguments } from '@deepseek-ai/dsh-util-values'
import { CourseQaConversation, CourseStageTabTitle } from '../src/client/stage/CourseSlotViews.tsx'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { CourseStageTab } from '../src/client/stage/CourseStageTab.tsx'
import {
  COURSE_CLIENT_TOOL_NAMES,
  CourseInputDock,
  CourseSelectionAction,
  CourseToolCard,
} from '../src/client/stage/CourseWorkspaceViews.tsx'
import { MathBoard } from '../src/client/stage/MathBoard.tsx'
import { QaOverlay } from '../src/client/stage/QaOverlay.tsx'
import { SimStage } from '../src/client/stage/SimStage.tsx'
import type { CourseStageRemoteActions } from '../src/client/qa-live-session.ts'
import type { CodeFileState, CourseState, CourseTtsStatus, MathStep, SimStageState } from '../src/types.ts'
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

describe('Client stage React component coverage', () => {
  it('covers MathBoard empty, derived steps, lineage hover/click, copy LaTeX, non-misclick select, and ask button', () => {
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
      { stepId: 's2', beatId: 'b1', latex: '\\omega = \\sqrt{k/m}', displayMode: true, derivedFrom: ['s1', 'missing-ref'] },
    ]
    const view = render(createElement(MathBoard, {
      steps,
      highlightedStepId: 's2',
      onSelectStep,
      onAskStep,
      t,
    }))
    const cardBody = view.container.querySelector('[data-step-id="s1"] > div:last-child')
    expect(cardBody).toBeTruthy()
    // Clicking a step selects it without accidentally firing raise-hand
    if (cardBody !== null) fireEvent.click(cardBody)
    expect(onSelectStep).toHaveBeenCalledWith('s1')
    expect(onAskStep).not.toHaveBeenCalled()

    // Lineage chip hover/focus links source step; click selects it; touch pointer ignored on hover
    const lineageBtn = view.getByText(t('math.derivedFrom', { refs: t('math.stepBadge', { index: '1' }) }))
    fireEvent.pointerEnter(lineageBtn, { pointerType: 'touch' })
    fireEvent.pointerLeave(lineageBtn, { pointerType: 'touch' })
    fireEvent.pointerEnter(lineageBtn, { pointerType: 'mouse' })
    expect(view.container.querySelector('[data-step-id="s1"]')?.getAttribute('data-linked')).toBe('true')
    fireEvent.pointerLeave(lineageBtn, { pointerType: 'mouse' })
    fireEvent.focus(lineageBtn)
    expect(view.container.querySelector('[data-step-id="s1"]')?.getAttribute('data-linked')).toBe('true')
    fireEvent.blur(lineageBtn)
    fireEvent.click(lineageBtn)
    expect(onSelectStep).toHaveBeenCalledWith('s1')

    // Copy LaTeX button triggers clipboard copy without bubbling
    const copyBtns = view.getAllByRole('button', { name: en['math.copyLatex'] })
    if (copyBtns[0] !== undefined) fireEvent.click(copyBtns[0])

    // Explicit ask button triggers onSelectStep + onAskStep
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
    }, { timeout: 10_000 })
    expect(view.container.textContent).toContain('init x')
    expect(view.container.textContent).toContain('warn')
    // Toggle output drawer collapse/expand and click Copy code button
    const toggleOutput = view.getByRole('button', { name: en['code.outputToggle'] })
    fireEvent.click(toggleOutput)
    expect(view.container.textContent).not.toContain('warn')
    fireEvent.click(toggleOutput)
    expect(view.container.textContent).toContain('warn')
    fireEvent.click(view.getByRole('button', { name: en['code.copyCode'] }))
    fireEvent.click(view.getByRole('tab', { name: /util\.ts/ }))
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
      document.body.style.setProperty('--dsw-alias-bg-base', '#111111')
      document.body.style.setProperty('--dsw-alias-label-primary', '#f8fafc')
      document.body.style.setProperty('--dsw-alias-state-business-primary', '#4d6bfe')
      document.body.style.setProperty('--dsw-font-family', 'sans-serif')

      const view = render(createElement(SimStage, {
        sim,
        params: sim.params,
        theme: { colorScheme: 'dark', id: 'dark' },
        onParamsChange,
        onAskSim,
        onReadoutsChange,
        t,
      }))

      // Cover 1:1 and 16:9 aspectClass branches
      view.rerender(createElement(SimStage, {
        sim: { ...sim, aspectRatio: '1:1' },
        params: sim.params,
        theme: { colorScheme: 'dark', id: 'dark' },
        onParamsChange,
        onAskSim,
        onReadoutsChange,
        t,
      }))
      view.rerender(createElement(SimStage, {
        sim: { ...sim, aspectRatio: '16:9' },
        params: sim.params,
        theme: { colorScheme: 'dark', id: 'dark' },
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
      expect(view.container.querySelector('section')?.getAttribute('data-sim-status')).toBe('running')

      // 2b. Runtime theme switch pushes THEME_UPDATE over live MessagePort without reloading
      view.rerender(createElement(SimStage, {
        sim: { ...sim, aspectRatio: '16:9' },
        params: sim.params,
        theme: { colorScheme: 'light', id: 'light' },
        onParamsChange,
        onAskSim,
        onReadoutsChange,
        t,
      }))
      expect(postedToPort1.some(msg => (msg as { type?: string; mode?: string }).type === 'THEME_UPDATE'
        && (msg as { mode?: string }).mode === 'light')).toBe(true)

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
      expect(view.container.querySelector('[data-readout-key="T"]')?.textContent).toContain('2.8s')

      // 4. Interact with slider, Switch toggle, select, Pause/Play, Step, Reset, AskSim
      const rangeInput = view.container.querySelector('input[type="range"]')
      if (rangeInput !== null) fireEvent.change(rangeInput, { target: { value: '4' } })
      const toggleSwitch = view.getByRole('switch', { name: 'Trail' })
      fireEvent.click(toggleSwitch)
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
      document.body.style.removeProperty('--dsw-alias-bg-base')
      document.body.style.removeProperty('--dsw-alias-label-primary')
      document.body.style.removeProperty('--dsw-alias-state-business-primary')
      document.body.style.removeProperty('--dsw-font-family')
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
    // Toggle circled context strip expand/collapse
    fireEvent.click(qaView.getByRole('button', { name: en['qa.contextExpand'] }))
    expect(qaView.container.textContent).toContain('F = -kx')
    fireEvent.click(qaView.getByRole('button', { name: en['qa.contextCollapse'] }))
    fireEvent.click(qaView.getByRole('button', { name: en['qa.backToClass'] }))
    expect(onBackToClass).toHaveBeenCalledWith(undefined)
    qaView.unmount()

    // CourseStageView in Mock mode: layout tabs, pane switching, mock controls, voice toggle, caption toggle, dock raise-hand
    const onVoiceChange = vi.fn()
    const mockView = render(createElement(CourseStageView, {
      initialSourcePreference: 'mock',
      initialVoiceEnabled: false,
      onVoiceEnabledChange: onVoiceChange,
      t,
    }))
    // Advance to Beat 2 so >=2 panes are populated and layout SegmentedControl renders
    fireEvent.click(mockView.getByRole('button', { name: en['stage.nextBeat'] }))
    fireEvent.click(mockView.getByRole('tab', { name: en['stage.layoutTabs'] }))
    fireEvent.click(mockView.getByRole('tab', { name: new RegExp(en['stage.paneCode']) }))
    fireEvent.click(mockView.getByRole('tab', { name: en['stage.layoutSplit'] }))
    // Click segmented beat bar to jump to Beat 3 (Code populated), then step back/play/reset
    fireEvent.click(mockView.getByRole('button', { name: t('stage.beatSegment', { index: '3' }) }))
    fireEvent.click(mockView.getByRole('button', { name: en['stage.prevBeat'] }))
    fireEvent.click(mockView.getByRole('button', { name: en['stage.play'] }))
    fireEvent.click(mockView.getByRole('button', { name: en['stage.reset'] }))
    fireEvent.click(mockView.getByRole('button', { name: en['stage.voiceOff'] }))
    expect(onVoiceChange).toHaveBeenCalledWith(true)
    // Expand/collapse caption
    fireEvent.click(mockView.getByRole('button', { name: en['stage.captionExpand'] }))
    fireEvent.click(mockView.getByRole('button', { name: en['stage.captionCollapse'] }))

    // Open mock QA via dock Raise hand button -> intent popover -> analogy chip -> QaOverlay
    fireEvent.click(mockView.getByRole('button', { name: en['stage.raiseHand'] }))
    expect(mockView.getByTestId('course-raise-hand-popover')).toBeTruthy()
    fireEvent.click(mockView.getByTestId('course-qa-intent-analogy'))
    expect(mockView.getByTestId('course-qa-overlay')).toBeTruthy()
    fireEvent.click(mockView.getByRole('button', { name: en['qa.backToClass'] }))
    fireEvent.click(mockView.getByTestId('course-more-menu-button'))
    fireEvent.click(mockView.getByRole('menuitem', { name: en['stage.exitDemo'] }))
    expect(mockView.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('idle')
    mockView.unmount()

    // CourseStageView in Live mode: single_choice checkpoint + collapse/expand + predict_sim
    // checkpoint + remote error dismiss + Mock toggle via More menu
    const sPlan = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Oscillators',
      outlineGoal: 'Understand simple harmonic oscillators',
      targetLevel: 'undergraduate',
    }).state
    const sTeach = transitionCourseState(sPlan, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-cp',
      title: 'Oscillators',
      beatsCount: 2,
      verifiedArtifacts: [
        { kind: 'math', label: 'eq-1', summary: 'Verified period' },
      ],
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
    fireEvent.click(liveView.getByRole('button', { name: en['stage.qaDismiss'] }))
    expect(onDismissErr).toHaveBeenCalled()
    // Collapse and expand floating checkpoint card
    fireEvent.click(liveView.getByRole('button', { name: en['stage.checkpointCollapse'] }))
    fireEvent.click(liveView.getByRole('button', { name: en['stage.checkpointExpand'] }))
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

    // Switch Live -> Mock -> Live via More menu
    fireEvent.click(liveView.getByTestId('course-more-menu-button'))
    fireEvent.click(liveView.getByRole('menuitem', { name: en['stage.switchToMock'] }))
    expect(liveView.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('mock')
    fireEvent.click(liveView.getByTestId('course-more-menu-button'))
    fireEvent.click(liveView.getByRole('menuitem', { name: en['stage.switchToLive'] }))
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
    // Expand takeaway drawer before editing manually
    fireEvent.click(qEdit.getByRole('button', { name: en['qa.summaryAdd'] }))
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
      useTheme: (selector: (s: { active: { colorScheme: 'light' | 'dark'; id: string; tokens: Record<string, string> } }) => unknown) =>
        selector({ active: { colorScheme: 'light', id: 'light', tokens: {} } }),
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
    // Also exercise sign-in item inside More menu
    fireEvent.click(tabView.getByTestId('course-more-menu-button'))
    fireEvent.click(tabView.getByRole('menuitem', { name: en['stage.ttsSignInRequired'] }))
    expect(openSignIn).toHaveBeenCalledTimes(2)
    act(() => {
      ttsStore.set({ state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } })
    })

    // Trigger live controls: pause toggle, replay beat, tab/file switch, sim slider, raise hand, dismiss QA banner
    fireEvent.click(tabView.getByTestId('course-live-pause-toggle'))
    fireEvent.click(tabView.getByTestId('course-replay-beat'))
    fireEvent.click(tabView.getByRole('tab', { name: en['stage.layoutTabs'] }))
    fireEvent.click(tabView.getByRole('tab', { name: new RegExp(en['stage.paneCode']) }))
    // Exercise dock Raise hand while Code pane is active (via raise-hand custom input)
    fireEvent.click(tabView.getByRole('button', { name: en['stage.raiseHand'] }))
    expect(tabView.getByTestId('course-raise-hand-popover')).toBeTruthy()
    fireEvent.change(tabView.getByTestId('course-raise-hand-input'), { target: { value: 'Explain this line?' } })
    await act(async () => {
      fireEvent.click(tabView.getByTestId('course-raise-hand-submit'))
    })
    expect(raiseHandMock).toHaveBeenCalledWith(
      expect.objectContaining({ question: 'Explain this line?' }),
      expect.any(AbortSignal),
    )
    expect(tabView.getByTestId('course-remote-error').textContent).toContain('fork err')
    const dismissBtns = tabView.getAllByRole('button', { name: en['stage.qaDismiss'] })
    for (const btn of dismissBtns) fireEvent.click(btn)

    fireEvent.click(tabView.getByRole('tab', { name: en['stage.layoutSplit'] }))
    fireEvent.click(tabView.getByText('a.py'))
    const simRange = tabView.container.querySelector('input[type="range"]')
    if (simRange !== null) fireEvent.change(simRange, { target: { value: '7' } })

    // Raise hand on Math step (intent chip -> throws -> remote error shown)
    fireEvent.click(tabView.getByText(en['math.askStep']))
    await act(async () => {
      fireEvent.click(tabView.getByTestId('course-qa-intent-explain'))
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

    // PLANNING card with cancel + COMPLETED review banner + Start new lesson -> Idle Hero + optional props
    currentProj = sPlan
    tabView.rerender(createElement(CourseStageTab, makeTabProps() as never))
    expect(tabView.getByTestId('course-planning-card').textContent).toContain('Tab Topic')
    fireEvent.click(tabView.getByTestId('course-abort-button'))
    currentProj = sDone
    tabView.rerender(createElement(CourseStageTab, makeTabProps() as never))
    expect(tabView.getByTestId('course-completed-banner').textContent).toContain('Finished well.')
    expect(tabView.getByTestId('course-stage-root').getAttribute('data-course-phase')).toBe('COMPLETED')
    // Board content stays visible in COMPLETED review mode
    expect(tabView.container.textContent).toContain('a.py')
    fireEvent.click(tabView.getByTestId('course-new-lesson-button'))
    expect(tabView.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('idle')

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

    // Pause toggle visible before raise-hand; opening popover and cancelling via Escape resumes
    expect(view.getByTestId('course-live-pause-toggle')).toBeTruthy()
    fireEvent.click(view.getByText(en['math.askStep']))
    const popover = view.getByTestId('course-raise-hand-popover')
    fireEvent.keyDown(popover, { key: 'Escape' })
    expect(view.queryByTestId('course-raise-hand-popover')).toBeNull()
    expect(view.getByTestId('course-live-pause-toggle')).toBeTruthy()

    // Submitting raise-hand popover when onRaiseHand returns false recovers cleanly
    fireEvent.click(view.getByText(en['math.askStep']))
    await act(async () => {
      fireEvent.click(view.getByTestId('course-qa-intent-practice'))
      await Promise.resolve()
    })
    // Failed raiseHand clears qa-pending -> pause toggle stays available!
    await waitFor(() => {
      expect(view.getByTestId('course-live-pause-toggle')).toBeTruthy()
    })
    // Abort via More menu triggers onAbortCourse
    fireEvent.click(view.getByTestId('course-more-menu-button'))
    fireEvent.click(view.getByRole('menuitem', { name: en['stage.abortCourse'] }))
    expect(onAbortCourse).toHaveBeenCalledTimes(1)

    // Sim pane remains mounted in DOM even when unpopulated/hidden
    expect(view.container.querySelector('section[aria-label="Interactive sim"]')).toBeTruthy()
    view.unmount()

    // 2. Idle hero topic pill fill + submit calls onStartCourse + remoteError dismiss on Idle Hero
    const onStartCourse = vi.fn()
    const onDismissIdleErr = vi.fn()
    const idleView = render(createElement(CourseStageView, {
      projection: null,
      voiceEnabled: false,
      onStartCourse,
      remoteError: 'Idle start error',
      onDismissRemoteError: onDismissIdleErr,
      t,
    }))
    fireEvent.click(idleView.getByRole('button', { name: en['stage.qaDismiss'] }))
    expect(onDismissIdleErr).toHaveBeenCalledOnce()
    fireEvent.click(idleView.getByRole('button', { name: en['stage.topicSuggestion1'] }))
    const input = idleView.getByPlaceholderText(en['stage.quickStartPlaceholder']) as HTMLInputElement
    expect(input.value).toBe(en['stage.topicSuggestion1'])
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

  it('renders live planning checklist progress, Markdown/KaTeX checkpoints, Completed review fallback, and Mock transcript drawer', () => {
    // 1. Planning card highlights first pending step as ongoing, then flips to done as planningArtifacts arrive
    let planState = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Harmonic Oscillators',
      outlineGoal: 'Understand period independence',
      targetLevel: 'undergraduate',
      plannedBeatsCount: 4,
    }).state
    const planView = render(createElement(CourseStageView, {
      projection: planState,
      voiceEnabled: false,
      t,
    }))
    const outlineItemBefore = planView.container.querySelector('[data-planning-step="outline"]')
    const readyItemBefore = planView.container.querySelector('[data-planning-step="ready"]')
    expect(outlineItemBefore?.getAttribute('data-step-state')).toBe('ongoing')
    expect(readyItemBefore?.getAttribute('data-step-state')).toBe('idle')
    expect(planView.container.textContent).toContain('~4 beats')

    planState = transitionCourseState(planState, {
      type: 'REPORT_PLANNING_PROGRESS',
      artifact: { kind: 'math', label: 'Period derivation', summary: 'verified symbolically' },
    }).state
    planView.rerender(createElement(CourseStageView, {
      projection: planState,
      voiceEnabled: false,
      t,
    }))
    expect(planView.container.querySelector('[data-planning-step="math"]')?.getAttribute('data-step-state')).toBe('done')
    expect(planView.container.querySelector('[data-planning-step="code"]')?.getAttribute('data-step-state')).toBe('ongoing')
    expect(planView.container.textContent).toContain('Period derivation · verified symbolically')
    planView.unmount()

    // 2. Checkpoint renders Markdown bold/code and KaTeX in both question and single_choice options
    let cpState = transitionCourseState(planState, {
      type: 'COMMIT_OUTLINE',
      courseId: 'c-md',
      title: 'Markdown Checkpoint',
      beatsCount: 2,
    }).state
    cpState = transitionCourseState(cpState, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: 'Let us check the period formula.',
    }).state
    cpState = transitionCourseState(cpState, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-md',
      beatId: 'b1',
      kind: 'single_choice',
      question: 'What happens to **period** $T = 2\\pi\\sqrt{L/g}$ when `L` quadruples?',
      options: [
        { id: 'A', label: 'Doubles to $2T$' },
        { id: 'B', label: 'Stays **unchanged**' },
      ],
      allowSkip: true,
    }).state

    const cpView = render(createElement(CourseStageView, {
      projection: cpState,
      voiceEnabled: false,
      onSubmitCheckpoint: vi.fn(),
      t,
    }))
    const questionEl = cpView.getByTestId('course-checkpoint-question')
    expect(questionEl.querySelector('strong')?.textContent).toBe('period')
    expect(questionEl.querySelector('code')?.textContent).toBe('L')
    expect(questionEl.querySelector('.katex')).not.toBeNull()
    expect(questionEl.textContent).not.toContain('**')
    const radios = cpView.getAllByRole('radio')
    expect(radios[0]?.querySelector('.katex')).not.toBeNull()
    expect(radios[1]?.querySelector('strong')?.textContent).toBe('unchanged')
    cpView.unmount()

    // 3. Completed course without summary shows review hint and stays interactive, plus legacy projection transcript fallback
    const completedNoSummary = transitionCourseState(
      transitionCourseState(cpState, { type: 'SKIP_CHECKPOINT', checkpointId: 'cp-md' }).state,
      { type: 'COMPLETE_COURSE' },
    ).state
    const legacyNoFrames: CourseState = { ...completedNoSummary, beatFrames: [] }
    const compView = render(createElement(CourseStageView, {
      projection: legacyNoFrames,
      voiceEnabled: false,
      onStartCourse: vi.fn(),
      t,
    }))
    expect(compView.getByTestId('course-completed-banner').textContent).toContain(en['stage.completedReviewHint'])
    fireEvent.click(compView.getByTestId('course-transcript-toggle'))
    expect(compView.getByTestId('course-transcript-drawer').textContent).toContain('Let us check the period formula.')
    fireEvent.click(compView.getByTestId('course-transcript-close'))
    expect(compView.queryByTestId('course-transcript-drawer')).toBeNull()
    compView.unmount()

    // 4. Mock demo transcript drawer selects a beat cleanly
    const mockView = render(createElement(CourseStageView, {
      projection: null,
      initialSourcePreference: 'mock',
      voiceEnabled: false,
      t,
    }))
    fireEvent.click(mockView.getByTestId('course-transcript-toggle'))
    const mockItems = mockView.getByTestId('course-transcript-drawer').querySelectorAll('button[data-beat-index]')
    expect(mockItems.length).toBeGreaterThan(1)
    fireEvent.click(mockItems[1]!)
    expect(mockItems[1]?.getAttribute('data-active')).toBe('true')
    mockView.unmount()
  })

  it('covers Phase A-2 idle preferences, stage keyboard shortcuts, fullscreen/float navigation, and workspace slot views', async () => {
    // 1. Idle Hero preferences pills forward targetLevel & outlineGoal and toggle cleanly
    const onStartWithPrefs = vi.fn()
    const idlePrefView = render(createElement(CourseStageView, {
      projection: null,
      voiceEnabled: false,
      onStartCourse: onStartWithPrefs,
      t,
    }))
    fireEvent.click(idlePrefView.getByTestId('course-pref-level-beginner'))
    fireEvent.click(idlePrefView.getByTestId('course-pref-style-socratic'))
    fireEvent.click(idlePrefView.getByTestId('course-pref-pace-quick'))
    // Toggle level off and back on to exercise deselect branch
    fireEvent.click(idlePrefView.getByTestId('course-pref-level-beginner'))
    fireEvent.click(idlePrefView.getByTestId('course-pref-level-intermediate'))
    const topicInput = idlePrefView.getByPlaceholderText(en['stage.quickStartPlaceholder']) as HTMLInputElement
    fireEvent.change(topicInput, { target: { value: 'Piano chords' } })
    await act(async () => {
      fireEvent.click(idlePrefView.getByText(en['stage.quickStartButton']))
      await Promise.resolve()
    })
    expect(onStartWithPrefs).toHaveBeenCalledWith('Piano chords', {
      targetLevel: en['stage.prefLevelIntermediate'],
      outlineGoal: `Style: ${en['stage.prefStyleSocratic']} · Pace: ${en['stage.prefPaceQuick']}`,
      startMode: 'instant',
      pedagogyMode: 'socratic',
    })
    idlePrefView.unmount()

    // 2. Stage-local keyboard shortcuts (Mock + Live) + Fullscreen/Float header controls + empty submit fallback
    const onToggleFullscreen = vi.fn()
    const onToggleFloat = vi.fn()
    const onVoiceChange = vi.fn()
    const kbView = render(createElement(CourseStageView, {
      projection: null,
      initialSourcePreference: 'mock',
      initialVoiceEnabled: false,
      onVoiceEnabledChange: onVoiceChange,
      isFullscreen: false,
      onToggleFullscreen,
      isFloating: false,
      onToggleFloat,
      t,
    }))
    const stageRoot = kbView.getByTestId('course-stage-root')
    // Fullscreen & float buttons
    fireEvent.click(kbView.getByTestId('course-float-toggle'))
    expect(onToggleFloat).toHaveBeenCalledTimes(1)
    fireEvent.click(kbView.getByTestId('course-fullscreen-toggle'))
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1)

    // Keyboard shortcuts: Space, ArrowRight, ArrowLeft, t, m, f, h
    fireEvent.keyDown(stageRoot, { key: ' ', code: 'Space' })
    fireEvent.keyDown(stageRoot, { key: 'ArrowRight' })
    fireEvent.keyDown(stageRoot, { key: 'ArrowLeft' })
    fireEvent.keyDown(stageRoot, { key: 't' })
    expect(kbView.getByTestId('course-transcript-drawer')).toBeTruthy()
    // Modifier key ignored
    fireEvent.keyDown(stageRoot, { key: 't', ctrlKey: true })
    expect(kbView.getByTestId('course-transcript-drawer')).toBeTruthy()
    // Editable input inside transcript drawer ignores stage shortcuts
    fireEvent.keyDown(kbView.getByTestId('course-transcript-search'), { key: 'f' })
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(stageRoot, { key: 't' })
    expect(kbView.queryByTestId('course-transcript-drawer')).toBeNull()
    fireEvent.keyDown(stageRoot, { key: 'm' })
    expect(onVoiceChange).toHaveBeenCalledWith(true)
    fireEvent.keyDown(stageRoot, { key: 'f' })
    expect(onToggleFullscreen).toHaveBeenCalledTimes(2)
    fireEvent.keyDown(stageRoot, { key: 'h' })
    expect(kbView.getByTestId('course-raise-hand-popover')).toBeTruthy()
    // Empty submit uses default simpler-explanation prompt
    fireEvent.click(kbView.getByTestId('course-raise-hand-submit'))
    expect(kbView.getByTestId('course-qa-overlay')).toBeTruthy()
    kbView.unmount()

    // 3. CourseStageTab useTabInfo() navigation: beatId+pane jump, pendingSelectionExcerpt (live & idle), visibility reporting
    let liveTwoBeats = createInitialCourseState()
    liveTwoBeats = transitionCourseState(liveTwoBeats, { type: 'START_PLANNING', topic: 'Music Harmony' }).state
    liveTwoBeats = transitionCourseState(liveTwoBeats, { type: 'COMMIT_OUTLINE', courseId: 'c-nav', title: 'Music Harmony', beatsCount: 2 }).state
    liveTwoBeats = transitionCourseState(liveTwoBeats, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'C - E - G', label: 'Major triad' },
    }).state
    liveTwoBeats = transitionCourseState(liveTwoBeats, { type: 'SPEAK_BEAT', beatId: 'b1', spokenScript: 'Beat one script.' }).state
    liveTwoBeats = transitionCourseState(liveTwoBeats, {
      type: 'STAGE_MUTATION',
      tool: 'code_apply_patch',
      payload: { beatId: 'b2', filePath: 'chord.py', language: 'python', mode: 'replace', fullContent: 'notes = ["C", "E", "G"]' },
    }).state
    liveTwoBeats = transitionCourseState(liveTwoBeats, { type: 'SPEAK_BEAT', beatId: 'b2', spokenScript: 'Beat two script.' }).state

    const onVisibility = vi.fn()
    const onTabToggleFloat = vi.fn()
    const onTabToggleFs = vi.fn()
    let tabVisible = true
    let navRev = 1
    let navParams: unknown = { beatId: 'b1', pane: 'math' }
    let projForTab: CourseState | null = liveTwoBeats
    const makeNavTabProps = () => ({
      useProjection: () => projForTab,
      useTabInfo: () => ({
        sidebar: { expanded: true, fullscreen: true },
        panel: { id: 'pane-1', isFloating: true },
        tab: {
          id: 'tab-1',
          visible: tabVisible,
          navigation: { address: 'dsh-resource://course-stage', params: navParams, revision: navRev },
        },
      }),
      SessionProvider: ({ children }: { children?: unknown }) => createElement('div', null, children as never),
      renderSlot: () => null,
      courseActions: {
        startCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'IDLE', nextPhase: 'PLANNING', eventType: 'START_PLANNING' } })),
        abortCourse: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'TEACHING', nextPhase: 'IDLE', eventType: 'ABORT_COURSE' } })),
        raiseHand: vi.fn(async () => ({ ok: true as const, value: { qaSessionId: SessionId('qa-nav'), phase: 'PAUSED_QA', serializedContext: 'ctx' } })),
        resumeFromQa: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'PAUSED_QA', nextPhase: 'TEACHING', eventType: 'RESUME_FROM_QA' } })),
        submitCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT', nextPhase: 'TEACHING', eventType: 'SUBMIT_CHECKPOINT' } })),
        skipCheckpoint: vi.fn(async () => ({ ok: true as const, value: { previousPhase: 'CHECKPOINT', nextPhase: 'TEACHING', eventType: 'SKIP_CHECKPOINT' } })),
      },
      toggleFullscreen: onTabToggleFs,
      toggleFloat: onTabToggleFloat,
      onStageVisibilityChange: onVisibility,
      t,
    })

    const navTabView = render(createElement(CourseStageTab, makeNavTabProps() as never))
    expect(onVisibility).toHaveBeenCalledWith(true)
    fireEvent.click(navTabView.getByTestId('course-float-toggle'))
    expect(onTabToggleFloat).toHaveBeenCalledWith('tab-1', 'pane-1', true)
    // Live keyboard shortcuts: ArrowRight / ArrowLeft / Space
    const liveRoot = navTabView.getByTestId('course-stage-root')
    fireEvent.keyDown(liveRoot, { key: 'ArrowRight' })
    fireEvent.keyDown(liveRoot, { key: 'ArrowLeft' })
    fireEvent.keyDown(liveRoot, { key: ' ', code: 'Space' })

    // Highlighted chat excerpt during Live lesson opens raise-hand popover
    navRev = 2
    navParams = { pendingSelectionExcerpt: 'Why is the third major?' }
    navTabView.rerender(createElement(CourseStageTab, makeNavTabProps() as never))
    expect(navTabView.getByTestId('course-raise-hand-popover').textContent).toContain('Why is the third major?')
    fireEvent.click(navTabView.getByTestId('course-raise-hand-cancel'))

    // Highlighted chat excerpt during Idle pre-fills Idle Hero topic composer
    projForTab = null
    navRev = 3
    navParams = { pendingSelectionExcerpt: 'Counterpoint basics' }
    navTabView.rerender(createElement(CourseStageTab, makeNavTabProps() as never))
    const prefilled = navTabView.getByPlaceholderText(en['stage.quickStartPlaceholder']) as HTMLInputElement
    expect(prefilled.value).toBe('Counterpoint basics')

    // Invalid navigation params ignored safely
    navRev = 4
    navParams = { pane: 'invalid-pane' }
    navTabView.rerender(createElement(CourseStageTab, makeNavTabProps() as never))
    tabVisible = false
    navTabView.rerender(createElement(CourseStageTab, makeNavTabProps() as never))
    expect(onVisibility).toHaveBeenLastCalledWith(false)
    navTabView.unmount()

    // 4. CourseToolCard across all 8 course tools + error + inspect + unknown fallback
    const openStageSpy = vi.fn()
    const inspectSpy = vi.fn()
    const toolSamples: readonly [string, Record<string, unknown>, { beatId?: string; pane?: string }][] = [
      ['speak_beat', { beat_id: 'b1', spoken_script: 'Welcome to class.', sync_target: { pane: 'math' } }, { beatId: 'b1', pane: 'math' }],
      ['math_append_step', { beat_id: 'b1', step_id: 's1', label: 'Triad', latex: 'C-E-G' }, { beatId: 'b1', pane: 'math' }],
      ['code_apply_patch', { beat_id: 'b2', file_path: 'chord.py' }, { beatId: 'b2', pane: 'code' }],
      ['stage_mount_sim', { beat_id: 'b2', sim_id: 'sim-1', title: 'Piano Keys' }, { beatId: 'b2', pane: 'sim' }],
      ['checkpoint_prompt', { beat_id: 'b2', question: 'Which note is the fifth?', anchor: { pane: 'sim' } }, { beatId: 'b2', pane: 'sim' }],
      ['course_start_planning', { topic: 'Harmony' }, {}],
      ['course_commit_outline', { title: 'Harmony 101' }, {}],
      ['course_complete', { summary: 'Wrapped up triads.' }, {}],
      ['learner_memory', { action: 'upsert_concept', label: 'Triads' }, {}],
      ['unknown_course_tool', {}, {}],
    ]
    expect(COURSE_CLIENT_TOOL_NAMES).toHaveLength(12)
    for (const [toolName, rawArgs, expectedParams] of toolSamples) {
      openStageSpy.mockClear()
      let expanded = true
      const cardView = render(createElement(CourseToolCard, {
        toolName,
        callId: `call-${toolName}`,
        phase: 'result',
        block: {
          kind: 'tool-result',
          seq: 1,
          time: 100,
          callId: `call-${toolName}`,
          name: toolName,
          args: PartialArguments.fromObject(rawArgs),
          call: null,
          callTime: null,
          content: [{ type: 'text', text: toolName === 'course_complete' ? 'Failure detail' : 'Committed ok' }],
          isError: toolName === 'course_complete',
        },
        useDisclosure: () => ({ expanded, setExpanded: (v: boolean) => { expanded = v }, toggle: () => { expanded = !expanded } }),
        openFile: vi.fn(),
        loadImage: vi.fn(),
        inspect: toolName === 'speak_beat' ? inspectSpy : undefined,
        openStage: openStageSpy,
        t,
      } as never))
      fireEvent.click(cardView.getByTestId('course-toolview-open-stage'))
      expect(openStageSpy).toHaveBeenCalledWith(expectedParams)
      if (toolName === 'speak_beat') {
        fireEvent.click(cardView.getByText(en['toolview.inspectCall']))
        expect(inspectSpy).toHaveBeenCalledOnce()
      }
      cardView.unmount()
    }
    // Pending phase (`preparing`) renders cleanly without result body
    const pendingCard = render(createElement(CourseToolCard, {
      toolName: 'speak_beat',
      callId: 'call-pending',
      phase: 'preparing',
      block: { phase: 'preparing', callId: 'call-pending', name: 'speak_beat', turn: 1, step: 1, time: 100, subCalls: [], args: PartialArguments.EMPTY },
      useDisclosure: () => ({ expanded: false, setExpanded: vi.fn(), toggle: vi.fn() }),
      openFile: vi.fn(),
      loadImage: vi.fn(),
      openStage: openStageSpy,
      t,
    } as never))
    expect(pendingCard.container.textContent).toContain(en['toolview.speakBeat'])
    pendingCard.unmount()

    // 5. CourseInputDock: hidden when IDLE or stage visible; shown when active & hidden
    const dockSessionId = SessionId('dock-sess')
    const dockOpenSpy = vi.fn()
    let dockVisibleSet: ReadonlySet<SessionId> = new Set()
    let dockProj: CourseState | null = createInitialCourseState()
    const makeDockProps = () => ({
      sessionId: dockSessionId,
      useProjection: () => dockProj,
      useStageVisible: (sel: (s: ReadonlySet<SessionId>) => boolean) => sel(dockVisibleSet),
      openStage: dockOpenSpy,
      t,
    })
    const dockView = render(createElement(CourseInputDock, makeDockProps() as never))
    expect(dockView.queryByTestId('course-input-dock')).toBeNull()

    dockProj = liveTwoBeats
    dockView.rerender(createElement(CourseInputDock, makeDockProps() as never))
    expect(dockView.getByTestId('course-input-dock').textContent).toContain('Music Harmony')
    expect(dockView.getByTestId('course-input-dock').textContent).toContain('Beat 2 / 2')
    fireEvent.click(dockView.getByTestId('course-input-dock-open'))
    expect(dockOpenSpy).toHaveBeenCalledOnce()

    // Also cover PLANNING & CHECKPOINT & PAUSED_QA & COMPLETED dock badges
    dockProj = transitionCourseState(createInitialCourseState(), { type: 'START_PLANNING', topic: 'Plan Topic' }).state
    dockView.rerender(createElement(CourseInputDock, makeDockProps() as never))
    expect(dockView.getByTestId('course-input-dock').textContent).toContain(en['stage.phasePlanning'])

    dockProj = transitionCourseState(liveTwoBeats, {
      type: 'ENTER_CHECKPOINT',
      checkpointId: 'cp-dock',
      beatId: 'b2',
      kind: 'short_answer',
      question: 'Check?',
    }).state
    dockView.rerender(createElement(CourseInputDock, makeDockProps() as never))
    expect(dockView.getByTestId('course-input-dock').textContent).toContain(en['stage.phaseCheckpoint'])

    // Hidden automatically while course stage tab is visible
    dockVisibleSet = new Set([dockSessionId])
    dockView.rerender(createElement(CourseInputDock, makeDockProps() as never))
    expect(dockView.queryByTestId('course-input-dock')).toBeNull()
    dockView.unmount()

    // 6. CourseSelectionAction: hidden in side/subagent, sends trimmed selection in main session
    const teachSelectionSpy = vi.fn()
    const clearSelectionSpy = vi.fn()
    const dismissSpy = vi.fn()
    const mainId = SessionId('main-sel')
    const sideId = SessionId('side-sel')
    const sessionList = {
      byId: {
        [mainId]: { origin: 'user' },
        [sideId]: { origin: 'side' },
      },
    }
    const sideSelView = render(createElement(CourseSelectionAction, {
      sessionId: sideId,
      readText: () => 'ignored',
      clearSelection: clearSelectionSpy,
      dismiss: dismissSpy,
      useSessions: (sel: (l: typeof sessionList) => boolean) => sel(sessionList),
      teachSelectionOnStage: teachSelectionSpy,
      t,
    } as never))
    expect(sideSelView.queryByTestId('course-selection-action')).toBeNull()
    sideSelView.unmount()

    let selectedText: string | null = '  Harmonic series  '
    const mainSelView = render(createElement(CourseSelectionAction, {
      sessionId: mainId,
      readText: () => selectedText,
      clearSelection: clearSelectionSpy,
      dismiss: dismissSpy,
      useSessions: (sel: (l: typeof sessionList) => boolean) => sel(sessionList),
      teachSelectionOnStage: teachSelectionSpy,
      t,
    } as never))
    const selBtn = mainSelView.getByTestId('course-selection-action')
    fireEvent.pointerDown(selBtn)
    fireEvent.click(selBtn)
    expect(teachSelectionSpy).toHaveBeenCalledWith(mainId, 'Harmonic series')
    expect(clearSelectionSpy).toHaveBeenCalledOnce()
    expect(dismissSpy).toHaveBeenCalledOnce()

    // Empty/null selection dismisses cleanly without opening stage
    selectedText = '   '
    fireEvent.click(selBtn)
    expect(teachSelectionSpy).toHaveBeenCalledTimes(1)
    expect(dismissSpy).toHaveBeenCalledTimes(2)
    mainSelView.unmount()
  })
})
