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
  TtsBackend,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from '../../tts-types.ts'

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

/**
 * Create a client-side Host TTS backend that delegates synthesis to an injected
 * Host `ctx.textToSpeech` transport when available.
 * @param transport - optional Host RPC synthesis function (absent in standalone Mock mode).
 * @returns pluggable {@link TtsBackend}.
 */
export function createHostRpcTtsBackend(
  transport?: HostTtsTransport | undefined,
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
    const synth = globalThis.window.speechSynthesis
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
    async synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      signal.throwIfAborted()
      const guard = checkPureSpokenScript(request.text)
      if (!guard.ok) {
        throw new Error(guard.reason)
      }
      if (resolveSynth() === undefined) {
        throw new Error('Browser speechSynthesis is unavailable in this runtime')
      }
      const speechRate = clampSpeechRate(request.speechRate)
      return {
        kind: 'browser-utterance',
        text: guard.text,
        speechRate,
        lang: request.lang ?? defaultLang,
        ...(request.voice === undefined ? {} : { voice: request.voice }),
        estimatedDurationMs: estimateSpokenDurationMs(guard.text, speechRate),
        backend: 'browser-speech-synthesis',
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
    async synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      signal.throwIfAborted()
      const durationMs = estimateSpokenDurationMs(request.text, request.speechRate)
      return {
        kind: 'silent',
        durationMs,
        backend: 'silent-timer',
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

/** Play 16-bit signed little-endian mono PCM via Web Audio API, falling back to a silent timer if unavailable. */
function playPcmAudio(
  audio: Extract<TtsPreparedAudio, { readonly kind: 'pcm-s16le' }>,
  signal: AbortSignal,
): TtsPlaybackHandle {
  const AudioCtx = typeof globalThis.window !== 'undefined' ? globalThis.window.AudioContext : undefined
  if (AudioCtx === undefined || audio.pcmBytes.byteLength < 2) {
    return createPausableTimerHandle(audio.durationMs, signal)
  }

  const sampleCount = Math.floor(audio.pcmBytes.byteLength / 2)
  const audioCtx = new AudioCtx({ sampleRate: audio.sampleRate })
  const buffer = audioCtx.createBuffer(1, sampleCount, audio.sampleRate)
  const channel = buffer.getChannelData(0)
  const view = new DataView(
    audio.pcmBytes.buffer,
    audio.pcmBytes.byteOffset,
    sampleCount * 2,
  )
  for (let i = 0; i < sampleCount; i += 1) {
    channel[i] = view.getInt16(i * 2, true) / 32768
  }

  const source = audioCtx.createBufferSource()
  source.buffer = buffer
  source.connect(audioCtx.destination)

  const deferred = Promise.withResolvers<void>()
  let settled = false

  const closeCtx = () => {
    void audioCtx.close().catch(() => {
      // Ignore close errors on an already closed AudioContext
    })
  }

  const finish = (err?: unknown) => {
    if (settled) return
    settled = true
    signal.removeEventListener('abort', onAbort)
    source.onended = null
    try {
      source.stop()
    } catch {
      // Source may have already finished
    }
    closeCtx()
    if (err !== undefined) deferred.reject(err)
    else deferred.resolve()
  }

  const onAbort = () => finish()
  signal.addEventListener('abort', onAbort, { once: true })
  source.onended = () => finish()

  try {
    source.start()
  } catch (err) {
    finish(err)
  }

  return {
    finished: deferred.promise,
    pause() {
      if (!settled) void audioCtx.suspend().catch(() => {})
    },
    resume() {
      if (!settled) void audioCtx.resume().catch(() => {})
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
  injectedSynth?: SpeechSynthesisLike | undefined,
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
  // Safety watchdog prevents silent/blocked browser speechSynthesis from stalling visual advancement.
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
      } catch {
        // Ignore browser speechSynthesis cancel error on watchdog expiry
      }
      settle()
    }, watchdogMs)
  }

  const onAbort = () => {
    cancelled = true
    try {
      synth.cancel()
    } catch {
      // Ignore cancel errors during teardown
    }
    settle()
  }

  if (signal.aborted) {
    settled = true
    deferred.resolve()
  } else {
    signal.addEventListener('abort', onAbort, { once: true })
    utterance.onend = () => settle()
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
      } catch {
        // Some browsers do not support pause(); watchdog pause still holds cadence
      }
    },
    resume() {
      if (settled || !paused) return
      paused = false
      try {
        synth.resume()
      } catch {
        // Ignore resume errors on browsers without speechSynthesis.resume
      }
      armWatchdog()
    },
    cancel() {
      onAbort()
    },
  }
}

/**
 * Create the default browser audio playback engine supporting `pcm-s16le`,
 * `browser-utterance`, and `silent` timer artifacts.
 * @param options - optional injected `speechSynthesis` handle for tests.
 * @returns {@link TtsPlaybackEngine}.
 */
export function createBrowserAudioPlayer(
  options: { readonly speechSynthesis?: SpeechSynthesisLike | undefined } = {},
): TtsPlaybackEngine {
  return {
    play(audio: TtsPreparedAudio, signal: AbortSignal): TtsPlaybackHandle {
      if (audio.kind === 'pcm-s16le') return playPcmAudio(audio, signal)
      if (audio.kind === 'browser-utterance') return playBrowserUtterance(audio, signal, options.speechSynthesis)
      return createPausableTimerHandle(audio.durationMs, signal)
    },
  }
}
