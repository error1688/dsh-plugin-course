/**
 * Host-side TTS and STT adapters backed by optional `@deepseek-ai/dsh-text-to-speech`
 * (`ctx.textToSpeech`) and `@deepseek-ai/dsh-experimental-speech-to-text` (`ctx.speechToText`).
 * @module @deepseek-ai/dsh-course/tts-host
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SpeechSnapshot } from '@deepseek-ai/dsh-experimental-speech-to-text';
import type { SynthesisSnapshot } from '@deepseek-ai/dsh-text-to-speech/types';
import { CourseError } from './errors.ts';
import type { BeatSpeaker, CourseBeatAudioFrame, CourseSttStatus, CourseSynthesizeSampleRequest, CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue, CourseTtsStatus } from './types.ts';
import type { TtsBackend } from './tts-types.ts';
/** Audio duration per streamed 16-bit mono PCM frame, in milliseconds (matches `read-aloud`). */
export declare const PCM_FRAME_MS = 200;
/** Bytes per sample for headerless 16-bit signed little-endian mono PCM (`pcm-s16le`). */
export declare const PCM_SAMPLE_BYTES = 2;
/** Default maximum accepted WAV payload size for `course.transcribeVoice` (10 MiB). */
export declare const STT_MAX_WAV_BYTES: number;
/** Default maximum accepted PCM recording duration for `course.transcribeVoice` (120 seconds). */
export declare const STT_MAX_DURATION_SECONDS = 120;
/** Default maximum `course.transcribeVoice` calls allowed within one sliding rate-limit window. */
export declare const STT_RATE_LIMIT_MAX_REQUESTS = 20;
/** Default sliding rate-limit window duration in milliseconds for `course.transcribeVoice`. */
export declare const STT_RATE_LIMIT_WINDOW_MS = 60000;
/** Typed rate-limit failure raised when `course.transcribeVoice` exceeds its sliding-window budget. */
export declare class SttRateLimitError extends CourseError {
    /** Minimum wait time in milliseconds before the next request fits in the window. */
    readonly retryAfterMs: number;
    /**
     * @param retryAfterMs - minimum wait time in milliseconds before the next request fits in the window.
     * @param maxRequests - configured maximum requests per window.
     * @param windowMs - configured sliding window duration in milliseconds.
     */
    constructor(retryAfterMs: number, maxRequests: number, windowMs: number);
}
/** In-memory sliding-window rate limiter protecting billable Host STT calls. */
export declare class SlidingWindowRateLimiter {
    private readonly timestamps;
    private readonly maxRequests;
    private readonly windowMs;
    private readonly now;
    /**
     * @param options - request cap, window size in ms, and optional clock source for deterministic testing.
     */
    constructor(options?: {
        readonly maxRequests?: number | undefined;
        readonly windowMs?: number | undefined;
        readonly now?: (() => number) | undefined;
    });
    /**
     * Record one request if within budget, or throw {@link SttRateLimitError} when the window is full.
     * @param nowMs - optional explicit timestamp override in epoch milliseconds.
     */
    consume(nowMs?: number): void;
    /** Clear recorded request timestamps. */
    reset(): void;
}
/**
 * Host-owned sample sentences used for plugin-settings voice auditioning, keyed by
 * primary language tag. The Host owns every sample sentence so Clients cannot submit
 * arbitrary text to billable cloud TTS through `course.synthesizeSample`.
 */
export declare const VOICE_SAMPLE_TEXTS: ReadonlyMap<string, string>;
/** Default fallback sample sentence when no matching language entry exists. */
export declare const VOICE_SAMPLE_DEFAULT_TEXT = "Hello, I am your interactive course tutor. Let us master something new together today.";
/**
 * Resolve the Host-owned sample sentence for a requested BCP-47 or short language tag.
 * @param language - optional language tag (e.g. `'zh-CN'`, `'en'`, `'ja'`).
 * @returns fixed Host-owned preview sentence.
 */
export declare function resolveVoiceSampleText(language?: string): string;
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
 * status followed only by distinct changes. Continues observing across dynamic
 * `textToSpeech` mount/unmount cycles until `signal` aborts.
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
 * Resolve the concrete TTS voice identifier for one spoken beat given its optional
 * dual-voice `speaker` role (`host` / `cohost` / `character_a` / `character_b`)
 * and user voice preference (`stella`, `tide`, `'dual'`, or omitted).
 * @param speaker - optional beat speaker role emitted by `speak_beat`.
 * @param requestedVoice - optional voice preference from the Client (`'dual'` enables automatic speaker alternation).
 * @param availableVoices - voices offered by the active synthesis provider.
 * @returns concrete provider voice name, or `undefined` to let the provider pick its default.
 */
export declare function resolveVoiceForBeatSpeaker(speaker: BeatSpeaker | undefined, requestedVoice: string | undefined, availableVoices?: readonly string[]): string | undefined;
/**
 * Stream a short Host-owned voice sample through `ctx.textToSpeech` for plugin settings auditioning.
 * @param ctx - Host Cordis context.
 * @param request - requested voice id and optional language tag selecting the Host sample sentence.
 * @param signal - cancellation signal.
 * @returns streamed 16-bit mono PCM audio frames.
 */
export declare function streamHostSamplePcmFrames(ctx: Context, request: CourseSynthesizeSampleRequest, signal: AbortSignal): AsyncGenerator<CourseBeatAudioFrame>;
/**
 * Project a Host `ctx.speechToText` snapshot into wire {@link CourseSttStatus}.
 * @param snapshot - Host STT snapshot.
 * @returns wire-safe STT availability and supported languages.
 */
export declare function sttStatusOfSnapshot(snapshot: SpeechSnapshot): CourseSttStatus;
/**
 * Follow Host `ctx.speechToText` availability, yielding distinct status changes.
 * Continues observing across dynamic `speechToText` mount/unmount cycles until `signal` aborts.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseSttStatus} stream.
 */
export declare function followHostSttStatus(ctx: Context, signal: AbortSignal): AsyncGenerator<CourseSttStatus>;
/**
 * Validate a RIFF/WAVE PCM container and verify its recording duration stays within
 * `maxDurationSeconds` before passing bytes to Host `ctx.speechToText`.
 * @param audio - decoded WAV bytes.
 * @param maxDurationSeconds - maximum allowed recording duration in seconds.
 * @throws {CourseError} with code `'COURSE_INVALID_INPUT'` when the container or duration is invalid.
 */
export declare function validateCourseWave(audio: Uint8Array, maxDurationSeconds?: number): void;
/** Optional validation limits for {@link transcribeHostVoice}. */
export interface TranscribeHostVoiceLimits {
    readonly maxWavBytes?: number | undefined;
    readonly maxDurationSeconds?: number | undefined;
    readonly rateLimiter?: SlidingWindowRateLimiter | undefined;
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
export declare function transcribeHostVoice(ctx: Context, request: CourseTranscribeVoiceRequest, signal: AbortSignal, limits?: TranscribeHostVoiceLimits): Promise<CourseTranscribeVoiceValue>;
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
