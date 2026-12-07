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
import type { CourseBeatAudioFrame } from '../../types.ts'
import {
  decodeBase64Pcm,
  getSharedCourseAudioOutput,
  type CourseAudioOutput,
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

/** Transport callback used by {@link createHostRpcTtsBackend} when Host RPC TTS is wired. */
export type HostTtsTransport = (
  request: TtsSynthesizeRequest,
  signal: AbortSignal,
) => Promise<TtsPreparedAudio>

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
        throw new Error(guard.reason)
      }

      const stream = streamTransport({ ...request, text: guard.text }, signal)
      const queue: PcmAudioChunk[] = []
      const state: {
        done: boolean
        streamError: unknown
        hasError: boolean
        disposed: boolean
      } = {
        done: false,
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

      const disposeStream = (): void => {
        if (state.disposed) return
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
        disposeStream()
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
      // Suppress unhandled rejection when consumer aborts before draining.
      void pump.catch(() => {})

      // Wait for frame 0 (low TTFA) or early stream error so TtsQueue falls back cleanly.
      while (queue.length === 0 && !state.done && !signal.aborted) {
        waiter ??= Promise.withResolvers<void>()
        await waiter.promise
      }

      if (signal.aborted) {
        disposeStream()
        throw signal.reason instanceof Error ? signal.reason : new Error('aborted')
      }
      if (state.hasError) {
        disposeStream()
        throw state.streamError instanceof Error ? state.streamError : new Error(String(state.streamError))
      }
      const first = queue[0]
      if (first === undefined) {
        disposeStream()
        throw new Error('Host TTS stream returned no audio frames')
      }

      const chunks: AsyncIterable<PcmAudioChunk> = {
        [Symbol.asyncIterator](): AsyncIterator<PcmAudioChunk> {
          return {
            async next(): Promise<IteratorResult<PcmAudioChunk>> {
              while (true) {
                const item = queue.shift()
                if (item !== undefined) {
                  return { value: item, done: false }
                }
                if (state.hasError) {
                  const err = state.streamError
                  state.hasError = false
                  throw err instanceof Error ? err : new Error(String(err))
                }
                if (state.done || state.disposed) {
                  return { value: undefined, done: true }
                }
                waiter ??= Promise.withResolvers<void>()
                await waiter.promise
              }
            },
            return(): Promise<IteratorResult<PcmAudioChunk>> {
              disposeStream()
              return Promise.resolve({ value: undefined, done: true })
            },
          }
        },
      }

      return {
        kind: 'pcm-stream',
        sampleRate: first.sampleRate,
        chunks,
        estimatedDurationMs: estimateSpokenDurationMs(guard.text, request.speechRate),
        backend: 'host-text-to-speech',
      }
    },
  }
}

/**
 * Create a client-side Host TTS backend that delegates synthesis to an injected
 * Host `ctx.textToSpeech` transport when available.
 * @param transport - optional Host RPC synthesis function (absent in standalone Mock mode).
 * @returns pluggable {@link TtsBackend}.
 */
export function createHostRpcTtsBackend(
  transport?: HostTtsTransport,
): TtsBackend {
  return {
    kind: 'host-text-to-speech',
    isAvailable(): boolean {
      return transport !== undefined
    },
    async synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      signal.throwIfAborted()
      const guard = checkPureSpokenScript(request.text)
      if (!guard.ok) {
        throw new Error(guard.reason)
      }
      if (transport === undefined) {
        throw new Error('Host ctx.textToSpeech transport is not connected')
      }
      return transport({ ...request, text: guard.text }, signal)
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
export function createBrowserSpeechSynthesisBackend(
  options: BrowserSpeechBackendOptions = {},
): TtsBackend {
  const defaultLang = options.defaultLang ?? 'zh-CN'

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
          throw new Error(guard.reason)
        }
        if (resolveSynth() === undefined) {
          throw new Error('Browser speechSynthesis is unavailable in this runtime')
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
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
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
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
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
  let timerId: ReturnType<typeof setTimeout> | null = null
  let paused = false
  let settled = false

  const deferred = Promise.withResolvers<void>()

  const cleanup = () => {
    if (timerId !== null) {
      clearTimeout(timerId)
      timerId = null
    }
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
    if (settled || paused) return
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
      if (timerId !== null) {
        clearTimeout(timerId)
        timerId = null
      }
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
    if (settled || paused) return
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
        settle(new Error(`Browser speechSynthesis error: ${event.error}`))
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
  return {
    play(audio: TtsPreparedAudio, signal: AbortSignal): TtsPlaybackHandle {
      if (audio.kind === 'pcm-stream') {
        const output = options.audioOutput ?? getSharedCourseAudioOutput()
        return output.playPcmStream(audio.chunks, audio.estimatedDurationMs, signal)
      }
      if (audio.kind === 'pcm-s16le') {
        const output = options.audioOutput ?? getSharedCourseAudioOutput()
        return output.playPcmBuffer(audio.pcmBytes, audio.sampleRate, audio.durationMs, signal)
      }
      if (audio.kind === 'browser-utterance') return playBrowserUtterance(audio, signal, options.speechSynthesis)
      return createPausableTimerHandle(audio.durationMs, signal)
    },
  }
}
