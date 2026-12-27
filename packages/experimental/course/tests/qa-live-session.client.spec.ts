// @vitest-environment jsdom
/**
 * Decision 2-A live Q&A session embedding (`ctx.sessions.retain` + `SessionProvider`
 * + `renderFactorySlot('conversation.content')`), `turn/end` takeaway candidate
 * extraction, interactive Checkpoint controls (`single_choice` / `short_answer` /
 * `predict_sim` / skip), and Mock mode fallback preservation.
 */

import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { MutableSessionEventSource } from '@deepseek-ai/dsh-api-session-controller/client'
import type { SessionEventLikeEntry, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { en, type NS } from '../src/client/locales.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()
import {
  extractQaSummaryCandidate,
  hasQaTurnEnded,
  QA_SUMMARY_MAX_CHARS,
  retainCourseQaSession,
  type LiveQaHost,
} from '../src/client/qa-live-session.ts'
import { CourseQaConversation } from '../src/client/stage/CourseSlotViews.tsx'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { QaOverlay } from '../src/client/stage/QaOverlay.tsx'
import type { CourseState } from '../src/types.ts'

afterEach(cleanup)

const t: TranslateNS<typeof NS> = (key, params) => {
  const dict: Readonly<Record<string, string>> = en
  let out = dict[key] ?? key
  if (params !== undefined) {
    for (const [k, v] of Object.entries(params)) {
      out = out.replaceAll(`{${k}}`, String(v))
    }
  }
  return out
}

function assistantEntry(turn: number, seq: number, text: string): SessionEventLikeEntry {
  return {
    type: 'event',
    event: {
      type: 'assistant/message',
      seq: SessionSeq(seq),
      time: 1_700_000_000_000 + seq,
      surfaceOp: 'append',
      data: {
        turn,
        step: 1,
        message: {
          id: brandString<MessageId>(`msg-${seq}`),
          role: 'assistant',
          source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
          content: [{ type: 'text', text }],
        },
        stream: [],
      },
    },
  }
}

function turnEndEntry(turn: number, seq: number, kind: 'completed' | 'forked' = 'completed'): SessionEventLikeEntry {
  return {
    type: 'event',
    event: {
      type: 'turn/end',
      seq: SessionSeq(seq),
      time: 1_700_000_000_000 + seq,
      data: { turn, reason: { kind } },
    },
  }
}

function createBaseLiveState(overrides: Partial<CourseState> = {}): CourseState {
  return {
    phase: 'CHECKPOINT',
    planningTopic: null,
    planningGoal: null,
    planningTargetLevel: null,
    outline: {
      courseId: 'c-live-1',
      title: 'Simple Pendulum',
      topic: 'Harmonic motion',
      beatsCount: 4,
      verifiedArtifacts: [],
    },
    activePane: 'sim',
    math: { steps: [], highlightedStepId: null },
    code: { activeFilePath: null, files: {} },
    sim: {
      simId: 'pendulum-1',
      beatId: 'beat-1',
      renderer: 'canvas',
      title: 'Simple Pendulum Sim',
      mountRevision: 1,
      htmlBundle: '<!doctype html><html><body></body></html>',
      aspectRatio: '16:9',
      autoPlay: true,
      controls: [
        { name: 'length', label: 'Length', kind: 'slider', min: 0.5, max: 4, step: 0.1, default_value: 2 },
      ],
      params: { length: 2, g: 9.81 },
    },
    beats: [],
    beatFrames: [],
    activeCheckpoint: null,
    settledCheckpoints: [],
    activeQa: null,
    lastSummary: null,
    ...overrides,
  }
}

describe('qa-live-session pure summary extraction and child retention', () => {
  it('extracts a bounded summaryNote candidate only after a non-forked turn/end settles', () => {
    const syntheticForkOnly: SessionEventLikeEntry[] = [
      assistantEntry(1, 1, 'Inherited main-course turn interrupted at fork.'),
      turnEndEntry(1, 2, 'forked'),
    ]
    expect(hasQaTurnEnded(syntheticForkOnly)).toBe(false)
    expect(extractQaSummaryCandidate(syntheticForkOnly)).toBeNull()

    const inFlight: SessionEventLikeEntry[] = [
      ...syntheticForkOnly,
      assistantEntry(2, 3, 'Gravity and inertial mass cancel out on both sides of the equation.'),
    ]
    expect(hasQaTurnEnded(inFlight)).toBe(false)
    expect(extractQaSummaryCandidate(inFlight)).toBeNull()

    const settled: SessionEventLikeEntry[] = [
      ...inFlight,
      turnEndEntry(2, 4, 'completed'),
    ]
    expect(hasQaTurnEnded(settled)).toBe(true)
    expect(extractQaSummaryCandidate(settled)).toBe(
      'Gravity and inertial mass cancel out on both sides of the equation.',
    )

    const longText = 'A'.repeat(QA_SUMMARY_MAX_CHARS + 40)
    const multiTurn: SessionEventLikeEntry[] = [
      ...settled,
      assistantEntry(3, 5, longText),
      turnEndEntry(3, 6, 'completed'),
    ]
    const bounded = extractQaSummaryCandidate(multiTurn)
    expect(bounded).not.toBeNull()
    expect(bounded!.length).toBe(QA_SUMMARY_MAX_CHARS)
    expect(bounded!.endsWith('…')).toBe(true)
  })

  it('waits for child listing, retains with conversation facet, folds inherited history, and unfolds once on release', async () => {
    const qaId = SessionId('qa-child-retain-1')
    const list = createSnapshotStore<{ ids: SessionId[]; byId: Record<string, { id: SessionId }> }>({
      ids: [],
      byId: {},
    })
    const release = vi.fn()
    const eventSource = new MutableSessionEventSource()
    const binding = { sessionId: qaId, eventSource }
    const retain = vi.fn(() => ({
      sessionId: qaId,
      binding,
      ready: Promise.resolve(binding),
      release,
      [Symbol.dispose]: release,
    }))
    const setInheritedHistoryFolded = vi.fn()
    const uiConversation = { binding: vi.fn(() => ({ setInheritedHistoryFolded })) }
    const abort = new AbortController()

    const pending = retainCourseQaSession(
      { retain: retain as never, list: list as never },
      uiConversation as never,
      qaId,
      abort.signal,
    )
    expect(retain).not.toHaveBeenCalled()

    list.set({ ids: [qaId], byId: { [qaId]: { id: qaId } } })
    const ref = await pending
    expect(retain).toHaveBeenCalledExactlyOnceWith(qaId, {
      source: 'courseQa',
      facets: { conversation: true },
      signal: abort.signal,
    })
    expect(setInheritedHistoryFolded).toHaveBeenCalledExactlyOnceWith(true)

    // Aborting unfolds inherited history and releases once; a subsequent explicit release is a no-op.
    abort.abort()
    ref.release()
    expect(setInheritedHistoryFolded).toHaveBeenCalledTimes(2)
    expect(setInheritedHistoryFolded).toHaveBeenLastCalledWith(false)
    expect(release).toHaveBeenCalledOnce()
  })
})

describe('QaOverlay Decision 2-A native embedded Conversation and summaryNote flow', () => {
  it('mounts SessionProvider + renderFactorySlot(conversation.content), extracts summaryNote on turn/end, and passes it on Back to class', async () => {
    const qaId = SessionId('qa-live-overlay-1')
    const eventSource = new MutableSessionEventSource()
    const release = vi.fn()
    const fakeReference: SessionReference = {
      sessionId: qaId,
      binding: {
        sessionId: qaId,
        eventSource,
        session: {} as never,
        ctx: {} as never,
      },
      ready: Promise.resolve({} as never),
      release,
      [Symbol.dispose]: release,
    }

    const deferred = Promise.withResolvers<SessionReference>()
    const retainedByProvider = vi.fn()
    const factoryInputs: { variant: string; phase: string; hero: boolean }[] = []

    const renderFactorySlot = (
      _name: string,
      input: { variant: string; phase: string; hero: boolean; onWorkspaceSelected: () => Promise<void> },
      options: { slots: { views: (props: { renderSlot: (name: string, owner: object) => ReactNode }) => ReactNode } },
    ): ReactNode => {
      factoryInputs.push({ variant: input.variant, phase: input.phase, hero: input.hero })
      return options.slots.views({
        renderSlot: (name, owner) => createElement('div', { 'data-testid': 'embedded-chat-slot' }, `${name}:${JSON.stringify(owner)}`),
      })
    }

    const liveSession: LiveQaHost = {
      retainSession: () => deferred.promise,
      SessionProvider: ({ session, children }) => {
        retainedByProvider(session)
        return createElement('div', { 'data-testid': 'session-provider-wrap' }, children)
      },
      renderConversation: () => createElement(CourseQaConversation, {
        useSession: (selector: (s: { openState: string }) => unknown) => selector({ openState: 'open' }),
        renderFactorySlot,
      } as never),
    }

    const onBackToClass = vi.fn()
    const view = render(
      createElement(QaOverlay, {
        qaSessionId: qaId,
        contextTitle: 'step-3 · Small angle period',
        serializedContext: 'T = 2*pi*sqrt(L/g)',
        question: 'Why does mass cancel out?',
        answerStatus: 'streaming',
        answerText: '',
        resumeBeatLabel: 'beat-2',
        liveSession,
        onBackToClass,
        t,
      }),
    )

    // Loading state while retainSession is pending
    expect(view.getByRole('status').textContent).toBe(en['qa.liveLoading'])

    // Child session resolves -> SessionProvider + CourseQaConversation mount
    deferred.resolve(fakeReference)
    await waitFor(() => {
      expect(view.getByTestId('embedded-chat-slot').textContent).toBe('conversation.session:{"view":"chat"}')
    })
    expect(retainedByProvider).toHaveBeenCalledWith(fakeReference)
    expect(factoryInputs).toEqual([{ variant: 'embedded', phase: 'active', hero: false }])

    // Before turn/end, summary input stays empty
    const summaryInput = view.getByTestId('course-qa-summary-input') as HTMLTextAreaElement
    expect(summaryInput.value).toBe('')

    // Emit assistant answer + turn/end -> auto-populates summaryNote candidate
    eventSource.replace([
      assistantEntry(1, 1, 'Gravitational force and inertia are both proportional to mass m, so m cancels out.'),
      turnEndEntry(1, 2),
    ], false)
    await waitFor(() => {
      expect(summaryInput.value).toContain('m cancels out')
    })

    // Click Back to class -> passes summaryNote candidate to callback
    fireEvent.click(view.getByRole('button', { name: en['qa.backToClass'] }))
    expect(onBackToClass).toHaveBeenCalledExactlyOnceWith(
      'Gravitational force and inertia are both proportional to mass m, so m cancels out.',
    )

    view.unmount()
    expect(release).toHaveBeenCalledOnce()
  })

  it('shows an error alert when child session retention fails', async () => {
    const liveSession: LiveQaHost = {
      retainSession: () => Promise.reject(new Error('session vanished')),
      SessionProvider: ({ children }) => createElement('div', null, children),
      renderConversation: () => null,
    }
    const view = render(
      createElement(QaOverlay, {
        qaSessionId: SessionId('qa-missing-1'),
        contextTitle: 'step-1',
        serializedContext: 'F = ma',
        question: 'Check?',
        answerStatus: 'streaming',
        answerText: '',
        resumeBeatLabel: 'beat-1',
        liveSession,
        onBackToClass: vi.fn(),
        t,
      }),
    )
    await waitFor(() => {
      expect(view.getByRole('alert').textContent).toContain('session vanished')
    })
  })
})

describe('CourseStageView interactive Checkpoint card and Mock fallback', () => {
  it('supports single_choice selection and submit', async () => {
    const onSubmitCheckpoint = vi.fn<(id: string, answer: string, elapsedMs: number) => Promise<void>>(
      () => Promise.resolve(),
    )
    const state = createBaseLiveState({
      activeCheckpoint: {
        checkpointId: 'cp-single-1',
        beatId: 'beat-2',
        kind: 'single_choice',
        question: 'How does doubling pendulum length L affect period T?',
        options: [
          { id: 'A', label: 'Period doubles' },
          { id: 'B', label: 'Period increases by sqrt(2)' },
        ],
        allowSkip: false,
      },
    })
    const view = render(
      createElement(CourseStageView, {
        projection: state,
        onSubmitCheckpoint,
        onSkipCheckpoint: vi.fn(),
        t,
      }),
    )

    const submitBtn = view.getByRole('button', { name: en['stage.checkpointSubmit'] }) as HTMLButtonElement
    expect(submitBtn.disabled).toBe(true)
    expect(view.queryByRole('button', { name: en['stage.checkpointSkip'] })).toBeNull()

    fireEvent.click(view.getByRole('radio', { name: /Period increases by sqrt\(2\)/ }))
    expect(submitBtn.disabled).toBe(false)
    fireEvent.click(submitBtn)

    await waitFor(() => {
      expect(onSubmitCheckpoint).toHaveBeenCalledOnce()
    })
    expect(onSubmitCheckpoint.mock.calls[0]![0]).toBe('cp-single-1')
    expect(onSubmitCheckpoint.mock.calls[0]![1]).toBe('B')
    expect(typeof onSubmitCheckpoint.mock.calls[0]![2]).toBe('number')
  })

  it('supports short_answer input and skippable checkpoint skip callback', async () => {
    const onSubmitCheckpoint = vi.fn<(id: string, answer: string, elapsedMs: number) => Promise<void>>(
      () => Promise.resolve(),
    )
    const onSkipCheckpoint = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve())
    const state = createBaseLiveState({
      activeCheckpoint: {
        checkpointId: 'cp-short-1',
        beatId: 'beat-3',
        kind: 'short_answer',
        question: 'Explain why small-angle approximation replaces sin(theta) with theta.',
        allowSkip: true,
      },
    })
    const view = render(
      createElement(CourseStageView, {
        projection: state,
        onSubmitCheckpoint,
        onSkipCheckpoint,
        t,
      }),
    )

    const textarea = view.getByLabelText(en['stage.checkpointAnswerLabel']) as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'First-order Taylor expansion around zero.' } })
    fireEvent.click(view.getByRole('button', { name: en['stage.checkpointSubmit'] }))
    await waitFor(() => {
      expect(onSubmitCheckpoint).toHaveBeenCalledWith(
        'cp-short-1',
        'First-order Taylor expansion around zero.',
        expect.any(Number),
      )
    })

    fireEvent.click(view.getByRole('button', { name: en['stage.checkpointSkip'] }))
    await waitFor(() => {
      expect(onSkipCheckpoint).toHaveBeenCalledExactlyOnceWith('cp-short-1')
    })
  })

  it('supports predict_sim attaching current sim params snapshot and preserves Mock fallback when projection is null', async () => {
    const onSubmitCheckpoint = vi.fn<(id: string, answer: string, elapsedMs: number) => Promise<void>>(
      () => Promise.resolve(),
    )
    const state = createBaseLiveState({
      activeCheckpoint: {
        checkpointId: 'cp-sim-1',
        beatId: 'beat-4',
        kind: 'predict_sim',
        question: 'Predict the swing period with the current pendulum parameters.',
        allowSkip: false,
      },
    })
    const view = render(
      createElement(CourseStageView, {
        projection: state,
        onSubmitCheckpoint,
        t,
      }),
    )

    fireEvent.click(view.getByRole('button', { name: en['stage.checkpointAttachSimSnapshot'] }))
    const textarea = view.getByLabelText(en['stage.checkpointAnswerLabel']) as HTMLTextAreaElement
    expect(textarea.value).toContain('length=2')
    expect(textarea.value).toContain('g=9.81')

    fireEvent.click(view.getByRole('button', { name: en['stage.checkpointSubmit'] }))
    await waitFor(() => {
      expect(onSubmitCheckpoint).toHaveBeenCalledOnce()
    })
    expect(onSubmitCheckpoint.mock.calls[0]![1]).toContain('length=2')

    // Idle landing screen appears when projection is null, and the demo link launches the Mock Pendulum Demo
    view.rerender(createElement(CourseStageView, { projection: null, initialVoiceEnabled: false, t }))
    expect(view.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('idle')
    fireEvent.click(view.getByTestId('course-enter-demo'))
    expect(view.getByTestId('course-stage-root').getAttribute('data-stage-source')).toBe('mock')
  })
})
