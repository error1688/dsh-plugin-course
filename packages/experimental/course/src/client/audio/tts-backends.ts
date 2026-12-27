/**
 * Client-side pluggable TTS backends (Host RPC adapter, browser `speechSynthesis`
 * fallback, silent word-count timer) and audio playback engine supporting PCM s16le,
 * browser `SpeechSynthesisUtterance`, and pausable silent timers.
 * @module @deepseek-ai/dsh-course/client/audio/tts-backends
 */

import {
  checkPureSpokenScript,
  clampSpeechRate,
  estimateSpokenDurationMs,
} from '../../tts-types.ts'
import type {
  PcmAudioChunk,
  TtsBackend,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from '../../tts-types.ts'
import { CourseError } from '../../errors.ts'
import type { CourseBeatAudioFrame } from '../../types.ts'
import {
  CourseAudioOutput,
  decodeBase64Pcm,
} from './pcm-stream-player.ts'

/** Control handle for one actively playing speech beat. */
export interface TtsPlaybackHandle {
  /** Resolves when playback finishes naturally or is cancelled; rejects on unrecoverable playback failure. */
  readonly finished: Promise<void>
  pause(): void
  resume(): void
  cancel(): void
}

/** Audio player interface decoupled from synthesis so `TtsQueue` stays cleanly unit-testable. */
export interface TtsPlaybackEngine {
  play(audio: TtsPreparedAudio, signal: AbortSignal): TtsPlaybackHandle
}

/** Extended prepared audio carrying an optional disposer to release upstream streaming resources. */
export type DisposableTtsPreparedAudio = TtsPreparedAudio & {
  readonly dispose?: (() => void) | undefined
}

/**
 * Release any underlying streaming resources attached to a prepared audio artifact.
 * Safe to invoke multiple times or on non-streaming artifacts.
 * @param audio - prepared audio artifact to release.
 */
export function disposePreparedAudio(audio: TtsPreparedAudio): void {
  const disposable: DisposableTtsPreparedAudio = audio
  if (typeof disposable.dispose === 'function') {
    disposable.dispose()
    return
  }
  if (audio.kind === 'pcm-stream') {
    let iterator: AsyncIterator<PcmAudioChunk>
    try {
      iterator = audio.chunks[Symbol.asyncIterator]()
    } catch (_iterErr) {
      // Ignore iterator creation errors on already-terminated stream artifacts.
      return
    }
    if (typeof iterator.return === 'function') {
      void iterator.return().catch((_closeErr: unknown) => {
        // Ignore teardown rejection when discarding an unconsumed PCM stream.
      })
    }
  }
}

function createStreamAbortError(reason?: unknown): Error {
  if (reason instanceof Error && reason.name === 'AbortError') {
    return reason
  }
  let detail = 'Host TTS stream aborted'
  if (reason instanceof Error && reason.message.length > 0) {
    detail = reason.message
  } else if (typeof reason === 'string' && reason.length > 0) {
    detail = reason
  } else if (
    typeof reason === 'object'
    && reason !== null
    && 'message' in reason
    && typeof reason.message === 'string'
    && reason.message.length > 0
  ) {
    detail = reason.message
  }
  const err = /* plain-error: Standard AbortError cancellation protocol for aborted TTS streams. */ new Error(detail)
  err.name = 'AbortError'
  return err
}

/** Streaming handle returned by `remote.course.synthesizeBeat` (or a test double). */
export type HostBeatPcmStream = AsyncIterable<CourseBeatAudioFrame> & {
  dispose?(): void
}

/** Factory opening one Host PCM frame stream for a committed beat. */
export type HostStreamTtsTransport = (
  request: TtsSynthesizeRequest,
  signal: AbortSignal,
) => HostBeatPcmStream

/**
 * Create a streaming Host TTS backend backed by `remote.course.synthesizeBeat`.
 * Starts pulling frames immediately (so `N+1` prefetch buffers ahead of playback),
 * validates that at least one PCM frame arrives before resolving (so auth/provider
 * errors degrade immediately to `speechSynthesis` / silent timer), and disposes the
 * upstream RPC stream promptly on `signal.abort()` or consumer teardown.
 * @param streamTransport - callback opening the Host PCM stream for one beat.
 * @returns streaming {@link TtsBackend}.
 */
export function createHostStreamTtsBackend(
  streamTransport: HostStreamTtsTransport,
): TtsBackend {
  return {
    kind: 'host-text-to-speech',
    isAvailable(): boolean {
      return true
    },
    async synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      signal.throwIfAborted()
      const guard = checkPureSpokenScript(request.text)
      if (!guard.ok) {
        throw new CourseError(guard.reason, 'COURSE_INVALID_SPOKEN_SCRIPT')
      }

      const stream = streamTransport({ ...request, text: guard.text }, signal)
      const queue: PcmAudioChunk[] = []
      const state: {
        done: boolean
        aborted: boolean
        abortReason: unknown
        streamError: unknown
        hasError: boolean
        disposed: boolean
      } = {
        done: false,
        aborted: false,
        abortReason: undefined,
        streamError: null,
        hasError: false,
        disposed: false,
      }
      let waiter: PromiseWithResolvers<void> | null = null

      const wake = (): void => {
        if (waiter !== null) {
          const w = waiter
          waiter = null
          w.resolve()
        }
      }

      const disposeStream = (asAbort: boolean, abortReason?: unknown): void => {
        if (asAbort && !state.aborted) {
          state.aborted = true
          state.abortReason = abortReason
          queue.length = 0
        }
        if (state.disposed) {
          wake()
          return
        }
        state.disposed = true
        state.done = true
        signal.removeEventListener('abort', onAbort)
        try {
          stream.dispose?.()
        } catch (_disposeErr) {
          // Ignore double-disposal errors on already terminated RemoteStreamHandle.
        }
        wake()
      }

      const onAbort = (): void => {
        disposeStream(true, signal.reason)
      }
      signal.addEventListener('abort', onAbort, { once: true })

      const pump = (async (): Promise<void> => {
        try {
          for await (const frame of stream) {
            if (state.disposed || signal.aborted) break
            const pcmBytes = decodeBase64Pcm(frame.pcm)
            if (pcmBytes.byteLength >= 2) {
              queue.push({ pcmBytes, sampleRate: frame.sampleRate })
              wake()
            }
          }
        } catch (error) {
          if (!state.disposed && !signal.aborted) {
            state.hasError = true
            state.streamError = error
          }
        } finally {
          state.done = true
          signal.removeEventListener('abort', onAbort)
          wake()
        }
      })()
      void pump

      // Wait for frame 0 (low TTFA) or early stream error so TtsQueue falls back cleanly.
      while (queue.length === 0 && !state.done && !signal.aborted) {
        waiter ??= Promise.withResolvers<void>()
        await waiter.promise
      }

      if (signal.aborted) {
        disposeStream(true, signal.reason)
        throw signal.reason instanceof Error
          ? signal.reason
          : createStreamAbortError('Host TTS stream aborted')
      }
      if (state.hasError) {
        disposeStream(false)
        throw state.streamError instanceof Error
          ? state.streamError
          : new CourseError(String(state.streamError), 'COURSE_AUDIO_ERROR')
      }
      const first = queue[0]
      if (first === undefined) {
        disposeStream(false)
        throw new CourseError('Host TTS stream returned no audio frames', 'COURSE_AUDIO_ERROR')
      }

      const chunks: AsyncIterable<PcmAudioChunk> = {
        [Symbol.asyncIterator](): AsyncIterator<PcmAudioChunk> {
          return {
            async next(): Promise<IteratorResult<PcmAudioChunk>> {
              while (true) {
                if (state.aborted || signal.aborted) {
                  throw createStreamAbortError(state.aborted ? state.abortReason : signal.reason)
                }
                const item = queue.shift()
                if (item !== undefined) {
                  return { value: item, done: false }
                }
                if (state.hasError) {
                  const err = state.streamError
                  state.hasError = false
                  throw err instanceof Error ? err : new CourseError(String(err), 'COURSE_AUDIO_ERROR')
                }
                if (state.done || state.disposed) {
                  return { value: undefined, done: true }
                }
                waiter ??= Promise.withResolvers<void>()
                await waiter.promise
              }
            },
            return(): Promise<IteratorResult<PcmAudioChunk>> {
              disposeStream(false)
              return Promise.resolve({ value: undefined, done: true })
            },
          }
        },
      }

      const speechRate = clampSpeechRate(request.speechRate)
      const prepared: DisposableTtsPreparedAudio = {
        kind: 'pcm-stream',
        sampleRate: first.sampleRate,
        chunks,
        estimatedDurationMs: estimateSpokenDurationMs(guard.text, speechRate),
        speechRate,
        backend: 'host-text-to-speech',
        dispose(): void {
          disposeStream(true, 'Host TTS stream disposed')
        },
      }
      return prepared
    },
  }
}

/** Minimal browser SpeechSynthesis surface for dependency injection in tests. */
export interface SpeechSynthesisLike {
  speak(utterance: SpeechSynthesisUtterance): void
  pause(): void
  resume(): void
  cancel(): void
}

/** Options for {@link createBrowserSpeechSynthesisBackend}. */
export interface BrowserSpeechBackendOptions {
  readonly speechSynthesis?: SpeechSynthesisLike | undefined
  readonly defaultLang?: string | undefined
}

/**
 * Create the browser `window.speechSynthesis` fallback TTS backend (used in Mock
 * mode and whenever Host `ctx.textToSpeech` is unavailable or fails).
 * @param options - optional injected `speechSynthesis` handle and default language.
 * @returns pluggable {@link TtsBackend}.
 */
function resolveDefaultSpeechLang(): string {
  if (typeof document !== 'undefined' && document.documentElement.lang.trim().length > 0) {
    return document.documentElement.lang.trim()
  }
  if (typeof globalThis.navigator !== 'undefined' && globalThis.navigator.language.trim().length > 0) {
    return globalThis.navigator.language.trim()
  }
  return 'en-US'
}

/**
 * Create a {@link TtsBackend} backed by the browser Web Speech API (`speechSynthesis`).
 * @param options - optional default language and `speechSynthesis` override.
 * @returns browser speech-synthesis TTS backend.
 */
export function createBrowserSpeechSynthesisBackend(
  options: BrowserSpeechBackendOptions = {},
): TtsBackend {
  const defaultLang = options.defaultLang ?? resolveDefaultSpeechLang()

  const resolveSynth = (): SpeechSynthesisLike | undefined => {
    if (options.speechSynthesis !== undefined) return options.speechSynthesis
    if (typeof globalThis.window === 'undefined') return undefined
    const win = globalThis.window as { speechSynthesis?: SpeechSynthesis }
    const synth = win.speechSynthesis
    if (synth === undefined || typeof globalThis.SpeechSynthesisUtterance === 'undefined') {
      return undefined
    }
    return synth
  }

  return {
    kind: 'browser-speech-synthesis',
    isAvailable(): boolean {
      return resolveSynth() !== undefined
    },
    synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      try {
        signal.throwIfAborted()
        const guard = checkPureSpokenScript(request.text)
        if (!guard.ok) {
          throw new CourseError(guard.reason, 'COURSE_INVALID_SPOKEN_SCRIPT')
        }
        if (resolveSynth() === undefined) {
          throw new CourseError('Browser speechSynthesis is unavailable in this runtime', 'COURSE_TTS_UNAVAILABLE')
        }
        const speechRate = clampSpeechRate(request.speechRate)
        return Promise.resolve({
          kind: 'browser-utterance',
          text: guard.text,
          speechRate,
          lang: request.lang ?? defaultLang,
          ...(request.voice === undefined ? {} : { voice: request.voice }),
          estimatedDurationMs: estimateSpokenDurationMs(guard.text, speechRate),
          backend: 'browser-speech-synthesis',
        })
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new CourseError(String(error), 'COURSE_AUDIO_ERROR'))
      }
    },
  }
}

/**
 * Create a silent word-count timing backend used when audio is muted or when
 * neither Host TTS nor browser `speechSynthesis` is available.
 * @returns always-available {@link TtsBackend}.
 */
export function createSilentTimerBackend(): TtsBackend {
  return {
    kind: 'silent-timer',
    isAvailable(): boolean {
      return true
    },
    synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      try {
        signal.throwIfAborted()
        const durationMs = estimateSpokenDurationMs(request.text, request.speechRate)
        return Promise.resolve({
          kind: 'silent',
          durationMs,
          backend: 'silent-timer',
        })
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new CourseError(String(error), 'COURSE_AUDIO_ERROR'))
      }
    },
  }
}

/**
 * Create a pausable, cancellable countdown handle for silent beat playback
 * and inter-beat dwell pauses.
 * @param durationMs - total wait time in milliseconds.
 * @param signal - abort signal cancelling the timer immediately.
 * @returns {@link TtsPlaybackHandle}.
 */
export function createPausableTimerHandle(
  durationMs: number,
  signal: AbortSignal,
): TtsPlaybackHandle {
  let remainingMs = Math.max(0, durationMs)
  let startedAt = Date.now()
  let timerId: ReturnType<typeof setTimeout> | undefined
  let paused = false
  let settled = false

  const deferred = Promise.withResolvers<void>()

  const cleanup = () => {
    clearTimeout(timerId)
    timerId = undefined
    signal.removeEventListener('abort', onAbort)
  }

  const finish = () => {
    if (settled) return
    settled = true
    cleanup()
    deferred.resolve()
  }

  const onAbort = () => {
    finish()
  }

  const arm = () => {
    if (remainingMs <= 0) {
      finish()
      return
    }
    startedAt = Date.now()
    timerId = setTimeout(finish, remainingMs)
  }

  if (signal.aborted) {
    settled = true
    deferred.resolve()
  } else {
    signal.addEventListener('abort', onAbort, { once: true })
    arm()
  }

  return {
    finished: deferred.promise,
    pause() {
      if (settled || paused) return
      paused = true
      clearTimeout(timerId)
      timerId = undefined
      remainingMs = Math.max(0, remainingMs - (Date.now() - startedAt))
    },
    resume() {
      if (settled || !paused) return
      paused = false
      arm()
    },
    cancel() {
      finish()
    },
  }
}

/** Play one browser `SpeechSynthesisUtterance` with pause/resume/cancel and safety watchdog. */
function playBrowserUtterance(
  audio: Extract<TtsPreparedAudio, { readonly kind: 'browser-utterance' }>,
  signal: AbortSignal,
  injectedSynth?: SpeechSynthesisLike,
): TtsPlaybackHandle {
  const synth = injectedSynth ?? (typeof globalThis.window !== 'undefined' ? globalThis.window.speechSynthesis : undefined)
  if (synth === undefined || typeof globalThis.SpeechSynthesisUtterance === 'undefined') {
    return createPausableTimerHandle(audio.estimatedDurationMs, signal)
  }

  const utterance = new globalThis.SpeechSynthesisUtterance(audio.text)
  utterance.lang = audio.lang
  utterance.rate = audio.speechRate

  const deferred = Promise.withResolvers<void>()
  let settled = false
  let cancelled = false
  let watchdogMs = Math.max(audio.estimatedDurationMs + 4000, 8000)
  let watchdogStartedAt = Date.now()
  let watchdogId: ReturnType<typeof setTimeout> | null = null
  let paused = false

  const clearWatchdog = () => {
    if (watchdogId !== null) {
      clearTimeout(watchdogId)
      watchdogId = null
    }
  }

  const settle = (err?: unknown) => {
    if (settled) return
    settled = true
    clearWatchdog()
    signal.removeEventListener('abort', onAbort)
    utterance.onend = null
    utterance.onerror = null
    if (err !== undefined) deferred.reject(err)
    else deferred.resolve()
  }

  const armWatchdog = () => {
    clearWatchdog()
    watchdogStartedAt = Date.now()
    watchdogId = setTimeout(() => {
      try {
        synth.cancel()
      } catch (_cancelErr) {
        // Ignore browser speechSynthesis cancel error on watchdog expiry.
      }
      settle()
    }, watchdogMs)
  }

  const onAbort = () => {
    cancelled = true
    try {
      synth.cancel()
    } catch (_cancelErr) {
      // Ignore cancel errors during teardown.
    }
    settle()
  }

  if (signal.aborted) {
    settled = true
    deferred.resolve()
  } else {
    signal.addEventListener('abort', onAbort, { once: true })
    utterance.onend = () => { settle() }
    utterance.onerror = (event: SpeechSynthesisErrorEvent) => {
      if (cancelled || event.error === 'canceled' || event.error === 'interrupted') {
        settle()
      } else {
        settle(new CourseError(`Browser speechSynthesis error: ${event.error}`, 'COURSE_AUDIO_ERROR'))
      }
    }
    try {
      synth.cancel()
      synth.speak(utterance)
      armWatchdog()
    } catch (err) {
      settle(err)
    }
  }

  return {
    finished: deferred.promise,
    pause() {
      if (settled || paused) return
      paused = true
      clearWatchdog()
      watchdogMs = Math.max(1000, watchdogMs - (Date.now() - watchdogStartedAt))
      try {
        synth.pause()
      } catch (_pauseErr) {
        // Some browsers do not support pause(); watchdog pause still holds cadence.
      }
    },
    resume() {
      if (settled || !paused) return
      paused = false
      try {
        synth.resume()
      } catch (_resumeErr) {
        // Ignore resume errors on browsers without speechSynthesis.resume.
      }
      armWatchdog()
    },
    cancel() {
      onAbort()
    },
  }
}

/**
 * Create the default browser audio playback engine supporting streaming `pcm-stream`,
 * buffered `pcm-s16le` (via the shared singleton {@link CourseAudioOutput}),
 * `browser-utterance`, and `silent` timer artifacts.
 * @param options - optional injected `speechSynthesis` handle or `CourseAudioOutput` for tests.
 * @returns {@link TtsPlaybackEngine}.
 */
export function createBrowserAudioPlayer(
  options: {
    readonly speechSynthesis?: SpeechSynthesisLike | undefined
    readonly audioOutput?: CourseAudioOutput | undefined
  } = {},
): TtsPlaybackEngine {
  let localOutput: CourseAudioOutput | null = null
  const resolveOutput = (): CourseAudioOutput => {
    if (options.audioOutput !== undefined) return options.audioOutput
    localOutput ??= new CourseAudioOutput()
    return localOutput
  }
  return {
    play(audio: TtsPreparedAudio, signal: AbortSignal): TtsPlaybackHandle {
      if (audio.kind === 'pcm-stream') {
        return resolveOutput().playPcmStream(audio.chunks, audio.estimatedDurationMs, signal, audio.speechRate)
      }
      if (audio.kind === 'pcm-s16le') {
        return resolveOutput().playPcmBuffer(audio.pcmBytes, audio.sampleRate, audio.durationMs, signal, audio.speechRate)
      }
      if (audio.kind === 'browser-utterance') return playBrowserUtterance(audio, signal, options.speechSynthesis)
      return createPausableTimerHandle(audio.durationMs, signal)
    },
  }
}
