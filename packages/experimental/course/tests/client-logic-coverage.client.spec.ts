// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {
  ISessions,
  SessionEventLikeEntry,
  SessionReference,
} from '@deepseek-ai/dsh-api-session-controller/client'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm/types'
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { CourseState, SimControl } from '../src/types.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import {
  CourseAudioOutput,
  decodeBase64Pcm,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
} from '../src/client/audio/pcm-stream-player.ts'
import {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createHostStreamTtsBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
  type HostBeatPcmStream,
  type SpeechSynthesisLike,
  type TtsPlaybackEngine,
  type TtsPlaybackHandle,
} from '../src/client/audio/tts-backends.ts'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import {
  clearStageQuestion,
  createBeatPlayerState,
  highlightMathStep,
  raiseStageQuestion,
  resetBeatPlayer,
  resumeFromMockQa,
  seekBeat,
  selectCodeFile,
  setStageActivePane,
  setStageLayoutMode,
  stepBeatBackward,
  stepBeatForward,
  toggleBeatPlayback,
  updateMockQaSession,
  updateStageSimParams,
  type MockCourseScript,
} from '../src/client/beat-player.ts'
import {
  applyCodeMirrorChangesToString,
  applyCodeStagePatch,
  splitBufferLines,
} from '../src/client/code-patch.ts'
import { courseStageTabDefinition } from '../src/client/course-tab-definition.ts'
import {
  advanceLiveBeatBufferTo,
  createLiveBeatBufferState,
  jumpLiveBeatBufferToLatest,
  LiveBeatBufferController,
  markLiveBeatBufferTailIdle,
  pauseLiveBeatBuffer,
  reconcileLiveBeatBuffer,
  resumeLiveBeatBuffer,
  sliceProjectionToBeatFrame,
} from '../src/client/live-beat-buffer.ts'
import { observeCourseAutoOpen, observeCourseTtsStatus } from '../src/client/mount.ts'
import {
  computeIncrementalCodePatchFromProjections,
  createLiveStageUiState,
  mergeLiveSimParamOverrides,
  projectCourseStateToStage,
  resolveEffectiveStageSource,
} from '../src/client/projection-stage.ts'
import {
  extractQaSummaryCandidate,
  retainCourseQaSession,
  waitForSessionListed,
} from '../src/client/qa-live-session.ts'
import type { TtsBackend, TtsPreparedAudio } from '../src/tts-types.ts'
import { zh, type NS } from '../src/client/locales.ts'

const t: TranslateNS<typeof NS> = (key) => {
  const dict: Readonly<Record<string, string>> = zh
  return dict[key] ?? key
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

function makeBase64Pcm(samples: number): string {
  const bytes = new Uint8Array(samples * 2)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return globalThis.btoa(binary)
}

interface FakeAudioRig {
  readonly ctx: AudioContextLike
  state: AudioContextState
  suspendCalls: number
  resumeCalls: number
  closeCalls: number
  resumeReject: Error | null
  resumeSyncThrow: Error | null
  resumeLeavesSuspended: boolean
  readonly sources: { stopped: boolean; throwOnStop: boolean; end: () => void }[]
}

function createFakeAudioRig(initialState: AudioContextState = 'running'): FakeAudioRig {
  const sources: FakeAudioRig['sources'] = []
  const rig: FakeAudioRig = {
    state: initialState,
    suspendCalls: 0,
    resumeCalls: 0,
    closeCalls: 0,
    resumeReject: null,
    resumeSyncThrow: null,
    resumeLeavesSuspended: false,
    sources,
    ctx: {
      get currentTime() { return 0.5 },
      get state() { return rig.state },
      destination: {},
      createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
        const data = new Float32Array(length)
        return {
          duration: length / sampleRate,
          getChannelData: () => data,
        }
      },
      createBufferSource(): AudioBufferSourceNodeLike {
        const listeners: (() => void)[] = []
        const rec = {
          stopped: false,
          throwOnStop: false,
          end() {
            for (const fn of [...listeners]) fn()
          },
        }
        sources.push(rec)
        return {
          buffer: null,
          connect: () => {},
          start: () => {},
          stop() {
            rec.stopped = true
            if (rec.throwOnStop) throw new Error('already stopped')
          },
          addEventListener(_type, fn) {
            listeners.push(fn)
          },
        }
      },
      resume(): Promise<void> {
        rig.resumeCalls += 1
        if (rig.resumeSyncThrow !== null) throw rig.resumeSyncThrow
        if (rig.resumeReject !== null) return Promise.reject(rig.resumeReject)
        if (!rig.resumeLeavesSuspended) rig.state = 'running'
        return Promise.resolve()
      },
      suspend(): Promise<void> {
        rig.suspendCalls += 1
        rig.state = 'suspended'
        return Promise.resolve()
      },
      close(): Promise<void> {
        rig.closeCalls += 1
        rig.state = 'closed'
        return Promise.resolve()
      },
    },
  }
  return rig
}

function buildTwoBeatProjection(): { readonly beat1: CourseState; readonly beat2: CourseState; readonly qaState: CourseState } {
  const s0 = transitionCourseState(createInitialCourseState(), {
    type: 'START_PLANNING',
    topic: 'Harmonic Motion',
    outlineGoal: 'Understand period independence',
    targetLevel: 'High School',
  }).state
  const s1 = transitionCourseState(s0, {
    type: 'COMMIT_OUTLINE',
    courseId: 'c-live-1',
    title: 'Simple Pendulum',
    beatsCount: 2,
  }).state
  const s2 = transitionCourseState(s1, {
    type: 'STAGE_MUTATION',
    tool: 'code_apply_patch',
    payload: { beatId: 'b1', filePath: 'sim.py', language: 'python', mode: 'replace', fullContent: 'x = 1' },
  }).state
  const s3 = transitionCourseState(s2, {
    type: 'STAGE_MUTATION',
    tool: 'stage_mount_sim',
    payload: {
      beatId: 'b1',
      simId: 'sim-p',
      title: 'Pendulum Sim',
      renderer: 'canvas',
      htmlBundle: '<canvas></canvas>',
      controls: [{ kind: 'slider', name: 'L', label: 'Length', min: 1, max: 5, step: 0.5, default_value: 2 }],
    },
  }).state
  const beat1 = transitionCourseState(s3, {
    type: 'SPEAK_BEAT',
    beatId: 'b1',
    spokenScript: '第一拍介绍单摆模型。',
    pauseAfterMs: 0,
  }).state
  const s4 = transitionCourseState(beat1, {
    type: 'STAGE_MUTATION',
    tool: 'code_apply_patch',
    payload: { beatId: 'b2', filePath: 'sim.py', language: 'python', mode: 'replace', fullContent: 'x = 2\ny = 3' },
  }).state
  const beat2 = transitionCourseState(s4, {
    type: 'SPEAK_BEAT',
    beatId: 'b2',
    spokenScript: '第二拍更新仿真参数。',
    pauseAfterMs: 0,
  }).state
  const qaState = transitionCourseState(beat2, {
    type: 'RAISE_HAND',
    qaSessionId: SessionId('qa-live-1'),
    anchor: { pane: 'code', refId: 'sim.py', lines: [1] },
    audioOffsetMs: 120,
  }).state
  return { beat1, beat2, qaState }
}

describe('Client pure-logic coverage: course-tab-definition, code-patch, projection-stage, qa-live-session', () => {
  it('covers courseStageTabDefinition lazy title and guide strings', () => {
    const def = courseStageTabDefinition(t)
    expect(def.title('dsh-resource://course-stage/demo')).toBe(zh['tab.title'])
    expect(def.guide?.[0]?.title()).toBe(zh['tab.guideTitle'])
    expect(def.guide?.[0]?.description?.()).toBe(zh['tab.guideDescription'])
  })

  it('covers code-patch edge cases (empty buffer, insertions, deletions, bounds)', () => {
    expect(splitBufferLines('')).toEqual([])
    expect(applyCodeMirrorChangesToString('abcdef', [
      { from: 1, to: 2, insert: 'X' },
      { from: 4, to: 5, insert: 'Y' },
      { from: 4, to: 4, insert: 'Z' },
    ])).toBe('aXcdZYf')

    expect(applyCodeStagePatch(undefined, {
      beatId: 'b1', filePath: '   ', language: 'python', mode: 'replace', fullContent: 'a',
    })).toMatchObject({ ok: false, code: 'INVALID_PATCH' })
    expect(applyCodeStagePatch(undefined, {
      beatId: 'b1', filePath: 'a.py', language: 'python', mode: 'replace',
    })).toMatchObject({ ok: false, code: 'INVALID_PATCH' })

    const emptyRes = applyCodeStagePatch(undefined, {
      beatId: 'b1', filePath: 'a.py', language: 'python', mode: 'replace', fullContent: '',
    })
    expect(emptyRes.ok).toBe(true)
    if (!emptyRes.ok) return

    // Insert into empty buffer
    const insEmpty = applyCodeStagePatch(emptyRes.file, {
      beatId: 'b1',
      filePath: 'a.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 1,
      hunks: [{ start_line: 1, delete_count: 0, insert_lines: ['line1', 'line2'] }],
    })
    expect(insEmpty.ok).toBe(true)
    if (!insEmpty.ok) return

    // Pure insertion at EOF (both empty insert and non-empty insert) & before line 1 (empty insert)
    const eofIns = applyCodeStagePatch(insEmpty.file, {
      beatId: 'b2',
      filePath: 'a.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 2,
      hunks: [
        { start_line: 1, delete_count: 0, insert_lines: [] },
        { start_line: 3, delete_count: 0, insert_lines: ['line3'] },
      ],
    })
    expect(eofIns.ok).toBe(true)
    if (!eofIns.ok) return
    expect(applyCodeMirrorChangesToString(insEmpty.file.content, eofIns.changes)).toBe('line1\nline2\nline3')

    const eofNoop = applyCodeStagePatch(eofIns.file, {
      beatId: 'b2',
      filePath: 'a.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 3,
      hunks: [{ start_line: 4, delete_count: 0, insert_lines: [] }],
    })
    expect(eofNoop.ok).toBe(true)

    // Pure suffix deletion + whole buffer deletion
    const delSuffix = applyCodeStagePatch(eofIns.file, {
      beatId: 'b3',
      filePath: 'a.py',
      language: 'python',
      mode: 'hunks',
      baseRevision: 3,
      hunks: [{ start_line: 3, delete_count: 1, insert_lines: [] }],
    })
    expect(delSuffix.ok).toBe(true)
    if (delSuffix.ok) {
      expect(applyCodeMirrorChangesToString(eofIns.file.content, delSuffix.changes)).toBe('line1\nline2')
      const delAll = applyCodeStagePatch(delSuffix.file, {
        beatId: 'b4',
        filePath: 'a.py',
        language: 'python',
        mode: 'hunks',
        baseRevision: 4,
        hunks: [{ start_line: 1, delete_count: 2, insert_lines: [] }],
      })
      expect(delAll.ok).toBe(true)
      if (delAll.ok) expect(delAll.file.content).toBe('')
    }

    // Invalid bounds: start_line < 1, delete_count < 0, start_line > len+1
    expect(applyCodeStagePatch(eofIns.file, {
      beatId: 'b', filePath: 'a.py', language: 'python', mode: 'hunks', baseRevision: 3,
      hunks: [{ start_line: 0, delete_count: 0, insert_lines: [] }],
    })).toMatchObject({ ok: false, code: 'OUT_OF_RANGE' })
    expect(applyCodeStagePatch(eofIns.file, {
      beatId: 'b', filePath: 'a.py', language: 'python', mode: 'hunks', baseRevision: 3,
      hunks: [{ start_line: 1, delete_count: -1, insert_lines: [] }],
    })).toMatchObject({ ok: false, code: 'OUT_OF_RANGE' })
    expect(applyCodeStagePatch(eofIns.file, {
      beatId: 'b', filePath: 'a.py', language: 'python', mode: 'hunks', baseRevision: 3,
      hunks: [{ start_line: 99, delete_count: 0, insert_lines: [] }],
    })).toMatchObject({ ok: false, code: 'OUT_OF_RANGE' })
  })

  it('covers projection-stage and qa-live-session fallback branches', async () => {
    const { beat1, beat2, qaState } = buildTwoBeatProjection()
    expect(resolveEffectiveStageSource(null, 'live')).toBe('mock')
    expect(resolveEffectiveStageSource(beat1, 'live')).toBe('live')

    // Planning subtitle (planningGoal)
    const planningOnly = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'Optics',
      outlineGoal: 'Learn Snell law',
    }).state
    const planningView = projectCourseStateToStage(planningOnly, createLiveStageUiState())
    expect(planningView.subtitle).toBe('Learn Snell law')

    // Missing active file in code.files -> null incremental patch
    const missingFileProj: CourseState = {
      ...beat2,
      code: { activeFilePath: 'nonexistent.py', files: {} },
    }
    expect(computeIncrementalCodePatchFromProjections(beat1, missingFileProj)).toBeNull()

    // QA view with missing optional question/serializedContext/answerText + outline subtitle with topic !== title & targetLevel
    const qaView = projectCourseStateToStage(qaState, createLiveStageUiState())
    expect(qaView.subtitle).toBe('Harmonic Motion · High School')
    expect(qaView.qa?.question).toBe('')
    expect(qaView.qa?.answerText).toBe('')

    // mergeLiveSimParamOverrides with null sim vs matching simKey
    const ui0 = createLiveStageUiState()
    expect(mergeLiveSimParamOverrides(ui0, null, { L: 3 })).toBe(ui0)
    const ui1 = mergeLiveSimParamOverrides(ui0, beat1.sim, { L: 3 })
    const ui2 = mergeLiveSimParamOverrides(ui1, beat1.sim, { L: 4 })
    expect(ui2.simParamOverrides?.params['L']).toBe(4)

    // qa-live-session: fallback earlier turn, whitespace-only text, long truncation
    const entries: SessionEventLikeEntry[] = [
      {
        type: 'event',
        event: {
          seq: SessionSeq(1),
          time: 1,
          type: 'assistant/message',
          surfaceOp: 'append',
          data: {
            turn: 1,
            step: 1,
            message: {
              id: brandString<MessageId>('m1'),
              role: 'assistant',
              source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
              content: [{ type: 'text', text: 'Fallback answer from turn 1 that is quite long.' }],
            },
            stream: [],
          },
        },
      },
      {
        type: 'event',
        event: {
          seq: SessionSeq(2),
          time: 2,
          type: 'assistant/message',
          surfaceOp: 'append',
          data: {
            turn: 2,
            step: 1,
            message: {
              id: brandString<MessageId>('m2'),
              role: 'assistant',
              source: { kind: 'model', provider: 'deepseek', model: 'deepseek-chat' },
              content: [{ type: 'text', text: '   ' }],
            },
            stream: [],
          },
        },
      },
      {
        type: 'event',
        event: {
          seq: SessionSeq(3),
          time: 3,
          type: 'turn/end',
          data: { turn: 2, reason: { kind: 'completed' } },
        },
      },
    ]
    const condensed = extractQaSummaryCandidate(entries, 12)
    expect(condensed).toMatch(/…$/)
    expect(extractQaSummaryCandidate([entries[2] as SessionEventLikeEntry])).toBeNull()

    // waitForSessionListed: pre-aborted (non-Error reason), already listed, aborted while waiting
    const listStore = createSnapshotStore<{
      readonly byId: Readonly<Record<string, unknown>>
      readonly ids: readonly SessionId[]
      readonly projectionsBySession: Readonly<Record<string, unknown>>
    }>({ byId: {}, ids: [], projectionsBySession: {} })
    const typedList: ISessions['list'] = {
      getSnapshot: () => ({
        entries: [],
        byId: listStore.getSnapshot().byId as never,
        projectionsBySession: {},
      } as never),
      subscribe: fn => listStore.subscribe(fn),
    }

    const preAborted = new AbortController()
    preAborted.abort('stopped-early')
    await expect(waitForSessionListed(typedList, SessionId('qa-1'), preAborted.signal)).rejects.toThrow('aborted')

    const waitAc = new AbortController()
    const waiting = waitForSessionListed(typedList, SessionId('qa-wait'), waitAc.signal)
    waitAc.abort(new Error('user-cancel'))
    await expect(waiting).rejects.toThrow('user-cancel')

    // retainCourseQaSession: immediate listed + Symbol.dispose + getter reads
    const qaId = SessionId('qa-retain-cov')
    listStore.set({ byId: { [qaId]: { id: qaId } }, ids: [qaId], projectionsBySession: {} })
    const setFolded = vi.fn()
    const releaseInner = vi.fn()
    const fakeBinding = { sessionId: qaId } as SessionReference['binding']
    const fakeRef = {
      sessionId: qaId,
      binding: fakeBinding,
      ready: Promise.resolve(fakeBinding),
      release: releaseInner,
      [Symbol.dispose]: releaseInner,
    } satisfies SessionReference
    const retainAc = new AbortController()
    const retained = await retainCourseQaSession(
      {
        list: typedList,
        retain: () => fakeRef,
      },
      {
        binding: () => ({ setInheritedHistoryFolded: setFolded }) as never,
      },
      qaId,
      retainAc.signal,
    )
    expect(retained.sessionId).toBe(qaId)
    expect(retained.binding).toBe(fakeRef.binding)
    await retained.ready
    retained[Symbol.dispose]()
    retained.release()
    expect(setFolded).toHaveBeenCalledWith(true)
    expect(setFolded).toHaveBeenCalledWith(false)
    expect(releaseInner).toHaveBeenCalledTimes(1)
  })
})

describe('Client audio coverage: tts-backends, pcm-stream-player, tts-queue', () => {
  it('covers createHostStreamTtsBackend, browser/silent backends, and pausable timers', async () => {
    const ac = new AbortController()
    const emptyBackend = createHostStreamTtsBackend(() => ({
      dispose() { throw new Error('already closed') },
      [Symbol.asyncIterator]() {
        return { next: () => Promise.resolve({ value: undefined, done: true }) }
      },
    }))
    await expect(emptyBackend.synthesize({ beatId: 'b1', text: '$x$', speechRate: 1 }, ac.signal))
      .rejects.toThrow()
    await expect(emptyBackend.synthesize({ beatId: 'b1', text: '正常文本。', speechRate: 1 }, ac.signal))
      .rejects.toThrow(/no audio frames/)

    // Mid-stream error after frame 0 + tiny (<2 byte) frame skipped + iterator return()
    let stepIdx = 0
    const midErrorBackend = createHostStreamTtsBackend(() => ({
      [Symbol.asyncIterator]() {
        return {
          next() {
            stepIdx += 1
            if (stepIdx === 1) return Promise.resolve({ value: { pcm: globalThis.btoa('x'), sampleRate: 24_000 }, done: false })
            if (stepIdx === 2) return Promise.resolve({ value: { pcm: makeBase64Pcm(8), sampleRate: 24_000 }, done: false })
            return Promise.reject(new Error('stream dropped'))
          },
        }
      },
    }))
    const prepared = await midErrorBackend.synthesize({ beatId: 'b1', text: '第一拍。', speechRate: 1 }, ac.signal)
    expect(prepared.kind).toBe('pcm-stream')
    if (prepared.kind === 'pcm-stream') {
      const iter = prepared.chunks[Symbol.asyncIterator]()
      const first = await iter.next()
      expect(first.done).toBe(false)
      await expect(iter.next()).rejects.toThrow('stream dropped')
      await iter.return?.()
    }

    // Abort while awaiting frame 0
    const hangAc = new AbortController()
    const hangingBackend = createHostStreamTtsBackend((_req, sig): HostBeatPcmStream => ({
      [Symbol.asyncIterator]() {
        return {
          next: () => new Promise((resolve) => {
            sig.addEventListener('abort', () => { resolve({ value: undefined, done: true }) }, { once: true })
          }),
        }
      },
    }))
    const hangPromise = hangingBackend.synthesize({ beatId: 'b1', text: '等待中。', speechRate: 1 }, hangAc.signal)
    hangAc.abort('cancelled-wait')
    await expect(hangPromise).rejects.toThrow('aborted')

    // Browser speech backend errors + silent backend abort
    const noSynthBackend = createBrowserSpeechSynthesisBackend()
    expect(noSynthBackend.isAvailable()).toBe(false)
    await expect(noSynthBackend.synthesize({ beatId: 'b1', text: '你好。', speechRate: 1 }, ac.signal))
      .rejects.toThrow(/unavailable/)
    await expect(noSynthBackend.synthesize({ beatId: 'b1', text: '$bad$', speechRate: 1 }, ac.signal))
      .rejects.toThrow()
    const silentBackend = createSilentTimerBackend()
    const deadAc = new AbortController()
    deadAc.abort()
    await expect(silentBackend.synthesize({ beatId: 'b1', text: '你好。', speechRate: 1 }, deadAc.signal))
      .rejects.toThrow()

    // createPausableTimerHandle: zero duration, pre-aborted, pause/resume/cancel
    await createPausableTimerHandle(0, ac.signal).finished
    await createPausableTimerHandle(500, deadAc.signal).finished
    const pauseTimer = createPausableTimerHandle(200, ac.signal)
    pauseTimer.pause()
    pauseTimer.pause()
    pauseTimer.resume()
    pauseTimer.resume()
    pauseTimer.cancel()
    await pauseTimer.finished

    // playBrowserUtterance: missing utterance fallback, pre-aborted, pause/resume/onerror/cancel/throw
    const origUtt = globalThis.SpeechSynthesisUtterance
    const playerNoUtt = createBrowserAudioPlayer()
    const uttAudio: Extract<TtsPreparedAudio, { readonly kind: 'browser-utterance' }> = {
      kind: 'browser-utterance',
      text: '你好',
      speechRate: 1,
      lang: 'zh-CN',
      estimatedDurationMs: 10,
      backend: 'browser-speech-synthesis',
    }
    const timerFallback = playerNoUtt.play(uttAudio, ac.signal)
    timerFallback.cancel()
    await timerFallback.finished

    class FakeUtt {
      text: string
      lang = ''
      rate = 1
      onend: (() => void) | null = null
      onerror: ((ev: { error: string }) => void) | null = null
      constructor(text: string) { this.text = text }
    }
    Object.assign(globalThis, { SpeechSynthesisUtterance: FakeUtt })
    try {
      const uttBox: {
        current: { onend: (() => void) | null; onerror: ((ev: { error: string }) => void) | null } | null
      } = { current: null }
      const typedSynth: SpeechSynthesisLike = {
        speak(u) { uttBox.current = u as { onend: (() => void) | null; onerror: ((ev: { error: string }) => void) | null } },
        pause: vi.fn(() => { throw new Error('no pause') }),
        resume: vi.fn(() => { throw new Error('no resume') }),
        cancel: vi.fn(),
      }
      const p = createBrowserAudioPlayer({ speechSynthesis: typedSynth })
      await p.play(uttAudio, deadAc.signal).finished

      const h1 = p.play(uttAudio, ac.signal)
      h1.pause()
      h1.resume()
      uttBox.current?.onerror?.({ error: 'interrupted' })
      await h1.finished

      const h2 = p.play(uttAudio, ac.signal)
      uttBox.current?.onerror?.({ error: 'network' })
      await expect(h2.finished).rejects.toThrow(/network/)

      const h3 = p.play(uttAudio, ac.signal)
      h3.cancel()
      await h3.finished

      const throwingSynth: SpeechSynthesisLike = {
        speak() { throw new Error('speak boom') },
        pause: () => {},
        resume: () => {},
        cancel: () => {},
      }
      const pThrow = createBrowserAudioPlayer({ speechSynthesis: throwingSynth })
      await expect(pThrow.play(uttAudio, ac.signal).finished).rejects.toThrow('speak boom')
    } finally {
      Object.assign(globalThis, { SpeechSynthesisUtterance: origUtt })
    }
  })

  it('covers CourseAudioOutput unlock, pause/resume, fallback, errors, and dispose', async () => {
    expect(decodeBase64Pcm('').byteLength).toBe(0)
    expect(new CourseAudioOutput()).not.toBe(new CourseAudioOutput())

    // Unsupported AudioContext (null and throwing)
    const unsupportedOut = new CourseAudioOutput({ createContext: () => null })
    expect(await unsupportedOut.unlock()).toBe(false)
    expect(unsupportedOut.getSnapshot().contextState).toBe('unsupported')
    const throwingOut = new CourseAudioOutput({ createContext: () => { throw new Error('blocked') } })
    expect(await throwingOut.unlock()).toBe(false)

    // Unlock failure modes: sync throw, rejected resume, still-suspended resume, then running
    const rig = createFakeAudioRig('suspended')
    const out = new CourseAudioOutput({ createContext: () => rig.ctx })
    rig.resumeSyncThrow = new Error('sync fail')
    expect(await out.unlock()).toBe(false)
    rig.resumeSyncThrow = null
    rig.resumeReject = new Error('async fail')
    expect(await out.unlock()).toBe(false)
    rig.resumeReject = null
    rig.resumeLeavesSuspended = true
    expect(await out.unlock()).toBe(false)
    rig.resumeLeavesSuspended = false
    expect(await out.unlock()).toBe(true)
    expect(await out.unlock()).toBe(true)

    // playPcmBuffer via createBrowserAudioPlayer + pause/resume + pre-aborted + stream errors
    const player = createBrowserAudioPlayer({ audioOutput: out })
    const ac = new AbortController()
    const deadAc = new AbortController()
    deadAc.abort()
    await out.playPcmBuffer(new Uint8Array(16), 24_000, 100, deadAc.signal).finished

    const bufHandle = player.play({
      kind: 'pcm-s16le',
      pcmBytes: new Uint8Array(16),
      sampleRate: 24_000,
      durationMs: 100,
      backend: 'host-text-to-speech',
    }, ac.signal)
    await flushMicrotasks()
    bufHandle.pause()
    bufHandle.pause()
    bufHandle.resume()
    bufHandle.resume()
    rig.sources[0]?.end()
    await bufHandle.finished

    // Stream throwing before first chunk rejects; stream throwing after first chunk resolves
    const errBefore: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        return { next: () => Promise.reject(new Error('first chunk failed')) }
      },
    }
    await expect(out.playPcmStream(errBefore, 50, ac.signal).finished).rejects.toThrow('first chunk failed')

    let cIdx = 0
    const errAfter: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            cIdx += 1
            if (cIdx === 1) return Promise.resolve({ value: { pcmBytes: new Uint8Array(0), sampleRate: 24_000 }, done: false })
            if (cIdx === 2) return Promise.resolve({ value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false })
            return Promise.reject(new Error('late error'))
          },
        }
      },
    }
    const lateHandle = out.playPcmStream(errAfter, 50, ac.signal)
    await expect(lateHandle.finished).rejects.toThrow('late error')

    // Pausing then cancelling a PCM stream restores suspended AudioContext so next beat is not spuriously blocked
    const pauseRig = createFakeAudioRig('running')
    const pauseOut = new CourseAudioOutput({ createContext: () => pauseRig.ctx })
    const slowStream: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        let sent = false
        return {
          next() {
            if (!sent) {
              sent = true
              return Promise.resolve({ value: { pcmBytes: new Uint8Array(16), sampleRate: 24_000 }, done: false })
            }
            return new Promise(() => {})
          },
        }
      },
    }
    const pausedHandle = pauseOut.playPcmStream(slowStream, 200, ac.signal, 1.25)
    await flushMicrotasks()
    pausedHandle.pause()
    await flushMicrotasks()
    expect(pauseRig.ctx.state).toBe('suspended')
    pausedHandle.cancel()
    await pausedHandle.finished
    await flushMicrotasks()
    expect(pauseRig.ctx.state).toBe('running')
    pauseOut.dispose()

    // Dispose stops active sources + closes context + subsequent unlock/chooseSilentFallback no-op
    const keepHandle = out.playPcmBuffer(new Uint8Array(16), 24_000, 100, ac.signal)
    await flushMicrotasks()
    const activeSrc = rig.sources.at(-1)
    if (activeSrc !== undefined) activeSrc.throwOnStop = true
    out.dispose()
    out.dispose()
    out.chooseSilentFallback()
    expect(await out.unlock()).toBe(false)
    keepHandle.cancel()
    await keepHandle.finished
  })

  it('covers TtsQueue voice toggle, syncBeats divergence, playback fallback, and dwell pause', async () => {
    let failFirstPlay = true
    const playEngine: TtsPlaybackEngine = {
      play(_audio, signal): TtsPlaybackHandle {
        if (failFirstPlay) {
          failFirstPlay = false
          return {
            finished: Promise.reject(new Error('audio device error')),
            pause: () => {},
            resume: () => {},
            cancel: () => {},
          }
        }
        return createPausableTimerHandle(5, signal)
      },
    }
    const primary: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize: () => Promise.resolve({ kind: 'silent', durationMs: 5, backend: 'host-text-to-speech' }),
    }
    const queue = new TtsQueue({
      primaryBackend: primary,
      player: playEngine,
      voiceEnabled: true,
    })

    // Empty beats no-ops
    queue.playFrom(0)
    queue.jumpTo(0)
    queue.pause({ abortPrefetch: true })
    queue.resume()

    const beats = [
      { beatId: 'b1', spokenScript: '一', pauseAfterMs: 5 },
      { beatId: 'b2', spokenScript: '二', pauseAfterMs: 0 },
    ]
    queue.setBeats(beats)
    queue.setBeats(beats)
    queue.syncBeats(beats)
    queue.playFrom(0)
    queue.setVoiceEnabled(false)
    queue.setVoiceEnabled(true)
    await new Promise(resolve => setTimeout(resolve, 120))
    // syncBeats with diverging list stops and replaces
    queue.syncBeats([{ beatId: 'b-other', spokenScript: '新课。', pauseAfterMs: 0 }])
    queue.dispose()
    queue.dispose()
    queue.setBeats(beats)
    queue.syncBeats(beats)
    queue.setVoiceEnabled(false)
  })
})

describe('Client state & controller coverage: live-beat-buffer and beat-player', () => {
  it('covers LiveBeatBuffer reducers and LiveBeatBufferController methods', () => {
    const { beat1, beat2, qaState } = buildTwoBeatProjection()
    const base = createLiveBeatBufferState()
    expect(reconcileLiveBeatBuffer(base, null).action.kind).toBe('none')

    const planningOnly = transitionCourseState(createInitialCourseState(), {
      type: 'START_PLANNING',
      topic: 'OnlyPlanning',
    }).state
    expect(reconcileLiveBeatBuffer(base, planningOnly).state.courseKey).toBe('planning:OnlyPlanning')

    // First attach in PAUSED_QA with skipHistoricalOnAttach = true
    const qaAttached = reconcileLiveBeatBuffer(base, qaState, { skipHistoricalOnAttach: true })
    expect(qaAttached.state.paused).toBe(true)
    expect(qaAttached.state.pauseReason).toBe('qa')
    expect(reconcileLiveBeatBuffer(qaAttached.state, null).action.kind).toBe('stop')

    // Reducer no-op branches
    expect(advanceLiveBeatBufferTo(base, 0)).toBe(base)
    expect(markLiveBeatBufferTailIdle(base)).toBe(base)
    expect(jumpLiveBeatBufferToLatest(base)).toBe(base)
    const paused = pauseLiveBeatBuffer(qaAttached.state, 'manual')
    expect(resumeLiveBeatBuffer(paused).paused).toBe(false)
    expect(resumeLiveBeatBuffer(base)).toBe(base)

    // Controller full lifecycle: ingest, pauseForQa, resumeFromQa, toggleManualPause, jumpToLatest, replay, suspend, dispose
    const queue = new TtsQueue({
      primaryBackend: createSilentTimerBackend(),
      voiceEnabled: false,
    })
    const controller = new LiveBeatBufferController(queue, { skipHistoricalOnAttach: false })
    const listener = vi.fn()
    const unsub = controller.subscribe(listener)

    controller.replayCurrentBeat()
    controller.toggleManualPause()
    controller.jumpToLatest()

    controller.ingestProjection(beat1)
    controller.ingestProjection(beat2)
    expect(controller.getSnapshot().totalFrames).toBe(2)

    controller.toggleManualPause()
    expect(controller.getSnapshot().paused).toBe(true)
    controller.jumpToLatest()
    expect(controller.getSnapshot().displayIndex).toBe(1)
    controller.toggleManualPause()
    expect(controller.getSnapshot().paused).toBe(false)

    controller.pauseForQa()
    expect(controller.getSnapshot().pauseReason).toBe('qa-pending')
    // toggleManualPause is ignored during QA
    controller.toggleManualPause()
    expect(controller.getSnapshot().pauseReason).toBe('qa-pending')
    controller.resumeFromQa()
    expect(controller.getSnapshot().paused).toBe(false)

    controller.handleQueueBeatStart(1)
    controller.handleQueueComplete()
    controller.replayCurrentBeat()
    controller.suspend()

    // Switching to an empty new course clears caches
    controller.ingestProjection(planningOnly)
    controller.dispose()
    controller.dispose()
    controller.ingestProjection(beat1)
    controller.handleQueueBeatStart(0)
    controller.handleQueueComplete()
    controller.pauseForQa()
    controller.resumeFromQa()
    controller.toggleManualPause()
    controller.jumpToLatest()
    controller.replayCurrentBeat()
    controller.suspend()
    unsub()
    queue.dispose()
  })

  it('covers beat-player state transitions, errors, and QA helpers', () => {
    const controls: readonly SimControl[] = [
      { kind: 'slider', name: 'k', label: 'K', min: 1, max: 10, step: 1, default_value: 3 },
    ]
    const emptyScript: MockCourseScript = {
      courseId: 'empty',
      title: 'Empty',
      subtitle: '',
      beats: [],
    }
    const emptyState = createBeatPlayerState(emptyScript, true)
    expect(toggleBeatPlayback(emptyState)).toBe(emptyState)
    expect(updateStageSimParams(emptyState, { k: 5 })).toBe(emptyState)
    expect(resumeFromMockQa(emptyState)).toBe(emptyState)
    expect(clearStageQuestion(emptyState)).toBe(emptyState)
    expect(updateMockQaSession(emptyState, { answerStatus: 'completed', answerText: '' })).toBe(emptyState)

    const customScript: MockCourseScript = {
      courseId: 'cov',
      title: 'Cov',
      subtitle: 'Sub',
      beats: [
        {
          beatId: 'b0',
          title: 'Beat 0',
          durationMs: 1000,
          spokenScript: '零拍',
          actions: [
            {
              tool: 'math_append_step',
              payload: { beatId: 'b0', stepId: 'm0', latex: 'x=0', highlight: false, clearBoard: true },
            },
            {
              tool: 'code_apply_patch',
              payload: { beatId: 'b0', filePath: 'bad.py', language: 'python', mode: 'hunks', baseRevision: 99, hunks: [] },
            },
            {
              tool: 'code_apply_patch',
              payload: { beatId: 'b0', filePath: 'ok.py', language: 'python', mode: 'replace', fullContent: 'a = 1' },
            },
            {
              tool: 'code_apply_patch',
              payload: { beatId: 'b0', filePath: 'ok2.py', language: 'python', mode: 'replace', fullContent: 'b = 2' },
            },
          ],
          syncTarget: { pane: 'math', mathStepId: 'm0' },
        },
        {
          beatId: 'b1',
          title: 'Beat 1',
          durationMs: 1000,
          spokenScript: '一拍',
          actions: [
            {
              tool: 'stage_mount_sim',
              payload: {
                beatId: 'b1',
                simId: 's1',
                title: 'Sim',
                renderer: 'svg',
                htmlBundle: '<svg></svg>',
                controls,
              },
            },
          ],
        },
      ],
    }

    const sIdle = createBeatPlayerState(customScript, false)
    expect(sIdle.currentBeatIndex).toBe(-1)
    let st = createBeatPlayerState(customScript, true)
    expect(seekBeat(st, 0)).toBe(st)
    expect(stepBeatBackward(st).currentBeatIndex).toBe(0)
    expect(selectCodeFile(st, 'missing.py')).toBe(st)
    expect(selectCodeFile(st, 'ok.py').activeCodeFile).toBe('ok.py')
    expect(highlightMathStep(st, 'missing')).toBe(st)
    expect(highlightMathStep(st, 'm0').highlightedMathStepId).toBe('m0')
    expect(setStageActivePane(st, st.activePane)).toBe(st)
    expect(setStageActivePane(st, 'code').activePane).toBe('code')
    expect(setStageLayoutMode(st, st.layoutMode)).toBe(st)
    expect(setStageLayoutMode(st, 'tabs').layoutMode).toBe('tabs')

    st = toggleBeatPlayback(st)
    expect(st.isPlaying).toBe(true)
    st = stepBeatForward(st)
    expect(st.currentBeatIndex).toBe(1)
    expect(st.isPlaying).toBe(false)
    expect(stepBeatForward(st)).toBe(st)
    expect(toggleBeatPlayback(st).currentBeatIndex).toBe(0)
    expect(stepBeatBackward(st).currentBeatIndex).toBe(0)
    expect(updateStageSimParams(st, { k: 7 }).simParams['k']).toBe(7)
    expect(resetBeatPlayer(st).currentBeatIndex).toBe(0)

    const raised = raiseStageQuestion(st, { pane: 'sim', refId: 's1' }, 'Q')
    const updated = updateMockQaSession(raised, { question: 'Follow up?', answerStatus: 'completed', answerText: 'Done' })
    expect(updated.activeQa?.question).toBe('Follow up?')
    expect(updated.activeQa?.answerText).toBe('Done')
    expect(clearStageQuestion(updated).activeQa).toBeNull()
    expect(resumeFromMockQa(updated).activeQa).toBeNull()
    // resumeFromMockQa when activeQa is null but raisedQuestion is non-null + stepBeatForward while playing at end
    const orphanRaised = { ...st, activeQa: null, raisedQuestion: raised.raisedQuestion }
    expect(resumeFromMockQa(orphanRaised).raisedQuestion).toBeNull()
    const playingAtEnd = { ...seekBeat(st, 1), isPlaying: true }
    expect(stepBeatForward(playingAtEnd).isPlaying).toBe(false)
    expect(toggleBeatPlayback(playingAtEnd).isPlaying).toBe(false)
  })

  it('covers deep audio/buffer/mount branches (pcm-stream-player, tts-queue, tts-backends, live-beat-buffer, mount)', async () => {
    // 1. defaultCreateAudioContext (absent vs constructor) + unlock while disposed mid-resume
    const origAC = globalThis.window.AudioContext
    Object.defineProperty(globalThis.window, 'AudioContext', { value: undefined, configurable: true })
    try {
      const noAcOut = new CourseAudioOutput()
      expect(await noAcOut.unlock()).toBe(false)
      expect(noAcOut.getSnapshot().contextState).toBe('unsupported')
      noAcOut.dispose()
    } finally {
      Object.defineProperty(globalThis.window, 'AudioContext', { value: origAC, configurable: true })
    }

    const rigAuto = createFakeAudioRig('suspended')
    function FakeWindowAudioContext() {
      return rigAuto.ctx
    }
    Object.defineProperty(globalThis.window, 'AudioContext', { value: FakeWindowAudioContext, configurable: true })
    try {
      const defaultAcOut = new CourseAudioOutput()
      const ac = new AbortController()
      // Auto-resume succeeds inside waitForUnlockOrFallback (ctx.state transitions to 'running')
      const hAuto = defaultAcOut.playPcmBuffer(new Uint8Array(8), 24_000, 50, ac.signal)
      await flushMicrotasks()
      rigAuto.sources[0]?.end()
      await hAuto.finished
      defaultAcOut.dispose()
    } finally {
      Object.defineProperty(globalThis.window, 'AudioContext', { value: origAC, configurable: true })
    }

    // 2. Suspended blocked -> abort while waiting; suspended blocked -> chooseSilentFallback while paused + resume
    const rigBlocked = createFakeAudioRig('suspended')
    rigBlocked.resumeLeavesSuspended = true
    const outBlocked = new CourseAudioOutput({ createContext: () => rigBlocked.ctx })
    const abortWait = new AbortController()
    const hWaitAbort = outBlocked.playPcmBuffer(new Uint8Array(8), 24_000, 100, abortWait.signal)
    await flushMicrotasks()
    expect(outBlocked.getSnapshot().autoplayState).toBe('blocked')
    abortWait.abort()
    await hWaitAbort.finished

    const acFallback = new AbortController()
    const hFallback = outBlocked.playPcmBuffer(new Uint8Array(8), 24_000, 20, acFallback.signal)
    await flushMicrotasks()
    hFallback.pause()
    outBlocked.chooseSilentFallback()
    await flushMicrotasks()
    hFallback.pause()
    hFallback.resume()
    await hFallback.finished
    outBlocked.dispose()

    // 3. playPcmStream paused mid-stream (exercises waitIfPaused + resumeGate) + unlock disposed mid-resume
    const rigPause = createFakeAudioRig('running')
    const outPause = new CourseAudioOutput({ createContext: () => rigPause.ctx })
    const chunk2Gate = Promise.withResolvers<undefined>()
    let idx = 0
    const twoChunkStream: AsyncIterable<{ readonly pcmBytes: Uint8Array; readonly sampleRate: number }> = {
      [Symbol.asyncIterator]() {
        return {
          async next() {
            idx += 1
            if (idx === 1) return { value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false }
            if (idx === 2) {
              await chunk2Gate.promise
              return { value: { pcmBytes: new Uint8Array(8), sampleRate: 24_000 }, done: false }
            }
            return { value: undefined, done: true }
          },
        }
      },
    }
    const hMid = outPause.playPcmStream(twoChunkStream, 50, new AbortController().signal)
    await flushMicrotasks()
    hMid.pause()
    chunk2Gate.resolve(undefined)
    await flushMicrotasks()
    hMid.resume()
    await flushMicrotasks()
    for (const s of rigPause.sources) s.end()
    await hMid.finished
    outPause.dispose()

    // 4. TtsQueue: pause mid-synthesis (waitWhilePaused), fallback chain all fail -> silent, dwell pause/resume
    const synthGate = Promise.withResolvers<TtsPreparedAudio>()
    let synthCount = 0
    const slowPrimary: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize() {
        synthCount += 1
        if (synthCount === 1) return synthGate.promise
        return Promise.reject(new Error('primary boom'))
      },
    }
    const failingFallback: TtsBackend = {
      kind: 'browser-speech-synthesis',
      isAvailable: () => true,
      synthesize: () => Promise.reject(new Error('fallback boom')),
    }
    const fastPlayer: TtsPlaybackEngine = {
      play(_audio, signal) {
        return createPausableTimerHandle(5, signal)
      },
    }
    const q = new TtsQueue({
      primaryBackend: slowPrimary,
      fallbackBackend: failingFallback,
      player: fastPlayer,
      voiceEnabled: true,
    })
    q.setBeats([
      { beatId: 'b1', spokenScript: '第一句。', pauseAfterMs: 30 },
      { beatId: 'b2', spokenScript: '第二句。', pauseAfterMs: 0 },
    ])
    q.playFrom(0)
    await flushMicrotasks()
    q.pause()
    synthGate.resolve({ kind: 'silent', durationMs: 5, backend: 'host-text-to-speech' })
    await flushMicrotasks()
    q.resume()
    await new Promise(resolve => setTimeout(resolve, 15))
    q.pause()
    q.resume()
    await new Promise(resolve => setTimeout(resolve, 100))
    q.dispose()

    // 5. tts-backends: non-Error stream rejection before & after frame 0, browser speech with voice, watchdog expiry
    const nonErrEarly = createHostStreamTtsBackend(() => ({
      [Symbol.asyncIterator]() {
        return { next: () => { throw new Error('early err') } }
      },
    }))
    await expect(nonErrEarly.synthesize({ beatId: 'b1', text: '测试。', speechRate: 1 }, new AbortController().signal))
      .rejects.toThrow('early err')

    const origUtt = globalThis.SpeechSynthesisUtterance
    const origSynth = globalThis.window.speechSynthesis
    class FakeUttWatchdog {
      text: string
      lang = ''
      rate = 1
      onend: (() => void) | null = null
      onerror: ((ev: { error: string }) => void) | null = null
      constructor(text: string) { this.text = text }
    }
    Object.assign(globalThis, { SpeechSynthesisUtterance: FakeUttWatchdog })
    const fakeWinSynth: SpeechSynthesisLike = {
      speak: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      cancel: vi.fn(),
    }
    Object.defineProperty(globalThis.window, 'speechSynthesis', { value: fakeWinSynth, configurable: true })
    try {
      const browserBackend = createBrowserSpeechSynthesisBackend()
      expect(browserBackend.isAvailable()).toBe(true)
      const brAudio = await browserBackend.synthesize(
        { beatId: 'b1', text: '朗读测试。', speechRate: 1, voice: 'zh-CN-Xiaoxiao' },
        new AbortController().signal,
      )
      expect(brAudio.kind).toBe('browser-utterance')

      vi.useFakeTimers()
      try {
        const player = createBrowserAudioPlayer({ speechSynthesis: fakeWinSynth })
        const wHandle = player.play(brAudio, new AbortController().signal)
        vi.advanceTimersByTime(15_000)
        await wHandle.finished
      } finally {
        vi.useRealTimers()
      }
    } finally {
      Object.assign(globalThis, { SpeechSynthesisUtterance: origUtt })
      Object.defineProperty(globalThis.window, 'speechSynthesis', { value: origSynth, configurable: true })
    }

    // 6. live-beat-buffer: courseKey null, prefix shrink/divergence, sliceProjectionToBeatFrame cached rev + legacy null
    const { beat1, beat2, qaState } = buildTwoBeatProjection()
    expect(reconcileLiveBeatBuffer(createLiveBeatBufferState(), createInitialCourseState()).state.courseKey).toBeNull()
    const twoFrameState = reconcileLiveBeatBuffer(
      createLiveBeatBufferState(),
      beat2,
      { skipHistoricalOnAttach: false },
    ).state
    // Prefix shrank (beat1 after beat2) -> resets cleanly
    const shrunk = reconcileLiveBeatBuffer(twoFrameState, beat1, { skipHistoricalOnAttach: false })
    expect(shrunk.state.frames).toHaveLength(1)
    // Legacy slice with null frame + non-latest slice hitting code/sim cache
    expect(sliceProjectionToBeatFrame(beat2, null, true)).toBe(beat2)
    const frame0 = beat2.beatFrames[0]
    expect(frame0).toBeDefined()
    if (frame0 !== undefined) {
      const sliced = sliceProjectionToBeatFrame(beat2, frame0, false, {
        codeFiles: new Map([['sim.py@r1', beat1.code.files['sim.py'] as never]]),
        sims: new Map([['sim-p@m1', beat1.sim as never]]),
      })
      expect(sliced.code.files['sim.py']?.revision).toBe(1)
      expect(sliced.sim?.simId).toBe('sim-p')
    }
    // LiveBeatBufferController: pauseForQa twice + QA transition via projection + resumeFromQa via projection when queue idle
    const qBuf = new TtsQueue({ primaryBackend: createSilentTimerBackend(), voiceEnabled: false })
    const cBuf = new LiveBeatBufferController(qBuf, { skipHistoricalOnAttach: false })
    cBuf.ingestProjection(beat2)
    cBuf.ingestProjection(qaState)
    cBuf.pauseForQa()
    qBuf.stop()
    cBuf.ingestProjection(beat2)
    cBuf.dispose()
    qBuf.dispose()

    // 7. mount.ts: observeCourseAutoOpen invalid phase + session switch + list trigger, observeCourseTtsStatus stream error
    const mountedStore = createSnapshotStore<SessionId | undefined>(undefined)
    const listStore = createSnapshotStore<{ readonly projectionsBySession: Record<string, { readonly values: Record<string, unknown> }> }>({
      projectionsBySession: {},
    })
    const openTabIn = vi.fn()
    const fakeCtx = {
      sidebarRight: { mounted: mountedStore, openTabIn },
      sessions: { list: listStore },
      remote: {
        course: {
          followTtsStatus: () => ({
            [Symbol.asyncIterator]() {
              return { next: () => Promise.reject(new Error('stream dropped')) }
            },
          }),
        },
      },
    }
    const stopAuto = observeCourseAutoOpen(fakeCtx as never)
    const sid1 = SessionId('auto-1')
    const sid2 = SessionId('auto-2')
    mountedStore.set(sid1)
    listStore.set({ projectionsBySession: { [sid1]: { values: { course: { phase: 'UNKNOWN_PHASE' } } } } })
    listStore.set({ projectionsBySession: { [sid1]: { values: { course: { phase: 'PLANNING' } } } } })
    expect(openTabIn).toHaveBeenCalledWith(sid1, 'course-stage')
    mountedStore.set(sid2)
    mountedStore.set(undefined)
    stopAuto()

    const ttsObs = observeCourseTtsStatus(fakeCtx as never)
    await flushMicrotasks()
    expect(ttsObs.state.getSnapshot().state).toBe('unavailable')
    await ttsObs.dispose()

    // 8. LiveBeatBufferController preserves earlier math steps after clearBoard: true and clears caches on new course
    let cs = createInitialCourseState()
    cs = transitionCourseState(cs, { type: 'START_PLANNING', topic: 'Math cache' }).state
    cs = transitionCourseState(cs, { type: 'COMMIT_OUTLINE', courseId: 'mc-1', title: 'Math Cache', beatsCount: 2 }).state
    cs = transitionCourseState(cs, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 's1', latex: 'a = b' },
    }).state
    cs = transitionCourseState(cs, { type: 'SPEAK_BEAT', beatId: 'b1', spokenScript: '第一拍公式。' }).state

    const mcQueue = new TtsQueue({ voiceEnabled: false })
    const mcCtrl = new LiveBeatBufferController(mcQueue, { skipHistoricalOnAttach: false })
    mcCtrl.ingestProjection(cs)
    expect(mcCtrl.getSnapshot().effectiveProjection?.math.steps.map(s => s.stepId)).toEqual(['s1'])

    const csCleared = transitionCourseState(
      transitionCourseState(cs, {
        type: 'STAGE_MUTATION',
        tool: 'math_append_step',
        payload: { beatId: 'b2', stepId: 's2', latex: 'c = d', clearBoard: true },
      }).state,
      { type: 'SPEAK_BEAT', beatId: 'b2', spokenScript: '清屏后的第二拍。' },
    ).state
    mcCtrl.ingestProjection(csCleared)
    // While still displaying beat 0, mathCache keeps s1 visible even though projection.math.steps only has s2
    expect(mcCtrl.getSnapshot().displayIndex).toBe(0)
    expect(mcCtrl.getSnapshot().effectiveProjection?.math.steps.map(s => s.stepId)).toEqual(['s1'])
    mcCtrl.dispose()
    mcQueue.dispose()
  })
})
