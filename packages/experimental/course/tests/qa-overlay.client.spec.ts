import { describe, expect, it } from 'vitest'
import {
  createBeatPlayerState,
  raiseStageQuestion,
  resumeFromMockQa,
  stepBeatForward,
  toggleBeatPlayback,
  updateMockQaSession,
  updateStageSimParams,
} from '../src/client/beat-player.ts'
import { MOCK_PENDULUM_COURSE_SCRIPT } from '../src/client/mock-course.ts'
import {
  createLiveStageUiState,
  projectCourseStateToStage,
} from '../src/client/projection-stage.ts'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import type { TtsPlaybackEngine, TtsPlaybackHandle } from '../src/client/audio/tts-backends.ts'
import { buildMockQaAnswerChunks } from '../src/qa-context.ts'
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from '../src/tts-types.ts'
import type { CourseState } from '../src/types.ts'
import { SessionId } from '@deepseek-ai/dsh-session/types'

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve()
  }
}

describe('Client raise-hand Q&A flow, TTS pause/prefetch-cancel/resume, and projection QA view', () => {
  it('pauses active TTS and aborts in-flight N+1 prefetch on raise-hand, then resumes and re-prefetches on back-to-class', async () => {
    const requests: { readonly beatId: string; readonly signal: AbortSignal }[] = []
    let beat1Calls = 0

    const backend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize(req: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
        requests.push({ beatId: req.beatId, signal })
        if (req.beatId === 'beat-1' && beat1Calls === 0) {
          beat1Calls += 1
          const deferred = Promise.withResolvers<TtsPreparedAudio>()
          signal.addEventListener('abort', () => { deferred.reject(new Error('aborted by raise-hand')) }, { once: true })
          return deferred.promise
        }
        return Promise.resolve({
          kind: 'pcm-s16le',
          sampleRate: 24_000,
          pcmBytes: new Uint8Array(480),
          durationMs: 10,
          backend: 'host-text-to-speech',
        })
      },
    }

    const handles: { paused: boolean; finish: () => void }[] = []
    const player: TtsPlaybackEngine = {
      play(_audio, signal): TtsPlaybackHandle {
        const deferred = Promise.withResolvers<undefined>()
        const item = {
          paused: false,
          finish: () => { deferred.resolve(undefined) },
        }
        handles.push(item)
        signal.addEventListener('abort', () => { deferred.resolve(undefined) }, { once: true })
        return {
          finished: deferred.promise.then(() => undefined),
          pause() { item.paused = true },
          resume() { item.paused = false },
          cancel() { deferred.resolve(undefined) },
        }
      },
    }

    const started: number[] = []
    const completed: number[] = []
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      callbacks: {
        onBeatStart: idx => started.push(idx),
        onBeatComplete: idx => completed.push(idx),
      },
    })
    queue.setBeats([
      { beatId: 'beat-0', spokenScript: '第一拍，推导小角近似公式。' },
      { beatId: 'beat-1', spokenScript: '第二拍，展示单摆仿真。' },
      { beatId: 'beat-2', spokenScript: '第三拍，编写数值积分代码。' },
    ])

    // Start beat 0 -> beat-1 prefetch is in flight
    queue.playFrom(0)
    await flushMicrotasks()
    expect(started).toEqual([0])
    const firstBeat1Req = requests.find(r => r.beatId === 'beat-1')
    expect(firstBeat1Req?.signal.aborted).toBe(false)

    // Learner raises hand -> pauses TTS AND aborts in-flight N+1 prefetch immediately
    queue.pause({ abortPrefetch: true })
    expect(queue.getSnapshot().status).toBe('paused')
    expect(queue.getSnapshot().prefetchedIndex).toBeNull()
    expect(handles[0]!.paused).toBe(true)
    expect(firstBeat1Req?.signal.aborted).toBe(true)

    // Back to class -> resumes beat 0 AND re-prefetches beat 1 cleanly with a fresh signal
    queue.resume()
    await flushMicrotasks()
    expect(queue.getSnapshot().status).toBe('playing')
    expect(handles[0]!.paused).toBe(false)
    const secondBeat1Reqs = requests.filter(r => r.beatId === 'beat-1')
    expect(secondBeat1Reqs).toHaveLength(2)
    expect(secondBeat1Reqs[1]!.signal.aborted).toBe(false)
    expect(queue.getSnapshot().prefetchedIndex).toBe(1)

    // Finish beat 0 -> advances smoothly to beat 1 using the fresh prefetch
    handles[0]!.finish()
    await flushMicrotasks()
    expect(completed).toEqual([0])
    expect(started).toEqual([0, 1])
    queue.dispose()
  })

  it('captures and restores Mock beat cursor across raise-hand -> answer stream -> back-to-class without altering main beats', () => {
    let state = createBeatPlayerState(MOCK_PENDULUM_COURSE_SCRIPT)
    state = stepBeatForward(state) // Beat 2: step-3 + pendulum-sim mounted
    state = updateStageSimParams(state, { length: 2.5 })
    state = toggleBeatPlayback(state) // isPlaying: true
    expect(state.isPlaying).toBe(true)

    const mathStepsBefore = state.mathSteps
    const paused = raiseStageQuestion(
      state,
      { pane: 'math', refId: 'step-3', excerpt: '角频率与固有周期' },
      'step-3 · 角频率与固有周期',
    )

    expect(paused.isPlaying).toBe(false)
    expect(paused.activeQa).not.toBeNull()
    expect(paused.activeQa?.answerStatus).toBe('streaming')
    expect(paused.activeQa?.serialized.promptBlock).toContain('step-3')
    expect(paused.activeQa?.resumeCursor).toEqual({
      beatIndex: 1,
      beatId: 'beat-2',
      wasPlaying: true,
      activePane: 'sim',
      mathStepId: 'step-3',
      codeFilePath: null,
      simParams: { length: 2.5, damping: 0.05, initialAngle: 35, showVectors: true },
    })

    // Stream mock answer chunks into the QA overlay
    const chunks = buildMockQaAnswerChunks(paused.activeQa!.serialized, paused.activeQa!.question)
    expect(chunks.length).toBeGreaterThanOrEqual(3)
    const answered = updateMockQaSession(paused, {
      answerStatus: 'completed',
      answerText: chunks.join(''),
    })
    expect(answered.activeQa?.answerStatus).toBe('completed')
    expect(answered.activeQa?.answerText).toContain('摆长')

    // Click "Back to class" -> resumes exact beat cursor and playback state, leaving main timeline untouched
    const resumed = resumeFromMockQa(answered)
    expect(resumed.activeQa).toBeNull()
    expect(resumed.raisedQuestion).toBeNull()
    expect(resumed.currentBeatIndex).toBe(1)
    expect(resumed.isPlaying).toBe(true)
    expect(resumed.simParams['length']).toBe(2.5)
    expect(resumed.mathSteps).toBe(mathStepsBefore)
  })

  it('exposes projected qa view (child session id, question, answer stream status) in projectCourseStateToStage', () => {
    const qaId = SessionId('course-qa-proj-1')
    const pausedState: CourseState = {
      phase: 'PAUSED_QA',
      planningTopic: null,
      planningGoal: null,
      planningTargetLevel: null,
      outline: { courseId: 'c1', title: '单摆', topic: '力学', beatsCount: 2, verifiedArtifacts: [] },
      activePane: 'math',
      math: { steps: [], highlightedStepId: null },
      code: { activeFilePath: null, files: {} },
      sim: null,
      beats: [],
      beatFrames: [],
      activeCheckpoint: null,
      settledCheckpoints: [],
      activeQa: {
        qaSessionId: qaId,
        anchor: { pane: 'math', refId: 'step-3' },
        question: '周期为什么和质量无关？',
        serializedContext: '[举手答疑上下文 · Math Board 公式步骤]',
        answerStatus: 'streaming',
        answerText: '因为重力与惯性质量在方程两边相互抵消。',
        resumeCursor: {
          returnState: 'TEACHING',
          beatId: 'beat-2',
          activePane: 'math',
          mathStepId: 'step-3',
          codeFilePath: null,
          codeRevision: null,
          simParams: {},
          audioOffsetMs: 400,
        },
      },
      lastSummary: null,
    }

    const view = projectCourseStateToStage(pausedState, createLiveStageUiState('auto'))
    expect(view.phase).toBe('PAUSED_QA')
    expect(view.qa).toEqual({
      qaSessionId: qaId,
      anchor: { pane: 'math', refId: 'step-3' },
      question: '周期为什么和质量无关？',
      serializedContext: '[举手答疑上下文 · Math Board 公式步骤]',
      answerStatus: 'streaming',
      answerText: '因为重力与惯性质量在方程两边相互抵消。',
      resumeCursor: pausedState.activeQa!.resumeCursor,
    })
  })
})
