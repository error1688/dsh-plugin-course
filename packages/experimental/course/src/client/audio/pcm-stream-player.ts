/**
 * Web Audio streaming PCM output (`CourseAudioOutput`) and browser
 * Autoplay unlock state machine.
 * Mirrors `packages/experimental/client-ui-read-aloud/src/client/player.ts`:
 * - Uses `PCM_LEAD_SECONDS = 0.03` so streamed chunks schedule seamlessly back to back;
 * - Constructs `new AudioContext()` with NO hardcoded `sampleRate` and passes the
 *   server's `sampleRate` to `context.createBuffer(1, samples, sampleRate)` so
 *   Safari/WebKit resampling works cleanly;
 * - Never deadlocks when `AudioContext.state === 'suspended'`: enters `'blocked'`
 *   state so UI renders an unlock banner, resuming immediately on `unlock()` or
 *   handing off to silent estimated-duration timing on `chooseSilentFallback()`.
 * @module @deepseek-ai/dsh-course/client/audio/pcm-stream-player
 */

import { CourseError } from '../../errors.ts'
import { clampSpeechRate, type PcmAudioChunk } from '../../tts-types.ts'
import type { TtsPlaybackHandle } from './tts-backends.ts'
import { createPausableTimerHandle } from './tts-backends.ts'
import { StreamingWsolaTimeScaler } from './wsola.ts'

/** Seconds between queuing a chunk and its earliest start so leading samples are not clipped. */
export const PCM_LEAD_SECONDS = 0.03

/** Divisor mapping signed 16-bit integer PCM samples to Web Audio's `[-1, 1]` float range. */
export const PCM_INT16_RANGE = 32_768

/** Observable Autoplay unlock gate state. */
export type AutoplayGateState = 'ready' | 'blocked' | 'silent-fallback'

/** Minimal AudioBuffer surface consumed by {@link CourseAudioOutput}. */
export interface AudioBufferLike {
  readonly duration: number
  getChannelData(channel: number): Float32Array
}

/** Minimal AudioBufferSourceNode surface consumed by {@link CourseAudioOutput}. */
export interface AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null
  readonly playbackRate?: { value: number }
  connect(destination: unknown): unknown
  start(when?: number): void
  stop(when?: number): void
  addEventListener(type: 'ended', listener: () => void, options?: { readonly once?: boolean }): void
}

/** Minimal Web Audio `AudioContext` surface enabling deterministic unit testing. */
export interface AudioContextLike {
  readonly state: AudioContextState
  readonly currentTime: number
  readonly destination: unknown
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike
  createBufferSource(): AudioBufferSourceNodeLike
  resume(): Promise<void>
  suspend(): Promise<void>
  close(): Promise<void>
}

/** Options for {@link CourseAudioOutput}. */
export interface CourseAudioOutputOptions {
  /** Factory creating the underlying `AudioContext` without hardcoded sampleRate. */
  readonly createContext?: (() => AudioContextLike | null) | undefined
}

/** Immutable snapshot exposed by {@link CourseAudioOutput.getSnapshot}. */
export interface CourseAudioOutputSnapshot {
  readonly contextState: AudioContextState | 'uninitialized' | 'unsupported'
  readonly autoplayState: AutoplayGateState
  readonly activeSources: number
}

type AutoplayWaitOutcome = 'unlocked' | 'silent-fallback' | 'aborted'

/**
 * Decode a base64-encoded PCM wire frame into a `Uint8Array` (browser-safe,
 * zero Node-only runtime imports).
 * @param base64 - base64 PCM bytes from `CourseBeatAudioFrame.pcm`.
 * @returns decoded raw PCM bytes.
 */
export function decodeBase64Pcm(base64: string): Uint8Array {
  if (base64.length === 0) return new Uint8Array(0)
  const binary = globalThis.atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function defaultCreateAudioContext(): AudioContextLike | null {
  if (typeof globalThis.window === 'undefined') return null
  const Ctor = globalThis.window.AudioContext
  if (typeof Ctor !== 'function') return null
  // Intentionally pass no `{ sampleRate }` option; each AudioBuffer declares server sampleRate.
  return new Ctor()
}

/**
 * Shared singleton Web Audio streaming PCM output with seamless `LEAD_SECONDS`
 * chunk scheduling and a non-deadlocking browser Autoplay unlock state machine.
 */
export class CourseAudioOutput {
  private readonly createContext: () => AudioContextLike | null
  private context: AudioContextLike | null = null
  private unsupported = false
  private autoplayState: AutoplayGateState = 'ready'
  private readonly activeSources = new Set<AudioBufferSourceNodeLike>()
  private readonly gateWaiters = new Set<(outcome: AutoplayWaitOutcome) => void>()
  private readonly listeners = new Set<() => void>()
  private snapshotCache: CourseAudioOutputSnapshot | null = null
  private disposed = false

  /** @param options - optional custom `AudioContext` factory for testing. */
  constructor(options: CourseAudioOutputOptions = {}) {
    this.createContext = options.createContext ?? defaultCreateAudioContext
  }

  /**
   * Subscribe to Autoplay and context-state snapshots.
   * @param listener - callback invoked when the snapshot changes.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private resolveContextState(): AudioContextState | 'uninitialized' | 'unsupported' {
    if (this.unsupported) return 'unsupported'
    if (this.context === null) return 'uninitialized'
    return this.context.state
  }

  /**
   * Read the current immutable snapshot (safe for React `useSyncExternalStore`).
   * @returns current audio output state snapshot.
   */
  getSnapshot(): CourseAudioOutputSnapshot {
    if (this.snapshotCache === null) {
      this.snapshotCache = {
        contextState: this.resolveContextState(),
        autoplayState: this.autoplayState,
        activeSources: this.activeSources.size,
      }
    }
    return this.snapshotCache
  }

  /**
   * Synchronously initiate `AudioContext` creation and `resume()` inside a user
   * gesture handler (`/course`, start course, enable voice, back to class, or
   * clicking the Autoplay unlock banner). Unblocks any pending suspended beat.
   * @returns `true` if the `AudioContext` is running after the unlock attempt.
   */
  unlock(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    const ctx = this.ensureContext()
    if (ctx === null) return Promise.resolve(false)
    if (ctx.state === 'running') {
      this.markUnlocked()
      return Promise.resolve(true)
    }
    let resumePromise: Promise<void>
    try {
      resumePromise = ctx.resume()
    } catch (_resumeError) {
      // Synchronous resume rejection leaves the context suspended; report blocked cleanly.
      return Promise.resolve(false)
    }
    return resumePromise.then(
      () => {
        if (this.disposed) return false
        if (ctx.state === 'running') {
          this.markUnlocked()
          return true
        }
        this.emit()
        return false
      },
      () => {
        if (!this.disposed) this.emit()
        return false
      },
    )
  }

  /**
   * User opted out of audio while Autoplay is blocked: immediately release any
   * waiting beat into silent word-count caption cadence so the queue never stalls.
   */
  chooseSilentFallback(): void {
    if (this.disposed) return
    this.autoplayState = 'silent-fallback'
    this.resolveGateWaiters('silent-fallback')
    this.emit()
  }

  /**
   * Play a pre-buffered 16-bit mono PCM buffer through the shared `AudioContext`.
   * @param pcmBytes - raw `pcm-s16le` bytes.
   * @param sampleRate - server-declared sample rate in Hz.
   * @param durationMs - estimated fallback duration in milliseconds.
   * @param signal - cancellation signal.
   * @param speechRate - playback speed multiplier applied during output (defaults to `1`).
   * @returns pausable, cancellable {@link TtsPlaybackHandle}.
   */
  playPcmBuffer(
    pcmBytes: Uint8Array,
    sampleRate: number,
    durationMs: number,
    signal: AbortSignal,
    speechRate = 1,
  ): TtsPlaybackHandle {
    let yielded = false
    const singleChunk: AsyncIterable<PcmAudioChunk> = {
      [Symbol.asyncIterator]() {
        return {
          next() {
            if (yielded) return Promise.resolve({ value: undefined, done: true })
            yielded = true
            return Promise.resolve({ value: { pcmBytes, sampleRate }, done: false })
          },
        }
      },
    }
    return this.playPcmStream(singleChunk, durationMs, signal, speechRate)
  }

  /**
   * Stream and schedule 16-bit mono PCM chunks seamlessly back-to-back using
   * `PCM_LEAD_SECONDS`. Handles `AudioContext.state === 'suspended'` without
   * deadlocking the queue, and stops all scheduled sources immediately on abort.
   * @param chunks - async iterable of decoded PCM chunks in playback order.
   * @param estimatedDurationMs - fallback duration if Web Audio is unsupported or user picks silent captions.
   * @param signal - cancellation signal.
   * @param speechRate - relative Web Audio playback rate multiplier clamped to `[0.7, 1.5]`.
   * @returns pausable, cancellable {@link TtsPlaybackHandle}.
   */
  playPcmStream(
    chunks: AsyncIterable<PcmAudioChunk>,
    estimatedDurationMs: number,
    signal: AbortSignal,
    speechRate = 1,
  ): TtsPlaybackHandle {
    const closeUnreadChunks = (): void => {
      let iterator: AsyncIterator<PcmAudioChunk>
      try {
        iterator = chunks[Symbol.asyncIterator]()
      } catch (_iterErr) {
        // Ignore iterator creation failure when closing an already-terminated chunk source.
        return
      }
      if (typeof iterator.return === 'function') {
        void iterator.return().catch((_closeErr: unknown) => {
          // Ignore teardown rejection when closing an unconsumed PCM chunk iterator.
        })
      }
    }

    const ctx = this.ensureContext()
    if (ctx === null || this.autoplayState === 'silent-fallback') {
      closeUnreadChunks()
      return createPausableTimerHandle(estimatedDurationMs, signal)
    }

    const effectiveRate = clampSpeechRate(speechRate)
    const useWsola = Math.abs(effectiveRate - 1) > 1e-3
    const deferred = Promise.withResolvers<void>()
    const ownSources = new Set<AudioBufferSourceNodeLike>()
    let fallbackHandle: TtsPlaybackHandle | null = null
    let activeIterator: AsyncIterator<PcmAudioChunk> | null = null
    let iteratorCreated = false
    let wsolaScaler: StreamingWsolaTimeScaler | null = null
    let lastSampleRate = 24_000
    let settled = false
    let paused = false
    let suspendedByPause = false
    let streamDone = false
    let nextEnd = 0
    let resumeGate: PromiseWithResolvers<void> | null = null

    const closeActiveIterator = (): void => {
      if (activeIterator !== null) {
        const iter = activeIterator
        activeIterator = null
        void iter.return?.().catch((_returnErr: unknown) => {
          // Ignore teardown rejection when closing an active PCM chunk iterator.
        })
        return
      }
      if (!iteratorCreated) {
        iteratorCreated = true
        closeUnreadChunks()
      }
    }

    const releasePauseGate = (): void => {
      if (resumeGate !== null) {
        const g = resumeGate
        resumeGate = null
        g.resolve()
      }
    }

    const cleanupSources = (): void => {
      for (const source of ownSources) {
        try {
          source.stop()
        } catch (_alreadyStopped) {
          // AudioBufferSourceNode.stop() throws if the source already ended.
        }
        this.activeSources.delete(source)
      }
      ownSources.clear()
      this.emit()
    }

    const restorePausedContext = (): void => {
      if (!suspendedByPause) return
      suspendedByPause = false
      if (!this.disposed && this.activeSources.size === 0 && ctx.state === 'suspended') {
        void ctx.resume().then(() => {
          if (!this.disposed && ctx.state === 'running') notifyUnlocked()
        }, (_resumeErr: unknown) => {
          // Ignore resume errors when tearing down a paused playback handle.
        })
      }
    }

    const settle = (): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      releasePauseGate()
      closeActiveIterator()
      cleanupSources()
      restorePausedContext()
      fallbackHandle?.cancel()
      fallbackHandle = null
      deferred.resolve()
    }

    const fail = (error: unknown): void => {
      settled = true
      signal.removeEventListener('abort', onAbort)
      releasePauseGate()
      closeActiveIterator()
      cleanupSources()
      restorePausedContext()
      fallbackHandle?.cancel()
      fallbackHandle = null
      deferred.reject(error instanceof Error ? error : new CourseError(String(error), 'COURSE_AUDIO_ERROR'))
    }

    const checkCompleted = (): void => {
      if (!settled && streamDone && ownSources.size === 0) {
        settle()
      }
    }

    const onAbort = (): void => {
      settle()
    }

    const waitIfPaused = async (): Promise<boolean> => {
      while (paused && !settled && !signal.aborted) {
        resumeGate = Promise.withResolvers<void>()
        await resumeGate.promise
      }
      return !settled && !signal.aborted
    }

    const scheduleFloatSamples = (samples: Float32Array, sampleRate: number): void => {
      const buffer = ctx.createBuffer(1, samples.length, sampleRate)
      const channel = buffer.getChannelData(0)
      channel.set(samples)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      // WSOLA already time-scaled the PCM samples, so keep playbackRate at 1.0 to preserve pitch.
      if (source.playbackRate !== undefined) {
        source.playbackRate.value = 1
      }
      source.connect(ctx.destination)
      const start = Math.max(nextEnd, ctx.currentTime + PCM_LEAD_SECONDS)
      source.start(start)
      nextEnd = start + buffer.duration
      ownSources.add(source)
      this.activeSources.add(source)
      this.emit()
      source.addEventListener('ended', () => {
        ownSources.delete(source)
        this.activeSources.delete(source)
        this.emit()
        checkCompleted()
      }, { once: true })
    }

    const scheduleChunk = (chunk: PcmAudioChunk): void => {
      const sampleCount = chunk.pcmBytes.byteLength >> 1
      if (sampleCount <= 0 || chunk.sampleRate <= 0) return
      lastSampleRate = chunk.sampleRate
      const view = new DataView(
        chunk.pcmBytes.buffer,
        chunk.pcmBytes.byteOffset,
        sampleCount * 2,
      )
      const floatSamples = new Float32Array(sampleCount)
      for (let i = 0; i < sampleCount; i += 1) {
        floatSamples[i] = view.getInt16(i * 2, true) / PCM_INT16_RANGE
      }
      if (!useWsola) {
        scheduleFloatSamples(floatSamples, chunk.sampleRate)
        return
      }
      wsolaScaler ??= new StreamingWsolaTimeScaler(chunk.sampleRate, effectiveRate)
      const scaled = wsolaScaler.push(floatSamples)
      if (scaled.length > 0) {
        scheduleFloatSamples(scaled, chunk.sampleRate)
      }
    }

    const isStopped = (): boolean => settled || signal.aborted

    const run = async (): Promise<void> => {
      // Autoplay unlock gate: if suspended, attempt one resume; if browser blocks it,
      // surface `'blocked'` and wait for unlock, silent-fallback, or abort (never deadlocks).
      if (ctx.state === 'suspended') {
        const outcome = await this.waitForUnlockOrFallback(ctx, signal)
        if (isStopped() || outcome === 'aborted') {
          settle()
          return
        }
        if (outcome === 'silent-fallback') {
          closeActiveIterator()
          const silent = createPausableTimerHandle(estimatedDurationMs, signal)
          fallbackHandle = silent
          if (paused) silent.pause()
          await silent.finished
          settle()
          return
        }
      }

      if (!(await waitIfPaused())) return

      iteratorCreated = true
      const iterator = chunks[Symbol.asyncIterator]()
      activeIterator = iterator
      try {
        while (true) {
          if (isStopped()) return
          const step = await iterator.next()
          if (isStopped()) return
          if (step.done) break
          if (!(await waitIfPaused())) return
          scheduleChunk(step.value)
        }
      } catch (error) {
        if (isStopped()) {
          settle()
          return
        }
        fail(error)
        return
      } finally {
        if (activeIterator === iterator) activeIterator = null
      }

      if (wsolaScaler !== null && !isStopped()) {
        const trailing = wsolaScaler.flush()
        scheduleFloatSamples(trailing, lastSampleRate)
        wsolaScaler.reset()
        wsolaScaler = null
      }
      streamDone = true
      checkCompleted()
    }

    if (signal.aborted) {
      settled = true
      closeActiveIterator()
      deferred.resolve()
    } else {
      signal.addEventListener('abort', onAbort, { once: true })
      void run()
    }

    const notifyEmit = (): void => { this.emit() }
    const notifyUnlocked = (): void => { this.markUnlocked() }

    return {
      finished: deferred.promise,
      pause() {
        if (settled || paused) return
        paused = true
        if (fallbackHandle !== null) {
          fallbackHandle.pause()
          return
        }
        if (ctx.state === 'running') {
          suspendedByPause = true
          void ctx.suspend().then(notifyEmit, (_suspendErr: unknown) => {
            // Ignore suspend rejection if the AudioContext is closing or unsupported.
          })
        }
      },
      resume() {
        if (settled || !paused) return
        paused = false
        suspendedByPause = false
        if (fallbackHandle !== null) {
          fallbackHandle.resume()
          return
        }
        if (ctx.state === 'suspended') {
          void ctx.resume().then(() => {
            if (ctx.state === 'running') notifyUnlocked()
          }, (_resumeErr: unknown) => {
            // Ignore resume rejection if autoplay policy or teardown keeps the context suspended.
          })
        }
        releasePauseGate()
      },
      cancel() {
        settle()
      },
    }
  }

  /** Close the singleton `AudioContext`, stop all active sources, and release listeners. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.resolveGateWaiters('aborted')
    for (const source of this.activeSources) {
      try {
        source.stop()
      } catch (_alreadyStopped) {
        // Ignore already-ended Web Audio sources during teardown.
      }
    }
    this.activeSources.clear()
    if (this.context !== null) {
      void this.context.close().catch((_closeErr: unknown) => {
        // Ignore AudioContext close failure when already closed during disposal.
      })
      this.context = null
    }
    this.listeners.clear()
    this.snapshotCache = null
  }

  private ensureContext(): AudioContextLike | null {
    if (this.disposed || this.unsupported) return null
    if (this.context !== null) return this.context
    try {
      const created = this.createContext()
      if (created === null) {
        this.unsupported = true
        this.emit()
        return null
      }
      this.context = created
      this.emit()
      return created
    } catch (_unavailable) {
      // Browser environment without usable Web Audio falls back to silent timer cadence.
      this.unsupported = true
      this.emit()
      return null
    }
  }

  private markUnlocked(): void {
    this.autoplayState = 'ready'
    this.resolveGateWaiters('unlocked')
    this.emit()
  }

  private resolveGateWaiters(outcome: AutoplayWaitOutcome): void {
    const waiters = [...this.gateWaiters]
    this.gateWaiters.clear()
    for (const resolve of waiters) {
      resolve(outcome)
    }
  }

  private async waitForUnlockOrFallback(
    ctx: AudioContextLike,
    signal: AbortSignal,
  ): Promise<AutoplayWaitOutcome> {
    // First attempt automatic resume in case user gesture already unlocked the context.
    try {
      await ctx.resume()
    } catch (_autoplayDenied) {
      // Autoplay rejection leaves state === 'suspended'; fall through to blocked banner state.
    }
    if (signal.aborted || this.disposed) return 'aborted'
    if (ctx.state === 'running') {
      this.markUnlocked()
      return 'unlocked'
    }
    if (this.autoplayState === 'silent-fallback') {
      return 'silent-fallback'
    }

    this.autoplayState = 'blocked'
    this.emit()

    return new Promise<AutoplayWaitOutcome>((resolve) => {
      const finish = (outcome: AutoplayWaitOutcome): void => {
        signal.removeEventListener('abort', onAbort)
        this.gateWaiters.delete(finish)
        resolve(outcome)
      }
      const onAbort = (): void => {
        finish('aborted')
      }
      this.gateWaiters.add(finish)
      signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  private emit(): void {
    this.snapshotCache = null
    for (const listener of this.listeners) {
      listener()
    }
  }
}
