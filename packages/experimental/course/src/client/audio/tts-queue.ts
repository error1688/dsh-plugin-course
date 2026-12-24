/**
 * Frontend `TtsQueue` with N+1 beat audio prefetching, single-flight deduplication,
 * AbortController cancellation on jump/stop, pure spoken-script validation,
 * automatic degradation (`primary -> fallback -> silent-timer`) that never blocks
 * the visual track, and strict visual-audio beat alignment.
 * @module @deepseek-ai/dsh-course/client/audio/tts-queue
 */

import {
  checkPureSpokenScript,
  clampSpeechRate,
  estimateSpokenDurationMs,
} from '../../tts-types.ts'
import type {
  PcmAudioChunk,
  TtsBackend,
  TtsBackendKind,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from '../../tts-types.ts'
import {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
} from './tts-backends.ts'
import type { TtsPlaybackEngine, TtsPlaybackHandle } from './tts-backends.ts'

/** One beat scheduled through {@link TtsQueue}. */
export interface TtsQueueBeat {
  readonly beatId: string
  readonly spokenScript: string
  readonly speechRate?: number | undefined
  readonly pauseAfterMs?: number | undefined
  readonly voice?: string | undefined
}

/** Lifecycle status of {@link TtsQueue}. */
export type TtsQueueStatus = 'idle' | 'playing' | 'paused' | 'stopped'

/** Prefetch state of the `N+1` lookahead beat. */
export type TtsPrefetchStatus = 'idle' | 'fetching' | 'ready' | 'fallback'

/** Immutable observable snapshot exposed by {@link TtsQueue.getSnapshot}. */
export interface TtsQueueSnapshot {
  readonly status: TtsQueueStatus
  readonly voiceEnabled: boolean
  readonly currentIndex: number
  readonly prefetchedIndex: number | null
  readonly prefetchStatus: TtsPrefetchStatus
  readonly activeBackend: TtsBackendKind | null
  readonly degraded: boolean
  readonly lastWarning: string | null
}

/** Lifecycle callbacks for synchronizing visual beat progression with audio playback. */
export interface TtsQueueCallbacks {
  /** Invoked when beat `index` begins playback. */
  readonly onBeatStart?: ((index: number, beat: TtsQueueBeat) => void) | undefined
  /** Invoked only after beat `index` finishes playback (plus optional `pauseAfterMs`). */
  readonly onBeatComplete?: ((index: number, beat: TtsQueueBeat) => void) | undefined
  /** Invoked when the final beat finishes playing. */
  readonly onQueueComplete?: (() => void) | undefined
}

/** Configuration options for {@link TtsQueue}. */
export interface TtsQueueOptions {
  /** Primary TTS backend (e.g. Host `ctx.textToSpeech` RPC or Edge-TTS); optional. */
  readonly primaryBackend?: TtsBackend | undefined
  /** Fallback TTS backend (defaults to browser `speechSynthesis`). */
  readonly fallbackBackend?: TtsBackend | undefined
  /** Always-available silent timer backend (defaults to word-count estimation). */
  readonly silentBackend?: TtsBackend | undefined
  /** Audio playback engine (defaults to browser Web Audio + `speechSynthesis` + silent timer). */
  readonly player?: TtsPlaybackEngine | undefined
  /** Whether audible voice playback is initially enabled (false uses silent timer). */
  readonly voiceEnabled?: boolean | undefined
  /** Visual/audio synchronization callbacks. */
  readonly callbacks?: TtsQueueCallbacks | undefined
  /** Maximum characters enforced by the spoken-script guard (default 600). */
  readonly maxSpokenChars?: number | undefined
  /** User playback speed multiplier applied on top of per-beat speechRate (default 1). */
  readonly playbackRate?: number | undefined
  /** Default voice preference passed to TTS backend when a beat does not specify one (e.g. `'dual' | 'stella' | 'tide'`). */
  readonly defaultVoice?: string | undefined
}

const MAX_AUDIO_CACHE_ENTRIES = 64

function createReplayablePcmStream(
  base: Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }>,
  recorded: readonly PcmAudioChunk[],
): Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }> {
  return {
    ...base,
    chunks: {
      [Symbol.asyncIterator](): AsyncIterator<PcmAudioChunk> {
        let index = 0
        return {
          next(): Promise<IteratorResult<PcmAudioChunk>> {
            const chunk = recorded[index]
            if (chunk === undefined) return Promise.resolve({ value: undefined, done: true })
            index += 1
            return Promise.resolve({ value: chunk, done: false })
          },
        }
      },
    },
  }
}

function recordReplayablePcmStream(
  base: Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }>,
  onComplete: (chunks: readonly PcmAudioChunk[]) => void,
): Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }> {
  return {
    ...base,
    chunks: {
      [Symbol.asyncIterator](): AsyncIterator<PcmAudioChunk> {
        const inner = base.chunks[Symbol.asyncIterator]()
        const recorded: PcmAudioChunk[] = []
        let finished = false
        let failedOrAborted = false
        return {
          async next(): Promise<IteratorResult<PcmAudioChunk>> {
            try {
              const step = await inner.next()
              if (step.done) {
                if (!finished && !failedOrAborted && recorded.length > 0) {
                  finished = true
                  onComplete(recorded)
                }
                return step
              }
              recorded.push(step.value)
              return step
            } catch (err) {
              failedOrAborted = true
              throw err
            }
          },
          return(): Promise<IteratorResult<PcmAudioChunk>> {
            failedOrAborted = true
            return inner.return?.() ?? Promise.resolve({ value: undefined, done: true })
          },
        }
      },
    },
  }
}

interface PrefetchEntry {
  readonly index: number
  readonly beatId: string
  readonly voiceEnabled: boolean
  readonly controller: AbortController
  readonly promise: Promise<{ readonly audio: TtsPreparedAudio; readonly degraded: boolean; readonly warning: string | null }>
  settled: boolean
  degraded: boolean
}

/**
 * Sequential beat audio queue with `N+1` lookahead prefetching:
 * - While beat `N` plays, beat `N+1` is prefetched exactly once and reused when beat `N+1` starts.
 * - `jumpTo(target)` cancels active playback and aborts any stale in-flight prefetch.
 * - Primary backend failures degrade to `fallbackBackend` (`speechSynthesis`) and then
 *   to a silent word-count timer so the visual track is never blocked.
 * - Beat `N+1` starts only after beat `N` finishes playing (preserving visual-audio alignment).
 */
export class TtsQueue {
  private readonly primaryBackend: TtsBackend | undefined
  private readonly fallbackBackend: TtsBackend
  private readonly silentBackend: TtsBackend
  private readonly player: TtsPlaybackEngine
  private readonly callbacks: TtsQueueCallbacks
  private readonly maxSpokenChars: number

  private beats: readonly TtsQueueBeat[] = []
  private readonly prefetches = new Map<number, PrefetchEntry>()
  private readonly audioCache = new Map<string, TtsPreparedAudio>()
  private readonly listeners = new Set<() => void>()

  private status: TtsQueueStatus = 'idle'
  private voiceEnabled: boolean
  private playbackRate: number
  private defaultVoice: string | undefined
  private currentIndex = -1
  private prefetchedIndex: number | null = null
  private prefetchStatus: TtsPrefetchStatus = 'idle'
  private activeBackend: TtsBackendKind | null = null
  private degraded = false
  private lastWarning: string | null = null

  private generation = 0
  private activePlayback: TtsPlaybackHandle | null = null
  private activePlayAbort: AbortController | null = null
  private activeDwell: TtsPlaybackHandle | null = null
  private resumeWaiter: PromiseWithResolvers<void> | null = null
  private disposed = false
  private snapshotCache: TtsQueueSnapshot | null = null

  constructor(options: TtsQueueOptions = {}) {
    this.primaryBackend = options.primaryBackend
    this.fallbackBackend = options.fallbackBackend ?? createBrowserSpeechSynthesisBackend()
    this.silentBackend = options.silentBackend ?? createSilentTimerBackend()
    this.player = options.player ?? createBrowserAudioPlayer()
    this.callbacks = options.callbacks ?? {}
    this.voiceEnabled = options.voiceEnabled ?? true
    this.playbackRate = clampSpeechRate(options.playbackRate)
    this.defaultVoice = options.defaultVoice
    this.maxSpokenChars = options.maxSpokenChars ?? 600
  }

  /** Subscribe to snapshot changes. Returns an unsubscribe disposer. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Read the current immutable queue snapshot. */
  getSnapshot(): TtsQueueSnapshot {
    if (this.snapshotCache === null) {
      this.snapshotCache = {
        status: this.status,
        voiceEnabled: this.voiceEnabled,
        currentIndex: this.currentIndex,
        prefetchedIndex: this.prefetchedIndex,
        prefetchStatus: this.prefetchStatus,
        activeBackend: this.activeBackend,
        degraded: this.degraded,
        lastWarning: this.lastWarning,
      }
    }
    return this.snapshotCache
  }

  private emit(): void {
    this.snapshotCache = null
    for (const listener of this.listeners) listener()
  }

  private isStale(gen: number): boolean {
    return this.generation !== gen || this.disposed
  }

  private matchesBeatPrefix(beats: readonly TtsQueueBeat[]): boolean {
    return this.beats.every((b, idx) => {
      const other = beats[idx]
      return other !== undefined && b.beatId === other.beatId && b.spokenScript === other.spokenScript
    })
  }

  /** Replace the beat playlist; stops any running queue if the beat list changed. */
  setBeats(beats: readonly TtsQueueBeat[]): void {
    if (this.disposed) return
    if (this.beats.length === beats.length && this.matchesBeatPrefix(beats)) return
    this.stop()
    this.beats = [...beats]
  }

  /**
   * Synchronize a growing live beat list without interrupting active playback when
   * existing beats are an exact prefix of `beats`. Arms `N+1` prefetch immediately
   * if playback is active and a new successor beat just arrived. Falls back to
   * {@link setBeats} if the prefix diverged or shrank.
   * @param beats - latest ordered beat list from the live projection.
   */
  syncBeats(beats: readonly TtsQueueBeat[]): void {
    if (this.disposed) return
    if (this.beats.length === beats.length && this.matchesBeatPrefix(beats)) return
    const isAppend = beats.length > this.beats.length && this.matchesBeatPrefix(beats)
    if (!isAppend) {
      this.stop()
      this.beats = [...beats]
      return
    }
    this.beats = [...beats]
    if (this.status === 'playing' && this.currentIndex >= 0 && this.currentIndex + 1 < this.beats.length) {
      if (!this.prefetches.has(this.currentIndex + 1)) {
        this.ensurePrefetch(this.currentIndex + 1)
      }
    }
  }

  /** Toggle audible voice vs silent word-count timer; drops stale prefetches and immediately mutes active audible playback. */
  setVoiceEnabled(enabled: boolean): void {
    if (this.disposed || this.voiceEnabled === enabled) return
    this.voiceEnabled = enabled
    // Abort cached prefetches from the previous voice mode so upcoming beats use the new setting.
    for (const [index, entry] of [...this.prefetches.entries()]) {
      if (index !== this.currentIndex && entry.voiceEnabled !== enabled) {
        entry.controller.abort()
        this.prefetches.delete(index)
      }
    }
    if (!enabled && this.status === 'playing' && this.currentIndex >= 0 && this.activeBackend !== 'silent-timer' && this.activePlayback !== null) {
      // Immediately silence an actively audible beat and continue timing via silent-timer.
      this.jumpTo(this.currentIndex)
      return
    }
    if (this.status === 'playing' && this.currentIndex >= 0 && this.currentIndex + 1 < this.beats.length) {
      this.ensurePrefetch(this.currentIndex + 1)
    }
    this.emit()
  }

  private invalidateLookaheadPrefetches(): void {
    for (const [index, entry] of [...this.prefetches.entries()]) {
      if (index !== this.currentIndex) {
        entry.controller.abort()
        this.prefetches.delete(index)
      }
    }
    if (this.status === 'playing' && this.currentIndex >= 0 && this.currentIndex + 1 < this.beats.length) {
      this.ensurePrefetch(this.currentIndex + 1)
    }
  }

  /** Update user playback speed multiplier (WSOLA pitch-preserved); invalidates pending lookahead prefetches. */
  setPlaybackRate(rate: number): void {
    if (this.disposed) return
    const next = clampSpeechRate(rate)
    if (Math.abs(this.playbackRate - next) < 1e-3) return
    this.playbackRate = next
    this.invalidateLookaheadPrefetches()
  }

  /** Update default voice preference (`dual` or any TTS voice id); invalidates pending lookahead prefetches. */
  setDefaultVoice(voice: string | undefined): void {
    if (this.disposed || this.defaultVoice === voice) return
    this.defaultVoice = voice
    this.invalidateLookaheadPrefetches()
  }

  /** Start sequential playback from beat `index` (prefetching `index + 1` immediately). */
  playFrom(index: number): void {
    if (this.disposed || this.beats.length === 0) return
    const target = Math.max(0, Math.min(this.beats.length - 1, Math.trunc(index)))
    this.jumpTo(target)
  }

  /**
   * Jump immediately to beat `index`, cancelling active playback and aborting any
   * stale in-flight prefetches that do not match `index`.
   */
  jumpTo(index: number): void {
    if (this.disposed || this.beats.length === 0) return
    const target = Math.max(0, Math.min(this.beats.length - 1, Math.trunc(index)))

    this.generation += 1
    const gen = this.generation

    // Cancel active playback & dwell
    this.cancelActiveHandles()
    this.releaseResumeWaiter()

    // Abort every stale in-flight/cached prefetch except `target` (if it already matches current voice mode)
    for (const [cachedIndex, entry] of [...this.prefetches.entries()]) {
      if (cachedIndex !== target || entry.voiceEnabled !== this.voiceEnabled) {
        entry.controller.abort()
        this.prefetches.delete(cachedIndex)
      }
    }

    this.status = 'playing'
    this.currentIndex = target
    this.prefetchedIndex = null
    this.prefetchStatus = 'idle'
    this.emit()

    void this.runLoop(gen, target)
  }

  /**
   * Pause active playback and suspend beat advancement until {@link resume} is called.
   * When `options.abortPrefetch` is true (e.g. learner raises a hand for Q&A), any
   * in-flight `N+1` lookahead prefetch is aborted immediately and re-prefetched on resume.
   * @param options - optional `{ abortPrefetch: true }` flag for raise-hand interruption.
   */
  pause(options?: { readonly abortPrefetch?: boolean }): void {
    if (this.disposed) return
    if (options?.abortPrefetch === true) {
      for (const [cachedIndex, entry] of [...this.prefetches.entries()]) {
        if (cachedIndex !== this.currentIndex) {
          entry.controller.abort()
          this.prefetches.delete(cachedIndex)
        }
      }
      this.prefetchedIndex = null
      this.prefetchStatus = 'idle'
    }
    if (this.status !== 'playing') {
      if (options?.abortPrefetch === true) this.emit()
      return
    }
    this.status = 'paused'
    this.activePlayback?.pause()
    this.activeDwell?.pause()
    if (this.resumeWaiter === null) {
      this.resumeWaiter = Promise.withResolvers<void>()
    }
    this.emit()
  }

  /** Resume paused playback, re-arm `N+1` lookahead prefetch if it was aborted, and unblock advancement. */
  resume(): void {
    if (this.disposed || this.status !== 'paused') return
    this.status = 'playing'
    this.activePlayback?.resume()
    this.activeDwell?.resume()
    if (this.currentIndex >= 0 && this.currentIndex + 1 < this.beats.length) {
      this.ensurePrefetch(this.currentIndex + 1)
    }
    this.releaseResumeWaiter()
    this.emit()
  }

  /** Stop playback, abort all in-flight prefetches, and clear queue state. */
  stop(): void {
    this.generation += 1
    this.cancelActiveHandles()
    this.releaseResumeWaiter()
    this.abortAllPrefetches()
    this.status = 'stopped'
    this.currentIndex = -1
    this.prefetchedIndex = null
    this.prefetchStatus = 'idle'
    this.activeBackend = null
    this.emit()
  }

  /** Permanently dispose the queue, aborting all network/playback work and clearing listeners. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    this.audioCache.clear()
    this.listeners.clear()
  }

  private cancelActiveHandles(): void {
    this.activePlayback?.cancel()
    this.activePlayback = null
    this.activeDwell?.cancel()
    this.activeDwell = null
    this.activePlayAbort?.abort()
    this.activePlayAbort = null
  }

  private abortAllPrefetches(): void {
    for (const entry of this.prefetches.values()) {
      entry.controller.abort()
    }
    this.prefetches.clear()
  }

  private releaseResumeWaiter(): void {
    if (this.resumeWaiter !== null) {
      const waiter = this.resumeWaiter
      this.resumeWaiter = null
      waiter.resolve()
    }
  }

  private async waitWhilePaused(gen: number): Promise<boolean> {
    while (this.status === 'paused' && this.generation === gen && !this.disposed) {
      /* v8 ignore next -- pause() always initializes resumeWaiter */
      this.resumeWaiter ??= Promise.withResolvers<void>()
      await this.resumeWaiter.promise
    }
    return this.generation === gen && !this.disposed && this.status === 'playing'
  }

  /** Ensure beat `index` has a single-flight prefetch entry; never double-requests the same beat. */
  private ensurePrefetch(index: number): PrefetchEntry | null {
    const beat = this.beats[index]
    /* v8 ignore next -- callers only pass indices within [0, beats.length - 1] */
    if (beat === undefined) return null

    const existing = this.prefetches.get(index)
    if (
      existing !== undefined &&
      existing.beatId === beat.beatId &&
      existing.voiceEnabled === this.voiceEnabled &&
      !existing.controller.signal.aborted
    ) {
      return existing
    }

    const controller = new AbortController()
    const voiceEnabledAtRequest = this.voiceEnabled
    const entry: PrefetchEntry = {
      index,
      beatId: beat.beatId,
      voiceEnabled: voiceEnabledAtRequest,
      controller,
      settled: false,
      degraded: false,
      promise: this.synthesizeWithFallback(beat, voiceEnabledAtRequest, controller.signal),
    }

    this.prefetches.set(index, entry)

    if (index === this.currentIndex + 1) {
      this.prefetchedIndex = index
      this.prefetchStatus = 'fetching'
      this.emit()
    }

    // Track settlement without creating unhandled rejections
    void entry.promise.then((res) => {
      entry.settled = true
      entry.degraded = res.degraded
      if (!controller.signal.aborted && this.prefetchedIndex === index) {
        this.prefetchStatus = res.degraded ? 'fallback' : 'ready'
        this.emit()
      }
    })

    return entry
  }

  /** Synthesize one beat through spoken-script guard + `primary -> fallback -> silent` chain. */
  private async synthesizeWithFallback(
    beat: TtsQueueBeat,
    voiceEnabled: boolean,
    signal: AbortSignal,
  ): Promise<{ readonly audio: TtsPreparedAudio; readonly degraded: boolean; readonly warning: string | null }> {
    const speechRate = clampSpeechRate((beat.speechRate ?? 1) * this.playbackRate)

    // Always enforce the pure spoken-script invariant before calling any TTS backend.
    const guard = checkPureSpokenScript(beat.spokenScript, this.maxSpokenChars)
    if (!guard.ok) {
      return {
        audio: {
          kind: 'silent',
          durationMs: estimateSpokenDurationMs(beat.spokenScript, speechRate),
          backend: 'silent-timer',
        },
        degraded: true,
        warning: `Spoken script rejected for TTS (${guard.reason}); using silent cadence`,
      }
    }

    const effectiveVoice = beat.voice ?? this.defaultVoice
    const request: TtsSynthesizeRequest = {
      beatId: beat.beatId,
      text: guard.text,
      speechRate,
      ...(effectiveVoice === undefined ? {} : { voice: effectiveVoice }),
    }

    if (!voiceEnabled) {
      const audio = await this.silentBackend.synthesize(request, signal)
      return { audio, degraded: false, warning: null }
    }

    const cacheKey = `${request.beatId}\0${request.voice ?? ''}\0${speechRate.toFixed(2)}\0${request.text}`
    const cached = this.audioCache.get(cacheKey)
    if (cached !== undefined) {
      this.audioCache.delete(cacheKey)
      this.audioCache.set(cacheKey, cached)
      return { audio: cached, degraded: false, warning: null }
    }

    let warning: string | null = null
    let degraded = false

    const candidates: readonly { readonly backend: TtsBackend; readonly primary: boolean }[] = [
      ...(this.primaryBackend !== undefined ? [{ backend: this.primaryBackend, primary: true }] : []),
      { backend: this.fallbackBackend, primary: false },
    ]

    for (const { backend, primary } of candidates) {
      if (!backend.isAvailable()) continue
      try {
        const audio = await backend.synthesize(request, signal)
        if (primary && audio.kind !== 'silent') {
          const storeCached = (entry: TtsPreparedAudio): void => {
            if (this.disposed) return
            if (this.audioCache.size >= MAX_AUDIO_CACHE_ENTRIES) {
              const oldestKey = this.audioCache.keys().next().value
              if (oldestKey !== undefined) this.audioCache.delete(oldestKey)
            }
            this.audioCache.set(cacheKey, entry)
          }
          if (audio.kind === 'pcm-stream') {
            const wrapped = recordReplayablePcmStream(audio, (chunks) => {
              storeCached(createReplayablePcmStream(audio, chunks))
            })
            return { audio: wrapped, degraded: false, warning: null }
          }
          storeCached(audio)
        }
        return { audio, degraded: primary ? false : degraded, warning: primary ? null : warning }
      } catch (error) {
        if (signal.aborted) {
          return {
            audio: { kind: 'silent', durationMs: 0, backend: 'silent-timer' },
            degraded: false,
            warning: null,
          }
        }
        degraded = true
        warning = error instanceof Error ? error.message : String(error)
      }
    }

    // Final non-blocking degradation: word-count silent timer
    const silentAudio = await this.silentBackend.synthesize(request, signal)
    return {
      audio: silentAudio,
      degraded: degraded || this.primaryBackend !== undefined,
      warning,
    }
  }

  private async runLoop(gen: number, startIndex: number): Promise<void> {
    let idx = startIndex

    while (idx < this.beats.length) {
      const beat = this.beats[idx]
      /* v8 ignore next -- idx < this.beats.length on dense array */
      if (beat === undefined) return

      this.currentIndex = idx

      // Acquire current beat (reuses N+1 prefetch from previous beat without re-fetching!)
      const currentEntry = this.ensurePrefetch(idx)
      // Immediately start N+1 prefetch in parallel while current beat prepares/plays
      const nextEntry = idx + 1 < this.beats.length ? this.ensurePrefetch(idx + 1) : null
      if (nextEntry === null) {
        this.prefetchedIndex = null
        this.prefetchStatus = 'idle'
      } else {
        this.prefetchedIndex = idx + 1
        this.prefetchStatus = 'fetching'
      }
      this.emit()

      this.callbacks.onBeatStart?.(idx, beat)

      /* v8 ignore next 7 -- ensurePrefetch(idx) always returns an entry when idx < beats.length */
      const prepared = currentEntry !== null
        ? await currentEntry.promise
        : {
          audio: { kind: 'silent' as const, durationMs: estimateSpokenDurationMs(beat.spokenScript, beat.speechRate), backend: 'silent-timer' as const },
          degraded: false,
          warning: null,
        }
      // Consume cache entry once taken for playback
      this.prefetches.delete(idx)

      if (this.isStale(gen)) return
      if (!(await this.waitWhilePaused(gen))) return

      this.activeBackend = prepared.audio.backend
      this.degraded = prepared.degraded
      if (prepared.warning !== null) this.lastWarning = prepared.warning
      this.emit()

      // Play beat audio; if browser playback rejects (e.g. autoplay policy), fall back to silent timer
      const playAbort = new AbortController()
      this.activePlayAbort = playAbort
      let currentHandle: TtsPlaybackHandle = this.player.play(prepared.audio, playAbort.signal)
      this.activePlayback = currentHandle
      if (this.status === 'paused') currentHandle.pause()

      try {
        await currentHandle.finished
      } catch (playErr) {
        if (this.isStale(gen)) return
        this.degraded = true
        this.activeBackend = 'silent-timer'
        this.lastWarning = playErr instanceof Error ? playErr.message : String(playErr)
        this.emit()
        const fallbackMs = estimateSpokenDurationMs(beat.spokenScript, beat.speechRate)
        const silentHandle = createPausableTimerHandle(fallbackMs, playAbort.signal)
        currentHandle = silentHandle
        this.activePlayback = silentHandle
        if (this.status === 'paused') silentHandle.pause()
        await silentHandle.finished
      } finally {
        if (this.activePlayback === currentHandle) this.activePlayback = null
        if (this.activePlayAbort === playAbort) this.activePlayAbort = null
      }

      if (this.isStale(gen)) return
      if (!(await this.waitWhilePaused(gen))) return

      // Optional post-beat comprehension pause (pausable & cancellable)
      const pauseAfterMs = beat.pauseAfterMs ?? 0
      if (pauseAfterMs > 0) {
        const dwellAbort = new AbortController()
        this.activePlayAbort = dwellAbort
        const dwell = createPausableTimerHandle(pauseAfterMs, dwellAbort.signal)
        this.activeDwell = dwell
        await dwell.finished
        if (this.activeDwell === dwell) this.activeDwell = null
        if (this.activePlayAbort === dwellAbort) this.activePlayAbort = null
      }

      if (this.isStale(gen)) return
      if (!(await this.waitWhilePaused(gen))) return

      // Visual-audio alignment: signal completion ONLY after beat audio has finished
      this.callbacks.onBeatComplete?.(idx, beat)
      idx += 1
    }

    this.status = 'idle'
    this.prefetchedIndex = null
    this.prefetchStatus = 'idle'
    this.emit()
    this.callbacks.onQueueComplete?.()
  }
}
