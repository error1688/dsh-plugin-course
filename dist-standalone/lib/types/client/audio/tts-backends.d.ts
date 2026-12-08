/**
 * Client-side pluggable TTS backends (Host RPC adapter, browser `speechSynthesis`
 * fallback, silent word-count timer) and audio playback engine supporting PCM s16le,
 * browser `SpeechSynthesisUtterance`, and pausable silent timers.
 * @module @deepseek-ai/dsh-course/client/audio/tts-backends
 */
import type { TtsBackend, TtsPreparedAudio, TtsSynthesizeRequest } from '../../tts-types.ts';
import type { CourseBeatAudioFrame } from '../../types.ts';
import { type CourseAudioOutput } from './pcm-stream-player.ts';
/** Control handle for one actively playing speech beat. */
export interface TtsPlaybackHandle {
    /** Resolves when playback finishes naturally or is cancelled; rejects on unrecoverable playback failure. */
    readonly finished: Promise<void>;
    pause(): void;
    resume(): void;
    cancel(): void;
}
/** Audio player interface decoupled from synthesis so `TtsQueue` stays cleanly unit-testable. */
export interface TtsPlaybackEngine {
    play(audio: TtsPreparedAudio, signal: AbortSignal): TtsPlaybackHandle;
}
/** Transport callback used by {@link createHostRpcTtsBackend} when Host RPC TTS is wired. */
export type HostTtsTransport = (request: TtsSynthesizeRequest, signal: AbortSignal) => Promise<TtsPreparedAudio>;
/** Streaming handle returned by `remote.course.synthesizeBeat` (or a test double). */
export type HostBeatPcmStream = AsyncIterable<CourseBeatAudioFrame> & {
    dispose?(): void;
};
/** Factory opening one Host PCM frame stream for a committed beat. */
export type HostStreamTtsTransport = (request: TtsSynthesizeRequest, signal: AbortSignal) => HostBeatPcmStream;
/**
 * Create a streaming Host TTS backend backed by `remote.course.synthesizeBeat`.
 * Starts pulling frames immediately (so `N+1` prefetch buffers ahead of playback),
 * validates that at least one PCM frame arrives before resolving (so auth/provider
 * errors degrade immediately to `speechSynthesis` / silent timer), and disposes the
 * upstream RPC stream promptly on `signal.abort()` or consumer teardown.
 * @param streamTransport - callback opening the Host PCM stream for one beat.
 * @returns streaming {@link TtsBackend}.
 */
export declare function createHostStreamTtsBackend(streamTransport: HostStreamTtsTransport): TtsBackend;
/**
 * Create a client-side Host TTS backend that delegates synthesis to an injected
 * Host `ctx.textToSpeech` transport when available.
 * @param transport - optional Host RPC synthesis function (absent in standalone Mock mode).
 * @returns pluggable {@link TtsBackend}.
 */
export declare function createHostRpcTtsBackend(transport?: HostTtsTransport): TtsBackend;
/** Minimal browser SpeechSynthesis surface for dependency injection in tests. */
export interface SpeechSynthesisLike {
    speak(utterance: SpeechSynthesisUtterance): void;
    pause(): void;
    resume(): void;
    cancel(): void;
}
/** Options for {@link createBrowserSpeechSynthesisBackend}. */
export interface BrowserSpeechBackendOptions {
    readonly speechSynthesis?: SpeechSynthesisLike | undefined;
    readonly defaultLang?: string | undefined;
}
/**
 * Create the browser `window.speechSynthesis` fallback TTS backend (used in Mock
 * mode and whenever Host `ctx.textToSpeech` is unavailable or fails).
 * @param options - optional injected `speechSynthesis` handle and default language.
 * @returns pluggable {@link TtsBackend}.
 */
export declare function createBrowserSpeechSynthesisBackend(options?: BrowserSpeechBackendOptions): TtsBackend;
/**
 * Create a silent word-count timing backend used when audio is muted or when
 * neither Host TTS nor browser `speechSynthesis` is available.
 * @returns always-available {@link TtsBackend}.
 */
export declare function createSilentTimerBackend(): TtsBackend;
/**
 * Create a pausable, cancellable countdown handle for silent beat playback
 * and inter-beat dwell pauses.
 * @param durationMs - total wait time in milliseconds.
 * @param signal - abort signal cancelling the timer immediately.
 * @returns {@link TtsPlaybackHandle}.
 */
export declare function createPausableTimerHandle(durationMs: number, signal: AbortSignal): TtsPlaybackHandle;
/**
 * Create the default browser audio playback engine supporting streaming `pcm-stream`,
 * buffered `pcm-s16le` (via the shared singleton {@link CourseAudioOutput}),
 * `browser-utterance`, and `silent` timer artifacts.
 * @param options - optional injected `speechSynthesis` handle or `CourseAudioOutput` for tests.
 * @returns {@link TtsPlaybackEngine}.
 */
export declare function createBrowserAudioPlayer(options?: {
    readonly speechSynthesis?: SpeechSynthesisLike | undefined;
    readonly audioOutput?: CourseAudioOutput | undefined;
}): TtsPlaybackEngine;
