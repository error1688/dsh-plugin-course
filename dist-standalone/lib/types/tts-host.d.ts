/**
 * Host-side TTS adapters backed by the repository's `@deepseek-ai/dsh-text-to-speech`
 * (`ctx.textToSpeech`) service, plus the offline Edge-TTS `SynthesisProvider` stub.
 * @module @deepseek-ai/dsh-course/tts-host
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SynthesisProvider, SynthesisProviderId, SynthesisSnapshot } from '@deepseek-ai/dsh-text-to-speech/types';
import type { CourseBeatAudioFrame, CourseTtsStatus } from './types.ts';
import type { EdgeTtsConfig, TtsBackend } from './tts-types.ts';
/** Audio duration per streamed 16-bit mono PCM frame, in milliseconds (matches `read-aloud`). */
export declare const PCM_FRAME_MS = 200;
/** Bytes per sample for headerless 16-bit signed little-endian mono PCM (`pcm-s16le`). */
export declare const PCM_SAMPLE_BYTES = 2;
/**
 * Compute whole-sample byte size for one PCM frame at `sampleRate`.
 * @param sampleRate - audio samples per second.
 * @param frameMs - target frame duration in milliseconds (default {@link PCM_FRAME_MS}).
 * @returns positive even byte count.
 */
export declare function pcmFrameByteLength(sampleRate: number, frameMs?: number): number;
/**
 * Re-cut an arbitrary 16-bit mono PCM byte stream into fixed-size whole-sample
 * frames (plus one final shorter whole-sample frame; any trailing odd byte is dropped).
 * Mirrors `packages/experimental/read-aloud/src/frames.ts`.
 * @param audio - 16-bit PCM byte chunks in playback order.
 * @param frameBytes - positive even byte size for each full frame.
 * @returns async generator yielding whole-sample PCM frames.
 */
export declare function pcmFrames(audio: AsyncIterable<Uint8Array>, frameBytes: number): AsyncGenerator<Uint8Array>;
/**
 * Project a Host `ctx.textToSpeech` snapshot into the public wire {@link CourseTtsStatus}
 * (`'ready' | 'sign-in-required' | 'unavailable'` plus voices and sample rate).
 * @param snapshot - Host synthesis provider snapshot.
 * @returns wire-safe TTS availability and voice metadata.
 */
export declare function ttsStatusOfSnapshot(snapshot: SynthesisSnapshot): CourseTtsStatus;
/**
 * Follow Host `ctx.textToSpeech` availability and voice list, emitting the initial
 * status followed only by distinct changes (mirrors `ReadAloudController.follow`).
 * Yields `{ state: 'unavailable' }` when `ctx.textToSpeech` is unmounted.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseTtsStatus} stream.
 */
export declare function followHostTtsStatus(ctx: Context, signal: AbortSignal): AsyncGenerator<CourseTtsStatus>;
/** Options for {@link streamHostBeatPcmFrames}. */
export interface StreamHostBeatPcmOptions {
    readonly text: string;
    readonly voice?: string | undefined;
    readonly maxSpokenChars?: number | undefined;
    readonly frameMs?: number | undefined;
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
export declare function streamHostBeatPcmFrames(ctx: Context, options: StreamHostBeatPcmOptions, signal: AbortSignal): AsyncGenerator<CourseBeatAudioFrame>;
/**
 * Compute exact playback duration in milliseconds for headerless 16-bit mono PCM
 * (`encoding: 'pcm-s16le'`, 2 bytes per sample).
 * @param byteLength - PCM payload size in bytes.
 * @param sampleRate - audio samples per second.
 * @returns duration in milliseconds.
 */
export declare function pcmS16LeDurationMs(byteLength: number, sampleRate: number): number;
/**
 * Create a Host-side {@link TtsBackend} wired directly to `ctx.textToSpeech`
 * (`@deepseek-ai/dsh-text-to-speech`, verified `resolve()` + `synthesize()`).
 * Looks up `ctx.get('textToSpeech')` dynamically so `CourseService` does not
 * require `textToSpeech` to be mounted in minimal Host compositions.
 * @param ctx - Host Cordis context.
 * @param maxSpokenChars - maximum character count enforced by the spoken-script guard.
 * @returns pluggable Host {@link TtsBackend}.
 */
export declare function createHostTextToSpeechBackend(ctx: Context, maxSpokenChars?: number): TtsBackend;
/** Provider id reserved for the future Edge-TTS `SynthesisProvider` registration. */
export declare const EDGE_TTS_PROVIDER_ID: SynthesisProviderId;
/**
 * Create an offline `SynthesisProvider` stub for Edge-TTS that conforms to
 * `@deepseek-ai/dsh-text-to-speech`'s `SynthesisProvider` interface without
 * initiating any network connection.
 * @param config - optional partial Edge-TTS configuration.
 * @returns `SynthesisProvider` stub ready to register with `ctx.textToSpeech.register(...)`.
 */
export declare function createEdgeTtsSynthesisProviderStub(config?: Partial<EdgeTtsConfig>): SynthesisProvider & {
    readonly config: EdgeTtsConfig;
};
