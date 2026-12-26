// @vitest-environment jsdom
/**
 * Behavior tests for byte-budgeted TTS LRU caching, unconsumed PCM stream cleanup,
 * AbortError vs clean EOF, bounded background cache draining on raise-hand/prev-beat,
 * tail-idle unspoken visual holding, qa-pending timeout recovery, and buffer cache hygiene.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CourseAudioPreferencesStore,
  DEFAULT_TTS_CACHE_MAX_BYTES,
  resolveTtsCacheMaxBytes,
} from '../src/client/audio/audio-preferences.ts'
import {
  CourseAudioOutput,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
} from '../src/client/audio/pcm-stream-player.ts'
import {
  createHostStreamTtsBackend,
  createSilentTimerBackend,
  type DisposableTtsPreparedAudio,
  type HostBeatPcmStream,
  type TtsPlaybackEngine,
  type TtsPlaybackHandle,
} from '../src/client/audio/tts-backends.ts'
import { TtsQueue } from '../src/client/audio/tts-queue.ts'
import {
  createLiveBeatBufferState,
  isLiveBeatBufferPaused,
  LiveBeatBufferController,
  pauseLiveBeatBuffer,
  resumeLiveBeatBuffer,
  stageModuleSnapshotKey,
} from '../src/client/live-beat-buffer.ts'
import { createInitialCourseState, transitionCourseState } from '../src/state-machine.ts'
import type { PcmAudioChunk, TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from '../src/tts-types.ts'
import type { CourseBeatAudioFrame, CourseState, StageModule } from '../src/types.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve()
  }
}

function makePcmBytes(byteLength: number): Uint8Array {
  const bytes = new Uint8Array(byteLength)
  for (let i = 0; i < byteLength; i += 2) {
    bytes[i] = 0x20
    bytes[i + 1] = 0x10
  }
  return bytes
}

function makePcmFrame(durationMs: number, sampleRate = 24_000): CourseBeatAudioFrame {
  const sampleCount = Math.max(1, Math.round((durationMs / 1000) * sampleRate))
  const bytes = makePcmBytes(sampleCount * 2)
  return {
    pcm: Buffer.from(bytes).toString('base64'),
    sampleRate,
  }
}

function createFakeAudioContext(initialState: AudioContextState = 'running'): {
  readonly ctx: AudioContextLike
  state: AudioContextState
  allowAutoResume: boolean
} {
  const harness: {
    readonly ctx: AudioContextLike
    state: AudioContextState
    allowAutoResume: boolean
  } = {
    state: initialState,
    allowAutoResume: initialState === 'running',
    ctx: {
      get state() { return harness.state },
      get currentTime() { return 0 },
      destination: {},
      createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
        const data = new Float32Array(length)
        return { duration: length / sampleRate, getChannelData: () => data }
      },
      createBufferSource(): AudioBufferSourceNodeLike {
        return {
          buffer: null,
          connect: () => undefined,
          start: () => undefined,
          stop: () => undefined,
          addEventListener: () => undefined,
        }
      },
      resume() {
        if (harness.allowAutoResume) harness.state = 'running'
        return Promise.resolve()
      },
      suspend() {
        harness.state = 'suspended'
        return Promise.resolve()
      },
      close() {
        harness.state = 'closed'
        return Promise.resolve()
      },
    },
  }
  return harness
}

interface ControllableHostStream {
  readonly beatId: string
  readonly signal: AbortSignal
  disposed: boolean
  readonly push: (frame: CourseBeatAudioFrame) => void
  readonly finish: () => void
  readonly fail: (err: Error) => void
}

function createControllableHostBackend(): {
  readonly opened: ControllableHostStream[]
  readonly backend: TtsBackend
} {
  const opened: ControllableHostStream[] = []
  const backend = createHostStreamTtsBackend((req, signal): HostBeatPcmStream => {
    const pending: CourseBeatAudioFrame[] = []
    let closed = false
    let error: Error | null = null
    let waiter: PromiseWithResolvers<undefined> | null = null
    const wake = () => {
      if (waiter !== null) {
        const w = waiter
        waiter = null
        w.resolve(undefined)
      }
    }
    const record: ControllableHostStream = {
      beatId: req.beatId,
      signal,
      disposed: false,
      push(frame) {
        pending.push(frame)
        wake()
      },
      finish() {
        closed = true
        wake()
      },
      fail(err) {
        error = err
        wake()
      },
    }
    opened.push(record)
    return {
      dispose() {
        record.disposed = true
        closed = true
        wake()
      },
      [Symbol.asyncIterator]() {
        return {
          async next() {
            while (pending.length === 0 && !closed && error === null && !signal.aborted) {
              waiter ??= Promise.withResolvers<undefined>()
              await waiter.promise
            }
            const nextFrame = pending.shift()
            if (nextFrame !== undefined) return { value: nextFrame, done: false }
            if (error !== null) throw error
            return { value: undefined, done: true }
          },
        }
      },
    }
  })
  return { opened, backend }
}

function createInstantPlayer(): {
  readonly player: TtsPlaybackEngine
  readonly consumedChunkCounts: number[]
} {
  const consumedChunkCounts: number[] = []
  const player: TtsPlaybackEngine = {
    play(audio, signal): TtsPlaybackHandle {
      if (audio.kind !== 'pcm-stream') {
        return { finished: Promise.resolve(), pause: () => {}, resume: () => {}, cancel: () => {} }
      }
      const iter = audio.chunks[Symbol.asyncIterator]()
      let stopped = false
      const finished = (async () => {
        let count = 0
        try {
          while (!stopped && !signal.aborted) {
            const step = await iter.next()
            if (step.done) break
            count += 1
          }
          if (!stopped && !signal.aborted) {
            consumedChunkCounts.push(count)
          }
        } catch (err) {
          if (!stopped && !signal.aborted) throw err
        }
      })()
      const stop = () => {
        if (stopped) return
        stopped = true
        void iter.return?.().catch((_returnErr: unknown) => {
          // Ignore teardown rejection in test playback handle.
        })
      }
      signal.addEventListener('abort', stop, { once: true })
      return {
        finished,
        pause: () => {},
        resume: () => {},
        cancel: stop,
      }
    },
  }
  return { player, consumedChunkCounts }
}

function makeCanvasModule(moduleId: string, beatId: string, revision: number): StageModule {
  return {
    kind: 'canvas',
    moduleId,
    beatId,
    title: `${moduleId} r${revision}`,
    revision,
    markdown: `Content ${moduleId} r${revision}`,
    blocks: [],
    highlightedBlockId: null,
  }
}

describe('Byte-budgeted TTS LRU cache and preferences', () => {
  it('evicts oldest entries by byte budget, promotes hits, skips beats exceeding half budget, and skips mock queues', async () => {
    const requested: string[] = []
    const sizes: Record<string, number> = {
      'b-0': 400,
      'b-1': 400,
      'b-2': 400,
      'b-huge': 600, // exceeds half of 1000-byte budget
    }
    const primary: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize(req: TtsSynthesizeRequest): Promise<TtsPreparedAudio> {
        requested.push(req.beatId)
        return Promise.resolve({
          kind: 'pcm-s16le',
          sampleRate: 24_000,
          pcmBytes: makePcmBytes(sizes[req.beatId] ?? 400),
          durationMs: 10,
          backend: 'host-text-to-speech',
        })
      },
    }
    const { player } = createInstantPlayer()

    const queue = new TtsQueue({
      primaryBackend: primary,
      player,
      maxCacheBytes: 1000,
    })
    queue.setBeats([
      { beatId: 'b-0', spokenScript: 'Zero beat.', pauseAfterMs: 0 },
      { beatId: 'b-1', spokenScript: 'First beat.', pauseAfterMs: 0 },
      { beatId: 'b-2', spokenScript: 'Second beat.', pauseAfterMs: 0 },
      { beatId: 'b-huge', spokenScript: 'Oversize beat.', pauseAfterMs: 0 },
    ])

    // Play b-0 (400B) -> prefetches b-1 (400B) -> total 800B <= 1000B.
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })

    // b-2 (400B) evicted b-0 so cache held {b-1, b-2} = 800B; b-huge (600B > 500B) was skipped without evicting b-1/b-2!
    expect(queue.getCacheStats()).toEqual({ entries: 2, byteLength: 800, maxBytes: 1000 })

    // Replay b-1 (cache hit -> promotes b-1 to MRU; b-2 is now LRU) and b-2 (cache hit) without re-synthesis.
    requested.length = 0
    queue.setBeats([
      { beatId: 'b-1', spokenScript: 'First beat.', pauseAfterMs: 0 },
    ])
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    expect(requested).toEqual([])

    // Now cache order is [b-2 (oldest), b-1 (newest)]. Playing b-0 (400B) evicts b-2, keeping b-1 + b-0 = 800B.
    queue.setBeats([
      { beatId: 'b-0', spokenScript: 'Zero beat.', pauseAfterMs: 0 },
    ])
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    expect(requested).toEqual(['b-0'])
    expect(queue.getCacheStats()).toEqual({ entries: 2, byteLength: 800, maxBytes: 1000 })

    // Verify b-1 is still cached while b-2 was evicted.
    requested.length = 0
    queue.setBeats([{ beatId: 'b-1', spokenScript: 'First beat.', pauseAfterMs: 0 }])
    queue.playFrom(0)
    await vi.waitFor(() => { expect(queue.getSnapshot().status).toBe('idle') })
    expect(requested).toEqual([])

    // Shrinking maxCacheBytes dynamically evicts entries exceeding half the new budget.
    queue.setMaxCacheBytes(600)
    expect(queue.getCacheStats()).toEqual({ entries: 0, byteLength: 0, maxBytes: 600 })
    queue.dispose()

    // Mock queue (`cacheEnabled: false`) never stores entries and always invokes synthesis.
    requested.length = 0
    const mockQueue = new TtsQueue({
      primaryBackend: primary,
      player,
      cacheEnabled: false,
    })
    mockQueue.setBeats([{ beatId: 'b-0', spokenScript: 'Zero beat.', pauseAfterMs: 0 }])
    mockQueue.playFrom(0)
    await vi.waitFor(() => { expect(mockQueue.getSnapshot().status).toBe('idle') })
    mockQueue.playFrom(0)
    await vi.waitFor(() => { expect(mockQueue.getSnapshot().status).toBe('idle') })
    expect(requested).toEqual(['b-0', 'b-0'])
    expect(mockQueue.getCacheStats()).toEqual({ entries: 0, byteLength: 0, maxBytes: 0 })
    mockQueue.dispose()
  })

  it('validates and persists optional maxCacheBytes in CourseAudioPreferencesStore', () => {
    expect(resolveTtsCacheMaxBytes(undefined)).toBe(DEFAULT_TTS_CACHE_MAX_BYTES)
    expect(resolveTtsCacheMaxBytes(-10)).toBe(DEFAULT_TTS_CACHE_MAX_BYTES)
    expect(resolveTtsCacheMaxBytes(Number.NaN)).toBe(DEFAULT_TTS_CACHE_MAX_BYTES)
    expect(resolveTtsCacheMaxBytes(0)).toBe(0)
    expect(resolveTtsCacheMaxBytes(16 * 1024 * 1024 + 0.9)).toBe(16 * 1024 * 1024)

    const store = new CourseAudioPreferencesStore({ maxCacheBytes: 8 * 1024 * 1024 }, false)
    expect(store.getSnapshot().maxCacheBytes).toBe(8 * 1024 * 1024)
    store.update({ maxCacheBytes: 4 * 1024 * 1024 })
    expect(store.getSnapshot().maxCacheBytes).toBe(4 * 1024 * 1024)
    store.reset()
    expect(store.getSnapshot().maxCacheBytes).toBeUndefined()
  })
})

describe('Unconsumed PCM stream disposal in TtsQueue and CourseAudioOutput', () => {
  it('aborts and disposes prepared streams dropped on stale generation or paused stop in runLoop', async () => {
    // Case A: Prepared stream arrives after queue was paused, then queue stops while paused.
    const { opened, backend } = createControllableHostBackend()
    const { player } = createInstantPlayer()
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: true,
    })
    queue.setBeats([
      { beatId: 'b-0', spokenScript: 'Zero beat.', pauseAfterMs: 0 },
    ])

    queue.playFrom(0)
    await flushMicrotasks()
    expect(opened).toHaveLength(1)

    // Pause before frame 0 arrives -> frame 0 resolves synthesize() -> runLoop waits in waitWhilePaused.
    queue.pause()
    opened[0]!.push(makePcmFrame(100))
    await flushMicrotasks()
    expect(opened[0]!.disposed).toBe(false)

    // Stopping while paused drops prepared audio -> must abort & dispose upstream stream immediately.
    queue.stop()
    await flushMicrotasks()
    expect(opened[0]!.signal.aborted).toBe(true)
    expect(opened[0]!.disposed).toBe(true)
    queue.dispose()

    // Case B: Custom backend that ignores signal during synthesize resolves after jumpTo makes gen stale.
    const synthGate = Promise.withResolvers<DisposableTtsPreparedAudio>()
    let disposedCount = 0
    const slowBackend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize(req) {
        if (req.beatId === 'slow-0') return synthGate.promise
        return Promise.resolve({ kind: 'silent', durationMs: 0, backend: 'host-text-to-speech' })
      },
    }
    const q2 = new TtsQueue({ primaryBackend: slowBackend, player, cacheEnabled: false })
    q2.setBeats([
      { beatId: 'slow-0', spokenScript: 'Slow beat.', pauseAfterMs: 0 },
      { beatId: 'fast-1', spokenScript: 'Fast beat.', pauseAfterMs: 0 },
    ])
    q2.playFrom(0)
    await flushMicrotasks()
    q2.jumpTo(1)
    await flushMicrotasks()
    synthGate.resolve({
      kind: 'pcm-stream',
      sampleRate: 24_000,
      estimatedDurationMs: 1000,
      backend: 'host-text-to-speech',
      chunks: {
        [Symbol.asyncIterator]() {
          return {
            next: () => Promise.resolve({ value: undefined, done: true }),
            return: () => Promise.resolve({ value: undefined, done: true }),
          }
        },
      },
      dispose() {
        disposedCount += 1
      },
    })
    await flushMicrotasks()
    expect(disposedCount).toBeGreaterThanOrEqual(1)
    q2.dispose()
  })

  it('closes the unread PCM chunk iterator immediately when CourseAudioOutput enters silent-fallback', async () => {
    const fake = createFakeAudioContext('suspended')
    fake.allowAutoResume = false
    const output = new CourseAudioOutput({ createContext: () => fake.ctx })

    const { opened, backend } = createControllableHostBackend()
    const ac = new AbortController()
    const synthPromise = backend.synthesize({ beatId: 'b-autoplay', text: 'Autoplay blocked.', speechRate: 1 }, ac.signal)
    await flushMicrotasks()
    opened[0]!.push(makePcmFrame(200))
    const prepared = await synthPromise
    expect(prepared.kind).toBe('pcm-stream')
    if (prepared.kind !== 'pcm-stream') return

    const handle = output.playPcmStream(prepared.chunks, 20, new AbortController().signal)
    await flushMicrotasks()
    expect(output.getSnapshot().autoplayState).toBe('blocked')
    expect(opened[0]!.disposed).toBe(false)

    // Choosing silent-fallback closes the unread iterator immediately (stopping upstream pump).
    output.chooseSilentFallback()
    await flushMicrotasks()
    expect(opened[0]!.disposed).toBe(true)
    await handle.finished

    // Subsequent streams while already in silent-fallback also close immediately.
    let secondReturned = false
    const secondChunks: AsyncIterable<PcmAudioChunk> = {
      [Symbol.asyncIterator]() {
        return {
          next: () => Promise.resolve({ value: undefined, done: true }),
          return() {
            secondReturned = true
            return Promise.resolve({ value: undefined, done: true })
          },
        }
      },
    }
    const handle2 = output.playPcmStream(secondChunks, 5, new AbortController().signal)
    expect(secondReturned).toBe(true)
    handle2.cancel()
    await handle2.finished
    output.dispose()
  })
})

describe('AbortError vs clean EOF, duration guard, and bounded background cache drain', () => {
  it('throws AbortError from host stream next() on signal abort and never caches truncated or aborted streams', async () => {
    // 1. Direct backend test: aborting mid-stream throws AbortError instead of returning { done: true }.
    const { opened, backend } = createControllableHostBackend()
    const ac = new AbortController()
    const synthPromise = backend.synthesize({ beatId: 'b-abort', text: 'Testing stream abort.', speechRate: 1 }, ac.signal)
    await flushMicrotasks()
    opened[0]!.push(makePcmFrame(400))
    const prepared = await synthPromise
    expect(prepared.kind).toBe('pcm-stream')
    if (prepared.kind !== 'pcm-stream') return

    const iter = prepared.chunks[Symbol.asyncIterator]()
    const first = await iter.next()
    expect(first.done).toBe(false)

    const nextPending = iter.next()
    ac.abort()
    await expect(nextPending).rejects.toMatchObject({ name: 'AbortError' })
    expect(opened[0]!.disposed).toBe(true)

    // 2. Duration guard: a clean EOF stream shorter than 50% of estimatedDurationMs is NOT cached.
    let shortCalls = 0
    const shortBackend: TtsBackend = {
      kind: 'host-text-to-speech',
      isAvailable: () => true,
      synthesize(): Promise<TtsPreparedAudio> {
        shortCalls += 1
        // 50ms of PCM vs 2000ms estimated (< 50%)
        const chunk: PcmAudioChunk = { pcmBytes: makePcmBytes(2400), sampleRate: 24_000 }
        let yielded = false
        return Promise.resolve({
          kind: 'pcm-stream',
          sampleRate: 24_000,
          estimatedDurationMs: 2000,
          speechRate: 1,
          backend: 'host-text-to-speech',
          chunks: {
            [Symbol.asyncIterator]() {
              return {
                next() {
                  if (yielded) return Promise.resolve({ value: undefined, done: true })
                  yielded = true
                  return Promise.resolve({ value: chunk, done: false })
                },
              }
            },
          },
        })
      },
    }
    const { player } = createInstantPlayer()
    const qShort = new TtsQueue({ primaryBackend: shortBackend, player })
    qShort.setBeats([{ beatId: 'short-0', spokenScript: 'Short truncated beat.', pauseAfterMs: 0 }])
    qShort.playFrom(0)
    await vi.waitFor(() => { expect(qShort.getSnapshot().status).toBe('idle') })
    qShort.playFrom(0)
    await vi.waitFor(() => { expect(qShort.getSnapshot().status).toBe('idle') })
    expect(shortCalls).toBe(2)
    expect(qShort.getCacheStats().entries).toBe(0)
    qShort.dispose()
  })

  it('background-drains an interrupted beat into cache so resuming/replaying avoids redundant re-synthesis', async () => {
    const { opened, backend } = createControllableHostBackend()
    const { player, consumedChunkCounts } = createInstantPlayer()

    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: true,
      maxCacheBytes: 1024 * 1024,
    })
    queue.setBeats([
      { beatId: 'b-0', spokenScript: '第一拍。', pauseAfterMs: 0 },
      { beatId: 'b-1', spokenScript: '第二拍。', pauseAfterMs: 0 },
    ])

    // Start beat 0; frame 0 arrives (500ms) so playback begins, while frame 1 is still streaming.
    queue.playFrom(0)
    await flushMicrotasks()
    expect(opened.map(s => s.beatId)).toEqual(['b-0', 'b-1'])

    opened[0]!.push(makePcmFrame(500))
    await flushMicrotasks()

    // Learner jumps to beat 1 (e.g. prev/next beat or raise-hand restart) mid-stream.
    // Consumer returns early, but beat 0 prefetch was NOT aborted -> background drain continues.
    queue.jumpTo(1)
    await flushMicrotasks()
    expect(opened[0]!.disposed).toBe(false)

    // Remaining chunk arrives on beat 0 stream (total 1000ms >= 0.5 * ~1164ms) and stream reaches clean EOF.
    opened[0]!.push(makePcmFrame(500))
    opened[0]!.finish()
    await flushMicrotasks(20)

    expect(queue.getCacheStats().entries).toBe(1)

    // Jump back to beat 0 -> MUST hit cache with ZERO new synthesis requests for b-0!
    queue.jumpTo(0)
    await flushMicrotasks(20)
    expect(opened.filter(s => s.beatId === 'b-0')).toHaveLength(1)
    expect(consumedChunkCounts[0]).toBe(2)

    queue.dispose()
  })

  it('reuses an in-flight background drain without firing a duplicate TTS request when jumping back immediately', async () => {
    const { opened, backend } = createControllableHostBackend()
    const { player, consumedChunkCounts } = createInstantPlayer()

    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      voiceEnabled: true,
      maxCacheBytes: 1024 * 1024,
    })
    queue.setBeats([
      { beatId: 'b-0', spokenScript: '第一拍。', pauseAfterMs: 0 },
      { beatId: 'b-1', spokenScript: '第二拍。', pauseAfterMs: 0 },
    ])

    queue.playFrom(0)
    await flushMicrotasks()
    opened[0]!.push(makePcmFrame(500))
    await flushMicrotasks()

    // Jump away to beat 1 while beat 0 is STILL streaming (background drain now active).
    queue.jumpTo(1)
    await flushMicrotasks()
    expect(opened.filter(s => s.beatId === 'b-0')).toHaveLength(1)

    // Immediately jump back to beat 0 BEFORE beat 0 finishes draining!
    queue.jumpTo(0)
    await flushMicrotasks()
    // Should wait on the active background drain rather than opening a second b-0 stream.
    expect(opened.filter(s => s.beatId === 'b-0')).toHaveLength(1)

    // Complete beat 0 stream -> background drain populates cache -> pending replay consumes all 2 cached chunks!
    opened[0]!.push(makePcmFrame(500))
    opened[0]!.finish()
    await flushMicrotasks(25)

    expect(opened.filter(s => s.beatId === 'b-0')).toHaveLength(1)
    expect(consumedChunkCounts[0]).toBe(2)

    queue.dispose()
  })

  it('aborts background drain immediately on byte-cap overflow, drain timeout, or queue stop/dispose', async () => {
    vi.useFakeTimers()
    const { opened, backend } = createControllableHostBackend()
    const { player } = createInstantPlayer()

    // Sub-case A: timeout expires before EOF -> closes upstream and skips caching.
    const queue = new TtsQueue({
      primaryBackend: backend,
      player,
      maxCacheBytes: 1024 * 1024,
      backgroundDrainTimeoutMs: 500,
    })
    queue.setBeats([
      { beatId: 'b-slow', spokenScript: '第一拍。', pauseAfterMs: 0 },
      { beatId: 'b-next', spokenScript: '第二拍。', pauseAfterMs: 0 },
    ])
    queue.playFrom(0)
    await flushMicrotasks()
    opened[0]!.push(makePcmFrame(500))
    await flushMicrotasks()

    queue.jumpTo(1)
    await flushMicrotasks()
    expect(opened[0]!.disposed).toBe(false)

    vi.advanceTimersByTime(500)
    await flushMicrotasks()
    expect(opened[0]!.disposed).toBe(true)
    expect(queue.getCacheStats().entries).toBe(0)
    queue.dispose()

    // Sub-case B: oversize chunk during background drain exceeds half budget -> closes upstream immediately.
    const { opened: openedCap, backend: backendCap } = createControllableHostBackend()
    const qCap = new TtsQueue({
      primaryBackend: backendCap,
      player,
      maxCacheBytes: 20_000, // half budget = 10_000 bytes
      backgroundDrainTimeoutMs: 5000,
    })
    qCap.setBeats([
      { beatId: 'b-cap-0', spokenScript: '第一拍。', pauseAfterMs: 0 },
      { beatId: 'b-cap-1', spokenScript: '第二拍。', pauseAfterMs: 0 },
    ])
    qCap.playFrom(0)
    await flushMicrotasks()
    // 100ms at 24kHz = 4800 bytes (< 10_000 half budget)
    openedCap[0]!.push(makePcmFrame(100))
    await flushMicrotasks()

    qCap.jumpTo(1)
    await flushMicrotasks()
    expect(openedCap[0]!.disposed).toBe(false)

    // Pushing 200ms (9600 bytes) brings total to 14_400 > 10_000 -> stops draining and disposes upstream!
    openedCap[0]!.push(makePcmFrame(200))
    await flushMicrotasks()
    expect(openedCap[0]!.disposed).toBe(true)
    expect(qCap.getCacheStats().entries).toBe(0)
    qCap.dispose()
  })
})

describe('LiveBeatBufferController unspoken visual hold, qa-pending recovery, and cache hygiene', () => {
  function buildTwoBeatDynamicStates(): {
    readonly beat1: CourseState
    readonly beat1WithBeat2StageAhead: CourseState
    readonly beat2: CourseState
  } {
    let s = createInitialCourseState()
    s = transitionCourseState(s, {
      type: 'START_INSTANT_TEACHING',
      topic: 'Fourier',
      title: 'Fourier Analysis',
      plannedBeatsCount: 2,
    }).state
    s = transitionCourseState(s, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b1',
        moduleId: 'series',
        kind: 'canvas',
        title: 'Fourier Series',
        layout: 'focus',
        markdown: 'Beat 1',
        blocks: [],
      },
    }).state
    s = transitionCourseState(s, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: 'First beat explains the series.',
      syncTarget: { pane: 'math', moduleId: 'series' },
      pauseAfterMs: 0,
    }).state
    const beat1 = s

    // Next beat's stage_present arrives before speak_beat(b2) -> unspokenVisualCount === 1
    const beat1WithBeat2StageAhead = transitionCourseState(s, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b2',
        moduleId: 'spectrum',
        kind: 'canvas',
        title: 'Frequency Spectrum',
        layout: 'focus',
        keepExisting: false,
        markdown: 'Beat 2',
        blocks: [],
      },
    }).state

    const beat2 = transitionCourseState(beat1WithBeat2StageAhead, {
      type: 'SPEAK_BEAT',
      beatId: 'b2',
      spokenScript: 'Second beat reveals the spectrum.',
      syncTarget: { pane: 'math', moduleId: 'spectrum' },
      pauseAfterMs: 0,
    }).state

    return { beat1, beat1WithBeat2StageAhead, beat2 }
  }

  it('holds stage across tail-idle when unspokenVisualCount > 0 and releases on next beat or timeout', () => {
    vi.useFakeTimers()
    const { beat1, beat1WithBeat2StageAhead, beat2 } = buildTwoBeatDynamicStates()
    const queue = new TtsQueue({
      primaryBackend: createSilentTimerBackend(),
      player: {
        play: () => ({ finished: new Promise(() => {}), pause: () => {}, resume: () => {}, cancel: () => {} }),
      },
      voiceEnabled: false,
    })
    const ctrl = new LiveBeatBufferController(queue, {
      skipHistoricalOnAttach: false,
      unspokenVisualHoldTimeoutMs: 1500,
    })

    // Beat 1 plays while beat 2's stage_present arrives ahead of speak_beat(b2).
    ctrl.ingestProjection(beat1)
    ctrl.ingestProjection(beat1WithBeat2StageAhead)
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['series'])

    // Beat 1 audio completes (atTailIdle = true): stage MUST stay held on 'series' during the ~0.5s gap!
    ctrl.handleQueueComplete()
    expect(ctrl.getSnapshot().state.atTailIdle).toBe(true)
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['series'])

    // 500ms later (before 1500ms timeout): still held until speak_beat(b2) arrives.
    vi.advanceTimersByTime(500)
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['series'])

    // Beat 2 frame arrives -> stage and caption switch together to 'spectrum'!
    ctrl.ingestProjection(beat2)
    expect(ctrl.getSnapshot().displayIndex).toBe(1)
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['spectrum'])

    // Pure-visual update case: stage_present with no following speak_beat releases after 1500ms timeout.
    const pureVisual = transitionCourseState(beat2, {
      type: 'STAGE_MUTATION',
      tool: 'stage_present',
      payload: {
        beatId: 'b3',
        moduleId: 'summary-board',
        kind: 'canvas',
        title: 'Summary Board',
        layout: 'focus',
        keepExisting: false,
        markdown: 'Pure visual',
        blocks: [],
      },
    }).state
    ctrl.ingestProjection(pureVisual)
    ctrl.handleQueueComplete()
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['spectrum'])

    vi.advanceTimersByTime(1500)
    expect(ctrl.getSnapshot().effectiveProjection?.stage?.activeModuleIds).toEqual(['summary-board'])

    ctrl.dispose()
    queue.dispose()
  })

  it('recovers automatically from qa-pending after timeout when Host never commits PAUSED_QA, and cancels timer on PAUSED_QA', async () => {
    vi.useFakeTimers()
    const { beat1 } = buildTwoBeatDynamicStates()
    const queue = new TtsQueue({
      primaryBackend: createSilentTimerBackend(),
      player: {
        play: () => ({ finished: new Promise(() => {}), pause: () => {}, resume: () => {}, cancel: () => {} }),
      },
      voiceEnabled: false,
    })
    const ctrl = new LiveBeatBufferController(queue, {
      skipHistoricalOnAttach: false,
      qaPendingTimeoutMs: 2000,
    })

    ctrl.ingestProjection(beat1)
    await flushMicrotasks()
    expect(queue.getSnapshot().status).toBe('playing')

    // Raise hand enters qa-pending and pauses the queue.
    ctrl.pauseForQa()
    expect(ctrl.getSnapshot().paused).toBe(true)
    expect(ctrl.getSnapshot().pauseReason).toBe('qa-pending')
    expect(queue.getSnapshot().status).toBe('paused')

    // Host RPC hangs and never commits PAUSED_QA -> bounded timeout recovers playback automatically!
    vi.advanceTimersByTime(2000)
    expect(ctrl.getSnapshot().paused).toBe(false)
    expect(ctrl.getSnapshot().pauseReason).toBeNull()
    expect(queue.getSnapshot().status).toBe('playing')

    // If Host DOES commit PAUSED_QA before timeout, playback stays paused in 'qa' past timeout.
    ctrl.pauseForQa()
    expect(ctrl.getSnapshot().pauseReason).toBe('qa-pending')
    ctrl.ingestProjection({ ...beat1, phase: 'PAUSED_QA' })
    expect(ctrl.getSnapshot().pauseReason).toBe('qa')
    vi.advanceTimersByTime(5000)
    expect(ctrl.getSnapshot().paused).toBe(true)
    expect(ctrl.getSnapshot().pauseReason).toBe('qa')

    ctrl.dispose()
    queue.dispose()
  })

  it('prunes unreferenced stageModuleCache revisions, clears all caches on dispose(), and preserves pause invariant', () => {
    // G.4 / G.8 pause state invariant check across transitions.
    const s0 = createLiveBeatBufferState()
    expect(s0.paused).toBe(false)
    expect(s0.pauseReason).toBeNull()
    expect(isLiveBeatBufferPaused(s0)).toBe(false)
    const sQa = pauseLiveBeatBuffer(s0, 'qa-pending')
    expect(sQa.paused).toBe(true)
    expect(sQa.pauseReason).toBe('qa-pending')
    expect(isLiveBeatBufferPaused(sQa)).toBe(true)
    const sResumed = resumeLiveBeatBuffer(sQa)
    expect(sResumed.paused).toBe(false)
    expect(sResumed.pauseReason).toBeNull()
    expect(isLiveBeatBufferPaused(sResumed)).toBe(false)

    // stageModuleCache pruning + full cache clearing in dispose().
    const queue = new TtsQueue({ voiceEnabled: false })
    const ctrl = new LiveBeatBufferController(queue, { skipHistoricalOnAttach: false })

    let s = transitionCourseState(createInitialCourseState(), {
      type: 'START_INSTANT_TEACHING',
      topic: 'Pruning',
      title: 'Pruning Test',
      plannedBeatsCount: 2,
    }).state
    s = transitionCourseState(s, {
      type: 'STAGE_MUTATION',
      tool: 'math_append_step',
      payload: { beatId: 'b1', stepId: 'm1', latex: 'x = 1' },
    }).state
    s = {
      ...s,
      stage: {
        layout: 'focus',
        activeModuleIds: ['c1'],
        moduleOrder: ['c1'],
        modules: { c1: makeCanvasModule('c1', 'b1', 1) },
      },
    }
    s = transitionCourseState(s, {
      type: 'SPEAK_BEAT',
      beatId: 'b1',
      spokenScript: 'Beat one.',
    }).state
    ctrl.ingestProjection(s)

    // Intermediate unreferenced revisions r2 and r3 before beat 2 snapshots r4.
    const sRev2: CourseState = {
      ...s,
      stage: { ...s.stage!, modules: { c1: makeCanvasModule('c1', 'b2', 2) } },
    }
    ctrl.ingestProjection(sRev2)
    const sRev3: CourseState = {
      ...s,
      stage: { ...s.stage!, modules: { c1: makeCanvasModule('c1', 'b2', 3) } },
    }
    ctrl.ingestProjection(sRev3)
    const sRev4 = transitionCourseState(
      { ...s, stage: { ...s.stage!, modules: { c1: makeCanvasModule('c1', 'b2', 4) } } },
      { type: 'SPEAK_BEAT', beatId: 'b2', spokenScript: 'Beat two.' },
    ).state
    ctrl.ingestProjection(sRev4)

    // Scrub back to Beat 1: r1 is still cached and restored cleanly.
    ctrl.seekToBeat(0)
    const beat1StageMod = ctrl.getSnapshot().effectiveProjection?.stage?.modules['c1']
    expect(beat1StageMod?.revision).toBe(1)

    // Inspect internal caches via Reflect.get to verify exact pruning and dispose() clearing.
    const stageCache = Reflect.get(ctrl, 'stageModuleCache') as Map<string, StageModule>
    const mathCache = Reflect.get(ctrl, 'mathCache') as Map<string, unknown>
    expect(stageCache.has(stageModuleSnapshotKey('c1', 1))).toBe(true)
    expect(stageCache.has(stageModuleSnapshotKey('c1', 4))).toBe(true)
    expect(stageCache.has(stageModuleSnapshotKey('c1', 2))).toBe(false)
    expect(stageCache.has(stageModuleSnapshotKey('c1', 3))).toBe(false)
    expect(mathCache.size).toBeGreaterThan(0)

    ctrl.dispose()
    expect(stageCache.size).toBe(0)
    expect(mathCache.size).toBe(0)
    queue.dispose()
  })
})
