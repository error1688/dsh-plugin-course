/**
 * Frontend `TtsQueue` with N+1 beat audio prefetching, single-flight deduplication,
 * AbortController cancellation on jump/stop, pure spoken-script validation,
 * automatic degradation (`primary -> fallback -> silent-timer`) that never blocks
 * the visual track, and strict visual-audio beat alignment.
 * @module @deepseek-ai/dsh-course/client/audio/tts-queue
 */
import type { TtsBackend, TtsBackendKind } from '../../tts-types.ts';
import type { TtsPlaybackEngine } from './tts-backends.ts';
/** One beat scheduled through {@link TtsQueue}. */
export interface TtsQueueBeat {
    readonly beatId: string;
    readonly spokenScript: string;
    readonly speechRate?: number | undefined;
    readonly pauseAfterMs?: number | undefined;
    readonly voice?: string | undefined;
}
/** Lifecycle status of {@link TtsQueue}. */
export type TtsQueueStatus = 'idle' | 'playing' | 'paused' | 'stopped';
/** Prefetch state of the `N+1` lookahead beat. */
export type TtsPrefetchStatus = 'idle' | 'fetching' | 'ready' | 'fallback';
/** Immutable observable snapshot exposed by {@link TtsQueue.getSnapshot}. */
export interface TtsQueueSnapshot {
    readonly status: TtsQueueStatus;
    readonly voiceEnabled: boolean;
    readonly currentIndex: number;
    readonly prefetchedIndex: number | null;
    readonly prefetchStatus: TtsPrefetchStatus;
    readonly activeBackend: TtsBackendKind | null;
    readonly degraded: boolean;
    readonly lastWarning: string | null;
}
/** Lifecycle callbacks for synchronizing visual beat progression with audio playback. */
export interface TtsQueueCallbacks {
    /** Invoked when beat `index` begins playback. */
    readonly onBeatStart?: ((index: number, beat: TtsQueueBeat) => void) | undefined;
    /** Invoked only after beat `index` finishes playback (plus optional `pauseAfterMs`). */
    readonly onBeatComplete?: ((index: number, beat: TtsQueueBeat) => void) | undefined;
    /** Invoked when the final beat finishes playing. */
    readonly onQueueComplete?: (() => void) | undefined;
}
/** Configuration options for {@link TtsQueue}. */
export interface TtsQueueOptions {
    /** Primary TTS backend (e.g. Host `ctx.textToSpeech` RPC or Edge-TTS); optional. */
    readonly primaryBackend?: TtsBackend | undefined;
    /** Fallback TTS backend (defaults to browser `speechSynthesis`). */
    readonly fallbackBackend?: TtsBackend | undefined;
    /** Always-available silent timer backend (defaults to word-count estimation). */
    readonly silentBackend?: TtsBackend | undefined;
    /** Audio playback engine (defaults to browser Web Audio + `speechSynthesis` + silent timer). */
    readonly player?: TtsPlaybackEngine | undefined;
    /** Whether audible voice playback is initially enabled (false uses silent timer). */
    readonly voiceEnabled?: boolean | undefined;
    /** Visual/audio synchronization callbacks. */
    readonly callbacks?: TtsQueueCallbacks | undefined;
    /** Maximum characters enforced by the spoken-script guard (default 600). */
    readonly maxSpokenChars?: number | undefined;
    /** User playback speed multiplier applied on top of per-beat speechRate (default 1). */
    readonly playbackRate?: number | undefined;
    /** Default voice preference passed to TTS backend when a beat does not specify one (e.g. `'dual' | 'stella' | 'tide'`). */
    readonly defaultVoice?: string | undefined;
}
/**
 * Sequential beat audio queue with `N+1` lookahead prefetching:
 * - While beat `N` plays, beat `N+1` is prefetched exactly once and reused when beat `N+1` starts.
 * - `jumpTo(target)` cancels active playback and aborts any stale in-flight prefetch.
 * - Primary backend failures degrade to `fallbackBackend` (`speechSynthesis`) and then
 *   to a silent word-count timer so the visual track is never blocked.
 * - Beat `N+1` starts only after beat `N` finishes playing (preserving visual-audio alignment).
 */
export declare class TtsQueue {
    private readonly primaryBackend;
    private readonly fallbackBackend;
    private readonly silentBackend;
    private readonly player;
    private readonly callbacks;
    private readonly maxSpokenChars;
    private beats;
    private readonly prefetches;
    private readonly audioCache;
    private readonly listeners;
    private status;
    private voiceEnabled;
    private playbackRate;
    private defaultVoice;
    private currentIndex;
    private prefetchedIndex;
    private prefetchStatus;
    private activeBackend;
    private degraded;
    private lastWarning;
    private generation;
    private activePlayback;
    private activePlayAbort;
    private activeDwell;
    private resumeWaiter;
    private disposed;
    private snapshotCache;
    constructor(options?: TtsQueueOptions);
    /** Subscribe to snapshot changes. Returns an unsubscribe disposer. */
    subscribe(listener: () => void): () => void;
    /** Read the current immutable queue snapshot. */
    getSnapshot(): TtsQueueSnapshot;
    private emit;
    private isStale;
    private matchesBeatPrefix;
    /** Replace the beat playlist; stops any running queue if the beat list changed. */
    setBeats(beats: readonly TtsQueueBeat[]): void;
    /**
     * Synchronize a growing live beat list without interrupting active playback when
     * existing beats are an exact prefix of `beats`. Arms `N+1` prefetch immediately
     * if playback is active and a new successor beat just arrived. Falls back to
     * {@link setBeats} if the prefix diverged or shrank.
     * @param beats - latest ordered beat list from the live projection.
     */
    syncBeats(beats: readonly TtsQueueBeat[]): void;
    /** Toggle audible voice vs silent word-count timer; drops stale prefetches and immediately mutes active audible playback. */
    setVoiceEnabled(enabled: boolean): void;
    private invalidateLookaheadPrefetches;
    /** Update user playback speed multiplier (WSOLA pitch-preserved); invalidates pending lookahead prefetches. */
    setPlaybackRate(rate: number): void;
    /** Update default voice preference (`dual` or any TTS voice id); invalidates pending lookahead prefetches. */
    setDefaultVoice(voice: string | undefined): void;
    /** Start sequential playback from beat `index` (prefetching `index + 1` immediately). */
    playFrom(index: number): void;
    /**
     * Jump immediately to beat `index`, cancelling active playback and aborting any
     * stale in-flight prefetches that do not match `index`.
     */
    jumpTo(index: number): void;
    /**
     * Pause active playback and suspend beat advancement until {@link resume} is called.
     * When `options.abortPrefetch` is true (e.g. learner raises a hand for Q&A), any
     * in-flight `N+1` lookahead prefetch is aborted immediately and re-prefetched on resume.
     * @param options - optional `{ abortPrefetch: true }` flag for raise-hand interruption.
     */
    pause(options?: {
        readonly abortPrefetch?: boolean;
    }): void;
    /** Resume paused playback, re-arm `N+1` lookahead prefetch if it was aborted, and unblock advancement. */
    resume(): void;
    /** Stop playback, abort all in-flight prefetches, and clear queue state. */
    stop(): void;
    /** Permanently dispose the queue, aborting all network/playback work and clearing listeners. */
    dispose(): void;
    private cancelActiveHandles;
    private abortAllPrefetches;
    private releaseResumeWaiter;
    private waitWhilePaused;
    /** Ensure beat `index` has a single-flight prefetch entry; never double-requests the same beat. */
    private ensurePrefetch;
    /** Synthesize one beat through spoken-script guard + `primary -> fallback -> silent` chain. */
    private synthesizeWithFallback;
    private runLoop;
}
