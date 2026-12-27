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
  DEFAULT_TTS_CACHE_MAX_BYTES,
  resolveTtsCacheMaxBytes,
} from './audio-preferences.ts'
import {
  createBrowserAudioPlayer,
  createBrowserSpeechSynthesisBackend,
  createPausableTimerHandle,
  createSilentTimerBackend,
  disposePreparedAudio,
} from './tts-backends.ts'
import type {
  DisposableTtsPreparedAudio,
  TtsPlaybackEngine,
  TtsPlaybackHandle,
} from './tts-backends.ts'

/** Default minimum recorded-to-estimated duration ratio required before caching a PCM stream. */
export const DEFAULT_MIN_CACHE_DURATION_RATIO = 0.5

/** Default maximum duration (ms) for bounded background draining of an interrupted PCM stream. */
export const DEFAULT_BACKGROUND_DRAIN_TIMEOUT_MS = 15_000

/** Read-only observability snapshot of the byte-budgeted TTS replay cache. */
export interface TtsQueueCacheStats {
  readonly entries: number
  readonly byteLength: number
  readonly maxBytes: number
}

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
  /**
   * Maximum byte budget for the in-memory LRU audio cache (defaults to
   * {@link DEFAULT_TTS_CACHE_MAX_BYTES}, 32 MiB). Set to `0` to disable caching.
   */
  readonly maxCacheBytes?: number | undefined
  /**
   * Whether synthesized primary audio is cached for same-session replays (defaults to `true`).
   * Set to `false` for mock/demo queues so they never allocate cache memory.
   */
  readonly cacheEnabled?: boolean | undefined
  /**
   * Minimum ratio of recorded PCM duration to `estimatedDurationMs` required to accept a
   * streamed beat into cache (clamped to `[0, 1]`, defaults to `0.5`).
   */
  readonly minCacheDurationRatio?: number | undefined
  /**
   * Maximum time (ms) a detached consumer stream may drain in the background to populate
   * the replay cache (defaults to `15_000`; set to `0` to close immediately on early return).
   */
  readonly backgroundDrainTimeoutMs?: number | undefined
}

interface CachedAudioEntry {
  readonly audio: TtsPreparedAudio
  readonly byteLength: number
}

interface ActiveBackgroundDrain {
  readonly promise: Promise<void>
  readonly cancel: () => void
}

function clampRatio(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(1, value))
}

function resolveNonNegativeMs(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return fallback
  return Math.trunc(value)
}

function computePcmDurationMs(chunks: readonly PcmAudioChunk[]): number {
  let durationMs = 0
  for (const chunk of chunks) {
    if (chunk.sampleRate <= 0) continue
    const sampleCount = chunk.pcmBytes.byteLength >> 1
    durationMs += (sampleCount / chunk.sampleRate) * 1000
  }
  return durationMs
}

function estimatePreparedByteLength(audio: TtsPreparedAudio): number {
  if (audio.kind === 'pcm-s16le') return audio.pcmBytes.byteLength
  if (audio.kind === 'browser-utterance') return audio.text.length * 2
  return 0
}

function createPcmStreamAudio(
  base: Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }>,
  createIterator: () => AsyncIterator<PcmAudioChunk>,
  dispose: () => void,
): DisposableTtsPreparedAudio {
  return {
    kind: 'pcm-stream',
    sampleRate: base.sampleRate,
    estimatedDurationMs: base.estimatedDurationMs,
    ...(base.speechRate === undefined ? {} : { speechRate: base.speechRate }),
    backend: base.backend,
    chunks: { [Symbol.asyncIterator]: createIterator },
    dispose,
  }
}

function createReplayablePcmStream(
  base: Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }>,
  recorded: readonly PcmAudioChunk[],
): DisposableTtsPreparedAudio {
  return createPcmStreamAudio(
    base,
    (): AsyncIterator<PcmAudioChunk> => {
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
    () => {
      // Cached replayable chunks are immutable in-memory buffers with no upstream stream.
    },
  )
}

interface RecordReplayableOptions {
  readonly signal: AbortSignal
  readonly maxEntryBytes: number
  readonly minDurationRatio: number
  readonly backgroundDrainTimeoutMs: number
  readonly onComplete: (chunks: readonly PcmAudioChunk[], byteLength: number) => void
  readonly onDrainStart: (drain: ActiveBackgroundDrain) => void
  readonly onDrainEnd: (drain: ActiveBackgroundDrain) => void
}

function recordReplayablePcmStream(
  base: Extract<TtsPreparedAudio, { readonly kind: 'pcm-stream' }>,
  options: RecordReplayableOptions,
): DisposableTtsPreparedAudio {
  let activeInner: AsyncIterator<PcmAudioChunk> | null = null
  let pendingInnerNext: Promise<IteratorResult<PcmAudioChunk>> | null = null
  const recorded: PcmAudioChunk[] = []
  let recordedBytes = 0
  let exceededCap = false
  let finished = false
  let failedOrAborted = false
  let explicitlyDisposed = false
  let detached = false
  let drainStarted = false
  let drainTimer: ReturnType<typeof setTimeout> | null = null

  const clearDrainTimer = (): void => {
    if (drainTimer !== null) {
      clearTimeout(drainTimer)
      drainTimer = null
    }
  }

  const isDrainAborted = (): boolean => (
    failedOrAborted || explicitlyDisposed || options.signal.aborted
  )

  const isDetached = (): boolean => detached

  const closeInner = (): Promise<IteratorResult<PcmAudioChunk>> => {
    const inner = activeInner
    activeInner = null
    pendingInnerNext = null
    if (inner === null || typeof inner.return !== 'function') {
      return Promise.resolve({ value: undefined, done: true })
    }
    return inner.return().catch((_closeErr: unknown) => ({ value: undefined, done: true as const }))
  }

  const abortUpstream = (): void => {
    failedOrAborted = true
    recorded.length = 0
    clearDrainTimer()
    void closeInner()
    disposePreparedAudio(base)
  }

  const appendChunk = (chunk: PcmAudioChunk): boolean => {
    if (exceededCap) return false
    recordedBytes += chunk.pcmBytes.byteLength
    if (recordedBytes > options.maxEntryBytes) {
      exceededCap = true
      recorded.length = 0
      return false
    }
    recorded.push(chunk)
    return true
  }

  const tryCommitCache = (): void => {
    if (
      finished
      || isDrainAborted()
      || exceededCap
      || recorded.length === 0
      || recordedBytes <= 0
      || recordedBytes > options.maxEntryBytes
    ) {
      return
    }
    const recordedDurationMs = computePcmDurationMs(recorded)
    const minRequiredMs = base.estimatedDurationMs > 0
      ? base.estimatedDurationMs * options.minDurationRatio
      : 0
    if (recordedDurationMs <= 0 || recordedDurationMs < minRequiredMs) {
      return
    }
    finished = true
    options.onComplete(recorded, recordedBytes)
  }

  const startBackgroundDrain = (inner: AsyncIterator<PcmAudioChunk>): void => {
    drainStarted = true
    detached = true
    const onSignalAbort = (): void => {
      abortUpstream()
    }
    const drain: ActiveBackgroundDrain = {
      promise: Promise.resolve(),
      cancel: abortUpstream,
    }
    const drainPromise = (async (): Promise<void> => {
      options.signal.addEventListener('abort', onSignalAbort, { once: true })
      drainTimer = setTimeout(() => {
        drainTimer = null
        abortUpstream()
      }, options.backgroundDrainTimeoutMs)
      try {
        while (!isDrainAborted() && !exceededCap) {
          let step: IteratorResult<PcmAudioChunk>
          if (pendingInnerNext !== null) {
            const inFlight = pendingInnerNext
            pendingInnerNext = null
            step = await inFlight
          } else {
            step = await inner.next()
          }
          if (isDrainAborted()) {
            abortUpstream()
            return
          }
          if (step.done) {
            tryCommitCache()
            return
          }
          if (!appendChunk(step.value)) {
            abortUpstream()
            return
          }
        }
      } catch (_drainErr: unknown) {
        // Upstream abort or transport error during background drain discards partial audio safely.
        failedOrAborted = true
        recorded.length = 0
      } finally {
        clearDrainTimer()
        options.signal.removeEventListener('abort', onSignalAbort)
        if (activeInner === inner) activeInner = null
        options.onDrainEnd(drain)
      }
    })()
    const registered: ActiveBackgroundDrain = { promise: drainPromise, cancel: abortUpstream }
    // Keep reference identity consistent between start and end notifications.
    Object.assign(drain, registered)
    options.onDrainStart(drain)
  }

  return createPcmStreamAudio(
    base,
    (): AsyncIterator<PcmAudioChunk> => {
      const inner = base.chunks[Symbol.asyncIterator]()
      activeInner = inner
      return {
        async next(): Promise<IteratorResult<PcmAudioChunk>> {
          if (isDetached()) {
            return { value: undefined, done: true }
          }
          const stepPromise = inner.next()
          pendingInnerNext = stepPromise
          try {
            const step = await stepPromise
            if (pendingInnerNext === stepPromise) pendingInnerNext = null
            if (isDetached()) {
              return { value: undefined, done: true }
            }
            if (step.done) {
              if (options.signal.aborted || explicitlyDisposed) {
                failedOrAborted = true
                recorded.length = 0
              } else {
                tryCommitCache()
              }
              if (activeInner === inner) activeInner = null
              return step
            }
            appendChunk(step.value)
            return step
          } catch (err) {
            if (pendingInnerNext === stepPromise) pendingInnerNext = null
            if (isDetached()) {
              return { value: undefined, done: true }
            }
            failedOrAborted = true
            recorded.length = 0
            if (activeInner === inner) activeInner = null
            throw err
          }
        },
        return(): Promise<IteratorResult<PcmAudioChunk>> {
          if (finished) {
            if (activeInner === inner) activeInner = null
            return Promise.resolve({ value: undefined, done: true })
          }
          const canBackgroundDrain =
            !isDrainAborted()
            && !exceededCap
            && recorded.length > 0
            && options.backgroundDrainTimeoutMs > 0
            && options.maxEntryBytes > 0
            && !drainStarted
          if (canBackgroundDrain) {
            startBackgroundDrain(inner)
            return Promise.resolve({ value: undefined, done: true })
          }
          failedOrAborted = true
          recorded.length = 0
          const closing = closeInner()
          disposePreparedAudio(base)
          return closing
        },
      }
    },
    () => {
      explicitlyDisposed = true
      abortUpstream()
    },
  )
}

async function waitForDrainOrAbort(
  drainPromise: Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return
  const abortGate = Promise.withResolvers<void>()
  const onAbort = (): void => { abortGate.resolve() }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    await Promise.race([drainPromise, abortGate.promise])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

interface PrefetchEntry {
  readonly index: number
  readonly beatId: string
  readonly voiceEnabled: boolean
  readonly controller: AbortController
  readonly promise: Promise<{ readonly audio: TtsPreparedAudio; readonly degraded: boolean; readonly warning: string | null }>
  preparedAudio: TtsPreparedAudio | null
  claimedByGen: number | null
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
  private readonly cacheEnabled: boolean
  private readonly minCacheDurationRatio: number
  private readonly backgroundDrainTimeoutMs: number

  private beats: readonly TtsQueueBeat[] = []
  private readonly prefetches = new Map<number, PrefetchEntry>()
  private readonly audioCache = new Map<string, CachedAudioEntry>()
  private readonly activeDrains = new Map<string, ActiveBackgroundDrain>()
  private readonly listeners = new Set<() => void>()

  private status: TtsQueueStatus = 'idle'
  private voiceEnabled: boolean
  private playbackRate: number
  private defaultVoice: string | undefined
  private maxCacheBytes: number
  private currentIndex = -1
  private prefetchedIndex: number | null = null
  private prefetchStatus: TtsPrefetchStatus = 'idle'
  private activeBackend: TtsBackendKind | null = null
  private degraded = false
  private lastWarning: string | null = null

  private generation = 0
  private activePlayback: TtsPlaybackHandle | null = null
  private activePlayAbort: AbortController | null = null
  private activePreparedAudio: TtsPreparedAudio | null = null
  private activePreparedController: AbortController | null = null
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
    this.cacheEnabled = options.cacheEnabled ?? true
    this.maxCacheBytes = resolveTtsCacheMaxBytes(options.maxCacheBytes, DEFAULT_TTS_CACHE_MAX_BYTES)
    this.minCacheDurationRatio = clampRatio(options.minCacheDurationRatio, DEFAULT_MIN_CACHE_DURATION_RATIO)
    this.backgroundDrainTimeoutMs = resolveNonNegativeMs(
      options.backgroundDrainTimeoutMs,
      DEFAULT_BACKGROUND_DRAIN_TIMEOUT_MS,
    )
  }

  /**
   * Subscribe to snapshot changes.
   * @param listener - callback invoked when the queue snapshot changes.
   * @returns unsubscribe disposer.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /**
   * Read the current immutable queue snapshot.
   * @returns current TTS queue snapshot.
   */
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

  /**
   * Read current cache entry count, occupied byte size, and configured byte cap.
   * @returns read-only cache occupancy statistics.
   */
  getCacheStats(): TtsQueueCacheStats {
    return {
      entries: this.audioCache.size,
      byteLength: this.totalCachedBytes(),
      maxBytes: this.cacheEnabled ? this.maxCacheBytes : 0,
    }
  }

  /**
   * Update the byte budget for the in-memory replay cache and evict any excess entries.
   * @param bytes - new byte cap (`0` disables caching and clears stored audio).
   */
  setMaxCacheBytes(bytes: number): void {
    if (this.disposed) return
    this.maxCacheBytes = resolveTtsCacheMaxBytes(bytes, DEFAULT_TTS_CACHE_MAX_BYTES)
    if (!this.isCacheActive()) {
      this.audioCache.clear()
      this.cancelAllBackgroundDrains()
      return
    }
    const maxSingleEntryBytes = Math.floor(this.maxCacheBytes / 2)
    for (const [key, entry] of [...this.audioCache.entries()]) {
      if (entry.byteLength > maxSingleEntryBytes) {
        this.audioCache.delete(key)
      }
    }
    this.evictCacheToBudget(this.maxCacheBytes)
  }

  private isCacheActive(): boolean {
    return this.cacheEnabled && this.maxCacheBytes > 0
  }

  private totalCachedBytes(): number {
    let total = 0
    for (const entry of this.audioCache.values()) {
      total += entry.byteLength
    }
    return total
  }

  private evictCacheToBudget(targetBytes: number): void {
    while (this.audioCache.size > 0 && this.totalCachedBytes() > targetBytes) {
      const oldestKey = this.audioCache.keys().next().value
      if (oldestKey === undefined) break
      this.audioCache.delete(oldestKey)
    }
  }

  private storeCachedAudio(cacheKey: string, audio: TtsPreparedAudio, byteLength: number): void {
    if (this.disposed || !this.isCacheActive() || byteLength <= 0) return
    const maxSingleEntryBytes = Math.floor(this.maxCacheBytes / 2)
    if (byteLength > maxSingleEntryBytes) return
    this.audioCache.delete(cacheKey)
    this.evictCacheToBudget(this.maxCacheBytes - byteLength)
    if (this.totalCachedBytes() + byteLength <= this.maxCacheBytes) {
      this.audioCache.set(cacheKey, { audio, byteLength })
    }
  }

  private cancelAllBackgroundDrains(): void {
    const drains = [...this.activeDrains.values()]
    this.activeDrains.clear()
    for (const drain of drains) {
      drain.cancel()
    }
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

  /**
   * Replace the beat playlist; stops any running queue if the beat list changed.
   * @param beats - ordered beat playlist to load.
   */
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
    if (this.status === 'playing' && this.currentIndex >= 0) {
      const nextIndex = this.currentIndex + 1
      const nextBeat = this.beats[nextIndex]
      if (nextBeat !== undefined && !this.prefetches.has(nextIndex)) {
        this.ensurePrefetch(nextIndex, nextBeat)
      }
    }
  }

  /**
   * Toggle audible voice vs silent word-count timer; drops stale prefetches and immediately mutes active audible playback.
   * @param enabled - true to enable audible narration, false for silent timing.
   */
  setVoiceEnabled(enabled: boolean): void {
    if (this.disposed || this.voiceEnabled === enabled) return
    this.voiceEnabled = enabled
    // Abort cached prefetches from the previous voice mode so upcoming beats use the new setting.
    for (const [index, entry] of [...this.prefetches.entries()]) {
      if (index !== this.currentIndex && entry.voiceEnabled !== enabled) {
        this.abortPrefetchEntry(entry)
        this.prefetches.delete(index)
      }
    }
    if (!enabled && this.status === 'playing' && this.currentIndex >= 0 && this.activeBackend !== 'silent-timer' && this.activePlayback !== null) {
      // Immediately silence an actively audible beat and continue timing via silent-timer.
      this.jumpTo(this.currentIndex)
      return
    }
    this.armLookaheadIfPlaying()
    this.emit()
  }

  private armLookaheadIfPlaying(): void {
    if (this.status !== 'playing' || this.currentIndex < 0) return
    const nextIndex = this.currentIndex + 1
    const nextBeat = this.beats[nextIndex]
    if (nextBeat !== undefined) {
      this.ensurePrefetch(nextIndex, nextBeat)
    }
  }

  private invalidateLookaheadPrefetches(): void {
    for (const [index, entry] of [...this.prefetches.entries()]) {
      if (index !== this.currentIndex) {
        this.abortPrefetchEntry(entry)
        this.prefetches.delete(index)
      }
    }
    this.armLookaheadIfPlaying()
  }

  /**
   * Update user playback speed multiplier (WSOLA pitch-preserved); invalidates pending lookahead prefetches.
   * @param rate - requested playback speed multiplier.
   */
  setPlaybackRate(rate: number): void {
    if (this.disposed) return
    const next = clampSpeechRate(rate)
    if (Math.abs(this.playbackRate - next) < 1e-3) return
    this.playbackRate = next
    this.invalidateLookaheadPrefetches()
  }

  /**
   * Update default voice preference (`dual` or any TTS voice id); invalidates pending lookahead prefetches.
   * @param voice - default voice identifier, or `undefined` to clear.
   */
  setDefaultVoice(voice: string | undefined): void {
    if (this.disposed || this.defaultVoice === voice) return
    this.defaultVoice = voice
    this.invalidateLookaheadPrefetches()
  }

  /**
   * Start sequential playback from beat `index` (prefetching `index + 1` immediately).
   * @param index - zero-based target beat index.
   */
  playFrom(index: number): void {
    if (this.disposed || this.beats.length === 0) return
    const target = Math.max(0, Math.min(this.beats.length - 1, Math.trunc(index)))
    this.jumpTo(target)
  }

  /**
   * Jump immediately to beat `index`, cancelling active playback and aborting any
   * stale in-flight prefetches that do not match `index`.
   * @param index - zero-based target beat index.
   */
  jumpTo(index: number): void {
    if (this.disposed || this.beats.length === 0) return
    const target = Math.max(0, Math.min(this.beats.length - 1, Math.trunc(index)))

    this.generation += 1
    const gen = this.generation

    // Cancel active playback & dwell (detaching any recording stream so bounded background drain can finish)
    this.cancelActiveHandles()
    this.releaseResumeWaiter()

    // Abort every stale in-flight/cached prefetch except `target` (if it already matches current voice mode)
    for (const [cachedIndex, entry] of [...this.prefetches.entries()]) {
      if (cachedIndex !== target || entry.voiceEnabled !== this.voiceEnabled) {
        this.abortPrefetchEntry(entry)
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
          this.abortPrefetchEntry(entry)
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
    this.armLookaheadIfPlaying()
    this.releaseResumeWaiter()
    this.emit()
  }

  /** Stop playback, abort all in-flight prefetches and drains, and clear queue state. */
  stop(): void {
    this.generation += 1
    this.disposeActivePrepared()
    this.cancelActiveHandles()
    this.cancelAllBackgroundDrains()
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

  private disposeActivePrepared(): void {
    const controller = this.activePreparedController
    const audio = this.activePreparedAudio
    this.activePreparedController = null
    this.activePreparedAudio = null
    controller?.abort()
    if (audio !== null) {
      disposePreparedAudio(audio)
    }
  }

  private cancelActiveHandles(): void {
    this.activePlayback?.cancel()
    this.activePlayback = null
    this.activeDwell?.cancel()
    this.activeDwell = null
    this.activePlayAbort?.abort()
    this.activePlayAbort = null
  }

  private abortPrefetchEntry(entry: PrefetchEntry): void {
    entry.controller.abort()
    if (entry.preparedAudio !== null) {
      disposePreparedAudio(entry.preparedAudio)
    }
  }

  private abortAllPrefetches(): void {
    for (const entry of this.prefetches.values()) {
      this.abortPrefetchEntry(entry)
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
  private ensurePrefetch(index: number, beat: TtsQueueBeat): PrefetchEntry {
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
      preparedAudio: null,
      claimedByGen: null,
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

    // Track settlement without creating unhandled rejections; dispose immediately if already aborted.
    void entry.promise.then((res) => {
      entry.preparedAudio = res.audio
      entry.settled = true
      entry.degraded = res.degraded
      if (controller.signal.aborted || this.disposed) {
        disposePreparedAudio(res.audio)
        return
      }
      if (this.prefetchedIndex === index) {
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
    if (this.isCacheActive()) {
      const cached = this.audioCache.get(cacheKey)
      if (cached !== undefined) {
        this.audioCache.delete(cacheKey)
        this.audioCache.set(cacheKey, cached)
        return { audio: cached.audio, degraded: false, warning: null }
      }
      const pendingDrain = this.activeDrains.get(cacheKey)
      if (pendingDrain !== undefined) {
        await waitForDrainOrAbort(pendingDrain.promise, signal)
        if (signal.aborted || this.disposed) {
          return {
            audio: { kind: 'silent', durationMs: 0, backend: 'silent-timer' },
            degraded: false,
            warning: null,
          }
        }
        const drained = this.audioCache.get(cacheKey)
        if (drained !== undefined) {
          this.audioCache.delete(cacheKey)
          this.audioCache.set(cacheKey, drained)
          return { audio: drained.audio, degraded: false, warning: null }
        }
      }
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
        if (signal.aborted || this.disposed) {
          disposePreparedAudio(audio)
          return {
            audio: { kind: 'silent', durationMs: 0, backend: 'silent-timer' },
            degraded: false,
            warning: null,
          }
        }
        if (primary && audio.kind !== 'silent' && this.isCacheActive()) {
          if (audio.kind === 'pcm-stream') {
            const maxEntryBytes = Math.floor(this.maxCacheBytes / 2)
            if (maxEntryBytes > 0) {
              const wrapped = recordReplayablePcmStream(audio, {
                signal,
                maxEntryBytes,
                minDurationRatio: this.minCacheDurationRatio,
                backgroundDrainTimeoutMs: this.backgroundDrainTimeoutMs,
                onComplete: (chunks, byteLength) => {
                  this.storeCachedAudio(cacheKey, createReplayablePcmStream(audio, chunks), byteLength)
                },
                onDrainStart: (drain) => {
                  const prev = this.activeDrains.get(cacheKey)
                  if (prev !== undefined && prev !== drain) prev.cancel()
                  this.activeDrains.set(cacheKey, drain)
                },
                onDrainEnd: (drain) => {
                  if (this.activeDrains.get(cacheKey) === drain) {
                    this.activeDrains.delete(cacheKey)
                  }
                },
              })
              return { audio: wrapped, degraded: false, warning: null }
            }
          } else {
            this.storeCachedAudio(cacheKey, audio, estimatePreparedByteLength(audio))
          }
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
      const currentEntry = this.ensurePrefetch(idx, beat)
      currentEntry.claimedByGen = gen
      // Immediately start N+1 prefetch in parallel while current beat prepares/plays
      const nextBeat = this.beats[idx + 1]
      const nextEntry = nextBeat === undefined ? null : this.ensurePrefetch(idx + 1, nextBeat)
      if (nextEntry === null) {
        this.prefetchedIndex = null
        this.prefetchStatus = 'idle'
      } else {
        this.prefetchedIndex = idx + 1
        this.prefetchStatus = 'fetching'
      }
      this.emit()

      this.callbacks.onBeatStart?.(idx, beat)

      const prepared = await currentEntry.promise

      if (this.isStale(gen)) {
        if (currentEntry.claimedByGen === gen) {
          if (this.prefetches.get(idx) === currentEntry) {
            this.prefetches.delete(idx)
          }
          currentEntry.controller.abort()
          disposePreparedAudio(prepared.audio)
        }
        return
      }

      // Consume prefetch entry once taken for playback
      if (this.prefetches.get(idx) === currentEntry) {
        this.prefetches.delete(idx)
      }

      if (!(await this.waitWhilePaused(gen))) {
        currentEntry.controller.abort()
        disposePreparedAudio(prepared.audio)
        return
      }

      this.activeBackend = prepared.audio.backend
      this.degraded = prepared.degraded
      if (prepared.warning !== null) this.lastWarning = prepared.warning
      this.emit()

      // Play beat audio; if browser playback rejects (e.g. autoplay policy), fall back to silent timer
      const playAbort = new AbortController()
      this.activePlayAbort = playAbort
      this.activePreparedAudio = prepared.audio
      this.activePreparedController = currentEntry.controller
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
        if (this.activePreparedAudio === prepared.audio) this.activePreparedAudio = null
        if (this.activePreparedController === currentEntry.controller) this.activePreparedController = null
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
