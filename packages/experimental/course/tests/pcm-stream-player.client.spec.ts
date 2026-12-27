// @vitest-environment jsdom
/**
 * Phase 6 Round 1 tests:
 * - singleton `CourseAudioOutput` seamless PCM frame scheduling (`PCM_LEAD_SECONDS = 0.03`,
 *   server `sampleRate` passed to `createBuffer`, no hardcoded `AudioContext` sampleRate);
 * - browser Autoplay unlock state machine (`suspended` -> `'blocked'` -> `unlock()` resume or
 *   `chooseSilentFallback()` without deadlocking the queue, plus `CourseStageView` unlock banner);
 * - strict `N+1` prefetch invariant (never prefetches `N+2..N+k`) and instant upstream stream
 *   abort/dispose on raise-hand or jump;
 * - 3-tier fallback (`Host PCM stream` -> `browser speechSynthesis` -> `silent-timer`).
 */

import { createElement } from 'react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import { installJsdomResizeObserverFallback } from './dom-test-helpers.client.ts'

installJsdomResizeObserverFallback()
import {
  CourseAudioOutput,
  PCM_LEAD_SECONDS,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
} from '../src/client/audio/pcm-stream-player.ts'
import {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createHostStreamTtsBackend,
  type HostBeatPcmStream,
} from '../src/client/audio/tts-backends.ts'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import { en, type NS } from '../src/client/locales.ts'
import { inject, mountCourse, observeCourseTtsStatus } from '../src/client/mount.ts'
import type { CourseStageTabInjected } from '../src/client/qa-live-session.ts'
import { CourseStageView, resolveDisplayedTtsBackend } from '../src/client/stage/CourseStage.tsx'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { CourseBeatAudioFrame, CourseState, CourseTtsStatus } from '../src/types.ts'

afterEach(() => {
  cleanup()
})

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

async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve()
  }
}

interface FakeScheduledSource {
  readonly buffer: AudioBufferLike | null
  readonly startedAt: number | undefined
  stopped: boolean
  emitEnded: () => void
}

interface FakeAudioContextHarness {
  readonly ctx: AudioContextLike
  readonly createdBuffers: {
    readonly channels: number
    readonly length: number
    readonly sampleRate: number
    readonly data: Float32Array
  }[]
  readonly sources: FakeScheduledSource[]
  currentTime: number
  state: AudioContextState
  allowAutoResume: boolean
  resumeCalls: number
  suspendCalls: number
  closeCalls: number
}

function createFakeAudioContext(initialState: AudioContextState = 'running'): FakeAudioContextHarness {
  const createdBuffers: FakeAudioContextHarness['createdBuffers'] = []
  const sources: FakeScheduledSource[] = []

  const harness: FakeAudioContextHarness = {
    createdBuffers,
    sources,
    currentTime: 1.0,
    state: initialState,
    allowAutoResume: initialState === 'running',
    resumeCalls: 0,
    suspendCalls: 0,
    closeCalls: 0,
    ctx: {
      get state() { return harness.state },
      get currentTime() { return harness.currentTime },
      destination: { kind: 'fake-destination' },
      createBuffer(channels, length, sampleRate) {
        const data = new Float32Array(length)
        createdBuffers.push({ channels, length, sampleRate, data })
        return {
          duration: length / sampleRate,
          getChannelData: () => data,
        }
      },
      createBufferSource() {
        const endedListeners: (() => void)[] = []
        let assignedBuffer: AudioBufferLike | null = null
        const record: FakeScheduledSource = {
          get buffer() { return assignedBuffer },
          startedAt: undefined,
          stopped: false,
          emitEnded() {
            for (const fn of endedListeners.splice(0)) fn()
          },
        }
        const node: AudioBufferSourceNodeLike = {
          get buffer() { return assignedBuffer },
          set buffer(value) { assignedBuffer = value },
          connect() { return undefined },
          start(when) {
            Object.assign(record, { startedAt: when })
            sources.push(record)
          },
          stop() {
            record.stopped = true
          },
          addEventListener(_type, listener) {
            endedListeners.push(listener)
          },
        }
        return node
      },
      resume() {
        harness.resumeCalls += 1
        if (harness.allowAutoResume) {
          harness.state = 'running'
        }
        return Promise.resolve()
      },
      suspend() {
        harness.suspendCalls += 1
        harness.state = 'suspended'
        return Promise.resolve()
      },
      close() {
        harness.closeCalls += 1
        harness.state = 'closed'
        return Promise.resolve()
      },
    },
  }
  return harness
}

function makeInt16Pcm(samples: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(samples.length * 2)
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(i * 2, samples[i]!, true)
  }
  return bytes
}

function makeConstantFrame(sampleCount: number, sampleRate: number, value = 16_384): CourseBeatAudioFrame {
  const samples = new Array<number>(sampleCount).fill(value)
  const bytes = makeInt16Pcm(samples)
  return {
    pcm: Buffer.from(bytes).toString('base64'),
    sampleRate,
  }
}

function buildLiveWaveStates(): {
  readonly afterOutline: CourseState
  readonly afterBeat1: CourseState
  readonly afterBeat2: CourseState
  readonly afterBeat3: CourseState
} {
  let state = createInitialCourseState()
  state = transitionCourseState(state, { type: 'START_PLANNING', topic: 'Wave optics' }).state
  state = transitionCourseState(state, {
    type: 'COMMIT_OUTLINE',
    courseId: 'course-audio-1',
    title: 'Wave Interference',
    beatsCount: 3,
  }).state
  const afterOutline = state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-audio-1',
    spokenScript: 'Watch how two coherent waves superimpose in phase.',
    pauseAfterMs: 0,
  }).state
  const afterBeat1 = state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-audio-2',
    spokenScript: 'Constructive interference doubles the peak amplitude.',
    pauseAfterMs: 0,
  }).state
  const afterBeat2 = state
  state = transitionCourseState(state, {
    type: 'SPEAK_BEAT',
    beatId: 'beat-audio-3',
    spokenScript: 'Destructive interference cancels out where path difference is half a wavelength.',
    pauseAfterMs: 0,
  }).state
  const afterBeat3 = state
  return { afterOutline, afterBeat1, afterBeat2, afterBeat3 }
}

describe('CourseAudioOutput seamless PCM streaming and Autoplay unlock state machine', () => {
  it('schedules streamed PCM frames seamlessly using LEAD_SECONDS and server sampleRate', async () => {
    const fake = createFakeAudioContext('running')
    let createCalls = 0
    const output = new CourseAudioOutput({
      createContext: () => {
        createCalls += 1
        return fake.ctx
      },
    })

    // 3 frames of 4800 samples at 24000 Hz => 0.2s each
    const chunk0 = makeInt16Pcm([16_384, -16_384, ...new Array<number>(4798).fill(0)])
    const chunk1 = makeInt16Pcm(new Array<number>(4800).fill(8_192))
    const chunk2 = makeInt16Pcm(new Array<number>(4800).fill(-8_192))

    async function* pcmStream() {
      yield { pcmBytes: chunk0, sampleRate: 24_000 }
      yield { pcmBytes: chunk1, sampleRate: 24_000 }
      yield { pcmBytes: chunk2, sampleRate: 24_000 }
    }

    const abort = new AbortController()
    const handle = output.playPcmStream(pcmStream(), 600, abort.signal)
    await flushMicrotasks()

    expect(createCalls).toBe(1)
    expect(fake.createdBuffers).toHaveLength(3)
    expect(fake.createdBuffers.map(b => [b.channels, b.length, b.sampleRate])).toEqual([
      [1, 4800, 24_000],
      [1, 4800, 24_000],
      [1, 4800, 24_000],
    ])
    // Int16 little-endian decoding accuracy
    expect(fake.createdBuffers[0]!.data[0]).toBeCloseTo(0.5, 5)
    expect(fake.createdBuffers[0]!.data[1]).toBeCloseTo(-0.5, 5)

    // Seamless back-to-back timestamps starting at currentTime (1.0) + LEAD_SECONDS (0.03)
    expect(fake.sources).toHaveLength(3)
    expect(fake.sources[0]!.startedAt).toBeCloseTo(1.0 + PCM_LEAD_SECONDS, 6)
    expect(fake.sources[1]!.startedAt).toBeCloseTo(1.0 + PCM_LEAD_SECONDS + 0.2, 6)
    expect(fake.sources[2]!.startedAt).toBeCloseTo(1.0 + PCM_LEAD_SECONDS + 0.4, 6)

    // Finishing all 3 scheduled sources resolves handle.finished without closing singleton context
    let done = false
    void handle.finished.then(() => { done = true })
    fake.sources[0]!.emitEnded()
    fake.sources[1]!.emitEnded()
    await flushMicrotasks()
    expect(done).toBe(false)
    fake.sources[2]!.emitEnded()
    await flushMicrotasks()
    expect(done).toBe(true)
    expect(fake.closeCalls).toBe(0)

    output.dispose()
    expect(fake.closeCalls).toBe(1)
  })

  it('does not deadlock when AudioContext is suspended; unlock() resumes and chooseSilentFallback() switches cleanly', async () => {
    // Sub-case A: suspended -> blocked -> user click unlock() resumes and schedules audio
    const blockedFake = createFakeAudioContext('suspended')
    blockedFake.allowAutoResume = false
    const outputA = new CourseAudioOutput({ createContext: () => blockedFake.ctx })

    const abortA = new AbortController()
    let finishedA = false
    const handleA = outputA.playPcmBuffer(makeInt16Pcm(new Array<number>(2400).fill(4096)), 24_000, 100, abortA.signal)
    void handleA.finished.then(() => { finishedA = true })
    await flushMicrotasks()

    expect(outputA.getSnapshot().autoplayState).toBe('blocked')
    expect(blockedFake.sources).toHaveLength(0)
    expect(finishedA).toBe(false)

    // User gesture unlocks AudioContext
    blockedFake.allowAutoResume = true
    const unlocked = await outputA.unlock()
    expect(unlocked).toBe(true)
    expect(outputA.getSnapshot().autoplayState).toBe('ready')
    await flushMicrotasks()

    expect(blockedFake.sources).toHaveLength(1)
    blockedFake.sources[0]!.emitEnded()
    await flushMicrotasks()
    expect(finishedA).toBe(true)
    outputA.dispose()

    // Sub-case B: suspended -> blocked -> user chooses silent captions -> unblocks without deadlock
    const silentFake = createFakeAudioContext('suspended')
    silentFake.allowAutoResume = false
    const outputB = new CourseAudioOutput({ createContext: () => silentFake.ctx })
    const abortB = new AbortController()
    let finishedB = false
    const handleB = outputB.playPcmBuffer(makeInt16Pcm(new Array<number>(2400).fill(4096)), 24_000, 5, abortB.signal)
    void handleB.finished.then(() => { finishedB = true })
    await flushMicrotasks()

    expect(outputB.getSnapshot().autoplayState).toBe('blocked')
    outputB.chooseSilentFallback()
    expect(outputB.getSnapshot().autoplayState).toBe('silent-fallback')
    await handleB.finished
    expect(finishedB).toBe(true)
    expect(silentFake.sources).toHaveLength(0)
    outputB.dispose()
  })

  it('strictly prefetches only N+1, immediately aborts/disposes streams on raise-hand or jump, and falls back 3 tiers', async () => {
    const fake = createFakeAudioContext('running')
    const output = new CourseAudioOutput({ createContext: () => fake.ctx })

    const opened: {
      readonly beatId: string
      readonly signal: AbortSignal
      disposed: boolean
      readonly push: (frame: CourseBeatAudioFrame) => void
      readonly close: () => void
    }[] = []

    const hostStreamBackend = createHostStreamTtsBackend((req, signal): HostBeatPcmStream => {
      const pending: CourseBeatAudioFrame[] = []
      let closed = false
      let waiter: PromiseWithResolvers<undefined> | null = null
      const wake = () => {
        if (waiter !== null) {
          const w = waiter
          waiter = null
          w.resolve(undefined)
        }
      }
      const record = {
        beatId: req.beatId,
        signal,
        disposed: false,
        push(frame: CourseBeatAudioFrame) {
          pending.push(frame)
          wake()
        },
        close() {
          closed = true
          wake()
        },
      }
      opened.push(record)

      const stream: HostBeatPcmStream = {
        dispose() {
          record.disposed = true
          closed = true
          wake()
        },
        [Symbol.asyncIterator]() {
          return {
            async next() {
              while (pending.length === 0 && !closed && !signal.aborted) {
                waiter ??= Promise.withResolvers<undefined>()
                await waiter.promise
              }
              const frame = pending.shift()
              if (frame !== undefined) return { value: frame, done: false }
              return { value: undefined, done: true }
            },
          }
        },
      }
      return stream
    })

    const queue = new TtsQueue({
      primaryBackend: hostStreamBackend,
      player: createBrowserAudioPlayer({ audioOutput: output }),
      voiceEnabled: true,
    })
    queue.setBeats([
      { beatId: 'beat-0', spokenScript: 'Zero beat introduction.', pauseAfterMs: 0 },
      { beatId: 'beat-1', spokenScript: 'First beat derivation.', pauseAfterMs: 0 },
      { beatId: 'beat-2', spokenScript: 'Second beat coding.', pauseAfterMs: 0 },
      { beatId: 'beat-3', spokenScript: 'Third beat simulation.', pauseAfterMs: 0 },
      { beatId: 'beat-4', spokenScript: 'Fourth beat summary.', pauseAfterMs: 0 },
    ])

    // Start beat-0 -> strictly ONLY beat-0 and beat-1 (N+1) are opened; beat-2..4 are NOT prefetched!
    queue.playFrom(0)
    await flushMicrotasks()
    expect(opened.map(entry => entry.beatId)).toEqual(['beat-0', 'beat-1'])

    // Deliver frame 0 of beat-0 so beat-0 begins playing on Web Audio
    opened[0]!.push(makeConstantFrame(2400, 24_000))
    await flushMicrotasks()
    expect(fake.sources).toHaveLength(1)
    expect(opened.map(entry => entry.beatId)).toEqual(['beat-0', 'beat-1'])

    // Raise hand -> pauses beat-0 AND immediately aborts/disposes beat-1 prefetch stream!
    queue.pause({ abortPrefetch: true })
    await flushMicrotasks()
    expect(opened[1]!.signal.aborted).toBe(true)
    expect(opened[1]!.disposed).toBe(true)
    expect(opened.map(entry => entry.beatId)).toEqual(['beat-0', 'beat-1'])

    // Jump to beat-3 -> immediately stops beat-0 source, opens ONLY beat-3 & beat-4;
    // beat-0 stream may finish bounded background draining into cache until queue stops/disposes.
    queue.jumpTo(3)
    await flushMicrotasks()
    expect(fake.sources[0]!.stopped).toBe(true)
    expect(opened.map(entry => entry.beatId)).toEqual(['beat-0', 'beat-1', 'beat-3', 'beat-4'])

    queue.dispose()
    expect(opened[0]!.disposed).toBe(true)
    output.dispose()

    // 3-tier fallback check: Host PCM failure -> browser speechSynthesis -> silent-timer
    const failingHost = createHostStreamTtsBackend(() => ({
      async *[Symbol.asyncIterator]() {
        throw new Error('cloud TTS sign-in required')
      },
    }))

    // Tier 1 fails -> Tier 2 (browser speechSynthesis) takes over
    const spokenTexts: string[] = []
    const origUtterance = globalThis.SpeechSynthesisUtterance
    class FakeUtterance {
      text: string
      lang = ''
      rate = 1
      onend: (() => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      constructor(text: string) { this.text = text }
    }
    Object.assign(globalThis, { SpeechSynthesisUtterance: FakeUtterance })
    try {
      const fakeSynth = {
        speak(u: SpeechSynthesisUtterance) {
          spokenTexts.push(u.text)
          queueMicrotask(() => { u.onend?.(new Event('end') as SpeechSynthesisEvent) })
        },
        pause: vi.fn(),
        resume: vi.fn(),
        cancel: vi.fn(),
      }
      const completedT2: number[] = []
      const q2 = new TtsQueue({
        primaryBackend: failingHost,
        fallbackBackend: createBrowserSpeechSynthesisBackend({ speechSynthesis: fakeSynth }),
        player: createBrowserAudioPlayer({ speechSynthesis: fakeSynth }),
        callbacks: { onBeatComplete: idx => completedT2.push(idx) },
      })
      q2.setBeats([{ beatId: 'fb-1', spokenScript: 'Fallback to browser speech.', pauseAfterMs: 0 }])
      q2.playFrom(0)
      await flushMicrotasks(20)
      expect(spokenTexts).toEqual(['Fallback to browser speech.'])
      expect(q2.getSnapshot().activeBackend).toBe('browser-speech-synthesis')
      expect(q2.getSnapshot().degraded).toBe(true)
      expect(completedT2).toEqual([0])
      q2.dispose()

      // Tier 1 & Tier 2 unavailable -> Tier 3 (silent-timer) completes without blocking
      const completedT3: number[] = []
      const q3 = new TtsQueue({
        primaryBackend: failingHost,
        fallbackBackend: {
          kind: 'browser-speech-synthesis',
          isAvailable: () => false,
          synthesize: () => Promise.reject(new Error('unavailable')),
        },
        silentBackend: {
          kind: 'silent-timer',
          isAvailable: () => true,
          synthesize: () => Promise.resolve({ kind: 'silent', durationMs: 5, backend: 'silent-timer' }),
        },
        callbacks: { onBeatComplete: idx => completedT3.push(idx) },
      })
      q3.setBeats([{ beatId: 'fb-2', spokenScript: 'Final silent cadence.', pauseAfterMs: 0 }])
      q3.playFrom(0)
      await vi.waitFor(() => {
        expect(completedT3).toEqual([0])
      })
      expect(q3.getSnapshot().activeBackend).toBe('silent-timer')
      q3.dispose()
    } finally {
      Object.assign(globalThis, { SpeechSynthesisUtterance: origUtterance })
    }
  })

  it('displays the Autoplay unlock banner in CourseStageView when suspended and resumes playback on click', async () => {
    const fake = createFakeAudioContext('suspended')
    fake.allowAutoResume = false
    const output = new CourseAudioOutput({ createContext: () => fake.ctx })
    const { afterOutline, afterBeat1 } = buildLiveWaveStates()

    const streamBackend = createHostStreamTtsBackend(() => ({
      async *[Symbol.asyncIterator]() {
        yield makeConstantFrame(2400, 24_000)
      },
    }))

    const view = render(
      createElement(CourseStageView, {
        projection: afterOutline,
        ttsBackend: streamBackend,
        audioOutput: output,
        initialVoiceEnabled: true,
        t,
      }),
    )

    // New live beat arrives while AudioContext is suspended -> triggers Autoplay unlock banner
    view.rerender(
      createElement(CourseStageView, {
        projection: afterBeat1,
        ttsBackend: streamBackend,
        audioOutput: output,
        initialVoiceEnabled: true,
        t,
      }),
    )

    await waitFor(() => {
      expect(view.getByTestId('course-autoplay-banner')).toBeDefined()
    })
    expect(view.getByTestId('course-autoplay-banner').textContent).toContain(en['stage.autoplayBlocked'])

    // Clicking "Enable audio" unlocks the AudioContext, hides the banner, and schedules the PCM frame
    fake.allowAutoResume = true
    fireEvent.click(view.getByTestId('course-autoplay-unlock'))
    await waitFor(() => {
      expect(view.queryByTestId('course-autoplay-banner')).toBeNull()
    })
    await waitFor(() => {
      expect(fake.sources).toHaveLength(1)
    })

    view.unmount()
    output.dispose()
  })

  it('skips historical beats on refresh via committedBeatSeq, auto-plays new live beats, and supports Replay beat', async () => {
    const fake = createFakeAudioContext('running')
    const output = new CourseAudioOutput({ createContext: () => fake.ctx })
    const { afterBeat2, afterBeat3 } = buildLiveWaveStates()
    const synthesizedBeatIds: string[] = []

    const streamBackend = createHostStreamTtsBackend(req => ({
      async *[Symbol.asyncIterator]() {
        synthesizedBeatIds.push(req.beatId)
        yield makeConstantFrame(2400, 24_000)
      },
    }))

    // Simulates browser refresh / re-entering a session already at Beat 2 (beat-audio-1 & beat-audio-2 exist)
    const view = render(
      createElement(CourseStageView, {
        projection: afterBeat2,
        ttsBackend: streamBackend,
        audioOutput: output,
        hostTtsStatus: { state: 'ready', synthesis: { voices: ['default'], voice: 'default', sampleRate: 24_000 } },
        initialVoiceEnabled: true,
        t,
      }),
    )

    await flushMicrotasks(20)
    // Historical beats 1 & 2 MUST NOT auto-play on refresh!
    expect(synthesizedBeatIds).toEqual([])
    expect(fake.sources).toHaveLength(0)
    expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 2 / 3')

    // Click "Replay beat" -> replays ONLY current Beat 2 (unlocking audio synchronously)
    fireEvent.click(view.getByTestId('course-replay-beat'))
    await waitFor(() => {
      expect(synthesizedBeatIds).toEqual(['beat-audio-2'])
    })
    await waitFor(() => {
      expect(fake.sources).toHaveLength(1)
    })
    fake.sources[0]!.emitEnded()
    await flushMicrotasks()

    // New Beat 3 arrives live (beatSeq 3 > committedBeatSeq 2) -> auto-plays ONLY Beat 3!
    view.rerender(
      createElement(CourseStageView, {
        projection: afterBeat3,
        ttsBackend: streamBackend,
        audioOutput: output,
        hostTtsStatus: { state: 'ready', synthesis: { voices: ['default'], voice: 'default', sampleRate: 24_000 } },
        initialVoiceEnabled: true,
        t,
      }),
    )
    await waitFor(() => {
      expect(synthesizedBeatIds).toEqual(['beat-audio-2', 'beat-audio-3'])
    })
    expect(view.getByTestId('course-live-beat-progress').textContent).toBe('Beat 3 / 3')

    view.unmount()
    output.dispose()
  })

  it('displays all three TTS backend badges (Host PCM / Browser speech / Silent captions) and clickable sign-in-required notice', async () => {
    const { afterBeat1 } = buildLiveWaveStates()
    const onSignInForTts = vi.fn()

    // Pure resolver check for all three tiers
    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      primaryBackendAvailable: true,
      browserSpeechAvailable: true,
    })).toBe('host-text-to-speech')

    expect(resolveDisplayedTtsBackend({
      voiceEnabled: true,
      autoplaySilentFallback: false,
      activeBackend: null,
      hostTtsStatus: { state: 'sign-in-required', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      primaryBackendAvailable: true,
      browserSpeechAvailable: true,
    })).toBe('browser-speech-synthesis')

    expect(resolveDisplayedTtsBackend({
      voiceEnabled: false,
      autoplaySilentFallback: false,
      activeBackend: 'host-text-to-speech',
      hostTtsStatus: { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      primaryBackendAvailable: true,
      browserSpeechAvailable: true,
    })).toBe('silent-timer')

    // Stub window.speechSynthesis so browser-speech tier displays in jsdom
    const origSynth = globalThis.window.speechSynthesis
    const origUtt = globalThis.SpeechSynthesisUtterance
    Object.defineProperty(globalThis.window, 'speechSynthesis', { value: { speak: vi.fn(), cancel: vi.fn() }, configurable: true })
    Object.assign(globalThis, { SpeechSynthesisUtterance: function FakeSpeechSynthesisUtterance() {} })

    try {
      // 1. Host PCM ready
      const view = render(
        createElement(CourseStageView, {
          projection: afterBeat1,
          hostTtsStatus: { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
          onSignInForTts,
          initialVoiceEnabled: true,
          t,
        }),
      )
      expect(view.getByTestId('course-tts-backend-badge').textContent).toBe(en['stage.audioBackendHost'])
      expect(view.getByTestId('course-tts-backend-badge').getAttribute('data-tts-backend')).toBe('host-text-to-speech')
      expect(view.queryByTestId('course-tts-signin-notice')).toBeNull()

      // 2. sign-in-required -> Browser speech fallback + clickable sign-in/settings button
      view.rerender(
        createElement(CourseStageView, {
          projection: afterBeat1,
          hostTtsStatus: { state: 'sign-in-required', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
          onSignInForTts,
          initialVoiceEnabled: true,
          t,
        }),
      )
      expect(view.getByTestId('course-tts-backend-badge').textContent).toBe(en['stage.audioBackendSpeech'])
      expect(view.getByTestId('course-tts-signin-notice').textContent).toBe(en['stage.ttsSignInRequired'])
      fireEvent.click(view.getByTestId('course-tts-signin-button'))
      expect(onSignInForTts).toHaveBeenCalledOnce()

      // 3. Voice toggled OFF -> Silent captions badge, credential notice hidden
      view.rerender(
        createElement(CourseStageView, {
          projection: afterBeat1,
          hostTtsStatus: { state: 'sign-in-required', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
          onSignInForTts,
          voiceEnabled: false,
          t,
        }),
      )
      expect(view.getByTestId('course-tts-backend-badge').textContent).toBe(en['stage.audioBackendSilent'])
      expect(view.getByTestId('course-tts-backend-badge').getAttribute('data-tts-backend')).toBe('silent-timer')
      expect(view.queryByTestId('course-tts-signin-notice')).toBeNull()

      // 4. unavailable with voice ON -> fallback notice shown
      view.rerender(
        createElement(CourseStageView, {
          projection: afterBeat1,
          hostTtsStatus: { state: 'unavailable' },
          voiceEnabled: true,
          t,
        }),
      )
      expect(view.getByTestId('course-tts-unavailable-notice').textContent).toBe(en['stage.ttsUnavailableFallback'])
      view.unmount()
    } finally {
      Object.defineProperty(globalThis.window, 'speechSynthesis', { value: origSynth, configurable: true })
      Object.assign(globalThis, { SpeechSynthesisUtterance: origUtt })
    }
  })

  it('mirrors course.followTtsStatus and optional accountSignIn presence inside mountCourse', async () => {
    const ctx = new Context()
    onTestFinished(() => ctx.fiber.dispose())

    const statuses: CourseTtsStatus[] = [
      { state: 'sign-in-required', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
      { state: 'ready', synthesis: { voices: ['v1'], voice: 'v1', sampleRate: 24_000 } },
    ]
    const streamDisposed = vi.fn()
    const followTtsStatus = vi.fn((_signal?: AbortSignal) => ({
      dispose: streamDisposed,
      async *[Symbol.asyncIterator]() {
        for (const s of statuses) yield s
      },
    }))
    const courseRemote = { followTtsStatus }
    ctx.provide('remote', {
      course: courseRemote,
      $mount: () => Promise.resolve(async () => {}),
    } as never)
    ctx.provide('remote:course' as never, courseRemote as never)

    const observed = observeCourseTtsStatus(ctx)
    await waitFor(() => {
      expect(observed.state.getSnapshot().state).toBe('ready')
    })
    await observed.dispose()
    expect(streamDisposed).toHaveBeenCalled()

    // Full mountCourse wires accountSignIn.open() when optional accountSignIn service is mounted
    const openSignIn = vi.fn()
    ctx.provide('accountSignIn' as never, { open: openSignIn } as never)
    const slotRecords = new Map<string, { inject?: (id: SessionId) => CourseStageTabInjected }>()
    ctx.provide('slots', {
      inject: (_name: string, register: () => () => void) => ctx.effect(register),
      register: (opts: { name: string; inject?: (id: SessionId) => CourseStageTabInjected }) => {
        slotRecords.set(opts.name, opts)
        return () => { slotRecords.delete(opts.name) }
      },
    } as never)
    ctx.provide('locale', { register: () => () => {}, bind: () => (k: string) => k } as never)
    ctx.provide('sessions', { list: createSnapshotStore({ ids: [], byId: {}, projectionsBySession: {} }), binding: () => undefined } as never)
    ctx.provide('sidebarRight', { mounted: createSnapshotStore(undefined), openTabIn: vi.fn() } as never)
    ctx.provide('sidebarRightTabs', { register: () => () => {} } as never)
    ctx.provide('commandUi', { decorate: () => () => {} } as never)
    ctx.provide('uiConversation', { binding: vi.fn() } as never)
    ctx.provide('theme', {} as never)

    const contribution: TypertRemoteContribution = { package: '@deepseek-ai/dsh-course', descriptors: [] }
    const fiber = ctx.plugin({ inject: [...inject], apply: (child: Context) => mountCourse(child, contribution) })
    await fiber.await()

    const injected = slotRecords.get('sidebar.right.pane.tab')!.inject!(SessionId('s-tts-1'))
    expect(injected.accountSignInAvailable?.getSnapshot()).toBe(true)
    injected.openAccountSignIn?.()
    expect(openSignIn).toHaveBeenCalledOnce()

    await fiber.dispose()
  })
})
