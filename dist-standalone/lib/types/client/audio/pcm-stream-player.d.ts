/**
 * Singleton Web Audio streaming PCM output (`CourseAudioOutput`) and browser
 * Autoplay unlock state machine.
 * Mirrors `packages/experimental/client-ui-read-aloud/src/client/player.ts`:
 * - Uses `PCM_LEAD_SECONDS = 0.03` so streamed chunks schedule seamlessly back to back;
 * - Constructs `new AudioContext()` with NO hardcoded `sampleRate` and passes the
 *   server's `sampleRate` to `context.createBuffer(1, samples, sampleRate)` so
 *   Safari/WebKit resampling works cleanly;
 * - Never deadlocks when `AudioContext.state === 'suspended'`: enters `'blocked'`
 *   state so UI renders an unlock banner, resuming immediately on `unlock()` or
 *   handing off to silent estimated-duration timing on `chooseSilentFallback()`.
 * @module @deepseek-ai/dsh-course/client/audio/pcm-stream-player
 */
import { type PcmAudioChunk } from '../../tts-types.ts';
import type { TtsPlaybackHandle } from './tts-backends.ts';
/** Seconds between queuing a chunk and its earliest start so leading samples are not clipped. */
export declare const PCM_LEAD_SECONDS = 0.03;
/** Divisor mapping signed 16-bit integer PCM samples to Web Audio's `[-1, 1]` float range. */
export declare const PCM_INT16_RANGE = 32768;
/** Observable Autoplay unlock gate state. */
export type AutoplayGateState = 'ready' | 'blocked' | 'silent-fallback';
/** Minimal AudioBuffer surface consumed by {@link CourseAudioOutput}. */
export interface AudioBufferLike {
    readonly duration: number;
    getChannelData(channel: number): Float32Array;
}
/** Minimal AudioBufferSourceNode surface consumed by {@link CourseAudioOutput}. */
export interface AudioBufferSourceNodeLike {
    buffer: AudioBufferLike | null;
    readonly playbackRate?: {
        value: number;
    };
    connect(destination: unknown): unknown;
    start(when?: number): void;
    stop(when?: number): void;
    addEventListener(type: 'ended', listener: () => void, options?: {
        readonly once?: boolean;
    }): void;
}
/** Minimal Web Audio `AudioContext` surface enabling deterministic unit testing. */
export interface AudioContextLike {
    readonly state: AudioContextState;
    readonly currentTime: number;
    readonly destination: unknown;
    createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
    createBufferSource(): AudioBufferSourceNodeLike;
    resume(): Promise<void>;
    suspend(): Promise<void>;
    close(): Promise<void>;
}
/** Options for {@link CourseAudioOutput}. */
export interface CourseAudioOutputOptions {
    /** Factory creating the underlying `AudioContext` without hardcoded sampleRate. */
    readonly createContext?: (() => AudioContextLike | null) | undefined;
}
/** Immutable snapshot exposed by {@link CourseAudioOutput.getSnapshot}. */
export interface CourseAudioOutputSnapshot {
    readonly contextState: AudioContextState | 'uninitialized' | 'unsupported';
    readonly autoplayState: AutoplayGateState;
    readonly activeSources: number;
}
/**
 * Decode a base64-encoded PCM wire frame into a `Uint8Array` (browser-safe,
 * zero Node-only runtime imports).
 * @param base64 - base64 PCM bytes from `CourseBeatAudioFrame.pcm`.
 * @returns decoded raw PCM bytes.
 */
export declare function decodeBase64Pcm(base64: string): Uint8Array;
/**
 * Shared singleton Web Audio streaming PCM output with seamless `LEAD_SECONDS`
 * chunk scheduling and a non-deadlocking browser Autoplay unlock state machine.
 */
export declare class CourseAudioOutput {
    private readonly createContext;
    private context;
    private unsupported;
    private autoplayState;
    private readonly activeSources;
    private readonly gateWaiters;
    private readonly listeners;
    private snapshotCache;
    private disposed;
    /** @param options - optional custom `AudioContext` factory for testing. */
    constructor(options?: CourseAudioOutputOptions);
    /** Subscribe to Autoplay and context-state snapshots. Returns an unsubscribe disposer. */
    subscribe(listener: () => void): () => void;
    /** Read the current immutable snapshot (safe for React `useSyncExternalStore`). */
    getSnapshot(): CourseAudioOutputSnapshot;
    /**
     * Synchronously initiate `AudioContext` creation and `resume()` inside a user
     * gesture handler (`/course`, start course, enable voice, back to class, or
     * clicking the Autoplay unlock banner). Unblocks any pending suspended beat.
     * @returns `true` if the `AudioContext` is running after the unlock attempt.
     */
    unlock(): Promise<boolean>;
    /**
     * User opted out of audio while Autoplay is blocked: immediately release any
     * waiting beat into silent word-count caption cadence so the queue never stalls.
     */
    chooseSilentFallback(): void;
    /**
     * Play a pre-buffered 16-bit mono PCM buffer through the shared `AudioContext`.
     * @param pcmBytes - raw `pcm-s16le` bytes.
     * @param sampleRate - server-declared sample rate in Hz.
     * @param durationMs - estimated fallback duration in milliseconds.
     * @param signal - cancellation signal.
     * @returns pausable, cancellable {@link TtsPlaybackHandle}.
     */
    playPcmBuffer(pcmBytes: Uint8Array, sampleRate: number, durationMs: number, signal: AbortSignal, speechRate?: number): TtsPlaybackHandle;
    /**
     * Stream and schedule 16-bit mono PCM chunks seamlessly back-to-back using
     * `PCM_LEAD_SECONDS`. Handles `AudioContext.state === 'suspended'` without
     * deadlocking the queue, and stops all scheduled sources immediately on abort.
     * @param chunks - async iterable of decoded PCM chunks in playback order.
     * @param estimatedDurationMs - fallback duration if Web Audio is unsupported or user picks silent captions.
     * @param signal - cancellation signal.
     * @param speechRate - relative Web Audio playback rate multiplier clamped to `[0.7, 1.5]`.
     * @returns pausable, cancellable {@link TtsPlaybackHandle}.
     */
    playPcmStream(chunks: AsyncIterable<PcmAudioChunk>, estimatedDurationMs: number, signal: AbortSignal, speechRate?: number): TtsPlaybackHandle;
    /** Close the singleton `AudioContext`, stop all active sources, and release listeners. */
    dispose(): void;
    private ensureContext;
    private markUnlocked;
    private resolveGateWaiters;
    private waitForUnlockOrFallback;
    private emit;
}
/** Return the browser-wide singleton {@link CourseAudioOutput} instance. */
export declare function getSharedCourseAudioOutput(): CourseAudioOutput;
/** Dispose and reset the shared singleton (intended for unit tests). */
export declare function resetSharedCourseAudioOutput(): void;
