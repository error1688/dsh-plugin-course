/**
 * Host-side TTS adapters backed by the repository's `@deepseek-ai/dsh-text-to-speech`
 * (`ctx.textToSpeech`) service.
 * @module @deepseek-ai/dsh-course/tts-host
 */

import type { Context } from '@deepseek-ai/cordis'
import type { SpeechSnapshot } from '@deepseek-ai/dsh-experimental-speech-to-text'
import { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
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
 * Mirrors `packages/experimental/read-aloud/src/frames.ts`.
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

/**
 * Follow Host `ctx.textToSpeech` availability and voice list, emitting the initial
 * status followed only by distinct changes (mirrors `ReadAloudController.follow`).
 * Yields `{ state: 'unavailable' }` when `ctx.textToSpeech` is unmounted.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseTtsStatus} stream.
 */
export async function* followHostTtsStatus(
  ctx: Context,
  signal: AbortSignal,
): AsyncGenerator<CourseTtsStatus> {
  signal.throwIfAborted()
  const tts = ctx.get('textToSpeech')
  if (tts === undefined) {
    yield { state: 'unavailable' }
    return
  }
  let lastKey: string | undefined
  for await (const snapshot of tts.follow(signal)) {
    const status = ttsStatusOfSnapshot(snapshot)
    const key = JSON.stringify(status)
    if (key === lastKey) continue
    lastKey = key
    yield status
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
    throw new SpeechSynthesisError('service-unavailable', 'Host ctx.textToSpeech service is not mounted')
  }

  const snapshot = tts.snapshot()
  const provider = selectedProviderOf(snapshot)
  if (provider === undefined) {
    throw new SpeechSynthesisError(
      'service-unavailable',
      `Speech synthesis provider is unavailable: ${snapshot.selected}`,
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

/** Default sample text synthesized when previewing a TTS voice in plugin settings. */
export const VOICE_SAMPLE_DEFAULT_TEXT = '你好，我是你的交互式课程助教，今天一起把新知识彻底弄懂。'

/** Maximum accepted WAV payload size for `course.transcribeVoice` (10 MiB). */
export const STT_MAX_WAV_BYTES = 10 * 1024 * 1024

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
 * Stream a short voice sample through Host `ctx.textToSpeech` for plugin settings auditioning.
 * @param ctx - Host Cordis context.
 * @param request - requested voice id and optional preview phrase.
 * @param signal - cancellation signal.
 * @returns streamed 16-bit mono PCM audio frames.
 */
export async function* streamHostSamplePcmFrames(
  ctx: Context,
  request: CourseSynthesizeSampleRequest,
  signal: AbortSignal,
): AsyncGenerator<CourseBeatAudioFrame> {
  const sampleText = request.text?.trim() || VOICE_SAMPLE_DEFAULT_TEXT
  const tts = ctx.get('textToSpeech')
  const availableVoices = tts === undefined ? undefined : selectedProviderOf(tts.snapshot())?.voices
  const voice = resolveVoiceForBeatSpeaker('host', request.voice, availableVoices)
  yield* streamHostBeatPcmFrames(
    ctx,
    {
      text: sampleText,
      ...(voice === undefined ? {} : { voice }),
    },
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
 * Emits `{ available: false, languages: [] }` when `ctx.speechToText` is unmounted.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseSttStatus} stream.
 */
export async function* followHostSttStatus(
  ctx: Context,
  signal: AbortSignal,
): AsyncGenerator<CourseSttStatus> {
  signal.throwIfAborted()
  const stt = ctx.get('speechToText')
  if (stt === undefined) {
    yield { available: false, languages: [] }
    return
  }
  let lastKey: string | undefined
  for await (const snapshot of stt.follow(signal)) {
    const status = sttStatusOfSnapshot(snapshot)
    const key = JSON.stringify(status)
    if (key === lastKey) continue
    lastKey = key
    yield status
  }
}

/**
 * Transcribe recorded 16-bit mono WAV audio through Host `ctx.speechToText`.
 * @param ctx - Host Cordis context.
 * @param request - base64-encoded WAV payload and optional language hint.
 * @param signal - cancellation signal.
 * @returns transcribed text and timing metadata.
 */
export async function transcribeHostVoice(
  ctx: Context,
  request: CourseTranscribeVoiceRequest,
  signal: AbortSignal,
): Promise<CourseTranscribeVoiceValue> {
  signal.throwIfAborted()
  const stt = ctx.get('speechToText')
  if (stt === undefined) {
    throw new CourseError('Host speech-to-text service is not mounted', 'COURSE_INVALID_INPUT')
  }
  const encoded = request.audioBase64.trim()
  if (encoded.length === 0) {
    throw new CourseError('audioBase64 must be non-empty', 'COURSE_INVALID_INPUT')
  }
  const audioBytes = new Uint8Array(Buffer.from(encoded, 'base64'))
  if (audioBytes.byteLength === 0 || audioBytes.byteLength > STT_MAX_WAV_BYTES) {
    throw new CourseError(
      `recorded WAV audio size (${audioBytes.byteLength} bytes) must be within 1..${STT_MAX_WAV_BYTES} bytes`,
      'COURSE_INVALID_INPUT',
    )
  }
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
        throw new SpeechSynthesisError(
          'service-unavailable',
          'Host ctx.textToSpeech service is not mounted',
        )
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
