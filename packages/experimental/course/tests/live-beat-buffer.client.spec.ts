// @vitest-environment jsdom
/**
 * Integration tests for the ordered per-beat visual buffering queue (Decision 5-A):
 * - simulates 1 model turn emitting 4–5 beats consecutively and asserts Math / Code / Sim
 *   visuals and Checkpoints advance strictly in beat order without skipping or overwriting;
 * - verifies raise-hand pause (including in-flight beat arrival before Host PAUSED_QA)
 *   and back-to-class resume from the exact current beat;
 * - verifies explicit jump-to-latest catch-up and silent word-count fallback when voice is off;
 * - verifies backward compatibility for legacy projections without `beatFrames`;
 * - exercises end-to-end rendering inside `CourseStageView`.
 */

import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import type { TtsPlaybackEngine, TtsPlaybackHandle } from '../src/client/audio/tts-backends.ts'
import {
  createLiveBeatBufferState,
  LiveBeatBufferController,
  seekLiveBeatBufferTo,
  sliceProjectionToBeatFrame,
} from '../src/client/live-beat-buffer.ts'
import { en, type NS } from '../src/client/locales.ts'
import { CourseStageView } from '../src/client/stage/CourseStage.tsx'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from '../src/tts-types.ts'
import type { CourseState } from '../src/types.ts'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()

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

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve()
  }
}

interface ControlledPlayItem {
  readonly audio: TtsPreparedAudio
  paused: boolean
  cancelled: boolean
  finish: () => void
}

function createControlledPlayback(): {
  readonly items: ControlledPlayItem[]
  readonly player: TtsPlaybackEngine
} {
  const items: ControlledPlayItem[] = []
  const player: TtsPlaybackEngine = {
    play(audio, signal): TtsPlaybackHandle {
      const deferred = Promise.withResolvers<undefined>()
      const item: ControlledPlayItem = {
        audio,
        paused: false,
        cancelled: false,
        finish: () => { deferred.resolve(undefined) },
      }
      items.push(item)
      signal.addEventListener('abort', () => {
        item.cancelled = true
        deferred.resolve(undefined)
      }, { once: true })
      return {
        finished: deferred.promise.then(() => undefined),
        pause() { item.paused = true },
        resume() { item.paused = false },
        cancel() {
          item.cancelled = true
          deferred.resolve(undefined)
        },
      }
    },
  }
  return { items, player }
}

function createInstantTtsBackend(): {
  readonly requests: { readonly beatId: string; readonly signal: AbortSignal }[]
  readonly backend: TtsBackend
} {
  const requests: { readonly beatId: string; readonly signal: AbortSignal }[] = []
  const backend: TtsBackend = {
    kind: 'host-text-to-speech',
    isAvailable: () => true,
    synthesize(req: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      requests.push({ beatId: req.beatId, signal })
      return Promise.resolve({
        kind: 'pcm-s16le',
        sampleRate: 24_000,
        pcmBytes: new Uint8Array(480),
        durationMs: 10,
        backend: 'host-text-to-speech',
      })
    },
  }
  return { requests, backend }
}

/**
 * Build a deterministic multi-beat sequence through the real Host state machine,
 * simulating 1 model turn committing 4 beats across Math, Code, Sim, Math + Checkpoint.
 */
function buildFourBeatTurnStates(): {
  readonly afterOutline: CourseState
  readonly afterBeat1: CourseState
  readonly afterBeat2: CourseState
  readonly afterBeat3: CourseState
  readonly afterBeat4WithCheckpoint: CourseState
  readonly afterBeat5: CourseState
} {
  let state = createInitialCourseState()
  state = transitionCourseState(state, { type: 'START_PLANNING', topic: 'Harmonic motion' }).state
  state = transitionCourseState(state, {
    type: 'COMMIT_OUTLINE',
    courseId: 'course-buf-1',
    title: 'Simple Pendulum',
    beatsCount: 4,
  }).state
  const afterOutline = state

  // Beat 1: Math Board step-1
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'math_append_step',
    payload: {
      beatId: 'beat-1',
      stepId: 'step-1',
      label: 'Torque equation',
      latex: '\\tau = -m g L \\sin\\theta',
    },
  }).state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-1',
    spokenScript: 'First let us write the restoring torque equation for the simple pendulum.',
    pauseAfterMs: 0,
  }).state
  const afterBeat1 = state

  // Beat 2: Code Stage pendulum.py revision 1
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'code_apply_patch',
    payload: {
      beatId: 'beat-2',
      filePath: 'pendulum.py',
      language: 'python',
      mode: 'replace',
      baseRevision: 0,
      fullContent: 'import math\ndef period(L, g=9.81):\n    return 2 * math.pi * math.sqrt(L / g)\n',
      highlightLines: [2, 3],
    },
  }).state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-2',
    spokenScript: 'Next we implement the small angle period formula in Python.',
    pauseAfterMs: 0,
  }).state
  const afterBeat2 = state

  // Beat 3: Interactive Sim mounted
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'stage_mount_sim',
    payload: {
      beatId: 'beat-3',
      simId: 'pendulum-sim',
      title: 'Pendulum Sandbox',
      renderer: 'canvas',
      htmlBundle: '<!doctype html><html><body>sim</body></html>',
      controls: [
        { kind: 'slider', name: 'length', label: 'Length', min: 0.5, max: 4, step: 0.1, default_value: 2 },
      ],
      aspectRatio: '16:9',
      autoPlay: true,
    },
  }).state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-3',
    spokenScript: 'Now watch the interactive pendulum simulation swing at two meters length.',
    pauseAfterMs: 0,
  }).state
  const afterBeat3 = state

  // Beat 4: Math Board step-2 + Code revision 2 + Checkpoint
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'code_apply_patch',
    payload: {
      beatId: 'beat-4',
      filePath: 'pendulum.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [{ start_line: 3, delete_count: 1, insert_lines: ['    return 2.0 * math.pi * math.sqrt(L / g)', 'print(period(2.0))'] }],
      highlightLines: [4],
    },
  }).state
  state = transitionCourseState(state, {
    type: 'STAGE_MUTATION',
    tool: 'math_append_step',
    payload: {
      beatId: 'beat-4',
      stepId: 'step-2',
      label: 'Small-angle period',
      latex: 'T = 2\\pi\\sqrt{\\frac{L}{g}}',
      derivedFrom: ['step-1'],
    },
  }).state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-4',
    spokenScript: 'Finally notice how the period depends only on length and gravity, not mass.',
    pauseAfterMs: 0,
  }).state
  const stateBeforeCheckpoint = state
  const afterBeat4WithCheckpoint = transitionCourseState(state, {
    type: 'ENTER_CHECKPOINT',
    checkpointId: 'cp-4',
    beatId: 'beat-4',
    kind: 'single_choice',
    question: 'Does doubling mass change the small-angle period?',
    options: [
      { id: 'A', label: 'Yes, it doubles' },
      { id: 'B', label: 'No, period is independent of mass' },
    ],
    allowSkip: true,
  }).state

  // Optional 5th beat built off pre-checkpoint TEACHING state
  const afterBeat5 = transitionCourseState(stateBeforeCheckpoint, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-5',
    spokenScript: 'Let us summarize the energy exchange between kinetic and potential forms.',
    pauseAfterMs: 0,
  }).state

  return { afterOutline, afterBeat1, afterBeat2, afterBeat3, afterBeat4WithCheckpoint, afterBeat5 }
}

describe('LiveBeatBufferController ordered multi-beat buffering (Decision 5-A)', () => {
  it('advances Math, Code, Sim, and Checkpoint visuals strictly beat-by-beat when 4 beats arrive in one burst', async () => {
    const { afterOutline, afterBeat4WithCheckpoint } = buildFourBeatTurnStates()
    const { items, player } = createControlledPlayback()
    const { backend } = createInstantTtsBackend()

    let controller: LiveBeatBufferController | null = null
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: true,
      callbacks: {
        onBeatStart: index => controller?.handleQueueBeatStart(index),
        onQueueComplete: () => controller?.handleQueueComplete(),
      },
    })
    controller = new LiveBeatBufferController(queue)

    // Stage attached when course enters TEACHING (0 beats committed), then 4-beat turn lands
    controller.ingestProjection(afterOutline)
    controller.ingestProjection(afterBeat4WithCheckpoint)
    await flushMicrotasks()

    // Beat 1: ONLY step-1, no code file, no sim, checkpoint held back
    let snap = controller.getSnapshot()
    expect(snap.displayIndex).toBe(0)
    expect(snap.totalFrames).toBe(4)
    expect(snap.bufferedBehindCount).toBe(3)
    expect(snap.isBehindLatest).toBe(true)
    expect(snap.effectiveProjection?.activePane).toBe('math')
    expect(snap.effectiveProjection?.math.steps.map(s => s.stepId)).toEqual(['step-1'])
    expect(Object.keys(snap.effectiveProjection?.code.files ?? {})).toEqual([])
    expect(snap.effectiveProjection?.sim).toBeNull()
    expect(snap.effectiveProjection?.activeCheckpoint).toBeNull()
    expect(snap.effectiveProjection?.beats.map(b => b.beatId)).toEqual(['beat-1'])

    // Finish Beat 1 -> advances to Beat 2 (Code Stage appears with beat-2 highlights; Sim still absent)
    expect(items).toHaveLength(1)
    items[0]!.finish()
    await flushMicrotasks()

    snap = controller.getSnapshot()
    expect(snap.displayIndex).toBe(1)
    expect(snap.bufferedBehindCount).toBe(2)
    expect(snap.effectiveProjection?.activePane).toBe('code')
    expect(snap.effectiveProjection?.math.steps.map(s => s.stepId)).toEqual(['step-1'])
    expect(snap.effectiveProjection?.code.activeFilePath).toBe('pendulum.py')
    expect(snap.effectiveProjection?.code.files['pendulum.py']?.revision).toBe(1)
    expect(snap.effectiveProjection?.code.files['pendulum.py']?.highlightLines).toEqual([2, 3])
    expect(snap.effectiveProjection?.sim).toBeNull()
    expect(snap.effectiveProjection?.activeCheckpoint).toBeNull()

    // Finish Beat 2 -> advances to Beat 3 (Sim mounts with length=2; step-2 and checkpoint still held back)
    expect(items).toHaveLength(2)
    items[1]!.finish()
    await flushMicrotasks()

    snap = controller.getSnapshot()
    expect(snap.displayIndex).toBe(2)
    expect(snap.bufferedBehindCount).toBe(1)
    expect(snap.effectiveProjection?.activePane).toBe('sim')
    expect(snap.effectiveProjection?.sim?.simId).toBe('pendulum-sim')
    expect(snap.effectiveProjection?.sim?.params['length']).toBe(2)
    expect(snap.effectiveProjection?.math.steps.map(s => s.stepId)).toEqual(['step-1'])
    expect(snap.effectiveProjection?.activeCheckpoint).toBeNull()

    // Finish Beat 3 -> advances to Beat 4 (latest: step-2 + checkpoint revealed!)
    expect(items).toHaveLength(3)
    items[2]!.finish()
    await flushMicrotasks()

    snap = controller.getSnapshot()
    expect(snap.displayIndex).toBe(3)
    expect(snap.bufferedBehindCount).toBe(0)
    expect(snap.isBehindLatest).toBe(false)
    expect(snap.effectiveProjection?.activePane).toBe('math')
    expect(snap.effectiveProjection?.math.steps.map(s => s.stepId)).toEqual(['step-1', 'step-2'])
    expect(snap.effectiveProjection?.code.files['pendulum.py']?.revision).toBe(2)
    expect(snap.effectiveProjection?.activeCheckpoint?.checkpointId).toBe('cp-4')

    // Finish Beat 4 -> tail settles cleanly
    expect(items).toHaveLength(4)
    items[3]!.finish()
    await flushMicrotasks()
    expect(controller.getSnapshot().state.atTailIdle).toBe(true)

    controller.dispose()
    queue.dispose()
  })

  it('pauses on raise-hand (staying paused if in-flight beats arrive before PAUSED_QA) and resumes from current beat', async () => {
    const { afterOutline, afterBeat2, afterBeat3, afterBeat5 } = buildFourBeatTurnStates()
    const { items, player } = createControlledPlayback()
    const { requests, backend } = createInstantTtsBackend()

    let controller: LiveBeatBufferController | null = null
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: true,
      callbacks: {
        onBeatStart: index => controller?.handleQueueBeatStart(index),
        onQueueComplete: () => controller?.handleQueueComplete(),
      },
    })
    controller = new LiveBeatBufferController(queue)

    // Streaming arrival: stage attaches at outline, then Beat 2 (2 frames) arrives
    controller.ingestProjection(afterOutline)
    controller.ingestProjection(afterBeat2)
    await flushMicrotasks()
    controller.ingestProjection(afterBeat3)
    await flushMicrotasks()
    items[0]!.finish()
    await flushMicrotasks()
    expect(controller.getSnapshot().displayIndex).toBe(1)

    // Learner clicks Raise Hand mid-Beat 2 -> immediate pause + abort N+1 (beat-3) prefetch
    controller.pauseForQa()
    expect(controller.getSnapshot().paused).toBe(true)
    expect(controller.getSnapshot().pauseReason).toBe('qa-pending')
    expect(items[1]!.paused).toBe(true)
    const beat3Prefetch = requests.find(r => r.beatId === 'beat-3')
    expect(beat3Prefetch?.signal.aborted).toBe(true)

    // In-flight beats (Beat 4 & Beat 5) arrive while phase is still TEACHING -> must STAY paused!
    controller.ingestProjection(afterBeat5)
    await flushMicrotasks()
    expect(controller.getSnapshot().paused).toBe(true)
    expect(controller.getSnapshot().pauseReason).toBe('qa-pending')
    expect(controller.getSnapshot().displayIndex).toBe(1)
    expect(controller.getSnapshot().totalFrames).toBe(5)

    // Host commits PAUSED_QA
    const pausedProjection: CourseState = {
      ...afterBeat5,
      phase: 'PAUSED_QA',
      activeQa: {
        qaSessionId: SessionId('qa-buf-1'),
        anchor: { pane: 'code', refId: 'pendulum.py', lines: [2] },
        question: 'Why square root of L?',
        answerStatus: 'streaming',
        answerText: '',
        resumeCursor: {
          returnState: 'TEACHING',
          beatId: 'beat-2',
          activePane: 'code',
          mathStepId: 'step-1',
          codeFilePath: 'pendulum.py',
          codeRevision: 1,
          simParams: {},
          audioOffsetMs: 0,
        },
      },
    }
    controller.ingestProjection(pausedProjection)
    expect(controller.getSnapshot().pauseReason).toBe('qa')
    expect(controller.getSnapshot().displayIndex).toBe(1)

    // Host returns to TEACHING ("Back to class") -> resumes from Beat 2 (index 1), never skipping!
    controller.ingestProjection({ ...afterBeat5, phase: 'TEACHING', activeQa: null })
    await flushMicrotasks()
    expect(controller.getSnapshot().paused).toBe(false)
    expect(controller.getSnapshot().displayIndex).toBe(1)
    expect(items[1]!.paused).toBe(false)

    // Finish Beat 2 -> advances to Beat 3 (index 2)
    items[1]!.finish()
    await flushMicrotasks()
    expect(controller.getSnapshot().displayIndex).toBe(2)

    // Jump to latest immediately catches up to Beat 5 (index 4)
    controller.jumpToLatest()
    await flushMicrotasks()
    expect(controller.getSnapshot().displayIndex).toBe(4)
    expect(controller.getSnapshot().isBehindLatest).toBe(false)
    expect(controller.getSnapshot().effectiveProjection?.beats.map(b => b.beatId)).toEqual([
      'beat-1', 'beat-2', 'beat-3', 'beat-4', 'beat-5',
    ])

    controller.dispose()
    queue.dispose()
  })

  it('uses silent estimated-duration cadence when voice is disabled and stays compatible with legacy projections (empty beatFrames)', async () => {
    const { afterBeat3 } = buildFourBeatTurnStates()
    const { items, player } = createControlledPlayback()
    const { requests, backend } = createInstantTtsBackend()

    let controller: LiveBeatBufferController | null = null
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: false,
      callbacks: {
        onBeatStart: index => controller?.handleQueueBeatStart(index),
        onQueueComplete: () => controller?.handleQueueComplete(),
      },
    })
    controller = new LiveBeatBufferController(queue)

    // 1. Legacy projection (empty beatFrames) passes straight through untouched
    const legacyProjection: CourseState = {
      ...afterBeat3,
      beatFrames: [],
    }
    controller.ingestProjection(legacyProjection)
    await flushMicrotasks()
    expect(controller.getSnapshot().totalFrames).toBe(0)
    expect(controller.getSnapshot().isBehindLatest).toBe(false)
    expect(controller.getSnapshot().effectiveProjection).toBe(legacyProjection)
    expect(sliceProjectionToBeatFrame(legacyProjection, null, false)).toBe(legacyProjection)
    expect(items).toHaveLength(0)

    // 2. Active projection with voiceEnabled=false advances via silent-timer without touching TTS backend
    controller.ingestProjection(afterBeat3)
    await flushMicrotasks()
    expect(requests).toHaveLength(0)
    expect(items).toHaveLength(1)
    const firstAudio = items[0]!.audio
    expect(firstAudio.kind).toBe('silent')
    if (firstAudio.kind === 'silent') {
      expect(firstAudio.durationMs).toBeGreaterThan(0)
    }
    expect(controller.getSnapshot().displayIndex).toBe(0)

    items[0]!.finish()
    await flushMicrotasks()
    expect(controller.getSnapshot().displayIndex).toBe(1)
    expect(items[1]!.audio.kind).toBe('silent')

    controller.dispose()
    queue.dispose()
  })
})

describe('CourseStageView integration with live ordered beat buffering', () => {
  it('renders buffered progress, advances visuals beat-by-beat, and jumps to latest on click', async () => {
    const { afterOutline, afterBeat4WithCheckpoint } = buildFourBeatTurnStates()
    const { items, player } = createControlledPlayback()
    const { backend } = createInstantTtsBackend()

    const view = render(
      createElement(CourseStageView, {
        projection: afterOutline,
        ttsBackend: backend,
        ttsPlayer: player,
        initialVoiceEnabled: true,
        t,
      }),
    )

    // 4-beat turn arrives live after stage attached -> buffers and plays Beat 1..4 in order
    view.rerender(
      createElement(CourseStageView, {
        projection: afterBeat4WithCheckpoint,
        ttsBackend: backend,
        ttsPlayer: player,
        initialVoiceEnabled: true,
        t,
      }),
    )

    // Beat 1 initially visible: progress "Beat 1 / 4", "+3 queued", Jump button present, Checkpoint hidden
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 1 / 4')
    })
    expect(view.getByTestId('course-live-buffered-badge').textContent).toBe('+3 queued')
    expect(view.queryByTestId('course-checkpoint-card')).toBeNull()
    expect(view.container.textContent).toContain('restoring torque equation')

    // Complete Beat 1 -> UI advances to Beat 2
    await act(async () => {
      items[0]!.finish()
      await flushMicrotasks()
    })
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 2 / 4')
    })
    expect(view.getByTestId('course-live-buffered-badge').textContent).toBe('+2 queued')
    expect(view.container.textContent).toContain('small angle period formula in Python')

    // Click "Jump to latest" -> immediately catches up to Beat 4 and reveals Checkpoint card
    fireEvent.click(view.getByTestId('course-jump-to-latest'))
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 4 / 4')
    })
    expect(view.queryByTestId('course-live-buffered-badge')).toBeNull()
    expect(view.queryByTestId('course-jump-to-latest')).toBeNull()
    expect(view.getByTestId('course-checkpoint-card')).toBeDefined()

    // Live beat scrubbing: step backward via prev button and jump directly via progress segment
    fireEvent.click(view.getByTestId('course-live-prev-beat'))
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 3 / 4')
    })
    expect(view.queryByTestId('course-checkpoint-card')).toBeNull()

    fireEvent.click(view.getByTestId('course-live-beat-segment-1'))
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 1 / 4')
    })
    expect(view.container.textContent).toContain('restoring torque equation')

    fireEvent.click(view.getByTestId('course-live-next-beat'))
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 2 / 4')
    })

    // Searchable transcript drawer: filter and jump straight to Beat 4
    fireEvent.click(view.getByTestId('course-transcript-toggle'))
    expect(view.getByTestId('course-transcript-drawer')).toBeDefined()
    const searchInput = view.getByTestId('course-transcript-search')
    fireEvent.change(searchInput, { target: { value: 'gravity' } })
    const matchingButtons = view.getByTestId('course-transcript-drawer').querySelectorAll('button[data-beat-index]')
    expect(matchingButtons).toHaveLength(1)
    fireEvent.click(matchingButtons[0]!)
    await waitFor(() => {
      expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 4 / 4')
    })

    // No-match search and Escape close
    fireEvent.change(searchInput, { target: { value: 'zzzz-no-such-phrase' } })
    expect(view.getByTestId('course-transcript-drawer').textContent).toContain(en['stage.transcriptNoMatch'])
    fireEvent.keyDown(view.getByTestId('course-transcript-drawer'), { key: 'Escape' })
    expect(view.queryByTestId('course-transcript-drawer')).toBeNull()
  })

  it('supports pure seekLiveBeatBufferTo, controller prev/next/seek scrubbing, QA lock, and COMPLETED tail-idle preservation', async () => {
    // Empty state is a no-op
    const emptyState = createLiveBeatBufferState()
    expect(seekLiveBeatBufferTo(emptyState, 0)).toBe(emptyState)

    const { afterBeat4WithCheckpoint } = buildFourBeatTurnStates()
    const settled = transitionCourseState(afterBeat4WithCheckpoint, {
      type: 'SKIP_CHECKPOINT',
      checkpointId: 'cp-4',
    }).state
    const completed = transitionCourseState(settled, {
      type: 'COMPLETE_COURSE',
      summary: 'Pendulum mastered.',
    }).state

    const { player } = createControlledPlayback()
    const { backend } = createInstantTtsBackend()
    let controller: LiveBeatBufferController | null = null
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: true,
      callbacks: {
        onBeatStart: index => controller?.handleQueueBeatStart(index),
        onQueueComplete: () => controller?.handleQueueComplete(),
      },
    })
    controller = new LiveBeatBufferController(queue, { skipHistoricalOnAttach: false })

    // Ingesting a COMPLETED course lands cleanly at the latest frame in tail-idle without auto-playing
    controller.ingestProjection(completed)
    await flushMicrotasks()
    expect(controller.getSnapshot().displayIndex).toBe(3)
    expect(controller.getSnapshot().state.atTailIdle).toBe(true)

    // Stepping backward while tail-idle pauses in review mode at Beat 3 (index 2) without blasting audio
    controller.stepPrevious()
    expect(controller.getSnapshot().displayIndex).toBe(2)
    expect(controller.getSnapshot().paused).toBe(true)
    expect(controller.getSnapshot().pauseReason).toBe('manual')
    expect(controller.getSnapshot().effectiveProjection?.activePane).toBe('sim')

    // Stepping forward advances to Beat 4 (index 3); stepping past tail or before 0 is a no-op
    controller.stepNext()
    expect(controller.getSnapshot().displayIndex).toBe(3)
    controller.stepNext()
    expect(controller.getSnapshot().displayIndex).toBe(3)

    controller.seekToBeat(0)
    expect(controller.getSnapshot().displayIndex).toBe(0)
    controller.stepPrevious()
    expect(controller.getSnapshot().displayIndex).toBe(0)

    // Explicit `{ play: true }` starts playing immediately from the sought beat
    controller.seekToBeat(1, { play: true })
    await flushMicrotasks()
    expect(controller.getSnapshot().displayIndex).toBe(1)
    expect(controller.getSnapshot().paused).toBe(false)

    // Scrubbing is ignored while paused for Q&A
    controller.pauseForQa()
    controller.seekToBeat(3)
    expect(controller.getSnapshot().displayIndex).toBe(1)
    controller.resumeFromQa()

    // Re-ingesting COMPLETED while already tail-idle keeps state stable
    controller.handleQueueComplete()
    controller.ingestProjection(completed)
    expect(controller.getSnapshot().state.atTailIdle).toBe(true)

    controller.dispose()
    controller.seekToBeat(0)
    queue.dispose()
  })
})
