/**
 * Host-side TTS adapters backed by the repository's `@deepseek-ai/dsh-text-to-speech`
 * (`ctx.textToSpeech`) service.
 * @module @deepseek-ai/dsh-course/tts-host
 */
import type { Context } from '@deepseek-ai/cordis';
import type { SpeechSnapshot } from '@deepseek-ai/dsh-experimental-speech-to-text';
import type { SynthesisSnapshot } from '@deepseek-ai/dsh-text-to-speech/types';
import type { BeatSpeaker, CourseBeatAudioFrame, CourseSttStatus, CourseSynthesizeSampleRequest, CourseTranscribeVoiceRequest, CourseTranscribeVoiceValue, CourseTtsStatus } from './types.ts';
import type { TtsBackend } from './tts-types.ts';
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
/** Default sample text synthesized when previewing a TTS voice in plugin settings. */
export declare const VOICE_SAMPLE_DEFAULT_TEXT = "\u4F60\u597D\uFF0C\u6211\u662F\u4F60\u7684\u4EA4\u4E92\u5F0F\u8BFE\u7A0B\u52A9\u6559\uFF0C\u4ECA\u5929\u4E00\u8D77\u628A\u65B0\u77E5\u8BC6\u5F7B\u5E95\u5F04\u61C2\u3002";
/** Maximum accepted WAV payload size for `course.transcribeVoice` (10 MiB). */
export declare const STT_MAX_WAV_BYTES: number;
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
 * Stream a short voice sample through Host `ctx.textToSpeech` for plugin settings auditioning.
 * @param ctx - Host Cordis context.
 * @param request - requested voice id and optional preview phrase.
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
 * Emits `{ available: false, languages: [] }` when `ctx.speechToText` is unmounted.
 * @param ctx - Host Cordis context.
 * @param signal - observation cancellation signal.
 * @returns deduplicated {@link CourseSttStatus} stream.
 */
export declare function followHostSttStatus(ctx: Context, signal: AbortSignal): AsyncGenerator<CourseSttStatus>;
/**
 * Transcribe recorded 16-bit mono WAV audio through Host `ctx.speechToText`.
 * @param ctx - Host Cordis context.
 * @param request - base64-encoded WAV payload and optional language hint.
 * @param signal - cancellation signal.
 * @returns transcribed text and timing metadata.
 */
export declare function transcribeHostVoice(ctx: Context, request: CourseTranscribeVoiceRequest, signal: AbortSignal): Promise<CourseTranscribeVoiceValue>;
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
