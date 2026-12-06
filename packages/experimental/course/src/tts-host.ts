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
} from '@deepseek-ai/dsh-text-to-speech/types'
import { CourseError } from './errors.ts'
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
    async *synthesize(_input: SynthesisInput, signal: AbortSignal): AsyncIterable<Uint8Array> {
      signal.throwIfAborted()
      throw new SpeechSynthesisError(
        'service-unavailable',
        `Edge-TTS provider stub (${resolved.voice}) has no network transport enabled`,
      )
    },
  }
}
