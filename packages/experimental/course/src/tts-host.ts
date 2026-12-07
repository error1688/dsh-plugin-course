/**
 * Host-side TTS adapters backed by the repository's `@deepseek-ai/dsh-text-to-speech`
 * (`ctx.textToSpeech`) service, plus the offline Edge-TTS `SynthesisProvider` stub.
 * @module @deepseek-ai/dsh-course/tts-host
 */

import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { SpeechSynthesisError } from '@deepseek-ai/dsh-text-to-speech'
import type {
  SynthesisInput,
  SynthesisProvider,
  SynthesisProviderId,
  SynthesisProviderView,
  SynthesisSnapshot,
} from '@deepseek-ai/dsh-text-to-speech/types'
import { CourseError } from './errors.ts'
import type { CourseBeatAudioFrame, CourseTtsStatus } from './types.ts'
import {
  checkPureSpokenScript,
  DEFAULT_EDGE_TTS_CONFIG,
} from './tts-types.ts'
import type {
  EdgeTtsConfig,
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

/** Provider id reserved for the future Edge-TTS `SynthesisProvider` registration. */
export const EDGE_TTS_PROVIDER_ID: SynthesisProviderId = brandString<SynthesisProviderId>('edge-tts')

/**
 * Create an offline `SynthesisProvider` stub for Edge-TTS that conforms to
 * `@deepseek-ai/dsh-text-to-speech`'s `SynthesisProvider` interface without
 * initiating any network connection.
 * @param config - optional partial Edge-TTS configuration.
 * @returns `SynthesisProvider` stub ready to register with `ctx.textToSpeech.register(...)`.
 */
export function createEdgeTtsSynthesisProviderStub(
  config: Partial<EdgeTtsConfig> = {},
): SynthesisProvider & { readonly config: EdgeTtsConfig } {
  const resolved: EdgeTtsConfig = {
    voice: config.voice ?? DEFAULT_EDGE_TTS_CONFIG.voice,
    rate: config.rate ?? DEFAULT_EDGE_TTS_CONFIG.rate,
    pitch: config.pitch ?? DEFAULT_EDGE_TTS_CONFIG.pitch,
    outputFormat: config.outputFormat ?? DEFAULT_EDGE_TTS_CONFIG.outputFormat,
    timeoutMs: config.timeoutMs ?? DEFAULT_EDGE_TTS_CONFIG.timeoutMs,
    enabled: config.enabled ?? DEFAULT_EDGE_TTS_CONFIG.enabled,
  }

  return {
    config: resolved,
    info: {
      id: EDGE_TTS_PROVIDER_ID,
      name: 'Edge TTS (offline stub)',
      location: 'cloud',
      audio: { encoding: 'pcm-s16le', sampleRate: 24_000 },
      maxCharacters: 600,
      voices: [resolved.voice],
    },
    availability: {
      snapshot() {
        return {
          phase: 'failed',
          message: 'Edge-TTS provider is an offline stub; external network synthesis is disabled',
        }
      },
      subscribe() {
        return () => {}
      },
    },
    synthesize(_input: SynthesisInput, signal: AbortSignal): AsyncIterable<Uint8Array> {
      return {
        [Symbol.asyncIterator]() {
          return {
            next() {
              try {
                signal.throwIfAborted()
                return Promise.reject(new SpeechSynthesisError(
                  'service-unavailable',
                  `Edge-TTS provider stub (${resolved.voice}) has no network transport enabled`,
                ))
              } catch (error) {
                return Promise.reject(error instanceof Error ? error : new Error(String(error)))
              }
            },
          }
        },
      }
    },
  }
}
