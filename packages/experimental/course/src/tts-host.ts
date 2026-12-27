/**
 * Host-side TTS and STT adapters backed by optional `@deepseek-ai/dsh-text-to-speech`
 * (`ctx.textToSpeech`) and `@deepseek-ai/dsh-experimental-speech-to-text` (`ctx.speechToText`).
 * @module @deepseek-ai/dsh-course/tts-host
 */

import { Buffer } from 'node:buffer'
import { addAbortListener } from 'node:events'
import type { Context } from '@deepseek-ai/cordis'
import type { SpeechSnapshot } from '@deepseek-ai/dsh-experimental-speech-to-text'
import type {} from '@deepseek-ai/dsh-text-to-speech'
import type {
  SynthesisProviderView,
  SynthesisSnapshot,
} from '@deepseek-ai/dsh-text-to-speech/types'
import { CourseError } from './errors.ts'
import type {
  BeatSpeaker,
  CourseBeatAudioFrame,
  CourseSttStatus,
  CourseSynthesizeSampleRequest,
  CourseTranscribeVoiceRequest,
  CourseTranscribeVoiceValue,
  CourseTtsStatus,
} from './types.ts'
import { checkPureSpokenScript } from './tts-types.ts'
import type {
  TtsBackend,
  TtsPreparedAudio,
  TtsSynthesizeRequest,
} from './tts-types.ts'

/** Concatenate arbitrary PCM chunks into one contiguous `Uint8Array`. */
function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0
  for (const chunk of chunks) total += chunk.byteLength
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

/** Audio duration per streamed 16-bit mono PCM frame, in milliseconds (matches `read-aloud`). */
export const PCM_FRAME_MS = 200

/** Bytes per sample for headerless 16-bit signed little-endian mono PCM (`pcm-s16le`). */
export const PCM_SAMPLE_BYTES = 2

/** Default maximum accepted WAV payload size for `course.transcribeVoice` (10 MiB). */
export const STT_MAX_WAV_BYTES = 10 * 1024 * 1024

/** Default maximum accepted PCM recording duration for `course.transcribeVoice` (120 seconds). */
export const STT_MAX_DURATION_SECONDS = 120

/** Default maximum `course.transcribeVoice` calls allowed within one sliding rate-limit window. */
export const STT_RATE_LIMIT_MAX_REQUESTS = 20

/** Default sliding rate-limit window duration in milliseconds for `course.transcribeVoice`. */
export const STT_RATE_LIMIT_WINDOW_MS = 60_000

/** Typed rate-limit failure raised when `course.transcribeVoice` exceeds its sliding-window budget. */
export class SttRateLimitError extends CourseError {
  /** Minimum wait time in milliseconds before the next request fits in the window. */
  readonly retryAfterMs: number

  /**
   * @param retryAfterMs - minimum wait time in milliseconds before the next request fits in the window.
   * @param maxRequests - configured maximum requests per window.
   * @param windowMs - configured sliding window duration in milliseconds.
   */
  constructor(retryAfterMs: number, maxRequests: number, windowMs: number) {
    super(
      `Speech-to-text rate limit exceeded (max ${maxRequests} requests per ${Math.round(windowMs / 1000)}s); retry in ${Math.ceil(retryAfterMs / 1000)}s.`,
      'COURSE_VOICE_RECORDING_ERROR',
    )
    this.name = 'SttRateLimitError'
    this.retryAfterMs = retryAfterMs
  }
}

/** In-memory sliding-window rate limiter protecting billable Host STT calls. */
export class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = []
  private readonly maxRequests: number
  private readonly windowMs: number
  private readonly now: () => number

  /**
   * @param options - request cap, window size in ms, and optional clock source for deterministic testing.
   */
  constructor(options: {
    readonly maxRequests?: number | undefined
    readonly windowMs?: number | undefined
    readonly now?: (() => number) | undefined
  } = {}) {
    this.maxRequests = Math.max(1, Math.floor(options.maxRequests ?? STT_RATE_LIMIT_MAX_REQUESTS))
    this.windowMs = Math.max(1000, Math.floor(options.windowMs ?? STT_RATE_LIMIT_WINDOW_MS))
    this.now = options.now ?? (() => Date.now())
  }

  /**
   * Record one request if within budget, or throw {@link SttRateLimitError} when the window is full.
   * @param nowMs - optional explicit timestamp override in epoch milliseconds.
   */
  consume(nowMs: number = this.now()): void {
    const cutoff = nowMs - this.windowMs
    while (this.timestamps.length > 0 && (this.timestamps[0] ?? 0) <= cutoff) {
      this.timestamps.shift()
    }
    if (this.timestamps.length >= this.maxRequests) {
      const oldest = this.timestamps[0] ?? nowMs
      const retryAfterMs = Math.max(1, (oldest + this.windowMs) - nowMs)
      throw new SttRateLimitError(retryAfterMs, this.maxRequests, this.windowMs)
    }
    this.timestamps.push(nowMs)
  }

  /** Clear recorded request timestamps. */
  reset(): void {
    this.timestamps.length = 0
  }
}

const DEFAULT_VOICE_SAMPLE_TEXT = 'Hello, I am your interactive course tutor. Let us master something new together today.'

/**
 * Host-owned sample sentences used for plugin-settings voice auditioning, keyed by
 * primary language tag. The Host owns every sample sentence so Clients cannot submit
 * arbitrary text to billable cloud TTS through `course.synthesizeSample`.
 */
export const VOICE_SAMPLE_TEXTS: ReadonlyMap<string, string> = new Map([
  ['zh', '你好，我是你的交互式课程助教，今天一起把新知识彻底弄懂。'],
  ['en', DEFAULT_VOICE_SAMPLE_TEXT],
  ['ja', 'こんにちは、インタラクティブ講座のチューターです。今日も一緒に新しい知識を学びましょう。'],
  ['ko', '안녕하세요, 인터랙티브 강좌 튜터입니다. 오늘도 새로운 개념을 함께 익혀 봅시다.'],
  ['fr', 'Bonjour, je suis votre tuteur de cours interactif. Explorons un nouveau sujet ensemble.'],
  ['de', 'Hallo, ich bin dein interaktiver Kurstutor. Lass uns heute gemeinsam etwas Neues lernen.'],
  ['es', 'Hola, soy tu tutor de curso interactivo. Aprendamos juntos algo nuevo hoy.'],
  ['pt', 'Olá, sou o seu tutor de curso interativo. Vamos dominar algo novo juntos hoje.'],
  ['ru', 'Здравствуйте, я ваш интерактивный преподаватель. Давайте вместе разберём новую тему.'],
])

/** Default fallback sample sentence when no matching language entry exists. */
export const VOICE_SAMPLE_DEFAULT_TEXT = DEFAULT_VOICE_SAMPLE_TEXT

/**
 * Resolve the Host-owned sample sentence for a requested BCP-47 or short language tag.
 * @param language - optional language tag (e.g. `'zh-CN'`, `'en'`, `'ja'`).
 * @returns fixed Host-owned preview sentence.
 */
export function resolveVoiceSampleText(language?: string): string {
  const normalized = language?.trim().toLowerCase()
  if (normalized === undefined || normalized.length === 0) {
    return VOICE_SAMPLE_DEFAULT_TEXT
  }
  const exact = VOICE_SAMPLE_TEXTS.get(normalized)
  if (exact !== undefined) return exact
  const sep = normalized.search(/[-_]/)
  const primary = sep === -1 ? normalized : normalized.slice(0, sep)
  const matched = VOICE_SAMPLE_TEXTS.get(primary)
  if (matched !== undefined) return matched
  return VOICE_SAMPLE_DEFAULT_TEXT
}

/**
 * Compute whole-sample byte size for one PCM frame at `sampleRate`.
 * @param sampleRate - audio samples per second.
 * @param frameMs - target frame duration in milliseconds (default {@link PCM_FRAME_MS}).
 * @returns positive even byte count.
 */
export function pcmFrameByteLength(sampleRate: number, frameMs = PCM_FRAME_MS): number {
  return Math.max(PCM_SAMPLE_BYTES, Math.round((sampleRate * frameMs) / 1000) * PCM_SAMPLE_BYTES)
}

/**
 * Re-cut an arbitrary 16-bit mono PCM byte stream into fixed-size whole-sample
 * frames (plus one final shorter whole-sample frame; any trailing odd byte is dropped).
 * @param audio - 16-bit PCM byte chunks in playback order.
 * @param frameBytes - positive even byte size for each full frame.
 * @returns async generator yielding whole-sample PCM frames.
 */
export async function* pcmFrames(
  audio: AsyncIterable<Uint8Array>,
  frameBytes: number,
): AsyncGenerator<Uint8Array> {
  let pending: Uint8Array = new Uint8Array(0)
  for await (const chunk of audio) {
    pending = pending.byteLength === 0 ? chunk : Buffer.concat([pending, chunk])
    let offset = 0
    for (; pending.byteLength - offset >= frameBytes; offset += frameBytes) {
      yield pending.subarray(offset, offset + frameBytes)
    }
    pending = pending.subarray(offset)
  }
  const whole = pending.byteLength - (pending.byteLength % PCM_SAMPLE_BYTES)
  if (whole > 0) {
    yield pending.subarray(0, whole)
  }
}

function selectedProviderOf(snapshot: SynthesisSnapshot): SynthesisProviderView | undefined {
  return snapshot.providers.find(provider => provider.id === snapshot.selected)
}

/** Wait until Cordis emits an `internal/service` change for `serviceName` or `signal` aborts. */
function waitForServiceChange(
  ctx: Context,
  serviceName: string,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const done = (): void => {
      offService()
      abortDisp[Symbol.dispose]()
      resolve()
    }
    const offService = ctx.on('internal/service', (name) => {
      if (name === serviceName) done()
    })
    const abortDisp = addAbortListener(signal, done)
  })
}

/**
 * Project a Host `ctx.textToSpeech` snapshot into the public wire {@link CourseTtsStatus}
 * (`'ready' | 'sign-in-required' | 'unavailable'` plus voices and sample rate).
 * @param snapshot - Host synthesis provider snapshot.
 * @returns wire-safe TTS availability and voice metadata.
 */
export function ttsStatusOfSnapshot(snapshot: SynthesisSnapshot): CourseTtsStatus {
  const provider = selectedProviderOf(snapshot)
  if (provider === undefined) {
    return { state: 'unavailable' }
  }
  const state: CourseTtsStatus['state'] = provider.availability.phase === 'ready'
    ? 'ready'
    : provider.availability.phase === 'unavailable'
      ? 'sign-in-required'
      : 'unavailable'
  return {
    state,
    synthesis: {
      voices: [...provider.voices],
      voice: provider.voice,
      sampleRate: provider.audio.sampleRate,
    },
  }
}

/** Build a filter that passes a status only when its JSON form differs from the previous one. */
function createChangeFilter<T>(): (status: T) => T | undefined {
  let lastKey: string | undefined
  return (status) => {
    const key = JSON.stringify(status)
    if (key === lastKey) return undefined
    lastKey = key
    return status
  }
}

/** Read an abort flag through a call so narrowing from an earlier loop check does not apply. */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

/**
 * Follow Host `ctx.textToSpeech` availability and voice list, emitting the initial
 * status followed only by distinct changes. Continues observing across dynamic
 * `textToSpeech` mount/unmount cycles until `signal` aborts.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseTtsStatus} stream.
 */
export async function* followHostTtsStatus(
  ctx: Context,
  signal: AbortSignal,
): AsyncGenerator<CourseTtsStatus> {
  signal.throwIfAborted()
  const nextIfChanged = createChangeFilter<CourseTtsStatus>()

  while (!signal.aborted) {
    const tts = ctx.get('textToSpeech')
    if (tts === undefined) {
      const status = nextIfChanged({ state: 'unavailable' })
      if (status !== undefined) yield status
      await waitForServiceChange(ctx, 'textToSpeech', signal)
      continue
    }

    const innerAbort = new AbortController()
    const offService = ctx.on('internal/service', (name) => {
      if (name === 'textToSpeech' && ctx.get('textToSpeech') !== tts) {
        innerAbort.abort()
      }
    })
    const combined = AbortSignal.any([signal, innerAbort.signal])
    try {
      for await (const snapshot of tts.follow(combined)) {
        const status = nextIfChanged(ttsStatusOfSnapshot(snapshot))
        if (status !== undefined) yield status
      }
    } catch (error) {
      if (isAborted(signal)) return
      if (!innerAbort.signal.aborted) throw error
    } finally {
      offService()
    }
    if (!isAborted(signal) && ctx.get('textToSpeech') === tts) {
      return
    }
  }
}

/** Options for {@link streamHostBeatPcmFrames}. */
export interface StreamHostBeatPcmOptions {
  readonly text: string
  readonly voice?: string | undefined
  readonly maxSpokenChars?: number | undefined
  readonly frameMs?: number | undefined
}

/**
 * Synthesize one validated spoken beat script into 200ms base64-encoded 16-bit
 * mono PCM frames via `ctx.textToSpeech`. Aborts upstream synthesis immediately
 * when `signal` aborts.
 * @param ctx - Host Cordis context.
 * @param options - pure spoken script, optional provider voice, and frame size.
 * @param signal - cancellation signal.
 * @returns stream of {@link CourseBeatAudioFrame} frames carrying server `sampleRate`.
 */
export async function* streamHostBeatPcmFrames(
  ctx: Context,
  options: StreamHostBeatPcmOptions,
  signal: AbortSignal,
): AsyncGenerator<CourseBeatAudioFrame> {
  signal.throwIfAborted()
  const guard = checkPureSpokenScript(options.text, options.maxSpokenChars ?? 600)
  if (!guard.ok) {
    throw new CourseError(guard.reason, 'COURSE_INVALID_SPOKEN_SCRIPT')
  }

  const tts = ctx.get('textToSpeech')
  if (tts === undefined) {
    throw new CourseError('Host ctx.textToSpeech service is not mounted', 'COURSE_TTS_UNAVAILABLE')
  }

  const snapshot = tts.snapshot()
  const provider = selectedProviderOf(snapshot)
  if (provider === undefined) {
    throw new CourseError(
      `Speech synthesis provider is unavailable: ${snapshot.selected}`,
      'COURSE_TTS_UNAVAILABLE',
    )
  }

  if (options.voice !== undefined && !provider.voices.includes(options.voice)) {
    throw new CourseError(
      `Speech synthesis provider "${provider.id}" does not offer voice "${options.voice}"`,
      'COURSE_INVALID_INPUT',
    )
  }

  const sampleRate = provider.audio.sampleRate
  const frameBytes = pcmFrameByteLength(sampleRate, options.frameMs ?? PCM_FRAME_MS)
  const spec = tts.resolve(
    options.voice === undefined
      ? { text: guard.text }
      : { text: guard.text, voice: options.voice },
  )
  for await (const frame of pcmFrames(tts.synthesize(spec, signal), frameBytes)) {
    signal.throwIfAborted()
    yield {
      pcm: Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString('base64'),
      sampleRate,
    }
  }
}

/**
 * Resolve the concrete TTS voice identifier for one spoken beat given its optional
 * dual-voice `speaker` role (`host` / `cohost` / `character_a` / `character_b`)
 * and user voice preference (`stella`, `tide`, `'dual'`, or omitted).
 * @param speaker - optional beat speaker role emitted by `speak_beat`.
 * @param requestedVoice - optional voice preference from the Client (`'dual'` enables automatic speaker alternation).
 * @param availableVoices - voices offered by the active synthesis provider.
 * @returns concrete provider voice name, or `undefined` to let the provider pick its default.
 */
export function resolveVoiceForBeatSpeaker(
  speaker: BeatSpeaker | undefined,
  requestedVoice: string | undefined,
  availableVoices?: readonly string[],
): string | undefined {
  const pickPreferred = (preferred: string, fallbackIndex: number): string | undefined => {
    if (availableVoices === undefined || availableVoices.length === 0) {
      return preferred
    }
    if (availableVoices.includes(preferred)) {
      return preferred
    }
    return availableVoices[fallbackIndex] ?? availableVoices[0]
  }

  const isSecondarySpeaker = speaker === 'cohost' || speaker === 'character_b'
  if (requestedVoice === 'dual') {
    return isSecondarySpeaker ? pickPreferred('tide', 1) : pickPreferred('stella', 0)
  }
  if (requestedVoice !== undefined && requestedVoice.trim().length > 0) {
    return requestedVoice.trim()
  }
  if (speaker === undefined) {
    return undefined
  }
  return isSecondarySpeaker ? pickPreferred('tide', 1) : pickPreferred('stella', 0)
}

/**
 * Stream a short Host-owned voice sample through `ctx.textToSpeech` for plugin settings auditioning.
 * @param ctx - Host Cordis context.
 * @param request - requested voice id and optional language tag selecting the Host sample sentence.
 * @param signal - cancellation signal.
 * @returns streamed 16-bit mono PCM audio frames.
 */
export async function* streamHostSamplePcmFrames(
  ctx: Context,
  request: CourseSynthesizeSampleRequest,
  signal: AbortSignal,
): AsyncGenerator<CourseBeatAudioFrame> {
  const sampleText = resolveVoiceSampleText(request.language)
  const tts = ctx.get('textToSpeech')
  const availableVoices = tts === undefined ? undefined : selectedProviderOf(tts.snapshot())?.voices
  const voice = resolveVoiceForBeatSpeaker('host', request.voice, availableVoices)
  yield* streamHostBeatPcmFrames(
    ctx,
    { text: sampleText, voice },
    signal,
  )
}

/**
 * Project a Host `ctx.speechToText` snapshot into wire {@link CourseSttStatus}.
 * @param snapshot - Host STT snapshot.
 * @returns wire-safe STT availability and supported languages.
 */
export function sttStatusOfSnapshot(snapshot: SpeechSnapshot): CourseSttStatus {
  const selected = snapshot.providers.find(provider => provider.id === snapshot.selection.providerId)
  if (selected === undefined) {
    return { available: false, languages: [] }
  }
  const phase = selected.preparation.phase
  const available = phase === 'ready' || phase === 'standby' || phase === 'waking'
  return {
    available,
    languages: [...selected.languages],
    providerName: selected.name,
  }
}

/**
 * Follow Host `ctx.speechToText` availability, yielding distinct status changes.
 * Continues observing across dynamic `speechToText` mount/unmount cycles until `signal` aborts.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseSttStatus} stream.
 */
export async function* followHostSttStatus(
  ctx: Context,
  signal: AbortSignal,
): AsyncGenerator<CourseSttStatus> {
  signal.throwIfAborted()
  const nextIfChanged = createChangeFilter<CourseSttStatus>()

  while (!signal.aborted) {
    const stt = ctx.get('speechToText')
    if (stt === undefined) {
      const status = nextIfChanged({ available: false, languages: [] })
      if (status !== undefined) yield status
      await waitForServiceChange(ctx, 'speechToText', signal)
      continue
    }

    const innerAbort = new AbortController()
    const offService = ctx.on('internal/service', (name) => {
      if (name === 'speechToText' && ctx.get('speechToText') !== stt) {
        innerAbort.abort()
      }
    })
    const combined = AbortSignal.any([signal, innerAbort.signal])
    try {
      for await (const snapshot of stt.follow(combined)) {
        const status = nextIfChanged(sttStatusOfSnapshot(snapshot))
        if (status !== undefined) yield status
      }
    } catch (error) {
      if (isAborted(signal)) return
      if (!innerAbort.signal.aborted) throw error
    } finally {
      offService()
    }
    if (!isAborted(signal) && ctx.get('speechToText') === stt) {
      return
    }
  }
}

/**
 * Validate a RIFF/WAVE PCM container and verify its recording duration stays within
 * `maxDurationSeconds` before passing bytes to Host `ctx.speechToText`.
 * @param audio - decoded WAV bytes.
 * @param maxDurationSeconds - maximum allowed recording duration in seconds.
 * @throws {CourseError} with code `'COURSE_INVALID_INPUT'` when the container or duration is invalid.
 */
export function validateCourseWave(
  audio: Uint8Array,
  maxDurationSeconds: number = STT_MAX_DURATION_SECONDS,
): void {
  if (audio.byteLength < 44) {
    throw new CourseError('recorded audio must be a valid RIFF/WAVE container (minimum 44 bytes)', 'COURSE_INVALID_INPUT')
  }
  const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength)
  const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new CourseError('recorded audio header must start with RIFF/WAVE', 'COURSE_INVALID_INPUT')
  }
  let offset = 12
  let audioFormat: number | undefined
  let channels: number | undefined
  let sampleRate: number | undefined
  let bitsPerSample: number | undefined
  let dataSize: number | undefined

  while (offset + 8 <= audio.byteLength) {
    const chunkId = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3),
    )
    const chunkSize = view.getUint32(offset + 4, true)
    const bodyStart = offset + 8
    const bodyEnd = bodyStart + chunkSize
    if (bodyEnd > audio.byteLength) {
      throw new CourseError(`WAV chunk "${chunkId}" extends past buffer end`, 'COURSE_INVALID_INPUT')
    }
    if (chunkId === 'fmt ' && chunkSize >= 16) {
      audioFormat = view.getUint16(bodyStart, true)
      channels = view.getUint16(bodyStart + 2, true)
      sampleRate = view.getUint32(bodyStart + 4, true)
      bitsPerSample = view.getUint16(bodyStart + 14, true)
    } else if (chunkId === 'data') {
      dataSize = chunkSize
    }
    offset = bodyEnd + (chunkSize % 2)
  }

  if (
    audioFormat !== 1
    || channels === undefined
    || channels < 1
    || channels > 2
    || sampleRate === undefined
    || sampleRate < 8000
    || sampleRate > 48000
    || bitsPerSample !== 16
  ) {
    throw new CourseError(
      'recorded WAV audio must use 16-bit PCM encoding (1-2 channels, 8-48 kHz)',
      'COURSE_INVALID_INPUT',
    )
  }
  if (dataSize === undefined || dataSize < channels * 2) {
    throw new CourseError('recorded WAV audio contains no PCM data samples', 'COURSE_INVALID_INPUT')
  }
  const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8)
  const durationSeconds = dataSize / bytesPerSecond
  if (durationSeconds > maxDurationSeconds) {
    throw new CourseError(
      `recorded WAV duration (${durationSeconds.toFixed(1)}s) exceeds limit (${maxDurationSeconds}s)`,
      'COURSE_INVALID_INPUT',
    )
  }
}

/** Optional validation limits for {@link transcribeHostVoice}. */
export interface TranscribeHostVoiceLimits {
  readonly maxWavBytes?: number | undefined
  readonly maxDurationSeconds?: number | undefined
  readonly rateLimiter?: SlidingWindowRateLimiter | undefined
}

/**
 * Transcribe recorded 16-bit mono WAV audio through Host `ctx.speechToText`.
 * Enforces sliding-window rate limiting, encoded length caps before decoding,
 * canonical base64, and WAV header/duration checks.
 * @param ctx - Host Cordis context.
 * @param request - canonical base64-encoded WAV payload and optional language hint.
 * @param signal - cancellation signal.
 * @param limits - optional byte, duration, and rate limits from plugin config.
 * @returns transcribed text and timing metadata.
 */
export async function transcribeHostVoice(
  ctx: Context,
  request: CourseTranscribeVoiceRequest,
  signal: AbortSignal,
  limits: TranscribeHostVoiceLimits = {},
): Promise<CourseTranscribeVoiceValue> {
  signal.throwIfAborted()
  limits.rateLimiter?.consume()
  const stt = ctx.get('speechToText')
  if (stt === undefined) {
    throw new CourseError('Host speech-to-text service is not mounted', 'COURSE_INVALID_INPUT')
  }
  const maxWavBytes = limits.maxWavBytes ?? STT_MAX_WAV_BYTES
  const maxDurationSeconds = limits.maxDurationSeconds ?? STT_MAX_DURATION_SECONDS
  const encoded = request.audioBase64.trim()
  if (encoded.length === 0) {
    throw new CourseError('audioBase64 must be non-empty', 'COURSE_INVALID_INPUT')
  }
  const maxEncodedChars = Math.ceil(maxWavBytes / 3) * 4
  if (encoded.length > maxEncodedChars) {
    throw new CourseError(
      `recorded WAV encoded payload exceeds limit (${maxWavBytes} bytes)`,
      'COURSE_INVALID_INPUT',
    )
  }
  const decodedBuffer = Buffer.from(encoded, 'base64')
  if (decodedBuffer.toString('base64') !== encoded) {
    throw new CourseError('recorded WAV audio must use canonical base64 encoding', 'COURSE_INVALID_INPUT')
  }
  const audioBytes = new Uint8Array(decodedBuffer.buffer, decodedBuffer.byteOffset, decodedBuffer.byteLength)
  if (audioBytes.byteLength === 0 || audioBytes.byteLength > maxWavBytes) {
    throw new CourseError(
      `recorded WAV audio size (${audioBytes.byteLength} bytes) must be within 1..${maxWavBytes} bytes`,
      'COURSE_INVALID_INPUT',
    )
  }
  validateCourseWave(audioBytes, maxDurationSeconds)
  const language = request.language?.trim()
  const spec = stt.resolve({
    audio: audioBytes,
    ...(language === undefined || language.length === 0 ? {} : { language }),
  })
  const transcript = await stt.transcribe(spec, signal)
  return {
    text: transcript.text,
    audioSeconds: transcript.audioSeconds,
    inferenceSeconds: transcript.inferenceSeconds,
  }
}

/**
 * Compute exact playback duration in milliseconds for headerless 16-bit mono PCM
 * (`encoding: 'pcm-s16le'`, 2 bytes per sample).
 * @param byteLength - PCM payload size in bytes.
 * @param sampleRate - audio samples per second.
 * @returns duration in milliseconds.
 */
export function pcmS16LeDurationMs(byteLength: number, sampleRate: number): number {
  if (byteLength <= 0 || sampleRate <= 0) return 0
  const samples = byteLength / 2
  return Math.round((samples / sampleRate) * 1000)
}

/**
 * Create a Host-side {@link TtsBackend} wired directly to `ctx.textToSpeech`
 * (`@deepseek-ai/dsh-text-to-speech`, verified `resolve()` + `synthesize()`).
 * Looks up `ctx.get('textToSpeech')` dynamically so `CourseService` does not
 * require `textToSpeech` to be mounted in minimal Host compositions.
 * @param ctx - Host Cordis context.
 * @param maxSpokenChars - maximum character count enforced by the spoken-script guard.
 * @returns pluggable Host {@link TtsBackend}.
 */
export function createHostTextToSpeechBackend(
  ctx: Context,
  maxSpokenChars = 600,
): TtsBackend {
  return {
    kind: 'host-text-to-speech',
    isAvailable(): boolean {
      const tts = ctx.get('textToSpeech')
      if (tts === undefined) return false
      const snapshot = tts.snapshot()
      const selected = snapshot.providers.find(provider => provider.id === snapshot.selected)
      return selected !== undefined && selected.availability.phase === 'ready'
    },
    async synthesize(request: TtsSynthesizeRequest, signal: AbortSignal): Promise<TtsPreparedAudio> {
      signal.throwIfAborted()

      const guard = checkPureSpokenScript(request.text, maxSpokenChars)
      if (!guard.ok) {
        throw new CourseError(guard.reason, 'COURSE_INVALID_SPOKEN_SCRIPT')
      }

      const tts = ctx.get('textToSpeech')
      if (tts === undefined) {
        throw new CourseError('Host ctx.textToSpeech service is not mounted', 'COURSE_TTS_UNAVAILABLE')
      }

      const spec = tts.resolve(
        request.voice === undefined
          ? { text: guard.text }
          : { text: guard.text, voice: request.voice },
      )

      const chunks: Uint8Array[] = []
      for await (const chunk of tts.synthesize(spec, signal)) {
        signal.throwIfAborted()
        chunks.push(chunk)
      }

      const pcmBytes = concatChunks(chunks)
      const sampleRate = spec.provider.info.audio.sampleRate
      return {
        kind: 'pcm-s16le',
        sampleRate,
        pcmBytes,
        durationMs: pcmS16LeDurationMs(pcmBytes.byteLength, sampleRate),
        backend: 'host-text-to-speech',
      }
    },
  }
}
